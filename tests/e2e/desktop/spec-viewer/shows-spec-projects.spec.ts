import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const FIXTURE_PROJECT_FOLDER = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'fixtures',
  'spec-projects',
  'ui',
  'change-based',
);
const WORKSPACE_FILE = 'plans.mdxworkspace';
const SECTION_TITLE = 'specViewer.sidebar.title';
const DASHBOARD_TAB = 'Dashboard - documents';
const CHANGE_TASKS = 'openspec/changes/add-pins/tasks.md';
const RELOAD_TIMEOUT_MS = 15_000;

interface OpenedWorkspace {
  readonly workspace: TestWorkspace;
  readonly app: DesktopApp;
  readonly mainWindow: MainWindowPage;
}

/** Copies the change-based fixture project into a new temporary folder and opens it as a Spec viewer workspace. */
async function openSpecWorkspace(): Promise<OpenedWorkspace> {
  const workspace = TestWorkspace.create();
  cpSync(FIXTURE_PROJECT_FOLDER, workspace.documentsFolder, { recursive: true });
  const file = { format: 'mdx-workspace', formatVersion: 1, name: 'Plans', kind: 'specViewer', roots: ['.'] };
  writeFileSync(workspace.documentPath(WORKSPACE_FILE), JSON.stringify(file));
  const app = await DesktopApp.launch({ workspace, documentFileNames: [WORKSPACE_FILE] });
  const mainWindow = new MainWindowPage(app.browser);
  const confirmation = app.browser.$(
    './/*[@role="dialog"][.//h2[normalize-space(.)="Open the workspace Plans?"]]',
  );
  await confirmation.waitForDisplayed();
  await confirmation.$('button=Turn On Spec viewer and Open').click();
  await app.browser.waitUntil(async () => (await mainWindow.windowTitle()) === 'Plans - MDX');
  return { workspace, app, mainWindow };
}

function dashboardRow(opened: OpenedWorkspace, name: string) {
  return opened.app.browser.$(`.//tr[th[normalize-space(.)="${name}"]]`);
}

async function rowText(opened: OpenedWorkspace, name: string): Promise<string> {
  return (await dashboardRow(opened, name).getText()).replace(/\s+/g, ' ');
}

describe('a Spec viewer workspace', () => {
  let opened: OpenedWorkspace;

  afterEach(async () => {
    await opened.app.quit();
    opened.workspace.remove();
  });

  describe('with a change-based project', () => {
    it('shows a ticked task on the dashboard and in the sidebar after another program saves it', async () => {
      opened = await openSpecWorkspace();
      const { app, mainWindow, workspace } = opened;
      await (await mainWindow.treeItem(SECTION_TITLE, 'Dashboard')).click();
      await mainWindow.waitForActiveTab(DASHBOARD_TAB);
      await dashboardRow(opened, 'add-pins').waitForExist();

      writeFileSync(
        workspace.documentPath(CHANGE_TASKS),
        '## 1. Pinning\n\n- [x] 1.1 Add the command\n- [x] 1.2 Keep pinned tabs first\n',
      );

      await app.browser.waitUntil(async () => (await rowText(opened, 'add-pins')).includes('2 of 2'), {
        timeout: RELOAD_TIMEOUT_MS,
      });
      expect(await (await mainWindow.treeItem(SECTION_TITLE, 'add-pins')).getAttribute('aria-label')).toBe(
        'add-pins, 2 of 2 tasks done',
      );
      expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    });
  });
});
