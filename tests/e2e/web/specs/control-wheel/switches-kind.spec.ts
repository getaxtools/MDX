import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

// The harness lets planned kinds be chosen, so switching is tested before Notes is built.
describe('Switching workspace kind', () => {
  let app: WebApp;
  let controlWheel: WebControlWheelPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.open();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.press('Escape');
  });

  afterEach(async () => {
    await app.quit();
  });

  const heading = () => app.page.locator('main h1').innerText();

  it('choosing a segment switches kind', async () => {
    await controlWheel.chooseSegment('Notes');

    await controlWheel.waitUntilClosed();
    await expect.poll(() => app.savedActiveKindId()).toBe('notes');
    await expect.poll(heading).toBe('Notes');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('pressing 2 in the wheel switches kind', async () => {
    await controlWheel.press('Tab');
    await controlWheel.press('2');

    await controlWheel.waitUntilClosed();
    await controlWheel.open();
    await expect.poll(() => controlWheel.checkedSegmentName()).toBe('Notes');
  });

  it('the kind bar switches kind and shows it pressed', async () => {
    await controlWheel.press('Escape');
    await controlWheel.waitUntilClosed();

    await controlWheel.chooseKindInBar('Notes');

    await expect.poll(() => controlWheel.pressedKindInBar()).toBe('Notes');
    await expect.poll(heading).toBe('Notes');
  });
});
