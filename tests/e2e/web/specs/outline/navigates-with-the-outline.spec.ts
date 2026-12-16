import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const SECTION_COUNT = 40;

/** A document long enough to scroll, with a table of contents written as GitHub-style links. */
function sectionsDocument(): string {
  const sections = Array.from(
    { length: SECTION_COUNT },
    (_, index) => `## Section ${String(index + 1)}\n\nText.\n`,
  ).join('\n');
  return `# Sections\n\n[Go to section 30](#section-30)\n\n${sections}`;
}

describe('navigating with the outline', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { 'sections.md': sectionsDocument() } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Sections');
  });

  afterEach(async () => {
    await app.quit();
  });

  async function waitForJumpToSection30(): Promise<void> {
    await expect.poll(() => mainWindow.focusedElementText()).toBe('Section 30');
    expect(await mainWindow.documentScrollTop()).toBeGreaterThan(0);
  }

  it('shows the outline in the side bar and jumps to a heading chosen there', async () => {
    await mainWindow.showOutline();

    await mainWindow.chooseOutlineHeading('Section 30');

    await waitForJumpToSection30();
    await mainWindow.waitForCurrentOutlineHeading('Section 30');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('keeps the current heading in the outline readable in the dark theme', async () => {
    await mainWindow.chooseTheme('Dark', 'dark');
    await mainWindow.showOutline();

    await mainWindow.chooseOutlineHeading('Section 30');

    await mainWindow.waitForCurrentOutlineHeading('Section 30');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('follows a GitHub-style link to a heading in the same document', async () => {
    await mainWindow.clickDocumentLink('Go to section 30');

    await waitForJumpToSection30();
  });

  it('moves the editor caret to a heading chosen in the outline while editing', async () => {
    await mainWindow.startEditing();
    await mainWindow.showOutline();

    await mainWindow.chooseOutlineHeading('Section 30');

    await expect
      .poll(async () => {
        const { scrollTop, hasFocus } = await mainWindow.editorState();
        return scrollTop > 0 && hasFocus;
      })
      .toBe(true);
    await mainWindow.waitForCurrentOutlineHeading('Section 30');
  });

  it('jumps to a heading in the source view', async () => {
    await mainWindow.pressShortcut('Ctrl+U');
    await mainWindow.showOutline();

    await mainWindow.chooseOutlineHeading('Section 30');

    await expect.poll(() => mainWindow.documentScrollTop()).toBeGreaterThan(0);
  });
});
