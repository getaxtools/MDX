import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator } from '@mdx/i18n';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { PromptInjectionPanelPage } from '../../pages/PromptInjectionPanelPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const NARROW_WINDOW_WIDTH_PX = 760;
const NARROWER_WINDOW_WIDTH_PX = 600;
const WINDOW_HEIGHT_PX = 800;
const WINDOW_SIZE_TOLERANCE_PX = 2;
const MINIMUM_TARGET_SIZE_PX = 24;
const STATUS_BAR = `footer[aria-label="${createTranslator().translate('statusBar.label')}"]`;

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
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['release-notes.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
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

  it('with the explorer shown does not scroll sideways', async () => {
    await resizeWindowTo(NARROW_WINDOW_WIDTH_PX);

    expect(await mainWindow.isExplorerVisible()).toBe(true);
    expect(await app.browser.execute(widthBeyondTheWindowPx)).toBe(0);
  });

  it('while editing wraps the status bar instead of scrolling sideways', async () => {
    const panel = new PromptInjectionPanelPage(app.browser);
    await resizeWindowTo(NARROWER_WINDOW_WIDTH_PX);
    await panel.runCheckFromCommandPalette();
    await panel.badge().waitForExist();

    await mainWindow.openEditor();

    expect(await app.browser.execute(widthBeyondTheWindowPx)).toBe(0);
    expect(await app.browser.execute(isLastStatusBarButtonOnALowerRow, STATUS_BAR)).toBe(true);
    expect(await app.browser.execute(shortestStatusBarButtonPx, STATUS_BAR)).toBeGreaterThanOrEqual(
      MINIMUM_TARGET_SIZE_PX,
    );
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });
});
