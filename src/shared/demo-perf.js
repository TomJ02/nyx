// Mesures simulées pour le mode démo : une seconde de jeu ou de travail, par scénario.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NyxDemoPerf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const GB = 1024 ** 3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // Bruit pseudo-aléatoire reproductible
  function rnd(seed) { const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }
  const wave = (k, period, amp) => Math.sin((k / period) * Math.PI * 2) * amp;

  const SCENARIOS = {
    // Ryzen 7 5800X + RTX 3070, mémoire bridée à 2133 : le thread principal du jeu sature
    desktop: (k) => {
      const scene = k % 70 < 14 ? 'gpu-heavy' : 'city';
      const threads = 16;
      const main = scene === 'city' ? clamp(91 + wave(k, 9, 5) + rnd(k) * 5, 70, 100) : clamp(72 + rnd(k) * 10, 50, 100);
      const cores = Array.from({ length: threads }, (_, i) => (i === (k >> 3) % threads ? main : clamp(28 + rnd(k * 3 + i) * 34 + (i < 8 ? 10 : 0), 2, 85)));
      const cpu = cores.reduce((a, b) => a + b, 0) / threads;
      const gpu = scene === 'city' ? clamp(64 + wave(k, 11, 7) + rnd(k + 9) * 6, 40, 90) : clamp(95 + rnd(k + 4) * 4, 85, 99);
      return {
        cpu, cores, hot: Math.max(...cores), perf: clamp(112 + rnd(k + 2) * 6 - (k % 50 > 44 ? 14 : 0), 80, 125), temp: clamp(87 + wave(k, 13, 3) + rnd(k + 5) * 2, 70, 97),
        gpu, igpu: null, vram: clamp(74 + wave(k, 40, 4), 60, 90), vramUsed: 8 * GB * clamp(0.74 + wave(k, 40, 0.04), 0.6, 0.9), gpuTemp: 70 + rnd(k) * 3, gpuPow: clamp(gpu * 0.9, 20, 100),
        pcie: { w: 16, wMax: 16, g: 4, gMax: 4 },
        ram: clamp(71 + wave(k, 60, 3), 60, 80), faults: 8 + rnd(k + 7) * 20,
        disk: { busy: clamp(6 + rnd(k + 8) * 14 + (k % 37 === 0 ? 60 : 0), 0, 100), lat: 0.4 + rnd(k) * 0.6, id: 'disk0', letters: 'C: F:' },
        apps: [{ name: 'Cyberpunk2077.exe', gpu: gpu - 2 }, { name: 'Discord.exe', gpu: 1 }],
        procs: k % 5 === 0 ? [{ name: 'Cyberpunk2077.exe', cpu: cpu * 0.78, mem: 7.1 * GB }, { name: 'chrome.exe', cpu: 6.5 + rnd(k) * 3, mem: 1.8 * GB }, { name: 'Discord.exe', cpu: 3.1 + rnd(k + 1) * 2, mem: 0.6 * GB }, { name: 'steamwebhelper.exe', cpu: 1.2, mem: 0.4 * GB }] : null,
      };
    },
    // Portable i5 + Iris Xe, 8 Go : mémoire saturée et processeur qui chauffe
    laptop: (k) => {
      const threads = 8;
      const swapping = k % 40 > 8;
      const cores = Array.from({ length: threads }, (_, i) => clamp(52 + rnd(k * 5 + i) * 38, 10, 100));
      const cpu = cores.reduce((a, b) => a + b, 0) / threads;
      return {
        cpu, cores, hot: Math.max(...cores), perf: clamp(66 + rnd(k + 2) * 12, 50, 95), temp: clamp(92 + rnd(k + 3) * 4, 80, 99),
        gpu: clamp(38 + rnd(k + 6) * 18, 10, 70), igpu: null, vram: null, vramUsed: null, gpuTemp: null, gpuPow: null, pcie: null,
        ram: swapping ? clamp(93 + rnd(k + 1) * 5, 88, 99) : 86, faults: swapping ? 320 + rnd(k) * 400 : 40,
        disk: { busy: swapping ? clamp(55 + rnd(k + 2) * 40, 20, 100) : 12, lat: swapping ? 4 + rnd(k) * 6 : 0.6, id: 'disk0', letters: 'C:' },
        apps: [{ name: 'msedge.exe', gpu: 18 }, { name: 'Teams.exe', gpu: 9 }],
        procs: k % 5 === 0 ? [{ name: 'msedge.exe', cpu: 28 + rnd(k) * 10, mem: 2.4 * GB }, { name: 'Teams.exe', cpu: 16 + rnd(k + 1) * 6, mem: 1.1 * GB }, { name: 'MsMpEng.exe', cpu: 9 + rnd(k + 2) * 5, mem: 0.3 * GB }, { name: 'OUTLOOK.EXE', cpu: 4, mem: 0.5 * GB }] : null,
      };
    },
    // Ryzen 7 7800X3D + RX 7800 XT : la carte graphique est à fond, le processeur a de la marge
    healthy: (k) => {
      const threads = 16;
      const cores = Array.from({ length: threads }, (_, i) => clamp(30 + rnd(k * 7 + i) * 30 + (i === 2 ? 22 : 0), 2, 80));
      const cpu = cores.reduce((a, b) => a + b, 0) / threads;
      const gpu = clamp(97 + rnd(k + 3) * 3 - (k % 45 === 0 ? 20 : 0), 70, 100);
      return {
        cpu, cores, hot: Math.max(...cores), perf: clamp(118 + rnd(k) * 4, 100, 125), temp: clamp(68 + rnd(k + 1) * 4, 60, 80),
        gpu, igpu: 0, vram: clamp(61 + wave(k, 50, 3), 50, 70), vramUsed: 16 * GB * 0.61, gpuTemp: 66 + rnd(k) * 4, gpuPow: clamp(96 + rnd(k + 5) * 4, 80, 100),
        pcie: { w: 16, wMax: 16, g: 4, gMax: 4 },
        ram: 47 + wave(k, 60, 2), faults: 2,
        disk: { busy: 4 + rnd(k + 9) * 6, lat: 0.1, id: 'disk0', letters: 'C:' },
        apps: [{ name: 'ForzaHorizon5.exe', gpu: gpu - 1 }],
        procs: k % 5 === 0 ? [{ name: 'ForzaHorizon5.exe', cpu: cpu * 0.85, mem: 9.2 * GB }, { name: 'Spotify.exe', cpu: 0.8, mem: 0.3 * GB }] : null,
      };
    },
  };

  function sample(scenario, k, t) {
    const fn = SCENARIOS[scenario] || SCENARIOS.desktop;
    const s = fn(k);
    s.t = t;
    for (const key of ['cpu', 'hot', 'gpu', 'ram', 'temp', 'perf', 'vram']) if (s[key] != null) s[key] = Math.round(s[key] * 10) / 10;
    if (s.cores) s.cores = s.cores.map((v) => Math.round(v));
    return s;
  }

  // Session complète d'un coup (bouton « Voir un exemple »)
  function fullSession(scenario, seconds = 180) {
    const start = Date.now() - seconds * 1000;
    const samples = [];
    for (let k = 0; k < seconds; k++) samples.push(sample(scenario, k, start + k * 1000));
    return { id: `demo-${scenario}-${start}`, startedAt: start, endedAt: start + seconds * 1000, demo: true, samples };
  }

  return { sample, fullSession };
});
