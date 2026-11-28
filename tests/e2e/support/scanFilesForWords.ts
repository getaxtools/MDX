import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const RETRY_INTERVAL_MS = 250;
const UPPER_CASE_A = 0x41;
const UPPER_CASE_Z = 0x5a;
const TO_LOWER_CASE = 0x20;

export interface WordScan {
  /** Files whose path or bytes hold one of the words, in UTF-8 or UTF-16. */
  readonly filesHoldingWords: string[];
  /** Files still locked or unreadable when the wait ran out, so their bytes were never seen. */
  readonly unreadableFiles: string[];
}

/**
 * Looks through every file under the folders for any of the words, ignoring ASCII case. A file
 * another process still holds is retried until `waitMs` has passed. The words must be lower-case
 * ASCII, so a match is the same bytes whatever the case of the text written.
 */
export async function scanFilesForWords(
  folders: readonly string[],
  words: readonly string[],
  waitMs: number,
): Promise<WordScan> {
  const patterns = words.flatMap((word) => [Buffer.from(word, 'utf8'), Buffer.from(word, 'utf16le')]);
  const deadline = Date.now() + waitMs;
  const filesHoldingWords: string[] = [];
  const unreadableFiles: string[] = [];
  for (const path of folders.flatMap(filesUnder)) {
    const bytes = await readWhenFree(path, deadline);
    if (bytes === undefined) {
      unreadableFiles.push(path);
    } else if (holdsAny(Buffer.from(path.toLowerCase(), 'utf8'), patterns) || holdsAny(bytes, patterns)) {
      filesHoldingWords.push(path);
    }
  }
  return { filesHoldingWords, unreadableFiles };
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

async function readWhenFree(path: string, deadline: number): Promise<Buffer | undefined> {
  for (;;) {
    try {
      return lowerCaseAscii(readFileSync(path));
    } catch {
      if (Date.now() >= deadline) return undefined;
      await delay(RETRY_INTERVAL_MS);
    }
  }
}

function lowerCaseAscii(bytes: Buffer): Buffer {
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] ?? 0;
    if (byte >= UPPER_CASE_A && byte <= UPPER_CASE_Z) bytes[index] = byte + TO_LOWER_CASE;
  }
  return bytes;
}

function holdsAny(bytes: Buffer, patterns: readonly Buffer[]): boolean {
  return patterns.some((pattern) => bytes.includes(pattern));
}
