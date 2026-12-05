/** What the fake back ends hold when the page starts. */
export interface HarnessSeed {
  readonly textByPath: Readonly<Record<string, string>>;
  readonly startupPaths: readonly string[];
}

declare global {
  interface Window {
    mdxHarnessSeed?: HarnessSeed;
    /** The test's receiver for what the content security policy refused. */
    mdxReportRefusal?: (refusal: string) => Promise<void>;
  }
}
