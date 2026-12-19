'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Aperture,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Percent,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  FotoLinkOrder,
  PublicEventSummary,
  PublicPhotoItem,
  SessionUser,
  calculatePhotoPricing,
  formatCurrencyBRL,
  formatFotoLinkPhone,
  normalizeBrazilPhone,
} from '@/lib/fotolink-types';
import {
  clearPendingOrderTracker,
  savePendingOrderTracker,
} from '@/components/fotolink/PendingOrderWatcher';
import { playUiSoundEffect } from '@/lib/sound-effects';

interface CartDrawerProps {
  open: boolean;
  event: PublicEventSummary;
  selectedPhotos: PublicPhotoItem[];
  user: SessionUser | null;
  onClose: () => void;
  onRemovePhoto: (photoId: string) => void;
  onClearCart: () => void;
  onPreviewPhoto: (photoId: string) => void;
  onAuthSuccess: (user: SessionUser) => void;
}

type DrawerStep = 'review' | 'checkout' | 'pix_pay' | 'demo_pay';

interface ActivePixPayment {
  order: FotoLinkOrder;
  paymentId: string;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string | null;
  expiresAt: string | null;
}

export default function CartDrawer({
  open,
  event,
  selectedPhotos,
  user,
  onClose,
  onRemovePhoto,
  onClearCart,
  onPreviewPhoto,
  onAuthSuccess,
}: CartDrawerProps) {
  const router = useRouter();

  const [step, setStep] = useState<DrawerStep>('review');
  const [paymentChoice, setPaymentChoice] = useState<'pix' | 'checkout_pro'>('pix');
  const [useDifferentAccount, setUseDifferentAccount] = useState(false);

  const [phoneDigits, setPhoneDigits] = useState('');
  const [phoneStatus, setPhoneStatus] = useState<'idle' | 'checking' | 'exists' | 'new'>('idle');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Instant on-site Mercado Pago Pix state
  const [activePix, setActivePix] = useState<ActivePixPayment | null>(null);
  const [pixCopied, setPixCopied] = useState(false);
  const [pixChecking, setPixChecking] = useState(false);
  const [pixApproved, setPixApproved] = useState(false);
  const pixRedirectedRef = useRef(false);

  // Local test-mode payment state (used only when MERCADOPAGO_ACCESS_TOKEN is not set yet)
  const [pendingDemoOrder, setPendingDemoOrder] = useState<FotoLinkOrder | null>(null);
  const [demoMethod, setDemoMethod] = useState<'pix' | 'card'>('pix');

  // Reset step cleanly whenever drawer closes
  useEffect(() => {
    if (!open) {
      setStep('review');
      setErrorMsg(null);
      setSubmitting(false);
      setUseDifferentAccount(false);
      setPendingDemoOrder(null);
      setActivePix(null);
      setPixCopied(false);
      setPixChecking(false);
      setPixApproved(false);
      pixRedirectedRef.current = false;
      setFullName('');
    }
  }, [open]);

  // Automatic real-time Pix payment confirmation polling + instant check when returning from bank app
  const verifyActivePix = useCallback(
    async (manual = false) => {
      if (!activePix || pixRedirectedRef.current) return;
      if (manual) setPixChecking(true);
      try {
        const qs = new URLSearchParams({
          sync: '1',
          payment_id: activePix.paymentId,
        });
        const res = await fetch(
          `/api/fotolink/orders/${encodeURIComponent(activePix.order.id)}?${qs.toString()}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data?.order?.status === 'paid' && !pixRedirectedRef.current) {
          pixRedirectedRef.current = true;
          clearPendingOrderTracker();
          setPixApproved(true);
          playUiSoundEffect('accordion-open');
          onClearCart();
          setTimeout(() => {
            onClose();
            router.push(`/fotolink/pedido/${encodeURIComponent(activePix.order.id)}`);
          }, 650);
        }
      } catch {
        // retry on next tick
      } finally {
        if (manual) setPixChecking(false);
      }
    },
    [activePix, onClearCart, onClose, router]
  );

  useEffect(() => {
    if (!open || step !== 'pix_pay' || !activePix || pixApproved) return;

    let ticks = 0;
    const interval = setInterval(() => {
      ticks += 1;
      if (ticks > 140) {
        clearInterval(interval);
        return;
      }
      verifyActivePix(false);
    }, 2500);

    const onReturn = () => {
      if (document.visibilityState === 'visible') {
        verifyActivePix(false);
      }
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [activePix, open, pixApproved, step, verifyActivePix]);

  // Lightweight live check whether phone number already has a FotoLink account
  useEffect(() => {
    if (step !== 'checkout') return;
    if (user && !useDifferentAccount) return;

    if (phoneDigits.length < 10) {
      setPhoneStatus('idle');
      return;
    }

    let cancelled = false;
    setPhoneStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/fotolink/auth/check?phone=${encodeURIComponent(phoneDigits)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (!cancelled) {
          setPhoneStatus(data?.exists ? 'exists' : 'new');
        }
      } catch {
        if (!cancelled) setPhoneStatus('idle');
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phoneDigits, step, useDifferentAccount, user]);

  if (!open) return null;

  const pricing = calculatePhotoPricing(
    selectedPhotos.length,
    event.pricePerPhoto,
    event.discountTiers,
    event.isFullyFree,
    event.freePhotosAvailable
  );

  const missingForNextTier = pricing.nextTier
    ? Math.max(0, pricing.nextTier.minPhotos - pricing.photoCount)
    : 0;

  const needsCredentials = !user || useDifferentAccount;

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextRaw = e.target.value;
    const prevFormatted = formatFotoLinkPhone(phoneDigits);
    let nextDigits = normalizeBrazilPhone(nextRaw);

    if (nextRaw.length < prevFormatted.length && nextDigits.length === phoneDigits.length) {
      nextDigits = phoneDigits.slice(0, -1);
    }

    setPhoneDigits(nextDigits);
    setErrorMsg(null);
  };

  const handleStartPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (selectedPhotos.length === 0) {
      setErrorMsg('Selecione pelo menos uma foto para continuar.');
      return;
    }

    if (needsCredentials) {
      if (phoneDigits.length < 10) {
        setErrorMsg('Digite seu número de telefone com DDD.');
        return;
      }
      if (phoneStatus === 'new' && fullName.trim().length < 2) {
        setErrorMsg('Digite seu nome para criar sua conta.');
        return;
      }
      if (password.length < 4) {
        setErrorMsg('A senha precisa ter pelo menos 4 caracteres.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        eventId: event.id,
        photoIds: selectedPhotos.map((p) => p.id),
        paymentMethod: paymentChoice,
      };
      if (needsCredentials) {
        payload.phone = phoneDigits;
        payload.password = password;
        if (fullName.trim()) {
          payload.name = fullName.trim();
        }
      }

      const res = await fetch('/api/fotolink/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        if (typeof data?.error === 'string' && data.error.toLowerCase().includes('nome')) {
          setPhoneStatus('new');
        }
        setErrorMsg(data?.error || 'Não foi possível iniciar o pagamento.');
        return;
      }

      if (data.user) {
        onAuthSuccess(data.user);
      }

      const order: FotoLinkOrder = data.order;

      // Case 1: Free unlocked order (R$ 0,00)
      if (data.mode === 'free_unlocked' || order.status === 'paid') {
        playUiSoundEffect('accordion-open');
        clearPendingOrderTracker();
        onClearCart();
        onClose();
        router.push(`/fotolink/pedido/${encodeURIComponent(order.id)}`);
        return;
      }

      // Case 2: Instant On-Site Mercado Pago Pix (auto-confirms & redirects to download page!)
      if (data.mode === 'mercadopago_pix' && data.pix?.qrCode && data.pix?.qrCodeBase64) {
        playUiSoundEffect('accordion-open');
        savePendingOrderTracker(order.id, data.pix.paymentId);
        setActivePix({
          order,
          paymentId: data.pix.paymentId,
          qrCode: data.pix.qrCode,
          qrCodeBase64: data.pix.qrCodeBase64,
          ticketUrl: data.pix.ticketUrl || null,
          expiresAt: data.pix.expiresAt || null,
        });
        setStep('pix_pay');
        return;
      }

      // Case 3: Mercado Pago Checkout Pro (Card / Balance / Fallback)
      if (data.mode === 'mercadopago' && typeof data.checkoutUrl === 'string' && data.checkoutUrl) {
        playUiSoundEffect('accordion-open');
        savePendingOrderTracker(order.id);
        onClearCart();
        window.location.href = data.checkoutUrl;
        return;
      }

      // Case 4: Local Test Mode (MERCADOPAGO_ACCESS_TOKEN not configured yet)
      playUiSoundEffect('accordion-open');
      setPendingDemoOrder(order);
      setStep('demo_pay');
    } catch {
      setErrorMsg('Erro de conexão ao iniciar o checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchPixToCheckoutPro = async () => {
    if (!activePix || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/fotolink/orders/${encodeURIComponent(activePix.order.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'retry_mercadopago' }),
        }
      );
      const data = await res.json();
      if (res.ok && data.checkoutUrl) {
        savePendingOrderTracker(activePix.order.id);
        onClearCart();
        window.location.href = data.checkoutUrl;
        return;
      }
      setErrorMsg(data?.error || 'Não foi possível abrir o pagamento por cartão.');
    } catch {
      setErrorMsg('Erro de conexão ao abrir o Mercado Pago.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyPixCode = async () => {
    if (!activePix?.qrCode) return;
    try {
      await navigator.clipboard.writeText(activePix.qrCode);
      playUiSoundEffect('feedback-step');
      setPixCopied(true);
      setTimeout(() => setPixCopied(false), 3000);
    } catch {
      // fallback select
    }
  };

  const handleConfirmDemoPayment = async () => {
    if (!pendingDemoOrder) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/fotolink/orders/${encodeURIComponent(pendingDemoOrder.id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'confirm_demo',
            demoMethod,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error || 'Não foi possível confirmar o pagamento.');
        return;
      }

      playUiSoundEffect('accordion-open');
      onClearCart();
      onClose();
      router.push(`/fotolink/pedido/${encodeURIComponent(pendingDemoOrder.id)}`);
    } catch {
      setErrorMsg('Erro de conexão ao confirmar pagamento.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/82 backdrop-blur-md"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[470px] h-full bg-[#09090c] border-l border-white/14 text-white flex flex-col shadow-[-24px_0_90px_rgba(0,0,0,0.92)] select-text"
      >
        {/* Drawer Header */}
        <div className="px-6 py-5 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.26em] text-white/45">
              {step === 'review'
                ? 'Etapa 1 de 2 • Conferência'
                : step === 'checkout'
                  ? 'Etapa 2 de 2 • Conta & Pagamento'
                  : step === 'pix_pay'
                    ? 'Pix Instantâneo • Mercado Pago'
                    : 'Mercado Pago • Modo Teste Local'}
            </p>
            <h2
              className="text-[28px] leading-tight font-normal tracking-[0.04em] text-white truncate"
              style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
            >
              {step === 'review'
                ? `Seu Carrinho (${selectedPhotos.length})`
                : step === 'checkout'
                  ? 'Finalizar Compra'
                  : step === 'pix_pay'
                    ? 'Pague com Pix'
                    : 'Confirmar Pagamento'}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {step === 'review' && selectedPhotos.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  playUiSoundEffect('accordion-close');
                  onClearCart();
                }}
                className="h-9 px-3 rounded-full border border-white/15 bg-white/[0.04] hover:bg-red-500/15 hover:border-red-500/35 text-[10.5px] uppercase tracking-[0.16em] text-white/70 hover:text-red-300 transition-colors cursor-pointer"
              >
                Limpar
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Fechar carrinho"
              className="w-9 h-9 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/75 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* STEP 1: REVIEW SELECTED PHOTOS */}
        {step === 'review' && (
          <>
            {selectedPhotos.length > 0 &&
              (pricing.nextTier && missingForNextTier > 0 ? (
                <div className="mx-6 mt-4 relative rounded-[16px] p-[1.5px] fotolink-discount-gradient shadow-[0_12px_34px_rgba(124,58,237,0.35)] overflow-hidden">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-fotolink-shimmer"
                  />
                  <div className="relative rounded-[14.5px] bg-black/28 backdrop-blur-sm px-3.5 py-3 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-[11px] bg-white/18 border border-white/30 flex items-center justify-center shrink-0 text-white">
                      <Tag className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 text-[12.5px] leading-snug text-white">
                      <p className="font-bold uppercase tracking-[0.06em] text-[11px] text-fuchsia-200">
                        {pricing.discountPercent > 0
                          ? `${pricing.discountPercent}% OFF ativo • Ganhe ainda mais`
                          : 'Desconto Progressivo'}
                      </p>
                      <p className="mt-0.5 text-white/95">
                        Adicione mais{' '}
                        <strong className="text-white">
                          {missingForNextTier} {missingForNextTier === 1 ? 'foto' : 'fotos'}
                        </strong>{' '}
                        para liberar{' '}
                        <strong className="text-white">
                          {pricing.nextTier.discountPercent}% OFF
                        </strong>{' '}
                        em todo o pedido!
                      </p>
                    </div>
                  </div>
                </div>
              ) : pricing.discountPercent > 0 ? (
                <div className="mx-6 mt-4 relative rounded-[16px] p-[1.5px] fotolink-discount-gradient shadow-[0_12px_34px_rgba(124,58,237,0.35)] overflow-hidden">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent animate-fotolink-shimmer"
                  />
                  <div className="relative rounded-[14.5px] bg-black/28 backdrop-blur-sm px-3.5 py-2.5 flex items-center gap-3">
                    <div className="w-8 h-8 rounded-[10px] bg-white text-[#581c87] flex items-center justify-center shrink-0 font-extrabold">
                      <Percent className="w-4 h-4 stroke-[2.8]" />
                    </div>
                    <p className="text-[12.5px] text-white font-semibold">
                      Desconto máximo de {pricing.discountPercent}% OFF aplicado ao seu pedido!
                    </p>
                  </div>
                </div>
              ) : null)}

            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
              {selectedPhotos.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-12">
                  <div className="w-14 h-14 rounded-full border border-white/15 bg-white/[0.04] flex items-center justify-center mb-4 text-white/45">
                    <ShoppingBag className="w-6 h-6" />
                  </div>
                  <p
                    className="text-[24px] text-white/90"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    Nenhuma foto selecionada
                  </p>
                  <p className="mt-1.5 text-[13px] text-white/50 max-w-xs">
                    Selecione quantas fotos quiser na galeria do evento para conferir valores e
                    descontos progressivos.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {selectedPhotos.map((photo, idx) => (
                    <div
                      key={photo.id}
                      className="group rounded-[15px] border border-white/12 bg-white/[0.03] p-2.5 flex items-center gap-3.5 hover:border-white/25 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onPreviewPhoto(photo.id);
                        }}
                        className="relative w-16 h-20 rounded-[10px] overflow-hidden border border-white/12 bg-black shrink-0 cursor-pointer"
                        title="Ampliar prévia"
                      >
                        <img
                          src={photo.previewUrl}
                          alt={photo.originalName}
                          draggable={false}
                          className="w-full h-full object-cover pointer-events-none select-none"
                        />
                      </button>

                      <div className="flex-1 min-w-0">
                        <p className="text-[10px] uppercase tracking-[0.2em] text-white/40">
                          Foto #{String(idx + 1).padStart(2, '0')}
                        </p>
                        <p className="text-[13.5px] text-white/90 truncate mt-0.5">
                          {photo.originalName}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <span className="text-[13px] text-white font-medium">
                            {formatCurrencyBRL(event.pricePerPhoto)}
                          </span>
                          {pricing.discountPercent > 0 && (
                            <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white/12 text-white/85">
                              -{pricing.discountPercent}%
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          playUiSoundEffect('accordion-close');
                          onRemovePhoto(photo.id);
                        }}
                        aria-label="Remover foto do carrinho"
                        className="w-9 h-9 rounded-full border border-white/10 bg-white/[0.03] hover:bg-red-500/15 hover:border-red-500/35 flex items-center justify-center text-white/50 hover:text-red-300 transition-colors shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedPhotos.length > 0 && (
              <div className="px-6 py-5 border-t border-white/12 bg-[#070709] flex flex-col gap-3.5">
                <div className="flex flex-col gap-2 text-[13.5px]">
                  <div className="flex items-center justify-between text-white/65">
                    <span>
                      Subtotal ({pricing.photoCount}{' '}
                      {pricing.photoCount === 1 ? 'foto' : 'fotos'} ×{' '}
                      {formatCurrencyBRL(pricing.unitPrice)})
                    </span>
                    <span>{formatCurrencyBRL(pricing.subtotal + (pricing.freePhotosApplied > 0 ? pricing.freePhotosApplied * pricing.unitPrice : 0))}</span>
                  </div>

                  {pricing.freePhotosApplied > 0 && (
                    <div className="flex items-center justify-between text-emerald-300 mt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5" />
                        Cortesia ({pricing.freePhotosApplied} {pricing.freePhotosApplied === 1 ? 'foto' : 'fotos'})
                      </span>
                      <span>-{formatCurrencyBRL(pricing.freePhotosApplied * pricing.unitPrice)}</span>
                    </div>
                  )}


                  {pricing.discountAmount > 0 && (
                    <div className="flex items-center justify-between text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Percent className="w-3.5 h-3.5" />
                        Desconto ({pricing.discountPercent}% OFF)
                      </span>
                      <span>- {formatCurrencyBRL(pricing.discountAmount)}</span>
                    </div>
                  )}

                  <div className="pt-2.5 mt-1 border-t border-white/12 flex items-baseline justify-between">
                    <span className="text-[11.5px] uppercase tracking-[0.22em] text-white/65">
                      Total
                    </span>
                    <span
                      className="text-[30px] leading-none text-white font-normal"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      {formatCurrencyBRL(pricing.total)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playUiSoundEffect('accordion-open');
                    setErrorMsg(null);
                    setStep('checkout');
                  }}
                  className="w-full h-12 rounded-[14px] bg-white text-black hover:bg-white/90 active:scale-[0.99] text-[12px] font-semibold uppercase tracking-[0.22em] flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <span>{pricing.total > 0 ? 'Ir para Pagamento' : 'Adquirir Fotos Grátis'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="flex items-center justify-center gap-2 text-[11px] text-white/45">
                  <ShieldCheck className="w-3.5 h-3.5 text-white/60" />
                  <span>Entrega em resolução original e sem marca d’água</span>
                </div>
              </div>
            )}
          </>
        )}

        {/* STEP 2: PHONE + PASSWORD ACCOUNT & MERCADO PAGO LAUNCH */}
        {step === 'checkout' && (
          <form onSubmit={handleStartPayment} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 flex flex-col gap-5">
              <button
                type="button"
                onClick={() => {
                  playUiSoundEffect('accordion-close');
                  setErrorMsg(null);
                  setStep('review');
                }}
                className="self-start inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.2em] text-white/55 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Voltar à conferência</span>
              </button>

              {/* Compact Order Summary Card */}
              <div className="rounded-[16px] border border-white/12 bg-white/[0.03] p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] text-white/70 truncate">{event.name}</span>
                  <span className="text-[12px] text-white/50 shrink-0">
                    {pricing.photoCount} {pricing.photoCount === 1 ? 'foto' : 'fotos'}
                  </span>
                </div>
                {pricing.discountAmount > 0 && (
                  <div className="flex items-center justify-between text-[12px] text-emerald-300">
                    <span>Desconto ({pricing.discountPercent}% OFF)</span>
                    <span>- {formatCurrencyBRL(pricing.discountAmount)}</span>
                  </div>
                )}
                <div className="pt-2 border-t border-white/10 flex items-baseline justify-between">
                  <span className="text-[11px] uppercase tracking-[0.2em] text-white/50">
                    Total a pagar
                  </span>
                  <span
                    className="text-[26px] leading-none text-white"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    {formatCurrencyBRL(pricing.total)}
                  </span>
                </div>
              </div>

              {/* Account Section */}
              <div className="flex flex-col gap-3.5">
                <div>
                  <h3 className="text-[12px] uppercase tracking-[0.22em] text-white/80 font-medium">
                    Conta para Guardar Suas Fotos
                  </h3>
                  <p className="mt-1 text-[12.5px] text-white/50 leading-relaxed">
                    Usamos seu telefone e uma senha simples apenas para guardar suas fotos compradas
                    e permitir baixar novamente quando precisar.
                  </p>
                </div>

                {user && !useDifferentAccount ? (
                  <div className="rounded-[15px] border border-white/20 bg-white/[0.05] p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full border border-white/20 bg-white/10 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-white" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-[0.2em] text-emerald-300">
                          Conta conectada
                        </p>
                        <p className="text-[14.5px] text-white font-medium truncate">
                          {user.name || formatFotoLinkPhone(user.phone)}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-white/55">
                          {user.name && <span>{formatFotoLinkPhone(user.phone)}</span>}
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-white/15 bg-black/45 text-[10.5px] text-white/85">
                            <Aperture className="w-3 h-3" />
                            <span>
                              {user.clicks ?? 0} {(user.clicks ?? 0) === 1 ? 'click' : 'clicks'}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUseDifferentAccount(true);
                        setPhoneDigits('');
                        setFullName('');
                        setPassword('');
                        setPhoneStatus('idle');
                      }}
                      className="text-[11px] uppercase tracking-[0.16em] text-white/55 hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      Trocar
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3.5">
                    {user && useDifferentAccount && (
                      <button
                        type="button"
                        onClick={() => {
                          setUseDifferentAccount(false);
                          setErrorMsg(null);
                        }}
                        className="self-start text-[11px] uppercase tracking-[0.18em] text-white/55 hover:text-white cursor-pointer"
                      >
                        ← Usar conta conectada ({user.name || formatFotoLinkPhone(user.phone)})
                      </button>
                    )}

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="checkout-phone"
                        className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                      >
                        Telefone / WhatsApp
                      </label>
                      <input
                        id="checkout-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        placeholder="( 31 ) 9 9000-0000"
                        value={formatFotoLinkPhone(phoneDigits)}
                        onChange={handlePhoneChange}
                        maxLength={19}
                        required
                        className="fotolink-dark-input w-full h-12 px-4 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 focus:bg-[#1c1c23] transition-all"
                      />
                      {phoneStatus === 'exists' && (
                        <p className="text-[12px] text-emerald-300/90 pl-1">
                          Número já cadastrado — digite sua senha para entrar.
                        </p>
                      )}
                      {phoneStatus === 'new' && (
                        <p className="text-[12px] text-white/60 pl-1">
                          Primeiro acesso — informe seu nome e crie uma senha para guardar suas fotos.
                        </p>
                      )}
                    </div>

                    {phoneStatus === 'new' && (
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="checkout-name"
                          className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                        >
                          Seu Nome
                        </label>
                        <input
                          id="checkout-name"
                          type="text"
                          autoComplete="name"
                          placeholder="Como devemos te chamar?"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            setErrorMsg(null);
                          }}
                          maxLength={60}
                          required
                          className="fotolink-dark-input w-full h-12 px-4 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 focus:bg-[#1c1c23] transition-all"
                        />
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="checkout-password"
                        className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                      >
                        {phoneStatus === 'exists' ? 'Sua Senha' : 'Senha da Conta'}
                      </label>
                      <div className="relative">
                        <input
                          id="checkout-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete={
                            phoneStatus === 'exists' ? 'current-password' : 'new-password'
                          }
                          placeholder={
                            phoneStatus === 'exists'
                              ? 'Digite sua senha'
                              : 'Crie uma senha (mín. 4 caracteres)'
                          }
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setErrorMsg(null);
                          }}
                          required
                          className="fotolink-dark-input w-full h-12 pl-4 pr-24 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 focus:bg-[#1c1c23] transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Ocultar senha' : 'Visualizar senha'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 z-10 h-8 px-2.5 rounded-[9px] bg-white text-black hover:bg-white/90 border border-black/15 text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>{showPassword ? 'Ocultar' : 'Ver'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Payment Method Selector */}
              {pricing.total > 0 && (
                <div className="rounded-[15px] border border-white/10 bg-white/[0.025] p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-[0.2em] text-white/70">
                      Forma de Pagamento
                    </span>
                    <Lock className="w-3.5 h-3.5 text-white/50" />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        playUiSoundEffect('feedback-step');
                        setPaymentChoice('pix');
                      }}
                      className={`p-3 rounded-[13px] border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                        paymentChoice === 'pix'
                          ? 'border-white bg-white text-black'
                          : 'border-white/15 bg-black/40 text-white/80 hover:border-white/35'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <QrCode className="w-4 h-4" />
                        <span
                          className={`text-[9px] uppercase tracking-[0.14em] font-bold px-1.5 py-0.5 rounded-full ${
                            paymentChoice === 'pix'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          Na hora
                        </span>
                      </div>
                      <span className="text-[13px] font-semibold mt-0.5">Pix Instantâneo</span>
                      <span
                        className={`text-[10.5px] leading-snug ${
                          paymentChoice === 'pix' ? 'text-black/65' : 'text-white/45'
                        }`}
                      >
                        Pague aqui e baixe automaticamente
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        playUiSoundEffect('feedback-step');
                        setPaymentChoice('checkout_pro');
                      }}
                      className={`p-3 rounded-[13px] border text-left flex flex-col gap-1 transition-all cursor-pointer ${
                        paymentChoice === 'checkout_pro'
                          ? 'border-white bg-white text-black'
                          : 'border-white/15 bg-black/40 text-white/80 hover:border-white/35'
                      }`}
                    >
                      <CreditCard className="w-4 h-4" />
                      <span className="text-[13px] font-semibold mt-0.5">Cartão / MP</span>
                      <span
                        className={`text-[10.5px] leading-snug ${
                          paymentChoice === 'checkout_pro' ? 'text-black/65' : 'text-white/45'
                        }`}
                      >
                        Crédito, Débito ou Mercado Pago
                      </span>
                    </button>
                  </div>

                  <p className="text-[11.5px] text-white/45 leading-relaxed">
                    Assim que o pagamento for confirmado, você é levado automaticamente para a tela de
                    download em resolução original, sem marca d’água.
                  </p>
                </div>
              )}

              {errorMsg && (
                <div className="rounded-[13px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[12.5px] text-red-300">
                  {errorMsg}
                </div>
              )}
            </div>

            <div className="px-6 py-5 border-t border-white/12 bg-[#070709]">
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 rounded-[14px] bg-white text-black hover:bg-white/90 active:scale-[0.99] disabled:opacity-50 text-[12px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {paymentChoice === 'pix'
                        ? 'Gerando QR Code Pix...'
                        : 'Conectando ao Mercado Pago...'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {pricing.total === 0
                        ? 'Adquirir e Baixar Agora'
                        : paymentChoice === 'pix'
                        ? `Gerar Pix ${formatCurrencyBRL(pricing.total)}`
                        : `Pagar ${formatCurrencyBRL(pricing.total)} • Mercado Pago`}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* STEP 2B: INSTANT ON-SITE MERCADO PAGO PIX (auto-confirms & redirects to download page!) */}
        {step === 'pix_pay' && activePix && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 flex flex-col items-center gap-4">
              {pixApproved ? (
                <div className="w-full rounded-[18px] border border-emerald-400/35 bg-emerald-500/15 p-6 text-center flex flex-col items-center gap-3 my-auto">
                  <CheckCircle2 className="w-12 h-12 text-emerald-300" />
                  <p
                    className="text-[28px] text-white leading-tight"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    Pix Confirmado!
                  </p>
                  <p className="text-[13px] text-emerald-100/85">
                    Abrindo suas fotos em resolução original agora...
                  </p>
                </div>
              ) : (
                <>
                  {/* Live Status Pill */}
                  <div className="w-full rounded-[14px] border border-emerald-400/25 bg-emerald-500/10 px-4 py-3 flex items-center gap-3">
                    <Loader2 className="w-4 h-4 text-emerald-300 animate-spin shrink-0" />
                    <div className="min-w-0 text-[12px] text-emerald-100/90 leading-snug">
                      <p className="font-semibold text-emerald-200">
                        Aguardando pagamento Pix...
                      </p>
                      <p className="text-emerald-100/70">
                        Assim que pagar no banco, esta tela abre seus downloads sozinha!
                      </p>
                    </div>
                  </div>

                  {/* Amount Summary */}
                  <div className="w-full rounded-[15px] border border-white/12 bg-white/[0.03] px-4 py-3 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.2em] text-white/45">
                        {activePix.order.photoIds.length}{' '}
                        {activePix.order.photoIds.length === 1 ? 'foto' : 'fotos'}
                      </p>
                      <p className="text-[13px] text-white/85 truncate max-w-[200px]">
                        {activePix.order.eventName}
                      </p>
                    </div>
                    <span
                      className="text-[26px] text-white"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      {formatCurrencyBRL(activePix.order.total)}
                    </span>
                  </div>

                  {/* QR Code Card */}
                  <div className="p-4 rounded-[20px] bg-white shadow-[0_14px_45px_rgba(0,0,0,0.65)]">
                    <img
                      src={`data:image/png;base64,${activePix.qrCodeBase64}`}
                      alt="QR Code Pix Mercado Pago"
                      className="w-48 h-48 sm:w-52 sm:h-52 object-contain"
                    />
                  </div>

                  {/* Copy Pix Code Button */}
                  <div className="w-full flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPixCode}
                      className={`w-full h-12 rounded-[14px] text-[12px] font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        pixCopied
                          ? 'bg-emerald-400 text-black'
                          : 'bg-white text-black hover:bg-white/90 active:scale-[0.99]'
                      }`}
                    >
                      {pixCopied ? (
                        <>
                          <Check className="w-4 h-4 stroke-[2.8]" />
                          <span>Código Pix Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>Copiar Código Pix (Copia e Cola)</span>
                        </>
                      )}
                    </button>

                    <div className="rounded-[12px] border border-white/10 bg-black/50 px-3 py-2 text-[11px] text-white/45 font-mono truncate select-all">
                      {activePix.qrCode}
                    </div>
                  </div>

                  {errorMsg && (
                    <div className="w-full rounded-[13px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[12.5px] text-red-300">
                      {errorMsg}
                    </div>
                  )}
                </>
              )}
            </div>

            {!pixApproved && (
              <div className="px-6 py-4 border-t border-white/12 bg-[#070709] flex flex-col gap-2">
                <button
                  type="button"
                  disabled={pixChecking}
                  onClick={() => verifyActivePix(true)}
                  className="w-full h-11 rounded-[13px] border border-white/25 bg-white/10 hover:bg-white/18 text-[11.5px] font-semibold uppercase tracking-[0.18em] text-white flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pixChecking ? 'animate-spin' : ''}`} />
                  <span>{pixChecking ? 'Verificando no Mercado Pago...' : 'Já paguei • Liberar agora'}</span>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSwitchPixToCheckoutPro}
                  className="w-full h-9 text-[11px] uppercase tracking-[0.16em] text-white/55 hover:text-white transition-colors cursor-pointer"
                >
                  Prefere pagar com Cartão ou Mercado Pago?
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP 3: LOCAL SANDBOX DEMO PAYMENT (only when MERCADOPAGO_ACCESS_TOKEN not configured yet) */}
        {step === 'demo_pay' && pendingDemoOrder && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 flex flex-col gap-5">
              <div className="rounded-[16px] border border-amber-400/25 bg-amber-500/10 p-4 text-[12.5px] text-amber-100/90 leading-relaxed">
                <p className="font-semibold text-amber-200 mb-1">
                  Modo Teste Local (Mercado Pago não configurado ainda)
                </p>
                <p className="text-amber-100/75">
                  A chave <code className="text-white">MERCADOPAGO_ACCESS_TOKEN</code> ainda não foi
                  definida no arquivo <code className="text-white">.env.local</code>. Você pode
                  simular a aprovação abaixo para testar a liberação automática e o download
                  original sem marca d’água.
                </p>
              </div>

              <div className="rounded-[16px] border border-white/12 bg-white/[0.03] p-4 flex items-center justify-between">
                <div>
                  <p className="text-[10.5px] uppercase tracking-[0.2em] text-white/45">
                    Pedido #{pendingDemoOrder.id.slice(-6).toUpperCase()}
                  </p>
                  <p className="text-[14px] text-white/90 mt-0.5">
                    {pendingDemoOrder.photoIds.length}{' '}
                    {pendingDemoOrder.photoIds.length === 1 ? 'foto' : 'fotos'} •{' '}
                    {pendingDemoOrder.eventName}
                  </p>
                </div>
                <span
                  className="text-[26px] text-white"
                  style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                >
                  {formatCurrencyBRL(pendingDemoOrder.total)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDemoMethod('pix')}
                  className={`p-4 rounded-[15px] border flex flex-col items-center gap-2 transition-all cursor-pointer ${
                    demoMethod === 'pix'
                      ? 'border-white bg-white text-black font-medium'
                      : 'border-white/15 bg-white/[0.03] text-white/75 hover:border-white/30'
                  }`}
                >
                  <QrCode className="w-5 h-5" />
                  <span className="text-[11.5px] uppercase tracking-[0.18em]">Pix Teste</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDemoMethod('card')}
                  className={`p-4 rounded-[15px] border flex flex-col items-center gap-2 transition-all cursor-pointer ${
                    demoMethod === 'card'
                      ? 'border-white bg-white text-black font-medium'
                      : 'border-white/15 bg-white/[0.03] text-white/75 hover:border-white/30'
                  }`}
                >
                  <CreditCard className="w-5 h-5" />
                  <span className="text-[11.5px] uppercase tracking-[0.18em]">Cartão Teste</span>
                </button>
              </div>

              {errorMsg && (
                <div className="rounded-[13px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[12.5px] text-red-300">
                  {errorMsg}
                </div>
              )}
            </div>

            <div className="px-6 py-5 border-t border-white/12 bg-[#070709] flex flex-col gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmDemoPayment}
                className="w-full h-12 rounded-[14px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-[12px] font-semibold uppercase tracking-[0.2em] flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Liberando Fotos...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Simular Pagamento Aprovado</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep('checkout')}
                className="w-full h-10 rounded-[12px] text-[11px] uppercase tracking-[0.18em] text-white/55 hover:text-white transition-colors cursor-pointer"
              >
                Voltar
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
