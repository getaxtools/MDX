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

/** Pictures of notes no longer on screen are revoked beyond this much (64 MiB); the note on screen keeps all of its own. */
export const MAX_KEPT_PICTURE_BYTES = 67_108_864;

interface PictureSection {
  readonly path: string;
  readonly key: string;
}

export interface ProtectedPictureUrlsDependencies {
  readonly protectedNotes: Pick<ProtectedNotesPort, 'list' | 'openAttachment'>;
  /** The shown section while it is unlocked and no folder warning waits. */
  readonly changeableSection: () => PictureSection | undefined;
  /** The canonical key of the note the window shows; its pictures are never revoked to make room. */
  readonly shownNoteKey: () => string | undefined;
  readonly maxKeptBytes?: number;
  readonly objectUrls: PictureObjectUrls;
  /** A picture or the section's list is ready, so the documents that show them are drawn again. */
  readonly onChange: () => void;
}

interface KeptPicture {
  readonly url: string;
  readonly sizeBytes: number;
}

interface SectionListing {
  readonly sectionKey: string;
  readonly summaries: readonly ProtectedNoteSummary[];
}

/**
 * Gives the pictures a protected note links to addresses that live only in memory, so a decrypted
 * picture is never written to disk. Every address is revoked when the section locks or is no longer
 * shown, and the addresses of notes that are not on screen are revoked when more room is needed.
 */
export class ProtectedPictureUrls {
  private listing: SectionListing | undefined;
  private isListing = false;
  private isListingStale = false;
  private hasListingFailed = false;
  private listingGeneration = 0;
  private pictureGeneration = 0;
  /** Oldest asked for first. */
  private readonly keptPictures = new Map<string, KeptPicture>();
  private readonly askingNotes = new Map<string, Set<string>>();
  /** Asked for or opened since the documents were last told; never revoked before they have drawn them. */
  private readonly pendingPictures = new Set<string>();
  private readonly opening = new Set<string>();
  private readonly unopenable = new Set<string>();
  private lastShownNoteKey: string | undefined;
  private currentVersion: object = {};

  constructor(private readonly dependencies: ProtectedPictureUrlsDependencies) {}

  /** The address of a picture the note links to; undefined while it opens or when it is not in the section. */
  urlOf(location: DocumentLocation, source: string): string | undefined {
    this.releasePendingPicturesOfALeftNote();
    const section = this.dependencies.changeableSection();
    const noteId = section ? protectedNoteIdOf(location, section.key) : undefined;
    if (!section || noteId === undefined) return undefined;
    const summaries = this.summariesOf(section);
    const note = summaries.find((summary) => summary.noteId === noteId && summary.kind === 'note');
    const pictureId = note ? protectedAttachmentFor(summaries, note.folder, source) : undefined;
    const picture = summaries.find((summary) => summary.noteId === pictureId);
    if (!picture) return undefined;
    this.noteAsksFor(location.canonicalKey, picture.noteId);
    const kept = this.keptPictures.get(picture.noteId);
    this.pendingPictures.add(picture.noteId);
    if (kept === undefined) this.startOpening(section, picture);
    else this.markAsAskedForLast(picture.noteId, kept);
    return kept?.url;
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
    for (const { url } of this.keptPictures.values()) this.dependencies.objectUrls.revoke(url);
    this.keptPictures.clear();
    this.askingNotes.clear();
    this.pendingPictures.clear();
    this.lastShownNoteKey = undefined;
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
      const url = this.dependencies.objectUrls.create(pictureBlob(bytes, mediaType));
      this.keptPictures.set(noteId, { url, sizeBytes: bytes.length });
      this.pendingPictures.add(noteId);
      this.revokePicturesOffScreenOverTheBound();
      this.changed();
    } catch {
      if (generation === this.pictureGeneration) this.unopenable.add(noteId);
    } finally {
      bytes?.fill(0);
      if (generation === this.pictureGeneration) this.opening.delete(noteId);
    }
  }

  private markAsAskedForLast(pictureId: string, kept: KeptPicture): void {
    this.keptPictures.delete(pictureId);
    this.keptPictures.set(pictureId, kept);
  }

  /** Another note on screen means what the last one asked for may be revoked again. */
  private releasePendingPicturesOfALeftNote(): void {
    const shownKey = this.dependencies.shownNoteKey();
    if (shownKey === this.lastShownNoteKey) return;
    this.lastShownNoteKey = shownKey;
    this.pendingPictures.clear();
  }

  private noteAsksFor(noteKey: string, pictureId: string): void {
    const askingNotes = this.askingNotes.get(pictureId) ?? new Set<string>();
    askingNotes.add(noteKey);
    this.askingNotes.set(pictureId, askingNotes);
  }

  private revokePicturesOffScreenOverTheBound(): void {
    const { maxKeptBytes = MAX_KEPT_PICTURE_BYTES, objectUrls, shownNoteKey } = this.dependencies;
    const shownKey = shownNoteKey();
    let keptBytes = 0;
    for (const { sizeBytes } of this.keptPictures.values()) keptBytes += sizeBytes;
    for (const [pictureId, { url, sizeBytes }] of this.keptPictures) {
      if (keptBytes <= maxKeptBytes) return;
      if (this.pendingPictures.has(pictureId)) continue;
      if (shownKey !== undefined && this.askingNotes.get(pictureId)?.has(shownKey) === true) continue;
      objectUrls.revoke(url);
      this.keptPictures.delete(pictureId);
      this.askingNotes.delete(pictureId);
      keptBytes -= sizeBytes;
    }
  }

  private changed(): void {
    this.pendingPictures.clear();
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
