import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const RETRY_INTERVAL_MS = 250;

export interface ByteScan {
  /** Files whose raw bytes hold the bytes searched for, in no encoding but as given. */
  readonly filesHoldingBytes: string[];
  /** Every file that was read, so a test can tell the scan looked where it should. */
  readonly scannedFiles: string[];
  /** Files still locked or unreadable when the wait ran out, so their bytes were never seen. */
  readonly unreadableFiles: string[];
}

/** Looks through every file under the folders for the raw bytes; a locked file is retried until `waitMs` has passed. */
export async function scanFilesForBytes(
  folders: readonly string[],
  bytes: Buffer,
  waitMs: number,
): Promise<ByteScan> {
  const deadline = Date.now() + waitMs;
  const scan: ByteScan = { filesHoldingBytes: [], scannedFiles: [], unreadableFiles: [] };
  for (const file of folders.flatMap(filesUnder)) {
    const contents = await readWhenFree(file, deadline);
    if (contents === undefined) scan.unreadableFiles.push(file);
    else {
      scan.scannedFiles.push(file);
      if (contents.includes(bytes)) scan.filesHoldingBytes.push(file);
    }
  }
  return scan;
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

async function readWhenFree(file: string, deadline: number): Promise<Buffer | undefined> {
  for (;;) {
    try {
      return readFileSync(file);
    } catch {
      if (Date.now() >= deadline) return undefined;
      await delay(RETRY_INTERVAL_MS);
    }
  }
}
