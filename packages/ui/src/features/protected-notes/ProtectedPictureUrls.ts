import { protectedAttachmentFor, protectedAttachmentMediaType } from '@mdx/core';
import {
  protectedNoteIdOf,
  type DocumentLocation,
  type ProtectedNoteSummary,
  type ProtectedNotesPort,
} from '@mdx/platform';

/** Addresses for pictures held in memory, which nothing outside the window can read. */
export interface PictureObjectUrls {
  create(picture: Blob): string;
  revoke(url: string): void;
}

export const BROWSER_OBJECT_URLS: PictureObjectUrls = {
  create: (picture) => URL.createObjectURL(picture),
  revoke: (url) => URL.revokeObjectURL(url),
};

interface PictureSection {
  readonly path: string;
  readonly key: string;
}

export interface ProtectedPictureUrlsDependencies {
  readonly protectedNotes: Pick<ProtectedNotesPort, 'list' | 'openAttachment'>;
  /** The shown section while it is unlocked and no folder warning waits. */
  readonly changeableSection: () => PictureSection | undefined;
  readonly objectUrls: PictureObjectUrls;
  /** A picture or the section's list is ready, so the documents that show them are drawn again. */
  readonly onChange: () => void;
}

interface SectionListing {
  readonly sectionKey: string;
  readonly summaries: readonly ProtectedNoteSummary[];
}

/**
 * Gives the pictures a protected note links to addresses that live only in memory, so a decrypted
 * picture is never written to disk. Every address is revoked when the section locks or is no longer
 * shown.
 */
export class ProtectedPictureUrls {
  private listing: SectionListing | undefined;
  private isListing = false;
  private isListingStale = false;
  private hasListingFailed = false;
  private listingGeneration = 0;
  private pictureGeneration = 0;
  private readonly urls = new Map<string, string>();
  private readonly opening = new Set<string>();
  private readonly unopenable = new Set<string>();
  private currentVersion: object = {};

  constructor(private readonly dependencies: ProtectedPictureUrlsDependencies) {}

  /** The address of a picture the note links to; undefined while it opens or when it is not in the section. */
  urlOf(location: DocumentLocation, source: string): string | undefined {
    const section = this.dependencies.changeableSection();
    const noteId = section ? protectedNoteIdOf(location, section.key) : undefined;
    if (!section || noteId === undefined) return undefined;
    const summaries = this.summariesOf(section);
    const note = summaries.find((summary) => summary.noteId === noteId && summary.kind === 'note');
    const pictureId = note ? protectedAttachmentFor(summaries, note.folder, source) : undefined;
    const picture = summaries.find((summary) => summary.noteId === pictureId);
    if (!picture) return undefined;
    const url = this.urls.get(picture.noteId);
    if (url === undefined) this.startOpening(section, picture);
    return url;
  }

  /** The section changed, so its list is read again on the next picture asked for. */
  relist(): void {
    this.isListingStale = true;
    this.isListing = false;
    this.hasListingFailed = false;
    this.listingGeneration += 1;
  }

  /** The section locked or is no longer shown: every address is revoked and late pictures are dropped. */
  forget(): void {
    for (const url of this.urls.values()) this.dependencies.objectUrls.revoke(url);
    this.urls.clear();
    this.opening.clear();
    this.unopenable.clear();
    this.listing = undefined;
    this.isListing = false;
    this.isListingStale = false;
    this.hasListingFailed = false;
    this.listingGeneration += 1;
    this.pictureGeneration += 1;
    this.currentVersion = {};
  }

  /** A new object whenever the addresses change, so a drawn document knows it is out of date. */
  version(): object {
    return this.currentVersion;
  }

  /** A stale list is still used while the new one is read, so pictures shown already do not flicker. */
  private summariesOf(section: PictureSection): readonly ProtectedNoteSummary[] {
    const listing = this.listing?.sectionKey === section.key ? this.listing : undefined;
    const shouldList = !listing || this.isListingStale;
    if (shouldList && !this.isListing && !this.hasListingFailed) void this.list(section);
    return listing?.summaries ?? [];
  }

  private async list(section: PictureSection): Promise<void> {
    const generation = this.listingGeneration;
    this.isListing = true;
    try {
      const summaries = await this.dependencies.protectedNotes.list(section.path);
      if (generation !== this.listingGeneration) return;
      this.listing = { sectionKey: section.key, summaries };
      this.isListingStale = false;
      this.changed();
    } catch {
      if (generation === this.listingGeneration) this.hasListingFailed = true;
    } finally {
      if (generation === this.listingGeneration) this.isListing = false;
    }
  }

  private startOpening(section: PictureSection, picture: ProtectedNoteSummary): void {
    const { noteId } = picture;
    if (this.opening.has(noteId) || this.unopenable.has(noteId)) return;
    const mediaType = protectedAttachmentMediaType(picture.title);
    if (mediaType === undefined) {
      this.unopenable.add(noteId);
      return;
    }
    this.opening.add(noteId);
    void this.open(section.path, noteId, mediaType);
  }

  private async open(sectionPath: string, noteId: string, mediaType: string): Promise<void> {
    const generation = this.pictureGeneration;
    let bytes: Uint8Array | undefined;
    try {
      bytes = await this.dependencies.protectedNotes.openAttachment(sectionPath, noteId);
      if (generation !== this.pictureGeneration) return;
      this.urls.set(noteId, this.dependencies.objectUrls.create(pictureBlob(bytes, mediaType)));
      this.changed();
    } catch {
      if (generation === this.pictureGeneration) this.unopenable.add(noteId);
    } finally {
      bytes?.fill(0);
      if (generation === this.pictureGeneration) this.opening.delete(noteId);
    }
  }

  private changed(): void {
    this.currentVersion = {};
    this.dependencies.onChange();
  }
}

/** A Blob copies what it is given, so the copy made for its type is wiped as well. */
function pictureBlob(bytes: Uint8Array, mediaType: string): Blob {
  const copy = new Uint8Array(bytes);
  try {
    return new Blob([copy], { type: mediaType });
  } finally {
    copy.fill(0);
  }
}
