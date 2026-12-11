// Pipeline commun : snapshot -> analyse -> état pour l'interface + journal Nyx des changements.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./analyzer'), require('./format'));
  else root.NyxEngine = factory(root.NyxAnalyzer, root.NyxFormat);
})(typeof self !== 'undefined' ? self : this, function (A, F) {
  'use strict';

  const SEV_LOG = { critical: 'critical', warning: 'warning', info: 'info' };

  function createEngine() {
    let previous = null; // Map id -> { severity, title, component }
    const journal = [];
    let seq = 0;
    let logsVersion = 0;
    let lastEventSig = '';
    let lastLogs = [];

    function note(level, component, componentName, title, message, explain) {
      journal.unshift({
        id: `nyx-${++seq}`, time: new Date().toISOString(), level, component, componentName,
        source: 'Nyx', provider: 'Diagnostic Nyx', eventId: null, key: 'nyx', title, explain: explain || null, message,
      });
      if (journal.length > 300) journal.pop();
      logsVersion++;
    }

    function process(snap, opts) {
      const a = A.analyze(snap, opts);
      const current = new Map(a.issues.map((i) => [i.id, i]));
      if (!previous) {
        note('info', 'os', a.components.os ? a.components.os.name : 'Système', 'Analyse démarrée',
          `${a.headline}. ${a.issues.length ? `${F.plural(a.issues.length, 'élément relevé', 'éléments relevés')}.` : ''}`.trim());
        for (const it of a.issues) {
          if (it.severity !== 'info') note(SEV_LOG[it.severity], it.component, it.componentName, it.title, it.expert || it.beginner, it.beginner);
        }
      } else {
        for (const [id, it] of current) {
          const before = previous.get(id);
          if (!before) {
            if (it.severity !== 'info') note(SEV_LOG[it.severity], it.component, it.componentName, it.title, it.expert || it.beginner, it.beginner);
          } else if (before.severity !== it.severity) {
            const better = A.RANK[it.severity] < A.RANK[before.severity];
            note(SEV_LOG[it.severity], it.component, it.componentName, `${it.title} (${better ? 'en amélioration' : 'aggravation'})`, it.expert || it.beginner, it.beginner);
          }
        }
        for (const [id, before] of previous) {
          if (!current.has(id) && before.severity !== 'info') {
            note('info', before.component, before.componentName, 'Problème résolu', `« ${before.title} » n\u2019est plus détecté.`);
          }
        }
      }
      previous = new Map(a.issues.map((i) => [i.id, { severity: i.severity, title: i.title, component: i.component, componentName: i.componentName }]));

      const sig = `${(snap.events || []).length}:${snap.meta.deepAt}`;
      if (sig !== lastEventSig) { lastEventSig = sig; logsVersion++; }
      lastLogs = a.logs;

      const { logs, ...analysis } = a;
      const lite = Object.assign({}, snap);
      delete lite.events;
      return {
        meta: snap.meta,
        analysis,
        snapshot: lite,
        logsVersion,
        logCount: logs.length + journal.length,
      };
    }

    function logs() {
      return journal.concat(lastLogs).sort((x, y) => new Date(y.time) - new Date(x.time));
    }

    function reset() { previous = null; journal.length = 0; logsVersion++; }

    return { process, logs, reset, note };
  }

  return { createEngine };
});
