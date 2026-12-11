import { NextRequest, NextResponse } from 'next/server';
import { getCoverMedia, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return new NextResponse('Invalid event id', { status: 400 });
  }

  const media = await getCoverMedia(eventId);
  if (!media) {
    return new NextResponse('Not found', { status: 404 });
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
    },
  });
}
