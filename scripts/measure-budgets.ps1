<#
.SYNOPSIS
Measures MDX cold-start memory and idle CPU on the reference machine.

.DESCRIPTION
Starts the given MDX executable, waits for it to settle, then sums the private
working set across the whole process tree: the app process and every child,
including the msedgewebview2.exe processes that host the WebView2 renderer.

Those children do not share the app's image name, so a per-image measurement or
a collapsed Task Manager row reports only the launcher and understates the real
footprint by two orders of magnitude. Walking the tree by parent process id is
what makes two runs comparable.

Repeats the run, reports the median, and appends one row per invocation to a CSV.

.PARAMETER ExePath
The MDX executable to measure.

.PARAMETER Runs
How many cold starts to time. The spec calls for 5 after a reboot.

.PARAMETER SettleSeconds
Seconds to wait after the window appears before sampling, so lazy chunks and
the renderer have finished loading.

.PARAMETER CsvPath
Where to append results.

.PARAMETER Label
A name for this build, recorded in the CSV, e.g. a version or commit.

.EXAMPLE
.\scripts\measure-budgets.ps1 -ExePath 'C:\Program Files\MDX\MDX.exe' -Label '0.8.1'

.EXAMPLE
.\scripts\measure-budgets.ps1 -ExePath .\MDX.exe -Label 'feat-workspaces' -Runs 5
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string] $ExePath,

    [string] $Label = '',

    [ValidateRange(1, 50)]
    [int] $Runs = 5,

    [ValidateRange(1, 300)]
    [int] $SettleSeconds = 20,

    [string] $CsvPath = '',

    [ValidateRange(1, 600)]
    [int] $WindowTimeoutSeconds = 120
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-DescendantProcessIds {
    param([int] $RootProcessId)

    $parentByProcessId = @{}
    foreach ($process in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId) {
        $parentByProcessId[[int] $process.ProcessId] = [int] $process.ParentProcessId
    }

    $childrenByParent = @{}
    foreach ($processId in $parentByProcessId.Keys) {
        $parentProcessId = $parentByProcessId[$processId]
        if (-not $childrenByParent.ContainsKey($parentProcessId)) {
            $childrenByParent[$parentProcessId] = [System.Collections.Generic.List[int]]::new()
        }
        $childrenByParent[$parentProcessId].Add($processId)
    }

    $collected = [System.Collections.Generic.List[int]]::new()
    $pending = [System.Collections.Generic.Queue[int]]::new()
    $pending.Enqueue($RootProcessId)

    while ($pending.Count -gt 0) {
        $current = $pending.Dequeue()
        if ($collected.Contains($current)) { continue }
        $collected.Add($current)
        if ($childrenByParent.ContainsKey($current)) {
            foreach ($child in $childrenByParent[$current]) { $pending.Enqueue($child) }
        }
    }

    # Callers wrap this in @(), which gives an array with .Count even for a
    # single-process tree, so the ids are returned plainly.
    return $collected.ToArray()
}

function Get-TreeMemorySample {
    param([int] $RootProcessId)

    $processIds = @(Get-DescendantProcessIds -RootProcessId $RootProcessId)
    $privateWorkingSetByProcessId = @{}
    foreach ($counter in Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate) {
        $privateWorkingSetByProcessId[[int] $counter.IDProcess] = [int64] $counter.WorkingSetPrivate
    }

    $breakdown = [System.Collections.Generic.List[object]]::new()
    $totalPrivateWorkingSet = [int64] 0

    foreach ($processId in $processIds) {
        $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction SilentlyContinue
        if ($null -eq $process) { continue }

        $privateWorkingSet = [int64] 0
        if ($privateWorkingSetByProcessId.ContainsKey($processId)) {
            $privateWorkingSet = $privateWorkingSetByProcessId[$processId]
        }
        $totalPrivateWorkingSet += $privateWorkingSet

        $breakdown.Add([pscustomobject]@{
            ProcessId               = $processId
            Name                    = $process.Name
            PrivateWorkingSetBytes  = $privateWorkingSet
        })
    }

    return [pscustomobject]@{
        ProcessCount           = $breakdown.Count
        TotalPrivateWorkingSet = $totalPrivateWorkingSet
        Breakdown              = $breakdown
    }
}

function Get-TreeCpuSeconds {
    param([int] $RootProcessId)

    $total = [double] 0
    foreach ($processId in Get-DescendantProcessIds -RootProcessId $RootProcessId) {
        $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($null -ne $process) {
            try { $total += $process.CPU } catch { }
        }
    }
    return $total
}

function Wait-ForWebviewProcesses {
    param(
        [System.Diagnostics.Process] $Process,
        [int] $TimeoutSeconds
    )

    # The webview children are what the measurement is about, so their arrival, not
    # the window handle, is the signal to sample on.
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ($Process.HasExited) { return 'Exited' }
        if (@(Get-DescendantProcessIds -RootProcessId $Process.Id).Count -gt 1) { return 'Ready' }
        Start-Sleep -Milliseconds 250
    }
    return 'TimedOut'
}

function Stop-ProcessTree {
    param([int] $RootProcessId)

    $processIds = @(Get-DescendantProcessIds -RootProcessId $RootProcessId)
    [array]::Reverse($processIds)
    foreach ($processId in $processIds) {
        try { Stop-Process -Id $processId -Force -ErrorAction Stop } catch { }
    }
}

$resolvedExePath = (Resolve-Path -LiteralPath $ExePath).Path
if (-not (Test-Path -LiteralPath $resolvedExePath -PathType Leaf)) {
    throw "No executable at $resolvedExePath"
}

if ([string]::IsNullOrWhiteSpace($Label)) {
    $Label = [System.IO.Path]::GetFileNameWithoutExtension($resolvedExePath)
}

if ([string]::IsNullOrWhiteSpace($CsvPath)) {
    $CsvPath = Join-Path (Split-Path -Parent $PSScriptRoot) 'perf-budgets.csv'
}

$computerSystem = Get-CimInstance Win32_ComputerSystem
$operatingSystem = Get-CimInstance Win32_OperatingSystem
$processor = Get-CimInstance Win32_Processor | Select-Object -First 1

$machineName = $env:COMPUTERNAME
$cpuName = ($processor.Name).Trim()
$totalRamGb = [math]::Round($computerSystem.TotalPhysicalMemory / 1GB, 1)
$windowsBuild = "$($operatingSystem.Version) ($($operatingSystem.BuildNumber))"
$lastBootTime = $operatingSystem.LastBootUpTime
$hoursSinceBoot = [math]::Round(((Get-Date) - $lastBootTime).TotalHours, 1)

Write-Host ''
Write-Host "Reference machine : $machineName"
Write-Host "CPU               : $cpuName"
Write-Host "RAM               : $totalRamGb GB"
Write-Host "Windows           : $windowsBuild"
Write-Host "Hours since boot  : $hoursSinceBoot"
Write-Host "Executable        : $resolvedExePath"
Write-Host "Label             : $Label"
Write-Host ''

if ($hoursSinceBoot -gt 1) {
    Write-Warning "The spec asks for cold starts after a reboot; this machine booted $hoursSinceBoot hours ago."
}

$measurements = [System.Collections.Generic.List[object]]::new()

for ($run = 1; $run -le $Runs; $run++) {
    Write-Host "Run $run of $Runs ..." -NoNewline

    $exeName = [System.IO.Path]::GetFileNameWithoutExtension($resolvedExePath)
    $alreadyRunning = @(Get-Process -Name $exeName -ErrorAction SilentlyContinue)
    if ($alreadyRunning.Count -gt 0) {
        Write-Host ''
        Write-Warning "Run ${run}: $exeName is already running. Close it first; single instance would hand this launch to it."
        break
    }

    $startedAt = Get-Date
    $process = Start-Process -FilePath $resolvedExePath -PassThru
    $rootProcessId = $process.Id

    try {
        $waitResult = Wait-ForWebviewProcesses -Process $process -TimeoutSeconds $WindowTimeoutSeconds
        if ($waitResult -ne 'Ready') {
            Write-Host ''
            if ($waitResult -eq 'Exited') {
                Write-Warning "Run ${run}: the app exited before any webview process appeared. Skipped."
            } else {
                Write-Warning "Run ${run}: the app is still running after $WindowTimeoutSeconds s but never started a webview process. Skipped."
            }
            continue
        }
        $timeToWindowSeconds = [math]::Round(((Get-Date) - $startedAt).TotalSeconds, 2)

        Start-Sleep -Seconds $SettleSeconds

        $cpuBefore = Get-TreeCpuSeconds -RootProcessId $rootProcessId
        Start-Sleep -Seconds 10
        $cpuAfter = Get-TreeCpuSeconds -RootProcessId $rootProcessId
        $logicalProcessors = [int] $computerSystem.NumberOfLogicalProcessors
        $idleCpuPercent = [math]::Round((($cpuAfter - $cpuBefore) / 10 / $logicalProcessors) * 100, 2)

        $sample = Get-TreeMemorySample -RootProcessId $rootProcessId
        $totalMb = [math]::Round($sample.TotalPrivateWorkingSet / 1MB, 1)

        Write-Host " $totalMb MB across $($sample.ProcessCount) processes, window in $timeToWindowSeconds s, idle CPU $idleCpuPercent%"

        foreach ($entry in ($sample.Breakdown | Sort-Object -Property PrivateWorkingSetBytes -Descending)) {
            $entryMb = [math]::Round($entry.PrivateWorkingSetBytes / 1MB, 1)
            Write-Verbose ("    {0,-28} pid {1,-8} {2,8} MB" -f $entry.Name, $entry.ProcessId, $entryMb)
        }

        $measurements.Add([pscustomobject]@{
            Run                        = $run
            ProcessCount               = $sample.ProcessCount
            PrivateWorkingSetMb        = $totalMb
            TimeToWindowSeconds        = $timeToWindowSeconds
            IdleCpuPercent             = $idleCpuPercent
        })
    }
    finally {
        Stop-ProcessTree -RootProcessId $rootProcessId
        Start-Sleep -Seconds 3
    }
}

if ($measurements.Count -eq 0) {
    throw 'No run produced a measurement.'
}

function Get-Median {
    param([double[]] $Values)

    $sorted = $Values | Sort-Object
    $count = $sorted.Count
    if ($count % 2 -eq 1) { return $sorted[[int](($count - 1) / 2)] }
    return ($sorted[$count / 2 - 1] + $sorted[$count / 2]) / 2
}

$medianMemoryMb = [math]::Round((Get-Median -Values ($measurements.PrivateWorkingSetMb)), 1)
$medianStartSeconds = [math]::Round((Get-Median -Values ($measurements.TimeToWindowSeconds)), 2)
$medianIdleCpu = [math]::Round((Get-Median -Values ($measurements.IdleCpuPercent)), 2)
$medianProcessCount = [int](Get-Median -Values ($measurements.ProcessCount))

Write-Host ''
Write-Host '--- Median over ' -NoNewline
Write-Host "$($measurements.Count) runs ---"
Write-Host "Private working set : $medianMemoryMb MB across $medianProcessCount processes"
Write-Host "Time to window      : $medianStartSeconds s"
Write-Host "Idle CPU            : $medianIdleCpu%"
Write-Host ''

$row = [pscustomobject]@{
    MeasuredAt            = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
    Label                 = $Label
    ExePath               = $resolvedExePath
    Runs                  = $measurements.Count
    MedianPrivateWsMb     = $medianMemoryMb
    MedianProcessCount    = $medianProcessCount
    MedianTimeToWindowS   = $medianStartSeconds
    MedianIdleCpuPercent  = $medianIdleCpu
    Machine               = $machineName
    Cpu                   = $cpuName
    RamGb                 = $totalRamGb
    WindowsBuild          = $windowsBuild
    HoursSinceBoot        = $hoursSinceBoot
}

$csvFolder = Split-Path -Parent $CsvPath
if ($csvFolder -and -not (Test-Path -LiteralPath $csvFolder)) {
    New-Item -ItemType Directory -Path $csvFolder -Force | Out-Null
}

if (Test-Path -LiteralPath $CsvPath) {
    $row | Export-Csv -LiteralPath $CsvPath -NoTypeInformation -Append -Encoding utf8
} else {
    $row | Export-Csv -LiteralPath $CsvPath -NoTypeInformation -Encoding utf8
}

Write-Host "Appended to $CsvPath"
