import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grid, useGridRef } from 'react-window';
import { Crown, LockKeyhole, Flag, ImageOff } from 'lucide-react';

const tones = {
    keep: 'bg-success',
    review: 'bg-warning',
    reject: 'bg-danger',
    failed: 'bg-app-text-tertiary',
};
const labels = { keep: '保留', review: '复核', reject: '淘汰', failed: '失败' };

const Thumbnail = React.memo(function Thumbnail({ item, active, selected, onSelectFile, onSelectStack, suppressClickRef, grid, onOpen }) {
    const [failed, setFailed] = useState(null);
    const { fileName, previewSrc, verdict, rating, stackSize, isBestInGroup, isLocked } = item;
    return (
        <div
            className={`filmstrip-item ${active ? 'filmstrip-item-active' : selected ? 'filmstrip-item-selected' : ''}`}
            style={{ width: '100%' }}
        >
            <button
                type="button"
                aria-current={active ? 'true' : undefined}
                aria-pressed={selected || active}
                tabIndex={active ? 0 : -1}
                onDoubleClick={grid ? () => onOpen(fileName) : undefined}
                title={`${fileName}（Shift 区间多选 · Cmd/Ctrl 跳选 · 按住可拖动胶片带）`}
                aria-label={`${fileName} · ${labels[verdict] ?? '未分析'}${isBestInGroup ? ' · 最佳帧' : ''}${isLocked ? ' · 已锁定' : ''}`}
                className="block h-full w-full overflow-hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
                onClick={(event) => {
                    if (suppressClickRef?.current) {
                        suppressClickRef.current = false;
                        return;
                    }
                    onSelectFile(fileName, event);
                }}
            >
                {previewSrc && failed !== previewSrc ? (
                    <img
                        decoding="async"
                        onError={() => setFailed(previewSrc)}
                        draggable={false}
                        src={previewSrc}
                        alt={fileName}
                        className={grid ? 'h-full w-full select-none object-contain pb-6' : 'h-full w-full select-none object-cover'}
                    />
                ) : (
                    <span className="flex h-full w-full items-center justify-center truncate px-1.5 font-mono text-[10px] text-app-text-tertiary">
                        <ImageOff size={16} />
                    </span>
                )}
                <span className={`absolute inset-x-0 bottom-0 h-[2.5px] ${tones[verdict] ?? tones.failed}`} />
                {selected && !active && (
                    <span className="pointer-events-none absolute inset-0 bg-accent/15" />
                )}
                {grid && (
                    <span className="absolute inset-x-0 bottom-1 flex items-center gap-2 bg-card px-2 text-[11px] leading-5">
                        <span className="min-w-0 flex-1 truncate text-left">{fileName}</span>
                        <span className="shrink-0 text-app-text-secondary">{labels[verdict] ?? '待检'}</span>
                    </span>
                )}
                {item.flagged && <Flag size={16} fill="currentColor" className="absolute left-1/2 top-1 rounded bg-black/80 p-0.5 text-accent" />}
                {rating > 0 && (
                    <span className="absolute top-1 right-1 rounded bg-black/80 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-amber-300">
                        ★{rating}
                    </span>
                )}
                {isBestInGroup && (
                    <Crown
                        className="absolute left-1 top-1 rounded bg-black/75 p-0.5 text-amber-300"
                        size={15}
                    />
                )}
                {isLocked && (
                    <LockKeyhole
                        className="absolute left-6 top-1 rounded bg-black/75 p-0.5 text-white/85"
                        size={13}
                    />
                )}
            </button>
            {stackSize > 1 && (
                <button
                    type="button"
                    className="absolute right-1 bottom-1 rounded border border-white/15 bg-black/80 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-app-text hover:border-accent hover:text-accent"
                    aria-label={`${fileName} 连拍 ×${stackSize}`}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (onSelectStack) onSelectStack(item);
                        else onSelectFile(fileName, event);
                    }}
                >
                    ×{stackSize}
                </button>
            )}
        </div>
    );
});

function FilmCell({ ariaAttributes, columnIndex, rowIndex, style, names, getItem, columns, grid, onOpen, activeIndex, selectedSet, onSelectFile, onSelectStack, suppressClickRef }) {
    const index = rowIndex * columns + columnIndex;
    const name = names[index];
    const item = useMemo(() => name && getItem(name), [name, getItem]);
    if (!item) return null;
    return (
        <div {...ariaAttributes} style={style} className="p-1">
            <Thumbnail
                key={item.key ?? item.fileName}
                item={item}
                active={index === activeIndex}
                grid={grid}
                onOpen={onOpen}
                selected={Boolean(selectedSet?.has(item.fileName))}
                onSelectFile={onSelectFile}
                onSelectStack={onSelectStack}
                suppressClickRef={suppressClickRef}
            />
        </div>
    );
}

function VirtualFilmstrip({
    names, getItem, activeIndex, grid = false, gridColumns, onOpen,
    selectedFiles,
    onSelectFile,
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
    const columns = grid ? Math.max(1, Math.floor((width - 6) / 185)) : names.length;
    const rowHeight = grid ? Math.round(((width - 6) / columns) * 0.68) + 32 : height;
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
            className={`w-full min-w-0 overflow-hidden bg-[#08080A] ${draggingRail ? 'cursor-grabbing' : 'cursor-grab'}`}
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
                cellProps={{ names, getItem, columns, grid, onOpen, activeIndex, selectedSet, onSelectFile, onSelectStack, suppressClickRef }}
                rowCount={Math.ceil(names.length / columns)}
                columnCount={columns}
                columnWidth={grid ? Math.floor((width - 6) / columns) : itemWidth}
                rowHeight={rowHeight}
                overscanCount={grid ? 1 : 4}
                defaultWidth={800}
                defaultHeight={height}
                style={{ width, height: grid ? availableHeight : height, overflowY: grid ? 'auto' : 'hidden', overflowX: grid ? 'hidden' : 'auto' }}
            />
        </div>
    );
}

export default React.memo(VirtualFilmstrip);
