const { execFileSync } = require('node:child_process');
const path = require('node:path');

// Replacing Electron resources invalidates the original signature. Ad hoc signing
// provides integrity on Apple Silicon without claiming a Developer ID identity.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
    if (electronPlatformName !== 'darwin') return;
    const app = path.join(appOutDir, packager.appInfo.productFilename + '.app');
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
};
