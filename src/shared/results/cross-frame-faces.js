/**
 * Cross-frame person correspondence within a burst group (v1.6 #1).
 *
 * Pure, standalone ESM module (zero relative imports so Node tests can load it directly).
 * Estimates handheld camera shift across a burst via median nearest-neighbor face deltas,
 * then matches the anchored person conservatively:
 *   - 'anchor'    : the reference frame itself
 *   - 'manual'    : explicitly placed/selected by the photographer
 *   - 'matched'   : single unambiguous face within tight shift-adjusted distance & scale bounds
 *   - 'ambiguous' : shifted/crowded candidates where swap or drift is possible (do NOT force-match)
 *   - 'unmatched' : occluded, turned away, or undetected in target frame (offer fallback crop + manual locate)
 */

function clamp01(value) {
    return Math.max(0, Math.min(1, value));
}

function boxFromFace(face, imageSize) {
    if (!face) return null;
    if (face.bbox_norm && Number.isFinite(face.bbox_norm.w) && face.bbox_norm.w > 0 && face.bbox_norm.h > 0) {
        return {
            x: clamp01(face.bbox_norm.x),
            y: clamp01(face.bbox_norm.y),
            w: clamp01(face.bbox_norm.w),
            h: clamp01(face.bbox_norm.h),
        };
    }
    const wImg = Number(imageSize?.width) || 0;
    const hImg = Number(imageSize?.height) || 0;
    if (!wImg || !hImg) return null;

    if (Array.isArray(face.bbox) && face.bbox.length === 4) {
        const [x1, y1, x2, y2] = face.bbox.map(Number);
        if (x2 > x1 && y2 > y1) {
            return {
                x: clamp01(x1 / wImg),
                y: clamp01(y1 / hImg),
                w: clamp01((x2 - x1) / wImg),
                h: clamp01((y2 - y1) / hImg),
            };
        }
    }
    if (face.bounds && Number.isFinite(face.bounds.width) && face.bounds.width > 0 && face.bounds.height > 0) {
        return {
            x: clamp01(face.bounds.x / wImg),
            y: clamp01(face.bounds.y / hImg),
            w: clamp01(face.bounds.width / wImg),
            h: clamp01(face.bounds.height / hImg),
        };
    }
    return null;
}

export function extractLocatableFaces(result) {
    if (!result) return [];
    const imageSize = result.imageSize || result.image_size || null;
    const out = [];
    const inspected = Array.isArray(result.faces) ? result.faces : [];
    for (let i = 0; i < inspected.length; i += 1) {
        const face = inspected[i];
        const box = boxFromFace(face, imageSize);
        if (!box) continue;
        const fixedIndex = Number.isInteger(face.index) && face.index > 0 ? face.index : i + 1;
        const closed = face.eye_state === 'closed' || Boolean(face.is_blink);
        const uncertain = !closed && face.eye_state === 'uncertain';
        const open = !closed && !uncertain && face.eye_state === 'open';
        out.push({
            key: `inspected-${fixedIndex}-${i}`,
            fixedIndex,
            kind: 'inspected',
            box,
            centerX: box.x + box.w / 2,
            centerY: box.y + box.h / 2,
            size: Math.sqrt(box.w * box.h),
            eyeState: closed ? 'closed' : open ? 'open' : 'uncertain',
            closed,
            open,
            uncertain,
            soft: Boolean(face.is_blur),
            laplacian: Number.isFinite(face.laplacian) ? face.laplacian : null,
            face,
        });
    }
    const uninspected = Array.isArray(result.uninspectedFaces)
        ? result.uninspectedFaces
        : (Array.isArray(result.uninspected_faces) ? result.uninspected_faces : []);
    for (let i = 0; i < uninspected.length; i += 1) {
        const face = uninspected[i];
        const box = boxFromFace(face, imageSize);
        if (!box) continue;
        const fixedIndex = Number.isInteger(face.index) && face.index > 0 ? face.index : inspected.length + i + 1;
        out.push({
            key: `uninspected-${fixedIndex}-${i}`,
            fixedIndex,
            kind: 'uninspected',
            box,
            centerX: box.x + box.w / 2,
            centerY: box.y + box.h / 2,
            size: Math.sqrt(box.w * box.h),
            eyeState: 'uninspected',
            closed: false,
            open: false,
            uncertain: false,
            soft: false,
            laplacian: null,
            face,
        });
    }
    return out.sort((a, b) => a.fixedIndex - b.fixedIndex);
}

function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function estimateGlobalShift(anchorFaces, targetFaces) {
    if (!anchorFaces?.length || !targetFaces?.length) return { dx: 0, dy: 0 };
    if (anchorFaces.length < 2 || targetFaces.length < 2) return { dx: 0, dy: 0 };
    const dxs = [];
    const dys = [];
    for (const a of anchorFaces) {
        let best = null;
        let bestDist = Infinity;
        for (const t of targetFaces) {
            const dist = Math.hypot(t.centerX - a.centerX, t.centerY - a.centerY);
            const scaleRatio = Math.max(t.size / Math.max(a.size, 0.01), a.size / Math.max(t.size, 0.01));
            if (dist < bestDist && dist <= 0.14 && scaleRatio <= 1.7) {
                bestDist = dist;
                best = t;
            }
        }
        if (best) {
            dxs.push(best.centerX - a.centerX);
            dys.push(best.centerY - a.centerY);
        }
    }
    if (dxs.length < 2) return { dx: 0, dy: 0 };
    return { dx: median(dxs), dy: median(dys) };
}

function boxIoU(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w);
    const y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (inter <= 0) return 0;
    const union = a.w * a.h + b.w * b.h - inter;
    return union > 0 ? inter / union : 0;
}

function shiftedBox(box, dx, dy) {
    const w = clamp01(box.w);
    const h = clamp01(box.h);
    const x = Math.max(0, Math.min(1 - w, box.x + dx));
    const y = Math.max(0, Math.min(1 - h, box.y + dy));
    return { x, y, w, h };
}

export function buildManualPointBox(pointX, pointY, referenceBox) {
    const w = clamp01(referenceBox?.w || 0.12);
    const h = clamp01(referenceBox?.h || 0.16);
    const x = Math.max(0, Math.min(1 - w, clamp01(pointX) - w / 2));
    const y = Math.max(0, Math.min(1 - h, clamp01(pointY) - h / 2));
    return { x, y, w, h };
}

/**
 * Compute CSS background-size / background-position for a zoomed portrait crop.
 * `paddingFactor` expands the face box symmetrically (e.g. 1.7 = tight face, 2.5 = head & shoulders).
 */
export function computeFaceCropStyle(src, box, paddingFactor = 1.75) {
    if (!src || !box || !(box.w > 0) || !(box.h > 0)) return null;
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const side = Math.min(0.95, Math.max(box.w, box.h) * paddingFactor);
    const w = Math.min(0.98, Math.max(0.06, side));
    const h = Math.min(0.98, Math.max(0.06, side));
    const x = Math.max(0, Math.min(1 - w, cx - w / 2));
    const y = Math.max(0, Math.min(1 - h, cy - h / 2));
    return {
        backgroundImage: `url(${JSON.stringify(src)})`,
        backgroundSize: `${100 / w}% ${100 / h}%`,
        backgroundPosition: `${(100 * x) / (1 - w || 1)}% ${(100 * y) / (1 - h || 1)}%`,
    };
}

function getResult(resultsByFile, fileName) {
    if (!resultsByFile || !fileName) return null;
    return resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
}

export function matchFaceAcrossGroup({
    groupFiles = [],
    anchorFile,
    anchorBox,
    anchorFaceKey = null,
    resultsByFile,
    manualOverrides = {},
}) {
    if (!anchorFile || !anchorBox || !Array.isArray(groupFiles) || !groupFiles.length) return [];

    const anchorResult = getResult(resultsByFile, anchorFile);
    const anchorFaces = extractLocatableFaces(anchorResult);
    const anchorFace = anchorFaces.find((f) => f.key === anchorFaceKey)
        || anchorFaces.find((f) => boxIoU(f.box, anchorBox) > 0.7)
        || null;
    const anchorCenterX = anchorBox.x + anchorBox.w / 2;
    const anchorCenterY = anchorBox.y + anchorBox.h / 2;
    const anchorSize = Math.max(0.04, Math.sqrt(anchorBox.w * anchorBox.h));

    return groupFiles.map((fileName) => {
        const result = getResult(resultsByFile, fileName);
        const targetFaces = extractLocatableFaces(result);

        if (fileName === anchorFile) {
            return {
                fileName,
                isAnchor: true,
                status: 'anchor',
                face: anchorFace,
                box: anchorBox,
                cropBox: anchorBox,
                confidence: 1,
                candidates: targetFaces,
                note: '当前锚点帧',
            };
        }

        // Honor explicit photographer manual location first.
        const manual = manualOverrides?.[fileName];
        if (manual) {
            if (manual.faceKey) {
                const picked = targetFaces.find((f) => f.key === manual.faceKey) || null;
                if (picked) {
                    return {
                        fileName,
                        isAnchor: false,
                        status: 'manual',
                        face: picked,
                        box: picked.box,
                        cropBox: picked.box,
                        confidence: 1,
                        candidates: targetFaces,
                        note: `已手动对应 #${String(picked.fixedIndex).padStart(2, '0')}`,
                    };
                }
            }
            if (manual.box && manual.box.w > 0 && manual.box.h > 0) {
                return {
                    fileName,
                    isAnchor: false,
                    status: 'manual',
                    face: null,
                    box: manual.box,
                    cropBox: manual.box,
                    confidence: 1,
                    candidates: targetFaces,
                    note: '已手动定位局部区域',
                };
            }
        }

        const { dx, dy } = estimateGlobalShift(anchorFaces, targetFaces);
        const expectedBox = shiftedBox(anchorBox, dx, dy);
        const expectedCx = expectedBox.x + expectedBox.w / 2;
        const expectedCy = expectedBox.y + expectedBox.h / 2;

        if (!targetFaces.length) {
            return {
                fileName,
                isAnchor: false,
                status: 'unmatched',
                face: null,
                box: null,
                cropBox: expectedBox,
                confidence: 0,
                candidates: [],
                note: '该帧未检出人脸（可能遮挡或转身），可手动定位',
            };
        }

        const scored = targetFaces.map((candidate) => {
            const normDist = Math.hypot(candidate.centerX - expectedCx, candidate.centerY - expectedCy) / anchorSize;
            const scaleRatio = Math.max(candidate.size / anchorSize, anchorSize / Math.max(candidate.size, 0.01));
            const iou = boxIoU(expectedBox, candidate.box);
            // Lower cost is better
            const cost = normDist + Math.max(0, scaleRatio - 1) * 0.65 - iou * 0.45;
            return { candidate, normDist, scaleRatio, iou, cost };
        }).sort((a, b) => a.cost - b.cost);

        const best = scored[0];
        const second = scored[1] || null;

        // Reject distant or wildly different-scale detections (occlusion/person left frame).
        if (best.normDist > 1.45 || best.scaleRatio > 2.2) {
            return {
                fileName,
                isAnchor: false,
                status: 'unmatched',
                face: null,
                box: null,
                cropBox: expectedBox,
                confidence: 0,
                candidates: targetFaces,
                note: '附近未找到可靠对应（可能遮挡或大幅移位），请手动定位',
            };
        }

        const crowdedAmbiguity = Boolean(
            second
            && second.normDist <= 1.2
            && (second.cost - best.cost) < 0.32
        );
        const driftAmbiguity = best.normDist > 0.78 || best.scaleRatio > 1.65;

        if (crowdedAmbiguity || driftAmbiguity) {
            return {
                fileName,
                isAnchor: false,
                status: 'ambiguous',
                face: best.candidate,
                box: best.candidate.box,
                cropBox: best.candidate.box,
                confidence: Math.max(0.25, Math.min(0.68, 1 - best.normDist * 0.45)),
                candidates: targetFaces,
                note: crowdedAmbiguity
                    ? '附近有多张相近人脸（可能换位），建议手动确认'
                    : '人物位移较大，对应关系存疑，建议手动确认',
            };
        }

        return {
            fileName,
            isAnchor: false,
            status: 'matched',
            face: best.candidate,
            box: best.candidate.box,
            cropBox: best.candidate.box,
            confidence: Math.max(0.7, Math.min(0.99, 1 - best.normDist * 0.3)),
            candidates: targetFaces,
            note: `自动对应 #${String(best.candidate.fixedIndex).padStart(2, '0')}`,
        };
    });
}
