'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  ShoppingBag,
  X,
} from 'lucide-react';
import { PublicPhotoItem, formatCurrencyBRL } from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';
import AntiPrintShieldOverlay from './AntiPrintShieldOverlay';

interface PhotoLightboxProps {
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

export default function PhotoLightbox({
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
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const isOpen = currentIndex !== null && currentIndex >= 0 && currentIndex < photos.length;
  const currentPhoto = isOpen ? photos[currentIndex] : null;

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
    playUiSoundEffect('feedback-step');
    onNavigate(prevIdx);
  }, [currentIndex, isOpen, onNavigate, photos.length]);

  const goNext = useCallback(() => {
    if (!isOpen || photos.length <= 1 || currentIndex === null) return;
    const nextIdx = (currentIndex + 1) % photos.length;
    playUiSoundEffect('feedback-step');
    onNavigate(nextIdx);
  }, [currentIndex, isOpen, onNavigate, photos.length]);

  // Reset shield whenever opening a fresh photo
  useEffect(() => {
    if (!isOpen) {
      setPrivacyShield(false);
    }
  }, [isOpen]);

  // Keyboard navigation + Anti-print / anti-save / anti-focus-loss protection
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
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === ' ') {
        e.preventDefault();
        onToggleSelect(currentPhoto.id);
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
  }, [currentPhoto, goNext, goPrev, isOpen, onClose, onToggleSelect, privacyShield, triggerShield]);

  if (!isOpen || !currentPhoto || currentIndex === null) return null;

  const isSelected = selectedIds.has(currentPhoto.id);
  const similarity = similarityByPhotoId?.[currentPhoto.id];

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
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
      <div className="relative z-20 flex items-center justify-between px-4 sm:px-8 py-4 border-b border-white/10 bg-black/60 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-[12px] uppercase tracking-[0.24em] text-white/75 font-medium shrink-0">
            {currentIndex + 1} / {photos.length}
          </span>
          {typeof similarity === 'number' && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white/12 border border-white/20 text-[10.5px] uppercase tracking-[0.16em] text-white shrink-0">
              {similarity}% você
            </span>
          )}
          <span className="hidden sm:inline text-[12px] text-white/40 truncate">
            {currentPhoto.originalName}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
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
              <span>Carrinho ({selectedCount})</span>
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
        className="relative flex-1 min-h-0 flex items-center justify-center px-3 sm:px-16 py-4 overflow-hidden"
        onClick={onClose}
      >
        {/* Previous Arrow */}
        {photos.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            aria-label="Foto anterior"
            className="absolute left-3 sm:left-6 z-20 w-11 h-11 sm:w-12 sm:h-12 rounded-full border border-white/20 bg-black/70 hover:bg-white hover:text-black backdrop-blur-md flex items-center justify-center text-white transition-all duration-300 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {/* Image Wrapper with Anti-Print Watermark Overlay */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="relative max-w-full max-h-full flex items-center justify-center rounded-[14px] overflow-hidden border border-white/15 bg-[#09090b] shadow-[0_28px_90px_rgba(0,0,0,0.9)]"
        >
          <img
            src={currentPhoto.previewUrl}
            alt={currentPhoto.originalName}
            draggable={false}
            className={`max-h-[calc(100vh-195px)] max-w-[calc(100vw-28px)] sm:max-w-[calc(100vw-160px)] w-auto h-auto object-contain pointer-events-none select-none transition-all duration-150 ${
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

        {/* Next Arrow */}
        {photos.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            aria-label="Próxima foto"
            className="absolute right-3 sm:right-6 z-20 w-11 h-11 sm:w-12 sm:h-12 rounded-full border border-white/20 bg-black/70 hover:bg-white hover:text-black backdrop-blur-md flex items-center justify-center text-white transition-all duration-300 cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="relative z-20 px-4 sm:px-8 py-4 border-t border-white/10 bg-black/75 backdrop-blur-md">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase tracking-[0.22em] text-white/45">
              Arquivo Original sem marca d’água
            </span>
            <span className="text-[17px] text-white font-medium">
              {formatCurrencyBRL(pricePerPhoto)}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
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
