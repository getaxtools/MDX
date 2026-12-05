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
}

declare global {
  interface Window {
    mdxHarnessSeed?: HarnessSeed;
    mdxHarness?: HarnessProbe;
    /** The test's receiver for what the content security policy refused. */
    mdxReportRefusal?: (refusal: string) => Promise<void>;
  }
}
