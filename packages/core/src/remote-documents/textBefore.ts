/** The text up to the first marker, or all of it when there is none. */
export function textBefore(text: string, marker: string): string {
  const markerIndex = text.indexOf(marker);
  return markerIndex === -1 ? text : text.slice(0, markerIndex);
}
