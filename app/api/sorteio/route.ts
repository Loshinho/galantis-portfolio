import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser } from '@/lib/fotolink-auth';
import { SessionUser } from '@/lib/fotolink-types';
import {
  configureRaffleAdmin,
  getRaffleState,
  joinRaffleAtomic,
  resetRaffleAdmin,
  resolveRaffleManually,
  tryResolveRaffleFromMempool,
} from '@/lib/sorteio-store';
import { MempoolLatestInfo } from '@/lib/sorteio-types';

export const dynamic = 'force-dynamic';

/**
 * ============================================================================
 * PONTO DE INTEGRAÇÃO DO LOGIN ATUAL
 * ----------------------------------------------------------------------------
 * Esta função reutiliza diretamente a sessão autenticada já existente no site
 * (`getCurrentSessionUser` em `lib/fotolink-auth.ts`).
 * Caso futuramente você troque de provedor de autenticação (ex: NextAuth,
 * Clerk, Firebase Auth ou Supabase Auth), basta alterar apenas esta função.
 * ============================================================================
 */
async function getCurrentUser(): Promise<SessionUser | null> {
  return getCurrentSessionUser();
}

export async function GET() {
  try {
    const [currentUser, initialRaffle] = await Promise.all([getCurrentUser(), getRaffleState()]);

    let raffle = initialRaffle;
    let mempool: MempoolLatestInfo | null = null;

    // Se o cronômetro já zerou e ainda não temos o bloco gravado, consulta o mempool.space automaticamente
    const targetMs = new Date(raffle.targetAt).getTime();
    if (!raffle.result && Number.isFinite(targetMs) && Date.now() >= targetMs) {
      const check = await tryResolveRaffleFromMempool(raffle);
      raffle = check.raffle;
      mempool = check.mempool;
    }

    return NextResponse.json({
      raffle,
      currentUser,
      mempool,
      serverNow: Date.now(),
    });
  } catch (err) {
    console.error('[api/sorteio GET]', err);
    return NextResponse.json(
      { error: 'Não foi possível carregar o sorteio no momento.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser) {
      return NextResponse.json(
        { error: 'Faça login na sua conta para participar do sorteio.' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: 'join' | 'configure' | 'resolve_manual' | 'reset';
      title?: string;
      prize?: string;
      targetAt?: string;
      blockHash?: string;
      blockHeight?: number | null;
      blockTimestamp?: number | null;
    };

    const action = body.action || 'join';

    if (action === 'join') {
      const result = await joinRaffleAtomic(currentUser);
      if (!result.ok) {
        return NextResponse.json(
          { error: result.error, raffle: result.raffle },
          { status: result.status }
        );
      }
      return NextResponse.json({
        ok: true,
        assignedSlot: result.assignedSlot,
        raffle: result.raffle,
        serverNow: Date.now(),
      });
    }

    // Ações administrativas (somente conta admin)
    if (currentUser.role !== 'admin') {
      return NextResponse.json(
        { error: 'Apenas o administrador pode executar esta ação.' },
        { status: 403 }
      );
    }

    if (action === 'configure') {
      const res = await configureRaffleAdmin({
        title: body.title,
        prize: body.prize,
        targetAt: body.targetAt,
      });
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, raffle: res.raffle, serverNow: Date.now() });
    }

    if (action === 'resolve_manual') {
      const res = await resolveRaffleManually(
        body.blockHash || '',
        body.blockHeight ?? null,
        body.blockTimestamp ?? null
      );
      if (!res.ok) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, raffle: res.raffle, serverNow: Date.now() });
    }

    if (action === 'reset') {
      const raffle = await resetRaffleAdmin({
        title: body.title,
        prize: body.prize,
        targetAt: body.targetAt,
      });
      return NextResponse.json({ ok: true, raffle, serverNow: Date.now() });
    }

    return NextResponse.json({ error: 'Ação desconhecida.' }, { status: 400 });
  } catch (err) {
    console.error('[api/sorteio POST]', err);
    return NextResponse.json(
      { error: 'Erro interno ao processar ação do sorteio.' },
      { status: 500 }
    );
  }
}
