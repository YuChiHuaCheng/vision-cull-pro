import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Grid, useGridRef } from 'react-window';
import { Check, Crown, LockKeyhole, Flag, ImageOff } from 'lucide-react';
import { DUR_MICRO, EASE_ENTER, runInterruptibleAnimation } from '../../shared/motion/motion';

const tones = {
    keep: 'bg-success',
    review: 'bg-warning',
    reject: 'bg-danger',
    failed: 'bg-app-text-tertiary',
};
const labels = { keep: '保留', review: '待定', reject: '淘汰', failed: '失败' };
const textTones = {
    keep: 'text-success',
    review: 'text-warning',
    reject: 'text-danger',
    failed: 'text-app-text-tertiary',
};

const DENSITY_WIDTH = {
    compact: 158,
    standard: 204,
    large: 268,
};

const Thumbnail = React.memo(function Thumbnail({ item, active, selected, onSelectFile, onToggleSelect, onSelectStack, suppressClickRef, grid, onOpen }) {
    const [failed, setFailed] = useState(null);
    const dotRef = useRef(null);
    const dotAnimRef = useRef(null);
    const {
        fileName,
        previewSrc,
        verdict,
        rating,
        score,
        stackSize,
        isBestInGroup,
        isLocked,
        isReviewGroup,
        reviewGroupSize,
        reviewReason,
        inExpandedGroup,
    } = item;
    const prevVerdictRef = useRef({ fileName, verdict });

    useLayoutEffect(() => {
        const prev = prevVerdictRef.current;
        prevVerdictRef.current = { fileName, verdict };
        if (prev.fileName === fileName && prev.verdict !== verdict && dotRef.current) {
            runInterruptibleAnimation(
                dotRef.current,
                [
                    { transform: 'scale(0)', opacity: 0.4 },
                    { transform: 'scale(1)', opacity: 1 },
                ],
                { duration: DUR_MICRO, easing: EASE_ENTER, willChange: 'transform, opacity' },
                dotAnimRef
            );
        }
    }, [fileName, verdict]);

    const showReviewBadge = Boolean(isReviewGroup && (reviewGroupSize || stackSize) > 1);
    const reviewCount = reviewGroupSize || stackSize;

    return (
        <div
            className={`group/thumb filmstrip-item ${active ? 'filmstrip-item-active' : selected ? 'filmstrip-item-selected' : ''} ${
                grid ? 'flex flex-col bg-card' : ''
            }`}
            style={{ width: '100%' }}
        >
            <button
                type="button"
                data-photo-file={fileName}
                aria-current={active ? 'true' : undefined}
                aria-pressed={selected || active}
                tabIndex={active ? 0 : -1}
                onDoubleClick={grid ? () => onOpen(fileName) : undefined}
                title={`${fileName}${score != null ? ` · 评分 ${Math.round(score)}` : ''}${showReviewBadge ? ` · 待看连拍 ×${reviewCount}${reviewReason ? `（${reviewReason}）` : ''}` : ''}（Shift 区间多选 · Cmd/Ctrl 跳选 · 双击看大图）`}
                aria-label={`${fileName} · ${labels[verdict] ?? '未分析'}${showReviewBadge ? ` · 待看连拍 ×${reviewCount}` : isBestInGroup ? ' · 推荐帧' : ''}${isLocked ? ' · 已锁定' : ''}`}
                className={`relative h-full w-full overflow-hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${
                    grid ? 'flex min-w-0 flex-col' : 'block'
                }`}
                onClick={(event) => {
                    if (suppressClickRef?.current) {
                        suppressClickRef.current = false;
                        return;
                    }
                    onSelectFile(fileName, event);
                }}
            >
                {grid ? (
                    <>
                        {/* Contact Sheet matte well */}
                        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-stage p-2">
                            {previewSrc && failed !== previewSrc ? (
                                <img
                                    decoding="async"
                                    onError={() => setFailed(previewSrc)}
                                    draggable={false}
                                    src={previewSrc}
                                    alt={fileName}
                                    className="max-h-full max-w-full select-none object-contain shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
                                />
                            ) : (
                                <span className="flex h-full w-full items-center justify-center font-mono text-[10px] text-app-text-tertiary">
                                    <ImageOff size={16} />
                                </span>
                            )}
                            {selected && !active && (
                                <span className="pointer-events-none absolute inset-0 bg-accent/14" />
                            )}
                            {/* Top-left subtle optical marks */}
                            <div className="absolute left-1.5 top-1.5 flex items-center gap-1">
                                {showReviewBadge ? (
                                    <span
                                        className="inline-flex h-[18px] items-center rounded-[3px] border border-warning/60 bg-[#1B150B]/92 px-1.5 font-mono text-[9.5px] font-semibold leading-none text-warning"
                                        title={reviewReason || '该连拍组需要人工确认'}
                                    >
                                        待看 ×{reviewCount}
                                    </span>
                                ) : isBestInGroup ? (
                                    <span className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] bg-black/75 text-accent">
                                        <Crown size={11} />
                                    </span>
                                ) : null}
                                {item.pairBadge && (
                                    <span
                                        className={`inline-flex h-[18px] items-center rounded-[3px] border px-1 font-mono text-[8.5px] font-semibold leading-none ${
                                            item.pairConflict
                                                ? 'border-warning/70 bg-[#1B150B]/92 text-warning'
                                                : 'border-white/20 bg-black/75 text-white/85'
                                        }`}
                                        title={item.pairConflict ? `RAW+JPG 判定冲突：${item.pairConflict}` : '同目录 RAW+JPG 已合并单卡'}
                                    >
                                        {item.pairConflict ? '冲突' : item.pairBadge}
                                    </span>
                                )}
                                {isLocked && (
                                    <span className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] bg-black/75 text-app-text-secondary">
                                        <LockKeyhole size={10} />
                                    </span>
                                )}
                            </div>
                            {/* Top-right pick role, flag & rating */}
                            <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
                                {item.pickRole === 'primary' && (
                                    <span className="rounded-[3px] bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none text-[#111113] shadow-sm">
                                        主选
                                    </span>
                                )}
                                {item.pickRole === 'backup' && (
                                    <span className="rounded-[3px] border border-white/35 bg-black/80 px-1.5 py-0.5 font-mono text-[9px] font-medium leading-none text-[#EFECE6]">
                                        备选
                                    </span>
                                )}
                                {item.flagged && (
                                    <span className="flex h-[18px] w-[18px] items-center justify-center rounded-[3px] bg-black/75 text-accent">
                                        <Flag size={10} fill="currentColor" />
                                    </span>
                                )}
                                {rating > 0 && (
                                    <span className="rounded-[3px] bg-black/75 px-1.5 py-0.5 font-mono text-[9px] font-medium leading-none text-accent">
                                        ★{rating}
                                    </span>
                                )}
                            </div>
                        </div>

                        {/* Clean contact sheet caption strip: filename + verdict only (score in hover tooltip) */}
                        <div className="relative flex h-[28px] w-full min-w-0 shrink-0 items-center gap-1.5 border-t border-app-border bg-card px-2 text-[11px]">
                            <span ref={dotRef} className={`h-1.5 w-1.5 shrink-0 rounded-full ${tones[verdict] ?? tones.failed}`} />
                            <span className="min-w-0 flex-1 truncate text-left font-mono text-[10.5px] text-app-text">
                                {fileName}
                            </span>
                            <span className={`shrink-0 text-[10px] font-medium ${textTones[verdict] ?? 'text-app-text-tertiary'}`}>
                                {labels[verdict] ?? '待检'}
                            </span>
                        </div>
                        <span className={`absolute inset-x-0 bottom-0 h-[2px] ${tones[verdict] ?? tones.failed}`} />
                    </>
                ) : (
                    <>
                        {inExpandedGroup && (
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] bg-app-text/45"
                            />
                        )}
                        {previewSrc && failed !== previewSrc ? (
                            <img
                                decoding="async"
                                onError={() => setFailed(previewSrc)}
                                draggable={false}
                                src={previewSrc}
                                alt={fileName}
                                className="h-full w-full select-none object-cover"
                            />
                        ) : (
                            <span className="flex h-full w-full items-center justify-center truncate px-1.5 font-mono text-[10px] text-app-text-tertiary">
                                <ImageOff size={15} />
                            </span>
                        )}
                        <span className={`absolute inset-x-0 bottom-0 h-[2px] ${tones[verdict] ?? tones.failed}`} />
                        <span
                            ref={dotRef}
                            aria-hidden="true"
                            className={`pointer-events-none absolute right-1.5 z-10 h-2 w-2 rounded-full ring-1 ring-black/80 ${
                                stackSize > 1 && !showReviewBadge ? 'bottom-5' : 'bottom-1.5'
                            } ${tones[verdict] ?? tones.failed}`}
                        />
                        {selected && !active && (
                            <span className="pointer-events-none absolute inset-0 bg-accent/18" />
                        )}
                        {item.pickRole === 'primary' && (
                            <span className="absolute bottom-1.5 left-1/2 z-10 -translate-x-1/2 rounded-[3px] bg-[#EFECE6] px-1 py-0.5 font-mono text-[8.5px] font-semibold leading-none text-[#111113]">
                                主选
                            </span>
                        )}
                        {item.pickRole === 'backup' && (
                            <span className="absolute bottom-1.5 left-1/2 z-10 -translate-x-1/2 rounded-[3px] border border-white/35 bg-black/80 px-1 py-0.5 font-mono text-[8.5px] font-medium leading-none text-[#EFECE6]">
                                备选
                            </span>
                        )}
                        {item.pairBadge && !showReviewBadge && (
                            <span
                                className={`absolute bottom-1.5 right-4 z-10 rounded-[2px] px-1 py-[1px] font-mono text-[8px] font-semibold leading-none ${
                                    item.pairConflict
                                        ? 'bg-warning/90 text-[#0F0F11]'
                                        : 'bg-black/75 text-white/85'
                                }`}
                                title={item.pairConflict ? `RAW+JPG 判定冲突：${item.pairConflict}` : 'RAW+JPG 合卡'}
                            >
                                {item.pairConflict ? '冲突' : 'R+J'}
                            </span>
                        )}
                        {item.flagged && (
                            <Flag size={14} fill="currentColor" className="absolute left-1/2 top-1 -translate-x-1/2 rounded-[3px] bg-black/75 p-0.5 text-accent" />
                        )}
                        {rating > 0 && (
                            <span className="absolute right-1 top-1 rounded-[3px] bg-black/75 px-1 py-0.5 font-mono text-[9px] font-medium leading-none text-accent">
                                ★{rating}
                            </span>
                        )}
                        {showReviewBadge ? (
                            <span
                                className="absolute left-1 top-1 rounded-[3px] border border-warning/60 bg-[#1B150B]/92 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-warning"
                                title={reviewReason || '该连拍组需要人工确认'}
                            >
                                待看 ×{reviewCount}
                            </span>
                        ) : isBestInGroup ? (
                            <Crown
                                className="absolute left-1 top-1 rounded-[3px] bg-black/75 p-0.5 text-accent"
                                size={14}
                            />
                        ) : null}
                        {isLocked && !showReviewBadge && (
                            <LockKeyhole
                                className="absolute left-5 top-1 rounded-[3px] bg-black/75 p-0.5 text-app-text-secondary"
                                size={12}
                            />
                        )}
                    </>
                )}
            </button>

            {/* Corner selection checkbox for single/multi batch export */}
            {onToggleSelect && (
                <button
                    type="button"
                    aria-label={selected ? `取消勾选 ${fileName}` : `勾选 ${fileName}`}
                    aria-pressed={selected}
                    title={stackSize > 1 ? '勾选此帧（仅此帧，展开可多选）' : '勾选加入导出或批量操作'}
                    onClick={(event) => {
                        event.stopPropagation();
                        onToggleSelect(fileName, { isStackCover: stackSize > 1 });
                    }}
                    className={`absolute ${grid ? 'bottom-[34px] left-1.5' : 'bottom-1.5 left-1'} z-10 flex h-4 w-4 items-center justify-center rounded-[3px] border transition-opacity ${
                        selected
                            ? 'border-accent bg-accent text-[#111113] opacity-100'
                            : 'border-white/35 bg-black/70 text-transparent opacity-0 hover:border-accent group-hover/thumb:opacity-100 group-focus-within/thumb:opacity-100 focus-visible:opacity-100'
                    }`}
                >
                    <Check size={11} strokeWidth={2.5} />
                </button>
            )}

            {stackSize > 1 && !showReviewBadge && (
                <button
                    type="button"
                    className={`absolute ${grid ? 'bottom-[34px]' : 'bottom-1'} right-1 rounded-[3px] border border-white/15 bg-black/80 px-1 py-0.5 font-mono text-[9px] font-medium leading-none text-app-text transition-colors hover:border-app-text hover:text-white`}
                    aria-label={`${fileName} 连拍 ×${stackSize}`}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (onSelectStack) onSelectStack(item);
                        else if (grid && onOpen) onOpen(fileName);
                        else onSelectFile(fileName, event);
                    }}
                >
                    ×{stackSize}
                </button>
            )}
        </div>
    );
});

function FilmCell({ ariaAttributes, columnIndex, rowIndex, style, names, getItem, columns, grid, onOpen, activeIndex, selectedSet, onSelectFile, onToggleSelect, onSelectStack, suppressClickRef }) {
    const index = rowIndex * columns + columnIndex;
    const name = names[index];
    const item = useMemo(() => name && getItem(name), [name, getItem]);
    if (!item) return null;
    return (
        <div {...ariaAttributes} style={style} className={grid ? 'p-1.5' : 'p-1'}>
            <Thumbnail
                key={item.key ?? item.fileName}
                item={item}
                active={index === activeIndex}
                grid={grid}
                onOpen={onOpen}
                selected={Boolean(selectedSet?.has(item.fileName))}
                onSelectFile={onSelectFile}
                onToggleSelect={onToggleSelect}
                onSelectStack={onSelectStack}
                suppressClickRef={suppressClickRef}
            />
        </div>
    );
}

function VirtualFilmstrip({
    names, getItem, activeIndex, grid = false, gridDensity = 'standard', gridColumns, onOpen,
    selectedFiles,
    onSelectFile,
    onToggleSelect,
    onSelectStack,
    itemWidth = 98,
    height = 88,
}) {
    const container = useRef(null);
    const gridRef = useGridRef(null);
    const [width, setWidth] = useState(800);
    const [draggingRail, setDraggingRail] = useState(false);
    const dragState = useRef(null);
    const suppressClickRef = useRef(false);

    const [availableHeight, setAvailableHeight] = useState(400);
    const targetTileWidth = DENSITY_WIDTH[gridDensity] || DENSITY_WIDTH.standard;
    const columns = grid ? Math.max(1, Math.floor((width - 12) / targetTileWidth)) : names.length;
    const rowHeight = grid ? Math.round(((width - 12) / columns) * 0.72) + 34 : height;
    useEffect(() => {
        if (grid) gridColumns.current = columns;
    }, [grid, gridColumns, columns]);
    const selectedSet = useMemo(
        () => (selectedFiles instanceof Set ? selectedFiles : new Set(selectedFiles || [])),
        [selectedFiles]
    );

    useEffect(() => {
        const node = container.current;
        if (!node) return;
        setWidth(node.clientWidth || 800);
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(([entry]) => {
            setWidth(entry.contentRect.width || 800);
            setAvailableHeight(entry.contentRect.height);
        });
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (activeIndex >= 0) {
            if (grid) gridRef.current?.scrollToRow({ index: Math.floor(activeIndex / columns), align: 'auto' });
            else gridRef.current?.scrollToColumn({ index: activeIndex, align: 'auto' });
        }
    }, [activeIndex, width, itemWidth, gridRef, grid, columns, availableHeight]);

    const handleWheel = (event) => {
        const el = gridRef.current?.element;
        if (!el) return;
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            el.scrollLeft += event.deltaY;
        }
    };

    const handlePointerDown = (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const el = gridRef.current?.element;
        if (!el) return;
        suppressClickRef.current = false;
        dragState.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startScrollLeft: el.scrollLeft,
            moved: false,
        };
    };

    const handlePointerMove = (event) => {
        const state = dragState.current;
        const el = gridRef.current?.element;
        if (!state || !el || state.pointerId !== event.pointerId) return;
        const dx = event.clientX - state.startX;
        if (!state.moved && Math.abs(dx) >= 6) {
            state.moved = true;
            suppressClickRef.current = true;
            setDraggingRail(true);
            try {
                event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
                // Ignore synthetic events in tests.
            }
        }
        if (state.moved) {
            el.scrollLeft = state.startScrollLeft - dx;
        }
    };

    const handlePointerEnd = () => {
        if (dragState.current?.moved) {
            setTimeout(() => {
                suppressClickRef.current = false;
            }, 0);
        }
        dragState.current = null;
        setDraggingRail(false);
    };

    return (
        <div
            ref={container}
            className={`w-full min-w-0 overflow-hidden ${grid ? 'bg-stage px-1.5 py-1' : 'bg-sidebar'} ${draggingRail ? 'cursor-grabbing' : 'cursor-grab'}`}
            style={{ height: grid ? '100%' : height, cursor: grid ? 'default' : undefined }}
            onWheel={grid ? undefined : handleWheel}
            onPointerDown={grid ? undefined : handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onLostPointerCapture={handlePointerEnd}
        >
            <Grid
                gridRef={gridRef}
                aria-label={grid ? '照片网格' : '照片胶片带'}
                cellComponent={FilmCell}
                cellProps={{ names, getItem, columns, grid, onOpen, activeIndex, selectedSet, onSelectFile, onToggleSelect, onSelectStack, suppressClickRef }}
                rowCount={Math.ceil(names.length / columns)}
                columnCount={columns}
                columnWidth={grid ? Math.floor((width - 12) / columns) : itemWidth}
                rowHeight={rowHeight}
                overscanCount={grid ? 1 : 4}
                defaultWidth={800}
                defaultHeight={height}
                style={{ width: grid ? Math.max(0, width - 12) : width, height: grid ? availableHeight : height, overflowY: grid ? 'auto' : 'hidden', overflowX: grid ? 'hidden' : 'auto' }}
            />
        </div>
    );
}

export default React.memo(VirtualFilmstrip);
