// The phone computes money exactly like the server: the same vectors are checked there.
import { checkGolden, type GoldenGroup } from '@kitty/shared/golden/compute';
import vectors from '@kitty/shared/golden/vectors.json';

it('matches the golden vectors to the kopeck', () => {
  expect(checkGolden(vectors as { input: GoldenGroup; expected: unknown }[])).toBe(150);
});
