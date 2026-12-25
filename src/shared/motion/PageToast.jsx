import React, { useEffect, useLayoutEffect, useRef } from 'react';
import {
    DUR_VERDICT,
    EASE_ENTER,
    prefersReducedMotion,
    runInterruptibleAnimation,
} from './motion';

/**
 * Page-scoped auto-dismissing toast (never global, never permanently pinned).
 * Must be rendered inside a page's own `relative` container so switching pages
 * automatically unmounts it.
 */
export default function PageToast({
    toast, // { id?, text, tone?: 'info' | 'warning' | 'danger', actions?: Array<{ label, onClick }>, duration?: number }
    onDismiss,
    bottom = 20,
}) {
    const pillRef = useRef(null);
    const animRef = useRef(null);
    const hoveredRef = useRef(false);
    const timerRef = useRef(null);

    const toastKey = toast ? `${toast.id ?? ''}:${toast.text}` : '';
    const hasActions = Boolean(toast?.actions?.length);

    useLayoutEffect(() => {
        if (!toast || !pillRef.current || prefersReducedMotion()) return;
        runInterruptibleAnimation(
            pillRef.current,
            [
                { transform: 'translate3d(0, 8px, 0)', opacity: 0 },
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            ],
            { duration: DUR_VERDICT, easing: EASE_ENTER, willChange: 'transform, opacity' },
            animRef
        );
    }, [toastKey]);

    useEffect(() => {
        clearTimeout(timerRef.current);
        if (!toast || !onDismiss) return undefined;
        const duration = toast.duration
            ?? (hasActions ? 4600 : toast.tone === 'danger' || toast.tone === 'warning' ? 3200 : 2200);
        const schedule = () => {
            clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => {
                if (!hoveredRef.current) onDismiss();
            }, duration);
        };
        schedule();
        return () => clearTimeout(timerRef.current);
    }, [toastKey, hasActions, toast?.duration, toast?.tone, onDismiss]);

    if (!toast?.text) return null;

    const toneClass = toast.tone === 'danger'
        ? 'border-danger/55 text-danger'
        : toast.tone === 'warning'
            ? 'border-warning/55 text-warning'
            : 'border-app-border-strong text-app-text';

    return (
        <div
            style={{ bottom }}
            className="pointer-events-none absolute inset-x-0 z-50 flex justify-center px-4"
        >
            <div
                ref={pillRef}
                role={toast.tone === 'danger' ? 'alert' : 'status'}
                onMouseEnter={() => { if (hasActions) hoveredRef.current = true; }}
                onMouseLeave={() => {
                    if (!hasActions) return;
                    hoveredRef.current = false;
                    if (onDismiss) {
                        clearTimeout(timerRef.current);
                        timerRef.current = setTimeout(onDismiss, 1800);
                    }
                }}
                className={`notice-pill flex max-w-[min(78%,560px)] items-center gap-2.5 ${toneClass} ${
                    hasActions ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
            >
                <span className="truncate">{toast.text}</span>
                {toast.actions?.map((act) => (
                    <button
                        key={act.label}
                        type="button"
                        className="notice-action shrink-0"
                        onClick={() => {
                            onDismiss?.();
                            act.onClick();
                        }}
                    >
                        {act.label}
                    </button>
                ))}
            </div>
        </div>
    );
}
