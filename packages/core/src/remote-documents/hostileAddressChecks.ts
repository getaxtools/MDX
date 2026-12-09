const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}\p{Z}\p{Cs}\p{Co}\p{Cn}\\]/u;
const UNSAFE_ENCODED_CHARACTER = /%(?:[01][0-9a-f]|7f|5c)/i;
const BROKEN_PERCENT_SIGN = /%(?![0-9a-f]{2})/i;
const ENCODED_BYTE = /%([0-9a-f]{2})/gi;
const ENCODING_ROUNDS = 3;

export function hasUnsafeCharacters(text: string): boolean {
  return UNSAFE_CHARACTERS.test(text) || UNSAFE_ENCODED_CHARACTER.test(text);
}

export function hasBrokenPercentSign(text: string): boolean {
  return BROKEN_PERCENT_SIGN.test(text);
}

function isDot(segment: string): boolean {
  return segment === '.' || segment === '..';
}

function decodeOnce(segment: string): string {
  return segment.replace(ENCODED_BYTE, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function hidesDot(segment: string): boolean {
  let decoded = segment;
  for (let round = 0; round < ENCODING_ROUNDS; round += 1) {
    const next = decodeOnce(decoded);
    if (next === decoded) return false;
    decoded = next;
    if (isDot(decoded)) return true;
  }
  return false;
}

/** A segment that is "." or ".." after one or more rounds of percent-decoding. */
export function hasEncodedDotSegment(path: string): boolean {
  return path.split('/').some(hidesDot);
}

export function hasDotSegment(path: string): boolean {
  return path.split('/').some((segment) => isDot(segment) || hidesDot(segment));
}
