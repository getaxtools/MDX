import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const MIN_SURFACE_OPACITY = 0.9;
const EDGE_BAND_CLICK_PX = 12;

// The harness lets planned kinds be chosen, so the wheel shows Markdown viewer and Notes.
describe('Control wheel look and motion', () => {
  let app: WebApp;
  let controlWheel: WebControlWheelPage;

  beforeEach(async () => {
    app = await WebApp.launch();
    const mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForEmptyState();
    await controlWheel.turnOnNotes();
  });

  afterEach(async () => {
    await app.quit();
  });

  it('the wheel surface is blurred and at least 90% opaque', async () => {
    await controlWheel.open();

    const surface = await controlWheel.surfaceStyle();

    expect(surface.backgroundOpacity).toBeGreaterThanOrEqual(MIN_SURFACE_OPACITY);
    expect(surface.backdropFilter).toContain('blur(');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('the wheel surface is opaque and unblurred when transparency is reduced', async () => {
    await controlWheel.reduceTransparency();
    await controlWheel.open();

    const surface = await controlWheel.surfaceStyle();

    expect(surface).toEqual({ backgroundOpacity: 1, backdropFilter: 'none' });
  });

  it('pointing at a segment lights it', async () => {
    await controlWheel.open();
    await expect.poll(() => controlWheel.litSegmentNames()).toEqual(['Markdown viewer']);

    await controlWheel.pointAtSegment('Notes');

    await expect.poll(() => controlWheel.litSegmentNames()).toEqual(['Notes']);
    expect(await controlWheel.captionText()).toContain('Notes');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('a click just beyond the outer edge chooses that segment', async () => {
    await controlWheel.open();

    await controlWheel.clickBeyondOuterEdge('Notes', EDGE_BAND_CLICK_PX);

    await controlWheel.waitUntilClosed();
    await expect.poll(() => app.savedActiveKindId()).toBe('notes');
  });

  it('choosing switches kind before the wheel finishes closing', async () => {
    await controlWheel.open();

    const { switchedAtMs, removedAtMs } = await controlWheel.chooseSegmentAndTimeTheClose('Notes');

    expect(switchedAtMs).toBeLessThanOrEqual(removedAtMs);
    expect(Number.isFinite(switchedAtMs)).toBe(true);
    expect(Number.isFinite(removedAtMs)).toBe(true);
  });
});
