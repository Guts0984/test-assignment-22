// Expo's monorepo-aware defaults, plus one swap: outside perf builds every `*.perf` module
// resolves to its `*.noop` sibling, so the frame counter, marks and golden vectors never
// reach a release bundle.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const perfBuild = process.env.EXPO_PUBLIC_APP_ENV === 'perf';

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const name =
    !perfBuild && moduleName.endsWith('.perf')
      ? moduleName.replace(/\.perf$/, '.noop')
      : moduleName;
  return context.resolveRequest(context, name, platform);
};

module.exports = config;
