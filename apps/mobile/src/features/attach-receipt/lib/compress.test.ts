import { compressToLimit, RECEIPT_MAX_BYTES, STEPS } from './compress';

const run = (sizes: number[]) => {
  const discarded: string[] = [];
  let step = 0;
  const result = compressToLimit({
    encode: async () => ({ uri: `f${step}`, size: sizes[step++] ?? sizes.at(-1) ?? 0 }),
    discard: async (uri) => void discarded.push(uri),
  });
  return result.then((value) => ({ value, discarded, tried: step }));
};

describe('compressToLimit', () => {
  it('stops at the first result within 400 KB and deletes the rejected ones', async () => {
    const out = await run([900_000, RECEIPT_MAX_BYTES + 1, RECEIPT_MAX_BYTES]);
    expect(out.value?.uri).toBe('f2');
    expect(out.discarded).toEqual(['f0', 'f1']);
    expect(out.tried).toBe(3);
  });

  it('gives up without leaving files behind', async () => {
    const out = await run([10_000_000]);
    expect(out.value).toBeUndefined();
    expect(out.discarded).toHaveLength(STEPS.length);
  });
});
