import React, { useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    ClipboardCheck,
    ExternalLink,
    Link2,
    Plus,
    Trash2,
    Unlink,
    X,
} from 'lucide-react';
import RightDrawer from '../../shared/motion/RightDrawer';
import {
    createDeliverableItem,
    DELIVERABLE_PRESETS,
    DELIVERABLE_STATUS,
    linkPhotosToDeliverable,
    unlinkPhotoFromDeliverable,
} from '../../shared/results/deliverables';

const STATUS_BADGE = {
    [DELIVERABLE_STATUS.UNLINKED]: { label: '未关联', className: 'border-warning/45 bg-warning/10 text-warning' },
    [DELIVERABLE_STATUS.NO_KEEP]: { label: '无保留', className: 'border-danger/45 bg-danger/10 text-danger' },
    [DELIVERABLE_STATUS.INSUFFICIENT]: { label: '数量/主备不足', className: 'border-warning/45 bg-warning/10 text-warning' },
    [DELIVERABLE_STATUS.NOT_IN_BATCH]: { label: '本批未带出', className: 'border-warning/45 bg-warning/10 text-warning' },
    [DELIVERABLE_STATUS.READY]: { label: '已就绪', className: 'border-success/35 bg-success/10 text-success' },
};

/**
 * RightDrawer for v1.6 #2 Deliverables / Shot-List Checklist.
 * Lets photographers define must-deliver moments, link current photo / burst / multi-selection,
 * track kept vs copied counts separately, and jump directly to gaps.
 */
export default function DeliverablesDrawer({
    open,
    onClose,
    deliverables = [],
    setDeliverables,
    evaluation,
    activePhoto,
    activeGroup,
    selectedFiles = [],
    projectType = '',
    onJumpToPhoto,
    onShowNotice,
}) {
    const [newTitle, setNewTitle] = useState('');
    const [newMinCount, setNewMinCount] = useState(2);
    const [newRequirePrimary, setNewRequirePrimary] = useState(false);
    const [newRequireBackup, setNewRequireBackup] = useState(false);
    const [newTeaserPromised, setNewTeaserPromised] = useState(true);
    const [expandedId, setExpandedId] = useState(null);

    const handleCreate = (event) => {
        event?.preventDefault();
        const trimmed = newTitle.trim();
        if (!trimmed) return;
        const created = createDeliverableItem({
            title: trimmed,
            minCount: Number(newMinCount) || 1,
            requirePrimary: newRequirePrimary,
            requireBackup: newRequireBackup,
            teaserPromised: newTeaserPromised,
            photoFiles: selectedFiles.length ? selectedFiles : [],
        });
        if (!created) return;
        setDeliverables((prev) => [...prev, created]);
        setNewTitle('');
        onShowNotice?.(
            selectedFiles.length
                ? `已创建「${created.title}」并关联已勾选的 ${selectedFiles.length} 张照片`
                : `已创建必交项「${created.title}」`
        );
    };

    const handleLoadPreset = (presetKey) => {
        const templates = DELIVERABLE_PRESETS[presetKey] || [];
        if (!templates.length) return;
        const existingTitles = new Set((deliverables || []).map((d) => d.title));
        const toAdd = templates
            .filter((tpl) => !existingTitles.has(tpl.title))
            .map((tpl) => createDeliverableItem(tpl))
            .filter(Boolean);
        if (!toAdd.length) {
            onShowNotice?.('该模板的必交项已全部存在');
            return;
        }
        setDeliverables((prev) => [...prev, ...toAdd]);
        onShowNotice?.(`已导入 ${toAdd.length} 项必交模板`);
    };

    const handleLinkFiles = (id, files, label) => {
        if (!files.length) return;
        setDeliverables((prev) => prev.map((item) => (
            item.id === id ? linkPhotosToDeliverable(item, files) : item
        )));
        onShowNotice?.(`已关联 ${label}（${files.length} 张）`);
    };

    const handleUnlinkFile = (id, fileName) => {
        setDeliverables((prev) => prev.map((item) => (
            item.id === id ? unlinkPhotoFromDeliverable(item, fileName) : item
        )));
    };

    const handlePatchItem = (id, patch) => {
        setDeliverables((prev) => prev.map((item) => (
            item.id === id ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item
        )));
    };

    const handleDelete = (id, title) => {
        setDeliverables((prev) => prev.filter((item) => item.id !== id));
        onShowNotice?.(`已删除必交项「${title}」`);
    };

    const entries = evaluation?.entries || [];
    const counts = evaluation?.counts || { total: 0, ready: 0, gaps: 0, copiedDone: 0 };
    const defaultPresetKey = /婚礼|婚纱|跟拍/.test(projectType) ? 'wedding' : 'event';

    return (
        <RightDrawer
            open={open}
            onClose={onClose}
            ariaLabel="必交环节清单与查漏"
            panelClassName="flex h-full w-full max-w-[430px] flex-col border-l border-app-border-strong bg-card shadow-2xl"
        >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-app-border bg-panel px-4 py-3">
                <div className="flex items-center gap-2">
                    <ClipboardCheck className="h-4 w-4 text-app-text" />
                    <div>
                        <div className="text-xs font-semibold text-app-text">必交环节清单</div>
                        <div className="font-mono text-[10px] text-app-text-tertiary tabular-nums">
                            {counts.total > 0
                                ? `已就绪 ${counts.ready}/${counts.total} · 缺项 ${counts.gaps} · 已复制达标 ${counts.copiedDone}`
                                : '记录必交节点，导出前自动查漏'}
                        </div>
                    </div>
                </div>
                <button type="button" aria-label="关闭必交清单" onClick={onClose} className="icon-button h-7 w-7">
                    <X className="h-3.5 w-3.5" />
                </button>
            </div>

            {/* Body */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                {/* New item creator */}
                <form onSubmit={handleCreate} className="space-y-2 rounded-[6px] border border-app-border bg-input/70 p-3">
                    <div className="flex items-center gap-1.5">
                        <input
                            type="text"
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            placeholder="新建必交项（如：双方父母合影、第二轮颁奖）"
                            className="input-field h-7 flex-1 text-xs"
                        />
                        <input
                            type="number"
                            min={1}
                            max={99}
                            value={newMinCount}
                            onChange={(e) => setNewMinCount(Math.max(1, Number(e.target.value) || 1))}
                            title="最少保留张数"
                            aria-label="最少保留张数"
                            className="input-field h-7 w-14 text-center font-mono text-xs tabular-nums"
                        />
                        <button
                            type="submit"
                            disabled={!newTitle.trim()}
                            className="btn-primary h-7 shrink-0 px-2.5 text-[11px] disabled:opacity-40"
                        >
                            <Plus className="h-3 w-3" />
                            添加
                        </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-app-text-secondary">
                        <label className="inline-flex cursor-pointer items-center gap-1">
                            <input
                                type="checkbox"
                                checked={newRequirePrimary}
                                onChange={(e) => setNewRequirePrimary(e.target.checked)}
                            />
                            <span>需主选</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1">
                            <input
                                type="checkbox"
                                checked={newRequireBackup}
                                onChange={(e) => setNewRequireBackup(e.target.checked)}
                            />
                            <span>需备选</span>
                        </label>
                        <label
                            className="inline-flex cursor-pointer items-center gap-1"
                            title="勾选后，在分批/预告导出核对时会重点检查该项是否带出"
                        >
                            <input
                                type="checkbox"
                                checked={newTeaserPromised}
                                onChange={(e) => setNewTeaserPromised(e.target.checked)}
                            />
                            <span>预告必交</span>
                        </label>
                    </div>
                </form>

                {/* Quick presets when empty or as helper */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-app-text-tertiary">
                    <span>常用场景模板：</span>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => handleLoadPreset('wedding')}
                            className={`rounded-[4px] border px-2 py-0.5 text-[10.5px] transition-colors ${
                                defaultPresetKey === 'wedding'
                                    ? 'border-app-border-strong bg-card-soft text-app-text'
                                    : 'border-app-border bg-input text-app-text-secondary hover:text-app-text'
                            }`}
                        >
                            + 婚礼跟拍模板
                        </button>
                        <button
                            type="button"
                            onClick={() => handleLoadPreset('event')}
                            className={`rounded-[4px] border px-2 py-0.5 text-[10.5px] transition-colors ${
                                defaultPresetKey === 'event'
                                    ? 'border-app-border-strong bg-card-soft text-app-text'
                                    : 'border-app-border bg-input text-app-text-secondary hover:text-app-text'
                            }`}
                        >
                            + 活动会议模板
                        </button>
                    </div>
                </div>

                {/* Deliverables list */}
                {entries.length === 0 ? (
                    <div className="rounded-[6px] border border-dashed border-app-border bg-input/40 px-4 py-8 text-center text-xs text-app-text-tertiary">
                        暂未建立必交环节。新建条目后可将当前帧、整组连拍或多选照片关联进去，导出前自动查漏。
                    </div>
                ) : (
                    <div className="space-y-2">
                        {entries.map((entry) => {
                            const { item, status, detail, linkedFiles, keptFiles, copiedFiles, isGap, jumpFile } = entry;
                            const badge = STATUS_BADGE[status] || STATUS_BADGE[DELIVERABLE_STATUS.UNLINKED];
                            const isExpanded = expandedId === item.id;
                            const activeLinked = Boolean(activePhoto && linkedFiles.includes(activePhoto));

                            return (
                                <div
                                    key={item.id}
                                    className={`rounded-[6px] border bg-panel p-2.5 transition-colors ${
                                        isGap ? 'border-warning/35' : 'border-app-border'
                                    }`}
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setExpandedId(isExpanded ? null : item.id)}
                                            className="min-w-0 flex-1 text-left"
                                        >
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {isGap
                                                    ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
                                                    : <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />}
                                                <span className="truncate text-xs font-semibold text-app-text">{item.title}</span>
                                                <span className={`rounded-[3px] border px-1.5 py-0.5 font-mono text-[9.5px] font-medium leading-none ${badge.className}`}>
                                                    {badge.label}
                                                </span>
                                                {item.teaserPromised && (
                                                    <span className="rounded-[3px] border border-app-border bg-input px-1 py-0.5 font-mono text-[9px] leading-none text-app-text-secondary">
                                                        预告
                                                    </span>
                                                )}
                                            </div>
                                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[10px] text-app-text-secondary tabular-nums">
                                                <span>已选 {keptFiles.length}/{item.minCount}</span>
                                                <span>已复制 {copiedFiles.length}</span>
                                                <span>关联 {linkedFiles.length}</span>
                                                {item.requirePrimary && <span className="text-app-text">需主选</span>}
                                                {item.requireBackup && <span className="text-app-text">需备选</span>}
                                            </div>
                                            {isGap && (
                                                <div className="mt-1 text-[10.5px] text-warning">{detail}</div>
                                            )}
                                        </button>

                                        <button
                                            type="button"
                                            aria-label={`删除 ${item.title}`}
                                            onClick={() => handleDelete(item.id, item.title)}
                                            className="icon-button h-6 w-6 shrink-0 text-app-text-tertiary hover:text-danger"
                                        >
                                            <Trash2 className="h-3 w-3" />
                                        </button>
                                    </div>

                                    {/* Quick link & jump actions */}
                                    <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-app-border/70 pt-2">
                                        {activePhoto && (
                                            <button
                                                type="button"
                                                onClick={() => (
                                                    activeLinked
                                                        ? handleUnlinkFile(item.id, activePhoto)
                                                        : handleLinkFiles(item.id, [activePhoto], '当前照片')
                                                )}
                                                className={`inline-flex h-6 items-center gap-1 rounded-[4px] border px-2 text-[10.5px] transition-colors ${
                                                    activeLinked
                                                        ? 'border-app-text/50 bg-card-soft text-app-text'
                                                        : 'border-app-border bg-input text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                                }`}
                                            >
                                                {activeLinked ? <Unlink className="h-2.5 w-2.5" /> : <Link2 className="h-2.5 w-2.5" />}
                                                {activeLinked ? '取消关联当前帧' : '关联当前帧'}
                                            </button>
                                        )}
                                        {activeGroup && activeGroup.size >= 2 && (
                                            <button
                                                type="button"
                                                onClick={() => handleLinkFiles(item.id, activeGroup.files, '当前连拍组')}
                                                className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-app-border bg-input px-2 text-[10.5px] text-app-text-secondary transition-colors hover:border-app-border-strong hover:text-app-text"
                                            >
                                                <Link2 className="h-2.5 w-2.5" />
                                                关联本组 ({activeGroup.size})
                                            </button>
                                        )}
                                        {selectedFiles.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => handleLinkFiles(item.id, selectedFiles, '已勾选照片')}
                                                className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-accent/45 bg-accent/10 px-2 text-[10.5px] text-accent transition-colors hover:bg-accent/18"
                                            >
                                                <Link2 className="h-2.5 w-2.5" />
                                                关联已选 ({selectedFiles.length})
                                            </button>
                                        )}
                                        {jumpFile && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    onJumpToPhoto?.(jumpFile);
                                                    onClose?.();
                                                }}
                                                className="ml-auto inline-flex h-6 items-center gap-1 rounded-[4px] border border-app-border bg-input px-2 text-[10.5px] text-app-text hover:border-app-border-strong"
                                            >
                                                <ExternalLink className="h-2.5 w-2.5" />
                                                看候选
                                            </button>
                                        )}
                                    </div>

                                    {/* Expanded item settings & linked file list */}
                                    {isExpanded && (
                                        <div className="mt-2 space-y-2 border-t border-app-border/70 pt-2 text-[11px]">
                                            <div className="flex flex-wrap items-center gap-3 text-app-text-secondary">
                                                <label className="inline-flex items-center gap-1">
                                                    <span>最少</span>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        max={99}
                                                        value={item.minCount}
                                                        onChange={(e) => handlePatchItem(item.id, { minCount: Math.max(1, Number(e.target.value) || 1) })}
                                                        className="input-field h-5 w-12 px-1 text-center font-mono text-[10.5px]"
                                                    />
                                                    <span>张</span>
                                                </label>
                                                <label className="inline-flex cursor-pointer items-center gap-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={item.requirePrimary}
                                                        onChange={(e) => handlePatchItem(item.id, { requirePrimary: e.target.checked })}
                                                    />
                                                    <span>需主选</span>
                                                </label>
                                                <label className="inline-flex cursor-pointer items-center gap-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={item.requireBackup}
                                                        onChange={(e) => handlePatchItem(item.id, { requireBackup: e.target.checked })}
                                                    />
                                                    <span>需备选</span>
                                                </label>
                                                <label className="inline-flex cursor-pointer items-center gap-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={item.teaserPromised}
                                                        onChange={(e) => handlePatchItem(item.id, { teaserPromised: e.target.checked })}
                                                    />
                                                    <span>预告必交</span>
                                                </label>
                                            </div>

                                            {linkedFiles.length > 0 && (
                                                <div className="max-h-28 space-y-1 overflow-y-auto rounded-[4px] border border-app-border bg-input/60 p-1.5">
                                                    {linkedFiles.map((fileName) => {
                                                        const isKept = keptFiles.includes(fileName);
                                                        const isCopied = copiedFiles.includes(fileName);
                                                        return (
                                                            <div key={fileName} className="flex items-center justify-between gap-2 text-[10.5px]">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        onJumpToPhoto?.(fileName);
                                                                        onClose?.();
                                                                    }}
                                                                    className="min-w-0 flex-1 truncate text-left font-mono text-app-text hover:underline"
                                                                    title={fileName}
                                                                >
                                                                    {fileName.split('/').pop()}
                                                                </button>
                                                                <span className={`shrink-0 font-mono text-[9.5px] ${isKept ? 'text-success' : 'text-app-text-tertiary'}`}>
                                                                    {isCopied ? '已复制' : isKept ? '已保留' : '未保留'}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    aria-label={`移除 ${fileName}`}
                                                                    onClick={() => handleUnlinkFile(item.id, fileName)}
                                                                    className="text-app-text-tertiary hover:text-danger"
                                                                >
                                                                    <X className="h-3 w-3" />
                                                                </button>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Footer */}
            <div className="border-t border-app-border bg-panel px-4 py-2 text-[10.5px] text-app-text-tertiary">
                本机自动跟踪「已选」与「已复制」状态；全项目导出检查全部必交项，筛选/勾选分批预告导出仅检查标为「预告」的承诺项。
            </div>
        </RightDrawer>
    );
}
