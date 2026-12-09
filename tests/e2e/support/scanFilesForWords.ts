import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const RETRY_INTERVAL_MS = 250;
const UPPER_CASE_A = 0x41;
const UPPER_CASE_Z = 0x5a;
const TO_LOWER_CASE = 0x20;
/** Standard and URL-safe Base64 letters. A `+` run, unlike `{4,}`, matches millions of letters without overflowing the stack. */
const BASE64_RUN = /[A-Za-z0-9+/_-]+/g;
/** Four Base64 letters encode three bytes. A shorter run decodes to at most two bytes, too few to hold a word. */
const BASE64_GROUP_LENGTH = 4;
/** NUL bytes pad ASCII stored as UTF-16, and line breaks wrap long Base64, so both are dropped before looking for runs. */
const BYTES_INSIDE_BASE64_TEXT = new Set([0x00, 0x0a, 0x0d]);

export interface WordScan {
  /** Files whose path or bytes hold one of the words, in UTF-8 or UTF-16 of either byte order, plain or in Base64. */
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
  const patterns = words.flatMap(encodingsOf);
  const deadline = Date.now() + waitMs;
  const filesHoldingWords: string[] = [];
  const unreadableFiles: string[] = [];
  for (const path of folders.flatMap(filesUnder)) {
    const bytes = await readWhenFree(path, deadline);
    if (bytes === undefined) {
      unreadableFiles.push(path);
    } else if (holdsAny(textsToSearch(path, bytes), patterns)) {
      filesHoldingWords.push(path);
    }
  }
  return { filesHoldingWords, unreadableFiles };
}

function encodingsOf(word: string): Buffer[] {
  const utf16LittleEndian = Buffer.from(word, 'utf16le');
  return [Buffer.from(word, 'utf8'), utf16LittleEndian, Buffer.from(utf16LittleEndian).swap16()];
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

async function readWhenFree(path: string, deadline: number): Promise<Buffer | undefined> {
  for (;;) {
    try {
      return readFileSync(path);
    } catch {
      if (Date.now() >= deadline) return undefined;
      await delay(RETRY_INTERVAL_MS);
    }
  }
}

function* textsToSearch(path: string, bytes: Buffer): Generator<Buffer> {
  yield Buffer.from(path, 'utf8');
  yield bytes;
  yield* base64DecodedRunsOf(bytes);
}

/** Base64 may start anywhere in a run glued to other letters, so the run is decoded from each of the first four letters. */
function* base64DecodedRunsOf(bytes: Buffer): Generator<Buffer> {
  const letters = Buffer.from(bytes.filter((byte) => !BYTES_INSIDE_BASE64_TEXT.has(byte)));
  for (const [run] of letters.toString('latin1').matchAll(BASE64_RUN)) {
    if (run.length < BASE64_GROUP_LENGTH) continue;
    for (let offset = 0; offset < BASE64_GROUP_LENGTH; offset += 1) {
      yield Buffer.from(run.slice(offset), 'base64');
    }
  }
}

function holdsAny(texts: Iterable<Buffer>, patterns: readonly Buffer[]): boolean {
  for (const text of texts) {
    const lowerCaseText = lowerCaseAscii(text);
    if (patterns.some((pattern) => lowerCaseText.includes(pattern))) return true;
  }
  return false;
}

function lowerCaseAscii(bytes: Buffer): Buffer {
  const lowerCaseBytes = Buffer.from(bytes);
  for (let index = 0; index < lowerCaseBytes.length; index += 1) {
    const byte = lowerCaseBytes[index] ?? 0;
    if (byte >= UPPER_CASE_A && byte <= UPPER_CASE_Z) lowerCaseBytes[index] = byte + TO_LOWER_CASE;
  }
  return lowerCaseBytes;
}
