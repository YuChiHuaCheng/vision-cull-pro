import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    ArrowLeftRight,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Clock,
    Crown,
    Eye,
    FolderOpen,
    ImageOff,
    Loader2,
    LockKeyhole,
    Maximize2,
    Minimize2,
    RefreshCw,
    ScanFace,
    Undo2,
    X,
} from 'lucide-react';
import {
    DUR_VERDICT,
    EASE_ENTER,
    EASE_EXIT,
    prefersReducedMotion,
    runInterruptibleAnimation,
} from '../../shared/motion/motion';
import { matchesBinding } from '../../shared/shortcuts/keybindings';

const verdicts = {
    keep: ['保留', 'text-success', 'border-success/55 bg-success/15'],
    reject: ['淘汰', 'text-danger', 'border-danger/55 bg-danger/15'],
    review: ['待定', 'text-warning', 'border-warning/55 bg-warning/15'],
    failed: ['失败', 'text-app-text-tertiary', 'border-app-border bg-card-soft'],
};
const origin = { panX: 0, panY: 0 };
const DEFAULT_ZOOM = 2.8;

function verdictName(v) {
    return verdicts[v]?.[0] || '未定';
}

function CandidatePicker({ files, current, onSelect }) {
    const index = files.indexOf(current);
    const step = (delta) => {
        const next = index < 0 ? (delta > 0 ? 0 : files.length - 1) : (index + delta + files.length) % files.length;
        onSelect(files[next]);
    };
    return (
        <div className="flex min-w-0 items-center gap-1">
            <button
                type="button"
                className="icon-button h-6 w-6"
                aria-label="上一候选帧"
                disabled={files.length === 1 && index === 0}
                onClick={() => step(-1)}
            >
                <ChevronLeft size={13} />
            </button>
            <select
                aria-label="右侧候选帧"
                className="h-6 min-w-0 max-w-[136px] rounded-[4px] border border-app-border bg-input px-1.5 font-mono text-[11px] text-app-text outline-none focus:border-accent"
                value={index < 0 ? '' : current}
                onChange={(event) => { onSelect(event.target.value); event.target.blur(); }}
            >
                {index < 0 && <option disabled value="">选择候选帧</option>}
                {files.map((name) => (
                    <option key={name} value={name}>{name}</option>
                ))}
            </select>
            <button
                type="button"
                className="icon-button h-6 w-6"
                aria-label="下一候选帧"
                disabled={files.length === 1 && index === 0}
                onClick={() => step(1)}
            >
                <ChevronRight size={13} />
            </button>
        </div>
    );
}

function PhotoHeader({
    sideLabel,
    active,
    onActivate,
    photo,
    peerPhoto,
    bestFileName,
    reviewMode,
    draftVerdict,
    isFileDeepInspecting = false,
    onSetVerdict,
    onInspectFace,
    shortcutHints,
    children,
}) {
    const [label, tone] = verdicts[photo?.verdict] ?? ['未分析', 'text-app-text-tertiary'];
    const fm = Number.isFinite(photo?.sharpnessScore) ? Math.round(photo.sharpnessScore) : null;
    const peerFm = Number.isFinite(peerPhoto?.sharpnessScore) ? Math.round(peerPhoto.sharpnessScore) : null;
    const sharper = fm != null && peerFm != null && fm > peerFm * 1.08;
    const fs = photo?.faceSummary;
    const isRecommended = Boolean(photo && (photo.isBest || bestFileName === photo.fileName));
    const hasReliableBest = reviewMode ? reviewMode.evaluation?.hasReliableBest : true;

    return (
        <header
            onPointerDown={onActivate}
            data-active={active}
            className="compare-header flex h-[40px] min-w-0 items-center gap-1.5 border-b border-app-border bg-card px-2.5 transition-colors"
        >
            {photo && (
                <>
                    {sideLabel && (
                        <span className="shrink-0 font-mono text-[10px] font-medium text-app-text-tertiary">
                            {sideLabel}
                        </span>
                    )}
                    {isRecommended && (
                        hasReliableBest ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[3px] border border-accent/40 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent">
                                <Crown size={10} />
                                推荐
                            </span>
                        ) : (
                            <span className="inline-flex shrink-0 items-center rounded-[3px] border border-warning/40 bg-warning/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warning">
                                先看
                            </span>
                        )
                    )}
                    <strong className="min-w-0 flex-1 truncate font-mono text-[11px] font-medium text-app-text" title={photo.fileName}>
                        {photo.fileName}
                    </strong>

                    {/* Face inspection entry pills (5.2 & v1.5 P1 live sync) */}
                    {isFileDeepInspecting ? (
                        <span
                            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-[3px] border border-accent/55 bg-accent/15 px-1.5 font-mono text-[10px] font-medium text-accent"
                            title="正在细查该照片的剩余人脸"
                        >
                            <Loader2 size={10} className="animate-spin" />
                            补查中
                        </span>
                    ) : fs?.uninspectedCount > 0 && onInspectFace && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onInspectFace(photo.fileName); }}
                            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-[3px] border border-warning/50 bg-warning/12 px-1.5 font-mono text-[10px] font-medium text-warning transition-colors hover:border-warning hover:bg-warning/20"
                            title="临时切至单图查看待查人脸，按 Esc 返回对比"
                        >
                            待查 {fs.uninspectedCount}
                        </button>
                    )}
                    {fs?.uncertainEyeCount > 0 && onInspectFace && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onInspectFace(photo.fileName); }}
                            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-[3px] border border-warning/45 bg-warning/10 px-1.5 font-mono text-[10px] font-medium text-warning transition-colors hover:border-warning hover:bg-warning/20"
                            title="临时切至单图查看眼态存疑人脸，按 Esc 返回对比"
                        >
                            眼态存疑 {fs.uncertainEyeCount}
                        </button>
                    )}
                    {fs?.unknownCoverage && !fs?.uninspectedCount && !fs?.uncertainEyeCount && onInspectFace && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onInspectFace(photo.fileName); }}
                            className="inline-flex h-5 shrink-0 items-center gap-1 rounded-[3px] border border-warning/40 bg-warning/10 px-1.5 font-mono text-[10px] text-warning hover:border-warning"
                            title="旧项目缺少人脸覆盖统计，点击检视"
                        >
                            范围未知
                        </button>
                    )}

                    {photo.isLocked && (
                        <span
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-[3px] border border-accent/35 bg-accent/10 px-1 py-0.5 font-mono text-[9.5px] text-accent"
                            title={`人工锁定：${label}`}
                        >
                            <LockKeyhole size={9} />
                            <span className="hidden xl:inline">人工</span>
                        </span>
                    )}

                    {fm != null && (
                        <span
                            className={`hidden shrink-0 rounded-[3px] px-1 py-0.5 font-mono text-[10px] tabular-nums xl:inline ${
                                sharper ? 'bg-success/15 text-success' : 'text-app-text-tertiary'
                            }`}
                            title="光学清晰度方差（FM）"
                        >
                            FM {fm}
                        </span>
                    )}

                    {photo.pickRole === 'primary' && (
                        <span className="shrink-0 rounded-[3px] bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#111113]">
                            主选
                        </span>
                    )}
                    {photo.pickRole === 'backup' && (
                        <span className="shrink-0 rounded-[3px] border border-app-border-strong bg-input px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-app-text">
                            备选
                        </span>
                    )}
                    {reviewMode ? (
                        <span
                            className={`shrink-0 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-medium ${
                                draftVerdict === 'keep'
                                    ? 'bg-success/15 text-success'
                                    : draftVerdict === 'reject'
                                        ? 'bg-danger/15 text-danger'
                                        : 'bg-white/[0.06] text-app-text-secondary'
                            }`}
                            title={photo.reason}
                        >
                            {draftVerdict === 'keep' ? '暂留' : draftVerdict === 'reject' ? '暂汰' : `未定 (${label})`}
                        </span>
                    ) : (
                        <span
                            className={`shrink-0 rounded-[3px] border px-1.5 py-0.5 text-[10.5px] font-medium ${
                                verdicts[photo.verdict]
                                    ? `${verdicts[photo.verdict][2]} ${verdicts[photo.verdict][1]}`
                                    : 'border-app-border bg-input text-app-text-tertiary'
                            }`}
                            title={photo.reason}
                        >
                            {label}
                            {photo.score != null ? ` · ${Math.round(photo.score)}` : ''}
                        </span>
                    )}
                </>
            )}
            {children}
        </header>
    );
}

export default function CompareView({
    leftPhoto,
    rightPhoto,
    groupInfo,
    groupFrameItems = [],
    reviewMode = null,
    deepInspect = null,
    initialViewState = null,
    onPickLeft,
    onPickRight,
    onPickBoth,
    onSetVerdict,
    onSwap,
    onSelectLeftFile,
    onSelectRightFile,
    onActiveFileChange,
    onInspectFace,
    onClose,
    suspended,
    shortcutHints = { keep: 'P', reject: 'X', review: 'U' },
    keybindings = null,
}) {
    const [activeSide, setActiveSide] = useState(initialViewState?.activeSide ?? 1);
    const [zoomScale, setZoomScale] = useState(initialViewState?.zoomScale ?? 1);
    const [{ panX, panY }, setPan] = useState(
        initialViewState ? { panX: initialViewState.panX || 0, panY: initialViewState.panY || 0 } : origin
    );
    const [moreMenuOpen, setMoreMenuOpen] = useState(false);
    const [lockConfirm, setLockConfirm] = useState(null); // { conflicts: [{ fileName, fromVerdict, toVerdict }], onConfirm }
    const [discardAllConfirm, setDiscardAllConfirm] = useState(false);
    const [exitDraftConfirm, setExitDraftConfirm] = useState(false);
    const drag = useRef(null);
    const moreMenuRef = useRef(null);
    const cancelBtnRef = useRef(null);
    const rightImgRef = useRef(null);
    const rightGhostRef = useRef(null);
    const rightInAnimRef = useRef(null);
    const rightGhostAnimRef = useRef(null);
    const rightSlideDirRef = useRef(0);
    const prevRightPhotoRef = useRef(rightPhoto);
    const [rightGhost, setRightGhost] = useState(null);
    const syncZoom = zoomScale > 1.01;

    // Sync active side's fileName up to parent so the right Inspector stays 100% locked to the active side
    useEffect(() => {
        const activeFile = (activeSide && rightPhoto) ? rightPhoto.fileName : leftPhoto?.fileName;
        if (activeFile && onActiveFileChange) onActiveFileChange(activeFile);
    }, [activeSide, leftPhoto?.fileName, rightPhoto?.fileName, onActiveFileChange]);

    const triggerRightSelect = (nextFile, direction = 1) => {
        if (!nextFile || nextFile === rightPhoto?.fileName) {
            onSelectRightFile?.(nextFile);
            return;
        }
        rightSlideDirRef.current = direction;
        if (rightPhoto?.src && !prefersReducedMotion()) {
            setRightGhost({
                id: `${Date.now()}-${Math.random()}`,
                src: rightPhoto.src,
                direction,
            });
        }
        onSelectRightFile?.(nextFile);
    };

    useLayoutEffect(() => {
        const prev = prevRightPhotoRef.current;
        prevRightPhotoRef.current = rightPhoto;
        if (!rightPhoto || prev?.fileName === rightPhoto.fileName) return;
        const dir = rightSlideDirRef.current || 1;
        rightSlideDirRef.current = 0;
        if (prefersReducedMotion() || syncZoom || !rightImgRef.current) return;
        const fromY = dir > 0 ? 36 : -36;
        runInterruptibleAnimation(
            rightImgRef.current,
            [
                { transform: `translate3d(0, ${fromY}px, 0)`, opacity: 0 },
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            ],
            { duration: DUR_VERDICT, easing: EASE_ENTER, willChange: 'transform, opacity' },
            rightInAnimRef
        );
    }, [rightPhoto?.fileName, syncZoom]);

    useLayoutEffect(() => {
        if (!rightGhost || !rightGhostRef.current) return;
        const ghostId = rightGhost.id;
        if (prefersReducedMotion() || syncZoom) {
            setRightGhost(null);
            return;
        }
        const toY = rightGhost.direction > 0 ? -36 : 36;
        runInterruptibleAnimation(
            rightGhostRef.current,
            [
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
                { transform: `translate3d(0, ${toY}px, 0)`, opacity: 0 },
            ],
            {
                duration: DUR_VERDICT,
                easing: EASE_EXIT,
                fill: 'forwards',
                willChange: 'transform, opacity',
                onFinish: () => setRightGhost((cur) => (cur?.id === ghostId ? null : cur)),
            },
            rightGhostAnimRef
        );
    }, [rightGhost, syncZoom]);

    const candidates = useMemo(() => {
        if (reviewMode) {
            return (reviewMode.frameItems || [])
                .filter((item) => !item.isFailed && item.fileName !== leftPhoto?.fileName)
                .map((item) => item.fileName);
        }
        return groupInfo?.files?.filter((name) => name !== leftPhoto?.fileName) ?? [];
    }, [reviewMode, groupInfo, leftPhoto?.fileName]);

    const paired = Boolean(leftPhoto && rightPhoto && leftPhoto.fileName !== rightPhoto.fileName);
    const hasSubDialog = Boolean(lockConfirm || discardAllConfirm || exitDraftConfirm);

    useEffect(() => {
        if (!moreMenuOpen) return;
        const onDown = (e) => {
            if (!moreMenuRef.current?.contains(e.target)) setMoreMenuOpen(false);
        };
        window.addEventListener('pointerdown', onDown);
        return () => window.removeEventListener('pointerdown', onDown);
    }, [moreMenuOpen]);

    useEffect(() => {
        if (hasSubDialog) {
            setTimeout(() => cancelBtnRef.current?.focus(), 0);
        }
    }, [hasSubDialog]);

    function toggleZoom() {
        drag.current = null;
        setPan(origin);
        setZoomScale((prev) => (prev > 1.01 ? 1 : DEFAULT_ZOOM));
    }

    const getViewState = () => ({ activeSide, zoomScale, panX, panY });

    const frameByFile = useMemo(() => {
        const map = new Map();
        if (reviewMode?.frameItems) {
            for (const item of reviewMode.frameItems) map.set(item.fileName, item);
        }
        return map;
    }, [reviewMode]);

    // Check if an intended draft update would alter any manually locked frame
    const applyDraftWithLockGuard = (updates, afterApply) => {
        if (!reviewMode) return;
        const conflicts = [];
        for (const [fileName, nextVerdict] of Object.entries(updates)) {
            const info = frameByFile.get(fileName);
            if (!info?.isLocked) continue;
            if (nextVerdict && nextVerdict !== info.verdict) {
                conflicts.push({ fileName, fromVerdict: info.verdict, toVerdict: nextVerdict });
            }
        }
        const run = () => {
            reviewMode.onDraftAction(updates);
            afterApply?.();
        };
        if (conflicts.length > 0) {
            setLockConfirm({ conflicts, onConfirm: run });
        } else {
            run();
        }
    };

    // Find next undecided readable frame after applying a pair decision
    const findNextUndecided = (updates, excludeFiles) => {
        if (!reviewMode) return null;
        const nextDraft = { ...(reviewMode.draft || {}), ...updates };
        const exclude = new Set(excludeFiles);
        for (const item of reviewMode.frameItems || []) {
            if (item.isFailed || item.isUnanalyzed) continue;
            if (exclude.has(item.fileName)) continue;
            if (!nextDraft[item.fileName]) return item.fileName;
        }
        return null;
    };

    const handleReviewPairAction = (action) => {
        if (!reviewMode || !paired) return;
        const leftName = leftPhoto.fileName;
        const rightName = rightPhoto.fileName;
        if (action === 'keep_left') {
            const updates = { [leftName]: 'keep', [rightName]: 'reject' };
            applyDraftWithLockGuard(updates, () => {
                const next = findNextUndecided(updates, [leftName, rightName]);
                if (next && onSelectRightFile) onSelectRightFile(next);
            });
        } else if (action === 'keep_right') {
            const updates = { [rightName]: 'keep', [leftName]: 'reject' };
            applyDraftWithLockGuard(updates, () => {
                const next = findNextUndecided(updates, [leftName, rightName]);
                if (next && onSelectLeftFile) onSelectLeftFile(next);
            });
        } else if (action === 'keep_both') {
            const updates = { [leftName]: 'keep', [rightName]: 'keep' };
            applyDraftWithLockGuard(updates, () => {
                const next = findNextUndecided(updates, [leftName, rightName]);
                if (next && onSelectRightFile) onSelectRightFile(next);
            });
        }
    };

    const handleSingleSideDraft = (fileName, verdict) => {
        if (!reviewMode || !fileName) return;
        // 'review' key (U) means undecided in burst review mode
        const nextVal = verdict === 'review' ? undefined : verdict;
        applyDraftWithLockGuard({ [fileName]: nextVal });
    };

    const requestClose = () => {
        if (reviewMode && reviewMode.hasCurrentDraft && !reviewMode.isQueueRoundEnd) {
            setExitDraftConfirm(true);
            return;
        }
        onClose();
    };

    useEffect(() => {
        if (suspended) return;
        function handleKey(event) {
            if (
                event.defaultPrevented ||
                event.isComposing ||
                event.target?.closest?.('input, textarea, select, [contenteditable="true"]')
            ) return;

            if (hasSubDialog) {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    setLockConfirm(null);
                    setDiscardAllConfirm(false);
                    setExitDraftConfirm(false);
                }
                return;
            }

            if (moreMenuOpen && event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setMoreMenuOpen(false);
                return;
            }

            const key = event.key.toLowerCase();
            if (reviewMode?.isQueueRoundEnd) {
                if (key === 'escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    onClose();
                }
                return;
            }

            const noMod = !event.metaKey && !event.ctrlKey && !event.altKey;
            const shiftArrow = noMod && event.shiftKey && (key === 'arrowleft' || key === 'arrowright');
            if (shiftArrow) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat && paired) {
                    if (reviewMode) handleReviewPairAction(key === 'arrowleft' ? 'keep_left' : 'keep_right');
                    else if (key === 'arrowleft') onPickLeft?.();
                    else onPickRight?.();
                }
                return;
            }
            const verdict = keybindings
                ? ['keep', 'review', 'reject'].find((name) => matchesBinding(event, keybindings[name]))
                : (noMod ? Object.keys(shortcutHints).find((name) => shortcutHints[name] === key.toUpperCase()) : null);
            const isZoomKey = keybindings ? matchesBinding(event, keybindings.zoom) : (noMod && key === 'z');
            const isCompareKey = keybindings ? matchesBinding(event, keybindings.compare) : (noMod && key === 'c');
            const isNavKey = noMod && !event.shiftKey && ['escape', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key);
            if (!verdict && !isZoomKey && !isCompareKey && !isNavKey) return;
            event.preventDefault();
            event.stopPropagation();

            if (noMod && !event.shiftKey && (key === 'arrowleft' || key === 'arrowright')) {
                setActiveSide(key === 'arrowleft' ? 0 : 1);
            } else if (noMod && !event.shiftKey && (key === 'arrowup' || key === 'arrowdown')) {
                if (!candidates.length || !rightPhoto) return;
                setActiveSide(1);
                const index = candidates.indexOf(rightPhoto.fileName);
                const dir = key === 'arrowup' ? -1 : 1;
                triggerRightSelect(candidates[(index + candidates.length + dir) % candidates.length], dir);
            } else if (!event.repeat) {
                if (verdict) {
                    const targetPhoto = (activeSide && rightPhoto) ? rightPhoto : leftPhoto;
                    if (!targetPhoto) return;
                    if (reviewMode) handleSingleSideDraft(targetPhoto.fileName, verdict);
                    else onSetVerdict(targetPhoto.fileName, verdict);
                } else if (isZoomKey) {
                    toggleZoom();
                } else if (key === 'escape' || (isCompareKey && !reviewMode)) {
                    if (syncZoom) {
                        toggleZoom();
                    } else {
                        requestClose();
                    }
                }
            }
        }
        window.addEventListener('keydown', handleKey, true);
        return () => window.removeEventListener('keydown', handleKey, true);
    });

    function handleWheel(event) {
        const factor = event.deltaY < 0 ? 1.16 : 0.86;
        setZoomScale((prev) => {
            const next = Math.max(1, Math.min(4.5, Number((prev * factor).toFixed(2))));
            if (next <= 1.02) {
                setPan(origin);
                return 1;
            }
            return next;
        });
    }

    function startDrag(event) {
        if (!syncZoom || event.button !== 0 || drag.current) return;
        const node = event.currentTarget;
        node.setPointerCapture(event.pointerId);
        drag.current = {
            id: event.pointerId,
            offsetX: event.clientX - panX,
            offsetY: event.clientY - panY,
            maxX: (node.clientWidth * (zoomScale - 1)) / 2,
            maxY: (node.clientHeight * (zoomScale - 1)) / 2,
        };
    }

    function moveDrag(event) {
        const state = drag.current;
        if (!state || state.id !== event.pointerId) return;
        setPan({
            panX: Math.max(-state.maxX, Math.min(state.maxX, event.clientX - state.offsetX)),
            panY: Math.max(-state.maxY, Math.min(state.maxY, event.clientY - state.offsetY)),
        });
    }

    function endDrag(event) {
        if (drag.current?.id === event.pointerId) drag.current = null;
    }

    const isFileDeepInspecting = (fileName) => Boolean(
        fileName
        && deepInspect?.isActive
        && deepInspect.files?.includes(fileName)
        && !deepInspect.completedFiles?.includes(fileName)
    );

    const reviewUninspectedFiles = useMemo(() => {
        if (!reviewMode?.frameItems?.length) return [];
        const files = reviewMode.frameItems
            .filter((item) => !item.isFailed && !item.isUnanalyzed && (item.faceSummary?.uninspectedCount || 0) > 0)
            .map((item) => item.fileName);
        if (files.length <= 1) return files;
        const leftName = leftPhoto?.fileName;
        const rightName = rightPhoto?.fileName;
        return files.slice().sort((a, b) => {
            const rank = (name) => (name === leftName ? 0 : name === rightName ? 1 : 2);
            return rank(a) - rank(b);
        });
    }, [reviewMode?.frameItems, leftPhoto?.fileName, rightPhoto?.fileName]);

    const transform = syncZoom ? `translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})` : 'none';
    const headerProps = {
        bestFileName: reviewMode ? reviewMode.evaluation?.group?.bestFileName : groupInfo?.bestFileName,
        reviewMode,
        onSetVerdict,
        onInspectFace: onInspectFace ? (fileName) => onInspectFace(fileName, getViewState()) : undefined,
        shortcutHints,
    };

    // Review-mode group readiness calculations
    const evaluation = reviewMode?.evaluation;
    const readableFrames = reviewMode ? (reviewMode.frameItems || []).filter((f) => !f.isFailed && !f.isUnanalyzed) : [];
    const failedFrames = reviewMode ? (reviewMode.frameItems || []).filter((f) => f.isFailed) : [];
    const unanalyzedFrames = reviewMode ? (reviewMode.frameItems || []).filter((f) => f.isUnanalyzed) : [];
    const draft = reviewMode?.draft || {};

    const decidedReadable = readableFrames.filter((f) => draft[f.fileName] === 'keep' || draft[f.fileName] === 'reject');
    const keepDraftCount = readableFrames.filter((f) => draft[f.fileName] === 'keep').length;
    const rejectDraftCount = readableFrames.filter((f) => draft[f.fileName] === 'reject').length;
    const allReadableDecided = readableFrames.length > 0 && decidedReadable.length === readableFrames.length;
    const allReadableRejected = allReadableDecided && keepDraftCount === 0 && rejectDraftCount > 0;
    const hasPartialBlocked = failedFrames.length > 0 || unanalyzedFrames.length > 0;

    const handlePrimaryCommit = () => {
        if (!reviewMode) return;
        if (hasPartialBlocked) {
            if (decidedReadable.length > 0) reviewMode.onSaveReadablePartial?.();
            return;
        }
        if (!allReadableDecided) return;
        if (allReadableRejected) {
            setDiscardAllConfirm(true);
            return;
        }
        reviewMode.onCommitGroup?.({ status: 'confirmed' });
    };

    // End-of-round summary view
    if (reviewMode?.isQueueRoundEnd) {
        const { confirmedCount = 0, deferredCount = 0 } = reviewMode.roundSummary || {};
        return (
            <section aria-label="连拍复核小结" className="flex h-full min-h-0 flex-col bg-stage text-app-text">
                <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-app-border bg-card px-4">
                    <span className="font-mono text-[11px] font-medium text-accent">本轮连拍复核完成</span>
                    <button type="button" className="toolbar-chip toolbar-chip-bordered" onClick={onClose}>
                        <X size={12} />
                        返回选片
                    </button>
                </div>
                <div className="flex flex-1 items-center justify-center p-6">
                    <div className="w-full max-w-md rounded-[6px] border border-app-border-strong bg-card p-6 text-center shadow-2xl">
                        <div className="text-base font-semibold text-app-text">
                            已确认 {confirmedCount} 组{deferredCount > 0 ? `，稍后看 ${deferredCount} 组` : ''}
                        </div>
                        <p className="mt-2 text-xs text-app-text-secondary">
                            {deferredCount > 0
                                ? '稍后看的连拍组仍保留本次会话草稿，你可以继续复核或先返回选片工作台。'
                                : '当前所有待看连拍组均已完成人工定案。'}
                        </p>
                        <div className="mt-5 flex items-center justify-center gap-2.5">
                            {deferredCount > 0 && (
                                <button type="button" className="btn-primary" onClick={reviewMode.onContinueDeferred}>
                                    继续看剩余 {deferredCount} 组
                                </button>
                            )}
                            <button type="button" className="btn-secondary" onClick={onClose}>
                                返回选片
                            </button>
                        </div>
                    </div>
                </div>
            </section>
        );
    }

    return (
        <section aria-label={reviewMode ? '待看连拍对比' : '双图对比'} className="relative flex h-full min-h-0 flex-col bg-stage text-xs text-app-text">
            {/* Unified single 34px Compare Context Bar (shared by free / burst / reviewQueue) */}
            <div className="flex h-[34px] shrink-0 items-center gap-2 border-b border-app-border bg-card px-3">
                <div className="flex min-w-0 items-center gap-2">
                    {reviewMode ? (
                        <>
                            <span className="shrink-0 rounded-[4px] border border-warning/45 bg-warning/12 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-warning">
                                {reviewMode.isSingleGroup
                                    ? '对比本组'
                                    : `待看 ${reviewMode.queueIndex + 1}/${reviewMode.queueTotal}`}
                            </span>
                            <span className="truncate font-medium text-app-text" title={(evaluation?.allReasons || []).map((r) => r.label).join(' · ')}>
                                {evaluation?.primaryReason?.label || '需要人工确认'}
                            </span>
                            {evaluation?.allReasons?.length > 1 && (
                                <span className="hidden truncate font-mono text-[10px] text-app-text-tertiary xl:inline">
                                    · 另有 {evaluation.allReasons.slice(1).map((r) => r.shortLabel || r.label).join('、')}
                                </span>
                            )}
                            {reviewMode.includesOutsideFilter && (
                                <span className="hidden shrink-0 rounded-[3px] border border-app-border bg-input px-1.5 py-0.5 text-[10px] text-app-text-secondary md:inline">
                                    含筛选外照片
                                </span>
                            )}
                        </>
                    ) : (
                        <>
                            <span className="shrink-0 font-medium text-app-text">
                                {groupInfo?.size > 1 ? `对比 · 连拍 ${groupInfo.size} 张` : '双图对比'}
                            </span>
                            <span className="hidden font-mono text-[10px] text-app-text-tertiary lg:inline">
                                ← → 切换活动侧 · ⇧← 留左 · ⇧→ 留右 · ↑ ↓ 换候选
                            </span>
                        </>
                    )}
                </div>

                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                    {deepInspect?.isActive && deepInspect.onCancelDeepInspect && (
                        <button
                            type="button"
                            className="toolbar-chip toolbar-chip-bordered border-app-border-strong bg-card-soft text-app-text hover:border-danger/60 hover:bg-danger/10 hover:text-danger"
                            onClick={deepInspect.onCancelDeepInspect}
                            title="停止细查剩余人脸，已完成的结果与人工判定均会保留"
                        >
                            <Loader2 size={11} className="animate-spin" />
                            <span>
                                停止补查{deepInspect.files?.length > 1 ? ` · ${deepInspect.completedFiles?.length || 0}/${deepInspect.files.length}` : ''}
                            </span>
                        </button>
                    )}
                    {(!reviewMode || readableFrames.length > 0) && (
                        <button
                            type="button"
                            className={`toolbar-chip toolbar-chip-bordered h-6 px-2 ${syncZoom ? 'toolbar-chip-active' : ''}`}
                            aria-pressed={syncZoom}
                            onClick={toggleZoom}
                        >
                            {syncZoom ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                            {syncZoom ? `${zoomScale.toFixed(1)}×` : '同步放大'}
                            <kbd className="kbd-cap ml-0.5">Z</kbd>
                        </button>
                    )}
                    {(!reviewMode || readableFrames.length >= 2) && (
                        <button type="button" className="toolbar-chip toolbar-chip-bordered h-6 px-2" disabled={!paired} onClick={onSwap}>
                            <ArrowLeftRight size={11} />
                            互换
                        </button>
                    )}
                    {reviewMode?.draftUndoAvailable && (
                        <button
                            type="button"
                            className="toolbar-chip toolbar-chip-bordered h-6 px-2"
                            onClick={reviewMode.onUndoDraft}
                            title="撤销本组草稿最近一步"
                        >
                            <Undo2 size={11} />
                            撤一步
                        </button>
                    )}
                    {reviewMode && !reviewMode.isSingleGroup && (
                        <button
                            type="button"
                            className="toolbar-chip toolbar-chip-bordered h-6 px-2"
                            onClick={reviewMode.onDeferGroup}
                            title="移到本轮末尾，保留当前草稿"
                        >
                            <Clock size={11} />
                            稍后看
                        </button>
                    )}
                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-6 px-2" onClick={requestClose}>
                        <X size={11} />
                        退出
                        <kbd className="kbd-cap ml-0.5">Esc</kbd>
                    </button>
                </div>
            </div>

            {/* Main Stage Area */}
            {reviewMode && readableFrames.length === 0 ? (
                /* All frames unreadable / failed */
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-[6px] border border-danger/35 bg-danger/10 text-danger">
                        <ImageOff className="h-6 w-6" />
                    </div>
                    <div className="text-sm font-semibold text-app-text">
                        {unanalyzedFrames.length > 0 && failedFrames.length === 0
                            ? `本组 ${unanalyzedFrames.length} 张照片尚未完成质检`
                            : `本组 ${failedFrames.length || evaluation?.group?.size || 0} 张照片均读取失败`}
                    </div>
                    <div className="max-w-lg text-xs text-app-text-secondary">
                        {failedFrames.length > 0
                            ? `失败文件：${failedFrames.map((f) => `${f.fileName}${f.reason ? `（${f.reason}）` : ''}`).join('；')}。无法读取的帧不会自动判淘汰。`
                            : '请先继续质检完成后再确认本组取舍。'}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                        {failedFrames.length > 0 && reviewMode.onRetryFailedFiles && (
                            <button
                                type="button"
                                className="btn-primary"
                                onClick={() => reviewMode.onRetryFailedFiles(failedFrames.map((f) => f.fileName))}
                            >
                                <RefreshCw className="h-3.5 w-3.5" />
                                重试读取（仅 {failedFrames.length} 张失败帧）
                            </button>
                        )}
                        {unanalyzedFrames.length > 0 && reviewMode.onContinueScan && (
                            <button type="button" className="btn-primary" onClick={reviewMode.onContinueScan}>
                                继续质检
                            </button>
                        )}
                        {reviewMode.onLocateFolder && (
                            <button type="button" className="btn-secondary" onClick={reviewMode.onLocateFolder}>
                                <FolderOpen className="h-3.5 w-3.5" />
                                在文件夹中定位
                            </button>
                        )}
                        {!reviewMode.isSingleGroup && (
                            <button type="button" className="btn-secondary" onClick={reviewMode.onDeferGroup}>
                                稍后看
                            </button>
                        )}
                    </div>
                </div>
            ) : reviewMode && readableFrames.length === 1 ? (
                /* Single readable frame mode */
                <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/35 bg-warning/10 px-3 py-1.5 text-[11px] text-warning">
                        <span className="flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            仅 1/{evaluation?.group?.size} 可读
                            {failedFrames.length > 0 && ` · 读取失败：${failedFrames.map((f) => f.fileName).join('、')}`}
                            {unanalyzedFrames.length > 0 && ` · 未质检：${unanalyzedFrames.length} 张`}
                        </span>
                        <div className="flex items-center gap-2">
                            {failedFrames.length > 0 && reviewMode.onRetryFailedFiles && (
                                <button
                                    type="button"
                                    className="notice-action"
                                    onClick={() => reviewMode.onRetryFailedFiles(failedFrames.map((f) => f.fileName))}
                                >
                                    重试失败帧
                                </button>
                            )}
                            {unanalyzedFrames.length > 0 && reviewMode.onContinueScan && (
                                <button type="button" className="notice-action" onClick={reviewMode.onContinueScan}>
                                    继续质检
                                </button>
                            )}
                        </div>
                    </div>
                    <PhotoHeader
                        sideLabel="可读"
                        active={true}
                        onActivate={() => setActiveSide(0)}
                        photo={leftPhoto}
                        peerPhoto={null}
                        draftVerdict={leftPhoto ? draft[leftPhoto.fileName] : undefined}
                        isFileDeepInspecting={isFileDeepInspecting(leftPhoto?.fileName)}
                        {...headerProps}
                    />
                    <div
                        onWheel={handleWheel}
                        onDoubleClick={toggleZoom}
                        className="relative grid min-h-0 flex-1 place-items-center overflow-hidden bg-stage p-3 text-app-text-tertiary"
                    >
                        {leftPhoto?.src ? (
                            <img
                                src={leftPhoto.src}
                                alt={leftPhoto.fileName}
                                draggable={false}
                                className={`h-full min-h-0 w-full min-w-0 select-none object-contain ${
                                    syncZoom ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                                }`}
                                style={{ transform, WebkitUserSelect: 'none' }}
                                onPointerDown={startDrag}
                                onPointerMove={moveDrag}
                                onPointerUp={endDrag}
                                onPointerCancel={endDrag}
                                onLostPointerCapture={endDrag}
                            />
                        ) : (
                            <span className="font-mono text-xs">等待预览…</span>
                        )}
                    </div>
                </div>
            ) : (
                /* Standard Dual-Image Stage */
                <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[auto_minmax(0,1fr)] gap-px bg-app-border">
                    <PhotoHeader
                        sideLabel="左"
                        active={!activeSide}
                        onActivate={() => setActiveSide(0)}
                        photo={leftPhoto}
                        peerPhoto={rightPhoto}
                        draftVerdict={leftPhoto ? draft[leftPhoto.fileName] : undefined}
                        isFileDeepInspecting={isFileDeepInspecting(leftPhoto?.fileName)}
                        {...headerProps}
                    />
                    <PhotoHeader
                        sideLabel="右"
                        active={Boolean(activeSide)}
                        onActivate={() => setActiveSide(1)}
                        photo={rightPhoto}
                        peerPhoto={leftPhoto}
                        draftVerdict={rightPhoto ? draft[rightPhoto.fileName] : undefined}
                        isFileDeepInspecting={isFileDeepInspecting(rightPhoto?.fileName)}
                        {...headerProps}
                    >
                        {candidates.length > 0 && onSelectRightFile && (
                            <CandidatePicker
                                files={candidates}
                                current={rightPhoto?.fileName}
                                onSelect={(nextFile) => {
                                    const curIdx = candidates.indexOf(rightPhoto?.fileName);
                                    const nextIdx = candidates.indexOf(nextFile);
                                    triggerRightSelect(nextFile, nextIdx < curIdx ? -1 : 1);
                                }}
                            />
                        )}
                    </PhotoHeader>
                    {[leftPhoto, rightPhoto].map((photo, side) => (
                        <div
                            key={side}
                            onPointerDown={() => setActiveSide(side)}
                            onWheel={handleWheel}
                            onDoubleClick={toggleZoom}
                            className="relative grid min-h-0 min-w-0 place-items-center overflow-hidden bg-stage p-3 text-app-text-tertiary"
                        >
                            {syncZoom && (
                                <>
                                    <span className="pointer-events-none absolute left-3 top-3 z-10 h-3 w-3 border-l border-t border-accent/70" />
                                    <span className="pointer-events-none absolute right-3 top-3 z-10 h-3 w-3 border-r border-t border-accent/70" />
                                    <span className="pointer-events-none absolute bottom-3 left-3 z-10 h-3 w-3 border-b border-l border-accent/70" />
                                    <span className="pointer-events-none absolute bottom-3 right-3 z-10 h-3 w-3 border-b border-r border-accent/70" />
                                </>
                            )}
                            {side === 1 && !syncZoom && rightGhost?.src && (
                                <div
                                    ref={rightGhostRef}
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-3"
                                >
                                    <img
                                        src={rightGhost.src}
                                        alt=""
                                        draggable={false}
                                        className="h-full min-h-0 w-full min-w-0 select-none object-contain"
                                    />
                                </div>
                            )}
                            {photo?.src ? (
                                <img
                                    ref={side === 1 ? rightImgRef : undefined}
                                    src={photo.src}
                                    alt={photo.fileName}
                                    draggable={false}
                                    className={`h-full min-h-0 w-full min-w-0 select-none object-contain ${
                                        syncZoom ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                                    }`}
                                    style={{ transform, WebkitUserSelect: 'none' }}
                                    onPointerDown={startDrag}
                                    onPointerMove={moveDrag}
                                    onPointerUp={endDrag}
                                    onPointerCancel={endDrag}
                                    onLostPointerCapture={endDrag}
                                />
                            ) : (
                                <span className="font-mono text-xs">{photo ? '等待预览…' : '暂无对比照片'}</span>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Unified Bottom Action Bar (shared across free / burst / reviewQueue) */}
            {reviewMode ? (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-app-border bg-card px-3 py-2">
                    {/* Group thumbnails strip protecting 3rd+ candidates */}
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                        <span className="shrink-0 font-mono text-[10.5px] text-app-text-secondary">
                            本组 {evaluation?.group?.size || 0} 张
                        </span>
                        {(reviewMode.frameItems || []).map((item, idx) => {
                            const isLeft = leftPhoto?.fileName === item.fileName;
                            const isRight = rightPhoto?.fileName === item.fileName;
                            const dVal = draft[item.fileName];
                            const slotLabel = isLeft ? '左' : isRight ? '右' : item.isFailed ? '失败' : item.isUnanalyzed ? '未检' : dVal === 'keep' ? '留' : dVal === 'reject' ? '汰' : '未看';
                            return (
                                <button
                                    key={item.fileName}
                                    type="button"
                                    disabled={item.isFailed}
                                    onClick={() => {
                                        if (item.isFailed) return;
                                        if (isLeft) { setActiveSide(0); return; }
                                        if (isRight) { setActiveSide(1); return; }
                                        if (readableFrames.length === 1) {
                                            onSelectLeftFile?.(item.fileName);
                                        } else {
                                            setActiveSide(1);
                                            onSelectRightFile?.(item.fileName);
                                        }
                                    }}
                                    title={`${item.fileName}${item.isLocked ? ' · 人工锁定' : ''}${item.reason ? ` · ${item.reason}` : ''}`}
                                    className={`relative flex h-11 w-[74px] shrink-0 items-center gap-1.5 overflow-hidden rounded-[4px] border px-1.5 text-left transition-colors ${
                                        isLeft || isRight
                                            ? 'border-app-text bg-card-soft ring-1 ring-app-text/40'
                                            : dVal === 'keep'
                                                ? 'border-success/55 bg-success/10'
                                                : dVal === 'reject'
                                                    ? 'border-danger/45 bg-danger/8 opacity-75'
                                                    : item.isFailed
                                                        ? 'border-app-border bg-input opacity-55'
                                                        : 'border-app-border bg-input hover:border-app-border-strong'
                                    }`}
                                >
                                    <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-[2px] bg-stage-deep">
                                        {item.src && !item.isFailed ? (
                                            <img src={item.src} alt="" draggable={false} className="h-full w-full object-cover" />
                                        ) : (
                                            <span className="flex h-full w-full items-center justify-center text-app-text-tertiary">
                                                <ImageOff size={12} />
                                            </span>
                                        )}
                                        {item.isLocked && (
                                            <LockKeyhole size={9} className="absolute right-0.5 top-0.5 rounded bg-black/80 p-[1px] text-app-text" />
                                        )}
                                    </div>
                                    <div className="flex min-w-0 flex-1 flex-col leading-tight">
                                        <span className="font-mono text-[10px] text-app-text-tertiary">
                                            {String(idx + 1).padStart(2, '0')}
                                        </span>
                                        <span className={`truncate text-[10px] font-medium ${
                                            dVal === 'keep' ? 'text-success'
                                                : dVal === 'reject' ? 'text-danger'
                                                    : (isLeft || isRight) ? 'text-app-text'
                                                        : item.isFailed ? 'text-danger'
                                                            : 'text-app-text-secondary'
                                        }`}>
                                            {slotLabel}
                                        </span>
                                    </div>
                                    {(dVal === 'keep' || dVal === 'reject') && (isLeft || isRight) && (
                                        <span className={`absolute bottom-0.5 right-1 font-mono text-[9px] font-semibold ${
                                            dVal === 'keep' ? 'text-success' : 'text-danger'
                                        }`}>
                                            {dVal === 'keep' ? '留' : '汰'}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {/* Action Controls */}
                    <div className="flex shrink-0 items-center gap-1.5">
                        {readableFrames.length >= 2 && (
                            <>
                                <button
                                    type="button"
                                    className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                                    disabled={!paired}
                                    title="留左汰右 (⇧←)"
                                    onClick={() => handleReviewPairAction('keep_left')}
                                >
                                    留左 <kbd className="kbd-cap">⇧←</kbd>
                                </button>
                                <button
                                    type="button"
                                    className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                                    disabled={!paired}
                                    title="留右汰左 (⇧→)"
                                    onClick={() => handleReviewPairAction('keep_right')}
                                >
                                    留右 <kbd className="kbd-cap">⇧→</kbd>
                                </button>
                                <button
                                    type="button"
                                    className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                                    disabled={!paired}
                                    onClick={() => handleReviewPairAction('keep_both')}
                                >
                                    都留
                                </button>
                            </>
                        )}

                        {readableFrames.length === 1 && leftPhoto && (
                            <>
                                <button
                                    type="button"
                                    className={`toolbar-chip toolbar-chip-bordered ${draft[leftPhoto.fileName] === 'keep' ? 'border-success/60 bg-success/15 text-success' : ''}`}
                                    onClick={() => handleSingleSideDraft(leftPhoto.fileName, 'keep')}
                                >
                                    暂留
                                </button>
                                <button
                                    type="button"
                                    className={`toolbar-chip toolbar-chip-bordered ${draft[leftPhoto.fileName] === 'reject' ? 'border-danger/60 bg-danger/15 text-danger' : ''}`}
                                    onClick={() => handleSingleSideDraft(leftPhoto.fileName, 'reject')}
                                >
                                    暂汰
                                </button>
                            </>
                        )}

                        {/* More dropdown */}
                        <div ref={moreMenuRef} className="relative">
                            <button
                                type="button"
                                className="toolbar-chip toolbar-chip-bordered"
                                aria-expanded={moreMenuOpen}
                                onClick={() => setMoreMenuOpen((v) => !v)}
                            >
                                更多
                                <ChevronDown size={11} />
                            </button>
                            {moreMenuOpen && (
                                <div className="popover-panel absolute bottom-9 right-0 z-40 w-[184px] space-y-1 p-1.5">
                                    {!deepInspect?.isActive && !deepInspect?.isScanning && reviewUninspectedFiles.length > 0 && deepInspect?.onInspectRemainingFaces && (
                                        <button
                                            type="button"
                                            className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-warning hover:bg-warning/10"
                                            onClick={() => {
                                                setMoreMenuOpen(false);
                                                deepInspect.onInspectRemainingFaces(reviewUninspectedFiles);
                                            }}
                                        >
                                            <span className="flex items-center gap-1.5">
                                                <ScanFace size={12} />
                                                细查本组剩余人脸
                                            </span>
                                            <span className="font-mono text-[10px]">{reviewUninspectedFiles.length} 张</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-xs text-danger hover:bg-danger/10"
                                        onClick={() => { setMoreMenuOpen(false); setDiscardAllConfirm(true); }}
                                    >
                                        <span>整组不用（全淘汰）</span>
                                    </button>
                                    {reviewMode.hasCurrentDraft && (
                                        <button
                                            type="button"
                                            className="flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text-secondary hover:bg-card-soft hover:text-app-text"
                                            onClick={() => { setMoreMenuOpen(false); reviewMode.onClearCurrentDraft?.(); }}
                                        >
                                            <span>清空本组草稿</span>
                                        </button>
                                    )}
                                    {unanalyzedFrames.length > 0 && reviewMode.onContinueScan && (
                                        <button
                                            type="button"
                                            className="flex w-full items-center justify-between rounded-[4px] px-2.5 py-1.5 text-left text-xs text-accent hover:bg-accent/10"
                                            onClick={() => { setMoreMenuOpen(false); reviewMode.onContinueScan(); }}
                                        >
                                            <span>继续质检未完成帧</span>
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Commit CTA */}
                        {hasPartialBlocked ? (
                            <button
                                type="button"
                                className="btn-primary h-7 px-3 text-[11px]"
                                disabled={decidedReadable.length === 0}
                                onClick={handlePrimaryCommit}
                                title="仅提交已明确判定的可读帧，本组仍保持待看"
                            >
                                保存可读帧，仍待看
                            </button>
                        ) : allReadableDecided ? (
                            <button
                                type="button"
                                className="btn-primary h-7 px-3 text-[11px]"
                                onClick={handlePrimaryCommit}
                            >
                                <Check className="h-3.5 w-3.5" />
                                {allReadableRejected
                                    ? '整组不用…'
                                    : `确认 ${keepDraftCount} 留 ${rejectDraftCount} 淘汰${reviewMode.isSingleGroup ? '' : '，下一组'}`}
                            </button>
                        ) : (
                            <span className="hidden rounded-[4px] border border-app-border bg-input px-2 py-1 font-mono text-[10px] text-app-text-tertiary sm:inline">
                                还有 {readableFrames.length - decidedReadable.length} 张未定
                            </span>
                        )}
                    </div>
                </div>
            ) : (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-app-border bg-card px-3 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
                        {groupFrameItems.length > 0 && (
                            <>
                                <span className="shrink-0 font-mono text-[10.5px] text-app-text-secondary">
                                    本组 {groupFrameItems.length} 张
                                </span>
                                {groupFrameItems.map((item, idx) => {
                                    const isLeft = leftPhoto?.fileName === item.fileName;
                                    const isRight = rightPhoto?.fileName === item.fileName;
                                    const slotLabel = isLeft ? '左' : isRight ? '右' : (verdicts[item.verdict]?.[0] || '待检');
                                    return (
                                        <button
                                            key={item.fileName}
                                            type="button"
                                            onClick={() => {
                                                if (isLeft) { setActiveSide(0); return; }
                                                if (isRight) { setActiveSide(1); return; }
                                                setActiveSide(1);
                                                triggerRightSelect(item.fileName, 1);
                                            }}
                                            title={item.fileName}
                                            className={`relative flex h-11 w-[74px] shrink-0 items-center gap-1.5 overflow-hidden rounded-[4px] border px-1.5 text-left transition-colors ${
                                                isLeft || isRight
                                                    ? 'border-app-text bg-card-soft ring-1 ring-app-text/40'
                                                    : 'border-app-border bg-input hover:border-app-border-strong'
                                            }`}
                                        >
                                            <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-[2px] bg-stage-deep">
                                                {item.src ? (
                                                    <img src={item.src} alt="" draggable={false} className="h-full w-full object-cover" />
                                                ) : (
                                                    <span className="flex h-full w-full items-center justify-center text-app-text-tertiary">
                                                        <ImageOff size={12} />
                                                    </span>
                                                )}
                                            </div>
                                            <div className="flex min-w-0 flex-1 flex-col leading-tight">
                                                <span className="font-mono text-[10px] text-app-text-tertiary">
                                                    {String(idx + 1).padStart(2, '0')}
                                                </span>
                                                <span className={`truncate text-[10px] font-medium ${
                                                    isLeft || isRight ? 'text-app-text' : (verdicts[item.verdict]?.[1] || 'text-app-text-secondary')
                                                }`}>
                                                    {slotLabel}
                                                </span>
                                            </div>
                                        </button>
                                    );
                                })}
                            </>
                        )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                        <button
                            type="button"
                            className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                            disabled={!paired}
                            title="留左汰右 (⇧←)"
                            onClick={onPickLeft}
                        >
                            留左 <kbd className="kbd-cap">⇧←</kbd>
                        </button>
                        <button
                            type="button"
                            className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                            disabled={!paired}
                            title="留右汰左 (⇧→)"
                            onClick={onPickRight}
                        >
                            留右 <kbd className="kbd-cap">⇧→</kbd>
                        </button>
                        {onPickBoth && (
                            <button
                                type="button"
                                className="toolbar-chip toolbar-chip-bordered hover:border-success/55 hover:text-success"
                                disabled={!paired}
                                onClick={onPickBoth}
                            >
                                都留
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Sub-dialog 1: Overwriting manually locked frame confirmation (default Cancel) */}
            {lockConfirm && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="确认修改人工锁定帧"
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
                    onClick={() => setLockConfirm(null)}
                >
                    <div
                        className="w-full max-w-md rounded-[6px] border border-app-border-strong bg-card p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-2 text-sm font-semibold text-warning">
                            <LockKeyhole className="h-4 w-4" />
                            修改人工锁定判定
                        </div>
                        <p className="mt-2.5 text-xs leading-5 text-app-text-secondary">
                            {lockConfirm.conflicts.map((c) => (
                                `将 ${c.fileName} 从人工${verdictName(c.fromVerdict)}改为${verdictName(c.toVerdict)}`
                            )).join('；')}？取消则本次动作不生效。
                        </p>
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                ref={cancelBtnRef}
                                type="button"
                                className="btn-primary"
                                onClick={() => setLockConfirm(null)}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="btn-secondary border-warning/50 text-warning hover:bg-warning/10"
                                onClick={() => {
                                    const fn = lockConfirm.onConfirm;
                                    setLockConfirm(null);
                                    fn();
                                }}
                            >
                                确认修改
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Sub-dialog 2: Discard entire group confirmation (default Cancel) */}
            {discardAllConfirm && evaluation && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="确认整组不用"
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
                    onClick={() => setDiscardAllConfirm(false)}
                >
                    <div
                        className="w-full max-w-md rounded-[6px] border border-app-border-strong bg-card p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-2 text-sm font-semibold text-danger">
                            <AlertTriangle className="h-4 w-4" />
                            整组不用
                        </div>
                        <p className="mt-2.5 text-xs leading-5 text-app-text-secondary">
                            将本组 {readableFrames.length} 张可读照片全部标为淘汰
                            {evaluation.lockedFiles?.length > 0
                                ? `，其中 ${evaluation.lockedFiles.length} 张曾人工判定（${evaluation.lockedFiles.map((f) => `${f.fileName} 人工${verdictName(f.verdict)}`).join('、')}）`
                                : ''}
                            。原片不动，确认后记为人工定案，重开不再提醒（可 ⌘Z 撤销）。
                        </p>
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                ref={cancelBtnRef}
                                type="button"
                                className="btn-primary"
                                onClick={() => setDiscardAllConfirm(false)}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="btn-secondary border-danger/50 text-danger hover:bg-danger/10"
                                onClick={() => {
                                    setDiscardAllConfirm(false);
                                    reviewMode?.onCommitGroup?.({ status: 'discarded' });
                                }}
                            >
                                确认整组不用
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Sub-dialog 3: Exit with uncommitted draft */}
            {exitDraftConfirm && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="未提交复核草稿"
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
                    onClick={() => setExitDraftConfirm(false)}
                >
                    <div
                        className="w-full max-w-md rounded-[6px] border border-app-border-strong bg-card p-5 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="text-sm font-semibold text-app-text">本组有未提交的复核草稿</div>
                        <p className="mt-2 text-xs leading-5 text-app-text-secondary">
                            草稿不会写入正式判定或导出结果，且仅在本次打开项目期间有效。
                        </p>
                        <div className="mt-4 flex flex-wrap justify-end gap-2">
                            <button
                                ref={cancelBtnRef}
                                type="button"
                                className="btn-primary"
                                onClick={() => setExitDraftConfirm(false)}
                            >
                                留在这里
                            </button>
                            <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                    setExitDraftConfirm(false);
                                    reviewMode?.onExitKeepDraft?.();
                                }}
                            >
                                保留草稿并退出
                            </button>
                            <button
                                type="button"
                                className="btn-secondary border-danger/45 text-danger hover:bg-danger/10"
                                onClick={() => {
                                    setExitDraftConfirm(false);
                                    reviewMode?.onExitDiscardDraft?.();
                                }}
                            >
                                放弃草稿
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </section>
    );
}
