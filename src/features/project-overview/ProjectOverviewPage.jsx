import React, { useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    ArrowDownUp,
    CalendarDays,
    CheckCircle2,
    Clock3,
    FolderKanban,
    Images,
    Plus,
    Search,
    Sparkles,
    Trash2,
    Upload,
    X,
} from 'lucide-react';

function formatProjectDate(value) {
    if (!value) return '未设置日期';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function formatProjectTime(value) {
    if (!value) return '尚未更新';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function getProjectStatusMeta(project) {
    if (project.status === 'completed') {
        return { label: '已完成', tone: 'success' };
    }
    if (project.status === 'processing') {
        return { label: '筛选中', tone: 'info' };
    }
    return { label: '未筛选', tone: 'muted' };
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
        other: '其他',
    };
    return map[type] || '未分类';
}

function getQuickFilterCounts(projects) {
    return {
        all: projects.length,
        processing: projects.filter((project) => project.status === 'processing').length,
        completed: projects.filter((project) => project.status === 'completed').length,
        pending: projects.filter((project) => project.status !== 'completed').length,
    };
}

function projectMatchesFilter(project, filterKey) {
    if (filterKey === 'processing') return project.status === 'processing';
    if (filterKey === 'completed') return project.status === 'completed';
    if (filterKey === 'pending') return project.status !== 'completed';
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

function StatCard({ icon: Icon, label, value, unit, tone = 'default', caption }) {
    const toneClass = {
        default: 'bg-card text-app-text',
        success: 'bg-card text-success',
        warning: 'bg-card text-warning',
        info: 'bg-card text-info',
    }[tone];

    return (
        <div className="rounded-3xl border border-app-border bg-card px-7 py-6 shadow-app-card">
            <div className={`mb-5 flex h-14 w-14 items-center justify-center rounded-2xl ${toneClass}`}>
                <Icon className="h-7 w-7" strokeWidth={1.8} />
            </div>
            <div className="text-sm text-app-text-secondary">{label}</div>
            <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[40px] font-semibold tracking-[-0.03em] text-app-text">{value}</span>
                {unit ? <span className="text-sm text-app-text-secondary">{unit}</span> : null}
            </div>
            {caption ? <div className="mt-3 text-xs text-app-text-tertiary">{caption}</div> : null}
        </div>
    );
}

function ProjectCard({ project, onOpen, onImport, onDelete }) {
    const statusMeta = getProjectStatusMeta(project);
    const result = project.result || {};
    const [confirmDelete, setConfirmDelete] = useState(false);
    const directoryMissing = project.directoryExists === false;
    const cover = getProjectCover(project);
    const resultItems = [
        { label: '已选', value: result.selectedCount || 0, tone: 'text-success' },
        { label: '拒绝', value: result.rejectedCount || 0, tone: 'text-danger' },
        { label: '均分', value: result.averageScore || 0, tone: 'text-app-text' },
        { label: '保留', value: `${result.retentionRate || 0}%`, tone: 'text-app-text' },
    ];

    return (
        <div
            onDoubleClick={() => onOpen(project.id)}
            onClick={() => onOpen(project.id, false)}
            className="group rounded-[28px] border border-app-border bg-card p-4 text-left shadow-app-card transition-all hover:-translate-y-0.5 hover:border-app-border-strong hover:shadow-[0_22px_48px_rgba(0,0,0,0.10)]"
        >
            <div className="grid grid-cols-[180px_1fr] gap-6">
                <div className="relative aspect-[4/3] overflow-hidden rounded-[22px] bg-card-soft">
                    {cover ? (
                        <img
                            src={cover}
                            alt={project.name}
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                    ) : (
                        <div className="flex h-full w-full items-center justify-center bg-card-soft">
                            <Images className="h-10 w-10 text-app-text-tertiary" strokeWidth={1.5} />
                        </div>
                    )}
                    {project.status === 'completed' ? (
                        <div className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-success/15 text-success backdrop-blur">
                            <CheckCircle2 className="h-5 w-5" strokeWidth={2.2} />
                        </div>
                    ) : null}
                    {directoryMissing ? (
                        <div className="absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-warning/15 text-warning backdrop-blur">
                            <AlertTriangle className="h-5 w-5" strokeWidth={2.2} />
                        </div>
                    ) : null}
                </div>

                <div className="min-w-0">
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <div className="truncate text-[17px] font-semibold text-app-text">{project.name}</div>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                <span className="status-pill status-pill-muted">{getProjectTypeLabel(project.type)}</span>
                                <span className={`status-pill status-pill-${statusMeta.tone}`}>{statusMeta.label}</span>
                                {directoryMissing ? <span className="status-pill status-pill-warning">目录待关联</span> : null}
                            </div>
                        </div>
                        <button
                            type="button"
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-app-border text-app-text-tertiary opacity-0 transition-all hover:border-danger/40 hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
                            onClick={(event) => {
                                event.stopPropagation();
                                setConfirmDelete(true);
                            }}
                            title="删除项目记录"
                        >
                            <Trash2 className="h-4 w-4" />
                        </button>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2 text-sm text-app-text-secondary">
                        <div className="flex items-center gap-2">
                            <CalendarDays className="h-4 w-4" strokeWidth={1.8} />
                            <span>{formatProjectDate(project.importedAt)} 导入</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Clock3 className="h-4 w-4" strokeWidth={1.8} />
                            <span>{formatProjectTime(project.lastOpenedAt || project.updatedAt)}</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Images className="h-4 w-4" strokeWidth={1.8} />
                            <span>{project.photoCount || 0} 张</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                            <span>
                                {project.status === 'completed'
                                    ? `${result.selectedCount || 0} 张保留`
                                    : `已处理 ${project.processedCount || 0} 张`}
                            </span>
                        </div>
                    </div>

                    <div className="mt-5 flex items-center gap-2">
                        <button
                            type="button"
                            className="inline-flex items-center gap-2 rounded-2xl border border-app-border bg-card-soft px-4 py-2 text-xs font-medium text-app-text-secondary transition hover:border-warning/50 hover:text-warning"
                            onClick={(event) => {
                                event.stopPropagation();
                                onImport(project.id);
                            }}
                        >
                            <Upload className="h-4 w-4" strokeWidth={1.8} />
                            {directoryMissing ? '重新关联' : '导入照片'}
                        </button>
                        <button
                            type="button"
                            className="inline-flex items-center gap-2 rounded-2xl border border-app-border px-4 py-2 text-xs font-medium text-app-text-secondary transition hover:border-app-border-strong hover:text-app-text"
                            onClick={(event) => {
                                event.stopPropagation();
                                onOpen(project.id);
                            }}
                        >
                            进入筛选
                        </button>
                    </div>

                    {project.status === 'processing' ? (
                        <div className="mt-4">
                            <div className="overflow-hidden rounded-full bg-card-soft">
                                <div
                                    className="h-2 rounded-full bg-info transition-all"
                                    style={{
                                        width: `${project.photoCount ? Math.min(100, Math.round(((project.processedCount || 0) / project.photoCount) * 100)) : 0}%`,
                                    }}
                                />
                            </div>
                        </div>
                    ) : null}

                    {project.status === 'completed' ? (
                        <div className="mt-5 border-t border-app-border pt-4">
                            <div className="mb-3 text-xs uppercase tracking-[0.12em] text-app-text-tertiary">筛选结果</div>
                            <div className="grid grid-cols-2 gap-2">
                                {resultItems.map((item) => (
                                    <div key={item.label} className="rounded-2xl bg-card-soft px-3 py-2">
                                        <div className="text-[11px] text-app-text-secondary">{item.label}</div>
                                        <div className={`mt-1 text-[24px] font-semibold leading-none tracking-[-0.03em] ${item.tone}`}>{item.value}</div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>

            {confirmDelete ? (
                <div
                    className="mt-4 rounded-2xl border border-danger/30 bg-danger/10 p-4"
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="text-sm font-medium text-app-text">删除这个项目记录？</div>
                    <div className="mt-1 text-xs text-app-text-secondary">不会删除原始照片，只会移除应用内的项目和筛选状态。</div>
                    <div className="mt-3 flex gap-2">
                        <button type="button" className="rounded-xl bg-danger px-3 py-2 text-xs font-medium text-white" onClick={() => onDelete(project.id)}>删除</button>
                        <button type="button" className="rounded-xl border border-app-border px-3 py-2 text-xs font-medium text-app-text-secondary hover:text-app-text" onClick={() => setConfirmDelete(false)}>取消</button>
                    </div>
                </div>
            ) : null}
        </div>
    );
}

export default function ProjectOverviewPage({
    projects,
    defaultSort = 'updated_desc',
    onCreateProject,
    onCreateProjectAndImport,
    onImportToProject,
    onOpenProject,
    onDeleteProject,
}) {
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [createMode, setCreateMode] = useState('create');
    const [query, setQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [sortMode, setSortMode] = useState(defaultSort);
    const [draft, setDraft] = useState({
        name: '',
        type: 'wedding',
        date: new Date().toISOString().slice(0, 10),
    });

    useEffect(() => {
        setSortMode(defaultSort || 'updated_desc');
    }, [defaultSort]);

    const metrics = useMemo(() => {
        const totalProjects = projects.length;
        const totalPhotos = projects.reduce((sum, project) => sum + (project.photoCount || 0), 0);
        const completed = projects.filter((project) => project.status === 'completed').length;
        const waiting = projects.filter((project) => project.status !== 'completed').length;
        return { totalProjects, totalPhotos, completed, waiting };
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
        setCreateMode(mode);
        setIsCreateOpen(true);
    };

    const resetDraft = () => {
        setDraft({
            name: '',
            type: 'wedding',
            date: new Date().toISOString().slice(0, 10),
        });
    };

    const closeCreateDialog = () => {
        setIsCreateOpen(false);
        resetDraft();
    };

    const submitDraft = async () => {
        if (createMode === 'import') {
            await onCreateProjectAndImport(draft);
        } else {
            onCreateProject(draft);
        }
        closeCreateDialog();
    };

    const highlightedProject = filteredProjects[0] || null;

    return (
        <div className="page-shell">
            <div className="page-header-row">
                <div>
                    <h1 className="page-title">项目总览</h1>
                    <p className="page-subtitle">查看、搜索和继续处理本地摄影项目</p>
                </div>

                <div className="flex items-center gap-4">
                    <button type="button" className="btn-secondary px-7" onClick={() => openCreateDialog('create')}>
                        <Plus className="h-5 w-5" />
                        新建项目
                    </button>
                    <button type="button" className="btn-primary px-7" onClick={() => openCreateDialog('import')}>
                        <Upload className="h-5 w-5" />
                        导入照片
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-4 gap-6">
                <StatCard icon={FolderKanban} label="项目总数" value={metrics.totalProjects} unit="项目" caption="所有本地项目记录" />
                <StatCard icon={Images} label="照片总数" value={metrics.totalPhotos.toLocaleString()} unit="张" tone="warning" caption="跨项目累计导入" />
                <StatCard icon={CheckCircle2} label="已完成筛选" value={metrics.completed} unit="项目" tone="success" caption="可直接导出结果" />
                <StatCard icon={Clock3} label="待筛选" value={metrics.waiting} unit="项目" tone="info" caption="仍可继续处理" />
            </div>

            <div className="mt-8 grid grid-cols-[1.2fr_0.8fr] gap-6">
                <div className="page-card p-6">
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <div className="text-sm uppercase tracking-[0.12em] text-app-text-tertiary">项目库</div>
                            <h2 className="mt-2 text-[28px] font-semibold tracking-[-0.04em] text-app-text">更快地找到正在处理的项目</h2>
                        </div>
                        <div className="rounded-2xl border border-app-border bg-card-soft px-4 py-3 text-right">
                            <div className="text-xs text-app-text-tertiary">当前结果</div>
                            <div className="mt-1 text-2xl font-semibold tracking-[-0.04em] text-app-text">{filteredProjects.length}</div>
                        </div>
                    </div>

                    <div className="mt-6 flex flex-wrap items-center gap-3">
                        {[
                            ['all', `全部 ${quickFilterCounts.all}`],
                            ['processing', `处理中 ${quickFilterCounts.processing}`],
                            ['pending', `待筛选 ${quickFilterCounts.pending}`],
                            ['completed', `已完成 ${quickFilterCounts.completed}`],
                        ].map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                className={`choice-pill ${statusFilter === key ? 'choice-pill-active' : ''}`}
                                onClick={() => setStatusFilter(key)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    <div className="mt-6 grid grid-cols-[1fr_220px] gap-4">
                        <label className="relative block">
                            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-tertiary" />
                            <input
                                className="input-field pl-11"
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder="搜索项目名、项目类型、目录路径"
                            />
                        </label>

                        <label className="relative block">
                            <ArrowDownUp className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-app-text-tertiary" />
                            <select className="input-field pl-11" value={sortMode} onChange={(event) => setSortMode(event.target.value)}>
                                <option value="updated_desc">最近更新优先</option>
                                <option value="imported_desc">最近导入优先</option>
                                <option value="photo_desc">照片数量优先</option>
                                <option value="status">按筛选状态</option>
                                <option value="name_asc">按名称排序</option>
                                <option value="updated_asc">最早更新优先</option>
                            </select>
                        </label>
                    </div>
                </div>

                <div className="page-card overflow-hidden">
                    <div className="border-b border-app-border px-6 py-5">
                        <div className="text-sm uppercase tracking-[0.12em] text-app-text-tertiary">最近继续处理</div>
                        <div className="mt-2 text-[24px] font-semibold tracking-[-0.04em] text-app-text">继续上次的工作节奏</div>
                    </div>
                    {highlightedProject ? (
                        <div className="p-6">
                            <div className="rounded-[26px] border border-app-border bg-card-soft p-5">
                                <div className="text-[18px] font-semibold text-app-text">{highlightedProject.name}</div>
                                <div className="mt-2 text-sm text-app-text-secondary">{getProjectTypeLabel(highlightedProject.type)} · 最近更新 {formatProjectTime(highlightedProject.updatedAt)}</div>
                                <div className="mt-5 grid grid-cols-3 gap-3">
                                    <div className="rounded-2xl bg-card px-4 py-3">
                                        <div className="text-xs text-app-text-secondary">照片</div>
                                        <div className="mt-1 text-2xl font-semibold text-app-text">{highlightedProject.photoCount || 0}</div>
                                    </div>
                                    <div className="rounded-2xl bg-card px-4 py-3">
                                        <div className="text-xs text-app-text-secondary">已处理</div>
                                        <div className="mt-1 text-2xl font-semibold text-app-text">{highlightedProject.processedCount || 0}</div>
                                    </div>
                                    <div className="rounded-2xl bg-card px-4 py-3">
                                        <div className="text-xs text-app-text-secondary">状态</div>
                                        <div className="mt-1 text-sm font-medium text-app-text">{getProjectStatusMeta(highlightedProject).label}</div>
                                    </div>
                                </div>
                                <div className="mt-5 flex gap-3">
                                    <button type="button" className="btn-primary flex-1 justify-center" onClick={() => onOpenProject(highlightedProject.id)}>
                                        继续筛选
                                    </button>
                                    <button type="button" className="btn-secondary flex-1 justify-center" onClick={() => onImportToProject(highlightedProject.id)}>
                                        追加导入
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="p-6 text-sm text-app-text-secondary">创建项目后，这里会优先显示最近更新的项目。</div>
                    )}
                </div>
            </div>

            <div className="mt-8 flex items-center justify-between">
                <h2 className="section-title">项目列表</h2>
                <div className="text-sm text-app-text-secondary">双击项目卡片可直接进入照片筛选</div>
            </div>

            {projects.length === 0 ? (
                <div className="empty-state mt-6">
                    <div className="empty-state-title">还没有项目</div>
                    <div className="empty-state-copy">新建一个项目，或直接导入照片开始筛选。</div>
                    <div className="mt-6 flex items-center justify-center gap-4">
                        <button type="button" className="btn-primary" onClick={() => openCreateDialog('create')}>
                            新建项目
                        </button>
                        <button type="button" className="btn-secondary" onClick={() => openCreateDialog('import')}>
                            导入照片
                        </button>
                    </div>
                </div>
            ) : filteredProjects.length === 0 ? (
                <div className="empty-state mt-6">
                    <div className="empty-state-title">没有匹配的项目</div>
                    <div className="empty-state-copy">试试调整搜索词、切换状态筛选，或者查看全部项目。</div>
                    <div className="mt-6 flex items-center justify-center gap-4">
                        <button type="button" className="btn-secondary" onClick={() => { setQuery(''); setStatusFilter('all'); }}>
                            清空筛选
                        </button>
                    </div>
                </div>
            ) : (
                <div className="mt-6 grid grid-cols-2 gap-6 xl:grid-cols-3">
                    {filteredProjects.map((project) => (
                        <ProjectCard
                            key={project.id}
                            project={project}
                            onOpen={(projectId, jump = true) => onOpenProject(projectId, jump)}
                            onImport={onImportToProject}
                            onDelete={onDeleteProject}
                        />
                    ))}
                </div>
            )}

            {projects.length > 0 ? (
                <div className="mt-8 flex justify-center text-sm text-app-text-secondary">
                    共 {projects.length} 个项目，当前显示 {filteredProjects.length} 个
                </div>
            ) : null}

            {isCreateOpen ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm">
                    <div className="w-full max-w-xl rounded-[30px] border border-app-border bg-card p-8 shadow-[0_30px_80px_rgba(0,0,0,0.24)]">
                        <div className="flex items-start justify-between">
                            <div>
                                <div className="text-[32px] font-semibold tracking-[-0.04em] text-app-text">
                                    {createMode === 'import' ? '导入照片' : '新建项目'}
                                </div>
                                <div className="mt-2 text-sm text-app-text-secondary">
                                    {createMode === 'import' ? '先填写项目资料，随后选择照片目录。' : '先定义项目，之后可在项目卡片中导入照片。'}
                                </div>
                            </div>
                            <button type="button" className="icon-button" onClick={closeCreateDialog}>
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="mt-8 space-y-5">
                            <div>
                                <label className="field-label">项目名称</label>
                                <input
                                    className="input-field"
                                    value={draft.name}
                                    onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                                    placeholder="例如：林子 & 雨桐 · 婚礼"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="field-label">项目类型</label>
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

                                <div>
                                    <label className="field-label">项目日期</label>
                                    <input
                                        className="input-field"
                                        type="date"
                                        value={draft.date}
                                        onChange={(event) => setDraft((prev) => ({ ...prev, date: event.target.value }))}
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="mt-8 flex justify-end gap-4">
                            <button type="button" className="btn-secondary" onClick={closeCreateDialog}>
                                取消
                            </button>
                            <button
                                type="button"
                                className="btn-primary"
                                onClick={submitDraft}
                            >
                                {createMode === 'import' ? '下一步：选择照片' : '创建项目'}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
