'use strict';
// Lancement des scripts PowerShell de Nyx.
// Les scripts sont des fichiers .ps1 lisibles, livrés avec l'application (resources\probes une fois
// empaquetée, src\main\probes en développement) et exécutés sur place avec -File : rien n'est copié
// dans le dossier temporaire ni transmis sous forme encodée.
const fs = require('fs');
const path = require('path');

function scriptPath(name) {
  if (process.resourcesPath) {
    const packaged = path.join(process.resourcesPath, 'probes', name);
    if (!packaged.includes('.asar') && fs.existsSync(packaged)) return packaged;
  }
  return path.join(__dirname, 'probes', name);
}

// Arguments de powershell.exe pour exécuter un script avec ses paramètres
function fileArgs(name, params) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath(name)];
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === false) continue;
    args.push(`-${k}`);
    if (v !== true) args.push(String(v));
  }
  return args;
}

// Ligne de commande pour Start-Process -ArgumentList (chaque valeur entre guillemets)
function commandLine(args) {
  return args.map((a) => {
    const s = String(a);
    if (/["\r\n]/.test(s)) throw new Error('argument invalide');
    return /[\s&()^|<>']/.test(s) || s === '' ? `"${s}"` : s;
  }).join(' ');
}

module.exports = { scriptPath, fileArgs, commandLine };
