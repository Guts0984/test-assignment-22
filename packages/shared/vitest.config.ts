import { defineConfig } from 'vitest/config';

// Property tests run thousands of cases; on a loaded machine (a release build alongside, a busy
// CI runner) they need more than Vitest's 5 s default.
export default defineConfig({ test: { testTimeout: 30_000 } });
