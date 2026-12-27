'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Move,
  Plus,
  ShoppingBag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PublicPhotoItem, formatCurrencyBRL } from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';
import AntiPrintShieldOverlay from './AntiPrintShieldOverlay';

type ZoomLevel = 50 | 100 | 150;
const ZOOM_LEVELS: readonly ZoomLevel[] = [50, 100, 150] as const;

interface PhotoLightboxProps {
  eventId: string;
  photos: PublicPhotoItem[];
  currentIndex: number | null;
  selectedIds: Set<string>;
  similarityByPhotoId?: Record<string, number>;
  pricePerPhoto: number;
  selectedCount: number;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onToggleSelect: (photoId: string) => void;
  onOpenCart: () => void;
}

/**
 * Screen-fixed hexagonal honeycomb ("colmeia") watermark with subtle GALANTIS wordmark.
 * Shown ONLY on top of the high-resolution original while Zoom Inspection Mode is active.
 */
function HoneycombScreenWatermark() {
  // True interlocking pointy-top honeycomb geometry:
  // Hex radius R = 48 -> width w = sqrt(3)*R ≈ 83.14, row height = 1.5*R = 72
  // Tile repeat: W = 166.28, H = 144 (2 staggered rows per seamless pattern tile)
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
    >
      <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern
            id="galantis-honeycomb-veil"
            width="166.28"
            height="144"
            patternUnits="userSpaceOnUse"
          >
            {/* Dark subtle offset shadow for bright image areas */}
            <g
              fill="none"
              stroke="rgba(0, 0, 0, 0.22)"
              strokeWidth="1"
              transform="translate(1, 1)"
            >
              <polygon points="41.57,0 83.14,24 83.14,72 41.57,96 0,72 0,24" />
              <polygon points="124.71,0 166.28,24 166.28,72 124.71,96 83.14,72 83.14,24" />
              <polygon points="83.14,72 124.71,96 124.71,144 83.14,168 41.57,144 41.57,96" />
              <polygon points="0,72 41.57,96 41.57,144 0,168 -41.57,144 -41.57,96" />
              <polygon points="166.28,72 207.85,96 207.85,144 166.28,168 124.71,144 124.71,96" />
            </g>

            {/* Primary translucent white honeycomb mesh */}
            <g fill="none" stroke="rgba(255, 255, 255, 0.13)" strokeWidth="0.9">
              <polygon points="41.57,0 83.14,24 83.14,72 41.57,96 0,72 0,24" />
              <polygon points="124.71,0 166.28,24 166.28,72 124.71,96 83.14,72 83.14,24" />
              <polygon points="83.14,72 124.71,96 124.71,144 83.14,168 41.57,144 41.57,96" />
              <polygon points="0,72 41.57,96 41.57,144 0,168 -41.57,144 -41.57,96" />
              <polygon points="166.28,72 207.85,96 207.85,144 166.28,168 124.71,144 124.71,96" />
            </g>

            {/* Subtle GALANTIS text centered inside each honeycomb cell */}
            <g
              textAnchor="middle"
              dominantBaseline="central"
              fontFamily="Georgia, 'Times New Roman', serif"
              fontSize="9.5"
              letterSpacing="2.4"
            >
              {/* Soft dark shadow */}
              <g fill="rgba(0, 0, 0, 0.26)" transform="translate(0.9, 0.9)">
                <text x="41.57" y="48">GALANTIS</text>
                <text x="124.71" y="48">GALANTIS</text>
                <text x="83.14" y="120">GALANTIS</text>
                <text x="0" y="120">GALANTIS</text>
                <text x="166.28" y="120">GALANTIS</text>
              </g>
              {/* Subtle translucent white */}
              <g fill="rgba(255, 255, 255, 0.16)">
                <text x="41.57" y="48">GALANTIS</text>
                <text x="124.71" y="48">GALANTIS</text>
                <text x="83.14" y="120">GALANTIS</text>
                <text x="0" y="120">GALANTIS</text>
                <text x="166.28" y="120">GALANTIS</text>
              </g>
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#galantis-honeycomb-veil)" />
      </svg>
    </div>
  );
}

export default function PhotoLightbox({
  eventId,
  photos,
  currentIndex,
  selectedIds,
  similarityByPhotoId,
  pricePerPhoto,
  selectedCount,
  onClose,
  onNavigate,
  onToggleSelect,
  onOpenCart,
}: PhotoLightboxProps) {
  const [privacyShield, setPrivacyShield] = useState(false);

  // Lightroom-style Zoom Inspection state (null = normal low-res watermarked fit)
  const [zoomLevel, setZoomLevel] = useState<ZoomLevel | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [originalError, setOriginalError] = useState(false);
  const [originalNaturalSize, setOriginalNaturalSize] = useState<{ w: number; h: number } | null>(
    null
  );
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 960, h: 640 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  } | null>(null);

  const isOpen = currentIndex !== null && currentIndex >= 0 && currentIndex < photos.length;
  const currentPhoto = isOpen ? photos[currentIndex] : null;
  const isZoomed = zoomLevel !== null;

  // Protected original URL used ONLY while zoomLevel !== null
  const zoomOriginalUrl = useMemo(() => {
    if (!isZoomed || !currentPhoto || !eventId) return null;
    return `/api/fotolink/media/zoom/${encodeURIComponent(eventId)}/${encodeURIComponent(
      currentPhoto.id
    )}`;
  }, [currentPhoto, eventId, isZoomed]);

  // Measure the stage viewport for accurate Lightroom 50% / 100% / 150% sizing & pan clamping
  useEffect(() => {
    if (!isOpen) return;
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    measure();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isOpen]);

  // Compute Lightroom-referenced dimensions for 50%, 100% (1:1 real pixels), and 150%
  const zoomedDimensions = useMemo(() => {
    if (!currentPhoto || !zoomLevel) return null;

    const natW = originalNaturalSize?.w || currentPhoto.width || 3000;
    const natH = originalNaturalSize?.h || currentPhoto.height || 2000;
    const aspect = natW > 0 && natH > 0 ? natW / natH : currentPhoto.aspectRatio || 1.5;

    // Fit size inside current stage
    const padX = stageSize.w < 640 ? 24 : 120;
    const padY = 24;
    const availW = Math.max(200, stageSize.w - padX);
    const availH = Math.max(200, stageSize.h - padY);
    const fitW = availW / availH > aspect ? availH * aspect : availW;

    // Lightroom HiDPI reference: 100% = 1:1 physical pixels (divided by DPR capped at 2)
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const nativeCssW = natW / dpr;

    // Ensure progressive zoom even on smaller images while honoring exact Lightroom 50/100/150% on camera originals
    const minMultiplier = zoomLevel === 50 ? 1.55 : zoomLevel === 100 ? 2.4 : 3.35;
    const targetW = Math.max(fitW * minMultiplier, nativeCssW * (zoomLevel / 100));
    const targetH = targetW / aspect;

    return { width: targetW, height: targetH };
  }, [currentPhoto, originalNaturalSize, stageSize.h, stageSize.w, zoomLevel]);

  const clampPan = useCallback(
    (nextX: number, nextY: number, dims?: { width: number; height: number } | null) => {
      const targetDims = dims ?? zoomedDimensions;
      if (!targetDims) return { x: 0, y: 0 };
      const maxPanX = Math.max(0, (targetDims.width - stageSize.w) * 0.5 + 24);
      const maxPanY = Math.max(0, (targetDims.height - stageSize.h) * 0.5 + 24);
      return {
        x: Math.max(-maxPanX, Math.min(maxPanX, nextX)),
        y: Math.max(-maxPanY, Math.min(maxPanY, nextY)),
      };
    },
    [stageSize.h, stageSize.w, zoomedDimensions]
  );

  // Keep pan clamped when switching zoom level or resizing window
  useEffect(() => {
    if (!zoomedDimensions) return;
    setPan((prev) => clampPan(prev.x, prev.y, zoomedDimensions));
  }, [clampPan, zoomedDimensions]);

  const exitZoom = useCallback(() => {
    setZoomLevel(null);
    setPan({ x: 0, y: 0 });
    setOriginalLoaded(false);
    setOriginalError(false);
    setIsDragging(false);
    dragRef.current = null;
  }, []);

  const selectZoomLevel = useCallback(
    (level: ZoomLevel) => {
      playUiSoundEffect('feedback-step');
      if (zoomLevel === null) {
        setPan({ x: 0, y: 0 });
        setOriginalLoaded(false);
        setOriginalError(false);
      } else if (zoomLevel !== level) {
        // Scale current pan proportionally so the inspected spot stays centered like Lightroom
        const ratio = level / zoomLevel;
        setPan((prev) => ({ x: prev.x * ratio, y: prev.y * ratio }));
      }
      setZoomLevel(level);
    },
    [zoomLevel]
  );

  const toggleZoomMode = useCallback(() => {
    if (zoomLevel !== null) {
      playUiSoundEffect('accordion-close');
      exitZoom();
    } else {
      selectZoomLevel(100);
    }
  }, [exitZoom, selectZoomLevel, zoomLevel]);

  const triggerShield = useCallback((_reason?: string) => {
    void _reason;
    setPrivacyShield(true);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText('').catch(() => {});
    }
  }, []);

  const goPrev = useCallback(() => {
    if (!isOpen || photos.length <= 1 || currentIndex === null) return;
    const prevIdx = (currentIndex - 1 + photos.length) % photos.length;
    exitZoom();
    setOriginalNaturalSize(null);
    playUiSoundEffect('feedback-step');
    onNavigate(prevIdx);
  }, [currentIndex, exitZoom, isOpen, onNavigate, photos.length]);

  const goNext = useCallback(() => {
    if (!isOpen || photos.length <= 1 || currentIndex === null) return;
    const nextIdx = (currentIndex + 1) % photos.length;
    exitZoom();
    setOriginalNaturalSize(null);
    playUiSoundEffect('feedback-step');
    onNavigate(nextIdx);
  }, [currentIndex, exitZoom, isOpen, onNavigate, photos.length]);

  // Reset shield & zoom whenever lightbox closes or photo changes
  useEffect(() => {
    if (!isOpen) {
      setPrivacyShield(false);
      exitZoom();
      setOriginalNaturalSize(null);
    }
  }, [exitZoom, isOpen]);

  useEffect(() => {
    exitZoom();
    setOriginalNaturalSize(null);
  }, [currentPhoto?.id, exitZoom]);

  // Keyboard navigation + Zoom shortcuts + Anti-print protection
  useEffect(() => {
    if (!isOpen || !currentPhoto) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = (e.key || '').toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isSaveOrPrint = (e.ctrlKey || e.metaKey) && (key === 'p' || key === 's' || key === 'u');
      const isMacScreenshot =
        e.metaKey && e.shiftKey && (key === '3' || key === '4' || key === '5' || key === 's');
      const isWinSnip = e.metaKey && e.shiftKey && key === 's';
      const isDevTools = e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'i');

      if (isPrintScreen || isSaveOrPrint || isMacScreenshot || isWinSnip || isDevTools) {
        e.preventDefault();
        e.stopPropagation();
        triggerShield('Captura de tela, impressão ou salvamento bloqueados nas prévias Galantis.');
        return;
      }

      if (privacyShield) {
        if (e.key === 'Escape') {
          onClose();
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (zoomLevel !== null) {
          playUiSoundEffect('accordion-close');
          exitZoom();
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft' && zoomLevel === null) {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight' && zoomLevel === null) {
        e.preventDefault();
        goNext();
      } else if (e.key === ' ') {
        e.preventDefault();
        onToggleSelect(currentPhoto.id);
      } else if (key === 'z') {
        e.preventDefault();
        toggleZoomMode();
      } else if (key === '1') {
        e.preventDefault();
        selectZoomLevel(50);
      } else if (key === '2') {
        e.preventDefault();
        selectZoomLevel(100);
      } else if (key === '3') {
        e.preventDefault();
        selectZoomLevel(150);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        triggerShield('Tecla PrintScreen detectada. A prévia foi protegida automaticamente.');
      }
    };

    const handleWindowBlur = () => {
      triggerShield('A janela perdeu o foco. Por segurança, a prévia foi ocultada.');
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        triggerShield('Aba em segundo plano. Prévia protegida contra captura.');
      }
    };

    const handleBeforePrint = () => {
      triggerShield('Impressão bloqueada para prévias com marca d’água.');
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', handleKeyUp, { capture: true });
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('beforeprint', handleBeforePrint);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', handleKeyUp, { capture: true });
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('beforeprint', handleBeforePrint);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    currentPhoto,
    exitZoom,
    goNext,
    goPrev,
    isOpen,
    onClose,
    onToggleSelect,
    privacyShield,
    selectZoomLevel,
    toggleZoomMode,
    triggerShield,
    zoomLevel,
  ]);

  if (!isOpen || !currentPhoto || currentIndex === null) return null;

  const isSelected = selectedIds.has(currentPhoto.id);
  const similarity = similarityByPhotoId?.[currentPhoto.id];

  // Touch swipe navigation ONLY when NOT zoomed (when zoomed, touch drags/pans the photo)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (isZoomed || e.touches.length !== 1) return;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (isZoomed || touchStartXRef.current === null || touchStartYRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    const dx = endX - touchStartXRef.current;
    const dy = endY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;

    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx > 0) {
        goPrev();
      } else {
        goNext();
      }
    }
  };

  // Pointer drag pan while zoomed (works smoothly on both desktop mouse and mobile touch)
  const handleZoomPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isZoomed) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
    };
    setIsDragging(true);
  };

  const handleZoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const nextX = drag.originPanX + (e.clientX - drag.startX);
    const nextY = drag.originPanY + (e.clientY - drag.startY);
    setPan(clampPan(nextX, nextY));
  };

  const handleZoomPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
      dragRef.current = null;
      setIsDragging(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Visualizador de foto protegida"
      className="fotolink-anti-print fixed inset-0 z-50 bg-black/96 backdrop-blur-xl flex flex-col select-none"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top Bar */}
      <div className="relative z-30 flex items-center justify-between gap-2 px-4 sm:px-8 py-3.5 border-b border-white/10 bg-black/75 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[12px] uppercase tracking-[0.24em] text-white/75 font-medium shrink-0">
            {currentIndex + 1} / {photos.length}
          </span>
          {typeof similarity === 'number' && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/12 border border-white/20 text-[10.5px] uppercase tracking-[0.16em] text-white shrink-0">
              {similarity}% você
            </span>
          )}
          <span className="hidden md:inline text-[12px] text-white/40 truncate">
            {currentPhoto.originalName}
          </span>
        </div>

        {/* Center/Right Controls: Lightroom Zoom Selector + Cart + Close */}
        <div className="flex items-center gap-2">
          {/* Desktop inline Zoom Bar */}
          <div className="hidden sm:flex items-center gap-1 p-1 rounded-full border border-white/18 bg-white/[0.06]">
            <button
              type="button"
              onClick={toggleZoomMode}
              title={isZoomed ? 'Sair do modo Zoom (Esc)' : 'Ativar Zoom em Alta Nitidez (Z)'}
              className={`h-7 px-3 rounded-full text-[10.5px] font-semibold uppercase tracking-[0.16em] inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                isZoomed
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-300/40'
                  : 'text-white/85 hover:bg-white/12'
              }`}
            >
              {isZoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
              <span>{isZoomed ? 'Sair' : 'Zoom'}</span>
            </button>

            {ZOOM_LEVELS.map((lvl) => {
              const active = zoomLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => selectZoomLevel(lvl)}
                  aria-pressed={active}
                  className={`h-7 px-2.5 rounded-full font-mono text-[11px] font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-white text-black shadow-sm'
                      : 'text-white/65 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {lvl}%
                </button>
              );
            })}
          </div>

          {selectedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCart();
              }}
              className="h-9 px-3.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-[11px] uppercase tracking-[0.18em] text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Carrinho ({selectedCount})</span>
              <span className="sm:hidden">{selectedCount}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar visualizador"
            className="w-9 h-9 rounded-full border border-white/18 bg-white/8 hover:bg-white/18 flex items-center justify-center text-white/85 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Protected Image Stage */}
      <div
        ref={stageRef}
        className={`relative flex-1 min-h-0 flex items-center justify-center overflow-hidden ${
          isZoomed ? 'p-0' : 'px-3 sm:px-16 py-4'
        }`}
        onClick={() => {
          if (!isZoomed) onClose();
        }}
      >
        {/* Previous Arrow (hidden during zoom so full screen is clean for inspection) */}
        {!isZoomed && photos.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Foto anterior"
            className="absolute left-3 sm:left-6 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full border border-white/20 bg-black/70 hover:bg-white hover:text-black backdrop-blur-md flex items-center justify-center text-white transition-all duration-300 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {!isZoomed ? (
          /* ==============================================================
             NORMAL FIT MODE: Low-res watermarked preview
             ============================================================== */
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              selectZoomLevel(100);
            }}
            className="relative max-w-full max-h-full flex items-center justify-center rounded-[14px] overflow-hidden border border-white/15 bg-[#09090b] shadow-[0_28px_90px_rgba(0,0,0,0.9)] cursor-zoom-in"
          >
            <img
              src={currentPhoto.previewUrl}
              alt={currentPhoto.originalName}
              draggable={false}
              className={`max-h-[calc(100vh-205px)] max-w-[calc(100vw-28px)] sm:max-w-[calc(100vw-160px)] w-auto h-auto object-contain pointer-events-none select-none transition-all duration-150 ${
                privacyShield ? 'blur-[40px] opacity-0' : 'blur-0 opacity-100'
              }`}
            />

            {/* Protective transparent shield + live diagonal GALANTIS watermark layer */}
            <div
              aria-hidden="true"
              className="absolute inset-0 z-10 pointer-events-auto overflow-hidden flex items-center justify-center"
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
            >
              <div className="w-[160%] h-[160%] -rotate-24 flex flex-col items-center justify-center gap-12 opacity-[0.17]">
                {[0, 1, 2, 3, 4].map((row) => (
                  <div
                    key={row}
                    className="flex items-center justify-center gap-14 whitespace-nowrap text-[14px] sm:text-[17px] uppercase tracking-[0.42em] text-white font-light"
                  >
                    <span>GALANTIS • PRÉVIA PROTEGIDA</span>
                    <span>GALANTIS • PRÉVIA PROTEGIDA</span>
                    <span>GALANTIS • PRÉVIA PROTEGIDA</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Selection corner indicator */}
            {isSelected && (
              <div className="absolute top-3.5 right-3.5 z-20 px-3 py-1.5 rounded-full bg-white text-black text-[10.5px] font-semibold uppercase tracking-[0.18em] flex items-center gap-1.5 shadow-lg">
                <Check className="w-3.5 h-3.5 stroke-[2.6]" />
                <span>Selecionada</span>
              </div>
            )}
          </div>
        ) : (
          /* ==============================================================
             LIGHTROOM ZOOM MODE (50% / 100% / 150%):
             Loads full-res ORIGINAL without baked watermark + screen-fixed
             subtle honeycomb ("colmeia") GALANTIS veil on top!
             ============================================================== */
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              playUiSoundEffect('accordion-close');
              exitZoom();
            }}
            onPointerDown={handleZoomPointerDown}
            onPointerMove={handleZoomPointerMove}
            onPointerUp={handleZoomPointerUp}
            onPointerCancel={handleZoomPointerUp}
            style={{ touchAction: 'none' }}
            className={`relative w-full h-full flex items-center justify-center overflow-hidden bg-[#050507] ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            {/* Panning & Zoomed High-Res Image Layer */}
            {zoomedDimensions && (
              <div
                style={{
                  width: `${zoomedDimensions.width}px`,
                  height: `${zoomedDimensions.height}px`,
                  transform: `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0px)`,
                }}
                className={`relative shrink-0 will-change-transform ${
                  isDragging ? '' : 'transition-[width,height] duration-200 ease-out'
                } ${privacyShield ? 'blur-[40px] opacity-0' : 'opacity-100'}`}
              >
                {/* Instant fallback placeholder while full-res original is downloading */}
                {(!originalLoaded || originalError) && (
                  <img
                    src={currentPhoto.previewUrl}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none opacity-85"
                  />
                )}

                {/* Full-Resolution ORIGINAL photo (mounted ONLY while Zoom is active!) */}
                {zoomOriginalUrl && !originalError && (
                  <img
                    key={zoomOriginalUrl}
                    src={zoomOriginalUrl}
                    alt={currentPhoto.originalName}
                    draggable={false}
                    decoding="async"
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setOriginalNaturalSize({
                          w: img.naturalWidth,
                          h: img.naturalHeight,
                        });
                      }
                      setOriginalLoaded(true);
                    }}
                    onError={() => {
                      setOriginalError(true);
                    }}
                    className={`relative z-10 w-full h-full object-contain pointer-events-none select-none transition-opacity duration-200 ${
                      originalLoaded ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                )}
              </div>
            )}

            {/* Screen-Fixed Subtle Honeycomb ("Colmeia") GALANTIS Watermark Veil */}
            {!privacyShield && <HoneycombScreenWatermark />}

            {/* Top Floating Zoom Inspection Status Pill */}
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/75 border border-white/18 backdrop-blur-md text-[10.5px] uppercase tracking-[0.16em] text-white/85 whitespace-nowrap shadow-lg">
              {!originalLoaded && !originalError ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-300" />
                  <span>Carregando original ({zoomLevel}%)...</span>
                </>
              ) : (
                <>
                  <Move className="w-3.5 h-3.5 text-emerald-300" />
                  <span>
                    Zoom {zoomLevel}% • Alta Nitidez • Arraste para explorar
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Next Arrow (hidden during zoom) */}
        {!isZoomed && photos.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Próxima foto"
            className="absolute right-3 sm:right-6 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full border border-white/20 bg-black/70 hover:bg-white hover:text-black backdrop-blur-md flex items-center justify-center text-white transition-all duration-300 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="relative z-30 px-4 sm:px-8 py-3.5 sm:py-4 border-t border-white/10 bg-black/80 backdrop-blur-md">
        <div className="max-w-4xl mx-auto flex flex-col gap-3">
          {/* Mobile Lightroom Zoom Bar (always thumb-accessible on phones) */}
          <div className="flex sm:hidden items-center justify-center gap-1.5 p-1 rounded-full border border-white/15 bg-white/[0.05]">
            <button
              type="button"
              onClick={toggleZoomMode}
              className={`h-8 px-3 rounded-full text-[10.5px] font-semibold uppercase tracking-[0.14em] inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                isZoomed
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-300/40'
                  : 'text-white/85 hover:bg-white/10'
              }`}
            >
              {isZoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
              <span>{isZoomed ? 'Sair' : 'Zoom'}</span>
            </button>

            {ZOOM_LEVELS.map((lvl) => {
              const active = zoomLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => selectZoomLevel(lvl)}
                  aria-pressed={active}
                  className={`flex-1 h-8 rounded-full font-mono text-[11.5px] font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-white text-black shadow-sm'
                      : 'text-white/65 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {lvl}%
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-[10px] uppercase tracking-[0.22em] text-white/45">
                Arquivo Original sem marca d’água
              </span>
              <span className="text-[17px] text-white font-medium">
                {formatCurrencyBRL(pricePerPhoto)}
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              {isZoomed && (
                <button
                  type="button"
                  onClick={() => {
                    playUiSoundEffect('accordion-close');
                    exitZoom();
                  }}
                  className="hidden sm:inline-flex h-11 px-5 rounded-full border border-amber-300/35 bg-amber-400/15 hover:bg-amber-400/25 text-amber-100 text-[11px] font-semibold uppercase tracking-[0.18em] items-center gap-2 transition-all cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                  <span>Sair do Zoom</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleSelect(currentPhoto.id)}
                className={`h-11 px-6 rounded-full text-[11.5px] font-medium uppercase tracking-[0.2em] flex items-center gap-2 transition-all duration-300 cursor-pointer ${
                  isSelected
                    ? 'bg-white text-black hover:bg-white/90'
                    : 'border border-white/30 bg-white/10 hover:bg-white hover:text-black text-white'
                }`}
              >
                {isSelected ? (
                  <>
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>Selecionada</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>Selecionar Foto</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Minimalist Anti-Print Fullscreen Shield */}
      {privacyShield && (
        <AntiPrintShieldOverlay
          onContinue={() => setPrivacyShield(false)}
          zIndexClass="z-50"
        />
      )}
    </div>
  );
}
