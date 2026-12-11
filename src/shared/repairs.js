// Réparations en un clic : catalogue, cibles possibles sur ce PC, lecture des résultats
// et simulations pour la démo. Partagé entre le processus principal et l'interface.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./format'));
  else root.NyxRepairs = factory(root.NyxFormat);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  const BALANCED = '381b4222-f694-41f0-9685-ff5bb260df2e';

  // Classes de périphériques qu'on ne redémarre jamais : le disque de Windows ou le processeur
  // ne se « débranchent » pas à chaud sans risquer de figer le PC.
  const CRITICAL_CLASSES = /^(diskdrive|scsiadapter|hdc|system|processor|computer|volume|storagevolume|firmware)$/i;

  // ---------------------------------------------------------------------------
  // Catalogue
  // ---------------------------------------------------------------------------
  const CATALOG = [
    {
      id: 'system-files', group: 'windows', title: 'Réparer les fichiers de Windows', verb: 'Réparer les fichiers',
      what: 'Windows compare ses fichiers essentiels à des copies saines et remplace ceux qui sont abîmés. À faire après des écrans bleus, des plantages à répétition ou une fonction de Windows qui ne marche plus.',
      expert: 'DISM (Repair-WindowsImage -Online -RestoreHealth, source Windows Update) puis sfc /scannow. Bilan lu dans CBS.log, indépendamment de la langue de Windows.',
      duration: '15 à 40 minutes', admin: true, reboot: 'maybe', restore: false,
      warnings: ['Laissez le PC allumé et branché jusqu’à la fin.', 'Une connexion Internet permet à Windows de télécharger les fichiers de remplacement.'],
      steps: { dism: 'Réparation de la réserve de fichiers de Windows (DISM)', sfc: 'Vérification des fichiers système (SFC)' },
    },
    {
      id: 'windows-update', group: 'windows', title: 'Réparer Windows Update', verb: 'Réparer Windows Update',
      what: 'Vide les dossiers de travail de Windows Update pour qu’il reparte de zéro. À faire quand des mises à jour échouent en boucle ou restent bloquées.',
      expert: 'Arrêt de wuauserv, BITS, CryptSvc et msiserver ; SoftwareDistribution et catroot2 renommés en .nyx-old (la version précédente de ces copies est supprimée) ; redémarrage des services.',
      duration: '1 à 2 minutes', admin: true, reboot: 'no', restore: true,
      warnings: ['L’historique affiché dans Paramètres, Windows Update sera vidé. Les mises à jour déjà installées restent installées.'],
      steps: { stop: 'Arrêt des services de mise à jour', rename: 'Remise à zéro des dossiers de travail', start: 'Redémarrage des services' },
    },
    {
      id: 'power-balanced', group: 'windows', title: 'Repasser en mode Équilibré', verb: 'Passer en mode Équilibré',
      what: 'Le mode Économie d’énergie bride le processeur en permanence. Le mode Équilibré le laisse accélérer quand vous en avez besoin et économise le reste du temps.',
      expert: `powercfg /setactive ${BALANCED} (SCHEME_BALANCED).`,
      duration: 'immédiat', admin: false, reboot: 'no', restore: false, warnings: [],
      steps: { power: 'Changement du mode d’alimentation' },
    },
    {
      id: 'explorer', group: 'windows', title: 'Relancer l’Explorateur Windows', verb: 'Relancer l’Explorateur',
      what: 'Redémarre la barre des tâches, le menu Démarrer et l’Explorateur de fichiers quand ils sont figés ou ne répondent plus.',
      expert: 'Stop-Process explorer ; relance automatique par Windows, sinon Start-Process explorer.exe.',
      duration: '5 secondes', admin: false, reboot: 'no', restore: false,
      warnings: ['Les fenêtres de l’Explorateur de fichiers ouvertes seront fermées.'],
      steps: { explorer: 'Redémarrage de l’Explorateur' },
    },
    {
      id: 'disk-check', group: 'disks', title: 'Vérifier un disque', verb: 'Vérifier le disque', target: 'volume',
      what: 'Windows contrôle l’organisation des fichiers du lecteur, sans rien modifier. S’il trouve des erreurs, Nyx vous propose de les réparer.',
      expert: 'NTFS : Repair-Volume -Scan (chkdsk /scan, en ligne). FAT32/exFAT : chkdsk en lecture seule. ReFS se corrige seul et n’est pas analysé.',
      duration: 'de quelques secondes à une dizaine de minutes sur un disque très rempli', admin: true, reboot: 'no', restore: false, warnings: [],
      steps: { scan: 'Analyse du lecteur' },
    },
    {
      id: 'disk-fix', group: 'disks', hidden: true, title: 'Réparer un disque', verb: 'Réparer', target: 'volume',
      what: 'Windows corrige les erreurs trouvées dans l’organisation des fichiers.',
      expert: 'Disque système : fsutil dirty set (chkdsk /f au démarrage). Autres lecteurs NTFS : Repair-Volume -SpotFix puis nouvelle analyse. FAT32/exFAT : chkdsk /f /x.',
      duration: 'quelques minutes', admin: true, reboot: 'maybe', restore: false, warnings: [],
      steps: { schedule: 'Programmation de la réparation au redémarrage', spotfix: 'Réparation', fix: 'Réparation', scan: 'Nouvelle vérification' },
    },
    {
      id: 'cleanup', group: 'disks', title: 'Libérer de l’espace', verb: 'Nettoyer', target: 'items',
      what: 'Supprime les fichiers temporaires que Windows et les programmes laissent derrière eux, et les fichiers des mises à jour déjà installées. Vos documents, photos et téléchargements ne sont jamais touchés.',
      expert: '%TEMP% et %WINDIR%\\Temp (fichiers de plus de 24 h, liens et jonctions ignorés), SoftwareDistribution\\Download (wuauserv et BITS arrêtés le temps du nettoyage), MEMORY.DMP et LiveKernelReports, corbeille. Les minidumps sont gardés.',
      duration: '1 à 5 minutes', admin: true, reboot: 'no', restore: false, warnings: [],
      steps: { userTemp: 'Fichiers temporaires de votre session', winTemp: 'Fichiers temporaires de Windows', wuCache: 'Fichiers des mises à jour installées', dumps: 'Rapports de plantage volumineux', recycle: 'Corbeille' },
    },
    {
      id: 'network-light', group: 'net', title: 'Relancer la connexion Internet', verb: 'Relancer la connexion',
      what: 'Vide la mémoire des adresses de sites (cache DNS) et redemande une adresse à votre box. Règle souvent les sites qui ne s’ouvrent plus ou une connexion restée bloquée.',
      expert: 'ipconfig /flushdns, /release, /renew, puis contrôle d’une passerelle IPv4 et test Internet de Nyx.',
      duration: '30 secondes', admin: true, reboot: 'no', restore: false,
      warnings: ['Internet sera coupé quelques secondes.'],
      steps: { flush: 'Vidage du cache DNS', release: 'Libération de l’adresse', renew: 'Demande d’une nouvelle adresse', check: 'Vérification de la connexion' },
    },
    {
      id: 'network-reset', group: 'net', title: 'Réinitialiser le réseau', verb: 'Réinitialiser le réseau',
      what: 'Remet à zéro les réglages réseau de Windows. À tenter quand Internet ne marche plus sur ce PC alors qu’il marche sur les autres appareils de la maison.',
      expert: 'netsh winsock reset, netsh int ip reset, netsh int ipv6 reset, ipconfig /flushdns. Redémarrage nécessaire.',
      duration: '1 minute, puis redémarrage', admin: true, reboot: 'yes', restore: true,
      warnings: ['Le PC devra redémarrer pour terminer.', 'Les adresses IP réglées à la main seront effacées.', 'Un VPN ou un logiciel réseau devra peut-être être reconfiguré.'],
      steps: { winsock: 'Réinitialisation de Winsock', ip: 'Réinitialisation de TCP/IP' },
    },
    {
      id: 'audio', group: 'net', title: 'Relancer le son', verb: 'Relancer le son',
      what: 'Redémarre les services audio de Windows. Utile quand le son a disparu ou grésille sans raison.',
      expert: 'Restart-Service AudioEndpointBuilder -Force (relance aussi Audiosrv), puis contrôle des deux services.',
      duration: '10 secondes', admin: true, reboot: 'no', restore: false,
      warnings: ['Le son sera coupé une seconde.'],
      steps: { audio: 'Redémarrage des services audio' },
    },
    {
      id: 'device', group: 'devices', title: 'Redémarrer un périphérique en erreur', verb: 'Redémarrer le périphérique', target: 'device',
      what: 'Éteint puis rallume le périphérique dans Windows, comme si vous le débranchiez. S’il est désactivé, Nyx le réactive ; s’il n’a pas de pilote, Nyx demande à Windows de chercher à nouveau.',
      expert: 'pnputil /restart-device, /enable-device (code 22) ou /scan-devices (code 28) ; Disable/Enable-PnpDevice avant Windows 10 2004. Les contrôleurs de disque et périphériques système sont exclus.',
      duration: '10 secondes', admin: true, reboot: 'maybe', restore: false, warnings: [],
      steps: { device: 'Redémarrage du périphérique', check: 'Vérification' },
    },
  ];
  const byId = Object.fromEntries(CATALOG.map((c) => [c.id, c]));
  const GROUPS = [['windows', 'Windows'], ['disks', 'Disques'], ['net', 'Réseau et son'], ['devices', 'Périphériques']];

  // Éléments du nettoyage : cochés par défaut ou non
  const CLEAN_ITEMS = [
    { id: 'userTemp', label: 'Fichiers temporaires de votre session', on: true },
    { id: 'winTemp', label: 'Fichiers temporaires de Windows', on: true },
    { id: 'wuCache', label: 'Fichiers des mises à jour déjà installées', on: true },
    { id: 'dumps', label: 'Rapports de plantage volumineux', on: false, hint: 'Utiles à un technicien pour analyser un écran bleu : gardez-les si vous comptez en faire analyser un.' },
    { id: 'recycle', label: 'Corbeille', on: false, hint: 'Les fichiers de la corbeille seront supprimés définitivement.' },
  ];

  // Verbe et titre selon le cas : un périphérique sans pilote ou désactivé ne se « redémarre » pas
  function deviceCode(params, snap) {
    const p = params || {};
    if (p.code != null) return Number(p.code);
    const d = (snap && snap.pnpProblems || []).find((x) => x.deviceId === p.deviceId);
    return d ? d.code : null;
  }
  function verbFor(id, params, snap) {
    if (id === 'device') { const c = deviceCode(params, snap); if (c === 28) return 'Chercher un pilote'; if (c === 22) return 'Réactiver le périphérique'; }
    return (byId[id] || {}).verb || id;
  }
  function titleFor(id, params, snap) {
    if (id === 'device') { const c = deviceCode(params, snap); if (c === 28) return 'Chercher un pilote pour un périphérique'; if (c === 22) return 'Réactiver un périphérique désactivé'; }
    return (byId[id] || {}).title || id;
  }

  const stepLabel = (id, key) => (key === 'restore' ? 'Création du point de restauration' : ((byId[id] && byId[id].steps[key]) || key));

  // ---------------------------------------------------------------------------
  // Cibles disponibles sur ce PC (lecteurs, périphériques, mode d'alimentation)
  // ---------------------------------------------------------------------------
  function targets(snap) {
    const out = { volumes: [], devices: [], power: null, pendingReboot: false };
    if (!snap) return out;
    for (const d of snap.disks || []) {
      for (const v of d.volumes || []) {
        if (!/^[A-Z]:$/i.test(v.mount || '')) continue;
        out.volumes.push({ letter: v.mount.toUpperCase(), fs: v.fs || '', label: v.label || '', diskId: d.id, diskName: d.name, kind: d.kind, size: v.size, available: v.available, system: /^C:$/i.test(v.mount) });
      }
    }
    for (const x of snap.pnpProblems || []) {
      out.devices.push({ deviceId: x.deviceId, name: x.name || x.deviceId, code: x.code, cls: x.cls, repairable: !CRITICAL_CLASSES.test(x.cls || '') });
    }
    out.power = snap.power || null;
    out.pendingReboot = !!snap.pendingReboot;
    return out;
  }

  // Une réparation est-elle possible, et sur quoi ?
  function availability(id, snap) {
    const t = targets(snap);
    if (id === 'power-balanced') {
      if (!t.power) return { ok: false, why: 'Mode d’alimentation inconnu sur ce PC.' };
      if (!t.power.saver) return { ok: false, why: `Déjà en mode « ${t.power.label || 'Équilibré'} ».` };
      if (!t.power.schemeSaver) return { ok: false, why: 'Le bridage vient du curseur « Mode d’alimentation » de Windows 11 : réglez-le dans Paramètres, Système, Alimentation.', tool: 'power' };
      return { ok: true };
    }
    if (id === 'device') {
      const list = t.devices.filter((x) => x.repairable);
      return list.length ? { ok: true, devices: list } : { ok: false, why: t.devices.length ? 'Les périphériques en erreur sont des éléments système que Nyx ne redémarre pas à chaud.' : 'Aucun périphérique en erreur.' };
    }
    if (id === 'disk-check' || id === 'disk-fix') {
      return t.volumes.length ? { ok: true, volumes: t.volumes } : { ok: false, why: 'Aucun lecteur avec une lettre.' };
    }
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Lecture des résultats
  // ---------------------------------------------------------------------------
  function restoreNote(r) {
    if (!r || !r.restore) return null;
    if (r.restore === 'created') return 'Un point de restauration a été créé juste avant.';
    if (r.restore === 'recent') return 'Un point de restauration de moins de 24 heures existait déjà : Windows n’en crée pas un second.';
    return `Windows n’a pas pu créer de point de restauration${r.restoreMsg ? ` (${r.restoreMsg.slice(0, 140)})` : ''}. La protection du système est peut-être désactivée.`;
  }

  function describe(entry) {
    const id = entry.id;
    const p = entry.params || {};
    const r = entry.result || {};
    const c = byId[id] || { title: id };
    const out = { severity: 'ok', title: '', text: '', expert: '', restart: false, next: null, tool: null };
    if (entry.declined) return Object.assign(out, { severity: 'info', title: 'Réparation annulée', text: 'L’autorisation de Windows a été refusée : rien n’a été modifié.' });
    if (entry.error || r.fatal) return Object.assign(out, { severity: 'warning', title: 'La réparation n’a pas abouti', text: `Windows a renvoyé une erreur : ${String(entry.error || r.fatal).slice(0, 220)}`, expert: JSON.stringify(r).slice(0, 600) });

    if (id === 'system-files') {
      const s = r.sfc || {};
      out.expert = `DISM : ${r.dism || 'n/d'}${r.dismError ? ` (${r.dismError.slice(0, 160)})` : ''}${r.dismRestart ? ', redémarrage demandé' : ''}. SFC : code ${r.sfcExit != null ? r.sfcExit : 'n/d'}, ${s.lines || 0} lignes [SR], ${s.repaired || 0} réparé(s), ${s.unrepaired || 0} non réparable(s).`;
      if (r.dism === 'NonRepairable') Object.assign(out, { severity: 'critical', title: 'Windows est trop abîmé pour se réparer seul', text: 'La réserve de fichiers de Windows est endommagée au point de ne plus pouvoir servir de modèle. La solution est de réinstaller Windows en gardant vos fichiers : Paramètres, Système, Récupération, « Résoudre les problèmes avec Windows Update » ou « Réinstaller maintenant ».' });
      else if (!s.lines) Object.assign(out, { severity: 'info', title: 'La vérification n’a pas pu se lancer', text: `${r.dism === 'error' ? 'La réparation DISM a échoué et ' : ''}SFC ne s’est pas exécuté, souvent parce qu’une mise à jour attend un redémarrage. Redémarrez le PC, puis relancez cette réparation.` });
      else if (s.unrepaired) Object.assign(out, { severity: 'warning', title: 'Certains fichiers n’ont pas pu être réparés', text: `SFC a trouvé ${F.plural(s.unrepaired, 'fichier abîmé', 'fichiers abîmés')} que Windows n’a pas su remplacer${r.dism === 'error' ? ', probablement parce que DISM n’a pas pu télécharger les copies saines' : ''}. Redémarrez, vérifiez la connexion Internet et relancez. Si ça ne suffit pas, réinstallez Windows en gardant vos fichiers (Paramètres, Système, Récupération).` });
      else if (s.repaired) Object.assign(out, { severity: 'ok', title: 'Fichiers de Windows réparés', text: `${F.plural(s.repaired, 'fichier abîmé a été remplacé', 'fichiers abîmés ont été remplacés')}. Redémarrez le PC pour que les fichiers réparés soient utilisés.`, restart: true });
      else Object.assign(out, { severity: 'ok', title: 'Aucun fichier de Windows abîmé', text: `Les fichiers de Windows sont intacts${r.dism === 'error' ? ' (DISM n’a pas pu vérifier sa réserve, mais SFC n’a rien trouvé)' : ''}. Si les plantages continuent, la cause est ailleurs : pilote, mémoire ou disque.`, restart: !!r.dismRestart });
    } else if (id === 'disk-check') {
      const L = r.letter || p.letter;
      out.expert = `${r.fs || '?'} ; ${r.method === 'chkdsk' ? `chkdsk code ${r.exit}` : `Repair-Volume -Scan : ${r.scan || 'n/d'}`}.`;
      if (r.fs === 'ReFS') Object.assign(out, { severity: 'info', title: `${L} n’a pas besoin de vérification`, text: 'Ce lecteur utilise ReFS, un format qui détecte et corrige ses erreurs tout seul.' });
      else if (r.errors === false) Object.assign(out, { severity: 'ok', title: `Aucune erreur sur ${L}`, text: `L’organisation des fichiers de ${L} est saine.` });
      else if (r.errors === true) Object.assign(out, { severity: 'warning', title: `Erreurs trouvées sur ${L}`, text: `Windows a trouvé des erreurs dans l’organisation des fichiers de ${L}. ${r.system ? 'Comme Windows tourne sur ce lecteur, la réparation se fera au prochain redémarrage.' : 'Nyx peut les réparer maintenant.'}`, next: { id: 'disk-fix', params: { letter: L }, label: r.system ? 'Réparer au prochain redémarrage' : 'Réparer maintenant' } });
      else Object.assign(out, { severity: 'info', title: 'Vérification non concluante', text: `Windows n’a pas pu terminer l’analyse de ${L}. Fermez les programmes qui utilisent ce lecteur et réessayez.` });
    } else if (id === 'disk-fix') {
      const L = r.letter || p.letter;
      out.expert = `${r.fs || '?'} ; ${r.method || ''} ${r.spotfix ? `SpotFix : ${r.spotfix} ;` : ''} ${r.scan ? `nouvelle analyse : ${r.scan}` : ''}${r.exit != null ? ` code ${r.exit}` : ''}.`;
      if (r.scheduled) Object.assign(out, { severity: 'info', title: 'Réparation programmée', text: `${L} sera réparé au prochain redémarrage, avant l’ouverture de Windows. Ça peut durer de quelques minutes à une heure sur un gros disque dur : laissez faire sans éteindre le PC.`, restart: true });
      else if (r.errorsLeft === false) Object.assign(out, { severity: 'ok', title: `${L} réparé`, text: 'Les erreurs ont été corrigées et une nouvelle analyse ne trouve plus rien.' });
      else Object.assign(out, { severity: 'warning', title: 'Des erreurs subsistent', text: `La réparation n’a pas tout corrigé sur ${L}. Redémarrez le PC (Windows termine parfois la réparation au démarrage), puis relancez la vérification. Si les erreurs reviennent, sauvegardez vos fichiers importants : un disque dont les fichiers s’abîment sans cesse est souvent en fin de vie.`, restart: true });
    } else if (id === 'cleanup') {
      const items = r.items || {};
      const sum = Object.values(items).reduce((s, x) => s + (x.bytes || 0), 0);
      const freed = r.freed != null ? Math.max(r.freed, 0) : sum;
      const failed = Object.values(items).reduce((s, x) => s + (x.failed || 0), 0);
      const parts = CLEAN_ITEMS.filter((x) => items[x.id] && items[x.id].bytes > 0).map((x) => `${x.label.charAt(0).toLowerCase()}${x.label.slice(1)} : ${F.bytes(items[x.id].bytes)}`);
      out.expert = CLEAN_ITEMS.filter((x) => items[x.id]).map((x) => `${x.id} ${F.bytes(items[x.id].bytes || 0)} (${items[x.id].files || 0} fichiers, ${items[x.id].failed || 0} en cours d’utilisation)`).join(' ; ');
      if (Math.max(freed, sum) < 50 * 1024 ** 2) Object.assign(out, { severity: 'info', title: 'Presque rien à nettoyer', text: 'Il n’y avait pas de fichiers temporaires à supprimer. Pour gagner de la place, regardez plutôt vos téléchargements, vos vidéos et les jeux que vous n’utilisez plus.' });
      else Object.assign(out, { severity: 'ok', title: `${F.bytes(Math.max(freed, sum))} libérés`, text: `${parts.length ? `${parts.join(', ')}. ` : ''}${failed ? `${F.plural(failed, 'fichier était utilisé', 'fichiers étaient utilisés')} par un programme et ${failed > 1 ? 'ont été laissés' : 'a été laissé'} en place.` : ''}`.trim() });
    } else if (id === 'network-light') {
      out.expert = `flushdns ${r.flush}, release ${r.release}, renew ${r.renew}, passerelle IPv4 : ${r.gateway ? 'oui' : 'non'}${r.internet != null ? `, Internet : ${r.internet ? 'oui' : 'non'}` : ''}.`;
      if (r.internet || (r.internet == null && r.gateway)) Object.assign(out, { severity: 'ok', title: 'Connexion relancée', text: 'Le PC a obtenu une nouvelle adresse et Internet répond.' });
      else Object.assign(out, { severity: 'warning', title: 'Internet ne répond toujours pas', text: `${r.gateway ? 'Le PC est bien relié à la box, mais Internet ne répond pas : redémarrez la box. Si les autres appareils ont Internet, essayez la réinitialisation complète du réseau.' : 'Le PC n’a pas obtenu d’adresse de la box. Vérifiez le câble ou le Wi‑Fi, redémarrez la box, puis essayez la réinitialisation complète du réseau.'}`, next: { id: 'network-reset', params: {}, label: 'Réinitialiser le réseau' } });
    } else if (id === 'network-reset') {
      out.expert = `winsock ${r.winsock}, ip ${r.ip}, ipv6 ${r.ipv6}.`;
      if (r.winsock === 0) Object.assign(out, { severity: 'info', title: 'Réseau réinitialisé', text: 'Redémarrez le PC pour terminer. Au retour, reconnectez-vous au Wi‑Fi si Windows le demande.', restart: true });
      else Object.assign(out, { severity: 'warning', title: 'Réinitialisation incomplète', text: 'Windows n’a pas pu réinitialiser tous les réglages réseau. Redémarrez, puis essayez Paramètres, Réseau et Internet, Paramètres réseau avancés, Réinitialisation du réseau.', restart: true, tool: 'network' });
    } else if (id === 'audio') {
      out.expert = `AudioEndpointBuilder : ${r.endpoint || 'n/d'} ; Audiosrv : ${r.audiosrv || 'n/d'}.`;
      if (r.endpoint === 'Running' && r.audiosrv === 'Running') Object.assign(out, { severity: 'ok', title: 'Son relancé', text: 'Les services audio tournent à nouveau. Si le son ne revient pas, vérifiez la sortie choisie (clic sur l’icône du haut-parleur) et le pilote audio dans le Gestionnaire de périphériques.' });
      else Object.assign(out, { severity: 'warning', title: 'Les services audio ne redémarrent pas', text: 'Redémarrez le PC. Si le son ne revient toujours pas, réinstallez le pilote audio depuis le site du fabricant du PC ou de la carte mère.' });
    } else if (id === 'explorer') {
      if (r.running) Object.assign(out, { severity: 'ok', title: 'Explorateur relancé', text: 'La barre des tâches et le menu Démarrer ont redémarré.' });
      else Object.assign(out, { severity: 'warning', title: 'L’Explorateur n’est pas revenu', text: 'Appuyez sur Ctrl+Maj+Échap, puis « Exécuter une nouvelle tâche », tapez explorer et validez.' });
    } else if (id === 'windows-update') {
      const sv = r.services || {};
      out.expert = `SoftwareDistribution renommé : ${r.renamedSD ? 'oui' : 'non'} ; catroot2 renommé : ${r.renamedCat ? 'oui' : 'non'} ; services : ${Object.entries(sv).map(([k, v]) => `${k}=${v}`).join(', ')}${r.renameError ? ` ; ${r.renameError.slice(0, 160)}` : ''}.`;
      if (r.renamedSD && r.renamedCat) Object.assign(out, { severity: 'ok', title: 'Windows Update remis à zéro', text: 'Relancez la recherche de mises à jour dans Paramètres, Windows Update. La première recherche sera plus longue que d’habitude.', tool: 'update' });
      else Object.assign(out, { severity: 'warning', title: 'Remise à zéro incomplète', text: 'Un dossier de Windows Update était verrouillé. Redémarrez le PC, puis relancez cette réparation avant d’ouvrir d’autres programmes.' });
    } else if (id === 'device') {
      const name = p.name || 'Le périphérique';
      out.expert = `Action ${r.action || 'n/d'}, code de sortie ${r.exit != null ? r.exit : 'n/d'}, code d’erreur après : ${r.after != null ? r.after : 'n/d'}.`;
      if (r.present === false) Object.assign(out, { severity: 'info', title: 'Périphérique introuvable', text: `${name} n’est plus détecté : il a peut-être été débranché.` });
      else if (r.after === 0) Object.assign(out, { severity: 'ok', title: `${name} fonctionne`, text: 'Le périphérique a redémarré correctement.', restart: r.exit === 3010 });
      else if (r.after === 28) Object.assign(out, { severity: 'warning', title: 'Toujours sans pilote', text: 'Windows n’a pas de pilote pour ce périphérique. Regardez dans Windows Update, Options avancées, Mises à jour facultatives, ou téléchargez le pilote sur le site du fabricant du PC.', tool: 'update' });
      else Object.assign(out, { severity: 'warning', title: 'Toujours en erreur', text: `${r.exit === 3010 ? 'Windows demande un redémarrage pour terminer. ' : ''}Si le problème reste après un redémarrage, débranchez et rebranchez le périphérique (s’il est externe) ou réinstallez son pilote.`, restart: r.exit === 3010, tool: 'devmgmt' });
    } else if (id === 'power-balanced') {
      if (r.exit === 0 && String(r.active || '').toLowerCase().includes(BALANCED)) Object.assign(out, { severity: 'ok', title: 'Mode Équilibré activé', text: 'Le processeur peut de nouveau accélérer quand vous en avez besoin.' });
      else Object.assign(out, { severity: 'warning', title: 'Le mode n’a pas changé', text: 'Choisissez « Équilibré » vous-même dans les paramètres d’alimentation.', tool: 'power' });
    }
    out.restore = restoreNote(r);
    if (!out.title) out.title = c.title;
    return out;
  }

  // ---------------------------------------------------------------------------
  // Démo : étapes et résultats simulés, selon le PC simulé
  // ---------------------------------------------------------------------------
  const GB = 1024 ** 3;
  function demoSizes(scenario) {
    if (scenario === 'laptop') return { userTemp: 3.8 * GB, winTemp: 0.9 * GB, wuCache: 2.6 * GB, dumps: 0, recycle: 1.1 * GB };
    if (scenario === 'desktop') return { userTemp: 1.4 * GB, winTemp: 0.3 * GB, wuCache: 0.8 * GB, dumps: 1.9 * GB, recycle: 0.4 * GB };
    return { userTemp: 0.21 * GB, winTemp: 0.04 * GB, wuCache: 0.12 * GB, dumps: 0, recycle: 0.02 * GB };
  }

  function demoPlan(id, params, scenario, opts) {
    const p = params || {};
    const o = opts || {};
    const steps = [];
    if (o.restore) steps.push(['restore', 1400]);
    const keys = Object.keys((byId[id] || {}).steps || {});
    let result = {};
    if (id === 'system-files') {
      steps.push(['dism', 3500], ['sfc', 3500]);
      result = scenario === 'desktop' ? { dism: 'Healthy', dismRestart: false, sfcExit: 0, sfc: { lines: 48, repaired: 3, unrepaired: 0, verified: true } } : { dism: 'Healthy', dismRestart: false, sfcExit: 0, sfc: { lines: 12, repaired: 0, unrepaired: 0, verified: true } };
    } else if (id === 'disk-check') {
      steps.push(['scan', 1800]);
      result = { letter: p.letter, fs: 'NTFS', method: 'scan', system: /^C:$/i.test(p.letter || ''), scan: scenario === 'desktop' && /^D:$/i.test(p.letter || '') ? 'ErrorsFound' : 'NoErrorsFound' };
      result.errors = result.scan !== 'NoErrorsFound';
    } else if (id === 'disk-fix') {
      const sys = /^C:$/i.test(p.letter || '');
      steps.push(sys ? ['schedule', 900] : ['spotfix', 1600], ...(sys ? [] : [['scan', 900]]));
      result = sys ? { letter: p.letter, fs: 'NTFS', method: 'dirty', scheduled: true } : { letter: p.letter, fs: 'NTFS', method: 'spotfix', spotfix: 'NoErrorsFound', scan: 'NoErrorsFound', errorsLeft: false };
    } else if (id === 'cleanup') {
      const sizes = demoSizes(scenario);
      const items = {};
      for (const it of CLEAN_ITEMS) {
        if (!(p.items || []).includes(it.id)) continue;
        steps.push([it.id, 900]);
        items[it.id] = { bytes: Math.round(sizes[it.id] * 0.97), files: Math.round(sizes[it.id] / (2.4 * 1024 ** 2)), failed: it.id === 'userTemp' ? 6 : 0 };
      }
      result = { items };
    } else if (id === 'network-light') {
      steps.push(['flush', 500], ['release', 900], ['renew', 1600], ['check', 800]);
      result = { flush: 0, release: 0, renew: 0, gateway: true, internet: true };
    } else if (id === 'network-reset') {
      steps.push(['winsock', 900], ['ip', 1100]);
      result = { winsock: 0, ip: 0, ipv6: 0 };
    } else if (id === 'audio') {
      steps.push(['audio', 1200]);
      result = { endpoint: 'Running', audiosrv: 'Running' };
    } else if (id === 'explorer') {
      steps.push(['explorer', 1200]);
      result = { running: true };
    } else if (id === 'windows-update') {
      steps.push(['stop', 1200], ['rename', 900], ['start', 1100]);
      result = { renamedSD: true, renamedCat: true, services: { wuauserv: 'Running', bits: 'Running', cryptsvc: 'Running' } };
    } else if (id === 'device') {
      steps.push(['device', 1500], ['check', 700]);
      result = { action: p.code === 22 ? 'enable' : p.code === 28 ? 'scan' : 'restart', exit: 0, present: true, after: p.code === 28 ? 28 : 0 };
    } else if (id === 'power-balanced') {
      steps.push(['power', 600]);
      result = { exit: 0, active: BALANCED };
    } else {
      for (const k of keys) steps.push([k, 800]);
    }
    if (o.restore) result.restore = 'created';
    return { steps, result };
  }

  return { CATALOG, byId, GROUPS, CLEAN_ITEMS, BALANCED, CRITICAL_CLASSES, stepLabel, verbFor, titleFor, targets, availability, describe, demoPlan, demoSizes };
});
