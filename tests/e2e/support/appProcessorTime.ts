import { execFileSync } from 'node:child_process';

const UI_TEST_APP_PROCESS = 'mdx-ui-test.exe';
const WEBVIEW_PROCESS = 'msedgewebview2.exe';
const WEBVIEW_RENDERER = `${WEBVIEW_PROCESS}/renderer`;
const TICKS_PER_SECOND = 10_000_000;

interface ProcessorTime {
  readonly name: string;
  readonly seconds: number;
}

/**
 * The processor time the UI-test app and every process under it (its WebView2 browser, GPU and
 * renderer processes) have used so far, in seconds, by process id: kernel and user time together,
 * as Task Manager's CPU column counts it.
 */
export function processorSecondsByProcess(): ReadonlyMap<number, ProcessorTime> {
  const script = [
    '$all = Get-CimInstance Win32_Process',
    `$tree = @($all | Where-Object { $_.Name -eq '${UI_TEST_APP_PROCESS}' })`,
    'do {',
    '  $ids = $tree.ProcessId',
    '  $children = @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId })',
    '  $tree += $children',
    '} while ($children.Count -gt 0)',
    '$tree | ForEach-Object {',
    "  $kind = if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'main' }",
    '  "$($_.ProcessId) $($_.Name)/$kind $([UInt64]$_.KernelModeTime + [UInt64]$_.UserModeTime)"',
    '}',
  ].join('\n');
  const output = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
  const times = new Map<number, ProcessorTime>();
  for (const line of output.split(/\r?\n/)) {
    const [processId, name, ticks] = line.trim().split(' ');
    if (processId && name && ticks) {
      times.set(Number(processId), { name, seconds: Number(ticks) / TICKS_PER_SECOND });
    }
  }
  return times;
}

export function countsWebViewProcesses(times: ReadonlyMap<number, ProcessorTime>): boolean {
  return [...times.values()].some((time) => time.name.startsWith(`${WEBVIEW_PROCESS}/`));
}

/** The processor time used between two readings, counting a process that started in between in full. */
export function processorSecondsBetween(
  before: ReadonlyMap<number, ProcessorTime>,
  after: ReadonlyMap<number, ProcessorTime>,
): number {
  let used = 0;
  for (const [processId, time] of after) used += time.seconds - (before.get(processId)?.seconds ?? 0);
  return used;
}

/** The processor time used between two readings by each kind of process, busiest first. */
export function processorSecondsByKind(
  before: ReadonlyMap<number, ProcessorTime>,
  after: ReadonlyMap<number, ProcessorTime>,
): readonly (readonly [string, number])[] {
  const byKind = new Map<string, number>();
  for (const [processId, time] of after) {
    const used = time.seconds - (before.get(processId)?.seconds ?? 0);
    byKind.set(time.name, (byKind.get(time.name) ?? 0) + used);
  }
  return [...byKind].sort(([, first], [, second]) => second - first);
}

export function countsRenderer(times: ReadonlyMap<number, ProcessorTime>): boolean {
  return [...times.values()].some((time) => time.name === WEBVIEW_RENDERER);
}

/** The processor time the page's own renderer processes used between two readings, in seconds. */
export function rendererSecondsBetween(
  before: ReadonlyMap<number, ProcessorTime>,
  after: ReadonlyMap<number, ProcessorTime>,
): number {
  let used = 0;
  for (const [processId, time] of after) {
    if (time.name === WEBVIEW_RENDERER) used += time.seconds - (before.get(processId)?.seconds ?? 0);
  }
  return used;
}
