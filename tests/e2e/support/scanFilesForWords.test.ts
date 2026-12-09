import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanFilesForWords } from './scanFilesForWords';

const NO_WAIT_MS = 0;
/** Encodes to more Base64 letters than a backtracking regular expression can match in one run. */
const LONG_RUN_BYTES = 4_500_000;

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

  it('finds a word written in utf-16 big-endian', async () => {
    const file = join(folder, 'state-be.dat');
    writeFileSync(file, Buffer.from('title: Quokka', 'utf16le').swap16());

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it.each([0, 1, 2])(
    'finds a word in any case inside base64 text that starts %i bytes before it',
    async (bytesBefore) => {
      const file = join(folder, 'storage.json');
      const encoded = Buffer.from(`${'x'.repeat(bytesBefore)}My QuoKKa notes`).toString('base64');
      writeFileSync(file, `{"value":"${encoded}"}`);

      const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

      expect(scan.filesHoldingWords).toEqual([file]);
    },
  );

  it('finds a word inside base64 text glued to the letters before it', async () => {
    const file = join(folder, 'record.bin');
    writeFileSync(file, `key${Buffer.from('title: Quokka').toString('base64')}`);

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word inside url-safe base64 text', async () => {
    const file = join(folder, 'token.txt');
    writeFileSync(file, Buffer.from('??>Quokka??>').toString('base64url'));

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word written in utf-16 inside base64 text', async () => {
    const file = join(folder, 'session.json');
    writeFileSync(file, Buffer.from('Quokka', 'utf16le').toString('base64'));

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word inside base64 text stored as utf-16 in either byte order', async () => {
    const encoded = Buffer.from('title: Quokka').toString('base64');
    const littleEndianFile = join(folder, 'local-storage.ldb');
    const bigEndianFile = join(folder, 'heap.dmp');
    writeFileSync(littleEndianFile, Buffer.from(encoded, 'utf16le'));
    writeFileSync(bigEndianFile, Buffer.from(encoded, 'utf16le').swap16());

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([bigEndianFile, littleEndianFile]);
  });

  it('finds a word inside base64 text broken across lines', async () => {
    const file = join(folder, 'message.eml');
    const encoded = Buffer.from('title: Quokka notes').toString('base64');
    writeFileSync(file, encoded.replaceAll(/.{8}/g, '$&\r\n'));

    const scan = await scanFilesForWords([folder], ['quokka'], NO_WAIT_MS);

    expect(scan.filesHoldingWords).toEqual([file]);
  });

  it('finds a word at the end of a base64 run millions of letters long', async () => {
    const file = join(folder, 'picture.json');
    const encoded = Buffer.from(`${'x'.repeat(LONG_RUN_BYTES)}Quokka`).toString('base64');
    writeFileSync(file, `{"data":"${encoded}"}`);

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
