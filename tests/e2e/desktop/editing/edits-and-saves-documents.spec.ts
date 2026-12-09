import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

const WINDOWS_DOCUMENT = 'windows.md';

describe('editing a document', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    writeFileSync(workspace.documentPath(WINDOWS_DOCUMENT), '# Title\r\n\r\nFirst line.\r\n');
    app = await DesktopApp.launch({ workspace, documentFileNames: [WINDOWS_DOCUMENT] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
    await mainWindow.startEditing();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('saves typed text with Ctrl+S and keeps the Windows line breaks', async () => {
    await mainWindow.typeAtEndOfDocument('Added line.');
    await mainWindow.waitForUnsavedTab(WINDOWS_DOCUMENT);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);

    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(WINDOWS_DOCUMENT);
    expect(readFileSync(workspace.documentPath(WINDOWS_DOCUMENT), 'utf8')).toBe(
      '# Title\r\n\r\nFirst line.\r\nAdded line.',
    );
  });
});
