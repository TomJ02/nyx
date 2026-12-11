// Tests matériels : test de chauffe du processeur et test de vitesse des disques.
// Analyse des résultats, vitesses attendues par modèle, et simulations pour la démo.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./format'));
  else root.NyxTests = factory(root.NyxFormat);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  const mean = (a) => { const v = a.filter((x) => x != null && !Number.isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const max = (a) => { const v = a.filter((x) => x != null); return v.length ? Math.max(...v) : null; };
  const min = (a) => { const v = a.filter((x) => x != null); return v.length ? Math.min(...v) : null; };
  const median = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };

  // Durées du test de chauffe (secondes)
  const STRESS = { baseline: 8, load: 120, recovery: 30, safety: 98 };

  // ---------------------------------------------------------------------------
  // Test de chauffe : analyse
  // ---------------------------------------------------------------------------
  function analyzeStress(run, ctx) {
    const s = (run && run.samples) || [];
    const base = s.filter((x) => x.phase === 'baseline');
    const load = s.filter((x) => x.phase === 'load');
    const rec = s.filter((x) => x.phase === 'recovery');
    const res = { id: run.id, at: run.startedAt, ok: false, aborted: !!run.aborted, stopped: !!run.stopped };
    // Un arrêt de sécurité est toujours analysé, même s'il survient très tôt
    if (load.length < 30 && !(run.aborted && load.length >= 2)) { res.reason = 'short'; return res; }
    const laptop = !!(ctx && ctx.isLaptop);
    const platform = (ctx && ctx.platform) || 'unknown';
    const temps = load.map((x) => x.temp);
    const hasTemp = temps.filter((t) => t != null).length >= load.length * 0.6;
    const first = load.slice(2, 12);
    const last = load.slice(-30);
    const r = {
      tIdle: median(base.map((x) => x.temp)), tPeak: max(temps), tSteady: mean(last.map((x) => x.temp)),
      perfStart: mean(first.map((x) => x.perf)), perfEnd: mean(last.map((x) => x.perf)), perfMin: min(load.map((x) => x.perf)),
      load: mean(load.map((x) => x.cpu)), fanIdle: mean(base.map((x) => x.fan)), fanLoad: mean(last.map((x) => x.fan)),
      power: mean(last.map((x) => x.power)), tAfter: rec.length ? rec[rec.length - 1].temp : null,
      loadSeconds: load.length,
    };
    r.rise = r.tIdle != null && r.tSteady != null ? r.tSteady - r.tIdle : null;
    r.drop = r.perfStart && r.perfEnd ? Math.max(0, 1 - r.perfEnd / r.perfStart) : null;
    r.recovered = r.tSteady != null && rec.length ? r.tSteady - min(rec.map((x) => x.temp)) : null;
    r.fanUp = r.fanIdle && r.fanLoad ? r.fanLoad / r.fanIdle : null;
    // Temps pour atteindre 90 % de la hausse finale
    if (hasTemp && r.rise != null && r.rise > 5) {
      const target = r.tIdle + r.rise * 0.9;
      const k = load.findIndex((x) => x.temp != null && x.temp >= target);
      r.timeTo90 = k >= 0 ? k : null;
    }
    res.metrics = r;
    res.hasTemp = hasTemp;

    // Processeurs conçus pour monter à ~95 °C en charge (Ryzen 7000/9000 hors X3D, Intel 13e/14e gén. K)
    const brand = String((ctx && ctx.cpuBrand) || '').toLowerCase();
    const hotByDesign = !laptop && ((platform === 'am5' && !/x3d/.test(brand)) || /i[79]-1[34]\d{3}k/.test(brand));
    const hotLimit = laptop ? 95 : hotByDesign ? 96 : 90;

    let v;
    const pct = (x) => F.pct(x * 100);
    const fansKnown = r.fanIdle != null && r.fanLoad != null && r.fanIdle > 0;
    if (res.aborted) {
      v = { severity: 'critical', title: 'Test arrêté : le processeur a atteint 98 °C',
        text: `Nyx a coupé la charge pour protéger le processeur, au bout de ${F.plural(load.length, 'seconde')}. Le refroidissement n’arrive pas à évacuer la chaleur d’un effort soutenu : en jeu ou en rendu, le PC ralentit, voire s’éteint.`,
        expert: `Arrêt de sécurité à ${F.temp(r.tPeak)} après ${load.length} s. Montée de ${F.temp(r.rise)} depuis le repos (${F.temp(r.tIdle)}).` };
    } else if (hasTemp && r.drop != null && r.drop >= 0.10 && r.tPeak >= 90) {
      const belowBase = r.perfEnd != null && r.perfEnd < 90;
      v = { severity: belowBase ? 'critical' : 'warning', title: belowBase ? 'Le processeur surchauffe et ralentit fortement' : 'La chaleur ralentit le processeur',
        text: `Sous charge, le processeur a atteint ${F.temp(r.tPeak)} et a dû baisser sa vitesse de ${pct(r.drop)} pour se protéger${belowBase ? ', jusqu’à passer sous sa fréquence normale' : ''}. Le refroidissement ne suit pas un effort long.`,
        expert: `Throttling thermique : performance ${F.pct(r.perfStart)} → ${F.pct(r.perfEnd)} de la fréquence de base, pic ${F.temp(r.tPeak)}, stabilisé ${F.temp(r.tSteady)}.` };
    } else if (hasTemp && r.tSteady != null && r.tSteady >= hotLimit) {
      v = { severity: 'warning', title: 'Le processeur tient, mais il chauffe beaucoup',
        text: `La vitesse est restée stable, mais la température s’est stabilisée à ${F.temp(r.tSteady)}. Il reste peu de marge : par temps chaud ou avec plus de poussière, il commencera à ralentir.`,
        expert: `Pas de throttling (perf ${F.pct(r.perfEnd)}), mais T stabilisée ${F.temp(r.tSteady)} ≥ ${hotLimit} °C.` };
    } else if (hasTemp && fansKnown && r.fanUp < 1.15 && r.rise >= 25) {
      v = { severity: 'warning', title: 'Les ventilateurs n’accélèrent pas',
        text: `La température est montée de ${F.temp(r.rise)} mais les ventilateurs sont restés à la même vitesse (${F.num(r.fanIdle)} → ${F.num(r.fanLoad)} tr/min). Leur réglage dans le BIOS est sans doute trop silencieux, ou un ventilateur est mal branché.`,
        expert: `RPM ×${F.num(r.fanUp, 2)} pour +${F.temp(r.rise)}. Vérifier la courbe PWM/DC et le connecteur (CPU_FAN).` };
    } else if (!hasTemp && r.perfStart == null) {
      v = { severity: 'info', title: 'Test terminé, sans mesure exploitable',
        text: `Le processeur a tourné à ${F.pct(r.load)} pendant ${F.plural(load.length, 'seconde')} sans planter, c’est déjà bon signe. Mais Nyx n’a pu lire ni sa température ni sa vitesse sur ce PC : lancez Nyx en administrateur, ou avec LibreHardwareMonitor, puis refaites le test.`,
        expert: 'Ni température (WMI/LHM) ni % Processor Performance disponibles pendant le test.' };
    } else if (!hasTemp) {
      if (r.drop != null && r.drop >= 0.15 && r.perfEnd < 95) {
        v = { severity: 'warning', title: 'Le processeur ralentit sous charge',
          text: `Sa vitesse a baissé de ${pct(r.drop)} pendant le test. C’est souvent la chaleur, parfois une limite de puissance. Nyx ne voit pas la température sur ce PC : lancez-le en administrateur ou avec LibreHardwareMonitor pour en avoir le cœur net.`,
          expert: `Perf ${F.pct(r.perfStart)} → ${F.pct(r.perfEnd)} ; température indisponible.` };
      } else {
        v = { severity: 'ok', title: 'Le processeur garde sa vitesse sous charge',
          text: 'Sa vitesse est restée stable pendant 2 minutes à pleine charge, ce qui est bon signe. Nyx ne voit pas la température sur ce PC : lancez-le en administrateur ou avec LibreHardwareMonitor pour un verdict complet.',
          expert: `Perf ${F.pct(r.perfStart)} → ${F.pct(r.perfEnd)} ; température indisponible.` };
      }
    } else if (r.drop != null && r.drop >= 0.10) {
      v = { severity: 'ok', title: 'Refroidissement correct',
        text: `La température reste raisonnable (${F.temp(r.tSteady)}). La vitesse a un peu baissé après le début du test : ce n’est pas la chaleur, mais la limite de puissance prévue par le fabricant${laptop ? ', normale sur un portable' : ''}.`,
        expert: `Baisse de ${pct(r.drop)} sans température élevée (pic ${F.temp(r.tPeak)}) : passage de PL2 à PL1 / limite PPT.` };
    } else {
      const excellent = r.tSteady < (laptop ? 85 : 75);
      v = { severity: 'ok', title: excellent ? 'Refroidissement excellent' : 'Refroidissement efficace',
        text: `Après 2 minutes à pleine charge, la température s’est stabilisée à ${F.temp(r.tSteady)} et le processeur n’a pas ralenti.${hotByDesign && r.tSteady >= 85 ? ' Ce processeur est conçu pour monter jusqu’à 95 °C : c’est normal.' : ''}`,
        expert: `T repos ${F.temp(r.tIdle)}, stabilisée ${F.temp(r.tSteady)}, pic ${F.temp(r.tPeak)} ; perf ${F.pct(r.perfStart)} → ${F.pct(r.perfEnd)}${r.power ? ` ; ${F.num(r.power)} W` : ''}.` };
    }
    if (r.load != null && r.load < 85) v.text += ` Remarque : le processeur n’a été chargé qu’à ${F.pct(r.load)}, un autre programme ou le mode économie d’énergie a pu limiter le test.`;
    res.verdict = v;

    // Conseils
    const recs = [];
    if (v.severity === 'warning' || v.severity === 'critical') {
      recs.push(laptop
        ? { title: 'Dégagez les grilles d’aération', text: 'Posez le portable sur une surface dure, jamais sur un lit ou un coussin. Un support ventilé fait souvent gagner 5 à 10 °C.' }
        : { title: 'Dépoussiérez le PC', text: 'PC éteint et débranché, soufflez la poussière du radiateur du processeur et des ventilateurs avec une bombe d’air sec, en bloquant les pales.' });
      if (!laptop) recs.push({ title: 'Vérifiez les ventilateurs du boîtier', text: 'Au moins un ventilateur doit faire entrer l’air à l’avant et un autre le faire sortir à l’arrière.' });
      if (v.title === 'Les ventilateurs n’accélèrent pas') recs.unshift({ title: 'Réglez les ventilateurs dans le BIOS', text: 'Dans le BIOS, choisissez un profil « Standard » ou « Performance » pour les ventilateurs, au lieu de « Silencieux ». Vérifiez que le ventilateur du processeur est branché sur la prise CPU_FAN.', tool: 'firmware' });
      recs.push({ title: 'Remplacez la pâte thermique', text: 'Sur un PC de plus de 4 ans, la pâte entre le processeur et son radiateur sèche et conduit mal la chaleur. Un technicien la change en quelques minutes.' });
      if (!laptop && (v.severity === 'critical' || r.tSteady >= 92)) recs.push({ title: 'Un meilleur ventirad', text: 'Si rien n’y fait, le radiateur d’origine est trop petit pour ce processeur : un ventirad tour à double caloduc suffit dans la plupart des cas.' });
    } else if (!hasTemp) {
      recs.push({ title: 'Mesurez aussi la température', text: 'Relancez Nyx en administrateur, ou installez LibreHardwareMonitor avec son serveur web, puis refaites le test.' });
    }
    res.recommendations = recs;
    res.summary = { id: run.id, at: run.startedAt, severity: v.severity, title: v.title, tPeak: r.tPeak, tSteady: r.tSteady, perfStart: r.perfStart, perfEnd: r.perfEnd, hasTemp, aborted: res.aborted, demo: !!run.demo };
    res.ok = true;
    return res;
  }

  // ---------------------------------------------------------------------------
  // Vitesses attendues : modèles courants (vitesses annoncées par le fabricant, en Mo/s)
  // ---------------------------------------------------------------------------
  const MODELS = [
    // Samsung
    [/990\s*pro/i, 'Samsung 990 PRO', 7450, 6900, 'nvme4'], [/990\s*evo\s*plus/i, 'Samsung 990 EVO Plus', 7250, 6300, 'nvme4'], [/990\s*evo/i, 'Samsung 990 EVO', 5000, 4200, 'nvme4'],
    [/980\s*pro|pm9a1/i, 'Samsung 980 PRO', 7000, 5000, 'nvme4'], [/ssd\s*980\b(?!\s*pro)/i, 'Samsung 980', 3500, 3000, 'nvme3'],
    [/970\s*evo\s*plus/i, 'Samsung 970 EVO Plus', 3500, 3300, 'nvme3'], [/970\s*evo/i, 'Samsung 970 EVO', 3400, 2500, 'nvme3'], [/970\s*pro/i, 'Samsung 970 PRO', 3500, 2700, 'nvme3'],
    [/960\s*evo/i, 'Samsung 960 EVO', 3200, 1900, 'nvme3'], [/960\s*pro/i, 'Samsung 960 PRO', 3500, 2100, 'nvme3'], [/pm981|mzvlb/i, 'Samsung PM981', 3000, 1800, 'nvme3'],
    [/samsung.*\b870\b\s*(evo|qvo)?/i, 'Samsung 870 $1', 560, 530, 'sata'], [/samsung.*\b860\b\s*(evo|qvo|pro)?/i, 'Samsung 860 $1', 550, 520, 'sata'], [/samsung.*\b850\b\s*(evo|pro)?/i, 'Samsung 850 $1', 540, 520, 'sata'],
    // WD
    [/sn850x/i, 'WD Black SN850X', 7300, 6600, 'nvme4'], [/sn850/i, 'WD Black SN850', 7000, 5300, 'nvme4'], [/sn770/i, 'WD Black SN770', 5150, 4900, 'nvme4'],
    [/sn580/i, 'WD Blue SN580', 4150, 4150, 'nvme4'], [/sn570/i, 'WD Blue SN570', 3500, 3000, 'nvme3'], [/sn750/i, 'WD Black SN750', 3470, 3000, 'nvme3'], [/sn550/i, 'WD Blue SN550', 2400, 1950, 'nvme3'],
    [/sa510/i, 'WD Blue SA510', 560, 520, 'sata'], [/wds\d+[gt]\d?b2b0a|wd blue.*3d/i, 'WD Blue 3D', 560, 530, 'sata'],
    // Crucial
    [/t705/i, 'Crucial T705', 14500, 12700, 'nvme5'], [/t700/i, 'Crucial T700', 12400, 11800, 'nvme5'], [/t500/i, 'Crucial T500', 7400, 7000, 'nvme4'],
    [/p5pssd|p5\s*plus/i, 'Crucial P5 Plus', 6600, 5000, 'nvme4'], [/p3pssd|p3\s*plus/i, 'Crucial P3 Plus', 5000, 4200, 'nvme4'], [/p5ssd|crucial\s*p5\b/i, 'Crucial P5', 3400, 3000, 'nvme3'],
    [/p3ssd|crucial\s*p3\b/i, 'Crucial P3', 3500, 3000, 'nvme3'], [/p2ssd|crucial\s*p2\b/i, 'Crucial P2', 2400, 1900, 'nvme3'], [/p1ssd/i, 'Crucial P1', 2000, 1700, 'nvme3'],
    [/mx500/i, 'Crucial MX500', 560, 510, 'sata'], [/bx500/i, 'Crucial BX500', 540, 500, 'sata'],
    // Kingston
    [/skc3000|kc3000/i, 'Kingston KC3000', 7000, 6000, 'nvme4'], [/sfyr|fury\s*renegade/i, 'Kingston Fury Renegade', 7300, 7000, 'nvme4'], [/snv3s|\bnv3\b/i, 'Kingston NV3', 6000, 4000, 'nvme4'],
    [/snv2s|\bnv2\b/i, 'Kingston NV2', 3500, 2800, 'nvme4'], [/snvs|\bnv1\b/i, 'Kingston NV1', 2100, 1700, 'nvme3'], [/sa2000|a2000/i, 'Kingston A2000', 2200, 2000, 'nvme3'],
    [/sa400|\ba400\b/i, 'Kingston A400', 500, 450, 'sata'], [/skc600|kc600/i, 'Kingston KC600', 550, 520, 'sata'],
    // Autres
    [/p41|hfs\d+tej9x/i, 'SK hynix Platinum P41', 7000, 6500, 'nvme4'], [/p31|hfs\d+td9tng/i, 'SK hynix Gold P31', 3500, 3200, 'nvme3'],
    [/nm790/i, 'Lexar NM790', 7400, 6500, 'nvme4'], [/nm710/i, 'Lexar NM710', 5000, 4500, 'nvme4'], [/nm620/i, 'Lexar NM620', 3300, 3000, 'nvme3'],
    [/firecuda\s*530|zp\d+gm30013/i, 'Seagate FireCuda 530', 7300, 6000, 'nvme4'], [/mp600\s*pro/i, 'Corsair MP600 PRO', 7100, 6800, 'nvme4'], [/mp600/i, 'Corsair MP600', 4950, 4250, 'nvme4'],
    [/intel.*670p|ssdpeknu/i, 'Intel 670p', 3500, 2500, 'nvme3'], [/intel.*660p|ssdpeknw/i, 'Intel 660p', 1800, 1800, 'nvme3'],
  ];
  const CATEGORY = {
    nvme: { read: [1500, 7000], write: [1000, 6000], rnd: [35, 90], label: 'SSD NVMe' },
    sata: { read: [450, 560], write: [400, 530], rnd: [20, 50], label: 'SSD SATA' },
    hdd: { read: [70, 220], write: [70, 210], rnd: [0.3, 2], label: 'disque dur' },
    usb: { read: [30, 1000], write: [20, 900], rnd: [1, 40], label: 'disque externe' },
  };

  function expectedDisk(d) {
    const name = `${d.name || ''} ${d.vendor || ''}`;
    const m = MODELS.find(([re]) => re.test(name));
    const cat = d.external ? 'usb' : d.kind === 'NVMe' ? 'nvme' : d.kind === 'SSD' ? 'sata' : d.kind === 'HDD' ? 'hdd' : 'sata';
    if (m && !d.external) {
      const g = name.match(m[0]);
      const model = m[1].replace('$1', g && g[1] ? g[1].toUpperCase() : '').trim();
      return { model, read: m[2], write: m[3], gen: m[4], category: cat, exact: true };
    }
    const c = CATEGORY[cat];
    return { model: null, category: cat, exact: false, readRange: c.read, writeRange: c.write, rndRange: c.rnd, label: c.label };
  }

  // ---------------------------------------------------------------------------
  // Test de vitesse disque : analyse
  // ---------------------------------------------------------------------------
  function analyzeDisk(run, disk, others) {
    const r = run.results || {};
    const res = { id: run.id, at: run.startedAt, diskId: run.diskId, ok: false };
    if (r.seqRead == null) { res.reason = run.error || 'incomplete'; return res; }
    const exp = expectedDisk(disk || run.disk || {});
    res.expected = exp;
    const ref = exp.exact ? exp.read : exp.readRange[1];
    const ratio = r.seqRead / ref;
    res.ratio = ratio;
    const mb = (x) => `${F.num(x, x < 10 ? 1 : 0)} Mo/s`;
    let v;
    const cat = exp.category;
    // Limites de liaison reconnaissables à leur vitesse plafond
    if (cat === 'usb' && r.seqRead >= 20 && r.seqRead <= 45) {
      v = { severity: 'warning', title: 'Disque branché sur un port USB 2.0',
        text: `Il lit à ${mb(r.seqRead)}, le plafond de l’USB 2.0. Branchez-le sur un port USB 3 (souvent bleu ou marqué « SS ») : il ira jusqu’à 10 fois plus vite.`,
        expert: `Débit séquentiel ${mb(r.seqRead)} ≈ limite USB 2.0 (480 Mb/s).` };
    } else if (cat === 'sata' && r.seqRead >= 200 && r.seqRead <= 300) {
      v = { severity: 'warning', title: 'SSD bridé par son branchement',
        text: `Ce SSD lit à ${mb(r.seqRead)} au lieu d’environ ${mb(exp.exact ? exp.read : 550)}. Cette vitesse correspond à un port SATA II ou à un câble ancien. Branchez-le sur un port SATA III (souvent numéroté 0 ou 1 sur la carte mère) avec un câble récent.`,
        expert: `Plafond ~280 Mo/s caractéristique du SATA 3 Gb/s.` };
    } else if (cat === 'nvme' && exp.exact && (exp.gen === 'nvme4' || exp.gen === 'nvme5') && r.seqRead >= 2800 && r.seqRead <= 3600) {
      v = { severity: 'info', title: 'SSD limité par l’emplacement M.2 (PCIe 3.0)',
        text: `Ce ${exp.model} peut lire à ${mb(exp.read)}, mais il plafonne à ${mb(r.seqRead)} : l’emplacement M.2 ou le processeur ne gère que le PCIe 3.0. Ce n’est pas une panne, et en usage courant la différence se remarque peu.`,
        expert: `Plafond ~3 500 Mo/s = PCIe 3.0 x4. Vérifier dans le manuel quel emplacement M.2 est en PCIe 4.0.` };
    } else if (cat === 'nvme' && exp.exact && exp.read >= 3000 && r.seqRead >= 1400 && r.seqRead <= 1900) {
      v = { severity: 'warning', title: 'SSD branché sur un emplacement M.2 lent',
        text: `Ce ${exp.model} plafonne à ${mb(r.seqRead)} au lieu de ${mb(exp.read)}, ce qui correspond à un emplacement M.2 qui n’utilise que la moitié des voies (x2). Si votre carte mère a un autre emplacement M.2, essayez le premier, le plus proche du processeur.`,
        expert: `~1 700 Mo/s ≈ PCIe 3.0 x2 (emplacement chipset ou partagé).` };
    } else if (exp.exact) {
      if (ratio >= 0.7) v = { severity: 'ok', title: 'Vitesse normale', text: `Ce ${exp.model} lit à ${mb(r.seqRead)}, soit ${F.pct(ratio * 100)} de la vitesse annoncée par le fabricant (${mb(exp.read)}). C’est le résultat attendu.`, expert: `Lecture séquentielle ${mb(r.seqRead)} / ${mb(exp.read)} annoncés (${F.pct(ratio * 100)}).` };
      else if (ratio >= 0.45) v = { severity: 'info', title: 'Un peu plus lent que prévu', text: `Ce ${exp.model} lit à ${mb(r.seqRead)}, soit ${F.pct(ratio * 100)} de la vitesse annoncée (${mb(exp.read)}). Un programme utilisait peut-être le disque pendant le test : refaites-le en fermant tout.`, expert: `Ratio ${F.pct(ratio * 100)} : activité concurrente, disque presque plein, ou firmware à mettre à jour.` };
      else v = { severity: 'warning', title: 'Nettement plus lent que prévu', text: `Ce ${exp.model} ne lit qu’à ${mb(r.seqRead)} au lieu de ${mb(exp.read)}. Causes possibles : disque presque plein, surchauffe, mauvais emplacement ou disque qui faiblit. Refaites le test en fermant tous les programmes.`, expert: `Ratio ${F.pct(ratio * 100)}. Vérifier SMART, température, firmware, liaison PCIe/SATA.` };
    } else if (cat === 'hdd') {
      if (r.seqRead < 40) v = { severity: 'warning', title: 'Disque dur très lent', text: `Il ne lit qu’à ${mb(r.seqRead)}. Même pour un disque dur, c’est peu : il est peut-être usé ou en train de faiblir. Sauvegardez vos fichiers.`, expert: `Séquentiel ${mb(r.seqRead)} < 40 Mo/s.` };
      else v = { severity: 'ok', title: 'Vitesse normale pour un disque dur', text: `Il lit à ${mb(r.seqRead)}, ce qui est normal pour un disque dur. Mais sur les petits fichiers, il ne fait que ${mb(r.rndRead)} : c’est ce qui rend Windows et les jeux lents à charger sur ce type de disque.`, expert: `Séquentiel ${mb(r.seqRead)}, 4K Q1 ${mb(r.rndRead)} (${F.num(r.rndReadIops)} IOPS, ${F.num(r.rndReadLat, 1)} ms).` };
    } else {
      const low = exp.readRange[0];
      if (r.seqRead >= low * 0.75) v = { severity: 'ok', title: 'Vitesse normale', text: `Il lit à ${mb(r.seqRead)}, dans la norme d’un ${exp.label}.`, expert: `Séquentiel ${mb(r.seqRead)} ; plage attendue ${mb(exp.readRange[0])} à ${mb(exp.readRange[1])}.` };
      else v = { severity: 'warning', title: 'Plus lent que prévu', text: `Il ne lit qu’à ${mb(r.seqRead)}, en dessous de ce qu’on attend d’un ${exp.label} (au moins ${mb(low)}).`, expert: `Séquentiel ${mb(r.seqRead)} < ${mb(low)}.` };
    }
    // Comparaison avec les autres disques testés
    const faster = (others || []).filter((o) => o.diskId !== run.diskId && o.results && o.results.rndRead && r.rndRead && o.results.rndRead > r.rndRead * 5).sort((a, b) => b.results.rndRead - a.results.rndRead)[0];
    if (faster) {
      const raw = faster.results.rndRead / r.rndRead;
      const x = raw >= 100 ? Math.round(raw / 10) * 10 : Math.round(raw);
      const kindName = faster.kind === 'HDD' ? 'disque dur' : faster.kind === 'NVMe' || faster.kind === 'SSD' ? 'SSD' : 'disque';
      const first = faster.letters ? String(faster.letters).split(',')[0].trim() : '';
      res.comparison = `Sur les petits fichiers, ${first ? `votre ${kindName} ${first}` : 'votre autre disque'} est environ ${F.num(x)} fois plus rapide que celui-ci : c’est là qu’il faut installer Windows, vos programmes et vos jeux.`;
    }
    res.verdict = v;
    res.summary = { id: run.id, at: run.startedAt, diskId: run.diskId, key: run.key, letters: run.letters, severity: v.severity, title: v.title, seqRead: r.seqRead, seqWrite: r.seqWrite, rndRead: r.rndRead, rndWrite: r.rndWrite, demo: !!run.demo };
    res.ok = true;
    return res;
  }

  // ---------------------------------------------------------------------------
  // Simulations (démo)
  // ---------------------------------------------------------------------------
  function noise(k) { const x = Math.sin(k * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x); }
  const DEMO_STRESS = {
    // Bureau : ventilateur de façade arrêté, la chaleur finit par brider le processeur
    desktop: (phase, k) => {
      if (phase === 'baseline') return { temp: 52 + noise(k) * 2, perf: 108 + noise(k + 1) * 4, cpu: 6, fan: 1240, power: 38 };
      if (phase === 'load') { const t = 52 + 44 * (1 - Math.exp(-k / 22)); const thr = t > 93 ? (t - 93) * 4 : 0; return { temp: Math.min(97, t + noise(k) * 1.5), perf: 114 - thr - noise(k + 2) * 2, cpu: 99, fan: Math.min(1650, 1240 + k * 6), power: 128 - thr }; }
      return { temp: 95 - 38 * (1 - Math.exp(-k / 9)) + noise(k), perf: 108, cpu: 5, fan: 1500 - k * 8, power: 40 };
    },
    // Portable : déjà chaud au repos, atteint 98 °C et déclenche l'arrêt de sécurité
    laptop: (phase, k) => {
      if (phase === 'baseline') return { temp: 74 + noise(k) * 2, perf: 72 + noise(k) * 5, cpu: 8, fan: null, power: null };
      if (phase === 'load') { const t = 74 + 26 * (1 - Math.exp(-k / 16)); return { temp: t + noise(k), perf: 98 - (t > 92 ? 22 : 0) - noise(k) * 3, cpu: 99, fan: null, power: null }; }
      return { temp: 98 - 25 * (1 - Math.exp(-k / 8)), perf: 70, cpu: 6, fan: null, power: null };
    },
    // PC sain : la température se stabilise vite, les ventilateurs accélèrent
    healthy: (phase, k) => {
      if (phase === 'baseline') return { temp: 41 + noise(k) * 2, perf: 112 + noise(k) * 3, cpu: 4, fan: 780, power: 42 };
      if (phase === 'load') return { temp: 41 + 31 * (1 - Math.exp(-k / 14)) + noise(k) * 1.2, perf: 118 + noise(k) * 2, cpu: 99, fan: Math.min(1380, 780 + k * 15), power: 88 + noise(k) * 3 };
      return { temp: 72 - 26 * (1 - Math.exp(-k / 7)), perf: 112, cpu: 4, fan: Math.max(780, 1380 - k * 25), power: 44 };
    },
  };
  function demoStressSample(scenario, phase, k) {
    const s = (DEMO_STRESS[scenario] || DEMO_STRESS.desktop)(phase, k);
    const r = (x) => (x == null ? null : Math.round(x * 10) / 10);
    return { phase, cpu: r(s.cpu), temp: r(s.temp), perf: r(s.perf), fan: s.fan == null ? null : Math.round(s.fan), power: r(s.power) };
  }
  // Résultats simulés de disques, par modèle
  function demoDiskResults(d) {
    const n = String(d.name || '');
    if (/980 PRO/i.test(n)) return { seqRead: 3460, seqWrite: 3210, rndRead: 72.4, rndWrite: 168.0, rndReadIops: 18530, rndReadLat: 0.054 };
    if (/WD20EZRZ/i.test(n)) return { seqRead: 31.5, seqWrite: 28.2, rndRead: 0.22, rndWrite: 0.61, rndReadIops: 56, rndReadLat: 17.8 };
    if (/MZVLB/i.test(n)) return { seqRead: 2650, seqWrite: 1320, rndRead: 48.1, rndWrite: 121.3, rndReadIops: 12310, rndReadLat: 0.081 };
    if (/SN850X/i.test(n)) return { seqRead: 6870, seqWrite: 6210, rndRead: 88.6, rndWrite: 251.2, rndReadIops: 22680, rndReadLat: 0.044 };
    if (/870 EVO/i.test(n)) return { seqRead: 548, seqWrite: 509, rndRead: 41.2, rndWrite: 103.5, rndReadIops: 10550, rndReadLat: 0.095 };
    return { seqRead: 520, seqWrite: 480, rndRead: 35, rndWrite: 90, rndReadIops: 8960, rndReadLat: 0.11 };
  }

  return { STRESS, analyzeStress, expectedDisk, analyzeDisk, demoStressSample, demoDiskResults, MODELS };
});
