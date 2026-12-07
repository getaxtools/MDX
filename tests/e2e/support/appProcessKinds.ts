const UI_TEST_APP_PROCESS = 'mdx-ui-test.exe';
const WEBVIEW_PROCESS = 'msedgewebview2.exe';
const BYTES_PER_MEGABYTE = 1024 * 1024;

export const PROCESS_KINDS = ['app', 'webview-browser', 'renderer', 'gpu', 'utility', 'other'] as const;
export type ProcessKind = (typeof PROCESS_KINDS)[number];

/** One process as the system reports it: its place in the tree, its command line and its private working set. */
export interface ProcessRow {
  readonly processId: number;
  readonly parentProcessId: number;
  readonly name: string;
  readonly commandLine: string;
  readonly privateWorkingSetBytes: number;
}

/** The rows a PowerShell `ConvertTo-Json` made of the process list; one process comes as an object, none as nothing. */
export function parseProcessRows(json: string): ProcessRow[] {
  if (json.trim() === '') return [];
  const parsed: unknown = JSON.parse(json);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  return entries.map((entry: Record<string, unknown>) => ({
    processId: Number(entry.ProcessId),
    parentProcessId: Number(entry.ParentProcessId),
    name: String(entry.Name),
    commandLine: typeof entry.CommandLine === 'string' ? entry.CommandLine : '',
    privateWorkingSetBytes: Number(entry.WorkingSetPrivate ?? 0),
  }));
}

/** The UI-test app and every process under it, however deep, found through the parent ids. */
export function appProcessTree(rows: readonly ProcessRow[]): ProcessRow[] {
  const inTree = new Map<number, ProcessRow>();
  for (const row of rows) {
    if (row.name.toLowerCase() === UI_TEST_APP_PROCESS) inTree.set(row.processId, row);
  }
  let hasGrown = true;
  while (hasGrown) {
    hasGrown = false;
    for (const row of rows) {
      if (!inTree.has(row.processId) && inTree.has(row.parentProcessId)) {
        inTree.set(row.processId, row);
        hasGrown = true;
      }
    }
  }
  return [...inTree.values()];
}

export function classifyProcess(row: ProcessRow): ProcessKind {
  const name = row.name.toLowerCase();
  if (name === UI_TEST_APP_PROCESS) return 'app';
  if (name !== WEBVIEW_PROCESS) return 'other';
  const type = /--type=([a-z-]+)/.exec(row.commandLine)?.[1];
  if (type === undefined) return 'webview-browser';
  if (type === 'renderer') return 'renderer';
  if (type === 'gpu-process') return 'gpu';
  if (type === 'utility') return 'utility';
  return 'other';
}

/** The command line the app's WebView2 browser process started with, or undefined when none runs. */
export function webviewBrowserCommandLine(rows: readonly ProcessRow[]): string | undefined {
  return appProcessTree(rows).find((row) => classifyProcess(row) === 'webview-browser')?.commandLine;
}

export interface PrivateWorkingSetByKind {
  readonly megabytesByKind: Readonly<Record<ProcessKind, number>>;
  readonly totalMegabytes: number;
  readonly processCountByKind: Readonly<Record<ProcessKind, number>>;
}

export function privateWorkingSetByKind(rows: readonly ProcessRow[]): PrivateWorkingSetByKind {
  const megabytes = emptyCounts();
  const counts = emptyCounts();
  for (const row of appProcessTree(rows)) {
    const kind = classifyProcess(row);
    megabytes[kind] += row.privateWorkingSetBytes / BYTES_PER_MEGABYTE;
    counts[kind] += 1;
  }
  const totalMegabytes = PROCESS_KINDS.reduce((sum, kind) => sum + megabytes[kind], 0);
  return { megabytesByKind: megabytes, totalMegabytes, processCountByKind: counts };
}

function emptyCounts(): Record<ProcessKind, number> {
  return { app: 0, 'webview-browser': 0, renderer: 0, gpu: 0, utility: 0, other: 0 };
}
