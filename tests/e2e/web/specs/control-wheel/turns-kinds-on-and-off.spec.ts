import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('Turning workspace kinds on and off', () => {
  let app: WebApp;
  let controlWheel: WebControlWheelPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.open();
    await controlWheel.openKindSettings();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('turning a kind off in the gear popup removes its segment', async () => {
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.setKindEnabled('Spec viewer', true);
    await expect.poll(() => controlWheel.segmentNames()).toEqual(['Markdown viewer', 'Notes', 'Spec viewer']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await controlWheel.setKindEnabled('Notes', false);

    await expect.poll(() => controlWheel.segmentNames()).toEqual(['Markdown viewer', 'Spec viewer']);
  });

  it('the last enabled kind cannot be turned off and says why', async () => {
    const lastKind = await controlWheel.kindSwitchState('Markdown viewer');

    expect(lastKind).toEqual({ isChecked: true, isDisabled: true, reason: 'At least one kind stays on.' });
  });

  it('turning off the active kind shows the next kind and announces it', async () => {
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.press('Escape');
    await controlWheel.chooseSegment('Notes');
    await expect.poll(() => app.savedActiveKindId()).toBe('notes');
    await controlWheel.open();
    await controlWheel.openKindSettings();

    await controlWheel.setKindEnabled('Notes', false);

    await app.page.getByText('Notes is off. Showing Markdown viewer.').first().waitFor({ state: 'attached' });
    await expect.poll(() => app.savedActiveKindId()).toBe('markdownViewer');
  });
});
