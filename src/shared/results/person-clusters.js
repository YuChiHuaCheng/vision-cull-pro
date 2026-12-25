/**
 * Project-wide offline person clustering & protagonist identification (v1.7 #2).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 * Guarantees:
 *   - Must-not-link constraint: two faces from the SAME photo can NEVER merge into one person cluster.
 *   - Conservative similarity threshold so distinct guests are not falsely merged.
 *   - Full manual override support: rename, pin/unpin protagonist, merge clusters, exclude a misclassified face.
 */

const DEFAULT_CLUSTER_OPTIONS = Object.freeze({
    similarityThreshold: 0.80,
    sfaceSimilarityThreshold: 0.40, // OpenCV SFace official same-person cosine threshold is >= 0.363
    minFaceConfidence: 0.55,
    minAreaRatio: 0.001,
    minProtagonistPhotos: 3,
    maxAutoProtagonists: 3,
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

export function cosineSimilarity(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return -1;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i += 1) {
        const av = Number(a[i]) || 0;
        const bv = Number(b[i]) || 0;
        dot += av * bv;
        normA += av * av;
        normB += bv * bv;
    }
    if (normA <= 1e-8 || normB <= 1e-8) return -1;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function addWeightedCentroid(centroid, count, vector) {
    const next = new Array(centroid.length);
    let norm = 0;
    for (let i = 0; i < centroid.length; i += 1) {
        const v = (centroid[i] * count + vector[i]) / (count + 1);
        next[i] = v;
        norm += v * v;
    }
    const denom = Math.sqrt(norm) || 1;
    for (let i = 0; i < next.length; i += 1) next[i] /= denom;
    return next;
}

function faceKeyOf(fileName, faceIndex) {
    return `${fileName}#${faceIndex}`;
}

export function normalizePersonOverrides(raw) {
    if (!raw || typeof raw !== 'object') {
        return { names: {}, pinned: {}, mergedInto: {}, excludedFaces: [] };
    }
    return {
        names: raw.names && typeof raw.names === 'object' ? { ...raw.names } : {},
        pinned: raw.pinned && typeof raw.pinned === 'object' ? { ...raw.pinned } : {},
        mergedInto: raw.mergedInto && typeof raw.mergedInto === 'object' ? { ...raw.mergedInto } : {},
        excludedFaces: Array.isArray(raw.excludedFaces)
            ? [...new Set(raw.excludedFaces.filter((k) => typeof k === 'string' && k))]
            : [],
    };
}

function resolveMergeTarget(id, mergedInto) {
    let cursor = id;
    const visited = new Set();
    while (mergedInto[cursor] && !visited.has(cursor)) {
        visited.add(cursor);
        cursor = mergedInto[cursor];
    }
    return cursor;
}

/**
 * Cluster all faces with valid appearance descriptors across the project.
 */
export function clusterProjectFaces(files = [], resultsByFile = null, overrides = {}, rawPersonOverrides = {}, options = {}) {
    const cfg = { ...DEFAULT_CLUSTER_OPTIONS, ...options };
    const personOverrides = normalizePersonOverrides(rawPersonOverrides);
    const excludedSet = new Set(personOverrides.excludedFaces);

    const samples = [];
    let portraitPhotoCount = 0;
    let totalInspectedFaces = 0;

    for (const fileName of files) {
        const res = readResult(resultsByFile, fileName);
        const faces = Array.isArray(res?.faces) ? res.faces : [];
        if (faces.length > 0) portraitPhotoCount += 1;
        totalInspectedFaces += faces.length;

        for (let idx = 0; idx < faces.length; idx += 1) {
            const face = faces[idx];
            if (!Array.isArray(face?.descriptor) || face.descriptor.length < 8) continue;
            const fixedIndex = Number.isInteger(face.index) && face.index > 0 ? face.index : idx + 1;
            const key = faceKeyOf(fileName, fixedIndex);
            if (excludedSet.has(key)) continue;

            const conf = Number(face.face_confidence ?? 0.7);
            const area = Number(face.area_ratio ?? 0.01);
            if (conf < cfg.minFaceConfidence || area < cfg.minAreaRatio) continue;

            const sharpness = Number(face.laplacian ?? 0);
            const eyeBonus = face.eye_state === 'open' ? 200 : face.eye_state === 'closed' ? -150 : 0;
            const repQuality = (area * 5000) + Math.min(300, sharpness) + eyeBonus + conf * 100;

            const descriptorModel = face.descriptor_model === 'sface' || face.descriptor.length === 128
                ? 'sface'
                : 'lab48';
            samples.push({
                key,
                fileName,
                faceIndex: fixedIndex,
                descriptor: face.descriptor,
                descriptorModel,
                box: face.bbox_norm || null,
                eyeState: face.eye_state || 'uncertain',
                areaRatio: area,
                repQuality,
                verdict: resolveVerdictLocal(fileName, resultsByFile, overrides),
            });
        }
    }

    // Sort highest-quality / largest faces first so cluster centroids anchor on clear frontal shots.
    samples.sort((a, b) => b.repQuality - a.repQuality || a.fileName.localeCompare(b.fileName));

    const rawClusters = [];
    for (const sample of samples) {
        const threshold = sample.descriptorModel === 'sface'
            ? cfg.sfaceSimilarityThreshold
            : cfg.similarityThreshold;
        let bestCluster = null;
        let bestSim = -1;
        for (const cluster of rawClusters) {
            // Never mix incompatible embedding spaces or merge two faces from the SAME photo.
            if (cluster.descriptorModel !== sample.descriptorModel || cluster.centroid.length !== sample.descriptor.length) continue;
            if (cluster.photoSet.has(sample.fileName)) continue;
            const sim = cosineSimilarity(cluster.centroid, sample.descriptor);
            if (sim >= threshold && sim > bestSim) {
                bestSim = sim;
                bestCluster = cluster;
            }
        }
        if (bestCluster) {
            bestCluster.centroid = addWeightedCentroid(bestCluster.centroid, bestCluster.members.length, sample.descriptor);
            bestCluster.members.push(sample);
            bestCluster.photoSet.add(sample.fileName);
        } else {
            rawClusters.push({
                seedKey: sample.key,
                descriptorModel: sample.descriptorModel,
                centroid: sample.descriptor.slice(),
                members: [sample],
                photoSet: new Set([sample.fileName]),
            });
        }
    }

    // Assign stable IDs derived from cluster seed (anchor face) so renames/pins survive minor rescans.
    const keyedClusters = rawClusters.map((c) => {
        const bestRep = c.members[0];
        const stableId = `person:${c.seedKey}`;
        return {
            id: stableId,
            members: c.members,
            representative: bestRep,
        };
    });

    // Apply user manual merges (`mergedInto`).
    const mergedMap = new Map();
    for (const cluster of keyedClusters) {
        const targetId = resolveMergeTarget(cluster.id, personOverrides.mergedInto);
        let bucket = mergedMap.get(targetId);
        if (!bucket) {
            bucket = { id: targetId, members: [], sourceIds: new Set() };
            mergedMap.set(targetId, bucket);
        }
        bucket.sourceIds.add(cluster.id);
        for (const m of cluster.members) bucket.members.push(m);
    }

    const clusters = [];
    for (const bucket of mergedMap.values()) {
        // Deduplicate photo list while preserving order
        const photoSet = new Set();
        const photoFiles = [];
        let keepCount = 0;
        let reviewCount = 0;
        let bestRep = bucket.members[0];
        for (const m of bucket.members) {
            if (m.repQuality > bestRep.repQuality) bestRep = m;
            if (!photoSet.has(m.fileName)) {
                photoSet.add(m.fileName);
                photoFiles.push(m.fileName);
                const v = resolveVerdictLocal(m.fileName, resultsByFile, overrides);
                if (v === 'keep') keepCount += 1;
                else if (v === 'review') reviewCount += 1;
            }
        }
        clusters.push({
            id: bucket.id,
            sourceIds: [...bucket.sourceIds],
            photoFiles,
            photoCount: photoFiles.length,
            faceCount: bucket.members.length,
            keepCount,
            reviewCount,
            representative: {
                fileName: bestRep.fileName,
                faceIndex: bestRep.faceIndex,
                box: bestRep.box,
                eyeState: bestRep.eyeState,
            },
            members: bucket.members,
        });
    }

    // Sort by appearance frequency (then keep count, then deterministic ID).
    clusters.sort((a, b) =>
        b.photoCount - a.photoCount
        || b.keepCount - a.keepCount
        || a.id.localeCompare(b.id)
    );

    const autoMinPhotos = Math.max(cfg.minProtagonistPhotos, Math.ceil(portraitPhotoCount * 0.18));
    let autoProtagonistsAssigned = 0;
    const byId = new Map();
    const byPhoto = new Map();
    const protagonistIds = [];
    const protagonistPhotoSet = new Set();

    const finalized = clusters.map((cluster, idx) => {
        const defaultName = `人物 ${idx + 1}`;
        const customName = String(personOverrides.names[cluster.id] || '').trim();
        const pinOverride = personOverrides.pinned[cluster.id];
        let isProtagonist = false;
        let protagonistSource = null;

        if (pinOverride === true) {
            isProtagonist = true;
            protagonistSource = 'manual';
        } else if (pinOverride === false) {
            isProtagonist = false;
            protagonistSource = 'unpinned';
        } else if (cluster.photoCount >= autoMinPhotos && autoProtagonistsAssigned < cfg.maxAutoProtagonists) {
            isProtagonist = true;
            protagonistSource = 'auto';
            autoProtagonistsAssigned += 1;
        }

        const entry = {
            ...cluster,
            defaultName,
            name: customName || defaultName,
            hasCustomName: Boolean(customName),
            isProtagonist,
            protagonistSource,
        };
        byId.set(entry.id, entry);
        if (entry.isProtagonist) {
            protagonistIds.push(entry.id);
            for (const f of entry.photoFiles) protagonistPhotoSet.add(f);
        }
        for (const f of entry.photoFiles) {
            if (!byPhoto.has(f)) byPhoto.set(f, []);
            byPhoto.get(f).push(entry.id);
        }
        return entry;
    });

    return {
        clusters: finalized,
        byId,
        byPhoto,
        protagonistIds,
        protagonistPhotoSet,
        totalIndexedFaces: samples.length,
        totalInspectedFaces,
        portraitPhotoCount,
        hasDescriptors: samples.length > 0,
    };
}
