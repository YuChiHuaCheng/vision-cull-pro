export const DEFAULT_BURST_OPTIONS = Object.freeze({
    maxTimeGapMs: 4000,
    maxHammingDistance: 12,
    fallbackAdjacentDistance: 10,
});

const hashPattern = /^[0-9a-f]{16}$/i;
const bitCounts = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

export function hammingDistanceHex(hexA, hexB) {
    if (typeof hexA !== 'string' || typeof hexB !== 'string'
        || !hashPattern.test(hexA) || !hashPattern.test(hexB)) return Infinity;

    let distance = 0;
    for (let i = 0; i < 16; i++) {
        distance += bitCounts[parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16)];
    }
    return distance;
}

// The eye, exposure and focus adjustments together range from -350 to +560.
// Let them rank peers without allowing a rejected frame to displace a keeper.
const baseScores = { keep: 3000, review: 2000, reject: 1000, failed: 0 };

export function computeFrameQualityScore(result) {
    if (!result) return -1;
    let verdict = result.verdict;
    if (!Object.hasOwn(baseScores, verdict)) {
        if (result.needsReview || result.needs_review) verdict = 'review';
        else if (typeof result.keep === 'boolean') verdict = result.keep ? 'keep' : 'reject';
        else verdict = 'failed';
    }
    let score = baseScores[verdict];
    // An advisory keep must not displace a clean keep in a one-click burst pick.
    if (verdict === 'keep' && result.exposure?.severity !== 'notice') score += 1000;
    const faces = Array.isArray(result.faces) ? result.faces : [];
    if (faces.length && faces.every(face => face.eye_state === 'open')) score += 200;
    if (faces.some(face => face.eye_state === 'closed')) score -= 250;
    if (faces.some(face => face.eye_state === 'uncertain')) score -= 60;
    const exposure = result.exposure?.status;
    if (exposure === 'normal') score += 60;
    if (exposure === 'overexposed' || exposure === 'underexposed') score -= 40;

    let sharpness = result.sharpnessScore ?? result.sharpness_score;
    if (!Number.isFinite(sharpness)) {
        sharpness = faces.reduce((max, face) => Number.isFinite(face.laplacian)
            ? Math.max(max ?? 0, face.laplacian) : max, null);
    }
    return score + (Number.isFinite(sharpness)
        ? Math.min(300, Math.log1p(Math.max(0, sharpness)) * 45)
        : Number.isFinite(result.score) ? Math.min(100, Math.max(0, result.score)) : 0);
}

export function buildBurstGroups(files, resultsByFile, options = {}) {
    const { maxTimeGapMs, maxHammingDistance, fallbackAdjacentDistance } = {
        ...DEFAULT_BURST_OPTIONS, ...options,
    };
    const frames = files.map((fileName, index) => {
        const result = resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
        const time = result?.capturedAtMs;
        return {
            fileName, index, result, hash: result?.dhash,
            time: Number.isFinite(time) && time >= 0 ? time : null,
        };
    });
    frames.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.index - b.index);

    const groups = [];
    const groupByFile = new Map();
    let start = 0;
    let distanceSum = 0;
    let groupedPhotoCount = 0;
    // 时间窗口只约束相邻帧，画面相似度同时约束相邻帧和组首帧。
    for (let i = 1; i <= frames.length; i++) {
        const first = frames[start];
        const prev = frames[i - 1];
        const next = frames[i];
        if (next) {
            const gap = next.time == null || prev.time == null ? null : next.time - prev.time;
            const limit = gap ? maxHammingDistance : fallbackAdjacentDistance;
            const distance = hammingDistanceHex(prev.hash, next.hash);
            if ((!gap || gap <= maxTimeGapMs) && Number.isFinite(distance) && distance <= limit
                && (prev === first || hammingDistanceHex(first.hash, next.hash) <= limit)) {
                distanceSum += distance;
                continue;
            }
        }

        const size = i - start;
        if (size >= 2) {
            const members = frames.slice(start, i);
            let best = first;
            let bestScore = -Infinity;
            let lastTime = first.time;
            for (const frame of members) {
                const score = computeFrameQualityScore(frame.result);
                if (score > bestScore || (score === bestScore && frame.index < best.index)) {
                    best = frame;
                    bestScore = score;
                }
                if (frame.time != null) lastTime = frame.time;
            }
            const group = {
                id: `burst-${groups.length + 1}`,
                files: members.map(frame => frame.fileName),
                bestFileName: best.fileName,
                size,
                avgDistance: Number((distanceSum / (size - 1)).toFixed(1)),
                timeSpanMs: first.time == null ? 0 : lastTime - first.time,
            };
            groups.push(group);
            groupedPhotoCount += size;
            for (const name of group.files) groupByFile.set(name, group);
        }
        start = i;
        distanceSum = 0;
    }

    const groupCount = groups.length;
    return { groups, groupByFile, summary: { groupCount, groupedPhotoCount, reducibleCount: groupedPhotoCount - groupCount } };
}

export function buildKeepBestBatchOverrides(groupsToApply, currentOverrides = {}) {
    const nextOverrides = { ...currentOverrides };
    const changedFiles = [];
    let keptCount = 0;
    let rejectedCount = 0;
    let skippedLockedCount = 0;
    let skippedGroupCount = 0;
    for (const group of groupsToApply) {
        const best = currentOverrides[group.bestFileName];
        if (best != null && (best.verdict ?? best) !== 'keep') {
            // A locked rejection or review of the recommendation requires a human choice.
            skippedGroupCount++;
            continue;
        }
        for (const fileName of group.files) {
            const prevOverride = Object.hasOwn(currentOverrides, fileName) ? currentOverrides[fileName] : undefined;
            if (prevOverride != null) {
                skippedLockedCount++;
                continue;
            }
            const nextOverride = fileName === group.bestFileName ? 'keep' : 'reject';
            nextOverrides[fileName] = nextOverride;
            changedFiles.push({ fileName, prevOverride, nextOverride });
            if (nextOverride === 'keep') keptCount++;
            else rejectedCount++;
        }
    }
    return { nextOverrides, changedFiles, keptCount, rejectedCount, skippedLockedCount, skippedGroupCount };
}
