import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SEED_JPEG } from '@kitty/db/seed/data';
import { cleanJpeg } from './jpeg';

const segment = (marker: number, body: Buffer): Buffer => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
const after = (extra: Buffer) =>
  Buffer.concat([SEED_JPEG.subarray(0, 2), extra, SEED_JPEG.subarray(2)]);

describe('cleanJpeg', () => {
  it('keeps a clean image byte for byte', () => {
    expect(cleanJpeg(SEED_JPEG)).toEqual(SEED_JPEG);
  });

  it('drops every metadata segment, whatever it holds', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(0xe1, 0xe2, 0xe3, 0xed, 0xef, 0xfe),
        fc.uint8Array({ maxLength: 2_000 }),
        (marker, body) => {
          expect(cleanJpeg(after(segment(marker, Buffer.from(body))))).toEqual(SEED_JPEG);
        },
      ),
    );
  });

  it('drops metadata hidden between scans and anything after the end', () => {
    const end = SEED_JPEG.length - 2;
    const hidden = Buffer.concat([
      SEED_JPEG.subarray(0, end),
      segment(0xe1, Buffer.from('Exif GPS')),
      SEED_JPEG.subarray(end),
      Buffer.from('GPS after the image'),
    ]);
    expect(cleanJpeg(hidden)).toEqual(SEED_JPEG);
  });

  it('never throws and never accepts random bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 4_000 }), (bytes) => {
        expect(cleanJpeg(Buffer.from([0xff, 0xd8, ...bytes.slice(0, 3)]))).toBeUndefined();
        cleanJpeg(Buffer.from(bytes));
      }),
    );
  });

  it('rejects every truncation', () => {
    for (let length = 0; length < SEED_JPEG.length; length += 1) {
      expect(cleanJpeg(SEED_JPEG.subarray(0, length))).toBeUndefined();
    }
  });
});
