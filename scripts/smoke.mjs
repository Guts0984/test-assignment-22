// Smoke test through nginx. Usage: pnpm smoke (the compose stack must be up).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const envFile = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((line) => /^[A-Z_0-9]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);
const base = `http://localhost:${envFile.NGINX_HOST_PORT ?? '8080'}`;

const expect = (condition, message) => {
  if (!condition) throw new Error(`smoke: ${message}`);
  console.log(`ok  ${message}`);
};

const services = execFileSync('docker', ['compose', 'ps', '--format', 'json'], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const count = (name) => services.filter((s) => s.Service === name && s.Health === 'healthy').length;

for (const name of ['postgres', 'redis', 'minio', 'rates', 'push', 'nginx']) {
  expect(count(name) === 1, `${name} is healthy`);
}
expect(count('api') === Number(envFile.API_REPLICAS ?? 2), 'both api copies are healthy');
expect(count('worker') === Number(envFile.WORKER_REPLICAS ?? 1), 'worker is healthy');

const health = await fetch(`${base}/health`);
expect(
  health.status === 200 && (await health.json()).service === 'api',
  'api answers through nginx',
);
