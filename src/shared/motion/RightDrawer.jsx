import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DUR_VIEW, EASE_ENTER, EASE_EXIT, prefersReducedMotion, runInterruptibleAnimation } from './motion';

/**
 * Right slide-in drawer (motion-spec-v1):
 * - Enter: translate3d(100%, 0, 0) -> 0 (200ms EASE_ENTER), backdrop opacity 0 -> 0.4
 * - Exit:  0 -> translate3d(100%, 0, 0) (160ms EASE_EXIT), backdrop opacity 0.4 -> 0
 * - Immediately interruptible on re-open/close, 0ms under prefers-reduced-motion.
 */
export default function RightDrawer({
    open,
    onClose,
    title,
    subtitle,
    ariaLabel,
    width = 360,
    children,
}) {
    const [mounted, setMounted] = useState(open);
    const panelRef = useRef(null);
    const backdropRef = useRef(null);
    const panelAnimRef = useRef(null);
    const backdropAnimRef = useRef(null);

    useEffect(() => {
        if (open) setMounted(true);
    }, [open]);

    useEffect(() => {
        if (!open || !onClose) return;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, onClose]);

    useLayoutEffect(() => {
        if (!mounted) return;
        const panel = panelRef.current;
        const backdrop = backdropRef.current;

        if (prefersReducedMotion()) {
            if (!open) setMounted(false);
            return;
        }

        if (open) {
            runInterruptibleAnimation(
                backdrop,
                [{ opacity: 0 }, { opacity: 0.4 }],
                { duration: DUR_VIEW, easing: EASE_ENTER, fill: 'forwards', willChange: 'opacity' },
                backdropAnimRef
            );
            runInterruptibleAnimation(
                panel,
                [
                    { transform: 'translate3d(100%, 0, 0)' },
                    { transform: 'translate3d(0, 0, 0)' },
                ],
                { duration: DUR_VIEW, easing: EASE_ENTER, fill: 'forwards', willChange: 'transform' },
                panelAnimRef
            );
        } else {
            runInterruptibleAnimation(
                backdrop,
                [{ opacity: 0.4 }, { opacity: 0 }],
                { duration: 160, easing: EASE_EXIT, fill: 'forwards', willChange: 'opacity' },
                backdropAnimRef
            );
            runInterruptibleAnimation(
                panel,
                [
                    { transform: 'translate3d(0, 0, 0)' },
                    { transform: 'translate3d(100%, 0, 0)' },
                ],
                {
                    duration: 160,
                    easing: EASE_EXIT,
                    fill: 'forwards',
                    willChange: 'transform',
                    onFinish: () => setMounted(false),
                },
                panelAnimRef
            );
        }
    }, [open, mounted]);

    if (!mounted) return null;

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={ariaLabel || title}
            className="fixed inset-0 z-50 flex justify-end"
        >
            <div
                ref={backdropRef}
                onClick={onClose}
                className="absolute inset-0 bg-black"
                style={{ opacity: prefersReducedMotion() ? (open ? 0.4 : 0) : 0.4 }}
            />
            <div
                ref={panelRef}
                style={{ width: `min(${width}px, 92vw)` }}
                className="relative z-10 flex h-full flex-col border-l border-app-border-strong bg-card shadow-[0_18px_48px_rgba(0,0,0,0.65)]"
            >
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-app-border px-4 py-3">
                    <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-app-text">{title}</div>
                        {subtitle && (
                            <div className="mt-0.5 truncate font-mono text-[10px] text-app-text-tertiary">
                                {subtitle}
                            </div>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="关闭抽屉"
                        className="icon-button"
                    >
                        <X className="h-3.5 w-3.5" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
                    {children}
                </div>
            </div>
        </div>
    );
}
