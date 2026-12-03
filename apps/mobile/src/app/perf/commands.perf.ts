// Perf builds only: what `pnpm perf` asks the app to do through `kitty://perf/…` links.
// Each command uses the same code paths as the screens and reports through the perf probe.
import { Image } from 'react-native';
import { checkGolden, type GoldenGroup } from '@kitty/shared/golden/compute';
import { addExpense } from '@kitty/shared/sync/local/commands';
import { int, text } from '@kitty/shared/sync/local/port';
import type { Currency } from '@kitty/shared/money/currency';
import { compressPhoto, processUploads, queueReceipt } from '@/features/attach-receipt';
import type { Services } from '@/shared/model/services';
import { perf } from '@/shared/perf';
import type { PerfCommands } from './types';

let services: Services | undefined;

const until = async (check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};

/** Makes `n` expenses offline, then reports when the outbox is empty again. */
const offlineChanges = async (s: Services, groupId: string, n: number): Promise<void> => {
  const me = s.user.get()?.userId ?? '';
  const [group] = await s.db.query('SELECT base_currency FROM groups WHERE id = ?', [groupId]);
  const members = await s.db.query(
    'SELECT user_id FROM members WHERE group_id = ? AND active = 1',
    [groupId],
  );
  const currency = text(group, 'base_currency') as Currency;
  const deps = { db: s.db, now: s.now, newId: s.newId };
  const date = s.now().toISOString().slice(0, 10);
  for (let i = 0; i < n; i += 1) {
    const amountMinor = 1_000 + i;
    await addExpense(deps, groupId, {
      title: `Offline ${i + 1}`,
      category: 'food',
      date,
      money: { amountMinor, currency },
      payers: [{ userId: me, amountMinor }],
      split: {
        mode: 'equal',
        participants: members.map((m) => ({ userId: text(m, 'user_id') })),
      },
      receiptId: null,
      note: '',
    });
  }
  perf.event('offline-created', { n });
  const empty = async () =>
    int((await s.db.query('SELECT count(*) AS n FROM outbox'))[0], 'n') === 0;
  if (await until(empty, 600_000)) perf.event('outbox-empty');
};

/** The receipt path of the form: compress, queue, sign and hand to the background uploader. */
const receipt = async (s: Services, groupId: string, uri: string): Promise<void> => {
  const t0 = performance.now();
  const { width, height } = await Image.getSize(uri);
  const compressed = await compressPhoto({ uri, width, height });
  const [latest] = await s.db.query(
    'SELECT id FROM expenses WHERE group_id = ? AND deleted = 0 ORDER BY created_at DESC LIMIT 1',
    [groupId],
  );
  if (!compressed || !latest) return perf.event('receipt-failed');
  const receiptId = s.newId();
  await queueReceipt(s, { receiptId, groupId, expenseId: text(latest, 'id'), uri: compressed });
  await processUploads(s);
  const [row] = await s.db.query('SELECT state FROM uploads WHERE id = ?', [receiptId]);
  perf.event('receipt', {
    ms: Math.round(performance.now() - t0),
    state: row ? text(row, 'state') : 'done',
  });
};

const golden = async (): Promise<void> => {
  try {
    // Loaded on demand: 900 KB of vectors must not slow down every perf-build start.
    const { default: vectors } = await import('@kitty/shared/golden/vectors.json');
    const n = checkGolden(vectors as { input: GoldenGroup; expected: unknown }[]);
    perf.event('golden', { ok: n });
  } catch (error) {
    perf.event('golden', { failed: String(error).slice(0, 120).replaceAll(' ', '_') });
  }
};

export const perfCommands: PerfCommands = {
  attach: (next) => {
    services = next;
  },
  run: (link) => {
    const match = /perf\/([a-z-]+)\??(.*)$/.exec(link);
    if (!match || !services) return undefined;
    const s = services;
    const params = new URLSearchParams(match[2] ?? '');
    const groupId = params.get('group') ?? '';
    const fail = (error: unknown) =>
      perf.event('command-failed', { reason: String(error).slice(0, 120).replaceAll(' ', '_') });
    switch (match[1]) {
      case 'offline-changes':
        void offlineChanges(s, groupId, Number(params.get('n') ?? '500')).catch(fail);
        return `/group/${groupId}`;
      case 'receipt':
        void receipt(s, groupId, params.get('file') ?? '').catch(fail);
        return `/group/${groupId}`;
      case 'golden':
        void golden();
        return '/';
      default:
        return undefined;
    }
  },
};
