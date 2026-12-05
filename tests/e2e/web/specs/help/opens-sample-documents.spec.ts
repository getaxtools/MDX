import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('sample documents', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForEmptyState();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('opens the Math sample from the palette with its math typeset, and closes it without asking', async () => {
    await mainWindow.runCommandFromPalette('Open Sample: Math');

    await mainWindow.waitForDocumentHeading('Math');
    await mainWindow.renderedElements('.katex').first().waitFor();
    await mainWindow.waitForTabs(['Sample - Math.md (not saved)']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await mainWindow.closeTab('Sample - Math.md');

    await mainWindow.waitForTabs([]);
    expect(await app.page.getByRole('alertdialog').count()).toBe(0);
  });

  it('opens a sample from the start page', async () => {
    const samples = app.page.getByRole('region', { name: 'Samples' });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await samples.getByRole('button', { name: 'Extended Syntax' }).click();

    await mainWindow.waitForDocumentHeading('Extended syntax');
  });

  it('shows the document styles sample in the chosen style until Undo', async () => {
    await mainWindow.runCommandFromPalette('Open Sample: Document Styles (Book)', 'document styles book');
    await mainWindow.waitForDocumentHeading('The garden through a year');
    const article = app.page.locator('main article');
    await expect.poll(() => article.getAttribute('data-typography')).toBe('book');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await app.page.getByRole('button', { name: 'Undo', exact: true }).click();

    await expect.poll(() => article.getAttribute('data-typography')).toBe('github');
  });

  it('shows the pictures a sample holds', async () => {
    await mainWindow.runCommandFromPalette('Open Sample: Markdown Basics');
    const picture = mainWindow.renderedElements('img[alt="A green square"]');
    await picture.waitFor();

    await expect.poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(48);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
