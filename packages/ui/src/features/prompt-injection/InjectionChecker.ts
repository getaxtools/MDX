import {
  filterIgnoredFindings,
  highestSeverityOf,
  Ruleset,
  type IgnoreEntry,
  type InjectionCheckRequest,
  type InjectionCheckResult,
  type InjectionSeverity,
} from '@mdx/core';
import type { checkInjectionText } from './checkInjectionText';
import type { InjectionCheckWorker, InjectionCheckWorkerStarter } from './InjectionCheckWorker';

/** 256 KiB: larger documents, counted in UTF-16 code units, are checked in a worker so the window never waits. */
export const WORKER_THRESHOLD_LENGTH = 262_144;

/** Brings in the code that checks a document in the window; it loads on the first check. */
export type InjectionCheckLoader = () => Promise<typeof checkInjectionText>;

async function loadCheckInjectionText(): Promise<typeof checkInjectionText> {
  return (await import('./checkInjectionText')).checkInjectionText;
}

/** A Markdown file of a spec project, read only when its turn comes. */
export interface ProjectFile {
  /** Canonical path: it keys the file's ignore entries. */
  readonly location: string;
  readText(): Promise<string>;
}

export interface ProjectFileSummary {
  readonly location: string;
  readonly findingCount: number;
  /** Absent when the file has no findings. */
  readonly highestSeverity?: InjectionSeverity;
  /** The file could not be read or checked, so its count says nothing. */
  readonly checkFailed?: true;
}

export interface ProjectCheckOptions {
  readonly ignoreEntries?: readonly IgnoreEntry[];
}

/**
 * Checks one document at a time: inline when it is small, in a worker started on demand when it is
 * large. A new check cancels the one before it, and the worker is stopped as soon as it is idle.
 * A check whose code cannot load fails, so it is never shown as passed.
 */
export class InjectionChecker {
  private generation = 0;
  private worker: InjectionCheckWorker | undefined;

  constructor(
    private readonly startWorker: InjectionCheckWorkerStarter,
    private readonly loadCheck: InjectionCheckLoader = loadCheckInjectionText,
  ) {}

  /** Undefined when a newer check or `cancel` took its place before it finished. */
  async checkDocument(request: InjectionCheckRequest): Promise<InjectionCheckResult | undefined> {
    const generation = this.startGeneration();
    try {
      const result = await this.run(request);
      return generation === this.generation ? result : undefined;
    } catch (error) {
      if (generation !== this.generation) return undefined;
      throw error;
    } finally {
      if (generation === this.generation) this.stopWorker();
    }
  }

  /**
   * Checks every file of a spec project in turn, each as agent context; undefined when cancelled.
   * A file that cannot be checked is marked failed and the files after it are still checked.
   */
  async checkDocuments(
    files: readonly ProjectFile[],
    { ignoreEntries = [] }: ProjectCheckOptions = {},
  ): Promise<ProjectFileSummary[] | undefined> {
    const generation = this.startGeneration();
    const summaries: ProjectFileSummary[] = [];
    for (const file of files) {
      let summary: ProjectFileSummary | undefined;
      try {
        summary = await this.checkProjectFile(file, ignoreEntries, generation);
      } catch {
        if (generation === this.generation) this.stopWorker();
        summary = { location: file.location, findingCount: 0, checkFailed: true };
      }
      if (generation !== this.generation || !summary) return undefined;
      summaries.push(summary);
    }
    this.stopWorker();
    return summaries;
  }

  private async checkProjectFile(
    file: ProjectFile,
    ignoreEntries: readonly IgnoreEntry[],
    generation: number,
  ): Promise<ProjectFileSummary | undefined> {
    const text = await file.readText();
    if (generation !== this.generation) return undefined;
    const result = await this.run(projectFileRequest(file, text));
    if (!result) return undefined;
    const kept = filterIgnoredFindings(result, ignoreEntries, {
      text,
      documentKey: file.location,
      ruleset: Ruleset.bundled(),
    }).result;
    return summaryOf(file.location, kept);
  }

  /** Abandons the running check; a busy worker is stopped at once. */
  cancel(): void {
    this.generation += 1;
    this.stopWorker();
  }

  private startGeneration(): number {
    this.cancel();
    return this.generation;
  }

  private async run(request: InjectionCheckRequest): Promise<InjectionCheckResult | undefined> {
    if (request.text.length <= WORKER_THRESHOLD_LENGTH) return (await this.loadCheck())(request);
    this.worker ??= this.startWorker();
    return this.worker.check(request);
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = undefined;
  }
}

function projectFileRequest(file: ProjectFile, text: string): InjectionCheckRequest {
  return { text, origin: 'local', location: file.location, isAgentContext: true, trigger: 'manual' };
}

function summaryOf(location: string, result: InjectionCheckResult): ProjectFileSummary {
  const highestSeverity = highestSeverityOf(result.findings.map((finding) => finding.severity));
  return {
    location,
    findingCount: result.findings.length,
    ...(highestSeverity === undefined ? {} : { highestSeverity }),
  };
}
