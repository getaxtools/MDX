import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { onePixelPng } from './onePixelPng';

const SIGNATURE_LENGTH = 8;

function chunksOf(png: Buffer): { readonly type: string; readonly data: Buffer }[] {
  const chunks: { readonly type: string; readonly data: Buffer }[] = [];
  for (let offset = SIGNATURE_LENGTH; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('latin1');
    chunks.push({ type, data: png.subarray(offset + 8, offset + 8 + length) });
    offset += length + 12;
  }
  return chunks;
}

describe('onePixelPng', () => {
  it('starts with the PNG signature and ends with its end chunk', () => {
    const png = onePixelPng(1, 2, 3);

    expect(png.subarray(0, SIGNATURE_LENGTH).toString('latin1')).toBe('\x89PNG\r\n\x1a\n');
    expect(chunksOf(png).map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('is one pixel of the given colour', () => {
    const [header, data] = chunksOf(onePixelPng(10, 20, 30));

    expect([header?.data.readUInt32BE(0), header?.data.readUInt32BE(4)]).toEqual([1, 1]);
    expect([...inflateSync(data?.data ?? Buffer.alloc(0))]).toEqual([0, 10, 20, 30]);
  });
});
