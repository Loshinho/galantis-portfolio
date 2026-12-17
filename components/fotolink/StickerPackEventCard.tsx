'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Images, Lock } from 'lucide-react';
import {
  PublicEventSummary,
  formatCurrencyBRL,
  formatEventDateBR,
  normalizePackFrame,
} from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';

/**
 * Exact pack1.png..pack5.png geometry:
 * - Canvas total: 1752 x 2336 (aspect 3:4)
 * - Inner transparent photo cutout: 850 x 1350
 *   - Top offset: 579px  -> 579 / 2336 = 24.786%
 *   - Bottom offset: 407px -> 407 / 2336 = 17.423%
 *   - Left/Right offset: (1752 - 850) / 2 = 451px -> 451 / 1752 = 25.742%
 *
 * We bleed the photo slot by ~0.75% under the opaque rim so sub-pixel rounding
 * on any mobile/desktop zoom never shows a hairline gap.
 */
export const PACK_PHOTO_WINDOW_STYLE: React.CSSProperties = {
  top: '24.15%',
  left: '25.00%',
  width: '50.00%',
  height: '59.10%',
  borderRadius: '3.2%',
};

interface SatinFabricSheenCanvasProps {
  seed: number;
  intensified?: boolean;
  subtle?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Smooth, dot-free liquid satin light reflection shader.
 * Renders continuous undulating specular light waves gliding across the surface
 * like studio light reflecting off gently rippling satin/silk fabric.
 */
function SatinFabricSheenCanvas({
  seed,
  intensified = false,
  subtle = false,
  className = '',
  style,
}: SatinFabricSheenCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const intensifiedRef = useRef(intensified);
  intensifiedRef.current = intensified;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const W = 216;
    const H = 288;
    canvas.width = W;
    canvas.height = H;

    let rafId = 0;
    let isVisible = true;
    let lastFrameTime = 0;
    const phase = seed * 1.63;

    const drawRibbon = (
      t: number,
      centerOffset: number,
      waveAmp: number,
      waveFreq: number,
      bandHalfWidth: number,
      peakAlpha: number,
      tint: [number, number, number]
    ) => {
      const steps = 22;
      const topPts: Array<[number, number]> = [];
      const botPts: Array<[number, number]> = [];

      // Diagonal flowing satin fold from left-bottom to right-top
      for (let i = 0; i <= steps; i++) {
        const u = i / steps; // 0..1 across diagonal span
        const x = -W * 0.25 + u * W * 1.5;
        const diagonalBase = H * (0.88 - u * 0.72) + centerOffset;
        const ripple =
          Math.sin(u * waveFreq + t) * waveAmp +
          Math.cos(u * (waveFreq * 0.62) - t * 0.78 + phase) * (waveAmp * 0.55);
        const cy = diagonalBase + ripple;

        // Slight organic breathing in ribbon thickness like real folded cloth
        const thickness =
          bandHalfWidth * (0.82 + 0.24 * Math.sin(u * 3.4 - t * 0.9 + phase));
        topPts.push([x, cy - thickness]);
        botPts.push([x, cy + thickness]);
      }

      // Linear gradient perpendicular to the diagonal fold for silky soft edges
      const midIdx = Math.floor(steps / 2);
      const [mx, topY] = topPts[midIdx];
      const [, botY] = botPts[midIdx];
      const grad = ctx.createLinearGradient(mx - 24, topY, mx + 24, botY);
      const [r, g, b] = tint;
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0)`);
      grad.addColorStop(0.28, `rgba(${r}, ${g}, ${b}, ${(peakAlpha * 0.35).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(255, 255, 255, ${peakAlpha.toFixed(3)})`);
      grad.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, ${(peakAlpha * 0.38).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      ctx.beginPath();
      ctx.moveTo(topPts[0][0], topPts[0][1]);
      for (let i = 1; i <= steps; i++) {
        ctx.lineTo(topPts[i][0], topPts[i][1]);
      }
      for (let i = steps; i >= 0; i--) {
        ctx.lineTo(botPts[i][0], botPts[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    };

    const drawFrame = (timeMs: number) => {
      const t = timeMs * 0.00105 + phase;
      const boost = (intensifiedRef.current ? 1.28 : 1.0) * (subtle ? 0.58 : 1.0);

      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'screen';

      // Traveling continuous silky light folds (smooth curved satin waves)
      const drift1 = Math.sin(t * 0.52) * H * 0.32;
      const drift2 = Math.cos(t * 0.41 + 1.4) * H * 0.38;
      const drift3 = Math.sin(t * 0.34 + 2.9) * H * 0.28;

      // Primary broad pearl-white satin crest
      drawRibbon(t * 1.15, drift1 - H * 0.06, 22, 4.2, 48, Math.min(0.68, 0.46 * boost), [
        214, 236, 255,
      ]);

      // Secondary iridescent cool-silver / ice-violet silk reflection
      drawRibbon(t * 0.92 + 1.1, drift2 + H * 0.14, 26, 3.6, 56, Math.min(0.56, 0.36 * boost), [
        196, 218, 255,
      ]);

      // Crisp specular highlight ridge gliding softly over the satin fold
      drawRibbon(t * 1.38 + 2.2, drift1 - H * 0.04, 16, 4.8, 22, Math.min(0.62, 0.4 * boost), [
        255, 255, 255,
      ]);

      // Subtle lower ambient silk bounce light
      drawRibbon(t * 0.76 + 3.7, drift3 + H * 0.24, 18, 3.1, 42, Math.min(0.42, 0.26 * boost), [
        186, 230, 253,
      ]);

      ctx.globalCompositeOperation = 'source-over';
    };

    if (reducedMotion) {
      drawFrame(1800);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(canvas);

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (!isVisible) return;
      if (now - lastFrameTime < 28) return;
      lastFrameTime = now;
      drawFrame(now);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [seed, subtle]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
      style={{
        filter: 'blur(6px)',
        ...style,
      }}
    />
  );
}

interface StickerPackEventCardProps {
  event: PublicEventSummary;
  index: number;
}

export default function StickerPackEventCard({ event, index }: StickerPackEventCardProps) {
  const [hovered, setHovered] = useState(false);
  const packFrameId = normalizePackFrame(event.packFrame);
  const webpSrc = `/fotolink/frames/${packFrameId}.webp`;
  const pngFallbackSrc = `/fotolink/frames/${packFrameId}.png`;
  const [fallbackUsedFor, setFallbackUsedFor] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const packFrameSrc = fallbackUsedFor === packFrameId ? pngFallbackSrc : webpSrc;
  const frameMissing = failedSrc === packFrameSrc;
  const isPriorityCard = index < 4;

  // Subtle organic floating phase stagger so adjacent packs float independently
  const floatDelay = `${-((index % 6) * 0.95).toFixed(2)}s`;
  const sheenDelay = `${((index % 5) * 1.15).toFixed(2)}s`;

  const maskStyles: React.CSSProperties = frameMissing
    ? {}
    : {
        WebkitMaskImage: `url(${packFrameSrc})`,
        maskImage: `url(${packFrameSrc})`,
        WebkitMaskSize: '100% 100%',
        maskSize: '100% 100%',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      };

  return (
    <Link
      href={`/fotolink/${encodeURIComponent(event.id)}`}
      onClick={() => playUiSoundEffect('accordion-open')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="group relative flex flex-col items-center w-full max-w-[360px] mx-auto focus:outline-none"
    >
      {/* Floating Collectible Sticker Pack Assembly (exact 1752 x 2336 = 3:4 ratio) */}
      <div className="relative w-full aspect-[1752/2336]">
        {/* Ambient soft aura behind the foil pack */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[9%] rounded-[28px] blur-[28px] transition-opacity duration-700 opacity-28 group-hover:opacity-60"
          style={{
            background:
              'radial-gradient(ellipse at 50% 45%, rgba(186,230,253,0.34) 0%, rgba(129,140,248,0.22) 48%, rgba(0,0,0,0) 78%)',
          }}
        />

        {/* Floating Wrapper (pack + cover photo + satin reflection move together!) */}
        <div
          className="relative w-full h-full animate-sticker-pack-float transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ animationDelay: floatDelay }}
        >
          <div className="relative w-full h-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-2 group-hover:scale-[1.03] drop-shadow-[0_22px_28px_rgba(0,0,0,0.85)]">
            {/* LAYER 1: Event Cover Photo seated precisely behind the 850 x 1350 transparent window */}
            <div
              className="absolute z-10 overflow-hidden bg-[#09090d]"
              style={PACK_PHOTO_WINDOW_STYLE}
            >
              {event.coverUrl ? (
                <img
                  src={event.coverUrl}
                  alt={event.name}
                  loading={isPriorityCard ? 'eager' : 'lazy'}
                  decoding="async"
                  fetchPriority={index < 2 ? 'high' : 'auto'}
                  className="w-full h-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06]"
                />
              ) : (
                <div className="relative w-full h-full bg-[#09090e] flex items-center justify-center">
                  <SatinFabricSheenCanvas
                    seed={index + 7}
                    intensified
                    className="absolute inset-0 w-full h-full opacity-90"
                  />
                  <Images className="relative z-10 w-8 h-8 text-white/30" />
                </div>
              )}

              {/* Subtle flowing satin light sheen over the cover photo window */}
              {event.coverUrl && (
                <SatinFabricSheenCanvas
                  seed={index + 3}
                  subtle
                  intensified={hovered}
                  className="absolute inset-0 w-full h-full mix-blend-screen transition-opacity duration-500 opacity-[0.30] group-hover:opacity-[0.46]"
                />
              )}

              {/* Smooth silk specular highlight sweeping gently across the photo */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-y-12 w-[54%] animate-sticker-cellophane"
                style={{
                  animationDelay: sheenDelay,
                  background:
                    'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.26) 50%, rgba(255,255,255,0) 100%)',
                }}
              />
            </div>

            {/* LAYER 2: Metallic Foil Sticker Pack Frame (pack1.webp .. pack5.webp) */}
            {!frameMissing ? (
              <img
                src={packFrameSrc}
                alt=""
                aria-hidden="true"
                draggable={false}
                loading={isPriorityCard ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={index < 2 ? 'high' : 'auto'}
                onError={() => {
                  if (fallbackUsedFor !== packFrameId) {
                    setFallbackUsedFor(packFrameId);
                  } else {
                    setFailedSrc(packFrameSrc);
                  }
                }}
                className="pointer-events-none relative z-20 w-full h-full object-contain select-none"
              />
            ) : (
              /* Fallback border if chosen packX.png hasn't been copied into public/fotolink/frames yet */
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-[6%_8.5%] z-20 rounded-[22px] border border-sky-200/30 bg-gradient-to-br from-slate-800/35 via-transparent to-indigo-950/40"
              />
            )}

            {/* LAYER 3: Liquid Satin Fabric Light Waves masked strictly to packX.png (ZERO dots) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-30 mix-blend-screen transition-opacity duration-500 opacity-[0.62] group-hover:opacity-[0.90]"
              style={maskStyles}
            >
              <SatinFabricSheenCanvas
                seed={index + 1}
                intensified={hovered}
                className="w-full h-full"
              />
            </div>

            {/* LAYER 4: Soft pearlescent silk sweep over foil creases */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-30 mix-blend-soft-light opacity-55 group-hover:opacity-85 transition-opacity duration-500 overflow-hidden"
              style={maskStyles}
            >
              <div
                className="absolute -inset-y-16 w-[58%] animate-sticker-cellophane"
                style={{
                  animationDelay: sheenDelay,
                  background:
                    'linear-gradient(100deg, rgba(255,255,255,0) 0%, rgba(226,241,255,0.55) 38%, rgba(255,255,255,0.85) 52%, rgba(214,228,255,0.48) 68%, rgba(255,255,255,0) 100%)',
                }}
              />
            </div>
          </div>
        </div>

        {/* Breathing soft ground shadow synced to the pack's float height */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 w-[56%] h-4 rounded-full bg-black/85 blur-[10px] animate-sticker-pack-shadow"
          style={{ animationDelay: floatDelay }}
        />
      </div>

      {/* Minimalist Editorial Caption beneath the floating pack (keeps pack & photo 100% clean) */}
      <div className="w-full -mt-2 px-3 pt-2 pb-1 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-[9.5px] uppercase tracking-[0.16em] text-white/45">
          <span className="inline-flex items-center gap-1.5 truncate text-sky-300/75">
            <span className="truncate">{event.category}</span>
            {event.isPrivate && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/[0.08] border border-white/15 text-[8.5px] text-white/75 shrink-0">
                <Lock className="w-2.5 h-2.5" />
                <span>Privado</span>
              </span>
            )}
          </span>
          <span className="shrink-0">
            {formatEventDateBR(event.date)} • {event.photoCount}{' '}
            {event.photoCount === 1 ? 'foto' : 'fotos'}
          </span>
        </div>

        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h3
              className="text-[24px] sm:text-[26px] leading-[1.08] font-normal text-white/95 group-hover:text-white tracking-[0.03em] truncate transition-colors"
              style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
            >
              {event.name}
            </h3>
            <p className="mt-0.5 text-[13px] text-white/85 font-medium">
              <span className="text-[10px] uppercase tracking-[0.16em] text-white/40 font-normal mr-1.5">
                A partir de
              </span>
              {formatCurrencyBRL(event.pricePerPhoto)}
              <span className="text-[11px] text-white/45 font-normal"> / foto</span>
            </p>
          </div>

          <span className="shrink-0 w-9 h-9 rounded-full border border-white/20 bg-white/[0.06] group-hover:bg-white group-hover:text-black flex items-center justify-center transition-all duration-500">
            <ArrowUpRight className="w-4 h-4" />
          </span>
        </div>
      </div>
    </Link>
  );
}
