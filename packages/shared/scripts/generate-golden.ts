// Deterministic generator: pnpm --filter @kitty/shared golden
import { writeFileSync } from 'node:fs';
import fc from 'fast-check';
import { computeGolden } from '../src/golden/compute';
import { groupArbitrary } from '../test/arbitraries';

const inputs = fc.sample(groupArbitrary(8), { seed: 20_261_203, numRuns: 150 });
const vectors = inputs.map((input) => ({ input, expected: computeGolden(input) }));
writeFileSync(
  new URL('../src/golden/vectors.json', import.meta.url),
  `${JSON.stringify(vectors)}\n`,
);
