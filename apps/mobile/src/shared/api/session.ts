// The access token stays in memory; the refresh token in secure storage. One refresh at a
// time, so parallel requests cannot burn each other's rotating token.
import { z } from 'zod';
import type { ApiFailure } from './call';
import type { SecretStore } from '../secure/store';
import type { Result } from '@kitty/shared/result';

const tokensSchema = z.object({ accessToken: z.string(), refreshToken: z.string() });
export type Tokens = z.infer<typeof tokensSchema>;

export type RefreshOutcome = 'ok' | 'revoked' | 'offline';

export const createSession = (deps: {
  store: SecretStore;
  refresh: (refreshToken: string, deviceId: string) => Promise<Result<unknown, ApiFailure>>;
  onRevoked: () => void;
}) => {
  let access: string | undefined;
  let running: Promise<RefreshOutcome> | undefined;

  const adopt = async (tokens: Tokens): Promise<void> => {
    await deps.store.set('refreshToken', tokens.refreshToken);
    access = tokens.accessToken;
  };

  const rotate = async (): Promise<RefreshOutcome> => {
    const token = await deps.store.get('refreshToken');
    const deviceId = await deps.store.get('deviceId');
    if (!token || !deviceId) return 'revoked';
    const reply = await deps.refresh(token, deviceId);
    if (!reply.ok) {
      // Only a definite refusal signs out; no network or a busy server must not.
      if (reply.error.status !== 401) return 'offline';
      deps.onRevoked();
      return 'revoked';
    }
    const parsed = z.object({ tokens: tokensSchema }).or(tokensSchema).safeParse(reply.value);
    if (!parsed.success) return 'offline';
    await adopt('tokens' in parsed.data ? parsed.data.tokens : parsed.data);
    return 'ok';
  };

  const refresh = (): Promise<RefreshOutcome> => {
    running ??= rotate().finally(() => {
      running = undefined;
    });
    return running;
  };

  return {
    adopt,
    refresh,
    accessToken: async (): Promise<string | undefined> => {
      if (!access) await refresh();
      return access;
    },
    current: (): string | undefined => access,
    clear: (): void => {
      access = undefined;
    },
  };
};
export type Session = ReturnType<typeof createSession>;
