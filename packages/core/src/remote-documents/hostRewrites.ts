import { HOST_RULES, type HostRule, type RuleInput, type RuleOutput } from './hostRules';
import { parseWebAddress, type WebAddress } from './parseWebAddress';

export function ruleInputOf(address: WebAddress): RuleInput {
  return {
    hostname: address.hostname,
    segments: address.path.slice(1).split('/'),
    query: new URLSearchParams(address.query),
  };
}

export function addressFromRule(address: WebAddress, output: RuleOutput): WebAddress | undefined {
  const host = output.hostname ?? address.host;
  const result = parseWebAddress(`https://${host}/${output.segments.join('/')}${output.query}`);
  return result.ok ? result.address : undefined;
}

function firstRewrite(
  address: WebAddress,
  choose: (rule: HostRule, input: RuleInput) => RuleOutput | undefined,
): WebAddress | undefined {
  const input = ruleInputOf(address);
  for (const rule of HOST_RULES) {
    const output = choose(rule, input);
    const rewritten = output && addressFromRule(address, output);
    if (rewritten) return rewritten;
  }
  return undefined;
}

/** The address of the raw file for the web page of a file on a known host; any other address is returned as it is. */
export function toRawAddress(address: WebAddress): WebAddress {
  if (toPageAddress(address)) return address;
  return firstRewrite(address, (rule, input) => rule.pageToRaw(input)) ?? address;
}

/** The web page that shows a raw file, or undefined when the host is not known or the file has no page. */
export function toPageAddress(address: WebAddress): WebAddress | undefined {
  return firstRewrite(address, (rule, input) => rule.rawToPage(input));
}
