import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'Kitty',
  slug: 'kitty',
  version: '0.1.0',
  scheme: 'kitty',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  android: { package: 'dev.kitty.app' },
  ios: { bundleIdentifier: 'dev.kitty.app' },
  plugins: [['expo-router', { root: './app' }], 'expo-dev-client'],
};

export default config;
