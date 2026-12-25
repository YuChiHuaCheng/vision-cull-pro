/**
 * Multi-camera EXIF roster, clock offset sync & unified timeline (v1.7 #1).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 */

export const UNKNOWN_CAMERA_KEY = '未识别机身';
const MAX_OFFSET_SECONDS = 30 * 24 * 3600; // ±30 days sanity clamp

function readResult(resultsByFile, fileName) {
    if (!resultsByFile || !fileName) return null;
    return resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
}

export function normalizeCameraName(camera) {
    const text = String(camera || '').replace(/\s+/g, ' ').trim();
    return text || '';
}

export function normalizeCameraOffsets(rawOffsets) {
    if (!rawOffsets || typeof rawOffsets !== 'object') return {};
    const out = {};
    for (const [key, val] of Object.entries(rawOffsets)) {
        const cleanKey = String(key || '').trim();
        const num = Number(val);
        if (!cleanKey || !Number.isFinite(num)) continue;
        const clamped = Math.round(Math.max(-MAX_OFFSET_SECONDS, Math.min(MAX_OFFSET_SECONDS, num)));
        if (clamped !== 0) out[cleanKey] = clamped;
    }
    return out;
}

/**
 * Determine whether multiple distinct serial numbers exist for the same camera model
 * so two identical bodies (e.g. two Sony A7M4s) get separate clock offsets automatically.
 */
function buildSerialCollisionSet(files, resultsByFile) {
    const serialsByModel = new Map();
    for (const fileName of files) {
        const res = readResult(resultsByFile, fileName);
        const model = normalizeCameraName(res?.camera);
        const serial = String(res?.cameraSerial || '').trim();
        if (!model || !serial) continue;
        if (!serialsByModel.has(model)) serialsByModel.set(model, new Set());
        serialsByModel.get(model).add(serial);
    }
    const multiSerialModels = new Set();
    for (const [model, serials] of serialsByModel.entries()) {
        if (serials.size > 1) multiSerialModels.add(model);
    }
    return multiSerialModels;
}

export function resolveCameraKey(result, multiSerialModels = null) {
    const model = normalizeCameraName(result?.camera);
    if (!model) return UNKNOWN_CAMERA_KEY;
    const serial = String(result?.cameraSerial || '').trim();
    if (serial && multiSerialModels?.has(model)) {
        const suffix = serial.length > 4 ? serial.slice(-4) : serial;
        return `${model} #${suffix}`;
    }
    return model;
}

export function getOffsetSecondsForResult(result, cameraOffsets = null, cameraKeyOverride = null) {
    if (!cameraOffsets || typeof cameraOffsets !== 'object') return 0;
    const key = cameraKeyOverride || resolveCameraKey(result);
    if (key && Number.isFinite(Number(cameraOffsets[key]))) return Number(cameraOffsets[key]);
    const model = normalizeCameraName(result?.camera);
    if (model && Number.isFinite(Number(cameraOffsets[model]))) return Number(cameraOffsets[model]);
    return 0;
}

export function getAdjustedCapturedAtMs(result, cameraOffsets = null, cameraKeyOverride = null) {
    const raw = result?.capturedAtMs;
    if (!Number.isFinite(raw) || raw < 0) return null;
    const offsetSec = getOffsetSecondsForResult(result, cameraOffsets, cameraKeyOverride);
    return raw + offsetSec * 1000;
}

export function buildCameraRoster(files = [], resultsByFile = null, cameraOffsets = {}) {
    const cleanOffsets = normalizeCameraOffsets(cameraOffsets);
    const multiSerialModels = buildSerialCollisionSet(files, resultsByFile);
    const buckets = new Map();
    const cameraByFile = new Map();

    for (const fileName of files) {
        const res = readResult(resultsByFile, fileName);
        const key = resolveCameraKey(res, multiSerialModels);
        cameraByFile.set(fileName, key);
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = {
                cameraKey: key,
                label: key,
                model: normalizeCameraName(res?.camera) || UNKNOWN_CAMERA_KEY,
                serial: multiSerialModels.has(normalizeCameraName(res?.camera)) ? (String(res?.cameraSerial || '').trim() || null) : null,
                count: 0,
                lenses: new Set(),
                minTimeMs: Infinity,
                maxTimeMs: -Infinity,
                adjustedMinTimeMs: Infinity,
                adjustedMaxTimeMs: -Infinity,
                offsetSeconds: cleanOffsets[key] || 0,
                sampleFile: fileName,
                files: [],
            };
            buckets.set(key, bucket);
        }
        bucket.count += 1;
        bucket.files.push(fileName);
        if (res?.lens) bucket.lenses.add(String(res.lens).trim());
        const rawTime = res?.capturedAtMs;
        if (Number.isFinite(rawTime) && rawTime >= 0) {
            if (rawTime < bucket.minTimeMs) bucket.minTimeMs = rawTime;
            if (rawTime > bucket.maxTimeMs) bucket.maxTimeMs = rawTime;
            const adj = rawTime + bucket.offsetSeconds * 1000;
            if (adj < bucket.adjustedMinTimeMs) bucket.adjustedMinTimeMs = adj;
            if (adj > bucket.adjustedMaxTimeMs) bucket.adjustedMaxTimeMs = adj;
        }
    }

    const cameras = [...buckets.values()]
        .map((b) => ({
            ...b,
            lenses: [...b.lenses],
            minTimeMs: Number.isFinite(b.minTimeMs) ? b.minTimeMs : null,
            maxTimeMs: Number.isFinite(b.maxTimeMs) ? b.maxTimeMs : null,
            adjustedMinTimeMs: Number.isFinite(b.adjustedMinTimeMs) ? b.adjustedMinTimeMs : null,
            adjustedMaxTimeMs: Number.isFinite(b.adjustedMaxTimeMs) ? b.adjustedMaxTimeMs : null,
        }))
        .sort((a, b) => {
            if (a.cameraKey === UNKNOWN_CAMERA_KEY) return 1;
            if (b.cameraKey === UNKNOWN_CAMERA_KEY) return -1;
            return b.count - a.count || a.label.localeCompare(b.label, 'zh-CN');
        });

    const knownCameras = cameras.filter((c) => c.cameraKey !== UNKNOWN_CAMERA_KEY);
    const activeOffsetCount = cameras.filter((c) => c.offsetSeconds !== 0).length;

    let globalMinMs = Infinity;
    let globalMaxMs = -Infinity;
    for (const c of cameras) {
        if (c.adjustedMinTimeMs != null && c.adjustedMinTimeMs < globalMinMs) globalMinMs = c.adjustedMinTimeMs;
        if (c.adjustedMaxTimeMs != null && c.adjustedMaxTimeMs > globalMaxMs) globalMaxMs = c.adjustedMaxTimeMs;
    }

    return {
        cameras,
        knownCameraCount: knownCameras.length,
        hasMultiCamera: knownCameras.length >= 2,
        activeOffsetCount,
        cameraByFile,
        timelineRange: Number.isFinite(globalMinMs) && Number.isFinite(globalMaxMs)
            ? { minMs: globalMinMs, maxMs: Math.max(globalMaxMs, globalMinMs + 1000) }
            : null,
    };
}

/**
 * Given a reference frame from Camera A (anchor) and a matching moment from Camera B (target),
 * return the exact clock offset (in seconds) that Camera B should use to align with Camera A.
 */
export function suggestCameraOffsetSeconds(anchorFile, targetFile, resultsByFile, cameraOffsets = {}, cameraByFile = null) {
    const anchorRes = readResult(resultsByFile, anchorFile);
    const targetRes = readResult(resultsByFile, targetFile);
    if (!anchorRes || !targetRes) return null;
    const anchorKey = cameraByFile?.get(anchorFile) || resolveCameraKey(anchorRes);
    const targetKey = cameraByFile?.get(targetFile) || resolveCameraKey(targetRes);
    if (!targetKey || targetKey === anchorKey) return null;
    const anchorAdjusted = getAdjustedCapturedAtMs(anchorRes, cameraOffsets, anchorKey);
    const targetRaw = targetRes.capturedAtMs;
    if (!Number.isFinite(anchorAdjusted) || !Number.isFinite(targetRaw)) return null;
    const deltaSeconds = Math.round((anchorAdjusted - targetRaw) / 1000);
    if (Math.abs(deltaSeconds) > MAX_OFFSET_SECONDS) return null;
    return {
        anchorCamera: anchorKey,
        targetCamera: targetKey,
        offsetSeconds: deltaSeconds,
    };
}

export function formatOffsetSeconds(seconds = 0) {
    const s = Math.round(Number(seconds) || 0);
    if (s === 0) return '0s';
    const sign = s > 0 ? '+' : '-';
    const abs = Math.abs(s);
    const hours = Math.floor(abs / 3600);
    const mins = Math.floor((abs % 3600) / 60);
    const secs = abs % 60;
    if (hours > 0) return `${sign}${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
    if (mins > 0) return `${sign}${mins}m ${String(secs).padStart(2, '0')}s`;
    return `${sign}${secs}s`;
}

export function formatClockTime(ms) {
    if (!Number.isFinite(ms)) return '--:--';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '--:--';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
}
