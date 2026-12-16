import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const SECTION_COUNT = 60;

function longDocument(): string {
  const sections = Array.from(
    { length: SECTION_COUNT },
    (_, index) =>
      `## Section ${String(index + 1)}\n\nA paragraph of text for section ${String(index + 1)}.\n`,
  );
  return `# Long document\n\n${sections.join('\n')}`;
}

describe('the preview beside the editor', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { 'long.md': longDocument() } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Long document');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('opens the editor and the preview side by side with Ctrl+\\ and shows typed text in the preview', async () => {
    await mainWindow.pressShortcut('Ctrl+\\');
    await mainWindow.previewBesideEditor().waitFor();

    await mainWindow.typeAtEndOfDocument('Typed beside the preview.');

    await expect
      .poll(() => mainWindow.previewBesideEditor().innerText())
      .toContain('Typed beside the preview.');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('scrolls the preview along with the editor', async () => {
    await mainWindow.toolbarButton('toolbar.previewBeside').click();
    await mainWindow.previewBesideEditor().waitFor();

    // Scrolled again on every try: the editor puts itself back where the tab was once it has loaded.
    await expect
      .poll(
        () =>
          app.page.evaluate(() => {
            const editorScroller = document.querySelector('.cm-scroller');
            const preview = document.querySelector('section main');
            if (!editorScroller || !preview) return false;
            editorScroller.scrollTop = editorScroller.scrollHeight;
            editorScroller.dispatchEvent(new Event('scroll'));
            return preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 80;
          }),
        { message: 'The preview did not follow the editor to the end of the document' },
      )
      .toBe(true);
  });
});
