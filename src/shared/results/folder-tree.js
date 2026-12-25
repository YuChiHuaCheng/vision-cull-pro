import { resolveVerdict, VERDICTS } from './photo-results.js';

export function normalizePhotoRelPath(fileName = '') {
    return String(fileName || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

export function getPhotoDir(fileName = '') {
    const normalized = normalizePhotoRelPath(fileName);
    const idx = normalized.lastIndexOf('/');
    return idx === -1 ? '' : normalized.slice(0, idx);
}

export function getPhotoBaseName(fileName = '') {
    const normalized = normalizePhotoRelPath(fileName);
    const idx = normalized.lastIndexOf('/');
    return idx === -1 ? normalized : normalized.slice(idx + 1);
}

export function getParentFolder(folderPath = '') {
    if (!folderPath) return '';
    const idx = folderPath.lastIndexOf('/');
    return idx === -1 ? '' : folderPath.slice(0, idx);
}

export function getFolderBreadcrumbs(folderPath = '') {
    if (!folderPath) return [];
    const parts = folderPath.split('/').filter(Boolean);
    const crumbs = [];
    let acc = '';
    for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        crumbs.push({ name: part, path: acc });
    }
    return crumbs;
}

/**
 * Build a hierarchical folder index from relative POSIX photo paths.
 * Supports arbitrary nested subfolders (`01_仪式/合影/IMG_0001.JPG`).
 */
export function buildFolderIndex(photos = [], resultsByFile = null, overrides = {}) {
    const nodes = new Map();

    const ensureNode = (folderPath) => {
        if (nodes.has(folderPath)) return nodes.get(folderPath);
        const isRoot = folderPath === '';
        const parts = isRoot ? [] : folderPath.split('/');
        const node = {
            path: folderPath,
            name: isRoot ? '根目录' : parts[parts.length - 1],
            parentPath: isRoot ? null : parts.slice(0, -1).join('/'),
            depth: parts.length,
            directPhotos: [],
            allPhotos: [],
            directCount: 0,
            totalCount: 0,
            keepCount: 0,
            reviewCount: 0,
            rejectCount: 0,
            coverFile: null,
            childPaths: new Set(),
            children: [],
        };
        nodes.set(folderPath, node);
        if (!isRoot) {
            const parent = ensureNode(node.parentPath);
            parent.childPaths.add(folderPath);
        }
        return node;
    };

    const root = ensureNode('');

    for (const rawFile of photos) {
        const file = normalizePhotoRelPath(rawFile);
        if (!file) continue;
        const dir = getPhotoDir(file);
        const leaf = ensureNode(dir);
        leaf.directPhotos.push(file);
        leaf.directCount += 1;

        const verdict = resultsByFile ? resolveVerdict(file, resultsByFile, overrides) : VERDICTS.UNKNOWN;

        // Propagate totals & cover thumbnail up to every ancestor including root
        let cursorPath = dir;
        while (cursorPath !== null) {
            const cur = ensureNode(cursorPath);
            cur.allPhotos.push(file);
            cur.totalCount += 1;
            if (!cur.coverFile) cur.coverFile = file;
            if (verdict === VERDICTS.KEEP) cur.keepCount += 1;
            else if (verdict === VERDICTS.REVIEW) cur.reviewCount += 1;
            else if (verdict === VERDICTS.REJECT) cur.rejectCount += 1;
            cursorPath = cur.parentPath;
        }
    }

    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    for (const node of nodes.values()) {
        node.children = Array.from(node.childPaths)
            .map((p) => nodes.get(p))
            .filter(Boolean)
            .sort((a, b) => collator.compare(a.name, b.name));
    }

    return {
        root,
        byPath: nodes,
        hasSubfolders: root.children.length > 0,
        subfolderCount: Math.max(0, nodes.size - 1),
    };
}
