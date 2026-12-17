import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser, isEventUnlockedInCookies } from '@/lib/fotolink-auth';
import { getEventAccessCode, getEventFaceIndex, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

/**
 * Returns pre-indexed 128-dim facial embeddings for an event so client-side
 * free facial recognition runs in milliseconds without scanning every image again.
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  const requiredCode = await getEventAccessCode(eventId);
  if (requiredCode) {
    const user = await getCurrentSessionUser();
    const isAdmin = user?.role === 'admin';
    if (!isAdmin) {
      const unlocked = await isEventUnlockedInCookies(eventId, requiredCode);
      if (!unlocked) {
        return NextResponse.json(
          { error: 'Evento privado. Informe a senha de 5 dígitos.' },
          { status: 403 }
        );
      }
    }
  }

  const faceIndex = await getEventFaceIndex(eventId);
  if (!faceIndex) {
    return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  }

  return NextResponse.json(faceIndex);
}
