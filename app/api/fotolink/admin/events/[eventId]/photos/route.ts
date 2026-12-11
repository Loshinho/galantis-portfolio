import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/fotolink-auth';
import {
  deletePhoto,
  isSafeId,
  registerDirectUploadedPhoto,
  safeImageExt,
  sanitizeFaceDescriptors,
  saveUploadedPhotoFromBuffers,
  updatePhotoFaceDescriptors,
} from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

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
    const contentType = req.headers.get('content-type') || '';

    // Mode 1: Register metadata after direct browser -> Firebase Storage upload (bypasses Vercel 4.5 MB limit)
    if (contentType.includes('application/json')) {
      const body = (await req.json()) as {
        photoId?: string;
        originalName?: string;
        originalFileName?: string;
        previewFileName?: string;
        width?: number;
        height?: number;
        originalSizeBytes?: number;
        previewSizeBytes?: number;
        faceDescriptors?: unknown;
      };

      if (!body.photoId || !isSafeId(body.photoId)) {
        return NextResponse.json({ error: 'ID da foto inválido.' }, { status: 400 });
      }
      if (!body.originalFileName || !body.previewFileName) {
        return NextResponse.json({ error: 'Nomes dos arquivos ausentes.' }, { status: 400 });
      }

      const photo = await registerDirectUploadedPhoto(eventId, {
        photoId: body.photoId,
        originalName: String(body.originalName || 'foto.jpg').trim() || 'foto.jpg',
        originalFileName: body.originalFileName,
        previewFileName: body.previewFileName,
        width: Math.max(1, Math.round(Number(body.width) || 1200)),
        height: Math.max(1, Math.round(Number(body.height) || 800)),
        originalSizeBytes: Math.max(0, Math.round(Number(body.originalSizeBytes) || 0)),
        previewSizeBytes: Math.max(0, Math.round(Number(body.previewSizeBytes) || 0)),
        faceDescriptors: sanitizeFaceDescriptors(body.faceDescriptors),
      });

      if (!photo) {
        return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
      }

      return NextResponse.json({ photo }, { status: 201 });
    }

    // Mode 2: Multipart FormData upload (used locally or for small images)
    const formData = await req.formData();
    const original = formData.get('original');
    const preview = formData.get('preview');

    if (!(original instanceof File) || original.size === 0) {
      return NextResponse.json({ error: 'Arquivo original ausente.' }, { status: 400 });
    }
    if (!(preview instanceof File) || preview.size === 0) {
      return NextResponse.json(
        { error: 'Prévia com marca d’água ausente.' },
        { status: 400 }
      );
    }

    const width = Math.max(1, Math.round(Number(formData.get('width')) || 1200));
    const height = Math.max(1, Math.round(Number(formData.get('height')) || 800));
    const originalName =
      String(formData.get('originalName') || original.name || 'foto.jpg').trim() || 'foto.jpg';

    let faceDescriptors: number[][] | undefined;
    const rawFaces = formData.get('faceDescriptors');
    if (typeof rawFaces === 'string' && rawFaces.trim()) {
      try {
        faceDescriptors = sanitizeFaceDescriptors(JSON.parse(rawFaces));
      } catch {
        faceDescriptors = undefined;
      }
    }

    const origExt = safeImageExt(originalName, original.type, true);
    const origBuffer = Buffer.from(await original.arrayBuffer());
    const previewBuffer = Buffer.from(await preview.arrayBuffer());

    const photo = await saveUploadedPhotoFromBuffers(eventId, {
      originalName,
      originalBuffer: origBuffer,
      originalExt: origExt,
      originalContentType: original.type || 'image/jpeg',
      previewBuffer,
      width,
      height,
      faceDescriptors,
    });

    if (!photo) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    return NextResponse.json({ photo }, { status: 201 });
  } catch (err) {
    console.error('[fotolink/admin/events/photos POST]', err);
    return NextResponse.json({ error: 'Erro ao salvar foto.' }, { status: 500 });
  }
}

export async function PATCH(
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
    const body = (await req.json()) as {
      photoId?: string;
      faceDescriptors?: unknown;
    };
    if (!body.photoId || !isSafeId(body.photoId)) {
      return NextResponse.json({ error: 'Foto inválida.' }, { status: 400 });
    }

    const descriptors = sanitizeFaceDescriptors(body.faceDescriptors);
    if (descriptors === undefined) {
      return NextResponse.json({ error: 'Descritores faciais inválidos.' }, { status: 400 });
    }

    const updated = await updatePhotoFaceDescriptors(eventId, body.photoId, descriptors);
    if (!updated) {
      return NextResponse.json({ error: 'Foto ou evento não encontrado.' }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      photoId: body.photoId,
      facesDetected: descriptors.length,
    });
  } catch {
    return NextResponse.json({ error: 'Erro ao salvar indexação facial.' }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: 'Acesso restrito ao administrador.' }, { status: 403 });
  }

  const { eventId } = await context.params;
  const { searchParams } = new URL(req.url);
  const photoId = searchParams.get('photoId') || '';

  if (!isSafeId(eventId) || !isSafeId(photoId)) {
    return NextResponse.json({ error: 'Parâmetros inválidos.' }, { status: 400 });
  }

  const removed = await deletePhoto(eventId, photoId);
  if (!removed) {
    return NextResponse.json({ error: 'Foto ou evento não encontrado.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, deletedPhotoId: photoId });
}
