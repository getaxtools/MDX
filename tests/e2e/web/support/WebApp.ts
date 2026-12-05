import { readFileSync } from 'node:fs';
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
  /** Refusals the documents are meant to cause, written as `directive blocked sample`. */
  readonly expectedRefusals?: readonly string[];
}

export class WebApp {
  private constructor(
    readonly page: Page,
    private readonly context: BrowserContext,
    private readonly problems: readonly string[],
  ) {}

  static async launch({
    documentFileNames = [],
    expectedRefusals = [],
  }: WebLaunchOptions = {}): Promise<WebApp> {
    const harnessUrl = inject('harnessUrl');
    const browser = await browserOfThisWorker();
    const context = await browser.newContext({ viewport: WINDOW_SIZE, locale: 'en-US' });
    context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    context.setDefaultNavigationTimeout(APP_START_TIMEOUT_MS);
    const problems: string[] = [];
    await refuseOtherOrigins(context, new URL(harnessUrl).origin, problems);
    const expected = new Set([SANITIZER_SELF_CHECK_REFUSAL, ...expectedRefusals]);
    await reportRefusalsByTheSecurityPolicy(context, (refusal) => {
      if (!expected.has(refusal)) problems.push(`refused by the content security policy: ${refusal}`);
    });
    await context.addInitScript((seed: HarnessSeed) => {
      window.mdxHarnessSeed = seed;
    }, seedFor(documentFileNames));
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await openStartedApp(page, harnessUrl).catch(async (error: unknown) => {
      await context.close();
      throw error;
    });
    return new WebApp(page, context, problems);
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
async function reportRefusalsByTheSecurityPolicy(context: BrowserContext, report: (refusal: string) => void) {
  await context.exposeFunction('mdxReportRefusal', report);
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      void window.mdxReportRefusal?.(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
}

function seedFor(documentFileNames: readonly string[]): HarnessSeed {
  const startupPaths = documentFileNames.map((fileName) => `${DOCUMENTS_FOLDER_PATH}\\${fileName}`);
  const textByPath = Object.fromEntries(
    documentFileNames.map((fileName) => [
      `${DOCUMENTS_FOLDER_PATH}\\${fileName}`,
      readFileSync(join(FIXTURE_DOCUMENTS_FOLDER, fileName), 'utf8'),
    ]),
  );
  return { textByPath, startupPaths };
}
