import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronLeft, ChevronRight, Crown, Maximize2, Minimize2, X } from 'lucide-react';

const verdicts = {
    keep: ['保留', 'text-success', 'border-success/50 bg-success/15'],
    reject: ['淘汰', 'text-danger', 'border-danger/50 bg-danger/15'],
    review: ['复核', 'text-warning', 'border-warning/50 bg-warning/15'],
    failed: ['失败', 'text-app-text-tertiary', 'border-app-border bg-card-soft'],
};
const origin = { panX: 0, panY: 0 };
const DEFAULT_ZOOM = 2.8;

function CandidatePicker({ files, current, onSelect }) {
    const index = files.indexOf(current);
    const step = (delta) => {
        const next = index < 0 ? (delta > 0 ? 0 : files.length - 1) : (index + delta + files.length) % files.length;
        onSelect(files[next]);
    };
    return (
        <div className="flex min-w-0 items-center gap-1">
            <button
                type="button"
                className="icon-button h-6 w-6"
                aria-label="上一候选帧"
                disabled={files.length === 1 && index === 0}
                onClick={() => step(-1)}
            >
                <ChevronLeft size={13} />
            </button>
            <select
                aria-label="右侧候选帧"
                className="h-6 min-w-0 max-w-[145px] rounded border border-app-border bg-card-soft px-1.5 font-mono text-[11px] text-app-text outline-none focus:border-accent"
                value={index < 0 ? '' : current}
                onChange={(event) => { onSelect(event.target.value); event.target.blur(); }}
            >
                {index < 0 && <option disabled value="">选择候选帧</option>}
                {files.map((name) => (
                    <option key={name} value={name}>{name}</option>
                ))}
            </select>
            <button
                type="button"
                className="icon-button h-6 w-6"
                aria-label="下一候选帧"
                disabled={files.length === 1 && index === 0}
                onClick={() => step(1)}
            >
                <ChevronRight size={13} />
            </button>
        </div>
    );
}

function PhotoHeader({ active, onActivate, photo, bestFileName, onSetVerdict, shortcutHints, children }) {
    const [label, tone] = verdicts[photo?.verdict] ?? ['未分析', 'text-app-text-tertiary'];
    return (
        <header onPointerDown={onActivate} data-active={active} className="compare-header flex h-[42px] min-w-0 items-center gap-2 border-b border-app-border bg-[#0C0C10] px-2.5">
            {photo && (
                <>
                    {(photo.isBest || bestFileName === photo.fileName) && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                            <Crown size={11} />
                            最佳
                        </span>
                    )}
                    <strong className="min-w-0 flex-1 truncate font-mono text-[11px] font-medium text-app-text" title={photo.fileName}>
                        {photo.fileName}
                    </strong>
                    <span className={`shrink-0 text-[11px] font-semibold ${tone}`} title={photo.reason}>{label}</span>
                    {photo.score != null && (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-app-text-secondary">
                            {Math.round(photo.score)}
                        </span>
                    )}
                    {photo.rating > 0 && (
                        <span className="shrink-0 font-mono text-[11px] text-amber-300">★{photo.rating}</span>
                    )}
                    <div className="flex shrink-0 items-center gap-1">
                        {['keep', 'review', 'reject'].map((value) => {
                            const active = photo.verdict === value;
                            return (
                                <button
                                    type="button"
                                    key={value}
                                    className={`h-6 rounded border px-2 text-[11px] font-medium transition-colors ${
                                        active
                                            ? verdicts[value][2] + ' ' + verdicts[value][1]
                                            : 'border-app-border bg-card-soft text-app-text-secondary hover:border-app-border-strong hover:text-app-text'
                                    }`}
                                    title={`${verdicts[value][0]}（${shortcutHints[value]}）`}
                                    aria-pressed={active}
                                    onClick={() => onSetVerdict(photo.fileName, value)}
                                >
                                    {verdicts[value][0]}
                                </button>
                            );
                        })}
                    </div>
                </>
            )}
            {children}
        </header>
    );
}

export default function CompareView({
    leftPhoto,
    rightPhoto,
    groupInfo,
    onPickLeft,
    onPickRight,
    onSetVerdict,
    onSwap,
    onSelectRightFile,
    onClose,
    suspended,
    shortcutHints = { keep: 'P', reject: 'X', review: 'U' },
}) {
    const [activeSide, setActiveSide] = useState(1);
    const [zoomScale, setZoomScale] = useState(1);
    const [{ panX, panY }, setPan] = useState(origin);
    const drag = useRef(null);
    const syncZoom = zoomScale > 1.01;
    const candidates = groupInfo?.files?.filter((name) => name !== leftPhoto?.fileName) ?? [];
    const paired = Boolean(leftPhoto && rightPhoto && leftPhoto.fileName !== rightPhoto.fileName);

    function toggleZoom() {
        drag.current = null;
        setPan(origin);
        setZoomScale((prev) => (prev > 1.01 ? 1 : DEFAULT_ZOOM));
    }

    useEffect(() => {
        if (suspended) return;
        function handleKey(event) {
            if (
                event.defaultPrevented ||
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.isComposing ||
                event.target?.closest?.('input, textarea, select, [contenteditable="true"]')
            ) return;
            const key = event.key.toLowerCase();
            const verdict = Object.keys(shortcutHints).find(name => shortcutHints[name] === key.toUpperCase());
            if (!verdict && !['z', 'c', 'escape', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (key === 'arrowleft' || key === 'arrowright') setActiveSide(key === 'arrowleft' ? 0 : 1);
            else if (key === 'arrowup' || key === 'arrowdown') {
                if (!candidates.length) return;
                setActiveSide(1);
                const index = candidates.indexOf(rightPhoto.fileName);
                onSelectRightFile(candidates[(index + candidates.length + (key === 'arrowup' ? -1 : 1)) % candidates.length]);
            } else if (!event.repeat) {
                if (verdict) onSetVerdict((activeSide ? rightPhoto : leftPhoto).fileName, verdict);
                else if (key === 'z') toggleZoom();
                else onClose();
            }
        }
        window.addEventListener('keydown', handleKey, true);
        return () => window.removeEventListener('keydown', handleKey, true);
    }, [onClose, suspended, activeSide, rightPhoto, leftPhoto, candidates, shortcutHints, onSelectRightFile, onSetVerdict]);

    function handleWheel(event) {
        const factor = event.deltaY < 0 ? 1.16 : 0.86;
        setZoomScale((prev) => {
            const next = Math.max(1, Math.min(4.5, Number((prev * factor).toFixed(2))));
            if (next <= 1.02) {
                setPan(origin);
                return 1;
            }
            return next;
        });
    }

    function startDrag(event) {
        if (!syncZoom || event.button !== 0 || drag.current) return;
        const node = event.currentTarget;
        node.setPointerCapture(event.pointerId);
        drag.current = {
            id: event.pointerId,
            offsetX: event.clientX - panX,
            offsetY: event.clientY - panY,
            maxX: (node.clientWidth * (zoomScale - 1)) / 2,
            maxY: (node.clientHeight * (zoomScale - 1)) / 2,
        };
    }

    function moveDrag(event) {
        const state = drag.current;
        if (!state || state.id !== event.pointerId) return;
        setPan({
            panX: Math.max(-state.maxX, Math.min(state.maxX, event.clientX - state.offsetX)),
            panY: Math.max(-state.maxY, Math.min(state.maxY, event.clientY - state.offsetY)),
        });
    }

    function endDrag(event) {
        if (drag.current?.id === event.pointerId) drag.current = null;
    }

    const transform = syncZoom ? `translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})` : 'none';
    const headerProps = { bestFileName: groupInfo?.bestFileName, onSetVerdict, shortcutHints };

    return (
        <section aria-label="双图对比" className="flex h-full min-h-0 flex-col bg-black text-xs text-app-text">
            <div className="flex h-[38px] shrink-0 items-center gap-2 border-b border-app-border bg-card px-2.5">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-accent">
                    双图对比
                </span>
                <div className="h-3.5 w-px bg-app-border" />
                <button
                    type="button"
                    className={`toolbar-chip ${syncZoom ? 'toolbar-chip-active' : ''}`}
                    aria-pressed={syncZoom}
                    onClick={toggleZoom}
                >
                    {syncZoom ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                    {syncZoom ? `同步 ${zoomScale.toFixed(1)}×` : '同步放大'}
                    <kbd className="kbd-cap ml-0.5">Z</kbd>
                </button>
                <button type="button" className="toolbar-chip" disabled={!paired} onClick={onSwap}>
                    <ArrowLeftRight size={12} />
                    互换
                </button>
                <button
                    type="button"
                    className="toolbar-chip border-success/40 text-success hover:bg-success/15"
                    disabled={!paired}
                    onClick={onPickLeft}
                >
                    选左汰右
                </button>
                <button
                    type="button"
                    className="toolbar-chip border-success/40 text-success hover:bg-success/15"
                    disabled={!paired}
                    onClick={onPickRight}
                >
                    选右汰左
                </button>
                <span className="hidden font-mono text-[10px] text-app-text-tertiary md:inline">
                    ← → 选侧 · ↑ ↓ 换候选 · {Object.values(shortcutHints).join('/')} 判片 · 拖动同步平移
                </span>
                <button type="button" className="toolbar-chip ml-auto" onClick={onClose}>
                    <X size={12} />
                    退出
                    <kbd className="kbd-cap ml-0.5">C</kbd>
                </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[auto_minmax(0,1fr)] gap-px bg-app-border">
                <PhotoHeader active={!activeSide} onActivate={() => setActiveSide(0)} photo={leftPhoto} {...headerProps} />
                <PhotoHeader active={Boolean(activeSide)} onActivate={() => setActiveSide(1)} photo={rightPhoto} {...headerProps}>
                    {candidates.length > 0 && onSelectRightFile && (
                        <CandidatePicker files={candidates} current={rightPhoto?.fileName} onSelect={onSelectRightFile} />
                    )}
                </PhotoHeader>
                {[leftPhoto, rightPhoto].map((photo, side) => (
                    <div
                        key={side}
                        onPointerDown={() => setActiveSide(side)}
                        onWheel={handleWheel}
                        onDoubleClick={toggleZoom}
                        className="relative grid min-h-0 min-w-0 place-items-center overflow-hidden bg-black text-app-text-tertiary"
                    >
                        {syncZoom && (
                            <>
                                <span className="pointer-events-none absolute left-2.5 top-2.5 z-10 h-3 w-3 border-l border-t border-accent/65" />
                                <span className="pointer-events-none absolute right-2.5 top-2.5 z-10 h-3 w-3 border-r border-t border-accent/65" />
                                <span className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 h-3 w-3 border-b border-l border-accent/65" />
                                <span className="pointer-events-none absolute bottom-2.5 right-2.5 z-10 h-3 w-3 border-b border-r border-accent/65" />
                            </>
                        )}
                        {photo?.src ? (
                            <img
                                src={photo.src}
                                alt={photo.fileName}
                                draggable={false}
                                className={`h-full min-h-0 w-full min-w-0 select-none object-contain ${
                                    syncZoom ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                                }`}
                                style={{ transform, WebkitUserSelect: 'none' }}
                                onPointerDown={startDrag}
                                onPointerMove={moveDrag}
                                onPointerUp={endDrag}
                                onPointerCancel={endDrag}
                                onLostPointerCapture={endDrag}
                            />
                        ) : (
                            <span className="font-mono text-xs">{photo ? '等待预览...' : '暂无对比照片'}</span>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}
