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

// ============================================================================
// PRIVATE EVENT 5-DIGIT PIN UNLOCK COOKIES
// ============================================================================

const UNLOCK_COOKIE_NAME = 'galantis_fotolink_unlocked';
const UNLOCK_MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

function hashEventAccessCode(eventId: string, accessCode: string): string {
  const secret = getSessionSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`evt_pin:${eventId}:${accessCode}`)
    .digest('base64url')
    .slice(0, 16);
}

function readUnlockedMapFromRaw(raw?: string): Record<string, string> {
  if (!raw) return {};
  try {
    const parts = raw.split('.');
    if (parts.length !== 2) return {};
    const [encoded, sig] = parts;
    const secret = getSessionSecret();
    const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return {};
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export async function isEventUnlockedInCookies(
  eventId: string,
  accessCode: string
): Promise<boolean> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(UNLOCK_COOKIE_NAME)?.value;
    const map = readUnlockedMapFromRaw(raw);
    const expected = hashEventAccessCode(eventId, accessCode);
    const actual = map[eventId];
    if (!actual || actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  } catch {
    return false;
  }
}

export async function attachUnlockedEventCookie(
  res: NextResponse,
  eventId: string,
  accessCode: string
): Promise<void> {
  const cookieStore = await cookies();
  const current = readUnlockedMapFromRaw(cookieStore.get(UNLOCK_COOKIE_NAME)?.value);
  current[eventId] = hashEventAccessCode(eventId, accessCode);

  // Keep cookie size bounded (most recent 40 unlocked events)
  const keys = Object.keys(current);
  if (keys.length > 40) {
    for (const oldKey of keys.slice(0, keys.length - 40)) {
      delete current[oldKey];
    }
  }

  const secret = getSessionSecret();
  const encoded = Buffer.from(JSON.stringify(current), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');

  res.cookies.set(UNLOCK_COOKIE_NAME, `${encoded}.${sig}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: UNLOCK_MAX_AGE_SEC,
  });
}

