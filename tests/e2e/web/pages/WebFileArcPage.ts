import { createTranslator } from '@mdx/i18n';
import type { Locator, Page } from 'playwright-core';
import { expect } from 'vitest';

const translator = createTranslator();
const ARC_LABEL_KEYS = { files: 'fileArc.label', notes: 'fileArc.notes.label' } as const;
const DOCUMENT_AREA_SELECTOR = '.reading-area main';
/** Longer than any open, so an arc that never shows fails the test instead of hanging it. */
const OPEN_WAIT_LIMIT_MS = 2000;

/**
 * Drives the file arc with synthetic events: Ctrl has to stay held between steps, which a
 * keyboard press of one key does not do.
 */
export class WebFileArcPage {
  private readonly arc: Locator;
  private readonly openArc: Locator;

  /** The arc of a Markdown viewer workspace moves between files, a Notes workspace's between notes. */
  constructor(
    private readonly page: Page,
    wording: keyof typeof ARC_LABEL_KEYS = 'files',
  ) {
    this.arc = page.locator(
      `[role="listbox"][aria-label="${translator.translate(ARC_LABEL_KEYS[wording])}"]`,
    );
    this.openArc = this.arc.and(page.locator(':not([inert])'));
  }

  async holdControl(): Promise<void> {
    await this.dispatchKey('keydown', { key: 'Control', ctrlKey: true });
  }

  async letGoOfControl(): Promise<void> {
    await this.dispatchKey('keyup', { key: 'Control' });
  }

  /** Ctrl+Down or Ctrl+Up while Ctrl is held. */
  async pressArrow(key: 'ArrowDown' | 'ArrowUp'): Promise<void> {
    await this.dispatchKey('keydown', { key, ctrlKey: true });
    await this.dispatchKey('keyup', { key, ctrlKey: true });
  }

  async pressWithControl(key: string): Promise<void> {
    await this.dispatchKey('keydown', { key, ctrlKey: true });
  }

  /** One notch of the mouse wheel over the document, down for a positive delta. */
  async turnWheelOverDocument(deltaY: number): Promise<boolean> {
    return this.page.evaluate(
      ({ selector, wheel }) => {
        const area = document.querySelector(selector);
        if (!area) throw new Error('no document area');
        return area.dispatchEvent(new WheelEvent('wheel', { ...wheel, bubbles: true, cancelable: true }));
      },
      { selector: DOCUMENT_AREA_SELECTOR, wheel: { deltaY, ctrlKey: true } },
    );
  }

  async waitForOpen(): Promise<void> {
    await this.openArc.waitFor({ timeout: OPEN_WAIT_LIMIT_MS });
  }

  async waitForClosed(): Promise<void> {
    await expect.poll(() => this.arc.count(), { message: 'The file arc never closed' }).toBe(0);
  }

  async isOpen(): Promise<boolean> {
    return (await this.openArc.count()) > 0;
  }

  /** The highlighted entry's file name, read from its accessible name `name, n of N`. */
  async highlightedName(): Promise<string> {
    const label =
      (await this.openArc.locator('[role="option"][aria-selected="true"]').getAttribute('aria-label')) ?? '';
    return label.split(', ')[0] ?? '';
  }

  private async dispatchKey(
    type: 'keydown' | 'keyup',
    init: { readonly key: string; readonly ctrlKey?: boolean },
  ): Promise<void> {
    await this.page.evaluate(
      ({ eventType, keyboardEvent }) => {
        const target = document.activeElement ?? document.body;
        target.dispatchEvent(
          new KeyboardEvent(eventType, { ...keyboardEvent, bubbles: true, cancelable: true }),
        );
      },
      { eventType: type, keyboardEvent: init },
    );
  }
}
