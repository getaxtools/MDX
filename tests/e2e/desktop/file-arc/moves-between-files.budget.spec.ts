import { writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { FileArcPage } from '../../pages/FileArcPage';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const ACTIVE_FILE = 'getting-started.md';
const LARGE_FOLDER_FILE_COUNT = 10_000;
const OPEN_BUDGET_MS = 100;
const HIDE_BUTTON = 'button[aria-label="Hide side bar"]';
const SHOW_BUTTON = 'button[aria-label="Show side bar"]';

describe('moving between files with the file arc, within budget', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('the arc opens quickly over a large folder', async () => {
    workspace = TestWorkspace.create();
    for (let index = 0; index < LARGE_FOLDER_FILE_COUNT; index += 1)
      writeFileSync(
        workspace.documentPath(`note-${String(index).padStart(5, '0')}.md`),
        `# Note ${String(index)}`,
      );
    workspace.saveDocumentsFolder({ inExplorer: true });
    app = await DesktopApp.launch({ workspace, documentFileNames: [ACTIVE_FILE] });
    const mainWindow = new MainWindowPage(app.browser);
    const fileArc = new FileArcPage(app.browser);
    await mainWindow.waitForActiveTab(ACTIVE_FILE);
    await mainWindow.waitForDocumentHeading('Getting started');
    await app.browser
      .$(`.//div[@role="treeitem"][contains(normalize-space(.), "${ACTIVE_FILE}")]`)
      .waitForExist();
    await app.browser.$(HIDE_BUTTON).click();
    await app.browser.$(SHOW_BUTTON).waitForDisplayed();

    await fileArc.holdControl();
    await fileArc.pressArrow('ArrowDown');
    await fileArc.waitForOpen();
    await fileArc.pressWithControl('Escape');
    await fileArc.waitForClosed();
    const secondOpenMs = await fileArc.timeToOpenMs();

    expect(secondOpenMs).toBeLessThan(OPEN_BUDGET_MS);
    await fileArc.pressWithControl('Escape');
    await fileArc.letGoOfControl();
  });
});
