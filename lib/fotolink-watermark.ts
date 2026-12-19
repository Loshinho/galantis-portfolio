'use client';

export interface DualPhotoProcessingResult {
  originalFile: File;
  previewBlob: Blob;
  width: number;
  height: number;
}

const MAX_PREVIEW_LONG_EDGE = 960;
const PREVIEW_JPEG_QUALITY = 0.62;

/**
 * Loads an image File into an HTMLImageElement for local client-side processing.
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
 * Draws a crisp, anti-crop diagonal & centered "GALANTIS" watermark pattern onto the preview canvas.
 */
function drawGalantisWatermark(
  ctx: CanvasRenderingContext2D,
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
      // Dark subtle shadow for legibility on bright skies/dresses
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillText('G A L A N T I S', x + rowOffset + 1.5, y + 1.5);
      // White translucent foreground
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillText('G A L A N T I S', x + rowOffset, y);
    }
  }
  ctx.restore();

  // 2. Signature center emblem (prevents clean center-crop without obstructing face inspection)
  const centerFontSize = Math.max(30, Math.round(minSide * 0.095));
  ctx.font = `500 ${centerFontSize}px Georgia, "Times New Roman", serif`;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  ctx.fillText('GALANTIS', width * 0.5 + 2, height * 0.5 + 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
  ctx.fillText('GALANTIS', width * 0.5, height * 0.5);

  // Subtle horizontal hairlines flanking the central brand text
  const lineHalf = Math.min(width * 0.28, centerFontSize * 3.1);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = Math.max(1, minSide * 0.002);
  ctx.beginPath();
  ctx.moveTo(width * 0.5 - lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.lineTo(width * 0.5 + lineHalf, height * 0.5 + centerFontSize * 0.62);
  ctx.stroke();

  // Sub-label "FOTOLINK • PRÉVIA PROTEGIDA"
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
 * Generates locally in the browser a linked pair:
 *  1) Original file untouched (full resolution for paid download)
 *  2) Low-resolution JPEG with GALANTIS watermark (for public event gallery)
 */
export async function generateWatermarkedPreviewLocally(
  originalFile: File,
  addWatermark: boolean = true
): Promise<DualPhotoProcessingResult> {
  const img = await loadImageFromFile(originalFile);
  const naturalW = img.naturalWidth || 1200;
  const naturalH = img.naturalHeight || 800;

  const scale = Math.min(1, MAX_PREVIEW_LONG_EDGE / Math.max(naturalW, naturalH));
  const previewW = Math.max(120, Math.round(naturalW * scale));
  const previewH = Math.max(120, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = previewW;
  canvas.height = previewH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto Canvas 2D indisponível para gerar marca d’água.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(img, 0, 0, previewW, previewH);

  if (addWatermark) {
    drawGalantisWatermark(ctx, previewW, previewH);
  }

  const previewBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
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

  return {
    originalFile,
    previewBlob,
    width: naturalW,
    height: naturalH,
  };
}
