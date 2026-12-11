// Mode démo : simule des PC avec des problèmes réalistes pour découvrir l'interface.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NyxDemo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GB = 1024 ** 3;
  const HISTORY = 150;
  const H = 3600000;
  const DAY = 24 * H;

  function noise(seed) { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); }

  const SCENARIOS = {
    desktop: {
      label: 'PC de bureau avec plusieurs soucis',
      system: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'B550 AORUS ELITE V2', chassis: 'Desktop' },
      bios: { vendor: 'American Megatrends International, LLC.', version: 'F16d', releaseDate: '2023-03-15' },
      board: { manufacturer: 'Gigabyte Technology Co., Ltd.', model: 'B550 AORUS ELITE V2' },
      os: { distro: 'Microsoft Windows 11 Professionnel', release: '24H2', build: '26100.2605', arch: 'x64' },
      cpu: { brand: 'AMD Ryzen 7 5800X', vendor: 'AuthenticAMD', cores: 8, threads: 16, speedBase: 3.8, speedMax: 4.7, socket: 'AM4', cache: { l2: 4 * 1024 ** 2, l3: 32 * 1024 ** 2 }, virtualization: true },
      temp: (t) => 88 + 2.2 * Math.sin(t / 9) + noise(t) * 1.6,
      load: (t) => 52 + 14 * Math.sin(t / 7) + noise(t + 3) * 9,
      memTotal: 16 * GB, memUse: (t) => 0.58 + 0.04 * Math.sin(t / 15),
      layout: [
        { size: 8 * GB, type: 'DDR4', clock: 2133, configured: 2133, rated: 2133, vendor: 'Corsair', part: 'CMK16GX4M2E3200C16', bank: 'DIMM 1' },
        { size: 8 * GB, type: 'DDR4', clock: 2133, configured: 2133, rated: 2133, vendor: 'Corsair', part: 'CMK16GX4M2E3200C16', bank: 'DIMM 2' },
      ],
      slots: 4,
      gpus: [{ model: 'NVIDIA GeForce RTX 3070', vendor: 'NVIDIA', integrated: false, vram: 8192, bus: 'PCIe 4.0 x16', driverVersion: '32.0.15.6636', driverDate: '2024-12-05', pnpCode: 0,
        temp: (t) => 70 + 3 * Math.sin(t / 11) + noise(t + 7) * 2, util: (t) => 46 + 12 * Math.sin(t / 6), memTotal: 8192, memUsed: (t) => 4300 + 300 * Math.sin(t / 10), fan: 48, power: (t) => 165 + 25 * Math.sin(t / 6) }],
      fans: [{ name: 'CPU Fan', rpm: 1240 }, { name: 'Ventilateur châssis avant', rpm: 0 }, { name: 'Ventilateur châssis arrière', rpm: 860 }],
      disks: [
        { name: 'Samsung SSD 980 PRO 1TB', vendor: 'Samsung', kind: 'NVMe', interface: 'NVMe', size: 1000 * 1e9, smartStatus: 'Ok', health: 'Healthy', operational: 'OK', temp: 47, wear: 12, powerOnHours: 9120, readErrors: 0, writeErrors: 0, serial: 'S5GXNF0R123456A', firmware: '5B2QGXA7',
          volumes: [{ mount: 'C:', fs: 'NTFS', size: 465 * GB, use: 81.4 }, { mount: 'F:', fs: 'NTFS', size: 465 * GB, use: 63.7 }] },
        { name: 'WDC WD20EZRZ-00Z5HB0', vendor: 'Western Digital', kind: 'HDD', interface: 'SATA', size: 2000 * 1e9, smartStatus: 'Predicted Failure', health: 'Warning', operational: 'Predictive Failure', temp: 41, wear: null, powerOnHours: 38950, readErrors: 14, writeErrors: 0, serial: 'WD-WCC4M1KX9876', firmware: '80.00A80',
          volumes: [{ mount: 'D:', fs: 'NTFS', size: 1863 * GB, use: 61.2 }] },
      ],
      network: { primary: { iface: 'Ethernet', name: 'Realtek PCIe 2.5GbE Family Controller', type: 'wired', ip4: '192.168.1.24', mac: '18:C0:4D:7A:2E:91', speed: 1000, operstate: 'up' }, gateway: '192.168.1.254', wifi: null, latency: 14 },
      battery: null,
      stability: 4.1,
      defender: { realtime: true, enabled: true, signatureAgeDays: 0, quickScanAgeDays: 2 },
      pendingReboot: false,
      power: { scheme: 'Utilisation normale', label: 'Utilisation normale', overlay: null, saver: false, schemeSaver: false },
      uptime: 2.3 * 86400,
      pnp: [],
      events: (now) => [
        ev(now - 2 * DAY - 3 * H, 'System', 'Microsoft-Windows-Kernel-Power', 41, 1, 'Le système a redémarré sans s’arrêter correctement au préalable. Cette erreur peut se produire si le système ne répond plus, s’il se bloque ou s’il n’est plus alimenté de manière inattendue. BugcheckCode 0'),
        ev(now - 2 * DAY - 3 * H + 40000, 'System', 'EventLog', 6008, 2, 'L’arrêt système précédent à 21:42:18 n’était pas prévu.'),
        ev(now - 5 * DAY - 6 * H, 'System', 'Microsoft-Windows-Kernel-Power', 41, 1, 'Le système a redémarré sans s’arrêter correctement au préalable. Cette erreur peut se produire si le système ne répond plus, s’il se bloque ou s’il n’est plus alimenté de manière inattendue. BugcheckCode 59'),
        ev(now - 5 * DAY - 6 * H + 50000, 'System', 'Microsoft-Windows-WER-SystemErrorReporting', 1001, 2, 'L’ordinateur a redémarré après une vérification d’erreur. La vérification d’erreur était : 0x0000003b (0x00000000c0000005, 0xfffff8026b4a1c20, 0xffffd5815c7f6920, 0x0000000000000000). Un vidage a été enregistré dans : C:\\Windows\\Minidump\\120226-9562-01.dmp.'),
        ev(now - 1 * DAY - 2 * H, 'System', 'Display', 4101, 3, 'Le pilote d’affichage nvlddmkm a cessé de répondre et a récupéré.'),
        ev(now - 1 * DAY - 2 * H + 600000, 'System', 'Display', 4101, 3, 'Le pilote d’affichage nvlddmkm a cessé de répondre et a récupéré.'),
        ev(now - 3 * DAY - 9 * H, 'System', 'Display', 4101, 3, 'Le pilote d’affichage nvlddmkm a cessé de répondre et a récupéré.'),
        ev(now - 6 * DAY, 'System', 'nvlddmkm', 153, 2, 'Le pilote nvlddmkm a détecté une erreur : \\Device\\Video3 Error occurred on GPUID: 100'),
        ev(now - 1 * DAY - 5 * H, 'System', 'Microsoft-Windows-WindowsUpdateClient', 20, 2, 'Échec de l’installation : Windows n’a pas pu installer la mise à jour suivante avec l’erreur 0x80073712 : Mise à jour cumulative pour Windows 11 Version 25H2 pour les systèmes x64.'),
        ev(now - 4 * DAY - 2 * H, 'System', 'Microsoft-Windows-WindowsUpdateClient', 20, 2, 'Échec de l’installation : Windows n’a pas pu installer la mise à jour suivante avec l’erreur 0x80073712 : Mise à jour cumulative pour Windows 11 Version 25H2 pour les systèmes x64.'),
        ev(now - 6 * H, 'System', 'disk', 7, 2, 'Le périphérique \\Device\\Harddisk1\\DR1 a un bloc défectueux.'),
        ev(now - 30 * H, 'System', 'disk', 7, 2, 'Le périphérique \\Device\\Harddisk1\\DR1 a un bloc défectueux.'),
        ev(now - 4 * DAY, 'System', 'disk', 7, 2, 'Le périphérique \\Device\\Harddisk1\\DR1 a un bloc défectueux.'),
        ev(now - 8 * H, 'System', 'disk', 153, 3, 'L’opération d’E/S à l’adresse logique de bloc 0x1a2b3c pour le disque 1 (adresse PDO : \\Device\\00000034) a été retentée.'),
        ev(now - 9 * H, 'System', 'disk', 153, 3, 'L’opération d’E/S à l’adresse logique de bloc 0x1a2b40 pour le disque 1 (adresse PDO : \\Device\\00000034) a été retentée.'),
        ev(now - 2 * H, 'Application', 'Application Error', 1000, 2, 'Nom de l’application défaillante : Discord.exe, version : 1.0.9175.0, horodatage : 0x66f1c2a1. Nom du module défaillant : ntdll.dll, version : 10.0.26100.2454, code d’exception : 0xc0000374.'),
        ev(now - 26 * H, 'Application', 'Application Error', 1000, 2, 'Nom de l’application défaillante : Discord.exe, version : 1.0.9175.0. Nom du module défaillant : ntdll.dll, code d’exception : 0xc0000374.'),
        ev(now - 3 * DAY, 'System', 'Service Control Manager', 7000, 2, 'Le service Intel(R) Content Protection HDCP Service n’a pas pu démarrer en raison de l’erreur : Le service n’a pas répondu assez vite à la demande de lancement ou de contrôle.'),
        ev(now - 4 * H, 'System', 'Microsoft-Windows-DistributedCOM', 10016, 3, 'Les paramètres d’autorisation propres à l’application n’accordent pas l’autorisation Local Activation…'),
      ],
      processes: [['steam.exe', 2.1, 420], ['Discord.exe', 3.4, 610], ['chrome.exe', 6.8, 1840], ['EpicGamesLauncher.exe', 1.2, 380], ['Cyberpunk2077.exe', 31.5, 7600], ['MsMpEng.exe', 1.1, 260], ['explorer.exe', 0.6, 190], ['dwm.exe', 2.4, 160], ['NVIDIA Overlay.exe', 0.9, 210]],
    },

    laptop: {
      label: 'Portable fatigué',
      system: { manufacturer: 'LENOVO', model: 'ThinkPad T14 Gen 2i', chassis: 'Notebook' },
      bios: { vendor: 'LENOVO', version: 'N34ET59W (1.59)', releaseDate: '2024-06-12' },
      board: { manufacturer: 'LENOVO', model: '20W1S2KV00' },
      os: { distro: 'Microsoft Windows 11 Famille', release: '23H2', build: '22631.4602', arch: 'x64' },
      cpu: { brand: 'Intel Core i5-1135G7', vendor: 'GenuineIntel', cores: 4, threads: 8, speedBase: 2.4, speedMax: 4.2, socket: 'BGA1449', cache: { l2: 5 * 1024 ** 2, l3: 8 * 1024 ** 2 }, virtualization: true },
      temp: (t) => 76 + 1.5 * Math.sin(t / 8) + noise(t) * 1.2,
      load: (t) => 7 + 3 * Math.sin(t / 5) + noise(t + 1) * 2,
      memTotal: 8 * GB, memUse: (t) => 0.9 + 0.025 * Math.sin(t / 12),
      layout: [{ size: 8 * GB, type: 'DDR4', clock: 3200, configured: 3200, rated: 3200, vendor: 'Samsung', part: 'M471A1K43DB1-CWE', bank: 'ChannelA-DIMM0', formFactor: 'SODIMM' }],
      slots: 2,
      gpus: [{ model: 'Intel(R) Iris(R) Xe Graphics', vendor: 'Intel Corporation', integrated: true, vram: 1024, bus: 'Intégré', driverVersion: '31.0.101.5186', driverDate: '2024-01-11', pnpCode: 0, temp: null, util: (t) => 9 + 4 * Math.sin(t / 7) }],
      fans: [],
      disks: [
        { name: 'SAMSUNG MZVLB256HBHQ-000L7', vendor: 'Samsung', kind: 'NVMe', interface: 'NVMe', size: 256 * 1e9, smartStatus: 'Ok', health: 'Healthy', operational: 'OK', temp: 52, wear: 41, powerOnHours: 11850, readErrors: 0, writeErrors: 0, serial: 'S4DYNX0N801234', firmware: '5L7QCXB7',
          volumes: [{ mount: 'C:', fs: 'NTFS', size: 237 * GB, use: 97.3 }] },
      ],
      network: { primary: { iface: 'Wi-Fi', name: 'Intel(R) Wi-Fi 6 AX201 160MHz', type: 'wireless', ip4: '192.168.1.41', mac: '74:D8:3E:12:A0:5C', speed: 144, operstate: 'up' }, gateway: '192.168.1.1', wifi: { ssid: 'Livebox-7A20', quality: 34, signal: -77, txRate: 144, channel: 6, frequency: 2437 }, latency: 46 },
      battery: { percent: 62, charging: false, ac: false, designed: 50000, max: 26400, unit: 'mWh', cycles: 612, model: '5B10W13975', vendor: 'SMP', timeRemaining: 96 },
      stability: 7.2,
      defender: { realtime: true, enabled: true, signatureAgeDays: 1, quickScanAgeDays: 1 },
      pendingReboot: true,
      power: { scheme: 'Économie d\u2019énergie', label: 'Économie d\u2019énergie', overlay: null, saver: true, schemeSaver: true },
      uptime: 19.5 * 86400,
      pnp: [{ name: 'Synaptics FS7604 Touch Fingerprint Sensor', cls: 'Biometric', code: 28, deviceId: 'USB\\VID_06CB&PID_00FC\\D4BD4B3AE2E1' }],
      events: (now) => [
        ev(now - 3 * H, 'System', 'Microsoft-Windows-Kernel-Processor-Power', 37, 3, 'La vitesse du processeur 3 dans le groupe 0 est limitée par le microprogramme système. Le processeur est dans cet état de performance réduite depuis 71 secondes depuis le dernier rapport.'),
        ev(now - 20 * H, 'System', 'Microsoft-Windows-Kernel-Processor-Power', 37, 3, 'La vitesse du processeur 0 dans le groupe 0 est limitée par le microprogramme système. Le processeur est dans cet état de performance réduite depuis 64 secondes depuis le dernier rapport.'),
        ev(now - 2 * DAY, 'System', 'Microsoft-Windows-Kernel-Processor-Power', 37, 3, 'La vitesse du processeur 1 dans le groupe 0 est limitée par le microprogramme système.'),
        ev(now - 1 * DAY, 'System', 'Microsoft-Windows-Resource-Exhaustion-Detector', 2004, 3, 'Windows a diagnostiqué une condition de mémoire virtuelle insuffisante. Les programmes suivants ont consommé le plus de mémoire virtuelle : msedge.exe (11420) a consommé 2418921472 octets, Teams.exe (9032) a consommé 1103917056 octets.'),
        ev(now - 4 * DAY, 'System', 'Microsoft-Windows-Resource-Exhaustion-Detector', 2004, 3, 'Windows a diagnostiqué une condition de mémoire virtuelle insuffisante. Les programmes suivants ont consommé le plus de mémoire virtuelle : msedge.exe (8812) a consommé 2201231360 octets.'),
        ev(now - 5 * H, 'System', 'Netwtw10', 5005, 2, 'Intel(R) Wi-Fi 6 AX201 160MHz : a rencontré une erreur interne et s’est réinitialisé.'),
        ev(now - 3 * DAY, 'System', 'Microsoft-Windows-Ntfs', 55, 2, 'Une altération a été découverte dans la structure du système de fichiers sur le volume C:.'),
        ev(now - 3 * DAY + 3 * H, 'Application', 'Chkdsk', 26226, 4, 'Vérification du système de fichiers sur C: … Windows a corrigé le système de fichiers. Aucune autre action n’est requise.'),
        ev(now - 2 * DAY, 'System', 'Microsoft-Windows-Kernel-PnP', 219, 3, 'Échec du chargement du pilote \\Driver\\WudfRd pour le périphérique USB\\VID_06CB&PID_00FC\\D4BD4B3AE2E1.'),
      ],
      processes: [['msedge.exe', 3.1, 2450], ['Teams.exe', 2.2, 1150], ['OUTLOOK.EXE', 0.8, 520], ['OneDrive.exe', 0.4, 180], ['MsMpEng.exe', 0.9, 240], ['SearchHost.exe', 0.3, 210], ['explorer.exe', 0.5, 150]],
    },

    healthy: {
      label: 'PC en pleine forme',
      system: { manufacturer: 'ASUS', model: 'ROG STRIX B650-A GAMING WIFI', chassis: 'Desktop' },
      bios: { vendor: 'American Megatrends Inc.', version: '3040', releaseDate: '2025-08-20' },
      board: { manufacturer: 'ASUSTeK COMPUTER INC.', model: 'ROG STRIX B650-A GAMING WIFI' },
      os: { distro: 'Microsoft Windows 11 Professionnel', release: '25H2', build: '26200.7171', arch: 'x64' },
      cpu: { brand: 'AMD Ryzen 7 7800X3D', vendor: 'AuthenticAMD', cores: 8, threads: 16, speedBase: 4.2, speedMax: 5.0, socket: 'AM5', cache: { l2: 8 * 1024 ** 2, l3: 96 * 1024 ** 2 }, virtualization: true },
      temp: (t) => 48 + 3 * Math.sin(t / 9) + noise(t) * 1.5,
      load: (t) => 9 + 5 * Math.sin(t / 6) + noise(t + 2) * 3,
      memTotal: 32 * GB, memUse: (t) => 0.34 + 0.02 * Math.sin(t / 15),
      layout: [
        { size: 16 * GB, type: 'DDR5', clock: 6000, configured: 6000, rated: 4800, vendor: 'G.Skill', part: 'F5-6000J3038F16G', bank: 'DIMM_A2' },
        { size: 16 * GB, type: 'DDR5', clock: 6000, configured: 6000, rated: 4800, vendor: 'G.Skill', part: 'F5-6000J3038F16G', bank: 'DIMM_B2' },
      ],
      slots: 4,
      gpus: [
        { model: 'AMD Radeon RX 7800 XT', vendor: 'AMD', integrated: false, vram: 16384, bus: 'PCIe 4.0 x16', driverVersion: '32.0.21025.1024', driverDate: '2025-10-28', pnpCode: 0, temp: (t) => 44 + 2 * Math.sin(t / 10), util: (t) => 6 + 3 * Math.sin(t / 5), memTotal: 16384, memUsed: (t) => 1900, fan: 0, power: (t) => 22 },
        { model: 'AMD Radeon(TM) Graphics', vendor: 'AMD', integrated: true, vram: 512, bus: 'Intégré', driverVersion: '32.0.21025.1024', driverDate: '2025-10-28', pnpCode: 0, temp: null, util: (t) => 0 },
      ],
      fans: [{ name: 'CPU Fan', rpm: 780 }, { name: 'Chassis Fan 1', rpm: 640 }, { name: 'Chassis Fan 2', rpm: 655 }],
      disks: [
        { name: 'WD_BLACK SN850X 2000GB', vendor: 'Western Digital', kind: 'NVMe', interface: 'NVMe', size: 2000 * 1e9, smartStatus: 'Ok', health: 'Healthy', operational: 'OK', temp: 39, wear: 2, powerOnHours: 1420, readErrors: 0, writeErrors: 0, serial: '23412K801234', firmware: '620361WD',
          volumes: [{ mount: 'C:', fs: 'NTFS', size: 1862 * GB, use: 38.5 }] },
        { name: 'Samsung SSD 870 EVO 1TB', vendor: 'Samsung', kind: 'SSD', interface: 'SATA', size: 1000 * 1e9, smartStatus: 'Ok', health: 'Healthy', operational: 'OK', temp: 34, wear: 4, powerOnHours: 3100, readErrors: 0, writeErrors: 0, serial: 'S6PUNX0T912345', firmware: 'SVT02B6Q',
          volumes: [{ mount: 'E:', fs: 'NTFS', size: 931 * GB, use: 52.1 }] },
      ],
      network: { primary: { iface: 'Ethernet', name: 'Intel(R) Ethernet Controller I226-V', type: 'wired', ip4: '192.168.1.12', mac: 'C8:7F:54:0A:11:3B', speed: 2500, operstate: 'up' }, gateway: '192.168.1.254', wifi: null, latency: 9 },
      battery: null,
      stability: 9.8,
      defender: { realtime: true, enabled: true, signatureAgeDays: 0, quickScanAgeDays: 0 },
      pendingReboot: false,
      power: { scheme: 'Utilisation normale', label: 'Utilisation normale', overlay: null, saver: false, schemeSaver: false },
      uptime: 0.4 * 86400,
      pnp: [],
      events: (now) => [
        ev(now - 10 * H, 'System', 'Microsoft-Windows-Ntfs', 98, 4, 'Le volume C: (\\Device\\HarddiskVolume3) est sain. Aucune action n’est nécessaire.'),
        ev(now - 10 * H, 'System', 'Microsoft-Windows-Ntfs', 98, 4, 'Le volume E: (\\Device\\HarddiskVolume7) est sain. Aucune action n’est nécessaire.'),
        ev(now - 34 * H, 'System', 'Microsoft-Windows-Ntfs', 98, 4, 'Le volume C: (\\Device\\HarddiskVolume3) est sain. Aucune action n’est nécessaire.'),
        ev(now - 34 * H, 'System', 'Microsoft-Windows-Ntfs', 98, 4, 'Le volume \\\\?\\Volume{3f1a…} (\\Device\\HarddiskVolume1) est sain. Aucune action n’est nécessaire.'),
        ev(now - 6 * DAY, 'System', 'Service Control Manager', 7023, 2, 'Le service Service de gestion des téléchargements s’est arrêté avec l’erreur suivante : %%3221225524'),
      ],
      processes: [['firefox.exe', 1.4, 980], ['Spotify.exe', 0.6, 320], ['MsMpEng.exe', 0.4, 230], ['explorer.exe', 0.3, 140], ['dwm.exe', 0.8, 120]],
    },
  };

  let recordSeq = 1000;
  function ev(time, log, provider, id, level, message) {
    return { time: new Date(time).toISOString(), log, provider, id, level, record: recordSeq++, message };
  }

  function createDemo(name) {
    const sc = SCENARIOS[name] || SCENARIOS.desktop;
    const startedAt = Date.now();
    const history = { t: [], cpuTemp: [], cpuLoad: [], memUse: [], gpuTemp: [], netRx: [], netTx: [] };
    const events = sc.events(startedAt);
    // Effets des réparations simulées (espace libéré, mode d'alimentation, périphérique relancé)
    const fix = { volUse: {}, power: sc.power ? Object.assign({}, sc.power) : null, pnp: (sc.pnp || []).slice() };
    function applyRepair(id, params, result) {
      if (id === 'cleanup' && result && result.items) {
        const freed = Object.values(result.items).reduce((t, x) => t + (x.bytes || 0), 0);
        sc.disks.forEach((d, i) => d.volumes.forEach((v) => {
          if (v.mount !== 'C:') return;
          const k = `${i}:${v.mount}`;
          const cur = fix.volUse[k] != null ? fix.volUse[k] : v.use;
          fix.volUse[k] = Math.max(1, cur - (freed / v.size) * 100);
        }));
      }
      if (id === 'power-balanced' && fix.power) fix.power = { scheme: 'Utilisation normale', label: 'Utilisation normale', overlay: null, saver: false, schemeSaver: false };
      if (id === 'device' && result && result.after === 0) fix.pnp = fix.pnp.filter((x) => x.deviceId !== (params || {}).deviceId);
    }
    let tick = 0;
    let peak = 0;

    function sample(k) {
      const t = k / 2;
      const temp = sc.temp(t);
      const load = Math.max(0, Math.min(100, sc.load(t)));
      const mem = sc.memUse(t) * 100;
      const g = sc.gpus[0];
      const gt = g && typeof g.temp === 'function' ? g.temp(t) : null;
      const rx = Math.max(0, 180000 + 140000 * Math.sin(t / 4) + noise(t + 5) * 90000);
      const tx = Math.max(0, 24000 + 15000 * Math.sin(t / 5));
      return { temp, load, mem, gt, rx, tx };
    }
    function push(s, time) {
      history.t.push(time);
      history.cpuTemp.push(Math.round(s.temp * 10) / 10);
      history.cpuLoad.push(Math.round(s.load * 10) / 10);
      history.memUse.push(Math.round(s.mem * 10) / 10);
      history.gpuTemp.push(s.gt != null ? Math.round(s.gt * 10) / 10 : null);
      history.netRx.push(s.rx);
      history.netTx.push(s.tx);
      for (const k of Object.keys(history)) if (history[k].length > HISTORY) history[k].shift();
      peak = Math.max(peak, s.temp);
    }
    // Pré-remplit 5 minutes d'historique
    for (let k = -HISTORY; k < 0; k++) push(sample(k), startedAt + k * 2000);

    function snapshot() {
      tick++;
      const now = Date.now();
      const s = sample(tick);
      push(s, now);
      const t = tick / 2;
      const memTotal = sc.memTotal;
      const memActive = memTotal * sc.memUse(t);
      const threads = sc.cpu.threads;
      const perCore = Array.from({ length: threads }, (_, i) => Math.round(Math.max(0, Math.min(100, s.load + (noise(t * 3 + i) - 0.5) * 40))));
      const coreTemps = Array.from({ length: sc.cpu.cores }, (_, i) => Math.round(s.temp - 3 + noise(t + i * 7) * 6));
      return {
        meta: {
          platform: 'win32', hostname: name === 'laptop' ? 'PORTABLE-MARIE' : 'PC-SALON', isAdmin: true, demo: name,
          demoLabel: sc.label, collectedAt: now, uptime: sc.uptime + (now - startedAt) / 1000,
          tempSource: 'demo', tempLabel: 'Simulation', lhm: sc.fans.length > 0, deepAt: startedAt, deepRunning: false, deepErrors: [], isLaptop: !!sc.battery,
        },
        system: sc.system, bios: sc.bios, board: sc.board, os: sc.os,
        cpu: Object.assign({}, sc.cpu, { load: s.load, loadPerCore: perCore, speed: sc.cpu.speedBase + (sc.cpu.speedMax - sc.cpu.speedBase) * Math.min(1, s.load / 60), temp: s.temp, coreTemps, tempPeak: peak }),
        mem: { total: memTotal, used: memActive * 1.15, active: memActive, available: memTotal - memActive, swapTotal: memTotal * 0.75, swapUsed: memTotal * 0.75 * Math.max(0, sc.memUse(t) - 0.6), layout: sc.layout, slots: sc.slots },
        gpus: sc.gpus.map((g, i) => ({
          id: `gpu${i}`, model: g.model, vendor: g.vendor, integrated: g.integrated, vram: g.vram, bus: g.bus, driverVersion: g.driverVersion, driverDate: g.driverDate, pnpCode: g.pnpCode,
          temp: typeof g.temp === 'function' ? g.temp(t) : null, hotspot: typeof g.temp === 'function' ? g.temp(t) + 11 : null,
          utilization: g.util ? Math.max(0, Math.round(g.util(t))) : null, memUsed: g.memUsed ? g.memUsed(t) : null, memTotal: g.memTotal || null,
          fan: g.fan != null ? g.fan : null, power: g.power ? g.power(t) : null, basicDriver: false,
        })),
        disks: sc.disks.map((d, i) => ({
          id: `disk${i}`, index: String(i), device: `\\\\.\\PHYSICALDRIVE${i}`, name: d.name, vendor: d.vendor, kind: d.kind, external: false, interface: d.interface, size: d.size,
          serial: d.serial, firmware: d.firmware, smartStatus: d.smartStatus, health: d.health, operational: d.operational, temp: d.temp, tempMax: null, wear: d.wear,
          powerOnHours: d.powerOnHours, readErrors: d.readErrors, writeErrors: d.writeErrors,
          volumes: d.volumes.map((v) => { const use = fix.volUse[`${i}:${v.mount}`] != null ? fix.volUse[`${i}:${v.mount}`] : v.use; return { mount: v.mount, fs: v.fs, size: v.size, used: v.size * use / 100, available: v.size * (1 - use / 100), use }; }),
        })),
        network: {
          primary: sc.network.primary, interfaces: [sc.network.primary], gateway: sc.network.gateway,
          wifi: sc.network.wifi ? Object.assign({}, sc.network.wifi, { quality: Math.round(sc.network.wifi.quality + Math.sin(t / 6) * 3) }) : null,
          internet: { ok: true, latency: Math.round(sc.network.latency + noise(t) * 6), dnsOk: true, dnsMs: 18, checkedAt: now },
          rx: s.rx, tx: s.tx,
        },
        battery: sc.battery ? Object.assign({}, sc.battery, { wear: (1 - sc.battery.max / sc.battery.designed) * 100, percent: Math.max(5, Math.round(sc.battery.percent - tick / 120)) }) : null,
        sensors: { source: sc.fans.length ? 'lhm' : 'demo', fans: sc.fans.map((f) => ({ name: f.name, hw: 'Nuvoton NCT6798D', kind: 'mobo', rpm: f.rpm ? Math.round(f.rpm + Math.sin(t / 4) * 25) : 0 })), list: buildSensorList(sc, s, t), boardTemps: sc.fans.length ? [{ name: 'Carte mère', value: 41 }, { name: 'VRM', value: 58 }] : [] },
        events,
        pnpProblems: fix.pnp,
        power: fix.power,
        stability: { index: sc.stability, time: new Date(now - H).toISOString() },
        defender: sc.defender,
        antivirus: [{ name: 'Windows Defender', enabled: true, upToDate: true }],
        pendingReboot: sc.pendingReboot,
        minidumps: name === 'desktop' ? [{ name: '120226-9562-01.dmp', time: new Date(startedAt - 5 * DAY - 6 * H).toISOString(), size: 2412544 }] : [],
        smartPredict: [],
        processes: sc.processes.map(([pname, cpuPct, memMb], i) => ({
          pid: 1200 + i * 316, name: pname, cpu: Math.max(0, Math.round((cpuPct + (noise(t + i) - 0.5) * cpuPct * 0.6) * 10) / 10),
          mem: Math.round(memMb * 1024 * 1024 / memTotal * 1000) / 10, memRss: memMb * 1024 * 1024, user: 'Utilisateur', path: '', started: '',
        })),
        processesAt: now,
        history,
      };
    }
    return { snapshot, applyRepair, label: sc.label };
  }

  function buildSensorList(sc, s, t) {
    const list = [];
    const cpuHw = sc.cpu.brand;
    list.push({ hw: cpuHw, kind: 'cpu', group: 'Temperatures', name: 'CPU Package', value: Math.round(s.temp * 10) / 10, min: 38, max: Math.round(s.temp + 4) });
    for (let i = 0; i < sc.cpu.cores; i++) list.push({ hw: cpuHw, kind: 'cpu', group: 'Temperatures', name: `Core #${i + 1}`, value: Math.round(s.temp - 3 + noise(t + i) * 6), min: 35, max: 96 });
    list.push({ hw: cpuHw, kind: 'cpu', group: 'Load', name: 'CPU Total', value: Math.round(s.load * 10) / 10, min: 0, max: 100 });
    list.push({ hw: cpuHw, kind: 'cpu', group: 'Powers', name: 'Package', value: Math.round(30 + s.load * 0.9), min: 12, max: 128 });
    list.push({ hw: cpuHw, kind: 'cpu', group: 'Voltages', name: 'Core (SVI2 TFN)', value: 1.25, min: 0.9, max: 1.47 });
    for (const f of sc.fans) list.push({ hw: 'Nuvoton NCT6798D', kind: 'mobo', group: 'Fans', name: f.name, value: f.rpm, min: 0, max: f.rpm + 200 });
    sc.gpus.forEach((g) => {
      if (typeof g.temp === 'function') list.push({ hw: g.model, kind: 'gpu', group: 'Temperatures', name: 'GPU Core', value: Math.round(g.temp(t) * 10) / 10, min: 35, max: 82 });
      if (g.util) list.push({ hw: g.model, kind: 'gpu', group: 'Load', name: 'GPU Core', value: Math.round(g.util(t)), min: 0, max: 100 });
    });
    sc.disks.forEach((d) => list.push({ hw: d.name, kind: 'disk', group: 'Temperatures', name: 'Temperature', value: d.temp, min: d.temp - 8, max: d.temp + 6 }));
    return list;
  }

  return { createDemo, SCENARIOS: Object.fromEntries(Object.entries(SCENARIOS).map(([k, v]) => [k, v.label])) };
});
