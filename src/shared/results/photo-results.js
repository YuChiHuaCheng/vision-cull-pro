export const VERDICTS = {
    KEEP: 'keep',
    REVIEW: 'review',
    REJECT: 'reject',
    FAILED: 'failed',
    UNKNOWN: 'unknown',
};

const scanVerdicts = new Set([VERDICTS.KEEP, VERDICTS.REVIEW, VERDICTS.REJECT, VERDICTS.FAILED]);

function scanVerdict(result) {
    if (scanVerdicts.has(result.verdict)) return result.verdict;
    if (result.needsReview === true || result.needs_review === true) return VERDICTS.REVIEW;
    if (typeof result.keep !== 'boolean') return VERDICTS.FAILED;
    return result.keep ? VERDICTS.KEEP : VERDICTS.REJECT;
}

export function normalizeScanResult(raw) {
    if (!raw || !raw.fileName) return null;
    const verdict = scanVerdict(raw);
    return {
        ...raw,
        ...('needs_review' in raw && { needs_review: verdict === VERDICTS.REVIEW }),
        verdict,
        needsReview: verdict === VERDICTS.REVIEW,
        keep: verdict === VERDICTS.KEEP,
        reason: raw.reason || '',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        imageSize: raw.imageSize || raw.image_size || null,
        faces: Array.isArray(raw.faces) ? raw.faces : [],
        previewPath: raw.previewPath || null,
        originalPath: raw.originalPath || null,
        fileSize: raw.fileSize || null,
        score: typeof raw.score === 'number' ? raw.score : null,
        dhash: raw.dhash || null,
        sharpnessScore: typeof raw.sharpnessScore === 'number' ? raw.sharpnessScore
            : typeof raw.sharpness_score === 'number' ? raw.sharpness_score : null,
        capturedAtMs: typeof raw.capturedAtMs === 'number' ? raw.capturedAtMs
            : typeof raw.captured_at_ms === 'number' ? raw.captured_at_ms : null,
        scoreReason: raw.scoreReason || raw.reason || '',
        engineResults: Array.isArray(raw.engineResults) ? raw.engineResults : [],
    };
}

export function mergeScanResult(results, nextRaw) {
    const next = normalizeScanResult(nextRaw);
    if (!next) return results;

    const existingIndex = results.findIndex((item) => item.fileName === next.fileName);
    if (existingIndex === -1) return [...results, next];

    const merged = results.slice();
    merged[existingIndex] = next;
    return merged;
}

export function mergeScanResultsBatch(results, nextRaws) {
    const updates = new Map();
    for (const raw of nextRaws) {
        const next = normalizeScanResult(raw);
        if (next) updates.set(next.fileName, next);
    }
    if (!updates.size) return results;
    const merged = results.map((item) => {
        const replacement = updates.get(item.fileName);
        if (!replacement) return item;
        updates.delete(item.fileName);
        return replacement;
    });
    for (const next of updates.values()) merged.push(next);
    return merged;
}

export function addProcessedFile(files, fileName) {
    if (!fileName || files.includes(fileName)) return files;
    return [...files, fileName];
}

export function resultMapFromScanResults(scanResults) {
    return new Map(scanResults.map((result) => [result.fileName, result]));
}

export function resolveVerdict(fileName, resultsByFile, overrides = {}) {
    const override = overrides[fileName];
    if (typeof override === 'string') return override;
    if (override?.verdict) return override.verdict;
    const result = resultsByFile.get(fileName);
    return result ? scanVerdict(result) : VERDICTS.UNKNOWN;
}

// Call after resolving the review verdict. Mixed signals, manual decisions and
// incomplete analyses stay in the priority queue, even if exposure is also flagged.
export function reviewBucket(result, override) {
    if (override || result?.verdict !== VERDICTS.REVIEW || !result.exposure?.needs_review) return 'priority';
    const status = result.exposure.status;
    if (status !== 'underexposed' && status !== 'overexposed') return 'priority';
    const checks = result.engineResults || [];
    return ['runtime', 'blink', 'focus'].every(id =>
        checks.some(check => check.id === id && check.verdict === 'pass')
    ) ? status : 'priority';
}

export function keepBucket(result) {
    const status = result?.exposure?.status;
    return status === 'underexposed' || status === 'overexposed' ? status : 'unflagged';
}

export function buildStats(files, resultsByFile, overrides = {}) {
    return files.reduce((stats, fileName) => {
        const verdict = resolveVerdict(fileName, resultsByFile, overrides);
        if (verdict === VERDICTS.KEEP) stats.keep += 1;
        else if (verdict === VERDICTS.REVIEW) stats.review += 1;
        else if (verdict === VERDICTS.REJECT) stats.reject += 1;
        // Preserve the legacy aggregate for files without a result.
        else stats.failed += 1;
        if (overrides[fileName]) stats.modified += 1;
        stats.total += 1;
        return stats;
    }, { keep: 0, review: 0, reject: 0, failed: 0, modified: 0, total: 0 });
}

export function buildXmpResults(files, resultsByFile, overrides = {}, photoMeta = {}) {
    return files.map((fileName) => {
        const result = resultsByFile.get(fileName) || { fileName };
        const verdict = resolveVerdict(fileName, resultsByFile, overrides);
        const rating = photoMeta[fileName]?.rating;
        return {
            ...result,
            ...(Number.isInteger(rating) && rating >= 0 && rating <= 5 && { rating }),
            ...('needs_review' in result && { needs_review: verdict === VERDICTS.REVIEW }),
            fileName,
            verdict,
            needsReview: verdict === VERDICTS.REVIEW,
            keep: verdict === VERDICTS.KEEP,
            tags: Array.isArray(result.tags) ? result.tags : [],
            faces: Array.isArray(result.faces) ? result.faces : [],
        };
    });
}


// Count machine decisions once. An edit only revisits the manually classified subset.
export function indexDecisions(files, resultsByFile) {
    const counts = { keep: 0, review: 0, reject: 0, failed: 0, unknown: 0, total: files.length };
    const positions = new Map();
    files.forEach((file, index) => {
        positions.set(file, index);
        counts[resolveVerdict(file, resultsByFile)]++;
    });
    return { counts, positions, resultsByFile };
}

export function countDecisions({ counts, positions, resultsByFile }, overrides) {
    const next = { ...counts };
    for (const file of Object.keys(overrides)) {
        if (!positions.has(file)) continue;
        next[resolveVerdict(file, resultsByFile)]--;
        next[resolveVerdict(file, resultsByFile, overrides)]++;
    }
    return next;
}

const byName = new Intl.Collator('zh-CN', { numeric: true });
export function orderPhotos(files, results, mode) {
    if (mode === 'name') return files.slice().sort(byName.compare);
    if (mode === 'time') {
        return files.slice().sort((a, b) =>
            (results.get(a)?.capturedAtMs ?? Infinity) - (results.get(b)?.capturedAtMs ?? Infinity));
    }
    return files;
}

export function stackPhotos(files, positions, groupByFile) {
    const names = [];
    const representatives = new Map();
    for (const name of files) {
        const group = groupByFile.get(name);
        if (!group) names.push(name);
        else if (!representatives.has(group)) {
            const representative = positions.has(group.bestFileName) ? group.bestFileName : name;
            representatives.set(group, representative);
            names.push(representative);
        }
    }
    return { names, representatives };
}
