import { describe, expect, it } from 'vitest';
import { checkGolden, type GoldenGroup } from '../src/golden/compute';
import vectors from '../src/golden/vectors.json';
import { uuidv5, uuidv7, sha1, utf8Bytes } from '../src/ids';
import { createHash } from 'node:crypto';

type Vector = { input: GoldenGroup; expected: unknown };

describe('golden vectors', () => {
  it('match the committed file', () => {
    expect(checkGolden(vectors as unknown as Vector[])).toBe(150);
  });

  it('would catch a one-kopeck difference', () => {
    type Copy = { input: GoldenGroup; expected: { expenses: { base: number }[] } };
    const target = (vectors as unknown as Vector[]).find((v) => v.input.expenses.length > 0);
    const copy = JSON.parse(JSON.stringify(target)) as Copy;
    const expense = copy.expected.expenses[0];
    if (expense) expense.base += 1;
    expect(() => checkGolden([copy])).toThrow('differs');
  });
});

describe('ids', () => {
  it('computes SHA-1 and UUIDv5 like the reference implementations', () => {
    for (const text of ['', 'abc', 'Аня ₴ 😀', 'x'.repeat(1000)]) {
      const ours = Buffer.from(sha1(utf8Bytes(text))).toString('hex');
      expect(ours).toBe(createHash('sha1').update(text, 'utf8').digest('hex'));
    }
    expect(uuidv5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('builds time-ordered UUIDv7', () => {
    const random = new Uint8Array(10).fill(255);
    const a = uuidv7(1_700_000_000_000, random);
    const b = uuidv7(1_700_000_000_001, new Uint8Array(10));
    expect(a < b).toBe(true);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
