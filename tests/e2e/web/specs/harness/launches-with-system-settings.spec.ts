import { afterEach, describe, expect, it } from 'vitest';
import type { Page } from 'playwright-core';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { waitForSystemHighlightFill } from '../../support/waitForSystemHighlightFill';
import { WebApp } from '../../support/WebApp';

const matches = (page: Page, query: string) => page.evaluate((media) => matchMedia(media).matches, query);

describe('launching the browser harness with system settings', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('asks for forced colours as a contrast theme of the system does', async () => {
    app = await WebApp.launch({ forcedColors: 'active' });

    expect(await matches(app.page, '(forced-colors: active)')).toBe(true);
  });

  it('shows the system highlight in a chosen option under forced colours', async () => {
    app = await WebApp.launch({ forcedColors: 'active', documentFileNames: ['release-notes.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForTabs(['release-notes.md']);

    await mainWindow.pressShortcut('Ctrl+Alt+W');

    await waitForSystemHighlightFill(app.page.locator('[role="option"][aria-selected="true"]'));
  });

  it('asks for reduced motion', async () => {
    app = await WebApp.launch({ reducedMotion: 'reduce' });

    expect(await matches(app.page, '(prefers-reduced-motion: reduce)')).toBe(true);
  });

  it('asks for the dark colour scheme', async () => {
    app = await WebApp.launch({ colorScheme: 'dark' });

    expect(await matches(app.page, '(prefers-color-scheme: dark)')).toBe(true);
  });

  it('keeps the system settings the app was launched with', async () => {
    app = await WebApp.launch({ reducedMotion: 'reduce' });
    await new WebMainWindowPage(app.page).waitForEmptyState();

    app = await app.restart();

    expect(await app.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  });

  it('leaves the system as it is when asked for nothing', async () => {
    app = await WebApp.launch();

    expect(await matches(app.page, '(forced-colors: active)')).toBe(false);
    expect(await matches(app.page, '(prefers-reduced-motion: reduce)')).toBe(false);
    expect(await matches(app.page, '(prefers-color-scheme: dark)')).toBe(false);
  });
});
