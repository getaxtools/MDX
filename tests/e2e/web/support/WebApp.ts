import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { inject } from 'vitest';
import type { HarnessSeed } from '../harness/HarnessSeed';

const FIXTURE_DOCUMENTS_FOLDER = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'documents');
const DOCUMENTS_FOLDER_PATH = 'C:\\MdxTest\\documents';
/** The size the desktop app opens its first window at. */
const WINDOW_SIZE = { width: 1200, height: 800 };
const ACTION_TIMEOUT_MS = 10_000;
/** As long as the desktop specs give the app to start: a loaded machine can be slow to start it. */
const APP_START_TIMEOUT_MS = 30_000;
// The policy also refuses a handler that is only parsed, as the sanitizer does to remove it: once to
// check itself at start-up, and again for every hostile document.
const SANITIZER_SELF_CHECK_REFUSAL = 'script-src-attr inline unsafe()';

let sharedBrowser: Promise<Browser> | undefined;

/** The Edge already on the machine, which shares its engine with the app's web view. */
function browserOfThisWorker(): Promise<Browser> {
  sharedBrowser ??= chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
  return sharedBrowser;
}

export async function closeBrowserOfThisWorker(): Promise<void> {
  const browser = sharedBrowser;
  sharedBrowser = undefined;
  await (await browser)?.close();
}

export interface WebLaunchOptions {
  readonly documentFileNames?: readonly string[];
  /** Documents a spec writes itself, by file name; each opens after the fixtures. */
  readonly writtenDocuments?: Readonly<Record<string, string>>;
  /** Starts in this display language, as if it had been chosen in Settings. */
  readonly displayLanguage?: string;
  /** Starts with the documents folder already in the Explorer, as if the user had added it. */
  readonly showsDocumentsFolder?: boolean;
  /** Refusals the documents are meant to cause, written as `directive blocked sample`. */
  readonly expectedRefusals?: readonly string[];
}

interface SavedKinds {
  readonly workspaceKinds?: { readonly activeKindId: string };
}

export class WebApp {
  private constructor(
    readonly page: Page,
    private readonly context: BrowserContext,
    private readonly problems: readonly string[],
  ) {}

  static async launch(options: WebLaunchOptions = {}): Promise<WebApp> {
    const harnessUrl = inject('harnessUrl');
    const browser = await browserOfThisWorker();
    const context = await browser.newContext({ viewport: WINDOW_SIZE, locale: 'en-US' });
    context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    context.setDefaultNavigationTimeout(APP_START_TIMEOUT_MS);
    const problems: string[] = [];
    await refuseOtherOrigins(context, new URL(harnessUrl).origin, problems);
    await reportUnexpectedRefusals(context, options, problems);
    await context.addInitScript((seed: HarnessSeed) => {
      window.mdxHarnessSeed = seed;
    }, seedFor(options));
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await openStartedApp(page, harnessUrl).catch(async (error: unknown) => {
      await context.close();
      throw startFailureOf(error, problems);
    });
    return new WebApp(page, context, problems);
  }

  /** The title the app asks the system to give its window. */
  async windowTitle(): Promise<string> {
    return this.page.evaluate(() => window.mdxHarness?.windowTitle() ?? '');
  }

  /** The kind the saved state names as shown, once the app has saved one. */
  async savedActiveKindId(): Promise<string | undefined> {
    const state = await this.page.evaluate(() => window.mdxHarness?.savedState());
    return (state as SavedKinds | undefined)?.workspaceKinds?.activeKindId;
  }

  /** What the document holds now, saved by the app or written by the test; none if it was deleted. */
  async documentText(fileName: string): Promise<string | undefined> {
    return this.page.evaluate((path) => window.mdxHarness?.documentText(path), documentPathOf(fileName));
  }

  /** Writes a document as another program would; the app learns of it only through `reportChange`. */
  async writeDocument(fileName: string, text: string): Promise<void> {
    await this.page.evaluate(({ path, content }) => window.mdxHarness?.writeDocument(path, content), {
      path: documentPathOf(fileName),
      content: text,
    });
  }

  /** Tells the app, as its file watcher does, that a document changed on disk. */
  async reportChange(fileName: string): Promise<void> {
    await this.page.evaluate((path) => window.mdxHarness?.reportChange(path), documentPathOf(fileName));
  }

  async deleteDocument(fileName: string): Promise<void> {
    await this.page.evaluate((path) => window.mdxHarness?.deleteDocument(path), documentPathOf(fileName));
  }

  /**
   * Closes the page and fails the test if it threw, asked for anything outside the harness or did
   * anything the content security policy refuses.
   */
  async quit(): Promise<void> {
    // A round trip, so reports the page has already sent arrive before it closes.
    await this.page.evaluate(() => undefined).catch(() => undefined);
    await this.context.close();
    if (this.problems.length > 0) throw new Error(this.problems.join('\n'));
  }
}

async function openStartedApp(page: Page, harnessUrl: string): Promise<void> {
  await page.goto(harnessUrl);
  await page.locator('html[data-harness-started]').waitFor({ timeout: APP_START_TIMEOUT_MS });
}

/** What the page reported is usually why it did not start, so the failure says it. */
function startFailureOf(error: unknown, problems: readonly string[]): unknown {
  if (problems.length === 0) return error;
  const reason = error instanceof Error ? error.message : String(error);
  return new Error([reason, ...problems].join('\n'), { cause: error });
}

async function refuseOtherOrigins(context: BrowserContext, origin: string, problems: string[]) {
  await context.route(
    (url) => url.origin !== origin,
    async (route) => {
      problems.push(`request outside the harness: ${route.request().url()}`);
      await route.abort();
    },
  );
}

// The policy refuses a request before it can be routed, so the page itself has to report it.
async function reportUnexpectedRefusals(
  context: BrowserContext,
  { expectedRefusals = [] }: WebLaunchOptions,
  problems: string[],
) {
  const expected = new Set([SANITIZER_SELF_CHECK_REFUSAL, ...expectedRefusals]);
  await context.exposeFunction('mdxReportRefusal', (refusal: string) => {
    if (!expected.has(refusal)) problems.push(`refused by the content security policy: ${refusal}`);
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      void window.mdxReportRefusal?.(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
}

function seedFor(options: WebLaunchOptions): HarnessSeed {
  const { documentFileNames = [], writtenDocuments = {} } = options;
  const folderFileNames = options.showsDocumentsFolder ? readdirSync(FIXTURE_DOCUMENTS_FOLDER) : [];
  const documents = [
    ...[...folderFileNames, ...documentFileNames].map((name) => [name, fixtureText(name)] as const),
    ...Object.entries(writtenDocuments),
  ];
  const textByPath = Object.fromEntries(documents.map(([name, text]) => [documentPathOf(name), text]));
  const startupPaths = [...documentFileNames, ...Object.keys(writtenDocuments)].map(documentPathOf);
  return { textByPath, startupPaths, ...earlierLaunchOf(options, folderFileNames) };
}

function fixtureText(fileName: string): string {
  return readFileSync(join(FIXTURE_DOCUMENTS_FOLDER, fileName), 'utf8');
}

/** What an earlier launch left behind: nothing, unless the test asks for a language or a folder. */
function earlierLaunchOf({ displayLanguage }: WebLaunchOptions, folderFileNames: readonly string[]) {
  const hasFolder = folderFileNames.length > 0;
  if (!hasFolder && displayLanguage === undefined) return {};
  const explorerFolders = hasFolder ? [folderLocationOf(DOCUMENTS_FOLDER_PATH)] : [];
  const view = displayLanguage === undefined ? {} : { view: { language: displayLanguage } };
  return {
    savedState: savedStateWith({ explorerFolders, ...view }),
    documentsByFolder: { [DOCUMENTS_FOLDER_PATH]: folderFileNames.map(documentPathOf) },
  };
}

function documentPathOf(fileName: string): string {
  return `${DOCUMENTS_FOLDER_PATH}\\${fileName}`;
}

function folderLocationOf(displayPath: string) {
  const fileName = displayPath.split('\\').at(-1) ?? displayPath;
  return { canonicalKey: displayPath.toLowerCase(), displayPath, fileName };
}

function savedStateWith(parts: Readonly<Record<string, unknown>>): unknown {
  return {
    schemaVersion: 1,
    tabs: { tabs: [] },
    recentFiles: [],
    favourites: [],
    favouriteGroups: [],
    explorerFolders: [],
    ...parts,
  };
}
