const fs = require('fs');
const path = require('path');
const { readFastExif } = require('./exif-fast');

function safeResolve(projectPath, relName, pathModule) {
    if (!projectPath || typeof relName !== 'string' || !relName || relName.includes('\0')) return null;
    const posix = relName.replace(/\\/g, '/');
    if (posix.startsWith('/') || posix.endsWith('/')) return null;
    const segs = posix.split('/');
    if (segs.some((s) => !s || s === '.' || s === '..')) return null;
    const full = pathModule.join(projectPath, ...segs);
    const rel = pathModule.relative(projectPath, full);
    if (!rel || rel.startsWith('..') || pathModule.isAbsolute(rel)) return null;
    return full;
}

function createPhotoMetadataService({ exiftoolDaemon, fsModule = fs, pathModule = path }) {
    return {
        async getMetadata(filePath) {
            if (!filePath || !fsModule.existsSync(filePath)) {
                return { success: false, error: '文件不存在' };
            }

            try {
                const stats = fsModule.statSync(filePath);
                const metadata = await exiftoolDaemon.getMetadata(filePath) || {};

                return {
                    success: true,
                    metadata: {
                        capturedAt: metadata.capturedAt || null,
                        camera: metadata.camera || null,
                        lens: metadata.lens || null,
                        width: metadata.width || null,
                        height: metadata.height || null,
                        fileSize: metadata.fileSize || `${(stats.size / (1024 * 1024)).toFixed(1)} MB`,
                        mimeType: metadata.mimeType || null,
                        aperture: metadata.aperture ?? null,
                        shutterSpeed: metadata.shutterSpeed ?? null,
                        iso: metadata.iso ?? null,
                        focalLength: metadata.focalLength ?? null,
                        focalLength35mm: metadata.focalLength35mm ?? null,
                        exposureBias: metadata.exposureBias ?? null,
                        whiteBalance: metadata.whiteBalance ?? null,
                        colorSpace: metadata.colorSpace ?? null,
                    },
                };
            } catch (error) {
                return { success: false, error: error.message };
            }
        },

        async getBatchCameraMetadata(projectPath, fileNames = []) {
            if (!projectPath || !fsModule.existsSync(projectPath)) {
                return { success: false, error: '项目目录不存在', items: {} };
            }
            const resolvedPairs = [];
            for (const fileName of (Array.isArray(fileNames) ? fileNames : [])) {
                const fullPath = safeResolve(projectPath, fileName, pathModule);
                if (!fullPath || !fsModule.existsSync(fullPath)) continue;
                resolvedPairs.push({ fileName, fullPath });
            }
            if (!resolvedPairs.length) return { success: true, items: {} };

            const exifBatch = exiftoolDaemon?.ready && typeof exiftoolDaemon.getBatchCameraMetadata === 'function'
                ? await exiftoolDaemon.getBatchCameraMetadata(resolvedPairs.map((p) => p.fullPath))
                : {};

            const items = {};
            for (const { fileName, fullPath } of resolvedPairs) {
                const fromExiftool = exifBatch[fullPath] || exifBatch[pathModule.resolve(fullPath)] || null;
                if (fromExiftool && (fromExiftool.camera || fromExiftool.capturedAtMs != null)) {
                    let capturedAtMs = fromExiftool.capturedAtMs;
                    if (capturedAtMs == null) {
                        try { capturedAtMs = fsModule.statSync(fullPath).mtimeMs ?? null; } catch { capturedAtMs = null; }
                    }
                    items[fileName] = {
                        camera: fromExiftool.camera || null,
                        cameraSerial: fromExiftool.cameraSerial || null,
                        lens: fromExiftool.lens || null,
                        capturedAt: fromExiftool.capturedAt || null,
                        capturedAtMs,
                    };
                } else {
                    items[fileName] = readFastExif(fullPath, fsModule);
                }
            }
            return { success: true, items };
        },
    };
}

module.exports = {
    createPhotoMetadataService,
};
