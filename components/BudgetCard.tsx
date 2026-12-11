'use client';

import React from 'react';
import { ArrowRight } from 'lucide-react';

export type BudgetPhase = 'idle' | 'entering' | 'active' | 'exiting' | 'relighting';

export interface BudgetCardRect {
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
}

interface BudgetCardProps {
  rect: BudgetCardRect;
  menuOpen: boolean;
  firstName: string;
  phoneDigits: string;
  onChangeFirstName: (value: string) => void;
  onChangePhoneDigits: (value: string) => void;
}

/**
 * Formats Brazilian mobile phone digits into exact "( 31 ) 9 9000-0000" format.
 */
export function formatBrazilianPhone(rawDigits: string): string {
  const d = rawDigits.replace(/\D/g, '').slice(0, 11);
  if (d.length === 0) return '';
  if (d.length <= 2) return `( ${d}`;
  if (d.length === 3) return `( ${d.slice(0, 2)} ) ${d.slice(2)}`;
  if (d.length <= 7) return `( ${d.slice(0, 2)} ) ${d.slice(2, 3)} ${d.slice(3)}`;
  return `( ${d.slice(0, 2)} ) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
}

/**
 * Computes the liquid fill percentage (0..100) for the Advance button:
 * - First name entered (>= 2 chars) -> 50%
 * - Half of the phone number (6 of 11 digits) -> +25% (75% total with name)
 * - Full phone number (11 digits) -> +50% (100% total with name)
 */
export function computeBudgetFillPercent(firstName: string, phoneDigits: string): number {
  const cleanName = firstName.trim();
  const cleanDigits = phoneDigits.replace(/\D/g, '').slice(0, 11);

  const namePct = cleanName.length >= 2 ? 50 : cleanName.length === 1 ? 25 : 0;

  let phonePct = 0;
  if (cleanDigits.length <= 6) {
    phonePct = (cleanDigits.length / 6) * 25;
  } else {
    phonePct = 25 + ((cleanDigits.length - 6) / 5) * 25;
  }

  return Math.min(100, Math.round(namePct + phonePct));
}

export default function BudgetCard({
  rect,
  menuOpen,
  firstName,
  phoneDigits,
  onChangeFirstName,
  onChangePhoneDigits,
}: BudgetCardProps) {
  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Only first name: strip spaces and digits
    const cleaned = e.target.value.replace(/\s+/g, '').replace(/[0-9]/g, '');
    onChangeFirstName(cleaned);
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ' ') {
      e.preventDefault();
    }
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextRaw = e.target.value;
    const prevFormatted = formatBrazilianPhone(phoneDigits);
    let nextDigits = nextRaw.replace(/\D/g, '').slice(0, 11);

    // Allow smooth backspace over mask characters like spaces, parentheses, or hyphen
    if (nextRaw.length < prevFormatted.length && nextDigits.length === phoneDigits.length) {
      nextDigits = phoneDigits.slice(0, -1);
    }

    onChangePhoneDigits(nextDigits);
  };

  const formattedPhone = formatBrazilianPhone(phoneDigits);
  const hasStartedInput = firstName.length > 0 || phoneDigits.length > 0;
  const fillPercent = computeBudgetFillPercent(firstName, phoneDigits);
  const isReady = firstName.trim().length >= 2 && phoneDigits.length === 11;
  const isInteractive = rect.visible && !menuOpen && rect.width > 0 && rect.height > 0;

  // Match the exact corner radius drawn on the 720x1080 WebGL card canvas (28 / 720)
  const cardRadiusPx = Math.round(rect.width * (28 / 720));

  const handleAdvanceClick = () => {
    if (!isReady) return;
    // No action for now as requested
  };

  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  return (
    <div
      data-testid="budget-card"
      data-interactive={isInteractive ? 'true' : 'false'}
      aria-hidden={!isInteractive}
      className={`fixed z-15 bg-white text-neutral-950 px-7 sm:px-9 flex flex-col justify-center overflow-hidden select-text transition-opacity duration-200 ease-out ${
        isInteractive ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        borderRadius: `${cardRadiusPx}px`,
      }}
    >
      {/* Minimalist title: only "Dados" */}
      <h2
        className="mb-7 text-center text-[32px] sm:text-[36px] leading-tight font-medium text-neutral-950 tracking-[0.04em]"
        style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
      >
        Dados
      </h2>

      <div className="flex flex-col">
        <div className="flex flex-col gap-5">
          {/* First Name Input */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="budget-first-name"
              className="text-[11px] uppercase tracking-[0.18em] text-neutral-500 font-medium pl-1"
            >
              Primeiro nome
            </label>
            <input
              id="budget-first-name"
              data-testid="budget-name-input"
              type="text"
              autoComplete="given-name"
              inputMode="text"
              placeholder="Ex: Maria"
              value={firstName}
              onChange={handleNameChange}
              onKeyDown={handleNameKeyDown}
              maxLength={28}
              tabIndex={isInteractive ? 0 : -1}
              className="w-full h-12 px-4 rounded-[14px] bg-neutral-100/90 border border-neutral-200/90 text-[15.5px] text-neutral-950 placeholder:text-neutral-400 outline-none transition-all duration-200 focus:bg-white focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10"
            />
          </div>

          {/* Phone Input */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="budget-phone"
              className="text-[11px] uppercase tracking-[0.18em] text-neutral-500 font-medium pl-1"
            >
              Telefone / WhatsApp
            </label>
            <input
              id="budget-phone"
              data-testid="budget-phone-input"
              type="tel"
              autoComplete="tel-national"
              inputMode="numeric"
              placeholder="( 31 ) 9 9000-0000"
              value={formattedPhone}
              onChange={handlePhoneChange}
              maxLength={19}
              tabIndex={isInteractive ? 0 : -1}
              className="w-full h-12 px-4 rounded-[14px] bg-neutral-100/90 border border-neutral-200/90 text-[15.5px] text-neutral-950 placeholder:text-neutral-400 outline-none transition-all duration-200 focus:bg-white focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 tracking-[0.02em]"
            />
          </div>
        </div>

        {/* Liquid-Fill Advance Button: same spacing (mt-5 = gap-5), same corner radius (rounded-[14px]), same height (h-12), no shadow */}
        <div
          className={`grid transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            hasStartedInput
              ? 'grid-rows-[1fr] opacity-100 mt-5'
              : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden">
            <button
              type="button"
              disabled={!isReady}
              onClick={handleAdvanceClick}
              data-testid="budget-advance-button"
              data-fill={String(fillPercent)}
              data-ready={isReady ? 'true' : 'false'}
              tabIndex={isInteractive && isReady ? 0 : -1}
              className={`relative w-full h-12 rounded-[14px] overflow-hidden border select-none transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-900/40 ${
                isReady
                  ? 'border-black bg-black cursor-pointer active:scale-[0.985]'
                  : 'border-neutral-200 bg-neutral-100/90 cursor-not-allowed opacity-80'
              }`}
            >
              {/* Animated glossy black liquid layer filling left-to-right */}
              <div
                aria-hidden="true"
                className="absolute inset-y-0 left-0 pointer-events-none transition-[width] duration-600 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${fillPercent}%` }}
              >
                {/* Main deep glossy black liquid body */}
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{
                    background:
                      'linear-gradient(180deg, #2d2d33 0%, #111114 30%, #030304 70%, #17171c 100%)',
                  }}
                >
                  {/* Top specular glossy highlight */}
                  <div
                    className="absolute inset-x-0 top-0 h-[48%] animate-liquid-glow"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(255,255,255,0.30) 0%, rgba(255,255,255,0.08) 55%, rgba(255,255,255,0) 100%)',
                    }}
                  />

                  {/* Moving diagonal specular liquid shimmer */}
                  <div
                    className="absolute inset-y-0 w-[44%] animate-liquid-shimmer"
                    style={{
                      background:
                        'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.26) 50%, rgba(255,255,255,0) 100%)',
                    }}
                  />

                  {/* Subtle bottom caustic glow */}
                  <div
                    className="absolute inset-x-0 bottom-0 h-[26%]"
                    style={{
                      background:
                        'linear-gradient(0deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0) 100%)',
                    }}
                  />
                </div>

                {/* Animated vertical wave crest on the right liquid edge while filling */}
                {fillPercent > 0 && fillPercent < 100 && (
                  <>
                    <svg
                      viewBox="0 0 14 200"
                      preserveAspectRatio="none"
                      className="absolute top-0 -right-[11px] w-[14px] h-[200%] animate-liquid-wave"
                    >
                      <path
                        d="M0,0 L7,0 Q13,25 7,50 Q1,75 7,100 Q13,125 7,150 Q1,175 7,200 L0,200 Z"
                        fill="#0a0a0c"
                      />
                    </svg>
                    <svg
                      viewBox="0 0 14 200"
                      preserveAspectRatio="none"
                      className="absolute top-0 -right-[13px] w-[14px] h-[200%] opacity-45 animate-liquid-wave-slow"
                    >
                      <path
                        d="M0,0 L6,0 Q1,25 6,50 Q12,75 6,100 Q1,125 6,150 Q12,175 6,200 L0,200 Z"
                        fill="#26262c"
                      />
                    </svg>
                  </>
                )}
              </div>

              {/* Base (unfilled) muted label */}
              <span className="relative z-10 flex items-center justify-center gap-2 text-[13.5px] uppercase tracking-[0.22em] font-medium text-neutral-400">
                <span>Avançar</span>
                <ArrowRight className="w-4 h-4 stroke-[1.8]" />
              </span>

              {/* Clipped bright white label revealed as the black liquid fills behind it */}
              <span
                aria-hidden="true"
                className="absolute inset-0 z-20 flex items-center justify-center gap-2 text-[13.5px] uppercase tracking-[0.22em] font-medium text-white pointer-events-none transition-[clip-path] duration-600 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  clipPath: `inset(0 ${100 - fillPercent}% 0 0)`,
                }}
              >
                <span>Avançar</span>
                <ArrowRight className="w-4 h-4 stroke-[1.8]" />
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
