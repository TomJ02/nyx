// Onglet « Performances » : mesure en situation réelle et goulot d'étranglement
(function () {
  'use strict';
  const F = window.NyxFormat;
  const B = window.NyxBottleneck;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const human = (sec) => (sec >= 60 ? `${Math.round(sec / 60)} min` : `${Math.round(sec)} s`);

  const KIND = { free: 'Sans rien acheter', settings: 'Dans les réglages du jeu ou du logiciel', buy: 'Si vous voulez investir' };
  const IMPACT = { fort: 'Effet fort', moyen: 'Effet moyen', faible: 'Effet faible' };
  const BAND = { 'cpu-thread': 'cpu', cpu: 'cpu', cooling: 'cpu', power: 'cpu', gpu: 'gpu', vram: 'gpu', ram: 'ram', disk: 'disk' };

  function create(ctx) {
    const P = {
      status: { state: 'idle' }, live: [], history: [], session: null, result: null,
      duration: Number(ctx.store.get('perf.duration', 180)), delay: ctx.store.get('perf.delay', '1') === '1',
      loaded: false, lastRender: 0,
    };
    const root = () => document.getElementById('perf-page');

    // ------------------------------------------------------------------------
    // Données
    // ------------------------------------------------------------------------
    async function load() {
      const st = await ctx.api.perfState();
      P.history = (st && st.history) || [];
      if (st && st.state) P.status = Object.assign({}, P.status, { state: st.state, duration: st.duration });
      P.loaded = true;
      if (!P.session && P.history.length) await view(P.history[0].id, true);
      render();
    }
    async function view(id, silent) {
      const session = await ctx.api.perfSession(id);
      if (!session) return;
      P.session = session;
      compute();
      if (!silent) { render(); const el = root().querySelector('#perf-result'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    }
    function compute() {
      const st = ctx.getState();
      if (!P.session || !st) return;
      P.result = B.analyzeSession(P.session, st.snapshot, st.analysis, P.history);
    }

    function onStatus(s) {
      const before = P.status.state;
      P.status = s;
      if (s.state === 'running' && s.sample) {
        if (before !== 'running') P.live = [];
        P.live.push(s.sample);
        if (P.live.length > 180) P.live.shift();
      }
      if (s.done) {
        ctx.api.perfHistory().then(async (h) => {
          P.history = h || [];
          await view(s.done, true);
          render();
          ctx.onDone(P.result);
        });
      }
      if (s.cancelled && before === 'running' && s.reason === 'short') ctx.toast('Mesure trop courte pour conclure : il faut au moins 10 secondes.');
      if (ctx.isActive()) {
        // Pendant la mesure, on ne redessine qu'une fois par seconde
        const now = Date.now();
        if (s.state !== 'running' || now - P.lastRender > 900) { P.lastRender = now; render(); }
      }
    }

    // ------------------------------------------------------------------------
    // Visuels
    // ------------------------------------------------------------------------
    function pipeSvg(segments, opts) {
      const W = 960, cy = 78, segW = 172, gap = 44, x0 = 18;
      const maxShare = Math.max(0, ...segments.map((s) => s.share || 0));
      const accent = opts.severity === 'warning' ? 'warn' : 'glow';
      let tubes = '';
      let joins = '';
      let labels = '';
      const geo = segments.map((s, i) => {
        const share = clamp(s.share || 0, 0, 1);
        const h = 26 + 66 * (1 - share);
        return { x: x0 + i * (segW + gap), h, share, s, main: share === maxShare && share >= 0.3 };
      });
      geo.forEach((g, i) => {
        if (i > 0) {
          const p = geo[i - 1];
          joins += `<path class="pipe-join" d="M${p.x + segW} ${cy - p.h / 2} L${g.x} ${cy - g.h / 2} L${g.x} ${cy + g.h / 2} L${p.x + segW} ${cy + p.h / 2} Z"/>`;
        }
        tubes += `<rect class="pipe-tube ${g.main ? `main ${accent}` : ''}" x="${g.x}" y="${cy - g.h / 2}" width="${segW}" height="${g.h}" rx="${Math.min(14, g.h / 2)}"/>`;
        const shareTxt = g.share >= 0.05 ? `Limite ${F.pct(g.share * 100)} du temps` : 'Pas limitant';
        labels += `<text class="pipe-name ${g.main ? `main ${accent}` : ''}" x="${g.x + segW / 2}" y="${cy + 66}" text-anchor="middle">${esc(g.s.name)}</text>`;
        labels += `<text class="pipe-share" x="${g.x + segW / 2}" y="${cy + 86}" text-anchor="middle">${esc(shareTxt)}</text>`;
        if (g.s.use != null) labels += `<text class="pipe-use" x="${g.x + segW / 2}" y="${cy + 5}" text-anchor="middle">${esc(F.pct(g.s.use))}</text>`;
      });
      const last = geo[geo.length - 1];
      const endX = last.x + segW + 26;
      const flow = `<path class="pipe-flow" d="M${x0 + 6} ${cy} H${endX}"/>`;
      const end = `<g class="pipe-end"><path d="M${last.x + segW + 4} ${cy} H${endX}" /><circle cx="${endX + 18}" cy="${cy}" r="16"/><text x="${endX + 18}" y="${cy + 66}" text-anchor="middle" class="pipe-name">${esc(opts.endLabel || 'Résultat')}</text></g>`;
      return `<svg class="pipe" viewBox="0 0 ${W} 180" role="img" aria-label="Entonnoir des composants">${joins}${flow}${tubes}${end}${labels}</svg>`;
    }

    function timelineSvg(samples, labels) {
      if (!samples || samples.length < 3) return '';
      const W = 960, H = 210, L = 40, R = 950, T = 10, Bt = 176;
      const n = samples.length;
      const buckets = Math.min(n, 480);
      const per = n / buckets;
      const pts = { gpu: [], hot: [], cpu: [], ram: [] };
      let bands = '';
      let run = null; // bande en cours : on fusionne les secondes consécutives de même nature
      const flush = (endX) => { if (run) bands += `<rect class="band ${run.band}" x="${run.x.toFixed(1)}" y="${T}" width="${Math.max(1, endX - run.x).toFixed(1)}" height="${Bt - T}"/>`; run = null; };
      const xOf = (i) => L + (i / (buckets - 1 || 1)) * (R - L);
      const yOf = (v) => Bt - (clamp(v, 0, 100) / 100) * (Bt - T);
      const bw = (R - L) / buckets + 0.6;
      for (let b = 0; b < buckets; b++) {
        const from = Math.floor(b * per);
        const to = Math.max(from + 1, Math.floor((b + 1) * per));
        const chunk = samples.slice(from, to);
        const avg = (k) => { const v = chunk.map((s) => s[k]).filter((x) => x != null); return v.length ? v.reduce((a, c) => a + c, 0) / v.length : null; };
        for (const k of Object.keys(pts)) { const v = avg(k); if (v != null) pts[k].push(`${xOf(b).toFixed(1)},${yOf(v).toFixed(1)}`); }
        const lab = labels ? labels[from] : null;
        const band = BAND[lab];
        const left = Math.max(L, xOf(b) - bw / 2);
        if (!run || run.band !== band) { flush(left); if (band) run = { band, x: left }; }
      }
      flush(R);
      const grid = [0, 25, 50, 75, 100].map((v) => `<line class="grid" x1="${L}" x2="${R}" y1="${yOf(v)}" y2="${yOf(v)}"/><text class="axis" x="${L - 8}" y="${yOf(v) + 4}" text-anchor="end">${v}</text>`).join('');
      const dur = (samples[n - 1].t - samples[0].t) / 1000;
      const xl = [0, 0.5, 1].map((f) => `<text class="axis" x="${L + f * (R - L)}" y="${H - 12}" text-anchor="${f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}">${mmss(dur * f)}</text>`).join('');
      const line = (k, cls) => (pts[k].length > 1 ? `<polyline class="tl ${cls}" points="${pts[k].join(' ')}"/>` : '');
      return `<svg class="timeline" viewBox="0 0 ${W} ${H}" role="img" aria-label="Utilisation dans le temps">${bands}${grid}${line('cpu', 'cpu')}${line('ram', 'ram')}${line('hot', 'hot')}${line('gpu', 'gpu')}${xl}</svg>
        <div class="tl-legend">
          <span><i class="sw gpu"></i>Carte graphique</span><span><i class="sw hot"></i>Cœur le plus chargé</span><span><i class="sw cpu"></i>Processeur total</span><span><i class="sw ram"></i>Mémoire vive</span>
          <span class="sep"></span>
          <span><i class="bd cpu"></i>Le processeur limite</span><span><i class="bd gpu"></i>La carte graphique limite</span><span><i class="bd ram"></i>La mémoire limite</span><span><i class="bd disk"></i>Le disque limite</span>
        </div>`;
    }

    // Cœurs classés du plus au moins chargé, en moyenne : montre un thread principal saturé
    function coreRanks(samples) {
      const withCores = samples.filter((s) => s.cores && s.cores.length && s.cpu >= 20);
      if (withCores.length < 5) return '';
      const n = withCores[0].cores.length;
      const sums = new Array(n).fill(0);
      for (const s of withCores) [...s.cores].sort((a, b) => b - a).forEach((v, i) => { if (i < n) sums[i] += v; });
      const avg = sums.map((v) => v / withCores.length);
      return `<div class="ranks">${avg.map((v, i) => `<div class="rank ${v >= 85 ? 'hot' : ''}" title="${i === 0 ? 'Cœur le plus chargé' : `${i + 1}e cœur le plus chargé`} : ${Math.round(v)} %"><i style="height:${clamp(v, 2, 100)}%"></i></div>`).join('')}</div>
        <div class="ranks-legend"><span>cœur le plus chargé</span><span>le moins chargé</span></div>`;
    }

    function meter(label, v, warnAt, sub) {
      const cls = v == null ? '' : v >= warnAt ? 'hot' : '';
      return `<div class="meter"><div class="m-top"><span>${esc(label)}</span><b>${v == null ? '—' : F.pct(v)}</b></div><div class="m-bar"><i class="${cls}" style="width:${clamp(v || 0, 0, 100)}%"></i></div>${sub ? `<div class="m-sub">${esc(sub)}</div>` : ''}</div>`;
    }

    // ------------------------------------------------------------------------
    // Sections
    // ------------------------------------------------------------------------
    function measureCard() {
      const s = P.status;
      const demo = ctx.getState() && ctx.getState().meta.demo;
      if (s.state === 'countdown') {
        return `<section class="card perf-measure countdown">
          <div class="cd-num">${s.countdown}</div>
          <div><h2 class="perf-h2">Retournez dans votre jeu ou votre logiciel</h2><p class="muted">La mesure démarre dans ${s.countdown} seconde${s.countdown > 1 ? 's' : ''}. Utilisez-le normalement : Nyx enregistre en arrière-plan.</p>
          <button class="btn" data-perf="cancel">Annuler</button></div>
        </section>`;
      }
      if (s.state === 'running') {
        const last = P.live[P.live.length - 1] || {};
        const live = s.live || { shares: {}, current: 'idle' };
        const segs = B.SEGMENTS.map((g) => ({ id: g.id, name: g.name, share: live.shares[g.id] || 0, use: g.id === 'cpu' ? last.hot : g.id === 'gpu' ? last.gpu : g.id === 'ram' ? last.ram : (last.disk ? last.disk.busy : null) }));
        const app = (last.apps || []).find((a) => a.gpu >= 5);
        const now = live.current === 'idle' ? 'Peu d’activité pour l’instant : lancez votre jeu ou votre logiciel.' : `En ce moment : ${(B.LABELS[live.current] || { name: '' }).name.toLowerCase()}${B.LABELS[live.current] && B.LABELS[live.current].limiting ? ' limite les performances' : ''}.`;
        const pct = clamp((s.elapsed / s.duration) * 100, 0, 100);
        return `<section class="card perf-measure running">
          <div class="run-head">
            <div><h2 class="perf-h2"><span class="rec-dot"></span>Mesure en cours${s.demo ? ' (démo accélérée)' : ''}</h2><p class="muted">${esc(now)}${app ? ` Application détectée : ${esc(app.name.replace(/\.exe$/i, ''))}.` : ''}</p></div>
            <div class="run-actions"><button class="btn primary" data-perf="stop">Arrêter et analyser</button><button class="btn" data-perf="cancel">Annuler</button></div>
          </div>
          <div class="progress"><i style="width:${pct.toFixed(1)}%"></i></div>
          <div class="progress-txt"><span>${mmss(s.elapsed)}</span><span>${mmss(s.duration)}</span></div>
          ${pipeSvg(segs, { endLabel: app ? 'Votre jeu' : 'Résultat', severity: 'warning' })}
          <div class="meters">
            ${meter('Carte graphique', last.gpu, 92)}
            ${meter('Cœur le plus chargé', last.hot, 85)}
            ${meter('Processeur total', last.cpu, 88)}
            ${meter('Mémoire vive', last.ram, 90)}
            ${last.vram != null ? meter('Mémoire vidéo', last.vram, 95) : ''}
            ${last.disk ? meter(`Disque ${last.disk.letters || ''}`.trim(), last.disk.busy, 90) : ''}
          </div>
          <p class="hint-line">Vous pouvez rester dans votre jeu : <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>M</kbd> arrête la mesure à tout moment, et une notification vous prévient à la fin.</p>
        </section>`;
      }
      const durations = [[60, '1 min'], [180, '3 min'], [300, '5 min'], [600, '10 min']];
      return `<section class="card perf-measure idle">
        <div class="steps">
          <h2 class="perf-h2">Mesurer pendant que vous jouez ou travaillez</h2>
          <ol>
            <li>Ouvrez le jeu ou le logiciel qui vous semble lent.</li>
            <li>Choisissez une durée puis cliquez sur « Démarrer la mesure ».</li>
            <li>Retournez dans votre jeu dans les 10 secondes et utilisez-le normalement.</li>
          </ol>
          <p class="hint-line">Astuce : <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>M</kbd> démarre ou arrête une mesure directement depuis le jeu.</p>
        </div>
        <div class="start">
          <div class="segmented" role="group" aria-label="Durée de la mesure">${durations.map(([v, l]) => `<button data-perf="duration" data-value="${v}" aria-pressed="${P.duration === v}">${l}</button>`).join('')}</div>
          <label class="check"><input type="checkbox" data-perf="delay" ${P.delay ? 'checked' : ''}> Attendre 10 secondes avant de commencer</label>
          <button class="btn primary big" data-perf="start">Démarrer la mesure</button>
          ${demo ? '<button class="link-btn" data-perf="example">Voir tout de suite un exemple de résultat</button>' : ''}
        </div>
      </section>`;
    }

    function resultCard() {
      const r = P.result;
      if (!P.session) return '';
      const expert = ctx.getMode() === 'expert';
      const when = `${F.date(P.session.startedAt)}${r && r.duration ? `, ${human(r.duration)}` : ''}${r && r.app && r.app.name ? `, ${esc(r.app.name)}` : ''}${P.session.demo ? ' (démo)' : ''}`;
      if (!r || !r.ok) {
        return `<section class="card perf-result" id="perf-result"><div class="res-when">${when}</div>
          <h2 class="perf-h2">Pas assez d’activité pour conclure</h2>
          <p class="muted">${r && r.reason === 'short' ? 'La mesure a été trop courte.' : 'Pendant la mesure, le PC était presque au repos. Lancez un jeu ou un logiciel exigeant avant de démarrer, et utilisez-le pendant toute la durée.'}</p></section>`;
      }
      const v = r.verdict;
      const endLabel = r.app.kind === 'game' ? 'Vos images' : 'Votre tâche';
      const groups = ['free', 'settings', 'buy'].map((k) => {
        const list = r.recommendations.filter((x) => x.kind === k);
        if (!list.length) return '';
        return `<div class="rec-group"><h3>${KIND[k]}</h3>${list.map((x) => `<div class="rec">
          <div class="rec-head"><b>${esc(x.title)}</b><span class="pill ${x.impact === 'fort' ? 'warning' : x.impact === 'moyen' ? 'info' : 'neutral'}">${IMPACT[x.impact]}</span></div>
          <p>${esc(x.text)}</p>${x.tool ? `<button class="btn" data-tool="${x.tool}">${esc(ctx.toolLabel(x.tool))}</button>` : ''}</div>`).join('')}</div>`;
      }).join('');
      const cmp = r.compare ? `<div class="compare"><h3>Par rapport à la mesure du ${F.date(r.compare.at)}</h3><table class="grid"><thead><tr><th></th><th class="num">Avant</th><th class="num">Maintenant</th><th class="num">Écart</th></tr></thead><tbody>
        ${r.compare.rows.map(([label, a, b]) => { const d = Math.round(b - a); return `<tr><td>${esc(label)}</td><td class="num">${F.pct(a)}</td><td class="num">${F.pct(b)}</td><td class="num ${d === 0 ? 'muted' : ''}">${d > 0 ? '+' : ''}${d} pts</td></tr>`; }).join('')}
        </tbody></table>${r.compare.verdictBefore && r.compare.verdictBefore !== v.title ? `<p class="muted">Avant : « ${esc(r.compare.verdictBefore)} ».</p>` : ''}</div>` : '';
      const st = r.stats;
      const row = (label, s, fmt = F.pct) => (s ? `<tr><td>${label}</td><td class="num">${fmt(s.avg)}</td><td class="num">${fmt(s.p95)}</td><td class="num">${fmt(s.max)}</td></tr>` : '');
      const stats = `<table class="grid"><thead><tr><th>Mesure (secondes actives)</th><th class="num">Moyenne</th><th class="num">95e centile</th><th class="num">Maximum</th></tr></thead><tbody>
        ${row('Carte graphique', st.gpu)}${row('Graphique intégré', st.igpu)}${row('Mémoire vidéo', st.vram)}${row('Cœur le plus chargé', st.hot)}${row('Processeur total', st.cpu)}
        ${row('Fréquence effective (% de la base)', st.perf)}${row('Température processeur', st.temp, F.temp)}${row('Température carte graphique', st.gpuTemp, F.temp)}
        ${row('Puissance carte graphique (% de la limite)', st.gpuPow)}${row('Mémoire vive', st.ram)}${row('Pages lues depuis le disque (/s)', st.faults, (x) => F.num(x))}${row('Disque le plus occupé', st.disk)}${row('Latence disque (ms)', st.diskLat, (x) => F.num(x, 1))}
        </tbody></table>
        <p class="muted small">${r.activeCount} secondes actives sur ${r.sampleCount}. Parts : ${Object.entries(r.shares).sort((a, b) => b[1] - a[1]).map(([l, x]) => `${esc((B.LABELS[l] || { name: l }).name)} ${F.pct(x * 100)}`).join(', ')}.${P.session.diagnostics && P.session.diagnostics.counters ? ` Sources : compteurs Windows ${esc(P.session.diagnostics.counters || 'n/d')}, NVIDIA ${esc(P.session.diagnostics.nvidia || 'n/d')}.` : ''}</p>`;
      return `<section class="card perf-result" id="perf-result">
        <div class="res-when">Mesure du ${when}</div>
        <h2 class="verdict-title ${v.severity}">${esc(v.title)}</h2>
        <p class="verdict-text">${esc(v.text)}</p>
        ${expert ? `<div class="expert-text">${esc(v.expert)}</div>` : ''}
        ${pipeSvg(r.segments, { endLabel, severity: v.severity })}
        <div class="numbers">${r.numbers.map((x) => `<div class="num-tile"><b>${esc(x.value)}</b><span>${esc(x.label)}</span><small>${esc(x.hint)}</small></div>`).join('')}</div>
        ${cmp}
        <div class="rec-wrap"><h3 class="perf-h3">Que faire ?</h3>${groups}</div>
        <details class="perf-more" ${expert ? 'open' : ''}><summary>Voir l’évolution pendant la mesure${expert ? ' et les chiffres détaillés' : ''}</summary>
          ${timelineSvg(P.session.samples, r.labels)}
          <h3 class="perf-h3">Répartition sur les cœurs du processeur</h3>
          <p class="muted small">Chaque barre est un cœur, du plus chargé au moins chargé. Un seul cœur très haut et les autres bas : le jeu est freiné par son cœur principal.</p>
          ${coreRanks(P.session.samples)}
          ${expert ? stats : ''}
        </details>
      </section>`;
    }

    function configCard() {
      const st = ctx.getState();
      if (!st) return '';
      const list = B.analyzeConfig(st.snapshot, st.analysis);
      return `<section class="card perf-config"><h2 class="perf-h2">Bilan de votre configuration</h2>
        <p class="muted">Ce que Nyx peut dire sans mesure, d’après le matériel et les réglages de ce PC.</p>
        ${list.length ? `<div class="cfg-list">${list.map((c) => `<div class="cfg ${c.impact}"><div class="rec-head"><b>${esc(c.title)}</b><span class="pill ${c.impact === 'fort' ? 'warning' : c.impact === 'moyen' ? 'info' : 'neutral'}">${IMPACT[c.impact]}</span></div><p>${esc(c.text)}</p>${ctx.getMode() === 'expert' && c.expert ? `<div class="expert-text">${esc(c.expert)}</div>` : ''}${c.tool ? `<button class="btn" data-tool="${c.tool}">${esc(ctx.toolLabel(c.tool))}</button>` : ''}</div>`).join('')}</div>`
          : '<p class="empty-state">Rien ne bride votre configuration : mémoire, disque système et alimentation sont bien réglés.</p>'}
      </section>`;
    }

    function historyCard() {
      if (!P.history.length) return '';
      return `<section class="card perf-history"><h2 class="perf-h2">Mesures précédentes</h2>
        <table class="grid"><thead><tr><th>Date</th><th>Durée</th><th>Application</th><th>Résultat</th><th class="num">Carte graphique</th><th class="num">Cœur max</th><th></th></tr></thead><tbody>
        ${P.history.map((h) => `<tr class="${P.session && P.session.id === h.id ? 'current' : ''}"><td>${F.date(h.startedAt)}${h.demo ? ' <span class="pill neutral">démo</span>' : ''}</td><td>${h.duration ? human(h.duration) : '—'}</td><td>${esc(h.app || '—')}</td><td>${esc(h.title || '—')}</td><td class="num">${h.gpuAvg != null ? F.pct(h.gpuAvg) : '—'}</td><td class="num">${h.hotAvg != null ? F.pct(h.hotAvg) : '—'}</td>
          <td class="num"><button class="btn small" data-perf="view" data-id="${esc(h.id)}">Voir</button> <button class="btn small ghost" data-perf="delete" data-id="${esc(h.id)}" aria-label="Supprimer cette mesure">Supprimer</button></td></tr>`).join('')}
        </tbody></table></section>`;
    }

    function render() {
      const el = root();
      if (!el) return;
      const scroll = el.parentElement ? el.parentElement.scrollTop : 0;
      const openMore = el.querySelector('details.perf-more') ? el.querySelector('details.perf-more').open : null;
      const beginner = ctx.getMode() !== 'expert';
      el.innerHTML = `<div class="page-head"><div><h1>Goulot d’étranglement</h1>
        <p>${beginner ? 'Le composant qui freine tous les autres, comme le col étroit d’un entonnoir : tant qu’il est saturé, améliorer le reste ne sert à rien. Nyx le trouve en mesurant votre PC pendant que vous l’utilisez, plutôt qu’avec un calcul théorique.' : 'Classement seconde par seconde du facteur limitant (GPU, thread principal, tous les cœurs, throttling, VRAM, RAM, disque) à partir des compteurs de performances Windows et de nvidia-smi.'}</p></div></div>
        ${measureCard()}${resultCard()}${configCard()}${historyCard()}`;
      const more = el.querySelector('details.perf-more');
      if (more && openMore != null) more.open = openMore;
      if (el.parentElement) el.parentElement.scrollTop = scroll;
    }

    // ------------------------------------------------------------------------
    // Actions
    // ------------------------------------------------------------------------
    document.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-perf]');
      if (!t || !root() || !root().contains(t)) return;
      const a = t.dataset.perf;
      if (a === 'duration') { P.duration = Number(t.dataset.value); ctx.store.set('perf.duration', String(P.duration)); render(); }
      if (a === 'start') {
        const res = await ctx.api.perfStart({ duration: P.duration, delay: P.delay ? 10 : 0 });
        if (res && res.ok === false) ctx.toast(res.state === 'test' ? 'Un test est en cours dans l\u2019onglet Tests : attendez qu\u2019il se termine.' : 'Une mesure est déjà en cours.');
      }
      if (a === 'stop') await ctx.api.perfStop(false);
      if (a === 'cancel') { await ctx.api.perfStop(true); ctx.toast('Mesure annulée'); }
      if (a === 'view') await view(t.dataset.id);
      if (a === 'delete') {
        P.history = (await ctx.api.perfDelete(t.dataset.id)) || [];
        if (P.session && P.session.id === t.dataset.id) { P.session = null; P.result = null; if (P.history[0]) await view(P.history[0].id, true); }
        render();
      }
      if (a === 'example') {
        const sc = ctx.getState().meta.demo || 'desktop';
        P.session = Object.assign(window.NyxDemoPerf.fullSession(sc, 180), { diagnostics: { demo: sc } });
        compute();
        render();
      }
    });
    document.addEventListener('change', (e) => {
      if (e.target.matches && e.target.matches('[data-perf="delay"]')) { P.delay = e.target.checked; ctx.store.set('perf.delay', P.delay ? '1' : '0'); }
    });

    return {
      render() { if (!P.loaded) { load(); return; } compute(); render(); },
      onStatus,
      latest() { return P.result; },
      history() { return P.history; },
      status() { return P.status; },
      reset() { P.session = null; P.result = null; P.history = []; P.live = []; P.loaded = false; },
      loadIfNeeded() { if (!P.loaded) load(); },
    };
  }

  window.NyxPerfUI = { create };
})();
