import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = process.cwd();
const pythonPath = join(root, '.venv', 'bin', 'python');
const fixturePath = join(root, '..', 'test-photo-set', 'event_burst', 'IMG_0001_wedding_keep.jpg');

function run(label, command, args, options = {}) {
    process.stdout.write(`\n[smoke] ${label}\n`);
    const result = spawnSync(command, args, {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
        ...options,
    });

    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);

    if (result.status !== 0) {
        throw new Error(`${label} failed with exit code ${result.status}`);
    }
    return result;
}

run('electron script syntax', 'node', [
    '--check',
    'electron/main.js',
]);

for (const file of [
    'electron/file-types.js',
    'electron/services/thumbnail-service.js',
    'electron/services/export-worker.js',
    'electron/services/process-service.js',
    'electron/project-state.js',
    'electron/analyzer-runtime.js',
    'electron/exiftool-daemon.js',
    'scripts/dev-app.mjs',
]) {
    run(`${file} syntax`, 'node', ['--check', file]);
}

run('frontend build', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build']);

if (!existsSync(pythonPath)) {
    process.stdout.write('\n[smoke] analyzer skipped: .venv/bin/python not found\n');
    process.exit(0);
}

const analyzerPayload = existsSync(fixturePath)
    ? `${JSON.stringify({ file: fixturePath, threshold: 200, include_faces: false })}\nexit\n`
    : `${JSON.stringify({ threshold: 200, include_faces: false })}\nexit\n`;

const analyzer = run('python analyzer daemon', pythonPath, ['python/analyzer.py'], {
    input: analyzerPayload,
});

const jsonLine = analyzer.stdout
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('{'));

if (!jsonLine) {
    throw new Error('Analyzer did not emit a JSON result');
}

JSON.parse(jsonLine);
process.stdout.write('\n[smoke] ok\n');
