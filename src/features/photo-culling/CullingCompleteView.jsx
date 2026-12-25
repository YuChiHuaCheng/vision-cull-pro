import React, { useLayoutEffect, useRef } from 'react';
import { Check, Download, Eye, RotateCcw } from 'lucide-react';
import RollingCounter from '../../shared/motion/RollingCounter';
import { DUR_VIEW, EASE_ENTER, prefersReducedMotion, runInterruptibleAnimation } from '../../shared/motion/motion';

/**
 * Restrained darkroom completion state (motion-spec-v1 section 5):
 * - Top progress bar scales X 0 -> 1 over 200ms EASE_ENTER (transform-only, origin-left).
 * - Summary counts roll into place via RollingCounter.
 * - Zero confetti, zero bounce, zero emoji.
 * - Direct actions: verify & export, review queue, back to first frame.
 */
export default function CullingCompleteView({
    totalCount,
    keepCount,
    reviewCount,
    rejectCount,
    deepMatte = false,
    onExport,
    onViewReview,
    onBackToFirst,
}) {
    const progressBarRef = useRef(null);
    const barAnimRef = useRef(null);
    const cardRef = useRef(null);
    const cardAnimRef = useRef(null);

    useLayoutEffect(() => {
        if (prefersReducedMotion()) return;
        runInterruptibleAnimation(
            progressBarRef.current,
            [
                { transform: 'scaleX(0)' },
                { transform: 'scaleX(1)' },
            ],
            { duration: DUR_VIEW, easing: EASE_ENTER, fill: 'forwards', willChange: 'transform' },
            barAnimRef
        );
        runInterruptibleAnimation(
            cardRef.current,
            [
                { transform: 'translate3d(0, 6px, 0)', opacity: 0 },
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            ],
            { duration: DUR_VIEW, easing: EASE_ENTER, willChange: 'transform, opacity' },
            cardAnimRef
        );
    }, []);

    return (
        <section
            aria-label="本轮选片完成"
            className={`relative flex h-full w-full flex-col items-center justify-center p-6 ${
                deepMatte ? 'bg-stage-deep' : 'bg-stage'
            }`}
        >
            {/* Top 2px completion progress hairline (transform: scaleX 0 -> 1, 200ms) */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-white/[0.06]">
                <div
                    ref={progressBarRef}
                    className="h-full w-full origin-left bg-success"
                    style={{ transform: 'scaleX(1)' }}
                />
            </div>

            <div
                ref={cardRef}
                className="w-full max-w-[440px] rounded-[6px] border border-app-border-strong bg-card p-6 shadow-app-card"
            >
                <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-success/45 bg-success/12 text-success">
                        <Check className="h-4 w-4" />
                    </span>
                    <div>
                        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-app-text">
                            本轮选片完成
                        </h2>
                        <p className="mt-0.5 font-mono text-[11px] tabular-nums text-app-text-tertiary">
                            当前队列共 {totalCount} 张照片 · 按方向键或点击胶片带可随时继续微调
                        </p>
                    </div>
                </div>

                {/* Summary numbers with RollingCounter */}
                <div className="mt-5 grid grid-cols-3 gap-2">
                    <div className="rounded-[5px] border border-success/30 bg-input px-3 py-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-app-text-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-success" />
                            保留
                        </div>
                        <div className="mt-1.5 font-mono text-[22px] font-semibold leading-none text-success">
                            <RollingCounter value={keepCount} animateFrom={0} duration={140} />
                        </div>
                    </div>

                    <div className="rounded-[5px] border border-warning/30 bg-input px-3 py-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-app-text-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                            待定
                        </div>
                        <div className="mt-1.5 font-mono text-[22px] font-semibold leading-none text-warning">
                            <RollingCounter value={reviewCount} animateFrom={0} duration={140} />
                        </div>
                    </div>

                    <div className="rounded-[5px] border border-danger/30 bg-input px-3 py-2.5">
                        <div className="flex items-center gap-1.5 text-[11px] text-app-text-secondary">
                            <span className="h-1.5 w-1.5 rounded-full bg-danger" />
                            淘汰
                        </div>
                        <div className="mt-1.5 font-mono text-[22px] font-semibold leading-none text-danger">
                            <RollingCounter value={rejectCount} animateFrom={0} duration={140} />
                        </div>
                    </div>
                </div>

                {/* Direct actions */}
                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-app-border pt-4">
                    <button
                        type="button"
                        className="btn-primary flex-1"
                        onClick={onExport}
                    >
                        <Download className="h-3.5 w-3.5" />
                        核对并导出
                    </button>
                    {reviewCount > 0 && (
                        <button
                            type="button"
                            className="btn-secondary"
                            onClick={onViewReview}
                        >
                            <Eye className="h-3.5 w-3.5" />
                            查看待定 ({reviewCount})
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn-secondary"
                        onClick={onBackToFirst}
                    >
                        <RotateCcw className="h-3.5 w-3.5" />
                        回到首张
                    </button>
                </div>
            </div>
        </section>
    );
}
