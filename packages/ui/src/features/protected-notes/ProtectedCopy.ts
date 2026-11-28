import {
  isProtectedNoteIn,
  isProtectedNoteLocation,
  type DocumentLocation,
  type ProtectedNotesPort,
} from '@mdx/platform';
import type { MessageKey } from '@mdx/i18n';

export interface ProtectedCopyDependencies {
  activeLocation(): DocumentLocation | undefined;
  /** The notes location whose protected section this window shows, by path and canonical key. */
  shownSection(): { readonly path: string; readonly key: string } | undefined;
  protectedNotes: Pick<ProtectedNotesPort, 'copyText'>;
  writePlainText(text: string): Promise<void>;
  showNotice(key: MessageKey): void;
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Text copied or cut from a protected note goes through its section, which keeps it out of clipboard
 * history and empties the clipboard when the section locks, instead of the browser's own clipboard.
 */
export class ProtectedCopy {
  private copiesInOrder: Promise<void> = Promise.resolve();

  constructor(private readonly dependencies: ProtectedCopyDependencies) {}

  /**
   * Takes over a copy or cut while a protected note is active. The source editor of a protected note
   * copies through `writeText` itself; an editor that does not, such as the equation editor, puts its
   * selection on the event and cancels it before this runs.
   */
  handleClipboardEvent(event: ClipboardEvent): Promise<void> {
    const location = this.dependencies.activeLocation();
    if (!location || !isProtectedNoteLocation(location)) return Promise.resolve();
    const wasHandledByTheEditor = event.defaultPrevented;
    const text = wasHandledByTheEditor
      ? (event.clipboardData?.getData('text/plain') ?? '')
      : selectedTextOf(event.target);
    const removeCutText =
      event.type === 'cut' && !wasHandledByTheEditor ? cutTextRemover(event.target) : undefined;
    event.preventDefault();
    event.clipboardData?.clearData();
    if (!text) return Promise.resolve();
    return this.copyFromProtectedNote(location, text).then(removeCutText, () => undefined);
  }

  /**
   * Copies text a button or menu of `source` asked for, judged by the document the text came from
   * rather than the active one; rejects when it was not copied.
   */
  writeText(text: string, source: DocumentLocation): Promise<void> {
    if (!isProtectedNoteLocation(source)) return this.dependencies.writePlainText(text);
    return this.copyFromProtectedNote(source, text);
  }

  /**
   * Copies text of the section this window shows that belongs to no note, such as its recovery key at
   * set-up; rejects when it was not copied, and never falls back to the browser clipboard.
   */
  copyFromShownSection(text: string): Promise<void> {
    const sectionAsked = this.dependencies.shownSection();
    return this.inOrder(async () => {
      if (!sectionAsked) throw new Error('This window shows no protected section');
      if (this.dependencies.shownSection()?.key !== sectionAsked.key)
        throw new Error('This window shows another protected section now');
      await this.dependencies.protectedNotes.copyText(sectionAsked.path, text);
    });
  }

  private copyFromProtectedNote(location: DocumentLocation, text: string): Promise<void> {
    return this.inOrder(() => this.copyThroughSection(location, text));
  }

  /** Copies run one at a time, so the clipboard ends with the last one asked for. */
  private inOrder(copy: () => Promise<void>): Promise<void> {
    const copied = this.copiesInOrder.then(copy);
    this.copiesInOrder = copied.catch(() => undefined);
    return copied;
  }

  private async copyThroughSection(location: DocumentLocation, text: string): Promise<void> {
    try {
      const section = this.dependencies.shownSection();
      if (!section || !isProtectedNoteIn(location, section.key))
        throw new Error('The protected note is not in the section this window shows');
      await this.dependencies.protectedNotes.copyText(section.path, text);
    } catch (error) {
      this.dependencies.showNotice('protectedNotes.copy.failed');
      throw error;
    }
  }
}

function isTextField(target: EventTarget | null): target is TextField {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

function selectedTextOf(target: EventTarget | null): string {
  if (!isTextField(target)) return globalThis.getSelection()?.toString() ?? '';
  return target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? 0);
}

/** Text cut from a box is removed once it is on the clipboard, and only if the box still holds it. */
function cutTextRemover(target: EventTarget | null): (() => void) | undefined {
  if (!isTextField(target) || target.readOnly || target.disabled) return undefined;
  const { value, selectionStart, selectionEnd } = target;
  if (selectionStart === null || selectionEnd === null || selectionStart === selectionEnd) return undefined;
  return () => {
    if (target.value !== value) return;
    target.setRangeText('', selectionStart, selectionEnd, 'end');
    target.dispatchEvent(new Event('input', { bubbles: true }));
  };
}
