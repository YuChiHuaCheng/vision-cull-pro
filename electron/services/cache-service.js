const { createHash } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

function createCacheService({ fsModule = fs, osModule = os, pathModule = path } = {}) {
    const sessionId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const cachePrefix = 'visioncull-';
    const cacheDir = pathModule.join(osModule.tmpdir(), `${cachePrefix}${sessionId}`);

    function ensureCacheDir() {
        if (!fsModule.existsSync(cacheDir)) {
            fsModule.mkdirSync(cacheDir, { recursive: true });
        }
        return cacheDir;
    }

    function ensureProjectCacheDir(projectPath) {
        const absolute = pathModule.resolve(projectPath);
        const hash = createHash('sha1').update(absolute).digest('hex').slice(0, 16);
        const dir = pathModule.join(ensureCacheDir(), 'proj-' + hash);
        fsModule.mkdirSync(dir, { recursive: true });
        return dir;
    }

    function cleanupSessionCache() {
        try {
            if (fsModule.existsSync(cacheDir)) {
                fsModule.rmSync(cacheDir, { recursive: true, force: true });
                console.log(`[Cache] Cleaned session cache: ${cacheDir}`);
            }
        } catch (error) {
            console.error('[Cache] Failed to clean session cache:', error.message);
        }
    }

    function cleanupOrphanedCaches() {
        let cleaned = 0;
        try {
            const tmpDir = osModule.tmpdir();
            const today = new Date().toDateString();
            const entries = fsModule.readdirSync(tmpDir);

            for (const entry of entries) {
                if (!entry.startsWith(cachePrefix)) continue;
                if (entry === `${cachePrefix}${sessionId}`) continue;

                const fullPath = pathModule.join(tmpDir, entry);
                try {
                    const stat = fsModule.statSync(fullPath);
                    if (stat.isDirectory() && stat.mtime.toDateString() !== today) {
                        fsModule.rmSync(fullPath, { recursive: true, force: true });
                        cleaned += 1;
                        console.log(`[Cache] Cleaned orphaned cache: ${fullPath}`);
                    }
                } catch {
                    // Ignore entries we can no longer inspect.
                }
            }
        } catch (error) {
            console.error('[Cache] Failed orphan cleanup:', error.message);
        }
        return cleaned;
    }

    function getCacheInfo() {
        return {
            cacheDir,
            tempDir: osModule.tmpdir(),
            cachePrefix,
        };
    }

    return {
        ensureCacheDir,
        ensureProjectCacheDir,
        cleanupSessionCache,
        cleanupOrphanedCaches,
        getCacheInfo,
    };
}

module.exports = {
    createCacheService,
};
