import React, { useEffect, useMemo, useState } from 'react';

function buildAreaPath(bins, width, height) {
    if (!Array.isArray(bins) || bins.length < 2) return '';
    const step = width / (bins.length - 1);
    const points = bins.map((v, i) => {
        const clamped = Math.max(0, Math.min(100, Number(v) || 0));
        const x = (i * step).toFixed(2);
        const y = (height - (clamped / 100) * (height - 4)).toFixed(2);
        return `${x},${y}`;
    });
    return `M0,${height} L${points.join(' L')} L${width},${height} Z`;
}

function buildLinePath(bins, width, height) {
    if (!Array.isArray(bins) || bins.length < 2) return '';
    const step = width / (bins.length - 1);
    return bins
        .map((v, i) => {
            const clamped = Math.max(0, Math.min(100, Number(v) || 0));
            const x = (i * step).toFixed(2);
            const y = (height - (clamped / 100) * (height - 4)).toFixed(2);
            return `${i === 0 ? 'M' : 'L'}${x},${y}`;
        })
        .join(' ');
}

function sampleImageHistogram(src, bins = 64) {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
            try {
                const maxDim = 128;
                const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const w = Math.max(8, Math.round((img.naturalWidth || maxDim) * scale));
                const h = Math.max(8, Math.round((img.naturalHeight || maxDim) * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) return resolve(null);
                ctx.drawImage(img, 0, 0, w, h);
                const { data } = ctx.getImageData(0, 0, w, h);
                const r = new Float64Array(bins);
                const g = new Float64Array(bins);
                const b = new Float64Array(bins);
                const luma = new Float64Array(bins);
                const scaleBin = (bins - 1) / 255;
                for (let i = 0; i < data.length; i += 4) {
                    const rv = data[i];
                    const gv = data[i + 1];
                    const bv = data[i + 2];
                    const lv = 0.299 * rv + 0.587 * gv + 0.114 * bv;
                    r[Math.round(rv * scaleBin)]++;
                    g[Math.round(gv * scaleBin)]++;
                    b[Math.round(bv * scaleBin)]++;
                    luma[Math.round(lv * scaleBin)]++;
                }
                const normalize = (arr) => {
                    let max = 0;
                    for (let i = 0; i < arr.length; i++) if (arr[i] > max) max = arr[i];
                    if (max <= 0) return Array(bins).fill(0);
                    return Array.from(arr, (v) => Math.round((v / max) * 100));
                };
                resolve({ luma: normalize(luma), r: normalize(r), g: normalize(g), b: normalize(b) });
            } catch {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

export default function OpticalHistogram({ histogram, exposure, src }) {
    const [fallbackHist, setFallbackHist] = useState(null);
    const [showRgb, setShowRgb] = useState(true);

    const hasServerHistogram = Boolean(histogram?.luma?.length >= 16);

    useEffect(() => {
        if (hasServerHistogram || !src) {
            setFallbackHist(null);
            return;
        }
        let cancelled = false;
        const timer = setTimeout(() => {
            sampleImageHistogram(src).then((sampled) => {
                if (!cancelled && sampled) setFallbackHist(sampled);
            });
        }, 120);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [hasServerHistogram, src]);

    const activeHist = hasServerHistogram ? histogram : fallbackHist;
    const width = 240;
    const height = 56;

    const paths = useMemo(() => {
        if (!activeHist) return null;
        return {
            lumaFill: buildAreaPath(activeHist.luma, width, height),
            lumaLine: buildLinePath(activeHist.luma, width, height),
            rLine: activeHist.r ? buildLinePath(activeHist.r, width, height) : '',
            gLine: activeHist.g ? buildLinePath(activeHist.g, width, height) : '',
            bLine: activeHist.b ? buildLinePath(activeHist.b, width, height) : '',
        };
    }, [activeHist]);

    const shadowClip = typeof exposure?.near_black === 'number' ? Math.round(exposure.near_black * 100) : null;
    const highlightClip = typeof exposure?.near_white === 'number' ? Math.round(exposure.near_white * 100) : null;
    const shadowWarn = shadowClip != null && shadowClip >= 12;
    const highlightWarn = highlightClip != null && highlightClip >= 12;
    const meanLuma = typeof exposure?.mean_luma === 'number' ? Math.round(exposure.mean_luma) : null;

    return (
        <section className="panel-section">
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <span className="panel-label">光学直方图</span>
                    {meanLuma != null && (
                        <span className="font-mono text-[10px] tabular-nums text-app-text-tertiary">
                            EV {meanLuma}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
                    {shadowClip != null && (
                        <span
                            className={shadowWarn ? 'text-warning' : 'text-app-text-tertiary'}
                            title={`暗部接近纯黑占比 ${shadowClip}%`}
                        >
                            S {shadowClip}%
                        </span>
                    )}
                    {highlightClip != null && (
                        <span
                            className={highlightWarn ? 'text-danger' : 'text-app-text-tertiary'}
                            title={`高光接近纯白占比 ${highlightClip}%`}
                        >
                            H {highlightClip}%
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={() => setShowRgb((v) => !v)}
                        className="rounded-[3px] border border-app-border px-1 py-[1px] text-[9px] text-app-text-tertiary transition-colors hover:border-app-border-strong hover:text-app-text"
                        title="切换 RGB / 亮度通道"
                    >
                        {showRgb ? 'RGB' : 'LUMA'}
                    </button>
                </div>
            </div>

            <div className="relative mt-2 h-[60px] w-full overflow-hidden rounded-[4px] border border-app-border bg-input text-app-text">
                {paths ? (
                    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-full w-full">
                        {/* Subtle tonal zone guide lines */}
                        <line x1={width * 0.25} y1="0" x2={width * 0.25} y2={height} stroke="currentColor" strokeOpacity="0.07" strokeWidth="1" />
                        <line x1={width * 0.5} y1="0" x2={width * 0.5} y2={height} stroke="currentColor" strokeOpacity="0.11" strokeWidth="1" />
                        <line x1={width * 0.75} y1="0" x2={width * 0.75} y2={height} stroke="currentColor" strokeOpacity="0.07" strokeWidth="1" />

                        <path d={paths.lumaFill} fill="currentColor" fillOpacity="0.14" />
                        {showRgb && paths.rLine && (
                            <path d={paths.rLine} fill="none" stroke="rgba(209, 92, 92, 0.62)" strokeWidth="1" />
                        )}
                        {showRgb && paths.gLine && (
                            <path d={paths.gLine} fill="none" stroke="rgba(64, 158, 112, 0.62)" strokeWidth="1" />
                        )}
                        {showRgb && paths.bLine && (
                            <path d={paths.bLine} fill="none" stroke="rgba(86, 130, 196, 0.62)" strokeWidth="1" />
                        )}
                        <path d={paths.lumaLine} fill="none" stroke="currentColor" strokeOpacity="0.72" strokeWidth="1.15" />
                    </svg>
                ) : (
                    <div className="flex h-full items-center justify-center font-mono text-[10px] text-app-text-tertiary">
                        等待明暗分布采样…
                    </div>
                )}

                {shadowWarn && (
                    <span className="pointer-events-none absolute left-1 top-1 h-1.5 w-1.5 rounded-full bg-warning" title="暗部溢出警示" />
                )}
                {highlightWarn && (
                    <span className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-danger" title="高光溢出警示" />
                )}
            </div>

            {exposure?.status && exposure.status !== 'normal' && (
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-app-text-secondary">
                    <span className={exposure.needs_review ? 'text-warning' : 'text-app-text-secondary'}>
                        {exposure.reason}
                    </span>
                </div>
            )}
        </section>
    );
}
