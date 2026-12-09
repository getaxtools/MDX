import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'probe.md';

describe('the document probe of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Probe\n\nFirst.\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Probe');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('reads the text of a document the test wrote at launch', async () => {
    expect(await app.documentText(DOCUMENT)).toBe('# Probe\n\nFirst.\n');
    expect(await app.documentText('absent.md')).toBeUndefined();
  });

  it('reads the text the app saved', async () => {
    await mainWindow.startEditing();
    await mainWindow.typeAtEndOfDocument('Added.');

    await mainWindow.pressShortcut('Ctrl+S');

    await mainWindow.waitForSavedTab(DOCUMENT);
    expect(await app.documentText(DOCUMENT)).toBe('# Probe\n\nFirst.\nAdded.');
  });

  it('shows a document written elsewhere only once the watcher reports the change', async () => {
    await app.writeDocument(DOCUMENT, '# Rewritten\n');
    expect(await mainWindow.documentHeading()).toBe('Probe');

    await app.reportChange(DOCUMENT);

    await mainWindow.waitForDocumentHeading('Rewritten');
    expect(await app.documentText(DOCUMENT)).toBe('# Rewritten\n');
  });

  it('forgets a deleted document', async () => {
    await app.deleteDocument(DOCUMENT);

    expect(await app.documentText(DOCUMENT)).toBeUndefined();
  });
});
