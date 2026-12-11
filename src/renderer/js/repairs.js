// Onglet « Réparer » : réparations en un clic, confirmation, suivi et bilan avant/après
(function () {
  'use strict';
  const F = window.NyxFormat;
  const R = window.NyxRepairs;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SEV = { ok: 'Réussi', info: 'À noter', warning: 'À surveiller', critical: 'Critique' };
  const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };

  function create(ctx) {
    const S = { info: null, running: null, shown: null, pending: null, prep: null, loaded: false, tick: null };
    const root = () => document.getElementById('repairs-page');
    const snap = () => { const st = ctx.getState(); return st ? st.snapshot : null; };
    const expert = () => ctx.getMode() === 'expert';

    async function load() {
      S.info = await ctx.api.repairInfo();
      S.running = S.info.running;
      S.loaded = true;
      render();
    }

    // Problèmes détectés que Nyx sait réparer
    function recommended() {
      const st = ctx.getState();
      return st ? st.analysis.issues.filter((it) => it.repair && R.byId[it.repair.id]) : [];
    }

    function chip(text, cls) { return `<span class="r-chip ${cls || ''}">${esc(text)}</span>`; }
    function metaChips(c) {
      return [
        chip(`Durée : ${c.duration}`),
        c.admin && !(S.info && S.info.admin) ? chip('Autorisation Windows', 'uac') : '',
        c.reboot === 'yes' ? chip('Redémarrage nécessaire', 'boot') : c.reboot === 'maybe' ? chip('Redémarrage parfois demandé') : '',
        c.restore ? chip('Point de restauration', 'safe') : '',
      ].join('');
    }

    function targetSelect(c, av) {
      if (c.target === 'volume' && av.ok) {
        return `<label class="r-target"><span>Lecteur</span><select data-r-target="${c.id}">${av.volumes.map((v) => `<option value="${esc(v.letter)}">${esc(v.letter)}${v.label ? ` « ${esc(v.label)} »` : ''} · ${esc(v.diskName)}</option>`).join('')}</select></label>`;
      }
      if (c.target === 'device' && av.ok) {
        return `<label class="r-target"><span>Périphérique</span><select data-r-target="${c.id}">${av.devices.map((d) => `<option value="${esc(d.deviceId)}">${esc(d.name)}</option>`).join('')}</select></label>`;
      }
      return '';
    }

    function card(c, recoIds) {
      const av = R.availability(c.id, snap());
      const reco = recoIds.has(c.id);
      const disabled = !av.ok || !!S.running || !(S.info && S.info.platform);
      return `<article class="r-card ${reco ? 'reco' : ''} ${!av.ok ? 'off' : ''}" id="rc-${c.id}">
        <div class="r-card-head"><h3>${esc(c.title)}</h3>${reco ? '<span class="r-reco">Conseillé</span>' : ''}</div>
        <p>${esc(expert() ? c.expert : c.what)}</p>
        ${targetSelect(c, av)}
        ${!av.ok ? `<p class="r-why">${esc(av.why)}${av.tool ? ` <button class="linkish" data-tool="${av.tool}">Ouvrir les paramètres</button>` : ''}</p>` : ''}
        <div class="r-meta">${metaChips(c)}</div>
        <div class="r-go"><button class="btn ${reco ? 'primary' : ''}" data-r="open" data-id="${c.id}" ${disabled ? 'disabled' : ''}>${esc(c.verb)}</button></div>
      </article>`;
    }

    function plannedSteps(run) {
      const c = R.byId[run.id];
      let keys = Object.keys(c.steps);
      if (run.id === 'cleanup') keys = R.CLEAN_ITEMS.map((x) => x.id).filter((k) => (run.params.items || []).includes(k));
      if (run.id === 'disk-fix') keys = [];
      if (run.opts && run.opts.restore && c.restore) keys = ['restore'].concat(keys);
      return keys;
    }

    function runPanel() {
      const run = S.running;
      if (!run) return '';
      const c = R.byId[run.id];
      const done = (run.steps || []).map((x) => x.key);
      const plan = plannedSteps(Object.assign({}, run, { opts: S.pending && S.pending.id === run.id ? S.pending.opts : run.opts }));
      const keys = [...new Set(plan.concat(done))];
      const cur = done[done.length - 1];
      const stepHtml = keys.map((k) => {
        const idx = done.indexOf(k);
        const state = run.phase === 'checking' || (idx >= 0 && k !== cur) ? 'done' : (k === cur ? 'now' : '');
        return `<li class="${state}">${esc(R.stepLabel(run.id, k))}</li>`;
      }).join('');
      const target = run.params && (run.params.letter || run.params.name);
      return `<section class="card r-run" id="r-run">
        <div class="r-run-head"><h2 class="perf-h2">${esc(R.titleFor(run.id, run.params))}${target ? ` : ${esc(target)}` : ''}</h2><span class="muted" id="r-elapsed">${mmss(Date.now() - run.startedAt)}</span></div>
        ${run.phase === 'uac' || run.phase === 'starting' ? `<div class="uac-note"><b>Windows vous demande l’autorisation.</b> Cliquez sur « Oui » dans la fenêtre qui vient de s’ouvrir. Si vous ne la voyez pas, elle clignote dans la barre des tâches.</div>` : ''}
        <ol class="r-steps">${stepHtml}${run.phase === 'checking' ? '<li class="now">Nouvelle analyse du PC pour vérifier le résultat</li>' : ''}</ol>
        ${c.id === 'system-files' && run.phase !== 'checking' ? '<p class="muted small">Ça prend souvent 15 à 40 minutes. Vous pouvez continuer à utiliser le PC, sans l’éteindre.</p>' : ''}
      </section>`;
    }

    function resultPanel(entry) {
      if (!entry) return '';
      const d = R.describe(entry);
      const sevCls = { ok: 'ok', info: 'info', warning: 'warning', critical: 'warning crit' }[d.severity] || '';
      const c = R.byId[entry.id] || { title: entry.id };
      const target = entry.params && (entry.params.letter || entry.params.name);
      const improvedTitles = (entry.improved || []).map((x) => x.title);
      const remaining = (entry.remaining || []).filter((t) => !improvedTitles.includes(t));
      const buttons = [];
      if (d.next) buttons.push(`<button class="btn primary" data-r="open" data-id="${d.next.id}" data-params='${esc(JSON.stringify(d.next.params || {}))}'>${esc(d.next.label)}</button>`);
      if (d.restart) buttons.push('<button class="btn primary" data-r="reboot">Redémarrer maintenant</button>');
      if (d.tool) buttons.push(`<button class="btn" data-tool="${d.tool}">${esc(ctx.toolLabel(d.tool))}</button>`);
      buttons.push('<button class="btn" data-r="dismiss">Fermer</button>');
      return `<section class="card r-result sev-${d.severity}" id="r-result">
        <div class="res-when">${esc(R.titleFor(entry.id, entry.params))}${target ? ` (${esc(target)})` : ''}, ${F.date(entry.at)}${entry.demo ? ' (démo)' : ''}</div>
        <h3 class="verdict-title ${sevCls}">${esc(d.title)}</h3>
        ${d.text ? `<p class="verdict-text">${esc(d.text)}</p>` : ''}
        ${entry.resolved && entry.resolved.length ? `<div class="r-after ok"><b>${entry.resolved.length > 1 ? 'Problèmes réglés' : 'Problème réglé'}</b><ul>${entry.resolved.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        ${entry.improved && entry.improved.length ? `<div class="r-after info"><b>Amélioré</b><ul>${entry.improved.map((x) => `<li>${esc(x.title)} : ${esc(SEV[x.from] || x.from).toLowerCase()} → ${esc(SEV[x.to] || x.to).toLowerCase()}</li>`).join('')}</ul></div>` : ''}
        ${remaining.length && !d.restart && d.severity !== 'info' ? `<div class="r-after warn"><b>Toujours détecté après la réparation</b><ul>${remaining.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        ${d.restore ? `<p class="muted small">${esc(d.restore)}</p>` : ''}
        ${expert() && d.expert ? `<div class="expert-text">${esc(d.expert)}</div>` : ''}
        <div class="row">${buttons.join('')}</div>
      </section>`;
    }

    function historyTable() {
      const h = (S.info && S.info.history) || [];
      if (!h.length) return '';
      return `<section class="card r-hist"><h2 class="perf-h2">Réparations effectuées</h2>
        <table class="grid"><thead><tr><th>Date</th><th>Réparation</th><th>Résultat</th><th class="num"></th></tr></thead><tbody>
        ${h.map((e, i) => { const c = R.byId[e.id] || { title: e.id }; const t = e.params && (e.params.letter || e.params.name); return `<tr><td>${F.date(e.at)}</td><td>${esc(c.title)}${t ? ` (${esc(t)})` : ''}</td><td><span class="dot ${e.summary ? e.summary.severity : ''}"></span>${esc(e.summary ? e.summary.title : '')}</td><td class="num"><button class="btn small" data-r="show" data-i="${i}">Voir</button></td></tr>`; }).join('')}
        </tbody></table></section>`;
    }

    function render() {
      const el = root();
      if (!el) return;
      if (!S.loaded) { load(); return; }
      const scroller = el.parentElement;
      const top = scroller ? scroller.scrollTop : 0;
      const reco = recommended();
      const recoIds = new Set(reco.map((it) => it.repair.id === 'disk-fix' ? 'disk-check' : it.repair.id));
      const platform = S.info && S.info.platform;
      el.innerHTML = `<div class="page-head"><div><h1>Réparer</h1><p>Les réparations qu’un technicien tenterait en premier. Nyx vous dit avant ce qui va se passer, puis refait l’analyse pour vérifier que le problème a disparu.</p></div></div>
        ${!platform ? '<div class="notice">Les réparations fonctionnent sous Windows. Ici, vous pouvez les essayer en mode démo.</div>' : ''}
        ${runPanel()}
        ${!S.running ? resultPanel(S.shown) : ''}
        <section class="card r-reco-list"><h2 class="perf-h2">Conseillé pour ce PC</h2>
          ${reco.length ? `<ul class="r-issues">${reco.map((it) => `<li><span class="dot ${it.severity}"></span><div><b>${esc(it.title)}</b><small>${esc(it.componentName || '')}</small></div><button class="btn small" data-r="issue" data-issue="${esc(it.id)}" ${S.running || !platform ? 'disabled' : ''}>${esc(R.verbFor(it.repair.id, it.repair.params, snap()))}</button></li>`).join('')}</ul>`
            : '<p class="muted">Aucun problème détecté que Nyx sait réparer tout seul. Les réparations ci-dessous restent disponibles si quelque chose vous gêne.</p>'}
        </section>
        ${R.GROUPS.map(([g, label]) => {
          const cards = R.CATALOG.filter((c) => c.group === g && !c.hidden);
          return `<h2 class="r-group">${esc(label)}</h2><div class="r-grid">${cards.map((c) => card(c, recoIds)).join('')}</div>`;
        }).join('')}
        ${historyTable()}`;
      if (scroller) scroller.scrollTop = top;
    }

    // ------------------------------------------------------------------------
    // Fenêtre de confirmation
    // ------------------------------------------------------------------------
    function targetText(id, params) {
      const t = R.targets(snap());
      if (params.letter) { const v = t.volumes.find((x) => x.letter === params.letter); return v ? `Lecteur ${v.letter}${v.label ? ` « ${v.label} »` : ''}, sur ${v.diskName}.` : `Lecteur ${params.letter}.`; }
      if (params.deviceId) { const d = t.devices.find((x) => x.deviceId === params.deviceId); return d ? `Périphérique : ${d.name}.` : ''; }
      return '';
    }

    function modalHtml() {
      const P = S.pending;
      const c = R.byId[P.id];
      const t = R.targets(snap());
      const sys = P.params.letter && /^C:$/i.test(P.params.letter);
      let what = c.what;
      if (P.id === 'disk-fix') what = sys ? 'Windows tourne sur ce lecteur : il ne peut pas le réparer pendant qu’il s’en sert. Nyx programme la réparation pour le prochain redémarrage ; elle se fera avant l’ouverture de Windows.' : 'Le lecteur sera déconnecté quelques secondes pendant la réparation : fermez les fichiers ouverts dessus avant de continuer.';
      const warn = c.warnings.slice();
      if (P.id === 'system-files' && t.pendingReboot) warn.unshift('Une mise à jour attend un redémarrage : la vérification risque de ne pas pouvoir se lancer. Redémarrez d’abord si vous le pouvez.');
      if (P.id === 'network-reset' && S.prep && S.prep.staticIp && S.prep.staticIp.length) warn.unshift(`Adresse IP réglée à la main sur ${S.prep.staticIp.map((x) => `${x.name} (${x.ip})`).join(', ')} : notez-la avant, elle sera effacée.`);
      if (P.id === 'device') { const d = t.devices.find((x) => x.deviceId === P.params.deviceId); if (d && /^display$/i.test(d.cls || '')) warn.unshift('L’écran va s’éteindre quelques secondes.'); }
      let cleanup = '';
      if (P.id === 'cleanup') {
        if (!S.prep) cleanup = '<div class="clean-list loading">Calcul de la place récupérable…</div>';
        else {
          const sizes = S.prep.sizes || {};
          const total = R.CLEAN_ITEMS.filter((x) => P.items.includes(x.id)).reduce((s, x) => s + (sizes[x.id] || 0), 0);
          cleanup = `<div class="clean-list">${R.CLEAN_ITEMS.map((x) => `<label class="clean-item"><input type="checkbox" data-clean="${x.id}" ${P.items.includes(x.id) ? 'checked' : ''}><span><b>${esc(x.label)}</b>${x.hint ? `<small>${esc(x.hint)}</small>` : ''}</span><em>${sizes[x.id] == null ? '—' : sizes[x.id] > 0 ? F.bytes(sizes[x.id]) : 'rien'}</em></label>`).join('')}
            <div class="clean-total"><span>Place récupérable</span><b>${F.bytes(total)}</b></div></div>
            <p class="muted small">Seuls les fichiers temporaires de plus de 24 heures sont supprimés, pour ne pas gêner un programme ouvert.</p>`;
        }
      }
      const restore = c.restore ? `<label class="r-check"><input type="checkbox" data-r-restore ${P.opts.restore ? 'checked' : ''}> Créer d’abord un point de restauration (recommandé)</label>` : '';
      const uac = c.admin && !(S.info && S.info.admin) ? '<p class="r-uac">Windows va vous demander l’autorisation : cliquez sur « Oui ».</p>' : '';
      const canGo = P.id !== 'cleanup' || (S.prep && P.items.length);
      const verb = P.id === 'disk-fix' ? (sys ? 'Programmer la réparation' : 'Réparer maintenant') : R.verbFor(P.id, P.params, snap());
      if (P.id === 'device' && Number(P.params.code) === 28) what = 'Windows n\u2019a pas trouvé de pilote pour ce périphérique. Nyx lui demande de rechercher à nouveau le matériel et les pilotes disponibles.';
      if (P.id === 'device' && Number(P.params.code) === 22) what = 'Ce périphérique a été désactivé dans Windows. Nyx le réactive.';
      return `<h2>${esc(P.id === 'disk-fix' ? `Réparer ${P.params.letter}` : R.titleFor(P.id, P.params, snap()))}</h2>
        ${targetText(P.id, P.params) ? `<p class="r-target-line">${esc(targetText(P.id, P.params))}</p>` : ''}
        <p>${esc(what)}</p>
        ${cleanup}
        ${warn.length ? `<ul class="r-warn">${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        ${restore}
        <p class="muted small">Durée : ${esc(c.duration)}.</p>
        ${uac}
        ${expert() ? `<div class="expert-text">${esc(c.expert)}</div>` : ''}
        <div class="actions"><button class="btn" data-action="close-modal">Annuler</button><button class="btn primary" data-r="go" ${canGo ? '' : 'disabled'}>${esc(verb)}</button></div>`;
    }

    async function open(id, params) {
      const c = R.byId[id];
      if (!c) return;
      if (S.running) { ctx.toast('Une réparation est déjà en cours.'); return; }
      if (!S.info) S.info = await ctx.api.repairInfo();
      if (!S.info.platform) { ctx.toast('Les réparations fonctionnent sous Windows. Essayez-les en mode démo.'); return; }
      const p = Object.assign({}, params || {});
      if (c.target === 'volume' && !p.letter) { const av = R.availability(id, snap()); p.letter = av.volumes ? av.volumes[0].letter : null; }
      if (c.target === 'device' && !p.deviceId) { const av = R.availability(id, snap()); p.deviceId = av.devices ? av.devices[0].deviceId : null; }
      if (c.target === 'device') { const d = R.targets(snap()).devices.find((x) => x.deviceId === p.deviceId); if (d) Object.assign(p, { name: d.name, code: d.code }); }
      S.pending = { id, params: p, opts: { restore: !!c.restore }, items: R.CLEAN_ITEMS.filter((x) => x.on).map((x) => x.id) };
      S.prep = null;
      ctx.openModal(modalHtml());
      if (id === 'cleanup' || id === 'network-reset') {
        const prep = await ctx.api.repairPrepare(id, p);
        if (!S.pending || S.pending.id !== id) return;
        S.prep = prep || {};
        if (id === 'cleanup' && !S.prep.sizes) S.prep.sizes = {};
        refreshModal();
      }
    }

    function refreshModal() {
      const m = document.getElementById('modal');
      if (!m || !S.pending || !document.getElementById('modal-scrim').classList.contains('open')) return;
      m.innerHTML = modalHtml();
    }

    async function go() {
      const P = S.pending;
      if (!P) return;
      const params = P.id === 'cleanup' ? { items: P.items } : P.params;
      ctx.closeModal();
      S.shown = null;
      const res = await ctx.api.repairRun(P.id, params, P.opts);
      if (res && res.ok === false) { ctx.toast(res.error || 'Réparation impossible.'); return; }
      ctx.goToTab();
      const el = root();
      if (el && el.parentElement) el.parentElement.scrollTop = 0;
    }

    function onStatus(st) {
      S.running = st.running || null;
      if (st.done) {
        S.shown = st.done.declined ? null : st.done;
        if (st.done.declined) ctx.toast('Réparation annulée : l’autorisation de Windows a été refusée.');
        S.pending = null;
        ctx.api.repairInfo().then((i) => { S.info = i; if (ctx.isActive()) render(); });
        ctx.onDone(st.done);
      }
      if (S.running && !S.tick) S.tick = setInterval(() => { const e = document.getElementById('r-elapsed'); if (e && S.running) e.textContent = mmss(Date.now() - S.running.startedAt); }, 1000);
      if (!S.running && S.tick) { clearInterval(S.tick); S.tick = null; }
      if (ctx.isActive()) render();
    }

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!S.pending) return;
      if (t.matches('[data-clean]')) {
        const k = t.dataset.clean;
        S.pending.items = t.checked ? [...new Set(S.pending.items.concat(k))] : S.pending.items.filter((x) => x !== k);
        refreshModal();
      }
      if (t.matches('[data-r-restore]')) S.pending.opts.restore = t.checked;
    });

    document.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-r]');
      if (!t) return;
      const a = t.dataset.r;
      if (a === 'open') {
        const id = t.dataset.id;
        let params = {};
        if (t.dataset.params) { try { params = JSON.parse(t.dataset.params); } catch (_) { params = {}; } }
        const sel = document.querySelector(`[data-r-target="${id}"]`);
        const c = R.byId[id];
        if (sel && !t.dataset.params) params = c.target === 'volume' ? { letter: sel.value } : { deviceId: sel.value };
        open(id, params);
      }
      if (a === 'issue') {
        const st = ctx.getState();
        const it = st && st.analysis.issues.find((x) => x.id === t.dataset.issue);
        if (it && it.repair) open(it.repair.id, it.repair.params);
      }
      if (a === 'go') go();
      if (a === 'dismiss') { S.shown = null; render(); }
      if (a === 'show') { const h = (S.info && S.info.history) || []; S.shown = h[Number(t.dataset.i)] || null; render(); const el = root(); if (el && el.parentElement) el.parentElement.scrollTop = 0; }
      if (a === 'reboot') {
        ctx.openModal(`<h2>Redémarrer le PC ?</h2><p>Enregistrez votre travail et fermez vos programmes : Windows redémarrera 15 secondes après votre accord.</p>
          <div class="actions"><button class="btn" data-action="close-modal">Plus tard</button><button class="btn primary" data-r="reboot-go">Redémarrer</button></div>`);
      }
      if (a === 'reboot-go') {
        ctx.closeModal();
        const r = await ctx.api.repairReboot();
        ctx.toast(r && r.ok ? 'Le PC va redémarrer dans 15 secondes.' : (r && r.demo ? 'En démo, le PC ne redémarre pas.' : 'Redémarrage impossible depuis Nyx : redémarrez depuis le menu Démarrer.'));
      }
    });

    return {
      render,
      open,
      onStatus,
      running: () => S.running,
      reset() { S.loaded = false; S.info = null; S.shown = null; S.running = null; },
    };
  }

  window.NyxRepairsUI = { create };
})();
