// Rapport HTML autonome, lisible par un technicien ou imprimable
(function () {
  'use strict';
  const F = window.NyxFormat;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SEV = { critical: 'Critique', warning: 'À surveiller', info: 'Information', ok: 'Normal', unknown: 'Inconnu' };
  const LVL = { critical: 'Critique', error: 'Erreur', warning: 'Avertissement', info: 'Information' };

  function build(state, logs, perf, repairs) {
    const a = state.analysis;
    const snap = state.snapshot;
    const meta = state.meta;
    const now = new Date();
    const comps = Object.values(a.components);
    const logsImportant = (logs || []).filter((l) => l.level !== 'info' || l.source === 'Nyx').slice(0, 120);
    const sys = [snap.system.manufacturer, snap.system.model].filter(Boolean).join(' ');
    const osName = [String(snap.os.distro || '').replace(/^Microsoft\s+/i, ''), snap.os.release, snap.os.build ? `(build ${snap.os.build})` : ''].filter(Boolean).join(' ');

    const css = `
      :root { --bg:#060a1c; --panel:#0c1330; --ink:#1f2b5c; --text:#e8edff; --muted:#8c97c2; --ok:#62e0b4; --warn:#ff9a3c; --crit:#ff4f64; --info:#7fa6ff; }
      * { box-sizing: border-box; }
      body { margin:0; background:var(--bg); color:var(--text); font: 14px/1.55 "Segoe UI", system-ui, sans-serif; }
      main { max-width: 980px; margin: 0 auto; padding: 40px 28px 60px; }
      h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.01em; }
      h2 { font-size: 17px; margin: 36px 0 12px; }
      h3 { font-size: 15px; margin: 0; }
      .muted { color: var(--muted); }
      .verdict { display:flex; gap:24px; align-items:center; background:var(--panel); border:1px solid var(--ink); border-radius:16px; padding:18px 22px; margin-top:22px; }
      .score { font-size: 44px; font-weight: 700; line-height:1; }
      .score small { font-size: 14px; color: var(--muted); font-weight: 400; }
      .pill { display:inline-block; font-size:12px; font-weight:600; padding:2px 10px; border-radius:999px; background:rgba(98,224,180,.12); color:var(--ok); }
      .pill.warning { background:rgba(255,154,60,.14); color:var(--warn); }
      .pill.critical { background:rgba(255,79,100,.14); color:var(--crit); }
      .pill.info { background:rgba(127,166,255,.13); color:var(--info); }
      .pill.error { background:rgba(255,120,120,.12); color:#ff8a8a; }
      .issue { background:var(--panel); border:1px solid var(--ink); border-left:4px solid var(--info); border-radius:12px; padding:14px 18px; margin-bottom:12px; page-break-inside: avoid; }
      .issue.warning { border-left-color: var(--warn); } .issue.critical { border-left-color: var(--crit); }
      .issue .head { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; }
      .issue p { margin: 8px 0 0; }
      .tech { font-family: Consolas, monospace; font-size: 12px; color:#b4bfe8; background:#0a1029; border-radius:8px; padding:8px 10px; margin-top:8px; }
      ol, ul { margin: 6px 0 0; padding-left: 20px; }
      table { width:100%; border-collapse: collapse; font-size: 13px; }
      th, td { text-align:left; padding: 7px 10px; border-bottom: 1px solid #18224c; vertical-align: top; }
      th { color: var(--muted); font-weight: 600; }
      .comp { background:var(--panel); border:1px solid var(--ink); border-radius:12px; padding:14px 18px; margin-bottom:12px; page-break-inside: avoid; }
      .comp .head { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
      .grid { display:grid; grid-template-columns: 220px 1fr; gap: 2px 14px; font-size: 13px; }
      .grid div:nth-child(odd) { color: var(--muted); }
      .msg { font-family: Consolas, monospace; font-size: 11.5px; color: #b4bfe8; }
      footer { margin-top: 40px; color: var(--muted); font-size: 12px; }
      @media print {
        body { background:#fff; color:#111; }
        .verdict, .issue, .comp { background:#fff; border-color:#ccd; }
        .tech, .msg { background:#f3f4f8; color:#223; }
        .muted, th, .grid div:nth-child(odd) { color:#556; }
      }`;

    const issuesHtml = a.issues.length ? a.issues.map((i) => `
      <div class="issue ${i.severity}">
        <div class="head"><div><h3>${esc(i.title)}</h3><div class="muted">${esc(i.componentName)}</div></div><span class="pill ${i.severity}">${SEV[i.severity]}</span></div>
        <p>${esc(i.beginner)}</p>
        ${i.expert ? `<div class="tech">${esc(i.expert)}</div>` : ''}
        ${i.facts && i.facts.length ? `<ul>${i.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
        ${i.actions && i.actions.length ? `<p><b>Que faire ?</b></p><ol>${i.actions.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
        ${i.expertActions && i.expertActions.length ? `<p><b>Pistes techniques</b></p><ul>${i.expertActions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      </div>`).join('') : '<p>Aucun problème détecté.</p>';

    const compsHtml = comps.map((c) => `
      <div class="comp">
        <div class="head"><div><h3>${esc(c.name)}</h3><div class="muted">${esc(c.model)}</div></div><span class="pill ${c.status === 'ok' ? '' : c.status}">${SEV[c.status]}</span></div>
        <div class="grid">${c.details.filter((d) => d[1] != null && d[1] !== '').map((d) => `<div>${esc(d[0])}</div><div>${esc(d[1])}</div>`).join('')}</div>
      </div>`).join('');

    const logsHtml = logsImportant.length ? `<table><thead><tr><th style="width:140px">Date</th><th style="width:110px">Niveau</th><th style="width:150px">Composant</th><th>Événement</th></tr></thead><tbody>
      ${logsImportant.map((l) => `<tr><td>${esc(F.date(l.time))}</td><td><span class="pill ${l.level}">${LVL[l.level] || l.level}</span></td><td>${esc(l.componentName || '')}</td><td><b>${esc(l.title)}</b><div class="muted">${esc(l.source)}, ${esc(l.provider)}${l.eventId != null ? `, ID ${l.eventId}` : ''}</div><div class="msg">${esc(String(l.message || '').slice(0, 500))}</div></td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">Aucune entrée notable.</p>';

    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Rapport Nyx, ${esc(meta.hostname)}</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main>
      <h1>Rapport de diagnostic</h1>
      <div class="muted">${esc(meta.hostname)}${sys ? `, ${esc(sys)}` : ''}${osName ? `, ${esc(osName)}` : ''}</div>
      <div class="muted">Généré le ${esc(now.toLocaleString('fr-FR'))} par Nyx${meta.demo ? ' (données de démonstration)' : ''}${meta.isAdmin ? '' : ', sans droits administrateur'}</div>
      <div class="verdict"><div class="score">${a.score}<small> / 100</small></div><div><h3>${esc(a.headline)}</h3><div class="muted">${esc(a.sub)}</div></div></div>
      ${perf && perf.ok ? `<h2>Goulot d\u2019étranglement</h2>
        <div class="issue ${perf.verdict.severity === 'warning' ? 'warning' : ''}"><div class="head"><div><h3>${esc(perf.verdict.title)}</h3><div class="muted">Mesure du ${esc(F.date(perf.startedAt))}${perf.app && perf.app.name ? `, ${esc(perf.app.name)}` : ''}, ${Math.round(perf.duration / 60)} min</div></div></div>
        <p>${esc(perf.verdict.text)}</p><div class="tech">${esc(perf.verdict.expert)}</div>
        <ul>${perf.segments.map((s) => `<li>${esc(s.name)} : limitant ${Math.round(s.share * 100)} % du temps${s.detail ? ` (${esc(s.detail)})` : ''}</li>`).join('')}</ul>
        <p><b>Recommandations</b></p><ol>${perf.recommendations.map((x) => `<li><b>${esc(x.title)}</b> : ${esc(x.text)}</li>`).join('')}</ol></div>` : ''}
      <h2>Problèmes détectés</h2>${issuesHtml}
      ${repairs && repairs.length && window.NyxRepairs ? `<h2>Réparations effectuées avec Nyx</h2>
        <table><thead><tr><th>Date</th><th>Réparation</th><th>Résultat</th><th>Détail technique</th></tr></thead><tbody>
        ${repairs.slice(0, 20).map((e) => { const d = window.NyxRepairs.describe(e); const c = window.NyxRepairs.byId[e.id] || { title: e.id }; const t = e.params && (e.params.letter || e.params.name); return `<tr><td>${esc(F.date(e.at))}</td><td>${esc(c.title)}${t ? ` (${esc(t)})` : ''}</td><td><span class="pill ${d.severity === 'ok' ? '' : d.severity}">${esc(d.title)}</span>${e.resolved && e.resolved.length ? `<div class="muted">Réglé : ${esc(e.resolved.join(', '))}</div>` : ''}</td><td class="muted">${esc(d.expert || '')}</td></tr>`; }).join('')}
        </tbody></table>` : ''}
      <h2>Composants</h2>${compsHtml}
      <h2>Journaux notables (14 derniers jours)</h2>${logsHtml}
      <footer>Les seuils utilisés : processeur attention 85 °C, critique 95 °C ; mémoire attention 85 %, critique 95 % ; disque système critique sous 5 % libres. Les arrêts brutaux sont tirés des événements Kernel-Power 41 et EventLog 6008.</footer>
    </main></body></html>`;
  }

  window.NyxReport = { build };
})();
