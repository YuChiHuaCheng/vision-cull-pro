export const VERDICTS = {
    KEEP: 'keep',
    REJECT: 'reject',
    FAILED: 'failed',
    UNKNOWN: 'unknown',
};

export function normalizeScanResult(raw) {
    if (!raw || !raw.fileName) return null;
    return {
        ...raw,
        keep: typeof raw.keep === 'boolean' ? raw.keep : undefined,
        reason: raw.reason || '',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        faces: Array.isArray(raw.faces) ? raw.faces : [],
        previewPath: raw.previewPath || null,
        originalPath: raw.originalPath || null,
        fileSize: raw.fileSize || null,
        score: typeof raw.score === 'number' ? raw.score : null,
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
    if (!result) return VERDICTS.UNKNOWN;
    if (typeof result.keep !== 'boolean') return VERDICTS.FAILED;
    return result.keep ? VERDICTS.KEEP : VERDICTS.REJECT;
}

export function buildStats(files, resultsByFile, overrides = {}) {
    return files.reduce((stats, fileName) => {
        const verdict = resolveVerdict(fileName, resultsByFile, overrides);
        if (verdict === VERDICTS.KEEP) stats.keep += 1;
        else if (verdict === VERDICTS.REJECT) stats.reject += 1;
        else stats.failed += 1;
        if (overrides[fileName]) stats.modified += 1;
        stats.total += 1;
        return stats;
    }, { keep: 0, reject: 0, failed: 0, modified: 0, total: 0 });
}

export function buildXmpResults(files, resultsByFile, overrides = {}) {
    return files.map((fileName) => {
        const result = resultsByFile.get(fileName) || { fileName };
        return {
            ...result,
            fileName,
            keep: resolveVerdict(fileName, resultsByFile, overrides) === VERDICTS.KEEP,
            tags: Array.isArray(result.tags) ? result.tags : [],
            faces: Array.isArray(result.faces) ? result.faces : [],
        };
    });
}
