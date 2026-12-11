import { NextRequest, NextResponse } from 'next/server';
import { getMercadoPagoAccessToken } from '@/lib/fotolink-mercadopago';
import { getOrderById, updateOrder } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

const MP_API_BASE = 'https://api.mercadopago.com';

export async function GET() {
  return NextResponse.json({ ok: true, provider: 'mercadopago' });
}

/**
 * Mercado Pago IPN / Webhook handler.
 * Always verifies payment status directly against Mercado Pago servers before unlocking photos.
 */
export async function POST(req: NextRequest) {
  const token = getMercadoPagoAccessToken();
  if (!token) {
    return NextResponse.json({ ok: true, ignored: 'not_configured' });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      type?: string;
      action?: string;
      data?: { id?: string | number };
      id?: string | number;
    };

    const topic =
      req.nextUrl.searchParams.get('topic') ||
      req.nextUrl.searchParams.get('type') ||
      body.type ||
      '';

    const paymentIdRaw =
      body.data?.id ??
      req.nextUrl.searchParams.get('data.id') ??
      req.nextUrl.searchParams.get('id') ??
      body.id;

    const paymentId = paymentIdRaw ? String(paymentIdRaw).trim() : '';

    if (!paymentId || (topic && !topic.includes('payment'))) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    if (!/^\d+$/.test(paymentId)) {
      return NextResponse.json({ ok: true, ignored: 'invalid_payment_id' });
    }

    // Server-to-server verification directly with Mercado Pago
    const mpRes = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    });

    if (!mpRes.ok) {
      return NextResponse.json({ ok: false, error: 'mp_lookup_failed' }, { status: 202 });
    }

    const payment = (await mpRes.json()) as {
      id?: string | number;
      status?: string;
      external_reference?: string;
    };

    const orderId = payment.external_reference;
    if (!orderId) {
      return NextResponse.json({ ok: true, ignored: 'no_reference' });
    }

    let order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ ok: true, ignored: 'order_not_found' });
    }

    if (payment.status === 'approved' && order.status !== 'paid') {
      const updated = await updateOrder(order.id, {
        status: 'paid',
        paidAt: new Date().toISOString(),
        externalPaymentId: payment.id ? String(payment.id) : paymentId,
      });
      if (updated) order = updated;
    } else if (
      (payment.status === 'cancelled' || payment.status === 'rejected') &&
      order.status === 'pending'
    ) {
      const updated = await updateOrder(order.id, {
        externalPaymentId: payment.id ? String(payment.id) : paymentId,
      });
      if (updated) order = updated;
    }

    return NextResponse.json({ ok: true, orderId, status: order.status });
  } catch {
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
