import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

/** What the control wheel's passes write goes here: screenshots, traces and measurements. */
export const PASS_FOLDER = process.env.MDX_WHEEL_PASS_FOLDER ?? join(tmpdir(), 'mdx-wheel-passes');
export const SETTLE_MS = 600;
export const BACKDROPS = [
  ['white page', 'white.md', [255, 255, 255]],
  ['dark image', 'dark.md', [18, 20, 26]],
] as const;

export function preparePassFolder(): void {
  mkdirSync(PASS_FOLDER, { recursive: true });
}

/** A plain PNG of one colour, so the wheel can be seen over a known page. */
export function solidPng(width: number, height: number, [red, green, blue]: readonly number[]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([red ?? 0, green ?? 0, blue ?? 0], 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', pixels),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
