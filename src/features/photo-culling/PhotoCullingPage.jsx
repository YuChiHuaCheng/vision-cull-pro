import React, { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    ChevronsUpDown,
    Cpu,
    Crown,
    Download,
    Expand,
    Eye,
    Flag,
    FolderOpen,
    Star,
    X,
} from 'lucide-react';
import CompareView from './CompareView';
import VirtualFilmstrip from './VirtualFilmstrip';
import { buildBurstGroups, buildKeepBestBatchOverrides } from '../../shared/results/burst-groups';
import { Bridge } from '../../shared/bridge/electron-bridge';
import { buildStats, buildXmpResults, resultMapFromScanResults, resolveVerdict, VERDICTS } from '../../shared/results/photo-results';

function statusLabel(verdict) {
    if (verdict === VERDICTS.KEEP) return '保留';
    if (verdict === VERDICTS.REJECT) return '淘汰';
    if (verdict === VERDICTS.REVIEW) return '复核';
    if (verdict === VERDICTS.FAILED) return '失败';
    return '未分析';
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

function getDisplayScore(result, fallback = 0) {
    if (typeof result?.score === 'number') return Math.round(result.score);
    return fallback;
}

function scoreLabel(score) {
    if (score >= 85) return '优秀';
    if (score >= 70) return '可用';
    if (score >= 50) return '复核';
    return '较弱';
}

function engineTone(verdict) {
    if (verdict === 'pass') return 'text-success';
    if (verdict === 'fail') return 'text-danger';
    return 'text-warning';
}

function fallbackEngineResults(result, score) {
    if (result?.engineResults?.length) return result.engineResults;
    if (result?.reason) {
        return [
            {
                id: 'local',
                name: '本地质量分析',
                score,
                verdict: result.verdict === VERDICTS.REVIEW ? 'pending' : result.keep ? 'pass' : 'fail',
                reason: result.reason,
            },
        ];
    }
    return [
        { id: 'pending', name: '本地分析', score: 0, verdict: 'pending', reason: '等待分析' },
    ];
}

function verdictTone(verdict) {
    if (verdict === VERDICTS.KEEP) return 'bg-success text-white';
    if (verdict === VERDICTS.REJECT) return 'bg-danger text-white';
    if (verdict === VERDICTS.FAILED) return 'bg-purple-700 text-white';
    if (verdict === VERDICTS.UNKNOWN) return 'bg-slate-600 text-white';
    return 'bg-warning text-black';
}

const ratings = [1, 2, 3, 4, 5];
const shortcutKeys = {
    lightroom: { keep: 'P', reject: 'X', review: 'U' },
    kjl: { keep: 'K', reject: 'J', review: 'L' },
};

function FaceRadar({ faces, src, imageSize, selected, onFocus }) {
    if (!faces.length) return null;
    return (
        <section className="panel-section">
            <h2 className="panel-label">人脸眼部雷达（共 {faces.length} 人） · F</h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
                {faces.map((face, index) => {
                    const box = face.bbox_norm;
                    const closed = face.eye_state === 'closed' || face.is_blink;
                    const open = !closed && face.eye_state === 'open';
                    const warning = closed || face.is_blur;
                    const crop = face.image_b64;
                    return (
                        <button key={index} type="button" onClick={() => onFocus(index)}
                            aria-pressed={selected === index} aria-label={`聚焦第 ${index + 1} 人，${closed ? '闭眼' : open ? '睁眼' : '待确认'}${face.is_blur ? '，失焦' : ''}`}
                            className={`overflow-hidden rounded-lg border-2 bg-card-soft ${warning ? 'border-danger' : 'border-app-border'} ${selected === index ? 'ring-2 ring-accent ring-offset-1' : ''}`}>
                            <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-black">
                                {crop ? (
                                    <img alt="" className="h-full w-full object-contain" src={crop.startsWith('data:') ? crop : `data:image/jpeg;base64,${crop}`} />
                                ) : src && box?.w > 0 && box.h > 0 ? (
                                    <div className="w-full bg-no-repeat" style={{
                                        aspectRatio: imageSize?.width ? (box.w * imageSize.width) / (box.h * imageSize.height) : 1,
                                        backgroundImage: `url(${JSON.stringify(src)})`,
                                        backgroundSize: `${100 / box.w}% ${100 / box.h}%`,
                                        backgroundPosition: `${100 * box.x / (1 - box.w || 1)}% ${100 * box.y / (1 - box.h || 1)}%`,
                                    }} />
                                ) : <span className="text-xs text-white">暂无裁切图</span>}
                                <span className={`absolute left-1 top-1 rounded px-1.5 py-0.5 text-xs font-semibold ${closed ? 'bg-red-700 text-white' : open ? 'bg-emerald-700 text-white' : 'bg-yellow-300 text-black'}`}>
                                    {closed ? '闭眼' : open ? '睁眼' : '待确认'}
                                </span>
                            </div>
                            <div className={`py-1 text-xs tabular-nums ${warning ? 'text-danger' : 'text-app-text'}`}>
                                FM: {Number.isFinite(face.laplacian) ? Math.round(face.laplacian) : '—'} {face.is_blur && '失焦'}
                            </div>
                        </button>
                    );
                })}
            </div>
        </section>
    );
}

function PhotoView({ src, name, faces, zoom, onDoubleClick, pending }) {
    const [pan, setPan] = useState(null);
    const drag = useRef(null);
    const image = useRef(null);
    const [nativeScale, setNativeScale] = useState(1);
    useEffect(() => {
        const element = image.current;
        if (!element || !src) return;
        const measure = () => {
            if (element.clientWidth && element.naturalWidth) setNativeScale(element.naturalWidth / element.clientWidth);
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
    const face = faces[zoom?.index];
    const scale = face ? 2.8 : nativeScale;
    const box = face?.bbox_norm;
    const eye = face?.eye_center_norm;
    const x = eye?.x ?? (box ? box.x + box.w / 2 : 0.5);
    const y = eye?.y ?? (box ? box.y + box.h * 0.38 : 0.5);
    const offset = pan?.zoom === zoom ? pan : { x: 0, y: 0 };

    if (!src) return (
        <div className="flex h-full items-center justify-center text-sm text-white/70">
            {pending ? '正在提取 RAW 预览…' : 'RAW 预览不可用'}
        </div>
    );

    // The image element hugs the fitted bitmap, so percentages exclude letterboxing.
    return (
        <div className={`flex h-full w-full items-center justify-center overflow-hidden ${zoom ? 'touch-none cursor-grab select-none active:cursor-grabbing' : ''}`}
            onPointerDown={(event) => {
                if (!zoom || event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = { zoom, x: event.clientX - offset.x, y: event.clientY - offset.y };
            }}
            onPointerMove={(event) => {
                if (!zoom || drag.current?.zoom !== zoom || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const clamp = (value, center, size) => Math.max((center - 1) * size, Math.min(center * size, value));
                setPan({
                    zoom,
                    x: clamp(event.clientX - drag.current.x, x, image.current.clientWidth * scale),
                    y: clamp(event.clientY - drag.current.y, y, image.current.clientHeight * scale),
                });
            }}
            onLostPointerCapture={() => { drag.current = null; }}>
            <img ref={image} src={src} alt={name} draggable={false} onDoubleClick={onDoubleClick}
                className="max-h-full max-w-full flex-none motion-safe:transition-transform motion-safe:duration-200"
                style={{
                    transitionDuration: pan?.zoom === zoom && zoom ? '0ms' : undefined,
                    transform: zoom ? `translate(${offset.x}px, ${offset.y}px) scale(${scale}) translate(${(0.5 - x) * 100}%, ${(0.5 - y) * 100}%)` : 'none',
                }} />
            {zoom && <div className="pointer-events-none absolute left-4 right-4 top-4 text-xs text-white" role="status">
                <span className="inline-block rounded bg-black/75 px-3 py-1.5">
                    {face ? `1:1 眼部聚焦 · 第 ${zoom.index + 1}/${faces.length} 人` : '1:1 细节放大'} · 拖拽平移 / 按 Esc 或 Z 还原
                </span>
            </div>}
        </div>
    );
}

export default function PhotoCullingPage({
    projects,
    currentProject,
    currentProjectId,
    runtimeStatus,
    onSelectProject,
    config,
    onConfigChange,
    scanResults,
    photos,
    selectedPhoto,
    onSelectPhoto,
    overrides,
    applyOverridesBatch,
    onStartScan,
    isScanning,
    statusMessage,
    photoMetadata,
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
    const [autoAdvance, setAutoAdvance] = useState(true);
    const keys = shortcutScheme === 'kjl' ? shortcutKeys.kjl : shortcutKeys.lightroom;
    const [minRating, setMinRating] = useState(0);
    const [view, setZoom] = useState(null);
    const undoStack = useRef([]);
    const [stackMode, setStackMode] = useState(true);
    const [burstOnly, setBurstOnly] = useState(false);
    const [comparison, setComparison] = useState(null);
    const [notice, setNotice] = useState('');
    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(''), 4200);
        return () => clearTimeout(timer);
    }, [notice]);
    const resultsByFile = useMemo(() => resultMapFromScanResults(scanResults), [scanResults]);
    const { groups, groupByFile, summary } = useMemo(
        () => buildBurstGroups(photos, resultsByFile), [photos, resultsByFile]
    );
    const ratedPhotos = useMemo(() => photos.filter((file) =>
        (!burstOnly || groupByFile.has(file)) && (photoMeta[file]?.rating || 0) >= minRating
    ), [photos, photoMeta, minRating, burstOnly, groupByFile]);
    const stats = useMemo(() => buildStats(ratedPhotos, resultsByFile, overrides), [ratedPhotos, resultsByFile, overrides]);
    const unknownCount = useMemo(() => ratedPhotos.filter((file) =>
        resolveVerdict(file, resultsByFile, overrides) === VERDICTS.UNKNOWN
    ).length, [ratedPhotos, resultsByFile, overrides]);
    const filterCounts = {
        all: stats.total,
        keep: stats.keep,
        review: stats.review,
        reject: stats.reject,
        failed: stats.failed - unknownCount,
        unknown: unknownCount,
    };
    const orderedPhotos = useMemo(() => {
        const nextPhotos = ratedPhotos.filter((file) =>
            verdictFilter === 'all' || resolveVerdict(file, resultsByFile, overrides) === verdictFilter
        );
        if (sortMode === 'name') {
            nextPhotos.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        }
        return nextPhotos;
    }, [ratedPhotos, sortMode, verdictFilter, resultsByFile, overrides]);

    const activePhoto = selectedPhoto && orderedPhotos.includes(selectedPhoto) ? selectedPhoto : (orderedPhotos[0] || null);
    const activeIndex = activePhoto ? orderedPhotos.indexOf(activePhoto) : -1;
    const activeGroup = groupByFile.get(activePhoto);
    const groupIndex = activeGroup?.files.indexOf(activePhoto) ?? -1;
    const stripStart = Math.max(0, Math.min(groupIndex - 4, (activeGroup?.size ?? 0) - 10));
    const selectedResult = activePhoto ? resultsByFile.get(activePhoto) : null;
    const faces = selectedResult?.faces || [];
    const zoom = view?.photo === activePhoto ? view : null;
    const focusFace = (index) => setZoom({ photo: activePhoto, index });
    useEffect(() => { setZoom(null); }, [activePhoto]);
    const activeOverride = activePhoto ? overrides[activePhoto] : null;
    const activeMeta = photoMeta[activePhoto] || {};
    const activeVerdict = activePhoto ? resolveVerdict(activePhoto, resultsByFile, overrides) : VERDICTS.UNKNOWN;
    const displayScore = getDisplayScore(selectedResult, activeVerdict === VERDICTS.KEEP ? 76 : activeVerdict === VERDICTS.REJECT ? 38 : 0);
    const photoCount = photos.length || currentProject?.photoCount || 0;
    const progressPercent = getProjectProgress(photoCount, scanResults.length);
    const rawSelected = config.fileTypes.includes('raw');
    const exiftoolReady = Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready);
    const analyzerReady = Boolean(runtimeStatus?.analyzer?.available);
    // Export policy applies to the project independently of the viewing filter.
    const xmpTargetFiles = photos.filter((photo) => {
        const verdict = resolveVerdict(photo, resultsByFile, overrides);
        return xmpPolicy === 'all'
            ? [VERDICTS.KEEP, VERDICTS.REVIEW, VERDICTS.REJECT].includes(verdict)
            : verdict === xmpPolicy;
    });

    const fileTypeOptions = [
        { key: 'raw', label: 'RAW' },
        { key: 'jpg', label: 'JPG' },
        { key: 'png', label: 'PNG' },
    ];

    const getPhotoSrc = useCallback((photo, result) => {
        const preview = previewPaths[photo] || result?.previewPath;
        if (!preview && inferPhotoType(photo) === 'RAW') return null;
        const path = preview || `${currentProject?.path}/${photo}`;
        return `local://${encodeURI(path).replaceAll('#', '%23').replaceAll('?', '%3F')}`;
    }, [previewPaths, currentProject?.path]);

    const { items, representatives } = useMemo(() => {
        const items = [];
        const representatives = new Map();
        const visible = new Set(orderedPhotos);
        for (const name of orderedPhotos) {
            const group = groupByFile.get(name);
            let fileName = name;
            if (stackMode && group) {
                if (representatives.has(group)) continue;
                if (visible.has(group.bestFileName)) fileName = group.bestFileName;
                representatives.set(group, fileName);
            }
            items.push({
                fileName, previewSrc: getPhotoSrc(fileName, resultsByFile.get(fileName)),
                verdict: resolveVerdict(fileName, resultsByFile, overrides),
                rating: photoMeta[fileName]?.rating || 0,
                stackSize: stackMode && group ? group.size : 1,
                isBestInGroup: group?.bestFileName === fileName,
                isLocked: overrides[fileName] != null,
            });
        }
        return { items, representatives };
    }, [orderedPhotos, groupByFile, stackMode, getPhotoSrc, resultsByFile, overrides, photoMeta]);

    const selectMember = (name) => {
        if ((photoMeta[name]?.rating || 0) < minRating) setMinRating(0);
        if (verdictFilter !== 'all' && resolveVerdict(name, resultsByFile, overrides) !== verdictFilter) {
            setVerdictFilter('all');
        }
        onSelectPhoto(name);
    };

    const openComparison = () => {
        const files = activeGroup?.files || orderedPhotos;
        if (!activePhoto || files.length < 2) return;
        const left = activeGroup?.bestFileName || activePhoto;
        const right = left === activePhoto ? files[(files.indexOf(left) + 1) % files.length] : activePhoto;
        setIsLightboxOpen(false);
        setComparison({ left, right, files });
    };

    // CandidatePicker renders a native option per file. Slide its window with the
    // right frame so the arrows can still cycle through a large directory.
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
            fileName, src: getPhotoSrc(fileName, result),
            verdict: resolveVerdict(fileName, resultsByFile, overrides),
            rating: photoMeta[fileName]?.rating, score: result?.score, reason: result?.reason,
            facesCount: result?.faces?.length, isBest: groupByFile.get(fileName)?.bestFileName === fileName,
        };
    };

    const activeSrc = activePhoto && getPhotoSrc(activePhoto, selectedResult);
    const pendingPreview = !selectedResult && (isScanning || !projectLoaded);

    const toggleFileType = (key) => {
        const fileTypes = config.fileTypes.includes(key)
            ? config.fileTypes.filter((value) => value !== key)
            : [...config.fileTypes, key];
        onConfigChange({ ...config, fileTypes });
    };

    const handleStart = () => {
        if (!currentProject) return;
        const formatFilter = config.fileTypes.length === 0 ? null : config.fileTypes;
        onStartScan(currentProject.path, config.scoreRange.max, formatFilter, null);
    };

    const replaceOverride = (fileName, value) => applyOverridesBatch({ [fileName]: value });

    const recordEdit = (entry) => {
        undoStack.current.push(entry);
        if (undoStack.current.length > 50) undoStack.current.shift();
    };

    const applyChanges = (changes) => {
        if (!changes.length) return;
        recordEdit({ type: 'batch', changes });
        applyOverridesBatch(Object.fromEntries(changes.map(({ fileName, nextOverride }) => [fileName, nextOverride])));
    };

    const keepBest = (targets) => {
        const { changedFiles, keptCount, rejectedCount, skippedLockedCount } = buildKeepBestBatchOverrides(targets, overrides);
        applyChanges(changedFiles);
        setNotice(`已保留 ${keptCount} 张最佳、淘汰 ${rejectedCount} 张重复，跳过 ${skippedLockedCount} 张人工锁定${changedFiles.length ? '，可 Cmd+Z 撤销' : ''}`);
    };

    const pickPair = (keep, reject) => {
        const changes = [];
        for (const [fileName, verdict] of [[keep, VERDICTS.KEEP], [reject, VERDICTS.REJECT]]) {
            const prevOverride = overrides[fileName];
            if ((prevOverride?.verdict ?? prevOverride) === verdict) continue;
            const nextOverride = typeof prevOverride === 'object' ? { ...prevOverride, verdict } : verdict;
            changes.push({ fileName, prevOverride, nextOverride });
        }
        applyChanges(changes);
        if (changes.length) setNotice(`已保留 ${keep}，淘汰 ${reject}，可 Cmd+Z 撤销`);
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
        const leavesFilter = verdictFilter !== 'all' && nextVerdict !== verdictFilter;
        if ((autoAdvance && verdict) || leavesFilter) {
            const next = orderedPhotos[activeIndex + 1] || (leavesFilter && orderedPhotos[activeIndex - 1]);
            if (next) onSelectPhoto(next);
        }
    };

    const undoEdit = () => {
        const entry = undoStack.current.pop();
        if (!entry) return;
        if (entry.type === 'batch') {
            applyOverridesBatch(Object.fromEntries(entry.changes.map(({ fileName, prevOverride }) => [fileName, prevOverride])));
            setNotice(`已撤销 ${entry.changes.length} 张照片的判定`);
            return;
        }
        const { fileName, prevOverride } = entry;
        let verdict = resolveVerdict(fileName, resultsByFile, overrides);
        let rating = photoMeta[fileName]?.rating;
        if (entry.type === 'rating') {
            rating = entry.rating;
            // Unset and explicit zero have different XMP export semantics.
            if (rating === undefined) {
                setPhotoMeta((prev) => {
                    const meta = { ...prev[fileName] };
                    delete meta.rating;
                    return { ...prev, [fileName]: meta };
                });
            } else setPhotoRating(fileName, rating);
        } else {
            replaceOverride(fileName, prevOverride);
            verdict = resolveVerdict(fileName, resultsByFile, { [fileName]: prevOverride });
        }
        if (verdictFilter !== 'all' && verdict !== verdictFilter) setVerdictFilter('all');
        if ((rating || 0) < minRating) setMinRating(0);
        onSelectPhoto(fileName);
    };

    const togglePhotoMeta = (fileName, key) => {
        setPhotoMeta((prev) => ({
            ...prev,
            [fileName]: { ...prev[fileName], [key]: !prev[fileName]?.[key] },
        }));
    };

    const selectRelative = (direction) => {
        if (activeIndex < 0) return;
        const nextIndex = Math.max(0, Math.min(orderedPhotos.length - 1, activeIndex + direction));
        onSelectPhoto(orderedPhotos[nextIndex]);
    };

    useEffect(() => {
        if (!activePhoto) setIsLightboxOpen(false);
        else if (activePhoto !== selectedPhoto) onSelectPhoto(activePhoto);
    }, [activePhoto, selectedPhoto, onSelectPhoto, activeIndex]);

    const onKeyDown = useEffectEvent((event) => {
        const { target, key, ctrlKey, metaKey, altKey } = event;
        if (event.defaultPrevented || event.isComposing || target?.isContentEditable
            || target?.closest?.('input, textarea, select') || altKey) return;
        const letter = key.toLowerCase();
        if (ctrlKey || metaKey) {
            if (letter === 'z' && !event.shiftKey && undoStack.current.length) {
                event.preventDefault();
                if (!event.repeat) undoEdit();
            }
            return;
        }
        // CompareView owns C, Esc and Z in capture phase. Never edit a hidden single photo.
        if (comparison || !activePhoto) return;
        if (letter === 'c') {
            event.preventDefault();
            if (!event.repeat) openComparison();
            return;
        }
        const verdict = Object.keys(keys).find((value) => keys[value] === key.toUpperCase());
        if (verdict) {
            event.preventDefault();
            if (!event.repeat) setVerdict(activePhoto, verdict);
        } else if (/^[0-5]$/.test(key)) {
            event.preventDefault();
            if (!event.repeat) ratePhoto(Number(key));
        } else if (letter === 'f' && faces.length) {
            event.preventDefault();
            if (!event.repeat) focusFace(((zoom?.index ?? -1) + 1) % faces.length);
        } else if (letter === 'z') {
            event.preventDefault();
            if (!event.repeat) setZoom(zoom ? null : { photo: activePhoto });
        } else if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(key)) {
            event.preventDefault();
            selectRelative(key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1);
        } else if ((key === ' ' || key === 'Enter') && !target?.closest?.('button, a[href], [role="button"]')) {
            event.preventDefault();
            if (!event.repeat) setIsLightboxOpen((open) => !open);
        } else if (key === 'Escape' && (zoom || isLightboxOpen)) {
            event.preventDefault();
            if (zoom) setZoom(null);
            else setIsLightboxOpen(false);
        }
    });

    useEffect(() => {
        const listener = (event) => onKeyDown(event);
        window.addEventListener('keydown', listener);
        return () => window.removeEventListener('keydown', listener);
    }, []);

    const toggleSortMode = () => {
        setSortMode((prev) => (prev === 'time' ? 'name' : 'time'));
    };

    const handleExport = async () => {
        if (!currentProject || exportBusy) return;
        setExportBusy(true);
        setExportMessage('');
        try {
            const keepFiles = photos.filter((photo) => resolveVerdict(photo, resultsByFile, overrides) === VERDICTS.KEEP);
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
            const failedText = res.failed?.length ? `，失败 ${res.failed.length} 张` : '';
            setExportMessage(`已导出 ${res.copied || 0} 张${failedText}`);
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
        try {
            if (xmpTargetFiles.length === 0) {
                setXmpMessage('没有可写入 XMP 的筛选结果');
                return;
            }

            const hasConflict = await Bridge.checkXmpConflict(currentProject.path, xmpTargetFiles);

            const xmpResults = buildXmpResults(xmpTargetFiles, resultsByFile, overrides, photoMeta);
            const res = await Bridge.createXmp(currentProject.path, xmpResults, xmpOverwrite);
            if (!res?.success) {
                setXmpMessage('XMP 写入失败');
                return;
            }

            const conflictText = hasConflict?.conflict && !xmpOverwrite
                ? `，跳过 ${res.skipped || hasConflict.conflictCount} 个已有文件`
                : '';
            const failedText = res.failed?.length ? `，失败 ${res.failed.length} 个` : '';
            setXmpOutputDir(res.outputDir || currentProject.path);
            setXmpMessage(`已写入 ${res.created || 0} 个 XMP${conflictText}${failedText}`);
        } catch {
            setXmpMessage('XMP 写入失败');
        } finally {
            setXmpBusy(false);
        }
    };

    const openPath = async (path) => {
        if (!path) return;
        await Bridge.openFilePath(path);
    };

    if (!currentProject) {
        return (
            <div className="page-shell">
                <div>
                    <h1 className="page-title">照片筛选</h1>
                    <p className="page-subtitle">选择项目后开始筛选</p>
                </div>

                <div className="empty-state mt-8">
                    <div className="empty-state-title">请选择一个项目</div>
                    <div className="empty-state-copy">双击项目或从上方下拉框选择项目。</div>
                </div>
            </div>
        );
    }

    return (
        <div className="page-shell culling-shell">
            <div className="culling-topbar">
                <div className="project-selector-card">
                    <div className="h-10 w-10 overflow-hidden rounded-lg bg-card-soft">
                        {activeSrc ? <img src={activeSrc} alt="" className="h-full w-full object-cover" />
                            : <FolderOpen className="m-2 h-6 w-6 text-app-text-secondary" />}
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-app-text">{currentProject.name}</div>
                        <div className="mt-0.5 text-xs text-app-text-secondary">{photoCount} 张 · {progressPercent}%</div>
                    </div>
                    <div className="relative">
                        <select
                            className="absolute inset-0 opacity-0"
                            value={currentProjectId}
                            onChange={(event) => onSelectProject(event.target.value)}
                        >
                            {projects.map((project) => (
                                <option key={project.id} value={project.id}>{project.name}</option>
                            ))}
                        </select>
                        <ChevronsUpDown className="h-4 w-4 text-app-text-secondary" />
                    </div>
                </div>

                <div className="toolbar-group">
                    <div className="field-inline">
                        <span>分数</span>
                        <input
                            className="toolbar-input"
                            value={config.scoreRange.min}
                            onChange={(event) => onConfigChange({ ...config, scoreRange: { ...config.scoreRange, min: Number(event.target.value) || 0 } })}
                        />
                        <span>-</span>
                        <input
                            className="toolbar-input"
                            value={config.scoreRange.max}
                            onChange={(event) => onConfigChange({ ...config, scoreRange: { ...config.scoreRange, max: Number(event.target.value) || 0 } })}
                        />
                    </div>

                    <div className="flex items-center gap-1">
                        {fileTypeOptions.map((option) => {
                            const active = config.fileTypes.includes(option.key);
                            return (
                                <button
                                    key={option.key}
                                    type="button"
                                    onClick={() => toggleFileType(option.key)}
                                    className={`toolbar-chip ${active ? 'toolbar-chip-active' : ''}`}
                                >
                                    {option.label}
                                </button>
                            );
                        })}
                    </div>

                    <button type="button" className="toolbar-chip" onClick={toggleSortMode}>
                        {sortMode === 'time' ? '时间' : '文件名'}
                    </button>

                    <div className={`runtime-chip ${analyzerReady ? 'text-success' : 'text-warning'}`}>
                        <Cpu className="h-4 w-4" />
                        {analyzerReady ? '本地引擎' : '分析器'}
                    </div>
                </div>

                <div className="ml-auto flex items-center gap-2">
                    <div className="xmp-controls">
                        <select aria-label="项目 XMP 导出范围" className="xmp-select" value={xmpPolicy} onChange={(event) => setXmpPolicy(event.target.value)}>
                            <option value="keep">保留</option>
                            <option value="review">复核</option>
                            <option value="reject">淘汰</option>
                            <option value="all">全部</option>
                        </select>
                        <button
                            type="button"
                            className={`toolbar-chip ${xmpOverwrite ? 'toolbar-chip-active' : ''}`}
                            onClick={() => setXmpOverwrite((value) => !value)}
                        >
                            覆盖
                        </button>
                        <span>{xmpTargetFiles.length}</span>
                    </div>
                    <button type="button" className="btn-secondary h-10 px-4" onClick={handleCreateXmp} disabled={xmpBusy}>
                        {xmpBusy ? '写入中' : '写入 XMP'}
                    </button>
                    <button type="button" className="btn-primary h-10 px-5" onClick={handleStart} disabled={isScanning || !projectLoaded}>
                        {isScanning ? '筛选中' : '开始筛选'}
                    </button>
                    <button type="button" className="btn-secondary h-10 px-4" onClick={handleExport} title="导出项目中全部保留照片" disabled={exportBusy}>
                        <Download className="h-4 w-4" />
                        {exportBusy ? '导出中' : '导出'}
                    </button>
                </div>
            </div>

            {(exportMessage || xmpMessage || (rawSelected && !exiftoolReady) || statusMessage) ? (
                <div className="mt-3 flex flex-wrap gap-2 text-sm">
                    {statusMessage ? <div className="notice-pill">{statusMessage}</div> : null}
                    {exportMessage ? (
                        <div className="notice-pill inline-flex items-center gap-2">
                            <span>{exportMessage}</span>
                            {exportOutputDir ? (
                                <button type="button" className="notice-action" onClick={() => openPath(exportOutputDir)}>
                                    <FolderOpen className="h-3.5 w-3.5" />
                                    打开
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    {xmpMessage ? (
                        <div className="notice-pill inline-flex items-center gap-2">
                            <span>{xmpMessage}</span>
                            {xmpOutputDir ? (
                                <button type="button" className="notice-action" onClick={() => openPath(xmpOutputDir)}>
                                    <FolderOpen className="h-3.5 w-3.5" />
                                    打开
                                </button>
                            ) : null}
                        </div>
                    ) : null}
                    {rawSelected && !exiftoolReady ? <div className="notice-pill notice-warning">RAW 预览不可用</div> : null}
                </div>
            ) : null}

            <div role="group" aria-label="按判定筛选" className="mt-3 flex shrink-0 flex-wrap items-center gap-2">
                {Object.entries(filterCounts).map(([value, count]) => (
                    <button key={value} type="button" aria-pressed={verdictFilter === value}
                        className={`toolbar-chip ${verdictFilter === value ? 'toolbar-chip-active' : ''}`}
                        onClick={() => setVerdictFilter(value)}>
                        {value === 'all' ? '全部' : statusLabel(value)} {count}
                    </button>
                ))}
                <select aria-label="最低星级过滤" className="xmp-select" value={minRating}
                    onChange={(event) => setMinRating(Number(event.target.value))}>
                    <option value={0}>全部星级</option>
                    {ratings.map((rating) => <option key={rating} value={rating}>{rating < 5 ? '≥' : ''}{rating} 星</option>)}
                </select>
                <button type="button" aria-pressed={stackMode} onClick={() => setStackMode(!stackMode)}
                    className={`toolbar-chip ${stackMode ? 'toolbar-chip-active' : ''}`}>连拍堆叠</button>
                <button type="button" aria-pressed={burstOnly} title="只看连拍组" onClick={() => setBurstOnly(!burstOnly)}
                    className={`toolbar-chip ${burstOnly ? 'toolbar-chip-active' : ''}`}>连拍组 ({summary.groupCount}组)</button>
                {summary.reducibleCount > 0 && (
                    <button type="button" className="toolbar-chip" title="处理项目内所有连拍组，跳过已有人工判定"
                        onClick={() => keepBest(groups)}>一键留最佳（压掉 {summary.reducibleCount} 张）</button>
                )}
                <button type="button" aria-pressed={autoAdvance}
                    className={`toolbar-chip ml-auto ${autoAdvance ? 'toolbar-chip-active' : ''}`}
                    onClick={() => setAutoAdvance((enabled) => !enabled)}>
                    {autoAdvance && <Check className="h-4 w-4" />} 判定后自动下一张
                </button>
            </div>

            {notice && <div role="status" className="notice-pill pointer-events-none fixed bottom-32 left-1/2 z-50 -translate-x-1/2 text-sm shadow-lg">{notice}</div>}
            {comparison ? (
                <div className="mt-3 min-h-0 flex-1 overflow-hidden rounded-xl border border-app-border">
                    <CompareView leftPhoto={comparePhoto(comparison.left)} rightPhoto={comparePhoto(comparison.right)}
                        groupInfo={comparisonGroup} shortcutHints={keys} onSetVerdict={setVerdict}
                        onPickLeft={() => pickPair(comparison.left, comparison.right)}
                        onPickRight={() => pickPair(comparison.right, comparison.left)}
                        onSwap={() => setComparison({ ...comparison, left: comparison.right, right: comparison.left })}
                        onSelectRightFile={(right) => setComparison({ ...comparison, right })}
                        onClose={() => setComparison(null)} />
                </div>
            ) : (
                <div className="culling-workbench">
                    <main className="preview-stage">
                        {activePhoto ? (
                            <>
                                <button type="button" className="preview-step preview-step-left" onClick={() => selectRelative(-1)} disabled={activeIndex <= 0}>
                                    <ChevronLeft className="h-5 w-5" />
                                </button>
                                <PhotoView key={activePhoto} name={activePhoto} src={activeSrc} pending={pendingPreview}
                                    faces={faces} zoom={zoom} onDoubleClick={() => setIsLightboxOpen(true)} />
                                <button type="button" className="preview-step preview-step-right" onClick={() => selectRelative(1)} disabled={activeIndex >= orderedPhotos.length - 1}>
                                    <ChevronRight className="h-5 w-5" />
                                </button>

                                {!zoom && <div className="preview-overlay-top">
                                    <span>{activeIndex + 1} / {orderedPhotos.length}</span>
                                    <span>{inferPhotoType(activePhoto)}</span>
                                </div>}
                                <div className="preview-overlay-bottom pointer-events-none">
                                    <div className="min-w-0">
                                        <div className="truncate text-sm font-semibold text-white">{activePhoto}</div>
                                        <div className="mt-1 text-xs text-white/70">{selectedResult?.fileSize || photoMetadata?.fileSize || ''}</div>
                                    </div>
                                    <button type="button" className="dark-icon-button pointer-events-auto" aria-label="打开灯箱" onClick={() => setIsLightboxOpen(true)}>
                                        <Expand className="h-4 w-4" />
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div className="flex h-full items-center justify-center text-sm text-app-text-secondary">当前队列为空</div>
                        )}
                    </main>

                    <aside className="decision-panel">
                        {activeGroup && (
                            <div className="mb-3 border-b border-app-border pb-3 text-xs">
                                <div className="truncate" title={activeGroup.bestFileName}>
                                    连拍第 {groupIndex + 1}/{activeGroup.size} 张 · 组内最佳: {activeGroup.bestFileName}
                                </div>
                                <div className="mt-2 flex gap-2">
                                    <button type="button" className="toolbar-chip" onClick={() => keepBest([activeGroup])}>本组留最佳</button>
                                    <button type="button" className="toolbar-chip" onClick={openComparison}>双图对比 (C)</button>
                                </div>
                            </div>
                        )}
                        <div className="flex items-center justify-between">
                            <div>
                                <div className="text-xs uppercase tracking-[0.12em] text-app-text-tertiary">判定</div>
                                <div className={`mt-2 inline-flex rounded px-2.5 py-1 text-sm font-semibold ${verdictTone(activeVerdict)}`}>
                                    {statusLabel(activeVerdict)}
                                </div>
                            </div>
                            <div className="text-right">
                                <div className="text-[44px] font-semibold leading-none tracking-[-0.04em] text-app-text">{displayScore || '—'}</div>
                                <div className="mt-1 text-xs text-app-text-secondary">{displayScore ? scoreLabel(displayScore) : '待分析'}</div>
                            </div>
                        </div>

                        <div className="mt-5 grid grid-cols-3 gap-2">
                            <button type="button" className="decision-button decision-keep" onClick={() => activePhoto && setVerdict(activePhoto, VERDICTS.KEEP)}>
                                <Check className="h-4 w-4" />
                                保留
                                <span>{keys.keep}</span>
                            </button>
                            <button type="button" className="decision-button decision-reject" onClick={() => activePhoto && setVerdict(activePhoto, VERDICTS.REJECT)}>
                                <X className="h-4 w-4" />
                                淘汰
                                <span>{keys.reject}</span>
                            </button>
                            <button type="button" className="decision-button decision-review" onClick={() => activePhoto && setVerdict(activePhoto, VERDICTS.REVIEW)}>
                                <Eye className="h-4 w-4" />
                                复核
                                <span>{keys.review}</span>
                            </button>
                        </div>

                        <div role="group" aria-label="星级评分" className="mt-3 flex items-center justify-between">
                            {ratings.map((rating) => (
                                <button type="button" key={rating} disabled={!activePhoto} onClick={() => ratePhoto(activeMeta.rating === rating ? 0 : rating)}
                                    aria-label={`${rating} 星`} aria-pressed={activeMeta.rating === rating}
                                    title={activeMeta.rating === rating ? '清除星级（0）' : `${rating} 星`}
                                    className={`rounded p-1.5 hover:text-amber-400 ${activeMeta.rating >= rating ? 'text-amber-400' : 'text-app-text-tertiary'}`}>
                                    <Star className="h-5 w-5" fill={activeMeta.rating >= rating ? 'currentColor' : 'none'} />
                                </button>
                            ))}
                            <span className="text-xs text-app-text-secondary">{activeMeta.rating ? `${activeMeta.rating} 星` : '未评级'}</span>
                        </div>
                        <div className="mt-2 flex gap-2">
                            <button type="button" aria-label="收藏" title="收藏" className={`icon-button ${activeMeta.starred ? 'choice-pill-active' : ''}`} onClick={() => activePhoto && togglePhotoMeta(activePhoto, 'starred')}>
                                <Star className="h-4 w-4" fill={activeMeta.starred ? 'currentColor' : 'none'} />
                            </button>
                            <button type="button" className={`icon-button ${activeMeta.flagged ? 'choice-pill-active' : ''}`} onClick={() => activePhoto && togglePhotoMeta(activePhoto, 'flagged')}>
                                <Flag className="h-4 w-4" fill={activeMeta.flagged ? 'currentColor' : 'none'} />
                            </button>
                            <button type="button" className="toolbar-chip" disabled={!activeOverride}
                                onClick={() => setVerdict(activePhoto, undefined)}>重置为 AI 判定</button>
                        </div>

                        <FaceRadar faces={faces} src={activeSrc}
                            imageSize={selectedResult?.imageSize} selected={zoom?.index} onFocus={focusFace} />

                        <div className="panel-section">
                            <div className="panel-label">原因</div>
                            <div className="mt-2 text-sm leading-6 text-app-text-secondary">
                                {selectedResult?.scoreReason || selectedResult?.reason || '等待分析结果。'}
                            </div>
                        </div>

                        <div className="panel-section">
                            <div className="panel-label">引擎结果</div>
                            <div className="mt-3 space-y-2">
                                {fallbackEngineResults(selectedResult, displayScore).map((engine) => (
                                    <div key={engine.id || engine.name} className="engine-row">
                                        <div>
                                            <div className="text-sm font-medium text-app-text">{engine.name}</div>
                                            <div className="mt-1 text-xs leading-5 text-app-text-secondary">{engine.reason}</div>
                                        </div>
                                        <div className={`text-sm font-semibold ${engineTone(engine.verdict)}`}>{engine.score ? Math.round(engine.score) : '—'}</div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="panel-section">
                            <div className="panel-label">文件</div>
                            <div className="mt-3 grid grid-cols-[72px_1fr] gap-y-2 text-sm">
                                <div className="text-app-text-secondary">拍摄</div>
                                <div className="truncate text-app-text">{photoMetadata?.capturedAt || '—'}</div>
                                <div className="text-app-text-secondary">相机</div>
                                <div className="truncate text-app-text">{photoMetadata?.camera || '—'}</div>
                                <div className="text-app-text-secondary">镜头</div>
                                <div className="truncate text-app-text">{photoMetadata?.lens || '—'}</div>
                                <div className="text-app-text-secondary">尺寸</div>
                                <div className="truncate text-app-text">{photoMetadata?.width && photoMetadata?.height ? `${photoMetadata.width} × ${photoMetadata.height}` : '—'}</div>
                            </div>
                        </div>

                        <div className="panel-section">
                            <div className="panel-label">快捷键</div>
                            <div className="mt-2 text-sm text-app-text-secondary">
                                方向键切换 · C 双图对比 · 空格灯箱 · F 切换人脸 · Z 放大或还原 · 1–5 评级 · 0 清星 · ⌘/Ctrl + Z 撤销
                            </div>
                        </div>
                    </aside>
                </div>
            )}

            {!comparison && stackMode && activeGroup && (
                <div role="group" aria-label="当前连拍组" className="mt-2 flex shrink-0 items-center justify-center gap-1">
                    {activeGroup.size > 10 && <button type="button" className="toolbar-chip" aria-label="上一帧"
                        disabled={!groupIndex} onClick={() => selectMember(activeGroup.files[groupIndex - 1])}><ChevronLeft size={16} /></button>}
                    {activeGroup.files.slice(stripStart, stripStart + 10).map((name) => {
                        const src = getPhotoSrc(name, resultsByFile.get(name));
                        const best = name === activeGroup.bestFileName;
                        return (
                            <button key={name} type="button" title={name} aria-label={best ? `${name} 最佳帧` : name}
                                aria-pressed={name === activePhoto} onClick={() => selectMember(name)}
                                className={`relative h-12 w-16 overflow-hidden rounded border-2 text-xs ${name === activePhoto ? 'border-accent' : 'border-transparent'}`}>
                                {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : name}
                                {best && <Crown size={18} className="absolute left-0 top-0 rounded bg-black/75 p-0.5 text-amber-300" />}
                            </button>
                        );
                    })}
                    {activeGroup.size > 10 && <button type="button" className="toolbar-chip" aria-label="下一帧"
                        disabled={groupIndex === activeGroup.size - 1} onClick={() => selectMember(activeGroup.files[groupIndex + 1])}><ChevronRight size={16} /></button>}
                </div>
            )}
            {!comparison && <div className="filmstrip" style={{ contain: 'layout paint' }}>
                {items.length === 0 ? (
                    <div className="filmstrip-empty">{photos.length ? '没有符合筛选条件的照片' : '请选择项目并开始筛选。'}</div>
                ) : (
                    <VirtualFilmstrip items={items} activeFileName={representatives.get(activeGroup) || activePhoto}
                        onSelectFile={onSelectPhoto} />
                )}
            </div>}

            {isLightboxOpen && activePhoto ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-8" onClick={() => setIsLightboxOpen(false)}>
                    <div className="relative h-full w-full overflow-hidden" onClick={(event) => { if (zoom || event.target.closest('img,button')) event.stopPropagation(); }}>
                        <PhotoView key={activePhoto} name={activePhoto} faces={faces} zoom={zoom} src={activeSrc} pending={pendingPreview} />
                        <button type="button" className="absolute right-0 top-0 m-4 rounded-full bg-black/60 p-3 text-white hover:bg-black/80" onClick={() => setIsLightboxOpen(false)}>
                            <X className="h-5 w-5" />
                        </button>
                        <div className="absolute bottom-0 left-0 right-0 bg-black/60 px-5 py-3 text-sm text-white">{activePhoto} · {statusLabel(activeVerdict)} · {activeMeta.rating || 0} 星 · {activeIndex + 1} / {orderedPhotos.length}</div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
