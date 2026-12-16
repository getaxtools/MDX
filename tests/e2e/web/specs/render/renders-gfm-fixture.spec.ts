import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('rendering GitHub-flavored Markdown', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['gfm-showcase.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.documentHeading();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('renders tables, task lists, strikethrough, links and code blocks', async () => {
    const checkboxes = mainWindow.renderedElements('input[type="checkbox"]');

    expect(await mainWindow.renderedElements('table tr').count()).toBe(3);
    expect(await checkboxes.count()).toBe(2);
    expect(await checkboxes.nth(0).isChecked()).toBe(true);
    expect(await checkboxes.nth(1).isChecked()).toBe(false);
    expect(await mainWindow.renderedTexts('s, del')).toEqual(['struck through']);
    expect(await mainWindow.renderedTexts('li > label')).toEqual(['Completed task', 'Open task']);
    expect(await mainWindow.renderedTexts('a')).toContain('https://example.com');
    expect(await mainWindow.renderedTexts('pre code')).toEqual(["const greeting = 'hello';"]);
  });

  it('hides the front matter block', async () => {
    const documentText = await mainWindow.documentText();

    expect(documentText).not.toContain('title: GitHub-flavored Markdown showcase');
  });

  it('meets WCAG 2.2 AA for a rendered document', async () => {
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
