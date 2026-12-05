import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'layout.md';
const EQUATION_DIALOG = '[role="dialog"][aria-labelledby="equation-dialog-title"]';
const THEMES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'highContrast', label: 'High Contrast' },
] as const;
const WIDE_WINDOW_WIDTH_PX = 1280;
const NARROW_WINDOW_WIDTH_PX = 600;
const WINDOW_HEIGHT_PX = 800;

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
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Layout\n\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Layout');
  });

  afterEach(async () => {
    await app.quit();
  });

  async function resizeWindowTo(widthPx: number): Promise<void> {
    await app.page.setViewportSize({ width: widthPx, height: WINDOW_HEIGHT_PX });
  }

  async function openEquationDialogIn(theme: Theme): Promise<EquationDialogLayout> {
    await mainWindow.chooseTheme(theme.label, theme.id);
    await mainWindow.openEditor();
    await mainWindow.pressShortcut('Ctrl+End');
    await mainWindow.pressShortcut('Ctrl+Shift+M');
    await app.page.locator(EQUATION_DIALOG).waitFor();
    return app.page.evaluate(measureEquationDialog);
  }

  async function closeEquationDialogAndStopEditing(): Promise<void> {
    await mainWindow.pressShortcut('Escape');
    await app.page.locator(EQUATION_DIALOG).waitFor({ state: 'detached' });
    await mainWindow.pressShortcut('Ctrl+E');
    await mainWindow.editorTextBox().waitFor({ state: 'detached' });
  }

  it('wide window shows the source and preview side by side in every theme', async () => {
    await resizeWindowTo(WIDE_WINDOW_WIDTH_PX);

    for (const theme of THEMES) {
      const layout = await openEquationDialogIn(theme);

      expect(layout.previewTop, theme.label).toBe(layout.sourceTop);
      expect(layout.isInsideTheWindow, theme.label).toBe(true);
      expect(layout.isFooterHintShown, theme.label).toBe(true);
      expect(layout.scrollsSideways, theme.label).toBe(false);
      expect(await findAccessibilityViolations(app.page), theme.label).toEqual([]);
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
      expect(await findAccessibilityViolations(app.page), theme.label).toEqual([]);
      await closeEquationDialogAndStopEditing();
    }
  });
});
