import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BACKDROPS, PASS_FOLDER, preparePassFolder, solidPng } from '../../../support/controlWheelPassFiles';
import { WebControlWheelPage } from '../../pages/WebControlWheelPage';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp, type WebLaunchOptions } from '../../support/WebApp';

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
const COMPOSITION_WAIT_MS = 600;

const findings: string[] = [];

function record(line: string): void {
  findings.push(line);
}

interface WheelContrast {
  readonly rimOnTile: number;
  readonly captionText: number;
}

describe('control wheel passes', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;
  let controlWheel: WebControlWheelPage;

  beforeAll(preparePassFolder);

  afterAll(() => {
    writeFileSync(join(PASS_FOLDER, 'measurements.txt'), `${findings.join('\n')}\n`);
  });

  afterEach(async () => {
    await app.quit();
  });

  /** The app with a document of each backdrop open, Notes and Spec viewer shown on the wheel, at full width. */
  async function startPass(options: WebLaunchOptions = {}): Promise<void> {
    const documents = Object.fromEntries(
      BACKDROPS.map(([, fileName, colour]) => {
        const picture = `data:image/png;base64,${solidPng(1600, 2400, colour).toString('base64')}`;
        return [fileName, `![backdrop](${picture})\n`];
      }),
    );
    app = await WebApp.launch({ writtenDocuments: documents, ...options });
    mainWindow = new WebMainWindowPage(app.page);
    controlWheel = new WebControlWheelPage(mainWindow);
    await mainWindow.waitForTabs(BACKDROPS.map(([, fileName]) => fileName));
    await controlWheel.open();
    await controlWheel.openKindSettings();
    await controlWheel.setKindEnabled('Notes', true);
    await controlWheel.setKindEnabled('Spec viewer', true);
    await controlWheel.press('Escape');
    await controlWheel.press('Escape');
    await controlWheel.waitUntilClosed();
    // The backdrop fills the whole width, so the wheel lies on it wherever it opens.
    await mainWindow.runCommandFromPalette('Reading Width: Full Width');
  }

  async function closeWheel(): Promise<void> {
    await controlWheel.press('Escape');
    await expect.poll(() => controlWheel.isOpen()).toBe(false);
  }

  async function screenshot(name: string): Promise<void> {
    await app.page.screenshot({ path: join(PASS_FOLDER, `${name}.png`), animations: 'disabled' });
  }

  /** Contrast of the active rim on its tile, and of the caption text on its pill over the page colour. */
  async function wheelContrast(pageColour: readonly number[]): Promise<WheelContrast> {
    return app.page.evaluate((page) => {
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
    await startPass();
    for (const [themeId, themeLabel] of THEMES) {
      await mainWindow.chooseTheme(themeLabel, themeId);
      for (const [backdrop, fileName, colour] of BACKDROPS) {
        await mainWindow.activateTab(fileName);
        await controlWheel.open();
        const contrast = await wheelContrast(colour);
        const fonts = await app.page.evaluate(() => {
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
        await controlWheel.press('Escape');
        await controlWheel.press('Escape');
        await controlWheel.waitUntilClosed();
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
    await startPass();
    for (const [emulation, emulate] of [
      ['forced-colours', () => app.page.emulateMedia({ forcedColors: 'active' })],
      ['transparency-off', () => controlWheel.reduceTransparency()],
    ] as const) {
      await emulate();
      for (const [, fileName] of BACKDROPS) {
        await mainWindow.activateTab(fileName);
        await controlWheel.open();
        const surface = await controlWheel.surfaceStyle();
        await screenshot(`wheel-${emulation}-${fileName.replace('.md', '')}`);
        await closeWheel();
        expect(surface.backdropFilter, emulation).toBe('none');
        expect(surface.backgroundOpacity, emulation).toBe(1);
      }
      await app.page.emulateMedia({ forcedColors: 'none' });
    }
  });

  async function focusedAccessibleNode(session: CDPSession): Promise<{
    role: string;
    name: string;
    checked?: string;
    expanded?: string;
  }> {
    const { result } = await session.send('Runtime.evaluate', { expression: 'document.activeElement' });
    if (!result.objectId) throw new Error('No element has the focus');
    const { nodes } = await session.send('Accessibility.getPartialAXTree', {
      objectId: result.objectId,
      fetchRelatives: false,
    });
    const node = nodes[0];
    const propertyOf = (wanted: string) => {
      const value = node?.properties?.find((property) => property.name === wanted)?.value.value as unknown;
      return typeof value === 'string' || typeof value === 'boolean' ? { [wanted]: String(value) } : {};
    };
    return {
      role: String(node?.role?.value ?? ''),
      name: String(node?.name?.value ?? ''),
      ...propertyOf('checked'),
      ...propertyOf('expanded'),
    };
  }

  it('names open, move, choose and the gear the way assistive technology reads them', async () => {
    await startPass();
    const session = await app.page.context().newCDPSession(app.page);
    await controlWheel.open();
    const opened = await focusedAccessibleNode(session);
    await controlWheel.press('ArrowDown');
    const moved = await focusedAccessibleNode(session);
    await controlWheel.press('Tab');
    const gear = await focusedAccessibleNode(session);
    await controlWheel.openKindSettings();
    const gearPopup = await focusedAccessibleNode(session);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
    await controlWheel.press('Escape');
    await controlWheel.press('Escape');
    await controlWheel.waitUntilClosed();
    await controlWheel.open();
    await controlWheel.press('2');
    await mainWindow.waitForNotice('workspaceKinds.notice.shown', { kind: 'Notes' });
    const liveRegion = app.page
      .locator('[aria-live="polite"]')
      .filter({ has: app.page.getByText('Showing Notes.', { exact: true }) });

    for (const [step, node] of Object.entries({ opened, moved, gear, gearPopup })) {
      record(`assistive technology at ${step}: ${JSON.stringify(node)}`);
    }
    record('assistive technology on choosing: "Showing Notes." in a polite live region');
    expect(opened).toMatchObject({ role: 'menuitemradio', name: 'Markdown viewer', checked: 'true' });
    expect(moved).toMatchObject({ role: 'menuitemradio', name: 'Notes', checked: 'false' });
    expect(gear).toMatchObject({ role: 'button', name: 'Choose workspace kinds', expanded: 'false' });
    expect(gearPopup).toMatchObject({ role: 'switch', checked: 'true' });
    expect(await liveRegion.count()).toBeGreaterThan(0);
  });

  /** Opens the wheel with the shortcut and reports the longest animation its segments and surface run. */
  async function openAndReadAnimations(
    page: Page,
  ): Promise<{ longestAnimationMs: number; animated: number }> {
    return page.evaluate(
      () =>
        new Promise<{ longestAnimationMs: number; animated: number }>((resolve) => {
          const shortcut = { key: ' ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true };
          document.body.dispatchEvent(new KeyboardEvent('keydown', shortcut));
          requestAnimationFrame(() => {
            const animated = [
              ...document.querySelectorAll('[role="menuitemradio"], [data-testid="wheel-surface"]'),
            ];
            const durations = animated.map((element) => {
              const { animationName, animationDuration, animationDelay } = getComputedStyle(element);
              if (animationName === 'none') return 0;
              return (parseFloat(animationDuration) + parseFloat(animationDelay)) * 1000;
            });
            resolve({ longestAnimationMs: Math.max(0, ...durations), animated: animated.length });
          });
        }),
    );
  }

  it('opens at once and lights in place with reduced motion', async () => {
    await startPass({ reducedMotion: 'reduce' });

    const { longestAnimationMs, animated } = await openAndReadAnimations(app.page);
    await controlWheel.wheel().waitFor();
    const isReduced = await app.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    await controlWheel.pointAtSegment('Notes');
    await expect.poll(() => controlWheel.litSegmentNames()).toEqual(['Notes']);
    record(`reduced motion: the longest opening animation runs ${longestAnimationMs.toFixed(1)} ms`);

    expect(isReduced).toBe(true);
    expect(animated).toBeGreaterThan(0);
    expect(longestAnimationMs).toBe(0);
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });

  it('switches to the chosen kind before the wheel has closed', async () => {
    await startPass({ reducedMotion: 'no-preference' });
    await controlWheel.open();

    const { switchedAtMs, removedAtMs } = await controlWheel.chooseSegmentAndTimeTheClose('Notes');

    expect(switchedAtMs).toBeLessThan(removedAtMs);
  });

  it('ignores the shortcut while an input method is composing, and opens once it is done', async () => {
    await startPass();
    const sendShortcut = (isComposing: boolean, key: string) =>
      app.page.evaluate(
        ({ composing, pressedKey }) => {
          const init = {
            key: pressedKey,
            ctrlKey: true,
            shiftKey: true,
            isComposing: composing,
            bubbles: true,
          };
          document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true }));
        },
        { composing: isComposing, pressedKey: key },
      );

    await sendShortcut(true, ' ');
    await sendShortcut(false, 'Process');
    // A wheel that must not open leaves nothing to wait for, so the check waits a while.
    await app.page.waitForTimeout(COMPOSITION_WAIT_MS);
    const isOpenDuringComposition = await controlWheel.isOpen();
    await sendShortcut(false, ' ');
    await controlWheel.wheel().waitFor();
    record(
      `composition: Ctrl+Shift+Space while composing ${isOpenDuringComposition ? 'opened' : 'left closed'} the wheel`,
    );

    expect(isOpenDuringComposition).toBe(false);
  });
});
