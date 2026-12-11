import { NextRequest, NextResponse } from 'next/server';
import {
  attachSessionCookie,
  clearSessionCookie,
  createSessionToken,
  getCurrentSessionUser,
} from '@/lib/fotolink-auth';
import { authenticateOrRegisterUser, listOrdersByUser } from '@/lib/fotolink-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getCurrentSessionUser();
  if (!user) {
    return NextResponse.json({ user: null, orders: [] });
  }

  const orders = await listOrdersByUser(user.id, true);
  return NextResponse.json({ user, orders });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      phone?: string;
      password?: string;
      name?: string;
      mode?: 'login' | 'auto';
      includeToken?: boolean;
    };

    const result = await authenticateOrRegisterUser(
      body.phone || '',
      body.password || '',
      body.mode === 'login' ? 'login' : 'auto',
      body.name
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const sessionUser = {
      id: result.user.id,
      phone: result.user.phone,
      name: result.user.name || (result.user.role === 'admin' ? 'Julio Galantis' : ''),
      clicks: typeof result.user.clicks === 'number' ? result.user.clicks : 0,
      role: result.user.role,
    };

    const res = NextResponse.json({
      user: sessionUser,
      created: result.created,
      ...(body.includeToken ? { token: createSessionToken(sessionUser) } : {}),
    });
    attachSessionCookie(res, sessionUser);
    return res;
  } catch (err) {
    console.error('[fotolink/auth POST]', err);
    return NextResponse.json(
      { error: 'Não foi possível processar o login.' },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}
