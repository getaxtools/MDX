import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('favourites', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('stars the active document from the toolbar and lists it in the sidebar', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['getting-started.md']);

    await mainWindow.toggleFavourite();

    await mainWindow.waitForFavourites(['getting-started.md']);
    expect(await mainWindow.isActiveTabFavourite()).toBe(true);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('stars and unstars the active document with Ctrl+D', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['getting-started.md']);

    await mainWindow.pressShortcut('Ctrl+D');
    await mainWindow.waitForFavourites(['getting-started.md']);
    await mainWindow.pressShortcut('Ctrl+D');

    await mainWindow.waitForFavourites([]);
    expect(await mainWindow.isActiveTabFavourite()).toBe(false);
  });

  it('opens a favourite from the sidebar after a restart', async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    const firstRun = new WebMainWindowPage(app.page);
    await firstRun.waitForTabs(['release-notes.md']);
    await firstRun.toggleFavourite();
    await firstRun.closeTab('release-notes.md');
    await expect
      .poll(async () => {
        const state = await app.savedState();
        return [state?.favourites.length, state?.tabs.tabs.length];
      })
      .toEqual([1, 0]);

    app = await app.restart();
    const secondRun = new WebMainWindowPage(app.page);
    await secondRun.waitForFavourites(['release-notes.md']);
    await secondRun.openFavourite('release-notes.md');

    await secondRun.waitForTabs(['release-notes.md']);
    expect(await secondRun.documentHeading()).toBe('Release notes');
  });
});
