// Phone = server: the built package the server runs must reproduce the golden vectors.
import { readFileSync } from 'node:fs';
import { checkGolden, type GoldenGroup } from '@kitty/shared/golden/compute';
import { describe, expect, it } from 'vitest';

const vectors = JSON.parse(
  readFileSync(require.resolve('../../../../packages/shared/src/golden/vectors.json'), 'utf8'),
) as { input: GoldenGroup; expected: unknown }[];

describe('golden vectors on the server', () => {
  it('match to the kopeck', () => {
    expect(checkGolden(vectors)).toBe(150);
  });
});
