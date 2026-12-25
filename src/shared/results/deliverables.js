/**
 * Deliverables / Shot-list checklist engine (v1.6 #2).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 * Tracks must-deliver event items using stable relative photo paths (`photoFiles`),
 * evaluates completeness across 5 distinct states:
 *   - 'unlinked'     : no photos linked yet
 *   - 'no_keep'      : linked photos exist, but none are kept
 *   - 'insufficient' : kept count < minCount, or required primary/backup missing
 *   - 'not_in_batch' : satisfied in project, but current export batch omits required frames
 *   - 'ready'        : satisfied (and tracks copiedCount separately from keptCount)
 */

export const DELIVERABLE_STATUS = Object.freeze({
    UNLINKED: 'unlinked',
    NO_KEEP: 'no_keep',
    INSUFFICIENT: 'insufficient',
    NOT_IN_BATCH: 'not_in_batch',
    READY: 'ready',
});

export const DELIVERABLE_PRESETS = Object.freeze({
    wedding: [
        { title: '双方父母合影', minCount: 2, requirePrimary: true, requireBackup: false, teaserPromised: true },
        { title: '交换戒指特写', minCount: 2, requirePrimary: true, requireBackup: false, teaserPromised: true },
        { title: '仪式主舞台全景', minCount: 2, requirePrimary: false, requireBackup: false, teaserPromised: true },
        { title: '主桌敬酒合影', minCount: 2, requirePrimary: false, requireBackup: false, teaserPromised: false },
    ],
    event: [
        { title: '主讲人关键镜头', minCount: 2, requirePrimary: true, requireBackup: false, teaserPromised: true },
        { title: '全场大合影', minCount: 1, requirePrimary: true, requireBackup: true, teaserPromised: true },
        { title: '颁奖与签约瞬间', minCount: 2, requirePrimary: false, requireBackup: false, teaserPromised: true },
        { title: '嘉宾互动花絮', minCount: 3, requirePrimary: false, requireBackup: false, teaserPromised: false },
    ],
});

export function normalizeDeliverable(raw, fallbackIndex = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title || '').trim();
    if (!title) return null;
    const id = typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `deliv-${fallbackIndex + 1}-${title.slice(0, 12)}`;
    const minCount = Number.isInteger(Number(raw.minCount)) && Number(raw.minCount) >= 1
        ? Math.min(99, Math.max(1, Math.trunc(Number(raw.minCount))))
        : 1;
    const dedup = (arr) => [...new Set((Array.isArray(arr) ? arr : []).filter((f) => typeof f === 'string' && f.trim()))];
    return {
        id,
        title,
        minCount,
        requirePrimary: Boolean(raw.requirePrimary),
        requireBackup: Boolean(raw.requireBackup),
        teaserPromised: Boolean(raw.teaserPromised),
        photoFiles: dedup(raw.photoFiles),
        exportedFiles: dedup(raw.exportedFiles),
        createdAt: raw.createdAt || null,
        updatedAt: raw.updatedAt || null,
    };
}

export function normalizeDeliverablesList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
        const item = normalizeDeliverable(list[i], i);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
    }
    return out;
}

export function createDeliverableItem({
    title,
    minCount = 1,
    requirePrimary = false,
    requireBackup = false,
    teaserPromised = false,
    photoFiles = [],
} = {}) {
    const now = new Date().toISOString();
    return normalizeDeliverable({
        id: `deliv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        minCount,
        requirePrimary,
        requireBackup,
        teaserPromised,
        photoFiles,
        exportedFiles: [],
        createdAt: now,
        updatedAt: now,
    });
}

export function linkPhotosToDeliverable(item, filesToAdd = []) {
    if (!item) return item;
    const merged = [...new Set([...(item.photoFiles || []), ...filesToAdd.filter((f) => typeof f === 'string' && f)])];
    return {
        ...item,
        photoFiles: merged,
        updatedAt: new Date().toISOString(),
    };
}

export function unlinkPhotoFromDeliverable(item, fileName) {
    if (!item || !fileName) return item;
    return {
        ...item,
        photoFiles: (item.photoFiles || []).filter((f) => f !== fileName),
        updatedAt: new Date().toISOString(),
    };
}

export function recordCopiedPhotosOnDeliverables(deliverables = [], copiedPrimaryFiles = []) {
    const copiedSet = new Set((copiedPrimaryFiles || []).filter((f) => typeof f === 'string' && f));
    if (!copiedSet.size || !Array.isArray(deliverables) || !deliverables.length) return deliverables;
    let changed = false;
    const next = deliverables.map((item) => {
        const matched = (item.photoFiles || []).filter((f) => copiedSet.has(f));
        if (!matched.length) return item;
        const prevSet = new Set(item.exportedFiles || []);
        let itemChanged = false;
        for (const f of matched) {
            if (!prevSet.has(f)) {
                prevSet.add(f);
                itemChanged = true;
            }
        }
        if (!itemChanged) return item;
        changed = true;
        return { ...item, exportedFiles: [...prevSet], updatedAt: new Date().toISOString() };
    });
    return changed ? next : deliverables;
}

function resolveVerdictLocal(fileName, resultsByFile, overrides) {
    const ov = overrides?.[fileName];
    if (typeof ov === 'string') return ov;
    if (ov && typeof ov === 'object' && ov.verdict) return ov.verdict;
    const res = resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile?.[fileName];
    if (!res) return 'unknown';
    if (['keep', 'review', 'reject', 'failed'].includes(res.verdict)) return res.verdict;
    if (res.needsReview || res.needs_review) return 'review';
    if (typeof res.keep === 'boolean') return res.keep ? 'keep' : 'reject';
    return 'unknown';
}

function getPickRole(photoMeta, fileName) {
    const role = photoMeta?.[fileName]?.pickRole;
    return role === 'primary' || role === 'backup' ? role : null;
}

export function evaluateDeliverable(item, {
    photoSet = null,
    resultsByFile = null,
    overrides = {},
    photoMeta = {},
    batchSet = null,
    pairByFile = null,
} = {}) {
    // Expand linked references across same-directory RAW+JPG pairs so switching format
    // or collapsing pairs never breaks deliverable associations, while counting each pair ONCE.
    const rawLinked = photoSet
        ? (item.photoFiles || []).filter((f) => {
            if (photoSet.has(f)) return true;
            const pair = pairByFile?.get(f);
            return Boolean(pair && pair.files.some((m) => photoSet.has(m)));
        })
        : [...(item.photoFiles || [])];

    const seenUnits = new Set();
    const units = [];
    for (const fileName of rawLinked) {
        const pair = pairByFile?.get(fileName) || null;
        const unitId = pair ? pair.id : `file:${fileName}`;
        if (seenUnits.has(unitId)) continue;
        seenUnits.add(unitId);
        const members = pair
            ? pair.files.filter((m) => !photoSet || photoSet.has(m))
            : [fileName];
        const displayFile = (pair && members.includes(pair.representative))
            ? pair.representative
            : (members[0] || fileName);
        units.push({ unitId, displayFile, members });
    }

    const linkedFiles = units.map((u) => u.displayFile);
    const exportedSet = new Set(item.exportedFiles || []);

    const keptFiles = [];
    const primaryFiles = [];
    const backupFiles = [];
    const copiedFiles = [];
    const inBatchFiles = batchSet ? [] : null;
    const inBatchPrimary = [];
    const inBatchBackup = [];

    for (const unit of units) {
        const isKept = unit.members.some((m) => resolveVerdictLocal(m, resultsByFile, overrides) === 'keep');
        if (!isKept) continue;
        keptFiles.push(unit.displayFile);

        const isPrimary = unit.members.some((m) => getPickRole(photoMeta, m) === 'primary');
        const isBackup = !isPrimary && unit.members.some((m) => getPickRole(photoMeta, m) === 'backup');
        if (isPrimary) primaryFiles.push(unit.displayFile);
        else if (isBackup) backupFiles.push(unit.displayFile);

        if (unit.members.some((m) => exportedSet.has(m))) {
            copiedFiles.push(unit.displayFile);
        }

        if (batchSet && unit.members.some((m) => batchSet.has(m))) {
            inBatchFiles.push(unit.displayFile);
            if (isPrimary) inBatchPrimary.push(unit.displayFile);
            else if (isBackup) inBatchBackup.push(unit.displayFile);
        }
    }

    let status = DELIVERABLE_STATUS.READY;
    let statusLabel = '已就绪';
    let detail = `已保留 ${keptFiles.length}/${item.minCount} 张`;

    if (linkedFiles.length === 0) {
        status = DELIVERABLE_STATUS.UNLINKED;
        statusLabel = '未关联';
        detail = `尚未关联照片（需至少 ${item.minCount} 张）`;
    } else if (keptFiles.length === 0) {
        status = DELIVERABLE_STATUS.NO_KEEP;
        statusLabel = '无保留';
        detail = `已关联 ${linkedFiles.length} 张，但暂无保留照片`;
    } else {
        const missingReasons = [];
        if (keptFiles.length < item.minCount) {
            missingReasons.push(`已保留 ${keptFiles.length}/${item.minCount} 张`);
        }
        if (item.requirePrimary && primaryFiles.length === 0) {
            missingReasons.push('缺主选');
        }
        if (item.requireBackup && backupFiles.length === 0) {
            missingReasons.push('缺备选');
        }

        if (missingReasons.length > 0) {
            status = DELIVERABLE_STATUS.INSUFFICIENT;
            statusLabel = '数量/主备不足';
            detail = missingReasons.join(' · ');
        } else if (batchSet) {
            const batchMissing = [];
            if (inBatchFiles.length < item.minCount) {
                batchMissing.push(`本批仅带出 ${inBatchFiles.length}/${item.minCount} 张`);
            }
            if (item.requirePrimary && inBatchPrimary.length === 0) {
                batchMissing.push('本批未带出主选');
            }
            if (item.requireBackup && inBatchBackup.length === 0) {
                batchMissing.push('本批未带出备选');
            }
            if (batchMissing.length > 0) {
                status = DELIVERABLE_STATUS.NOT_IN_BATCH;
                statusLabel = '本批未带出';
                detail = `项目已有 ${keptFiles.length} 张保留，但${batchMissing.join('、')}`;
            }
        }
    }

    const firstTargetFile = keptFiles[0] || linkedFiles[0] || null;
    const omittedKeptFile = batchSet ? (keptFiles.find((f) => !(inBatchFiles || []).includes(f)) || null) : null;

    return {
        item,
        status,
        statusLabel,
        detail,
        linkedFiles,
        keptFiles,
        primaryFiles,
        backupFiles,
        copiedFiles,
        inBatchFiles: inBatchFiles || [],
        isGap: status !== DELIVERABLE_STATUS.READY,
        jumpFile: omittedKeptFile || firstTargetFile,
    };
}

export function evaluateDeliverables(deliverables = [], {
    photos = null,
    resultsByFile = null,
    overrides = {},
    photoMeta = {},
    batchFiles = null,
    checkScope = 'all', // 'all' | 'teaser'
    pairByFile = null,
} = {}) {
    const normalized = normalizeDeliverablesList(deliverables);
    const scoped = checkScope === 'teaser'
        ? normalized.filter((item) => item.teaserPromised)
        : normalized;

    const photoSet = Array.isArray(photos) ? new Set(photos) : null;
    const batchSet = Array.isArray(batchFiles) ? new Set(batchFiles) : null;

    const entries = scoped.map((item) => evaluateDeliverable(item, {
        photoSet,
        resultsByFile,
        overrides,
        photoMeta,
        batchSet,
        pairByFile,
    }));

    const gaps = entries.filter((entry) => entry.isGap);
    const counts = {
        total: entries.length,
        ready: entries.length - gaps.length,
        gaps: gaps.length,
        unlinked: entries.filter((e) => e.status === DELIVERABLE_STATUS.UNLINKED).length,
        noKeep: entries.filter((e) => e.status === DELIVERABLE_STATUS.NO_KEEP).length,
        insufficient: entries.filter((e) => e.status === DELIVERABLE_STATUS.INSUFFICIENT).length,
        notInBatch: entries.filter((e) => e.status === DELIVERABLE_STATUS.NOT_IN_BATCH).length,
        copiedDone: entries.filter((e) => e.copiedFiles.length >= e.item.minCount).length,
    };

    return { entries, gaps, counts, checkScope };
}
