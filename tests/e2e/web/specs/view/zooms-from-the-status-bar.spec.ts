import { ZOOM_LEVELS_PERCENT } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const translator = createTranslator();
const HIGHEST_ZOOM_PERCENT = ZOOM_LEVELS_PERCENT.at(-1) ?? 0;

describe('zooming from the status bar', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launchWithDocument(): Promise<void> {
    app = await WebApp.launch({ documentFileNames: ['getting-started.md'] });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Getting started');
  }

  function zoomIn() {
    const label = translator.translate('menu.view.zoomIn');
    return mainWindow.statusBar().locator(`button[aria-label="${label}"]`);
  }

  function resetButton(zoomPercent: number) {
    const label = translator.translate('statusBar.resetZoom', { percent: zoomPercent });
    return mainWindow.statusBar().locator(`button[aria-label="${label}"]`);
  }

  it('steps the zoom in and resets it from the value', async () => {
    await launchWithDocument();
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await zoomIn().click();
    await zoomIn().click();
    await resetButton(125).click();

    await resetButton(100).waitFor();
  });

  it('disables zoom in at the highest level and keeps focus in the stepper', async () => {
    await launchWithDocument();

    const stepsToHighest = ZOOM_LEVELS_PERCENT.filter((level) => level > 100).length;
    for (let step = 0; step < stepsToHighest; step += 1) await zoomIn().click();

    await resetButton(HIGHEST_ZOOM_PERCENT).waitFor();
    expect(await zoomIn().isEnabled()).toBe(false);
    await expect
      .poll(() => app.page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
      .toBe(translator.translate('menu.view.zoomOut'));
  });

  it('shows no stepper on the start page', async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    await app.page
      .getByRole('heading', { level: 1, name: translator.translate('startPage.title') })
      .waitFor();

    expect(await zoomIn().count()).toBe(0);
  });
});
