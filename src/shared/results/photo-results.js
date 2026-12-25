export const VERDICTS = {
    KEEP: 'keep',
    REVIEW: 'review',
    REJECT: 'reject',
    FAILED: 'failed',
    UNKNOWN: 'unknown',
};

export const PICK_ROLES = Object.freeze({
    PRIMARY: 'primary',
    BACKUP: 'backup',
});

export function normalizePickRole(meta) {
    const role = typeof meta === 'string' ? meta : meta?.pickRole;
    return role === PICK_ROLES.PRIMARY || role === PICK_ROLES.BACKUP ? role : null;
}

export function matchesPickFilter(meta, pickFilter = 'all') {
    if (!pickFilter || pickFilter === 'all') return true;
    const role = normalizePickRole(meta);
    if (pickFilter === 'primary') return role === PICK_ROLES.PRIMARY;
    if (pickFilter === 'backup') return role === PICK_ROLES.BACKUP;
    if (pickFilter === 'picked') return role === PICK_ROLES.PRIMARY || role === PICK_ROLES.BACKUP;
    return true;
}

const scanVerdicts = new Set([VERDICTS.KEEP, VERDICTS.REVIEW, VERDICTS.REJECT, VERDICTS.FAILED]);

function scanVerdict(result) {
    if (scanVerdicts.has(result.verdict)) return result.verdict;
    if (result.needsReview === true || result.needs_review === true) return VERDICTS.REVIEW;
    if (typeof result.keep !== 'boolean') return VERDICTS.FAILED;
    return result.keep ? VERDICTS.KEEP : VERDICTS.REJECT;
}

function normalizeFaceCoverage(raw) {
    const fc = raw?.faceCoverage ?? raw?.face_coverage;
    if (!fc || typeof fc !== 'object') return null;
    const inspectedCount = Number.isFinite(Number(fc.inspectedCount ?? fc.inspected_count))
        ? Math.max(0, Math.round(Number(fc.inspectedCount ?? fc.inspected_count)))
        : 0;
    const uninspectedCount = Number.isFinite(Number(fc.uninspectedCount ?? fc.uninspected_count))
        ? Math.max(0, Math.round(Number(fc.uninspectedCount ?? fc.uninspected_count)))
        : 0;
    const detectedTotalRaw = fc.detectedTotal ?? fc.detected_total;
    const detectedTotal = Number.isFinite(Number(detectedTotalRaw))
        ? Math.max(inspectedCount + uninspectedCount, Math.round(Number(detectedTotalRaw)))
        : inspectedCount + uninspectedCount;
    const toInt = (a, b, fallback = 0) => {
        const val = Number(a ?? b);
        return Number.isFinite(val) ? Math.max(0, Math.round(val)) : fallback;
    };
    return {
        detectedTotal,
        inspectedCount,
        uninspectedCount,
        uncertainEyeCount: toInt(fc.uncertainEyeCount, fc.uncertain_eye_count, 0),
        closedEyeCount: toInt(fc.closedEyeCount, fc.closed_eye_count, 0),
        softFaceCount: toInt(fc.softFaceCount, fc.soft_face_count, 0),
        smallRegionCount: toInt(fc.smallRegionCount, fc.small_region_count, 0),
        truncated: Boolean(fc.truncated || uninspectedCount > 0),
        maxFacesBudget: toInt(fc.maxFacesBudget, fc.max_faces_budget, 10),
        limitations: Array.isArray(fc.limitations)
            ? [...new Set(fc.limitations.filter((item) => typeof item === 'string' && item))]
            : [],
    };
}

function normalizeUninspectedFace(face, fallbackIndex) {
    if (!face || typeof face !== 'object') return null;
    const bounds = face.bounds && typeof face.bounds === 'object'
        ? {
            x: Number(face.bounds.x),
            y: Number(face.bounds.y),
            width: Number(face.bounds.width),
            height: Number(face.bounds.height),
        }
        : null;
    const validBounds = bounds
        && Number.isFinite(bounds.x) && Number.isFinite(bounds.y)
        && Number.isFinite(bounds.width) && Number.isFinite(bounds.height)
        && bounds.width > 0 && bounds.height > 0
        ? bounds
        : null;
    const bboxNorm = face.bbox_norm && typeof face.bbox_norm === 'object'
        && Number.isFinite(Number(face.bbox_norm.w)) && Number(face.bbox_norm.w) > 0
        && Number.isFinite(Number(face.bbox_norm.h)) && Number(face.bbox_norm.h) > 0
        ? {
            x: Number(face.bbox_norm.x),
            y: Number(face.bbox_norm.y),
            w: Number(face.bbox_norm.w),
            h: Number(face.bbox_norm.h),
        }
        : null;
    const idxNum = Number(face.index);
    return {
        ...face,
        index: Number.isInteger(idxNum) && idxNum > 0 ? idxNum : fallbackIndex,
        bounds: validBounds,
        bbox_norm: bboxNorm,
        confidence: Number.isFinite(Number(face.confidence)) ? Number(face.confidence) : null,
        status: 'uninspected',
    };
}

export function normalizeScanResult(raw) {
    if (!raw || !raw.fileName) return null;
    const verdict = scanVerdict(raw);
    const faces = Array.isArray(raw.faces) ? raw.faces : [];
    const rawUninspected = Array.isArray(raw.uninspectedFaces)
        ? raw.uninspectedFaces
        : (Array.isArray(raw.uninspected_faces) ? raw.uninspected_faces : []);
    const uninspectedFaces = rawUninspected
        .map((item, idx) => normalizeUninspectedFace(item, faces.length + idx + 1))
        .filter(Boolean);
    return {
        ...raw,
        ...('needs_review' in raw && { needs_review: verdict === VERDICTS.REVIEW }),
        verdict,
        needsReview: verdict === VERDICTS.REVIEW,
        keep: verdict === VERDICTS.KEEP,
        reason: raw.reason || '',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        imageSize: raw.imageSize || raw.image_size || null,
        faces,
        faceCoverage: normalizeFaceCoverage(raw),
        uninspectedFaces,
        previewPath: raw.previewPath || null,
        originalPath: raw.originalPath || null,
        fileSize: raw.fileSize || null,
        score: typeof raw.score === 'number' ? raw.score : null,
        scoreVersion: typeof raw.scoreVersion === 'number' ? raw.scoreVersion : null,
        scoreBreakdown: raw.scoreBreakdown && typeof raw.scoreBreakdown === 'object' ? raw.scoreBreakdown : null,
        dhash: raw.dhash || null,
        sharpnessScore: typeof raw.sharpnessScore === 'number' ? raw.sharpnessScore
            : typeof raw.sharpness_score === 'number' ? raw.sharpness_score : null,
        capturedAtMs: typeof raw.capturedAtMs === 'number' ? raw.capturedAtMs
            : typeof raw.captured_at_ms === 'number' ? raw.captured_at_ms : null,
        camera: typeof raw.camera === 'string' && raw.camera.trim() ? raw.camera.trim() : null,
        cameraSerial: typeof raw.cameraSerial === 'string' && raw.cameraSerial.trim() ? raw.cameraSerial.trim() : null,
        lens: typeof raw.lens === 'string' && raw.lens.trim() ? raw.lens.trim() : null,
        sceneSignature: Array.isArray(raw.sceneSignature) ? raw.sceneSignature
            : (Array.isArray(raw.scene_signature) ? raw.scene_signature : null),
        scoreReason: raw.scoreReason || raw.reason || '',
        engineResults: Array.isArray(raw.engineResults) ? raw.engineResults : [],
        histogram: raw.histogram || null,
        focus: raw.focus || null,
    };
}

export const DECISION_SOURCES = Object.freeze({
    MACHINE: 'machine',
    BATCH_KEEP_BEST: 'batch_keep_best',
    SMART_ADJUST: 'smart_adjust',
    MANUAL: 'manual',
    GROUP_REVIEW: 'group_review',
    UNKNOWN: 'unknown',
});

export function parseOverrideEntry(override) {
    if (override == null) return null;
    if (typeof override === 'string') {
        return {
            verdict: override,
            source: DECISION_SOURCES.MANUAL,
            locked: true,
            updatedAt: null,
        };
    }
    if (typeof override === 'object' && override.verdict) {
        const source = override.source === DECISION_SOURCES.BATCH_KEEP_BEST
            || override.source === DECISION_SOURCES.SMART_ADJUST
            || override.source === DECISION_SOURCES.GROUP_REVIEW
            || override.source === DECISION_SOURCES.MANUAL
            ? override.source
            : DECISION_SOURCES.MANUAL;
        const locked = typeof override.locked === 'boolean'
            ? override.locked
            : (source !== DECISION_SOURCES.BATCH_KEEP_BEST && source !== DECISION_SOURCES.SMART_ADJUST);
        return {
            verdict: override.verdict,
            source,
            locked,
            updatedAt: override.updatedAt || null,
        };
    }
    return null;
}

export function isOverrideLocked(override) {
    return Boolean(parseOverrideEntry(override)?.locked);
}

export function createOverrideEntry(verdict, source = DECISION_SOURCES.MANUAL, options = {}) {
    if (!verdict) return undefined;
    const resolvedSource = source || DECISION_SOURCES.MANUAL;
    const locked = typeof options.locked === 'boolean'
        ? options.locked
        : (resolvedSource !== DECISION_SOURCES.BATCH_KEEP_BEST && resolvedSource !== DECISION_SOURCES.SMART_ADJUST);
    return {
        verdict,
        source: resolvedSource,
        locked,
        updatedAt: options.updatedAt || new Date().toISOString(),
    };
}

export function getDecisionSource(fileName, resultsByFile, overrides = {}) {
    const parsed = parseOverrideEntry(overrides?.[fileName]);
    if (parsed) return parsed.source;
    const result = resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile?.[fileName];
    return result ? DECISION_SOURCES.MACHINE : DECISION_SOURCES.UNKNOWN;
}

export function getFaceNormBox(face, imageSize) {
    if (!face) return null;
    if (face.bbox_norm && face.bbox_norm.w > 0 && face.bbox_norm.h > 0) {
        return face.bbox_norm;
    }
    const b = face.bounds;
    const iw = imageSize?.width;
    const ih = imageSize?.height;
    if (b && iw > 0 && ih > 0 && b.width > 0 && b.height > 0) {
        return {
            x: Math.max(0, Math.min(1, b.x / iw)),
            y: Math.max(0, Math.min(1, b.y / ih)),
            w: Math.max(0.005, Math.min(1, b.width / iw)),
            h: Math.max(0.005, Math.min(1, b.height / ih)),
        };
    }
    return null;
}

export function getFaceInspectionSummary(result) {
    const faces = Array.isArray(result?.faces) ? result.faces : [];
    const uninspectedFaces = Array.isArray(result?.uninspectedFaces) ? result.uninspectedFaces : [];
    const fc = result?.faceCoverage ?? null;
    const hasCoverage = fc != null;

    const inspectedCount = hasCoverage ? fc.inspectedCount : faces.length;
    const uninspectedCount = hasCoverage ? fc.uninspectedCount : uninspectedFaces.length;
    const detectedTotal = hasCoverage ? fc.detectedTotal : (inspectedCount + uninspectedCount);

    const closedEyeCount = hasCoverage
        ? fc.closedEyeCount
        : faces.filter((f) => f.eye_state === 'closed' || f.is_blink).length;
    const softFaceCount = hasCoverage
        ? fc.softFaceCount
        : faces.filter((f) => f.is_blur).length;
    const uncertainEyeCount = hasCoverage
        ? fc.uncertainEyeCount
        : faces.filter((f) => !(f.eye_state === 'closed' || f.is_blink) && f.eye_state === 'uncertain').length;

    const inspectedAttentionCount = faces.filter((f) =>
        f.eye_state === 'closed' || f.is_blink || f.is_blur || f.eye_state === 'uncertain'
    ).length;
    const attentionCount = inspectedAttentionCount + uninspectedCount;
    const unknownCoverage = !hasCoverage && faces.length > 0;
    const limitations = Array.isArray(fc?.limitations) ? fc.limitations : [];
    const hasRisk = uninspectedCount > 0 || uncertainEyeCount > 0 || unknownCoverage;

    return {
        hasCoverage,
        unknownCoverage,
        detectedTotal,
        inspectedCount,
        uninspectedCount,
        uncertainEyeCount,
        closedEyeCount,
        softFaceCount,
        smallRegionCount: hasCoverage ? fc.smallRegionCount : 0,
        attentionCount,
        limitations,
        hasRisk,
        faces,
        uninspectedFaces,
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
        const pickRole = normalizePickRole(photoMeta[fileName]);
        const baseTags = Array.isArray(result.tags) ? result.tags : [];
        const pickTag = pickRole === PICK_ROLES.PRIMARY
            ? '快选片_主选'
            : pickRole === PICK_ROLES.BACKUP
                ? '快选片_备选'
                : null;
        const tags = pickTag && !baseTags.includes(pickTag) ? [...baseTags, pickTag] : baseTags;
        return {
            ...result,
            ...(Number.isInteger(rating) && rating >= 0 && rating <= 5 && { rating }),
            ...(pickRole && { pickRole }),
            ...('needs_review' in result && { needs_review: verdict === VERDICTS.REVIEW }),
            fileName,
            verdict,
            needsReview: verdict === VERDICTS.REVIEW,
            keep: verdict === VERDICTS.KEEP,
            tags,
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

function effectiveCapturedAtMs(fileName, results, cameraOffsets, cameraByFile) {
    const res = results?.get?.(fileName);
    const raw = res?.capturedAtMs;
    if (!Number.isFinite(raw)) return Infinity;
    if (!cameraOffsets) return raw;
    const camKey = cameraByFile?.get?.(fileName) || (res?.camera ? String(res.camera).trim() : null);
    const offsetSec = (camKey && Number.isFinite(Number(cameraOffsets[camKey]))) ? Number(cameraOffsets[camKey]) : 0;
    return raw + offsetSec * 1000;
}

const byName = new Intl.Collator('zh-CN', { numeric: true });
export function orderPhotos(files, results, mode, photoMeta = null, cameraOffsets = null, cameraByFile = null) {
    if (mode === 'name') return files.slice().sort(byName.compare);
    if (mode === 'time') {
        return files.slice().sort((a, b) =>
            effectiveCapturedAtMs(a, results, cameraOffsets, cameraByFile)
            - effectiveCapturedAtMs(b, results, cameraOffsets, cameraByFile));
    }
    if (mode === 'score_desc') {
        return files.slice().sort((a, b) =>
            (results.get(b)?.score ?? -1) - (results.get(a)?.score ?? -1));
    }
    if (mode === 'sharpness_desc') {
        return files.slice().sort((a, b) =>
            (results.get(b)?.sharpnessScore ?? -1) - (results.get(a)?.sharpnessScore ?? -1));
    }
    if (mode === 'rating_desc') {
        return files.slice().sort((a, b) =>
            ((photoMeta?.[b]?.rating || 0) - (photoMeta?.[a]?.rating || 0))
            || ((results.get(b)?.score ?? -1) - (results.get(a)?.score ?? -1)));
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
