const path = require('path');

const RAW_EXTENSIONS = ['.cr2', '.cr3', '.nef', '.nrw', '.arw', '.raf', '.dng'];
const JPG_EXTENSIONS = ['.jpg', '.jpeg'];
const PNG_EXTENSIONS = ['.png'];
const ALL_IMAGE_EXTENSIONS = [...JPG_EXTENSIONS, ...PNG_EXTENSIONS, ...RAW_EXTENSIONS];

function normalizeFormatFilter(formatFilter = 'all') {
    if (Array.isArray(formatFilter)) {
        if (formatFilter.length === 0) return ['all'];
        return formatFilter.map((item) => String(item).toLowerCase());
    }

    if (typeof formatFilter === 'string' && formatFilter.includes(',')) {
        return formatFilter.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
    }

    return [String(formatFilter || 'all').toLowerCase()];
}

function isJPG(filename) {
    const ext = path.extname(filename).toLowerCase();
    return JPG_EXTENSIONS.includes(ext);
}

function isPNG(filename) {
    const ext = path.extname(filename).toLowerCase();
    return PNG_EXTENSIONS.includes(ext);
}

function isRAW(filename) {
    const ext = path.extname(filename).toLowerCase();
    return RAW_EXTENSIONS.includes(ext);
}

function isImage(filename, formatFilter = 'all') {
    const ext = path.extname(filename).toLowerCase();

    const normalizedFilter = normalizeFormatFilter(formatFilter);
    if (normalizedFilter.includes('all')) return ALL_IMAGE_EXTENSIONS.includes(ext);

    const allowRaw = normalizedFilter.includes('raw');
    const allowJpg = normalizedFilter.includes('jpg') || normalizedFilter.includes('jpeg');
    const allowPng = normalizedFilter.includes('png');

    if (allowRaw && RAW_EXTENSIONS.includes(ext)) return true;
    if (allowJpg && JPG_EXTENSIONS.includes(ext)) return true;
    if (allowPng && PNG_EXTENSIONS.includes(ext)) return true;

    return false;
}

const IGNORED_DIRECTORIES = new Set([
    '__MACOSX',
    'VisionCull_Selected',
    '$RECYCLE.BIN',
    'System Volume Information',
]);

function toPosixRelative(relPath) {
    return String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function deduplicateFiles(files) {
    const byDirAndStem = new Map();
    for (const file of files) {
        const normalized = toPosixRelative(file);
        const parsed = path.posix.parse(normalized);
        const key = `${parsed.dir.toLowerCase()}/${parsed.name.toLowerCase()}`;
        const existing = byDirAndStem.get(key);
        if (!existing || (isRAW(normalized) && isJPG(existing))) {
            byDirAndStem.set(key, normalized);
        }
    }
    return Array.from(byDirAndStem.values());
}

function listImageFiles(fs, targetPath, formatFilter = 'all', options = {}) {
    const normalizedFilter = normalizeFormatFilter(formatFilter);
    const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : 10;
    const files = [];

    function walk(currentDir, relPrefix, depth) {
        let entries;
        try {
            entries = fs.readdirSync(currentDir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const item = typeof entry === 'string' ? entry : entry.name;
            if (!item || item.startsWith('.')) continue;
            const fullPath = path.join(currentDir, item);
            const relPath = relPrefix ? `${relPrefix}/${item}` : item;

            if (typeof entry === 'string') {
                let stat;
                try {
                    stat = fs.lstatSync(fullPath);
                } catch { continue; }
                if (stat.isSymbolicLink()) continue;
                if (stat.isDirectory()) {
                    if (depth < maxDepth && !IGNORED_DIRECTORIES.has(item)) {
                        walk(fullPath, relPath, depth + 1);
                    }
                    continue;
                }
                if (stat.isFile() && isImage(item, normalizedFilter)) {
                    files.push(relPath);
                }
                continue;
            }

            if (entry.isSymbolicLink()) {
                // Allow symlinked image files for compatibility, skip symlinked directories to prevent cycles.
                if (!isImage(item, normalizedFilter)) continue;
                try {
                    if (fs.statSync(fullPath).isFile()) files.push(relPath);
                } catch { /* ignore broken symlink */ }
                continue;
            }

            if (entry.isDirectory()) {
                if (depth < maxDepth && !IGNORED_DIRECTORIES.has(item)) {
                    walk(fullPath, relPath, depth + 1);
                }
                continue;
            }

            if (entry.isFile() && isImage(item, normalizedFilter)) {
                files.push(relPath);
            }
        }
    }

    walk(targetPath, '', 0);

    if (normalizedFilter.includes('all')) {
        return deduplicateFiles(files);
    }

    return files;
}

module.exports = {
    RAW_EXTENSIONS,
    JPG_EXTENSIONS,
    PNG_EXTENSIONS,
    ALL_IMAGE_EXTENSIONS,
    normalizeFormatFilter,
    isJPG,
    isPNG,
    isRAW,
    isImage,
    deduplicateFiles,
    listImageFiles,
};
