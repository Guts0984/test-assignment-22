import { describe, expect, it } from 'vitest';
import { pushText, type PushItem } from './text';

const item = (over: Partial<PushItem> = {}): PushItem => ({
  expenseId: 'e1',
  actorName: 'Anya',
  title: 'Dinner',
  shareMinor: 45_000,
  currency: 'UAH',
  ...over,
});
const group = { id: 'g1', name: 'Trip' };

describe('pushText', () => {
  it('matches the single-expense wording and deep link', () => {
    expect(pushText(group, [item()])).toEqual({
      title: 'Trip',
      body: 'Anya added "Dinner" — your share ₴450.00',
      url: 'kitty://group/g1/expense/e1',
    });
  });

  it('names every author once and never adds different currencies together', () => {
    const body = pushText(group, [
      item(),
      item({ actorName: 'Ben', currency: 'USD', shareMinor: 500 }),
      item({ actorName: 'Chen', shareMinor: 100 }),
      item(),
    ]).body;
    expect(body).toBe(
      'Anya, Ben and Chen added 4 expenses in "Trip" — your share ₴901.00 + US$5.00',
    );
  });
});
