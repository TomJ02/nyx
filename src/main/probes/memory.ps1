# Nyx - barrettes mémoire et nombre d'emplacements (lecture seule, sans droits administrateur)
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
