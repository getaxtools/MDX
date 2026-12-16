import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanFilesForBytes } from './scanFilesForBytes';

const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]);
const NO_WAIT_MS = 0;

describe('scanFilesForBytes', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'mdx-bytes-scan-'));
    mkdirSync(join(folder, 'cache', 'deep'), { recursive: true });
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('finds nothing when no file holds the bytes, and lists the files it read', async () => {
    const note = join(folder, 'note.md');
    writeFileSync(note, 'text');

    const scan = await scanFilesForBytes([folder], PICTURE, NO_WAIT_MS);

    expect(scan).toEqual({ filesHoldingBytes: [], scannedFiles: [note], unreadableFiles: [] });
  });

  it('finds a file in any subfolder holding the bytes among others, whatever its name', async () => {
    const copy = join(folder, 'cache', 'deep', 'data.bin');
    writeFileSync(copy, Buffer.concat([Buffer.from('header'), PICTURE, Buffer.from('footer')]));
    writeFileSync(join(folder, 'other.bin'), PICTURE.subarray(0, 4));

    const scan = await scanFilesForBytes([folder], PICTURE, NO_WAIT_MS);

    expect(scan.filesHoldingBytes).toEqual([copy]);
  });
});
