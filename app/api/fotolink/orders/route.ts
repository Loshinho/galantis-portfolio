import { NextRequest, NextResponse } from 'next/server';
import { attachSessionCookie, getCurrentSessionUser } from '@/lib/fotolink-auth';
import {
  createMercadoPagoPixPayment,
  createMercadoPagoPreference,
  getPublicBaseUrl,
  isMercadoPagoConfigured,
} from '@/lib/fotolink-mercadopago';
import {
  authenticateOrRegisterUser,
  generateId,
  isSafeId,
  listOrdersByUser,
  saveNewOrder,
  updateOrder,
  validateEventAndPhotoIdsForOrder,
} from '@/lib/fotolink-store';
import { FotoLinkOrder, SessionUser, calculatePhotoPricing } from '@/lib/fotolink-types';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getCurrentSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  const orders = await listOrdersByUser(user.id, false);
  return NextResponse.json({ orders });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      eventId?: string;
      photoIds?: string[];
      phone?: string;
      password?: string;
      name?: string;
      paymentMethod?: 'pix' | 'checkout_pro';
    };

    const eventId = (body.eventId || '').trim();
    if (!isSafeId(eventId)) {
      return NextResponse.json({ error: 'Evento inválido.' }, { status: 400 });
    }

    const requestedIds = Array.isArray(body.photoIds)
      ? Array.from(new Set(body.photoIds.filter((id): id is string => typeof id === 'string')))
      : [];

    if (requestedIds.length === 0) {
      return NextResponse.json(
        { error: 'Selecione pelo menos uma foto para finalizar a compra.' },
        { status: 400 }
      );
    }

    // 1. Resolve or authenticate/register customer account
    let sessionUser: SessionUser | null = await getCurrentSessionUser();
    let shouldAttachCookie = false;
    let accountCreated = false;

    if (!sessionUser || (body.phone && body.password)) {
      const authResult = await authenticateOrRegisterUser(
        body.phone || '',
        body.password || '',
        'auto',
        body.name
      );
      if (!authResult.ok) {
        return NextResponse.json({ error: authResult.error }, { status: authResult.status });
      }
      sessionUser = {
        id: authResult.user.id,
        phone: authResult.user.phone,
        name: authResult.user.name || (authResult.user.role === 'admin' ? 'Julio Galantis' : ''),
        clicks: typeof authResult.user.clicks === 'number' ? authResult.user.clicks : 0,
        role: authResult.user.role,
      };
      shouldAttachCookie = true;
      accountCreated = authResult.created;
    }

    // 2. Validate event & photos on the server and compute authoritative pricing
    const validated = await validateEventAndPhotoIdsForOrder(eventId, requestedIds);
    if (!validated) {
      return NextResponse.json({ error: 'Evento não encontrado.' }, { status: 404 });
    }

    if (validated.validPhotoIds.length === 0) {
      return NextResponse.json(
        { error: 'As fotos selecionadas não estão mais disponíveis neste evento.' },
        { status: 400 }
      );
    }

    const pricing = calculatePhotoPricing(
      validated.validPhotoIds.length,
      validated.event.pricePerPhoto,
      validated.event.discountTiers,
      validated.event.isFullyFree,
      validated.event.freePhotosAvailable
    );

    const now = new Date().toISOString();
    const order: FotoLinkOrder = {
      id: generateId('ord'),
      userId: sessionUser.id,
      userPhone: sessionUser.phone,
      eventId: validated.event.id,
      eventName: validated.event.name,
      photoIds: validated.validPhotoIds,
      photoNames: validated.validPhotoNames,
      unitPrice: pricing.unitPrice,
      freePhotosApplied: pricing.freePhotosApplied,
      subtotal: pricing.subtotal,
      discountPercent: pricing.discountPercent,
      discountAmount: pricing.discountAmount,
      total: pricing.total,
      status: pricing.total <= 0 ? 'paid' : 'pending',
      paymentProvider: 'mercadopago',
      createdAt: now,
      paidAt: pricing.total <= 0 ? now : undefined,
    };

    await saveNewOrder(order);

    // Free order edge case (R$ 0,00)
    if (order.status === 'paid') {
      const res = NextResponse.json({
        order,
        user: sessionUser,
        accountCreated,
        mode: 'free_unlocked',
        checkoutUrl: null,
      });
      if (shouldAttachCookie) attachSessionCookie(res, sessionUser);
      return res;
    }

    // 3. Initiate real Mercado Pago payment (Direct Instant Pix OR Checkout Pro)
    if (isMercadoPagoConfigured()) {
      const baseUrl = getPublicBaseUrl(req);

      if (body.paymentMethod === 'pix') {
        try {
          const pix = await createMercadoPagoPixPayment(order, baseUrl, sessionUser.name);
          await updateOrder(order.id, { externalPaymentId: pix.paymentId });
          order.externalPaymentId = pix.paymentId;

          const res = NextResponse.json({
            order,
            user: sessionUser,
            accountCreated,
            mode: 'mercadopago_pix',
            pix,
            checkoutUrl: null,
          });
          if (shouldAttachCookie) attachSessionCookie(res, sessionUser);
          return res;
        } catch (pixErr) {
          console.warn(
            '[fotolink/orders POST] Direct Pix fallback to Checkout Pro:',
            pixErr
          );
          // Gracefully fall back to Checkout Pro so the customer can always pay
        }
      }

      const mpPref = await createMercadoPagoPreference(order, baseUrl);
      const res = NextResponse.json({
        order,
        user: sessionUser,
        accountCreated,
        mode: 'mercadopago',
        checkoutUrl: mpPref.checkoutUrl,
        preferenceId: mpPref.preferenceId,
        isSandbox: mpPref.isSandbox,
      });
      if (shouldAttachCookie) attachSessionCookie(res, sessionUser);
      return res;
    }

    const res = NextResponse.json({
      order,
      user: sessionUser,
      accountCreated,
      mode: 'sandbox_demo',
      checkoutUrl: null,
    });
    if (shouldAttachCookie) attachSessionCookie(res, sessionUser);
    return res;
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível criar o pedido de pagamento.',
      },
      { status: 500 }
    );
  }
}
