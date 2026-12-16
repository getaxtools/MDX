import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { GUIDE_ADDRESS, GUIDE_FIXTURE, WebDocumentPage } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const COPY_NAME = 'guide-copy.md';
const editorLabel = createTranslator().translate('editing.editorLabel', { fileName: 'guide.md' });

describe('a web document is read-only', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let webDocument: WebDocumentPage;
  let savedFile: string;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    const copiesFolder = join(workspace.rootFolder, 'copies');
    mkdirSync(copiesFolder);
    savedFile = join(copiesFolder, COPY_NAME);
    app = await DesktopApp.launch({ workspace, environment: { MDX_UI_TEST_SAVED_FILE: savedFile } });
    mainWindow = new MainWindowPage(app.browser);
    webDocument = new WebDocumentPage(app.browser, mainWindow);
    await mainWindow.emptyStateText();
    await webDocument.openFromPalette(GUIDE_ADDRESS);
    await mainWindow.waitForDocumentHeading('Guide');
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('answers an edit with a notice that offers to save a copy', async () => {
    await mainWindow.pressShortcut('Ctrl+E');

    await mainWindow.waitForNotice('webDocument.readOnlyEditAttempt', {});
    expect(await app.browser.$(`[role="textbox"][aria-label="${editorLabel}"]`).isExisting()).toBe(false);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('saves the fetched bytes as a copy that opens as an editable document', async () => {
    await mainWindow.pressShortcut('Ctrl+E');
    await mainWindow.waitForNotice('webDocument.readOnlyEditAttempt', {});

    await mainWindow.clickNoticeAction('webDocument.saveCopy');

    await webDocument.waitForNoticeStartingWith('Saved a copy to ');
    expect(readFileSync(savedFile)).toEqual(readFileSync(GUIDE_FIXTURE));
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await mainWindow.clickNoticeAction('webDocument.openCopy');

    await mainWindow.waitForActiveTab(COPY_NAME);
    await mainWindow.waitForDocumentHeading('Guide');
  });
});
