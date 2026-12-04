import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ScanLine,
  Upload,
  FileImage,
  FileText,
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
  Info
} from 'lucide-react';
import { SparePartItem } from '../data/initialData';
import { BulkBatchDefaults, BulkDraftRow, BulkPricingContext } from '../utils/bulkProductEngine';
import {
  ExtractedInvoiceLine,
  InvoiceCurrencyChoice,
  DetectedInvoiceCurrency,
  ReviewedInvoiceRow,
  buildReviewedInvoiceRows,
  evaluateReviewedInvoiceRows,
  buildBulkDraftRowsFromInvoice
} from '../utils/invoiceScannerEngine';
import { GoogleSheetsService } from '../services/googleSheetsService';
import { sound } from '../services/soundService';

interface QueuedInvoiceFile {
  fileId: string;
  file: File;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  isPdf: boolean;
  status: 'pending' | 'scanning' | 'done' | 'error';
  errorMessage?: string;
  extractedCount: number;
}

interface InvoiceScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  parts: SparePartItem[];
  categories: string[];
  defaults: BulkBatchDefaults;
  existingDraftRows: BulkDraftRow[];
  pricingCtx: BulkPricingContext;
  onImportRows: (rows: BulkDraftRow[], skippedCount: number, duplicateCount: number) => void;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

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

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export const InvoiceScannerModal: React.FC<InvoiceScannerModalProps> = ({
  isOpen,
  onClose,
  parts,
  categories,
  defaults,
  existingDraftRows,
  pricingCtx,
  onImportRows
}) => {
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [queuedFiles, setQueuedFiles] = useState<QueuedInvoiceFile[]>([]);
  const [activePreviewIdx, setActivePreviewIdx] = useState<number>(0);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [currencyChoice, setCurrencyChoice] = useState<InvoiceCurrencyChoice>('auto');

  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<{ current: number; total: number; fileName: string } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [extractedLines, setExtractedLines] = useState<ExtractedInvoiceLine[]>([]);
  const [reviewedRows, setReviewedRows] = useState<ReviewedInvoiceRow[]>([]);
  const [filterNeedsReviewOnly, setFilterNeedsReviewOnly] = useState<boolean>(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeObjectUrlsRef = useRef<Set<string>>(new Set());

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

  // Clean up preview Object URLs on close or unmount so nothing persists locally
  useEffect(() => {
    if (!isOpen) {
      revokeAllUrls();
      setStep('upload');
      setQueuedFiles([]);
      setActivePreviewIdx(0);
      setZoomLevel(1);
      setIsDragging(false);
      setCurrencyChoice('auto');
      setIsScanning(false);
      setScanProgress(null);
      setUploadError(null);
      setExtractedLines([]);
      setReviewedRows([]);
      setFilterNeedsReviewOnly(false);
      setImportNotice(null);
    }
  }, [isOpen, revokeAllUrls]);

  useEffect(() => {
    return () => {
      revokeAllUrls();
    };
  }, [revokeAllUrls]);

  const appendFiles = useCallback((incoming: FileList | File[]) => {
    const arr = Array.from(incoming || []);
    if (arr.length === 0) return;

    const added: QueuedInvoiceFile[] = [];
    const rejections: string[] = [];

    for (const file of arr) {
      const mimeType = resolveMimeType(file);
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        rejections.push(`"${file.name}" is not a supported JPG, PNG, WEBP, or PDF invoice.`);
        continue;
      }
      if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
        rejections.push(`"${file.name}" exceeds the 15 MB per-file size limit.`);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      activeObjectUrlsRef.current.add(previewUrl);
      added.push({
        fileId: `invf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        fileName: file.name || `pasted-invoice-${Date.now()}.png`,
        mimeType,
        previewUrl,
        isPdf: mimeType === 'application/pdf',
        status: 'pending',
        extractedCount: 0
      });
    }

    if (rejections.length > 0) {
      sound.playWrong();
      setUploadError(rejections[0]);
    } else {
      setUploadError(null);
    }

    if (added.length > 0) {
      sound.playTick();
      setQueuedFiles((prev) => {
        const next = [...prev, ...added];
        if (prev.length === 0) setActivePreviewIdx(0);
        else setActivePreviewIdx(prev.length);
        return next;
      });
    }
  }, []);

  // Support Ctrl+V clipboard image paste anywhere inside the open modal
  useEffect(() => {
    if (!isOpen) return;
    const handlePaste = (e: ClipboardEvent) => {
      if (isScanning) return;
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
  }, [isOpen, isScanning, appendFiles, onClose]);

  const handleRemoveQueuedFile = (fileId: string) => {
    setQueuedFiles((prev) => {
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

  const scanFileSubset = async (targetFileIds?: Set<string>) => {
    const token = GoogleSheetsService.getAuthToken();
    if (!token) {
      sound.playWrong();
      setUploadError('Session expired. Unlock the application first and retry scanning.');
      return;
    }

    const targets = queuedFiles.filter((qf) =>
      targetFileIds ? targetFileIds.has(qf.fileId) : qf.status === 'pending' || qf.status === 'error'
    );
    if (targets.length === 0) {
      if (reviewedRows.length > 0) setStep('review');
      return;
    }

    sound.playTick();
    setIsScanning(true);
    setUploadError(null);

    let accumulatedLines = [...extractedLines];
    let scannedAtLeastOne = false;
    let hadFailure = false;

    for (let i = 0; i < targets.length; i++) {
      const item = targets[i];
      const fileIndex = queuedFiles.findIndex((qf) => qf.fileId === item.fileId);
      setScanProgress({ current: i + 1, total: targets.length, fileName: item.fileName });
      setQueuedFiles((prev) =>
        prev.map((qf) =>
          qf.fileId === item.fileId ? { ...qf, status: 'scanning', errorMessage: undefined } : qf
        )
      );

      try {
        const base64Data = await readFileAsBase64(item.file);
        const resp = await fetch('/api/invoice/scan', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            fileName: item.fileName,
            mimeType: item.mimeType,
            base64Data,
            currencyHint: currencyChoice
          })
        });

        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.success) {
          throw new Error(json?.message || `Scan failed (${resp.status}). Please retry.`);
        }

        const rawLines = Array.isArray(json.data?.lines) ? json.data.lines : [];
        if (rawLines.length === 0) {
          throw new Error(`No product rows were detected inside "${item.fileName}". Check image clarity or crop closer.`);
        }

        const mappedLines: ExtractedInvoiceLine[] = rawLines.map((ln: any, idx: number) => ({
          lineId: `${item.fileId}-ln-${idx}`,
          sourceFileIndex: fileIndex >= 0 ? fileIndex : i,
          sourceFileName: item.fileName,
          originalName: String(ln.originalName || ''),
          modelCode: String(ln.modelCode || ''),
          brand: String(ln.brand || ''),
          partType: String(ln.partType || ''),
          unitPrice: typeof ln.unitPrice === 'number' ? ln.unitPrice : null,
          detectedCurrency:
            ln.currency === 'AED' || ln.currency === 'RMB' ? ln.currency : 'UNKNOWN',
          quantity: typeof ln.quantity === 'number' ? ln.quantity : null,
          lineTotal: typeof ln.lineTotal === 'number' ? ln.lineTotal : null,
          aiNeedsReview: Boolean(ln.needsReview),
          uncertainReason: ln.uncertainReason ? String(ln.uncertainReason) : undefined
        }));

        accumulatedLines = [
          ...accumulatedLines.filter((existing) => !existing.lineId.startsWith(`${item.fileId}-ln-`)),
          ...mappedLines
        ];
        scannedAtLeastOne = true;

        setQueuedFiles((prev) =>
          prev.map((qf) =>
            qf.fileId === item.fileId
              ? { ...qf, status: 'done', extractedCount: mappedLines.length, errorMessage: undefined }
              : qf
          )
        );
      } catch (err: unknown) {
        hadFailure = true;
        const msg = err instanceof Error ? err.message : 'Failed to scan invoice file.';
        setQueuedFiles((prev) =>
          prev.map((qf) =>
            qf.fileId === item.fileId ? { ...qf, status: 'error', errorMessage: msg } : qf
          )
        );
      }
    }

    setExtractedLines(accumulatedLines);
    if (accumulatedLines.length > 0) {
      const built = buildReviewedInvoiceRows(
        accumulatedLines,
        currencyChoice,
        parts,
        categories,
        existingDraftRows,
        defaults
      );
      setReviewedRows(built.rows);
      if (scannedAtLeastOne && !hadFailure) {
        setStep('review');
      } else if (scannedAtLeastOne && hadFailure) {
        setUploadError('Some files succeeded and are ready for review, while failed files can be retried.');
      }
    } else if (hadFailure) {
      sound.playWrong();
      setUploadError('Scanning failed. Check error details on the file(s) below and click Retry Scan.');
    }

    setIsScanning(false);
    setScanProgress(null);
  };

  // Re-evaluate dynamically whenever rows or existing draft/defaults change
  const { rows: evaluatedRows, summary } = useMemo(
    () => evaluateReviewedInvoiceRows(reviewedRows, existingDraftRows, defaults.companyName, defaults.shippingMethod),
    [reviewedRows, existingDraftRows, defaults.companyName, defaults.shippingMethod]
  );

  const visibleRows = useMemo(
    () => (filterNeedsReviewOnly ? evaluatedRows.filter((r) => r.status === 'needs_review') : evaluatedRows),
    [evaluatedRows, filterNeedsReviewOnly]
  );

  const failedFilesCount = useMemo(
    () => queuedFiles.filter((f) => f.status === 'error').length,
    [queuedFiles]
  );

  const pendingOrErrorFilesCount = useMemo(
    () => queuedFiles.filter((f) => f.status === 'pending' || f.status === 'error').length,
    [queuedFiles]
  );

  const unknownCurrencySelectedCount = useMemo(
    () =>
      evaluatedRows.filter(
        (r) => r.selected && r.currency !== 'AED' && r.currency !== 'RMB'
      ).length,
    [evaluatedRows]
  );

  const updateRowField = (rowId: string, updater: (r: ReviewedInvoiceRow) => ReviewedInvoiceRow) => {
    setImportNotice(null);
    setReviewedRows((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const handleCurrencyChoiceChange = (nextChoice: InvoiceCurrencyChoice) => {
    setCurrencyChoice(nextChoice);
    setImportNotice(null);
    if (nextChoice === 'AED' || nextChoice === 'RMB') {
      setReviewedRows((prev) =>
        prev.map((r) => ({
          ...r,
          currency: nextChoice
        }))
      );
    } else if (extractedLines.length > 0) {
      // Restore detected currencies when returning to Auto
      const lineMap = new Map(extractedLines.map((l) => [l.lineId, l]));
      setReviewedRows((prev) =>
        prev.map((r) => {
          const orig = lineMap.get(r.rowId);
          return orig ? { ...r, currency: orig.detectedCurrency } : r;
        })
      );
    }
  };

  const handleApplyCurrencyToUnknowns = (target: 'AED' | 'RMB') => {
    sound.playTick();
    setImportNotice(null);
    setReviewedRows((prev) =>
      prev.map((r) => (r.currency === 'UNKNOWN' ? { ...r, currency: target } : r))
    );
  };

  const handleCandidateSelect = (rowId: string, candidateId: string) => {
    updateRowField(rowId, (r) => {
      if (!candidateId) {
        return {
          ...r,
          matchedPart: null,
          matchConfidence: r.matchCandidates.length > 1 ? 'ambiguous' : 'none',
          differentCompanyOrShipmentNotice: null
        };
      }
      const picked = r.matchCandidates.find((c) => c.id === candidateId) || null;
      if (!picked) return r;
      const pickedCompany = (picked.companyName || '').toLowerCase().trim();
      const diffComp =
        (defaults.companyName &&
          pickedCompany !== defaults.companyName.toLowerCase().trim()) ||
        picked.shippingMethod !== defaults.shippingMethod;
      const notice = diffComp
        ? `Catalog item belongs to ${picked.companyName || 'Another Supplier'} (${picked.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}) — importing adds separate SKU without overwriting.`
        : null;
      return {
        ...r,
        matchedPart: picked,
        matchConfidence: 'exact',
        editedName: picked.name,
        cat: picked.cat || r.cat,
        differentCompanyOrShipmentNotice: notice
      };
    });
  };

  const handleToggleSelectAll = () => {
    const allChecked = evaluatedRows.length > 0 && evaluatedRows.every((r) => r.selected);
    setReviewedRows((prev) => prev.map((r) => ({ ...r, selected: !allChecked })));
  };

  const handleRemoveReviewedRow = (rowId: string) => {
    sound.playTick();
    setReviewedRows((prev) => prev.filter((r) => r.rowId !== rowId));
  };

  const handleConfirmImport = () => {
    const selectedRows = evaluatedRows.filter((r) => r.selected);
    if (selectedRows.length === 0) {
      sound.playWrong();
      setImportNotice('Select at least one invoice row to import.');
      return;
    }

    const unconfirmedCurrencyRows = selectedRows.filter(
      (r) => r.currency !== 'AED' && r.currency !== 'RMB'
    );
    if (unconfirmedCurrencyRows.length > 0) {
      sound.playWrong();
      setImportNotice(
        `${unconfirmedCurrencyRows.length} selected row${unconfirmedCurrencyRows.length === 1 ? ' needs' : 's need'} manual currency confirmation (AED or RMB) before importing.`
      );
      return;
    }

    const blockedRows = selectedRows.filter((r) => r.status === 'needs_review');
    if (blockedRows.length > 0) {
      sound.playWrong();
      setImportNotice(
        `${blockedRows.length} selected row${blockedRows.length === 1 ? ' still needs' : 's still need'} review (missing name, unit price, category, or ambiguous variant). Fix or uncheck before importing.`
      );
      return;
    }

    const { importedRows, skippedCount } = buildBulkDraftRowsFromInvoice(
      evaluatedRows,
      defaults,
      pricingCtx,
      existingDraftRows
    );

    if (importedRows.length === 0) {
      sound.playWrong();
      setImportNotice(
        skippedCount > 0
          ? 'All selected rows are already in your Bulk Entry draft.'
          : 'No valid rows selected for import.'
      );
      return;
    }

    sound.playCorrect();
    onImportRows(importedRows, skippedCount, summary.duplicateCount);
    onClose();
  };

  if (!isOpen) return null;

  const activeFile = queuedFiles[activePreviewIdx] || null;

  const renderStatusBadge = (status: ReviewedInvoiceRow['status']) => {
    switch (status) {
      case 'exact':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-600/60 text-emerald-300 text-[10px] font-bold whitespace-nowrap">
            Exact Match
          </span>
        );
      case 'possible':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-950/90 border border-cyan-600/60 text-cyan-300 text-[10px] font-bold whitespace-nowrap">
            Possible Match
          </span>
        );
      case 'needs_review':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/90 border border-amber-500/70 text-amber-300 text-[10px] font-bold whitespace-nowrap">
            Needs Review
          </span>
        );
      case 'duplicate':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-950/90 border border-rose-600/60 text-rose-300 text-[10px] font-bold whitespace-nowrap">
            Duplicate
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-950/90 border border-indigo-500/60 text-indigo-300 text-[10px] font-bold whitespace-nowrap">
            New Product
          </span>
        );
    }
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
                {step === 'upload' ? 'Step 1 · Upload & Extract' : 'Step 2 · Verify & Import'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Supports English, Chinese &amp; mixed invoices (JPG, PNG, WEBP, PDF, Ctrl+V paste) · Temporary scan only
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

      {/* Main Content */}
      <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-12 overflow-hidden">
        {/* Left Preview Column (shown when files exist) */}
        {queuedFiles.length > 0 && (
          <div className={`${step === 'upload' ? 'lg:col-span-6' : 'lg:col-span-4'} flex flex-col border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#060b16] min-h-[240px] lg:min-h-0 overflow-hidden`}>
            {/* Preview Controls */}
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
                <span className="text-[11px] font-mono text-cyan-300 truncate max-w-[160px]">
                  {activePreviewIdx + 1}/{queuedFiles.length} · {activeFile?.fileName}
                </span>
                <button
                  type="button"
                  disabled={activePreviewIdx >= queuedFiles.length - 1}
                  onClick={() => {
                    setActivePreviewIdx((i) => Math.min(queuedFiles.length - 1, i + 1));
                    setZoomLevel(1);
                  }}
                  aria-label="Next invoice page"
                  className="p-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {!activeFile?.isPdf && (
                <div className="flex items-center gap-1">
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
              )}
            </div>

            {/* Preview Viewport */}
            <div className="flex-1 min-h-0 overflow-auto p-3 flex items-start justify-center bg-[#040811]">
              {activeFile && (
                activeFile.isPdf ? (
                  <iframe
                    src={activeFile.previewUrl}
                    title={`Invoice PDF preview: ${activeFile.fileName}`}
                    className="w-full h-full min-h-[260px] rounded-xl border border-slate-800 bg-white"
                  />
                ) : (
                  <img
                    src={activeFile.previewUrl}
                    alt={`Original invoice: ${activeFile.fileName}`}
                    style={{ width: `${Math.round(zoomLevel * 100)}%`, maxWidth: 'none' }}
                    className="rounded-lg border border-slate-800 shadow-lg select-none"
                  />
                )
              )}
            </div>

            {/* File Thumbnails / Status Switcher */}
            {queuedFiles.length > 1 && (
              <div className="px-3 py-2 bg-[#080f1f] border-t border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0">
                {queuedFiles.map((qf, idx) => (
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
                    {qf.status === 'done' && ` (${qf.extractedCount})`}
                    {qf.status === 'error' && ' !'}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Right Workspace Column */}
        <div
          className={`${
            queuedFiles.length === 0
              ? 'lg:col-span-12'
              : step === 'upload'
              ? 'lg:col-span-6'
              : 'lg:col-span-8'
          } flex flex-col min-h-0 overflow-hidden bg-[#070d1a]`}
        >
          {step === 'upload' && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
              {/* Currency Selection Bar */}
              <div className="p-3.5 rounded-2xl bg-[#0a1224] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-cyan-300 uppercase tracking-wider">
                    Invoice Currency Rule
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    AED populates Dirham (Dubai) · RMB populates Yuan (China). Auto mode never guesses hidden currencies.
                  </p>
                </div>
                <select
                  aria-label="Invoice currency selection"
                  value={currencyChoice}
                  disabled={isScanning}
                  onChange={(e) => handleCurrencyChoiceChange(e.target.value as InvoiceCurrencyChoice)}
                  className="bg-[#070c18] border border-cyan-600/50 focus:border-cyan-400 rounded-xl px-3 py-2 text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  <option value="auto">Auto Detect Currency</option>
                  <option value="AED">AED — Dirham (Dubai)</option>
                  <option value="RMB">RMB — Yuan (China)</option>
                </select>
              </div>

              {/* Dropzone & Clipboard Paste */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer?.files) appendFiles(e.dataTransfer.files);
                }}
                className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
                  isDragging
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
                <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mb-3">
                  <Upload className="w-6 h-6 text-cyan-300" />
                </div>
                <h3 className="text-sm font-bold text-white">
                  Drop supplier invoices here, paste a screenshot (Ctrl+V), or browse files
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Multi-file upload supported · JPG, PNG, WEBP, PDF up to 15 MB per file
                </p>
                <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
                  >
                    Select Invoice Files
                  </button>
                </div>
              </div>

              {uploadError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-200 text-xs flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{uploadError}</span>
                  </span>
                  {failedFilesCount > 0 && (
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => {
                        const errIds = new Set(queuedFiles.filter((f) => f.status === 'error').map((f) => f.fileId));
                        scanFileSubset(errIds);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-bold cursor-pointer shrink-0 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry Scan
                    </button>
                  )}
                </div>
              )}

              {/* Live Scanning Progress */}
              {isScanning && scanProgress && (
                <div className="p-3.5 rounded-xl bg-indigo-950/70 border border-indigo-500/50 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-indigo-200">
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-cyan-300" />
                      Scanning invoice {scanProgress.current} of {scanProgress.total}: {scanProgress.fileName}
                    </span>
                    <span className="font-mono text-cyan-300">
                      {Math.round((scanProgress.current / Math.max(1, scanProgress.total)) * 100)}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-900 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-cyan-500 to-teal-400 transition-all duration-200"
                      style={{ width: `${Math.round((scanProgress.current / Math.max(1, scanProgress.total)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Queued Files List */}
              {queuedFiles.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Queued Invoices ({queuedFiles.length})
                  </div>
                  <div className="space-y-1.5">
                    {queuedFiles.map((qf, idx) => (
                      <div
                        key={qf.fileId}
                        onClick={() => {
                          setActivePreviewIdx(idx);
                          setZoomLevel(1);
                        }}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          idx === activePreviewIdx
                            ? 'bg-cyan-950/40 border-cyan-500/60'
                            : 'bg-[#091020] border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {qf.isPdf ? (
                            <FileText className="w-4 h-4 text-indigo-300 shrink-0" />
                          ) : (
                            <FileImage className="w-4 h-4 text-cyan-300 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{qf.fileName}</div>
                            {qf.errorMessage && (
                              <div className="text-[11px] text-rose-300 truncate">{qf.errorMessage}</div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {qf.status === 'scanning' && (
                            <span className="text-[11px] font-mono text-cyan-300 flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" /> Scanning...
                            </span>
                          )}
                          {qf.status === 'done' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-950 border border-emerald-600/60 text-emerald-300">
                              {qf.extractedCount} items
                            </span>
                          )}
                          {qf.status === 'error' && (
                            <button
                              type="button"
                              disabled={isScanning}
                              onClick={(e) => {
                                e.stopPropagation();
                                scanFileSubset(new Set([qf.fileId]));
                              }}
                              className="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800 border border-rose-500/60 text-rose-200 text-[10px] font-bold cursor-pointer"
                            >
                              Retry Scan
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isScanning}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveQueuedFile(qf.fileId);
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
            </div>
          )}

          {step === 'review' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Summary Metrics & Filter Bar */}
              <div className="px-3 sm:px-4 py-2.5 bg-[#091020] border-b border-slate-800 space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-200 font-mono">
                      Extracted: <strong>{summary.totalExtracted}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/50 text-emerald-300 font-mono">
                      Exact: <strong>{summary.exactMatches}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-cyan-950/60 border border-cyan-700/50 text-cyan-300 font-mono">
                      Possible: <strong>{summary.possibleMatches}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded bg-indigo-950/60 border border-indigo-700/50 text-indigo-300 font-mono">
                      New: <strong>{summary.newProducts}</strong>
                    </span>
                    {summary.needsReviewCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-600/60 text-amber-300 font-mono">
                        Needs Review: <strong>{summary.needsReviewCount}</strong>
                      </span>
                    )}
                    {summary.duplicateCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-rose-950/70 border border-rose-600/60 text-rose-300 font-mono">
                        Duplicate: <strong>{summary.duplicateCount}</strong>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setFilterNeedsReviewOnly((v) => !v)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                        filterNeedsReviewOnly
                          ? 'bg-amber-950/80 border-amber-500 text-amber-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Filter className="w-3 h-3" />
                      <span>Needs Review ({summary.needsReviewCount})</span>
                    </button>

                    <select
                      aria-label="Bulk invoice currency override"
                      value={currencyChoice}
                      onChange={(e) => handleCurrencyChoiceChange(e.target.value as InvoiceCurrencyChoice)}
                      className="bg-[#070c18] border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 outline-none cursor-pointer"
                    >
                      <option value="auto">Currency: Auto Detected</option>
                      <option value="AED">Currency: Force All AED</option>
                      <option value="RMB">Currency: Force All RMB</option>
                    </select>
                  </div>
                </div>

                {unknownCurrencySelectedCount > 0 && (
                  <div className="px-3 py-2 rounded-xl bg-amber-950/70 border border-amber-500/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>
                        <strong>{unknownCurrencySelectedCount}</strong> row{unknownCurrencySelectedCount === 1 ? ' has' : 's have'} unconfirmed currency. Select currency explicitly:
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleApplyCurrencyToUnknowns('AED')}
                        className="px-2.5 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Confirm Unknown as AED (Dirham)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApplyCurrencyToUnknowns('RMB')}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Confirm Unknown as RMB (Yuan)
                      </button>
                    </div>
                  </div>
                )}

                {importNotice && (
                  <div className="px-3 py-2 rounded-xl bg-rose-950/70 border border-rose-500/60 text-xs text-rose-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{importNotice}</span>
                  </div>
                )}
              </div>

              {/* Compact Review Table */}
              <div className="flex-1 min-h-0 overflow-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#0b1326] border-b border-slate-800 text-[10px] font-bold uppercase text-slate-400">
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
                      <th className="py-2 px-2.5 min-w-[170px]">Extracted Invoice Line</th>
                      <th className="py-2 px-2.5 min-w-[180px]">Catalog Match / Final Name</th>
                      <th className="py-2 px-2.5 min-w-[140px]">Category</th>
                      <th className="py-2 px-2.5 w-24 text-right">Unit Price</th>
                      <th className="py-2 px-2.5 w-24">Currency</th>
                      <th className="py-2 px-2.5 w-24 text-center" title="Temporary verification only — never saved to catalog">
                        Qty (Verify)
                      </th>
                      <th className="py-2 px-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {visibleRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                          No rows match the current filter.
                        </td>
                      </tr>
                    ) : (
                      visibleRows.map((row) => (
                        <tr
                          key={row.rowId}
                          className={`transition-colors ${
                            !row.selected
                              ? 'opacity-50 bg-[#060a14]'
                              : row.status === 'needs_review'
                              ? 'bg-amber-950/15 hover:bg-amber-950/25'
                              : row.status === 'duplicate'
                              ? 'bg-rose-950/15 hover:bg-rose-950/25'
                              : 'hover:bg-[#0b1426]'
                          }`}
                        >
                          <td className="py-2 px-2.5 text-center align-top">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                updateRowField(row.rowId, (r) => ({ ...r, selected: e.target.checked }))
                              }
                              aria-label={`Select ${row.editedName || row.originalName}`}
                              className="mt-1 accent-cyan-500 cursor-pointer"
                            />
                          </td>

                          {/* Original Invoice Name + Status */}
                          <td className="py-2 px-2.5 align-top space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {renderStatusBadge(row.status)}
                              {row.brand && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-900 border border-slate-700 text-slate-300">
                                  {row.brand}
                                </span>
                              )}
                            </div>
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

                          {/* Matched Catalog Product + Editable Final Name */}
                          <td className="py-2 px-2.5 align-top space-y-1.5">
                            <input
                              type="text"
                              value={row.editedName}
                              onChange={(e) =>
                                updateRowField(row.rowId, (r) => ({ ...r, editedName: e.target.value }))
                              }
                              aria-label="Product Name"
                              placeholder="Final product name..."
                              className="w-full bg-[#060a14] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-xs font-semibold text-white outline-none"
                            />

                            {row.matchCandidates.length > 0 && (
                              <select
                                aria-label="Catalog match candidate"
                                value={row.matchedPart ? row.matchedPart.id : ''}
                                onChange={(e) => handleCandidateSelect(row.rowId, e.target.value)}
                                className="w-full bg-[#081020] border border-slate-700/80 rounded-lg px-2 py-1 text-[10px] text-cyan-200 outline-none cursor-pointer"
                              >
                                <option value="">
                                  {row.matchConfidence === 'ambiguous'
                                    ? `Choose from ${row.matchCandidates.length} variants (or keep new)...`
                                    : '+ Keep as New Product'}
                                </option>
                                {row.matchCandidates.map((cand) => (
                                  <option key={cand.id} value={cand.id}>
                                    {cand.name} [{cand.cat}] ({cand.companyName || '—'} · {cand.shippingMethod === 'sea' ? 'Sea' : 'Air'})
                                  </option>
                                ))}
                              </select>
                            )}

                            {row.differentCompanyOrShipmentNotice && (
                              <div className="text-[10px] text-cyan-300/90 flex items-start gap-1">
                                <Info className="w-3 h-3 shrink-0 mt-0.5" />
                                <span>{row.differentCompanyOrShipmentNotice}</span>
                              </div>
                            )}
                          </td>

                          {/* Category */}
                          <td className="py-2 px-2.5 align-top">
                            <select
                              aria-label="Category"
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

                          {/* Unit Price */}
                          <td className="py-2 px-2.5 align-top">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={row.unitPriceInput}
                              onChange={(e) =>
                                updateRowField(row.rowId, (r) => ({ ...r, unitPriceInput: e.target.value }))
                              }
                              aria-label="Unit Price"
                              placeholder="0.00"
                              className={`w-full bg-[#060a14] border rounded-lg px-2 py-1 text-xs font-mono text-right outline-none ${
                                !(parseFloat(row.unitPriceInput) > 0)
                                  ? 'border-amber-500 text-amber-200'
                                  : 'border-slate-700 focus:border-cyan-400 text-emerald-300'
                              }`}
                            />
                          </td>

                          {/* Currency */}
                          <td className="py-2 px-2.5 align-top">
                            <select
                              aria-label="Row Currency"
                              value={row.currency}
                              onChange={(e) =>
                                updateRowField(row.rowId, (r) => ({
                                  ...r,
                                  currency: e.target.value as DetectedInvoiceCurrency
                                }))
                              }
                              className={`w-full bg-[#060a14] border rounded-lg px-2 py-1 text-xs font-mono outline-none cursor-pointer ${
                                row.currency === 'UNKNOWN'
                                  ? 'border-amber-500 text-amber-300'
                                  : row.currency === 'RMB'
                                  ? 'border-amber-600/50 text-amber-300'
                                  : 'border-cyan-600/50 text-cyan-300'
                              }`}
                            >
                              <option value="UNKNOWN">Select...</option>
                              <option value="AED">AED (D)</option>
                              <option value="RMB">RMB (¥)</option>
                            </select>
                          </td>

                          {/* Temporary Quantity Verification */}
                          <td className="py-2 px-2.5 align-top text-center font-mono text-[11px] text-slate-300">
                            <div>{row.quantity !== null ? `${row.quantity} pcs` : '—'}</div>
                            {row.lineTotal !== null && (
                              <div className="text-[9px] text-slate-500">Tot: {row.lineTotal}</div>
                            )}
                          </td>

                          {/* Remove Row */}
                          <td className="py-2 px-2 align-top text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveReviewedRow(row.rowId)}
                              aria-label="Remove extracted row"
                              className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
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
              Scanned rows open in a review table first — nothing saves to Google Sheets until confirmed.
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
              {reviewedRows.length > 0 && pendingOrErrorFilesCount === 0 && (
                <button
                  type="button"
                  onClick={() => setStep('review')}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
                >
                  Open Review ({reviewedRows.length})
                </button>
              )}
              <button
                type="button"
                disabled={isScanning || queuedFiles.length === 0 || pendingOrErrorFilesCount === 0}
                onClick={() => scanFileSubset()}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {isScanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{isScanning ? 'Scanning...' : `Scan Invoice with AI (${pendingOrErrorFilesCount})`}</span>
              </button>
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
                <span>Add / Re-scan Files</span>
              </button>
              <span className="text-[11px] text-slate-400 hidden sm:inline">
                Batch supplier ({defaults.companyName || 'Not set'}) &amp; cargo ({defaults.shippingMethod === 'sea' ? 'Sea' : 'Air'}) apply automatically.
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
                onClick={handleConfirmImport}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Import to Bulk Entry ({summary.selectedCount})</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
