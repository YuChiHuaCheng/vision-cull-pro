import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const verdicts = {
    keep: ['保留', 'text-success'],
    reject: ['淘汰', 'text-danger'],
    review: ['复核', 'text-warning'],
    failed: ['失败', 'text-app-text-secondary'],
};
const control = 'rounded-md border border-app-border bg-card px-2 py-1 hover:bg-card-soft disabled:opacity-40 disabled:cursor-not-allowed';
const origin = { panX: 0, panY: 0 };
const zoomFactor = 2.8;

function CandidatePicker({ files, current, onSelect }) {
    const index = files.indexOf(current);
    const step = delta => {
        const next = index < 0 ? (delta > 0 ? 0 : files.length - 1) : (index + delta + files.length) % files.length;
        onSelect(files[next]);
    };
    return (
        <div className="flex min-w-0 items-center gap-1">
            <button type="button" className={control} aria-label="上一候选帧" disabled={files.length === 1 && index === 0}
                onClick={() => step(-1)}><ChevronLeft size={16} /></button>
            <select aria-label="右侧候选帧" className="min-w-0 max-w-48 rounded bg-card-soft p-1"
                value={index < 0 ? '' : current} onChange={event => onSelect(event.target.value)}>
                {index < 0 && <option disabled value="">选择候选帧</option>}
                {files.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
            <button type="button" className={control} aria-label="下一候选帧" disabled={files.length === 1 && index === 0}
                onClick={() => step(1)}><ChevronRight size={16} /></button>
        </div>
    );
}

function PhotoHeader({ photo, bestFileName, onSetVerdict, shortcutHints, children }) {
    const [label, tone] = verdicts[photo?.verdict] ?? ['未分析', 'text-app-text-secondary'];
    return (
        <header className="flex min-w-0 flex-wrap items-center gap-2 bg-card p-2">
            {photo && <>
                <strong className="min-w-0 flex-1 truncate" title={photo.fileName}>{photo.fileName}</strong>
                {(photo.isBest || bestFileName === photo.fileName) && <span className="rounded bg-accent-soft px-1 text-accent">最佳帧</span>}
                <span className={tone} title={photo.reason}>{label}</span>
                {photo.score != null && <span>{photo.score} 分</span>}
                {photo.rating > 0 && <span className="text-warning">★ {photo.rating}</span>}
                {photo.facesCount != null && <span className="text-app-text-secondary">{photo.facesCount} 人脸</span>}
                {['keep', 'reject', 'review'].map(value => (
                    <button type="button" key={value} className={`${control} ${verdicts[value][1]}`}
                        title={`${verdicts[value][0]}（${shortcutHints[value]}）`}
                        aria-pressed={photo.verdict === value}
                        onClick={() => onSetVerdict(photo.fileName, value)}>{verdicts[value][0]}</button>
                ))}
            </>}
            {children}
        </header>
    );
}

export default function CompareView({
    leftPhoto, rightPhoto, groupInfo, onPickLeft, onPickRight, onSetVerdict,
    onSwap, onSelectRightFile, onClose, shortcutHints = { keep: 'P', reject: 'X', review: 'U' },
}) {
    const [syncZoom, setSyncZoom] = useState(false);
    const [{ panX, panY }, setPan] = useState(origin);
    const drag = useRef(null);
    const candidates = groupInfo?.files?.filter(name => name !== leftPhoto?.fileName) ?? [];
    const paired = Boolean(leftPhoto && rightPhoto && leftPhoto.fileName !== rightPhoto.fileName);

    function toggleZoom() {
        drag.current = null;
        setPan(origin);
        setSyncZoom(value => !value);
    }

    useEffect(() => {
        function handleKey(event) {
            if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing
                || event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
            const key = event.key.toLowerCase();
            if (!['z', 'c', 'escape'].includes(key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.repeat) return;
            if (key === 'z') toggleZoom();
            else onClose();
        }
        window.addEventListener('keydown', handleKey, true);
        return () => window.removeEventListener('keydown', handleKey, true);
    }, [onClose]);

    function startDrag(event) {
        if (!syncZoom || event.button !== 0 || drag.current) return;
        const node = event.currentTarget;
        node.setPointerCapture(event.pointerId);
        drag.current = {
            id: event.pointerId,
            offsetX: event.clientX - panX,
            offsetY: event.clientY - panY,
            maxX: node.clientWidth * (zoomFactor - 1) / 2,
            maxY: node.clientHeight * (zoomFactor - 1) / 2,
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

    // 两边共用网格行高，避免候选选择器换行时两幅图的中心错位。
    const transform = syncZoom ? `translate3d(${panX}px, ${panY}px, 0) scale(${zoomFactor})` : 'none';
    const headerProps = { bestFileName: groupInfo?.bestFileName, onSetVerdict, shortcutHints };
    return (
        <section aria-label="双图对比" className="flex h-full min-h-0 flex-col bg-page text-xs text-app-text">
            <div className="flex flex-wrap items-center gap-2 border-b border-app-border p-2">
                <button type="button" className={control} aria-pressed={syncZoom} onClick={toggleZoom}>
                    {syncZoom ? '适应窗口（Z）' : '同步 1:1 缩放（Z）'}
                </button>
                <button type="button" className={control} disabled={!paired} onClick={onSwap}>互换左右</button>
                <button type="button" className={control} disabled={!paired} onClick={onPickLeft}>选左汰右</button>
                <button type="button" className={control} disabled={!paired} onClick={onPickRight}>选右汰左</button>
                <button type="button" className={`${control} ml-auto`} onClick={onClose}>退出对比（C / Esc）</button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[auto_minmax(0,1fr)] gap-px bg-app-border">
                <PhotoHeader photo={leftPhoto} {...headerProps} />
                <PhotoHeader photo={rightPhoto} {...headerProps}>
                    {candidates.length > 0 && onSelectRightFile && (
                        <CandidatePicker files={candidates} current={rightPhoto?.fileName} onSelect={onSelectRightFile} />
                    )}
                </PhotoHeader>
                {[leftPhoto, rightPhoto].map((photo, side) => (
                    <div key={side} className="grid min-h-0 min-w-0 place-items-center overflow-hidden bg-black text-gray-300">
                        {photo?.src ? (
                            <img src={photo.src} alt={photo.fileName} draggable={false}
                                className={`h-full min-h-0 w-full min-w-0 select-none object-contain ${syncZoom ? 'touch-none cursor-grab active:cursor-grabbing' : ''}`}
                                style={{ transform, WebkitUserSelect: 'none' }}
                                onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag}
                                onPointerCancel={endDrag} onLostPointerCapture={endDrag} />
                        ) : photo ? '等待预览' : '暂无对比照片'}
                    </div>
                ))}
            </div>
        </section>
    );
}
