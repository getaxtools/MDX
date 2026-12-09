/** 10 MiB: above this, counted in UTF-16 code units, only the character rules run; the result says so. */
export const CHARACTERS_ONLY_LENGTH = 10_485_760;

export function isCheckedForCharactersOnly(text: string): boolean {
  return text.length > CHARACTERS_ONLY_LENGTH;
}
