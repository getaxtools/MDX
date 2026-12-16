import type {
  InMemorySpecProject,
  KnownFolders,
  StoredWorkspace,
  WorkspaceFileContents,
} from '@mdx/platform';

/** The workspaces the store holds, as a restart finds them. */
export interface WorkspaceStoreSnapshot {
  readonly workspaces: readonly {
    readonly workspace: StoredWorkspace;
    readonly lists: Readonly<Record<string, unknown>>;
    readonly windowSession: unknown;
  }[];
  readonly appValues: Readonly<Record<string, unknown>>;
}

/** Where the first Notes workspace keeps its notes, and so its protected section. */
export const DEFAULT_NOTES_FOLDER = String.raw`C:\Users\Ana\Documents\MDX Notes`;

/** A protected section of a notes location, as an earlier session left it. */
export interface SeededProtectedSection {
  readonly location: string;
  readonly password: string;
  readonly notes: readonly { readonly title: string; readonly text: string }[];
  readonly isUnlocked: boolean;
  readonly isRememberedOnThisPc: boolean;
}

/** What a protected section reports about itself, without opening any note. */
export interface ProtectedSectionStatus {
  readonly isSetUp: boolean;
  readonly isUnlocked: boolean;
  readonly canUnlockOnThisPc: boolean;
}

/** The folders the Notes locations know, as an earlier session left them. */
export interface SeededNotesLocations {
  /** The location id of each folder that is a Notes location, by its lowercased path. */
  readonly existingLocationIds: Readonly<Record<string, string>>;
  /** The lowercased paths of the Notes folders that are gone. */
  readonly missingPaths: readonly string[];
  readonly knownFolders?: KnownFolders;
}

/** What the fake back ends hold when the page starts. */
export interface HarnessSeed {
  readonly textByPath: Readonly<Record<string, string>>;
  readonly startupPaths: readonly string[];
  /** The state file as an earlier launch left it; none for a first launch. */
  readonly savedState?: unknown;
  /** The documents each folder lists, by its path. */
  readonly documentsByFolder?: Readonly<Record<string, readonly string[]>>;
  /** The workspaces an earlier launch stored; none for a first launch. */
  readonly workspaceStore?: WorkspaceStoreSnapshot;
  /** The protected sections an earlier launch set up; none for a first launch. */
  readonly protectedSections?: readonly SeededProtectedSection[];
  /** The spec projects the folders hold, by the path of the folder each is scanned from. */
  readonly specProjects?: Readonly<Record<string, InMemorySpecProject>>;
  /** The workspace file the app is started with, which it offers to open. */
  readonly startupWorkspaceFile?: WorkspaceFileContents;
  /** The notes the first Notes workspace's folder holds, by their paths in it. */
  readonly noteFiles?: Readonly<Record<string, string>>;
  /** The Notes locations an earlier launch made, and the folders Windows names. */
  readonly notesLocations?: SeededNotesLocations;
  /** The folder the folder picker answers with; none when the user cancels it. */
  readonly pickedFolder?: string;
  /** The folder the picker for importing notes answers with; none when the user cancels it. */
  readonly pickedImportFolder?: string;
  /** Moves of the notes folder run until the test lets them finish. */
  readonly holdsNotesMoves?: boolean;
}

/** What the system clipboard holds, as text and as HTML. */
export interface ClipboardContents {
  readonly text: string;
  readonly html: string;
}

/** What the tests read that the page itself does not show. */
export interface HarnessProbe {
  /** The title the app asks the system to give its window. */
  windowTitle(): string;
  savedState(): Promise<unknown>;
  /** The text a document holds now, as saved or written; none when the file does not exist. */
  documentText(path: string): string | undefined;
  /** Writes a document as another program would, without telling the app. */
  writeDocument(path: string, text: string): void;
  /** Tells the app, as the file watcher does, that these documents changed on disk. */
  reportChange(path: string): void;
  deleteDocument(path: string): void;
  /** Makes a folder list these documents, as another program adding or removing files would. */
  setFolderDocuments(folderPath: string, documentPaths: readonly string[]): void;
  /** Tells the app, as the folder watcher does, that a folder changed on disk. */
  reportFolderChange(folderPath: string): void;
  clipboard(): ClipboardContents;
  /** Puts text or HTML on the clipboard as another program would; what is left out stays as it was. */
  setClipboard(contents: Partial<ClipboardContents>): void;
  /** Hands the app a workspace file as Windows does when one is opened while the app runs. */
  openWorkspaceFile(file: WorkspaceFileContents): void;
  /** How often the app asked for a folder to import notes from. */
  notesImportPickCount(): number;
  /** The folders the app was asked to import notes from, in order. */
  notesImportSources(): string[];
  /** Lets a held move of the notes folder go on. */
  finishNotesMove(): void;
  /** What the app asked of the notes moves, in order, such as `plan C:\Moved` or `keep <location id>`. */
  notesMoveCalls(): string[];
  /** Makes the first Notes workspace's folder reachable again, as a drive coming back would. */
  bringNotesFolderBack(): void;
  /** The full paths of every note the Notes workspaces hold, sorted. */
  notePaths(): string[];
  /** Writes a note as another program would, without telling the app; the note must exist. */
  writeNote(path: string, text: string): void;
  /** Tells the app, as the notes index does, that a note changed on disk. */
  reportNoteChange(path: string): void;
  /** Writes a file of a spec project as another program would, without telling the app. */
  writeSpecProjectFile(root: string, relativePath: string, text: string): void;
  /** Tells the app, as the project watcher does, that a spec project changed on disk. */
  reportSpecProjectChange(root: string): void;
  /** Asks the running app to open documents, as a second launch or a file association does. */
  requestDocuments(paths: readonly string[]): void;
  /** Asks the app to show a workspace, as another window does, and to open documents in it. */
  askToShowWorkspace(workspaceName: string, documentPaths: readonly string[]): Promise<boolean>;
  /** What the protected section of the default Notes folder holds, as the app finds it now. */
  protectedSectionStatus(): Promise<ProtectedSectionStatus>;
  /** Unlocks the default Notes folder's section without any input in the page, as another program or window would. */
  unlockProtectedSection(password: string): Promise<void>;
  /** What a restarted app finds: the state saved at a clean quit, every document and every folder. */
  seedForRestart(): Promise<HarnessSeed>;
}

declare global {
  interface Window {
    mdxHarnessSeed?: HarnessSeed;
    mdxHarness?: HarnessProbe;
    /** The test's receiver for what the content security policy refused. */
    mdxReportRefusal?: (refusal: string) => Promise<void>;
  }
}
