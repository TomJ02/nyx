'use strict';
// Nyx : processus principal Electron
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Menu, globalShortcut, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { Collector } = require('./collector');
const { relaunchAsAdmin } = require('./windows-probe');
const { createEngine } = require('../shared/engine');
const { createDemo } = require('../shared/demo');
const { LiveSampler, DemoSampler } = require('./perf-sampler');
const Bottleneck = require('../shared/bottleneck');
const HwTests = require('../shared/hwtests');
const { StressTest } = require('./stress-test');
const { DiskTest, toolStatus, downloadTool } = require('./disk-test');
const Repairs = require('../shared/repairs');
const RepairRunner = require('./repairs');
const os = require('os');

const FAST_MS = 2000;
const MEDIUM_MS = 10000;
const DEEP_MS = 5 * 60 * 1000;

let win = null;
let collector = null;
let engine = createEngine();
let demo = null;
let source = 'live';
let lastState = null;
let processesFocus = false;
const timers = [];

const demoArg = process.argv.find((a) => a.startsWith('--demo'));
if (demoArg) source = `demo:${demoArg.split('=')[1] || 'desktop'}`;

app.setAppUserModelId('fr.tauma.nyx');

// Outils Windows ouvrables depuis l'interface (liste fermée)
// Les commandes passent par « start » (ShellExecute) pour que Windows affiche
// lui-même l'invite UAC quand l'outil demande des droits administrateur.
const TOOLS = {
  devmgmt: { cmd: 'devmgmt.msc' },
  diskmgmt: { cmd: 'diskmgmt.msc' },
  eventvwr: { cmd: 'eventvwr.msc' },
  reliability: { cmd: 'perfmon.exe /rel' },
  taskmgr: { cmd: 'taskmgr.exe' },
  cleanmgr: { cmd: 'cleanmgr.exe' },
  mdsched: { cmd: 'mdsched.exe' },
  resmon: { cmd: 'resmon.exe' },
  storage: 'ms-settings:storagesense',
  security: 'windowsdefender:',
  network: 'ms-settings:network-status',
  update: 'ms-settings:windowsupdate',
  power: 'ms-settings:powersleep',
  graphics: 'ms-settings:display-advancedgraphics',
};

function createWindow() {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#050816',
    title: 'Nyx',
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#050816', symbolColor: '#aab6dd', height: 48 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) {
      win.webContents.toggleDevTools();
    }
  });
  // Aucun lien ne s'ouvre dans l'application : on passe par le navigateur
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function publish() {
  try {
    const snap = source.startsWith('demo:') ? demo.snapshot() : collector.snapshot();
    // Liaison PCIe de la carte graphique : mesurée en charge pendant la dernière mesure de performances
    const withPcie = perfHistory.find((h) => h.summary && h.summary.pcie && h.demo === source.startsWith('demo:'));
    if (withPcie) snap.gpuLink = { width: withPcie.summary.pcie.w, widthMax: withPcie.summary.pcie.wMax, gen: withPcie.summary.pcie.g, genMax: withPcie.summary.pcie.gMax };
    snap.tests = testsForSnapshot(snap);
    lastState = engine.process(snap);
    send('nyx:state', lastState);
  } catch (err) {
    console.error('[nyx] analyse :', err);
  }
}

function clearTimers() { while (timers.length) clearInterval(timers.pop()); }

async function startLive() {
  clearTimers();
  if (!collector) {
    collector = new Collector();
    await collector.init();
  }
  publish();
  timers.push(setInterval(async () => { await collector.tickFast(); publish(); }, FAST_MS));
  timers.push(setInterval(() => collector.tickMedium(), MEDIUM_MS));
  let procCount = 0;
  timers.push(setInterval(() => {
    procCount++;
    if (processesFocus || procCount % 4 === 0) collector.tickProcesses();
  }, 4000));
  timers.push(setInterval(() => runDeep(), DEEP_MS));
  setTimeout(() => collector.tickProcesses(), 1500);
  setTimeout(() => runDeep(), 1200);
}

async function runDeep() {
  if (!collector || source !== 'live') return;
  send('nyx:deep', { running: true });
  await collector.tickDeep();
  send('nyx:deep', { running: false, at: Date.now() });
  publish();
}

function startDemo(name) {
  clearTimers();
  demo = createDemo(name);
  publish();
  timers.push(setInterval(publish, FAST_MS));
}

async function setSource(next) {
  if (perf.state !== 'idle') perfFinish(true);
  if (test.kind === 'stress' && test.runner) test.runner.stop(true);
  if (test.kind === 'disk' && test.runner) test.runner.cancel();
  source = next;
  engine = createEngine();
  if (next.startsWith('demo:')) startDemo(next.slice(5));
  else await startLive();
  return { source };
}

// ---------------------------------------------------------------------------
// Mesure de performances (goulot d'étranglement)
// ---------------------------------------------------------------------------
const PERF_MAX_HISTORY = 12;
const perf = { state: 'idle', sampler: null, samples: [], duration: 300, countdownEnds: 0, timer: null, startedAt: 0 };
let perfHistory = [];

function perfFile() { return path.join(app.getPath('userData'), 'perf-sessions.json'); }
function loadPerf() {
  try { perfHistory = JSON.parse(fs.readFileSync(perfFile(), 'utf8')) || []; } catch (_) { perfHistory = []; }
}
function savePerf() {
  fs.writeFile(perfFile(), JSON.stringify(perfHistory), 'utf8', () => {});
}
function perfSummaries() {
  return perfHistory.map((h) => Object.assign({ demo: !!h.demo }, h.summary || { id: h.session.id, startedAt: h.session.startedAt, title: 'Mesure sans charge suffisante' }));
}
function perfStatus(extra) {
  const elapsed = perf.samples.length ? (perf.samples[perf.samples.length - 1].t - perf.samples[0].t) / 1000 : 0;
  send('nyx:perf', Object.assign({
    state: perf.state, duration: perf.duration, elapsed,
    countdown: perf.state === 'countdown' ? Math.max(0, Math.ceil((perf.countdownEnds - Date.now()) / 1000)) : 0,
    count: perf.samples.length, demo: source.startsWith('demo:'),
  }, extra || {}));
}

function perfStart(opts) {
  if (perf.state !== 'idle') return { ok: false, state: perf.state };
  const o = opts || {};
  perf.duration = Math.max(30, Math.min(1800, Number(o.duration) || 300));
  const delay = Math.max(0, Math.min(30, Number(o.delay) || 0));
  perf.samples = [];
  if (delay > 0) {
    perf.state = 'countdown';
    perf.countdownEnds = Date.now() + delay * 1000;
    perf.timer = setInterval(() => {
      if (Date.now() >= perf.countdownEnds) { clearInterval(perf.timer); perfBegin(); } else perfStatus();
    }, 250);
    perfStatus();
  } else perfBegin();
  return { ok: true };
}

function perfBegin() {
  perf.state = 'running';
  perf.samples = [];
  perf.startedAt = Date.now();
  const isDemo = source.startsWith('demo:');
  perf.sampler = isDemo
    ? new DemoSampler({ scenario: source.slice(5), speed: 10 })
    : new LiveSampler({ getSnapshot: () => lastState && lastState.snapshot, getCpuTemp: () => (collector ? collector.cpuTemp().value : null) });
  perf.sampler.on('sample', (s) => {
    perf.samples.push(s);
    const live = Bottleneck.liveShares(perf.samples);
    perfStatus({ sample: s, live });
    if ((s.t - perf.samples[0].t) / 1000 >= perf.duration) perfFinish(false);
  });
  perf.sampler.start();
  perfStatus();
}

function perfFinish(cancel) {
  clearInterval(perf.timer);
  if (perf.sampler) { perf.sampler.stop(); perf.sampler.removeAllListeners(); }
  const wasRunning = perf.state === 'running';
  const diagnostics = perf.sampler ? perf.sampler.diagnostics() : null;
  perf.sampler = null;
  perf.state = 'idle';
  if (cancel || !wasRunning || perf.samples.length < 10) {
    perf.samples = [];
    perfStatus({ cancelled: true, reason: wasRunning && !cancel ? 'short' : 'cancelled' });
    return null;
  }
  const isDemo = source.startsWith('demo:');
  const session = { id: `m${perf.startedAt}`, startedAt: perf.samples[0].t, endedAt: perf.samples[perf.samples.length - 1].t, demo: isDemo, samples: perf.samples, diagnostics };
  let summary = null;
  try {
    const res = Bottleneck.analyzeSession(session, lastState && lastState.snapshot, lastState && lastState.analysis.issues ? lastState.analysis : null, perfSummaries());
    if (res.ok) summary = Object.assign(res.summary, { pcie: res.pcie || null });
  } catch (err) { console.error('[nyx] analyse de la mesure :', err); }
  perfHistory.unshift({ session, summary, demo: isDemo });
  perfHistory = perfHistory.slice(0, PERF_MAX_HISTORY);
  savePerf();
  perf.samples = [];
  perfStatus({ done: session.id });
  if (Notification.isSupported()) {
    const n = new Notification({ title: 'Nyx : mesure terminée', body: summary ? summary.title : 'Pas assez de charge pendant la mesure pour conclure.', icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png') });
    n.on('click', () => { if (win) { win.show(); win.focus(); } });
    n.show();
  }
  return session.id;
}

// ---------------------------------------------------------------------------
// Tests matériels : chauffe du processeur et vitesse des disques
// ---------------------------------------------------------------------------
let testStore = { stress: [], disks: [] };
const test = { kind: null, runner: null };

function testFile() { return path.join(app.getPath('userData'), 'tests.json'); }
function loadTests() { try { testStore = Object.assign({ stress: [], disks: [] }, JSON.parse(fs.readFileSync(testFile(), 'utf8'))); } catch (_) { /* aucun test encore */ } }
function saveTests() { fs.writeFile(testFile(), JSON.stringify(testStore), 'utf8', () => {}); }
function testStatus(extra) { send('nyx:test', Object.assign({ kind: test.kind, running: !!test.kind }, extra || {})); }
function isDemo() { return source.startsWith('demo:'); }
// Résultats du mode courant : le vrai PC, ou le PC simulé de la démo choisie
function sameMode(r) { return isDemo() ? r.source === source : !r.demo; }

// Derniers résultats utiles au diagnostic (même mode : réel ou démo)
function testsForSnapshot(snap) {
  const stress = testStore.stress.find((r) => sameMode(r) && r.summary);
  const disks = {};
  for (const d of (snap.disks || [])) {
    const key = d.serial || d.name;
    const hit = testStore.disks.find((r) => sameMode(r) && r.summary && r.key === key);
    if (hit) disks[d.id] = hit.summary;
  }
  return { stress: stress ? stress.summary : null, disks };
}

function busy() {
  if (perf.state !== 'idle') return 'Une mesure du goulot d\u2019étranglement est en cours.';
  if (test.kind) return 'Un test est déjà en cours.';
  if (repair.running) return 'Une réparation est en cours.';
  return null;
}

function stressStart() {
  const why = busy();
  if (why) return { ok: false, error: why };
  const snap = lastState && lastState.snapshot;
  const runner = new StressTest({ demo: isDemo(), scenario: source.slice(5), getSnapshot: () => lastState && lastState.snapshot, collector });
  test.kind = 'stress';
  test.runner = runner;
  runner.on('sample', (s) => testStatus({ phase: runner.phase, sample: s, aborted: !!runner.aborted }));
  runner.on('done', (run) => {
    test.kind = null;
    test.runner = null;
    if (!run) { testStatus({ cancelled: true }); return; }
    run.source = source;
    const res = HwTests.analyzeStress(run, { isLaptop: snap && snap.meta.isLaptop, platform: Bottleneck.platformOf(snap && snap.cpu, snap && snap.meta.isLaptop), cpuBrand: snap && snap.cpu.brand });
    run.summary = res.ok ? Object.assign(res.summary, { text: res.verdict.text, expert: res.verdict.expert }) : null;
    testStore.stress.unshift(run);
    testStore.stress = testStore.stress.slice(0, 10);
    saveTests();
    testStatus({ done: run.id, kindDone: 'stress' });
    publish();
  });
  runner.start();
  testStatus({ phase: 'baseline' });
  return { ok: true };
}

async function diskStart(diskId) {
  const why = busy();
  if (why) return { ok: false, error: why };
  const snap = lastState && lastState.snapshot;
  const disk = snap && snap.disks.find((d) => d.id === diskId);
  if (!disk) return { ok: false, error: 'Disque introuvable.' };
  const vols = (disk.volumes || []).filter((v) => v.size > 2 * 1024 ** 3).sort((a, b) => (b.available || 0) - (a.available || 0));
  if (!vols.length && !isDemo()) return { ok: false, error: 'Ce disque n\u2019a pas de lecteur avec une lettre : Nyx ne peut pas y écrire son fichier de test.' };
  if (!isDemo()) {
    const st = await toolStatus();
    if (!st.platform) return { ok: false, error: 'Le test de vitesse fonctionne sous Windows.' };
    if (!st.available) return { ok: false, needTool: true };
  }
  const runner = new DiskTest({ disk, volume: vols[0] || { mount: '', available: 0 }, demo: isDemo(), onPhase: (p) => testStatus({ diskId, step: p }) });
  test.kind = 'disk';
  test.runner = runner;
  testStatus({ diskId, step: { index: 0, total: 4, label: 'Préparation du fichier de test' } });
  runner.run().then((run) => {
    if (!run) { testStatus({ cancelled: true, diskId }); return; }
    run.source = source;
    const res = HwTests.analyzeDisk(run, disk, testStore.disks.filter((r) => sameMode(r) && r.results).map((r) => ({ diskId: r.diskId, letters: r.letters, kind: r.disk && r.disk.kind, results: r.results })));
    run.summary = res.ok ? Object.assign(res.summary, { text: res.verdict.text }) : null;
    testStore.disks.unshift(run);
    testStore.disks = testStore.disks.slice(0, 30);
    saveTests();
    testStatus({ done: run.id, kindDone: 'disk', diskId });
    publish();
  }).catch((err) => {
    testStatus({ error: `Test interrompu : ${err.message}`, diskId });
  }).finally(() => { test.kind = null; test.runner = null; testStatus({}); });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
ipcMain.handle('nyx:get-state', () => lastState);
ipcMain.handle('nyx:perf-start', (_e, opts) => {
  if (test.kind || repair.running) return { ok: false, state: 'test' };
  return perfStart(opts);
});
ipcMain.handle('nyx:test-results', () => ({ stress: testStore.stress.filter(sameMode), disks: testStore.disks.filter(sameMode), running: test.kind }));
ipcMain.handle('nyx:test-stress-start', () => stressStart());
ipcMain.handle('nyx:test-stop', (_e, cancel) => {
  if (test.kind === 'stress' && test.runner) test.runner.stop(!!cancel);
  if (test.kind === 'disk' && test.runner) test.runner.cancel();
  return true;
});
ipcMain.handle('nyx:test-disk-start', (_e, diskId) => diskStart(String(diskId || '')));
ipcMain.handle('nyx:test-tool', () => (isDemo() ? { available: true, platform: true, demo: true } : toolStatus()));
ipcMain.handle('nyx:test-tool-download', async () => {
  try {
    await downloadTool((pct) => testStatus({ download: pct }));
    testStatus({ download: 100, downloaded: true });
    return { ok: true };
  } catch (err) {
    testStatus({ download: null });
    return { ok: false, error: err.message };
  }
});
// ---------------------------------------------------------------------------
// Réparations en un clic
// ---------------------------------------------------------------------------
let repairHistory = [];
const repair = { running: null };
const REPAIR_MAX_HISTORY = 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function repairFile() { return path.join(app.getPath('userData'), 'repairs.json'); }
function loadRepairs() { try { const v = JSON.parse(fs.readFileSync(repairFile(), 'utf8')); if (Array.isArray(v)) repairHistory = v; } catch (_) { /* aucune réparation encore */ } }
function saveRepairs() { try { fs.writeFileSync(repairFile(), JSON.stringify(repairHistory.slice(0, REPAIR_MAX_HISTORY))); } catch (_) { /* disque plein ou protégé */ } }
function repairStatus(extra) { send('nyx:repair', Object.assign({ running: repair.running }, extra || {})); }

// Les problèmes que cette réparation est censée régler (pour le bilan avant/après)
function sameTarget(a, b) {
  const x = a || {}; const y = b || {};
  if (x.letter || y.letter) return String(x.letter || '').toUpperCase() === String(y.letter || '').toUpperCase();
  if (x.deviceId || y.deviceId) return x.deviceId === y.deviceId;
  return true;
}
function linkedIssues(id, params) {
  const a = lastState && lastState.analysis;
  if (!a) return [];
  const key = id === 'disk-fix' ? 'disk-check' : id;
  return a.issues.filter((it) => it.repair && it.repair.id === key && sameTarget(it.repair.params, params))
    .map((it) => ({ id: it.id, title: it.title, severity: it.severity }));
}

// Paramètres vérifiés contre ce que Nyx voit réellement sur le PC (rien n'est pris tel quel de l'interface)
function validateRepair(id, params) {
  const c = Repairs.byId[id];
  if (!c) return { error: 'Réparation inconnue.' };
  const snap = lastState && lastState.snapshot;
  const p = params || {};
  const av = Repairs.availability(id, snap);
  if (!av.ok) return { error: av.why };
  if (c.target === 'volume') {
    const L = String(p.letter || '').toUpperCase();
    if (!/^[A-Z]:$/.test(L) || !av.volumes.some((v) => v.letter === L)) return { error: 'Lecteur introuvable.' };
    return { params: { letter: L } };
  }
  if (c.target === 'device') {
    const d = av.devices.find((x) => x.deviceId === p.deviceId);
    if (!d) return { error: 'Périphérique introuvable ou non réparable à chaud.' };
    return { params: { deviceId: d.deviceId, code: d.code, name: d.name } };
  }
  if (c.target === 'items') {
    const ok = Repairs.CLEAN_ITEMS.map((x) => x.id);
    const items = [...new Set((p.items || []).filter((x) => ok.includes(x)))];
    if (!items.length) return { error: 'Rien n’est coché.' };
    return { params: { items } };
  }
  return { params: {} };
}

function systemFree() {
  try { const st = fs.statfsSync(`${process.env.SystemDrive || 'C:'}\\`); return st.bavail * st.bsize; } catch (_) { return null; }
}

async function runRepairLive(id, params, opts, onEv) {
  const c = Repairs.byId[id];
  const elevate = c.admin && !(collector && collector.isAdmin);
  if (id !== 'cleanup') return RepairRunner.runScript(id, params, { elevate, restore: !!opts.restore && c.restore }, onEv);
  const free0 = systemFree();
  const sysItems = params.items.filter((x) => x !== 'recycle');
  let out = { result: { items: {} } };
  if (sysItems.length) out = await RepairRunner.runScript('cleanup', { items: sysItems, userTemp: os.tmpdir() }, { elevate }, onEv);
  if (!out.declined && !out.error && params.items.includes('recycle')) {
    const u = await RepairRunner.runScript('cleanup-user', {}, { elevate: false }, onEv);
    if (u.result) { out.result = out.result || {}; out.result.items = out.result.items || {}; out.result.items.recycle = u.result.recycle; }
  }
  const free1 = systemFree();
  if (out.result && free0 != null && free1 != null) out.result.freed = free1 - free0;
  return out;
}

async function runRepairDemo(id, params, opts, onEv) {
  const c = Repairs.byId[id];
  const plan = Repairs.demoPlan(id, params, source.slice(5), { restore: !!opts.restore && c.restore });
  if (c.admin) { onEv({ phase: 'uac' }); await sleep(1500); }
  onEv({ phase: 'running' });
  for (const [key, ms] of plan.steps) {
    if (!repair.running) break;
    onEv({ phase: 'step', key });
    await sleep(ms);
  }
  return { result: plan.result };
}

async function repairRun(id, params, opts) {
  const before = linkedIssues(id, params);
  const startedAt = Date.now();
  repair.running = { id, params, opts: { restore: !!opts.restore && !!Repairs.byId[id].restore }, startedAt, phase: 'starting', steps: [] };
  repairStatus();
  const onEv = (ev) => {
    if (!repair.running) return;
    if (ev.phase === 'step') {
      repair.running.steps.push({ key: ev.key, at: Date.now() });
      repair.running.phase = 'running';
    } else repair.running.phase = ev.phase;
    repairStatus();
  };
  let out;
  try {
    out = isDemo() ? await runRepairDemo(id, params, opts, onEv) : await runRepairLive(id, params, opts, onEv);
  } catch (err) {
    out = { error: err.message };
  }
  // Nouvelle analyse pour voir si le problème a disparu
  if (!out.declined && !out.error && repair.running) {
    repair.running.phase = 'checking';
    repairStatus();
    try {
      if (isDemo()) { demo.applyRepair(id, params, out.result); await sleep(900); publish(); }
      else if (collector) {
        await collector.tickMedium(true);
        if (!['explorer', 'audio', 'power-balanced', 'network-light'].includes(id)) await runDeep();
        else { await collector.tickFast(); publish(); }
      }
      if (id === 'network-light' && out.result) {
        const inet = lastState && lastState.snapshot.network && lastState.snapshot.network.internet;
        out.result.internet = inet ? !!inet.ok : null;
      }
    } catch (_) { /* l'analyse suivante corrigera */ }
  }
  const after = linkedIssues(id, params);
  const entry = {
    id, params, at: startedAt, endedAt: Date.now(), source, demo: isDemo(),
    declined: !!out.declined, error: out.error || null, result: out.result || null,
    steps: repair.running ? repair.running.steps : [],
    resolved: before.filter((b) => !after.some((a) => a.id === b.id)).map((b) => b.title),
    improved: before.filter((b) => after.some((a) => a.id === b.id && RANK_SEV[a.severity] < RANK_SEV[b.severity]))
      .map((b) => ({ title: b.title, from: b.severity, to: after.find((a) => a.id === b.id).severity })),
    remaining: after.map((a) => a.title),
  };
  const d = Repairs.describe(entry);
  entry.summary = { severity: d.severity, title: d.title };
  if (!entry.declined) {
    repairHistory.unshift(entry);
    repairHistory = repairHistory.slice(0, REPAIR_MAX_HISTORY);
    saveRepairs();
  }
  repair.running = null;
  repairStatus({ done: entry });
  if (win && !win.isDestroyed() && !win.isFocused() && Notification.isSupported() && !entry.declined) {
    new Notification({ title: `Nyx : ${Repairs.byId[id].title}`, body: d.title }).show();
  }
  return entry;
}
const RANK_SEV = { info: 0, warning: 1, critical: 2 };

ipcMain.handle('nyx:repair-info', () => ({
  platform: RepairRunner.IS_WIN || isDemo(), demo: isDemo(), admin: !!(collector && collector.isAdmin),
  running: repair.running, history: repairHistory.filter(sameMode),
}));
ipcMain.handle('nyx:repair-prepare', async (_e, id, params) => {
  if (id === 'cleanup') {
    if (isDemo()) { await sleep(700); return { sizes: Repairs.demoSizes(source.slice(5)) }; }
    if (!RepairRunner.IS_WIN) return { sizes: null };
    return { sizes: await RepairRunner.scanCleanup(os.tmpdir()) };
  }
  if (id === 'network-reset') {
    if (isDemo() || !RepairRunner.IS_WIN) return { staticIp: [] };
    return { staticIp: await RepairRunner.scanStaticIp() };
  }
  return {};
});
ipcMain.handle('nyx:repair-run', (_e, id, params, opts) => {
  const why = busy();
  if (why) return { ok: false, error: why };
  if (!isDemo() && !RepairRunner.IS_WIN) return { ok: false, error: 'Les réparations fonctionnent sous Windows.' };
  const v = validateRepair(String(id || ''), params);
  if (v.error) return { ok: false, error: v.error };
  repairRun(String(id), v.params, opts || {});
  return { ok: true };
});
ipcMain.handle('nyx:repair-reboot', () => {
  if (isDemo() || !RepairRunner.IS_WIN) return { ok: false, demo: isDemo() };
  execFile('shutdown.exe', ['/r', '/t', '15', '/c', 'Nyx : redémarrage pour terminer la réparation.'], { windowsHide: true }, () => {});
  return { ok: true };
});

ipcMain.handle('nyx:perf-stop', (_e, cancel) => {
  if (perf.state === 'countdown') { perfFinish(true); return null; }
  if (perf.state === 'running') return perfFinish(!!cancel);
  return null;
});
ipcMain.handle('nyx:perf-state', () => ({ state: perf.state, duration: perf.duration, history: perfSummaries() }));
ipcMain.handle('nyx:perf-history', () => perfSummaries());
ipcMain.handle('nyx:perf-session', (_e, id) => { const h = perfHistory.find((x) => x.session.id === id); return h ? h.session : null; });
ipcMain.handle('nyx:perf-delete', (_e, id) => {
  perfHistory = perfHistory.filter((x) => x.session.id !== id);
  savePerf();
  return perfSummaries();
});
ipcMain.handle('nyx:get-logs', () => engine.logs());
ipcMain.handle('nyx:get-source', () => ({ source, platform: process.platform, version: app.getVersion() }));
ipcMain.handle('nyx:set-source', (_e, next) => {
  if (typeof next !== 'string' || !/^(live|demo:(desktop|laptop|healthy))$/.test(next)) return { source };
  if (repair.running) return { source, busy: 'Une réparation est en cours.' };
  return setSource(next);
});
ipcMain.handle('nyx:rescan', async () => {
  if (source === 'live') { await runDeep(); await collector.tickMedium(); publish(); }
  return true;
});
ipcMain.handle('nyx:processes-focus', (_e, on) => {
  processesFocus = !!on;
  if (processesFocus && collector && source === 'live') collector.tickProcesses().then(publish);
  return true;
});
ipcMain.handle('nyx:relaunch-admin', () => relaunchAsAdmin(app));
// Redémarre directement dans le BIOS/UEFI (shutdown /r /fw). Windows demande l'élévation si besoin.
// L'interface affiche une confirmation avant d'appeler cette action.
function rebootToFirmware() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    const cmd = "$p = Start-Process -FilePath shutdown.exe -ArgumentList '/r','/fw','/t','5' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 120000 }, (err) => resolve(!err));
  });
}

ipcMain.handle('nyx:open-tool', (_e, id) => {
  if (id === 'firmware') return source === 'live' ? rebootToFirmware() : false;
  if (process.platform !== 'win32' || !Object.prototype.hasOwnProperty.call(TOOLS, id)) return false;
  const t = TOOLS[id];
  if (typeof t === 'string') { shell.openExternal(t); return true; }
  try {
    // Liste fermée ci-dessus : aucune donnée utilisateur dans la commande
    const child = spawn('cmd.exe', ['/d', '/c', `start "" ${t.cmd}`], {
      detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch (_) { return false; }
});
ipcMain.handle('nyx:open-link', (_e, url) => {
  if (typeof url === 'string' && /^https:\/\/(github\.com|www\.crystalmark\.info|learn\.microsoft\.com|support\.microsoft\.com)\//.test(url)) {
    shell.openExternal(url);
    return true;
  }
  return false;
});
ipcMain.handle('nyx:save-report', async (_e, { html, json }) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const res = await dialog.showSaveDialog(win, {
    title: 'Enregistrer le rapport de diagnostic',
    defaultPath: path.join(app.getPath('documents'), `Rapport Nyx ${stamp}.html`),
    filters: [{ name: 'Page web (rapport lisible)', extensions: ['html'] }, { name: 'Données brutes JSON', extensions: ['json'] }],
  });
  if (res.canceled || !res.filePath) return null;
  const isJson = res.filePath.toLowerCase().endsWith('.json');
  fs.writeFileSync(res.filePath, isJson ? json : html, 'utf8');
  shell.showItemInFolder(res.filePath);
  return res.filePath;
});

// Reprise des données enregistrées sous l'ancien nom (« Nyx Diagnostic ») : mesures, tests, réparations, DiskSpd
function migrateUserData() {
  try {
    const now = app.getPath('userData');
    const old = path.join(path.dirname(now), 'Nyx Diagnostic');
    if (old === now || !fs.existsSync(old)) return;
    fs.mkdirSync(now, { recursive: true });
    for (const f of ['perf-sessions.json', 'tests.json', 'repairs.json']) {
      const a = path.join(old, f);
      const b = path.join(now, f);
      if (fs.existsSync(a) && !fs.existsSync(b)) fs.copyFileSync(a, b);
    }
    const ta = path.join(old, 'tools');
    const tb = path.join(now, 'tools');
    if (fs.existsSync(ta) && !fs.existsSync(tb)) fs.cpSync(ta, tb, { recursive: true });
  } catch (_) { /* rien à reprendre */ }
}

app.whenReady().then(async () => {
  migrateUserData();
  loadPerf();
  loadTests();
  loadRepairs();
  createWindow();
  // Ctrl+Alt+M : démarrer ou arrêter une mesure, même depuis un jeu en plein écran
  try {
    globalShortcut.register('CommandOrControl+Alt+M', () => {
      if (perf.state === 'idle') { if (!test.kind) perfStart({ duration: perf.duration || 300, delay: 0 }); }
      else perfFinish(perf.state === 'countdown');
    });
  } catch (_) { /* raccourci déjà pris par un autre programme */ }
  await setSource(source);
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => {
  clearTimers();
  if (perf.sampler) perf.sampler.stop();
  if (test.runner && test.kind === 'stress') test.runner.stop(true);
  if (test.runner && test.kind === 'disk') test.runner.cancel();
  if (collector) collector.dispose();
  app.quit();
});
