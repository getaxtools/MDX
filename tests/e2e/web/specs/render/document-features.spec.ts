import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const CODE_DOCUMENT = '# Code\n\n```js\nconst answer = 42;\n```\n';

describe('document features', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function open(options: Parameters<typeof WebApp.launch>[0]): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
  }

  it('shows front matter in a properties panel instead of the text', async () => {
    await open({ documentFileNames: ['gfm-showcase.md'] });

    const properties = app.page.locator('main details');
    await properties.locator('summary').click();

    expect(await properties.innerText()).toContain('GitHub-flavored Markdown showcase');
    expect(await mainWindow.documentText()).not.toContain('title: GitHub-flavored');
  });

  it('copies a code block with its copy button', async () => {
    await open({ writtenDocuments: { 'code.md': CODE_DOCUMENT } });

    const copyButton = app.page.locator('main pre button');
    await copyButton.click();

    await expect.poll(() => copyButton.innerText()).toBe('Copied');
    expect((await app.browserClipboardText()).trimEnd()).toBe('const answer = 42;');
  });

  it('highlights code with the language it is written in', async () => {
    await open({ writtenDocuments: { 'code.md': CODE_DOCUMENT } });

    await mainWindow.waitForRenderedElement('pre code span[style]');
  });
});
