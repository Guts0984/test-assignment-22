// Lets the e2e job build a second copy of the app (`-PappIdSuffix=.b`): its own database,
// keystore and session, which is the "second phone" of the two-phone flows.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- config plugins are CommonJS
const { withAppBuildGradle } = require('expo/config-plugins');

const BLOCK = `
if (project.hasProperty('appIdSuffix')) {
    android.defaultConfig.applicationIdSuffix = project.property('appIdSuffix')
}
`;

module.exports = (config) =>
  withAppBuildGradle(config, (gradle) => {
    if (!gradle.modResults.contents.includes('appIdSuffix')) {
      gradle.modResults.contents += BLOCK;
    }
    return gradle;
  });
