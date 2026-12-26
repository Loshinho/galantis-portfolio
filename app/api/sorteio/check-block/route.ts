import { NextResponse } from 'next/server';
import { tryResolveRaffleFromMempool } from '@/lib/sorteio-store';

export const dynamic = 'force-dynamic';

/**
 * Consulta a API pública `https://mempool.space/api/blocks` no servidor
 * (evitando bloqueios de CORS no navegador) e consolida automaticamente
 * o vencedor assim que o 1º bloco após o horário de encerramento for minerado.
 */
export async function POST() {
  try {
    const { raffle, resolvedNow, mempool } = await tryResolveRaffleFromMempool();
    return NextResponse.json({
      raffle,
      resolvedNow,
      mempool,
      serverNow: Date.now(),
    });
  } catch (err) {
    console.error('[api/sorteio/check-block POST]', err);
    return NextResponse.json(
      {
        error: 'Não foi possível consultar a rede Bitcoin agora. Use a auditoria manual abaixo.',
        mempool: { reachable: false },
      },
      { status: 502 }
    );
  }
}
