import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { prefersReducedMotion } from './motion';

function readRgbVar(style, name, fallback) {
    const raw = style.getPropertyValue(name)?.trim();
    if (!raw) return fallback;
    return `rgb(${raw.replace(/\s+/g, ', ')})`;
}

function readRgbaVar(style, name, alpha, fallback) {
    const raw = style.getPropertyValue(name)?.trim();
    if (!raw) return fallback;
    return `rgba(${raw.replace(/\s+/g, ', ')}, ${alpha})`;
}

/**
 * Offscreen card proxy snapshot so each shattered triangular shard carries
 * the card's real theme surface, cover image (if available), border, and accents.
 */
function buildCardTexture(rect, coverImg, style) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const off = document.createElement('canvas');
    off.width = Math.round(w * dpr);
    off.height = Math.round(h * dpr);
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);

    const cardBg = readRgbVar(style, '--bg-card', '#161619');
    const cardSoft = readRgbVar(style, '--bg-card-soft', '#1F1F23');
    const borderColor = readRgbVar(style, '--border-strong', '#3A3A41');
    const dangerColor = readRgbVar(style, '--danger', '#C95D5D');
    const textMuted = readRgbaVar(style, '--text-secondary', 0.35, 'rgba(166,164,159,0.35)');
    const textFaint = readRgbaVar(style, '--text-tertiary', 0.22, 'rgba(114,112,108,0.22)');

    // Base rounded card surface
    ctx.fillStyle = cardBg;
    ctx.fillRect(0, 0, w, h);

    // Optional cover preview strip at top if the card had a loaded image
    const hasCover = Boolean(coverImg && coverImg.complete && coverImg.naturalWidth > 0);
    const coverH = hasCover ? Math.min(Math.round(h * 0.44), 136) : 0;
    if (hasCover && coverH > 0) {
        const imgRatio = coverImg.naturalWidth / coverImg.naturalHeight;
        const boxRatio = w / coverH;
        let sx = 0, sy = 0, sw = coverImg.naturalWidth, sh = coverImg.naturalHeight;
        if (imgRatio > boxRatio) {
            sw = sh * boxRatio;
            sx = (coverImg.naturalWidth - sw) / 2;
        } else {
            sh = sw / boxRatio;
            sy = (coverImg.naturalHeight - sh) / 2;
        }
        try {
            ctx.save();
            ctx.globalAlpha = 0.72;
            ctx.drawImage(coverImg, sx, sy, sw, sh, 0, 0, w, coverH);
            ctx.restore();
        } catch {
            // Ignore cross-origin draw failures gracefully
        }
    }

    // Subtle structural lines representing card header / bars / footer
    const contentTop = coverH + 16;
    ctx.fillStyle = cardSoft;
    ctx.fillRect(16, contentTop, Math.min(110, w * 0.42), 10);
    ctx.fillStyle = textMuted;
    ctx.fillRect(16, contentTop + 20, Math.min(165, w * 0.62), 6);
    ctx.fillStyle = textFaint;
    ctx.fillRect(16, h - 42, w - 32, 1);
    ctx.fillStyle = cardSoft;
    ctx.fillRect(16, h - 32, (w - 40) / 2, 20);
    ctx.fillRect(24 + (w - 40) / 2, h - 32, (w - 40) / 2, 20);

    // Subtle red fracture flash tint near center confirm button
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.52, 6, w * 0.5, h * 0.52, Math.max(w, h) * 0.48);
    grad.addColorStop(0, readRgbaVar(style, '--danger', 0.22, 'rgba(201,93,93,0.22)'));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Crisp outer border
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0.75, w - 1.5, h - 1.5);

    // Top hairline accent
    ctx.fillStyle = dangerColor;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(0, 0, w, 2);

    return { canvas: off, dpr, w, h };
}

/**
 * Generates an irregular jittered triangular mesh covering [0..w, 0..h],
 * producing crisp glass/paper shards radiating from the click impact point.
 */
function createShatterBurst({ rect, originX, originY, coverImg }) {
    const style = getComputedStyle(document.documentElement);
    const texture = buildCardTexture(rect, coverImg, style);
    if (!texture) return null;

    const w = rect.width;
    const h = rect.height;
    const cols = 6;
    const rows = 4;
    const cellW = w / cols;
    const cellH = h / rows;

    // Build jittered vertex grid (edges remain flush to card rect)
    const grid = [];
    for (let r = 0; r <= rows; r++) {
        const row = [];
        for (let c = 0; c <= cols; c++) {
            const isEdgeX = c === 0 || c === cols;
            const isEdgeY = r === 0 || r === rows;
            const jx = isEdgeX ? 0 : (Math.random() - 0.5) * cellW * 0.58;
            const jy = isEdgeY ? 0 : (Math.random() - 0.5) * cellH * 0.58;
            row.push({ x: c * cellW + jx, y: r * cellH + jy });
        }
        grid.push(row);
    }

    const impactX = Math.max(0, Math.min(w, (originX ?? (rect.left + w / 2)) - rect.left));
    const impactY = Math.max(0, Math.min(h, (originY ?? (rect.top + h / 2)) - rect.top));
    const maxDist = Math.hypot(w, h) || 1;
    const seamStroke = readRgbaVar(style, '--border-strong', 0.75, 'rgba(180,180,185,0.75)');
    const crackFlash = readRgbaVar(style, '--danger', 0.72, 'rgba(201,93,93,0.72)');
    const dustColorA = readRgbVar(style, '--border-strong', '#585862');
    const dustColorB = readRgbVar(style, '--danger', '#C95D5D');
    const dustColorC = readRgbVar(style, '--text-secondary', '#A6A49F');

    const shards = [];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const p00 = grid[r][c];
            const p10 = grid[r][c + 1];
            const p01 = grid[r + 1][c];
            const p11 = grid[r + 1][c + 1];

            const tris = (r + c) % 2 === 0
                ? [[p00, p10, p11], [p00, p11, p01]]
                : [[p00, p10, p01], [p10, p11, p01]];

            for (const pts of tris) {
                const cx = (pts[0].x + pts[1].x + pts[2].x) / 3;
                const cy = (pts[0].y + pts[1].y + pts[2].y) / 3;
                const dx = cx - impactX;
                const dy = cy - impactY;
                const dist = Math.hypot(dx, dy) || 1;
                const prox = Math.max(0.2, 1 - dist / maxDist);

                // Radial blast impulse + subtle random scatter
                const speed = (130 + prox * 230) * (0.78 + Math.random() * 0.48);
                const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.42;
                const vx = Math.cos(angle) * speed;
                const vy = Math.sin(angle) * speed - (24 + Math.random() * 38);
                const vr = (Math.random() - 0.5) * 7.8; // rad/s
                const delay = (dist / maxDist) * 32; // outward wave fracture (0..32ms)
                const life = 310 + Math.random() * 110; // 310..420ms

                shards.push({
                    pts,
                    cx,
                    cy,
                    vx,
                    vy,
                    vr,
                    delay,
                    life,
                });
            }
        }
    }

    // Fine tactile dust particles scattering from fracture seams
    const dust = Array.from({ length: 34 }, () => {
        const x = Math.random() * w;
        const y = Math.random() * h;
        const dx = x - impactX;
        const dy = y - impactY;
        const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.85;
        const speed = 90 + Math.random() * 240;
        const palette = [dustColorA, dustColorB, dustColorC];
        return {
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - (15 + Math.random() * 45),
            size: 1.5 + Math.random() * 2.4,
            color: palette[Math.floor(Math.random() * palette.length)],
            life: 240 + Math.random() * 180,
            delay: Math.random() * 28,
        };
    });

    return {
        startTime: performance.now(),
        rect: { left: rect.left, top: rect.top, width: w, height: h },
        texture,
        seamStroke,
        crackFlash,
        shards,
        dust,
        maxEnd: 460,
    };
}

/**
 * Full-viewport non-blocking HiDPI Canvas overlay for card shatter effects.
 * Zero idle CPU: canvas mounts only while bursts are actively animating.
 */
const ShatterOverlay = forwardRef(function ShatterOverlay(_, ref) {
    const canvasRef = useRef(null);
    const burstsRef = useRef([]);
    const rafRef = useRef(null);
    const [active, setActive] = useState(false);

    useImperativeHandle(ref, () => ({
        shatter({ rect, originX, originY, coverImg }) {
            if (!rect || rect.width <= 0 || rect.height <= 0 || prefersReducedMotion()) return;
            const burst = createShatterBurst({ rect, originX, originY, coverImg });
            if (!burst) return;
            burstsRef.current.push(burst);
            setActive(true);
        },
    }), []);

    useEffect(() => {
        if (!active) return undefined;
        const canvas = canvasRef.current;
        if (!canvas) return undefined;

        const resize = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.round(window.innerWidth * dpr);
            canvas.height = Math.round(window.innerHeight * dpr);
            canvas.style.width = `${window.innerWidth}px`;
            canvas.style.height = `${window.innerHeight}px`;
            const ctx = canvas.getContext('2d');
            if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        window.addEventListener('resize', resize);

        const ctx = canvas.getContext('2d');
        const gravity = 560; // px/s^2

        const tick = (now) => {
            if (!ctx) return;
            ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

            const remaining = [];
            for (const burst of burstsRef.current) {
                const elapsed = now - burst.startTime;
                if (elapsed > burst.maxEnd) continue;
                remaining.push(burst);

                const { rect, texture, shards, dust, seamStroke, crackFlash } = burst;

                for (const shard of shards) {
                    const localMs = elapsed - shard.delay;
                    if (localMs < 0) {
                        // Still intact for the first few ms while fracture wave propagates
                        ctx.save();
                        ctx.translate(rect.left, rect.top);
                        ctx.beginPath();
                        ctx.moveTo(shard.pts[0].x, shard.pts[0].y);
                        ctx.lineTo(shard.pts[1].x, shard.pts[1].y);
                        ctx.lineTo(shard.pts[2].x, shard.pts[2].y);
                        ctx.closePath();
                        ctx.clip();
                        ctx.drawImage(texture.canvas, 0, 0, texture.w, texture.h);
                        ctx.strokeStyle = crackFlash;
                        ctx.lineWidth = 0.8;
                        ctx.stroke();
                        ctx.restore();
                        continue;
                    }

                    const tNorm = Math.min(1, localMs / shard.life);
                    if (tNorm >= 1) continue;

                    const dt = localMs / 1000;
                    // Smooth air-drag displacement + gentle gravity
                    const drag = 1 - Math.exp(-3.2 * dt);
                    const tx = (shard.vx / 3.2) * drag;
                    const ty = (shard.vy / 3.2) * drag + 0.5 * gravity * dt * dt;
                    const rot = shard.vr * dt;
                    const scale = 1 - 0.28 * tNorm;
                    // Accelerating fade (matches EASE_EXIT feel)
                    const alpha = Math.max(0, 1 - tNorm * tNorm);

                    ctx.save();
                    ctx.globalAlpha = alpha;
                    ctx.translate(rect.left + shard.cx + tx, rect.top + shard.cy + ty);
                    ctx.rotate(rot);
                    ctx.scale(scale, scale);
                    ctx.translate(-shard.cx, -shard.cy);

                    ctx.beginPath();
                    ctx.moveTo(shard.pts[0].x, shard.pts[0].y);
                    ctx.lineTo(shard.pts[1].x, shard.pts[1].y);
                    ctx.lineTo(shard.pts[2].x, shard.pts[2].y);
                    ctx.closePath();
                    ctx.clip();

                    ctx.drawImage(texture.canvas, 0, 0, texture.w, texture.h);

                    ctx.strokeStyle = tNorm < 0.18 ? crackFlash : seamStroke;
                    ctx.lineWidth = 0.9;
                    ctx.stroke();
                    ctx.restore();
                }

                // Draw fine scattering dust specks
                for (const p of dust) {
                    const localMs = elapsed - p.delay;
                    if (localMs < 0) continue;
                    const tNorm = localMs / p.life;
                    if (tNorm >= 1) continue;
                    const dt = localMs / 1000;
                    const drag = 1 - Math.exp(-3.8 * dt);
                    const px = rect.left + p.x + (p.vx / 3.8) * drag;
                    const py = rect.top + p.y + (p.vy / 3.8) * drag + 0.45 * gravity * dt * dt;
                    ctx.save();
                    ctx.globalAlpha = Math.max(0, (1 - tNorm) * 0.85);
                    ctx.fillStyle = p.color;
                    ctx.fillRect(px, py, p.size, p.size);
                    ctx.restore();
                }
            }

            burstsRef.current = remaining;
            if (remaining.length > 0) {
                rafRef.current = requestAnimationFrame(tick);
            } else {
                rafRef.current = null;
                setActive(false);
            }
        };

        rafRef.current = requestAnimationFrame(tick);
        return () => {
            window.removeEventListener('resize', resize);
            if (rafRef.current) cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        };
    }, [active]);

    if (!active) return null;

    return (
        <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-[80]"
        />
    );
});

export default ShatterOverlay;
