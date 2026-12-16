import { describe, expect, it } from 'vitest';
import { isAgentFileLocation } from './isAgentFileLocation';
import { Ruleset } from './Ruleset';

describe('isAgentFileLocation', () => {
  const ruleset = Ruleset.bundled();

  it('recognises an agent file by its local path', () => {
    expect(isAgentFileLocation('C:\\Project\\agents.md', ruleset)).toBe(true);
  });

  it('recognises an agent file by its web address', () => {
    expect(isAgentFileLocation('https://example.test/project/agents.md', ruleset)).toBe(true);
  });

  it('leaves an ordinary document alone', () => {
    expect(isAgentFileLocation('C:\\Project\\README.md', ruleset)).toBe(false);
  });

  it('answers for a web address whose path holds an escape that is not text', () => {
    expect(isAgentFileLocation('https://example.test/%FF.md', ruleset)).toBe(false);
  });

  it('still recognises an agent file beside an escape that is not text', () => {
    expect(isAgentFileLocation('https://example.test/%FF/agents.md', ruleset)).toBe(true);
  });

  it('answers for an address holding a lone surrogate escape', () => {
    expect(isAgentFileLocation('https://example.test/%ED%A0%80.md', ruleset)).toBe(false);
  });

  it('has no answer for an empty location', () => {
    expect(isAgentFileLocation('', ruleset)).toBe(false);
    expect(isAgentFileLocation(undefined, ruleset)).toBe(false);
  });
});
