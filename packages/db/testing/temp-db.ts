// A throwaway database on the real Postgres, migrated like production.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

// __dirname exists both under Vitest and in CommonJS consumers.
const root = resolve(__dirname, '../../..');

export const loadRootEnv = (): void => {
  const file = `${root}/.env`;
  if (existsSync(file)) process.loadEnvFile(file);
};

const adminQuery = async (adminUrl: string, sql: string): Promise<void> => {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

export const createTempDb = async (): Promise<{ url: string; drop: () => Promise<void> }> => {
  loadRootEnv();
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl) throw new Error('DATABASE_URL is not set: copy .env.example to .env');
  const name = `kitty_test_${randomBytes(6).toString('hex')}`;
  await adminQuery(adminUrl, `CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  execFileSync(
    process.execPath,
    [`${root}/node_modules/prisma/build/index.js`, 'migrate', 'deploy'],
    {
      cwd: `${root}/packages/db`,
      env: { ...process.env, DATABASE_URL: url.toString() },
      stdio: 'pipe',
    },
  );
  return {
    url: url.toString(),
    drop: () => adminQuery(adminUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
  };
};
