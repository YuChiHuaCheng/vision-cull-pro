/**
 * Chronological & visual scene / chapter segmentation (v1.7 #2).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 * Segments a project into event chapters using:
 *   1. Multi-camera adjusted timestamps (time gap >= gapThresholdMs)
 *   2. Visual environment transitions (sceneSignature cosine distance or histogram L1 distance
 *      paired with a moderate time pause >= visualShiftGapMs)
 *   3. Subfolder boundaries when EXIF timestamps are unavailable
 */

export const DEFAULT_SCENE_OPTIONS = Object.freeze({
    gapThresholdMs: 8 * 60 * 1000,         // 8 minutes separates event chapters
    visualShiftGapMs: 60 * 1000,           // 1 minute + visual environment jump separates scenes
    visualSignatureCosineThreshold: 0.56,  // cosine similarity below 0.56 indicates scene shift
    histogramL1Threshold: 0.52,            // fallback luma histogram shift
});

function readResult(resultsByFile, fileName) {
    if (!resultsByFile || !fileName) return null;
    return resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
}

function resolveVerdictLocal(fileName, resultsByFile, overrides) {
    const ov = overrides?.[fileName];
    if (typeof ov === 'string') return ov;
    if (ov && typeof ov === 'object' && ov.verdict) return ov.verdict;
    const res = readResult(resultsByFile, fileName);
    if (!res) return 'unknown';
    if (['keep', 'review', 'reject', 'failed'].includes(res.verdict)) return res.verdict;
    if (res.needsReview || res.needs_review) return 'review';
    if (typeof res.keep === 'boolean') return res.keep ? 'keep' : 'reject';
    return 'unknown';
}

function dirOf(fileName = '') {
    const normalized = String(fileName).replace(/\\/g, '/');
    const idx = normalized.lastIndexOf('/');
    return idx >= 0 ? normalized.slice(0, idx) : '';
}

function getAdjustedTimeMs(fileName, res, cameraOffsets, cameraByFile) {
    const raw = res?.capturedAtMs;
    if (!Number.isFinite(raw) || raw < 0) return null;
    if (!cameraOffsets || typeof cameraOffsets !== 'object') return raw;
    const camKey = cameraByFile?.get(fileName) || (res?.camera ? String(res.camera).trim() : null);
    const offsetSec = (camKey && Number.isFinite(Number(cameraOffsets[camKey])))
        ? Number(cameraOffsets[camKey])
        : 0;
    return raw + offsetSec * 1000;
}

function cosineSim(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return null;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i += 1) {
        const av = Number(a[i]) || 0;
        const bv = Number(b[i]) || 0;
        dot += av * bv;
        na += av * av;
        nb += bv * bv;
    }
    if (na <= 1e-8 || nb <= 1e-8) return null;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function histogramL1Distance(hA, hB) {
    const a = hA?.luma;
    const b = hB?.luma;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return null;
    let sumA = 0;
    let sumB = 0;
    for (let i = 0; i < a.length; i += 1) {
        sumA += Math.max(0, Number(a[i]) || 0);
        sumB += Math.max(0, Number(b[i]) || 0);
    }
    if (sumA <= 0 || sumB <= 0) return null;
    let dist = 0;
    for (let i = 0; i < a.length; i += 1) {
        dist += Math.abs((Math.max(0, Number(a[i]) || 0) / sumA) - (Math.max(0, Number(b[i]) || 0) / sumB));
    }
    return dist / 2; // normalized 0..1
}

function formatHm(ms) {
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function inferSceneKind(members, resultsByFile, burstGroupByFile) {
    let portraitFrames = 0;
    let groupFrames = 0;
    let maxFaces = 0;
    const burstIds = new Set();

    for (const m of members) {
        const res = readResult(resultsByFile, m.fileName);
        const faceCount = Math.max(
            Array.isArray(res?.faces) ? res.faces.length : 0,
            Number(res?.faceCoverage?.detectedTotal || 0)
        );
        if (faceCount > 0) portraitFrames += 1;
        if (faceCount >= 3) groupFrames += 1;
        if (faceCount > maxFaces) maxFaces = faceCount;
        const burst = burstGroupByFile?.get?.(m.fileName);
        if (burst?.id) burstIds.add(burst.id);
    }

    const total = Math.max(1, members.length);
    const portraitRatio = portraitFrames / total;
    const groupRatio = groupFrames / total;

    if (maxFaces >= 5 || (maxFaces >= 4 && groupRatio >= 0.35)) {
        return { kind: 'large_group', label: '大合影环节', maxFaces, burstCount: burstIds.size };
    }
    if (groupRatio >= 0.45 && maxFaces >= 3) {
        return { kind: 'group', label: '多人合影', maxFaces, burstCount: burstIds.size };
    }
    if (portraitRatio < 0.2) {
        return { kind: 'ambient', label: '空镜与环境', maxFaces, burstCount: burstIds.size };
    }
    if (burstIds.size >= 2 && burstIds.size * 2 >= total * 0.5) {
        return { kind: 'action', label: '连拍动态', maxFaces, burstCount: burstIds.size };
    }
    if (portraitRatio >= 0.7 && maxFaces <= 2) {
        return { kind: 'portrait', label: '人像特写', maxFaces, burstCount: burstIds.size };
    }
    return { kind: 'event', label: '活动纪实', maxFaces, burstCount: burstIds.size };
}

export function normalizeSceneOverrides(raw) {
    if (!raw || typeof raw !== 'object') {
        return { names: {}, mergedWithPrev: [] };
    }
    return {
        names: raw.names && typeof raw.names === 'object' ? { ...raw.names } : {},
        mergedWithPrev: Array.isArray(raw.mergedWithPrev)
            ? [...new Set(raw.mergedWithPrev.filter((id) => typeof id === 'string' && id))]
            : [],
    };
}

export function buildSceneSegments(files = [], resultsByFile = null, options = {}) {
    const cfg = { ...DEFAULT_SCENE_OPTIONS, ...options };
    const overrides = options.overrides || {};
    const cameraOffsets = options.cameraOffsets || null;
    const cameraByFile = options.cameraByFile || null;
    const burstGroupByFile = options.burstGroupByFile || null;
    const sceneOverrides = normalizeSceneOverrides(options.sceneOverrides);

    if (!files.length) {
        return { segments: [], byId: new Map(), byPhoto: new Map() };
    }

    const frames = files.map((fileName, idx) => {
        const res = readResult(resultsByFile, fileName);
        return {
            fileName,
            idx,
            dir: dirOf(fileName),
            time: getAdjustedTimeMs(fileName, res, cameraOffsets, cameraByFile),
            sceneSignature: Array.isArray(res?.sceneSignature) ? res.sceneSignature : null,
            histogram: res?.histogram || null,
            camera: cameraByFile?.get(fileName) || (res?.camera ? String(res.camera).trim() : null),
            score: Number.isFinite(res?.score) ? res.score : -1,
        };
    });

    const hasAnyTime = frames.some((f) => f.time != null);
    if (hasAnyTime) {
        frames.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.idx - b.idx);
    }

    const rawChunks = [];
    let currentChunk = [frames[0]];

    for (let i = 1; i < frames.length; i += 1) {
        const prev = frames[i - 1];
        const curr = frames[i];
        let shouldSplit = false;

        if (prev.time != null && curr.time != null) {
            const gap = curr.time - prev.time;
            if (gap >= cfg.gapThresholdMs) {
                shouldSplit = true;
            } else if (gap >= cfg.visualShiftGapMs) {
                const sigSim = cosineSim(prev.sceneSignature, curr.sceneSignature);
                if (sigSim != null) {
                    if (sigSim < cfg.visualSignatureCosineThreshold) shouldSplit = true;
                } else {
                    const hDist = histogramL1Distance(prev.histogram, curr.histogram);
                    if (hDist != null && hDist >= cfg.histogramL1Threshold) shouldSplit = true;
                }
            }
        } else if (prev.time == null && curr.time == null) {
            if (prev.dir !== curr.dir) shouldSplit = true;
        } else {
            // Transition between timestamped and untimestamped photos
            shouldSplit = true;
        }

        if (shouldSplit) {
            rawChunks.push(currentChunk);
            currentChunk = [curr];
        } else {
            currentChunk.push(curr);
        }
    }
    if (currentChunk.length) rawChunks.push(currentChunk);

    // Apply user merges (`mergedWithPrev` keyed by anchor fileName of the segment).
    const mergeSet = new Set(sceneOverrides.mergedWithPrev);
    const mergedChunks = [];
    for (const chunk of rawChunks) {
        const anchorId = `scene:${chunk[0].fileName}`;
        if (mergedChunks.length > 0 && mergeSet.has(anchorId)) {
            mergedChunks[mergedChunks.length - 1].push(...chunk);
        } else {
            mergedChunks.push(chunk.slice());
        }
    }

    const byId = new Map();
    const byPhoto = new Map();
    const segments = mergedChunks.map((members, index) => {
        const id = `scene:${members[0].fileName}`;
        const inferred = inferSceneKind(members, resultsByFile, burstGroupByFile);

        let keepCount = 0;
        let reviewCount = 0;
        let rejectCount = 0;
        let coverFile = members[0].fileName;
        let coverRank = -Infinity;
        const cameras = new Set();
        const dirs = new Set();
        let startTimeMs = null;
        let endTimeMs = null;

        for (const m of members) {
            const verdict = resolveVerdictLocal(m.fileName, resultsByFile, overrides);
            if (verdict === 'keep') keepCount += 1;
            else if (verdict === 'review') reviewCount += 1;
            else if (verdict === 'reject') rejectCount += 1;

            const rank = (verdict === 'keep' ? 1000 : verdict === 'review' ? 500 : 0) + (m.score >= 0 ? m.score : 0);
            if (rank > coverRank) {
                coverRank = rank;
                coverFile = m.fileName;
            }
            if (m.camera) cameras.add(m.camera);
            if (m.dir) dirs.add(m.dir);
            if (m.time != null) {
                if (startTimeMs == null || m.time < startTimeMs) startTimeMs = m.time;
                if (endTimeMs == null || m.time > endTimeMs) endTimeMs = m.time;
            }
        }

        const startLabel = formatHm(startTimeMs);
        const endLabel = formatHm(endTimeMs);
        const timeRangeLabel = startLabel
            ? (startLabel === endLabel ? startLabel : `${startLabel}–${endLabel}`)
            : (dirs.size === 1 ? [...dirs][0].split('/').pop() : `片段 ${index + 1}`);

        const folderHint = !startLabel && dirs.size === 1 ? [...dirs][0].split('/').pop() : null;
        const defaultTitle = folderHint
            ? `${folderHint} · ${inferred.label}`
            : `场景 ${index + 1} · ${inferred.label}`;
        const customTitle = String(sceneOverrides.names[id] || '').trim();

        const segment = {
            id,
            index: index + 1,
            title: customTitle || defaultTitle,
            defaultTitle,
            hasCustomTitle: Boolean(customTitle),
            inferredKind: inferred.kind,
            inferredLabel: inferred.label,
            timeRangeLabel,
            startTimeMs,
            endTimeMs,
            files: members.map((m) => m.fileName),
            photoCount: members.length,
            keepCount,
            reviewCount,
            rejectCount,
            maxFaces: inferred.maxFaces,
            burstCount: inferred.burstCount,
            cameras: [...cameras],
            coverFile,
        };
        byId.set(id, segment);
        for (const f of segment.files) byPhoto.set(f, segment);
        return segment;
    });

    return { segments, byId, byPhoto };
}
