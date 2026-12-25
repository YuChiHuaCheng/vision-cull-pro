const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');

// Bound concurrent Quick Look work, in-memory LRU cache, and optional persistent disk LRU cache.
function createThumbnailService(
    nativeImage,
    {
        concurrency = 3,
        budget = 32 * 1024 * 1024,
        diskCacheDir = null,
        diskBudget = 500 * 1024 * 1024,
        fsModule = fs,
        pathModule = path,
    } = {}
) {
    const cache = new Map();
    const waiting = [];
    let used = 0;
    let active = 0;
    let writesSinceEvict = 0;
    let evicting = false;

    function putMemory(key, bytes) {
        if (!bytes || bytes.length > budget) return;
        if (cache.has(key)) {
            cache.delete(key);
            cache.set(key, bytes);
            return;
        }
        cache.set(key, bytes);
        used += bytes.length;
        while (used > budget) {
            const oldest = cache.keys().next().value;
            used -= cache.get(oldest).length;
            cache.delete(oldest);
        }
    }

    function diskPathFor(file, stat) {
        if (!diskCacheDir) return null;
        const hash = createHash('sha1')
            .update(`${file}\0${stat.size}\0${stat.mtimeMs}`)
            .digest('hex')
            .slice(0, 24);
        return pathModule.join(diskCacheDir, `${hash}.jpg`);
    }

    async function readDisk(filePath) {
        if (!filePath || !fsModule.promises?.readFile) return null;
        try {
            const buf = await fsModule.promises.readFile(filePath);
            if (!buf?.length) return null;
            // Refresh mtime asynchronously for LRU ordering without blocking thumbnail delivery.
            const now = new Date();
            fsModule.promises.utimes?.(filePath, now, now).catch(() => {});
            return buf;
        } catch {
            return null;
        }
    }

    async function evictDiskIfNeeded() {
        if (!diskCacheDir || evicting || !fsModule.promises?.readdir) return;
        evicting = true;
        try {
            const names = await fsModule.promises.readdir(diskCacheDir);
            const entries = [];
            let totalBytes = 0;
            for (const name of names) {
                if (!name.endsWith('.jpg')) continue;
                const full = pathModule.join(diskCacheDir, name);
                try {
                    const st = await fsModule.promises.stat(full);
                    if (!st.isFile()) continue;
                    totalBytes += st.size;
                    entries.push({ full, size: st.size, mtimeMs: st.mtimeMs });
                } catch {
                    // Ignore concurrently removed entries.
                }
            }
            if (totalBytes <= diskBudget) return;
            const target = Math.floor(diskBudget * 0.8);
            entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
            for (const item of entries) {
                if (totalBytes <= target) break;
                try {
                    await fsModule.promises.unlink(item.full);
                    totalBytes -= item.size;
                } catch {
                    // Ignore removal errors.
                }
            }
        } catch {
            // Disk eviction is best-effort.
        } finally {
            evicting = false;
        }
    }

    function writeDiskAsync(filePath, bytes) {
        if (!filePath || !bytes?.length || !fsModule.promises?.writeFile) return;
        const tempPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`;
        fsModule.promises.mkdir(diskCacheDir, { recursive: true })
            .then(() => fsModule.promises.writeFile(tempPath, bytes))
            .then(() => fsModule.promises.rename(tempPath, filePath))
            .then(() => {
                writesSinceEvict += 1;
                if (writesSinceEvict >= 40) {
                    writesSinceEvict = 0;
                    evictDiskIfNeeded();
                }
            })
            .catch(() => {
                fsModule.promises.unlink?.(tempPath).catch(() => {});
            });
    }

    async function get(file, stat, signal) {
        const key = JSON.stringify([file, stat.size, stat.mtimeMs]);
        if (cache.has(key)) {
            const hit = cache.get(key);
            cache.delete(key);
            cache.set(key, hit);
            return hit;
        }

        const diskFile = diskPathFor(file, stat);
        if (diskFile) {
            const fromDisk = await readDisk(diskFile);
            if (fromDisk) {
                if (signal?.aborted) return null;
                putMemory(key, fromDisk);
                return fromDisk;
            }
        }

        if (active >= concurrency) await new Promise(resolve => waiting.push(resolve));
        active++;
        try {
            if (signal?.aborted) return null;
            if (cache.has(key)) return cache.get(key);
            const image = await nativeImage.createThumbnailFromPath(file, { width: 360, height: 360 });
            if (image.isEmpty()) return null;
            const bytes = image.toJPEG(82);
            putMemory(key, bytes);
            if (diskFile) writeDiskAsync(diskFile, bytes);
            return bytes;
        } catch {
            // The local protocol can still serve the original if Quick Look fails.
            return null;
        } finally {
            active--;
            waiting.shift()?.();
        }
    }

    function getDiskStats() {
        if (!diskCacheDir) return { enabled: false, dir: null, files: 0, bytes: 0, budget: diskBudget };
        let files = 0;
        let bytes = 0;
        try {
            if (fsModule.existsSync(diskCacheDir)) {
                for (const name of fsModule.readdirSync(diskCacheDir)) {
                    if (!name.endsWith('.jpg')) continue;
                    try {
                        const st = fsModule.statSync(pathModule.join(diskCacheDir, name));
                        if (st.isFile()) {
                            files += 1;
                            bytes += st.size;
                        }
                    } catch { /* ignore */ }
                }
            }
        } catch { /* ignore */ }
        return { enabled: true, dir: diskCacheDir, files, bytes, budget: diskBudget };
    }

    function clearDiskCache() {
        cache.clear();
        used = 0;
        if (!diskCacheDir || !fsModule.existsSync(diskCacheDir)) {
            return { deletedFiles: 0, freedBytes: 0 };
        }
        let deletedFiles = 0;
        let freedBytes = 0;
        try {
            for (const name of fsModule.readdirSync(diskCacheDir)) {
                const full = pathModule.join(diskCacheDir, name);
                try {
                    const st = fsModule.statSync(full);
                    if (st.isFile()) {
                        fsModule.unlinkSync(full);
                        deletedFiles += 1;
                        freedBytes += st.size;
                    }
                } catch { /* ignore */ }
            }
        } catch { /* ignore */ }
        return { deletedFiles, freedBytes };
    }

    return { get, getDiskStats, clearDiskCache };
}

module.exports = { createThumbnailService };
