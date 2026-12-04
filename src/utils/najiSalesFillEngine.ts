import {
  SparePartItem,
  calculatePricing,
  normalizeProductKey,
  getPartCompositeKey
} from '../data/initialData';
import {
  BulkBatchDefaults,
  BulkDraftRow,
  getCargoRateForShipping,
  isAutoDetectCategoryMode,
  isBulkDraftRowEmpty,
  normalizeCategoryKey
} from './bulkProductEngine';
import {
  extractVariantProfile,
  hasVariantConflict,
  normalizeInvoiceChineseTokens
} from './invoiceScannerEngine';

export interface NajiSalesSuggestion {
  partId: string;
  partName: string;
  cat: string;
  companyName: string;
  shippingMethod: 'air' | 'sea';
  salesPrice: number;
  matchKind: 'exact_record' | 'same_company_ship' | 'other_company_ship' | 'variant_match';
}

export type NajiSalesRowStatus =
  | 'filled'
  | 'manual_preserved'
  | 'needs_confirmation'
  | 'no_previous_price'
  | 'skipped';

export interface NajiSalesRowFeedback {
  draftId: string;
  status: NajiSalesRowStatus;
  appliedPrice?: number;
  sourceLabel?: string;
  candidates: NajiSalesSuggestion[];
}

export interface NajiSalesCompletionSummary {
  filledCount: number;
  manualPreservedCount: number;
  noPreviousPriceCount: number;
  needsConfirmationCount: number;
  lossWarningCount: number;
}

export interface FillNajiSalesResult {
  rows: BulkDraftRow[];
  feedbackByDraftId: Record<string, NajiSalesRowFeedback>;
  summary: NajiSalesCompletionSummary;
}

const NOISE_AND_TYPE_WORDS = new Set([
  'lcd', 'oled', 'battery', 'bat', 'batt', 'flex', 'charger', 'cable', 'cover',
  'backglass', 'glass', 'finger', 'speaker', 'sensor', 'flash', 'sim', 'tray',
  'try', 'swich', 'switch', 'volume', 'usb', 'birtaa', 'birta', 'original', 'org',
  'orig', 'orginal', 'copy', 'aaa', 'new', 'wf', 'nf', 'incel', 'incell', 'amoled',
  'tft', 'gx', 'zy', 'jh', 'dd', 'mp', 'mp+', 'soft', 'hard', 'with', 'frame',
  'no', 'without', 'for', 'sam', 'samsung', 'smg', 'iphone', 'ipp', 'apple',
  'redmi', 'xiaomi', 'tecno', 'infinix', 'itel', 'motorola', 'moto', 'oppo',
  'realme', 'honor', 'huawei', 'huawie', 'vivo', 'zte', 'screen', 'display',
  'touch', '4g', '5g'
]);

const BRAND_SET = new Set([
  'iphone', 'ipp', 'apple', 'samsung', 'sam', 'smg', 'redmi', 'xiaomi',
  'tecno', 'infinix', 'itel', 'motorola', 'moto', 'oppo', 'realme',
  'honor', 'huawei', 'huawie', 'vivo', 'zte'
]);

const EDITION_WORDS = new Set([
  'pro', 'max', 'plus', 'ultra', 'mini', 'lite'
]);

export function formatNajiSalesPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '';
  return price.toFixed(2);
}

/**
 * Returns true ONLY if the row has a Sales Price manually entered/edited by the user
 * (or imported from explicit Bulk Price Settings / Paste Sales column),
 * and NOT merely an auto-copied USD+ placeholder or an unedited Fill NAJI Sales restore.
 */
export function isRowSalesPriceManuallyEdited(row: BulkDraftRow): boolean {
  if (row.najiSalesRestored) return false;
  if (row.salesPriceInput.trim() === '') return false;
  return Boolean(row.overrides?.salesPrice || row.salesPriceManual);
}

export function computeDraftRowUsdCost(
  row: BulkDraftRow,
  defaults: BulkBatchDefaults,
  yuanRate: number = 7.23
): number {
  const safeYuan = yuanRate && Number.isFinite(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;
  const shipping: 'air' | 'sea' = row.shippingMethod === 'sea' ? 'sea' : 'air';
  const rawExp =
    row.expenseInput.trim() !== ''
      ? parseFloat(row.expenseInput)
      : getCargoRateForShipping(shipping, defaults.airCargoRate, defaults.seaCargoRate);
  const expNum = Number.isFinite(rawExp) && rawExp >= 0 ? rawExp : 0;

  const rawUsd = row.usdInput.trim() !== '' ? parseFloat(row.usdInput) : NaN;
  if (Number.isFinite(rawUsd) && rawUsd > 0) {
    return rawUsd;
  }

  const dNum = row.dInput.trim() !== '' ? parseFloat(row.dInput) : 0;
  if (Number.isFinite(dNum) && dNum > 0) {
    return calculatePricing(dNum, expNum, safeYuan).costUsd;
  }

  const yNum = row.yuanInput.trim() !== '' ? parseFloat(row.yuanInput) : 0;
  if (Number.isFinite(yNum) && yNum > 0) {
    return Number(((yNum / safeYuan) + expNum).toFixed(2));
  }

  return 0;
}

export function getRowLossWarning(
  usdCost: number,
  salesPriceInput: string
): { isLoss: boolean; lossAmount: number } {
  if (!Number.isFinite(usdCost) || usdCost <= 0) {
    return { isLoss: false, lossAmount: 0 };
  }
  const trimmed = String(salesPriceInput || '').trim();
  if (!trimmed) {
    return { isLoss: false, lossAmount: 0 };
  }
  const salesNum = parseFloat(trimmed);
  if (!Number.isFinite(salesNum) || salesNum <= 0) {
    return { isLoss: false, lossAmount: 0 };
  }
  if (salesNum < usdCost - 0.004) {
    return {
      isLoss: true,
      lossAmount: Number((usdCost - salesNum).toFixed(2))
    };
  }
  return { isLoss: false, lossAmount: 0 };
}

function buildNormalizedTokens(raw: string): string[] {
  const translated = normalizeInvoiceChineseTokens(raw)
    .replace(/mp\s*\+/gi, 'mp+')
    .replace(/[^\x20-\x7E]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9+/\-\s]/g, ' ');

  const rawTokens = translated
    .split(/[\s,/+\-]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const tok of rawTokens) {
    if (tok === 'apple' || tok === 'ipp' || tok === 'ip') out.push('iphone');
    else if (tok === 'sam' || tok === 'smg') out.push('samsung');
    else if (tok === 'huawie') out.push('huawei');
    else if (tok === 'incel') out.push('incell');
    else if (tok === 'org' || tok === 'orig' || tok === 'orginal') out.push('original');
    else if (tok === 'bat' || tok === 'batt') out.push('battery');
    else if (tok === 'moto') out.push('motorola');
    else if (tok === 'pluse') out.push('plus');
    else if (tok === 'swich') out.push('switch');
    else if (tok === 'try') out.push('tray');
    else if (tok === 'samart') out.push('smart');
    else if (/^x(\d{1,2})$/.test(tok)) out.push(tok.slice(1));
    else if (tok === 'xxr' || tok === 'xxs') out.push(tok.slice(1));
    else out.push(tok);
  }
  return Array.from(new Set(out));
}

function extractBrandKeys(text: string): Set<string> {
  const toks = buildNormalizedTokens(text);
  const out = new Set<string>();
  for (const t of toks) {
    if (!BRAND_SET.has(t)) continue;
    if (t === 'redmi' || t === 'xiaomi') out.add('xiaomi_redmi');
    else if (t === 'iphone' || t === 'apple' || t === 'ipp') out.add('iphone');
    else if (t === 'samsung' || t === 'sam' || t === 'smg') out.add('samsung');
    else if (t === 'huawei' || t === 'huawie') out.add('huawei');
    else out.add(t);
  }
  return out;
}

function detectPartTypeTag(rawText: string): string | null {
  const upper = normalizeInvoiceChineseTokens(rawText).toUpperCase();
  if (/\b(BATTERY|BAT|BATT)\b/.test(upper)) return 'BATTERY';
  if (/\b(FLEX\s*CHARGER|CHARGER|CHARGING\s*FLEX|SUB\s*BOARD|CC\s*BOARD)\b/.test(upper)) return 'FLEX CHARGER';
  if (/\b(BACK\s*GLASS|BACKGLASS)\b/.test(upper)) return 'BACK GLASS';
  if (/\b(FLEX\s*CABLE|MAIN\s*FLEX)\b/.test(upper)) return 'FLEX CABLE';
  if (/\b(FINGER|FINGERPRINT)\b/.test(upper)) return 'FINGER';
  if (/\b(SPEAKER|EARPIECE|BUZZER|RINGER)\b/.test(upper)) return 'SPEAKER';
  if (/\b(SENSOR|PROXIMITY)\b/.test(upper)) return 'SENSOR';
  if (/\bFLASH\b/.test(upper)) return 'FLASH';
  if (/\b(SIM\s*TRAY|SIM\s*TRY|TRAY)\b/.test(upper)) return 'SIM TRY';
  if (/\b(SWICH|SWITCH|POWER\s*BUTTON)\b/.test(upper)) return 'SWICH';
  if (/\b(VOLUME|VOLUMEN)\b/.test(upper)) return 'VOLUME';
  if (/\bUSB\b/.test(upper)) return 'USB';
  if (/\b(BIRTA|BIRTAA)\b/.test(upper)) return 'BIRTAA';
  if (/\b(COVER|HOUSING|BACK\s*COVER)\b/.test(upper)) return 'COVER';
  if (/\b(LCD|OLED|GX|ZY|JH|DD|MP\+|INCEL|INCELL|SCREEN|DISPLAY)\b/.test(upper)) return 'LCD';
  return null;
}

function extractCoreModelTokens(text: string): string[] {
  return buildNormalizedTokens(text).filter(
    (t) => t.length >= 2 && !NOISE_AND_TYPE_WORDS.has(t) && !EDITION_WORDS.has(t)
  );
}

function toSuggestion(
  part: SparePartItem,
  matchKind: NajiSalesSuggestion['matchKind']
): NajiSalesSuggestion {
  return {
    partId: part.id,
    partName: part.name,
    cat: part.cat,
    companyName: part.companyName || '',
    shippingMethod: part.shippingMethod === 'sea' ? 'sea' : 'air',
    salesPrice: Number(part.salesPrice.toFixed(2)),
    matchKind
  };
}

function isCompatibleForNajiSales(row: BulkDraftRow, part: SparePartItem): boolean {
  const draftName = row.name.trim();
  const draftCat = isAutoDetectCategoryMode(row.cat) ? '' : row.cat.trim();
  const draftFull = `${draftName} ${draftCat}`.trim();
  const candFull = `${part.name} ${part.cat}`.trim();

  // Strictly block variant conflicts (OLED vs INCELL, GX vs JH, WF vs NF, 4G vs 5G, Pro vs Pro Max, Original vs Copy)
  if (hasVariantConflict(draftFull, candFull)) return false;

  // Strictly enforce part-type compatibility when identifiable
  const draftType = detectPartTypeTag(draftFull);
  const candType = detectPartTypeTag(candFull);
  if (draftType && candType && draftType !== candType) return false;

  // Enforce explicit category compatibility when user selected/assigned a concrete category on row
  if (draftCat && part.cat && normalizeCategoryKey(draftCat) !== normalizeCategoryKey(part.cat)) {
    return false;
  }

  // Enforce brand compatibility when identifiable on both sides
  const draftBrands = extractBrandKeys(draftFull);
  const candBrands = extractBrandKeys(candFull);
  if (draftBrands.size > 0 && candBrands.size > 0) {
    const sharesBrand = Array.from(draftBrands).some((b) => candBrands.has(b));
    if (!sharesBrand) return false;
  }

  return true;
}

export function matchDraftRowForNajiSales(
  row: BulkDraftRow,
  defaults: BulkBatchDefaults,
  parts: SparePartItem[]
): {
  status: 'filled' | 'needs_confirmation' | 'no_previous_price';
  appliedPrice?: number;
  sourceLabel?: string;
  candidates: NajiSalesSuggestion[];
} {
  const pricedParts = parts.filter(
    (p) => Number.isFinite(p.salesPrice) && p.salesPrice > 0
  );
  if (pricedParts.length === 0) {
    return { status: 'no_previous_price', candidates: [] };
  }

  const skuTrimmed = row.skuId.trim().toUpperCase();
  const rowNameTrimmed = row.name.trim();
  const rowNameNorm = normalizeProductKey(rowNameTrimmed);
  const rowCompany = (row.companyName || '').trim();
  const rowCompanyNorm = normalizeProductKey(rowCompany);
  const rowShipping: 'air' | 'sea' = row.shippingMethod === 'sea' ? 'sea' : 'air';
  const rowCat = isAutoDetectCategoryMode(row.cat) ? '' : row.cat.trim();

  // Priority 1: Exact Product ID / SKU match (with variant conflict safety)
  if (skuTrimmed) {
    const skuMatch = pricedParts.find((p) => p.id.trim().toUpperCase() === skuTrimmed);
    if (skuMatch) {
      const noVariantMismatch =
        !rowNameTrimmed || !hasVariantConflict(`${rowNameTrimmed} ${rowCat}`, `${skuMatch.name} ${skuMatch.cat}`);
      const noPartTypeMismatch = (() => {
        if (!rowNameTrimmed) return true;
        const dt = detectPartTypeTag(`${rowNameTrimmed} ${rowCat}`);
        const ct = detectPartTypeTag(`${skuMatch.name} ${skuMatch.cat}`);
        return !dt || !ct || dt === ct;
      })();

      if (noVariantMismatch && noPartTypeMismatch) {
        return {
          status: 'filled',
          appliedPrice: Number(skuMatch.salesPrice.toFixed(2)),
          sourceLabel: `${skuMatch.id} · ${skuMatch.companyName || 'Catalog'} (${skuMatch.shippingMethod === 'sea' ? 'Sea' : 'Air'})`,
          candidates: [toSuggestion(skuMatch, 'exact_record')]
        };
      }
    }
  }

  if (!rowNameNorm) {
    return { status: 'no_previous_price', candidates: [] };
  }

  // Priority 2: Exact 3-field composite identity (Name + Company + Shipment) + optional Category check
  const rowCompositeKey = getPartCompositeKey({
    name: rowNameTrimmed,
    companyName: rowCompany,
    shippingMethod: rowShipping
  });

  const compositeMatches = pricedParts.filter(
    (p) => getPartCompositeKey(p) === rowCompositeKey && isCompatibleForNajiSales(row, p)
  );

  if (compositeMatches.length > 0) {
    const distinctPrices = new Set(compositeMatches.map((p) => p.salesPrice.toFixed(2)));
    if (distinctPrices.size === 1) {
      const first = compositeMatches[0];
      return {
        status: 'filled',
        appliedPrice: Number(first.salesPrice.toFixed(2)),
        sourceLabel: `${first.companyName || 'Catalog'} · ${first.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}`,
        candidates: compositeMatches.map((m) => toSuggestion(m, 'exact_record'))
      };
    }
    return {
      status: 'needs_confirmation',
      sourceLabel: 'Multiple saved Sales Prices found — pick one',
      candidates: compositeMatches.map((m) => toSuggestion(m, 'exact_record'))
    };
  }

  // Priority 3: Exact normalized name OR strong equivalence match (checking Category & strict variant isolation)
  const draftTokens = buildNormalizedTokens(rowNameTrimmed);
  const draftSortedEquiv = [...draftTokens].sort().join(' ');
  const draftModels = extractCoreModelTokens(rowNameTrimmed);
  const draftVariant = extractVariantProfile(`${rowNameTrimmed} ${rowCat}`);

  interface ScoredCandidate {
    part: SparePartItem;
    sameCompAndShip: boolean;
    exactNameMatch: boolean;
    exactVariantTierMatch: boolean;
    score: number;
  }

  const matchedList: ScoredCandidate[] = [];

  for (const p of pricedParts) {
    if (!isCompatibleForNajiSales(row, p)) continue;

    const pNameNorm = normalizeProductKey(p.name);
    const pTokens = buildNormalizedTokens(p.name);
    const pSortedEquiv = [...pTokens].sort().join(' ');
    const pModels = extractCoreModelTokens(p.name);
    const pVariant = extractVariantProfile(`${p.name} ${p.cat}`);

    const exactLiteral = pNameNorm === rowNameNorm;
    const exactEquiv = Boolean(draftSortedEquiv && pSortedEquiv === draftSortedEquiv);

    // Check strict model token set agreement when not exact literal
    const modelMatchesAll =
      draftModels.length > 0 &&
      pModels.length > 0 &&
      draftModels.length === pModels.length &&
      draftModels.every((dm) => pModels.includes(dm));

    if (!exactLiteral && !exactEquiv && !modelMatchesAll) {
      continue;
    }

    // Check tier/frame parity: e.g. if draft omits GX while catalog specifies GX, require confirmation
    const tierAsymmetry =
      (draftVariant.panelTiers.size === 0 && pVariant.panelTiers.size > 0) ||
      (draftVariant.panelTiers.size > 0 && pVariant.panelTiers.size === 0) ||
      (draftVariant.frameType === null && pVariant.frameType !== null) ||
      (draftVariant.frameType !== null && pVariant.frameType === null) ||
      (draftVariant.network === null && pVariant.network !== null) ||
      (draftVariant.network !== null && pVariant.network === null);

    const sameComp =
      normalizeProductKey(p.companyName || '') === rowCompanyNorm;
    const sameShip = (p.shippingMethod === 'sea' ? 'sea' : 'air') === rowShipping;
    const sameCompAndShip = sameComp && sameShip;

    let score = 0;
    if (exactLiteral) score += 100;
    else if (exactEquiv) score += 75;
    else if (modelMatchesAll) score += 50;
    if (!tierAsymmetry) score += 25;
    if (sameComp) score += 20;
    if (sameShip) score += 10;

    matchedList.push({
      part: p,
      sameCompAndShip,
      exactNameMatch: exactLiteral || exactEquiv,
      exactVariantTierMatch: !tierAsymmetry,
      score
    });
  }

  if (matchedList.length === 0) {
    return { status: 'no_previous_price', candidates: [] };
  }

  matchedList.sort((a, b) => b.score - a.score || a.part.name.localeCompare(b.part.name));

  // If exact name & same variant & same Company + Shipment matches uniquely -> fill automatically
  const exactSameCompShip = matchedList.filter(
    (m) => m.sameCompAndShip && m.exactNameMatch && m.exactVariantTierMatch
  );
  if (exactSameCompShip.length > 0) {
    const distinctPrices = new Set(exactSameCompShip.map((m) => m.part.salesPrice.toFixed(2)));
    if (distinctPrices.size === 1) {
      const chosen = exactSameCompShip[0].part;
      return {
        status: 'filled',
        appliedPrice: Number(chosen.salesPrice.toFixed(2)),
        sourceLabel: `${chosen.companyName || 'Catalog'} · ${chosen.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}`,
        candidates: exactSameCompShip.map((m) => toSuggestion(m.part, 'same_company_ship'))
      };
    }
  }

  // Otherwise product exists under another Company / Shipment, via equivalence name, or has multiple prices -> suggest for confirmation
  const suggestions = matchedList.slice(0, 8).map((m) =>
    toSuggestion(
      m.part,
      m.sameCompAndShip
        ? m.exactVariantTierMatch
          ? 'same_company_ship'
          : 'variant_match'
        : 'other_company_ship'
    )
  );

  // Deduplicate identical (salesPrice + companyName + shippingMethod + partName) suggestions while preserving order
  const deduped: NajiSalesSuggestion[] = [];
  const seenKeys = new Set<string>();
  for (const sug of suggestions) {
    const k = `${sug.partName}|${sug.companyName}|${sug.shippingMethod}|${sug.salesPrice.toFixed(2)}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      deduped.push(sug);
    }
  }

  const distinctPrices = new Set(deduped.map((d) => d.salesPrice.toFixed(2)));
  const hasOtherCompOrShip = deduped.some((d) => d.matchKind === 'other_company_ship');

  let sourceLabel = 'Confirm suggested Sales Price';
  if (distinctPrices.size > 1) {
    sourceLabel = `${distinctPrices.size} different saved Sales Prices — pick one`;
  } else if (hasOtherCompOrShip) {
    const first = deduped[0];
    sourceLabel = `From ${first.companyName || 'other supplier'} (${first.shippingMethod === 'sea' ? 'Sea' : 'Air'})`;
  }

  return {
    status: 'needs_confirmation',
    sourceLabel,
    candidates: deduped
  };
}

/**
 * Counts how many non-empty unsynced draft rows have manually edited Sales Prices
 * that would be changed if overwritten by Fill NAJI Sales.
 */
export function countManualSalesOverwriteConflicts(
  rows: BulkDraftRow[],
  defaults: BulkBatchDefaults,
  parts: SparePartItem[]
): number {
  let count = 0;
  for (const row of rows) {
    if (isBulkDraftRowEmpty(row)) continue;
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated') continue;
    if (row.userAction === 'skip') continue;
    if (!isRowSalesPriceManuallyEdited(row)) continue;

    const match = matchDraftRowForNajiSales(row, defaults, parts);
    if (match.status === 'filled' && match.appliedPrice !== undefined) {
      const curNum = parseFloat(row.salesPriceInput);
      if (!Number.isFinite(curNum) || Math.abs(curNum - match.appliedPrice) > 0.005) {
        count += 1;
      }
    } else if (match.status === 'needs_confirmation' && match.candidates.length > 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * Applies Fill NAJI Sales across current unsaved Bulk Product Entry draft rows:
 * - Updates ONLY Sales $ fields (never touches Dirham, Yuan, USD+ Cost, Cargo, formulas, or synced rows)
 * - Exact existing catalog records auto-fill saved Sales Price
 * - Different Company/Shipment or multiple conflicting Sales Prices become selectable suggestions ('needs_confirmation')
 * - Missing catalog Sales Prices never fall back to USD+ Cost (status 'no_previous_price')
 * - Preserves manually edited Sales Prices unless options.overwriteManualSales is true
 */
export function applyFillNajiSalesToRows(
  rows: BulkDraftRow[],
  defaults: BulkBatchDefaults,
  parts: SparePartItem[],
  yuanRate: number = 7.23,
  options: { overwriteManualSales?: boolean } = {}
): FillNajiSalesResult {
  let filledCount = 0;
  let manualPreservedCount = 0;
  let noPreviousPriceCount = 0;
  let needsConfirmationCount = 0;
  let lossWarningCount = 0;

  const feedbackByDraftId: Record<string, NajiSalesRowFeedback> = {};

  const nextRows = rows.map((row) => {
    if (isBulkDraftRowEmpty(row)) {
      return row;
    }
    if (row.syncState === 'synced_added' || row.syncState === 'synced_updated' || row.userAction === 'skip') {
      feedbackByDraftId[row.draftId] = {
        draftId: row.draftId,
        status: 'skipped',
        candidates: []
      };
      return row;
    }

    const match = matchDraftRowForNajiSales(row, defaults, parts);
    const isManual = isRowSalesPriceManuallyEdited(row);
    const usdCost = computeDraftRowUsdCost(row, defaults, yuanRate);

    if (isManual && !options.overwriteManualSales) {
      manualPreservedCount += 1;
      if (getRowLossWarning(usdCost, row.salesPriceInput).isLoss) {
        lossWarningCount += 1;
      }
      feedbackByDraftId[row.draftId] = {
        draftId: row.draftId,
        status: 'manual_preserved',
        sourceLabel: 'Manual price kept',
        candidates: match.candidates
      };
      return row;
    }

    if (match.status === 'filled' && match.appliedPrice !== undefined) {
      const formatted = formatNajiSalesPrice(match.appliedPrice);
      filledCount += 1;
      if (getRowLossWarning(usdCost, formatted).isLoss) {
        lossWarningCount += 1;
      }
      feedbackByDraftId[row.draftId] = {
        draftId: row.draftId,
        status: 'filled',
        appliedPrice: match.appliedPrice,
        sourceLabel: match.sourceLabel,
        candidates: match.candidates
      };
      return {
        ...row,
        salesPriceInput: formatted,
        salesPriceManual: true,
        najiSalesRestored: true,
        overrides: {
          ...(row.overrides || {}),
          salesPrice: true
        }
      };
    }

    if (match.status === 'needs_confirmation') {
      needsConfirmationCount += 1;
      // Never leave an auto-copied USD+ placeholder pretending to be a Sales Price
      const shouldClearAutoUsdPlaceholder = !isManual && !row.najiSalesRestored;
      const nextSalesInput = shouldClearAutoUsdPlaceholder ? '' : row.salesPriceInput;
      if (getRowLossWarning(usdCost, nextSalesInput).isLoss) {
        lossWarningCount += 1;
      }
      feedbackByDraftId[row.draftId] = {
        draftId: row.draftId,
        status: 'needs_confirmation',
        sourceLabel: match.sourceLabel,
        candidates: match.candidates
      };
      if (shouldClearAutoUsdPlaceholder && row.salesPriceInput !== '') {
        return {
          ...row,
          salesPriceInput: '',
          salesPriceManual: false,
          najiSalesRestored: false,
          overrides: {
            ...(row.overrides || {}),
            salesPrice: false
          }
        };
      }
      return row;
    }

    // No previous Sales Price in NAJI catalog
    noPreviousPriceCount += 1;
    const shouldClearAutoUsdPlaceholder = !isManual && !row.najiSalesRestored;
    const cleanedSalesInput = shouldClearAutoUsdPlaceholder ? '' : row.salesPriceInput;
    if (getRowLossWarning(usdCost, cleanedSalesInput).isLoss) {
      lossWarningCount += 1;
    }
    feedbackByDraftId[row.draftId] = {
      draftId: row.draftId,
      status: 'no_previous_price',
      candidates: []
    };
    if (cleanedSalesInput !== row.salesPriceInput || row.najiSalesRestored) {
      return {
        ...row,
        salesPriceInput: '',
        salesPriceManual: false,
        najiSalesRestored: false,
        overrides: {
          ...(row.overrides || {}),
          salesPrice: false
        }
      };
    }
    return row;
  });

  return {
    rows: nextRows,
    feedbackByDraftId,
    summary: {
      filledCount,
      manualPreservedCount,
      noPreviousPriceCount,
      needsConfirmationCount,
      lossWarningCount
    }
  };
}
