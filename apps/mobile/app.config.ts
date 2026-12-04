import type { ExpoConfig } from 'expo/config';

const webOrigin = new URL(process.env.EXPO_PUBLIC_WEB_ORIGIN ?? 'http://localhost:8080');
// The local stack is plain HTTP; a real release would talk TLS only.
const cleartext = webOrigin.protocol === 'http:';

const config: ExpoConfig = {
  name: 'Kitty',
  slug: 'kitty',
  version: '0.1.0',
  scheme: 'kitty',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'dev.kitty.app',
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: !cleartext,
        data: [
          { scheme: webOrigin.protocol.slice(0, -1), host: webOrigin.hostname, pathPrefix: '/i/' },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  ios: {
    bundleIdentifier: 'dev.kitty.app',
    associatedDomains: [`applinks:${webOrigin.hostname}`],
    infoPlist: { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } },
  },
  plugins: [
    ['expo-router', { root: './app' }],
    'expo-dev-client',
    'expo-secure-store',
    'expo-notifications',
    './plugins/app-id-suffix',
    ['expo-image-picker', { cameraPermission: 'Take a photo of a receipt.' }],
    [
      'expo-build-properties',
      {
        android: {
          usesCleartextTraffic: cleartext,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          // Native libraries compressed in the APK (about 21 MB stored as is otherwise): a smaller
          // download, paid for with the libraries extracted on the device at install.
          useLegacyPackaging: true,
        },
        // C, C++ and Objective-C compiles go through ccache when it is installed (CI caches its
        // results between runs); without ccache the build is unchanged.
        ios: { ccacheEnabled: true },
      },
    ],
  ],
};

export default config;
