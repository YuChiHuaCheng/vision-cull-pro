import React, { useEffect, useRef, useState } from 'react';
import appIcon from '../../assets/app-icon.png';
import {
    ArrowRight,
    ChevronDown,
    ChevronRight,
    ChevronsUpDown,
    Folder,
    FolderOpen,
    Keyboard,
    LayoutGrid,
    PanelLeftClose,
    Plus,
    Search,
    Settings,
    Sparkles,
} from 'lucide-react';

function FolderTreeRow({
    node,
    activeFolder,
    onSelectFolder,
    expandedPaths,
    onToggleExpand,
}) {
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedPaths.has(node.path);
    const isActive = activeFolder === node.path;

    return (
        <div>
            <div
                className={`group flex items-center gap-1 rounded-[8px] pr-2 text-[12px] transition-colors duration-[80ms] ${
                    isActive
                        ? 'mac-nav-pill-active font-medium'
                        : 'text-app-text-secondary hover:bg-white/[0.06] hover:text-app-text'
                }`}
                style={{ paddingLeft: `${8 + node.depth * 12}px` }}
            >
                {hasChildren ? (
                    <button
                        type="button"
                        aria-label={isExpanded ? `收起 ${node.name}` : `展开 ${node.name}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggleExpand(node.path);
                        }}
                        className="flex h-6 w-4 shrink-0 items-center justify-center opacity-65 hover:opacity-100"
                    >
                        {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    </button>
                ) : (
                    <span className="w-4 shrink-0" />
                )}

                <button
                    type="button"
                    onClick={() => onSelectFolder(node.path)}
                    title={node.path || '根目录'}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-[5px] text-left"
                >
                    {isActive || isExpanded ? (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-85" strokeWidth={1.7} />
                    ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={1.6} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{node.name}</span>
                    <span className={`shrink-0 font-mono text-[10px] tabular-nums ${isActive ? 'opacity-75' : 'opacity-55'}`}>
                        {node.totalCount}
                    </span>
                </button>
            </div>

            {hasChildren && isExpanded && (
                <div className="mt-0.5 space-y-0.5">
                    {node.children.map((child) => (
                        <FolderTreeRow
                            key={child.path}
                            node={child}
                            activeFolder={activeFolder}
                            onSelectFolder={onSelectFolder}
                            expandedPaths={expandedPaths}
                            onToggleExpand={onToggleExpand}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export default function Sidebar({
    activePage,
    onNavigate,
    onOpenShortcuts,
    hasUpdateAvailable = false,
    clearGlass = false,
    collapsed = false,
    onToggleCollapse,
    projects = [],
    currentProjectId = '',
    onSelectProject,
    onQuickImport,
    folderIndex = null,
    activeFolder = null,
    onSelectFolder,
}) {
    const [projectsPopoverOpen, setProjectsPopoverOpen] = useState(false);
    const [popoverQuery, setPopoverQuery] = useState('');
    const [expandedFolders, setExpandedFolders] = useState(() => new Set(['']));
    const popoverRef = useRef(null);
    const searchInputRef = useRef(null);

    // Auto-expand ancestor paths whenever activeFolder changes
    useEffect(() => {
        if (!activeFolder) return;
        const parts = activeFolder.split('/').filter(Boolean);
        setExpandedFolders((prev) => {
            const next = new Set(prev);
            next.add('');
            let acc = '';
            for (const part of parts) {
                acc = acc ? `${acc}/${part}` : part;
                next.add(acc);
            }
            return next;
        });
    }, [activeFolder]);

    // Close projects popover on outside click or Escape; open on Cmd/Ctrl+K
    useEffect(() => {
        const onKeyDown = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setProjectsPopoverOpen((open) => !open);
                return;
            }
            if (e.key === 'Escape' && projectsPopoverOpen) {
                setProjectsPopoverOpen(false);
            }
        };
        const onPointerDown = (e) => {
            if (projectsPopoverOpen && popoverRef.current && !popoverRef.current.contains(e.target)) {
                setProjectsPopoverOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('pointerdown', onPointerDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('pointerdown', onPointerDown);
        };
    }, [projectsPopoverOpen]);

    useEffect(() => {
        if (projectsPopoverOpen) {
            setPopoverQuery('');
            requestAnimationFrame(() => searchInputRef.current?.focus());
        }
    }, [projectsPopoverOpen]);

    const toggleExpandFolder = (folderPath) => {
        setExpandedFolders((prev) => {
            const next = new Set(prev);
            if (next.has(folderPath)) next.delete(folderPath);
            else next.add(folderPath);
            return next;
        });
    };

    const filteredProjects = popoverQuery.trim()
        ? projects.filter((p) =>
            `${p.name || ''} ${p.path || ''}`.toLowerCase().includes(popoverQuery.trim().toLowerCase())
        )
        : projects.slice(0, 6);

    const showExpandedSidebar = !collapsed;
    const currentProject = projects.find((p) => p.id === currentProjectId) || null;
    const showFolderSection = activePage === 'culling' && Boolean(currentProject && folderIndex);
    const rootFolderLabel = currentProject?.name
        || currentProject?.path?.split(/[\\/]/).filter(Boolean).pop()
        || '全部照片';

    return (
        <div className="relative flex h-full shrink-0 select-none">
            {/* Single Collapsible Workspace Sidebar (no duplicate icon rail) */}
            {showExpandedSidebar && (
                <aside
                    data-clear-glass={clearGlass ? 'true' : 'false'}
                    className="mac-sidebar flex w-[204px] shrink-0 flex-col pb-3 pt-[42px]"
                >
                    {/* Studio Title Header + Collapse Button */}
                    <div className="app-drag flex items-center justify-between px-3">
                        <button
                            type="button"
                            onClick={() => onNavigate('overview')}
                            title="LumiCull 择光"
                            className="app-no-drag flex items-center gap-2 text-left"
                        >
                            <img
                                src={appIcon}
                                alt="LumiCull 择光"
                                draggable={false}
                                className="h-6 w-6 shrink-0 rounded-[6px] object-cover ring-1 ring-black/10 dark:ring-white/10"
                            />
                            <span className="text-[13.5px] font-semibold tracking-[-0.02em] text-app-text">
                                LumiCull
                            </span>
                            <span className="rounded-[4px] border border-app-border-strong bg-card-soft px-1.5 py-[1px] text-[10px] font-medium tracking-[0.04em] text-app-text-secondary">
                                择光
                            </span>
                        </button>
                        {onToggleCollapse && (
                            <button
                                type="button"
                                aria-label="收起侧边栏"
                                title="收起侧边栏 (⌘\)"
                                onClick={onToggleCollapse}
                                className="app-no-drag flex h-6 w-6 items-center justify-center rounded-[5px] text-app-text-tertiary transition-colors hover:bg-card-soft hover:text-app-text"
                            >
                                <PanelLeftClose className="h-3.5 w-3.5" strokeWidth={1.7} />
                            </button>
                        )}
                    </div>

                    {/* Top Search / Quick Switch Pill */}
                    <div className="app-no-drag mt-3 px-3">
                        <button
                            type="button"
                            onClick={() => setProjectsPopoverOpen((v) => !v)}
                            className="mac-glass-search flex h-[30px] w-full items-center gap-2 px-2.5 text-[11.5px] text-app-text-secondary transition-colors duration-[80ms]"
                        >
                            <Search className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            <span className="flex-1 truncate text-left">快速切换项目</span>
                            <kbd className="rounded-[4px] border border-app-border bg-input px-1.5 py-[1px] font-mono text-[9.5px] text-app-text-tertiary">
                                ⌘K
                            </kbd>
                        </button>
                    </div>

                    {/* Scrollable Navigation + Folders */}
                    <div className="app-no-drag mt-4 flex-1 space-y-5 overflow-y-auto px-2.5">
                        {/* WORKSPACE */}
                        <div>
                            <div className="mb-1.5 px-2 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-app-text-tertiary">
                                工作区
                            </div>
                            <div className="space-y-0.5">
                                <button
                                    type="button"
                                    aria-current={activePage === 'overview' ? 'page' : undefined}
                                    onClick={() => {
                                        setProjectsPopoverOpen(false);
                                        onNavigate('overview');
                                    }}
                                    className={`mac-nav-pill ${activePage === 'overview' ? 'mac-nav-pill-active' : ''}`}
                                >
                                    <LayoutGrid className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
                                    <span className="flex-1 truncate text-left">项目库</span>
                                    <span className={`font-mono text-[10.5px] tabular-nums ${activePage === 'overview' ? 'opacity-65' : 'text-app-text-tertiary'}`}>
                                        {projects.length}
                                    </span>
                                </button>

                                <div className="flex items-center gap-0.5">
                                    <button
                                        type="button"
                                        aria-current={activePage === 'culling' ? 'page' : undefined}
                                        onClick={() => {
                                            setProjectsPopoverOpen(false);
                                            onNavigate('culling');
                                        }}
                                        className={`mac-nav-pill flex-1 ${activePage === 'culling' ? 'mac-nav-pill-active' : ''}`}
                                    >
                                        <Sparkles className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
                                        <span className="flex-1 truncate text-left">选片台</span>
                                        <ChevronRight
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setProjectsPopoverOpen((v) => !v);
                                            }}
                                            className={`h-3.5 w-3.5 shrink-0 transition-opacity ${
                                                projectsPopoverOpen ? 'opacity-100' : 'opacity-55 hover:opacity-100'
                                            }`}
                                        />
                                    </button>
                                </div>

                                <button
                                    type="button"
                                    aria-current={activePage === 'preferences' ? 'page' : undefined}
                                    onClick={() => {
                                        setProjectsPopoverOpen(false);
                                        onNavigate('preferences');
                                    }}
                                    className={`mac-nav-pill ${activePage === 'preferences' ? 'mac-nav-pill-active' : ''}`}
                                >
                                    <Settings className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
                                    <span className="flex-1 truncate text-left">设置</span>
                                    {hasUpdateAvailable && (
                                        <span
                                            aria-label="有可用更新"
                                            className="h-1.5 w-1.5 rounded-full bg-accent"
                                        />
                                    )}
                                </button>
                            </div>
                        </div>

                        {/* PROJECT FOLDERS TREE (always visible in Culling workspace, including single-folder projects) */}
                        {showFolderSection && (
                            <div>
                                <div className="mb-1.5 flex items-center justify-between px-2">
                                    <span className="font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-app-text-tertiary">
                                        文件夹
                                    </span>
                                    <span className="font-mono text-[10px] text-app-text-tertiary">
                                        {folderIndex.hasSubfolders ? `${folderIndex.subfolderCount} 个子目录` : '1 个目录'}
                                    </span>
                                </div>

                                <div className="space-y-0.5">
                                    {/* Root / All photos entry */}
                                    <button
                                        type="button"
                                        onClick={() => onSelectFolder?.(null)}
                                        title={folderIndex.hasSubfolders ? '查看项目全部照片' : (currentProject?.path || rootFolderLabel)}
                                        className={`mac-nav-pill py-[5px] text-[12px] ${activeFolder === null ? 'mac-nav-pill-active' : ''}`}
                                    >
                                        <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.7} />
                                        <span className="flex-1 truncate text-left">
                                            {folderIndex.hasSubfolders ? '全部照片' : rootFolderLabel}
                                        </span>
                                        <span className={`font-mono text-[10px] tabular-nums ${activeFolder === null ? 'opacity-70' : 'opacity-55'}`}>
                                            {folderIndex.root.totalCount}
                                        </span>
                                    </button>

                                    {/* Subfolder tree (when nested subfolders exist) */}
                                    {folderIndex.hasSubfolders && folderIndex.root.children.map((child) => (
                                        <FolderTreeRow
                                            key={child.path}
                                            node={child}
                                            activeFolder={activeFolder}
                                            onSelectFolder={onSelectFolder}
                                            expandedPaths={expandedFolders}
                                            onToggleExpand={toggleExpandFolder}
                                        />
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Quiet Footer: Shortcuts entry only (appearance toggles live in Settings) */}
                    {onOpenShortcuts && (
                        <div className="app-no-drag mt-2 border-t border-app-border px-2.5 pt-2.5">
                            <button
                                type="button"
                                onClick={onOpenShortcuts}
                                className="mac-nav-pill py-[6px] text-[12px]"
                            >
                                <Keyboard className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.6} />
                                <span className="flex-1 text-left">快捷键速查</span>
                                <kbd className="kbd-cap">?</kbd>
                            </button>
                        </div>
                    )}
                </aside>
            )}

            {/* Frosted Glass Floating Projects Popover */}
            {projectsPopoverOpen && (
                <div
                    ref={popoverRef}
                    role="dialog"
                    aria-label="快速切换项目"
                    className="mac-glass-popover app-no-drag fixed top-[52px] z-[65] w-[288px] overflow-hidden p-3"
                    style={{ left: showExpandedSidebar ? 212 : 16 }}
                >
                    <div className="flex items-center justify-between px-1 pb-2">
                        <div className="flex items-center gap-2">
                            <span className="text-[13px] font-semibold text-app-text">项目</span>
                            <span className="font-mono text-[11px] text-app-text-tertiary">{projects.length}</span>
                        </div>
                        <button
                            type="button"
                            title="直接导入新目录"
                            aria-label="直接导入新目录"
                            onClick={() => {
                                setProjectsPopoverOpen(false);
                                onQuickImport?.();
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded-full border border-white/10 bg-white/[0.08] text-app-text transition-colors hover:bg-white/15"
                        >
                            <Plus className="h-3.5 w-3.5" />
                        </button>
                    </div>

                    <div className="mb-2">
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={popoverQuery}
                            onChange={(e) => setPopoverQuery(e.target.value)}
                            placeholder="筛选项目名称…"
                            className="input-field h-7 text-[11.5px]"
                        />
                    </div>

                    <div className="max-h-[280px] space-y-1 overflow-y-auto">
                        {filteredProjects.length > 0 ? filteredProjects.map((project) => {
                            const isCurrent = project.id === currentProjectId;
                            return (
                                <button
                                    key={project.id}
                                    type="button"
                                    onClick={() => {
                                        setProjectsPopoverOpen(false);
                                        onSelectProject?.(project.id);
                                    }}
                                    className={`group flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left transition-colors duration-[80ms] ${
                                        isCurrent
                                            ? 'bg-white/[0.12] text-app-text'
                                            : 'hover:bg-white/[0.07] text-app-text'
                                    }`}
                                >
                                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-[7px] border border-white/10 bg-card-soft">
                                        {project.coverPreview ? (
                                            <img
                                                src={project.coverPreview}
                                                alt=""
                                                className="h-full w-full object-cover"
                                            />
                                        ) : (
                                            <div className="flex h-full w-full items-center justify-center text-app-text-tertiary">
                                                <Folder className="h-4 w-4" />
                                            </div>
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-[12px] font-medium text-app-text">
                                            {project.name}
                                        </div>
                                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-app-text-tertiary">
                                            {project.photoCount || 0} 张照片
                                            {project.result ? ` · 保留 ${project.result.selectedCount || 0}` : ''}
                                        </div>
                                    </div>
                                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-app-text-tertiary opacity-50 transition-opacity group-hover:opacity-100" />
                                </button>
                            );
                        }) : (
                            <div className="py-6 text-center text-xs text-app-text-tertiary">
                                暂无匹配项目
                            </div>
                        )}
                    </div>

                    <div className="mt-2 border-t border-white/[0.08] pt-2">
                        <button
                            type="button"
                            onClick={() => {
                                setProjectsPopoverOpen(false);
                                onNavigate('overview');
                            }}
                            className="flex w-full items-center justify-between rounded-[7px] px-2 py-1.5 text-[11.5px] text-app-text-secondary transition-colors hover:bg-white/[0.06] hover:text-app-text"
                        >
                            <span>查看全部项目</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
