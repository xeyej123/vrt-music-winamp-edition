const { build } = require('../package.json');

module.exports = {
  ...build,
  directories: { buildResources: 'res/yaamp-modern', output: 'artifacts-public' },
  extraMetadata: { yaampNativeOnly: true },
  files: [
    'main.js',
    'package.json',
    'src/node/**/*',
    'native/ml_yaamp.dll',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
  ],
  win: { ...build.win, icon: 'icon.ico', signAndEditExecutable: false },
  nsis: {
    ...build.nsis,
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    license: 'LICENSE',
  },
};
