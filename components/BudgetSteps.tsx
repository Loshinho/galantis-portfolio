import React, { useState, useEffect, useCallback } from 'react';
import { ArrowRight, ArrowLeft, Loader2, CheckCircle2, ChevronRight } from 'lucide-react';
import { playUiSoundEffect } from '@/lib/sound-effects';
import FotoLinkAuthModal from '@/components/fotolink/FotoLinkAuthModal';
import { SessionUser, FotoLinkOrder } from '@/lib/fotolink-types';
import {
  CATEGORIAS_EVENTOS, CATEGORIAS_ENSAIOS,
  TABELA_EVENTOS_PADRAO, TABELA_CASAMENTO, TABELA_BATIZADO,
  TABELA_ENSAIOS, TABELA_NEWBORN,
  BudgetFormat, BudgetServiceType
} from '@/lib/budget-data';

interface BudgetStepsProps {
  onSpinNext: () => void;
  onSpinPrev: () => void;
}

export default function BudgetSteps({ onSpinNext, onSpinPrev }: BudgetStepsProps) {
  const [step, setStep] = useState(0);
  const [format, setFormat] = useState<BudgetFormat | null>(null);
  const [serviceType, setServiceType] = useState<BudgetServiceType | null>(null);
  const [category, setCategory] = useState<string | null>(null);

  // Auth state
  const [user, setUser] = useState<SessionUser | null>(null);
  const [orders, setOrders] = useState<FotoLinkOrder[]>([]);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  // Time state for Events
  const [eventHours, setEventHours] = useState(1.5);

  useEffect(() => {
    // Check initial auth state
    const checkAuth = async () => {
      try {
        const res = await fetch('/api/fotolink/auth');
        const data = await res.json();
        if (data?.user) {
          setUser(data.user);
          if (data.orders) setOrders(data.orders);
          // If already logged in, jump to step 1
          setStep(1);
        }
      } catch (e) {
        // error
      } finally {
        setIsCheckingAuth(false);
      }
    };
    checkAuth();
  }, []);

  const handleNext = (nextStep: number) => {
    playUiSoundEffect('feedback-step');
    onSpinNext();
    setTimeout(() => setStep(nextStep), 150); // slight delay to sync with spin
  };

  const handlePrev = (prevStep: number) => {
    playUiSoundEffect('accordion-close');
    onSpinPrev();
    setTimeout(() => setStep(prevStep), 150);
  };

  const renderAuthStep = () => (
    <div className="flex flex-col h-full animate-fade-in">
      <h2 className="text-[28px] sm:text-[32px] font-medium leading-tight mb-4" style={{ fontFamily: 'var(--font-cormorant)' }}>
        Identificação
      </h2>
      <p className="text-neutral-500 text-[13px] mb-8">
        Para iniciar seu orçamento, precisamos te identificar. Se já tem uma conta FotoLink, basta fazer login.
      </p>

      {isCheckingAuth ? (
        <div className="flex flex-col items-center justify-center py-10 opacity-50">
          <Loader2 className="w-6 h-6 animate-spin mb-3" />
          <span className="text-[11px] uppercase tracking-[0.2em]">Verificando...</span>
        </div>
      ) : (
        <button
          onClick={() => setIsAuthModalOpen(true)}
          className="w-full h-12 rounded-[14px] bg-black text-white font-medium text-[13px] uppercase tracking-[0.1em] hover:bg-neutral-800 transition-colors"
        >
          Fazer Login / Criar Conta
        </button>
      )}

      <FotoLinkAuthModal
        open={isAuthModalOpen}
        user={user}
        orders={orders}
        onClose={() => setIsAuthModalOpen(false)}
        onAuthSuccess={(loggedUser) => {
          setUser(loggedUser);
          setIsAuthModalOpen(false);
          handleNext(1);
        }}
        onLogout={() => setUser(null)}
      />
    </div>
  );

  const renderFormatStep = () => (
    <div className="flex flex-col h-full animate-fade-in">
      <button onClick={() => handlePrev(0)} className="self-start text-neutral-400 mb-2 p-1 hover:text-black transition-colors"><ArrowLeft className="w-5 h-5"/></button>
      <h2 className="text-[28px] font-medium mb-6" style={{ fontFamily: 'var(--font-cormorant)' }}>O que você procura?</h2>

      <div className="grid grid-cols-2 gap-4 flex-1">
        <button
          onClick={() => { setFormat('fotos'); handleNext(2); }}
          className="border border-neutral-200 rounded-[18px] p-5 flex flex-col items-center justify-center gap-3 hover:border-black hover:bg-neutral-50 transition-all group"
        >
          <div className="w-12 h-12 rounded-full bg-neutral-100 flex items-center justify-center group-hover:bg-black group-hover:text-white transition-colors">📸</div>
          <span className="text-[14px] font-medium tracking-[0.1em] uppercase">Fotos</span>
        </button>

        <button
          disabled
          className="border border-neutral-100 bg-neutral-50/50 rounded-[18px] p-5 flex flex-col items-center justify-center gap-3 opacity-60 cursor-not-allowed"
        >
          <div className="w-12 h-12 rounded-full bg-neutral-200 flex items-center justify-center text-neutral-400">🎥</div>
          <span className="text-[14px] font-medium tracking-[0.1em] uppercase text-neutral-400">Vídeos (Em breve)</span>
        </button>
      </div>
    </div>
  );

  const renderServiceTypeStep = () => (
    <div className="flex flex-col h-full animate-fade-in">
      <button onClick={() => handlePrev(1)} className="self-start text-neutral-400 mb-2 p-1 hover:text-black transition-colors"><ArrowLeft className="w-5 h-5"/></button>
      <h2 className="text-[28px] font-medium mb-6" style={{ fontFamily: 'var(--font-cormorant)' }}>Qual tipo de serviço?</h2>

      <div className="flex flex-col gap-3">
        <button
          onClick={() => { setServiceType('eventos'); handleNext(3); }}
          className="w-full text-left border border-neutral-200 rounded-[16px] p-5 hover:border-black transition-colors flex items-center justify-between group"
        >
          <div>
            <h3 className="text-[15px] font-semibold mb-1 uppercase tracking-[0.08em]">Eventos</h3>
            <p className="text-[12px] text-neutral-500">Cobertura de festas, casamentos, batizados, etc.</p>
          </div>
          <ChevronRight className="w-5 h-5 text-neutral-300 group-hover:text-black transition-colors" />
        </button>

        <button
          onClick={() => { setServiceType('ensaios'); handleNext(3); }}
          className="w-full text-left border border-neutral-200 rounded-[16px] p-5 hover:border-black transition-colors flex items-center justify-between group"
        >
          <div>
            <h3 className="text-[15px] font-semibold mb-1 uppercase tracking-[0.08em]">Ensaios</h3>
            <p className="text-[12px] text-neutral-500">Sessões fotográficas dirigidas e conceituais.</p>
          </div>
          <ChevronRight className="w-5 h-5 text-neutral-300 group-hover:text-black transition-colors" />
        </button>
      </div>
    </div>
  );

  const renderCategoryStep = () => {
    const list = serviceType === 'eventos' ? CATEGORIAS_EVENTOS : CATEGORIAS_ENSAIOS;
    return (
      <div className="flex flex-col h-full animate-fade-in">
        <button onClick={() => handlePrev(2)} className="self-start text-neutral-400 mb-2 p-1 hover:text-black transition-colors"><ArrowLeft className="w-5 h-5"/></button>
        <h2 className="text-[26px] font-medium mb-4" style={{ fontFamily: 'var(--font-cormorant)' }}>Selecione a Categoria</h2>

        <div className="flex-1 overflow-y-auto pb-4 px-1 flex flex-col gap-2">
          {list.map(cat => (
            <button
              key={cat}
              onClick={() => { setCategory(cat); setEventHours(1.5); handleNext(4); }}
              className="w-full border border-neutral-100 bg-neutral-50 rounded-[12px] p-4 text-left hover:bg-black hover:text-white transition-all text-[13px] font-medium uppercase tracking-[0.1em]"
            >
              {cat}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderValueStep = () => {
    // Determine the table to show
    let content = null;

    if (serviceType === 'eventos') {
      if (category === 'Batizado') {
        content = (
          <div className="flex flex-col gap-3 mt-4">
            {TABELA_BATIZADO.map(b => (
              <div key={b.titulo} className="border border-neutral-200 p-4 rounded-[14px] flex justify-between items-center">
                <span className="text-[13px] font-medium uppercase tracking-[0.05em]">{b.titulo}</span>
                <span className="text-[18px] font-bold" style={{ fontFamily: 'var(--font-cormorant)' }}>R$ {b.valor}</span>
              </div>
            ))}
          </div>
        );
      } else {
        const isCasamento = category === 'Casamento';
        const table = isCasamento ? TABELA_CASAMENTO : TABELA_EVENTOS_PADRAO;
        const currentData = table.find(t => Math.abs(t.tempo - eventHours) < 0.1) || table[0];

        content = (
          <div className="mt-4 flex flex-col gap-4">
            <div className="bg-neutral-50 rounded-[16px] p-5 flex flex-col items-center">
              <span className="text-[11px] uppercase tracking-[0.15em] text-neutral-500 mb-2">Tempo de Cobertura</span>
              <div className="flex items-center gap-6">
                <button
                  onClick={() => setEventHours(prev => Math.max(1.5, prev - 0.5))}
                  className="w-10 h-10 rounded-full border border-neutral-300 flex items-center justify-center text-xl hover:bg-neutral-200"
                >-</button>
                <span className="text-[24px] font-medium min-w-[80px] text-center">{currentData.label}</span>
                <button
                  onClick={() => setEventHours(prev => Math.min(8.0, prev + 0.5))}
                  className="w-10 h-10 rounded-full border border-neutral-300 flex items-center justify-center text-xl hover:bg-neutral-200"
                >+</button>
              </div>
            </div>
            <div className="border border-neutral-200 rounded-[16px] p-5 flex justify-between items-center bg-black text-white">
              <span className="text-[13px] font-medium uppercase tracking-[0.1em]">Valor à vista</span>
              <span className="text-[28px] font-bold" style={{ fontFamily: 'var(--font-cormorant)' }}>R$ {currentData.valor}</span>
            </div>
          </div>
        );
      }
    } else {
      if (category === 'Newborn') {
        content = (
          <div className="flex gap-4 overflow-x-auto pb-4 snap-x mt-4 no-scrollbar">
            {TABELA_NEWBORN.map(pkg => (
              <div key={pkg.titulo} className="min-w-[240px] border border-neutral-200 rounded-[16px] p-5 snap-center flex flex-col shrink-0">
                <h4 className="text-[14px] font-bold uppercase tracking-[0.1em] mb-4">{pkg.titulo}</h4>
                <ul className="text-[12px] text-neutral-600 flex flex-col gap-2 mb-6 flex-1">
                  <li>• {pkg.digitais} fotos digitais</li>
                  <li>• {pkg.impressas} fotos impressas (10x15)</li>
                  {pkg.extra && <li>• {pkg.extra}</li>}
                </ul>
                <div className="text-[24px] font-bold" style={{ fontFamily: 'var(--font-cormorant)' }}>
                  R$ {pkg.valor}
                </div>
              </div>
            ))}
          </div>
        );
      } else {
        content = (
          <div className="flex gap-4 overflow-x-auto pb-4 snap-x mt-4 no-scrollbar">
            {TABELA_ENSAIOS.map(pkg => (
              <div key={pkg.label} className="min-w-[220px] border border-neutral-200 rounded-[16px] p-5 snap-center flex flex-col shrink-0">
                <h4 className="text-[13px] font-medium uppercase tracking-[0.15em] text-neutral-500 mb-1">Duração</h4>
                <div className="text-[20px] mb-4 font-medium">{pkg.label}</div>
                <ul className="text-[12px] text-neutral-600 flex flex-col gap-2 mb-6 flex-1">
                  <li>• {pkg.fotos} fotos editadas</li>
                  <li>• {pkg.looks} looks (máximo)</li>
                </ul>
                <div className="text-[24px] font-bold" style={{ fontFamily: 'var(--font-cormorant)' }}>
                  R$ {pkg.valor}
                </div>
              </div>
            ))}
            <div className="mt-2 text-[11px] text-neutral-400 text-center w-full">Foto extra: R$ 22 / unid.</div>
          </div>
        );
      }
    }

    return (
      <div className="flex flex-col h-full animate-fade-in pb-12 overflow-y-auto">
        <button onClick={() => handlePrev(3)} className="self-start text-neutral-400 mb-2 p-1 hover:text-black transition-colors"><ArrowLeft className="w-5 h-5"/></button>
        <h2 className="text-[24px] font-medium mb-1 leading-snug" style={{ fontFamily: 'var(--font-cormorant)' }}>{category}</h2>
        <p className="text-[11px] text-neutral-400 uppercase tracking-[0.1em] mb-2">{format} • {serviceType}</p>

        {content}

        <div className="mt-6 border-t border-neutral-100 pt-6 flex flex-col gap-3">
          <p className="text-[11px] text-neutral-500 leading-relaxed">
            <strong className="text-black">Deslocamento:</strong> Gratuito em Santa Maria de Itabira; demais localidades consultar taxa.
          </p>
          <p className="text-[11px] text-neutral-500 leading-relaxed">
            <strong className="text-black">Pagamento:</strong> Pix/Dinheiro à vista (valores da tabela). Pix parcelado em até 2x. Cartão em até 12x (com taxas).
          </p>
          <p className="text-[11px] text-neutral-500 leading-relaxed">
            <strong className="text-black">Prazos e Reserva:</strong> Pagamento antes da data para agendamento. Entrega em até 7 dias úteis via Google Drive. Contrato digital Autentique.
          </p>
        </div>
      </div>
    );
  };

  return (
    <div className="w-full h-full relative overflow-hidden">
      {step === 0 && renderAuthStep()}
      {step === 1 && renderFormatStep()}
      {step === 2 && renderServiceTypeStep()}
      {step === 3 && renderCategoryStep()}
      {step === 4 && renderValueStep()}
    </div>
  );
}