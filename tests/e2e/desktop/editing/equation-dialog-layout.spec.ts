import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const DOCUMENT = 'layout.md';
const EQUATION_DIALOG = '[role="dialog"][aria-labelledby="equation-dialog-title"]';
const EDITOR_TEXT_BOX = '[role="textbox"][aria-label^="Source of"]';
const THEMES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'highContrast', label: 'High Contrast' },
] as const;
const WIDE_WINDOW_WIDTH_PX = 1280;
const NARROW_WINDOW_WIDTH_PX = 600;
const WINDOW_HEIGHT_PX = 800;
const WINDOW_SIZE_TOLERANCE_PX = 2;

type Theme = (typeof THEMES)[number];

interface EquationDialogLayout {
  readonly sourceTop: number;
  readonly sourceBottom: number;
  readonly previewTop: number;
  readonly isInsideTheWindow: boolean;
  readonly scrollsSideways: boolean;
  readonly isFooterHintShown: boolean;
}

function measureEquationDialog(): EquationDialogLayout {
  const dialog = document.querySelector<HTMLElement>(
    '[role="dialog"][aria-labelledby="equation-dialog-title"]',
  );
  if (!dialog) throw new Error('the equation dialog is not shown');
  const source = dialog.querySelector('#equation-panel-tex');
  const preview = dialog.querySelector('[role="group"][aria-label="Preview"]');
  if (!source || !preview) throw new Error('the equation dialog has no source or preview');
  const footerHint = [...dialog.querySelectorAll('p')].find(
    (paragraph) => paragraph.textContent.trim() === 'Ctrl+Enter to insert',
  );
  const dialogBox = dialog.getBoundingClientRect();
  const sourceBox = source.getBoundingClientRect();
  const root = document.documentElement;
  return {
    sourceTop: Math.round(sourceBox.top),
    sourceBottom: Math.round(sourceBox.bottom),
    previewTop: Math.round(preview.getBoundingClientRect().top),
    isInsideTheWindow:
      dialogBox.left >= 0 &&
      dialogBox.top >= 0 &&
      dialogBox.right <= root.clientWidth &&
      dialogBox.bottom <= root.clientHeight,
    scrollsSideways: dialog.scrollWidth > dialog.clientWidth || root.scrollWidth > root.clientWidth,
    isFooterHintShown: footerHint !== undefined && footerHint.getBoundingClientRect().height > 0,
  };
}

describe('the equation dialog layout', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(DOCUMENT), '# Layout\n\n');
    app = await DesktopApp.launch({ workspace, documentFileNames: [DOCUMENT] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForDocumentHeading('Layout');
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  async function resizeWindowTo(widthPx: number): Promise<void> {
    await app.browser.setWindowSize(widthPx, WINDOW_HEIGHT_PX);
    await app.browser.waitUntil(
      async () => Math.abs((await app.browser.getWindowSize()).width - widthPx) <= WINDOW_SIZE_TOLERANCE_PX,
    );
  }

  async function chooseTheme(theme: Theme): Promise<void> {
    await mainWindow.searchInCommandPalette(`>theme ${theme.label.toLowerCase()}`);
    await mainWindow.waitForCommandPaletteOption(`Theme: ${theme.label}`);
    await mainWindow.pressShortcut('Enter');
    await app.browser.waitUntil(async () =>
      app.browser.execute((id) => document.documentElement.dataset.theme === id, theme.id),
    );
  }

  async function openEquationDialogIn(theme: Theme): Promise<EquationDialogLayout> {
    await chooseTheme(theme);
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
    await mainWindow.pressShortcut('Ctrl+Shift+M');
    await app.browser.$(EQUATION_DIALOG).waitForDisplayed();
    return app.browser.execute(measureEquationDialog);
  }

  async function closeEquationDialogAndStopEditing(): Promise<void> {
    await mainWindow.pressShortcut('Escape');
    await app.browser.$(EQUATION_DIALOG).waitForExist({ reverse: true });
    await mainWindow.pressShortcut('Ctrl+E');
    await app.browser.$(EDITOR_TEXT_BOX).waitForExist({ reverse: true });
  }

  it('wide window shows the source and preview side by side in every theme', async () => {
    await resizeWindowTo(WIDE_WINDOW_WIDTH_PX);

    for (const theme of THEMES) {
      const layout = await openEquationDialogIn(theme);

      expect(layout.previewTop, theme.label).toBe(layout.sourceTop);
      expect(layout.isInsideTheWindow, theme.label).toBe(true);
      expect(layout.isFooterHintShown, theme.label).toBe(true);
      expect(layout.scrollsSideways, theme.label).toBe(false);
      expect(await findAccessibilityViolations(app.browser), theme.label).toEqual([]);
      await closeEquationDialogAndStopEditing();
    }
  });

  it('narrow window stacks the preview below the source and stays inside the window', async () => {
    await resizeWindowTo(NARROW_WINDOW_WIDTH_PX);

    for (const theme of THEMES) {
      const layout = await openEquationDialogIn(theme);

      expect(layout.previewTop, theme.label).toBeGreaterThanOrEqual(layout.sourceBottom);
      expect(layout.isInsideTheWindow, theme.label).toBe(true);
      expect(layout.scrollsSideways, theme.label).toBe(false);
      expect(await findAccessibilityViolations(app.browser), theme.label).toEqual([]);
      await closeEquationDialogAndStopEditing();
    }
  });
});
