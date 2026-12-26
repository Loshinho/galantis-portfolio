/**
 * Tipos e lógica matemática 100% determinística do Sorteio Auditável via Blockchain Bitcoin.
 * IMPORTANTE: Nenhum Math.random() é usado em qualquer parte deste sistema.
 */

export const RAFFLE_MAX_PARTICIPANTS = 3 as const;

export const DEFAULT_RAFFLE_TITLE = 'Sorteio Especial de Natal Galantis';
export const DEFAULT_RAFFLE_PRIZE =
  'Reembolso do Ensaio de Natal + R$ 600,00 em voucher para qualquer serviço (válido por 1 ano, até 25/12/2027)';
// Padrão: 26/12/2026 às 20:00 BRT (America/Sao_Paulo = UTC-03:00)
export const DEFAULT_RAFFLE_TARGET_ISO = '2026-12-26T20:00:00-03:00';

export type RaffleSlotNumber = number;

export type RafflePhase = 'open' | 'awaiting_block' | 'completed';

export interface RaffleParticipant {
  /** Número fixo atribuído na entrada (0, 1, 2, ...) */
  slot: RaffleSlotNumber;
  /** ID do usuário na sessão autenticada */
  userId: string;
  /** Nome exibido (ou nome mascarado se não houver nome cadastrado) */
  displayName: string;
  /** Telefone mascarado para privacidade e auditoria, ex: (31) 9 ••••-7942 */
  maskedContact: string;
  /** Iniciais para avatar visual */
  initials: string;
  /** Horário exato de entrada (ISO UTC) */
  joinedAt: string;
}

export interface RaffleAuditCalculation {
  /** Hash limpo (sem espaços, em minúsculas) */
  normalizedHash: string;
  /** Indica se possui exatamente 64 caracteres hexadecimais (padrão SHA-256 Bitcoin) */
  isValidBitcoinHash: boolean;
  /** Todos os dígitos numéricos (0-9) encontrados no hash */
  allDigits: string;
  /** Últimos 6 dígitos numéricos extraídos (ex: "483521") */
  lastSixDigits: string;
  /** Valor numérico inteiro dos últimos 6 dígitos */
  numericValue: number;
  /** Divisor utilizado no cálculo (número total de participantes) */
  divisor: number;
  /** Quociente inteiro da divisão pelo número de participantes */
  quotient: number;
  /** Resto exato da divisão (0 .. divisor-1) -> Número do participante vencedor */
  remainder: RaffleSlotNumber;
}

export interface RaffleBlockResult {
  /** Hash oficial de 64 caracteres hex do 1º bloco Bitcoin minerado após targetAt */
  blockHash: string;
  /** Altura do bloco na blockchain Bitcoin (opcional em resolução manual) */
  blockHeight: number | null;
  /** Timestamp Unix em segundos do bloco minerado (opcional em resolução manual) */
  blockTimestamp: number | null;
  /** Origem da resolução: API pública mempool.space ou preenchimento manual */
  source: 'mempool.space' | 'manual';
  /** ISO timestamp de quando o resultado foi consolidado */
  resolvedAt: string;
  /** Cálculo determinístico passo a passo */
  audit: RaffleAuditCalculation;
  /** Número vencedor (0, 1, ...) */
  winnerSlot: RaffleSlotNumber;
  /** Participante vencedor */
  winner: RaffleParticipant | null;
}

export interface RaffleState {
  id: string;
  title: string;
  prize: string;
  /** Horário alvo de encerramento das inscrições (ISO com fuso) */
  targetAt: string;
  /** Lista congelada e ordenada por número fixo */
  participants: RaffleParticipant[];
  /** Indica se as inscrições foram encerradas (sem expor o limite interno) */
  registrationsClosed?: boolean;
  /** Resultado oficial após mineração do bloco Bitcoin */
  result: RaffleBlockResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface MempoolLatestInfo {
  reachable: boolean;
  latestHeight?: number;
  latestHash?: string;
  latestTimestamp?: number;
  error?: string;
}

/**
 * Mascara telefone brasileiro para exibição pública transparente e segura.
 * Ex: "31995977942" -> "(31) 9 ••••-7942"
 */
export function maskPhoneForRaffle(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    const ddd = digits.slice(0, 2);
    const last4 = digits.slice(-4);
    const ninth = digits.length >= 11 ? `${digits.slice(2, 3)} ` : '';
    return `(${ddd}) ${ninth}••••-${last4}`;
  }
  if (digits.length >= 4) {
    return `••••-${digits.slice(-4)}`;
  }
  return 'Usuário verificado';
}

/**
 * Gera iniciais de 1 ou 2 letras para o avatar do participante.
 */
export function buildParticipantInitials(name?: string, fallbackPhone?: string): string {
  const cleaned = String(name || '').trim();
  if (cleaned.length > 0) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const digits = String(fallbackPhone || '').replace(/\D/g, '');
  if (digits.length >= 2) {
    return digits.slice(-2);
  }
  return 'GL';
}

/**
 * Formata uma data ISO ou timestamp Unix (segundos) no fuso oficial de Brasília (BRT).
 */
export function formatDateTimeBRT(input: string | number): string {
  const date = typeof input === 'number' ? new Date(input * 1000) : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted} BRT`;
}

/**
 * Determina o estado atual do sorteio com base no horário atual e resultado salvo.
 */
export function getRafflePhase(raffle: RaffleState, nowMs: number): RafflePhase {
  if (raffle.result) return 'completed';
  const targetMs = new Date(raffle.targetAt).getTime();
  if (Number.isFinite(targetMs) && nowMs >= targetMs) {
    return 'awaiting_block';
  }
  return 'open';
}

/**
 * REGRA OFICIAL E DETERMINÍSTICA DO SORTEIO (SEM Math.random()):
 * 1. Limpa o hash do bloco Bitcoin.
 * 2. Extrai apenas os dígitos numéricos (0-9).
 * 3. Pega os últimos 6 dígitos numéricos (ex.: "483521").
 * 4. Calcula `numero % totalDeParticipantes` -> Resto aponta o número fixo do vencedor.
 */
export function calculateBitcoinRaffleAudit(
  rawHash: string,
  participantCount: number
): RaffleAuditCalculation | null {
  const normalizedHash = String(rawHash || '').trim().toLowerCase();
  if (!normalizedHash) return null;

  const isValidBitcoinHash = /^[0-9a-f]{64}$/.test(normalizedHash);
  const allDigits = normalizedHash.replace(/\D/g, '');

  if (allDigits.length === 0) return null;

  const lastSixDigits = allDigits.slice(-6);
  const numericValue = Number.parseInt(lastSixDigits, 10);
  if (!Number.isFinite(numericValue)) return null;

  const divisor = Math.max(1, Math.floor(participantCount));
  const quotient = Math.floor(numericValue / divisor);
  const remainder = numericValue % divisor;

  return {
    normalizedHash,
    isValidBitcoinHash,
    allDigits,
    lastSixDigits,
    numericValue,
    divisor,
    quotient,
    remainder,
  };
}

/**
 * Gera o texto completo e auditável para o botão "Copiar comprovante do sorteio".
 */
export function buildRaffleReceiptText(raffle: RaffleState): string {
  const audit = raffle.result?.audit ?? null;
  const targetFormatted = formatDateTimeBRT(raffle.targetAt);

  const lines: string[] = [
    '====================================================',
    'COMPROVANTE DE SORTEIO AUDITÁVEL — BLOCKCHAIN BITCOIN',
    '====================================================',
    `Sorteio: ${raffle.title}`,
    `Prêmio: ${raffle.prize}`,
    `Encerramento oficial: ${targetFormatted}`,
    `Total de participantes: ${raffle.participants.length}`,
    `Método: 1º bloco público da rede Bitcoin minerado após o encerramento`,
    '',
    'LISTA CONGELADA DE PARTICIPANTES:',
  ];

  if (raffle.participants.length === 0) {
    lines.push('  (Nenhum participante registrado)');
  } else {
    for (const p of raffle.participants) {
      lines.push(
        `  #${p.slot} — ${p.displayName} (${p.maskedContact}) | Entrada: ${formatDateTimeBRT(p.joinedAt)}`
      );
    }
  }

  lines.push('');

  if (audit && raffle.result) {
    const winner = raffle.result.winner;
    lines.push('DADOS DO BLOCO OFICIAL (BITCOIN):');
    if (raffle.result.blockHeight !== null && raffle.result.blockHeight !== undefined) {
      lines.push(`  Altura do bloco: #${raffle.result.blockHeight}`);
    }
    if (raffle.result.blockTimestamp) {
      lines.push(`  Minerado em: ${formatDateTimeBRT(raffle.result.blockTimestamp)}`);
    }
    lines.push(`  Hash: ${audit.normalizedHash}`);
    if (audit.isValidBitcoinHash) {
      lines.push(`  Link público: https://mempool.space/block/${audit.normalizedHash}`);
    }
    lines.push('');
    lines.push('CÁLCULO AUDITÁVEL:');
    lines.push(`  1. Dígitos extraídos do hash: ${audit.allDigits}`);
    lines.push(`  2. Últimos 6 dígitos numéricos: ${audit.lastSixDigits}`);
    lines.push(
      `  3. Divisão pelo número de participantes (${audit.divisor}): ${audit.numericValue} ÷ ${audit.divisor} = ${audit.quotient} (resto ${audit.remainder})`
    );
    lines.push(
      `  4. Vencedor: Participante #${audit.remainder}${winner ? ` — ${winner.displayName} (${winner.maskedContact})` : ''}`
    );
  } else {
    lines.push('STATUS: Aguardando bloco público da rede Bitcoin após o encerramento.');
    lines.push('Consulte ao vivo em: https://mempool.space');
  }

  lines.push('====================================================');
  return lines.join('\n');
}
