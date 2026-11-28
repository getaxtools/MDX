import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const RETRY_INTERVAL_MS = 250;

/**
 * Waits until no WebView2 process holds the profile any more, so every file it writes on the way out
 * is on disk. WebView2 keeps `EBWebView\lockfile` open while it runs, and the file can only be
 * removed once the last of its processes has exited.
 */
export async function waitForWebViewToRelease(profileFolder: string, timeoutMs: number): Promise<void> {
  const lockFile = join(profileFolder, 'EBWebView', 'lockfile');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      rmSync(lockFile, { force: true });
      return;
    } catch (error) {
      if (Date.now() >= deadline) {
        throw new Error(`WebView2 still holds its profile ${profileFolder}`, { cause: error });
      }
      await delay(RETRY_INTERVAL_MS);
    }
  }
}
