import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  X,
  ScanLine,
  Upload,
  FileImage,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Trash2,
  ArrowLeft,
  Filter,
  Sparkles,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Info,
  MousePointer2,
  Wand2,
  Copy,
  Hand,
  Search,
  Building2,
  ChevronDown
} from 'lucide-react';
import { SparePartItem, normalizeProductKey } from '../data/initialData';
import {
  BulkBatchDefaults,
  BulkDraftRow,
  BulkPricingContext,
  isAutoDetectCategoryMode
} from '../utils/bulkProductEngine';
import {
  ClientScanErrorKind,
  ColumnRegionNormalized,
  ExtractedInvoiceLine,
  InvoiceColumnSelection,
  InvoiceCurrency,
  InvoiceMatchStatus,
  MAX_INVOICE_SCAN_RETRIES,
  ResizeHandle,
  ReviewedInvoiceRow,
  applyRegionMove,
  applyRegionResize,
  buildBulkDraftRowsFromInvoice,
  buildReviewedInvoiceRows,
  classifyClientScanResponseError,
  clientPointToNormalized,
  computeRateLimitRetryDelayMs,
  evaluateReviewedInvoiceRows,
  rectFromDragPoints,
  searchNajiCatalogAutocomplete
} from '../utils/invoiceScannerEngine';
import { GoogleSheetsService } from '../services/googleSheetsService';
import { sound } from '../services/soundService';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface QueuedInvoicePage {
  fileId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  sourceBlob: Blob;
  status: 'pending' | 'scanning' | 'done' | 'error';
  errorMessage?: string;
  extractedCount: number;
  columnSelection: InvoiceColumnSelection;
}

interface InvoiceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  parts: SparePartItem[];
  categories: string[];
  availableCompanies?: string[];
  defaults: BulkBatchDefaults;
  existingDraftRows: BulkDraftRow[];
  pricingCtx: BulkPricingContext;
  onImportRows: (rows: BulkDraftRow[], skippedCount: number, duplicateCount: number) => void;
}

type ColumnDrawTool = 'name' | 'price' | 'pan';

interface PointerDragState {
  mode: 'draw' | 'move' | 'resize';
  target: 'name' | 'price';
  handle?: ResizeHandle;
  startNormX: number;
  startNormY: number;
  initialRect: ColumnRegionNormalized;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const RESIZE_HANDLES: { handle: ResizeHandle; cursor: string; posClass: string }[] = [
  { handle: 'nw', cursor: 'nwse-resize', posClass: '-top-1.5 -left-1.5' },
  { handle: 'n', cursor: 'ns-resize', posClass: '-top-1.5 left-1/2 -translate-x-1/2' },
  { handle: 'ne', cursor: 'nesw-resize', posClass: '-top-1.5 -right-1.5' },
  { handle: 'e', cursor: 'ew-resize', posClass: 'top-1/2 -translate-y-1/2 -right-1.5' },
  { handle: 'se', cursor: 'nwse-resize', posClass: '-bottom-1.5 -right-1.5' },
  { handle: 's', cursor: 'ns-resize', posClass: '-bottom-1.5 left-1/2 -translate-x-1/2' },
  { handle: 'sw', cursor: 'nesw-resize', posClass: '-bottom-1.5 -left-1.5' },
  { handle: 'w', cursor: 'ew-resize', posClass: 'top-1/2 -translate-y-1/2 -left-1.5' }
];

function resolveMimeType(file: File): string {
  const raw = (file.type || '').toLowerCase();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_MIME_TYPES.has(raw)) return raw;
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return raw;
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read uploaded invoice file.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode invoice image for column crop.'));
    img.src = src;
  });
}

/**
 * Rasterizes a PDF invoice into crisp per-page PNG blobs in memory so green/blue column boxes
 * work identically across PDFs and photos with full zoom/pan/touch support.
 */
async function rasterizePdfFileToPages(file: File): Promise<{ pageName: string; blob: Blob }[]> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, 25);
  const pages: { pageName: string; blob: Blob }[] = [];

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Failed to render PDF page ${p}.`))),
        'image/png'
      );
    });
    const baseName = file.name.replace(/\.pdf$/i, '');
    pages.push({
      pageName: pdf.numPages > 1 ? `${baseName} (Page ${p}/${pdf.numPages})` : file.name,
      blob
    });
  }

  return pages;
}

/**
 * Crops ONLY the selected Product Name and Unit Price regions and places them side-by-side
 * preserving exact relative Y alignment so distracting Qty/Total/Header columns are excluded.
 */
async function buildAlignedColumnsBase64(
  previewUrl: string,
  nameRegion: ColumnRegionNormalized,
  priceRegion: ColumnRegionNormalized
): Promise<{ base64Data: string; mimeType: string }> {
  const img = await loadImageElement(previewUrl);
  const natW = Math.max(1, img.naturalWidth);
  const natH = Math.max(1, img.naturalHeight);

  const yMin = Math.min(nameRegion.y, priceRegion.y);
  const yMax = Math.max(nameRegion.y + nameRegion.height, priceRegion.y + priceRegion.height);
  const sharedH = Math.max(20, Math.round((yMax - yMin) * natH));

  const nameX = Math.max(0, Math.round(nameRegion.x * natW));
  const nameY = Math.max(0, Math.round(nameRegion.y * natH));
  const nameW = Math.max(20, Math.min(natW - nameX, Math.round(nameRegion.width * natW)));
  const nameH = Math.max(20, Math.min(natH - nameY, Math.round(nameRegion.height * natH)));

  const priceX = Math.max(0, Math.round(priceRegion.x * natW));
  const priceY = Math.max(0, Math.round(priceRegion.y * natH));
  const priceW = Math.max(20, Math.min(natW - priceX, Math.round(priceRegion.width * natW)));
  const priceH = Math.max(20, Math.min(natH - priceY, Math.round(priceRegion.height * natH)));

  const dividerW = 14;
  const headerH = 26;
  const totalW = nameW + dividerW + priceW;
  const totalH = sharedH + headerH;

  const canvas = document.createElement('canvas');
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // Preserve original pixel sharpness when copying selected Product Name and Unit Price regions
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Dark crisp background & header bar to clearly separate columns horizontally
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = '#064e3b';
  ctx.fillRect(0, 0, nameW, headerH);
  ctx.fillStyle = '#0c4a6e';
  ctx.fillRect(nameW + dividerW, 0, priceW, headerH);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('PRODUCT NAME COLUMN', 8, 17);
  ctx.fillText('UNIT PRICE COLUMN', nameW + dividerW + 8, 17);

  // Place both columns using identical top offset relative to shared yMin so row Y matches pixel-for-pixel
  const nameDestY = headerH + Math.round((nameRegion.y - yMin) * natH);
  const priceDestY = headerH + Math.round((priceRegion.y - yMin) * natH);

  ctx.drawImage(img, nameX, nameY, nameW, nameH, 0, nameDestY, nameW, nameH);
  ctx.drawImage(img, priceX, priceY, priceW, priceH, nameW + dividerW, priceDestY, priceW, priceH);

  // Subtle horizontal alignment grid every 40px to aid multi-row visual tracking across divider
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(nameW + Math.floor(dividerW / 2), headerH);
  ctx.lineTo(nameW + Math.floor(dividerW / 2), totalH);
  ctx.stroke();

  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return {
    base64Data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    mimeType: 'image/png'
  };
}

export const InvoiceScannerModal: React.FC<InvoiceScannerModalProps> = ({
  isOpen,
  onClose,
  parts,
  categories,
  availableCompanies = [],
  defaults,
  existingDraftRows,
  pricingCtx,
  onImportRows
}) => {
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [queuedPages, setQueuedPages] = useState<QueuedInvoicePage[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [isDraggingOverDrop, setIsDraggingOverDrop] = useState<boolean>(false);
  const [isPreparingFiles, setIsPreparingFiles] = useState<boolean>(false);

  // Interactive visual column selection tool & pointer drag state
  const [activeTool, setActiveTool] = useState<ColumnDrawTool>('name');
  const [pointerDrag, setPointerDrag] = useState<PointerDragState | null>(null);
  const [isDetectingColumns, setIsDetectingColumns] = useState<boolean>(false);
  const [pageDimensions, setPageDimensions] = useState<{ w: number; h: number }>({ w: 800, h: 1000 });

  // Strict explicit currency selection: AED — Dirham, RMB/CNY — Yuan, or USD — US Dollar (never guessed!)
  const [selectedCurrency, setSelectedCurrency] = useState<InvoiceCurrency | ''>('');

  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<{ current: number; total: number; fileName: string } | null>(null);
  const [retryCountdown, setRetryCountdown] = useState<{
    fileName: string;
    attempt: number;
    maxAttempts: number;
    secondsLeft: number;
    reason: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadErrorKind, setUploadErrorKind] = useState<ClientScanErrorKind | null>(null);

  const [extractedLines, setExtractedLines] = useState<ExtractedInvoiceLine[]>([]);
  const [reviewedRows, setReviewedRows] = useState<ReviewedInvoiceRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceMatchStatus>('all');
  const [expandCategorySearch, setExpandCategorySearch] = useState<boolean>(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Manual searchable NAJI catalog autocomplete state inside review rows
  const [activeAutocompleteRowId, setActiveAutocompleteRowId] = useState<string | null>(null);
  const [autocompleteIdx, setAutocompleteIdx] = useState<number>(-1);

  // Editable searchable Company dropdown state inside review rows
  const [activeCompanyRowId, setActiveCompanyRowId] = useState<string | null>(null);
  const [companySearchQuery, setCompanySearchQuery] = useState<string>('');
  const [companyDropdownIdx, setCompanyDropdownIdx] = useState<number>(-1);

  const registeredCompanyOptions = useMemo(() => {
    const map = new Map<string, string>();
    const addName = (raw?: string) => {
      const trimmed = String(raw || '').trim();
      if (!trimmed) return;
      const key = normalizeProductKey(trimmed);
      if (!map.has(key)) map.set(key, trimmed);
    };
    for (const rc of pricingCtx.companies || []) {
      addName(rc.name);
    }
    for (const c of availableCompanies) {
      addName(c);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [pricingCtx.companies, availableCompanies]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const [previewContainerWidth, setPreviewContainerWidth] = useState<number>(560);
  const activeObjectUrlsRef = useRef<Set<string>>(new Set());
  const scanInFlightRef = useRef<boolean>(false);
  const detectInFlightRef = useRef<boolean>(false);
  const scanAbortControllerRef = useRef<AbortController | null>(null);

  const revokeAllUrls = useCallback(() => {
    for (const url of activeObjectUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    }
    activeObjectUrlsRef.current.clear();
  }, []);

  // Measure preview viewport width cleanly so 100% zoom fits nicely & zoomed view scales proportionally
  useEffect(() => {
    if (!isOpen || !previewContainerRef.current) return;
    const el = previewContainerRef.current;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 120) setPreviewContainerWidth(Math.max(260, w - 24));
    };
    updateWidth();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateWidth) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateWidth);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [isOpen, queuedPages.length, step]);

  // Reset and purge object URLs cleanly whenever closed
  useEffect(() => {
    if (!isOpen) {
      scanAbortControllerRef.current?.abort();
      scanAbortControllerRef.current = null;
      scanInFlightRef.current = false;
      detectInFlightRef.current = false;
      revokeAllUrls();
      setStep('upload');
      setQueuedPages([]);
      setActivePreviewIdx(0);
      setZoomLevel(1);
      setIsDraggingOverDrop(false);
      setIsPreparingFiles(false);
      setActiveTool('name');
      setPointerDrag(null);
      setIsDetectingColumns(false);
      setSelectedCurrency('');
      setIsScanning(false);
      setScanProgress(null);
      setRetryCountdown(null);
      setUploadError(null);
      setUploadErrorKind(null);
      setExtractedLines([]);
      setReviewedRows([]);
      setStatusFilter('all');
      setExpandCategorySearch(false);
      setImportNotice(null);
      setActiveAutocompleteRowId(null);
      setAutocompleteIdx(-1);
      setActiveCompanyRowId(null);
      setCompanySearchQuery('');
      setCompanyDropdownIdx(-1);
    }
  }, [isOpen, revokeAllUrls]);

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  const appendFiles = useCallback(async (incoming: FileList | File[]) => {
    const arr = Array.from(incoming || []);
    if (arr.length === 0) return;

    setIsPreparingFiles(true);
    setUploadError(null);

    const added: QueuedInvoicePage[] = [];
    const rejections: string[] = [];

    for (const file of arr) {
      const mimeType = resolveMimeType(file);
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        rejections.push(`"${file.name}" is not a supported JPG, PNG, WEBP, or PDF file.`);
        continue;
      }
      if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
        rejections.push(`"${file.name}" exceeds the 15 MB per-file limit.`);
        continue;
      }

      if (mimeType === 'application/pdf') {
        try {
          const pdfPages = await rasterizePdfFileToPages(file);
          if (pdfPages.length === 0) {
            rejections.push(`"${file.name}" contained no readable PDF pages.`);
            continue;
          }
          for (const pg of pdfPages) {
            const url = URL.createObjectURL(pg.blob);
            activeObjectUrlsRef.current.add(url);
            added.push({
              fileId: `invp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              fileName: pg.pageName,
              mimeType: 'image/png',
              previewUrl: url,
              sourceBlob: pg.blob,
              status: 'pending',
              extractedCount: 0,
              columnSelection: { nameRegion: null, priceRegion: null }
            });
          }
        } catch (err) {
          rejections.push(
            err instanceof Error
              ? `Could not render PDF "${file.name}": ${err.message}`
              : `Could not render PDF "${file.name}".`
          );
        }
      } else {
        const previewUrl = URL.createObjectURL(file);
        activeObjectUrlsRef.current.add(previewUrl);
        added.push({
          fileId: `invp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          fileName: file.name || `invoice-${Date.now()}.png`,
          mimeType,
          previewUrl,
          sourceBlob: file,
          status: 'pending',
          extractedCount: 0,
          columnSelection: { nameRegion: null, priceRegion: null }
        });
      }
    }

    setIsPreparingFiles(false);

    if (rejections.length > 0) {
      sound.playWrong();
      setUploadError(rejections[0]);
    }

    if (added.length > 0) {
      sound.playTick();
      setQueuedPages((prev) => {
        // Auto-reuse existing selection from previous page if user uploads another identical page
        const templateSel =
          prev.length > 0 && prev[prev.length - 1].columnSelection.nameRegion && prev[prev.length - 1].columnSelection.priceRegion
            ? {
                nameRegion: { ...prev[prev.length - 1].columnSelection.nameRegion! },
                priceRegion: { ...prev[prev.length - 1].columnSelection.priceRegion! }
              }
            : null;
        const normalizedAdded = templateSel
          ? added.map((a) => ({ ...a, columnSelection: { ...templateSel } }))
          : added;

        const next = [...prev, ...normalizedAdded];
        if (prev.length === 0) setActivePreviewIdx(0);
        else setActivePreviewIdx(prev.length);
        return next;
      });
    }
  }, []);

  // Support Ctrl+V clipboard screenshot paste while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const handlePaste = (e: ClipboardEvent) => {
      if (isScanning || isPreparingFiles) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const ext = item.type === 'image/png' ? 'png' : item.type === 'image/webp' ? 'webp' : 'jpg';
            const namedFile =
              blob.name && blob.name !== 'image.png'
                ? blob
                : new File([blob], `clipboard-invoice-${Date.now()}.${ext}`, { type: item.type });
            imageFiles.push(namedFile);
          }
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        appendFiles(imageFiles);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isScanning) {
        if (activeCompanyRowId) {
          e.stopPropagation();
          setActiveCompanyRowId(null);
          setCompanySearchQuery('');
          return;
        }
        if (activeAutocompleteRowId) {
          e.stopPropagation();
          setActiveAutocompleteRowId(null);
          return;
        }
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, isScanning, isPreparingFiles, activeAutocompleteRowId, activeCompanyRowId, appendFiles, onClose]);

  const activePage = queuedPages[activePreviewIdx] || null;

  const updateActivePageSelection = useCallback(
    (updater: (prev: InvoiceColumnSelection) => InvoiceColumnSelection) => {
      setQueuedPages((prev) =>
        prev.map((pg, idx) =>
          idx === activePreviewIdx
            ? { ...pg, columnSelection: updater(pg.columnSelection) }
            : pg
        )
      );
    },
    [activePreviewIdx]
  );

  // Unified mouse + touch Pointer Event handlers for drawing, moving & resizing green/blue columns
  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!overlayRef.current || !activePage || isScanning) return;
    if (activeTool === 'pan') return;
    e.preventDefault();
    overlayRef.current.setPointerCapture(e.pointerId);
    const rect = overlayRef.current.getBoundingClientRect();
    const pt = clientPointToNormalized(e.clientX, e.clientY, rect);
    const initial = rectFromDragPoints(pt.x, pt.y, pt.x, pt.y);
    setPointerDrag({
      mode: 'draw',
      target: activeTool,
      startNormX: pt.x,
      startNormY: pt.y,
      initialRect: initial
    });
    updateActivePageSelection((prev) => ({
      ...prev,
      [activeTool === 'name' ? 'nameRegion' : 'priceRegion']: initial
    }));
  };

  const handleBoxMovePointerDown = (e: React.PointerEvent<HTMLDivElement>, target: 'name' | 'price') => {
    if (!overlayRef.current || !activePage || isScanning) return;
    const region = target === 'name' ? activePage.columnSelection.nameRegion : activePage.columnSelection.priceRegion;
    if (!region) return;
    e.preventDefault();
    e.stopPropagation();
    overlayRef.current.setPointerCapture(e.pointerId);
    const rect = overlayRef.current.getBoundingClientRect();
    const pt = clientPointToNormalized(e.clientX, e.clientY, rect);
    setActiveTool(target);
    setPointerDrag({
      mode: 'move',
      target,
      startNormX: pt.x,
      startNormY: pt.y,
      initialRect: region
    });
  };

  const handleBoxResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    target: 'name' | 'price',
    handle: ResizeHandle
  ) => {
    if (!overlayRef.current || !activePage || isScanning) return;
    const region = target === 'name' ? activePage.columnSelection.nameRegion : activePage.columnSelection.priceRegion;
    if (!region) return;
    e.preventDefault();
    e.stopPropagation();
    overlayRef.current.setPointerCapture(e.pointerId);
    const rect = overlayRef.current.getBoundingClientRect();
    const pt = clientPointToNormalized(e.clientX, e.clientY, rect);
    setActiveTool(target);
    setPointerDrag({
      mode: 'resize',
      target,
      handle,
      startNormX: pt.x,
      startNormY: pt.y,
      initialRect: region
    });
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDrag || !overlayRef.current) return;
    e.preventDefault();
    const rect = overlayRef.current.getBoundingClientRect();
    const pt = clientPointToNormalized(e.clientX, e.clientY, rect);
    const dx = pt.x - pointerDrag.startNormX;
    const dy = pt.y - pointerDrag.startNormY;

    let updated: ColumnRegionNormalized;
    if (pointerDrag.mode === 'draw') {
      updated = rectFromDragPoints(pointerDrag.startNormX, pointerDrag.startNormY, pt.x, pt.y);
    } else if (pointerDrag.mode === 'move') {
      updated = applyRegionMove(pointerDrag.initialRect, dx, dy);
    } else {
      updated = applyRegionResize(pointerDrag.initialRect, pointerDrag.handle || 'se', dx, dy);
    }

    updateActivePageSelection((prev) => ({
      ...prev,
      [pointerDrag.target === 'name' ? 'nameRegion' : 'priceRegion']: updated
    }));
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDrag) return;
    if (overlayRef.current && overlayRef.current.hasPointerCapture(e.pointerId)) {
      overlayRef.current.releasePointerCapture(e.pointerId);
    }
    // Smooth UX convenience: after finishing drawing Name box, if Price box isn't drawn yet, switch tool to Price!
    if (pointerDrag.mode === 'draw' && pointerDrag.target === 'name' && !activePage?.columnSelection.priceRegion) {
      setActiveTool('price');
    }
    setPointerDrag(null);
  };

  const handleResetActiveSelection = () => {
    sound.playTick();
    updateActivePageSelection(() => ({ nameRegion: null, priceRegion: null }));
    setActiveTool('name');
  };

  const handleApplyColumnsToAllPages = () => {
    if (!activePage?.columnSelection.nameRegion || !activePage?.columnSelection.priceRegion) return;
    sound.playTick();
    const srcName = activePage.columnSelection.nameRegion;
    const srcPrice = activePage.columnSelection.priceRegion;
    setQueuedPages((prev) =>
      prev.map((pg) => ({
        ...pg,
        columnSelection: {
          nameRegion: { ...srcName },
          priceRegion: { ...srcPrice }
        }
      }))
    );
  };

  const waitAbortable = useCallback(
    (
      delayMs: number,
      signal: AbortSignal,
      onTick?: (secondsLeft: number) => void
    ): Promise<void> =>
      new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const deadline = Date.now() + Math.max(0, delayMs);
        if (onTick) {
          onTick(Math.max(1, Math.ceil(delayMs / 1000)));
        }

        const intervalId = onTick
          ? setInterval(() => {
              const remainingMs = deadline - Date.now();
              if (remainingMs <= 0) {
                onTick(0);
              } else {
                onTick(Math.max(1, Math.ceil(remainingMs / 1000)));
              }
            }, 250)
          : null;

        const timerId = setTimeout(() => {
          if (intervalId) clearInterval(intervalId);
          signal.removeEventListener('abort', handleAbort);
          resolve();
        }, Math.max(0, delayMs));

        const handleAbort = () => {
          clearTimeout(timerId);
          if (intervalId) clearInterval(intervalId);
          reject(new DOMException('Aborted', 'AbortError'));
        };

        signal.addEventListener('abort', handleAbort, { once: true });
      }),
    []
  );

  const handleAutoDetectColumns = async () => {
    if (!activePage || scanInFlightRef.current || detectInFlightRef.current || isScanning || isDetectingColumns) {
      return;
    }
    const token = GoogleSheetsService.getAuthToken();
    if (!token) {
      setUploadErrorKind('auth_error');
      setUploadError('Session expired. Please unlock the app first.');
      return;
    }

    detectInFlightRef.current = true;
    const controller = new AbortController();
    scanAbortControllerRef.current = controller;

    sound.playTick();
    setIsDetectingColumns(true);
    setUploadError(null);
    setUploadErrorKind(null);
    setRetryCountdown(null);

    try {
      const base64Data = await readBlobAsBase64(activePage.sourceBlob);

      let detectedData: { nameRegion: ColumnRegionNormalized; priceRegion: ColumnRegionNormalized } | null = null;
      let retryAttempt = 0;

      while (retryAttempt <= MAX_INVOICE_SCAN_RETRIES) {
        let resp: Response;
        try {
          resp = await fetch('/api/invoice/detect-columns', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
              fileName: activePage.fileName,
              mimeType: activePage.mimeType,
              base64Data
            }),
            signal: controller.signal
          });
        } catch (fetchErr: unknown) {
          if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
            throw fetchErr;
          }
          if (retryAttempt < MAX_INVOICE_SCAN_RETRIES) {
            const delayMs = computeRateLimitRetryDelayMs(retryAttempt, null);
            await waitAbortable(delayMs, controller.signal, (secondsLeft) => {
              setRetryCountdown(
                secondsLeft > 0
                  ? {
                      fileName: activePage.fileName,
                      attempt: retryAttempt + 1,
                      maxAttempts: MAX_INVOICE_SCAN_RETRIES,
                      secondsLeft,
                      reason: 'Network interruption during column detection'
                    }
                  : null
              );
            });
            setRetryCountdown(null);
            retryAttempt += 1;
            continue;
          }
          throw Object.assign(
            new Error('Network error while detecting columns. You can draw Product Name and Unit Price manually.'),
            { errorKind: 'network_error' as ClientScanErrorKind }
          );
        }

        const json = await resp.json().catch(() => ({}));
        if (resp.ok && json?.success && json.data?.nameRegion && json.data?.priceRegion) {
          detectedData = {
            nameRegion: json.data.nameRegion,
            priceRegion: json.data.priceRegion
          };
          break;
        }

        const errInfo = classifyClientScanResponseError(resp.status, json, resp.headers.get('Retry-After'));
        if (errInfo.retryable && retryAttempt < MAX_INVOICE_SCAN_RETRIES) {
          const delayMs = computeRateLimitRetryDelayMs(retryAttempt, errInfo.retryAfterSeconds);
          await waitAbortable(delayMs, controller.signal, (secondsLeft) => {
            setRetryCountdown(
              secondsLeft > 0
                ? {
                    fileName: activePage.fileName,
                    attempt: retryAttempt + 1,
                    maxAttempts: MAX_INVOICE_SCAN_RETRIES,
                    secondsLeft,
                    reason:
                      errInfo.kind === 'rate_limit'
                        ? 'Gemini AI rate limit reached'
                        : 'Temporary service interruption'
                  }
                : null
            );
          });
          setRetryCountdown(null);
          retryAttempt += 1;
          continue;
        }

        throw Object.assign(new Error(errInfo.message), { errorKind: errInfo.kind });
      }

      if (!detectedData) {
        throw new Error('Could not auto-detect columns. Drag-select Product Name and Unit Price manually.');
      }

      updateActivePageSelection(() => detectedData!);
      sound.playCorrect();
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      sound.playWrong();
      const errWithKind = err as Error & { errorKind?: ClientScanErrorKind };
      setUploadErrorKind(errWithKind.errorKind || 'extraction_error');
      setUploadError(err instanceof Error ? err.message : 'Auto column detection failed.');
    } finally {
      detectInFlightRef.current = false;
      scanAbortControllerRef.current = null;
      setRetryCountdown(null);
      setIsDetectingColumns(false);
    }
  };

  const handleRemoveQueuedPage = (fileId: string) => {
    setQueuedPages((prev) => {
      const target = prev.find((f) => f.fileId === fileId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        activeObjectUrlsRef.current.delete(target.previewUrl);
      }
      const next = prev.filter((f) => f.fileId !== fileId);
      setActivePreviewIdx((curr) => Math.max(0, Math.min(curr, next.length - 1)));
      return next;
    });
  };

  const handleScanSelectedColumns = async (targetPageIds?: Set<string>) => {
    // Prevent duplicate concurrent scan requests (double-click, Retry spam, etc.)
    if (scanInFlightRef.current || detectInFlightRef.current || isScanning || isDetectingColumns) {
      return;
    }

    const token = GoogleSheetsService.getAuthToken();
    if (!token) {
      sound.playWrong();
      setUploadErrorKind('auth_error');
      setUploadError('Session expired. Unlock the application first and retry scanning.');
      return;
    }

    if (selectedCurrency !== 'AED' && selectedCurrency !== 'RMB' && selectedCurrency !== 'USD') {
      sound.playWrong();
      setUploadErrorKind('extraction_error');
      setUploadError('Select AED — Dirham, RMB/CNY — Yuan, or USD — US Dollar before scanning.');
      return;
    }

    const targets = queuedPages.filter((qf) =>
      targetPageIds ? targetPageIds.has(qf.fileId) : qf.status === 'pending' || qf.status === 'error'
    );
    const pagesToScan = targetPageIds ? targets : queuedPages.filter((pg) => pg.status !== 'done');
    if (pagesToScan.length === 0) {
      if (reviewedRows.length > 0) setStep('review');
      return;
    }

    const missingBoxesPage = pagesToScan.find(
      (p) => !p.columnSelection.nameRegion || !p.columnSelection.priceRegion
    );
    if (missingBoxesPage) {
      sound.playWrong();
      const idx = queuedPages.findIndex((p) => p.fileId === missingBoxesPage.fileId);
      if (idx >= 0) setActivePreviewIdx(idx);
      setUploadErrorKind('extraction_error');
      setUploadError(
        `Draw both the green Product Name column and blue Unit Price column on "${missingBoxesPage.fileName}" before scanning.`
      );
      return;
    }

    scanInFlightRef.current = true;
    const controller = new AbortController();
    scanAbortControllerRef.current = controller;

    sound.playTick();
    setIsScanning(true);
    setUploadError(null);
    setUploadErrorKind(null);
    setRetryCountdown(null);

    let accumulatedLines = [...extractedLines];
    let scannedAtLeastOne = false;
    let hadFailure = false;
    let lastErrorKind: ClientScanErrorKind | null = null;
    let lastErrorMessage: string | null = null;

    try {
      for (let i = 0; i < pagesToScan.length; i++) {
        if (controller.signal.aborted) break;

        // Gentle sequential cooldown between multiple pages to prevent RPM bursts
        if (i > 0) {
          await waitAbortable(650, controller.signal);
        }

        const item = pagesToScan[i];
        const pageIndex = queuedPages.findIndex((qf) => qf.fileId === item.fileId);
        setScanProgress({ current: i + 1, total: pagesToScan.length, fileName: item.fileName });
        setRetryCountdown(null);
        setQueuedPages((prev) =>
          prev.map((qf) =>
            qf.fileId === item.fileId ? { ...qf, status: 'scanning', errorMessage: undefined } : qf
          )
        );

        try {
          const nameReg = item.columnSelection.nameRegion!;
          const priceReg = item.columnSelection.priceRegion!;
          // Crop ONLY the selected Product Name and Unit Price boxes while preserving pixel quality
          const croppedPayload = await buildAlignedColumnsBase64(item.previewUrl, nameReg, priceReg);

          let rawLines: any[] | null = null;
          let retryAttempt = 0;

          while (retryAttempt <= MAX_INVOICE_SCAN_RETRIES) {
            let resp: Response;
            try {
              resp = await fetch('/api/invoice/scan', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                  fileName: item.fileName,
                  mimeType: croppedPayload.mimeType,
                  base64Data: croppedPayload.base64Data,
                  currencyHint: selectedCurrency,
                  columnSelection: {
                    nameRegion: nameReg,
                    priceRegion: priceReg
                  }
                }),
                signal: controller.signal
              });
            } catch (fetchErr: unknown) {
              if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
                throw fetchErr;
              }
              if (retryAttempt < MAX_INVOICE_SCAN_RETRIES) {
                const delayMs = computeRateLimitRetryDelayMs(retryAttempt, null);
                await waitAbortable(delayMs, controller.signal, (secondsLeft) => {
                  setRetryCountdown(
                    secondsLeft > 0
                      ? {
                          fileName: item.fileName,
                          attempt: retryAttempt + 1,
                          maxAttempts: MAX_INVOICE_SCAN_RETRIES,
                          secondsLeft,
                          reason: 'Temporary network error — waiting to retry'
                        }
                      : null
                  );
                });
                setRetryCountdown(null);
                retryAttempt += 1;
                continue;
              }
              throw Object.assign(
                new Error(
                  'Network error connecting to the invoice scanner. Your uploaded invoice and columns are preserved — click Retry Scan.'
                ),
                { errorKind: 'network_error' as ClientScanErrorKind }
              );
            }

            const json = await resp.json().catch(() => ({}));
            if (resp.ok && json?.success) {
              rawLines = Array.isArray(json.data?.lines) ? json.data.lines : [];
              break;
            }

            const errInfo = classifyClientScanResponseError(resp.status, json, resp.headers.get('Retry-After'));
            if (errInfo.retryable && retryAttempt < MAX_INVOICE_SCAN_RETRIES) {
              const delayMs = computeRateLimitRetryDelayMs(retryAttempt, errInfo.retryAfterSeconds);
              await waitAbortable(delayMs, controller.signal, (secondsLeft) => {
                setRetryCountdown(
                  secondsLeft > 0
                    ? {
                        fileName: item.fileName,
                        attempt: retryAttempt + 1,
                        maxAttempts: MAX_INVOICE_SCAN_RETRIES,
                        secondsLeft,
                        reason:
                          errInfo.kind === 'rate_limit'
                            ? 'Gemini AI rate limit reached'
                            : 'Temporary service interruption'
                      }
                    : null
                );
              });
              setRetryCountdown(null);
              retryAttempt += 1;
              continue;
            }

            const finalMessage =
              errInfo.kind === 'rate_limit'
                ? 'Gemini AI is still rate-limited after 3 automatic retries. Wait a few seconds and click Retry Scan — your invoice, boxes, and extracted items are preserved.'
                : errInfo.message;

            throw Object.assign(new Error(finalMessage), { errorKind: errInfo.kind });
          }

          if (!rawLines || rawLines.length === 0) {
            throw Object.assign(
              new Error(
                `No product rows detected inside selected boxes on "${item.fileName}". Expand or adjust the green/blue boxes.`
              ),
              { errorKind: 'extraction_error' as ClientScanErrorKind }
            );
          }

          const offsetBase = accumulatedLines.filter((l) => !l.lineId.startsWith(`${item.fileId}-ln-`)).length;
          const mappedLines: ExtractedInvoiceLine[] = rawLines.map((ln: any, idx: number) => ({
            lineId: `${item.fileId}-ln-${idx}`,
            rowIndex: offsetBase + idx + 1,
            sourceFileIndex: pageIndex >= 0 ? pageIndex : i,
            sourceFileName: item.fileName,
            originalName: String(ln.originalName || ''),
            unitPrice: typeof ln.unitPrice === 'number' ? ln.unitPrice : null,
            aiNeedsReview: Boolean(ln.needsReview),
            uncertainReason: ln.uncertainReason ? String(ln.uncertainReason) : undefined
          }));

          accumulatedLines = [
            ...accumulatedLines.filter((existing) => !existing.lineId.startsWith(`${item.fileId}-ln-`)),
            ...mappedLines
          ].map((line, globalIdx) => ({ ...line, rowIndex: globalIdx + 1 }));

          scannedAtLeastOne = true;

          setQueuedPages((prev) =>
            prev.map((qf) =>
              qf.fileId === item.fileId
                ? { ...qf, status: 'done', extractedCount: mappedLines.length, errorMessage: undefined }
                : qf
            )
          );
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') {
            setQueuedPages((prev) =>
              prev.map((qf) => (qf.fileId === item.fileId ? { ...qf, status: 'pending' } : qf))
            );
            break;
          }

          hadFailure = true;
          const errWithKind = err as Error & { errorKind?: ClientScanErrorKind };
          const kind: ClientScanErrorKind = errWithKind.errorKind || 'extraction_error';
          const msg = err instanceof Error ? err.message : 'Failed to scan selected columns.';
          lastErrorKind = kind;
          lastErrorMessage = msg;

          setQueuedPages((prev) =>
            prev.map((qf) =>
              qf.fileId === item.fileId ? { ...qf, status: 'error', errorMessage: msg } : qf
            )
          );

          // Stop immediately if quota is exhausted or API key is invalid/missing (no futile retries on remaining pages)
          if (kind === 'quota_exhausted' || kind === 'auth_error' || kind === 'config_error') {
            break;
          }
        }
      }

      if (controller.signal.aborted) return;

      // Run NAJI Product Matching 100% locally against existing catalog data (zero extra AI calls)
      setExtractedLines(accumulatedLines);
      if (accumulatedLines.length > 0) {
        const built = buildReviewedInvoiceRows(
          accumulatedLines,
          parts,
          categories,
          existingDraftRows,
          defaults,
          expandCategorySearch
        );
        setReviewedRows(built.rows);
        if (scannedAtLeastOne && !hadFailure) {
          setStep('review');
        } else if (hadFailure) {
          sound.playWrong();
          setUploadErrorKind(lastErrorKind || 'rate_limit');
          setUploadError(
            lastErrorMessage
              ? `${lastErrorMessage} (${accumulatedLines.length} rows extracted so far are preserved.)`
              : 'Some pages succeeded; failed pages can be retried without re-scanning completed pages.'
          );
        }
      } else if (hadFailure) {
        sound.playWrong();
        setUploadErrorKind(lastErrorKind || 'extraction_error');
        setUploadError(lastErrorMessage || 'Scanning failed. Adjust column boxes and click Retry Scan.');
      }
    } finally {
      scanInFlightRef.current = false;
      scanAbortControllerRef.current = null;
      setRetryCountdown(null);
      setIsScanning(false);
      setScanProgress(null);
    }
  };

  // Re-evaluate rows dynamically on any edit or category scope change
  const { rows: evaluatedRows, summary } = useMemo(
    () => evaluateReviewedInvoiceRows(reviewedRows, existingDraftRows, defaults.companyName, defaults.shippingMethod),
    [reviewedRows, existingDraftRows, defaults.companyName, defaults.shippingMethod]
  );

  const visibleRows = useMemo(() => {
    if (statusFilter === 'all') return evaluatedRows;
    return evaluatedRows.filter((r) => r.status === statusFilter);
  }, [evaluatedRows, statusFilter]);

  const failedPagesCount = useMemo(
    () => queuedPages.filter((f) => f.status === 'error').length,
    [queuedPages]
  );

  const pendingOrErrorPagesCount = useMemo(
    () => queuedPages.filter((f) => f.status === 'pending' || f.status === 'error').length,
    [queuedPages]
  );

  const isConcreteCategoryDefault = !isAutoDetectCategoryMode(defaults.category) && Boolean(defaults.category.trim());

  const handleToggleExpandCategorySearch = (checked: boolean) => {
    setExpandCategorySearch(checked);
    if (extractedLines.length > 0) {
      // Re-run catalog matching for lines that haven't been manually edited
      const rebuilt = buildReviewedInvoiceRows(
        extractedLines,
        parts,
        categories,
        existingDraftRows,
        defaults,
        checked
      );
      setReviewedRows(rebuilt.rows);
    }
  };

  const updateRowField = (rowId: string, updater: (r: ReviewedInvoiceRow) => ReviewedInvoiceRow) => {
    setImportNotice(null);
    setReviewedRows((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const handleSelectCatalogSuggestion = (rowId: string, candidate: SparePartItem) => {
    sound.playTick();
    setActiveAutocompleteRowId(null);
    setAutocompleteIdx(-1);
    updateRowField(rowId, (r) => {
      const nextCompany = (r.companyName || candidate.companyName || '').trim();
      const sameCompAndShip =
        normalizeProductKey(nextCompany) === normalizeProductKey(candidate.companyName || '') &&
        candidate.shippingMethod === defaults.shippingMethod;
      const notice = !sameCompAndShip
        ? `Catalog item belongs to ${candidate.companyName || 'Another Supplier'} (${candidate.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}) — importing creates separate SKU.`
        : null;
      return {
        ...r,
        selected: true,
        matchedPart: candidate,
        matchConfidence: 'exact',
        confirmedByUser: true,
        editedName: candidate.name,
        cat: candidate.cat || r.cat,
        companyName: nextCompany,
        skuId: r.idManuallyEdited ? r.skuId : (sameCompAndShip ? candidate.id : ''),
        differentCompanyOrShipmentNotice: notice
      };
    });
  };

  const handleKeepAsNewProduct = (rowId: string) => {
    sound.playTick();
    setActiveAutocompleteRowId(null);
    setAutocompleteIdx(-1);
    updateRowField(rowId, (r) => ({
      ...r,
      selected: Boolean(r.editedName.trim() && parseFloat(r.unitPriceInput) > 0 && r.cat.trim()),
      matchedPart: null,
      matchConfidence: 'new',
      confirmedByUser: true,
      skuId: r.idManuallyEdited ? r.skuId : '',
      differentCompanyOrShipmentNotice: null
    }));
  };

  const handleToggleSelectAll = () => {
    const allChecked = evaluatedRows.length > 0 && evaluatedRows.every((r) => r.selected);
    setReviewedRows((prev) => prev.map((r) => ({ ...r, selected: !allChecked })));
  };

  const handleConfirmAndImportProducts = () => {
    if (selectedCurrency !== 'AED' && selectedCurrency !== 'RMB' && selectedCurrency !== 'USD') {
      sound.playWrong();
      setImportNotice('Select AED — Dirham, RMB/CNY — Yuan, or USD — US Dollar before importing.');
      return;
    }

    const selectedRows = evaluatedRows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      sound.playWrong();
      setImportNotice('Select at least one confirmed product row to import.');
      return;
    }

    const unresolvedSelected = selectedRows.filter(
      (r) => r.status === 'needs_review' || r.status === 'possible'
    );
    if (unresolvedSelected.length > 0) {
      sound.playWrong();
      setImportNotice(
        `${unresolvedSelected.length} selected row${unresolvedSelected.length === 1 ? ' still needs' : 's still need'} confirmation or a valid price/category before importing.`
      );
      return;
    }

    const { importedRows, skippedCount } = buildBulkDraftRowsFromInvoice(
      evaluatedRows,
      selectedCurrency,
      defaults,
      pricingCtx,
      existingDraftRows
    );

    if (importedRows.length === 0) {
      sound.playWrong();
      setImportNotice(
        skippedCount > 0
          ? 'All selected rows already exist in your Bulk Entry draft.'
          : 'No valid rows ready to import.'
      );
      return;
    }

    sound.playCorrect();
    onImportRows(importedRows, skippedCount, summary.duplicateCount);
    onClose();
  };

  if (!isOpen) return null;

  const aspectRatio = pageDimensions.h / Math.max(1, pageDimensions.w);
  const renderWidthPx = Math.round(previewContainerWidth * zoomLevel);
  const renderHeightPx = Math.round(renderWidthPx * aspectRatio);

  const renderStatusBadge = (status: InvoiceMatchStatus) => {
    switch (status) {
      case 'exact':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-600/60 text-emerald-300 text-[10px] font-bold whitespace-nowrap">
            Exact Match
          </span>
        );
      case 'strong':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-950/90 border border-teal-500/60 text-teal-300 text-[10px] font-bold whitespace-nowrap">
            Strong Match
          </span>
        );
      case 'possible':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-cyan-950/90 border border-cyan-500/60 text-cyan-300 text-[10px] font-bold whitespace-nowrap">
            Possible Match
          </span>
        );
      case 'needs_review':
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-950/90 border border-amber-500/70 text-amber-300 text-[10px] font-bold whitespace-nowrap">
            Needs Review
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-950/90 border border-indigo-500/60 text-indigo-300 text-[10px] font-bold whitespace-nowrap">
            New Product
          </span>
        );
    }
  };

  const renderColumnBox = (
    target: 'name' | 'price',
    region: ColumnRegionNormalized,
    readOnlyOverlay: boolean
  ) => {
    const isName = target === 'name';
    return (
      <div
        key={target}
        data-testid={`column-box-${target}`}
        onPointerDown={readOnlyOverlay ? undefined : (e) => handleBoxMovePointerDown(e, target)}
        style={{
          left: `${region.x * 100}%`,
          top: `${region.y * 100}%`,
          width: `${region.width * 100}%`,
          height: `${region.height * 100}%`
        }}
        className={`absolute rounded-sm transition-shadow ${
          readOnlyOverlay ? 'pointer-events-none' : 'cursor-move pointer-events-auto'
        } ${
          isName
            ? 'bg-emerald-500/20 border-2 border-emerald-400 shadow-[0_0_0_1px_rgba(16,185,129,0.5)]'
            : 'bg-sky-500/20 border-2 border-sky-400 shadow-[0_0_0_1px_rgba(56,189,248,0.5)]'
        }`}
      >
        {/* Column Tag Pill */}
        <div
          className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded-t text-[9px] font-bold tracking-wide whitespace-nowrap flex items-center gap-1 ${
            isName ? 'bg-emerald-500 text-slate-950' : 'bg-sky-500 text-slate-950'
          }`}
        >
          <span>{isName ? 'Product Name' : `Unit Price (${selectedCurrency || 'Price'})`}</span>
          {!readOnlyOverlay && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                updateActivePageSelection((prev) => ({
                  ...prev,
                  [isName ? 'nameRegion' : 'priceRegion']: null
                }));
              }}
              aria-label={`Clear ${isName ? 'Product Name' : 'Unit Price'} box`}
              className="hover:bg-black/20 rounded px-0.5 cursor-pointer"
            >
              ×
            </button>
          )}
        </div>

        {/* 8 Interactive Corner & Edge Resize Handles */}
        {!readOnlyOverlay &&
          RESIZE_HANDLES.map(({ handle, cursor, posClass }) => (
            <div
              key={handle}
              onPointerDown={(e) => handleBoxResizePointerDown(e, target, handle)}
              style={{ cursor }}
              className={`absolute w-3 h-3 rounded-full border border-slate-950 ${
                isName ? 'bg-emerald-400' : 'bg-sky-400'
              } ${posClass}`}
            />
          ))}
      </div>
    );
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[10050] bg-[#040812]/95 backdrop-blur-md flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="AI Invoice Scanner"
    >
      {/* Header */}
      <div className="px-4 sm:px-6 py-3 bg-gradient-to-r from-[#091224] via-[#0c162b] to-[#0a1324] border-b border-cyan-500/30 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/20 to-teal-500/20 border border-cyan-400/40 flex items-center justify-center shrink-0">
            <ScanLine className="w-5 h-5 text-cyan-300" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                AI Invoice Scanner
              </h2>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/80 border border-cyan-600/40 text-cyan-300">
                {step === 'upload'
                  ? 'Step 1 · Select Columns & Currency'
                  : 'Step 2 · NAJI Catalog Match & Review'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Select Product Name + Unit Price columns only · Matches directly against NAJI HASSAN catalog
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isScanning}
          onClick={onClose}
          aria-label="Close AI Invoice Scanner"
          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-400 hover:text-white cursor-pointer disabled:opacity-40 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Split Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
        {/* LEFT: Interactive Zoomable Invoice Preview with Column Selection Boxes */}
        {queuedPages.length > 0 && (
          <div
            className={`${
              step === 'upload' ? 'lg:col-span-7' : 'lg:col-span-4'
            } flex flex-col border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#060b16] min-h-[280px] lg:min-h-0 overflow-hidden`}
          >
            {/* Preview Zoom & Page Navigation */}
            <div className="px-3 py-2 bg-[#080f1f] border-b border-slate-800 flex items-center justify-between gap-2 shrink-0 flex-wrap">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  disabled={activePreviewIdx <= 0}
                  onClick={() => {
                    setActivePreviewIdx((i) => Math.max(0, i - 1));
                    setZoomLevel(1);
                  }}
                  aria-label="Previous invoice page"
                  className="p-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono text-cyan-300 truncate max-w-[190px]">
                  {activePreviewIdx + 1}/{queuedPages.length} · {activePage?.fileName}
                </span>
                <button
                  type="button"
                  disabled={activePreviewIdx >= queuedPages.length - 1}
                  onClick={() => {
                    setActivePreviewIdx((i) => Math.min(queuedPages.length - 1, i + 1));
                    setZoomLevel(1);
                  }}
                  aria-label="Next invoice page"
                  className="p-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1">
                {step === 'upload' && (
                  <button
                    type="button"
                    onClick={() => setActiveTool((t) => (t === 'pan' ? 'name' : 'pan'))}
                    className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer mr-1 ${
                      activeTool === 'pan'
                        ? 'bg-cyan-950 border-cyan-400 text-cyan-200'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                    title="Toggle Pan/Scroll vs Column Draw mode"
                  >
                    <Hand className="w-3 h-3" />
                    <span>{activeTool === 'pan' ? 'Pan' : 'Draw'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  aria-label="Zoom out invoice preview"
                  className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono text-slate-300 w-11 text-center">
                  {Math.round(zoomLevel * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  aria-label="Zoom in invoice preview"
                  className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel(1)}
                  aria-label="Reset zoom"
                  className="p-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Draw Helper Banner in Upload Mode */}
            {step === 'upload' && activePage && (
              <div className="px-3 py-1.5 bg-[#071020] border-b border-slate-800/80 flex items-center justify-between gap-2 text-[10px] shrink-0">
                <span className="text-slate-300">
                  {activeTool === 'name'
                    ? 'Drag on invoice to outline Product Name column (Green)'
                    : activeTool === 'price'
                    ? 'Drag on invoice to outline Unit Price column (Blue)'
                    : 'Pan mode active — drag box edges anytime to adjust'}
                </span>
                <div className="flex items-center gap-2 font-mono shrink-0">
                  <span className={activePage.columnSelection.nameRegion ? 'text-emerald-400' : 'text-slate-500'}>
                    Name: {activePage.columnSelection.nameRegion ? '✓' : '—'}
                  </span>
                  <span className={activePage.columnSelection.priceRegion ? 'text-sky-400' : 'text-slate-500'}>
                    Price: {activePage.columnSelection.priceRegion ? '✓' : '—'}
                  </span>
                </div>
              </div>
            )}

            {/* Scrollable Preview Viewport with Pixel-Locked Selection Overlay */}
            <div
              ref={previewContainerRef}
              className="flex-1 min-h-0 overflow-auto p-3 flex items-start justify-center bg-[#040811]"
            >
              {activePage && (
                <div
                  ref={overlayRef}
                  onPointerDown={step === 'upload' ? handleOverlayPointerDown : undefined}
                  onPointerMove={step === 'upload' ? handleOverlayPointerMove : undefined}
                  onPointerUp={step === 'upload' ? handleOverlayPointerUp : undefined}
                  style={{
                    width: `${renderWidthPx}px`,
                    height: `${renderHeightPx}px`
                  }}
                  className={`relative shrink-0 select-none rounded-lg border border-slate-800 shadow-lg bg-slate-950 ${
                    step === 'upload' && activeTool !== 'pan'
                      ? 'touch-none cursor-crosshair'
                      : 'cursor-grab'
                  }`}
                >
                  <img
                    src={activePage.previewUrl}
                    alt={`Invoice preview: ${activePage.fileName}`}
                    draggable={false}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        setPageDimensions({ w: img.naturalWidth, h: img.naturalHeight });
                      }
                    }}
                    className="w-full h-full block rounded-lg pointer-events-none select-none"
                  />

                  {activePage.columnSelection.nameRegion &&
                    renderColumnBox('name', activePage.columnSelection.nameRegion, step !== 'upload')}

                  {activePage.columnSelection.priceRegion &&
                    renderColumnBox('price', activePage.columnSelection.priceRegion, step !== 'upload')}
                </div>
              )}
            </div>

            {/* Multi-page Quick Switcher */}
            {queuedPages.length > 1 && (
              <div className="px-3 py-2 bg-[#080f1f] border-t border-slate-800 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {queuedPages.map((qf, idx) => (
                    <button
                      key={qf.fileId}
                      type="button"
                      onClick={() => {
                        setActivePreviewIdx(idx);
                        setZoomLevel(1);
                      }}
                      className={`px-2 py-1 rounded-lg text-[10px] font-mono border whitespace-nowrap cursor-pointer ${
                        idx === activePreviewIdx
                          ? 'bg-cyan-950 border-cyan-400 text-cyan-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {idx + 1}. {qf.fileName.slice(0, 18)}
                      {qf.columnSelection.nameRegion && qf.columnSelection.priceRegion ? ' ✓' : ''}
                      {qf.status === 'done' && ` (${qf.extractedCount})`}
                    </button>
                  ))}
                </div>
                {step === 'upload' &&
                  activePage?.columnSelection.nameRegion &&
                  activePage?.columnSelection.priceRegion && (
                    <button
                      type="button"
                      onClick={handleApplyColumnsToAllPages}
                      className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-cyan-700/60 text-cyan-300 text-[10px] font-bold whitespace-nowrap flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Reuse on All Pages</span>
                    </button>
                  )}
              </div>
            )}
          </div>
        )}

        {/* RIGHT: Upload + Queued Invoices + "Select Invoice Columns" OR Simplified NAJI Review Table */}
        <div
          className={`${
            queuedPages.length === 0
              ? 'lg:col-span-12'
              : step === 'upload'
              ? 'lg:col-span-5'
              : 'lg:col-span-8'
          } flex flex-col min-h-0 overflow-hidden bg-[#070d1a]`}
        >
          {step === 'upload' && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Dropzone & Clipboard Paste */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingOverDrop(true);
                }}
                onDragLeave={() => setIsDraggingOverDrop(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingOverDrop(false);
                  if (e.dataTransfer?.files) appendFiles(e.dataTransfer.files);
                }}
                className={`rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${
                  isDraggingOverDrop
                    ? 'border-cyan-400 bg-cyan-950/30'
                    : 'border-slate-700 hover:border-cyan-500/60 bg-[#091020]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                  onChange={(e) => {
                    if (e.target.files) appendFiles(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <div className="w-10 h-10 mx-auto rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mb-2.5">
                  {isPreparingFiles ? (
                    <Loader2 className="w-5 h-5 text-cyan-300 animate-spin" />
                  ) : (
                    <Upload className="w-5 h-5 text-cyan-300" />
                  )}
                </div>
                <h3 className="text-xs sm:text-sm font-bold text-white">
                  Drop supplier invoices here, paste screenshot (Ctrl+V), or browse files
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">
                  JPG, PNG, WEBP, PDF (multi-page supported) · Temporary scan only
                </p>
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={isScanning || isPreparingFiles}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                  >
                    Select Invoice Files
                  </button>
                </div>
              </div>

              {uploadError && (
                <div
                  role="alert"
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    uploadErrorKind === 'quota_exhausted' || uploadErrorKind === 'auth_error'
                      ? 'bg-amber-950/60 border-amber-500/60 text-amber-100'
                      : 'bg-rose-950/60 border-rose-500/50 text-rose-200'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle
                      className={`w-4 h-4 shrink-0 ${
                        uploadErrorKind === 'quota_exhausted' || uploadErrorKind === 'auth_error'
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }`}
                    />
                    <span>{uploadError}</span>
                  </span>
                  {failedPagesCount > 0 &&
                    uploadErrorKind !== 'quota_exhausted' &&
                    uploadErrorKind !== 'auth_error' &&
                    uploadErrorKind !== 'config_error' && (
                      <button
                        type="button"
                        disabled={isScanning || isDetectingColumns}
                        onClick={() => {
                          const errIds = new Set(queuedPages.filter((f) => f.status === 'error').map((f) => f.fileId));
                          handleScanSelectedColumns(errIds);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white font-bold cursor-pointer shrink-0 flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Retry Scan
                      </button>
                    )}
                </div>
              )}

              {/* Live Scanning Progress & Rate-Limit Retry Countdown */}
              {(isScanning || isDetectingColumns) && (scanProgress || retryCountdown) && (
                <div className="p-3 rounded-xl bg-indigo-950/70 border border-indigo-500/50 space-y-1.5">
                  {scanProgress && (
                    <>
                      <div className="flex items-center justify-between text-xs font-bold text-indigo-200">
                        <span className="flex items-center gap-2 truncate">
                          <Loader2 className="w-4 h-4 animate-spin text-cyan-300 shrink-0" />
                          <span className="truncate">
                            Scanning {scanProgress.current}/{scanProgress.total}: {scanProgress.fileName}
                          </span>
                        </span>
                        <span className="font-mono text-cyan-300 shrink-0">
                          {Math.round((scanProgress.current / Math.max(1, scanProgress.total)) * 100)}%
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-cyan-500 to-teal-400 transition-all duration-200"
                          style={{ width: `${Math.round((scanProgress.current / Math.max(1, scanProgress.total)) * 100)}%` }}
                        />
                      </div>
                    </>
                  )}
                  {retryCountdown && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-semibold text-amber-300">
                      <span className="flex items-center gap-1.5 truncate">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-300 shrink-0" />
                        <span className="truncate">
                          {retryCountdown.reason} — retrying in{' '}
                          <span className="font-mono font-bold text-amber-200">
                            {retryCountdown.secondsLeft}s
                          </span>{' '}
                          (Attempt {retryCountdown.attempt}/{retryCountdown.maxAttempts})
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Queued Invoices List */}
              {queuedPages.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                    Queued Invoices ({queuedPages.length})
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {queuedPages.map((qf, idx) => (
                      <div
                        key={qf.fileId}
                        onClick={() => {
                          setActivePreviewIdx(idx);
                          setZoomLevel(1);
                        }}
                        className={`p-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          idx === activePreviewIdx
                            ? 'bg-cyan-950/40 border-cyan-500/60'
                            : 'bg-[#091020] border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileImage className="w-4 h-4 text-cyan-300 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{qf.fileName}</div>
                            {qf.errorMessage && (
                              <div className="text-[10px] text-rose-300 truncate">{qf.errorMessage}</div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {qf.columnSelection.nameRegion && qf.columnSelection.priceRegion && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-700/60 text-emerald-300 font-mono">
                              Columns ✓
                            </span>
                          )}
                          {qf.status === 'scanning' && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300" />
                          )}
                          {qf.status === 'done' && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-950 border border-cyan-600/60 text-cyan-300">
                              {qf.extractedCount} rows
                            </span>
                          )}
                          {qf.status === 'error' &&
                            uploadErrorKind !== 'quota_exhausted' &&
                            uploadErrorKind !== 'auth_error' &&
                            uploadErrorKind !== 'config_error' && (
                              <button
                                type="button"
                                disabled={isScanning || isDetectingColumns}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleScanSelectedColumns(new Set([qf.fileId]));
                                }}
                                className="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800 disabled:opacity-40 border border-rose-500/60 text-rose-200 text-[10px] font-bold cursor-pointer"
                              >
                                Retry Scan
                              </button>
                            )}
                          <button
                            type="button"
                            disabled={isScanning}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveQueuedPage(qf.fileId);
                            }}
                            aria-label={`Remove ${qf.fileName}`}
                            className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* NEW SECTION: "Select Invoice Columns" Directly Below Queued Invoices */}
              {queuedPages.length > 0 && activePage && (
                <div className="p-4 rounded-2xl bg-[#0a1224] border border-cyan-500/35 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <h3 className="text-xs font-bold text-cyan-300 uppercase tracking-wider">
                        Select Invoice Columns
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Draw green &amp; blue boxes on the invoice preview, then pick currency and scan.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isScanning || isDetectingColumns}
                      onClick={handleAutoDetectColumns}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-indigo-500/50 text-indigo-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      {isDetectingColumns ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Wand2 className="w-3 h-3" />
                      )}
                      <span>Auto-Detect Columns</span>
                    </button>
                  </div>

                  {/* Step 2A: Select Product Name Column (Green) & Select Unit Price Column (Blue) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => setActiveTool('name')}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        activeTool === 'name'
                          ? 'bg-emerald-950/70 border-emerald-400 text-emerald-200 ring-1 ring-emerald-400/50'
                          : 'bg-[#070c18] border-emerald-800/60 hover:border-emerald-500 text-emerald-300'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <MousePointer2 className="w-3.5 h-3.5" />
                        <span>Select Product Name Column</span>
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
                    </button>

                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => setActiveTool('price')}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        activeTool === 'price'
                          ? 'bg-sky-950/70 border-sky-400 text-sky-200 ring-1 ring-sky-400/50'
                          : 'bg-[#070c18] border-sky-800/60 hover:border-sky-500 text-sky-300'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <MousePointer2 className="w-3.5 h-3.5" />
                        <span>Select Unit Price Column</span>
                      </span>
                      <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" />
                    </button>
                  </div>

                  {/* Step 2B: Explicit Currency Selection (AED — Dirham / RMB/CNY — Yuan / USD — US Dollar) */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                      Currency Selection
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => {
                          sound.playTick();
                          setSelectedCurrency('AED');
                          setUploadError(null);
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                          selectedCurrency === 'AED'
                            ? 'bg-cyan-950/80 border-cyan-400 text-cyan-200 ring-1 ring-cyan-400/50'
                            : 'bg-[#070c18] border-slate-700 hover:border-cyan-500/60 text-slate-300'
                        }`}
                      >
                        AED — Dirham
                      </button>

                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => {
                          sound.playTick();
                          setSelectedCurrency('RMB');
                          setUploadError(null);
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                          selectedCurrency === 'RMB'
                            ? 'bg-amber-950/80 border-amber-400 text-amber-200 ring-1 ring-amber-400/50'
                            : 'bg-[#070c18] border-slate-700 hover:border-amber-500/60 text-slate-300'
                        }`}
                      >
                        RMB/CNY — Yuan
                      </button>

                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => {
                          sound.playTick();
                          setSelectedCurrency('USD');
                          setUploadError(null);
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold text-center cursor-pointer transition-colors ${
                          selectedCurrency === 'USD'
                            ? 'bg-emerald-950/80 border-emerald-400 text-emerald-200 ring-1 ring-emerald-400/50'
                            : 'bg-[#070c18] border-slate-700 hover:border-emerald-500/60 text-slate-300'
                        }`}
                      >
                        USD — US Dollar
                      </button>
                    </div>
                  </div>

                  {/* Step 2C: Reset Selection & Scan Selected Columns */}
                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    <button
                      type="button"
                      disabled={
                        isScanning ||
                        (!activePage.columnSelection.nameRegion && !activePage.columnSelection.priceRegion)
                      }
                      onClick={handleResetActiveSelection}
                      className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 disabled:opacity-40 text-slate-300 text-xs font-semibold cursor-pointer"
                    >
                      Reset Selection
                    </button>

                    <button
                      type="button"
                      disabled={isScanning || isDetectingColumns || queuedPages.length === 0}
                      onClick={() => handleScanSelectedColumns()}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {isScanning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isScanning
                          ? retryCountdown
                            ? `Retrying in ${retryCountdown.secondsLeft}s (${retryCountdown.attempt}/${retryCountdown.maxAttempts})...`
                            : 'Scanning Columns...'
                          : `Scan Selected Columns${pendingOrErrorPagesCount > 0 ? ` (${pendingOrErrorPagesCount})` : ''}`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'review' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Review Summary Counts & Filters */}
              <div className="px-3 sm:px-4 py-2.5 bg-[#091020] border-b border-slate-800 space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 font-mono">
                      Extracted: <strong>{summary.totalExtracted}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 font-mono">
                      Matched: <strong>{summary.matchedCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-950/60 border border-indigo-700/50 text-indigo-300 font-mono">
                      New: <strong>{summary.newProducts}</strong>
                    </span>
                    {summary.unresolvedCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-600/60 text-amber-300 font-mono">
                        Unresolved: <strong>{summary.unresolvedCount}</strong>
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded border font-mono ${
                        selectedCurrency === 'RMB'
                          ? 'bg-amber-950/60 border-amber-600/60 text-amber-300'
                          : selectedCurrency === 'USD'
                          ? 'bg-emerald-950/60 border-emerald-600/60 text-emerald-300'
                          : 'bg-cyan-950/60 border-cyan-600/60 text-cyan-300'
                      }`}
                    >
                      {selectedCurrency === 'RMB'
                        ? 'Yuan (¥)'
                        : selectedCurrency === 'USD'
                        ? 'US Dollar ($)'
                        : 'Dirham (D)'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {isConcreteCategoryDefault && (
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200 cursor-pointer select-none px-2 py-1 rounded-lg bg-slate-900 border border-slate-700">
                        <input
                          type="checkbox"
                          checked={expandCategorySearch}
                          onChange={(e) => handleToggleExpandCategorySearch(e.target.checked)}
                          className="accent-cyan-500 cursor-pointer"
                        />
                        <span>Search All NAJI Categories</span>
                      </label>
                    )}

                    <div className="flex items-center gap-1">
                      <Filter className="w-3.5 h-3.5 text-slate-400" />
                      <select
                        aria-label="Filter by match status"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value as 'all' | InvoiceMatchStatus)}
                        className="bg-[#070c18] border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 outline-none cursor-pointer"
                      >
                        <option value="all">All Statuses ({summary.totalExtracted})</option>
                        <option value="exact">Exact Match ({summary.exactMatches})</option>
                        <option value="strong">Strong Match ({summary.strongMatches})</option>
                        {summary.possibleMatches > 0 && (
                          <option value="possible">Possible Match ({summary.possibleMatches})</option>
                        )}
                        <option value="new">New Product ({summary.newProducts})</option>
                        <option value="needs_review">Needs Review ({summary.needsReviewCount})</option>
                      </select>
                    </div>
                  </div>
                </div>

                {importNotice && (
                  <div className="px-3 py-2 rounded-xl bg-rose-950/70 border border-rose-500/60 text-xs text-rose-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{importNotice}</span>
                  </div>
                )}
              </div>

              {/* Simplified NAJI Review Table (Product Name, ID/SKU, Category, Company, Unit Price, Status) */}
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-20 bg-[#0b1326] border-b border-slate-800 text-[10px] font-bold uppercase text-slate-400">
                    <tr>
                      <th className="py-2 px-2.5 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={evaluatedRows.length > 0 && evaluatedRows.every((r) => r.selected)}
                          onChange={handleToggleSelectAll}
                          aria-label="Select all extracted rows"
                          className="accent-cyan-500 cursor-pointer"
                        />
                      </th>
                      <th className="py-2 px-2 w-10 text-center">#</th>
                      <th className="py-2 px-2.5 min-w-[155px]">Original Invoice Product Name</th>
                      <th className="py-2 px-2.5 min-w-[215px]">NAJI Catalog Match / Final Product Name</th>
                      <th className="py-2 px-2 w-[125px]">ID / SKU</th>
                      <th className="py-2 px-2.5 min-w-[135px]">Category</th>
                      <th className="py-2 px-2.5 min-w-[155px]">Company</th>
                      <th className="py-2 px-2.5 w-28 text-right">
                        {selectedCurrency === 'RMB'
                          ? 'Unit Price (Yuan ¥)'
                          : selectedCurrency === 'USD'
                          ? 'Unit Price (USD $)'
                          : 'Unit Price (Dirham D)'}
                      </th>
                      <th className="py-2 px-2.5 w-32">Match Status</th>
                      <th className="py-2 px-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {visibleRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-slate-400 text-xs">
                          No extracted rows match this filter.
                        </td>
                      </tr>
                    ) : (
                      visibleRows.map((row) => {
                        const isDropdownOpen = activeAutocompleteRowId === row.rowId;
                        const liveSuggestions = isDropdownOpen
                          ? searchNajiCatalogAutocomplete(
                              row.editedName || row.originalName,
                              parts,
                              defaults.category,
                              expandCategorySearch || isAutoDetectCategoryMode(defaults.category),
                              12
                            )
                          : [];

                        const mergedSuggestions =
                          liveSuggestions.length > 0 ? liveSuggestions : row.matchCandidates;

                        return (
                          <tr
                            key={row.rowId}
                            className={`transition-colors ${
                              !row.selected
                                ? 'bg-[#060a14]/70 hover:bg-[#090f1d]'
                                : row.status === 'needs_review'
                                ? 'bg-amber-950/15 hover:bg-amber-950/25'
                                : 'hover:bg-[#0b1426]'
                            }`}
                          >
                            {/* 1. Checkbox */}
                            <td className="py-2 px-2.5 text-center align-top">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) =>
                                  updateRowField(row.rowId, (r) => ({ ...r, selected: e.target.checked }))
                                }
                                aria-label={`Select row ${row.rowIndex}`}
                                className="mt-1 accent-cyan-500 cursor-pointer"
                              />
                            </td>

                            {/* 2. Row Number */}
                            <td className="py-2 px-2 text-center align-top font-mono text-[11px] text-slate-400">
                              {row.rowIndex}
                            </td>

                            {/* 3. Original Invoice Product Name */}
                            <td className="py-2 px-2.5 align-top space-y-1">
                              <div className="font-mono text-[11px] text-slate-200 break-words">
                                {row.originalName}
                              </div>
                              {row.reviewReasons.length > 0 && (
                                <div className="text-[10px] text-amber-300 flex items-start gap-1">
                                  <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{row.reviewReasons[0]}</span>
                                </div>
                              )}
                            </td>

                            {/* 4. NAJI Catalog Match / Final Product Name (Searchable Autocomplete) */}
                            <td className="py-2 px-2.5 align-top space-y-1 relative">
                              <div className="relative">
                                <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  type="text"
                                  value={row.editedName}
                                  onFocus={() => {
                                    setActiveAutocompleteRowId(row.rowId);
                                    setAutocompleteIdx(-1);
                                  }}
                                  onBlur={() => {
                                    setTimeout(() => {
                                      setActiveAutocompleteRowId((curr) => (curr === row.rowId ? null : curr));
                                    }, 160);
                                  }}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setActiveAutocompleteRowId(row.rowId);
                                    setAutocompleteIdx(-1);
                                    updateRowField(row.rowId, (r) => ({
                                      ...r,
                                      editedName: val,
                                      matchedPart:
                                        r.matchedPart && r.matchedPart.name.toLowerCase() === val.trim().toLowerCase()
                                          ? r.matchedPart
                                          : null,
                                      matchConfidence:
                                        r.matchedPart && r.matchedPart.name.toLowerCase() === val.trim().toLowerCase()
                                          ? r.matchConfidence
                                          : 'new',
                                      confirmedByUser: true,
                                      differentCompanyOrShipmentNotice: null
                                    }));
                                  }}
                                  onKeyDown={(e) => {
                                    if (!isDropdownOpen || mergedSuggestions.length === 0) return;
                                    if (e.key === 'ArrowDown') {
                                      e.preventDefault();
                                      setAutocompleteIdx((i) => Math.min(mergedSuggestions.length - 1, i + 1));
                                    } else if (e.key === 'ArrowUp') {
                                      e.preventDefault();
                                      setAutocompleteIdx((i) => Math.max(0, i - 1));
                                    } else if (e.key === 'Enter' && autocompleteIdx >= 0 && mergedSuggestions[autocompleteIdx]) {
                                      e.preventDefault();
                                      handleSelectCatalogSuggestion(row.rowId, mergedSuggestions[autocompleteIdx]);
                                    } else if (e.key === 'Escape') {
                                      setActiveAutocompleteRowId(null);
                                    }
                                  }}
                                  aria-label={`NAJI Catalog Match or Final Product Name row ${row.rowIndex}`}
                                  placeholder="Search NAJI catalog or enter product name..."
                                  className={`w-full bg-[#060a14] border rounded-lg pl-6 pr-2 py-1 text-xs font-semibold text-white outline-none ${
                                    !row.confirmedByUser && row.matchCandidates.length > 0
                                      ? 'border-cyan-400'
                                      : 'border-slate-700 focus:border-cyan-400'
                                  }`}
                                />

                                {/* Autocomplete Dropdown */}
                                {isDropdownOpen && (
                                  <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-xl bg-[#0b1326] border border-cyan-500/60 shadow-2xl max-h-56 overflow-y-auto divide-y divide-slate-800/80">
                                    {mergedSuggestions.length > 0 ? (
                                      mergedSuggestions.map((cand, cIdx) => {
                                        const isActive = cIdx === autocompleteIdx;
                                        return (
                                          <button
                                            key={cand.id}
                                            type="button"
                                            onMouseDown={(e) => {
                                              e.preventDefault();
                                              handleSelectCatalogSuggestion(row.rowId, cand);
                                            }}
                                            className={`w-full text-left px-2.5 py-2 transition-colors cursor-pointer ${
                                              isActive ? 'bg-cyan-900/60' : 'hover:bg-slate-800/80'
                                            }`}
                                          >
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="text-xs font-bold text-white truncate">
                                                {cand.name}
                                              </span>
                                              <span className="text-[10px] font-mono text-cyan-300 shrink-0">
                                                {cand.cat}
                                              </span>
                                            </div>
                                            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 mt-0.5 font-mono">
                                              <span>
                                                {cand.companyName || '—'} · {cand.shippingMethod === 'sea' ? 'Sea' : 'Air'}
                                              </span>
                                              <span>
                                                {cand.d > 0 ? `${cand.d} D` : cand.yuan > 0 ? `¥${cand.yuan}` : ''} · ${cand.usd.toFixed(2)} USD+
                                              </span>
                                            </div>
                                          </button>
                                        );
                                      })
                                    ) : (
                                      <div className="px-3 py-2 text-[11px] text-slate-400">
                                        No existing NAJI product matches — keep typed name as a New Product.
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        handleKeepAsNewProduct(row.rowId);
                                      }}
                                      className="w-full text-left px-2.5 py-1.5 bg-[#080f1f] hover:bg-indigo-950/60 text-indigo-300 text-[11px] font-semibold cursor-pointer"
                                    >
                                      + Keep &ldquo;{row.editedName || row.originalName}&rdquo; as New Product
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Inline Possible-Match quick candidate confirmation bar */}
                              {!row.confirmedByUser && row.matchCandidates.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  <span className="text-[10px] text-cyan-300 font-semibold">Pick match:</span>
                                  {row.matchCandidates.slice(0, 3).map((cand) => (
                                    <button
                                      key={cand.id}
                                      type="button"
                                      onClick={() => handleSelectCatalogSuggestion(row.rowId, cand)}
                                      className="px-1.5 py-0.5 rounded bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-600/50 text-[10px] text-cyan-200 font-mono cursor-pointer truncate max-w-[180px]"
                                    >
                                      {cand.name}
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    onClick={() => handleKeepAsNewProduct(row.rowId)}
                                    className="px-1.5 py-0.5 rounded bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/50 text-[10px] text-indigo-200 cursor-pointer"
                                  >
                                    New Product
                                  </button>
                                </div>
                              )}

                              {row.differentCompanyOrShipmentNotice && (
                                <div className="text-[10px] text-cyan-300/90 flex items-start gap-1">
                                  <Info className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{row.differentCompanyOrShipmentNotice}</span>
                                </div>
                              )}

                              {row.isDuplicateDraft && row.duplicateNotice && (
                                <div className="text-[10px] text-rose-300 flex items-start gap-1">
                                  <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{row.duplicateNotice}</span>
                                </div>
                              )}
                            </td>

                            {/* 4b. Editable Product ID / SKU */}
                            <td className="py-2 px-2 align-top space-y-1">
                              <input
                                type="text"
                                value={row.skuId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  updateRowField(row.rowId, (r) => ({
                                    ...r,
                                    skuId: val,
                                    idManuallyEdited: val.trim() !== ''
                                  }));
                                }}
                                aria-label={`Product ID or SKU row ${row.rowIndex}`}
                                placeholder={
                                  row.matchedPart && row.differentCompanyOrShipmentNotice
                                    ? 'Auto New SKU'
                                    : 'Auto SKU'
                                }
                                className="w-full bg-[#060a14] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-[11px] font-mono text-cyan-300 outline-none"
                              />
                              {row.matchedPart && row.differentCompanyOrShipmentNotice && !row.idManuallyEdited && (
                                <div
                                  className="text-[10px] font-mono text-amber-300/90 truncate"
                                  title={`Matched catalog SKU ID: ${row.matchedPart.id}`}
                                >
                                  Ref: {row.matchedPart.id}
                                </div>
                              )}
                              {row.matchedPart && !row.differentCompanyOrShipmentNotice && row.skuId && (
                                <div className="text-[10px] font-mono text-emerald-300/90 truncate">
                                  {row.matchedPart.salesPrice > 0
                                    ? `NAJI · Sale $${row.matchedPart.salesPrice.toFixed(2)}`
                                    : 'NAJI Match'}
                                </div>
                              )}
                            </td>

                            {/* 5. Category */}
                            <td className="py-2 px-2.5 align-top">
                              <select
                                aria-label={`Category row ${row.rowIndex}`}
                                value={row.cat}
                                onChange={(e) =>
                                  updateRowField(row.rowId, (r) => ({ ...r, cat: e.target.value }))
                                }
                                className={`w-full bg-[#060a14] border rounded-lg px-2 py-1 text-xs outline-none cursor-pointer ${
                                  !row.cat
                                    ? 'border-amber-500 text-amber-200'
                                    : 'border-slate-700 focus:border-cyan-400 text-slate-100'
                                }`}
                              >
                                <option value="">-- Select Category --</option>
                                {categories.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* 6. Company (Inherited from Batch Defaults, Searchable Registered Companies Dropdown) */}
                            <td className="py-2 px-2.5 align-top space-y-1 relative">
                              {(() => {
                                const isCompanyDropdownOpen = activeCompanyRowId === row.rowId;
                                const filterTerm = companySearchQuery.trim().toLowerCase();
                                const filteredCompanies = filterTerm
                                  ? registeredCompanyOptions.filter((c) => c.toLowerCase().includes(filterTerm))
                                  : registeredCompanyOptions;
                                const matchedCompanyName = row.matchedPart?.companyName?.trim() || '';
                                const matchedCompanyDiffers = Boolean(
                                  matchedCompanyName &&
                                  normalizeProductKey(matchedCompanyName) !== normalizeProductKey(row.companyName || '')
                                );

                                return (
                                  <div>
                                    <div className="relative">
                                      <Building2 className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                                      <input
                                        type="text"
                                        value={row.companyName}
                                        onFocus={() => {
                                          setActiveCompanyRowId(row.rowId);
                                          setCompanySearchQuery('');
                                          setCompanyDropdownIdx(-1);
                                        }}
                                        onBlur={() => {
                                          setTimeout(() => {
                                            setActiveCompanyRowId((curr) => (curr === row.rowId ? null : curr));
                                          }, 160);
                                        }}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setActiveCompanyRowId(row.rowId);
                                          setCompanySearchQuery(val);
                                          setCompanyDropdownIdx(-1);
                                          updateRowField(row.rowId, (r) => ({ ...r, companyName: val }));
                                        }}
                                        onKeyDown={(e) => {
                                          if (!isCompanyDropdownOpen) return;
                                          if (e.key === 'ArrowDown' && filteredCompanies.length > 0) {
                                            e.preventDefault();
                                            setCompanyDropdownIdx((i) => Math.min(filteredCompanies.length - 1, i + 1));
                                          } else if (e.key === 'ArrowUp' && filteredCompanies.length > 0) {
                                            e.preventDefault();
                                            setCompanyDropdownIdx((i) => Math.max(0, i - 1));
                                          } else if (
                                            e.key === 'Enter' &&
                                            companyDropdownIdx >= 0 &&
                                            filteredCompanies[companyDropdownIdx]
                                          ) {
                                            e.preventDefault();
                                            const picked = filteredCompanies[companyDropdownIdx];
                                            updateRowField(row.rowId, (r) => ({ ...r, companyName: picked }));
                                            setActiveCompanyRowId(null);
                                            setCompanySearchQuery('');
                                          } else if (e.key === 'Escape') {
                                            e.stopPropagation();
                                            setActiveCompanyRowId(null);
                                            setCompanySearchQuery('');
                                          }
                                        }}
                                        aria-label={`Company row ${row.rowIndex}`}
                                        placeholder="Select company..."
                                        className="w-full bg-[#060a14] border border-slate-700 focus:border-cyan-400 rounded-lg pl-6 pr-6 py-1 text-xs text-slate-100 outline-none"
                                      />
                                      <ChevronDown className="w-3 h-3 text-slate-500 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />

                                      {isCompanyDropdownOpen && (
                                        <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-xl bg-[#0b1326] border border-cyan-500/60 shadow-2xl max-h-48 overflow-y-auto divide-y divide-slate-800/70">
                                          {filteredCompanies.length > 0 ? (
                                            filteredCompanies.map((compName, idx) => {
                                              const isSelected =
                                                normalizeProductKey(compName) === normalizeProductKey(row.companyName || '');
                                              const isHighlighted = idx === companyDropdownIdx;
                                              return (
                                                <button
                                                  key={compName}
                                                  type="button"
                                                  onMouseDown={(e) => {
                                                    e.preventDefault();
                                                    sound.playTick();
                                                    updateRowField(row.rowId, (r) => ({ ...r, companyName: compName }));
                                                    setActiveCompanyRowId(null);
                                                    setCompanySearchQuery('');
                                                  }}
                                                  className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                                    isHighlighted
                                                      ? 'bg-cyan-900/60 text-white'
                                                      : isSelected
                                                      ? 'bg-cyan-950/70 text-cyan-200 font-semibold'
                                                      : 'text-slate-200 hover:bg-slate-800/80'
                                                  }`}
                                                >
                                                  <span className="truncate">{compName}</span>
                                                  {isSelected && (
                                                    <span className="text-[10px] text-cyan-300 shrink-0">✓</span>
                                                  )}
                                                </button>
                                              );
                                            })
                                          ) : (
                                            <div className="px-2.5 py-2 text-[11px] text-slate-400">
                                              No matching registered companies
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {row.matchedPart && (
                                      <div
                                        className={`mt-1 text-[10px] leading-tight truncate ${
                                          matchedCompanyDiffers ? 'text-amber-300/90' : 'text-teal-300/90'
                                        }`}
                                        title={`Existing NAJI catalog company: ${matchedCompanyName || 'Unspecified'} (${row.matchedPart.shippingMethod === 'sea' ? 'Sea' : 'Air'})`}
                                      >
                                        {matchedCompanyDiffers
                                          ? `Ref: ${matchedCompanyName} (${row.matchedPart.shippingMethod === 'sea' ? 'Sea' : 'Air'})`
                                          : `NAJI: ${matchedCompanyName || 'No Company'}`}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            {/* 7. Unit Price (Dirham D, Yuan ¥, or US Dollar $) */}
                            <td className="py-2 px-2.5 align-top">
                              <div className="relative">
                                <span
                                  className={`absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-mono pointer-events-none ${
                                    selectedCurrency === 'RMB'
                                      ? 'text-amber-300'
                                      : selectedCurrency === 'USD'
                                      ? 'text-emerald-300'
                                      : 'text-cyan-300'
                                  }`}
                                >
                                  {selectedCurrency === 'RMB' ? '¥' : selectedCurrency === 'USD' ? '$' : 'D'}
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={row.unitPriceInput}
                                  onChange={(e) =>
                                    updateRowField(row.rowId, (r) => ({ ...r, unitPriceInput: e.target.value }))
                                  }
                                  aria-label={`Unit Price row ${row.rowIndex}`}
                                  placeholder="0.00"
                                  className={`w-full bg-[#060a14] border rounded-lg pl-5 pr-2 py-1 text-xs font-mono text-right outline-none ${
                                    !(parseFloat(row.unitPriceInput) > 0)
                                      ? 'border-amber-500 text-amber-200'
                                      : 'border-slate-700 focus:border-cyan-400 text-emerald-300'
                                  }`}
                                />
                              </div>
                            </td>

                            {/* 7. Match Status */}
                            <td className="py-2 px-2.5 align-top">
                              {renderStatusBadge(row.status)}
                            </td>

                            {/* Remove Row */}
                            <td className="py-2 px-2 align-top text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  sound.playTick();
                                  setReviewedRows((prev) => prev.filter((x) => x.rowId !== row.rowId));
                                }}
                                aria-label={`Remove row ${row.rowIndex}`}
                                className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer Actions */}
      <div className="px-4 sm:px-6 py-3 bg-[#070c18] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        {step === 'upload' ? (
          <>
            <div className="text-[11px] text-slate-400">
              Select only Product Name + Unit Price columns. Existing records remain untouched until saved.
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isScanning}
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                Cancel
              </button>
              {reviewedRows.length > 0 && !isScanning && (
                <button
                  type="button"
                  onClick={() => setStep('review')}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
                >
                  {pendingOrErrorPagesCount === 0
                    ? `Return to Review (${reviewedRows.length})`
                    : `Review Extracted (${reviewedRows.length})`}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  sound.playTick();
                  setStep('upload');
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Adjust Columns / Add Pages</span>
              </button>
              <span className="text-[11px] text-slate-400 hidden sm:inline">
                Inherits {defaults.companyName || 'Batch Company'} · {defaults.shippingMethod === 'sea' ? 'By Sea' : 'By Air'} ·{' '}
                {selectedCurrency === 'RMB'
                  ? 'Yuan → China'
                  : selectedCurrency === 'USD'
                  ? 'USD + Cargo → USD+ Landed'
                  : 'Dirham → Dubai'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={summary.selectedCount === 0}
                onClick={handleConfirmAndImportProducts}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Confirm &amp; Import Products ({summary.selectedCount})</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
