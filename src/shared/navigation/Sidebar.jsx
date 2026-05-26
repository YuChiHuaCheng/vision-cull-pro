import React from 'react';
import { FolderOpen, Funnel, Settings, Aperture } from 'lucide-react';

const NAV_ITEMS = [
    { key: 'overview', label: '项目总览', icon: FolderOpen },
    { key: 'culling', label: '照片筛选', icon: Funnel },
    { key: 'preferences', label: '偏好设置', icon: Settings },
];

export default function Sidebar({ activePage, onNavigate }) {
    return (
        <aside className="w-[176px] shrink-0 border-r border-app-border bg-sidebar px-3 py-6 flex flex-col">
            <div className="flex items-center gap-3 px-2">
                <div className="h-10 w-10 rounded-2xl bg-accent text-accent-contrast flex items-center justify-center shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
                    <Aperture className="h-6 w-6" strokeWidth={1.8} />
                </div>
                <div>
                    <div className="text-[14px] font-semibold tracking-[0.02em] text-app-text">光影选片</div>
                    <div className="mt-0.5 text-[11px] text-app-text-secondary">本地选片</div>
                </div>
            </div>

            <nav className="mt-10 flex flex-col gap-2">
                {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activePage === item.key;

                    return (
                        <button
                            key={item.key}
                            type="button"
                            onClick={() => onNavigate(item.key)}
                            className={`group flex h-12 items-center gap-3 rounded-2xl px-3 text-left transition-all ${
                                active
                                    ? 'bg-accent-soft text-accent shadow-[inset_0_0_0_1px_rgba(0,0,0,0.04)]'
                                    : 'text-app-text-secondary hover:bg-card-soft hover:text-app-text'
                            }`}
                        >
                            <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.9} />
                            <span className="text-[14px] font-medium">{item.label}</span>
                        </button>
                    );
                })}
            </nav>

        </aside>
    );
}
