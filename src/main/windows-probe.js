'use strict';
// Exécute la sonde PowerShell approfondie (deep.ps1) et renvoie son JSON.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const PS = require('./powershell');

function runDeepProbe({ days = 14, timeoutMs = 90000 } = {}) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    const started = Date.now();
    execFile(
      'powershell.exe',
      PS.fileArgs('deep.ps1', { Days: days }),
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const text = (stdout || '').trim();
        const start = text.indexOf('{');
        if (start === -1) {
          return resolve({ errors: ['powershell : ' + (err ? err.message : (stderr || 'sortie vide')).slice(0, 400)] });
        }
        try {
          const data = JSON.parse(text.slice(start));
          data.durationMs = Date.now() - started;
          resolve(data);
        } catch (e) {
          resolve({ errors: ['json : ' + e.message] });
        }
      }
    );
  });
}

// Barrettes mémoire et nombre d'emplacements (probes\memory.ps1), lus sans droits administrateur.
// Requête séparée de systeminformation : sa session PowerShell partagée peut perdre ce résultat
// quand une autre requête est refusée faute de droits.

// Types SMBIOS (DSP0134) et formats physiques CIM
const MEM_TYPES = 'Unknown|Other|DRAM|Synchronous DRAM|Cache DRAM|EDO|EDRAM|VRAM|SRAM|RAM|ROM|FLASH|EEPROM|FEPROM|EPROM|CDRAM|3DRAM|SDRAM|SGRAM|RDRAM|DDR|DDR2|DDR2 FB-DIMM|Reserved|DDR3|FBD2|DDR4|LPDDR|LPDDR2|LPDDR3|LPDDR4|Logical non-volatile device|HBM|HBM2|DDR5|LPDDR5'.split('|');
const FORM_FACTORS = 'Unknown|Other|SIP|DIP|ZIP|SOJ|Proprietary|SIMM|DIMM|TSOP|PGA|RIMM|SODIMM|SRIMM|SMD|SSMP|QFP|TQFP|SOIC|LCC|PLCC|BGA|FPBGA|LGA'.split('|');
// Codes fabricants JEDEC fréquents renvoyés par Windows à la place du nom
const JEDEC = {
  '80CE': 'Samsung', '00CE': 'Samsung', CE00: 'Samsung', '802C': 'Micron', '002C': 'Micron', '2C00': 'Micron',
  '80AD': 'SK hynix', '00AD': 'SK hynix', AD00: 'SK hynix', '859B': 'Crucial', '059B': 'Crucial', '9B05': 'Crucial',
  '04CD': 'G.Skill', CD04: 'G.Skill', '029E': 'Corsair', '9E02': 'Corsair', '0198': 'Kingston', '9801': 'Kingston',
  '04F1': 'Patriot', '0B2A': 'TeamGroup', '04CB': 'A-DATA', CB04: 'A-DATA', '8551': 'Qimonda', '017A': 'Apacer',
};

function runMemoryProbe(timeoutMs = 20000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('powershell.exe', PS.fileArgs('memory.ps1'),
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout) => {
        const text = String(stdout || '').trim();
        const start = text.indexOf('{');
        if (start === -1) return resolve(null);
        try {
          const data = JSON.parse(text.slice(start));
          const modules = (Array.isArray(data.modules) ? data.modules : (data.modules ? [data.modules] : []))
            .filter((m) => m && m.size > 0)
            .map((m) => {
              const vendorKey = String(m.vendor || '').replace(/[^0-9A-F]/gi, '').toUpperCase().slice(0, 4);
              return {
                size: m.size,
                bank: [m.bank, m.locator].map((v) => String(v || '').trim()).filter(Boolean).join(' / '),
                type: MEM_TYPES[m.smbiosType] && m.smbiosType > 2 ? MEM_TYPES[m.smbiosType] : (MEM_TYPES[m.memType] || ''),
                clockSpeed: m.clock || m.speed || 0,
                configured: m.clock || 0, // vitesse réellement appliquée (ConfiguredClockSpeed)
                speed: m.speed || 0, // vitesse maximale annoncée par la barrette (SMBIOS)
                formFactor: FORM_FACTORS[m.formFactor] || '',
                manufacturer: JEDEC[vendorKey] || (/^[0-9A-F]+$/i.test(m.vendor || '') ? '' : m.vendor),
                partNum: m.part || '',
                voltageConfigured: m.voltage ? m.voltage / 1000 : null,
              };
            });
          resolve({ modules, slots: Number(data.slots) || 0 });
        } catch (_) {
          resolve(null);
        }
      });
  });
}

// Vérification rapide des droits administrateur (sans PowerShell)
function checkAdmin() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(typeof process.getuid === 'function' ? process.getuid() === 0 : false);
    execFile('net', ['session'], { windowsHide: true, timeout: 5000 }, (err) => resolve(!err));
  });
}

// Relance l'application avec élévation (UAC)
function relaunchAsAdmin(app) {
  if (process.platform !== 'win32') return false;
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  // En développement, argv contient "." : on le transforme en chemin absolu,
  // car un processus élevé démarre dans System32.
  const args = process.argv.slice(1)
    .map((a) => (!a.startsWith('-') && fs.existsSync(a) ? path.resolve(a) : a))
    .map(q).join(',');
  const cmd = `Start-Process -FilePath ${q(process.execPath)} -WorkingDirectory ${q(process.cwd())}`
    + (args ? ` -ArgumentList ${args}` : '') + ' -Verb RunAs';
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }, (err) => {
    if (!err) app.quit();
  });
  return true;
}

module.exports = { runDeepProbe, runMemoryProbe, checkAdmin, relaunchAsAdmin };
