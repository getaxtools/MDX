import { createTranslator } from '@mdx/i18n';
import type { ChainablePromiseElement } from 'webdriverio';
import type { MainWindowPage } from './MainWindowPage';

const translator = createTranslator();
const WHEEL_SELECTOR = `[role="dialog"][aria-label="${translator.translate('controlWheel.label')}"]`;
const KIND_SETTINGS_SELECTOR = '[role="dialog"][aria-labelledby="kind-settings-title"]';
const GEAR_LABEL = translator.translate('controlWheel.gear.label');
const KIND_BAR_SELECTOR = `[role="group"][aria-label="${translator.translate('controlWheel.kinds.label')}"]`;
/** Long enough for any wheel motion, so a motion that never ends fails the test instead of hanging it. */
const MOTION_WAIT_LIMIT_MS = 2000;

export interface SwitchAndRemovalTimes {
  readonly switchedAtMs: number;
  readonly removedAtMs: number;
}

export class ControlWheelPage {
  constructor(
    private readonly browser: WebdriverIO.Browser,
    private readonly mainWindow: MainWindowPage,
  ) {}

  wheel(): ChainablePromiseElement {
    return this.browser.$(WHEEL_SELECTOR);
  }

  kindSettings(): ChainablePromiseElement {
    return this.browser.$(KIND_SETTINGS_SELECTOR);
  }

  async openControlWheel(shortcut = 'Ctrl+Shift+Space'): Promise<void> {
    await this.mainWindow.pressShortcut(shortcut);
    await this.wheel().waitForDisplayed();
  }

  async isOpen(): Promise<boolean> {
    return this.wheel().isExisting();
  }

  async pressInWheel(key: string): Promise<void> {
    await this.mainWindow.pressShortcut(key);
  }

  async openKindSettings(): Promise<void> {
    const gear = await this.wheel().$(`button[aria-label="${GEAR_LABEL}"]`).getElement();
    await this.browser.execute((target) => target.click(), gear);
    await this.kindSettings().waitForDisplayed();
  }

  async openKindSettingsFromKindBar(): Promise<void> {
    await this.browser.$(KIND_BAR_SELECTOR).$(`button[aria-label="${GEAR_LABEL}"]`).click();
    await this.kindSettings().waitForDisplayed();
  }

  /** Turns a kind on or off in the open kind choices; nothing happens if it is already so. */
  async setKindEnabled(name: string, isEnabled: boolean): Promise<void> {
    const kindSwitch = await this.kindSwitch(name);
    if ((await kindSwitch.getAttribute('aria-checked')) === String(isEnabled)) return;
    await this.browser.execute((target) => target.click(), kindSwitch);
    await this.browser.waitUntil(
      async () => (await kindSwitch.getAttribute('aria-checked')) === String(isEnabled),
    );
  }

  async isMotionReduced(): Promise<boolean> {
    return this.browser.execute(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /** Opens the closed wheel with the shortcut and measures until the last segment has finished appearing. */
  async openMotionMs(): Promise<number> {
    return this.browser.execute(
      (waitLimitMs) =>
        new Promise<number>((resolve) => {
          const startedAt = performance.now();
          function finishOnLastSegment(event: AnimationEvent) {
            const segments = document.querySelectorAll('[role="menuitemradio"]');
            if (event.target !== segments[segments.length - 1]) return;
            document.removeEventListener('animationend', finishOnLastSegment, true);
            resolve(performance.now() - startedAt);
          }
          document.addEventListener('animationend', finishOnLastSegment, true);
          setTimeout(() => resolve(Number.POSITIVE_INFINITY), waitLimitMs);
          const shortcut = { key: ' ', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true };
          document.body.dispatchEvent(new KeyboardEvent('keydown', shortcut));
        }),
      MOTION_WAIT_LIMIT_MS,
    );
  }

  /** Clicks a segment and notes, frame by frame, when it is checked and when the wheel has gone. */
  async chooseSegmentAndTimeTheClose(name: string): Promise<SwitchAndRemovalTimes> {
    return this.browser.execute(
      (wheelSelector, segmentName, waitLimitMs) =>
        new Promise<SwitchAndRemovalTimes>((resolve, reject) => {
          const segmentSelector = `${wheelSelector} [role="menuitemradio"][aria-label="${segmentName}"]`;
          const segment = document.querySelector<HTMLElement>(segmentSelector);
          if (!segment) {
            reject(new Error(`No segment named ${segmentName}`));
            return;
          }
          const startedAt = performance.now();
          let switchedAtMs = Number.POSITIVE_INFINITY;
          function watch() {
            const elapsedMs = performance.now() - startedAt;
            const isChecked =
              document.querySelector(segmentSelector)?.getAttribute('aria-checked') === 'true';
            if (isChecked) switchedAtMs = Math.min(switchedAtMs, elapsedMs);
            if (!document.querySelector(wheelSelector) || elapsedMs > waitLimitMs) {
              resolve({ switchedAtMs, removedAtMs: elapsedMs });
              return;
            }
            requestAnimationFrame(watch);
          }
          segment.click();
          watch();
        }),
      WHEEL_SELECTOR,
      name,
      MOTION_WAIT_LIMIT_MS,
    );
  }

  private async kindSwitch(name: string): Promise<WebdriverIO.Element> {
    const switches = await this.kindSettings()
      .$$('[role="switch"]')
      .filter(async (candidate) =>
        String(await candidate.getProperty('textContent'))
          .trim()
          .startsWith(name),
      );
    const [kindSwitch] = switches;
    if (!kindSwitch) throw new Error(`No kind switch named ${name}`);
    return kindSwitch;
  }
}
