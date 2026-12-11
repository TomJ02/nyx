'use strict';
// Réparations en un clic (Windows). Chaque réparation est un petit script PowerShell transmis
// en -EncodedCommand : aucun fichier de script n'est écrit sur le disque, donc rien qu'un autre
// programme pourrait modifier entre le moment où Nyx l'écrit et celui où Windows l'exécute avec
// les droits d'administrateur. Le script écrit sa progression dans un journal JSON que Nyx lit
// au fur et à mesure. Les résultats sont lus par des codes et des valeurs indépendants de la
// langue de Windows (codes de sortie, énumérations PowerShell, CBS.log en anglais).
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../shared/repairs');

const IS_WIN = process.platform === 'win32';
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const encode = (script) => Buffer.from(script, 'utf16le').toString('base64');

// ---------------------------------------------------------------------------
// Briques communes des scripts
// ---------------------------------------------------------------------------
const PRELUDE = `
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$enc = New-Object System.Text.UTF8Encoding $false
function Emit($o) { [IO.File]::AppendAllText($LOG, (($o | ConvertTo-Json -Compress -Depth 6) + [char]10), $enc) }
function Step($k) { Emit @{ t = 'step'; key = $k } }
$res = [ordered]@{}
Emit @{ t = 'started'; admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
`;

const RESTORE = `
Step 'restore'
try {
  $n0 = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
  Checkpoint-Computer -Description 'Nyx' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop -WarningAction SilentlyContinue -WarningVariable rw
  $n1 = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
  if ($n1 -gt $n0) { $res.restore = 'created' } elseif ($rw) { $res.restore = 'recent' } else { $res.restore = 'created' }
} catch { $res.restore = 'failed'; $res.restoreMsg = "$($_.Exception.Message)" }
`;

// Parcours d'un dossier sans jamais suivre les liens symboliques ni les jonctions
// (sinon un lien placé dans TEMP pourrait faire supprimer des fichiers ailleurs).
const WALK = `
function Walk([string]$root, [bool]$old, [bool]$del) {
  $cut = (Get-Date).AddDays(-1); $sum = [double]0; $n = 0; $fail = 0
  $o = @{ bytes = 0; files = 0; failed = 0 }
  if (-not $root -or -not [IO.Directory]::Exists($root)) { return $o }
  $rootInfo = New-Object IO.DirectoryInfo $root
  if ($rootInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $o }
  $stack = New-Object System.Collections.Stack; $stack.Push($rootInfo)
  $dirs = New-Object System.Collections.ArrayList
  while ($stack.Count) {
    $d = $stack.Pop()
    try { $items = $d.GetFileSystemInfos() } catch { continue }
    foreach ($i in $items) {
      if ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
      if ($i -is [IO.DirectoryInfo]) { $stack.Push($i); [void]$dirs.Add(@($i, $i.LastWriteTime)); continue }
      if ($old -and $i.LastWriteTime -gt $cut) { continue }
      if ($del) { try { $l = $i.Length; if ($i.IsReadOnly) { $i.IsReadOnly = $false }; $i.Delete(); $sum += $l; $n++ } catch { $fail++ } }
      else { $sum += $i.Length; $n++ }
    }
  }
  if ($del) {
    for ($k = $dirs.Count - 1; $k -ge 0; $k--) {
      $x = $dirs[$k][0]
      try { if (@($x.GetFileSystemInfos()).Count -eq 0 -and (-not $old -or $dirs[$k][1] -lt $cut)) { $x.Delete() } } catch {}
    }
  }
  $o.bytes = $sum; $o.files = $n; $o.failed = $fail
  return $o
}
function RecycleSize() {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $t = [double]0
  foreach ($dr in [IO.DriveInfo]::GetDrives()) {
    if ($dr.DriveType -ne 'Fixed' -or -not $dr.IsReady) { continue }
    $p = Join-Path $dr.RootDirectory.FullName ('$Recycle.Bin\\' + $sid)
    $t += (Walk $p $false $false).bytes
  }
  return $t
}
function DumpFiles() {
  $l = @()
  $m = Join-Path $env:windir 'MEMORY.DMP'; if (Test-Path -LiteralPath $m) { $l += Get-Item -LiteralPath $m -Force }
  $k = Join-Path $env:windir 'LiveKernelReports'
  if (Test-Path -LiteralPath $k) { $l += Get-ChildItem -LiteralPath $k -Recurse -Force -File -Filter *.dmp -ErrorAction SilentlyContinue }
  return $l
}
`;

// ---------------------------------------------------------------------------
// Corps des réparations (paramètres déjà validés)
// ---------------------------------------------------------------------------
const BODIES = {
  'system-files': () => `
Step 'dism'
try { $img = Repair-WindowsImage -Online -RestoreHealth -NoRestart -ErrorAction Stop; $res.dism = "$($img.ImageHealthState)"; $res.dismRestart = [bool]$img.RestartNeeded }
catch { $res.dism = 'error'; $res.dismError = "$($_.Exception.Message)" }
Step 'sfc'
$cbs = Join-Path $env:windir 'Logs\\CBS\\CBS.log'
$pos = [long]0; try { $pos = (Get-Item -LiteralPath $cbs -ErrorAction Stop).Length } catch {}
$p = Start-Process -FilePath (Join-Path $env:windir 'System32\\sfc.exe') -ArgumentList '/scannow' -WindowStyle Hidden -Wait -PassThru
$res.sfcExit = $p.ExitCode
$rep = New-Object System.Collections.Generic.HashSet[string]; $bad = New-Object System.Collections.Generic.HashSet[string]; $sr = 0; $ver = $false
try {
  $fs = [IO.File]::Open($cbs, 'Open', 'Read', 'ReadWrite')
  if ($fs.Length -lt $pos) { $pos = 0 }
  [void]$fs.Seek($pos, 'Begin')
  $rd = New-Object IO.StreamReader($fs)
  while ($null -ne ($l = $rd.ReadLine())) {
    if ($l -notmatch '\\[SR\\]') { continue }
    $sr++
    if ($l -match 'Cannot repair member file(.*)') { [void]$bad.Add($Matches[1].Trim()) }
    elseif ($l -match 'Repairing corrupted file(.*)') { [void]$rep.Add($Matches[1].Trim()) }
    elseif ($l -match 'Verify complete') { $ver = $true }
  }
  $rd.Close()
} catch { $res.cbsError = "$($_.Exception.Message)" }
$res.sfc = [ordered]@{ lines = $sr; repaired = $rep.Count; unrepaired = $bad.Count; verified = $ver }
`,

  'windows-update': () => `
$names = 'wuauserv', 'bits', 'cryptsvc', 'msiserver'
Step 'stop'
foreach ($s in $names) { Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }
for ($i = 0; $i -lt 30; $i++) { if (-not (Get-Service -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.Status -ne 'Stopped' })) { break }; Start-Sleep -Seconds 1 }
Step 'rename'
$sd = Join-Path $env:windir 'SoftwareDistribution'; $cr = Join-Path $env:windir 'System32\\catroot2'
$res.renamedSD = $false; $res.renamedCat = $false
foreach ($pair in @(@($sd, 'renamedSD'), @($cr, 'renamedCat'))) {
  $src = $pair[0]; $old = "$src.nyx-old"
  if (-not (Test-Path -LiteralPath $src)) { $res[$pair[1]] = $true; continue }
  if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
  try { Rename-Item -LiteralPath $src -NewName (Split-Path $old -Leaf) -ErrorAction Stop; $res[$pair[1]] = $true } catch { $res.renameError = "$($_.Exception.Message)" }
}
Step 'start'
foreach ($s in 'cryptsvc', 'bits', 'wuauserv') { Start-Service -Name $s -ErrorAction SilentlyContinue }
$res.services = [ordered]@{}
foreach ($s in 'wuauserv', 'bits', 'cryptsvc') { $res.services[$s] = "$((Get-Service -Name $s -ErrorAction SilentlyContinue).Status)" }
`,

  'power-balanced': () => `
Step 'power'
powercfg.exe /setactive ${R.BALANCED} | Out-Null
$res.exit = $LASTEXITCODE
$res.active = "$(powercfg.exe /getactivescheme)"
`,

  explorer: () => `
Step 'explorer'
Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
$ok = $false
for ($i = 0; $i -lt 12; $i++) { Start-Sleep -Milliseconds 700; if (Get-Process -Name explorer -ErrorAction SilentlyContinue) { $ok = $true; break } }
if (-not $ok) { Start-Process explorer.exe; Start-Sleep -Seconds 2; $ok = [bool](Get-Process -Name explorer -ErrorAction SilentlyContinue) }
$res.running = $ok
`,

  'disk-check': (p) => `
$L = ${q(p.letter[0])}
$res.letter = "$L" + ':'
$res.system = ($env:SystemDrive.TrimEnd(':') -eq $L)
$v = Get-Volume -DriveLetter $L -ErrorAction Stop
$res.fs = "$($v.FileSystem)"
Step 'scan'
if ($res.fs -eq 'NTFS') {
  $r = Repair-Volume -DriveLetter $L -Scan -ErrorAction Stop
  $res.method = 'scan'; $res.scan = "$r"; $res.errors = -not ("$r" -eq 'NoErrorsFound' -or "$r" -eq '0')
} elseif ($res.fs -match '^(FAT|FAT32|exFAT)$') {
  $p = Start-Process -FilePath chkdsk.exe -ArgumentList ($L + ':') -WindowStyle Hidden -Wait -PassThru
  $res.method = 'chkdsk'; $res.exit = $p.ExitCode
  if ($p.ExitCode -eq 0) { $res.errors = $false } elseif ($p.ExitCode -eq 3) { $res.errors = $true } else { $res.errors = $null }
} else { $res.method = 'none'; $res.errors = $null }
`,

  'disk-fix': (p) => `
$L = ${q(p.letter[0])}
$res.letter = "$L" + ':'
$res.system = ($env:SystemDrive.TrimEnd(':') -eq $L)
$v = Get-Volume -DriveLetter $L -ErrorAction Stop
$res.fs = "$($v.FileSystem)"
if ($res.system) {
  Step 'schedule'
  fsutil.exe dirty set ($L + ':') | Out-Null
  $res.method = 'dirty'; $res.exit = $LASTEXITCODE; $res.scheduled = ($LASTEXITCODE -eq 0)
} elseif ($res.fs -eq 'NTFS') {
  Step 'spotfix'
  $r = Repair-Volume -DriveLetter $L -SpotFix -ErrorAction Stop
  $res.method = 'spotfix'; $res.spotfix = "$r"
  Step 'scan'
  $r2 = Repair-Volume -DriveLetter $L -Scan -ErrorAction Stop
  $res.scan = "$r2"; $res.errorsLeft = -not ("$r2" -eq 'NoErrorsFound' -or "$r2" -eq '0')
} else {
  Step 'fix'
  $p = Start-Process -FilePath chkdsk.exe -ArgumentList ($L + ':'), '/f', '/x' -WindowStyle Hidden -Wait -PassThru
  $res.method = 'chkdsk'; $res.exit = $p.ExitCode; $res.errorsLeft = -not ($p.ExitCode -eq 0 -or $p.ExitCode -eq 1)
}
`,

  // Partie qui demande les droits d'administrateur (le dossier TEMP de l'utilisateur est passé
  // explicitement : avec un compte standard, l'élévation se fait sous un autre compte).
  cleanup: (p) => `
${WALK}
$want = @(${(p.items || []).map(q).join(', ')})
$res.items = [ordered]@{}
if ($want -contains 'userTemp') { Step 'userTemp'; $res.items.userTemp = Walk ${q(p.userTemp)} $true $true }
if ($want -contains 'winTemp') { Step 'winTemp'; $res.items.winTemp = Walk (Join-Path $env:windir 'Temp') $true $true }
if ($want -contains 'wuCache') {
  Step 'wuCache'
  $was = @{}; foreach ($s in 'wuauserv', 'bits') { $was[$s] = "$((Get-Service -Name $s -ErrorAction SilentlyContinue).Status)"; Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }
  $res.items.wuCache = Walk (Join-Path $env:windir 'SoftwareDistribution\\Download') $false $true
  foreach ($s in 'bits', 'wuauserv') { if ($was[$s] -eq 'Running') { Start-Service -Name $s -ErrorAction SilentlyContinue } }
}
if ($want -contains 'dumps') {
  Step 'dumps'
  $o = @{ bytes = [double]0; files = 0; failed = 0 }
  foreach ($f in DumpFiles) { try { $l = $f.Length; $f.Delete(); $o.bytes += $l; $o.files++ } catch { $o.failed++ } }
  $res.items.dumps = $o
}
`,

  // Corbeille : toujours dans la session de l'utilisateur
  'cleanup-user': () => `
${WALK}
Step 'recycle'
$b = RecycleSize
try { Clear-RecycleBin -Force -ErrorAction Stop; $res.recycle = @{ bytes = $b; files = 0; failed = 0 } }
catch { if ($b -gt 0) { $res.recycle = @{ bytes = 0; files = 0; failed = 1 }; $res.recycleError = "$($_.Exception.Message)" } else { $res.recycle = @{ bytes = 0; files = 0; failed = 0 } } }
`,

  'network-light': () => `
Step 'flush'; ipconfig.exe /flushdns | Out-Null; $res.flush = $LASTEXITCODE
Step 'release'; ipconfig.exe /release | Out-Null; $res.release = $LASTEXITCODE
Step 'renew'; ipconfig.exe /renew | Out-Null; $res.renew = $LASTEXITCODE
Step 'check'
Start-Sleep -Seconds 2
$res.gateway = [bool](Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' })
`,

  'network-reset': () => `
Step 'winsock'; netsh.exe winsock reset | Out-Null; $res.winsock = $LASTEXITCODE
Step 'ip'
netsh.exe int ip reset | Out-Null; $res.ip = $LASTEXITCODE
netsh.exe int ipv6 reset | Out-Null; $res.ipv6 = $LASTEXITCODE
ipconfig.exe /flushdns | Out-Null
`,

  audio: () => `
Step 'audio'
try { Restart-Service -Name AudioEndpointBuilder -Force -ErrorAction Stop } catch { $res.audioError = "$($_.Exception.Message)" }
Start-Service -Name Audiosrv -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
$res.endpoint = "$((Get-Service -Name AudioEndpointBuilder).Status)"
$res.audiosrv = "$((Get-Service -Name Audiosrv).Status)"
`,

  device: (p) => `
$id = ${q(p.deviceId)}
$code = ${Number(p.code) | 0}
Step 'device'
$legacy = [Environment]::OSVersion.Version.Build -lt 19041
if ($legacy) {
  try {
    if ($code -ne 22 -and $code -ne 28) { Disable-PnpDevice -InstanceId $id -Confirm:$false -ErrorAction Stop }
    Enable-PnpDevice -InstanceId $id -Confirm:$false -ErrorAction Stop
    $res.action = 'cmdlet'; $res.exit = 0
  } catch { $res.action = 'cmdlet'; $res.exit = 1; $res.deviceError = "$($_.Exception.Message)" }
} else {
  if ($code -eq 22) { pnputil.exe /enable-device $id | Out-Null; $res.action = 'enable' }
  elseif ($code -eq 28) { pnputil.exe /scan-devices | Out-Null; $res.action = 'scan' }
  else { pnputil.exe /restart-device $id | Out-Null; $res.action = 'restart' }
  $res.exit = $LASTEXITCODE
}
Step 'check'
Start-Sleep -Seconds 3
$d = Get-PnpDevice -InstanceId $id -ErrorAction SilentlyContinue
$res.present = [bool]$d
$res.after = if ($d) { [int]$d.ConfigManagerErrorCode } else { $null }
`,
};

function buildScript(id, params, opts, logPath) {
  const body = BODIES[id];
  if (!body) throw new Error('réparation inconnue');
  return `$LOG = ${q(logPath)}
${PRELUDE}
try {
${opts.restore ? RESTORE : ''}
${body(params)}
} catch { $res.fatal = "$($_.Exception.Message)" }
Emit @{ t = 'result'; data = $res }
exit 0
`;
}

// Taille de ce qui peut être nettoyé (sans droits d'administrateur : la taille de
// %WINDIR%\Temp peut être sous-estimée, la suppression se fera avec les droits)
function scanCleanup(userTemp) {
  const script = `${WALK}
$o = [ordered]@{}
$o.userTemp = (Walk ${q(userTemp)} $true $false).bytes
$o.winTemp = (Walk (Join-Path $env:windir 'Temp') $true $false).bytes
$o.wuCache = (Walk (Join-Path $env:windir 'SoftwareDistribution\\Download') $false $false).bytes
$o.dumps = [double]0; foreach ($f in DumpFiles) { $o.dumps += $f.Length }
$o.recycle = RecycleSize
$o | ConvertTo-Json -Compress
`;
  return runPlain(script, 120000).then((r) => { try { return JSON.parse(r.out); } catch (_) { return null; } });
}

// Adaptateurs réglés avec une adresse IP fixe (effacée par la réinitialisation du réseau)
function scanStaticIp() {
  const script = `@(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' | Where-Object { -not $_.DHCPEnabled } | ForEach-Object { [ordered]@{ name = "$($_.Description)"; ip = "$(@($_.IPAddress)[0])" } }) | ConvertTo-Json -Compress`;
  return runPlain(script, 30000).then((r) => { try { const v = JSON.parse(r.out || '[]'); return Array.isArray(v) ? v : [v]; } catch (_) { return []; } });
}

function runPlain(script, timeout) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encode(script)],
      { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '').trim() }));
  });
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
    const script = buildScript(id, params, opts, log);
    const b64 = encode(script);
    const elevate = opts.elevate;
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
        try { ev = JSON.parse(line); } catch (_) { continue; }
        if (ev.t === 'started') { started = true; onEvent({ phase: 'running' }); }
        if (ev.t === 'step') onEvent({ phase: 'step', key: ev.key });
        if (ev.t === 'result') result = ev.data || {};
      }
    };
    const timer = setInterval(read, 400);
    let args;
    if (elevate) {
      // Fenêtre d'autorisation de Windows (UAC) : code 99 = autorisation refusée ou élévation impossible
      const outer = `try { $p = Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${b64}'; exit $p.ExitCode } catch { exit 99 }`;
      args = ['-NoProfile', '-NonInteractive', '-Command', outer];
      onEvent({ phase: 'uac' });
    } else {
      args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64];
    }
    execFile('powershell.exe', args, { windowsHide: true, timeout: TIMEOUTS[id] || 10 * 60000 }, (err) => {
      clearInterval(timer);
      read();
      const code = err && typeof err.code === 'number' ? err.code : 0;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* déjà supprimé */ }
      if (!started && code === 99) return resolve({ declined: true });
      if (!result) return resolve({ error: err && err.killed ? 'délai dépassé' : (err ? `PowerShell s\u2019est arrêté (code ${code})` : 'aucun résultat renvoyé') });
      resolve({ result });
    });
  });
}

// Taille de la commande : Windows limite une ligne de commande à 32 767 caractères
function commandLength(id, params, opts) {
  return encode(buildScript(id, params, opts, path.join(os.tmpdir(), 'nyx-repair-xxxxxx', 'log.jsonl'))).length;
}

module.exports = { IS_WIN, runScript, scanCleanup, scanStaticIp, buildScript, commandLength, BODIES };
