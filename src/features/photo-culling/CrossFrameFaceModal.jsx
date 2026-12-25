import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    Check,
    Crosshair,
    Crown,
    ExternalLink,
    RotateCcw,
    Sparkles,
    X,
} from 'lucide-react';
import {
    buildManualPointBox,
    computeFaceCropStyle,
    extractLocatableFaces,
    matchFaceAcrossGroup,
} from '../../shared/results/cross-frame-faces';
import { normalizePickRole, resolveVerdict, VERDICTS } from '../../shared/results/photo-results';

const STATUS_META = {
    anchor: { label: '当前帧', className: 'border-app-text/40 bg-app-text/15 text-app-text' },
    manual: { label: '手动定位', className: 'border-accent/45 bg-accent/15 text-accent' },
    matched: { label: '已对应', className: 'border-success/35 bg-success/12 text-success' },
    ambiguous: { label: '对应存疑', className: 'border-warning/50 bg-warning/15 text-warning' },
    unmatched: { label: '未匹配', className: 'border-danger/45 bg-danger/12 text-danger' },
};

const EYE_LABEL = {
    open: { text: '睁眼', className: 'text-success' },
    closed: { text: '闭眼', className: 'text-danger' },
    uncertain: { text: '眼态存疑', className: 'text-warning' },
    uninspected: { text: '待查', className: 'text-warning' },
};

const VERDICT_LABEL = {
    [VERDICTS.KEEP]: { text: '保留', className: 'text-success' },
    [VERDICTS.REVIEW]: { text: '待定', className: 'text-warning' },
    [VERDICTS.REJECT]: { text: '淘汰', className: 'text-danger' },
    [VERDICTS.FAILED]: { text: '失败', className: 'text-danger' },
    [VERDICTS.UNKNOWN]: { text: '待检', className: 'text-app-text-tertiary' },
};

/**
 * Cross-frame face comparison workbench for a burst group (v1.6 #1).
 *
 * Shows the same person's local crop across every frame in the current burst group,
 * clearly marks uncertain/occluded frames without forcing matches, supports one-click
 * manual face/point relocation on any frame, and lets the photographer directly mark
 * Primary ("主选") and Backup ("备选") frames.
 */
export default function CrossFrameFaceModal({
    open,
    group,
    anchorFile,
    initialFaceEntry,
    resultsByFile,
    overrides,
    photoMeta,
    getPhotoSrc,
    manualOverridesByAnchor = {},
    onSetManualOverride,
    onClearManualOverride,
    onSetPickRole,
    onJumpToFrame,
    onClose,
}) {
    const anchorResult = anchorFile ? resultsByFile.get(anchorFile) : null;
    const anchorFaces = useMemo(() => extractLocatableFaces(anchorResult), [anchorResult]);

    const [activeFaceKey, setActiveFaceKey] = useState(initialFaceEntry?.key || null);
    const [paddingFactor, setPaddingFactor] = useState(1.75); // 1.75 tight portrait | 2.45 head & shoulders
    const [locatingFile, setLocatingFile] = useState(null); // fileName when manual locator is open
    const locateImgRef = useRef(null);

    useEffect(() => {
        if (!open) {
            setLocatingFile(null);
            return;
        }
        const preferred = initialFaceEntry?.key
            && anchorFaces.some((f) => f.key === initialFaceEntry.key)
            ? initialFaceEntry.key
            : anchorFaces[0]?.key || null;
        setActiveFaceKey(preferred);
        setLocatingFile(null);
    }, [open, anchorFile, initialFaceEntry?.key, anchorFaces]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (locatingFile) setLocatingFile(null);
                else onClose?.();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, locatingFile, onClose]);

    const activeAnchorFace = useMemo(() => {
        if (!anchorFaces.length) return null;
        return anchorFaces.find((f) => f.key === activeFaceKey) || anchorFaces[0];
    }, [anchorFaces, activeFaceKey]);

    const anchorKey = anchorFile && activeAnchorFace ? `${anchorFile}::${activeAnchorFace.key}` : '';
    const manualOverrides = anchorKey ? (manualOverridesByAnchor[anchorKey] || {}) : {};

    const frameMatches = useMemo(() => {
        if (!open || !group?.files?.length || !anchorFile || !activeAnchorFace?.box) return [];
        return matchFaceAcrossGroup({
            groupFiles: group.files,
            anchorFile,
            anchorBox: activeAnchorFace.box,
            anchorFaceKey: activeAnchorFace.key,
            resultsByFile,
            manualOverrides,
        });
    }, [open, group?.files, anchorFile, activeAnchorFace, resultsByFile, manualOverrides]);

    const summaryStats = useMemo(() => {
        let confirmed = 0;
        let uncertain = 0;
        let primaryCount = 0;
        let backupCount = 0;
        for (const item of frameMatches) {
            if (item.status === 'anchor' || item.status === 'matched' || item.status === 'manual') confirmed += 1;
            else uncertain += 1;
            const role = normalizePickRole(photoMeta?.[item.fileName]);
            if (role === 'primary') primaryCount += 1;
            else if (role === 'backup') backupCount += 1;
        }
        return { confirmed, uncertain, primaryCount, backupCount };
    }, [frameMatches, photoMeta]);

    if (!open || !group || !activeAnchorFace) return null;

    const locatingMatch = locatingFile ? frameMatches.find((m) => m.fileName === locatingFile) : null;
    const locatingSrc = locatingFile ? getPhotoSrc(locatingFile, resultsByFile.get(locatingFile)) : null;

    const handleLocateImageClick = (event) => {
        const rect = locateImgRef.current?.getBoundingClientRect();
        if (!rect || !rect.width || !rect.height || !locatingFile || !anchorKey) return;
        const relX = (event.clientX - rect.left) / rect.width;
        const relY = (event.clientY - rect.top) / rect.height;
        const manualBox = buildManualPointBox(relX, relY, activeAnchorFace.box);
        onSetManualOverride?.(anchorKey, locatingFile, { box: manualBox });
        setLocatingFile(null);
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="同组跨帧找人"
            className="fixed inset-0 z-[65] flex items-center justify-center bg-black/78 p-4 backdrop-blur-[2px]"
            onClick={(event) => {
                if (event.target === event.currentTarget) {
                    if (locatingFile) setLocatingFile(null);
                    else onClose?.();
                }
            }}
        >
            <div className="flex max-h-[88vh] w-full max-w-[1120px] flex-col overflow-hidden rounded-[8px] border border-app-border-strong bg-card shadow-2xl">
                {/* Top Header */}
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-app-border bg-panel px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <span className="font-mono text-[12px] font-semibold text-app-text">
                            同组跨帧找人 · #{String(activeAnchorFace.fixedIndex).padStart(2, '0')}
                        </span>
                        <span className="rounded-[3px] border border-app-border bg-input px-1.5 py-0.5 font-mono text-[10px] text-app-text-secondary tabular-nums">
                            连拍 {group.size} 帧 · 已对应 {summaryStats.confirmed}
                            {summaryStats.uncertain > 0 ? ` · 待确认 ${summaryStats.uncertain}` : ''}
                        </span>
                        {(summaryStats.primaryCount > 0 || summaryStats.backupCount > 0) && (
                            <span className="rounded-[3px] border border-app-border bg-input px-1.5 py-0.5 font-mono text-[10px] text-app-text tabular-nums">
                                主选 {summaryStats.primaryCount} · 备选 {summaryStats.backupCount}
                            </span>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {/* Framing zoom toggle */}
                        <div className="flex items-center rounded-[4px] border border-app-border bg-input p-0.5 font-mono text-[10px]">
                            <button
                                type="button"
                                onClick={() => setPaddingFactor(1.75)}
                                className={`rounded-[3px] px-2 py-0.5 transition-colors ${
                                    paddingFactor < 2 ? 'bg-card-soft text-app-text' : 'text-app-text-tertiary hover:text-app-text'
                                }`}
                            >
                                紧裁眼部
                            </button>
                            <button
                                type="button"
                                onClick={() => setPaddingFactor(2.45)}
                                className={`rounded-[3px] px-2 py-0.5 transition-colors ${
                                    paddingFactor >= 2 ? 'bg-card-soft text-app-text' : 'text-app-text-tertiary hover:text-app-text'
                                }`}
                            >
                                带肩颈
                            </button>
                        </div>

                        <button
                            type="button"
                            aria-label="关闭跨帧找人"
                            onClick={onClose}
                            className="icon-button h-7 w-7"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </header>

                {/* Person Switcher Strip (if multiple faces detected in anchor frame) */}
                {anchorFaces.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto border-b border-app-border bg-stage-deep/60 px-4 py-1.5">
                        <span className="shrink-0 text-[10.5px] text-app-text-tertiary">切换人物：</span>
                        {anchorFaces.map((f) => {
                            const active = f.key === activeAnchorFace.key;
                            const issue = f.closed || f.soft || f.uncertain || f.kind === 'uninspected';
                            return (
                                <button
                                    key={f.key}
                                    type="button"
                                    onClick={() => { setActiveFaceKey(f.key); setLocatingFile(null); }}
                                    className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                                        active
                                            ? 'border-app-text bg-card-soft text-app-text'
                                            : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong'
                                    }`}
                                >
                                    <span>#{String(f.fixedIndex).padStart(2, '0')}</span>
                                    {issue && (
                                        <span className={`h-1.5 w-1.5 rounded-full ${f.closed || f.soft ? 'bg-danger' : 'bg-warning'}`} />
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* Body: either Manual Locator sub-view OR Cross-Frame Comparison Grid */}
                {locatingMatch ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-warning/35 bg-warning/[0.07] px-3 py-2 text-xs">
                            <div className="flex items-center gap-2 text-app-text">
                                <Crosshair className="h-3.5 w-3.5 shrink-0 text-warning" />
                                <span>
                                    正在为 <strong className="font-mono">{locatingMatch.fileName}</strong> 手动定位 #{String(activeAnchorFace.fixedIndex).padStart(2, '0')}：
                                    点击任意候选人脸框，或直接点击画面中人物位置。
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                {manualOverrides[locatingMatch.fileName] && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onClearManualOverride?.(anchorKey, locatingMatch.fileName);
                                            setLocatingFile(null);
                                        }}
                                        className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-app-border bg-input px-2 text-[11px] text-app-text-secondary hover:text-app-text"
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                        恢复自动匹配
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setLocatingFile(null)}
                                    className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-app-border bg-input px-2 text-[11px] text-app-text hover:border-app-border-strong"
                                >
                                    取消
                                </button>
                            </div>
                        </div>

                        <div className="flex min-h-0 flex-1 items-center justify-center rounded-[6px] border border-app-border bg-stage-deep p-3">
                            {locatingSrc ? (
                                <div className="relative inline-block max-h-[58vh] max-w-full select-none">
                                    <img
                                        ref={locateImgRef}
                                        src={locatingSrc}
                                        alt={locatingMatch.fileName}
                                        draggable={false}
                                        onClick={handleLocateImageClick}
                                        className="block max-h-[58vh] max-w-full cursor-crosshair object-contain"
                                    />
                                    {(locatingMatch.candidates || []).map((cand) => {
                                        const isCurrent = locatingMatch.face?.key === cand.key;
                                        return (
                                            <button
                                                key={cand.key}
                                                type="button"
                                                title={`选择 #${String(cand.fixedIndex).padStart(2, '0')} 人脸`}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    onSetManualOverride?.(anchorKey, locatingMatch.fileName, { faceKey: cand.key, box: cand.box });
                                                    setLocatingFile(null);
                                                }}
                                                style={{
                                                    left: `${cand.box.x * 100}%`,
                                                    top: `${cand.box.y * 100}%`,
                                                    width: `${cand.box.w * 100}%`,
                                                    height: `${cand.box.h * 100}%`,
                                                }}
                                                className={`absolute rounded-[3px] border-2 transition-colors ${
                                                    isCurrent
                                                        ? 'border-[#EFECE6] bg-white/10'
                                                        : 'border-accent/80 bg-accent/10 hover:border-[#EFECE6] hover:bg-white/15'
                                                }`}
                                            >
                                                <span className="absolute -top-4 left-0 rounded-[2px] bg-black/85 px-1 py-0.5 font-mono text-[9px] text-white">
                                                    #{String(cand.fixedIndex).padStart(2, '0')}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="text-xs text-app-text-tertiary">暂无可预览画面</div>
                            )}
                        </div>
                    </div>
                ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                            {frameMatches.map((item, idx) => {
                                const res = resultsByFile.get(item.fileName);
                                const src = getPhotoSrc(item.fileName, res);
                                const verdict = resolveVerdict(item.fileName, resultsByFile, overrides);
                                const pickRole = normalizePickRole(photoMeta?.[item.fileName]);
                                const cropStyle = computeFaceCropStyle(src, item.cropBox, paddingFactor);
                                const statusMeta = STATUS_META[item.status] || STATUS_META.unmatched;
                                const eyeMeta = item.face ? EYE_LABEL[item.face.eyeState] : null;
                                const verdictMeta = VERDICT_LABEL[verdict] || VERDICT_LABEL[VERDICTS.UNKNOWN];
                                const isUncertainMatch = item.status === 'ambiguous' || item.status === 'unmatched';
                                const isBest = item.fileName === group.bestFileName;

                                return (
                                    <article
                                        key={item.fileName}
                                        className={`flex flex-col overflow-hidden rounded-[6px] border bg-panel transition-colors ${
                                            pickRole === 'primary'
                                                ? 'border-[#EFECE6] ring-1 ring-[#EFECE6]/40'
                                                : item.isAnchor
                                                    ? 'border-app-border-strong'
                                                    : isUncertainMatch
                                                        ? 'border-dashed border-warning/55'
                                                        : 'border-app-border'
                                        }`}
                                    >
                                        {/* Crop stage */}
                                        <div className="relative aspect-square w-full overflow-hidden bg-stage-deep">
                                            {cropStyle ? (
                                                <div
                                                    className={`h-full w-full bg-no-repeat ${item.status === 'unmatched' ? 'opacity-65' : ''}`}
                                                    style={cropStyle}
                                                />
                                            ) : (
                                                <div className="flex h-full w-full items-center justify-center font-mono text-[10px] text-app-text-tertiary">
                                                    无局部画面
                                                </div>
                                            )}

                                            {/* Top-left frame index & match confidence */}
                                            <div className="absolute left-1.5 top-1.5 flex items-center gap-1">
                                                <span className="rounded-[3px] bg-black/80 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white">
                                                    #{idx + 1}
                                                </span>
                                                <span className={`rounded-[3px] border px-1.5 py-0.5 font-mono text-[9px] font-medium backdrop-blur-sm ${statusMeta.className}`}>
                                                    {statusMeta.label}
                                                </span>
                                            </div>

                                            {/* Top-right pick role badge */}
                                            <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                                                {pickRole === 'primary' && (
                                                    <span className="rounded-[3px] bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#111113]">
                                                        主选
                                                    </span>
                                                )}
                                                {pickRole === 'backup' && (
                                                    <span className="rounded-[3px] border border-white/40 bg-black/80 px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#EFECE6]">
                                                        备选
                                                    </span>
                                                )}
                                                {isBest && !pickRole && (
                                                    <span className="flex h-4 w-4 items-center justify-center rounded-[3px] bg-black/80 text-accent" title="连拍推荐帧">
                                                        <Crown className="h-2.5 w-2.5" />
                                                    </span>
                                                )}
                                            </div>

                                            {/* Unmatched / ambiguous bottom hint overlay */}
                                            {isUncertainMatch && (
                                                <div className="absolute inset-x-1.5 bottom-1.5 flex items-center gap-1 rounded-[4px] border border-warning/45 bg-black/80 px-2 py-1 text-[10px] text-warning backdrop-blur-sm">
                                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                                    <span className="truncate">{item.note}</span>
                                                </div>
                                            )}
                                        </div>

                                        {/* Info & metrics */}
                                        <div className="flex flex-col gap-1.5 p-2">
                                            <div className="flex items-center justify-between gap-1.5">
                                                <span className="min-w-0 truncate font-mono text-[10.5px] text-app-text" title={item.fileName}>
                                                    {item.fileName.split('/').pop()}
                                                </span>
                                                <span className={`shrink-0 font-mono text-[10px] font-medium ${verdictMeta.className}`}>
                                                    {verdictMeta.text}
                                                    {Number.isFinite(res?.score) ? ` ${Math.round(res.score)}` : ''}
                                                </span>
                                            </div>

                                            <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-app-text-secondary">
                                                {eyeMeta ? (
                                                    <span className={eyeMeta.className}>
                                                        {eyeMeta.text}
                                                        {item.face?.soft ? ' · 失焦' : ''}
                                                    </span>
                                                ) : (
                                                    <span className="text-app-text-tertiary">
                                                        {item.status === 'manual' ? '人工区域' : '待确认'}
                                                    </span>
                                                )}
                                                <span className="tabular-nums text-app-text-tertiary">
                                                    {Number.isFinite(item.face?.laplacian) ? `FM ${Math.round(item.face.laplacian)}` : ''}
                                                </span>
                                            </div>

                                            {/* Direct pick + locate + jump actions */}
                                            <div className="mt-0.5 flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    aria-pressed={pickRole === 'primary'}
                                                    onClick={() => onSetPickRole?.(item.fileName, pickRole === 'primary' ? null : 'primary')}
                                                    className={`flex h-6 flex-1 items-center justify-center gap-1 rounded-[4px] border font-mono text-[10px] font-medium transition-colors ${
                                                        pickRole === 'primary'
                                                            ? 'border-[#EFECE6] bg-[#EFECE6] text-[#111113]'
                                                            : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                                    }`}
                                                >
                                                    {pickRole === 'primary' && <Check className="h-2.5 w-2.5" />}
                                                    主选
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-pressed={pickRole === 'backup'}
                                                    onClick={() => onSetPickRole?.(item.fileName, pickRole === 'backup' ? null : 'backup')}
                                                    className={`flex h-6 flex-1 items-center justify-center gap-1 rounded-[4px] border font-mono text-[10px] font-medium transition-colors ${
                                                        pickRole === 'backup'
                                                            ? 'border-app-text bg-card-soft text-app-text'
                                                            : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                                    }`}
                                                >
                                                    <Sparkles className="h-2.5 w-2.5" />
                                                    备选
                                                </button>
                                                {!item.isAnchor && (
                                                    <button
                                                        type="button"
                                                        title="手动定位该帧中的此人"
                                                        aria-label={`手动定位 ${item.fileName}`}
                                                        onClick={() => setLocatingFile(item.fileName)}
                                                        className={`icon-button h-6 w-6 shrink-0 ${
                                                            isUncertainMatch ? 'border-warning/50 text-warning' : ''
                                                        }`}
                                                    >
                                                        <Crosshair className="h-3 w-3" />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    title="在选片台查看该帧全图"
                                                    aria-label={`查看 ${item.fileName} 全图`}
                                                    onClick={() => {
                                                        onJumpToFrame?.(item.fileName);
                                                        onClose?.();
                                                    }}
                                                    className="icon-button h-6 w-6 shrink-0"
                                                >
                                                    <ExternalLink className="h-3 w-3" />
                                                </button>
                                            </div>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Quiet Footer */}
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-app-border bg-panel px-4 py-2 text-[10.5px] text-app-text-tertiary">
                    <span>
                        遮挡或换位不会强行匹配；点帧右下角 <Crosshair className="mx-0.5 inline h-3 w-3" /> 可手动重定位。设为「主选/备选」会自动保留并可在导出中分别筛选。
                    </span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-[4px] border border-app-border bg-input px-2.5 py-1 text-[11px] font-medium text-app-text hover:border-app-border-strong"
                    >
                        完成 <kbd className="kbd-cap ml-1">Esc</kbd>
                    </button>
                </footer>
            </div>
        </div>
    );
}
