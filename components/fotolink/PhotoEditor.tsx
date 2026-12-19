'use client';

import React, { useState, useCallback, useRef } from 'react';
import Cropper from 'react-easy-crop';
import { Download, X, Crop, Square, Smartphone, Frame, Sun, Palette, RectangleVertical, RotateCw } from 'lucide-react';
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
  const [isPolaroid, setIsPolaroid] = useState(false);
  const [aspect, setAspect] = useState<number | undefined>(undefined); // undefined means free crop
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<any>(null);

  const [exposure, setExposure] = useState(0); // -100 to 100
  const [saturation, setSaturation] = useState(0); // -100 to 100

  // Update aspect based on polaroid state
  const handlePolaroidToggle = () => {
    const nextPolaroid = !isPolaroid;
    setIsPolaroid(nextPolaroid);
    if (nextPolaroid) {
      setAspect(1);
    }
  };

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
      if (isPolaroid) {
        const frameCanvas = document.createElement('canvas');
        const fctx = frameCanvas.getContext('2d')!;

        // Polaroid aspect ratio 3:2.
        // Our cropped image is 1:1, so we place it inside a 3:2 canvas.
        const imgSize = canvas.width;
        // if canvas is 1:1, width == height.
        // We want final width to be something. Let's make final width = imgSize + padding
        const paddingSides = Math.floor(imgSize * 0.05);
        const frameWidth = imgSize + paddingSides * 2;
        // height should be width / (2/3) = width * 1.5 for a 2:3 aspect? No, user says 3:2. Wait, 3:2 is horizontal. 2:3 is vertical. Polaroid is vertical (2:3 or 3:4). Let's use 2:3 aspect (width 2, height 3).
        // Typical polaroid: frameHeight = frameWidth * 1.2
        const frameHeight = Math.floor(frameWidth * 1.2);
        const paddingTop = paddingSides;

        frameCanvas.width = frameWidth;
        frameCanvas.height = frameHeight;

        fctx.fillStyle = '#ffffff';
        fctx.fillRect(0, 0, frameCanvas.width, frameCanvas.height);

        fctx.shadowColor = 'rgba(0,0,0,0.15)';
        fctx.shadowBlur = 15;
        fctx.drawImage(canvas, paddingSides, paddingTop);
        fctx.shadowColor = 'transparent';

        finalCanvas = frameCanvas;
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
      <div className="px-4 py-4 flex items-center justify-between z-10 shrink-0 absolute top-0 left-0 right-0 pointer-events-none">
        <div className="pointer-events-auto">
          {/* Empty left side or could put something here */}
        </div>
        <div className="flex items-center gap-3 pointer-events-auto">
          <button
            onClick={handleDownload}
            disabled={isDownloading}
            className="h-10 px-5 rounded-full bg-white text-black text-[12px] font-bold uppercase tracking-[0.15em] flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>{isDownloading ? 'Processando' : 'Baixar Editada'}</span>
          </button>
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer backdrop-blur-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Content: Cropper */}
      <div className="flex-1 relative bg-black overflow-hidden flex items-center justify-center">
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
            style={{ containerStyle: { background: 'black' } }}
          />
        </div>

        {isPolaroid && (
           <div className="absolute pointer-events-none border-[12px] border-white border-b-[48px] opacity-30 shadow-lg" style={{ width: '80%', height: '80%', maxWidth: '400px', maxHeight: '500px', top: '50%', left: '50%', transform: 'translate(-50%, -50%)'}} />
        )}
      </div>

      {/* Bottom Controls */}
      <div className="w-full bg-[#0a0a0c] p-6 pb-8 flex flex-col gap-6 shrink-0 rounded-t-[24px] shadow-[0_-10px_40px_rgba(0,0,0,0.5)]">

        {/* Sliders */}
        <div className="flex flex-col gap-5 max-w-md mx-auto w-full">
          <div className="flex items-center gap-4">
            <Sun className="w-5 h-5 text-white/70 shrink-0" />
            <input
              type="range"
              min="-100" max="100"
              value={exposure}
              onChange={(e) => setExposure(Number(e.target.value))}
              className="flex-1 h-1 bg-white/20 rounded-lg appearance-none cursor-pointer accent-white"
            />
          </div>

          <div className="flex items-center gap-4">
            <Palette className="w-5 h-5 text-white/70 shrink-0" />
            <input
              type="range"
              min="-100" max="100"
              value={saturation}
              onChange={(e) => setSaturation(Number(e.target.value))}
              className="flex-1 h-1 bg-white/20 rounded-lg appearance-none cursor-pointer accent-white"
            />
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex items-center justify-center gap-4 max-w-md mx-auto w-full">
          <button
            onClick={handlePolaroidToggle}
            className={`flex flex-col items-center justify-center p-3 rounded-[14px] border ${isPolaroid ? 'bg-white text-black border-white' : 'bg-white/5 border-white/10 text-white'} transition-colors cursor-pointer w-14 h-14`}
          >
            <Frame className="w-6 h-6" />
          </button>

          <div className="w-[1px] h-8 bg-white/15 mx-1" />

          {!isPolaroid && (
            <>
              <button
                onClick={() => setAspect(undefined)}
                className={`p-3 rounded-[14px] border ${aspect === undefined ? 'bg-white/15 border-white/30 text-white' : 'bg-transparent border-transparent text-white/50'} hover:text-white transition-colors cursor-pointer`}
              >
                <Crop className="w-5 h-5" />
              </button>
              <button
                onClick={() => setAspect(1)}
                className={`p-3 rounded-[14px] border ${aspect === 1 ? 'bg-white/15 border-white/30 text-white' : 'bg-transparent border-transparent text-white/50'} hover:text-white transition-colors cursor-pointer`}
              >
                <Square className="w-5 h-5" />
              </button>
              <button
                onClick={() => setAspect(4/5)}
                className={`p-3 rounded-[14px] border ${aspect === 4/5 ? 'bg-white/15 border-white/30 text-white' : 'bg-transparent border-transparent text-white/50'} hover:text-white transition-colors cursor-pointer`}
              >
                <RectangleVertical className="w-5 h-5" />
              </button>
              <button
                onClick={() => setAspect(9/16)}
                className={`p-3 rounded-[14px] border ${aspect === 9/16 ? 'bg-white/15 border-white/30 text-white' : 'bg-transparent border-transparent text-white/50'} hover:text-white transition-colors cursor-pointer`}
              >
                <Smartphone className="w-5 h-5" />
              </button>
            </>
          )}

          <div className="w-[1px] h-8 bg-white/15 mx-1" />

          <button
            onClick={() => setRotation((prev) => (prev + 90) % 360)}
            className="p-3 rounded-[14px] border bg-transparent border-transparent text-white/70 hover:text-white transition-colors cursor-pointer"
          >
            <RotateCw className="w-5 h-5" />
          </button>
        </div>

      </div>
    </div>
  );
}