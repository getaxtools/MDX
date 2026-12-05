import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { webviewProcessCount } from './appNetworkConnections';

const RETRY_INTERVAL_MS = 250;

/**
 * Waits until no WebView2 process uses the profile any more, so every file it writes on the way out
 * is on disk. The browser process keeps `EBWebView\lockfile` open while it runs, and helper
 * processes such as the network service can outlive it, so both are waited for.
 */
export async function waitForWebViewToRelease(
  profileFolder: string,
  timeoutMs: number,
  countProcessesUsing: (profileFolder: string) => number = webviewProcessCount,
): Promise<void> {
  const lockFile = join(profileFolder, 'EBWebView', 'lockfile');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const isLockFileReleased = hasRemovedLockFile(lockFile);
    const processCount = isLockFileReleased ? countProcessesUsing(profileFolder) : 0;
    if (isLockFileReleased && processCount === 0) return;
    if (Date.now() >= deadline) {
      const holder = isLockFileReleased
        ? `${String(processCount)} webview processes still running`
        : 'lock file still held';
      throw new Error(`WebView2 still holds its profile ${profileFolder} (${holder})`);
    }
    await delay(RETRY_INTERVAL_MS);
  }
}

function hasRemovedLockFile(lockFile: string): boolean {
  try {
    rmSync(lockFile, { force: true });
    return true;
  } catch {
    return false;
  }
}
