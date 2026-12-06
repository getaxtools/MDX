import type { StoredWorkspace } from '@mdx/platform';

/** The workspaces the store holds, as a restart finds them. */
export interface WorkspaceStoreSnapshot {
  readonly workspaces: readonly {
    readonly workspace: StoredWorkspace;
    readonly lists: Readonly<Record<string, unknown>>;
    readonly windowSession: unknown;
  }[];
  readonly appValues: Readonly<Record<string, unknown>>;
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
  /** Asks the running app to open documents, as a second launch or a file association does. */
  requestDocuments(paths: readonly string[]): void;
  /** Asks the app to show a workspace, as another window does, and to open documents in it. */
  askToShowWorkspace(workspaceName: string, documentPaths: readonly string[]): Promise<boolean>;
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
