import { createTranslator } from '@mdx/i18n';
import type { Locator } from 'playwright-core';
import { expect } from 'vitest';
import type { WebMainWindowPage } from './WebMainWindowPage';

const translator = createTranslator();
const WHEEL_SELECTOR = `[role="dialog"][aria-label="${translator.translate('controlWheel.label')}"]`;
const KIND_SETTINGS_SELECTOR = '[role="dialog"][aria-labelledby="kind-settings-title"]';
/** The ring's outer radius in the units of its 200-unit view box. */
const RING_OUTER_RADIUS = 96;
const VIEW_BOX_SIZE = 200;
/** Long enough for any wheel motion, so a motion that never ends fails the test instead of hanging it. */
const MOTION_WAIT_LIMIT_MS = 2000;

export interface WheelSurfaceStyle {
  readonly backgroundOpacity: number;
  readonly backdropFilter: string;
}

export interface SwitchAndRemovalTimes {
  readonly switchedAtMs: number;
  readonly removedAtMs: number;
}

export class WebControlWheelPage {
  constructor(private readonly mainWindow: WebMainWindowPage) {}

  wheel(): Locator {
    return this.mainWindow.page.locator(WHEEL_SELECTOR);
  }

  async open(shortcut = 'Ctrl+Shift+Space'): Promise<void> {
    await this.mainWindow.pressShortcut(shortcut);
    await this.wheel().waitFor();
  }

  async isOpen(): Promise<boolean> {
    return (await this.wheel().count()) > 0;
  }

  async waitUntilClosed(): Promise<void> {
    await this.wheel().waitFor({ state: 'detached' });
  }

  async press(key: string): Promise<void> {
    await this.mainWindow.pressShortcut(key);
  }

  async segmentNames(): Promise<string[]> {
    return namesOf(this.wheel().locator('[role="menuitemradio"]'));
  }

  async litSegmentNames(): Promise<string[]> {
    return namesOf(this.wheel().locator('[role="menuitemradio"][data-lit="true"]'));
  }

  async focusedSegmentName(): Promise<string | null> {
    return this.wheel().locator('[role="menuitemradio"]:focus').getAttribute('aria-label');
  }

  async checkedSegmentName(): Promise<string | null> {
    return this.wheel().locator('[role="menuitemradio"][aria-checked="true"]').getAttribute('aria-label');
  }

  captionText(): Promise<string> {
    return this.wheel().locator('[data-testid="wheel-caption"]').innerText();
  }

  async chooseSegment(name: string): Promise<void> {
    await this.segment(name).click();
  }

  async openKindSettings(): Promise<void> {
    const label = translator.translate('controlWheel.gear.label');
    await this.wheel().locator(`button[aria-label="${label}"]`).click();
    await this.kindSettings().waitFor();
  }

  /** Turns a kind on or off in the open kind choices; nothing happens if it is already so. */
  async setKindEnabled(name: string, isEnabled: boolean): Promise<void> {
    const kindSwitch = this.kindSwitch(name);
    if ((await kindSwitch.getAttribute('aria-checked')) === String(isEnabled)) return;
    await kindSwitch.click();
    await expect.poll(() => kindSwitch.getAttribute('aria-checked')).toBe(String(isEnabled));
  }

  /** Turns Notes on from a closed wheel and closes it again. */
  async turnOnNotes(): Promise<void> {
    await this.open();
    await this.openKindSettings();
    await this.setKindEnabled('Notes', true);
    await this.press('Escape');
    await this.press('Escape');
    await this.waitUntilClosed();
  }

  async kindSwitchState(name: string): Promise<{ isChecked: boolean; isDisabled: boolean; reason: string }> {
    const kindSwitch = this.kindSwitch(name);
    const reasonId = await kindSwitch.getAttribute('aria-describedby');
    return {
      isChecked: (await kindSwitch.getAttribute('aria-checked')) === 'true',
      isDisabled: (await kindSwitch.getAttribute('aria-disabled')) === 'true',
      reason: reasonId ? await this.mainWindow.page.locator(`#${reasonId}`).innerText() : '',
    };
  }

  async chooseKindInBar(name: string): Promise<void> {
    await this.kindBar().locator(`button[aria-label="${name}"]`).click();
  }

  /** The kinds the bar beside the document offers, apart from its button for choosing them. */
  async kindBarNames(): Promise<string[]> {
    const gearLabel = translator.translate('controlWheel.gear.label');
    const labels = await this.kindBar()
      .locator('button')
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? ''));
    return labels.filter((label) => label !== gearLabel);
  }

  async pressedKindInBar(): Promise<string | null> {
    return this.kindBar().locator('button[aria-pressed="true"]').getAttribute('aria-label');
  }

  async surfaceStyle(): Promise<WheelSurfaceStyle> {
    return this.wheel()
      .locator('[data-testid="wheel-surface"]')
      .evaluate((surface) => {
        const { backgroundColor, backdropFilter } = getComputedStyle(surface);
        const alpha = (/\/\s*([\d.]+)\s*\)$/.exec(backgroundColor) ??
          /^rgba\(.*,\s*([\d.]+)\s*\)$/.exec(backgroundColor))?.[1];
        return { backgroundOpacity: alpha === undefined ? 1 : Number(alpha), backdropFilter };
      });
  }

  /** Asks the page for reduced transparency, as the Windows setting does. */
  async reduceTransparency(): Promise<void> {
    const { page } = this.mainWindow;
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
  }

  async pointAtSegment(name: string): Promise<void> {
    const { icon } = await this.ringGeometry(name);
    await this.mainWindow.page.mouse.move(icon.x, icon.y);
  }

  /** Clicks a spot past the outer edge of the ring, in the direction of a segment. */
  async clickBeyondOuterEdge(name: string, distancePx: number): Promise<void> {
    const { centre, icon, outerEdgePx } = await this.ringGeometry(name);
    const scale = (outerEdgePx + distancePx) / Math.hypot(icon.x - centre.x, icon.y - centre.y);
    await this.mainWindow.page.mouse.click(
      centre.x + (icon.x - centre.x) * scale,
      centre.y + (icon.y - centre.y) * scale,
    );
  }

  /** Clicks a segment and notes, frame by frame, when it is checked and when the wheel has gone. */
  async chooseSegmentAndTimeTheClose(name: string): Promise<SwitchAndRemovalTimes> {
    return this.segment(name).evaluate(
      (segment, { wheelSelector, waitLimitMs }) =>
        new Promise<SwitchAndRemovalTimes>((resolve) => {
          const startedAt = performance.now();
          let switchedAtMs = Number.POSITIVE_INFINITY;
          const watch = (): void => {
            const elapsedMs = performance.now() - startedAt;
            // A segment already taken out with the wheel says nothing about when the switch showed.
            if (segment.isConnected && segment.getAttribute('aria-checked') === 'true') {
              switchedAtMs = Math.min(switchedAtMs, elapsedMs);
            }
            const isGone = !document.querySelector(wheelSelector);
            if (isGone || elapsedMs > waitLimitMs) {
              resolve({ switchedAtMs, removedAtMs: isGone ? elapsedMs : Number.POSITIVE_INFINITY });
              return;
            }
            requestAnimationFrame(watch);
          };
          segment.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          watch();
        }),
      { wheelSelector: WHEEL_SELECTOR, waitLimitMs: MOTION_WAIT_LIMIT_MS },
    );
  }

  private segment(name: string): Locator {
    return this.wheel().locator(`[role="menuitemradio"][aria-label="${name}"]`);
  }

  private kindSettings(): Locator {
    return this.mainWindow.page.locator(KIND_SETTINGS_SELECTOR);
  }

  private kindSwitch(name: string): Locator {
    return this.kindSettings()
      .getByRole('switch')
      .filter({ hasText: new RegExp(`^\\s*${name}`) });
  }

  private kindBar(): Locator {
    const label = translator.translate('controlWheel.kinds.label');
    return this.mainWindow.page.locator(`[role="group"][aria-label="${label}"]`);
  }

  private async ringGeometry(name: string) {
    const menu = await boundsOf(this.wheel().locator('[role="menu"]'));
    const icon = await boundsOf(this.segment(name));
    return {
      centre: centreOf(menu),
      icon: centreOf(icon),
      outerEdgePx: (RING_OUTER_RADIUS * menu.width) / VIEW_BOX_SIZE,
    };
  }
}

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function namesOf(segments: Locator): Promise<string[]> {
  const all = await segments.all();
  return Promise.all(all.map(async (segment) => (await segment.getAttribute('aria-label')) ?? ''));
}

async function boundsOf(element: Locator): Promise<Bounds> {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error('The wheel part is not shown');
  return bounds;
}

function centreOf({ x, y, width, height }: Bounds): { readonly x: number; readonly y: number } {
  return { x: x + width / 2, y: y + height / 2 };
}
