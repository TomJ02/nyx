'use strict';
// Test de vitesse des disques avec DiskSpd, l'outil de mesure officiel de Microsoft
// (le moteur utilisé par CrystalDiskMark). Sa licence interdit de le redistribuer :
// Nyx le télécharge donc depuis Microsoft, avec l'accord de l'utilisateur, et vérifie
// sa signature numérique avant chaque utilisation.
const { app, net } = require('electron');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../shared/hwtests');

const DISKSPD_URL = 'https://github.com/microsoft/diskspd/releases/latest/download/DiskSpd.zip';
const FILE_SIZE = '1G';

function toolDir() { return path.join(app.getPath('userData'), 'tools', 'diskspd'); }
function exePath() { return path.join(toolDir(), process.arch === 'arm64' ? 'arm64' : 'amd64', 'diskspd.exe'); }

function ps(command, timeout = 60000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { windowsHide: true, timeout, encoding: 'utf8' }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() }));
  });
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// L'exécutable doit porter une signature valide de Microsoft
async function verifySignature(file) {
  const r = await ps(`$s = Get-AuthenticodeSignature -FilePath ${q(file)}; "$($s.Status)|$($s.SignerCertificate.Subject)"`);
  const [status, subject] = r.out.split('|');
  return { valid: status === 'Valid' && /O=Microsoft Corporation/i.test(subject || ''), status, subject };
}

async function toolStatus() {
  if (process.platform !== 'win32') return { available: false, platform: false };
  return { available: fs.existsSync(exePath()), platform: true };
}

async function downloadTool(onProgress) {
  const dir = toolDir();
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, 'DiskSpd.zip');
  const res = await net.fetch(DISKSPD_URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`téléchargement refusé (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 3600000;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
    got += value.length;
    if (onProgress) onProgress(Math.min(99, Math.round((got / total) * 100)));
  }
  fs.writeFileSync(zip, Buffer.concat(chunks));
  const ex = await ps(`Expand-Archive -LiteralPath ${q(zip)} -DestinationPath ${q(dir)} -Force`, 120000);
  try { fs.unlinkSync(zip); } catch (_) { /* déjà supprimé */ }
  if (!ex.ok || !fs.existsSync(exePath())) throw new Error(`extraction impossible : ${ex.err.slice(0, 200)}`);
  const sig = await verifySignature(exePath());
  if (!sig.valid) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`signature Microsoft invalide (${sig.status || 'inconnue'})`);
  }
  if (onProgress) onProgress(100);
  return true;
}

// Lecture du rapport XML de DiskSpd
function parseXml(xml) {
  const all = (tag) => [...xml.matchAll(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'g'))].map((m) => parseFloat(m[1])).filter((v) => Number.isFinite(v));
  const sum = (tag) => all(tag).reduce((a, b) => a + b, 0);
  const avg = (tag) => { const v = all(tag); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const seconds = all('TestTimeSeconds')[0];
  if (!seconds) return null;
  return {
    seconds,
    readMBs: sum('ReadBytes') / 1e6 / seconds, writeMBs: sum('WriteBytes') / 1e6 / seconds,
    readIops: sum('ReadCount') / seconds, writeIops: sum('WriteCount') / seconds,
    readLat: avg('AverageReadLatencyMilliseconds'), writeLat: avg('AverageWriteLatencyMilliseconds'),
  };
}

// Ordre : écriture d'abord, pour que les lectures portent sur des données réelles
// (certains SSD répondent instantanément sur des zones jamais écrites, ce qui fausserait le résultat)
const PHASES = [
  { id: 'seqWrite', label: 'Écriture séquentielle', args: ['-c' + FILE_SIZE, '-b1M', '-o8', '-t1', '-s', '-w100', '-d5', '-W1', '-Su', '-L', '-Z1M', '-Rxml'] },
  { id: 'seqRead', label: 'Lecture séquentielle', args: ['-b1M', '-o8', '-t1', '-s', '-w0', '-d5', '-W1', '-Su', '-L', '-Rxml'] },
  { id: 'rndRead', label: 'Lecture de petits fichiers', args: ['-b4K', '-o1', '-t1', '-r', '-w0', '-d5', '-W1', '-Su', '-L', '-Rxml'] },
  { id: 'rndWrite', label: 'Écriture de petits fichiers', args: ['-b4K', '-o1', '-t1', '-r', '-w100', '-d5', '-W1', '-Su', '-L', '-Z1M', '-Rxml'] },
];

function runDiskSpd(args, file) {
  return new Promise((resolve) => {
    execFile(exePath(), [...args, file], { windowsHide: true, timeout: 180000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ err, out: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

class DiskTest {
  constructor({ disk, volume, demo, onPhase }) {
    this.disk = disk;
    this.volume = volume;
    this.demo = demo;
    this.onPhase = onPhase || (() => {});
    this.cancelled = false;
  }

  async run() {
    const startedAt = Date.now();
    const run = { id: `disk-${startedAt}`, startedAt, diskId: this.disk.id, key: this.disk.serial || this.disk.name, letters: (this.disk.volumes || []).map((v) => v.mount).filter(Boolean).join(', ') || (this.volume ? this.volume.mount : ''), disk: { name: this.disk.name, kind: this.disk.kind, external: this.disk.external, vendor: this.disk.vendor }, demo: !!this.demo, results: {}, raw: {} };
    if (this.demo) {
      const r = T.demoDiskResults(this.disk);
      for (let i = 0; i < PHASES.length; i++) {
        if (this.cancelled) return null;
        this.onPhase({ index: i, total: PHASES.length, label: PHASES[i].label });
        await new Promise((res) => setTimeout(res, 700));
      }
      run.results = r;
      return run;
    }
    const vol = this.volume;
    if (!vol || vol.available < 2.2 * 1024 ** 3) throw new Error(`il faut au moins 2,2 Go libres sur ${vol ? vol.mount : 'ce disque'}`);
    // Emplacement du fichier de test : dossier temporaire s'il est sur ce lecteur, sinon un dossier à la racine
    const letter = String(vol.mount).toUpperCase();
    const tmp = os.tmpdir();
    const dir = tmp.toUpperCase().startsWith(letter) ? path.join(tmp, 'NyxDiskTest') : `${letter}\\NyxDiskTest`;
    let createdDir = false;
    try {
      if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); createdDir = true; }
    } catch (err) {
      throw new Error(`impossible d’écrire sur ${letter} (${err.code || err.message}). Relancez Nyx en administrateur.`);
    }
    const file = path.join(dir, 'nyx-disk-test.dat');
    try {
      const sig = await verifySignature(exePath());
      if (!sig.valid) throw new Error('la signature Microsoft de DiskSpd n’est plus valide : retéléchargez-le');
      for (let i = 0; i < PHASES.length; i++) {
        if (this.cancelled) return null;
        const p = PHASES[i];
        this.onPhase({ index: i, total: PHASES.length, label: p.label });
        const out = await runDiskSpd(p.args, file);
        const parsed = parseXml(out.out);
        run.raw[p.id] = parsed;
        if (!parsed) throw new Error(`mesure « ${p.label} » illisible${out.stderr ? ` : ${out.stderr.slice(0, 160)}` : ''}`);
        if (p.id === 'seqRead') run.results.seqRead = parsed.readMBs;
        if (p.id === 'seqWrite') run.results.seqWrite = parsed.writeMBs;
        if (p.id === 'rndRead') { run.results.rndRead = parsed.readMBs; run.results.rndReadIops = parsed.readIops; run.results.rndReadLat = parsed.readLat; }
        if (p.id === 'rndWrite') { run.results.rndWrite = parsed.writeMBs; run.results.rndWriteIops = parsed.writeIops; }
      }
      return run;
    } finally {
      // Le fichier de test (1 Go) et le dossier créé par Nyx sont toujours supprimés
      try { fs.rmSync(file, { force: true }); } catch (_) { /* déjà supprimé */ }
      if (createdDir) { try { fs.rmdirSync(dir); } catch (_) { /* pas vide ou déjà supprimé */ } }
    }
  }

  cancel() { this.cancelled = true; }
}

module.exports = { DiskTest, toolStatus, downloadTool, parseXml, PHASES };
