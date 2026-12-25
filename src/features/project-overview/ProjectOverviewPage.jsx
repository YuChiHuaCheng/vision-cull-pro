import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PageToast from '../../shared/motion/PageToast';
import ShatterOverlay from '../../shared/motion/ShatterOverlay';
import { DUR_VIEW, EASE_ENTER, prefersReducedMotion, runInterruptibleAnimation } from '../../shared/motion/motion';
import {
    AlertTriangle,
    ArrowDownUp,
    CheckCircle2,
    FolderOpen,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    Trash2,
    Upload,
    X,
} from 'lucide-react';

function formatProjectDate(value) {
    if (!value) return '未设置';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function formatProjectTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function getProjectStatusMeta(project) {
    if (project.status === 'completed') return { label: '已完成', dot: 'bg-success' };
    if (project.status === 'processing') return { label: '质检中', dot: 'bg-accent' };
    return { label: '待筛选', dot: 'bg-app-text-tertiary' };
}

function getProjectCover(project) {
    return project.coverPreview || project.coverPhoto || null;
}

function getProjectTypeLabel(type) {
    const map = {
        wedding: '婚礼',
        portrait: '人像',
        landscape: '风景',
        commercial: '商业',
        other: '纪实',
    };
    return map[type] || '纪实';
}

function formatShortPath(rawPath = '') {
    if (!rawPath || rawPath.startsWith('/mock/')) return '尚未关联本地照片目录';
    const parts = rawPath.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 3) return rawPath;
    return `…/${parts.slice(-3).join('/')}`;
}

function getQuickFilterCounts(projects) {
    return {
        all: projects.length,
        processing: projects.filter((project) => project.status === 'processing').length,
        completed: projects.filter((project) => project.status === 'completed').length,
        pending: projects.filter((project) => project.status !== 'completed' && project.status !== 'processing').length,
    };
}

function projectMatchesFilter(project, filterKey) {
    if (filterKey === 'processing') return project.status === 'processing';
    if (filterKey === 'completed') return project.status === 'completed';
    if (filterKey === 'pending') return project.status !== 'completed' && project.status !== 'processing';
    return true;
}

function compareProjects(left, right, sortMode) {
    const leftUpdated = new Date(left.updatedAt || left.importedAt || 0).getTime();
    const rightUpdated = new Date(right.updatedAt || right.importedAt || 0).getTime();
    const leftImported = new Date(left.importedAt || 0).getTime();
    const rightImported = new Date(right.importedAt || 0).getTime();

    if (sortMode === 'updated_asc') return leftUpdated - rightUpdated;
    if (sortMode === 'updated_desc') return rightUpdated - leftUpdated;
    if (sortMode === 'imported_desc') return rightImported - leftImported;
    if (sortMode === 'photo_desc') return (right.photoCount || 0) - (left.photoCount || 0);
    if (sortMode === 'status') {
        const weight = { processing: 0, not_started: 1, completed: 2 };
        return (weight[left.status] ?? 3) - (weight[right.status] ?? 3) || (rightUpdated - leftUpdated);
    }
    if (sortMode === 'name_asc') return left.name.localeCompare(right.name, 'zh-CN');
    return rightUpdated - leftUpdated;
}

function ProjectCard({ project, onOpen, onImport, onDelete, onEdit }) {
    const statusMeta = getProjectStatusMeta(project);
    const result = project.result || {};
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [coverFailed, setCoverFailed] = useState(false);
    const cardRef = useRef(null);
    const coverImgRef = useRef(null);
    const directoryMissing = project.directoryExists === false;
    const rawCover = getProjectCover(project);
    const hasCover = Boolean(rawCover && !coverFailed);
    const total = project.photoCount || 0;
    const keepCount = result.selectedCount || 0;
    const rejectCount = result.rejectedCount || 0;
    const reviewCount = result.reviewCount ?? Math.max(0, (project.processedCount || 0) - keepCount - rejectCount);
    const keepPct = total ? Math.min(100, (keepCount / total) * 100) : 0;
    const reviewPct = total ? Math.min(100 - keepPct, (reviewCount / total) * 100) : 0;
    const rejectPct = total ? Math.min(100 - keepPct - reviewPct, (rejectCount / total) * 100) : 0;
    const keepRate = total > 0 ? Math.round((keepCount / total) * 100) : null;

    return (
        <article
            ref={cardRef}
            data-project-card-id={project.id}
            onClick={() => onOpen(project.id)}
            className="group relative flex cursor-pointer flex-col overflow-hidden rounded-[12px] border border-app-border bg-card transition-colors duration-hover ease-enter hover:border-app-border-strong hover:bg-card-soft/35"
        >
            {/* 16:10 matte contact-folio cover */}
            {hasCover ? (
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-stage-deep">
                    <img
                        ref={coverImgRef}
                        src={rawCover}
                        loading="lazy"
                        decoding="async"
                        alt=""
                        draggable={false}
                        onError={() => setCoverFailed(true)}
                        className="h-full w-full object-cover opacity-90 transition-opacity duration-hover ease-enter group-hover:opacity-100"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-card via-black/15 to-black/35" />
                    <div className="absolute left-3 top-2.5 flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/10 bg-black/65 px-2 py-0.5 font-mono text-[10px] font-medium text-[#EDEBE6] backdrop-blur-sm">
                            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
                            {statusMeta.label}
                        </span>
                        <span className="rounded-[4px] border border-white/10 bg-black/60 px-1.5 py-0.5 text-[10px] text-white/75 backdrop-blur-sm">
                            {getProjectTypeLabel(project.type)}
                        </span>
                    </div>
                    <div className="absolute right-2.5 top-2.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {onEdit && (
                            <button
                                type="button"
                                className="dark-icon-button h-7 w-7"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onEdit(project);
                                }}
                                title="编辑项目名称与类型"
                                aria-label="编辑项目"
                            >
                                <Pencil className="h-3 w-3" />
                            </button>
                        )}
                        <button
                            type="button"
                            className="dark-icon-button h-7 w-7 hover:border-danger/60 hover:bg-danger/25 hover:text-danger"
                            onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDelete(true);
                            }}
                            title="删除项目记录"
                            aria-label="删除项目记录"
                        >
                            <Trash2 className="h-3 w-3" />
                        </button>
                    </div>
                </div>
            ) : (
                <div className="flex items-center justify-between gap-2 border-b border-app-border bg-input px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-app-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-app-text">
                            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
                            {statusMeta.label}
                        </span>
                        <span className="rounded-[4px] border border-app-border px-1.5 py-0.5 text-[10px] text-app-text-secondary">
                            {getProjectTypeLabel(project.type)}
                        </span>
                        {directoryMissing && (
                            <span className="inline-flex items-center gap-1 rounded-[4px] border border-warning/35 bg-warning/10 px-1.5 py-0.5 text-[10px] text-warning">
                                <AlertTriangle className="h-3 w-3" />
                                待关联
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {onEdit && (
                            <button
                                type="button"
                                className="icon-button h-6 w-6"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onEdit(project);
                                }}
                                title="编辑项目"
                                aria-label="编辑项目"
                            >
                                <Pencil className="h-3 w-3" />
                            </button>
                        )}
                        <button
                            type="button"
                            className="icon-button h-6 w-6 hover:border-danger/60 hover:bg-danger/15 hover:text-danger"
                            onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDelete(true);
                            }}
                            title="删除项目记录"
                            aria-label="删除项目记录"
                        >
                            <Trash2 className="h-3 w-3" />
                        </button>
                    </div>
                </div>
            )}

            {/* Card body */}
            <div className="flex flex-1 flex-col justify-between p-4">
                <div className="flex items-baseline justify-between gap-3">
                    <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold tracking-[-0.015em] text-app-text" title={project.name}>
                        {project.name}
                    </h3>
                    <div className="shrink-0 font-mono text-[15px] font-semibold tabular-nums text-app-text">
                        {total}
                        <span className="ml-1 text-[10px] font-normal text-app-text-tertiary">张</span>
                    </div>
                </div>

                {/* Calibrated 2px tonal proportion bar */}
                <div className="mt-3 flex h-[2.5px] w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="bg-success" style={{ width: `${keepPct}%` }} />
                    <div className="bg-warning" style={{ width: `${reviewPct}%` }} />
                    <div className="bg-danger" style={{ width: `${rejectPct}%` }} />
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                    <div className="flex items-center gap-3">
                        <span className="text-success">保留 {keepCount}</span>
                        <span className="text-warning">待定 {reviewCount}</span>
                        <span className="text-danger">淘汰 {rejectCount}</span>
                    </div>
                    <span className="shrink-0 text-[10px] text-app-text-tertiary">
                        {keepRate != null && total > 0 ? `${keepRate}% · ` : ''}
                        {formatProjectTime(project.lastOpenedAt || project.updatedAt)}
                    </span>
                </div>

                <div className="mt-2 truncate font-mono text-[10px] text-app-text-tertiary" title={project.path}>
                    {formatShortPath(project.path)}
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-app-border pt-3">
                    <button
                        type="button"
                        className="btn-secondary h-7 flex-1 text-[11px]"
                        onClick={(event) => {
                            event.stopPropagation();
                            onImport(project.id);
                        }}
                    >
                        {directoryMissing || project.path.startsWith('/mock/')
                            ? <Upload className="h-3 w-3" />
                            : <RefreshCw className="h-3 w-3" />}
                        {directoryMissing ? '重新关联' : project.path.startsWith('/mock/') ? '导入目录' : '刷新目录'}
                    </button>
                    <button
                        type="button"
                        className="btn-primary h-7 flex-1 text-[11px]"
                        onClick={(event) => {
                            event.stopPropagation();
                            onOpen(project.id);
                        }}
                    >
                        进入选片
                    </button>
                </div>
            </div>

            {confirmDelete && (
                <div
                    className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-card/95 p-5 text-center backdrop-blur-sm"
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="text-xs font-semibold text-app-text">删除项目记录？</div>
                    <div className="mt-1 text-[11px] text-app-text-secondary">仅移除本地选片记录，原图文件保持不动</div>
                    <div className="mt-4 flex gap-2">
                        <button type="button" className="btn-secondary h-7 px-3 text-[11px]" onClick={() => setConfirmDelete(false)}>
                            取消
                        </button>
                        <button
                            type="button"
                            className="inline-flex h-7 items-center rounded-[5px] bg-danger px-3 text-[11px] font-semibold text-white transition-colors duration-hover hover:bg-danger/90"
                            onClick={(event) => {
                                setConfirmDelete(false);
                                onDelete(project.id, {
                                    rect: cardRef.current?.getBoundingClientRect() || null,
                                    originX: event.clientX,
                                    originY: event.clientY,
                                    coverImg: coverImgRef.current,
                                });
                            }}
                        >
                            确认删除
                        </button>
                    </div>
                </div>
            )}
        </article>
    );
}

export default function ProjectOverviewPage({
    projects,
    defaultSort = 'updated_desc',
    onChangeSort,
    onCreateProject,
    onCreateProjectAndImport,
    onImportToProject,
    onOpenProject,
    onDeleteProject,
    onUpdateProjectMeta,
    pageToast = null,
    onDismissToast,
}) {
    const [query, setQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [sortMode, setSortMode] = useState(defaultSort);
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [createMode, setCreateMode] = useState('import');
    const [editingProject, setEditingProject] = useState(null);
    const [draft, setDraft] = useState({
        name: '',
        type: 'wedding',
        date: new Date().toISOString().slice(0, 10),
    });
    const gridRef = useRef(null);
    const shatterRef = useRef(null);
    const pendingSiblingRectsRef = useRef(null);
    const siblingAnimsRef = useRef(new Map());

    const handleDeleteWithShatter = (projectId, shatterMeta) => {
        if (shatterMeta?.rect) {
            shatterRef.current?.shatter(shatterMeta);
        }
        // Snapshot sibling card rects (First) before state removal for smooth 200ms FLIP glide
        if (!prefersReducedMotion() && gridRef.current) {
            const map = new Map();
            gridRef.current.querySelectorAll('[data-project-card-id]').forEach((el) => {
                const id = el.getAttribute('data-project-card-id');
                if (id && id !== projectId) map.set(id, el.getBoundingClientRect());
            });
            pendingSiblingRectsRef.current = map;
        }
        onDeleteProject(projectId);
    };

    useLayoutEffect(() => {
        const firstMap = pendingSiblingRectsRef.current;
        if (!firstMap || !gridRef.current) return;
        pendingSiblingRectsRef.current = null;
        if (prefersReducedMotion()) return;

        gridRef.current.querySelectorAll('[data-project-card-id]').forEach((el) => {
            const id = el.getAttribute('data-project-card-id');
            const first = firstMap.get(id);
            if (!first) return;
            const last = el.getBoundingClientRect();
            const dx = first.left - last.left;
            const dy = first.top - last.top;
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
            const animRef = { current: siblingAnimsRef.current.get(id) || null };
            const anim = runInterruptibleAnimation(
                el,
                [
                    { transform: `translate3d(${dx}px, ${dy}px, 0)` },
                    { transform: 'translate3d(0, 0, 0)' },
                ],
                { duration: DUR_VIEW, easing: EASE_ENTER, willChange: 'transform' },
                animRef
            );
            if (anim) siblingAnimsRef.current.set(id, anim);
        });
    }, [projects]);

    useEffect(() => {
        setSortMode(defaultSort);
    }, [defaultSort]);

    const metrics = useMemo(() => {
        const totalProjects = projects.length;
        const totalPhotos = projects.reduce((sum, project) => sum + (project.photoCount || 0), 0);
        const completed = projects.filter((project) => project.status === 'completed').length;
        return { totalProjects, totalPhotos, completed };
    }, [projects]);

    const quickFilterCounts = useMemo(() => getQuickFilterCounts(projects), [projects]);

    const filteredProjects = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        return [...projects]
            .filter((project) => projectMatchesFilter(project, statusFilter))
            .filter((project) => {
                if (!normalizedQuery) return true;
                const searchText = [
                    project.name,
                    project.path,
                    getProjectTypeLabel(project.type),
                    formatProjectDate(project.importedAt),
                ].join(' ').toLowerCase();
                return searchText.includes(normalizedQuery);
            })
            .sort((left, right) => compareProjects(left, right, sortMode));
    }, [projects, query, statusFilter, sortMode]);

    const openCreateDialog = (mode) => {
        setEditingProject(null);
        setCreateMode(mode);
        setDraft({
            name: '',
            type: 'wedding',
            date: new Date().toISOString().slice(0, 10),
        });
        setIsCreateOpen(true);
    };

    const openEditDialog = (project) => {
        setEditingProject(project);
        setDraft({
            name: project.name || '',
            type: project.type || 'other',
            date: (project.importedAt || new Date().toISOString()).slice(0, 10),
        });
        setIsCreateOpen(true);
    };

    const closeCreateDialog = () => {
        setIsCreateOpen(false);
        setEditingProject(null);
        setDraft({
            name: '',
            type: 'wedding',
            date: new Date().toISOString().slice(0, 10),
        });
    };

    const submitDraft = async () => {
        if (editingProject) {
            await onUpdateProjectMeta?.(editingProject.id, {
                name: draft.name.trim() || editingProject.name,
                type: draft.type,
            });
            closeCreateDialog();
            return;
        }
        if (createMode === 'import') {
            await onCreateProjectAndImport(draft);
        } else {
            onCreateProject(draft);
        }
        closeCreateDialog();
    };

    return (
        <div className="relative h-full overflow-hidden">
            <div className="page-shell">
            {/* Editorial archive masthead */}
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-app-border pb-5">
                <div>
                    <div className="flex items-baseline gap-3.5">
                        <h1 className="page-title">项目库</h1>
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-app-text-tertiary">
                            <span>{metrics.totalProjects} 项目</span>
                            <span>·</span>
                            <span>{metrics.totalPhotos.toLocaleString()} 张照片</span>
                            <span>·</span>
                            <span className="text-success">{metrics.completed} 已完成</span>
                        </div>
                    </div>
                    <p className="page-subtitle">离线本机初筛与人像眼部检视工作台 · 原图只读，无损回写 XMP</p>
                </div>

                <div className="flex items-center gap-2">
                    <button type="button" className="btn-secondary" onClick={() => openCreateDialog('create')}>
                        <Plus className="h-3.5 w-3.5" />
                        新建空白项目
                    </button>
                    <button type="button" className="btn-primary" onClick={() => onImportToProject(null)}>
                        <FolderOpen className="h-3.5 w-3.5" />
                        直接导入目录
                    </button>
                </div>
            </div>

            {/* Quiet filter + search + sort bar */}
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <div className="flex items-center rounded-[5px] border border-app-border bg-input p-0.5">
                    {[
                        ['all', '全部', quickFilterCounts.all],
                        ['processing', '质检中', quickFilterCounts.processing],
                        ['pending', '待筛选', quickFilterCounts.pending],
                        ['completed', '已完成', quickFilterCounts.completed],
                    ].map(([key, label, count]) => (
                        <button
                            key={key}
                            type="button"
                            aria-pressed={statusFilter === key}
                            onClick={() => setStatusFilter(key)}
                            className={`inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition-colors ${
                                statusFilter === key
                                    ? 'bg-card-soft text-app-text'
                                    : 'text-app-text-secondary hover:text-app-text'
                            }`}
                        >
                            <span>{label}</span>
                            <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">{count}</span>
                        </button>
                    ))}
                </div>

                <label className="relative ml-auto min-w-[220px] max-w-xs flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-app-text-tertiary" />
                    <input
                        className="input-field pl-8"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        aria-label="搜索项目名或路径"
                        placeholder="搜索项目名或路径"
                    />
                </label>

                <label className="relative w-[150px]">
                    <ArrowDownUp className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-app-text-tertiary" />
                    <select
                        aria-label="项目排序"
                        className="input-field pl-8"
                        value={sortMode}
                        onChange={(event) => {
                            const nextSort = event.target.value;
                            setSortMode(nextSort);
                            onChangeSort?.(nextSort);
                        }}
                    >
                        <option value="updated_desc">最近更新</option>
                        <option value="imported_desc">最近导入</option>
                        <option value="photo_desc">照片最多</option>
                        <option value="status">按状态</option>
                        <option value="name_asc">按名称</option>
                    </select>
                </label>
            </div>

            {/* Project cards or serene light-table empty state */}
            {projects.length === 0 ? (
                <div className="empty-state relative mt-8">
                    <span className="absolute left-3 top-3 h-3 w-3 border-l border-t border-accent/50" />
                    <span className="absolute right-3 top-3 h-3 w-3 border-r border-t border-accent/50" />
                    <span className="absolute bottom-3 left-3 h-3 w-3 border-b border-l border-accent/50" />
                    <span className="absolute bottom-3 right-3 h-3 w-3 border-b border-r border-accent/50" />
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[6px] border border-app-border bg-input text-accent">
                        <FolderOpen className="h-5 w-5" strokeWidth={1.5} />
                    </div>
                    <div className="empty-state-title mt-4">拖入照片文件夹，开始本机选片</div>
                    <div className="empty-state-copy">支持 CR3 / ARW / NEF / RAF / DNG 与 JPG / PNG · 全程离线分析，原图保持不变</div>
                    <div className="mt-6 flex items-center justify-center gap-2.5">
                        <button type="button" className="btn-primary" onClick={() => onImportToProject(null)}>
                            <Upload className="h-3.5 w-3.5" />
                            选择照片文件夹
                        </button>
                        <button type="button" className="btn-secondary" onClick={() => openCreateDialog('create')}>
                            <Plus className="h-3.5 w-3.5" />
                            新建项目
                        </button>
                    </div>
                </div>
            ) : filteredProjects.length === 0 ? (
                <div className="empty-state mt-6">
                    <div className="empty-state-title">没有匹配的项目</div>
                    <div className="empty-state-copy">调整搜索词或状态筛选条件</div>
                    <button
                        type="button"
                        className="btn-secondary mt-4"
                        onClick={() => {
                            setQuery('');
                            setStatusFilter('all');
                        }}
                    >
                        重置筛选
                    </button>
                </div>
            ) : (
                <div ref={gridRef} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {filteredProjects.map((project) => (
                        <ProjectCard
                            key={project.id}
                            project={project}
                            onOpen={(projectId) => onOpenProject(projectId, true, null)}
                            onImport={onImportToProject}
                            onDelete={handleDeleteWithShatter}
                            onEdit={onUpdateProjectMeta ? openEditDialog : null}
                        />
                    ))}
                </div>
            )}

            {/* Create / Edit modal */}
            {isCreateOpen && (
                <dialog
                    aria-label={editingProject ? '编辑项目' : '新建项目'}
                    ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }}
                    onCancel={closeCreateDialog}
                    className="m-auto w-full max-w-md bg-transparent text-app-text backdrop:bg-black/75"
                >
                    <div className="w-full max-w-md rounded-[6px] border border-app-border-strong bg-card p-5 shadow-2xl">
                        <div className="flex items-start justify-between">
                            <div>
                                <div className="text-[15px] font-semibold text-app-text">
                                    {editingProject ? '编辑项目信息' : createMode === 'import' ? '新建并导入项目' : '新建项目'}
                                </div>
                                <div className="mt-0.5 text-xs text-app-text-secondary">
                                    {editingProject ? '仅更新本地项目名称与题材标签，不改动磁盘文件夹' : '填写项目名称与拍摄题材，原图仅在本地读取'}
                                </div>
                            </div>
                            <button type="button" className="icon-button" aria-label="关闭" onClick={closeCreateDialog}>
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>

                        <div className="mt-4 space-y-3">
                            <div>
                                <label className="field-label">项目名称</label>
                                <input
                                    className="input-field"
                                    autoFocus
                                    aria-label="项目名称"
                                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) submitDraft(); }}
                                    value={draft.name}
                                    onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                                    placeholder="例如：2026-12 婚礼跟拍"
                                />
                            </div>
                            <div className={`grid gap-3 ${editingProject ? 'grid-cols-1' : 'grid-cols-2'}`}>
                                <div>
                                    <label className="field-label">拍摄类型</label>
                                    <select
                                        className="input-field"
                                        value={draft.type}
                                        onChange={(event) => setDraft((prev) => ({ ...prev, type: event.target.value }))}
                                    >
                                        <option value="wedding">婚礼</option>
                                        <option value="portrait">人像</option>
                                        <option value="landscape">风景</option>
                                        <option value="commercial">商业</option>
                                        <option value="other">其他</option>
                                    </select>
                                </div>
                                {!editingProject && (
                                    <div>
                                        <label className="field-label">拍摄日期</label>
                                        <input
                                            className="input-field font-mono"
                                            type="date"
                                            value={draft.date}
                                            onChange={(event) => setDraft((prev) => ({ ...prev, date: event.target.value }))}
                                        />
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="mt-5 flex justify-end gap-2 border-t border-app-border pt-4">
                            <button type="button" className="btn-secondary" onClick={closeCreateDialog}>
                                取消
                            </button>
                            <button type="button" className="btn-primary" onClick={submitDraft}>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {editingProject ? '保存更改' : createMode === 'import' ? '下一步：选择目录' : '创建项目'}
                            </button>
                        </div>
                    </div>
                </dialog>
            )}
            </div>
            <ShatterOverlay ref={shatterRef} />
            <PageToast toast={pageToast} onDismiss={onDismissToast} />
        </div>
    );
}
