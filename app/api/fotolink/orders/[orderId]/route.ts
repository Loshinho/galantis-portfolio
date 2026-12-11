import { NextRequest, NextResponse } from 'next/server';
import { getCurrentSessionUser } from '@/lib/fotolink-auth';
import {
  createMercadoPagoPreference,
  getPublicBaseUrl,
  isMercadoPagoConfigured,
  verifyMercadoPagoPaymentForOrder,
} from '@/lib/fotolink-mercadopago';
import {
  getOrderById,
  getOrderDetailsWithPhotos,
  isSafeId,
  updateOrder,
} from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  const user = await getCurrentSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: 'Faça login com seu telefone e senha para acessar este pedido.' },
      { status: 401 }
    );
  }

  const { orderId } = await context.params;
  if (!isSafeId(orderId)) {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  let order = await getOrderById(orderId);
  if (!order) {
    return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
  }

  if (order.userId !== user.id && user.role !== 'admin') {
    return NextResponse.json(
      { error: 'Você não tem permissão para visualizar este pedido.' },
      { status: 403 }
    );
  }

  // If still pending and Mercado Pago is configured, sync status with MP API
  const paymentIdParam =
    req.nextUrl.searchParams.get('payment_id') ||
    req.nextUrl.searchParams.get('collection_id');
  const shouldSync =
    order.status === 'pending' &&
    isMercadoPagoConfigured() &&
    (Boolean(paymentIdParam) ||
      req.nextUrl.searchParams.get('sync') === '1' ||
      req.nextUrl.searchParams.get('mp') === 'success');

  if (shouldSync) {
    try {
      const check = await verifyMercadoPagoPaymentForOrder(order.id, paymentIdParam);
      if (check.approved) {
        const updated = await updateOrder(order.id, {
          status: 'paid',
          paidAt: order.paidAt || new Date().toISOString(),
          ...(check.externalPaymentId ? { externalPaymentId: check.externalPaymentId } : {}),
        });
        if (updated) order = updated;
      }
    } catch {
      // Keep current order status if MP temporarily unreachable
    }
  }

  const details = await getOrderDetailsWithPhotos(order);

  return NextResponse.json({
    order,
    eventDate: details.eventDate,
    eventCategory: details.eventCategory,
    eventDeleted: details.eventDeleted,
    photos: details.photos,
    mercadoPagoConfigured: isMercadoPagoConfigured(),
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  const user = await getCurrentSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Faça login para continuar.' }, { status: 401 });
  }

  const { orderId } = await context.params;
  if (!isSafeId(orderId)) {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'verify' | 'retry_mercadopago' | 'confirm_demo';
    paymentId?: string;
    demoMethod?: string;
  };

  let order = await getOrderById(orderId);
  if (!order) {
    return NextResponse.json({ error: 'Pedido não encontrado.' }, { status: 404 });
  }

  if (order.userId !== user.id && user.role !== 'admin') {
    return NextResponse.json({ error: 'Sem permissão para este pedido.' }, { status: 403 });
  }

  // 1. Local test mode confirmation (STRICTLY blocked whenever real MP token is active)
  if (body.action === 'confirm_demo') {
    if (isMercadoPagoConfigured()) {
      return NextResponse.json(
        { error: 'Simulação desativada porque o Mercado Pago real está configurado.' },
        { status: 403 }
      );
    }

    if (order.status !== 'paid') {
      const methodTag = body.demoMethod === 'card' ? 'card' : 'pix';
      const updated = await updateOrder(order.id, {
        status: 'paid',
        paidAt: new Date().toISOString(),
        externalPaymentId: `demo_mp_${methodTag}_${Date.now()}`,
      });
      if (updated) order = updated;
    }

    const details = await getOrderDetailsWithPhotos(order);
    return NextResponse.json({ order, photos: details.photos });
  }

  // 2. Retry generating a Mercado Pago checkout link for a pending order
  if (body.action === 'retry_mercadopago') {
    if (!isMercadoPagoConfigured()) {
      return NextResponse.json(
        { error: 'Mercado Pago ainda não configurado no servidor.' },
        { status: 400 }
      );
    }
    const baseUrl = getPublicBaseUrl(req);
    const mpPref = await createMercadoPagoPreference(order, baseUrl);
    return NextResponse.json({
      order,
      checkoutUrl: mpPref.checkoutUrl,
      preferenceId: mpPref.preferenceId,
    });
  }

  // 3. Verify payment with Mercado Pago servers
  if (order.status === 'pending' && isMercadoPagoConfigured()) {
    const check = await verifyMercadoPagoPaymentForOrder(order.id, body.paymentId);
    if (check.approved) {
      const updated = await updateOrder(order.id, {
        status: 'paid',
        paidAt: order.paidAt || new Date().toISOString(),
        ...(check.externalPaymentId ? { externalPaymentId: check.externalPaymentId } : {}),
      });
      if (updated) order = updated;
    }
    const details = await getOrderDetailsWithPhotos(order);
    return NextResponse.json({
      order,
      mpStatus: check.mpStatus || null,
      photos: details.photos,
    });
  }

  const details = await getOrderDetailsWithPhotos(order);
  return NextResponse.json({ order, photos: details.photos });
}
