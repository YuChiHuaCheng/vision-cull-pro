#!/usr/bin/env node
/**
 * Compile native macOS Sparkle 2 N-API bridge (build/native/sparkle-bridge.node).
 * Uses Apple Clang directly against Node's ABI-stable N-API headers (no node-gyp required).
 * No-ops cleanly on non-macOS platforms so Windows builds remain unaffected.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') {
    console.log('[Sparkle] Non-macOS platform detected; skipping Sparkle bridge build.');
    process.exit(0);
}

const root = path.resolve(__dirname, '..');
const sparkleDir = path.resolve(process.env.SPARKLE_FRAMEWORK_DIR || path.join(root, '.local-tools', 'sparkle'));
const frameworkPath = path.join(sparkleDir, 'Sparkle.framework');
const sourceFile = path.join(root, 'native', 'sparkle-mac', 'sparkle_bridge.mm');
const outDir = path.join(root, 'build', 'native');
const outFile = path.join(outDir, 'sparkle-bridge.node');

if (!fs.existsSync(frameworkPath)) {
    console.error(`[Sparkle] Missing Sparkle.framework at ${frameworkPath}`);
    console.error('[Sparkle] Download Sparkle 2.x release tar.xz into .local-tools/sparkle/ first.');
    process.exit(1);
}

function findNodeIncludeDir() {
    const execReal = fs.realpathSync(process.execPath);
    const candidates = [
        process.env.NODE_INCLUDE_DIR,
        path.resolve(path.dirname(execReal), '..', 'include', 'node'),
        '/opt/homebrew/include/node',
        '/usr/local/include/node',
    ].filter(Boolean);
    for (const dir of candidates) {
        if (fs.existsSync(path.join(dir, 'node_api.h'))) return dir;
    }
    throw new Error(`Could not locate node_api.h in: ${candidates.join(', ')}`);
}

const nodeIncludeDir = findNodeIncludeDir();
fs.mkdirSync(outDir, { recursive: true });

const arch = process.env.SPARKLE_ARCH || process.arch; // arm64 or x86_64
const clangArch = arch === 'x64' ? 'x86_64' : arch;

const args = [
    '-std=c++17',
    '-ObjC++',
    '-fobjc-arc',
    '-O2',
    '-arch', clangArch,
    '-mmacosx-version-min=12.0',
    '-DNAPI_VERSION=8',
    '-shared',
    '-undefined', 'dynamic_lookup',
    `-I${nodeIncludeDir}`,
    `-F${sparkleDir}`,
    '-framework', 'Sparkle',
    '-framework', 'Cocoa',
    // Resolve Sparkle.framework from LumiCull.app/Contents/Frameworks at runtime
    '-Wl,-rpath,@executable_path/../Frameworks',
    '-Wl,-rpath,@loader_path/../../Frameworks',
    '-o', outFile,
    sourceFile,
];

console.log(`[Sparkle] Compiling ${path.relative(root, outFile)} (${clangArch})...`);
execFileSync('clang++', args, { stdio: 'inherit' });
console.log(`[Sparkle] Built ${path.relative(root, outFile)} (${fs.statSync(outFile).size} bytes)`);
