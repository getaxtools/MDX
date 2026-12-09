import { describe, expect, it } from 'vitest';
import {
  appProcessTree,
  classifyProcess,
  parseProcessRows,
  privateWorkingSetByKind,
  type ProcessRow,
  webviewBrowserCommandLine,
} from './appProcessKinds';

const MEGABYTE = 1024 * 1024;

function row(
  ids: readonly [processId: number, parentProcessId: number],
  name: string,
  details: { commandLine?: string; megabytes?: number } = {},
): ProcessRow {
  const [processId, parentProcessId] = ids;
  return {
    processId,
    parentProcessId,
    name,
    commandLine: details.commandLine ?? '',
    privateWorkingSetBytes: (details.megabytes ?? 0) * MEGABYTE,
  };
}

describe('classifying the app processes', () => {
  it('the UI-test app is the app', () => {
    expect(classifyProcess(row([1, 0], 'mdx-ui-test.exe'))).toBe('app');
  });

  it('a WebView2 process without a type is the webview browser', () => {
    expect(
      classifyProcess(
        row([2, 1], 'msedgewebview2.exe', {
          commandLine: '"msedgewebview2.exe" --embedded-browser-webview=1',
        }),
      ),
    ).toBe('webview-browser');
  });

  it.each([
    ['--type=renderer --lang=en-US', 'renderer'],
    ['--type=gpu-process --gpu-preferences=abc', 'gpu'],
    ['--type=utility --utility-sub-type=network.mojom.NetworkService', 'utility'],
    ['--type=crashpad-handler', 'other'],
  ])('a WebView2 process with %s is %s', (commandLine, kind) => {
    expect(classifyProcess(row([3, 2], 'msedgewebview2.exe', { commandLine: commandLine }))).toBe(kind);
  });

  it('a process of another program is other', () => {
    expect(classifyProcess(row([4, 1], 'conhost.exe'))).toBe('other');
  });
});

describe('finding the app processes', () => {
  it('takes the app and everything under it, however deep, and nothing else', () => {
    const rows = [
      row([1, 0], 'explorer.exe'),
      row([10, 1], 'mdx-ui-test.exe'),
      row([11, 10], 'msedgewebview2.exe'),
      row([12, 11], 'msedgewebview2.exe', { commandLine: '--type=gpu-process' }),
      row([20, 1], 'msedgewebview2.exe', { commandLine: '--type=renderer' }),
    ];

    expect(appProcessTree(rows).map(({ processId }) => processId)).toEqual([10, 11, 12]);
  });

  it('finds nothing when the app is not running', () => {
    expect(appProcessTree([row([1, 0], 'explorer.exe')])).toEqual([]);
  });
});

describe('reading the arguments the webview started with', () => {
  it("gives the command line of the app's own webview browser, not of its helpers or of another app", () => {
    const rows = [
      row([5, 1], 'msedgewebview2.exe', { commandLine: '--embedded-browser-webview=1 --other-app' }),
      row([10, 1], 'mdx-ui-test.exe'),
      row([12, 11], 'msedgewebview2.exe', { commandLine: '--type=gpu-process --disable-gpu' }),
      row([11, 10], 'msedgewebview2.exe', { commandLine: '--embedded-browser-webview=1 --disable-gpu' }),
    ];

    expect(webviewBrowserCommandLine(rows)).toBe('--embedded-browser-webview=1 --disable-gpu');
  });

  it('gives nothing when the app runs no webview', () => {
    expect(webviewBrowserCommandLine([row([10, 1], 'mdx-ui-test.exe')])).toBeUndefined();
  });
});

describe('adding up private working sets by kind', () => {
  const rows = [
    row([10, 1], 'mdx-ui-test.exe', { megabytes: 7 }),
    row([11, 10], 'msedgewebview2.exe', { megabytes: 28 }),
    row([12, 11], 'msedgewebview2.exe', { commandLine: '--type=gpu-process', megabytes: 50 }),
    row([13, 11], 'msedgewebview2.exe', { commandLine: '--type=renderer', megabytes: 34 }),
    row([14, 11], 'msedgewebview2.exe', {
      commandLine: '--type=utility --utility-sub-type=network',
      megabytes: 7,
    }),
    row([15, 11], 'msedgewebview2.exe', {
      commandLine: '--type=utility --utility-sub-type=storage',
      megabytes: 3,
    }),
  ];

  it('sums each kind in megabytes', () => {
    const { megabytesByKind } = privateWorkingSetByKind(rows);

    expect(megabytesByKind).toEqual({
      app: 7,
      'webview-browser': 28,
      renderer: 34,
      gpu: 50,
      utility: 10,
      other: 0,
    });
  });

  it('counts the processes of each kind and the total', () => {
    const { processCountByKind, totalMegabytes } = privateWorkingSetByKind(rows);

    expect(processCountByKind.utility).toBe(2);
    expect(totalMegabytes).toBe(129);
  });
});

describe('reading the process list', () => {
  it('reads a list of processes', () => {
    const json = JSON.stringify([
      {
        ProcessId: 10,
        ParentProcessId: 1,
        Name: 'mdx-ui-test.exe',
        CommandLine: null,
        WorkingSetPrivate: 2097152,
      },
      {
        ProcessId: 11,
        ParentProcessId: 10,
        Name: 'msedgewebview2.exe',
        CommandLine: '--type=gpu-process',
        WorkingSetPrivate: 1048576,
      },
    ]);

    expect(parseProcessRows(json)).toEqual([
      row([10, 1], 'mdx-ui-test.exe', { megabytes: 2 }),
      row([11, 10], 'msedgewebview2.exe', { commandLine: '--type=gpu-process', megabytes: 1 }),
    ]);
  });

  it('reads the single object PowerShell writes for one process', () => {
    const json = JSON.stringify({
      ProcessId: 10,
      ParentProcessId: 1,
      Name: 'a.exe',
      CommandLine: 'x',
      WorkingSetPrivate: 0,
    });

    expect(parseProcessRows(json)).toHaveLength(1);
  });

  it('reads no output as no processes', () => {
    expect(parseProcessRows('  \n')).toEqual([]);
  });
});
