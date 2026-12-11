// Goulot d'étranglement : quel composant limite les autres, mesuré en situation réelle.
// Chaque seconde de mesure est classée selon le composant qui sature, puis la session est résumée
// en verdict, en parts de temps et en recommandations triées du gratuit à l'achat.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./format'));
  else root.NyxBottleneck = factory(root.NyxFormat);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Étiquettes : ce qui limitait la machine pendant une seconde donnée
  // ---------------------------------------------------------------------------
  const LABELS = {
    'cpu-thread': { segment: 'cpu', name: 'Processeur (cœur principal)', limiting: true },
    cpu: { segment: 'cpu', name: 'Processeur (tous les cœurs)', limiting: true },
    cooling: { segment: 'cpu', name: 'Processeur ralenti par la chaleur', limiting: true },
    power: { segment: 'cpu', name: 'Processeur bridé par l\u2019économie d\u2019énergie', limiting: true },
    gpu: { segment: 'gpu', name: 'Carte graphique', limiting: true },
    vram: { segment: 'gpu', name: 'Mémoire vidéo pleine', limiting: true },
    ram: { segment: 'ram', name: 'Mémoire vive pleine', limiting: true },
    disk: { segment: 'disk', name: 'Disque saturé', limiting: true },
    cap: { segment: null, name: 'Rien de saturé', limiting: false },
    balanced: { segment: null, name: 'Équilibré', limiting: false },
  };
  const SEGMENTS = [
    { id: 'disk', name: 'Stockage' },
    { id: 'ram', name: 'Mémoire vive' },
    { id: 'cpu', name: 'Processeur' },
    { id: 'gpu', name: 'Carte graphique' },
  ];

  // Seuils (en %), choisis pour éviter les faux positifs : un composant n'est déclaré
  // limitant que s'il est vraiment saturé pendant la seconde mesurée.
  const T = {
    active: 25, // en dessous, la machine est considérée au repos
    gpuBound: 92, // carte graphique utilisée à fond
    gpuHeadroom: 88, // carte graphique qui attend
    coreBound: 85, // cœur le plus chargé
    allCores: 88, // tous les cœurs
    ramFull: 90, ramCritical: 96, hardFaults: 200,
    vramFull: 95,
    diskBusy: 90,
    hotCpu: 88, throttlePerf: 90, powerPerf: 80,
    capGpu: 80, capCore: 75, capCpu: 60,
  };

  // Logiciels courants qui utilisent la carte graphique sans être des jeux
  const NOT_GAMES = /^(msedge|chrome|firefox|opera|brave|vivaldi|iexplore|teams|ms-teams|outlook|olk|winword|excel|powerpnt|onenote|discord|zoom|slack|code|devenv|explorer|spotify|vlc|mpc-hc64|wmplayer|photos|obs64|premiere|afterfx|davinci|resolve|blender|photoshop|lightroom|acrobat|notepad)$/i;

  function isActive(s) {
    return (s.gpu != null && s.gpu >= T.active) || (s.igpu != null && s.igpu >= T.active) ||
      (s.cpu != null && s.cpu >= T.active) || !!(s.disk && s.disk.busy >= 50);
  }

  // Classe une seconde de mesure. L'ordre des tests compte : un GPU à fond limite même si
  // le disque charge des fichiers en arrière-plan, etc.
  function classify(s) {
    if (!isActive(s)) return 'idle';
    const g = s.gpu != null ? s.gpu : null;
    if (s.vram != null && s.vram >= T.vramFull && (g == null || g >= 50)) return 'vram';
    if (s.ram != null && (s.ram >= T.ramCritical || (s.ram >= T.ramFull && s.faults != null && s.faults >= T.hardFaults)) && (g == null || g < 90)) return 'ram';
    if (s.disk && s.disk.busy >= T.diskBusy && (g == null || g < 85) && (s.hot == null || s.hot < 90)) return 'disk';
    if (g != null && g >= T.gpuBound) return 'gpu';
    const cpuBusy = s.cpu != null && s.cpu >= 30;
    if (cpuBusy && s.perf != null && s.perf < T.throttlePerf && s.temp != null && s.temp >= T.hotCpu) return 'cooling';
    if (cpuBusy && s.perf != null && s.perf < T.powerPerf && (s.temp == null || s.temp < 80)) return 'power';
    if (s.cpu != null && s.cpu >= T.allCores) return 'cpu';
    if (s.hot != null && (g != null ? (g < T.gpuHeadroom && s.hot >= T.coreBound) : s.hot >= 95)) return 'cpu-thread';
    if (g != null && g < T.capGpu && (s.hot == null || s.hot < T.capCore) && (s.cpu == null || s.cpu < T.capCpu)) return 'cap';
    return 'balanced';
  }

  function stat(values) {
    const v = values.filter((x) => x != null && !Number.isNaN(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    const q = (p) => v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))];
    return { avg, p50: q(0.5), p95: q(0.95), max: v[v.length - 1], min: v[0], n: v.length };
  }
  const pctTxt = (x) => F.pct(x * 100);
  const round = (x) => Math.round(x);

  // ---------------------------------------------------------------------------
  // Plateforme et pistes de mise à niveau du processeur
  // ---------------------------------------------------------------------------
  function platformOf(cpu, isLaptop) {
    if (isLaptop) return 'laptop';
    const b = String((cpu && cpu.brand) || '').toLowerCase();
    const sock = String((cpu && cpu.socket) || '').toUpperCase();
    if (/AM5/.test(sock) || (/ryzen/.test(b) && /\b[79]\d{3}(x3d|x|f|g)?\b/.test(b)) || (/ryzen/.test(b) && /\b8\d{3}(g|f)\b/.test(b))) return 'am5';
    if (/AM4/.test(sock) || (/ryzen/.test(b) && /\b[1-5]\d{3}(x3d|xt|x|g|ge|f)?\b/.test(b))) return 'am4';
    if (/1851/.test(sock) || /ultra\s*\d\s*2\d{2}k?f?\b/.test(b)) return 'lga1851';
    if (/1700/.test(sock) || /i[3579]-1[234]\d{3}/.test(b)) return 'lga1700';
    if (/1200/.test(sock) || /i[3579]-1[01]\d{3}/.test(b)) return 'lga1200';
    if (/1151/.test(sock) || /i[3579]-[6-9]\d{3}/.test(b)) return 'lga1151';
    return 'unknown';
  }
  const CPU_UPGRADE = {
    am4: 'Votre carte mère (AM4) peut recevoir les Ryzen 7 5700X3D et 5800X3D, les plus rapides en jeu sur cette plateforme (souvent d\u2019occasion). Un Ryzen 5 5600X ou Ryzen 7 5700X est une étape moins chère. Mettez le BIOS à jour avant de changer.',
    am5: 'Votre carte mère (AM5) accepte les Ryzen 7000 et 9000. En jeu, les modèles « X3D » sont nettement devant. Mettez le BIOS à jour avant de changer.',
    lga1700: 'Votre carte mère (LGA1700) accepte les Core de 12e à 14e génération. Un Core i5-14600K ou i7-14700K est le plafond raisonnable. Installez d\u2019abord le dernier BIOS (correctif de stabilité Intel 0x12B ou plus récent).',
    lga1851: 'Votre carte mère (LGA1851) accepte les Core Ultra 200. En jeu, passer à un modèle supérieur apporte un gain modeste.',
    lga1200: 'Sur votre plateforme (LGA1200), le mieux possible est un Core i7 ou i9 de 11e génération, selon la carte mère. Au-delà, il faut changer processeur et carte mère ensemble.',
    lga1151: 'Votre plateforme est ancienne : un vrai gain demande de changer processeur, carte mère et mémoire en même temps.',
    laptop: 'Sur un portable, le processeur ne se change pas. Misez sur les réglages, le mode performances et le refroidissement.',
    unknown: 'Choisissez un processeur compatible avec votre carte mère : vérifiez son socket et la liste de compatibilité sur le site du fabricant.',
  };

  // ---------------------------------------------------------------------------
  // Bilan de la configuration (sans mesure)
  // ---------------------------------------------------------------------------
  function analyzeConfig(snap, analysis) {
    const out = [];
    if (!snap) return out;
    const issues = (analysis && analysis.issues) || [];
    const mem = snap.mem || {};
    const mods = (mem.layout || []).filter((m) => m.size > 0);
    const installed = mods.reduce((s, m) => s + m.size, 0) || mem.total || 0;
    const gpus = snap.gpus || [];
    const onlyIgpu = gpus.length > 0 && gpus.every((g) => g.integrated);
    const laptop = !!(snap.meta && snap.meta.isLaptop);

    const xmp = issues.find((i) => i.id === 'ram-speed' && i.severity !== 'info');
    if (xmp) {
      out.push({ id: 'xmp', kind: 'free', impact: 'moyen', component: 'ram', title: 'Activer le profil XMP / EXPO de la mémoire',
        text: `${xmp.beginner.split('. ')[0]}. Quand le processeur limite, une mémoire plus rapide fait souvent gagner 5 à 15 % d\u2019images par seconde, surtout sur Ryzen.`,
        expert: xmp.expert, tool: 'firmware' });
    }
    const soldered = mods.some((m) => /proprietary|bga|row/i.test(m.formFactor || ''));
    if (mods.length === 1 && (mem.slots || 0) >= 2 && !soldered) {
      out.push({ id: 'single-channel', kind: 'buy', impact: onlyIgpu ? 'fort' : 'moyen', component: 'ram', title: 'Mémoire en simple canal',
        text: `Une seule barrette est installée : la mémoire n\u2019utilise qu\u2019un canal sur deux, soit la moitié de sa bande passante. Ajouter une barrette identique (${F.bytes(mods[0].size, 0)}${mods[0].type ? ` ${mods[0].type}` : ''}${mods[0].clock ? ` ${mods[0].clock} MT/s` : ''}) double la bande passante${onlyIgpu ? ', ce qui accélère beaucoup le graphique intégré' : ''}.`,
        expert: `1 module sur ${mem.slots} emplacements : mode single-channel. Gain typique +10 à +30 % en jeu CPU-bound, davantage avec un iGPU.` });
    }
    if (installed && installed < 7.5 * 1024 ** 3) {
      out.push({ id: 'ram-small', kind: 'buy', impact: 'fort', component: 'ram', title: `Seulement ${F.bytes(installed, 0)} de mémoire`,
        text: 'C\u2019est trop peu pour Windows 11 avec un navigateur et un jeu ouverts : le PC doit utiliser le disque à la place, ce qui provoque des ralentissements et des saccades. 16 Go sont conseillés.',
        expert: `${F.bytes(installed, 0)} installés.` });
    } else if (installed && installed < 15 * 1024 ** 3 && !onlyIgpu) {
      out.push({ id: 'ram-8', kind: 'buy', impact: 'moyen', component: 'ram', title: `${F.bytes(installed, 0)} de mémoire : juste pour les jeux récents`,
        text: 'Beaucoup de jeux récents demandent 16 Go. Si vous jouez avec un navigateur ou Discord ouvert, vous risquez des saccades.',
        expert: `${F.bytes(installed, 0)} installés ; 16 Go recommandés pour le jeu en 2025-2026.` });
    }
    const sys = (snap.disks || []).find((d) => (d.volumes || []).some((v) => /^c:$/i.test(v.mount) || v.mount === '/'));
    if (sys && sys.kind === 'HDD') {
      out.push({ id: 'hdd-system', kind: 'buy', impact: 'fort', component: sys.id, title: 'Windows est installé sur un disque dur',
        text: 'Un disque dur mécanique est 20 à 50 fois plus lent qu\u2019un SSD pour ouvrir des fichiers. C\u2019est le premier frein d\u2019un PC : démarrage, ouverture des programmes, chargements des jeux. Passer Windows sur un SSD est l\u2019amélioration la plus visible.',
        expert: `Volume système sur ${sys.name} (HDD).` });
    }
    const hddGames = (snap.disks || []).filter((d) => d.kind === 'HDD' && d !== sys && (d.volumes || []).length);
    if (hddGames.length && !(sys && sys.kind === 'HDD')) {
      out.push({ id: 'hdd-data', kind: 'free', impact: 'faible', component: hddGames[0].id, title: 'Installez vos jeux sur le SSD',
        text: `${hddGames.map((d) => (d.volumes || []).map((v) => v.mount).join(', ')).join(', ')} est un disque dur. Les jeux installés dessus chargent beaucoup plus lentement et peuvent saccader dans les mondes ouverts.`,
        expert: 'HDD : latence d\u2019accès 5 à 15 ms contre 0,1 ms pour un SSD.' });
    }
    const power = snap.power || {};
    if (power.saver) {
      out.push({ id: 'power-plan', kind: 'free', impact: 'fort', component: 'cpu', title: 'Windows est en mode économie d\u2019énergie',
        text: `Le mode d\u2019alimentation « ${power.label || 'Économie d\u2019énergie'} » bride le processeur pour consommer moins. Repassez en mode Équilibré ou Performances élevées dans les paramètres d\u2019alimentation.`,
        expert: `Schéma actif : ${power.scheme || 'n/d'}${power.overlay ? ` ; mode d\u2019alimentation : ${power.overlay}` : ''}.`, tool: 'power' });
    }
    if (laptop && snap.battery && snap.battery.ac === false) {
      out.push({ id: 'on-battery', kind: 'free', impact: 'moyen', component: 'cpu', title: 'Le portable fonctionne sur batterie',
        text: 'Sur batterie, Windows et le fabricant limitent fortement le processeur et la carte graphique. Branchez le chargeur pour jouer ou travailler sur des tâches lourdes.',
        expert: 'Secteur débranché : limites de puissance réduites (PL1/PPT, TGP).' });
    }
    const link = snap.gpuLink;
    if (link && link.widthMax && link.width && link.width < link.widthMax) {
      out.push({ id: 'pcie-width', kind: 'free', impact: link.width <= 4 ? 'fort' : 'moyen', component: gpus[0] ? gpus[0].id : 'gpu0',
        title: `La carte graphique fonctionne en x${link.width} au lieu de x${link.widthMax}`,
        text: 'La carte graphique n\u2019utilise qu\u2019une partie de sa liaison avec la carte mère. Le plus souvent, elle est branchée dans le mauvais emplacement : déplacez-la dans le premier emplacement long, le plus proche du processeur.',
        expert: `PCIe x${link.width} (max x${link.widthMax}), Gen ${link.gen || '?'}/${link.genMax || '?'}. Vérifier aussi le partage de lignes avec un SSD M.2 dans le manuel de la carte mère.` });
    }
    if (issues.some((i) => i.id === 'cooling-idle' || i.id === 'ev-cpu-throttle' || i.id === 'cooling-fan-stopped' || (i.id === 'cpu-temp' && i.severity !== 'info'))) {
      out.push({ id: 'cooling', kind: 'free', impact: 'moyen', component: 'cooling', title: 'Le processeur perd de la vitesse quand il chauffe',
        text: 'Nyx a relevé un souci de chaleur ou de ventilation. Un processeur trop chaud baisse sa fréquence, et le PC perd en performances sans prévenir. Dépoussiérez le PC et vérifiez les ventilateurs.',
        expert: 'Voir l\u2019onglet Problèmes : température, ventilateurs ou événements Kernel-Processor-Power 37.' });
    }
    if (gpus.some((g) => g.basicDriver)) {
      out.push({ id: 'gpu-driver', kind: 'free', impact: 'fort', component: gpus[0].id, title: 'Pilote graphique manquant',
        text: 'Sans le pilote du fabricant, la carte graphique tourne sans accélération : les jeux sont très lents. Installez le pilote NVIDIA, AMD ou Intel.', expert: 'Basic Display Adapter actif.' });
    }
    const order = { fort: 0, moyen: 1, faible: 2 };
    return out.sort((a, b) => order[a.impact] - order[b.impact]);
  }

  // ---------------------------------------------------------------------------
  // Analyse d'une session de mesure
  // ---------------------------------------------------------------------------
  function analyzeSession(session, snap, analysis, history) {
    const samples = (session && session.samples) || [];
    const res = { id: session && session.id, startedAt: session && session.startedAt, duration: 0, sampleCount: samples.length, ok: false };
    if (samples.length < 10) { res.reason = 'short'; return res; }
    res.duration = Math.round((samples[samples.length - 1].t - samples[0].t) / 1000);
    const labels = samples.map(classify);
    const active = samples.filter((_, i) => labels[i] !== 'idle');
    const activeLabels = labels.filter((l) => l !== 'idle');
    res.labels = labels;
    res.activeCount = active.length;
    if (active.length < Math.max(8, samples.length * 0.25)) { res.reason = 'idle'; return res; }

    // Parts de temps
    const shares = {};
    for (const l of activeLabels) shares[l] = (shares[l] || 0) + 1;
    for (const k of Object.keys(shares)) shares[k] /= activeLabels.length;
    res.shares = shares;

    // Statistiques (sur les secondes actives)
    const S = (fn) => stat(active.map(fn));
    const st = {
      cpu: S((s) => s.cpu), hot: S((s) => s.hot), gpu: S((s) => s.gpu), igpu: S((s) => s.igpu), vram: S((s) => s.vram),
      vramUsed: S((s) => s.vramUsed), ram: S((s) => s.ram), faults: S((s) => s.faults), disk: S((s) => (s.disk ? s.disk.busy : null)),
      diskLat: S((s) => (s.disk ? s.disk.lat : null)), perf: S((s) => s.perf), temp: S((s) => s.temp), gpuTemp: S((s) => s.gpuTemp), gpuPow: S((s) => s.gpuPow),
    };
    res.stats = st;
    const whenLabel = (l, fn) => stat(active.filter((_, i) => activeLabels[i] === l).map(fn));

    // Application principale : celle qui utilise le plus la carte graphique, sinon le processeur
    const votes = {};
    const IGNORE = /^(dwm|explorer|nyx diagnostic|nyx|electron|system|idle|csrss|svchost|searchhost|textinputhost|shellexperiencehost|startmenuexperiencehost|applicationframehost|msedgewebview2|nvcontainer|nvidia overlay|radeonsoftware)(\.exe)?$/i;
    for (const s of active) {
      const top = (s.apps || []).find((a) => a && a.name && !IGNORE.test(a.name) && a.gpu >= 5);
      if (top) votes[top.name] = (votes[top.name] || 0) + 1;
    }
    let appName = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
    if (!appName) {
      const cpuVotes = {};
      for (const s of active) for (const p of (s.procs || []).slice(0, 1)) if (p && !IGNORE.test(p.name)) cpuVotes[p.name] = (cpuVotes[p.name] || 0) + 1;
      appName = Object.entries(cpuVotes).sort((a, b) => b[1] - a[1])[0];
    }
    const app = appName ? appName[0].replace(/\.exe$/i, '') : null;
    const gpuAvg = st.gpu ? st.gpu.avg : (st.igpu ? st.igpu.avg : null);
    const kind = gpuAvg != null && gpuAvg >= 35 && !(app && NOT_GAMES.test(app)) ? 'game' : (st.cpu && st.cpu.avg >= 50 ? 'work' : 'light');
    res.app = { name: app, kind };

    // Processus d'arrière-plan qui prennent du processeur pendant la mesure
    const bg = {};
    let procSamples = 0;
    for (const s of active) {
      if (!s.procs) continue;
      procSamples++;
      for (const p of s.procs) {
        if (!p || !p.name || IGNORE.test(p.name)) continue;
        const n = p.name.replace(/\.exe$/i, '');
        if (app && n.toLowerCase() === app.toLowerCase()) continue;
        bg[n] = (bg[n] || 0) + (p.cpu || 0);
      }
    }
    res.background = Object.entries(bg).map(([name, sum]) => ({ name, cpu: procSamples ? sum / procSamples : 0 }))
      .filter((p) => p.cpu >= 3).sort((a, b) => b.cpu - a.cpu).slice(0, 4);

    // Segments de l'entonnoir
    res.segments = SEGMENTS.map((seg) => {
      const share = Object.entries(shares).filter(([l]) => LABELS[l] && LABELS[l].segment === seg.id).reduce((a, [, v]) => a + v, 0);
      let use = null; let detail = '';
      if (seg.id === 'cpu') { use = st.hot ? st.hot.avg : null; detail = st.cpu ? `${F.pct(st.cpu.avg)} en moyenne, cœur le plus chargé ${F.pct(st.hot ? st.hot.avg : null)}` : ''; }
      if (seg.id === 'gpu') { use = gpuAvg; detail = gpuAvg != null ? `${F.pct(gpuAvg)} d\u2019utilisation${st.vram ? `, mémoire vidéo ${F.pct(st.vram.max)} au plus haut` : ''}` : 'Utilisation non mesurable'; }
      if (seg.id === 'ram') { use = st.ram ? st.ram.avg : null; detail = st.ram ? `${F.pct(st.ram.avg)} utilisée, ${F.pct(st.ram.max)} au plus haut` : ''; }
      if (seg.id === 'disk') { use = st.disk ? st.disk.avg : null; detail = st.disk ? `occupé ${F.pct(st.disk.avg)} du temps` : 'Non mesuré'; }
      return { id: seg.id, name: seg.name, share, use, detail };
    });

    // Verdict
    const limiting = Object.entries(shares).filter(([l]) => LABELS[l] && LABELS[l].limiting).sort((a, b) => b[1] - a[1]);
    const noneShare = (shares.cap || 0) + (shares.balanced || 0);
    let main = limiting[0] ? limiting[0][0] : null;
    let mainShare = limiting[0] ? limiting[0][1] : 0;
    // Regroupe les variantes du processeur si, ensemble, elles dominent
    const cpuTotalShare = ['cpu-thread', 'cpu', 'cooling', 'power'].reduce((a, k) => a + (shares[k] || 0), 0);
    if (main && LABELS[main].segment !== 'cpu' && cpuTotalShare > mainShare * 1.2 && cpuTotalShare >= 0.35) {
      main = ['cpu-thread', 'cpu', 'cooling', 'power'].sort((a, b) => (shares[b] || 0) - (shares[a] || 0))[0];
      mainShare = cpuTotalShare;
    } else if (main && LABELS[main].segment === 'cpu') {
      mainShare = cpuTotalShare;
    }
    let verdictId = main;
    if (!main || mainShare < 0.3) verdictId = noneShare >= 0.5 ? 'none' : 'mixed';
    res.main = verdictId;
    res.mainShare = mainShare;

    const cpuBound = stat(active.filter((_, i) => ['cpu-thread', 'cpu', 'cooling', 'power'].includes(activeLabels[i])).map((s) => s.gpu));
    const gpuWaiting = cpuBound && cpuBound.n >= 5 ? cpuBound.avg : (st.gpu ? st.gpu.avg : null);
    const fpsGain = gpuWaiting != null && gpuWaiting > 5 ? Math.min(100, Math.round((95 / Math.max(gpuWaiting, 20) - 1) * 100)) : null;
    const hotWhenGpu = whenLabel('gpu', (s) => s.hot);
    const cpuMargin = hotWhenGpu ? hotWhenGpu.p50 : (st.hot ? st.hot.p50 : null);
    const platform = platformOf(snap && snap.cpu, snap && snap.meta && snap.meta.isLaptop);
    const appTxt = app ? `pendant « ${app} »` : 'pendant la mesure';
    const sharePct = F.pct(mainShare * 100);

    const V = {};
    const cpuName = (snap && snap.cpu && snap.cpu.brand) || 'votre processeur';
    const gpuModel = (snap && snap.gpus && snap.gpus[0] && snap.gpus[0].model) || 'la carte graphique';
    if (verdictId === 'cpu-thread' || verdictId === 'cpu') {
      if (kind === 'game' || verdictId === 'cpu-thread') {
        V.title = 'Votre processeur limite votre carte graphique';
        V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, le processeur était au maximum ${sharePct} du temps. La carte graphique n\u2019a alors été utilisée qu\u2019à ${F.pct(gpuWaiting)} : elle attendait le processeur.${fpsGain != null && fpsGain >= 8 ? ` Avec un processeur plus rapide, vous pourriez gagner jusqu\u2019à environ ${fpsGain} % d\u2019images par seconde.` : ''}`;
        V.expert = `${verdictId === 'cpu-thread' ? 'Limitation par le thread principal' : 'Tous les cœurs saturés'} : ${sharePct} des secondes actives. Cœur le plus chargé p50 ${F.pct(st.hot && st.hot.p50)}, CPU total ${F.pct(st.cpu && st.cpu.avg)}, GPU pendant ces secondes ${F.pct(gpuWaiting)} (${cpuName} / ${gpuModel}). Gain FPS borne haute ≈ 95/GPU − 1 = ${fpsGain != null ? `${fpsGain} %` : 'n/d'}.`;
        V.severity = 'warning';
      } else {
        V.title = 'Le processeur travaille à fond : c\u2019est lui qui fixe la vitesse';
        V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, tous les cœurs du processeur étaient occupés ${sharePct} du temps. Pour ce type de tâche (rendu, encodage, compilation), c\u2019est normal : plus de cœurs ou un processeur plus récent iraient plus vite.`;
        V.expert = `CPU total moyen ${F.pct(st.cpu && st.cpu.avg)}, p95 ${F.pct(st.cpu && st.cpu.p95)} ; charge multi-thread.`;
        V.severity = 'info';
      }
    } else if (verdictId === 'cooling') {
      V.title = 'La chaleur ralentit votre processeur';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, le processeur a dû baisser sa vitesse ${sharePct} du temps parce qu\u2019il était trop chaud (jusqu\u2019à ${F.temp(st.temp && st.temp.max)}). Il ne tournait qu\u2019à ${F.pct(whenLabel('cooling', (s) => s.perf) ? whenLabel('cooling', (s) => s.perf).avg : null)} de sa fréquence normale.`;
      V.expert = `Fréquence effective moyenne ${F.pct(st.perf && st.perf.avg)} de la fréquence de base ; température p95 ${F.temp(st.temp && st.temp.p95)}. Throttling thermique.`;
      V.severity = 'warning';
    } else if (verdictId === 'power') {
      V.title = 'Le processeur est bridé par l\u2019économie d\u2019énergie';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, le processeur tournait en dessous de sa fréquence normale (${F.pct(st.perf && st.perf.avg)} en moyenne) sans être chaud : c\u2019est le mode d\u2019alimentation ou la batterie qui le limite.`;
      V.expert = `Fréquence effective ${F.pct(st.perf && st.perf.avg)} de la base, température moyenne ${F.temp(st.temp && st.temp.avg)} : limite de puissance (plan d\u2019alimentation, mode batterie, PL1).`;
      V.severity = 'warning';
    } else if (verdictId === 'gpu') {
      V.title = 'C\u2019est la carte graphique qui fixe vos performances';
      const margin = cpuMargin == null ? null : (cpuMargin < 65 ? 'beaucoup de marge' : cpuMargin < 85 ? 'un peu de marge' : 'presque plus de marge');
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, la carte graphique était utilisée à fond ${sharePct} du temps. C\u2019est la situation idéale en jeu : votre matériel est bien exploité.${margin ? ` Le processeur avait ${margin}.` : ''}`;
      V.expert = `GPU ≥ ${T.gpuBound} % sur ${sharePct} des secondes actives (moyenne ${F.pct(st.gpu && st.gpu.avg)}). Cœur le plus chargé pendant ces secondes : p50 ${F.pct(cpuMargin)}.${st.gpuPow && st.gpuPow.p50 >= 97 ? ' Carte à sa limite de puissance.' : ''}`;
      V.severity = 'ok';
      res.cpuMargin = cpuMargin;
    } else if (verdictId === 'vram') {
      V.title = 'La mémoire de la carte graphique est pleine';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, la mémoire vidéo était pleine ${sharePct} du temps (jusqu\u2019à ${F.bytes(st.vramUsed && st.vramUsed.max)}). Le jeu doit alors aller chercher ses textures dans la mémoire vive, ce qui provoque des saccades.`;
      V.expert = `VRAM ≥ ${T.vramFull} % (max ${F.pct(st.vram && st.vram.max)}, ${F.bytes(st.vramUsed && st.vramUsed.max)}).`;
      V.severity = 'warning';
    } else if (verdictId === 'ram') {
      V.title = 'La mémoire vive est pleine';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, la mémoire vive était saturée ${sharePct} du temps (${F.pct(st.ram && st.ram.max)} au plus haut). Windows a dû utiliser le disque à la place, ce qui ralentit tout.`;
      V.expert = `RAM p95 ${F.pct(st.ram && st.ram.p95)}, pages lues depuis le disque p95 ${F.num(st.faults && st.faults.p95)} /s.`;
      V.severity = 'warning';
    } else if (verdictId === 'disk') {
      const dl = active.map((s) => s.disk && s.disk.letters).filter(Boolean);
      const letters = dl.length ? dl.sort((a, b) => dl.filter((x) => x === b).length - dl.filter((x) => x === a).length)[0] : '';
      V.title = `Le disque ${letters} ne suit pas`;
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, le disque ${letters} était occupé à 100 % ${sharePct} du temps : les autres composants l\u2019attendaient.`;
      V.expert = `Activité disque ≥ ${T.diskBusy} %, latence moyenne ${F.num(st.diskLat && st.diskLat.avg, 1)} ms.`;
      V.severity = 'warning';
      res.diskLetters = letters;
    } else if (verdictId === 'none') {
      V.title = 'Aucun composant n\u2019a été saturé';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, ni le processeur ni la carte graphique n\u2019étaient au maximum. Soit la tâche n\u2019était pas exigeante, soit le jeu limite lui-même ses images par seconde (V-Sync ou plafond d\u2019images).`;
      V.expert = `GPU moyen ${F.pct(gpuAvg)}, cœur le plus chargé moyen ${F.pct(st.hot && st.hot.avg)}, CPU total ${F.pct(st.cpu && st.cpu.avg)}. Probable limite de FPS, V-Sync ou charge légère.`;
      V.severity = 'ok';
    } else {
      const top2 = limiting.slice(0, 2).map(([l, v]) => `${LABELS[l].name.toLowerCase()} (${F.pct(v * 100)})`);
      V.title = 'Pas de goulot unique';
      V.text = `${appTxt.charAt(0).toUpperCase() + appTxt.slice(1)}, le composant limitant changeait selon les moments : ${top2.join(' puis ')}. Votre configuration est plutôt équilibrée pour cet usage.`;
      V.expert = `Parts : ${Object.entries(shares).sort((a, b) => b[1] - a[1]).map(([l, v]) => `${l} ${F.pct(v * 100)}`).join(', ')}.`;
      V.severity = 'ok';
    }
    // Limitant secondaire, s'il pèse au moins 15 % du temps
    const second = limiting.find(([l, v]) => v >= 0.15 && LABELS[l].segment !== (LABELS[verdictId] ? LABELS[verdictId].segment : null));
    if (second && LABELS[verdictId]) {
      res.secondary = { label: second[0], share: second[1] };
      V.text += ` En second : ${LABELS[second[0]].name.toLowerCase()} (${F.pct(second[1] * 100)} du temps).`;
    }
    res.verdict = V;
    res.fpsGain = fpsGain;
    res.gpuWaiting = gpuWaiting;

    // Graphique intégré utilisé à la place de la carte dédiée
    const hasDgpu = (snap && snap.gpus || []).some((g) => !g.integrated);
    const igpuInstead = hasDgpu && active.filter((s) => s.igpu != null && s.igpu >= 50 && (s.gpu == null || s.gpu <= 15)).length >= active.length * 0.5;
    res.igpuInstead = igpuInstead;
    const pcieSamples = active.map((s) => s.pcie).filter((p) => p && p.w && p.wMax);
    res.pcie = pcieSamples.length ? pcieSamples[pcieSamples.length - 1] : null;

    // Numéros clés
    res.numbers = [
      { label: 'Carte graphique', value: F.pct(gpuAvg), hint: 'utilisation moyenne' },
      { label: 'Cœur le plus chargé', value: F.pct(st.hot && st.hot.avg), hint: 'processeur' },
      { label: 'Processeur total', value: F.pct(st.cpu && st.cpu.avg), hint: 'tous les cœurs' },
      { label: 'Mémoire vive', value: F.pct(st.ram && st.ram.max), hint: 'au plus haut' },
    ];
    if (st.vram) res.numbers.push({ label: 'Mémoire vidéo', value: F.pct(st.vram.max), hint: 'au plus haut' });
    if (st.temp) res.numbers.push({ label: 'Température CPU', value: F.temp(st.temp.max), hint: 'maximum' });

    // Comparaison avec une mesure précédente de la même application
    const prev = (history || []).filter((h) => h.id !== res.id && h.app && app && h.app.toLowerCase() === app.toLowerCase() && h.startedAt < res.startedAt)
      .sort((a, b) => b.startedAt - a.startedAt)[0];
    if (prev) {
      res.compare = {
        at: prev.startedAt,
        rows: [
          ['Carte graphique', prev.gpuAvg, gpuAvg],
          ['Cœur le plus chargé', prev.hotAvg, st.hot && st.hot.avg],
          ['Mémoire vive (max)', prev.ramMax, st.ram && st.ram.max],
          ['Température CPU (max)', prev.tempMax, st.temp && st.temp.max],
        ].filter((r) => r[1] != null && r[2] != null),
        verdictBefore: prev.title,
      };
    }

    res.recommendations = recommend(res, snap, analysis, platform);
    res.summary = { id: res.id, startedAt: res.startedAt, duration: res.duration, app, kind, main: verdictId, title: V.title,
      gpuAvg: gpuAvg != null ? round(gpuAvg) : null, hotAvg: st.hot ? round(st.hot.avg) : null, cpuAvg: st.cpu ? round(st.cpu.avg) : null,
      ramMax: st.ram ? round(st.ram.max) : null, tempMax: st.temp ? round(st.temp.max) : null, severity: V.severity };
    res.ok = true;
    return res;
  }

  // ---------------------------------------------------------------------------
  // Recommandations : du gratuit à l'achat, selon le goulot mesuré
  // ---------------------------------------------------------------------------
  function recommend(res, snap, analysis, platform) {
    const recs = [];
    const add = (r) => { if (!recs.some((x) => x.id === r.id)) recs.push(r); };
    const config = analyzeConfig(snap, analysis);
    const has = (id) => config.find((c) => c.id === id);
    const main = res.main;
    const st = res.stats;
    const cpuSide = ['cpu-thread', 'cpu', 'cooling', 'power'].includes(main);
    const game = res.app && res.app.kind === 'game';
    const laptop = platform === 'laptop';

    if (res.igpuInstead) {
      add({ id: 'igpu', kind: 'free', impact: 'fort', title: 'Le jeu tourne sur le graphique intégré',
        text: laptop
          ? 'Votre carte graphique dédiée est restée presque inactive. Dans Paramètres, Affichage, Graphiques, choisissez « Hautes performances » pour ce jeu.'
          : 'Votre carte graphique dédiée est restée presque inactive : l\u2019écran est probablement branché sur la carte mère. Branchez le câble de l\u2019écran sur la carte graphique (les prises situées plus bas, à l\u2019arrière du PC).',
        tool: laptop ? 'graphics' : null });
    }
    if (res.pcie && res.pcie.w < res.pcie.wMax) {
      add({ id: 'pcie', kind: 'free', impact: res.pcie.w <= 4 ? 'fort' : 'moyen', title: `Carte graphique branchée en x${res.pcie.w} au lieu de x${res.pcie.wMax}`,
        text: 'Déplacez-la dans le premier emplacement PCIe long, le plus proche du processeur.' });
    }
    const pc = has('power-plan');
    if (pc) add({ id: 'power-plan', kind: 'free', impact: 'fort', title: pc.title, text: pc.text, tool: 'power' });
    if (main === 'power' && !pc) {
      add({ id: 'power-mode', kind: 'free', impact: 'fort', title: laptop ? 'Branchez le chargeur et passez en mode performances' : 'Passez en mode d\u2019alimentation performances',
        text: laptop ? 'Sur batterie ou en mode économie, le processeur est bridé. Branchez le chargeur, puis dans Paramètres, Alimentation, choisissez « Performances optimales ». Certains portables ont aussi un mode performances dans le logiciel du fabricant.'
          : 'Dans Paramètres, Système, Alimentation, choisissez « Performances optimales ».', tool: 'power' });
    }

    if (cpuSide || main === 'mixed') {
      const xmp = has('xmp');
      if (xmp) add({ id: 'xmp', kind: 'free', impact: 'moyen', title: xmp.title, text: xmp.text, tool: 'firmware' });
      const sc = has('single-channel');
      if (sc) add({ id: 'single-channel', kind: 'buy', impact: sc.impact, title: 'Ajoutez une deuxième barrette identique', text: sc.text });
      if (res.background && res.background.length) {
        add({ id: 'background', kind: 'free', impact: res.background[0].cpu >= 10 ? 'moyen' : 'faible', title: 'Fermez les programmes en arrière-plan',
          text: `Pendant la mesure, ${res.background.map((p) => `${p.name} (${F.pct(p.cpu)})`).join(', ')} utilisaient aussi le processeur. Fermez-les pendant que vous jouez.`, tool: 'taskmgr' });
      }
      const cool = has('cooling');
      if (main === 'cooling' || cool) {
        add({ id: 'cooling', kind: 'free', impact: main === 'cooling' ? 'fort' : 'moyen', title: 'Refroidissez mieux le processeur',
          text: laptop ? 'Dépoussiérez les grilles, posez le portable sur une surface dure (pas sur un lit ou un coussin) et, si besoin, utilisez un support ventilé.'
            : 'Dépoussiérez le radiateur et les ventilateurs, vérifiez qu\u2019ils tournent tous. Sur un PC de plus de 4 ans, faites remplacer la pâte thermique.' });
        if (!laptop && main === 'cooling') add({ id: 'cooler', kind: 'buy', impact: 'moyen', title: 'Un meilleur ventirad', text: 'Si le processeur reste trop chaud après nettoyage, un ventirad plus efficace (ou un watercooling) lui permettra de garder sa pleine vitesse.' });
      }
      if (game && main !== 'cooling' && main !== 'power') {
        add({ id: 'raise-settings', kind: 'settings', impact: 'moyen', title: 'Augmentez la qualité graphique sans crainte',
          text: `La carte graphique a de la marge (${F.pct(res.gpuWaiting)} d\u2019utilisation). Monter la résolution, l\u2019anticrénelage ou les détails ne vous fera presque pas perdre d\u2019images : autant en profiter. À l\u2019inverse, baisser les graphismes ne vous en fera pas gagner.` });
        add({ id: 'frame-gen', kind: 'settings', impact: 'moyen', title: 'Activez la génération d\u2019images si le jeu la propose',
          text: 'DLSS Frame Generation (NVIDIA) ou FSR 3 Frame Generation (AMD) fabriquent des images intermédiaires avec la carte graphique : c\u2019est le réglage qui aide le plus quand le processeur limite.' });
        add({ id: 'cpu-settings', kind: 'settings', impact: 'faible', title: 'Baissez les réglages qui chargent le processeur',
          text: 'Distance d\u2019affichage, densité de foule, qualité de la physique et des ombres lointaines dépendent surtout du processeur.' });
      }
      if (main === 'cpu-thread' || main === 'cpu') {
        add({ id: 'cpu-upgrade', kind: 'buy', impact: 'fort', title: laptop ? 'Le processeur ne se change pas sur un portable' : 'Changer de processeur',
          text: `${CPU_UPGRADE[platform] || CPU_UPGRADE.unknown}${game ? ' Changer de carte graphique, en revanche, n\u2019apporterait presque rien tant que le processeur limite.' : ''}` });
      }
    }

    if (main === 'gpu') {
      if (game) {
        add({ id: 'upscaling', kind: 'settings', impact: 'fort', title: 'Activez DLSS, FSR ou XeSS en mode « Qualité »',
          text: 'Le jeu calcule l\u2019image dans une résolution plus basse puis l\u2019agrandit intelligemment : souvent 30 à 50 % d\u2019images en plus pour une perte de netteté minime.' });
        add({ id: 'lower-gpu-settings', kind: 'settings', impact: 'moyen', title: 'Baissez les réglages les plus lourds pour la carte graphique',
          text: 'Ray tracing, ombres en ultra, occlusion ambiante et résolution sont les plus gourmands. Les passer d\u2019« Ultra » à « Élevé » se voit à peine.' });
      }
      const margin = res.cpuMargin;
      add({ id: 'gpu-upgrade', kind: 'buy', impact: margin != null && margin >= 85 ? 'faible' : 'fort', title: 'Changer de carte graphique',
        text: margin == null ? 'Une carte graphique plus puissante augmentera directement vos images par seconde. Vérifiez que votre alimentation a la puissance et les câbles nécessaires.'
          : margin < 65 ? 'Votre processeur a beaucoup de marge : il saura exploiter une carte graphique nettement plus puissante. Vérifiez que votre alimentation a la puissance et les câbles nécessaires.'
            : margin < 85 ? 'Votre processeur a encore un peu de marge : une carte graphique d\u2019une gamme au-dessus sera bien exploitée, au-delà le processeur deviendra la limite.'
              : 'Votre processeur est lui aussi proche de sa limite : une nouvelle carte graphique seule apporterait peu. Il faudrait changer les deux.' });
      if (st.vram && st.vram.max >= 85) add({ id: 'vram-soon', kind: 'buy', impact: 'moyen', title: 'Visez au moins 12 Go de mémoire vidéo', text: `La mémoire vidéo est montée à ${F.pct(st.vram.max)}. Pour votre prochaine carte, 12 à 16 Go évitent les saccades dans les jeux récents.` });
    }

    if (main === 'vram') {
      add({ id: 'textures', kind: 'settings', impact: 'fort', title: 'Baissez la qualité des textures d\u2019un cran', text: 'C\u2019est le réglage qui occupe le plus la mémoire vidéo. Désactiver le ray tracing et les packs de textures haute résolution aide aussi.' });
      add({ id: 'upscaling-vram', kind: 'settings', impact: 'moyen', title: 'Activez DLSS, FSR ou XeSS', text: 'Calculer l\u2019image en plus basse résolution réduit aussi la mémoire vidéo nécessaire.' });
      add({ id: 'vram-upgrade', kind: 'buy', impact: 'fort', title: 'Une carte graphique avec plus de mémoire vidéo', text: 'Pour les jeux récents, visez 12 Go au minimum, 16 Go pour être tranquille.' });
    }

    if (main === 'ram') {
      const mem = (snap && snap.mem) || {};
      const installed = (mem.layout || []).reduce((s, m) => s + (m.size || 0), 0) || mem.total || 0;
      const target = installed < 15 * 1024 ** 3 ? 16 : installed < 31 * 1024 ** 3 ? 32 : 64;
      add({ id: 'close-apps', kind: 'free', impact: 'moyen', title: 'Fermez les programmes gourmands en mémoire', text: 'Navigateur avec beaucoup d\u2019onglets, Teams, Discord, lanceurs de jeux : chacun prend de la mémoire, même en arrière-plan.', tool: 'taskmgr' });
      const single = has('single-channel');
      const mod = (mem.layout || []).find((m) => m.size > 0);
      if (single && mod && Math.round((installed * 2) / 1024 ** 3) >= target) {
        add({ id: 'ram-upgrade', kind: 'buy', impact: 'fort', title: `Ajoutez une barrette identique de ${F.bytes(mod.size, 0)}`,
          text: `Vous passez à ${F.bytes(installed * 2, 0)} et en double canal : plus de place et deux fois plus de bande passante, deux gains d\u2019un coup. Prenez le même type${mod.type ? ` (${mod.type}${mod.clock ? ` ${mod.clock} MT/s` : ''})` : ''}.${laptop ? ' Sur un portable, vérifiez d\u2019abord qu\u2019un emplacement est libre et accessible.' : ''}` });
        recs.push({ id: 'single-channel', hidden: true });
      } else {
        add({ id: 'ram-upgrade', kind: 'buy', impact: 'fort', title: `Passez à ${target} Go de mémoire`,
          text: laptop ? 'Vérifiez d\u2019abord sur le site du fabricant si la mémoire de votre portable peut être changée (elle est parfois soudée).' : 'Achetez de préférence un kit de deux barrettes identiques, du même type et de la même vitesse que celles déjà installées.' });
      }
    }

    if (main === 'disk') {
      add({ id: 'ssd', kind: 'buy', impact: 'fort', title: 'Passez sur un SSD',
        text: `Installez ${res.diskLetters && /c:/i.test(res.diskLetters) ? 'Windows' : 'vos jeux et programmes'} sur un SSD. Un SSD NVMe se branche directement sur la carte mère si elle a un emplacement M.2.` });
      add({ id: 'disk-health', kind: 'free', impact: 'faible', title: 'Vérifiez la santé de ce disque', text: 'Un disque qui commence à faiblir devient lent avant de tomber en panne. Regardez sa fiche dans la vue d\u2019ensemble.' });
    }

    if (main === 'none' && game) {
      add({ id: 'uncap', kind: 'settings', impact: 'faible', title: 'Vous voulez plus d\u2019images par seconde ?', text: 'Désactivez la synchronisation verticale (V-Sync) ou relevez la limite d\u2019images dans le jeu. Sinon, rien à changer : votre PC n\u2019est pas à sa limite.' });
    }

    // Limitant secondaire : on ajoute sa piste principale
    const sec = res.secondary && res.secondary.label;
    if (sec === 'cooling' && !recs.some((r) => r.id === 'cooling')) {
      add({ id: 'cooling', kind: 'free', impact: 'moyen', title: 'Refroidissez mieux le processeur',
        text: laptop ? 'Dépoussiérez les grilles, posez le portable sur une surface dure (pas sur un lit ou un coussin) et, si besoin, utilisez un support ventilé.'
          : 'Dépoussiérez le radiateur et les ventilateurs, vérifiez qu\u2019ils tournent tous.' });
    }
    if ((sec === 'cpu-thread' || sec === 'cpu') && has('xmp')) add({ id: 'xmp', kind: 'free', impact: 'moyen', title: has('xmp').title, text: has('xmp').text, tool: 'firmware' });

    // Problèmes de configuration : réglages gratuits utiles, et achats seulement s'ils pèsent fort
    for (const c of config) {
      if (recs.some((r) => r.id === c.id)) continue;
      if ((c.kind === 'free' && c.impact !== 'faible') || c.impact === 'fort') add({ id: c.id, kind: c.kind, impact: c.impact, title: c.title, text: c.text, tool: c.tool });
    }
    const visible = recs.filter((r) => !r.hidden);
    recs.length = 0;
    recs.push(...visible);
    const kOrder = { free: 0, settings: 1, buy: 2 };
    const iOrder = { fort: 0, moyen: 1, faible: 2 };
    return recs.sort((a, b) => kOrder[a.kind] - kOrder[b.kind] || iOrder[a.impact] - iOrder[b.impact]);
  }

  // Classement en direct (dernières secondes) pour l'entonnoir pendant la mesure
  function liveShares(samples) {
    const recent = samples.slice(-15);
    const shares = {};
    let n = 0;
    for (const s of recent) {
      const l = classify(s);
      if (l === 'idle') continue;
      n++;
      const seg = LABELS[l] && LABELS[l].segment;
      if (seg) shares[seg] = (shares[seg] || 0) + 1;
    }
    for (const k of Object.keys(shares)) shares[k] /= n || 1;
    return { shares, active: n, current: recent.length ? classify(recent[recent.length - 1]) : 'idle' };
  }

  return { classify, analyzeSession, analyzeConfig, liveShares, platformOf, LABELS, SEGMENTS, THRESHOLDS: T };
});
