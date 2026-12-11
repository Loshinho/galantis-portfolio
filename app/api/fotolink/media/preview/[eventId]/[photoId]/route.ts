import { NextRequest, NextResponse } from 'next/server';
import { getPreviewMedia, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ eventId: string; photoId: string }> }
) {
  const { eventId, photoId } = await context.params;
  if (!isSafeId(eventId) || !isSafeId(photoId)) {
    return new NextResponse('Invalid parameters', { status: 400 });
  }

  const media = await getPreviewMedia(eventId, photoId);
  if (!media) {
    return new NextResponse('Preview missing', { status: 404 });
  }

  if (media.type === 'redirect') {
    const res = NextResponse.redirect(media.url, 302);
    res.headers.set('Cache-Control', media.cacheControl);
    return res;
  }

  return new NextResponse(new Uint8Array(media.buffer), {
    status: 200,
    headers: {
      'Content-Type': media.contentType,
      'Cache-Control': media.cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
