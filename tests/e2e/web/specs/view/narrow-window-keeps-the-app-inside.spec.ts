import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const NARROW_WINDOW_WIDTH_PX = 760;
const NARROWER_WINDOW_WIDTH_PX = 600;
const WINDOW_HEIGHT_PX = 800;
const MINIMUM_TARGET_SIZE_PX = 24;
const translator = createTranslator();
const STATUS_BAR = `footer[aria-label="${translator.translate('statusBar.label')}"]`;

function widthBeyondTheWindowPx(): number {
  const root = document.documentElement;
  return root.scrollWidth - root.clientWidth;
}

function shortestStatusBarButtonPx(statusBarSelector: string): number {
  const buttons = [...document.querySelectorAll(`${statusBarSelector} button`)];
  if (buttons.length === 0) return 0;
  return Math.min(...buttons.map((button) => button.getBoundingClientRect().height));
}

function isLastStatusBarButtonOnALowerRow(statusBarSelector: string): boolean {
  const buttons = [...document.querySelectorAll(`${statusBarSelector} button`)];
  const first = buttons.at(0)?.getBoundingClientRect();
  const last = buttons.at(-1)?.getBoundingClientRect();
  return first !== undefined && last !== undefined && last.top >= first.bottom;
}

describe('a narrow window', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
  });

  async function resizeWindowTo(widthPx: number): Promise<void> {
    await app.page.setViewportSize({ width: widthPx, height: WINDOW_HEIGHT_PX });
  }

  it('with the explorer shown does not scroll sideways', async () => {
    await resizeWindowTo(NARROW_WINDOW_WIDTH_PX);

    expect(await mainWindow.isExplorerVisible()).toBe(true);
    expect(await app.page.evaluate(widthBeyondTheWindowPx)).toBe(0);
  });

  it('while editing wraps the status bar instead of scrolling sideways', async () => {
    await resizeWindowTo(NARROWER_WINDOW_WIDTH_PX);
    await mainWindow.runCommandFromPalette(translator.translate('promptInjection.command.check'));
    await app.page.locator('footer .injection-badge').waitFor();

    await mainWindow.openEditor();

    expect(await app.page.evaluate(widthBeyondTheWindowPx)).toBe(0);
    expect(await app.page.evaluate(isLastStatusBarButtonOnALowerRow, STATUS_BAR)).toBe(true);
    expect(await app.page.evaluate(shortestStatusBarButtonPx, STATUS_BAR)).toBeGreaterThanOrEqual(
      MINIMUM_TARGET_SIZE_PX,
    );
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
