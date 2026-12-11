'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Aperture,
  ArrowUpRight,
  Download,
  Eye,
  EyeOff,
  LogOut,
  ShieldCheck,
  ShoppingBag,
  User,
  X,
} from 'lucide-react';
import {
  FotoLinkOrder,
  SessionUser,
  formatCurrencyBRL,
  formatEventDateBR,
  formatFotoLinkPhone,
  normalizeBrazilPhone,
} from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';

interface FotoLinkAuthModalProps {
  open: boolean;
  user: SessionUser | null;
  orders: FotoLinkOrder[];
  onClose: () => void;
  onAuthSuccess: (user: SessionUser) => void;
  onLogout: () => void;
  onOpenAdmin?: () => void;
}

export default function FotoLinkAuthModal({
  open,
  user,
  orders,
  onClose,
  onAuthSuccess,
  onLogout,
  onOpenAdmin,
}: FotoLinkAuthModalProps) {
  const [phoneDigits, setPhoneDigits] = useState('');
  const [phoneStatus, setPhoneStatus] = useState<'idle' | 'checking' | 'exists' | 'new'>('idle');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live check whether this phone already exists so we show the Name input only when creating a new account
  useEffect(() => {
    if (!open || user) return;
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
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, phoneDigits, user]);

  useEffect(() => {
    if (!open) {
      setError(null);
      setShowPassword(false);
    }
  }, [open]);

  if (!open) return null;

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextRaw = e.target.value;
    const prevFormatted = formatFotoLinkPhone(phoneDigits);
    let nextDigits = normalizeBrazilPhone(nextRaw);

    if (nextRaw.length < prevFormatted.length && nextDigits.length === phoneDigits.length) {
      nextDigits = phoneDigits.slice(0, -1);
    }

    setPhoneDigits(nextDigits);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (phoneDigits.length < 10) {
      setError('Digite seu número com DDD.');
      return;
    }
    if (phoneStatus === 'new' && fullName.trim().length < 2) {
      setError('Digite seu nome para criar sua conta.');
      return;
    }
    if (password.length < 4) {
      setError('A senha precisa ter pelo menos 4 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/fotolink/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneDigits,
          password,
          name: fullName.trim() || undefined,
          mode: 'auto',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (typeof data?.error === 'string' && data.error.toLowerCase().includes('nome')) {
          setPhoneStatus('new');
        }
        setError(data?.error || 'Não foi possível entrar.');
        return;
      }

      playUiSoundEffect('accordion-open');
      setPassword('');
      setFullName('');
      onAuthSuccess(data.user);
      onClose();
    } catch {
      setError('Erro de conexão ao autenticar.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogoutClick = async () => {
    await fetch('/api/fotolink/auth', { method: 'DELETE' }).catch(() => {});
    playUiSoundEffect('menu-close');
    onLogout();
    onClose();
  };

  const userClicks = typeof user?.clicks === 'number' ? user.clicks : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 bg-black/80 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[420px] rounded-[24px] border border-white/15 bg-[#0b0b0d]/95 p-7 sm:p-8 text-white shadow-[0_32px_90px_rgba(0,0,0,0.9)] select-text"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar"
          className="absolute top-5 right-5 w-9 h-9 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/75 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {!user ? (
          <>
            <div className="mb-6">
              <h2
                className="text-[30px] leading-tight font-normal tracking-[0.06em] uppercase"
                style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
              >
                {phoneStatus === 'new' ? 'Criar Conta' : 'Acessar Conta'}
              </h2>
              <p className="text-[13px] text-white/55 mt-1.5 leading-relaxed">
                Entre com seu telefone e senha para acessar suas fotos compradas. Se for seu
                primeiro acesso, criamos sua conta na hora.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fotolink-auth-phone"
                  className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                >
                  Telefone / WhatsApp
                </label>
                <input
                  id="fotolink-auth-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="( 31 ) 9 9000-0000"
                  value={formatFotoLinkPhone(phoneDigits)}
                  onChange={handlePhoneChange}
                  maxLength={19}
                  className="fotolink-dark-input w-full h-12 px-4 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 transition-all"
                />
                {phoneStatus === 'exists' && (
                  <p className="text-[12px] text-emerald-300/90 pl-1">
                    Conta encontrada — digite sua senha para entrar.
                  </p>
                )}
                {phoneStatus === 'new' && (
                  <p className="text-[12px] text-white/65 pl-1">
                    Primeiro acesso — informe seu nome e crie uma senha.
                  </p>
                )}
              </div>

              {/* Name input shown when creating a new account */}
              {phoneStatus === 'new' && (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="fotolink-auth-name"
                    className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                  >
                    Seu Nome
                  </label>
                  <input
                    id="fotolink-auth-name"
                    type="text"
                    autoComplete="name"
                    placeholder="Como devemos te chamar?"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setError(null);
                    }}
                    maxLength={80}
                    required
                    className="fotolink-dark-input w-full h-12 px-4 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 transition-all"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="fotolink-auth-password"
                  className="text-[11px] uppercase tracking-[0.18em] text-white/55 pl-1"
                >
                  Senha
                </label>
                <div className="relative">
                  <input
                    id="fotolink-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={phoneStatus === 'new' ? 'new-password' : 'current-password'}
                    placeholder={
                      phoneStatus === 'new' ? 'Crie uma senha (mín. 4 caracteres)' : 'Sua senha'
                    }
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError(null);
                    }}
                    className="fotolink-dark-input w-full h-12 pl-4 pr-24 rounded-[14px] bg-[#16161b] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55 transition-all"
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

              {error && (
                <p className="text-[12.5px] text-red-400 bg-red-500/10 border border-red-500/25 rounded-[12px] px-3.5 py-2.5">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="mt-1 w-full h-12 rounded-[14px] bg-white text-black font-medium text-[13px] uppercase tracking-[0.2em] hover:bg-white/90 active:scale-[0.985] disabled:opacity-50 transition-all cursor-pointer"
              >
                {submitting
                  ? 'Verificando...'
                  : phoneStatus === 'new'
                    ? 'Criar Conta e Entrar'
                    : 'Entrar'}
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-col gap-5">
            {/* User Profile Header (Name + Phone) */}
            <div className="flex items-center gap-3.5 pr-8">
              <div className="w-12 h-12 rounded-full border border-white/20 bg-white/10 flex items-center justify-center shrink-0">
                {user.role === 'admin' ? (
                  <ShieldCheck className="w-5 h-5 text-white" />
                ) : (
                  <User className="w-5 h-5 text-white" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-[0.22em] text-white/45">
                  {user.role === 'admin' ? 'Administrador' : 'Minha Conta'}
                </p>
                <p className="text-[18px] text-white font-medium leading-tight truncate">
                  {user.name || formatFotoLinkPhone(user.phone)}
                </p>
                {user.name && (
                  <p className="text-[12.5px] text-white/55 mt-0.5">
                    {formatFotoLinkPhone(user.phone)}
                  </p>
                )}
              </div>
            </div>

            {/* Clicks Points Card */}
            <div className="rounded-[16px] border border-white/14 bg-white/[0.04] px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full border border-white/20 bg-white/10 flex items-center justify-center text-white shrink-0">
                  <Aperture className="w-4.5 h-4.5" />
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.22em] text-white/45">
                    Seus Pontos
                  </p>
                  <p className="text-[15.5px] font-semibold text-white">
                    {userClicks} {userClicks === 1 ? 'click' : 'clicks'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full border border-white/12 bg-black/40 text-[10px] uppercase tracking-[0.18em] text-white/55">
                Em breve
              </span>
            </div>

            {user.role === 'admin' && onOpenAdmin && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdmin();
                }}
                className="w-full h-12 rounded-[14px] bg-white text-black font-medium text-[12.5px] uppercase tracking-[0.2em] hover:bg-white/90 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Abrir Painel Admin</span>
              </button>
            )}

            <div className="border-t border-white/10 pt-4">
              <div className="flex items-center gap-2 mb-3">
                <ShoppingBag className="w-4 h-4 text-white/60" />
                <h3 className="text-[11.5px] uppercase tracking-[0.2em] text-white/70">
                  Minhas Compras ({orders.length})
                </h3>
              </div>

              {orders.length === 0 ? (
                <div className="rounded-[14px] border border-white/10 bg-white/[0.03] px-4 py-5 text-center text-[13px] text-white/50">
                  Nenhuma compra finalizada nesta conta ainda.
                </div>
              ) : (
                <div className="flex flex-col gap-2.5 max-h-60 overflow-y-auto pr-1">
                  {orders.map((order) => (
                    <Link
                      key={order.id}
                      href={`/fotolink/pedido/${encodeURIComponent(order.id)}`}
                      onClick={() => {
                        playUiSoundEffect('accordion-open');
                        onClose();
                      }}
                      className="group rounded-[14px] border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] hover:border-white/30 px-4 py-3 flex items-center justify-between gap-3 transition-all"
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] text-white font-medium truncate">
                          {order.eventName}
                        </p>
                        <p className="text-[11.5px] text-white/50 mt-0.5">
                          {order.photoIds.length}{' '}
                          {order.photoIds.length === 1 ? 'foto' : 'fotos'} •{' '}
                          {formatEventDateBR((order.paidAt || order.createdAt).slice(0, 10))}
                        </p>
                        <span className="mt-1 inline-flex items-center gap-1 text-[10.5px] uppercase tracking-[0.16em] text-emerald-300">
                          <Download className="w-3 h-3" />
                          <span>Baixar originais</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[13px] text-white/90 font-medium">
                          {formatCurrencyBRL(order.total)}
                        </span>
                        <ArrowUpRight className="w-4 h-4 text-white/45 group-hover:text-white transition-colors" />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleLogoutClick}
              className="w-full h-11 rounded-[14px] border border-white/15 bg-white/[0.04] hover:bg-white/10 text-white/80 hover:text-white text-[12px] uppercase tracking-[0.18em] flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sair da Conta</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
