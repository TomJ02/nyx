// Mise en forme française des valeurs (partagé : processus principal et interface)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NyxFormat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NB = ' '; // espace fine insécable

  function num(n, digits = 0) {
    if (n == null || Number.isNaN(n)) return '—';
    return Number(n).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function bytes(n, digits) {
    if (n == null || Number.isNaN(n) || n < 0) return '—';
    const units = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    const d = digits != null ? digits : (v >= 100 || i === 0 ? 0 : 1);
    return `${num(v, d)}${NB}${units[i]}`;
  }
  function rate(n) {
    if (n == null || Number.isNaN(n)) return '—';
    return `${bytes(n)}/s`;
  }
  function pct(n, digits = 0) {
    if (n == null || Number.isNaN(n)) return '—';
    return `${num(n, digits)}${NB}%`;
  }
  function temp(n) {
    if (n == null || Number.isNaN(n)) return '—';
    return `${num(n, 0)}${NB}°C`;
  }
  function ghz(n) {
    if (!n) return '—';
    return `${num(n, 2)}${NB}GHz`;
  }
  function mbps(n) {
    if (n == null || n <= 0) return '—';
    if (n >= 1000) return `${num(n / 1000, n % 1000 ? 1 : 0)}${NB}Gb/s`;
    return `${num(n)}${NB}Mb/s`;
  }
  function duration(seconds) {
    if (seconds == null) return '—';
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d}${NB}j ${h}${NB}h`;
    if (h > 0) return `${h}${NB}h ${m}${NB}min`;
    return `${m}${NB}min`;
  }
  function hours(h) {
    if (h == null) return '—';
    if (h >= 24 * 365) return `${num(h)}${NB}h (≈${NB}${num(h / 8760, 1)}${NB}ans)`;
    return `${num(h)}${NB}h`;
  }
  function date(iso, withTime = true) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return withTime
      ? d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function ago(iso, now = Date.now()) {
    if (!iso) return '—';
    const t = typeof iso === 'number' ? iso : new Date(iso).getTime();
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 60) return 'à l’instant';
    if (s < 3600) return `il y a ${Math.round(s / 60)}${NB}min`;
    if (s < 86400) return `il y a ${Math.round(s / 3600)}${NB}h`;
    const d = Math.round(s / 86400);
    return `il y a ${d}${NB}jour${d > 1 ? 's' : ''}`;
  }
  function plural(n, one, many) { return `${n} ${n > 1 ? (many || one + 's') : one}`; }

  return { NB, num, bytes, rate, pct, temp, ghz, mbps, duration, hours, date, ago, plural };
});
