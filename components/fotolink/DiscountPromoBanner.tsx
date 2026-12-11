'use client';

import React from 'react';
import { Check, Percent, Tag } from 'lucide-react';
import { DiscountTier } from '@/lib/fotolink-types';

interface DiscountPromoBannerProps {
  tiers: DiscountTier[];
  selectedCount?: number;
}

export default function DiscountPromoBanner({
  tiers,
  selectedCount = 0,
}: DiscountPromoBannerProps) {
  const sortedTiers = [...tiers]
    .filter((t) => t.minPhotos > 0 && t.discountPercent > 0)
    .sort((a, b) => a.minPhotos - b.minPhotos);

  if (sortedTiers.length === 0) return null;

  const maxDiscount = sortedTiers.reduce(
    (max, tier) => Math.max(max, tier.discountPercent),
    0
  );

  // Determine active tier and next tier based on current cart selection
  let activeTierId: string | null = null;
  for (const tier of sortedTiers) {
    if (selectedCount >= tier.minPhotos) {
      activeTierId = tier.id;
    }
  }
  const nextTier = sortedTiers.find((t) => t.minPhotos > selectedCount) || null;
  const activeTier = sortedTiers.find((t) => t.id === activeTierId) || null;

  return (
    <section
      aria-label="Descontos progressivos"
      className="relative rounded-[18px] sm:rounded-[24px] p-[1.5px] fotolink-discount-gradient shadow-[0_14px_42px_rgba(124,58,237,0.3)] sm:shadow-[0_22px_65px_rgba(124,58,237,0.32)] overflow-hidden"
    >
      {/* Animated diagonal glossy shimmer sweep */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/20 to-transparent animate-fotolink-shimmer"
      />

      <div className="relative rounded-[16.5px] sm:rounded-[22.5px] bg-black/20 backdrop-blur-[6px] p-2 sm:p-3 flex flex-col lg:flex-row items-stretch gap-2 sm:gap-3">
        {/* Left Highlight Callout Card */}
        <div className="relative flex-1 rounded-[13px] sm:rounded-[18px] bg-black/32 border border-white/18 px-3.5 py-3 sm:px-7 sm:py-6 flex items-center gap-3 sm:gap-5 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-12 w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-fuchsia-400/20 blur-3xl"
          />

          {/* Floating Discount Tag Emblem */}
          <div className="relative shrink-0 w-10 h-10 sm:w-16 sm:h-16 rounded-[12px] sm:rounded-[18px] bg-white/15 border border-white/30 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.35)] animate-fotolink-float">
            <Tag className="w-5 h-5 sm:w-8 sm:h-8 text-white stroke-[2]" />
            <span className="absolute -top-1.5 -right-1.5 sm:-top-2 sm:-right-2 w-4.5 h-4.5 sm:w-6 sm:h-6 rounded-full bg-white text-[#6d28d9] flex items-center justify-center shadow-md">
              <Percent className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 stroke-[2.8]" />
            </span>
          </div>

          <div className="relative z-10 min-w-0">
            <p className="text-[9px] sm:text-[10.5px] uppercase tracking-[0.22em] text-fuchsia-200 font-semibold mb-0.5 sm:mb-1">
              Desconto Progressivo
            </p>

            <h2 className="text-[16px] sm:text-[28px] xl:text-[34px] font-extrabold uppercase tracking-[0.02em] leading-[1.08] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.35)]">
              Ganhe até {maxDiscount}% de desconto
            </h2>

            <p className="mt-1 text-[11.5px] sm:text-[15px] text-white/85 font-medium leading-snug">
              {activeTier ? (
                <span>
                  Você já ativou{' '}
                  <strong className="text-white underline decoration-fuchsia-300 underline-offset-4">
                    {activeTier.discountPercent}% OFF
                  </strong>
                  {nextTier
                    ? ` • +${nextTier.minPhotos - selectedCount} para ${nextTier.discountPercent}% OFF!`
                    : ' — desconto máximo liberado!'}
                </span>
              ) : selectedCount > 0 && nextTier ? (
                <span>
                  Faltam só{' '}
                  <strong className="text-white">
                    {nextTier.minPhotos - selectedCount}{' '}
                    {nextTier.minPhotos - selectedCount === 1 ? 'foto' : 'fotos'}
                  </strong>{' '}
                  para {nextTier.discountPercent}% OFF!
                </span>
              ) : (
                'Compre mais e economize!'
              )}
            </p>
          </div>
        </div>

        {/* Right Tier Blocks — Compact horizontal row on mobile, large bold cards on desktop */}
        <div
          className={`grid gap-1.5 sm:gap-3 shrink-0 ${
            sortedTiers.length === 1
              ? 'grid-cols-1 sm:min-w-[160px]'
              : sortedTiers.length === 2
                ? 'grid-cols-2 lg:flex'
                : sortedTiers.length === 3
                  ? 'grid-cols-3 lg:flex'
                  : 'grid-cols-2 sm:grid-cols-4 lg:flex'
          }`}
        >
          {sortedTiers.map((tier) => {
            const isActive = activeTierId === tier.id;
            const isReached = selectedCount >= tier.minPhotos;

            return (
              <div
                key={tier.id}
                className={`relative rounded-[12px] sm:rounded-[18px] px-2.5 py-2.5 sm:px-5 sm:py-5 lg:min-w-[126px] flex flex-col items-center justify-center text-center transition-all duration-500 ${
                  isActive
                    ? 'bg-white text-[#4c1d95] border-2 border-white shadow-[0_10px_28px_rgba(255,255,255,0.35)] scale-[1.02]'
                    : isReached
                      ? 'bg-white/22 text-white border border-white/40'
                      : 'bg-black/32 text-white border border-white/18 hover:bg-black/22 hover:border-white/35'
                }`}
              >
                {isActive && (
                  <span className="absolute top-1.5 right-1.5 sm:top-2 sm:right-2 w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-[#6d28d9] text-white flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 sm:w-3 sm:h-3 stroke-[3]" />
                  </span>
                )}

                <div className="flex items-start justify-center leading-none">
                  <span className="text-[24px] sm:text-[42px] font-extrabold tracking-tight leading-none">
                    {tier.discountPercent}
                  </span>
                  <span
                    className={`text-[12px] sm:text-[18px] font-bold mt-0.5 sm:mt-1 ml-0.5 ${
                      isActive ? 'text-[#7c3aed]' : 'text-fuchsia-200'
                    }`}
                  >
                    %
                  </span>
                </div>

                <p
                  className={`mt-1 sm:mt-2 text-[10px] sm:text-[12.5px] leading-tight font-medium ${
                    isActive ? 'text-[#4c1d95]/85' : 'text-white/80'
                  }`}
                >
                  ao comprar{' '}
                  <br className="hidden sm:inline" />
                  <strong className={isActive ? 'text-[#3b0764]' : 'text-white'}>
                    {tier.minPhotos} {tier.minPhotos === 1 ? 'foto' : 'fotos'}
                  </strong>
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
