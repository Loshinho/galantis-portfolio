import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser } from '@/lib/fotolink-auth';
import {
  getOriginalMedia,
  isSafeId,
  userHasPaidPhotoAccess,
} from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

/**
 * Protected original-resolution file endpoint.
 * Serves the untouched original photo ONLY to the admin or to an authenticated customer
 * who has a PAID order containing this exact photo.
 * In Firebase Cloud Storage mode, issues a short-lived V4 Signed URL redirect (bypassing Vercel's 4.5 MB limit).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  const user = await getCurrentSessionUser();
  if (!user) {
    return new NextResponse('Não autenticado', { status: 401 });
  }

  const { eventId, photoId } = await context.params;
  if (!isSafeId(eventId) || !isSafeId(photoId)) {
    return new NextResponse('Parâmetros inválidos', { status: 400 });
  }

  // Authorization check: Admin OR paid order owned by this user containing this photo
  if (user.role !== 'admin') {
    const requestedOrderId = req.nextUrl.searchParams.get('orderId');
    const hasPaidAccess = await userHasPaidPhotoAccess(
      user.id,
      eventId,
      photoId,
      requestedOrderId
    );
    if (!hasPaidAccess) {
      return new NextResponse('Compra não confirmada para esta foto', { status: 403 });
    }
  }

  const download = req.nextUrl.searchParams.get('download') === '1';
  const media = await getOriginalMedia(eventId, photoId, download);
  if (!media) {
    return new NextResponse('Arquivo original não encontrado', { status: 404 });
  }

  if (media.type === 'redirect') {
    const res = NextResponse.redirect(media.url, 302);
    res.headers.set('Cache-Control', media.cacheControl);
    return res;
  }

  const headers: Record<string, string> = {
    'Content-Type': media.contentType,
    'Content-Length': String(media.buffer.length),
    'Cache-Control': media.cacheControl,
    'X-Content-Type-Options': 'nosniff',
  };
  if (media.contentDisposition) {
    headers['Content-Disposition'] = media.contentDisposition;
  }

  return new NextResponse(new Uint8Array(media.buffer), { status: 200, headers });
}
