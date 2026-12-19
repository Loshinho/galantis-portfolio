import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/fotolink-auth';
import {
  deleteEvent,
  isSafeId,
  safeImageExt,
  sanitizeDiscountTiers,
  updateEvent,
} from '@/lib/fotolink-store';
import { normalizePackFrame, sanitizeAccessCode } from '@/lib/fotolink-types';

export const dynamic = 'force-dynamic';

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
    return NextResponse.json({ error: 'ID de evento inválido.' }, { status: 400 });
  }

  try {
    const formData = await req.formData();

    const nameEntry = formData.get('name');
    const dateEntry = formData.get('date');
    const categoryEntry = formData.get('category');
    const packFrameEntry = formData.get('packFrame');
    const isPrivateEntry = formData.get('isPrivate');
    const accessCodeEntry = formData.get('accessCode');
    const isFullyFreeEntry = formData.get('isFullyFree');
    const freePhotosEntry = formData.get('freePhotosAvailable');
    const priceEntry = formData.get('pricePerPhoto');
    const tiersJson = formData.get('discountTiers');

    let isFullyFree: boolean | undefined;
    if (typeof isFullyFreeEntry === 'string') {
      isFullyFree = isFullyFreeEntry === 'true';
    }

    let freePhotosAvailable: number | undefined;
    if (freePhotosEntry !== null) {
      const parsedFree = Number(freePhotosEntry);
      if (Number.isFinite(parsedFree) && parsedFree >= 0) {
        freePhotosAvailable = Math.floor(parsedFree);
      }
    }

    let accessCode: string | null | undefined = undefined;
    if (typeof isPrivateEntry === 'string') {
      if (isPrivateEntry === 'true') {
        const cleaned = sanitizeAccessCode(
          typeof accessCodeEntry === 'string' ? accessCodeEntry : ''
        );
        if (!cleaned) {
          return NextResponse.json(
            { error: 'Para evento privado, informe uma senha numérica com exatos 5 dígitos.' },
            { status: 400 }
          );
        }
        accessCode = cleaned;
      } else {
        accessCode = null;
      }
    }

    let pricePerPhoto: number | undefined;
    if (priceEntry !== null) {
      const parsed = Number(priceEntry);
      if (Number.isFinite(parsed) && parsed >= 0) {
        pricePerPhoto = Number(parsed.toFixed(2));
      }
    }

    let discountTiers = undefined;
    if (typeof tiersJson === 'string') {
      try {
        discountTiers = sanitizeDiscountTiers(JSON.parse(tiersJson));
      } catch {
        discountTiers = undefined;
      }
    }

    let coverBuffer: Buffer | null = null;
    let coverExt = '.jpg';
    let coverContentType = 'image/jpeg';
    const coverEntry = formData.get('cover');
    if (coverEntry instanceof File && coverEntry.size > 0) {
      coverExt = safeImageExt(coverEntry.name, coverEntry.type);
      coverContentType = coverEntry.type || 'image/jpeg';
      coverBuffer = Buffer.from(await coverEntry.arrayBuffer());
    }

    const event = await updateEvent(eventId, {
      name: typeof nameEntry === 'string' && nameEntry.trim() ? nameEntry.trim() : undefined,
      date: typeof dateEntry === 'string' && dateEntry.trim() ? dateEntry.trim() : undefined,
      category:
        typeof categoryEntry === 'string' && categoryEntry.trim()
          ? categoryEntry.trim()
          : undefined,
      packFrame:
        typeof packFrameEntry === 'string' && packFrameEntry.trim()
          ? normalizePackFrame(packFrameEntry)
          : undefined,
      accessCode,
      isFullyFree,
      freePhotosAvailable,
      pricePerPhoto,
      discountTiers,
      coverBuffer,
      coverExt,
      coverContentType,
    });

    if (!event) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    return NextResponse.json({ event });
  } catch (err) {
    console.error('[fotolink/admin/events PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar evento.' }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ eventId: string }> }
) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: 'Acesso restrito ao administrador.' }, { status: 403 });
  }

  const { eventId } = await context.params;
  if (!isSafeId(eventId)) {
    return NextResponse.json({ error: 'ID de evento inválido.' }, { status: 400 });
  }

  const deleted = await deleteEvent(eventId);
  if (!deleted) {
    return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, deletedEventId: eventId });
}
