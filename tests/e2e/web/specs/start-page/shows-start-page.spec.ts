import { createTranslator } from '@mdx/i18n';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const translator = createTranslator();

describe('the start page', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('greets an empty window and starts a new document in the editor', async () => {
    app = await WebApp.launch();
    await app.page
      .getByRole('heading', { level: 1, name: translator.translate('startPage.title') })
      .waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await app.page
      .getByRole('main')
      .getByRole('button', { name: translator.translate('menu.file.newDocument') })
      .click();

    await app.page.locator('[role="textbox"][aria-label="Source of Untitled-1.md"]').waitFor();
  });

  it('reopens a recent file from the start page', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');
    await mainWindow.closeTab('getting-started.md');

    await app.page.getByRole('main').getByRole('button', { name: 'getting-started.md' }).click();

    await mainWindow.waitForTabs(['getting-started.md']);
  });
});
