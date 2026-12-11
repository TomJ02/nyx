# Nyx - réparations en un clic
#
# Chaque réparation est une fonction ci-dessous, choisie par -Action. Nyx lance ce fichier tel quel
# (powershell.exe -File), avec les droits d'administrateur quand la réparation en a besoin : Windows
# affiche alors sa fenêtre d'autorisation. La progression est écrite ligne par ligne, en JSON, dans
# le journal -Log que Nyx lit au fur et à mesure. Les résultats reposent sur des codes indépendants
# de la langue de Windows (codes de sortie, énumérations PowerShell, CBS.log en anglais).
#
# Les paramètres sont revérifiés ici, même si Nyx les a déjà contrôlés.

param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$Log,
  [string]$Letter,
  [string]$DeviceId,
  [int]$Code = 0,
  [string]$Items,
  [string]$UserTemp,
  [switch]$Restore
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { $Host.UI.RawUI.WindowTitle = 'Nyx : réparation en cours, ne fermez pas cette fenêtre' } catch {}

$ACTIONS = 'system-files', 'windows-update', 'power-balanced', 'explorer', 'disk-check', 'disk-fix', 'cleanup',
  'cleanup-user', 'network-light', 'network-reset', 'audio', 'device', 'scan-cleanup', 'static-ip'
if ($ACTIONS -notcontains $Action) { Write-Error "Action inconnue : $Action"; exit 2 }

# Journal de progression : uniquement dans un dossier nyx-repair-* créé par Nyx
$enc = New-Object System.Text.UTF8Encoding $false
if ($Log -and $Log -notmatch '\\nyx-repair-[^\\]+\\log\.jsonl$') { Write-Error 'Journal invalide'; exit 2 }
function Emit($o) { if ($Log) { [IO.File]::AppendAllText($Log, (($o | ConvertTo-Json -Compress -Depth 6) + [char]10), $enc) } }
function Step($k) { Emit @{ t = 'step'; key = $k } }

$res = [ordered]@{}

# ---------------------------------------------------------------------------
# Outils communs
# ---------------------------------------------------------------------------

# Parcours d'un dossier sans jamais suivre les liens symboliques ni les jonctions
# (sinon un lien placé dans TEMP pourrait faire supprimer des fichiers ailleurs).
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
    try { $entries = $d.GetFileSystemInfos() } catch { continue }
    foreach ($i in $entries) {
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
    $p = Join-Path $dr.RootDirectory.FullName ('$Recycle.Bin\' + $sid)
    $t += (Walk $p $false $false).bytes
  }
  return $t
}

function DumpFiles() {
  $l = @()
  $m = Join-Path $env:windir 'MEMORY.DMP'
  if (Test-Path -LiteralPath $m) { $l += Get-Item -LiteralPath $m -Force }
  $k = Join-Path $env:windir 'LiveKernelReports'
  if (Test-Path -LiteralPath $k) { $l += Get-ChildItem -LiteralPath $k -Recurse -Force -File -Filter *.dmp -ErrorAction SilentlyContinue }
  return $l
}

# Dossier temporaire de l'utilisateur : passé par Nyx, car avec un compte standard l'élévation
# se fait sous un autre compte. Seul un dossier ...\AppData\Local\Temp est accepté.
function UserTempPath() {
  if ($UserTemp -and $UserTemp -match '^[A-Za-z]:\\Users\\[^\\]+\\AppData\\Local\\Temp$' -and [IO.Directory]::Exists($UserTemp)) { return $UserTemp }
  if ($UserTemp -and $UserTemp -eq $env:TEMP) { return $UserTemp }
  return $null
}

function DriveLetter() {
  if ($Letter -notmatch '^[A-Za-z]:?$') { throw 'Lecteur invalide' }
  return $Letter.Substring(0, 1).ToUpper()
}

function HasErrors([object]$r) { return -not ("$r" -eq 'NoErrorsFound' -or "$r" -eq '0') }

function RestorePoint() {
  Step 'restore'
  try {
    $n0 = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
    Checkpoint-Computer -Description 'Nyx' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop -WarningAction SilentlyContinue -WarningVariable rw
    $n1 = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue).Count
    if ($n1 -gt $n0) { $res.restore = 'created' } elseif ($rw) { $res.restore = 'recent' } else { $res.restore = 'created' }
  } catch { $res.restore = 'failed'; $res.restoreMsg = "$($_.Exception.Message)" }
}

# ---------------------------------------------------------------------------
# Réparations
# ---------------------------------------------------------------------------

# DISM puis SFC ; bilan de SFC lu dans CBS.log (toujours en anglais)
function Repair-SystemFiles {
  Step 'dism'
  try {
    $img = Repair-WindowsImage -Online -RestoreHealth -NoRestart -ErrorAction Stop
    $res.dism = "$($img.ImageHealthState)"; $res.dismRestart = [bool]$img.RestartNeeded
  } catch { $res.dism = 'error'; $res.dismError = "$($_.Exception.Message)" }
  Step 'sfc'
  $cbs = Join-Path $env:windir 'Logs\CBS\CBS.log'
  $pos = [long]0
  try { $pos = (Get-Item -LiteralPath $cbs -ErrorAction Stop).Length } catch {}
  $p = Start-Process -FilePath (Join-Path $env:windir 'System32\sfc.exe') -ArgumentList '/scannow' -WindowStyle Hidden -Wait -PassThru
  $res.sfcExit = $p.ExitCode
  $rep = New-Object System.Collections.Generic.HashSet[string]
  $bad = New-Object System.Collections.Generic.HashSet[string]
  $sr = 0; $ver = $false
  try {
    $fs = [IO.File]::Open($cbs, 'Open', 'Read', 'ReadWrite')
    if ($fs.Length -lt $pos) { $pos = 0 }
    [void]$fs.Seek($pos, 'Begin')
    $rd = New-Object IO.StreamReader($fs)
    while ($null -ne ($l = $rd.ReadLine())) {
      if ($l -notmatch '\[SR\]') { continue }
      $sr++
      if ($l -match 'Cannot repair member file(.*)') { [void]$bad.Add($Matches[1].Trim()) }
      elseif ($l -match 'Repairing corrupted file(.*)') { [void]$rep.Add($Matches[1].Trim()) }
      elseif ($l -match 'Verify complete') { $ver = $true }
    }
    $rd.Close()
  } catch { $res.cbsError = "$($_.Exception.Message)" }
  $res.sfc = [ordered]@{ lines = $sr; repaired = $rep.Count; unrepaired = $bad.Count; verified = $ver }
}

# Services arrêtés, dossiers de travail renommés en .nyx-old, services relancés
function Repair-WindowsUpdate {
  $names = 'wuauserv', 'bits', 'cryptsvc', 'msiserver'
  Step 'stop'
  foreach ($s in $names) { Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }
  for ($i = 0; $i -lt 30; $i++) {
    if (-not (Get-Service -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.Status -ne 'Stopped' })) { break }
    Start-Sleep -Seconds 1
  }
  Step 'rename'
  $res.renamedSD = $false; $res.renamedCat = $false
  $pairs = @(@((Join-Path $env:windir 'SoftwareDistribution'), 'renamedSD'), @((Join-Path $env:windir 'System32\catroot2'), 'renamedCat'))
  foreach ($pair in $pairs) {
    $src = $pair[0]; $old = "$src.nyx-old"
    if (-not (Test-Path -LiteralPath $src)) { $res[$pair[1]] = $true; continue }
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
    try { Rename-Item -LiteralPath $src -NewName (Split-Path $old -Leaf) -ErrorAction Stop; $res[$pair[1]] = $true }
    catch { $res.renameError = "$($_.Exception.Message)" }
  }
  Step 'start'
  foreach ($s in 'cryptsvc', 'bits', 'wuauserv') { Start-Service -Name $s -ErrorAction SilentlyContinue }
  $res.services = [ordered]@{}
  foreach ($s in 'wuauserv', 'bits', 'cryptsvc') { $res.services[$s] = "$((Get-Service -Name $s -ErrorAction SilentlyContinue).Status)" }
}

# Mode d'alimentation Équilibré (SCHEME_BALANCED)
function Set-Balanced {
  Step 'power'
  powercfg.exe /setactive 381b4222-f694-41f0-9685-ff5bb260df2e | Out-Null
  $res.exit = $LASTEXITCODE
  $res.active = "$(powercfg.exe /getactivescheme)"
}

# Barre des tâches et menu Démarrer : Windows relance l'Explorateur de lui-même
function Restart-Explorer {
  Step 'explorer'
  Stop-Process -Name explorer -Force -ErrorAction SilentlyContinue
  $ok = $false
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 700
    if (Get-Process -Name explorer -ErrorAction SilentlyContinue) { $ok = $true; break }
  }
  if (-not $ok) { Start-Process explorer.exe; Start-Sleep -Seconds 2; $ok = [bool](Get-Process -Name explorer -ErrorAction SilentlyContinue) }
  $res.running = $ok
}

# Analyse en ligne, sans rien modifier
function Test-Drive {
  $L = DriveLetter
  $res.letter = "$L" + ':'
  $res.system = ($env:SystemDrive.TrimEnd(':') -eq $L)
  $v = Get-Volume -DriveLetter $L -ErrorAction Stop
  $res.fs = "$($v.FileSystem)"
  Step 'scan'
  if ($res.fs -eq 'NTFS') {
    $r = Repair-Volume -DriveLetter $L -Scan -ErrorAction Stop
    $res.method = 'scan'; $res.scan = "$r"; $res.errors = HasErrors $r
  } elseif ($res.fs -match '^(FAT|FAT32|exFAT)$') {
    $p = Start-Process -FilePath chkdsk.exe -ArgumentList ($L + ':') -WindowStyle Hidden -Wait -PassThru
    $res.method = 'chkdsk'; $res.exit = $p.ExitCode
    if ($p.ExitCode -eq 0) { $res.errors = $false } elseif ($p.ExitCode -eq 3) { $res.errors = $true } else { $res.errors = $null }
  } else { $res.method = 'none'; $res.errors = $null }
}

# Lecteur système : réparation au prochain démarrage ; autres lecteurs : réparation immédiate
function Repair-Drive {
  $L = DriveLetter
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
    $res.scan = "$r2"; $res.errorsLeft = HasErrors $r2
  } else {
    Step 'fix'
    $p = Start-Process -FilePath chkdsk.exe -ArgumentList ($L + ':'), '/f', '/x' -WindowStyle Hidden -Wait -PassThru
    $res.method = 'chkdsk'; $res.exit = $p.ExitCode; $res.errorsLeft = -not ($p.ExitCode -eq 0 -or $p.ExitCode -eq 1)
  }
}

# Fichiers temporaires de plus de 24 h, fichiers des mises à jour installées, gros vidages mémoire
function Clear-SystemFiles {
  $want = @("$Items" -split ',' | Where-Object { $_ -in 'userTemp', 'winTemp', 'wuCache', 'dumps' })
  $res.items = [ordered]@{}
  if ($want -contains 'userTemp') {
    Step 'userTemp'
    $ut = UserTempPath
    if ($ut) { $res.items.userTemp = Walk $ut $true $true } else { $res.items.userTemp = @{ bytes = 0; files = 0; failed = 0; skipped = $true } }
  }
  if ($want -contains 'winTemp') { Step 'winTemp'; $res.items.winTemp = Walk (Join-Path $env:windir 'Temp') $true $true }
  if ($want -contains 'wuCache') {
    Step 'wuCache'
    $was = @{}
    foreach ($s in 'wuauserv', 'bits') { $was[$s] = "$((Get-Service -Name $s -ErrorAction SilentlyContinue).Status)"; Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }
    $res.items.wuCache = Walk (Join-Path $env:windir 'SoftwareDistribution\Download') $false $true
    foreach ($s in 'bits', 'wuauserv') { if ($was[$s] -eq 'Running') { Start-Service -Name $s -ErrorAction SilentlyContinue } }
  }
  if ($want -contains 'dumps') {
    Step 'dumps'
    $o = @{ bytes = [double]0; files = 0; failed = 0 }
    foreach ($f in DumpFiles) { try { $l = $f.Length; $f.Delete(); $o.bytes += $l; $o.files++ } catch { $o.failed++ } }
    $res.items.dumps = $o
  }
}

# Corbeille : toujours dans la session de l'utilisateur, sans droits d'administrateur
function Clear-UserRecycleBin {
  Step 'recycle'
  $b = RecycleSize
  try { Clear-RecycleBin -Force -ErrorAction Stop; $res.recycle = @{ bytes = $b; files = 0; failed = 0 } }
  catch {
    if ($b -gt 0) { $res.recycle = @{ bytes = 0; files = 0; failed = 1 }; $res.recycleError = "$($_.Exception.Message)" }
    else { $res.recycle = @{ bytes = 0; files = 0; failed = 0 } }
  }
}

function Reset-Connection {
  Step 'flush'; ipconfig.exe /flushdns | Out-Null; $res.flush = $LASTEXITCODE
  Step 'release'; ipconfig.exe /release | Out-Null; $res.release = $LASTEXITCODE
  Step 'renew'; ipconfig.exe /renew | Out-Null; $res.renew = $LASTEXITCODE
  Step 'check'
  Start-Sleep -Seconds 2
  $res.gateway = [bool](Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' })
}

function Reset-Network {
  Step 'winsock'; netsh.exe winsock reset | Out-Null; $res.winsock = $LASTEXITCODE
  Step 'ip'
  netsh.exe int ip reset | Out-Null; $res.ip = $LASTEXITCODE
  netsh.exe int ipv6 reset | Out-Null; $res.ipv6 = $LASTEXITCODE
  ipconfig.exe /flushdns | Out-Null
}

function Restart-Audio {
  Step 'audio'
  try { Restart-Service -Name AudioEndpointBuilder -Force -ErrorAction Stop } catch { $res.audioError = "$($_.Exception.Message)" }
  Start-Service -Name Audiosrv -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  $res.endpoint = "$((Get-Service -Name AudioEndpointBuilder -ErrorAction SilentlyContinue).Status)"
  $res.audiosrv = "$((Get-Service -Name Audiosrv -ErrorAction SilentlyContinue).Status)"
}

# Redémarre, réactive (code 22) ou fait rechercher le pilote (code 28) d'un périphérique
function Repair-Device {
  $dev = Get-PnpDevice -InstanceId $DeviceId -ErrorAction SilentlyContinue
  if (-not $dev) { $res.present = $false; return }
  if ("$($dev.Class)" -match '^(DiskDrive|SCSIAdapter|HDC|System|Processor|Computer|Volume|StorageVolume|Firmware)$') { throw 'Périphérique système : non redémarré à chaud' }
  Step 'device'
  if ([Environment]::OSVersion.Version.Build -lt 19041) {
    # Windows 10 antérieur à 2004 : pnputil ne connaît pas ces commandes
    try {
      if ($Code -ne 22 -and $Code -ne 28) { Disable-PnpDevice -InstanceId $DeviceId -Confirm:$false -ErrorAction Stop }
      Enable-PnpDevice -InstanceId $DeviceId -Confirm:$false -ErrorAction Stop
      $res.action = 'cmdlet'; $res.exit = 0
    } catch { $res.action = 'cmdlet'; $res.exit = 1; $res.deviceError = "$($_.Exception.Message)" }
  } else {
    if ($Code -eq 22) { pnputil.exe /enable-device $DeviceId | Out-Null; $res.action = 'enable' }
    elseif ($Code -eq 28) { pnputil.exe /scan-devices | Out-Null; $res.action = 'scan' }
    else { pnputil.exe /restart-device $DeviceId | Out-Null; $res.action = 'restart' }
    $res.exit = $LASTEXITCODE
  }
  Step 'check'
  Start-Sleep -Seconds 3
  $d = Get-PnpDevice -InstanceId $DeviceId -ErrorAction SilentlyContinue
  $res.present = [bool]$d
  $res.after = if ($d) { [int]$d.ConfigManagerErrorCode } else { $null }
}

# ---------------------------------------------------------------------------
# Lectures sans modification (résultat JSON sur la sortie standard)
# ---------------------------------------------------------------------------
if ($Action -eq 'scan-cleanup') {
  $o = [ordered]@{}
  $ut = UserTempPath
  $o.userTemp = if ($ut) { (Walk $ut $true $false).bytes } else { 0 }
  $o.winTemp = (Walk (Join-Path $env:windir 'Temp') $true $false).bytes
  $o.wuCache = (Walk (Join-Path $env:windir 'SoftwareDistribution\Download') $false $false).bytes
  $o.dumps = [double]0
  foreach ($f in DumpFiles) { $o.dumps += $f.Length }
  $o.recycle = RecycleSize
  [Console]::Out.Write(($o | ConvertTo-Json -Compress))
  exit 0
}
if ($Action -eq 'static-ip') {
  $l = @(Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' | Where-Object { -not $_.DHCPEnabled } |
    ForEach-Object { [ordered]@{ name = "$($_.Description)"; ip = "$(@($_.IPAddress)[0])" } })
  [Console]::Out.Write((ConvertTo-Json -InputObject $l -Compress))
  exit 0
}

# ---------------------------------------------------------------------------
# Exécution d'une réparation
# ---------------------------------------------------------------------------
if (-not $Log) { Write-Error 'Journal manquant'; exit 2 }
Emit @{ t = 'started'; admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
try {
  if ($Restore) { RestorePoint }
  switch ($Action) {
    'system-files' { Repair-SystemFiles }
    'windows-update' { Repair-WindowsUpdate }
    'power-balanced' { Set-Balanced }
    'explorer' { Restart-Explorer }
    'disk-check' { Test-Drive }
    'disk-fix' { Repair-Drive }
    'cleanup' { Clear-SystemFiles }
    'cleanup-user' { Clear-UserRecycleBin }
    'network-light' { Reset-Connection }
    'network-reset' { Reset-Network }
    'audio' { Restart-Audio }
    'device' { Repair-Device }
  }
} catch { $res.fatal = "$($_.Exception.Message)" }
Emit @{ t = 'result'; data = $res }
exit 0
