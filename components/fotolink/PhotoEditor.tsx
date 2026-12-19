'use client';

import React, { useState, useCallback, useRef } from 'react';
import Cropper from 'react-easy-crop';
import { Download, X, Type, Image as ImageIcon, Crop, SlidersHorizontal, Square, Smartphone, Frame } from 'lucide-react';
import { playUiSoundEffect } from '@/lib/sound-effects';

export interface PhotoEditorProps {
  photoUrl: string;
  photoName: string;
  onClose: () => void;
}

export default function PhotoEditor({ photoUrl, photoName, onClose }: PhotoEditorProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [aspect, setAspect] = useState<number | undefined>(undefined); // undefined means free crop
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<any>(null);

  const [exposure, setExposure] = useState(0); // -100 to 100
  const [saturation, setSaturation] = useState(0); // -100 to 100
  const [frame, setFrame] = useState<'none' | 'polaroid' | 'polaroid-rotated'>('none');

  const [isDownloading, setIsDownloading] = useState(false);

  const onCropComplete = useCallback((croppedArea: any, croppedAreaPixels: any) => {
    setCroppedAreaPixels(croppedAreaPixels);
  }, []);

  const handleDownload = async () => {
    if (!croppedAreaPixels) return;
    setIsDownloading(true);
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = photoUrl;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No 2d context');

      const scaleX = img.naturalWidth / img.width;
      const scaleY = img.naturalHeight / img.height;
      const pixelRatio = window.devicePixelRatio;

      canvas.width = Math.floor(croppedAreaPixels.width * scaleX);
      canvas.height = Math.floor(croppedAreaPixels.height * scaleY);

      ctx.imageSmoothingQuality = 'high';

      // 1. Draw cropped part
      ctx.drawImage(
        img,
        croppedAreaPixels.x * scaleX,
        croppedAreaPixels.y * scaleY,
        croppedAreaPixels.width * scaleX,
        croppedAreaPixels.height * scaleY,
        0,
        0,
        canvas.width,
        canvas.height
      );

      // 2. Apply filters to the cropped canvas pixels (Exposure and Saturation)
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;
      const factorExp = (exposure + 100) / 100; // 0 to 2 (1 = normal)
      const factorSat = (saturation + 100) / 100; // 0 to 2 (1 = normal)

      for (let i = 0; i < data.length; i += 4) {
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];

        // Exposure (simple multiplier)
        r = Math.min(255, r * factorExp);
        g = Math.min(255, g * factorExp);
        b = Math.min(255, b * factorExp);

        // Saturation (luminance technique)
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = Math.min(255, Math.max(0, lum + factorSat * (r - lum)));
        g = Math.min(255, Math.max(0, lum + factorSat * (g - lum)));
        b = Math.min(255, Math.max(0, lum + factorSat * (b - lum)));

        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
      }
      ctx.putImageData(imgData, 0, 0);

      // 3. Draw Frame if selected
      let finalCanvas = canvas;
      if (frame !== 'none') {
        const frameCanvas = document.createElement('canvas');
        const fctx = frameCanvas.getContext('2d')!;

        // Polaroid metrics
        const padding = Math.max(20, Math.floor(canvas.width * 0.05));
        const bottomPadding = Math.max(80, Math.floor(canvas.height * 0.2));

        frameCanvas.width = canvas.width + padding * 2;
        frameCanvas.height = canvas.height + padding + bottomPadding;

        // White background
        fctx.fillStyle = '#ffffff';
        fctx.fillRect(0, 0, frameCanvas.width, frameCanvas.height);

        // Slight shadow inside frame (optional, for realism)
        fctx.shadowColor = 'rgba(0,0,0,0.2)';
        fctx.shadowBlur = 10;
        fctx.drawImage(canvas, padding, padding);
        fctx.shadowColor = 'transparent';

        if (frame === 'polaroid-rotated') {
           const rotatedCanvas = document.createElement('canvas');
           const rctx = rotatedCanvas.getContext('2d')!;
           // Rotate slightly
           const angle = (Math.random() * 6 - 3) * Math.PI / 180; // -3 to 3 degrees

           // Make bounding box larger to fit rotated image
           const absCos = Math.abs(Math.cos(angle));
           const absSin = Math.abs(Math.sin(angle));
           rotatedCanvas.width = frameCanvas.width * absCos + frameCanvas.height * absSin;
           rotatedCanvas.height = frameCanvas.width * absSin + frameCanvas.height * absCos;

           rctx.translate(rotatedCanvas.width/2, rotatedCanvas.height/2);
           rctx.rotate(angle);
           rctx.drawImage(frameCanvas, -frameCanvas.width/2, -frameCanvas.height/2);

           finalCanvas = rotatedCanvas;
        } else {
           finalCanvas = frameCanvas;
        }
      }

      // Download
      finalCanvas.toBlob((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `editado_${photoName}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          playUiSoundEffect('accordion-open');
        }
        setIsDownloading(false);
      }, 'image/jpeg', 0.95);
    } catch (e) {
      console.error(e);
      setIsDownloading(false);
    }
  };

  // Convert settings to CSS for real-time preview (Cropper does not support filters directly, so we wrap it or just rely on wrapper)
  // Cropper actually renders an img tag inside, we can target it with CSS class if we want, but react-easy-crop applies styles.
  // Instead we can wrap the container.
  const previewFilter = `brightness(${(exposure + 100)}%) saturate(${(saturation + 100)}%)`;

  return (
    <div className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-xl flex flex-col text-white">
      {/* Header */}
      <div className="px-6 py-4 flex items-center justify-between border-b border-white/10 shrink-0">
        <div>
          <h3 className="text-[16px] font-medium" style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}>
            Editar Foto
          </h3>
          <p className="text-[11px] text-white/50">Edição temporária. O original não será alterado.</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={handleDownload}
            disabled={isDownloading}
            className="h-9 px-4 rounded-full bg-white text-black text-[11px] font-semibold uppercase tracking-[0.18em] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isDownloading ? 'Processando...' : 'Baixar Editada'}</span>
          </button>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Content: Cropper & Controls */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">

        {/* Editor Preview Area */}
        <div className="flex-1 relative bg-black/50 overflow-hidden flex items-center justify-center p-4">
          <div className="absolute inset-0" style={{ filter: previewFilter }}>
            <Cropper
              image={photoUrl}
              crop={crop}
              zoom={zoom}
              rotation={rotation}
              aspect={aspect}
              onCropChange={setCrop}
              onCropComplete={onCropComplete}
              onZoomChange={setZoom}
              onRotationChange={setRotation}
              objectFit="contain"
            />
          </div>

          {/* Frame Preview Overlay (Visual only, doesn't affect crop perfectly but gives an idea) */}
          {frame === 'polaroid' && (
             <div className="absolute pointer-events-none inset-10 border-[16px] border-white border-b-[60px] opacity-20" />
          )}
        </div>

        {/* Sidebar Controls */}
        <div className="w-full lg:w-[320px] bg-[#09090b] border-l border-white/10 p-5 overflow-y-auto flex flex-col gap-6 shrink-0">

          {/* Exposure & Saturation */}
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-[12px] uppercase tracking-[0.15em] text-white/70 mb-1">
              <SlidersHorizontal className="w-4 h-4" />
              <span>Cores & Luz</span>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex justify-between text-[11px] text-white/50">
                <span>Clarear / Escurecer</span>
                <span>{exposure > 0 ? `+${exposure}` : exposure}</span>
              </div>
              <input
                type="range"
                min="-100" max="100"
                value={exposure}
                onChange={(e) => setExposure(Number(e.target.value))}
                className="w-full accent-white"
              />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex justify-between text-[11px] text-white/50">
                <span>Menos / Mais Cor (Saturação)</span>
                <span>{saturation > 0 ? `+${saturation}` : saturation}</span>
              </div>
              <input
                type="range"
                min="-100" max="100"
                value={saturation}
                onChange={(e) => setSaturation(Number(e.target.value))}
                className="w-full accent-white"
              />
            </div>
          </div>

          <hr className="border-white/10" />

          {/* Cropping */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[12px] uppercase tracking-[0.15em] text-white/70 mb-1">
              <Crop className="w-4 h-4" />
              <span>Cortar Formato</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => setAspect(undefined)}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border ${aspect === undefined ? 'bg-white/10 border-white/40' : 'bg-transparent border-white/10 text-white/50'} transition-all`}
              >
                <ImageIcon className="w-5 h-5 mb-1.5" />
                <span className="text-[9px] uppercase tracking-[0.1em]">Livre</span>
              </button>
              <button
                onClick={() => setAspect(1)}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border ${aspect === 1 ? 'bg-white/10 border-white/40' : 'bg-transparent border-white/10 text-white/50'} transition-all`}
              >
                <Square className="w-5 h-5 mb-1.5" />
                <span className="text-[9px] uppercase tracking-[0.1em]">Quadrado (1:1)</span>
              </button>
              <button
                onClick={() => setAspect(9/16)}
                className={`flex flex-col items-center justify-center p-3 rounded-xl border ${aspect === 9/16 ? 'bg-white/10 border-white/40' : 'bg-transparent border-white/10 text-white/50'} transition-all`}
              >
                <Smartphone className="w-5 h-5 mb-1.5" />
                <span className="text-[9px] uppercase tracking-[0.1em]">Stories (9:16)</span>
              </button>
            </div>
          </div>

          <hr className="border-white/10" />

          {/* Frames */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-[12px] uppercase tracking-[0.15em] text-white/70 mb-1">
              <Frame className="w-4 h-4" />
              <span>Molduras Estilosas</span>
            </div>
            <div className="flex flex-col gap-2">
              <button
                onClick={() => setFrame('none')}
                className={`flex items-center justify-between p-3 rounded-xl border text-[11px] uppercase tracking-[0.1em] ${frame === 'none' ? 'bg-white/10 border-white/40 text-white' : 'bg-transparent border-white/10 text-white/50'}`}
              >
                <span>Sem Moldura</span>
              </button>
              <button
                onClick={() => setFrame('polaroid')}
                className={`flex items-center justify-between p-3 rounded-xl border text-[11px] uppercase tracking-[0.1em] ${frame === 'polaroid' ? 'bg-white/10 border-white/40 text-white' : 'bg-transparent border-white/10 text-white/50'}`}
              >
                <span>Polaroid Clássica</span>
              </button>
              <button
                onClick={() => setFrame('polaroid-rotated')}
                className={`flex items-center justify-between p-3 rounded-xl border text-[11px] uppercase tracking-[0.1em] ${frame === 'polaroid-rotated' ? 'bg-white/10 border-white/40 text-white' : 'bg-transparent border-white/10 text-white/50'}`}
              >
                <span>Polaroid Girada</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}