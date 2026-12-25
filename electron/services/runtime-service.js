const { resolveAnalyzerCommand } = require('../analyzer-runtime');

function createRuntimeService({ app, exiftoolDaemon, appDir, cacheService, thumbnailService, shellModule }) {
    function buildRawCapabilities(exiftoolStatus) {
        const ready = Boolean(exiftoolStatus?.available && exiftoolStatus?.ready);
        return {
            preview: ready,
            metadata: ready,
            sidecarXmp: true,
            mode: ready ? 'full' : 'degraded',
        };
    }

    return {
        getStatus() {
            const analyzer = resolveAnalyzerCommand({ app, appDir });
            const exiftool = exiftoolDaemon.status();
            return {
                analyzer: {
                    available: analyzer.available,
                    mode: analyzer.mode,
                    executable: analyzer.executable,
                    reason: analyzer.reason || null,
                },
                exiftool,
                raw: buildRawCapabilities(exiftool),
                cache: cacheService?.getCacheInfo?.() || null,
                thumbCache: thumbnailService?.getDiskStats?.() || null,
            };
        },

        cleanupCache() {
            const orphaned = cacheService?.cleanupOrphanedCaches?.() || 0;
            const thumbs = thumbnailService?.clearDiskCache?.() || { deletedFiles: 0, freedBytes: 0 };
            return {
                success: true,
                cleaned: orphaned,
                thumbDeletedFiles: thumbs.deletedFiles,
                thumbFreedBytes: thumbs.freedBytes,
            };
        },

        async openPath(target) {
            const cacheInfo = cacheService?.getCacheInfo?.() || {};
            const targets = {
                userData: app.getPath('userData'),
                temp: cacheInfo.tempDir,
                cache: cacheInfo.cacheDir,
            };
            const pathToOpen = targets[target];
            if (!pathToOpen) return { success: false, error: '未知路径' };
            const error = await shellModule.openPath(pathToOpen);
            return error ? { success: false, error } : { success: true, path: pathToOpen };
        },

        async openFilePath(pathToOpen) {
            if (!pathToOpen) return { success: false, error: '路径为空' };
            const error = await shellModule.openPath(pathToOpen);
            return error ? { success: false, error } : { success: true, path: pathToOpen };
        },
    };
}

module.exports = {
    createRuntimeService,
};
