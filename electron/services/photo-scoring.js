/**
 * Multi-dimensional local photo quality scoring (v2).
 *
 * Replaces single-metric Laplacian ceiling mapping with four weighted dimensions:
 *   1. Focus / Sharpness   (38% portrait / 52% scene)
 *   2. Eye State           (30% portrait / omitted for non-portrait scenes)
 *   3. Exposure & Tone     (18% portrait / 30% scene)
 *   4. Subject / Tone Body (14% portrait / 18% scene)
 *
 * Bottleneck gates prevent severely blurred or closed-eye frames from receiving
 * inflated composite scores via good exposure/framing, while soft caps keep
 * composite scores aligned with verdict semantics and UI tiers (85+ / 70+ / 50+).
 */

const SCORE_VERSION = 2;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getSubjectFaces(faces) {
    if (!Array.isArray(faces) || !faces.length) return [];
    const largest = Math.max(...faces.map((face) => Number(face?.area_ratio) || 0));
    if (largest <= 0) return faces;
    return faces.filter((face) => (Number(face?.area_ratio) || 0) >= largest * 0.30);
}

function histogramSpread(histogram) {
    const luma = histogram?.luma;
    if (!Array.isArray(luma) || luma.length < 16) return null;
    let first = -1;
    let last = -1;
    for (let i = 0; i < luma.length; i += 1) {
        if ((Number(luma[i]) || 0) >= 4) {
            if (first === -1) first = i;
            last = i;
        }
    }
    if (first === -1) return 0;
    return (last - first + 1) / luma.length;
}

function scoreFocusDimension({ quality, threshold, focus, faces, faceCoverage, verdict }) {
    const safeThreshold = Number.isFinite(threshold) && threshold > 0 ? threshold : 200;
    const focusVerdict = focus?.verdict ?? (
        quality == null ? (verdict === 'reject' ? 'fail' : verdict === 'review' ? 'review' : 'pass')
            : quality >= safeThreshold ? 'pass'
                : quality < safeThreshold * (faces.length ? 0.45 : 0.35) ? 'fail' : 'review'
    );
    const method = focus?.method || '';

    let raw;
    if (!Number.isFinite(quality)) {
        raw = focusVerdict === 'fail' ? 24 : focusVerdict === 'review' ? 54 : 76;
    } else {
        const ratio = Math.max(0, quality) / safeThreshold;
        if (method === 'half_scale' && focusVerdict === 'pass') {
            // Half-scale recheck passed: softer than full-res pass, never treated as severely blurred.
            raw = 64 + 10 * clamp(ratio, 0, 1);
        } else if (ratio < 1) {
            raw = 70 * Math.pow(ratio, 0.85);
        } else {
            const log2r = Math.log2(ratio);
            raw = 70 + 30 * (log2r / (log2r + 1.25));
        }
    }

    if (method === 'half_scale') raw = Math.min(raw, 74);
    else if (method === 'scene_local') raw = Math.min(raw, 88);

    const softFaces = faceCoverage?.softFaceCount ?? faces.filter((face) => face.is_blur).length;
    if (faces.length > 0 && softFaces > 0) {
        raw -= Math.min(10, (softFaces / faces.length) * 12);
    }

    if (focusVerdict === 'fail') raw = Math.min(raw, 36);
    else if (focusVerdict === 'review') raw = Math.min(raw, 66);

    const score = Math.round(clamp(raw, 5, 99));
    const reason = focus?.reason || (
        Number.isFinite(quality)
            ? `清晰度 ${Math.round(quality)}，阈值 ${Math.round(safeThreshold)}`
            : '未获得清晰度数值'
    );

    return {
        id: 'focus',
        name: faces.length ? '人脸清晰度' : '全局清晰度',
        shortName: '对焦',
        score,
        verdict: focusVerdict,
        reason,
    };
}

function scoreEyeDimension({ faces, faceCoverage, verdict, focusVerdict, reason: topReason }) {
    const faceCount = faces.length;
    if (!faceCount) {
        return {
            id: 'blink',
            name: '闭眼检测',
            shortName: '眼态',
            score: null,
            verdict: 'pass',
            skipped: true,
            reason: '未检测到人脸，跳过闭眼判断',
        };
    }

    const subjects = getSubjectFaces(faces);
    const subjectSet = new Set(subjects);
    const bgFaces = faces.filter((face) => !subjectSet.has(face));
    const subjectClosedFaces = subjects.filter((face) => face.eye_state === 'closed');
    const blinkCount = faces.filter((face) => face.is_blink || face.eye_state === 'closed').length;
    const uncertainEyeCount = faces.filter((face) => face.eye_state === 'uncertain').length;
    const isMinorCrowdBlink = (
        faces.length >= 5
        && subjectClosedFaces.length === 1
        && (Number(subjectClosedFaces[0]?.area_ratio) || 0) < 0.005
    );

    let weightSum = 0;
    let scoreSum = 0;
    let subjectLandmarkCount = 0;
    let subjectOpenCount = 0;

    for (const face of subjects) {
        const w = Math.max(0.001, Number(face.area_ratio) || 0.01);
        const lm = Number(face.landmark_confidence) || 0;
        const ec = Number(face.eye_confidence) || 0;
        if (lm > 0) subjectLandmarkCount += 1;

        let faceScore;
        if (face.eye_state === 'open') {
            subjectOpenCount += 1;
            faceScore = 88 + 12 * clamp(ec, 0, 1);
        } else if (face.eye_state === 'closed') {
            faceScore = isMinorCrowdBlink ? 68 : (ec >= 0.85 ? 22 : 30);
        } else {
            // Uncertain eye state: visibly lower when no facial landmarks were detected (back of head / heavy occlusion).
            faceScore = lm > 0 ? 68 : 48;
        }
        weightSum += w;
        scoreSum += faceScore * w;
    }

    let raw = weightSum > 0 ? scoreSum / weightSum : 68;
    if (subjectClosedFaces.length > 0 && !isMinorCrowdBlink) {
        raw = Math.min(raw, subjectClosedFaces.length === subjects.length ? 26 : 38);
    }

    const bgClosed = bgFaces.filter((face) => face.eye_state === 'closed').length;
    if (bgClosed > 0) raw -= Math.min(12, bgClosed * 4);
    if ((faceCoverage?.uninspectedCount || 0) > 0) raw -= 4;

    const score = Math.round(clamp(raw, 10, 99));
    const blinkRejected = verdict === 'reject' && blinkCount > 0 && blinkCount === faceCount && focusVerdict !== 'fail';
    const blinkVerdict = blinkRejected
        ? 'fail'
        : (blinkCount > 0 && verdict !== 'keep' ? 'review' : 'pass');

    let reason;
    if (blinkRejected) {
        reason = topReason;
    } else if (blinkCount > 0) {
        reason = verdict === 'keep'
            ? `${blinkCount} 张非主体/人群小脸疑似闭眼（已保留，可按需检视）`
            : `检测到 ${blinkCount} 张主体人脸疑似闭眼，建议确认`;
    } else if (uncertainEyeCount > 0) {
        reason = subjectLandmarkCount === 0
            ? `${uncertainEyeCount} 张人脸未检测到正脸五官（侧背影或遮挡）`
            : `${uncertainEyeCount} 张人脸眼态未确认（已保留，可按需检视）`;
    } else {
        reason = '主体双眼清晰睁开';
    }

    return {
        id: 'blink',
        name: '闭眼检测',
        shortName: '眼态',
        score,
        verdict: blinkVerdict,
        skipped: false,
        reason,
        meta: {
            subjectCount: subjects.length,
            subjectLandmarkCount,
            subjectOpenCount,
            subjectClosedCount: isMinorCrowdBlink ? 0 : subjectClosedFaces.length,
            isMinorCrowdBlink,
        },
    };
}

function scoreExposureDimension({ exposure, histogram }) {
    const status = exposure?.status || 'normal';
    const exposureVerdict = exposure?.needs_review ? 'review' : 'pass';
    if (!exposure) {
        return {
            id: 'exposure',
            name: '曝光与动态范围',
            shortName: '曝光',
            score: 85,
            verdict: 'pass',
            reason: '曝光状态待确认',
        };
    }

    let raw = 95;
    const mean = Number(exposure.mean_luma);
    if (Number.isFinite(mean)) {
        if (mean < 75) raw -= Math.min(26, ((75 - mean) / 10) * 2.8);
        else if (mean > 175) raw -= Math.min(26, ((mean - 175) / 10) * 2.8);
    }

    const nearWhite = Number(exposure.near_white) || 0;
    const nearBlack = Number(exposure.near_black) || 0;
    const hiClip = Number(exposure.highlight_clip) || 0;
    const shClip = Number(exposure.shadow_clip) || 0;

    if (nearWhite > 0.01) raw -= Math.min(28, (nearWhite - 0.01) * 140);
    if (hiClip > 0.08) raw -= Math.min(16, (hiClip - 0.08) * 40);
    if (nearBlack > 0.03) raw -= Math.min(24, (nearBlack - 0.03) * 90);
    if (shClip > 0.18) raw -= Math.min(14, (shClip - 0.18) * 30);

    const spread = histogramSpread(histogram);
    if (spread != null) {
        if (spread >= 0.70) raw += 3;
        else if (spread < 0.35) raw -= Math.min(12, (0.35 - spread) * 35);
    }

    if (exposure.needs_review || exposure.severity === 'review') raw = Math.min(raw, 56);
    else if (exposure.severity === 'notice') raw = Math.min(raw, 82);

    const score = Math.round(clamp(raw, 15, 99));
    return {
        id: 'exposure',
        name: '曝光与动态范围',
        shortName: '曝光',
        score,
        verdict: exposureVerdict,
        reason: exposure.reason || (status === 'normal' ? '曝光正常' : '曝光状态待确认'),
    };
}

function scoreSubjectDimension({ faces, focus, exposure, histogram }) {
    if (!faces.length) {
        let raw = focus?.method === 'scene_global' ? 90 : focus?.method === 'half_scale' ? 68 : 78;
        const spread = histogramSpread(histogram);
        const notes = [];
        if (focus?.method === 'scene_global') notes.push('全局细节均匀');
        else if (focus?.method === 'half_scale') notes.push('原始分辨率偏软');
        else notes.push('局部细节清晰');

        if (spread != null) {
            if (spread >= 0.70) {
                raw += 5;
                notes.push('影调层次饱满');
            } else if (spread < 0.35) {
                raw -= 10;
                notes.push('影调反差偏平');
            }
        }
        if (exposure?.needs_review) raw -= 12;
        else if (exposure?.severity === 'notice') raw -= 6;

        const score = Math.round(clamp(raw, 25, 96));
        return {
            id: 'subject',
            name: '影调与细节',
            shortName: '影调',
            score,
            verdict: score >= 65 ? 'pass' : 'review',
            reason: notes.join('，'),
        };
    }

    const subjects = getSubjectFaces(faces);
    const maxArea = Math.max(...subjects.map((face) => Number(face.area_ratio) || 0));
    const totalArea = faces.reduce((sum, face) => sum + (Number(face.area_ratio) || 0), 0);
    const isGroup = faces.length >= 4;
    const areaMetric = isGroup ? totalArea / 0.035 : maxArea / 0.022;
    let raw = 52 + 44 * clamp(Math.sqrt(Math.max(0, areaMetric)), 0, 1);

    const lmVisibleRatio = subjects.filter((face) => (Number(face.landmark_confidence) || 0) > 0).length / subjects.length;
    raw -= (1 - lmVisibleRatio) * 22;

    const avgConf = subjects.reduce((sum, face) => sum + (Number(face.face_confidence) || 0.7), 0) / subjects.length;
    if (avgConf < 0.85) raw -= Math.min(12, (0.85 - avgConf) * 35);

    const clippedCount = subjects.filter((face) => {
        const b = face.bbox_norm;
        return b && (b.x < 0.008 || b.y < 0.008 || (b.x + b.w) > 0.992 || (b.y + b.h) > 0.992);
    }).length;
    if (clippedCount > 0) raw -= Math.min(10, (clippedCount / subjects.length) * 10);

    const score = Math.round(clamp(raw, 25, 98));
    const notes = [];
    if (lmVisibleRatio === 0) notes.push('未见正脸五官（背影/重度遮挡）');
    else if (lmVisibleRatio < 1) notes.push('部分主体为侧脸/遮挡');
    else notes.push('主体五官完整');

    if (!isGroup && maxArea < 0.008) notes.push(`主体占比偏小 (${(maxArea * 100).toFixed(1)}%)`);
    else if (isGroup) notes.push(`多人场景 (${faces.length} 张人脸)`);
    if (clippedCount > 0) notes.push('主体贴近画幅边缘');

    return {
        id: 'subject',
        name: '主体表现',
        shortName: '主体',
        score,
        verdict: score >= 62 ? 'pass' : 'review',
        reason: notes.join('，'),
    };
}

function buildRuntimeResult(modelStatus) {
    const meshUnavailable = modelStatus?.landmark_model === 'unavailable';
    const runtimeReady = Boolean(modelStatus?.onnx_ready) && !meshUnavailable;
    const runtimeReason = meshUnavailable
        ? 'FaceMesh 不可用，无法判断眼态'
        : modelStatus?.onnx_ready
            ? `YuNet 人脸检测 + OCEC 闭眼模型已就绪，特征点使用 ${modelStatus.landmark_model || 'FaceMesh'}`
            : `ONNX 模型未完整就绪，当前人脸检测降级到 ${modelStatus?.face_detector || 'haar'}${modelStatus?.reason ? `：${modelStatus.reason}` : ''}`;

    return {
        id: 'runtime',
        name: '本地模型运行时',
        score: runtimeReady ? 94 : 62,
        verdict: runtimeReady ? 'pass' : 'review',
        reason: runtimeReason,
    };
}

function summarizeScoreReason({ score, verdict, reason, engineResults = [], scoreBreakdown = null }) {
    if (verdict === 'failed') return `分析失败：${reason}`;
    const leading = { keep: '建议保留', review: '建议待定', reject: '建议淘汰' }[verdict] || '分析完成';
    const dims = Array.isArray(scoreBreakdown?.dimensions) ? scoreBreakdown.dimensions : [];
    const dimSummary = dims.length
        ? dims.map((d) => `${d.shortName}${d.score}`).join(' · ')
        : engineResults
            .slice(0, 2)
            .map((engine) => `${engine.name}${engine.score ? ` ${Math.round(engine.score)}分` : ''}`)
            .join('，');
    const detailParts = [dimSummary, reason].filter(Boolean);
    return `${leading}：综合 ${Math.round(score)} 分（${detailParts[0]}）${detailParts[1] ? `。${detailParts[1]}` : ''}`;
}

function computeMultiDimensionalScore({
    verdict,
    reason = '',
    faces = [],
    threshold = 200,
    modelStatus = null,
    exposure = null,
    focus = null,
    quality = null,
    faceCoverage = null,
    histogram = null,
}) {
    if (verdict === 'failed') {
        const engineResults = [{ id: 'runtime', name: '本地分析', score: 0, verdict: 'fail', reason }];
        return {
            scoreVersion: SCORE_VERSION,
            score: 0,
            scoreBreakdown: { version: SCORE_VERSION, mode: 'failed', dimensions: [], caps: [] },
            engineResults,
            scoreReason: summarizeScoreReason({ score: 0, verdict, reason, engineResults }),
        };
    }

    const safeFaces = Array.isArray(faces) ? faces.filter(Boolean) : [];
    const focusDim = scoreFocusDimension({ quality, threshold, focus, faces: safeFaces, faceCoverage, verdict });
    const eyeDim = scoreEyeDimension({
        faces: safeFaces,
        faceCoverage,
        verdict,
        focusVerdict: focusDim.verdict,
        reason,
    });
    const exposureDim = scoreExposureDimension({ exposure, histogram });
    const subjectDim = scoreSubjectDimension({ faces: safeFaces, focus, exposure, histogram });

    const isPortrait = safeFaces.length > 0;
    const weightedDims = isPortrait
        ? [
            { ...focusDim, weight: 0.38 },
            { ...eyeDim, weight: 0.30 },
            { ...exposureDim, weight: 0.18 },
            { ...subjectDim, weight: 0.14 },
        ]
        : [
            { ...focusDim, weight: 0.52 },
            { ...exposureDim, weight: 0.30 },
            { ...subjectDim, weight: 0.18 },
        ];

    let total = weightedDims.reduce((sum, dim) => sum + dim.score * dim.weight, 0);
    const caps = [];

    // Bottleneck gates: severe defocus or confirmed subject blink should not be masked by good exposure.
    if (focusDim.score < 55) {
        const gate = focusDim.score * 0.78 + 18;
        if (gate < total) {
            total = gate;
            caps.push({ id: 'focus_bottleneck', limit: Math.round(gate), label: '失焦短板限制' });
        }
    }
    if (isPortrait && eyeDim.score <= 38) {
        const gate = eyeDim.score * 0.65 + 40;
        if (gate < total) {
            total = gate;
            caps.push({ id: 'eye_bottleneck', limit: Math.round(gate), label: '闭眼短板限制' });
        }
    }

    let cap = 98;
    if (verdict === 'reject') {
        cap = 38;
        caps.push({ id: 'verdict_reject', limit: 38, label: '淘汰判定上限' });
    } else if (verdict === 'review') {
        cap = 68;
        caps.push({ id: 'verdict_review', limit: 68, label: '待定复核上限' });
    } else {
        if (isPortrait && eyeDim.meta) {
            if (eyeDim.meta.subjectLandmarkCount === 0) {
                cap = Math.min(cap, 76);
                caps.push({ id: 'no_landmarks', limit: 76, label: '未检出正脸五官' });
            } else if (eyeDim.meta.subjectOpenCount === 0) {
                cap = Math.min(cap, 84);
                caps.push({ id: 'eyes_unconfirmed', limit: 84, label: '眼态未完全确认' });
            }
        }
        if (exposure?.severity === 'notice') {
            cap = Math.min(cap, 82);
            caps.push({ id: 'exposure_notice', limit: 82, label: '曝光提示限制' });
        }
        if (focus?.method === 'half_scale') {
            cap = Math.min(cap, 78);
            caps.push({ id: 'half_scale_focus', limit: 78, label: '原图分辨率偏软' });
        }
    }

    const floor = verdict === 'keep' ? 58 : 5;
    const score = Math.round(clamp(total, floor, cap));

    const scoreBreakdown = {
        version: SCORE_VERSION,
        mode: isPortrait ? 'portrait' : 'scene',
        dimensions: weightedDims.map(({ id, name, shortName, score: dimScore, weight, verdict: dimVerdict, reason: dimReason }) => ({
            id,
            name,
            shortName,
            score: dimScore,
            weight,
            verdict: dimVerdict,
            reason: dimReason,
        })),
        caps,
    };

    const runtimeResult = buildRuntimeResult(modelStatus);
    const engineResults = [
        runtimeResult,
        { id: focusDim.id, name: focusDim.name, score: focusDim.score, verdict: focusDim.verdict, reason: focusDim.reason },
        { id: exposureDim.id, name: exposureDim.name, score: exposureDim.score, verdict: exposureDim.verdict, reason: exposureDim.reason },
        {
            id: eyeDim.id,
            name: eyeDim.name,
            score: eyeDim.score ?? 0,
            verdict: eyeDim.verdict,
            ...(eyeDim.skipped ? { skipped: true } : {}),
            reason: eyeDim.reason,
        },
        { id: subjectDim.id, name: subjectDim.name, score: subjectDim.score, verdict: subjectDim.verdict, reason: subjectDim.reason },
    ];

    const scoreReason = summarizeScoreReason({ score, verdict, reason, engineResults, scoreBreakdown });

    return {
        scoreVersion: SCORE_VERSION,
        score,
        scoreBreakdown,
        engineResults,
        scoreReason,
    };
}

function canUpgradeLegacyLocalResult(raw) {
    if (!raw || typeof raw !== 'object') return false;
    if (raw.scoreVersion >= SCORE_VERSION) return false;
    // Skip AI vision results or minimal synthetic mocks lacking local analyzer signals.
    const engines = Array.isArray(raw.engineResults) ? raw.engineResults : [];
    const hasLocalEngine = engines.some((item) => item?.id === 'runtime' || item?.id === 'focus');
    const hasLocalSignals = Boolean(raw.focus || raw.exposure || raw.modelStatus || (Array.isArray(raw.faces) && raw.faces.length));
    return hasLocalEngine && hasLocalSignals;
}

function upgradeLegacyLocalResult(raw, defaultThreshold = 200) {
    if (!canUpgradeLegacyLocalResult(raw)) return raw;
    const verdict = ['keep', 'review', 'reject', 'failed'].includes(raw.verdict)
        ? raw.verdict
        : (raw.needsReview || raw.needs_review ? 'review' : (raw.keep === true ? 'keep' : 'reject'));
    const threshold = Number.isFinite(raw.focus?.threshold) ? raw.focus.threshold : defaultThreshold;
    const faces = Array.isArray(raw.faces) ? raw.faces : [];
    const quality = Number.isFinite(raw.sharpnessScore)
        ? raw.sharpnessScore
        : Number.isFinite(raw.sharpness_score)
            ? raw.sharpness_score
            : Number.isFinite(raw.focus?.score)
                ? raw.focus.score
                : null;

    const scored = computeMultiDimensionalScore({
        verdict,
        reason: raw.reason || '',
        faces,
        threshold,
        modelStatus: raw.modelStatus || null,
        exposure: raw.exposure || null,
        focus: raw.focus || null,
        quality,
        faceCoverage: raw.faceCoverage || null,
        histogram: raw.histogram || null,
    });

    return {
        ...raw,
        ...scored,
    };
}

module.exports = {
    SCORE_VERSION,
    computeMultiDimensionalScore,
    summarizeScoreReason,
    upgradeLegacyLocalResult,
    canUpgradeLegacyLocalResult,
};
