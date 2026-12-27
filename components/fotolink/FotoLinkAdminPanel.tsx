'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Cpu,
  Edit3,
  HardDrive,
  ImagePlus,
  Images,
  Lock,
  Percent,
  Plus,
  RefreshCw,
  ScanFace,
  ShoppingBag,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  DiscountTier,
  FOTOLINK_CATEGORIES,
  FOTOLINK_PACK_FRAMES,
  PackFrameId,
  PublicEventSummary,
  PublicPhotoItem,
  formatBytes,
  formatCurrencyBRL,
  formatEventDateBR,
  normalizePackFrame,
  sanitizeAccessCode,
} from '@/lib/fotolink-types';
import { PACK_PHOTO_WINDOW_STYLE } from '@/components/fotolink/StickerPackEventCard';
import {
  WatermarkWorkerPool,
  decodePhotoOnceForPipeline,
  drawDecodedPhotoToCleanCanvas,
  finalizeCleanCanvasToPreviewBlob,
} from '@/lib/fotolink-watermark';
import {
  ensureFaceModelsLoaded,
  extractAllFaceDescriptors,
  getActiveFaceBackend,
} from '@/lib/fotolink-face';
import { playUiSoundEffect } from '@/lib/sound-effects';

export interface AdminStats {
  totalEvents: number;
  totalPhotos: number;
  totalSoldPhotos: number;
  totalRevenueBrl: number;
  totalStorageBytes: number;
}

interface FotoLinkAdminPanelProps {
  open: boolean;
  events: PublicEventSummary[];
  stats: AdminStats | null;
  onClose: () => void;
  onRefreshEvents: () => Promise<void>;
}

type AdminTab = 'list' | 'form' | 'photos' | 'orders';

export default function FotoLinkAdminPanel({
  open,
  events,
  stats,
  onClose,
  onRefreshEvents,
}: FotoLinkAdminPanelProps) {
  const [tab, setTab] = useState<AdminTab>('list');
  const [editingEvent, setEditingEvent] = useState<PublicEventSummary | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Create/Edit form state
  const [name, setName] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<string>(FOTOLINK_CATEGORIES[0]);
  const [pricePerPhoto, setPricePerPhoto] = useState('15.00');
  const [isFullyFree, setIsFullyFree] = useState(false);
  const [freePhotosAvailable, setFreePhotosAvailable] = useState('0');
  const [discountTiers, setDiscountTiers] = useState<DiscountTier[]>([
    { id: 'default-tier-1', minPhotos: 5, discountPercent: 25 },
  ]);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [packFrame, setPackFrame] = useState<PackFrameId>('pack1');
  const [isPrivate, setIsPrivate] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [missingPackFrames, setMissingPackFrames] = useState<Record<string, boolean>>({});

  // Photos manager state
  const [managingEvent, setManagingEvent] = useState<PublicEventSummary | null>(null);
  const [eventPhotos, setEventPhotos] = useState<PublicPhotoItem[]>([]);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [uploadBehavior, setUploadBehavior] = useState<'skip' | 'overwrite'>('skip');
  const [detectFacesOnUpload, setDetectFacesOnUpload] = useState(true);
  const [uploadConcurrency, setUploadConcurrency] = useState<2 | 4 | 6>(4);
  const [adminOrders, setAdminOrders] = useState<any[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [failedUploads, setFailedUploads] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{
    active: boolean;
    processed: number;
    current: number;
    total: number;
    currentFile: string;
    stage: string;
    backendLabel?: string;
    photosPerMin?: number;
  }>({
    active: false,
    processed: 0,
    current: 0,
    total: 0,
    currentFile: '',
    stage: '',
  });

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const photosInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (coverPreviewUrl && coverPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(coverPreviewUrl);
      }
    };
  }, [coverPreviewUrl]);

  if (!open) return null;

  const notify = (type: 'ok' | 'error', text: string) => {
    setFeedbackMsg({ type, text });
  };

  const openCreateForm = () => {
    setEditingEvent(null);
    setName('');
    setDate(new Date().toISOString().slice(0, 10));
    setCategory(FOTOLINK_CATEGORIES[0]);
    setPricePerPhoto('15.00');
    setIsFullyFree(false);
    setFreePhotosAvailable('0');
    setDiscountTiers([{ id: `tier_${Date.now()}`, minPhotos: 5, discountPercent: 25 }]);
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setPackFrame('pack1');
    setIsPrivate(false);
    setAccessCode('');
    setFeedbackMsg(null);
    setTab('form');
  };

  const openEditForm = (ev: PublicEventSummary) => {
    setEditingEvent(ev);
    setName(ev.name);
    setDate(ev.date);
    setCategory(ev.category);
    setPricePerPhoto(ev.pricePerPhoto.toFixed(2));
    setIsFullyFree(Boolean(ev.isFullyFree));
    setFreePhotosAvailable(String(ev.freePhotosAvailable || 0));
    setDiscountTiers(
      ev.discountTiers.length > 0 ? ev.discountTiers.map((t) => ({ ...t })) : []
    );
    setCoverFile(null);
    setCoverPreviewUrl(ev.coverUrl);
    setPackFrame(normalizePackFrame(ev.packFrame));
    setIsPrivate(Boolean(ev.isPrivate));
    setAccessCode(ev.accessCode || '');
    setFeedbackMsg(null);
    setTab('form');
  };

  const generateRandomPin = () => {
    const num = Math.floor(10000 + Math.random() * 90000);
    setAccessCode(String(num));
    playUiSoundEffect('feedback-step');
  };

  const loadAdminOrders = async () => {
    setTab('orders');
    setLoadingOrders(true);
    setFeedbackMsg(null);
    try {
      const res = await fetch('/api/fotolink/admin/orders', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.orders)) {
        setAdminOrders(data.orders);
      }
    } catch {
      notify('error', 'Erro ao carregar extrato de pedidos.');
    } finally {
      setLoadingOrders(false);
    }
  };

  const loadEventPhotos = async (ev: PublicEventSummary) => {
    setManagingEvent(ev);
    setTab('photos');
    setLoadingPhotos(true);
    setFeedbackMsg(null);
    try {
      const res = await fetch(`/api/fotolink/events/${encodeURIComponent(ev.id)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.photos)) {
        setEventPhotos(data.photos);
        if (data.event) setManagingEvent(data.event);
      }
    } catch {
      notify('error', 'Erro ao carregar fotos do evento.');
    } finally {
      setLoadingPhotos(false);
    }
  };

  const handleCoverPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (coverPreviewUrl && coverPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(coverPreviewUrl);
    }
    setCoverFile(file);
    setCoverPreviewUrl(URL.createObjectURL(file));
  };

  const addDiscountTier = () => {
    const highestMin = discountTiers.reduce((m, t) => Math.max(m, t.minPhotos), 0);
    const highestPct = discountTiers.reduce((m, t) => Math.max(m, t.discountPercent), 15);
    setDiscountTiers((prev) => [
      ...prev,
      {
        id: `tier_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        minPhotos: Math.max(2, highestMin + 5),
        discountPercent: Math.min(80, highestPct + 10),
      },
    ]);
  };

  const updateDiscountTier = (
    id: string,
    field: 'minPhotos' | 'discountPercent',
    rawValue: string
  ) => {
    const num = Number(rawValue);
    setDiscountTiers((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, [field]: Number.isFinite(num) ? num : 0 } : t
      )
    );
  };

  const removeDiscountTier = (id: string) => {
    setDiscountTiers((prev) => prev.filter((t) => t.id !== id));
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackMsg(null);

    if (!name.trim()) {
      notify('error', 'Informe o nome do evento.');
      return;
    }

    const cleanPin = isPrivate ? sanitizeAccessCode(accessCode) : null;
    if (isPrivate && !cleanPin) {
      notify('error', 'Para evento privado, informe uma senha numérica de exatamente 5 dígitos.');
      return;
    }

    setBusyAction('save');
    try {
      const formData = new FormData();
      formData.append('name', name.trim());
      formData.append('date', date);
      formData.append('category', category.trim() || 'Eventos');
      formData.append('pricePerPhoto', String(Number(pricePerPhoto.replace(',', '.')) || 0));
      formData.append('isFullyFree', isFullyFree ? 'true' : 'false');
      formData.append('freePhotosAvailable', String(Number(freePhotosAvailable) || 0));
      formData.append('packFrame', packFrame);
      formData.append('isPrivate', isPrivate ? 'true' : 'false');
      formData.append('accessCode', cleanPin || '');
      formData.append(
        'discountTiers',
        JSON.stringify(
          discountTiers.filter((t) => t.minPhotos >= 2 && t.discountPercent > 0)
        )
      );
      if (coverFile) {
        let coverToUpload: Blob | File = coverFile;
        let coverUploadName = coverFile.name;
        // Always optimize cover photo right on upload (max 900px WebP ~45-100 KB for instant loading)
        try {
          const bmp = await createImageBitmap(coverFile);
          const maxDim = 900;
          const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(bmp.width * scale));
          canvas.height = Math.max(1, Math.round(bmp.height * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);

            // Prefer WebP (smaller & crisper), fallback to JPEG if browser cannot encode WebP
            let optimized = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob(resolve, 'image/webp', 0.82)
            );
            let ext = '.webp';
            if (!optimized || optimized.size === 0 || optimized.type !== 'image/webp') {
              optimized = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, 'image/jpeg', 0.82)
              );
              ext = '.jpg';
            }

            if (optimized && optimized.size > 0 && optimized.size < coverFile.size) {
              coverToUpload = optimized;
              coverUploadName = coverFile.name.replace(/\.[^.]+$/, '') + ext;
            }
          }
          bmp.close();
        } catch {
          // Server-side optimizer will still compress the cover as fallback
        }
        formData.append('cover', coverToUpload, coverUploadName);
      }

      const url = editingEvent
        ? `/api/fotolink/admin/events/${encodeURIComponent(editingEvent.id)}`
        : '/api/fotolink/admin/events';
      const method = editingEvent ? 'PATCH' : 'POST';

      const res = await fetch(url, { method, body: formData });
      const data = await res.json();

      if (!res.ok) {
        notify('error', data?.error || 'Não foi possível salvar o evento.');
        return;
      }

      playUiSoundEffect('accordion-open');
      await onRefreshEvents();

      if (!editingEvent && data?.event) {
        // Immediately open the photo uploader for the newly created event
        notify('ok', 'Evento criado! Agora você já pode enviar as fotos em 2 vias.');
        await loadEventPhotos(data.event);
      } else {
        notify('ok', 'Evento atualizado com sucesso.');
        setTab('list');
      }
    } catch {
      notify('error', 'Erro de rede ao salvar evento.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteEvent = async (eventId: string) => {
    setBusyAction(`delete-${eventId}`);
    setFeedbackMsg(null);
    try {
      const res = await fetch(`/api/fotolink/admin/events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify('error', data?.error || 'Erro ao apagar evento.');
        return;
      }
      playUiSoundEffect('accordion-close');
      setConfirmDeleteId(null);
      await onRefreshEvents();
      notify('ok', 'Evento e arquivos originais/prévias apagados. Memória liberada.');
    } catch {
      notify('error', 'Erro de conexão ao apagar evento.');
    } finally {
      setBusyAction(null);
    }
  };

  /**
   * Uploads one already-prepared photo pair (original + watermarked preview + optional face descriptors)
   * directly to Firebase Storage Signed URLs (or local API fallback) with 1 automatic retry.
   */
  const uploadPreparedPhotoPair = async (
    eventId: string,
    item: {
      originalFile: File;
      previewBlob: Blob;
      width: number;
      height: number;
      faceDescriptors: number[][] | null;
    }
  ): Promise<PublicPhotoItem | null> => {
    const attemptUpload = async (): Promise<PublicPhotoItem | null> => {
      let uploadRes: Response | null = null;
      const prepRes = await fetch(
        `/api/fotolink/admin/events/${encodeURIComponent(eventId)}/photos/upload-url`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originalName: item.originalFile.name,
            originalMimeType: item.originalFile.type || 'image/jpeg',
          }),
        }
      );

      const prepData = prepRes.ok ? await prepRes.json().catch(() => null) : null;

      if (
        prepData?.mode === 'firebase' &&
        prepData.originalUploadUrl &&
        prepData.previewUploadUrl
      ) {
        const [origPut, prevPut] = await Promise.all([
          fetch(prepData.originalUploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': prepData.originalContentType || 'image/jpeg' },
            body: item.originalFile,
          }),
          fetch(prepData.previewUploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': prepData.previewContentType || 'image/jpeg' },
            body: item.previewBlob,
          }),
        ]);

        if (origPut.ok && prevPut.ok) {
          uploadRes = await fetch(
            `/api/fotolink/admin/events/${encodeURIComponent(eventId)}/photos`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                photoId: prepData.photoId,
                originalName: item.originalFile.name,
                originalFileName: prepData.originalFileName,
                previewFileName: prepData.previewFileName,
                width: item.width,
                height: item.height,
                originalSizeBytes: item.originalFile.size,
                previewSizeBytes: item.previewBlob.size,
                ...(item.faceDescriptors !== null
                  ? { faceDescriptors: item.faceDescriptors }
                  : {}),
              }),
            }
          );
        }
      } else {
        const formData = new FormData();
        formData.append('original', item.originalFile, item.originalFile.name);
        formData.append('preview', item.previewBlob, `preview_${item.originalFile.name}.jpg`);
        formData.append('originalName', item.originalFile.name);
        formData.append('width', String(item.width));
        formData.append('height', String(item.height));
        if (item.faceDescriptors !== null) {
          formData.append('faceDescriptors', JSON.stringify(item.faceDescriptors));
        }

        uploadRes = await fetch(
          `/api/fotolink/admin/events/${encodeURIComponent(eventId)}/photos`,
          {
            method: 'POST',
            body: formData,
          }
        );
      }

      if (uploadRes && uploadRes.ok) {
        const data = await uploadRes.json().catch(() => null);
        return data?.photo || null;
      }
      return null;
    };

    try {
      const first = await attemptUpload();
      if (first) return first;
      // 1 automatic retry for transient network hiccups
      return await attemptUpload();
    } catch {
      try {
        return await attemptUpload();
      } catch {
        return null;
      }
    }
  };

  /**
   * TURBO PRODUCER -> CONSUMER PIPELINE:
   * - Single hardware-accelerated decode per photo (createImageBitmap)
   * - GPU WebGL face detection on the clean 960px canvas BEFORE watermarking the same canvas
   * - Multi-core OffscreenCanvas Web Workers when running in Express mode (no face scan during upload)
   * - RAM buffer (up to 2x concurrency) feeding 2/4/6 parallel direct Firebase Storage uploads
   */
  const handleBatchPhotoUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !managingEvent) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    let filesToProcess = files;
    if (uploadBehavior === 'skip') {
      const existingNames = new Set(eventPhotos.map((p) => p.originalName));
      filesToProcess = files.filter((f) => !existingNames.has(f.name));

      if (filesToProcess.length === 0) {
        notify(
          'ok',
          'Todas as fotos selecionadas já foram enviadas. Foram ignoradas (Pular ativado).'
        );
        return;
      }
    }

    const eventId = managingEvent.id;
    const addWatermark = !managingEvent.isFullyFree;
    const total = filesToProcess.length;
    const concurrency = uploadConcurrency;
    const maxRamBuffer = concurrency * 2;
    const startTimeMs = Date.now();

    setFeedbackMsg(null);
    setFailedUploads([]);
    setUploadProgress({
      active: true,
      processed: 0,
      current: 0,
      total,
      currentFile: filesToProcess[0].name,
      stage: detectFacesOnUpload
        ? 'Ativando GPU (WebGL) e carregando IA facial...'
        : 'Iniciando núcleos paralelos de marca d’água...',
    });

    let faceModelsReady = false;
    if (detectFacesOnUpload) {
      try {
        await ensureFaceModelsLoaded();
        faceModelsReady = true;
      } catch {
        faceModelsReady = false;
      }
    }

    const backendLabel = faceModelsReady
      ? `${getActiveFaceBackend()} + ${concurrency}x Uploads`
      : `Multi-Core CPU + ${concurrency}x Uploads`;

    type PreparedUploadItem = {
      originalFile: File;
      previewBlob: Blob;
      width: number;
      height: number;
      faceDescriptors: number[][] | null;
    };

    const readyQueue: PreparedUploadItem[] = [];
    let producerDone = false;
    let processedCount = 0;
    let uploadedCount = 0;
    let failedCount = 0;
    let lastFileName = filesToProcess[0].name;

    const queueResolvers: Array<() => void> = [];
    const spaceResolvers: Array<() => void> = [];

    const notifyQueue = () => {
      while (queueResolvers.length > 0) queueResolvers.shift()?.();
    };
    const notifySpace = () => {
      while (spaceResolvers.length > 0) spaceResolvers.shift()?.();
    };

    const updateProgressUI = (stage: string, fileName?: string) => {
      if (fileName) lastFileName = fileName;
      const elapsedMin = Math.max(0.05, (Date.now() - startTimeMs) / 60000);
      const completed = uploadedCount + failedCount;
      const speed = completed >= 2 ? Math.round(completed / elapsedMin) : undefined;
      setUploadProgress({
        active: true,
        processed: processedCount,
        current: completed,
        total,
        currentFile: lastFileName,
        stage,
        backendLabel,
        photosPerMin: speed,
      });
    };

    const enqueuePrepared = async (item: PreparedUploadItem) => {
      while (readyQueue.length >= maxRamBuffer) {
        await new Promise<void>((r) => spaceResolvers.push(r));
      }
      readyQueue.push(item);
      processedCount += 1;
      updateProgressUI(
        `Turbo ativo (${readyQueue.length} em RAM aguardando envio)...`,
        item.originalFile.name
      );
      notifyQueue();
    };

    const dequeuePrepared = async (): Promise<PreparedUploadItem | null> => {
      while (readyQueue.length === 0) {
        if (producerDone) return null;
        await new Promise<void>((r) => queueResolvers.push(r));
      }
      const next = readyQueue.shift()!;
      notifySpace();
      return next;
    };

    // CONSUMER POOL: N parallel direct cloud uploads running simultaneously
    const uploadWorkers = Array.from({ length: concurrency }, async () => {
      while (true) {
        const item = await dequeuePrepared();
        if (!item) break;

        const savedPhoto = await uploadPreparedPhotoPair(eventId, item);
        if (savedPhoto) {
          uploadedCount += 1;
          setEventPhotos((prev) => [...prev, savedPhoto]);
        } else {
          failedCount += 1;
          setFailedUploads((prev) => [...prev, item.originalFile.name]);
        }

        updateProgressUI(
          `Enviando ${concurrency} fotos em paralelo para a nuvem...`,
          item.originalFile.name
        );
      }
    });

    // PRODUCER STAGE: prepares photos ahead of the network using GPU + multi-core CPU + RAM buffer
    const runProducer = async () => {
      if (faceModelsReady) {
        // Single-decode GPU path: pre-decode up to 3 upcoming JPEGs in parallel via hardware createImageBitmap
        const reusableCanvas = document.createElement('canvas');
        const prefetchWindow = 3;
        const decodedPromises = new Map<
          number,
          Promise<{ source: ImageBitmap | HTMLImageElement; width: number; height: number }>
        >();

        const ensurePrefetch = (startIdx: number) => {
          for (
            let j = startIdx;
            j < Math.min(total, startIdx + prefetchWindow);
            j++
          ) {
            if (!decodedPromises.has(j)) {
              decodedPromises.set(j, decodePhotoOnceForPipeline(filesToProcess[j]));
            }
          }
        };

        ensurePrefetch(0);

        for (let i = 0; i < total; i++) {
          const file = filesToProcess[i];
          ensurePrefetch(i + 1);
          try {
            const decoded = await decodedPromises.get(i)!;
            decodedPromises.delete(i);

            // 1) Draw ONCE to clean 960px canvas (frees 24MP ImageBitmap immediately)
            const frame = drawDecodedPhotoToCleanCanvas(decoded, reusableCanvas);

            // 2) Run GPU WebGL face recognition directly on that clean 960px canvas (ZERO second decode!)
            let faceDescriptors: number[][] | null = null;
            try {
              faceDescriptors = await extractAllFaceDescriptors(frame.canvas);
            } catch {
              faceDescriptors = null;
            }

            // 3) Stamp GALANTIS watermark onto the exact same canvas & encode JPEG preview
            const previewBlob = await finalizeCleanCanvasToPreviewBlob(frame, addWatermark);

            await enqueuePrepared({
              originalFile: file,
              previewBlob,
              width: frame.width,
              height: frame.height,
              faceDescriptors,
            });
          } catch {
            decodedPromises.delete(i);
            failedCount += 1;
            processedCount += 1;
            setFailedUploads((prev) => [...prev, file.name]);
            updateProgressUI('Falha ao processar foto localmente...', file.name);
          }
        }
      } else {
        // Express Mode: 100% Multi-core OffscreenCanvas Worker Pool (no face scan during upload)
        const pool = new WatermarkWorkerPool(concurrency);
        let nextFileIdx = 0;

        try {
          const prepWorkers = Array.from({ length: pool.threadCount }, async () => {
            while (true) {
              const idx = nextFileIdx++;
              if (idx >= total) break;
              const file = filesToProcess[idx];
              try {
                const processed = await pool.process(file, addWatermark);
                await enqueuePrepared({
                  originalFile: processed.originalFile,
                  previewBlob: processed.previewBlob,
                  width: processed.width,
                  height: processed.height,
                  faceDescriptors: null,
                });
              } catch {
                failedCount += 1;
                processedCount += 1;
                setFailedUploads((prev) => [...prev, file.name]);
                updateProgressUI('Falha ao gerar prévia da foto...', file.name);
              }
            }
          });
          await Promise.all(prepWorkers);
        } finally {
          pool.dispose();
        }
      }

      producerDone = true;
      notifyQueue();
    };

    try {
      await Promise.all([runProducer(), ...uploadWorkers]);
    } finally {
      setUploadProgress({
        active: false,
        processed: 0,
        current: 0,
        total: 0,
        currentFile: '',
        stage: '',
      });

      if (photosInputRef.current) {
        photosInputRef.current.value = '';
      }
    }

    await onRefreshEvents();

    const elapsedSec = Math.max(1, Math.round((Date.now() - startTimeMs) / 1000));
    const speedNote =
      elapsedSec >= 60
        ? `${Math.floor(elapsedSec / 60)}m${elapsedSec % 60}s`
        : `${elapsedSec}s`;

    if (failedCount === 0) {
      playUiSoundEffect('accordion-open');
      notify(
        'ok',
        `${uploadedCount} ${uploadedCount === 1 ? 'foto enviada' : 'fotos enviadas'} em ${speedNote} (${backendLabel})${!faceModelsReady ? ' • Clique em "Indexar Rostos" se quiser ativar busca facial.' : '.'}`
      );
    } else {
      notify(
        'error',
        `${uploadedCount} enviadas e ${failedCount} falharam em ${speedNote}. Verifique a lista de falhas abaixo.`
      );
    }
  };

  /**
   * Turbo post-upload facial indexer:
   * Pre-fetches & decodes up to 4 previews ahead in parallel so the GPU never waits on network,
   * and fires Firestore PATCH saves concurrently in the background.
   */
  const handleIndexUnscannedPhotos = async () => {
    if (!managingEvent || uploadProgress.active) return;
    const pending = eventPhotos.filter((p) => !p.hasFaceData);
    if (pending.length === 0) {
      notify('ok', 'Todas as fotos deste evento já estão indexadas para busca facial.');
      return;
    }

    const eventId = managingEvent.id;
    const total = pending.length;
    const startTimeMs = Date.now();

    setFeedbackMsg(null);
    setUploadProgress({
      active: true,
      processed: 0,
      current: 0,
      total,
      currentFile: pending[0].originalName,
      stage: 'Ativando GPU (WebGL) e carregando IA facial...',
    });

    try {
      await ensureFaceModelsLoaded();
      const backendLabel = `${getActiveFaceBackend()} • Indexação Turbo`;

      let indexed = 0;
      let processed = 0;
      const prefetchWindow = 4;
      const bitmapPromises = new Map<number, Promise<ImageBitmap | null>>();

      const fetchPreviewBitmap = async (url: string): Promise<ImageBitmap | null> => {
        try {
          const res = await fetch(url);
          if (!res.ok) return null;
          const blob = await res.blob();
          if (typeof createImageBitmap === 'function') {
            return await createImageBitmap(blob);
          }
          return null;
        } catch {
          return null;
        }
      };

      const ensurePrefetch = (startIdx: number) => {
        for (let j = startIdx; j < Math.min(total, startIdx + prefetchWindow); j++) {
          if (!bitmapPromises.has(j)) {
            bitmapPromises.set(j, fetchPreviewBitmap(pending[j].previewUrl));
          }
        }
      };

      ensurePrefetch(0);
      const patchPromises: Promise<void>[] = [];

      for (let i = 0; i < total; i++) {
        const photo = pending[i];
        ensurePrefetch(i + 1);

        try {
          const bmp = await bitmapPromises.get(i);
          bitmapPromises.delete(i);

          let descriptors: number[][];
          if (bmp) {
            try {
              descriptors = await extractAllFaceDescriptors(bmp);
            } finally {
              bmp.close();
            }
          } else {
            descriptors = await extractAllFaceDescriptors(photo.previewUrl);
          }

          processed += 1;
          const elapsedMin = Math.max(0.05, (Date.now() - startTimeMs) / 60000);
          setUploadProgress({
            active: true,
            processed,
            current: indexed,
            total,
            currentFile: photo.originalName,
            stage: 'Detectando rostos na GPU e salvando em paralelo...',
            backendLabel,
            photosPerMin: processed >= 2 ? Math.round(processed / elapsedMin) : undefined,
          });

          const patchTask = fetch(
            `/api/fotolink/admin/events/${encodeURIComponent(eventId)}/photos`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                photoId: photo.id,
                faceDescriptors: descriptors,
              }),
            }
          )
            .then((res) => {
              if (res.ok) {
                indexed += 1;
                setEventPhotos((prev) =>
                  prev.map((p) => (p.id === photo.id ? { ...p, hasFaceData: true } : p))
                );
              }
            })
            .catch(() => {});

          patchPromises.push(patchTask);
          if (patchPromises.length >= 6) {
            await patchPromises.shift();
          }
        } catch {
          bitmapPromises.delete(i);
          processed += 1;
        }
      }

      await Promise.all(patchPromises);
      playUiSoundEffect('accordion-open');
      notify('ok', `${indexed} foto(s) indexada(s) em modo turbo (${getActiveFaceBackend()}).`);
    } catch {
      notify('error', 'Não foi possível carregar os modelos de reconhecimento facial.');
    } finally {
      setUploadProgress({
        active: false,
        processed: 0,
        current: 0,
        total: 0,
        currentFile: '',
        stage: '',
      });
    }
  };

  const handleDeleteSinglePhoto = async (photoId: string) => {
    if (!managingEvent) return;
    setBusyAction(`photo-${photoId}`);
    try {
      const res = await fetch(
        `/api/fotolink/admin/events/${encodeURIComponent(
          managingEvent.id
        )}/photos?photoId=${encodeURIComponent(photoId)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setEventPhotos((prev) => prev.filter((p) => p.id !== photoId));
        await onRefreshEvents();
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-lg flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl max-h-[92vh] rounded-[26px] border border-white/15 bg-[#09090b] text-white shadow-[0_32px_100px_rgba(0,0,0,0.95)] flex flex-col overflow-hidden select-text"
      >
        {/* Top Bar */}
        <div className="px-6 sm:px-8 py-5 border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div>
            <p className="text-[10px] uppercase tracking-[0.26em] text-white/45">
              Administração
            </p>
            <h2
              className="text-[26px] sm:text-[32px] leading-tight font-normal uppercase tracking-[0.12em]"
              style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
            >
              {tab === 'list' && 'Painel de Eventos'}
              {tab === 'form' && (editingEvent ? 'Editar Evento' : 'Novo Evento')}
              {tab === 'photos' && `Fotos • ${managingEvent?.name || ''}`}
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            {tab !== 'list' && (
              <button
                type="button"
                onClick={() => {
                  setTab('list');
                  setFeedbackMsg(null);
                }}
                className="h-10 px-4 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/12 text-[11.5px] uppercase tracking-[0.18em] text-white/85 transition-colors cursor-pointer"
              >
                Voltar
              </button>
            )}
            {tab === 'list' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadAdminOrders}
                  className="h-10 px-4 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/12 text-[11.5px] uppercase tracking-[0.18em] text-white/85 transition-colors cursor-pointer flex items-center gap-2"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span className="hidden sm:inline">Extrato</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="h-10 px-4 sm:px-5 rounded-full bg-white text-black hover:bg-white/90 text-[11.5px] font-medium uppercase tracking-[0.18em] flex items-center gap-2 transition-all cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Criar Evento</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar painel admin"
              className="w-10 h-10 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/75 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 sm:px-8 py-6">
          {feedbackMsg && (
            <div
              className={`mb-5 rounded-[14px] px-4 py-3 text-[13px] border flex items-center justify-between gap-3 ${
                feedbackMsg.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-400/25 text-emerald-200'
                  : 'bg-red-500/10 border-red-400/25 text-red-200'
              }`}
            >
              <span>{feedbackMsg.text}</span>
              <button
                type="button"
                onClick={() => setFeedbackMsg(null)}
                className="text-white/60 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* TAB 1: EVENT LIST & STATS */}
          {tab === 'list' && (
            <div className="flex flex-col gap-6">
              {/* Metrics Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-[18px] border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between text-white/45 mb-2">
                    <span className="text-[10.5px] uppercase tracking-[0.18em]">Eventos</span>
                    <Calendar className="w-4 h-4" />
                  </div>
                  <p className="text-[24px] font-light text-white">
                    {stats?.totalEvents ?? events.length}
                  </p>
                  <p className="text-[11.5px] text-white/45 mt-0.5">
                    {stats?.totalPhotos ?? 0} fotos no total
                  </p>
                </div>

                <div className="rounded-[18px] border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between text-white/45 mb-2">
                    <span className="text-[10.5px] uppercase tracking-[0.18em]">Vendidas</span>
                    <ShoppingBag className="w-4 h-4" />
                  </div>
                  <p className="text-[24px] font-light text-white">
                    {stats?.totalSoldPhotos ?? 0}
                  </p>
                  <p className="text-[11.5px] text-white/45 mt-0.5">fotos liberadas</p>
                </div>

                <div className="rounded-[18px] border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between text-white/45 mb-2">
                    <span className="text-[10.5px] uppercase tracking-[0.18em]">Faturamento</span>
                    <Percent className="w-4 h-4" />
                  </div>
                  <p className="text-[22px] sm:text-[24px] font-light text-white">
                    {formatCurrencyBRL(stats?.totalRevenueBrl ?? 0)}
                  </p>
                  <p className="text-[11.5px] text-white/45 mt-0.5">pedidos pagos</p>
                </div>

                <div className="rounded-[18px] border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between text-white/45 mb-2">
                    <span className="text-[10.5px] uppercase tracking-[0.18em]">Disco</span>
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <p className="text-[24px] font-light text-white">
                    {formatBytes(stats?.totalStorageBytes ?? 0)}
                  </p>
                  <p className="text-[11.5px] text-white/45 mt-0.5">originais + prévias</p>
                </div>
              </div>

              {/* Events Management List */}
              {events.length === 0 ? (
                <div className="rounded-[20px] border border-dashed border-white/15 bg-white/[0.02] py-14 px-6 text-center">
                  <p
                    className="text-[24px] text-white/85 mb-2"
                    style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                  >
                    Nenhum evento criado ainda
                  </p>
                  <p className="text-[13px] text-white/45 mb-6 max-w-md mx-auto">
                    Crie seu primeiro evento definindo capa, valor por foto e faixas de desconto
                    progressivo.
                  </p>
                  <button
                    type="button"
                    onClick={openCreateForm}
                    className="h-11 px-6 rounded-full bg-white text-black text-[12px] font-medium uppercase tracking-[0.2em] hover:bg-white/90 transition-all cursor-pointer inline-flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Criar Primeiro Evento</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-[18px] border border-white/10 bg-white/[0.03] hover:bg-white/[0.05] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-colors"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-16 h-20 rounded-[10px] overflow-hidden bg-white/5 border border-white/10 shrink-0">
                          {ev.coverUrl ? (
                            <img
                              src={ev.coverUrl}
                              alt={ev.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-white/25">
                              <Images className="w-5 h-5" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="text-[10px] uppercase tracking-[0.2em] px-2.5 py-0.5 rounded-full border border-white/15 text-white/65">
                              {ev.category}
                            </span>
                            <span className="text-[10px] uppercase tracking-[0.16em] px-2 py-0.5 rounded-full bg-sky-500/12 border border-sky-400/25 text-sky-200/85">
                              {FOTOLINK_PACK_FRAMES.find(
                                (f) => f.id === normalizePackFrame(ev.packFrame)
                              )?.label || 'Pack 1'}
                            </span>
                            {ev.isPrivate && (
                              <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.14em] px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-200">
                                <Lock className="w-2.5 h-2.5" />
                                <span>Privado • {ev.accessCode || '•••••'}</span>
                              </span>
                            )}
                            <span className="text-[11.5px] text-white/45">
                              {formatEventDateBR(ev.date)}
                            </span>
                          </div>
                          <h3
                            className="text-[21px] leading-snug text-white truncate"
                            style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                          >
                            {ev.name}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-white/55 mt-1">
                            <span>{ev.photoCount} fotos</span>
                            <span>{formatCurrencyBRL(ev.pricePerPhoto)} / foto</span>
                            <span>{ev.soldPhotosCount ?? 0} vendidas</span>
                            <span>{formatCurrencyBRL(ev.revenueBrl ?? 0)}</span>
                            <span>{formatBytes(ev.storageBytes ?? 0)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => loadEventPhotos(ev)}
                          className="h-9 px-3.5 rounded-[10px] border border-white/20 bg-white/10 hover:bg-white/20 text-[11.5px] uppercase tracking-[0.14em] text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Fotos</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditForm(ev)}
                          className="h-9 px-3.5 rounded-[10px] border border-white/15 bg-white/[0.04] hover:bg-white/12 text-[11.5px] uppercase tracking-[0.14em] text-white/85 flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>

                        {confirmDeleteId === ev.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyAction === `delete-${ev.id}`}
                              onClick={() => handleDeleteEvent(ev.id)}
                              className="h-9 px-3 rounded-[10px] bg-red-600 hover:bg-red-500 text-white text-[11px] uppercase tracking-[0.14em] cursor-pointer"
                            >
                              {busyAction === `delete-${ev.id}` ? 'Apagando...' : 'Confirmar'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-9 px-2.5 rounded-[10px] border border-white/15 text-white/70 hover:text-white text-[11px] cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(ev.id)}
                            aria-label={`Apagar evento ${ev.name}`}
                            className="h-9 w-9 rounded-[10px] border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-red-300 flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CREATE / EDIT EVENT FORM */}
          {tab === 'form' && (
            <form onSubmit={handleSaveEvent} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Live Sticker Pack Preview + Cover Upload */}
              <div className="flex flex-col gap-2.5 items-center lg:items-start">
                <label className="text-[11px] uppercase tracking-[0.18em] text-white/55">
                  Capa no Pacote ({FOTOLINK_PACK_FRAMES.find((f) => f.id === packFrame)?.label})
                </label>
                <div
                  onClick={() => coverInputRef.current?.click()}
                  className="relative aspect-[1752/2336] w-full max-w-[260px] rounded-[20px] border border-dashed border-white/20 bg-white/[0.025] hover:bg-white/[0.05] overflow-hidden flex items-center justify-center cursor-pointer transition-colors group"
                >
                  {/* Photo seated inside the exact 850x1350 cutout */}
                  <div
                    className="absolute z-10 overflow-hidden bg-[#0a0a0e] flex items-center justify-center"
                    style={PACK_PHOTO_WINDOW_STYLE}
                  >
                    {coverPreviewUrl ? (
                      <img
                        src={coverPreviewUrl}
                        alt="Capa do evento"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 px-3 text-center text-white/50">
                        <ImagePlus className="w-6 h-6 stroke-[1.4]" />
                        <span className="text-[10px] uppercase tracking-[0.16em]">
                          Escolher Capa
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Selected packX.webp frame overlay */}
                  {!missingPackFrames[packFrame] && (
                    <img
                      src={`/fotolink/frames/${packFrame}.webp`}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      onError={() =>
                        setMissingPackFrames((prev) => ({ ...prev, [packFrame]: true }))
                      }
                      className="pointer-events-none relative z-20 w-full h-full object-contain select-none"
                    />
                  )}

                  {/* Hover overlay to replace cover */}
                  <div className="absolute inset-0 z-30 bg-black/55 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-2 transition-opacity">
                    <ImagePlus className="w-6 h-6 text-white" />
                    <span className="text-[11px] uppercase tracking-[0.18em]">
                      {coverPreviewUrl ? 'Trocar Capa' : 'Escolher Capa'}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-white/40 text-center lg:text-left max-w-[260px]">
                  Clique no pacote acima para escolher ou trocar a foto de capa.
                </p>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleCoverPick}
                  className="hidden"
                />
              </div>

              {/* Fields + Pricing + Discount Tiers */}
              <div className="lg:col-span-2 flex flex-col gap-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 flex flex-col gap-1.5">
                    <label className="text-[11px] uppercase tracking-[0.18em] text-white/55">
                      Nome do Evento
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Ex: Casamento Ana & Lucas"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="h-12 px-4 rounded-[14px] bg-white/[0.06] border border-white/15 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/55"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[11px] uppercase tracking-[0.18em] text-white/55">
                      Data do Evento
                    </label>
                    <input
                      type="date"
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      className="h-12 px-4 rounded-[14px] bg-white/[0.06] border border-white/15 text-[15px] text-white outline-none focus:border-white/55 [color-scheme:dark]"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[11px] uppercase tracking-[0.18em] text-white/55">
                      Categoria
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="h-12 px-4 rounded-[14px] bg-[#141418] border border-white/15 text-[15px] text-white outline-none focus:border-white/55"
                    >
                      {FOTOLINK_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2 flex flex-col gap-1.5">
                    <label className="text-[11px] uppercase tracking-[0.18em] text-white/55">
                      Valor Individual por Foto (R$)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.50"
                      required
                      value={pricePerPhoto}
                      onChange={(e) => setPricePerPhoto(e.target.value)}
                      className="h-12 px-4 rounded-[14px] bg-white/[0.06] border border-white/15 text-[15px] text-white outline-none focus:border-white/55"
                    />
                  </div>
                </div>

                {/* Visual do Pacote (pack1.png .. pack5.png) */}
                <div className="rounded-[18px] border border-white/12 bg-white/[0.03] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <div>
                      <h3 className="text-[12px] uppercase tracking-[0.2em] text-white/85 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-sky-300" />
                        <span>Visual do Pacote</span>
                      </h3>
                      <p className="text-[12px] text-white/45 mt-0.5">
                        Escolha qual moldura (pack1.png até pack5.png) será usada neste evento.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2.5">
                    {FOTOLINK_PACK_FRAMES.map((frame) => {
                      const active = packFrame === frame.id;
                      const thumbMissing = Boolean(missingPackFrames[frame.id]);
                      return (
                        <button
                          key={frame.id}
                          type="button"
                          onClick={() => {
                            setPackFrame(frame.id);
                            playUiSoundEffect('feedback-step');
                          }}
                          className={`group relative rounded-[14px] p-2 border transition-all flex flex-col items-center gap-1.5 cursor-pointer ${
                            active
                              ? 'border-white bg-white/12 shadow-[0_8px_24px_rgba(255,255,255,0.14)]'
                              : 'border-white/12 bg-black/35 hover:border-white/35 hover:bg-white/[0.06]'
                          }`}
                        >
                          <div className="relative w-full aspect-[1752/2336] rounded-[8px] overflow-hidden bg-black/50 flex items-center justify-center">
                            {!thumbMissing ? (
                              <img
                                src={frame.src}
                                alt={frame.label}
                                draggable={false}
                                onError={() =>
                                  setMissingPackFrames((prev) => ({
                                    ...prev,
                                    [frame.id]: true,
                                  }))
                                }
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <span className="text-[9.5px] uppercase tracking-[0.12em] text-white/35 text-center px-1">
                                {frame.id}.png
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-[10px] uppercase tracking-[0.14em] ${
                              active ? 'text-white font-semibold' : 'text-white/55'
                            }`}
                          >
                            {frame.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional 5-Digit Private Event Password */}
                <div className="rounded-[18px] border border-white/12 bg-white/[0.03] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="text-[12px] uppercase tracking-[0.2em] text-white/85 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-300" />
                        <span>Ensaio Privado (Senha de 5 dígitos)</span>
                      </h3>
                      <p className="text-[12px] text-white/45 mt-0.5">
                        Opcional: ative para exigir uma senha numérica de 5 dígitos antes de abrir as
                        fotos.
                      </p>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={isPrivate}
                      onClick={() => {
                        const next = !isPrivate;
                        setIsPrivate(next);
                        if (next && !sanitizeAccessCode(accessCode)) {
                          const num = Math.floor(10000 + Math.random() * 90000);
                          setAccessCode(String(num));
                        }
                        playUiSoundEffect('feedback-step');
                      }}
                      className={`relative w-12 h-7 rounded-full border transition-colors shrink-0 cursor-pointer ${
                        isPrivate
                          ? 'bg-white border-white'
                          : 'bg-white/10 border-white/20 hover:bg-white/15'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full transition-transform duration-200 ${
                          isPrivate
                            ? 'translate-x-[22px] bg-black'
                            : 'translate-x-[3px] bg-white/75'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Free Photos Option */}
                  <div className="flex flex-col gap-4 mt-6 p-4 rounded-[14px] border border-white/10 bg-white/[0.02]">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[12px] font-medium text-white mb-1 uppercase tracking-[0.1em]">Opções de Cortesia</h4>
                        <p className="text-[11px] text-white/50 leading-relaxed">
                          Configure fotos gratuitas. As fotos gratuitas são consumidas pelo primeiro cliente que finalizar o pedido.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="flex items-center gap-3 bg-white/5 rounded-xl p-3 border border-white/10">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isFullyFree}
                          onClick={() => setIsFullyFree(!isFullyFree)}
                          className={`relative w-11 h-6 rounded-full border transition-colors shrink-0 cursor-pointer ${
                            isFullyFree
                              ? 'bg-emerald-500 border-emerald-500'
                              : 'bg-white/10 border-white/20 hover:bg-white/15'
                          }`}
                        >
                          <span
                            className={`block w-4 h-4 rounded-full transition-transform duration-200 mt-0.5 ${
                              isFullyFree
                                ? 'translate-x-[22px] bg-white'
                                : 'translate-x-[3px] bg-white/75'
                            }`}
                          />
                        </button>
                        <span className="text-[11px] text-white uppercase tracking-[0.1em]">Todas gratuitas</span>
                      </div>

                      {!isFullyFree && (
                        <div className="flex items-center gap-3 bg-white/5 rounded-xl p-3 border border-white/10">
                          <div className="flex-1">
                            <span className="text-[10px] text-white/50 block mb-1 uppercase tracking-[0.1em]">Cota (Qtd. Limite)</span>
                            <input
                              type="number"
                              min="0"
                              value={freePhotosAvailable}
                              onChange={(e) => setFreePhotosAvailable(e.target.value)}
                              className="w-full bg-transparent text-white text-[14px] font-medium outline-none placeholder:text-white/20"
                              placeholder="0"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {isPrivate && (
                    <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center gap-3">
                      <div className="flex-1 min-w-[180px]">
                        <label className="block text-[10px] uppercase tracking-[0.18em] text-white/50 mb-1.5">
                          Senha de 5 Números
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={5}
                          placeholder="00000"
                          value={accessCode}
                          onChange={(e) =>
                            setAccessCode(e.target.value.replace(/\D/g, '').slice(0, 5))
                          }
                          className="w-full h-11 px-4 rounded-[12px] bg-black/55 border border-white/20 text-[18px] font-semibold tracking-[0.35em] text-white placeholder:text-white/25 outline-none focus:border-white/60"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={generateRandomPin}
                        className="mt-5 h-11 px-4 rounded-[12px] border border-white/20 bg-white/[0.06] hover:bg-white/15 text-[11px] uppercase tracking-[0.16em] text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Gerar</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Unlimited Progressive Discount Tiers */}
                <div className="rounded-[18px] border border-white/12 bg-white/[0.03] p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3 mb-3.5">
                    <div>
                      <h3 className="text-[12px] uppercase tracking-[0.2em] text-white/85">
                        Descontos Progressivos
                      </h3>
                      <p className="text-[12px] text-white/45 mt-0.5">
                        Ex: 25% de desconto a partir de 5 fotos. Adicione quantas regras quiser.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addDiscountTier}
                      className="h-9 px-3.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-[11px] uppercase tracking-[0.16em] text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Faixa</span>
                    </button>
                  </div>

                  {discountTiers.length === 0 ? (
                    <p className="text-[12.5px] text-white/40 py-2">
                      Sem desconto progressivo (preço fixo por foto).
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {discountTiers.map((tier) => (
                        <div
                          key={tier.id}
                          className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 rounded-[12px] border border-white/10 bg-black/40 p-2.5"
                        >
                          <span className="text-[12px] text-white/55 pl-1 shrink-0">
                            A partir de
                          </span>
                          <input
                            type="number"
                            min={2}
                            max={999}
                            value={tier.minPhotos}
                            onChange={(e) =>
                              updateDiscountTier(tier.id, 'minPhotos', e.target.value)
                            }
                            className="w-20 h-9 px-3 rounded-[9px] bg-white/[0.08] border border-white/15 text-[14px] text-white outline-none text-center"
                          />
                          <span className="text-[12px] text-white/55 shrink-0">fotos →</span>
                          <input
                            type="number"
                            min={1}
                            max={95}
                            value={tier.discountPercent}
                            onChange={(e) =>
                              updateDiscountTier(tier.id, 'discountPercent', e.target.value)
                            }
                            className="w-20 h-9 px-3 rounded-[9px] bg-white/[0.08] border border-white/15 text-[14px] text-white outline-none text-center"
                          />
                          <span className="text-[12px] text-white/55 shrink-0">% OFF</span>
                          <button
                            type="button"
                            onClick={() => removeDiscountTier(tier.id)}
                            aria-label="Remover faixa de desconto"
                            className="ml-auto w-8 h-8 rounded-[8px] border border-white/10 hover:bg-red-500/20 text-white/55 hover:text-red-300 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setTab('list')}
                    className="h-12 px-6 rounded-[14px] border border-white/15 text-[12px] uppercase tracking-[0.18em] text-white/75 hover:text-white hover:bg-white/5 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction === 'save'}
                    className="h-12 px-7 rounded-[14px] bg-white text-black font-medium text-[12.5px] uppercase tracking-[0.2em] hover:bg-white/90 disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {busyAction === 'save'
                        ? 'Salvando...'
                        : editingEvent
                          ? 'Salvar Alterações'
                          : 'Criar e Enviar Fotos'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* TAB 3: DUAL-COPY PHOTO UPLOAD & MANAGER */}
          {tab === 'photos' && managingEvent && (
            <div className="flex flex-col gap-6">

              {/* Turbo Upload Toolbar */}
              <div className="flex flex-col gap-3 bg-white/[0.04] rounded-2xl p-4 border border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-medium">
                      Duplicadas:
                    </span>
                    <button
                      type="button"
                      disabled={uploadProgress.active}
                      onClick={() => setUploadBehavior('skip')}
                      className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-[0.1em] transition-all cursor-pointer disabled:opacity-45 ${
                        uploadBehavior === 'skip'
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                          : 'bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      Pular Existentes
                    </button>

                    <button
                      type="button"
                      disabled={uploadProgress.active}
                      onClick={() => setUploadBehavior('overwrite')}
                      className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-[0.1em] transition-all cursor-pointer disabled:opacity-45 ${
                        uploadBehavior === 'overwrite'
                          ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                          : 'bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      Sobrescrever Tudo
                    </button>
                  </div>

                  {/* Concurrency / RAM & CPU parallelism selector */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-medium inline-flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5 text-amber-300" />
                      <span>Velocidade:</span>
                    </span>
                    {([2, 4, 6] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        disabled={uploadProgress.active}
                        onClick={() => setUploadConcurrency(level)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-[0.1em] transition-all cursor-pointer disabled:opacity-45 ${
                          uploadConcurrency === level
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-100'
                            : 'bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {level === 2 ? 'Normal 2x' : level === 4 ? 'Turbo 4x' : 'Máximo 6x'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Face AI mode toggle: GPU on upload vs Express upload (index later) */}
                <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] uppercase tracking-[0.14em] text-white/50 font-medium inline-flex items-center gap-1">
                      <Cpu className="w-3.5 h-3.5 text-emerald-300" />
                      <span>IA Facial:</span>
                    </span>
                    <button
                      type="button"
                      disabled={uploadProgress.active}
                      onClick={() => setDetectFacesOnUpload(true)}
                      className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-[0.1em] transition-all cursor-pointer disabled:opacity-45 ${
                        detectFacesOnUpload
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
                          : 'bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      Na Hora (GPU + Pipeline)
                    </button>
                    <button
                      type="button"
                      disabled={uploadProgress.active}
                      onClick={() => setDetectFacesOnUpload(false)}
                      className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-[0.1em] transition-all cursor-pointer disabled:opacity-45 ${
                        !detectFacesOnUpload
                          ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                          : 'bg-white/5 border-white/10 text-white/50 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      Envio Expresso (Indexar Depois)
                    </button>
                  </div>
                  <span className="text-[11px] text-white/45">
                    {detectFacesOnUpload
                      ? 'Decodificação única + GPU WebGL + uploads em paralelo.'
                      : 'Multi-Core Workers sem esperar IA: velocidade máxima de upload.'}
                  </span>
                </div>
              </div>

              {/* Upload Dropzone */}
              <div
                onClick={() => !uploadProgress.active && photosInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!uploadProgress.active) {
                    handleBatchPhotoUpload(e.dataTransfer.files);
                  }
                }}
                className={`rounded-[20px] border border-dashed p-7 sm:p-9 text-center transition-all ${
                  uploadProgress.active
                    ? 'border-white/30 bg-white/[0.04] cursor-wait'
                    : 'border-white/20 bg-white/[0.025] hover:bg-white/[0.05] hover:border-white/40 cursor-pointer'
                }`}
              >
                <input
                  ref={photosInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(e) => handleBatchPhotoUpload(e.target.files)}
                  className="hidden"
                />

                {uploadProgress.active ? (
                  <div className="max-w-lg mx-auto flex flex-col items-center gap-3">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {uploadProgress.backendLabel && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] uppercase tracking-[0.16em] text-emerald-200 font-semibold">
                          {uploadProgress.backendLabel}
                        </span>
                      )}
                      {typeof uploadProgress.photosPerMin === 'number' &&
                        uploadProgress.photosPerMin > 0 && (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-[10px] uppercase tracking-[0.16em] text-amber-200 font-semibold">
                            ~{uploadProgress.photosPerMin} fotos/min
                          </span>
                        )}
                    </div>

                    <p className="text-[12px] uppercase tracking-[0.22em] text-white/90">
                      Enviadas: {uploadProgress.current}/{uploadProgress.total} • Preparadas:{' '}
                      {uploadProgress.processed}/{uploadProgress.total} (
                      {Math.round(
                        (uploadProgress.current / Math.max(1, uploadProgress.total)) * 100
                      )}
                      %)
                    </p>

                    {/* Dual-layer progress bar: subtle translucent bar for prepared in RAM, solid white for uploaded */}
                    <div className="relative w-full h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 bg-sky-400/40 transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            (uploadProgress.processed / Math.max(1, uploadProgress.total)) * 100
                          )}%`,
                        }}
                      />
                      <div
                        className="relative h-full bg-white transition-all duration-300"
                        style={{
                          width: `${Math.round(
                            (uploadProgress.current / Math.max(1, uploadProgress.total)) * 100
                          )}%`,
                        }}
                      />
                    </div>

                    <p className="text-[12.5px] text-white/60 truncate max-w-full">
                      {uploadProgress.stage} ({uploadProgress.currentFile})
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2.5">
                    <div className="w-12 h-12 rounded-full border border-white/15 bg-white/5 flex items-center justify-center mb-1">
                      <Upload className="w-5 h-5 text-white/85" />
                    </div>
                    <p
                      className="text-[22px] text-white"
                      style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}
                    >
                      Arraste as fotos originais ou clique para selecionar
                    </p>
                    <p className="text-[12.5px] text-white/50 max-w-lg">
                      Modo Turbo ativo: processa em paralelo na GPU/CPU do seu PC com fila em RAM
                      e envia <strong className="text-white/80">{uploadConcurrency} fotos ao mesmo tempo</strong>{' '}
                      (Original + prévia GALANTIS).
                    </p>
                  </div>
                )}
              </div>

              {/* Failed Uploads Alert */}
              {failedUploads.length > 0 && (
                <div className="rounded-[16px] border border-red-500/25 bg-red-500/10 p-5 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[14px] text-red-300 font-medium flex items-center gap-2">
                      {failedUploads.length} {failedUploads.length === 1 ? 'arquivo falhou' : 'arquivos falharam'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setFailedUploads([])}
                      className="text-[11px] uppercase tracking-[0.1em] text-red-400 hover:text-red-200"
                    >
                      Dispensar
                    </button>
                  </div>
                  <div className="rounded-[10px] bg-black/40 p-3 max-h-40 overflow-y-auto text-[11px] text-red-200 font-mono flex flex-col gap-1 select-all">
                    {failedUploads.map((name, i) => (
                      <span key={i}>{name}</span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(failedUploads.join('\n'));
                      playUiSoundEffect('feedback-step');
                      notify('ok', 'Lista de erros copiada para a área de transferência.');
                    }}
                    className="self-start h-8 px-4 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 text-[11px] uppercase tracking-[0.1em] transition-colors"
                  >
                    Copiar Lista
                  </button>
                </div>
              )}

              {/* Uploaded Photos Grid */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <p className="text-[11.5px] uppercase tracking-[0.2em] text-white/60">
                    Fotos no Evento ({eventPhotos.length})
                  </p>
                  <div className="flex items-center gap-3">
                    {eventPhotos.some((p) => !p.hasFaceData) && (
                      <button
                        type="button"
                        disabled={uploadProgress.active}
                        onClick={handleIndexUnscannedPhotos}
                        className="h-8 px-3.5 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-[11px] uppercase tracking-[0.16em] text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <ScanFace className="w-3.5 h-3.5" />
                        <span>
                          Indexar Rostos ({eventPhotos.filter((p) => !p.hasFaceData).length})
                        </span>
                      </button>
                    )}
                    <p className="text-[11.5px] text-white/40">
                      Exibindo prévias GALANTIS
                    </p>
                  </div>
                </div>

                {loadingPhotos ? (
                  <div className="py-12 text-center text-[13px] text-white/45">
                    Carregando fotos...
                  </div>
                ) : eventPhotos.length === 0 ? (
                  <div className="py-12 text-center text-[13px] text-white/40 rounded-[16px] border border-white/10 bg-white/[0.02]">
                    Nenhuma foto enviada para este evento ainda.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {eventPhotos.map((photo) => (
                      <div
                        key={photo.id}
                        className="group relative aspect-[2/3] rounded-[12px] overflow-hidden border border-white/12 bg-black"
                      >
                        <img
                          src={photo.previewUrl}
                          alt={photo.originalName}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2">
                          <span className="text-[10.5px] text-white/75 truncate">
                            {photo.originalName}
                          </span>
                          <button
                            type="button"
                            disabled={busyAction === `photo-${photo.id}`}
                            onClick={() => handleDeleteSinglePhoto(photo.id)}
                            aria-label="Apagar foto"
                            className="w-7 h-7 rounded-full bg-black/70 border border-white/20 hover:bg-red-600 hover:border-red-500 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: ORDERS HISTORY (EXTRATO) */}
          {tab === 'orders' && (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-[18px] text-white" style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}>
                    Extrato de Pedidos
                  </h3>
                  <p className="text-[12px] text-white/50">
                    Histórico completo de compras e aquisições gratuitas.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadAdminOrders}
                  disabled={loadingOrders}
                  className="h-10 px-4 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/12 text-[11px] uppercase tracking-[0.18em] text-white flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
                  <span>Atualizar</span>
                </button>
              </div>

              {loadingOrders ? (
                <div className="py-20 text-center text-white/50 flex flex-col items-center gap-3">
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span className="text-[12px] uppercase tracking-[0.2em]">Buscando pedidos...</span>
                </div>
              ) : adminOrders.length === 0 ? (
                <div className="rounded-[20px] border border-dashed border-white/15 bg-white/[0.02] py-14 px-6 text-center">
                  <p className="text-[20px] text-white/85 mb-2" style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}>
                    Nenhum pedido encontrado
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {adminOrders.map((order) => {
                    const isExpanded = expandedOrderId === order.id;
                    return (
                      <div
                        key={order.id}
                        className="rounded-[16px] border border-white/10 bg-white/[0.03] overflow-hidden flex flex-col"
                      >
                        {/* Order Header */}
                        <div
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02] transition-colors"
                          onClick={() => setExpandedOrderId(isExpanded ? null : order.id)}
                        >
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center gap-2">
                              <span className={`text-[10px] uppercase tracking-[0.16em] px-2 py-0.5 rounded-full border ${order.status === 'paid' ? 'bg-emerald-500/10 border-emerald-400/20 text-emerald-300' : 'bg-amber-500/10 border-amber-400/20 text-amber-300'}`}>
                                {order.status === 'paid' ? 'Pago / Liberado' : 'Pendente'}
                              </span>
                              <span className="text-[12px] text-white/50">{formatEventDateBR(order.createdAt)}</span>
                              <span className="text-[10px] text-white/30 uppercase tracking-[0.1em]">#{order.id.slice(0, 8)}</span>
                            </div>
                            <h4 className="text-[15px] font-medium text-white truncate max-w-md">
                              {order.eventName}
                            </h4>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-white/60">
                              <span>{order.photoIds?.length || 0} fotos</span>
                              {order.freePhotosApplied > 0 && (
                                <span className="text-emerald-400/80">{order.freePhotosApplied} cortesia</span>
                              )}
                              <span>Telefone: {order.userPhone}</span>
                            </div>
                          </div>
                          <div className="flex flex-col sm:items-end gap-1">
                            <span className="text-[20px] text-white" style={{ fontFamily: 'var(--font-cormorant), Georgia, serif' }}>
                              {formatCurrencyBRL(order.total)}
                            </span>
                            <span className="text-[10px] uppercase tracking-[0.15em] text-white/40">
                              {order.total === 0
                                ? 'Cortesia / Grátis'
                                : order.externalPaymentId
                                ? `Pix Mercado Pago`
                                : order.paymentProvider === 'mercadopago'
                                ? 'Cartão / MP'
                                : order.paymentProvider}
                            </span>
                          </div>
                        </div>

                        {/* Order Expanded Details (Photos Preview) */}
                        {isExpanded && order.photoIds && order.photoIds.length > 0 && (
                          <div className="px-4 pb-4 pt-1 border-t border-white/5">
                            <div className="flex items-center justify-between gap-3 mb-3 mt-2">
                              <p className="text-[10px] uppercase tracking-[0.18em] text-white/40">
                                Fotos Adquiridas ({order.photoIds.length})
                              </p>
                              {order.photoNames && order.photoNames.length > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const searchString = order.photoNames.join(' OR ');
                                    navigator.clipboard.writeText(searchString);
                                    playUiSoundEffect('feedback-step');
                                    notify('ok', 'Nomes copiados! Cole na pesquisa da pasta no Windows (ex: DSC_01 OR DSC_02).');
                                  }}
                                  className="h-7 px-3 rounded-md bg-white/10 hover:bg-white/20 text-[10px] uppercase tracking-[0.15em] text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <span>Copiar p/ Busca do Windows</span>
                                </button>
                              )}
                            </div>

                            {order.photoNames && order.photoNames.length > 0 && (
                              <div className="mb-3 px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-[11px] text-white/60 font-mono break-all max-h-24 overflow-y-auto select-all">
                                {order.photoNames.join(' OR ')}
                              </div>
                            )}

                            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                              {order.photoIds.map((pid: string, idx: number) => (
                                <div key={pid} className="group relative aspect-square rounded-[8px] overflow-hidden bg-black/50 border border-white/10">
                                  <img
                                    src={`/api/fotolink/media/preview/${encodeURIComponent(order.eventId)}/${encodeURIComponent(pid)}`}
                                    alt="Preview"
                                    className="w-full h-full object-cover opacity-80 group-hover:opacity-100 transition-opacity"
                                    loading="lazy"
                                  />
                                  {order.photoNames && (
                                    <div className="absolute inset-x-0 bottom-0 p-1 bg-gradient-to-t from-black/80 to-transparent">
                                      <p className="text-[8px] text-white/80 truncate text-center">
                                        {order.photoNames[idx]}
                                      </p>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
