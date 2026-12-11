'use client';

import React, { useCallback, useState } from 'react';
import GalantisHeader from '@/components/GalantisHeader';
import InfinitePortfolioCanvas from '@/components/InfinitePortfolioCanvas';
import BudgetCard, { BudgetCardRect, BudgetPhase } from '@/components/BudgetCard';

const INITIAL_BUDGET_RECT: BudgetCardRect = {
  left: 0,
  top: 0,
  width: 0,
  height: 0,
  visible: false,
};

export default function HomePage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [budgetPhase, setBudgetPhase] = useState<BudgetPhase>('idle');
  const [budgetCardRect, setBudgetCardRect] = useState<BudgetCardRect>(INITIAL_BUDGET_RECT);
  const [budgetFirstName, setBudgetFirstName] = useState('');
  const [budgetPhoneDigits, setBudgetPhoneDigits] = useState('');

  const isBudgetActive = budgetPhase === 'entering' || budgetPhase === 'active';

  const handleSelectBudget = useCallback(() => {
    setMenuOpen(false);
    setBudgetFirstName('');
    setBudgetPhoneDigits('');
    setBudgetCardRect(INITIAL_BUDGET_RECT);
    setBudgetPhase('entering');
  }, []);

  const handleSelectHome = useCallback(() => {
    setMenuOpen(false);
    setBudgetPhase((prev) => {
      if (prev === 'active') return 'exiting';
      if (prev === 'entering') return 'relighting';
      return prev;
    });
  }, []);

  const handleBlackoutComplete = useCallback(() => {
    setBudgetPhase((prev) => (prev === 'entering' ? 'active' : prev));
  }, []);

  const handleBudgetExitComplete = useCallback(() => {
    setBudgetPhase((prev) => (prev === 'exiting' ? 'relighting' : prev));
  }, []);

  const handleRelightComplete = useCallback(() => {
    setBudgetPhase((prev) => (prev === 'relighting' ? 'idle' : prev));
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-black select-none">
      <GalantisHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((prev) => !prev)}
        isBudgetActive={isBudgetActive}
        onSelectBudget={handleSelectBudget}
        onSelectHome={handleSelectHome}
      />

      <InfinitePortfolioCanvas
        menuOpen={menuOpen}
        budgetPhase={budgetPhase}
        budgetFirstName={budgetFirstName}
        budgetPhoneDigits={budgetPhoneDigits}
        onBlackoutComplete={handleBlackoutComplete}
        onBudgetExitComplete={handleBudgetExitComplete}
        onRelightComplete={handleRelightComplete}
        onBudgetCardRectChange={setBudgetCardRect}
      />

      {budgetPhase === 'active' && (
        <BudgetCard
          rect={budgetCardRect}
          menuOpen={menuOpen}
          firstName={budgetFirstName}
          phoneDigits={budgetPhoneDigits}
          onChangeFirstName={setBudgetFirstName}
          onChangePhoneDigits={setBudgetPhoneDigits}
        />
      )}
    </main>
  );
}
