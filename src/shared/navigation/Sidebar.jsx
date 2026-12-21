import React from 'react';
import { Aperture, FolderOpen, SlidersHorizontal, Sparkles } from 'lucide-react';

const NAV_ITEMS = [
    { key: 'overview', label: '项目库', short: '项目', icon: FolderOpen },
    { key: 'culling', label: '照片筛选', short: '选片', icon: Sparkles },
    { key: 'preferences', label: '偏好设置', short: '设置', icon: SlidersHorizontal },
];

export default function Sidebar({ activePage, onNavigate }) {
    return (
        <aside className="app-drag flex w-[56px] shrink-0 flex-col items-center border-r border-app-border bg-sidebar py-3">
            <div
                className="app-no-drag flex h-8 w-8 items-center justify-center rounded-md border border-app-border-strong bg-card text-accent"
                title="VisionCull Pro"
            >
                <Aperture className="h-4 w-4" strokeWidth={1.8} />
            </div>

            <nav className="app-no-drag mt-5 flex w-full flex-col items-center gap-1.5 px-1.5">
                {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activePage === item.key;

                    return (
                        <button
                            key={item.key}
                            type="button"
                            title={item.label}
                            aria-current={active ? 'page' : undefined}
                            onClick={() => onNavigate(item.key)}
                            className={`relative flex w-full flex-col items-center justify-center gap-1 rounded-md py-2 transition-colors ${
                                active
                                    ? 'bg-accent-soft/80 text-accent'
                                    : 'text-app-text-tertiary hover:bg-card-soft hover:text-app-text'
                            }`}
                        >
                            {active && (
                                <span className="absolute left-0 top-2 bottom-2 w-[2px] rounded-r bg-accent" />
                            )}
                            <Icon className="h-4 w-4" strokeWidth={active ? 2 : 1.7} />
                            <span className="text-[10px] font-medium leading-none">{item.short}</span>
                        </button>
                    );
                })}
            </nav>
        </aside>
    );
}
