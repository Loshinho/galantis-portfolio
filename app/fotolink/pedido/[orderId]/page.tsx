'use client';

import React, { use, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Images,
  Loader2,
  Lock,
  Percent,
  RefreshCw,
  ShieldCheck,
  User,
  X,
  Pen
} from 'lucide-react';
import GalantisHeader from '@/components/GalantisHeader';
import FotoLinkAuthModal from '@/components/fotolink/FotoLinkAuthModal';
import PhotoEditor from '@/components/fotolink/PhotoEditor';
import { clearPendingOrderTracker } from '@/components/fotolink/PendingOrderWatcher';
import {
  FotoLinkOrder,
  SessionUser,
  formatBytes,
  formatCurrencyBRL,
  formatEventDateBR,
  formatFotoLinkPhone,
} from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';

interface PurchasedPhotoItem {
  id: string;
  originalName: string;
  width: number;
  height: number;
  aspectRatio: number;
  originalSizeBytes: number;
  previewUrl: string;
  originalUrl: string | null;
  downloadUrl: string | null;
}

export default function FotoLinkOrderPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = use(params);
  const searchParams = useSearchParams();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [user, setUser] = useState<SessionUser | null>(null);
  const [userOrders, setUserOrders] = useState<FotoLinkOrder[]>([]);

  const [order, setOrder] = useState<FotoLinkOrder | null>(null);
  const [eventDate, setEventDate] = useState<string | null>(null);
  const [eventCategory, setEventCategory] = useState<string | null>(null);
  const [eventDeleted, setEventDeleted] = useState(false);
  const [photos, setPhotos] = useState<PurchasedPhotoItem[]>([]);
  const [mpConfigured, setMpConfigured] = useState(false);

  const [loading, setLoading] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Individual & sequential all-without-ZIP downloads
  const [downloadingPhotoId, setDownloadingPhotoId] = useState<string | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(() => new Set());
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const batchCancelRef = useRef(false);

  // Clean full-resolution preview lightbox (for paid unlocked photos)
  const [cleanLightboxPhoto, setCleanLightboxPhoto] = useState<PurchasedPhotoItem | null>(null);

  // Editor state
  const [editingPhoto, setEditingPhoto] = useState<PurchasedPhotoItem | null>(null);

  const mpPaymentId =
    searchParams.get('payment_id') || searchParams.get('collection_id') || '';
  const mpReturnFlag = searchParams.get('mp') || '';

  const fetchAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/fotolink/auth', { cache: 'no-store' });
      const data = await res.json();
      setUser(data?.user || null);
      setUserOrders(Array.isArray(data?.orders) ? data.orders : []);
    } catch {
      setUser(null);
      setUserOrders([]);
    }
  }, []);

  const fetchOrder = useCallback(
    async (forceSync = false) => {
      try {
        const qs = new URLSearchParams();
        if (mpPaymentId) qs.set('payment_id', mpPaymentId);
        if (mpReturnFlag) qs.set('mp', mpReturnFlag);
        if (forceSync) qs.set('sync', '1');

        const url = `/api/fotolink/orders/${encodeURIComponent(orderId)}${
          qs.toString() ? `?${qs.toString()}` : ''
        }`;
        const res = await fetch(url, { cache: 'no-store' });
        const data = await res.json();

        if (res.status === 401) {
          setNeedsLogin(true);
          setOrder(null);
          setErrorMsg(null);
          return;
        }

        if (!res.ok) {
          setNeedsLogin(false);
          setErrorMsg(data?.error || 'Não foi possível carregar o pedido.');
          return;
        }

        setNeedsLogin(false);
        setErrorMsg(null);
        setOrder(data.order);
        setEventDate(data.eventDate || null);
        setEventCategory(data.eventCategory || null);
        setEventDeleted(Boolean(data.eventDeleted));
        setPhotos(Array.isArray(data.photos) ? data.photos : []);
        setMpConfigured(Boolean(data.mercadoPagoConfigured));
        if (data.order?.status === 'paid') {
          clearPendingOrderTracker();
        }
      } catch {
        setErrorMsg('Erro de conexão ao consultar o pedido.');
      } finally {
        setLoading(false);
      }
    },
    [mpPaymentId, mpReturnFlag, orderId]
  );

  useEffect(() => {
    fetchAuth();
    fetchOrder(true);
  }, [fetchAuth, fetchOrder]);

  // Fast real-time polling + instant check on bank app return while waiting for Pix/Card approval
  useEffect(() => {
    if (!order || order.status !== 'pending' || !mpConfigured) return;
    let polls = 0;
    const interval = setInterval(() => {
      polls += 1;
      if (polls > 120) {
        clearInterval(interval);
        return;
      }
      fetchOrder(true);
    }, 2500);

    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        fetchOrder(true);
      }
    };
    window.addEventListener('focus', onReturn);
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [fetchOrder, mpConfigured, order]);

  const handleManualVerify = async () => {
    if (!order) return;
    setVerifying(true);
    try {
      const res = await fetch(`/api/fotolink/orders/${encodeURIComponent(order.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: mpConfigured ? 'verify' : 'confirm_demo',
          paymentId: mpPaymentId || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.order) {
        setOrder(data.order);
        if (Array.isArray(data.photos)) setPhotos(data.photos);
        if (data.order.status === 'paid') {
          playUiSoundEffect('accordion-open');
          await fetchAuth();
        }
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleRetryMercadoPago = async () => {
    if (!order) return;
    setVerifying(true);
    try {
      const res = await fetch(`/api/fotolink/orders/${encodeURIComponent(order.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry_mercadopago' }),
      });
      const data = await res.json();
      if (res.ok && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      }
    } finally {
      setVerifying(false);
    }
  };

  /**
   * Triggers a genuine original-file download (never ZIP) preserving the original filename.
   */
  const downloadSingleOriginal = useCallback(async (photo: PurchasedPhotoItem) => {
    if (!photo.downloadUrl) return false;
    try {
      const res = await fetch(photo.downloadUrl, { cache: 'no-store' });
      if (!res.ok) return false;
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = photo.originalName || `${photo.id}.jpg`;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
      setDownloadedIds((prev) => {
        const next = new Set(prev);
        next.add(photo.id);
        return next;
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleDownloadOne = async (photo: PurchasedPhotoItem) => {
    if (downloadingPhotoId || batchDownloading) return;
    setDownloadingPhotoId(photo.id);
    playUiSoundEffect('feedback-step');
    await downloadSingleOriginal(photo);
    setDownloadingPhotoId(null);
  };

  /**
   * Downloads EVERY purchased photo in its original uncompressed format, sequentially,
   * strictly WITHOUT creating or packaging any ZIP file.
   */
  const handleDownloadAllWithoutZip = async () => {
    const downloadable = photos.filter((p) => Boolean(p.downloadUrl));
    if (downloadable.length === 0 || batchDownloading) return;

    playUiSoundEffect('accordion-open');
    batchCancelRef.current = false;
    setBatchDownloading(true);
    setBatchProgress({ current: 0, total: downloadable.length });

    for (let i = 0; i < downloadable.length; i++) {
      if (batchCancelRef.current) break;
      const item = downloadable[i];
      setBatchProgress({ current: i + 1, total: downloadable.length });
      setDownloadingPhotoId(item.id);
      await downloadSingleOriginal(item);
      setDownloadingPhotoId(null);

      // Gentle spacing so the browser downloads each original image cleanly without dropping files
      if (i < downloadable.length - 1 && !batchCancelRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 420));
      }
    }

    setBatchDownloading(false);
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#050505] text-white select-none">
      <GalantisHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        currentPage="fotolink"
        rightSlot={
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playUiSoundEffect('accordion-open');
                setAuthModalOpen(true);
              }}
              className="h-9 px-3.5 rounded-full border border-white/20 bg-black/55 hover:bg-white/12 backdrop-blur-md text-[10.5px] uppercase tracking-[0.2em] text-white/90 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <User className="w-3.5 h-3.5" />
              <span>{user ? 'Minhas Fotos' : 'Entrar'}</span>
            </button>
          </div>
        }
      />

      {/* Ambient vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            'radial-gradient(ellipse 84% 82% at 50% 50%, rgba(0,0,0,0) 58%, rgba(0,0,0,0.45) 86%, rgba(0,0,0,0.8) 100%)',
        }}
      />

      <div
        ref={scrollContainerRef}
        className={`fixed inset-0 overflow-y-auto overflow-x-hidden pt-28 sm:pt-36 pb-24 px-5 sm:px-8 md:px-12 transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          menuOpen ? 'scale-[0.95] blur-[8px] opacity-35 pointer-events-none' : 'scale-100 blur-0 opacity-100'
        }`}
      >
        <div className="max-w-6xl mx-auto">
          <Link
            href="/fotolink"
            onClick={() => playUiSoundEffect('accordion-close')}
            aria-label="Voltar aos eventos"
            title="Voltar aos eventos"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white hover:text-black text-white/80 transition-all duration-300 mb-6"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>

          {loading ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-white/50">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-[14px]">Carregando seu pedido...</p>
            </div>
          ) : needsLogin ? (
            <div className="rounded-[26px] border border-white/14 bg-white/[0.03] py-16 px-6 text-center max-w-xl mx-auto">
              <div className="w-14 h-14 rounded-full border border-white/20 bg-white/[0.05] flex items-center justify-center mx-auto mb-5 text-white">
                <Lock className="w-6 h-6" />
              </div>
              <h1
                className="text-[32px] sm:text-[38px] font-normal text-white"
                style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
              >
                Acesse Sua Conta
              </h1>
              <p className="mt-2 text-[14px] text-white/55 max-w-md mx-auto leading-relaxed">
                Entre com o telefone e a senha usados na compra para visualizar e baixar suas fotos
                originais em alta resolução.
              </p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="mt-7 h-12 px-8 rounded-full bg-white text-black hover:bg-white/90 text-[12px] font-semibold uppercase tracking-[0.2em] transition-all cursor-pointer"
              >
                Entrar com Telefone e Senha
              </button>
            </div>
          ) : errorMsg || !order ? (
            <div className="rounded-[24px] border border-white/12 bg-white/[0.03] py-16 px-6 text-center">
              <p
                className="text-[28px] text-white/90"
                style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
              >
                {errorMsg || 'Pedido não encontrado'}
              </p>
              <Link
                href="/fotolink"
                className="mt-6 inline-flex h-11 px-6 rounded-full bg-white text-black text-[11.5px] font-semibold uppercase tracking-[0.2em] items-center"
              >
                Ir para Eventos
              </Link>
            </div>
          ) : (
            <div className="flex flex-col gap-8">
              {/* Order Summary Hero Card */}
              <section className="rounded-[26px] border border-white/14 bg-white/[0.03] p-6 sm:p-8 md:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-7">
                <div className="max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2.5 mb-3.5">
                    {order.status === 'paid' ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[10.5px] uppercase tracking-[0.2em] text-emerald-300 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Pagamento Aprovado • Liberado
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/35 text-[10.5px] uppercase tracking-[0.2em] text-amber-200 font-medium">
                        <Clock className="w-3.5 h-3.5" />
                        Aguardando Confirmação do Pagamento
                      </span>
                    )}

                    {eventCategory && (
                      <span className="px-3 py-1 rounded-full border border-white/15 text-[10.5px] uppercase tracking-[0.2em] text-white/75">
                        {eventCategory}
                      </span>
                    )}

                    {eventDate && (
                      <span className="inline-flex items-center gap-1.5 text-[12px] text-white/55">
                        <Calendar className="w-3.5 h-3.5" />
                        {formatEventDateBR(eventDate)}
                      </span>
                    )}
                  </div>

                  <h1
                    className="text-[36px] sm:text-[50px] leading-[1.04] font-normal text-white tracking-[0.03em]"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    {order.eventName}
                  </h1>

                  <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12.5px] text-white/55">
                    <span>Pedido #{order.id.slice(-8).toUpperCase()}</span>
                    <span>Conta: {formatFotoLinkPhone(order.userPhone)}</span>
                    <span className="inline-flex items-center gap-1">
                      <Images className="w-3.5 h-3.5" />
                      {order.photoIds.length}{' '}
                      {order.photoIds.length === 1 ? 'foto comprada' : 'fotos compradas'}
                    </span>
                  </div>
                </div>

                {/* Paid Breakdown */}
                <div className="rounded-[18px] border border-white/12 bg-black/50 p-5 min-w-[260px] flex flex-col gap-2 text-[13px]">
                  <div className="flex items-center justify-between text-white/60">
                    <span>
                      {order.photoIds.length} × {formatCurrencyBRL(order.unitPrice)}
                    </span>
                    <span>{formatCurrencyBRL(order.subtotal)}</span>
                  </div>

                  {order.discountAmount > 0 && (
                    <div className="flex items-center justify-between text-emerald-300">
                      <span className="inline-flex items-center gap-1">
                        <Percent className="w-3.5 h-3.5" />
                        Desconto ({order.discountPercent}% OFF)
                      </span>
                      <span>- {formatCurrencyBRL(order.discountAmount)}</span>
                    </div>
                  )}

                  <div className="pt-2 mt-1 border-t border-white/12 flex items-baseline justify-between">
                    <span className="text-[11px] uppercase tracking-[0.2em] text-white/55">
                      {order.status === 'paid' ? 'Total Pago' : 'Total do Pedido'}
                    </span>
                    <span
                      className="text-[28px] leading-none text-white"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      {formatCurrencyBRL(order.total)}
                    </span>
                  </div>
                </div>
              </section>

              {/* Pending Payment Actions */}
              {order.status !== 'paid' ? (
                <section className="rounded-[22px] border border-amber-400/25 bg-amber-500/[0.06] p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
                  <div>
                    <h2
                      className="text-[26px] text-white font-normal"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      {mpConfigured
                        ? 'Aguardando aprovação do Mercado Pago'
                        : 'Pagamento pendente (Modo Teste Local)'}
                    </h2>
                    <p className="mt-1.5 text-[13.5px] text-white/65 max-w-xl leading-relaxed">
                      {mpConfigured
                        ? 'Se você acabou de pagar via Pix ou cartão no Mercado Pago, a liberação acontece em poucos segundos. Clique em atualizar ou finalize o pagamento.'
                        : 'O token do Mercado Pago ainda não foi configurado no servidor. Clique ao lado para simular a aprovação e liberar suas fotos originais.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={handleManualVerify}
                      className="h-11 px-5 rounded-full bg-white text-black hover:bg-white/90 disabled:opacity-50 text-[11.5px] font-semibold uppercase tracking-[0.18em] flex items-center gap-2 cursor-pointer"
                    >
                      {verifying ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      <span>
                        {mpConfigured ? 'Atualizar Status' : 'Confirmar Pagamento (Teste)'}
                      </span>
                    </button>

                    {mpConfigured && (
                      <button
                        type="button"
                        disabled={verifying}
                        onClick={handleRetryMercadoPago}
                        className="h-11 px-5 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-[11.5px] uppercase tracking-[0.18em] text-white flex items-center gap-2 cursor-pointer"
                      >
                        <span>Abrir Mercado Pago</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </section>
              ) : (
                /* PAID: DOWNLOAD ALL ORIGINAL PHOTOS WITHOUT ZIP */
                <>
                  <section className="rounded-[22px] border border-white/18 bg-white/[0.04] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-full border border-emerald-400/35 bg-emerald-500/15 flex items-center justify-center shrink-0 text-emerald-300">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-[15px] text-white font-medium">
                          Arquivos Originais em Alta Resolução Liberados
                        </p>
                        <p className="text-[12.5px] text-white/55 mt-0.5">
                          Baixe cada foto individualmente ou todas juntas em formato original e sem
                          marca d’água.
                        </p>
                      </div>
                    </div>

                    {photos.length > 0 && (
                      <div className="flex items-center gap-2.5 shrink-0">
                        {batchDownloading ? (
                          <button
                            type="button"
                            onClick={() => {
                              batchCancelRef.current = true;
                            }}
                            className="h-12 px-5 rounded-full border border-white/25 bg-white/10 text-white text-[11.5px] uppercase tracking-[0.18em] flex items-center gap-2.5 cursor-pointer"
                          >
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>
                              Baixando {batchProgress.current}/{batchProgress.total}... (Parar)
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleDownloadAllWithoutZip}
                            className="w-full sm:w-auto h-12 px-6 rounded-full bg-white text-black hover:bg-white/90 active:scale-[0.98] text-[11.5px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2 shadow-[0_12px_36px_rgba(255,255,255,0.16)] transition-all cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                            <span>
                              Baixar Todas ({photos.length}{' '}
                              {photos.length === 1 ? 'foto' : 'fotos'})
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                  </section>

                  {eventDeleted || photos.length === 0 ? (
                    <div className="rounded-[20px] border border-white/12 bg-white/[0.025] py-14 px-6 text-center text-white/55 text-[14px]">
                      Os arquivos originais deste evento não estão mais armazenados no servidor.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                      {photos.map((photo, idx) => {
                        const isDownloading = downloadingPhotoId === photo.id;
                        const isDone = downloadedIds.has(photo.id);

                        return (
                          <article
                            key={photo.id}
                            className="rounded-[18px] overflow-hidden border border-white/14 bg-[#0c0c10] flex flex-col shadow-[0_20px_54px_rgba(0,0,0,0.75)]"
                          >
                            {/* Clean Original Image (NO watermark!) */}
                            <button
                              type="button"
                              onClick={() => {
                                playUiSoundEffect('feedback-step');
                                setCleanLightboxPhoto(photo);
                              }}
                              className="relative aspect-[2/3] w-full bg-black overflow-hidden group cursor-pointer"
                            >
                              <img
                                src={photo.originalUrl || photo.previewUrl}
                                alt={photo.originalName}
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
                              />
                              <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-[10px] uppercase tracking-[0.18em] text-white/85">
                                #{String(idx + 1).padStart(2, '0')} • Original
                              </span>
                            </button>

                            {/* File Info + Individual Download Button */}
                            <div className="p-4 flex flex-col gap-3">
                              <div className="min-w-0">
                                <p className="text-[13.5px] text-white font-medium truncate">
                                  {photo.originalName}
                                </p>
                                <p className="text-[11.5px] text-white/45 mt-0.5">
                                  {photo.width > 0 && photo.height > 0
                                    ? `${photo.width} × ${photo.height} px • `
                                    : ''}
                                  {formatBytes(photo.originalSizeBytes)}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 w-full">
                                <button
                                  type="button"
                                  disabled={isDownloading || batchDownloading}
                                  onClick={() => handleDownloadOne(photo)}
                                  className={`flex-1 h-11 rounded-[12px] text-[11.5px] font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                                    isDone
                                      ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30'
                                      : 'bg-white text-black hover:bg-white/90 disabled:opacity-50'
                                  }`}
                                >
                                  {isDownloading ? (
                                    <>
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                      <span className="truncate">Baixando...</span>
                                    </>
                                  ) : isDone ? (
                                    <>
                                      <Check className="w-4 h-4" />
                                      <span className="truncate">Novamente</span>
                                    </>
                                  ) : (
                                    <>
                                      <Download className="w-4 h-4 shrink-0" />
                                      <span className="truncate">Baixar Original</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  disabled={isDownloading || batchDownloading}
                                  onClick={() => setEditingPhoto(photo)}
                                  className="w-[48px] shrink-0 h-11 rounded-[12px] border border-white/20 bg-transparent text-white flex items-center justify-center hover:bg-white/10 transition-colors cursor-pointer"
                                  title="Editar Magicamente"
                                >
                                  <Pen className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Clean Fullscreen Viewer for Unlocked Original Photo */}
      {cleanLightboxPhoto && cleanLightboxPhoto.originalUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/95 backdrop-blur-xl flex flex-col p-4 sm:p-6"
          onClick={() => setCleanLightboxPhoto(null)}
        >
          <div className="flex items-center justify-between gap-3 pb-4">
            <div className="min-w-0">
              <p className="text-[13.5px] text-white truncate">{cleanLightboxPhoto.originalName}</p>
              <p className="text-[11px] text-white/45">
                Original sem marca d’água • {formatBytes(cleanLightboxPhoto.originalSizeBytes)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCleanLightboxPhoto(null);
                  setEditingPhoto(cleanLightboxPhoto);
                }}
                className="h-9 px-4 rounded-full border border-white/20 bg-black text-white text-[11px] font-semibold uppercase tracking-[0.18em] flex items-center gap-1.5 cursor-pointer hover:bg-white/10"
              >
                <span>Editar</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDownloadOne(cleanLightboxPhoto);
                }}
                className="h-9 px-4 rounded-full bg-white text-black text-[11px] font-semibold uppercase tracking-[0.18em] flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Original</span>
              </button>
              <button
                type="button"
                onClick={() => setCleanLightboxPhoto(null)}
                aria-label="Fechar"
                className="w-9 h-9 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            className="flex-1 min-h-0 flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={cleanLightboxPhoto.originalUrl}
              alt={cleanLightboxPhoto.originalName}
              className="max-h-full max-w-full object-contain rounded-[12px]"
            />
          </div>
        </div>
      )}

      {/* Auth Modal */}
      <FotoLinkAuthModal
        open={authModalOpen}
        user={user}
        orders={userOrders}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={async (loggedUser) => {
          setUser(loggedUser);
          await fetchAuth();
          await fetchOrder(true);
        }}
        onLogout={() => {
          setUser(null);
          setUserOrders([]);
          setOrder(null);
          setNeedsLogin(true);
        }}
      />

      {/* Editor Modal */}
      {editingPhoto && editingPhoto.originalUrl && (
        <PhotoEditor
          photoUrl={editingPhoto.originalUrl}
          photoName={editingPhoto.originalName}
          onClose={() => setEditingPhoto(null)}
        />
      )}
    </main>
  );
}
