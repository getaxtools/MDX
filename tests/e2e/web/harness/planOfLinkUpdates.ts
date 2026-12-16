import {
  InMemoryNoteFiles,
  type ChangedLine,
  type LinkEdit,
  type LinkUpdatePlan,
  type NoteLinkUpdates,
  type NoteMoveInLocation,
} from '@mdx/platform';
import { doesTargetNameNote, noteNameOf, pathWithoutExtension } from './noteTextFacts';

const WIKI_LINK_TARGET = /\[\[([^\]|#]+)/g;

/**
 * The wiki-link targets that name a note by its old name or path and would name the new one. A link
 * written with a path keeps its path form; every other link gets the new name, which is not checked
 * for being the only note of that name.
 */
export function planOfLinkUpdates(
  notes: readonly { readonly path: string; readonly text: string }[],
  moved: NoteMoveInLocation,
): LinkUpdatePlan {
  const updates = notes
    .filter(({ path }) => path.toLowerCase() !== moved.to.toLowerCase())
    .flatMap(({ path, text }) => {
      const update = updateOfNote(path, text, moved);
      return update ? [update] : [];
    });
  return { notes: updates, notUpdated: [] };
}

function updateOfNote(path: string, text: string, moved: NoteMoveInLocation): NoteLinkUpdates | undefined {
  const matches = [...text.matchAll(WIKI_LINK_TARGET)].filter(
    (match) => match[1] !== undefined && doesTargetNameNote(match[1], moved.from),
  );
  if (matches.length === 0) return undefined;
  const encoder = new TextEncoder();
  const edits: LinkEdit[] = matches.map((match) => {
    const before = match[1] ?? '';
    const start = encoder.encode(text.slice(0, match.index + 2)).length;
    return { start, end: start + encoder.encode(before).length, before, after: newTargetFor(before, moved) };
  });
  const editedText = [...matches]
    .reverse()
    .reduce(
      (edited, match) =>
        edited.slice(0, match.index + 2) +
        newTargetFor(match[1] ?? '', moved) +
        edited.slice(match.index + 2 + (match[1]?.length ?? 0)),
      text,
    );
  return {
    path,
    pathOnceUndone: path,
    contentHash: InMemoryNoteFiles.contentHashOf(text),
    edits,
    lines: changedLines(text, editedText),
  };
}

function newTargetFor(oldTarget: string, moved: NoteMoveInLocation): string {
  return oldTarget.includes('/') ? pathWithoutExtension(moved.to) : noteNameOf(moved.to);
}

function changedLines(before: string, after: string): ChangedLine[] {
  const afterLines = after.split(/\r?\n/);
  return before
    .split(/\r?\n/)
    .flatMap((line, index) =>
      line === afterLines[index]
        ? []
        : [{ lineNumber: index + 1, before: line, after: afterLines[index] ?? '' }],
    );
}
