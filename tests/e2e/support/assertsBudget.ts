export const BUDGET_SPEC_PATTERN = '**/*.budget.spec.ts';
const BUDGET_SPEC_SUFFIX = '.budget.spec.ts';

const LIMIT_ARGUMENT = /\.toBeLessThan(?:OrEqual)?\(\s*([A-Z][A-Z0-9_]*)\s*,?\s*\)/g;
const BUDGET_LIMIT_NAME = /BUDGET|CEILING|_MS$|_MB$/;
const MEASURING_SUPPORT = /support\/(?:appMemory|appProcessorTime)'/;

export function isBudgetSpec(specPath: string): boolean {
  return specPath.endsWith(BUDGET_SPEC_SUFFIX);
}

/**
 * A spec asserts a budget when it holds a measurement against a named limit (a name with BUDGET or
 * CEILING in it, or ending in _MS or _MB), or when it measures memory or processor use. A wait with a
 * deadline is not a budget.
 */
export function assertsBudget(specSource: string): boolean {
  const limits = [...specSource.matchAll(LIMIT_ARGUMENT)].map((match) => match[1] ?? '');
  return limits.some((limit) => BUDGET_LIMIT_NAME.test(limit)) || MEASURING_SUPPORT.test(specSource);
}
