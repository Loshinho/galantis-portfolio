'use client';

import React, { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Expand,
  Images,
  Loader2,
  ScanFace,
  ShoppingBag,
  User,
  X,
} from 'lucide-react';
import GalantisHeader from '@/components/GalantisHeader';
import FotoLinkAuthModal from '@/components/fotolink/FotoLinkAuthModal';
import FaceSearchModal, { FaceSearchCompletePayload } from '@/components/fotolink/FaceSearchModal';
import PhotoLightbox from '@/components/fotolink/PhotoLightbox';
import CartDrawer from '@/components/fotolink/CartDrawer';
import DiscountPromoBanner from '@/components/fotolink/DiscountPromoBanner';
import AntiPrintShieldOverlay from '@/components/fotolink/AntiPrintShieldOverlay';
import PendingOrderWatcher from '@/components/fotolink/PendingOrderWatcher';
import {
  FotoLinkOrder,
  PublicEventSummary,
  PublicPhotoItem,
  SessionUser,
  calculatePhotoPricing,
  formatCurrencyBRL,
  formatEventDateBR,
} from '@/lib/fotolink-types';
import { FaceMatchResult, matchSelfieToPhotos } from '@/lib/fotolink-face';
import { playUiSoundEffect } from '@/lib/sound-effects';

type PrecisionMode = 'strict' | 'normal' | 'broad';

const PHOTOS_PER_PAGE = 48;

const PRECISION_THRESHOLDS: Record<PrecisionMode, { label: string; value: number }> = {
  strict: { label: 'Rigoroso', value: 0.48 },
  normal: { label: 'Normal', value: 0.54 },
  broad: { label: 'Abrangente', value: 0.60 },
};

function buildPaginationItems(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const items: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);

  if (start > 2) items.push('ellipsis');
  for (let p = start; p <= end; p++) {
    items.push(p);
  }
  if (end < totalPages - 1) items.push('ellipsis');
  items.push(totalPages);
  return items;
}

async function fetchPhotosByIds(
  eventId: string,
  ids: string[]
): Promise<PublicPhotoItem[]> {
  if (ids.length === 0) return [];
  const results: PublicPhotoItem[] = [];
  const batchSize = 100;
  for (let i = 0; i < ids.length; i += batchSize) {
    const chunk = ids.slice(i, i + batchSize);
    const res = await fetch(
      `/api/fotolink/events/${encodeURIComponent(eventId)}?ids=${encodeURIComponent(
        chunk.join(',')
      )}`,
      { cache: 'no-store' }
    );
    if (!res.ok) continue;
    const data = await res.json();
    if (Array.isArray(data?.photos)) {
      results.push(...data.photos);
    }
  }
  return results;
}

export default function FotoLinkEventGalleryPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = use(params);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const galleryTopRef = useRef<HTMLDivElement | null>(null);
  const [scrollY, setScrollY] = useState(0);

  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [faceModalOpen, setFaceModalOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);

  const [user, setUser] = useState<SessionUser | null>(null);
  const [orders, setOrders] = useState<FotoLinkOrder[]>([]);

  const [event, setEvent] = useState<PublicEventSummary | null>(null);
  const [pagePhotos, setPagePhotos] = useState<PublicPhotoItem[]>([]);
  const [photoCacheById, setPhotoCacheById] = useState<Record<string, PublicPhotoItem>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPhotosCount, setTotalPhotosCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Selected photo IDs (cart) persisted in localStorage per event
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [cartHydrated, setCartHydrated] = useState(false);

  // Lightbox index (into active lightbox photos list)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxPhotosOverride, setLightboxPhotosOverride] = useState<PublicPhotoItem[] | null>(
    null
  );

  // Free Client-Side Facial Recognition state
  const [selfieDescriptor, setSelfieDescriptor] = useState<number[] | null>(null);
  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState<string | null>(null);
  const [cachedDescriptors, setCachedDescriptors] = useState<Record<string, number[][]>>({});
  const [precisionMode, setPrecisionMode] = useState<PrecisionMode>('normal');
  const [faceFilterActive, setFaceFilterActive] = useState(false);

  // Page-level anti-print curtain
  const [pageShieldActive, setPageShieldActive] = useState(false);

  const cartStorageKey = `galantis_fotolink_cart_${eventId}`;
  const hasLoadedInitialEventRef = useRef(false);

  const mergePhotosIntoCache = useCallback((items: PublicPhotoItem[]) => {
    if (items.length === 0) return;
    setPhotoCacheById((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of items) {
        if (!next[item.id] || next[item.id].previewUrl !== item.previewUrl) {
          next[item.id] = item;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const fetchAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/fotolink/auth', { cache: 'no-store' });
      const data = await res.json();
      setUser(data?.user || null);
      setOrders(Array.isArray(data?.orders) ? data.orders : []);
    } catch {
      setUser(null);
      setOrders([]);
    }
  }, []);

  useEffect(() => {
    fetchAuth();
  }, [fetchAuth]);

  // Reset pagination when navigating to a different event
  useEffect(() => {
    hasLoadedInitialEventRef.current = false;
    setCurrentPage(1);
    setPhotoCacheById({});
    setPagePhotos([]);
    setLoading(true);
    setError(null);
  }, [eventId]);

  // Fetch paginated photos from server (48 per page)
  useEffect(() => {
    if (faceFilterActive) return;

    let mounted = true;
    if (hasLoadedInitialEventRef.current) {
      setPageLoading(true);
    } else {
      setLoading(true);
    }

    fetch(
      `/api/fotolink/events/${encodeURIComponent(
        eventId
      )}?page=${currentPage}&limit=${PHOTOS_PER_PAGE}`,
      { cache: 'no-store' }
    )
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Evento não encontrado.');
        if (!mounted) return;

        setEvent(data.event);
        const loadedPhotos: PublicPhotoItem[] = Array.isArray(data.photos) ? data.photos : [];
        setPagePhotos(loadedPhotos);
        mergePhotosIntoCache(loadedPhotos);

        const pagination = data.pagination;
        const nextTotalPhotos =
          typeof pagination?.totalPhotos === 'number'
            ? pagination.totalPhotos
            : typeof data.event?.photoCount === 'number'
              ? data.event.photoCount
              : loadedPhotos.length;
        const nextTotalPages =
          typeof pagination?.totalPages === 'number'
            ? Math.max(1, pagination.totalPages)
            : Math.max(1, Math.ceil(nextTotalPhotos / PHOTOS_PER_PAGE));

        setTotalPhotosCount(nextTotalPhotos);
        setTotalPages(nextTotalPages);
        if (typeof pagination?.page === 'number' && pagination.page !== currentPage) {
          setCurrentPage(pagination.page);
        }
        hasLoadedInitialEventRef.current = true;
      })
      .catch((err: unknown) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Erro ao carregar evento.');
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
          setPageLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [currentPage, eventId, faceFilterActive, mergePhotosIntoCache]);

  // Hydrate persisted cart selection across ALL pages via ?ids=...
  useEffect(() => {
    let mounted = true;
    setCartHydrated(false);

    (async () => {
      try {
        const raw = window.localStorage.getItem(cartStorageKey);
        if (!raw) {
          if (mounted) {
            setSelectedIds(new Set());
            setCartHydrated(true);
          }
          return;
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          if (mounted) setCartHydrated(true);
          return;
        }
        const savedIds = Array.from(
          new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0))
        );
        if (savedIds.length === 0) {
          if (mounted) {
            setSelectedIds(new Set());
            setCartHydrated(true);
          }
          return;
        }

        const hydrated = await fetchPhotosByIds(eventId, savedIds);
        if (!mounted) return;
        mergePhotosIntoCache(hydrated);
        const validSet = new Set(hydrated.map((p) => p.id));
        setSelectedIds(new Set(savedIds.filter((id) => validSet.has(id))));
      } catch {
        // ignore storage parse error
      } finally {
        if (mounted) setCartHydrated(true);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [cartStorageKey, eventId, mergePhotosIntoCache]);

  // Persist cart to localStorage
  useEffect(() => {
    if (!cartHydrated) return;
    try {
      window.localStorage.setItem(cartStorageKey, JSON.stringify(Array.from(selectedIds)));
    } catch {
      // ignore quota errors
    }
  }, [cartHydrated, cartStorageKey, selectedIds]);

  // Smooth scroll parallax inside container
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setScrollY(el.scrollTop));
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
    };
  }, []);

  // Global page-level anti-print / anti-save guard (outside lightbox too)
  useEffect(() => {
    const activatePageShield = () => {
      setPageShieldActive(true);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText('').catch(() => {});
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (lightboxIndex !== null) return; // Lightbox handles its own stricter shield
      const key = (e.key || '').toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isPrintOrSave = (e.ctrlKey || e.metaKey) && (key === 'p' || key === 's' || key === 'u');
      const isMacShot =
        e.metaKey && e.shiftKey && (key === '3' || key === '4' || key === '5' || key === 's');
      if (isPrintScreen || isPrintOrSave || isMacShot) {
        e.preventDefault();
        e.stopPropagation();
        activatePageShield();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (lightboxIndex !== null) return;
      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        activatePageShield();
      }
    };

    const onBeforePrint = () => {
      activatePageShield();
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    window.addEventListener('beforeprint', onBeforePrint);
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
      window.removeEventListener('beforeprint', onBeforePrint);
    };
  }, [lightboxIndex]);

  // Recompute facial matches instantly whenever precision mode changes
  const faceMatches: FaceMatchResult[] = useMemo(() => {
    if (!faceFilterActive || !selfieDescriptor) return [];
    const threshold = PRECISION_THRESHOLDS[precisionMode].value;
    return matchSelfieToPhotos(selfieDescriptor, cachedDescriptors, threshold);
  }, [cachedDescriptors, faceFilterActive, precisionMode, selfieDescriptor]);

  // Hydrate matched photo metadata across pages when facial filter is active
  useEffect(() => {
    if (!faceFilterActive || faceMatches.length === 0) return;
    const missingIds = faceMatches
      .map((m) => m.photoId)
      .filter((id) => !photoCacheById[id]);
    if (missingIds.length === 0) return;

    let cancelled = false;
    fetchPhotosByIds(eventId, missingIds)
      .then((hydrated) => {
        if (!cancelled) mergePhotosIntoCache(hydrated);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [eventId, faceFilterActive, faceMatches, mergePhotosIntoCache, photoCacheById]);

  const similarityByPhotoId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of faceMatches) {
      map[m.photoId] = m.similarityPercent;
    }
    return map;
  }, [faceMatches]);

  const allFaceMatchedPhotos = useMemo(() => {
    if (!faceFilterActive || !selfieDescriptor) return [];
    return faceMatches.map((match): PublicPhotoItem => {
      const cached = photoCacheById[match.photoId];
      if (cached) return cached;
      return {
        id: match.photoId,
        originalName: `Foto ${match.photoId.slice(-6).toUpperCase()}`,
        width: 0,
        height: 0,
        aspectRatio: 0.67,
        uploadedAt: '',
        hasFaceData: true,
        previewUrl: `/api/fotolink/media/preview/${encodeURIComponent(eventId)}/${encodeURIComponent(
          match.photoId
        )}`,
      };
    });
  }, [eventId, faceFilterActive, faceMatches, photoCacheById, selfieDescriptor]);

  const activeTotalCount =
    faceFilterActive && selfieDescriptor ? allFaceMatchedPhotos.length : totalPhotosCount;

  const activeTotalPages =
    faceFilterActive && selfieDescriptor
      ? Math.max(1, Math.ceil(allFaceMatchedPhotos.length / PHOTOS_PER_PAGE))
      : totalPages;

  const displayedPhotos = useMemo(() => {
    if (!faceFilterActive || !selfieDescriptor) return pagePhotos;
    const start = (currentPage - 1) * PHOTOS_PER_PAGE;
    return allFaceMatchedPhotos.slice(start, start + PHOTOS_PER_PAGE);
  }, [allFaceMatchedPhotos, currentPage, faceFilterActive, pagePhotos, selfieDescriptor]);

  const selectedPhotos = useMemo(() => {
    const ordered: PublicPhotoItem[] = [];
    selectedIds.forEach((id) => {
      const cached = photoCacheById[id];
      if (cached) {
        ordered.push(cached);
      } else {
        ordered.push({
          id,
          originalName: `Foto ${id.slice(-6).toUpperCase()}`,
          width: 0,
          height: 0,
          aspectRatio: 0.67,
          uploadedAt: '',
          hasFaceData: false,
          previewUrl: `/api/fotolink/media/preview/${encodeURIComponent(
            eventId
          )}/${encodeURIComponent(id)}`,
        });
      }
    });
    return ordered;
  }, [eventId, photoCacheById, selectedIds]);

  const pricing = useMemo(() => {
    if (!event) return null;
    return calculatePhotoPricing(selectedPhotos.length, event.pricePerPhoto, event.discountTiers);
  }, [event, selectedPhotos.length]);

  const toggleSelectPhoto = useCallback((photoId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) {
        next.delete(photoId);
        playUiSoundEffect('accordion-close');
      } else {
        next.add(photoId);
        playUiSoundEffect('accordion-open');
      }
      return next;
    });
  }, []);

  const handleSelectAllDisplayed = useCallback(() => {
    const source = faceFilterActive && selfieDescriptor ? allFaceMatchedPhotos : displayedPhotos;
    if (source.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      source.forEach((p) => next.add(p.id));
      return next;
    });
    playUiSoundEffect('accordion-open');
  }, [allFaceMatchedPhotos, displayedPhotos, faceFilterActive, selfieDescriptor]);

  const handleClearCart = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleChangePage = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(1, Math.min(activeTotalPages, nextPage));
      if (clamped === currentPage) return;
      playUiSoundEffect('feedback-step');
      setLightboxIndex(null);
      setLightboxPhotosOverride(null);
      setCurrentPage(clamped);

      if (galleryTopRef.current && scrollContainerRef.current) {
        const containerTop = scrollContainerRef.current.getBoundingClientRect().top;
        const targetTop = galleryTopRef.current.getBoundingClientRect().top;
        const offset = scrollContainerRef.current.scrollTop + (targetTop - containerTop) - 110;
        scrollContainerRef.current.scrollTo({
          top: Math.max(0, offset),
          behavior: 'smooth',
        });
      } else {
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [activeTotalPages, currentPage]
  );

  const handleFaceSearchComplete = useCallback((payload: FaceSearchCompletePayload) => {
    setSelfieDescriptor(payload.selfieDescriptor);
    setSelfiePreviewUrl(payload.selfiePreviewUrl);
    setCachedDescriptors(payload.allDescriptors);
    setFaceFilterActive(true);
    setCurrentPage(1);
    setLightboxIndex(null);
    setLightboxPhotosOverride(null);
  }, []);

  const handleClearFaceFilter = useCallback(() => {
    playUiSoundEffect('accordion-close');
    setFaceFilterActive(false);
    setCurrentPage(1);
    setLightboxIndex(null);
    setLightboxPhotosOverride(null);
  }, []);

  const handlePreviewPhotoById = useCallback(
    (photoId: string) => {
      const idx = displayedPhotos.findIndex((p) => p.id === photoId);
      if (idx >= 0) {
        setLightboxPhotosOverride(null);
        setLightboxIndex(idx);
        return;
      }
      // Photo is on another page (e.g. opened from CartDrawer) — preview directly from cart list
      const selectedIdx = selectedPhotos.findIndex((p) => p.id === photoId);
      if (selectedIdx >= 0) {
        setLightboxPhotosOverride(selectedPhotos);
        setLightboxIndex(selectedIdx);
      }
    },
    [displayedPhotos, selectedPhotos]
  );

  const rangeStart = activeTotalCount === 0 ? 0 : (currentPage - 1) * PHOTOS_PER_PAGE + 1;
  const rangeEnd = Math.min(activeTotalCount, currentPage * PHOTOS_PER_PAGE);
  const paginationItems = useMemo(
    () => buildPaginationItems(currentPage, activeTotalPages),
    [activeTotalPages, currentPage]
  );

  const heroParallaxY = Math.min(140, scrollY * 0.25);

  return (
    <main
      className="fotolink-anti-print relative w-screen h-screen overflow-hidden bg-[#050505] text-white select-none"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
    >
      {/* Shared Galantis Header */}
      <GalantisHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        currentPage="fotolink"
        rightSlot={
          <div className="pointer-events-auto flex items-center gap-2">
            {event && (
              <button
                type="button"
                onClick={() => {
                  playUiSoundEffect('accordion-open');
                  setCartOpen(true);
                }}
                aria-label="Abrir carrinho"
                className={`h-9 px-3.5 rounded-full border backdrop-blur-md text-[10.5px] uppercase tracking-[0.2em] flex items-center gap-1.5 transition-all cursor-pointer ${
                  selectedIds.size > 0
                    ? 'border-white bg-white text-black font-semibold'
                    : 'border-white/20 bg-black/55 hover:bg-white/12 text-white/90 hover:text-white'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>{selectedIds.size > 0 ? selectedIds.size : 'Carrinho'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                playUiSoundEffect('accordion-open');
                setAuthModalOpen(true);
              }}
              aria-label={user ? 'Minha conta' : 'Entrar no FotoLink'}
              className="h-9 px-3.5 rounded-full border border-white/20 bg-black/55 hover:bg-white/12 backdrop-blur-md text-[10.5px] uppercase tracking-[0.2em] text-white/90 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <User className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {user ? (user.role === 'admin' ? 'Conta' : 'Minhas Fotos') : 'Entrar'}
              </span>
            </button>
          </div>
        }
      />

      {/* Subtle spherical peripheral vignette matching Galantis aesthetic */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            'radial-gradient(ellipse 84% 82% at 50% 50%, rgba(0,0,0,0) 58%, rgba(0,0,0,0.42) 86%, rgba(0,0,0,0.78) 100%)',
        }}
      />

      {/* Scrollable Page Content */}
      <div
        ref={scrollContainerRef}
        className={`fixed inset-0 overflow-y-auto overflow-x-hidden transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          menuOpen ? 'scale-[0.95] blur-[8px] opacity-35 pointer-events-none' : 'scale-100 blur-0 opacity-100'
        }`}
      >
        <div
          className={`pt-28 sm:pt-36 px-5 sm:px-8 md:px-12 max-w-7xl mx-auto ${
            selectedIds.size > 0 ? 'pb-40' : 'pb-24'
          }`}
        >
          {/* Minimalist Arrow-Only Back Button */}
          <Link
            href="/fotolink"
            onClick={() => playUiSoundEffect('accordion-close')}
            aria-label="Voltar aos eventos"
            title="Voltar aos eventos"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white hover:text-black text-white/80 transition-all duration-300 mb-4 sm:mb-5"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          {loading ? (
            <div className="flex flex-col gap-4">
              <div className="h-[104px] rounded-[18px] bg-white/[0.04] border border-white/10 animate-pulse" />
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <div
                    key={i}
                    className="aspect-[2/3] rounded-[16px] bg-white/[0.04] border border-white/10 animate-pulse"
                  />
                ))}
              </div>
            </div>
          ) : error || !event ? (
            <div className="rounded-[24px] border border-white/12 bg-white/[0.03] py-20 px-6 text-center">
              <p
                className="text-[30px] text-white/90"
                style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
              >
                {error || 'Evento não encontrado'}
              </p>
              <Link
                href="/fotolink"
                className="mt-6 inline-flex h-11 px-6 rounded-full bg-white text-black text-[11.5px] font-medium uppercase tracking-[0.2em] items-center"
              >
                Ver Eventos
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-4 sm:gap-6">
              {/* Compact Event Info Card (Category, Name, Price) */}
              <section className="relative rounded-[18px] overflow-hidden border border-white/12 bg-[#0b0b0e] shadow-[0_14px_40px_rgba(0,0,0,0.65)]">
                {event.coverUrl && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 will-change-transform"
                    style={{
                      transform: `translate3d(0, ${heroParallaxY * 0.35}px, 0) scale(1.06)`,
                    }}
                  >
                    <img
                      src={event.coverUrl}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover opacity-25 pointer-events-none select-none"
                    />
                  </div>
                )}

                <div
                  aria-hidden="true"
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(120deg, rgba(5,5,7,0.92) 0%, rgba(5,5,7,0.75) 55%, rgba(5,5,7,0.94) 100%)',
                  }}
                />

                <div className="relative z-10 px-4 py-3.5 sm:px-6 sm:py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1 text-[9.5px] text-white/45">
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[9px] uppercase tracking-[0.14em] text-white/55">
                        {event.category}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-2.5 h-2.5 opacity-70" />
                        {formatEventDateBR(event.date)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Images className="w-2.5 h-2.5 opacity-70" />
                        {totalPhotosCount} {totalPhotosCount === 1 ? 'foto' : 'fotos'}
                      </span>
                    </div>

                    <h1
                      className="text-[22px] sm:text-[30px] leading-[1.08] font-normal text-white tracking-[0.02em] truncate"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      {event.name}
                    </h1>
                  </div>

                  <div className="text-right shrink-0 pl-2 border-l border-white/10">
                    <p className="text-[9px] uppercase tracking-[0.18em] text-white/45">
                      Valor
                    </p>
                    <p className="text-[17px] sm:text-[21px] leading-tight text-white font-medium whitespace-nowrap">
                      {formatCurrencyBRL(event.pricePerPhoto)}
                      <span className="text-[10.5px] text-white/45 font-normal"> / foto</span>
                    </p>
                  </div>
                </div>
              </section>

              {/* Standalone Facial Recognition Button (Separated from Event Card) */}
              <div className="flex items-center">
                <button
                  type="button"
                  disabled={totalPhotosCount === 0}
                  onClick={() => {
                    playUiSoundEffect('accordion-open');
                    setFaceModalOpen(true);
                  }}
                  className="w-full sm:w-auto h-11 px-6 rounded-full bg-white text-black hover:bg-white/90 active:scale-[0.98] disabled:opacity-40 text-[11px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2.5 shadow-[0_10px_30px_rgba(255,255,255,0.16)] transition-all cursor-pointer"
                >
                  <ScanFace className="w-4 h-4" />
                  <span>
                    {faceFilterActive ? 'Trocar Selfie' : 'Reconhecimento Facial'}
                  </span>
                </button>
              </div>

              {/* Bold Animated-Gradient Progressive Discounts Banner */}
              {event.discountTiers.length > 0 && (
                <DiscountPromoBanner
                  tiers={event.discountTiers}
                  selectedCount={selectedPhotos.length}
                />
              )}

              {/* Active Facial Search Filter Bar OR Simple Tap Instruction */}
              <div ref={galleryTopRef} />
              {faceFilterActive && selfieDescriptor ? (
                <section className="rounded-[20px] border border-white/20 bg-white/[0.05] backdrop-blur-md p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    {selfiePreviewUrl && (
                      <img
                        src={selfiePreviewUrl}
                        alt="Sua selfie"
                        className="w-12 h-12 rounded-full object-cover border border-white/30 shrink-0"
                      />
                    )}
                    <div>
                      <span className="text-[10.5px] uppercase tracking-[0.22em] text-white/60">
                        Reconhecimento Facial Ativo
                      </span>
                      <p className="text-[15.5px] text-white font-medium mt-0.5">
                        {allFaceMatchedPhotos.length === 0
                          ? 'Nenhuma foto encontrada neste nível de precisão'
                          : `${allFaceMatchedPhotos.length} ${
                              allFaceMatchedPhotos.length === 1
                                ? 'foto encontrada'
                                : 'fotos encontradas'
                            } com você`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* Precision Toggle without rescanning */}
                    <div className="inline-flex items-center p-1 rounded-full border border-white/15 bg-black/50">
                      {(Object.keys(PRECISION_THRESHOLDS) as PrecisionMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            playUiSoundEffect('feedback-step');
                            setPrecisionMode(mode);
                            setCurrentPage(1);
                            setLightboxIndex(null);
                          }}
                          className={`h-8 px-3 rounded-full text-[10.5px] uppercase tracking-[0.16em] transition-all cursor-pointer ${
                            precisionMode === mode
                              ? 'bg-white text-black font-semibold'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          {PRECISION_THRESHOLDS[mode].label}
                        </button>
                      ))}
                    </div>

                    {allFaceMatchedPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={handleSelectAllDisplayed}
                        className="h-9 px-4 rounded-full border border-white/25 bg-white/10 hover:bg-white hover:text-black text-[11px] uppercase tracking-[0.18em] text-white flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>Selecionar todas</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleClearFaceFilter}
                      className="h-9 px-4 rounded-full border border-white/15 bg-black/40 hover:bg-white/10 text-[11px] uppercase tracking-[0.18em] text-white/75 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Ver todas ({totalPhotosCount})</span>
                    </button>
                  </div>
                </section>
              ) : (
                totalPhotosCount > 0 && (
                  <section className="px-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-white/55">
                    <p>
                      Toque em uma foto para ampliar em tela cheia ou clique no círculo para
                      adicionar ao carrinho.
                    </p>
                    {activeTotalPages > 1 && (
                      <span className="text-[11px] uppercase tracking-[0.16em] text-white/45">
                        Página {currentPage} de {activeTotalPages}
                      </span>
                    )}
                  </section>
                )
              )}

              {/* Photos Grid */}
              {totalPhotosCount === 0 ? (
                <div className="rounded-[22px] border border-dashed border-white/15 py-20 px-6 text-center text-white/50 text-[14.5px]">
                  Este evento ainda não possui fotos publicadas.
                </div>
              ) : displayedPhotos.length === 0 && faceFilterActive ? (
                <div className="rounded-[22px] border border-white/12 bg-white/[0.025] py-16 px-6 text-center">
                  <ScanFace className="w-9 h-9 text-white/35 mx-auto mb-3" />
                  <p
                    className="text-[26px] text-white/90"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    Nenhuma foto encontrada com essa precisão
                  </p>
                  <p className="mt-1.5 text-[13.5px] text-white/50 max-w-md mx-auto">
                    Experimente mudar o filtro acima para <strong className="text-white">Abrangente</strong>,
                    tirar outra selfie com boa luz ou visualizar a galeria completa.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                    {precisionMode !== 'broad' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPrecisionMode('broad');
                          setCurrentPage(1);
                        }}
                        className="h-10 px-5 rounded-full bg-white text-black text-[11px] font-semibold uppercase tracking-[0.2em] cursor-pointer"
                      >
                        Usar Modo Abrangente
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFaceModalOpen(true)}
                      className="h-10 px-5 rounded-full border border-white/25 bg-white/10 text-white text-[11px] uppercase tracking-[0.2em] cursor-pointer"
                    >
                      Nova Selfie
                    </button>
                    <button
                      type="button"
                      onClick={handleClearFaceFilter}
                      className="h-10 px-5 rounded-full border border-white/15 text-white/75 hover:text-white text-[11px] uppercase tracking-[0.2em] cursor-pointer"
                    >
                      Ver Todas as Fotos
                    </button>
                  </div>
                </div>
              ) : (
                <div className="relative flex flex-col gap-6">
                  {pageLoading && (
                    <div className="flex items-center justify-center gap-2 py-2 text-[11.5px] uppercase tracking-[0.18em] text-white/70">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Carregando página {currentPage}...</span>
                    </div>
                  )}

                  <div
                    className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-5 transition-opacity duration-300 ${
                      pageLoading ? 'opacity-45 pointer-events-none' : 'opacity-100'
                    }`}
                  >
                  {displayedPhotos.map((photo, idx) => {
                    const isSelected = selectedIds.has(photo.id);
                    const similarity = similarityByPhotoId[photo.id];

                    return (
                      <article
                        key={photo.id}
                        className={`group relative aspect-[2/3] rounded-[16px] overflow-hidden bg-[#0c0c10] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isSelected
                            ? 'ring-2 ring-white border border-white shadow-[0_16px_44px_rgba(255,255,255,0.14)] scale-[0.985]'
                            : 'border border-white/12 hover:border-white/35'
                        }`}
                      >
                        {/* Clickable Photo Area -> Opens Lightbox */}
                        <button
                          type="button"
                          onClick={() => {
                            playUiSoundEffect('feedback-step');
                            setLightboxPhotosOverride(null);
                            setLightboxIndex(idx);
                          }}
                          aria-label={`Ampliar foto ${rangeStart + idx}`}
                          className="relative w-full h-full block cursor-pointer focus:outline-none"
                        >
                          <img
                            src={photo.previewUrl}
                            alt={photo.originalName}
                            loading="lazy"
                            draggable={false}
                            className="w-full h-full object-cover pointer-events-none select-none transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]"
                          />

                          {/* Subtle Hover Gradient & Expand Hint */}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/35 opacity-70 group-hover:opacity-95 transition-opacity duration-300" />

                          <span className="absolute bottom-3 left-3 h-7 px-2.5 rounded-full bg-black/60 backdrop-blur-md border border-white/15 text-[10px] uppercase tracking-[0.18em] text-white/85 inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                            <Expand className="w-3 h-3" />
                            <span>Ver</span>
                          </span>
                        </button>

                        {/* Similarity Badge when Facial Search Active */}
                        {typeof similarity === 'number' && (
                          <span className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/20 text-[10px] uppercase tracking-[0.14em] text-white font-medium">
                            {similarity}%
                          </span>
                        )}

                        {/* Selection Checkbox Button (larger touch target for mobile) */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectPhoto(photo.id);
                          }}
                          aria-label={isSelected ? 'Remover seleção da foto' : 'Selecionar foto'}
                          aria-pressed={isSelected}
                          className={`absolute top-2.5 right-2.5 w-11 h-11 rounded-full flex items-center justify-center transition-all duration-300 active:scale-95 cursor-pointer ${
                            isSelected
                              ? 'bg-white text-black shadow-[0_6px_22px_rgba(255,255,255,0.5)] scale-105'
                              : 'bg-black/65 hover:bg-white/25 border-[1.5px] border-white/50 text-white backdrop-blur-md'
                          }`}
                        >
                          <Check
                            className={`w-5 h-5 transition-transform ${
                              isSelected ? 'stroke-[3] scale-100' : 'opacity-75 scale-90'
                            }`}
                          />
                        </button>

                        {/* Bottom Selected Pill */}
                        {isSelected && (
                          <div className="pointer-events-none absolute bottom-3 right-3 px-2.5 py-1 rounded-full bg-white text-black text-[9.5px] font-semibold uppercase tracking-[0.16em]">
                            No Carrinho
                          </div>
                        )}
                      </article>
                    );
                  })}
                  </div>

                  {/* Minimalist 48-per-page Pagination Controls */}
                  {activeTotalPages > 1 && (
                    <nav
                      aria-label="Paginação de fotos"
                      className="mt-2 pt-5 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4"
                    >
                      <p className="text-[12px] text-white/50">
                        Mostrando{' '}
                        <strong className="text-white/85 font-medium">
                          {rangeStart}–{rangeEnd}
                        </strong>{' '}
                        de <strong className="text-white/85 font-medium">{activeTotalCount}</strong>{' '}
                        fotos • Página {currentPage} de {activeTotalPages}
                      </p>

                      <div className="flex items-center gap-1.5 flex-wrap justify-center">
                        <button
                          type="button"
                          disabled={currentPage <= 1 || pageLoading}
                          onClick={() => handleChangePage(currentPage - 1)}
                          aria-label="Página anterior"
                          className="h-9 px-3 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/15 disabled:opacity-35 disabled:cursor-not-allowed text-[11px] uppercase tracking-[0.16em] text-white/85 inline-flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Anterior</span>
                        </button>

                        {paginationItems.map((item, index) =>
                          item === 'ellipsis' ? (
                            <span
                              key={`ellipsis-${index}`}
                              className="w-8 h-9 inline-flex items-center justify-center text-white/40 text-[12px]"
                            >
                              …
                            </span>
                          ) : (
                            <button
                              key={item}
                              type="button"
                              disabled={pageLoading}
                              onClick={() => handleChangePage(item)}
                              aria-label={`Ir para página ${item}`}
                              aria-current={item === currentPage ? 'page' : undefined}
                              className={`min-w-9 h-9 px-2.5 rounded-full text-[12px] font-medium transition-all cursor-pointer ${
                                item === currentPage
                                  ? 'bg-white text-black font-semibold shadow-[0_6px_18px_rgba(255,255,255,0.22)]'
                                  : 'border border-white/12 bg-white/[0.03] text-white/75 hover:bg-white/12 hover:text-white'
                              }`}
                            >
                              {item}
                            </button>
                          )
                        )}

                        <button
                          type="button"
                          disabled={currentPage >= activeTotalPages || pageLoading}
                          onClick={() => handleChangePage(currentPage + 1)}
                          aria-label="Próxima página"
                          className="h-9 px-3 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/15 disabled:opacity-35 disabled:cursor-not-allowed text-[11px] uppercase tracking-[0.16em] text-white/85 inline-flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <span className="hidden sm:inline">Próxima</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </nav>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Cart Bar when 1+ photos selected */}
      {event && pricing && selectedPhotos.length > 0 && !menuOpen && (
        <div className="fixed bottom-4 sm:bottom-6 inset-x-4 sm:inset-x-8 z-30 flex justify-center pointer-events-none">
          <div className="pointer-events-auto w-full max-w-3xl rounded-[22px] border border-white/22 bg-[#0b0b0f]/92 backdrop-blur-xl px-4 sm:px-6 py-3.5 shadow-[0_24px_70px_rgba(0,0,0,0.92)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3.5">
            {/* Selected Thumbnails Stack + Pricing Info */}
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="flex items-center -space-x-2.5 shrink-0">
                {selectedPhotos.slice(0, 3).map((p) => (
                  <div
                    key={p.id}
                    className="w-10 h-12 rounded-[8px] overflow-hidden border border-white/30 bg-black shadow-md"
                  >
                    <img
                      src={p.previewUrl}
                      alt=""
                      draggable={false}
                      className="w-full h-full object-cover pointer-events-none"
                    />
                  </div>
                ))}
                {selectedPhotos.length > 3 && (
                  <div className="w-10 h-12 rounded-[8px] border border-white/25 bg-white/12 backdrop-blur-md flex items-center justify-center text-[11px] font-medium text-white">
                    +{selectedPhotos.length - 3}
                  </div>
                )}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] sm:text-[14.5px] font-medium text-white">
                    {selectedPhotos.length}{' '}
                    {selectedPhotos.length === 1 ? 'foto selecionada' : 'fotos selecionadas'}
                  </span>
                  {pricing.discountPercent > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full fotolink-discount-badge-gradient border border-white/25 text-[10px] uppercase tracking-[0.12em] text-white font-bold">
                      {pricing.discountPercent}% OFF
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="text-[17px] sm:text-[19px] font-semibold text-white">
                    {formatCurrencyBRL(pricing.total)}
                  </span>
                  {pricing.discountAmount > 0 && (
                    <span className="text-[12px] text-white/45 line-through">
                      {formatCurrencyBRL(pricing.subtotal)}
                    </span>
                  )}
                  {pricing.nextTier && (
                    <span className="px-2.5 py-0.5 rounded-full fotolink-discount-badge-gradient border border-white/20 text-[10px] font-semibold text-white">
                      +{pricing.nextTier.minPhotos - pricing.photoCount} p/{' '}
                      {pricing.nextTier.discountPercent}% OFF
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Buy / Open Cart Conference CTA */}
            <button
              type="button"
              onClick={() => {
                playUiSoundEffect('accordion-open');
                setCartOpen(true);
              }}
              className="w-full sm:w-auto h-11 px-6 rounded-full bg-white text-black hover:bg-white/90 active:scale-[0.98] text-[11.5px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2 shrink-0 transition-all cursor-pointer"
            >
              <span>Comprar</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Free Facial Recognition Modal */}
      {event && (
        <FaceSearchModal
          open={faceModalOpen}
          eventId={event.id}
          photos={pagePhotos}
          cachedDescriptors={cachedDescriptors}
          threshold={PRECISION_THRESHOLDS[precisionMode].value}
          onClose={() => setFaceModalOpen(false)}
          onMatchesFound={handleFaceSearchComplete}
        />
      )}

      {/* Protected Individual Photo Lightbox */}
      {event && (
        <PhotoLightbox
          photos={lightboxPhotosOverride ?? displayedPhotos}
          currentIndex={lightboxIndex}
          selectedIds={selectedIds}
          similarityByPhotoId={faceFilterActive ? similarityByPhotoId : undefined}
          pricePerPhoto={event.pricePerPhoto}
          selectedCount={selectedIds.size}
          onClose={() => {
            setLightboxIndex(null);
            setLightboxPhotosOverride(null);
          }}
          onNavigate={(idx) => setLightboxIndex(idx)}
          onToggleSelect={toggleSelectPhoto}
          onOpenCart={() => setCartOpen(true)}
        />
      )}

      {/* Cart Conference & Checkout Drawer */}
      {event && (
        <CartDrawer
          open={cartOpen}
          event={event}
          selectedPhotos={selectedPhotos}
          user={user}
          onClose={() => setCartOpen(false)}
          onRemovePhoto={toggleSelectPhoto}
          onClearCart={handleClearCart}
          onPreviewPhoto={handlePreviewPhotoById}
          onAuthSuccess={async (loggedUser) => {
            setUser(loggedUser);
            await fetchAuth();
          }}
        />
      )}

      {/* Automatic Payment Confirmation & Redirect Watcher */}
      <PendingOrderWatcher onRefreshAuth={fetchAuth} />

      {/* Login / Account Modal */}
      <FotoLinkAuthModal
        open={authModalOpen}
        user={user}
        orders={orders}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={async (loggedUser) => {
          setUser(loggedUser);
          await fetchAuth();
        }}
        onLogout={() => {
          setUser(null);
          setOrders([]);
        }}
      />

      {/* Minimalist Page-Level Anti-Print Curtain */}
      {pageShieldActive && (
        <AntiPrintShieldOverlay
          onContinue={() => setPageShieldActive(false)}
          zIndexClass="z-[60]"
        />
      )}
    </main>
  );
}
