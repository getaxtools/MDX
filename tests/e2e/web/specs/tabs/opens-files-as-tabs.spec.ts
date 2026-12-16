import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

const TWO_DOCUMENTS = ['getting-started.md', 'release-notes.md'];

describe('opening files as tabs', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  async function launch(options: WebLaunchOptions = {}): Promise<void> {
    app = await WebApp.launch(options);
    mainWindow = new WebMainWindowPage(app.page);
  }

  afterEach(async () => {
    await app.quit();
  });

  it('shows the empty state when started without a document', async () => {
    await launch();

    const emptyStateText = await mainWindow.emptyStateText();

    expect(emptyStateText).toContain('Open a Markdown document');
    expect(await mainWindow.tabNames()).toEqual([]);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('opens every file from the command line in its own tab', async () => {
    await launch({ documentFileNames: TWO_DOCUMENTS });

    await mainWindow.waitForTabs(TWO_DOCUMENTS);

    expect(await mainWindow.activeTabName()).toBe('release-notes.md');
    expect(await mainWindow.documentHeading()).toBe('Release notes');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('shows the document of the tab the user selects', async () => {
    await launch({ documentFileNames: TWO_DOCUMENTS });
    await mainWindow.waitForTabs(TWO_DOCUMENTS);

    await mainWindow.activateTab('getting-started.md');

    await mainWindow.waitForActiveTab('getting-started.md');
    expect(await mainWindow.documentHeading()).toBe('Getting started');
  });

  it('fills the active tab with the system highlight in a contrast theme', async () => {
    await launch({ documentFileNames: TWO_DOCUMENTS, forcedColors: 'active' });
    await mainWindow.waitForActiveTab('release-notes.md');

    const systemColours = await app.page.evaluate(() => {
      const swatch = document.createElement('div');
      swatch.style.backgroundColor = 'Highlight';
      swatch.style.color = 'HighlightText';
      document.body.append(swatch);
      const { backgroundColor, color } = getComputedStyle(swatch);
      swatch.remove();
      return { highlight: backgroundColor, highlightText: color };
    });
    const tabFills = () =>
      app.page.evaluate(() => {
        const activeTabLabel = document.querySelector('[role="tab"][aria-selected="true"]');
        const otherTabLabel = document.querySelector('[role="tab"][aria-selected="false"]');
        if (!activeTabLabel?.parentElement || !otherTabLabel?.parentElement) {
          throw new Error('the tab strip does not show an active and an inactive tab');
        }
        return {
          activeTab: getComputedStyle(activeTabLabel.parentElement).backgroundColor,
          activeTabLabel: getComputedStyle(activeTabLabel).color,
          otherTab: getComputedStyle(otherTabLabel.parentElement).backgroundColor,
        };
      });

    await expect.poll(async () => (await tabFills()).activeTab).toBe(systemColours.highlight);
    const fills = await tabFills();
    expect(fills.activeTabLabel).toBe(systemColours.highlightText);
    expect(fills.otherTab).not.toBe(systemColours.highlight);
  });
});
