const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const asar = require('@electron/asar');
const { resolveAnalyzerCommand } = require('../electron/analyzer-runtime');
const { resolveExiftoolPath } = require('../electron/exiftool-daemon');
const windows = process.platform === 'win32';
const resourcesPath = path.resolve(process.argv[2] || (windows ? 'release/win-unpacked/resources'
    : 'release/mac-arm64/LumiCull.app/Contents/Resources'));
const options = { resourcesPath, app: { isPackaged: true } };
const archive = path.join(resourcesPath, 'app.asar');
for (const file of ['dist/index.html', 'electron/main.js', 'electron/preload.js', 'electron/services/export-worker.js']) {
    assert.ok(asar.extractFile(archive, path.normalize(file)).length, file);
}
assert.equal(JSON.parse(asar.extractFile(archive, 'package.json')).version, require('../package.json').version);
if (!windows) {
    const appContents = path.resolve(resourcesPath, '..');
    const sparkleFw = path.join(appContents, 'Frameworks', 'Sparkle.framework', 'Versions', 'B', 'Sparkle');
    const sparkleBridge = path.join(resourcesPath, 'native', 'sparkle-bridge.node');
    const plist = fs.readFileSync(path.join(appContents, 'Info.plist'), 'utf8');
    assert.ok(fs.existsSync(sparkleFw), `Missing embedded Sparkle.framework at ${sparkleFw}`);
    assert.ok(fs.existsSync(sparkleBridge), `Missing native sparkle-bridge.node at ${sparkleBridge}`);
    assert.match(plist, /<key>SUFeedURL<\/key>/, 'Info.plist missing SUFeedURL');
    assert.match(plist, /<key>SUPublicEDKey<\/key>/, 'Info.plist missing SUPublicEDKey');
}
const analyzer = resolveAnalyzerCommand(options);
assert.ok(analyzer.available);
const exif = resolveExiftoolPath(options);
assert.ok(exif);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-test-'));
try {
    const opts = { cwd: tmp, encoding: 'utf8', timeout: 90000 };
    const file = path.join(tmp, '样片 #1.png');
    // Create an independent image with Python on the build host. The engine under test is the bundled executable.
    execFileSync(process.env.BUILD_PYTHON || 'python', ['-c',
        "import cv2,numpy as np,sys; cv2.imencode('.png',np.full((480,640,3),128,np.uint8))[1].tofile(sys.argv[1])",file],opts);
    const metadata = JSON.parse(execFileSync(exif, ['-charset', 'filename=UTF8', '-j', '-ImageWidth', '-@', '-'], { ...opts, input: path.basename(file) + '\n' }));
    assert.equal(metadata[0].ImageWidth, 640);
    const input = JSON.stringify({ file, req_id: 1, include_faces: false }) + '\nexit\n';
    const lines = execFileSync(analyzer.executable, [], { ...opts, input }).trim().split(/\r?\n/);
    assert.ok(lines.includes('READY'));
    const result = JSON.parse(lines.at(-1));
    assert.equal(result.req_id, 1);
    assert.equal(result.model_status.onnx_ready, true, result.reason);
    assert.equal(result.model_status.face_recognizer, 'sface', 'Bundled engine must load SFace ONNX model');
    assert.equal(result.image_size.width, 640);
    assert.equal(result.verdict, 'review', 'A featureless preview must not be rejected');
    assert.equal(result.focus.verdict, 'review');
    console.log('Packaged resources, ExifTool and ONNX engine passed', result.model_status);
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
