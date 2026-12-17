import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser, isEventUnlockedInCookies } from '@/lib/fotolink-auth';
import { getEventAccessCode, getEventWithPhotos, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  const user = await getCurrentSessionUser();
  const isAdmin = user?.role === 'admin';

  // Enforce optional 5-digit PIN on private shoots for non-admin visitors
  const requiredCode = await getEventAccessCode(eventId);
  if (requiredCode && !isAdmin) {
    const unlocked = await isEventUnlockedInCookies(eventId, requiredCode);
    if (!unlocked) {
      const meta = await getEventWithPhotos(eventId, {
        metadataOnly: true,
        includeAdminMetrics: false,
      });
      if (!meta) {
        return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
      }
      return NextResponse.json({
        locked: true,
        event: meta.event,
        photos: [],
        pagination: meta.pagination,
      });
    }
  }

  const idsParam = req.nextUrl.searchParams.get('ids');
  const pageParam = req.nextUrl.searchParams.get('page');
  const limitParam = req.nextUrl.searchParams.get('limit');

  const ids =
    idsParam !== null
      ? idsParam
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : null;

  const page = pageParam !== null ? Number(pageParam) : null;
  const limit = limitParam !== null ? Number(limitParam) : 48;

  const result = await getEventWithPhotos(eventId, {
    ids,
    page: page !== null && Number.isFinite(page) ? page : null,
    limit: Number.isFinite(limit) ? limit : 48,
    includeAdminMetrics: isAdmin,
  });

  if (!result) {
    return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  }

  return NextResponse.json({ locked: false, ...result });
}
