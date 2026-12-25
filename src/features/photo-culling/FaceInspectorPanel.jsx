import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AlertTriangle, FolderOpen, Layers, Loader2, RefreshCw, ScanFace, Search, Square } from 'lucide-react';
import { getFaceNormBox } from '../../shared/results/photo-results';
import { DUR_VIEW, EASE_ENTER, playFlip, prefersReducedMotion } from '../../shared/motion/motion';

const LIMITATION_COPY = {
    small_faces: '存在小尺寸人脸，建议放大查看后排',
    low_resolution_preview: '当前预览分辨率较低，细节判断受限',
    embedded_preview: '当前为 RAW 内嵌预览',
    face_mesh_unavailable: '眼部细查引擎暂不可用',
};

export function buildOrderedFaceEntries(faceSummary, imageSize, tab = 'attention') {
    if (!faceSummary) return [];
    const inspected = (faceSummary.faces || []).map((face, idx) => {
        const fixedIndex = Number.isInteger(face.index) && face.index > 0 ? face.index : idx + 1;
        const closed = face.eye_state === 'closed' || face.is_blink;
        const soft = Boolean(face.is_blur);
        const uncertain = !closed && face.eye_state === 'uncertain';
        const open = !closed && !uncertain && face.eye_state === 'open';
        const needsAttention = closed || soft || uncertain;
        const tier = closed || soft ? 0 : uncertain ? 1 : 3;
        return {
            key: `inspected-${fixedIndex}-${idx}`,
            kind: 'inspected',
            fixedIndex,
            face,
            box: getFaceNormBox(face, imageSize),
            closed,
            soft,
            uncertain,
            open,
            needsAttention,
            tier,
        };
    });

    const uninspectedLocatable = [];
    let unlocatableCount = 0;
    const rawUninspected = faceSummary.uninspectedFaces || [];
    for (let i = 0; i < rawUninspected.length; i++) {
        const face = rawUninspected[i];
        const fixedIndex = Number.isInteger(face.index) && face.index > 0
            ? face.index
            : inspected.length + i + 1;
        const box = getFaceNormBox(face, imageSize);
        if (box) {
            uninspectedLocatable.push({
                key: `uninspected-${fixedIndex}-${i}`,
                kind: 'uninspected',
                fixedIndex,
                face,
                box,
                closed: false,
                soft: false,
                uncertain: false,
                open: false,
                needsAttention: true,
                tier: 2,
            });
        } else {
            unlocatableCount++;
        }
    }
    const missingUninspectedObjects = Math.max(0, (faceSummary.uninspectedCount || 0) - rawUninspected.length);
    unlocatableCount += missingUninspectedObjects;

    const all = [...inspected, ...uninspectedLocatable].sort((a, b) => a.fixedIndex - b.fixedIndex);
    const attention = [...inspected.filter((item) => item.needsAttention), ...uninspectedLocatable]
        .sort((a, b) => (a.tier - b.tier) || (a.fixedIndex - b.fixedIndex));

    return {
        entries: tab === 'attention' ? attention : all,
        allEntries: all,
        attentionEntries: attention,
        unlocatableCount,
    };
}

export default function FaceInspectorPanel({
    sectionRef,
    activePhoto,
    result,
    faceSummary,
    src,
    imageSize,
    activeTab,
    onChangeTab,
    selectedKey,
    onFocusEntry,
    onResetZoom,
    onLocateOriginal,
    onRescanProject,
    groupUninspectedFiles = [],
    groupUninspectedFacesTotal = 0,
    isDeepInspecting = false,
    deepInspectingFiles = [],
    deepInspectCompletedFiles = [],
    onInspectRemainingFaces,
    onCancelDeepInspect,
    isScanning,
    faceScreenRects = null,
    canCrossFrame = false,
    groupSize = 0,
    onOpenCrossFrameFace,
}) {
    const { entries, unlocatableCount } = useMemo(
        () => buildOrderedFaceEntries(faceSummary, imageSize, activeTab),
        [faceSummary, imageSize, activeTab]
    );

    const cardRefs = useRef(new Map());
    const cardAnimsRef = useRef([]);
    const animatedPhotoRef = useRef(null);

    // Cancel any active fly-in animations immediately on photo switch (zero queuing).
    useEffect(() => {
        for (const anim of cardAnimsRef.current) {
            try { anim?.cancel(); } catch {}
        }
        cardAnimsRef.current = [];
        if (animatedPhotoRef.current !== activePhoto) {
            animatedPhotoRef.current = null;
        }
    }, [activePhoto]);

    // Shared-element fly-in from photo face rects -> right panel cards (200ms, stagger 30ms, max 8 cards).
    useLayoutEffect(() => {
        if (!activePhoto || !entries.length) return;
        if (!faceScreenRects || faceScreenRects.photo !== activePhoto) return;
        if (animatedPhotoRef.current === activePhoto) return;
        animatedPhotoRef.current = activePhoto;
        if (prefersReducedMotion()) return;

        for (const anim of cardAnimsRef.current) {
            try { anim?.cancel(); } catch {}
        }
        cardAnimsRef.current = [];

        const rects = faceScreenRects.rects || {};
        const topEntries = entries.slice(0, 8);
        topEntries.forEach((entry, idx) => {
            const firstRect = rects[entry.key];
            const el = cardRefs.current.get(entry.key);
            if (!firstRect || !el) return;
            const anim = playFlip(el, firstRect, {
                duration: DUR_VIEW,
                easing: EASE_ENTER,
                delay: idx * 30,
                fromOpacity: 0.45,
                toOpacity: 1,
            });
            if (anim) cardAnimsRef.current.push(anim);
        });
    }, [activePhoto, faceScreenRects, entries]);

    const limitationsText = useMemo(() => {
        const list = (faceSummary?.limitations || [])
            .map((code) => LIMITATION_COPY[code])
            .filter(Boolean);
        return list;
    }, [faceSummary?.limitations]);

    // Determine empty/incomplete states per 2.3 table
    const isFailed = result?.verdict === 'failed';
    const isUnanalyzed = !result;
    const noFacesDetected = !isFailed && !isUnanalyzed
        && faceSummary?.detectedTotal === 0
        && !faceSummary?.unknownCoverage;

    const uninspectedCount = faceSummary?.uninspectedCount || 0;
    const isCurrentPhotoQueued = Boolean(isDeepInspecting && activePhoto && deepInspectingFiles.includes(activePhoto));
    const isCurrentPhotoDone = Boolean(isCurrentPhotoQueued && deepInspectCompletedFiles.includes(activePhoto));
    const hasGroupExtraUninspected = groupUninspectedFiles.length > 1;
    const showDeepInspectActions = Boolean(
        onInspectRemainingFaces && (
            uninspectedCount > 0
            || isCurrentPhotoQueued
            || (isDeepInspecting && hasGroupExtraUninspected)
        )
    );
    const deepProgressPercent = deepInspectingFiles.length > 1
        ? Math.min(100, Math.round((deepInspectCompletedFiles.length / deepInspectingFiles.length) * 100))
        : 0;

    return (
        <section ref={sectionRef} className="panel-section">
            <div className="flex items-center justify-between gap-2">
                <h2 className="panel-label">眼部检视</h2>
                <div className="flex items-center gap-1.5">
                    {canCrossFrame && entries.length > 0 && (
                        <button
                            type="button"
                            onClick={() => {
                                const target = entries.find((item) => item.key === selectedKey) || entries[0];
                                if (target) onOpenCrossFrameFace?.(target);
                            }}
                            title={`在当前 ${groupSize} 张连拍中横向对比该人物的局部表情`}
                            className="inline-flex h-5 items-center gap-1 rounded-[4px] border border-app-border bg-input px-1.5 font-mono text-[9.5px] font-medium text-app-text-secondary transition-colors hover:border-app-border-strong hover:text-app-text"
                        >
                            <Layers className="h-2.5 w-2.5" />
                            跨帧找人
                        </button>
                    )}
                    {entries.length > 0 && (
                        <span className="font-mono text-[10px] text-app-text-tertiary">
                            <kbd className="kbd-cap">F</kbd> 轮切
                        </span>
                    )}
                </div>
            </div>

            {isFailed ? (
                <div className="mt-2 rounded-[4px] border border-danger/35 bg-danger/[0.06] px-2.5 py-2 text-[11px] text-app-text-secondary">
                    <div className="font-medium text-danger">暂无法判断人脸与眼态</div>
                    <div className="mt-0.5 text-[10.5px]">{result.reason || '照片读取或解析失败'}</div>
                </div>
            ) : isUnanalyzed ? (
                <div className="mt-2 text-[11px] text-app-text-tertiary">
                    {isScanning ? '正在分析人脸与眼部清晰度…' : '暂无法判断 · 尚未质检'}
                </div>
            ) : noFacesDetected ? (
                <div className="mt-2 rounded-[4px] border border-app-border bg-input px-2.5 py-2 text-[11px] text-app-text-secondary">
                    <div>未检测到人脸</div>
                    <div className="mt-0.5 text-[10px] text-app-text-tertiary">
                        未检出不代表画面中无人，背影或远景小脸请放大核对
                    </div>
                </div>
            ) : (
                <>
                    {/* Coverage summary (5.2) */}
                    <div className="mt-2 space-y-1 text-[11px]">
                        {faceSummary.unknownCoverage ? (
                            <div className="rounded-[4px] border border-warning/40 bg-warning/[0.07] px-2.5 py-2">
                                <div className="flex items-center gap-1.5 font-medium text-warning">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    已有 {faceSummary.faces.length} 张脸的结果，检查范围未知
                                </div>
                                <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-app-text-secondary">
                                    <span>旧项目缺少检测总数记录</span>
                                    {onRescanProject && (
                                        <button
                                            type="button"
                                            disabled={isScanning || isDeepInspecting}
                                            onClick={onRescanProject}
                                            className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:underline disabled:opacity-45"
                                            title="对整个项目重新质检以补全合影覆盖统计"
                                        >
                                            <RefreshCw className="h-3 w-3" />
                                            重新质检
                                        </button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="font-mono text-[11px] leading-5 text-app-text">
                                检测到 <strong className="tabular-nums">{faceSummary.detectedTotal}</strong> 张脸
                                {' · '}已细查 <strong className="tabular-nums">{faceSummary.inspectedCount}</strong>
                                {faceSummary.uninspectedCount > 0 ? (
                                    <>
                                        {' · '}
                                        <span className="font-semibold text-warning">
                                            待查 <span className="tabular-nums">{faceSummary.uninspectedCount}</span>
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-app-text-tertiary"> · 待查 0</span>
                                )}
                            </div>
                        )}

                        {faceSummary.uncertainEyeCount > 0 && (
                            <div className="text-[11px] text-warning">
                                已细查中有 <span className="font-mono font-semibold tabular-nums">{faceSummary.uncertainEyeCount}</span> 张眼态存疑
                            </div>
                        )}

                        {limitationsText.length > 0 && (
                            <div className="rounded-[4px] border border-app-border bg-input px-2 py-1 text-[10.5px] leading-4 text-app-text-secondary">
                                {limitationsText.join(' · ')}
                            </div>
                        )}
                    </div>

                    {/* v1.5 P1: On-demand deep face inspection trigger & cancel bar */}
                    {showDeepInspectActions && (
                        <div className="mt-2 space-y-1.5">
                            {isDeepInspecting ? (
                                <div
                                    role="status"
                                    className="relative overflow-hidden rounded-[4px] border border-accent/45 bg-accent/[0.08] px-2.5 py-2"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                        <span className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-app-text">
                                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                                            <span className="truncate">
                                                {isCurrentPhotoQueued
                                                    ? (deepInspectingFiles.length > 1
                                                        ? (isCurrentPhotoDone
                                                            ? `本张已更新 · 其余帧 ${deepInspectCompletedFiles.length}/${deepInspectingFiles.length}`
                                                            : `正在细查本组（${deepInspectCompletedFiles.length}/${deepInspectingFiles.length}）…`)
                                                        : `正在细查剩余 ${uninspectedCount} 张脸…`)
                                                    : `正在补查其他照片（${deepInspectCompletedFiles.length}/${deepInspectingFiles.length}）`}
                                            </span>
                                        </span>
                                        {onCancelDeepInspect && (
                                            <button
                                                type="button"
                                                onClick={onCancelDeepInspect}
                                                className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[4px] border border-app-border-strong bg-card px-2 text-[10.5px] font-medium text-app-text transition-colors hover:border-danger/60 hover:bg-danger/10 hover:text-danger"
                                                title="随时停止补查，已完成的结果与人工判定均会保留"
                                            >
                                                <Square className="h-2.5 w-2.5 fill-current" />
                                                停止补查
                                            </button>
                                        )}
                                    </div>
                                    <div className="mt-1 text-[10px] text-app-text-tertiary">
                                        补查仅补充人脸细节，不改变人工判定
                                    </div>
                                    <span
                                        className="progress-scale-bar pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-accent opacity-85"
                                        style={{
                                            transform: `scaleX(${
                                                deepInspectingFiles.length > 1
                                                    ? Math.max(0.08, deepProgressPercent / 100)
                                                    : 0.65
                                            })`,
                                        }}
                                    />
                                </div>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        disabled={isScanning || !activePhoto}
                                        onClick={() => activePhoto && onInspectRemainingFaces([activePhoto])}
                                        title={isScanning ? '全项目质检进行中，请等待或先停止质检' : '按需细查当前照片剩余人脸，不改变人工判定'}
                                        className="flex h-7 w-full items-center justify-center gap-1.5 rounded-[4px] border border-warning/50 bg-warning/12 px-2.5 text-[11px] font-medium text-warning transition-colors hover:border-warning hover:bg-warning/20 disabled:cursor-not-allowed disabled:opacity-45"
                                    >
                                        <ScanFace className="h-3.5 w-3.5 shrink-0" />
                                        <span className="truncate">
                                            继续细查剩余 <span className="font-mono tabular-nums">{uninspectedCount}</span> 张脸
                                        </span>
                                    </button>
                                    {hasGroupExtraUninspected && (
                                        <button
                                            type="button"
                                            disabled={isScanning}
                                            onClick={() => onInspectRemainingFaces(groupUninspectedFiles)}
                                            title="优先细查当前帧，再继续细查本连拍组其余含待查人脸的帧；可随时停止"
                                            className="flex h-6 w-full items-center justify-center gap-1 rounded-[4px] border border-app-border bg-input px-2 text-[10.5px] font-medium text-app-text-secondary transition-colors hover:border-app-border-strong hover:text-app-text disabled:cursor-not-allowed disabled:opacity-45"
                                        >
                                            <span className="truncate">
                                                补查本组 {groupUninspectedFiles.length} 张（共 {groupUninspectedFacesTotal} 张待查）
                                            </span>
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    {/* Filter Tabs + Locate Original */}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1" role="tablist" aria-label="人脸筛选">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'attention'}
                                onClick={() => onChangeTab('attention')}
                                className={`h-6 rounded-[4px] border px-2 text-[10.5px] font-medium transition-colors ${
                                    activeTab === 'attention'
                                        ? 'border-warning/55 bg-warning/15 text-warning'
                                        : 'border-app-border bg-input text-app-text-secondary hover:text-app-text'
                                }`}
                            >
                                需关注 <span className="font-mono tabular-nums">{faceSummary.attentionCount}</span>
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeTab === 'all'}
                                onClick={() => onChangeTab('all')}
                                className={`h-6 rounded-[4px] border px-2 text-[10.5px] font-medium transition-colors ${
                                    activeTab === 'all'
                                        ? 'border-accent/55 bg-accent/15 text-accent'
                                        : 'border-app-border bg-input text-app-text-secondary hover:text-app-text'
                                }`}
                            >
                                全部 <span className="font-mono tabular-nums">{faceSummary.detectedTotal}</span>
                            </button>
                        </div>

                        {onLocateOriginal && (
                            <button
                                type="button"
                                onClick={onLocateOriginal}
                                className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-app-border bg-input px-1.5 text-[10.5px] text-app-text-secondary transition-colors hover:border-app-border-strong hover:text-app-text"
                                title="在访达/资源管理器中定位原片"
                            >
                                <FolderOpen className="h-3 w-3" />
                                定位原片
                            </button>
                        )}
                    </div>

                    {/* Unlocatable uninspected notice (no fake empty cards!) */}
                    {unlocatableCount > 0 && (
                        <div className="mt-2 rounded-[4px] border border-dashed border-warning/50 bg-warning/[0.06] px-2.5 py-2 text-[11px]">
                            <div className="font-medium text-warning">
                                {unlocatableCount} 张待查，暂无法定位
                            </div>
                            <div className="mt-1.5 flex items-center gap-2">
                                {onResetZoom && (
                                    <button
                                        type="button"
                                        onClick={onResetZoom}
                                        className="inline-flex items-center gap-1 rounded-[3px] border border-app-border bg-input px-2 py-0.5 text-[10.5px] text-app-text hover:border-app-border-strong"
                                    >
                                        <Search className="h-3 w-3" />
                                        查看全图
                                    </button>
                                )}
                                {onLocateOriginal && (
                                    <button
                                        type="button"
                                        onClick={onLocateOriginal}
                                        className="inline-flex items-center gap-1 rounded-[3px] border border-app-border bg-input px-2 py-0.5 text-[10.5px] text-app-text hover:border-app-border-strong"
                                    >
                                        定位原片
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Face Cards Grid (auto-collapses to 1 column when panel is narrow) */}
                    {entries.length > 0 ? (
                        <div className="face-cards-grid mt-2 grid grid-cols-2 gap-1.5">
                            {entries.map((entry) => {
                                const active = selectedKey === entry.key;
                                const isUninspected = entry.kind === 'uninspected';
                                const box = entry.box;
                                const crop = !isUninspected ? entry.face.image_b64 : null;
                                const warning = entry.closed || entry.soft;
                                const badgeText = isUninspected
                                    ? '待查'
                                    : entry.closed
                                        ? '闭眼'
                                        : entry.open
                                            ? '睁眼'
                                            : '眼态存疑';
                                const badgeClass = isUninspected
                                    ? 'bg-warning/90 text-[#0F0F11]'
                                    : entry.closed
                                        ? 'bg-danger/90 text-[#0F0F11]'
                                        : entry.open
                                            ? 'bg-success/90 text-[#0F0F11]'
                                            : 'bg-warning/90 text-[#0F0F11]';
                                const borderClass = active
                                    ? 'border-accent ring-1 ring-accent'
                                    : isUninspected
                                        ? 'border-dashed border-warning/60 hover:border-warning'
                                        : warning
                                            ? 'border-danger/55 hover:border-danger'
                                            : entry.uncertain
                                                ? 'border-warning/50 hover:border-warning'
                                                : 'border-app-border hover:border-app-border-strong';

                                return (
                                    <button
                                        key={entry.key}
                                        ref={(node) => {
                                            if (node) cardRefs.current.set(entry.key, node);
                                            else cardRefs.current.delete(entry.key);
                                        }}
                                        type="button"
                                        data-face-key={entry.key}
                                        onClick={() => onFocusEntry(entry)}
                                        aria-pressed={active}
                                        aria-label={`聚焦第 ${entry.fixedIndex} 人，${badgeText}${entry.soft ? '，失焦' : ''}`}
                                        className={`group relative overflow-hidden rounded-[4px] border text-left transition-colors duration-micro ease-enter ${borderClass} bg-stage-deep`}
                                    >
                                        <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-stage-deep">
                                            {crop ? (
                                                <img
                                                    alt=""
                                                    draggable={false}
                                                    className="h-full w-full select-none object-cover"
                                                    src={crop.startsWith('data:') ? crop : `data:image/jpeg;base64,${crop}`}
                                                />
                                            ) : src && box?.w > 0 && box.h > 0 ? (
                                                <div
                                                    className="h-full w-full bg-no-repeat"
                                                    style={{
                                                        backgroundImage: `url(${JSON.stringify(src)})`,
                                                        backgroundSize: `${100 / box.w}% ${100 / box.h}%`,
                                                        backgroundPosition: `${(100 * box.x) / (1 - box.w || 1)}% ${(100 * box.y) / (1 - box.h || 1)}%`,
                                                    }}
                                                />
                                            ) : (
                                                <span className="font-mono text-[10px] text-app-text-tertiary">NO CROP</span>
                                            )}
                                            <span className={`absolute left-1 top-1 rounded-[3px] px-1 py-0.5 font-mono text-[9px] font-semibold leading-none ${badgeClass}`}>
                                                {badgeText}
                                            </span>
                                            <span className="absolute right-1 top-1 rounded-[3px] bg-black/75 px-1 py-0.5 font-mono text-[9px] leading-none text-white/85">
                                                #{String(entry.fixedIndex).padStart(2, '0')}
                                            </span>
                                        </div>
                                        <div className={`flex items-center justify-between bg-[#131316] px-1.5 py-1 font-mono text-[10px] tabular-nums ${
                                            isUninspected
                                                ? 'text-warning'
                                                : warning
                                                    ? 'text-danger'
                                                    : 'text-app-text-secondary'
                                        }`}>
                                            {isUninspected ? (
                                                <span>未细查</span>
                                            ) : (
                                                <>
                                                    <span>FM {Number.isFinite(entry.face.laplacian) ? Math.round(entry.face.laplacian) : '—'}</span>
                                                    {entry.soft && <span className="text-[9px] text-danger">失焦</span>}
                                                </>
                                            )}
                                            {canCrossFrame && entry.box && (
                                                <span
                                                    role="button"
                                                    tabIndex={0}
                                                    title={`跨 ${groupSize} 帧对比 #${String(entry.fixedIndex).padStart(2, '0')} 人`}
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        onOpenCrossFrameFace?.(entry);
                                                    }}
                                                    onKeyDown={(event) => {
                                                        if (event.key === 'Enter' || event.key === ' ') {
                                                            event.preventDefault();
                                                            event.stopPropagation();
                                                            onOpenCrossFrameFace?.(entry);
                                                        }
                                                    }}
                                                    className="ml-1 rounded-[3px] border border-white/15 bg-white/[0.06] px-1 py-[1px] text-[9px] text-app-text-secondary transition-colors hover:border-white/35 hover:text-app-text"
                                                >
                                                    跨帧
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="mt-2 rounded-[4px] border border-app-border bg-input px-2.5 py-2 text-[11px] text-app-text-tertiary">
                            {activeTab === 'attention' ? '当前筛选下无需重点关注的人脸，可切换「全部」查看。' : '暂无可定位人脸卡片。'}
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
