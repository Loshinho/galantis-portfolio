import fs from 'fs';
import path from 'path';
import { getFirestoreDb, isFirebaseConfigured } from './firebase-admin';
import { SessionUser } from './fotolink-types';
import {
  DEFAULT_RAFFLE_PRIZE,
  DEFAULT_RAFFLE_TARGET_ISO,
  DEFAULT_RAFFLE_TITLE,
  MempoolLatestInfo,
  RAFFLE_MAX_PARTICIPANTS,
  RaffleBlockResult,
  RaffleParticipant,
  RaffleSlotNumber,
  RaffleState,
  buildParticipantInitials,
  calculateBitcoinRaffleAudit,
  maskPhoneForRaffle,
} from './sorteio-types';

/**
 * ============================================================================
 * CAMADA DE BANCO DE DADOS DO SORTEIO
 * ----------------------------------------------------------------------------
 * Já conectado automaticamente ao Firebase Firestore do projeto (coleção
 * `sorteios`, documento `active`) quando o Firebase Admin estiver configurado,
 * com fallback automático em arquivo local `data/sorteio/raffle.json` para
 * desenvolvimento offline.
 * ============================================================================
 */

const FIRESTORE_COLLECTION = 'sorteios';
const FIRESTORE_DOC_ID = 'active';
const LOCAL_RAFFLE_DIR = path.join(process.cwd(), 'data', 'sorteio');
const LOCAL_RAFFLE_FILE = path.join(LOCAL_RAFFLE_DIR, 'raffle.json');

const LEGACY_DEFAULT_TITLE = 'Sorteio Exclusivo Galantis';
const LEGACY_DEFAULT_PRIZE = 'Ensaio Fotográfico Completo Galantis';

interface MempoolBlockApiItem {
  id: string; // 64-char hex hash
  height: number;
  timestamp: number; // Unix seconds
}

function createInitialRaffleState(): RaffleState {
  const now = new Date().toISOString();
  return {
    id: `sorteio_${Date.now()}`,
    title: DEFAULT_RAFFLE_TITLE,
    prize: DEFAULT_RAFFLE_PRIZE,
    targetAt: DEFAULT_RAFFLE_TARGET_ISO,
    participants: [],
    registrationsClosed: false,
    result: null,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeRaffleState(raw: Partial<RaffleState> | null | undefined): RaffleState {
  const fallback = createInitialRaffleState();
  if (!raw || typeof raw !== 'object') return fallback;

  const participants = Array.isArray(raw.participants)
    ? raw.participants
        .filter(
          (p): p is RaffleParticipant =>
            Boolean(p) &&
            typeof p.slot === 'number' &&
            p.slot >= 0 &&
            p.slot < RAFFLE_MAX_PARTICIPANTS &&
            typeof p.userId === 'string' &&
            p.userId.length > 0
        )
        .sort((a, b) => a.slot - b.slot)
        .slice(0, RAFFLE_MAX_PARTICIPANTS)
    : [];

  // Atualiza automaticamente o título/prêmio padrão anterior caso ainda não tenha sido personalizado
  const rawTitle = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallback.title;
  const rawPrize = typeof raw.prize === 'string' && raw.prize.trim() ? raw.prize.trim() : fallback.prize;

  const title = rawTitle === LEGACY_DEFAULT_TITLE ? DEFAULT_RAFFLE_TITLE : rawTitle;
  const prize = rawPrize === LEGACY_DEFAULT_PRIZE ? DEFAULT_RAFFLE_PRIZE : rawPrize;

  const targetAt =
    typeof raw.targetAt === 'string' && !Number.isNaN(new Date(raw.targetAt).getTime())
      ? raw.targetAt
      : fallback.targetAt;

  // Garante compatibilidade se um resultado antigo não tinha o campo `divisor`
  let normalizedResult = raw.result ?? null;
  if (normalizedResult && normalizedResult.audit && typeof normalizedResult.audit.divisor !== 'number') {
    normalizedResult = {
      ...normalizedResult,
      audit: {
        ...normalizedResult.audit,
        divisor: Math.max(1, participants.length || RAFFLE_MAX_PARTICIPANTS),
      },
    };
  }

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : fallback.id,
    title,
    prize,
    targetAt,
    participants,
    registrationsClosed:
      Boolean(normalizedResult) ||
      participants.length >= RAFFLE_MAX_PARTICIPANTS ||
      Date.now() >= new Date(targetAt).getTime(),
    result: normalizedResult,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : fallback.createdAt,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
  };
}

function readLocalRaffle(): RaffleState {
  try {
    if (!fs.existsSync(LOCAL_RAFFLE_FILE)) {
      const initial = createInitialRaffleState();
      writeLocalRaffle(initial);
      return initial;
    }
    const text = fs.readFileSync(LOCAL_RAFFLE_FILE, 'utf8');
    return normalizeRaffleState(JSON.parse(text) as Partial<RaffleState>);
  } catch {
    const initial = createInitialRaffleState();
    writeLocalRaffle(initial);
    return initial;
  }
}

function writeLocalRaffle(state: RaffleState): void {
  fs.mkdirSync(LOCAL_RAFFLE_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_RAFFLE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

export async function getRaffleState(): Promise<RaffleState> {
  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const ref = db.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOC_ID);
    const snap = await ref.get();
    if (!snap.exists) {
      const initial = createInitialRaffleState();
      await ref.set(initial);
      return initial;
    }
    const raw = snap.data() as Partial<RaffleState>;
    const normalized = normalizeRaffleState(raw);
    if (raw.title === LEGACY_DEFAULT_TITLE || raw.prize === LEGACY_DEFAULT_PRIZE) {
      await ref.set(normalized, { merge: true }).catch(() => {});
    }
    return normalized;
  }
  return readLocalRaffle();
}

async function saveRaffleState(state: RaffleState): Promise<RaffleState> {
  const sortedParticipants = [...state.participants].sort((a, b) => a.slot - b.slot);
  const next: RaffleState = {
    ...state,
    participants: sortedParticipants,
    registrationsClosed:
      Boolean(state.result) ||
      sortedParticipants.length >= RAFFLE_MAX_PARTICIPANTS ||
      Date.now() >= new Date(state.targetAt).getTime(),
    updatedAt: new Date().toISOString(),
  };

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    await db.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOC_ID).set(next);
    return next;
  }

  writeLocalRaffle(next);
  return next;
}

function buildParticipantFromUser(user: SessionUser, slot: RaffleSlotNumber): RaffleParticipant {
  const maskedContact = maskPhoneForRaffle(user.phone);
  const cleanName = String(user.name || '').trim();
  return {
    slot,
    userId: user.id,
    displayName: cleanName || `Participante ${maskedContact}`,
    maskedContact,
    initials: buildParticipantInitials(cleanName, user.phone),
    joinedAt: new Date().toISOString(),
  };
}

export type JoinRaffleResult =
  | { ok: true; raffle: RaffleState; assignedSlot: RaffleSlotNumber }
  | { ok: false; status: number; error: string; raffle?: RaffleState };

/**
 * Inscreve o usuário logado no próximo número livre de forma atômica.
 * Respeita silenciosamente o limite interno sem revelar o teto de vagas nas mensagens.
 */
export async function joinRaffleAtomic(user: SessionUser): Promise<JoinRaffleResult> {
  const nowMs = Date.now();
  const allowedSlots = Array.from({ length: RAFFLE_MAX_PARTICIPANTS }, (_, i) => i);

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const ref = db.collection(FIRESTORE_COLLECTION).doc(FIRESTORE_DOC_ID);

    return db.runTransaction(async (tx): Promise<JoinRaffleResult> => {
      const snap = await tx.get(ref);
      const current = snap.exists
        ? normalizeRaffleState(snap.data() as Partial<RaffleState>)
        : createInitialRaffleState();

      if (current.result) {
        return { ok: false, status: 409, error: 'Este sorteio já foi encerrado.', raffle: current };
      }

      const targetMs = new Date(current.targetAt).getTime();
      if (Number.isFinite(targetMs) && nowMs >= targetMs) {
        return {
          ok: false,
          status: 409,
          error: 'O prazo de inscrições já foi encerrado.',
          raffle: current,
        };
      }

      const existing = current.participants.find((p) => p.userId === user.id);
      if (existing) {
        return {
          ok: false,
          status: 409,
          error: `Você já está participando com o número #${existing.slot}.`,
          raffle: current,
        };
      }

      if (current.participants.length >= RAFFLE_MAX_PARTICIPANTS) {
        return {
          ok: false,
          status: 409,
          error: 'As inscrições para esta rodada foram encerradas.',
          raffle: current,
        };
      }

      const usedSlots = new Set(current.participants.map((p) => p.slot));
      const freeSlot = allowedSlots.find((s) => !usedSlots.has(s));
      if (freeSlot === undefined) {
        return {
          ok: false,
          status: 409,
          error: 'As inscrições para esta rodada foram encerradas.',
          raffle: current,
        };
      }

      const participant = buildParticipantFromUser(user, freeSlot);
      const nextParticipants = [...current.participants, participant].sort(
        (a, b) => a.slot - b.slot
      );
      const updated: RaffleState = {
        ...current,
        participants: nextParticipants,
        registrationsClosed: nextParticipants.length >= RAFFLE_MAX_PARTICIPANTS,
        updatedAt: new Date().toISOString(),
      };

      tx.set(ref, updated);
      return { ok: true, raffle: updated, assignedSlot: freeSlot };
    });
  }

  // Fallback local
  const current = readLocalRaffle();
  if (current.result) {
    return { ok: false, status: 409, error: 'Este sorteio já foi encerrado.', raffle: current };
  }
  const targetMs = new Date(current.targetAt).getTime();
  if (Number.isFinite(targetMs) && nowMs >= targetMs) {
    return {
      ok: false,
      status: 409,
      error: 'O prazo de inscrições já foi encerrado.',
      raffle: current,
    };
  }
  const existing = current.participants.find((p) => p.userId === user.id);
  if (existing) {
    return {
      ok: false,
      status: 409,
      error: `Você já está participando com o número #${existing.slot}.`,
      raffle: current,
    };
  }
  if (current.participants.length >= RAFFLE_MAX_PARTICIPANTS) {
    return {
      ok: false,
      status: 409,
      error: 'As inscrições para esta rodada foram encerradas.',
      raffle: current,
    };
  }
  const usedSlots = new Set(current.participants.map((p) => p.slot));
  const freeSlot = allowedSlots.find((s) => !usedSlots.has(s));
  if (freeSlot === undefined) {
    return {
      ok: false,
      status: 409,
      error: 'As inscrições para esta rodada foram encerradas.',
      raffle: current,
    };
  }

  const participant = buildParticipantFromUser(user, freeSlot);
  const updated = await saveRaffleState({
    ...current,
    participants: [...current.participants, participant],
  });
  return { ok: true, raffle: updated, assignedSlot: freeSlot };
}

/**
 * Consulta a API pública `https://mempool.space/api/blocks` para encontrar
 * EXATAMENTE o primeiro bloco da rede Bitcoin minerado após `targetTimestampSec`.
 */
export async function fetchFirstBitcoinBlockAfter(targetTimestampSec: number): Promise<{
  block: MempoolBlockApiItem | null;
  mempool: MempoolLatestInfo;
}> {
  const fetchPage = async (startHeight?: number): Promise<MempoolBlockApiItem[]> => {
    const url =
      typeof startHeight === 'number'
        ? `https://mempool.space/api/blocks/${startHeight}`
        : 'https://mempool.space/api/blocks';

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`mempool.space respondeu HTTP ${res.status}`);
      }
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data)) return [];
      return data.filter(
        (item): item is MempoolBlockApiItem =>
          Boolean(item) &&
          typeof (item as MempoolBlockApiItem).id === 'string' &&
          typeof (item as MempoolBlockApiItem).height === 'number' &&
          typeof (item as MempoolBlockApiItem).timestamp === 'number'
      );
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    const latestBlocks = await fetchPage();
    if (latestBlocks.length === 0) {
      return {
        block: null,
        mempool: { reachable: false, error: 'Nenhum bloco retornado pelo mempool.space.' },
      };
    }

    const tip = latestBlocks[0];
    const mempool: MempoolLatestInfo = {
      reachable: true,
      latestHeight: tip.height,
      latestHash: tip.id,
      latestTimestamp: tip.timestamp,
    };

    if (tip.timestamp < targetTimestampSec) {
      return { block: null, mempool };
    }

    let candidate: MempoolBlockApiItem | null = null;
    let currentBatch = latestBlocks;

    for (let page = 0; page < 8; page++) {
      let foundBeforeTarget = false;

      for (const blk of currentBatch) {
        if (blk.timestamp >= targetTimestampSec) {
          if (!candidate || blk.height < candidate.height) {
            candidate = blk;
          }
        } else {
          foundBeforeTarget = true;
          break;
        }
      }

      if (foundBeforeTarget) break;

      const oldestInBatch = currentBatch[currentBatch.length - 1];
      if (!oldestInBatch || oldestInBatch.height <= 0) break;
      currentBatch = await fetchPage(oldestInBatch.height - 1);
      if (currentBatch.length === 0) break;
    }

    return { block: candidate, mempool };
  } catch (err) {
    return {
      block: null,
      mempool: {
        reachable: false,
        error:
          err instanceof Error
            ? err.message
            : 'Falha ao consultar https://mempool.space/api/blocks',
      },
    };
  }
}

function buildBlockResult(
  raffle: RaffleState,
  blockHash: string,
  source: 'mempool.space' | 'manual',
  blockHeight: number | null,
  blockTimestamp: number | null
): RaffleBlockResult | null {
  const totalParticipants = Math.max(1, raffle.participants.length);
  const audit = calculateBitcoinRaffleAudit(blockHash, totalParticipants);
  if (!audit) return null;

  const winner =
    raffle.participants.find((p) => p.slot === audit.remainder) ??
    raffle.participants[audit.remainder] ??
    null;

  return {
    blockHash: audit.normalizedHash,
    blockHeight,
    blockTimestamp,
    source,
    resolvedAt: new Date().toISOString(),
    audit,
    winnerSlot: winner ? winner.slot : audit.remainder,
    winner,
  };
}

/**
 * Tenta resolver automaticamente o sorteio consultando o 1º bloco Bitcoin
 * minerado após `raffle.targetAt` na API pública do mempool.space.
 */
export async function tryResolveRaffleFromMempool(
  existingRaffle?: RaffleState
): Promise<{ raffle: RaffleState; resolvedNow: boolean; mempool: MempoolLatestInfo }> {
  const raffle = existingRaffle ?? (await getRaffleState());

  if (raffle.result) {
    return { raffle, resolvedNow: false, mempool: { reachable: true } };
  }

  const targetMs = new Date(raffle.targetAt).getTime();
  if (!Number.isFinite(targetMs) || Date.now() < targetMs) {
    return { raffle, resolvedNow: false, mempool: { reachable: true } };
  }

  const targetSec = Math.floor(targetMs / 1000);
  const { block, mempool } = await fetchFirstBitcoinBlockAfter(targetSec);

  if (!block) {
    return { raffle, resolvedNow: false, mempool };
  }

  // Só consolida automaticamente se houver pelo menos 1 participante inscrito
  if (raffle.participants.length === 0) {
    return { raffle, resolvedNow: false, mempool };
  }

  const result = buildBlockResult(raffle, block.id, 'mempool.space', block.height, block.timestamp);
  if (!result) {
    return { raffle, resolvedNow: false, mempool };
  }

  const saved = await saveRaffleState({
    ...raffle,
    result,
  });

  return { raffle: saved, resolvedNow: true, mempool };
}

/**
 * Fallback manual (Admin): consolida o resultado a partir de um hash oficial
 * colado do mempool.space caso a API pública esteja indisponível/bloqueada.
 */
export async function resolveRaffleManually(
  rawHash: string,
  blockHeight?: number | null,
  blockTimestamp?: number | null
): Promise<{ ok: true; raffle: RaffleState } | { ok: false; error: string }> {
  const raffle = await getRaffleState();
  if (raffle.participants.length === 0) {
    return {
      ok: false,
      error: 'Ainda não há participantes inscritos para apurar o resultado.',
    };
  }

  const audit = calculateBitcoinRaffleAudit(rawHash, raffle.participants.length);
  if (!audit || !audit.isValidBitcoinHash) {
    return {
      ok: false,
      error: 'Informe um hash válido de bloco Bitcoin (exatamente 64 caracteres hexadecimais).',
    };
  }

  const result = buildBlockResult(
    raffle,
    audit.normalizedHash,
    'manual',
    typeof blockHeight === 'number' && Number.isFinite(blockHeight) ? blockHeight : null,
    typeof blockTimestamp === 'number' && Number.isFinite(blockTimestamp) ? blockTimestamp : null
  );

  if (!result) {
    return { ok: false, error: 'Não foi possível extrair os dígitos numéricos do hash.' };
  }

  const saved = await saveRaffleState({
    ...raffle,
    result,
  });

  return { ok: true, raffle: saved };
}

/**
 * Configura título, prêmio e data/hora alvo (Admin).
 */
export async function configureRaffleAdmin(input: {
  title?: string;
  prize?: string;
  targetAt?: string;
}): Promise<{ ok: true; raffle: RaffleState } | { ok: false; error: string }> {
  const current = await getRaffleState();
  let nextTarget = current.targetAt;

  if (typeof input.targetAt === 'string' && input.targetAt.trim()) {
    const parsed = new Date(input.targetAt.trim());
    if (Number.isNaN(parsed.getTime())) {
      return { ok: false, error: 'Data/hora alvo inválida.' };
    }
    nextTarget = input.targetAt.trim();
  }

  const saved = await saveRaffleState({
    ...current,
    title: input.title?.trim() || current.title,
    prize: input.prize?.trim() || current.prize,
    targetAt: nextTarget,
  });

  return { ok: true, raffle: saved };
}

/**
 * Inicia uma nova rodada de sorteio zerando participantes e resultado (Admin).
 */
export async function resetRaffleAdmin(input?: {
  title?: string;
  prize?: string;
  targetAt?: string;
}): Promise<RaffleState> {
  const current = await getRaffleState();
  const now = new Date().toISOString();
  const nextTarget =
    input?.targetAt && !Number.isNaN(new Date(input.targetAt).getTime())
      ? input.targetAt
      : current.targetAt;

  return saveRaffleState({
    id: `sorteio_${Date.now()}`,
    title: input?.title?.trim() || current.title,
    prize: input?.prize?.trim() || current.prize,
    targetAt: nextTarget,
    participants: [],
    registrationsClosed: false,
    result: null,
    createdAt: now,
    updatedAt: now,
  });
}
