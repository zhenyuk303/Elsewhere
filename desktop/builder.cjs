const path = require('node:path')

module.exports = {
  appId: 'com.elsewhere.desktop',
  productName: 'Elsewhere',
  artifactName: 'Elsewhere-Portable.${ext}',
  electronDist: process.env.ELSEWHERE_ELECTRON_DIST,
  directories: { output: process.env.ELSEWHERE_INSTALLER_OUTPUT },
  asar: true,
  npmRebuild: false,
  files: ['main.cjs', 'gateway.cjs', 'services.cjs', 'ai-ssh.cjs', 'package.json'],
  extraResources: [{ from: path.join(__dirname, 'payload'), to: 'elsewhere' }],
  win: { icon: 'payload/elsewhere.ico', target: ['nsis', 'zip'] },
  nsis: {
    artifactName: 'Elsewhere-Setup.${ext}',
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Elsewhere',
    deleteAppDataOnUninstall: false,
    differentialPackage: false,
  },
};
