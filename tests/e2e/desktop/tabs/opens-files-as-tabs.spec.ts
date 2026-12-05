import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { DevTools, devToolsBrowserArguments, freeDevToolsPort } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('opening files as tabs', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp | undefined;

  beforeEach(() => {
    workspace = TestWorkspace.create();
  });

  afterEach(async () => {
    await app?.quit();
    workspace.remove();
  });

  it('shows the empty state when started without a document', async () => {
    app = await DesktopApp.launch({ workspace });
    const mainWindow = new MainWindowPage(app.browser);

    const emptyStateText = await mainWindow.emptyStateText();

    expect(emptyStateText).toContain('Open a Markdown document');
    expect(await mainWindow.tabNames()).toEqual([]);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('opens every file from the command line in its own tab', async () => {
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['getting-started.md', 'release-notes.md'],
    });
    const mainWindow = new MainWindowPage(app.browser);

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);

    expect(await mainWindow.activeTabName()).toBe('release-notes.md');
    expect(await mainWindow.documentHeading()).toBe('Release notes');
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('shows the document of the tab the user selects', async () => {
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['getting-started.md', 'release-notes.md'],
    });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);

    await mainWindow.activateTab('getting-started.md');

    await mainWindow.waitForActiveTab('getting-started.md');
    expect(await mainWindow.documentHeading()).toBe('Getting started');
  });

  it('opens a file passed to a second launch in the running window', async () => {
    app = await DesktopApp.launch({ workspace, documentFileNames: ['getting-started.md'] });
    const mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForTabs(['getting-started.md']);

    await DesktopApp.launchSecondInstance({ workspace, documentFileNames: ['release-notes.md'] });

    await mainWindow.waitForTabs(['getting-started.md', 'release-notes.md']);
    expect(await mainWindow.activeTabName()).toBe('release-notes.md');
  });

  it('fills the active tab with the system highlight in a contrast theme', async () => {
    const port = await freeDevToolsPort();
    app = await DesktopApp.launch({
      workspace,
      documentFileNames: ['getting-started.md', 'release-notes.md'],
      environment: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: devToolsBrowserArguments(port) },
    });
    const mainWindow = new MainWindowPage(app.browser);
    const devTools = await DevTools.connect(port);
    try {
      await mainWindow.waitForActiveTab('release-notes.md');
      await devTools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'forced-colors', value: 'active' }],
      });

      const systemColours = await app.browser.execute(() => {
        const swatch = document.createElement('div');
        swatch.style.backgroundColor = 'Highlight';
        swatch.style.color = 'HighlightText';
        document.body.append(swatch);
        const { backgroundColor, color } = getComputedStyle(swatch);
        swatch.remove();
        return { highlight: backgroundColor, highlightText: color };
      });
      const tabFills = () =>
        app?.browser.execute(() => {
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

      await expect.poll(async () => (await tabFills())?.activeTab).toBe(systemColours.highlight);
      const fills = await tabFills();
      expect(fills?.activeTabLabel).toBe(systemColours.highlightText);
      expect(fills?.otherTab).not.toBe(systemColours.highlight);
    } finally {
      devTools.close();
    }
  });
});
