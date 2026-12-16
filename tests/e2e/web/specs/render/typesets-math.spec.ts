import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('math', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['math.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('typesets inline and display math with KaTeX under the app content security policy', async () => {
    await mainWindow.waitForRenderedElement('.mdx-math-display .katex-display');

    expect(await mainWindow.renderedElements('.mdx-math-inline .katex').count()).toBe(1);
  });

  it('shows a Mermaid diagram as its source', async () => {
    const codeBlocks = await mainWindow.renderedTexts('pre code');

    expect(codeBlocks.join('\n')).toContain('Draft --> Review --> Published');
  });
});
