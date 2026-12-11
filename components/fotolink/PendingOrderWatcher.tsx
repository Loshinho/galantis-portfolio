'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CheckCircle2, Loader2, X } from 'lucide-react';
import { playUiSoundEffect } from '@/lib/sound-effects';

export const PENDING_ORDER_STORAGE_KEY = 'galantis_fotolink_pending_order';
const PENDING_MAX_AGE_MS = 35 * 60 * 1000; // 35 minutes

interface PendingOrderRecord {
  orderId: string;
  paymentId?: string;
  createdAt: number;
}

export function savePendingOrderTracker(orderId: string, paymentId?: string): void {
  try {
    const rec: PendingOrderRecord = {
      orderId,
      ...(paymentId ? { paymentId } : {}),
      createdAt: Date.now(),
    };
    window.localStorage.setItem(PENDING_ORDER_STORAGE_KEY, JSON.stringify(rec));
  } catch {
    // ignore storage errors
  }
}

export function clearPendingOrderTracker(): void {
  try {
    window.localStorage.removeItem(PENDING_ORDER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function readPendingOrderTracker(): PendingOrderRecord | null {
  try {
    const raw = window.localStorage.getItem(PENDING_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingOrderRecord>;
    if (!parsed.orderId || typeof parsed.createdAt !== 'number') {
      clearPendingOrderTracker();
      return null;
    }
    if (Date.now() - parsed.createdAt > PENDING_MAX_AGE_MS) {
      clearPendingOrderTracker();
      return null;
    }
    return {
      orderId: parsed.orderId,
      paymentId: parsed.paymentId,
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

interface PendingOrderWatcherProps {
  onRefreshAuth: () => Promise<void> | void;
}

/**
 * Watches for returning customers (e.g. clicking Back after paying on Mercado Pago
 * or returning from their bank app) so payments are confirmed automatically without
 * needing to refresh the page, jumping straight to the download screen!
 */
export default function PendingOrderWatcher({ onRefreshAuth }: PendingOrderWatcherProps) {
  const router = useRouter();
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'checking' | 'paid'>('idle');
  const checkingRef = useRef(false);
  const redirectedRef = useRef(false);

  const checkPendingOrder = useCallback(async () => {
    if (checkingRef.current || redirectedRef.current) return;
    const tracked = readPendingOrderTracker();
    if (!tracked) {
      setPendingOrderId(null);
      setStatus('idle');
      return;
    }

    setPendingOrderId(tracked.orderId);
    setStatus('checking');
    checkingRef.current = true;

    try {
      const qs = new URLSearchParams({ sync: '1' });
      if (tracked.paymentId) qs.set('payment_id', tracked.paymentId);

      const res = await fetch(
        `/api/fotolink/orders/${encodeURIComponent(tracked.orderId)}?${qs.toString()}`,
        { cache: 'no-store' }
      );

      if (res.status === 401 || res.status === 403 || res.status === 404) {
        clearPendingOrderTracker();
        setPendingOrderId(null);
        setStatus('idle');
        return;
      }

      const data = await res.json();
      if (data?.order?.status === 'paid') {
        redirectedRef.current = true;
        clearPendingOrderTracker();
        setStatus('paid');
        playUiSoundEffect('accordion-open');
        await onRefreshAuth();
        router.push(`/fotolink/pedido/${encodeURIComponent(tracked.orderId)}`);
        return;
      }

      if (data?.order?.status === 'cancelled') {
        clearPendingOrderTracker();
        setPendingOrderId(null);
        setStatus('idle');
      }
    } catch {
      // retry on next tick
    } finally {
      checkingRef.current = false;
    }
  }, [onRefreshAuth, router]);

  // Run immediately on mount, on tab focus/visibility return, and on browser Back (bfcache pageshow)
  useEffect(() => {
    const handleReturn = () => {
      onRefreshAuth();
      checkPendingOrder();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleReturn();
      }
    };

    const onPageShow = () => {
      handleReturn();
    };

    checkPendingOrder();

    window.addEventListener('focus', handleReturn);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', handleReturn);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkPendingOrder, onRefreshAuth]);

  // Poll every 3 seconds while a pending order exists
  useEffect(() => {
    if (!pendingOrderId || status === 'paid') return;
    let ticks = 0;
    const interval = setInterval(() => {
      ticks += 1;
      if (ticks > 60) {
        clearInterval(interval);
        return;
      }
      checkPendingOrder();
    }, 3000);
    return () => clearInterval(interval);
  }, [checkPendingOrder, pendingOrderId, status]);

  if (!pendingOrderId) return null;

  return (
    <div className="fixed top-20 sm:top-24 inset-x-4 z-40 flex justify-center pointer-events-none">
      <div className="pointer-events-auto max-w-lg w-full rounded-[16px] border border-white/20 bg-[#0d0d12]/95 backdrop-blur-xl px-4 py-3 shadow-[0_18px_50px_rgba(0,0,0,0.85)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {status === 'paid' ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          ) : (
            <Loader2 className="w-4 h-4 text-white animate-spin shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-[12.5px] font-medium text-white truncate">
              {status === 'paid'
                ? 'Pagamento confirmado! Abrindo seus downloads...'
                : 'Verificando confirmação do pagamento...'}
            </p>
            <p className="text-[11px] text-white/55 truncate">
              {status === 'paid'
                ? 'Redirecionando automaticamente'
                : 'Assim que aprovado, vamos direto para o download.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {status !== 'paid' && (
            <>
              <button
                type="button"
                onClick={() =>
                  router.push(`/fotolink/pedido/${encodeURIComponent(pendingOrderId)}`)
                }
                className="h-8 px-3 rounded-full bg-white text-black text-[10.5px] font-semibold uppercase tracking-[0.14em] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Ver pedido</span>
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  clearPendingOrderTracker();
                  setPendingOrderId(null);
                  setStatus('idle');
                }}
                aria-label="Dispensar aviso"
                className="w-7 h-7 rounded-full border border-white/15 text-white/60 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
