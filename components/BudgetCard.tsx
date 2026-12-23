'use client';

import React from 'react';
import BudgetSteps from './BudgetSteps';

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
}

export default function BudgetCard({
  rect,
  menuOpen,
}: BudgetCardProps) {
  const isInteractive = rect.visible && !menuOpen && rect.width > 0 && rect.height > 0;

  // Match the exact corner radius drawn on the 720x1080 WebGL card canvas (28 / 720)
  const cardRadiusPx = Math.round(rect.width * (28 / 720));

  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  // We need to inject a spin function. Since BudgetCard doesn't have direct access to canvas state,
  // we can use a small trick: dispatch a custom event that InfinitePortfolioCanvas listens to.
  const handleSpin = (direction: 'next' | 'prev') => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fotolink-budget-spin', { detail: { direction } }));
    }
  };

  return (
    <div
      data-testid="budget-card"
      data-interactive={isInteractive ? 'true' : 'false'}
      aria-hidden={!isInteractive}
      className={`fixed z-15 bg-white text-neutral-950 px-7 sm:px-9 py-8 flex flex-col overflow-hidden select-text transition-opacity duration-200 ease-out ${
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
      <BudgetSteps
        onSpinNext={() => handleSpin('next')}
        onSpinPrev={() => handleSpin('prev')}
      />
    </div>
  );
}