import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    Download,
    ExternalLink,
    FileCode2,
    FileSpreadsheet,
    FolderOpen,
    Loader2,
    RefreshCw,
    SkipForward,
    X,
    XCircle,
} from 'lucide-react';
import { Bridge } from '../../shared/bridge/electron-bridge';

const CONFLICT_LABELS = {
    paired_rejected: '配对文件当前为淘汰',
    manual_conflict: '与主文件存在相反人工判定',
    multiple_raw_pairs: '同目录存在多个同名 RAW',
};

function mergeRetryCopyResult(prev, retryRes) {
    if (!prev) return retryRes;
    const byKey = new Map(prev.items.map((item) => [`${item.fileName}|${item.role}`, item]));
    let addedCopied = 0;
    for (const nextItem of retryRes.items || []) {
        const key = `${nextItem.fileName}|${nextItem.role}`;
        const old = byKey.get(key);
        if (old?.status !== 'copied' && nextItem.status === 'copied') addedCopied++;
        byKey.set(key, nextItem);
    }
    const items = [...byKey.values()];
    const copied = items.filter((i) => i.status === 'copied').length;
    const pairedCopied = items.filter((i) => i.status === 'copied' && i.role === 'paired').length;
    const skippedExists = items.filter((i) => i.status === 'skipped_exists').length;
    const failedCount = items.filter((i) => i.status === 'failed').length;
    return {
        ...prev,
        executedAt: retryRes.executedAt || new Date().toISOString(),
        copied,
        pairedCopied,
        skippedExists,
        failedCount,
        totalTargets: items.length,
        items,
        retrySummary: {
            addedSuccess: addedCopied,
            cumulativeSuccess: copied,
            cumulativeSkipped: skippedExists,
            cumulativeFailed: failedCount,
        },
    };
}

function mergeRetryXmpResult(prev, retryRes) {
    if (!prev) return retryRes;
    const byKey = new Map(prev.items.map((item) => [item.xmpFileName, item]));
    let addedSuccess = 0;
    for (const nextItem of retryRes.items || []) {
        const old = byKey.get(nextItem.xmpFileName);
        const wasSuccess = old?.status === 'created' || old?.status === 'merged';
        const isSuccess = nextItem.status === 'created' || nextItem.status === 'merged';
        if (!wasSuccess && isSuccess) addedSuccess++;
        byKey.set(nextItem.xmpFileName, nextItem);
    }
    const items = [...byKey.values()];
    const created = items.filter((i) => i.status === 'created').length;
    const merged = items.filter((i) => i.status === 'merged').length;
    const skippedExists = items.filter((i) => i.status === 'skipped_exists').length;
    const skippedUnsafe = items.filter((i) => i.status === 'skipped_unsafe').length;
    const failedCount = items.filter((i) => i.status === 'failed').length;
    return {
        ...prev,
        created,
        merged,
        skippedExists,
        skippedUnsafe,
        failedCount,
        totalTargets: items.length,
        items,
        retrySummary: {
            addedSuccess,
            cumulativeSuccess: created + merged,
            cumulativeSkipped: skippedExists + skippedUnsafe,
            cumulativeFailed: failedCount,
        },
    };
}

export default function ExportReviewModal({
    open,
    mode = 'copy',
    scope = 'all',
    scopeLabel = '全项目',
    sourcePath,
    outputDir: initialOutputDir = '',
    exportStrategy = 'project-output',
    includePairedFiles = false,
    writePlanManifest = false,
    xmpPolicy = 'keep',
    xmpOverwrite = false,
    copyItems = [],
    xmpResults = [],
    manifestRows = [],
    verdictsByFile = {},
    manualLockedByFile = {},
    allProjectFiles = [],
    batchRisks = [],
    initialResult = null,
    onChangeOutputDir,
    onJumpToPhoto,
    onOpenDeliverables,
    onBatchComplete,
    onClose,
}) {
    const [phase, setPhase] = useState(initialResult ? 'result' : 'review'); // 'review' | 'executing' | 'result'
    const [outputDir, setOutputDir] = useState(initialOutputDir);
    const [pathStrategy, setPathStrategy] = useState('preserve'); // 'preserve' | 'flatten'
    const [pairedDecisions, setPairedDecisions] = useState({});
    const [plan, setPlan] = useState(null);
    const [planLoading, setPlanLoading] = useState(false);
    const [planError, setPlanError] = useState('');
    const [result, setResult] = useState(initialResult);
    const [resultMode, setResultMode] = useState(initialResult?.mode || mode);
    const [resultFilter, setResultFilter] = useState('all'); // 'all' | 'success' | 'skipped' | 'failed'
    const [retrying, setRetrying] = useState(false);
    const [manifestSaveState, setManifestSaveState] = useState(null); // { status: 'saving'|'saved'|'error', path?, error? }
    const [showConflictsOnly, setShowConflictsOnly] = useState(false);
    const lockedPlanRef = useRef(null);
    const lockedXmpResultsRef = useRef(null);

    // Sync initial state whenever modal opens
    useEffect(() => {
        if (!open) return;
        setOutputDir(initialOutputDir);
        setPathStrategy('preserve');
        setPairedDecisions({});
        setPlanError('');
        setManifestSaveState(null);
        setResultFilter('all');
        setShowConflictsOnly(false);
        if (initialResult) {
            setPhase('result');
            setResult(initialResult);
            setResultMode(initialResult.mode || mode);
            lockedPlanRef.current = initialResult._lockedPlan || null;
            lockedXmpResultsRef.current = initialResult._lockedXmpResults || null;
        } else {
            setPhase('review');
            setResult(null);
            setResultMode(mode);
            lockedPlanRef.current = null;
            lockedXmpResultsRef.current = null;
        }
    }, [open, initialResult, initialOutputDir, mode]);

    // Dry-run plan generation
    const loadPlan = useCallback(async (overrideDir, overrideDecisions, overridePathStrategy = pathStrategy) => {
        if (!open || initialResult || !sourcePath) return;
        setPlanLoading(true);
        setPlanError('');
        try {
            if (mode === 'copy') {
                const res = await Bridge.planCopyExport(sourcePath, copyItems, {
                    outputDir: overrideDir || undefined,
                    strategy: exportStrategy,
                    pathStrategy: overridePathStrategy,
                    includePairedFiles,
                    overwrite: false,
                    pairedDecisions: overrideDecisions,
                    verdictsByFile,
                    manualLockedByFile,
                });
                if (!res?.success) {
                    setPlanError(res?.error || '无法生成导出核对清单');
                    setPlan(null);
                } else {
                    setPlan(res);
                }
            } else {
                const res = await Bridge.planXmpExport(sourcePath, xmpResults, {
                    overwrite: xmpOverwrite,
                    allProjectFiles,
                });
                if (!res?.success) {
                    setPlanError(res?.error || '无法生成 XMP 核对清单');
                    setPlan(null);
                } else {
                    setPlan(res);
                }
            }
        } catch (error) {
            setPlanError(error?.message || '生成核对清单失败');
            setPlan(null);
        } finally {
            setPlanLoading(false);
        }
    }, [
        open, initialResult, sourcePath, mode, copyItems, exportStrategy, pathStrategy,
        includePairedFiles, verdictsByFile, manualLockedByFile, xmpResults, xmpOverwrite, allProjectFiles,
    ]);

    useEffect(() => {
        if (open && phase === 'review' && !initialResult) {
            loadPlan(outputDir, pairedDecisions, pathStrategy);
        }
    }, [open, phase, initialResult, outputDir, pairedDecisions, pathStrategy, loadPlan]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event) => {
            if (event.key === 'Escape' && phase !== 'executing') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, phase, onClose]);

    const handlePickDir = async () => {
        const picked = await onChangeOutputDir?.();
        if (picked) {
            setOutputDir(picked);
            if (phase === 'result' && result?.directoryUnavailable) {
                setPhase('review');
                setResult(null);
            }
        }
    };

    const togglePairedConflict = (fileName, decision) => {
        setPairedDecisions((prev) => ({
            ...prev,
            [fileName]: decision,
        }));
    };

    const handleExecute = async () => {
        if (phase === 'executing' || !plan) return;
        setPhase('executing');
        setManifestSaveState(null);
        const startedAt = Date.now();
        try {
            if (mode === 'copy') {
                lockedPlanRef.current = plan;
                const res = await Bridge.executeCopyPlan(plan, {
                    writePlanManifest,
                    manifestRows: writePlanManifest ? manifestRows : undefined,
                });
                const durationMs = Date.now() - startedAt;
                const record = {
                    ...res,
                    mode: 'copy',
                    scope,
                    scopeLabel,
                    _lockedPlan: plan,
                };
                setResult(record);
                setResultMode('copy');
                setPhase('result');
                onBatchComplete?.(record);
                Bridge.trackAnalytics({
                    event: 'export_batch_executed',
                    mode: 'copy',
                    scope,
                    includePairedFiles: Boolean(plan.includePairedFiles),
                    overwrite: Boolean(plan.overwrite),
                    copied: res.copied || 0,
                    created: 0,
                    merged: 0,
                    skippedExists: res.skippedExists || 0,
                    skippedUnsafe: 0,
                    failedCount: res.failedCount || 0,
                    isRetry: false,
                    durationMs,
                });
            } else {
                lockedXmpResultsRef.current = xmpResults;
                const res = await Bridge.executeXmpPlan(sourcePath, xmpResults, {
                    overwrite: xmpOverwrite,
                });
                const durationMs = Date.now() - startedAt;
                const record = {
                    ...res,
                    mode: 'xmp',
                    scope,
                    scopeLabel,
                    _lockedXmpResults: xmpResults,
                    _xmpOverwrite: xmpOverwrite,
                };
                setResult(record);
                setResultMode('xmp');
                setPhase('result');
                onBatchComplete?.(record);
                Bridge.trackAnalytics({
                    event: 'export_batch_executed',
                    mode: 'xmp',
                    scope,
                    includePairedFiles: false,
                    overwrite: Boolean(xmpOverwrite),
                    copied: 0,
                    created: res.created || 0,
                    merged: res.merged || 0,
                    skippedExists: res.skippedExists || 0,
                    skippedUnsafe: res.skippedUnsafe || 0,
                    failedCount: res.failedCount || 0,
                    isRetry: false,
                    durationMs,
                });
            }
        } catch (error) {
            setResult({
                success: false,
                mode,
                directoryUnavailable: false,
                error: error?.message || '执行导出失败',
                items: [],
                copied: 0,
                created: 0,
                merged: 0,
                skippedExists: 0,
                skippedUnsafe: 0,
                failedCount: 0,
                totalTargets: 0,
            });
            setPhase('result');
        }
    };

    const handleRetryFailed = async () => {
        if (retrying || !result) return;
        const failedItems = (result.items || []).filter((item) => item.status === 'failed');
        if (!failedItems.length) return;
        setRetrying(true);
        const startedAt = Date.now();
        try {
            if (resultMode === 'copy') {
                const retryFileNames = failedItems.map((i) => i.fileName);
                const planToUse = lockedPlanRef.current || result._lockedPlan;
                if (!planToUse) return;
                const retryRes = await Bridge.executeCopyPlan(planToUse, {
                    retryFileNames,
                    writePlanManifest: false,
                });
                const durationMs = Date.now() - startedAt;
                if (retryRes?.directoryUnavailable) {
                    setResult((prev) => ({ ...prev, directoryUnavailable: true, error: retryRes.error }));
                    return;
                }
                const merged = mergeRetryCopyResult(result, retryRes);
                setResult(merged);
                onBatchComplete?.(merged);
                Bridge.trackAnalytics({
                    event: 'export_batch_executed',
                    mode: 'copy',
                    scope: result.scope || scope,
                    includePairedFiles: Boolean(planToUse.includePairedFiles),
                    overwrite: Boolean(planToUse.overwrite),
                    copied: retryRes.copied || 0,
                    created: 0,
                    merged: 0,
                    skippedExists: retryRes.skippedExists || 0,
                    skippedUnsafe: 0,
                    failedCount: retryRes.failedCount || 0,
                    isRetry: true,
                    durationMs,
                });
            } else {
                const retryFileNames = failedItems.map((i) => i.xmpFileName || i.sourceFileName);
                const targetResults = lockedXmpResultsRef.current || result._lockedXmpResults || xmpResults;
                const retryRes = await Bridge.executeXmpPlan(result.outputDir || sourcePath, targetResults, {
                    overwrite: result._xmpOverwrite ?? xmpOverwrite,
                    retryFileNames,
                });
                const durationMs = Date.now() - startedAt;
                const merged = mergeRetryXmpResult(result, retryRes);
                setResult(merged);
                onBatchComplete?.(merged);
                Bridge.trackAnalytics({
                    event: 'export_batch_executed',
                    mode: 'xmp',
                    scope: result.scope || scope,
                    includePairedFiles: false,
                    overwrite: Boolean(result._xmpOverwrite ?? xmpOverwrite),
                    copied: 0,
                    created: retryRes.created || 0,
                    merged: retryRes.merged || 0,
                    skippedExists: retryRes.skippedExists || 0,
                    skippedUnsafe: retryRes.skippedUnsafe || 0,
                    failedCount: retryRes.failedCount || 0,
                    isRetry: true,
                    durationMs,
                });
            }
        } finally {
            setRetrying(false);
        }
    };

    const handleSaveExecutionManifest = async () => {
        if (!result || manifestSaveState?.status === 'saving') return;
        const targetDir = result.outputDir || sourcePath;
        setManifestSaveState({ status: 'saving' });
        try {
            const res = await Bridge.saveExecutionManifest(targetDir, result);
            if (res?.success) {
                setManifestSaveState({ status: 'saved', path: res.path });
            } else {
                setManifestSaveState({ status: 'error', error: res?.error || '保存执行明细失败' });
            }
        } catch (error) {
            setManifestSaveState({ status: 'error', error: error?.message || '保存执行明细失败' });
        }
    };

    const filteredResultItems = useMemo(() => {
        const items = result?.items || [];
        if (resultFilter === 'all') return items;
        if (resultFilter === 'success') {
            return items.filter((i) => i.status === 'copied' || i.status === 'created' || i.status === 'merged');
        }
        if (resultFilter === 'skipped') {
            return items.filter((i) => i.status === 'skipped_exists' || i.status === 'skipped_unsafe');
        }
        return items.filter((i) => i.status === 'failed');
    }, [result, resultFilter]);

    if (!open) return null;

    const copyEntries = mode === 'copy' ? (plan?.entries || []) : [];
    const hasSubdirEntries = mode === 'copy' && copyItems.some((item) => {
        const name = typeof item === 'string' ? item : item?.fileName;
        return typeof name === 'string' && name.includes('/');
    });
    const displayedCopyEntries = showConflictsOnly
        ? copyEntries.filter((e) => e.conflictReason)
        : copyEntries;

    const xmpEntries = mode === 'xmp' ? (plan?.entries || []) : [];
    const copySummary = mode === 'copy' ? plan?.summary : null;
    const xmpSummary = mode === 'xmp' ? plan?.summary : null;
    const allCopyAlreadyExists = mode === 'copy'
        && copySummary
        && copySummary.totalFiles > 0
        && copySummary.willCopyCount === 0
        && copySummary.willSkipExistsCount > 0;
    const xmpWritableCount = xmpSummary ? (xmpSummary.willCreateCount + xmpSummary.willMergeCount) : 0;

    const resSuccessCount = result
        ? (resultMode === 'copy' ? (result.copied || 0) : ((result.created || 0) + (result.merged || 0)))
        : 0;
    const resSkippedCount = result
        ? ((result.skippedExists || 0) + (result.skippedUnsafe || 0))
        : 0;
    const resFailedCount = result?.failedCount || 0;
    const resTotalCount = result?.totalTargets ?? (resSuccessCount + resSkippedCount + resFailedCount);

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={phase === 'result' ? '导出执行结果' : '导出文件核对'}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-[2px]"
            onClick={() => { if (phase !== 'executing') onClose(); }}
        >
            <div
                className="flex max-h-[86vh] w-full max-w-[660px] flex-col overflow-hidden rounded-[6px] border border-app-border-strong bg-card text-app-text shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
                onClick={(event) => event.stopPropagation()}
            >
                {/* Fixed Header */}
                <div className="shrink-0 border-b border-app-border px-5 py-3.5">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                            {(phase === 'result' ? resultMode : mode) === 'copy' ? (
                                <Download className="h-4 w-4 shrink-0 text-success" />
                            ) : (
                                <FileCode2 className="h-4 w-4 shrink-0 text-accent" />
                            )}
                            <h2 className="truncate text-sm font-semibold text-app-text">
                                {phase === 'result'
                                    ? `${resultMode === 'copy' ? '复制原片' : '写入 XMP'}结果 · ${result?.scopeLabel || scopeLabel}`
                                    : `${mode === 'copy' ? '复制原片' : '写入 XMP'} · ${scopeLabel}`}
                            </h2>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            {phase === 'review' && copySummary && (
                                <span className="rounded-[4px] border border-app-border bg-input px-2 py-0.5 font-mono text-[11px] tabular-nums text-app-text-secondary">
                                    {copySummary.totalFiles} 个文件
                                </span>
                            )}
                            {phase === 'review' && xmpSummary && (
                                <span className="rounded-[4px] border border-app-border bg-input px-2 py-0.5 font-mono text-[11px] tabular-nums text-app-text-secondary">
                                    {xmpSummary.uniqueXmpCount} 个 XMP
                                </span>
                            )}
                            <button
                                type="button"
                                aria-label="关闭核对窗口"
                                disabled={phase === 'executing'}
                                className="icon-button h-7 w-7"
                                onClick={onClose}
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    </div>

                    {/* Target directory row */}
                    {phase === 'review' && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[4px] border border-app-border bg-input px-2.5 py-1.5 text-[11px]">
                            <div className="flex min-w-0 items-center gap-2">
                                <span className="shrink-0 text-app-text-tertiary">
                                    {mode === 'copy' ? '目标' : '原片目录'}
                                </span>
                                <span className="truncate font-mono text-app-text" title={plan?.outputDir || sourcePath}>
                                    {plan?.outputDir || outputDir || sourcePath}
                                </span>
                            </div>
                            {mode === 'copy' && (
                                <button
                                    type="button"
                                    className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                                    onClick={handlePickDir}
                                >
                                    更改
                                </button>
                            )}
                        </div>
                    )}

                    {/* Summary bar in Review phase */}
                    {phase === 'review' && mode === 'copy' && copySummary && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-app-text-secondary">
                            <span>{copySummary.primaryCount} 张保留照</span>
                            {includePairedFiles && (
                                <span>+ {copySummary.pairedCount} 个配对原片</span>
                            )}
                            {copySummary.willSkipExistsCount > 0 && (
                                <span className="text-warning">· 已存在 {copySummary.willSkipExistsCount} 个将跳过</span>
                            )}
                            {copySummary.missingSourceCount > 0 && (
                                <span className="text-danger">· 缺失源文件 {copySummary.missingSourceCount} 个</span>
                            )}
                            {copySummary.conflictCount > 0 && (
                                <button
                                    type="button"
                                    className="text-warning underline-offset-2 hover:underline"
                                    onClick={() => setShowConflictsOnly((v) => !v)}
                                >
                                    · {copySummary.conflictCount} 个配对冲突（{showConflictsOnly ? '显示全部' : '仅看冲突'}）
                                </button>
                            )}
                            {copySummary.renamedCount > 0 && (
                                <span className="text-accent">
                                    · 跨目录同名已自动加前缀防覆盖 {copySummary.renamedCount} 个
                                </span>
                            )}
                        </div>
                    )}

                    {/* Multi-subdirectory output path strategy selector */}
                    {phase === 'review' && mode === 'copy' && hasSubdirEntries && (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-[4px] border border-app-border bg-input px-2.5 py-1.5 text-[11px]">
                            <span className="text-app-text-secondary">多目录输出结构</span>
                            <div className="flex items-center gap-1">
                                {[
                                    { key: 'preserve', label: '保留子目录层级' },
                                    { key: 'flatten', label: '平铺单目录（同名自动加前缀）' },
                                ].map((opt) => (
                                    <button
                                        key={opt.key}
                                        type="button"
                                        aria-pressed={pathStrategy === opt.key}
                                        onClick={() => setPathStrategy(opt.key)}
                                        className={`rounded-[3px] border px-2 py-0.5 text-[10.5px] transition-colors ${
                                            pathStrategy === opt.key
                                                ? 'border-accent/60 bg-accent/12 font-medium text-accent'
                                                : 'border-app-border bg-card text-app-text-secondary hover:text-app-text'
                                        }`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {phase === 'review' && mode === 'xmp' && xmpSummary && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-app-text-secondary">
                            <span>命中 {xmpSummary.matchedPhotos} 张照片</span>
                            <span>→ 去重后 {xmpSummary.uniqueXmpCount} 个 XMP</span>
                            <span>· 已有文件：{xmpOverwrite ? '安全合并（保留修图参数）' : '默认跳过'}</span>
                            {xmpSummary.unsafeMergeCount > 0 && (
                                <span className="text-warning">· {xmpSummary.unsafeMergeCount} 个无法安全合并将跳过</span>
                            )}
                        </div>
                    )}

                    {/* Risk reminders (only for files in THIS batch) */}
                    {phase === 'review' && batchRisks.length > 0 && (
                        <div className="mt-2.5 space-y-1">
                            {batchRisks.map((risk) => (
                                <div
                                    key={risk.type}
                                    className="flex items-center justify-between gap-2 rounded-[4px] border border-warning/35 bg-warning/[0.07] px-2.5 py-1.5 text-[11px] text-warning"
                                >
                                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                        <span className="truncate">{risk.label}</span>
                                    </span>
                                    <div className="flex shrink-0 items-center gap-2">
                                        {risk.sampleFileName && onJumpToPhoto && (
                                            <button
                                                type="button"
                                                className="font-medium text-accent hover:underline"
                                                onClick={() => onJumpToPhoto(risk.sampleFileName)}
                                            >
                                                {risk.actionLabel || '查看照片'}
                                            </button>
                                        )}
                                        {risk.openDeliverables && onOpenDeliverables && (
                                            <button
                                                type="button"
                                                className="font-medium text-accent hover:underline"
                                                onClick={() => onOpenDeliverables()}
                                            >
                                                打开清单
                                            </button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Result Summary Header */}
                    {phase === 'result' && result && !result.directoryUnavailable && (
                        <div className="mt-2.5 space-y-2">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                <span className="font-mono font-medium tabular-nums text-app-text">
                                    本批 {resTotalCount} 个文件
                                </span>
                                {resultMode === 'copy' ? (
                                    <>
                                        <span className="text-success">已复制 {result.copied || 0}</span>
                                        <span className="text-warning">已存在跳过 {result.skippedExists || 0}</span>
                                        <span className={resFailedCount > 0 ? 'text-danger' : 'text-app-text-tertiary'}>
                                            失败 {resFailedCount}
                                        </span>
                                    </>
                                ) : (
                                    <>
                                        <span className="text-success">新建 {result.created || 0}</span>
                                        {(result.merged || 0) > 0 && (
                                            <span className="text-success">合并 {result.merged}</span>
                                        )}
                                        <span className="text-warning">跳过 {result.skippedExists || 0}</span>
                                        {(result.skippedUnsafe || 0) > 0 && (
                                            <span className="text-warning">不可安全合并跳过 {result.skippedUnsafe}</span>
                                        )}
                                        <span className={resFailedCount > 0 ? 'text-danger' : 'text-app-text-tertiary'}>
                                            失败 {resFailedCount}
                                        </span>
                                    </>
                                )}
                            </div>

                            {result.retrySummary && (
                                <div className="rounded-[4px] border border-accent/35 bg-accent/10 px-2.5 py-1 text-[11px] text-accent">
                                    本次新增成功 {result.retrySummary.addedSuccess}，本批累计成功 {result.retrySummary.cumulativeSuccess}、跳过 {result.retrySummary.cumulativeSkipped}、失败 {result.retrySummary.cumulativeFailed}
                                </div>
                            )}

                            <div className="flex items-center gap-1" role="tablist" aria-label="按结果状态筛选">
                                {[
                                    ['all', `全部 ${resTotalCount}`],
                                    ['success', `成功 ${resSuccessCount}`],
                                    ['skipped', `跳过 ${resSkippedCount}`],
                                    ['failed', `失败 ${resFailedCount}`],
                                ].map(([key, label]) => (
                                    <button
                                        key={key}
                                        type="button"
                                        role="tab"
                                        aria-selected={resultFilter === key}
                                        onClick={() => setResultFilter(key)}
                                        className={`toolbar-chip h-6 px-2.5 text-[11px] ${
                                            resultFilter === key ? 'toolbar-chip-active' : 'toolbar-chip-bordered'
                                        }`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/* Scrollable Middle Area */}
                <div className="min-h-[180px] flex-1 overflow-y-auto px-5 py-3">
                    {phase === 'executing' && (
                        <div className="flex h-48 flex-col items-center justify-center gap-2.5 text-xs text-app-text-secondary">
                            <Loader2 className="h-5 w-5 animate-spin text-accent" />
                            <span>
                                {mode === 'copy'
                                    ? `正在复制 ${copySummary?.willCopyCount || 0} 个文件…`
                                    : `正在写入 ${xmpWritableCount} 个 XMP 文件…`}
                            </span>
                        </div>
                    )}

                    {phase === 'review' && planLoading && (
                        <div className="flex h-44 items-center justify-center gap-2 text-xs text-app-text-secondary">
                            <Loader2 className="h-4 w-4 animate-spin text-accent" />
                            <span>正在核对目标文件（不写入磁盘）…</span>
                        </div>
                    )}

                    {phase === 'review' && !planLoading && planError && (
                        <div className="rounded-[5px] border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                            {planError}
                        </div>
                    )}

                    {/* Copy Review Table */}
                    {phase === 'review' && !planLoading && !planError && mode === 'copy' && (
                        <div className="space-y-2">
                            {plan?.unmatchedPrimaryFiles?.length > 0 && includePairedFiles && (
                                <div className="rounded-[4px] border border-app-border bg-input px-2.5 py-1.5 text-[11px] text-app-text-secondary">
                                    有 {plan.unmatchedPrimaryFiles.length} 张主文件未在同目录找到同名异格式配对原片，将仅复制主文件。
                                </div>
                            )}

                            <div className="overflow-hidden rounded-[5px] border border-app-border">
                                <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] gap-2 border-b border-app-border bg-input px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-app-text-tertiary">
                                    <span>文件名</span>
                                    <span>来源 / 关系</span>
                                    <span className="text-right">预计处理</span>
                                </div>
                                <div className="divide-y divide-app-border/70">
                                    {displayedCopyEntries.map((entry) => {
                                        const isConflict = Boolean(entry.conflictReason);
                                        const conflictText = CONFLICT_LABELS[entry.conflictReason] || entry.conflictDetail || '配对存在冲突';
                                        return (
                                            <div
                                                key={`${entry.fileName}-${entry.role}-${entry.pairedWith || ''}`}
                                                className={`px-3 py-2 text-[11px] ${
                                                    isConflict ? 'bg-warning/[0.04]' : ''
                                                }`}
                                            >
                                                <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] items-center gap-2">
                                                    <div className="min-w-0">
                                                        <div className="truncate font-mono text-app-text" title={entry.fileName}>
                                                            {entry.fileName}
                                                        </div>
                                                        {entry.renamed && entry.targetFileName && (
                                                            <div className="truncate font-mono text-[10px] text-accent" title={`输出文件名：${entry.targetFileName}`}>
                                                                → {entry.targetFileName}
                                                            </div>
                                                        )}
                                                    </div>
                                                    <span className="truncate text-app-text-secondary">
                                                        {entry.role === 'paired'
                                                            ? `配对 ${entry.pairedWith || ''}`
                                                            : `${scopeLabel} · 保留`}
                                                    </span>
                                                    <span className={`shrink-0 text-right font-medium ${
                                                        !entry.included
                                                            ? 'text-app-text-tertiary'
                                                            : entry.action === 'copy'
                                                                ? 'text-success'
                                                                : entry.action === 'skip_exists'
                                                                    ? 'text-warning'
                                                                    : 'text-danger'
                                                    }`}>
                                                        {!entry.included
                                                            ? '不附带'
                                                            : entry.action === 'copy'
                                                                ? '复制'
                                                                : entry.action === 'skip_exists'
                                                                    ? '已存在，跳过'
                                                                    : '找不到源文件'}
                                                    </span>
                                                </div>
                                                {isConflict && (
                                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-warning/30 bg-input px-2 py-1 text-[10.5px]">
                                                        <span className="text-warning">
                                                            {conflictText}{entry.conflictDetail ? `（${entry.conflictDetail}）` : ''}
                                                        </span>
                                                        <div className="flex items-center gap-1">
                                                            <button
                                                                type="button"
                                                                aria-pressed={!entry.included}
                                                                onClick={() => togglePairedConflict(entry.fileName, 'exclude')}
                                                                className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] ${
                                                                    !entry.included
                                                                        ? 'border-accent/60 bg-accent/15 text-accent'
                                                                        : 'border-app-border text-app-text-secondary hover:text-app-text'
                                                                }`}
                                                            >
                                                                仅复制主文件
                                                            </button>
                                                            <button
                                                                type="button"
                                                                aria-pressed={entry.included}
                                                                onClick={() => togglePairedConflict(entry.fileName, 'include')}
                                                                className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] ${
                                                                    entry.included
                                                                        ? 'border-warning/60 bg-warning/15 text-warning'
                                                                        : 'border-app-border text-app-text-secondary hover:text-app-text'
                                                                }`}
                                                            >
                                                                仍附带此文件
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {!displayedCopyEntries.length && (
                                        <div className="px-3 py-6 text-center text-xs text-app-text-tertiary">
                                            暂无待核对文件
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* XMP Review Table */}
                    {phase === 'review' && !planLoading && !planError && mode === 'xmp' && (
                        <div className="overflow-hidden rounded-[5px] border border-app-border">
                            <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)_auto] gap-2 border-b border-app-border bg-input px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-app-text-tertiary">
                                <span>XMP 文件</span>
                                <span>采用判定与影响</span>
                                <span className="text-right">预计处理</span>
                            </div>
                            <div className="divide-y divide-app-border/70">
                                {xmpEntries.map((entry) => (
                                    <div key={entry.xmpFileName} className="px-3 py-2 text-[11px]">
                                        <div className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)_auto] items-center gap-2">
                                            <span className="truncate font-mono text-app-text" title={entry.xmpFileName}>
                                                {entry.xmpFileName}
                                            </span>
                                            <span className="truncate text-app-text-secondary">
                                                采用 {entry.sourceFileName}（{(entry.adoptedFormat || 'other').toUpperCase()}）
                                                {entry.dedupedFiles?.length > 0 ? ` · 共用 ${entry.dedupedFiles.length + 1} 个文件` : ''}
                                            </span>
                                            <span className={`shrink-0 text-right font-medium ${
                                                entry.action === 'create' || entry.action === 'merge'
                                                    ? 'text-success'
                                                    : 'text-warning'
                                            }`}>
                                                {entry.action === 'create'
                                                    ? '新建'
                                                    : entry.action === 'merge'
                                                        ? '安全合并'
                                                        : entry.action === 'skip_unsafe_merge'
                                                            ? '不可安全合并，跳过'
                                                            : '已存在，跳过'}
                                            </span>
                                        </div>
                                        {entry.affectsUnselectedFiles?.length > 0 && (
                                            <div className="mt-1 text-[10.5px] text-warning">
                                                同名旁车将同时作用于未选中的：{entry.affectsUnselectedFiles.join('、')}
                                            </div>
                                        )}
                                        {entry.action === 'skip_unsafe_merge' && (
                                            <div className="mt-1 text-[10.5px] text-warning">
                                                {entry.reason || '既有 XMP 无法安全解析，将跳过以保护已有修图参数'}
                                            </div>
                                        )}
                                    </div>
                                ))}
                                {!xmpEntries.length && (
                                    <div className="px-3 py-6 text-center text-xs text-app-text-tertiary">
                                        没有可写入 XMP 的文件
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Result Phase */}
                    {phase === 'result' && result && (
                        result.directoryUnavailable ? (
                            <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
                                <AlertTriangle className="h-7 w-7 text-warning" />
                                <div className="text-sm font-semibold text-app-text">未开始复制，请更换目录</div>
                                <div className="max-w-md text-xs text-app-text-secondary">
                                    {result.error || '目标目录不可用或无写入权限，本次未尝试复制任何文件。'}
                                </div>
                                <button type="button" className="btn-primary mt-1" onClick={handlePickDir}>
                                    <FolderOpen className="h-3.5 w-3.5" />
                                    更换目标目录
                                </button>
                            </div>
                        ) : (
                            <div className="space-y-2.5">
                                {result.error && !result.items?.length && (
                                    <div className="rounded-[5px] border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                                        {result.error}
                                    </div>
                                )}

                                <div className="overflow-hidden rounded-[5px] border border-app-border">
                                    <div className="divide-y divide-app-border/70">
                                        {filteredResultItems.map((item, idx) => {
                                            const isOk = item.status === 'copied' || item.status === 'created' || item.status === 'merged';
                                            const isSkipped = item.status === 'skipped_exists' || item.status === 'skipped_unsafe';
                                            const fileLabel = resultMode === 'copy' ? item.fileName : item.xmpFileName;
                                            return (
                                                <div
                                                    key={`${fileLabel}-${item.role || ''}-${idx}`}
                                                    className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]"
                                                >
                                                    <div className="flex min-w-0 items-center gap-2">
                                                        {isOk ? (
                                                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                                                        ) : isSkipped ? (
                                                            <SkipForward className="h-3.5 w-3.5 shrink-0 text-warning" />
                                                        ) : (
                                                            <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
                                                        )}
                                                        <span className="truncate font-mono text-app-text" title={fileLabel}>
                                                            {fileLabel}
                                                        </span>
                                                        <span className="shrink-0 text-[10px] text-app-text-tertiary">
                                                            {resultMode === 'copy'
                                                                ? (item.role === 'paired' ? `配对 ${item.pairedWith || ''}` : '主文件')
                                                                : `${item.sourceFileName || ''} (${(item.adoptedFormat || '').toUpperCase()})`}
                                                        </span>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-2">
                                                        <span className={
                                                            isOk ? 'text-success' : isSkipped ? 'text-warning' : 'text-danger'
                                                        }>
                                                            {item.status === 'copied' ? '已复制'
                                                                : item.status === 'created' ? '已新建'
                                                                    : item.status === 'merged' ? '已安全合并'
                                                                        : item.status === 'skipped_exists' ? (item.reason || '目标已有同名文件')
                                                                            : item.status === 'skipped_unsafe' ? (item.reason || '不可安全合并，已跳过')
                                                                                : (item.reason || '写入失败')}
                                                        </span>
                                                        {isSkipped && result.outputDir && (
                                                            <button
                                                                type="button"
                                                                className="text-[10.5px] text-accent hover:underline"
                                                                onClick={() => Bridge.openFilePath(result.outputDir)}
                                                            >
                                                                打开目录
                                                            </button>
                                                        )}
                                                        {item.status === 'failed' && sourcePath && (
                                                            <button
                                                                type="button"
                                                                className="text-[10.5px] text-accent hover:underline"
                                                                onClick={() => Bridge.openFilePath(sourcePath)}
                                                            >
                                                                定位源目录
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {!filteredResultItems.length && (
                                            <div className="px-3 py-6 text-center text-xs text-app-text-tertiary">
                                                当前状态分类下没有文件
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Independent Plan Manifest CSV status */}
                                {resultMode === 'copy' && result.planManifest?.requested && (
                                    <div className={`flex items-center justify-between gap-2 rounded-[4px] border px-3 py-1.5 text-[11px] ${
                                        result.planManifest.success
                                            ? 'border-app-border bg-input text-app-text-secondary'
                                            : 'border-warning/40 bg-warning/10 text-warning'
                                    }`}>
                                        <span>
                                            {result.planManifest.success
                                                ? '选片计划 CSV 已生成'
                                                : `照片已复制，选片计划 CSV 保存失败：${result.planManifest.error || '请检查权限'}`}
                                        </span>
                                        {result.planManifest.success && result.planManifest.path && (
                                            <button
                                                type="button"
                                                className="text-accent hover:underline"
                                                onClick={() => Bridge.openFilePath(result.planManifest.path)}
                                            >
                                                打开
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Independent Execution Manifest CSV status */}
                                {manifestSaveState && (
                                    <div className={`flex items-center justify-between gap-2 rounded-[4px] border px-3 py-1.5 text-[11px] ${
                                        manifestSaveState.status === 'error'
                                            ? 'border-warning/40 bg-warning/10 text-warning'
                                            : 'border-app-border bg-input text-app-text-secondary'
                                    }`}>
                                        <span>
                                            {manifestSaveState.status === 'saving'
                                                ? '正在保存执行明细 CSV…'
                                                : manifestSaveState.status === 'saved'
                                                    ? '执行明细 CSV 已保存'
                                                    : `照片已处理，清单保存失败：${manifestSaveState.error}`}
                                        </span>
                                        {manifestSaveState.status === 'saved' && manifestSaveState.path && (
                                            <button
                                                type="button"
                                                className="text-accent hover:underline"
                                                onClick={() => Bridge.openFilePath(manifestSaveState.path)}
                                            >
                                                打开
                                            </button>
                                        )}
                                        {manifestSaveState.status === 'error' && (
                                            <button
                                                type="button"
                                                className="notice-action"
                                                onClick={handleSaveExecutionManifest}
                                            >
                                                重新保存
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )
                    )}
                </div>

                {/* Fixed Footer */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-app-border bg-input px-5 py-3">
                    {phase === 'review' && (
                        <>
                            <span className="text-[11px] text-app-text-secondary">
                                {mode === 'copy' && copySummary
                                    ? allCopyAlreadyExists
                                        ? '无需写入 · 目标目录已存在全部文件'
                                        : `预计写入 ${copySummary.willCopyCount} 个，跳过 ${copySummary.willSkipExistsCount} 个`
                                    : mode === 'xmp' && xmpSummary
                                        ? `预计新建 ${xmpSummary.willCreateCount} 个、合并 ${xmpSummary.willMergeCount} 个、跳过 ${xmpSummary.willSkipExistsCount + xmpSummary.unsafeMergeCount} 个`
                                        : '核对阶段不创建目录或写入文件'}
                            </span>
                            <div className="flex items-center gap-2">
                                <button type="button" className="btn-secondary" onClick={onClose}>
                                    返回调整
                                </button>
                                {allCopyAlreadyExists ? (
                                    <button
                                        type="button"
                                        className="btn-secondary"
                                        onClick={() => Bridge.openFilePath(plan?.outputDir)}
                                    >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                        查看已存在文件
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="btn-primary"
                                        disabled={planLoading || Boolean(planError) || (mode === 'copy' ? !(copySummary?.willCopyCount > 0) : !(xmpWritableCount > 0))}
                                        onClick={handleExecute}
                                    >
                                        {mode === 'copy'
                                            ? `复制 ${copySummary?.willCopyCount || 0} 个文件`
                                            : `写入 ${xmpWritableCount} 个 XMP`}
                                    </button>
                                )}
                            </div>
                        </>
                    )}

                    {phase === 'executing' && (
                        <span className="text-[11px] text-app-text-tertiary">正在按确认清单执行，请勿重复提交…</span>
                    )}

                    {phase === 'result' && result && (
                        <>
                            <div className="flex items-center gap-2">
                                {!result.directoryUnavailable && result.outputDir && (
                                    <button
                                        type="button"
                                        className="btn-secondary"
                                        onClick={() => Bridge.openFilePath(result.outputDir)}
                                    >
                                        <FolderOpen className="h-3.5 w-3.5" />
                                        打开输出目录
                                    </button>
                                )}
                                {!result.directoryUnavailable && result.items?.length > 0 && (
                                    <button
                                        type="button"
                                        className="btn-secondary"
                                        disabled={manifestSaveState?.status === 'saving'}
                                        onClick={handleSaveExecutionManifest}
                                    >
                                        <FileSpreadsheet className="h-3.5 w-3.5" />
                                        保存执行明细
                                    </button>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                {!result.directoryUnavailable && resFailedCount > 0 && (
                                    <button
                                        type="button"
                                        className="btn-primary"
                                        disabled={retrying}
                                        onClick={handleRetryFailed}
                                    >
                                        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
                                        {retrying ? '重试中…' : `仅重试 ${resFailedCount} 个失败文件`}
                                    </button>
                                )}
                                <button type="button" className="btn-secondary" onClick={onClose}>
                                    关闭
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
