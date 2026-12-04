import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Plus,
  Layers,
  Copy,
  Trash2,
  ClipboardPaste,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Building2,
  Plane,
  Ship,
  TrendingUp,
  TrendingDown,
  Loader2,
  FileSpreadsheet,
  ShieldAlert,
  Eye,
  ScanLine,
  Database
} from 'lucide-react';
import {
  SparePartItem,
  RegisteredCompany,
  detectOriginFromCompany
} from '../data/initialData';
import {
  BulkIdFormat,
  BulkBatchDefaults,
  BulkPriceDefaults,
  BulkPriceApplyMode,
  BulkDraftRow,
  BulkEvaluatedRow,
  BulkPricingContext,
  BULK_AUTO_DETECT_CATEGORY,
  isAutoDetectCategoryMode,
  suggestCategoryForProductName,
  getTodayIsoDate,
  createEmptyBulkDraftRow,
  computeBulkDefaultUsdPreview,
  recalculateBulkRowFields,
  applyBatchDefaultsToRows,
  applyBulkPriceSettingsToRows,
  countBulkPriceManualConflicts,
  hasRowManualOverrides,
  isBulkDraftRowEmpty,
  searchCatalogSuggestions,
  applyExistingSuggestionToRow,
  evaluateBulkRows,
  buildPartFromEvaluatedRow,
  parseBulkPasteText,
  saveBulkDraftLocal,
  loadBulkDraftLocal
} from '../utils/bulkProductEngine';
import {
  NajiSalesRowFeedback,
  NajiSalesCompletionSummary,
  NajiSalesSuggestion,
  applyFillNajiSalesToRows,
  computeDraftRowUsdCost,
  countManualSalesOverwriteConflicts,
  formatNajiSalesPrice,
  getRowLossWarning
} from '../utils/najiSalesFillEngine';
import { InvoiceScannerModal } from './InvoiceScannerModal';
import { sound } from '../services/soundService';

export interface BulkSaveRowResult {
  success: boolean;
  action: 'added' | 'updated';
  product?: SparePartItem;
  message: string;
  errorCode?: string;
}

export interface BulkCommittedEntry {
  item: SparePartItem;
  action: 'added' | 'updated';
  existingPart: SparePartItem | null;
}

interface BulkAddPartsModalProps {
  isOpen: boolean;
  onClose: () => void;
  parts: SparePartItem[];
  archivedParts: SparePartItem[];
  categories: string[];
  availableCompanies: string[];
  registeredCompanies: RegisteredCompany[];
  yuanRate: number;
  airCargoRate: number;
  seaCargoRate: number;
  onSaveBulkRowToSheet: (args: {
    item: SparePartItem;
    intent: 'add' | 'update';
    existingPart: SparePartItem | null;
    requestId: string;
  }) => Promise<BulkSaveRowResult>;
  onCommitBulkResults: (entries: BulkCommittedEntry[]) => void;
  onRefreshAfterBulkSync?: () => Promise<void>;
  onViewSavedProducts?: (firstSavedName?: string) => void;
}

type ModalStep = 'edit' | 'review' | 'report';

interface BatchRunReport {
  totalSubmitted: number;
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  failedItems: { draftId: string; name: string; id: string; error: string }[];
  firstSavedName?: string;
}

export const BulkAddPartsModal: React.FC<BulkAddPartsModalProps> = ({
  isOpen,
  onClose,
  parts,
  archivedParts,
  categories,
  availableCompanies,
  registeredCompanies,
  yuanRate,
  airCargoRate,
  seaCargoRate,
  onSaveBulkRowToSheet,
  onCommitBulkResults,
  onRefreshAfterBulkSync,
  onViewSavedProducts
}) => {
  const safeYuan = yuanRate && Number.isFinite(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;
  const safeAir = typeof airCargoRate === 'number' && !Number.isNaN(airCargoRate) && airCargoRate >= 0 ? airCargoRate : 0.65;
  const safeSea = typeof seaCargoRate === 'number' && !Number.isNaN(seaCargoRate) && seaCargoRate >= 0 ? seaCargoRate : 0.2;

  const initialDefaults = (): BulkBatchDefaults => ({
    companyName: '',
    category: BULK_AUTO_DETECT_CATEGORY,
    origin: 'Dubai',
    shippingMethod: 'air',
    airCargoRate: safeAir,
    seaCargoRate: safeSea,
    idFormat: 'DX-000001',
    dateAdded: getTodayIsoDate()
  });

  const initialPriceDefaults = (): BulkPriceDefaults => ({
    defaultDirham: '',
    defaultYuan: '',
    defaultSales: '',
    autoApplyToNewRows: true
  });

  const [step, setStep] = useState<ModalStep>('edit');
  const [defaults, setDefaults] = useState<BulkBatchDefaults>(initialDefaults);
  const [priceDefaults, setPriceDefaults] = useState<BulkPriceDefaults>(() => {
    const saved = loadBulkDraftLocal();
    return saved?.priceDefaults || initialPriceDefaults();
  });
  const [rows, setRows] = useState<BulkDraftRow[]>(() => {
    const saved = loadBulkDraftLocal();
    if (saved && saved.rows.length > 0) return saved.rows;
    return [createEmptyBulkDraftRow(initialDefaults()), createEmptyBulkDraftRow(initialDefaults()), createEmptyBulkDraftRow(initialDefaults())];
  });

  const [bulkPriceApplyMode, setBulkPriceApplyMode] = useState<BulkPriceApplyMode>('all');
  const [selectedDraftIds, setSelectedDraftIds] = useState<Set<string>>(new Set());
  const [bulkPriceNotice, setBulkPriceNotice] = useState<string | null>(null);
  const [pendingPriceOverwriteCount, setPendingPriceOverwriteCount] = useState<number | null>(null);

  const [restoredDraftNotice, setRestoredDraftNotice] = useState(false);
  const [showBatchSettings, setShowBatchSettings] = useState(true);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [expandedDraftIds, setExpandedDraftIds] = useState<Set<string>>(new Set());
  const [activeAutocompleteDraftId, setActiveAutocompleteDraftId] = useState<string | null>(null);
  const [autocompleteIdx, setAutocompleteIdx] = useState<number>(-1);
  const [activeCell, setActiveCell] = useState<{ rowIdx: number; colIdx: number } | null>(null);
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; colIdx: number } | null>(null);
  const [confirmClearDraft, setConfirmClearDraft] = useState(false);
  const [confirmCloseUnsaved, setConfirmCloseUnsaved] = useState(false);
  const [confirmReplaceOverrides, setConfirmReplaceOverrides] = useState(false);
  const [showInvoiceScanner, setShowInvoiceScanner] = useState(false);
  const [najiSalesFeedback, setNajiSalesFeedback] = useState<Record<string, NajiSalesRowFeedback>>({});
  const [najiSalesSummary, setNajiSalesSummary] = useState<NajiSalesCompletionSummary | null>(null);
  const [pendingNajiManualConflicts, setPendingNajiManualConflicts] = useState<number | null>(null);

  // Submission progress state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState<{ current: number; total: number; currentName: string } | null>(null);
  const [runReport, setRunReport] = useState<BatchRunReport | null>(null);

  const isSubmittingRef = useRef(false);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushDraftToStorage = useCallback((d: BulkBatchDefaults, rList: BulkDraftRow[], pd?: BulkPriceDefaults) => {
    const hasMeaningfulDraft = rList.some(
      (r) => !isBulkDraftRowEmpty(r) && r.syncState !== 'synced_added' && r.syncState !== 'synced_updated'
    );
    if (hasMeaningfulDraft) {
      saveBulkDraftLocal({
        updatedAt: new Date().toISOString(),
        defaults: d,
        priceDefaults: pd,
        rows: rList
      });
    } else if (rList.every((r) => isBulkDraftRowEmpty(r) || r.syncState === 'synced_added' || r.syncState === 'synced_updated')) {
      saveBulkDraftLocal(null);
    }
  }, []);

  // Lock background page scroll while modal is open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [isOpen]);

  // Restore saved draft when opening modal
  useEffect(() => {
    if (!isOpen) return;
    const saved = loadBulkDraftLocal();
    if (saved && saved.rows.length > 0 && saved.rows.some((r) => !isBulkDraftRowEmpty(r) && r.syncState !== 'synced_added' && r.syncState !== 'synced_updated')) {
      setDefaults({
        ...saved.defaults,
        category: saved.defaults.category || BULK_AUTO_DETECT_CATEGORY
      });
      if (saved.priceDefaults) setPriceDefaults(saved.priceDefaults);
      setRows(saved.rows);
      setRestoredDraftNotice(true);
    } else {
      setRestoredDraftNotice(false);
    }
    setStep('edit');
    setConfirmClearDraft(false);
    setConfirmCloseUnsaved(false);
    setConfirmReplaceOverrides(false);
    setPendingPriceOverwriteCount(null);
    setBulkPriceNotice(null);
    setActiveAutocompleteDraftId(null);
    setAutocompleteIdx(-1);
    setActiveCell(null);
    setEditingCell(null);
    setRunReport(null);
    setShowInvoiceScanner(false);
    setNajiSalesFeedback({});
    setNajiSalesSummary(null);
    setPendingNajiManualConflicts(null);
  }, [isOpen]);

  // Keep local draft safely persisted while editing (debounced for 48-100+ row typing smoothness)
  useEffect(() => {
    if (!isOpen) return;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = setTimeout(() => {
      flushDraftToStorage(defaults, rows, priceDefaults);
    }, 300);
    return () => {
      if (draftSaveTimerRef.current) {
        clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, [rows, defaults, priceDefaults, isOpen, flushDraftToStorage]);

  const pricingCtx: BulkPricingContext = useMemo(
    () => ({
      yuanRate: safeYuan,
      airCargoRate: defaults.airCargoRate,
      seaCargoRate: defaults.seaCargoRate,
      companies: registeredCompanies
    }),
    [safeYuan, defaults.airCargoRate, defaults.seaCargoRate, registeredCompanies]
  );

  const computedDefaultUsdPreview = useMemo(
    () => computeBulkDefaultUsdPreview(defaults, priceDefaults, safeYuan),
    [defaults, priceDefaults, safeYuan]
  );

  const { evaluated, summary } = useMemo(
    () => evaluateBulkRows(rows, parts, archivedParts, defaults, safeYuan),
    [rows, parts, archivedParts, defaults, safeYuan]
  );

  const hasUnsavedNonEmptyRows = useMemo(
    () =>
      rows.some(
        (r) => !isBulkDraftRowEmpty(r) && r.syncState !== 'synced_added' && r.syncState !== 'synced_updated'
      ),
    [rows]
  );

  const unsyncedRowIds = useMemo(
    () =>
      rows
        .filter((r) => r.syncState !== 'synced_added' && r.syncState !== 'synced_updated')
        .map((r) => r.draftId),
    [rows]
  );

  const selectedUnsyncedCount = useMemo(
    () => unsyncedRowIds.filter((id) => selectedDraftIds.has(id)).length,
    [unsyncedRowIds, selectedDraftIds]
  );

  const allUnsyncedSelected =
    unsyncedRowIds.length > 0 && selectedUnsyncedCount === unsyncedRowIds.length;

  const isAutoDetectMode = isAutoDetectCategoryMode(defaults.category);

  // Scroll highlighted autocomplete item into view when using ArrowUp/ArrowDown
  useEffect(() => {
    if (!activeAutocompleteDraftId || autocompleteIdx < 0 || typeof document === 'undefined') return;
    const container = tableScrollRef.current || document;
    const el = container.querySelector<HTMLElement>(
      `[data-autocomplete-draft="${activeAutocompleteDraftId}"][data-autocomplete-idx="${autocompleteIdx}"]`
    );
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeAutocompleteDraftId, autocompleteIdx]);

  if (!isOpen) return null;

  const focusCell = (rowIdx: number, colIdx: number, enterEditMode: boolean = false) => {
    setActiveCell({ rowIdx, colIdx });
    setEditingCell(enterEditMode ? { rowIdx, colIdx } : null);
    requestAnimationFrame(() => {
      const container = tableScrollRef.current || document;
      const el = container.querySelector<HTMLElement>(
        `[data-bulk-row="${rowIdx}"][data-bulk-col="${colIdx}"]`
      );
      if (el) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (enterEditMode && el instanceof HTMLInputElement && el.type !== 'date' && !el.readOnly) {
          el.select();
        }
      }
    });
  };

  const handleAddRows = (count: number, focusFirstNewCol?: number, enterEditMode: boolean = false) => {
    sound.playTick();
    const startIdx = rows.length;
    const added: BulkDraftRow[] = [];
    for (let i = 0; i < count; i++) {
      added.push(createEmptyBulkDraftRow(defaults, {}, priceDefaults, pricingCtx));
    }
    setRows((prev) => [...prev, ...added]);
    if (focusFirstNewCol !== undefined) {
      focusCell(startIdx, focusFirstNewCol, enterEditMode);
    }
  };

  const handleDuplicateRow = (draftId: string) => {
    sound.playTick();
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.draftId === draftId);
      if (idx < 0) return prev;
      const src = prev[idx];
      const clone: BulkDraftRow = {
        ...src,
        draftId: `bdr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        skuId: '',
        idManuallyEdited: false,
        userAction: 'auto',
        syncState: 'idle',
        syncError: undefined,
        submitRequestId: undefined,
        syncedPart: undefined
      };
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      return next;
    });
  };

  const handleRemoveRow = (draftId: string) => {
    sound.playTick();
    setRows((prev) => {
      const filtered = prev.filter((r) => r.draftId !== draftId);
      return filtered.length > 0 ? filtered : [createEmptyBulkDraftRow(defaults)];
    });
  };

  const handleUpdateDefault = <K extends keyof BulkBatchDefaults>(key: K, value: BulkBatchDefaults[K]) => {
    const nextDefaults: BulkBatchDefaults = { ...defaults, [key]: value };
    if (key === 'companyName' && typeof value === 'string') {
      const autoOrig = detectOriginFromCompany(registeredCompanies, value);
      if (autoOrig === 'China' || autoOrig === 'Dubai') {
        nextDefaults.origin = autoOrig;
      }
    }
    // Enforce currency rule on disabled default price field when origin switches
    if (nextDefaults.origin !== defaults.origin) {
      setPriceDefaults((prev) => ({
        ...prev,
        defaultDirham: nextDefaults.origin === 'China' ? '' : prev.defaultDirham,
        defaultYuan: nextDefaults.origin === 'Dubai' ? '' : prev.defaultYuan
      }));
    }
    const nextCtx: BulkPricingContext = {
      yuanRate: safeYuan,
      airCargoRate: nextDefaults.airCargoRate,
      seaCargoRate: nextDefaults.seaCargoRate,
      companies: registeredCompanies
    };
    setDefaults(nextDefaults);
    // Automatically propagate to all unsynced rows that have not manually overridden the changed fields
    setRows((prev) => applyBatchDefaultsToRows(prev, nextDefaults, nextCtx, false));
  };

  const toggleSelectRow = (draftId: string) => {
    setSelectedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(draftId)) next.delete(draftId);
      else next.add(draftId);
      return next;
    });
  };

  const toggleSelectAllRows = () => {
    if (allUnsyncedSelected) {
      setSelectedDraftIds(new Set());
    } else {
      setSelectedDraftIds(new Set(unsyncedRowIds));
    }
  };

  const handleApplyBulkPrices = (overwriteOverride?: boolean) => {
    const effectivePriceDefaults: BulkPriceDefaults = {
      ...priceDefaults,
      defaultDirham: defaults.origin === 'China' ? '' : priceDefaults.defaultDirham,
      defaultYuan: defaults.origin === 'Dubai' ? '' : priceDefaults.defaultYuan
    };

    const hasAnyDefaultPrice =
      (parseFloat(effectivePriceDefaults.defaultDirham) > 0) ||
      (parseFloat(effectivePriceDefaults.defaultYuan) > 0) ||
      (parseFloat(effectivePriceDefaults.defaultSales) > 0);

    if (!hasAnyDefaultPrice) {
      sound.playWrong();
      setBulkPriceNotice('Enter at least one default Dirham, Yuan, or Sales price first.');
      setTimeout(() => setBulkPriceNotice(null), 4000);
      return;
    }

    if (bulkPriceApplyMode === 'selected' && selectedUnsyncedCount === 0) {
      sound.playWrong();
      setBulkPriceNotice('Select at least one unsaved draft row first.');
      setTimeout(() => setBulkPriceNotice(null), 4000);
      return;
    }

    if (overwriteOverride === undefined) {
      const conflicts = countBulkPriceManualConflicts(rows, effectivePriceDefaults, {
        mode: bulkPriceApplyMode,
        selectedDraftIds
      });
      if (conflicts > 0) {
        setPendingPriceOverwriteCount(conflicts);
        return;
      }
    }

    sound.playTick();
    setPendingPriceOverwriteCount(null);
    const result = applyBulkPriceSettingsToRows(rows, effectivePriceDefaults, pricingCtx, {
      mode: bulkPriceApplyMode,
      selectedDraftIds,
      overwriteManualOverrides: Boolean(overwriteOverride)
    });
    setRows(result.rows);
    const msg =
      result.updatedCount > 0
        ? `Updated ${result.updatedCount} row${result.updatedCount === 1 ? '' : 's'}${result.skippedManualCount > 0 ? ` (${result.skippedManualCount} manual override${result.skippedManualCount === 1 ? '' : 's'} kept)` : ''}.`
        : 'No matching unsaved rows needed price updates.';
    setBulkPriceNotice(msg);
    setTimeout(() => setBulkPriceNotice(null), 4500);
  };

  const handleApplyDefaultsToUnsyncedRows = (forceConfirm: boolean = false) => {
    if (!forceConfirm && hasRowManualOverrides(rows)) {
      setConfirmReplaceOverrides(true);
      return;
    }
    sound.playTick();
    setConfirmReplaceOverrides(false);
    setRows((prev) => applyBatchDefaultsToRows(prev, defaults, pricingCtx, true));
  };

  const recomputeNajiSummaryState = (
    nextRows: BulkDraftRow[],
    nextFeedback: Record<string, NajiSalesRowFeedback>
  ) => {
    let filledCount = 0;
    let manualPreservedCount = 0;
    let noPreviousPriceCount = 0;
    let needsConfirmationCount = 0;
    let lossWarningCount = 0;

    for (const r of nextRows) {
      if (isBulkDraftRowEmpty(r) || r.syncState === 'synced_added' || r.syncState === 'synced_updated' || r.userAction === 'skip') {
        continue;
      }
      const fb = nextFeedback[r.draftId];
      if (fb?.status === 'filled') filledCount += 1;
      else if (fb?.status === 'manual_preserved') manualPreservedCount += 1;
      else if (fb?.status === 'no_previous_price') noPreviousPriceCount += 1;
      else if (fb?.status === 'needs_confirmation') needsConfirmationCount += 1;

      const usdCost = computeDraftRowUsdCost(r, defaults, safeYuan);
      if (getRowLossWarning(usdCost, r.salesPriceInput).isLoss) {
        lossWarningCount += 1;
      }
    }

    setNajiSalesSummary({
      filledCount,
      manualPreservedCount,
      noPreviousPriceCount,
      needsConfirmationCount,
      lossWarningCount
    });
  };

  const handleRunFillNajiSales = (overwriteManualOverride?: boolean) => {
    const nonEmptyCount = rows.filter(
      (r) =>
        !isBulkDraftRowEmpty(r) &&
        r.syncState !== 'synced_added' &&
        r.syncState !== 'synced_updated' &&
        r.userAction !== 'skip'
    ).length;

    if (nonEmptyCount === 0) {
      sound.playWrong();
      setPasteNotice('Add at least one product before filling NAJI Sales prices.');
      setTimeout(() => setPasteNotice(null), 4000);
      return;
    }

    if (overwriteManualOverride === undefined) {
      const conflicts = countManualSalesOverwriteConflicts(rows, defaults, parts);
      if (conflicts > 0) {
        sound.playTick();
        setPendingNajiManualConflicts(conflicts);
        return;
      }
    }

    sound.playTick();
    setPendingNajiManualConflicts(null);
    const result = applyFillNajiSalesToRows(rows, defaults, parts, safeYuan, {
      overwriteManualSales: Boolean(overwriteManualOverride)
    });
    setRows(result.rows);
    setNajiSalesFeedback(result.feedbackByDraftId);
    setNajiSalesSummary(result.summary);
  };

  const handleConfirmNajiSuggestion = (draftId: string, suggestion: NajiSalesSuggestion) => {
    sound.playTick();
    const formatted = formatNajiSalesPrice(suggestion.salesPrice);
    const nextRows = rows.map((r) =>
      r.draftId === draftId
        ? {
            ...r,
            salesPriceInput: formatted,
            salesPriceManual: true,
            najiSalesRestored: true,
            overrides: {
              ...(r.overrides || {}),
              salesPrice: true
            }
          }
        : r
    );
    const nextFeedback: Record<string, NajiSalesRowFeedback> = {
      ...najiSalesFeedback,
      [draftId]: {
        ...(najiSalesFeedback[draftId] || { draftId, candidates: [] }),
        draftId,
        status: 'filled',
        appliedPrice: suggestion.salesPrice,
        sourceLabel: `${suggestion.companyName || 'Catalog'} · ${suggestion.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}`
      }
    };
    setRows(nextRows);
    setNajiSalesFeedback(nextFeedback);
    if (najiSalesSummary) {
      recomputeNajiSummaryState(nextRows, nextFeedback);
    }
  };

  const handleRowSalesInputChange = (draftId: string, rawVal: string) => {
    const nextRows = rows.map((r) =>
      r.draftId === draftId
        ? {
            ...recalculateBulkRowFields(r, 'salesPrice', rawVal, pricingCtx),
            najiSalesRestored: false,
            overrides: { ...(r.overrides || {}), salesPrice: rawVal.trim() !== '' }
          }
        : r
    );
    setRows(nextRows);
    if (najiSalesFeedback[draftId]) {
      const nextFeedback = { ...najiSalesFeedback };
      delete nextFeedback[draftId];
      setNajiSalesFeedback(nextFeedback);
      if (najiSalesSummary) {
        recomputeNajiSummaryState(nextRows, nextFeedback);
      }
    }
  };

  const updateRowById = (draftId: string, updater: (r: BulkDraftRow) => BulkDraftRow) => {
    setRows((prev) => prev.map((r) => (r.draftId === draftId ? updater(r) : r)));
  };

  const isCellReadOnly = (ev: BulkEvaluatedRow, colIdx: number): boolean => {
    const isSynced = ev.row.syncState === 'synced_added' || ev.row.syncState === 'synced_updated';
    if (isSynced || isSubmitting) return true;
    if (colIdx === 1 && Boolean(ev.matchedExisting)) return true;
    if (colIdx === 5 && ev.row.origin === 'China') return true;
    if (colIdx === 6 && ev.row.origin === 'Dubai') return true;
    return false;
  };

  const findNextEditableCell = (
    startRow: number,
    startCol: number,
    dir: 1 | -1
  ): { rowIdx: number; colIdx: number; needsNewRow?: boolean } | null => {
    let r = startRow;
    let c = startCol + dir;
    while (r >= 0 && r < evaluated.length) {
      while (c >= 0 && c <= 9) {
        if (!isCellReadOnly(evaluated[r], c)) {
          return { rowIdx: r, colIdx: c };
        }
        c += dir;
      }
      r += dir;
      c = dir > 0 ? 0 : 9;
    }
    if (dir > 0 && rows.length > 0 && !isBulkDraftRowEmpty(rows[rows.length - 1])) {
      return { rowIdx: rows.length, colIdx: 0, needsNewRow: true };
    }
    return null;
  };

  const selectSuggestionForRow = (draftId: string, sug: SparePartItem, rowIdx?: number) => {
    sound.playTick();
    updateRowById(draftId, (r) => applyExistingSuggestionToRow(r, sug, defaults));
    setActiveAutocompleteDraftId(null);
    setAutocompleteIdx(-1);
    if (rowIdx !== undefined) {
      setEditingCell(null);
      setActiveCell({ rowIdx, colIdx: 0 });
    }
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLElement>,
    rowIdx: number,
    colIdx: number,
    ev: BulkEvaluatedRow,
    suggestions: SparePartItem[]
  ) => {
    const row = ev.row;
    const isSelectCol = colIdx === 2 || colIdx === 3 || colIdx === 4;
    const isEditing =
      editingCell?.rowIdx === rowIdx && editingCell?.colIdx === colIdx;
    const cellReadOnly = isCellReadOnly(ev, colIdx);
    const dropdownOpen =
      colIdx === 0 &&
      activeAutocompleteDraftId === row.draftId &&
      suggestions.length > 0;

    // Handle autocomplete dropdown keyboard navigation cleanly
    if (dropdownOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setAutocompleteIdx((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setAutocompleteIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
        return;
      }
      if (e.key === 'Enter' && autocompleteIdx >= 0 && autocompleteIdx < suggestions.length) {
        e.preventDefault();
        e.stopPropagation();
        selectSuggestionForRow(row.draftId, suggestions[autocompleteIdx], rowIdx);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setActiveAutocompleteDraftId(null);
        setAutocompleteIdx(-1);
        setEditingCell(null);
        return;
      }
    }

    // Escape exits Editing Mode -> Navigation Mode (never closes the modal)
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setActiveAutocompleteDraftId(null);
      setAutocompleteIdx(-1);
      setEditingCell(null);
      if (isSelectCol && e.currentTarget instanceof HTMLSelectElement) {
        // Keep focus on select in Navigation Mode
        setActiveCell({ rowIdx, colIdx });
      }
      return;
    }

    // F2 toggles into Editing Mode on editable cells
    if (e.key === 'F2') {
      e.preventDefault();
      if (!cellReadOnly) {
        setActiveCell({ rowIdx, colIdx });
        setEditingCell({ rowIdx, colIdx });
      }
      return;
    }

    // Tab / Shift+Tab moves cleanly across editable cells in the grid
    if (e.key === 'Tab') {
      e.preventDefault();
      setActiveAutocompleteDraftId(null);
      setAutocompleteIdx(-1);
      const next = findNextEditableCell(rowIdx, colIdx, e.shiftKey ? -1 : 1);
      if (next) {
        if (next.needsNewRow) {
          handleAddRows(1, next.colIdx, false);
        } else {
          focusCell(next.rowIdx, next.colIdx, false);
        }
      }
      return;
    }

    // Enter commits current cell & moves down to same column in next row
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      setActiveAutocompleteDraftId(null);
      setAutocompleteIdx(-1);
      setEditingCell(null);
      if (rowIdx + 1 < rows.length) {
        focusCell(rowIdx + 1, colIdx, false);
      } else if (!isBulkDraftRowEmpty(rows[rowIdx])) {
        handleAddRows(1, colIdx, false);
      } else {
        focusCell(rowIdx, colIdx, false);
      }
      return;
    }

    // Navigation Mode arrow & edit-entry behavior
    if (!isEditing) {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (colIdx < 9) {
          focusCell(rowIdx, colIdx + 1, false);
        } else if (rowIdx + 1 < rows.length) {
          focusCell(rowIdx + 1, 0, false);
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (colIdx > 0) {
          focusCell(rowIdx, colIdx - 1, false);
        } else if (rowIdx > 0) {
          focusCell(rowIdx - 1, 9, false);
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (rowIdx + 1 < rows.length) {
          focusCell(rowIdx + 1, colIdx, false);
        } else if (!isBulkDraftRowEmpty(rows[rowIdx])) {
          handleAddRows(1, colIdx, false);
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (rowIdx > 0) {
          focusCell(rowIdx - 1, colIdx, false);
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !isSelectCol && !cellReadOnly) {
        e.preventDefault();
        if (colIdx === 0) updateRowById(row.draftId, (r) => ({ ...r, name: '' }));
        else if (colIdx === 1) updateRowById(row.draftId, (r) => ({ ...r, skuId: '', idManuallyEdited: false }));
        else if (colIdx === 5) updateRowById(row.draftId, (r) => ({ ...recalculateBulkRowFields(r, 'd', '', pricingCtx), overrides: { ...(r.overrides || {}), d: false } }));
        else if (colIdx === 6) updateRowById(row.draftId, (r) => ({ ...recalculateBulkRowFields(r, 'yuan', '', pricingCtx), overrides: { ...(r.overrides || {}), yuan: false } }));
        else if (colIdx === 7) updateRowById(row.draftId, (r) => ({ ...recalculateBulkRowFields(r, 'usd', '', pricingCtx), overrides: { ...(r.overrides || {}), usd: false } }));
        else if (colIdx === 8) updateRowById(row.draftId, (r) => ({ ...r, salesPriceInput: '', salesPriceManual: false, najiSalesRestored: false, overrides: { ...(r.overrides || {}), salesPrice: false } }));
        else if (colIdx === 9) updateRowById(row.draftId, (r) => ({ ...r, companyName: '', overrides: { ...(r.overrides || {}), companyName: true } }));
        return;
      }
      if (!isSelectCol && !cellReadOnly && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Enter Editing Mode immediately when user types a character
        setEditingCell({ rowIdx, colIdx });
      }
      if (isSelectCol && (e.key === ' ' || e.key === 'Enter')) {
        if (!cellReadOnly) {
          setEditingCell({ rowIdx, colIdx });
        }
      }
    }
  };

  const handleImportPaste = () => {
    if (!pasteText.trim()) return;
    const parsed = parseBulkPasteText(pasteText, defaults, pricingCtx, categories, parts);
    if (parsed.length === 0) {
      sound.playWrong();
      setPasteNotice('No valid product rows detected. Include at least Product Name and Price columns.');
      return;
    }
    sound.playVictory();
    setRows((prev) => {
      const nonEmptyExisting = prev.filter((r) => !isBulkDraftRowEmpty(r));
      return [...nonEmptyExisting, ...parsed];
    });
    setPasteText('');
    setShowPasteBox(false);
    setPasteNotice(`Imported ${parsed.length} row${parsed.length === 1 ? '' : 's'} into draft table.`);
    setTimeout(() => setPasteNotice(null), 5000);
  };

  const handleClearDraftConfirm = () => {
    sound.playTick();
    const fresh = initialDefaults();
    const freshPrices = initialPriceDefaults();
    setDefaults(fresh);
    setPriceDefaults(freshPrices);
    setSelectedDraftIds(new Set());
    setRows([createEmptyBulkDraftRow(fresh), createEmptyBulkDraftRow(fresh), createEmptyBulkDraftRow(fresh)]);
    saveBulkDraftLocal(null);
    setConfirmClearDraft(false);
    setConfirmReplaceOverrides(false);
    setPendingPriceOverwriteCount(null);
    setRestoredDraftNotice(false);
    setRunReport(null);
    setNajiSalesFeedback({});
    setNajiSalesSummary(null);
    setPendingNajiManualConflicts(null);
    setStep('edit');
  };

  const handleRequestClose = () => {
    if (isSubmitting) return;
    flushDraftToStorage(defaults, rows, priceDefaults);
    if (hasUnsavedNonEmptyRows && step !== 'report') {
      setConfirmCloseUnsaved(true);
      return;
    }
    onClose();
  };

  const toggleExpandRow = (draftId: string) => {
    setExpandedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(draftId)) next.delete(draftId);
      else next.add(draftId);
      return next;
    });
  };

  // Controlled sequential bulk submission queue
  const executeSubmissionQueue = async (targetDraftIds?: Set<string>) => {
    if (isSubmittingRef.current) return;
    const queue = evaluated.filter((ev) => {
      if (!ev.willSubmit) return false;
      if (targetDraftIds && !targetDraftIds.has(ev.row.draftId)) return false;
      return ev.effectiveIntent === 'add' || ev.effectiveIntent === 'update';
    });
    if (queue.length === 0) return;

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitProgress({ current: 0, total: queue.length, currentName: queue[0].row.name });

    const committedEntries: BulkCommittedEntry[] = [];
    const failedItems: BatchRunReport['failedItems'] = [];
    let addedCount = 0;
    let updatedCount = 0;
    let firstSavedName: string | undefined;

    for (let i = 0; i < queue.length; i++) {
      const ev = queue[i];
      const partPayload = buildPartFromEvaluatedRow(ev);
      const requestId =
        ev.row.submitRequestId ||
        `bulk-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`;

      setSubmitProgress({
        current: i + 1,
        total: queue.length,
        currentName: partPayload.name
      });

      updateRowById(ev.row.draftId, (r) => ({
        ...r,
        submitRequestId: requestId,
        syncState: 'saving',
        syncError: undefined
      }));

      try {
        const res = await onSaveBulkRowToSheet({
          item: partPayload,
          intent: ev.effectiveIntent === 'update' ? 'update' : 'add',
          existingPart: ev.matchedExisting,
          requestId
        });

        if (res.success) {
          const confirmedItem: SparePartItem = {
            ...partPayload,
            ...(res.product ? res.product : {}),
            id: res.product?.id || partPayload.id,
            isCustom: true
          };
          const resolvedAction = res.action || (ev.effectiveIntent === 'update' ? 'updated' : 'added');
          if (resolvedAction === 'updated') updatedCount += 1;
          else addedCount += 1;
          if (!firstSavedName) firstSavedName = confirmedItem.name;

          committedEntries.push({
            item: confirmedItem,
            action: resolvedAction,
            existingPart: ev.matchedExisting
          });

          updateRowById(ev.row.draftId, (r) => ({
            ...r,
            submitRequestId: requestId,
            syncState: resolvedAction === 'updated' ? 'synced_updated' : 'synced_added',
            syncError: undefined,
            syncedPart: confirmedItem
          }));
        } else {
          failedItems.push({
            draftId: ev.row.draftId,
            name: partPayload.name,
            id: partPayload.id,
            error: res.message || 'Unknown Google Sheets sync failure'
          });
          updateRowById(ev.row.draftId, (r) => ({
            ...r,
            submitRequestId: requestId,
            syncState: 'failed',
            syncError: res.message || 'Unknown Google Sheets sync failure'
          }));
        }
      } catch (err: any) {
        const errMsg = err?.message || 'Unexpected error during save';
        failedItems.push({
          draftId: ev.row.draftId,
          name: partPayload.name,
          id: partPayload.id,
          error: errMsg
        });
        updateRowById(ev.row.draftId, (r) => ({
          ...r,
          submitRequestId: requestId,
          syncState: 'failed',
          syncError: errMsg
        }));
      }
    }

    if (committedEntries.length > 0) {
      onCommitBulkResults(committedEntries);
    }

    if (failedItems.length === 0 && committedEntries.length > 0 && onRefreshAfterBulkSync) {
      try {
        await onRefreshAfterBulkSync();
      } catch {
        // Catalog already updated from confirmed entries; background sync error does not invalidate saved items
      }
    }

    if (failedItems.length === 0) {
      sound.playVictory();
    } else {
      sound.playWrong();
    }

    setRunReport({
      totalSubmitted: queue.length,
      addedCount,
      updatedCount,
      skippedCount: summary.skippedProducts,
      failedCount: failedItems.length,
      failedItems,
      firstSavedName
    });
    setSubmitProgress(null);
    setIsSubmitting(false);
    isSubmittingRef.current = false;
    setStep('report');
  };

  const handleRetryFailed = () => {
    const failedIds = new Set(
      rows.filter((r) => r.syncState === 'failed').map((r) => r.draftId)
    );
    if (failedIds.size === 0) return;
    executeSubmissionQueue(failedIds);
  };

  const handleStartAnotherBatch = () => {
    sound.playTick();
    const fresh = initialDefaults();
    const freshPrices = initialPriceDefaults();
    setDefaults(fresh);
    setPriceDefaults(freshPrices);
    setSelectedDraftIds(new Set());
    setRows([createEmptyBulkDraftRow(fresh), createEmptyBulkDraftRow(fresh), createEmptyBulkDraftRow(fresh)]);
    saveBulkDraftLocal(null);
    setRunReport(null);
    setNajiSalesFeedback({});
    setNajiSalesSummary(null);
    setPendingNajiManualConflicts(null);
    setStep('edit');
  };

  const renderStatusBadges = (ev: BulkEvaluatedRow) => {
    if (ev.isEmpty) {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-slate-900 border border-slate-800 text-slate-500">
          Empty
        </span>
      );
    }
    if (ev.row.syncState === 'saving') {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-cyan-500/20 border border-cyan-500/50 text-cyan-300 inline-flex items-center gap-1">
          <Loader2 className="w-3 h-3 animate-spin" />
          Saving...
        </span>
      );
    }
    if (ev.row.syncState === 'synced_added' || ev.row.syncState === 'synced_updated') {
      return (
        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 inline-flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" />
          {ev.row.syncState === 'synced_updated' ? 'Synced (Updated)' : 'Synced (Added)'}
        </span>
      );
    }
    if (ev.row.syncState === 'failed') {
      return (
        <span
          title={ev.row.syncError}
          className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/15 border border-rose-500/40 text-rose-300 inline-flex items-center gap-1"
        >
          <AlertCircle className="w-3 h-3" />
          Failed
        </span>
      );
    }

    const badgeFor = (kind: string, key?: string) => {
      switch (kind) {
        case 'new':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 whitespace-nowrap">
              New Product
            </span>
          );
        case 'existing':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 border border-amber-500/40 text-amber-300 whitespace-nowrap">
              Existing
            </span>
          );
        case 'update':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/20 border border-indigo-500/50 text-indigo-300 whitespace-nowrap">
              Update Existing
            </span>
          );
        case 'increase':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 border border-amber-500/40 text-amber-300 inline-flex items-center gap-0.5 whitespace-nowrap">
              <TrendingUp className="w-3 h-3" /> Price Up
            </span>
          );
        case 'decrease':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-500/15 border border-teal-500/40 text-teal-300 inline-flex items-center gap-0.5 whitespace-nowrap">
              <TrendingDown className="w-3 h-3" /> Price Down
            </span>
          );
        case 'unchanged':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-800 border border-slate-700 text-slate-300 whitespace-nowrap">
              No Change
            </span>
          );
        case 'duplicate':
          return (
            <span key={key} title={ev.duplicateReason || ''} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 border border-amber-500/50 text-amber-200 whitespace-nowrap">
              Duplicate
            </span>
          );
        case 'error':
          return (
            <span key={key} title={ev.validationErrors.join(', ')} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/15 border border-rose-500/40 text-rose-300 whitespace-nowrap">
              Validation Error
            </span>
          );
        case 'skip':
          return (
            <span key={key} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-800 border border-slate-700 text-slate-400 whitespace-nowrap">
              Skipped
            </span>
          );
        default:
          return null;
      }
    };

    const items: React.ReactNode[] = [];
    if (ev.status === 'error' || ev.status === 'duplicate' || ev.status === 'skip' || ev.status === 'unchanged' || ev.status === 'new') {
      items.push(badgeFor(ev.status, 'main'));
      if (ev.matchedExisting && ev.status !== 'error') {
        items.push(badgeFor('existing', 'sec-ex'));
      }
    } else if (ev.matchedExisting) {
      items.push(badgeFor('existing', 'sec-ex'));
      items.push(badgeFor('update', 'sec-upd'));
      if (ev.secondaryBadges.includes('increase')) items.push(badgeFor('increase', 'sec-inc'));
      if (ev.secondaryBadges.includes('decrease')) items.push(badgeFor('decrease', 'sec-dec'));
    }

    return <div className="flex flex-wrap items-center gap-1">{items}</div>;
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Product Entry"
      className="fixed inset-0 z-[80] w-screen h-[100dvh] bg-[#0b111e] flex flex-col overflow-hidden"
    >
      {/* Top Modal Header */}
      <div className="px-4 sm:px-6 py-3 bg-[#070c18] border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/20 to-teal-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-white truncate">
                  Bulk Product Entry
                </h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-cyan-950/80 border border-cyan-700/50 text-cyan-300 font-bold">
                  {step === 'edit' ? 'STEP 1 · INVOICE GRID' : step === 'review' ? 'STEP 2 · REVIEW BEFORE SAVE' : 'STEP 3 · SYNC REPORT'}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                Enter multiple products, verify pricing &amp; duplicates, then sync safely to Google Sheets (11-column schema).
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleRequestClose}
            aria-label="Close Bulk Product Entry"
            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer disabled:opacity-40 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Unsaved Draft Close Confirmation Banner */}
        {confirmCloseUnsaved && (
          <div className="px-4 sm:px-6 py-3 bg-amber-950/90 border-b border-amber-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in shrink-0">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-100">
              <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0" />
              <span>
                You have unsaved draft rows ({summary.nonEmptyProducts} product{summary.nonEmptyProducts === 1 ? '' : 's'}). Closing keeps your local draft safe so you can resume anytime, or you can discard it.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => setConfirmCloseUnsaved(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Continue Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmCloseUnsaved(false);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
              >
                Keep Draft &amp; Close
              </button>
              <button
                type="button"
                onClick={() => {
                  handleClearDraftConfirm();
                  setConfirmCloseUnsaved(false);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                Discard Draft &amp; Close
              </button>
            </div>
          </div>
        )}

        {/* Restored Draft Notice */}
        {restoredDraftNotice && step === 'edit' && (
          <div className="px-4 sm:px-6 py-2 bg-cyan-950/60 border-b border-cyan-500/30 flex items-center justify-between gap-2 text-xs text-cyan-200 shrink-0">
            <span className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              Resumed your previous unsaved bulk draft automatically.
            </span>
            <button
              type="button"
              onClick={() => setRestoredDraftNotice(false)}
              className="text-cyan-300 hover:text-white text-[11px] font-semibold cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Clear Draft Confirmation Banner */}
        {confirmClearDraft && (
          <div className="px-4 sm:px-6 py-3 bg-rose-950/80 border-b border-rose-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Clear all draft rows in this form? Existing saved database &amp; Google Sheets records will NOT be touched.</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmClearDraft(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearDraftConfirm}
                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                Yes, Clear Draft
              </button>
            </div>
          </div>
        )}

        {/* Live Submission Progress Banner */}
        {isSubmitting && submitProgress && (
          <div className="px-4 sm:px-6 py-3 bg-indigo-950/80 border-b border-indigo-500/50 space-y-2 shrink-0">
            <div className="flex items-center justify-between text-xs sm:text-sm font-bold text-indigo-200">
              <span className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
                Saving {submitProgress.current} of {submitProgress.total}...
                <span className="font-normal text-slate-300 truncate max-w-[260px] sm:max-w-md">
                  ({submitProgress.currentName})
                </span>
              </span>
              <span className="font-mono text-cyan-300">
                {Math.round((submitProgress.current / Math.max(1, submitProgress.total)) * 100)}%
              </span>
            </div>
            <div className="w-full h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 via-teal-400 to-indigo-500 transition-all duration-200"
                style={{ width: `${Math.round((submitProgress.current / Math.max(1, submitProgress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Confirm Replace Manual Overrides Banner */}
        {confirmReplaceOverrides && (
          <div className="px-4 sm:px-6 py-3 bg-cyan-950/90 border-b border-cyan-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-cyan-100">
              <AlertCircle className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>
                Some unsynced rows have manual Category, Company, Origin, Cargo, or Date overrides. Replace all unsynced row overrides with the current Common Batch Settings?
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmReplaceOverrides(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Keep Manual Overrides
              </button>
              <button
                type="button"
                onClick={() => handleApplyDefaultsToUnsyncedRows(true)}
                className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
              >
                Yes, Replace Unsynced Rows
              </button>
            </div>
          </div>
        )}

        {/* ==================== STEP 1: EDITING GRID ==================== */}
        {step === 'edit' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Common Batch Settings Bar */}
            <div className="px-4 sm:px-6 py-2.5 bg-[#090f1d] border-b border-slate-800 shrink-0">
              <div className="flex items-center justify-between gap-2 mb-2">
                <button
                  type="button"
                  onClick={() => setShowBatchSettings((s) => !s)}
                  className="flex items-center gap-2 text-xs font-bold text-cyan-300 uppercase tracking-wider cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Common Batch Settings</span>
                  <span className="text-[10px] font-normal normal-case text-cyan-400/80 hidden sm:inline">
                    (Auto-applies to new &amp; inherited rows)
                  </span>
                  {showBatchSettings ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-mono text-slate-400">
                    1 USD = 3.67 AED · 1 USD = ¥{safeYuan}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleApplyDefaultsToUnsyncedRows(false)}
                    className="px-2.5 py-1 rounded-lg bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-600/50 text-cyan-200 text-[11px] font-semibold cursor-pointer transition-colors"
                  >
                    Apply Settings to Unsynced Rows
                  </button>
                </div>
              </div>

              {showBatchSettings && (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Registered Company</label>
                    <input
                      type="text"
                      list="bulk-default-companies"
                      value={defaults.companyName}
                      onChange={(e) => handleUpdateDefault('companyName', e.target.value)}
                      placeholder="Select or type..."
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                    <datalist id="bulk-default-companies">
                      {availableCompanies.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Category Default</label>
                    <select
                      aria-label="Category Default"
                      value={defaults.category}
                      onChange={(e) => handleUpdateDefault('category', e.target.value)}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2 py-1.5 text-xs text-white outline-none"
                    >
                      <option value={BULK_AUTO_DETECT_CATEGORY}>Auto Detect Category</option>
                      {categories.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Origin</label>
                    <select
                      value={defaults.origin}
                      onChange={(e) => handleUpdateDefault('origin', e.target.value as 'Dubai' | 'China')}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="Dubai">🇦🇪 Dubai</option>
                      <option value="China">🇨🇳 China</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Cargo / Shipping</label>
                    <select
                      value={defaults.shippingMethod}
                      onChange={(e) => handleUpdateDefault('shippingMethod', e.target.value as 'air' | 'sea')}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2 py-1.5 text-xs text-white outline-none"
                    >
                      <option value="air">✈️ By Air</option>
                      <option value="sea">🚢 By Sea</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Default Air ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={defaults.airCargoRate}
                      onChange={(e) => handleUpdateDefault('airCargoRate', Math.max(0, parseFloat(e.target.value) || 0))}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2.5 py-1.5 text-xs text-emerald-300 font-mono outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Default Sea ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={defaults.seaCargoRate}
                      onChange={(e) => handleUpdateDefault('seaCargoRate', Math.max(0, parseFloat(e.target.value) || 0))}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2.5 py-1.5 text-xs text-blue-300 font-mono outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Product ID Format</label>
                    <select
                      value={defaults.idFormat}
                      onChange={(e) => handleUpdateDefault('idFormat', e.target.value as BulkIdFormat)}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2 py-1.5 text-xs text-cyan-300 font-mono outline-none"
                    >
                      <option value="DX-000001">DX-000001</option>
                      <option value="DX0001">DX0001</option>
                      <option value="SMART">SMART (Auto)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-1">Date Added</label>
                    <input
                      type="date"
                      value={defaults.dateAdded}
                      onChange={(e) => handleUpdateDefault('dateAdded', e.target.value)}
                      className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-2 py-1.5 text-xs text-slate-200 font-mono outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Compact Bulk Price Settings Bar (Below Common Batch Settings) */}
            <div className="px-4 sm:px-6 py-2 bg-[#080e1c] border-b border-slate-800 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-1.5 pr-1">
                    <span className="text-[11px] font-bold text-teal-300 uppercase tracking-wider">
                      Bulk Price Settings
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300">
                      {defaults.origin === 'China' ? '🇨🇳 Yuan Active' : '🇦🇪 Dirham Active'}
                    </span>
                  </div>

                  {/* Default Dirham (D) */}
                  <div className="flex items-center gap-1.5">
                    <label className="text-[10px] font-semibold text-slate-400 uppercase whitespace-nowrap">
                      Default Dirham (D)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      disabled={defaults.origin === 'China' || isSubmitting}
                      value={defaults.origin === 'China' ? '' : priceDefaults.defaultDirham}
                      onChange={(e) => setPriceDefaults((p) => ({ ...p, defaultDirham: e.target.value }))}
                      placeholder={defaults.origin === 'China' ? '—' : '0.00'}
                      className="w-24 bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-xs font-mono text-right text-cyan-300 outline-none disabled:opacity-35"
                    />
                  </div>

                  {/* Default Yuan (¥) */}
                  <div className="flex items-center gap-1.5">
                    <label className="text-[10px] font-semibold text-slate-400 uppercase whitespace-nowrap">
                      Default Yuan (¥)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      disabled={defaults.origin === 'Dubai' || isSubmitting}
                      value={defaults.origin === 'Dubai' ? '' : priceDefaults.defaultYuan}
                      onChange={(e) => setPriceDefaults((p) => ({ ...p, defaultYuan: e.target.value }))}
                      placeholder={defaults.origin === 'Dubai' ? '—' : '0.00'}
                      className="w-24 bg-[#070c18] border border-slate-700 focus:border-amber-400 rounded-lg px-2 py-1 text-xs font-mono text-right text-amber-300 outline-none disabled:opacity-35"
                    />
                  </div>

                  {/* USD+ Cost (Automatic) */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-slate-400 uppercase whitespace-nowrap">
                      USD+ Cost (Auto)
                    </span>
                    <div
                      title={`Automatic USD+ using ${defaults.origin} formula + ${defaults.shippingMethod === 'sea' ? `Sea ($${defaults.seaCargoRate})` : `Air ($${defaults.airCargoRate})`}`}
                      className="min-w-[82px] bg-[#070c18] border border-emerald-800/50 rounded-lg px-2 py-1 text-xs font-mono text-right text-emerald-300"
                    >
                      {computedDefaultUsdPreview !== null ? `$${computedDefaultUsdPreview.toFixed(2)}` : 'Auto'}
                    </div>
                  </div>

                  {/* Default Sales ($) */}
                  <div className="flex items-center gap-1.5">
                    <label className="text-[10px] font-semibold text-slate-400 uppercase whitespace-nowrap">
                      Default Sales ($)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      disabled={isSubmitting}
                      value={priceDefaults.defaultSales}
                      onChange={(e) => setPriceDefaults((p) => ({ ...p, defaultSales: e.target.value }))}
                      placeholder="Auto"
                      className="w-24 bg-[#070c18] border border-slate-700 focus:border-violet-400 rounded-lg px-2 py-1 text-xs font-mono text-right text-violet-300 outline-none"
                    />
                  </div>
                </div>

                {/* Bulk Price Application Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-slate-900/80 border border-slate-700">
                    <input
                      type="checkbox"
                      checked={priceDefaults.autoApplyToNewRows}
                      onChange={(e) =>
                        setPriceDefaults((p) => ({ ...p, autoApplyToNewRows: e.target.checked }))
                      }
                      className="accent-cyan-500 rounded cursor-pointer"
                    />
                    <span>Auto-Apply to New Rows</span>
                  </label>

                  <label className="md:hidden flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 cursor-pointer select-none px-2 py-1 rounded-lg bg-slate-900/80 border border-slate-700">
                    <input
                      type="checkbox"
                      checked={allUnsyncedSelected}
                      onChange={toggleSelectAllRows}
                      className="accent-cyan-500 rounded cursor-pointer"
                    />
                    <span>Select All ({selectedUnsyncedCount})</span>
                  </label>

                  <select
                    aria-label="Bulk price apply target"
                    value={bulkPriceApplyMode}
                    onChange={(e) => setBulkPriceApplyMode(e.target.value as BulkPriceApplyMode)}
                    className="bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 text-xs text-slate-200 outline-none cursor-pointer"
                  >
                    <option value="all">Apply to All Rows</option>
                    <option value="selected">Apply to Selected Rows ({selectedUnsyncedCount})</option>
                    <option value="empty">Apply to Empty Price Fields</option>
                  </select>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleApplyBulkPrices()}
                    className="px-3 py-1 rounded-lg bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-500 hover:to-cyan-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer transition-colors"
                  >
                    Apply Bulk Prices
                  </button>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      sound.playTick();
                      setShowInvoiceScanner(true);
                    }}
                    className="px-3 py-1 rounded-lg bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/60 hover:border-cyan-400 disabled:opacity-40 text-cyan-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                    title="Scan a supplier invoice (JPG, PNG, PDF, Ctrl+V) with Gemini AI"
                  >
                    <ScanLine className="w-3.5 h-3.5 text-cyan-300" />
                    <span>Upload Invoice</span>
                  </button>
                </div>
              </div>

              {bulkPriceNotice && (
                <div className="mt-1.5 text-[11px] font-medium text-cyan-300">
                  {bulkPriceNotice}
                </div>
              )}

              {pendingPriceOverwriteCount !== null && pendingPriceOverwriteCount > 0 && (
                <div className="mt-2 px-3 py-2 rounded-xl bg-amber-950/80 border border-amber-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-100">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>
                      <strong>{pendingPriceOverwriteCount}</strong> target row{pendingPriceOverwriteCount === 1 ? ' has' : 's have'} manually entered prices. Overwrite them or keep manual prices?
                    </span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setPendingPriceOverwriteCount(null)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyBulkPrices(false)}
                      className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      Keep Manual &amp; Apply Others
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyBulkPrices(true)}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                    >
                      Overwrite Manual Prices
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Bulk Row Controls & Paste Toolbar */}
            <div className="px-4 sm:px-6 py-2.5 bg-[#070c18] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddRows(1, 0)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-cyan-300 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add 1 Row
                </button>
                <button
                  type="button"
                  onClick={() => handleAddRows(10)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Add 10 Rows
                </button>
                <button
                  type="button"
                  onClick={() => handleAddRows(20)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Add 20 Rows
                </button>
                <button
                  type="button"
                  onClick={() => handleAddRows(50)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Add 50 Rows
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sound.playTick();
                    setShowPasteBox((v) => !v);
                  }}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    showPasteBox
                      ? 'bg-teal-600/20 border-teal-500 text-teal-200'
                      : 'bg-slate-900 hover:bg-slate-800 border-teal-700/60 text-teal-300'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Paste Excel / Google Sheets</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {pasteNotice && (
                  <span className="text-xs font-semibold text-teal-300 bg-teal-950/80 border border-teal-600/50 px-2.5 py-1 rounded-lg">
                    {pasteNotice}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setConfirmClearDraft(true)}
                  className="px-3 py-1.5 rounded-xl bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Draft</span>
                </button>
              </div>
            </div>

            {/* Excel / Google Sheets Paste Drawer */}
            {showPasteBox && (
              <div className="px-4 sm:px-6 py-3 bg-[#091220] border-b border-teal-500/40 space-y-2 shrink-0 animate-in fade-in">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-teal-200 font-medium">
                    Paste rows copied directly from Excel or Google Sheets (with or without headers: <span className="font-mono text-cyan-300">Product Name | Price | Sales $ | Category | Company | Shipment | Origin</span>).
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowPasteBox(false)}
                    className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`iPhone 13 Pro Max OLED\t120\t36\tIPhone / LCD\tDubai VX\tAir\tDubai\nSamsung A54 Original\t85\t25\tSamsung / LCD\tNaji Hassan\tSea\tChina`}
                  className="w-full bg-[#070c18] border border-slate-700 focus:border-teal-400 rounded-xl p-3 text-xs font-mono text-white outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleImportPaste}
                    disabled={!pasteText.trim()}
                    className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 hover:from-teal-500 hover:to-cyan-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  >
                    Import Pasted Rows
                  </button>
                </div>
              </div>
            )}

            {/* Fill NAJI Sales Manual Edit Conflict Confirmation */}
            {pendingNajiManualConflicts !== null && (
              <div className="px-4 sm:px-6 py-2.5 bg-amber-950/60 border-b border-amber-500/50 flex flex-wrap items-center justify-between gap-2 shrink-0 animate-in fade-in">
                <div className="text-xs text-amber-200 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>
                    <strong>{pendingNajiManualConflicts}</strong> row{pendingNajiManualConflicts === 1 ? ' already has' : 's already have'} a manually entered Sales Price. Preserve your manual edits or overwrite with NAJI catalog prices?
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingNajiManualConflicts(null)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunFillNajiSales(false)}
                    className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Preserve Manual Prices
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRunFillNajiSales(true)}
                    className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Overwrite Manual Prices
                  </button>
                </div>
              </div>
            )}

            {/* Fill NAJI Sales Completion Summary Banner */}
            {najiSalesSummary && (
              <div className="px-4 sm:px-6 py-2 bg-[#081520] border-b border-teal-500/40 flex flex-wrap items-center justify-between gap-2 shrink-0 animate-in fade-in">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="inline-flex items-center gap-1.5 font-sans font-bold text-teal-300 mr-1">
                    <Database className="w-3.5 h-3.5" />
                    NAJI Sales Fill:
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-700/50 text-emerald-300">
                    Sales Prices Filled: <strong>{najiSalesSummary.filledCount}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-slate-300">
                    Manual Prices Preserved: <strong>{najiSalesSummary.manualPreservedCount}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-amber-950/60 border border-amber-700/50 text-amber-200">
                    Needs Confirmation: <strong>{najiSalesSummary.needsConfirmationCount}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-slate-400">
                    No Previous Price: <strong>{najiSalesSummary.noPreviousPriceCount}</strong>
                  </span>
                  <span className={`px-2 py-0.5 rounded-md border ${najiSalesSummary.lossWarningCount > 0 ? 'bg-rose-950/70 border-rose-500/50 text-rose-300 font-bold' : 'bg-slate-900 border-slate-800 text-slate-400'}`}>
                    Loss Warnings: <strong>{najiSalesSummary.lossWarningCount}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setNajiSalesSummary(null)}
                  className="text-slate-400 hover:text-white text-[11px] px-1.5 py-0.5 cursor-pointer"
                  aria-label="Dismiss NAJI Sales Summary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Main Spreadsheet Scroll Region (Desktop Sticky-Header Table + Mobile Cards) */}
            <div ref={tableScrollRef} className="flex-1 overflow-auto min-h-0 bg-[#070c18]/70">
              {/* DESKTOP / TABLET SPREADSHEET TABLE */}
              <table className="hidden md:table w-full text-left border-collapse min-w-[1250px]">
                <thead className="sticky top-0 z-20 bg-[#0c1425] border-b border-slate-700/80 shadow-sm">
                  <tr className="bg-[#080f1d] border-b border-slate-800/80">
                    <th colSpan={10} className="py-1 px-2" />
                    <th className="py-1.5 px-1 text-center align-bottom">
                      <button
                        type="button"
                        onClick={() => handleRunFillNajiSales()}
                        disabled={isSubmitting || unsyncedRowIds.length === 0}
                        title="Retrieve previously saved Sales Prices from NAJI HASSAN catalog"
                        className="w-full inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-[10px] font-bold whitespace-nowrap shadow-sm shadow-teal-950/60 cursor-pointer transition-all"
                      >
                        <Database className="w-3 h-3 shrink-0" />
                        <span>Fill NAJI Sales</span>
                      </button>
                    </th>
                    <th colSpan={3} className="py-1 px-2" />
                  </tr>
                  <tr className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    <th className="py-2.5 px-2 w-9 text-center">
                      <input
                        type="checkbox"
                        checked={allUnsyncedSelected}
                        disabled={unsyncedRowIds.length === 0 || isSubmitting}
                        onChange={toggleSelectAllRows}
                        title="Select All Draft Rows"
                        aria-label="Select All Draft Rows"
                        className="accent-cyan-500 rounded cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-2 w-10 text-center">#</th>
                    <th className="py-2.5 px-2 min-w-[230px]">Product Name *</th>
                    <th className="py-2.5 px-2 w-[125px]">ID / SKU</th>
                    <th className="py-2.5 px-2 w-[155px]">Category *</th>
                    <th className="py-2.5 px-2 w-[105px]">Origin</th>
                    <th className="py-2.5 px-2 w-[105px]">Shipment</th>
                    <th className="py-2.5 px-2 w-[90px] text-right">Dirham (D)</th>
                    <th className="py-2.5 px-2 w-[90px] text-right">Yuan (¥)</th>
                    <th className="py-2.5 px-2 w-[92px] text-right">USD+ Cost</th>
                    <th className="py-2.5 px-2 w-[134px] text-right">Sales $ *</th>
                    <th className="py-2.5 px-2 w-[145px]">Company</th>
                    <th className="py-2.5 px-2 min-w-[155px]">Status</th>
                    <th className="py-2.5 px-2 w-[110px] text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {evaluated.map((ev, rowIdx) => {
                    const row = ev.row;
                    const isSynced = row.syncState === 'synced_added' || row.syncState === 'synced_updated';
                    const isExpanded = expandedDraftIds.has(row.draftId);
                    const searchCategoryScope =
                      isAutoDetectMode && !row.overrides?.cat
                        ? ''
                        : (row.cat || defaults.category);
                    const effectiveRowCategory = searchCategoryScope;
                    const showAutocomplete =
                      activeAutocompleteDraftId === row.draftId &&
                      row.name.trim().length >= 1 &&
                      !isSynced &&
                      !isSubmitting;
                    const suggestions = showAutocomplete
                      ? searchCatalogSuggestions(row.name, parts, searchCategoryScope, isAutoDetectMode ? 15 : 10)
                      : [];
                    const rowCatSuggestion =
                      isAutoDetectMode && !row.cat.trim() && row.name.trim() && !isSynced
                        ? suggestCategoryForProductName(row.name, categories, parts)
                        : null;

                    const cellRingClass = (colIdx: number, baseFocusBorder: string) => {
                      const isAct = activeCell?.rowIdx === rowIdx && activeCell?.colIdx === colIdx;
                      const isEd = editingCell?.rowIdx === rowIdx && editingCell?.colIdx === colIdx;
                      if (isEd) return `ring-2 ring-cyan-300 border-cyan-300`;
                      if (isAct) return `ring-2 ring-cyan-400/80 border-cyan-400`;
                      return `border-slate-700 ${baseFocusBorder}`;
                    };

                    return (
                      <React.Fragment key={row.draftId}>
                        <tr
                          className={`align-top transition-colors ${
                            isSynced
                              ? 'bg-emerald-950/15 opacity-75'
                              : ev.status === 'error'
                              ? 'bg-rose-950/15'
                              : ev.status === 'duplicate'
                              ? 'bg-amber-950/15'
                              : row.userAction === 'skip'
                              ? 'bg-slate-900/40 opacity-65'
                              : 'hover:bg-slate-900/50'
                          }`}
                        >
                          <td className="py-2 px-2 text-center pt-3">
                            <input
                              type="checkbox"
                              disabled={isSynced || isSubmitting}
                              checked={!isSynced && selectedDraftIds.has(row.draftId)}
                              onChange={() => toggleSelectRow(row.draftId)}
                              aria-label={`Select row ${rowIdx + 1}`}
                              className="accent-cyan-500 rounded cursor-pointer disabled:opacity-35"
                            />
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-xs text-slate-400 pt-3">
                            {rowIdx + 1}
                          </td>

                          {/* Product Name + Live All-Category / Scoped Autocomplete */}
                          <td className="py-2 px-1.5 relative">
                            <input
                              type="text"
                              readOnly={isSynced || isSubmitting}
                              aria-readonly={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={0}
                              value={row.name}
                              onFocus={() => {
                                setActiveCell({ rowIdx, colIdx: 0 });
                                setActiveAutocompleteDraftId(row.draftId);
                                setAutocompleteIdx(-1);
                              }}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 0 });
                                  setEditingCell({ rowIdx, colIdx: 0 });
                                }
                              }}
                              onBlur={() => {
                                setTimeout(() => {
                                  setActiveAutocompleteDraftId((cur) => (cur === row.draftId ? null : cur));
                                  setAutocompleteIdx(-1);
                                }, 160);
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => {
                                  if (!isAutoDetectMode || r.overrides?.cat) {
                                    return { ...r, name: val };
                                  }
                                  if (!val.trim()) {
                                    return { ...r, name: val, cat: '', catSource: undefined };
                                  }
                                  const catSug = suggestCategoryForProductName(val, categories, parts);
                                  if (catSug.status === 'suggested' && catSug.category) {
                                    return { ...r, name: val, cat: catSug.category, catSource: 'auto' };
                                  }
                                  return { ...r, name: val, cat: '', catSource: undefined };
                                });
                                setActiveAutocompleteDraftId(row.draftId);
                                setAutocompleteIdx(-1);
                                setEditingCell({ rowIdx, colIdx: 0 });
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 0, ev, suggestions)}
                              placeholder="Type model / spare part..."
                              className={`w-full bg-[#070c18] border rounded-lg px-2.5 py-1.5 text-xs text-white font-medium outline-none ${cellRingClass(0, 'focus:border-cyan-400')} ${isSynced ? 'opacity-60 cursor-not-allowed' : ''}`}
                            />
                            {showAutocomplete && suggestions.length > 0 && (
                              <div className="absolute left-1.5 right-0 top-full mt-1 z-40 bg-[#0d1629] border border-cyan-500/60 rounded-xl shadow-2xl max-h-60 overflow-y-auto min-w-[390px]">
                                <div className="px-2.5 py-1 bg-cyan-950/70 border-b border-cyan-800/50 text-[10px] font-bold text-cyan-300 uppercase flex items-center justify-between gap-2">
                                  <span>
                                    {effectiveRowCategory
                                      ? `Existing Matches in "${effectiveRowCategory}" (${suggestions.length})`
                                      : `Catalog Matches Across All Categories (${suggestions.length})`}
                                  </span>
                                  <span className="text-[9px] font-normal text-cyan-200/75">Select or ↑↓ + Enter</span>
                                </div>
                                {suggestions.map((sug, sIdx) => (
                                  <button
                                    key={sug.id}
                                    type="button"
                                    data-autocomplete-draft={row.draftId}
                                    data-autocomplete-idx={sIdx}
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      selectSuggestionForRow(row.draftId, sug, rowIdx);
                                    }}
                                    className={`w-full text-left px-2.5 py-2 border-b border-slate-800/70 last:border-b-0 cursor-pointer space-y-0.5 ${
                                      sIdx === autocompleteIdx
                                        ? 'bg-cyan-500/25 border-l-2 border-l-cyan-400'
                                        : 'hover:bg-cyan-500/15'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-bold text-white truncate">{sug.name}</span>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-200">
                                          {sug.cat}
                                        </span>
                                        <span className="text-[10px] font-mono text-cyan-300">{sug.id}</span>
                                      </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-400">
                                      <span>{sug.companyName || 'No Company'}</span>
                                      <span>· {sug.shippingMethod === 'sea' ? '🚢 Sea' : '✈️ Air'}</span>
                                      <span>· {sug.origin || 'Dubai'}</span>
                                      <span className="text-cyan-300">· {sug.d} D</span>
                                      {sug.yuan ? <span className="text-amber-300">· ¥{sug.yuan}</span> : null}
                                      <span className="text-emerald-300">· USD+ ${sug.usd}</span>
                                      <span className="text-violet-300">· Sale ${sug.salesPrice}</span>
                                    </div>
                                  </button>
                                ))}
                              </div>
                            )}
                            {showAutocomplete && suggestions.length === 0 && !ev.matchedExisting && (
                              <div className="absolute left-1.5 right-0 top-full mt-1 z-40 bg-[#0d1629] border border-emerald-500/40 rounded-xl shadow-xl px-2.5 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5 min-w-[260px]">
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {effectiveRowCategory
                                    ? `New Product — No existing match in "${effectiveRowCategory}"`
                                    : 'New Product — No existing match across catalog'}
                                </span>
                              </div>
                            )}
                            {ev.sameNameOtherVariants.length > 0 && !ev.matchedExisting && (
                              <div className="mt-1 text-[10px] text-cyan-300/90 font-mono">
                                Same name exists under another company/shipment ({ev.sameNameOtherVariants.length}) — will add separate SKU
                              </div>
                            )}
                          </td>

                          {/* Product ID / SKU (readOnly when auto-locked so keyboard arrows traverse cleanly) */}
                          <td className="py-2 px-1.5">
                            <input
                              type="text"
                              readOnly={isSynced || isSubmitting || Boolean(ev.matchedExisting)}
                              aria-readonly={isSynced || isSubmitting || Boolean(ev.matchedExisting)}
                              data-bulk-row={rowIdx}
                              data-bulk-col={1}
                              value={ev.matchedExisting ? ev.matchedExisting.id : (row.idManuallyEdited ? row.skuId : ev.resolvedId)}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 1 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting && !ev.matchedExisting) {
                                  setActiveCell({ rowIdx, colIdx: 1 });
                                  setEditingCell({ rowIdx, colIdx: 1 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting || ev.matchedExisting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...r,
                                  skuId: val,
                                  idManuallyEdited: val.trim() !== ''
                                }));
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 1, ev, suggestions)}
                              title={ev.matchedExisting ? 'Preserved existing Product ID (read-only)' : 'Auto-assigned unique ID (or enter custom SKU)'}
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-[11px] font-mono text-cyan-300 outline-none ${cellRingClass(1, 'focus:border-cyan-400')} ${isSynced || ev.matchedExisting ? 'opacity-65 cursor-default' : ''}`}
                            />
                          </td>

                          {/* Category */}
                          <td className="py-2 px-1.5">
                            <select
                              aria-disabled={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={2}
                              value={row.cat}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 2 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 2 });
                                  setEditingCell({ rowIdx, colIdx: 2 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...r,
                                  cat: val,
                                  catSource: val ? 'manual' : undefined,
                                  overrides: { ...(r.overrides || {}), cat: val !== '' }
                                }));
                                setEditingCell(null);
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 2, ev, suggestions)}
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs outline-none ${
                                !row.cat && row.name.trim() ? 'text-amber-300 border-amber-500/60' : 'text-white'
                              } ${cellRingClass(2, 'focus:border-cyan-400')} ${isSynced ? 'opacity-60 pointer-events-none' : ''}`}
                            >
                              {(isAutoDetectMode || !row.cat) && (
                                <option value="">-- Select Category --</option>
                              )}
                              {categories.map((c) => (
                                <option key={c} value={c}>{c}</option>
                              ))}
                              {!categories.includes(row.cat) && row.cat && (
                                <option value={row.cat}>{row.cat}</option>
                              )}
                            </select>
                            {isAutoDetectMode && !isSynced && row.cat && row.catSource === 'catalog' && (
                              <div className="mt-0.5 text-[10px] text-cyan-300 font-medium">
                                ✓ From catalog
                              </div>
                            )}
                            {isAutoDetectMode && !isSynced && row.cat && row.catSource === 'auto' && (
                              <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px]">
                                <span className="text-teal-300 font-medium">✨ Suggested</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRowById(row.draftId, (r) => ({
                                      ...r,
                                      catSource: 'manual',
                                      overrides: { ...(r.overrides || {}), cat: true }
                                    }))
                                  }
                                  className="text-cyan-300 hover:text-white underline cursor-pointer"
                                >
                                  Confirm
                                </button>
                              </div>
                            )}
                            {rowCatSuggestion && !isSynced && (
                              <div className="mt-1 space-y-1">
                                {rowCatSuggestion.candidates.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {rowCatSuggestion.candidates.slice(0, 3).map((cand) => (
                                      <button
                                        key={cand}
                                        type="button"
                                        onClick={() =>
                                          updateRowById(row.draftId, (r) => ({
                                            ...r,
                                            cat: cand,
                                            catSource: 'manual',
                                            overrides: { ...(r.overrides || {}), cat: true }
                                          }))
                                        }
                                        className="px-1.5 py-0.5 rounded bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-600/50 text-[9px] text-cyan-200 cursor-pointer"
                                      >
                                        {cand}
                                      </button>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-[10px] text-amber-300">Select category</div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Origin */}
                          <td className="py-2 px-1.5">
                            <select
                              aria-disabled={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={3}
                              value={row.origin}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 3 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 3 });
                                  setEditingCell({ rowIdx, colIdx: 3 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...recalculateBulkRowFields(r, 'origin', val, pricingCtx),
                                  overrides: { ...(r.overrides || {}), origin: true }
                                }));
                                setEditingCell(null);
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 3, ev, suggestions)}
                              className={`w-full bg-[#070c18] border rounded-lg px-1.5 py-1.5 text-xs text-slate-200 outline-none ${cellRingClass(3, 'focus:border-cyan-400')} ${isSynced ? 'opacity-60 pointer-events-none' : ''}`}
                            >
                              <option value="Dubai">🇦🇪 Dubai</option>
                              <option value="China">🇨🇳 China</option>
                            </select>
                          </td>

                          {/* Shipment */}
                          <td className="py-2 px-1.5">
                            <select
                              aria-disabled={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={4}
                              value={row.shippingMethod}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 4 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 4 });
                                  setEditingCell({ rowIdx, colIdx: 4 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...recalculateBulkRowFields(r, 'shipping', val, pricingCtx),
                                  overrides: { ...(r.overrides || {}), shippingMethod: true }
                                }));
                                setEditingCell(null);
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 4, ev, suggestions)}
                              className={`w-full bg-[#070c18] border rounded-lg px-1.5 py-1.5 text-xs text-slate-200 outline-none ${cellRingClass(4, 'focus:border-cyan-400')} ${isSynced ? 'opacity-60 pointer-events-none' : ''}`}
                            >
                              <option value="air">✈️ Air</option>
                              <option value="sea">🚢 Sea</option>
                            </select>
                          </td>

                          {/* Dirham (readOnly when China so arrows traverse cleanly without edits) */}
                          <td className="py-2 px-1.5">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              readOnly={isSynced || isSubmitting || row.origin === 'China'}
                              aria-readonly={isSynced || isSubmitting || row.origin === 'China'}
                              data-bulk-row={rowIdx}
                              data-bulk-col={5}
                              value={row.dInput}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 5 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting && row.origin !== 'China') {
                                  setActiveCell({ rowIdx, colIdx: 5 });
                                  setEditingCell({ rowIdx, colIdx: 5 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting || row.origin === 'China') return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...recalculateBulkRowFields(r, 'd', val, pricingCtx),
                                  overrides: { ...(r.overrides || {}), d: val.trim() !== '' }
                                }));
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 5, ev, suggestions)}
                              placeholder={row.origin === 'China' ? '—' : '0'}
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs font-mono text-right text-cyan-300 outline-none ${cellRingClass(5, 'focus:border-cyan-400')} ${isSynced || row.origin === 'China' ? 'opacity-35 cursor-default' : ''}`}
                            />
                          </td>

                          {/* Yuan (readOnly when Dubai so arrows traverse cleanly without edits) */}
                          <td className="py-2 px-1.5">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              readOnly={isSynced || isSubmitting || row.origin === 'Dubai'}
                              aria-readonly={isSynced || isSubmitting || row.origin === 'Dubai'}
                              data-bulk-row={rowIdx}
                              data-bulk-col={6}
                              value={row.yuanInput}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 6 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting && row.origin !== 'Dubai') {
                                  setActiveCell({ rowIdx, colIdx: 6 });
                                  setEditingCell({ rowIdx, colIdx: 6 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting || row.origin === 'Dubai') return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...recalculateBulkRowFields(r, 'yuan', val, pricingCtx),
                                  overrides: { ...(r.overrides || {}), yuan: val.trim() !== '' }
                                }));
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 6, ev, suggestions)}
                              placeholder={row.origin === 'Dubai' ? '—' : '0'}
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs font-mono text-right text-amber-300 outline-none ${cellRingClass(6, 'focus:border-amber-400')} ${isSynced || row.origin === 'Dubai' ? 'opacity-35 cursor-default' : ''}`}
                            />
                          </td>

                          {/* USD+ */}
                          <td className="py-2 px-1.5">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              readOnly={isSynced || isSubmitting}
                              aria-readonly={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={7}
                              value={row.usdInput}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 7 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 7 });
                                  setEditingCell({ rowIdx, colIdx: 7 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => ({
                                  ...recalculateBulkRowFields(r, 'usd', val, pricingCtx),
                                  overrides: { ...(r.overrides || {}), usd: val.trim() !== '' }
                                }));
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 7, ev, suggestions)}
                              placeholder="0.00"
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs font-mono text-right text-emerald-300 outline-none ${cellRingClass(7, 'focus:border-emerald-400')} ${isSynced ? 'opacity-60 cursor-not-allowed' : ''}`}
                            />
                          </td>

                          {/* Sales Price */}
                          <td className="py-2 px-1.5">
                            {(() => {
                              const fb = najiSalesFeedback[row.draftId];
                              const lossInfo = getRowLossWarning(ev.usdNum, row.salesPriceInput);
                              return (
                                <div>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    readOnly={isSynced || isSubmitting}
                                    aria-readonly={isSynced || isSubmitting}
                                    data-bulk-row={rowIdx}
                                    data-bulk-col={8}
                                    value={row.salesPriceInput}
                                    onFocus={() => setActiveCell({ rowIdx, colIdx: 8 })}
                                    onMouseDown={() => {
                                      if (!isSynced && !isSubmitting) {
                                        setActiveCell({ rowIdx, colIdx: 8 });
                                        setEditingCell({ rowIdx, colIdx: 8 });
                                      }
                                    }}
                                    onChange={(e) => {
                                      if (isSynced || isSubmitting) return;
                                      handleRowSalesInputChange(row.draftId, e.target.value);
                                    }}
                                    onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 8, ev, suggestions)}
                                    placeholder="0.00"
                                    className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs font-mono text-right outline-none ${
                                      lossInfo.isLoss && !isSynced
                                        ? 'border-rose-500/80 text-rose-300 focus:border-rose-400'
                                        : `text-violet-300 ${cellRingClass(8, 'focus:border-violet-400')}`
                                    } ${isSynced ? 'opacity-60 cursor-not-allowed' : ''}`}
                                  />
                                  {!isSynced && lossInfo.isLoss && (
                                    <div className="mt-1 flex justify-end">
                                      <span
                                        title={`Sales Price is $${lossInfo.lossAmount.toFixed(2)} below USD+ Cost ($${ev.usdNum.toFixed(2)})`}
                                        className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] font-bold font-mono whitespace-nowrap"
                                      >
                                        Loss -${lossInfo.lossAmount.toFixed(2)}
                                      </span>
                                    </div>
                                  )}
                                  {!isSynced && fb?.status === 'no_previous_price' && row.salesPriceInput.trim() === '' && (
                                    <div className="mt-1 text-right text-[10px] text-amber-300/90 leading-tight">
                                      No Previous Sales Price
                                    </div>
                                  )}
                                  {!isSynced && fb?.status === 'manual_preserved' && (
                                    <div className="mt-1 text-right text-[10px] text-slate-400 leading-tight">
                                      Manual kept
                                    </div>
                                  )}
                                  {!isSynced && fb?.status === 'needs_confirmation' && fb.candidates.length > 0 && (
                                    <div className="mt-1 space-y-1">
                                      {fb.candidates.slice(0, 3).map((sug) => (
                                        <button
                                          key={`${sug.partId}-${sug.salesPrice}`}
                                          type="button"
                                          title={`${sug.partName} · ${sug.companyName || 'Catalog'} (${sug.shippingMethod})`}
                                          onClick={() => handleConfirmNajiSuggestion(row.draftId, sug)}
                                          className="w-full text-right px-1.5 py-0.5 rounded bg-teal-950/80 hover:bg-teal-800/70 border border-teal-600/50 text-teal-200 text-[10px] font-mono leading-tight cursor-pointer transition-colors"
                                        >
                                          <span className="font-bold">Use ${sug.salesPrice.toFixed(2)}</span>
                                          <span className="block text-[9px] text-teal-300/80 truncate">
                                            {sug.companyName || 'Catalog'} · {sug.shippingMethod === 'sea' ? 'Sea' : 'Air'}
                                          </span>
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          {/* Company */}
                          <td className="py-2 px-1.5">
                            <input
                              type="text"
                              list="bulk-default-companies"
                              readOnly={isSynced || isSubmitting}
                              aria-readonly={isSynced || isSubmitting}
                              data-bulk-row={rowIdx}
                              data-bulk-col={9}
                              value={row.companyName}
                              onFocus={() => setActiveCell({ rowIdx, colIdx: 9 })}
                              onMouseDown={() => {
                                if (!isSynced && !isSubmitting) {
                                  setActiveCell({ rowIdx, colIdx: 9 });
                                  setEditingCell({ rowIdx, colIdx: 9 });
                                }
                              }}
                              onChange={(e) => {
                                if (isSynced || isSubmitting) return;
                                const val = e.target.value;
                                updateRowById(row.draftId, (r) => {
                                  const next = recalculateBulkRowFields(r, 'company', val, pricingCtx);
                                  const originAutoChanged = next.origin !== r.origin;
                                  return {
                                    ...next,
                                    overrides: {
                                      ...(r.overrides || {}),
                                      companyName: true,
                                      ...(originAutoChanged ? { origin: true } : {})
                                    }
                                  };
                                });
                              }}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 9, ev, suggestions)}
                              placeholder="Company..."
                              className={`w-full bg-[#070c18] border rounded-lg px-2 py-1.5 text-xs text-white outline-none ${cellRingClass(9, 'focus:border-cyan-400')} ${isSynced ? 'opacity-60 cursor-not-allowed' : ''}`}
                            />
                          </td>

                          {/* Status */}
                          <td className="py-2 px-1.5">
                            <div className="space-y-1">
                              {renderStatusBadges(ev)}
                              {ev.matchedExisting && !isSynced && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => updateRowById(row.draftId, (r) => ({ ...r, userAction: r.userAction === 'skip' ? 'update' : 'skip' }))}
                                    className="text-[10px] font-mono underline text-cyan-300 hover:text-white cursor-pointer"
                                  >
                                    {row.userAction === 'skip' ? 'Switch to Update' : 'Skip Instead'}
                                  </button>
                                </div>
                              )}
                              {ev.validationErrors.length > 0 && (
                                <div className="text-[10px] text-rose-300 leading-tight">{ev.validationErrors[0]}</div>
                              )}
                              {ev.duplicateReason && (
                                <div className="text-[10px] text-amber-300 leading-tight">{ev.duplicateReason}</div>
                              )}
                            </div>
                          </td>

                          {/* Actions */}
                          <td className="py-2 px-1.5 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                title="Expand row details (Date, Cargo $, Old vs New)"
                                onClick={() => toggleExpandRow(row.draftId)}
                                className={`p-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                                  isExpanded
                                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                                }`}
                              >
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                disabled={isSubmitting}
                                title="Duplicate Row"
                                onClick={() => handleDuplicateRow(row.draftId)}
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-indigo-950/60 border border-slate-700 hover:border-indigo-500/50 text-slate-300 hover:text-indigo-300 cursor-pointer disabled:opacity-40"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSubmitting}
                                title="Remove Draft Row"
                                onClick={() => handleRemoveRow(row.draftId)}
                                className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-700 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 cursor-pointer disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Expandable Row Details Drawer */}
                        {isExpanded && (
                          <tr className="bg-[#091224]/90 border-b border-cyan-800/30">
                            <td colSpan={14} className="px-4 py-3">
                              <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
                                <div className="flex flex-wrap items-center gap-4">
                                  <div>
                                    <label className="block text-[10px] text-slate-400 uppercase mb-1">Cargo Expense ($)</label>
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      disabled={isSynced || isSubmitting}
                                      value={row.expenseInput}
                                      onChange={(e) => updateRowById(row.draftId, (r) => recalculateBulkRowFields(r, 'expense', e.target.value, pricingCtx))}
                                      className="w-24 bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 font-mono text-cyan-300 outline-none"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10px] text-slate-400 uppercase mb-1">Date Added</label>
                                    <input
                                      type="date"
                                      disabled={isSynced || isSubmitting || Boolean(ev.matchedExisting)}
                                      value={ev.matchedExisting?.purchaseDate || row.dateAdded}
                                      onChange={(e) =>
                                        updateRowById(row.draftId, (r) => ({
                                          ...r,
                                          dateAdded: e.target.value,
                                          overrides: { ...(r.overrides || {}), dateAdded: true }
                                        }))
                                      }
                                      className="bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-lg px-2 py-1 font-mono text-slate-200 outline-none disabled:opacity-60"
                                    />
                                  </div>
                                </div>

                                {ev.matchedExisting && (
                                  <div className="p-2.5 rounded-xl bg-slate-900/90 border border-amber-500/30 flex flex-wrap items-center gap-4 font-mono text-[11px]">
                                    <div>
                                      <span className="text-slate-400">Old Catalog Prices: </span>
                                      <span className="text-slate-200">
                                        {ev.oldD} D · ¥{ev.oldYuan} · USD+ ${ev.oldUsd} · Sale ${ev.oldSalesPrice}
                                      </span>
                                    </div>
                                    <ArrowRight className="w-3.5 h-3.5 text-cyan-400" />
                                    <div>
                                      <span className="text-cyan-300">New Prices: </span>
                                      <span className="text-white font-bold">
                                        {ev.dirhamNum} D · ¥{ev.yuanNum} · USD+ ${ev.usdNum} · Sale ${ev.salesPriceNum}
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>

              {/* MOBILE / SMALL TABLET RESPONSIVE INVOICE CARDS */}
              <div className="md:hidden p-3 space-y-3">
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => handleRunFillNajiSales()}
                    disabled={isSubmitting || unsyncedRowIds.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 text-white text-xs font-bold shadow-sm shadow-teal-950/50 cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>Fill NAJI Sales</span>
                  </button>
                </div>
                {evaluated.map((ev, rowIdx) => {
                  const row = ev.row;
                  const isSynced = row.syncState === 'synced_added' || row.syncState === 'synced_updated';
                  const searchCategoryScope =
                    isAutoDetectMode && !row.overrides?.cat
                      ? ''
                      : (row.cat || defaults.category);
                  const effectiveRowCategory = searchCategoryScope;
                  const showMobileAutocomplete =
                    activeAutocompleteDraftId === row.draftId &&
                    row.name.trim().length >= 1 &&
                    !isSynced &&
                    !isSubmitting;
                  const suggestions = showMobileAutocomplete
                    ? searchCatalogSuggestions(row.name, parts, searchCategoryScope, isAutoDetectMode ? 10 : 6)
                    : [];
                  const mobileCatSuggestion =
                    isAutoDetectMode && !row.cat.trim() && row.name.trim() && !isSynced
                      ? suggestCategoryForProductName(row.name, categories, parts)
                      : null;
                  return (
                    <div
                      key={row.draftId}
                      className={`p-3.5 rounded-2xl border space-y-2.5 ${
                        isSynced
                          ? 'bg-emerald-950/20 border-emerald-500/40'
                          : ev.status === 'error'
                          ? 'bg-rose-950/15 border-rose-500/40'
                          : ev.status === 'duplicate'
                          ? 'bg-amber-950/15 border-amber-500/40'
                          : 'bg-[#0b111e] border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <input
                            type="checkbox"
                            disabled={isSynced || isSubmitting}
                            checked={!isSynced && selectedDraftIds.has(row.draftId)}
                            onChange={() => toggleSelectRow(row.draftId)}
                            aria-label={`Select row ${rowIdx + 1}`}
                            className="accent-cyan-500 rounded cursor-pointer"
                          />
                          <span className="text-xs font-mono text-slate-400 font-bold">#{rowIdx + 1}</span>
                          <span className="text-[11px] font-mono text-cyan-300 bg-cyan-950/70 border border-cyan-800/50 px-2 py-0.5 rounded">
                            {ev.resolvedId || 'AUTO-ID'}
                          </span>
                          {renderStatusBadges(ev)}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDuplicateRow(row.draftId)}
                            className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300"
                            aria-label="Duplicate Row"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(row.draftId)}
                            className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-rose-300"
                            aria-label="Remove Row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="relative">
                        <label className="block text-[10px] text-slate-400 uppercase mb-1">Product Name *</label>
                        <input
                          type="text"
                          disabled={isSynced || isSubmitting}
                          value={row.name}
                          onFocus={() => setActiveAutocompleteDraftId(row.draftId)}
                          onBlur={() => setTimeout(() => setActiveAutocompleteDraftId((cur) => (cur === row.draftId ? null : cur)), 160)}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateRowById(row.draftId, (r) => {
                              if (!isAutoDetectMode || r.overrides?.cat) {
                                return { ...r, name: val };
                              }
                              if (!val.trim()) {
                                return { ...r, name: val, cat: '', catSource: undefined };
                              }
                              const catSug = suggestCategoryForProductName(val, categories, parts);
                              if (catSug.status === 'suggested' && catSug.category) {
                                return { ...r, name: val, cat: catSug.category, catSource: 'auto' };
                              }
                              return { ...r, name: val, cat: '', catSource: undefined };
                            });
                            setActiveAutocompleteDraftId(row.draftId);
                          }}
                          placeholder="Type model / spare part..."
                          className="w-full bg-[#070c18] border border-slate-700 focus:border-cyan-400 rounded-xl px-3 py-2 text-sm text-white outline-none"
                        />
                        {showMobileAutocomplete && suggestions.length > 0 && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-40 bg-[#0d1629] border border-cyan-500/60 rounded-xl shadow-2xl max-h-56 overflow-y-auto">
                            <div className="px-2.5 py-1 bg-cyan-950/70 border-b border-cyan-800/50 text-[10px] font-bold text-cyan-300 uppercase">
                              {effectiveRowCategory
                                ? `Matches in "${effectiveRowCategory}"`
                                : `Catalog Matches Across All Categories (${suggestions.length})`}
                            </div>
                            {suggestions.map((sug) => (
                              <button
                                key={sug.id}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  selectSuggestionForRow(row.draftId, sug);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-cyan-500/15 border-b border-slate-800/70 text-xs space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-white truncate">{sug.name}</span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 shrink-0">
                                    {sug.cat}
                                  </span>
                                </div>
                                <div className="text-[10px] font-mono text-slate-400">
                                  {sug.id} · {sug.companyName || 'No Company'} · {sug.shippingMethod === 'sea' ? 'Sea' : 'Air'} · {sug.d} D {sug.yuan ? `· ¥${sug.yuan} ` : ''}· USD+ ${sug.usd} · Sale ${sug.salesPrice}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {showMobileAutocomplete && suggestions.length === 0 && !ev.matchedExisting && (
                          <div className="mt-1 text-[11px] text-emerald-300 flex items-center gap-1">
                            <Sparkles className="w-3 h-3" />{' '}
                            {effectiveRowCategory ? `New Product in "${effectiveRowCategory}"` : 'New Product — Select or confirm category'}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Category *</label>
                          <select
                            disabled={isSynced || isSubmitting}
                            value={row.cat}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...r,
                                cat: val,
                                catSource: val ? 'manual' : undefined,
                                overrides: { ...(r.overrides || {}), cat: val !== '' }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-2 text-xs text-white outline-none"
                          >
                            {(isAutoDetectMode || !row.cat) && (
                              <option value="">-- Select Category --</option>
                            )}
                            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                            {!categories.includes(row.cat) && row.cat && (
                              <option value={row.cat}>{row.cat}</option>
                            )}
                          </select>
                          {isAutoDetectMode && !isSynced && row.cat && row.catSource === 'catalog' && (
                            <div className="mt-0.5 text-[10px] text-cyan-300">✓ From catalog</div>
                          )}
                          {isAutoDetectMode && !isSynced && row.cat && row.catSource === 'auto' && (
                            <div className="mt-0.5 flex items-center justify-between text-[10px]">
                              <span className="text-teal-300">✨ Suggested</span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateRowById(row.draftId, (r) => ({
                                    ...r,
                                    catSource: 'manual',
                                    overrides: { ...(r.overrides || {}), cat: true }
                                  }))
                                }
                                className="text-cyan-300 underline"
                              >
                                Confirm
                              </button>
                            </div>
                          )}
                          {mobileCatSuggestion && mobileCatSuggestion.candidates.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {mobileCatSuggestion.candidates.slice(0, 3).map((cand) => (
                                <button
                                  key={cand}
                                  type="button"
                                  onClick={() =>
                                    updateRowById(row.draftId, (r) => ({
                                      ...r,
                                      cat: cand,
                                      catSource: 'manual',
                                      overrides: { ...(r.overrides || {}), cat: true }
                                    }))
                                  }
                                  className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-600/50 text-[9px] text-cyan-200"
                                >
                                  {cand}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Company</label>
                          <input
                            type="text"
                            list="bulk-default-companies"
                            disabled={isSynced || isSubmitting}
                            value={row.companyName}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => {
                                const next = recalculateBulkRowFields(r, 'company', val, pricingCtx);
                                const originAutoChanged = next.origin !== r.origin;
                                return {
                                  ...next,
                                  overrides: {
                                    ...(r.overrides || {}),
                                    companyName: true,
                                    ...(originAutoChanged ? { origin: true } : {})
                                  }
                                };
                              });
                            }}
                            placeholder="Company"
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Origin</label>
                          <select
                            disabled={isSynced || isSubmitting}
                            value={row.origin}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...recalculateBulkRowFields(r, 'origin', val, pricingCtx),
                                overrides: { ...(r.overrides || {}), origin: true }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-2 text-xs text-white outline-none"
                          >
                            <option value="Dubai">🇦🇪 Dubai</option>
                            <option value="China">🇨🇳 China</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Shipment</label>
                          <select
                            disabled={isSynced || isSubmitting}
                            value={row.shippingMethod}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...recalculateBulkRowFields(r, 'shipping', val, pricingCtx),
                                overrides: { ...(r.overrides || {}), shippingMethod: true }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-2 text-xs text-white outline-none"
                          >
                            <option value="air">✈️ By Air</option>
                            <option value="sea">🚢 By Sea</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Dirham</label>
                          <input
                            type="number"
                            step="0.1"
                            disabled={isSynced || isSubmitting || row.origin === 'China'}
                            value={row.dInput}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...recalculateBulkRowFields(r, 'd', val, pricingCtx),
                                overrides: { ...(r.overrides || {}), d: val.trim() !== '' }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-mono text-cyan-300 outline-none disabled:opacity-35"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Yuan</label>
                          <input
                            type="number"
                            step="0.1"
                            disabled={isSynced || isSubmitting || row.origin === 'Dubai'}
                            value={row.yuanInput}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...recalculateBulkRowFields(r, 'yuan', val, pricingCtx),
                                overrides: { ...(r.overrides || {}), yuan: val.trim() !== '' }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-mono text-amber-300 outline-none disabled:opacity-35"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">USD+</label>
                          <input
                            type="number"
                            step="0.01"
                            disabled={isSynced || isSubmitting}
                            value={row.usdInput}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRowById(row.draftId, (r) => ({
                                ...recalculateBulkRowFields(r, 'usd', val, pricingCtx),
                                overrides: { ...(r.overrides || {}), usd: val.trim() !== '' }
                              }));
                            }}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-mono text-emerald-300 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 uppercase mb-1">Sales $</label>
                          <input
                            type="number"
                            step="0.01"
                            disabled={isSynced || isSubmitting}
                            value={row.salesPriceInput}
                            onChange={(e) => handleRowSalesInputChange(row.draftId, e.target.value)}
                            className="w-full bg-[#070c18] border border-slate-700 rounded-xl px-2 py-1.5 text-xs font-mono text-violet-300 outline-none"
                          />
                        </div>
                      </div>
                      {(() => {
                        const fb = najiSalesFeedback[row.draftId];
                        const lossInfo = getRowLossWarning(ev.usdNum, row.salesPriceInput);
                        if (isSynced) return null;
                        if (!lossInfo.isLoss && !fb) return null;
                        return (
                          <div className="space-y-1">
                            {lossInfo.isLoss && (
                              <div className="inline-flex items-center px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 text-[10px] font-bold font-mono">
                                Loss -${lossInfo.lossAmount.toFixed(2)} (Sales below USD+ ${ev.usdNum.toFixed(2)})
                              </div>
                            )}
                            {fb?.status === 'no_previous_price' && row.salesPriceInput.trim() === '' && (
                              <div className="text-[10px] text-amber-300">No Previous Sales Price</div>
                            )}
                            {fb?.status === 'needs_confirmation' && fb.candidates.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {fb.candidates.slice(0, 3).map((sug) => (
                                  <button
                                    key={`mob-${sug.partId}-${sug.salesPrice}`}
                                    type="button"
                                    onClick={() => handleConfirmNajiSuggestion(row.draftId, sug)}
                                    className="px-2 py-1 rounded-lg bg-teal-950/80 border border-teal-600/50 text-teal-200 text-[10px] font-mono cursor-pointer"
                                  >
                                    Use ${sug.salesPrice.toFixed(2)} ({sug.companyName || 'Catalog'} · {sug.shippingMethod === 'sea' ? 'Sea' : 'Air'})
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {ev.validationErrors.length > 0 && (
                        <div className="text-[11px] text-rose-300">{ev.validationErrors.join(' · ')}</div>
                      )}
                      {ev.duplicateReason && (
                        <div className="text-[11px] text-amber-300">{ev.duplicateReason}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Sticky Bottom Action Bar */}
            <div className="px-4 sm:px-6 py-3 bg-[#070c18] border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                  Products: <strong className="text-white">{summary.nonEmptyProducts}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-950/50 border border-emerald-700/40 text-emerald-300">
                  New: <strong>{summary.newProducts}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-indigo-950/50 border border-indigo-700/40 text-indigo-300">
                  Update: <strong>{summary.productsToUpdate}</strong>
                </span>
                {summary.skippedProducts > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-400">
                    Skipped: <strong>{summary.skippedProducts}</strong>
                  </span>
                )}
                {(summary.invalidProducts > 0 || summary.duplicateProducts > 0) && (
                  <span className="px-2.5 py-1 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-300 font-bold">
                    Blockers: {summary.invalidProducts + summary.duplicateProducts}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleRequestClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={summary.nonEmptyProducts === 0}
                  onClick={() => {
                    sound.playTick();
                    setStep('review');
                  }}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 via-teal-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs sm:text-sm font-bold shadow-lg shadow-cyan-950/50 flex items-center gap-2 cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>Review All Products ({summary.nonEmptyProducts})</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== STEP 2: REVIEW BEFORE SAVING ==================== */}
        {step === 'review' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
              {/* 10 Summary Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                {[
                  { label: 'Total Products', val: summary.nonEmptyProducts, cls: 'bg-slate-900 border-slate-700 text-white' },
                  { label: 'New Products', val: summary.newProducts, cls: 'bg-emerald-950/50 border-emerald-600/40 text-emerald-300' },
                  { label: 'Existing Matches', val: summary.existingProducts, cls: 'bg-amber-950/40 border-amber-600/40 text-amber-300' },
                  { label: 'Products to Update', val: summary.productsToUpdate, cls: 'bg-indigo-950/50 border-indigo-500/40 text-indigo-300' },
                  { label: 'Price Increases', val: summary.priceIncreases, cls: 'bg-amber-950/40 border-amber-500/40 text-amber-300' },
                  { label: 'Price Decreases', val: summary.priceDecreases, cls: 'bg-teal-950/40 border-teal-500/40 text-teal-300' },
                  { label: 'Unchanged', val: summary.unchangedProducts, cls: 'bg-slate-900 border-slate-700 text-slate-300' },
                  { label: 'Duplicates', val: summary.duplicateProducts, cls: summary.duplicateProducts > 0 ? 'bg-amber-950/70 border-amber-500 text-amber-200' : 'bg-slate-900 border-slate-800 text-slate-400' },
                  { label: 'Invalid', val: summary.invalidProducts, cls: summary.invalidProducts > 0 ? 'bg-rose-950/70 border-rose-500 text-rose-200' : 'bg-slate-900 border-slate-800 text-slate-400' },
                  { label: 'Skipped', val: summary.skippedProducts, cls: 'bg-slate-900 border-slate-800 text-slate-400' }
                ].map((m) => (
                  <div key={m.label} className={`p-3 rounded-2xl border ${m.cls}`}>
                    <div className="text-[10px] uppercase tracking-wider opacity-80 font-semibold">{m.label}</div>
                    <div className="text-xl font-mono font-bold mt-0.5">{m.val}</div>
                  </div>
                ))}
              </div>

              {summary.hasBlockers && (
                <div className="p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/50 flex items-center gap-3 text-xs sm:text-sm text-rose-200">
                  <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
                  <span>
                    Resolve all <strong>{summary.invalidProducts} validation error(s)</strong> and <strong>{summary.duplicateProducts} duplicate conflict(s)</strong> before saving, or switch rows to editing to fix/remove them.
                  </span>
                </div>
              )}

              {/* Side-by-Side Old vs New Review Table */}
              <div className="rounded-2xl border border-slate-800 overflow-x-auto bg-[#070c18]">
                <table className="w-full text-left border-collapse min-w-[900px]">
                  <thead className="bg-[#0c1425] border-b border-slate-800 text-[11px] font-bold uppercase text-slate-300">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Product &amp; ID</th>
                      <th className="py-2.5 px-3">Category · Company · Cargo</th>
                      <th className="py-2.5 px-3 text-right">Old Prices</th>
                      <th className="py-2.5 px-3 text-right">New Prices</th>
                      <th className="py-2.5 px-3">Status &amp; Decision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-xs">
                    {evaluated
                      .filter((ev) => !ev.isEmpty)
                      .map((ev) => (
                        <tr key={ev.row.draftId} className="hover:bg-slate-900/40">
                          <td className="py-2.5 px-3 font-mono text-slate-400">{ev.rowIndex + 1}</td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-white">{ev.row.name}</div>
                            <div className="text-[11px] font-mono text-cyan-300">{ev.resolvedId}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-300">
                            <div>{ev.row.cat}</div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                              <span>{ev.effectiveCompany || 'No Company'}</span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5">
                                {ev.effectiveShipping === 'sea' ? <Ship className="w-3 h-3 text-blue-400" /> : <Plane className="w-3 h-3 text-emerald-400" />}
                                {ev.effectiveShipping === 'sea' ? 'By Sea' : 'By Air'}
                              </span>
                              <span>· {ev.effectiveOrigin}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-400">
                            {ev.matchedExisting ? (
                              <div>
                                <div>{ev.oldD} D / ¥{ev.oldYuan}</div>
                                <div>USD+ ${ev.oldUsd} · Sale ${ev.oldSalesPrice}</div>
                              </div>
                            ) : (
                              <span>— New —</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono">
                            <div className="text-cyan-300">{ev.dirhamNum} D / ¥{ev.yuanNum}</div>
                            <div className="text-emerald-300 font-bold">USD+ ${ev.usdNum} · <span className="text-violet-300">Sale ${ev.salesPriceNum}</span></div>
                          </td>
                          <td className="py-2.5 px-3 space-y-1">
                            {renderStatusBadges(ev)}
                            {ev.priceDiffSummary && (
                              <div className="text-[10px] font-mono text-slate-300">{ev.priceDiffSummary}</div>
                            )}
                            {ev.validationErrors.length > 0 && (
                              <div className="text-[10px] text-rose-300">{ev.validationErrors.join(' · ')}</div>
                            )}
                            {ev.duplicateReason && (
                              <div className="text-[10px] text-amber-300">{ev.duplicateReason}</div>
                            )}
                            {ev.matchedExisting && (
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => updateRowById(ev.row.draftId, (r) => ({ ...r, userAction: r.userAction === 'skip' ? 'update' : 'skip' }))}
                                className="text-[10px] font-mono underline text-cyan-300 hover:text-white cursor-pointer"
                              >
                                {ev.row.userAction === 'skip' ? 'Include as Update' : 'Skip This Match'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-4 sm:px-6 py-3 bg-[#070c18] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  sound.playTick();
                  setStep('edit');
                }}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Editing</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting || summary.hasBlockers || summary.readyToSaveCount === 0}
                onClick={() => executeSubmissionQueue()}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-40 text-white text-xs sm:text-sm font-bold shadow-lg shadow-emerald-950/50 flex items-center gap-2 cursor-pointer"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>Save All Products ({summary.readyToSaveCount})</span>
              </button>
            </div>
          </div>
        )}

        {/* ==================== STEP 3: FINAL REPORT ==================== */}
        {step === 'report' && runReport && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-6 max-w-4xl mx-auto w-full">
              <div className={`p-5 rounded-3xl border flex items-center gap-4 ${
                runReport.failedCount === 0
                  ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-100'
                  : 'bg-amber-950/40 border-amber-500/50 text-amber-100'
              }`}>
                {runReport.failedCount === 0 ? (
                  <CheckCircle2 className="w-10 h-10 text-emerald-400 shrink-0" />
                ) : (
                  <AlertCircle className="w-10 h-10 text-amber-400 shrink-0" />
                )}
                <div>
                  <h3 className="text-lg font-bold">
                    {runReport.failedCount === 0
                      ? 'Bulk Sync Completed Successfully'
                      : `Partial Sync Completed (${runReport.failedCount} Failed)`}
                  </h3>
                  <p className="text-xs sm:text-sm opacity-90 mt-0.5">
                    {runReport.failedCount === 0
                      ? 'All confirmed products were written to Google Sheets and updated across Catalog and Price Tracker.'
                      : 'Confirmed products are already saved. Failed rows remain preserved in your draft so you can retry without duplicating synced items.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                  <div className="text-xs text-slate-400">Total Submitted</div>
                  <div className="text-2xl font-mono font-bold text-white mt-1">{runReport.totalSubmitted}</div>
                </div>
                <div className="p-4 rounded-2xl bg-emerald-950/40 border border-emerald-600/40">
                  <div className="text-xs text-emerald-300">Successfully Added</div>
                  <div className="text-2xl font-mono font-bold text-emerald-300 mt-1">{runReport.addedCount}</div>
                </div>
                <div className="p-4 rounded-2xl bg-indigo-950/40 border border-indigo-500/40">
                  <div className="text-xs text-indigo-300">Successfully Updated</div>
                  <div className="text-2xl font-mono font-bold text-indigo-300 mt-1">{runReport.updatedCount}</div>
                </div>
                <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                  <div className="text-xs text-slate-400">Skipped Products</div>
                  <div className="text-2xl font-mono font-bold text-slate-300 mt-1">{runReport.skippedCount}</div>
                </div>
                <div className={`p-4 rounded-2xl border ${runReport.failedCount > 0 ? 'bg-rose-950/40 border-rose-500/50' : 'bg-slate-900 border-slate-800'}`}>
                  <div className="text-xs text-rose-300">Failed Products</div>
                  <div className="text-2xl font-mono font-bold text-rose-300 mt-1">{runReport.failedCount}</div>
                </div>
                <div className="p-4 rounded-2xl bg-cyan-950/30 border border-cyan-600/40">
                  <div className="text-xs text-cyan-300">Google Sheets Sync Status</div>
                  <div className="text-sm font-bold text-cyan-200 mt-2">
                    {runReport.failedCount === 0
                      ? 'Synced & Verified'
                      : `${runReport.addedCount + runReport.updatedCount} Synced / ${runReport.failedCount} Pending`}
                  </div>
                </div>
              </div>

              {runReport.failedItems.length > 0 && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-950/20 p-4 space-y-2">
                  <div className="text-xs font-bold uppercase text-rose-300">Failed Rows (Preserved for Retry)</div>
                  <div className="divide-y divide-rose-900/40 max-h-52 overflow-y-auto">
                    {runReport.failedItems.map((fi) => (
                      <div key={fi.draftId} className="py-2 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <span className="font-bold text-white">{fi.name}</span>
                          <span className="ml-2 font-mono text-cyan-300">{fi.id}</span>
                        </div>
                        <span className="text-rose-300 text-right">{fi.error}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-4 sm:px-6 py-4 bg-[#070c18] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {runReport.failedCount > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={handleRetryFailed}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Retry Failed Products ({runReport.failedCount})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep('edit')}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      Edit Failed Rows
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleStartAnotherBatch}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-cyan-600/50 text-cyan-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Layers className="w-4 h-4" />
                  <span>Add Another Batch</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {runReport.addedCount + runReport.updatedCount > 0 && onViewSavedProducts && (
                  <button
                    type="button"
                    onClick={() => {
                      onViewSavedProducts(runReport.firstSavedName);
                      onClose();
                    }}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white text-xs font-bold cursor-pointer"
                  >
                    View Saved Products
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        <InvoiceScannerModal
          isOpen={showInvoiceScanner}
          onClose={() => setShowInvoiceScanner(false)}
          parts={parts}
          categories={categories}
          availableCompanies={availableCompanies}
          defaults={defaults}
          existingDraftRows={rows}
          pricingCtx={pricingCtx}
          onImportRows={(importedRows, skippedCount, duplicateCount) => {
            setRows((prev) => {
              const preserved = prev.filter((r) => !isBulkDraftRowEmpty(r));
              const next = [...preserved, ...importedRows];
              return next.length > 0 ? next : prev;
            });
            setStep('edit');
            const skipInfo =
              skippedCount > 0 || duplicateCount > 0
                ? ` (${skippedCount} skipped)`
                : '';
            setPasteNotice(
              `Imported ${importedRows.length} product${importedRows.length === 1 ? '' : 's'} from scanned invoice${skipInfo}.`
            );
            setTimeout(() => setPasteNotice(null), 6000);
          }}
        />
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
