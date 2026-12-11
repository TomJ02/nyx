'use strict';
// Collecte des mesures matérielles : systeminformation (multi-plateforme),
// LibreHardwareMonitor (capteurs avancés, optionnel), sonde Windows approfondie,
// journal systemd sous Linux. Produit un « snapshot » normalisé pour l'analyseur.

const si = require('systeminformation');
const os = require('os');
const net = require('net');
const dns = require('dns').promises;
const http = require('http');
const { execFile } = require('child_process');
const { runDeepProbe, runMemoryProbe, checkAdmin } = require('./windows-probe');

const IS_WIN = process.platform === 'win32';
const HISTORY = 150; // 5 minutes à 2 s

const VIRTUAL_NET = /virtual|vethernet|vmware|virtualbox|hyper-v|wsl|loopback|tap-|tap |tailscale|zerotier|wireguard|bluetooth|npcap|docker|vpn|teredo|isatap|pseudo|veth|br-|virbr|lo$/i;
const VIRTUAL_GPU = /remote display|virtual display|indirect display|parsec|spacedesk|citrix|meta virtual|idd /i;

function safe(promise, fallback) {
  return Promise.resolve(promise).then((v) => (v === undefined ? fallback : v)).catch(() => fallback);
}

function withTimeout(promise, ms, fallback) {
  return Promise.race([safe(promise, fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

// ---------------------------------------------------------------------------
// LibreHardwareMonitor : serveur web local (Options > Remote Web Server > Run)
// ---------------------------------------------------------------------------
function fetchJson(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 8e6) req.destroy(); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (_) { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function parseNumber(v) {
  if (v == null) return null;
  const m = String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

function hwKind(img, text) {
  const s = `${img || ''} ${text || ''}`.toLowerCase();
  if (/cpu|ryzen|intel core|xeon|processor/.test(s)) return 'cpu';
  if (/nvidia|ati|amd.*radeon|gpu|geforce|radeon|arc/.test(s)) return 'gpu';
  if (/hdd|ssd|nvme|disk|storage/.test(s)) return 'disk';
  if (/ram|memory/.test(s)) return 'ram';
  if (/mainboard|chip|superio|lpc|nct|it8|motherboard/.test(s)) return 'mobo';
  if (/battery/.test(s)) return 'battery';
  if (/nic|network|ethernet|wi-?fi/.test(s)) return 'net';
  return 'other';
}

function parseLhm(root) {
  if (!root) return null;
  const sensors = [];
  const walk = (node, hw, group) => {
    if (!node) return;
    const img = node.ImageURL || '';
    let curHw = hw;
    let curGroup = group;
    const children = node.Children || [];
    // Un nœud « matériel » a une icône de matériel et des groupes de capteurs pour enfants
    if (/images_icon\/(?!(computer))/i.test(img) && children.length && !/(temperature|fan|load|clock|voltage|power|data|level|control|throughput|factor|current|energy)/i.test(img)) {
      curHw = { name: node.Text, kind: hwKind(img, node.Text) };
    }
    if (/^(Temperatures|Fans|Load|Clocks|Voltages|Powers|Controls|Data|Levels|Throughput|Factors|Currents|Energy|SmallData)$/i.test(node.Text || '')) {
      curGroup = node.Text;
    }
    if (!children.length && node.Value != null && curGroup) {
      sensors.push({
        hw: curHw ? curHw.name : '',
        kind: curHw ? curHw.kind : 'other',
        group: curGroup,
        name: node.Text,
        value: parseNumber(node.Value),
        min: parseNumber(node.Min),
        max: parseNumber(node.Max),
        raw: node.Value,
        id: node.SensorId || null,
      });
    }
    for (const c of children) walk(c, curHw, curGroup);
  };
  walk(root, null, null);
  if (!sensors.length) return null;

  const temps = sensors.filter((s) => /temp/i.test(s.group) && s.value != null);
  const cpuTemps = temps.filter((s) => s.kind === 'cpu');
  const pick = (list, patterns) => {
    for (const p of patterns) { const f = list.find((s) => p.test(s.name)); if (f) return f; }
    return null;
  };
  const cpuMain = pick(cpuTemps, [/package/i, /tctl|tdie/i, /core average/i, /core max/i]) ||
    (cpuTemps.length ? cpuTemps.reduce((a, b) => (b.value > a.value ? b : a)) : null);
  const gpuTemps = temps.filter((s) => s.kind === 'gpu');
  const gpuMain = pick(gpuTemps, [/gpu core/i, /core/i, /edge/i]) || gpuTemps[0] || null;
  const gpuHotspot = pick(gpuTemps, [/hot ?spot|junction/i]);
  const fans = sensors.filter((s) => /fan/i.test(s.group) && s.value != null)
    .map((s) => ({ name: s.name, hw: s.hw, kind: s.kind, rpm: s.value }));
  return {
    sensors,
    cpuTemp: cpuMain ? cpuMain.value : null,
    cpuTempLabel: cpuMain ? cpuMain.name : null,
    cpuCoreTemps: cpuTemps.filter((s) => /core #?\d/i.test(s.name)).map((s) => s.value),
    gpuTemp: gpuMain ? gpuMain.value : null,
    gpuHotspot: gpuHotspot ? gpuHotspot.value : null,
    diskTemps: temps.filter((s) => s.kind === 'disk').map((s) => ({ hw: s.hw, value: s.value })),
    boardTemps: temps.filter((s) => s.kind === 'mobo').map((s) => ({ name: s.name, value: s.value })),
    fans,
  };
}

// ---------------------------------------------------------------------------
// Connectivité
// ---------------------------------------------------------------------------
function tcpPing(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const sock = net.connect({ host, port });
    const done = (ok) => { sock.destroy(); resolve(ok ? Date.now() - t0 : null); };
    sock.setTimeout(timeout, () => done(false));
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
  });
}

async function checkInternet() {
  const targets = [['1.1.1.1', 443], ['8.8.8.8', 443], ['9.9.9.9', 443]];
  const results = await Promise.all(targets.map(([h, p]) => tcpPing(h, p)));
  const ok = results.filter((v) => v != null);
  const t0 = Date.now();
  const dnsOk = await withTimeout(dns.lookup('www.microsoft.com').then(() => true), 3000, false);
  const dnsMs = dnsOk ? Date.now() - t0 : null;
  return {
    ok: ok.length > 0,
    latency: ok.length ? Math.min(...ok) : null,
    dnsOk,
    dnsMs,
    checkedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Journal Linux (bonus : le logiciel cible Windows mais fonctionne aussi sous Linux)
// ---------------------------------------------------------------------------
function linuxJournal(days = 14) {
  return new Promise((resolve) => {
    if (process.platform !== 'linux') return resolve([]);
    execFile('journalctl', ['-p', '3', '--since', `-${days}d`, '-o', 'json', '-n', '400', '--no-pager'],
      { timeout: 15000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
        if (!stdout) return resolve([]);
        const out = [];
        for (const line of stdout.split('\n')) {
          if (!line.trim()) continue;
          try {
            const j = JSON.parse(line);
            const msg = Array.isArray(j.MESSAGE) ? Buffer.from(j.MESSAGE).toString('utf8') : String(j.MESSAGE || '');
            out.push({
              time: new Date(Number(j.__REALTIME_TIMESTAMP) / 1000).toISOString(),
              log: j._TRANSPORT === 'kernel' ? 'kernel' : 'journal',
              provider: j.SYSLOG_IDENTIFIER || j._COMM || (j._TRANSPORT === 'kernel' ? 'kernel' : 'système'),
              id: null,
              level: Number(j.PRIORITY) <= 2 ? 1 : 2,
              record: j.__CURSOR ? j.__CURSOR.slice(-24) : String(out.length),
              message: msg.replace(/\s+/g, ' ').slice(0, 900),
            });
          } catch (_) { /* ligne illisible */ }
        }
        resolve(out);
      });
  });
}

// Mode d'alimentation Windows : plan « Économie d'énergie » ou curseur « Économie d'énergie maximale »
const SAVER_SCHEME = 'a1841308-3541-4fab-bc81-f71556f20b4a';
const OVERLAYS = {
  '961cc777-2547-4f9d-8174-7d86181b8a7a': 'Économie d\u2019énergie maximale',
  'ded574b5-45a0-4f42-8737-46345c09c238': 'Performances optimales',
  '00000000-0000-0000-0000-000000000000': 'Équilibré',
};
function powerInfo(p, battery) {
  if (!p || !p.guid) return null;
  const onBattery = battery && battery.hasBattery && battery.acConnected === false;
  const overlay = onBattery ? p.overlayDc : p.overlayAc;
  const overlayName = OVERLAYS[overlay] || null;
  return {
    scheme: p.label || p.guid,
    label: p.guid === SAVER_SCHEME ? (p.label || 'Économie d\u2019énergie') : (overlay === '961cc777-2547-4f9d-8174-7d86181b8a7a' ? overlayName : p.label),
    overlay: overlayName,
    saver: p.guid === SAVER_SCHEME || overlay === '961cc777-2547-4f9d-8174-7d86181b8a7a',
    schemeSaver: p.guid === SAVER_SCHEME,
  };
}

// ---------------------------------------------------------------------------
// Collecteur
// ---------------------------------------------------------------------------
class Collector {
  constructor() {
    this.static = null;
    this.live = {};
    this.medium = {};
    this.deep = null;
    this.deepAt = 0;
    this.deepRunning = false;
    this.processes = [];
    this.processesAt = 0;
    this.lhm = null;
    this.lhmAvailable = null;
    this.lhmCheckedAt = 0;
    this.isAdmin = false;
    this.history = { t: [], cpuTemp: [], cpuLoad: [], memUse: [], gpuTemp: [], netRx: [], netTx: [] };
    this.peaks = { cpuTemp: null, gpuTemp: null };
    this.busy = { fast: false, medium: false, proc: false };
    this.tempMisses = 0;
    this.tempAskedAt = 0;
  }

  async init() {
    if (IS_WIN && typeof si.powerShellStart === 'function') {
      try { si.powerShellStart(); } catch (_) { /* ignore */ }
    }
    this.isAdmin = await checkAdmin();
    const [system, bios, baseboard, chassis, cpu, osInfo, memLayout, diskLayout, graphics, ifaces, battery, memProbe] = await Promise.all([
      safe(si.system(), {}), safe(si.bios(), {}), safe(si.baseboard(), {}), safe(si.chassis(), {}),
      safe(si.cpu(), {}), safe(si.osInfo(), {}), safe(si.memLayout(), []), safe(si.diskLayout(), []),
      safe(si.graphics(), { controllers: [] }), safe(si.networkInterfaces(), []), safe(si.battery(), {}),
      safe(runMemoryProbe(), null),
    ]);
    this.static = { system, bios, baseboard, chassis, cpu, osInfo, memLayout, diskLayout, graphics, ifaces, battery, memSlots: 0 };
    this.applyMemoryProbe(memProbe);
    await Promise.all([this.tickFast(), this.tickMedium(true)]);
  }

  // Sous Windows, la sonde mémoire dédiée fait foi ; systeminformation sert de secours.
  applyMemoryProbe(probe) {
    if (!this.static) return;
    if (probe && probe.modules && probe.modules.length) this.static.memLayout = probe.modules;
    const boardSlots = this.static.baseboard && this.static.baseboard.memSlots;
    this.static.memSlots = (probe && probe.slots) || boardSlots || 0;
  }

  dispose() {
    if (IS_WIN && typeof si.powerShellRelease === 'function') {
      try { si.powerShellRelease(); } catch (_) { /* ignore */ }
    }
  }

  push(key, value) {
    const arr = this.history[key];
    arr.push(value == null || Number.isNaN(value) ? null : Math.round(value * 10) / 10);
    if (arr.length > HISTORY) arr.shift();
  }

  async tickLhm() {
    const now = Date.now();
    // Si LHM n'a pas répondu, on ne réessaie que toutes les 30 s
    if (this.lhmAvailable === false && now - this.lhmCheckedAt < 30000) return;
    this.lhmCheckedAt = now;
    const json = await fetchJson('http://127.0.0.1:8085/data.json', 900);
    const parsed = parseLhm(json);
    this.lhmAvailable = !!parsed;
    this.lhm = parsed;
  }

  async tickFast() {
    if (this.busy.fast) return;
    this.busy.fast = true;
    try {
      const defIface = this.medium.defaultIface;
      // Sans droits admin, la température ACPI échoue toujours sous Windows :
      // on ne la redemande alors que toutes les 30 s pour économiser PowerShell.
      const now = Date.now();
      const askTemp = !(this.lhm && this.lhm.cpuTemp != null) && !(IS_WIN && !this.isAdmin) &&
        (this.tempMisses < 3 || now - (this.tempAskedAt || 0) > 30000);
      const [load, speed, temp, mem, netStats] = await Promise.all([
        withTimeout(si.currentLoad(), 4000, null),
        withTimeout(si.cpuCurrentSpeed(), 4000, null),
        askTemp ? withTimeout(si.cpuTemperature(), 4000, null) : Promise.resolve(this.live.temp || null),
        withTimeout(si.mem(), 4000, null),
        withTimeout(defIface ? si.networkStats(defIface) : si.networkStats(), 4000, []),
        this.tickLhm(),
      ]);
      if (askTemp) {
        this.tempAskedAt = now;
        this.tempMisses = temp && temp.main > 0 ? 0 : (this.tempMisses || 0) + 1;
      }
      this.live = { load, speed, temp, mem, netStats: netStats && netStats[0] ? netStats[0] : null, at: Date.now() };
      const cpuTemp = this.cpuTemp();
      const memUse = mem && mem.total ? ((mem.active || mem.used) / mem.total) * 100 : null;
      this.history.t.push(Date.now());
      if (this.history.t.length > HISTORY) this.history.t.shift();
      this.push('cpuTemp', cpuTemp.value);
      this.push('cpuLoad', load ? load.currentLoad : null);
      this.push('memUse', memUse);
      this.push('gpuTemp', this.gpuTempMain());
      this.push('netRx', this.live.netStats ? Math.max(0, this.live.netStats.rx_sec || 0) : null);
      this.push('netTx', this.live.netStats ? Math.max(0, this.live.netStats.tx_sec || 0) : null);
      if (cpuTemp.value != null) this.peaks.cpuTemp = Math.max(this.peaks.cpuTemp || 0, cpuTemp.value);
    } finally {
      this.busy.fast = false;
    }
  }

  async tickMedium(first = false) {
    if (this.busy.medium) return;
    this.busy.medium = true;
    try {
      const needNet = first || !this.medium.internet || Date.now() - this.medium.internet.checkedAt > 30000;
      const [graphics, fsSize, battery, wifi, defaultIface, gateway, ifaces, internet] = await Promise.all([
        withTimeout(si.graphics(), 8000, this.medium.graphics || (this.static && this.static.graphics)),
        withTimeout(si.fsSize(), 8000, this.medium.fsSize || []),
        withTimeout(si.battery(), 5000, this.medium.battery || {}),
        withTimeout(si.wifiConnections(), 6000, []),
        withTimeout(si.networkInterfaceDefault(), 4000, null),
        withTimeout(si.networkGatewayDefault(), 4000, null),
        withTimeout(si.networkInterfaces(), 6000, (this.static && this.static.ifaces) || []),
        needNet ? checkInternet() : Promise.resolve(this.medium.internet),
      ]);
      this.medium = { graphics, fsSize, battery, wifi, defaultIface, gateway, ifaces, internet, at: Date.now() };
      const gt = this.gpuTempMain();
      if (gt != null) this.peaks.gpuTemp = Math.max(this.peaks.gpuTemp || 0, gt);
    } finally {
      this.busy.medium = false;
    }
  }

  async tickProcesses() {
    if (this.busy.proc) return;
    this.busy.proc = true;
    try {
      const p = await withTimeout(si.processes(), 12000, null);
      if (p && Array.isArray(p.list)) {
        const list = p.list.filter((x) => x.pid > 4 && !/^(system idle process|idle)$/i.test(x.name));
        const byCpu = [...list].sort((a, b) => b.cpu - a.cpu).slice(0, 15);
        const byMem = [...list].sort((a, b) => b.memRss - a.memRss).slice(0, 15);
        const map = new Map();
        for (const x of [...byCpu, ...byMem]) map.set(x.pid, x);
        this.processes = [...map.values()].map((x) => ({
          pid: x.pid, name: x.name, cpu: Math.round((x.cpu || 0) * 10) / 10,
          mem: Math.round((x.mem || 0) * 10) / 10, memRss: (x.memRss || 0) * 1024,
          user: x.user || '', path: x.path || '', started: x.started || '',
        }));
        this.processesTotal = { all: p.all, running: p.running, blocked: p.blocked, sleeping: p.sleeping };
        this.processesAt = Date.now();
      }
    } finally {
      this.busy.proc = false;
    }
  }

  async tickDeep() {
    if (this.deepRunning) return false;
    this.deepRunning = true;
    try {
      const [deep, diskLayout, journal] = await Promise.all([
        runDeepProbe(),
        withTimeout(si.diskLayout(), 20000, this.static ? this.static.diskLayout : []),
        linuxJournal(),
      ]);
      if (this.static) this.static.diskLayout = diskLayout;
      // Nouvelle tentative si les barrettes n'avaient pas pu être lues au démarrage
      if (this.static && !(this.static.memLayout || []).some((m) => m.size > 0)) {
        this.applyMemoryProbe(await runMemoryProbe());
        if (!(this.static.memLayout || []).some((m) => m.size > 0)) this.static.memLayout = await withTimeout(si.memLayout(), 15000, []);
      }
      this.deep = deep || { events: journal, linux: process.platform === 'linux' };
      if (!deep && journal) this.deep.events = journal;
      if (deep && typeof deep.isAdmin === 'boolean') this.isAdmin = deep.isAdmin;
      this.deepAt = Date.now();
      return true;
    } finally {
      this.deepRunning = false;
    }
  }

  cpuTemp() {
    if (this.lhm && this.lhm.cpuTemp != null) return { value: this.lhm.cpuTemp, source: 'lhm', label: this.lhm.cpuTempLabel };
    const t = this.live.temp;
    if (t && typeof t.main === 'number' && t.main > 0 && t.main < 130) {
      return { value: t.main, source: IS_WIN ? 'acpi' : 'system', label: IS_WIN ? 'Zone thermique ACPI' : 'Capteur système' };
    }
    return { value: null, source: null, label: null };
  }

  gpuTempMain() {
    if (this.lhm && this.lhm.gpuTemp != null) return this.lhm.gpuTemp;
    const g = (this.medium.graphics && this.medium.graphics.controllers) || [];
    const t = g.map((c) => c.temperatureGpu).filter((v) => typeof v === 'number' && v > 0);
    return t.length ? Math.max(...t) : null;
  }

  // -------------------------------------------------------------------------
  // Snapshot normalisé
  // -------------------------------------------------------------------------
  snapshot() {
    const st = this.static || {};
    const live = this.live || {};
    const med = this.medium || {};
    const deep = this.deep || {};
    const cpuT = this.cpuTemp();
    const lhm = this.lhm;

    // --- Disques ---
    const psDisks = deep.physicalDisks || [];
    const partitions = deep.partitions || [];
    const diskLetters = deep.diskLetters || [];
    const logical = deep.logicalDisks || [];
    const labelOf = (mount) => { const l = logical.find((x) => String(x.letter).toUpperCase() === String(mount).toUpperCase()); return l && l.label ? l.label : ''; };
    // On ne rattache une lettre à un disque que si Windows le confirme (Get-Partition ou associations WMI)
    const hasMapping = partitions.some((p) => p.letter) || diskLetters.some((d) => (d.letters || []).length);
    const disks = (st.diskLayout || []).map((d, i) => {
      const m = String(d.device || '').match(/PHYSICALDRIVE(\d+)/i);
      const index = m ? m[1] : String(i);
      const ps = psDisks.find((p) => p.deviceId === index) ||
        psDisks.find((p) => p.serial && d.serialNum && p.serial.trim() === String(d.serialNum).trim()) || null;
      const iface = `${d.interfaceType || ''} ${ps ? ps.busType : ''} ${d.name || ''}`;
      let kind = 'HDD';
      if (/nvme/i.test(iface) || /nvme/i.test(d.type || '')) kind = 'NVMe';
      else if (/ssd/i.test(d.type || '') || (ps && /ssd/i.test(ps.mediaType))) kind = 'SSD';
      else if (/hd|hdd/i.test(d.type || '') || (ps && /hdd/i.test(ps.mediaType))) kind = 'HDD';
      else if (!d.type) kind = 'Disque';
      const external = /usb/i.test(iface);
      let volumes = [];
      if (IS_WIN) {
        const fromWmi = (diskLetters.find((x) => String(x.disk) === index) || {}).letters || [];
        const letters = [...new Set(partitions.filter((p) => p.disk === index && p.letter).map((p) => p.letter.toUpperCase())
          .concat((Array.isArray(fromWmi) ? fromWmi : [fromWmi]).map((l) => String(l).toUpperCase())))];
        volumes = (med.fsSize || []).filter((f) => letters.includes(String(f.mount || f.fs).toUpperCase()));
      } else {
        const dev = String(d.device || '');
        volumes = (med.fsSize || []).filter((f) => dev && String(f.fs).startsWith(dev));
      }
      const lhmTemp = lhm && lhm.diskTemps.find((t) => d.name && t.hw && t.hw.toLowerCase().includes(String(d.name).toLowerCase().slice(0, 10)));
      const smartData = d.smartData || null;
      return {
        id: `disk${i}`,
        index,
        device: d.device,
        name: (d.name || (ps && ps.name) || `Disque ${i + 1}`).trim(),
        vendor: d.vendor || '',
        kind,
        external,
        interface: d.interfaceType || (ps && ps.busType) || '',
        size: d.size || (ps && ps.size) || 0,
        serial: d.serialNum || (ps && ps.serial) || '',
        firmware: d.firmwareRevision || '',
        smartStatus: d.smartStatus || 'unknown',
        health: ps ? ps.health : null,
        operational: ps ? ps.operational : null,
        temp: (ps && ps.temp) || (lhmTemp && lhmTemp.value) || d.temperature || (smartData && smartData.temperature && smartData.temperature.current) || null,
        tempMax: ps ? ps.tempMax : null,
        wear: ps && ps.wear != null ? ps.wear : (smartData && smartData.nvme_smart_health_information_log ? smartData.nvme_smart_health_information_log.percentage_used : null),
        powerOnHours: ps && ps.powerOnHours != null ? ps.powerOnHours : (smartData && smartData.power_on_time ? smartData.power_on_time.hours : null),
        readErrors: ps ? ps.readErrors : null,
        writeErrors: ps ? ps.writeErrors : null,
        volumes: volumes.map((v) => ({ mount: v.mount, fs: v.type, size: v.size, used: v.used, available: v.available, use: v.use, label: labelOf(v.mount) })),
        partitionCount: partitions.filter((p) => p.disk === index).length || null,
      };
    });
    // Volumes non rattachés (ex. si la correspondance a échoué)
    const attached = new Set(disks.flatMap((d) => d.volumes.map((v) => v.mount)));
    const orphanVolumes = (med.fsSize || [])
      .filter((f) => !attached.has(f.mount) && f.size > 0 && !/squashfs|overlay|tmpfs|fuse|devtmpfs|iso9660|udf/i.test(f.type || ''))
      .map((v) => ({ mount: v.mount, fs: v.type, size: v.size, used: v.used, available: v.available, use: v.use }));
    if (!disks.length && orphanVolumes.length) {
      disks.push({ id: 'disk0', index: '0', name: 'Stockage principal', vendor: '', kind: 'Disque', interface: '', size: orphanVolumes[0].size, smartStatus: 'unknown', volumes: orphanVolumes, temp: null });
    } else if (disks.length && orphanVolumes.length && !(IS_WIN && hasMapping)) {
      // Sans aucune information de correspondance (Linux, ou sonde Windows pas encore passée),
      // on garde les volumes visibles sur le disque système plutôt que de les perdre.
      const sys = disks.find((d) => d.volumes.some((v) => /^c:|^\/$/i.test(v.mount))) || disks[0];
      sys.volumes.push(...orphanVolumes.filter((v) => !/^\/(boot|snap|run|dev|sys|proc)/.test(v.mount)));
    }
    // Lecteurs qui ne sont sur aucun disque physique détecté : réseau, virtuels, chiffrés, clés…
    const TYPES = { 2: 'amovible', 3: 'virtuel ou non identifié', 4: 'réseau', 5: 'optique', 6: 'disque RAM' };
    const otherDrives = IS_WIN && hasMapping ? orphanVolumes.map((v) => {
      const l = logical.find((x) => String(x.letter).toUpperCase() === String(v.mount).toUpperCase()) || {};
      return { mount: v.mount, label: l.label || '', kind: TYPES[l.type] || 'non identifié', provider: l.provider || '', size: v.size, available: v.available, use: v.use };
    }) : [];

    // --- Cartes graphiques ---
    const vc = deep.videoControllers || [];
    const gpuList = ((med.graphics && med.graphics.controllers) || (st.graphics && st.graphics.controllers) || [])
      .filter((g) => g.model && !VIRTUAL_GPU.test(g.model));
    const gpus = gpuList.map((g, i) => {
      const w = vc.find((v) => v.name && g.model && v.name.toLowerCase() === g.model.toLowerCase()) || null;
      const integrated = (/intel/i.test(g.vendor || g.model) && !/\barc\b/i.test(g.model)) ||
        (/radeon\(tm\)\s*graphics|vega \d+ graphics|radeon graphics/i.test(g.model) && !/\brx\b/i.test(g.model)) ||
        (g.vramDynamic && (g.vram || 0) <= 2048);
      return {
        id: `gpu${i}`,
        model: g.model,
        vendor: g.vendor || '',
        integrated,
        vram: g.vram || null,
        bus: g.bus || '',
        driverVersion: g.driverVersion || (w && w.driverVersion) || '',
        driverDate: w ? w.driverDate : null,
        pnpCode: w ? w.code : 0,
        temp: g.temperatureGpu || (i === 0 && lhm ? lhm.gpuTemp : null),
        hotspot: i === 0 && lhm ? lhm.gpuHotspot : null,
        utilization: g.utilizationGpu != null ? g.utilizationGpu : null,
        memUsed: g.memoryUsed != null ? g.memoryUsed : null,
        memTotal: g.memoryTotal != null ? g.memoryTotal : null,
        fan: g.fanSpeed != null ? g.fanSpeed : null,
        power: g.powerDraw != null ? g.powerDraw : null,
        basicDriver: /basic display|carte vidéo de base|standard vga|vga standard/i.test(g.model),
      };
    }).sort((a, b) => Number(a.integrated) - Number(b.integrated)).map((g, i) => ({ ...g, id: `gpu${i}` }));

    // --- Réseau ---
    const allIfaces = (med.ifaces || st.ifaces || []).filter((n) => !n.internal);
    const ifaces = allIfaces.filter((n) => !n.virtual && !VIRTUAL_NET.test(`${n.iface} ${n.ifaceName}`));
    // Avec un commutateur externe Hyper-V, l'IP du PC est portée par une carte « vEthernet » :
    // on garde donc la carte de la route par défaut, même virtuelle.
    const def = allIfaces.find((n) => n.iface === med.defaultIface && n.ip4) ||
      ifaces.find((n) => n.operstate === 'up' && n.ip4) ||
      allIfaces.find((n) => n.operstate === 'up' && n.ip4 && !/loopback/i.test(n.ifaceName || n.iface)) ||
      ifaces[0] || null;
    if (def && !ifaces.includes(def)) ifaces.unshift(def);
    const wifi = (med.wifi && med.wifi[0]) || null;

    // --- Batterie ---
    const b = med.battery || st.battery || {};
    const wear = b.hasBattery && b.designedCapacity > 0 && b.maxCapacity > 0
      ? Math.max(0, Math.min(100, (1 - b.maxCapacity / b.designedCapacity) * 100)) : null;

    const chassisType = (st.chassis && st.chassis.type) || '';
    const isLaptop = !!b.hasBattery || /notebook|laptop|portable|tablet|convertible|detachable/i.test(chassisType);

    const mem = live.mem || {};
    return {
      meta: {
        platform: process.platform,
        hostname: os.hostname(),
        isAdmin: this.isAdmin,
        demo: false,
        collectedAt: Date.now(),
        uptime: os.uptime(),
        tempSource: cpuT.source,
        tempLabel: cpuT.label,
        lhm: !!this.lhm,
        deepAt: this.deepAt || null,
        deepRunning: this.deepRunning,
        deepErrors: deep.errors || [],
        deepDurationMs: deep.durationMs || null,
        isLaptop,
      },
      system: { manufacturer: st.system && st.system.manufacturer, model: st.system && st.system.model, chassis: chassisType, virtual: st.system && st.system.virtual },
      bios: st.bios || {},
      board: st.baseboard || {},
      os: st.osInfo || {},
      cpu: {
        brand: [st.cpu && st.cpu.manufacturer, st.cpu && st.cpu.brand].filter(Boolean).join(' '),
        vendor: st.cpu && st.cpu.vendor,
        cores: st.cpu && st.cpu.physicalCores,
        threads: st.cpu && st.cpu.cores,
        speedBase: st.cpu && st.cpu.speed,
        speedMax: st.cpu && st.cpu.speedMax,
        socket: st.cpu && st.cpu.socket,
        cache: st.cpu && st.cpu.cache,
        virtualization: st.cpu && st.cpu.virtualization,
        load: live.load ? live.load.currentLoad : null,
        loadPerCore: live.load && live.load.cpus ? live.load.cpus.map((c) => Math.round(c.load)) : [],
        speed: live.speed ? live.speed.avg : null,
        temp: cpuT.value,
        coreTemps: (lhm && lhm.cpuCoreTemps.length ? lhm.cpuCoreTemps : (live.temp && live.temp.cores) || []),
        tempPeak: this.peaks.cpuTemp,
      },
      mem: {
        total: mem.total || 0, used: mem.used || 0, active: mem.active || mem.used || 0, available: mem.available || 0,
        swapTotal: mem.swaptotal || 0, swapUsed: mem.swapused || 0,
        layout: (st.memLayout || []).filter((m) => m.size > 0).map((m) => ({
          size: m.size, type: m.type, clock: m.clockSpeed, configured: m.configured || null, rated: m.speed || null,
          vendor: m.manufacturer, part: (m.partNum || '').trim(), bank: m.bank, formFactor: m.formFactor, voltage: m.voltageConfigured,
        })),
        slots: Math.max(st.memSlots || 0, (st.memLayout || []).filter((m) => m.size > 0).length),
        detected: (st.memLayout || []).some((m) => m.size > 0),
      },
      gpus,
      disks,
      otherDrives,
      network: {
        primary: def ? {
          iface: def.iface, name: def.ifaceName || def.iface, type: def.type, ip4: def.ip4, ip6: def.ip6, mac: def.mac,
          speed: def.speed, operstate: def.operstate, dhcp: def.dhcp, dnsSuffix: def.dnsSuffix,
        } : null,
        interfaces: ifaces.map((n) => ({ iface: n.iface, name: n.ifaceName || n.iface, type: n.type, ip4: n.ip4, operstate: n.operstate, speed: n.speed })),
        gateway: med.gateway || null,
        wifi: wifi ? { ssid: wifi.ssid, quality: wifi.quality, signal: wifi.signalLevel, txRate: wifi.txRate, channel: wifi.channel, frequency: wifi.frequency } : null,
        internet: med.internet || null,
        rx: live.netStats ? Math.max(0, live.netStats.rx_sec || 0) : null,
        tx: live.netStats ? Math.max(0, live.netStats.tx_sec || 0) : null,
      },
      battery: b.hasBattery ? {
        percent: b.percent, charging: b.isCharging, ac: b.acConnected, designed: b.designedCapacity, max: b.maxCapacity,
        unit: b.capacityUnit, cycles: b.cycleCount, wear, model: b.model, vendor: b.manufacturer, timeRemaining: b.timeRemaining,
      } : null,
      sensors: lhm ? { source: 'lhm', fans: lhm.fans, list: lhm.sensors, boardTemps: lhm.boardTemps } : { source: cpuT.source, fans: [], list: [], boardTemps: [] },
      events: deep.events || [],
      pnpProblems: deep.pnpProblems || [],
      stability: deep.stability || null,
      defender: deep.defender || null,
      antivirus: deep.antivirus || [],
      pendingReboot: !!deep.pendingReboot,
      power: powerInfo(deep.power, b),
      minidumps: deep.minidumps || [],
      smartPredict: deep.smartPredict || [],
      processes: this.processes,
      processesAt: this.processesAt,
      history: this.history,
    };
  }
}

module.exports = { Collector, parseLhm };
