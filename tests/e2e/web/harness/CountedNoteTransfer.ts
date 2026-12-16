import { InMemoryNoteTransfer } from '@mdx/platform';

/** Note transfers that count how often the folder picker for importing was asked. */
export class CountedNoteTransfer extends InMemoryNoteTransfer {
  importPickCount = 0;

  override pickImportFolder(): Promise<string | undefined> {
    this.importPickCount += 1;
    return super.pickImportFolder();
  }
}
