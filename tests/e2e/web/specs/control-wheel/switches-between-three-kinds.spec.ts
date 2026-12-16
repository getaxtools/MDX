import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('Markdown viewer, Notes and Spec viewer', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let controlWheel: WebControlWheelPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
  });

  afterEach(async () => {
    await app.quit();
  });

  async function paletteKindSwitches(): Promise<string[]> {
    await mainWindow.pressShortcut('Ctrl+Shift+P');
    const palette = app.page.getByRole('dialog');
    await palette.getByRole('combobox').fill('>Workspace Kind:');
    await palette.getByRole('option').first().waitFor();
    const labels = (await palette.getByRole('option').allInnerTexts()).map((label) => label.trim());
    await mainWindow.pressShortcut('Escape');
    return labels.filter((label) => label.startsWith('Workspace Kind:'));
  }

  async function setKinds(changes: Readonly<Record<string, boolean>>): Promise<void> {
    await controlWheel.open();
    await controlWheel.openKindSettings();
    for (const [name, isEnabled] of Object.entries(changes))
      await controlWheel.setKindEnabled(name, isEnabled);
  }

  async function closeWheel(): Promise<void> {
    await controlWheel.press('Escape');
    await controlWheel.press('Escape');
    await controlWheel.waitUntilClosed();
  }

  it('turning kinds on offers them everywhere in order, and turning them off takes them away', async () => {
    await controlWheel.open();
    expect(await controlWheel.segmentNames()).toEqual(['Markdown viewer']);
    await controlWheel.press('Escape');
    await controlWheel.waitUntilClosed();

    await setKinds({ Notes: true, 'Spec viewer': true });
    expect(await controlWheel.segmentNames()).toEqual(['Markdown viewer', 'Notes', 'Spec viewer']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await closeWheel();

    expect(await controlWheel.kindBarNames()).toEqual(['Markdown viewer', 'Notes', 'Spec viewer']);
    expect(await paletteKindSwitches()).toEqual(['Workspace Kind: Notes', 'Workspace Kind: Spec viewer']);

    await setKinds({ Notes: false });
    await expect.poll(() => controlWheel.segmentNames()).toEqual(['Markdown viewer', 'Spec viewer']);
    await closeWheel();

    expect(await controlWheel.kindBarNames()).toEqual(['Markdown viewer', 'Spec viewer']);
    expect(await paletteKindSwitches()).toEqual(['Workspace Kind: Spec viewer']);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('turning off the active kind shows the next one, wraps to the first, and keeps the last one on', async () => {
    await setKinds({ Notes: true, 'Spec viewer': true });
    await controlWheel.press('Escape');
    await controlWheel.chooseSegment('Notes');
    await mainWindow.waitForNotice('workspaceKinds.notice.shown', { kind: 'Notes' });

    await setKinds({ Notes: false });
    await mainWindow.waitForNotice('workspaceKinds.notice.turnedOffActive', {
      turnedOffKind: 'Notes',
      kind: 'Spec viewer',
    });
    await expect.poll(() => app.savedActiveKindId()).toBe('specViewer');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);

    await controlWheel.setKindEnabled('Spec viewer', false);
    await mainWindow.waitForNotice('workspaceKinds.notice.turnedOffActive', {
      turnedOffKind: 'Spec viewer',
      kind: 'Markdown viewer',
    });
    await expect.poll(() => app.savedActiveKindId()).toBe('markdownViewer');

    expect(await controlWheel.kindSwitchState('Markdown viewer')).toEqual({
      isChecked: true,
      isDisabled: true,
      reason: 'At least one kind stays on.',
    });
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('three kinds with Spec viewer active come back after a restart', async () => {
    await setKinds({ Notes: true, 'Spec viewer': true });
    await controlWheel.press('Escape');
    await controlWheel.chooseSegment('Spec viewer');
    await expect.poll(() => app.savedActiveKindId()).toBe('specViewer');

    app = await app.restart();
    mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.open();

    expect(await controlWheel.segmentNames()).toEqual(['Markdown viewer', 'Notes', 'Spec viewer']);
    expect(await controlWheel.checkedSegmentName()).toBe('Spec viewer');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
