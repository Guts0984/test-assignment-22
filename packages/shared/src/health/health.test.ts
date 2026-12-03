import { describe, expect, it } from 'vitest';
import { healthSchema, healthy } from './health';

describe('health contract', () => {
  it('accepts its own output and rejects extra keys', () => {
    expect(healthSchema.safeParse(healthy('api')).success).toBe(true);
    expect(healthSchema.safeParse({ ...healthy('api'), extra: 1 }).success).toBe(false);
  });
});
