// Deterministic generator for data/rates.json. Run: node scripts/generate.ts
// Values are units of UAH per 1 unit of the currency, as integers scaled by 1e9.
import { writeFileSync } from 'node:fs';

const BASE_E9: Record<string, number> = {
  USD: 41_500_000_000,
  EUR: 45_200_000_000,
  PLN: 10_550_000_000,
  GBP: 52_700_000_000,
  JPY: 275_000_000,
};

// Integer-only pseudo-random walk so the table is identical on every machine.
const step = (seed: number): number => (seed * 48_271) % 2_147_483_647;

const days: Record<string, Record<string, number>> = {};
let seed = 20_250_101;
const current = { ...BASE_E9 };
for (let t = Date.UTC(2025, 0, 1); t <= Date.UTC(2027, 11, 31); t += 86_400_000) {
  const date = new Date(t);
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
  for (const code of Object.keys(current)) {
    seed = step(seed);
    const base = BASE_E9[code] ?? 0;
    const delta = Math.trunc((base * ((seed % 41) - 20)) / 10_000);
    current[code] = (current[code] ?? base) + delta;
  }
  if (!weekend) days[date.toISOString().slice(0, 10)] = { ...current };
}

writeFileSync(
  new URL('../data/rates.json', import.meta.url),
  `${JSON.stringify({ quote: 'UAH', scale: 1_000_000_000, days })}\n`,
);
