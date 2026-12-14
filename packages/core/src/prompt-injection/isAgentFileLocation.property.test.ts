import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAgentFileLocation } from './isAgentFileLocation';
import { Ruleset } from './Ruleset';

const ruleset = Ruleset.bundled();
const percentEscape = fc
  .integer({ min: 0, max: 255 })
  .map((byte) => `%${byte.toString(16).padStart(2, '0').toUpperCase()}`);

describe('isAgentFileLocation', () => {
  it('answers for any web address, whatever its escapes decode to', () => {
    fc.assert(
      fc.property(fc.array(percentEscape, { minLength: 1, maxLength: 12 }), (escapes) => {
        const location = `https://example.invalid/${escapes.join('')}/notes.md`;

        expect(typeof isAgentFileLocation(location, ruleset)).toBe('boolean');
      }),
    );
  });

  it('answers for any text at all', () => {
    fc.assert(
      fc.property(fc.string(), (location) => {
        expect(typeof isAgentFileLocation(location, ruleset)).toBe('boolean');
      }),
    );
  });
});
