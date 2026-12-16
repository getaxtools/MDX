import { describe, expect, it, vi } from 'vitest';
import {
  InjectionChecker,
  type ProjectFile,
  type ProjectFileSummary,
} from '../prompt-injection/InjectionChecker';
import { SpecProjectChecks } from './SpecProjectChecks';

const ROOT = { canonicalKey: 'c:\\projects\\shop', displayPath: 'C:\\Projects\\shop', fileName: 'shop' };

/** Finds two findings in each file whose text says so, and none in the others. */
function fakeChecker() {
  const checked: string[] = [];
  return {
    checked,
    checkDocuments: async (files: readonly ProjectFile[]): Promise<ProjectFileSummary[]> => {
      const summaries: ProjectFileSummary[] = [];
      for (const file of files) {
        checked.push(file.location);
        const isSuspicious = (await file.readText()).includes('hidden');
        summaries.push(
          isSuspicious
            ? { location: file.location, findingCount: 2, highestSeverity: 'high' }
            : { location: file.location, findingCount: 0 },
        );
      }
      return summaries;
    },
    cancel: vi.fn(),
  };
}

describe('SpecProjectChecks', () => {
  it('keeps the findings of each Markdown document that has any, by its full path', async () => {
    const checker = fakeChecker();
    const texts: Record<string, string> = { 'GEMINI.md': 'hidden', 'openspec/specs/tabs/spec.md': '# tabs' };
    const onChange = vi.fn();
    const checks = new SpecProjectChecks({
      checker,
      ignoreEntries: () => [],
      onChange,
    });

    await checks.check([
      {
        root: ROOT,
        paths: ['GEMINI.md', 'openspec/specs/tabs/spec.md', 'openspec/config.yaml'],
        readText: (path) => Promise.resolve(texts[path]),
      },
    ]);

    expect([...checks.findings()]).toEqual([
      [
        'C:\\Projects\\shop\\GEMINI.md',
        { location: 'c:\\projects\\shop\\gemini.md', findingCount: 2, highestSeverity: 'high' },
      ],
    ]);
    expect(checker.checked).toEqual([
      'c:\\projects\\shop\\gemini.md',
      'c:\\projects\\shop\\openspec\\specs\\tabs\\spec.md',
    ]);
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('keeps the findings of the files that were checked and marks the files whose check failed', async () => {
    const checker = {
      checkDocuments: (files: readonly ProjectFile[]) =>
        Promise.resolve(
          files.map((file): ProjectFileSummary =>
            file.location.endsWith('gemini.md')
              ? { location: file.location, findingCount: 2, highestSeverity: 'high' }
              : { location: file.location, findingCount: 0, checkFailed: true },
          ),
        ),
      cancel: vi.fn(),
    };
    const checks = new SpecProjectChecks({ checker, ignoreEntries: () => [], onChange: vi.fn() });

    const hasFailures = await checks.check([
      { root: ROOT, paths: ['GEMINI.md', 'README.md'], readText: () => Promise.resolve('') },
    ]);

    expect([...checks.findings().keys()]).toEqual([
      'C:\\Projects\\shop\\GEMINI.md',
      'C:\\Projects\\shop\\README.md',
    ]);
    expect(checks.findings().get('C:\\Projects\\shop\\README.md')?.checkFailed).toBe(true);
    expect(hasFailures).toBe(true);
  });

  it('fails the check of a file that cannot be read instead of checking it as empty', async () => {
    const checker = new InjectionChecker(() => {
      throw new Error('No worker in this test');
    });
    const checks = new SpecProjectChecks({ checker, ignoreEntries: () => [], onChange: vi.fn() });

    const hasFailures = await checks.check([
      { root: ROOT, paths: ['GEMINI.md'], readText: () => Promise.resolve(undefined) },
    ]);

    expect(hasFailures).toBe(true);
    expect(checks.findings().get('C:\\Projects\\shop\\GEMINI.md')?.checkFailed).toBe(true);
  });

  it('drops the badges of the previous check when a check cannot run at all', async () => {
    let shouldFail = false;
    const checker = fakeChecker();
    const flaky = {
      checkDocuments: (files: readonly ProjectFile[]) =>
        shouldFail ? Promise.reject(new Error('The worker could not start')) : checker.checkDocuments(files),
      cancel: vi.fn(),
    };
    const onChange = vi.fn();
    const checks = new SpecProjectChecks({ checker: flaky, ignoreEntries: () => [], onChange });
    const scanned = [{ root: ROOT, paths: ['GEMINI.md'], readText: () => Promise.resolve('hidden') }];
    await checks.check(scanned);
    shouldFail = true;

    const hasFailures = await checks.check(scanned);

    expect(hasFailures).toBe(true);
    expect(checks.findings().size).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('does not report the failure of a check a newer one replaced', async () => {
    const failures: ((error: Error) => void)[] = [];
    const checker = {
      checkDocuments: () =>
        new Promise<undefined>((_resolve, reject) => {
          failures.push(reject);
        }),
      cancel: vi.fn(),
    };
    const onChange = vi.fn();
    const checks = new SpecProjectChecks({ checker, ignoreEntries: () => [], onChange });
    const scanned = [{ root: ROOT, paths: ['GEMINI.md'], readText: () => Promise.resolve('') }];

    const firstCheck = checks.check(scanned);
    const secondCheck = checks.check(scanned);
    failures[0]?.(new Error('The worker stopped'));
    const hasFirstFailures = await firstCheck;
    checks.clear();
    failures[1]?.(new Error('The worker stopped'));

    expect([hasFirstFailures, await secondCheck]).toEqual([false, false]);
    expect(onChange).not.toHaveBeenCalled();
  });
});
