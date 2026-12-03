/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/src'],
  // The first test of a file also loads React Native; under a full parallel run that takes seconds.
  testTimeout: 30_000,
  setupFilesAfterEnv: ['<rootDir>/src/shared/testing/setup.ts'],
  moduleNameMapper: {
    '^@shopify/flash-list$': '<rootDir>/src/shared/testing/flash-list.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@kitty/shared/testing/(.*)$': '<rootDir>/../../packages/shared/testing/$1',
    '^@kitty/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
  },
};
