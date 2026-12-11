'use strict';
// Exécute la sonde PowerShell approfondie (deep.ps1) et renvoie son JSON.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function probeScriptPath() {
  // En développement : src/main/probes ; une fois empaqueté : resources/probes (hors asar)
  const candidates = [
    path.join(__dirname, 'probes', 'deep.ps1'),
    process.resourcesPath ? path.join(process.resourcesPath, 'probes', 'deep.ps1') : null,
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (_) { /* ignore */ }
  }
  return candidates[0];
}

// Copie le script dans le dossier temporaire avec un BOM UTF-8 :
// Windows PowerShell 5.1 lit les .ps1 sans BOM en ANSI, ce qui casserait les accents.
function stageScript() {
  const src = fs.readFileSync(probeScriptPath(), 'utf8').replace(/^﻿/, '');
  const dest = path.join(os.tmpdir(), 'nyx-deep-probe.ps1');
  fs.writeFileSync(dest, '﻿' + src, 'utf8');
  return dest;
}

function runDeepProbe({ days = 14, timeoutMs = 90000 } = {}) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    let script;
    try { script = stageScript(); } catch (err) { return resolve({ errors: ['staging : ' + err.message] }); }
    const started = Date.now();
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, String(days)],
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

// Barrettes mémoire et nombre d'emplacements, lus directement (sans droits administrateur).
// Requête séparée de systeminformation : sa session PowerShell partagée peut perdre ce résultat
// quand une autre requête est refusée faute de droits.
const MEMORY_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$mods = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
  [ordered]@{
    size = [double]$_.Capacity; bank = "$($_.BankLabel)"; locator = "$($_.DeviceLocator)"
    smbiosType = [int]$_.SMBIOSMemoryType; memType = [int]$_.MemoryType
    clock = [int]$_.ConfiguredClockSpeed; speed = [int]$_.Speed
    vendor = "$($_.Manufacturer)".Trim(); part = "$($_.PartNumber)".Trim()
    formFactor = [int]$_.FormFactor; voltage = [int]$_.ConfiguredVoltage
  }
})
$arrays = @(Get-CimInstance Win32_PhysicalMemoryArray | Where-Object { $_.Use -eq 3 })
$slots = ($arrays | Measure-Object -Property MemoryDevices -Sum).Sum
[Console]::Out.Write(([ordered]@{ modules = $mods; slots = [int]$slots } | ConvertTo-Json -Depth 4 -Compress))
`;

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
    const encoded = Buffer.from(MEMORY_PS, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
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
