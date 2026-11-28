import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waitForWebViewToRelease } from './waitForWebViewToRelease';

const NO_WAIT_MS = 0;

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
    await expect(waitForWebViewToRelease(profileFolder, NO_WAIT_MS)).resolves.toBeUndefined();
  });

  it('removes a lock file no process holds', async () => {
    writeFileSync(lockFile, '');

    await waitForWebViewToRelease(profileFolder, NO_WAIT_MS);

    expect(existsSync(lockFile)).toBe(false);
  });

  it('fails when the lock file cannot be removed in time', async () => {
    // A folder in its place cannot be removed as a file, as a lock file WebView2 holds cannot.
    mkdirSync(join(lockFile, 'held'), { recursive: true });

    await expect(waitForWebViewToRelease(profileFolder, NO_WAIT_MS)).rejects.toThrow(
      'WebView2 still holds its profile',
    );
  });
});
