// A link can point at an expense this phone does not have: no access, or not synced yet.
import { call } from '@/shared/api/call';
import { expensesGet } from '@/shared/api/generated/client';

export type Missing = 'checking' | 'no-access' | 'offline' | 'syncing';

export const checkMissing = async (groupId: string, expenseId: string): Promise<Missing> => {
  const reply = await call(() => expensesGet(groupId, expenseId));
  if (reply.ok) return 'syncing';
  return reply.error.code === 'NETWORK' ? 'offline' : 'no-access';
};

export const MISSING_TEXT: Record<Missing, string> = {
  checking: 'Opening…',
  'no-access': 'No access',
  offline: 'Not on this phone yet. Connect to load it.',
  syncing: 'Loading…',
};
