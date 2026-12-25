const { createHash } = require('crypto');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { formatCameraLabel, parseExifDateTimeMs } = require('./services/exif-fast');

function commandExists(command) {
    const result = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', command], {
        stdio: 'ignore',
    });
    return result.status === 0;
}

function resolveExiftoolPath({ app, appDir = __dirname, resourcesPath = process.resourcesPath }) {
    if (app.isPackaged) {
        const binary = path.join(resourcesPath, 'bin', 'exiftool',
            process.platform === 'win32' ? 'exiftool.exe' : 'exiftool');
        return require('node:fs').existsSync(binary) ? binary : null;
    }
    if (process.env.EXIFTOOL_PATH) return process.env.EXIFTOOL_PATH;
    const localToolPath = path.join(appDir, '..', '.local-tools', 'exiftool');
    if (commandExists(localToolPath)) return localToolPath;
    if (commandExists('exiftool')) return 'exiftool';
    return null;
}

function textValue(value) {
    return String(value ?? '').trim() || null;
}

// Keep ExifTool's display conversions for the legacy fields, WB and color space.
function opticalNumber(value) {
    const raw = String(value ?? '').trim().replace(/^f\s*\/\s*/i, '').replace(/\s*(mm|s|ev)$/i, '');
    const match = raw.match(/^([+-]?)(?:(\d+)\s+)?(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?$/);
    if (!match) return null;
    const [, sign, whole, numerator, denominator] = match;
    const number = Number(whole || 0) + Number(numerator) / Number(denominator ?? 1);
    return Number.isFinite(number) ? (sign === '-' ? -number : number) : null;
}

function shutterSpeed(value) {
    const seconds = opticalNumber(value);
    if (!(seconds > 0)) return null;
    const reciprocal = 1 / seconds;
    if ((String(value).includes('/') || seconds < 0.5) && Number.isInteger(reciprocal)) {
        return `1/${reciprocal}s`;
    }
    return `${seconds}s`;
}

function opticalMetadata(item) {
    const aperture = opticalNumber(item.FNumber);
    const focal = opticalNumber(item.FocalLength);
    const equivalent = opticalNumber(item.FocalLengthIn35mmFormat);
    const bias = opticalNumber(item.ExposureCompensation);
    const ev = bias == null ? null : Number(bias.toFixed(1));
    return {
        aperture: aperture > 0 ? `f/${aperture}` : null,
        shutterSpeed: shutterSpeed(item.ExposureTime),
        iso: opticalNumber(item.ISO) ?? textValue(item.ISO),
        focalLength: focal > 0 ? `${focal}mm` : null,
        focalLength35mm: equivalent > 0 ? `${equivalent}mm` : null,
        exposureBias: ev == null ? null : `${ev > 0 ? '+' : ''}${ev} EV`,
        whiteBalance: textValue(item.WhiteBalance),
        colorSpace: textValue(item.ColorSpace),
    };
}

class ExiftoolDaemon {
    constructor({ app, appDir = __dirname, timeoutMs = 30000 }) {
        this.timeoutMs = timeoutMs;
        this.app = app;
        this.appDir = appDir;
        this.process = null;
        this.stdoutBuffer = '';
        this.queue = [];
        this.previewJobs = new Map();
        this.activeRequest = null;
        this.ready = false;
        this.available = false;
        this.executable = null;
        this.lastError = null;
    }

    start(recovery = false) {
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

        const child = spawn(exiftoolPath, ['-charset', 'filename=UTF8', '-stay_open', 'true', '-@', '-'], { windowsHide: true });
        this.process = child;
        this.available = true;
        this.ready = true;
        this.lastError = null;

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (data) => {
            if (child !== this.process || !this.activeRequest) return;
            this.stdoutBuffer += data;
            const marker = /\{ready\}\r?\n$/.exec(this.stdoutBuffer);
            if (!marker) return;
            const result = this.stdoutBuffer.slice(0, marker.index);
            this._finish(null, result);
            this._dispatch();
        });

        child.stderr.on('data', (data) => console.error('[Exiftool STDERR]', data.toString()));
        const fail = (error) => this._recover(child, error, recovery);
        child.on('error', fail);
        child.stdin.on('error', fail);
        child.stdout.on('error', fail);
        child.stderr.on('error', fail);
        child.on('close', (code, signal) => fail(new Error('Exiftool exited: ' + (signal || code))));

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

    _finish(error, result) {
        const request = this.activeRequest;
        this.activeRequest = null;
        this.stdoutBuffer = '';
        if (!request) return;
        clearTimeout(request.timer);
        if (error) request.reject(error);
        else request.resolve(result);
    }

    _terminate() {
        const child = this.process;
        this.process = null;
        this.ready = false;
        this.available = false;
        if (child && child.exitCode == null && child.signalCode == null) {
            try {
                child.kill('SIGKILL');
            } catch (error) {
                console.error('[Exiftool] Failed to terminate:', error.message);
            }
        }
    }

    _recover(child, error, recovery = false) {
        if (child !== this.process) return;
        const wasActive = Boolean(this.activeRequest);
        this.lastError = error.message;
        this._terminate();
        this._finish(error);
        // An idle replacement that cannot start must not cause a respawn loop.
        if (recovery && !wasActive && !this.queue.length) return;
        try {
            this.start(true);
        } catch (err) {
            this.lastError = err.message;
        }
        this._dispatch();
    }

    _dispatch() {
        if (this.activeRequest || !this.queue.length) return;
        if (!this.ready || !this.process) {
            const error = new Error(this.lastError || 'Exiftool daemon not running');
            for (const request of this.queue.splice(0)) request.reject(error);
            return;
        }
        const child = this.process;
        const request = this.queue.shift();
        this.activeRequest = request;
        request.timer = setTimeout(() => {
            if (this.activeRequest === request) {
                this._recover(child, new Error('Exiftool command timed out'));
            }
        }, this.timeoutMs);
        try {
            child.stdin.write(request.command);
        } catch (error) {
            this._recover(child, error);
        }
    }

    execute(args) {
        return new Promise((resolve, reject) => {
            if (args.some(arg => /[\r\n\0]/.test(arg))) {
                throw new Error('Invalid Exiftool argument');
            }
            this.queue.push({ command: args.join('\n') + '\n-execute\n', resolve, reject });
            this._dispatch();
        });
    }

    extractPreview(filePath, outputPath, fs) {
        // The preview protocol and background analyzer can request the same RAW concurrently.
        const key = JSON.stringify([filePath, outputPath]);
        if (!this.previewJobs.has(key)) {
            this.previewJobs.set(key, this._extractPreview(filePath, outputPath, fs)
                .finally(() => this.previewJobs.delete(key)));
        }
        return this.previewJobs.get(key);
    }

    async _extractPreview(filePath, outputPath, fs) {
        if (!this.ready) return null;

        try {
            const hash = createHash('sha1').update(filePath);
            try {
                const { size, mtimeMs } = fs.statSync(filePath);
                hash.update(':' + size + ':' + mtimeMs);
            } catch {
                // The path still isolates previews when metadata is unavailable.
            }
            const suffix = '-' + hash.digest('hex').slice(0, 16) + '.jpg';
            const previewPath = path.join(outputPath, path.parse(filePath).name + suffix);
            if (fs.existsSync(previewPath)) return previewPath;
            const pattern = path.join(outputPath.replace(/%/g, '%%'), '%f' + suffix);
            for (const tag of ['-PreviewImage', '-JpgFromRaw']) {
                await this.execute(['-b', tag, '-w!', pattern, filePath]);
                if (fs.existsSync(previewPath)) return previewPath;
            }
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
                '-FNumber',
                '-ExposureTime',
                '-ISO',
                '-FocalLength',
                '-FocalLengthIn35mmFormat',
                '-ExposureCompensation',
                '-WhiteBalance',
                '-ColorSpace',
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
                ...opticalMetadata(item),
            };
        } catch (err) {
            console.error(`[Exiftool] Metadata read failed for ${filePath}:`, err.message);
            return null;
        }
    }

    async getBatchCameraMetadata(filePaths = []) {
        if (!this.ready || !Array.isArray(filePaths) || !filePaths.length) return {};
        const valid = filePaths.filter((p) => typeof p === 'string' && p && !/[\r\n\0]/.test(p));
        if (!valid.length) return {};

        const out = {};
        const chunkSize = 64;
        for (let i = 0; i < valid.length; i += chunkSize) {
            const chunk = valid.slice(i, i + chunkSize);
            try {
                const raw = await this.execute([
                    '-json',
                    '-DateTimeOriginal',
                    '-CreateDate',
                    '-Make',
                    '-Model',
                    '-SerialNumber',
                    '-InternalSerialNumber',
                    '-LensModel',
                    ...chunk,
                ]);
                const parsed = JSON.parse(raw.trim() || '[]');
                for (const item of parsed) {
                    const sourceFile = item?.SourceFile;
                    if (!sourceFile) continue;
                    const dateStr = textValue(item.DateTimeOriginal) || textValue(item.CreateDate);
                    const camera = formatCameraLabel(item.Make, item.Model);
                    const serial = textValue(item.SerialNumber) || textValue(item.InternalSerialNumber);
                    const lens = textValue(item.LensModel);
                    const meta = {
                        capturedAt: dateStr,
                        capturedAtMs: parseExifDateTimeMs(dateStr),
                        camera,
                        cameraSerial: serial,
                        lens,
                    };
                    out[sourceFile] = meta;
                    out[path.resolve(sourceFile)] = meta;
                }
            } catch (err) {
                console.error('[Exiftool] Batch camera metadata read failed:', err.message);
            }
        }
        return out;
    }

    stop() {
        const error = new Error('Exiftool daemon stopped');
        this._terminate();
        this._finish(error);
        for (const request of this.queue.splice(0)) request.reject(error);
    }
}

module.exports = {
    ExiftoolDaemon,
    resolveExiftoolPath,
};
