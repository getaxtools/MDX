import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitForWebViewToRelease } from './waitForWebViewToRelease';

const NO_WAIT_MS = 0;
const ONE_RETRY_WAIT_MS = 5_000;
const NO_PROCESSES = (): number => 0;
const ONE_PROCESS = (): number => 1;

describe('waitForWebViewToRelease', () => {
  let profileFolder: string;
  let lockFile: string;

  beforeEach(() => {
    profileFolder = mkdtempSync(join(tmpdir(), 'mdx-webview-release-'));
    mkdirSync(join(profileFolder, 'EBWebView'));
    lockFile = join(profileFolder, 'EBWebView', 'lockfile');
  });

  afterEach(() => {
    rmSync(profileFolder, { recursive: true, force: true });
  });

  it('returns at once when the profile has no lock file', async () => {
    await expect(waitForWebViewToRelease(profileFolder, NO_WAIT_MS, NO_PROCESSES)).resolves.toBeUndefined();
  });

  it('removes a lock file no process holds', async () => {
    writeFileSync(lockFile, '');

    await waitForWebViewToRelease(profileFolder, NO_WAIT_MS, NO_PROCESSES);

    expect(existsSync(lockFile)).toBe(false);
  });

  it('fails when the lock file cannot be removed in time', async () => {
    // A folder in its place cannot be removed as a file, as a lock file WebView2 holds cannot.
    mkdirSync(join(lockFile, 'held'), { recursive: true });

    await expect(waitForWebViewToRelease(profileFolder, NO_WAIT_MS, NO_PROCESSES)).rejects.toThrow(
      '(lock file still held)',
    );
  });

  it('fails while a webview process still uses the profile', async () => {
    await expect(waitForWebViewToRelease(profileFolder, NO_WAIT_MS, ONE_PROCESS)).rejects.toThrow(
      '(1 webview processes still running)',
    );
  });

  it('waits for the last webview process using the profile to exit', async () => {
    const processCounts = [1, 0];
    const askedFolders: string[] = [];

    await waitForWebViewToRelease(profileFolder, ONE_RETRY_WAIT_MS, (folder) => {
      askedFolders.push(folder);
      return processCounts.shift() ?? 0;
    });

    expect(askedFolders).toEqual([profileFolder, profileFolder]);
  });
});
