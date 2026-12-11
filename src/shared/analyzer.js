// Moteur de diagnostic : transforme un snapshot matériel en composants, problèmes et journaux.
// Partagé entre le processus principal (Electron) et l'interface (mode aperçu navigateur).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./format'));
  else root.NyxAnalyzer = factory(root.NyxFormat);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  const DAY = 86400000;
  const RANK = { ok: 0, unknown: 0, info: 1, warning: 2, critical: 3 };

  const T = {
    cpuWarn: 85, cpuCrit: 95, cpuIdleHot: 70,
    gpuWarn: 85, gpuCrit: 95,
    ramWarn: 85, ramCrit: 95,
    loadWarn: 90,
    diskTempWarn: 60, diskTempCrit: 70,
    wearWarn: 80, wearCrit: 95,
    battWarn: 40, battCrit: 60,
    stabilityWarn: 5, stabilityCrit: 3,
    latencyWarn: 150,
    wifiWarn: 40, wifiCrit: 20,
  };

  // -------------------------------------------------------------------------
  // Fiches composants : textes pour débutants
  // -------------------------------------------------------------------------
  const INFO = {
    cpu: { name: 'Processeur', what: 'Le processeur est le cerveau du PC : il fait tous les calculs. S\u2019il chauffe trop, il ralentit pour se protéger, et le PC devient lent.' },
    cooling: { name: 'Refroidissement', what: 'Les ventilateurs et le radiateur évacuent la chaleur des composants. De la poussière ou un ventilateur bloqué suffisent à provoquer une surchauffe.' },
    ram: { name: 'Mémoire vive', what: 'La mémoire vive (RAM) est l\u2019espace de travail du PC : chaque programme ouvert y prend de la place. Quand elle est pleine, tout ralentit.' },
    gpu: { name: 'Carte graphique', what: 'La carte graphique fabrique l\u2019image affichée à l\u2019écran. Elle travaille surtout dans les jeux, la vidéo et la 3D.' },
    mobo: { name: 'Carte mère', what: 'La carte mère relie tous les composants entre eux. Son logiciel de démarrage s\u2019appelle le BIOS (ou UEFI).' },
    disk: { name: 'Disque', what: 'Le disque garde vos fichiers, vos programmes et Windows. Un disque qui s\u2019use ou se remplit peut ralentir le PC ou faire perdre des données.' },
    psu: { name: 'Alimentation', what: 'L\u2019alimentation transforme le courant de la prise pour tous les composants. Si elle faiblit, le PC peut s\u2019éteindre d\u2019un coup. Elle ne peut pas être mesurée directement : Nyx la surveille à travers les arrêts brutaux.' },
    net: { name: 'Réseau', what: 'La carte réseau relie le PC à votre box, par câble (Ethernet) ou sans fil (Wi\u2011Fi).' },
    battery: { name: 'Batterie', what: 'La batterie alimente le portable sans prise. Elle s\u2019use avec les recharges et tient de moins en moins longtemps.' },
    periph: { name: 'Périphériques', what: 'Clés USB, son, Bluetooth, webcam\u2026 Chaque périphérique a besoin d\u2019un pilote, un petit logiciel qui le fait fonctionner.' },
    os: { name: 'Système', what: 'Windows et ses pilotes. Les plantages, écrans bleus et services en panne apparaissent ici.' },
  };

  const PNP_CODES = {
    1: 'Le périphérique n\u2019est pas configuré correctement',
    3: 'Le pilote est peut-être endommagé',
    10: 'Le périphérique ne peut pas démarrer',
    12: 'Conflit de ressources avec un autre périphérique',
    14: 'Un redémarrage est nécessaire',
    18: 'Les pilotes doivent être réinstallés',
    19: 'Configuration endommagée dans le registre',
    21: 'Windows est en train de retirer ce périphérique',
    22: 'Le périphérique est désactivé',
    24: 'Le périphérique est absent ou ne fonctionne pas',
    28: 'Aucun pilote n\u2019est installé',
    29: 'Le périphérique est désactivé dans le BIOS',
    31: 'Le périphérique ne fonctionne pas correctement',
    32: 'Le pilote est désactivé',
    37: 'Le pilote n\u2019a pas pu s\u2019initialiser',
    39: 'Le pilote est manquant ou endommagé',
    43: 'Le périphérique a signalé un problème et a été arrêté (code 43)',
    48: 'Le pilote a été bloqué car il pose problème',
    52: 'La signature du pilote n\u2019a pas pu être vérifiée',
  };

  // -------------------------------------------------------------------------
  // Classification des événements Windows (et Linux)
  // -------------------------------------------------------------------------
  const RULES = [
    { key: 'unexpected-shutdown', comp: 'psu', test: (e) => e.provider === 'Microsoft-Windows-Kernel-Power' && e.id === 41,
      title: 'Arrêt brutal du PC', explain: 'Le PC s\u2019est éteint ou a redémarré sans arrêt normal : coupure de courant, alimentation qui faiblit, surchauffe ou plantage complet.' },
    { key: 'unexpected-shutdown', comp: 'psu', test: (e) => e.provider === 'EventLog' && e.id === 6008,
      title: 'Arrêt précédent inattendu', explain: 'Windows a constaté au démarrage que l\u2019arrêt précédent n\u2019était pas normal.' },
    { key: 'bsod', comp: 'os', test: (e) => /WER-SystemErrorReporting/i.test(e.provider) && e.id === 1001,
      title: 'Écran bleu (plantage de Windows)', explain: 'Windows a planté avec un écran bleu. Le code d\u2019erreur (BugCheck) indique souvent le coupable : pilote, mémoire, disque\u2026' },
    { key: 'whea', comp: 'whea', test: (e) => e.provider === 'Microsoft-Windows-WHEA-Logger',
      title: 'Erreur matérielle signalée', explain: 'Le matériel lui-même a signalé une erreur au système (processeur, mémoire ou bus PCI Express).' },
    { key: 'throttle', comp: 'cpu', test: (e) => e.provider === 'Microsoft-Windows-Kernel-Processor-Power' && e.id === 37,
      title: 'Processeur bridé', explain: 'Le firmware a limité la vitesse du processeur, le plus souvent à cause de la chaleur ou d\u2019une limite d\u2019alimentation.' },
    { key: 'low-memory', comp: 'ram', test: (e) => e.provider === 'Microsoft-Windows-Resource-Exhaustion-Detector',
      title: 'Mémoire insuffisante', explain: 'Windows a manqué de mémoire et a dû ralentir ou fermer des programmes.' },
    { key: 'bad-block', comp: 'disk', test: (e) => e.provider === 'disk' && e.id === 7,
      title: 'Secteur défectueux sur un disque', explain: 'Une zone du disque ne peut plus être lue correctement. C\u2019est souvent le signe d\u2019un disque qui commence à lâcher.' },
    { key: 'disk-controller', comp: 'disk', test: (e) => e.provider === 'disk' && e.id === 11,
      title: 'Erreur du contrôleur de disque', explain: 'La communication avec le disque a échoué. Cause possible : câble, port, ou disque fatigué.' },
    { key: 'paging-error', comp: 'disk', test: (e) => e.provider === 'disk' && e.id === 51,
      title: 'Erreur d\u2019écriture sur le disque', explain: 'Une erreur s\u2019est produite pendant que Windows échangeait des données avec le disque.' },
    { key: 'io-retry', comp: 'disk', test: (e) => e.provider === 'disk' && e.id === 153,
      title: 'Lecture du disque réessayée', explain: 'Windows a dû refaire une lecture ou une écriture sur le disque. Quelques cas sont sans gravité, beaucoup annoncent un souci.' },
    { key: 'disk-reset', comp: 'disk', test: (e) => /stornvme|storahci|iastor|stornvm/i.test(e.provider) && e.id === 129,
      title: 'Le disque a cessé de répondre', explain: 'Le disque n\u2019a pas répondu à temps et Windows a dû le réinitialiser. Le PC peut se figer quelques secondes.' },
    // Ntfs 98 est écrit à chaque montage d'un volume : le plus souvent « Le volume C: est sain ».
    // Ce message (niveau Information) prouve au contraire que le volume va bien.
    { key: 'fs-healthy', comp: 'disk', test: (e) => /ntfs/i.test(e.provider) && e.id === 98 && (e.level === 0 || e.level >= 4 || HEALTHY_TEXT.test(e.message)),
      title: 'Volume vérifié : sain', explain: 'Windows a contrôlé ce volume en le montant (au démarrage par exemple) et n\u2019y a trouvé aucune erreur. C\u2019est un message normal.' },
    { key: 'fs-healthy', comp: 'disk', test: (e) => (e.provider === 'Chkdsk' || (e.provider === 'Wininit' && e.id === 1001)) && CHKDSK_OK.test(e.message) && !CHKDSK_FAIL.test(e.message),
      title: 'Vérification du disque terminée', explain: 'Une vérification du disque (chkdsk) s\u2019est terminée : les erreurs éventuelles ont été corrigées.' },
    { key: 'fs-check', comp: 'disk', test: (e) => e.provider === 'Chkdsk' || (e.provider === 'Wininit' && e.id === 1001),
      title: 'Résultat d\u2019une vérification du disque', explain: 'Compte rendu de chkdsk. Lisez le message pour savoir si des erreurs restent à corriger.' },
    { key: 'fs-corruption', comp: 'disk', test: (e) => /ntfs/i.test(e.provider) && (e.id === 55 || e.id === 98) && e.level >= 1 && e.level <= 3,
      title: 'Système de fichiers endommagé', explain: 'L\u2019organisation des fichiers sur le disque contient des erreurs. Une vérification du disque est recommandée.' },
    { key: 'tdr', comp: 'gpu', test: (e) => e.provider === 'Display' && e.id === 4101,
      title: 'Le pilote graphique a planté puis redémarré', explain: 'L\u2019écran a pu devenir noir quelques secondes : le pilote de la carte graphique a cessé de répondre et Windows l\u2019a relancé.' },
    { key: 'gpu-driver', comp: 'gpu', test: (e) => /nvlddmkm|amdkmdag|amdwddmg|igfx|amdkmpfd/i.test(e.provider),
      title: 'Erreur du pilote graphique', explain: 'Le pilote de la carte graphique a signalé une erreur.' },
    { key: 'net-driver', comp: 'net', test: (e) => /netwtw|netwbw|e1[dri]|rt640|rtux|rtwlan|athw|qcamain|mrvl|b57nd|ndis|e2f/i.test(e.provider),
      title: 'Erreur de la carte réseau', explain: 'Le pilote de la carte réseau a signalé une erreur : coupures ou lenteurs possibles.' },
    { key: 'ip-conflict', comp: 'net', test: (e) => e.provider === 'Tcpip' && e.id === 4199,
      title: 'Conflit d\u2019adresse IP', explain: 'Un autre appareil du réseau utilise la même adresse IP que ce PC.' },
    { key: 'driver-load', comp: 'periph', test: (e) => e.provider === 'Microsoft-Windows-Kernel-PnP' && (e.id === 219 || e.id === 411),
      title: 'Un pilote n\u2019a pas pu se charger', explain: 'Un périphérique n\u2019a pas démarré au lancement de Windows.' },
    { key: 'service-fail', comp: 'os', test: (e) => e.provider === 'Service Control Manager',
      title: 'Un service Windows a échoué', explain: 'Un service (programme qui tourne en arrière-plan) n\u2019a pas démarré ou s\u2019est arrêté.' },
    { key: 'app-crash', comp: 'os', test: (e) => e.provider === 'Application Error' && e.id === 1000,
      title: 'Un programme s\u2019est fermé brutalement', explain: 'Un programme a planté. Si c\u2019est toujours le même, le problème vient sans doute de lui et pas du matériel.' },
    { key: 'app-hang', comp: 'os', test: (e) => e.provider === 'Application Hang',
      title: 'Un programme a cessé de répondre', explain: 'Un programme s\u2019est figé et a dû être fermé.' },
    { key: 'wu-fail', comp: 'os', test: (e) => /WindowsUpdateClient/i.test(e.provider || '') && e.id === 20,
      title: 'Échec d\u2019une mise à jour Windows', explain: 'Windows Update n\u2019a pas réussi à installer une mise à jour. Si l\u2019échec revient à chaque tentative, ses dossiers de travail sont peut-être abîmés.' },
    { key: 'ignore', comp: null, test: (e) => e.provider === 'Microsoft-Windows-DistributedCOM' && e.id === 10016 },
    // Linux (journal systemd / noyau)
    { key: 'disk-io', comp: 'disk', test: (e) => e.log === 'kernel' && /i\/o error|blk_update_request|failed command|nvme.*timeout|medium error|uncorrectable/i.test(e.message),
      title: 'Erreur d\u2019entrée-sortie disque', explain: 'Le noyau n\u2019a pas pu lire ou écrire sur un disque.' },
    { key: 'oom', comp: 'ram', test: (e) => /out of memory|oom-kill|oom_reaper/i.test(e.message),
      title: 'Mémoire épuisée', explain: 'Le système a manqué de mémoire et a arrêté un programme.' },
    { key: 'mce', comp: 'cpu', test: (e) => /machine check|mce:|hardware error/i.test(e.message),
      title: 'Erreur matérielle (MCE)', explain: 'Le processeur a signalé une erreur matérielle.' },
    { key: 'throttle', comp: 'cpu', test: (e) => /temperature above threshold|cpu clock throttled|thermal/i.test(e.message),
      title: 'Processeur bridé', explain: 'Le processeur a été ralenti à cause de la température.' },
    { key: 'gpu-driver', comp: 'gpu', test: (e) => /nvrm: xid|amdgpu.*(timeout|hang)|i915.*(hang|reset)|gpu hang/i.test(e.message),
      title: 'Erreur du pilote graphique', explain: 'Le pilote graphique a signalé un blocage.' },
  ];

  const LEVELS = { 0: 'info', 1: 'critical', 2: 'error', 3: 'warning', 4: 'info', 5: 'info' };
  const HEALTHY_TEXT = /est sain|is healthy|aucune action n|no action is needed/i;
  const CHKDSK_OK = /aucun probl|found no problems|no further action|a corrig|made corrections|corrected/i;
  const CHKDSK_FAIL = /impossible|cannot|unable|ne peut pas|n\u2019a pas pu|n'a pas pu/i;

  // Identifiants de volume présents dans un message : lettre (C:) et nom noyau (HarddiskVolume3)
  function volumeKeys(msg) {
    const s = String(msg || '');
    const keys = [];
    const hv = s.match(/HarddiskVolume(\d+)/i);
    if (hv) keys.push(`hv${hv[1]}`);
    const letter = s.match(/(?:^|[\s(«"])([A-Z]):(?![\\/\w])/);
    if (letter) keys.push(letter[1].toUpperCase());
    return keys;
  }

  // Outils Windows à ouvrir en un clic (identifiants autorisés côté processus principal)
  const TOOL_MAP = [
    [/-space-/, ['storage', 'cleanmgr']],
    [/^pnp-|-nodriver$|-pnp$|-tdr$|-driver$|-olddriver$|periph-driver/, ['devmgmt']],
    [/bsod|stability|crashes|services/, ['reliability', 'eventvwr']],
    [/ram-whea/, ['mdsched']],
    [/os-av-/, ['security']],
    [/^net-/, ['network']],
    [/cpu-load|ram-full/, ['taskmgr']],
    [/fs-corruption|readerr|failing|bad-block/, ['diskmgmt']],
    [/os-reboot|os-uptime|os-wu$/, ['update']],
    [/os-power-saver/, ['power']],
    [/^ram-speed$/, ['firmware']],
    [/psu-shutdown/, ['eventvwr']],
  ];

  // Vitesse nominale d'après la référence des kits « gaming » (profils XMP/EXPO).
  // Les barrettes standard (JEDEC) annoncent déjà leur vraie vitesse à Windows.
  const STD_SPEEDS = [1866, 2133, 2400, 2666, 2800, 2933, 3000, 3200, 3333, 3466, 3600, 3733, 3800, 4000, 4133, 4266, 4400, 4600, 4800, 5200, 5600, 6000, 6200, 6400, 6600, 6800, 7000, 7200, 7600, 8000, 8200, 8400];
  const TWO_DIGITS = { 18: 1866, 21: 2133, 24: 2400, 26: 2666, 28: 2800, 29: 2933, 30: 3000, 32: 3200, 33: 3333, 34: 3466, 36: 3600, 37: 3733, 38: 3800, 40: 4000, 41: 4133, 42: 4266, 44: 4400, 46: 4600, 48: 4800, 52: 5200, 56: 5600, 60: 6000, 62: 6200, 64: 6400, 66: 6600, 68: 6800, 70: 7000, 72: 7200, 76: 7600, 80: 8000, 82: 8200, 84: 8400 };
  function ratedFromPart(part) {
    const p = String(part || '').toUpperCase().replace(/\s+/g, '');
    if (!p) return null;
    const four = (v) => (STD_SPEEDS.includes(Number(v)) ? Number(v) : null);
    const two = (v) => TWO_DIGITS[Number(v)] || null;
    const rules = [
      [/^F[345]-(\d{4})/, four], // G.Skill : F4-3200C16D-16GVKB, F5-6000J3038F16GX2
      [/^CM[A-Z]*\d+GX[345]M\d[A-Z](\d{4})/, four], // Corsair : CMK16GX4M2E3200C16
      [/^(?:KF|HX)[345](\d{2})C/, two], // Kingston Fury / HyperX : KF432C16BB/8, KF556C40BBK2-32
      [/^KF(\d{4})C/, four], // Kingston Fury, nouveau format : KF3600C17D4/16GX
      [/^BL\d*K?\d+G(\d{2})C/, two], // Crucial Ballistix : BL2K8G32C16U4B
      [/^CP\d*K?\d+G(\d{2})C/, two], // Crucial Pro OC : CP2K16G60C36U5B
      [/(\d{4})HC\d{2}/, four], // TeamGroup : TF3D416G3200HC16F
      [/^PV[A-Z]*\d+G(\d{2})\dC/, two], // Patriot Viper : PVS416G320C6K
      [/^AX[45]U(\d{4})/, four], // ADATA XPG : AX4U320016G16A
    ];
    for (const [re, conv] of rules) {
      const m = p.match(re);
      if (m) return conv(m[1]);
    }
    return null;
  }
  // Certaines cartes mères donnent la fréquence en MHz (moitié des MT/s)
  function mts(v, type) {
    if (!v) return 0;
    if (/DDR4/.test(type || '') && v < 1500) return v * 2;
    if (/DDR5/.test(type || '') && v < 2900) return v * 2;
    return v;
  }

  function lastN(arr, n) { return (arr || []).slice(-n).filter((v) => v != null); }
  function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
  function worst(list) { return list.reduce((w, s) => (RANK[s] > RANK[w] ? s : w), 'ok'); }

  function systemDisk(snap) {
    const d = (snap.disks || []).find((x) => (x.volumes || []).some((v) => /^c:$/i.test(v.mount) || v.mount === '/'));
    return d || (snap.disks || [])[0] || null;
  }

  function diskFor(e, snap) {
    const disks = snap.disks || [];
    const m = String(e.message || '').match(/Harddisk(\d+)/i) || String(e.message || '').match(/\b(?:disque|disk)\s+(\d+)\b/i);
    if (m) { const d = disks.find((x) => String(x.index) === m[1]); if (d) return d.id; }
    const v = String(e.message || '').match(/\b([A-Z]):/);
    if (v) { const d = disks.find((x) => (x.volumes || []).some((vol) => String(vol.mount).toUpperCase() === `${v[1]}:`)); if (d) return d.id; }
    const sd = systemDisk(snap);
    return sd ? sd.id : null;
  }

  function wheaComponent(e) {
    const m = String(e.message || '');
    if (/memory|mémoire|dram|dimm/i.test(m)) return 'ram';
    if (/pci express|pcie|root port/i.test(m)) return 'mobo';
    return 'cpu';
  }

  function classify(e, snap) {
    const rule = RULES.find((r) => { try { return r.test(e); } catch (_) { return false; } });
    if (rule && rule.key === 'ignore') return null;
    let comp = rule ? rule.comp : 'os';
    if (comp === 'disk') comp = diskFor(e, snap) || 'os';
    if (comp === 'whea') comp = wheaComponent(e);
    if (comp === 'gpu') comp = (snap.gpus && snap.gpus[0]) ? snap.gpus[0].id : 'os';
    if (comp === 'battery' && !snap.battery) comp = 'psu';
    return {
      id: `ev-${e.log}-${e.record}`,
      time: e.time,
      level: LEVELS[e.level] || 'info',
      component: comp,
      source: e.log,
      provider: e.provider,
      eventId: e.id,
      key: rule ? rule.key : 'other',
      title: rule ? rule.title : (e.provider || 'Événement'),
      explain: rule ? rule.explain : null,
      message: e.message || '',
    };
  }

  // -------------------------------------------------------------------------
  // Analyse principale
  // -------------------------------------------------------------------------
  function analyze(snap, opts) {
    const now = (opts && opts.now) || snap.meta.collectedAt || Date.now();
    const th = Object.assign({}, T, (opts && opts.thresholds) || {});
    const isWin = snap.meta.platform === 'win32';
    const issues = [];
    const comps = {};

    function comp(id, kind, base) {
      const info = INFO[kind];
      comps[id] = Object.assign({
        id, kind, name: info.name, what: info.what, status: 'ok', value: '', valueHint: '',
        model: '', summary: '', tips: [], details: [], issueIds: [], logCount: 0,
      }, base || {});
      return comps[id];
    }
    function issue(o) {
      const it = Object.assign({ actions: [], expertActions: [], facts: [], evidence: [] }, o);
      issues.push(it);
      return it;
    }

    // ------- Journaux -------
    const logs = [];
    for (const e of snap.events || []) {
      const c = classify(e, snap);
      if (c) logs.push(c);
    }
    logs.sort((a, b) => new Date(b.time) - new Date(a.time));
    const recent = (key, compId, days = 7) => logs.filter((l) => l.key === key && l.level !== 'info' && (!compId || l.component === compId) && now - new Date(l.time).getTime() <= days * DAY);
    // Une erreur de système de fichiers est réglée si Windows a ensuite trouvé ce volume sain
    const healthyMarks = logs.filter((l) => l.key === 'fs-healthy');
    const fixedLater = (l) => {
      const t = new Date(l.time).getTime();
      const keys = volumeKeys(l.message);
      return healthyMarks.some((h) => new Date(h.time).getTime() > t &&
        (keys.length ? volumeKeys(h.message).some((k) => keys.includes(k)) : h.component === l.component));
    };
    const all = (key, compId) => logs.filter((l) => l.key === key && (!compId || l.component === compId));

    // ======================= PROCESSEUR =======================
    const cpu = snap.cpu || {};
    const h = snap.history || {};
    const tempAvg = mean(lastN(h.cpuTemp, 15));
    const loadAvg30 = mean(lastN(h.cpuLoad, 15));
    const loadAvg60 = mean(lastN(h.cpuLoad, 30));
    const cCpu = comp('cpu', 'cpu', {
      model: cpu.brand || 'Processeur',
      value: cpu.temp != null ? F.temp(cpu.temp) : F.pct(cpu.load),
      valueHint: cpu.temp != null ? 'température' : 'charge',
    });
    const tempSrc = { lhm: 'LibreHardwareMonitor', acpi: 'zone thermique ACPI (approximative)', system: 'capteur système', demo: 'simulation' }[snap.meta.tempSource] || 'indisponible';
    cCpu.details = [
      ['Modèle', cpu.brand],
      ['Cœurs / threads', cpu.cores ? `${cpu.cores} / ${cpu.threads}` : '—'],
      ['Charge actuelle', F.pct(cpu.load)],
      ['Fréquence actuelle', F.ghz(cpu.speed)],
      ['Fréquence de base / max', `${F.ghz(cpu.speedBase)} / ${F.ghz(cpu.speedMax)}`, true],
      ['Température', cpu.temp != null ? F.temp(cpu.temp) : 'Non disponible'],
      ['Moyenne 30 s', tempAvg != null ? F.temp(tempAvg) : '—', true],
      ['Pic depuis le lancement', cpu.tempPeak != null ? F.temp(cpu.tempPeak) : '—'],
      ['Source de température', tempSrc, true],
      ['Socket', cpu.socket || '—', true],
      ['Cache L2 / L3', cpu.cache ? `${F.bytes(cpu.cache.l2)} / ${F.bytes(cpu.cache.l3)}` : '—', true],
      ['Virtualisation', cpu.virtualization ? 'Activée' : 'Désactivée ou inconnue', true],
    ];
    if (cpu.coreTemps && cpu.coreTemps.length) cCpu.details.push(['Températures par cœur', cpu.coreTemps.map((t) => Math.round(t)).join(' / ') + ' °C', true]);

    if (cpu.temp != null) {
      const hot = Math.max(cpu.temp, tempAvg || 0);
      if (cpu.temp >= th.cpuCrit + 3 || (tempAvg != null && tempAvg >= th.cpuCrit)) {
        issue({ id: 'cpu-temp', component: 'cpu', severity: 'critical', title: 'Le processeur surchauffe',
          beginner: `Le processeur est à ${F.temp(cpu.temp)}, c\u2019est trop chaud. Il se ralentit pour se protéger et le PC peut s\u2019éteindre tout seul.`,
          expert: `Température ${F.temp(cpu.temp)} (moyenne 30 s ${F.temp(tempAvg)}), au-delà du seuil critique de ${th.cpuCrit} °C. Throttling thermique probable.`,
          facts: [`Température actuelle : ${F.temp(cpu.temp)}`, `Moyenne sur 30 s : ${F.temp(tempAvg)}`, `Charge du processeur : ${F.pct(cpu.load)}`, `Seuils : attention ${th.cpuWarn} °C, critique ${th.cpuCrit} °C`],
          actions: ['Fermez les programmes lourds (jeux, montage vidéo) pour faire baisser la chaleur.', 'Vérifiez que les aérations ne sont pas bouchées et que le PC n\u2019est pas posé sur un tissu.', 'Dépoussiérez le PC (bombe d\u2019air sec, PC éteint et débranché).', 'Si rien ne change, faites vérifier le ventilateur et la pâte thermique.'],
          expertActions: ['Vérifier le montage du ventirad et la pâte thermique.', 'Contrôler le profil de ventilation dans le BIOS (courbe PWM).', 'Vérifier les limites PL1/PL2 ou PPT et un éventuel overclock.'] });
      } else if (hot >= th.cpuWarn && (tempAvg != null ? tempAvg >= th.cpuWarn : cpu.temp >= th.cpuWarn + 2)) {
        issue({ id: 'cpu-temp', component: 'cpu', severity: 'warning', title: 'Le processeur chauffe beaucoup',
          beginner: `Le processeur est à ${F.temp(cpu.temp)}. Ce n\u2019est pas encore dangereux, mais c\u2019est plus chaud que la normale.`,
          expert: `Température soutenue ${F.temp(tempAvg)} sur 30 s (seuil ${th.cpuWarn} °C). Certains processeurs récents (Ryzen 7000, Core 13e/14e gén.) tolèrent 95 °C en charge par conception.`,
          facts: [`Température actuelle : ${F.temp(cpu.temp)}`, `Moyenne sur 30 s : ${F.temp(tempAvg)}`, `Charge : ${F.pct(cpu.load)}`, `Seuil d\u2019attention : ${th.cpuWarn} °C`],
          actions: ['Vérifiez que les aérations sont dégagées.', 'Dépoussiérez le PC si cela fait longtemps.', 'Surveillez la température : si elle dépasse 95 °C, le problème devient sérieux.'],
          expertActions: ['Comparer à la Tjmax du modèle.', 'Vérifier la courbe de ventilation et le flux d\u2019air du boîtier.'] });
      }
      // Chaud alors qu'il ne fait rien : piste du refroidissement
      if (tempAvg != null && loadAvg30 != null && tempAvg >= th.cpuIdleHot && loadAvg30 < 15 && lastN(h.cpuTemp, 15).length >= 10) {
        issue({ id: 'cooling-idle', component: 'cooling', severity: 'warning', title: 'Chaud alors que le PC ne fait presque rien',
          beginner: `Le processeur est à ${F.temp(tempAvg)} alors qu\u2019il est presque au repos. Normalement il devrait être sous 60 °C : le refroidissement fonctionne mal.`,
          expert: `${F.temp(tempAvg)} de moyenne avec ${F.pct(loadAvg30)} de charge sur 30 s. Suspicion : ventirad encrassé, pâte thermique sèche, ventilateur défaillant.`,
          facts: [`Température moyenne 30 s : ${F.temp(tempAvg)}`, `Charge moyenne 30 s : ${F.pct(loadAvg30)}`],
          actions: ['Dépoussiérez le ventilateur et le radiateur du processeur.', 'Vérifiez que tous les ventilateurs tournent.', 'Sur un PC de plus de 4 ans, faites remplacer la pâte thermique.'],
          expertActions: ['Remplacer la pâte thermique, vérifier la pression de montage.', 'Contrôler les RPM au repos dans le BIOS.'] });
      }
    }
    if (loadAvg60 != null && loadAvg60 >= th.loadWarn && lastN(h.cpuLoad, 30).length >= 20) {
      const top = [...(snap.processes || [])].sort((a, b) => b.cpu - a.cpu).slice(0, 3);
      issue({ id: 'cpu-load', component: 'cpu', severity: 'warning', title: 'Le processeur est saturé',
        beginner: `Le processeur travaille à ${F.pct(loadAvg60)} depuis plus d\u2019une minute : le PC peut être lent.${top[0] ? ` Le programme qui en demande le plus : ${top[0].name}.` : ''}`,
        expert: `Charge moyenne ${F.pct(loadAvg60)} sur 60 s.${top.length ? ` Top : ${top.map((p) => `${p.name} (${F.pct(p.cpu, 1)})`).join(', ')}.` : ''}`,
        facts: [`Charge moyenne sur 60 s : ${F.pct(loadAvg60)}`].concat(top.map((p) => `${p.name} : ${F.pct(p.cpu, 1)}`)),
        actions: ['Ouvrez l\u2019onglet Processus pour voir quel programme consomme le plus.', 'Fermez les programmes inutiles.', 'Si un programme inconnu consomme beaucoup, lancez une analyse antivirus.'] });
    }
    const thr = recent('throttle', 'cpu');
    if (thr.length) {
      issue({ id: 'ev-cpu-throttle', component: 'cpu', severity: 'warning', title: 'Le processeur a été bridé',
        beginner: `Le processeur a été ralenti ${F.plural(thr.length, 'fois', 'fois')} cette semaine, en général parce qu\u2019il avait trop chaud ou manquait de courant.`,
        expert: `${thr.length} événement(s) Kernel-Processor-Power 37 (limitation par le firmware) sur 7 jours.`,
        evidence: thr.slice(0, 10).map((l) => l.id),
        actions: ['Vérifiez le refroidissement (poussière, ventilateurs).', 'Sur un portable, branchez le chargeur d\u2019origine.'],
        expertActions: ['Corréler avec les températures et le mode d\u2019alimentation Windows.', 'Vérifier les limites de puissance (PL1/PL2) dans le BIOS.'] });
    }
    for (const key of ['mce']) {
      const l = recent(key, 'cpu');
      if (l.length) issue({ id: `ev-cpu-${key}`, component: 'cpu', severity: 'critical', title: 'Erreur matérielle du processeur', beginner: 'Le processeur a signalé une erreur matérielle. C\u2019est rare et sérieux.', expert: `${l.length} erreur(s) MCE dans le journal du noyau.`, evidence: l.slice(0, 10).map((x) => x.id), actions: ['Désactivez tout overclocking.', 'Faites tester le processeur et la mémoire.'] });
    }

    // ======================= REFROIDISSEMENT =======================
    const fans = (snap.sensors && snap.sensors.fans) || [];
    const boardFans = fans.filter((f) => f.kind !== 'gpu');
    const cCool = comp('cooling', 'cooling', {
      model: boardFans.length ? `${F.plural(boardFans.length, 'ventilateur')} détecté${boardFans.length > 1 ? 's' : ''}` : 'Ventilateurs',
      value: boardFans.length ? `${F.num(mean(boardFans.filter((f) => f.rpm > 0).map((f) => f.rpm)) || 0)} tr/min` : (cpu.temp != null ? F.temp(cpu.temp) : 'Indirect'),
      valueHint: boardFans.length ? 'vitesse moyenne' : 'via la température',
    });
    cCool.details = [['Ventilateurs mesurés', boardFans.length ? String(boardFans.length) : 'Aucun capteur lisible']]
      .concat(boardFans.map((f) => [f.name, `${F.num(f.rpm)} tr/min`, true]))
      .concat([['Température processeur', cpu.temp != null ? F.temp(cpu.temp) : '—'], ['Charge processeur', F.pct(cpu.load)]]);
    const st = snap.tests && snap.tests.stress;
    if (st) {
      cCool.details.unshift(['Dernier test de chauffe', `${F.date(st.at)} : ${st.title.toLowerCase()}${st.tPeak != null ? `, ${F.temp(st.tPeak)} au maximum` : ''}`]);
      if ((st.severity === 'warning' || st.severity === 'critical') && now - st.at < 30 * DAY) {
        issue({ id: 'test-stress', component: 'cooling', severity: st.severity, title: `Test de chauffe : ${st.title.charAt(0).toLowerCase()}${st.title.slice(1)}`,
          beginner: st.text || st.title, expert: st.expert || '',
          facts: [`Test du ${F.date(st.at)}`].concat(st.tPeak != null ? [`Température maximale : ${F.temp(st.tPeak)}`] : []).concat(st.perfStart && st.perfEnd ? [`Vitesse : ${F.pct(st.perfStart)} puis ${F.pct(st.perfEnd)} de la fréquence de base`] : []),
          actions: ['Dépoussiérez le radiateur du processeur et les ventilateurs.', 'Vérifiez que l\u2019air circule : un ventilateur qui fait entrer l\u2019air à l\u2019avant, un autre qui le fait sortir à l\u2019arrière.', 'Refaites le test depuis l\u2019onglet Tests pour vérifier l\u2019amélioration.'] });
      }
    }
    if (!boardFans.length) cCool.tips.push('Les vitesses des ventilateurs ne sont pas lisibles directement. Nyx juge le refroidissement d\u2019après la température du processeur. Pour les voir, lancez LibreHardwareMonitor avec son serveur web activé.');
    const stopped = boardFans.filter((f) => f.rpm === 0);
    if (stopped.length && cpu.temp != null && cpu.temp >= 70) {
      issue({ id: 'cooling-fan-stopped', component: 'cooling', severity: 'warning', title: 'Un ventilateur semble arrêté',
        beginner: `${stopped.length === 1 ? 'Un ventilateur ne tourne pas' : `${stopped.length} ventilateurs ne tournent pas`} alors que le processeur est à ${F.temp(cpu.temp)}.`,
        expert: `RPM nul sur : ${stopped.map((f) => f.name).join(', ')}. Peut être normal pour un connecteur vide ou un mode 0 tr/min.`,
        facts: stopped.map((f) => `${f.name} : 0 tr/min`).concat([`Température processeur : ${F.temp(cpu.temp)}`]),
        actions: ['Ouvrez le PC (éteint et débranché) et vérifiez que le ventilateur n\u2019est pas bloqué par un câble ou de la poussière.', 'Vérifiez qu\u2019il est bien branché sur la carte mère.'] });
    }

    // ======================= MÉMOIRE =======================
    const mem = snap.mem || {};
    const memUse = mem.total ? (mem.active / mem.total) * 100 : null;
    const memAvg = mean(lastN(h.memUse, 15));
    const cRam = comp('ram', 'ram', {
      model: mem.total ? `${F.bytes(mem.total, 0)}${mem.layout && mem.layout[0] && mem.layout[0].type ? ` ${mem.layout[0].type}` : ''}` : 'Mémoire',
      value: F.pct(memUse), valueHint: 'utilisée',
    });
    cRam.details = [
      ['Capacité totale', F.bytes(mem.total)],
      ['Utilisée', `${F.bytes(mem.active)} (${F.pct(memUse)})`],
      ['Disponible', F.bytes(mem.available)],
      ['Fichier d\u2019échange', mem.swapTotal ? `${F.bytes(mem.swapUsed)} / ${F.bytes(mem.swapTotal)}` : '—', true],
      ['Barrettes', mem.layout && mem.layout.length ? `${mem.layout.length}${mem.slots ? ` sur ${mem.slots} emplacement${mem.slots > 1 ? 's' : ''}` : ''}` : 'Non détectées par Windows'],
    ].concat((mem.layout || []).flatMap((m, i) => [
      [`Barrette ${i + 1}`, [F.bytes(m.size, 0), m.type, m.clock ? `${m.clock} MT/s` : ''].filter(Boolean).join(', ')],
      [`Barrette ${i + 1} : emplacement et référence`, [m.bank, m.vendor, m.part].filter(Boolean).join(', ') || '—', true],
    ]));
    if (mem.layout && !mem.layout.length) cRam.tips.push('Windows n\u2019a pas renvoyé la liste des barrettes. La capacité et l\u2019utilisation restent exactes. Relancez une analyse complète ; si rien ne change, lancez Nyx en administrateur.');
    if (memUse != null) {
      const sustained = memAvg != null ? memAvg : memUse;
      const topMem = [...(snap.processes || [])].sort((a, b) => b.memRss - a.memRss).slice(0, 3);
      const topTxt = topMem.length ? ` Les plus gourmands : ${topMem.map((p) => `${p.name} (${F.bytes(p.memRss)})`).join(', ')}.` : '';
      if (sustained >= th.ramCrit) {
        issue({ id: 'ram-full', component: 'ram', severity: 'critical', title: 'La mémoire est pleine',
          beginner: `La mémoire est remplie à ${F.pct(memUse)}. Le PC doit utiliser le disque à la place, ce qui le rend très lent.${topTxt}`,
          expert: `Mémoire active ${F.pct(memUse)} (moyenne 30 s ${F.pct(memAvg)}). Pagination intensive probable.${topTxt}`,
          facts: [`Utilisée : ${F.bytes(mem.active)} sur ${F.bytes(mem.total)}`].concat(topMem.map((p) => `${p.name} : ${F.bytes(p.memRss)}`)),
          actions: ['Fermez les programmes et onglets de navigateur dont vous n\u2019avez pas besoin.', 'Redémarrez le PC si la mémoire reste pleine.', 'Si cela arrive souvent, ajouter de la mémoire (RAM) est la meilleure solution.'] });
      } else if (sustained >= th.ramWarn) {
        issue({ id: 'ram-full', component: 'ram', severity: 'warning', title: 'La mémoire est presque pleine',
          beginner: `La mémoire est utilisée à ${F.pct(memUse)}. Le PC peut commencer à ralentir.${topTxt}`,
          expert: `Mémoire active ${F.pct(memUse)} (seuil ${th.ramWarn} %).${topTxt}`,
          facts: [`Utilisée : ${F.bytes(mem.active)} sur ${F.bytes(mem.total)}`].concat(topMem.map((p) => `${p.name} : ${F.bytes(p.memRss)}`)),
          actions: ['Fermez les programmes inutilisés, surtout les navigateurs avec beaucoup d\u2019onglets.', 'Consultez l\u2019onglet Processus pour voir qui consomme le plus.'] });
      }
    }
    const installed = (mem.layout || []).reduce((s, m) => s + (m.size || 0), 0) || mem.total;
    if (installed && installed < 7.5 * 1024 ** 3 && isWin) {
      issue({ id: 'ram-small', component: 'ram', severity: installed < 3.5 * 1024 ** 3 ? 'warning' : 'info', title: 'Peu de mémoire pour Windows 11',
        beginner: `Ce PC a ${F.bytes(installed, 0)} de mémoire. Pour un usage confortable aujourd\u2019hui, 8 Go est un minimum et 16 Go est conseillé.`,
        expert: `${F.bytes(installed, 0)} installés, ${F.bytes(mem.total, 1)} visibles ; ${mem.slots && mem.layout ? `${mem.layout.length}/${mem.slots} emplacements occupés.` : ''}`,
        actions: ['Si le PC est souvent lent, ajouter une barrette de mémoire est une amélioration peu coûteuse.'] });
    }
    if (mem.layout && mem.layout.length > 1) {
      const speeds = new Set(mem.layout.map((m) => m.clock).filter(Boolean));
      const sizes = new Set(mem.layout.map((m) => m.size));
      if (speeds.size > 1 || sizes.size > 1) {
        issue({ id: 'ram-mismatch', component: 'ram', severity: 'info', title: 'Barrettes de mémoire différentes',
          beginner: 'Les barrettes de mémoire ne sont pas identiques. Ça fonctionne, mais parfois moins vite.',
          expert: `Tailles : ${[...sizes].map((s) => F.bytes(s, 0)).join(', ')} ; fréquences : ${[...speeds].join(', ')} MT/s. Fonctionnement possible en mode flex/asymétrique.`,
          actions: ['Rien d\u2019urgent. Si vous ajoutez de la mémoire plus tard, préférez un kit de barrettes identiques.'] });
      }
    }
    // RAM bridée : la vitesse appliquée est inférieure à la vitesse prévue (profil XMP/EXPO inactif)
    const modules = (mem.layout || []).filter((m) => m.size > 0);
    if (modules.length) {
      const configured = Math.min(...modules.map((m) => mts(m.configured || m.clock, m.type)).filter((v) => v > 0).concat([Infinity]));
      const rates = modules.map((m) => {
        const smbios = mts(m.rated, m.type);
        const fromPart = ratedFromPart(m.part);
        return { value: Math.max(smbios || 0, fromPart || 0), fromPart: !!fromPart && fromPart > (smbios || 0), part: m.part };
      }).filter((r) => r.value > 0);
      const rated = rates.length ? Math.min(...rates.map((r) => r.value)) : 0;
      const ref = rates.find((r) => r.value === rated) || {};
      if (rated && configured !== Infinity) {
        cRam.details.splice(5, 0, ['Vitesse actuelle', `${F.num(configured)} MT/s`], ['Vitesse prévue', `${F.num(rated)} MT/s${ref.fromPart ? ' (d’après la référence)' : ''}`]);
      }
      if (rated && configured !== Infinity && configured < rated * 0.97 && rated - configured >= 100) {
        const loss = Math.round((1 - configured / rated) * 100);
        const laptop = snap.meta.isLaptop || modules.every((m) => /SODIMM|Proprietary|BGA|Row/i.test(m.formFactor || ''));
        const fourDdr5 = modules.length >= 4 && modules.some((m) => /DDR5/.test(m.type || ''));
        const facts = [`Vitesse actuelle : ${F.num(configured)} MT/s`, `Vitesse prévue : ${F.num(rated)} MT/s${ref.fromPart ? ` (référence ${ref.part})` : ' (annoncée par la barrette)'}`, `Écart : −${loss} %`];
        const expertWhy = `ConfiguredClockSpeed ${configured} MT/s, nominal ${rated} MT/s${ref.fromPart ? ` (décodé depuis ${ref.part}, SMBIOS Speed ${modules[0].rated || 'n/d'})` : ' (SMBIOS Speed)'}.`;
        if (laptop) {
          issue({ id: 'ram-speed', component: 'ram', severity: 'info', title: 'Mémoire plus lente que sa vitesse prévue',
            beginner: `La mémoire est prévue pour ${F.num(rated)} MT/s mais tourne à ${F.num(configured)} MT/s. Sur un portable, c’est en général le processeur qui fixe cette limite : il n’y a rien à régler.`,
            expert: `${expertWhy} Plateforme portable : limite du contrôleur mémoire du processeur, pas de profil XMP réglable.`,
            facts, actions: ['Rien à faire : c’est le fonctionnement normal de ce portable.'] });
        } else {
          issue({ id: 'ram-speed', component: 'ram', severity: loss >= 15 ? 'warning' : 'info', title: 'La mémoire tourne moins vite que prévu',
            beginner: `Vos barrettes sont prévues pour ${F.num(rated)} MT/s mais tournent à ${F.num(configured)} MT/s, soit environ ${loss} % plus lentement. La cause habituelle : le profil XMP (appelé EXPO ou DOCP sur les PC AMD) n’est pas activé dans le BIOS. L’activer est sans danger et accélère le PC, surtout en jeu.${fourDdr5 ? ' Attention : avec 4 barrettes DDR5, les cartes mères baissent souvent la vitesse exprès pour rester stables ; dans ce cas l’écart est normal.' : ''}`,
            expert: `${expertWhy} Profil XMP/EXPO/DOCP probablement inactif. S’il est actif : limite du contrôleur mémoire ou du chipset (ex. H410/B460 plafonnés à 2666/2933 MT/s avec un Intel 10e gén. non-K)${fourDdr5 ? ', ou baisse automatique avec 4 barrettes DDR5' : ''}.`,
            facts,
            actions: [
              'Redémarrez dans le BIOS : le bouton ci-dessous le fait pour vous, sinon appuyez sur Suppr ou F2 dès l’allumage.',
              'Cherchez l’option XMP, EXPO, DOCP ou A-XMP. Elle est souvent sur la première page du BIOS.',
              'Choisissez « Profil 1 », enregistrez avec F10, puis redémarrez.',
              `Rouvrez Nyx : la mémoire devrait afficher ${F.num(rated)} MT/s.`,
              'Si le PC ne démarre plus ou devient instable, retournez dans le BIOS et désactivez le profil. La plupart des cartes mères le désactivent d’elles-mêmes après quelques démarrages ratés.',
            ],
            expertActions: ['Vérifier profil XMP/EXPO, tension DRAM et rapport FCLK/UCLK 1:1 (Ryzen) ou Gear 1/2 (Intel).', 'Valider la stabilité ensuite : TestMem5, MemTest86 ou y-cruncher.'],
            bios: true });
        }
      }
    }

    const lowMem = recent('low-memory', 'ram').concat(recent('oom', 'ram'));
    if (lowMem.length) {
      issue({ id: 'ev-ram-low', component: 'ram', severity: 'warning', title: 'Windows a manqué de mémoire',
        beginner: `Le PC a manqué de mémoire ${F.plural(lowMem.length, 'fois', 'fois')} cette semaine et a dû fermer ou ralentir des programmes.`,
        expert: `${lowMem.length} événement(s) d\u2019épuisement des ressources sur 7 jours.`,
        evidence: lowMem.slice(0, 10).map((l) => l.id),
        actions: ['Fermez les programmes inutiles.', 'Ajouter de la mémoire réglera le problème durablement.'] });
    }
    const wheaRam = recent('whea', 'ram', 14);
    if (wheaRam.length) {
      const fatal = wheaRam.some((l) => [1, 18, 20, 46].includes(l.eventId));
      issue({ id: 'ev-ram-whea', component: 'ram', severity: fatal || wheaRam.length >= 5 ? 'critical' : 'warning', title: 'Erreurs signalées par la mémoire',
        beginner: 'La mémoire a signalé des erreurs. Une barrette défectueuse peut provoquer plantages et fichiers abîmés.',
        expert: `${wheaRam.length} événement(s) WHEA liés à la mémoire sur 14 jours${fatal ? ', dont au moins une erreur fatale' : ' (erreurs corrigées)'}.`,
        evidence: wheaRam.slice(0, 10).map((l) => l.id),
        actions: ['Lancez l\u2019outil « Diagnostic de mémoire Windows » (tapez mdsched dans le menu Démarrer).', 'Si vous avez activé un profil XMP/EXPO, essayez de le désactiver.'],
        expertActions: ['MemTest86 sur plusieurs passes, barrette par barrette.', 'Vérifier la tension DRAM et les timings.'] });
    }

    // ======================= CARTES GRAPHIQUES =======================
    const gpus = snap.gpus || [];
    gpus.forEach((g, i) => {
      const c = comp(g.id, 'gpu', {
        name: g.integrated ? 'Graphique intégré' : 'Carte graphique',
        model: g.model,
        value: g.temp != null ? F.temp(g.temp) : (g.utilization != null ? F.pct(g.utilization) : (g.vram ? F.bytes(g.vram * 1024 * 1024, 0) : '')),
        valueHint: g.temp != null ? 'température' : (g.utilization != null ? 'utilisation' : 'mémoire vidéo'),
        integrated: g.integrated,
      });
      c.details = [
        ['Modèle', g.model],
        ['Type', g.integrated ? 'Intégrée au processeur' : 'Carte dédiée'],
        ['Mémoire vidéo', g.vram ? F.bytes(g.vram * 1024 * 1024, 0) : '—'],
        ['Température', g.temp != null ? F.temp(g.temp) : 'Non disponible'],
        ['Point chaud', g.hotspot != null ? F.temp(g.hotspot) : '—', true],
        ['Utilisation', F.pct(g.utilization)],
        ['Mémoire utilisée', g.memUsed != null && g.memTotal ? `${F.num(g.memUsed)} / ${F.num(g.memTotal)} Mo` : '—', true],
        ['Ventilateur', g.fan != null ? F.pct(g.fan) : '—', true],
        ['Consommation', g.power != null ? `${F.num(g.power)} W` : '—', true],
        ['Pilote', g.driverVersion || '—', true],
        ['Date du pilote', g.driverDate ? F.date(g.driverDate, false) : '—', true],
        ['Bus', g.bus || '—', true],
      ];
      if (g.temp != null) {
        if (g.temp >= th.gpuCrit) issue({ id: `${g.id}-temp`, component: g.id, severity: 'critical', title: 'La carte graphique surchauffe', beginner: `La carte graphique est à ${F.temp(g.temp)}. Elle risque de planter ou de couper l\u2019image.`, expert: `GPU ${F.temp(g.temp)}${g.hotspot ? `, hotspot ${F.temp(g.hotspot)}` : ''} (seuil critique ${th.gpuCrit} °C).`, facts: [`Température : ${F.temp(g.temp)}`, `Utilisation : ${F.pct(g.utilization)}`], actions: ['Quittez le jeu ou le logiciel 3D en cours.', 'Dépoussiérez la carte graphique et vérifiez que ses ventilateurs tournent.'], expertActions: ['Vérifier pads/pâte thermique, courbe de ventilation, undervolt.'] });
        else if (g.temp >= th.gpuWarn) issue({ id: `${g.id}-temp`, component: g.id, severity: 'warning', title: 'La carte graphique chauffe beaucoup', beginner: `La carte graphique est à ${F.temp(g.temp)}, plus chaud que d\u2019habitude.`, expert: `GPU ${F.temp(g.temp)} (seuil ${th.gpuWarn} °C).`, facts: [`Température : ${F.temp(g.temp)}`, `Utilisation : ${F.pct(g.utilization)}`], actions: ['Vérifiez que l\u2019air circule bien dans le boîtier.', 'Dépoussiérez les ventilateurs de la carte.'] });
      }
      if (g.basicDriver) {
        issue({ id: `${g.id}-nodriver`, component: g.id, severity: 'warning', title: 'Pilote graphique manquant',
          beginner: 'Windows utilise un pilote d\u2019affichage de secours. L\u2019image fonctionne, mais sans accélération : jeux et vidéos seront lents.',
          expert: 'Adaptateur « Basic Display » actif : pilote constructeur absent ou en échec.',
          actions: ['Installez le pilote depuis le site du fabricant (NVIDIA, AMD ou Intel) ou via Windows Update.'] });
      }
      if (g.pnpCode && g.pnpCode !== 0) {
        issue({ id: `${g.id}-pnp`, component: g.id, severity: 'critical', title: 'La carte graphique est en erreur',
          beginner: `${PNP_CODES[g.pnpCode] || 'Le périphérique est en erreur'}. La carte graphique ne fonctionne pas normalement.`,
          expert: `ConfigManagerErrorCode ${g.pnpCode} sur ${g.model}.`,
          actions: ['Réinstallez le pilote graphique depuis le site du fabricant.', 'Si le code 43 persiste, vérifiez l\u2019alimentation de la carte (câbles PCIe).'],
          expertActions: ['DDU en mode sans échec puis installation propre du pilote.', 'Tester la carte dans un autre slot ou PC.'] });
      }
      if (g.driverDate && !g.integrated) {
        const age = (now - new Date(g.driverDate).getTime()) / DAY;
        if (age > 540) issue({ id: `${g.id}-olddriver`, component: g.id, severity: 'info', title: 'Pilote graphique ancien', beginner: `Le pilote de la carte graphique date du ${F.date(g.driverDate, false)}. Une mise à jour peut corriger des bugs.`, expert: `Pilote ${g.driverVersion}, ${Math.round(age)} jours.`, actions: ['Mettez à jour le pilote depuis le site du fabricant.'] });
      }
      if (i === 0) {
        const tdr = recent('tdr', g.id);
        if (tdr.length) issue({ id: `ev-${g.id}-tdr`, component: g.id, severity: tdr.length >= 5 ? 'critical' : 'warning', title: 'Le pilote graphique plante',
          beginner: `L\u2019écran s\u2019est probablement figé ou est devenu noir ${F.plural(tdr.length, 'fois', 'fois')} cette semaine : le pilote graphique a planté puis redémarré.`,
          expert: `${tdr.length} événement(s) Display 4101 (TDR) sur 7 jours.`,
          evidence: tdr.slice(0, 10).map((l) => l.id),
          actions: ['Mettez à jour le pilote graphique.', 'Si la carte est overclockée, revenez aux réglages d\u2019usine.', 'Vérifiez la température de la carte pendant un jeu.'],
          expertActions: ['Installation propre via DDU.', 'Tester avec un undervolt / limite de puissance.', 'Contrôler l\u2019alimentation (rails 12 V, câbles PCIe séparés).'] });
        const drv = recent('gpu-driver', g.id);
        if (drv.length) issue({ id: `ev-${g.id}-driver`, component: g.id, severity: drv.length >= 3 ? 'warning' : 'info', title: 'Erreurs du pilote graphique',
          beginner: 'Le pilote de la carte graphique a enregistré des erreurs.', expert: `${drv.length} erreur(s) du pilote graphique sur 7 jours.`,
          evidence: drv.slice(0, 10).map((l) => l.id), actions: ['Mettez à jour le pilote graphique.'] });
      }
    });

    // ======================= CARTE MÈRE =======================
    const bios = snap.bios || {};
    const board = snap.board || {};
    const cMobo = comp('mobo', 'mobo', {
      model: [board.manufacturer, board.model].filter(Boolean).join(' ') || [snap.system.manufacturer, snap.system.model].filter(Boolean).join(' ') || 'Carte mère',
      value: bios.version ? ((v) => (v.length <= 6 ? `BIOS ${v}` : v.slice(0, 11)))(String(bios.version).split(/\s+/)[0]) : '', valueHint: 'version du BIOS',
    });
    cMobo.details = [
      ['Carte mère', [board.manufacturer, board.model].filter(Boolean).join(' ') || '—'],
      ['Ordinateur', [snap.system.manufacturer, snap.system.model].filter(Boolean).join(' ') || '—'],
      ['Type de boîtier', snap.system.chassis || '—', true],
      ['BIOS', [bios.vendor, bios.version].filter(Boolean).join(' ') || '—'],
      ['Date du BIOS', bios.releaseDate ? F.date(bios.releaseDate, false) : '—'],
    ].concat(((snap.sensors && snap.sensors.boardTemps) || []).map((t) => [t.name, F.temp(t.value), true]));
    if (bios.releaseDate) {
      const years = (now - new Date(bios.releaseDate).getTime()) / (365 * DAY);
      if (years > 5) issue({ id: 'mobo-bios-old', component: 'mobo', severity: 'info', title: 'BIOS ancien', beginner: `Le BIOS date de ${new Date(bios.releaseDate).getFullYear()}. Ce n\u2019est pas un problème en soi, mais une mise à jour peut corriger des bugs de stabilité.`, expert: `BIOS ${bios.version} du ${F.date(bios.releaseDate, false)} (${F.num(years, 1)} ans).`, actions: ['Ne mettez à jour le BIOS que si vous avez un problème de stabilité : c\u2019est une opération délicate.'] });
    }
    const wheaMobo = recent('whea', 'mobo', 14);
    if (wheaMobo.length) issue({ id: 'ev-mobo-whea', component: 'mobo', severity: wheaMobo.length >= 20 ? 'warning' : 'info', title: 'Erreurs PCI Express corrigées',
      beginner: 'La carte mère a corrigé des erreurs de communication avec une carte (souvent la carte graphique ou un SSD).',
      expert: `${wheaMobo.length} événement(s) WHEA PCIe sur 14 jours. Souvent liés à l\u2019ASPM ou à un périphérique PCIe instable.`,
      evidence: wheaMobo.slice(0, 10).map((l) => l.id),
      actions: ['Vérifiez que la carte graphique est bien enfoncée dans son emplacement.', 'Mettez à jour le BIOS et les pilotes du chipset.'],
      expertActions: ['Identifier le Root Port dans le message, tester ASPM off (PCIe Link State Power Management).'] });
    const wheaCpu = recent('whea', 'cpu', 14);
    if (wheaCpu.length) {
      const fatal = wheaCpu.some((l) => [1, 18, 20, 46].includes(l.eventId));
      issue({ id: 'ev-cpu-whea', component: 'cpu', severity: fatal ? 'critical' : (wheaCpu.length >= 5 ? 'warning' : 'info'), title: fatal ? 'Erreur matérielle fatale du processeur' : 'Erreurs matérielles corrigées',
        beginner: fatal ? 'Le processeur a signalé une erreur grave qui a fait planter le PC.' : 'Le processeur a corrigé lui-même des erreurs. Peu nombreuses, elles sont sans gravité.',
        expert: `${wheaCpu.length} événement(s) WHEA processeur/bus sur 14 jours${fatal ? ' (dont fatal : ID 18/1)' : ''}.`,
        evidence: wheaCpu.slice(0, 10).map((l) => l.id),
        actions: ['Désactivez tout overclocking (processeur et mémoire).', 'Mettez à jour le BIOS.'],
        expertActions: ['Revenir aux réglages par défaut du BIOS, vérifier Vcore/LLC.', 'Sur Intel 13e/14e gén., appliquer le microcode 0x12B ou plus récent.'] });
    }

    // ======================= DISQUES =======================
    const sysDisk = systemDisk(snap);
    (snap.disks || []).forEach((d) => {
      const kindName = d.external ? 'Disque externe' : ({ NVMe: 'SSD NVMe', SSD: 'SSD', HDD: 'Disque dur' }[d.kind] || 'Disque');
      const byMount = (a, b) => String(a.mount).localeCompare(String(b.mount), 'fr', { numeric: true });
      const vols = (d.volumes || []).filter((v) => v.size > 2 * 1024 ** 3).sort(byMount);
      const main = vols.find((v) => /^c:$/i.test(v.mount) || v.mount === '/') || vols[0];
      // Lettres de lecteur (C:, F:…) ou points de montage, pour reconnaître le disque d'un coup d'œil
      const letters = [...new Set((d.volumes || []).map((v) => v.mount).filter(Boolean))].sort((a, b) => byMount({ mount: a }, { mount: b }));
      const lettersShort = letters.length > 2 ? `${letters[0]} +${letters.length - 1}` : letters.join(' ');
      const c = comp(d.id, 'disk', {
        name: letters.length ? `${kindName} (${letters.slice(0, 3).join(', ')}${letters.length > 3 ? '…' : ''})` : kindName,
        kindName, letters, lettersShort, model: d.name,
        // Plusieurs partitions : on précise à laquelle correspond l'espace libre affiché
        value: main ? `${vols.length > 1 ? `${main.mount} ` : ''}${F.bytes(main.available, 0)} libres` : F.bytes(d.size, 0),
        valueHint: main ? `sur ${main.mount}` : 'capacité',
        isSystem: sysDisk && sysDisk.id === d.id, diskKind: d.kind, external: d.external,
        volumes: vols.map((v) => ({ mount: v.mount, use: v.use, size: v.size, available: v.available })),
      });
      c.details = [
      ].concat(letters.length ? [] : [['Lecteurs', 'Aucune lettre attribuée (partition non montée)']])
        .concat(vols.map((v) => [`Espace utilisé sur ${v.mount}${v.label ? ` « ${v.label} »` : ''}`, `${F.bytes(v.used)} / ${F.bytes(v.size)} (${F.pct(v.use)})`]))
        .concat(d.partitionCount ? [['Partitions', `${d.partitionCount} au total, dont ${letters.length} avec une lettre`, true]] : [])
        .concat([
        ['Modèle', d.name],
        ['Type', kindName],
        ['Capacité', F.bytes(d.size, 0)],
        ['Interface', d.interface || '—', true],
        ['État de santé (Windows)', d.health ? ({ Healthy: 'Bon', Warning: 'Attention', Unhealthy: 'Mauvais' }[d.health] || d.health) : '—'],
        ['Prédiction de panne (SMART)', ({ Ok: 'Aucune panne prévue', OK: 'Aucune panne prévue', 'Predicted Failure': 'Panne prévue', Degraded: 'Dégradé', unknown: 'Inconnue', Unknown: 'Inconnue', 'not supported': 'Non prise en charge' }[d.smartStatus] || d.smartStatus || '—')],
        ['Température', d.temp ? F.temp(d.temp) : '—'],
        ['Usure', d.wear != null ? F.pct(d.wear) : '—'],
        ['Heures de fonctionnement', d.powerOnHours != null ? F.hours(d.powerOnHours) : '—', true],
        ['Erreurs de lecture non corrigées', d.readErrors != null ? String(d.readErrors) : '—', true],
        ['Erreurs d\u2019écriture non corrigées', d.writeErrors != null ? String(d.writeErrors) : '—', true],
        ['Numéro de série', d.serial || '—', true],
        ['Firmware', d.firmware || '—', true],
      ]);

      const sp = snap.tests && snap.tests.disks && snap.tests.disks[d.id];
      if (sp) {
        c.details.splice(letters.length ? vols.length : vols.length + 1, 0, ['Dernière mesure de vitesse', `lecture ${F.num(sp.seqRead)} Mo/s, écriture ${F.num(sp.seqWrite)} Mo/s (${F.date(sp.at, false)})`]);
        if (sp.severity === 'warning' && now - sp.at < 30 * DAY) {
          issue({ id: `${d.id}-speed`, component: d.id, severity: 'warning', title: `Test de vitesse : ${sp.title.charAt(0).toLowerCase()}${sp.title.slice(1)}`,
            beginner: sp.text || sp.title, expert: `Séquentiel ${F.num(sp.seqRead)} / ${F.num(sp.seqWrite)} Mo/s, 4K Q1 ${F.num(sp.rndRead, 1)} / ${F.num(sp.rndWrite, 1)} Mo/s.`,
            facts: [`Lecture : ${F.num(sp.seqRead)} Mo/s`, `Écriture : ${F.num(sp.seqWrite)} Mo/s`, `Petits fichiers : ${F.num(sp.rndRead, 1)} Mo/s`],
            actions: ['Ouvrez l\u2019onglet Tests pour le détail et les conseils.'] });
        }
      }
      if (letters.length > 1) {
        c.tips.push(`Ce disque est découpé en ${letters.length} partitions (${letters.join(', ')}). Dans l\u2019Explorateur, elles apparaissent comme des lecteurs séparés, mais c\u2019est un seul disque physique : s\u2019il tombe en panne, toutes ses partitions sont perdues en même temps. Une sauvegarde doit donc aller sur un autre disque.`);
      }
      const predicted = d.smartStatus === 'Predicted Failure' || d.health === 'Unhealthy';
      if (predicted) {
        issue({ id: `${d.id}-failing`, component: d.id, severity: 'critical', title: 'Ce disque risque de tomber en panne',
          beginner: `Le disque ${letters.length ? `${letters.join(', ')} ` : ''}(${d.name}) annonce lui-même qu\u2019il va bientôt lâcher. Sauvegardez vos fichiers importants dès maintenant sur un autre support.`,
          expert: `SMART : ${d.smartStatus} ; HealthStatus : ${d.health || 'n/d'} ; OperationalStatus : ${d.operational || 'n/d'}.`,
          facts: [`Prédiction SMART : ${d.smartStatus === 'Predicted Failure' ? 'panne prévue' : (d.smartStatus === 'Ok' ? 'aucune panne prévue' : 'inconnue')}`, `État Windows : ${({ Healthy: 'bon', Warning: 'dégradé', Unhealthy: 'mauvais' }[d.health] || 'inconnu')}`].concat(d.readErrors ? [`Erreurs de lecture non corrigées : ${d.readErrors}`] : []),
          actions: ['Copiez tout de suite vos fichiers importants (photos, documents) sur un disque externe ou dans le cloud.', 'Prévoyez le remplacement de ce disque.', 'Évitez de le remplir ou de le défragmenter en attendant.'],
          expertActions: ['Cloner le disque (ddrescue / Macrium) avant défaillance complète.', 'Relever les attributs SMART 5, 187, 197, 198 avec CrystalDiskInfo / smartctl.'] });
      } else if (d.health === 'Warning' || d.smartStatus === 'Degraded') {
        issue({ id: `${d.id}-health`, component: d.id, severity: 'warning', title: 'Santé du disque dégradée', beginner: `Windows signale que le disque ${letters.length ? `${letters.join(', ')} ` : ''}(${d.name}) n\u2019est plus en parfaite santé.`, expert: `HealthStatus=${d.health || 'n/d'} ; Win32_DiskDrive.Status=${d.smartStatus} ; OperationalStatus=${d.operational || 'n/d'}.`, actions: ['Sauvegardez vos fichiers importants.', 'Surveillez ce disque de près.'] });
      }
      if (d.wear != null) {
        if (d.wear >= th.wearCrit) issue({ id: `${d.id}-wear`, component: d.id, severity: 'critical', title: 'SSD presque usé', beginner: `Ce SSD a utilisé ${F.pct(d.wear)} de sa durée de vie prévue. Il faut le remplacer bientôt.`, expert: `Percentage Used / Wear = ${d.wear} %.`, actions: ['Sauvegardez vos données.', 'Remplacez le SSD.'] });
        else if (d.wear >= th.wearWarn) issue({ id: `${d.id}-wear`, component: d.id, severity: 'warning', title: 'SSD bien usé', beginner: `Ce SSD a utilisé ${F.pct(d.wear)} de sa durée de vie prévue.`, expert: `Wear = ${d.wear} %.`, actions: ['Sauvegardez régulièrement.', 'Prévoyez son remplacement.'] });
      }
      if (d.readErrors > 0 && !predicted) issue({ id: `${d.id}-readerr`, component: d.id, severity: d.readErrors > 10 ? 'critical' : 'warning', title: 'Erreurs de lecture sur le disque', repair: letters.length ? { id: 'disk-check', params: { letter: letters[0] } } : null, beginner: `Le disque n\u2019a pas réussi à lire certaines données (${d.readErrors} fois).`, expert: `ReadErrorsUncorrected = ${d.readErrors}.`, actions: ['Sauvegardez vos fichiers importants.', 'Lancez une vérification du disque (clic droit sur le lecteur, Propriétés, Outils, Vérifier).'] });
      if (d.temp) {
        if (d.temp >= th.diskTempCrit) issue({ id: `${d.id}-temp`, component: d.id, severity: 'critical', title: 'Le disque est trop chaud', beginner: `Le disque est à ${F.temp(d.temp)}. Il risque de ralentir ou de s\u2019abîmer.`, expert: `Température ${F.temp(d.temp)} (seuil ${th.diskTempCrit} °C).`, actions: ['Améliorez la circulation d\u2019air autour du disque.', 'Pour un SSD NVMe, un dissipateur peut aider.'] });
        else if (d.temp >= th.diskTempWarn) issue({ id: `${d.id}-temp`, component: d.id, severity: 'warning', title: 'Le disque chauffe', beginner: `Le disque est à ${F.temp(d.temp)}, un peu chaud.`, expert: `Température ${F.temp(d.temp)} (seuil ${th.diskTempWarn} °C).`, actions: ['Vérifiez la ventilation du boîtier.'] });
      }
      for (const v of vols) {
        const isSys = /^c:$/i.test(v.mount) || v.mount === '/';
        const freePct = 100 - v.use;
        const freeGb = v.available / 1024 ** 3;
        let sev = null;
        if (isSys && (freePct < 5 || freeGb < 3)) sev = 'critical';
        else if (isSys && (freePct < 10 || freeGb < 10)) sev = 'warning';
        else if (!isSys && freePct < 3) sev = 'warning';
        else if (!isSys && freePct < 8) sev = 'info';
        if (sev) issue({ id: `${d.id}-space-${v.mount}`, component: d.id, severity: sev, repair: isSys ? { id: 'cleanup' } : null, title: `${isSys ? `Le disque système ${v.mount}` : `Le disque ${v.mount}`} est presque plein`,
          beginner: `Il ne reste que ${F.bytes(v.available)} de libre sur ${v.mount} (${F.pct(freePct)}).${isSys ? ' Windows a besoin de place pour fonctionner et se mettre à jour : le PC ralentit et les mises à jour peuvent échouer.' : ''}`,
          expert: `${v.mount} : ${F.pct(v.use, 1)} utilisés, ${F.bytes(v.available)} libres sur ${F.bytes(v.size)}.`,
          facts: [`Espace libre : ${F.bytes(v.available)}`, `Capacité : ${F.bytes(v.size)}`],
          actions: ['Videz la corbeille et le dossier Téléchargements.', 'Lancez « Nettoyage de disque » ou Paramètres > Stockage > Fichiers temporaires.', 'Déplacez photos et vidéos sur un disque externe ou dans le cloud.', 'Désinstallez les programmes et jeux que vous n\u2019utilisez plus.'],
          expertActions: ['WinDirStat / WizTree pour localiser les gros dossiers.', 'DISM /Online /Cleanup-Image /StartComponentCleanup ; vérifier la taille de hiberfil.sys et pagefile.sys.'] });
      }
      const diskEvents = [
        ['bad-block', 1, 3, 'Secteurs défectueux détectés', 'Le disque contient des zones illisibles. C\u2019est souvent le début d\u2019une panne.'],
        ['disk-io', 1, 5, 'Erreurs d\u2019entrée-sortie', 'Le système n\u2019a pas réussi à lire ou écrire sur le disque.'],
        ['disk-reset', 3, 15, 'Le disque cesse de répondre', 'Le disque arrête parfois de répondre quelques secondes : le PC peut se figer.'],
        ['disk-controller', 3, 15, 'Erreurs de communication avec le disque', 'Le PC a du mal à communiquer avec ce disque (câble, port ou disque).'],
        ['io-retry', 5, 30, 'Lectures du disque réessayées', 'Windows a dû refaire de nombreuses opérations sur ce disque.'],
        ['paging-error', 2, 10, 'Erreurs d\u2019écriture', 'Des écritures sur ce disque ont échoué.'],
        ['fs-corruption', 1, 5, 'Système de fichiers endommagé', 'L\u2019organisation des fichiers contient des erreurs.'],
      ];
      for (const [key, warnAt, critAt, title, text] of diskEvents) {
        let l = recent(key, d.id);
        if (key === 'fs-corruption' && l.length) {
          const repaired = l.filter(fixedLater);
          l = l.filter((x) => !fixedLater(x));
          if (repaired.length && !l.length) {
            const check = healthyMarks.filter((h) => h.component === d.id).sort((a, b) => new Date(b.time) - new Date(a.time))[0];
            issue({ id: `${d.id}-fs-repaired`, component: d.id, severity: 'info', title: 'Erreurs de fichiers corrigées',
              beginner: `Windows avait signalé des erreurs dans l\u2019organisation des fichiers, mais une vérification ${check ? `du ${F.date(check.time)} ` : ''}a trouvé le volume sain. Le problème est réglé.`,
              expert: `${repaired.length} × Ntfs 55/98 (erreur) suivis d\u2019un contrôle sain (${check ? `${check.provider} ${check.eventId}, ${F.date(check.time)}` : 'n/d'}).`,
              evidence: repaired.concat(check ? [check] : []).slice(0, 10).map((x) => x.id),
              actions: ['Rien à faire. Si l\u2019alerte revient souvent, surveillez la santé du disque.'] });
          }
        }
        if (!l.length) continue;
        const sev = l.length >= critAt ? 'critical' : (l.length >= warnAt ? 'warning' : 'info');
        let fixLetter = null;
        if (key === 'fs-corruption' && letters.length) {
          const m = String(l[0].message || '').match(/\b([A-Z]):/);
          fixLetter = m && letters.includes(`${m[1]}:`) ? `${m[1]}:` : letters[0];
        }
        issue({ id: `ev-${d.id}-${key}`, component: d.id, severity: sev, title, repair: fixLetter ? { id: 'disk-check', params: { letter: fixLetter } } : null,
          beginner: `${text} (${F.plural(l.length, 'événement')} cette semaine).`,
          expert: `${l.length} × ${l[0].provider} ID ${l[0].eventId} sur 7 jours. Dernier : ${F.date(l[0].time)}.`,
          evidence: l.slice(0, 10).map((x) => x.id),
          actions: key === 'fs-corruption'
            ? ['Lancez une vérification : clic droit sur le lecteur, Propriétés, Outils, Vérifier.', 'Sauvegardez vos fichiers importants.']
            : ['Sauvegardez vos fichiers importants.', 'Pour un PC fixe, vérifiez le câble du disque.', 'Si les erreurs continuent, remplacez le disque.'],
          expertActions: key === 'fs-corruption' ? ['chkdsk C: /scan puis /spotfix si nécessaire.'] : ['Relever SMART (CrystalDiskInfo).', 'Changer câble SATA / port, mettre à jour le firmware du SSD.', 'chkdsk /r sur un disque non critique.'] });
      }
    });

    // ======================= ALIMENTATION =======================
    // Un même arrêt produit souvent deux traces (Kernel-Power 41 et EventLog 6008) : on les regroupe
    const incidents = (list) => {
      const kept = [];
      for (const l of [...list].sort((x, y) => (x.eventId === 41 ? -1 : 1) - (y.eventId === 41 ? -1 : 1))) {
        const t = new Date(l.time).getTime();
        if (!kept.some((k) => Math.abs(new Date(k.time).getTime() - t) < 15 * 60000)) kept.push(l);
      }
      return kept.sort((x, y) => new Date(y.time) - new Date(x.time));
    };
    const shutRaw7 = recent('unexpected-shutdown', 'psu');
    const shut7 = incidents(shutRaw7);
    const shutAll = incidents(all('unexpected-shutdown', 'psu'));
    const cPsu = comp('psu', 'psu', {
      model: snap.meta.isLaptop ? 'Chargeur et circuit d\u2019alimentation' : 'Bloc d\u2019alimentation',
      value: shut7.length ? `${F.plural(shut7.length, 'arrêt brutal', 'arrêts brutaux')}` : 'Stable',
      valueHint: 'sur 7 jours',
    });
    cPsu.details = [
      ['Mesure', 'Indirecte : d\u2019après les arrêts brutaux du journal Windows'],
      ['Arrêts brutaux (7 jours)', String(shut7.length)],
      ['Arrêts brutaux (14 jours)', String(shutAll.length), true],
      ['Dernier arrêt brutal', shutAll[0] ? F.date(shutAll[0].time) : 'Aucun'],
    ];
    if (snap.battery) cPsu.details.push(['Secteur branché', snap.battery.ac ? 'Oui' : 'Non']);
    if (shut7.length) {
      const bsod7 = recent('bsod', null).length;
      issue({ id: 'ev-psu-shutdown', component: 'psu', severity: shut7.length >= 3 ? 'critical' : 'warning', title: 'Le PC s\u2019éteint brutalement',
        beginner: `Le PC s\u2019est éteint ou a redémarré tout seul ${F.plural(shut7.length, 'fois', 'fois')} cette semaine. Causes possibles : coupure de courant, alimentation qui faiblit, surchauffe ou plantage.${bsod7 ? ' Des écrans bleus ont aussi été enregistrés : regardez la partie Système.' : ''}`,
        expert: `${shut7.length} × Kernel-Power 41 / EventLog 6008 sur 7 jours.${bsod7 ? ` ${bsod7} BugCheck associé(s).` : ' Aucun BugCheck associé : coupure d\u2019alimentation ou gel matériel probable.'}`,
        evidence: shutRaw7.slice(0, 10).map((l) => l.id),
        facts: [`Dernier arrêt brutal : ${F.date(shut7[0].time)}`, `Écrans bleus sur la même période : ${bsod7}`],
        actions: ['Vérifiez que le câble d\u2019alimentation et la multiprise sont bien branchés.', 'Si cela arrive pendant les jeux, la surchauffe ou une alimentation trop faible sont probables.', 'Si cela continue, faites tester l\u2019alimentation par un technicien.'],
        expertActions: ['Si BugCheckCode = 0 dans l\u2019événement 41 : coupure d\u2019alimentation ou reset matériel.', 'Vérifier la puissance du bloc vs pics GPU (transitoires).', 'Tester avec un autre bloc ou un onduleur.'] });
    }

    // ======================= RÉSEAU =======================
    const n = snap.network || {};
    const p = n.primary;
    const wifi = n.wifi;
    const inet = n.internet;
    const wireless = p && p.type === 'wireless';
    const cNet = comp('net', 'net', {
      model: p ? (p.name || p.iface) : 'Aucune carte réseau active',
      value: !p || p.operstate !== 'up' ? 'Hors ligne' : (wireless && wifi ? `Wi\u2011Fi ${F.pct(wifi.quality)}` : (p.speed > 0 ? F.mbps(p.speed) : 'Connecté')),
      valueHint: wireless ? 'signal' : 'liaison',
      wireless,
    });
    cNet.details = [
      ['Carte active', p ? (p.name || p.iface) : '—'],
      ['Type', p ? (wireless ? 'Wi\u2011Fi' : 'Câble (Ethernet)') : '—'],
      ['État', p ? (p.operstate === 'up' ? 'Connecté' : 'Déconnecté') : '—'],
      ['Adresse IP', p && p.ip4 ? p.ip4 : '—'],
      ['Passerelle (box)', n.gateway || '—', true],
      ['Accès Internet', inet ? (inet.ok ? 'Oui' : 'Non') : 'Test en cours'],
      ['Latence', inet && inet.latency != null ? `${inet.latency} ms` : '—'],
      ['Résolution DNS', inet ? (inet.dnsOk ? 'OK' : 'Échec') : '—', true],
      ['Débit actuel', `${F.rate(n.rx)} en réception, ${F.rate(n.tx)} en envoi`],
      ['Adresse MAC', p && p.mac ? p.mac : '—', true],
    ];
    if (wifi) cNet.details.splice(2, 0, ['Réseau Wi\u2011Fi', wifi.ssid || '—'], ['Qualité du signal', `${F.pct(wifi.quality)}${wifi.signal ? ` (${wifi.signal} dBm)` : ''}`], ['Débit de liaison', wifi.txRate ? `${wifi.txRate} Mb/s` : '—', true]);
    if (p && !wireless && p.speed > 0) cNet.details.splice(2, 0, ['Vitesse de liaison', F.mbps(p.speed)]);
    if ((n.interfaces || []).length > 1) cNet.details.push(['Autres cartes', n.interfaces.filter((x) => !p || x.iface !== p.iface).map((x) => `${x.name} (${x.operstate === 'up' ? 'active' : 'inactive'})`).join(', '), true]);

    if ((!p || p.operstate !== 'up' || !p.ip4) && !(inet && (inet.ok || inet.dnsOk))) {
      issue({ id: 'net-down', component: 'net', severity: 'critical', title: 'Pas de connexion réseau', beginner: 'Le PC n\u2019est connecté à aucun réseau : ni câble, ni Wi\u2011Fi.', expert: p ? `${p.iface} : operstate=${p.operstate}, ip4=${p.ip4 || 'aucune'}.` : 'Aucune interface physique active.', actions: ['Vérifiez que le Wi\u2011Fi est activé (icône en bas à droite) ou que le câble est branché.', 'Redémarrez votre box.', 'Lancez l\u2019utilitaire de résolution des problèmes réseau de Windows.'], expertActions: ['ipconfig /all, puis netsh winsock reset et netsh int ip reset si nécessaire.'] });
    } else if (inet && !inet.ok && !inet.dnsOk) {
      issue({ id: 'net-nointernet', component: 'net', severity: 'warning', title: 'Pas d\u2019accès à Internet', beginner: 'Le PC est bien relié à votre box, mais Internet ne répond pas. Le problème vient probablement de la box ou de l\u2019opérateur.', expert: `Connexions TCP 443 vers 1.1.1.1, 8.8.8.8 et 9.9.9.9 en échec, DNS en échec. Passerelle : ${n.gateway || 'n/d'}.`, actions: ['Redémarrez votre box.', 'Vérifiez si les autres appareils de la maison ont Internet.', 'Si personne n\u2019a Internet, contactez votre opérateur.'], expertActions: ['ping de la passerelle, tracert 1.1.1.1, vérifier un proxy ou un pare-feu.'] });
    } else if (inet && inet.ok && !inet.dnsOk) {
      issue({ id: 'net-dns', component: 'net', severity: 'warning', title: 'Problème de DNS', beginner: 'Internet fonctionne, mais le PC n\u2019arrive pas à trouver les adresses des sites. Les pages peuvent ne pas s\u2019ouvrir.', expert: 'TCP sortant OK, résolution DNS en échec.', actions: ['Redémarrez votre box.'], expertActions: ['ipconfig /flushdns ; essayer un DNS public (1.1.1.1, 9.9.9.9).'] });
    } else if (inet && !inet.ok && inet.dnsOk) {
      issue({ id: 'net-filtered', component: 'net', severity: 'info', title: 'Internet filtré', beginner: 'Le PC trouve les sites mais certaines connexions sont bloquées. C\u2019est normal sur un réseau d\u2019entreprise.', expert: 'DNS OK mais TCP 443 vers des IP publiques bloqué : proxy ou pare-feu probable.', actions: ['Sur un réseau d\u2019entreprise, rien à faire.'] });
    } else if (inet && inet.latency != null && inet.latency > th.latencyWarn) {
      issue({ id: 'net-latency', component: 'net', severity: 'info', title: 'Connexion lente à répondre', beginner: `Internet répond en ${inet.latency} ms : la navigation peut sembler lente et les jeux en ligne saccader.`, expert: `Latence TCP minimale ${inet.latency} ms.`, actions: ['Rapprochez-vous de la box ou utilisez un câble.', 'Fermez les téléchargements en cours.'] });
    }
    if (wireless && wifi && wifi.quality != null) {
      if (wifi.quality < th.wifiCrit) issue({ id: 'net-wifi', component: 'net', severity: 'warning', title: 'Signal Wi\u2011Fi très faible', beginner: `Le signal Wi\u2011Fi n\u2019est qu\u2019à ${F.pct(wifi.quality)}. Attendez-vous à des coupures et des lenteurs.`, expert: `Qualité ${wifi.quality} %${wifi.signal ? `, ${wifi.signal} dBm` : ''}, canal ${wifi.channel || 'n/d'}.`, actions: ['Rapprochez le PC de la box ou utilisez un répéteur Wi\u2011Fi.', 'Si possible, branchez un câble Ethernet.'] });
      else if (wifi.quality < th.wifiWarn) issue({ id: 'net-wifi', component: 'net', severity: 'info', title: 'Signal Wi\u2011Fi moyen', beginner: `Le signal Wi\u2011Fi est à ${F.pct(wifi.quality)}. Ça fonctionne, mais pas à pleine vitesse.`, expert: `Qualité ${wifi.quality} %.`, actions: ['Rapprochez-vous de la box si la connexion vous semble lente.'] });
    }
    if (p && !wireless && p.speed > 0 && p.speed <= 100) {
      issue({ id: 'net-slowlink', component: 'net', severity: 'info', title: 'Câble réseau limité à 100 Mb/s', beginner: 'La connexion par câble fonctionne à 100 Mb/s seulement. Souvent, un câble abîmé ou ancien en est la cause.', expert: `Liaison négociée à ${p.speed} Mb/s.`, actions: ['Essayez un autre câble réseau (catégorie 5e ou mieux).', 'Essayez un autre port sur la box.'] });
    }
    for (const key of ['net-driver', 'ip-conflict']) {
      const l = recent(key, 'net');
      if (l.length) issue({ id: `ev-net-${key}`, component: 'net', severity: key === 'ip-conflict' || l.length >= 5 ? 'warning' : 'info', title: key === 'ip-conflict' ? 'Conflit d\u2019adresse IP' : 'Erreurs de la carte réseau', beginner: key === 'ip-conflict' ? 'Un autre appareil utilise la même adresse que ce PC : la connexion peut se couper.' : 'Le pilote de la carte réseau a enregistré des erreurs : des coupures sont possibles.', expert: `${l.length} événement(s) ${l[0].provider} sur 7 jours.`, evidence: l.slice(0, 10).map((x) => x.id), actions: key === 'ip-conflict' ? ['Redémarrez la box et le PC.'] : ['Mettez à jour le pilote de la carte réseau.'] });
    }

    // ======================= BATTERIE =======================
    const b = snap.battery;
    if (b) {
      const health = b.wear != null ? 100 - b.wear : null;
      const cBat = comp('battery', 'battery', {
        model: [b.vendor, b.model].filter(Boolean).join(' ') || 'Batterie',
        value: F.pct(b.percent), valueHint: b.charging ? 'en charge' : (b.ac ? 'sur secteur' : 'sur batterie'),
        percent: b.percent, charging: b.charging,
      });
      cBat.details = [
        ['Charge', F.pct(b.percent)],
        ['État', b.charging ? 'En charge' : (b.ac ? 'Branché, pas en charge' : 'Sur batterie')],
        ['Santé', health != null ? F.pct(health) : 'Inconnue'],
        ['Capacité d\u2019origine', b.designed ? `${F.num(b.designed)} ${b.unit || 'mWh'}` : '—', true],
        ['Capacité actuelle maximale', b.max ? `${F.num(b.max)} ${b.unit || 'mWh'}` : '—', true],
        ['Cycles de charge', b.cycles ? String(b.cycles) : '—'],
        ['Autonomie estimée', b.timeRemaining > 0 ? `${Math.floor(b.timeRemaining / 60)} h ${b.timeRemaining % 60} min` : '—'],
      ];
      if (b.wear != null) {
        if (b.wear >= th.battCrit) issue({ id: 'battery-wear', component: 'battery', severity: 'critical', title: 'Batterie très usée', beginner: `La batterie ne garde plus que ${F.pct(health)} de sa capacité d\u2019origine. L\u2019autonomie est fortement réduite : elle est à remplacer.`, expert: `Capacité max ${F.num(b.max)} / ${F.num(b.designed)} ${b.unit || 'mWh'} (usure ${F.pct(b.wear, 1)}), ${b.cycles || 'n/d'} cycles.`, facts: [`Santé : ${F.pct(health)}`, `Cycles : ${b.cycles || 'inconnu'}`], actions: ['Faites remplacer la batterie, surtout si elle gonfle (pavé tactile ou coque qui se soulève).', 'En attendant, utilisez le PC branché.'], expertActions: ['powercfg /batteryreport pour l\u2019historique de capacité.'] });
        else if (b.wear >= th.battWarn) issue({ id: 'battery-wear', component: 'battery', severity: 'warning', title: 'Batterie usée', beginner: `La batterie ne garde plus que ${F.pct(health)} de sa capacité d\u2019origine : le PC tient moins longtemps sans prise.`, expert: `Usure ${F.pct(b.wear, 1)}, ${b.cycles || 'n/d'} cycles.`, facts: [`Santé : ${F.pct(health)}`], actions: ['Rien d\u2019urgent. Pensez à la remplacer si l\u2019autonomie devient gênante.', 'Si votre PC le permet, limitez la charge à 80 % pour la ménager.'], expertActions: ['powercfg /batteryreport'] });
      }
      if (!b.ac && b.percent != null && b.percent <= 10) issue({ id: 'battery-low', component: 'battery', severity: 'warning', title: 'Batterie presque vide', beginner: `Il ne reste que ${F.pct(b.percent)} de batterie. Branchez le chargeur.`, expert: `Charge ${b.percent} %, secteur débranché.`, actions: ['Branchez le chargeur maintenant.'] });
    }

    // ======================= PÉRIPHÉRIQUES =======================
    // Les cartes graphiques en erreur sont déjà signalées sur leur propre composant
    const gpuHandled = gpus.some((g) => g.pnpCode);
    const pnp = (snap.pnpProblems || []).filter((x) => !(gpuHandled && /^display$/i.test(x.cls)));
    const cPer = comp('periph', 'periph', {
      model: 'USB, son, Bluetooth, webcam\u2026',
      value: pnp.filter((x) => x.code !== 22).length ? `${F.plural(pnp.filter((x) => x.code !== 22).length, 'en erreur', 'en erreur')}` : 'OK',
      valueHint: 'pilotes',
    });
    cPer.details = [['Périphériques en erreur', String(pnp.filter((x) => x.code !== 22).length)], ['Périphériques désactivés', String(pnp.filter((x) => x.code === 22).length), true]]
      .concat(pnp.map((x) => [x.name || x.deviceId, `${PNP_CODES[x.code] || `Code ${x.code}`}${x.cls ? ` (${x.cls})` : ''}`]));
    pnp.forEach((x, i) => {
      if (x.code === 22) return;
      let target = 'periph';
      if (/^net$/i.test(x.cls)) target = 'net';
      else if (/^(diskdrive|scsiadapter|hdc)$/i.test(x.cls)) target = sysDisk ? sysDisk.id : 'periph';
      else if (/^display$/i.test(x.cls) && gpus[0]) target = gpus[0].id;
      else if (/^battery$/i.test(x.cls) && b) target = 'battery';
      const critical = /^(diskdrive|scsiadapter|hdc|system|processor|computer|volume|storagevolume|firmware)$/i.test(x.cls || '');
      issue({ id: `pnp-${i}-${x.code}`, component: target, severity: [28, 39, 43, 10].includes(x.code) && target !== 'periph' ? 'critical' : 'warning',
        repair: critical || !x.deviceId ? null : { id: 'device', params: { deviceId: x.deviceId } },
        title: `${x.name || 'Un périphérique'} ne fonctionne pas`,
        beginner: `${PNP_CODES[x.code] || 'Ce périphérique est en erreur'}.`,
        expert: `${x.name} : ConfigManagerErrorCode ${x.code}, classe ${x.cls || 'n/d'}, ${x.deviceId}.`,
        actions: x.code === 28
          ? ['Ouvrez Windows Update et installez les mises à jour facultatives de pilotes.', 'Ou téléchargez le pilote sur le site du fabricant du PC.']
          : ['Débranchez puis rebranchez le périphérique (s\u2019il est externe).', 'Redémarrez le PC.', 'Dans le Gestionnaire de périphériques, faites clic droit, Désinstaller, puis redémarrez pour qu\u2019il se réinstalle.'],
        expertActions: ['pnputil /enum-devices /problem', 'Vérifier l\u2019ID matériel (VEN/DEV) pour trouver le bon pilote.'] });
    });
    const drvLoad = recent('driver-load', 'periph');
    if (drvLoad.length >= 3) issue({ id: 'ev-periph-driver', component: 'periph', severity: 'info', title: 'Des pilotes ne se chargent pas', beginner: 'Certains périphériques n\u2019ont pas démarré avec Windows.', expert: `${drvLoad.length} × Kernel-PnP 219/411 sur 7 jours.`, evidence: drvLoad.slice(0, 10).map((l) => l.id), actions: ['Mettez à jour Windows et les pilotes.'] });

    // ======================= SYSTÈME =======================
    const o = snap.os || {};
    const osName = isWin ? (o.distro || 'Windows').replace(/^Microsoft\s+/i, '') : (o.distro || o.platform || 'Système');
    const cOs = comp('os', 'os', {
      name: isWin ? 'Windows et pilotes' : 'Système et pilotes',
      model: `${osName}${o.release ? ` ${o.release}` : ''}`,
      value: snap.stability && snap.stability.index != null ? `Stabilité ${F.num(snap.stability.index, 1)}/10` : `Allumé depuis ${F.duration(snap.meta.uptime)}`,
      valueHint: snap.stability ? 'indice Windows' : '',
    });
    const bsodAll = all('bsod', null);
    const crashes7 = recent('app-crash', null);
    const services7 = recent('service-fail', null);
    const av = snap.antivirus || [];
    const otherAv = av.filter((a) => a.enabled && !/defender/i.test(a.name));
    cOs.details = [
      ['Système', `${osName} ${o.release || ''}`.trim()],
      ['Build', o.build || '—', true],
      ['Architecture', o.arch || '—', true],
      ['Nom du PC', snap.meta.hostname],
      ['Allumé depuis', F.duration(snap.meta.uptime)],
      ['Indice de stabilité', snap.stability && snap.stability.index != null ? `${F.num(snap.stability.index, 1)} / 10` : '—'],
      ['Écrans bleus (14 jours)', String(bsodAll.length)],
      ['Programmes plantés (7 jours)', String(crashes7.length)],
      ['Services en échec (7 jours)', String(services7.length), true],
      ['Protection antivirus', snap.defender ? (snap.defender.realtime ? 'Microsoft Defender actif' : (otherAv.length ? `${otherAv[0].name} actif` : 'Désactivée')) : (otherAv.length ? otherAv.map((a) => a.name).join(', ') : '—')],
      ['Redémarrage en attente', snap.pendingReboot ? 'Oui' : 'Non'],
      ['Mini-dumps d\u2019écran bleu', String((snap.minidumps || []).length), true],
      ['Droits administrateur', snap.meta.isAdmin ? 'Oui' : 'Non', true],
    ].concat((snap.otherDrives || []).map((o) => [`Lecteur ${o.mount}${o.label ? ` « ${o.label} »` : ''}`, `${o.kind}${o.provider ? `, ${o.provider}` : ''}, ${F.bytes(o.available)} libres sur ${F.bytes(o.size)}`]));
    const bsod7 = recent('bsod', null, 14);
    if (bsod7.length) {
      const codes = bsod7.map((l) => (String(l.message).match(/0x[0-9a-f]{8}/i) || [])[0]).filter(Boolean);
      issue({ id: 'ev-os-bsod', component: 'os', severity: bsod7.length >= 2 ? 'critical' : 'warning', title: bsod7.length >= 2 ? 'Écrans bleus à répétition' : 'Un écran bleu récent',
        beginner: `Windows a planté avec un écran bleu ${F.plural(bsod7.length, 'fois', 'fois')} ces deux dernières semaines.${bsod7.length >= 2 ? ' Quand ça se répète, la cause est souvent un pilote, la mémoire ou le disque.' : ' Un plantage isolé n\u2019est pas forcément grave.'}`,
        expert: `${bsod7.length} BugCheck (WER 1001) sur 14 jours${codes.length ? ` ; codes : ${[...new Set(codes)].join(', ')}` : ''}. Mini-dumps : ${(snap.minidumps || []).length}.`,
        evidence: bsod7.slice(0, 10).map((l) => l.id),
        actions: ['Installez les mises à jour Windows et les pilotes (surtout carte graphique).', 'Notez ce que vous faisiez au moment du plantage.', 'Si cela continue, montrez le rapport Nyx à un technicien.'],
        expertActions: ['Analyser C:\\Windows\\Minidump avec WinDbg (!analyze -v).', 'sfc /scannow puis DISM /Online /Cleanup-Image /RestoreHealth.', 'Tester la RAM (MemTest86) si les codes varient.'] });
    }
    if (snap.stability && snap.stability.index != null) {
      const s = snap.stability.index;
      if (s < th.stabilityCrit) issue({ id: 'os-stability', component: 'os', severity: 'warning', title: 'Windows est instable', beginner: `L\u2019indice de stabilité de Windows est de ${F.num(s, 1)} sur 10. Beaucoup de plantages ont eu lieu récemment.`, expert: `SystemStabilityIndex ${s} (Moniteur de fiabilité).`, actions: ['Tapez « Historique de fiabilité » dans le menu Démarrer pour voir le détail jour par jour.'] });
      else if (s < th.stabilityWarn) issue({ id: 'os-stability', component: 'os', severity: 'info', title: 'Stabilité de Windows moyenne', beginner: `L\u2019indice de stabilité est de ${F.num(s, 1)} sur 10 : quelques plantages récents.`, expert: `SystemStabilityIndex ${s}.`, actions: ['Consultez l\u2019« Historique de fiabilité » de Windows.'] });
    }
    if (crashes7.length >= 5) {
      const apps = {};
      for (const l of crashes7) {
        const m = String(l.message).match(/(?:Faulting application name|Nom de l[’']application défaillante)\s*:?\s*([^,\s]+)/i);
        const k = m ? m[1] : 'inconnu';
        apps[k] = (apps[k] || 0) + 1;
      }
      const top = Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 3);
      issue({ id: 'ev-os-crashes', component: 'os', severity: crashes7.length >= 15 ? 'warning' : 'info', title: 'Des programmes plantent souvent',
        beginner: `${crashes7.length} plantages de programmes cette semaine${top[0] && top[0][0] !== 'inconnu' ? `, surtout ${top[0][0]}` : ''}.`,
        expert: `Application Error 1000 : ${top.map(([k, v]) => `${k} ×${v}`).join(', ')}.`,
        evidence: crashes7.slice(0, 10).map((l) => l.id),
        actions: ['Mettez à jour ou réinstallez le programme qui plante le plus.'],
        expertActions: ['Regarder le module fautif dans le message (DLL tierce, pilote, overlay).'] });
    }
    if (services7.length >= 10) issue({ id: 'ev-os-services', component: 'os', severity: 'info', title: 'Services Windows en échec', beginner: 'Plusieurs services Windows n\u2019ont pas démarré correctement cette semaine.', expert: `${services7.length} événements Service Control Manager sur 7 jours.`, evidence: services7.slice(0, 10).map((l) => l.id), actions: ['Redémarrez le PC et installez les mises à jour.'] });
    if (snap.defender && !snap.defender.realtime && !otherAv.length) {
      issue({ id: 'os-av-off', component: 'os', severity: 'warning', title: 'Protection antivirus désactivée', beginner: 'La protection en temps réel contre les virus est désactivée et aucun autre antivirus n\u2019a été trouvé.', expert: 'Defender RealTimeProtectionEnabled=False, aucun produit tiers actif dans SecurityCenter2.', actions: ['Ouvrez « Sécurité Windows » et réactivez la protection en temps réel.'] });
    } else if (snap.defender && snap.defender.realtime && snap.defender.signatureAgeDays > 7) {
      issue({ id: 'os-av-old', component: 'os', severity: 'info', title: 'Antivirus pas à jour', beginner: `Les définitions de virus ont ${snap.defender.signatureAgeDays} jours.`, expert: `AntivirusSignatureAge=${snap.defender.signatureAgeDays}.`, actions: ['Lancez Windows Update.'] });
    }
    const wu = recent('wu-fail', null, 14);
    if (wu.length) {
      issue({ id: 'ev-os-wu', component: 'os', severity: wu.length >= 2 ? 'warning' : 'info', title: wu.length >= 2 ? 'Des mises à jour Windows échouent' : 'Une mise à jour Windows a échoué',
        beginner: `Windows Update n\u2019a pas réussi à installer ${wu.length >= 2 ? `des mises à jour (${F.plural(wu.length, 'échec')} en 14 jours)` : 'une mise à jour'}. Le PC peut rester exposé à des failles corrigées depuis.`,
        expert: `${wu.length} × WindowsUpdateClient ID 20 sur 14 jours. Dernier : ${F.date(wu[0].time)}.`,
        evidence: wu.slice(0, 10).map((x) => x.id), repair: wu.length >= 2 ? { id: 'windows-update' } : null,
        actions: ['Redémarrez le PC, puis relancez la recherche dans Windows Update.', 'Si l\u2019échec revient, utilisez la réparation de Windows Update.', 'Gardez au moins 10 Go libres sur le disque C:.'],
        expertActions: ['Code d\u2019erreur dans le message (0x800f0922 : partition de récupération ou réservée trop petite ; 0x80073712 : réserve de composants abîmée, lancer DISM).'] });
    }
    if (snap.power && snap.power.saver) {
      const onBattery = !!(snap.battery && snap.battery.ac === false);
      issue({ id: 'os-power-saver', component: 'cpu', severity: onBattery ? 'info' : 'warning', title: 'Le PC est en mode économie d\u2019énergie',
        beginner: `Le mode d\u2019alimentation « ${snap.power.label || 'Économie d\u2019énergie'} » bride le processeur en permanence : le PC est plus lent qu\u2019il ne pourrait l\u2019être.${onBattery ? ' Sur batterie, c\u2019est un choix qui se défend pour gagner en autonomie.' : ''}`,
        expert: `Schéma actif : ${snap.power.scheme || 'n/d'}${snap.power.overlay ? ` ; mode d\u2019alimentation : ${snap.power.overlay}` : ''}.`,
        repair: snap.power.schemeSaver ? { id: 'power-balanced' } : null,
        actions: snap.power.schemeSaver ? ['Repassez en mode Équilibré.'] : ['Dans Paramètres, Système, Alimentation, choisissez « Équilibré » ou « Meilleures performances » pour le mode d\u2019alimentation.'] });
    }
    if (snap.pendingReboot) issue({ id: 'os-reboot', component: 'os', severity: 'info', title: 'Redémarrage en attente', beginner: 'Des mises à jour attendent un redémarrage pour se terminer.', expert: 'Clé RebootRequired / RebootPending présente.', actions: ['Redémarrez le PC quand c\u2019est possible.'] });
    if (snap.meta.uptime > 14 * 86400) issue({ id: 'os-uptime', component: 'os', severity: 'info', title: 'PC allumé depuis longtemps', beginner: `Le PC n\u2019a pas redémarré depuis ${F.duration(snap.meta.uptime)}. Un redémarrage libère la mémoire et termine les mises à jour.`, expert: `Uptime ${F.duration(snap.meta.uptime)} (le démarrage rapide de Windows ne remet pas ce compteur à zéro).`, actions: ['Redémarrez le PC (Redémarrer, pas Arrêter).'] });

    // ------- Outils Windows proposés pour chaque problème -------
    for (const it of issues) {
      const tools = [];
      for (const [re, list] of TOOL_MAP) if (re.test(it.id)) tools.push(...list);
      it.tools = [...new Set(tools)].filter((t) => t !== 'firmware' || it.bios);
    }

    // ------- Réparation en un clic proposée pour chaque problème -------
    for (const it of issues) {
      if (it.repair !== undefined) { if (!it.repair) delete it.repair; continue; }
      if (/^net-(dns|nointernet)$|^ev-net-ip-conflict$/.test(it.id)) it.repair = { id: 'network-light' };
      else if (/^ev-os-(bsod|crashes)$|^os-stability$/.test(it.id)) it.repair = { id: 'system-files' };
    }

    // ------- Rattachement des problèmes et journaux aux composants -------
    for (const it of issues) {
      if (!comps[it.component]) it.component = 'os';
      const c = comps[it.component];
      c.issueIds.push(it.id);
      if (it.severity === 'warning' || it.severity === 'critical') c.status = worst([c.status, it.severity]);
      it.componentName = c.name;
    }
    for (const l of logs) {
      if (!comps[l.component]) l.component = 'os';
      comps[l.component].logCount++;
      l.componentName = comps[l.component].name;
    }
    issues.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
    for (const c of Object.values(comps)) {
      const top = issues.find((i) => i.component === c.id && RANK[i.severity] >= 2);
      c.summary = top ? top.title : okSummary(c, snap);
    }

    // ------- Score -------
    const crit = issues.filter((i) => i.severity === 'critical').length;
    const warn = issues.filter((i) => i.severity === 'warning').length;
    const info = issues.filter((i) => i.severity === 'info').length;
    let score = 100 - (crit ? 30 + 10 * (crit - 1) : 0) - Math.min(30, warn * 6) - Math.min(6, info * 2);
    if (crit) score = Math.min(score, 59);
    else if (warn) score = Math.min(score, 89);
    score = Math.max(5, Math.min(100, Math.round(score)));
    const state = crit ? 'critical' : (warn ? 'warning' : 'ok');
    const headline = crit
      ? (crit > 1 ? `${crit} problèmes importants détectés` : 'Un problème important détecté')
      : (warn ? (warn > 1 ? `${warn} points à surveiller` : 'Un point à surveiller') : 'Tout va bien');
    const sub = crit
      ? `${issues.find((i) => i.severity === 'critical').title}.${warn ? ` Et ${F.plural(warn, 'autre point', 'autres points')} à surveiller.` : ''}`
      : (warn ? 'Votre PC fonctionne, mais certains éléments méritent votre attention.' : 'Aucun problème détecté sur ce PC.');

    return { components: comps, issues, logs, score, state, headline, sub, counts: { critical: crit, warning: warn, info } };
  }

  function okSummary(c, snap) {
    switch (c.kind) {
      case 'cpu': return snap.cpu.temp != null ? `Fonctionne normalement, ${F.temp(snap.cpu.temp)}` : 'Fonctionne normalement';
      case 'cooling': return 'Le refroidissement fait son travail';
      case 'ram': return 'Assez de mémoire disponible';
      case 'gpu': return 'Fonctionne normalement';
      case 'mobo': return 'Aucune erreur signalée';
      case 'disk': return 'En bonne santé';
      case 'psu': return 'Aucun arrêt brutal récent';
      case 'net': return 'Connecté à Internet';
      case 'battery': return 'Batterie en bon état';
      case 'periph': return 'Tous les périphériques fonctionnent';
      case 'os': return 'Système stable';
      default: return 'Rien à signaler';
    }
  }

  return { analyze, classify, ratedFromPart, INFO, PNP_CODES, THRESHOLDS: T, RANK };
});
