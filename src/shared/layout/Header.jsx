import React from 'react';
import { MoonStar, SunMedium } from 'lucide-react';

export default function Header({ theme, toggleTheme, runtimeStatus }) {
    const analyzerReady = runtimeStatus?.analyzer?.available === true;
    const exiftoolReady = runtimeStatus?.exiftool?.available === true;

    let runtimeLabel = 'BOOTING';
    let runtimeTone = 'text-app-text-secondary';
    let runtimeDot = 'bg-app-text-tertiary';

    if (runtimeStatus) {
        if (!analyzerReady) {
            runtimeLabel = 'ANALYZER MISSING';
            runtimeTone = 'text-danger';
            runtimeDot = 'bg-danger';
        } else if (!exiftoolReady) {
            runtimeLabel = 'LOCAL READY / JPG';
            runtimeTone = 'text-warning';
            runtimeDot = 'bg-accent';
        } else {
            runtimeLabel = 'LOCAL READY';
            runtimeTone = 'text-success';
            runtimeDot = 'bg-success';
        }
    }

    return (
        <header className="flex h-[52px] items-center justify-end border-b border-app-border bg-page px-6">
            <div className="flex items-center gap-4">
                <div
                    className="flex items-center gap-2 rounded-full border border-app-border bg-card px-3 py-1.5 shadow-app-soft"
                    title={runtimeStatus?.analyzer?.reason || runtimeStatus?.exiftool?.error || '本地运行状态'}
                >
                    <div className={`h-2.5 w-2.5 rounded-full ${runtimeDot}`} />
                    <span className={`text-[11px] font-medium tracking-[0.14em] uppercase ${runtimeTone}`}>{runtimeLabel}</span>
                </div>

                <button
                    onClick={toggleTheme}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-app-border bg-card text-app-text-secondary transition-colors hover:text-app-text hover:border-app-border-strong"
                    title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Mode`}
                >
                    {theme === 'dark' ? <SunMedium className="h-4 w-4" /> : <MoonStar className="h-4 w-4" />}
                </button>
            </div>
        </header>
    );
}
