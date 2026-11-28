import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

/** The UI-test app's identifier, which names its WebView2 data folder. */
const UI_TEST_APP_IDENTIFIER = 'io.github.getaxtools.mdx.uitest';

/** The scripts read the folder from the environment, so no quote or wildcard in it is read as script. */
const WEBVIEW_FOLDER_VARIABLE = 'MDX_WEBVIEW_DATA_FOLDER';
const IS_WEBVIEW_OF_THE_FOLDER = [
  "$_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and",
  `$_.CommandLine.IndexOf($env:${WEBVIEW_FOLDER_VARIABLE}, [StringComparison]::OrdinalIgnoreCase) -ge 0`,
].join(' ');

function runPowerShell(script: string, webviewDataFolder: string): string {
  if (webviewDataFolder === '')
    throw new Error('A webview data folder is needed to tell its processes apart');
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, [WEBVIEW_FOLDER_VARIABLE]: webviewDataFolder },
  });
}

/**
 * The TCP connections the UI-test app and its WebView2 processes hold to anything but this
 * machine, as `address:port state`; its webview processes are told apart by their data folder. The webview's own downloads, such as spelling dictionaries,
 * do not show in the page's resource list, so they are looked for here.
 */
export function outsideConnectionsOfTheApp(webviewDataFolder: string = UI_TEST_APP_IDENTIFIER): string[] {
  const script = [
    '$ids = @(Get-CimInstance Win32_Process | Where-Object {',
    `  $_.Name -eq 'mdx-ui-test.exe' -or (${IS_WEBVIEW_OF_THE_FOLDER})`,
    '} | ForEach-Object { $_.ProcessId })',
    'if ($ids.Count -eq 0) { exit 0 }',
    'Get-NetTCPConnection -OwningProcess $ids -ErrorAction SilentlyContinue |',
    "  Where-Object { $_.RemoteAddress -notin @('127.0.0.1', '::1', '0.0.0.0', '::') } |",
    '  ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort) $($_.State)" }',
    // A process without connections makes the lookup report an error the output does not need.
    'exit 0',
  ].join('\n');
  return runPowerShell(script, webviewDataFolder)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** How many WebView2 processes use the data folder, so a check of their connections is known to see them. */
export function webviewProcessCount(webviewDataFolder: string = UI_TEST_APP_IDENTIFIER): number {
  const script = [
    '@(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object {',
    `  ${IS_WEBVIEW_OF_THE_FOLDER}`,
    '}).Count',
  ].join('\n');
  const output = runPowerShell(script, webviewDataFolder).trim();
  // A count that could not be read must not pass for "no processes left", which callers wait for.
  if (!/^\d+$/.test(output)) throw new Error(`Could not count WebView2 processes: ${output}`);
  return Number.parseInt(output, 10);
}

/**
 * Spelling dictionaries a WebView2 data folder holds: the webview downloads one for a language
 * Windows has none for, unless that is turned off.
 */
export function downloadedSpellingDictionaries(userDataFolder: string): string[] {
  if (!existsSync(userDataFolder)) return [];
  return readdirSync(userDataFolder, { recursive: true, encoding: 'utf8' }).filter((path) =>
    path.toLowerCase().endsWith('.bdic'),
  );
}
