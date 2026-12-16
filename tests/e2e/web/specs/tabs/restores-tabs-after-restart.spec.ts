import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

describe('restoring tabs after a restart', () => {
  let app: WebApp;

  afterEach(async () => {
    await app.quit();
  });

  it('reopens the same tabs with the same active tab', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md', 'release-notes.md'] });
    const firstRun = new WebMainWindowPage(app.page);
    await firstRun.waitForTabs(['getting-started.md', 'release-notes.md']);
    await firstRun.activateTab('getting-started.md');
    await expect
      .poll(async () => {
        const tabs = (await app.savedState())?.tabs;
        return tabs?.tabs.find((tab) => tab.location.canonicalKey === tabs.activeKey)?.location.fileName;
      })
      .toBe('getting-started.md');

    app = await app.restart();
    const secondRun = new WebMainWindowPage(app.page);

    await secondRun.waitForTabs(['getting-started.md', 'release-notes.md']);
    expect(await secondRun.activeTabName()).toBe('getting-started.md');
    await secondRun.waitForDocumentHeading('Getting started');
  });

  it('starts empty when the saved tabs were all closed', async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    const firstRun = new WebMainWindowPage(app.page);
    await firstRun.waitForTabs(['getting-started.md']);
    await firstRun.closeTab('getting-started.md');
    await expect.poll(async () => (await app.savedState())?.tabs.tabs.length).toBe(0);

    app = await app.restart();
    const secondRun = new WebMainWindowPage(app.page);

    await secondRun.waitForEmptyState();
    expect(await secondRun.emptyStateText()).toContain('Open a Markdown document');
    expect(await secondRun.tabNames()).toEqual([]);
  });
});
