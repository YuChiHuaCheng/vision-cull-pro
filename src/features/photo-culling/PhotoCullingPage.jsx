import React, { useMemo, useState } from 'react';
import {
    Check,
    ChevronLeft,
    ChevronRight,
    ChevronsUpDown,
    Cpu,
    Download,
    Expand,
    Eye,
    Flag,
    FolderOpen,
    Star,
    X,
} from 'lucide-react';
import { Bridge } from '../../shared/bridge/electron-bridge';
import { buildStats, resultMapFromScanResults, resolveVerdict, VERDICTS } from '../../shared/results/photo-results';

function statusLabel(verdict) {
    if (verdict === VERDICTS.KEEP) return '保留';
    if (verdict === VERDICTS.REJECT) return '淘汰';
    return '复核';
}

function inferPhotoType(filename = '') {
    const ext = filename.split('.').pop()?.toLowerCase();
    if (!ext) return 'JPG';
    if (['cr2', 'cr3', 'nef', 'nrw', 'arw', 'raf', 'dng'].includes(ext)) return 'RAW';
    if (ext === 'png') return 'PNG';
    return 'JPG';
}

function getProjectProgress(project, processedCount) {
    const total = project?.photoCount || 0;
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
                verdict: result.keep ? 'pass' : 'fail',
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
    return 'bg-warning text-black';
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
    setOverrides,
    onStartScan,
    isScanning,
    statusMessage,
    photoMetadata,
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

    const resultsByFile = useMemo(() => resultMapFromScanResults(scanResults), [scanResults]);
    const stats = useMemo(() => buildStats(photos, resultsByFile, overrides), [photos, resultsByFile, overrides]);
    const orderedPhotos = useMemo(() => {
        const nextPhotos = [...photos];
        if (sortMode === 'name') {
            nextPhotos.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        }
        return nextPhotos;
    }, [photos, sortMode]);

    const activePhoto = selectedPhoto && orderedPhotos.includes(selectedPhoto) ? selectedPhoto : (orderedPhotos[0] || null);
    const activeIndex = activePhoto ? orderedPhotos.indexOf(activePhoto) : -1;
    const selectedResult = activePhoto ? resultsByFile.get(activePhoto) : null;
    const activeOverride = activePhoto ? overrides[activePhoto] : null;
    const activeMeta = typeof activeOverride === 'object' && activeOverride ? activeOverride : {};
    const activeVerdict = activePhoto ? resolveVerdict(activePhoto, resultsByFile, overrides) : VERDICTS.UNKNOWN;
    const displayScore = getDisplayScore(selectedResult, activeVerdict === VERDICTS.KEEP ? 76 : activeVerdict === VERDICTS.REJECT ? 38 : 0);
    const progressPercent = getProjectProgress(currentProject, scanResults.length);
    const rawSelected = config.fileTypes.includes('raw');
    const exiftoolReady = Boolean(runtimeStatus?.exiftool?.available && runtimeStatus?.exiftool?.ready);
    const analyzerReady = Boolean(runtimeStatus?.analyzer?.available);
    const xmpEligibleFiles = orderedPhotos.filter((photo) => {
        const verdict = resolveVerdict(photo, resultsByFile, overrides);
        return verdict === VERDICTS.KEEP || verdict === VERDICTS.REJECT;
    });
    const xmpTargetFiles = xmpEligibleFiles.filter((photo) => {
        const verdict = resolveVerdict(photo, resultsByFile, overrides);
        if (xmpPolicy === 'keep') return verdict === VERDICTS.KEEP;
        if (xmpPolicy === 'reject') return verdict === VERDICTS.REJECT;
        return true;
    });

    const fileTypeOptions = [
        { key: 'raw', label: 'RAW' },
        { key: 'jpg', label: 'JPG' },
        { key: 'png', label: 'PNG' },
    ];

    const getPhotoSrc = (photo, result) => (
        result?.previewPath ? `local://${result.previewPath}` : `local://${currentProject.path}/${photo}`
    );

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

    const setVerdict = (fileName, verdict) => {
        setOverrides((prev) => {
            const current = typeof prev[fileName] === 'object' && prev[fileName] ? prev[fileName] : {};
            return { ...prev, [fileName]: { ...current, verdict } };
        });
    };

    const clearVerdict = (fileName) => {
        setOverrides((prev) => {
            const current = typeof prev[fileName] === 'object' && prev[fileName] ? prev[fileName] : {};
            if (current.starred || current.flagged) {
                return { ...prev, [fileName]: { ...current, verdict: VERDICTS.UNKNOWN } };
            }
            const next = { ...prev };
            delete next[fileName];
            return next;
        });
    };

    const togglePhotoMeta = (fileName, key) => {
        setOverrides((prev) => {
            const current = typeof prev[fileName] === 'object' && prev[fileName]
                ? prev[fileName]
                : { verdict: prev[fileName] };
            const nextMeta = { ...current, [key]: !current[key] };
            if (!nextMeta.verdict && !nextMeta.starred && !nextMeta.flagged) {
                const next = { ...prev };
                delete next[fileName];
                return next;
            }
            return { ...prev, [fileName]: nextMeta };
        });
    };

    const selectRelative = (direction) => {
        if (activeIndex < 0) return;
        const nextIndex = Math.max(0, Math.min(orderedPhotos.length - 1, activeIndex + direction));
        onSelectPhoto(orderedPhotos[nextIndex]);
    };

    const toggleSortMode = () => {
        setSortMode((prev) => (prev === 'time' ? 'name' : 'time'));
    };

    const handleExport = async () => {
        if (!currentProject || exportBusy) return;
        setExportBusy(true);
        setExportMessage('');
        try {
            const keepFiles = orderedPhotos.filter((photo) => resolveVerdict(photo, resultsByFile, overrides) === VERDICTS.KEEP);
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

            const xmpResults = xmpTargetFiles.map((fileName) => {
                const result = resultsByFile.get(fileName) || {};
                return {
                    ...result,
                    fileName,
                    keep: resolveVerdict(fileName, resultsByFile, overrides) === VERDICTS.KEEP,
                    tags: Array.isArray(result.tags) ? result.tags : [],
                };
            });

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
                        <img src={currentProject.coverPreview || 'https://picsum.photos/seed/current-project/300/300'} alt={currentProject.name} className="h-full w-full object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-app-text">{currentProject.name}</div>
                        <div className="mt-0.5 text-xs text-app-text-secondary">{currentProject.photoCount || 0} 张 · {progressPercent}%</div>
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
                        <select className="xmp-select" value={xmpPolicy} onChange={(event) => setXmpPolicy(event.target.value)}>
                            <option value="keep">保留</option>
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
                    <button type="button" className="btn-primary h-10 px-5" onClick={handleStart} disabled={isScanning}>
                        {isScanning ? '筛选中' : '开始筛选'}
                    </button>
                    <button type="button" className="btn-secondary h-10 px-4" onClick={handleExport} disabled={exportBusy}>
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

            <div className="culling-workbench">
                <main className="preview-stage">
                    {activePhoto ? (
                        <>
                            <button type="button" className="preview-step preview-step-left" onClick={() => selectRelative(-1)} disabled={activeIndex <= 0}>
                                <ChevronLeft className="h-5 w-5" />
                            </button>
                            <img
                                src={getPhotoSrc(activePhoto, selectedResult)}
                                alt={activePhoto}
                                className="preview-image"
                                onDoubleClick={() => setIsLightboxOpen(true)}
                            />
                            <button type="button" className="preview-step preview-step-right" onClick={() => selectRelative(1)} disabled={activeIndex >= orderedPhotos.length - 1}>
                                <ChevronRight className="h-5 w-5" />
                            </button>

                            <div className="preview-overlay-top">
                                <span>{activeIndex + 1} / {orderedPhotos.length}</span>
                                <span>{inferPhotoType(activePhoto)}</span>
                            </div>
                            <div className="preview-overlay-bottom">
                                <div className="min-w-0">
                                    <div className="truncate text-sm font-semibold text-white">{activePhoto}</div>
                                    <div className="mt-1 text-xs text-white/70">{selectedResult?.fileSize || photoMetadata?.fileSize || ''}</div>
                                </div>
                                <button type="button" className="dark-icon-button" onClick={() => setIsLightboxOpen(true)}>
                                    <Expand className="h-4 w-4" />
                                </button>
                            </div>
                        </>
                    ) : (
                        <div className="flex h-full items-center justify-center text-sm text-app-text-secondary">当前队列为空</div>
                    )}
                </main>

                <aside className="decision-panel">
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
                            <span>K</span>
                        </button>
                        <button type="button" className="decision-button decision-reject" onClick={() => activePhoto && setVerdict(activePhoto, VERDICTS.REJECT)}>
                            <X className="h-4 w-4" />
                            淘汰
                            <span>J</span>
                        </button>
                        <button type="button" className="decision-button decision-review" onClick={() => activePhoto && clearVerdict(activePhoto)}>
                            <Eye className="h-4 w-4" />
                            复核
                            <span>L</span>
                        </button>
                    </div>

                    <div className="mt-4 flex gap-2">
                        <button type="button" className={`icon-button ${activeMeta.starred ? 'choice-pill-active' : ''}`} onClick={() => activePhoto && togglePhotoMeta(activePhoto, 'starred')}>
                            <Star className="h-4 w-4" fill={activeMeta.starred ? 'currentColor' : 'none'} />
                        </button>
                        <button type="button" className={`icon-button ${activeMeta.flagged ? 'choice-pill-active' : ''}`} onClick={() => activePhoto && togglePhotoMeta(activePhoto, 'flagged')}>
                            <Flag className="h-4 w-4" fill={activeMeta.flagged ? 'currentColor' : 'none'} />
                        </button>
                    </div>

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
                        <div className="panel-label">队列</div>
                        <div className="mt-2 text-sm text-app-text-secondary">
                            已选 {stats.keep} · 已拒绝 {stats.reject} · 待复核 {Math.max(0, photos.length - stats.keep - stats.reject)}
                        </div>
                    </div>
                </aside>
            </div>

            <div className="filmstrip">
                {orderedPhotos.length === 0 ? (
                    <div className="filmstrip-empty">请选择项目并开始筛选。</div>
                ) : (
                    orderedPhotos.map((photo) => {
                        const result = resultsByFile.get(photo);
                        const verdict = resolveVerdict(photo, resultsByFile, overrides);
                        const active = photo === activePhoto;
                        return (
                            <button
                                key={photo}
                                type="button"
                                className={`filmstrip-item ${active ? 'filmstrip-item-active' : ''}`}
                                onClick={() => onSelectPhoto(photo)}
                            >
                                <img src={getPhotoSrc(photo, result)} alt={photo} className="h-full w-full object-cover" />
                                <span className={`filmstrip-verdict ${verdictTone(verdict)}`}>{statusLabel(verdict)}</span>
                            </button>
                        );
                    })
                )}
            </div>

            {isLightboxOpen && activePhoto ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-8" onClick={() => setIsLightboxOpen(false)}>
                    <div className="relative max-h-full max-w-full" onClick={(event) => event.stopPropagation()}>
                        <img
                            src={selectedResult?.previewPath ? `local://${selectedResult.previewPath}` : `local://${currentProject.path}/${activePhoto}`}
                            alt={activePhoto}
                            className="max-h-[88vh] max-w-[90vw] object-contain"
                        />
                        <button type="button" className="absolute right-0 top-0 m-4 rounded-full bg-black/60 p-3 text-white hover:bg-black/80" onClick={() => setIsLightboxOpen(false)}>
                            <X className="h-5 w-5" />
                        </button>
                        <div className="absolute bottom-0 left-0 right-0 bg-black/60 px-5 py-3 text-sm text-white">{activePhoto}</div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
