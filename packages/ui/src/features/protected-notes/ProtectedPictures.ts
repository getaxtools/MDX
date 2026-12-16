import { imageMarkdown, pastedImageName, protectedAttachmentPath } from '@mdx/core';
import type { MessageKey } from '@mdx/i18n';
import {
  ProtectedNotesError,
  protectedNoteIdOf,
  type AddedProtectedAttachment,
  type DocumentLocation,
  type ProtectedNotesFailure,
  type ProtectedNotesPort,
} from '@mdx/platform';

/** A pasted picture is not named after its note, whose title stays inside the section. */
const PASTED_PICTURE_STEM = 'image';

interface PictureSection {
  /** The notes location's folder, as the native side is asked about it. */
  readonly path: string;
  readonly key: string;
}

export interface ProtectedPicturesDependencies {
  readonly protectedNotes: Pick<ProtectedNotesPort, 'addPastedAttachment' | 'addDroppedAttachment' | 'list'>;
  /** The shown section while it is unlocked and no folder warning waits. */
  readonly changeableSection: () => PictureSection | undefined;
  readonly showNotice: (key: MessageKey, values?: Readonly<Record<string, string>>) => void;
  readonly noticesFromNow: () => (key: MessageKey, values: Readonly<Record<string, string>>) => void;
  readonly now: () => Date;
  /** Pictures were added to the section, so its list is read again before they are shown. */
  readonly onSealed: () => void;
}

interface PictureToSeal {
  readonly name: string;
  readonly seal: (sectionPath: string) => Promise<AddedProtectedAttachment>;
}

interface NoteInSection {
  readonly sectionPath: string;
  readonly folder: string;
}

const PICTURE_PROBLEMS: Partial<Record<ProtectedNotesFailure, MessageKey>> = {
  tooLarge: 'protectedNotes.attachments.tooLarge',
  invalidRequest: 'protectedNotes.attachments.notAPicture',
};

function problemKeyOf(error: unknown): MessageKey {
  const failure = error instanceof ProtectedNotesError ? error.failure : undefined;
  return (failure && PICTURE_PROBLEMS[failure]) ?? 'protectedNotes.attachments.failed';
}

/** Seals pasted and dropped pictures into the protected section of the note they are added to. */
export class ProtectedPictures {
  constructor(private readonly dependencies: ProtectedPicturesDependencies) {}

  /** Returns the link to put where the paste was; undefined when the picture was not added. */
  async pastePicture(location: DocumentLocation, bytes: Uint8Array): Promise<string | undefined> {
    const name = pastedImageName(PASTED_PICTURE_STEM, this.dependencies.now());
    const { protectedNotes } = this.dependencies;
    const [link] = await this.sealEach(location, [
      { name, seal: (sectionPath) => protectedNotes.addPastedAttachment(sectionPath, { name, bytes }) },
    ]);
    return link;
  }

  /** Returns a link for each dropped picture that was added. */
  addDroppedPictures(location: DocumentLocation, paths: readonly string[]): Promise<string[]> {
    const { protectedNotes } = this.dependencies;
    return this.sealEach(
      location,
      paths.map((path) => ({
        name: fileNameOf(path),
        seal: (sectionPath) => protectedNotes.addDroppedAttachment(sectionPath, path),
      })),
    );
  }

  private async sealEach(location: DocumentLocation, pictures: readonly PictureToSeal[]): Promise<string[]> {
    const showSealNotice = this.dependencies.noticesFromNow();
    const note = await this.noteInSection(location);
    if (!note) return [];
    const links: string[] = [];
    for (const picture of pictures) {
      const link = await this.sealed(note, picture).catch((error: unknown) => {
        showSealNotice(problemKeyOf(error), { name: picture.name });
        return undefined;
      });
      if (link !== undefined) links.push(link);
    }
    if (links.length > 0) this.dependencies.onSealed();
    return links;
  }

  private async sealed(note: NoteInSection, picture: PictureToSeal): Promise<string> {
    const { fileName } = await picture.seal(note.sectionPath);
    return imageMarkdown(protectedAttachmentPath(note.folder, fileName));
  }

  /** A link is relative to the note's folder, so the note must still be in the shown, unlocked section. */
  private async noteInSection(location: DocumentLocation): Promise<NoteInSection | undefined> {
    const { changeableSection, protectedNotes, showNotice } = this.dependencies;
    const section = changeableSection();
    const noteId = section ? protectedNoteIdOf(location, section.key) : undefined;
    if (!section || noteId === undefined) {
      showNotice('protectedNotes.attachments.sectionNotShown');
      return undefined;
    }
    const listed = await protectedNotes.list(section.path).catch(() => []);
    const note = listed.find((summary) => summary.noteId === noteId && summary.kind === 'note');
    if (note) return { sectionPath: section.path, folder: note.folder };
    showNotice('protectedNotes.attachments.noteGone');
    return undefined;
  }
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).at(-1) ?? path;
}
