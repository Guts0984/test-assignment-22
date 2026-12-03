// Mobile-only rules: Feature-Sliced Design boundaries, slice public APIs and no AsyncStorage.
import boundaries from 'eslint-plugin-boundaries';
import globals from 'globals';

const LAYERS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared'];
const below = (layer) => LAYERS.slice(LAYERS.indexOf(layer) + 1);

const policies = [
  {
    from: { element: { type: 'routes' } },
    allow: { to: { element: { types: ['pages', 'app'] } } },
  },
  ...LAYERS.filter((layer) => layer !== 'shared').map((layer) => ({
    from: { element: { type: layer } },
    allow: { to: { element: { types: below(layer) } } },
  })),
  { from: { element: { type: 'shared' } }, allow: { to: { element: { type: 'shared' } } } },
  { from: { element: { type: 'app' } }, allow: { to: { element: { type: 'app' } } } },
];

export const mobileConfig = [
  {
    files: ['apps/mobile/**/*.{ts,tsx}'],
    plugins: { boundaries },
    settings: {
      'boundaries/root-path': 'apps/mobile',
      'boundaries/elements': [
        { type: 'routes', pattern: 'app/**/*', partialMatch: false },
        { type: 'app', pattern: 'src/app/**/*', partialMatch: false },
        { type: 'shared', pattern: 'src/shared/**/*', partialMatch: false },
        ...['pages', 'widgets', 'features', 'entities'].map((type) => ({
          type,
          pattern: `src/${type}/*`,
          capture: ['slice'],
        })),
      ],
      'import/resolver': { typescript: { project: 'apps/mobile/tsconfig.json' } },
    },
    rules: {
      'boundaries/dependencies': ['error', { default: 'disallow', policies }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@react-native-async-storage/async-storage',
              message: 'Use SQLite for data and expo-secure-store for tokens.',
            },
          ],
          patterns: [
            {
              group: ['@/pages/*/*', '@/widgets/*/*', '@/features/*/*', '@/entities/*/*'],
              message: 'Import a slice only through its public API (index.ts).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/mobile/**/*.test.{ts,tsx}', 'apps/mobile/*.js'],
    languageOptions: { globals: { ...globals.jest, ...globals.node } },
  },
  {
    files: ['apps/mobile/*.config.js'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
];
