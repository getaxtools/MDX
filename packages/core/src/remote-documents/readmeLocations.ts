import type { DocumentLocation } from '@mdx/platform';
import { parseWebAddress } from './parseWebAddress';
import { readmeCandidates } from './readmeCandidates';
import { webDocumentLocation } from './webDocumentLocation';

/** Where the README of a repository home address may show, in the order to try; empty for any other address. */
export function readmeLocations(address: string): readonly DocumentLocation[] {
  const parsed = parseWebAddress(address);
  if (!parsed.ok) return [];
  return readmeCandidates(parsed.address).flatMap((candidate) => webDocumentLocation(candidate.href) ?? []);
}
