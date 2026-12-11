// Nyx : interface
(function () {
  'use strict';
  const F = window.NyxFormat;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // -------------------------------------------------------------------------
  // Source de données : Electron (window.nyx) ou aperçu navigateur (démo locale)
  // -------------------------------------------------------------------------
  function fallbackApi() {
    const params = new URLSearchParams(location.search);
    let src = `demo:${params.get('scenario') || 'desktop'}`;
    let engine = NyxEngine.createEngine();
    let demo = NyxDemo.createDemo(src.slice(5));
    let last = null;
    const listeners = [];
    const tests = fallbackTests(() => src, () => last, () => tick());
    const repairs = fallbackRepairs(() => src, () => last, () => demo, () => tick());
    const tick = () => { const snap = demo.snapshot(); snap.tests = tests.forSnapshot(snap); last = engine.process(snap); listeners.forEach((f) => f(last)); };
    setTimeout(tick, 30);
    setInterval(tick, 2000);
    return {
      getState: async () => last,
      getLogs: async () => engine.logs(),
      getSource: async () => ({ source: src, platform: 'browser', version: 'aperçu' }),
      setSource: async (s) => {
        if (repairs.busy()) return { source: src, busy: 'Une réparation est en cours.' };
        tests.stopAll();
        src = s === 'live' ? 'demo:desktop' : s;
        engine = NyxEngine.createEngine();
        demo = NyxDemo.createDemo(src.slice(5));
        tick();
        return { source: src };
      },
      rescan: async () => true,
      processesFocus: async () => true,
      relaunchAdmin: async () => false,
      openTool: async () => false,
      openLink: async (u) => { window.open(u, '_blank', 'noopener'); return true; },
      saveReport: async ({ html }) => {
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        const link = document.createElement('a');
        link.href = url; link.download = 'Rapport Nyx.html'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        return 'Rapport Nyx.html';
      },
      onState: (cb) => listeners.push(cb),
      onDeep: () => {},
      ...fallbackPerf(() => src, () => last),
      ...tests.api,
      ...repairs.api,
    };
  }

  // Réparations simulées pour l'aperçu dans un navigateur
  function fallbackRepairs(getSrc, getLast, getDemo, refresh) {
    const R = window.NyxRepairs;
    const X = { history: [], running: null, listeners: [] };
    const emit = (x) => X.listeners.forEach((f) => f(Object.assign({ running: X.running }, x || {})));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const RANK = { info: 0, warning: 1, critical: 2 };
    const linked = (id, params) => {
      const st = getLast();
      const key = id === 'disk-fix' ? 'disk-check' : id;
      const p = params || {};
      return st ? st.analysis.issues.filter((it) => it.repair && it.repair.id === key && (!p.letter || (it.repair.params || {}).letter === p.letter) && (!p.deviceId || (it.repair.params || {}).deviceId === p.deviceId)).map((it) => ({ id: it.id, title: it.title, severity: it.severity })) : [];
    };
    async function run(id, params, opts) {
      const c = R.byId[id];
      const before = linked(id, params);
      X.running = { id, params, opts: { restore: !!opts.restore && c.restore }, startedAt: Date.now(), phase: 'starting', steps: [] };
      emit();
      const plan = R.demoPlan(id, params, getSrc().slice(5), { restore: !!opts.restore && c.restore });
      if (c.admin) { X.running.phase = 'uac'; emit(); await sleep(1500); }
      for (const [key, ms] of plan.steps) { X.running.steps.push({ key, at: Date.now() }); X.running.phase = 'running'; emit(); await sleep(ms); }
      X.running.phase = 'checking'; emit();
      getDemo().applyRepair(id, params, plan.result);
      await sleep(900);
      refresh();
      const after = linked(id, params);
      const entry = { id, params, at: X.running.startedAt, endedAt: Date.now(), source: getSrc(), demo: true, declined: false, error: null, result: plan.result, steps: X.running.steps,
        resolved: before.filter((b) => !after.some((a) => a.id === b.id)).map((b) => b.title),
        improved: before.filter((b) => after.some((a) => a.id === b.id && RANK[a.severity] < RANK[b.severity])).map((b) => ({ title: b.title, from: b.severity, to: after.find((a) => a.id === b.id).severity })),
        remaining: after.map((a) => a.title) };
      const d = R.describe(entry);
      entry.summary = { severity: d.severity, title: d.title };
      X.history.unshift(entry);
      X.running = null;
      emit({ done: entry });
    }
    return {
      busy: () => !!X.running,
      api: {
        repairInfo: async () => ({ platform: true, demo: true, admin: false, running: X.running, history: X.history.filter((e) => e.source === getSrc()) }),
        repairPrepare: async (id) => { await sleep(600); return id === 'cleanup' ? { sizes: R.demoSizes(getSrc().slice(5)) } : { staticIp: [] }; },
        repairRun: async (id, params, opts) => {
          if (X.running) return { ok: false, error: 'Une réparation est déjà en cours.' };
          const st = getLast();
          const c = R.byId[id];
          if (!c) return { ok: false, error: 'Réparation inconnue.' };
          const av = R.availability(id, st && st.snapshot);
          if (!av.ok) return { ok: false, error: av.why };
          let p = params || {};
          if (c.target === 'device') { const d = av.devices.find((x) => x.deviceId === p.deviceId); if (!d) return { ok: false, error: 'Périphérique introuvable.' }; p = { deviceId: d.deviceId, code: d.code, name: d.name }; }
          if (c.target === 'volume') p = { letter: p.letter };
          if (c.target === 'items') p = { items: (p.items || []).filter((x) => R.CLEAN_ITEMS.some((i) => i.id === x)) };
          run(id, p, opts || {});
          return { ok: true };
        },
        repairReboot: async () => ({ ok: false, demo: true }),
        onRepair: (cb) => X.listeners.push(cb),
      },
    };
  }

  // Tests matériels simulés pour l'aperçu dans un navigateur (10 fois plus rapides)
  function fallbackTests(getSrc, getLast, refresh) {
    const T = window.NyxTests;
    const X = { stress: [], disks: [], kind: null, timer: null, phase: 'idle', k: 0, hot: 0, samples: [], aborted: false, stopped: false, listeners: [], diskTimer: null, startedAt: 0 };
    const emit = (x) => X.listeners.forEach((f) => f(Object.assign({ kind: X.kind, running: !!X.kind }, x)));
    const snap = () => { const st = getLast(); return st && st.snapshot; };
    const mine = (r) => r.source === getSrc();
    const stressFinish = (cancel) => {
      clearInterval(X.timer);
      X.kind = null;
      X.phase = 'idle';
      if (cancel) { emit({ cancelled: true }); return; }
      const sn = snap();
      const run = { id: `stress-${X.startedAt}`, startedAt: X.startedAt, endedAt: Date.now(), demo: true, source: getSrc(), aborted: X.aborted, stopped: X.stopped, samples: X.samples };
      const res = T.analyzeStress(run, { isLaptop: sn && sn.meta.isLaptop, platform: NyxBottleneck.platformOf(sn && sn.cpu, sn && sn.meta.isLaptop), cpuBrand: sn && sn.cpu.brand });
      run.summary = res.ok ? Object.assign(res.summary, { text: res.verdict.text, expert: res.verdict.expert }) : null;
      X.stress.unshift(run);
      emit({ done: run.id, kindDone: 'stress' });
      refresh();
    };
    const setPhase = (p) => { X.phase = p; X.k = 0; X.hot = 0; };
    const stressTick = () => {
      const raw = T.demoStressSample(getSrc().slice(5), X.phase, X.k);
      const s = Object.assign({ t: Date.now(), k: X.k }, raw, { phase: X.phase });
      X.samples.push(s);
      X.k++;
      if (X.phase === 'load') {
        X.hot = s.temp != null && s.temp >= T.STRESS.safety ? X.hot + 1 : 0;
        if (X.hot >= 2) { X.aborted = true; setPhase('recovery'); }
      }
      if (X.phase === 'baseline' && X.k >= T.STRESS.baseline) setPhase('load');
      else if (X.phase === 'load' && X.k >= T.STRESS.load) setPhase('recovery');
      else if (X.phase === 'recovery' && X.k >= T.STRESS.recovery) { stressFinish(false); return; }
      emit({ phase: X.phase, sample: s, aborted: X.aborted });
    };
    const api = {
      testResults: async () => ({ stress: X.stress.filter(mine), disks: X.disks.filter(mine), running: X.kind }),
      testStressStart: async () => {
        if (X.kind) return { ok: false, error: 'Un test est déjà en cours.' };
        X.kind = 'stress'; X.samples = []; X.aborted = false; X.stopped = false; X.startedAt = Date.now();
        setPhase('baseline');
        X.timer = setInterval(stressTick, 100);
        emit({ phase: 'baseline' });
        return { ok: true };
      },
      testStop: async (cancel) => {
        if (X.kind === 'stress') {
          if (cancel || X.phase === 'baseline') stressFinish(true);
          else { X.stopped = true; stressFinish(false); }
        }
        if (X.kind === 'disk') { clearTimeout(X.diskTimer); const id = X.diskId; X.kind = null; emit({ cancelled: true, diskId: id }); emit({}); }
        return true;
      },
      testDiskStart: async (diskId) => {
        if (X.kind) return { ok: false, error: 'Un test est déjà en cours.' };
        const sn = snap();
        const d = sn && sn.disks.find((x) => x.id === diskId);
        if (!d) return { ok: false, error: 'Disque introuvable.' };
        X.kind = 'disk'; X.diskId = diskId;
        const labels = ['Écriture séquentielle', 'Lecture séquentielle', 'Lecture de petits fichiers', 'Écriture de petits fichiers'];
        let i = 0;
        const step = () => {
          if (i < labels.length) { emit({ diskId, step: { index: i, total: labels.length, label: labels[i] } }); i++; X.diskTimer = setTimeout(step, 700); return; }
          const run = { id: `disk-${Date.now()}`, startedAt: Date.now(), diskId, key: d.serial || d.name, letters: (d.volumes || []).map((v) => v.mount).filter(Boolean).join(', '), disk: { name: d.name, kind: d.kind, external: d.external, vendor: d.vendor }, demo: true, source: getSrc(), results: T.demoDiskResults(d) };
          const res = T.analyzeDisk(run, d, X.disks.filter((r) => mine(r) && r.results).map((r) => ({ diskId: r.diskId, letters: r.letters, kind: r.disk && r.disk.kind, results: r.results })));
          run.summary = res.ok ? Object.assign(res.summary, { text: res.verdict.text }) : null;
          X.disks.unshift(run);
          X.kind = null;
          emit({ done: run.id, kindDone: 'disk', diskId });
          refresh();
        };
        emit({ diskId, step: { index: 0, total: labels.length, label: 'Préparation du fichier de test' } });
        X.diskTimer = setTimeout(step, 500);
        return { ok: true };
      },
      testTool: async () => ({ available: true, platform: true, demo: true }),
      testToolDownload: async () => ({ ok: true }),
      onTest: (cb) => X.listeners.push(cb),
    };
    return {
      api,
      forSnapshot(sn) {
        const st = X.stress.find((r) => mine(r) && r.summary);
        const disks = {};
        for (const d of (sn.disks || [])) {
          const hit = X.disks.find((r) => mine(r) && r.summary && r.key === (d.serial || d.name));
          if (hit) disks[d.id] = hit.summary;
        }
        return { stress: st ? st.summary : null, disks };
      },
      stopAll() { if (X.kind) api.testStop(true); },
    };
  }

  // Mesures de performances simulées pour l'aperçu dans un navigateur
  function fallbackPerf(getSrc, getLast) {
    const P = { state: 'idle', duration: 180, samples: [], history: [], timer: null, cd: 0, listeners: [] };
    const emit = (x) => P.listeners.forEach((f) => f(Object.assign({ state: P.state, duration: P.duration, demo: true }, x)));
    const finish = (cancel) => {
      clearInterval(P.timer);
      const wasRunning = P.state === 'running';
      P.state = 'idle';
      if (cancel || !wasRunning || P.samples.length < 10) { P.samples = []; emit({ cancelled: true, reason: cancel ? 'cancelled' : 'short' }); return; }
      const session = { id: `b${Date.now()}`, startedAt: P.samples[0].t, endedAt: P.samples[P.samples.length - 1].t, demo: true, samples: P.samples, diagnostics: { demo: getSrc().slice(5) } };
      const st = getLast();
      const res = NyxBottleneck.analyzeSession(session, st && st.snapshot, st && st.analysis, P.history.map((h) => h.summary).filter(Boolean));
      P.history.unshift({ session, summary: res.ok ? res.summary : null });
      P.samples = [];
      emit({ done: session.id });
    };
    const begin = () => {
      P.state = 'running';
      P.samples = [];
      const start = Date.now();
      let k = 0;
      P.timer = setInterval(() => {
        const s = NyxDemoPerf.sample(getSrc().slice(5), k, start + k * 1000);
        k++;
        P.samples.push(s);
        const elapsed = (s.t - P.samples[0].t) / 1000;
        emit({ sample: s, live: NyxBottleneck.liveShares(P.samples), elapsed, count: P.samples.length });
        if (elapsed >= P.duration) finish(false);
      }, 100);
    };
    const summaries = () => P.history.map((h) => Object.assign({ demo: true }, h.summary || { id: h.session.id, startedAt: h.session.startedAt, title: 'Mesure sans charge suffisante' }));
    return {
      perfStart: async (o) => {
        if (P.state !== 'idle') return { ok: false };
        P.duration = Math.max(30, Number(o && o.duration) || 180);
        const delay = Number(o && o.delay) || 0;
        if (delay) {
          P.state = 'countdown';
          P.cd = delay;
          emit({ countdown: P.cd });
          P.timer = setInterval(() => { P.cd--; if (P.cd <= 0) { clearInterval(P.timer); begin(); } else emit({ countdown: P.cd }); }, 1000);
        } else begin();
        return { ok: true };
      },
      perfStop: async (cancel) => { if (P.state === 'countdown') { clearInterval(P.timer); P.state = 'running'; finish(true); } else if (P.state === 'running') finish(!!cancel); return null; },
      perfState: async () => ({ state: P.state, duration: P.duration, history: summaries() }),
      perfHistory: async () => summaries(),
      perfSession: async (id) => { const h = P.history.find((x) => x.session.id === id); return h ? h.session : null; },
      perfDelete: async (id) => { P.history = P.history.filter((x) => x.session.id !== id); return summaries(); },
      onPerf: (cb) => P.listeners.push(cb),
    };
  }
  const api = window.nyx || fallbackApi();

  // -------------------------------------------------------------------------
  // État de l'interface
  // -------------------------------------------------------------------------
  const store = {
    get(k, d) { try { const v = localStorage.getItem(`nyx.${k}`); return v == null ? d : v; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(`nyx.${k}`, v); } catch (_) { /* stockage indisponible */ } },
  };
  const S = {
    state: null,
    logs: [],
    logsVersion: -1,
    tab: 'overview',
    mode: store.get('mode', 'beginner'),
    drawer: null,
    hover: null,
    source: 'live',
    platform: '',
    deepRunning: false,
    logFilter: { comp: 'all', level: 'all', q: '', limit: 200 },
    expandedLog: null,
    procSort: 'cpu',
  };

  const TOOL_LABELS = {
    devmgmt: 'Ouvrir le Gestionnaire de périphériques',
    diskmgmt: 'Ouvrir la Gestion des disques',
    eventvwr: 'Ouvrir l’Observateur d’événements',
    reliability: 'Ouvrir l’historique de fiabilité',
    taskmgr: 'Ouvrir le Gestionnaire des tâches',
    cleanmgr: 'Lancer le Nettoyage de disque',
    mdsched: 'Lancer le test de mémoire Windows',
    storage: 'Ouvrir les paramètres de stockage',
    security: 'Ouvrir Sécurité Windows',
    network: 'Ouvrir les paramètres réseau',
    update: 'Ouvrir Windows Update',
    firmware: 'Redémarrer dans le BIOS',
    power: 'Ouvrir les paramètres d\u2019alimentation',
    graphics: 'Ouvrir les paramètres graphiques',
  };
  const SEV_LABEL = { critical: 'Critique', warning: 'À surveiller', info: 'Information', ok: 'Normal', unknown: 'Inconnu' };
  const LEVEL_LABEL = { critical: 'Critique', error: 'Erreur', warning: 'Avertissement', info: 'Information' };
  const LHM_URL = 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases';

  const ICON = {
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  };

  // -------------------------------------------------------------------------
  // Onglet Performances
  // -------------------------------------------------------------------------
  const perfUI = window.NyxPerfUI.create({
    api, store,
    getState: () => S.state,
    getMode: () => S.mode,
    toast: (m) => toast(m),
    toolLabel: (t) => TOOL_LABELS[t] || t,
    isActive: () => S.tab === 'perf',
    onDone: (res) => {
      if (S.tab !== 'perf') toast(res && res.ok ? `Mesure terminée : ${res.verdict.title}` : 'Mesure terminée');
      if (S.tab === 'overview') renderOverview();
    },
  });

  // -------------------------------------------------------------------------
  // Onglet Tests
  // -------------------------------------------------------------------------
  const testsUI = window.NyxTestsUI.create({
    api,
    getState: () => S.state,
    getMode: () => S.mode,
    toast: (m) => toast(m),
    toolLabel: (t) => TOOL_LABELS[t] || t,
    isActive: () => S.tab === 'tests',
    onDone: (kind, run) => {
      if (S.tab !== 'tests') {
        if (kind === 'stress') toast(run && run.summary ? `Test de chauffe terminé : ${run.summary.title}` : 'Test de chauffe terminé');
        else toast('Test de vitesse terminé');
      }
    },
  });

  // -------------------------------------------------------------------------
  // Onglet Réparer
  // -------------------------------------------------------------------------
  const repairsUI = window.NyxRepairsUI.create({
    api,
    getState: () => S.state,
    getMode: () => S.mode,
    toast: (m) => toast(m),
    toolLabel: (t) => TOOL_LABELS[t] || t,
    isActive: () => S.tab === 'repairs',
    openModal: (h) => openModal(h),
    closeModal: () => closeModal(),
    goToTab: () => setTab('repairs'),
    onDone: (entry) => {
      if (S.tab !== 'repairs' && !entry.declined) toast(`Réparation terminée : ${entry.summary ? entry.summary.title : ''}`);
      if (S.tab === 'issues') renderIssues();
    },
  });

  // -------------------------------------------------------------------------
  // Utilitaires d'affichage
  // -------------------------------------------------------------------------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function pill(sev, label) { return `<span class="pill ${sev}">${esc(label || SEV_LABEL[sev] || sev)}</span>`; }
  function sevOf(v, warn, crit) { return v == null ? '' : v >= crit ? 'critical' : v >= warn ? 'warning' : ''; }

  function moonSvg(score, state) {
    const f = clamp(score / 100, 0.04, 1);
    const r = 34, cx = 46, cy = 46;
    const rx = Math.abs(1 - 2 * f) * r;
    const sweep = f > 0.5 ? 1 : 0;
    const halo = state === 'critical' ? '#ff4f64' : state === 'warning' ? '#ff9a3c' : '#9db7ff';
    const lit = f >= 0.995
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#moonLit)"/>`
      : `<path d="M${cx} ${cy - r} A${r} ${r} 0 0 1 ${cx} ${cy + r} A${rx} ${r} 0 0 ${sweep} ${cx} ${cy - r} Z" fill="url(#moonLit)"/>`;
    return `<svg class="moon" viewBox="0 0 92 92" aria-hidden="true">
      <defs>
        <radialGradient id="moonHalo"><stop offset="0.55" stop-color="${halo}" stop-opacity="0.35"/><stop offset="1" stop-color="${halo}" stop-opacity="0"/></radialGradient>
        <radialGradient id="moonLit" cx="0.38" cy="0.35" r="0.75"><stop offset="0" stop-color="#ffffff"/><stop offset="0.6" stop-color="#e3e9ff"/><stop offset="1" stop-color="#aab8e8"/></radialGradient>
      </defs>
      <circle cx="${cx}" cy="${cy}" r="45" fill="url(#moonHalo)"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#141d44"/>
      ${lit}
      <g fill="#8c9ad0" opacity="0.28"><circle cx="58" cy="36" r="5"/><circle cx="52" cy="58" r="3.4"/><circle cx="66" cy="52" r="2.4"/></g>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${halo}" stroke-opacity="0.45" stroke-width="1.2"/>
    </svg>`;
  }

  function gaugeSvg(temp, sev) {
    const max = 110;
    const L = Math.PI * 60;
    const frac = temp == null ? 0 : clamp(temp / max, 0, 1);
    const color = sev === 'critical' ? 'var(--crit)' : sev === 'warning' ? 'var(--warn)' : 'var(--glow)';
    const tick = (t, label) => {
      const a = Math.PI * t / max;
      const x1 = 75 - 52 * Math.cos(a), y1 = 85 - 52 * Math.sin(a);
      const x2 = 75 - 68 * Math.cos(a), y2 = 85 - 68 * Math.sin(a);
      const lx = 75 - 78 * Math.cos(a), ly = 85 - 78 * Math.sin(a);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#3a4c94" stroke-width="1.5"/><text x="${lx}" y="${ly + 3}" font-size="9" fill="#5f6a98" text-anchor="middle">${label}</text>`;
    };
    return `<svg class="gauge" viewBox="0 -6 150 102" aria-hidden="true">
      <path class="g-track" d="M15 85 A60 60 0 0 1 135 85" fill="none" stroke-width="11" stroke-linecap="round"/>
      <path class="g-val" d="M15 85 A60 60 0 0 1 135 85" fill="none" stroke="${color}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${L}" stroke-dashoffset="${L * (1 - frac)}"/>
      ${tick(85, '85')}${tick(95, '95')}
      <text x="75" y="78" text-anchor="middle" font-size="27" font-weight="650" fill="#e8edff">${temp == null ? '—' : Math.round(temp)}</text>
      <text x="75" y="94" text-anchor="middle" font-size="10.5" fill="#8792bd">${temp == null ? 'indisponible' : '°C'}</text>
    </svg>`;
  }

  function sparkSvg(values, { min = 20, max = 100, threshold = null, crit = null } = {}) {
    const v = values.filter((x) => x != null);
    if (v.length < 2) return '<svg class="spark" viewBox="0 0 300 56"></svg>';
    const lo = Math.min(min, ...v) - 2, hi = Math.max(max, ...v) + 2;
    const W = 300, Hh = 56;
    const n = values.length;
    const pts = values.map((x, i) => (x == null ? null : [(i / (n - 1)) * W, Hh - ((x - lo) / (hi - lo)) * (Hh - 4) - 2])).filter(Boolean);
    const line = pts.map((p) => p.map((c) => c.toFixed(1)).join(',')).join(' ');
    const area = `0,${Hh} ${line} ${W},${Hh}`;
    const yOf = (t) => (Hh - ((t - lo) / (hi - lo)) * (Hh - 4) - 2).toFixed(1);
    return `<svg class="spark" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="spg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9db7ff" stop-opacity="0.35"/><stop offset="1" stop-color="#9db7ff" stop-opacity="0"/></linearGradient></defs>
      ${threshold != null && threshold < hi ? `<line x1="0" x2="${W}" y1="${yOf(threshold)}" y2="${yOf(threshold)}" stroke="#ff9a3c" stroke-opacity="0.55" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>` : ''}
      ${crit != null && crit < hi ? `<line x1="0" x2="${W}" y1="${yOf(crit)}" y2="${yOf(crit)}" stroke="#ff4f64" stroke-opacity="0.55" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>` : ''}
      <polygon points="${area}" fill="url(#spg)"/>
      <polyline points="${line}" fill="none" stroke="#9db7ff" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    </svg>`;
  }

  // -------------------------------------------------------------------------
  // Schéma et infobulle
  // -------------------------------------------------------------------------
  const tooltip = $('#tooltip');
  const schematic = NyxSchematic.create($('#schematic'), {
    onEnter(id, el) { S.hover = id; showTooltip(id, el); },
    onMove() {},
    onLeave() { S.hover = null; tooltip.classList.remove('show'); },
    onSelect(id) { tooltip.classList.remove('show'); openDrawer(id); },
  });

  function tooltipRows(c) {
    const rows = (c.details || []).filter((d) => d[1] != null && d[1] !== '' && d[1] !== '—' && (S.mode === 'expert' || !d[2]));
    return rows.slice(0, S.mode === 'expert' ? 8 : 4);
  }

  function showTooltip(id, el) {
    const st = S.state;
    if (!st) return;
    const c = st.analysis.components[id];
    if (!c) return;
    const issues = st.analysis.issues.filter((i) => i.component === id && i.severity !== 'info');
    const rows = tooltipRows(c);
    tooltip.className = `tooltip ${c.status}`;
    tooltip.innerHTML = `
      <div class="tt-head"><div><div class="tt-name">${esc(c.name)}</div><div class="tt-model">${esc(c.model)}</div></div>${pill(c.status === 'ok' ? 'ok' : c.status, c.status === 'ok' ? 'Normal' : SEV_LABEL[c.status])}</div>
      <div class="tt-summary">${esc(issues.length ? (S.mode === 'expert' ? issues[0].expert : issues[0].beginner) : c.summary)}</div>
      ${issues.length > 1 ? `<div class="tt-summary" style="margin-top:-2px;font-size:12.5px">Et ${F.plural(issues.length - 1, 'autre problème', 'autres problèmes')}.</div>` : ''}
      <dl class="tt-rows">${rows.map((r) => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>
      ${S.mode === 'beginner' ? `<div class="tt-what">${esc(c.what)}</div>` : ''}
      <div class="tt-hint">${c.logCount ? `${F.plural(c.logCount, 'entrée', 'entrées')} de journal liée${c.logCount > 1 ? 's' : ''}. ` : ''}Cliquez pour le diagnostic complet.</div>`;
    positionTooltip(el);
    tooltip.classList.add('show');
  }

  function positionTooltip(el) {
    const r = el.getBoundingClientRect();
    const tw = 340;
    const th = tooltip.offsetHeight || 220;
    let x = r.right + 14;
    if (x + tw > window.innerWidth - 12) x = r.left - tw - 14;
    if (x < 12) x = clamp(r.left + r.width / 2 - tw / 2, 12, window.innerWidth - tw - 12);
    let y = r.top + r.height / 2 - th / 2;
    y = clamp(y, 58, window.innerHeight - th - 12);
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  // -------------------------------------------------------------------------
  // Vue d'ensemble
  // -------------------------------------------------------------------------
  function renderOverview() {
    const st = S.state;
    const a = st.analysis;
    const snap = st.snapshot;
    const meta = st.meta;
    schematic.update(a, snap);
    if (S.hover && tooltip.classList.contains('show')) {
      const el = $(`#schematic .node[data-id="${S.hover}"]`);
      if (el) showTooltip(S.hover, el);
    }

    const sys = [snap.system.manufacturer, snap.system.model].filter(Boolean).join(' ').replace(/Technology Co\., Ltd\.|Corporation|Inc\./g, '').trim();
    const osName = (snap.os.distro || '').replace(/^Microsoft\s+/i, '');
    $('#stage-title').textContent = meta.hostname || 'Ce PC';
    $('#stage-sub').textContent = [sys, [osName, snap.os.release].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    $('#brand-host').textContent = meta.demo ? 'mode démo' : '';
    $('#stage-hint').style.display = S.mode === 'beginner' ? '' : 'none';

    const deepTxt = S.deepRunning || meta.deepRunning ? 'Analyse approfondie en cours…'
      : meta.deepAt ? `Analyse approfondie ${F.ago(meta.deepAt)}` : 'Analyse approfondie en attente';
    const tSrc = { lhm: 'LibreHardwareMonitor', acpi: 'ACPI', system: 'capteur système', demo: 'simulée' }[meta.tempSource];
    $('#foot-status').innerHTML = `
      <span><span class="dot-live ${meta.demo ? 'demo' : ''}"></span>${meta.demo ? 'Données simulées' : 'Mesures en direct'}</span>
      <span>${esc(deepTxt)}</span>
      <span class="expert-only">Température : ${esc(tSrc || 'non disponible')}</span>`;

    // Colonne de droite
    const cpu = snap.cpu;
    const idleHot = st.analysis.issues.some((i) => i.id === 'cooling-idle');
    const tempSev = cpu.temp == null ? '' : (st.analysis.issues.find((i) => i.id === 'cpu-temp') || {}).severity || (idleHot ? 'warning' : 'ok');
    const h = snap.history || {};
    const notices = [];
    if (meta.demo) {
      notices.push(`<div class="notice"><b>Mode démo.</b> ${esc(meta.demoLabel || '')} : les valeurs sont simulées pour montrer à quoi ressemblent les problèmes.
        <div class="row">${S.platform === 'browser' ? '' : '<button class="btn primary" data-action="go-live">Analyser ce PC</button>'}<button class="btn" data-action="settings">Changer de scénario</button></div></div>`);
    } else if (meta.platform === 'win32' && !meta.isAdmin) {
      notices.push(`<div class="notice"><b>Mode limité.</b> Sans droits administrateur, Windows cache la température du processeur et l’état SMART des disques.
        <div class="row"><button class="btn primary" data-action="admin">Relancer en administrateur</button></div></div>`);
    } else if (meta.platform && meta.platform !== 'win32') {
      notices.push('<div class="notice">Nyx est conçu pour Windows. Sur ce système, les pilotes, l’indice de stabilité et la santé des disques sont limités.</div>');
    }

    const issuesTop = a.issues.filter((i) => i.severity === 'critical' || i.severity === 'warning').slice(0, 4);
    const gpu = (snap.gpus || [])[0];
    const sysDisk = Object.values(a.components).find((c) => c.kind === 'disk' && c.isSystem) || Object.values(a.components).find((c) => c.kind === 'disk');
    const sysVol = sysDisk && sysDisk.volumes && sysDisk.volumes[0];
    const memUse = snap.mem.total ? snap.mem.active / snap.mem.total * 100 : null;
    const memSev = a.components.ram.status === 'ok' ? '' : a.components.ram.status;
    const net = snap.network || {};

    const vitals = [];
    vitals.push(vital('cpu', 'Charge du processeur', F.pct(cpu.load), cpu.load, sevOf(cpu.load, 90, 101)));
    vitals.push(vital('ram', 'Mémoire utilisée', `${F.pct(memUse)} de ${F.bytes(snap.mem.total, 0)}`, memUse, memSev));
    if (gpu) vitals.push(vital(gpu.id, gpu.integrated ? 'Graphique intégré' : 'Carte graphique', [gpu.temp != null ? F.temp(gpu.temp) : null, gpu.utilization != null ? `${F.pct(gpu.utilization)} d’utilisation` : null].filter(Boolean).join(', ') || '—', gpu.utilization, a.components[gpu.id] && a.components[gpu.id].status !== 'ok' ? a.components[gpu.id].status : ''));
    if (sysVol) vitals.push(vital(sysDisk.id, `Disque ${sysVol.mount}`, `${F.bytes(sysVol.available)} libres`, sysVol.use, 100 - sysVol.use < 5 ? 'critical' : 100 - sysVol.use < 10 ? 'warning' : ''));
    vitals.push(vital('net', 'Réseau', net.primary && net.primary.operstate === 'up' ? `↓ ${F.rate(net.rx)}  ↑ ${F.rate(net.tx)}` : 'Hors ligne', null, a.components.net.status !== 'ok' ? a.components.net.status : ''));
    if (snap.battery) vitals.push(vital('battery', 'Batterie', `${F.pct(snap.battery.percent)}${snap.battery.charging ? ', en charge' : ''}`, snap.battery.percent, a.components.battery.status !== 'ok' ? a.components.battery.status : ''));

    const tempState = cpu.temp == null ? 'Non mesurée' : tempSev === 'critical' ? 'Surchauffe' : tempSev === 'warning' ? (idleHot && !st.analysis.issues.some((i) => i.id === 'cpu-temp') ? 'Chaud au repos' : 'Chaud') : cpu.temp < 50 ? 'Frais' : cpu.temp >= 75 ? 'Élevée' : 'Normal';
    $('#aside').innerHTML = `
      ${notices.join('')}
      <div class="card verdict ${a.state}">
        ${moonSvg(a.score, a.state)}
        <div>
          <div class="score"><b>${a.score}</b>sur 100</div>
          <div class="headline">${esc(a.headline)}</div>
        </div>
        <p class="verdict-sub">${esc(a.sub)}</p>
        ${a.counts.critical || a.counts.warning || a.counts.info ? `<div class="verdict-counts">
          ${a.counts.critical ? pill('critical', `${a.counts.critical} critique${a.counts.critical > 1 ? 's' : ''}`) : ''}
          ${a.counts.warning ? pill('warning', `${a.counts.warning} à surveiller`) : ''}
          ${a.counts.info ? pill('info', `${a.counts.info} info${a.counts.info > 1 ? 's' : ''}`) : ''}
        </div>` : ''}
      </div>

      <div class="card gauge-card">
        <h2>Température du processeur</h2>
        ${gaugeSvg(cpu.temp, tempSev)}
        <div class="gauge-side">
          <span class="gauge-state ${cpu.temp == null ? '' : tempSev}">${tempState}</span>
          <span>Charge <b>${F.pct(cpu.load)}</b></span>
          <span>Pic <b>${cpu.tempPeak != null ? F.temp(cpu.tempPeak) : '—'}</b></span>
          ${cpu.temp == null ? '<button class="link-btn" data-action="temp-help">Comment l’obtenir ?</button>' : ''}
        </div>
        ${cpu.temp != null ? `${sparkSvg(h.cpuTemp || [], { min: 30, max: 100, threshold: 85, crit: 95 })}<div class="spark-legend"><span>il y a 5 min</span><span>maintenant</span></div>` : ''}
      </div>

      <div class="card">
        <h2>En ce moment</h2>
        <div class="vitals">${vitals.join('')}</div>
      </div>

      ${perfCard()}

      <div class="card">
        <h2>À régler en priorité</h2>
        <div class="priority">
          ${issuesTop.length ? issuesTop.map((i) => `<button class="prio-item ${i.severity}" data-open="${i.component}" data-issue="${i.id}"><span class="sev"></span><span><div class="p-title">${esc(i.title)}</div><div class="p-comp">${esc(i.componentName)}</div></span></button>`).join('')
            : '<div class="empty-state">Rien d’urgent. Votre PC est en bonne santé.</div>'}
        </div>
      </div>`;
  }

  function perfCard() {
    const ps = perfUI.status();
    if (ps.state === 'running' || ps.state === 'countdown') {
      return `<div class="card perf-mini"><h2>Goulot d\u2019étranglement</h2><div class="pm-line"><span class="rec-dot"></span>Mesure en cours</div><button class="btn" data-tab="perf">Suivre la mesure</button></div>`;
    }
    const r = perfUI.latest();
    if (r && r.ok) {
      return `<div class="card perf-mini"><h2>Goulot d\u2019étranglement</h2><div class="pm-title ${r.verdict.severity}">${esc(r.verdict.title)}</div><div class="pm-sub">${esc(F.date(r.startedAt))}${r.app && r.app.name ? `, ${esc(r.app.name)}` : ''}</div><button class="btn" data-tab="perf">Voir le détail et les conseils</button></div>`;
    }
    return `<div class="card perf-mini"><h2>Goulot d\u2019étranglement</h2><p class="pm-sub">Quel composant freine votre PC en jeu ? Nyx peut le mesurer pendant que vous jouez.</p><button class="btn" data-tab="perf">Mesurer</button></div>`;
  }

  function vital(comp, label, value, bar, sev) {
    return `<div class="vital" data-open="${comp}" role="button" tabindex="0">
      <span class="v-label">${esc(label)}</span><span class="v-value ${sev || ''}">${esc(value)}</span>
      ${bar != null ? `<div class="v-bar"><i class="${sev || ''}" style="width:${clamp(bar, 0, 100).toFixed(1)}%"></i></div>` : ''}
    </div>`;
  }

  // -------------------------------------------------------------------------
  // Cartes de problème
  // -------------------------------------------------------------------------
  function issueCard(it, opts = {}) {
    const expert = S.mode === 'expert';
    const actions = it.actions || [];
    const xActions = expert ? (it.expertActions || []) : [];
    const tools = (it.tools || []).filter((t) => TOOL_LABELS[t]);
    return `<article class="issue ${it.severity}" data-issue-card="${it.id}">
      <div class="issue-head">
        <div>
          <h4>${esc(it.title)}</h4>
          ${opts.showComp ? `<button class="comp-link" data-open="${it.component}">${esc(it.componentName)}</button>` : ''}
        </div>
        ${pill(it.severity)}
      </div>
      <p>${esc(it.beginner)}</p>
      ${expert && it.expert ? `<div class="expert-text">${esc(it.expert)}</div>` : ''}
      ${it.facts && it.facts.length ? `<h5>Ce que Nyx a mesuré</h5><ul class="facts">${it.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      ${actions.length ? `<h5>Que faire ?</h5><ol>${actions.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
      ${xActions.length ? `<h5>Pistes techniques</h5><ul>${xActions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${tools.length || repairBtn(it) ? `<div class="tools">${repairBtn(it)}${tools.map((t) => `<button class="btn" data-tool="${t}">${esc(TOOL_LABELS[t])}</button>`).join('')}</div>` : ''}
      ${it.evidence && it.evidence.length ? `<details class="evidence" data-evidence="${it.id}"><summary>Voir les ${it.evidence.length} entrée${it.evidence.length > 1 ? 's' : ''} du journal qui le prouvent</summary><div class="ev-list"></div></details>` : ''}
    </article>`;
  }

  function repairBtn(it) {
    const c = it.repair && window.NyxRepairs.byId[it.repair.id];
    if (!c) return '';
    return `<button class="btn primary repair-btn" data-action="repair" data-issue="${esc(it.id)}" ${repairsUI.running() ? 'disabled' : ''}>${esc(window.NyxRepairs.verbFor(it.repair.id, it.repair.params, S.state && S.state.snapshot))}</button>`;
  }

  function evidenceHtml(ids) {
    const map = new Map(S.logs.map((l) => [l.id, l]));
    const rows = ids.map((id) => map.get(id)).filter(Boolean);
    if (!rows.length) return '<div class="ev-item">Chargement des journaux…</div>';
    return rows.map((l) => `<div class="ev-item"><div class="ev-meta"><span>${esc(F.date(l.time))}</span><span>${esc(l.provider)}${l.eventId != null ? `, ID ${l.eventId}` : ''}</span><span>${esc(LEVEL_LABEL[l.level] || l.level)}</span></div><div class="ev-msg">${esc(l.message)}</div></div>`).join('');
  }

  // -------------------------------------------------------------------------
  // Tiroir composant
  // -------------------------------------------------------------------------
  const drawer = $('#drawer');
  function openDrawer(id, focusIssue) {
    S.drawer = id;
    schematic.select(id);
    renderDrawer(focusIssue);
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    $('#drawer-scrim').classList.add('open');
    ensureLogs();
    setTimeout(() => { const b = drawer.querySelector('[data-action="close-drawer"]'); if (b) b.focus({ preventScroll: true }); }, 50);
  }
  function closeDrawer() {
    S.drawer = null;
    schematic.select(null);
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    $('#drawer-scrim').classList.remove('open');
  }

  function renderDrawer(focusIssue) {
    const st = S.state;
    if (!st || !S.drawer) return;
    const c = st.analysis.components[S.drawer];
    if (!c) { closeDrawer(); return; }
    const issues = st.analysis.issues.filter((i) => i.component === c.id);
    const expert = S.mode === 'expert';
    const details = c.details.filter((d) => d[1] != null && (expert || !d[2]));
    const logs = S.logs.filter((l) => l.component === c.id).slice(0, 8);
    const snap = st.snapshot;
    let extra = '';
    if (c.id === 'cpu' && snap.cpu.loadPerCore && snap.cpu.loadPerCore.length) {
      extra = `<section><h3>Charge par cœur logique</h3><div class="cores">${snap.cpu.loadPerCore.map((v, i) => `<div class="core" title="Cœur ${i + 1} : ${v} %"><i style="height:${clamp(v, 0, 100)}%"></i><span>${v}</span></div>`).join('')}</div></section>
        <section><h3>Température sur 5 minutes</h3>${snap.cpu.temp != null ? sparkSvg(snap.history.cpuTemp || [], { min: 30, max: 100, threshold: 85, crit: 95 }) : '<p class="empty-state">Température non disponible sur ce PC.</p>'}</section>`;
    }
    if (c.id === 'ram') extra = `<section><h3>Utilisation sur 5 minutes</h3>${sparkSvg(snap.history.memUse || [], { min: 0, max: 100, threshold: 85, crit: 95 })}</section>`;
    const scrollKeep = drawer.querySelector('.drawer-body') ? drawer.querySelector('.drawer-body').scrollTop : 0;
    const openEvidence = $$('details[open][data-evidence]', drawer).map((d) => d.getAttribute('data-evidence'));

    drawer.innerHTML = `
      <div class="drawer-head">
        <h2 id="drawer-title">${esc(c.name)}</h2>
        <div class="model">${esc(c.model)}</div>
        ${pill(c.status === 'ok' ? 'ok' : c.status, c.status === 'ok' ? 'Normal' : SEV_LABEL[c.status])}
        <button class="icon-btn square" data-action="close-drawer" aria-label="Fermer">${ICON.close}</button>
      </div>
      <div class="drawer-body">
        ${!expert ? `<section><div class="what">${esc(c.what)}</div></section>` : ''}
        ${issues.some((i) => i.severity !== 'info') ? '' : `<section><div class="status-line ${c.status}">${esc(c.summary)}</div></section>`}
        ${issues.length ? `<section><h3>${issues.length > 1 ? `${issues.length} points relevés` : 'Point relevé'}</h3><div style="display:flex;flex-direction:column;gap:12px">${issues.map((i) => issueCard(i)).join('')}</div></section>` : ''}
        <section><h3>Détails</h3><div class="kv">${details.map((d) => `<div class="k">${esc(d[0])}</div><div class="v">${esc(d[1])}</div>`).join('')}</div></section>
        ${extra}
        ${testShortcut(c)}
        ${c.tips && c.tips.length ? `<section class="tips"><h3>Bon à savoir</h3>${c.tips.map((t) => `<p>${esc(t)}</p>`).join('')}${c.id === 'cooling' && !snap.meta.demo ? `<button class="btn" data-action="temp-help">Activer les capteurs détaillés</button>` : ''}</section>` : ''}
        <section>
          <h3>Journal de ce composant</h3>
          ${logs.length ? `<div class="ev-list">${logs.map((l) => `<div class="ev-item"><div class="ev-meta"><span>${esc(F.date(l.time))}</span><span>${esc(LEVEL_LABEL[l.level] || l.level)}</span>${expert ? `<span>${esc(l.provider)}${l.eventId != null ? `, ID ${l.eventId}` : ''}</span>` : ''}</div><div style="margin-top:3px;font-weight:520">${esc(l.title)}</div>${expert ? `<div class="ev-msg">${esc(l.message)}</div>` : (l.explain ? `<div style="color:var(--moon-2);margin-top:2px">${esc(l.explain)}</div>` : '')}</div>`).join('')}</div>
            <div style="margin-top:10px"><button class="btn" data-action="logs-for" data-comp="${c.id}">Ouvrir tous les journaux de ce composant (${c.logCount})</button></div>`
            : '<p class="empty-state">Aucune entrée de journal pour ce composant sur les 14 derniers jours.</p>'}
        </section>
      </div>`;
    const body = drawer.querySelector('.drawer-body');
    for (const id of openEvidence) {
      const d = drawer.querySelector(`details[data-evidence="${id}"]`);
      if (d) d.open = true;
    }
    fillEvidence(drawer);
    if (focusIssue) {
      const card = drawer.querySelector(`[data-issue-card="${focusIssue}"]`);
      if (card) setTimeout(() => card.scrollIntoView({ block: 'start', behavior: 'smooth' }), 120);
    } else body.scrollTop = scrollKeep;
  }

  function testShortcut(c) {
    if (c.id === 'cpu' || c.id === 'cooling') {
      return `<section><h3>Mettre à l\u2019épreuve</h3><p class="muted" style="margin:0 0 10px">Le test de chauffe fait travailler le processeur à fond pendant 2 minutes pour vérifier que le refroidissement suit.</p><button class="btn" data-action="goto-test" data-kind="stress">Lancer le test de chauffe</button></section>`;
    }
    if (/^disk\d+$/.test(c.id)) {
      return `<section><h3>Mettre à l\u2019épreuve</h3><p class="muted" style="margin:0 0 10px">Mesurez la vraie vitesse de ce disque et comparez-la à celle annoncée par le fabricant.</p><button class="btn" data-action="goto-test" data-kind="disk" data-disk="${esc(c.id)}">Tester la vitesse de ce disque</button></section>`;
    }
    return '';
  }

  function fillEvidence(root) {
    $$('details[open][data-evidence]', root).forEach((d) => {
      const it = S.state.analysis.issues.find((x) => x.id === d.getAttribute('data-evidence'));
      if (it) d.querySelector('.ev-list').innerHTML = evidenceHtml(it.evidence);
    });
  }

  // -------------------------------------------------------------------------
  // Page Problèmes
  // -------------------------------------------------------------------------
  function renderIssues() {
    const a = S.state.analysis;
    const groups = [['critical', 'Problèmes importants'], ['warning', 'À surveiller'], ['info', 'Pour information']];
    const openEvidence = $$('#issues-page details[open][data-evidence]').map((d) => d.getAttribute('data-evidence'));
    const html = `<div class="page-head"><div><h1>Problèmes détectés</h1>
      <p>${S.mode === 'beginner' ? 'Chaque carte explique ce qui ne va pas, pourquoi Nyx le pense, et ce que vous pouvez faire. Commencez par les problèmes importants.' : 'Problèmes classés par gravité, avec les mesures et les événements qui les justifient.'}</p></div></div>
      ${a.issues.length ? groups.map(([sev, label]) => {
        const list = a.issues.filter((i) => i.severity === sev);
        if (!list.length) return '';
        return `<div class="group-title">${pill(sev, String(list.length))}${esc(label)}</div><div class="issues-grid">${list.map((i) => issueCard(i, { showComp: true })).join('')}</div>`;
      }).join('') : `<div class="all-good">${moonSvg(100, 'ok')}<h2>Aucun problème détecté</h2><p>Tous les composants fonctionnent normalement.</p></div>`}`;
    $('#issues-page').innerHTML = html;
    for (const id of openEvidence) { const d = $(`#issues-page details[data-evidence="${id}"]`); if (d) d.open = true; }
    fillEvidence($('#issues-page'));
  }

  // -------------------------------------------------------------------------
  // Page Journaux
  // -------------------------------------------------------------------------
  function filteredLogs() {
    const f = S.logFilter;
    const q = f.q.trim().toLowerCase();
    return S.logs.filter((l) => {
      if (f.comp !== 'all' && l.component !== f.comp) return false;
      if (f.level !== 'all') {
        if (f.level === 'nyx' && l.source !== 'Nyx') return false;
        if (f.level !== 'nyx' && l.level !== f.level) return false;
      }
      if (q && !`${l.title} ${l.message} ${l.provider} ${l.eventId || ''} ${l.componentName}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderLogs(full = true) {
    const comps = Object.values(S.state.analysis.components);
    const list = filteredLogs();
    const shown = list.slice(0, S.logFilter.limit);
    const expert = S.mode === 'expert';
    const rows = shown.map((l) => {
      const open = S.expandedLog === l.id;
      return `<tr class="row ${open ? 'expanded' : ''}" data-log="${esc(l.id)}">
        <td class="muted" style="white-space:nowrap">${esc(F.date(l.time))}</td>
        <td>${pill(l.level === 'error' ? 'error' : l.level, LEVEL_LABEL[l.level])}</td>
        <td>${esc(l.componentName || '')}</td>
        <td><div class="log-title">${esc(l.title)}</div>${expert ? `<div class="log-sub">${esc(l.source)}, ${esc(l.provider)}${l.eventId != null ? `, ID ${l.eventId}` : ''}</div>` : ''}</td>
      </tr>
      ${open ? `<tr class="log-detail"><td colspan="4">${l.explain ? `<div class="explain">${esc(l.explain)}</div>` : ''}<div class="raw">${esc(l.message || '(aucun message)')}</div>${expert ? `<div class="log-sub" style="margin-top:6px">Source : ${esc(l.source)}, fournisseur : ${esc(l.provider)}${l.eventId != null ? `, ID d’événement ${l.eventId}` : ''}</div>` : ''}</td></tr>` : ''}`;
    }).join('');
    const table = `<table class="grid"><thead><tr><th style="width:150px">Date</th><th style="width:130px">Niveau</th><th style="width:190px">Composant</th><th>Événement</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="muted" style="padding:30px 12px">Aucune entrée ne correspond à ces filtres.</td></tr>'}</tbody></table>
      ${list.length > shown.length ? `<div style="text-align:center;margin-top:14px"><button class="btn" data-action="more-logs">Afficher plus (${list.length - shown.length} restantes)</button></div>` : ''}`;
    if (!full && $('#logs-table')) { $('#logs-table').innerHTML = table; $('#logs-count').textContent = `${list.length} entrée${list.length > 1 ? 's' : ''}`; return; }
    $('#logs-page').innerHTML = `<div class="page-head"><div><h1>Journaux</h1>
      <p>${S.mode === 'beginner' ? 'Ce que Windows a enregistré ces 14 derniers jours (erreurs, plantages, arrêts brutaux), plus les constats de Nyx. Cliquez sur une ligne pour l’explication.' : 'Journaux Système et Application (niveaux critique et erreur, plus événements matériels ciblés) sur 14 jours, classés par composant, et journal des changements détectés par Nyx.'}</p></div></div>
      <div class="toolbar">
        <label class="search">${ICON.search}<input type="search" id="log-q" placeholder="Rechercher (ex. disque, 41, nvlddmkm)" value="${esc(S.logFilter.q)}"></label>
        <select class="select" id="log-comp" aria-label="Composant"><option value="all">Tous les composants</option>${comps.map((c) => `<option value="${c.id}" ${S.logFilter.comp === c.id ? 'selected' : ''}>${esc(c.name)}${c.kind === 'disk' || c.kind === 'gpu' ? `, ${esc(c.model.slice(0, 26))}` : ''}</option>`).join('')}</select>
        <select class="select" id="log-level" aria-label="Niveau">
          ${[['all', 'Tous les niveaux'], ['critical', 'Critiques'], ['error', 'Erreurs'], ['warning', 'Avertissements'], ['info', 'Informations'], ['nyx', 'Constats de Nyx']].map(([v, l]) => `<option value="${v}" ${S.logFilter.level === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <span class="result-count" id="logs-count">${list.length} entrée${list.length > 1 ? 's' : ''}</span>
      </div>
      <div id="logs-table">${table}</div>`;
  }

  // -------------------------------------------------------------------------
  // Page Capteurs (expert)
  // -------------------------------------------------------------------------
  const UNIT = { Temperatures: '°C', Fans: 'tr/min', Load: '%', Clocks: 'MHz', Voltages: 'V', Powers: 'W', Data: 'Go', SmallData: 'Mo', Throughput: 'o/s', Controls: '%', Levels: '%', Currents: 'A', Energy: 'mWh', Factors: '' };
  const GROUP_FR = { Temperatures: 'Températures', Fans: 'Ventilateurs', Load: 'Charge', Clocks: 'Fréquences', Voltages: 'Tensions', Powers: 'Puissances', Data: 'Données', SmallData: 'Données', Throughput: 'Débit', Controls: 'Commandes', Levels: 'Niveaux', Currents: 'Courants', Energy: 'Énergie', Factors: 'Facteurs' };
  function renderSensors() {
    const snap = S.state.snapshot;
    const meta = S.state.meta;
    const cards = [];
    const cpu = snap.cpu;
    cards.push(`<div class="card"><h2>${esc(cpu.brand)}</h2>
      <div class="kv">${[['Charge', F.pct(cpu.load, 1)], ['Fréquence', F.ghz(cpu.speed)], ['Température', cpu.temp != null ? F.temp(cpu.temp) : 'n/d'], ['Pic', cpu.tempPeak != null ? F.temp(cpu.tempPeak) : 'n/d']].map(([k, v]) => `<div class="k">${k}</div><div class="v">${v}</div>`).join('')}</div>
      <h3>Charge par cœur logique</h3><div class="cores">${(cpu.loadPerCore || []).map((v, i) => `<div class="core" title="Cœur ${i + 1}"><i style="height:${clamp(v, 0, 100)}%"></i><span>${v}</span></div>`).join('')}</div>
      ${cpu.coreTemps && cpu.coreTemps.length ? `<h3>Températures par cœur</h3><div class="chips">${cpu.coreTemps.map((t, i) => `<span>Cœur ${i + 1}<b>${F.temp(t)}</b></span>`).join('')}</div>` : ''}
    </div>`);
    const temps = [];
    if (cpu.temp != null) temps.push(['Processeur', F.temp(cpu.temp)]);
    (snap.gpus || []).forEach((g) => { if (g.temp != null) temps.push([g.model, F.temp(g.temp)]); if (g.hotspot != null) temps.push([`${g.model} (point chaud)`, F.temp(g.hotspot)]); });
    (snap.disks || []).forEach((d) => { if (d.temp) temps.push([d.name, F.temp(d.temp)]); });
    ((snap.sensors && snap.sensors.boardTemps) || []).forEach((t) => temps.push([t.name, F.temp(t.value)]));
    cards.push(`<div class="card"><h2>Températures</h2>${temps.length ? `<div class="kv">${temps.map(([k, v]) => `<div class="k">${esc(k)}</div><div class="v">${v}</div>`).join('')}</div>` : '<p class="empty-state">Aucune température lisible.</p>'}
      ${(snap.sensors && snap.sensors.fans && snap.sensors.fans.length) ? `<h3>Ventilateurs</h3><div class="kv">${snap.sensors.fans.map((f) => `<div class="k">${esc(f.name)}</div><div class="v">${f.rpm === 0 ? 'à l’arrêt' : `${F.num(f.rpm)} tr/min`}</div>`).join('')}</div>` : ''}
      <h3>Disques</h3><div class="kv">${(snap.disks || []).map((d) => `<div class="k">${esc(d.name)}</div><div class="v">${[d.wear != null ? `usure ${F.pct(d.wear)}` : null, d.powerOnHours != null ? F.hours(d.powerOnHours) : null, d.smartStatus].filter(Boolean).join(', ')}</div>`).join('')}</div>
    </div>`);
    const list = (snap.sensors && snap.sensors.list) || [];
    if (list.length) {
      const byHw = new Map();
      for (const s of list) {
        if (!byHw.has(s.hw)) byHw.set(s.hw, new Map());
        const g = byHw.get(s.hw);
        if (!g.has(s.group)) g.set(s.group, []);
        g.get(s.group).push(s);
      }
      for (const [hw, groups] of byHw) {
        cards.push(`<div class="card"><h2>${esc(hw || 'Capteurs')}</h2>${[...groups].map(([g, items]) => `<h3>${esc(GROUP_FR[g] || g)}</h3><table class="grid"><thead><tr><th>Capteur</th><th class="num">Actuel</th><th class="num">Min</th><th class="num">Max</th></tr></thead><tbody>${items.map((s) => `<tr><td>${esc(s.name)}</td><td class="num">${F.num(s.value, s.value % 1 ? 1 : 0)} ${UNIT[g] || ''}</td><td class="num muted">${s.min != null ? F.num(s.min, 1) : '—'}</td><td class="num muted">${s.max != null ? F.num(s.max, 1) : '—'}</td></tr>`).join('')}</tbody></table>`).join('')}</div>`);
      }
    } else {
      cards.push(`<div class="card"><h2>Capteurs détaillés</h2><p class="empty-state" style="margin:0 0 12px">Tensions, vitesses des ventilateurs et températures exactes ne sont pas accessibles directement sous Windows. Nyx les lit automatiquement si LibreHardwareMonitor tourne avec son serveur web activé.</p><button class="btn" data-action="temp-help">Voir comment faire</button></div>`);
    }
    if (meta.deepErrors && meta.deepErrors.length) {
      cards.push(`<div class="card"><h2>Sonde Windows</h2><div class="kv">${meta.deepErrors.map((e) => `<div class="k">Erreur</div><div class="v mono">${esc(e)}</div>`).join('')}${meta.deepDurationMs ? `<div class="k">Durée</div><div class="v">${F.num(meta.deepDurationMs / 1000, 1)} s</div>` : ''}</div></div>`);
    }
    $('#sensors-page').innerHTML = `<div class="page-head"><div><h1>Capteurs</h1><p>Toutes les valeurs brutes disponibles, rafraîchies toutes les 2 secondes.${meta.lhm ? ' Source : LibreHardwareMonitor.' : ''}</p></div></div><div class="sensor-groups">${cards.join('')}</div>`;
  }

  // -------------------------------------------------------------------------
  // Page Processus
  // -------------------------------------------------------------------------
  function renderProcesses() {
    const snap = S.state.snapshot;
    const expert = S.mode === 'expert';
    const list = [...(snap.processes || [])].sort((x, y) => (S.procSort === 'cpu' ? y.cpu - x.cpu : y.memRss - x.memRss)).slice(0, 25);
    const maxCpu = Math.max(1, ...list.map((p) => p.cpu));
    const maxMem = Math.max(1, ...list.map((p) => p.memRss));
    $('#processes-page').innerHTML = `<div class="page-head"><div><h1>Processus</h1>
      <p>${expert ? 'Processus les plus consommateurs (CPU en % de la machine, mémoire en RSS / working set).' : 'Les programmes qui utilisent le plus votre PC en ce moment. Si le PC est lent, le coupable est souvent en haut de cette liste.'}</p></div>
      <div class="segmented" role="group" aria-label="Trier par" style="margin-left:auto">
        <button data-sort="cpu" aria-pressed="${S.procSort === 'cpu'}">Processeur</button><button data-sort="mem" aria-pressed="${S.procSort === 'mem'}">Mémoire</button>
      </div></div>
      ${list.length ? `<table class="grid"><thead><tr><th>Programme</th><th style="width:220px">Processeur</th><th style="width:220px">Mémoire</th>${expert ? '<th class="num" style="width:90px">PID</th><th>Utilisateur</th>' : ''}</tr></thead><tbody>
        ${list.map((p) => `<tr><td>${esc(p.name)}${expert && p.path ? `<div class="log-sub mono">${esc(p.path)}</div>` : ''}</td>
          <td><span class="mini-bar"><i style="width:${(p.cpu / maxCpu * 100).toFixed(0)}%"></i></span>${F.pct(p.cpu, 1)}</td>
          <td><span class="mini-bar"><i style="width:${(p.memRss / maxMem * 100).toFixed(0)}%"></i></span>${F.bytes(p.memRss)}</td>
          ${expert ? `<td class="num mono">${p.pid}</td><td class="muted">${esc(p.user || '')}</td>` : ''}</tr>`).join('')}
      </tbody></table>${snap.processesAt ? `<p class="muted" style="color:var(--haze);font-size:12px;margin-top:10px">Mis à jour ${F.ago(snap.processesAt)}.</p>` : ''}` : '<p class="empty-state">Liste des processus en cours de chargement…</p>'}`;
  }

  // -------------------------------------------------------------------------
  // Fenêtres modales
  // -------------------------------------------------------------------------
  function openModal(html) { $('#modal').innerHTML = html; $('#modal-scrim').classList.add('open'); const f = $('#modal button, #modal input'); if (f) f.focus(); }
  function closeModal() { $('#modal-scrim').classList.remove('open'); }

  function openTempHelp() {
    openModal(`<h2>Obtenir la température et les capteurs</h2>
      <p>Windows ne donne pas la température du processeur aux programmes ordinaires. Deux solutions :</p>
      <ol>
        <li><b>Relancer Nyx en administrateur.</b> Nyx lit alors la zone thermique ACPI, une valeur approximative mais souvent suffisante, et l’état SMART des disques.</li>
        <li><b>Installer LibreHardwareMonitor</b> (gratuit et open source). Ouvrez-le, puis cochez <i>Options, Remote Web Server, Run</i>. Laissez-le ouvert : Nyx détecte automatiquement les températures exactes, la vitesse des ventilateurs et les tensions.</li>
      </ol>
      <div class="actions">
        ${S.state && S.state.meta.platform === 'win32' && !S.state.meta.isAdmin && !S.state.meta.demo ? '<button class="btn" data-action="admin">Relancer en administrateur</button>' : ''}
        <button class="btn" data-action="lhm">Télécharger LibreHardwareMonitor</button>
        <button class="btn primary" data-action="close-modal">Fermer</button>
      </div>`);
  }

  function openFirmwareConfirm() {
    openModal(`<h2>Redémarrer dans le BIOS ?</h2>
      <p>Le PC va redémarrer 5 secondes après votre accord et ouvrir directement le BIOS. Windows peut vous demander une autorisation administrateur.</p>
      <p><b>Enregistrez votre travail et fermez vos programmes avant de continuer.</b></p>
      <p>Dans le BIOS, cherchez XMP, EXPO ou DOCP, choisissez « Profil 1 », puis enregistrez avec F10.</p>
      <div class="actions"><button class="btn" data-action="close-modal">Annuler</button><button class="btn primary" data-action="firmware-go">Redémarrer dans le BIOS</button></div>`);
  }

  function openSettings() {
    const opts = [
      ['live', 'Ce PC', 'Mesures réelles de cet ordinateur.'],
      ['demo:desktop', 'Démo : PC de bureau avec soucis', 'Disque dur en fin de vie, surchauffe, arrêts brutaux, pilote graphique instable.'],
      ['demo:laptop', 'Démo : portable fatigué', 'Disque plein, batterie usée, mémoire saturée, processeur bridé.'],
      ['demo:healthy', 'Démo : PC en pleine forme', 'Pour voir à quoi ressemble un PC sans problème.'],
    ].filter(([v]) => !(S.platform === 'browser' && v === 'live'));
    openModal(`<h2>Source des données</h2><p>Les démos simulent des PC en difficulté pour découvrir Nyx sans risque.</p>
      <div class="radio-list">${opts.map(([v, l, d]) => `<label><input type="radio" name="src" value="${v}" ${S.source === v ? 'checked' : ''}><span>${esc(l)}<small>${esc(d)}</small></span></label>`).join('')}</div>
      <div class="actions"><button class="btn" data-action="close-modal">Annuler</button><button class="btn primary" data-action="apply-source">Appliquer</button></div>`);
  }

  async function setSource(src) {
    const res = await api.setSource(src);
    if (res && res.busy) { toast(res.busy); return; }
    S.source = res.source;
    repairsUI.reset();
    if (S.tab === 'repairs') repairsUI.render();
    perfUI.reset();
    if (S.tab === 'perf') perfUI.render();
    testsUI.reset();
    if (S.tab === 'tests') testsUI.render();
    S.logs = []; S.logsVersion = -1;
    closeDrawer();
    toast(src === 'live' ? 'Analyse de ce PC en cours…' : 'Mode démo activé');
  }

  // -------------------------------------------------------------------------
  // Rapport
  // -------------------------------------------------------------------------
  async function exportReport() {
    await ensureLogs(true);
    const rinfo = await api.repairInfo().catch(() => null);
    const html = window.NyxReport.build(S.state, S.logs, perfUI.latest(), rinfo ? rinfo.history : []);
    const json = JSON.stringify({ generatedAt: new Date().toISOString(), state: S.state, logs: S.logs }, null, 2);
    const path = await api.saveReport({ html, json });
    if (path) toast('Rapport enregistré');
  }

  // -------------------------------------------------------------------------
  // Rendu général
  // -------------------------------------------------------------------------
  async function ensureLogs(force) {
    if (!S.state) return;
    if (!force && S.logsVersion === S.state.logsVersion && S.logs.length) return;
    const v = S.state.logsVersion;
    S.logs = (await api.getLogs()) || [];
    S.logsVersion = v;
    if (S.tab === 'logs') renderLogs(!$('#logs-table'));
    if (S.drawer) renderDrawer();
    if (S.tab === 'issues') fillEvidence($('#issues-page'));
  }

  function render() {
    if (!S.state) return;
    document.body.classList.toggle('mode-expert', S.mode === 'expert');
    document.body.classList.toggle('mode-beginner', S.mode !== 'expert');
    const a = S.state.analysis;
    const n = a.counts.critical + a.counts.warning;
    const cnt = $('#count-issues');
    cnt.textContent = String(n || a.counts.info || 0);
    cnt.className = `count ${a.counts.critical ? 'critical' : a.counts.warning ? 'warning' : ''}`;
    if (S.tab === 'overview') renderOverview();
    else schematic.update(a, S.state.snapshot);
    if (S.drawer && !drawer.matches(':hover') && !drawer.contains(document.activeElement)) renderDrawer();
    if (S.tab === 'issues' && !$('#issues-page').matches(':hover')) renderIssues();
    if (S.tab === 'sensors') renderSensors();
    if (S.tab === 'processes') renderProcesses();
    if (S.state.logsVersion !== S.logsVersion && (S.tab === 'logs' || S.drawer || S.tab === 'issues')) ensureLogs();
  }

  function setTab(tab) {
    if (tab === 'sensors' && S.mode !== 'expert') tab = 'overview';
    S.tab = tab;
    $$('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
    tooltip.classList.remove('show');
    api.processesFocus(tab === 'processes');
    if (!S.state) return;
    if (tab === 'logs') { renderLogs(true); ensureLogs(); }
    if (tab === 'perf') perfUI.render();
    if (tab === 'tests') testsUI.render();
    if (tab === 'repairs') repairsUI.render();
    if (tab === 'issues') { renderIssues(); ensureLogs(); }
    render();
  }

  function setMode(mode) {
    S.mode = mode;
    store.set('mode', mode);
    $$('.segmented [data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    if (mode !== 'expert' && S.tab === 'sensors') setTab('overview');
    render();
    if (S.tab === 'logs') renderLogs(true);
    if (S.tab === 'perf') perfUI.render();
    if (S.tab === 'tests') testsUI.render();
    if (S.tab === 'repairs') repairsUI.render();
    if (S.drawer) renderDrawer();
  }

  // -------------------------------------------------------------------------
  // Événements
  // -------------------------------------------------------------------------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab],[data-mode],[data-open],[data-action],[data-tool],[data-log],[data-sort]');
    if (!t) return;
    if (t.dataset.tab) return setTab(t.dataset.tab);
    if (t.dataset.mode) return setMode(t.dataset.mode);
    if (t.dataset.sort) { S.procSort = t.dataset.sort; return renderProcesses(); }
    if (t.dataset.tool === 'firmware') {
      if (S.state && S.state.meta.demo) return toast('Désactivé en mode démo : ce bouton redémarrerait votre vrai PC.');
      return openFirmwareConfirm();
    }
    if (t.dataset.tool) {
      const ok = await api.openTool(t.dataset.tool);
      if (!ok) toast('Cet outil s’ouvre uniquement sous Windows.');
      return;
    }
    if (t.dataset.log) { S.expandedLog = S.expandedLog === t.dataset.log ? null : t.dataset.log; return renderLogs(false); }
    if (t.dataset.open) { return openDrawer(t.dataset.open, t.dataset.issue); }
    switch (t.dataset.action) {
      case 'close-drawer': return closeDrawer();
      case 'close-modal': return closeModal();
      case 'temp-help': return openTempHelp();
      case 'settings': return openSettings();
      case 'lhm': return api.openLink(LHM_URL);
      case 'admin': { const ok = await api.relaunchAdmin(); if (!ok) toast('Disponible uniquement sous Windows.'); return closeModal(); }
      case 'go-live': return setSource('live');
      case 'apply-source': { const v = ($('input[name="src"]:checked') || {}).value; closeModal(); if (v && v !== S.source) await setSource(v); return; }
      case 'firmware-go': {
        closeModal();
        toast('Redémarrage vers le BIOS demandé…');
        const ok = await api.openTool('firmware');
        if (ok) toast('Le PC redémarre dans 5 secondes');
        else toast('Redémarrage annulé ou impossible : appuyez sur Suppr ou F2 à l’allumage.');
        return undefined;
      }
      case 'more-logs': S.logFilter.limit += 200; return renderLogs(false);
      case 'goto-test': closeDrawer(); setTab('tests'); return testsUI.focus(t.dataset.kind, t.dataset.disk);
      case 'repair': {
        const it = S.state && S.state.analysis.issues.find((x) => x.id === t.dataset.issue);
        if (it && it.repair) repairsUI.open(it.repair.id, it.repair.params);
        return;
      }
      case 'logs-for': S.logFilter = { comp: t.dataset.comp, level: 'all', q: '', limit: 200 }; closeDrawer(); return setTab('logs');
      default: return undefined;
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if ($('#modal-scrim').classList.contains('open')) closeModal(); else if (S.drawer) closeDrawer(); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.vital')) { e.preventDefault(); openDrawer(e.target.dataset.open); }
  });
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.matches && d.matches('details[data-evidence]') && d.open) {
      ensureLogs().then(() => {
        const it = S.state.analysis.issues.find((x) => x.id === d.dataset.evidence);
        if (it) d.querySelector('.ev-list').innerHTML = evidenceHtml(it.evidence);
      });
    }
  }, true);
  document.addEventListener('input', (e) => {
    if (e.target.id === 'log-q') { S.logFilter.q = e.target.value; S.logFilter.limit = 200; renderLogs(false); }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'log-comp') { S.logFilter.comp = e.target.value; S.logFilter.limit = 200; renderLogs(false); }
    if (e.target.id === 'log-level') { S.logFilter.level = e.target.value; S.logFilter.limit = 200; renderLogs(false); }
  });
  $('#drawer-scrim').addEventListener('click', closeDrawer);
  $('#modal-scrim').addEventListener('click', (e) => { if (e.target.id === 'modal-scrim') closeModal(); });
  $('#btn-rescan').addEventListener('click', async () => {
    const b = $('#btn-rescan');
    b.classList.add('spinning');
    S.deepRunning = true;
    await api.rescan();
    S.deepRunning = false;
    b.classList.remove('spinning');
    await ensureLogs(true);
    toast('Analyse complète terminée');
  });
  $('#btn-export').addEventListener('click', exportReport);
  $('#btn-settings').addEventListener('click', openSettings);
  window.addEventListener('resize', () => tooltip.classList.remove('show'));

  // -------------------------------------------------------------------------
  // Démarrage
  // -------------------------------------------------------------------------
  setMode(S.mode);
  api.getSource().then((s) => { S.source = s.source; S.platform = s.platform; });
  api.onState((st) => { S.state = st; render(); });
  api.onPerf((st) => {
    perfUI.onStatus(st);
    const tab = $('#tab-perf');
    tab.classList.toggle('recording', st.state === 'running' || st.state === 'countdown');
    if (S.tab === 'overview' && (st.done || st.cancelled || (st.state !== 'running' && st.state !== 'countdown') || !$('.perf-mini .rec-dot'))) {
      if (!st.sample) renderOverview();
    }
  });
  perfUI.loadIfNeeded();
  api.onRepair((st) => {
    repairsUI.onStatus(st);
    $('#tab-repairs').classList.toggle('recording', !!st.running);
    if (st.done && S.drawer) renderDrawer();
  });
  api.onTest((st) => {
    testsUI.onStatus(st);
    $('#tab-tests').classList.toggle('recording', !!st.running && !st.done && !st.cancelled && !st.error);
  });
  api.onDeep((d) => {
    S.deepRunning = d.running;
    $('#btn-rescan').classList.toggle('spinning', d.running);
  });
  api.getState().then((st) => { if (st) { S.state = st; render(); } });
})();
