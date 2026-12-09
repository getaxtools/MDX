import { createTranslator } from '@mdx/i18n';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

const translator = createTranslator();

describe('the command palette', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launch(options: WebLaunchOptions): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
  }

  async function launchWithReadme(): Promise<void> {
    await launch({ documentFileNames: ['README.md'] });
    await mainWindow.waitForDocumentHeading('Desktop UI test documents');
  }

  async function searchFor(search: string, optionName: string): Promise<void> {
    await mainWindow.pressShortcut('Ctrl+Shift+P');
    const palette = app.page.getByRole('dialog');
    await palette.getByRole('combobox').fill(search);
    await palette.getByRole('option', { name: optionName }).first().waitFor();
  }

  it('finds a document in an opened folder by name and opens it', async () => {
    await launch({ showsDocumentsFolder: true });
    await mainWindow.waitForExplorerFolderEntries('documents', [
      'extended-syntax.md',
      'getting-started.md',
      'gfm-showcase.md',
      'math.md',
      'README.md',
      'release-notes.md',
      'script-in-document.md',
    ]);

    await searchFor('relnot', 'release-notes.md');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Enter');

    await mainWindow.waitForActiveTab('release-notes.md');
  });

  it('runs a command typed after >', async () => {
    await launchWithReadme();

    await mainWindow.runCommandFromPalette(translator.translate('sidebar.label'), 'explorer');

    await expect.poll(() => mainWindow.isExplorerVisible()).toBe(false);
  });

  it('keeps the matched letters of the chosen command readable in the dark theme', async () => {
    await launchWithReadme();
    await mainWindow.chooseTheme('Dark', 'dark');

    await searchFor('>explorer', 'Explorer');

    expect(await app.page.locator('li[role="option"][aria-selected="true"] mark').count()).toBeGreaterThan(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('fills the chosen command with the system highlight in a contrast theme', async () => {
    await launchWithReadme();
    await app.page.emulateMedia({ forcedColors: 'active' });

    await searchFor('>explorer', 'Explorer');

    await waitForSystemHighlightFill(app.page.locator('li[role="option"][aria-selected="true"]'));
  });
});
