import { env } from './config/env.ts';
import { createPushServer } from './server.ts';

const server = createPushServer({ apiKey: env.PUSH_STUB_API_KEY, now: () => new Date() });
server.listen(env.PUSH_PORT, () => {
  process.stdout.write(`push stub listening on ${env.PUSH_PORT}\n`);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
