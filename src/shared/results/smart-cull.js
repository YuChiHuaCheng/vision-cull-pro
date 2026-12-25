/**
 * Smart deliverables pre-fill & protected target-count adjustment (v1.7 #2).
 *
 * Pure standalone ESM module (zero relative imports so Node tests can load directly).
 * Guarantees:
 *   - Pre-filling deliverables from timeline/bursts/people NEVER overwrites existing manual links.
 *   - Adjusting target keep count strictly protects:
 *       1) Manually locked `keep` overrides
 *       2) `primary` pickRole photos
 *       3) Minimum deliverable floors (`minCount`, `requirePrimary`, `requireBackup`)
 *     and NEVER overrides manually locked `reject` overrides when promoting.
 */

function readResult(resultsByFile, fileName) {
    if (!resultsByFile || !fileName) return null;
    return resultsByFile instanceof Map ? resultsByFile.get(fileName) : resultsByFile[fileName];
}

function parseOverrideLocal(override) {
    if (override == null) return null;
    if (typeof override === 'string') return { verdict: override, source: 'manual', locked: true };
    if (typeof override === 'object' && override.verdict) {
        const source = override.source || 'manual';
        const locked = typeof override.locked === 'boolean'
            ? override.locked
            : (source !== 'batch_keep_best' && source !== 'smart_adjust');
        return { verdict: override.verdict, source, locked };
    }
    return null;
}

function resolveVerdictLocal(fileName, resultsByFile, overrides) {
    const parsed = parseOverrideLocal(overrides?.[fileName]);
    if (parsed) return parsed.verdict;
    const res = readResult(resultsByFile, fileName);
    if (!res) return 'unknown';
    if (['keep', 'review', 'reject', 'failed'].includes(res.verdict)) return res.verdict;
    if (res.needsReview || res.needs_review) return 'review';
    if (typeof res.keep === 'boolean') return res.keep ? 'keep' : 'reject';
    return 'unknown';
}

function qualityRank(fileName, resultsByFile, photoMeta) {
    const res = readResult(resultsByFile, fileName);
    const meta = photoMeta?.[fileName] || {};
    let rank = 0;
    if (meta.pickRole === 'primary') rank += 5000;
    else if (meta.pickRole === 'backup') rank += 2500;
    if (meta.flagged) rank += 600;
    rank += (Number(meta.rating) || 0) * 200;
    rank += Number.isFinite(res?.score) ? res.score * 5 : 0;
    const sharp = res?.sharpnessScore ?? res?.sharpness_score;
    if (Number.isFinite(sharp)) rank += Math.min(100, Math.log1p(Math.max(0, sharp)) * 12);
    return rank;
}

/**
 * Suggest deliverable items or candidate links for unlinked deliverables based on
 * detected scene segments, burst groups, and recurring protagonists.
 */
export function suggestDeliverablesFromTimeline({
    segments = [],
    burstGroups = [],
    personIndex = null,
    existingDeliverables = [],
} = {}) {
    const suggestions = [];
    const usedSegmentIds = new Set();

    const unlinkedExisting = (existingDeliverables || []).filter(
        (d) => !Array.isArray(d.photoFiles) || d.photoFiles.length === 0
    );

    const findBestSegment = (predicate) => segments.find((s) => !usedSegmentIds.has(s.id) && predicate(s)) || null;

    // 1. Try to pre-fill existing unlinked deliverables first (respecting user-defined checklist).
    for (const deliv of unlinkedExisting) {
        const title = String(deliv.title || '');
        let matchedFiles = [];
        let reason = '';

        if (/合影|大合照|全家福|父母/.test(title)) {
            const seg = findBestSegment((s) => s.inferredKind === 'large_group' || s.inferredKind === 'group' || s.maxFaces >= 3);
            if (seg) {
                usedSegmentIds.add(seg.id);
                matchedFiles = seg.files.slice();
                reason = `匹配「${seg.title}」（${seg.timeRangeLabel} · 最多 ${seg.maxFaces} 人）`;
            }
        } else if (/主角|主讲|新娘|新郎|特写|戒指/.test(title)) {
            const topProtagId = personIndex?.protagonistIds?.[0];
            const topProtag = topProtagId ? personIndex.byId?.get?.(topProtagId) : null;
            if (topProtag && topProtag.photoFiles.length >= deliv.minCount) {
                matchedFiles = topProtag.photoFiles.slice();
                reason = `匹配主角「${topProtag.name}」（共 ${topProtag.photoCount} 张）`;
            } else {
                const seg = findBestSegment((s) => s.inferredKind === 'portrait' || s.inferredKind === 'action');
                if (seg) {
                    usedSegmentIds.add(seg.id);
                    matchedFiles = seg.files.slice();
                    reason = `匹配「${seg.title}」（${seg.timeRangeLabel}）`;
                }
            }
        } else {
            const seg = findBestSegment((s) => s.photoCount >= Math.max(2, deliv.minCount));
            if (seg) {
                usedSegmentIds.add(seg.id);
                matchedFiles = seg.files.slice();
                reason = `按时间顺序建议关联「${seg.title}」（${seg.timeRangeLabel}）`;
            }
        }

        if (matchedFiles.length > 0) {
            suggestions.push({
                id: `sug-link-${deliv.id}`,
                action: 'link_existing',
                targetDeliverableId: deliv.id,
                title: deliv.title,
                minCount: deliv.minCount,
                requirePrimary: Boolean(deliv.requirePrimary),
                requireBackup: Boolean(deliv.requireBackup),
                teaserPromised: Boolean(deliv.teaserPromised),
                photoFiles: matchedFiles,
                reason,
            });
        }
    }

    // 2. Propose new deliverable items from remaining prominent scenes / protagonists / dense bursts.
    const existingTitles = new Set((existingDeliverables || []).map((d) => String(d.title || '').trim()));
    for (const seg of segments) {
        if (suggestions.length >= 6) break;
        if (usedSegmentIds.has(seg.id)) continue;
        if (seg.photoCount < 2) continue;

        const isGroup = seg.inferredKind === 'large_group' || seg.inferredKind === 'group';
        const title = isGroup
            ? `${seg.inferredLabel}（${seg.timeRangeLabel}）`
            : `${seg.title}（${seg.timeRangeLabel}）`;
        if (existingTitles.has(title)) continue;

        usedSegmentIds.add(seg.id);
        suggestions.push({
            id: `sug-new-${seg.id}`,
            action: 'create_new',
            targetDeliverableId: null,
            title,
            minCount: isGroup ? Math.min(2, seg.photoCount) : Math.min(3, Math.max(1, Math.round(seg.photoCount * 0.25))),
            requirePrimary: isGroup,
            requireBackup: seg.inferredKind === 'large_group',
            teaserPromised: isGroup || seg.index <= 2,
            photoFiles: seg.files.slice(),
            reason: isGroup
                ? `检测到 ${seg.maxFaces} 人合影片段（${seg.photoCount} 张）`
                : `时间分段共 ${seg.photoCount} 张${seg.burstCount ? ` · 含 ${seg.burstCount} 组连拍` : ''}`,
        });
    }

    // 3. Add a protagonist deliverable if we still have room and a clear recurring protagonist exists.
    if (suggestions.length < 6 && personIndex?.protagonistIds?.length) {
        const protag = personIndex.byId?.get?.(personIndex.protagonistIds[0]);
        if (protag && protag.photoFiles.length >= 3) {
            const title = `${protag.name}重点镜头`;
            if (!existingTitles.has(title) && !suggestions.some((s) => s.title === title)) {
                suggestions.push({
                    id: `sug-person-${protag.id}`,
                    action: 'create_new',
                    targetDeliverableId: null,
                    title,
                    minCount: Math.min(3, protag.photoCount),
                    requirePrimary: true,
                    requireBackup: false,
                    teaserPromised: true,
                    photoFiles: protag.photoFiles.slice(),
                    reason: `高频出镜主角（${protag.photoCount} 张）`,
                });
            }
        }
    }

    // 4. Fallback: if no segments yielded suggestions (e.g. tiny batch), propose from top burst group.
    if (!suggestions.length && burstGroups.length) {
        const topBurst = burstGroups[0];
        suggestions.push({
            id: `sug-burst-${topBurst.id}`,
            action: 'create_new',
            targetDeliverableId: null,
            title: '重点连拍精选',
            minCount: 1,
            requirePrimary: true,
            requireBackup: false,
            teaserPromised: true,
            photoFiles: topBurst.files.slice(),
            reason: `来自重点连拍组（共 ${topBurst.size} 张）`,
        });
    }

    return suggestions;
}

/**
 * Plan a protected target keep-count adjustment for a scope (scene / person / folder / project).
 * Strictly enforces manual overrides and deliverable minimum floors before reducing any keepers.
 */
export function planProtectedTargetAdjustment({
    scopeFiles = [],
    targetKeepCount = 0,
    resultsByFile = null,
    overrides = {},
    photoMeta = {},
    deliverables = [],
    pairByFile = null,
    demoteTo = 'review', // 'review' | 'reject'
    updatedAt = new Date().toISOString(),
} = {}) {
    const uniqueScope = [...new Set(scopeFiles.filter((f) => typeof f === 'string' && f))];
    const scopeSet = new Set(uniqueScope);
    const requestedTarget = Math.max(0, Math.min(uniqueScope.length, Math.round(Number(targetKeepCount) || 0)));

    const currentKeepers = [];
    const promotableReview = [];
    const promotableReject = [];
    const manuallyLockedReject = new Set();

    for (const fileName of uniqueScope) {
        const verdict = resolveVerdictLocal(fileName, resultsByFile, overrides);
        const parsed = parseOverrideLocal(overrides?.[fileName]);
        if (verdict === 'keep') {
            currentKeepers.push(fileName);
        } else if (verdict === 'review') {
            if (!(parsed?.locked && parsed.verdict !== 'keep')) {
                promotableReview.push(fileName);
            }
        } else if (verdict === 'reject') {
            if (parsed?.locked) manuallyLockedReject.add(fileName);
            else promotableReject.push(fileName);
        }
    }

    const keeperSet = new Set(currentKeepers);

    // Tier 1A: Manually locked keepers & Primary picks
    const protectedManual = new Set();
    const protectedPrimary = new Set();
    for (const fileName of currentKeepers) {
        const parsed = parseOverrideLocal(overrides?.[fileName]);
        if (parsed?.locked && parsed.verdict === 'keep') {
            protectedManual.add(fileName);
        }
        if (photoMeta?.[fileName]?.pickRole === 'primary') {
            protectedPrimary.add(fileName);
        }
    }

    // Tier 1B: Deliverable minimum requirements (minCount, requirePrimary, requireBackup)
    const protectedDeliverable = new Set();
    const resolveScopeMember = (fileName) => {
        if (scopeSet.has(fileName)) return fileName;
        const pair = pairByFile?.get?.(fileName);
        if (!pair) return null;
        return pair.files.find((m) => scopeSet.has(m)) || null;
    };

    for (const deliv of (Array.isArray(deliverables) ? deliverables : [])) {
        const linked = Array.isArray(deliv?.photoFiles) ? deliv.photoFiles : [];
        if (!linked.length) continue;

        const inScopeKeepers = [];
        let outsideKeptCount = 0;
        let hasOutsidePrimary = false;
        let hasOutsideBackup = false;
        const seenUnits = new Set();

        for (const f of linked) {
            const pair = pairByFile?.get?.(f);
            const unitId = pair ? pair.id : `file:${f}`;
            if (seenUnits.has(unitId)) continue;
            seenUnits.add(unitId);

            const scopedFile = resolveScopeMember(f);
            if (scopedFile) {
                if (keeperSet.has(scopedFile)) inScopeKeepers.push(scopedFile);
            } else {
                const members = pair ? pair.files : [f];
                const isKeptOutside = members.some((m) => resolveVerdictLocal(m, resultsByFile, overrides) === 'keep');
                if (isKeptOutside) {
                    outsideKeptCount += 1;
                    if (members.some((m) => photoMeta?.[m]?.pickRole === 'primary')) hasOutsidePrimary = true;
                    if (members.some((m) => photoMeta?.[m]?.pickRole === 'backup')) hasOutsideBackup = true;
                }
            }
        }

        if (!inScopeKeepers.length) continue;

        // Protect highest-ranked keepers inside this deliverable up to its required minimum.
        const rankedDelivKeepers = inScopeKeepers.slice().sort(
            (a, b) => qualityRank(b, resultsByFile, photoMeta) - qualityRank(a, resultsByFile, photoMeta)
        );
        const alreadyProtectedHere = new Set(
            rankedDelivKeepers.filter((f) => protectedManual.has(f) || protectedPrimary.has(f) || protectedDeliverable.has(f))
        );

        // Protect at least one primary/backup if required and not satisfied outside scope.
        if (deliv.requirePrimary && !hasOutsidePrimary) {
            const pri = rankedDelivKeepers.find((f) => photoMeta?.[f]?.pickRole === 'primary');
            if (pri) {
                protectedDeliverable.add(pri);
                alreadyProtectedHere.add(pri);
            }
        }
        if (deliv.requireBackup && !hasOutsideBackup) {
            const bak = rankedDelivKeepers.find((f) => photoMeta?.[f]?.pickRole === 'backup');
            if (bak) {
                protectedDeliverable.add(bak);
                alreadyProtectedHere.add(bak);
            }
        }

        const requiredFromScope = Math.max(0, (Number(deliv.minCount) || 1) - outsideKeptCount);
        for (const f of rankedDelivKeepers) {
            if (alreadyProtectedHere.size >= requiredFromScope) break;
            if (!alreadyProtectedHere.has(f)) {
                protectedDeliverable.add(f);
                alreadyProtectedHere.add(f);
            }
        }
    }

    const protectedAll = new Set([...protectedManual, ...protectedPrimary, ...protectedDeliverable]);
    const adjustableKeepers = currentKeepers
        .filter((f) => !protectedAll.has(f))
        .sort((a, b) => qualityRank(a, resultsByFile, photoMeta) - qualityRank(b, resultsByFile, photoMeta)); // lowest ranked demoted first

    const promoteFiles = [];
    const demoteFiles = [];
    let clampedByProtection = false;

    if (requestedTarget < currentKeepers.length) {
        const desiredDrop = currentKeepers.length - requestedTarget;
        const actualDrop = Math.min(desiredDrop, adjustableKeepers.length);
        if (actualDrop < desiredDrop) clampedByProtection = true;
        for (let i = 0; i < actualDrop; i += 1) {
            demoteFiles.push(adjustableKeepers[i]);
        }
    } else if (requestedTarget > currentKeepers.length) {
        const desiredAdd = requestedTarget - currentKeepers.length;
        const rankedCandidates = [
            ...promotableReview.sort((a, b) => qualityRank(b, resultsByFile, photoMeta) - qualityRank(a, resultsByFile, photoMeta)),
            ...promotableReject.sort((a, b) => qualityRank(b, resultsByFile, photoMeta) - qualityRank(a, resultsByFile, photoMeta)),
        ];
        const actualAdd = Math.min(desiredAdd, rankedCandidates.length);
        if (actualAdd < desiredAdd) clampedByProtection = true;
        for (let i = 0; i < actualAdd; i += 1) {
            promoteFiles.push(rankedCandidates[i]);
        }
    }

    const effectiveTargetCount = currentKeepers.length - demoteFiles.length + promoteFiles.length;
    const nextOverrides = { ...overrides };
    const changedFiles = [];
    const targetDemoteVerdict = demoteTo === 'reject' ? 'reject' : 'review';

    for (const fileName of demoteFiles) {
        const prevOverride = Object.hasOwn(overrides, fileName) ? overrides[fileName] : undefined;
        const nextOverride = { verdict: targetDemoteVerdict, source: 'smart_adjust', locked: false, updatedAt };
        nextOverrides[fileName] = nextOverride;
        changedFiles.push({ fileName, prevOverride, nextOverride });
    }
    for (const fileName of promoteFiles) {
        const prevOverride = Object.hasOwn(overrides, fileName) ? overrides[fileName] : undefined;
        const nextOverride = { verdict: 'keep', source: 'smart_adjust', locked: false, updatedAt };
        nextOverrides[fileName] = nextOverride;
        changedFiles.push({ fileName, prevOverride, nextOverride });
    }

    const parts = [];
    if (demoteFiles.length) parts.push(`调减 ${demoteFiles.length} 张至${targetDemoteVerdict === 'reject' ? '淘汰' : '待定'}`);
    if (promoteFiles.length) parts.push(`补选 ${promoteFiles.length} 张为保留`);
    if (clampedByProtection && requestedTarget < currentKeepers.length) {
        parts.push(`已保护 ${protectedAll.size} 张底线照片，最低可降至 ${effectiveTargetCount} 张`);
    } else if (clampedByProtection && requestedTarget > currentKeepers.length) {
        parts.push(`受限于 ${manuallyLockedReject.size} 张人工锁定淘汰或候选不足，最高可增至 ${effectiveTargetCount} 张`);
    }
    if (!parts.length) parts.push('当前保留张数已满足目标，无需调整');

    return {
        scopeCount: uniqueScope.length,
        currentKeepCount: currentKeepers.length,
        targetKeepCount: requestedTarget,
        effectiveTargetCount,
        clampedByProtection,
        protectedFloorCount: protectedAll.size,
        protectedManualCount: protectedManual.size,
        protectedPrimaryCount: protectedPrimary.size,
        protectedDeliverableCount: protectedDeliverable.size,
        manuallyLockedRejectCount: manuallyLockedReject.size,
        protectedFiles: [...protectedAll],
        promoteFiles,
        demoteFiles,
        nextOverrides,
        changedFiles,
        summaryText: parts.join(' · '),
    };
}
