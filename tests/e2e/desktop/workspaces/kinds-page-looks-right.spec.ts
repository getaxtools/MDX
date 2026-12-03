import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { WorkspaceKindsPage } from '../../pages/WorkspaceKindsPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const THEMES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'highContrast', label: 'High Contrast' },
] as const;

type Theme = (typeof THEMES)[number];

const WIDE_WINDOW_WIDTH_PX = 1280;
const NARROW_WINDOW_WIDTH_PX = 760;
const WINDOW_HEIGHT_PX = 800;
const WINDOW_SIZE_TOLERANCE_PX = 2;
const DARK_SURFACE_MAX_LUMINANCE = 0.2;

interface CardLayout {
  readonly columnCount: number;
  readonly cardTops: readonly number[];
  readonly cardLefts: readonly number[];
  readonly scrollsSideways: boolean;
  readonly cardsWithOpenAndSwitchOnSeparateRows: number;
}

function measureCardLayout(): CardLayout {
  const page = document.querySelector<HTMLElement>('main[aria-labelledby="kinds-page-heading"]');
  const cards = page?.querySelector<HTMLElement>('ul');
  if (!page || !cards) throw new Error('the kinds page is not shown');
  const columns = getComputedStyle(cards).gridTemplateColumns.split(' ').filter(Boolean);
  const root = document.documentElement;
  const centreOf = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.top + box.height / 2;
  };
  const cardsWithOpenAndSwitchOnSeparateRows = [...cards.children].filter((card) => {
    const kindSwitch = card.querySelector('[role="switch"]');
    const openButton = [...card.querySelectorAll('button')].find((button) =>
      button.textContent.trim().startsWith('Open'),
    );
    return kindSwitch && openButton && Math.abs(centreOf(kindSwitch) - centreOf(openButton)) > 4;
  }).length;
  return {
    cardsWithOpenAndSwitchOnSeparateRows,
    columnCount: columns.length,
    cardTops: [...cards.children].map((card) => Math.round(card.getBoundingClientRect().top)),
    cardLefts: [...cards.children].map((card) => Math.round(card.getBoundingClientRect().left)),
    scrollsSideways: page.scrollWidth > page.clientWidth || root.scrollWidth > root.clientWidth,
  };
}

function cardSurfaceLuminance(): number {
  const card = document.querySelector('main[aria-labelledby="kinds-page-heading"] li');
  if (!card) throw new Error('no kind card is shown');
  const channels = (getComputedStyle(card).backgroundColor.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

describe('the workspace kinds page looks right', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let kindsPage: WorkspaceKindsPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['release-notes.md'] });
    mainWindow = new MainWindowPage(app.browser);
    kindsPage = new WorkspaceKindsPage(app.browser, mainWindow);
    await mainWindow.waitForTabs(['release-notes.md']);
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

  async function hideExplorer(): Promise<void> {
    await mainWindow.searchInCommandPalette('>explorer');
    await mainWindow.waitForCommandPaletteOption('Explorer');
    await mainWindow.pressShortcut('Enter');
    await app.browser.waitUntil(async () => !(await mainWindow.isExplorerVisible()));
  }

  async function openKindsPageIn(theme: Theme): Promise<void> {
    await chooseTheme(theme);
    await kindsPage.openFromCommandPalette();
  }

  async function closeKindsPage(): Promise<void> {
    await mainWindow.pressShortcut('Escape');
    await kindsPage.waitUntilClosed();
  }

  it('dark theme and the other themes show the kinds page at 1280 px with no accessibility violation', async () => {
    await resizeWindowTo(WIDE_WINDOW_WIDTH_PX);

    for (const theme of THEMES) {
      await openKindsPageIn(theme);

      expect(await findAccessibilityViolations(app.browser), theme.label).toEqual([]);
      if (theme.id === 'dark') {
        expect(await app.browser.execute(cardSurfaceLuminance)).toBeLessThan(DARK_SURFACE_MAX_LUMINANCE);
      }
      await closeKindsPage();
    }
  });

  it('narrow window wraps the cards to two columns in reading order and scrolls only vertically', async () => {
    await resizeWindowTo(NARROW_WINDOW_WIDTH_PX);
    await hideExplorer();

    for (const theme of THEMES) {
      await openKindsPageIn(theme);
      const layout = await app.browser.execute(measureCardLayout);
      expect(layout.columnCount, theme.label).toBe(2);
      expect(layout.cardTops[0], theme.label).toBe(layout.cardTops[1]);
      expect(layout.cardLefts[0], theme.label).toBeLessThan(layout.cardLefts[1] ?? 0);
      expect(layout.cardTops[2], theme.label).toBeGreaterThan(layout.cardTops[1] ?? 0);
      expect(layout.scrollsSideways, theme.label).toBe(false);
      expect(layout.cardsWithOpenAndSwitchOnSeparateRows, theme.label).toBe(0);
      expect(await findAccessibilityViolations(app.browser), theme.label).toEqual([]);
      await closeKindsPage();
    }
  });

  it('narrow window with the explorer shown stacks the cards and scrolls only vertically', async () => {
    await resizeWindowTo(NARROW_WINDOW_WIDTH_PX);

    await openKindsPageIn(THEMES[0]);
    const layout = await app.browser.execute(measureCardLayout);

    expect(layout.columnCount).toBe(1);
    expect(layout.scrollsSideways).toBe(false);
    expect(layout.cardsWithOpenAndSwitchOnSeparateRows).toBe(0);
  });
});
