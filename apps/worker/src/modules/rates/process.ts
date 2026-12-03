import { fixPendingRates } from '@kitty/db/fx';
import type { Context } from '../../infra/context';

/** Expenses saved while rates were unavailable get theirs here, for their own date. */
export const processRates = async (context: Context): Promise<void> => {
  const changed = await fixPendingRates(context.db, context.rates, context.now);
  for (const [groupId, version] of changed) context.groupChanged(groupId, version);
};
