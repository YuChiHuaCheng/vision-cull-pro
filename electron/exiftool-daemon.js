const path = require('path');
const { spawn, spawnSync } = require('child_process');

function commandExists(command) {
    const result = spawnSync('command', ['-v', command], {
        shell: true,
        stdio: 'ignore',
    });
    return result.status === 0;
}

function resolveExiftoolPath({ app, appDir = __dirname, resourcesPath = process.resourcesPath }) {
    if (app.isPackaged) return path.join(resourcesPath, 'bin', 'exiftool');
    if (process.env.EXIFTOOL_PATH) return process.env.EXIFTOOL_PATH;
    const localToolPath = path.join(appDir, '..', '.local-tools', 'exiftool');
    if (commandExists(localToolPath)) return localToolPath;
    if (commandExists('exiftool')) return 'exiftool';
    return null;
}

class ExiftoolDaemon {
    constructor({ app, appDir = __dirname }) {
        this.app = app;
        this.appDir = appDir;
        this.process = null;
        this.stdoutBuffer = '';
        this.pendingResolve = null;
        this.ready = false;
        this.available = false;
        this.executable = null;
        this.lastError = null;
    }

    start() {
        if (this.process) return this.status();

        const exiftoolPath = resolveExiftoolPath({ app: this.app, appDir: this.appDir });
        this.executable = exiftoolPath;

        if (!exiftoolPath) {
            this.ready = false;
            this.available = false;
            this.lastError = 'exiftool is not installed';
            console.warn('[Exiftool] Not available. RAW previews will be skipped.');
            return this.status();
        }

        this.process = spawn(exiftoolPath, ['-stay_open', 'true', '-@', '-']);
        this.available = true;
        this.ready = true;
        this.lastError = null;

        this.process.stdout.on('data', (data) => {
            this.stdoutBuffer += data.toString('binary');
            this._processBuffer();
        });

        this.process.stderr.on('data', (data) => {
            console.error('[Exiftool STDERR]', data.toString());
        });

        this.process.on('error', (err) => {
            console.error('[Exiftool] Failed to start:', err.message);
            this.lastError = err.message;
            this.available = false;
            this.ready = false;
        });

        this.process.on('close', (code) => {
            console.log(`[Exiftool] Process exited with code ${code}`);
            this.process = null;
            this.ready = false;
        });

        return this.status();
    }

    status() {
        return {
            available: this.available,
            ready: this.ready,
            executable: this.executable,
            error: this.lastError,
        };
    }

    _processBuffer() {
        const sentinel = '{ready}\n';
        let idx;
        while ((idx = this.stdoutBuffer.indexOf(sentinel)) !== -1) {
            const result = this.stdoutBuffer.slice(0, idx);
            this.stdoutBuffer = this.stdoutBuffer.slice(idx + sentinel.length);

            if (this.pendingResolve) {
                const resolve = this.pendingResolve;
                this.pendingResolve = null;
                resolve(result);
            }
        }
    }

    async execute(args) {
        if (!this.process || !this.ready) {
            throw new Error('Exiftool daemon not running');
        }

        return new Promise((resolve, reject) => {
            this.pendingResolve = resolve;
            const command = args.join('\n') + '\n-execute\n';

            try {
                this.process.stdin.write(command);
            } catch (err) {
                this.pendingResolve = null;
                reject(err);
                return;
            }

            setTimeout(() => {
                if (this.pendingResolve === resolve) {
                    this.pendingResolve = null;
                    reject(new Error('Exiftool command timed out'));
                }
            }, 30000);
        });
    }

    async extractPreview(filePath, outputPath, fs) {
        if (!this.ready) return null;

        try {
            await this.execute([
                '-b', '-PreviewImage', '-w!', `${outputPath}/%f.jpg`, filePath,
            ]);
            const baseName = path.parse(filePath).name;
            const previewPath = path.join(outputPath, `${baseName}.jpg`);
            if (fs.existsSync(previewPath)) return previewPath;

            await this.execute([
                '-b', '-JpgFromRaw', '-w!', `${outputPath}/%f.jpg`, filePath,
            ]);
            if (fs.existsSync(previewPath)) return previewPath;
            return null;
        } catch (err) {
            console.error(`[Exiftool] Preview extraction failed for ${filePath}:`, err.message);
            return null;
        }
    }

    async getMetadata(filePath) {
        if (!this.ready) return null;

        try {
            const raw = await this.execute([
                '-json',
                '-DateTimeOriginal',
                '-Model',
                '-LensModel',
                '-ImageWidth',
                '-ImageHeight',
                '-FileSize',
                '-MIMEType',
                filePath,
            ]);

            const parsed = JSON.parse(raw.trim() || '[]');
            const item = parsed[0] || {};
            return {
                capturedAt: item.DateTimeOriginal || null,
                camera: item.Model || null,
                lens: item.LensModel || null,
                width: item.ImageWidth || null,
                height: item.ImageHeight || null,
                fileSize: item.FileSize || null,
                mimeType: item.MIMEType || null,
            };
        } catch (err) {
            console.error(`[Exiftool] Metadata read failed for ${filePath}:`, err.message);
            return null;
        }
    }

    stop() {
        if (this.process) {
            try {
                this.process.stdin.write('-stay_open\nfalse\n');
            } catch {
                // Ignore shutdown errors.
            }
            this.process = null;
            this.ready = false;
        }
    }
}

module.exports = {
    ExiftoolDaemon,
    resolveExiftoolPath,
};
