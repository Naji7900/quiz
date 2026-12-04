import {
  SparePartItem,
  normalizeProductKey,
  getPartCompositeKey
} from '../data/initialData';
import {
  BulkBatchDefaults,
  BulkDraftRow,
  BulkPricingContext,
  createEmptyBulkDraftRow,
  recalculateBulkRowFields,
  searchCatalogSuggestions,
  suggestCategoryForProductName,
  isBulkDraftRowEmpty
} from './bulkProductEngine';

export type InvoiceCurrencyChoice = 'auto' | 'AED' | 'RMB';
export type DetectedInvoiceCurrency = 'AED' | 'RMB' | 'UNKNOWN';
export type InvoiceMatchStatus = 'exact' | 'possible' | 'new' | 'needs_review' | 'duplicate';
export type InvoiceMatchConfidence = 'exact' | 'possible' | 'ambiguous' | 'none';

export interface ExtractedInvoiceLine {
  lineId: string;
  sourceFileIndex: number;
  sourceFileName: string;
  originalName: string;
  modelCode: string;
  brand: string;
  partType: string;
  unitPrice: number | null;
  detectedCurrency: DetectedInvoiceCurrency;
  /** Temporary verification field only — NEVER stored in BulkDraftRow or Google Sheets */
  quantity: number | null;
  lineTotal: number | null;
  aiNeedsReview: boolean;
  uncertainReason?: string;
}

export interface ReviewedInvoiceRow {
  rowId: string;
  selected: boolean;
  sourceFileName: string;
  originalName: string;
  modelCode: string;
  brand: string;
  partType: string;
  editedName: string;
  matchedPart: SparePartItem | null;
  matchCandidates: SparePartItem[];
  matchConfidence: InvoiceMatchConfidence;
  differentCompanyOrShipmentNotice: string | null;
  cat: string;
  catCandidates: string[];
  unitPriceInput: string;
  currency: DetectedInvoiceCurrency;
  /** Temporary verification field only — NEVER saved to catalog/Sheets */
  quantity: number | null;
  lineTotal: number | null;
  status: InvoiceMatchStatus;
  reviewReasons: string[];
}

export interface InvoiceReviewSummary {
  totalExtracted: number;
  exactMatches: number;
  possibleMatches: number;
  newProducts: number;
  needsReviewCount: number;
  duplicateCount: number;
  selectedCount: number;
}

interface VariantProfile {
  panelTiers: Set<string>;
  frameType: 'wf' | 'nf' | null;
  network: '4g' | '5g' | null;
  editionTokens: Set<string>;
}

const PANEL_TIER_GROUPS: [string, RegExp][] = [
  ['oled', /\boled\b/i],
  ['incell', /\b(incell|incel)\b/i],
  ['amoled', /\bamoled\b/i],
  ['tft', /\btft\b/i],
  ['gx', /\bgx\b/i],
  ['zy', /\bzy\b/i],
  ['jh', /\bjh\b/i],
  ['dd', /\bdd\b/i],
  ['soft', /\bsoft\b/i],
  ['hard', /\bhard\b/i],
  ['original', /\b(original|orginal|orig|org|原装|原压)\b/i]
];

export function extractVariantProfile(rawText: string): VariantProfile {
  const normalized = normalizeInvoiceChineseTokens(rawText).toLowerCase();
  const panelTiers = new Set<string>();
  for (const [label, rx] of PANEL_TIER_GROUPS) {
    if (rx.test(normalized)) {
      panelTiers.add(label);
    }
  }

  let frameType: 'wf' | 'nf' | null = null;
  if (/\b(nf|no\s*frame|no-frame|without\s*frame)\b|不带框|无框/i.test(rawText)) {
    frameType = 'nf';
  } else if (/\b(wf|with\s*frame|w\/\s*frame)\b|带框|带支架/i.test(rawText)) {
    frameType = 'wf';
  }

  let network: '4g' | '5g' | null = null;
  if (/\b5g\b/i.test(normalized)) network = '5g';
  else if (/\b4g\b/i.test(normalized)) network = '4g';

  const editionTokens = new Set<string>();
  if (/\bpro\s*max\b/i.test(normalized)) editionTokens.add('pro_max');
  else if (/\bpro\b/i.test(normalized)) editionTokens.add('pro');
  if (/\b(plus|pluse)\b/i.test(normalized)) editionTokens.add('plus');
  if (/\bultra\b/i.test(normalized)) editionTokens.add('ultra');
  if (/\bmini\b/i.test(normalized)) editionTokens.add('mini');
  if (/\blite\b/i.test(normalized)) editionTokens.add('lite');

  return { panelTiers, frameType, network, editionTokens };
}

export function hasVariantConflict(invoiceText: string, catalogText: string): boolean {
  const a = extractVariantProfile(invoiceText);
  const b = extractVariantProfile(catalogText);

  // Frame conflict: WF vs NF
  if (a.frameType && b.frameType && a.frameType !== b.frameType) return true;

  // Network conflict: 4G vs 5G
  if (a.network && b.network && a.network !== b.network) return true;

  // Panel / quality tier conflict (e.g. OLED vs INCELL, GX vs JH vs DD, TFT vs AMOLED)
  if (a.panelTiers.size > 0 && b.panelTiers.size > 0) {
    const hasOverlap = Array.from(a.panelTiers).some((tier) => b.panelTiers.has(tier));
    if (!hasOverlap) return true;
  }

  // Edition conflict: Pro Max vs Pro, Plus vs Base, etc.
  if (a.editionTokens.size !== b.editionTokens.size) {
    // Allow catalog missing edition only if invoice doesn't specify conflicting edition?
    // Actually if invoice explicitly specifies Pro Max and catalog is plain base model (or Pro), they are distinct parts!
    for (const tok of a.editionTokens) {
      if (!b.editionTokens.has(tok)) return true;
    }
    for (const tok of b.editionTokens) {
      if (!a.editionTokens.has(tok)) return true;
    }
  } else {
    for (const tok of a.editionTokens) {
      if (!b.editionTokens.has(tok)) return true;
    }
  }

  return false;
}

/**
 * Translates common Chinese spare-parts invoice terminology into normalized ASCII catalog tokens
 * while preserving original English/model tokens cleanly.
 */
export function normalizeInvoiceChineseTokens(raw: string): string {
  return String(raw || '')
    .replace(/三星/g, ' samsung ')
    .replace(/苹果|iphone/gi, ' iphone ')
    .replace(/红米/g, ' redmi ')
    .replace(/小米/g, ' xiaomi ')
    .replace(/传音/g, ' tecno ')
    .replace(/摩托罗拉|摩托/g, ' motorola ')
    .replace(/华为/g, ' huawei ')
    .replace(/荣耀/g, ' honor ')
    .replace(/液晶|显示屏|屏幕|总成|内屏|外屏/g, ' lcd ')
    .replace(/电池|电芯/g, ' battery ')
    .replace(/尾插|充电小板|充电口/g, ' flex charger ')
    .replace(/后盖|玻璃后盖|电池盖/g, ' backglass ')
    .replace(/排线/g, ' flex cable ')
    .replace(/指纹/g, ' finger ')
    .replace(/喇叭|听筒|扬声器/g, ' speaker ')
    .replace(/开机键|音量键|按键/g, ' switch ')
    .replace(/卡托|卡槽/g, ' sim tray ')
    .replace(/不带框|无框/g, ' nf ')
    .replace(/带框|带支架/g, ' wf ')
    .replace(/原装|原压/g, ' original ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchTextForLine(line: ExtractedInvoiceLine): string {
  const parts: string[] = [];
  const translatedOrig = normalizeInvoiceChineseTokens(line.originalName);
  // Keep ASCII/numeric tokens from translated originalName
  const asciiOrig = translatedOrig.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
  if (asciiOrig) parts.push(asciiOrig);
  if (line.brand) parts.push(line.brand);
  if (line.partType) parts.push(line.partType);
  if (line.modelCode) parts.push(line.modelCode);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function stripNonAscii(str: string): string {
  return str.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildSuggestedCleanName(line: ExtractedInvoiceLine): string {
  const asciiOrig = stripNonAscii(normalizeInvoiceChineseTokens(line.originalName));
  // If original name was purely/mostly readable ASCII, keep the exact original invoice wording cleanly
  if (asciiOrig && asciiOrig.length >= 3 && !/[\u4e00-\u9fff]/.test(line.originalName)) {
    return line.originalName.trim();
  }
  const constructed = [line.partType, line.brand, line.modelCode, asciiOrig]
    .map((s) => s.trim())
    .filter(Boolean);
  if (constructed.length > 0) {
    // Deduplicate repeated tokens case-insensitively while preserving order
    const seen = new Set<string>();
    const tokens: string[] = [];
    for (const seg of constructed.join(' ').split(/\s+/)) {
      const low = seg.toLowerCase();
      if (!seen.has(low)) {
        seen.add(low);
        tokens.push(seg);
      }
    }
    return tokens.join(' ').toUpperCase();
  }
  return line.originalName.trim();
}

const DESCRIPTIVE_NOISE_WORDS = new Set([
  'lcd', 'oled', 'battery', 'bat', 'batt', 'flex', 'charger', 'cable', 'cover',
  'backglass', 'glass', 'finger', 'speaker', 'sensor', 'flash', 'sim', 'tray',
  'try', 'swich', 'switch', 'volume', 'usb', 'original', 'org', 'orig', 'orginal',
  'new', 'wf', 'nf', 'incel', 'incell', 'gx', 'zy', 'jh', 'dd', 'soft', 'hard',
  'with', 'frame', 'no', 'without', 'for', 'sam', 'samsung', 'iphone', 'apple',
  'redmi', 'tecno', 'infinix', 'itel', 'motorola', 'oppo', 'realme', 'honor',
  'huawei', 'huawie', 'vivo', 'zte', 'pcs', 'pc'
]);

function extractModelTokens(text: string): string[] {
  const cleaned = normalizeInvoiceChineseTokens(text).toLowerCase();
  return cleaned
    .split(/[\s,/+\-()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !DESCRIPTIVE_NOISE_WORDS.has(t));
}

function detectInvoicePartType(rawUpper: string): string | null {
  if (/\b(BATTERY|BAT|BATT)\b/.test(rawUpper)) return 'BATTERY';
  if (/\b(FLEX\s*CHARGER|CHARGER|CHARGING\s*FLEX|SUB\s*BOARD|SUBBOARD|CC\s*BOARD)\b/.test(rawUpper)) return 'FLEX CHARGER';
  if (/\b(BACK\s*GLASS|BACKGLASS)\b/.test(rawUpper)) return 'BACK GLASS';
  if (/\b(FLEX\s*CABLE|MAIN\s*FLEX|CABLE)\b/.test(rawUpper)) return 'FLEX CABLE';
  if (/\b(FINGER|FINGERPRINT)\b/.test(rawUpper)) return 'FINGER';
  if (/\b(SPEAKER|EARPIECE|BUZZER|RINGER)\b/.test(rawUpper)) return 'SPEAKER';
  if (/\b(SENSOR|PROXIMITY)\b/.test(rawUpper)) return 'SENSOR';
  if (/\bFLASH\b/.test(rawUpper)) return 'FLASH';
  if (/\b(SIM\s*TRAY|SIM\s*TRY|TRAY)\b/.test(rawUpper) || /^SIM\s+/i.test(rawUpper)) return 'SIM TRY';
  if (/\b(SWICH|SWITCH|POWER\s*BUTTON)\b/.test(rawUpper)) return 'SWICH';
  if (/\b(VOLUME|VOLUMEN|VOL\s*BUTTON)\b/.test(rawUpper)) return 'VOLUME';
  if (/\bUSB\b/.test(rawUpper)) return 'USB';
  if (/\b(BIRTA|BIRTAA)\b/.test(rawUpper)) return 'BIRTAA';
  if (/\b(COVER|HOUSING|BACK\s*COVER)\b/.test(rawUpper)) return 'COVER';
  if (/\b(LCD|OLED|GX|ZY|JH|DD|INCEL|INCELL|SCREEN|DISPLAY|TOUCH)\b/.test(rawUpper)) return 'LCD';
  return null;
}

/**
 * Matches an extracted invoice line against existing catalog records while strictly preserving:
 * - Variant distinctions (OLED vs INCELL, GX vs JH vs DD, WF vs NF, 4G vs 5G, Pro vs Pro Max)
 * - Part-type boundaries (LCD vs BATTERY vs COVER vs FLEX CHARGER)
 * - Ambiguity protection (never silently selecting 1 when multiple distinct variants tie)
 * - Company & Shipment 3-field identity awareness
 */
export function matchExtractedLineToCatalog(
  line: ExtractedInvoiceLine,
  parts: SparePartItem[],
  registeredCategories: string[],
  batchCompany: string,
  batchShipping: 'air' | 'sea'
): {
  matchedPart: SparePartItem | null;
  matchCandidates: SparePartItem[];
  matchConfidence: InvoiceMatchConfidence;
  differentCompanyOrShipmentNotice: string | null;
  suggestedCat: string;
  catCandidates: string[];
} {
  const searchQuery = buildSearchTextForLine(line);
  const fullContextText = [line.originalName, line.brand, line.partType, line.modelCode].filter(Boolean).join(' ');
  const invoiceVariantText = normalizeInvoiceChineseTokens(fullContextText);
  const invoicePartType = detectInvoicePartType(invoiceVariantText.toUpperCase());

  // Broad candidate gathering
  const candidatePoolMap = new Map<string, SparePartItem>();
  if (searchQuery) {
    for (const p of searchCatalogSuggestions(searchQuery, parts, '', 25)) {
      candidatePoolMap.set(p.id, p);
    }
  }
  const structuredQuery = [line.partType, line.brand, line.modelCode].filter(Boolean).join(' ').trim();
  if (structuredQuery && structuredQuery !== searchQuery) {
    for (const p of searchCatalogSuggestions(structuredQuery, parts, '', 25)) {
      candidatePoolMap.set(p.id, p);
    }
  }
  if (line.modelCode && line.modelCode.trim().length >= 2) {
    const modelQuery = [line.brand, line.modelCode].filter(Boolean).join(' ').trim();
    for (const p of searchCatalogSuggestions(modelQuery, parts, '', 25)) {
      candidatePoolMap.set(p.id, p);
    }
  }

  const rawCandidates = Array.from(candidatePoolMap.values());
  // Filter out candidates with explicit variant or part-type conflicts
  const compatibleCandidates = rawCandidates.filter((p) => {
    const catText = `${p.name} ${p.cat}`;
    if (hasVariantConflict(invoiceVariantText, catText)) return false;
    if (invoicePartType) {
      const candPartType = detectInvoicePartType(catText.toUpperCase());
      if (candPartType && candPartType !== invoicePartType) return false;
    }
    return true;
  });

  // Also ensure candidate has compatible model tokens & part type if specified
  const invoiceModelTokens = extractModelTokens(fullContextText);
  const filteredCompatible = compatibleCandidates.filter((p) => {
    const candModelTokens = extractModelTokens(`${p.name} ${p.cat}`);
    if (invoiceModelTokens.length > 0 && candModelTokens.length > 0) {
      const sharesModel = invoiceModelTokens.some((imt) =>
        candModelTokens.some(
          (cmt) =>
            cmt === imt ||
            cmt === `x${imt}` ||
            imt === `x${cmt}`
        )
      );
      if (!sharesModel) return false;
    }
    return true;
  });

  // Sort compatible candidates: exact name match first, then 3-field company+shipment match, then fewest unmatched variant differences
  const normOrig = normalizeProductKey(stripNonAscii(line.originalName));
  const targetCompositeCompany = normalizeProductKey(batchCompany);
  const scored = filteredCompatible.map((p) => {
    const normP = normalizeProductKey(p.name);
    let score = 0;
    if (normP === normOrig && normOrig) score += 100;
    else if (normP.includes(normOrig) || (normOrig && normOrig.includes(normP))) score += 40;

    // Reward shared panel tier / frame tokens
    const invVar = extractVariantProfile(invoiceVariantText);
    const catVar = extractVariantProfile(`${p.name} ${p.cat}`);
    for (const tier of invVar.panelTiers) {
      if (catVar.panelTiers.has(tier)) score += 25;
    }
    if (invVar.frameType && catVar.frameType === invVar.frameType) score += 20;

    // Slight preference for same company+shipment when variants are otherwise identical
    const sameCompany = targetCompositeCompany && normalizeProductKey(p.companyName) === targetCompositeCompany;
    const sameShip = p.shippingMethod === batchShipping;
    if (sameCompany && sameShip) score += 10;

    return { part: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.part.name.localeCompare(b.part.name));
  const sortedCandidates = scored.map((s) => s.part);

  let matchedPart: SparePartItem | null = null;
  let matchConfidence: InvoiceMatchConfidence = 'none';

  if (sortedCandidates.length === 1) {
    const sole = sortedCandidates[0];
    const isStrongExact =
      normalizeProductKey(sole.name) === normOrig ||
      (scored[0].score >= 45 && !hasVariantConflict(invoiceVariantText, sole.name));
    matchedPart = sole;
    matchConfidence = isStrongExact ? 'exact' : 'possible';
  } else if (sortedCandidates.length > 1) {
    // Check if top candidates share the EXACT same product name (just different companies/shipments)
    const distinctNames = Array.from(new Set(sortedCandidates.map((c) => normalizeProductKey(c.name))));
    if (distinctNames.length === 1) {
      matchedPart = sortedCandidates[0];
      matchConfidence = normalizeProductKey(matchedPart.name) === normOrig ? 'exact' : 'possible';
    } else if (scored[0].score >= 100 && scored[1].score < 100) {
      matchedPart = sortedCandidates[0];
      matchConfidence = 'exact';
    } else {
      // Multiple distinct catalog products match — NEVER silently choose one!
      matchedPart = null;
      matchConfidence = 'ambiguous';
    }
  }

  let differentCompanyOrShipmentNotice: string | null = null;
  if (matchedPart) {
    const exactSameComposite = sortedCandidates.find(
      (c) =>
        normalizeProductKey(c.name) === normalizeProductKey(matchedPart!.name) &&
        (!targetCompositeCompany || normalizeProductKey(c.companyName) === targetCompositeCompany) &&
        c.shippingMethod === batchShipping
    );
    if (!exactSameComposite) {
      const compLabel = matchedPart.companyName || 'Another Supplier';
      const shipLabel = matchedPart.shippingMethod === 'sea' ? 'By Sea' : 'By Air';
      differentCompanyOrShipmentNotice = `Catalog item belongs to ${compLabel} (${shipLabel}) — importing adds separate SKU without overwriting.`;
    }
  }

  // Resolve Category strictly from matchedPart or registered category suggestion
  let suggestedCat = matchedPart ? matchedPart.cat : '';
  let catCandidates: string[] = [];
  if (!suggestedCat) {
    const catSearchText = [line.partType, line.brand, line.modelCode, stripNonAscii(normalizeInvoiceChineseTokens(line.originalName))]
      .filter(Boolean)
      .join(' ');
    const catSug = suggestCategoryForProductName(catSearchText, registeredCategories, parts);
    if (catSug.status === 'suggested' && catSug.category) {
      suggestedCat = catSug.category;
      catCandidates = catSug.candidates;
    } else {
      catCandidates = catSug.candidates;
    }
  }

  return {
    matchedPart,
    matchCandidates: sortedCandidates.slice(0, 8),
    matchConfidence,
    differentCompanyOrShipmentNotice,
    suggestedCat,
    catCandidates
  };
}

/**
 * Re-evaluates statuses (Exact Match, Possible Match, New Product, Needs Review, Duplicate)
 * across all reviewed invoice rows against catalog & current unsaved Bulk Grid draft rows.
 */
export function evaluateReviewedInvoiceRows(
  rows: ReviewedInvoiceRow[],
  existingDraftRows: BulkDraftRow[],
  batchCompany: string,
  batchShipping: 'air' | 'sea'
): { rows: ReviewedInvoiceRow[]; summary: InvoiceReviewSummary } {
  const existingDraftKeys = new Set<string>();
  for (const dr of existingDraftRows) {
    if (isBulkDraftRowEmpty(dr) || dr.syncState === 'synced_added' || dr.syncState === 'synced_updated') continue;
    const key = getPartCompositeKey({
      name: dr.name,
      companyName: dr.companyName || batchCompany,
      shippingMethod: dr.shippingMethod || batchShipping
    });
    existingDraftKeys.add(key);
  }

  const seenInvoiceKeys = new Map<string, number>();
  for (const r of rows) {
    const targetName = (r.editedName || r.originalName || '').trim();
    if (!targetName) continue;
    const key = getPartCompositeKey({
      name: targetName,
      companyName: batchCompany,
      shippingMethod: batchShipping
    });
    seenInvoiceKeys.set(key, (seenInvoiceKeys.get(key) || 0) + 1);
  }

  let exactMatches = 0;
  let possibleMatches = 0;
  let newProducts = 0;
  let needsReviewCount = 0;
  let duplicateCount = 0;
  let selectedCount = 0;

  const evaluated = rows.map((r) => {
    const reasons = [...r.reviewReasons.filter((x) => !x.startsWith('Duplicate'))];
    const targetName = (r.editedName || '').trim();
    const unitNum = parseFloat(r.unitPriceInput);
    const hasValidPrice = Number.isFinite(unitNum) && unitNum > 0;
    const hasValidCurrency = r.currency === 'AED' || r.currency === 'RMB';
    const hasValidCat = Boolean(r.cat.trim());

    const dupKey = getPartCompositeKey({
      name: targetName || r.originalName,
      companyName: batchCompany,
      shippingMethod: batchShipping
    });

    const isDupInBulkDraft = Boolean(targetName && existingDraftKeys.has(dupKey));
    const isDupInInvoice = Boolean(targetName && (seenInvoiceKeys.get(dupKey) || 0) > 1);

    let status: InvoiceMatchStatus = 'new';
    const dynamicReasons: string[] = [];

    if (!targetName) dynamicReasons.push('Product name is required');
    if (!hasValidPrice) dynamicReasons.push('Valid unit price is required');
    if (!hasValidCurrency) dynamicReasons.push('Confirm currency (AED or RMB)');
    if (!hasValidCat) dynamicReasons.push('Select or confirm category');
    if (r.matchConfidence === 'ambiguous' && !r.matchedPart) {
      dynamicReasons.push('Multiple catalog variants match — select one or keep as new');
    }

    for (const prevReason of reasons) {
      // Keep non-resolved AI flags (such as unitPrice == lineTotal verification)
      if (!dynamicReasons.includes(prevReason)) {
        // Clear resolved missing-price/currency messages once user fixed them
        if (prevReason.includes('Currency') && hasValidCurrency) continue;
        if (prevReason.includes('Unit price missing') && hasValidPrice) continue;
        dynamicReasons.push(prevReason);
      }
    }

    if (isDupInBulkDraft || isDupInInvoice) {
      status = 'duplicate';
      dynamicReasons.unshift(
        isDupInBulkDraft
          ? 'Already present in unsaved Bulk Entry draft'
          : 'Duplicate product within scanned invoice'
      );
      duplicateCount += 1;
    } else if (dynamicReasons.length > 0) {
      status = 'needs_review';
      needsReviewCount += 1;
    } else if (r.matchedPart && r.matchConfidence === 'exact') {
      status = 'exact';
      exactMatches += 1;
    } else if (r.matchedPart && r.matchConfidence === 'possible') {
      status = 'possible';
      possibleMatches += 1;
    } else {
      status = 'new';
      newProducts += 1;
    }

    if (r.selected) selectedCount += 1;

    return {
      ...r,
      status,
      reviewReasons: dynamicReasons
    };
  });

  return {
    rows: evaluated,
    summary: {
      totalExtracted: rows.length,
      exactMatches,
      possibleMatches,
      newProducts,
      needsReviewCount,
      duplicateCount,
      selectedCount
    }
  };
}

/**
 * Builds ReviewedInvoiceRow[] from raw AI-extracted invoice lines + selected currency choice.
 */
export function buildReviewedInvoiceRows(
  extractedLines: ExtractedInvoiceLine[],
  currencyChoice: InvoiceCurrencyChoice,
  parts: SparePartItem[],
  registeredCategories: string[],
  existingDraftRows: BulkDraftRow[],
  defaults: BulkBatchDefaults
): { rows: ReviewedInvoiceRow[]; summary: InvoiceReviewSummary } {
  const initialRows: ReviewedInvoiceRow[] = extractedLines.map((line, idx) => {
    const effectiveCurrency: DetectedInvoiceCurrency =
      currencyChoice === 'AED'
        ? 'AED'
        : currencyChoice === 'RMB'
        ? 'RMB'
        : line.detectedCurrency;

    const match = matchExtractedLineToCatalog(
      line,
      parts,
      registeredCategories,
      defaults.companyName,
      defaults.shippingMethod
    );

    const editedName = match.matchedPart
      ? match.matchedPart.name
      : buildSuggestedCleanName(line);

    const reviewReasons: string[] = [];
    if (line.aiNeedsReview && line.uncertainReason) {
      reviewReasons.push(line.uncertainReason);
    }

    const row: ReviewedInvoiceRow = {
      rowId: line.lineId || `inv-row-${idx}-${Date.now()}`,
      selected: true,
      sourceFileName: line.sourceFileName,
      originalName: line.originalName,
      modelCode: line.modelCode,
      brand: line.brand,
      partType: line.partType,
      editedName,
      matchedPart: match.matchedPart,
      matchCandidates: match.matchCandidates,
      matchConfidence: match.matchConfidence,
      differentCompanyOrShipmentNotice: match.differentCompanyOrShipmentNotice,
      cat: match.suggestedCat,
      catCandidates: match.catCandidates,
      unitPriceInput: line.unitPrice !== null && line.unitPrice > 0 ? String(line.unitPrice) : '',
      currency: effectiveCurrency,
      quantity: line.quantity,
      lineTotal: line.lineTotal,
      status: 'new',
      reviewReasons
    };

    return row;
  });

  return evaluateReviewedInvoiceRows(
    initialRows,
    existingDraftRows,
    defaults.companyName,
    defaults.shippingMethod
  );
}

/**
 * Converts confirmed ReviewedInvoiceRow[] into BulkDraftRow[] for the existing Bulk Product Entry grid:
 * - AED -> populates Dirham (origin 'Dubai'), calculates USD+ and auto Sales $ via existing formula
 * - RMB -> populates Yuan (origin 'China'), calculates USD+ and auto Sales $ via existing formula
 * - Preserves supplier, shipment, cargo rates, dateAdded from Common Batch Settings
 * - NEVER adds Quantity to BulkDraftRow or Google Sheets schema
 * - Prevents duplicate imports against existing unsaved draft rows
 */
export function buildBulkDraftRowsFromInvoice(
  reviewedRows: ReviewedInvoiceRow[],
  defaults: BulkBatchDefaults,
  pricingCtx: BulkPricingContext,
  existingDraftRows: BulkDraftRow[]
): { importedRows: BulkDraftRow[]; skippedCount: number } {
  const seenKeys = new Set<string>();
  for (const dr of existingDraftRows) {
    if (isBulkDraftRowEmpty(dr) || dr.syncState === 'synced_added' || dr.syncState === 'synced_updated') continue;
    seenKeys.add(
      getPartCompositeKey({
        name: dr.name,
        companyName: dr.companyName || defaults.companyName,
        shippingMethod: dr.shippingMethod || defaults.shippingMethod
      })
    );
  }

  const importedRows: BulkDraftRow[] = [];
  let skippedCount = 0;

  for (const item of reviewedRows) {
    if (!item.selected) continue;
    const cleanName = item.editedName.trim();
    const priceNum = parseFloat(item.unitPriceInput);
    if (!cleanName || !Number.isFinite(priceNum) || priceNum <= 0) {
      skippedCount += 1;
      continue;
    }
    if (item.currency !== 'AED' && item.currency !== 'RMB') {
      skippedCount += 1;
      continue;
    }

    const key = getPartCompositeKey({
      name: cleanName,
      companyName: defaults.companyName,
      shippingMethod: defaults.shippingMethod
    });
    if (seenKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    seenKeys.add(key);

    const rowOrigin: 'Dubai' | 'China' = item.currency === 'RMB' ? 'China' : 'Dubai';
    const originOverridden = rowOrigin !== defaults.origin;

    let draft = createEmptyBulkDraftRow(defaults, {
      name: cleanName,
      cat: item.cat.trim(),
      catSource: item.matchedPart ? 'catalog' : (item.cat.trim() ? 'auto' : undefined),
      companyName: defaults.companyName,
      shippingMethod: defaults.shippingMethod,
      origin: rowOrigin,
      dateAdded: defaults.dateAdded,
      overrides: {
        cat: Boolean(item.matchedPart && item.cat.trim()),
        origin: originOverridden,
        d: item.currency === 'AED',
        yuan: item.currency === 'RMB'
      }
    });

    draft = recalculateBulkRowFields(
      draft,
      item.currency === 'RMB' ? 'yuan' : 'd',
      String(priceNum),
      pricingCtx
    );

    importedRows.push(draft);
  }

  return { importedRows, skippedCount };
}
