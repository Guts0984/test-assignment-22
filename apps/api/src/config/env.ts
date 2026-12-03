import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const int = (fallback: number) => z.coerce.number().int().min(1).default(fallback);
const list = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((value) =>
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  API_PORT: z.coerce.number().int().min(0).default(3000),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  RATES_URL: z.url().default('http://rates:4001'),
  MIGRATE_ON_START: flag.default(true),
  SEED_ON_START: flag.default(true),

  PUBLIC_WEB_ORIGIN: z.url().default('http://localhost:8080'),
  CORS_ORIGINS: list('http://localhost:8080'),
  TRUSTED_PROXY_CIDRS: list('172.16.0.0/12,192.168.0.0/16,10.0.0.0/8'),
  BODY_LIMIT_BYTES: int(1_048_576),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SEC: int(600),
  REFRESH_TOKEN_PEPPER: z.string().min(32),
  REFRESH_TTL_DAYS: int(30),
  REFRESH_GRACE_MS: z.coerce.number().int().min(0).default(10_000),
  ARGON2_MEMORY_KIB: int(19_456),
  ARGON2_TIME_COST: int(2),
  ARGON2_PARALLELISM: int(1),
  INVITE_TTL_DAYS: int(7),
  QUERY_COUNTER: flag.default(false),
  S3_ENDPOINT: z.url().default('http://minio:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(3).default('receipts'),
  MINIO_ROOT_USER: z.string().min(3),
  MINIO_ROOT_PASSWORD: z.string().min(8),
  PUBLIC_UPLOAD_ORIGINS: z.string().default('http://localhost:8080'),
  RECEIPT_MAX_BYTES: z.coerce.number().int().positive().default(409_600),
  RECEIPT_URL_TTL_SEC: z.coerce.number().int().positive().default(300),
  RECEIPT_UPLOAD_TTL_SEC: z.coerce.number().int().positive().default(3600),
  RL_UPLOAD_USER_MAX: z.coerce.number().int().positive().default(120),
  RL_UPLOAD_USER_WINDOW_SEC: z.coerce.number().int().positive().default(60),
  QUEUE_PREFIX: z.string().default('kitty'),

  RL_KEY_PREFIX: z.string().default('rl'),
  RL_LOGIN_IP_MAX: int(20),
  RL_LOGIN_IP_WINDOW_SEC: int(60),
  RL_LOGIN_EMAIL_MAX: int(10),
  RL_LOGIN_EMAIL_WINDOW_SEC: int(900),
  RL_REGISTER_IP_MAX: int(10),
  RL_REGISTER_IP_WINDOW_SEC: int(3600),
  RL_REFRESH_IP_MAX: int(60),
  RL_REFRESH_IP_WINDOW_SEC: int(60),
  RL_INVITE_IP_MAX: int(30),
  RL_INVITE_IP_WINDOW_SEC: int(60),
  RL_SYNC_DEVICE_MAX: int(120),
  RL_SYNC_DEVICE_WINDOW_SEC: int(60),

  ANDROID_CERT_SHA256: z.string().default(''),
  IOS_APP_ID: z.string().default('TEAMID.dev.kitty.app'),
});

export type Env = Readonly<z.infer<typeof schema>>;

/** The only reader of process.env in the api. Tests pass their own source. */
export const loadEnv = (source: Record<string, string | undefined> = process.env): Env => {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    process.stderr.write(`Invalid api env:\n${z.prettifyError(parsed.error)}\n`);
    process.exit(1);
  }
  return Object.freeze(parsed.data);
};
