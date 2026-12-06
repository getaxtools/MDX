import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KnownFolders, WorkspaceFileContents } from '@mdx/platform';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { inject } from 'vitest';
import {
  DEFAULT_NOTES_FOLDER,
  type ClipboardContents,
  type HarnessSeed,
  type ProtectedSectionStatus,
  type SeededNotesLocations,
  type SeededProtectedSection,
} from '../harness/HarnessSeed';
import { readSpecProjectFixture } from './readSpecProjectFixture';

const FIXTURE_DOCUMENTS_FOLDER = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'documents');
/** What the documents folder lists, in the order the Explorer shows it. */
const DOCUMENTS_FOLDER_FILE_NAMES = [
  'extended-syntax.md',
  'getting-started.md',
  'gfm-showcase.md',
  'math.md',
  'README.md',
  'release-notes.md',
  'script-in-document.md',
];
const DOCUMENTS_FOLDER_PATH = 'C:\\MdxTest\\documents';
/** The size the desktop app opens its first window at. */
const WINDOW_SIZE = { width: 1200, height: 800 };
const ACTION_TIMEOUT_MS = 10_000;
const DEFAULT_FAKE_CLOCK_START = new Date('2026-03-02T09:00:00Z');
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

/** The spec project folders of the fixtures that a launch can hold in the documents folder. */
export type SpecProjectFixture = 'change-based' | 'feature-numbered';

/** A workspace file of the documents folder that the app is started with. */
export interface WorkspaceFileOption {
  readonly fileName: string;
  readonly contents: unknown;
}

export interface WebLaunchOptions {
  readonly documentFileNames?: readonly string[];
  /** Fixture documents that exist in the documents folder without being opened at start-up. */
  readonly storedDocumentFileNames?: readonly string[];
  /** Documents a spec writes itself, by file name; each opens after the fixtures. */
  readonly writtenDocuments?: Readonly<Record<string, string>>;
  /** Starts in this display language, as if it had been chosen in Settings. */
  readonly displayLanguage?: string;
  /** Starts with the documents folder already in the Explorer, as if the user had added it. */
  readonly showsDocumentsFolder?: boolean;
  /** Starts with the documents folder among the favourites, as if the user had starred it. */
  readonly favouritesDocumentsFolder?: boolean;
  /** Refusals the documents are meant to cause, written as `directive blocked sample`. */
  readonly expectedRefusals?: readonly string[];
  /** The state an earlier launch saved, as the app finds it; none for a first launch. */
  readonly savedState?: unknown;
  /** Starts as under a contrast theme of the system, which replaces the colours a page asks for. */
  readonly forcedColors?: 'active' | 'none';
  readonly reducedMotion?: 'reduce' | 'no-preference';
  readonly colorScheme?: 'light' | 'dark';
  /** Starts with the first Notes workspace's protected section set up, as an earlier session left it. */
  readonly protectedSection?: {
    readonly password: string;
    readonly notes?: readonly { readonly title: string; readonly text: string }[];
    /** Whether the section is unlocked at start; it starts locked by default. */
    readonly isUnlocked?: boolean;
    readonly isRememberedOnThisPc?: boolean;
  };
  /** Starts with this workspace file, as if it had been double-clicked; the app asks before opening it. */
  readonly workspaceFile?: WorkspaceFileOption;
  /** Starts with this spec project folder of the fixtures as the contents of the documents folder. */
  readonly specProjectFixture?: SpecProjectFixture;
  /** Starts with the page's clock under the test's control; `advanceTime` moves it on. */
  readonly fakeClock?: { readonly startsAt?: Date };
  /** The time zone the page lives in, such as `Etc/GMT+8`; universal time when a fake clock is given, else the machine's. */
  readonly timezoneId?: string;
  /** Notes the first Notes workspace's folder already holds, by path inside it with `/` between the parts. */
  readonly notes?: Readonly<Record<string, string>>;
  /** The folders Windows names, which decide where a new Notes workspace suggests its folder. */
  readonly knownFolders?: KnownFolders;
  /** The folder the folder picker answers with, as the user chooses it; the user cancels it by default. */
  readonly pickedFolder?: string;
  /** The folder the picker for importing notes answers with; the user cancels it by default. */
  readonly pickedImportFolder?: string;
  /** Moves of the notes folder run until `finishNotesMove` lets them go on. */
  readonly holdsNotesMoves?: boolean;
}

/** What a restart opens at start-up, apart from the documents the app remembers. */
export type RestartOptions = Pick<
  WebLaunchOptions,
  'documentFileNames' | 'writtenDocuments' | 'workspaceFile'
> & {
  /** The first Notes workspace's folder is gone when the app starts again, as a removed drive is. */
  readonly notesFolderIsMissing?: boolean;
};

interface SavedLocation {
  readonly canonicalKey: string;
  readonly fileName: string;
}

/** The parts of the saved state the specs read. */
export interface SavedAppState {
  readonly tabs: {
    readonly tabs: readonly { readonly location: SavedLocation; readonly scrollRatio?: number }[];
    readonly activeKey?: string;
  };
  readonly favourites: readonly { readonly location: SavedLocation }[];
  readonly workspaceKinds?: { readonly enabledKindIds: readonly string[]; readonly activeKindId: string };
  readonly injectionIgnoreEntries?: readonly unknown[];
  readonly shortcutOverrides?: Readonly<Record<string, readonly string[]>>;
  readonly view?: {
    readonly wheelDock?: string;
    readonly collapsedExplorerSections?: readonly string[];
    readonly explorerSectionHeights?: Readonly<Record<string, number>>;
    readonly panelWidths?: Readonly<Record<string, number>>;
  };
}

export class WebApp {
  private constructor(
    readonly page: Page,
    private readonly started: {
      readonly context: BrowserContext;
      readonly problems: readonly string[];
      readonly requestedUrls: readonly string[];
      readonly harnessOrigin: string;
      readonly options: WebLaunchOptions;
    },
  ) {}

  static launch(options: WebLaunchOptions = {}): Promise<WebApp> {
    return WebApp.open(options, seedFor(options));
  }

  private static async open(options: WebLaunchOptions, seed: HarnessSeed): Promise<WebApp> {
    const harnessUrl = inject('harnessUrl');
    const browser = await browserOfThisWorker();
    const { forcedColors, reducedMotion, colorScheme } = options;
    const timezoneId = options.timezoneId ?? (options.fakeClock ? 'UTC' : undefined);
    const context = await browser.newContext({
      viewport: WINDOW_SIZE,
      locale: 'en-US',
      ...(timezoneId && { timezoneId }),
      ...(forcedColors && { forcedColors }),
      ...(reducedMotion && { reducedMotion }),
      ...(colorScheme && { colorScheme }),
    });
    context.setDefaultTimeout(ACTION_TIMEOUT_MS);
    context.setDefaultNavigationTimeout(APP_START_TIMEOUT_MS);
    const problems: string[] = [];
    const requestedUrls: string[] = [];
    context.on('request', (request) => requestedUrls.push(request.url()));
    await refuseOtherOrigins(context, new URL(harnessUrl).origin, problems);
    await reportUnexpectedRefusals(context, options, problems);
    await context.addInitScript((seed: HarnessSeed) => {
      window.mdxHarnessSeed = seed;
    }, seed);
    const page = await context.newPage();
    if (options.fakeClock)
      await page.clock.install({ time: options.fakeClock.startsAt ?? DEFAULT_FAKE_CLOCK_START });
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await openStartedApp(page, harnessUrl).catch(async (error: unknown) => {
      await context.close();
      throw startFailureOf(error, problems);
    });
    return new WebApp(page, {
      context,
      problems,
      requestedUrls,
      harnessOrigin: new URL(harnessUrl).origin,
      options,
    });
  }

  /** Every address the page has asked for since it started, the ones the harness refused included. */
  loadedUrls(): readonly string[] {
    return [...this.started.requestedUrls];
  }

  /** The requests to anything but the harness itself; the harness refuses them and fails the test. */
  loadedUrlsOutsideTheApp(): readonly string[] {
    const { requestedUrls, harnessOrigin } = this.started;
    return requestedUrls.filter((url) => /^https?:/.test(url) && new URL(url).origin !== harnessOrigin);
  }

  /** Moves the page's clock on, running every timer that falls due on the way; needs `fakeClock`. */
  async advanceTime(durationMs: number): Promise<void> {
    if (!this.started.options.fakeClock) throw new Error('The app was launched without a fake clock');
    await this.page.clock.runFor(durationMs);
  }

  /** The title the app asks the system to give its window. */
  async windowTitle(): Promise<string> {
    return this.page.evaluate(() => window.mdxHarness?.windowTitle() ?? '');
  }

  /**
   * Closes the app as the user would and starts it again on what it saved: the state, every document
   * and folder, and the workspaces. Documents opened from the command line are the only new input.
   */
  async restart(startWith: RestartOptions = {}): Promise<WebApp> {
    const remembered = await this.page.evaluate(() => window.mdxHarness?.seedForRestart());
    if (!remembered) throw new Error('The page has no harness to restart from');
    await this.quit();
    return WebApp.open(this.started.options, withStartupDocuments(remembered, startWith));
  }

  /** What the first Notes workspace's protected section is now: set up or not, locked or not. */
  async protectedSectionStatus(): Promise<ProtectedSectionStatus> {
    const status = await this.page.evaluate(() => window.mdxHarness?.protectedSectionStatus());
    if (!status) throw new Error('The page has no harness to read the protected section from');
    return status;
  }

  /** Unlocks the first Notes workspace's section with no input in the page; the app is not told. */
  async unlockProtectedSectionWithoutInput(password: string): Promise<void> {
    await this.page.evaluate((word) => window.mdxHarness?.unlockProtectedSection(word), password);
  }

  /** The state the app has saved so far, as a restarted app would read it. */
  async savedState(): Promise<SavedAppState | undefined> {
    return (await this.page.evaluate(() => window.mdxHarness?.savedState())) as SavedAppState | undefined;
  }

  /** The kind the saved state names as shown, once the app has saved one. */
  async savedActiveKindId(): Promise<string | undefined> {
    return (await this.savedState())?.workspaceKinds?.activeKindId;
  }

  /** What the document holds now, saved by the app or written by the test; none if it was deleted. */
  async documentText(fileName: string): Promise<string | undefined> {
    return this.page.evaluate((path) => window.mdxHarness?.documentText(path), documentPathOf(fileName));
  }

  /** What a note holds now, by its path inside the Notes folder; none if there is no such note. */
  async noteText(notePath: string): Promise<string | undefined> {
    return this.page.evaluate((path) => window.mdxHarness?.documentText(path), notePathOf(notePath));
  }

  /** Hands the running app a workspace file, as a double-click in Windows does; the app asks before opening it. */
  async openWorkspaceFileWhileRunning(workspaceFile: WorkspaceFileOption): Promise<void> {
    await this.page.evaluate(
      (file) => window.mdxHarness?.openWorkspaceFile(file),
      workspaceFileContentsOf(workspaceFile),
    );
  }

  /** How often the app asked for a folder to import notes from. */
  async notesImportPickCount(): Promise<number> {
    return (await this.page.evaluate(() => window.mdxHarness?.notesImportPickCount())) ?? 0;
  }

  /** The folders the app was asked to import notes from, in order. */
  async notesImportSources(): Promise<string[]> {
    return (await this.page.evaluate(() => window.mdxHarness?.notesImportSources())) ?? [];
  }

  /** Lets a held move of the notes folder go on, as the copy of the last file finishing would. */
  async finishNotesMove(): Promise<void> {
    await this.page.evaluate(() => window.mdxHarness?.finishNotesMove());
  }

  /** What the app asked of the notes moves, in order: the step and what it was asked about. */
  async notesMoveCalls(): Promise<string[]> {
    return (await this.page.evaluate(() => window.mdxHarness?.notesMoveCalls())) ?? [];
  }

  /** Makes the first Notes workspace's folder reachable again; Try Again then shows its notes. */
  async bringNotesFolderBack(): Promise<void> {
    await this.page.evaluate(() => window.mdxHarness?.bringNotesFolderBack());
  }

  /** The notes of the first Notes workspace's folder, by their paths in it with `/` between the parts. */
  async notePaths(): Promise<string[]> {
    const paths = (await this.page.evaluate(() => window.mdxHarness?.notePaths())) ?? [];
    return paths.map((path) => path.slice(DEFAULT_NOTES_FOLDER.length + 1).replaceAll('\\', '/'));
  }

  /** Writes a note that exists as another program would; the app learns of it only through `reportNoteChange`. */
  async writeNote(notePath: string, text: string): Promise<void> {
    await this.page.evaluate(({ path, content }) => window.mdxHarness?.writeNote(path, content), {
      path: notePathOf(notePath),
      content: text,
    });
  }

  /** Tells the app, as its notes index does, that a note changed on disk. */
  async reportNoteChange(notePath: string): Promise<void> {
    await this.page.evaluate((path) => window.mdxHarness?.reportNoteChange(path), notePathOf(notePath));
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

  /** Makes the documents folder list these documents, as another program adding or removing files would. */
  async setDocumentsFolderContents(fileNames: readonly string[]): Promise<void> {
    await this.page.evaluate(({ folder, paths }) => window.mdxHarness?.setFolderDocuments(folder, paths), {
      folder: DOCUMENTS_FOLDER_PATH,
      paths: fileNames.map(documentPathOf),
    });
  }

  /** Tells the app, as the folder watcher does, that the documents folder changed on disk. */
  async reportDocumentsFolderChange(): Promise<void> {
    await this.page.evaluate(
      (folder) => window.mdxHarness?.reportFolderChange(folder),
      DOCUMENTS_FOLDER_PATH,
    );
  }

  /** Writes a file of the spec project as another program would; the app learns of it only through `reportSpecProjectChange`. */
  async writeSpecProjectFile(relativePath: string, text: string): Promise<void> {
    await this.page.evaluate(
      ({ root, path, content }) => window.mdxHarness?.writeSpecProjectFile(root, path, content),
      { root: DOCUMENTS_FOLDER_PATH, path: relativePath, content: text },
    );
  }

  /** Tells the app, as its project watcher does, that the spec project changed on disk. */
  async reportSpecProjectChange(): Promise<void> {
    await this.page.evaluate(
      (root) => window.mdxHarness?.reportSpecProjectChange(root),
      DOCUMENTS_FOLDER_PATH,
    );
  }

  /** Asks the running app to open documents, as a second launch of the program would. */
  async requestDocuments(fileNames: readonly string[]): Promise<void> {
    await this.page.evaluate(
      (paths) => window.mdxHarness?.requestDocuments(paths),
      fileNames.map(documentPathOf),
    );
  }

  /** Asks the app, as another window does, to show a workspace it holds and to open documents in it. */
  async askToShowWorkspace(workspaceName: string, fileNames: readonly string[] = []): Promise<void> {
    const isKnown = await this.page.evaluate(
      ({ name, paths }) => window.mdxHarness?.askToShowWorkspace(name, paths),
      { name: workspaceName, paths: fileNames.map(documentPathOf) },
    );
    if (!isKnown) throw new Error(`The app holds no workspace named ${workspaceName}`);
  }

  /** What the system clipboard holds now, as the app left it or as the test put it. */
  async clipboard(): Promise<ClipboardContents> {
    const contents = await this.page.evaluate(() => window.mdxHarness?.clipboard());
    if (!contents) throw new Error('The page has no harness to read the clipboard from');
    return contents;
  }

  /** What the page last put on the browser's own clipboard, which is what a code block's Copy button uses. */
  async browserClipboardText(): Promise<string> {
    const { context, harnessOrigin } = this.started;
    await context.grantPermissions(['clipboard-read'], { origin: harnessOrigin });
    return this.page.evaluate(() => navigator.clipboard.readText());
  }

  /** Puts text or HTML on the clipboard as another program would. */
  async setClipboard(contents: Partial<ClipboardContents>): Promise<void> {
    await this.page.evaluate((put) => window.mdxHarness?.setClipboard(put), contents);
  }

  /**
   * Closes the page and fails the test if it threw, asked for anything outside the harness or did
   * anything the content security policy refuses.
   */
  async quit(): Promise<void> {
    // A round trip, so reports the page has already sent arrive before it closes.
    await this.page.evaluate(() => undefined).catch(() => undefined);
    const { context, problems } = this.started;
    await context.close();
    if (problems.length > 0) throw new Error(problems.join('\n'));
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
  const { documentFileNames = [], storedDocumentFileNames = [], writtenDocuments = {} } = options;
  const hasFolder = options.showsDocumentsFolder === true || options.favouritesDocumentsFolder === true;
  const folderFileNames = hasFolder ? DOCUMENTS_FOLDER_FILE_NAMES : [];
  const documents = [
    ...[...folderFileNames, ...storedDocumentFileNames, ...documentFileNames].map(
      (name) => [name, fixtureText(name)] as const,
    ),
    ...Object.entries(writtenDocuments),
  ];
  const textByPath = Object.fromEntries(documents.map(([name, text]) => [documentPathOf(name), text]));
  const startupPaths = [...documentFileNames, ...Object.keys(writtenDocuments)].map(documentPathOf);
  const earlier = earlierLaunchOf(options, folderFileNames);
  const savedState = options.savedState ?? ('savedState' in earlier ? earlier.savedState : undefined);
  return {
    textByPath,
    startupPaths,
    ...earlier,
    ...(savedState === undefined ? {} : { savedState }),
    ...(options.protectedSection
      ? { protectedSections: [protectedSectionOf(options.protectedSection)] }
      : {}),
    ...startupWorkspaceFileOf(options.workspaceFile),
    ...specProjectsOf(options.specProjectFixture),
    ...notesSeedOf(options),
  };
}

function notesSeedOf(options: WebLaunchOptions) {
  return {
    ...notesOf(options.notes),
    ...knownFoldersOf(options.knownFolders),
    ...(options.pickedFolder === undefined ? {} : { pickedFolder: options.pickedFolder }),
    ...(options.pickedImportFolder === undefined ? {} : { pickedImportFolder: options.pickedImportFolder }),
    ...(options.holdsNotesMoves ? { holdsNotesMoves: true } : {}),
  };
}

function knownFoldersOf(knownFolders: KnownFolders | undefined) {
  if (!knownFolders) return {};
  return { notesLocations: { existingLocationIds: {}, missingPaths: [], knownFolders } };
}

function notesOf(notes: WebLaunchOptions['notes']) {
  if (!notes) return {};
  const noteFiles = Object.fromEntries(Object.entries(notes).map(([path, text]) => [notePathOf(path), text]));
  return { noteFiles };
}

function specProjectsOf(fixtureName: SpecProjectFixture | undefined) {
  if (!fixtureName) return {};
  return { specProjects: { [DOCUMENTS_FOLDER_PATH]: { files: readSpecProjectFixture(fixtureName) } } };
}

function startupWorkspaceFileOf(workspaceFile: WorkspaceFileOption | undefined) {
  return workspaceFile ? { startupWorkspaceFile: workspaceFileContentsOf(workspaceFile) } : {};
}

function workspaceFileContentsOf({ fileName, contents }: WorkspaceFileOption): WorkspaceFileContents {
  const text = typeof contents === 'string' ? contents : JSON.stringify(contents);
  return { path: documentPathOf(fileName), folder: DOCUMENTS_FOLDER_PATH, text };
}

function protectedSectionOf({
  password,
  notes = [],
  isUnlocked = false,
  isRememberedOnThisPc = false,
}: NonNullable<WebLaunchOptions['protectedSection']>): SeededProtectedSection {
  return { location: DEFAULT_NOTES_FOLDER, password, notes, isUnlocked, isRememberedOnThisPc };
}

function withStartupDocuments(
  remembered: HarnessSeed,
  { documentFileNames = [], writtenDocuments = {}, workspaceFile, notesFolderIsMissing }: RestartOptions,
): HarnessSeed {
  const texts = [
    ...documentFileNames.map((name) => [name, fixtureText(name)] as const),
    ...Object.entries(writtenDocuments),
  ];
  return {
    ...remembered,
    textByPath: {
      ...remembered.textByPath,
      ...Object.fromEntries(texts.map(([name, text]) => [documentPathOf(name), text])),
    },
    startupPaths: texts.map(([name]) => documentPathOf(name)),
    ...startupWorkspaceFileOf(workspaceFile),
    ...(notesFolderIsMissing ? { notesLocations: withNotesFolderMissing(remembered.notesLocations) } : {}),
  };
}

function withNotesFolderMissing(notesLocations: SeededNotesLocations | undefined): SeededNotesLocations {
  const known = notesLocations ?? { existingLocationIds: {}, missingPaths: [] };
  return { ...known, missingPaths: [...known.missingPaths, DEFAULT_NOTES_FOLDER.toLowerCase()] };
}

function fixtureText(fileName: string): string {
  return readFileSync(join(FIXTURE_DOCUMENTS_FOLDER, fileName), 'utf8');
}

/** What an earlier launch left behind: nothing, unless the test asks for a language or a folder. */
function earlierLaunchOf(
  { displayLanguage, showsDocumentsFolder, favouritesDocumentsFolder }: WebLaunchOptions,
  folderFileNames: readonly string[],
) {
  const hasFolder = folderFileNames.length > 0;
  if (!hasFolder && displayLanguage === undefined) return {};
  const folder = folderLocationOf(DOCUMENTS_FOLDER_PATH);
  const explorerFolders = showsDocumentsFolder ? [folder] : [];
  const favourites = favouritesDocumentsFolder ? [{ location: folder, kind: 'folder' }] : [];
  const view = displayLanguage === undefined ? {} : { view: { language: displayLanguage } };
  return {
    savedState: savedStateWith({ explorerFolders, favourites, ...view }),
    documentsByFolder: { [DOCUMENTS_FOLDER_PATH]: folderFileNames.map(documentPathOf) },
  };
}

function notePathOf(notePath: string): string {
  return `${DEFAULT_NOTES_FOLDER}\\${notePath.replaceAll('/', '\\')}`;
}

function documentPathOf(fileName: string): string {
  return `${DOCUMENTS_FOLDER_PATH}\\${fileName}`;
}

/** How a saved state names a document of the documents folder. */
export function savedLocationOf(fileName: string) {
  const displayPath = documentPathOf(fileName);
  return { canonicalKey: displayPath.toLowerCase(), displayPath, fileName };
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
