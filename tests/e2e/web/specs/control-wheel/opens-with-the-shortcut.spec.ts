import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('Control wheel shortcut', () => {
  let app: WebApp;
  let controlWheel: WebControlWheelPage;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    const mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForDocumentHeading('Getting started');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('the shortcut opens the wheel with the focus on the active kind', async () => {
    await controlWheel.open();

    expect(await controlWheel.segmentNames()).toEqual(['Markdown viewer']);
    await expect.poll(() => controlWheel.focusedSegmentName()).toBe('Markdown viewer');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('Esc closes the wheel and returns the focus to the document', async () => {
    await app.page.locator('main').first().focus();
    await controlWheel.open();

    await controlWheel.press('Escape');

    await controlWheel.waitUntilClosed();
    await expect.poll(() => app.page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
  });
});
