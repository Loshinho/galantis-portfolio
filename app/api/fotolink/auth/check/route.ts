import { NextRequest, NextResponse } from 'next/server';
import { userExistsByPhone } from '@/lib/fotolink-store';
import { normalizeBrazilPhone } from '@/lib/fotolink-types';

export const dynamic = 'force-dynamic';

/**
 * Lightweight check so checkout can immediately inform the customer whether their phone
 * already has a FotoLink account (enter password) or will be registered on the spot.
 */
export async function GET(req: NextRequest) {
  const rawPhone = req.nextUrl.searchParams.get('phone') || '';
  const phone = normalizeBrazilPhone(rawPhone);

  if (phone.length < 10) {
    return NextResponse.json({ valid: false, exists: false });
  }

  const exists = await userExistsByPhone(phone);
  return NextResponse.json({ valid: true, exists });
}
