import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebNotesPage } from '../../pages/WebNotesPage';
import { WebProtectedNotesPage } from '../../pages/WebProtectedNotesPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WorkspaceFileOption } from '../../support/WebApp';

const THEMES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'highContrast', label: 'High Contrast' },
] as const;

type Theme = (typeof THEMES)[number];

const WORKSPACE_FILE: WorkspaceFileOption = {
  fileName: 'handbook.mdxworkspace',
  contents: {
    format: 'mdx-workspace',
    formatVersion: 1,
    name: 'Handbook',
    kind: 'markdownViewer',
    roots: ['.'],
  },
};
const FRAME = '[aria-modal="true"][aria-labelledby]';
const EMPTY_FOLDER_TO_IMPORT = String.raw`D:\Empty folder`;
const ALL_THEMES_TIMEOUT_MS = 180_000;

interface OpeningContext {
  readonly app: WebApp;
  readonly mainWindow: WebMainWindowPage;
  readonly theme: Theme;
}

interface DialogOpening {
  readonly name: string;
  readonly open: (context: OpeningContext) => Promise<void>;
}

function isFocusInsideFrame(): boolean {
  const frame = document.querySelector('[aria-modal="true"][aria-labelledby]');
  return frame?.contains(document.activeElement) ?? false;
}

function commandOpening(name: string, search: string, option = name): DialogOpening {
  return { name, open: async ({ mainWindow }) => mainWindow.runCommandFromPalette(option, search) };
}

const DIALOGS: readonly DialogOpening[] = [
  commandOpening('About MDX', 'about'),
  { name: 'Keyboard Shortcuts', open: async ({ mainWindow }) => mainWindow.pressShortcut('F1') },
  commandOpening('Word goal', 'word goal', 'Set Word Goal'),
  { name: 'Settings', open: async ({ mainWindow }) => mainWindow.pressShortcut('Ctrl+,') },
  commandOpening('Paste Table from Excel', 'paste table', 'Paste Table from Excel…'),
  {
    name: 'Workspace file',
    open: async ({ app }) => app.openWorkspaceFileWhileRunning(WORKSPACE_FILE),
  },
  commandOpening('New workspace', 'new workspace', 'New Workspace…'),
  commandOpening('Rename workspace', 'rename workspace', 'Rename Workspace…'),
  commandOpening('Clear All Data question', 'clear all data', 'Clear All Data…'),
];

const NOTES_DIALOGS: readonly DialogOpening[] = [
  {
    name: 'Protect Notes',
    open: async ({ mainWindow }) => {
      await new WebProtectedNotesPage(mainWindow).startSetUp();
    },
  },
  {
    name: 'Trash',
    open: async ({ mainWindow }) => {
      await new WebNotesPage(mainWindow).openTrash();
    },
  },
  commandOpening('New Note from Template', 'new note from template', 'New Note from Template…'),
  commandOpening('Export All Notes', 'export all notes', 'Export All Notes…'),
];

function draftNoteName(theme: Theme): string {
  return `${theme.label} draft`;
}

async function renameLinkedDraft({ mainWindow, theme }: OpeningContext): Promise<void> {
  const notesPage = new WebNotesPage(mainWindow);
  await notesPage.noteRow(draftNoteName(theme)).click();
  await mainWindow.waitForBacklinksHeading('Linked from 1 note');
  await notesPage.renameNote(draftNoteName(theme), `${theme.label} plan`);
}

async function importEmptyFolderUntilReport({ app, mainWindow }: OpeningContext): Promise<void> {
  await mainWindow.runCommandFromPalette('Import Notes from a Folder…', 'import notes from a folder');
  const frame = app.page.locator(FRAME);
  await frame.waitFor();
  await frame.locator('progress').waitFor({ state: 'detached' });
}

const NOTES_ON_DISK_DIALOGS: readonly DialogOpening[] = [
  { name: 'Note Import report', open: importEmptyFolderUntilReport },
  { name: 'Note Link Updates', open: renameLinkedDraft },
];

describe('Dialogs share one frame', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  async function checkEachDialogInEachTheme(
    mainWindow: WebMainWindowPage,
    dialogs: readonly DialogOpening[],
  ): Promise<void> {
    for (const theme of THEMES) {
      await mainWindow.chooseTheme(theme.label, theme.id);
      for (const dialog of dialogs) {
        await dialog.open({ app, mainWindow, theme });
        const frame = app.page.locator(FRAME);
        await frame.waitFor();
        const close = frame.locator('header button[aria-label="Close"]');
        const context = `${dialog.name} in ${theme.label}`;

        expect(await close.getAttribute('title'), context).toBe('Close (Esc)');
        expect(await app.page.evaluate(isFocusInsideFrame), context).toBe(true);
        expect(await findAccessibilityViolations(app.page), context).toEqual([]);

        await mainWindow.pressShortcut('Escape');
        await frame.waitFor({ state: 'detached' });
      }
    }
  }

  it(
    'opens each dialog in light, dark and high contrast with a header close and no accessibility violations',
    async () => {
      app = await WebApp.launch();
      const mainWindow = new WebMainWindowPage(app.page);
      await mainWindow.waitForEmptyState();

      await checkEachDialogInEachTheme(mainWindow, DIALOGS);
    },
    ALL_THEMES_TIMEOUT_MS,
  );

  it(
    'opens each notes dialog in light, dark and high contrast with a header close and no accessibility violations',
    async () => {
      app = await WebApp.launch();
      const mainWindow = new WebMainWindowPage(app.page);
      await mainWindow.waitForEmptyState();
      await new WebNotesPage(mainWindow).createNotesWorkspace('Journal');

      await checkEachDialogInEachTheme(mainWindow, NOTES_DIALOGS);
    },
    ALL_THEMES_TIMEOUT_MS,
  );

  it(
    'opens the note import report and the link updates preview in light, dark and high contrast with a header close and no accessibility violations',
    async () => {
      const notes = Object.fromEntries(
        THEMES.flatMap((theme) => [
          [`${draftNoteName(theme)}.md`, `# ${draftNoteName(theme)}\n`],
          [`${theme.label} inbox.md`, `See [[${draftNoteName(theme)}]] today.\n`],
        ]),
      );
      app = await WebApp.launch({ notes, pickedImportFolder: EMPTY_FOLDER_TO_IMPORT });
      const mainWindow = new WebMainWindowPage(app.page);
      await mainWindow.waitForEmptyState();
      await new WebNotesPage(mainWindow).createNotesWorkspace('Journal', { holdsFiles: true });

      await checkEachDialogInEachTheme(mainWindow, NOTES_ON_DISK_DIALOGS);
    },
    ALL_THEMES_TIMEOUT_MS,
  );
});
