import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    ChevronsUpDown,
    Columns2,
    Crown,
    Download,
    Expand,
    Eye,
    FileCode2,
    Flag,
    FolderOpen,
    Layers,
    Grid2X2,
    Image as ImageIcon,
    Search,
    Square,
    Play,
    RotateCcw,
    SlidersHorizontal,
    Sparkles,
    Star,
    Undo2,
    X,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import CompareView from './CompareView';
import VirtualFilmstrip from './VirtualFilmstrip';
import { buildBurstGroups, buildKeepBestBatchOverrides } from '../../shared/results/burst-groups';
import { photoUrl } from '../../shared/bridge/photo-url';
import { Bridge } from '../../shared/bridge/electron-bridge';
import { countDecisions, indexDecisions, orderPhotos, stackPhotos, buildXmpResults, resultMapFromScanResults, resolveVerdict, reviewBucket, keepBucket, VERDICTS } from '../../shared/results/photo-results';

function statusLabel(verdict) {
    if (verdict === VERDICTS.KEEP) return '保留';
    if (verdict === VERDICTS.REJECT) return '淘汰';
    if (verdict === VERDICTS.REVIEW) return '复核';
    if (verdict === VERDICTS.FAILED) return '失败';
    return '待检';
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
    if (score >= 50) return '复核';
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
    [VERDICTS.REVIEW]: { all: '全部复核', priority: '优先检查', underexposed: '仅偏暗', overexposed: '仅偏亮' },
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

function FaceRadar({ faces, src, imageSize, selected, onFocus }) {
    if (!faces.length) return null;
    return (
        <section className="panel-section">
            <div className="flex items-center justify-between">
                <h2 className="panel-label">眼部检查 · {faces.length} 人</h2>
                <span className="font-mono text-[10px] text-app-text-tertiary">
                    <kbd className="kbd-cap">F</kbd> 轮切聚焦
                </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
                {faces.map((face, index) => {
                    const box = face.bbox_norm;
                    const closed = face.eye_state === 'closed' || face.is_blink;
                    const open = !closed && face.eye_state === 'open';
                    const warning = closed || face.is_blur;
                    const active = selected === index;
                    const crop = face.image_b64;
                    return (
                        <button
                            key={index}
                            type="button"
                            onClick={() => onFocus(index)}
                            aria-pressed={active}
                            aria-label={`聚焦第 ${index + 1} 人，${closed ? '闭眼' : open ? '睁眼' : '待确认'}${face.is_blur ? '，失焦' : ''}`}
                            className={`group relative overflow-hidden rounded border text-left transition-all ${
                                active
                                    ? 'border-accent ring-1 ring-accent'
                                    : warning
                                        ? 'border-danger/60 hover:border-danger'
                                        : 'border-app-border hover:border-app-border-strong'
                            } bg-black`}
                        >
                            <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-black">
                                {crop ? (
                                    <img
                                        alt=""
                                        draggable={false}
                                        className="h-full w-full select-none object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                                        src={crop.startsWith('data:') ? crop : `data:image/jpeg;base64,${crop}`}
                                    />
                                ) : src && box?.w > 0 && box.h > 0 ? (
                                    <div
                                        className="w-full bg-no-repeat"
                                        style={{
                                            aspectRatio: imageSize?.width ? (box.w * imageSize.width) / (box.h * imageSize.height) : 1,
                                            backgroundImage: `url(${JSON.stringify(src)})`,
                                            backgroundSize: `${100 / box.w}% ${100 / box.h}%`,
                                            backgroundPosition: `${(100 * box.x) / (1 - box.w || 1)}% ${(100 * box.y) / (1 - box.h || 1)}%`,
                                        }}
                                    />
                                ) : (
                                    <span className="font-mono text-[10px] text-app-text-tertiary">NO CROP</span>
                                )}
                                <span
                                    className={`absolute left-1 top-1 rounded px-1 py-0.5 font-mono text-[9px] font-semibold leading-none ${
                                        closed
                                            ? 'bg-danger/90 text-black'
                                            : open
                                                ? 'bg-success/90 text-black'
                                                : 'bg-warning/90 text-black'
                                    }`}
                                >
                                    {closed ? '闭眼' : open ? '睁眼' : '待认'}
                                </span>
                                <span className="absolute right-1 top-1 rounded bg-black/75 px-1 py-0.5 font-mono text-[9px] leading-none text-white/80">
                                    #{index + 1}
                                </span>
                            </div>
                            <div className={`flex items-center justify-between bg-[#0B0B0F] px-1.5 py-1 font-mono text-[10px] tabular-nums ${warning ? 'text-danger' : 'text-app-text-secondary'}`}>
                                <span>FM {Number.isFinite(face.laplacian) ? Math.round(face.laplacian) : '—'}</span>
                                {face.is_blur && <span className="text-[9px] text-danger">失焦</span>}
                            </div>
                        </button>
                    );
                })}
            </div>
        </section>
    );
}

function PhotoView({ src, name, faces, zoom, onZoomChange, onStep, pending }) {
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [swipeDx, setSwipeDx] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const drag = useRef(null);
    const image = useRef(null);
    const [nativeScale, setNativeScale] = useState(1);
    const [failedSrc, setFailedSrc] = useState(null);

    useEffect(() => {
        setPan({ x: 0, y: 0 });
        setSwipeDx(0);
    }, [zoom?.photo, zoom?.index]);

    useEffect(() => {
        const element = image.current;
        if (!element || !src) return;
        const measure = () => {
            if (element.clientWidth && element.naturalWidth) {
                setNativeScale(element.naturalWidth / (element.clientWidth * window.devicePixelRatio));
            }
        };
        measure();
        const observer = window.ResizeObserver && new window.ResizeObserver(measure);
        observer?.observe(element);
        element.addEventListener('load', measure);
        return () => {
            observer?.disconnect();
            element.removeEventListener('load', measure);
        };
    }, [src]);

    const face = typeof zoom?.index === 'number' ? faces[zoom.index] : null;
    const scale = zoom ? (zoom.scale ?? (face ? 2.8 : nativeScale)) : 1;
    const isZoomed = Boolean(zoom);
    const box = face?.bbox_norm;
    const eye = face?.eye_center_norm;
    const focusX = zoom?.focusX ?? eye?.x ?? (box ? box.x + box.w / 2 : 0.5);
    const focusY = zoom?.focusY ?? eye?.y ?? (box ? box.y + box.h * 0.38 : 0.5);

    if (!src || failedSrc === src) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-app-text-tertiary">
                <span className="font-mono uppercase tracking-[0.14em]">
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
                photo: name,
                index: zoom?.index,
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
            className={`relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden bg-black ${
                isDragging ? 'cursor-grabbing' : isZoomed ? 'cursor-grab' : 'cursor-zoom-in'
            }`}
        >
            {isZoomed && (
                <>
                    <span className="pointer-events-none absolute left-3 top-3 z-10 h-4 w-4 border-l border-t border-accent/70" />
                    <span className="pointer-events-none absolute right-3 top-3 z-10 h-4 w-4 border-r border-t border-accent/70" />
                    <span className="pointer-events-none absolute bottom-3 left-3 z-10 h-4 w-4 border-b border-l border-accent/70" />
                    <span className="pointer-events-none absolute bottom-3 right-3 z-10 h-4 w-4 border-b border-r border-accent/70" />
                </>
            )}

            <img
                ref={image}
                onError={() => setFailedSrc(src)}
                src={src}
                alt={name}
                draggable={false}
                className="max-h-full max-w-full flex-none select-none"
                style={{
                    transition: isDragging ? 'none' : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                    transform,
                }}
            />

            {isZoomed && (
                <div className="pointer-events-none absolute left-4 top-3.5 z-10 flex items-center gap-2" role="status">
                    <span className="rounded border border-accent/40 bg-black/80 px-2.5 py-1 font-mono text-[11px] text-accent backdrop-blur">
                        {face ? `眼部聚焦 · ${zoom.index + 1}/${faces.length}` : '缩放'} · {zoom.scale == null ? '1:1' : `${scale.toFixed(1)}×`}
                    </span>
                    <span className="rounded border border-white/10 bg-black/75 px-2 py-1 font-mono text-[10px] text-white/75 backdrop-blur">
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
    selectedPhoto,
    onSelectPhoto,
    overrides,
    applyOverridesBatch,
    onStartScan,
    onCancelScan,
    scanProgress,
    isScanning,
    statusMessage,
    photoMetadata: metadata,
    photoMeta,
    setPhotoMeta,
    setPhotoRating,
    shortcutScheme = 'lightroom',
    previewPaths = {},
    projectLoaded,
}) {
    const [exportBusy, setExportBusy] = useState(false);
    const [exportMessage, setExportMessage] = useState('');
    const [exportOutputDir, setExportOutputDir] = useState('');
    const [xmpBusy, setXmpBusy] = useState(false);
    const [xmpMessage, setXmpMessage] = useState('');
    const [xmpOutputDir, setXmpOutputDir] = useState('');
    const [xmpPolicy, setXmpPolicy] = useState('keep');
    const [xmpOverwrite, setXmpOverwrite] = useState(false);
    const [sortMode, setSortMode] = useState('time');
    const [isLightboxOpen, setIsLightboxOpen] = useState(false);

    const [verdictFilter, setVerdictFilter] = useState('all');
    const [queueFilter, setQueueFilter] = useState('all');
    const [autoAdvance, setAutoAdvance] = useState(() => localStorage.getItem('visioncull-advance') !== 'off');
    useEffect(() => { localStorage.setItem('visioncull-advance', autoAdvance ? 'on' : 'off'); }, [autoAdvance]);
    const keys = shortcutScheme === 'kjl' ? shortcutKeys.kjl : shortcutKeys.lightroom;
    const [minRating, setMinRating] = useState(0);
    const [gridMode, setGridMode] = useState(false);
    const [query, setQuery] = useState('');
    const [flaggedOnly, setFlaggedOnly] = useState(false);
    const gridColumns = useRef(1);
    const [view, setZoom] = useState(null);
    const undoStack = useRef([]);
    const [undoCount, setUndoCount] = useState(0);
    const [stackMode, setStackMode] = useState(true);
    const [burstOnly, setBurstOnly] = useState(false);
    const [comparison, setComparison] = useState(null);
    const [notice, setNotice] = useState('');

    // Popovers (filter & export)
    const [openPopover, setOpenPopover] = useState(null); // 'filter' | 'export' | null
    const popoverContainerRef = useRef(null);

    // Multi-selection for batch actions (Shift / Cmd+Click on filmstrip)
    const [selectedMulti, setSelectedMulti] = useState(() => new Set());
    const lastAnchorRef = useRef(null);

    // Resizable splitters (right panel width & bottom filmstrip height)
    const [panelWidth, setPanelWidth] = useState(() => readStoredNumber('visioncull-panel-w', 292, 240, 420));
    const [filmstripHeight, setFilmstripHeight] = useState(() => readStoredNumber('visioncull-film-h', 88, 72, 152));
    const [draggingSplitter, setDraggingSplitter] = useState(null); // 'v' | 'h' | null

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

    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(''), 2300);
        return () => clearTimeout(timer);
    }, [notice]);

    const resultsByFile = useMemo(() => resultMapFromScanResults(scanResults), [scanResults]);
    const { groups, groupByFile, summary } = useMemo(
        () => buildBurstGroups(photos, resultsByFile),
        [photos, resultsByFile]
    );
    const metaFilter = (minRating || flaggedOnly) ? photoMeta : null;
    const ratedPhotos = useMemo(() => {
        const term = query.trim().toLowerCase();
        const types = config.fileTypes;
        if (!burstOnly && !metaFilter && !term && types.length === 3) return photos;
        return photos.filter((file) =>
            (!burstOnly || groupByFile.has(file)) &&
            (!flaggedOnly || metaFilter[file]?.flagged) &&
            (!minRating || (metaFilter[file]?.rating || 0) >= minRating) &&
            (!term || file.toLowerCase().includes(term)) &&
            types.includes(inferPhotoType(file).toLowerCase()));
    }, [photos, metaFilter, minRating, burstOnly, flaggedOnly, groupByFile, query, config.fileTypes]);

    // Avoid shuffling the queue under the cursor while timestamps are arriving.
    const sorted = useMemo(() => orderPhotos(ratedPhotos, resultsByFile,
        isScanning && sortMode === 'time' ? 'import' : sortMode), [ratedPhotos, resultsByFile, sortMode, isScanning]);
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
    const groupIndex = activeGroup?.files.indexOf(activePhoto) ?? -1;
    const stripStart = Math.max(0, Math.min(groupIndex - 4, (activeGroup?.size ?? 0) - 10));
    const selectedResult = activePhoto ? resultsByFile.get(activePhoto) : null;
    const faces = selectedResult?.faces || [];
    const zoom = view?.photo === activePhoto ? view : null;
    const focusFace = (index) => setZoom({ photo: activePhoto, index, scale: 2.8 });
    useEffect(() => {
        setZoom(null);
    }, [activePhoto]);

    const activeOverride = activePhoto ? overrides[activePhoto] : null;
    const activeMeta = photoMeta[activePhoto] || {};
    const activeVerdict = activePhoto ? resolveVerdict(activePhoto, resultsByFile, overrides) : VERDICTS.UNKNOWN;
    const displayScore = Number.isFinite(selectedResult?.score) ? Math.round(selectedResult.score) : null;
    const photoCount = photos.length || currentProject?.photoCount || 0;
    const progressPercent = getProjectProgress(photoCount, scanProgress);
    const rawSelected = config.fileTypes.includes('raw');
    const exiftoolReady = Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready);
    const hasSecondaryFilter = query || flaggedOnly || minRating > 0 || burstOnly || sortMode !== 'time' || config.fileTypes.length < 3;

    const [xmpTargetFiles, keepFiles, exposureCount] = useMemo(() => {
        if (openPopover !== 'export') return [[], [], 0];
        const targets = [];
        const kept = [];
        for (const file of photos) {
            const verdict = resolveVerdict(file, resultsByFile, overrides);
            if (verdict === VERDICTS.KEEP) kept.push(file);
            if (xmpPolicy === 'all' ? ['keep', 'review', 'reject'].includes(verdict) : verdict === xmpPolicy) targets.push(file);
        }
        const flagged = kept.filter(file => keepBucket(resultsByFile.get(file)) !== 'unflagged').length;
        return [targets, kept, flagged];
    }, [openPopover, photos, resultsByFile, overrides, xmpPolicy]);
    const keepTotalCount = keepFiles.length;

    const fileTypeOptions = [
        { key: 'raw', label: 'RAW' },
        { key: 'jpg', label: 'JPG' },
        { key: 'png', label: 'PNG' },
    ];

    const getPhotoSrc = useCallback(
        (photo, result) => {
            // RAW previews are temporary. Resolve the original through the local protocol after restart.
            const preview = previewPaths[photo] || (inferPhotoType(photo) === 'RAW' ? null : result?.previewPath);
            const path = preview || `${currentProject?.path}/${photo}`;
            return photoUrl(path);
        },
        [previewPaths, currentProject?.path]
    );

    const { names, representatives } = useMemo(() => stackMode && !gridMode && groups.length
        ? stackPhotos(orderedPhotos, positions, groupByFile)
        : { names: orderedPhotos, representatives: new Map() },
    [orderedPhotos, positions, groupByFile, groups, stackMode, gridMode]);
    const stripPositions = useMemo(() => names === orderedPhotos ? positions
        : new Map(names.map((name, i) => [name, i])), [positions, names, orderedPhotos]);
    const getItem = useCallback((fileName) => {
        const group = groupByFile.get(fileName);
        const src = getPhotoSrc(fileName, resultsByFile.get(fileName));
        return {
            fileName, previewSrc: src && src + '?thumb',
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            rating: photoMeta[fileName]?.rating || 0,
            flagged: photoMeta[fileName]?.flagged,
            stackSize: stackMode && !gridMode && group ? group.size : 1,
            isBestInGroup: group?.bestFileName === fileName,
            isLocked: overrides[fileName] != null,
        };
    }, [groupByFile, stackMode, gridMode, getPhotoSrc, resultsByFile, overrides, photoMeta]);

    useEffect(() => {
        // Changing filters must never leave hidden files selected for a batch edit.
        setSelectedMulti(prev => {
            if (!prev.size) return prev;
            const next = new Set([...prev].filter(file => stripPositions.has(file)));
            return next.size === prev.size ? prev : next;
        });
    }, [stripPositions]);

    const handleSelectFromFilmstrip = useCallback(
        (fileName, event) => {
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

    const resetFilters = () => {
        setMinRating(0);
        setQueueFilter('all');
        setBurstOnly(false);
        setFlaggedOnly(false);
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

    const openComparison = () => {
        const files = activeGroup?.files || orderedPhotos;
        if (!activePhoto || files.length < 2) return;
        setSelectedMulti(new Set());
        setNotice('');
        const left = activeGroup?.bestFileName || activePhoto;
        const right = left === activePhoto ? files[(files.indexOf(left) + 1) % files.length] : activePhoto;
        setIsLightboxOpen(false);
        setOpenPopover(null);
        setComparison({ left, right, files });
    };

    const comparisonGroup = useMemo(() => {
        if (!comparison || comparison.files.length <= 41) return comparison;
        const { files, right } = comparison;
        const index = files.indexOf(right);
        return {
            files: Array.from({ length: 41 }, (_, i) => files[(index + i - 20 + files.length) % files.length]),
        };
    }, [comparison]);

    const comparePhoto = (fileName) => {
        const result = resultsByFile.get(fileName);
        return {
            fileName,
            src: getPhotoSrc(fileName, result),
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            rating: photoMeta[fileName]?.rating,
            score: result?.score,
            reason: result?.reason,
            facesCount: result?.faces?.length,
            isBest: groupByFile.get(fileName)?.bestFileName === fileName,
        };
    };

    const activeSrc = activePhoto && getPhotoSrc(activePhoto, selectedResult);
    // Decode only immediate neighbours once navigation settles, never the whole strip.
    useEffect(() => {
        if (gridMode || comparison || activeIndex < 0) return;
        const images = [];
        const timer = setTimeout(() => {
            for (const i of [activeIndex + 1, activeIndex - 1]) {
                const name = orderedPhotos[i];
                if (!name || inferPhotoType(name) === 'RAW') continue;
                const img = new Image();
                img.decoding = 'async';
                img.src = getPhotoSrc(name, resultsByFile.get(name));
                img.decode().catch(() => {});
                images.push(img);
            }
        }, 120);
        return () => {
            clearTimeout(timer);
            for (const img of images) if (!img.complete) img.removeAttribute('src');
        };
    }, [activeIndex, orderedPhotos, resultsByFile, getPhotoSrc, gridMode, comparison]);
    const pendingPreview = !selectedResult && (isScanning || !projectLoaded);

    const toggleFileType = (key) => {
        const fileTypes = config.fileTypes.includes(key)
            ? config.fileTypes.filter((value) => value !== key)
            : [...config.fileTypes, key];
        if (fileTypes.length) onConfigChange({ ...config, fileTypes });
    };

    const handleStart = () => {
        if (!currentProject) return;
        // Format chips narrow the review queue. An analysis always covers the project.
        onStartScan(currentProject.path, config.scoreRange.max, ['raw', 'jpg', 'png'], null);
    };

    const replaceOverride = (fileName, value) => applyOverridesBatch({ [fileName]: value });

    const recordEdit = (entry) => {
        undoStack.current.push(entry);
        if (undoStack.current.length > 50) undoStack.current.shift();
        setUndoCount(undoStack.current.length);
    };

    const applyChanges = (changes) => {
        if (!changes.length) return;
        recordEdit({ type: 'batch', changes });
        applyOverridesBatch(Object.fromEntries(changes.map(({ fileName, nextOverride }) => [fileName, nextOverride])));
    };

    const applyVerdictToSelection = (verdict) => {
        const targets = [...selectedMulti].filter(file => stripPositions.has(file));
        if (!targets.length) return;
        const changes = [];
        for (const fileName of targets) {
            const prevOverride = overrides[fileName];
            if ((prevOverride?.verdict ?? prevOverride) === verdict) continue;
            const nextOverride = typeof prevOverride === 'object' ? { ...prevOverride, verdict } : verdict;
            changes.push({ fileName, prevOverride, nextOverride });
        }
        applyChanges(changes);
        setNotice(`已将选中的 ${targets.length} 张照片设为「${statusLabel(verdict)}」，可 ⌘Z 撤销`);
        setSelectedMulti(new Set());
    };

    const keepBest = (targets) => {
        const { changedFiles, keptCount, rejectedCount, skippedLockedCount, skippedGroupCount } = buildKeepBestBatchOverrides(targets, overrides);
        const conflicts = skippedGroupCount ? `，另跳过 ${skippedGroupCount} 组推荐帧已被人工改判的连拍` : '';
        if (targets === groups && changedFiles.length &&
            !window.confirm(`对全部 ${targets.length} 个连拍组生效（含筛选之外的照片）。将保留 ${keptCount} 张、淘汰 ${rejectedCount} 张，跳过 ${skippedLockedCount} 张已锁定照片${conflicts}。继续吗？`)) return;
        applyChanges(changedFiles);
        setNotice(
            `已保留 ${keptCount} 张最佳、淘汰 ${rejectedCount} 张重复，跳过 ${skippedLockedCount} 张人工锁定${conflicts}${changedFiles.length ? ' · ⌘Z 撤销' : ''}`
        );
    };

    const pickPair = (keep, reject) => {
        const changes = [];
        for (const [fileName, verdict] of [
            [keep, VERDICTS.KEEP],
            [reject, VERDICTS.REJECT],
        ]) {
            const prevOverride = overrides[fileName];
            if ((prevOverride?.verdict ?? prevOverride) === verdict) continue;
            const nextOverride = typeof prevOverride === 'object' ? { ...prevOverride, verdict } : verdict;
            changes.push({ fileName, prevOverride, nextOverride });
        }
        applyChanges(changes);
        if (changes.length) setNotice(`已保留 ${keep}，淘汰 ${reject} · ⌘Z 撤销`);
    };

    const ratePhoto = (rating) => {
        if (!activePhoto || activeMeta.rating === rating) return;
        recordEdit({ type: 'rating', fileName: activePhoto, rating: activeMeta.rating });
        setPhotoRating(activePhoto, rating);
        if (rating < minRating) selectRelative(activeIndex + 1 < orderedPhotos.length ? 1 : -1);
    };

    const setVerdict = (fileName, verdict) => {
        const prevOverride = overrides[fileName];
        const previous = typeof prevOverride === 'string' ? prevOverride : prevOverride?.verdict;
        if (previous !== verdict) {
            recordEdit({ type: 'verdict', fileName, prevOverride });
            const details = typeof prevOverride === 'object' ? prevOverride : {};
            replaceOverride(fileName, verdict ? { ...details, verdict } : undefined);
        }
        if (comparison) return;
        const nextVerdict = verdict || resolveVerdict(fileName, resultsByFile);
        const leavesFilter = (verdictFilter !== 'all' && nextVerdict !== verdictFilter)
            || (queues && queueFilter !== 'all'
                && bucketFor(resultsByFile.get(fileName), verdict) !== queueFilter);
        if ((autoAdvance && verdict) || leavesFilter) {
            const next = orderedPhotos[activeIndex + 1] || (leavesFilter && orderedPhotos[activeIndex - 1]);
            if (next) { lastAnchorRef.current = null; onSelectPhoto(next); }
        }
    };

    const undoEdit = () => {
        const entry = undoStack.current.pop();
        setUndoCount(undoStack.current.length);
        if (!entry) return;
        if (entry.type === 'batch') {
            applyOverridesBatch(Object.fromEntries(entry.changes.map(({ fileName, prevOverride }) => [fileName, prevOverride])));
            setNotice(`已撤销 ${entry.changes.length} 张照片的判定`);
            return;
        }
        if (entry.type === 'flag') {
            setPhotoMeta(prev => ({ ...prev, [entry.fileName]: { ...prev[entry.fileName], flagged: entry.flagged } }));
            if (!entry.flagged) setFlaggedOnly(false);
            onSelectPhoto(entry.fileName);
            return;
        }
        const { fileName, prevOverride } = entry;
        let verdict = resolveVerdict(fileName, resultsByFile, overrides);
        let rating = photoMeta[fileName]?.rating;
        if (entry.type === 'rating') {
            rating = entry.rating;
            if (rating === undefined) {
                setPhotoMeta((prev) => {
                    const meta = { ...prev[fileName] };
                    delete meta.rating;
                    return { ...prev, [fileName]: meta };
                });
            } else {
                setPhotoRating(fileName, rating);
            }
        } else {
            replaceOverride(fileName, prevOverride);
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
        recordEdit({ type: 'flag', fileName, flagged: photoMeta[fileName]?.flagged });
        setPhotoMeta((prev) => ({
            ...prev,
            [fileName]: { ...prev[fileName], [key]: !prev[fileName]?.[key] },
        }));
    };

    const selectRelative = (direction) => {
        if (activeIndex < 0) return;
        lastAnchorRef.current = null;
        if (selectedMulti.size) setSelectedMulti(new Set());
        const nextIndex = Math.max(0, Math.min(orderedPhotos.length - 1, activeIndex + direction));
        onSelectPhoto(orderedPhotos[nextIndex]);
    };

    useEffect(() => {
        if (!activePhoto) setIsLightboxOpen(false);
        else if (activePhoto !== selectedPhoto) onSelectPhoto(activePhoto);
    }, [activePhoto, selectedPhoto, onSelectPhoto, activeIndex]);

    // Splitter drag handlers
    const startVerticalSplit = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startX = event.clientX;
        const startW = panelWidth;
        setDraggingSplitter('v');
        const onMove = (e) => {
            const nextW = Math.max(240, Math.min(420, Math.round(startW - (e.clientX - startX))));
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
            const nextH = Math.max(72, Math.min(152, Math.round(startH - (e.clientY - startY))));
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

    const onKeyDown = useEffectEvent((event) => {
        const { target, key, ctrlKey, metaKey, altKey } = event;
        if (openPopover) {
            if (key === 'Escape') {
                event.preventDefault();
                setOpenPopover(null);
                popoverContainerRef.current?.querySelector('[aria-expanded=true]')?.focus();
            }
            return;
        }
        if (target?.closest?.('select') && key === 'Escape') target.blur();
        if (
            event.defaultPrevented ||
            event.isComposing ||
            target?.isContentEditable ||
            target?.closest?.('input, textarea, select') ||
            altKey
        ) return;
        const letter = key.toLowerCase();
        if (ctrlKey || metaKey) {
            if (letter === 'z' && !event.shiftKey && undoStack.current.length) {
                event.preventDefault();
                if (!event.repeat) undoEdit();
            }
            return;
        }
        if (comparison) return;
        if (letter === 'g' && !isLightboxOpen) {
            event.preventDefault();
            if (!event.repeat) setGridMode(value => !value);
            return;
        }
        if (!activePhoto) return;
        if (letter === 'c') {
            event.preventDefault();
            if (!event.repeat) openComparison();
            return;
        }
        const verdict = Object.keys(keys).find((value) => keys[value] === key.toUpperCase());
        if (verdict) {
            event.preventDefault();
            if (!event.repeat) {
                if (selectedMulti.size > 1) applyVerdictToSelection(verdict);
                else setVerdict(activePhoto, verdict);
            }
        } else if (/^[0-5]$/.test(key)) {
            event.preventDefault();
            if (!event.repeat) ratePhoto(Number(key));
        } else if (letter === 'b') {
            event.preventDefault();
            if (!event.repeat) togglePhotoMeta(activePhoto, 'flagged');
        } else if (letter === 'f' && faces.length) {
            if (!isLightboxOpen) setGridMode(false);
            event.preventDefault();
            if (!event.repeat) focusFace(((zoom?.index ?? -1) + 1) % faces.length);
        } else if (letter === 'z') {
            if (!isLightboxOpen) setGridMode(false);
            event.preventDefault();
            if (!event.repeat) setZoom(zoom ? null : { photo: activePhoto });
        } else if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(key)) {
            event.preventDefault();
            const stride = gridMode && !isLightboxOpen && ['ArrowUp', 'ArrowDown'].includes(key) ? gridColumns.current : 1;
            selectRelative(key === 'ArrowRight' || key === 'ArrowDown' ? stride : -stride);
        } else if ((key === ' ' || key === 'Enter') && (!target?.closest?.('button, a[href], [role="button"]') || target.closest('.filmstrip-item'))) {
            event.preventDefault();
            if (!event.repeat) {
                if (key === 'Enter' && gridMode && !isLightboxOpen) setGridMode(false);
                else setIsLightboxOpen((open) => !open);
            }
        } else if (key === 'Escape') {
            if (zoom) {
                event.preventDefault();
                setZoom(null);
            } else if (isLightboxOpen) {
                event.preventDefault();
                setIsLightboxOpen(false);
            } else if (selectedMulti.size > 0) {
                event.preventDefault();
                setSelectedMulti(new Set());
            } else if (gridMode) setGridMode(false);
        }
    });

    useEffect(() => {
        const listener = (event) => onKeyDown(event);
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
    }, []);

    const handleExport = async () => {
        if (!currentProject || exportBusy) return;
        setExportBusy(true);
        setExportMessage('');
        setExportOutputDir('');
        try {

            if (keepFiles.length === 0) {
                setExportMessage('没有可导出的保留照片');
                return;
            }
            let outputDir = '';
            if (config.defaultExportStrategy === 'manual') {
                const selectedDir = await Bridge.selectExportDirectory();
                if (!selectedDir?.success || !selectedDir.path) {
                    setExportMessage('已取消导出');
                    return;
                }
                outputDir = selectedDir.path;
            }
            const res = await Bridge.copyFiles(currentProject.path, keepFiles, {
                strategy: config.defaultExportStrategy || 'source-nearby',
                outputDir,
            });
            if (!res.success) {
                setExportMessage('导出失败');
                return;
            }
            setExportOutputDir(res.outputDir || '');
            const skippedText = res.skipped?.length ? `，跳过 ${res.skipped.length} 张已存在` : '';
            const failedText = res.failed?.length ? `，失败 ${res.failed.length} 张` : '';
            setExportMessage(`已导出 ${res.copied || 0} 张${skippedText}${failedText}`);
        } catch {
            setExportMessage('导出失败');
        } finally {
            setExportBusy(false);
        }
    };

    const handleCreateXmp = async () => {
        if (!currentProject || xmpBusy) return;
        setXmpBusy(true);
        setXmpMessage('');
        setXmpOutputDir('');
        try {
            if (xmpTargetFiles.length === 0) {
                setXmpMessage('没有可写入 XMP 的筛选结果');
                return;
            }


            const xmpResults = buildXmpResults(xmpTargetFiles, resultsByFile, overrides, photoMeta)
                .map(({ fileName, verdict, score, rating, tags, reason }) => ({ fileName, verdict, score, rating, tags, reason }));
            const res = await Bridge.createXmp(currentProject.path, xmpResults, xmpOverwrite);
            if (!res?.success) {
                setXmpMessage('XMP 写入失败');
                return;
            }

            const mergedText = res.merged ? `（无损合并 ${res.merged} 个）` : '';
            const conflictText = (res.skipped ? `，跳过 ${res.skipped} 个已有文件` : '')
                + (res.deduped ? `，合并 ${res.deduped} 个同名项` : '');
            const failedText = res.failed?.length ? `，失败 ${res.failed.length} 个` : '';
            setXmpOutputDir(res.outputDir || currentProject.path);
            setXmpMessage(`已写入 ${res.created || 0} 个 XMP${mergedText}${conflictText}${failedText}`);
        } catch {
            setXmpMessage('XMP 写入失败');
        } finally {
            setXmpBusy(false);
        }
    };

    const openPath = async (targetPath) => {
        if (!targetPath) return;
        await Bridge.openFilePath(targetPath);
    };

    if (!currentProject) {
        return (
            <div className="flex h-full items-center justify-center bg-page p-6">
                <div className="relative flex max-w-md flex-col items-center rounded-lg border border-dashed border-app-border-strong bg-card/70 px-10 py-10 text-center">
                    <span className="absolute left-2 top-2 h-3 w-3 border-l border-t border-accent/60" />
                    <span className="absolute right-2 top-2 h-3 w-3 border-r border-t border-accent/60" />
                    <span className="absolute bottom-2 left-2 h-3 w-3 border-b border-l border-accent/60" />
                    <span className="absolute bottom-2 right-2 h-3 w-3 border-b border-r border-accent/60" />
                    <FolderOpen className="h-8 w-8 text-accent" strokeWidth={1.6} />
                    <div className="mt-3 text-base font-semibold text-app-text">拖入照片文件夹即可开始选片</div>
                    <div className="mt-1.5 text-xs text-app-text-secondary">
                        支持直接从 Finder 拖拽文件夹到窗口任意位置，或点击下方选择目录
                    </div>
                    {onImportFolder && (
                        <button type="button" className="btn-primary mt-5" onClick={onImportFolder}>
                            <FolderOpen className="h-3.5 w-3.5" />
                            选择照片文件夹
                        </button>
                    )}
                </div>
            </div>
        );
    }

    const thumbs = names.length > 0 && (
        <VirtualFilmstrip
            names={names}
            getItem={getItem}
            grid={gridMode}
            gridColumns={gridColumns}
            activeIndex={stripPositions.get(representatives.get(activeGroup) || activePhoto) ?? -1}
            selectedFiles={selectedMulti}
            onSelectFile={handleSelectFromFilmstrip}
            onOpen={name => { onSelectPhoto(name); setGridMode(false); }}
            itemWidth={Math.round(filmstripHeight * 1.35)}
            height={filmstripHeight - 2}
        />
    );
    const chooseVerdict = verdict => selectedMulti.size > 1 ? applyVerdictToSelection(verdict) : setVerdict(activePhoto, verdict);
    const filterTabs = [
        { key: 'all', label: '全部', count: stats.total, dot: null },
        { key: VERDICTS.KEEP, label: '保留', count: stats.keep, dot: 'bg-success' },
        { key: VERDICTS.REVIEW, label: '复核', count: stats.review, dot: 'bg-warning' },
        { key: VERDICTS.REJECT, label: '淘汰', count: stats.reject, dot: 'bg-danger' },
        ...(failedOnlyCount > 0 || verdictFilter === 'failed' ? [{ key: VERDICTS.FAILED, label: '失败', count: failedOnlyCount, dot: 'bg-app-text-tertiary' }] : []),
        ...(unknownCount > 0 || verdictFilter === 'unknown' ? [{ key: VERDICTS.UNKNOWN, label: '待检', count: unknownCount, dot: 'bg-app-text-tertiary' }] : []),
    ];

    return (
        <div className="culling-shell">
            <div ref={popoverContainerRef} className="culling-topbar relative z-30">
                {/* Project switcher */}
                <div className="project-switch relative flex w-[148px] shrink-0 items-center gap-1.5 rounded-md border border-app-border bg-white/[0.03] px-2 py-1 hover:border-app-border-strong">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-white/75" />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-white">{currentProject.name}</span>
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

                {/* Integrated 4-state segmented filter */}
                <div
                    role="group"
                    aria-label="按判定筛选"
                    className="verdict-tabs flex shrink-0 items-center rounded-md border border-app-border bg-input p-0.5"
                >
                    {filterTabs.map((tab) => {
                        const active = verdictFilter === tab.key;
                        return (
                            <button
                                key={tab.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => { setVerdictFilter(tab.key); setQueueFilter('all'); }}
                                className={`inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 text-[11px] font-medium transition-colors ${
                                    active
                                        ? 'bg-white/[0.11] text-white'
                                        : 'text-app-text-secondary hover:text-white'
                                }`}
                            >
                                {tab.dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tab.dot}`} />}
                                <span>{tab.label}</span>
                                <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">{tab.count}</span>
                            </button>
                        );
                    })}
                </div>

                {/* High-frequency burst & compare tools (responsive to avoid crowding) */}
                <div className="view-tools flex shrink-0 items-center gap-1.5">
                    <button
                        type="button"
                        aria-pressed={gridMode}
                        title="切换网格与单张 (G)"
                        className={`toolbar-chip ${gridMode ? 'toolbar-chip-active' : ''}`}
                        onClick={() => { setComparison(null); setGridMode(!gridMode); }}
                    >
                        {gridMode ? <ImageIcon size={14} /> : <Grid2X2 size={14} />}
                        {gridMode ? '单张' : '网格'}
                    </button>
                    <button type="button"
                        disabled={gridMode || !!comparison}
                        aria-pressed={stackMode && !gridMode}
                        onClick={() => setStackMode(!stackMode)}
                        className={`toolbar-chip ${stackMode && !gridMode ? 'toolbar-chip-active' : ''}`}
                        title="折叠连拍堆叠"
                    >
                        <Layers className="h-3 w-3" />
                        堆叠
                        {summary.groupCount > 0 && (
                            <span className="font-mono text-[10px] tabular-nums opacity-80">{summary.groupCount}</span>
                        )}
                    </button>

                    <button
                        type="button"
                        disabled={!activePhoto || orderedPhotos.length < 2}
                        onClick={comparison ? () => setComparison(null) : openComparison}
                        className={`toolbar-chip ${comparison ? 'toolbar-chip-active' : ''}`}
                        title="双图同步对比 (C)"
                    >
                        <Columns2 className="h-3 w-3" />
                        {comparison ? '退出' : '对比'}
                        <kbd className="kbd-cap">C</kbd>
                    </button>

                    {summary.reducibleCount > 0 && (
                        <button
                            type="button"
                            className="toolbar-chip border-amber-400/35 bg-amber-400/10 text-amber-300 hover:border-amber-400/60"
                            disabled={isScanning}
                            title="处理所有连拍组：保留组内最佳、淘汰同组其余，跳过已有人工判定"
                            onClick={() => keepBest(groups)}
                        >
                            <Sparkles className="h-3 w-3" />
                            全项目留最佳
                        </button>
                    )}
                </div>

                {/* Right compact controls */}
                <div className="command-end ml-auto flex shrink-0 items-center gap-1.5">
                    {rawSelected && !exiftoolReady && (
                        <span className="status-pill status-pill-warning font-mono text-[10px]" title="未检测到 ExifTool，RAW 预览降级">
                            RAW 降级
                        </span>
                    )}

                    {/* Scan trigger with inline progress */}
                    <button
                        type="button"
                        onClick={isScanning ? onCancelScan : handleStart}
                        disabled={!projectLoaded || !photos.length}
                        className="relative inline-flex h-7 shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-md border border-white/15 bg-white/[0.06] px-2.5 text-[11px] font-medium text-white transition hover:border-white/30 hover:bg-white/[0.11] disabled:opacity-55"
                        title={statusMessage || '启动本地 AI 后台质检'}
                    >
                        {isScanning && (
                            <span
                                className="pointer-events-none absolute inset-y-0 left-0 bg-accent/25 transition-all"
                                style={{ width: `${progressPercent}%` }}
                            />
                        )}
                        {isScanning ? <Square size={11} className="relative fill-current text-accent" /> : <Play className="relative h-3 w-3 fill-current text-accent" />}
                        <span className="relative font-mono tabular-nums">
                            {isScanning ? `停止 · ${progressPercent}%` : scanResults.length ? '重新质检' : '开始质检'}
                        </span>
                    </button>

                    {/* Filter & Threshold Popover trigger */}
                    <div className="relative">
                        <button
                            type="button"
                            aria-expanded={openPopover === 'filter'}
                            onClick={() => setOpenPopover((prev) => (prev === 'filter' ? null : 'filter'))}
                            className={`toolbar-chip relative ${openPopover === 'filter' ? 'toolbar-chip-active' : ''}`}
                        >
                            <SlidersHorizontal className="h-3 w-3" />
                            筛选
                            {hasSecondaryFilter && (
                                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                            )}
                        </button>

                        {openPopover === 'filter' && (
                            <div className="popover-panel absolute right-0 top-9 z-40 w-[280px] space-y-3">
                                <div className="flex items-center justify-between border-b border-app-border pb-2">
                                    <span className="panel-label">筛选与排序</span>
                                    <button
                                        type="button"
                                        className="text-[11px] text-accent hover:underline"
                                        onClick={resetFilters}
                                    >
                                        重置筛选
                                    </button>
                                </div>

                                <div>
                                    <label className="relative mb-3 block">
                                        <Search size={14} className="absolute left-2.5 top-2 text-app-text-tertiary" />
                                        <input type="search" autoFocus aria-label="搜索照片文件名" className="input-field pl-8" placeholder="搜索照片文件名" value={query}
                                            onChange={event => setQuery(event.target.value)}
                                            onKeyDown={event => { if (event.key === 'Enter') setOpenPopover(null); }} />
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
                                                    className={`toolbar-chip flex-1 justify-center ${active ? 'toolbar-chip-active' : ''}`}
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
                                            aria-label="照片排序" value={sortMode}
                                            onChange={(event) => setSortMode(event.target.value)}
                                        >
                                            <option value="time">拍摄顺序</option>
                                            <option value="name">文件名</option>
                                        </select>
                                    </div>
                                </div>

                                <div>
                                    <div className="flex items-center justify-between">
                                        <span className="field-label mb-0">下次全项目质检 · 清晰度阈值</span>
                                        <span className="font-mono text-[11px] tabular-nums text-accent">{config.scoreRange.max}</span>
                                    </div>
                                    <input
                                        type="range" aria-label="清晰度阈值"
                                        min="60"
                                        max="500"
                                        step="10"
                                        className="mt-1.5 w-full accent-[#38BDF8]"
                                        value={config.scoreRange.max}
                                        onChange={(event) =>
                                            onConfigChange({
                                                ...config,
                                                scoreRange: { ...config.scoreRange, max: Number(event.target.value) || 200 },
                                            })
                                        }
                                    />
                                </div>

                                <div className="space-y-2 border-t border-app-border pt-2">
                                    <label className="flex cursor-pointer items-center justify-between text-xs text-app-text-secondary">
                                        <span>仅看旗标照片</span>
                                        <button type="button" aria-label="仅看旗标照片" aria-pressed={flaggedOnly}
                                            onClick={() => setFlaggedOnly(!flaggedOnly)} className={`switch ${flaggedOnly ? 'switch-on' : ''}`}><span /></button>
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
                                    <label className="flex cursor-pointer items-center justify-between text-xs text-app-text-secondary">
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
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Export & XMP Popover trigger */}
                    <div className="relative">
                        <button
                            type="button"
                            aria-expanded={openPopover === 'export'}
                            onClick={() => setOpenPopover((prev) => (prev === 'export' ? null : 'export'))}
                            className={`btn-primary h-7 px-3 text-[11px] ${openPopover === 'export' ? 'ring-1 ring-white/40' : ''}`}
                        >
                            <Download className="h-3 w-3" />
                            导出
                        </button>

                        {openPopover === 'export' && (
                            <div className="popover-panel absolute right-0 top-9 z-40 w-[300px] space-y-3">
                                <div className="border-b border-app-border pb-2">
                                    <span className="panel-label">导出整个项目 · 不受当前筛选限制</span>
                                </div>

                                {/* Lossless XMP section */}
                                <div className="space-y-2 rounded-md border border-app-border bg-card-soft/60 p-2.5">
                                    <div className="flex items-center justify-between">
                                        <span className="flex items-center gap-1.5 text-xs font-semibold text-app-text">
                                            <FileCode2 className="h-3.5 w-3.5 text-accent" />
                                            无损 XMP 伴随文件
                                        </span>
                                        <span className="font-mono text-[11px] tabular-nums text-app-text-secondary">
                                            {xmpTargetFiles.length} 张
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <select
                                            aria-label="项目 XMP 导出范围"
                                            className="xmp-select flex-1"
                                            value={xmpPolicy}
                                            onChange={(event) => setXmpPolicy(event.target.value)}
                                        >
                                            <option value="keep">仅保留照片</option>
                                            <option value="review">仅复核照片</option>
                                            <option value="reject">仅淘汰照片</option>
                                            <option value="all">全部已判定</option>
                                        </select>
                                        <button
                                            type="button"
                                            className={`toolbar-chip ${xmpOverwrite ? 'toolbar-chip-active' : ''}`}
                                            aria-pressed={xmpOverwrite}
                                            onClick={() => setXmpOverwrite((value) => !value)}
                                            title="合并保留既有 Lightroom 修图参数"
                                        >
                                            {xmpOverwrite ? '合并已有' : '跳过已有'}
                                        </button>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn-secondary w-full"
                                        onClick={handleCreateXmp}
                                        disabled={xmpBusy || !xmpTargetFiles.length}
                                    >
                                        {xmpBusy ? '写入中...' : `写入 XMP · ${xmpOverwrite ? '合并已有文件' : '跳过已有文件'}`}
                                    </button>
                                    {xmpMessage && (
                                        <div role="status" className={`flex items-center justify-between text-xs ${/失败|取消/.test(xmpMessage) ? 'text-warning' : 'text-success'}`}>
                                            <span>{xmpMessage}</span>
                                            {xmpOutputDir && (
                                                <button type="button" className="notice-action ml-2 shrink-0" onClick={() => openPath(xmpOutputDir)}>
                                                    打开
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Folder copy section */}
                                <div className="space-y-2 rounded-md border border-app-border bg-card-soft/60 p-2.5">
                                    <div className="flex items-center justify-between">
                                        <span className="flex items-center gap-1.5 text-xs font-semibold text-app-text">
                                            <Download className="h-3.5 w-3.5 text-success" />
                                            复制保留照片到文件夹
                                        </span>
                                        <span className="font-mono text-[11px] tabular-nums text-success">
                                            {keepTotalCount} 张
                                        </span>
                                    </div>
                                    {exposureCount > 0 && (
                                        <p className="text-xs text-warning">含 {exposureCount} 张有曝光提示的照片，可在「保留」中按明暗筛选。</p>
                                    )}
                                    <button
                                        type="button"
                                        className="btn-primary w-full"
                                        onClick={handleExport}
                                        disabled={exportBusy || !keepTotalCount}
                                    >
                                        {exportBusy ? '导出中...' : `导出 ${keepTotalCount} 张保留照片`}
                                    </button>
                                    {exportMessage && (
                                        <div role="status" className={`flex items-center justify-between text-xs ${/失败|取消/.test(exportMessage) ? 'text-warning' : 'text-success'}`}>
                                            <span>{exportMessage}</span>
                                            {exportOutputDir && (
                                                <button type="button" className="notice-action ml-2 shrink-0" onClick={() => openPath(exportOutputDir)}>
                                                    打开
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {queues && !comparison && (
                <div role="group" aria-label={verdictFilter === VERDICTS.KEEP ? '按曝光提示筛选' : '按复核原因筛选'} className="mt-1.5 flex shrink-0 items-center gap-1.5 px-2 text-xs text-app-text-secondary">
                    {Object.entries(queueLabels[verdictFilter]).map(([key, label]) => (
                        <button key={key} type="button" aria-pressed={queueFilter === key}
                            onClick={() => setQueueFilter(key)}
                            className={`toolbar-chip ${queueFilter === key ? 'toolbar-chip-active' : ''}`}>
                            {label} <span className="tabular-nums">{queues[key].length}</span>
                        </button>
                    ))}
                    <span className="ml-2 truncate">
                        {verdictFilter === VERDICTS.KEEP
                            ? '带曝光提示的照片也会随保留原片导出'
                            : '优先检查包含对焦、眼态、手动复核和检测不完整的照片'}
                    </span>
                </div>
            )}

            {(hasSecondaryFilter || (!isScanning && /错误|失败|中断/.test(statusMessage))) && (
                <div className="mt-1.5 flex shrink-0 items-center gap-3 px-2 text-xs text-app-text-secondary" role="status">
                    {hasSecondaryFilter && <>
                        <span className="min-w-0 truncate">{[query && `文件名含「${query}」`, flaggedOnly && '仅旗标', minRating > 0 && `${minRating} 星及以上`, burstOnly && '仅连拍', config.fileTypes.length < 3 && config.fileTypes.join(' / ').toUpperCase(), sortMode === 'name' && '按文件名排序'].filter(Boolean).join(' · ')}　{orderedPhotos.length} 张</span>
                        <button className="shrink-0 text-accent" onClick={resetFilters}>重置筛选</button>
                    </>}
                    {!isScanning && /错误|失败|中断/.test(statusMessage) && <span className="truncate text-warning">{statusMessage}</span>}
                </div>
            )}

            {/* Multi-select batch action floating bar */}
            {selectedMulti.size > 1 && !comparison && (
                <div style={{ bottom: gridMode ? 16 : filmstripHeight + 20 }} className="fixed left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-md border border-accent/50 bg-card px-3 py-1.5 text-xs shadow-2xl backdrop-blur-md">
                    <span className="font-mono text-[11px] font-semibold text-accent tabular-nums">
                        已选中 {selectedMulti.size} 张
                    </span>
                    <div className="h-3.5 w-px bg-app-border" />
                    <button type="button" className="toolbar-chip border-success/40 text-success hover:bg-success/15" onClick={() => applyVerdictToSelection(VERDICTS.KEEP)}>
                        批量保留
                    </button>
                    <button type="button" className="toolbar-chip border-warning/40 text-warning hover:bg-warning/15" onClick={() => applyVerdictToSelection(VERDICTS.REVIEW)}>
                        批量复核
                    </button>
                    <button type="button" className="toolbar-chip border-danger/40 text-danger hover:bg-danger/15" onClick={() => applyVerdictToSelection(VERDICTS.REJECT)}>
                        批量淘汰
                    </button>
                    <button type="button" className="icon-button h-6 w-6" title="取消多选 (Esc)" onClick={() => setSelectedMulti(new Set())}>
                        <X className="h-3 w-3" />
                    </button>
                </div>
            )}

            {/* Floating toast notice */}
            {notice && (
                <div role="status" className="notice-pill pointer-events-none fixed top-1 left-1/2 z-50 max-w-[60vw] -translate-x-1/2 truncate animate-fade-in">
                    {notice}
                </div>
            )}

            {/* Main workspace: CompareView OR Resizable (Stage + Right Inspector) */}
            {comparison ? (
                <div className="mt-2 min-h-0 flex-1 overflow-hidden rounded-md border border-app-border">
                    <CompareView
                        leftPhoto={comparePhoto(comparison.left)}
                        rightPhoto={comparePhoto(comparison.right)}
                        groupInfo={comparisonGroup}
                        shortcutHints={keys}
                        suspended={Boolean(openPopover)}
                        onSetVerdict={setVerdict}
                        onPickLeft={() => pickPair(comparison.left, comparison.right)}
                        onPickRight={() => pickPair(comparison.right, comparison.left)}
                        onSwap={() => setComparison({ ...comparison, left: comparison.right, right: comparison.left })}
                        onSelectRightFile={(right) => setComparison({ ...comparison, right })}
                        onClose={() => setComparison(null)}
                    />
                </div>
            ) : (
                <div className="mt-2 flex min-h-0 flex-1 overflow-hidden">
                    {/* Pure-black main stage */}
                    <main className="preview-stage group">
                        {activePhoto && gridMode ? thumbs : activePhoto ? (
                            <>
                                <button
                                    type="button"
                                    className="preview-step preview-step-left opacity-0 group-hover:opacity-100"
                                    onClick={() => selectRelative(-1)}
                                    disabled={activeIndex <= 0}
                                    aria-label="上一张"
                                >
                                    <ChevronLeft className="h-4 w-4" />
                                </button>

                                <PhotoView
                                    key={activePhoto}
                                    name={activePhoto}
                                    src={activeSrc}
                                    pending={pendingPreview}
                                    faces={faces}
                                    zoom={zoom}
                                    onZoomChange={setZoom}
                                    onStep={selectRelative}
                                />

                                <button
                                    type="button"
                                    className="preview-step preview-step-right opacity-0 group-hover:opacity-100"
                                    onClick={() => selectRelative(1)}
                                    disabled={activeIndex >= orderedPhotos.length - 1}
                                    aria-label="下一张"
                                >
                                    <ChevronRight className="h-4 w-4" />
                                </button>

                                {!zoom && (
                                    <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 font-mono text-[10px] text-white/85">
                                        <span className="rounded border border-white/10 bg-black/70 px-2 py-0.5 tabular-nums backdrop-blur">
                                            {activeIndex + 1} / {orderedPhotos.length}
                                        </span>
                                        <span className="rounded border border-white/10 bg-black/70 px-1.5 py-0.5 backdrop-blur">
                                            {inferPhotoType(activePhoto)}
                                        </span>
                                        {activeGroup && (
                                            <span className="rounded border border-amber-400/35 bg-black/75 px-1.5 py-0.5 text-amber-300 backdrop-blur">
                                                连拍 {groupIndex + 1}/{activeGroup.size}
                                            </span>
                                        )}
                                    </div>
                                )}

                                <div className="absolute bottom-3 right-3 flex items-center gap-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                                    <button type="button" className="dark-icon-button" aria-label="切换原始像素" title="原始像素 / 适应窗口 (Z)"
                                        onClick={() => setZoom(zoom ? null : { photo: activePhoto })}>
                                        {zoom ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
                                    </button>
                                    <button type="button" className="dark-icon-button" aria-label="全屏灯箱" title="全屏灯箱 (Space)" onClick={() => setIsLightboxOpen(true)}>
                                        <Expand size={15} />
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-app-text-tertiary">
                                <span className="text-sm text-app-text">{photos.length ? '没有符合条件的照片' : !projectLoaded ? '正在读取项目…' : '此项目暂无照片'}</span>
                                {projectLoaded && <button className="btn-secondary mt-3" onClick={photos.length ? resetFilters : onImportFolder}>
                                    {photos.length ? '清除全部筛选' : '选择照片文件夹'}
                                </button>}
                            </div>
                        )}
                    </main>

                    {/* Draggable vertical splitter */}
                    <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="拖动调节右侧检视栏宽度"
                        title="左右拖动调节检视栏宽度（双击复位）"
                        data-dragging={draggingSplitter === 'v'}
                        className="splitter-v"
                        onPointerDown={startVerticalSplit}
                        onDoubleClick={() => {
                            setPanelWidth(292);
                            try { localStorage.removeItem('visioncull-panel-w'); } catch {}
                        }}
                    />

                    {/* Right precision darkroom inspector */}
                    <aside className="decision-panel shrink-0" style={{ width: panelWidth }}>
                        <div className="mb-4 border-b border-app-border pb-3">
                            <div className="truncate text-sm font-semibold" title={activePhoto || ''}>{activePhoto || '未选择照片'}</div>
                            <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-app-text-secondary">
                                <span>{activePhoto && [inferPhotoType(activePhoto), selectedResult?.fileSize || photoMetadata?.fileSize].filter(Boolean).join(' · ')}</span>
                                <span>{activeIndex + 1} / {orderedPhotos.length}</span>
                            </div>
                        </div>
                        {/* Header: verdict + score + undo */}
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className={verdictPillClass(activeVerdict)}>{statusLabel(activeVerdict)}</span>
                                {activeOverride && (
                                    <span className="font-mono text-[10px] text-accent">已锁定</span>
                                )}
                            </div>
                            <div className="flex items-baseline gap-1.5">
                                <span className="font-mono text-2xl font-semibold leading-none tracking-tight tabular-nums text-app-text">
                                    {displayScore ?? '—'}
                                </span>
                                <span className="text-[10px] text-app-text-tertiary">
                                    {displayScore != null ? scoreLabel(displayScore) : '暂无评分'}
                                </span>
                            </div>
                        </div>

                        {/* Compact 3-button verdict bar */}
                        <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                            <button
                                type="button"
                                disabled={!activePhoto}
                                className={`decision-button decision-keep ${activeVerdict === VERDICTS.KEEP ? 'decision-keep-active' : ''}`}
                                aria-pressed={activeVerdict === VERDICTS.KEEP}
                                onClick={() => chooseVerdict(VERDICTS.KEEP)}
                            >
                                <span className="flex items-center gap-1"><Check className="h-3.5 w-3.5" />保留</span>
                                <kbd className="kbd-cap">{keys.keep}</kbd>
                            </button>
                            <button
                                type="button"
                                disabled={!activePhoto}
                                className={`decision-button decision-review ${activeVerdict === VERDICTS.REVIEW ? 'decision-review-active' : ''}`}
                                aria-pressed={activeVerdict === VERDICTS.REVIEW}
                                onClick={() => chooseVerdict(VERDICTS.REVIEW)}
                            >
                                <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" />复核</span>
                                <kbd className="kbd-cap">{keys.review}</kbd>
                            </button>
                            <button
                                type="button"
                                disabled={!activePhoto}
                                className={`decision-button decision-reject ${activeVerdict === VERDICTS.REJECT ? 'decision-reject-active' : ''}`}
                                aria-pressed={activeVerdict === VERDICTS.REJECT}
                                onClick={() => chooseVerdict(VERDICTS.REJECT)}
                            >
                                <span className="flex items-center gap-1"><X className="h-3.5 w-3.5" />淘汰</span>
                                <kbd className="kbd-cap">{keys.reject}</kbd>
                            </button>
                        </div>

                        {/* Rating + meta micro actions */}
                        <div className="mt-2 flex items-center justify-between gap-1 rounded border border-app-border bg-input px-2 py-1">
                            <div role="group" aria-label="星级评分" className="flex items-center gap-0.5">
                                {ratings.map((rating) => (
                                    <button
                                        type="button"
                                        key={rating}
                                        disabled={!activePhoto}
                                        onClick={() => ratePhoto(activeMeta.rating === rating ? 0 : rating)}
                                        aria-label={`${rating} 星`}
                                        aria-pressed={activeMeta.rating === rating}
                                        title={activeMeta.rating === rating ? '清除星级 (0)' : `${rating} 星 (${rating})`}
                                        className={`rounded p-0.5 transition-colors hover:text-amber-300 ${
                                            activeMeta.rating >= rating ? 'text-amber-400' : 'text-app-text-tertiary'
                                        }`}
                                    >
                                        <Star className="h-3.5 w-3.5" fill={activeMeta.rating >= rating ? 'currentColor' : 'none'} />
                                    </button>
                                ))}
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    aria-label="旗标" disabled={!activePhoto} aria-pressed={Boolean(activeMeta.flagged)}
                                    title="切换旗标 (B)"
                                    className={`icon-button h-6 w-6 ${activeMeta.flagged ? 'choice-pill-active' : ''}`}
                                    onClick={() => activePhoto && togglePhotoMeta(activePhoto, 'flagged')}
                                >
                                    <Flag className="h-3 w-3" fill={activeMeta.flagged ? 'currentColor' : 'none'} />
                                </button>
                                <button
                                    type="button"
                                    aria-label="撤销"
                                    title="撤销 (⌘Z)"
                                    disabled={undoCount === 0}
                                    className="icon-button h-6 w-6"
                                    onClick={undoEdit}
                                >
                                    <Undo2 className="h-3 w-3" />
                                </button>
                                {activeOverride && (
                                    <button
                                        type="button"
                                        title="清除人工锁定，恢复 AI 判定"
                                        className="icon-button h-6 w-6"
                                        onClick={() => setVerdict(activePhoto, undefined)}
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Burst group quick action card */}
                        {activeGroup && (
                            <div className="mt-2.5 rounded border border-amber-400/25 bg-amber-400/[0.06] px-2.5 py-2 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap font-mono font-semibold text-amber-300">
                                        <Crown className="h-3 w-3" />
                                        连拍 {groupIndex + 1}/{activeGroup.size}
                                    </span>
                                    <span className="truncate font-mono text-[10px] text-app-text-secondary" title={activeGroup.bestFileName}>
                                        最佳: {activeGroup.bestFileName}
                                    </span>
                                </div>
                                <div className="mt-1.5 flex gap-1.5">
                                    <button type="button" className="toolbar-chip flex-1 justify-center" onClick={() => keepBest([activeGroup])}>
                                        本组留最佳
                                    </button>
                                    <button type="button" className="toolbar-chip flex-1 justify-center" onClick={openComparison}>
                                        双图对比 <kbd className="kbd-cap">C</kbd>
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Killer Feature #1: Eye Radar */}
                        <FaceRadar
                            faces={faces}
                            src={activeSrc}
                            imageSize={selectedResult?.imageSize}
                            selected={zoom?.index}
                            onFocus={index => { setGridMode(false); focusFace(index); }}
                        />

                        {/* Concise AI diagnosis */}
                        <div className="panel-section">
                            <div className="panel-label">质检意见</div>
                            <div className="mt-1.5 text-xs leading-5 text-app-text-secondary">
                                {selectedResult?.scoreReason || selectedResult?.reason || (isScanning ? '正在分析…' : '暂无分析结果')}
                            </div>
                        </div>

                        {/* Precision EXIF readout */}
                        <div className="panel-section">
                            <div className="panel-label">拍摄信息</div>
                            <div className="mt-2 grid grid-cols-[54px_1fr] gap-y-1.5 text-[11px]">
                                <span className="text-app-text-tertiary">相机</span>
                                <span className="truncate font-mono text-app-text">{photoMetadata?.camera || '—'}</span>
                                <span className="text-app-text-tertiary">镜头</span>
                                <span className="truncate font-mono text-app-text">{photoMetadata?.lens || '—'}</span>
                                <span className="text-app-text-tertiary">尺寸</span>
                                <span className="truncate font-mono tabular-nums text-app-text">
                                    {photoMetadata?.width && photoMetadata?.height
                                        ? `${photoMetadata.width} × ${photoMetadata.height}`
                                        : selectedResult?.imageSize
                                            ? `${selectedResult.imageSize.width} × ${selectedResult.imageSize.height}`
                                            : '—'}
                                </span>
                                <span className="text-app-text-tertiary">拍摄</span>
                                <span className="truncate font-mono tabular-nums text-app-text">{photoMetadata?.capturedAt || '—'}</span>
                            </div>
                        </div>

                        {/* Minimal keycaps cheat strip */}
                        <div className="mt-auto pt-3">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-app-border pt-2.5 text-[10px] text-app-text-tertiary">
                                <span><kbd className="kbd-cap">{keys.keep}/{keys.review}/{keys.reject}</kbd> 判片</span>
                                <span><kbd className="kbd-cap">1-5</kbd> 星</span>
                                <span><kbd className="kbd-cap">G</kbd> 网格</span>
                                <span><kbd className="kbd-cap">B</kbd> 旗标</span>
                                <span><kbd className="kbd-cap">F</kbd> 眼部</span>
                                <span><kbd className="kbd-cap">C</kbd> 对比</span>
                                <span><kbd className="kbd-cap">Z</kbd> 1:1</span>
                                <span><kbd className="kbd-cap">⌘Z</kbd> 撤销</span>
                            </div>
                        </div>
                    </aside>
                </div>
            )}

            {/* Draggable horizontal splitter above filmstrip */}
            {!comparison && !gridMode && (
                <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="拖动调节胶片带高度"
                    title="上下拖动调节胶片带高度（双击复位）"
                    data-dragging={draggingSplitter === 'h'}
                    className="splitter-h"
                    onPointerDown={startHorizontalSplit}
                    onDoubleClick={() => {
                        setFilmstripHeight(88);
                        try { localStorage.removeItem('visioncull-film-h'); } catch {}
                    }}
                />
            )}

            {/* Active burst stack micro strip */}
            {!comparison && !gridMode && stackMode && activeGroup && (
                <div role="group" aria-label="当前连拍组" className="mb-1.5 flex shrink-0 items-center justify-center gap-1 rounded border border-app-border bg-input px-2 py-1">
                    <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-amber-300">
                        连拍 ×{activeGroup.size}
                    </span>
                    {activeGroup.size > 10 && (
                        <button
                            type="button"
                            className="icon-button h-6 w-6"
                            aria-label="上一帧"
                            disabled={!groupIndex}
                            onClick={() => selectMember(activeGroup.files[groupIndex - 1])}
                        >
                            <ChevronLeft size={13} />
                        </button>
                    )}
                    {activeGroup.files.slice(stripStart, stripStart + 10).map((name) => {
                        const src = getPhotoSrc(name, resultsByFile.get(name));
                        const best = name === activeGroup.bestFileName;
                        return (
                            <button
                                key={name}
                                type="button"
                                title={name}
                                aria-label={best ? `${name} 最佳帧` : name}
                                aria-pressed={name === activePhoto}
                                onClick={() => selectMember(name)}
                                className={`relative h-10 w-14 overflow-hidden rounded border transition-colors ${
                                    name === activePhoto ? 'border-accent ring-1 ring-accent' : 'border-app-border hover:border-app-border-strong'
                                } bg-black`}
                            >
                                {src ? <img src={src} alt="" draggable={false} className="h-full w-full object-cover" /> : <span className="font-mono text-[9px] text-app-text-tertiary">{name}</span>}
                                {best && <Crown size={14} className="absolute left-0.5 top-0.5 rounded bg-black/80 p-0.5 text-amber-300" />}
                            </button>
                        );
                    })}
                    {activeGroup.size > 10 && (
                        <button
                            type="button"
                            className="icon-button h-6 w-6"
                            aria-label="下一帧"
                            disabled={groupIndex === activeGroup.size - 1}
                            onClick={() => selectMember(activeGroup.files[groupIndex + 1])}
                        >
                            <ChevronRight size={13} />
                        </button>
                    )}
                </div>
            )}

            {/* Bottom virtualized filmstrip (drag-to-scroll + wheel-to-horizontal + multi-select) */}
            {!comparison && !gridMode && (
                <div className="filmstrip" style={{ height: filmstripHeight, contain: 'layout paint' }}>
                    {thumbs || <div className="filmstrip-empty">{photos.length ? '当前筛选条件无匹配照片' : '等待导入照片'}</div>}
                </div>
            )}

            {/* Fullscreen darkroom lightbox */}
            {isLightboxOpen && activePhoto ? (
                <dialog aria-label="照片灯箱" ref={dialog => { if (dialog && !dialog.open) dialog.showModal(); }}
                    onCancel={() => setIsLightboxOpen(false)}
                    className="fixed inset-0 m-0 flex h-screen max-h-none w-screen max-w-none items-center justify-center bg-black/95 p-6 backdrop:bg-black"
                    onClick={() => setIsLightboxOpen(false)}>
                    <div
                        className="relative h-full w-full overflow-hidden rounded-md border border-app-border"
                        onClick={(event) => {
                            if (zoom || event.target.closest('img,button')) event.stopPropagation();
                        }}
                    >
                        <PhotoView
                            key={activePhoto}
                            name={activePhoto}
                            faces={faces}
                            zoom={zoom}
                            onZoomChange={setZoom}
                            onStep={selectRelative}
                            src={activeSrc}
                            pending={pendingPreview}
                        />
                        <button
                            type="button"
                            className="dark-icon-button absolute right-3 top-3 z-20 h-8 w-8"
                            onClick={() => setIsLightboxOpen(false)}
                            aria-label="关闭灯箱"
                        >
                            <X className="h-4 w-4" />
                        </button>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 to-transparent px-4 py-3 font-mono text-xs text-white/90">
                            <span>{activePhoto} · {statusLabel(activeVerdict)} · {activeMeta.rating || 0}★</span>
                            <span className="tabular-nums">{activeIndex + 1} / {orderedPhotos.length}</span>
                        </div>
                    </div>
                </dialog>
            ) : null}
        </div>
    );
}
