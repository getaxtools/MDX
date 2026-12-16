import { describe, expect, it } from 'vitest';
import { matchesQuery } from './matchesQuery';

describe('matchesQuery', () => {
  it('matches any text against every word of a query', () => {
    expect(matchesQuery('clear data', 'Privacy: Clear All Data')).toBe(true);
    expect(matchesQuery('clear cache', 'Privacy: Clear All Data')).toBe(false);
  });

  it('ignores accents on either side', () => {
    expect(matchesQuery('cafe', 'Notes from the Café')).toBe(true);
    expect(matchesQuery('café', 'Notes from the cafe')).toBe(true);
  });

  it('matches everything with a query of no words', () => {
    expect(matchesQuery('  ', 'Anything')).toBe(true);
  });
});
