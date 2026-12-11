import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/fotolink-auth';
import { createDirectPhotoUploadUrls, isSafeId } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

/**
 * Generates V4 Signed PUT URLs for direct browser -> Firebase Storage photo uploads.
 * This completely bypasses Vercel's 4.5 MB serverless request body limit for large original photos.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: 'Acesso restrito ao administrador.' }, { status: 403 });
  }

  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      originalName?: string;
      originalMimeType?: string;
    };

    const result = await createDirectPhotoUploadUrls(eventId, {
      originalName: String(body.originalName || 'foto.jpg').trim() || 'foto.jpg',
      originalMimeType: String(body.originalMimeType || 'image/jpeg').trim() || 'image/jpeg',
    });

    if (!result) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error('[fotolink/admin/events/photos/upload-url POST]', err);
    return NextResponse.json(
      { error: 'Não foi possível preparar o envio direto para a nuvem.' },
      { status: 500 }
    );
  }
}
