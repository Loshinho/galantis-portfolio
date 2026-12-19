import { NextResponse } from 'next/server';
import { requireAdminSession } from '@/lib/fotolink-auth';
import { listAllOrders } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: 'Acesso restrito ao administrador.' }, { status: 403 });
  }

  try {
    const orders = await listAllOrders();
    return NextResponse.json({ orders });
  } catch (err) {
    console.error('[fotolink/admin/orders GET]', err);
    return NextResponse.json(
      { error: 'Erro ao buscar extrato de pedidos.' },
      { status: 500 }
    );
  }
}