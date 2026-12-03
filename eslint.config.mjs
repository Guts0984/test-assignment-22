// Root flat config: server packages, shared, stubs and scripts.
// The mobile app has its own rules appended below (FSD boundaries, no AsyncStorage).
import js from '@eslint/js';
import { mobileConfig } from './apps/mobile/eslint.mobile.mjs';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '**/.expo/**',
      'apps/mobile/android/**',
      'apps/mobile/ios/**',
      'apps/mobile/dist/**',
      'apps/mobile/expo-env.d.ts',
      '**/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': 'allow-with-description' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'error',
    },
  },
  {
    // Only env modules may read process.env.
    files: ['apps/api/src/**/*.ts', 'apps/worker/src/**/*.ts', 'infra/stubs/*/src/**/*.ts'],
    ignores: ['**/config/env.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Read env only through config/env.ts' },
      ],
    },
  },
  {
    // Money is integer minor units: no float parsing or rounding helpers in money code.
    files: ['packages/shared/src/money/**/*.ts', 'packages/shared/src/sync/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', 'parseFloat'],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='toFixed']",
          message: 'No float formatting of money',
        },
        {
          selector:
            "CallExpression[callee.object.name='Number'][callee.property.name='parseFloat']",
          message: 'No floats in money code',
        },
        { selector: 'ClassDeclaration', message: 'Functional code only' },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'infra/emulator/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  ...mobileConfig,
  prettier,
);
