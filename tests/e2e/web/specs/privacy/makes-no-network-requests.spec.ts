import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const REMOTE_DOCUMENT = 'remote-content.md';

describe('privacy', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('says which remote images were not loaded', async () => {
    app = await WebApp.launch({
      writtenDocuments: {
        [REMOTE_DOCUMENT]: [
          '# Remote content',
          '',
          '![tracking pixel](https://example.com/pixel.png)',
          '',
          '<img src="https://example.com/inline.png" alt="inline">',
          '',
          '[a web link](https://example.com/page)',
        ].join('\n'),
      },
    });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Remote content');
    await mainWindow.waitForRenderedElement('.blocked-remote-image-reason');

    const notes = await mainWindow.renderedTexts('.blocked-remote-image-reason');

    expect(notes).toEqual([
      'Remote image not loaded: https://example.com/pixel.png',
      'Remote image not loaded: https://example.com/inline.png',
    ]);
    expect(app.loadedUrlsOutsideTheApp()).toEqual([]);
  });
});
