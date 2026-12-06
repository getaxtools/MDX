import { defineConfig } from 'vitest/config';
import { DESKTOP_SUITE_OPTIONS } from './desktopSuiteOptions';
import { BUDGET_SPEC_PATTERN } from './support/assertsBudget';

export default defineConfig({
  test: {
    ...DESKTOP_SUITE_OPTIONS,
    name: 'desktop-budgets',
    include: [`desktop/${BUDGET_SPEC_PATTERN}`],
  },
});
