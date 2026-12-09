import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'pythagoras.md';
const WEB_PAGE_SAMPLE = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'fixtures',
  'clipboard',
  'synthetic-wikipedia-tex-annotation',
);

function sample(extension: string): string {
  return readFileSync(`${WEB_PAGE_SAMPLE}${extension}`, 'utf8').replace(/\n$/, '');
}

describe('pasting formulas', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Pythagoras\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Pythagoras');
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('pasting a web page formula inserts display math that renders, with no request', async () => {
    await mainWindow.pasteIntoFocusedElement({ text: sample('.txt'), html: sample('.html') });

    const notice = app.page.locator('.cm-formula-paste-notice');
    await notice.waitFor();
    expect(await notice.innerText()).toContain('Pasted as equation');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.pressShortcut('Ctrl+S');
    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe(`# Pythagoras\n\n${sample('.expected.md')}`);
    await mainWindow.pressShortcut('Ctrl+Home');
    await app.page
      .locator('[role="img"][aria-label="Formula a^{2}+b^{2}=c^{2}"] .katex')
      .waitFor({ state: 'attached' });

    expect(app.loadedUrlsOutsideTheApp()).toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
