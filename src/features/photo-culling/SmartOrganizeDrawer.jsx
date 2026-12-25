import React, { useEffect, useMemo, useState } from 'react';
import {
    Camera,
    Check,
    ClipboardCheck,
    Clock,
    Crown,
    Edit3,
    Filter,
    GitMerge,
    Layers,
    LockKeyhole,
    RefreshCw,
    RotateCcw,
    Sliders,
    Sparkles,
    Users,
    X,
} from 'lucide-react';
import RightDrawer from '../../shared/motion/RightDrawer';
import { computeFaceCropStyle } from '../../shared/results/cross-frame-faces';
import {
    formatClockTime,
    formatOffsetSeconds,
    suggestCameraOffsetSeconds,
    UNKNOWN_CAMERA_KEY,
} from '../../shared/results/timeline-sync';
import {
    planProtectedTargetAdjustment,
    suggestDeliverablesFromTimeline,
} from '../../shared/results/smart-cull';
import { createDeliverableItem, linkPhotosToDeliverable } from '../../shared/results/deliverables';

const TABS = [
    { key: 'cameras', label: '多机位时间线', icon: Camera },
    { key: 'people', label: '人物与主角', icon: Users },
    { key: 'scenes', label: '场景与配额', icon: Layers },
];

export default function SmartOrganizeDrawer({
    open,
    initialTab = 'cameras',
    onClose,
    photos = [],
    projectCards = [],
    resultsByFile,
    overrides = {},
    photoMeta = {},
    pairIndex = null,
    combineRawJpg = true,
    deliverables = [],
    setDeliverables,
    activePhoto = '',
    getPhotoSrc,
    // Multi-camera
    cameraRoster,
    cameraOffsets = {},
    setCameraOffsets,
    cameraFilter = 'all',
    onChangeCameraFilter,
    isBackfillingCameraMeta = false,
    onBackfillCameraMetadata,
    // People
    personIndex,
    personOverrides = {},
    setPersonOverrides,
    personFilter = 'all',
    onChangePersonFilter,
    // Scenes
    sceneIndex,
    sceneOverrides = {},
    setSceneOverrides,
    sceneFilter = 'all',
    onChangeSceneFilter,
    burstGroups = [],
    // Actions
    onApplySmartAdjust,
    onJumpToPhoto,
    onRescanProject,
    onShowNotice,
    isScanning = false,
}) {
    const [tab, setTab] = useState(initialTab);
    useEffect(() => {
        if (open && initialTab) setTab(initialTab);
    }, [open, initialTab]);
    const [syncAnchorFile, setSyncAnchorFile] = useState('');
    const [syncTargetFile, setSyncTargetFile] = useState('');
    const [editingPersonId, setEditingPersonId] = useState(null);
    const [editingPersonName, setEditingPersonName] = useState('');
    const [editingSceneId, setEditingSceneId] = useState(null);
    const [editingSceneTitle, setEditingSceneTitle] = useState('');
    const [adjustScopeKey, setAdjustScopeKey] = useState('project');
    const [adjustTargetCount, setAdjustTargetCount] = useState(null);
    const [adjustDemoteTo, setAdjustDemoteTo] = useState('review');

    const cameras = cameraRoster?.cameras || [];
    const timelineRange = cameraRoster?.timelineRange || null;
    const unknownCamera = cameras.find((c) => c.cameraKey === UNKNOWN_CAMERA_KEY);

    const updateOffset = (cameraKey, nextSeconds) => {
        if (!setCameraOffsets || !cameraKey) return;
        const rounded = Math.round(Number(nextSeconds) || 0);
        setCameraOffsets((prev) => {
            const next = { ...(prev || {}) };
            if (rounded === 0) delete next[cameraKey];
            else next[cameraKey] = rounded;
            return next;
        });
    };

    const syncSuggestion = useMemo(() => {
        if (!syncAnchorFile || !syncTargetFile) return null;
        return suggestCameraOffsetSeconds(
            syncAnchorFile,
            syncTargetFile,
            resultsByFile,
            cameraOffsets,
            cameraRoster?.cameraByFile
        );
    }, [syncAnchorFile, syncTargetFile, resultsByFile, cameraOffsets, cameraRoster?.cameraByFile]);

    const handleApplySyncSuggestion = () => {
        if (!syncSuggestion) return;
        updateOffset(syncSuggestion.targetCamera, syncSuggestion.offsetSeconds);
        onShowNotice?.(
            `已将「${syncSuggestion.targetCamera}」时间偏移对齐至 ${formatOffsetSeconds(syncSuggestion.offsetSeconds)}`
        );
    };

    // Person override helpers
    const commitPersonName = (clusterId) => {
        const clean = editingPersonName.trim();
        setPersonOverrides?.((prev) => {
            const names = { ...(prev?.names || {}) };
            if (clean) names[clusterId] = clean;
            else delete names[clusterId];
            return { ...(prev || {}), names };
        });
        setEditingPersonId(null);
        setEditingPersonName('');
    };

    const toggleProtagonistPin = (cluster) => {
        setPersonOverrides?.((prev) => {
            const pinned = { ...(prev?.pinned || {}) };
            pinned[cluster.id] = !cluster.isProtagonist;
            return { ...(prev || {}), pinned };
        });
    };

    const mergePersonInto = (sourceId, targetId) => {
        if (!sourceId || !targetId || sourceId === targetId) return;
        setPersonOverrides?.((prev) => ({
            ...(prev || {}),
            mergedInto: { ...(prev?.mergedInto || {}), [sourceId]: targetId },
        }));
        if (personFilter === sourceId) onChangePersonFilter?.(targetId);
        onShowNotice?.('已合并两位人物分组');
    };

    // Scene override helpers
    const commitSceneTitle = (sceneId) => {
        const clean = editingSceneTitle.trim();
        setSceneOverrides?.((prev) => {
            const names = { ...(prev?.names || {}) };
            if (clean) names[sceneId] = clean;
            else delete names[sceneId];
            return { ...(prev || {}), names };
        });
        setEditingSceneId(null);
        setEditingSceneTitle('');
    };

    const mergeSceneWithPrevious = (sceneId) => {
        setSceneOverrides?.((prev) => ({
            ...(prev || {}),
            mergedWithPrev: [...new Set([...(prev?.mergedWithPrev || []), sceneId])],
        }));
        if (sceneFilter === sceneId) onChangeSceneFilter?.('all');
        onShowNotice?.('已合并至上一场景');
    };

    const resetSceneOverrides = () => {
        setSceneOverrides?.({ names: {}, mergedWithPrev: [] });
        onShowNotice?.('已恢复自动场景分段');
    };

    // Deliverable suggestions from timeline/scenes/people
    const deliverableSuggestions = useMemo(
        () => suggestDeliverablesFromTimeline({
            segments: sceneIndex?.segments || [],
            burstGroups,
            personIndex,
            existingDeliverables: deliverables,
        }),
        [sceneIndex?.segments, burstGroups, personIndex, deliverables]
    );

    const acceptDeliverableSuggestion = (sug) => {
        if (!setDeliverables || !sug) return;
        setDeliverables((prev) => {
            if (sug.action === 'link_existing' && sug.targetDeliverableId) {
                return prev.map((item) => (
                    item.id === sug.targetDeliverableId
                        ? linkPhotosToDeliverable(item, sug.photoFiles)
                        : item
                ));
            }
            const created = createDeliverableItem({
                title: sug.title,
                minCount: sug.minCount,
                requirePrimary: sug.requirePrimary,
                requireBackup: sug.requireBackup,
                teaserPromised: sug.teaserPromised,
                photoFiles: sug.photoFiles,
            });
            return created ? [...prev, created] : prev;
        });
        onShowNotice?.(
            sug.action === 'link_existing'
                ? `已为必交项「${sug.title}」预填 ${sug.photoFiles.length} 张候选照片`
                : `已添加必交项「${sug.title}」（关联 ${sug.photoFiles.length} 张）`
        );
    };

    const acceptAllDeliverableSuggestions = () => {
        if (!setDeliverables || !deliverableSuggestions.length) return;
        setDeliverables((prev) => {
            let next = [...prev];
            for (const sug of deliverableSuggestions) {
                if (sug.action === 'link_existing' && sug.targetDeliverableId) {
                    next = next.map((item) => (
                        item.id === sug.targetDeliverableId
                            ? linkPhotosToDeliverable(item, sug.photoFiles)
                            : item
                    ));
                } else if (!next.some((item) => item.title === sug.title)) {
                    const created = createDeliverableItem({
                        title: sug.title,
                        minCount: sug.minCount,
                        requirePrimary: sug.requirePrimary,
                        requireBackup: sug.requireBackup,
                        teaserPromised: sug.teaserPromised,
                        photoFiles: sug.photoFiles,
                    });
                    if (created) next.push(created);
                }
            }
            return next;
        });
        onShowNotice?.(`已按时间线预填 ${deliverableSuggestions.length} 项必交清单`);
    };

    // Protected Target-Count Adjustment scopes
    const adjustScopes = useMemo(() => {
        const list = [
            { key: 'project', label: `全项目 (${projectCards.length} 张)`, files: projectCards },
        ];
        for (const seg of (sceneIndex?.segments || [])) {
            list.push({
                key: `scene:${seg.id}`,
                label: `${seg.title} · ${seg.timeRangeLabel} (${seg.photoCount} 张)`,
                files: seg.files,
            });
        }
        for (const cluster of (personIndex?.clusters || []).slice(0, 8)) {
            list.push({
                key: `person:${cluster.id}`,
                label: `人物 · ${cluster.name} (${cluster.photoCount} 张)`,
                files: cluster.photoFiles,
            });
        }
        for (const cam of cameras) {
            if (cam.cameraKey === UNKNOWN_CAMERA_KEY) continue;
            list.push({
                key: `camera:${cam.cameraKey}`,
                label: `机身 · ${cam.label} (${cam.count} 张)`,
                files: cam.files,
            });
        }
        return list;
    }, [projectCards, sceneIndex?.segments, personIndex?.clusters, cameras]);

    const activeAdjustScope = adjustScopes.find((s) => s.key === adjustScopeKey) || adjustScopes[0];
    const effectiveAdjustTarget = useMemo(() => {
        const baseFiles = activeAdjustScope?.files || [];
        if (adjustTargetCount != null) {
            return Math.max(0, Math.min(baseFiles.length, adjustTargetCount));
        }
        // Default slider to current keep count
        const probe = planProtectedTargetAdjustment({
            scopeFiles: baseFiles,
            targetKeepCount: 0,
            resultsByFile,
            overrides,
            photoMeta,
            deliverables,
            pairByFile: combineRawJpg ? pairIndex?.pairByFile : null,
            demoteTo: adjustDemoteTo,
        });
        return probe.currentKeepCount;
    }, [activeAdjustScope, adjustTargetCount, resultsByFile, overrides, photoMeta, deliverables, combineRawJpg, pairIndex, adjustDemoteTo]);

    const adjustPlan = useMemo(
        () => planProtectedTargetAdjustment({
            scopeFiles: activeAdjustScope?.files || [],
            targetKeepCount: effectiveAdjustTarget,
            resultsByFile,
            overrides,
            photoMeta,
            deliverables,
            pairByFile: combineRawJpg ? pairIndex?.pairByFile : null,
            demoteTo: adjustDemoteTo,
        }),
        [activeAdjustScope, effectiveAdjustTarget, resultsByFile, overrides, photoMeta, deliverables, combineRawJpg, pairIndex, adjustDemoteTo]
    );

    const activeFilterCount = [
        cameraFilter !== 'all',
        personFilter !== 'all',
        sceneFilter !== 'all',
    ].filter(Boolean).length;

    return (
        <RightDrawer
            open={open}
            onClose={onClose}
            title="多机位与智能整理"
            subtitle="机身时间线同步 · 人物主角聚类 · 场景分段与保底配额"
            ariaLabel="多机位与智能整理抽屉"
            width={460}
        >
            <div className="space-y-4">
                {/* 3-Tab Switcher */}
                <div className="grid grid-cols-3 gap-1 rounded-[5px] border border-app-border bg-input p-0.5">
                    {TABS.map((item) => {
                        const Icon = item.icon;
                        const active = tab === item.key;
                        return (
                            <button
                                key={item.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setTab(item.key)}
                                className={`flex items-center justify-center gap-1.5 rounded-[4px] py-1.5 text-[11px] font-medium transition-colors ${
                                    active
                                        ? 'bg-card-soft text-app-text'
                                        : 'text-app-text-secondary hover:text-app-text'
                                }`}
                            >
                                <Icon className="h-3.5 w-3.5 shrink-0" />
                                <span>{item.label}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Active Filter Banner */}
                {activeFilterCount > 0 && (
                    <div className="flex items-center justify-between gap-2 rounded-[5px] border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px] text-app-text">
                        <span className="truncate">
                            当前已启用：
                            {[
                                cameraFilter !== 'all' ? `机身 ${cameraFilter}` : null,
                                personFilter === 'protagonists'
                                    ? '仅看主角'
                                    : (personFilter !== 'all' ? `人物 ${personIndex?.byId?.get?.(personFilter)?.name || ''}` : null),
                                sceneFilter !== 'all' ? `场景 ${sceneIndex?.byId?.get?.(sceneFilter)?.title || ''}` : null,
                            ].filter(Boolean).join(' · ')}
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                onChangeCameraFilter?.('all');
                                onChangePersonFilter?.('all');
                                onChangeSceneFilter?.('all');
                            }}
                            className="shrink-0 text-[10.5px] font-medium text-accent hover:underline"
                        >
                            清除
                        </button>
                    </div>
                )}

                {/* ==================== TAB 1: MULTI-CAMERA TIMELINE ==================== */}
                {tab === 'cameras' && (
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <div className="text-[11px] text-app-text-secondary">
                                检测到 <span className="font-mono text-app-text">{cameraRoster?.knownCameraCount || 0}</span> 台机身
                                {cameraRoster?.activeOffsetCount > 0 && (
                                    <span className="ml-1.5 text-accent">
                                        · {cameraRoster.activeOffsetCount} 台已校准时钟
                                    </span>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5">
                                {onBackfillCameraMetadata && (
                                    <button
                                        type="button"
                                        disabled={isBackfillingCameraMeta || !photos.length}
                                        onClick={onBackfillCameraMetadata}
                                        className="btn-secondary h-6 px-2 text-[10.5px]"
                                        title="批量读取目录内所有照片的相机机身、镜头与 EXIF 拍摄时间"
                                    >
                                        <RefreshCw className={`h-3 w-3 ${isBackfillingCameraMeta ? 'animate-spin' : ''}`} />
                                        <span>{isBackfillingCameraMeta ? '读取中…' : '补读机身 EXIF'}</span>
                                    </button>
                                )}
                                {cameraRoster?.activeOffsetCount > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setCameraOffsets?.({})}
                                        className="btn-secondary h-6 px-2 text-[10.5px]"
                                        title="将所有机身时间偏移归零"
                                    >
                                        <RotateCcw className="h-3 w-3" />
                                        <span>全部归零</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {unknownCamera && unknownCamera.count > 0 && cameraRoster.knownCameraCount === 0 && (
                            <div className="rounded-[5px] border border-app-border bg-input px-3 py-2.5 text-[11px] text-app-text-secondary">
                                当前项目有 {unknownCamera.count} 张照片尚未写入机身 EXIF 缓存（常见于旧版本扫描结果或无 EXIF 示例图）。可点击上方「补读机身 EXIF」快速读取原片拍摄时间与机身型号。
                            </div>
                        )}

                        {/* Multi-track mini timeline */}
                        {timelineRange && cameras.length > 0 && (
                            <div className="rounded-[5px] border border-app-border bg-input p-2.5">
                                <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-app-text-tertiary">
                                    <span>统一时间线 · {formatClockTime(timelineRange.minMs)}</span>
                                    <span>{formatClockTime(timelineRange.maxMs)}</span>
                                </div>
                                <div className="space-y-1.5">
                                    {cameras.map((cam) => {
                                        const span = Math.max(1, timelineRange.maxMs - timelineRange.minMs);
                                        const leftPct = cam.adjustedMinTimeMs != null
                                            ? Math.max(0, Math.min(96, ((cam.adjustedMinTimeMs - timelineRange.minMs) / span) * 100))
                                            : 0;
                                        const widthPct = cam.adjustedMinTimeMs != null && cam.adjustedMaxTimeMs != null
                                            ? Math.max(4, Math.min(100 - leftPct, ((cam.adjustedMaxTimeMs - cam.adjustedMinTimeMs) / span) * 100))
                                            : 100;
                                        return (
                                            <div key={cam.cameraKey} className="space-y-0.5">
                                                <div className="flex items-center justify-between text-[10px]">
                                                    <span className="truncate text-app-text-secondary">{cam.label}</span>
                                                    <span className="font-mono text-app-text-tertiary">
                                                        {cam.offsetSeconds !== 0 ? formatOffsetSeconds(cam.offsetSeconds) : `${cam.count} 张`}
                                                    </span>
                                                </div>
                                                <div className="relative h-2 w-full overflow-hidden rounded-full bg-page">
                                                    <div
                                                        className={`absolute top-0 h-full rounded-full ${
                                                            cameraFilter === cam.cameraKey
                                                                ? 'bg-accent'
                                                                : cam.cameraKey === UNKNOWN_CAMERA_KEY
                                                                    ? 'bg-app-text-tertiary/40'
                                                                    : 'bg-success/75'
                                                        }`}
                                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Per-camera cards */}
                        <div className="space-y-2">
                            {cameras.map((cam) => {
                                const isFiltered = cameraFilter === cam.cameraKey;
                                return (
                                    <div
                                        key={cam.cameraKey}
                                        className={`rounded-[5px] border p-2.5 transition-colors ${
                                            isFiltered
                                                ? 'border-accent/55 bg-accent/[0.06]'
                                                : 'border-app-border bg-input'
                                        }`}
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <Camera className="h-3.5 w-3.5 shrink-0 text-app-text-secondary" />
                                                    <span className="truncate text-xs font-medium text-app-text">{cam.label}</span>
                                                    <span className="rounded-[3px] border border-app-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-app-text-secondary">
                                                        {cam.count} 张
                                                    </span>
                                                </div>
                                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-app-text-tertiary">
                                                    <span>
                                                        {formatClockTime(cam.adjustedMinTimeMs)} – {formatClockTime(cam.adjustedMaxTimeMs)}
                                                    </span>
                                                    {cam.lenses.length > 0 && (
                                                        <span className="truncate">{cam.lenses.slice(0, 2).join(' / ')}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => onChangeCameraFilter?.(isFiltered ? 'all' : cam.cameraKey)}
                                                className={`shrink-0 rounded-[4px] border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                                                    isFiltered
                                                        ? 'border-accent bg-accent/15 text-accent'
                                                        : 'border-app-border bg-card text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                                }`}
                                            >
                                                <span className="inline-flex items-center gap-1">
                                                    <Filter className="h-2.5 w-2.5" />
                                                    {isFiltered ? '取消筛选' : '仅看此机身'}
                                                </span>
                                            </button>
                                        </div>

                                        {/* Clock offset adjuster */}
                                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-app-border/70 pt-2">
                                            <span className="inline-flex items-center gap-1 text-[10.5px] text-app-text-secondary">
                                                <Clock className="h-3 w-3" />
                                                时间偏移
                                                <span className={`font-mono ${cam.offsetSeconds !== 0 ? 'text-accent' : 'text-app-text-tertiary'}`}>
                                                    ({formatOffsetSeconds(cam.offsetSeconds)})
                                                </span>
                                            </span>
                                            <div className="flex items-center gap-1 font-mono text-[10px]">
                                                {[-60, -1, 1, 60].map((delta) => (
                                                    <button
                                                        key={delta}
                                                        type="button"
                                                        onClick={() => updateOffset(cam.cameraKey, cam.offsetSeconds + delta)}
                                                        className="rounded-[3px] border border-app-border bg-card px-1.5 py-0.5 text-app-text-secondary hover:border-app-border-strong hover:text-app-text"
                                                    >
                                                        {delta > 0 ? `+${delta}s` : `${delta}s`}
                                                    </button>
                                                ))}
                                                <input
                                                    type="number"
                                                    aria-label={`${cam.label} 时间偏移秒数`}
                                                    value={cam.offsetSeconds}
                                                    onChange={(e) => updateOffset(cam.cameraKey, e.target.value)}
                                                    className="input-field h-6 w-[62px] px-1.5 text-right font-mono text-[10.5px]"
                                                    title="直接输入偏移秒数（正数推后，负数提前）"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Reference frame one-click clock sync */}
                        {cameras.length >= 2 && (
                            <div className="space-y-2 rounded-[5px] border border-app-border bg-input p-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-medium text-app-text">参考帧一键对齐时钟</span>
                                    <span className="text-[10px] text-app-text-tertiary">选两台机身拍到同一瞬间的照片</span>
                                </div>
                                <div className="grid grid-cols-1 gap-2">
                                    <label className="space-y-1">
                                        <span className="text-[10.5px] text-app-text-secondary">基准机身参考帧（时间不变）</span>
                                        <div className="flex items-center gap-1.5">
                                            <select
                                                className="input-field h-7 flex-1 text-[11px]"
                                                value={syncAnchorFile}
                                                onChange={(e) => setSyncAnchorFile(e.target.value)}
                                            >
                                                <option value="">选择基准照片…</option>
                                                {projectCards.slice(0, 300).map((f) => (
                                                    <option key={f} value={f}>
                                                        [{cameraRoster?.cameraByFile?.get(f) || '未知'}] {f}
                                                    </option>
                                                ))}
                                            </select>
                                            {activePhoto && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSyncAnchorFile(activePhoto)}
                                                    className="btn-secondary h-7 shrink-0 px-2 text-[10px]"
                                                >
                                                    用当前帧
                                                </button>
                                            )}
                                        </div>
                                    </label>
                                    <label className="space-y-1">
                                        <span className="text-[10.5px] text-app-text-secondary">待校准机身对应帧（将调整该机身偏移）</span>
                                        <div className="flex items-center gap-1.5">
                                            <select
                                                className="input-field h-7 flex-1 text-[11px]"
                                                value={syncTargetFile}
                                                onChange={(e) => setSyncTargetFile(e.target.value)}
                                            >
                                                <option value="">选择对应照片…</option>
                                                {projectCards.slice(0, 300).map((f) => (
                                                    <option key={f} value={f}>
                                                        [{cameraRoster?.cameraByFile?.get(f) || '未知'}] {f}
                                                    </option>
                                                ))}
                                            </select>
                                            {activePhoto && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSyncTargetFile(activePhoto)}
                                                    className="btn-secondary h-7 shrink-0 px-2 text-[10px]"
                                                >
                                                    用当前帧
                                                </button>
                                            )}
                                        </div>
                                    </label>
                                </div>
                                {syncSuggestion ? (
                                    <div className="flex items-center justify-between gap-2 rounded-[4px] border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px]">
                                        <span className="text-app-text">
                                            「{syncSuggestion.targetCamera}」需偏移{' '}
                                            <span className="font-mono font-semibold text-accent">
                                                {formatOffsetSeconds(syncSuggestion.offsetSeconds)}
                                            </span>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={handleApplySyncSuggestion}
                                            className="btn-primary h-6 px-2.5 text-[10.5px]"
                                        >
                                            应用对齐
                                        </button>
                                    </div>
                                ) : (syncAnchorFile && syncTargetFile) ? (
                                    <div className="text-[10.5px] text-warning">
                                        请选择两台不同机身、且均含有效拍摄时间的照片。
                                    </div>
                                ) : null}
                            </div>
                        )}
                    </div>
                )}

                {/* ==================== TAB 2: PEOPLE & PROTAGONISTS ==================== */}
                {tab === 'people' && (
                    <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <div className="text-[11px] text-app-text-secondary">
                                聚类 <span className="font-mono text-app-text">{personIndex?.clusters?.length || 0}</span> 位人物
                                · 主角 <span className="font-mono text-accent">{personIndex?.protagonistIds?.length || 0}</span> 位
                            </div>
                            <div className="flex items-center gap-1.5">
                                {(personIndex?.protagonistIds?.length || 0) > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => onChangePersonFilter?.(personFilter === 'protagonists' ? 'all' : 'protagonists')}
                                        className={`h-6 rounded-[4px] border px-2 text-[10.5px] font-medium transition-colors ${
                                            personFilter === 'protagonists'
                                                ? 'border-accent bg-accent/15 text-accent'
                                                : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                        }`}
                                    >
                                        <span className="inline-flex items-center gap-1">
                                            <Crown className="h-3 w-3" />
                                            {personFilter === 'protagonists' ? '取消仅看主角' : '仅看主角'}
                                        </span>
                                    </button>
                                )}
                                {(Object.keys(personOverrides?.mergedInto || {}).length > 0 || Object.keys(personOverrides?.pinned || {}).length > 0) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPersonOverrides?.({ names: {}, pinned: {}, mergedInto: {}, excludedFaces: [] });
                                            onChangePersonFilter?.('all');
                                        }}
                                        className="btn-secondary h-6 px-2 text-[10.5px]"
                                    >
                                        重置分组
                                    </button>
                                )}
                            </div>
                        </div>

                        {!personIndex?.hasDescriptors ? (
                            <div className="space-y-2.5 rounded-[5px] border border-app-border bg-input p-3.5 text-center">
                                <div className="text-xs font-medium text-app-text">尚未提取人物面部特征</div>
                                <div className="text-[11px] text-app-text-secondary">
                                    该项目由旧版本扫描或尚未完成本地质检。重新质检一次后，离线引擎将为每张人脸生成紧凑特征向量，自动完成全项目人物聚类与主角识别（原有人工判定和星级完全保留）。
                                </div>
                                {onRescanProject && (
                                    <button
                                        type="button"
                                        disabled={isScanning}
                                        onClick={() => {
                                            onClose?.();
                                            onRescanProject();
                                        }}
                                        className="btn-primary h-7 px-3 text-[11px]"
                                    >
                                        <Sparkles className="h-3 w-3" />
                                        {isScanning ? '正在质检…' : '重新质检并提取人物特征'}
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {personIndex.clusters.map((cluster) => {
                                    const repSrc = getPhotoSrc?.(cluster.representative.fileName, resultsByFile?.get?.(cluster.representative.fileName));
                                    const cropStyle = repSrc && cluster.representative.box
                                        ? computeFaceCropStyle(repSrc, cluster.representative.box, 1.55)
                                        : null;
                                    const isFiltered = personFilter === cluster.id;
                                    const isEditing = editingPersonId === cluster.id;
                                    const otherClusters = personIndex.clusters.filter((c) => c.id !== cluster.id);

                                    return (
                                        <div
                                            key={cluster.id}
                                            className={`rounded-[5px] border p-2.5 transition-colors ${
                                                isFiltered
                                                    ? 'border-accent/55 bg-accent/[0.07]'
                                                    : 'border-app-border bg-input'
                                            }`}
                                        >
                                            <div className="flex items-center gap-2.5">
                                                {/* Face thumbnail */}
                                                <button
                                                    type="button"
                                                    onClick={() => onJumpToPhoto?.(cluster.representative.fileName)}
                                                    title="点击定位代表照片"
                                                    className="relative h-12 w-12 shrink-0 overflow-hidden rounded-[4px] border border-app-border bg-stage"
                                                >
                                                    {cropStyle ? (
                                                        <div
                                                            aria-label={cluster.name}
                                                            className="h-full w-full"
                                                            style={cropStyle}
                                                        />
                                                    ) : repSrc ? (
                                                        <img
                                                            src={repSrc}
                                                            alt={cluster.name}
                                                            className="h-full w-full object-cover"
                                                        />
                                                    ) : null}
                                                    {cluster.isProtagonist && (
                                                        <span className="absolute bottom-0.5 right-0.5 rounded-[2px] bg-accent/90 p-0.5 text-page">
                                                            <Crown className="h-2.5 w-2.5" />
                                                        </span>
                                                    )}
                                                </button>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-1.5">
                                                        {isEditing ? (
                                                            <form
                                                                className="flex flex-1 items-center gap-1"
                                                                onSubmit={(e) => {
                                                                    e.preventDefault();
                                                                    commitPersonName(cluster.id);
                                                                }}
                                                            >
                                                                <input
                                                                    type="text"
                                                                    autoFocus
                                                                    value={editingPersonName}
                                                                    onChange={(e) => setEditingPersonName(e.target.value)}
                                                                    placeholder="如：新娘 / 新郎 / 主讲人"
                                                                    className="input-field h-6 flex-1 px-1.5 text-[11px]"
                                                                />
                                                                <button type="submit" className="icon-button h-6 w-6 text-success">
                                                                    <Check className="h-3 w-3" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setEditingPersonId(null)}
                                                                    className="icon-button h-6 w-6"
                                                                >
                                                                    <X className="h-3 w-3" />
                                                                </button>
                                                            </form>
                                                        ) : (
                                                            <>
                                                                <span className="truncate text-xs font-medium text-app-text">
                                                                    {cluster.name}
                                                                </span>
                                                                {cluster.isProtagonist && (
                                                                    <span className="rounded-[3px] border border-accent/45 bg-accent/10 px-1 py-0.5 font-mono text-[9.5px] text-accent">
                                                                        主角
                                                                    </span>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    title="重命名人物"
                                                                    onClick={() => {
                                                                        setEditingPersonId(cluster.id);
                                                                        setEditingPersonName(cluster.hasCustomName ? cluster.name : '');
                                                                    }}
                                                                    className="text-app-text-tertiary hover:text-app-text"
                                                                >
                                                                    <Edit3 className="h-3 w-3" />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                    <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-app-text-tertiary">
                                                        <span>出现 {cluster.photoCount} 张</span>
                                                        <span className="text-success">保留 {cluster.keepCount}</span>
                                                        {cluster.reviewCount > 0 && (
                                                            <span className="text-warning">待定 {cluster.reviewCount}</span>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="flex shrink-0 flex-col items-end gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => onChangePersonFilter?.(isFiltered ? 'all' : cluster.id)}
                                                        className={`rounded-[4px] border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                                                            isFiltered
                                                                ? 'border-accent bg-accent/15 text-accent'
                                                                : 'border-app-border bg-card text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                                        }`}
                                                    >
                                                        {isFiltered ? '已筛选' : '只看 TA'}
                                                    </button>
                                                    <div className="flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleProtagonistPin(cluster)}
                                                            title={cluster.isProtagonist ? '取消主角标记' : '标记为主角'}
                                                            className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] ${
                                                                cluster.isProtagonist
                                                                    ? 'border-accent/45 text-accent'
                                                                    : 'border-app-border text-app-text-tertiary hover:text-app-text'
                                                            }`}
                                                        >
                                                            {cluster.isProtagonist ? '取消主角' : '设为主角'}
                                                        </button>
                                                        {otherClusters.length > 0 && (
                                                            <select
                                                                aria-label={`合并 ${cluster.name} 到其他人物`}
                                                                value=""
                                                                onChange={(e) => {
                                                                    if (e.target.value) mergePersonInto(cluster.id, e.target.value);
                                                                }}
                                                                className="h-5 max-w-[68px] rounded-[3px] border border-app-border bg-card px-1 text-[10px] text-app-text-secondary"
                                                            >
                                                                <option value="">合并…</option>
                                                                {otherClusters.slice(0, 12).map((target) => (
                                                                    <option key={target.id} value={target.id}>
                                                                        → {target.name}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* ==================== TAB 3: SCENES, PRE-FILL & PROTECTED QUOTA ==================== */}
                {tab === 'scenes' && (
                    <div className="space-y-4">
                        {/* Scene timeline segments */}
                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-medium text-app-text-secondary">
                                    自动场景分段（{sceneIndex?.segments?.length || 0} 段）
                                </span>
                                {((sceneOverrides?.mergedWithPrev?.length || 0) > 0 || Object.keys(sceneOverrides?.names || {}).length > 0) && (
                                    <button
                                        type="button"
                                        onClick={resetSceneOverrides}
                                        className="text-[10.5px] text-app-text-tertiary hover:text-app-text hover:underline"
                                    >
                                        恢复默认分段
                                    </button>
                                )}
                            </div>
                            <div className="max-h-[230px] space-y-1.5 overflow-y-auto pr-0.5">
                                {(sceneIndex?.segments || []).map((seg, idx) => {
                                    const isFiltered = sceneFilter === seg.id;
                                    const isEditing = editingSceneId === seg.id;
                                    return (
                                        <div
                                            key={seg.id}
                                            className={`rounded-[5px] border p-2 transition-colors ${
                                                isFiltered
                                                    ? 'border-accent/55 bg-accent/[0.07]'
                                                    : 'border-app-border bg-input'
                                            }`}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="font-mono text-[10px] text-accent">
                                                            {seg.timeRangeLabel}
                                                        </span>
                                                        {isEditing ? (
                                                            <form
                                                                className="flex flex-1 items-center gap-1"
                                                                onSubmit={(e) => {
                                                                    e.preventDefault();
                                                                    commitSceneTitle(seg.id);
                                                                }}
                                                            >
                                                                <input
                                                                    type="text"
                                                                    autoFocus
                                                                    value={editingSceneTitle}
                                                                    onChange={(e) => setEditingSceneTitle(e.target.value)}
                                                                    className="input-field h-5 flex-1 px-1.5 text-[11px]"
                                                                />
                                                                <button type="submit" className="text-success">
                                                                    <Check className="h-3 w-3" />
                                                                </button>
                                                            </form>
                                                        ) : (
                                                            <>
                                                                <span className="truncate text-xs font-medium text-app-text">
                                                                    {seg.title}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    title="重命名场景"
                                                                    onClick={() => {
                                                                        setEditingSceneId(seg.id);
                                                                        setEditingSceneTitle(seg.title);
                                                                    }}
                                                                    className="text-app-text-tertiary hover:text-app-text"
                                                                >
                                                                    <Edit3 className="h-2.5 w-2.5" />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[10px] text-app-text-tertiary">
                                                        <span>{seg.photoCount} 张</span>
                                                        <span className="text-success">留 {seg.keepCount}</span>
                                                        {seg.reviewCount > 0 && <span className="text-warning">待 {seg.reviewCount}</span>}
                                                        {seg.maxFaces > 0 && <span>最多 {seg.maxFaces} 人</span>}
                                                        {seg.cameras.length > 1 && <span>{seg.cameras.length} 机位</span>}
                                                    </div>
                                                </div>
                                                <div className="flex shrink-0 items-center gap-1">
                                                    {idx > 0 && (
                                                        <button
                                                            type="button"
                                                            title="合并至上一场景"
                                                            onClick={() => mergeSceneWithPrevious(seg.id)}
                                                            className="icon-button h-6 w-6"
                                                        >
                                                            <GitMerge className="h-3 w-3" />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => onChangeSceneFilter?.(isFiltered ? 'all' : seg.id)}
                                                        className={`rounded-[4px] border px-2 py-0.5 text-[10.5px] font-medium ${
                                                            isFiltered
                                                                ? 'border-accent bg-accent/15 text-accent'
                                                                : 'border-app-border bg-card text-app-text-secondary hover:text-app-text'
                                                        }`}
                                                    >
                                                        {isFiltered ? '取消' : '筛选'}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Smart deliverable pre-fill */}
                        {setDeliverables && (
                            <div className="space-y-2 rounded-[5px] border border-app-border bg-input p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-app-text">
                                        <ClipboardCheck className="h-3.5 w-3.5 text-accent" />
                                        <span>按时间线预填必交项</span>
                                    </div>
                                    {deliverableSuggestions.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={acceptAllDeliverableSuggestions}
                                            className="btn-secondary h-6 px-2 text-[10.5px]"
                                        >
                                            全部采纳 ({deliverableSuggestions.length})
                                        </button>
                                    )}
                                </div>
                                {deliverableSuggestions.length === 0 ? (
                                    <div className="text-[11px] text-app-text-tertiary">
                                        当前时间线与现有必交项已对齐，暂无新的预填建议。
                                    </div>
                                ) : (
                                    <div className="space-y-1.5">
                                        {deliverableSuggestions.map((sug) => (
                                            <div
                                                key={sug.id}
                                                className="flex items-center justify-between gap-2 rounded-[4px] border border-app-border bg-card px-2.5 py-1.5"
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-app-text">
                                                        <span className="rounded-[2px] bg-accent/15 px-1 py-0.5 font-mono text-[9px] text-accent">
                                                            {sug.action === 'link_existing' ? '补关联' : '新建'}
                                                        </span>
                                                        <span className="truncate">{sug.title}</span>
                                                    </div>
                                                    <div className="mt-0.5 truncate text-[10px] text-app-text-tertiary">
                                                        {sug.reason} · 最少 {sug.minCount} 张
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => acceptDeliverableSuggestion(sug)}
                                                    className="btn-secondary h-6 shrink-0 px-2 text-[10.5px]"
                                                >
                                                    采纳
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Protected Target-Count Adjustment */}
                        <div className="space-y-2.5 rounded-[5px] border border-app-border bg-input p-3">
                            <div className="flex items-center gap-1.5 text-xs font-medium text-app-text">
                                <Sliders className="h-3.5 w-3.5 text-accent" />
                                <span>按范围微调保留张数（保护人工与必交底线）</span>
                            </div>

                            <div className="space-y-2">
                                <label className="block space-y-1">
                                    <span className="text-[10.5px] text-app-text-secondary">调整范围</span>
                                    <select
                                        className="input-field h-7 w-full text-[11px]"
                                        value={adjustScopeKey}
                                        onChange={(e) => {
                                            setAdjustScopeKey(e.target.value);
                                            setAdjustTargetCount(null);
                                        }}
                                    >
                                        {adjustScopes.map((s) => (
                                            <option key={s.key} value={s.key}>{s.label}</option>
                                        ))}
                                    </select>
                                </label>

                                <div className="space-y-1">
                                    <div className="flex items-center justify-between text-[11px]">
                                        <span className="text-app-text-secondary">
                                            当前保留 <span className="font-mono text-app-text">{adjustPlan.currentKeepCount}</span> / {adjustPlan.scopeCount} 张
                                        </span>
                                        <span className="font-mono text-accent">
                                            目标 {effectiveAdjustTarget} 张
                                        </span>
                                    </div>
                                    <input
                                        type="range"
                                        aria-label="目标保留张数"
                                        min={0}
                                        max={Math.max(1, adjustPlan.scopeCount)}
                                        value={effectiveAdjustTarget}
                                        onChange={(e) => setAdjustTargetCount(Number(e.target.value))}
                                        className="w-full accent-[#D4A14E]"
                                    />
                                </div>

                                <div className="flex items-center justify-between text-[10.5px] text-app-text-secondary">
                                    <span>超出张数调整为</span>
                                    <div className="flex items-center gap-1">
                                        {[
                                            { key: 'review', label: '待定（推荐）' },
                                            { key: 'reject', label: '淘汰' },
                                        ].map((opt) => (
                                            <button
                                                key={opt.key}
                                                type="button"
                                                onClick={() => setAdjustDemoteTo(opt.key)}
                                                className={`rounded-[3px] border px-2 py-0.5 text-[10px] ${
                                                    adjustDemoteTo === opt.key
                                                        ? 'border-app-text bg-card-soft text-app-text'
                                                        : 'border-app-border text-app-text-secondary'
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Protection Floor Breakdown */}
                                <div className="rounded-[4px] border border-app-border bg-card px-2.5 py-2 text-[10.5px] space-y-1">
                                    <div className="flex items-center gap-1.5 text-app-text-secondary">
                                        <LockKeyhole className="h-3 w-3 shrink-0 text-accent" />
                                        <span>
                                            底线保护共 <strong className="font-mono text-app-text">{adjustPlan.protectedFloorCount}</strong> 张
                                            （人工锁定 {adjustPlan.protectedManualCount} · 主选 {adjustPlan.protectedPrimaryCount} · 必交底线 {adjustPlan.protectedDeliverableCount}）
                                        </span>
                                    </div>
                                    <div className={adjustPlan.clampedByProtection ? 'text-warning' : 'text-app-text-tertiary'}>
                                        {adjustPlan.summaryText}
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    disabled={!adjustPlan.changedFiles.length}
                                    onClick={() => {
                                        onApplySmartAdjust?.(adjustPlan);
                                        setAdjustTargetCount(null);
                                    }}
                                    className="btn-primary h-7 w-full justify-center text-[11px] disabled:opacity-45"
                                >
                                    应用张数调整（{adjustPlan.changedFiles.length} 张变更 · 可撤销）
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </RightDrawer>
    );
}
