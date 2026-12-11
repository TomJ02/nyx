'use strict';
// Échantillonnage des performances pendant une mesure (une valeur par seconde).
// Windows : compteurs de performances via PowerShell (CPU, disques, GPU toutes marques, processus)
// + nvidia-smi pour les cartes NVIDIA. Ailleurs : processeur et mémoire via Node, GPU via nvidia-smi.
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Charge processeur par cœur, calculée depuis os.cpus() (fiable et indépendant de la langue)
// ---------------------------------------------------------------------------
function cpuTimes() { return os.cpus().map((c) => ({ ...c.times })); }
function cpuDelta(prev, next) {
  return next.map((n, i) => {
    const p = prev[i] || n;
    const busy = (n.user - p.user) + (n.nice - p.nice) + (n.sys - p.sys) + (n.irq - p.irq);
    const total = busy + (n.idle - p.idle);
    return total > 0 ? Math.max(0, Math.min(100, (busy / total) * 100)) : 0;
  });
}

// ---------------------------------------------------------------------------
// nvidia-smi en continu
// ---------------------------------------------------------------------------
const NV_FIELDS_FULL = ['index', 'utilization.gpu', 'memory.used', 'memory.total', 'temperature.gpu', 'power.draw', 'power.limit',
  'clocks.gr', 'clocks.max.gr', 'pcie.link.gen.current', 'pcie.link.gen.max', 'pcie.link.width.current', 'pcie.link.width.max'];
const NV_FIELDS_MIN = ['index', 'utilization.gpu', 'memory.used', 'memory.total', 'temperature.gpu', 'power.draw', 'power.limit'];

function nvidiaCandidates() {
  if (!IS_WIN) return ['nvidia-smi'];
  return ['nvidia-smi', path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe'), 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'];
}

class NvidiaStream {
  constructor() { this.last = null; this.child = null; this.stopped = false; }
  start(fields = NV_FIELDS_FULL, candidates = nvidiaCandidates()) {
    if (this.stopped || !candidates.length) return;
    const [exe, ...rest] = candidates;
    let gotData = false;
    let child;
    try {
      child = spawn(exe, [`--query-gpu=${fields.join(',')}`, '--format=csv,noheader,nounits', '-lms', '1000'], { windowsHide: true });
    } catch (_) { return this.start(fields, rest); }
    this.child = child;
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        const parts = line.split(',').map((x) => x.trim());
        if (parts.length !== fields.length || parts[0] !== '0') continue; // première carte seulement
        const num = (k) => { const v = parseFloat(parts[fields.indexOf(k)]); return Number.isFinite(v) ? v : null; };
        gotData = true;
        this.last = {
          at: Date.now(), util: num('utilization.gpu'), memUsed: num('memory.used'), memTotal: num('memory.total'), temp: num('temperature.gpu'),
          power: num('power.draw'), powerLimit: num('power.limit'), clock: num('clocks.gr'), clockMax: num('clocks.max.gr'),
          gen: num('pcie.link.gen.current'), genMax: num('pcie.link.gen.max'), width: num('pcie.link.width.current'), widthMax: num('pcie.link.width.max'),
        };
      }
    });
    child.on('error', () => { if (!gotData) this.start(fields, rest); });
    child.on('exit', (code) => {
      if (this.stopped || gotData) return;
      // Pilote ancien qui ne connaît pas certains champs : on réessaie avec moins de champs
      if (fields === NV_FIELDS_FULL && code !== null && code !== 0) this.start(NV_FIELDS_MIN, [exe]);
    });
  }
  stop() { this.stopped = true; if (this.child) { try { this.child.kill(); } catch (_) { /* déjà arrêté */ } } }
  fresh() { return this.last && Date.now() - this.last.at < 3000 ? this.last : null; }
}

// ---------------------------------------------------------------------------
// Compteurs Windows via PowerShell
// ---------------------------------------------------------------------------
function stageScript() {
  const candidates = [path.join(__dirname, 'probes', 'perf.ps1'), process.resourcesPath ? path.join(process.resourcesPath, 'probes', 'perf.ps1') : null].filter(Boolean);
  const src = fs.readFileSync(candidates.find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } }) || candidates[0], 'utf8').replace(/^\uFEFF/, '');
  const dest = path.join(os.tmpdir(), 'nyx-perf-sampler.ps1');
  fs.writeFileSync(dest, '\uFEFF' + src, 'utf8');
  return dest;
}

class WindowsCounters {
  constructor() { this.last = null; this.child = null; this.error = null; }
  start() {
    let script;
    try { script = stageScript(); } catch (err) { this.error = err.message; return; }
    this.child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
    let buf = '';
    this.child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try { this.last = Object.assign(JSON.parse(line), { at: Date.now() }); } catch (_) { /* ligne incomplète */ }
      }
    });
    this.child.on('error', (err) => { this.error = err.message; });
  }
  stop() { if (this.child) { try { this.child.kill(); } catch (_) { /* déjà arrêté */ } } }
  fresh() { return this.last && Date.now() - this.last.at < 3500 ? this.last : null; }
}

const arr = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const LUID = /luid_(0x[0-9a-f]+_0x[0-9a-f]+)/i;

// ---------------------------------------------------------------------------
// Échantillonneur réel
// ---------------------------------------------------------------------------
class LiveSampler extends EventEmitter {
  constructor({ getSnapshot, getCpuTemp, baseMHz }) {
    super();
    this.getSnapshot = getSnapshot;
    this.getCpuTemp = getCpuTemp;
    this.baseMHz = baseMHz || null;
    this.timer = null;
    this.dedicatedPeak = {};
    this.lastProcs = null;
  }

  start() {
    const snap = this.getSnapshot() || {};
    this.snap = snap;
    this.hasNvidia = (snap.gpus || []).some((g) => /nvidia/i.test(`${g.vendor} ${g.model}`));
    this.dgpu = (snap.gpus || []).find((g) => !g.integrated) || null;
    this.counters = IS_WIN ? new WindowsCounters() : null;
    if (this.counters) this.counters.start();
    this.nv = this.hasNvidia ? new NvidiaStream() : null;
    if (this.nv) this.nv.start();
    this.prevTimes = cpuTimes();
    this.k = 0;
    this.timer = setInterval(() => this.tick(), 1000);
  }

  stop() {
    clearInterval(this.timer);
    if (this.counters) this.counters.stop();
    if (this.nv) this.nv.stop();
  }

  tick() {
    const times = cpuTimes();
    const cores = cpuDelta(this.prevTimes, times);
    this.prevTimes = times;
    const s = { t: Date.now(), cores: cores.map((v) => Math.round(v)) };
    s.cpu = cores.reduce((a, b) => a + b, 0) / (cores.length || 1);
    s.hot = Math.max(0, ...cores);
    s.temp = this.getCpuTemp ? this.getCpuTemp() : null;
    const total = os.totalmem();
    s.ram = ((total - os.freemem()) / total) * 100;

    const w = this.counters ? this.counters.fresh() : null;
    if (w) {
      if (w.perf > 0) s.perf = w.perf;
      if (w.mem) s.faults = w.mem.faults;
      // Disque le plus occupé ; le nom de l'instance donne son numéro et ses lettres
      const disks = arr(w.disk).map((d) => {
        const m = String(d.n || '').match(/^(\d+)\s*(.*)$/);
        return { index: m ? m[1] : null, letters: m ? m[2].trim() : '', busy: Math.max(0, Math.min(100, 100 - (d.idle || 0))), lat: (d.lat || 0) * 1000 };
      });
      const busiest = disks.sort((a, b) => b.busy - a.busy)[0];
      if (busiest) {
        const disk = (this.snap.disks || []).find((d) => String(d.index) === busiest.index);
        s.disk = { busy: busiest.busy, lat: busiest.lat, id: disk ? disk.id : null, letters: busiest.letters };
      }
      // GPU : somme par moteur et par adaptateur, puis maximum des moteurs (comme le Gestionnaire des tâches)
      const engines = {};
      const perPid = {};
      for (const e of arr(w.gpu)) {
        const m = String(e.n || '').match(/^pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_(\d+)_eng_(\d+)/i);
        if (!m) continue;
        const key = `${m[2]}|${m[3]}|${m[4]}`;
        engines[key] = (engines[key] || 0) + (e.v || 0);
        perPid[m[1]] = Math.max(perPid[m[1]] || 0, e.v || 0);
      }
      const adapters = {};
      for (const [key, v] of Object.entries(engines)) {
        const luid = key.split('|')[0];
        adapters[luid] = Math.min(100, Math.max(adapters[luid] || 0, v));
      }
      const dedicated = {};
      for (const g of arr(w.gmem)) {
        const m = String(g.n || '').match(LUID);
        if (!m) continue;
        dedicated[m[1]] = (dedicated[m[1]] || 0) + (g.d || 0);
        this.dedicatedPeak[m[1]] = Math.max(this.dedicatedPeak[m[1]] || 0, dedicated[m[1]]);
      }
      // La carte dédiée est l'adaptateur qui utilise le plus de mémoire dédiée
      const luids = [...new Set([...Object.keys(adapters), ...Object.keys(dedicated)])];
      const byDedicated = luids.sort((a, b) => (this.dedicatedPeak[b] || 0) - (this.dedicatedPeak[a] || 0));
      const dLuid = this.dgpu && (this.dedicatedPeak[byDedicated[0]] || 0) >= 256 * 1024 * 1024 ? byDedicated[0] : null;
      if (dLuid) {
        s.gpu = adapters[dLuid] || 0;
        const others = luids.filter((l) => l !== dLuid).map((l) => adapters[l] || 0);
        s.igpu = others.length ? Math.max(...others) : null;
        if (this.dgpu.vram) {
          s.vramUsed = dedicated[dLuid] || 0;
          s.vram = Math.min(100, (s.vramUsed / (this.dgpu.vram * 1024 * 1024)) * 100);
        }
      } else if (luids.length) {
        s.gpu = Math.max(0, ...luids.map((l) => adapters[l] || 0));
      }
      const names = w.names || {};
      s.apps = Object.entries(perPid).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([pid, v]) => ({ name: names[pid] || `pid ${pid}`, gpu: Math.round(v) }));
      if (w.procs && w.procs !== this.lastProcs) {
        this.lastProcs = w.procs;
        const logical = cores.length || 1;
        s.procs = arr(w.procs).map((p) => ({ name: `${String(p.n || '').replace(/#\d+$/, '')}.exe`, cpu: (p.v || 0) / logical, mem: p.mem || 0 }));
      }
    }

    // Hors Windows, os.cpus() donne la fréquence actuelle : on la rapporte à la fréquence de base
    if (s.perf == null && !IS_WIN && this.baseMHz) {
      const speeds = os.cpus().map((c) => c.speed).filter((x) => x > 0);
      if (speeds.length) s.perf = (speeds.reduce((a, b) => a + b, 0) / speeds.length / this.baseMHz) * 100;
    }

    const nv = this.nv ? this.nv.fresh() : null;
    if (nv) {
      if (nv.util != null) s.gpu = nv.util;
      if (nv.memUsed != null && nv.memTotal) { s.vram = (nv.memUsed / nv.memTotal) * 100; s.vramUsed = nv.memUsed * 1024 * 1024; }
      if (nv.temp != null) s.gpuTemp = nv.temp;
      if (nv.power != null && nv.powerLimit) s.gpuPow = (nv.power / nv.powerLimit) * 100;
      if (nv.width) s.pcie = { w: nv.width, wMax: nv.widthMax, g: nv.gen, gMax: nv.genMax };
    }
    for (const k of ['cpu', 'hot', 'ram', 'gpu', 'igpu', 'vram', 'perf', 'temp', 'gpuTemp', 'gpuPow', 'faults']) {
      if (s[k] != null) s[k] = Math.round(s[k] * 10) / 10;
    }
    this.k++;
    this.emit('sample', s);
  }

  diagnostics() {
    return {
      counters: this.counters ? (this.counters.fresh() ? 'ok' : (this.counters.error || 'pas de données')) : 'non utilisé',
      nvidia: this.nv ? (this.nv.fresh() ? 'ok' : 'pas de données') : 'non utilisé',
    };
  }
}

// ---------------------------------------------------------------------------
// Échantillonneur de démonstration (accéléré)
// ---------------------------------------------------------------------------
class DemoSampler extends EventEmitter {
  constructor({ scenario, speed = 10 }) { super(); this.scenario = scenario; this.speed = speed; }
  start() {
    const DP = require('../shared/demo-perf');
    const start = Date.now();
    this.k = 0;
    this.timer = setInterval(() => {
      this.emit('sample', DP.sample(this.scenario, this.k, start + this.k * 1000));
      this.k++;
    }, 1000 / this.speed);
  }
  stop() { clearInterval(this.timer); }
  diagnostics() { return { demo: this.scenario }; }
}

module.exports = { LiveSampler, DemoSampler, NvidiaStream };
