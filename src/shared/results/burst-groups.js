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
    const { maxTimeGapMs, maxHammingDistance, fallbackAdjacentDistance, cameraOffsets, cameraByFile } = {
        ...DEFAULT_BURST_OPTIONS, ...options,
    };
    const frames = files.map((fileName, index) => {
        const result = resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
        const rawTime = result?.capturedAtMs;
        let time = Number.isFinite(rawTime) && rawTime >= 0 ? rawTime : null;
        if (time != null && cameraOffsets) {
            const camKey = cameraByFile?.get?.(fileName) || (result?.camera ? String(result.camera).trim() : null);
            const offsetSec = (camKey && Number.isFinite(Number(cameraOffsets[camKey]))) ? Number(cameraOffsets[camKey]) : 0;
            time += offsetSec * 1000;
        }
        return {
            fileName, index, result, hash: result?.dhash,
            time,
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

// ---------- v1.5 P0 High-Risk Burst Evaluation & Safe Batch Execution ----------

export const BURST_RISK_LABELS = Object.freeze({
    manual_done: '人工已定案',
    scanning: '质检进行中',
    partial_scan: '组内未质检完成',
    failed_frame: '组内读取失败',
    best_rejected_manual: '推荐帧已人工否决',
    partial_manual: '存在部分人工判定',
    no_reliable_keep: '无可靠保留候选',
    face_uninspected: '合影检查未完成',
    face_coverage_unknown: '合影检查范围未知',
    eye_uncertain: '拟保留帧眼态存疑',
    incomplete_check: '关键质检缺失',
    has_draft: '存在未提交草稿',
});

export function getBurstGroupFingerprint(files) {
    if (!Array.isArray(files) || !files.length) return '';
    return [...files].sort().join('|');
}

function readResult(resultsByFile, fileName) {
    if (!resultsByFile || !fileName) return null;
    return resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
}

function parseLocalOverride(override) {
    if (override == null) return null;
    if (typeof override === 'string') {
        return { verdict: override, source: 'manual', locked: true };
    }
    if (typeof override === 'object' && override.verdict) {
        const source = override.source || 'manual';
        const locked = typeof override.locked === 'boolean' ? override.locked : source !== 'batch_keep_best';
        return { verdict: override.verdict, source, locked };
    }
    return null;
}

function resolveLocalVerdict(fileName, resultsByFile, overrides) {
    const parsed = parseLocalOverride(overrides?.[fileName]);
    if (parsed) return parsed.verdict;
    const result = readResult(resultsByFile, fileName);
    if (!result) return 'unknown';
    if (['keep', 'review', 'reject', 'failed'].includes(result.verdict)) return result.verdict;
    if (result.needsReview || result.needs_review) return 'review';
    if (typeof result.keep === 'boolean') return result.keep ? 'keep' : 'reject';
    return 'failed';
}

function getFaceRiskForResult(result) {
    if (!result) return null;
    const faces = Array.isArray(result.faces) ? result.faces : [];
    const fc = result.faceCoverage ?? result.face_coverage ?? null;
    const uninspectedCount = fc
        ? Number(fc.uninspectedCount ?? fc.uninspected_count ?? 0)
        : (Array.isArray(result.uninspectedFaces) ? result.uninspectedFaces.length : 0);
    const uncertainEyeCount = fc
        ? Number(fc.uncertainEyeCount ?? fc.uncertain_eye_count ?? 0)
        : faces.filter((f) => !(f.eye_state === 'closed' || f.is_blink) && f.eye_state === 'uncertain').length;

    if (uninspectedCount > 0) {
        return { code: 'face_uninspected', label: `合影检查未完成（${uninspectedCount} 张脸待查）`, shortLabel: '合影待查' };
    }
    if (faces.length > 0 && fc == null) {
        return { code: 'face_coverage_unknown', label: '合影检查范围未知', shortLabel: '检查范围未知' };
    }
    if (uncertainEyeCount > 0 || faces.some((f) => f.eye_state === 'uncertain')) {
        return { code: 'eye_uncertain', label: '拟保留帧眼态存疑', shortLabel: '眼态存疑' };
    }
    const limitations = Array.isArray(fc?.limitations) ? fc.limitations : [];
    if (faces.length > 0 && limitations.includes('face_mesh_unavailable')) {
        return { code: 'incomplete_check', label: '眼部细查引擎缺失', shortLabel: '关键质检缺失' };
    }
    const engineResults = Array.isArray(result.engineResults) ? result.engineResults : [];
    if (engineResults.length > 0) {
        const runtimeCheck = engineResults.find((item) => item.id === 'runtime');
        if (runtimeCheck && runtimeCheck.verdict !== 'pass') {
            return { code: 'incomplete_check', label: '关键质检未完整执行', shortLabel: '关键质检缺失' };
        }
    }
    return null;
}

/**
 * Evaluate a single burst group strictly following v1.5 C3 / Interaction Design 1.2 priority order.
 */
export function evaluateBurstGroup(group, {
    resultsByFile,
    overrides = {},
    burstReviews = {},
    isScanning = false,
    draftGroupFingerprints = null,
} = {}) {
    const files = Array.isArray(group?.files) ? group.files : [];
    const fingerprint = getBurstGroupFingerprint(files);
    const reviewRecord = burstReviews?.[fingerprint] || null;
    const hasDraft = Boolean(draftGroupFingerprints?.has?.(fingerprint));

    const failedFiles = [];
    const missingResultFiles = [];
    const lockedFiles = [];
    const readableFiles = [];

    for (const fileName of files) {
        const result = readResult(resultsByFile, fileName);
        const parsed = parseLocalOverride(overrides?.[fileName]);
        if (parsed?.locked) lockedFiles.push({ fileName, verdict: parsed.verdict, source: parsed.source });
        if (!result) {
            missingResultFiles.push(fileName);
        } else if (result.verdict === 'failed') {
            failedFiles.push(fileName);
        } else {
            readableFiles.push(fileName);
        }
    }

    const bestFile = group.bestFileName;
    const bestResult = readResult(resultsByFile, bestFile);
    const bestOverride = parseLocalOverride(overrides?.[bestFile]);
    const bestRejectedManually = Boolean(bestOverride?.locked && bestOverride.verdict !== 'keep');

    // Collect ALL reasons for display inside the group view.
    const allReasons = [];
    if (isScanning) allReasons.push({ code: 'scanning', label: '质检进行中', shortLabel: '质检中' });
    else if (missingResultFiles.length > 0) allReasons.push({ code: 'partial_scan', label: `还有 ${missingResultFiles.length} 张未质检完成`, shortLabel: '未质检完成' });
    if (failedFiles.length > 0) allReasons.push({ code: 'failed_frame', label: `${failedFiles.length} 张读取失败`, shortLabel: '读取失败' });
    if (bestRejectedManually) allReasons.push({ code: 'best_rejected_manual', label: '推荐帧已被人工否决', shortLabel: '推荐帧已否决' });
    if (lockedFiles.length > 0 && !reviewRecord) allReasons.push({ code: 'partial_manual', label: `含 ${lockedFiles.length} 张人工判定`, shortLabel: '含人工判定' });

    const hasReliableKeepCandidate = files.some((fileName) => {
        const r = readResult(resultsByFile, fileName);
        if (!r || r.verdict !== 'keep') return false;
        const ov = parseLocalOverride(overrides?.[fileName]);
        return !(ov?.locked && ov.verdict !== 'keep');
    });
    if (!missingResultFiles.length && !hasReliableKeepCandidate) {
        allReasons.push({ code: 'no_reliable_keep', label: '全组无可靠保留候选', shortLabel: '无可靠候选' });
    }

    const bestFaceRisk = bestResult && bestResult.verdict !== 'failed' ? getFaceRiskForResult(bestResult) : null;
    if (bestFaceRisk) allReasons.push(bestFaceRisk);
    if (hasDraft) allReasons.push({ code: 'has_draft', label: '有未提交复核草稿', shortLabel: '有复核草稿' });

    // Strict top-down categorization (each group counts once in its first matching category).
    let category = 'auto_eligible';
    let primaryReason = null;

    // 1. Explicitly confirmed/discarded by human & member set unchanged
    if (reviewRecord && (!Array.isArray(reviewRecord.files) || getBurstGroupFingerprint(reviewRecord.files) === fingerprint)) {
        category = 'manual_done';
        primaryReason = {
            code: 'manual_done',
            label: reviewRecord.status === 'discarded' ? '已人工放弃整组' : '已人工定案',
            shortLabel: '人工已定案',
        };
    }
    // 2. Scanning in progress or incomplete member analysis
    else if (isScanning || missingResultFiles.length > 0) {
        category = 'incomplete';
        primaryReason = isScanning
            ? { code: 'scanning', label: '质检进行中', shortLabel: '质检中' }
            : { code: 'partial_scan', label: `还有 ${missingResultFiles.length} 张未质检完成`, shortLabel: '未质检完成' };
    }
    // 3. Failed frames, best rejected manually, or partial manual overrides
    else if (failedFiles.length > 0) {
        category = 'review_required';
        primaryReason = { code: 'failed_frame', label: `${failedFiles.length} 张读取失败`, shortLabel: '读取失败' };
    } else if (bestRejectedManually) {
        category = 'review_required';
        primaryReason = { code: 'best_rejected_manual', label: '推荐帧已被人工否决', shortLabel: '推荐帧已否决' };
    } else if (lockedFiles.length > 0) {
        category = 'review_required';
        primaryReason = { code: 'partial_manual', label: `含 ${lockedFiles.length} 张人工判定`, shortLabel: '存在部分人工判定' };
    }
    // 4. No reliable keep candidate in the entire group
    else if (!hasReliableKeepCandidate) {
        category = 'review_required';
        primaryReason = { code: 'no_reliable_keep', label: '全组无可靠保留候选', shortLabel: '无可靠候选' };
    }
    // 5. Intended keep frame has uninspected faces, unknown face coverage, uncertain eyes, or missing checks
    else if (bestFaceRisk) {
        category = 'review_required';
        primaryReason = bestFaceRisk;
    }
    // 5b. Uncommitted session draft always skips batch automation
    else if (hasDraft) {
        category = 'review_required';
        primaryReason = { code: 'has_draft', label: '有未提交复核草稿', shortLabel: '有复核草稿' };
    }
    // 6. Auto eligible — check if already applied with zero verdict changes
    else {
        const alreadyMatches = files.every((fileName) => {
            const target = fileName === bestFile ? 'keep' : 'reject';
            return resolveLocalVerdict(fileName, resultsByFile, overrides) === target;
        });
        if (alreadyMatches) {
            category = 'already_applied';
            primaryReason = { code: 'already_applied', label: '已留最佳', shortLabel: '已处理' };
        }
    }

    const needsReview = category === 'review_required' || (category === 'incomplete' && !isScanning);
    const hasReliableBest = category === 'auto_eligible' || category === 'already_applied';

    return {
        group,
        fingerprint,
        category,
        needsReview,
        hasReliableBest,
        hasDraft,
        primaryReason,
        allReasons,
        failedFiles,
        missingResultFiles,
        readableFiles,
        lockedFiles,
        reviewRecord,
    };
}

export function evaluateBurstGroups(groups = [], options = {}) {
    const items = [];
    const byFingerprint = new Map();
    const byFile = new Map();
    const autoEligible = [];
    const alreadyApplied = [];
    const reviewRequired = [];
    const incomplete = [];
    const manualDone = [];
    const reviewQueue = [];

    for (const group of groups) {
        const item = evaluateBurstGroup(group, options);
        items.push(item);
        byFingerprint.set(item.fingerprint, item);
        for (const fileName of group.files) byFile.set(fileName, item);
        if (item.category === 'auto_eligible') autoEligible.push(item);
        else if (item.category === 'already_applied') alreadyApplied.push(item);
        else if (item.category === 'review_required') reviewRequired.push(item);
        else if (item.category === 'incomplete') incomplete.push(item);
        else if (item.category === 'manual_done') manualDone.push(item);
        if (item.needsReview) reviewQueue.push(item);
    }

    return {
        items,
        byFingerprint,
        byFile,
        autoEligible,
        alreadyApplied,
        reviewRequired,
        incomplete,
        manualDone,
        reviewQueue,
        counts: {
            total: items.length,
            autoEligible: autoEligible.length,
            alreadyApplied: alreadyApplied.length,
            reviewRequired: reviewRequired.length,
            incomplete: incomplete.length,
            manualDone: manualDone.length,
            reviewQueue: reviewQueue.length,
        },
    };
}

export function buildSafeKeepBestBatchOverrides(evaluations, currentOverrides = {}, updatedAt = new Date().toISOString()) {
    const items = Array.isArray(evaluations) ? evaluations : (evaluations?.items || []);
    const nextOverrides = { ...currentOverrides };
    const changedFiles = [];
    let keptCount = 0;
    let rejectedCount = 0;
    let skippedLockedCount = 0;
    let eligibleGroups = 0;
    let alreadyAppliedGroups = 0;
    let reviewGroups = 0;
    let manualDoneGroups = 0;
    let incompleteGroups = 0;
    const reasonCounts = new Map();

    for (const item of items) {
        if (item.category === 'manual_done') {
            manualDoneGroups++;
            continue;
        }
        if (item.category === 'already_applied') {
            alreadyAppliedGroups++;
            continue;
        }
        if (item.category === 'incomplete') {
            incompleteGroups++;
            if (item.needsReview) {
                reviewGroups++;
                const label = item.primaryReason?.shortLabel || '未质检完成';
                reasonCounts.set(label, (reasonCounts.get(label) || 0) + 1);
            }
            continue;
        }
        if (item.category !== 'auto_eligible') {
            reviewGroups++;
            const label = item.primaryReason?.shortLabel || '需要复核';
            reasonCounts.set(label, (reasonCounts.get(label) || 0) + 1);
            continue;
        }

        eligibleGroups++;
        const { group } = item;
        for (const fileName of group.files) {
            const prevOverride = Object.hasOwn(currentOverrides, fileName) ? currentOverrides[fileName] : undefined;
            const parsed = parseLocalOverride(prevOverride);
            if (parsed?.locked) {
                skippedLockedCount++;
                continue;
            }
            const verdict = fileName === group.bestFileName ? 'keep' : 'reject';
            const nextOverride = {
                verdict,
                source: 'batch_keep_best',
                locked: false,
                updatedAt,
            };
            nextOverrides[fileName] = nextOverride;
            changedFiles.push({ fileName, prevOverride, nextOverride });
            if (verdict === 'keep') keptCount++;
            else rejectedCount++;
        }
    }

    const reasonBreakdown = [...reasonCounts.entries()].map(([label, count]) => ({ label, count }));

    return {
        nextOverrides,
        changedFiles,
        keptCount,
        rejectedCount,
        skippedLockedCount,
        eligibleGroups,
        alreadyAppliedGroups,
        reviewGroups,
        manualDoneGroups,
        incompleteGroups,
        reasonBreakdown,
    };
}
