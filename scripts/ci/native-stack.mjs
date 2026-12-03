// The server stack without Docker, for the macOS CI runner (it has none). Same api, worker,
// stubs, Postgres, Redis, MinIO, nginx and Toxiproxy; one api copy; loose rate limits.
// Needs: brew install postgresql@16 redis minio nginx toxiproxy; pnpm build.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');
process.loadEnvFile(join(root, '.env'));
const env = process.env;
const work = join(tmpdir(), 'kitty-stack');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'logs'), { recursive: true });

const start = (name, command, args, extra = {}, cwd = root) => {
  const log = openSync(join(work, 'logs', `${name}.log`), 'a');
  spawn(command, args, {
    cwd,
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...env, ...extra },
  }).unref();
};
const waitFor = async (url, what) => {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const up = await fetch(url).then(
      () => true,
      () => false,
    );
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} did not start; see ${work}/logs`);
};

const pg = join(
  execFileSync('brew', ['--prefix', 'postgresql@16'], { encoding: 'utf8' }).trim(),
  'bin',
);
const data = join(work, 'pg');
const password = join(work, 'pw');
writeFileSync(password, env.POSTGRES_PASSWORD, { mode: 0o600 });
execFileSync(join(pg, 'initdb'), ['-D', data, '-U', env.POSTGRES_USER, `--pwfile=${password}`]);
execFileSync(
  join(pg, 'pg_ctl'),
  ['-D', data, '-o', '-p 5432 -k /tmp', '-l', join(work, 'logs/pg.log'), '-w', 'start'],
  { stdio: 'inherit' },
);
execFileSync(join(pg, 'createdb'), ['-h', '127.0.0.1', '-U', env.POSTGRES_USER, env.POSTGRES_DB], {
  env: { ...env, PGPASSWORD: env.POSTGRES_PASSWORD },
});

start('redis', 'redis-server', ['--requirepass', env.REDIS_PASSWORD, '--save', '']);
start('minio', 'minio', ['server', join(work, 'minio'), '--address', '127.0.0.1:9000']);

const local = {
  NODE_ENV: 'production',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  RATES_URL: `http://127.0.0.1:${env.RATES_PORT}`,
  PUSH_URL: `http://127.0.0.1:${env.PUSH_PORT}`,
  TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
  ...Object.fromEntries(
    ['LOGIN_IP', 'LOGIN_EMAIL', 'REGISTER_IP', 'REFRESH_IP', 'INVITE_IP', 'SYNC_DEVICE'].map(
      (n) => [`RL_${n}_MAX`, '100000'],
    ),
  ),
};
start('rates', 'node', ['src/main.ts'], local, join(root, 'infra/stubs/rates'));
start('push', 'node', ['src/main.ts'], local, join(root, 'infra/stubs/push'));
await waitFor('http://127.0.0.1:9000/minio/health/live', 'minio');
await waitFor(`http://127.0.0.1:${env.RATES_PORT}/health`, 'rates');
start('api', 'node', ['dist/entrypoint.js'], local, join(root, 'apps/api'));
await waitFor(`http://127.0.0.1:${env.API_PORT}/health`, 'api');
start('worker', 'node', ['dist/main.js'], local, join(root, 'apps/worker'));

const nginx = join(work, 'nginx.conf');
writeFileSync(
  nginx,
  `pid ${work}/nginx.pid;
error_log ${work}/logs/nginx-error.log;
events {}
http {
  client_body_temp_path ${work}/body;
  proxy_temp_path ${work}/proxy;
  map $http_upgrade $connection_upgrade { default upgrade; '' ''; }
  server {
    listen ${env.NGINX_HOST_PORT};
    access_log off;
    client_max_body_size 1m;

    # nginx's own refusals use the api's error shape, not an HTML page.
    error_page 400 = @bad_request;
    error_page 413 = @too_large;
    error_page 502 503 504 = @unavailable;
    location @bad_request {
        default_type application/json;
        return 400 '{"error":{"code":"VALIDATION_FAILED","message":"Bad request","requestId":"$request_id"}}';
    }
    location @too_large {
        default_type application/json;
        return 413 '{"error":{"code":"PAYLOAD_TOO_LARGE","message":"Request body is too large","requestId":"$request_id"}}';
    }
    location @unavailable {
        default_type application/json;
        return 503 '{"error":{"code":"SERVICE_UNAVAILABLE","message":"Try again","requestId":"$request_id"}}';
    }
    location /${env.S3_BUCKET} {
      proxy_pass http://127.0.0.1:9000;
      proxy_set_header Host $http_host;
    }
    location / {
      proxy_pass http://127.0.0.1:${env.API_PORT};
      proxy_http_version 1.1;
      proxy_set_header Host $http_host;
      proxy_set_header X-Forwarded-For $remote_addr;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection $connection_upgrade;
    }
  }
}
`,
);
execFileSync('nginx', ['-c', nginx, '-p', work], { stdio: 'inherit' });

const toxi = join(work, 'toxiproxy.json');
writeFileSync(
  toxi,
  JSON.stringify([
    {
      name: 'edge',
      listen: `127.0.0.1:${env.TOXIPROXY_HOST_PORT}`,
      upstream: `127.0.0.1:${env.NGINX_HOST_PORT}`,
      enabled: true,
    },
  ]),
);
start('toxiproxy', 'toxiproxy-server', ['-config', toxi, '-port', env.TOXIPROXY_API_PORT]);
await waitFor(`http://127.0.0.1:${env.TOXIPROXY_HOST_PORT}/health`, 'the edge proxy');
process.stdout.write(`stack up; logs in ${work}/logs\n`);
