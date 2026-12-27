'use client';

export interface DualPhotoProcessingResult {
  originalFile: File;
  previewBlob: Blob;
  width: number;
  height: number;
}

export interface DecodedPhotoFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  previewW: number;
  previewH: number;
}

export const MAX_PREVIEW_LONG_EDGE = 960;
export const PREVIEW_JPEG_QUALITY = 0.62;

/**
 * Fallback loader when createImageBitmap is unavailable.
 */
function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Não foi possível ler a imagem "${file.name}".`));
    };
    img.src = objectUrl;
  });
}

/**
 * Draws a crisp, anti-crop diagonal & centered "GALANTIS" watermark pattern onto a canvas.
 */
export function drawGalantisWatermark(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number
) {
  ctx.save();

  const minSide = Math.min(width, height);

  // 1. Subtle diagonal repeating watermark grid across the entire image
  const tileFontSize = Math.max(18, Math.round(minSide * 0.055));
  ctx.font = `600 ${tileFontSize}px Georgia, "Times New Roman", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const stepX = Math.max(170, Math.round(tileFontSize * 6.8));
  const stepY = Math.max(120, Math.round(tileFontSize * 4.5));

  ctx.save();
  ctx.translate(width * 0.5, height * 0.5);
  ctx.rotate(-Math.PI / 6); // -30 deg

  const diagSpan = Math.hypot(width, height);
  for (let y = -diagSpan; y <= diagSpan; y += stepY) {
    const rowOffset = Math.round(y / stepY) % 2 === 0 ? 0 : stepX * 0.5;
    for (let x = -diagSpan; x <= diagSpan; x += stepX) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillText('G A L A N T I S', x + rowOffset + 1.5, y + 1.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillText('G A L A N T I S', x + rowOffset, y);
    }
  }
  ctx.restore();

  // 2. Signature center emblem
  const centerFontSize = Math.max(30, Math.round(minSide * 0.095));
  ctx.font = `500 ${centerFontSize}px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillText('GALANTIS', width * 0.5 + 2, height * 0.5 + 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
  ctx.fillText('GALANTIS', width * 0.5, height * 0.5);

  const lineHalf = Math.min(width * 0.28, centerFontSize * 3.1);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = Math.max(1, minSide * 0.002);
  ctx.beginPath();
  ctx.moveTo(width * 0.5 - lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.lineTo(width * 0.5 + lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.stroke();

  const subFontSize = Math.max(10, Math.round(minSide * 0.02));
  ctx.font = `500 ${subFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.fillText(
    'F O T O L I N K  •  P R É V I A',
    width * 0.5,
    height * 0.5 + centerFontSize * 0.92
  );

  ctx.restore();
}

/**
 * Hardware-accelerated off-main-thread image decode using createImageBitmap.
 * Returns a decoded source ready to be drawn once onto a 960px canvas.
 */
export async function decodePhotoOnceForPipeline(
  file: File
): Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    return { source: bmp, width: bmp.width || 1200, height: bmp.height || 800 };
  }
  const img = await loadImageFromFile(file);
  return { source: img, width: img.naturalWidth || 1200, height: img.naturalHeight || 800 };
}

/**
 * Draws a pre-decoded photo ONCE onto a clean <=960px canvas (ideal for running
 * GPU face recognition BEFORE stamping the watermark on the exact same canvas).
 */
export function drawDecodedPhotoToCleanCanvas(
  decoded: { source: ImageBitmap | HTMLImageElement; width: number; height: number },
  reusableCanvas?: HTMLCanvasElement | null
): DecodedPhotoFrame {
  const { source, width: naturalW, height: naturalH } = decoded;
  const scale = Math.min(1, MAX_PREVIEW_LONG_EDGE / Math.max(naturalW, naturalH));
  const previewW = Math.max(120, Math.round(naturalW * scale));
  const previewH = Math.max(120, Math.round(naturalH * scale));

  const canvas = reusableCanvas ?? document.createElement('canvas');
  if (canvas.width !== previewW || canvas.height !== previewH) {
    canvas.width = previewW;
    canvas.height = previewH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto Canvas 2D indisponível para gerar marca d’água.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(source, 0, 0, previewW, previewH);

  // Immediately free the full 24MP ImageBitmap from RAM/GPU memory!
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }

  return { canvas, width: naturalW, height: naturalH, previewW, previewH };
}

/**
 * Stamps the GALANTIS watermark onto an already-rendered clean canvas and encodes the JPEG preview Blob.
 */
export async function finalizeCleanCanvasToPreviewBlob(
  frame: DecodedPhotoFrame,
  addWatermark = true
): Promise<Blob> {
  const ctx = frame.canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto Canvas 2D indisponível para finalizar prévia.');
  }

  if (addWatermark) {
    drawGalantisWatermark(ctx, frame.previewW, frame.previewH);
  }

  return new Promise<Blob>((resolve, reject) => {
    frame.canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Falha ao codificar imagem com marca d’água.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      PREVIEW_JPEG_QUALITY
    );
  });
}

/**
 * Generates locally in the browser a linked pair:
 *  1) Original file untouched (full resolution for paid download)
 *  2) Low-resolution JPEG with GALANTIS watermark (for public event gallery)
 */
export async function generateWatermarkedPreviewLocally(
  originalFile: File,
  addWatermark: boolean = true
): Promise<DualPhotoProcessingResult> {
  const decoded = await decodePhotoOnceForPipeline(originalFile);
  const frame = drawDecodedPhotoToCleanCanvas(decoded);
  const previewBlob = await finalizeCleanCanvasToPreviewBlob(frame, addWatermark);

  return {
    originalFile,
    previewBlob,
    width: frame.width,
    height: frame.height,
  };
}

// ============================================================================
// MULTI-CORE WEB WORKER POOL (OffscreenCanvas) FOR PARALLEL WATERMARKING
// ============================================================================

const WORKER_SCRIPT = `
const MAX_PREVIEW_LONG_EDGE = ${MAX_PREVIEW_LONG_EDGE};
const PREVIEW_JPEG_QUALITY = ${PREVIEW_JPEG_QUALITY};

function drawGalantisWatermark(ctx, width, height) {
  ctx.save();
  const minSide = Math.min(width, height);
  const tileFontSize = Math.max(18, Math.round(minSide * 0.055));
  ctx.font = '600 ' + tileFontSize + 'px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const stepX = Math.max(170, Math.round(tileFontSize * 6.8));
  const stepY = Math.max(120, Math.round(tileFontSize * 4.5));

  ctx.save();
  ctx.translate(width * 0.5, height * 0.5);
  ctx.rotate(-Math.PI / 6);

  const diagSpan = Math.hypot(width, height);
  for (let y = -diagSpan; y <= diagSpan; y += stepY) {
    const rowOffset = Math.round(y / stepY) % 2 === 0 ? 0 : stepX * 0.5;
    for (let x = -diagSpan; x <= diagSpan; x += stepX) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillText('G A L A N T I S', x + rowOffset + 1.5, y + 1.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillText('G A L A N T I S', x + rowOffset, y);
    }
  }
  ctx.restore();

  const centerFontSize = Math.max(30, Math.round(minSide * 0.095));
  ctx.font = '500 ' + centerFontSize + 'px Georgia, "Times New Roman", serif';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillText('GALANTIS', width * 0.5 + 2, height * 0.5 + 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
  ctx.fillText('GALANTIS', width * 0.5, height * 0.5);

  const lineHalf = Math.min(width * 0.28, centerFontSize * 3.1);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = Math.max(1, minSide * 0.002);
  ctx.beginPath();
  ctx.moveTo(width * 0.5 - lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.lineTo(width * 0.5 + lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.stroke();

  const subFontSize = Math.max(10, Math.round(minSide * 0.02));
  ctx.font = '500 ' + subFontSize + 'px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.fillText('F O T O L I N K  \\u2022  P R \\u00c9 V I A', width * 0.5, height * 0.5 + centerFontSize * 0.92);
  ctx.restore();
}

self.onmessage = async (event) => {
  const { id, file, addWatermark } = event.data;
  try {
    const bmp = await createImageBitmap(file);
    const naturalW = bmp.width || 1200;
    const naturalH = bmp.height || 800;
    const scale = Math.min(1, MAX_PREVIEW_LONG_EDGE / Math.max(naturalW, naturalH));
    const previewW = Math.max(120, Math.round(naturalW * scale));
    const previewH = Math.max(120, Math.round(naturalH * scale));

    const canvas = new OffscreenCanvas(previewW, previewH);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('OffscreenCanvas 2D indisponivel');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(bmp, 0, 0, previewW, previewH);
    bmp.close();

    if (addWatermark) {
      drawGalantisWatermark(ctx, previewW, previewH);
    }

    const previewBlob = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: PREVIEW_JPEG_QUALITY,
    });

    self.postMessage({ id, ok: true, previewBlob, width: naturalW, height: naturalH });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : 'Worker error' });
  }
};
`;

interface WorkerTask {
  id: number;
  file: File;
  addWatermark: boolean;
  resolve: (res: DualPhotoProcessingResult) => void;
  reject: (err: Error) => void;
}

/**
 * Multi-core OffscreenCanvas Worker Pool: decodes, resizes, watermarks, and encodes
 * multiple photos simultaneously across CPU threads without blocking the UI.
 */
export class WatermarkWorkerPool {
  private workers: Worker[] = [];
  private idleWorkers: Worker[] = [];
  private queue: WorkerTask[] = [];
  private pending = new Map<number, WorkerTask>();
  private workerUrl: string | null = null;
  private nextTaskId = 1;
  private supported = false;
  public readonly threadCount: number;

  constructor(requestedThreads?: number) {
    const canUseWorkers =
      typeof window !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap === 'function';

    const hardwareCores =
      typeof navigator !== 'undefined' && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 4;
    const count = Math.max(
      2,
      Math.min(6, requestedThreads ?? Math.max(2, Math.floor(hardwareCores / 2)))
    );
    this.threadCount = canUseWorkers ? count : 1;

    if (!canUseWorkers) return;

    try {
      const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
      this.workerUrl = URL.createObjectURL(blob);

      for (let i = 0; i < count; i++) {
        const w = new Worker(this.workerUrl);
        w.onmessage = (ev: MessageEvent) => {
          const { id, ok, previewBlob, width, height, error } = ev.data as {
            id: number;
            ok: boolean;
            previewBlob?: Blob;
            width?: number;
            height?: number;
            error?: string;
          };
          const task = this.pending.get(id);
          this.pending.delete(id);
          this.idleWorkers.push(w);
          this.pump();

          if (!task) return;
          if (ok && previewBlob) {
            task.resolve({
              originalFile: task.file,
              previewBlob,
              width: width || 1200,
              height: height || 800,
            });
          } else {
            task.reject(new Error(error || 'Falha no worker de marca d’água.'));
          }
        };
        w.onerror = () => {
          this.supported = false;
        };
        this.workers.push(w);
        this.idleWorkers.push(w);
      }
      this.supported = true;
    } catch {
      this.dispose();
    }
  }

  private pump() {
    while (this.idleWorkers.length > 0 && this.queue.length > 0) {
      const worker = this.idleWorkers.pop()!;
      const task = this.queue.shift()!;
      this.pending.set(task.id, task);
      worker.postMessage({
        id: task.id,
        file: task.file,
        addWatermark: task.addWatermark,
      });
    }
  }

  process(file: File, addWatermark = true): Promise<DualPhotoProcessingResult> {
    if (!this.supported || this.workers.length === 0) {
      return generateWatermarkedPreviewLocally(file, addWatermark);
    }

    return new Promise<DualPhotoProcessingResult>((resolve, reject) => {
      const id = this.nextTaskId++;
      this.queue.push({ id, file, addWatermark, resolve, reject });
      this.pump();
    }).catch(() => generateWatermarkedPreviewLocally(file, addWatermark));
  }

  dispose() {
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers = [];
    this.idleWorkers = [];
    this.queue = [];
    this.pending.clear();
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    this.supported = false;
  }
}
