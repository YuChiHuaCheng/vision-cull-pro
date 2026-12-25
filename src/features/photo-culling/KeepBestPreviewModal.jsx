import React, { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Eye, LockKeyhole, Sparkles, X } from 'lucide-react';

export default function KeepBestPreviewModal({
    open,
    plan,
    totalGroups,
    isScanning,
    hasActiveFilter,
    isStale,
    onAcknowledgeStale,
    onClose,
    onReviewQueue,
    onExecute,
}) {
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, onClose]);

    if (!open || !plan) return null;

    const {
        eligibleGroups,
        alreadyAppliedGroups,
        reviewGroups,
        manualDoneGroups,
        incompleteGroups,
        keptCount,
        rejectedCount,
        reasonBreakdown,
    } = plan;

    const reasonText = reasonBreakdown?.length
        ? reasonBreakdown.map((item) => `${item.count} 组${item.label}`).join('、')
        : '存在风险或人工判定';

    const canExecute = !isScanning && eligibleGroups > 0 && !isStale;

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="全项目留最佳预览"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-4 backdrop-blur-[2px]"
            onClick={onClose}
        >
            <div
                className="flex w-full max-w-[540px] flex-col overflow-hidden rounded-[6px] border border-app-border-strong bg-card text-app-text shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
                onClick={(event) => event.stopPropagation()}
            >
                {/* Header */}
                <div className="flex items-start justify-between gap-4 border-b border-app-border px-5 py-3.5">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <Sparkles className="h-4 w-4 text-accent" />
                            <h2 className="text-sm font-semibold tracking-[-0.01em] text-app-text">
                                全项目留最佳
                            </h2>
                        </div>
                        <p className="mt-1 text-xs text-app-text-secondary">
                            {hasActiveFilter
                                ? '将处理整个项目，包含当前筛选之外的照片'
                                : '仅自动处理无风险连拍组，问题组与人工定案将完整保留'}
                        </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded-[4px] border border-app-border bg-input px-2 py-0.5 font-mono text-[11px] tabular-nums text-app-text-secondary">
                            共 {totalGroups} 组
                        </span>
                        <button
                            type="button"
                            aria-label="关闭预览"
                            className="icon-button h-7 w-7"
                            onClick={onClose}
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="space-y-2.5 px-5 py-4 text-xs">
                    {isScanning && (
                        <div className="flex items-center gap-2 rounded-[5px] border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>质检仍在运行中（{incompleteGroups} 组未完成），暂停全项目批量提交。</span>
                        </div>
                    )}

                    {isStale && !isScanning && (
                        <div className="flex items-center justify-between gap-2 rounded-[5px] border border-warning/45 bg-warning/10 px-3 py-2 text-warning">
                            <span className="flex items-center gap-2">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                连拍分组或人工判定已变化，请确认更新后的数量。
                            </span>
                            <button
                                type="button"
                                className="notice-action shrink-0"
                                onClick={onAcknowledgeStale}
                            >
                                确认最新预览
                            </button>
                        </div>
                    )}

                    {/* Row 1: Auto eligible */}
                    <div className="flex items-center justify-between gap-4 rounded-[5px] border border-app-border bg-input px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                            <span className="font-medium text-app-text">可自动处理</span>
                        </div>
                        <div className="flex items-baseline gap-3 text-right">
                            <span className="font-mono text-sm font-semibold tabular-nums text-success">
                                {eligibleGroups} 组
                            </span>
                            <span className="text-[11px] text-app-text-secondary">
                                {eligibleGroups > 0
                                    ? `预计保留 ${keptCount} 张、淘汰 ${rejectedCount} 张`
                                    : alreadyAppliedGroups > 0
                                        ? `其余 ${alreadyAppliedGroups} 组已处理，无新变更`
                                        : '暂无可自动处理的连拍组'}
                            </span>
                        </div>
                    </div>

                    {/* Row 2: Needs human review */}
                    <div className={`flex items-start justify-between gap-4 rounded-[5px] border px-3.5 py-2.5 ${
                        reviewGroups > 0
                            ? 'border-warning/35 bg-warning/[0.06]'
                            : 'border-app-border bg-input'
                    }`}>
                        <div className="flex items-center gap-2.5 pt-0.5">
                            <Eye className={`h-4 w-4 shrink-0 ${reviewGroups > 0 ? 'text-warning' : 'text-app-text-tertiary'}`} />
                            <span className="font-medium text-app-text">需要你看</span>
                        </div>
                        <div className="min-w-0 flex-1 text-right">
                            <span className={`font-mono text-sm font-semibold tabular-nums ${reviewGroups > 0 ? 'text-warning' : 'text-app-text-tertiary'}`}>
                                {reviewGroups} 组
                            </span>
                            <div className="mt-0.5 text-[11px] leading-4 text-app-text-secondary">
                                {reviewGroups > 0 ? reasonText : '无待看连拍组'}
                            </div>
                        </div>
                    </div>

                    {/* Row 3: Manual done */}
                    <div className="flex items-center justify-between gap-4 rounded-[5px] border border-app-border bg-input px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                            <LockKeyhole className="h-4 w-4 shrink-0 text-app-text-secondary" />
                            <span className="font-medium text-app-text">人工已定案</span>
                        </div>
                        <div className="flex items-baseline gap-3 text-right">
                            <span className="font-mono text-sm font-semibold tabular-nums text-app-text">
                                {manualDoneGroups} 组
                            </span>
                            <span className="text-[11px] text-app-text-secondary">保持原判</span>
                        </div>
                    </div>

                    {alreadyAppliedGroups > 0 && eligibleGroups > 0 && (
                        <div className="flex items-center justify-between px-1 text-[11px] text-app-text-tertiary">
                            <span>另有 {alreadyAppliedGroups} 组此前已留最佳且结果未变，本次不重复写入</span>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-app-border bg-input px-5 py-3">
                    <span className="text-[11px] text-app-text-tertiary">
                        仅修改判定，原片不动
                    </span>
                    <div className="flex items-center gap-2">
                        <button type="button" className="btn-secondary" onClick={onClose}>
                            取消
                        </button>
                        {reviewGroups > 0 && (
                            <button
                                type="button"
                                className="btn-secondary border-warning/45 text-warning hover:border-warning hover:bg-warning/10"
                                onClick={onReviewQueue}
                            >
                                先看 {reviewGroups} 组
                            </button>
                        )}
                        {eligibleGroups > 0 && (
                            <button
                                type="button"
                                className="btn-primary"
                                disabled={!canExecute}
                                onClick={onExecute}
                            >
                                处理 {eligibleGroups} 组
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
