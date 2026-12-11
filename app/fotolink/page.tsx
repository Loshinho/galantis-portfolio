'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Calendar,
  Images,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import GalantisHeader from '@/components/GalantisHeader';
import FotoLinkAuthModal from '@/components/fotolink/FotoLinkAuthModal';
import FotoLinkAdminPanel, { AdminStats } from '@/components/fotolink/FotoLinkAdminPanel';
import PendingOrderWatcher from '@/components/fotolink/PendingOrderWatcher';
import {
  FOTOLINK_CATEGORIES,
  FotoLinkOrder,
  PublicEventSummary,
  SessionUser,
  formatCurrencyBRL,
  formatEventDateBR,
} from '@/lib/fotolink-types';
import { playUiSoundEffect } from '@/lib/sound-effects';

export default function FotoLinkPage() {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollY, setScrollY] = useState(0);

  const [menuOpen, setMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);

  const [user, setUser] = useState<SessionUser | null>(null);
  const [orders, setOrders] = useState<FotoLinkOrder[]>([]);

  const [events, setEvents] = useState<PublicEventSummary[]>([]);
  const [availableCategories, setAvailableCategories] = useState<string[]>([]);
  const [adminStats, setAdminStats] = useState<AdminStats | null>(null);
  const [loadingEvents, setLoadingEvents] = useState(true);

  // Filters: Name, Date, Category
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todas');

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

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/fotolink/events', { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data?.events)) {
        setEvents(data.events);
      }
      if (Array.isArray(data?.categories)) {
        setAvailableCategories(data.categories);
      }
      setAdminStats(data?.stats || null);
    } catch {
      // keep existing list
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    fetchAuth();
    fetchEvents();
  }, [fetchAuth, fetchEvents]);

  // Smooth scroll-driven parallax inside the scrollable page container
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setScrollY(el.scrollTop);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
    };
  }, []);

  const categoryOptions = useMemo(() => {
    const merged = new Set<string>(['Todas']);
    availableCategories.forEach((c) => merged.add(c));
    if (availableCategories.length === 0) {
      FOTOLINK_CATEGORIES.slice(0, 6).forEach((c) => merged.add(c));
    }
    return Array.from(merged);
  }, [availableCategories]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (q) {
        const matchesText =
          ev.name.toLowerCase().includes(q) ||
          ev.category.toLowerCase().includes(q) ||
          formatEventDateBR(ev.date).toLowerCase().includes(q) ||
          ev.date.includes(q);
        if (!matchesText) return false;
      }
      if (dateFilter && !ev.date.startsWith(dateFilter)) {
        return false;
      }
      if (
        selectedCategory !== 'Todas' &&
        ev.category.toLowerCase() !== selectedCategory.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [events, searchQuery, dateFilter, selectedCategory]);

  const hasActiveFilters =
    searchQuery.trim() !== '' || dateFilter !== '' || selectedCategory !== 'Todas';

  const clearFilters = () => {
    setSearchQuery('');
    setDateFilter('');
    setSelectedCategory('Todas');
  };

  const heroParallaxY = Math.min(180, scrollY * 0.28);
  const heroOpacity = Math.max(0.15, 1 - scrollY / 560);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#050505] text-white select-none">
      {/* Shared Galantis Header & Fullscreen Menu */}
      <GalantisHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        currentPage="fotolink"
        rightSlot={
          <div className="pointer-events-auto flex items-center gap-2">
            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  playUiSoundEffect('accordion-open');
                  setAdminPanelOpen(true);
                }}
                className="h-9 px-3.5 rounded-full border border-white/25 bg-white text-black hover:bg-white/90 text-[10.5px] font-medium uppercase tracking-[0.2em] flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin</span>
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
              <span>{user ? (user.role === 'admin' ? 'Conta' : 'Minhas Fotos') : 'Entrar'}</span>
            </button>
          </div>
        }
      />

      {/* Subtle spherical peripheral vignette matching the homepage WebGL optics */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            'radial-gradient(ellipse 84% 82% at 50% 50%, rgba(0,0,0,0) 56%, rgba(0,0,0,0.48) 84%, rgba(0,0,0,0.82) 100%)',
        }}
      />

      {/* Scrollable Main Content with smooth blur/scale-out when Menu opens */}
      <div
        ref={scrollContainerRef}
        className={`fixed inset-0 overflow-y-auto overflow-x-hidden transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          menuOpen ? 'scale-[0.95] blur-[8px] opacity-35 pointer-events-none' : 'scale-100 blur-0 opacity-100'
        }`}
      >
        {/* Subtle ambient parallax light without extra title clutter */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 -top-24 h-[420px] will-change-transform"
          style={{
            transform: `translate3d(0, ${heroParallaxY}px, 0)`,
            opacity: heroOpacity,
            background:
              'radial-gradient(ellipse 68% 58% at 50% 20%, rgba(255,255,255,0.07) 0%, rgba(255,255,255,0.015) 45%, rgba(0,0,0,0) 76%)',
          }}
        />

        {/* Search & Compact Secondary Filters (Nome em destaque; Data e Categoria discretos) */}
        <section className="relative z-10 pt-24 sm:pt-28 md:pt-36 px-5 sm:px-8 md:px-12 pb-7">
          <div className="max-w-6xl mx-auto">
            <div className="rounded-[20px] border border-white/12 bg-white/[0.03] backdrop-blur-md p-3 sm:p-3.5 flex flex-col gap-2.5">
              <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
                {/* Main Search by Name */}
                <div className="flex-1 relative">
                  <Search className="w-4 h-4 text-white/45 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Pesquisar evento..."
                    aria-label="Pesquisar evento por nome"
                    className="w-full h-11 pl-11 pr-9 rounded-[13px] bg-black/55 border border-white/14 text-[14px] text-white placeholder:text-white/38 outline-none focus:border-white/45 transition-colors select-text"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Limpar pesquisa"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-white/45 hover:text-white cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Smaller, subtle Date + Category filters */}
                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative flex-1 md:w-[148px]">
                    <Calendar className="w-3.5 h-3.5 text-white/35 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      value={dateFilter}
                      onChange={(e) => setDateFilter(e.target.value)}
                      aria-label="Filtrar por data"
                      className="w-full h-9 pl-8 pr-2 rounded-[11px] bg-black/45 border border-white/10 text-[11.5px] text-white/70 outline-none focus:border-white/35 transition-colors [color-scheme:dark]"
                    />
                  </div>

                  <div className="relative flex-1 md:w-[156px]">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-white/35 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={selectedCategory}
                      onChange={(e) => setSelectedCategory(e.target.value)}
                      aria-label="Filtrar por categoria"
                      className="w-full h-9 pl-8 pr-3 rounded-[11px] bg-[#0b0b0d] border border-white/10 text-[11.5px] text-white/70 outline-none focus:border-white/35 transition-colors cursor-pointer"
                    >
                      {categoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat === 'Todas' ? 'Categoria' : cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Compact subtle Category Chips */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {categoryOptions.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={`h-6.5 px-2.5 rounded-full text-[9.5px] uppercase tracking-[0.14em] border transition-all duration-300 shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white/90 text-black border-white font-medium'
                            : 'bg-transparent text-white/45 border-white/10 hover:text-white/80 hover:border-white/25'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-[10px] uppercase tracking-[0.16em] text-white/50 hover:text-white transition-colors cursor-pointer"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Events Editorial 2:3 Grid */}
        <section className="relative z-10 px-5 sm:px-8 md:px-12 pb-28">
          <div className="max-w-6xl mx-auto">
            {loadingEvents ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
                {[0, 1, 2].map((skeleton) => (
                  <div
                    key={skeleton}
                    className="aspect-[2/3] rounded-[18px] bg-white/[0.04] border border-white/10 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredEvents.length === 0 ? (
              <div className="rounded-[24px] border border-white/12 bg-white/[0.025] py-20 px-6 text-center">
                <div className="w-12 h-12 rounded-full border border-white/15 bg-white/[0.04] flex items-center justify-center mx-auto mb-4 text-white/55">
                  <Images className="w-5 h-5" />
                </div>
                <h3
                  className="text-[28px] sm:text-[32px] font-normal text-white/90 tracking-[0.06em]"
                  style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                >
                  {events.length === 0
                    ? 'Nenhum evento publicado ainda'
                    : 'Nenhum evento encontrado'}
                </h3>
                <p className="mt-2 text-[14px] text-white/50 max-w-md mx-auto">
                  {events.length === 0
                    ? 'Os eventos fotografados pela Galantis aparecerão aqui assim que forem publicados.'
                    : 'Tente alterar o nome, a data ou a categoria pesquisada.'}
                </p>

                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-6 h-11 px-6 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-[11.5px] uppercase tracking-[0.2em] text-white transition-colors cursor-pointer"
                  >
                    Ver todos os eventos
                  </button>
                ) : user?.role === 'admin' ? (
                  <button
                    type="button"
                    onClick={() => setAdminPanelOpen(true)}
                    className="mt-6 h-11 px-6 rounded-full bg-white text-black hover:bg-white/90 text-[11.5px] font-medium uppercase tracking-[0.2em] transition-all cursor-pointer"
                  >
                    Criar Primeiro Evento
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
                {filteredEvents.map((ev, index) => {
                  const bestDiscount = ev.discountTiers.reduce(
                    (max, tier) => Math.max(max, tier.discountPercent),
                    0
                  );
                  const staggerOffset =
                    index % 3 === 1
                      ? 'lg:translate-y-6'
                      : index % 3 === 2
                        ? 'lg:translate-y-2'
                        : '';

                  return (
                    <Link
                      key={ev.id}
                      href={`/fotolink/${encodeURIComponent(ev.id)}`}
                      onClick={() => playUiSoundEffect('accordion-open')}
                      className={`group relative block aspect-[2/3] rounded-[18px] overflow-hidden border border-white/14 bg-[#0d0d10] shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-white/35 hover:-translate-y-1.5 ${staggerOffset}`}
                    >
                      {/* Event Cover Image */}
                      {ev.coverUrl ? (
                        <img
                          src={ev.coverUrl}
                          alt={ev.name}
                          loading="lazy"
                          className="absolute inset-0 w-full h-full object-cover transition-transform duration-1000 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06]"
                        />
                      ) : (
                        <div className="absolute inset-0 bg-gradient-to-br from-[#1b1b20] via-[#0e0e12] to-black flex items-center justify-center">
                          <Images className="w-10 h-10 text-white/15" />
                        </div>
                      )}

                      {/* Deep Editorial Vignette Gradient */}
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0.08) 38%, rgba(0,0,0,0.45) 68%, rgba(0,0,0,0.92) 100%)',
                        }}
                      />

                      {/* Top Badges: Subtle small category + Bold Animated Gradient Discount Pill */}
                      <div className="absolute top-3.5 inset-x-3.5 flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-md border border-white/10 text-[9px] uppercase tracking-[0.16em] text-white/60">
                          {ev.category}
                        </span>

                        {bestDiscount > 0 && (
                          <span className="px-3.5 py-1.5 rounded-full fotolink-discount-badge-gradient border border-white/30 text-white text-[11px] font-extrabold uppercase tracking-[0.12em] shadow-[0_8px_24px_rgba(124,58,237,0.55)]">
                            Até {bestDiscount}% OFF
                          </span>
                        )}
                      </div>

                      {/* Bottom Info */}
                      <div className="absolute bottom-0 inset-x-0 p-5 sm:p-6 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-[9.5px] uppercase tracking-[0.16em] text-white/45">
                          <span>{formatEventDateBR(ev.date)}</span>
                          <span>
                            {ev.photoCount} {ev.photoCount === 1 ? 'foto' : 'fotos'}
                          </span>
                        </div>

                        <h3
                          className="text-[28px] sm:text-[31px] leading-[1.08] font-normal text-white tracking-[0.03em]"
                          style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                        >
                          {ev.name}
                        </h3>

                        <div className="pt-2 mt-1 border-t border-white/15 flex items-center justify-between">
                          <div>
                            <p className="text-[10px] uppercase tracking-[0.2em] text-white/45">
                              A partir de
                            </p>
                            <p className="text-[15px] text-white/95 font-medium">
                              {formatCurrencyBRL(ev.pricePerPhoto)}
                              <span className="text-[11.5px] text-white/50 font-normal">
                                {' '}
                                / foto
                              </span>
                            </p>
                          </div>

                          <span className="w-10 h-10 rounded-full border border-white/25 bg-white/10 group-hover:bg-white group-hover:text-black flex items-center justify-center transition-all duration-500">
                            <ArrowUpRight className="w-4 h-4" />
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Automatic Payment Confirmation & Redirect Watcher */}
      <PendingOrderWatcher onRefreshAuth={fetchAuth} />

      {/* Login / Minha Conta Modal */}
      <FotoLinkAuthModal
        open={authModalOpen}
        user={user}
        orders={orders}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={async (loggedUser) => {
          setUser(loggedUser);
          await fetchAuth();
          await fetchEvents();
          if (loggedUser.role === 'admin') {
            setAdminPanelOpen(true);
          }
        }}
        onLogout={async () => {
          setUser(null);
          setOrders([]);
          setAdminPanelOpen(false);
          setAdminStats(null);
          await fetchEvents();
        }}
        onOpenAdmin={() => setAdminPanelOpen(true)}
      />

      {/* Admin Panel Modal */}
      {user?.role === 'admin' && (
        <FotoLinkAdminPanel
          open={adminPanelOpen}
          events={events}
          stats={adminStats}
          onClose={() => setAdminPanelOpen(false)}
          onRefreshEvents={fetchEvents}
        />
      )}
    </main>
  );
}
