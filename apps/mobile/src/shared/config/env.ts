// Only EXPO_PUBLIC_* values reach the bundle, so there are no secrets here. Expo inlines
// each variable by its static name.
import { z } from 'zod';

const schema = z.object({
  apiUrl: z.url().default('http://10.0.2.2:8080'),
  wsUrl: z.url().default('ws://10.0.2.2:8080'),
  webOrigin: z.url().default('http://localhost:8080'),
  appEnv: z.enum(['development', 'e2e', 'perf', 'release']).default('development'),
  syncPushBatch: z.coerce.number().int().min(1).max(500).default(200),
});

export const env = Object.freeze(
  schema.parse({
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    wsUrl: process.env.EXPO_PUBLIC_WS_URL,
    webOrigin: process.env.EXPO_PUBLIC_WEB_ORIGIN,
    appEnv: process.env.EXPO_PUBLIC_APP_ENV,
    syncPushBatch: process.env.EXPO_PUBLIC_SYNC_PUSH_BATCH,
  }),
);
export type Env = typeof env;
