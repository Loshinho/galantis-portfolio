import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { FieldValue } from 'firebase-admin/firestore';
import {
  ensureStorageBucketCors,
  getFirestoreDb,
  getStorageBucket,
  isFirebaseConfigured,
} from './firebase-admin';
import {
  DiscountTier,
  FotoLinkDatabase,
  FotoLinkEvent,
  FotoLinkOrder,
  FotoLinkPhoto,
  FotoLinkUser,
  PackFrameId,
  PublicEventSummary,
  PublicPhotoItem,
  normalizeBrazilPhone,
  normalizePackFrame,
  sanitizeAccessCode,
} from './fotolink-types';

export { isFirebaseConfigured };

const DATA_ROOT = path.join(process.cwd(), 'data', 'fotolink');
const DB_FILE = path.join(DATA_ROOT, 'db.json');
const UPLOADS_ROOT = path.join(DATA_ROOT, 'uploads');
const SECRET_FILE = path.join(DATA_ROOT, '.session-secret');

const ADMIN_USER_ID = 'user_admin_galantis';
const ADMIN_PHONE = '31995977942';
const ADMIN_DEFAULT_PASSWORD = 'Mellogang244@';

const COL_USERS = 'fotolink_users';
const COL_EVENTS = 'fotolink_events';
const COL_ORDERS = 'fotolink_orders';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

let adminSeededInFirestore = false;

export function isSafeId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id.length <= 120 && SAFE_ID_REGEX.test(id);
}

export function generateId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, storedSalt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function safeImageExt(filename: string, mimeType: string, allowHeic = false): string {
  const ext = path.extname(filename || '').toLowerCase();
  const allowed = allowHeic
    ? ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.heic']
    : ['.jpg', '.jpeg', '.png', '.webp', '.avif'];
  if (allowed.includes(ext)) {
    return ext === '.jpeg' ? '.jpg' : ext;
  }
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  if (mimeType === 'image/avif') return '.avif';
  if (allowHeic && (mimeType === 'image/heic' || mimeType === 'image/heif')) return '.heic';
  return '.jpg';
}

export function getMimeTypeForFilename(filename: string): string {
  const ext = path.extname(filename || '').toLowerCase();
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.heic':
    case '.heif':
      return 'image/heic';
    case '.avif':
      return 'image/avif';
    case '.tif':
    case '.tiff':
      return 'image/tiff';
    default:
      return 'application/octet-stream';
  }
}

export function sanitizeDownloadFilename(name: string, fallback: string): string {
  const cleaned = path
    .basename(name || fallback)
    .replace(/[\r\n"\\/:*?<>|]/g, '_')
    .trim();
  return cleaned || fallback;
}

export function sanitizeFaceDescriptors(raw: unknown): number[][] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: number[][] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 128) continue;
    const vec: number[] = [];
    let valid = true;
    for (let i = 0; i < 128; i++) {
      const n = Number(entry[i]);
      if (!Number.isFinite(n)) {
        valid = false;
        break;
      }
      vec.push(Math.round(n * 100000) / 100000);
    }
    if (valid) result.push(vec);
  }
  return result;
}

export function sanitizeDiscountTiers(raw: unknown): DiscountTier[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: DiscountTier[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const minPhotos = Math.floor(Number(rec.minPhotos));
    const discountPercent = Number(rec.discountPercent);
    if (
      Number.isFinite(minPhotos) &&
      minPhotos >= 2 &&
      Number.isFinite(discountPercent) &&
      discountPercent > 0 &&
      discountPercent <= 95
    ) {
      cleaned.push({
        id:
          typeof rec.id === 'string' && rec.id.trim()
            ? rec.id.trim().slice(0, 40)
            : generateId('tier'),
        minPhotos,
        discountPercent: Number(discountPercent.toFixed(1)),
      });
    }
  }
  return cleaned.sort((a, b) => a.minPhotos - b.minPhotos);
}

function ensureLocalDirectories() {
  if (!fs.existsSync(DATA_ROOT)) {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_ROOT)) {
    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
  }
}

export function getSessionSecret(): string {
  if (process.env.FOTOLINK_SESSION_SECRET && process.env.FOTOLINK_SESSION_SECRET.length >= 16) {
    return process.env.FOTOLINK_SESSION_SECRET;
  }
  // Serverless-safe deterministic secret fallback (works on Vercel's read-only filesystem)
  const cloudSeed =
    process.env.FIREBASE_PRIVATE_KEY ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (cloudSeed) {
    return crypto
      .createHmac('sha256', cloudSeed)
      .update('galantis-fotolink-session-secret-v1')
      .digest('hex');
  }
  ensureLocalDirectories();
  if (fs.existsSync(SECRET_FILE)) {
    const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
  return generated;
}

function createAdminUser(): FotoLinkUser {
  const { hash, salt } = hashPassword(ADMIN_DEFAULT_PASSWORD);
  return {
    id: ADMIN_USER_ID,
    phone: ADMIN_PHONE,
    name: 'Julio Galantis',
    clicks: 0,
    passwordHash: hash,
    passwordSalt: salt,
    role: 'admin',
    createdAt: new Date().toISOString(),
  };
}

// ============================================================================
// LOCAL DISK FALLBACK HELPERS (used automatically when Firebase env vars aren't set)
// ============================================================================

function readLocalDatabase(): FotoLinkDatabase {
  ensureLocalDirectories();
  if (!fs.existsSync(DB_FILE)) {
    const initial: FotoLinkDatabase = {
      users: [createAdminUser()],
      events: [],
      orders: [],
    };
    writeLocalDatabase(initial);
    return initial;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<FotoLinkDatabase>;
    const db: FotoLinkDatabase = {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    };

    const hasAdmin = db.users.some((u) => normalizeBrazilPhone(u.phone) === ADMIN_PHONE);
    if (!hasAdmin) {
      db.users.unshift(createAdminUser());
      writeLocalDatabase(db);
    }

    return db;
  } catch {
    const fallback: FotoLinkDatabase = {
      users: [createAdminUser()],
      events: [],
      orders: [],
    };
    writeLocalDatabase(fallback);
    return fallback;
  }
}

function writeLocalDatabase(db: FotoLinkDatabase): void {
  ensureLocalDirectories();
  const tmpPath = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_FILE);
}

function getLocalEventDir(eventId: string): string {
  if (!isSafeId(eventId)) throw new Error('ID de evento inválido');
  return path.join(UPLOADS_ROOT, eventId);
}

function ensureLocalEventDirs(eventId: string) {
  ensureLocalDirectories();
  const eventDir = getLocalEventDir(eventId);
  const previewsDir = path.join(eventDir, 'previews');
  const originalsDir = path.join(eventDir, 'originals');
  fs.mkdirSync(previewsDir, { recursive: true });
  fs.mkdirSync(originalsDir, { recursive: true });
  return { eventDir, previewsDir, originalsDir };
}

function getLocalCoverFilePath(eventId: string, filename: string): string {
  return path.join(getLocalEventDir(eventId), path.basename(filename));
}

function getLocalPreviewFilePath(eventId: string, filename: string): string {
  return path.join(getLocalEventDir(eventId), 'previews', path.basename(filename));
}

function getLocalOriginalFilePath(eventId: string, filename: string): string {
  return path.join(getLocalEventDir(eventId), 'originals', path.basename(filename));
}

function computeLocalDirectorySizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += computeLocalDirectorySizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    }
  } catch {
    return total;
  }
  return total;
}

// ============================================================================
// FIREBASE FIRESTORE + CLOUD STORAGE HELPERS
// ============================================================================

interface FirestoreEventDoc {
  id: string;
  name: string;
  date: string;
  category: string;
  coverFile: string | null;
  coverSizeBytes?: number;
  packFrame?: PackFrameId;
  accessCode?: string | null;
  isFullyFree?: boolean;
  freePhotosAvailable?: number;
  pricePerPhoto: number;
  discountTiers: DiscountTier[];
  photoCount: number;
  firstPhotoId: string | null;
  totalStorageBytes: number;
  createdAt: string;
  updatedAt: string;
}

interface FirestorePhotoDoc {
  id: string;
  originalName: string;
  previewFile: string;
  originalFile: string;
  width: number;
  height: number;
  aspectRatio: number;
  previewSizeBytes: number;
  originalSizeBytes: number;
  uploadedAt: string;
  faceDescriptorsJson?: string | null;
}

function storageCoverPath(eventId: string, coverFile: string): string {
  return `fotolink/events/${eventId}/${path.basename(coverFile)}`;
}

function storagePreviewPath(eventId: string, previewFile: string): string {
  return `fotolink/events/${eventId}/previews/${path.basename(previewFile)}`;
}

function storageOriginalPath(eventId: string, originalFile: string): string {
  return `fotolink/events/${eventId}/originals/${path.basename(originalFile)}`;
}

// In-memory Signed URL cache for event covers (invalidated on cover update/delete)
const coverSignedUrlCache = new Map<string, { url: string; expiresAt: number }>();

/**
 * Automatically optimizes event cover photos on upload (max 900x1200 WebP ~45-110 KB)
 * so cover images render near-instantly on mobile and desktop networks.
 */
async function optimizeCoverBufferOnServer(
  buffer: Buffer,
  fallbackExt: string,
  fallbackContentType: string
): Promise<{ buffer: Buffer; ext: string; contentType: string }> {
  // If client already compressed to a lightweight WebP <= 150 KB, avoid double-recompression
  if (
    (fallbackContentType === 'image/webp' || fallbackExt === '.webp') &&
    buffer.length <= 150 * 1024
  ) {
    return { buffer, ext: '.webp', contentType: 'image/webp' };
  }

  try {
    const sharpPkg = 'sharp';
    const sharpMod = (await import(/* webpackIgnore: true */ sharpPkg)) as {
      default?: (input: Buffer) => {
        rotate: () => {
          resize: (opts: {
            width: number;
            height: number;
            fit: 'inside';
            withoutEnlargement: boolean;
          }) => {
            webp: (opts: { quality: number; effort: number }) => {
              toBuffer: () => Promise<Buffer>;
            };
          };
        };
      };
    };
    const sharpFn = sharpMod.default || (sharpMod as unknown as NonNullable<typeof sharpMod.default>);
    const optimized = await sharpFn(buffer)
      .rotate()
      .resize({
        width: 900,
        height: 1200,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82, effort: 5 })
      .toBuffer();

    if (optimized.length > 0 && optimized.length < buffer.length) {
      return { buffer: optimized, ext: '.webp', contentType: 'image/webp' };
    }
  } catch {
    // Graceful fallback if sharp is unavailable in the runtime
  }

  return {
    buffer,
    ext: fallbackExt || '.jpg',
    contentType: fallbackContentType || getMimeTypeForFilename(`cover${fallbackExt || '.jpg'}`),
  };
}

async function ensureAdminUserInFirestore(): Promise<void> {
  if (adminSeededInFirestore) return;
  const db = getFirestoreDb();
  const ref = db.collection(COL_USERS).doc(ADMIN_USER_ID);
  const snap = await ref.get();
  if (!snap.exists) {
    const existingByPhone = await db
      .collection(COL_USERS)
      .where('phone', '==', ADMIN_PHONE)
      .limit(1)
      .get();
    if (existingByPhone.empty) {
      await ref.set(createAdminUser());
    }
  }
  adminSeededInFirestore = true;
}

function mapFirestorePhotoToRecord(doc: FirestorePhotoDoc): FotoLinkPhoto {
  let faceDescriptors: number[][] | undefined;
  if (typeof doc.faceDescriptorsJson === 'string') {
    try {
      const parsed = JSON.parse(doc.faceDescriptorsJson);
      if (Array.isArray(parsed)) faceDescriptors = parsed;
    } catch {
      faceDescriptors = undefined;
    }
  }
  return {
    id: doc.id,
    originalName: doc.originalName,
    previewFile: doc.previewFile,
    originalFile: doc.originalFile,
    width: doc.width,
    height: doc.height,
    aspectRatio: doc.aspectRatio,
    previewSizeBytes: doc.previewSizeBytes || 0,
    originalSizeBytes: doc.originalSizeBytes || 0,
    uploadedAt: doc.uploadedAt,
    ...(faceDescriptors !== undefined ? { faceDescriptors } : {}),
  };
}

export function mapPublicPhoto(eventId: string, p: FotoLinkPhoto): PublicPhotoItem {
  return {
    id: p.id,
    originalName: p.originalName,
    previewUrl: `/api/fotolink/media/preview/${encodeURIComponent(eventId)}/${encodeURIComponent(
      p.id
    )}`,
    width: p.width,
    height: p.height,
    aspectRatio: p.aspectRatio,
    uploadedAt: p.uploadedAt,
    hasFaceData: Array.isArray(p.faceDescriptors),
  };
}

function mapFirestorePhotoDocToPublic(eventId: string, p: FirestorePhotoDoc): PublicPhotoItem {
  return {
    id: p.id,
    originalName: p.originalName,
    previewUrl: `/api/fotolink/media/preview/${encodeURIComponent(eventId)}/${encodeURIComponent(
      p.id
    )}`,
    width: p.width,
    height: p.height,
    aspectRatio: p.aspectRatio,
    uploadedAt: p.uploadedAt,
    hasFaceData: typeof p.faceDescriptorsJson === 'string',
  };
}

function buildEventSummary(
  ev: {
    id: string;
    name: string;
    date: string;
    category: string;
    coverFile: string | null;
    packFrame?: PackFrameId;
    accessCode?: string | null;
    isFullyFree?: boolean;
    freePhotosAvailable?: number;
    pricePerPhoto: number;
    discountTiers: DiscountTier[];
    photoCount: number;
    firstPhotoId: string | null;
    totalStorageBytes: number;
    createdAt: string;
    updatedAt: string;
  },
  paidOrdersForEvent?: FotoLinkOrder[],
  includeAdminMetrics = false
): PublicEventSummary {
  const coverUrl = ev.coverFile
    ? `/api/fotolink/media/cover/${encodeURIComponent(ev.id)}?v=${encodeURIComponent(ev.updatedAt)}`
    : ev.firstPhotoId
      ? `/api/fotolink/media/preview/${encodeURIComponent(ev.id)}/${encodeURIComponent(
          ev.firstPhotoId
        )}`
      : null;

  const cleanAccessCode = sanitizeAccessCode(ev.accessCode);

  const summary: PublicEventSummary = {
    id: ev.id,
    name: ev.name,
    date: ev.date,
    category: ev.category,
    coverUrl,
    packFrame: normalizePackFrame(ev.packFrame),
    isPrivate: Boolean(cleanAccessCode),
    isFullyFree: ev.isFullyFree || false,
    freePhotosAvailable: ev.freePhotosAvailable || 0,
    pricePerPhoto: ev.pricePerPhoto,
    discountTiers: ev.discountTiers,
    photoCount: ev.photoCount,
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
  };

  if (includeAdminMetrics) {
    const paid = paidOrdersForEvent || [];
    summary.accessCode = cleanAccessCode;
    summary.soldPhotosCount = paid.reduce((acc, o) => acc + o.photoIds.length, 0);
    summary.revenueBrl = Number(paid.reduce((acc, o) => acc + o.total, 0).toFixed(2));
    summary.storageBytes = ev.totalStorageBytes;
  }

  return summary;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) clean[key] = value;
  }
  return clean as Partial<T>;
}

// ============================================================================
// PUBLIC ASYNC STORE API (Dual Mode: Firebase Cloud OR Local Disk Fallback)
// ============================================================================

export async function findUserById(userId: string): Promise<FotoLinkUser | null> {
  if (!userId) return null;
  if (isFirebaseConfigured()) {
    await ensureAdminUserInFirestore();
    const db = getFirestoreDb();
    const snap = await db.collection(COL_USERS).doc(userId).get();
    if (!snap.exists) return null;
    return snap.data() as FotoLinkUser;
  }
  const db = readLocalDatabase();
  return db.users.find((u) => u.id === userId) || null;
}

export async function userExistsByPhone(rawPhone: string): Promise<boolean> {
  const phone = normalizeBrazilPhone(rawPhone);
  if (phone.length < 10) return false;
  if (isFirebaseConfigured()) {
    await ensureAdminUserInFirestore();
    const db = getFirestoreDb();
    const snap = await db.collection(COL_USERS).where('phone', '==', phone).limit(1).get();
    return !snap.empty;
  }
  const db = readLocalDatabase();
  return db.users.some((u) => normalizeBrazilPhone(u.phone) === phone);
}

export async function authenticateOrRegisterUser(
  rawPhone: string,
  password: string,
  mode: 'login' | 'auto' = 'auto',
  rawName?: string
): Promise<
  | { ok: true; user: FotoLinkUser; created: boolean }
  | { ok: false; error: string; status: number }
> {
  const phone = normalizeBrazilPhone(rawPhone);
  if (phone.length < 10 || phone.length > 11) {
    return { ok: false, error: 'Informe um número de telefone válido com DDD.', status: 400 };
  }
  if (!password || password.length < 4) {
    return { ok: false, error: 'A senha precisa ter pelo menos 4 caracteres.', status: 400 };
  }

  if (isFirebaseConfigured()) {
    await ensureAdminUserInFirestore();
    const db = getFirestoreDb();
    const snap = await db.collection(COL_USERS).where('phone', '==', phone).limit(1).get();

    if (!snap.empty) {
      const doc = snap.docs[0];
      const existing = doc.data() as FotoLinkUser;
      if (!verifyPassword(password, existing.passwordHash, existing.passwordSalt)) {
        return { ok: false, error: 'Senha incorreta para este número.', status: 401 };
      }
      if (typeof existing.clicks !== 'number') {
        existing.clicks = 0;
        await doc.ref.update({ clicks: 0 });
      }
      return { ok: true, user: existing, created: false };
    }

    if (mode === 'login') {
      return {
        ok: false,
        error: 'Número ainda não cadastrado. Clique em "Criar conta" ou finalize um pedido.',
        status: 404,
      };
    }

    const trimmedName = (rawName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (trimmedName.length < 2) {
      return { ok: false, error: 'Informe seu nome para criar sua conta.', status: 400 };
    }

    const { hash, salt } = hashPassword(password);
    const newUser: FotoLinkUser = {
      id: generateId('usr'),
      phone,
      name: trimmedName,
      clicks: 0,
      passwordHash: hash,
      passwordSalt: salt,
      role: phone === ADMIN_PHONE ? 'admin' : 'customer',
      createdAt: new Date().toISOString(),
    };
    await db.collection(COL_USERS).doc(newUser.id).set(newUser);
    return { ok: true, user: newUser, created: true };
  }

  // Local fallback
  const db = readLocalDatabase();
  const existing = db.users.find((u) => normalizeBrazilPhone(u.phone) === phone);

  if (existing) {
    if (!verifyPassword(password, existing.passwordHash, existing.passwordSalt)) {
      return { ok: false, error: 'Senha incorreta para este número.', status: 401 };
    }
    if (typeof existing.clicks !== 'number') {
      existing.clicks = 0;
      writeLocalDatabase(db);
    }
    return { ok: true, user: existing, created: false };
  }

  if (mode === 'login') {
    return {
      ok: false,
      error: 'Número ainda não cadastrado. Clique em "Criar conta" ou finalize um pedido.',
      status: 404,
    };
  }

  const trimmedName = (rawName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (trimmedName.length < 2) {
    return { ok: false, error: 'Informe seu nome para criar sua conta.', status: 400 };
  }

  const { hash, salt } = hashPassword(password);
  const newUser: FotoLinkUser = {
    id: generateId('usr'),
    phone,
    name: trimmedName,
    clicks: 0,
    passwordHash: hash,
    passwordSalt: salt,
    role: phone === ADMIN_PHONE ? 'admin' : 'customer',
    createdAt: new Date().toISOString(),
  };

  db.users.push(newUser);
  writeLocalDatabase(db);
  return { ok: true, user: newUser, created: true };
}

export interface AdminStatsSummary {
  totalEvents: number;
  totalPhotos: number;
  totalSoldPhotos: number;
  totalRevenueBrl: number;
  totalStorageBytes: number;
}

export async function listEvents(options: {
  q?: string;
  dateFilter?: string;
  categoryFilter?: string;
  includeAdminMetrics?: boolean;
}): Promise<{
  events: PublicEventSummary[];
  categories: string[];
  stats?: AdminStatsSummary;
}> {
  const q = (options.q || '').trim().toLowerCase();
  const dateFilter = (options.dateFilter || '').trim();
  const categoryFilter = (options.categoryFilter || '').trim().toLowerCase();
  const includeAdminMetrics = Boolean(options.includeAdminMetrics);

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventsSnap = await db.collection(COL_EVENTS).get();
    const allEvents: FirestoreEventDoc[] = eventsSnap.docs.map(
      (d) => d.data() as FirestoreEventDoc
    );

    let paidOrders: FotoLinkOrder[] = [];
    if (includeAdminMetrics) {
      const ordersSnap = await db.collection(COL_ORDERS).where('status', '==', 'paid').get();
      paidOrders = ordersSnap.docs.map((d) => d.data() as FotoLinkOrder);
    }

    const categories = Array.from(
      new Set(allEvents.map((ev) => ev.category).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

    let filtered = [...allEvents];
    if (q) {
      filtered = filtered.filter(
        (ev) =>
          ev.name.toLowerCase().includes(q) ||
          ev.category.toLowerCase().includes(q) ||
          ev.date.includes(q)
      );
    }
    if (dateFilter) {
      filtered = filtered.filter((ev) => ev.date.startsWith(dateFilter));
    }
    if (categoryFilter && categoryFilter !== 'todas') {
      filtered = filtered.filter((ev) => ev.category.toLowerCase() === categoryFilter);
    }

    filtered.sort((a, b) => {
      const dateCmp = (b.date || '').localeCompare(a.date || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

    const events = filtered.map((ev) =>
      buildEventSummary(
        ev,
        includeAdminMetrics ? paidOrders.filter((o) => o.eventId === ev.id) : undefined,
        includeAdminMetrics
      )
    );

    if (!includeAdminMetrics) {
      return { events, categories };
    }

    const stats: AdminStatsSummary = {
      totalEvents: allEvents.length,
      totalPhotos: allEvents.reduce((acc, ev) => acc + (ev.photoCount || 0), 0),
      totalSoldPhotos: paidOrders.reduce((acc, o) => acc + o.photoIds.length, 0),
      totalRevenueBrl: Number(paidOrders.reduce((acc, o) => acc + o.total, 0).toFixed(2)),
      totalStorageBytes: allEvents.reduce((acc, ev) => acc + (ev.totalStorageBytes || 0), 0),
    };

    return { events, categories, stats };
  }

  // Local fallback
  const db = readLocalDatabase();
  let filtered = [...db.events];

  if (q) {
    filtered = filtered.filter(
      (ev) =>
        ev.name.toLowerCase().includes(q) ||
        ev.category.toLowerCase().includes(q) ||
        ev.date.includes(q)
    );
  }
  if (dateFilter) {
    filtered = filtered.filter((ev) => ev.date.startsWith(dateFilter));
  }
  if (categoryFilter && categoryFilter !== 'todas') {
    filtered = filtered.filter((ev) => ev.category.toLowerCase() === categoryFilter);
  }

  filtered.sort((a, b) => {
    const dateCmp = (b.date || '').localeCompare(a.date || '');
    if (dateCmp !== 0) return dateCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });

  const paidOrders = includeAdminMetrics ? db.orders.filter((o) => o.status === 'paid') : [];
  const events = filtered.map((ev) =>
    buildEventSummary(
      {
        id: ev.id,
        name: ev.name,
        date: ev.date,
        category: ev.category,
        coverFile: ev.coverFile,
        packFrame: ev.packFrame,
        accessCode: ev.accessCode,
        pricePerPhoto: ev.pricePerPhoto,
        discountTiers: ev.discountTiers,
        photoCount: ev.photos.length,
        firstPhotoId: ev.photos[0]?.id || null,
        totalStorageBytes: includeAdminMetrics
          ? computeLocalDirectorySizeBytes(getLocalEventDir(ev.id))
          : 0,
        createdAt: ev.createdAt,
        updatedAt: ev.updatedAt,
      },
      includeAdminMetrics ? paidOrders.filter((o) => o.eventId === ev.id) : undefined,
      includeAdminMetrics
    )
  );

  const categories = Array.from(
    new Set(db.events.map((ev) => ev.category).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  if (!includeAdminMetrics) {
    return { events, categories };
  }

  ensureLocalDirectories();
  const stats: AdminStatsSummary = {
    totalEvents: db.events.length,
    totalPhotos: db.events.reduce((acc, ev) => acc + ev.photos.length, 0),
    totalSoldPhotos: paidOrders.reduce((acc, o) => acc + o.photoIds.length, 0),
    totalRevenueBrl: Number(paidOrders.reduce((acc, o) => acc + o.total, 0).toFixed(2)),
    totalStorageBytes: computeLocalDirectorySizeBytes(UPLOADS_ROOT),
  };

  return { events, categories, stats };
}

export async function getEventAccessCode(eventId: string): Promise<string | null> {
  if (!isSafeId(eventId)) return null;
  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_EVENTS).doc(eventId).get();
    if (!snap.exists) return null;
    const data = snap.data() as FirestoreEventDoc;
    return sanitizeAccessCode(data.accessCode);
  }
  const db = readLocalDatabase();
  const ev = db.events.find((e) => e.id === eventId);
  return ev ? sanitizeAccessCode(ev.accessCode) : null;
}

export async function getEventWithPhotos(
  eventId: string,
  options: {
    page?: number | null;
    limit?: number;
    ids?: string[] | null;
    includeAdminMetrics?: boolean;
    metadataOnly?: boolean;
  }
): Promise<{
  event: PublicEventSummary;
  photos: PublicPhotoItem[];
  pagination?: {
    page: number;
    limit: number;
    totalPhotos: number;
    totalPages: number;
  };
} | null> {
  if (!isSafeId(eventId)) return null;
  const includeAdminMetrics = Boolean(options.includeAdminMetrics);

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const evDoc = eventSnap.data() as FirestoreEventDoc;
    const paidOrders = includeAdminMetrics
      ? (
          await db.collection(COL_ORDERS).where('eventId', '==', eventId).get()
        ).docs
          .map((d) => d.data() as FotoLinkOrder)
          .filter((o) => o.status === 'paid')
      : undefined;

    const summary = buildEventSummary(evDoc, paidOrders, includeAdminMetrics);
    if (options.metadataOnly) {
      return {
        event: summary,
        photos: [],
        pagination: {
          page: 1,
          limit: 48,
          totalPhotos: summary.photoCount,
          totalPages: 1,
        },
      };
    }
    const photosCol = eventRef.collection('photos');

    // Mode 1: Specific IDs hydration (for cart & facial matches across pages)
    if (options.ids !== null && options.ids !== undefined) {
      const uniqueIds = Array.from(new Set(options.ids.filter((id) => isSafeId(id))));
      if (uniqueIds.length === 0) {
        return { event: summary, photos: [] };
      }
      const refs = uniqueIds.map((id) => photosCol.doc(id));
      const snaps = await db.getAll(...refs);
      const foundMap = new Map<string, PublicPhotoItem>();
      for (const s of snaps) {
        if (s.exists) {
          foundMap.set(s.id, mapFirestorePhotoDocToPublic(eventId, s.data() as FirestorePhotoDoc));
        }
      }
      const matched = uniqueIds
        .map((id) => foundMap.get(id))
        .filter((p): p is PublicPhotoItem => Boolean(p));
      return { event: summary, photos: matched };
    }

    // Mode 2: Server-side pagination (48 photos per page)
    const totalPhotos = evDoc.photoCount || 0;
    if (options.page !== null && options.page !== undefined) {
      const limit = Math.max(12, Math.min(120, Math.floor(options.limit || 48)));
      const totalPages = Math.max(1, Math.ceil(totalPhotos / limit));
      const page = Math.max(1, Math.min(totalPages, Math.floor(options.page)));
      const offset = (page - 1) * limit;

      const pageSnap = await photosCol
        .orderBy('uploadedAt', 'asc')
        .offset(offset)
        .limit(limit)
        .get();

      const photos = pageSnap.docs.map((d) =>
        mapFirestorePhotoDocToPublic(eventId, d.data() as FirestorePhotoDoc)
      );

      return {
        event: summary,
        photos,
        pagination: {
          page,
          limit,
          totalPhotos,
          totalPages,
        },
      };
    }

    // Mode 3: Full list (Admin photo manager)
    const allSnap = await photosCol.orderBy('uploadedAt', 'asc').get();
    const photos = allSnap.docs.map((d) =>
      mapFirestorePhotoDocToPublic(eventId, d.data() as FirestorePhotoDoc)
    );
    return {
      event: { ...summary, photoCount: photos.length },
      photos,
      pagination: {
        page: 1,
        limit: photos.length || 48,
        totalPhotos: photos.length,
        totalPages: 1,
      },
    };
  }

  // Local fallback
  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;

  const paidOrders = includeAdminMetrics
    ? db.orders.filter((o) => o.eventId === event.id && o.status === 'paid')
    : undefined;
  const summary = buildEventSummary(
    {
      id: event.id,
      name: event.name,
      date: event.date,
      category: event.category,
      coverFile: event.coverFile,
      packFrame: event.packFrame,
      accessCode: event.accessCode,
      pricePerPhoto: event.pricePerPhoto,
      discountTiers: event.discountTiers,
      photoCount: event.photos.length,
      firstPhotoId: event.photos[0]?.id || null,
      totalStorageBytes: includeAdminMetrics
        ? computeLocalDirectorySizeBytes(getLocalEventDir(event.id))
        : 0,
      createdAt: event.createdAt,
      updatedAt: event.updatedAt,
    },
    paidOrders,
    includeAdminMetrics
  );

  if (options.metadataOnly) {
    return {
      event: summary,
      photos: [],
      pagination: {
        page: 1,
        limit: 48,
        totalPhotos: summary.photoCount,
        totalPages: 1,
      },
    };
  }

  if (options.ids !== null && options.ids !== undefined) {
    const photoMap = new Map(event.photos.map((p) => [p.id, p]));
    const matched: PublicPhotoItem[] = [];
    for (const id of options.ids) {
      const found = photoMap.get(id);
      if (found) matched.push(mapPublicPhoto(event.id, found));
    }
    return { event: summary, photos: matched };
  }

  const totalPhotos = event.photos.length;
  if (options.page !== null && options.page !== undefined) {
    const limit = Math.max(12, Math.min(120, Math.floor(options.limit || 48)));
    const totalPages = Math.max(1, Math.ceil(totalPhotos / limit));
    const page = Math.max(1, Math.min(totalPages, Math.floor(options.page)));
    const start = (page - 1) * limit;
    const photos = event.photos.slice(start, start + limit).map((p) => mapPublicPhoto(event.id, p));
    return {
      event: summary,
      photos,
      pagination: { page, limit, totalPhotos, totalPages },
    };
  }

  const photos = event.photos.map((p) => mapPublicPhoto(event.id, p));
  return {
    event: summary,
    photos,
    pagination: { page: 1, limit: totalPhotos || 48, totalPhotos, totalPages: 1 },
  };
}

export async function getEventFaceIndex(eventId: string): Promise<{
  descriptorsByPhotoId: Record<string, number[][]>;
  unindexedPhotoIds: string[];
  totalPhotos: number;
} | null> {
  if (!isSafeId(eventId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const photosSnap = await eventRef
      .collection('photos')
      .select('id', 'faceDescriptorsJson')
      .get();

    const descriptorsByPhotoId: Record<string, number[][]> = {};
    const unindexedPhotoIds: string[] = [];

    for (const doc of photosSnap.docs) {
      const data = doc.data() as { id?: string; faceDescriptorsJson?: string | null };
      const photoId = data.id || doc.id;
      if (typeof data.faceDescriptorsJson === 'string') {
        try {
          const parsed = JSON.parse(data.faceDescriptorsJson);
          if (Array.isArray(parsed)) {
            descriptorsByPhotoId[photoId] = parsed;
            continue;
          }
        } catch {
          // treat as unindexed
        }
      }
      unindexedPhotoIds.push(photoId);
    }

    return {
      descriptorsByPhotoId,
      unindexedPhotoIds,
      totalPhotos: photosSnap.size,
    };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;

  const descriptorsByPhotoId: Record<string, number[][]> = {};
  const unindexedPhotoIds: string[] = [];
  for (const photo of event.photos) {
    if (Array.isArray(photo.faceDescriptors)) {
      descriptorsByPhotoId[photo.id] = photo.faceDescriptors;
    } else {
      unindexedPhotoIds.push(photo.id);
    }
  }
  return {
    descriptorsByPhotoId,
    unindexedPhotoIds,
    totalPhotos: event.photos.length,
  };
}

export async function createEvent(input: {
  name: string;
  date: string;
  category: string;
  packFrame?: PackFrameId;
  accessCode?: string | null;
  isFullyFree?: boolean;
  freePhotosAvailable?: number;
  pricePerPhoto: number;
  discountTiers: DiscountTier[];
  coverBuffer?: Buffer | null;
  coverExt?: string;
  coverContentType?: string;
}): Promise<PublicEventSummary> {
  const eventId = generateId('evt');
  const now = new Date().toISOString();
  const optimizedCover = input.coverBuffer
    ? await optimizeCoverBufferOnServer(
        input.coverBuffer,
        input.coverExt || '.jpg',
        input.coverContentType || 'image/jpeg'
      )
    : null;
  const coverFile = optimizedCover ? `cover${optimizedCover.ext}` : null;
  const coverSize = optimizedCover ? optimizedCover.buffer.length : 0;
  const packFrame = normalizePackFrame(input.packFrame);
  const accessCode = sanitizeAccessCode(input.accessCode);

  if (isFirebaseConfigured()) {
    if (optimizedCover && coverFile) {
      const bucket = getStorageBucket();
      await bucket.file(storageCoverPath(eventId, coverFile)).save(optimizedCover.buffer, {
        contentType: optimizedCover.contentType,
        resumable: false,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
        },
      });
    }

    const doc: FirestoreEventDoc = {
      id: eventId,
      name: input.name,
      date: input.date,
      category: input.category,
      coverFile,
      coverSizeBytes: coverSize,
      packFrame,
      accessCode,
      isFullyFree: input.isFullyFree || false,
      freePhotosAvailable: input.freePhotosAvailable || 0,
      pricePerPhoto: input.pricePerPhoto,
      discountTiers: input.discountTiers,
      photoCount: 0,
      firstPhotoId: null,
      totalStorageBytes: coverSize,
      createdAt: now,
      updatedAt: now,
    };

    const db = getFirestoreDb();
    await db.collection(COL_EVENTS).doc(eventId).set(doc);
    return buildEventSummary(doc, [], true);
  }

  // Local fallback
  ensureLocalEventDirs(eventId);
  if (optimizedCover && coverFile) {
    fs.writeFileSync(getLocalCoverFilePath(eventId, coverFile), optimizedCover.buffer);
  }

  const newEvent: FotoLinkEvent = {
    id: eventId,
    name: input.name,
    date: input.date,
    category: input.category,
    coverFile,
    packFrame,
    accessCode,
    isFullyFree: input.isFullyFree || false,
    freePhotosAvailable: input.freePhotosAvailable || 0,
    pricePerPhoto: input.pricePerPhoto,
    discountTiers: input.discountTiers,
    photos: [],
    createdAt: now,
    updatedAt: now,
  };

  const db = readLocalDatabase();
  db.events.unshift(newEvent);
  writeLocalDatabase(db);

  return buildEventSummary(
    {
      ...newEvent,
      photoCount: 0,
      firstPhotoId: null,
      totalStorageBytes: coverSize,
    },
    [],
    true
  );
}

export async function updateEvent(
  eventId: string,
  input: {
    name?: string;
    date?: string;
    category?: string;
    packFrame?: PackFrameId;
    accessCode?: string | null;
    isFullyFree?: boolean;
    freePhotosAvailable?: number;
    pricePerPhoto?: number;
    discountTiers?: DiscountTier[];
    coverBuffer?: Buffer | null;
    coverExt?: string;
    coverContentType?: string;
  }
): Promise<PublicEventSummary | null> {
  if (!isSafeId(eventId)) return null;
  const now = new Date().toISOString();

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const ref = db.collection(COL_EVENTS).doc(eventId);
    const snap = await ref.get();
    if (!snap.exists) return null;

    const current = snap.data() as FirestoreEventDoc;
    const updates: Partial<FirestoreEventDoc> = {
      updatedAt: now,
    };

    if (input.name) updates.name = input.name;
    if (input.date) updates.date = input.date;
    if (input.category) updates.category = input.category;
    if (input.packFrame) updates.packFrame = normalizePackFrame(input.packFrame);
    if (input.accessCode !== undefined) {
      updates.accessCode = sanitizeAccessCode(input.accessCode);
    }
    if (typeof input.pricePerPhoto === 'number') updates.pricePerPhoto = input.pricePerPhoto;
    if (input.discountTiers) updates.discountTiers = input.discountTiers;
    if (input.isFullyFree !== undefined) updates.isFullyFree = input.isFullyFree;
    if (input.freePhotosAvailable !== undefined) updates.freePhotosAvailable = input.freePhotosAvailable;

    if (input.coverBuffer) {
      const optimizedCover = await optimizeCoverBufferOnServer(
        input.coverBuffer,
        input.coverExt || '.jpg',
        input.coverContentType || 'image/jpeg'
      );
      const bucket = getStorageBucket();
      if (current.coverFile) {
        await bucket
          .file(storageCoverPath(eventId, current.coverFile))
          .delete({ ignoreNotFound: true })
          .catch(() => {});
      }
      const nextCover = `cover${optimizedCover.ext}`;
      await bucket.file(storageCoverPath(eventId, nextCover)).save(optimizedCover.buffer, {
        contentType: optimizedCover.contentType,
        resumable: false,
        metadata: {
          cacheControl: 'public, max-age=31536000, immutable',
        },
      });
      coverSignedUrlCache.delete(eventId);
      const prevCoverSize = current.coverSizeBytes || 0;
      const nextTotalBytes = Math.max(
        0,
        (current.totalStorageBytes || 0) - prevCoverSize + optimizedCover.buffer.length
      );
      updates.coverFile = nextCover;
      updates.coverSizeBytes = optimizedCover.buffer.length;
      updates.totalStorageBytes = nextTotalBytes;
    }

    await ref.update(stripUndefined(updates));
    const merged: FirestoreEventDoc = { ...current, ...updates };

    const ordersSnap = await db.collection(COL_ORDERS).where('eventId', '==', eventId).get();
    const paidOrders = ordersSnap.docs
      .map((d) => d.data() as FotoLinkOrder)
      .filter((o) => o.status === 'paid');

    return buildEventSummary(merged, paidOrders, true);
  }

  // Local fallback
  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;

  if (input.name) event.name = input.name;
  if (input.date) event.date = input.date;
  if (input.category) event.category = input.category;
  if (input.packFrame) event.packFrame = normalizePackFrame(input.packFrame);
  if (input.accessCode !== undefined) {
    event.accessCode = sanitizeAccessCode(input.accessCode);
  }
  if (typeof input.pricePerPhoto === 'number') event.pricePerPhoto = input.pricePerPhoto;
  if (input.discountTiers) event.discountTiers = input.discountTiers;
  if (input.isFullyFree !== undefined) event.isFullyFree = input.isFullyFree;
  if (input.freePhotosAvailable !== undefined) event.freePhotosAvailable = input.freePhotosAvailable;

  if (input.coverBuffer) {
    const optimizedCover = await optimizeCoverBufferOnServer(
      input.coverBuffer,
      input.coverExt || '.jpg',
      input.coverContentType || 'image/jpeg'
    );
    ensureLocalEventDirs(event.id);
    if (event.coverFile) {
      const oldPath = getLocalCoverFilePath(event.id, event.coverFile);
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    }
    const nextCover = `cover${optimizedCover.ext}`;
    fs.writeFileSync(getLocalCoverFilePath(event.id, nextCover), optimizedCover.buffer);
    event.coverFile = nextCover;
  }

  event.updatedAt = now;
  writeLocalDatabase(db);

  const paidOrders = db.orders.filter((o) => o.eventId === event.id && o.status === 'paid');
  return buildEventSummary(
    {
      ...event,
      photoCount: event.photos.length,
      firstPhotoId: event.photos[0]?.id || null,
      totalStorageBytes: computeLocalDirectorySizeBytes(getLocalEventDir(event.id)),
    },
    paidOrders,
    true
  );
}

export async function deleteEvent(eventId: string): Promise<boolean> {
  if (!isSafeId(eventId)) return false;
  coverSignedUrlCache.delete(eventId);

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const snap = await eventRef.get();
    if (!snap.exists) return false;

    // Delete photos subcollection in batches of 400
    const photosCol = eventRef.collection('photos');
    while (true) {
      const batchSnap = await photosCol.limit(400).get();
      if (batchSnap.empty) break;
      const batch = db.batch();
      for (const d of batchSnap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }

    await eventRef.delete();

    // Permanently remove all cover, preview, and original files from Firebase Storage
    try {
      const bucket = getStorageBucket();
      await bucket.deleteFiles({ prefix: `fotolink/events/${eventId}/` });
    } catch (err) {
      console.warn('[fotolink-store] Failed to clean Storage files for deleted event:', err);
    }
    return true;
  }

  const db = readLocalDatabase();
  const idx = db.events.findIndex((e) => e.id === eventId);
  if (idx === -1) return false;

  db.events.splice(idx, 1);
  writeLocalDatabase(db);
  const dir = getLocalEventDir(eventId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return true;
}

/**
 * Generates direct V4 Signed PUT URLs for Firebase Storage so large original DSLR photos
 * upload straight from the admin browser to Google Cloud Storage (bypassing Vercel's 4.5 MB limit).
 */
export async function createDirectPhotoUploadUrls(
  eventId: string,
  input: { originalName: string; originalMimeType: string }
): Promise<
  | { mode: 'local' }
  | {
      mode: 'firebase';
      photoId: string;
      originalFileName: string;
      previewFileName: string;
      originalUploadUrl: string;
      previewUploadUrl: string;
      originalContentType: string;
      previewContentType: string;
    }
  | null
> {
  if (!isSafeId(eventId)) return null;

  if (!isFirebaseConfigured()) {
    const db = readLocalDatabase();
    if (!db.events.some((e) => e.id === eventId)) return null;
    return { mode: 'local' };
  }

  const db = getFirestoreDb();
  const eventSnap = await db.collection(COL_EVENTS).doc(eventId).get();
  if (!eventSnap.exists) return null;

  await ensureStorageBucketCors();

  const photoId = generateId('pho');
  const origExt = safeImageExt(input.originalName, input.originalMimeType, true);
  const originalFileName = `${photoId}${origExt}`;
  const previewFileName = `${photoId}.jpg`;
  const originalContentType =
    input.originalMimeType && input.originalMimeType.startsWith('image/')
      ? input.originalMimeType
      : getMimeTypeForFilename(originalFileName);
  const previewContentType = 'image/jpeg';

  const bucket = getStorageBucket();
  const expires = Date.now() + 15 * 60 * 1000;

  const [originalUploadUrl] = await bucket
    .file(storageOriginalPath(eventId, originalFileName))
    .getSignedUrl({
      version: 'v4',
      action: 'write',
      expires,
      contentType: originalContentType,
    });

  const [previewUploadUrl] = await bucket
    .file(storagePreviewPath(eventId, previewFileName))
    .getSignedUrl({
      version: 'v4',
      action: 'write',
      expires,
      contentType: previewContentType,
    });

  return {
    mode: 'firebase',
    photoId,
    originalFileName,
    previewFileName,
    originalUploadUrl,
    previewUploadUrl,
    originalContentType,
    previewContentType,
  };
}

export async function registerDirectUploadedPhoto(
  eventId: string,
  input: {
    photoId: string;
    originalName: string;
    originalFileName: string;
    previewFileName: string;
    width: number;
    height: number;
    originalSizeBytes: number;
    previewSizeBytes: number;
    faceDescriptors?: number[][];
  }
): Promise<PublicPhotoItem | null> {
  if (!isSafeId(eventId) || !isSafeId(input.photoId)) return null;
  if (!isFirebaseConfigured()) return null;

  const db = getFirestoreDb();
  const eventRef = db.collection(COL_EVENTS).doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) return null;

  const evDoc = eventSnap.data() as FirestoreEventDoc;
  const now = new Date().toISOString();

  const photoDoc: FirestorePhotoDoc = {
    id: input.photoId,
    originalName: input.originalName,
    previewFile: path.basename(input.previewFileName),
    originalFile: path.basename(input.originalFileName),
    width: input.width,
    height: input.height,
    aspectRatio: Number((input.width / input.height).toFixed(4)),
    previewSizeBytes: Math.max(0, input.previewSizeBytes),
    originalSizeBytes: Math.max(0, input.originalSizeBytes),
    uploadedAt: now,
    faceDescriptorsJson:
      input.faceDescriptors !== undefined ? JSON.stringify(input.faceDescriptors) : null,
  };

  await eventRef.collection('photos').doc(photoDoc.id).set(photoDoc);

  const addedBytes = photoDoc.previewSizeBytes + photoDoc.originalSizeBytes;
  await eventRef.update({
    photoCount: FieldValue.increment(1),
    totalStorageBytes: FieldValue.increment(addedBytes),
    updatedAt: now,
    ...(!evDoc.firstPhotoId ? { firstPhotoId: photoDoc.id } : {}),
  });

  return mapFirestorePhotoDocToPublic(eventId, photoDoc);
}

export async function saveUploadedPhotoFromBuffers(
  eventId: string,
  input: {
    originalName: string;
    originalBuffer: Buffer;
    originalExt: string;
    originalContentType: string;
    previewBuffer: Buffer;
    width: number;
    height: number;
    faceDescriptors?: number[][];
  }
): Promise<PublicPhotoItem | null> {
  if (!isSafeId(eventId)) return null;

  const photoId = generateId('pho');
  const originalFileName = `${photoId}${input.originalExt}`;
  const previewFileName = `${photoId}.jpg`;
  const now = new Date().toISOString();

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const evDoc = eventSnap.data() as FirestoreEventDoc;
    const bucket = getStorageBucket();

    await Promise.all([
      bucket.file(storageOriginalPath(eventId, originalFileName)).save(input.originalBuffer, {
        contentType: input.originalContentType || getMimeTypeForFilename(originalFileName),
        resumable: false,
      }),
      bucket.file(storagePreviewPath(eventId, previewFileName)).save(input.previewBuffer, {
        contentType: 'image/jpeg',
        resumable: false,
      }),
    ]);

    const photoDoc: FirestorePhotoDoc = {
      id: photoId,
      originalName: input.originalName,
      previewFile: previewFileName,
      originalFile: originalFileName,
      width: input.width,
      height: input.height,
      aspectRatio: Number((input.width / input.height).toFixed(4)),
      previewSizeBytes: input.previewBuffer.length,
      originalSizeBytes: input.originalBuffer.length,
      uploadedAt: now,
      faceDescriptorsJson:
        input.faceDescriptors !== undefined ? JSON.stringify(input.faceDescriptors) : null,
    };

    await eventRef.collection('photos').doc(photoId).set(photoDoc);
    await eventRef.update({
      photoCount: FieldValue.increment(1),
      totalStorageBytes: FieldValue.increment(
        input.previewBuffer.length + input.originalBuffer.length
      ),
      updatedAt: now,
      ...(!evDoc.firstPhotoId ? { firstPhotoId: photoId } : {}),
    });

    return mapFirestorePhotoDocToPublic(eventId, photoDoc);
  }

  // Local fallback
  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;

  ensureLocalEventDirs(event.id);
  fs.writeFileSync(getLocalOriginalFilePath(event.id, originalFileName), input.originalBuffer);
  fs.writeFileSync(getLocalPreviewFilePath(event.id, previewFileName), input.previewBuffer);

  const photoRecord: FotoLinkPhoto = {
    id: photoId,
    originalName: input.originalName,
    previewFile: previewFileName,
    originalFile: originalFileName,
    width: input.width,
    height: input.height,
    aspectRatio: Number((input.width / input.height).toFixed(4)),
    previewSizeBytes: input.previewBuffer.length,
    originalSizeBytes: input.originalBuffer.length,
    uploadedAt: now,
    ...(input.faceDescriptors !== undefined ? { faceDescriptors: input.faceDescriptors } : {}),
  };

  event.photos.push(photoRecord);
  event.updatedAt = now;
  writeLocalDatabase(db);

  return mapPublicPhoto(event.id, photoRecord);
}

export async function updatePhotoFaceDescriptors(
  eventId: string,
  photoId: string,
  descriptors: number[][]
): Promise<boolean> {
  if (!isSafeId(eventId) || !isSafeId(photoId)) return false;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const photoRef = db.collection(COL_EVENTS).doc(eventId).collection('photos').doc(photoId);
    const snap = await photoRef.get();
    if (!snap.exists) return false;
    await photoRef.update({ faceDescriptorsJson: JSON.stringify(descriptors) });
    return true;
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return false;
  const photo = event.photos.find((p) => p.id === photoId);
  if (!photo) return false;
  photo.faceDescriptors = descriptors;
  writeLocalDatabase(db);
  return true;
}

export async function deletePhoto(eventId: string, photoId: string): Promise<boolean> {
  if (!isSafeId(eventId) || !isSafeId(photoId)) return false;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const photoRef = eventRef.collection('photos').doc(photoId);
    const [eventSnap, photoSnap] = await Promise.all([eventRef.get(), photoRef.get()]);
    if (!eventSnap.exists || !photoSnap.exists) return false;

    const evDoc = eventSnap.data() as FirestoreEventDoc;
    const photoDoc = photoSnap.data() as FirestorePhotoDoc;
    await photoRef.delete();

    const bucket = getStorageBucket();
    await Promise.all([
      bucket
        .file(storagePreviewPath(eventId, photoDoc.previewFile))
        .delete({ ignoreNotFound: true })
        .catch(() => {}),
      bucket
        .file(storageOriginalPath(eventId, photoDoc.originalFile))
        .delete({ ignoreNotFound: true })
        .catch(() => {}),
    ]);

    const nextCount = Math.max(0, (evDoc.photoCount || 1) - 1);
    const removedBytes = (photoDoc.previewSizeBytes || 0) + (photoDoc.originalSizeBytes || 0);
    const nextBytes = Math.max(0, (evDoc.totalStorageBytes || 0) - removedBytes);
    let nextFirstPhotoId = evDoc.firstPhotoId;

    if (evDoc.firstPhotoId === photoId) {
      const firstSnap = await eventRef
        .collection('photos')
        .orderBy('uploadedAt', 'asc')
        .limit(1)
        .get();
      nextFirstPhotoId = firstSnap.empty ? null : firstSnap.docs[0].id;
    }

    await eventRef.update({
      photoCount: nextCount,
      totalStorageBytes: nextBytes,
      firstPhotoId: nextFirstPhotoId,
      updatedAt: new Date().toISOString(),
    });

    return true;
  }

  // Local fallback
  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return false;

  const idx = event.photos.findIndex((p) => p.id === photoId);
  if (idx === -1) return false;

  const [removed] = event.photos.splice(idx, 1);
  event.updatedAt = new Date().toISOString();
  writeLocalDatabase(db);

  try {
    const previewPath = getLocalPreviewFilePath(event.id, removed.previewFile);
    if (fs.existsSync(previewPath)) fs.unlinkSync(previewPath);
  } catch {
    // ignore
  }
  try {
    const origPath = getLocalOriginalFilePath(event.id, removed.originalFile);
    if (fs.existsSync(origPath)) fs.unlinkSync(origPath);
  } catch {
    // ignore
  }
  return true;
}

// ============================================================================
// ORDERS
// ============================================================================

export async function listAllOrders(): Promise<FotoLinkOrder[]> {
  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_ORDERS).get();
    return snap.docs
      .map((d) => d.data() as FotoLinkOrder)
      .sort((a, b) => (b.paidAt || b.createdAt).localeCompare(a.paidAt || a.createdAt));
  }
  const db = readLocalDatabase();
  return [...db.orders].sort((a, b) => (b.paidAt || b.createdAt).localeCompare(a.paidAt || a.createdAt));
}

export async function listOrdersByUser(
  userId: string,
  onlyPaid = false
): Promise<FotoLinkOrder[]> {
  if (!userId) return [];

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_ORDERS).where('userId', '==', userId).get();
    let orders = snap.docs.map((d) => d.data() as FotoLinkOrder);
    if (onlyPaid) {
      orders = orders.filter((o) => o.status === 'paid');
    }
    return orders.sort((a, b) => (b.paidAt || b.createdAt).localeCompare(a.paidAt || a.createdAt));
  }

  const db = readLocalDatabase();
  return db.orders
    .filter((o) => o.userId === userId && (!onlyPaid || o.status === 'paid'))
    .sort((a, b) => (b.paidAt || b.createdAt).localeCompare(a.paidAt || a.createdAt));
}

export async function getOrderById(orderId: string): Promise<FotoLinkOrder | null> {
  if (!isSafeId(orderId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_ORDERS).doc(orderId).get();
    return snap.exists ? (snap.data() as FotoLinkOrder) : null;
  }

  const db = readLocalDatabase();
  return db.orders.find((o) => o.id === orderId) || null;
}

export async function validateEventAndPhotoIdsForOrder(
  eventId: string,
  requestedIds: string[]
): Promise<{
  event: {
    id: string;
    name: string;
    isFullyFree?: boolean;
    freePhotosAvailable?: number;
    pricePerPhoto: number;
    discountTiers: DiscountTier[];
  };
  validPhotoIds: string[];
  validPhotoNames: string[];
} | null> {
  if (!isSafeId(eventId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const evDoc = eventSnap.data() as FirestoreEventDoc;
    const safeReq = Array.from(new Set(requestedIds.filter((id) => isSafeId(id))));
    if (safeReq.length === 0) {
      return {
        event: {
          id: evDoc.id,
          name: evDoc.name,
          isFullyFree: evDoc.isFullyFree,
          freePhotosAvailable: evDoc.freePhotosAvailable,
          pricePerPhoto: evDoc.pricePerPhoto,
          discountTiers: evDoc.discountTiers,
        },
        validPhotoIds: [],
        validPhotoNames: [],
      };
    }

    const refs = safeReq.map((id) => eventRef.collection('photos').doc(id));
    const snaps = await db.getAll(...refs);

    const validPhotos = snaps.filter((s) => s.exists).map(s => ({
      id: s.id,
      originalName: s.data()?.originalName as string || 'foto.jpg'
    }));

    const existingSet = new Set(validPhotos.map(p => p.id));
    const finalReq = safeReq.filter((id) => existingSet.has(id));
    const validNames = finalReq.map(id => validPhotos.find(p => p.id === id)!.originalName);

    return {
      event: {
        id: evDoc.id,
        name: evDoc.name,
        isFullyFree: evDoc.isFullyFree,
        freePhotosAvailable: evDoc.freePhotosAvailable,
        pricePerPhoto: evDoc.pricePerPhoto,
        discountTiers: evDoc.discountTiers,
      },
      validPhotoIds: finalReq,
      validPhotoNames: validNames,
    };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;

  const validSet = new Set(event.photos.map((p) => p.id));
  const finalReq = requestedIds.filter((id) => validSet.has(id));
  const validNames = finalReq.map((id) => event.photos.find((p) => p.id === id)!.originalName);

  return {
    event: {
      id: event.id,
      name: event.name,
      isFullyFree: event.isFullyFree,
      freePhotosAvailable: event.freePhotosAvailable,
      pricePerPhoto: event.pricePerPhoto,
      discountTiers: event.discountTiers,
    },
    validPhotoIds: finalReq,
    validPhotoNames: validNames,
  };
}

export async function saveNewOrder(order: FotoLinkOrder): Promise<void> {
  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    if (order.freePhotosApplied && order.freePhotosApplied > 0) {
      await db.runTransaction(async (t) => {
        const evRef = db.collection(COL_EVENTS).doc(order.eventId);
        const evSnap = await t.get(evRef);
        if (evSnap.exists) {
          const avail = evSnap.data()?.freePhotosAvailable || 0;
          t.update(evRef, { freePhotosAvailable: Math.max(0, avail - order.freePhotosApplied!) });
        }
        t.set(db.collection(COL_ORDERS).doc(order.id), stripUndefined(order as unknown as Record<string, unknown>));
      });
    } else {
      await db.collection(COL_ORDERS).doc(order.id).set(stripUndefined(order as unknown as Record<string, unknown>));
    }
    return;
  }
  const db = readLocalDatabase();
  if (order.freePhotosApplied && order.freePhotosApplied > 0) {
    const event = db.events.find((e) => e.id === order.eventId);
    if (event) {
      event.freePhotosAvailable = Math.max(0, (event.freePhotosAvailable || 0) - order.freePhotosApplied);
    }
  }
  db.orders.unshift(order);
  writeLocalDatabase(db);
}

export async function updateOrder(
  orderId: string,
  patch: Partial<FotoLinkOrder>
): Promise<FotoLinkOrder | null> {
  if (!isSafeId(orderId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const ref = db.collection(COL_ORDERS).doc(orderId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    await ref.update(stripUndefined(patch as Record<string, unknown>));
    return { ...(snap.data() as FotoLinkOrder), ...patch };
  }

  const db = readLocalDatabase();
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) return null;
  Object.assign(order, patch);
  writeLocalDatabase(db);
  return order;
}

export async function userHasPaidPhotoAccess(
  userId: string,
  eventId: string,
  photoId: string,
  requestedOrderId?: string | null
): Promise<boolean> {
  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_ORDERS).where('userId', '==', userId).get();
    return snap.docs.some((d) => {
      const o = d.data() as FotoLinkOrder;
      return (
        o.status === 'paid' &&
        o.eventId === eventId &&
        o.photoIds.includes(photoId) &&
        (!requestedOrderId || o.id === requestedOrderId)
      );
    });
  }

  const db = readLocalDatabase();
  return db.orders.some(
    (o) =>
      o.userId === userId &&
      o.status === 'paid' &&
      o.eventId === eventId &&
      o.photoIds.includes(photoId) &&
      (!requestedOrderId || o.id === requestedOrderId)
  );
}

export async function getOrderDetailsWithPhotos(order: FotoLinkOrder): Promise<{
  eventDate: string | null;
  eventCategory: string | null;
  eventDeleted: boolean;
  photos: Array<{
    id: string;
    originalName: string;
    width: number;
    height: number;
    aspectRatio: number;
    originalSizeBytes: number;
    previewUrl: string;
    originalUrl: string | null;
    downloadUrl: string | null;
  }>;
}> {
  const isPaid = order.status === 'paid';

  const formatPhoto = (p: {
    id: string;
    originalName: string;
    width: number;
    height: number;
    aspectRatio: number;
    originalSizeBytes: number;
  }) => ({
    id: p.id,
    originalName: p.originalName,
    width: p.width,
    height: p.height,
    aspectRatio: p.aspectRatio,
    originalSizeBytes: p.originalSizeBytes,
    previewUrl: `/api/fotolink/media/preview/${encodeURIComponent(
      order.eventId
    )}/${encodeURIComponent(p.id)}`,
    originalUrl: isPaid
      ? `/api/fotolink/media/original/${encodeURIComponent(order.eventId)}/${encodeURIComponent(
          p.id
        )}?orderId=${encodeURIComponent(order.id)}`
      : null,
    downloadUrl: isPaid
      ? `/api/fotolink/media/original/${encodeURIComponent(order.eventId)}/${encodeURIComponent(
          p.id
        )}?orderId=${encodeURIComponent(order.id)}&download=1`
      : null,
  });

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const eventRef = db.collection(COL_EVENTS).doc(order.eventId);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) {
      return { eventDate: null, eventCategory: null, eventDeleted: true, photos: [] };
    }
    const evDoc = eventSnap.data() as FirestoreEventDoc;
    const validIds = order.photoIds.filter((id) => isSafeId(id));
    if (validIds.length === 0) {
      return {
        eventDate: evDoc.date,
        eventCategory: evDoc.category,
        eventDeleted: false,
        photos: [],
      };
    }

    const refs = validIds.map((id) => eventRef.collection('photos').doc(id));
    const snaps = await db.getAll(...refs);
    const map = new Map<string, FirestorePhotoDoc>();
    for (const s of snaps) {
      if (s.exists) map.set(s.id, s.data() as FirestorePhotoDoc);
    }

    const photos = validIds
      .map((id) => map.get(id))
      .filter((p): p is FirestorePhotoDoc => Boolean(p))
      .map(formatPhoto);

    return {
      eventDate: evDoc.date,
      eventCategory: evDoc.category,
      eventDeleted: false,
      photos,
    };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === order.eventId);
  if (!event) {
    return { eventDate: null, eventCategory: null, eventDeleted: true, photos: [] };
  }
  const photoMap = new Map(event.photos.map((p) => [p.id, p]));
  const photos = order.photoIds
    .map((id) => photoMap.get(id))
    .filter((p): p is FotoLinkPhoto => Boolean(p))
    .map(formatPhoto);

  return {
    eventDate: event.date,
    eventCategory: event.category,
    eventDeleted: false,
    photos,
  };
}

// ============================================================================
// MEDIA DELIVERY (Signed URLs in Firebase Cloud Storage | Buffers locally)
// ============================================================================

export type MediaDeliveryResult =
  | { type: 'redirect'; url: string; cacheControl: string }
  | { type: 'buffer'; buffer: Buffer; contentType: string; cacheControl: string; contentDisposition?: string }
  | null;

export async function getCoverMedia(eventId: string): Promise<MediaDeliveryResult> {
  if (!isSafeId(eventId)) return null;

  if (isFirebaseConfigured()) {
    const now = Date.now();
    const cached = coverSignedUrlCache.get(eventId);
    if (cached && cached.expiresAt > now) {
      return {
        type: 'redirect',
        url: cached.url,
        cacheControl: 'public, max-age=1800, s-maxage=1800, stale-while-revalidate=3600',
      };
    }

    const db = getFirestoreDb();
    const snap = await db.collection(COL_EVENTS).doc(eventId).get();
    if (!snap.exists) return null;
    const ev = snap.data() as FirestoreEventDoc;
    if (!ev.coverFile) return null;

    const bucket = getStorageBucket();
    const [url] = await bucket.file(storageCoverPath(eventId, ev.coverFile)).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: now + 60 * 60 * 1000,
    });
    coverSignedUrlCache.set(eventId, { url, expiresAt: now + 35 * 60 * 1000 });
    return {
      type: 'redirect',
      url,
      cacheControl: 'public, max-age=1800, s-maxage=1800, stale-while-revalidate=3600',
    };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event || !event.coverFile) return null;

  const filePath = getLocalCoverFilePath(event.id, event.coverFile);
  if (!fs.existsSync(filePath)) return null;

  return {
    type: 'buffer',
    buffer: fs.readFileSync(filePath),
    contentType: getMimeTypeForFilename(filePath),
    cacheControl: 'public, max-age=3600',
  };
}

export async function getPreviewMedia(
  eventId: string,
  photoId: string
): Promise<MediaDeliveryResult> {
  if (!isSafeId(eventId) || !isSafeId(photoId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_EVENTS).doc(eventId).collection('photos').doc(photoId).get();
    if (!snap.exists) return null;
    const photo = snap.data() as FirestorePhotoDoc;

    const bucket = getStorageBucket();
    const [url] = await bucket.file(storagePreviewPath(eventId, photo.previewFile)).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 60 * 60 * 1000,
    });
    return {
      type: 'redirect',
      url,
      cacheControl: 'public, max-age=1800, s-maxage=1800, stale-while-revalidate=3600',
    };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;
  const photo = event.photos.find((p) => p.id === photoId);
  if (!photo) return null;

  const filePath = getLocalPreviewFilePath(event.id, photo.previewFile);
  if (!fs.existsSync(filePath)) return null;

  return {
    type: 'buffer',
    buffer: fs.readFileSync(filePath),
    contentType: 'image/jpeg',
    cacheControl: 'public, max-age=86400',
  };
}

export async function getOriginalMedia(
  eventId: string,
  photoId: string,
  download: boolean
): Promise<MediaDeliveryResult> {
  if (!isSafeId(eventId) || !isSafeId(photoId)) return null;

  if (isFirebaseConfigured()) {
    const db = getFirestoreDb();
    const snap = await db.collection(COL_EVENTS).doc(eventId).collection('photos').doc(photoId).get();
    if (!snap.exists) return null;
    const photo = snap.data() as FirestorePhotoDoc;
    const safeName = sanitizeDownloadFilename(photo.originalName, photo.originalFile);

    const bucket = getStorageBucket();
    const [url] = await bucket.file(storageOriginalPath(eventId, photo.originalFile)).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 10 * 60 * 1000,
      ...(download
        ? {
            responseDisposition: `attachment; filename="${safeName.replace(
              /[^\x20-\x7E]/g,
              '_'
            )}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
          }
        : {}),
    });
    return { type: 'redirect', url, cacheControl: 'private, no-store' };
  }

  const db = readLocalDatabase();
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return null;
  const photo = event.photos.find((p) => p.id === photoId);
  if (!photo) return null;

  const filePath = getLocalOriginalFilePath(event.id, photo.originalFile);
  if (!fs.existsSync(filePath)) return null;

  const safeName = sanitizeDownloadFilename(photo.originalName, photo.originalFile);
  return {
    type: 'buffer',
    buffer: fs.readFileSync(filePath),
    contentType: getMimeTypeForFilename(photo.originalName || photo.originalFile),
    cacheControl: 'private, no-store',
    ...(download
      ? {
          contentDisposition: `attachment; filename="${safeName.replace(
            /[^\x20-\x7E]/g,
            '_'
          )}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        }
      : {}),
  };
}
