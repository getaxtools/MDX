import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

/** The UI-test app's identifier, which names its WebView2 data folder. */
const UI_TEST_APP_IDENTIFIER = 'io.github.getaxtools.mdx.uitest';

/** The scripts read the folder from the environment, so no quote or wildcard in it is read as script. */
const WEBVIEW_FOLDER_VARIABLE = 'MDX_WEBVIEW_DATA_FOLDER';
const IS_WEBVIEW_OF_THE_FOLDER = [
  "$_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and",
  `$_.CommandLine.IndexOf($env:${WEBVIEW_FOLDER_VARIABLE}, [StringComparison]::OrdinalIgnoreCase) -ge 0`,
].join(' ');

const OUTSIDE_CONNECTIONS_OF_THE_APP = [
  '@(Get-CimInstance Win32_Process | Where-Object {',
  `  $_.Name -eq 'mdx-ui-test.exe' -or (${IS_WEBVIEW_OF_THE_FOLDER})`,
  '} | ForEach-Object { $_.ProcessId }) | Where-Object { $_ } | ForEach-Object {',
  '  Get-NetTCPConnection -OwningProcess $_ -ErrorAction SilentlyContinue',
  "} | Where-Object { $_.RemoteAddress -notin @('127.0.0.1', '::1', '0.0.0.0', '::') } |",
  '  ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort) $($_.State)" }',
].join('\n');

function powerShellOptions(webviewDataFolder: string) {
  if (webviewDataFolder === '')
    throw new Error('A webview data folder is needed to tell its processes apart');
  return {
    windowsHide: true,
    env: { ...process.env, [WEBVIEW_FOLDER_VARIABLE]: webviewDataFolder },
  };
}

function runPowerShell(script: string, webviewDataFolder: string): string {
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    ...powerShellOptions(webviewDataFolder),
    encoding: 'utf8',
  });
}

function nonEmptyLines(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * The TCP connections the UI-test app and its WebView2 processes hold to anything but this
 * machine, as `address:port state`; its webview processes are told apart by their data folder. The webview's own downloads, such as spelling dictionaries,
 * do not show in the page's resource list, so they are looked for here.
 */
export function outsideConnectionsOfTheApp(webviewDataFolder: string = UI_TEST_APP_IDENTIFIER): string[] {
  // A process without connections makes the lookup report an error the output does not need.
  return nonEmptyLines(runPowerShell(`${OUTSIDE_CONNECTIONS_OF_THE_APP}\nexit 0`, webviewDataFolder));
}

const WATCH_DEADLINE_VARIABLE = 'MDX_CONNECTION_WATCH_DEADLINE_MS';
const DEFAULT_WATCH_DEADLINE_MS = 120_000;
const FIRST_PASS_TIMEOUT_MS = 30_000;

/**
 * Each pass prints the app's outside connections, then a `pass <processes> <webviews>` line, so a
 * reader can tell a pass that found nothing from one that never ran. Any failed query ends the script.
 */
const WATCH_OUTSIDE_CONNECTIONS_OF_THE_APP = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$machineAddresses = @('127.0.0.1', '::1', '0.0.0.0', '::')
$deadline = [DateTime]::UtcNow.AddMilliseconds([int]$env:${WATCH_DEADLINE_VARIABLE})
do {
  $processes = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq 'mdx-ui-test.exe' -or (${IS_WEBVIEW_OF_THE_FOLDER})
  })
  $processIds = @($processes | ForEach-Object { $_.ProcessId })
  $webviews = @($processes | Where-Object { $_.Name -eq 'msedgewebview2.exe' }).Count
  if ($processIds.Count -gt 0) {
    Get-NetTCPConnection |
      Where-Object { $processIds -contains $_.OwningProcess -and $_.RemoteAddress -notin $machineAddresses } |
      ForEach-Object { [Console]::Out.WriteLine("connection $($_.RemoteAddress):$($_.RemotePort) $($_.State)") }
  }
  [Console]::Out.WriteLine("pass $($processIds.Count) $webviews")
  [Console]::Out.Flush()
} while ([DateTime]::UtcNow -lt $deadline)
`;

export interface ConnectionWatchResult {
  /** Every outside connection seen, each once, as `address:port state`. */
  readonly connections: string[];
  readonly passes: number;
  readonly mostWebviewProcessesInAPass: number;
}

export interface ConnectionWatch {
  /** Ends the watch and gives what it saw; throws if the watch had failed or ended on its own. */
  stop(): Promise<ConnectionWatchResult>;
  /** Ends the watch without reading it, for clean-up after a test that failed. */
  end(): Promise<void>;
}

interface WatchOptions {
  /** The watch ends by itself after this long, so a test that never stops it leaves nothing running. */
  readonly deadlineMs?: number;
}

function readWatchOutput(output: string): ConnectionWatchResult {
  const completeLines = nonEmptyLines(output.slice(0, output.lastIndexOf('\n') + 1));
  const connections = new Set<string>();
  let passes = 0;
  let mostWebviewProcessesInAPass = 0;
  for (const line of completeLines) {
    const pass = /^pass (\d+) (\d+)$/.exec(line);
    if (pass) {
      passes += 1;
      mostWebviewProcessesInAPass = Math.max(mostWebviewProcessesInAPass, Number(pass[2]));
    } else if (line.startsWith('connection ')) {
      connections.add(line.slice('connection '.length));
    } else {
      throw new Error(`The connection watch printed an unknown line: ${line}`);
    }
  }
  return { connections: [...connections], passes, mostWebviewProcessesInAPass };
}

/**
 * Looks for the app's outside connections again and again in the background, so a short one
 * made while the app is still starting, before a test can look, is seen too. Resolves once the
 * first look is complete, so the app can be started after it.
 */
export async function watchOutsideConnectionsOfTheApp(
  webviewDataFolder: string = UI_TEST_APP_IDENTIFIER,
  { deadlineMs = DEFAULT_WATCH_DEADLINE_MS }: WatchOptions = {},
): Promise<ConnectionWatch> {
  const options = powerShellOptions(webviewDataFolder);
  const watcher = spawn(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', WATCH_OUTSIDE_CONNECTIONS_OF_THE_APP],
    {
      ...options,
      env: { ...options.env, [WATCH_DEADLINE_VARIABLE]: String(deadlineMs) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  let errors = '';
  let exitCode: number | null | undefined;
  let isStopping = false;
  watcher.stdout.setEncoding('utf8');
  watcher.stderr.setEncoding('utf8');
  watcher.stderr.on('data', (chunk: string) => {
    errors += chunk;
  });
  const ended = new Promise<void>((resolve) => {
    watcher.once('close', (code) => {
      exitCode = code;
      resolve();
    });
  });
  const failure = () =>
    new Error(`The connection watch ended with code ${String(exitCode)}: ${errors.trim() || output.trim()}`);

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      watcher.kill();
      reject(new Error(`The connection watch completed no look within ${String(FIRST_PASS_TIMEOUT_MS)} ms`));
    }, FIRST_PASS_TIMEOUT_MS);
    watcher.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (/^pass /m.test(output)) {
        clearTimeout(timeout);
        resolve();
      }
    });
    void ended.then(() => {
      clearTimeout(timeout);
      if (!isStopping) reject(failure());
    });
  });

  return {
    async stop() {
      if (exitCode !== undefined) {
        const reason = errors.trim() ? failure().message : 'it reached its deadline or exited';
        throw new Error(`The connection watch ended before it was stopped: ${reason}`);
      }
      isStopping = true;
      watcher.kill();
      await ended;
      if (errors.trim()) throw failure();
      const result = readWatchOutput(output);
      if (result.passes === 0) throw new Error('The connection watch completed no look');
      return result;
    },
    async end() {
      isStopping = true;
      if (exitCode === undefined) watcher.kill();
      await ended;
    },
  };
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
