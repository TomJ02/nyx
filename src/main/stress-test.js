'use strict';
// Test de chauffe : 8 s de repos, 120 s de charge sur tous les cœurs, 30 s de récupération.
// La charge est faite de calculs flottants (comparable à un jeu exigeant ou un rendu),
// pas d'instructions AVX extrêmes : le test reste représentatif sans maltraiter le matériel.
const os = require('os');
const { Worker } = require('worker_threads');
const { EventEmitter } = require('events');
const si = require('systeminformation');
const { LiveSampler } = require('./perf-sampler');
const T = require('../shared/hwtests');

const IS_WIN = process.platform === 'win32';

// Code du fil de calcul, chargé depuis une chaîne : fonctionne aussi dans l'archive empaquetée
const WORKER_CODE = `
const { parentPort } = require('worker_threads');
let x = 0.5;
for (;;) {
  for (let i = 1; i < 2000000; i++) { x = Math.sqrt(x * 1.0000001 + i) * Math.sin(x + i) + Math.cos(i * 0.0001); }
  if (x === 1234.5) parentPort.postMessage(x);
}`;

class StressTest extends EventEmitter {
  constructor({ demo, scenario, getSnapshot, collector }) {
    super();
    this.demo = demo;
    this.scenario = scenario;
    this.getSnapshot = getSnapshot;
    this.collector = collector;
    this.workers = [];
    this.samples = [];
    this.phase = 'idle';
    this.phaseK = 0;
    this.temp = null;
    this.hot = 0;
  }

  start() {
    this.startedAt = Date.now();
    this.id = `stress-${this.startedAt}`;
    this.setPhase('baseline');
    if (this.demo) {
      this.timer = setInterval(() => this.onSample(Object.assign({ t: Date.now() }, T.demoStressSample(this.scenario, this.phase, this.phaseK))), 100);
      return;
    }
    const snap = this.getSnapshot() || {};
    this.isAdmin = !!(snap.meta && snap.meta.isAdmin);
    const baseMHz = snap.cpu && snap.cpu.speedBase ? snap.cpu.speedBase * 1000 : null;
    this.sampler = new LiveSampler({ getSnapshot: this.getSnapshot, getCpuTemp: () => this.temp, baseMHz });
    this.sampler.on('sample', (s) => this.onSample(s));
    this.sampler.start();
    // Température rafraîchie chaque seconde pendant le test (LHM, sinon ACPI en administrateur)
    this.tempTimer = setInterval(() => this.pollTemp(), 1000);
    this.pollTemp();
  }

  async pollTemp() {
    if (this.polling || !this.collector) return;
    this.polling = true;
    try {
      await this.collector.tickLhm();
      let t = this.collector.lhm && this.collector.lhm.cpuTemp != null ? this.collector.lhm.cpuTemp : null;
      if (t == null && (!IS_WIN || this.isAdmin)) {
        const r = await si.cpuTemperature().catch(() => null);
        if (r && r.main > 0 && r.main < 130) t = r.main;
      }
      this.temp = t;
    } finally {
      this.polling = false;
    }
  }

  lhmExtras() {
    const lhm = this.collector && this.collector.lhm;
    if (!lhm) return {};
    const fans = (lhm.fans || []).filter((f) => f.kind !== 'gpu' && f.rpm > 0).map((f) => f.rpm);
    const pw = (lhm.sensors || []).find((s) => s.kind === 'cpu' && /power/i.test(s.group) && /package|cpu/i.test(s.name));
    return { fan: fans.length ? fans.reduce((a, b) => a + b, 0) / fans.length : null, power: pw ? pw.value : null };
  }

  setPhase(p) {
    if (p === 'load') this.startWorkers();
    if (this.phase === 'load' && p !== 'load') this.stopWorkers();
    this.phase = p;
    this.phaseK = 0;
  }

  startWorkers() {
    const n = Math.max(1, os.cpus().length);
    for (let i = 0; i < n; i++) {
      try { this.workers.push(new Worker(WORKER_CODE, { eval: true })); } catch (_) { /* fil indisponible */ }
    }
  }

  stopWorkers() {
    for (const w of this.workers) { try { w.terminate(); } catch (_) { /* déjà arrêté */ } }
    this.workers = [];
  }

  onSample(raw) {
    if (this.phase === 'idle' || this.phase === 'done') return;
    const extra = this.demo ? {} : this.lhmExtras();
    const s = { t: raw.t, phase: this.phase, k: this.phaseK, cpu: raw.cpu != null ? Math.round(raw.cpu) : null, temp: raw.temp != null ? raw.temp : null, perf: raw.perf != null ? raw.perf : null, fan: raw.fan != null ? raw.fan : (extra.fan != null ? Math.round(extra.fan) : null), power: raw.power != null ? raw.power : extra.power };
    this.samples.push(s);
    this.phaseK++;
    // Arrêt de sécurité : deux secondes consécutives à 98 °C ou plus
    if (this.phase === 'load') {
      this.hot = s.temp != null && s.temp >= T.STRESS.safety ? this.hot + 1 : 0;
      if (this.hot >= 2) { this.aborted = true; this.setPhase('recovery'); }
    }
    if (this.phase === 'baseline' && this.phaseK >= T.STRESS.baseline) this.setPhase('load');
    else if (this.phase === 'load' && this.phaseK >= T.STRESS.load) this.setPhase('recovery');
    else if (this.phase === 'recovery' && this.phaseK >= T.STRESS.recovery) { this.finish(); return; }
    this.emit('sample', s);
  }

  // Arrêt demandé : pendant la charge, on garde ce qui a été mesuré
  stop(cancel) {
    if (cancel || this.phase === 'baseline') { this.cancelled = true; this.finish(); return; }
    this.stopped = true;
    this.finish();
  }

  finish() {
    if (this.phase === 'done') return;
    this.stopWorkers();
    this.phase = 'done';
    clearInterval(this.timer);
    clearInterval(this.tempTimer);
    if (this.sampler) { this.sampler.stop(); this.sampler.removeAllListeners(); }
    this.emit('done', this.cancelled ? null : {
      id: this.id, startedAt: this.startedAt, endedAt: Date.now(), demo: !!this.demo, aborted: !!this.aborted, stopped: !!this.stopped,
      samples: this.samples,
    });
  }
}

module.exports = { StressTest };
