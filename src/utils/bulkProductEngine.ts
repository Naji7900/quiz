import {
  SparePartItem,
  RegisteredCompany,
  calculatePricing,
  detectOriginFromCompany,
  generateSmartPartId,
  getNextSequentialDxId,
  normalizeProductKey,
  normalizeCargoKey,
  getPartCompositeKey
} from '../data/initialData';

export type BulkIdFormat = 'DX-000001' | 'DX0001' | 'SMART';

export type BulkRowAction = 'auto' | 'update' | 'skip';

export type BulkRowStatusKind =
  | 'new'
  | 'update'
  | 'existing'
  | 'increase'
  | 'decrease'
  | 'unchanged'
  | 'duplicate'
  | 'error'
  | 'skip';

export interface BulkBatchDefaults {
  companyName: string;
  category: string;
  origin: 'Dubai' | 'China';
  shippingMethod: 'air' | 'sea';
  airCargoRate: number;
  seaCargoRate: number;
  idFormat: BulkIdFormat;
  dateAdded: string;
}

export interface BulkFieldOverrides {
  cat?: boolean;
  companyName?: boolean;
  origin?: boolean;
  shippingMethod?: boolean;
  dateAdded?: boolean;
  d?: boolean;
  yuan?: boolean;
  usd?: boolean;
  salesPrice?: boolean;
}

export interface BulkPriceDefaults {
  defaultDirham: string;
  defaultYuan: string;
  defaultSales: string;
  autoApplyToNewRows: boolean;
}

export type BulkPriceApplyMode = 'all' | 'selected' | 'empty';

export interface BulkPriceApplyOptions {
  mode: BulkPriceApplyMode;
  selectedDraftIds?: Set<string>;
  overwriteManualOverrides?: boolean;
}

export interface BulkDraftRow {
  draftId: string;
  name: string;
  skuId: string;
  idManuallyEdited: boolean;
  cat: string;
  companyName: string;
  shippingMethod: 'air' | 'sea';
  origin: 'Dubai' | 'China';
  dInput: string;
  yuanInput: string;
  usdInput: string;
  salesPriceInput: string;
  salesPriceManual: boolean;
  expenseInput: string;
  expenseManual: boolean;
  dateAdded: string;
  /** Tracks which shared-default fields were manually overridden for this row */
  overrides?: BulkFieldOverrides;
  /** User action choice when an existing match is found or user wants to skip */
  userAction: BulkRowAction;
  /** Tracks whether this row already confirmed sync in current session so Retry skips it */
  syncState?: 'idle' | 'saving' | 'synced_added' | 'synced_updated' | 'failed';
  syncError?: string;
  submitRequestId?: string;
  syncedPart?: SparePartItem;
}

export interface BulkEvaluatedRow {
  row: BulkDraftRow;
  rowIndex: number;
  isEmpty: boolean;
  status: BulkRowStatusKind;
  secondaryBadges: ('existing' | 'increase' | 'decrease')[];
  statusLabel: string;
  matchedExisting: SparePartItem | null;
  sameNameOtherVariants: SparePartItem[];
  resolvedId: string;
  effectiveCompany: string;
  effectiveOrigin: 'Dubai' | 'China';
  effectiveShipping: 'air' | 'sea';
  dirhamNum: number;
  yuanNum: number;
  expenseNum: number;
  usdNum: number;
  salesPriceNum: number;
  oldD: number;
  oldYuan: number;
  oldUsd: number;
  oldSalesPrice: number;
  priceDiffSummary: string | null;
  validationErrors: string[];
  duplicateReason: string | null;
  willSubmit: boolean;
  effectiveIntent: 'add' | 'update' | 'skip' | 'blocked';
}

export interface BulkBatchSummary {
  totalRows: number;
  nonEmptyProducts: number;
  newProducts: number;
  existingProducts: number;
  productsToUpdate: number;
  priceIncreases: number;
  priceDecreases: number;
  unchangedProducts: number;
  duplicateProducts: number;
  invalidProducts: number;
  skippedProducts: number;
  readyToSaveCount: number;
  hasBlockers: boolean;
}

export interface BulkPricingContext {
  yuanRate: number;
  airCargoRate: number;
  seaCargoRate: number;
  companies: RegisteredCompany[];
}

export function getTodayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}

export function normalizeCategoryKey(value?: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ');
}

export function computeBulkDefaultUsdPreview(
  defaults: BulkBatchDefaults,
  priceDefaults: BulkPriceDefaults,
  yuanRate: number = 7.23
): number | null {
  const safeYuan = yuanRate && Number.isFinite(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;
  const exp = getCargoRateForShipping(defaults.shippingMethod, defaults.airCargoRate, defaults.seaCargoRate);
  if (defaults.origin === 'Dubai') {
    const d = parseFloat(priceDefaults.defaultDirham);
    if (Number.isFinite(d) && d > 0) {
      return calculatePricing(d, exp, safeYuan).costUsd;
    }
    return null;
  }
  const y = parseFloat(priceDefaults.defaultYuan);
  if (Number.isFinite(y) && y > 0) {
    return Number(((y / safeYuan) + exp).toFixed(2));
  }
  return null;
}

export function createEmptyBulkDraftRow(
  defaults: BulkBatchDefaults,
  overrides: Partial<BulkDraftRow> = {},
  priceDefaults?: BulkPriceDefaults,
  pricingCtx?: BulkPricingContext
): BulkDraftRow {
  const shipping = overrides.shippingMethod || defaults.shippingMethod || 'air';
  const defaultExp = shipping === 'sea' ? defaults.seaCargoRate : defaults.airCargoRate;
  let row: BulkDraftRow = {
    draftId: `bdr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    skuId: '',
    idManuallyEdited: false,
    cat: defaults.category || 'IPhone / LCD',
    companyName: defaults.companyName || '',
    shippingMethod: shipping,
    origin: overrides.origin || defaults.origin || 'Dubai',
    dInput: '',
    yuanInput: '',
    usdInput: '',
    salesPriceInput: '',
    salesPriceManual: false,
    expenseInput: String(defaultExp),
    expenseManual: false,
    dateAdded: defaults.dateAdded || getTodayIsoDate(),
    overrides: {},
    userAction: 'auto',
    syncState: 'idle',
    ...overrides
  };

  if (priceDefaults?.autoApplyToNewRows) {
    const ctx: BulkPricingContext = pricingCtx || {
      yuanRate: 7.23,
      airCargoRate: defaults.airCargoRate,
      seaCargoRate: defaults.seaCargoRate,
      companies: []
    };

    if (row.origin === 'Dubai' && !overrides.dInput) {
      const dNum = parseFloat(priceDefaults.defaultDirham);
      if (Number.isFinite(dNum) && dNum > 0) {
        row = recalculateBulkRowFields(row, 'd', priceDefaults.defaultDirham.trim(), ctx);
      }
    } else if (row.origin === 'China' && !overrides.yuanInput) {
      const yNum = parseFloat(priceDefaults.defaultYuan);
      if (Number.isFinite(yNum) && yNum > 0) {
        row = recalculateBulkRowFields(row, 'yuan', priceDefaults.defaultYuan.trim(), ctx);
      }
    }

    if (!overrides.salesPriceInput) {
      const sNum = parseFloat(priceDefaults.defaultSales);
      if (Number.isFinite(sNum) && sNum > 0) {
        row.salesPriceInput = priceDefaults.defaultSales.trim();
        row.salesPriceManual = true;
      }
    }
  }

  return row;
}

export function getCargoRateForShipping(
  shippingMethod: 'air' | 'sea',
  airCargoRate: number,
  seaCargoRate: number
): number {
  const air = Number.isFinite(airCargoRate) && airCargoRate >= 0 ? airCargoRate : 0.65;
  const sea = Number.isFinite(seaCargoRate) && seaCargoRate >= 0 ? seaCargoRate : 0.2;
  return shippingMethod === 'sea' ? sea : air;
}

/**
 * Exact Add Part pricing calculation parity:
 * - Dubai origin => Dirham drives USD+ = Number(((d / 3.67) + exp).toFixed(2)), Yuan disabled/cleared
 * - China origin => Yuan drives USD+ = Number(((yuan / yuanRate) + exp).toFixed(2)), Dirham disabled/cleared
 * - Reuses calculatePricing when Dirham-based, and matches Add Part's exact formula for Yuan & cargo.
 * - Preserves manual Sales Price if salesPriceManual is true.
 */
export function recalculateBulkRowFields(
  row: BulkDraftRow,
  changedField: 'd' | 'yuan' | 'usd' | 'salesPrice' | 'origin' | 'shipping' | 'expense' | 'company',
  rawValue: string,
  ctx: BulkPricingContext
): BulkDraftRow {
  const yuanRate = ctx.yuanRate && Number.isFinite(ctx.yuanRate) && ctx.yuanRate > 0 ? ctx.yuanRate : 7.23;
  const next: BulkDraftRow = { ...row };

  if (changedField === 'company') {
    next.companyName = rawValue;
    const autoOrigin = detectOriginFromCompany(ctx.companies, rawValue);
    if (autoOrigin === 'China' || autoOrigin === 'Dubai') {
      return recalculateBulkRowFields(next, 'origin', autoOrigin, ctx);
    }
    return next;
  }

  if (changedField === 'shipping') {
    const method: 'air' | 'sea' = rawValue === 'sea' ? 'sea' : 'air';
    const prevExp = parseFloat(next.expenseInput);
    const oldExp = Number.isFinite(prevExp) ? prevExp : getCargoRateForShipping(next.shippingMethod, ctx.airCargoRate, ctx.seaCargoRate);
    const nextDefaultExp = getCargoRateForShipping(method, ctx.airCargoRate, ctx.seaCargoRate);
    next.shippingMethod = method;
    if (!next.expenseManual) {
      next.expenseInput = String(nextDefaultExp);
    }
    const effectiveExp = next.expenseManual ? oldExp : nextDefaultExp;
    const d = parseFloat(next.dInput);
    const y = parseFloat(next.yuanInput);
    const u = parseFloat(next.usdInput);
    if (Number.isFinite(d) && d > 0) {
      const calc = calculatePricing(d, effectiveExp, yuanRate);
      next.usdInput = String(calc.costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(calc.costUsd);
    } else if (Number.isFinite(y) && y > 0) {
      const costUsd = Number(((y / yuanRate) + effectiveExp).toFixed(2));
      next.usdInput = String(costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(costUsd);
    } else if (Number.isFinite(u) && u > 0) {
      const adjusted = Number(Math.max(0, (u - oldExp) + effectiveExp).toFixed(2));
      next.usdInput = String(adjusted);
      if (!next.salesPriceManual) next.salesPriceInput = String(adjusted);
    }
    return next;
  }

  const effectiveExp = (() => {
    const parsed = parseFloat(changedField === 'expense' ? rawValue : next.expenseInput);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    return getCargoRateForShipping(next.shippingMethod, ctx.airCargoRate, ctx.seaCargoRate);
  })();

  if (changedField === 'origin') {
    const orig: 'Dubai' | 'China' = rawValue === 'China' ? 'China' : 'Dubai';
    next.origin = orig;
    if (orig === 'China') {
      next.dInput = '';
      const y = parseFloat(next.yuanInput);
      if (Number.isFinite(y) && y > 0) {
        const costUsd = Number(((y / yuanRate) + effectiveExp).toFixed(2));
        next.usdInput = String(costUsd);
        if (!next.salesPriceManual) next.salesPriceInput = String(costUsd);
      } else if (row.dInput.trim() !== '') {
        next.usdInput = '';
        if (!next.salesPriceManual) next.salesPriceInput = '';
      }
    } else {
      next.yuanInput = '';
      const d = parseFloat(next.dInput);
      if (Number.isFinite(d) && d > 0) {
        const calc = calculatePricing(d, effectiveExp, yuanRate);
        next.usdInput = String(calc.costUsd);
        if (!next.salesPriceManual) next.salesPriceInput = String(calc.costUsd);
      } else if (row.yuanInput.trim() !== '') {
        next.usdInput = '';
        if (!next.salesPriceManual) next.salesPriceInput = '';
      }
    }
    return next;
  }

  if (changedField === 'expense') {
    const prevExp = parseFloat(next.expenseInput) || 0;
    next.expenseInput = rawValue;
    next.expenseManual = rawValue.trim() !== '';
    const d = parseFloat(next.dInput);
    const y = parseFloat(next.yuanInput);
    const u = parseFloat(next.usdInput);
    if (Number.isFinite(d) && d > 0) {
      const calc = calculatePricing(d, effectiveExp, yuanRate);
      next.usdInput = String(calc.costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(calc.costUsd);
    } else if (Number.isFinite(y) && y > 0) {
      const costUsd = Number(((y / yuanRate) + effectiveExp).toFixed(2));
      next.usdInput = String(costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(costUsd);
    } else if (Number.isFinite(u) && u > 0) {
      const adjusted = Number(Math.max(0, (u - prevExp) + effectiveExp).toFixed(2));
      next.usdInput = String(adjusted);
      if (!next.salesPriceManual) next.salesPriceInput = String(adjusted);
    }
    return next;
  }

  if (changedField === 'd') {
    next.dInput = rawValue;
    const d = parseFloat(rawValue);
    if (Number.isFinite(d) && d > 0) {
      const calc = calculatePricing(d, effectiveExp, yuanRate);
      next.usdInput = String(calc.costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(calc.costUsd);
    } else if (!rawValue.trim() || (Number.isFinite(d) && d === 0)) {
      const y = parseFloat(next.yuanInput);
      if (Number.isFinite(y) && y > 0) {
        const costUsd = Number(((y / yuanRate) + effectiveExp).toFixed(2));
        next.usdInput = String(costUsd);
        if (!next.salesPriceManual) next.salesPriceInput = String(costUsd);
      } else {
        next.usdInput = '';
        if (!next.salesPriceManual) next.salesPriceInput = '';
      }
    }
    return next;
  }

  if (changedField === 'yuan') {
    next.yuanInput = rawValue;
    const y = parseFloat(rawValue);
    if (Number.isFinite(y) && y > 0) {
      const costUsd = Number(((y / yuanRate) + effectiveExp).toFixed(2));
      next.usdInput = String(costUsd);
      if (!next.salesPriceManual) next.salesPriceInput = String(costUsd);
    } else if (!rawValue.trim() || (Number.isFinite(y) && y === 0)) {
      const d = parseFloat(next.dInput);
      if (Number.isFinite(d) && d > 0) {
        const calc = calculatePricing(d, effectiveExp, yuanRate);
        next.usdInput = String(calc.costUsd);
        if (!next.salesPriceManual) next.salesPriceInput = String(calc.costUsd);
      } else {
        next.usdInput = '';
        if (!next.salesPriceManual) next.salesPriceInput = '';
      }
    }
    return next;
  }

  if (changedField === 'usd') {
    next.usdInput = rawValue;
    const u = parseFloat(rawValue);
    if (Number.isFinite(u) && u >= 0 && !next.salesPriceManual) {
      next.salesPriceInput = String(u);
    }
    return next;
  }

  if (changedField === 'salesPrice') {
    next.salesPriceInput = rawValue;
    next.salesPriceManual = rawValue.trim() !== '';
    return next;
  }

  return next;
}

export function isBulkDraftRowEmpty(row: BulkDraftRow): boolean {
  if (!row) return true;
  return (
    !String(row.name || '').trim() &&
    !String(row.dInput || '').trim() &&
    !String(row.yuanInput || '').trim() &&
    !String(row.usdInput || '').trim() &&
    !String(row.salesPriceInput || '').trim() &&
    !String(row.skuId || '').trim()
  );
}

export function hasRowManualOverrides(rows: BulkDraftRow[]): boolean {
  return rows.some((row) => {
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated') return false;
    const o = row.overrides;
    return Boolean(
      o?.cat ||
      o?.companyName ||
      o?.origin ||
      o?.shippingMethod ||
      o?.dateAdded ||
      row.expenseManual
    );
  });
}

/**
 * Applies Common Batch Settings to draft rows:
 * - Never touches already-synced rows (synced_added / synced_updated)
 * - In automatic mode (forceReplaceOverrides = false): updates only inherited fields (where row.overrides[field] !== true)
 * - In explicit bulk apply mode (forceReplaceOverrides = true): replaces overrides cleanly
 * - Recalculates USD+ and auto Sales Price whenever origin, shipment, or cargo rate changes
 */
export function applyBatchDefaultsToRows(
  rows: BulkDraftRow[],
  nextDefaults: BulkBatchDefaults,
  ctx: BulkPricingContext,
  forceReplaceOverrides: boolean = false
): BulkDraftRow[] {
  return rows.map((row) => {
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated') {
      return row;
    }

    const overrides = forceReplaceOverrides ? {} : { ...(row.overrides || {}) };
    let updated: BulkDraftRow = {
      ...row,
      overrides,
      ...(forceReplaceOverrides ? { expenseManual: false } : {})
    };

    if (forceReplaceOverrides || !overrides.companyName) {
      updated.companyName = nextDefaults.companyName || '';
    }
    if (forceReplaceOverrides || !overrides.cat) {
      updated.cat = nextDefaults.category || updated.cat;
    }
    if (forceReplaceOverrides || !overrides.dateAdded) {
      updated.dateAdded = nextDefaults.dateAdded || updated.dateAdded;
    }

    const targetOrigin =
      forceReplaceOverrides || !overrides.origin ? nextDefaults.origin : updated.origin;
    const targetShipping =
      forceReplaceOverrides || !overrides.shippingMethod
        ? nextDefaults.shippingMethod
        : updated.shippingMethod;

    const originChanged = targetOrigin !== updated.origin;
    const shippingChanged = targetShipping !== updated.shippingMethod;
    const expectedDefaultExp = getCargoRateForShipping(
      targetShipping,
      nextDefaults.airCargoRate,
      nextDefaults.seaCargoRate
    );
    const cargoRateChanged =
      !updated.expenseManual &&
      Math.abs((parseFloat(updated.expenseInput) || 0) - expectedDefaultExp) > 0.001;

    if (originChanged) {
      updated = recalculateBulkRowFields(updated, 'origin', targetOrigin, ctx);
    }
    if (shippingChanged || cargoRateChanged || forceReplaceOverrides) {
      updated = recalculateBulkRowFields(updated, 'shipping', targetShipping, ctx);
    }

    return updated;
  });
}

function parsePositivePriceStr(raw?: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const num = parseFloat(trimmed);
  if (!Number.isFinite(num) || num <= 0) return null;
  return trimmed;
}

export function countBulkPriceManualConflicts(
  rows: BulkDraftRow[],
  priceDefaults: BulkPriceDefaults,
  options: BulkPriceApplyOptions
): number {
  if (options.mode === 'empty') return 0;

  const dStr = parsePositivePriceStr(priceDefaults.defaultDirham);
  const yStr = parsePositivePriceStr(priceDefaults.defaultYuan);
  const sStr = parsePositivePriceStr(priceDefaults.defaultSales);
  if (!dStr && !yStr && !sStr) return 0;

  let conflicts = 0;
  for (const row of rows) {
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated') continue;
    if (options.mode === 'selected' && options.selectedDraftIds && !options.selectedDraftIds.has(row.draftId)) {
      continue;
    }

    const rowOrigin: 'Dubai' | 'China' = row.origin === 'China' ? 'China' : 'Dubai';
    const eligibleCostStr = rowOrigin === 'Dubai' ? dStr : yStr;
    const hasManualCost =
      rowOrigin === 'Dubai'
        ? Boolean(row.overrides?.d || row.overrides?.usd)
        : Boolean(row.overrides?.yuan || row.overrides?.usd);
    const hasManualSales = Boolean(row.overrides?.salesPrice);

    const costConflict = Boolean(eligibleCostStr && hasManualCost);
    const salesConflict = Boolean(sStr && hasManualSales);
    if (costConflict || salesConflict) {
      conflicts += 1;
    }
  }
  return conflicts;
}

/**
 * Applies Bulk Price Settings (Default Dirham, Default Yuan, Default Sales $) to unsaved draft rows:
 * - Never touches synced rows (synced_added / synced_updated)
 * - Blank default fields never overwrite existing prices
 * - Mixed-origin safety: Dirham only applies to Dubai rows; Yuan only applies to China rows
 * - Calculates USD+ individually per row's origin, shipment, exchange rate, and cargo expense
 * - Respects manual price overrides unless options.overwriteManualOverrides is true
 */
export function applyBulkPriceSettingsToRows(
  rows: BulkDraftRow[],
  priceDefaults: BulkPriceDefaults,
  ctx: BulkPricingContext,
  options: BulkPriceApplyOptions
): { rows: BulkDraftRow[]; updatedCount: number; skippedManualCount: number } {
  const dStr = parsePositivePriceStr(priceDefaults.defaultDirham);
  const yStr = parsePositivePriceStr(priceDefaults.defaultYuan);
  const sStr = parsePositivePriceStr(priceDefaults.defaultSales);

  if (!dStr && !yStr && !sStr) {
    return { rows, updatedCount: 0, skippedManualCount: 0 };
  }

  let updatedCount = 0;
  let skippedManualCount = 0;

  const nextRows = rows.map((row) => {
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated') {
      return row;
    }
    if (options.mode === 'selected' && options.selectedDraftIds && !options.selectedDraftIds.has(row.draftId)) {
      return row;
    }

    const rowOrigin: 'Dubai' | 'China' = row.origin === 'China' ? 'China' : 'Dubai';
    const eligibleCostStr = rowOrigin === 'Dubai' ? dStr : yStr;
    const hasManualCost =
      rowOrigin === 'Dubai'
        ? Boolean(row.overrides?.d || row.overrides?.usd)
        : Boolean(row.overrides?.yuan || row.overrides?.usd);
    const hasManualSales = Boolean(row.overrides?.salesPrice);

    const isCostEmpty =
      rowOrigin === 'Dubai'
        ? row.dInput.trim() === '' && row.usdInput.trim() === ''
        : row.yuanInput.trim() === '' && row.usdInput.trim() === '';
    const isSalesEmpty = row.salesPriceInput.trim() === '';

    let shouldApplyCost = false;
    let skippedManualOnRow = false;
    if (eligibleCostStr) {
      if (options.mode === 'empty') {
        shouldApplyCost = isCostEmpty;
      } else if (!hasManualCost || options.overwriteManualOverrides) {
        shouldApplyCost = true;
      } else {
        skippedManualOnRow = true;
      }
    }

    let shouldApplySales = false;
    if (sStr) {
      if (options.mode === 'empty') {
        shouldApplySales = isSalesEmpty;
      } else if (!hasManualSales || options.overwriteManualOverrides) {
        shouldApplySales = true;
      } else {
        skippedManualOnRow = true;
      }
    }

    if (skippedManualOnRow) {
      skippedManualCount += 1;
    }

    if (!shouldApplyCost && !shouldApplySales) {
      return row;
    }

    let updated: BulkDraftRow = {
      ...row,
      overrides: { ...(row.overrides || {}) }
    };

    if (shouldApplyCost && eligibleCostStr) {
      // Preserve whether Sales was previously manually overridden unless Sales is ALSO being explicitly overwritten
      const prevSalesInput = updated.salesPriceInput;
      const prevSalesManual = updated.salesPriceManual;
      if (rowOrigin === 'China') {
        updated = recalculateBulkRowFields(updated, 'yuan', yStr!, ctx);
        if (updated.overrides) {
          updated.overrides.yuan = false;
          updated.overrides.usd = false;
        }
      } else {
        updated = recalculateBulkRowFields(updated, 'd', dStr!, ctx);
        if (updated.overrides) {
          updated.overrides.d = false;
          updated.overrides.usd = false;
        }
      }
      if (!shouldApplySales && hasManualSales) {
        updated.salesPriceInput = prevSalesInput;
        updated.salesPriceManual = prevSalesManual;
      }
    }

    if (shouldApplySales && sStr) {
      updated.salesPriceInput = sStr;
      updated.salesPriceManual = true;
      if (updated.overrides) {
        updated.overrides.salesPrice = false;
      }
    }

    updatedCount += 1;
    return updated;
  });

  return { rows: nextRows, updatedCount, skippedManualCount };
}

/**
 * Autocomplete search against existing catalog parts.
 * Strictly filters by effective row category BEFORE matching Product Name / ID when a category filter is supplied.
 */
export function searchCatalogSuggestions(
  query: string,
  parts: SparePartItem[],
  categoryFilterOrLimit?: string | number,
  maybeLimit?: number
): SparePartItem[] {
  const q = normalizeProductKey(query);
  if (!q) return [];

  const categoryFilter =
    typeof categoryFilterOrLimit === 'string' ? categoryFilterOrLimit.trim() : '';
  const limit =
    typeof categoryFilterOrLimit === 'number'
      ? categoryFilterOrLimit
      : (maybeLimit ?? 12);

  const normalizedCatFilter = categoryFilter ? normalizeCategoryKey(categoryFilter) : '';
  const categoryScopedParts = normalizedCatFilter
    ? parts.filter((p) => normalizeCategoryKey(p.cat) === normalizedCatFilter)
    : parts;

  if (categoryScopedParts.length === 0) return [];

  const tokens = q.split(' ').filter(Boolean);
  const scored: { part: SparePartItem; rank: number }[] = [];

  for (const p of categoryScopedParts) {
    const pName = normalizeProductKey(p.name);
    const pId = normalizeProductKey(p.id);
    const pComp = normalizeProductKey(p.companyName);
    const combined = `${pName} ${pId} ${pComp}`;
    if (!tokens.every((t) => combined.includes(t))) continue;

    let rank = 10;
    if (pName === q) rank = 0;
    else if (pName.startsWith(q)) rank = 1;
    else if (pId === q) rank = 2;
    else if (pName.includes(q)) rank = 3;
    scored.push({ part: p, rank });
  }

  scored.sort((a, b) => a.rank - b.rank || a.part.name.localeCompare(b.part.name));
  return scored.slice(0, limit).map((s) => s.part);
}

/**
 * Populates a draft row from an existing catalog product selected in autocomplete:
 * - Preserves the user's selected batch Company, Shipment, and Origin (does NOT silently replace them).
 * - Preserves any prices already entered by the user; fills blank prices from the suggestion when helpful.
 * - Leaves Product ID resolution to 3-field identity matching (same Name+Company+Shipment updates & preserves ID;
 *   different Company/Shipment creates a separate SKU with a new unique ID).
 */
export function applyExistingSuggestionToRow(
  row: BulkDraftRow,
  existing: SparePartItem,
  defaults: BulkBatchDefaults
): BulkDraftRow {
  const rowOrigin: 'Dubai' | 'China' = row.origin === 'China' ? 'China' : 'Dubai';
  const rowShip: 'air' | 'sea' = row.shippingMethod === 'sea' ? 'sea' : 'air';
  const exp =
    row.expenseInput.trim() !== ''
      ? row.expenseInput
      : String(getCargoRateForShipping(rowShip, defaults.airCargoRate, defaults.seaCargoRate));

  const hasEnteredPrice =
    row.dInput.trim() !== '' ||
    row.yuanInput.trim() !== '' ||
    row.usdInput.trim() !== '' ||
    row.salesPriceInput.trim() !== '';

  const fillPrices = !hasEnteredPrice
    ? {
        dInput: rowOrigin === 'Dubai' && existing.d > 0 ? String(existing.d) : '',
        yuanInput: rowOrigin === 'China' && existing.yuan > 0 ? String(existing.yuan) : '',
        usdInput: existing.usd > 0 ? String(existing.usd) : '',
        salesPriceInput: existing.salesPrice > 0 ? String(existing.salesPrice) : '',
        salesPriceManual: existing.salesPrice > 0
      }
    : {};

  return {
    ...row,
    name: existing.name,
    skuId: '',
    idManuallyEdited: false,
    cat: row.overrides?.cat ? row.cat : (existing.cat || row.cat),
    expenseInput: exp,
    ...fillPrices,
    userAction: 'auto',
    syncState: 'idle',
    syncError: undefined
  };
}

function approxEq(a: number, b: number, tol: number = 0.015): boolean {
  return Math.abs(a - b) <= tol;
}

/**
 * Evaluates every draft row against:
 * - Existing catalog database (`parts`) + archived (`archivedParts`) using 3-field identity: Product Name + Company + Shipment
 * - In-batch duplicates (3-field identity collisions & duplicate SKU IDs)
 * - Validation rules (no silent empty/fake overwrites)
 * - Unique ID allocation for genuinely new rows
 */
export function evaluateBulkRows(
  rows: BulkDraftRow[],
  parts: SparePartItem[],
  archivedParts: SparePartItem[],
  defaults: BulkBatchDefaults,
  yuanRate: number = 7.23
): { evaluated: BulkEvaluatedRow[]; summary: BulkBatchSummary } {
  const safeYuanRate = yuanRate && Number.isFinite(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;

  // Index existing catalog by exact 3-field identity (Product Name + Company + Shipment)
  const existingByComposite = new Map<string, SparePartItem>();
  const existingByName = new Map<string, SparePartItem[]>();
  const existingIdsMap = new Map<string, SparePartItem>();

  for (const p of parts) {
    const key = getPartCompositeKey(p);
    if (!existingByComposite.has(key)) {
      existingByComposite.set(key, p);
    }
    const nk = normalizeProductKey(p.name);
    if (!existingByName.has(nk)) existingByName.set(nk, []);
    existingByName.get(nk)!.push(p);
    if (p.id) existingIdsMap.set(p.id.trim().toLowerCase(), p);
  }
  for (const ap of archivedParts) {
    if (ap.id && !existingIdsMap.has(ap.id.trim().toLowerCase())) {
      existingIdsMap.set(ap.id.trim().toLowerCase(), ap);
    }
  }

  // Track used IDs sequentially so every new draft row receives a unique sequential or smart ID
  const allocatedIds = new Set<string>(Array.from(existingIdsMap.keys()));
  const syntheticExistingForSeq: { id?: string }[] = [...parts, ...archivedParts];

  // Track in-batch 3-field identities & manual IDs
  const batchCompositeCount = new Map<string, number>();
  const batchManualIdCount = new Map<string, number>();

  const prePass = rows.map((row) => {
    const isAlreadySynced = row.syncState === 'synced_added' || row.syncState === 'synced_updated';
    const isEmpty = isBulkDraftRowEmpty(row);
    const effectiveCompany = (row.companyName || '').trim();
    const effectiveShipping: 'air' | 'sea' = row.shippingMethod === 'sea' ? 'sea' : 'air';
    const effectiveOrigin: 'Dubai' | 'China' = row.origin === 'China' ? 'China' : 'Dubai';
    const compositeKey = getPartCompositeKey({
      name: row.name,
      companyName: effectiveCompany,
      shippingMethod: effectiveShipping
    });
    const matchedExisting = !isEmpty && row.name.trim() ? existingByComposite.get(compositeKey) || null : null;

    if (!isEmpty && !isAlreadySynced && row.userAction !== 'skip' && row.name.trim()) {
      batchCompositeCount.set(compositeKey, (batchCompositeCount.get(compositeKey) || 0) + 1);
    }
    if (!isEmpty && !isAlreadySynced && row.userAction !== 'skip' && row.idManuallyEdited && row.skuId.trim()) {
      const idKey = row.skuId.trim().toLowerCase();
      batchManualIdCount.set(idKey, (batchManualIdCount.get(idKey) || 0) + 1);
    }
    return { row, isEmpty, isAlreadySynced, effectiveCompany, effectiveShipping, effectiveOrigin, compositeKey, matchedExisting };
  });

  const evaluated: BulkEvaluatedRow[] = prePass.map((pre, idx) => {
    const { row, isEmpty, isAlreadySynced, effectiveCompany, effectiveShipping, effectiveOrigin, compositeKey, matchedExisting } = pre;

    const rawD = row.dInput.trim() ? parseFloat(row.dInput) : 0;
    const rawYuan = row.yuanInput.trim() ? parseFloat(row.yuanInput) : 0;
    const rawExp = row.expenseInput.trim() !== ''
      ? parseFloat(row.expenseInput)
      : getCargoRateForShipping(effectiveShipping, defaults.airCargoRate, defaults.seaCargoRate);
    const expNum = Number.isFinite(rawExp) && rawExp >= 0 ? rawExp : 0;
    const dirhamNum = Number.isFinite(rawD) && rawD > 0 ? rawD : 0;
    const yuanNum = Number.isFinite(rawYuan) && rawYuan > 0 ? rawYuan : 0;

    let usdNum = row.usdInput.trim() ? parseFloat(row.usdInput) : NaN;
    if (!Number.isFinite(usdNum) || usdNum < 0) {
      if (dirhamNum > 0) usdNum = calculatePricing(dirhamNum, expNum, safeYuanRate).costUsd;
      else if (yuanNum > 0) usdNum = Number(((yuanNum / safeYuanRate) + expNum).toFixed(2));
      else usdNum = 0;
    }

    const parsedSales = row.salesPriceInput.trim() ? parseFloat(row.salesPriceInput) : NaN;
    const salesPriceNum = Number.isFinite(parsedSales) && parsedSales >= 0 ? parsedSales : usdNum;

    const sameNameAll = row.name.trim() ? existingByName.get(normalizeProductKey(row.name)) || [] : [];
    const sameNameOtherVariants = matchedExisting
      ? sameNameAll.filter((p) => p.id !== matchedExisting.id)
      : sameNameAll;

    // Resolve Product ID
    let resolvedId = '';
    if (isAlreadySynced && (row.syncedPart?.id || row.skuId)) {
      resolvedId = row.syncedPart?.id || row.skuId;
    } else if (matchedExisting) {
      resolvedId = matchedExisting.id; // Rule: Preserve existing Product IDs when updating records
    } else if (row.idManuallyEdited && row.skuId.trim()) {
      resolvedId = row.skuId.trim();
    } else if (!isEmpty) {
      if (defaults.idFormat === 'SMART') {
        resolvedId = generateSmartPartId(
          row.name || `ITEM-${idx + 1}`,
          effectiveCompany,
          effectiveShipping,
          effectiveOrigin,
          Array.from(allocatedIds).map((x) => x.toUpperCase())
        );
      } else {
        resolvedId = getNextSequentialDxId(syntheticExistingForSeq, defaults.idFormat);
      }
      allocatedIds.add(resolvedId.toLowerCase());
      syntheticExistingForSeq.push({ id: resolvedId });
    }

    if (isEmpty) {
      return {
        row,
        rowIndex: idx,
        isEmpty: true,
        status: 'skip',
        secondaryBadges: [],
        statusLabel: 'Empty Row',
        matchedExisting: null,
        sameNameOtherVariants: [],
        resolvedId: '',
        effectiveCompany,
        effectiveOrigin,
        effectiveShipping,
        dirhamNum: 0,
        yuanNum: 0,
        expenseNum: expNum,
        usdNum: 0,
        salesPriceNum: 0,
        oldD: 0,
        oldYuan: 0,
        oldUsd: 0,
        oldSalesPrice: 0,
        priceDiffSummary: null,
        validationErrors: [],
        duplicateReason: null,
        willSubmit: false,
        effectiveIntent: 'skip'
      };
    }

    if (isAlreadySynced) {
      return {
        row,
        rowIndex: idx,
        isEmpty: false,
        status: row.syncState === 'synced_updated' ? 'update' : 'new',
        secondaryBadges: [],
        statusLabel: row.syncState === 'synced_updated' ? 'Synced (Updated)' : 'Synced (Added)',
        matchedExisting,
        sameNameOtherVariants,
        resolvedId: resolvedId || matchedExisting?.id || '',
        effectiveCompany,
        effectiveOrigin,
        effectiveShipping,
        dirhamNum,
        yuanNum,
        expenseNum: expNum,
        usdNum,
        salesPriceNum,
        oldD: matchedExisting?.d || 0,
        oldYuan: matchedExisting?.yuan || 0,
        oldUsd: matchedExisting?.usd || 0,
        oldSalesPrice: matchedExisting?.salesPrice || 0,
        priceDiffSummary: null,
        validationErrors: [],
        duplicateReason: null,
        willSubmit: false,
        effectiveIntent: 'skip'
      };
    }

    if (row.userAction === 'skip') {
      return {
        row,
        rowIndex: idx,
        isEmpty: false,
        status: 'skip',
        secondaryBadges: matchedExisting ? ['existing'] : [],
        statusLabel: 'Skipped',
        matchedExisting,
        sameNameOtherVariants,
        resolvedId: resolvedId || matchedExisting?.id || '',
        effectiveCompany,
        effectiveOrigin,
        effectiveShipping,
        dirhamNum,
        yuanNum,
        expenseNum: expNum,
        usdNum,
        salesPriceNum,
        oldD: matchedExisting?.d || 0,
        oldYuan: matchedExisting?.yuan || 0,
        oldUsd: matchedExisting?.usd || 0,
        oldSalesPrice: matchedExisting?.salesPrice || 0,
        priceDiffSummary: null,
        validationErrors: [],
        duplicateReason: null,
        willSubmit: false,
        effectiveIntent: 'skip'
      };
    }

    // Validation Checks
    const validationErrors: string[] = [];
    if (!row.name.trim()) {
      validationErrors.push('Product Name is required');
    }
    if (!row.cat.trim() || row.cat === '__custom__') {
      validationErrors.push('Category is required');
    }
    if (effectiveOrigin === 'Dubai' && dirhamNum <= 0 && usdNum <= 0) {
      validationErrors.push('Enter Dirham price or USD+ cost');
    } else if (effectiveOrigin === 'China' && yuanNum <= 0 && usdNum <= 0) {
      validationErrors.push('Enter Yuan price or USD+ cost');
    } else if (dirhamNum <= 0 && yuanNum <= 0 && usdNum <= 0) {
      validationErrors.push('At least one valid cost price is required');
    }
    if (row.salesPriceInput.trim() === '' || Number.isNaN(parsedSales) || parsedSales <= 0) {
      validationErrors.push('Valid Sales $ is required');
    }
    if (row.expenseInput.trim() !== '' && (Number.isNaN(rawExp) || rawExp < 0)) {
      validationErrors.push('Cargo expense must be ≥ 0');
    }

    // Duplicate Checks (in-batch 3-field collision OR conflicting Product ID)
    let duplicateReason: string | null = null;
    if (row.name.trim() && (batchCompositeCount.get(compositeKey) || 0) > 1) {
      duplicateReason = `Duplicate in batch (${row.name.trim()} · ${effectiveCompany || 'No Company'} · ${effectiveShipping === 'sea' ? 'By Sea' : 'By Air'})`;
    } else if (row.idManuallyEdited && row.skuId.trim()) {
      const idKey = row.skuId.trim().toLowerCase();
      if ((batchManualIdCount.get(idKey) || 0) > 1) {
        duplicateReason = `Duplicate Product ID "${row.skuId.trim()}" within this batch`;
      } else {
        const dbConflict = existingIdsMap.get(idKey);
        if (dbConflict && (!matchedExisting || dbConflict.id.toLowerCase() !== matchedExisting.id.toLowerCase())) {
          duplicateReason = `Product ID "${row.skuId.trim()}" is already used by "${dbConflict.name}"`;
        }
      }
    }

    // Determine Status & Price Changes for Existing Matches
    let status: BulkRowStatusKind = 'new';
    const secondaryBadges: ('existing' | 'increase' | 'decrease')[] = [];
    let statusLabel = 'New Product';
    let priceDiffSummary: string | null = null;
    let isUnchanged = false;

    const oldD = matchedExisting?.d || 0;
    const oldYuan = matchedExisting?.yuan || 0;
    const oldUsd = matchedExisting?.usd || 0;
    const oldSalesPrice = matchedExisting?.salesPrice || 0;

    if (matchedExisting) {
      secondaryBadges.push('existing');
      const dIncreased = dirhamNum > 0 && dirhamNum > oldD + 0.015;
      const dDecreased = dirhamNum > 0 && oldD > 0 && dirhamNum < oldD - 0.015;
      const yIncreased = yuanNum > 0 && yuanNum > oldYuan + 0.015;
      const yDecreased = yuanNum > 0 && oldYuan > 0 && yuanNum < oldYuan - 0.015;
      const uIncreased = usdNum > 0 && usdNum > oldUsd + 0.015;
      const uDecreased = usdNum > 0 && oldUsd > 0 && usdNum < oldUsd - 0.015;
      const sIncreased = salesPriceNum > 0 && salesPriceNum > oldSalesPrice + 0.015;
      const sDecreased = salesPriceNum > 0 && oldSalesPrice > 0 && salesPriceNum < oldSalesPrice - 0.015;

      const hasIncrease = dIncreased || yIncreased || uIncreased || sIncreased;
      const hasDecrease = dDecreased || yDecreased || uDecreased || sDecreased;

      const catSame = normalizeProductKey(matchedExisting.cat) === normalizeProductKey(row.cat);
      const originSame = normalizeProductKey(matchedExisting.origin) === normalizeProductKey(effectiveOrigin);
      const dSame = approxEq(dirhamNum > 0 ? dirhamNum : oldD, oldD);
      const ySame = approxEq(yuanNum > 0 ? yuanNum : oldYuan, oldYuan);
      const uSame = approxEq(usdNum, oldUsd);
      const sSame = approxEq(salesPriceNum, oldSalesPrice);

      if (catSame && originSame && dSame && ySame && uSame && sSame && !hasIncrease && !hasDecrease) {
        isUnchanged = true;
        status = 'unchanged';
        statusLabel = 'No Change';
      } else {
        if (hasIncrease && !hasDecrease) {
          secondaryBadges.push('increase');
          status = 'increase';
          statusLabel = 'Price Increase';
        } else if (hasDecrease && !hasIncrease) {
          secondaryBadges.push('decrease');
          status = 'decrease';
          statusLabel = 'Price Decrease';
        } else if (hasIncrease) {
          secondaryBadges.push('increase');
          status = 'update';
          statusLabel = 'Update Existing';
        } else {
          status = 'update';
          statusLabel = 'Update Existing';
        }

        const diffs: string[] = [];
        if (oldD !== dirhamNum && dirhamNum > 0) diffs.push(`D: ${oldD}→${dirhamNum}`);
        if (oldYuan !== yuanNum && yuanNum > 0) diffs.push(`¥: ${oldYuan}→${yuanNum}`);
        if (!approxEq(oldUsd, usdNum)) diffs.push(`USD+: $${oldUsd}→$${usdNum}`);
        if (!approxEq(oldSalesPrice, salesPriceNum)) diffs.push(`Sales: $${oldSalesPrice}→$${salesPriceNum}`);
        if (!catSame) diffs.push(`Cat: ${matchedExisting.cat}→${row.cat}`);
        if (!originSame) diffs.push(`Origin: ${matchedExisting.origin || '—'}→${effectiveOrigin}`);
        priceDiffSummary = diffs.join(' · ') || 'Details changed';
      }
    }

    if (validationErrors.length > 0) {
      status = 'error';
      statusLabel = 'Validation Error';
    } else if (duplicateReason) {
      status = 'duplicate';
      statusLabel = 'Duplicate';
    }

    let effectiveIntent: 'add' | 'update' | 'skip' | 'blocked' = 'add';
    if (validationErrors.length > 0 || duplicateReason) {
      effectiveIntent = 'blocked';
    } else if (matchedExisting) {
      if (isUnchanged && row.userAction !== 'update') {
        effectiveIntent = 'skip';
      } else {
        effectiveIntent = 'update';
      }
    } else {
      effectiveIntent = 'add';
    }

    return {
      row,
      rowIndex: idx,
      isEmpty: false,
      status,
      secondaryBadges,
      statusLabel,
      matchedExisting,
      sameNameOtherVariants,
      resolvedId,
      effectiveCompany,
      effectiveOrigin,
      effectiveShipping,
      dirhamNum,
      yuanNum,
      expenseNum: expNum,
      usdNum,
      salesPriceNum,
      oldD,
      oldYuan,
      oldUsd,
      oldSalesPrice,
      priceDiffSummary,
      validationErrors,
      duplicateReason,
      willSubmit: effectiveIntent === 'add' || effectiveIntent === 'update',
      effectiveIntent
    };
  });

  // Compute summary stats
  let nonEmptyProducts = 0;
  let newProducts = 0;
  let existingProducts = 0;
  let productsToUpdate = 0;
  let priceIncreases = 0;
  let priceDecreases = 0;
  let unchangedProducts = 0;
  let duplicateProducts = 0;
  let invalidProducts = 0;
  let skippedProducts = 0;
  let readyToSaveCount = 0;

  for (const ev of evaluated) {
    if (ev.isEmpty) continue;
    nonEmptyProducts += 1;

    if (ev.matchedExisting) existingProducts += 1;
    if (ev.status === 'skip' || ev.effectiveIntent === 'skip') {
      if (ev.status === 'unchanged') unchangedProducts += 1;
      skippedProducts += 1;
    } else if (ev.status === 'error') {
      invalidProducts += 1;
    } else if (ev.status === 'duplicate') {
      duplicateProducts += 1;
    } else {
      if (ev.effectiveIntent === 'add') {
        newProducts += 1;
        readyToSaveCount += 1;
      } else if (ev.effectiveIntent === 'update') {
        productsToUpdate += 1;
        readyToSaveCount += 1;
        if (ev.secondaryBadges.includes('increase')) priceIncreases += 1;
        if (ev.secondaryBadges.includes('decrease')) priceDecreases += 1;
      }
    }
  }

  return {
    evaluated,
    summary: {
      totalRows: rows.length,
      nonEmptyProducts,
      newProducts,
      existingProducts,
      productsToUpdate,
      priceIncreases,
      priceDecreases,
      unchangedProducts,
      duplicateProducts,
      invalidProducts,
      skippedProducts,
      readyToSaveCount,
      hasBlockers: invalidProducts > 0 || duplicateProducts > 0
    }
  };
}

/**
 * Builds the exact SparePartItem payload from a validated BulkEvaluatedRow,
 * preserving existing ID & existing empty/non-overwriting values on update.
 */
export function buildPartFromEvaluatedRow(ev: BulkEvaluatedRow): SparePartItem {
  const existing = ev.matchedExisting;
  const finalDirham = ev.dirhamNum > 0 ? ev.dirhamNum : (existing && ev.effectiveOrigin === 'Dubai' ? existing.d : 0);
  const finalYuan = ev.yuanNum > 0 ? ev.yuanNum : (existing && ev.effectiveOrigin === 'China' ? existing.yuan : 0);
  const finalUsd = ev.usdNum > 0 ? ev.usdNum : (existing ? existing.usd : 0);
  const finalSales = ev.salesPriceNum > 0 ? ev.salesPriceNum : finalUsd;
  const preservedDate = existing?.purchaseDate || ev.row.dateAdded || getTodayIsoDate();

  return {
    id: ev.resolvedId,
    name: ev.row.name.trim(),
    cat: ev.row.cat.trim(),
    d: finalDirham,
    usd: finalUsd,
    yuan: finalYuan,
    salesPrice: finalSales,
    salesPriceD: finalDirham > 0 ? finalDirham : Number((finalSales * 3.67).toFixed(1)),
    expense: ev.expenseNum,
    isCustom: true,
    changeType: ev.secondaryBadges.includes('increase')
      ? 'Price Increase'
      : ev.secondaryBadges.includes('decrease')
      ? 'Price Decrease'
      : 'New Product',
    companyName: ev.effectiveCompany || existing?.companyName || '',
    shippingMethod: ev.effectiveShipping,
    origin: ev.effectiveOrigin,
    purchaseDate: preservedDate
  };
}

/**
 * Parses tab-separated (Excel / Google Sheets) or CSV pasted rows into BulkDraftRow[].
 * Recognizes optional header line or positional layout:
 * - Positional (no header):
 *   Col 0: Product Name
 *   Col 1: Price (Dirham if Dubai, Yuan if China)
 *   Col 2 (optional): Sales $
 *   Col 3 (optional): Category
 *   Col 4 (optional): Company
 *   Col 5 (optional): Shipment (Air/Sea)
 *   Col 6 (optional): Origin (Dubai/China)
 *   Col 7 (optional): Product ID
 */
export function parseBulkPasteText(
  rawText: string,
  defaults: BulkBatchDefaults,
  ctx: BulkPricingContext
): BulkDraftRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const splitLine = (line: string): string[] => {
    if (line.includes('\t')) {
      return line.split('\t').map((c) => c.trim().replace(/^["']|["']$/g, ''));
    }
    const cols: string[] = [];
    let inQuotes = false;
    let cur = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const parsedLines = lines.map(splitLine);
  const firstLower = parsedLines[0].map((h) => h.toLowerCase());
  const looksLikeHeader = firstLower.some(
    (h) =>
      h.includes('product') ||
      h === 'name' ||
      h.includes('price d') ||
      h.includes('dirham') ||
      h.includes('yuan') ||
      h.includes('sales') ||
      h.includes('category')
  );

  let idxId = -1;
  let idxName = 0;
  let idxCat = 3;
  let idxD = defaults.origin === 'Dubai' ? 1 : -1;
  let idxYuan = defaults.origin === 'China' ? 1 : -1;
  let idxUsd = -1;
  let idxSales = 2;
  let idxCompany = 4;
  let idxShip = 5;
  let idxOrigin = 6;
  let idxDate = -1;
  let startRow = 0;

  if (looksLikeHeader) {
    startRow = 1;
    idxId = firstLower.findIndex((h) => h === 'id' || h === 'sku' || h.includes('product id'));
    idxName = firstLower.findIndex((h) => (h.includes('name') || h.includes('product') || h.includes('model')) && !h.includes('id'));
    if (idxName < 0) idxName = idxId >= 0 ? 1 : 0;
    idxCat = firstLower.findIndex((h) => h.includes('cat') || h.includes('brand'));
    idxD = firstLower.findIndex((h) => h === 'd' || h === 'price d' || h.includes('dirham') || h.includes('aed'));
    idxYuan = firstLower.findIndex((h) => h.includes('yuan') || h.includes('rmb') || h.includes('¥'));
    idxUsd = firstLower.findIndex((h) => h.includes('usd+') || h.includes('cost'));
    idxSales = firstLower.findIndex((h) => h.includes('sale'));
    idxCompany = firstLower.findIndex((h) => h.includes('company') || h.includes('supplier'));
    idxShip = firstLower.findIndex((h) => h.includes('ship') || h.includes('cargo'));
    idxOrigin = firstLower.findIndex((h) => h.includes('origin'));
    idxDate = firstLower.findIndex((h) => h.includes('date'));
  }

  const out: BulkDraftRow[] = [];
  for (let i = startRow; i < parsedLines.length; i++) {
    const cols = parsedLines[i];
    const name = (cols[idxName] || '').trim();
    if (!name) continue;

    const cleanNum = (val?: string) => {
      if (!val) return '';
      const stripped = val.replace(/[^0-9.-]/g, '').trim();
      const num = parseFloat(stripped);
      return Number.isFinite(num) && num > 0 ? String(num) : '';
    };

    const shipRaw = idxShip >= 0 && cols[idxShip] ? cols[idxShip].trim().toLowerCase() : '';
    const hasExplicitShip = Boolean(shipRaw && (shipRaw.includes('sea') || shipRaw.includes('air')));
    const shippingMethod: 'air' | 'sea' = shipRaw.includes('sea')
      ? 'sea'
      : shipRaw.includes('air')
      ? 'air'
      : defaults.shippingMethod;

    const origRaw = idxOrigin >= 0 && cols[idxOrigin] ? cols[idxOrigin].trim().toLowerCase() : '';
    const rawCompanyCell = idxCompany >= 0 && cols[idxCompany] ? cols[idxCompany].trim() : '';
    const companyName = rawCompanyCell || defaults.companyName;

    const dRaw = idxD >= 0 ? cleanNum(cols[idxD]) : '';
    const yRaw = idxYuan >= 0 ? cleanNum(cols[idxYuan]) : '';

    const hasExplicitOrigin = Boolean(origRaw && (origRaw.includes('china') || origRaw.includes('dubai')));
    let origin: 'Dubai' | 'China' = origRaw.includes('china')
      ? 'China'
      : origRaw.includes('dubai')
      ? 'Dubai'
      : defaults.origin;

    if (!origRaw) {
      if (yRaw && !dRaw) origin = 'China';
      else if (dRaw && !yRaw) origin = 'Dubai';
      else if (rawCompanyCell) {
        origin = detectOriginFromCompany(ctx.companies, rawCompanyCell) || defaults.origin;
      }
    }

    const rawCatCell = idxCat >= 0 && cols[idxCat] ? cols[idxCat].trim() : '';
    const rawDateCell = idxDate >= 0 && cols[idxDate] ? cols[idxDate].trim() : '';
    const uRaw = idxUsd >= 0 ? cleanNum(cols[idxUsd]) : '';
    const salesRaw = idxSales >= 0 ? cleanNum(cols[idxSales]) : '';

    let draft = createEmptyBulkDraftRow(defaults, {
      name,
      skuId: idxId >= 0 && cols[idxId] ? cols[idxId].trim() : '',
      idManuallyEdited: Boolean(idxId >= 0 && cols[idxId] && cols[idxId].trim()),
      cat: rawCatCell || defaults.category,
      companyName,
      shippingMethod,
      origin,
      dateAdded: rawDateCell || defaults.dateAdded,
      overrides: {
        cat: Boolean(rawCatCell),
        companyName: Boolean(rawCompanyCell),
        shippingMethod: hasExplicitShip,
        origin: hasExplicitOrigin || Boolean(!origRaw && ((yRaw && !dRaw) || (dRaw && !yRaw))),
        dateAdded: Boolean(rawDateCell),
        d: Boolean(origin === 'Dubai' && dRaw),
        yuan: Boolean(origin === 'China' && yRaw),
        usd: Boolean(uRaw && !(origin === 'China' && yRaw) && !(origin === 'Dubai' && dRaw)),
        salesPrice: Boolean(salesRaw)
      }
    });

    if (origin === 'China' && yRaw) {
      draft = recalculateBulkRowFields(draft, 'yuan', yRaw, ctx);
    } else if (origin === 'Dubai' && dRaw) {
      draft = recalculateBulkRowFields(draft, 'd', dRaw, ctx);
    } else if (uRaw) {
      draft = recalculateBulkRowFields(draft, 'usd', uRaw, ctx);
    }

    if (salesRaw) {
      draft = recalculateBulkRowFields(draft, 'salesPrice', salesRaw, ctx);
    }

    out.push(draft);
  }

  return out;
}

export const BULK_DRAFT_STORAGE_KEY = 'do_or_die_bulk_entry_draft_v1';

export interface SavedBulkDraftEnvelope {
  updatedAt: string;
  defaults: BulkBatchDefaults;
  priceDefaults?: BulkPriceDefaults;
  rows: BulkDraftRow[];
}

export function saveBulkDraftLocal(envelope: SavedBulkDraftEnvelope | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!envelope || envelope.rows.length === 0) {
      localStorage.removeItem(BULK_DRAFT_STORAGE_KEY);
      return;
    }
    // Strip any non-draft / credential keys explicitly; only plain product draft data
    const sanitized: SavedBulkDraftEnvelope = {
      updatedAt: envelope.updatedAt,
      defaults: { ...envelope.defaults },
      priceDefaults: envelope.priceDefaults ? { ...envelope.priceDefaults } : undefined,
      rows: envelope.rows.map((r) => ({
        ...r,
        syncState: r.syncState === 'saving' ? 'idle' : r.syncState
      }))
    };
    localStorage.setItem(BULK_DRAFT_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore storage quota errors
  }
}

export function loadBulkDraftLocal(): SavedBulkDraftEnvelope | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(BULK_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedBulkDraftEnvelope;
    if (!parsed || !Array.isArray(parsed.rows) || !parsed.defaults) return null;
    const loadedPriceDefaults: BulkPriceDefaults | undefined = parsed.priceDefaults
      ? {
          defaultDirham: String(parsed.priceDefaults.defaultDirham ?? ''),
          defaultYuan: String(parsed.priceDefaults.defaultYuan ?? ''),
          defaultSales: String(parsed.priceDefaults.defaultSales ?? ''),
          autoApplyToNewRows: parsed.priceDefaults.autoApplyToNewRows !== false
        }
      : undefined;
    return {
      updatedAt: String(parsed.updatedAt || new Date().toISOString()),
      defaults: { ...parsed.defaults },
      priceDefaults: loadedPriceDefaults,
      rows: parsed.rows
        .filter((r) => Boolean(r && typeof r === 'object'))
        .map((r) => ({
          ...createEmptyBulkDraftRow(parsed.defaults),
          ...r,
          name: String(r.name ?? ''),
          skuId: String(r.skuId ?? ''),
          dInput: String(r.dInput ?? ''),
          yuanInput: String(r.yuanInput ?? ''),
          usdInput: String(r.usdInput ?? ''),
          salesPriceInput: String(r.salesPriceInput ?? ''),
          expenseInput: String(r.expenseInput ?? ''),
          overrides: r.overrides && typeof r.overrides === 'object' ? r.overrides : {},
          syncState: r.syncState === 'saving' ? 'idle' : (r.syncState || 'idle')
        }))
    };
  } catch {
    return null;
  }
}
