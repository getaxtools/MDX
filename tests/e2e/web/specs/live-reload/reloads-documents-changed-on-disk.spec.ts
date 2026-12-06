import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('documents changed by other programs', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('shows the new text of a background tab when it is activated', async () => {
    app = await WebApp.launch({ documentFileNames: ['README.md', 'math.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForActiveTab('math.md');

    await app.writeDocument('README.md', '# Changed in the background\n');
    await app.reportChange('README.md');
    await mainWindow.activateTab('README.md');

    await mainWindow.waitForDocumentHeading('Changed in the background');
  });

  it('keeps the scroll position when the document reloads', async () => {
    const paragraphs = Array.from({ length: 200 }, (_, index) => `Paragraph ${String(index + 1)}.`).join(
      '\n\n',
    );
    app = await WebApp.launch({ writtenDocuments: { 'long.md': `# Long\n\n${paragraphs}` } });
    const mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
    await mainWindow.scrollDocumentTo(0.5);
    await expect
      .poll(
        async () =>
          (await app.savedState())?.tabs.tabs.find((tab) => tab.location.fileName === 'long.md')
            ?.scrollRatio ?? 0,
      )
      .toBeGreaterThan(0.4);
    const scrollTopBefore = await mainWindow.documentScrollTop();
    expect(scrollTopBefore).toBeGreaterThan(0);

    await app.writeDocument('long.md', `# Long, revised\n\n${paragraphs}`);
    await app.reportChange('long.md');

    await mainWindow.waitForDocumentHeading('Long, revised');
    expect(Math.abs((await mainWindow.documentScrollTop()) - scrollTopBefore)).toBeLessThan(50);
  });
});
