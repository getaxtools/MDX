import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from 'playwright-core';
import { expect } from 'vitest';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface AccessibilityViolation {
  readonly rule: string;
  readonly targets: readonly string[];
}

function areFiniteAnimationsOver(): boolean {
  return document
    .getAnimations()
    .every(
      (animation) =>
        animation.playState !== 'running' ||
        !Number.isFinite(Number(animation.effect?.getComputedTiming().endTime ?? Infinity)),
    );
}

// A colour caught halfway through a fade fails the contrast rule, so measure once every finite animation has ended.
async function waitForAnimationsToSettle(page: Page): Promise<void> {
  // Polled from here: the app's policy refuses the string evaluation a wait inside the page needs.
  await expect
    .poll(() => page.evaluate(areFiniteAnimationsOver), {
      message: 'an animation was still running before the accessibility check',
    })
    .toBe(true);
}

export async function findAccessibilityViolations(page: Page): Promise<AccessibilityViolation[]> {
  await waitForAnimationsToSettle(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).setLegacyMode(true).analyze();
  return results.violations.map((violation) => ({
    rule: violation.id,
    targets: violation.nodes.map((node) => `${node.target.join(' ')}: ${node.failureSummary ?? ''}`),
  }));
}
