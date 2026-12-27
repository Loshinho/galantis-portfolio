import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser, isEventUnlockedInCookies } from '@/lib/fotolink-auth';
import { getEventAccessCode, getOriginalMedia, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

/**
 * High-resolution original photo endpoint exclusively for Lightroom-style Zoom Inspection
 * inside the PhotoLightbox (always covered on-screen by the honeycomb GALANTIS watermark).
 *
 * Security guards:
 * - Blocks direct top-level browser tab navigation / cross-site hotlinking.
 * - Enforces 5-digit PIN unlock cookie for private events (admin bypasses).
 * - Never sends Content-Disposition: attachment and disables caching (`private, no-store`).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  const { eventId, photoId } = await context.params;
  if (!isSafeId(eventId) || !isSafeId(photoId)) {
    return new NextResponse('Parâmetros inválidos', { status: 400 });
  }

  // Block direct address-bar opening and cross-site scraping
  const fetchDest = (req.headers.get('sec-fetch-dest') || '').toLowerCase();
  const fetchMode = (req.headers.get('sec-fetch-mode') || '').toLowerCase();
  const fetchSite = (req.headers.get('sec-fetch-site') || '').toLowerCase();

  if (fetchDest === 'document' || fetchMode === 'navigate') {
    return new NextResponse('Visualização permitida apenas dentro do inspetor de zoom.', {
      status: 403,
    });
  }
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site') {
    return new NextResponse('Origem não autorizada.', { status: 403 });
  }

  // Enforce private event 5-digit PIN if applicable
  const accessCode = await getEventAccessCode(eventId);
  if (accessCode) {
    const user = await getCurrentSessionUser();
    if (user?.role !== 'admin') {
      const unlocked = await isEventUnlockedInCookies(eventId, accessCode);
      if (!unlocked) {
        return new NextResponse('Evento privado bloqueado.', { status: 403 });
      }
    }
  }

  const media = await getOriginalMedia(eventId, photoId, false);
  if (!media) {
    return new NextResponse('Arquivo original não encontrado', { status: 404 });
  }

  if (media.type === 'redirect') {
    const res = NextResponse.redirect(media.url, 302);
    res.headers.set('Cache-Control', 'private, no-store');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return res;
  }

  return new NextResponse(new Uint8Array(media.buffer), {
    status: 200,
    headers: {
      'Content-Type': media.contentType,
      'Content-Length': String(media.buffer.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
