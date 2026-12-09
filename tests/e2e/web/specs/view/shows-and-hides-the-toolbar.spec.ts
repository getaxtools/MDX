import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const translator = createTranslator();

describe('showing and hiding the toolbar', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');
  });

  afterEach(async () => {
    await app.quit();
  });

  function toolbar() {
    return app.page.getByRole('toolbar', { name: translator.translate('toolbar.label') });
  }

  it('hides the toolbar with Ctrl+F1, keeps the breadcrumbs and shows it again', async () => {
    await mainWindow.pressShortcut('Ctrl+F1');

    await toolbar().waitFor({ state: 'detached' });
    expect(
      await app.page.getByRole('navigation', { name: translator.translate('breadcrumbs.label') }).count(),
    ).toBe(1);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+F1');

    await toolbar().waitFor();
  });

  function focusedElementName() {
    return app.page.evaluate(() => document.activeElement?.tagName);
  }

  it('moves focus to the document when the toolbar is hidden with focus in it', async () => {
    await toolbar()
      .getByRole('button', { name: translator.translate('toolbar.open') })
      .focus();

    await mainWindow.pressShortcut('Ctrl+F1');

    await expect.poll(focusedElementName).toBe('MAIN');
  });

  it('moves focus to the document when the toolbar is hidden from its menu with the keyboard', async () => {
    await toolbar()
      .getByRole('button', { name: translator.translate('toolbar.open') })
      .focus();
    await mainWindow.pressShortcut('Shift+F10');
    const hide = app.page.getByRole('menuitem', { name: translator.translate('toolbar.hide') });
    await hide.waitFor();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await mainWindow.pressShortcut('Enter');

    await toolbar().waitFor({ state: 'detached' });
    await expect.poll(focusedElementName).toBe('MAIN');
  });

  it('keeps no empty strip above the start page once the toolbar is hidden', async () => {
    await mainWindow.pressShortcut('Ctrl+F1');
    await mainWindow.closeTab('getting-started.md');
    await mainWindow.waitForTabs([]);

    expect(await app.page.locator('.document-header').count()).toBe(0);
  });

  it('hides the toolbar from its own menu, and the palette brings it back', async () => {
    await toolbar().click({ button: 'right', position: { x: 2, y: 2 } });
    await app.page.getByRole('menuitem', { name: translator.translate('toolbar.hide') }).click();
    await toolbar().waitFor({ state: 'detached' });

    await mainWindow.runCommandFromPalette(translator.translate('menu.view.toggleToolbar'), 'show toolbar');

    await toolbar().waitFor();
  });
});
