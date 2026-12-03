import { createApp } from './bootstrap';
import { loadEnv } from './config/env';
import { createCore } from './infra/core';
import { configureHttpServer } from './infra/http-server';

const start = async (): Promise<void> => {
  const core = createCore(loadEnv());
  const app = await createApp(core);
  configureHttpServer(app.getHttpServer());
  await app.listen(core.env.API_PORT, '0.0.0.0');
  core.logger.info({ port: core.env.API_PORT }, 'api listening');
  const stop = (): void => {
    void app
      .close()
      .then(core.close)
      .then(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
};

void start();
