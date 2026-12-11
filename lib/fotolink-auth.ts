import crypto from 'crypto';
import { cookies, headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { findUserById, getSessionSecret } from './fotolink-store';
import { SessionUser } from './fotolink-types';

export const FOTOLINK_COOKIE_NAME = 'galantis_fotolink_session';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

interface SessionPayload {
  uid: string;
  phone: string;
  role: 'admin' | 'customer';
  exp: number;
}

function signToken(payload: SessionPayload): string {
  const secret = getSessionSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function createSessionToken(user: SessionUser): string {
  return signToken({
    uid: user.id,
    phone: user.phone,
    role: user.role,
    exp: Date.now() + SESSION_MAX_AGE_SEC * 1000,
  });
}

function verifyToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const secret = getSessionSecret();
    const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.uid || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function attachSessionCookie(res: NextResponse, user: SessionUser): void {
  const token = createSessionToken(user);

  res.cookies.set(FOTOLINK_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(FOTOLINK_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

export async function getCurrentSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  let token = cookieStore.get(FOTOLINK_COOKIE_NAME)?.value;

  // Also support Authorization: Bearer <token> for native mobile apps (Galantis LiveSync)
  if (!token) {
    const reqHeaders = await headers();
    const authHeader = reqHeaders.get('authorization') || '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.slice(7).trim();
    }
  }

  if (!token) return null;

  const payload = verifyToken(token);
  if (!payload) return null;

  const user = await findUserById(payload.uid);
  if (!user) return null;

  return {
    id: user.id,
    phone: user.phone,
    name: user.name || (user.role === 'admin' ? 'Julio Galantis' : ''),
    clicks: typeof user.clicks === 'number' ? user.clicks : 0,
    role: user.role,
  };
}

export async function requireAdminSession(): Promise<SessionUser | null> {
  const user = await getCurrentSessionUser();
  if (!user || user.role !== 'admin') return null;
  return user;
}
