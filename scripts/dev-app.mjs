import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const electronCommand = process.platform === 'win32'
    ? 'node_modules\\.bin\\electron.cmd'
    : 'node_modules/.bin/electron';

// Sync macOS dev Electron.app bundle icon so Stage Manager / Mission Control / Cmd+Tab show LumiCull's icon in dev mode too.
if (process.platform === 'darwin') {
    const srcIcon = 'build/icon.icns';
    const devApp = 'node_modules/electron/dist/Electron.app';
    const destIcon = `${devApp}/Contents/Resources/electron.icns`;
    try {
        if (fs.existsSync(srcIcon) && fs.existsSync(destIcon)) {
            const srcBuf = fs.readFileSync(srcIcon);
            const destBuf = fs.readFileSync(destIcon);
            if (!srcBuf.equals(destBuf)) {
                fs.copyFileSync(srcIcon, destIcon);
                const now = new Date();
                fs.utimesSync(devApp, now, now);
            }
        }
    } catch {
        // Non-fatal in dev mode.
    }
}

const children = new Set();

function run(command, args, options = {}) {
    const child = spawn(command, args, {
        stdio: 'inherit',
        shell: false,
        ...options,
    });
    children.add(child);
    child.on('exit', () => children.delete(child));
    return child;
}

function shutdown(signal = 'SIGTERM') {
    for (const child of children) {
        if (!child.killed) child.kill(signal);
    }
}

async function waitForServer(url, timeoutMs = 30000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        try {
            const response = await fetch(url, { method: 'HEAD' });
            if (response.ok) return;
        } catch {
            // Vite is still booting.
        }
        await delay(300);
    }
    throw new Error(`Timed out waiting for ${url}`);
}

process.on('SIGINT', () => {
    shutdown('SIGINT');
    process.exit(130);
});

process.on('SIGTERM', () => {
    shutdown('SIGTERM');
    process.exit(143);
});

const vite = run(npmCommand, ['run', 'dev', '--', '--host', '127.0.0.1']);

try {
    await waitForServer(devServerUrl);
} catch (error) {
    console.error(error.message);
    shutdown();
    process.exit(1);
}

const electron = run(electronCommand, ['.'], {
    env: {
        ...process.env,
        NODE_ENV: 'development',
        VITE_DEV_SERVER_URL: devServerUrl,
    },
});

electron.on('exit', (code, signal) => {
    shutdown();
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 0);
});

vite.on('exit', (code) => {
    if (code && !electron.killed) {
        console.error(`Vite exited with code ${code}`);
        shutdown();
        process.exit(code);
    }
});
