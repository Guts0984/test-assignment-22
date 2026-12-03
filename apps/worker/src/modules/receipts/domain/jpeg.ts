// Re-writes a JPEG keeping only what is needed to draw it. EXIF, GPS, XMP, IPTC,
// comments and anything after the image are dropped. Returns undefined for non-JPEGs.
const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP2 = 0xe2;
const APP14 = 0xee;
const APP15 = 0xef;
const COM = 0xfe;

const isFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

const keep = (marker: number, body: Buffer): boolean => {
  if (marker === COM) return false;
  if (marker < APP0 || marker > APP15) return true;
  // JFIF header, colour profile and Adobe colour transform affect rendering only.
  if (marker === APP0 || marker === APP14) return true;
  return marker === APP2 && body.subarray(0, 12).toString('latin1') === 'ICC_PROFILE\0';
};

/** Index of the next real marker after entropy-coded data. */
const scanEnd = (input: Buffer, from: number): number => {
  for (let i = from; i + 1 < input.length; i += 1) {
    const next = input[i + 1] ?? 0;
    // FF00 is a data byte, FFD0-FFD7 are restarts, FFFF is padding.
    if (input[i] === 0xff && next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) {
      return i;
    }
  }
  return -1;
};

export const cleanJpeg = (input: Buffer): Buffer | undefined => {
  if (input[0] !== 0xff || input[1] !== SOI) return undefined;
  const parts: Buffer[] = [input.subarray(0, 2)];
  let at = 2;
  let frame = false;
  let scan = false;
  while (at + 1 < input.length) {
    if (input[at] !== 0xff) return undefined;
    const marker = input[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === EOI) {
      if (!frame || !scan) return undefined;
      parts.push(input.subarray(at, at + 2));
      return Buffer.concat(parts);
    }
    if (at + 4 > input.length) return undefined;
    const length = input.readUInt16BE(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > input.length) return undefined;
    if (keep(marker, input.subarray(at + 4, end))) parts.push(input.subarray(at, end));
    frame ||= isFrame(marker);
    at = end;
    if (marker === SOS) {
      const next = scanEnd(input, at);
      if (next < 0) return undefined;
      parts.push(input.subarray(at, next));
      scan = true;
      at = next;
    }
  }
  return undefined;
};
