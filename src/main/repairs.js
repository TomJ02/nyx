'use strict';
// Réparations en un clic (Windows). Les réparations elles-mêmes sont dans probes\repair.ps1, un
// script lisible livré avec Nyx et lancé tel quel (powershell.exe -File). Quand une réparation a
// besoin des droits d'administrateur, Windows affiche sa fenêtre d'autorisation, puis une fenêtre
// PowerShell réduite dans la barre des tâches montre que la réparation tourne. Le script écrit sa
// progression dans un journal JSON que Nyx lit au fur et à mesure.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PS = require('./powershell');

const IS_WIN = process.platform === 'win32';
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Paramètres du script pour une réparation (déjà validés par le processus principal)
function scriptParams(id, params, opts, logPath) {
  const p = params || {};
  return {
    Action: id,
    Log: logPath,
    Letter: p.letter ? String(p.letter)[0] : undefined,
    DeviceId: p.deviceId,
    Code: p.code != null ? Number(p.code) | 0 : undefined,
    Items: p.items ? p.items.join(',') : undefined,
    UserTemp: p.userTemp,
    Restore: !!opts.restore,
  };
}

// Lectures sans modification : le script écrit un JSON sur la sortie standard
function runJson(action, params, timeout) {
  return new Promise((resolve) => {
    execFile('powershell.exe', PS.fileArgs('repair.ps1', Object.assign({ Action: action }, params || {})),
      { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) => {
        const text = String(stdout || '').trim();
        const starts = ['{', '['].map((c) => text.indexOf(c)).filter((i) => i >= 0);
        try { resolve(starts.length ? JSON.parse(text.slice(Math.min(...starts))) : null); } catch (_) { resolve(null); }
      });
  });
}

// Taille de ce qui peut être nettoyé (sans droits d'administrateur : la taille de
// %WINDIR%\Temp peut être sous-estimée, la suppression se fera avec les droits)
function scanCleanup(userTemp) {
  return runJson('scan-cleanup', { UserTemp: userTemp }, 120000);
}

// Adaptateurs réglés avec une adresse IP fixe (effacée par la réinitialisation du réseau)
function scanStaticIp() {
  return runJson('static-ip', {}, 30000).then((v) => (Array.isArray(v) ? v : v ? [v] : []));
}

// ---------------------------------------------------------------------------
// Exécution avec suivi du journal
// ---------------------------------------------------------------------------
const TIMEOUTS = { 'system-files': 100 * 60000, 'disk-fix': 30 * 60000, 'disk-check': 30 * 60000, cleanup: 30 * 60000 };

function runScript(id, params, opts, onEvent) {
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nyx-repair-'));
    const log = path.join(dir, 'log.jsonl');
    fs.writeFileSync(log, '');
    const psArgs = PS.fileArgs('repair.ps1', scriptParams(id, params, opts, log));
    let offset = 0;
    let buf = '';
    let result = null;
    let started = false;
    const read = () => {
      let size = 0;
      try { size = fs.statSync(log).size; } catch (_) { return; }
      if (size <= offset) return;
      const fd = fs.openSync(log, 'r');
      const chunk = Buffer.alloc(size - offset);
      fs.readSync(fd, chunk, 0, chunk.length, offset);
      fs.closeSync(fd);
      offset = size;
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let ev;
        try { ev = JSON.parse(line.replace(/^﻿/, '')); } catch (_) { continue; }
        if (ev.t === 'started') { started = true; onEvent({ phase: 'running' }); }
        if (ev.t === 'step') onEvent({ phase: 'step', key: ev.key });
        if (ev.t === 'result') result = ev.data || {};
      }
    };
    const timer = setInterval(read, 400);
    let args = psArgs;
    if (opts.elevate) {
      // Fenêtre d'autorisation de Windows (UAC) ; code 99 = autorisation refusée ou élévation impossible
      const outer = `try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Minimized -Wait -PassThru -ErrorAction Stop -ArgumentList ${q(PS.commandLine(psArgs))}; exit $p.ExitCode } catch { exit 99 }`;
      args = ['-NoProfile', '-NonInteractive', '-Command', outer];
      onEvent({ phase: 'uac' });
    }
    execFile('powershell.exe', args, { windowsHide: true, timeout: TIMEOUTS[id] || 10 * 60000 }, (err) => {
      clearInterval(timer);
      read();
      const code = err && typeof err.code === 'number' ? err.code : 0;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* déjà supprimé */ }
      if (!started && code === 99) return resolve({ declined: true });
      if (!result) return resolve({ error: err && err.killed ? 'délai dépassé' : (err ? `PowerShell s’est arrêté (code ${code})` : 'aucun résultat renvoyé') });
      resolve({ result });
    });
  });
}

module.exports = { IS_WIN, runScript, scanCleanup, scanStaticIp, scriptParams };
