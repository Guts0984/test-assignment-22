import { describe, expect, it } from 'vitest';
import { createHeartbeat, isAlive } from './heartbeat';

describe('worker heartbeat', () => {
  it('writes the injected clock and expires it', () => {
    const files = new Map<string, string>();
    createHeartbeat({ write: (p, c) => files.set(p, c), now: () => 1_000, path: '/hb' }).beat();
    const content = files.get('/hb') ?? '';
    expect(isAlive(content, 5_000, 10_000)).toBe(true);
    expect(isAlive(content, 20_000, 10_000)).toBe(false);
    expect(isAlive('', 1_000, 10_000)).toBe(false);
    expect(isAlive('junk', 1_000, 10_000)).toBe(false);
  });
});
