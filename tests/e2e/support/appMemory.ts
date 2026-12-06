import { execFileSync } from 'node:child_process';
import { parseProcessRows, privateWorkingSetByKind, type PrivateWorkingSetByKind } from './appProcessKinds';

/** The UI-test app's identifier, which names its WebView2 data folder. */
const UI_TEST_APP_IDENTIFIER = 'io.github.getaxtools.mdx.uitest';
const BYTES_PER_MEGABYTE = 1024 * 1024;

/**
 * The private working set of the UI-test app and all its WebView2 processes together, in
 * megabytes: the memory that is theirs alone, as Task Manager's Memory column shows it.
 */
export function privateWorkingSetMegabytes(): number {
  const script = [
    '$ids = @(Get-CimInstance Win32_Process | Where-Object {',
    `  $_.Name -eq 'mdx-ui-test.exe' -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*${UI_TEST_APP_IDENTIFIER}*')`,
    '} | ForEach-Object { $_.ProcessId })',
    '$sum = (Get-CimInstance Win32_PerfFormattedData_PerfProc_Process |',
    '  Where-Object { $ids -contains $_.IDProcess } |',
    '  Measure-Object -Property WorkingSetPrivate -Sum).Sum',
    'if ($null -eq $sum) { 0 } else { $sum }',
  ].join('\n');
  const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return Number(output.trim()) / BYTES_PER_MEGABYTE;
}

/**
 * The private working set of the UI-test app and each process under it, added up by kind of process
 * (app, WebView2 browser, renderer, GPU, utility services), in megabytes.
 */
export function privateWorkingSetOfProcessKinds(): PrivateWorkingSetByKind {
  const script = [
    '$memory = @{}',
    'Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $memory[[int]$_.IDProcess] = [UInt64]$_.WorkingSetPrivate }',
    '@(Get-CimInstance Win32_Process | ForEach-Object {',
    '  [pscustomobject]@{',
    '    ProcessId = $_.ProcessId; ParentProcessId = $_.ParentProcessId; Name = $_.Name; CommandLine = $_.CommandLine',
    '    WorkingSetPrivate = if ($memory.ContainsKey([int]$_.ProcessId)) { $memory[[int]$_.ProcessId] } else { 0 }',
    '  }',
    '}) | ConvertTo-Json -Compress',
  ].join('\n');
  const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  return privateWorkingSetByKind(parseProcessRows(output));
}
