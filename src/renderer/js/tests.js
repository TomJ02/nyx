// Onglet « Tests » : test de chauffe du processeur et test de vitesse des disques
(function () {
  'use strict';
  const F = window.NyxFormat;
  const T = window.NyxTests;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const TOTAL = () => T.STRESS.baseline + T.STRESS.load + T.STRESS.recovery;
  const PHASE_NAME = { baseline: 'Mesure au repos', load: 'Charge maximale', recovery: 'Récupération' };
  const mb = (x) => (x == null ? '—' : `${F.num(x, x < 10 ? 1 : 0)} Mo/s`);

  function create(ctx) {
    const S = { results: { stress: [], disks: [] }, kind: null, live: [], phase: null, aborted: false, step: null, diskId: null, tool: null, download: null, error: null, errorDisk: null, stressView: null, loaded: false, lastRender: 0 };
    const root = () => document.getElementById('tests-page');

    async function load() {
      const [r, tool] = await Promise.all([ctx.api.testResults(), ctx.api.testTool()]);
      S.results = r || { stress: [], disks: [] };
      S.tool = tool;
      if (r && r.running) S.kind = r.running;
      S.loaded = true;
      render();
    }

    function onStatus(st) {
      if (st.sample) {
        if (S.kind !== 'stress' || (st.sample.phase === 'baseline' && st.sample.k === 0)) S.live = [];
        S.kind = 'stress';
        S.live.push(st.sample);
        S.phase = st.phase;
        S.aborted = !!st.aborted;
      }
      if (st.step) { S.kind = 'disk'; S.step = st.step; S.diskId = st.diskId; S.error = null; S.errorDisk = null; }
      if (st.download !== undefined) S.download = st.download;
      if (st.downloaded) ctx.api.testTool().then((t) => { S.tool = t; S.download = null; render(); });
      if (st.error) { S.error = st.error; S.errorDisk = st.diskId; S.kind = null; S.step = null; }
      if (st.cancelled) { S.kind = null; S.live = []; S.step = null; }
      if (st.done) {
        ctx.api.testResults().then((r) => {
          S.results = r;
          S.kind = null; S.step = null;
          if (st.kindDone === 'stress') { S.stressView = st.done; S.live = []; }
          render();
          ctx.onDone(st.kindDone, st.kindDone === 'stress' ? latestStress() : null);
        });
      }
      if (!st.running && !st.sample && !st.step && S.kind && !st.done && st.kind == null && !st.download) S.kind = null;
      if (ctx.isActive()) {
        const now = Date.now();
        if (!st.sample || now - S.lastRender > 400) { S.lastRender = now; render(); }
      }
    }

    function latestStress() { return S.results.stress.find((r) => r.id === S.stressView) || S.results.stress[0] || null; }
    function snap() { const s = ctx.getState(); return s ? s.snapshot : null; }
    function ctxFor() {
      const sn = snap();
      return { isLaptop: sn && sn.meta.isLaptop, platform: window.NyxBottleneck.platformOf(sn && sn.cpu, sn && sn.meta.isLaptop), cpuBrand: sn && sn.cpu.brand };
    }

    // ------------------------------------------------------------------------
    // Courbe du test de chauffe : température (°C, gauche) et vitesse (% de la base, droite)
    // ------------------------------------------------------------------------
    function stressChart(samples, live) {
      const W = 960, H = 248, L = 46, R = 906, Tp = 32, Bt = 208;
      const total = TOTAL();
      const n = live ? total : samples.length;
      const xOf = (i) => L + (i / Math.max(1, n - 1)) * (R - L);
      const temps = samples.map((s) => s.temp).filter((x) => x != null);
      const tMin = Math.min(20, ...temps) , tMax = Math.max(105, ...temps);
      const yT = (v) => Bt - ((v - tMin) / (tMax - tMin)) * (Bt - Tp);
      const yP = (v) => Bt - ((clamp(v, 40, 140) - 40) / 100) * (Bt - Tp);
      // Zones des phases
      const b = T.STRESS.baseline;
      const loadEnd = samples.findIndex((s, i) => i > b && s.phase === 'recovery');
      const lEnd = loadEnd > 0 ? loadEnd : (live ? b + T.STRESS.load : samples.length);
      let zones = `<rect class="zone load" x="${xOf(b)}" y="${Tp}" width="${Math.max(0, xOf(lEnd) - xOf(b))}" height="${Bt - Tp}"/>`;
      zones += `<text class="axis ph" x="${(xOf(0) + xOf(b)) / 2}" y="${Tp - 12}" text-anchor="middle">repos</text><text class="axis ph" x="${(xOf(b) + xOf(lEnd)) / 2}" y="${Tp - 12}" text-anchor="middle">charge maximale</text>${lEnd < n - 2 ? `<text class="axis ph" x="${(xOf(lEnd) + xOf(n - 1)) / 2}" y="${Tp - 12}" text-anchor="middle">récupération</text>` : ''}`;
      const grid = [30, 50, 70, 90].filter((v) => v > tMin && v < tMax).map((v) => `<line class="grid" x1="${L}" x2="${R}" y1="${yT(v)}" y2="${yT(v)}"/><text class="axis" x="${L - 8}" y="${yT(v) + 4}" text-anchor="end">${v}°</text>`).join('');
      const pAxis = [60, 100, 140].map((v) => `<text class="axis p" x="${R + 8}" y="${yP(v) + 4}">${v} %</text>`).join('');
      const safety = `<line class="safety" x1="${L}" x2="${R}" y1="${yT(98)}" y2="${yT(98)}"/><text class="axis crit" x="${L + 6}" y="${yT(98) - 5}">arrêt de sécurité, 98 °C</text>`;
      const line = (key, y, cls) => {
        const pts = samples.map((s, i) => (s[key] == null ? null : `${xOf(i).toFixed(1)},${y(s[key]).toFixed(1)}`)).filter(Boolean);
        return pts.length > 1 ? `<polyline class="sl ${cls}" points="${pts.join(' ')}"/>` : '';
      };
      const xl = [0, Math.round(n / 2), n - 1].map((i, k) => `<text class="axis" x="${xOf(i)}" y="${H - 14}" text-anchor="${k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}">${mmss(i)}</text>`).join('');
      return `<svg class="stress-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Température et vitesse du processeur pendant le test">${zones}${grid}${safety}${line('perf', yP, 'perf')}${line('temp', yT, 'temp')}${pAxis}${xl}</svg>
        <div class="tl-legend"><span><i class="sw temp"></i>Température du processeur</span><span><i class="sw perf"></i>Vitesse (% de la fréquence de base)</span></div>`;
    }

    // ------------------------------------------------------------------------
    // Carte : test de chauffe
    // ------------------------------------------------------------------------
    function stressCard() {
      const sn = snap();
      const tempOk = sn && sn.cpu.temp != null;
      const beginner = ctx.getMode() !== 'expert';
      let body = '';
      if (S.kind === 'stress') {
        const last = S.live[S.live.length - 1] || {};
        const elapsed = S.live.length;
        const steps = ['baseline', 'load', 'recovery'].map((p) => `<span class="step ${S.phase === p ? 'on' : ''} ${['baseline', 'load', 'recovery'].indexOf(p) < ['baseline', 'load', 'recovery'].indexOf(S.phase) ? 'past' : ''}">${PHASE_NAME[p]}</span>`).join('');
        body = `<div class="run-head"><div><div class="stepper">${steps}</div>
            <p class="muted">${S.aborted ? 'Arrêt de sécurité : la charge est coupée, Nyx mesure la redescente en température.' : S.phase === 'load' ? 'Tous les cœurs travaillent à fond. Le PC peut être moins réactif et les ventilateurs plus bruyants : c’est normal.' : S.phase === 'recovery' ? 'La charge est arrêtée : Nyx mesure la vitesse à laquelle le processeur refroidit.' : 'Nyx relève la température au repos avant de lancer la charge.'}</p></div>
            <div class="run-actions"><button class="btn" data-t="stop">${S.phase === 'baseline' ? 'Annuler' : 'Arrêter et analyser'}</button></div></div>
          <div class="live-row">
            <div class="live-big ${last.temp >= 95 ? 'crit' : last.temp >= 85 ? 'warn' : ''}"><b>${last.temp != null ? Math.round(last.temp) : '—'}</b><span>°C</span><small>${last.temp != null ? 'température' : 'température non mesurable'}</small></div>
            <div class="live-big"><b>${last.perf != null ? Math.round(last.perf) : '—'}</b><span>%</span><small>de la fréquence de base</small></div>
            <div class="live-big"><b>${last.cpu != null ? Math.round(last.cpu) : '—'}</b><span>%</span><small>charge du processeur</small></div>
            ${last.fan != null ? `<div class="live-big"><b>${F.num(last.fan)}</b><span>tr/min</span><small>ventilateurs</small></div>` : ''}
            <div class="live-big"><b>${mmss(elapsed)}</b><span>/ ${mmss(TOTAL())}</span><small>écoulé</small></div>
          </div>
          ${stressChart(S.live, true)}`;
      } else {
        const run = latestStress();
        const res = run ? T.analyzeStress(run, ctxFor()) : null;
        body = `<div class="test-intro">
            <div>
              <p>${beginner ? 'Nyx fait travailler tous les cœurs du processeur à fond pendant 2 minutes, comme un jeu très exigeant ou un rendu vidéo, et regarde si le refroidissement suit : la température doit se stabiliser et la vitesse du processeur rester constante.' : 'Charge flottante sur tous les cœurs logiques (fils de calcul, sans AVX) : 8 s de repos, 120 s de charge, 30 s de récupération. Mesures par seconde : température, % Processor Performance, ventilateurs et puissance (LibreHardwareMonitor).'}</p>
              <ul class="checks">
                <li>Fermez les jeux et les logiciels lourds avant de commencer.</li>
                ${sn && sn.meta.isLaptop ? '<li>Branchez le chargeur : sur batterie, le processeur est bridé.</li>' : ''}
                <li>Nyx coupe tout seul la charge si le processeur atteint 98 °C.</li>
              </ul>
              ${!tempOk ? `<div class="notice small-notice"><b>Température non mesurable sur ce PC.</b> Le test jugera seulement la vitesse du processeur. Pour un verdict complet, lancez Nyx en administrateur ou avec LibreHardwareMonitor.<div class="row"><button class="btn" data-action="temp-help">Comment faire ?</button></div></div>` : ''}
            </div>
            <div class="start"><button class="btn primary big" data-t="stress-start">Lancer le test de chauffe</button><small class="muted">Durée : 2 min 40 s environ</small></div>
          </div>
          ${res && res.ok ? stressResult(run, res) : (res && res.reason === 'short' ? `<div class="res-block"><div class="res-when">Test du ${F.date(run.startedAt)}</div><p class="muted">Test arrêté trop tôt pour conclure : il faut au moins 30 secondes de charge.</p></div>` : '')}`;
      }
      return `<section class="card test-card" id="t-stress"><h2 class="perf-h2">Test de chauffe du processeur</h2>${body}</section>`;
    }

    function stressResult(run, res) {
      const v = res.verdict;
      const m = res.metrics;
      const expert = ctx.getMode() === 'expert';
      const tile = (val, label, hint) => `<div class="num-tile"><b>${esc(val)}</b><span>${esc(label)}</span>${hint ? `<small>${esc(hint)}</small>` : ''}</div>`;
      const hist = S.results.stress.filter((r) => r.summary);
      return `<div class="res-block">
        <div class="res-when">Test du ${F.date(run.startedAt)}${run.demo ? ' (démo)' : ''}${run.stopped ? ', arrêté avant la fin' : ''}</div>
        <h3 class="verdict-title ${{ ok: 'ok', info: 'info', warning: 'warning', critical: 'warning crit' }[v.severity] || ''}">${esc(v.title)}</h3>
        <p class="verdict-text">${esc(v.text)}</p>
        ${expert ? `<div class="expert-text">${esc(v.expert)}</div>` : ''}
        <div class="numbers">
          ${res.hasTemp ? tile(F.temp(m.tPeak), 'Température maximale', `au repos : ${F.temp(m.tIdle)}`) + (run.aborted ? '' : tile(F.temp(m.tSteady), 'Température stabilisée', '30 dernières secondes de charge')) : ''}
          ${m.perfStart != null ? tile(`${Math.round(m.perfStart)} → ${Math.round(m.perfEnd)} %`, 'Vitesse du processeur', 'début → fin de la charge') : ''}
          ${m.fanIdle != null ? tile(`${F.num(m.fanIdle)} → ${F.num(m.fanLoad)}`, 'Ventilateurs (tr/min)', 'repos → charge') : ''}
          ${m.recovered != null && res.hasTemp ? tile(`−${Math.round(m.recovered)} °C`, 'Récupération', 'en 30 secondes') : ''}
          ${m.power != null ? tile(`${Math.round(m.power)} W`, 'Consommation', 'processeur en charge') : ''}
        </div>
        ${stressChart(run.samples, false)}
        ${res.recommendations.length ? `<h3 class="perf-h3">Que faire ?</h3>${res.recommendations.map((x) => `<div class="rec"><div class="rec-head"><b>${esc(x.title)}</b></div><p>${esc(x.text)}</p>${x.tool ? `<button class="btn" data-tool="${x.tool}">${esc(ctx.toolLabel(x.tool))}</button>` : ''}</div>`).join('')}` : ''}
        ${hist.length > 1 ? `<h3 class="perf-h3">Tests précédents</h3><table class="grid"><thead><tr><th>Date</th><th>Résultat</th><th class="num">Maximum</th><th class="num">Vitesse fin</th><th></th></tr></thead><tbody>
          ${hist.map((h) => `<tr class="${h.id === run.id ? 'current' : ''}"><td>${F.date(h.startedAt)}</td><td>${esc(h.summary.title)}</td><td class="num">${h.summary.tPeak != null ? F.temp(h.summary.tPeak) : '—'}</td><td class="num">${h.summary.perfEnd != null ? F.pct(h.summary.perfEnd) : '—'}</td><td class="num"><button class="btn small" data-t="stress-view" data-id="${esc(h.id)}">Voir</button></td></tr>`).join('')}
          </tbody></table>` : ''}
      </div>`;
    }

    // ------------------------------------------------------------------------
    // Carte : vitesse des disques
    // ------------------------------------------------------------------------
    function diskCard() {
      const sn = snap();
      if (!sn) return '';
      const disks = sn.disks || [];
      const beginner = ctx.getMode() !== 'expert';
      const comps = ctx.getState().analysis.components;
      const runs = S.results.disks.filter((r) => r.results && r.results.seqRead != null);
      const latest = (d) => runs.find((r) => r.key === (d.serial || d.name));
      // Échelles logarithmiques fixes : un disque dur et un SSD restent comparables d'un test à l'autre
      const SEQ = [10, 15000], RND = [0.1, 300];
      const logPos = (v, [a, b]) => Math.log(Math.max(v, a) / a) / Math.log(b / a);
      const toolMissing = S.tool && S.tool.platform && !S.tool.available;
      const noPlatform = S.tool && S.tool.platform === false;
      const notice = S.tool && S.tool.platform === false
        ? '<div class="notice small-notice">Le test de vitesse fonctionne sous Windows.</div>'
        : toolMissing ? `<div class="notice small-notice"><b>Ce test utilise DiskSpd</b>, l’outil de mesure gratuit de Microsoft (celui qu’utilise aussi CrystalDiskMark). Sa licence ne permet pas de l’inclure dans Nyx : il se télécharge une seule fois depuis la page officielle de Microsoft (quelques Mo), et Nyx vérifie sa signature numérique avant chaque test.
            <div class="row">${S.download != null ? `<div class="progress dl"><i style="width:${S.download}%"></i></div><span class="muted">${S.download} %</span>` : '<button class="btn primary" data-t="tool-download">Télécharger DiskSpd depuis Microsoft</button>'}</div></div>` : '';
      const rows = disks.map((d) => {
        const c = comps[d.id];
        if (!c) return '';
        const run = latest(d);
        const res = run ? T.analyzeDisk(run, d, runs.map((r) => ({ diskId: r.diskId, letters: r.letters, kind: r.disk && r.disk.kind, results: r.results }))) : null;
        const exp = T.expectedDisk(d);
        const running = S.kind === 'disk' && S.diskId === d.id;
        const canTest = (d.volumes || []).some((v) => v.size > 2 * 1024 ** 3) || (ctx.getState().meta.demo);
        const bar = (label, val, scale, expected) => `<div class="dbar"><div class="m-top"><span>${label}</span><b>${mb(val)}</b></div><div class="m-bar"><i style="width:${val != null ? clamp(logPos(val, scale) * 100, 2, 100) : 0}%"></i>${expected ? `<s style="left:${clamp(logPos(expected, scale) * 100, 0, 100)}%" title="Vitesse annoncée : ${F.num(expected)} Mo/s"></s>` : ''}</div></div>`;
        const expTxt = exp.exact ? `Vitesse annoncée par le fabricant : jusqu’à ${F.num(exp.read)} Mo/s en lecture et ${F.num(exp.write)} Mo/s en écriture.` : `Vitesse habituelle d’un ${exp.label} : ${F.num(exp.readRange[0])} à ${F.num(exp.readRange[1])} Mo/s en lecture.`;
        return `<div class="disk-test ${res && res.ok && res.verdict.severity === 'warning' ? 'warn' : ''}" id="td-${esc(d.id)}">
          <div class="dt-head">
            <div><b>${esc(c.name)}</b><div class="muted small">${esc(d.name)}</div></div>
            ${running ? `<div class="dt-run"><span class="muted small">${esc(S.step.label)} (${S.step.index + 1}/${S.step.total})</span><div class="progress dl"><i style="width:${((S.step.index + 0.5) / S.step.total) * 100}%"></i></div><button class="btn small" data-t="disk-cancel">Annuler</button></div>`
              : `<button class="btn ${run ? '' : 'primary'}" data-t="disk-start" data-disk="${esc(d.id)}" ${!canTest || toolMissing || noPlatform || S.kind ? 'disabled' : ''}>${run ? 'Refaire le test' : 'Tester ce disque'}</button>`}
          </div>
          <p class="muted small">${esc(expTxt)}${!canTest ? ' Ce disque n’a pas de lecteur avec une lettre : il ne peut pas être testé.' : ''}</p>
          ${S.error && S.errorDisk === d.id ? `<p class="err">${esc(S.error)}</p>` : ''}
          ${res && res.ok ? `<div class="dbars">
              ${bar('Lecture', run.results.seqRead, SEQ, exp.exact ? exp.read : null)}
              ${bar('Écriture', run.results.seqWrite, SEQ, exp.exact ? exp.write : null)}
              ${bar('Petits fichiers (lecture)', run.results.rndRead, RND, null)}
              ${!beginner ? bar('Petits fichiers (écriture)', run.results.rndWrite, RND, null) : ''}
            </div>
            <div class="dt-verdict ${res.verdict.severity}"><b>${esc(res.verdict.title)}</b><p>${esc(res.verdict.text)}</p>${res.comparison ? `<p>${esc(res.comparison)}</p>` : ''}${!beginner ? `<div class="expert-text">${esc(res.verdict.expert)}${run.results.rndReadIops ? ` 4K Q1 : ${F.num(run.results.rndReadIops)} IOPS, ${F.num(run.results.rndReadLat, 3)} ms.` : ''}</div>` : ''}<div class="muted small">Mesuré le ${F.date(run.startedAt)}${run.demo ? ' (démo)' : ''}</div></div>` : ''}
        </div>`;
      }).join('');
      return `<section class="card test-card" id="t-disk"><h2 class="perf-h2">Test de vitesse des disques</h2>
        <p>${beginner ? 'Nyx écrit puis relit un fichier de 1 Go sur le disque, en contournant la mémoire cache de Windows, pour mesurer sa vraie vitesse. Il la compare ensuite à ce que le fabricant annonce, et repère les branchements qui brident (port SATA II, USB 2.0, mauvais emplacement M.2). Le fichier est supprimé à la fin.' : 'DiskSpd, E/S non tamponnées (-Su), fichier de 1 Gio : SEQ1M Q8T1 écriture puis lecture, RND4K Q1T1 lecture et écriture, 5 s chacun après 1 s de chauffe. Fichier supprimé ensuite.'}</p>
        ${notice}
        <div class="disk-tests">${rows}</div>
        <p class="muted small">Durée : environ 30 secondes par disque. Les barres suivent une échelle logarithmique ; le petit trait vertical marque la vitesse annoncée par le fabricant.</p>
      </section>`;
    }

    function render() {
      const el = root();
      if (!el) return;
      const scroll = el.parentElement ? el.parentElement.scrollTop : 0;
      el.innerHTML = `<div class="page-head"><div><h1>Tests</h1><p>Mettez votre PC à l’épreuve pour vérifier qu’il tient la charge. Les résultats sont gardés et repris dans le diagnostic.</p></div></div>${stressCard()}${diskCard()}`;
      if (el.parentElement) el.parentElement.scrollTop = scroll;
    }

    document.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-t]');
      if (!t || !root() || !root().contains(t)) return;
      const a = t.dataset.t;
      if (a === 'stress-start') {
        const r = await ctx.api.testStressStart();
        if (r && r.ok === false) ctx.toast(r.error || 'Impossible de lancer le test.');
        else { S.kind = 'stress'; S.live = []; S.phase = 'baseline'; render(); }
      }
      if (a === 'stop') await ctx.api.testStop(S.phase === 'baseline');
      if (a === 'stress-view') { S.stressView = t.dataset.id; render(); }
      if (a === 'disk-start') {
        const id = t.dataset.disk;
        S.error = null;
        const r = await ctx.api.testDiskStart(id);
        if (r && r.needTool) { S.tool = Object.assign({}, S.tool, { available: false, platform: true }); render(); ctx.toast('Téléchargez d’abord DiskSpd.'); }
        else if (r && r.ok === false) { S.error = r.error; S.errorDisk = id; render(); }
      }
      if (a === 'disk-cancel') await ctx.api.testStop(true);
      if (a === 'tool-download') {
        S.download = 0;
        render();
        const r = await ctx.api.testToolDownload();
        if (!r.ok) { S.download = null; ctx.toast(`Téléchargement impossible : ${r.error}`); render(); }
      }
    });

    return {
      render() { if (!S.loaded) { load(); return; } render(); },
      onStatus,
      focus(kind, diskId) {
        setTimeout(() => {
          const el = document.getElementById(kind === 'disk' && diskId ? `td-${diskId}` : 't-stress');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 150);
      },
      running() { return S.kind; },
      results() { return S.results; },
      reset() { S.loaded = false; S.results = { stress: [], disks: [] }; S.live = []; S.kind = null; S.stressView = null; },
    };
  }

  window.NyxTestsUI = { create };
})();
