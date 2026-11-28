import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanFilesForWords } from './scanFilesForWords';

const NO_WAIT_MS = 0;

describe('scanFilesForWords', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'mdx-word-scan-'));
    mkdirSync(join(folder, 'cache', 'deep'), { recursive: true });
    writeFileSync(join(folder, 'plain.txt'), 'nothing to see');
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('finds nothing when no file holds a word', async () => {
    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan).toEqual({ filesHoldingWords: [], unreadableFiles: [] });
  });

  it('finds a word written in utf-8 in any case and any subfolder', async () => {
    const file = join(folder, 'cache', 'deep', 'entry.bin');
    writeFileSync(file, Buffer.concat([Buffer.from([0, 255]), Buffer.from('My QuoKKa notes')]));

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word written in utf-16', async () => {
    const file = join(folder, 'state.dat');
    writeFileSync(file, Buffer.from('title: Quokka', 'utf16le'));

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word in a file name', async () => {
    const file = join(folder, 'Quokka.md');
    writeFileSync(file, 'encrypted');

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('looks for every word in every folder', async () => {
    const otherFolder = mkdtempSync(join(tmpdir(), 'mdx-word-scan-other-'));
    writeFileSync(join(folder, 'a.txt'), 'marmalade');
    writeFileSync(join(otherFolder, 'b.txt'), 'quokka');

    const scan = await scanFilesForWords([folder, otherFolder], ['quokka', 'marmalade'], NO_WAIT_MS);
    rmSync(otherFolder, { recursive: true, force: true });

    expect(scan.filesHoldingWords).toEqual([join(folder, 'a.txt'), join(otherFolder, 'b.txt')]);
  });
});
