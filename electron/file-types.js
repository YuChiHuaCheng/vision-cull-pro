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

function deduplicateFiles(files) {
    const byBaseName = new Map();
    for (const file of files) {
        const baseName = path.parse(file).name;
        const existing = byBaseName.get(baseName);
        if (!existing || (isRAW(file) && isJPG(existing))) {
            byBaseName.set(baseName, file);
        }
    }
    return Array.from(byBaseName.values());
}

function listImageFiles(fs, targetPath, formatFilter = 'all') {
    const normalizedFilter = normalizeFormatFilter(formatFilter);
    const allItems = fs.readdirSync(targetPath, { withFileTypes: true });
    let files = [];
    for (const entry of allItems) {
        const item = typeof entry === 'string' ? entry : entry.name;
        if (!isImage(item, normalizedFilter)) continue;
        if (typeof entry === 'string' || entry.isSymbolicLink()) {
            try {
                if (!fs.statSync(path.join(targetPath, item)).isFile()) continue;
            } catch { continue; }
        } else if (!entry.isFile()) continue;
        files.push(item);
    }

    if (normalizedFilter.includes('all')) {
        files = deduplicateFiles(files);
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
