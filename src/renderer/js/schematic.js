// Schéma interactif du PC (SVG). Construit le plan selon le matériel détecté,
// puis met à jour valeurs et états à chaque mesure.
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const F = window.NyxFormat;

  function ring(x, y, w, h, r) {
    const o = 7;
    return `<rect class="halo" x="${x - o}" y="${y - o}" width="${w + 2 * o}" height="${h + 2 * o}" rx="${r + o}"/>`;
  }
  function outline(x, y, w, h, r) {
    const o = 7;
    return `<rect class="ring" x="${x - o}" y="${y - o}" width="${w + 2 * o}" height="${h + 2 * o}" rx="${r + o}"/>`;
  }
  function badge(id, x, y) {
    return `<g class="badge" transform="translate(${x} ${y})"><circle r="11"/><text data-badge="${id}" text-anchor="middle" dy="4.2">!</text></g>`;
  }
  function nodeOpen(id, label) {
    return `<g class="node" data-id="${id}" tabindex="0" role="button" aria-label="${esc(label)}">`;
  }

  function fan(cx, cy, r, cls, extra = '') {
    const blades = [0, 72, 144, 216, 288].map((a) =>
      `<path class="fan-blade" transform="rotate(${a} ${cx} ${cy})" d="M${cx} ${cy - 3} C ${cx + r * 0.25} ${cy - r * 0.95}, ${cx + r * 0.75} ${cy - r * 0.7}, ${cx + r * 0.62} ${cy - r * 0.18} Z"/>`).join('');
    return `<circle class="fan-ring" cx="${cx}" cy="${cy}" r="${r}"/><g class="rotor ${cls}" ${extra}>${blades}</g><circle class="fan-hub" cx="${cx}" cy="${cy}" r="${Math.max(5, r * 0.2)}"/>`;
  }

  function chipPins(x, y, w, h, step = 12, len = 6) {
    let s = '';
    for (let px = x + step; px < x + w - 4; px += step) {
      s += `<line class="pin" x1="${px}" y1="${y}" x2="${px}" y2="${y - len}"/><line class="pin" x1="${px}" y1="${y + h}" x2="${px}" y2="${y + h + len}"/>`;
    }
    for (let py = y + step; py < y + h - 4; py += step) {
      s += `<line class="pin" x1="${x}" y1="${py}" x2="${x - len}" y2="${py}"/><line class="pin" x1="${x + w}" y1="${py}" x2="${x + w + len}" y2="${py}"/>`;
    }
    return s;
  }

  function icon(kind, x, y) {
    switch (kind) {
      case 'wifi':
        return `<g transform="translate(${x} ${y})" fill="none" stroke="#8fa8f0" stroke-width="2" stroke-linecap="round"><path d="M2 10 a16 16 0 0 1 24 0"/><path d="M6.5 15 a10 10 0 0 1 15 0"/><path d="M11 20 a4 4 0 0 1 6 0"/><circle cx="14" cy="24" r="1.6" fill="#8fa8f0"/></g>`;
      case 'ethernet':
        return `<g transform="translate(${x} ${y})" fill="none" stroke="#8fa8f0" stroke-width="1.8"><rect x="2" y="4" width="24" height="20" rx="3"/><path d="M8 24 v-5 h12 v5"/><path d="M10 9 v4 M14 9 v4 M18 9 v4" stroke-linecap="round"/></g>`;
      case 'chip':
        return `<g transform="translate(${x} ${y})"><rect x="5" y="5" width="20" height="20" rx="3" fill="#18245a" stroke="#4a5fb0"/>${[9, 15, 21].map((p) => `<path d="M${p} 1 v4 M${p} 25 v4 M1 ${p} h4 M25 ${p} h4" stroke="#4a5fb0" stroke-width="1.6"/>`).join('')}<rect x="10" y="10" width="10" height="10" rx="2" fill="#2f4290"/></g>`;
      case 'usb':
        return `<g transform="translate(${x} ${y})" fill="none" stroke="#8fa8f0" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2 v24"/><path d="M10 6 l4 -4 l4 4"/><path d="M14 18 l-7 -5 v-4"/><path d="M14 14 l7 -4 v-3"/><rect x="18.5" y="4" width="5" height="4" fill="#8fa8f0" stroke="none"/><circle cx="7" cy="8" r="2.2" fill="#8fa8f0" stroke="none"/><circle cx="14" cy="26" r="2.6" fill="#8fa8f0" stroke="none"/></g>`;
      case 'os':
        return `<g transform="translate(${x} ${y})" fill="#6f8be0"><rect x="2" y="2" width="11" height="11" rx="1.5"/><rect x="15" y="2" width="11" height="11" rx="1.5"/><rect x="2" y="15" width="11" height="11" rx="1.5"/><rect x="15" y="15" width="11" height="11" rx="1.5"/></g>`;
      case 'hdd':
        return `<g transform="translate(${x} ${y})"><rect x="0" y="0" width="30" height="36" rx="4" fill="#121c45" stroke="#3b4f9e"/><circle cx="15" cy="15" r="10" fill="#1b2a66" stroke="#5068bf"/><circle cx="15" cy="15" r="2.5" fill="#8fa8f0"/><path d="M24 30 L17 17" stroke="#8fa8f0" stroke-width="1.6" stroke-linecap="round"/></g>`;
      case 'ssd':
        return `<g transform="translate(${x} ${y})"><rect x="0" y="2" width="30" height="32" rx="4" fill="#121c45" stroke="#3b4f9e"/><rect x="5" y="8" width="9" height="9" rx="1.5" fill="#2f4290"/><rect x="16" y="8" width="9" height="9" rx="1.5" fill="#2f4290"/><rect x="5" y="20" width="20" height="8" rx="1.5" fill="#1f2f72"/></g>`;
      case 'nvme':
        return `<g transform="translate(${x} ${y + 10})"><rect x="0" y="0" width="34" height="14" rx="2" fill="#16224f" stroke="#3b4f9e"/><rect x="4" y="3" width="7" height="8" rx="1" fill="#2f4290"/><rect x="13" y="3" width="7" height="8" rx="1" fill="#2f4290"/><rect x="22" y="3" width="5" height="8" rx="1" fill="#3a4c94"/><circle cx="31" cy="7" r="1.6" fill="#8fa8f0"/></g>`;
      default:
        return '';
    }
  }

  function signature(a, snap) {
    const c = a.components;
    const fans = ((snap.sensors && snap.sensors.fans) || []).filter((f) => f.kind !== 'gpu').length;
    return [Object.keys(c).join(','), (snap.gpus || []).map((g) => g.integrated ? 'i' : 'd').join(''),
      snap.mem && snap.mem.layout ? snap.mem.layout.map((m) => m.size).join('+') : 0, snap.mem && snap.mem.slots, fans, (snap.disks || []).map((d) => (d.volumes || []).map((v) => v.mount).join(',')).join(';')].join('|');
  }

  function build(a, snap) {
    const C = a.components;
    const parts = [];
    const nodes = [];
    const flows = [];
    const traces = [];

    parts.push(`<defs>
      <linearGradient id="gCase" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0e1740" stop-opacity="0.75"/><stop offset="1" stop-color="#070c24" stop-opacity="0.55"/></linearGradient>
      <linearGradient id="gBoard" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f1a46"/><stop offset="1" stop-color="#0a1235"/></linearGradient>
      <pattern id="pDots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="0.9" fill="#26357a" opacity="0.5"/></pattern>
    </defs>`);

    // Boîtier
    parts.push('<rect class="case" x="12" y="12" width="976" height="616" rx="26"/>');
    // Carte mère
    parts.push('<g><rect class="board" data-board x="180" y="40" width="560" height="440" rx="16"/><rect x="180" y="40" width="560" height="440" rx="16" fill="url(#pDots)"/></g>');
    // Décor : pistes de circuit discrètes
    parts.push(`<g class="deco">
      <path d="M200 270 H390 l10 10 H560"/><path d="M200 280 H380 l10 10 H540"/><circle cx="560" cy="280" r="2.5"/><circle cx="540" cy="290" r="2.5"/>
      <path d="M560 470 V430 l12 -12 H720"/><path d="M548 470 V436 l10 -10 H700"/><circle cx="720" cy="418" r="2.5"/>
      <path d="M200 60 H370"/><path d="M590 60 v-10"/><path d="M200 466 H330 l8 -8 H420"/><circle cx="420" cy="458" r="2.5"/>
    </g>`);

    // ---------- Refroidissement ----------
    const boardFans = ((snap.sensors && snap.sensors.fans) || []).filter((f) => f.kind !== 'gpu');
    const fanCount = clamp(boardFans.length || 2, 1, 3);
    {
      const x = 28, y = 40, w = 136, h = 440;
      let s = nodeOpen('cooling', 'Refroidissement') + ring(x, y, w, h, 14) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/>`;
      const top = y + 66, bottom = y + h - 118;
      for (let i = 0; i < fanCount; i++) {
        const cy = fanCount === 1 ? (top + bottom) / 2 : top + (bottom - top) * (i / (fanCount - 1));
        s += fan(x + w / 2, cy, 40, '', `data-fan="${i}"`);
        s += `<text class="t-small" data-fanlabel="${i}" x="${x + w / 2}" y="${cy + 56}" text-anchor="middle"></text>`;
        flows.push(`<path class="airflow" data-air="${i}" d="M${x + w + 2} ${cy} H${216}"/>`);
      }
      s += `<text class="t-label" x="${x + w / 2}" y="${y + h - 46}" text-anchor="middle">Refroidissement</text>`;
      s += `<text class="t-value" data-v="cooling" x="${x + w / 2}" y="${y + h - 20}" text-anchor="middle" style="font-size:16px"></text>`;
      s += outline(x, y, w, h, 14) + badge('cooling', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
    }

    // ---------- Processeur ----------
    {
      const x = 216, y = 74, w = 164, h = 164;
      let s = nodeOpen('cpu', 'Processeur') + ring(x, y, w, h, 12) + chipPins(x, y, w, h, 12, 7);
      s += `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
      s += `<rect class="chip-in" x="${x + 20}" y="${y + 20}" width="${w - 40}" height="${h - 40}" rx="9"/>`;
      s += `<text class="t-label" x="${x + w / 2}" y="${y + 62}" text-anchor="middle">Processeur</text>`;
      s += `<text class="t-value big" data-v="cpu" x="${x + w / 2}" y="${y + 94}" text-anchor="middle"></text>`;
      s += `<text class="t-small" data-vh="cpu" x="${x + w / 2}" y="${y + 114}" text-anchor="middle"></text>`;
      s += outline(x, y, w, h, 12) + badge('cpu', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
      // bus mémoire
      for (let i = 0; i < 5; i++) traces.push(`<path class="trace" d="M${x + w + 8} ${y + 34 + i * 22} H400"/>`);
      flows.push(`<path class="flow" d="M${x + w + 8} ${y + 78} H400"/>`);
    }

    // ---------- Mémoire ----------
    {
      const layout = ((snap.mem && snap.mem.layout) || []).filter((m) => m.size > 0);
      const detected = layout.length > 0;
      const reported = snap.mem && snap.mem.slots ? snap.mem.slots : 0;
      // Un BIOS annonce parfois plus d'emplacements qu'il n'en existe : on en dessine 4 au plus
      const slots = detected ? clamp(Math.max(reported, layout.length), 1, 4) : 2;
      const shown = Math.min(layout.length, slots);
      const x = 400, y = 66, w = 180, h = 196;
      let s = nodeOpen('ram', 'Mémoire vive') + ring(x, y, w, h, 12) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
      const sw = 20, gap = 14;
      const total = slots * sw + (slots - 1) * gap;
      const sx = x + (w - total) / 2;
      // Ordre de remplissage habituel des cartes mères à 4 emplacements : A2, B2, puis A1, B1
      const order = slots === 4 ? [1, 3, 0, 2] : [0, 1, 2, 3];
      const slotOf = new Map(order.slice(0, shown).map((slot, k) => [slot, layout[k]]));
      for (let i = 0; i < slots; i++) {
        const px = sx + i * (sw + gap);
        const mod = slotOf.get(i);
        if (!detected) {
          s += `<rect class="slot-empty" x="${px}" y="${y + 16}" width="${sw}" height="122" rx="3"/><text class="t-small" x="${px + sw / 2}" y="${y + 82}" text-anchor="middle">?</text>`;
        } else if (mod) {
          s += `<rect class="stick" x="${px}" y="${y + 16}" width="${sw}" height="122" rx="3"><title>${esc([F.bytes(mod.size, 0), mod.type, mod.bank].filter(Boolean).join(' '))}</title></rect>`;
          for (let k = 0; k < 2; k++) s += `<rect class="stick-chip" x="${px + 4}" y="${y + 24 + k * 20}" width="${sw - 8}" height="14" rx="2"/>`;
          const cy = y + 106;
          s += `<text class="stick-label" transform="rotate(-90 ${px + sw / 2} ${cy})" x="${px + sw / 2}" y="${cy + 3.5}" text-anchor="middle">${esc(F.bytes(mod.size, 0))}</text>`;
        } else {
          s += `<rect class="slot-empty" x="${px}" y="${y + 16}" width="${sw}" height="122" rx="3"><title>Emplacement libre</title></rect>`;
        }
      }
      if (layout.length > shown) s += `<text class="t-small" x="${x + w - 10}" y="${y + 20}" text-anchor="end">+${layout.length - shown}</text>`;
      s += `<text class="t-label" x="${x + w / 2}" y="${y + 160}" text-anchor="middle">${detected ? 'Mémoire vive' : 'Barrettes non détectées'}</text>`;
      s += `<text class="t-value" data-v="ram" x="${x + w / 2}" y="${y + 184}" text-anchor="middle"></text>`;
      s += outline(x, y, w, h, 12) + badge('ram', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
    }

    // ---------- Réseau ----------
    {
      const x = 600, y = 66, w = 124, h = 86;
      const wl = C.net && C.net.wireless;
      let s = nodeOpen('net', 'Réseau') + ring(x, y, w, h, 12) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
      s += icon(wl ? 'wifi' : 'ethernet', x + 12, y + 14);
      s += `<text class="t-label" x="${x + 50}" y="${y + 30}">Réseau</text>`;
      s += `<text class="t-value" data-v="net" x="${x + 14}" y="${y + 68}" style="font-size:16px"></text>`;
      s += outline(x, y, w, h, 12) + badge('net', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
    }

    // ---------- Carte mère (chipset) ----------
    {
      const x = 600, y = 168, w = 124, h = 94;
      let s = nodeOpen('mobo', 'Carte mère') + ring(x, y, w, h, 12) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
      s += icon('chip', x + 10, y + 12);
      s += `<text class="t-label" x="${x + 48}" y="${y + 31}">Carte mère</text>`;
      s += `<text class="t-value" data-v="mobo" x="${x + 14}" y="${y + 72}" style="font-size:13px"></text>`;
      s += outline(x, y, w, h, 12) + badge('mobo', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
      traces.push('<path class="trace" d="M388 214 H600"/>', '<path class="trace" d="M662 168 V152"/>', '<path class="trace" d="M724 215 H762"/>');
      flows.push('<path class="flow" d="M388 214 H600"/>', '<path class="flow" d="M724 215 H762"/>');
    }

    // ---------- Cartes graphiques ----------
    (snap.gpus || []).slice(0, 2).forEach((g, i) => {
      const id = g.id;
      if (!C[id]) return;
      const x = 212;
      const y = i === 0 ? 292 : 392;
      const dedicated = !g.integrated;
      const w = dedicated ? (i === 0 ? 512 : 440) : 420;
      const h = i === 0 ? (dedicated ? 82 : 70) : 66;
      let s = nodeOpen(id, C[id].name) + ring(x, y, w, h, 12) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
      let tx = x + 18;
      if (dedicated) {
        const r = Math.min(27, h / 2 - 8);
        s += fan(x + 16 + r, y + h / 2, r, '', `data-gfan="${id}"`);
        s += fan(x + 26 + 3 * r, y + h / 2, r, '', `data-gfan="${id}"`);
        tx = x + 40 + 4 * r;
        // connecteur PCIe
        s += `<path class="deco" d="M${x + 120} ${y + h + 1} h${Math.min(220, w - 180)}" stroke="#4a5fb0" stroke-width="3" stroke-dasharray="3 3"/>`;
      } else {
        s += icon('chip', x + 14, y + h / 2 - 15);
        tx = x + 58;
      }
      s += `<text class="t-label" x="${tx}" y="${y + h / 2 - 6}">${esc(C[id].name)}</text>`;
      s += `<text class="t-value" data-v="${id}" x="${tx}" y="${y + h / 2 + 18}"></text>`;
      s += `<text class="t-small" x="${x + w - 16}" y="${y + h / 2 + 4}" text-anchor="end">${esc(cut(g.model, dedicated ? 30 : 24))}</text>`;
      s += outline(x, y, w, h, 12) + badge(id, x + w + 2, y - 2) + '</g>';
      nodes.push(s);
      if (i === 0) {
        [266, 298, 330].forEach((px) => traces.push(`<path class="trace" d="M${px} 246 V${y}"/>`));
        flows.push(`<path class="flow" d="M298 246 V${y}"/>`);
      }
    });

    // ---------- Stockage ----------
    {
      const bx = 762, by = 40, bw = 206, bh = 440;
      parts.push(`<rect class="bay" x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="14"/><text class="t-title" x="${bx + 16}" y="${by + 26}" style="font-family:Sora">Stockage</text>`);
      const disks = (snap.disks || []).filter((d) => C[d.id]).slice(0, 5);
      const n = disks.length;
      const avail = bh - 56 - ((snap.otherDrives || []).length ? 18 : 0);
      const dh = n ? Math.min(100, (avail - (n - 1) * 12) / n) : 0;
      const dx = bx + 14, dw = bw - 28;
      if (n) {
        const last = by + 44 + (n - 1) * (dh + 12) + dh / 2;
        traces.push(`<path class="trace" d="M${bx + 7} ${by + 44 + dh / 2} V${Math.max(last, 215)}"/>`);
      }
      disks.forEach((d, i) => {
        const y = by + 44 + i * (dh + 12);
        const c = C[d.id];
        let s = nodeOpen(d.id, `${c.name} ${d.name}`) + ring(dx, y, dw, dh, 10) + `<rect class="body" x="${dx}" y="${y}" width="${dw}" height="${dh}" rx="10"/>`;
        const ik = d.kind === 'NVMe' ? 'nvme' : (d.kind === 'SSD' ? 'ssd' : 'hdd');
        s += icon(ik, dx + 10, y + Math.max(6, dh / 2 - 22));
        const tx = dx + 52;
        const compact = dh < 74;
        s += `<text class="t-label" x="${tx}" y="${y + (compact ? 22 : 24)}">${c.lettersShort ? `<tspan class="t-letter">${esc(c.lettersShort)}</tspan> ` : ''}${esc(c.kindName || c.name)}</text>`;
        s += `<text class="t-value" data-v="${d.id}" x="${tx}" y="${y + (compact ? 44 : 48)}" style="font-size:15px"></text>`;
        if (!compact) s += `<text class="t-small" x="${tx}" y="${y + 66}">${esc(cut(d.name, 17))}</text>`;
        // Une barre par partition, de largeur proportionnelle à sa taille
        const vols = c.volumes && c.volumes.length ? c.volumes : [{ mount: '', size: 1 }];
        const totalSize = vols.reduce((acc, v) => acc + (v.size || 0), 0) || 1;
        const gap = 3, barW = dw - 20 - gap * (vols.length - 1);
        let bx0 = dx + 10;
        vols.forEach((v, k) => {
          const segW = Math.max(6, barW * (v.size || 0) / totalSize);
          s += `<rect class="bar-bg" x="${bx0}" y="${y + dh - 11}" width="${segW}" height="4" rx="2"><title>${esc(v.mount)}</title></rect><rect class="bar-fg" data-bar="${d.id}" data-vol="${k}" x="${bx0}" y="${y + dh - 11}" width="0" height="4" rx="2"/>`;
          bx0 += segW + gap;
        });
        s += outline(dx, y, dw, dh, 10) + badge(d.id, dx + dw + 2, y - 2) + '</g>';
        nodes.push(s);
        traces.push(`<path class="trace" d="M${bx + 7} ${y + dh / 2} H${dx}"/>`);
      });
      const others = snap.otherDrives || [];
      if (others.length) {
        const txt = others.slice(0, 3).map((o) => `${o.mount} ${o.kind === 'virtuel ou non identifié' ? 'virtuel' : o.kind}`).join(', ') + (others.length > 3 ? '…' : '');
        parts.push(`<text class="t-small" x="${bx + 16}" y="${by + bh - 12}"><title>${esc(others.map((o) => `${o.mount}${o.label ? ` « ${o.label} »` : ''} : ${o.kind}`).join('\n'))}</title>Autres lecteurs : ${esc(txt)}</text>`);
      }
      if ((snap.disks || []).length > 5) parts.push(`<text class="t-small" x="${bx + bw - 14}" y="${by + 26}" text-anchor="end">+${snap.disks.length - 5}</text>`);
    }

    // ---------- Rangée du bas ----------
    {
      // Alimentation
      const x = 28, y = 500, w = 300, h = 112;
      let s = nodeOpen('psu', 'Alimentation') + ring(x, y, w, h, 14) + `<rect class="body" x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/>`;
      const cx = x + 58, cy = y + h / 2;
      s += `<circle class="fan-ring" cx="${cx}" cy="${cy}" r="38"/>`;
      for (let k = -30; k <= 30; k += 10) {
        const half = Math.sqrt(38 * 38 - k * k) - 4;
        s += `<line class="pin" x1="${cx - half}" y1="${cy + k}" x2="${cx + half}" y2="${cy + k}"/>`;
      }
      s += `<text class="t-label" x="${x + 116}" y="${y + 40}">Alimentation</text>`;
      s += `<text class="t-value" data-v="psu" x="${x + 116}" y="${y + 68}" style="font-size:17px"></text>`;
      s += `<text class="t-small" data-vh="psu" x="${x + 116}" y="${y + 88}"></text>`;
      s += outline(x, y, w, h, 14) + badge('psu', x + w + 2, y - 2) + '</g>';
      nodes.push(s);
      traces.push('<path class="trace" d="M240 500 V480"/>', '<path class="trace" d="M262 500 V480"/>');
      flows.push('<path class="flow power" d="M251 500 V480"/>');

      const items = [];
      if (C.battery) items.push({ id: 'battery', w: 172 });
      items.push({ id: 'periph', w: C.battery ? 200 : 290 });
      items.push({ id: 'os', w: 0 });
      let cx0 = 344;
      const end = 968;
      const fixed = items.reduce((acc, it) => acc + it.w, 0) + 16 * (items.length - 1);
      items[items.length - 1].w = end - cx0 - (fixed - items[items.length - 1].w) + 0;
      for (const it of items) {
        const ix = cx0, iw = it.w;
        const c = C[it.id];
        let s2 = nodeOpen(it.id, c.name) + ring(ix, y, iw, h, 14) + `<rect class="body" x="${ix}" y="${y}" width="${iw}" height="${h}" rx="14"/>`;
        let tx = ix + 66;
        if (it.id === 'battery') {
          s2 += `<rect x="${ix + 16}" y="${y + 34}" width="38" height="44" rx="6" fill="#0c1434" stroke="#4a5fb0" stroke-width="1.5"/><rect x="${ix + 28}" y="${y + 28}" width="14" height="6" rx="2" fill="#4a5fb0"/>`;
          s2 += `<rect class="bar-fg" data-batt x="${ix + 21}" y="${y + 39}" width="28" height="34" rx="3"/>`;
        } else if (it.id === 'periph') {
          s2 += icon('usb', ix + 20, y + 40);
        } else {
          s2 += `<rect class="soft" x="${ix + 8}" y="${y + 8}" width="${iw - 16}" height="${h - 16}" rx="10"/>`;
          s2 += icon('os', ix + 22, y + 42);
          tx = ix + 66;
        }
        s2 += `<text class="t-label" x="${tx}" y="${y + 44}">${esc(c.name)}</text>`;
        s2 += `<text class="t-value" data-v="${it.id}" x="${tx}" y="${y + 72}" style="font-size:16px"></text>`;
        s2 += `<text class="t-small" data-vh="${it.id}" x="${tx}" y="${y + 92}"></text>`;
        s2 += outline(ix, y, iw, h, 14) + badge(it.id, ix + iw + 2, y - 2) + '</g>';
        nodes.push(s2);
        cx0 += iw + 16;
      }
      if (C.battery) traces.push(`<path class="trace" d="M328 556 H344"/>`);
      const periphX = C.battery ? 344 + 172 + 16 : 344;
      traces.push(`<path class="trace" d="M724 240 H744 V490 H${periphX + 40} V500"/>`);
      flows.push(`<path class="flow" d="M724 240 H744 V490 H${periphX + 40} V500"/>`);
    }

    return parts.join('') + `<g>${traces.join('')}</g><g>${flows.join('')}</g>` + nodes.join('');
  }

  function create(svg, handlers) {
    let sig = '';
    let selected = null;

    function bind() {
      svg.querySelectorAll('.node').forEach((el) => {
        const id = el.getAttribute('data-id');
        el.addEventListener('mouseenter', () => handlers.onEnter && handlers.onEnter(id, el));
        el.addEventListener('mousemove', (e) => handlers.onMove && handlers.onMove(id, e));
        el.addEventListener('mouseleave', () => handlers.onLeave && handlers.onLeave(id));
        el.addEventListener('focus', () => handlers.onEnter && handlers.onEnter(id, el));
        el.addEventListener('blur', () => handlers.onLeave && handlers.onLeave(id));
        el.addEventListener('click', () => handlers.onSelect && handlers.onSelect(id));
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handlers.onSelect && handlers.onSelect(id); }
        });
      });
    }

    function update(a, snap) {
      const s = signature(a, snap);
      if (s !== sig) {
        sig = s;
        svg.setAttribute('viewBox', '0 0 1000 640');
        svg.innerHTML = build(a, snap);
        bind();
      }
      const C = a.components;
      svg.querySelectorAll('.node').forEach((el) => {
        const id = el.getAttribute('data-id');
        const c = C[id];
        if (!c) return;
        el.setAttribute('class', `node ${c.status}${selected === id ? ' selected' : ''}`);
        el.setAttribute('aria-label', `${c.name} : ${c.summary}`);
        const badgeEl = el.querySelector('[data-badge]');
        if (badgeEl) {
          const n = c.issueIds.filter((iid) => { const it = a.issues.find((x) => x.id === iid); return it && (it.severity === 'warning' || it.severity === 'critical'); }).length;
          badgeEl.textContent = n > 1 ? String(n) : '!';
        }
      });
      const board = svg.querySelector('[data-board]');
      if (board) board.setAttribute('class', `board ${C.mobo ? C.mobo.status : ''}`);
      const setText = (sel, txt) => { const el = svg.querySelector(sel); if (el && el.textContent !== txt) el.textContent = txt; };
      for (const c of Object.values(C)) {
        setText(`[data-v="${c.id}"]`, c.value || '');
        setText(`[data-vh="${c.id}"]`, c.valueHint || '');
      }
      // Ventilateurs : vitesse de rotation selon la charge
      const load = snap.cpu && snap.cpu.load != null ? snap.cpu.load : 20;
      const fans = ((snap.sensors && snap.sensors.fans) || []).filter((f) => f.kind !== 'gpu');
      svg.querySelectorAll('[data-fan]').forEach((el) => {
        const i = Number(el.getAttribute('data-fan'));
        const f = fans[i];
        const stopped = f && f.rpm === 0;
        el.classList.toggle('stopped', !!stopped);
        const rpm = f ? f.rpm : null;
        const dur = rpm ? clamp(60 / Math.max(rpm, 200) * 18, 0.25, 3) : clamp(1.6 - load / 100, 0.45, 1.6);
        el.style.setProperty('--spin', `${dur.toFixed(2)}s`);
        const lab = svg.querySelector(`[data-fanlabel="${i}"]`);
        if (lab) lab.textContent = f ? (stopped ? 'à l’arrêt' : `${Math.round(rpm).toLocaleString('fr-FR')} tr/min`) : '';
        const air = svg.querySelector(`[data-air="${i}"]`);
        if (air) air.style.display = stopped ? 'none' : '';
      });
      (snap.gpus || []).forEach((g) => {
        const util = g.utilization != null ? g.utilization : 10;
        svg.querySelectorAll(`[data-gfan="${g.id}"]`).forEach((el) => {
          // Mode 0 tr/min au repos : normal sur les cartes récentes, on arrête juste l'animation
          el.classList.toggle('idle', g.fan === 0 && util < 20);
          el.style.setProperty('--spin', `${clamp(1.8 - util / 70, 0.35, 1.8).toFixed(2)}s`);
        });
      });
      (snap.disks || []).forEach((d) => {
        const c = C[d.id];
        if (!c) return;
        svg.querySelectorAll(`[data-bar="${d.id}"]`).forEach((bar) => {
          const v = (c.volumes || [])[Number(bar.getAttribute('data-vol'))];
          const full = Number(bar.previousElementSibling.getAttribute('width'));
          const use = v ? v.use : 0;
          bar.setAttribute('width', String(Math.max(0, full * use / 100)));
          const free = v ? 100 - v.use : 100;
          const sys = v && /^c:$/i.test(v.mount);
          bar.setAttribute('class', `bar-fg ${free < (sys ? 5 : 3) ? 'critical' : free < (sys ? 10 : 8) ? 'warning' : ''}`);
        });
      });
      const batt = svg.querySelector('[data-batt]');
      if (batt && snap.battery) {
        const p = clamp(snap.battery.percent || 0, 0, 100);
        const hh = 34 * p / 100;
        batt.setAttribute('height', String(hh));
        batt.setAttribute('y', String(500 + 39 + 34 - hh));
        batt.setAttribute('class', `bar-fg ${p <= 10 ? 'critical' : p <= 20 ? 'warning' : ''}`);
      }
    }

    function select(id) {
      selected = id;
      svg.querySelectorAll('.node').forEach((el) => el.classList.toggle('selected', el.getAttribute('data-id') === id));
    }

    return { update, select };
  }

  window.NyxSchematic = { create };
})();
