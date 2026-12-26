'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Gift,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Trophy,
  User,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import GalantisHeader from '@/components/GalantisHeader';
import FotoLinkAuthModal from '@/components/fotolink/FotoLinkAuthModal';
import { FotoLinkOrder, SessionUser } from '@/lib/fotolink-types';
import {
  MempoolLatestInfo,
  RafflePhase,
  RaffleState,
  buildRaffleReceiptText,
  formatDateTimeBRT,
  getRafflePhase,
} from '@/lib/sorteio-types';
import { playUiSoundEffect } from '@/lib/sound-effects';

/**
 * ============================================================================
 * PONTO DE INTEGRAÇÃO DO LOGIN NO CLIENTE (FRONTEND)
 * ----------------------------------------------------------------------------
 * Reutiliza a sessão já existente do site via `/api/fotolink/auth`.
 * ============================================================================
 */
async function getCurrentUser(): Promise<{
  user: SessionUser | null;
  orders: FotoLinkOrder[];
}> {
  try {
    const res = await fetch('/api/fotolink/auth', { cache: 'no-store' });
    if (!res.ok) return { user: null, orders: [] };
    const data = await res.json();
    return {
      user: data?.user || null,
      orders: Array.isArray(data?.orders) ? data.orders : [],
    };
  } catch {
    return { user: null, orders: [] };
  }
}

interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  expired: boolean;
}

function computeCountdown(targetIso: string, nowMs: number): CountdownParts {
  const targetMs = new Date(targetIso).getTime();
  if (!Number.isFinite(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, expired: false };
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function isoToBrtDateTimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '2026-12-26T20:00';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}

/**
 * Destaca visualmente os dígitos numéricos do hash e realça os últimos 6 dígitos usados no cálculo.
 */
function HighlightedBitcoinHash({ hash }: { hash: string }) {
  const clean = hash.trim().toLowerCase();
  const digitIndices: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] >= '0' && clean[i] <= '9') {
      digitIndices.push(i);
    }
  }
  const lastSixSet = new Set(digitIndices.slice(-6));

  return (
    <code className="block break-all font-mono text-[12px] sm:text-[13px] leading-relaxed tracking-wide">
      {clean.split('').map((ch, idx) => {
        if (lastSixSet.has(idx)) {
          return (
            <span
              key={idx}
              className="inline-block rounded px-[2px] mx-[0.5px] bg-amber-400/25 text-amber-200 font-bold border border-amber-300/40"
            >
              {ch}
            </span>
          );
        }
        if (ch >= '0' && ch <= '9') {
          return (
            <span key={idx} className="text-sky-200/90 font-medium">
              {ch}
            </span>
          );
        }
        return (
          <span key={idx} className="text-white/35">
            {ch}
          </span>
        );
      })}
    </code>
  );
}

export default function SorteioAuditavelPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);

  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [userOrders, setUserOrders] = useState<FotoLinkOrder[]>([]);

  const [raffle, setRaffle] = useState<RaffleState | null>(null);
  const [mempool, setMempool] = useState<MempoolLatestInfo | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [checkingBlock, setCheckingBlock] = useState(false);

  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  // Controles do Admin (título, prêmio, data/hora alvo, resolução manual)
  const [adminTitle, setAdminTitle] = useState('');
  const [adminPrize, setAdminPrize] = useState('');
  const [adminTargetLocal, setAdminTargetLocal] = useState('2026-12-26T20:00');
  const [manualHashInput, setManualHashInput] = useState('');
  const [manualHeightInput, setManualHeightInput] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  const syncAuth = useCallback(async () => {
    const auth = await getCurrentUser();
    setCurrentUser(auth.user);
    setUserOrders(auth.orders);
  }, []);

  const fetchRaffle = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/sorteio', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        if (!silent) {
          setBannerMsg({
            type: 'error',
            text: data?.error || 'Erro ao carregar dados do sorteio.',
          });
        }
        return;
      }

      if (data?.raffle) {
        const nextRaffle = data.raffle as RaffleState;
        setRaffle(nextRaffle);
        setAdminTitle(nextRaffle.title);
        setAdminPrize(nextRaffle.prize);
        setAdminTargetLocal(isoToBrtDateTimeLocal(nextRaffle.targetAt));
      }
      if (data?.currentUser !== undefined) {
        setCurrentUser(data.currentUser);
      }
      if (data?.mempool) {
        setMempool(data.mempool);
      }
      if (typeof data?.serverNow === 'number') {
        setClockOffsetMs(data.serverNow - Date.now());
      }
    } catch {
      if (!silent) {
        setBannerMsg({ type: 'error', text: 'Falha de conexão ao carregar o sorteio.' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRaffle(false);
    syncAuth();
  }, [fetchRaffle, syncAuth]);

  // Relógio de 1 segundo sincronizado com o servidor
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 1000);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);

  const phase: RafflePhase = useMemo(() => {
    if (!raffle) return 'open';
    return getRafflePhase(raffle, nowMs);
  }, [raffle, nowMs]);

  const countdown = useMemo(() => {
    if (!raffle) return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: false };
    return computeCountdown(raffle.targetAt, nowMs);
  }, [raffle, nowMs]);

  const handleCheckBitcoinBlock = useCallback(async (silent = false) => {
    if (!silent) setCheckingBlock(true);
    try {
      const res = await fetch('/api/sorteio/check-block', { method: 'POST' });
      const data = await res.json().catch(() => ({}));

      if (data?.raffle) {
        setRaffle(data.raffle as RaffleState);
      }
      if (data?.mempool) {
        setMempool(data.mempool as MempoolLatestInfo);
      }

      if (data?.resolvedNow) {
        playUiSoundEffect('accordion-open');
        setBannerMsg({
          type: 'ok',
          text: 'Bloco Bitcoin encontrado! Vencedor apurado e publicado com sucesso.',
        });
        return;
      }

      // Fallback informativo no navegador caso o servidor não consiga consultar o mempool.space
      if (!data?.mempool?.reachable) {
        try {
          const directRes = await fetch('https://mempool.space/api/blocks', { cache: 'no-store' });
          if (directRes.ok) {
            const blocks = (await directRes.json()) as Array<{
              id: string;
              height: number;
              timestamp: number;
            }>;
            if (Array.isArray(blocks) && blocks[0]) {
              setMempool({
                reachable: true,
                latestHeight: blocks[0].height,
                latestHash: blocks[0].id,
                latestTimestamp: blocks[0].timestamp,
              });
            }
          }
        } catch {
          // Rede/CORS indisponível
        }
      }
    } catch {
      if (!silent) {
        setBannerMsg({
          type: 'error',
          text: 'Não foi possível consultar a rede Bitcoin agora. Tente novamente em instantes.',
        });
      }
    } finally {
      if (!silent) setCheckingBlock(false);
    }
  }, []);

  useEffect(() => {
    if (!raffle || phase === 'completed') return;

    if (phase === 'awaiting_block') {
      handleCheckBitcoinBlock(true);
      const id = window.setInterval(() => handleCheckBitcoinBlock(true), 15000);
      return () => window.clearInterval(id);
    }

    const id = window.setInterval(() => fetchRaffle(true), 10000);
    return () => window.clearInterval(id);
  }, [fetchRaffle, handleCheckBitcoinBlock, phase, raffle?.id]);

  const myParticipant = useMemo(() => {
    if (!raffle || !currentUser) return null;
    return raffle.participants.find((p) => p.userId === currentUser.id) || null;
  }, [raffle, currentUser]);

  const participantCount = raffle?.participants.length ?? 0;
  const registrationsClosed = Boolean(raffle?.registrationsClosed);
  const canJoin = phase === 'open' && !registrationsClosed && !myParticipant;

  const handleJoinRaffle = async () => {
    setBannerMsg(null);
    if (!currentUser) {
      playUiSoundEffect('accordion-open');
      setAuthModalOpen(true);
      return;
    }
    if (!canJoin) return;

    setJoining(true);
    try {
      const res = await fetch('/api/sorteio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'join' }),
      });
      const data = await res.json();
      if (data?.raffle) setRaffle(data.raffle as RaffleState);

      if (!res.ok) {
        playUiSoundEffect('accordion-close');
        setBannerMsg({ type: 'error', text: data?.error || 'Não foi possível entrar no sorteio.' });
        return;
      }

      playUiSoundEffect('accordion-open');
      setBannerMsg({
        type: 'ok',
        text: `Inscrição confirmada! Você recebeu o número fixo #${data.assignedSlot}.`,
      });
    } catch {
      setBannerMsg({ type: 'error', text: 'Erro de conexão ao registrar sua participação.' });
    } finally {
      setJoining(false);
    }
  };

  const handleCopyReceipt = async () => {
    if (!raffle) return;
    const text = buildRaffleReceiptText(raffle);
    try {
      await navigator.clipboard.writeText(text);
      playUiSoundEffect('accordion-open');
      setCopiedReceipt(true);
      setTimeout(() => setCopiedReceipt(false), 2500);
    } catch {
      setBannerMsg({
        type: 'error',
        text: 'Não foi possível copiar automaticamente. Permita acesso à área de transferência.',
      });
    }
  };

  // Ações administrativas
  const handleAdminConfigure = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminBusy(true);
    setBannerMsg(null);
    try {
      const targetIso = `${adminTargetLocal}:00-03:00`;
      const res = await fetch('/api/sorteio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'configure',
          title: adminTitle,
          prize: adminPrize,
          targetAt: targetIso,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerMsg({ type: 'error', text: data?.error || 'Erro ao salvar configurações.' });
        return;
      }
      setRaffle(data.raffle as RaffleState);
      playUiSoundEffect('accordion-open');
      setBannerMsg({ type: 'ok', text: 'Configurações do sorteio atualizadas!' });
    } catch {
      setBannerMsg({ type: 'error', text: 'Erro de rede ao salvar configurações.' });
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAdminResolveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminBusy(true);
    setBannerMsg(null);
    try {
      const parsedHeight = manualHeightInput.trim() ? Number(manualHeightInput.trim()) : null;
      const res = await fetch('/api/sorteio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resolve_manual',
          blockHash: manualHashInput.trim(),
          blockHeight: Number.isFinite(parsedHeight) ? parsedHeight : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerMsg({ type: 'error', text: data?.error || 'Hash inválido.' });
        return;
      }
      setRaffle(data.raffle as RaffleState);
      setManualHashInput('');
      setManualHeightInput('');
      playUiSoundEffect('accordion-open');
      setBannerMsg({
        type: 'ok',
        text: 'Resultado consolidado com o hash Bitcoin informado!',
      });
    } catch {
      setBannerMsg({ type: 'error', text: 'Erro de rede ao consolidar resultado.' });
    } finally {
      setAdminBusy(false);
    }
  };

  const handleAdminReset = async () => {
    const confirmed = window.confirm(
      'Deseja realmente reiniciar o sorteio? Todos os participantes e o resultado atual serão zerados para uma nova rodada.'
    );
    if (!confirmed) return;

    setAdminBusy(true);
    setBannerMsg(null);
    try {
      const targetIso = `${adminTargetLocal}:00-03:00`;
      const res = await fetch('/api/sorteio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset',
          title: adminTitle,
          prize: adminPrize,
          targetAt: targetIso,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBannerMsg({ type: 'error', text: data?.error || 'Erro ao resetar sorteio.' });
        return;
      }
      setRaffle(data.raffle as RaffleState);
      playUiSoundEffect('accordion-open');
      setBannerMsg({ type: 'ok', text: 'Nova rodada criada! Inscrições abertas novamente.' });
    } catch {
      setBannerMsg({ type: 'error', text: 'Erro de rede ao reiniciar sorteio.' });
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#050506] text-white">
      {/* Header compartilhado do site */}
      <GalantisHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        currentPage="sorteio"
        rightSlot={
          <div className="pointer-events-auto flex items-center gap-2">
            {currentUser?.role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  playUiSoundEffect('feedback-step');
                  setAdminPanelOpen((prev) => !prev);
                }}
                className={`h-9 px-3.5 rounded-full border backdrop-blur-md text-[10.5px] uppercase tracking-[0.18em] flex items-center gap-1.5 transition-all cursor-pointer ${
                  adminPanelOpen
                    ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                    : 'border-white/20 bg-black/55 hover:bg-white/12 text-white/85 hover:text-white'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Gerenciar</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                playUiSoundEffect('accordion-open');
                setAuthModalOpen(true);
              }}
              aria-label={currentUser ? 'Minha conta' : 'Entrar'}
              className="h-9 px-3.5 rounded-full border border-white/20 bg-black/55 hover:bg-white/12 backdrop-blur-md text-[10.5px] uppercase tracking-[0.2em] text-white/90 hover:text-white flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <User className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {currentUser ? currentUser.name || 'Conta' : 'Entrar'}
              </span>
            </button>
          </div>
        }
      />

      {/* Ambient radial lighting */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 45% at 50% 0%, rgba(245,158,11,0.11) 0%, rgba(16,185,129,0.06) 40%, rgba(5,5,6,0) 75%)',
        }}
      />

      {/* Conteúdo rolável */}
      <div
        className={`relative z-10 w-full h-full overflow-y-auto overflow-x-hidden transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          menuOpen
            ? 'scale-[0.95] blur-[8px] opacity-35 pointer-events-none'
            : 'scale-100 blur-0 opacity-100'
        }`}
      >
        <div className="pt-28 sm:pt-36 pb-24 px-4 sm:px-8 max-w-5xl mx-auto flex flex-col gap-7 sm:gap-9">
          {/* HERO + PRÊMIO + SELO DE TRANSPARÊNCIA */}
          <header className="text-center flex flex-col items-center gap-4">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/10 text-emerald-200 text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-[0.18em] shadow-[0_0_28px_rgba(16,185,129,0.18)]">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Sorteio Auditável via Blockchain Pública</span>
            </div>

            <h1
              className="text-[36px] sm:text-[52px] leading-[1.04] font-normal tracking-[0.04em] text-white"
              style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
            >
              {raffle?.title || 'Sorteio Especial de Natal Galantis'}
            </h1>

            {/* Destaque do Prêmio */}
            <div className="w-full max-w-2xl rounded-[20px] border border-amber-300/30 bg-gradient-to-r from-amber-500/[0.10] via-white/[0.04] to-emerald-500/[0.08] px-5 py-4 flex flex-col sm:flex-row items-center justify-center gap-3 text-center sm:text-left shadow-[0_14px_40px_rgba(0,0,0,0.45)]">
              <div className="w-11 h-11 rounded-full bg-amber-400/15 border border-amber-300/35 flex items-center justify-center shrink-0">
                <Gift className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-amber-300 font-semibold">
                  Prêmio Oficial
                </p>
                <p className="text-[14.5px] sm:text-[16px] text-white font-medium leading-snug mt-0.5">
                  {raffle?.prize ||
                    'Reembolso do Ensaio de Natal + R$ 600,00 em voucher para qualquer serviço (válido por 1 ano, até 25/12/2027)'}
                </p>
              </div>
            </div>
          </header>

          {/* MENSAGEM DE FEEDBACK */}
          {bannerMsg && (
            <div
              className={`rounded-[16px] px-4 py-3.5 border text-[13.5px] flex items-center justify-between gap-3 ${
                bannerMsg.type === 'ok'
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-100'
                  : 'bg-red-500/12 border-red-400/30 text-red-100'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {bannerMsg.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
                )}
                <span>{bannerMsg.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBannerMsg(null)}
                className="text-[11px] uppercase tracking-[0.16em] text-white/60 hover:text-white cursor-pointer"
              >
                Fechar
              </button>
            </div>
          )}

          {/* PAINEL DO ADMINISTRADOR (visível apenas para role === 'admin') */}
          {currentUser?.role === 'admin' && adminPanelOpen && raffle && (
            <section className="rounded-[22px] border border-amber-400/30 bg-amber-500/[0.06] p-5 sm:p-6 flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.22em] text-amber-200/80">
                    Controles do Administrador
                  </p>
                  <h2 className="text-[18px] font-medium text-white">
                    Configurar Sorteio ou Aplicar Hash Manual
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={handleAdminReset}
                  className="h-9 px-4 rounded-full border border-red-400/35 bg-red-500/15 hover:bg-red-500/25 text-red-200 text-[11px] uppercase tracking-[0.16em] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Nova Rodada (Zerar)</span>
                </button>
              </div>

              <form onSubmit={handleAdminConfigure} className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10.5px] uppercase tracking-[0.16em] text-white/55">
                    Título do Sorteio
                  </label>
                  <input
                    type="text"
                    value={adminTitle}
                    onChange={(e) => setAdminTitle(e.target.value)}
                    className="h-11 px-3.5 rounded-[12px] bg-black/55 border border-white/15 text-[14px] text-white outline-none focus:border-amber-300/60"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10.5px] uppercase tracking-[0.16em] text-white/55">
                    Prêmio
                  </label>
                  <input
                    type="text"
                    value={adminPrize}
                    onChange={(e) => setAdminPrize(e.target.value)}
                    className="h-11 px-3.5 rounded-[12px] bg-black/55 border border-white/15 text-[14px] text-white outline-none focus:border-amber-300/60"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10.5px] uppercase tracking-[0.16em] text-white/55">
                    Encerramento (Horário de Brasília)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      value={adminTargetLocal}
                      onChange={(e) => setAdminTargetLocal(e.target.value)}
                      className="flex-1 h-11 px-3 rounded-[12px] bg-black/55 border border-white/15 text-[13.5px] text-white outline-none focus:border-amber-300/60 [color-scheme:dark]"
                    />
                    <button
                      type="submit"
                      disabled={adminBusy}
                      className="h-11 px-4 rounded-[12px] bg-white text-black font-semibold text-[11px] uppercase tracking-[0.16em] hover:bg-white/90 cursor-pointer disabled:opacity-40"
                    >
                      Salvar
                    </button>
                  </div>
                </div>
              </form>

              <form
                onSubmit={handleAdminResolveManual}
                className="pt-4 border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
              >
                <div className="flex-1 flex flex-col gap-1.5">
                  <label className="text-[10.5px] uppercase tracking-[0.16em] text-white/55">
                    Fallback Manual: Consolidar com Hash Oficial do Bloco Bitcoin (64 hex)
                  </label>
                  <input
                    type="text"
                    placeholder="0000000000000000000..."
                    value={manualHashInput}
                    onChange={(e) => setManualHashInput(e.target.value)}
                    className="h-11 px-3.5 rounded-[12px] bg-black/55 border border-white/15 font-mono text-[12.5px] text-white outline-none focus:border-amber-300/60"
                  />
                </div>
                <div className="w-full sm:w-36 flex flex-col gap-1.5">
                  <label className="text-[10.5px] uppercase tracking-[0.16em] text-white/55">
                    Altura (opcional)
                  </label>
                  <input
                    type="number"
                    placeholder="Ex: 925410"
                    value={manualHeightInput}
                    onChange={(e) => setManualHeightInput(e.target.value)}
                    className="h-11 px-3.5 rounded-[12px] bg-black/55 border border-white/15 text-[13.5px] text-white outline-none focus:border-amber-300/60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={adminBusy || manualHashInput.trim().length < 64}
                  className="h-11 px-5 rounded-[12px] bg-amber-400 text-black font-semibold text-[11px] uppercase tracking-[0.16em] hover:bg-amber-300 cursor-pointer disabled:opacity-40 shrink-0"
                >
                  Consolidar Bloco
                </button>
              </form>
            </section>
          )}

          {loading || !raffle ? (
            <div className="rounded-[24px] border border-white/12 bg-white/[0.03] py-20 flex flex-col items-center justify-center gap-3 text-white/55">
              <Loader2 className="w-7 h-7 animate-spin text-white/75" />
              <span className="text-[12px] uppercase tracking-[0.2em]">
                Carregando sorteio...
              </span>
            </div>
          ) : (
            <>
              {/* ================================================================
                  ESTADO 1: INSCRIÇÕES ABERTAS / CRONÔMETRO REGRESSIVO
                 ================================================================ */}
              {phase === 'open' && (
                <section className="rounded-[26px] border border-white/15 bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                    <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold uppercase tracking-[0.18em]">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span>
                        {registrationsClosed
                          ? 'Inscrições Encerradas • Aguardando Horário do Sorteio'
                          : 'Inscrições Abertas'}
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-2 text-[12px] text-white/60">
                      <Clock className="w-4 h-4 text-amber-300" />
                      <span>Sorteio em: {formatDateTimeBRT(raffle.targetAt)}</span>
                    </div>
                  </div>

                  {/* CRONÔMETRO REGRESSIVO */}
                  <div className="grid grid-cols-4 gap-2.5 sm:gap-4 max-w-xl mx-auto">
                    {[
                      { label: 'Dias', value: pad2(countdown.days) },
                      { label: 'Horas', value: pad2(countdown.hours) },
                      { label: 'Min', value: pad2(countdown.minutes) },
                      { label: 'Seg', value: pad2(countdown.seconds) },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="rounded-[18px] border border-white/12 bg-black/55 py-4 sm:py-5 px-2 text-center shadow-inner"
                      >
                        <div className="font-mono text-[28px] sm:text-[42px] leading-none font-bold text-white tracking-wider">
                          {unit.value}
                        </div>
                        <div className="mt-2 text-[10px] sm:text-[11px] uppercase tracking-[0.22em] text-white/45">
                          {unit.label}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* CONTADOR DE PARTICIPANTES (SEM EXPOR LIMITE) + BOTÃO PARTICIPAR */}
                  <div className="mt-7 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-full bg-white/[0.07] border border-white/15 flex items-center justify-center">
                        <Users className="w-5 h-5 text-white/85" />
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-white/45">
                          Participantes confirmados
                        </p>
                        <p className="text-[18px] font-semibold text-white">
                          {participantCount}{' '}
                          <span className="text-[13px] font-normal text-white/55">
                            {participantCount === 1 ? 'inscrito' : 'inscritos'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="w-full sm:w-auto flex flex-col items-stretch sm:items-end gap-1.5">
                      {myParticipant ? (
                        <div className="h-12 px-6 rounded-full border border-emerald-400/40 bg-emerald-500/15 text-emerald-100 text-[12px] font-semibold uppercase tracking-[0.18em] inline-flex items-center justify-center gap-2">
                          <UserCheck className="w-4 h-4 text-emerald-300" />
                          <span>Você está participando • Nº #{myParticipant.slot}</span>
                        </div>
                      ) : registrationsClosed ? (
                        <button
                          type="button"
                          disabled
                          className="h-12 px-7 rounded-full border border-white/15 bg-white/[0.06] text-white/45 text-[12px] font-semibold uppercase tracking-[0.18em] inline-flex items-center justify-center gap-2 cursor-not-allowed"
                        >
                          <Lock className="w-4 h-4" />
                          <span>Inscrições Encerradas</span>
                        </button>
                      ) : !currentUser ? (
                        <button
                          type="button"
                          onClick={handleJoinRaffle}
                          className="h-12 px-7 rounded-full bg-white text-black hover:bg-white/90 active:scale-[0.98] text-[12px] font-semibold uppercase tracking-[0.2em] inline-flex items-center justify-center gap-2 shadow-[0_12px_34px_rgba(255,255,255,0.2)] transition-all cursor-pointer"
                        >
                          <User className="w-4 h-4" />
                          <span>Entrar para Participar</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={joining}
                          onClick={handleJoinRaffle}
                          className="h-12 px-8 rounded-full bg-white text-black hover:bg-white/90 active:scale-[0.98] disabled:opacity-50 text-[12px] font-semibold uppercase tracking-[0.2em] inline-flex items-center justify-center gap-2 shadow-[0_12px_34px_rgba(255,255,255,0.22)] transition-all cursor-pointer"
                        >
                          {joining ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Confirmando...</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="w-4 h-4" />
                              <span>Participar Agora</span>
                            </>
                          )}
                        </button>
                      )}
                      {!currentUser && !registrationsClosed && (
                        <span className="text-[11px] text-white/45 text-center sm:text-right">
                          Apenas usuários logados podem participar do sorteio.
                        </span>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {/* ================================================================
                  ESTADO 2: TEMPO ESGOTADO / AGUARDANDO BLOCO BITCOIN
                 ================================================================ */}
              {phase === 'awaiting_block' && (
                <section className="rounded-[26px] border border-amber-400/35 bg-gradient-to-b from-amber-500/[0.10] to-black/50 p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.8)]">
                  <div className="flex flex-col items-center text-center max-w-2xl mx-auto gap-4">
                    <div className="w-14 h-14 rounded-full border border-amber-300/40 bg-amber-400/15 flex items-center justify-center">
                      <Loader2 className="w-7 h-7 text-amber-300 animate-spin" />
                    </div>

                    <span className="px-3.5 py-1 rounded-full bg-amber-400/15 border border-amber-300/35 text-amber-200 text-[10.5px] font-semibold uppercase tracking-[0.2em]">
                      Lista Congelada • Prazo Encerrado
                    </span>

                    <h2 className="text-[22px] sm:text-[26px] font-medium text-white leading-snug">
                      Aguardando o próximo bloco público da rede Bitcoin minerado após o horário de
                      encerramento...
                    </h2>

                    <p className="text-[13.5px] text-white/65 leading-relaxed">
                      Encerramento oficial:{' '}
                      <strong className="text-white">{formatDateTimeBRT(raffle.targetAt)}</strong>.
                      Assim que o primeiro bloco for minerado após este horário, o resultado e o
                      cálculo completo serão publicados automaticamente aqui.
                    </p>

                    {mempool?.reachable && mempool.latestHeight && (
                      <div className="w-full rounded-[14px] border border-white/12 bg-black/45 px-4 py-3 text-[12.5px] text-white/70 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
                        <span>
                          Último bloco na rede:{' '}
                          <strong className="text-white">#{mempool.latestHeight}</strong>
                        </span>
                        {mempool.latestTimestamp && (
                          <span>
                            Minerado em:{' '}
                            <strong className="text-white">
                              {formatDateTimeBRT(mempool.latestTimestamp)}
                            </strong>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <a
                        href="https://mempool.space"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-11 px-6 rounded-full bg-amber-400 text-black hover:bg-amber-300 font-semibold text-[11.5px] uppercase tracking-[0.18em] inline-flex items-center gap-2 transition-colors"
                      >
                        <span>Acompanhar no mempool.space</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>

                      <button
                        type="button"
                        disabled={checkingBlock}
                        onClick={() => handleCheckBitcoinBlock(false)}
                        className="h-11 px-5 rounded-full border border-white/20 bg-white/[0.06] hover:bg-white/14 text-white text-[11.5px] uppercase tracking-[0.18em] inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${checkingBlock ? 'animate-spin' : ''}`}
                        />
                        <span>{checkingBlock ? 'Consultando...' : 'Atualizar Agora'}</span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* ================================================================
                  ESTADO 3: SORTEIO CONCLUÍDO — NOME DO VENCEDOR + CÁLCULO COMPLETO
                 ================================================================ */}
              {phase === 'completed' && raffle.result && (
                <section className="rounded-[26px] border border-emerald-400/40 bg-gradient-to-br from-emerald-500/[0.13] via-[#0a0f0d] to-amber-500/[0.08] p-6 sm:p-8 shadow-[0_28px_90px_rgba(0,0,0,0.85)] flex flex-col gap-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-100 text-[11px] font-semibold uppercase tracking-[0.18em]">
                      <Trophy className="w-3.5 h-3.5 text-amber-300" />
                      <span>Sorteio Concluído • Resultado Oficial</span>
                    </span>

                    <button
                      type="button"
                      onClick={handleCopyReceipt}
                      className="h-10 px-4 rounded-full bg-white text-black hover:bg-white/90 text-[11px] font-semibold uppercase tracking-[0.16em] inline-flex items-center gap-2 transition-all cursor-pointer"
                    >
                      {copiedReceipt ? (
                        <>
                          <Check className="w-4 h-4 text-emerald-600" />
                          <span>Comprovante Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar Comprovante</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Vencedor em Destaque */}
                  <div className="rounded-[20px] border border-amber-300/40 bg-black/55 p-5 sm:p-6 flex flex-col sm:flex-row items-center justify-between gap-5">
                    <div className="flex items-center gap-4">
                      <div className="relative w-16 h-16 rounded-full bg-gradient-to-br from-amber-300 to-emerald-400 text-black font-bold text-[22px] flex items-center justify-center shadow-[0_0_32px_rgba(251,191,36,0.35)] shrink-0">
                        {raffle.result.winner
                          ? raffle.result.winner.initials
                          : `#${raffle.result.winnerSlot}`}
                        <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-black border border-amber-300 flex items-center justify-center">
                          <Crown className="w-3.5 h-3.5 text-amber-300" />
                        </span>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.22em] text-amber-300 font-semibold">
                          Vencedor Oficial • Número #{raffle.result.winnerSlot}
                        </p>
                        <h2
                          className="text-[30px] sm:text-[38px] leading-tight text-white"
                          style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                        >
                          {raffle.result.winner
                            ? raffle.result.winner.displayName
                            : `Participante #${raffle.result.winnerSlot}`}
                        </h2>
                        {raffle.result.winner && (
                          <p className="text-[13px] text-white/65 mt-0.5">
                            {raffle.result.winner.maskedContact} • Inscrito em{' '}
                            {formatDateTimeBRT(raffle.result.winner.joinedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="text-center sm:text-right shrink-0 px-4 py-2.5 rounded-[14px] bg-white/[0.05] border border-white/12">
                      <p className="text-[10px] uppercase tracking-[0.2em] text-white/50">
                        Resultado da Conta
                      </p>
                      <p className="font-mono text-[22px] font-bold text-emerald-300">
                        {raffle.result.audit.lastSixDigits} % {raffle.result.audit.divisor} ={' '}
                        {raffle.result.winnerSlot}
                      </p>
                    </div>
                  </div>

                  {/* Como o cálculo foi feito (exibido somente após ser sorteado) */}
                  <div className="rounded-[18px] border border-white/12 bg-black/55 p-4 sm:p-6 flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-white/65">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="uppercase tracking-[0.18em] text-white/90 font-semibold">
                          Como o cálculo foi feito • Bloco Bitcoin
                          {raffle.result.blockHeight ? ` #${raffle.result.blockHeight}` : ''}
                        </span>
                        {raffle.result.blockTimestamp && (
                          <span>
                            Minerado em: {formatDateTimeBRT(raffle.result.blockTimestamp)}
                          </span>
                        )}
                      </div>
                      <a
                        href={`https://mempool.space/block/${raffle.result.blockHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200 underline underline-offset-4"
                      >
                        <span>Conferir bloco no mempool.space</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>

                    <div className="rounded-[12px] bg-white/[0.04] border border-white/10 p-3.5">
                      <p className="text-[10px] uppercase tracking-[0.18em] text-white/45 mb-1.5">
                        1. Hash oficial do bloco (últimos 6 dígitos numéricos em destaque)
                      </p>
                      <HighlightedBitcoinHash hash={raffle.result.blockHash} />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[13px]">
                      <div className="rounded-[14px] border border-white/10 bg-white/[0.03] p-3.5">
                        <span className="text-[10px] uppercase tracking-[0.18em] text-white/45 block mb-1">
                          2. Últimos 6 dígitos numéricos
                        </span>
                        <span className="font-mono text-[22px] font-bold text-amber-300">
                          {raffle.result.audit.lastSixDigits}
                        </span>
                      </div>

                      <div className="rounded-[14px] border border-white/10 bg-white/[0.03] p-3.5">
                        <span className="text-[10px] uppercase tracking-[0.18em] text-white/45 block mb-1">
                          3. Divisão pelo nº de participantes ({raffle.result.audit.divisor})
                        </span>
                        <span className="font-mono text-[15px] text-white">
                          {raffle.result.audit.numericValue} ÷ {raffle.result.audit.divisor} ={' '}
                          {raffle.result.audit.quotient}{' '}
                          <strong className="text-emerald-300">
                            (resto {raffle.result.audit.remainder})
                          </strong>
                        </span>
                      </div>

                      <div className="rounded-[14px] border border-emerald-400/25 bg-emerald-500/10 p-3.5">
                        <span className="text-[10px] uppercase tracking-[0.18em] text-emerald-200/75 block mb-1">
                          4. Ganhador correspondente
                        </span>
                        <span className="font-semibold text-[15.5px] text-emerald-100 block">
                          Nº #{raffle.result.winnerSlot} —{' '}
                          {raffle.result.winner?.displayName ||
                            `Participante #${raffle.result.winnerSlot}`}
                        </span>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* ================================================================
                  LISTA DE PARTICIPANTES CONFIRMADOS (SEM REVELAR LIMITE DE VAGAS)
                 ================================================================ */}
              <section className="flex flex-col gap-4">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="text-[10.5px] uppercase tracking-[0.22em] text-white/45">
                      Lista Oficial de Participantes
                    </p>
                    <h2
                      className="text-[26px] sm:text-[32px] leading-tight text-white"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      Participantes Numerados ({participantCount})
                    </h2>
                  </div>

                  <span className="text-[12px] text-white/50">
                    {phase === 'open' && !registrationsClosed
                      ? 'Cada inscrito recebe um número fixo por ordem de entrada'
                      : 'Lista congelada para o sorteio'}
                  </span>
                </div>

                {raffle.participants.length === 0 ? (
                  <div className="rounded-[22px] border border-dashed border-white/15 bg-white/[0.02] py-12 px-6 text-center flex flex-col items-center gap-2">
                    <div className="w-12 h-12 rounded-full border border-white/15 bg-white/[0.04] flex items-center justify-center text-white/45 mb-1">
                      <Users className="w-5 h-5" />
                    </div>
                    <p className="text-[15px] text-white/80 font-medium">
                      Nenhum participante inscrito ainda
                    </p>
                    <p className="text-[13px] text-white/45 max-w-md">
                      Assim que você clicar em participar, seu nome e seu número fixo aparecerão
                      automaticamente aqui com o horário exato de entrada.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {raffle.participants.map((participant) => {
                      const isWinner =
                        phase === 'completed' && raffle.result?.winnerSlot === participant.slot;
                      const isMe = Boolean(
                        currentUser && participant.userId === currentUser.id
                      );

                      return (
                        <div
                          key={participant.slot}
                          className={`relative rounded-[22px] p-5 border transition-all flex flex-col justify-between gap-4 ${
                            isWinner
                              ? 'border-amber-300/65 bg-gradient-to-b from-amber-400/15 via-emerald-500/10 to-black/60 shadow-[0_18px_50px_rgba(251,191,36,0.18)]'
                              : 'border-white/18 bg-white/[0.045]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`px-3 py-1 rounded-full font-mono text-[12px] font-bold tracking-wider border ${
                                isWinner
                                  ? 'bg-amber-300 text-black border-amber-200'
                                  : 'bg-white/12 text-white border-white/20'
                              }`}
                            >
                              NÚMERO #{participant.slot}
                            </span>

                            {isWinner ? (
                              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-amber-300">
                                <Crown className="w-3.5 h-3.5" />
                                Vencedor
                              </span>
                            ) : isMe ? (
                              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-200">
                                Você
                              </span>
                            ) : (
                              <span className="text-[10.5px] uppercase tracking-[0.16em] text-emerald-300/80">
                                Confirmado
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3.5">
                            <div
                              className={`w-12 h-12 rounded-full flex items-center justify-center font-semibold text-[15px] shrink-0 border ${
                                isWinner
                                  ? 'bg-amber-300 text-black border-amber-200'
                                  : 'bg-white/10 text-white border-white/20'
                              }`}
                            >
                              {participant.initials}
                            </div>
                            <div className="min-w-0">
                              <p className="text-[16px] font-medium text-white truncate">
                                {participant.displayName}
                              </p>
                              <p className="text-[12px] text-white/55 truncate">
                                {participant.maskedContact}
                              </p>
                            </div>
                          </div>

                          <div className="pt-3 border-t border-white/10 flex items-center justify-between text-[11px] text-white/45">
                            <span>Entrada registrada</span>
                            <span className="font-mono text-white/60">
                              {formatDateTimeBRT(participant.joinedAt)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* ================================================================
                  REGRA MATEMÁTICA EXPLICADA (SEM EXPOR LIMITE FIXO)
                 ================================================================ */}
              <section className="rounded-[24px] border border-white/12 bg-white/[0.025] p-5 sm:p-7 flex flex-col gap-5">
                <div>
                  <p className="text-[10.5px] uppercase tracking-[0.22em] text-sky-300/80">
                    Como funciona • 100% Transparente e Verificável
                  </p>
                  <h2
                    className="text-[25px] sm:text-[30px] leading-tight text-white mt-0.5"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    Fórmula Oficial via Bloco da Rede Bitcoin
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {[
                    {
                      step: '01',
                      title: 'Hash do Bloco',
                      desc: 'Usamos o hash público do 1º bloco da rede Bitcoin minerado após o horário alvo (verificável no mempool.space).',
                    },
                    {
                      step: '02',
                      title: 'Últimos 6 Dígitos',
                      desc: 'Extraímos apenas os números (0–9) do hash e pegamos os últimos 6 dígitos (ex.: 483521).',
                    },
                    {
                      step: '03',
                      title: 'Resto pelos Participantes',
                      desc: 'Calculamos o resto exato da divisão pelo número de participantes: numero % numero_de_participantes.',
                    },
                    {
                      step: '04',
                      title: 'Vencedor Exato',
                      desc: 'O resto obtido corresponde diretamente ao número fixo do participante vencedor (#0, #1, #2...).',
                    },
                  ].map((item) => (
                    <div
                      key={item.step}
                      className="rounded-[16px] border border-white/10 bg-black/40 p-4 flex flex-col gap-2"
                    >
                      <span className="font-mono text-[11px] font-bold text-amber-300 tracking-widest">
                        PASSO {item.step}
                      </span>
                      <h3 className="text-[15px] font-medium text-white">{item.title}</h3>
                      <p className="text-[12.5px] text-white/55 leading-relaxed">{item.desc}</p>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {/* Modal de Login já existente no site (sem recriar autenticação) */}
      <FotoLinkAuthModal
        open={authModalOpen}
        user={currentUser}
        orders={userOrders}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={async (loggedUser) => {
          setCurrentUser(loggedUser);
          await syncAuth();
          await fetchRaffle(true);
        }}
        onLogout={async () => {
          setCurrentUser(null);
          setUserOrders([]);
          await fetchRaffle(true);
        }}
      />
    </main>
  );
}
