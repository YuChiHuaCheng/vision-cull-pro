const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function signTarget(targetPath) {
    if (!fs.existsSync(targetPath)) return;
    execFileSync('codesign', ['--force', '--sign', '-', targetPath], { stdio: 'inherit' });
}

function embedAndSignSparkle(appPath, rootDir) {
    const srcFramework = path.resolve(
        process.env.SPARKLE_FRAMEWORK_DIR
            ? path.join(process.env.SPARKLE_FRAMEWORK_DIR, 'Sparkle.framework')
            : path.join(rootDir, '.local-tools', 'sparkle', 'Sparkle.framework')
    );
    if (!fs.existsSync(srcFramework)) {
        console.log('[afterPack] Sparkle.framework not found locally; packaging without Sparkle.');
        return;
    }

    const destFrameworksDir = path.join(appPath, 'Contents', 'Frameworks');
    const destFramework = path.join(destFrameworksDir, 'Sparkle.framework');
    fs.mkdirSync(destFrameworksDir, { recursive: true });
    fs.rmSync(destFramework, { recursive: true, force: true });

    // Preserve symlinks inside Sparkle.framework (Versions/Current, etc.) via ditto.
    execFileSync('ditto', [srcFramework, destFramework], { stdio: 'inherit' });

    // Sign nested Sparkle 2 components inside-out before signing the outer framework and app.
    const verB = path.join(destFramework, 'Versions', 'B');
    signTarget(path.join(verB, 'XPCServices', 'Installer.xpc'));
    signTarget(path.join(verB, 'XPCServices', 'Downloader.xpc'));
    signTarget(path.join(verB, 'Autoupdate'));
    signTarget(path.join(verB, 'Updater.app'));
    signTarget(destFramework);
}

// Embed Sparkle.framework (when present) and apply ad-hoc integrity signing for Apple Silicon.
module.exports = async ({ electronPlatformName, appOutDir, packager }) => {
    if (electronPlatformName !== 'darwin') return;
    const rootDir = path.resolve(__dirname, '..');
    const appPath = path.join(appOutDir, packager.appInfo.productFilename + '.app');

    embedAndSignSparkle(appPath, rootDir);

    const nativeAddon = path.join(appPath, 'Contents', 'Resources', 'native', 'sparkle-bridge.node');
    signTarget(nativeAddon);

    execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
};
