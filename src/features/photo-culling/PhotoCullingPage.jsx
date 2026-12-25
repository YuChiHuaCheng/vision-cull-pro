import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    ArrowLeft,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronsUpDown,
    ClipboardCheck,
    Columns2,
    Contrast,
    Crown,
    Download,
    Expand,
    Eye,
    FileCode2,
    Flag,
    Focus,
    Folder,
    FolderOpen,
    Grid2X2,
    History,
    Image as ImageIcon,
    Keyboard,
    Layers,
    LockKeyhole,
    MoreHorizontal,
    PanelLeftOpen,
    Play,
    RotateCcw,
    Search,
    SlidersHorizontal,
    Sparkles,
    Square,
    Star,
    Undo2,
    X,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import CompareView from './CompareView';
import CullingCompleteView from './CullingCompleteView';
import VirtualFilmstrip from './VirtualFilmstrip';
import InspectorPanel from './InspectorPanel';
import { buildOrderedFaceEntries } from './FaceInspectorPanel';
import KeepBestPreviewModal from './KeepBestPreviewModal';
import ExportReviewModal from './ExportReviewModal';
import CrossFrameFaceModal from './CrossFrameFaceModal';
import DeliverablesDrawer from './DeliverablesDrawer';
import SmartOrganizeDrawer from './SmartOrganizeDrawer';
import RollingCounter from '../../shared/motion/RollingCounter';
import RightDrawer from '../../shared/motion/RightDrawer';
import PageToast from '../../shared/motion/PageToast';
import {
    PRESET_LIST,
    SHORTCUT_PRESETS,
    detectPlatform,
    formatBindingText,
    getPresetBindings,
    matchesBinding,
} from '../../shared/shortcuts/keybindings';
import {
    DUR_VERDICT,
    DUR_VIEW,
    EASE_ENTER,
    EASE_EXIT,
    flashElement,
    playFlip,
    prefersReducedMotion,
    runInterruptibleAnimation,
} from '../../shared/motion/motion';
import {
    buildBurstGroups,
    buildSafeKeepBestBatchOverrides,
    evaluateBurstGroups,
} from '../../shared/results/burst-groups';
import { photoUrl } from '../../shared/bridge/photo-url';
import { Bridge } from '../../shared/bridge/electron-bridge';
import {
    buildFolderIndex,
    getFolderBreadcrumbs,
    getParentFolder,
} from '../../shared/results/folder-tree';
import {
    evaluateDeliverables,
    recordCopiedPhotosOnDeliverables,
} from '../../shared/results/deliverables';
import {
    buildRawJpgPairIndex,
    collapseRawJpgPairs,
    expandPairedFiles,
    inspectPairConflict,
} from '../../shared/results/raw-jpg-pairs';
import { buildCameraRoster } from '../../shared/results/timeline-sync';
import { clusterProjectFaces } from '../../shared/results/person-clusters';
import { buildSceneSegments } from '../../shared/results/scene-segments';
import {
    buildXmpResults,
    countDecisions,
    createOverrideEntry,
    DECISION_SOURCES,
    getDecisionSource,
    getFaceInspectionSummary,
    getFaceNormBox,
    indexDecisions,
    isOverrideLocked,
    keepBucket,
    matchesPickFilter,
    normalizePickRole,
    orderPhotos,
    PICK_ROLES,
    resolveVerdict,
    resultMapFromScanResults,
    reviewBucket,
    stackPhotos,
    VERDICTS,
} from '../../shared/results/photo-results';

function statusLabel(verdict) {
    if (verdict === VERDICTS.KEEP) return '保留';
    if (verdict === VERDICTS.REJECT) return '淘汰';
    if (verdict === VERDICTS.REVIEW) return '待定';
    if (verdict === VERDICTS.FAILED) return '失败';
    return '待检';
}

function sourceBadgeMeta(source) {
    if (source === DECISION_SOURCES.MANUAL || source === DECISION_SOURCES.GROUP_REVIEW) {
        return { label: '人工判定', locked: true, className: 'border-accent/40 bg-accent/10 text-accent' };
    }
    if (source === DECISION_SOURCES.BATCH_KEEP_BEST) {
        return { label: '批量留最佳', locked: false, className: 'border-app-border-strong bg-input text-app-text-secondary' };
    }
    if (source === DECISION_SOURCES.SMART_ADJUST) {
        return { label: '智能配额', locked: false, className: 'border-app-border-strong bg-input text-app-text-secondary' };
    }
    if (source === DECISION_SOURCES.MACHINE) {
        return { label: '机器建议', locked: false, className: 'border-app-border bg-input text-app-text-tertiary' };
    }
    return null;
}

function inferPhotoType(filename = '') {
    const ext = filename.split('.').pop()?.toLowerCase();
    if (!ext) return 'JPG';
    if (['cr2', 'cr3', 'nef', 'nrw', 'arw', 'raf', 'dng'].includes(ext)) return 'RAW';
    if (ext === 'png') return 'PNG';
    return 'JPG';
}

function getProjectProgress(total, processedCount) {
    if (!total) return 0;
    return Math.min(100, Math.round((processedCount / total) * 100));
}

function scoreLabel(score) {
    if (score >= 85) return '优秀';
    if (score >= 70) return '可用';
    if (score >= 50) return '待定';
    return '较弱';
}

function verdictPillClass(verdict) {
    if (verdict === VERDICTS.KEEP) return 'status-pill status-pill-success';
    if (verdict === VERDICTS.REJECT) return 'status-pill status-pill-danger';
    if (verdict === VERDICTS.REVIEW) return 'status-pill status-pill-warning';
    return 'status-pill status-pill-muted';
}

const queueLabels = {
    [VERDICTS.KEEP]: { all: '全部保留', unflagged: '无曝光提示', underexposed: '偏暗提示', overexposed: '偏亮提示' },
    [VERDICTS.REVIEW]: { all: '全部待定', priority: '优先检查', underexposed: '仅偏暗', overexposed: '仅偏亮' },
};

const ratings = [1, 2, 3, 4, 5];
const shortcutKeys = {
    lightroom: { keep: 'P', reject: 'X', review: 'U' },
    kjl: { keep: 'K', reject: 'J', review: 'L' },
};

function readStoredNumber(key, fallback, min, max) {
    try {
        const raw = Number(localStorage.getItem(key) ?? fallback);
        if (Number.isFinite(raw)) return Math.max(min, Math.min(max, raw));
    } catch {
        // Ignore storage errors in restricted environments.
    }
    return fallback;
}

function formatOpticalHud(metadata) {
    if (!metadata) return [];
    const items = [];
    if (metadata.focalLength) items.push(metadata.focalLength);
    if (metadata.aperture) items.push(metadata.aperture);
    if (metadata.shutterSpeed) items.push(metadata.shutterSpeed);
    if (metadata.iso != null && metadata.iso !== '') items.push(`ISO ${metadata.iso}`);
    if (metadata.exposureBias) items.push(metadata.exposureBias);
    return items;
}

function pickInitialReviewPair(evaluation, resultsByFile, overrides) {
    const readable = evaluation?.readableFiles || [];
    if (!readable.length) return { left: null, right: null };
    // Avoid putting a manually rejected frame in the first slot
    const preferredOrder = readable.slice().sort((a, b) => {
        const aManualReject = isOverrideLocked(overrides[a]) && resolveVerdict(a, resultsByFile, overrides) === 'reject';
        const bManualReject = isOverrideLocked(overrides[b]) && resolveVerdict(b, resultsByFile, overrides) === 'reject';
        if (aManualReject !== bManualReject) return aManualReject ? 1 : -1;
        if (a === evaluation.group.bestFileName) return -1;
        if (b === evaluation.group.bestFileName) return 1;
        return 0;
    });
    return {
        left: preferredOrder[0] || null,
        right: preferredOrder[1] || null,
    };
}

function PhotoView({
    src,
    name,
    faceSummary,
    imageSize,
    zoom,
    onZoomChange,
    onStep,
    pending,
    showFaceBoxes,
    onFocusEntry,
    deepMatte,
    transparentBg = false,
    imgRefExternal,
    enterMotion,
    onFaceRectsChange,
    selectedFaceKey,
    nextPreloadSrc,
}) {
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [swipeDx, setSwipeDx] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const drag = useRef(null);
    const containerRef = useRef(null);
    const image = useRef(null);
    const enterAnimRef = useRef(null);
    const markersRef = useRef(null);
    const markersAnimRef = useRef(null);
    const highlightRef = useRef(null);
    const highlightAnimRef = useRef(null);
    const prevHighlightBoxRef = useRef(null);
    const lastEnterMotionIdRef = useRef(null);
    const [nativeScale, setNativeScale] = useState(1);
    const [imgLayout, setImgLayout] = useState(null);
    const [failedSrc, setFailedSrc] = useState(null);

    const setImageRefs = useCallback(
        (node) => {
            image.current = node;
            if (imgRefExternal) imgRefExternal.current = node;
        },
        [imgRefExternal]
    );

    useEffect(() => {
        setPan({ x: 0, y: 0 });
        setSwipeDx(0);
    }, [zoom?.photo, zoom?.faceKey, name]);

    useEffect(() => {
        setFailedSrc(null);
        prevHighlightBoxRef.current = null;
    }, [name]);

    const overlayEntries = useMemo(
        () => buildOrderedFaceEntries(faceSummary, imageSize, 'all').allEntries,
        [faceSummary, imageSize]
    );

    const problemEntries = useMemo(
        () => overlayEntries.filter((entry) => entry.needsAttention),
        [overlayEntries]
    );

    const visibleMarkers = showFaceBoxes ? overlayEntries : problemEntries;

    const selectedFaceEntry = useMemo(
        () => (selectedFaceKey ? overlayEntries.find((entry) => entry.key === selectedFaceKey) || null : null),
        [overlayEntries, selectedFaceKey]
    );

    const measureLayout = useCallback(() => {
        const element = image.current;
        const container = containerRef.current;
        if (!element || !container || !src) return;
        if (element.clientWidth && element.naturalWidth) {
            setNativeScale(element.naturalWidth / (element.clientWidth * window.devicePixelRatio));
        }
        const width = element.offsetWidth;
        const height = element.offsetHeight;
        if (width > 0 && height > 0) {
            const nextLayout = {
                left: element.offsetLeft,
                top: element.offsetTop,
                width,
                height,
            };
            setImgLayout((prev) =>
                prev &&
                Math.abs(prev.left - nextLayout.left) < 0.5 &&
                Math.abs(prev.top - nextLayout.top) < 0.5 &&
                Math.abs(prev.width - nextLayout.width) < 0.5 &&
                Math.abs(prev.height - nextLayout.height) < 0.5
                    ? prev
                    : nextLayout
            );
            if (onFaceRectsChange && overlayEntries.length > 0) {
                const cRect = container.getBoundingClientRect();
                const rects = {};
                for (const entry of overlayEntries) {
                    const b = entry.box;
                    if (!b || b.w <= 0 || b.h <= 0) continue;
                    rects[entry.key] = {
                        left: cRect.left + nextLayout.left + b.x * nextLayout.width,
                        top: cRect.top + nextLayout.top + b.y * nextLayout.height,
                        width: b.w * nextLayout.width,
                        height: b.h * nextLayout.height,
                    };
                }
                onFaceRectsChange(name, rects);
            }
        }
    }, [src, name, overlayEntries, onFaceRectsChange]);

    useLayoutEffect(() => {
        const element = image.current;
        const container = containerRef.current;
        if (!element || !container || !src) return;
        measureLayout();
        const observer = window.ResizeObserver && new window.ResizeObserver(measureLayout);
        observer?.observe(element);
        observer?.observe(container);
        element.addEventListener('load', measureLayout);
        return () => {
            observer?.disconnect();
            element.removeEventListener('load', measureLayout);
        };
    }, [src, measureLayout]);

    // Incoming photo / FLIP / verdict / step animation (interruptible WAAPI, zero queuing).
    useLayoutEffect(() => {
        if (!enterMotion || enterMotion.id === lastEnterMotionIdRef.current) return;
        const el = image.current;
        if (!el) return;
        lastEnterMotionIdRef.current = enterMotion.id;

        if (prefersReducedMotion()) return;

        if (enterMotion.kind === 'flip' && enterMotion.firstRect) {
            playFlip(el, enterMotion.firstRect, { duration: DUR_VIEW, easing: EASE_ENTER }, enterAnimRef);
        } else if (enterMotion.kind === 'verdict') {
            runInterruptibleAnimation(
                el,
                [
                    { transform: 'scale(0.995)', opacity: 0.6 },
                    { transform: 'scale(1)', opacity: 1 },
                ],
                { duration: 120, easing: EASE_ENTER, willChange: 'transform, opacity' },
                enterAnimRef
            );
        } else if (enterMotion.kind === 'step-next' || enterMotion.kind === 'arena-next') {
            runInterruptibleAnimation(
                el,
                [
                    { transform: 'translate3d(28px, 0, 0)', opacity: 0.72 },
                    { transform: 'translate3d(0, 0, 0)', opacity: 1 },
                ],
                { duration: 130, easing: EASE_ENTER, willChange: 'transform, opacity' },
                enterAnimRef
            );
        } else if (enterMotion.kind === 'step-prev') {
            runInterruptibleAnimation(
                el,
                [
                    { transform: 'translate3d(-28px, 0, 0)', opacity: 0.72 },
                    { transform: 'translate3d(0, 0, 0)', opacity: 1 },
                ],
                { duration: 130, easing: EASE_ENTER, willChange: 'transform, opacity' },
                enterAnimRef
            );
        }
    }, [enterMotion, name]);

    // Auto problem-face markers restrained 120ms opacity fade-in (no pulse, no blink).
    useLayoutEffect(() => {
        if (!markersRef.current || visibleMarkers.length === 0) return;
        if (prefersReducedMotion()) return;
        runInterruptibleAnimation(
            markersRef.current,
            [{ opacity: 0 }, { opacity: 1 }],
            { duration: 120, easing: EASE_ENTER, willChange: 'opacity' },
            markersAnimRef
        );
    }, [name, showFaceBoxes, visibleMarkers.length > 0]);

    // Smooth GPU transform-only sliding highlight box when cycling faces with F or clicking face cards (160ms).
    useLayoutEffect(() => {
        const el = highlightRef.current;
        const b = selectedFaceEntry?.box;
        if (!el || !b || !imgLayout || b.w <= 0 || b.h <= 0) {
            prevHighlightBoxRef.current = null;
            return;
        }
        const toTransform = `translate3d(${b.x * imgLayout.width}px, ${b.y * imgLayout.height}px, 0) scale(${b.w}, ${b.h})`;
        const prev = prevHighlightBoxRef.current;
        prevHighlightBoxRef.current = b;
        el.style.transform = toTransform;

        if (!prev || prefersReducedMotion()) return;
        const fromTransform = `translate3d(${prev.x * imgLayout.width}px, ${prev.y * imgLayout.height}px, 0) scale(${prev.w}, ${prev.h})`;
        runInterruptibleAnimation(
            el,
            [{ transform: fromTransform }, { transform: toTransform }],
            { duration: 160, easing: EASE_ENTER, willChange: 'transform' },
            highlightAnimRef
        );
    }, [selectedFaceEntry, imgLayout]);

    const scale = zoom ? (zoom.scale ?? (zoom.faceKey ? 2.8 : nativeScale)) : 1;
    const isZoomed = Boolean(zoom);
    const focusX = zoom?.focusX ?? 0.5;
    const focusY = zoom?.focusY ?? 0.5;

    if (!src || failedSrc === src) {
        return (
            <div className={`flex h-full flex-col items-center justify-center gap-2 text-xs text-app-text-tertiary ${deepMatte ? 'bg-stage-deep' : 'bg-stage'}`}>
                <span className="font-mono uppercase tracking-[0.12em]">
                    {pending ? '正在提取预览…' : '无法显示预览，请检查源文件或重新质检'}
                </span>
            </div>
        );
    }

    const handleWheel = (event) => {
        if (!onZoomChange) return;
        const factor = event.deltaY < 0 ? 1.16 : 0.86;
        const nextScale = Math.max(1, Math.min(Math.max(nativeScale, 4.5), Number((Math.max(1, scale) * factor).toFixed(2))));
        if (nextScale <= 1.04 && event.deltaY > 0) {
            onZoomChange(null);
            setPan({ x: 0, y: 0 });
        } else {
            onZoomChange({
                ...zoom,
                photo: name,
                focusX,
                focusY,
                scale: nextScale,
            });
        }
    };

    const handleDoubleClick = (event) => {
        if (!onZoomChange) return;
        if (isZoomed) {
            onZoomChange(null);
            setPan({ x: 0, y: 0 });
            return;
        }
        const rect = image.current?.getBoundingClientRect();
        const fx = rect && rect.width ? Math.max(0.05, Math.min(0.95, (event.clientX - rect.left) / rect.width)) : 0.5;
        const fy = rect && rect.height ? Math.max(0.05, Math.min(0.95, (event.clientY - rect.top) / rect.height)) : 0.5;
        onZoomChange({ photo: name, focusX: fx, focusY: fy, scale: 2.6 });
    };

    const handlePointerDown = (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        if (event.target.closest?.('button')) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setIsDragging(true);
        if (isZoomed) {
            drag.current = {
                mode: 'pan',
                pointerId: event.pointerId,
                startX: event.clientX - pan.x,
                startY: event.clientY - pan.y,
            };
        } else {
            drag.current = {
                mode: 'swipe',
                pointerId: event.pointerId,
                startX: event.clientX,
            };
        }
    };

    const handlePointerMove = (event) => {
        const state = drag.current;
        if (!state || state.pointerId !== event.pointerId || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (state.mode === 'pan') {
            const img = image.current;
            const clamp = (value, center, size) => Math.max((center - 1) * size, Math.min(center * size, value));
            setPan({
                x: img ? clamp(event.clientX - state.startX, focusX, img.clientWidth * scale) : event.clientX - state.startX,
                y: img ? clamp(event.clientY - state.startY, focusY, img.clientHeight * scale) : event.clientY - state.startY,
            });
        } else if (state.mode === 'swipe') {
            const dx = event.clientX - state.startX;
            setSwipeDx(Math.max(-90, Math.min(90, dx * 0.45)));
        }
    };

    const handlePointerEnd = (event) => {
        const state = drag.current;
        if (event.type === 'pointerup' && state?.mode === 'swipe' && onStep) {
            const dx = event.clientX - state.startX;
            if (Math.abs(dx) >= 56) {
                onStep(dx < 0 ? 1 : -1);
            }
        }
        drag.current = null;
        setSwipeDx(0);
        setIsDragging(false);
    };

    const transform = isZoomed
        ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale}) translate(${(0.5 - focusX) * 100}%, ${(0.5 - focusY) * 100}%)`
        : swipeDx !== 0
            ? `translate3d(${swipeDx}px, 0, 0)`
            : 'none';

    return (
        <div
            ref={containerRef}
            onWheel={handleWheel}
            onDoubleClick={handleDoubleClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onLostPointerCapture={() => {
                drag.current = null;
                setSwipeDx(0);
                setIsDragging(false);
            }}
            className={`relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden p-4 ${
                transparentBg ? 'bg-transparent' : deepMatte ? 'bg-stage-deep' : 'bg-stage'
            } ${isDragging ? 'cursor-grabbing' : isZoomed ? 'cursor-grab' : 'cursor-zoom-in'}`}
        >
            {/* Pre-decoded underlay image kept warm for zero-flash next frame */}
            {nextPreloadSrc && nextPreloadSrc !== src && (
                <img
                    aria-hidden="true"
                    alt=""
                    src={nextPreloadSrc}
                    decoding="async"
                    className="pointer-events-none absolute h-px w-px opacity-0"
                />
            )}

            {isZoomed && (
                <>
                    <span className="pointer-events-none absolute left-3 top-3 z-10 h-3.5 w-3.5 border-l border-t border-accent/70" />
                    <span className="pointer-events-none absolute right-3 top-3 z-10 h-3.5 w-3.5 border-r border-t border-accent/70" />
                    <span className="pointer-events-none absolute bottom-3 left-3 z-10 h-3.5 w-3.5 border-b border-l border-accent/70" />
                    <span className="pointer-events-none absolute bottom-3 right-3 z-10 h-3.5 w-3.5 border-b border-r border-accent/70" />
                </>
            )}

            <img
                ref={setImageRefs}
                onError={() => setFailedSrc(src)}
                src={src}
                alt={name}
                draggable={false}
                className="max-h-full max-w-full flex-none select-none shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
                style={{
                    transition: isDragging ? 'none' : 'transform 160ms var(--ease-enter)',
                    transform,
                }}
            />

            {/* Face Markers (auto problem faces + full AF boxes on O) & Transform-only Highlight Box */}
            {imgLayout && (visibleMarkers.length > 0 || selectedFaceEntry) && (
                <div
                    className="pointer-events-none absolute z-10"
                    style={{
                        left: imgLayout.left,
                        top: imgLayout.top,
                        width: imgLayout.width,
                        height: imgLayout.height,
                        transform,
                        transformOrigin: 'center center',
                        transition: isDragging ? 'none' : 'transform 160ms var(--ease-enter)',
                    }}
                >
                    {/* Markers layer (unzoomed auto problem markers OR all markers with O) */}
                    {!isZoomed && visibleMarkers.length > 0 && (
                        <div ref={markersRef} className="absolute inset-0">
                            {visibleMarkers.map((entry) => {
                                const b = entry.box;
                                if (!b || b.w <= 0 || b.h <= 0) return null;
                                const isUninspected = entry.kind === 'uninspected';
                                const labelText = isUninspected
                                    ? `#${entry.fixedIndex} 待查`
                                    : `#${entry.fixedIndex} ${entry.closed ? '闭眼' : entry.soft ? '失焦' : entry.uncertain ? '存疑' : '睁眼'}`;

                                if (isUninspected) {
                                    return (
                                        <button
                                            key={entry.key}
                                            type="button"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                onFocusEntry?.(entry);
                                            }}
                                            title={`点击放大定位 #${entry.fixedIndex} 待查人脸`}
                                            className="pointer-events-auto absolute rounded-[2px] border border-dashed border-warning/85 bg-warning/[0.04] transition-colors duration-hover ease-enter hover:bg-warning/12"
                                            style={{
                                                left: `${b.x * 100}%`,
                                                top: `${b.y * 100}%`,
                                                width: `${b.w * 100}%`,
                                                height: `${b.h * 100}%`,
                                            }}
                                        >
                                            <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-warning ring-1 ring-black/75" />
                                            {showFaceBoxes && (
                                                <span className="absolute -top-4 left-0 whitespace-nowrap rounded-[2px] bg-[#1B150B]/92 px-1 font-mono text-[9px] text-warning">
                                                    {labelText}
                                                </span>
                                            )}
                                        </button>
                                    );
                                }

                                const tone = entry.closed || entry.soft
                                    ? 'border-danger/90 text-danger'
                                    : entry.uncertain
                                        ? 'border-warning/90 text-warning'
                                        : 'border-success/85 text-success';
                                const dotTone = entry.closed || entry.soft
                                    ? 'bg-danger'
                                    : entry.uncertain
                                        ? 'bg-warning'
                                        : 'bg-success';

                                return (
                                    <button
                                        key={entry.key}
                                        type="button"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onFocusEntry?.(entry);
                                        }}
                                        title={`点击聚焦第 ${entry.fixedIndex} 人 · FM ${Math.round(entry.face.laplacian || 0)}`}
                                        className="pointer-events-auto absolute transition-opacity duration-hover ease-enter hover:opacity-100"
                                        style={{
                                            left: `${b.x * 100}%`,
                                            top: `${b.y * 100}%`,
                                            width: `${b.w * 100}%`,
                                            height: `${b.h * 100}%`,
                                        }}
                                    >
                                        <span className={`absolute left-0 top-0 h-2.5 w-2.5 border-l-[1.5px] border-t-[1.5px] ${tone}`} />
                                        <span className={`absolute right-0 top-0 h-2.5 w-2.5 border-r-[1.5px] border-t-[1.5px] ${tone}`} />
                                        <span className={`absolute bottom-0 left-0 h-2.5 w-2.5 border-b-[1.5px] border-l-[1.5px] ${tone}`} />
                                        <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 border-b-[1.5px] border-r-[1.5px] ${tone}`} />
                                        {entry.needsAttention && (
                                            <span className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ring-1 ring-black/75 ${dotTone}`} />
                                        )}
                                        {showFaceBoxes && (
                                            <span className="absolute -top-4 left-0 whitespace-nowrap rounded-[2px] bg-black/80 px-1 font-mono text-[9px] text-white/90">
                                                {labelText}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {/* Independent smooth highlight frame sliding purely via transform (160ms EASE_ENTER) */}
                    {selectedFaceEntry?.box && (
                        <div
                            ref={highlightRef}
                            aria-hidden="true"
                            className="pointer-events-none absolute left-0 top-0 h-full w-full text-accent"
                            style={{
                                transformOrigin: '0 0',
                                transform: `translate3d(${selectedFaceEntry.box.x * imgLayout.width}px, ${selectedFaceEntry.box.y * imgLayout.height}px, 0) scale(${selectedFaceEntry.box.w}, ${selectedFaceEntry.box.h})`,
                            }}
                        >
                            <svg
                                className="h-full w-full overflow-visible"
                                viewBox="0 0 100 100"
                                preserveAspectRatio="none"
                            >
                                <rect
                                    x="0"
                                    y="0"
                                    width="100"
                                    height="100"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    vectorEffect="non-scaling-stroke"
                                />
                            </svg>
                        </div>
                    )}
                </div>
            )}

            {isZoomed && (
                <div className="pointer-events-none absolute left-4 top-3.5 z-10 flex items-center gap-2" role="status">
                    <span className="rounded-[4px] border border-accent/40 bg-black/80 px-2.5 py-1 font-mono text-[11px] text-accent backdrop-blur-sm">
                        {zoom.fixedIndex
                            ? `眼部聚焦 · #${String(zoom.fixedIndex).padStart(2, '0')}${zoom.isUninspected ? ' 待查' : ''}`
                            : '光学放大'}
                        {' · '}
                        {zoom.scale == null ? '1:1' : `${scale.toFixed(1)}×`}
                    </span>
                    <span className="rounded-[4px] border border-white/10 bg-black/70 px-2 py-1 font-mono text-[10px] text-white/75 backdrop-blur-sm">
                        拖拽平移 · 滚轮缩放 · Esc/Z 还原
                    </span>
                </div>
            )}
        </div>
    );
}

export default function PhotoCullingPage({
    projects,
    currentProject,
    currentProjectId,
    runtimeStatus,
    onSelectProject,
    onImportFolder,
    config,
    onConfigChange,
    scanResults,
    photos,
    folderIndex = null,
    activeFolder = null,
    onSelectFolder = null,
    selectedPhoto,
    onSelectPhoto,
    overrides,
    applyOverridesBatch,
    burstReviews = {},
    applyBurstReviewsBatch,
    onDraftCountChange,
    onStartScan,
    onCancelScan,
    onInspectRemainingFaces,
    onCancelDeepInspect,
    deepInspectingFiles = [],
    deepInspectCompletedFiles = [],
    isDeepInspecting = false,
    deepInspectEvent = null,
    scanProgress,
    isScanning,
    statusMessage,
    photoMetadata: metadata,
    photoMeta,
    setPhotoMeta,
    setPhotoRating,
    deliverables = [],
    setDeliverables,
    cameraOffsets = {},
    setCameraOffsets,
    personOverrides = {},
    setPersonOverrides,
    sceneOverrides = {},
    setSceneOverrides,
    isBackfillingCameraMeta = false,
    onBackfillCameraMetadata,
    shortcutScheme = 'lightroom',
    shortcutPlatform = detectPlatform(),
    keybindings = null,
    customKeybindings = null,
    shortcutsCustomized = false,
    themeSyncMode = 'manual',
    onChangeGeneralPreference,
    onChangeStoragePreference,
    shortcutsOpen = false,
    onSetShortcutsOpen,
    pageToast = null,
    onDismissPageToast,
    previewPaths = {},
    projectLoaded,
    sidebarCollapsed = false,
    onToggleSidebar,
    isMacElectron = false,
}) {
    // Export popover & modal state (5.3 + v1.6 primary/backup split export)
    const [exportScope, setExportScope] = useState('all'); // 'all' | 'filtered' | 'selected'
    const [exportMode, setExportMode] = useState('copy'); // 'copy' | 'xmp'
    const [exportPickFilter, setExportPickFilter] = useState('all'); // 'all' | 'primary' | 'backup' | 'picked'
    const [customExportDir, setCustomExportDir] = useState('');
    const [includePairedFiles, setIncludePairedFiles] = useState(false);
    const [writeManifest, setWriteManifest] = useState(false);
    const [xmpPolicy, setXmpPolicy] = useState('keep');
    const [xmpOverwrite, setXmpOverwrite] = useState(false);
    const [showExcludedSelected, setShowExcludedSelected] = useState(false);
    const [exportModalState, setExportModalState] = useState(null); // { mode, initialResult? } | null
    const [lastExportBatch, setLastExportBatch] = useState(null);

    const [sortMode, setSortMode] = useState('time');
    const [isLightboxOpen, setIsLightboxOpen] = useState(false);
    const [verdictFilter, setVerdictFilter] = useState('all');
    const [queueFilter, setQueueFilter] = useState('all');
    const [autoAdvance, setAutoAdvance] = useState(() => localStorage.getItem('visioncull-advance') !== 'off');
    useEffect(() => { localStorage.setItem('visioncull-advance', autoAdvance ? 'on' : 'off'); }, [autoAdvance]);
    const activeKeybindings = useMemo(
        () => keybindings || getPresetBindings(shortcutScheme, shortcutPlatform),
        [keybindings, shortcutScheme, shortcutPlatform]
    );
    const keys = useMemo(() => ({
        keep: formatBindingText(activeKeybindings.keep, shortcutPlatform),
        review: formatBindingText(activeKeybindings.review, shortcutPlatform),
        reject: formatBindingText(activeKeybindings.reject, shortcutPlatform),
    }), [activeKeybindings, shortcutPlatform]);
    const keyLabel = (actionId) => formatBindingText(activeKeybindings[actionId], shortcutPlatform);
    const [minRating, setMinRating] = useState(0);
    const [gridMode, setGridMode] = useState(false);
    const [gridDensity, setGridDensity] = useState(() => localStorage.getItem('visioncull-grid-density') || 'standard');
    useEffect(() => { try { localStorage.setItem('visioncull-grid-density', gridDensity); } catch {} }, [gridDensity]);
    const [showFaceBoxes, setShowFaceBoxes] = useState(false);
    const [deepMatte, setDeepMatte] = useState(false);
    const [facesOnly, setFacesOnly] = useState(false);
    const [query, setQuery] = useState('');
    const [flaggedOnly, setFlaggedOnly] = useState(false);
    const [pickRoleFilter, setPickRoleFilter] = useState('all'); // 'all' | 'primary' | 'backup' | 'picked'
    const [crossFrameModal, setCrossFrameModal] = useState(null); // { group, anchorFile, faceEntry } | null
    const [crossFrameManualOverrides, setCrossFrameManualOverrides] = useState({}); // { [anchorKey]: { [fileName]: { faceKey?, box } } }
    const [deliverablesOpen, setDeliverablesOpen] = useState(false);
    const [organizeDrawerTab, setOrganizeDrawerTab] = useState(null); // null | 'cameras' | 'people' | 'scenes'
    const [cameraFilter, setCameraFilter] = useState('all'); // 'all' | cameraKey
    const [personFilter, setPersonFilter] = useState('all'); // 'all' | 'protagonists' | clusterId
    const [sceneFilter, setSceneFilter] = useState('all'); // 'all' | sceneId
    const [combineRawJpg, setCombineRawJpg] = useState(() => localStorage.getItem('visioncull-combine-raw-jpg') !== 'off');
    useEffect(() => { try { localStorage.setItem('visioncull-combine-raw-jpg', combineRawJpg ? 'on' : 'off'); } catch {} }, [combineRawJpg]);
    const [pairPreferredFormat, setPairPreferredFormat] = useState(() => localStorage.getItem('visioncull-pair-pref-fmt') || 'jpg');
    useEffect(() => { try { localStorage.setItem('visioncull-pair-pref-fmt', pairPreferredFormat); } catch {} }, [pairPreferredFormat]);
    const [pairFormatOverrides, setPairFormatOverrides] = useState({});
    const gridColumns = useRef(1);
    const [view, setZoom] = useState(null);
    const undoStack = useRef([]);
    const [undoCount, setUndoCount] = useState(0);
    const [stackMode, setStackMode] = useState(true);
    const [burstOnly, setBurstOnly] = useState(false);
    const [includeSubfolderPhotos, setIncludeSubfolderPhotos] = useState(true);
    const [localActiveFolder, setLocalActiveFolder] = useState(null);
    const currentFolderPath = onSelectFolder ? activeFolder : localActiveFolder;
    const navigateToFolder = useCallback((nextFolder) => {
        if (onSelectFolder) onSelectFolder(nextFolder);
        else setLocalActiveFolder(nextFolder);
        setSessionComplete(false);
    }, [onSelectFolder]);
    const [comparison, setComparison] = useState(null);
    const [compareInitialViewState, setCompareInitialViewState] = useState(null);
    const [compareReturnContext, setCompareReturnContext] = useState(null);
    const [notice, setNotice] = useState(null); // { text, actions? }
    const [faceTab, setFaceTab] = useState('all');
    const faceSectionRef = useRef(null);

    // 5.1 Burst review workflow state
    const [burstDrafts, setBurstDrafts] = useState({});
    const burstDraftUndoRef = useRef({});
    const [burstDraftUndoTick, setBurstDraftUndoTick] = useState(0);
    const [keepBestModalOpen, setKeepBestModalOpen] = useState(false);
    const [keepBestOpenSignature, setKeepBestOpenSignature] = useState('');
    const [burstReviewSession, setBurstReviewSession] = useState(null);

    // Popovers ('filter' | 'export' | 'burstMenu' | null)
    const [openPopover, setOpenPopover] = useState(null);
    const popoverContainerRef = useRef(null);

    // Multi-selection for batch actions & scoped export
    const [selectedMulti, setSelectedMulti] = useState(() => new Set());
    const lastAnchorRef = useRef(null);

    // Resizable splitters
    const [panelWidth, setPanelWidth] = useState(() => readStoredNumber('visioncull-panel-w', 300, 244, 420));
    const [filmstripHeight, setFilmstripHeight] = useState(() => readStoredNumber('visioncull-film-h', 84, 68, 148));
    const [draggingSplitter, setDraggingSplitter] = useState(null);

    // Motion Spec v1 state & interruptible refs
    const stageRef = useRef(null);
    const mainImgRef = useRef(null);
    const enteredFromGridRef = useRef(false);
    const decodedCacheRef = useRef(new Map());

    const [verdictGhost, setVerdictGhost] = useState(null); // { id, src, fileName, verdict }
    const verdictGhostRef = useRef(null);
    const verdictGhostAnimRef = useRef(null);

    const [stageEnterMotion, setStageEnterMotion] = useState(null); // { id, kind, firstRect? }

    const [gridExiting, setGridExiting] = useState(false);
    const gridExitRef = useRef(null);
    const gridExitAnimRef = useRef(null);

    const [reverseFlip, setReverseFlip] = useState(null); // { id, fileName, src, firstRect }
    const [reverseFlipRect, setReverseFlipRect] = useState(null);
    const reverseFlipRef = useRef(null);
    const reverseFlipAnimRef = useRef(null);

    const verdictBtnRefs = useRef({ keep: null, review: null, reject: null });
    const verdictBtnAnimRefs = useRef({
        keep: { current: null },
        review: { current: null },
        reject: { current: null },
    });

    const [faceScreenRects, setFaceScreenRects] = useState(null); // { photo, rects }
    const [sessionComplete, setSessionComplete] = useState(false);
    const [activeDrawer, setActiveDrawer] = useState(null); // 'shortcuts' | null

    const handleFaceRectsChange = useCallback((photoName, rects) => {
        setFaceScreenRects((prev) => {
            if (prev?.photo === photoName) {
                const prevKeys = Object.keys(prev.rects || {});
                const nextKeys = Object.keys(rects || {});
                if (prevKeys.length === nextKeys.length && prevKeys.every((k) => {
                    const a = prev.rects[k];
                    const b = rects[k];
                    return a && b && Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1;
                })) {
                    return prev;
                }
            }
            return { photo: photoName, rects };
        });
    }, []);

    const showNotice = useCallback((text, actions = null, tone = 'info') => {
        if (!text) { setNotice(null); return; }
        setNotice({ id: `${Date.now()}-${Math.random()}`, text, actions, tone });
    }, []);

    useEffect(() => {
        if (!openPopover) return;
        const onPointerDown = (event) => {
            if (!popoverContainerRef.current?.contains(event.target)) {
                setOpenPopover(null);
            }
        };
        window.addEventListener('pointerdown', onPointerDown);
        return () => window.removeEventListener('pointerdown', onPointerDown);
    }, [openPopover]);

    const activeCullingToast = notice || pageToast;
    const dismissCullingToast = useCallback(() => {
        setNotice(null);
        onDismissPageToast?.();
    }, [onDismissPageToast]);

    const lastDeepEventIdRef = useRef(null);
    useEffect(() => {
        if (!deepInspectEvent || deepInspectEvent.id === lastDeepEventIdRef.current) return;
        lastDeepEventIdRef.current = deepInspectEvent.id;
        const { status, requestedCount, completedCount, message } = deepInspectEvent;
        if (status === 'cancelled') {
            showNotice(
                requestedCount > 1 && completedCount > 0
                    ? `已停止补查，已完成 ${completedCount}/${requestedCount} 张的结果已保留`
                    : '已停止补查，已完成的结果已保留'
            );
        } else if (status === 'done') {
            showNotice(
                requestedCount > 1
                    ? `已完成 ${completedCount} 张照片的剩余人脸细查，覆盖统计已更新`
                    : '已完成剩余人脸细查，覆盖统计已更新'
            );
        } else if (status === 'error') {
            showNotice(`补查失败：${message || '请稍后重试'}`);
        }
    }, [deepInspectEvent, showNotice]);

    // Sync uncommitted burst draft count up to App for switch/close warnings
    const draftGroupFingerprints = useMemo(() => {
        const set = new Set();
        for (const [fp, d] of Object.entries(burstDrafts)) {
            if (d && Object.values(d).some((v) => v === 'keep' || v === 'reject')) {
                set.add(fp);
            }
        }
        return set;
    }, [burstDrafts]);

    useEffect(() => {
        onDraftCountChange?.(draftGroupFingerprints.size);
    }, [draftGroupFingerprints.size, onDraftCountChange]);

    const resultsByFile = useMemo(() => resultMapFromScanResults(scanResults), [scanResults]);
    const pairIndex = useMemo(
        () => buildRawJpgPairIndex(photos, pairPreferredFormat),
        [photos, pairPreferredFormat]
    );
    const projectCards = useMemo(
        () => collapseRawJpgPairs(photos, pairIndex, {
            enabled: combineRawJpg,
            allowedTypes: ['raw', 'jpg', 'png'],
            formatOverrides: pairFormatOverrides,
        }),
        [photos, pairIndex, combineRawJpg, pairFormatOverrides]
    );
    const cameraRoster = useMemo(
        () => buildCameraRoster(projectCards, resultsByFile, cameraOffsets),
        [projectCards, resultsByFile, cameraOffsets]
    );
    const { groups, groupByFile, summary } = useMemo(
        () => buildBurstGroups(projectCards, resultsByFile, {
            cameraOffsets,
            cameraByFile: cameraRoster.cameraByFile,
        }),
        [projectCards, resultsByFile, cameraOffsets, cameraRoster.cameraByFile]
    );
    const personIndex = useMemo(
        () => clusterProjectFaces(projectCards, resultsByFile, overrides, personOverrides),
        [projectCards, resultsByFile, overrides, personOverrides]
    );
    const sceneIndex = useMemo(
        () => buildSceneSegments(projectCards, resultsByFile, {
            overrides,
            cameraOffsets,
            cameraByFile: cameraRoster.cameraByFile,
            burstGroupByFile: groupByFile,
            sceneOverrides,
        }),
        [projectCards, resultsByFile, overrides, cameraOffsets, cameraRoster.cameraByFile, groupByFile, sceneOverrides]
    );

    const burstEval = useMemo(
        () => evaluateBurstGroups(groups, {
            resultsByFile,
            overrides,
            burstReviews,
            isScanning,
            draftGroupFingerprints,
        }),
        [groups, resultsByFile, overrides, burstReviews, isScanning, draftGroupFingerprints]
    );

    const keepBestPlan = useMemo(
        () => buildSafeKeepBestBatchOverrides(burstEval, overrides),
        [burstEval, overrides]
    );

    // Fingerprint of burst evaluation state to detect stale modal previews
    const keepBestSignature = useMemo(
        () => `${burstEval.counts.total}|${keepBestPlan.eligibleGroups}|${keepBestPlan.reviewGroups}|${keepBestPlan.manualDoneGroups}|${keepBestPlan.keptCount}|${keepBestPlan.rejectedCount}`,
        [burstEval.counts.total, keepBestPlan]
    );

    const effectiveFolderIndex = useMemo(
        () => folderIndex || buildFolderIndex(photos, resultsByFile, overrides),
        [folderIndex, photos, resultsByFile, overrides]
    );
    const currentFolderNode = currentFolderPath === null
        ? effectiveFolderIndex.root
        : (effectiveFolderIndex.byPath.get(currentFolderPath) || effectiveFolderIndex.root);
    const childFolders = currentFolderNode?.children || [];
    const folderBreadcrumbs = useMemo(
        () => getFolderBreadcrumbs(currentFolderPath || ''),
        [currentFolderPath]
    );
    const folderScopedPhotos = useMemo(() => {
        const scoped = (currentFolderPath === null || !effectiveFolderIndex.hasSubfolders)
            ? photos
            : (includeSubfolderPhotos
                ? (currentFolderNode?.allPhotos || [])
                : (currentFolderNode?.directPhotos || []));
        return collapseRawJpgPairs(scoped, pairIndex, {
            enabled: combineRawJpg,
            allowedTypes: config.fileTypes,
            formatOverrides: pairFormatOverrides,
        });
    }, [currentFolderPath, effectiveFolderIndex.hasSubfolders, includeSubfolderPhotos, currentFolderNode, photos, pairIndex, combineRawJpg, config.fileTypes, pairFormatOverrides]);

    const metaFilter = (minRating || flaggedOnly || pickRoleFilter !== 'all') ? photoMeta : null;
    const activeSceneFiles = useMemo(() => {
        if (sceneFilter === 'all') return null;
        const seg = sceneIndex.byId.get(sceneFilter);
        return seg ? new Set(seg.files) : null;
    }, [sceneFilter, sceneIndex.byId]);
    const activePersonFiles = useMemo(() => {
        if (personFilter === 'all') return null;
        if (personFilter === 'protagonists') return personIndex.protagonistPhotoSet;
        const cluster = personIndex.byId.get(personFilter);
        return cluster ? new Set(cluster.photoFiles) : null;
    }, [personFilter, personIndex.byId, personIndex.protagonistPhotoSet]);

    const ratedPhotos = useMemo(() => {
        const term = query.trim().toLowerCase();
        const types = config.fileTypes;
        if (
            !burstOnly && !facesOnly && !metaFilter && !term && types.length === 3
            && cameraFilter === 'all' && !activePersonFiles && !activeSceneFiles
        ) return folderScopedPhotos;
        return folderScopedPhotos.filter((file) =>
            (!burstOnly || groupByFile.has(file)) &&
            (!facesOnly || (resultsByFile.get(file)?.faces?.length || 0) > 0) &&
            (!flaggedOnly || metaFilter[file]?.flagged) &&
            (pickRoleFilter === 'all' || matchesPickFilter(metaFilter[file], pickRoleFilter)) &&
            (!minRating || (metaFilter[file]?.rating || 0) >= minRating) &&
            (cameraFilter === 'all' || cameraRoster.cameraByFile.get(file) === cameraFilter) &&
            (!activePersonFiles || activePersonFiles.has(file)) &&
            (!activeSceneFiles || activeSceneFiles.has(file)) &&
            (!term || file.toLowerCase().includes(term)) &&
            types.includes(inferPhotoType(file).toLowerCase()));
    }, [
        folderScopedPhotos, metaFilter, minRating, burstOnly, facesOnly, flaggedOnly, pickRoleFilter,
        cameraFilter, cameraRoster.cameraByFile, activePersonFiles, activeSceneFiles,
        groupByFile, resultsByFile, query, config.fileTypes,
    ]);

    const sorted = useMemo(() => orderPhotos(
        ratedPhotos,
        resultsByFile,
        isScanning && sortMode === 'time' ? 'import' : sortMode,
        photoMeta,
        cameraOffsets,
        cameraRoster.cameraByFile
    ), [ratedPhotos, resultsByFile, sortMode, isScanning, photoMeta, cameraOffsets, cameraRoster.cameraByFile]);
    const index = useMemo(() => indexDecisions(sorted, resultsByFile), [sorted, resultsByFile]);
    const stats = useMemo(() => countDecisions(index, overrides), [index, overrides]);
    const { unknown: unknownCount, failed: failedOnlyCount } = stats;
    const filteredPhotos = useMemo(() => verdictFilter === 'all' ? sorted : sorted.filter(
        file => resolveVerdict(file, resultsByFile, overrides) === verdictFilter
    ), [sorted, verdictFilter, resultsByFile, overrides]);
    const bucketFor = verdictFilter === VERDICTS.KEEP ? keepBucket : reviewBucket;
    const queues = useMemo(() => {
        const labels = queueLabels[verdictFilter];
        if (!labels) return null;
        const grouped = Object.fromEntries(Object.keys(labels).map(key => [key, []]));
        grouped.all = filteredPhotos;
        for (const file of filteredPhotos) {
            grouped[bucketFor(resultsByFile.get(file), overrides[file])].push(file);
        }
        return grouped;
    }, [filteredPhotos, verdictFilter, resultsByFile, overrides, bucketFor]);
    const orderedPhotos = queues?.[queueFilter] ?? filteredPhotos;
    const positions = useMemo(() => orderedPhotos === sorted ? index.positions
        : new Map(orderedPhotos.map((name, i) => [name, i])), [orderedPhotos, sorted, index]);
    const activeIndex = positions.get(selectedPhoto) ?? (orderedPhotos.length ? 0 : -1);
    const activePhoto = orderedPhotos[activeIndex] || null;
    const photoMetadata = activePhoto && activePhoto === selectedPhoto ? metadata : null;
    const activeGroup = groupByFile.get(activePhoto);
    const activeGroupEval = activePhoto ? burstEval.byFile.get(activePhoto) : null;
    const groupIndex = activeGroup?.files.indexOf(activePhoto) ?? -1;
    const stripStart = Math.max(0, Math.min(groupIndex - 4, (activeGroup?.size ?? 0) - 10));
    const selectedResult = activePhoto ? resultsByFile.get(activePhoto) : null;

    // 5.2 Face coverage summary for current photo
    const activeFaceSummary = useMemo(() => getFaceInspectionSummary(selectedResult), [selectedResult]);
    const activeGroupUninspected = useMemo(() => {
        if (!activeGroup?.files?.length) return { files: [], totalUninspectedFaces: 0 };
        const files = [];
        let totalUninspectedFaces = 0;
        for (const fileName of activeGroup.files) {
            const fs = getFaceInspectionSummary(resultsByFile.get(fileName));
            if (fs.uninspectedCount > 0) {
                files.push(fileName);
                totalUninspectedFaces += fs.uninspectedCount;
            }
        }
        if (activePhoto && files.includes(activePhoto)) {
            files.sort((a, b) => (a === activePhoto ? -1 : b === activePhoto ? 1 : 0));
        }
        return { files, totalUninspectedFaces };
    }, [activeGroup, resultsByFile, activePhoto]);
    const deepInspectMeta = useMemo(() => ({
        isActive: isDeepInspecting,
        isScanning,
        files: deepInspectingFiles,
        completedFiles: deepInspectCompletedFiles,
        onInspectRemainingFaces,
        onCancelDeepInspect,
    }), [isDeepInspecting, isScanning, deepInspectingFiles, deepInspectCompletedFiles, onInspectRemainingFaces, onCancelDeepInspect]);
    const orderedFaceEntries = useMemo(
        () => buildOrderedFaceEntries(activeFaceSummary, selectedResult?.imageSize, faceTab).entries,
        [activeFaceSummary, selectedResult?.imageSize, faceTab]
    );

    useEffect(() => {
        setFaceTab(activeFaceSummary.attentionCount > 0 ? 'attention' : 'all');
    }, [activePhoto, activeFaceSummary.attentionCount > 0]);

    const zoom = view?.photo === activePhoto ? view : null;

    const focusFaceEntry = useCallback((entry) => {
        if (!entry || !activePhoto) return;
        const b = entry.box;
        const eye = entry.kind === 'inspected' ? entry.face?.eye_center_norm : null;
        const focusX = eye?.x ?? (b ? b.x + b.w / 2 : 0.5);
        const focusY = eye?.y ?? (b ? b.y + b.h * 0.38 : 0.5);
        setGridMode(false);
        setZoom({
            photo: activePhoto,
            faceKey: entry.key,
            fixedIndex: entry.fixedIndex,
            isUninspected: entry.kind === 'uninspected',
            focusX,
            focusY,
            scale: 2.8,
        });
        // Scroll highlighted card into view inside the right inspector
        requestAnimationFrame(() => {
            const card = faceSectionRef.current?.querySelector?.(`[data-face-key="${entry.key}"]`);
            card?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        });
    }, [activePhoto]);

    useEffect(() => {
        setZoom(null);
    }, [activePhoto]);

    const activeOverride = activePhoto ? overrides[activePhoto] : null;
    const activePair = activePhoto && combineRawJpg ? (pairIndex.pairByFile.get(activePhoto) || null) : null;
    const activePairConflict = useMemo(
        () => (activePair ? inspectPairConflict(activePair, resultsByFile, overrides) : null),
        [activePair, resultsByFile, overrides]
    );

    const activeSource = activePhoto ? getDecisionSource(activePhoto, resultsByFile, overrides) : DECISION_SOURCES.UNKNOWN;
    const activeSourceBadge = sourceBadgeMeta(activeSource);
    const activeMeta = photoMeta[activePhoto] || {};
    const activeVerdict = activePhoto ? resolveVerdict(activePhoto, resultsByFile, overrides) : VERDICTS.UNKNOWN;
    const displayScore = Number.isFinite(selectedResult?.score) ? Math.round(selectedResult.score) : null;
    const photoCount = photos.length || currentProject?.photoCount || 0;
    const progressPercent = getProjectProgress(photoCount, scanProgress);
    const rawSelected = config.fileTypes.includes('raw');
    const exiftoolReady = Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready);

    // Filter checks (sort & stack do NOT count as filters for export scope)
    const hasActiveScopeFilter = Boolean(
        verdictFilter !== 'all'
        || (queues && queueFilter !== 'all')
        || minRating > 0
        || flaggedOnly
        || pickRoleFilter !== 'all'
        || cameraFilter !== 'all'
        || personFilter !== 'all'
        || sceneFilter !== 'all'
        || facesOnly
        || burstOnly
        || query.trim()
        || config.fileTypes.length < 3
    );
    const secondaryFilterCount = [
        Boolean(query.trim()),
        flaggedOnly,
        pickRoleFilter !== 'all',
        cameraFilter !== 'all',
        personFilter !== 'all',
        sceneFilter !== 'all',
        facesOnly,
        minRating > 0,
        burstOnly,
        sortMode !== 'time',
        config.fileTypes.length < 3,
    ].filter(Boolean).length;
    const hasSecondaryFilter = secondaryFilterCount > 0;
    const opticalHudItems = useMemo(() => formatOpticalHud(photoMetadata), [photoMetadata]);

    const fileTypeOptions = [
        { key: 'raw', label: 'RAW' },
        { key: 'jpg', label: 'JPG' },
        { key: 'png', label: 'PNG' },
    ];

    const getPhotoSrc = useCallback(
        (photo, result) => {
            const preview = previewPaths[photo] || (inferPhotoType(photo) === 'RAW' ? null : result?.previewPath);
            const path = preview || `${currentProject?.path}/${photo}`;
            return photoUrl(path);
        },
        [previewPaths, currentProject?.path]
    );

    // Unified stacking across Grid & Single (Loupe):
    // - Grid + stackMode ON: shows folded burst covers (same stacking logic as Filmstrip!)
    // - Single + stackMode ON: shows folded burst covers, with the ACTIVE burst group expanded INLINE
    // - stackMode OFF: flat orderedPhotos in both Grid & Single
    const stackedBase = useMemo(() => (
        stackMode && groups.length
            ? stackPhotos(orderedPhotos, positions, groupByFile)
            : { names: orderedPhotos, representatives: new Map() }
    ), [orderedPhotos, positions, groupByFile, groups, stackMode]);

    const { names, representatives, expandedActiveGroupSet } = useMemo(() => {
        if (!stackMode || gridMode || !activeGroup || activeGroup.size < 2) {
            return { ...stackedBase, expandedActiveGroupSet: null };
        }
        const rep = stackedBase.representatives.get(activeGroup);
        if (!rep) return { ...stackedBase, expandedActiveGroupSet: null };
        const activeMembersInOrder = activeGroup.files.filter((f) => positions.has(f));
        if (activeMembersInOrder.length < 2) {
            return { ...stackedBase, expandedActiveGroupSet: null };
        }
        const expandedNames = [];
        const activeSet = new Set(activeMembersInOrder);
        for (const n of stackedBase.names) {
            if (n === rep) expandedNames.push(...activeMembersInOrder);
            else expandedNames.push(n);
        }
        return {
            names: expandedNames,
            representatives: stackedBase.representatives,
            expandedActiveGroupSet: activeSet,
        };
    }, [stackMode, gridMode, activeGroup, stackedBase, positions]);

    const stripPositions = useMemo(() => names === orderedPhotos ? positions
        : new Map(names.map((name, i) => [name, i])), [positions, names, orderedPhotos]);

    const getItem = useCallback((fileName) => {
        const group = groupByFile.get(fileName);
        const evalItem = burstEval.byFile.get(fileName);
        const result = resultsByFile.get(fileName);
        const src = getPhotoSrc(fileName, result);
        const inExpandedGroup = Boolean(expandedActiveGroupSet?.has(fileName));
        const isFoldedCover = Boolean(stackMode && group && group.size > 1 && !inExpandedGroup);
        const isGroupCover = Boolean(group && (
            isFoldedCover ? true : group.bestFileName === fileName
        ));
        const isReviewGroup = Boolean(evalItem?.needsReview && isGroupCover && !inExpandedGroup);
        const pairInfo = combineRawJpg ? (pairIndex.pairByFile.get(fileName) || null) : null;
        const pairConflict = pairInfo ? inspectPairConflict(pairInfo, resultsByFile, overrides) : null;
        return {
            fileName,
            previewSrc: src && src + '?thumb',
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            score: result?.score,
            rating: photoMeta[fileName]?.rating || 0,
            flagged: photoMeta[fileName]?.flagged,
            pickRole: normalizePickRole(photoMeta[fileName]),
            pairBadge: pairInfo ? pairInfo.badgeLabel : null,
            pairConflict: pairConflict?.hasConflict ? pairConflict.summary : null,
            stackSize: isFoldedCover ? group.size : 1,
            inExpandedGroup,
            isBestInGroup: Boolean(group?.bestFileName === fileName && evalItem?.hasReliableBest),
            isLocked: isOverrideLocked(overrides[fileName]),
            isReviewGroup,
            reviewGroupSize: isReviewGroup ? group.size : 0,
            reviewReason: evalItem?.primaryReason?.label || '',
        };
    }, [groupByFile, burstEval.byFile, stackMode, expandedActiveGroupSet, getPhotoSrc, resultsByFile, overrides, photoMeta, combineRawJpg, pairIndex]);

    // Prune multi-selection when filtering/folding hides previously selected photos, with explicit notice
    useEffect(() => {
        setSelectedMulti((prev) => {
            if (!prev.size) return prev;
            const next = new Set([...prev].filter((file) => stripPositions.has(file)));
            if (next.size === prev.size) return prev;
            const removed = prev.size - next.size;
            showNotice(`筛选或折叠变化，已从所选中移除 ${removed} 张`);
            return next;
        });
    }, [stripPositions, showNotice]);

    const handleSelectFromFilmstrip = useCallback(
        (fileName, event) => {
            setSessionComplete(false);
            if (event?.shiftKey) {
                const start = stripPositions.get(lastAnchorRef.current) ?? stripPositions.get(activePhoto);
                const end = stripPositions.get(fileName);
                if (start != null && end != null) {
                    const [lo, hi] = start < end ? [start, end] : [end, start];
                    const nextSet = new Set(event.metaKey || event.ctrlKey ? selectedMulti : []);
                    for (let i = lo; i <= hi; i += 1) nextSet.add(names[i]);
                    setSelectedMulti(nextSet);
                    onSelectPhoto(fileName);
                    return;
                }
            }
            if (event?.metaKey || event?.ctrlKey) {
                const nextSet = new Set(selectedMulti);
                if (!nextSet.size && stripPositions.has(activePhoto)) nextSet.add(activePhoto);
                if (nextSet.has(fileName)) nextSet.delete(fileName);
                else nextSet.add(fileName);
                setSelectedMulti(nextSet);
                const selected = nextSet.size && !nextSet.has(fileName) ? [...nextSet].at(-1) : fileName;
                lastAnchorRef.current = selected;
                onSelectPhoto(selected);
                return;
            }
            if (selectedMulti.size > 0) setSelectedMulti(new Set());
            lastAnchorRef.current = fileName;
            onSelectPhoto(fileName);
        },
        [names, stripPositions, activePhoto, selectedMulti, onSelectPhoto]
    );

    const handleToggleMultiSelect = useCallback((fileName, { isStackCover } = {}) => {
        setSelectedMulti((prev) => {
            const next = new Set(prev);
            const adding = !next.has(fileName);
            if (adding) next.add(fileName);
            else next.delete(fileName);
            if (adding && isStackCover) {
                showNotice('已勾选封面帧（仅此帧，展开连拍可多选）');
            }
            return next;
        });
        lastAnchorRef.current = fileName;
    }, [showNotice]);

    const resetFilters = () => {
        setMinRating(0);
        setQueueFilter('all');
        setBurstOnly(false);
        setFacesOnly(false);
        setFlaggedOnly(false);
        setPickRoleFilter('all');
        setCameraFilter('all');
        setPersonFilter('all');
        setSceneFilter('all');
        setSortMode('time');
        setVerdictFilter('all');
        setQuery('');
        onConfigChange({ ...config, fileTypes: ['raw', 'jpg', 'png'] });
    };

    const selectMember = (name) => {
        if (!positions.has(name)) resetFilters();
        setSelectedMulti(new Set());
        if ((photoMeta[name]?.rating || 0) < minRating) setMinRating(0);
        if (verdictFilter !== 'all' && resolveVerdict(name, resultsByFile, overrides) !== verdictFilter) {
            setVerdictFilter('all');
        }
        onSelectPhoto(name);
    };

    const captureViewSnapshot = () => ({
        verdictFilter,
        queueFilter,
        minRating,
        flaggedOnly,
        pickRoleFilter,
        cameraFilter,
        personFilter,
        sceneFilter,
        facesOnly,
        burstOnly,
        query,
        sortMode,
        stackMode,
        gridMode,
        selectedPhoto: activePhoto,
        selectedMulti: new Set(selectedMulti),
    });

    const restoreViewSnapshot = (snap) => {
        if (!snap) return;
        setVerdictFilter(snap.verdictFilter);
        setQueueFilter(snap.queueFilter);
        setMinRating(snap.minRating);
        setFlaggedOnly(snap.flaggedOnly);
        setPickRoleFilter(snap.pickRoleFilter || 'all');
        setCameraFilter(snap.cameraFilter || 'all');
        setPersonFilter(snap.personFilter || 'all');
        setSceneFilter(snap.sceneFilter || 'all');
        setFacesOnly(snap.facesOnly);
        setBurstOnly(snap.burstOnly);
        setQuery(snap.query);
        setSortMode(snap.sortMode);
        setStackMode(snap.stackMode);
        setGridMode(snap.gridMode);
        if (snap.selectedPhoto && photos.includes(snap.selectedPhoto)) {
            onSelectPhoto(snap.selectedPhoto);
        }
        if (snap.selectedMulti?.size) {
            setSelectedMulti(new Set([...snap.selectedMulti].filter((f) => photos.includes(f))));
        }
    };

    // Normal C comparison
    const openComparison = () => {
        const files = activeGroup?.files || orderedPhotos;
        if (!activePhoto || files.length < 2) return;
        setSelectedMulti(new Set());
        setNotice(null);
        setBurstReviewSession(null);
        setCompareInitialViewState(null);
        const left = activeGroup?.bestFileName || activePhoto;
        const right = left === activePhoto ? files[(files.indexOf(left) + 1) % files.length] : activePhoto;
        setIsLightboxOpen(false);
        setOpenPopover(null);
        setComparison({ left, right, files });
    };

    // 5.1 Enter Burst Review Queue (either whole pending queue or a single group)
    const startBurstReview = (targetFingerprint = null) => {
        const isSingleGroup = Boolean(targetFingerprint);
        const queue = isSingleGroup
            ? [targetFingerprint]
            : burstEval.reviewQueue.map((item) => item.fingerprint);
        if (!queue.length) {
            showNotice('当前没有待复核的连拍组');
            return;
        }
        const firstEval = burstEval.byFingerprint.get(queue[0]);
        if (!firstEval) return;
        const pair = pickInitialReviewPair(firstEval, resultsByFile, overrides);
        const snap = captureViewSnapshot();
        setIsLightboxOpen(false);
        setOpenPopover(null);
        setKeepBestModalOpen(false);
        setCompareInitialViewState(null);
        setCompareReturnContext(null);
        setBurstReviewSession({
            queue,
            index: 0,
            deferred: [],
            confirmedCount: 0,
            isSingleGroup,
            isRoundEnd: false,
            startedAt: Date.now(),
            returnViewSnapshot: snap,
        });
        setComparison({
            left: pair.left,
            right: pair.right,
            files: firstEval.group.files,
        });
    };

    const currentReviewFingerprint = burstReviewSession && !burstReviewSession.isRoundEnd
        ? burstReviewSession.queue[burstReviewSession.index]
        : null;
    const currentReviewEval = currentReviewFingerprint
        ? burstEval.byFingerprint.get(currentReviewFingerprint)
        : null;

    // Keep comparison pair synced when currentReviewEval changes (e.g., after retry scan)
    useEffect(() => {
        if (!burstReviewSession || burstReviewSession.isRoundEnd || !currentReviewEval) return;
        const files = currentReviewEval.group.files;
        setComparison((prev) => {
            if (prev && prev.left && files.includes(prev.left) && (!prev.right || files.includes(prev.right))) {
                return prev.files === files ? prev : { ...prev, files };
            }
            const pair = pickInitialReviewPair(currentReviewEval, resultsByFile, overrides);
            return { left: pair.left, right: pair.right, files };
        });
    }, [burstReviewSession, currentReviewEval, resultsByFile, overrides]);

    const currentReviewDraft = currentReviewFingerprint ? (burstDrafts[currentReviewFingerprint] || {}) : {};
    const hasCurrentReviewDraft = Object.values(currentReviewDraft).some((v) => v === 'keep' || v === 'reject');

    const updateReviewDraft = useCallback((fingerprint, updates) => {
        if (!fingerprint) return;
        setBurstDrafts((prev) => {
            const oldDraft = prev[fingerprint] || {};
            const stack = burstDraftUndoRef.current[fingerprint] || [];
            stack.push({ ...oldDraft });
            if (stack.length > 30) stack.shift();
            burstDraftUndoRef.current[fingerprint] = stack;
            setBurstDraftUndoTick((t) => t + 1);

            const nextDraft = { ...oldDraft };
            for (const [fileName, val] of Object.entries(updates)) {
                if (val === 'keep' || val === 'reject') nextDraft[fileName] = val;
                else delete nextDraft[fileName];
            }
            return { ...prev, [fingerprint]: nextDraft };
        });
    }, []);

    const undoCurrentReviewDraft = useCallback(() => {
        if (!currentReviewFingerprint) return;
        const stack = burstDraftUndoRef.current[currentReviewFingerprint];
        if (!stack?.length) return;
        const prevDraft = stack.pop();
        setBurstDraftUndoTick((t) => t + 1);
        setBurstDrafts((prev) => ({ ...prev, [currentReviewFingerprint]: prevDraft }));
    }, [currentReviewFingerprint]);

    const clearReviewDraft = useCallback((fingerprint) => {
        if (!fingerprint) return;
        delete burstDraftUndoRef.current[fingerprint];
        setBurstDraftUndoTick((t) => t + 1);
        setBurstDrafts((prev) => {
            const next = { ...prev };
            delete next[fingerprint];
            return next;
        });
    }, []);

    const exitBurstReview = useCallback((discardDraft = false) => {
        const snap = burstReviewSession?.returnViewSnapshot;
        if (discardDraft && currentReviewFingerprint) {
            clearReviewDraft(currentReviewFingerprint);
        }
        setBurstReviewSession(null);
        setComparison(null);
        setCompareInitialViewState(null);
        setCompareReturnContext(null);
        restoreViewSnapshot(snap);
    }, [burstReviewSession, currentReviewFingerprint, clearReviewDraft]);

    const advanceReviewQueue = useCallback((nextSessionPatch) => {
        setBurstReviewSession((prev) => {
            if (!prev) return null;
            const updated = { ...prev, ...nextSessionPatch };
            if (updated.isSingleGroup) {
                // Single-group review returns immediately to workbench
                setComparison(null);
                restoreViewSnapshot(updated.returnViewSnapshot);
                return null;
            }
            const nextIdx = updated.index + 1;
            if (nextIdx < updated.queue.length) {
                const nextFp = updated.queue[nextIdx];
                const nextEval = burstEval.byFingerprint.get(nextFp);
                if (nextEval) {
                    const pair = pickInitialReviewPair(nextEval, resultsByFile, overrides);
                    setComparison({ left: pair.left, right: pair.right, files: nextEval.group.files });
                }
                return { ...updated, index: nextIdx, startedAt: Date.now() };
            }
            // End of pass
            if (updated.deferred.length > 0) {
                return { ...updated, isRoundEnd: true };
            }
            setComparison(null);
            restoreViewSnapshot(updated.returnViewSnapshot);
            showNotice(`已完成全部 ${updated.confirmedCount} 组连拍复核 · 可 ⌘Z 撤销`);
            return null;
        });
    }, [burstEval.byFingerprint, resultsByFile, overrides, showNotice]);

    const commitCurrentReviewGroup = useCallback(({ status }) => {
        if (!currentReviewEval || !currentReviewFingerprint) return;
        const readable = currentReviewEval.readableFiles || [];
        const draft = burstDrafts[currentReviewFingerprint] || {};
        const now = new Date().toISOString();
        const changes = [];
        let keepCount = 0;
        let rejectCount = 0;

        for (const fileName of readable) {
            const verdict = status === 'discarded' ? VERDICTS.REJECT : draft[fileName];
            if (verdict !== VERDICTS.KEEP && verdict !== VERDICTS.REJECT) continue;
            const prevOverride = overrides[fileName];
            const nextOverride = createOverrideEntry(verdict, DECISION_SOURCES.GROUP_REVIEW, { locked: true, updatedAt: now });
            changes.push({ fileName, prevOverride, nextOverride });
            if (verdict === VERDICTS.KEEP) keepCount++;
            else rejectCount++;
        }

        const prevReview = burstReviews[currentReviewFingerprint];
        const nextReview = {
            status,
            files: [...currentReviewEval.group.files],
            updatedAt: now,
        };

        recordEdit({
            type: 'burst_commit',
            changes,
            fingerprint: currentReviewFingerprint,
            prevReview,
            nextReview,
        });
        if (changes.length) {
            applyOverridesBatch(Object.fromEntries(changes.map(({ fileName, nextOverride }) => [fileName, nextOverride])));
        }
        applyBurstReviewsBatch?.({ [currentReviewFingerprint]: nextReview });
        clearReviewDraft(currentReviewFingerprint);

        const durationMs = burstReviewSession?.startedAt ? Date.now() - burstReviewSession.startedAt : 0;
        Bridge.trackAnalytics({
            event: 'burst_group_reviewed',
            action: status,
            groupSize: currentReviewEval.group.size,
            keepCount,
            rejectCount,
            reasonCode: currentReviewEval.primaryReason?.code || 'unknown',
            durationMs,
        });

        showNotice(
            status === 'discarded'
                ? `已整组不用（${rejectCount} 张淘汰）· ⌘Z 撤销`
                : `已确认本组 ${keepCount} 留 ${rejectCount} 淘汰 · ⌘Z 撤销`
        );
        advanceReviewQueue({ confirmedCount: (burstReviewSession?.confirmedCount || 0) + 1 });
    }, [
        currentReviewEval, currentReviewFingerprint, burstDrafts, overrides, burstReviews,
        applyOverridesBatch, applyBurstReviewsBatch, clearReviewDraft, burstReviewSession,
        advanceReviewQueue, showNotice,
    ]);

    const saveReadablePartialInReview = useCallback(() => {
        if (!currentReviewEval || !currentReviewFingerprint) return;
        const readable = currentReviewEval.readableFiles || [];
        const draft = burstDrafts[currentReviewFingerprint] || {};
        const now = new Date().toISOString();
        const changes = [];
        for (const fileName of readable) {
            const verdict = draft[fileName];
            if (verdict !== VERDICTS.KEEP && verdict !== VERDICTS.REJECT) continue;
            const prevOverride = overrides[fileName];
            const nextOverride = createOverrideEntry(verdict, DECISION_SOURCES.MANUAL, { locked: true, updatedAt: now });
            changes.push({ fileName, prevOverride, nextOverride });
        }
        if (changes.length) {
            applyChanges(changes);
            clearReviewDraft(currentReviewFingerprint);
            showNotice(`已保存 ${changes.length} 张可读帧的判定，本组仍保持待看`);
        }
        if (burstReviewSession?.isSingleGroup) {
            exitBurstReview(false);
        } else {
            advanceReviewQueue({
                deferred: [...(burstReviewSession?.deferred || []), currentReviewFingerprint],
            });
        }
    }, [currentReviewEval, currentReviewFingerprint, burstDrafts, overrides, clearReviewDraft, burstReviewSession, exitBurstReview, advanceReviewQueue, showNotice]);

    const deferCurrentReviewGroup = useCallback(() => {
        if (!currentReviewFingerprint || !burstReviewSession) return;
        const nextDeferred = burstReviewSession.deferred.includes(currentReviewFingerprint)
            ? burstReviewSession.deferred
            : [...burstReviewSession.deferred, currentReviewFingerprint];
        showNotice('已移到本轮末尾稍后看（草稿已保留）');
        advanceReviewQueue({ deferred: nextDeferred });
    }, [currentReviewFingerprint, burstReviewSession, advanceReviewQueue, showNotice]);

    const continueDeferredGroups = useCallback(() => {
        if (!burstReviewSession?.deferred?.length) return;
        const nextQueue = burstReviewSession.deferred.filter((fp) => burstEval.byFingerprint.has(fp));
        if (!nextQueue.length) {
            exitBurstReview(false);
            return;
        }
        const firstEval = burstEval.byFingerprint.get(nextQueue[0]);
        const pair = pickInitialReviewPair(firstEval, resultsByFile, overrides);
        setComparison({ left: pair.left, right: pair.right, files: firstEval.group.files });
        setBurstReviewSession((prev) => ({
            ...prev,
            queue: nextQueue,
            index: 0,
            deferred: [],
            isRoundEnd: false,
            startedAt: Date.now(),
        }));
    }, [burstReviewSession, burstEval.byFingerprint, resultsByFile, overrides, exitBurstReview]);

    // Compare -> Temporary single-photo face inspection round-trip (5.2)
    const handleInspectFaceFromCompare = useCallback((fileName, viewState) => {
        if (!fileName || !comparison) return;
        setCompareReturnContext({
            comparison,
            burstReviewSession,
            viewState,
            fromFileName: fileName,
        });
        setComparison(null);
        setGridMode(false);
        if (!positions.has(fileName)) resetFilters();
        onSelectPhoto(fileName);
        requestAnimationFrame(() => {
            faceSectionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        });
    }, [comparison, burstReviewSession, positions, onSelectPhoto]);

    const returnToCompareFromInspect = useCallback(() => {
        if (!compareReturnContext) return;
        const ctx = compareReturnContext;
        setCompareReturnContext(null);
        setZoom(null);
        setCompareInitialViewState(ctx.viewState || null);
        if (ctx.burstReviewSession) setBurstReviewSession(ctx.burstReviewSession);
        setComparison(ctx.comparison);
    }, [compareReturnContext]);

    const comparisonGroup = useMemo(() => {
        if (!comparison || comparison.files.length <= 41) return comparison;
        const { files, right } = comparison;
        const idx = files.indexOf(right);
        return {
            files: Array.from({ length: 41 }, (_, i) => files[(idx + i - 20 + files.length) % files.length]),
        };
    }, [comparison]);

    const comparePhoto = (fileName) => {
        if (!fileName) return null;
        const result = resultsByFile.get(fileName);
        return {
            fileName,
            src: getPhotoSrc(fileName, result),
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            isLocked: isOverrideLocked(overrides[fileName]),
            rating: photoMeta[fileName]?.rating,
            pickRole: normalizePickRole(photoMeta[fileName]),
            score: result?.score,
            sharpnessScore: result?.sharpnessScore,
            reason: result?.reason,
            facesCount: result?.faces?.length,
            faceSummary: getFaceInspectionSummary(result),
            isBest: groupByFile.get(fileName)?.bestFileName === fileName,
        };
    };

    const reviewModeProps = useMemo(() => {
        if (!burstReviewSession) return null;
        const evalItem = currentReviewEval;
        const frameItems = (evalItem?.group?.files || []).map((fileName, idx) => {
            const result = resultsByFile.get(fileName);
            return {
                fileName,
                index: idx,
                src: getPhotoSrc(fileName, result),
                verdict: resolveVerdict(fileName, resultsByFile, overrides),
                isLocked: isOverrideLocked(overrides[fileName]),
                isFailed: result?.verdict === VERDICTS.FAILED,
                isUnanalyzed: !result,
                isBest: evalItem?.group?.bestFileName === fileName,
                reason: result?.reason || '',
                score: result?.score,
                sharpnessScore: result?.sharpnessScore,
                rating: photoMeta[fileName]?.rating,
                pickRole: normalizePickRole(photoMeta[fileName]),
                faceSummary: getFaceInspectionSummary(result),
            };
        });
        const includesOutsideFilter = Boolean(
            hasActiveScopeFilter && evalItem?.group?.files?.some((f) => !positions.has(f))
        );
        const draftUndoAvailable = Boolean(
            currentReviewFingerprint && (burstDraftUndoRef.current[currentReviewFingerprint]?.length || 0) > 0
        );
        return {
            queueIndex: burstReviewSession.index,
            queueTotal: burstReviewSession.queue.length,
            isSingleGroup: burstReviewSession.isSingleGroup,
            includesOutsideFilter,
            evaluation: evalItem,
            draft: currentReviewDraft,
            hasCurrentDraft: hasCurrentReviewDraft,
            draftUndoAvailable,
            isQueueRoundEnd: burstReviewSession.isRoundEnd,
            roundSummary: {
                confirmedCount: burstReviewSession.confirmedCount,
                deferredCount: burstReviewSession.deferred.length,
            },
            frameItems,
            onDraftAction: (updates) => updateReviewDraft(currentReviewFingerprint, updates),
            onUndoDraft: undoCurrentReviewDraft,
            onClearCurrentDraft: () => clearReviewDraft(currentReviewFingerprint),
            onCommitGroup: commitCurrentReviewGroup,
            onSaveReadablePartial: saveReadablePartialInReview,
            onDeferGroup: deferCurrentReviewGroup,
            onContinueDeferred: continueDeferredGroups,
            onRetryFailedFiles: (failedFiles) => {
                if (!currentProject || !failedFiles?.length) return;
                onStartScan(currentProject.path, config.scoreRange.max, ['raw', 'jpg', 'png'], null, { onlyFiles: failedFiles });
                showNotice(`正在重试读取 ${failedFiles.length} 张失败帧…`);
            },
            onContinueScan: () => {
                if (!currentProject) return;
                const missing = currentReviewEval?.missingResultFiles || [];
                onStartScan(
                    currentProject.path,
                    config.scoreRange.max,
                    ['raw', 'jpg', 'png'],
                    null,
                    missing.length ? { onlyFiles: missing } : {}
                );
                showNotice('已继续质检未完成照片…');
            },
            onLocateFolder: () => {
                if (currentProject?.path) Bridge.openFilePath(currentProject.path);
            },
            onExitKeepDraft: () => exitBurstReview(false),
            onExitDiscardDraft: () => exitBurstReview(true),
        };
    }, [
        burstReviewSession, currentReviewEval, currentReviewFingerprint, currentReviewDraft,
        hasCurrentReviewDraft, burstDraftUndoTick, resultsByFile, getPhotoSrc, overrides, photoMeta,
        hasActiveScopeFilter, positions, updateReviewDraft, undoCurrentReviewDraft, clearReviewDraft,
        commitCurrentReviewGroup, saveReadablePartialInReview, deferCurrentReviewGroup,
        continueDeferredGroups, currentProject, onStartScan, config.scoreRange.max, exitBurstReview, showNotice,
    ]);

    const activeSrc = activePhoto && getPhotoSrc(activePhoto, selectedResult);
    const nextPhotoName = !gridMode && !comparison && activeIndex >= 0 ? orderedPhotos[activeIndex + 1] : null;
    const nextPreloadSrc = useMemo(() => {
        if (!nextPhotoName || inferPhotoType(nextPhotoName) === 'RAW') return null;
        return getPhotoSrc(nextPhotoName, resultsByFile.get(nextPhotoName));
    }, [nextPhotoName, resultsByFile, getPhotoSrc]);

    // Immediate preload + img.decode() for activeIndex + 1, +2, -1 (zero white flash, skip RAW).
    useEffect(() => {
        if (gridMode || comparison || activeIndex < 0) return;
        const cache = decodedCacheRef.current;
        const targets = [activeIndex + 1, activeIndex + 2, activeIndex - 1];
        for (const i of targets) {
            const name = orderedPhotos[i];
            if (!name || inferPhotoType(name) === 'RAW') continue;
            const url = getPhotoSrc(name, resultsByFile.get(name));
            if (!url || cache.has(url)) continue;
            const img = new Image();
            img.decoding = 'async';
            img.src = url;
            img.decode().catch(() => {});
            cache.set(url, img);
            if (cache.size > 14) {
                const oldestKey = cache.keys().next().value;
                cache.delete(oldestKey);
            }
        }
    }, [activeIndex, orderedPhotos, resultsByFile, getPhotoSrc, gridMode, comparison]);

    // Helper: measure a thumbnail's bounding rect for Grid <-> Single FLIP.
    const findThumbRect = useCallback((fileName) => {
        if (!fileName || !stageRef.current) return null;
        const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(fileName)
            : fileName.replace(/(["\\])/g, '\\$1');
        const btn = stageRef.current.querySelector(`[data-photo-file="${escaped}"]`);
        if (!btn) return null;
        const img = btn.querySelector('img');
        const imgRect = img?.getBoundingClientRect();
        if (imgRect && imgRect.width > 0 && imgRect.height > 0) return imgRect;
        const btnRect = btn.getBoundingClientRect();
        return btnRect.width > 0 && btnRect.height > 0 ? btnRect : null;
    }, []);

    // Grid -> Single Photo shared-element FLIP (200ms EASE_ENTER) + grid fade-out (120ms EASE_EXIT).
    const openSingleFromGrid = useCallback((targetFile) => {
        const fileToOpen = targetFile || activePhoto;
        if (!fileToOpen) {
            setGridMode(false);
            return;
        }
        const firstRect = findThumbRect(fileToOpen);
        enteredFromGridRef.current = true;
        setSessionComplete(false);
        setReverseFlip(null);
        setReverseFlipRect(null);
        if (firstRect && !prefersReducedMotion()) {
            setGridExiting(true);
            setStageEnterMotion({
                id: `flip-${Date.now()}-${Math.random()}`,
                kind: 'flip',
                firstRect,
            });
        } else {
            setStageEnterMotion(null);
        }
        if (fileToOpen !== selectedPhoto) onSelectPhoto(fileToOpen);
        setGridMode(false);
    }, [activePhoto, findThumbRect, selectedPhoto, onSelectPhoto]);

    // Single Photo -> Grid reverse FLIP (180ms EASE_ENTER).
    const returnToGridWithFlip = useCallback(() => {
        const firstRect = mainImgRef.current?.getBoundingClientRect();
        enteredFromGridRef.current = false;
        setSessionComplete(false);
        setGridExiting(false);
        if (activePhoto && activeSrc && firstRect && firstRect.width > 0 && firstRect.height > 0 && !prefersReducedMotion()) {
            setReverseFlip({
                id: `rflip-${Date.now()}-${Math.random()}`,
                fileName: activePhoto,
                src: activeSrc,
                firstRect,
            });
            setReverseFlipRect(null);
        } else {
            setReverseFlip(null);
            setReverseFlipRect(null);
        }
        setGridMode(true);
    }, [activePhoto, activeSrc]);

    // Verdict Ghost directional slide-out animation (140ms EASE_EXIT, interruptible).
    useLayoutEffect(() => {
        if (!verdictGhost || !verdictGhostRef.current) return;
        const ghostId = verdictGhost.id;
        if (prefersReducedMotion()) {
            setVerdictGhost(null);
            return;
        }
        const toTransform = verdictGhost.verdict === VERDICTS.KEEP
            ? 'translate3d(48px, 0, 0) scale(0.98)'
            : verdictGhost.verdict === VERDICTS.REJECT
                ? 'translate3d(-48px, 0, 0) scale(0.98)'
                : 'translate3d(0, 48px, 0) scale(0.98)';
        runInterruptibleAnimation(
            verdictGhostRef.current,
            [
                { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
                { transform: toTransform, opacity: 0 },
            ],
            {
                duration: DUR_VERDICT,
                easing: EASE_EXIT,
                fill: 'forwards',
                willChange: 'transform, opacity',
                onFinish: () => setVerdictGhost((cur) => (cur?.id === ghostId ? null : cur)),
            },
            verdictGhostAnimRef
        );
    }, [verdictGhost]);

    // Grid exit fade-out layer (120ms EASE_EXIT) when morphing Grid -> Single.
    useLayoutEffect(() => {
        if (!gridExiting || !gridExitRef.current) return;
        if (prefersReducedMotion()) {
            setGridExiting(false);
            return;
        }
        runInterruptibleAnimation(
            gridExitRef.current,
            [{ opacity: 1 }, { opacity: 0 }],
            {
                duration: 120,
                easing: EASE_EXIT,
                fill: 'forwards',
                willChange: 'opacity',
                onFinish: () => setGridExiting(false),
            },
            gridExitAnimRef
        );
    }, [gridExiting]);

    // Reverse FLIP (Single -> Grid, 180ms EASE_ENTER): locate target thumbnail rect after grid renders.
    useLayoutEffect(() => {
        if (!gridMode || !reverseFlip) return;
        let cancelled = false;
        const locate = (retries) => {
            if (cancelled) return;
            const target = findThumbRect(reverseFlip.fileName);
            if (target) {
                setReverseFlipRect(target);
            } else if (retries > 0) {
                requestAnimationFrame(() => locate(retries - 1));
            } else {
                setReverseFlip(null);
            }
        };
        locate(3);
        return () => { cancelled = true; };
    }, [gridMode, reverseFlip, findThumbRect]);

    useLayoutEffect(() => {
        if (!reverseFlip || !reverseFlipRect || !reverseFlipRef.current) return;
        const flipId = reverseFlip.id;
        playFlip(
            reverseFlipRef.current,
            reverseFlip.firstRect,
            {
                duration: 180,
                easing: EASE_ENTER,
                onFinish: () => {
                    setReverseFlip((cur) => (cur?.id === flipId ? null : cur));
                    setReverseFlipRect(null);
                },
            },
            reverseFlipAnimRef
        );
    }, [reverseFlip, reverseFlipRect]);
    const pendingPreview = !selectedResult && (isScanning || !projectLoaded);

    const toggleFileType = (key) => {
        const fileTypes = config.fileTypes.includes(key)
            ? config.fileTypes.filter((value) => value !== key)
            : [...config.fileTypes, key];
        if (fileTypes.length) onConfigChange({ ...config, fileTypes });
    };

    const handleStart = () => {
        if (!currentProject) return;
        onStartScan(currentProject.path, config.scoreRange.max, ['raw', 'jpg', 'png'], null);
    };

    const replaceOverride = (fileName, value) => applyOverridesBatch({ [fileName]: value });

    function recordEdit(entry) {
        undoStack.current.push(entry);
        if (undoStack.current.length > 50) undoStack.current.shift();
        setUndoCount(undoStack.current.length);
    }

    function applyChanges(changes) {
        if (!changes.length) return;
        recordEdit({ type: 'batch', changes });
        applyOverridesBatch(Object.fromEntries(changes.map(({ fileName, nextOverride }) => [fileName, nextOverride])));
    }

    const applyVerdictToSelection = (verdict) => {
        const targets = [...selectedMulti].filter((file) => stripPositions.has(file));
        if (!targets.length) return;
        const now = new Date().toISOString();
        const changes = [];
        for (const fileName of targets) {
            const prevOverride = overrides[fileName];
            if (resolveVerdict(fileName, resultsByFile, overrides) === verdict && isOverrideLocked(prevOverride)) continue;
            const nextOverride = createOverrideEntry(verdict, DECISION_SOURCES.MANUAL, { locked: true, updatedAt: now });
            changes.push({ fileName, prevOverride, nextOverride });
        }
        applyChanges(changes);
        showNotice(`已将选中的 ${targets.length} 张照片设为「${statusLabel(verdict)}」，可 ⌘Z 撤销`);
        setSelectedMulti(new Set());
    };

    // Single-group safe one-click keep-best (only for auto_eligible groups)
    const keepBestSingleGroup = (evalItem) => {
        if (!evalItem) return;
        if (evalItem.needsReview) {
            startBurstReview(evalItem.fingerprint);
            return;
        }
        const plan = buildSafeKeepBestBatchOverrides([evalItem], overrides);
        if (!plan.changedFiles.length) {
            showNotice('本组已留最佳，无新变更');
            return;
        }
        applyChanges(plan.changedFiles);
        showNotice(`本组已保留 ${plan.keptCount} 张、淘汰 ${plan.rejectedCount} 张`, [
            { label: '撤销', onClick: () => undoEdit() },
        ]);
    };

    // Open project-wide keep-best preview modal (5.1)
    const openKeepBestPreview = () => {
        setOpenPopover(null);
        setKeepBestOpenSignature(keepBestSignature);
        setKeepBestModalOpen(true);
    };

    const executeKeepBestBatch = () => {
        if (isScanning || keepBestPlan.eligibleGroups === 0) return;
        applyChanges(keepBestPlan.changedFiles);
        setKeepBestModalOpen(false);
        Bridge.trackAnalytics({
            event: 'burst_keep_best_batch',
            eligibleGroups: keepBestPlan.eligibleGroups,
            reviewGroups: keepBestPlan.reviewGroups,
            manualDoneGroups: keepBestPlan.manualDoneGroups,
            keptCount: keepBestPlan.keptCount,
            rejectedCount: keepBestPlan.rejectedCount,
            skippedGroups: keepBestPlan.reviewGroups + keepBestPlan.manualDoneGroups + keepBestPlan.alreadyAppliedGroups,
        });
        const actions = [];
        if (keepBestPlan.reviewGroups > 0) {
            actions.push({ label: '开始复核', onClick: () => startBurstReview(null) });
        }
        if (keepBestPlan.changedFiles.length > 0) {
            actions.push({ label: '撤销', onClick: () => undoEdit() });
        }
        showNotice(
            `已处理 ${keepBestPlan.eligibleGroups} 组${keepBestPlan.reviewGroups > 0 ? ` · 仍有 ${keepBestPlan.reviewGroups} 组待看` : ''}`,
            actions
        );
    };

    const pickPair = (keep, reject) => {
        const now = new Date().toISOString();
        const changes = [];
        for (const [fileName, verdict] of [
            [keep, VERDICTS.KEEP],
            [reject, VERDICTS.REJECT],
        ]) {
            const prevOverride = overrides[fileName];
            const nextOverride = createOverrideEntry(verdict, DECISION_SOURCES.MANUAL, { locked: true, updatedAt: now });
            changes.push({ fileName, prevOverride, nextOverride });
        }
        applyChanges(changes);
        if (changes.length) showNotice(`已保留 ${keep}，淘汰 ${reject} · ⌘Z 撤销`);
    };

    const pickBoth = (left, right) => {
        if (!left || !right) return;
        const now = new Date().toISOString();
        const changes = [left, right].map((fileName) => ({
            fileName,
            prevOverride: overrides[fileName],
            nextOverride: createOverrideEntry(VERDICTS.KEEP, DECISION_SOURCES.MANUAL, { locked: true, updatedAt: now }),
        }));
        applyChanges(changes);
        showNotice(`已同时保留 ${left} 与 ${right} · ⌘Z 撤销`);
    };

    const ratePhoto = (rating) => {
        if (!activePhoto || activeMeta.rating === rating) return;
        const targets = expandPairedFiles(activePhoto, pairIndex, combineRawJpg);
        const prevRatings = Object.fromEntries(targets.map((f) => [f, photoMeta[f]?.rating]));
        recordEdit({ type: 'rating', fileName: activePhoto, rating: activeMeta.rating, prevRatings });
        setPhotoMeta((prev) => {
            const next = { ...prev };
            for (const f of targets) {
                next[f] = { ...next[f], rating };
            }
            return next;
        });
        if (rating < minRating) selectRelative(activeIndex + 1 < orderedPhotos.length ? 1 : -1);
    };

    const setVerdict = (fileName, verdict) => {
        // When temporarily inspecting a frame from burst review queue, write to that group's draft!
        if (compareReturnContext?.burstReviewSession && currentReviewFingerprint
            && currentReviewEval?.group?.files?.includes(fileName)) {
            const nextDraftVal = verdict === VERDICTS.REVIEW ? undefined : verdict;
            updateReviewDraft(currentReviewFingerprint, { [fileName]: nextDraftVal });
            showNotice(`已更新本组草稿：${fileName} → ${nextDraftVal ? statusLabel(nextDraftVal) : '未定'}`);
            return;
        }

        // Micro confirmation flash on corresponding verdict button (100ms opacity).
        if (verdict && verdictBtnRefs.current[verdict]) {
            flashElement(verdictBtnRefs.current[verdict], verdictBtnAnimRefs.current[verdict]);
        }

        const targets = expandPairedFiles(fileName, pairIndex, combineRawJpg);
        const now = new Date().toISOString();
        const batchPatch = {};
        const prevOverridesMap = {};
        const prevPickRolesMap = {};
        let hasAnyChange = false;
        let clearsAnyPick = false;

        for (const f of targets) {
            const prevOverride = overrides[f];
            const previous = typeof prevOverride === 'string' ? prevOverride : prevOverride?.verdict;
            const prevPickRole = normalizePickRole(photoMeta[f]);
            const clearsPick = Boolean(prevPickRole && verdict && verdict !== VERDICTS.KEEP);
            if (previous !== verdict || (verdict && !isOverrideLocked(prevOverride)) || clearsPick) {
                hasAnyChange = true;
                prevOverridesMap[f] = prevOverride;
                batchPatch[f] = verdict ? createOverrideEntry(verdict, DECISION_SOURCES.MANUAL, { updatedAt: now }) : undefined;
                if (clearsPick) {
                    clearsAnyPick = true;
                    prevPickRolesMap[f] = prevPickRole;
                }
            }
        }

        if (hasAnyChange) {
            recordEdit({
                type: 'verdict',
                fileName,
                prevOverride: overrides[fileName],
                prevOverridesMap,
                ...(clearsAnyPick ? { prevPickRolesMap } : {}),
            });
            if (Object.keys(batchPatch).length > 1) {
                applyOverridesBatch(batchPatch);
            } else {
                replaceOverride(fileName, batchPatch[fileName]);
            }
            if (clearsAnyPick) {
                setPhotoMeta((prev) => {
                    const next = { ...prev };
                    for (const f of Object.keys(prevPickRolesMap)) {
                        const nextMeta = { ...next[f] };
                        delete nextMeta.pickRole;
                        next[f] = nextMeta;
                    }
                    return next;
                });
            }
        }
        if (comparison || compareReturnContext) return;

        const nextVerdict = verdict || resolveVerdict(fileName, resultsByFile);
        const leavesFilter = (verdictFilter !== 'all' && nextVerdict !== verdictFilter)
            || (queues && queueFilter !== 'all'
                && bucketFor(resultsByFile.get(fileName), verdict) !== queueFilter);

        const isSingleStage = !gridMode;
        if ((autoAdvance && verdict) || leavesFilter) {
            const next = orderedPhotos[activeIndex + 1] || (leavesFilter && orderedPhotos[activeIndex - 1]);
            if (isSingleStage && verdict && fileName === activePhoto && activeSrc) {
                const ghostId = `vg-${Date.now()}-${Math.random()}`;
                setVerdictGhost({ id: ghostId, src: activeSrc, fileName, verdict });
                if (next) {
                    setStageEnterMotion({ id: `em-${ghostId}`, kind: 'verdict' });
                }
            }
            if (next) {
                setSessionComplete(false);
                lastAnchorRef.current = null;
                onSelectPhoto(next);
            } else if (verdict && orderedPhotos.length > 0 && activeIndex === orderedPhotos.length - 1) {
                setSessionComplete(true);
            }
        } else if (verdict && orderedPhotos.length > 0 && activeIndex === orderedPhotos.length - 1) {
            // Even with autoAdvance off, if every photo in current queue is now judged at the final frame, show completion.
            const allHandled = orderedPhotos.every((f) => {
                if (f === fileName) return true;
                const v = resolveVerdict(f, resultsByFile, overrides);
                return v === VERDICTS.KEEP || v === VERDICTS.REJECT || v === VERDICTS.REVIEW;
            });
            if (allHandled && isSingleStage && fileName === activePhoto && activeSrc) {
                setVerdictGhost({ id: `vg-${Date.now()}-${Math.random()}`, src: activeSrc, fileName, verdict });
                setSessionComplete(true);
            }
        }
    };

    const undoEdit = () => {
        const entry = undoStack.current.pop();
        setUndoCount(undoStack.current.length);
        if (!entry) return;
        if (entry.type === 'burst_commit') {
            if (entry.changes?.length) {
                applyOverridesBatch(Object.fromEntries(entry.changes.map(({ fileName, prevOverride }) => [fileName, prevOverride])));
            }
            applyBurstReviewsBatch?.({ [entry.fingerprint]: entry.prevReview ?? null });
            showNotice('已撤销整组复核提交，该组已恢复待看状态');
            return;
        }
        if (entry.type === 'batch') {
            applyOverridesBatch(Object.fromEntries(entry.changes.map(({ fileName, prevOverride }) => [fileName, prevOverride])));
            showNotice(`已撤销 ${entry.changes.length} 张照片的判定`);
            return;
        }
        if (entry.type === 'flag') {
            const targets = entry.prevFlags ? Object.keys(entry.prevFlags) : [entry.fileName];
            setPhotoMeta((prev) => {
                const next = { ...prev };
                for (const f of targets) {
                    const prevVal = entry.prevFlags ? entry.prevFlags[f] : entry.flagged;
                    next[f] = { ...next[f], flagged: prevVal };
                }
                return next;
            });
            if (!entry.flagged) setFlaggedOnly(false);
            onSelectPhoto(entry.fileName);
            return;
        }
        if (entry.type === 'pick_role') {
            const targets = entry.prevPickRolesMap ? Object.keys(entry.prevPickRolesMap) : [entry.fileName];
            setPhotoMeta((prev) => {
                const next = { ...prev };
                for (const f of targets) {
                    const nextMeta = { ...next[f] };
                    const prevRole = entry.prevPickRolesMap ? entry.prevPickRolesMap[f] : entry.prevPickRole;
                    if (prevRole) nextMeta.pickRole = prevRole;
                    else delete nextMeta.pickRole;
                    next[f] = nextMeta;
                }
                return next;
            });
            if (entry.prevOverridesMap && Object.keys(entry.prevOverridesMap).length) {
                applyOverridesBatch(entry.prevOverridesMap);
            } else if (entry.changedOverride) {
                replaceOverride(entry.fileName, entry.prevOverride);
            }
            if (!entry.prevPickRole && pickRoleFilter !== 'all') setPickRoleFilter('all');
            onSelectPhoto(entry.fileName);
            return;
        }
        const { fileName, prevOverride } = entry;
        let verdict = resolveVerdict(fileName, resultsByFile, overrides);
        let rating = photoMeta[fileName]?.rating;
        if (entry.type === 'rating') {
            rating = entry.rating;
            const prevRatings = entry.prevRatings || { [fileName]: rating };
            setPhotoMeta((prev) => {
                const next = { ...prev };
                for (const [f, prevVal] of Object.entries(prevRatings)) {
                    const meta = { ...next[f] };
                    if (prevVal === undefined) delete meta.rating;
                    else meta.rating = prevVal;
                    next[f] = meta;
                }
                return next;
            });
        } else {
            if (entry.prevOverridesMap && Object.keys(entry.prevOverridesMap).length > 1) {
                applyOverridesBatch(entry.prevOverridesMap);
            } else {
                replaceOverride(fileName, prevOverride);
            }
            if (entry.prevPickRolesMap) {
                setPhotoMeta((prev) => {
                    const next = { ...prev };
                    for (const [f, r] of Object.entries(entry.prevPickRolesMap)) {
                        next[f] = { ...next[f], pickRole: r };
                    }
                    return next;
                });
            } else if (entry.prevPickRole) {
                setPhotoMeta((prev) => ({
                    ...prev,
                    [fileName]: { ...prev[fileName], pickRole: entry.prevPickRole },
                }));
            }
            verdict = resolveVerdict(fileName, resultsByFile, { [fileName]: prevOverride });
        }
        if (verdictFilter !== 'all' && verdict !== verdictFilter) setVerdictFilter('all');
        if (queues && queueFilter !== 'all' && entry.type === 'verdict'
            && bucketFor(resultsByFile.get(fileName), prevOverride) !== queueFilter) {
            setQueueFilter('all');
        }
        if ((rating || 0) < minRating) setMinRating(0);
        onSelectPhoto(fileName);
    };

    const togglePhotoMeta = (fileName, key) => {
        const targets = expandPairedFiles(fileName, pairIndex, combineRawJpg);
        const nextVal = !photoMeta[fileName]?.[key];
        const prevFlags = Object.fromEntries(targets.map((f) => [f, photoMeta[f]?.[key]]));
        recordEdit({ type: 'flag', fileName, flagged: photoMeta[fileName]?.flagged, prevFlags });
        setPhotoMeta((prev) => {
            const next = { ...prev };
            for (const f of targets) {
                next[f] = { ...next[f], [key]: nextVal };
            }
            return next;
        });
    };

    const setPhotoPickRole = useCallback((fileName, nextRole) => {
        if (!fileName) return;
        const normalizedNext = normalizePickRole(nextRole);
        const targets = expandPairedFiles(fileName, pairIndex, combineRawJpg);
        const prevPickRole = normalizePickRole(photoMeta[fileName]);
        const anyDiff = targets.some((f) => normalizePickRole(photoMeta[f]) !== normalizedNext);
        if (!anyDiff) return;

        const now = new Date().toISOString();
        const prevPickRolesMap = {};
        const prevOverridesMap = {};
        const overridePatch = {};
        for (const f of targets) {
            prevPickRolesMap[f] = normalizePickRole(photoMeta[f]);
            const curV = resolveVerdict(f, resultsByFile, overrides);
            const prevOv = overrides[f];
            if (normalizedNext && (curV !== VERDICTS.KEEP || !isOverrideLocked(prevOv))) {
                prevOverridesMap[f] = prevOv;
                overridePatch[f] = createOverrideEntry(VERDICTS.KEEP, DECISION_SOURCES.MANUAL, { updatedAt: now });
            }
        }

        recordEdit({
            type: 'pick_role',
            fileName,
            prevPickRole,
            prevPickRolesMap,
            changedOverride: Object.keys(overridePatch).length > 0,
            prevOverride: overrides[fileName],
            prevOverridesMap,
        });

        setPhotoMeta((prev) => {
            const next = { ...prev };
            for (const f of targets) {
                const nextMeta = { ...next[f] };
                if (normalizedNext) nextMeta.pickRole = normalizedNext;
                else delete nextMeta.pickRole;
                next[f] = nextMeta;
            }
            return next;
        });

        if (Object.keys(overridePatch).length > 0) {
            applyOverridesBatch(overridePatch);
        }

        const label = normalizedNext === PICK_ROLES.PRIMARY
            ? '主选'
            : normalizedNext === PICK_ROLES.BACKUP
                ? '备选'
                : '取消主备标记';
        showNotice(`${fileName.split('/').pop()} → ${label}${targets.length > 1 ? '（已同步 RAW+JPG）' : ''}`);
    }, [photoMeta, resultsByFile, overrides, applyOverridesBatch, showNotice, pairIndex, combineRawJpg]);

    const handleSwitchPairMember = useCallback((pairId, memberFile) => {
        if (!pairId || !memberFile) return;
        setPairFormatOverrides((prev) => ({ ...prev, [pairId]: memberFile }));
        onSelectPhoto(memberFile);
    }, [onSelectPhoto]);

    const handleResolvePairConflict = useCallback((pairInfo, targetVerdict) => {
        if (!pairInfo?.files?.length || !targetVerdict) return;
        const now = new Date().toISOString();
        const changes = pairInfo.files.map((fileName) => ({
            fileName,
            prevOverride: overrides[fileName],
            nextOverride: createOverrideEntry(targetVerdict, DECISION_SOURCES.MANUAL, { updatedAt: now }),
        }));
        applyChanges(changes);
        showNotice(`已将 ${pairInfo.stem}（RAW+JPG）统一为${statusLabel(targetVerdict)} · ⌘Z 撤销`);
    }, [overrides, applyChanges, showNotice]);

    const selectRelative = (direction) => {
        if (activeIndex < 0) return;
        setSessionComplete(false);
        lastAnchorRef.current = null;
        if (selectedMulti.size) setSelectedMulti(new Set());
        const nextIndex = Math.max(0, Math.min(orderedPhotos.length - 1, activeIndex + direction));
        if (nextIndex !== activeIndex && !gridMode) {
            setStageEnterMotion({
                id: `step-${Date.now()}-${Math.random()}`,
                kind: direction > 0 ? 'step-next' : 'step-prev',
            });
        }
        onSelectPhoto(orderedPhotos[nextIndex]);
    };

    useEffect(() => {
        if (!activePhoto) setIsLightboxOpen(false);
        else if (activePhoto !== selectedPhoto) onSelectPhoto(activePhoto);
    }, [activePhoto, selectedPhoto, onSelectPhoto, activeIndex]);

    const startVerticalSplit = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startX = event.clientX;
        const startW = panelWidth;
        setDraggingSplitter('v');
        const onMove = (e) => {
            const nextW = Math.max(244, Math.min(420, Math.round(startW - (e.clientX - startX))));
            setPanelWidth(nextW);
            try { localStorage.setItem('visioncull-panel-w', String(nextW)); } catch {}
        };
        const onUp = () => {
            setDraggingSplitter(null);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    };

    const startHorizontalSplit = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startY = event.clientY;
        const startH = filmstripHeight;
        setDraggingSplitter('h');
        const onMove = (e) => {
            const nextH = Math.max(68, Math.min(148, Math.round(startH - (e.clientY - startY))));
            setFilmstripHeight(nextH);
            try { localStorage.setItem('visioncull-film-h', String(nextH)); } catch {}
        };
        const onUp = () => {
            setDraggingSplitter(null);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    };

    // Explicit 3-view workspace model: 'grid' | 'loupe' | 'compare'
    // Single view (loupe) NEVER auto-switches into dual-image arena.
    const workspaceView = (comparison || burstReviewSession)
        ? 'compare'
        : (gridMode ? 'grid' : 'loupe');

    const switchToGrid = () => {
        setOpenPopover(null);
        if (burstReviewSession) {
            exitBurstReview(false);
        } else if (comparison) {
            setComparison(null);
            setCompareInitialViewState(null);
        }
        if (!gridMode) returnToGridWithFlip();
    };

    const switchToLoupe = () => {
        setOpenPopover(null);
        if (burstReviewSession) {
            exitBurstReview(false);
        } else if (comparison) {
            setComparison(null);
            setCompareInitialViewState(null);
        }
        if (gridMode) openSingleFromGrid(activePhoto);
    };

    const switchToCompare = () => {
        setOpenPopover(null);
        if (workspaceView === 'compare') return;
        openComparison();
    };

    const isShortcutsDrawerOpen = activeDrawer === 'shortcuts' || shortcutsOpen;
    const closeAllDrawers = () => {
        setActiveDrawer(null);
        onSetShortcutsOpen?.(false);
    };
    const openShortcutsDrawer = () => {
        setOpenPopover(null);
        setActiveDrawer('shortcuts');
        onSetShortcutsOpen?.(true);
    };

    const deliverablesEval = useMemo(() => evaluateDeliverables(deliverables, {
        photos,
        resultsByFile,
        overrides,
        photoMeta,
        checkScope: 'all',
        pairByFile: combineRawJpg ? pairIndex.pairByFile : null,
    }), [deliverables, photos, resultsByFile, overrides, photoMeta, combineRawJpg, pairIndex]);

    const modalOpen = Boolean(keepBestModalOpen || exportModalState || crossFrameModal || deliverablesOpen);

    const onKeyDown = useEffectEvent((event) => {
        const { target, key, ctrlKey, metaKey, altKey } = event;
        if (modalOpen) return;
        if (target?.closest?.('select') && key === 'Escape') target.blur();
        if (
            event.defaultPrevented ||
            event.isComposing ||
            target?.isContentEditable ||
            target?.closest?.('input, textarea, select') ||
            altKey
        ) return;

        // Interrupt any reverse-FLIP or grid fade-out immediately on any key press.
        if (reverseFlip || gridExiting) {
            try { reverseFlipAnimRef.current?.cancel(); } catch {}
            try { gridExitAnimRef.current?.cancel(); } catch {}
            setReverseFlip(null);
            setReverseFlipRect(null);
            setGridExiting(false);
        }

        // Exact Esc hierarchy: Zoom -> Popover/Drawer -> Lightbox -> CompareReturn -> SessionComplete -> Arena -> MultiSelect -> Grid Reverse-FLIP
        if (key === 'Escape') {
            if (zoom) {
                event.preventDefault();
                setZoom(null);
                return;
            }
            if (openPopover) {
                event.preventDefault();
                setOpenPopover(null);
                popoverContainerRef.current?.querySelector('[aria-expanded=true]')?.focus();
                return;
            }
            if (isShortcutsDrawerOpen) {
                event.preventDefault();
                closeAllDrawers();
                return;
            }
            if (isLightboxOpen) {
                event.preventDefault();
                setIsLightboxOpen(false);
                return;
            }
            if (compareReturnContext) {
                event.preventDefault();
                returnToCompareFromInspect();
                return;
            }
            if (sessionComplete) {
                event.preventDefault();
                setSessionComplete(false);
                return;
            }
            if (selectedMulti.size > 0) {
                event.preventDefault();
                setSelectedMulti(new Set());
                return;
            }
            if (!gridMode && enteredFromGridRef.current) {
                event.preventDefault();
                returnToGridWithFlip();
                return;
            }
            if (gridMode) {
                event.preventDefault();
                openSingleFromGrid(activePhoto);
                return;
            }
            return;
        }

        if (openPopover || isShortcutsDrawerOpen) {
            if (matchesBinding(event, activeKeybindings.shortcuts) && isShortcutsDrawerOpen) {
                event.preventDefault();
                closeAllDrawers();
            }
            return;
        }

        if (matchesBinding(event, activeKeybindings.shortcuts)) {
            event.preventDefault();
            if (!event.repeat) openShortcutsDrawer();
            return;
        }

        if (matchesBinding(event, activeKeybindings.undo)) {
            if (undoStack.current.length) {
                event.preventDefault();
                if (!event.repeat) {
                    setSessionComplete(false);
                    undoEdit();
                }
            }
            return;
        }

        if (comparison) return;
        // Grid density zoom shortcuts (Cmd/Ctrl + / -) in grid mode
        if (gridMode && (metaKey || ctrlKey) && (key === '=' || key === '+' || key === '-')) {
            event.preventDefault();
            const order = ['compact', 'standard', 'large'];
            const idx = order.indexOf(gridDensity);
            const nextIdx = key === '-' ? Math.max(0, idx - 1) : Math.min(order.length - 1, idx + 1);
            setGridDensity(order[nextIdx]);
            return;
        }
        if (matchesBinding(event, activeKeybindings.grid) && !isLightboxOpen && !compareReturnContext) {
            event.preventDefault();
            if (!event.repeat) {
                if (gridMode) openSingleFromGrid(activePhoto);
                else returnToGridWithFlip();
            }
            return;
        }
        if (matchesBinding(event, activeKeybindings.faceBoxes)) {
            event.preventDefault();
            if (!event.repeat) setShowFaceBoxes((v) => !v);
            return;
        }
        if (matchesBinding(event, activeKeybindings.deepMatte)) {
            event.preventDefault();
            if (!event.repeat) setDeepMatte((v) => !v);
            return;
        }
        if (!activePhoto) return;
        if (matchesBinding(event, activeKeybindings.compare)) {
            event.preventDefault();
            if (!event.repeat) {
                setSessionComplete(false);
                if (compareReturnContext) returnToCompareFromInspect();
                else openComparison();
            }
            return;
        }
        const verdict = ['keep', 'review', 'reject'].find((value) => matchesBinding(event, activeKeybindings[value]));
        if (verdict) {
            event.preventDefault();
            if (!event.repeat) {
                if (selectedMulti.size > 1 && !compareReturnContext) applyVerdictToSelection(verdict);
                else setVerdict(activePhoto, verdict);
            }
        } else if (!ctrlKey && !metaKey && !event.altKey && /^[0-5]$/.test(key)) {
            event.preventDefault();
            if (!event.repeat) ratePhoto(Number(key));
        } else if (matchesBinding(event, activeKeybindings.flag)) {
            event.preventDefault();
            if (!event.repeat) togglePhotoMeta(activePhoto, 'flagged');
        } else if (matchesBinding(event, activeKeybindings.faceCycle) && orderedFaceEntries.length > 0) {
            setSessionComplete(false);
            if (!isLightboxOpen && gridMode) openSingleFromGrid(activePhoto);
            event.preventDefault();
            if (!event.repeat) {
                const curIdx = zoom?.faceKey
                    ? orderedFaceEntries.findIndex((e) => e.key === zoom.faceKey)
                    : -1;
                const nextEntry = orderedFaceEntries[(curIdx + 1) % orderedFaceEntries.length];
                focusFaceEntry(nextEntry);
            }
        } else if (matchesBinding(event, activeKeybindings.zoom)) {
            setSessionComplete(false);
            if (!isLightboxOpen && gridMode) openSingleFromGrid(activePhoto);
            event.preventDefault();
            if (!event.repeat) setZoom(zoom ? null : { photo: activePhoto });
        } else if (!ctrlKey && !metaKey && !event.altKey && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(key) && !compareReturnContext) {
            event.preventDefault();
            if (sessionComplete) {
                setSessionComplete(false);
                return;
            }
            const stride = gridMode && !isLightboxOpen && ['ArrowUp', 'ArrowDown'].includes(key) ? gridColumns.current : 1;
            selectRelative(key === 'ArrowRight' || key === 'ArrowDown' ? stride : -stride);
        } else if ((matchesBinding(event, activeKeybindings.lightbox) || (!ctrlKey && !metaKey && !event.altKey && key === 'Enter')) && (!target?.closest?.('button, a[href], [role="button"]') || target.closest('.filmstrip-item'))) {
            event.preventDefault();
            if (!event.repeat) {
                if (key === 'Enter' && gridMode && !isLightboxOpen) openSingleFromGrid(activePhoto);
                else setIsLightboxOpen((open) => !open);
            }
        }
    });

    useEffect(() => {
        const listener = (event) => onKeyDown(event);
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
    }, []);

    // ---------- 5.3 Scoped Export Calculations ----------
    const openExportPopover = (forceScope = null) => {
        if (burstReviewSession) {
            showNotice('连拍复核草稿尚未提交，请先退出复核返回选片再导出');
            return;
        }
        const computedScope = forceScope
            || (selectedMulti.size > 0 ? 'selected' : hasActiveScopeFilter ? 'filtered' : 'all');
        setExportScope(computedScope);
        setShowExcludedSelected(false);
        setOpenPopover('export');
    };

    const filterScopeSummary = useMemo(() => {
        const parts = [];
        if (verdictFilter !== 'all') parts.push(statusLabel(verdictFilter));
        if (queues && queueFilter !== 'all') parts.push(queueLabels[verdictFilter]?.[queueFilter]);
        if (minRating > 0) parts.push(minRating === 5 ? '五星' : `≥${minRating}星`);
        if (flaggedOnly) parts.push('旗标');
        if (pickRoleFilter === 'primary') parts.push('仅主选');
        else if (pickRoleFilter === 'backup') parts.push('仅备选');
        else if (pickRoleFilter === 'picked') parts.push('主选+备选');
        if (cameraFilter !== 'all') parts.push(cameraFilter);
        if (personFilter === 'protagonists') parts.push('仅主角');
        else if (personFilter !== 'all') parts.push(personIndex.byId.get(personFilter)?.name || '指定人物');
        if (sceneFilter !== 'all') parts.push(sceneIndex.byId.get(sceneFilter)?.title || '指定场景');
        if (facesOnly) parts.push('含人脸');
        if (burstOnly) parts.push('连拍');
        if (query.trim()) parts.push(`「${query.trim()}」`);
        if (config.fileTypes.length < 3) parts.push(config.fileTypes.join('/').toUpperCase());
        return parts.length ? parts.join(' · ') : '当前筛选';
    }, [
        verdictFilter, queues, queueFilter, minRating, flaggedOnly, pickRoleFilter,
        cameraFilter, personFilter, personIndex.byId, sceneFilter, sceneIndex.byId,
        facesOnly, burstOnly, query, config.fileTypes,
    ]);

    const exportScopeData = useMemo(() => {
        const selectedArr = [...selectedMulti].filter((f) => photos.includes(f));
        const scopes = {
            all: combineRawJpg ? projectCards : photos,
            filtered: orderedPhotos,
            selected: selectedArr,
        };
        const matchBaseForMode = (list) => {
            if (exportMode === 'copy') {
                return list.filter((f) => resolveVerdict(f, resultsByFile, overrides) === VERDICTS.KEEP);
            }
            return list.filter((f) => {
                const v = resolveVerdict(f, resultsByFile, overrides);
                if (v === VERDICTS.FAILED || v === VERDICTS.UNKNOWN) return false;
                return xmpPolicy === 'all' ? ['keep', 'review', 'reject'].includes(v) : v === xmpPolicy;
            });
        };
        const matchForMode = (list) => matchBaseForMode(list).filter((f) => matchesPickFilter(photoMeta[f], exportPickFilter));

        const baseForActiveScope = matchBaseForMode(
            exportScope === 'selected' ? scopes.selected : exportScope === 'filtered' ? scopes.filtered : scopes.all
        );
        const pickCounts = {
            all: baseForActiveScope.length,
            primary: baseForActiveScope.filter((f) => normalizePickRole(photoMeta[f]) === PICK_ROLES.PRIMARY).length,
            backup: baseForActiveScope.filter((f) => normalizePickRole(photoMeta[f]) === PICK_ROLES.BACKUP).length,
            picked: baseForActiveScope.filter((f) => Boolean(normalizePickRole(photoMeta[f]))).length,
        };

        const allMatched = matchForMode(scopes.all);
        const filteredMatched = matchForMode(scopes.filtered);
        const selectedMatched = matchForMode(scopes.selected);
        const selectedExcluded = scopes.selected.filter((f) => !selectedMatched.includes(f));
        const foldedFilteredMatched = stackMode
            ? filteredMatched.filter((f) => !stripPositions.has(f)).length
            : 0;

        const activeMatched = exportScope === 'selected'
            ? selectedMatched
            : exportScope === 'filtered'
                ? filteredMatched
                : allMatched;

        const baseScopeLabel = exportScope === 'selected'
            ? '仅选中'
            : exportScope === 'filtered'
                ? (hasActiveScopeFilter ? `当前筛选 · ${filterScopeSummary}` : '当前筛选')
                : '全项目';
        const pickSuffix = exportPickFilter === 'primary'
            ? ' · 仅主选'
            : exportPickFilter === 'backup'
                ? ' · 仅备选'
                : exportPickFilter === 'picked'
                    ? ' · 主选+备选'
                    : '';
        const scopeLabel = `${baseScopeLabel}${pickSuffix}`;

        return {
            selectedRawCount: selectedArr.length,
            selectedExcluded,
            foldedFilteredMatched,
            pickCounts,
            counts: {
                all: allMatched.length,
                filtered: filteredMatched.length,
                selected: selectedMatched.length,
            },
            activeMatched,
            scopeLabel,
        };
    }, [
        selectedMulti, photos, projectCards, combineRawJpg, orderedPhotos, exportMode, exportScope, exportPickFilter, xmpPolicy,
        resultsByFile, overrides, photoMeta, stackMode, gridMode, stripPositions, hasActiveScopeFilter, filterScopeSummary,
    ]);

    const handlePickCustomExportDir = async () => {
        const res = await Bridge.selectExportDirectory();
        if (res?.success && res.path) {
            setCustomExportDir(res.path);
            if (config.defaultExportStrategy === 'default' && !config.defaultExportDir) {
                onChangeStoragePreference?.({ defaultExportDir: res.path });
                showNotice('已将该目录记为默认导出位置');
            }
            return res.path;
        }
        return null;
    };

    const handleOpenExportReview = async () => {
        if (!currentProject || !exportScopeData.activeMatched.length) return;
        if (exportMode === 'copy') {
            const isDefaultMode = config.defaultExportStrategy === 'default';
            if (isDefaultMode) {
                const effectiveDir = customExportDir || config.defaultExportDir;
                if (!effectiveDir) {
                    const picked = await Bridge.selectExportDirectory();
                    if (!picked?.success || !picked.path) return;
                    onChangeStoragePreference?.({ defaultExportDir: picked.path });
                    setCustomExportDir(picked.path);
                    showNotice('已将该目录记为默认导出位置');
                }
            } else {
                // Manual mode: prompt user to pick destination folder for each export
                const picked = await Bridge.selectExportDirectory();
                if (!picked?.success || !picked.path) return;
                setCustomExportDir(picked.path);
            }
        }
        setOpenPopover(null);
        setExportModalState({ mode: exportMode, initialResult: null });
    };

    // Data prepared for ExportReviewModal
    const exportModalData = useMemo(() => {
        if (!exportModalState || !currentProject) return null;
        const matchedFiles = exportScopeData.activeMatched;
        const copyItems = matchedFiles.map((fileName) => ({
            fileName,
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            manualLocked: isOverrideLocked(overrides[fileName]),
        }));
        const xmpResults = buildXmpResults(matchedFiles, resultsByFile, overrides, photoMeta)
            .map(({ fileName, verdict, score, rating, tags, reason }) => ({ fileName, verdict, score, rating, tags, reason }));
        const manifestRows = matchedFiles.map((fileName) => {
            const r = resultsByFile.get(fileName);
            return {
                fileName,
                verdict: resolveVerdict(fileName, resultsByFile, overrides),
                rating: photoMeta[fileName]?.rating || 0,
                score: Number.isFinite(r?.score) ? Math.round(r.score) : '',
                capturedAt: r?.capturedAtMs ? new Date(r.capturedAtMs).toISOString() : '',
                reason: r?.reason || '',
            };
        });
        const verdictsByFile = {};
        const manualLockedByFile = {};
        for (const f of photos) {
            verdictsByFile[f] = resolveVerdict(f, resultsByFile, overrides);
            if (isOverrideLocked(overrides[f])) manualLockedByFile[f] = true;
        }

        // Batch-scoped risks ONLY (never blocked by unrelated groups!)
        const batchRisks = [];
        const faceRiskFiles = matchedFiles.filter((f) => {
            const fs = getFaceInspectionSummary(resultsByFile.get(f));
            return fs.uninspectedCount > 0 || fs.unknownCoverage;
        });
        if (faceRiskFiles.length > 0) {
            batchRisks.push({
                type: 'face',
                count: faceRiskFiles.length,
                label: `本批有 ${faceRiskFiles.length} 张合影存在待查人脸或检查范围未知`,
                sampleFileName: faceRiskFiles[0],
            });
        }
        const pendingBurstFiles = matchedFiles.filter((f) => burstEval.byFile.get(f)?.needsReview);
        if (pendingBurstFiles.length > 0) {
            batchRisks.push({
                type: 'burst',
                count: pendingBurstFiles.length,
                label: `本批有 ${pendingBurstFiles.length} 张照片来自尚未定案的待看连拍组`,
                sampleFileName: pendingBurstFiles[0],
            });
        }
        const exposureFiles = matchedFiles.filter((f) => keepBucket(resultsByFile.get(f)) !== 'unflagged');
        if (exposureFiles.length > 0) {
            batchRisks.push({
                type: 'exposure',
                count: exposureFiles.length,
                label: `本批有 ${exposureFiles.length} 张带有曝光提示`,
                sampleFileName: exposureFiles[0],
            });
        }

        // v1.6 #2 Deliverables completeness check: full export checks all items, scoped/teaser export checks promised items only.
        if (deliverables.length > 0) {
            const delivScope = exportScope === 'all' ? 'all' : 'teaser';
            const delivCheck = evaluateDeliverables(deliverables, {
                photos,
                resultsByFile,
                overrides,
                photoMeta,
                batchFiles: matchedFiles,
                checkScope: delivScope,
                pairByFile: combineRawJpg ? pairIndex.pairByFile : null,
            });
            for (const gap of delivCheck.gaps) {
                batchRisks.push({
                    type: `deliverable-${gap.item.id}`,
                    count: 1,
                    label: `${delivScope === 'teaser' ? '预告必交' : '必交缺项'}「${gap.item.title}」· ${gap.statusLabel}（${gap.detail}）`,
                    sampleFileName: gap.jumpFile || undefined,
                    actionLabel: gap.jumpFile ? '查看候选' : undefined,
                    openDeliverables: true,
                });
            }
        }

        return { copyItems, xmpResults, manifestRows, verdictsByFile, manualLockedByFile, batchRisks };
    }, [exportModalState, currentProject, exportScope, exportScopeData.activeMatched, resultsByFile, overrides, photoMeta, photos, burstEval.byFile, deliverables]);

    const effectiveExportDir = config.defaultExportStrategy === 'default'
        ? (customExportDir || config.defaultExportDir || '')
        : customExportDir;

    const defaultExportDisplayName = useMemo(() => {
        if (config.defaultExportStrategy === 'default') {
            const dir = customExportDir || config.defaultExportDir;
            if (dir) return dir.split(/[\\/]/).filter(Boolean).pop() || dir;
            return '首次导出时选择并设为默认';
        }
        return '每次导出手动选择';
    }, [customExportDir, config.defaultExportStrategy, config.defaultExportDir]);

    if (!currentProject) {
        return (
            <div className="relative flex h-full flex-col bg-page">
                <div className={`app-drag flex h-[44px] shrink-0 items-center border-b border-app-border bg-card pr-3 ${sidebarCollapsed && isMacElectron ? 'pl-[76px]' : 'pl-3'}`}>
                    {sidebarCollapsed && onToggleSidebar && (
                        <button
                            type="button"
                            aria-label="展开侧边栏"
                            title="展开侧边栏 (⌘\)"
                            onClick={onToggleSidebar}
                            className="app-no-drag icon-button mr-2"
                        >
                            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                    )}
                    <span className="text-xs font-medium text-app-text-secondary">选片工作台</span>
                </div>
                <div className="flex flex-1 items-center justify-center p-8">
                    <div className="relative flex max-w-md flex-col items-center rounded-[6px] border border-app-border bg-card px-10 py-11 text-center">
                        <span className="absolute left-3 top-3 h-3 w-3 border-l border-t border-accent/55" />
                        <span className="absolute right-3 top-3 h-3 w-3 border-r border-t border-accent/55" />
                        <span className="absolute bottom-3 left-3 h-3 w-3 border-b border-l border-accent/55" />
                        <span className="absolute bottom-3 right-3 h-3 w-3 border-b border-r border-accent/55" />
                        <div className="flex h-11 w-11 items-center justify-center rounded-[6px] border border-app-border bg-input text-accent">
                            <FolderOpen className="h-5 w-5" strokeWidth={1.5} />
                        </div>
                        <div className="mt-4 text-[15px] font-semibold text-app-text">拖入照片文件夹即可开始选片</div>
                        <div className="mt-1.5 text-xs text-app-text-secondary">
                            支持直接从访达拖拽文件夹到窗口任意位置，或点击下方选择目录
                        </div>
                        {onImportFolder && (
                            <button type="button" className="btn-primary mt-6" onClick={onImportFolder}>
                                <FolderOpen className="h-3.5 w-3.5" />
                                选择照片文件夹
                            </button>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    const thumbs = names.length > 0 && (
        <VirtualFilmstrip
            names={names}
            getItem={getItem}
            grid={gridMode || gridExiting}
            gridDensity={gridDensity}
            gridColumns={gridColumns}
            activeIndex={stripPositions.get(activePhoto) ?? stripPositions.get(representatives.get(activeGroup) || activePhoto) ?? -1}
            selectedFiles={selectedMulti}
            onSelectFile={handleSelectFromFilmstrip}
            onToggleSelect={handleToggleMultiSelect}
            onOpen={(name) => openSingleFromGrid(name)}
            itemWidth={Math.round(filmstripHeight * 1.38)}
            height={filmstripHeight - 1}
        />
    );
    const chooseVerdict = (verdict) => (selectedMulti.size > 1 && !compareReturnContext ? applyVerdictToSelection(verdict) : setVerdict(activePhoto, verdict));
    const filterTabs = [
        { key: 'all', label: '全部', count: stats.total, dot: null },
        { key: VERDICTS.KEEP, label: '保留', count: stats.keep, dot: 'bg-success' },
        { key: VERDICTS.REVIEW, label: '待定', count: stats.review, dot: 'bg-warning' },
        { key: VERDICTS.REJECT, label: '淘汰', count: stats.reject, dot: 'bg-danger' },
        ...(failedOnlyCount > 0 || verdictFilter === 'failed' ? [{ key: VERDICTS.FAILED, label: '失败', count: failedOnlyCount, dot: 'bg-app-text-tertiary' }] : []),
        ...(unknownCount > 0 || verdictFilter === 'unknown' ? [{ key: VERDICTS.UNKNOWN, label: '待检', count: unknownCount, dot: 'bg-app-text-tertiary' }] : []),
    ];

    const engineChecks = (selectedResult?.engineResults || []).filter((item) => ['focus', 'blink', 'exposure'].includes(item.id));
    const sortLabels = {
        time: '拍摄顺序',
        name: '文件名',
        score_desc: '评分由高到低',
        sharpness_desc: '锐度由高到低',
        rating_desc: '星级由高到低',
    };

    const pendingReviewCount = burstEval.counts.reviewQueue;

    // Right-panel verdict risk summary line (5.2)
    const faceRiskSummaryText = useMemo(() => {
        if (!activeFaceSummary.hasRisk) return '';
        if (activeFaceSummary.unknownCoverage) {
            return `${activeFaceSummary.faces.length} 张脸检查范围未知`;
        }
        const parts = [];
        if (activeFaceSummary.uninspectedCount > 0) parts.push(`${activeFaceSummary.uninspectedCount} 张脸待查`);
        if (activeFaceSummary.uncertainEyeCount > 0) parts.push(`${activeFaceSummary.uncertainEyeCount} 张眼态存疑`);
        return parts.join('，');
    }, [activeFaceSummary]);

    const analyzerReady = runtimeStatus?.analyzer?.available === true;
    const hasEngineIssue = Boolean(runtimeStatus && (!analyzerReady || !exiftoolReady));
    const engineIssueLabel = !analyzerReady ? '引擎不可用' : 'RAW 降级';

    return (
        <div className="culling-shell">
            {/* Single-row 44px precision topbar (acts as window drag bar; zero duplicate header row) */}
            <div
                ref={popoverContainerRef}
                className={`culling-topbar app-drag relative z-30 ${sidebarCollapsed && isMacElectron ? 'culling-topbar-mac-inset' : ''}`}
            >
                {/* Left zone: sidebar toggle (when collapsed), project title switcher, 3-view segmented control, stack toggle */}
                <div className="app-no-drag flex shrink-0 items-center gap-1.5">
                    {sidebarCollapsed && onToggleSidebar && (
                        <button
                            type="button"
                            aria-label="展开侧边栏"
                            title="展开侧边栏 (⌘\)"
                            onClick={onToggleSidebar}
                            className="icon-button"
                        >
                            <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                    )}

                    {/* Project switcher (single canonical occurrence of project name) */}
                    <div className="project-switch relative flex w-[132px] shrink-0 items-center gap-1.5 rounded-[5px] border border-app-border bg-input px-2 py-1 transition-colors hover:border-app-border-strong">
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-app-text-secondary" strokeWidth={1.6} />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-app-text">{currentProject.name}</span>
                        <ChevronsUpDown className="h-3 w-3 shrink-0 text-app-text-tertiary" />
                        <select
                            aria-label="切换项目"
                            className="absolute inset-0 cursor-pointer opacity-0"
                            value={currentProjectId}
                            onChange={(event) => onSelectProject(event.target.value)}
                        >
                            {projects.map((project) => (
                                <option key={project.id} value={project.id}>{project.name}</option>
                            ))}
                        </select>
                    </div>

                    <div className="hidden h-4 w-px bg-app-border sm:block" />

                    {/* 3-View Segmented Control: always highlights CURRENT view */}
                    <div
                        role="group"
                        aria-label="视图切换"
                        className="view-segment flex shrink-0 items-center rounded-[5px] border border-app-border bg-input p-0.5"
                    >
                        <button
                            type="button"
                            aria-pressed={workspaceView === 'grid'}
                            title="网格视图 (G)"
                            onClick={switchToGrid}
                            className={`view-segment-btn ${workspaceView === 'grid' ? 'view-segment-btn-active' : ''}`}
                        >
                            <Grid2X2 className="h-3 w-3 shrink-0" />
                            <span>网格</span>
                        </button>
                        <button
                            type="button"
                            aria-pressed={workspaceView === 'loupe'}
                            title="单张视图 (G)"
                            onClick={switchToLoupe}
                            className={`view-segment-btn ${workspaceView === 'loupe' ? 'view-segment-btn-active' : ''}`}
                        >
                            <ImageIcon className="h-3 w-3 shrink-0" />
                            <span>单张</span>
                        </button>
                        <button
                            type="button"
                            disabled={!activePhoto || orderedPhotos.length < 2}
                            aria-pressed={workspaceView === 'compare'}
                            title={orderedPhotos.length < 2 ? '至少需要 2 张照片才能对比' : '双图对比 (C)'}
                            onClick={workspaceView === 'compare' ? switchToLoupe : switchToCompare}
                            className={`view-segment-btn ${workspaceView === 'compare' ? 'view-segment-btn-active' : ''}`}
                        >
                            <Columns2 className="h-3 w-3 shrink-0" />
                            <span>对比</span>
                        </button>
                    </div>

                    {/* Burst stack toggle */}
                    {summary.groupCount > 0 && (
                        <button
                            type="button"
                            disabled={workspaceView === 'compare'}
                            aria-pressed={stackMode && workspaceView !== 'compare'}
                            onClick={() => setStackMode(!stackMode)}
                            className={`toolbar-chip toolbar-chip-bordered px-2 ${stackMode && workspaceView !== 'compare' ? 'toolbar-chip-active' : ''}`}
                            title={stackMode ? '展开连拍堆叠' : '折叠连拍堆叠'}
                        >
                            <Layers className="h-3 w-3" />
                            <span className="font-mono text-[10.5px] tabular-nums">{summary.groupCount}</span>
                        </button>
                    )}
                </div>

                <div className="hidden h-4 w-px bg-app-border lg:block" />

                {/* Center zone: 4-state verdict filter + Filter popover */}
                <div className="app-no-drag flex shrink-0 items-center gap-1.5">
                    <div
                        role="group"
                        aria-label="按判定筛选"
                        className="verdict-tabs flex shrink-0 items-center rounded-[5px] border border-app-border bg-input p-0.5"
                    >
                        {filterTabs.map((tab) => {
                            const active = verdictFilter === tab.key;
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => { setVerdictFilter(tab.key); setQueueFilter('all'); }}
                                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2 font-medium transition-colors ${
                                        active
                                            ? 'bg-card-soft text-app-text'
                                            : 'text-app-text-secondary hover:text-app-text'
                                    }`}
                                >
                                    {tab.dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tab.dot}`} />}
                                    <span className="verdict-tab-label">{tab.label}</span>
                                    <RollingCounter
                                        value={tab.count}
                                        className="font-mono text-[10px] text-app-text-tertiary"
                                    />
                                </button>
                            );
                        })}
                    </div>

                    {/* Filter Popover (opens left-aligned under Filter so it never covers the right inspector) */}
                    <div className="relative">
                        <button
                            type="button"
                            aria-expanded={openPopover === 'filter'}
                            onClick={() => setOpenPopover((prev) => (prev === 'filter' ? null : 'filter'))}
                            className={`toolbar-chip toolbar-chip-bordered relative ${openPopover === 'filter' || hasSecondaryFilter ? 'toolbar-chip-active' : ''}`}
                        >
                            <SlidersHorizontal className="h-3 w-3" />
                            <span>筛选</span>
                            {secondaryFilterCount > 0 && (
                                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-app-text px-1 font-mono text-[9.5px] font-semibold tabular-nums text-page">
                                    {secondaryFilterCount}
                                </span>
                            )}
                        </button>

                        {openPopover === 'filter' && (
                            <div className="popover-panel absolute right-0 top-9 z-40 w-[290px] space-y-3">
                                <div className="flex items-center justify-between border-b border-app-border pb-2">
                                    <span className="panel-label">筛选与排序</span>
                                    <button
                                        type="button"
                                        className="text-[11px] text-app-text-secondary hover:text-app-text hover:underline"
                                        onClick={resetFilters}
                                    >
                                        重置筛选
                                    </button>
                                </div>

                                <div>
                                    <label className="relative mb-3 block">
                                        <Search size={13} className="absolute left-2.5 top-2.5 text-app-text-tertiary" />
                                        <input
                                            type="search"
                                            autoFocus
                                            aria-label="搜索照片文件名"
                                            className="input-field pl-8"
                                            placeholder="搜索照片文件名"
                                            value={query}
                                            onChange={(event) => setQuery(event.target.value)}
                                            onKeyDown={(event) => { if (event.key === 'Enter') setOpenPopover(null); }}
                                        />
                                    </label>
                                    <div className="field-label">文件格式</div>
                                    <div className="flex gap-1.5">
                                        {fileTypeOptions.map((option) => {
                                            const active = config.fileTypes.includes(option.key);
                                            return (
                                                <button
                                                    key={option.key}
                                                    type="button"
                                                    aria-pressed={active}
                                                    disabled={active && config.fileTypes.length === 1}
                                                    onClick={() => toggleFileType(option.key)}
                                                    className={`toolbar-chip toolbar-chip-bordered flex-1 justify-center ${active ? 'toolbar-chip-active' : ''}`}
                                                >
                                                    {option.label}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <div className="field-label">最低星级</div>
                                        <select
                                            aria-label="最低星级过滤"
                                            className="input-field h-7 text-[11px]"
                                            value={minRating}
                                            onChange={(event) => setMinRating(Number(event.target.value))}
                                        >
                                            <option value={0}>全部星级</option>
                                            {ratings.map((rating) => (
                                                <option key={rating} value={rating}>{rating < 5 ? '≥' : ''}{rating} 星</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <div className="field-label">排序方式</div>
                                        <select
                                            className="input-field h-7 text-[11px]"
                                            aria-label="照片排序"
                                            value={sortMode}
                                            onChange={(event) => setSortMode(event.target.value)}
                                        >
                                            <option value="time">拍摄顺序</option>
                                            <option value="name">文件名</option>
                                            <option value="score_desc">综合评分高→低</option>
                                            <option value="sharpness_desc">锐度由高到低</option>
                                            <option value="rating_desc">星级由高到低</option>
                                        </select>
                                    </div>
                                </div>

                                <div className="space-y-2 border-t border-app-border pt-2.5">
                                    <div>
                                        <div className="field-label">选片层级</div>
                                        <div className="grid grid-cols-4 gap-1" role="group" aria-label="按主选备选筛选">
                                            {[
                                                { key: 'all', label: '全部' },
                                                { key: 'primary', label: '主选' },
                                                { key: 'backup', label: '备选' },
                                                { key: 'picked', label: '主+备' },
                                            ].map((opt) => (
                                                <button
                                                    key={opt.key}
                                                    type="button"
                                                    aria-pressed={pickRoleFilter === opt.key}
                                                    onClick={() => setPickRoleFilter(opt.key)}
                                                    className={`h-6 rounded-[4px] border font-mono text-[10px] transition-colors ${
                                                        pickRoleFilter === opt.key
                                                            ? 'border-app-text bg-card-soft font-medium text-app-text'
                                                            : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong'
                                                    }`}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <label className="flex cursor-pointer items-center justify-between text-xs text-app-text-secondary">
                                        <span>仅看旗标照片</span>
                                        <button
                                            type="button"
                                            aria-label="仅看旗标照片"
                                            aria-pressed={flaggedOnly}
                                            onClick={() => setFlaggedOnly(!flaggedOnly)}
                                            className={`switch ${flaggedOnly ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                    <label className="flex cursor-pointer items-center justify-between text-xs text-app-text-secondary">
                                        <span>仅看含人脸照片</span>
                                        <button
                                            type="button"
                                            aria-label="仅看含人脸照片"
                                            aria-pressed={facesOnly}
                                            onClick={() => setFacesOnly(!facesOnly)}
                                            className={`switch ${facesOnly ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                    <label className="flex cursor-pointer items-center justify-between text-xs text-app-text-secondary">
                                        <span>仅看连拍组 ({summary.groupCount} 组)</span>
                                        <button
                                            type="button"
                                            aria-pressed={burstOnly}
                                            onClick={() => setBurstOnly(!burstOnly)}
                                            className={`switch ${burstOnly ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                </div>

                                {(cameraRoster.knownCameraCount > 0 || personIndex.clusters.length > 0 || sceneIndex.segments.length > 1) && (
                                    <div className="space-y-2 border-t border-app-border pt-2.5">
                                        {cameraRoster.knownCameraCount > 0 && (
                                            <div>
                                                <div className="field-label">相机机身</div>
                                                <select
                                                    aria-label="按相机机身筛选"
                                                    className="input-field h-7 text-[11px]"
                                                    value={cameraFilter}
                                                    onChange={(e) => setCameraFilter(e.target.value)}
                                                >
                                                    <option value="all">全部机身 ({cameraRoster.knownCameraCount} 台)</option>
                                                    {cameraRoster.cameras.map((cam) => (
                                                        <option key={cam.cameraKey} value={cam.cameraKey}>
                                                            {cam.label} ({cam.count})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                        {personIndex.clusters.length > 0 && (
                                            <div>
                                                <div className="field-label">人物与主角</div>
                                                <select
                                                    aria-label="按人物筛选"
                                                    className="input-field h-7 text-[11px]"
                                                    value={personFilter}
                                                    onChange={(e) => setPersonFilter(e.target.value)}
                                                >
                                                    <option value="all">全部人物</option>
                                                    {personIndex.protagonistIds.length > 0 && (
                                                        <option value="protagonists">
                                                            仅看主角 ({personIndex.protagonistPhotoSet.size} 张)
                                                        </option>
                                                    )}
                                                    {personIndex.clusters.slice(0, 20).map((c) => (
                                                        <option key={c.id} value={c.id}>
                                                            {c.isProtagonist ? '★ ' : ''}{c.name} ({c.photoCount} 张)
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                        {sceneIndex.segments.length > 1 && (
                                            <div>
                                                <div className="field-label">场景分段</div>
                                                <select
                                                    aria-label="按场景筛选"
                                                    className="input-field h-7 text-[11px]"
                                                    value={sceneFilter}
                                                    onChange={(e) => setSceneFilter(e.target.value)}
                                                >
                                                    <option value="all">全部场景 ({sceneIndex.segments.length} 段)</option>
                                                    {sceneIndex.segments.map((seg) => (
                                                        <option key={seg.id} value={seg.id}>
                                                            {seg.timeRangeLabel} · {seg.title} ({seg.photoCount})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Right zone: active scan progress, pending review warning, overflow menu (⋯), single Export primary CTA */}
                <div className="command-end app-no-drag ml-auto flex shrink-0 items-center gap-1.5">
                    {hasEngineIssue && (
                        <span
                            className={`status-pill font-mono text-[10px] ${!analyzerReady ? 'status-pill-danger' : 'status-pill-warning'}`}
                            title={runtimeStatus?.analyzer?.reason || runtimeStatus?.exiftool?.error || '本地引擎状态提示'}
                        >
                            {engineIssueLabel}
                        </span>
                    )}

                    {/* Running progress pill (only visible while scanning / deep-inspecting, or when never scanned yet) */}
                    {(isScanning || isDeepInspecting || (!scanResults.length && photos.length > 0)) && (
                        <button
                            type="button"
                            onClick={isDeepInspecting ? onCancelDeepInspect : (isScanning ? onCancelScan : handleStart)}
                            disabled={!projectLoaded || !photos.length}
                            className={`relative inline-flex h-7 shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-[5px] border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-45 ${
                                isDeepInspecting || isScanning
                                    ? 'border-app-border-strong bg-card-soft text-app-text hover:border-danger/60 hover:bg-danger/10 hover:text-danger'
                                    : 'border-app-border bg-input text-app-text hover:border-app-border-strong hover:bg-card-soft'
                            }`}
                            title={isDeepInspecting ? '点击停止细查剩余人脸' : (isScanning ? '点击中断后台质检' : '启动本地离线 AI 质检')}
                        >
                            {isScanning && (
                                <span
                                    className="progress-scale-bar pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-app-text"
                                    style={{ transform: `scaleX(${Math.max(0.02, progressPercent / 100)})` }}
                                />
                            )}
                            {isDeepInspecting && (
                                <span
                                    className="progress-scale-bar pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-app-text opacity-85"
                                    style={{
                                        transform: `scaleX(${
                                            deepInspectingFiles.length > 1
                                                ? Math.max(0.1, deepInspectCompletedFiles.length / deepInspectingFiles.length)
                                                : 0.65
                                        })`,
                                    }}
                                />
                            )}
                            {isScanning || isDeepInspecting
                                ? <Square size={10} className="relative fill-current" />
                                : <Play className="relative h-2.5 w-2.5 fill-current" />}
                            <span className="relative font-mono tabular-nums">
                                {isDeepInspecting
                                    ? `停止补查${deepInspectingFiles.length > 1 ? ` · ${deepInspectCompletedFiles.length}/${deepInspectingFiles.length}` : ''}`
                                    : isScanning
                                        ? `停止 · ${progressPercent}%`
                                        : '开始质检'}
                            </span>
                        </button>
                    )}

                    {/* Pending high-risk burst review warning entry (ONLY amber attention button in topbar) */}
                    {pendingReviewCount > 0 && (
                        <button
                            type="button"
                            className={`toolbar-chip toolbar-chip-bordered border-warning/45 bg-warning/[0.08] font-medium text-warning hover:border-warning hover:bg-warning/15 ${
                                burstReviewSession ? 'ring-1 ring-warning' : ''
                            }`}
                            title="直接进入全项目待看连拍组复核队列（含当前筛选外照片）"
                            onClick={() => startBurstReview(null)}
                        >
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>待看</span>
                            <span className="font-mono tabular-nums">{pendingReviewCount}</span>
                            <span>组</span>
                        </button>
                    )}

                    {/* Deliverables checklist quick pill (only appears in topbar once user has created items) */}
                    {deliverablesEval.counts.total > 0 && (
                        <button
                            type="button"
                            onClick={() => setDeliverablesOpen(true)}
                            title={`必交环节清单：已就绪 ${deliverablesEval.counts.ready}/${deliverablesEval.counts.total}，缺项 ${deliverablesEval.counts.gaps}`}
                            className={`toolbar-chip toolbar-chip-bordered ${
                                deliverablesEval.counts.gaps > 0
                                    ? 'border-warning/45 bg-warning/[0.08] text-warning hover:border-warning'
                                    : 'text-app-text-secondary hover:text-app-text'
                            }`}
                        >
                            <ClipboardCheck className="h-3 w-3 shrink-0" />
                            <span>必交</span>
                            <span className="font-mono tabular-nums">
                                {deliverablesEval.counts.ready}/{deliverablesEval.counts.total}
                            </span>
                        </button>
                    )}

                    {/* Conditional Multi-camera / Smart Organize quick pill when active filter or clock offset exists */}
                    {(cameraFilter !== 'all' || personFilter !== 'all' || sceneFilter !== 'all' || cameraRoster.activeOffsetCount > 0) && (
                        <button
                            type="button"
                            onClick={() => setOrganizeDrawerTab(
                                personFilter !== 'all' ? 'people' : (sceneFilter !== 'all' ? 'scenes' : 'cameras')
                            )}
                            title="打开多机位时间线、人物聚类与场景配额整理"
                            className="toolbar-chip toolbar-chip-bordered border-accent/45 bg-accent/[0.08] text-accent hover:border-accent"
                        >
                            <Layers className="h-3 w-3 shrink-0" />
                            <span>
                                {cameraFilter !== 'all'
                                    ? cameraFilter.slice(0, 12)
                                    : personFilter === 'protagonists'
                                        ? '仅主角'
                                        : personFilter !== 'all'
                                            ? (personIndex.byId.get(personFilter)?.name || '人物')
                                            : sceneFilter !== 'all'
                                                ? (sceneIndex.byId.get(sceneFilter)?.title || '场景').slice(0, 10)
                                                : `时钟已校准 ${cameraRoster.activeOffsetCount}`}
                            </span>
                        </button>
                    )}

                    {/* Overflow menu (⋯): batch keep-best, rescan, grid density, session view toggles, shortcuts */}
                    <div className="relative">
                        <button
                            type="button"
                            aria-label="更多操作"
                            aria-expanded={openPopover === 'more'}
                            title="更多操作（多机位智能整理 / 必交清单 / 全项目留最佳 / 重新质检 / 视图选项）"
                            onClick={() => setOpenPopover((prev) => (prev === 'more' ? null : 'more'))}
                            className={`icon-button ${openPopover === 'more' ? 'border-app-border-strong bg-card-soft text-app-text' : ''}`}
                        >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                        </button>

                        {openPopover === 'more' && (
                            <div className="popover-panel absolute right-0 top-9 z-40 w-[256px] space-y-2 p-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setOpenPopover(null);
                                        setOrganizeDrawerTab('cameras');
                                    }}
                                    className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text transition-colors hover:bg-card-soft"
                                >
                                    <span className="flex items-center gap-2">
                                        <Layers className="h-3.5 w-3.5 text-accent" />
                                        <span>多机位与智能整理…</span>
                                    </span>
                                    <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">
                                        {cameraRoster.knownCameraCount > 1
                                            ? `${cameraRoster.knownCameraCount} 机位`
                                            : `${sceneIndex.segments.length} 场景`}
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setOpenPopover(null);
                                        setDeliverablesOpen(true);
                                    }}
                                    className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text transition-colors hover:bg-card-soft"
                                >
                                    <span className="flex items-center gap-2">
                                        <ClipboardCheck className="h-3.5 w-3.5 text-app-text-secondary" />
                                        <span>必交环节清单…</span>
                                    </span>
                                    <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">
                                        {deliverablesEval.counts.total > 0
                                            ? `${deliverablesEval.counts.ready}/${deliverablesEval.counts.total}`
                                            : '新建'}
                                    </span>
                                </button>
                                {pairIndex.pairedCount > 0 && (
                                    <div className="space-y-1.5 rounded-[4px] border border-app-border bg-input/70 px-2.5 py-2">
                                        <label className="flex cursor-pointer items-center justify-between text-[11px] text-app-text">
                                            <span>RAW+JPG 合卡 ({pairIndex.pairedCount} 对)</span>
                                            <button
                                                type="button"
                                                aria-pressed={combineRawJpg}
                                                onClick={() => setCombineRawJpg((v) => !v)}
                                                className={`switch ${combineRawJpg ? 'switch-on' : ''}`}
                                            >
                                                <span />
                                            </button>
                                        </label>
                                        {combineRawJpg && (
                                            <div className="flex items-center justify-between text-[10.5px] text-app-text-tertiary">
                                                <span>默认代表格式</span>
                                                <div className="flex items-center gap-1 font-mono text-[10px]">
                                                    {['jpg', 'raw'].map((fmt) => (
                                                        <button
                                                            key={fmt}
                                                            type="button"
                                                            onClick={() => {
                                                                setPairPreferredFormat(fmt);
                                                                setPairFormatOverrides({});
                                                            }}
                                                            className={`rounded-[3px] border px-1.5 py-0.5 uppercase ${
                                                                pairPreferredFormat === fmt
                                                                    ? 'border-app-text bg-card-soft text-app-text'
                                                                    : 'border-app-border text-app-text-secondary'
                                                            }`}
                                                        >
                                                            {fmt}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}
                                {summary.groupCount > 0 && (
                                    <button
                                        type="button"
                                        disabled={isScanning || isDeepInspecting}
                                        onClick={() => {
                                            setOpenPopover(null);
                                            openKeepBestPreview();
                                        }}
                                        className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text transition-colors hover:bg-card-soft disabled:opacity-40"
                                    >
                                        <span className="flex items-center gap-2">
                                            <Sparkles className="h-3.5 w-3.5 text-app-text-secondary" />
                                            <span>全项目留最佳…</span>
                                        </span>
                                        <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">
                                            {summary.groupCount} 组
                                        </span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    disabled={!projectLoaded || !photos.length}
                                    onClick={() => {
                                        setOpenPopover(null);
                                        if (isScanning) onCancelScan?.();
                                        else handleStart();
                                    }}
                                    className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text transition-colors hover:bg-card-soft disabled:opacity-40"
                                >
                                    <span className="flex items-center gap-2">
                                        {isScanning ? <Square className="h-3 w-3 text-danger" /> : <Play className="h-3 w-3 text-app-text-secondary" />}
                                        <span>{isScanning ? '停止质检' : (scanResults.length ? '重新质检' : '开始质检')}</span>
                                    </span>
                                    <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">
                                        阈值 {config.scoreRange.max}
                                    </span>
                                </button>

                                {/* Sharpness threshold for next scan */}
                                <div className="rounded-[4px] bg-input px-2.5 py-2">
                                    <div className="flex items-center justify-between text-[11px]">
                                        <span className="text-app-text-secondary">下次质检清晰度阈值</span>
                                        <span className="font-mono tabular-nums text-app-text">{config.scoreRange.max}</span>
                                    </div>
                                    <input
                                        type="range"
                                        aria-label="清晰度阈值"
                                        min="60"
                                        max="500"
                                        step="10"
                                        className="mt-1.5 w-full accent-[#EDEBE6]"
                                        value={config.scoreRange.max}
                                        onChange={(event) =>
                                            onConfigChange({
                                                ...config,
                                                scoreRange: { ...config.scoreRange, max: Number(event.target.value) || 200 },
                                            })
                                        }
                                    />
                                </div>

                                <div className="border-t border-app-border pt-2">
                                    <div className="mb-1.5 flex items-center justify-between px-2.5">
                                        <span className="text-[11px] text-app-text-secondary">网格密度</span>
                                        <div className="flex items-center rounded-[4px] border border-app-border bg-input p-0.5">
                                            {[['compact', '小'], ['standard', '中'], ['large', '大']].map(([key, label]) => (
                                                <button
                                                    key={key}
                                                    type="button"
                                                    aria-pressed={gridDensity === key}
                                                    onClick={() => setGridDensity(key)}
                                                    className={`h-5 rounded-[3px] px-2 text-[10px] font-medium transition-colors ${
                                                        gridDensity === key ? 'bg-card-soft text-app-text' : 'text-app-text-tertiary hover:text-app-text'
                                                    }`}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <label className="flex cursor-pointer items-center justify-between rounded-[4px] px-2.5 py-1.5 text-xs text-app-text-secondary hover:bg-card-soft">
                                        <span>判定后自动下一张</span>
                                        <button
                                            type="button"
                                            aria-pressed={autoAdvance}
                                            onClick={() => setAutoAdvance((v) => !v)}
                                            className={`switch ${autoAdvance ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                    <label className="flex cursor-pointer items-center justify-between rounded-[4px] px-2.5 py-1.5 text-xs text-app-text-secondary hover:bg-card-soft">
                                        <span>AF 人脸对焦框 ({keyLabel('faceBoxes')})</span>
                                        <button
                                            type="button"
                                            aria-pressed={showFaceBoxes}
                                            onClick={() => setShowFaceBoxes((v) => !v)}
                                            className={`switch ${showFaceBoxes ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                    <label className="flex cursor-pointer items-center justify-between rounded-[4px] px-2.5 py-1.5 text-xs text-app-text-secondary hover:bg-card-soft">
                                        <span>纯黑暗房遮幅 ({keyLabel('deepMatte')})</span>
                                        <button
                                            type="button"
                                            aria-pressed={deepMatte}
                                            onClick={() => setDeepMatte((v) => !v)}
                                            className={`switch ${deepMatte ? 'switch-on' : ''}`}
                                        >
                                            <span />
                                        </button>
                                    </label>
                                </div>

                                <div className="border-t border-app-border pt-1.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setOpenPopover(null);
                                            openShortcutsDrawer();
                                        }}
                                        className="flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-xs text-app-text transition-colors hover:bg-card-soft"
                                    >
                                        <span className="flex items-center gap-2">
                                            <Keyboard className="h-3.5 w-3.5 text-app-text-secondary" />
                                            <span>快捷键速查</span>
                                        </span>
                                        <kbd className="kbd-cap">{keyLabel('shortcuts')}</kbd>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 5.3 Scoped Export & XMP Popover (sole primary CTA) */}
                    <div className="relative">
                        <button
                            type="button"
                            aria-expanded={openPopover === 'export'}
                            onClick={() => (openPopover === 'export' ? setOpenPopover(null) : openExportPopover())}
                            className={`btn-primary h-7 px-3 text-[11px] ${openPopover === 'export' ? 'ring-1 ring-app-text/40' : ''}`}
                        >
                            <Download className="h-3 w-3" />
                            导出
                        </button>

                        {openPopover === 'export' && (
                            <div className="popover-panel absolute right-0 top-9 z-40 flex w-[316px] flex-col gap-3">
                                {/* Header + Last batch result button */}
                                <div className="flex items-center justify-between border-b border-app-border pb-2">
                                    <span className="panel-label">导出范围</span>
                                    {lastExportBatch && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setOpenPopover(null);
                                                setExportModalState({ mode: lastExportBatch.mode, initialResult: lastExportBatch });
                                            }}
                                            className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                                        >
                                            <History className="h-3 w-3" />
                                            上批结果
                                        </button>
                                    )}
                                </div>

                                {/* 3-way scope radio selector */}
                                <div role="radiogroup" aria-label="导出照片范围" className="space-y-1.5">
                                    {[
                                        {
                                            key: 'all',
                                            label: '全项目',
                                            sub: hasActiveScopeFilter ? '含筛选之外的照片' : '',
                                            count: exportScopeData.counts.all,
                                        },
                                        {
                                            key: 'filtered',
                                            label: hasActiveScopeFilter ? `当前筛选 · ${filterScopeSummary}` : '当前筛选',
                                            sub: exportScopeData.foldedFilteredMatched > 0
                                                ? `含折叠的 ${exportScopeData.foldedFilteredMatched} 张`
                                                : '',
                                            count: exportScopeData.counts.filtered,
                                        },
                                        {
                                            key: 'selected',
                                            label: '仅选中',
                                            sub: exportScopeData.selectedRawCount > 0
                                                ? `已勾选 ${exportScopeData.selectedRawCount} 张`
                                                : '未勾选照片',
                                            count: exportScopeData.counts.selected,
                                        },
                                    ].map((opt) => {
                                        const active = exportScope === opt.key;
                                        return (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                role="radio"
                                                aria-checked={active}
                                                onClick={() => { setExportScope(opt.key); setShowExcludedSelected(false); }}
                                                className={`flex w-full items-center justify-between gap-2 rounded-[5px] border px-2.5 py-1.5 text-left transition-colors ${
                                                    active
                                                        ? 'border-accent/55 bg-accent/10 text-app-text'
                                                        : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong'
                                                }`}
                                            >
                                                <div className="flex min-w-0 items-center gap-2">
                                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full border ${
                                                        active ? 'border-accent bg-accent' : 'border-app-border-strong'
                                                    }`} />
                                                    <div className="min-w-0">
                                                        <div className="truncate text-xs font-medium">{opt.label}</div>
                                                        {opt.sub && (
                                                            <div className="truncate text-[10px] text-app-text-tertiary">{opt.sub}</div>
                                                        )}
                                                    </div>
                                                </div>
                                                <span className="shrink-0 font-mono text-[11px] tabular-nums text-app-text">
                                                    {opt.count} 张{exportMode === 'copy' ? '可复制' : ''}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* Selected scope exclusion/empty details */}
                                {exportScope === 'selected' && exportScopeData.selectedExcluded.length > 0 && (
                                    <div className="rounded-[4px] border border-warning/35 bg-warning/[0.06] px-2.5 py-1.5 text-[11px] text-warning">
                                        <div className="flex items-center justify-between gap-2">
                                            <span>
                                                选中 {exportScopeData.selectedRawCount} 张 · 可{exportMode === 'copy' ? '复制' : '写入'} {exportScopeData.counts.selected} 张 · {exportScopeData.selectedExcluded.length} 张未命中
                                            </span>
                                            <button
                                                type="button"
                                                className="shrink-0 underline"
                                                onClick={() => setShowExcludedSelected((v) => !v)}
                                            >
                                                {showExcludedSelected ? '收起' : '查看排除项'}
                                            </button>
                                        </div>
                                        {showExcludedSelected && (
                                            <div className="mt-1.5 max-h-24 space-y-0.5 overflow-y-auto border-t border-warning/25 pt-1 font-mono text-[10px] text-app-text-secondary">
                                                {exportScopeData.selectedExcluded.map((f) => (
                                                    <div key={f} className="flex justify-between">
                                                        <span className="truncate">{f}</span>
                                                        <span className="shrink-0">{statusLabel(resolveVerdict(f, resultsByFile, overrides))}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Pick tier split export selector (v1.6 primary/backup) */}
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between text-[10.5px] text-app-text-tertiary">
                                        <span>选片层级（主选 / 备选分选导出）</span>
                                        <span className="font-mono tabular-nums">
                                            主 {exportScopeData.pickCounts.primary} · 备 {exportScopeData.pickCounts.backup}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-4 gap-1" role="group" aria-label="导出选片层级">
                                        {[
                                            { key: 'all', label: '全部', count: exportScopeData.pickCounts.all },
                                            { key: 'primary', label: '主选', count: exportScopeData.pickCounts.primary },
                                            { key: 'backup', label: '备选', count: exportScopeData.pickCounts.backup },
                                            { key: 'picked', label: '主+备', count: exportScopeData.pickCounts.picked },
                                        ].map((opt) => (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                aria-pressed={exportPickFilter === opt.key}
                                                onClick={() => setExportPickFilter(opt.key)}
                                                className={`flex h-7 flex-col items-center justify-center rounded-[4px] border font-mono text-[9.5px] leading-tight transition-colors ${
                                                    exportPickFilter === opt.key
                                                        ? 'border-app-text bg-card-soft font-semibold text-app-text'
                                                        : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong'
                                                }`}
                                            >
                                                <span>{opt.label}</span>
                                                <span className="text-[9px] tabular-nums opacity-75">{opt.count}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Segmented operation switch: Copy Originals vs Write XMP */}
                                <div className="grid grid-cols-2 rounded-[5px] border border-app-border bg-input p-0.5" role="tablist">
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={exportMode === 'copy'}
                                        onClick={() => setExportMode('copy')}
                                        className={`flex h-7 items-center justify-center gap-1.5 rounded-[4px] text-xs font-medium transition-colors ${
                                            exportMode === 'copy'
                                                ? 'bg-card-soft text-app-text'
                                                : 'text-app-text-secondary hover:text-app-text'
                                        }`}
                                    >
                                        <Download className="h-3 w-3" />
                                        复制原片
                                    </button>
                                    <button
                                        type="button"
                                        role="tab"
                                        aria-selected={exportMode === 'xmp'}
                                        onClick={() => setExportMode('xmp')}
                                        className={`flex h-7 items-center justify-center gap-1.5 rounded-[4px] text-xs font-medium transition-colors ${
                                            exportMode === 'xmp'
                                                ? 'bg-card-soft text-app-text'
                                                : 'text-app-text-secondary hover:text-app-text'
                                        }`}
                                    >
                                        <FileCode2 className="h-3 w-3" />
                                        写入 XMP
                                    </button>
                                </div>

                                {/* Mode-specific options */}
                                {exportMode === 'copy' ? (
                                    <div className="space-y-2 rounded-[5px] border border-app-border bg-input p-2.5 text-[11px]">
                                        <div className="text-app-text-tertiary">仅复制正式保留照片（不含连拍草稿）</div>
                                        <label className="flex cursor-pointer items-center justify-between text-app-text-secondary">
                                            <span>附带同名 RAW/JPG 配对原片</span>
                                            <button
                                                type="button"
                                                aria-pressed={includePairedFiles}
                                                onClick={() => setIncludePairedFiles((v) => !v)}
                                                className={`switch ${includePairedFiles ? 'switch-on' : ''}`}
                                            >
                                                <span />
                                            </button>
                                        </label>
                                        <label className="flex cursor-pointer items-center justify-between text-app-text-secondary">
                                            <span>生成选片计划 CSV</span>
                                            <button
                                                type="button"
                                                aria-pressed={writeManifest}
                                                onClick={() => setWriteManifest((v) => !v)}
                                                className={`switch ${writeManifest ? 'switch-on' : ''}`}
                                            >
                                                <span />
                                            </button>
                                        </label>
                                        <div className="flex items-center justify-between gap-2 border-t border-app-border pt-2">
                                            <span className="truncate text-app-text-secondary" title={effectiveExportDir || defaultExportDisplayName}>
                                                目标 <span className="font-mono text-app-text">{defaultExportDisplayName}</span>
                                            </span>
                                            {config.defaultExportStrategy === 'default' && (
                                                <button
                                                    type="button"
                                                    className="shrink-0 font-medium text-accent hover:underline"
                                                    onClick={handlePickCustomExportDir}
                                                >
                                                    {effectiveExportDir ? '临时更改' : '选择'}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-2 rounded-[5px] border border-app-border bg-input p-2.5 text-[11px]">
                                        <div className="text-app-text-tertiary">未分析与读取失败项不写入 XMP</div>
                                        <div className="flex items-center gap-1.5">
                                            <select
                                                aria-label="XMP 判定范围"
                                                className="xmp-select flex-1"
                                                value={xmpPolicy}
                                                onChange={(event) => setXmpPolicy(event.target.value)}
                                            >
                                                <option value="keep">仅保留照片</option>
                                                <option value="review">仅待定照片</option>
                                                <option value="reject">仅淘汰照片</option>
                                                <option value="all">全部已判定</option>
                                            </select>
                                            <button
                                                type="button"
                                                className={`toolbar-chip toolbar-chip-bordered ${xmpOverwrite ? 'toolbar-chip-active' : ''}`}
                                                aria-pressed={xmpOverwrite}
                                                onClick={() => setXmpOverwrite((value) => !value)}
                                                title="合并已有 XMP 时保留既有 Lightroom 修图参数"
                                            >
                                                {xmpOverwrite ? '合并已有' : '跳过已有'}
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Single primary CTA (fixed bottom of popover) */}
                                {exportScopeData.activeMatched.length === 0 ? (
                                    <div className="space-y-2 rounded-[5px] border border-app-border bg-input p-2.5 text-center text-[11px] text-app-text-secondary">
                                        <div>
                                            {exportScope === 'selected' && exportScopeData.selectedRawCount === 0
                                                ? '当前未勾选任何照片，不会自动扩大到全项目'
                                                : '当前范围内没有符合条件的可导出照片'}
                                        </div>
                                        <div className="flex justify-center gap-2">
                                            <button type="button" className="btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setOpenPopover(null)}>
                                                返回判片
                                            </button>
                                            {exportScope !== 'all' && (
                                                <button type="button" className="btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setExportScope('all')}>
                                                    切到全项目
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        className="btn-primary w-full"
                                        onClick={handleOpenExportReview}
                                    >
                                        {exportMode === 'copy'
                                            ? `核对 ${exportScopeData.activeMatched.length} 张保留照${includePairedFiles ? '（含配对）' : ''}`
                                            : `核对 ${exportScopeData.activeMatched.length} 张 XMP 写入`}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Temporary Return-to-Compare Banner (when inspecting face from CompareView) */}
            {compareReturnContext && !comparison && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-accent/40 bg-accent/12 px-3 py-1.5 text-xs text-app-text">
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded-[4px] border border-accent/55 bg-card px-2.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/15"
                            onClick={returnToCompareFromInspect}
                        >
                            <ArrowLeft className="h-3.5 w-3.5" />
                            {compareReturnContext.burstReviewSession && !compareReturnContext.burstReviewSession.isSingleGroup
                                ? `返回对比 · 第 ${compareReturnContext.burstReviewSession.index + 1}/${compareReturnContext.burstReviewSession.queue.length} 组`
                                : '返回双图对比'}
                        </button>
                        <span className="text-[11px] text-app-text-secondary">
                            当前正在检视 <span className="font-mono text-app-text">{compareReturnContext.fromFileName}</span> 的人脸细节 · 按 <kbd className="kbd-cap">Esc</kbd> 返回并保留缩放与草稿
                        </span>
                    </div>
                </div>
            )}

            {/* Nested Subfolder Browser Strip (breadcrumbs + clickable folder cards) */}
            {effectiveFolderIndex.hasSubfolders && !comparison && (
                <div className="shrink-0 border-b border-app-border bg-card/80 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 flex-wrap items-center gap-1">
                            {currentFolderPath !== null && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const parent = getParentFolder(currentFolderPath);
                                        navigateToFolder(currentFolderPath.includes('/') ? parent : null);
                                    }}
                                    className="toolbar-chip toolbar-chip-bordered mr-1 h-6 px-2 text-[11px] text-app-text"
                                >
                                    <ArrowLeft className="h-3 w-3" />
                                    返回上级
                                </button>
                            )}

                            <button
                                type="button"
                                onClick={() => navigateToFolder(null)}
                                className={`inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11.5px] transition-colors ${
                                    currentFolderPath === null
                                        ? 'bg-card-soft font-semibold text-app-text'
                                        : 'text-app-text-secondary hover:bg-card-soft/70 hover:text-app-text'
                                }`}
                            >
                                <FolderOpen className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} />
                                <span>全部照片</span>
                                <span className="font-mono text-[10px] text-app-text-tertiary">
                                    {effectiveFolderIndex.root.totalCount}
                                </span>
                            </button>

                            {folderBreadcrumbs.map((crumb, idx) => {
                                const isLast = idx === folderBreadcrumbs.length - 1;
                                return (
                                    <React.Fragment key={crumb.path}>
                                        <ChevronRight className="h-3 w-3 shrink-0 text-app-text-tertiary" />
                                        <button
                                            type="button"
                                            onClick={() => navigateToFolder(crumb.path)}
                                            className={`inline-flex h-6 max-w-[180px] items-center gap-1 truncate rounded-[5px] px-2 text-[11.5px] transition-colors ${
                                                isLast
                                                    ? 'bg-card-soft font-semibold text-app-text'
                                                    : 'text-app-text-secondary hover:bg-card-soft/70 hover:text-app-text'
                                            }`}
                                            title={crumb.path}
                                        >
                                            <span className="truncate">{crumb.name}</span>
                                        </button>
                                    </React.Fragment>
                                );
                            })}
                        </div>

                        {currentFolderPath !== null && childFolders.length > 0 && (
                            <div className="flex shrink-0 items-center rounded-[5px] border border-app-border bg-input p-0.5 text-[10.5px]">
                                <button
                                    type="button"
                                    aria-pressed={includeSubfolderPhotos}
                                    onClick={() => setIncludeSubfolderPhotos(true)}
                                    className={`h-5 rounded-[4px] px-2 font-medium transition-colors ${
                                        includeSubfolderPhotos ? 'bg-card-soft text-app-text' : 'text-app-text-tertiary hover:text-app-text'
                                    }`}
                                >
                                    含子文件夹 ({currentFolderNode.totalCount})
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={!includeSubfolderPhotos}
                                    onClick={() => setIncludeSubfolderPhotos(false)}
                                    className={`h-5 rounded-[4px] px-2 font-medium transition-colors ${
                                        !includeSubfolderPhotos ? 'bg-card-soft text-app-text' : 'text-app-text-tertiary hover:text-app-text'
                                    }`}
                                >
                                    仅当前层 ({currentFolderNode.directCount})
                                </button>
                            </div>
                        )}
                    </div>

                    {childFolders.length > 0 && (
                        <div
                            role="list"
                            aria-label="子文件夹列表"
                            className="mt-2 flex items-center gap-2 overflow-x-auto pb-0.5"
                        >
                            {childFolders.map((folder) => {
                                const thumbSrc = folder.coverFile
                                    ? `${getPhotoSrc(folder.coverFile, resultsByFile.get(folder.coverFile))}?thumb`
                                    : null;
                                return (
                                    <button
                                        key={folder.path}
                                        type="button"
                                        role="listitem"
                                        onClick={() => navigateToFolder(folder.path)}
                                        onDoubleClick={() => {
                                            navigateToFolder(folder.path);
                                            setGridMode(false);
                                        }}
                                        title={`单击查看文件夹内容 · 双击进入选片：${folder.path}`}
                                        className="mac-folder-card min-w-[176px] max-w-[230px] shrink-0"
                                    >
                                        <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-[7px] border border-app-border bg-stage">
                                            {thumbSrc ? (
                                                <img
                                                    src={thumbSrc}
                                                    alt=""
                                                    loading="lazy"
                                                    className="h-full w-full object-cover"
                                                />
                                            ) : (
                                                <div className="flex h-full w-full items-center justify-center text-app-text-tertiary">
                                                    <Folder className="h-4 w-4" />
                                                </div>
                                            )}
                                            <span className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-[4px] bg-black/70 text-white">
                                                <Folder className="h-2.5 w-2.5" strokeWidth={2} />
                                            </span>
                                        </div>

                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-[12px] font-medium text-app-text">
                                                {folder.name}
                                            </div>
                                            <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-app-text-tertiary">
                                                <span>{folder.totalCount} 张</span>
                                                {folder.children.length > 0 && (
                                                    <span>· {folder.children.length} 目录</span>
                                                )}
                                                {folder.keepCount > 0 && (
                                                    <span className="text-success">· {folder.keepCount} 留</span>
                                                )}
                                            </div>
                                        </div>

                                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-app-text-tertiary opacity-60" />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* Unified single Context Bar (32px, at most 1 row below topbar) */}
            {!comparison && !burstReviewSession && (queues || hasSecondaryFilter) && !compareReturnContext && (
                <div
                    role={hasSecondaryFilter ? 'status' : undefined}
                    className="flex h-[32px] shrink-0 items-center justify-between gap-3 border-b border-app-border bg-card px-3 text-xs text-app-text-secondary"
                >
                    <div
                        className="flex min-w-0 items-center gap-1.5 overflow-x-auto"
                        role={queues ? 'group' : undefined}
                        aria-label={queues ? (verdictFilter === VERDICTS.KEEP ? '按曝光提示筛选' : '按待定原因筛选') : undefined}
                    >
                        {queues && Object.entries(queueLabels[verdictFilter]).map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                aria-pressed={queueFilter === key}
                                onClick={() => setQueueFilter(key)}
                                className={`toolbar-chip h-6 px-2 ${queueFilter === key ? 'toolbar-chip-active' : ''}`}
                            >
                                {label} <span className="font-mono text-[10px] tabular-nums">{queues[key].length}</span>
                            </button>
                        ))}
                        {queues && !hasSecondaryFilter && (
                            <span className="ml-1.5 hidden truncate text-[11px] text-app-text-tertiary xl:inline">
                                {verdictFilter === VERDICTS.KEEP
                                    ? '带曝光提示的照片也会随保留原片导出'
                                    : '优先检查包含对焦、眼态、手动待定和检测不完整的照片'}
                            </span>
                        )}
                    </div>

                    {hasSecondaryFilter && (
                        <div className="flex shrink-0 items-center gap-2.5">
                            <span className="max-w-[360px] truncate font-mono text-[11px] text-app-text-secondary">
                                {[
                                    query && `文件名含「${query}」`,
                                    flaggedOnly && '仅旗标',
                                    facesOnly && '仅含人脸',
                                    minRating > 0 && `≥${minRating} 星`,
                                    burstOnly && '仅连拍',
                                    config.fileTypes.length < 3 && config.fileTypes.join(' / ').toUpperCase(),
                                    sortMode !== 'time' && sortLabels[sortMode],
                                ].filter(Boolean).join(' · ')}　{orderedPhotos.length} 张
                            </span>
                            <button type="button" className="shrink-0 text-[11px] font-medium text-app-text hover:underline" onClick={resetFilters}>
                                重置筛选
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* Multi-select floating batch bar (shows from 1 checked photo so user can export single/few photos directly!) */}
            {selectedMulti.size >= 1 && !comparison && (
                <div style={{ bottom: gridMode ? 18 : filmstripHeight + 18 }} className="absolute left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-[6px] border border-accent/45 bg-card px-3 py-1.5 text-xs shadow-2xl">
                    <span className="font-mono text-[11px] font-medium tabular-nums text-accent">
                        已选 {selectedMulti.size} 张
                    </span>
                    <div className="h-3.5 w-px bg-app-border" />
                    <button
                        type="button"
                        className="btn-primary h-6 px-2.5 text-[11px]"
                        onClick={() => openExportPopover('selected')}
                    >
                        <Download className="h-3 w-3" />
                        导出所选
                    </button>
                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-6 border-success/40 text-success hover:bg-success/15" onClick={() => applyVerdictToSelection(VERDICTS.KEEP)}>
                        保留
                    </button>
                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-6 border-warning/40 text-warning hover:bg-warning/15" onClick={() => applyVerdictToSelection(VERDICTS.REVIEW)}>
                        待定
                    </button>
                    <button type="button" className="toolbar-chip toolbar-chip-bordered h-6 border-danger/40 text-danger hover:bg-danger/15" onClick={() => applyVerdictToSelection(VERDICTS.REJECT)}>
                        淘汰
                    </button>
                    <button type="button" className="icon-button h-6 w-6" title="取消选择 (Esc)" onClick={() => setSelectedMulti(new Set())}>
                        <X className="h-3 w-3" />
                    </button>
                </div>
            )}

            {/* Page-scoped auto-dismissing toast (never global, never pinned) */}
            <PageToast
                toast={activeCullingToast}
                onDismiss={dismissCullingToast}
                bottom={comparison || burstReviewSession ? 72 : (gridMode ? 20 : filmstripHeight + (selectedMulti.size >= 1 ? 64 : 18))}
            />

            {/* Main edge-to-edge workspace */}
            {comparison || burstReviewSession ? (
                <div className="flex min-h-0 flex-1 overflow-hidden">
                    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                        <CompareView
                            key={currentReviewFingerprint || 'normal-compare'}
                            leftPhoto={comparePhoto(comparison?.left)}
                            rightPhoto={comparePhoto(comparison?.right)}
                            groupInfo={comparisonGroup}
                            groupFrameItems={
                                !burstReviewSession && comparisonGroup?.files?.length >= 2
                                    ? comparisonGroup.files.map((fileName) => {
                                        const res = resultsByFile.get(fileName);
                                        const rawSrc = getPhotoSrc(fileName, res);
                                        return {
                                            fileName,
                                            src: rawSrc ? `${rawSrc}?thumb` : '',
                                            verdict: resolveVerdict(fileName, resultsByFile, overrides),
                                        };
                                    })
                                    : []
                            }
                            reviewMode={reviewModeProps}
                            deepInspect={deepInspectMeta}
                            initialViewState={compareInitialViewState}
                            shortcutHints={keys}
                            keybindings={activeKeybindings}
                            suspended={Boolean(openPopover || modalOpen)}
                            onSetVerdict={setVerdict}
                            onPickLeft={() => pickPair(comparison.left, comparison.right)}
                            onPickRight={() => pickPair(comparison.right, comparison.left)}
                            onPickBoth={() => pickBoth(comparison.left, comparison.right)}
                            onSwap={() => setComparison((prev) => prev && { ...prev, left: prev.right, right: prev.left })}
                            onSelectLeftFile={(fileName) => setComparison((prev) => prev && { ...prev, left: fileName })}
                            onSelectRightFile={(fileName) => setComparison((prev) => prev && { ...prev, right: fileName })}
                            onActiveFileChange={(fileName) => {
                                if (fileName && fileName !== activePhoto && positions.has(fileName)) {
                                    onSelectPhoto(fileName);
                                }
                            }}
                            onInspectFace={handleInspectFaceFromCompare}
                            onClose={() => {
                                if (burstReviewSession) exitBurstReview(false);
                                else { setComparison(null); setCompareInitialViewState(null); }
                            }}
                        />
                    </div>
                    {!burstReviewSession && (
                        <InspectorPanel
                            className="hidden xl:flex"
                            panelWidth={panelWidth}
                            activePhoto={activePhoto}
                            activeIndex={activeIndex}
                            totalCount={orderedPhotos.length}
                            selectedResult={selectedResult}
                            photoMetadata={photoMetadata}
                            opticalHudItems={opticalHudItems}
                            activeVerdict={activeVerdict}
                            activeSourceBadge={activeSourceBadge}
                            displayScore={displayScore}
                            activeMeta={activeMeta}
                            activeOverride={activeOverride}
                            faceRiskSummaryText={faceRiskSummaryText}
                            activeGroup={activeGroup}
                            activeGroupEval={activeGroupEval}
                            groupIndex={groupIndex}
                            resultsByFile={resultsByFile}
                            getPhotoSrc={getPhotoSrc}
                            activeSrc={activeSrc}
                            activeFaceSummary={activeFaceSummary}
                            faceTab={faceTab}
                            onChangeFaceTab={setFaceTab}
                            zoom={zoom}
                            onFocusFaceEntry={focusFaceEntry}
                            onResetZoom={() => setZoom(null)}
                            currentProjectPath={currentProject.path}
                            onRescanProject={handleStart}
                            activeGroupUninspected={activeGroupUninspected}
                            isDeepInspecting={isDeepInspecting}
                            deepInspectingFiles={deepInspectingFiles}
                            deepInspectCompletedFiles={deepInspectCompletedFiles}
                            onInspectRemainingFaces={onInspectRemainingFaces}
                            onCancelDeepInspect={onCancelDeepInspect}
                            isScanning={isScanning}
                            faceScreenRects={faceScreenRects}
                            faceSectionRef={faceSectionRef}
                            verdictBtnRefs={verdictBtnRefs}
                            keys={keys}
                            keyLabel={keyLabel}
                            undoCount={undoCount}
                            inCompareMode={true}
                            onChooseVerdict={(v) => setVerdict(activePhoto, v)}
                            onSetPickRole={setPhotoPickRole}
                            onClearOverride={(f) => setVerdict(f, undefined)}
                            onRatePhoto={ratePhoto}
                            onToggleFlag={(f) => togglePhotoMeta(f, 'flagged')}
                            onUndo={undoEdit}
                            onSelectMember={selectMember}
                            onCompareGroup={(needsRev) => (needsRev && activeGroupEval ? startBurstReview(activeGroupEval.fingerprint) : openComparison())}
                            onKeepBestGroup={keepBestSingleGroup}
                            onOpenCrossFrameFace={(faceEntry) => {
                                if (activeGroup && activePhoto) {
                                    setCrossFrameModal({ group: activeGroup, anchorFile: activePhoto, faceEntry });
                                }
                            }}
                            onOpenShortcuts={openShortcutsDrawer}
                            activePair={activePair}
                            activePairConflict={activePairConflict}
                            onSwitchPairMember={handleSwitchPairMember}
                            onResolvePairConflict={handleResolvePairConflict}
                        />
                    )}
                </div>
            ) : (
                <div className="flex min-h-0 flex-1 overflow-hidden">
                    {/* Primary Photographic Stage / Contact Sheet */}
                    <main ref={stageRef} className={`preview-stage ${deepMatte && !gridMode ? 'preview-stage-deep' : ''}`}>
                        {/* Contact Sheet Grid — stays mounted for 120ms opacity->0 fade when morphing Grid -> Single */}
                        {(gridMode || gridExiting) && (
                            <div
                                ref={gridExitRef}
                                className={gridExiting ? 'pointer-events-none absolute inset-0 z-[5] h-full w-full' : 'h-full w-full'}
                            >
                                {orderedPhotos.length > 0 ? thumbs : (
                                    <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-app-text-tertiary">
                                        <span className="text-sm text-app-text">{photos.length ? '没有符合条件的照片' : !projectLoaded ? '正在读取项目…' : '此项目暂无照片'}</span>
                                        {projectLoaded && (
                                            <button type="button" className="btn-secondary mt-3" onClick={photos.length ? resetFilters : onImportFolder}>
                                                {photos.length ? '清除全部筛选' : '选择照片文件夹'}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {!gridMode && (sessionComplete ? (
                            <CullingCompleteView
                                totalCount={orderedPhotos.length}
                                keepCount={stats.keep}
                                reviewCount={stats.review}
                                rejectCount={stats.reject}
                                deepMatte={deepMatte}
                                onExport={() => openExportPopover('all')}
                                onViewReview={() => {
                                    setSessionComplete(false);
                                    setVerdictFilter(VERDICTS.REVIEW);
                                    setQueueFilter('all');
                                }}
                                onBackToFirst={() => {
                                    setSessionComplete(false);
                                    if (orderedPhotos[0]) onSelectPhoto(orderedPhotos[0]);
                                }}
                            />
                        ) : activePhoto ? (
                            <div className="relative z-10 h-full w-full">
                                <PhotoView
                                    name={activePhoto}
                                    faceSummary={activeFaceSummary}
                                    imageSize={selectedResult?.imageSize}
                                    zoom={zoom}
                                    onZoomChange={setZoom}
                                    onStep={compareReturnContext ? undefined : selectRelative}
                                    src={activeSrc}
                                    pending={pendingPreview}
                                    showFaceBoxes={showFaceBoxes}
                                    onFocusEntry={focusFaceEntry}
                                    deepMatte={deepMatte}
                                    transparentBg={gridExiting}
                                    imgRefExternal={mainImgRef}
                                    enterMotion={stageEnterMotion}
                                    onFaceRectsChange={handleFaceRectsChange}
                                    selectedFaceKey={zoom?.faceKey || null}
                                    nextPreloadSrc={nextPreloadSrc}
                                />

                                {/* Navigation chevrons */}
                                {!compareReturnContext && (
                                    <>
                                        <button
                                            type="button"
                                            className="preview-step preview-step-left"
                                            aria-label="上一张"
                                            disabled={activeIndex <= 0}
                                            onClick={() => selectRelative(-1)}
                                        >
                                            <ChevronLeft size={16} />
                                        </button>
                                        <button
                                            type="button"
                                            className="preview-step preview-step-right"
                                            aria-label="下一张"
                                            disabled={activeIndex >= orderedPhotos.length - 1}
                                            onClick={() => selectRelative(1)}
                                        >
                                            <ChevronRight size={16} />
                                        </button>
                                    </>
                                )}

                                {/* Top-left subtle frame tag */}
                                {!zoom && (
                                    <div className="pointer-events-none absolute left-3.5 top-3 z-10 flex items-center gap-1.5 font-mono text-[10px]">
                                        <span className="stage-hud-pill px-2 py-0.5 tabular-nums">
                                            {activeIndex + 1} / {orderedPhotos.length}
                                        </span>
                                        <span className="stage-hud-pill px-1.5 py-0.5 opacity-85">
                                            {inferPhotoType(activePhoto)}
                                        </span>
                                        {activeGroup && (
                                            <button
                                                type="button"
                                                onClick={() => (activeGroupEval?.needsReview ? startBurstReview(activeGroupEval.fingerprint) : openComparison())}
                                                title="按 C 对比本组连拍"
                                                className={`pointer-events-auto stage-hud-pill px-2 py-0.5 transition-colors hover:border-white/30 ${
                                                    activeGroupEval?.needsReview
                                                        ? '!border-warning/50 !text-warning'
                                                        : 'text-white/90'
                                                }`}
                                            >
                                                {activeGroupEval?.needsReview ? '待看连拍' : '连拍'} {groupIndex + 1}/{activeGroup.size} · C 对比
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Top-right optical stage tools */}
                                <div className="absolute right-3.5 top-3 z-10 flex items-center gap-1.5">
                                    {activeFaceSummary.detectedTotal > 0 && (
                                        <button
                                            type="button"
                                            className={`dark-icon-button ${showFaceBoxes ? 'dark-icon-button-active' : ''}`}
                                            aria-label="显示人脸对焦框"
                                            aria-pressed={showFaceBoxes}
                                            title="切换光学 AF 人脸框与待查虚线框 (O)"
                                            onClick={() => setShowFaceBoxes((v) => !v)}
                                        >
                                            <Focus size={14} />
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className={`dark-icon-button ${deepMatte ? 'dark-icon-button-active' : ''}`}
                                        aria-label="切换暗房遮幅底色"
                                        aria-pressed={deepMatte}
                                        title="切换中性暗灰 / 纯黑遮幅背景 (M)"
                                        onClick={() => setDeepMatte((v) => !v)}
                                    >
                                        <Contrast size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        className={`dark-icon-button ${zoom ? 'dark-icon-button-active' : ''}`}
                                        aria-label={zoom ? '还原视图' : '1:1 放大'}
                                        title="切换 1:1 原始像素检视 (Z)"
                                        onClick={() => setZoom(zoom ? null : { photo: activePhoto })}
                                    >
                                        {zoom ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                                    </button>
                                    <button
                                        type="button"
                                        className="dark-icon-button"
                                        aria-label="全屏灯箱"
                                        title="全屏灯箱 (Space)"
                                        onClick={() => setIsLightboxOpen(true)}
                                    >
                                        <Expand size={14} />
                                    </button>
                                </div>

                                {/* Bottom restrained EVF Optical Telemetry HUD */}
                                {!zoom && (opticalHudItems.length > 0 || photoMetadata?.camera) && (
                                    <div className="stage-hud-pill pointer-events-none absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2.5 px-3 py-1 font-mono text-[10.5px] tabular-nums">
                                        {opticalHudItems.map((val, i) => (
                                            <React.Fragment key={i}>
                                                {i > 0 && <span className="opacity-35">·</span>}
                                                <span>{val}</span>
                                            </React.Fragment>
                                        ))}
                                        {photoMetadata?.camera && (
                                            <>
                                                {opticalHudItems.length > 0 && <span className="opacity-35">|</span>}
                                                <span className="max-w-[140px] truncate opacity-75">{photoMetadata.camera}</span>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-app-text-tertiary">
                                <span className="text-sm text-app-text">{photos.length ? '没有符合条件的照片' : !projectLoaded ? '正在读取项目…' : '此项目暂无照片'}</span>
                                {projectLoaded && (
                                    <button type="button" className="btn-secondary mt-3" onClick={photos.length ? resetFilters : onImportFolder}>
                                        {photos.length ? '清除全部筛选' : '选择照片文件夹'}
                                    </button>
                                )}
                            </div>
                        ))}

                        {/* Verdict directional slide-out Ghost layer (140ms EASE_EXIT, non-blocking & interruptible) */}
                        {verdictGhost?.src && (
                            <div
                                ref={verdictGhostRef}
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4"
                            >
                                <img
                                    src={verdictGhost.src}
                                    alt=""
                                    draggable={false}
                                    className="max-h-full max-w-full select-none shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
                                />
                            </div>
                        )}
                    </main>

                    {/* Precision vertical splitter */}
                    <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="拖动调节右侧检视栏宽度"
                        title="左右拖动调节检视栏宽度（双击复位）"
                        data-dragging={draggingSplitter === 'v'}
                        className="splitter-v"
                        onPointerDown={startVerticalSplit}
                        onDoubleClick={() => {
                            setPanelWidth(300);
                            try { localStorage.removeItem('visioncull-panel-w'); } catch {}
                        }}
                    />

                    {/* Right precision darkroom inspector (reordered by photographer decision flow) */}
                    <InspectorPanel
                        panelWidth={panelWidth}
                        activePhoto={activePhoto}
                        activeIndex={activeIndex}
                        totalCount={orderedPhotos.length}
                        selectedResult={selectedResult}
                        photoMetadata={photoMetadata}
                        opticalHudItems={opticalHudItems}
                        activeVerdict={activeVerdict}
                        activeSourceBadge={activeSourceBadge}
                        displayScore={displayScore}
                        activeMeta={activeMeta}
                        activeOverride={activeOverride}
                        faceRiskSummaryText={faceRiskSummaryText}
                        activeGroup={activeGroup}
                        activeGroupEval={activeGroupEval}
                        groupIndex={groupIndex}
                        resultsByFile={resultsByFile}
                        getPhotoSrc={getPhotoSrc}
                        activeSrc={activeSrc}
                        activeFaceSummary={activeFaceSummary}
                        faceTab={faceTab}
                        onChangeFaceTab={setFaceTab}
                        zoom={zoom}
                        onFocusFaceEntry={focusFaceEntry}
                        onResetZoom={() => setZoom(null)}
                        currentProjectPath={currentProject.path}
                        onRescanProject={handleStart}
                        activeGroupUninspected={activeGroupUninspected}
                        isDeepInspecting={isDeepInspecting}
                        deepInspectingFiles={deepInspectingFiles}
                        deepInspectCompletedFiles={deepInspectCompletedFiles}
                        onInspectRemainingFaces={onInspectRemainingFaces}
                        onCancelDeepInspect={onCancelDeepInspect}
                        isScanning={isScanning}
                        faceScreenRects={faceScreenRects}
                        faceSectionRef={faceSectionRef}
                        verdictBtnRefs={verdictBtnRefs}
                        keys={keys}
                        keyLabel={keyLabel}
                        undoCount={undoCount}
                        inCompareMode={false}
                        onChooseVerdict={chooseVerdict}
                        onSetPickRole={setPhotoPickRole}
                        onClearOverride={(f) => setVerdict(f, undefined)}
                        onRatePhoto={ratePhoto}
                        onToggleFlag={(f) => togglePhotoMeta(f, 'flagged')}
                        onUndo={undoEdit}
                        onSelectMember={selectMember}
                        onCompareGroup={(needsRev) => (needsRev && activeGroupEval ? startBurstReview(activeGroupEval.fingerprint) : openComparison())}
                        onKeepBestGroup={keepBestSingleGroup}
                        onOpenCrossFrameFace={(faceEntry) => {
                            if (activeGroup && activePhoto) {
                                setCrossFrameModal({ group: activeGroup, anchorFile: activePhoto, faceEntry });
                            }
                        }}
                        onOpenShortcuts={openShortcutsDrawer}
                        activePair={activePair}
                        activePairConflict={activePairConflict}
                        onSwitchPairMember={handleSwitchPairMember}
                        onResolvePairConflict={handleResolvePairConflict}
                    />
                </div>
            )}

            {/* Horizontal splitter above single inline-expanding filmstrip */}
            {!comparison && !burstReviewSession && !gridMode && (
                <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="拖动调节胶片带高度"
                    title="上下拖动调节胶片带高度（双击复位）"
                    data-dragging={draggingSplitter === 'h'}
                    className="splitter-h"
                    onPointerDown={startHorizontalSplit}
                    onDoubleClick={() => {
                        setFilmstripHeight(84);
                        try { localStorage.removeItem('visioncull-film-h'); } catch {}
                    }}
                />
            )}

            {/* Single Bottom Virtualized Filmstrip (active burst expands inline; zero duplicate micro-strip) */}
            {!comparison && !burstReviewSession && !gridMode && !gridExiting && (
                <div className="filmstrip" style={{ height: filmstripHeight, contain: 'layout paint' }}>
                    {thumbs || <div className="filmstrip-empty">{photos.length ? '当前筛选条件无匹配照片' : '等待导入照片'}</div>}
                </div>
            )}

            {/* 5.1 Batch Keep-Best Preview Modal */}
            <KeepBestPreviewModal
                open={keepBestModalOpen}
                plan={keepBestPlan}
                totalGroups={burstEval.counts.total}
                isScanning={isScanning || isDeepInspecting}
                hasActiveFilter={hasActiveScopeFilter}
                isStale={keepBestModalOpen && keepBestOpenSignature !== keepBestSignature}
                onAcknowledgeStale={() => setKeepBestOpenSignature(keepBestSignature)}
                onClose={() => setKeepBestModalOpen(false)}
                onReviewQueue={() => startBurstReview(null)}
                onExecute={executeKeepBestBatch}
            />

            {/* 5.3 Scoped Export Verification & Result Modal */}
            {exportModalState && exportModalData && (
                <ExportReviewModal
                    open={Boolean(exportModalState)}
                    mode={exportModalState.mode}
                    scope={exportScope}
                    scopeLabel={exportScopeData.scopeLabel}
                    sourcePath={currentProject.path}
                    outputDir={effectiveExportDir}
                    exportStrategy={config.defaultExportStrategy || 'manual'}
                    includePairedFiles={includePairedFiles}
                    writePlanManifest={writeManifest}
                    xmpPolicy={xmpPolicy}
                    xmpOverwrite={xmpOverwrite}
                    copyItems={exportModalData.copyItems}
                    xmpResults={exportModalData.xmpResults}
                    manifestRows={exportModalData.manifestRows}
                    verdictsByFile={exportModalData.verdictsByFile}
                    manualLockedByFile={exportModalData.manualLockedByFile}
                    allProjectFiles={photos}
                    batchRisks={exportModalData.batchRisks}
                    initialResult={exportModalState.initialResult}
                    onChangeOutputDir={handlePickCustomExportDir}
                    onJumpToPhoto={(fileName) => {
                        setExportModalState(null);
                        selectMember(fileName);
                    }}
                    onOpenDeliverables={() => {
                        setExportModalState(null);
                        setDeliverablesOpen(true);
                    }}
                    onBatchComplete={(record) => {
                        setLastExportBatch(record);
                        if (record?.mode === 'copy' && setDeliverables && Array.isArray(record.items)) {
                            const copiedPrimary = record.items
                                .filter((item) => item.status === 'copied' && item.role !== 'paired')
                                .map((item) => item.fileName);
                            if (copiedPrimary.length) {
                                setDeliverables((prev) => recordCopiedPhotosOnDeliverables(prev, copiedPrimary));
                            }
                        }
                    }}
                    onClose={() => {
                        setExportModalState(null);
                        if (config.defaultExportStrategy !== 'default') setCustomExportDir('');
                    }}
                />
            )}

            {/* v1.7 Multi-camera timeline, person clustering, scene segmentation & protected quota drawer */}
            <SmartOrganizeDrawer
                open={Boolean(organizeDrawerTab)}
                initialTab={organizeDrawerTab || 'cameras'}
                onClose={() => setOrganizeDrawerTab(null)}
                photos={photos}
                projectCards={projectCards}
                resultsByFile={resultsByFile}
                overrides={overrides}
                photoMeta={photoMeta}
                pairIndex={pairIndex}
                combineRawJpg={combineRawJpg}
                deliverables={deliverables}
                setDeliverables={setDeliverables}
                activePhoto={activePhoto}
                getPhotoSrc={getPhotoSrc}
                cameraRoster={cameraRoster}
                cameraOffsets={cameraOffsets}
                setCameraOffsets={setCameraOffsets}
                cameraFilter={cameraFilter}
                onChangeCameraFilter={setCameraFilter}
                isBackfillingCameraMeta={isBackfillingCameraMeta}
                onBackfillCameraMetadata={onBackfillCameraMetadata}
                personIndex={personIndex}
                personOverrides={personOverrides}
                setPersonOverrides={setPersonOverrides}
                personFilter={personFilter}
                onChangePersonFilter={setPersonFilter}
                sceneIndex={sceneIndex}
                sceneOverrides={sceneOverrides}
                setSceneOverrides={setSceneOverrides}
                sceneFilter={sceneFilter}
                onChangeSceneFilter={setSceneFilter}
                burstGroups={groups}
                onApplySmartAdjust={(plan) => {
                    if (!plan?.changedFiles?.length) return;
                    const expandedChanges = [];
                    const seen = new Set();
                    for (const change of plan.changedFiles) {
                        const targets = expandPairedFiles(change.fileName, pairIndex, combineRawJpg);
                        for (const f of targets) {
                            if (seen.has(f)) continue;
                            seen.add(f);
                            expandedChanges.push({
                                fileName: f,
                                prevOverride: overrides[f],
                                nextOverride: change.nextOverride,
                            });
                        }
                    }
                    if (!expandedChanges.length) return;
                    recordEdit({ type: 'batch', changes: expandedChanges });
                    applyOverridesBatch(
                        Object.fromEntries(expandedChanges.map(({ fileName, nextOverride }) => [fileName, nextOverride]))
                    );
                    showNotice(`${plan.summaryText} · 可 ${keyLabel('undo')} 撤销`);
                }}
                onJumpToPhoto={(fileName) => {
                    setOrganizeDrawerTab(null);
                    selectMember(fileName);
                }}
                onRescanProject={handleStart}
                onShowNotice={showNotice}
                isScanning={isScanning}
            />

            {/* v1.6 #2 Deliverables / Shot-list Checklist Drawer */}
            {setDeliverables && (
                <DeliverablesDrawer
                    open={deliverablesOpen}
                    onClose={() => setDeliverablesOpen(false)}
                    deliverables={deliverables}
                    setDeliverables={setDeliverables}
                    evaluation={deliverablesEval}
                    activePhoto={activePhoto}
                    activeGroup={activeGroup}
                    selectedFiles={[...selectedMulti].filter((f) => photos.includes(f))}
                    projectType={currentProject?.type || ''}
                    onJumpToPhoto={(fileName) => selectMember(fileName)}
                    onShowNotice={showNotice}
                />
            )}

            {/* v1.6 #1 Cross-frame face comparison workbench */}
            <CrossFrameFaceModal
                open={Boolean(crossFrameModal)}
                group={crossFrameModal?.group || null}
                anchorFile={crossFrameModal?.anchorFile || null}
                initialFaceEntry={crossFrameModal?.faceEntry || null}
                resultsByFile={resultsByFile}
                overrides={overrides}
                photoMeta={photoMeta}
                getPhotoSrc={getPhotoSrc}
                manualOverridesByAnchor={crossFrameManualOverrides}
                onSetManualOverride={(anchorKey, fileName, overrideVal) => {
                    setCrossFrameManualOverrides((prev) => ({
                        ...prev,
                        [anchorKey]: { ...(prev[anchorKey] || {}), [fileName]: overrideVal },
                    }));
                }}
                onClearManualOverride={(anchorKey, fileName) => {
                    setCrossFrameManualOverrides((prev) => {
                        const groupMap = { ...(prev[anchorKey] || {}) };
                        delete groupMap[fileName];
                        return { ...prev, [anchorKey]: groupMap };
                    });
                }}
                onSetPickRole={setPhotoPickRole}
                onJumpToFrame={(fileName) => {
                    selectMember(fileName);
                }}
                onClose={() => setCrossFrameModal(null)}
            />

            {/* Fullscreen optical darkroom lightbox */}
            {isLightboxOpen && activePhoto ? (
                <dialog
                    aria-label="照片灯箱"
                    ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
                    onCancel={() => setIsLightboxOpen(false)}
                    className="fixed inset-0 m-0 flex h-screen max-h-none w-screen max-w-none items-center justify-center bg-[#09090B]/96 p-5 backdrop:bg-black"
                    onClick={() => setIsLightboxOpen(false)}
                >
                    <div
                        className="relative h-full w-full overflow-hidden rounded-[6px] border border-app-border"
                        onClick={(event) => {
                            if (zoom || event.target.closest('img,button')) event.stopPropagation();
                        }}
                    >
                        <PhotoView
                            key={activePhoto}
                            name={activePhoto}
                            faceSummary={activeFaceSummary}
                            imageSize={selectedResult?.imageSize}
                            zoom={zoom}
                            onZoomChange={setZoom}
                            onStep={selectRelative}
                            src={activeSrc}
                            pending={pendingPreview}
                            showFaceBoxes={showFaceBoxes}
                            onFocusEntry={focusFaceEntry}
                            deepMatte
                        />
                        <button
                            type="button"
                            className="dark-icon-button absolute right-3.5 top-3.5 z-20 h-8 w-8"
                            onClick={() => setIsLightboxOpen(false)}
                            aria-label="关闭灯箱"
                        >
                            <X className="h-4 w-4" />
                        </button>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent px-5 py-3 font-mono text-xs text-white/85">
                            <span>
                                {activePhoto} · {statusLabel(activeVerdict)}
                                {activeMeta.rating ? ` · ★${activeMeta.rating}` : ''}
                                {opticalHudItems.length ? ` · ${opticalHudItems.join(' ')}` : ''}
                            </span>
                            <span className="tabular-nums">{activeIndex + 1} / {orderedPhotos.length}</span>
                        </div>
                    </div>
                </dialog>
            ) : null}

            {/* Single -> Grid Reverse FLIP floating shared-element image (180ms EASE_ENTER) */}
            {reverseFlip && reverseFlipRect && (
                <img
                    ref={reverseFlipRef}
                    src={reverseFlip.src}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="pointer-events-none fixed z-40 rounded-[3px] object-contain shadow-[0_8px_28px_rgba(0,0,0,0.55)]"
                    style={{
                        left: reverseFlipRect.left,
                        top: reverseFlipRect.top,
                        width: reverseFlipRect.width,
                        height: reverseFlipRect.height,
                    }}
                />
            )}

            {/* Shortcuts Cheat Sheet Right Drawer (? key, 200ms slide-in / 160ms Esc slide-out) */}
            <RightDrawer
                open={isShortcutsDrawerOpen}
                onClose={closeAllDrawers}
                title="暗房快捷键速查"
                subtitle={`${shortcutPlatform === 'mac' ? 'macOS' : 'Windows'} · ${SHORTCUT_PRESETS[shortcutScheme]?.name || 'Lightroom 标准'}${shortcutsCustomized ? '（已自定义）' : ''}`}
                ariaLabel="快捷键速查抽屉"
                width={380}
            >
                <div className="space-y-4">
                    {[
                        {
                            section: '高频判片',
                            rows: [
                                [`${keys.keep} / ${keys.review} / ${keys.reject}`, '保留 / 待定 / 淘汰'],
                                ['← / →', '上一张 / 下一张（对比模式切换活动侧）'],
                                ['⇧← / ⇧→', '对比模式留左 / 留右'],
                                ['↑ / ↓', '对比模式切换候选帧'],
                                ['1 - 5 / 0', '打星 / 清除星级'],
                                [keyLabel('flag'), '切换旗标'],
                                [keyLabel('undo'), '撤销最近一次判定'],
                            ],
                        },
                        {
                            section: '视图与眼部检视',
                            rows: [
                                [keyLabel('grid'), '切换网格与单张'],
                                ['Enter / 双击', '从网格切入单张'],
                                [`${shortcutPlatform === 'mac' ? '⌘' : 'Ctrl'}+ / -`, '调节网格密度'],
                                [`${shortcutPlatform === 'mac' ? '⌘' : 'Ctrl'}\\`, '收起 / 展开侧边栏'],
                                ['Esc', '逐层返回：缩放 → 浮层 → 灯箱 → 对比 → 网格'],
                                [keyLabel('faceCycle'), '轮切聚焦合影人脸眼部'],
                                [keyLabel('faceBoxes'), '开关画面全部 AF 人脸对焦框'],
                                [keyLabel('zoom'), '1:1 原始像素放大 / 还原'],
                                [keyLabel('lightbox'), '打开 / 关闭全屏灯箱'],
                                [keyLabel('deepMatte'), '切换中性暗灰 / 纯黑遮幅'],
                                [keyLabel('compare'), '进入 / 退出双图对比'],
                                [`Shift / ${shortcutPlatform === 'mac' ? '⌘' : 'Ctrl'} 点击`, '区间连选 / 跳选批量判片'],
                                [keyLabel('shortcuts'), '打开 / 关闭本快捷键速查抽屉'],
                            ],
                        },
                    ].map((group) => (
                        <div key={group.section}>
                            <div className="section-title mb-2">{group.section}</div>
                            <div className="divide-y divide-app-border/60 rounded-[5px] border border-app-border bg-input px-3">
                                {group.rows.map(([k, desc]) => (
                                    <div key={desc} className="flex items-center justify-between gap-3 py-2 text-xs">
                                        <span className="text-app-text-secondary">{desc}</span>
                                        <kbd className="kbd-cap text-app-text">{k}</kbd>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </RightDrawer>
        </div>
    );
}
