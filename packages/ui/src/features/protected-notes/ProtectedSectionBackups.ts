import type { MessageKey } from '@mdx/i18n';
import { ProtectedNotesError, type ProtectedNotesFailure, type ProtectedNotesPort } from '@mdx/platform';

interface BackedUpSection {
  /** The notes location's folder, as the native side is asked about it. */
  readonly path: string;
  readonly isSetUp: boolean;
  readonly isUnlocked: boolean;
}

export interface ProtectedSectionBackupsDependencies {
  readonly protectedNotes: Pick<ProtectedNotesPort, 'backUp' | 'restore' | 'saveBeforeLock'>;
  /** The shown section once its status is read, while no other section work is under way. */
  readonly idleSection: () => BackedUpSection | undefined;
  readonly whileBusy: (work: () => Promise<void>) => Promise<void>;
  /** Reads the shown section's status and notes again. */
  readonly readAgain: () => Promise<void>;
  readonly showNotice: (key: MessageKey, values?: Readonly<Record<string, string>>) => void;
}

type ProblemKeys = Partial<Record<ProtectedNotesFailure, MessageKey>>;

const BACKUP_PROBLEMS: ProblemKeys = { tooLarge: 'protectedNotes.backup.noRoom' };
const RESTORE_PROBLEMS: ProblemKeys = {
  notSetUp: 'protectedNotes.restore.notABackup',
  tampered: 'protectedNotes.restore.damaged',
  alreadySetUp: 'protectedNotes.setUp.alreadySetUp',
};

function problemOf(error: unknown, problems: ProblemKeys, fallback: MessageKey): MessageKey {
  return (error instanceof ProtectedNotesError ? problems[error.failure] : undefined) ?? fallback;
}

function failureOf(error: unknown): ProtectedNotesFailure | undefined {
  return error instanceof ProtectedNotesError ? error.failure : undefined;
}

/** Backs the shown section up, still encrypted, and restores a backup where no section is set up. */
export class ProtectedSectionBackups {
  constructor(private readonly dependencies: ProtectedSectionBackupsDependencies) {}

  async backUp(): Promise<void> {
    const section = this.dependencies.idleSection();
    if (section?.isSetUp !== true) return;
    const { protectedNotes, showNotice } = this.dependencies;
    await this.dependencies.whileBusy(async () => {
      if (section.isUnlocked && !(await this.saveEveryWindow(section.path))) {
        showNotice('protectedNotes.backup.editsNotSaved');
        return;
      }
      try {
        const folder = await protectedNotes.backUp(section.path);
        if (folder !== undefined) showNotice('protectedNotes.backup.done', { folder });
      } catch (error) {
        showNotice(problemOf(error, BACKUP_PROBLEMS, 'protectedNotes.backup.failed'));
      }
    });
  }

  /** A backup copies the files on disk, so every window saves its edits of the section's notes first. */
  private saveEveryWindow(path: string): Promise<boolean> {
    return this.dependencies.protectedNotes.saveBeforeLock(path).catch(() => false);
  }

  async restore(): Promise<void> {
    const section = this.dependencies.idleSection();
    if (section?.isSetUp !== false) return;
    const { protectedNotes, showNotice, readAgain } = this.dependencies;
    await this.dependencies.whileBusy(async () => {
      try {
        if (!(await protectedNotes.restore(section.path))) return;
        await readAgain();
        showNotice('protectedNotes.restore.done');
      } catch (error) {
        if (failureOf(error) === 'alreadySetUp') await readAgain();
        showNotice(problemOf(error, RESTORE_PROBLEMS, 'protectedNotes.restore.failed'));
      }
    });
  }
}
