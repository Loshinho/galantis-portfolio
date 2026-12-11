import { App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;

interface ParsedFirebaseCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  storageBucket: string;
}

let cachedApp: App | null = null;
let corsConfigured = false;

function parseCredentialsFromEnv(): ParsedFirebaseCredentials | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      const projectId = (process.env.FIREBASE_PROJECT_ID || parsed.project_id || '').trim();
      const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || parsed.client_email || '').trim();
      const privateKey = (process.env.FIREBASE_PRIVATE_KEY || parsed.private_key || '')
        .replace(/\\n/g, '\n')
        .trim();
      const storageBucket = (
        process.env.FIREBASE_STORAGE_BUCKET ||
        (projectId ? `${projectId}.firebasestorage.app` : '')
      ).trim();

      if (projectId && clientEmail && privateKey && storageBucket) {
        return { projectId, clientEmail, privateKey, storageBucket };
      }
    } catch {
      // fall through to discrete env vars
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || '';
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '')
    .replace(/^["']|["']$/g, '')
    .replace(/\\n/g, '\n')
    .trim();
  const storageBucket = (
    process.env.FIREBASE_STORAGE_BUCKET ||
    (projectId ? `${projectId}.firebasestorage.app` : '')
  ).trim();

  if (projectId && clientEmail && privateKey && storageBucket) {
    return { projectId, clientEmail, privateKey, storageBucket };
  }

  return null;
}

export function isFirebaseConfigured(): boolean {
  return parseCredentialsFromEnv() !== null;
}

function getFirebaseAdminApp(): App {
  if (cachedApp) return cachedApp;

  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0];
    return cachedApp;
  }

  const creds = parseCredentialsFromEnv();
  if (!creds) {
    throw new Error(
      'Firebase Admin não configurado. Defina FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY e FIREBASE_STORAGE_BUCKET.'
    );
  }

  cachedApp = initializeApp({
    credential: cert({
      projectId: creds.projectId,
      clientEmail: creds.clientEmail,
      privateKey: creds.privateKey,
    }),
    storageBucket: creds.storageBucket,
  });

  return cachedApp;
}

export function getFirestoreDb(): Firestore {
  const app = getFirebaseAdminApp();
  const db = getFirestore(app);
  return db;
}

export function getStorageBucket(): Bucket {
  const app = getFirebaseAdminApp();
  const creds = parseCredentialsFromEnv();
  return getStorage(app).bucket(creds?.storageBucket);
}

/**
 * Ensures the Firebase Storage bucket allows direct browser PUT uploads (bypassing Vercel's 4.5 MB limit)
 * and cross-origin GET reads (for client-side facial recognition & original photo downloads).
 */
export async function ensureStorageBucketCors(): Promise<void> {
  if (corsConfigured || !isFirebaseConfigured()) return;
  try {
    const bucket = getStorageBucket();
    await bucket.setCorsConfiguration([
      {
        origin: ['*'],
        method: ['GET', 'HEAD', 'PUT', 'OPTIONS'],
        responseHeader: ['Content-Type', 'Content-Length', 'Content-Disposition', 'ETag'],
        maxAgeSeconds: 3600,
      },
    ]);
    corsConfigured = true;
  } catch (err) {
    // Non-fatal: bucket may not be enabled yet or CORS already set manually
    console.warn('[firebase-admin] Could not auto-configure bucket CORS:', err);
  }
}
