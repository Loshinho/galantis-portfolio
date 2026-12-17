import { NextRequest, NextResponse } from 'next/server';
import { attachUnlockedEventCookie } from '@/lib/fotolink-auth';
import { getEventAccessCode, isSafeId } from '@/lib/fotolink-store';
import { sanitizeAccessCode } from '@/lib/fotolink-types';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  const requiredCode = await getEventAccessCode(eventId);
  if (!requiredCode) {
    return NextResponse.json({ ok: true, unlocked: true });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { code?: string };
    const provided = sanitizeAccessCode(body.code);
    if (!provided) {
      return NextResponse.json(
        { error: 'Digite os 5 dígitos numéricos da senha.' },
        { status: 400 }
      );
    }

    if (provided !== requiredCode) {
      return NextResponse.json(
        { error: 'Senha incorreta. Tente novamente.' },
        { status: 401 }
      );
    }

    const res = NextResponse.json({ ok: true, unlocked: true });
    await attachUnlockedEventCookie(res, eventId, requiredCode);
    return res;
  } catch {
    return NextResponse.json(
      { error: 'Não foi possível validar a senha.' },
      { status: 500 }
    );
  }
}
