import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebSpecViewerPage } from '../../pages/WebSpecViewerPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type SpecProjectFixture } from '../../support/WebApp';

const WORKSPACE_FILE = {
  fileName: 'plans.mdxworkspace',
  contents: { format: 'mdx-workspace', formatVersion: 1, name: 'Plans', kind: 'specViewer', roots: ['.'] },
};
const DASHBOARD_TAB = 'Dashboard - documents';
const CHANGE_TASKS = 'openspec/changes/add-pins/tasks.md';

describe('a Spec viewer workspace', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let specViewer: WebSpecViewerPage;

  afterEach(async () => {
    await app.quit();
  });

  async function openSpecWorkspace(fixture: SpecProjectFixture): Promise<void> {
    app = await WebApp.launch({ workspaceFile: WORKSPACE_FILE, specProjectFixture: fixture });
    mainWindow = new WebMainWindowPage(app.page);
    specViewer = new WebSpecViewerPage(mainWindow);
    await specViewer.openWorkspaceFile('Plans');
    await expect.poll(() => app.windowTitle()).toBe('Plans - MDX');
  }

  describe('with a change-based project', () => {
    it('shows its spec projects in place of Folders, with task progress', async () => {
      await openSpecWorkspace('change-based');
      await specViewer.projectItem('add-pins').waitFor();

      expect(await specViewer.hasFoldersSection()).toBe(false);
      expect(await specViewer.projectItem('add-pins').getAttribute('aria-label')).toBe(
        'add-pins, 1 of 2 tasks done',
      );
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });

    it('opens the dashboard and a change page with its problems', async () => {
      await openSpecWorkspace('change-based');
      await specViewer.projectItem('Dashboard').click();
      await mainWindow.waitForActiveTab(DASHBOARD_TAB);
      await specViewer.dashboardRow('add-pins').waitFor();
      expect(await specViewer.dashboardRowText('add-pins')).toContain('1 of 2');
      expect(await findAccessibilityViolations(app.page)).toEqual([]);

      await specViewer.dashboardRow('add-pins').getByRole('button', { name: 'add-pins' }).click();

      await mainWindow.waitForActiveTab('Change: add-pins');
      await app.page
        .getByText('Requirement "Pin tabs" must include at least one scenario with text.', { exact: true })
        .waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });

    it('previews the spec after a change and labels the delta sections of the delta', async () => {
      await openSpecWorkspace('change-based');
      await specViewer.projectItem('add-pins').click();
      await mainWindow.waitForActiveTab('Change: add-pins');

      await app.page.getByRole('button', { name: 'Spec after this change: tabs' }).click();

      await mainWindow.waitForActiveTab('After add-pins: tabs');
      await app.page
        .locator('li', { hasText: 'Pin tabs' })
        .filter({ has: app.page.locator('span', { hasText: /^\s*Added\s*$/ }) })
        .waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);

      await mainWindow.activateTab('Change: add-pins');
      await app.page.getByRole('button', { name: 'Spec delta: tabs' }).click();
      await mainWindow.waitForActiveTab('spec.md');
      await app.page.locator('section.mdx-spec-delta-added[aria-label="Added"]').waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });

    it('shows a ticked task on the dashboard and in the sidebar after another program saves it', async () => {
      await openSpecWorkspace('change-based');
      await specViewer.projectItem('Dashboard').click();
      await mainWindow.waitForActiveTab(DASHBOARD_TAB);
      await specViewer.dashboardRow('add-pins').waitFor();

      await app.writeSpecProjectFile(
        CHANGE_TASKS,
        '## 1. Pinning\n\n- [x] 1.1 Add the command\n- [x] 1.2 Keep pinned tabs first\n',
      );
      await app.reportSpecProjectChange();

      await expect.poll(() => specViewer.dashboardRowText('add-pins')).toContain('2 of 2');
      expect(await specViewer.projectItem('add-pins').getAttribute('aria-label')).toBe(
        'add-pins, 2 of 2 tasks done',
      );
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });
  });

  describe('with a feature-numbered project', () => {
    it('opens a feature page and links the story labels of its tasks to the feature spec', async () => {
      await openSpecWorkspace('feature-numbered');
      await specViewer.projectItem('001-photo-albums').click();
      await mainWindow.waitForActiveTab('Feature: 001-photo-albums');
      await app.page.locator('article h1', { hasText: /^\s*001-photo-albums\s*$/ }).waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);

      await app.page.locator('article').getByRole('button', { name: 'Tasks', exact: true }).click();
      await mainWindow.waitForActiveTab('tasks.md');
      const storyLink = app.page
        .locator('a[data-mdx-link="document"]', { hasText: /^\s*\[US1\]\s*$/ })
        .first();
      await storyLink.waitFor();
      expect(await findAccessibilityViolations(app.page)).toEqual([]);

      await storyLink.click();

      await mainWindow.waitForActiveTab('spec.md');
      expect(await findAccessibilityViolations(app.page)).toEqual([]);
    });
  });
});
