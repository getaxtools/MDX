import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('scripts inside a document', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('never runs script tags or event handlers from the document', async () => {
    app = await WebApp.launch({
      documentFileNames: ['script-in-document.md'],
      expectedRefusals: ["script-src-attr inline document.title = 'handler ran'"],
    });
    const mainWindow = new WebMainWindowPage(app.page);

    await mainWindow.documentHeading();

    expect(await mainWindow.documentText()).toContain('Text after the scripts.');
    expect(await mainWindow.renderedElements('script').count()).toBe(0);
    expect(await mainWindow.renderedElements('[onerror]').count()).toBe(0);
    // The fixture's script and handler would both retitle the page.
    expect(await app.page.title()).toBe('MDX - Markdown Explorer');
    await expect.poll(() => app.windowTitle()).toBe('script-in-document.md - Default - MDX');
  });
});
