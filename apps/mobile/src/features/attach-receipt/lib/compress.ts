// Re-encodes a photo until it fits. Re-encoding also drops EXIF and GPS.
export const RECEIPT_MAX_BYTES = 409_600;

export const STEPS = [
  { width: 1600, quality: 0.8 },
  { width: 1600, quality: 0.6 },
  { width: 1600, quality: 0.45 },
  { width: 1280, quality: 0.5 },
  { width: 1024, quality: 0.5 },
  { width: 800, quality: 0.5 },
  { width: 640, quality: 0.4 },
] as const;

export type Encoded = { readonly uri: string; readonly size: number };

export const compressToLimit = async (deps: {
  encode: (step: (typeof STEPS)[number]) => Promise<Encoded>;
  discard: (uri: string) => Promise<void>;
  limit?: number;
}): Promise<Encoded | undefined> => {
  for (const step of STEPS) {
    const encoded = await deps.encode(step);
    if (encoded.size <= (deps.limit ?? RECEIPT_MAX_BYTES)) return encoded;
    await deps.discard(encoded.uri);
  }
  return undefined;
};
