import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { DesktopApp } from '../../support/DesktopApp';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { TestWorkspace } from '../../support/TestWorkspace';

describe('rendering GitHub-flavored Markdown', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({ workspace, documentFileNames: ['gfm-showcase.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('shows the encoding and line endings the app detected in the file', async () => {
    await app.quit();
    const text = '\uFEFF# Windows lines\r\n\r\nText.\r\n';
    writeFileSync(workspace.documentPath('windows-lines.md'), text, 'utf16le');
    app = await DesktopApp.launch({ workspace, documentFileNames: ['windows-lines.md'] });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.waitForDocumentHeading('Windows lines');

    await mainWindow.waitForStatusBarText('CRLF');
    await mainWindow.waitForStatusBarText('UTF-16LE');
  });

  it('meets WCAG 2.2 AA for a rendered document', async () => {
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });
});
