import type { NoteHeading } from '@mdx/platform';

const HEADING_LINE = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/u;
const TAG = /(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/gu;
const WIKI_LINK_TARGET = /\[\[([^\]|#]+)/g;
const FENCE = /^\s*(```|~~~)/;

/** Text without case and accents, the way the app's index compares words. */
export function foldedText(text: string): string {
  return text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase();
}

/** Lines outside fenced code blocks, with their numbers counted from 1. */
export function proseLines(text: string): { readonly lineNumber: number; readonly line: string }[] {
  let isInFence = false;
  const lines: { lineNumber: number; line: string }[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (FENCE.test(line)) isInFence = !isInFence;
    else if (!isInFence) lines.push({ lineNumber: index + 1, line });
  });
  return lines;
}

export function tagsOf(text: string): string[] {
  const tags = new Set<string>();
  for (const { line } of proseLines(text))
    for (const match of line.matchAll(TAG)) if (match[1] !== undefined) tags.add(match[1]);
  return [...tags];
}

export function headingsOf(text: string): NoteHeading[] {
  return proseLines(text).flatMap(({ line }) => {
    const match = HEADING_LINE.exec(line);
    return match?.[1] && match[2] !== undefined ? [{ level: match[1].length, text: match[2] }] : [];
  });
}

export interface WikiLinkTarget {
  readonly lineNumber: number;
  readonly line: string;
  readonly target: string;
  /** Where the target starts in the line. */
  readonly start: number;
}

export function wikiLinkTargetsOf(text: string): WikiLinkTarget[] {
  return proseLines(text).flatMap(({ lineNumber, line }) =>
    [...line.matchAll(WIKI_LINK_TARGET)].flatMap((match) =>
      match[1] === undefined ? [] : [{ lineNumber, line, target: match[1], start: match.index + 2 }],
    ),
  );
}

export function noteNameOf(notePath: string): string {
  return (notePath.split('/').at(-1) ?? notePath).replace(/\.[^.]+$/, '');
}

export function pathWithoutExtension(notePath: string): string {
  return notePath.replace(/\.[^.]+$/, '');
}

export function folderOf(notePath: string): string {
  return notePath.split('/').slice(0, -1).join('/');
}

/** Whether a link target written in a note names the note: by its name, or by the end of its path. */
export function doesTargetNameNote(target: string, notePath: string): boolean {
  const wanted = foldedText(target.trim().replaceAll('\\', '/'));
  const path = foldedText(pathWithoutExtension(notePath));
  return path === wanted || path.endsWith(`/${wanted}`);
}
