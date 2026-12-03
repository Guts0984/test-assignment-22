// Generates the mobile API client from apps/api/openapi.json. Never edit the output by hand.
module.exports = {
  kitty: {
    input: { target: './apps/api/openapi.json' },
    output: {
      target: './apps/mobile/src/shared/api/generated/client.ts',
      client: 'fetch',
      mode: 'single',
      clean: true,
      override: {
        mutator: { path: './apps/mobile/src/shared/api/http.ts', name: 'http' },
      },
    },
  },
};
