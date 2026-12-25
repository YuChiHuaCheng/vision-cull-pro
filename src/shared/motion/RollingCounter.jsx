import React, { useLayoutEffect, useRef } from 'react';
import { DUR_MICRO, EASE_ENTER, prefersReducedMotion, runInterruptibleAnimation } from './motion';

function RollingDigit({ char, prevChar, direction, duration = DUR_MICRO }) {
    const spanRef = useRef(null);
    const animRef = useRef(null);

    useLayoutEffect(() => {
        if (prevChar == null || prevChar === char || direction === 0) return;
        const el = spanRef.current;
        if (!el || prefersReducedMotion()) return;
        const fromY = direction > 0 ? '68%' : '-68%';
        runInterruptibleAnimation(
            el,
            [
                { transform: `translate3d(0, ${fromY}, 0)`, opacity: 0.3 },
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            ],
            {
                duration,
                easing: EASE_ENTER,
                willChange: 'transform, opacity',
            },
            animRef
        );
    }, [char, prevChar, direction, duration]);

    return (
        <span className="inline-block overflow-hidden align-top leading-none">
            <span ref={spanRef} className="inline-block will-change-auto">
                {char}
            </span>
        </span>
    );
}

/**
 * Splits a numeric counter into individual digits and animates ONLY the digits
 * that changed (100ms EASE_ENTER, up on increment / down on decrement).
 */
export default function RollingCounter({
    value,
    className = '',
    animateFrom = null,
    duration = DUR_MICRO,
}) {
    const numValue = Number.isFinite(Number(value)) ? Number(value) : 0;
    const prevValueRef = useRef(animateFrom != null ? Number(animateFrom) : numValue);
    const prevValue = prevValueRef.current;
    const direction = numValue > prevValue ? 1 : numValue < prevValue ? -1 : 0;

    const currentStr = String(numValue);
    const prevStr = String(prevValue);

    useLayoutEffect(() => {
        prevValueRef.current = numValue;
    }, [numValue]);

    // Align from the right (units place) so multi-digit changes roll only altered places.
    const maxLen = Math.max(currentStr.length, prevStr.length);
    const paddedCur = currentStr.padStart(maxLen, ' ');
    const paddedPrev = prevStr.padStart(maxLen, ' ');

    return (
        <span className={`inline-block whitespace-nowrap leading-none tabular-nums ${className}`} aria-label={currentStr}>
            {Array.from(paddedCur).map((ch, idx) => {
                if (ch === ' ') return null;
                const placeFromRight = maxLen - 1 - idx;
                const prevCh = paddedPrev[idx] === ' ' ? null : paddedPrev[idx];
                return (
                    <RollingDigit
                        key={placeFromRight}
                        char={ch}
                        prevChar={prevCh}
                        direction={direction}
                        duration={duration}
                    />
                );
            })}
        </span>
    );
}
