import { addressFromRule, ruleInputOf } from './hostRewrites';
import { HOST_RULES } from './hostRules';
import type { WebAddress } from './parseWebAddress';

/** Where the README of a repository home address may be, in the order to try; empty for any other address. */
export function readmeCandidates(address: WebAddress): readonly WebAddress[] {
  const input = ruleInputOf(address);
  for (const rule of HOST_RULES) {
    const files = rule.readmeFiles(input);
    if (files.length > 0) return files.flatMap((output) => addressFromRule(address, output) ?? []);
  }
  return [];
}
