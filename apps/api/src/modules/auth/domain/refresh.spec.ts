import { describe, expect, it } from 'vitest';
import { decideRefresh, nextRefreshToken, type StoredToken } from './refresh';

const now = new Date('2026-03-10T10:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const fresh: StoredToken = {
  deviceId: 'phone',
  expiresAt: new Date('2026-04-10T10:00:00Z'),
  rotatedAt: null,
  revokedAt: null,
};
const decide = (token: StoredToken | null, successor: StoredToken | null, deviceId = 'phone') =>
  decideRefresh({ token, successor, deviceId, now, graceMs: 10_000 });

describe('refresh rotation decision', () => {
  it('rotates a live token once', () => {
    expect(decide(fresh, null)).toBe('rotate');
  });

  it('replays only within the grace window, same device, untouched successor', () => {
    const rotated = { ...fresh, rotatedAt: ago(9_999) };
    expect(decide(rotated, fresh)).toBe('replay');
    expect(decide({ ...fresh, rotatedAt: ago(10_001) }, fresh)).toBe('reuse');
    expect(decide(rotated, { ...fresh, rotatedAt: ago(1) })).toBe('reuse');
    expect(decide(rotated, fresh, 'thief')).toBe('reuse');
    expect(decide(rotated, null)).toBe('reuse');
  });

  it('treats another device as reuse and dead tokens as invalid', () => {
    expect(decide(fresh, null, 'thief')).toBe('reuse');
    expect(decide(null, null)).toBe('invalid');
    expect(decide({ ...fresh, revokedAt: ago(1) }, null)).toBe('invalid');
    expect(decide({ ...fresh, expiresAt: now }, null)).toBe('invalid');
  });

  it('derives a successor that depends on the secret', () => {
    expect(nextRefreshToken('a', 't')).toBe(nextRefreshToken('a', 't'));
    expect(nextRefreshToken('b', 't')).not.toBe(nextRefreshToken('a', 't'));
  });
});
