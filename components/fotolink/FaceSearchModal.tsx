'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { PublicPhotoItem } from '@/lib/fotolink-types';
import {
  FaceMatchResult,
  ensureFaceModelsLoaded,
  extractAllFaceDescriptors,
  extractPrimaryFaceDescriptor,
  matchSelfieToPhotos,
} from '@/lib/fotolink-face';
import { playUiSoundEffect } from '@/lib/sound-effects';

export interface FaceSearchCompletePayload {
  selfieDescriptor: number[];
  selfiePreviewUrl: string;
  allDescriptors: Record<string, number[][]>;
  matches: FaceMatchResult[];
}

interface FaceSearchModalProps {
  open: boolean;
  eventId: string;
  photos: PublicPhotoItem[];
  cachedDescriptors: Record<string, number[][]>;
  threshold: number;
  onClose: () => void;
  onMatchesFound: (payload: FaceSearchCompletePayload) => void;
}

type CaptureTab = 'camera' | 'upload';

export default function FaceSearchModal({
  open,
  eventId,
  photos,
  cachedDescriptors,
  threshold,
  onClose,
  onMatchesFound,
}: FaceSearchModalProps) {
  const [activeTab, setActiveTab] = useState<CaptureTab>('camera');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);
    setErrorMsg(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Câmera não disponível neste navegador. Use a aba "Enviar Foto" para carregar uma selfie.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 720 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    } catch {
      setCameraError(
        'Não foi possível acessar a câmera. Verifique as permissões ou envie uma foto sua.'
      );
    }
  }, [stopCamera]);

  useEffect(() => {
    if (!open) {
      cancelledRef.current = true;
      stopCamera();
      setProcessing(false);
      setErrorMsg(null);
      setStatusLabel('');
      setProgressPercent(0);
      return;
    }

    cancelledRef.current = false;
    if (activeTab === 'camera' && !selfiePreviewUrl && !processing) {
      startCamera();
    } else {
      stopCamera();
    }

    return () => {
      cancelledRef.current = true;
      stopCamera();
    };
  }, [open, activeTab, selfiePreviewUrl, processing, startCamera, stopCamera]);

  // Revoke any object URL we created for uploaded selfie preview on unmount
  useEffect(() => {
    return () => {
      if (selfiePreviewUrl && selfiePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(selfiePreviewUrl);
      }
    };
  }, [selfiePreviewUrl]);

  const runFaceMatching = useCallback(
    async (source: Blob | HTMLCanvasElement, previewDataUrl: string) => {
      setProcessing(true);
      setErrorMsg(null);
      setProgressPercent(8);
      setStatusLabel('Carregando IA facial gratuita no seu dispositivo...');
      stopCamera();

      try {
        await ensureFaceModelsLoaded();
        if (cancelledRef.current) return;

        setProgressPercent(26);
        setStatusLabel('Mapeando os traços do seu rosto...');
        const selfieDescriptor = await extractPrimaryFaceDescriptor(source);
        if (cancelledRef.current) return;

        if (!selfieDescriptor) {
          setErrorMsg(
            'Nenhum rosto foi detectado com clareza. Tente boa iluminação, sem óculos escuros e olhando para frente.'
          );
          setProcessing(false);
          setProgressPercent(0);
          return;
        }

        setProgressPercent(42);
        setStatusLabel('Consultando índice facial do evento...');

        const res = await fetch(`/api/fotolink/events/${encodeURIComponent(eventId)}/faces`, {
          cache: 'no-store',
        });
        const faceData = await res.json();
        if (!res.ok) {
          throw new Error(faceData?.error || 'Não foi possível carregar dados faciais do evento.');
        }

        const mergedDescriptors: Record<string, number[][]> = {
          ...cachedDescriptors,
          ...(faceData?.descriptorsByPhotoId || {}),
        };

        // Scan any unindexed event photos locally in the browser as a 100% free fallback
        const unindexedIds: string[] = Array.isArray(faceData?.unindexedPhotoIds)
          ? faceData.unindexedPhotoIds.filter((id: string) => !(id in mergedDescriptors))
          : [];

        if (unindexedIds.length > 0) {
          const photoMap = new Map(photos.map((p) => [p.id, p]));
          for (let i = 0; i < unindexedIds.length; i++) {
            if (cancelledRef.current) return;
            const photoId = unindexedIds[i];
            const previewUrl =
              photoMap.get(photoId)?.previewUrl ||
              `/api/fotolink/media/preview/${encodeURIComponent(eventId)}/${encodeURIComponent(
                photoId
              )}`;

            const pct = 45 + Math.round(((i + 1) / unindexedIds.length) * 48);
            setProgressPercent(pct);
            setStatusLabel(`Analisando fotos do evento (${i + 1}/${unindexedIds.length})...`);

            try {
              const found = await extractAllFaceDescriptors(previewUrl);
              mergedDescriptors[photoId] = found;
            } catch {
              mergedDescriptors[photoId] = [];
            }
          }
        }

        if (cancelledRef.current) return;

        setProgressPercent(96);
        setStatusLabel('Comparando seu rosto com a galeria...');

        const matches = matchSelfieToPhotos(selfieDescriptor, mergedDescriptors, threshold);
        setProgressPercent(100);

        playUiSoundEffect('accordion-open');
        onMatchesFound({
          selfieDescriptor,
          selfiePreviewUrl: previewDataUrl,
          allDescriptors: mergedDescriptors,
          matches,
        });
        onClose();
      } catch (err: unknown) {
        if (!cancelledRef.current) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Erro durante o reconhecimento facial. Tente novamente.'
          );
        }
      } finally {
        if (!cancelledRef.current) {
          setProcessing(false);
        }
      }
    },
    [cachedDescriptors, eventId, onClose, onMatchesFound, photos, stopCamera, threshold]
  );

  const handleCaptureSelfie = () => {
    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Mirror to match preview
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    setSelfiePreviewUrl(dataUrl);
    playUiSoundEffect('feedback-step');
    runFaceMatching(canvas, dataUrl);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    setSelfiePreviewUrl(previewUrl);
    playUiSoundEffect('feedback-step');
    runFaceMatching(file, previewUrl);
    e.target.value = '';
  };

  const handleRetake = () => {
    setSelfiePreviewUrl(null);
    setErrorMsg(null);
    setProgressPercent(0);
    setStatusLabel('');
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 bg-black/85 backdrop-blur-md"
      onClick={() => {
        if (!processing) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[460px] rounded-[26px] border border-white/15 bg-[#0a0a0d]/95 p-6 sm:p-7 text-white shadow-[0_32px_100px_rgba(0,0,0,0.95)]"
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={() => {
            cancelledRef.current = true;
            stopCamera();
            onClose();
          }}
          aria-label="Fechar reconhecimento facial"
          className="absolute top-5 right-5 w-9 h-9 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/75 hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Header */}
        <div className="pr-10 mb-5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/12 text-[10px] uppercase tracking-[0.2em] text-white/75 mb-2.5">
            <ScanFace className="w-3 h-3" />
            <span>IA Facial Local • 100% Gratuita</span>
          </div>
          <h2
            className="text-[30px] leading-[1.06] font-normal tracking-[0.04em] text-white"
            style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
          >
            Encontre Suas Fotos
          </h2>
          <p className="mt-1.5 text-[13px] text-white/55 leading-relaxed">
            Tire uma selfie rápida ou envie uma foto do seu rosto para filtrar todas as fotos em que
            você aparece neste evento.
          </p>
        </div>

        {/* Mode Switcher */}
        {!processing && (
          <div className="grid grid-cols-2 gap-2 p-1 rounded-[15px] bg-white/[0.04] border border-white/10 mb-5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('camera');
                setSelfiePreviewUrl(null);
                setErrorMsg(null);
              }}
              className={`h-10 rounded-[11px] text-[11px] uppercase tracking-[0.18em] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'camera'
                  ? 'bg-white text-black font-medium'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Câmera</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('upload');
                setSelfiePreviewUrl(null);
                setErrorMsg(null);
              }}
              className={`h-10 rounded-[11px] text-[11px] uppercase tracking-[0.18em] flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'upload'
                  ? 'bg-white text-black font-medium'
                  : 'text-white/65 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Enviar Foto</span>
            </button>
          </div>
        )}

        {/* Viewport / Capture Area */}
        <div className="relative w-full aspect-square max-h-[300px] mx-auto rounded-[20px] overflow-hidden border border-white/15 bg-black flex items-center justify-center">
          {selfiePreviewUrl ? (
            <>
              <img
                src={selfiePreviewUrl}
                alt="Sua selfie"
                className="w-full h-full object-cover"
              />
              {processing && (
                <div className="absolute inset-0 bg-black/65 backdrop-blur-[2px] flex flex-col items-center justify-center px-6 text-center">
                  <div className="w-14 h-14 rounded-full border border-white/25 bg-white/10 flex items-center justify-center mb-4">
                    <Loader2 className="w-6 h-6 text-white animate-spin" />
                  </div>
                  <p className="text-[13.5px] text-white font-medium">{statusLabel}</p>
                  <div className="w-full max-w-[240px] h-1.5 rounded-full bg-white/15 overflow-hidden mt-3.5">
                    <div
                      className="h-full bg-white rounded-full transition-all duration-300"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] uppercase tracking-[0.2em] text-white/50">
                    {progressPercent}%
                  </p>
                </div>
              )}
            </>
          ) : activeTab === 'camera' ? (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover -scale-x-100"
              />
              {/* Subtle Oval Face Guide */}
              {cameraReady && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <div className="w-[62%] h-[76%] rounded-full border border-dashed border-white/55 shadow-[0_0_0_999px_rgba(0,0,0,0.42)]" />
                </div>
              )}
              {!cameraReady && !cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-white/55 text-[13px]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Ativando câmera...</span>
                </div>
              )}
              {cameraError && (
                <div className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center gap-3 bg-[#09090b]">
                  <Camera className="w-8 h-8 text-white/35" />
                  <p className="text-[13px] text-white/65 leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('upload')}
                    className="h-9 px-4 rounded-full bg-white text-black text-[11px] font-medium uppercase tracking-[0.18em] cursor-pointer"
                  >
                    Enviar Foto da Galeria
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center hover:bg-white/[0.03] transition-colors cursor-pointer"
            >
              <div className="w-14 h-14 rounded-full border border-white/20 bg-white/[0.05] flex items-center justify-center text-white/80">
                <ScanFace className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[14.5px] text-white font-medium">
                  Escolher uma foto do seu rosto
                </p>
                <p className="text-[12px] text-white/45 mt-1">
                  JPG, PNG ou WebP • Rosto bem iluminado e de frente
                </p>
              </div>
              <span className="mt-1 h-9 px-5 rounded-full border border-white/25 bg-white/10 text-[11px] uppercase tracking-[0.2em] text-white inline-flex items-center">
                Selecionar Arquivo
              </span>
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileUpload}
          className="hidden"
        />

        {/* Error Feedback */}
        {errorMsg && (
          <div className="mt-4 rounded-[14px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-[12.5px] text-red-300 leading-relaxed">
            {errorMsg}
          </div>
        )}

        {/* Action Buttons */}
        <div className="mt-5 flex items-center gap-2.5">
          {!processing && selfiePreviewUrl && errorMsg ? (
            <button
              type="button"
              onClick={handleRetake}
              className="w-full h-12 rounded-[14px] bg-white text-black text-[12px] font-medium uppercase tracking-[0.2em] flex items-center justify-center gap-2 hover:bg-white/90 transition-all cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Tentar Novamente</span>
            </button>
          ) : !processing && activeTab === 'camera' && !cameraError ? (
            <button
              type="button"
              disabled={!cameraReady}
              onClick={handleCaptureSelfie}
              className="w-full h-12 rounded-[14px] bg-white text-black text-[12px] font-medium uppercase tracking-[0.2em] flex items-center justify-center gap-2 hover:bg-white/90 disabled:opacity-40 transition-all cursor-pointer"
            >
              <ScanFace className="w-4 h-4" />
              <span>Capturar Selfie e Buscar</span>
            </button>
          ) : !processing && activeTab === 'upload' && !selfiePreviewUrl ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-12 rounded-[14px] bg-white text-black text-[12px] font-medium uppercase tracking-[0.2em] flex items-center justify-center gap-2 hover:bg-white/90 transition-all cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Selecionar Foto do Rosto</span>
            </button>
          ) : null}
        </div>

        {/* Privacy Note */}
        <div className="mt-4 pt-3.5 border-t border-white/10 flex items-center justify-center gap-2 text-[11px] text-white/45 text-center">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-white/60" />
          <span>
            Sua selfie é analisada apenas no seu navegador e descartada imediatamente.
          </span>
          {photos.every((p) => p.hasFaceData) && photos.length > 0 && (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400/80" />
          )}
        </div>
      </div>
    </div>
  );
}
