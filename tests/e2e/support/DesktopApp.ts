import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { remote } from 'webdriverio';
import type { AppToMeasure } from './appMemory';
import type { TestWorkspace } from './TestWorkspace';
import {
  PICKED_FOLDER_VARIABLES,
  realAppFolders,
  refusalToLaunch,
  uiTestAppPath,
  uiTestBuildFrom,
  type UiTestBuild,
} from './uiTestAppGuard';

const LOCALHOST = '127.0.0.1';
const DRIVER_READY_TIMEOUT_MS = 30_000;
const DRIVER_POLL_INTERVAL_MS = 100;
const APP_EXIT_TIMEOUT_MS = 10_000;
/**
 * Each launch gets a WebView2 profile of its own here. WebView2 still holds its profile for a moment
 * after the app exits, so the profiles live outside the test's folder, which is removed at once.
 */
const WEBVIEW_PROFILES_FOLDER = join(tmpdir(), 'mdx-ui-test-webview');
/** Another run's profile is left alone, unless it is this old and so cannot be in use any more. */
const ABANDONED_PROFILE_AGE_MS = 24 * 60 * 60 * 1000;
let launchCount = 0;

export interface LaunchOptions {
  readonly workspace: TestWorkspace;
  /** The debug UI test app by default; `MDX_UI_TEST_BUILD=release` picks the release-like one. */
  readonly build?: UiTestBuild;
  readonly documentFileNames?: readonly string[];
  /** Command-line arguments after the document paths, such as a web address. */
  readonly extraArguments?: readonly string[];
  /** More environment variables for the app, such as the folders the UI test app answers its folder picker with. */
  readonly environment?: Readonly<Record<string, string>>;
}

/** What one launch produced, which the app needs to drive and to stop that very launch. */
interface LaunchedApp {
  readonly browser: WebdriverIO.Browser;
  readonly appProcess: ChildProcess;
  readonly driverPort: number;
  /** The WebView2 data folder this launch was given, which tells its webview processes apart. */
  readonly webviewDataFolder: string;
}

export class DesktopApp {
  readonly browser: WebdriverIO.Browser;
  private readonly webviewDataFolder: string;
  private readonly appProcess: ChildProcess;
  private readonly driverPort: number;

  private constructor(launched: LaunchedApp) {
    this.browser = launched.browser;
    this.webviewDataFolder = launched.webviewDataFolder;
    this.appProcess = launched.appProcess;
    this.driverPort = launched.driverPort;
  }

  /** What a memory measurement needs to take in this launch and leave out any other. */
  get toMeasure(): AppToMeasure {
    const processId = this.appProcess.pid;
    if (processId === undefined) throw new Error('The app process has no process id to measure');
    return { processId, webviewDataFolder: this.webviewDataFolder };
  }

  static async launch({
    workspace,
    build = uiTestBuildFrom(process.env),
    documentFileNames = [],
    extraArguments = [],
    environment = {},
  }: LaunchOptions): Promise<DesktopApp> {
    const appPath = uiTestAppPath(build);
    const driverPort = await findFreePort();
    launchCount += 1;
    removeUnusedWebViewProfiles();
    const env = {
      // WebView2 lets go of its profile a little after the app exits, and an app started
      // meanwhile on the same profile fails to start, so no two launches share one, unless the
      // spec chose a profile itself.
      WEBVIEW2_USER_DATA_FOLDER: join(
        WEBVIEW_PROFILES_FOLDER,
        `${String(process.pid)}-${String(launchCount)}`,
      ),
      ...process.env,
      MDX_DATA_DIR: workspace.profileFolder,
      MDX_DOCUMENTS_DIR: workspace.homeDocumentsFolder,
      TAURI_WEBDRIVER_PORT: String(driverPort),
      ...environment,
    };
    refuseUnsafeLaunch(appPath, env, environment);
    const appProcess = spawn(appPath, [...documentPaths(workspace, documentFileNames), ...extraArguments], {
      env,
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      await waitForDriver(driverPort, appProcess);
      const browser = await remote({
        hostname: LOCALHOST,
        port: driverPort,
        logLevel: 'warn',
        capabilities: { 'wdio:enforceWebDriverClassic': true },
      });
      return new DesktopApp({
        browser,
        appProcess,
        driverPort,
        webviewDataFolder: env.WEBVIEW2_USER_DATA_FOLDER,
      });
    } catch (error) {
      // An app left running would take every later launch as a second instance of it.
      appProcess.kill();
      throw error;
    }
  }

  /** Starts a second copy of the app, the way Explorer does, and waits for it to hand over and exit. */
  static async launchSecondInstance({
    workspace,
    build = uiTestBuildFrom(process.env),
    documentFileNames = [],
  }: LaunchOptions): Promise<void> {
    const appPath = uiTestAppPath(build);
    const env = {
      ...process.env,
      MDX_DATA_DIR: workspace.profileFolder,
      MDX_DOCUMENTS_DIR: workspace.homeDocumentsFolder,
    };
    refuseUnsafeLaunch(appPath, env, {});
    const secondInstance = spawn(appPath, documentPaths(workspace, documentFileNames), {
      env,
      stdio: 'ignore',
      windowsHide: true,
    });
    await once(secondInstance, 'exit');
  }

  /** Closes the main window and waits for the app to exit: false if it had to be killed instead. */
  async quit(): Promise<boolean> {
    if (hasExited(this.appProcess)) return true;
    const exited = once(this.appProcess, 'exit');
    await this.closeMainWindow();
    if (await exitsWithin(exited, APP_EXIT_TIMEOUT_MS)) return true;
    this.appProcess.kill();
    await exited;
    return false;
  }

  /**
   * Closes the window with a bare WebDriver request. WebdriverIO's `closeWindow` follows up by
   * switching to another window, a request the exiting app can no longer answer.
   */
  private async closeMainWindow(): Promise<void> {
    const windowUrl = `http://${LOCALHOST}:${String(this.driverPort)}/session/${this.browser.sessionId}/window`;
    await fetch(windowUrl, { method: 'DELETE' }).catch(() => undefined);
  }
}

function refuseUnsafeLaunch(
  appPath: string,
  env: NodeJS.ProcessEnv,
  namedByTest: Readonly<Record<string, string>>,
): void {
  const refusal = refusalToLaunch({
    appPath,
    dataFolder: env.MDX_DATA_DIR,
    documentsFolder: env.MDX_DOCUMENTS_DIR,
    pickedFolders: pickedFoldersIn(env),
    inheritedPickVariables: PICKED_FOLDER_VARIABLES.filter(
      (variable) => env[variable] !== undefined && namedByTest[variable] === undefined,
    ),
    realFolders: realAppFolders(),
  });
  if (refusal !== undefined) throw new Error(`Refusing to start the app in a test: ${refusal}`);
}

function pickedFoldersIn(env: NodeJS.ProcessEnv): string[] {
  const savedFile = env.MDX_UI_TEST_SAVED_FILE;
  const picks = [
    env.MDX_PICKED_FOLDER ?? '',
    ...(env.MDX_UI_TEST_PICKED_FOLDERS ?? '').split(';'),
    savedFile === undefined || savedFile === '' ? '' : dirname(savedFile),
  ];
  return picks.filter((folder) => folder !== '');
}

function hasExited(appProcess: ChildProcess): boolean {
  return appProcess.exitCode !== null || appProcess.signalCode !== null;
}

async function exitsWithin(exited: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  const timeout = new AbortController();
  const timedOut = delay(timeoutMs, false, { signal: timeout.signal }).catch(() => false);
  const hasExitedInTime = await Promise.race([exited.then(() => true), timedOut]);
  timeout.abort();
  return hasExitedInTime;
}

/**
 * This run's profiles of earlier launches, and other runs' long abandoned ones; another run's
 * recent profile may be in use by a run going on beside this one. A profile WebView2 still holds is
 * left for a later launch to remove.
 */
function removeUnusedWebViewProfiles(): void {
  let profiles: string[];
  try {
    profiles = readdirSync(WEBVIEW_PROFILES_FOLDER);
  } catch {
    return;
  }
  const ownPrefix = `${String(process.pid)}-`;
  for (const profile of profiles) {
    const folder = join(WEBVIEW_PROFILES_FOLDER, profile);
    try {
      if (!profile.startsWith(ownPrefix) && !isAbandoned(folder)) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Still in use by a WebView2 that has not let go of it yet.
    }
  }
}

function isAbandoned(folder: string): boolean {
  return Date.now() - statSync(folder).mtimeMs > ABANDONED_PROFILE_AGE_MS;
}

function documentPaths(workspace: TestWorkspace, fileNames: readonly string[]): string[] {
  return fileNames.map((fileName) => workspace.documentPath(fileName));
}

async function findFreePort(): Promise<number> {
  const server = createServer();
  server.listen(0, LOCALHOST);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

async function waitForDriver(port: number, appProcess: ChildProcess): Promise<void> {
  const deadline = Date.now() + DRIVER_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (hasExited(appProcess)) {
      throw new Error(
        `The UI test app exited with code ${String(appProcess.exitCode)} before its driver started`,
      );
    }
    if (await isDriverReady(port)) return;
    await delay(DRIVER_POLL_INTERVAL_MS);
  }
  throw new Error(`The UI test app driver did not start within ${String(DRIVER_READY_TIMEOUT_MS)} ms`);
}

async function isDriverReady(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://${LOCALHOST}:${String(port)}/status`);
    return response.ok;
  } catch {
    return false;
  }
}
