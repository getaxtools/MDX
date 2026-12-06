import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { ControlWheelPage } from '../pages/ControlWheelPage';
import { MainWindowPage } from '../pages/MainWindowPage';
import { DesktopApp } from './DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from './DevTools';
import { TestWorkspace } from './TestWorkspace';

/** What the control wheel's passes write goes here: screenshots, traces and measurements. */
export const PASS_FOLDER = process.env.MDX_WHEEL_PASS_FOLDER ?? join(tmpdir(), 'mdx-wheel-passes');
export const SETTLE_MS = 600;
export const BACKDROPS = [
  ['white page', 'white.md', [255, 255, 255]],
  ['dark image', 'dark.md', [18, 20, 26]],
] as const;

export function preparePassFolder(): void {
  mkdirSync(PASS_FOLDER, { recursive: true });
}

/** A plain PNG of one colour, so the wheel can be seen over a known page. */
function solidPng(width: number, height: number, [red, green, blue]: readonly number[]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([red ?? 0, green ?? 0, blue ?? 0], 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface ControlWheelPassSession {
  readonly workspace: TestWorkspace;
  readonly app: DesktopApp;
  readonly mainWindow: MainWindowPage;
  readonly controlWheel: ControlWheelPage;
  readonly devTools: DevTools;
  stop(): Promise<void>;
  emulate(features: readonly { name: string; value: string }[]): Promise<void>;
}

/** The app with a document of each backdrop open, Notes and Spec viewer shown on the wheel, at full width. */
export async function startControlWheelPass(): Promise<ControlWheelPassSession> {
  const workspace = TestWorkspace.create();
  for (const [, fileName, colour] of BACKDROPS) {
    const picture = fileName.replace('.md', '.png');
    writeFileSync(workspace.documentPath(picture), solidPng(1600, 2400, colour));
    writeFileSync(workspace.documentPath(fileName), `![backdrop](${picture})\n`);
  }
  const port = await freeDevToolsPort();
  const app = await DesktopApp.launch({
    workspace,
    documentFileNames: BACKDROPS.map(([, fileName]) => fileName),
    environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
  });
  const devTools = await DevTools.connect(port);
  const mainWindow = new MainWindowPage(app.browser);
  const controlWheel = new ControlWheelPage(app.browser, mainWindow);
  await mainWindow.waitForTabs(BACKDROPS.map(([, fileName]) => fileName));
  await controlWheel.openControlWheel();
  await controlWheel.openKindSettings();
  await controlWheel.setKindEnabled('Notes', true);
  await controlWheel.setKindEnabled('Spec viewer', true);
  await controlWheel.pressInWheel('Escape');
  await controlWheel.pressInWheel('Escape');
  await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
  // The backdrop fills the whole width, so the wheel lies on it wherever it opens.
  await mainWindow.searchInCommandPalette('>Reading Width: Full Width');
  await mainWindow.waitForCommandPaletteOption('Reading Width: Full Width');
  await mainWindow.pressShortcut('Enter');
  return {
    workspace,
    app,
    mainWindow,
    controlWheel,
    devTools,
    async stop() {
      devTools.close();
      await app.quit();
      workspace.remove();
    },
    async emulate(features) {
      await devTools.send('Emulation.setEmulatedMedia', { features });
    },
  };
}

/** Opens the wheel with the shortcut and reports the longest animation its segments and surface run. */
export async function openAndReadAnimations(browser: WebdriverIO.Browser): Promise<{
  readonly longestAnimationMs: number;
  readonly animated: number;
}> {
  return browser.execute(
    () =>
      new Promise<{ longestAnimationMs: number; animated: number }>((resolve) => {
        const shortcut = { key: ' ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true };
        document.body.dispatchEvent(new KeyboardEvent('keydown', shortcut));
        requestAnimationFrame(() => {
          const animated = [
            ...document.querySelectorAll('[role="menuitemradio"], [data-testid="wheel-surface"]'),
          ];
          const durations = animated.map((element) => {
            const { animationName, animationDuration, animationDelay } = getComputedStyle(element);
            if (animationName === 'none') return 0;
            return (parseFloat(animationDuration) + parseFloat(animationDelay)) * 1000;
          });
          resolve({ longestAnimationMs: Math.max(0, ...durations), animated: animated.length });
        });
      }),
  );
}
