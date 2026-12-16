import { configDefaults, defineConfig } from 'vitest/config';
import { DESKTOP_SUITE_OPTIONS } from './desktopSuiteOptions';
import { BUDGET_SPEC_PATTERN } from './support/assertsBudget';

export default defineConfig({
  test: {
    ...DESKTOP_SUITE_OPTIONS,
    name: 'desktop-ui',
    include: ['desktop/**/*.spec.ts'],
    exclude: [...configDefaults.exclude, BUDGET_SPEC_PATTERN],
  },
});
