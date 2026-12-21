export interface DiscountTier {
  id: string;
  minPhotos: number;
  discountPercent: number; // 1..95
}

export interface FotoLinkPhoto {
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
  /** Optional 128-dim face embeddings populated in Etapa 2 for facial recognition */
  faceDescriptors?: number[][];
}

export const FOTOLINK_PACK_FRAMES = [
  { id: 'pack1', label: 'Pack 1', src: '/fotolink/frames/pack1.webp', fallbackSrc: '/fotolink/frames/pack1.png' },
  { id: 'pack2', label: 'Pack 2', src: '/fotolink/frames/pack2.webp', fallbackSrc: '/fotolink/frames/pack2.png' },
  { id: 'pack3', label: 'Pack 3', src: '/fotolink/frames/pack3.webp', fallbackSrc: '/fotolink/frames/pack3.png' },
  { id: 'pack4', label: 'Pack 4', src: '/fotolink/frames/pack4.webp', fallbackSrc: '/fotolink/frames/pack4.png' },
  { id: 'pack5', label: 'Pack 5', src: '/fotolink/frames/pack5.webp', fallbackSrc: '/fotolink/frames/pack5.png' },
] as const;

export type PackFrameId = (typeof FOTOLINK_PACK_FRAMES)[number]['id'];

export function normalizePackFrame(raw?: string | null): PackFrameId {
  const cleaned = String(raw || '').trim().toLowerCase();
  const match = FOTOLINK_PACK_FRAMES.find((f) => f.id === cleaned);
  return match ? match.id : 'pack1';
}

export function sanitizeAccessCode(raw?: string | null): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length === 5 ? digits : null;
}

export interface FotoLinkEvent {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  category: string;
  coverFile: string | null;
  packFrame?: PackFrameId;
  accessCode?: string | null; // Optional 5-digit PIN for private shoots
  isFullyFree?: boolean; // If true, all photos are free
  freePhotosAvailable?: number; // Pool of free photos
  pricePerPhoto: number; // BRL
  discountTiers: DiscountTier[];
  photos: FotoLinkPhoto[];
  createdAt: string;
  updatedAt: string;
}

export interface FotoLinkUser {
  id: string;
  phone: string; // normalized 11 digits e.g. 31995977942
  name?: string;
  clicks?: number;
  passwordHash: string;
  passwordSalt: string;
  role: 'admin' | 'customer';
  createdAt: string;
}

export interface FotoLinkOrder {
  id: string;
  userId: string;
  userPhone: string;
  eventId: string;
  eventName: string;
  photoIds: string[];
  photoNames?: string[]; // Added to easily copy original names in admin
  unitPrice: number;
  freePhotosApplied?: number;
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  total: number;
  status: 'pending' | 'paid' | 'cancelled';
  paymentProvider: 'mercadopago';
  externalPaymentId?: string;
  createdAt: string;
  paidAt?: string;
}

export interface FotoLinkDatabase {
  users: FotoLinkUser[];
  events: FotoLinkEvent[];
  orders: FotoLinkOrder[];
}

export interface PublicEventSummary {
  id: string;
  name: string;
  date: string;
  category: string;
  coverUrl: string | null;
  packFrame: PackFrameId;
  isPrivate: boolean;
  isFullyFree?: boolean;
  freePhotosAvailable?: number;
  pricePerPhoto: number;
  discountTiers: DiscountTier[];
  photoCount: number;
  createdAt: string;
  updatedAt: string;
  // Admin-only optional metrics & private PIN
  accessCode?: string | null;
  soldPhotosCount?: number;
  revenueBrl?: number;
  storageBytes?: number;
}

export interface PublicPhotoItem {
  id: string;
  originalName: string;
  previewUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
  uploadedAt: string;
  hasFaceData: boolean;
}

export interface SessionUser {
  id: string;
  phone: string;
  name: string;
  clicks: number;
  role: 'admin' | 'customer';
}

export interface PricingBreakdown {
  photoCount: number;
  freePhotosApplied: number;
  unitPrice: number;
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  total: number;
  appliedTier: DiscountTier | null;
  nextTier: DiscountTier | null;
}

export const FOTOLINK_CATEGORIES = [
  'Casamento',
  '15 Anos',
  'Ensaio',
  'Esportes',
  'Formatura',
  'Aniversário',
  'Família',
  'Corporativo',
  'Show / Festa',
  'Outros',
] as const;

/**
 * Normalizes a Brazilian phone string to 10 or 11 raw digits (stripping country code 55 if provided).
 */
export function normalizeBrazilPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) {
    return digits.slice(2, 13);
  }
  return digits.slice(0, 11);
}

/**
 * Formats 11-digit phone into "( 31 ) 9 9597-7942" style matching Galantis UI.
 */
export function formatFotoLinkPhone(raw: string): string {
  const d = normalizeBrazilPhone(raw);
  if (d.length === 0) return '';
  if (d.length <= 2) return `( ${d}`;
  if (d.length === 3) return `( ${d.slice(0, 2)} ) ${d.slice(2)}`;
  if (d.length <= 7) return `( ${d.slice(0, 2)} ) ${d.slice(2, 3)} ${d.slice(3)}`;
  return `( ${d.slice(0, 2)} ) ${d.slice(2, 3)} ${d.slice(3, 7)}-${d.slice(7)}`;
}

export function formatCurrencyBRL(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatEventDateBR(isoDate: string): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const [, year, month, day] = match;
  const months = [
    'Jan',
    'Fev',
    'Mar',
    'Abr',
    'Mai',
    'Jun',
    'Jul',
    'Ago',
    'Set',
    'Out',
    'Nov',
    'Dez',
  ];
  const monthIdx = Math.max(0, Math.min(11, parseInt(month, 10) - 1));
  return `${day} ${months[monthIdx]} ${year}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Computes progressive photo cart pricing using the best matching discount tier.
 */
export function calculatePhotoPricing(
  photoCount: number,
  pricePerPhoto: number,
  discountTiers: DiscountTier[],
  isFullyFree: boolean = false,
  freePhotosAvailable: number = 0
): PricingBreakdown {
  const safeCount = Math.max(0, Math.floor(photoCount));
  const safeUnit = Math.max(0, Number.isFinite(pricePerPhoto) ? pricePerPhoto : 0);

  if (isFullyFree) {
    return {
      photoCount: safeCount,
      freePhotosApplied: safeCount,
      unitPrice: safeUnit,
      subtotal: 0,
      discountPercent: 0,
      discountAmount: 0,
      total: 0,
      appliedTier: null,
      nextTier: null,
    };
  }

  const freePhotosApplied = Math.min(safeCount, Math.max(0, Math.floor(freePhotosAvailable)));
  const paidCount = safeCount - freePhotosApplied;

  const sortedTiers = [...discountTiers]
    .filter((t) => t.minPhotos > 0 && t.discountPercent > 0 && t.discountPercent <= 95)
    .sort((a, b) => a.minPhotos - b.minPhotos);

  let appliedTier: DiscountTier | null = null;
  for (const tier of sortedTiers) {
    if (paidCount >= tier.minPhotos) {
      if (!appliedTier || tier.discountPercent >= appliedTier.discountPercent) {
        appliedTier = tier;
      }
    }
  }

  const nextTier = sortedTiers.find((t) => t.minPhotos > paidCount) || null;
  const subtotal = Number((paidCount * safeUnit).toFixed(2));
  const discountPercent = appliedTier ? appliedTier.discountPercent : 0;
  const discountAmount = Number(((subtotal * discountPercent) / 100).toFixed(2));
  const total = Number(Math.max(0, subtotal - discountAmount).toFixed(2));

  return {
    photoCount: safeCount,
    freePhotosApplied,
    unitPrice: safeUnit,
    subtotal,
    discountPercent,
    discountAmount,
    total,
    appliedTier,
    nextTier,
  };
}
