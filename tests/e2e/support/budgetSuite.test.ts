import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import budgetSuite from '../vitest.budget.config';
import desktopSuite from '../vitest.desktop.config';
import { assertsBudget, BUDGET_SPEC_PATTERN, isBudgetSpec } from './assertsBudget';

const DESKTOP_SPECS_FOLDER = join(import.meta.dirname, '..', 'desktop');

function desktopSpecs(): { readonly name: string; readonly source: string }[] {
  return readdirSync(DESKTOP_SPECS_FOLDER, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.spec.ts'))
    .map((name) => ({ name, source: readFileSync(join(DESKTOP_SPECS_FOLDER, name), 'utf8') }));
}

describe('the desktop budget suite', () => {
  it('every desktop spec that asserts a budget is in the budget suite', () => {
    const outside = desktopSpecs().filter(({ name, source }) => assertsBudget(source) && !isBudgetSpec(name));

    expect(outside.map(({ name }) => name)).toEqual([]);
  });

  it('every spec in the budget suite asserts a budget', () => {
    const inside = desktopSpecs().filter(({ name }) => isBudgetSpec(name));

    expect(inside.length).toBeGreaterThan(0);
    expect(inside.filter(({ source }) => !assertsBudget(source)).map(({ name }) => name)).toEqual([]);
  });

  it('the normal desktop suite leaves the budget specs to the budget suite', () => {
    expect(desktopSuite.test?.include).toEqual(['desktop/**/*.spec.ts']);
    expect(desktopSuite.test?.exclude).toContain(BUDGET_SPEC_PATTERN);
    expect(budgetSuite.test?.include).toEqual([BUDGET_SPEC_PATTERN.replace('**/', 'desktop/**/')]);
  });

  it('the budget suite runs one spec file at a time', () => {
    expect(budgetSuite.test?.fileParallelism).toBe(false);
  });
});

describe('a spec that asserts a budget', () => {
  it.each([
    ['a time limit', 'expect(openingMs).toBeLessThan(OPEN_BUDGET_MS);'],
    ['a limit given in milliseconds', 'expect(median).toBeLessThan(FRAME_MS);'],
    ['a limit on a long frame', 'expect(longestFrameMs).toBeLessThan(\n    OPENING_FRAME_CEILING_MS,\n  );'],
    ['a memory limit', 'expect(extra).toBeLessThan(EXTRA_BUDGET_MB);'],
    ['a processor limit', 'expect(percent).toBeLessThanOrEqual(IDLE_BUDGET_PERCENT_OF_ONE_CORE);'],
    ['a memory measurement', "import { privateWorkingSetMegabytes } from '../../support/appMemory';"],
    [
      'a processor measurement',
      "import { processorSecondsByProcess } from '../../support/appProcessorTime';",
    ],
  ])('is found by %s', (_name, source) => {
    expect(assertsBudget(source)).toBe(true);
  });

  it.each([
    ['a wait for something to appear', 'await work.waitForExist({ timeout: INDEX_WAIT_MS });'],
    ['a deadline on a wait', 'await mainWindow.waitForBacklinksHeading(heading, OUTSIDE_CHANGE_BUDGET_MS);'],
    ['an order of two events', 'expect(switchedAtMs).toBeLessThan(removedAtMs);'],
    ['a distance on the screen', 'expect(offset).toBeLessThan(READING_PLACE_TOLERANCE_PX);'],
  ])('is not found by %s', (_name, source) => {
    expect(assertsBudget(source)).toBe(false);
  });
});

describe('the budget spec name', () => {
  it('ends in .budget.spec.ts', () => {
    expect(isBudgetSpec('render/large-documents.budget.spec.ts')).toBe(true);
    expect(isBudgetSpec('render/large-documents.spec.ts')).toBe(false);
  });
});
