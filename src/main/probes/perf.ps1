# Nyx - échantillonneur de performances (une ligne JSON par seconde)
# Utilise les classes WMI de compteurs de performances : leurs noms ne dépendent pas
# de la langue de Windows, contrairement à Get-Counter.

$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Session locale en DCOM : ne dépend pas du service WinRM, souvent désactivé sur un PC personnel
$cs = $null
try { $cs = New-CimSession -SessionOption (New-CimSessionOption -Protocol Dcom) -ErrorAction Stop } catch { $cs = $null }
$n = 0
$names = @{}

function Q($class, $props, $filter) {
  $p = @{ ClassName = $class; Property = $props }
  if ($filter) { $p.Filter = $filter }
  if ($script:cs) { $p.CimSession = $script:cs }
  return @(Get-CimInstance @p)
}

while ($true) {
  $t0 = [DateTime]::UtcNow
  $o = [ordered]@{ t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

  # Processeur : charge par cœur logique et fréquence effective (% de la fréquence de base)
  $o.cpu = @(Q 'Win32_PerfFormattedData_PerfOS_Processor' @('Name', 'PercentProcessorTime') | ForEach-Object { [pscustomobject]@{ n = "$($_.Name)"; v = [double]$_.PercentProcessorTime } })
  $pi = Q 'Win32_PerfFormattedData_Counters_ProcessorInformation' @('Name', 'PercentProcessorPerformance', 'ProcessorFrequency') "Name='_Total'" | Select-Object -First 1
  if ($pi) { $o.perf = [double]$pi.PercentProcessorPerformance; $o.base = [double]$pi.ProcessorFrequency }

  # Mémoire : disponible, pages lues depuis le disque (signe de manque de RAM)
  $m = Q 'Win32_PerfFormattedData_PerfOS_Memory' @('AvailableMBytes', 'PagesInputPersec', 'PercentCommittedBytesInUse') | Select-Object -First 1
  if ($m) { $o.mem = [pscustomobject]@{ avail = [double]$m.AvailableMBytes; faults = [double]$m.PagesInputPersec; commit = [double]$m.PercentCommittedBytesInUse } }

  # Disques physiques : le nom contient le numéro et les lettres (« 1 D: F: »)
  $o.disk = @(Q 'Win32_PerfFormattedData_PerfDisk_PhysicalDisk' @('Name', 'PercentIdleTime', 'AvgDisksecPerTransfer', 'DiskBytesPersec') |
    Where-Object { $_.Name -ne '_Total' } |
    ForEach-Object { [pscustomobject]@{ n = "$($_.Name)"; idle = [double]$_.PercentIdleTime; lat = [double]$_.AvgDisksecPerTransfer; bytes = [double]$_.DiskBytesPersec } })

  # Carte(s) graphique(s) : utilisation par moteur et par processus, toutes marques
  $o.gpu = @(Q 'Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine' @('Name', 'UtilizationPercentage') |
    Where-Object { $_.UtilizationPercentage -gt 0 } |
    ForEach-Object { [pscustomobject]@{ n = "$($_.Name)"; v = [double]$_.UtilizationPercentage } })
  $o.gmem = @(Q 'Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory' @('Name', 'DedicatedUsage', 'SharedUsage') |
    ForEach-Object { [pscustomobject]@{ n = "$($_.Name)"; d = [double]$_.DedicatedUsage; s = [double]$_.SharedUsage } })

  # Noms des processus qui utilisent la carte graphique
  $pids = @($o.gpu | ForEach-Object { if ($_.n -match '^pid_(\d+)_') { [int]$Matches[1] } } | Sort-Object -Unique)
  $missing = @($pids | Where-Object { -not $names.ContainsKey($_) })
  if ($missing.Count -gt 0) {
    Get-Process -Id $missing -ErrorAction SilentlyContinue | ForEach-Object { $names[$_.Id] = "$($_.ProcessName).exe" }
  }
  $o.names = [ordered]@{}
  foreach ($p in $pids) { if ($names.ContainsKey($p)) { $o.names["$p"] = $names[$p] } }

  # Processus les plus gourmands en processeur, toutes les 5 secondes (requête plus lourde)
  if ($n % 5 -eq 0) {
    $o.procs = @(Q 'Win32_PerfFormattedData_PerfProc_Process' @('Name', 'IDProcess', 'PercentProcessorTime', 'WorkingSetPrivate') |
      Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' } |
      Sort-Object PercentProcessorTime -Descending | Select-Object -First 8 |
      ForEach-Object { [pscustomobject]@{ n = "$($_.Name)"; id = [int]$_.IDProcess; v = [double]$_.PercentProcessorTime; mem = [double]$_.WorkingSetPrivate } })
  }

  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
  $n++
  $elapsed = ([DateTime]::UtcNow - $t0).TotalMilliseconds
  if ($elapsed -lt 1000) { Start-Sleep -Milliseconds ([int](1000 - $elapsed)) }
}
