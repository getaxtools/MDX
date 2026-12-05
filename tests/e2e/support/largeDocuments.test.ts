import { describe, expect, it } from 'vitest';
import { largeDocument } from './largeDocuments';

const ONE_MEGABYTE = 1_000_000;

describe('largeDocument', () => {
  it('the generated 1 MB document has every block kind', () => {
    const text = largeDocument(ONE_MEGABYTE);

    for (const block of [
      /^## Section \d+$/m,
      /^### Details of section \d+$/m,
      /^- First point with \$x\^2/m,
      /^1\. Ordered first$/m,
      /^- \[x\] A done task$/m,
      /^\| Row \d+ \|/m,
      /^```ts$/m,
      /^\$\$$/m,
      /^> \[!NOTE\]$/m,
      /^<details>/m,
      /^---$/m,
      /^\[\^note\d+\]: /m,
    ]) {
      expect(text).toMatch(block);
    }
  });

  it('comes close to the size asked for without going over it', () => {
    const size = Buffer.byteLength(largeDocument(ONE_MEGABYTE));

    expect(size).toBeLessThanOrEqual(ONE_MEGABYTE);
    expect(size).toBeGreaterThan(ONE_MEGABYTE * 0.99);
  });

  it('defines a footnote for every reference', () => {
    const text = largeDocument(100_000);
    const references = new Set(text.match(/\[\^note\d+\](?!:)/g));
    const definitions = new Set(text.match(/^\[\^note\d+\](?=:)/gm));

    expect(references).toEqual(definitions);
  });
});
