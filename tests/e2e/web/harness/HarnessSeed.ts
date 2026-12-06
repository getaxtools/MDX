/** What the fake back ends hold when the page starts. */
export interface HarnessSeed {
  readonly textByPath: Readonly<Record<string, string>>;
  readonly startupPaths: readonly string[];
  /** The state file as an earlier launch left it; none for a first launch. */
  readonly savedState?: unknown;
  /** The documents each folder lists, by its path. */
  readonly documentsByFolder?: Readonly<Record<string, readonly string[]>>;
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
}

declare global {
  interface Window {
    mdxHarnessSeed?: HarnessSeed;
    mdxHarness?: HarnessProbe;
    /** The test's receiver for what the content security policy refused. */
    mdxReportRefusal?: (refusal: string) => Promise<void>;
  }
}
