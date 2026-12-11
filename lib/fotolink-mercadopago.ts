import { NextRequest } from 'next/server';
import { FotoLinkOrder } from './fotolink-types';

const MP_API_BASE = 'https://api.mercadopago.com';

export function getMercadoPagoAccessToken(): string | null {
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim();
  if (!token || token.length < 12 || token.includes('SEU_ACCESS_TOKEN')) {
    return null;
  }
  return token;
}

export function isMercadoPagoConfigured(): boolean {
  return getMercadoPagoAccessToken() !== null;
}

export function getPublicBaseUrl(req?: NextRequest): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  if (req) {
    const forwardedProto = req.headers.get('x-forwarded-proto');
    const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
    if (forwardedHost) {
      const proto = forwardedProto || (forwardedHost.includes('localhost') ? 'http' : 'https');
      return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
    }
    return req.nextUrl.origin.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export interface MercadoPagoPreferenceResult {
  preferenceId: string;
  checkoutUrl: string;
  isSandbox: boolean;
}

/**
 * Creates a real Mercado Pago Checkout Pro preference accepting Pix, Credit/Debit Card,
 * and Mercado Pago balance for a FotoLink order.
 */
export async function createMercadoPagoPreference(
  order: FotoLinkOrder,
  baseUrl: string
): Promise<MercadoPagoPreferenceResult> {
  const token = getMercadoPagoAccessToken();
  if (!token) {
    throw new Error('MERCADOPAGO_ACCESS_TOKEN não configurado.');
  }

  const isHttps = baseUrl.startsWith('https://') && !baseUrl.includes('localhost');
  const orderPath = `${baseUrl}/fotolink/pedido/${encodeURIComponent(order.id)}`;

  const payload: Record<string, unknown> = {
    items: [
      {
        id: order.id,
        title: `${order.eventName} (${order.photoIds.length} ${
          order.photoIds.length === 1 ? 'foto' : 'fotos'
        })`,
        description:
          order.discountPercent > 0
            ? `${order.photoIds.length} fotos originais em alta resolução (${order.discountPercent}% OFF aplicado)`
            : `${order.photoIds.length} ${
                order.photoIds.length === 1 ? 'foto original' : 'fotos originais'
              } em alta resolução`,
        quantity: 1,
        currency_id: 'BRL',
        unit_price: Number(order.total.toFixed(2)),
      },
    ],
    external_reference: order.id,
    statement_descriptor: 'GALANTIS FOTO',
    back_urls: {
      success: `${orderPath}?mp=success`,
      pending: `${orderPath}?mp=pending`,
      failure: `${orderPath}?mp=failure`,
    },
    metadata: {
      order_id: order.id,
      event_id: order.eventId,
      user_phone: order.userPhone,
      photo_count: order.photoIds.length,
    },
  };

  // Mercado Pago requires HTTPS non-localhost URLs for auto_return and webhook notifications
  if (isHttps) {
    payload.auto_return = 'approved';
    payload.notification_url = `${baseUrl}/api/fotolink/payments/mercadopago/webhook`;
  }

  const response = await fetch(`${MP_API_BASE}/checkout/preferences`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });

  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    init_point?: string;
    sandbox_init_point?: string;
    message?: string;
  };

  if (!response.ok || !data.id || (!data.init_point && !data.sandbox_init_point)) {
    throw new Error(
      data.message || `Falha ao criar checkout no Mercado Pago (HTTP ${response.status}).`
    );
  }

  // Mercado Pago officially deprecated sandbox_init_point: always use init_point (even with test credentials).
  const isSandbox = token.startsWith('TEST-');
  const checkoutUrl = data.init_point || data.sandbox_init_point!;

  return {
    preferenceId: data.id,
    checkoutUrl,
    isSandbox,
  };
}

export interface MercadoPagoPaymentCheckResult {
  approved: boolean;
  externalPaymentId?: string;
  mpStatus?: string;
  paymentMethod?: string;
}

/**
 * Verifies a payment directly with Mercado Pago servers (never trusting client query params alone).
 */
export async function verifyMercadoPagoPaymentForOrder(
  orderId: string,
  paymentId?: string | null
): Promise<MercadoPagoPaymentCheckResult> {
  const token = getMercadoPagoAccessToken();
  if (!token) {
    return { approved: false };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  // 1. Check direct payment ID if provided
  if (paymentId && /^\d+$/.test(paymentId.trim())) {
    const res = await fetch(`${MP_API_BASE}/v1/payments/${encodeURIComponent(paymentId.trim())}`, {
      headers,
      cache: 'no-store',
    });
    if (res.ok) {
      const payment = (await res.json()) as {
        id?: string | number;
        status?: string;
        external_reference?: string;
        payment_method_id?: string;
      };
      if (payment.external_reference === orderId) {
        return {
          approved: payment.status === 'approved',
          externalPaymentId: payment.id ? String(payment.id) : undefined,
          mpStatus: payment.status,
          paymentMethod: payment.payment_method_id,
        };
      }
    }
  }

  // 2. Fallback: search payments by external_reference = orderId
  const searchUrl = `${MP_API_BASE}/v1/payments/search?external_reference=${encodeURIComponent(
    orderId
  )}&sort=date_created&criteria=desc&limit=5`;

  const searchRes = await fetch(searchUrl, {
    headers,
    cache: 'no-store',
  });

  if (!searchRes.ok) {
    return { approved: false };
  }

  const searchData = (await searchRes.json()) as {
    results?: Array<{
      id?: string | number;
      status?: string;
      external_reference?: string;
      payment_method_id?: string;
    }>;
  };

  const results = Array.isArray(searchData.results) ? searchData.results : [];
  const approved = results.find(
    (p) => p.external_reference === orderId && p.status === 'approved'
  );
  if (approved) {
    return {
      approved: true,
      externalPaymentId: approved.id ? String(approved.id) : undefined,
      mpStatus: approved.status,
      paymentMethod: approved.payment_method_id,
    };
  }

  const latest = results.find((p) => p.external_reference === orderId);
  return {
    approved: false,
    externalPaymentId: latest?.id ? String(latest.id) : undefined,
    mpStatus: latest?.status,
    paymentMethod: latest?.payment_method_id,
  };
}

export interface MercadoPagoPixResult {
  paymentId: string;
  qrCode: string;
  qrCodeBase64: string;
  ticketUrl: string | null;
  expiresAt: string | null;
}

/**
 * Creates a real instant Mercado Pago Pix payment directly via /v1/payments so the customer
 * gets a live QR Code + Copia-e-Cola right inside the site and is redirected automatically
 * to the download screen the very second Pix is paid.
 */
export async function createMercadoPagoPixPayment(
  order: FotoLinkOrder,
  baseUrl: string,
  payerName?: string
): Promise<MercadoPagoPixResult> {
  const token = getMercadoPagoAccessToken();
  if (!token) {
    throw new Error('MERCADOPAGO_ACCESS_TOKEN não configurado.');
  }

  const isHttps = baseUrl.startsWith('https://') && !baseUrl.includes('localhost');
  const cleanPhone = (order.userPhone || '').replace(/\D/g, '') || 'cliente';
  const safeName = (payerName || 'Cliente Galantis').trim();
  const nameParts = safeName.split(/\s+/);
  const firstName = nameParts[0] || 'Cliente';
  const lastName = nameParts.slice(1).join(' ') || 'FotoLink';

  const expirationDate = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const payload: Record<string, unknown> = {
    transaction_amount: Number(order.total.toFixed(2)),
    description: `${order.eventName} (${order.photoIds.length} ${
      order.photoIds.length === 1 ? 'foto' : 'fotos'
    })`,
    payment_method_id: 'pix',
    external_reference: order.id,
    date_of_expiration: expirationDate,
    payer: {
      email: `cliente.${cleanPhone}@galantis.online`,
      first_name: firstName,
      last_name: lastName,
    },
    metadata: {
      order_id: order.id,
      event_id: order.eventId,
      user_phone: order.userPhone,
      photo_count: order.photoIds.length,
    },
  };

  if (isHttps) {
    payload.notification_url = `${baseUrl}/api/fotolink/payments/mercadopago/webhook`;
  }

  const response = await fetch(`${MP_API_BASE}/v1/payments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': `pix_${order.id}`,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });

  const data = (await response.json().catch(() => ({}))) as {
    id?: string | number;
    message?: string;
    date_of_expiration?: string;
    point_of_interaction?: {
      transaction_data?: {
        qr_code?: string;
        qr_code_base64?: string;
        ticket_url?: string;
      };
    };
  };

  const tx = data.point_of_interaction?.transaction_data;
  if (!response.ok || !data.id || !tx?.qr_code || !tx?.qr_code_base64) {
    throw new Error(
      data.message || `Não foi possível gerar o Pix no Mercado Pago (HTTP ${response.status}).`
    );
  }

  return {
    paymentId: String(data.id),
    qrCode: tx.qr_code,
    qrCodeBase64: tx.qr_code_base64,
    ticketUrl: tx.ticket_url || null,
    expiresAt: data.date_of_expiration || expirationDate,
  };
}

