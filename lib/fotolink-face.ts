'use client';

type FaceApiModule = typeof import('@vladmandic/face-api');

let faceApiInstance: FaceApiModule | null = null;
let modelsLoadedPromise: Promise<FaceApiModule> | null = null;

const MODEL_BASE_URL = '/models/face-api';
const MAX_ANALYSIS_EDGE = 1024;

/**
 * Loads @vladmandic/face-api and its free local open-source weights from /models/face-api once.
 */
export async function ensureFaceModelsLoaded(): Promise<FaceApiModule> {
  if (faceApiInstance && modelsLoadedPromise) {
    return modelsLoadedPromise;
  }

  modelsLoadedPromise = (async () => {
    const faceapi = await import('@vladmandic/face-api');
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL),
    ]);
    faceApiInstance = faceapi;
    return faceapi;
  })().catch((err) => {
    modelsLoadedPromise = null;
    faceApiInstance = null;
    throw err;
  });

  return modelsLoadedPromise;
}

function loadImageElement(source: Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const isBlob = source instanceof Blob;
    const url = isBlob ? URL.createObjectURL(source) : source;

    img.onload = () => {
      if (isBlob) URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      if (isBlob) URL.revokeObjectURL(url);
      reject(new Error('Não foi possível carregar a imagem para reconhecimento facial.'));
    };
    img.src = url;
  });
}

function drawToBoundedCanvas(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
): HTMLCanvasElement {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
        ? source.naturalWidth
        : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
        ? source.naturalHeight
        : source.height;

  const safeW = Math.max(1, srcW || 640);
  const safeH = Math.max(1, srcH || 480);
  const scale = Math.min(1, MAX_ANALYSIS_EDGE / Math.max(safeW, safeH));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(safeW * scale));
  canvas.height = Math.max(1, Math.round(safeH * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

function compactDescriptor(raw: Float32Array | number[]): number[] {
  const out = new Array<number>(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = Math.round(raw[i] * 100000) / 100000;
  }
  return out;
}

/**
 * Extracts 128-dim face embeddings for EVERY face found in an event photo.
 */
export async function extractAllFaceDescriptors(
  source: Blob | string | HTMLImageElement | HTMLCanvasElement
): Promise<number[][]> {
  const faceapi = await ensureFaceModelsLoaded();
  const element =
    source instanceof Blob || typeof source === 'string'
      ? await loadImageElement(source)
      : source;

  const canvas = drawToBoundedCanvas(element);
  const detections = await faceapi
    .detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.42 }))
    .withFaceLandmarks(true)
    .withFaceDescriptors();

  return detections.map((det) => compactDescriptor(det.descriptor));
}

/**
 * Extracts the primary (largest) face 128-dim embedding from a user's selfie or webcam frame.
 */
export async function extractPrimaryFaceDescriptor(
  source: Blob | string | HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
): Promise<number[] | null> {
  const faceapi = await ensureFaceModelsLoaded();
  const element =
    source instanceof Blob || typeof source === 'string'
      ? await loadImageElement(source)
      : source;

  const canvas = drawToBoundedCanvas(element);
  const detections = await faceapi
    .detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.38 }))
    .withFaceLandmarks(true)
    .withFaceDescriptors();

  if (detections.length === 0) return null;

  // Pick the largest bounding box (foreground selfie face)
  let best = detections[0];
  let bestArea = best.detection.box.width * best.detection.box.height;
  for (let i = 1; i < detections.length; i++) {
    const area = detections[i].detection.box.width * detections[i].detection.box.height;
    if (area > bestArea) {
      best = detections[i];
      bestArea = area;
    }
  }

  return compactDescriptor(best.descriptor);
}

/**
 * Euclidean distance between two 128-dim face descriptors.
 * Lower values mean closer facial match (typically < 0.54 is the same person).
 */
export function euclideanFaceDistance(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 999;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export interface FaceMatchResult {
  photoId: string;
  distance: number;
  similarityPercent: number;
}

/**
 * Matches a selfie embedding against all photos' face descriptors and returns sorted matches.
 */
export function matchSelfieToPhotos(
  selfieDescriptor: number[],
  descriptorsByPhotoId: Record<string, number[][]>,
  threshold = 0.54
): FaceMatchResult[] {
  const matches: FaceMatchResult[] = [];

  for (const [photoId, descriptors] of Object.entries(descriptorsByPhotoId)) {
    if (!Array.isArray(descriptors) || descriptors.length === 0) continue;

    let minDist = Infinity;
    for (const desc of descriptors) {
      const dist = euclideanFaceDistance(selfieDescriptor, desc);
      if (dist < minDist) {
        minDist = dist;
      }
    }

    if (minDist <= threshold) {
      // Map distance [0.22 .. threshold] smoothly to [99% .. 62%]
      const normalized = Math.max(0, Math.min(1, (threshold - minDist) / Math.max(0.15, threshold - 0.22)));
      const similarityPercent = Math.round(62 + normalized * 37);
      matches.push({
        photoId,
        distance: minDist,
        similarityPercent,
      });
    }
  }

  matches.sort((a, b) => a.distance - b.distance);
  return matches;
}
