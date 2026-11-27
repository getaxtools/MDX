const COMBINING_MARKS = /\p{M}/gu;

/** True when the text contains every word of the query, ignoring case and accents. */
export function matchesQuery(query: string, text: string): boolean {
  const words = foldForSearch(query).split(/\s+/u).filter(Boolean);
  const searchable = foldForSearch(text);
  return words.every((word) => searchable.includes(word));
}

function foldForSearch(text: string): string {
  return text.normalize('NFD').replace(COMBINING_MARKS, '').toLocaleLowerCase();
}
