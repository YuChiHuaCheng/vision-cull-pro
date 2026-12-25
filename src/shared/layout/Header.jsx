import React from 'react';
import { PanelLeftOpen } from 'lucide-react';

/**
 * Slim window drag strip for non-culling pages (Library & Preferences).
 * Never duplicates page titles — only surfaces the sidebar expand button
 * when collapsed and any local-engine warning pill.
 */
export default function Header({
    runtimeStatus,
    sidebarCollapsed = false,
    onToggleSidebar,
    isMacElectron = false,
}) {
    const analyzerReady = runtimeStatus?.analyzer?.available === true;
    const exiftoolReady = runtimeStatus?.exiftool?.ready && runtimeStatus?.exiftool?.available;
    const hasIssue = Boolean(runtimeStatus && (!analyzerReady || !exiftoolReady));
    const issueLabel = !analyzerReady ? '本地引擎不可用' : 'RAW 预览受限';
    const issueTone = !analyzerReady ? 'text-danger' : 'text-warning';
    const issueDot = !analyzerReady ? 'bg-danger' : 'bg-warning';

    return (
        <header
            className={`app-drag flex h-[36px] shrink-0 items-center justify-between bg-page pr-4 ${
                sidebarCollapsed && isMacElectron ? 'pl-[76px]' : 'pl-4'
            }`}
        >
            <div className="app-no-drag flex items-center gap-2">
                {sidebarCollapsed && onToggleSidebar ? (
                    <button
                        type="button"
                        aria-label="展开侧边栏"
                        title="展开侧边栏 (⌘\)"
                        onClick={onToggleSidebar}
                        className="icon-button"
                    >
                        <PanelLeftOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                ) : null}
            </div>

            {hasIssue ? (
                <div className="app-no-drag flex shrink-0 items-center gap-2">
                    <div
                        className="flex items-center gap-1.5 rounded-[6px] border border-app-border bg-card px-2.5 py-0.5"
                        title={runtimeStatus?.analyzer?.reason || runtimeStatus?.exiftool?.error || '本地离线视觉引擎状态'}
                    >
                        <span className={`h-1.5 w-1.5 rounded-full ${issueDot}`} />
                        <span className={`font-mono text-[10px] tracking-[0.04em] ${issueTone}`}>
                            {issueLabel}
                        </span>
                    </div>
                </div>
            ) : null}
        </header>
    );
}
