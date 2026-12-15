import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grid, useGridRef } from 'react-window';
import { Crown, LockKeyhole } from 'lucide-react';

const tones = { keep: 'bg-success', review: 'bg-warning', reject: 'bg-danger', failed: 'bg-gray-400' };
const labels = { keep: '保留', review: '复核', reject: '淘汰', failed: '失败' };

const Thumbnail = React.memo(function Thumbnail({ item, active, onSelectFile, onSelectStack }) {
    const { fileName, previewSrc, verdict, rating, stackSize, isBestInGroup, isLocked } = item;
    return (
        <div className={`filmstrip-item ${active ? 'filmstrip-item-active' : ''}`} style={{ width: '100%' }}>
            <button type="button" aria-pressed={active} title={fileName}
                aria-label={`${fileName} · ${labels[verdict] ?? '未分析'}${isBestInGroup ? ' · 最佳帧' : ''}${isLocked ? ' · 已锁定' : ''}`}
                className="block h-full w-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                onClick={() => onSelectFile(fileName)}>
                {previewSrc ? <img loading="lazy" src={previewSrc} alt={fileName} className="h-full w-full object-cover" />
                    : <span className="block truncate px-1 text-xs text-app-text-secondary">{fileName}</span>}
                <span className={`absolute inset-x-0 bottom-0 h-1 ${tones[verdict] ?? tones.failed}`} />
                {rating > 0 && <span className="absolute bottom-1.5 right-1 rounded bg-black/75 px-1 text-xs text-amber-300">★ {rating}</span>}
                {isBestInGroup && <Crown className="absolute left-1 top-1 rounded bg-black/70 p-0.5 text-amber-300" size={18} />}
                {isLocked && <LockKeyhole className="absolute bottom-1.5 left-1 rounded bg-black/70 p-0.5 text-white" size={16} />}
            </button>
            {stackSize > 1 && (
                <button type="button" className="absolute right-1 top-1 rounded bg-black/75 px-1.5 text-xs leading-5 text-white"
                    aria-label={`${fileName} 连拍 ×${stackSize}`}
                    onClick={() => onSelectStack ? onSelectStack(item) : onSelectFile(fileName)}>
                    ×{stackSize}
                </button>
            )}
        </div>
    );
});

function FilmCell({ ariaAttributes, columnIndex, style, items, activeIndex, onSelectFile, onSelectStack }) {
    const item = items[columnIndex];
    return (
        <div {...ariaAttributes} style={style} className="p-1">
            <Thumbnail key={item.key ?? item.fileName} item={item} active={columnIndex === activeIndex}
                onSelectFile={onSelectFile} onSelectStack={onSelectStack} />
        </div>
    );
}

function VirtualFilmstrip({ items, activeFileName, onSelectFile, onSelectStack, itemWidth = 96, height = 88 }) {
    const container = useRef(null);
    const gridRef = useGridRef(null);
    const [width, setWidth] = useState(800);
    const activeIndex = useMemo(() => items.findIndex(item => item.fileName === activeFileName), [items, activeFileName]);

    useEffect(() => {
        const node = container.current;
        setWidth(node.clientWidth || 800);
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width || 800));
        observer.observe(node);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (activeIndex >= 0) gridRef.current?.scrollToColumn?.({ index: activeIndex, align: 'smart' });
    }, [activeFileName, activeIndex, width, itemWidth, gridRef]);

    return (
        <div ref={container} className="w-full min-w-0 overflow-hidden bg-card" style={{ height }}>
            <Grid gridRef={gridRef} aria-label="照片胶片带" cellComponent={FilmCell}
                cellProps={{ items, activeIndex, onSelectFile, onSelectStack }}
                rowCount={1} columnCount={items.length} columnWidth={itemWidth} rowHeight={height}
                overscanCount={6} defaultWidth={800} defaultHeight={height}
                style={{ width, height, overflowY: 'hidden' }} />
        </div>
    );
}

export default React.memo(VirtualFilmstrip);
