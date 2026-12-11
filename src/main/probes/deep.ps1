# Nyx - sonde Windows approfondie
# Collecte en une passe : journaux d'événements, santé des disques, périphériques en erreur,
# indice de stabilité, protection antivirus, redémarrage en attente, températures ACPI.
# Sortie : un seul objet JSON (UTF-8) sur la sortie standard.
# Paramètre : -Days, nombre de jours de journaux à lire (14 par défaut).

param([int]$Days = 14)

$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$days = [Math]::Max(1, [Math]::Min($Days, 60))
$since = (Get-Date).AddDays(-$days)

$r = [ordered]@{}
$r.version = 1
$r.collectedAt = (Get-Date).ToString('o')
$r.errors = @()

function Add-Err($section, $err) { $script:r.errors += "$section : $err" }

function Clean-Msg($m) {
  if (-not $m) { return '' }
  $m = ($m -replace '\s+', ' ').Trim()
  if ($m.Length -gt 900) { $m = $m.Substring(0, 900) + '...' }
  return $m
}

# --- Droits ---------------------------------------------------------------
try {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $r.isAdmin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { $r.isAdmin = $false }

# --- Journaux d'événements ------------------------------------------------
$seen = @{}
$events = New-Object System.Collections.ArrayList
$queries = @(
  @{ f = @{ LogName = 'System'; Level = 1, 2; StartTime = $since }; max = 350 },
  @{ f = @{ LogName = 'Application'; Level = 1, 2; StartTime = $since }; max = 200 },
  @{ f = @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WHEA-Logger'; StartTime = $since }; max = 100 },
  @{ f = @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Processor-Power'; Id = 37; StartTime = $since }; max = 60 },
  @{ f = @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Resource-Exhaustion-Detector'; StartTime = $since }; max = 40 },
  @{ f = @{ LogName = 'System'; Id = 7, 11, 51, 55, 98, 129, 153; StartTime = $since }; max = 120 },
  @{ f = @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 41; StartTime = $since }; max = 40 },
  @{ f = @{ LogName = 'System'; ProviderName = 'EventLog'; Id = 6008; StartTime = $since }; max = 40 },
  @{ f = @{ LogName = 'Application'; ProviderName = 'Chkdsk', 'Wininit'; StartTime = $since }; max = 40 }
)
foreach ($q in $queries) {
  try {
    $list = Get-WinEvent -FilterHashtable $q.f -MaxEvents $q.max -ErrorAction Stop
    foreach ($e in $list) {
      $key = "$($e.LogName)#$($e.RecordId)"
      if ($seen.ContainsKey($key)) { continue }
      $seen[$key] = $true
      [void]$events.Add([ordered]@{
        time     = $e.TimeCreated.ToString('o')
        log      = $e.LogName
        provider = $e.ProviderName
        id       = $e.Id
        level    = $e.Level
        record   = $e.RecordId
        message  = (Clean-Msg $e.Message)
      })
    }
  } catch {
    if ($_.Exception.Message -notmatch 'No events were found|Aucun événement') { Add-Err 'events' $_.Exception.Message }
  }
}
$r.events = @($events)

# --- Disques physiques et compteurs de fiabilité ---------------------------
try {
  $r.physicalDisks = @(Get-PhysicalDisk -ErrorAction Stop | ForEach-Object {
    $d = $_
    $rel = $null
    try { $rel = $d | Get-StorageReliabilityCounter -ErrorAction Stop } catch {}
    [ordered]@{
      deviceId    = "$($d.DeviceId)"
      name        = "$($d.FriendlyName)"
      serial      = "$($d.SerialNumber)".Trim()
      mediaType   = "$($d.MediaType)"
      busType     = "$($d.BusType)"
      size        = $d.Size
      health      = "$($d.HealthStatus)"
      operational = (@($d.OperationalStatus) -join ', ')
      temp        = $rel.Temperature
      tempMax     = $rel.TemperatureMax
      wear        = $rel.Wear
      powerOnHours = $rel.PowerOnHours
      readErrors  = $rel.ReadErrorsUncorrected
      writeErrors = $rel.WriteErrorsUncorrected
      readErrorsCorrected = $rel.ReadErrorsCorrected
      startStop   = $rel.StartStopCycleCount
    }
  })
} catch { Add-Err 'disks' $_.Exception.Message; $r.physicalDisks = @() }

try {
  # Toutes les partitions, avec ou sans lettre (récupération, EFI…)
  $r.partitions = @(Get-Partition -ErrorAction Stop | ForEach-Object {
    $l = ''
    if ($_.DriveLetter) { $l = "$($_.DriveLetter):" }
    [ordered]@{ letter = $l; disk = "$($_.DiskNumber)"; size = [double]$_.Size; type = "$($_.Type)" }
  })
} catch { $r.partitions = @() }

# Deuxième source pour relier une lettre à son disque physique : les associations WMI
# (fonctionne aussi avec certains contrôleurs ou disques dynamiques que Get-Partition voit mal)
try {
  $r.diskLetters = @(Get-CimInstance Win32_DiskDrive -ErrorAction Stop | ForEach-Object {
    $d = $_
    $parts = @(Get-CimAssociatedInstance -InputObject $d -ResultClassName Win32_DiskPartition -ErrorAction SilentlyContinue)
    $letters = @($parts | ForEach-Object { Get-CimAssociatedInstance -InputObject $_ -ResultClassName Win32_LogicalDisk -ErrorAction SilentlyContinue } | ForEach-Object { "$($_.DeviceID)" })
    [ordered]@{ disk = "$($d.Index)"; letters = $letters }
  })
} catch { $r.diskLetters = @() }

# Type et nom de chaque lettre : disque local, amovible, réseau, lecteur optique
try {
  $r.logicalDisks = @(Get-CimInstance Win32_LogicalDisk -ErrorAction Stop | ForEach-Object {
    [ordered]@{ letter = "$($_.DeviceID)"; type = [int]$_.DriveType; label = "$($_.VolumeName)"; size = [double]$_.Size; provider = "$($_.ProviderName)" }
  })
} catch { $r.logicalDisks = @() }

# Prédiction de panne SMART (droits administrateur requis)
try {
  $r.smartPredict = @(Get-CimInstance -Namespace root/wmi -ClassName MSStorageDriver_FailurePredictStatus -ErrorAction Stop | ForEach-Object {
    [ordered]@{ instance = $_.InstanceName; predictFailure = [bool]$_.PredictFailure; reason = $_.Reason }
  })
} catch { $r.smartPredict = @() }

# --- Périphériques en erreur (Gestionnaire de périphériques) ---------------
try {
  $r.pnpProblems = @(Get-CimInstance Win32_PnPEntity -ErrorAction Stop |
    Where-Object { $_.ConfigManagerErrorCode -and $_.ConfigManagerErrorCode -ne 0 -and $_.ConfigManagerErrorCode -ne 45 } |
    ForEach-Object {
      [ordered]@{ name = "$($_.Name)"; cls = "$($_.PNPClass)"; code = [int]$_.ConfigManagerErrorCode; deviceId = "$($_.DeviceID)"; status = "$($_.Status)" }
    })
} catch { Add-Err 'pnp' $_.Exception.Message; $r.pnpProblems = @() }

# --- Cartes graphiques (pilote) -------------------------------------------
try {
  $r.videoControllers = @(Get-CimInstance Win32_VideoController -ErrorAction Stop | ForEach-Object {
    $dd = $null
    if ($_.DriverDate) { $dd = ([datetime]$_.DriverDate).ToString('o') }
    [ordered]@{ name = "$($_.Name)"; driverVersion = "$($_.DriverVersion)"; driverDate = $dd; status = "$($_.Status)"; code = [int]$_.ConfigManagerErrorCode; pnp = "$($_.PNPDeviceID)" }
  })
} catch { $r.videoControllers = @() }

# --- Indice de stabilité (Moniteur de fiabilité) --------------------------
try {
  $s = Get-CimInstance Win32_ReliabilityStabilityMetrics -ErrorAction Stop | Sort-Object TimeGenerated -Descending | Select-Object -First 1
  if ($s) { $r.stability = [ordered]@{ index = [math]::Round([double]$s.SystemStabilityIndex, 1); time = ([datetime]$s.TimeGenerated).ToString('o') } }
} catch { $r.stability = $null }

# --- Protection antivirus --------------------------------------------------
try {
  $mp = Get-MpComputerStatus -ErrorAction Stop
  $r.defender = [ordered]@{
    realtime = [bool]$mp.RealTimeProtectionEnabled
    enabled = [bool]$mp.AntivirusEnabled
    signatureAgeDays = [int]$mp.AntivirusSignatureAge
    quickScanAgeDays = [int]$mp.QuickScanAge
  }
} catch { $r.defender = $null }
try {
  $r.antivirus = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop | ForEach-Object {
    $hex = '{0:X6}' -f [int]$_.productState
    [ordered]@{ name = "$($_.displayName)"; enabled = ($hex.Substring(2, 2) -in @('10', '11')); upToDate = ($hex.Substring(4, 2) -eq '00') }
  })
} catch { $r.antivirus = @() }

# --- Redémarrage en attente -----------------------------------------------
$r.pendingReboot = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or
                   (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')

# --- Températures ACPI (droits administrateur requis) ---------------------
try {
  $r.acpiTemps = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | ForEach-Object {
    [ordered]@{ zone = "$($_.InstanceName)"; celsius = [math]::Round(($_.CurrentTemperature / 10) - 273.15, 1) }
  })
} catch { $r.acpiTemps = @() }

# --- Mode d'alimentation (économie d'énergie = processeur bridé) ----------
try {
  $line = (powercfg /getactivescheme) -join ' '
  $guid = ''; $label = ''
  if ($line -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { $guid = $Matches[1].ToLower() }
  if ($line -match '\((.+)\)\s*$') { $label = $Matches[1] }
  $ov = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes' -ErrorAction SilentlyContinue
  $r.power = [ordered]@{ guid = $guid; label = $label; overlayAc = "$($ov.ActiveOverlayAcPowerScheme)".ToLower(); overlayDc = "$($ov.ActiveOverlayDcPowerScheme)".ToLower() }
} catch { $r.power = $null }

# --- Minidumps d'écran bleu ------------------------------------------------
try {
  $r.minidumps = @(Get-ChildItem -Path "$env:SystemRoot\Minidump" -Filter *.dmp -ErrorAction Stop |
    Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object {
      [ordered]@{ name = $_.Name; time = $_.LastWriteTime.ToString('o'); size = $_.Length }
    })
} catch { $r.minidumps = @() }

$r | ConvertTo-Json -Depth 6 -Compress
