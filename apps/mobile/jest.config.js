/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/src'],
  moduleNameMapper: {
    '^@shopify/flash-list$': '<rootDir>/src/shared/testing/flash-list.ts',
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@kitty/shared/testing/(.*)$': '<rootDir>/../../packages/shared/testing/$1',
    '^@kitty/shared/(.*)$': '<rootDir>/../../packages/shared/src/$1',
  },
};
