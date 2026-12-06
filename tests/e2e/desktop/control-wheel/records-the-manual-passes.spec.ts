import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ControlWheelPage } from '../../pages/ControlWheelPage';
import type { DesktopApp } from '../../support/DesktopApp';
import type { DevTools } from '../../support/DevTools';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import {
  BACKDROPS,
  type ControlWheelPassSession,
  startControlWheelPass,
  openAndReadAnimations,
  PASS_FOLDER,
  preparePassFolder,
  SETTLE_MS,
} from '../../support/ControlWheelPassSession';
import type { MainWindowPage } from '../../pages/MainWindowPage';

/**
 * Records what the control wheel's manual passes can measure: screenshots per theme and backdrop,
 * contrast ratios, the names assistive technology reads, reduced motion and the shortcut during input
 * method composition. What it writes goes to MDX_WHEEL_PASS_FOLDER.
 */
const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['sepia', 'Sepia'],
  ['nord', 'Nord'],
  ['highContrast', 'High Contrast'],
] as const;
const MIN_TEXT_CONTRAST = 4.5;
const MIN_NON_TEXT_CONTRAST = 3;

const findings: string[] = [];

function record(line: string): void {
  findings.push(line);
}

interface WheelContrast {
  readonly rimOnTile: number;
  readonly captionText: number;
}

describe('control wheel passes', () => {
  let session: ControlWheelPassSession;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;
  let controlWheel: ControlWheelPage;
  let devTools: DevTools;

  beforeAll(preparePassFolder);

  afterAll(() => {
    writeFileSync(join(PASS_FOLDER, 'measurements.txt'), `${findings.join('\n')}\n`);
  });

  beforeEach(async () => {
    session = await startControlWheelPass();
    ({ app, mainWindow, controlWheel, devTools } = session);
  });

  afterEach(async () => {
    await session.stop();
  });

  async function emulate(features: readonly { name: string; value: string }[]): Promise<void> {
    await session.emulate(features);
  }

  async function chooseTheme(label: string): Promise<void> {
    await mainWindow.searchInCommandPalette(`>Theme: ${label}`);
    await mainWindow.waitForCommandPaletteOption(`Theme: ${label}`);
    await mainWindow.pressShortcut('Enter');
  }

  async function screenshot(name: string): Promise<void> {
    await app.browser.pause(SETTLE_MS);
    await app.browser.saveScreenshot(join(PASS_FOLDER, `${name}.png`));
  }

  /** Contrast of the active rim on its tile, and of the caption text on its pill over the page colour. */
  async function wheelContrast(pageColour: readonly number[]): Promise<WheelContrast> {
    return app.browser.execute((page) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('No canvas');
      const rgbaOf = (colour: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(0, 0, 1, 1).data;
        return { rgb: [red, green, blue], alpha: alpha / 255 };
      };
      const over = (top: { rgb: number[]; alpha: number }, bottom: readonly number[]) =>
        top.rgb.map((value, index) => value * top.alpha + (bottom[index] ?? 0) * (1 - top.alpha));
      const luminance = (rgb: readonly number[]) => {
        const [red = 0, green = 0, blue = 0] = rgb.map((value) => {
          const channel = value / 255;
          return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      };
      const ratio = (first: readonly number[], second: readonly number[]) => {
        const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
        return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
      };
      const rim = document.querySelector('.rim');
      const tile = rim?.closest('.segment-tile')?.querySelector('.tile');
      const caption = document.querySelector('[data-testid="wheel-caption"]');
      const name = caption?.querySelector('.name');
      if (!rim || !tile || !caption || !name) throw new Error('The wheel is not drawn as expected');
      const tileColour = over(rgbaOf(getComputedStyle(tile).fill), page);
      const rimColour = over(rgbaOf(getComputedStyle(rim).stroke), tileColour);
      const pillColour = over(rgbaOf(getComputedStyle(caption).backgroundColor), page);
      const textColour = over(rgbaOf(getComputedStyle(name).color), pillColour);
      return { rimOnTile: ratio(rimColour, tileColour), captionText: ratio(textColour, pillColour) };
    }, pageColour);
  }

  it('looks right in every theme over a white page and a dark image, with readable contrast', async () => {
    for (const [themeId, themeLabel] of THEMES) {
      await chooseTheme(themeLabel);
      for (const [backdrop, fileName, colour] of BACKDROPS) {
        await mainWindow.activateTab(fileName);
        await controlWheel.openControlWheel();
        const contrast = await wheelContrast(colour);
        const fonts = await app.browser.execute(() => {
          const caption = document.querySelector('[data-testid="wheel-caption"]');
          const shell = document.querySelector('.app-shell');
          return [caption, shell].map((element) => (element ? getComputedStyle(element).fontFamily : ''));
        });
        expect(fonts[0], 'the caption uses the interface font').toBe(fonts[1]);
        record(
          `contrast ${themeId} over ${backdrop}: rim on tile ${contrast.rimOnTile.toFixed(2)}:1, caption text ${contrast.captionText.toFixed(2)}:1`,
        );
        await screenshot(`wheel-${themeId}-${fileName.replace('.md', '')}`);
        await controlWheel.openKindSettings();
        await screenshot(`gear-${themeId}-${fileName.replace('.md', '')}`);
        await controlWheel.pressInWheel('Escape');
        await controlWheel.pressInWheel('Escape');
        await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
        expect(contrast.rimOnTile, `${themeId} rim over ${backdrop}`).toBeGreaterThanOrEqual(
          MIN_NON_TEXT_CONTRAST,
        );
        expect(contrast.captionText, `${themeId} caption over ${backdrop}`).toBeGreaterThanOrEqual(
          MIN_TEXT_CONTRAST,
        );
      }
    }
  });

  it('is opaque and drawn in system colours under forced colours and with transparency off', async () => {
    for (const [emulation, features] of [
      ['forced-colours', [{ name: 'forced-colors', value: 'active' }]],
      ['transparency-off', [{ name: 'prefers-reduced-transparency', value: 'reduce' }]],
    ] as const) {
      await emulate(features);
      for (const [, fileName] of BACKDROPS) {
        await mainWindow.activateTab(fileName);
        await controlWheel.openControlWheel();
        const surface = await controlWheel.surfaceStyle();
        await screenshot(`wheel-${emulation}-${fileName.replace('.md', '')}`);
        await controlWheel.pressInWheel('Escape');
        await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
        expect(surface.backdropFilter, emulation).toBe('none');
        expect(surface.backgroundOpacity, emulation).toBe(1);
      }
      await emulate([]);
    }
  });

  async function focusedAccessibleNode(): Promise<{
    role: string;
    name: string;
    checked?: string;
    expanded?: string;
  }> {
    const { result } = await devTools.send<{ result: { objectId?: string } }>('Runtime.evaluate', {
      expression: 'document.activeElement',
    });
    const { nodes } = await devTools.send<{
      nodes: {
        role?: { value: string };
        name?: { value: string };
        properties?: { name: string; value: { value: unknown } }[];
      }[];
    }>('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
    const node = nodes[0];
    const propertyOf = (wanted: string) => {
      const value = node?.properties?.find((property) => property.name === wanted)?.value.value;
      return typeof value === 'string' || typeof value === 'boolean' ? { [wanted]: String(value) } : {};
    };
    return {
      role: node?.role?.value ?? '',
      name: node?.name?.value ?? '',
      ...propertyOf('checked'),
      ...propertyOf('expanded'),
    };
  }

  it('names open, move, choose and the gear the way assistive technology reads them', async () => {
    await controlWheel.openControlWheel();
    const opened = await focusedAccessibleNode();
    await controlWheel.pressInWheel('ArrowDown');
    const moved = await focusedAccessibleNode();
    await controlWheel.pressInWheel('Tab');
    const gear = await focusedAccessibleNode();
    // A key sent by the driver does not press a button, so the gear is clicked, as Enter would do.
    await controlWheel.openKindSettings();
    const gearPopup = await focusedAccessibleNode();
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
    await controlWheel.pressInWheel('Escape');
    await controlWheel.pressInWheel('Escape');
    await app.browser.waitUntil(async () => !(await controlWheel.isOpen()));
    await controlWheel.openControlWheel();
    await controlWheel.pressInWheel('2');
    await mainWindow.waitForNotice('workspaceKinds.notice.shown', { kind: 'Notes' });
    const liveRegion = app.browser.$('//*[@aria-live="polite"][.//*[normalize-space(.)="Showing Notes."]]');

    for (const [step, node] of Object.entries({ opened, moved, gear, gearPopup })) {
      record(`assistive technology at ${step}: ${JSON.stringify(node)}`);
    }
    record('assistive technology on choosing: "Showing Notes." in a polite live region');
    expect(opened).toMatchObject({ role: 'menuitemradio', name: 'Markdown viewer', checked: 'true' });
    expect(moved).toMatchObject({ role: 'menuitemradio', name: 'Notes', checked: 'false' });
    expect(gear).toMatchObject({ role: 'button', name: 'Choose workspace kinds', expanded: 'false' });
    expect(gearPopup).toMatchObject({ role: 'switch', checked: 'true' });
    expect(await liveRegion.isExisting()).toBe(true);
  });

  it('opens at once and lights in place with reduced motion', async () => {
    await emulate([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

    const { longestAnimationMs, animated } = await openAndReadAnimations(app.browser);
    await controlWheel.wheel().waitForDisplayed();
    const isReduced = await controlWheel.isMotionReduced();
    await controlWheel.pointAtSegment('Notes');
    const lit = await controlWheel.litSegmentNames();
    record(`reduced motion: the longest opening animation runs ${longestAnimationMs.toFixed(1)} ms`);

    expect(isReduced).toBe(true);
    expect(animated).toBeGreaterThan(0);
    expect(longestAnimationMs).toBe(0);
    expect(lit).toEqual(['Notes']);
    expect(await findAccessibilityViolations(app.browser)).toEqual([]);
  });

  it('switches to the chosen kind before the wheel has closed', async () => {
    await emulate([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await controlWheel.openControlWheel();

    const { switchedAtMs, removedAtMs } = await controlWheel.chooseSegmentAndTimeTheClose('Notes');

    expect(switchedAtMs).toBeLessThan(removedAtMs);
  });

  it('ignores the shortcut while an input method is composing, and opens once it is done', async () => {
    const sendShortcut = (isComposing: boolean, key: string) =>
      app.browser.execute(
        (composing, pressedKey) => {
          const init = {
            key: pressedKey,
            ctrlKey: true,
            shiftKey: true,
            isComposing: composing,
            bubbles: true,
          };
          document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true }));
        },
        isComposing,
        key,
      );

    await sendShortcut(true, ' ');
    await sendShortcut(false, 'Process');
    await app.browser.pause(SETTLE_MS);
    const isOpenDuringComposition = await controlWheel.isOpen();
    await sendShortcut(false, ' ');
    await controlWheel.wheel().waitForDisplayed();
    record(
      `composition: Ctrl+Shift+Space while composing ${isOpenDuringComposition ? 'opened' : 'left closed'} the wheel`,
    );

    expect(isOpenDuringComposition).toBe(false);
  });
});
