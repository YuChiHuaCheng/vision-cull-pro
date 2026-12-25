/**
 * VisionCull Pro Motion Core (motion-spec-v1)
 *
 * Principles:
 * - Only animate `transform` and `opacity` (never width/height/top/left).
 * - Only two easings: EASE_ENTER (decelerate, no overshoot) and EASE_EXIT (accelerate out).
 * - Durations <= 250ms; every animation is immediately interruptible (never queued).
 * - `will-change` is set ONLY while playing and cleared on finish/cancel.
 * - Full `prefers-reduced-motion: reduce` support (0ms immediate state switch).
 */

export const EASE_ENTER = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_EXIT = 'cubic-bezier(0.55, 0, 1, 0.45)';

export const DUR_HOVER = 80;
export const DUR_MICRO = 100;
export const DUR_VERDICT = 140;
export const DUR_VIEW = 200;

export function prefersReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Cancel an existing animation stored in an optional ref and play a new WAAPI animation.
 * Applies `will-change` strictly during playback and clears it on finish/cancel.
 */
export function runInterruptibleAnimation(el, keyframes, options = {}, animRef = null) {
    if (animRef?.current) {
        try {
            animRef.current.cancel();
        } catch {
            // Ignore already-finished animations.
        }
        animRef.current = null;
    }

    const {
        duration = DUR_VERDICT,
        easing = EASE_ENTER,
        fill = 'none',
        delay = 0,
        willChange = 'transform, opacity',
        onFinish,
        onCancel,
    } = options;

    if (!el || prefersReducedMotion() || typeof el.animate !== 'function') {
        if (el?.style) el.style.willChange = '';
        onFinish?.();
        return null;
    }

    const clampedDuration = Math.min(250, Math.max(0, duration));
    el.style.willChange = willChange;

    let anim;
    try {
        anim = el.animate(keyframes, {
            duration: clampedDuration,
            easing,
            fill,
            delay,
        });
    } catch {
        el.style.willChange = '';
        onFinish?.();
        return null;
    }

    if (animRef) {
        animRef.current = anim;
    }

    const cleanup = (wasCancelled) => {
        if (!animRef || animRef.current === anim) {
            if (el?.style) el.style.willChange = '';
            if (animRef) animRef.current = null;
        }
        if (wasCancelled) onCancel?.();
        else onFinish?.();
    };

    anim.onfinish = () => cleanup(false);
    anim.oncancel = () => cleanup(true);

    return anim;
}

/**
 * Shared-element FLIP animation (First -> Last -> Invert translate3d/scale -> Play WAAPI).
 * Uses center-to-center delta so default `transform-origin: center center` maps exact rects
 * without mutating layout styles.
 */
export function playFlip(el, firstRect, options = {}, animRef = null) {
    if (animRef?.current) {
        try {
            animRef.current.cancel();
        } catch {
            // Ignore already-finished animations.
        }
        animRef.current = null;
    }

    if (!el || !firstRect || prefersReducedMotion() || typeof el.animate !== 'function') {
        if (el?.style) el.style.willChange = '';
        options.onFinish?.();
        return null;
    }

    const lastRect = el.getBoundingClientRect();
    if (
        !lastRect ||
        firstRect.width <= 0 ||
        firstRect.height <= 0 ||
        lastRect.width <= 0 ||
        lastRect.height <= 0
    ) {
        options.onFinish?.();
        return null;
    }

    const firstCenterX = firstRect.left + firstRect.width / 2;
    const firstCenterY = firstRect.top + firstRect.height / 2;
    const lastCenterX = lastRect.left + lastRect.width / 2;
    const lastCenterY = lastRect.top + lastRect.height / 2;

    const dx = firstCenterX - lastCenterX;
    const dy = firstCenterY - lastCenterY;
    const sx = firstRect.width / lastRect.width;
    const sy = firstRect.height / lastRect.height;

    const {
        duration = DUR_VIEW,
        easing = EASE_ENTER,
        delay = 0,
        fromOpacity,
        toOpacity = 1,
        preserveAspect = false,
        onFinish,
        onCancel,
    } = options;

    const scaleX = preserveAspect ? Math.min(sx, sy) : sx;
    const scaleY = preserveAspect ? Math.min(sx, sy) : sy;

    const fromFrame = {
        transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`,
    };
    const toFrame = {
        transform: 'translate3d(0, 0, 0) scale(1, 1)',
    };

    if (fromOpacity != null) {
        fromFrame.opacity = fromOpacity;
        toFrame.opacity = toOpacity;
    }

    return runInterruptibleAnimation(
        el,
        [fromFrame, toFrame],
        {
            duration,
            easing,
            delay,
            fill: delay > 0 ? 'backwards' : 'none',
            willChange: fromOpacity != null ? 'transform, opacity' : 'transform',
            onFinish,
            onCancel,
        },
        animRef
    );
}

/**
 * 100ms subtle opacity confirmation flash for keyboard verdict feedback.
 */
export function flashElement(el, animRef = null) {
    if (!el) return null;
    return runInterruptibleAnimation(
        el,
        [{ opacity: 1 }, { opacity: 0.48, offset: 0.45 }, { opacity: 1 }],
        {
            duration: DUR_MICRO,
            easing: EASE_ENTER,
            willChange: 'opacity',
        },
        animRef
    );
}
