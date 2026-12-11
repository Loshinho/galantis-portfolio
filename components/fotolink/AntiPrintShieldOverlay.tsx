'use client';

import React from 'react';

interface AntiPrintShieldOverlayProps {
  onContinue: () => void;
  zIndexClass?: string;
}

/**
 * Minimalist anti-print curtain: shows ONLY a crossed-out screen/capture icon
 * and a "Continuar visualizando" button, with no extra text.
 */
export default function AntiPrintShieldOverlay({
  onContinue,
  zIndexClass = 'z-50',
}: AntiPrintShieldOverlayProps) {
  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-[#040405] flex flex-col items-center justify-center gap-8 px-6`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Screen / Screenshot Frame with Diagonal Slash */}
      <div
        aria-hidden="true"
        className="w-24 h-24 rounded-full border border-white/15 bg-white/[0.04] flex items-center justify-center text-white/90"
      >
        <svg
          viewBox="0 0 48 48"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-12 h-12"
        >
          {/* Monitor / Screen frame */}
          <rect
            x="6"
            y="10"
            width="36"
            height="24"
            rx="4"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeOpacity="0.85"
          />
          {/* Capture corner brackets inside screen */}
          <path
            d="M12 18V15H15M33 15H36V18M36 26V29H33M15 29H12V26"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity="0.55"
          />
          {/* Monitor stand */}
          <path
            d="M18 39H30M24 34V39"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeOpacity="0.85"
          />
          {/* Diagonal block slash */}
          <path
            d="M9 9L39 39"
            stroke="#040405"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M9 9L39 39"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </svg>
      </div>

      <button
        type="button"
        onClick={onContinue}
        className="h-11 px-7 rounded-full bg-white text-black text-[11.5px] font-semibold uppercase tracking-[0.2em] hover:bg-white/90 active:scale-[0.98] transition-all cursor-pointer"
      >
        Continuar visualizando
      </button>
    </div>
  );
}
