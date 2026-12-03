import type { Context } from '../../infra/context';
import { fanOut } from './repo/fan-out';
import { sendDue } from './repo/send';

/** Send first: it closes ended windows, so late events can open the next one. */
export const processPushes = async (context: Context): Promise<void> => {
  const { db, push, now, env } = context;
  const send = () => sendDue({ db, push, now, maxAttempts: env.PUSH_MAX_ATTEMPTS });
  await fanOut(db, now(), env.PUSH_GROUP_WINDOW_MS);
  await send();
  await fanOut(db, now(), env.PUSH_GROUP_WINDOW_MS);
};
