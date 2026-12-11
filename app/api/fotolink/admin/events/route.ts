import { NextRequest, NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/fotolink-auth';
import {
  createEvent,
  safeImageExt,
  sanitizeDiscountTiers,
} from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: 'Acesso restrito ao administrador.' }, { status: 403 });
  }

  try {
    const formData = await req.formData();
    const name = String(formData.get('name') || '').trim();
    const date = String(formData.get('date') || '').trim();
    const category = String(formData.get('category') || 'Eventos').trim() || 'Eventos';
    const priceRaw = Number(formData.get('pricePerPhoto'));
    const pricePerPhoto = Number.isFinite(priceRaw) && priceRaw >= 0 ? Number(priceRaw.toFixed(2)) : 0;

    if (!name) {
      return NextResponse.json({ error: 'Informe o nome do evento.' }, { status: 400 });
    }
    if (!date) {
      return NextResponse.json({ error: 'Informe a data do evento.' }, { status: 400 });
    }

    let parsedTiers: unknown = [];
    const tiersJson = formData.get('discountTiers');
    if (typeof tiersJson === 'string' && tiersJson.trim()) {
      try {
        parsedTiers = JSON.parse(tiersJson);
      } catch {
        parsedTiers = [];
      }
    }
    const discountTiers = sanitizeDiscountTiers(parsedTiers);

    let coverBuffer: Buffer | null = null;
    let coverExt = '.jpg';
    let coverContentType = 'image/jpeg';
    const coverEntry = formData.get('cover');
    if (coverEntry instanceof File && coverEntry.size > 0) {
      coverExt = safeImageExt(coverEntry.name, coverEntry.type);
      coverContentType = coverEntry.type || 'image/jpeg';
      coverBuffer = Buffer.from(await coverEntry.arrayBuffer());
    }

    const event = await createEvent({
      name,
      date,
      category,
      pricePerPhoto,
      discountTiers,
      coverBuffer,
      coverExt,
      coverContentType,
    });

    return NextResponse.json({ event }, { status: 201 });
  } catch (err) {
    console.error('[fotolink/admin/events POST]', err);
    return NextResponse.json(
      { error: 'Erro ao criar evento. Tente novamente.' },
      { status: 500 }
    );
  }
}
