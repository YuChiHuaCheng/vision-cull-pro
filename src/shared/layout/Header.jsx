import React from 'react';

export default function Header({ runtimeStatus }) {
    const analyzerReady = runtimeStatus?.analyzer?.available === true;
    const exiftoolReady = runtimeStatus?.exiftool?.ready && runtimeStatus?.exiftool?.available;

    let runtimeLabel = '正在启动';
    let runtimeTone = 'text-app-text-tertiary';
    let runtimeDot = 'bg-app-text-tertiary';

    if (runtimeStatus) {
        if (!analyzerReady) {
            runtimeLabel = '本地引擎不可用';
            runtimeTone = 'text-danger';
            runtimeDot = 'bg-danger';
        } else if (!exiftoolReady) {
            runtimeLabel = '本地引擎 · RAW 受限';
            runtimeTone = 'text-warning';
            runtimeDot = 'bg-warning';
        } else {
            runtimeLabel = '本地引擎就绪';
            runtimeTone = 'text-success';
            runtimeDot = 'bg-success shadow-[0_0_8px_rgba(52,211,153,0.8)]';
        }
    }

    return (
        <header className="app-drag flex h-[38px] shrink-0 items-center justify-between border-b border-app-border bg-[#060608] pl-[78px] pr-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
                <span className="shrink-0 font-mono text-[11px] font-semibold tracking-[0.22em] text-white">
                    VISIONCULL
                </span>
                <span className="shrink-0 rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-[0.14em] text-white/80">
                    PRO
                </span>
                <span className="hidden truncate font-mono text-[10px] text-app-text-tertiary md:inline">
                    · 本地选片
                </span>
            </div>

            <div className="app-no-drag flex shrink-0 items-center gap-2">
                <div
                    className="flex items-center gap-1.5 rounded border border-app-border bg-[#0E0E12] px-2.5 py-0.5"
                    title={runtimeStatus?.analyzer?.reason || runtimeStatus?.exiftool?.error || '本地离线视觉引擎状态'}
                >
                    <span className={`h-1.5 w-1.5 rounded-full ${runtimeDot}`} />
                    <span className={`font-mono text-[10px] font-medium tracking-[0.12em] ${runtimeTone}`}>
                        {runtimeLabel}
                    </span>
                </div>
            </div>
        </header>
    );
}
