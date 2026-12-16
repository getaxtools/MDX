import { describe, expect, it } from 'vitest';
import { clipboardTextFromOutput } from './WindowsClipboard';

describe('clipboardTextFromOutput', () => {
  it('reads the text of a clipboard that holds text', () => {
    expect(clipboardTextFromOutput('"PIN 4821"\r\n')).toBe('PIN 4821');
  });

  it('reads a clipboard that holds nothing as no text', () => {
    expect(clipboardTextFromOutput('null\r\n')).toBeNull();
  });

  it('reads an empty answer as no text, as when the clipboard holds only a picture', () => {
    expect(clipboardTextFromOutput('')).toBeNull();
    expect(clipboardTextFromOutput('\r\n')).toBeNull();
  });
});
