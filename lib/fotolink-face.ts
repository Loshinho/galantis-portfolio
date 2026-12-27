'use client';

type FaceApiModule = typeof import('@vladmandic/face-api');

let faceApiInstance: FaceApiModule | null = null;
let modelsLoadedPromise: Promise<FaceApiModule> | null = null;
let activeBackendLabel: 'GPU (WebGL)' | 'CPU' = 'CPU';
let reusableAnalysisCanvas: HTMLCanvasElement | null = null;

const MODEL_BASE_URL = '/models/face-api';
const MAX_ANALYSIS_EDGE = 960;

export function getActiveFaceBackend(): 'GPU (WebGL)' | 'CPU' {
  return activeBackendLabel;
}

/**
 * Loads @vladmandic/face-api, enables hardware GPU (WebGL + FP16 packing) when available,
 * and loads the free local open-source weights from /models/face-api once.
 */
export async function ensureFaceModelsLoaded(): Promise<FaceApiModule> {
  if (faceApiInstance && modelsLoadedPromise) {
    return modelsLoadedPromise;
  }

  modelsLoadedPromise = (async () => {
    const faceapi = await import('@vladmandic/face-api');

    // Explicitly configure TensorFlow.js to prioritize the GPU (WebGL) with fast FP16 textures
    try {
      const tf = (faceapi as unknown as {
        tf?: {
          env?: () => { set?: (key: string, val: unknown) => void };
          setBackend?: (name: string) => Promise<boolean>;
          getBackend?: () => string;
          ready?: () => Promise<void>;
        };
      }).tf;

      if (tf) {
        try {
          tf.env?.()?.set?.('WEBGL_PACK', true);
          tf.env?.()?.set?.('WEBGL_FORCE_F16_TEXTURES', true);
          tf.env?.()?.set?.('WEBGL_DELETE_TEXTURE_THRESHOLD', 0);
        } catch {
          // Ignore flags unsupported on specific GPU drivers
        }

        if (tf.setBackend) {
          const ok = await tf.setBackend('webgl').catch(() => false);
          if (!ok) {
            await tf.setBackend('cpu').catch(() => false);
          }
        }
        await tf.ready?.();
        const current = tf.getBackend?.() || 'cpu';
        activeBackendLabel = current === 'webgl' ? 'GPU (WebGL)' : 'CPU';
      }
    } catch {
      activeBackendLabel = 'CPU';
    }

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

function getReusableCanvas(width: number, height: number): HTMLCanvasElement {
  if (!reusableAnalysisCanvas) {
    reusableAnalysisCanvas = document.createElement('canvas');
  }
  if (reusableAnalysisCanvas.width !== width || reusableAnalysisCanvas.height !== height) {
    reusableAnalysisCanvas.width = width;
    reusableAnalysisCanvas.height = height;
  }
  return reusableAnalysisCanvas;
}

function drawToBoundedCanvas(
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | ImageBitmap
): HTMLCanvasElement {
  // Fast path: if caller already prepared a clean <= 960px canvas, reuse it with ZERO extra copy!
  if (
    source instanceof HTMLCanvasElement &&
    source.width > 0 &&
    source.height > 0 &&
    Math.max(source.width, source.height) <= MAX_ANALYSIS_EDGE
  ) {
    return source;
  }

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

  const targetW = Math.max(1, Math.round(safeW * scale));
  const targetH = Math.max(1, Math.round(safeH * scale));
  const canvas = getReusableCanvas(targetW, targetH);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(source, 0, 0, targetW, targetH);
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
 * Accepts a pre-resized HTMLCanvasElement or ImageBitmap to avoid decoding the JPEG twice.
 */
export async function extractAllFaceDescriptors(
  source: Blob | string | HTMLImageElement | HTMLCanvasElement | ImageBitmap
): Promise<number[][]> {
  const faceapi = await ensureFaceModelsLoaded();

  let canvas: HTMLCanvasElement;
  if (source instanceof HTMLCanvasElement) {
    canvas = drawToBoundedCanvas(source);
  } else if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    canvas = drawToBoundedCanvas(source);
  } else if (source instanceof Blob && typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(source);
    try {
      canvas = drawToBoundedCanvas(bitmap);
    } finally {
      bitmap.close();
    }
  } else {
    const element =
      source instanceof Blob || typeof source === 'string'
        ? await loadImageElement(source)
        : source;
    canvas = drawToBoundedCanvas(element);
  }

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
      const normalized = Math.max(
        0,
        Math.min(1, (threshold - minDist) / Math.max(0.15, threshold - 0.22))
      );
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
