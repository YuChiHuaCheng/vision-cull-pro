// Bound concurrent Quick Look work and the compressed in-memory cache independently.
function createThumbnailService(nativeImage, { concurrency = 3, budget = 32 * 1024 * 1024 } = {}) {
    const cache = new Map();
    const waiting = [];
    let used = 0;
    let active = 0;

    async function get(file, stat, signal) {
        const key = JSON.stringify([file, stat.size, stat.mtimeMs]);
        if (cache.has(key)) {
            const hit = cache.get(key);
            cache.delete(key);
            cache.set(key, hit);
            return hit;
        }
        if (active >= concurrency) await new Promise(resolve => waiting.push(resolve));
        active++;
        try {
            if (signal?.aborted) return null;
            if (cache.has(key)) return cache.get(key);
            const image = await nativeImage.createThumbnailFromPath(file, { width: 360, height: 360 });
            if (image.isEmpty()) return null;
            const bytes = image.toJPEG(82);
            if (!cache.has(key) && bytes.length <= budget) {
                cache.set(key, bytes);
                used += bytes.length;
                while (used > budget) {
                    const oldest = cache.keys().next().value;
                    used -= cache.get(oldest).length;
                    cache.delete(oldest);
                }
            }
            return bytes;
        } catch {
            // The local protocol can still serve the original if Quick Look fails.
            return null;
        } finally {
            active--;
            waiting.shift()?.();
        }
    }
    return { get };
}

module.exports = { createThumbnailService };
