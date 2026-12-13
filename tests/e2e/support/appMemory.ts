import { execFileSync } from 'node:child_process';
import { parseProcessRows, type ProcessRow } from './appProcessKinds';

const BYTES_PER_MEGABYTE = 1024 * 1024;

/** The script reads these from the environment, so no quote or wildcard in them is read as script. */
const WEBVIEW_FOLDER_VARIABLE = 'MDX_WEBVIEW_DATA_FOLDER';
const APP_PROCESS_ID_VARIABLE = 'MDX_APP_PROCESS_ID';
const COMMAND_LINE_VARIABLE = 'MDX_PROBE_COMMAND_LINE';

/**
 * A command line names the folder only where the next character ends it. Without that test,
 * the folder of launch 1 is also a prefix of the folder of launch 10.
 */
export const NAMES_THE_FOLDER = [
  'function Test-NamesTheFolder([string]$commandLine, [string]$folder) {',
  '  if ($folder.Length -eq 0) { return $false }',
  '  $at = 0',
  '  while ($true) {',
  '    $at = $commandLine.IndexOf($folder, $at, [StringComparison]::OrdinalIgnoreCase)',
  '    if ($at -lt 0) { return $false }',
  '    $after = $at + $folder.Length',
  '    if ($after -ge $commandLine.Length) { return $true }',
  "    if ($commandLine[$after] -in @([char]0x22, [char]0x27, ' ', '\\', '/')) { return $true }",
  '    $at = $after',
  '  }',
  '}',
].join('\n');

const PRIVATE_WORKING_SET_OF_THE_APP = [
  NAMES_THE_FOLDER,
  `$appId = [int]$env:${APP_PROCESS_ID_VARIABLE}`,
  `$folder = $env:${WEBVIEW_FOLDER_VARIABLE}`,
  '$ids = @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {',
  "  $_.ProcessId -eq $appId -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and",
  '  (Test-NamesTheFolder $_.CommandLine $folder))',
  '} | ForEach-Object { $_.ProcessId })',
  '$sum = (Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction Stop |',
  '  Where-Object { $ids -contains $_.IDProcess } |',
  '  Measure-Object -Property WorkingSetPrivate -Sum).Sum',
  'if ($null -eq $sum) { 0 } else { $sum }',
].join('\n');

/** Which launch to measure: its own process, and the webview processes that serve it. */
export interface AppToMeasure {
  readonly processId: number;
  readonly webviewDataFolder: string;
}

/**
 * The private working set of one launch of the UI-test app and all its WebView2 processes
 * together, in megabytes: the memory that is theirs alone, as Task Manager's Memory column shows
 * it. Both halves are scoped to the launch - the app by its process id, its webviews by the data
 * folder their command line names - so another copy of the app on the machine is left out.
 */
export function privateWorkingSetMegabytes({ processId, webviewDataFolder }: AppToMeasure): number {
  if (webviewDataFolder === '')
    throw new Error('A webview data folder is needed to tell its processes apart');
  if (!Number.isInteger(processId) || processId <= 0)
    throw new Error(`Not a process id to measure: ${String(processId)}`);
  const output = execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', PRIVATE_WORKING_SET_OF_THE_APP],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        [WEBVIEW_FOLDER_VARIABLE]: webviewDataFolder,
        [APP_PROCESS_ID_VARIABLE]: String(processId),
      },
    },
  ).trim();
  // A total that could not be read must not pass for a small one, which is what a budget compares.
  if (!/^\d+$/.test(output)) throw new Error(`Could not add up the private working set: ${output}`);
  return Number(output) / BYTES_PER_MEGABYTE;
}

/**
 * Whether the script would count a webview process with this command line as the launch's own.
 * It runs the very script text the measurement uses, so a test cannot pass against a copy.
 * A hook for the tests: the measurement itself asks the question inside the script.
 */
export function commandLineNamesFolder(commandLine: string, webviewDataFolder: string): boolean {
  const answer = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `${NAMES_THE_FOLDER}\nTest-NamesTheFolder $env:${COMMAND_LINE_VARIABLE} $env:${WEBVIEW_FOLDER_VARIABLE}`,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        [COMMAND_LINE_VARIABLE]: commandLine,
        [WEBVIEW_FOLDER_VARIABLE]: webviewDataFolder,
      },
    },
  ).trim();
  if (answer !== 'True' && answer !== 'False')
    throw new Error(`The folder test did not answer yes or no: ${answer}`);
  return answer === 'True';
}

/**
 * Every process on the machine with its parent, command line and private working set, from which
 * `privateWorkingSetByKind` adds up the app's processes by kind.
 */
export function processRowsWithMemory(): ProcessRow[] {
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
  return parseProcessRows(output);
}
