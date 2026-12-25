/**
 * Same-directory RAW + JPG unified card pairing (v1.6 #3).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 * Rules:
 *   - Pairs only files inside the SAME directory sharing the same normalized stem
 *     where at least one RAW and at least one JPG/JPEG exist.
 *   - Counts each pair as ONE card across grid, single view, filmstrip, decision totals,
 *     and burst grouping while preserving format preference and manual conflict resolution.
 */

const RAW_EXTS = new Set(['cr2', 'cr3', 'nef', 'nrw', 'arw', 'raf', 'dng', 'orf', 'rw2']);
const JPG_EXTS = new Set(['jpg', 'jpeg']);

export function getFileFormatKind(fileName = '') {
    const ext = String(fileName).split('.').pop()?.toLowerCase() || '';
    if (RAW_EXTS.has(ext)) return 'raw';
    if (JPG_EXTS.has(ext)) return 'jpg';
    if (ext === 'png') return 'png';
    return 'other';
}

export function getPairKey(fileName = '') {
    const normalized = String(fileName).replace(/\\/g, '/').normalize('NFC');
    const lastSlash = normalized.lastIndexOf('/');
    const dir = lastSlash >= 0 ? normalized.slice(0, lastSlash) : '';
    const base = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    return `${dir.toLowerCase()}/${stem.toLowerCase()}`;
}

function getDisplayStem(fileName = '') {
    const normalized = String(fileName).replace(/\\/g, '/');
    const base = normalized.split('/').pop() || normalized;
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(0, dot) : base;
}

function getDirPart(fileName = '') {
    const normalized = String(fileName).replace(/\\/g, '/');
    const lastSlash = normalized.lastIndexOf('/');
    return lastSlash >= 0 ? normalized.slice(0, lastSlash) : '';
}

function resolveVerdictLocal(fileName, resultsByFile, overrides) {
    const ov = overrides?.[fileName];
    if (typeof ov === 'string') return ov;
    if (ov && typeof ov === 'object' && ov.verdict) return ov.verdict;
    const res = resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile?.[fileName];
    if (!res) return 'unknown';
    if (['keep', 'review', 'reject', 'failed'].includes(res.verdict)) return res.verdict;
    if (res.needsReview || res.needs_review) return 'review';
    if (typeof res.keep === 'boolean') return res.keep ? 'keep' : 'reject';
    return 'unknown';
}

function isLockedLocal(override) {
    if (override == null) return false;
    if (typeof override === 'string') return true;
    if (typeof override === 'object' && override.verdict) {
        return typeof override.locked === 'boolean' ? override.locked : override.source !== 'batch_keep_best';
    }
    return false;
}

/**
 * Build a same-directory RAW + JPG pair index from the project's file list.
 * `preferredFormat` controls which side acts as the default card representative ('jpg' | 'raw').
 */
export function buildRawJpgPairIndex(files = [], preferredFormat = 'jpg') {
    const buckets = new Map();
    for (const fileName of files) {
        if (typeof fileName !== 'string' || !fileName) continue;
        const kind = getFileFormatKind(fileName);
        if (kind !== 'raw' && kind !== 'jpg') continue;
        const key = getPairKey(fileName);
        let entry = buckets.get(key);
        if (!entry) {
            entry = { key, dir: getDirPart(fileName), stem: getDisplayStem(fileName), rawFiles: [], jpgFiles: [] };
            buckets.set(key, entry);
        }
        if (kind === 'raw') entry.rawFiles.push(fileName);
        else entry.jpgFiles.push(fileName);
    }

    const pairs = [];
    const pairByFile = new Map();
    for (const entry of buckets.values()) {
        if (!entry.rawFiles.length || !entry.jpgFiles.length) continue;
        const preferRaw = preferredFormat === 'raw';
        const orderedFiles = preferRaw
            ? [...entry.rawFiles, ...entry.jpgFiles]
            : [...entry.jpgFiles, ...entry.rawFiles];
        const pairInfo = {
            id: `pair:${entry.key}`,
            key: entry.key,
            dir: entry.dir,
            stem: entry.stem,
            rawFiles: entry.rawFiles,
            jpgFiles: entry.jpgFiles,
            files: orderedFiles,
            representative: orderedFiles[0],
            badgeLabel: 'RAW+JPG',
        };
        pairs.push(pairInfo);
        for (const f of orderedFiles) {
            pairByFile.set(f, pairInfo);
        }
    }

    return {
        pairs,
        pairByFile,
        pairedCount: pairs.length,
        pairedFileCount: pairByFile.size,
    };
}

/**
 * Collapse a file list so each RAW+JPG pair appears once (1 card per pair).
 * Respects `allowedTypes` (e.g. ['raw', 'jpg', 'png']): if only RAW is enabled,
 * picks the RAW member as the representative; if both are enabled, picks the pair representative
 * (or per-pair preferred override when provided).
 */
export function collapseRawJpgPairs(files = [], pairIndex, {
    enabled = true,
    allowedTypes = ['raw', 'jpg', 'png'],
    formatOverrides = null,
} = {}) {
    if (!enabled || !pairIndex?.pairedCount) return files;
    const allowed = new Set((allowedTypes || ['raw', 'jpg', 'png']).map((t) => String(t).toLowerCase()));
    const seenPairs = new Set();
    const out = [];

    for (const fileName of files) {
        const pair = pairIndex.pairByFile.get(fileName);
        if (!pair) {
            if (allowed.has(getFileFormatKind(fileName))) out.push(fileName);
            continue;
        }
        if (seenPairs.has(pair.id)) continue;
        seenPairs.add(pair.id);

        const availableMembers = pair.files.filter((member) => files.includes(member));
        const matchingFormat = availableMembers.filter((member) => allowed.has(getFileFormatKind(member)));
        if (!matchingFormat.length) continue;

        const manualPref = formatOverrides?.[pair.id];
        let chosen = null;
        if (manualPref && matchingFormat.includes(manualPref)) {
            chosen = manualPref;
        } else if (matchingFormat.includes(pair.representative)) {
            chosen = pair.representative;
        } else {
            chosen = matchingFormat[0];
        }
        out.push(chosen);
    }
    return out;
}

/**
 * Return all files that should receive synchronized edits (verdict / rating / flag / pickRole)
 * when acting on `fileName`.
 */
export function expandPairedFiles(fileName, pairIndex, enabled = true) {
    if (!fileName) return [];
    if (!enabled || !pairIndex?.pairByFile) return [fileName];
    const pair = pairIndex.pairByFile.get(fileName);
    return pair ? [...pair.files] : [fileName];
}

const VERDICT_ZH = {
    keep: '保留',
    review: '待定',
    reject: '淘汰',
    failed: '失败',
    unknown: '待检',
};

/**
 * Detect whether members of a RAW+JPG pair currently hold conflicting verdicts.
 */
export function inspectPairConflict(pairInfo, resultsByFile, overrides = {}) {
    if (!pairInfo || !Array.isArray(pairInfo.files) || pairInfo.files.length < 2) {
        return { hasConflict: false, members: [], summary: '' };
    }
    const members = pairInfo.files.map((fileName) => {
        const kind = getFileFormatKind(fileName);
        const verdict = resolveVerdictLocal(fileName, resultsByFile, overrides);
        return {
            fileName,
            format: kind === 'raw' ? 'RAW' : 'JPG',
            ext: fileName.split('.').pop()?.toUpperCase() || '',
            verdict,
            locked: isLockedLocal(overrides?.[fileName]),
        };
    });

    const judgedVerdicts = new Set(
        members
            .map((m) => m.verdict)
            .filter((v) => v === 'keep' || v === 'review' || v === 'reject')
    );

    if (judgedVerdicts.size <= 1) {
        return { hasConflict: false, members, summary: '' };
    }

    const summary = members
        .map((m) => `${m.format} ${VERDICT_ZH[m.verdict] || m.verdict}`)
        .join(' · ');

    return {
        hasConflict: true,
        members,
        summary,
    };
}
