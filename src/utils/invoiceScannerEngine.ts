import {
  SparePartItem,
  normalizeProductKey,
  getPartCompositeKey,
  detectOriginFromCompany
} from '../data/initialData';
import {
  BulkBatchDefaults,
  BulkDraftRow,
  BulkPricingContext,
  isAutoDetectCategoryMode,
  createEmptyBulkDraftRow,
  recalculateBulkRowFields,
  getCargoRateForShipping,
  searchCatalogSuggestions,
  suggestCategoryForProductName,
  isBulkDraftRowEmpty
} from './bulkProductEngine';

function normalizeCategoryKey(cat: string): string {
  return String(cat || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .trim();
}

export type InvoiceCurrency = 'AED' | 'RMB' | 'USD';
export type InvoiceMatchStatus = 'exact' | 'strong' | 'possible' | 'new' | 'needs_review';
export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface ColumnRegionNormalized {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InvoiceColumnSelection {
  nameRegion: ColumnRegionNormalized | null;
  priceRegion: ColumnRegionNormalized | null;
}

export interface ExtractedInvoiceLine {
  lineId: string;
  rowIndex: number;
  sourceFileIndex: number;
  sourceFileName: string;
  originalName: string;
  unitPrice: number | null;
  aiNeedsReview: boolean;
  uncertainReason?: string;
}

export interface ReviewedInvoiceRow {
  rowId: string;
  rowIndex: number;
  selected: boolean;
  sourceFileName: string;
  originalName: string;
  editedName: string;
  matchedPart: SparePartItem | null;
  matchCandidates: SparePartItem[];
  matchConfidence: InvoiceMatchStatus;
  confirmedByUser: boolean;
  differentCompanyOrShipmentNotice: string | null;
  isDuplicateDraft: boolean;
  duplicateNotice: string | null;
  cat: string;
  catCandidates: string[];
  companyName: string;
  skuId: string;
  idManuallyEdited?: boolean;
  unitPriceInput: string;
  status: InvoiceMatchStatus;
  reviewReasons: string[];
}

export interface InvoiceReviewSummary {
  totalExtracted: number;
  exactMatches: number;
  strongMatches: number;
  matchedCount: number;
  possibleMatches: number;
  newProducts: number;
  needsReviewCount: number;
  unresolvedCount: number;
  selectedCount: number;
  duplicateCount: number;
}

// ============================================================================
// Rate-Limit Backoff, Retry-After Parsing & Clear Error Classification
// ============================================================================

export const MAX_INVOICE_SCAN_RETRIES = 3;

export type ClientScanErrorKind =
  | 'rate_limit'
  | 'quota_exhausted'
  | 'auth_error'
  | 'config_error'
  | 'network_error'
  | 'extraction_error';

export interface ClientScanErrorInfo {
  kind: ClientScanErrorKind;
  errorCode: string;
  message: string;
  retryable: boolean;
  retryAfterSeconds: number | null;
}

export function parseRetryAfterSecondsClient(
  rawHeader?: string | null,
  payloadSeconds?: unknown
): number | null {
  if (typeof payloadSeconds === 'number' && Number.isFinite(payloadSeconds) && payloadSeconds > 0) {
    return Math.min(120, Math.ceil(payloadSeconds));
  }
  const trimmed = String(rawHeader || '').trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const secs = Math.ceil(parseFloat(trimmed));
    return Number.isFinite(secs) && secs > 0 ? Math.min(120, secs) : null;
  }
  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    const deltaSecs = Math.ceil((targetMs - Date.now()) / 1000);
    return deltaSecs > 0 ? Math.min(120, deltaSecs) : 1;
  }
  return null;
}

/**
 * Computes retry wait duration in ms:
 * - Respects server/API Retry-After when available (plus tiny positive jitter <= 400ms)
 * - Otherwise uses exponential backoff with jitter: ~2s, ~4s, ~8s (capped at 30s)
 */
export function computeRateLimitRetryDelayMs(
  retryAttemptIndex: number,
  retryAfterSeconds: number | null,
  randomFn: () => number = Math.random
): number {
  const safeIdx = Math.max(0, Math.min(MAX_INVOICE_SCAN_RETRIES - 1, Math.floor(retryAttemptIndex)));
  const r = Math.max(0, Math.min(1, randomFn()));

  if (retryAfterSeconds !== null && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
    const clampedSecs = Math.min(60, Math.max(1, retryAfterSeconds));
    return Math.round(clampedSecs * 1000 + r * 350);
  }

  const baseMs = Math.min(30_000, 2000 * Math.pow(2, safeIdx));
  const jitterMs = Math.round(r * baseMs * 0.3);
  return Math.min(32_000, baseMs + jitterMs);
}

export function classifyClientScanResponseError(
  status: number,
  payload: Record<string, unknown> | null | undefined,
  retryAfterHeader: string | null = null
): ClientScanErrorInfo {
  const errorCode = String(payload?.errorCode || '').trim() || 'INVOICE_SCAN_FAILED';
  const rawMessage = typeof payload?.message === 'string' && payload.message.trim()
    ? payload.message.trim()
    : '';
  const retryAfterSeconds = parseRetryAfterSecondsClient(
    retryAfterHeader,
    payload?.retryAfterSeconds
  );

  if (errorCode === 'GEMINI_NOT_CONFIGURED') {
    return {
      kind: 'config_error',
      errorCode,
      message: rawMessage || 'Gemini API key is not configured on the server (Settings > Secrets).',
      retryable: false,
      retryAfterSeconds: null
    };
  }

  if (errorCode === 'GEMINI_AUTH_ERROR' || status === 401 || status === 403) {
    return {
      kind: 'auth_error',
      errorCode: errorCode || 'GEMINI_AUTH_ERROR',
      message:
        rawMessage ||
        (status === 401
          ? 'Session expired or unauthorized. Please unlock the app again and retry.'
          : 'Invalid or unauthorized Gemini API key. Check GEMINI_API_KEY in Settings > Secrets.'),
      retryable: false,
      retryAfterSeconds: null
    };
  }

  if (errorCode === 'GEMINI_QUOTA_EXHAUSTED') {
    return {
      kind: 'quota_exhausted',
      errorCode,
      message:
        rawMessage ||
        'Gemini API quota is exhausted (daily or billing limit reached). Check your API quota in Settings > Secrets instead of retrying.',
      retryable: false,
      retryAfterSeconds: null
    };
  }

  if (errorCode === 'GEMINI_RATE_LIMITED' || status === 429) {
    const upperMsg = rawMessage.toUpperCase();
    const msgIndicatesQuotaExhausted =
      payload?.retryable === false ||
      upperMsg.includes('QUOTA EXHAUSTED') ||
      upperMsg.includes('QUOTA IS EXHAUSTED') ||
      upperMsg.includes('DAILY LIMIT') ||
      upperMsg.includes('BILLING LIMIT');

    if (msgIndicatesQuotaExhausted) {
      return {
        kind: 'quota_exhausted',
        errorCode: 'GEMINI_QUOTA_EXHAUSTED',
        message:
          rawMessage ||
          'Gemini API quota is exhausted. Check your plan/billing in Settings > Secrets.',
        retryable: false,
        retryAfterSeconds: null
      };
    }

    return {
      kind: 'rate_limit',
      errorCode: 'GEMINI_RATE_LIMITED',
      message:
        rawMessage ||
        'Gemini AI is temporarily busy (rate limit reached). Automatic retry limit reached — wait a few seconds and click Retry Scan.',
      retryable: true,
      retryAfterSeconds
    };
  }

  if (
    errorCode === 'GEMINI_NETWORK_ERROR' ||
    status === 503 ||
    status === 504
  ) {
    return {
      kind: 'network_error',
      errorCode: errorCode || 'GEMINI_NETWORK_ERROR',
      message:
        rawMessage ||
        'Temporary network or Gemini service error. Your uploaded invoice and column boxes are preserved — click Retry Scan.',
      retryable: true,
      retryAfterSeconds
    };
  }

  return {
    kind: 'extraction_error',
    errorCode,
    message:
      rawMessage ||
      `Invoice extraction failed (HTTP ${status || 'error'}). Adjust the green/blue column boxes and retry.`,
    retryable: false,
    retryAfterSeconds: null
  };
}

// ============================================================================
// Visual Rectangular Column Selection Geometry (Zoom, Pan & Resize Safe)
// ============================================================================

const MIN_REGION_DIM = 0.025;

export function clampRegion(rect: ColumnRegionNormalized): ColumnRegionNormalized {
  const w = Math.max(MIN_REGION_DIM, Math.min(1, Number.isFinite(rect.width) ? rect.width : MIN_REGION_DIM));
  const h = Math.max(MIN_REGION_DIM, Math.min(1, Number.isFinite(rect.height) ? rect.height : MIN_REGION_DIM));
  const x = Math.max(0, Math.min(1 - w, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.max(0, Math.min(1 - h, Number.isFinite(rect.y) ? rect.y : 0));
  return {
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
    width: Number(Math.min(1 - x, w).toFixed(5)),
    height: Number(Math.min(1 - y, h).toFixed(5))
  };
}

export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  containerRect: { left: number; top: number; width: number; height: number }
): { x: number; y: number } {
  const safeW = Math.max(1, containerRect.width);
  const safeH = Math.max(1, containerRect.height);
  const x = Math.max(0, Math.min(1, (clientX - containerRect.left) / safeW));
  const y = Math.max(0, Math.min(1, (clientY - containerRect.top) / safeH));
  return { x, y };
}

export function rectFromDragPoints(
  startX: number,
  startY: number,
  endX: number,
  endY: number
): ColumnRegionNormalized {
  const x1 = Math.max(0, Math.min(1, Math.min(startX, endX)));
  const y1 = Math.max(0, Math.min(1, Math.min(startY, endY)));
  const x2 = Math.max(0, Math.min(1, Math.max(startX, endX)));
  const y2 = Math.max(0, Math.min(1, Math.max(startY, endY)));
  return clampRegion({
    x: x1,
    y: y1,
    width: Math.max(MIN_REGION_DIM, x2 - x1),
    height: Math.max(MIN_REGION_DIM, y2 - y1)
  });
}

export function applyRegionMove(
  rect: ColumnRegionNormalized,
  deltaNormX: number,
  deltaNormY: number
): ColumnRegionNormalized {
  const nextX = Math.max(0, Math.min(1 - rect.width, rect.x + deltaNormX));
  const nextY = Math.max(0, Math.min(1 - rect.height, rect.y + deltaNormY));
  return clampRegion({
    x: nextX,
    y: nextY,
    width: rect.width,
    height: rect.height
  });
}

export function applyRegionResize(
  rect: ColumnRegionNormalized,
  handle: ResizeHandle,
  deltaNormX: number,
  deltaNormY: number
): ColumnRegionNormalized {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.width;
  let bottom = rect.y + rect.height;

  if (handle.includes('w')) {
    left = Math.max(0, Math.min(right - MIN_REGION_DIM, left + deltaNormX));
  }
  if (handle.includes('e')) {
    right = Math.min(1, Math.max(left + MIN_REGION_DIM, right + deltaNormX));
  }
  if (handle.includes('n')) {
    top = Math.max(0, Math.min(bottom - MIN_REGION_DIM, top + deltaNormY));
  }
  if (handle.includes('s')) {
    bottom = Math.min(1, Math.max(top + MIN_REGION_DIM, bottom + deltaNormY));
  }

  return clampRegion({
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  });
}

// ============================================================================
// Variant Isolation & Supplier Text Normalization (NAJI Catalog Precision)
// ============================================================================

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
  ['mp_plus', /(?:^|\s)mp\s*\+|(?:^|\s)mp\b/i],
  ['soft', /\bsoft\b/i],
  ['hard', /\bhard\b/i],
  ['copy', /\b(copy|aaa|high\s*copy)\b|高仿|仿/i],
  ['original', /\b(original|orginal|orig|org)\b|原装|原压/i]
];

export function normalizeInvoiceChineseTokens(raw: string): string {
  return String(raw || '')
    .replace(/三星/g, ' samsung ')
    .replace(/苹果|iphone|\bipp\b/gi, ' iphone ')
    .replace(/\bsmg\b/gi, ' samsung ')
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
    .replace(/高仿|仿/g, ' copy ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractVariantProfile(rawText: string): VariantProfile {
  const normalized = normalizeInvoiceChineseTokens(rawText).toLowerCase();
  const panelTiers = new Set<string>();
  for (const [label, rx] of PANEL_TIER_GROUPS) {
    if (rx.test(normalized)) {
      panelTiers.add(label);
    }
  }

  let frameType: 'wf' | 'nf' | null = null;
  if (/\b(nf|no\s*frame|no-frame|without\s*frame|n\/f)\b|不带框|无框/i.test(rawText)) {
    frameType = 'nf';
  } else if (/\b(wf|with\s*frame|w\/\s*frame|w\/f)\b|带框|带支架/i.test(rawText)) {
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

  if (a.frameType && b.frameType && a.frameType !== b.frameType) return true;
  if (a.network && b.network && a.network !== b.network) return true;

  if (a.panelTiers.size > 0 && b.panelTiers.size > 0) {
    const hasOverlap = Array.from(a.panelTiers).some((tier) => b.panelTiers.has(tier));
    if (!hasOverlap) return true;
  }

  for (const tok of a.editionTokens) {
    if (!b.editionTokens.has(tok)) return true;
  }
  for (const tok of b.editionTokens) {
    if (!a.editionTokens.has(tok)) return true;
  }

  return false;
}

const DESCRIPTIVE_NOISE_WORDS = new Set([
  'lcd', 'oled', 'battery', 'bat', 'batt', 'flex', 'charger', 'cable', 'cover',
  'backglass', 'glass', 'finger', 'speaker', 'sensor', 'flash', 'sim', 'tray',
  'try', 'swich', 'switch', 'volume', 'usb', 'original', 'org', 'orig', 'orginal',
  'copy', 'aaa', 'new', 'wf', 'nf', 'incel', 'incell', 'gx', 'zy', 'jh', 'dd',
  'mp', 'mp+', 'soft', 'hard', 'with', 'frame', 'no', 'without', 'for', 'sam',
  'samsung', 'smg', 'iphone', 'ipp', 'apple', 'redmi', 'xiaomi', 'tecno',
  'infinix', 'itel', 'motorola', 'moto', 'oppo', 'realme', 'honor', 'huawei',
  'huawie', 'vivo', 'zte', 'pcs', 'pc', 'model', 'high', 'quality', 'screen', 'display'
]);

const BRAND_WORDS = new Set([
  'iphone', 'ipp', 'apple', 'samsung', 'sam', 'smg', 'redmi', 'xiaomi',
  'tecno', 'infinix', 'itel', 'motorola', 'moto', 'oppo', 'realme',
  'honor', 'huawei', 'huawie', 'vivo', 'zte'
]);

const SUPPLIER_FLUFF_WORDS = new Set([
  'for', 'new', 'high', 'quality', 'aaa', 'hot', 'sale', 'best', 'compatible',
  'model', 'spare', 'part', 'parts', 'pcs', 'pc'
]);

/**
 * Produces normalized token list for equivalence matching (`Apple/iPP/iPhone`, `SMG/Samsung`, `X14/14`, `Redmi/Xiaomi`).
 * Used ONLY for comparison — final name always comes from NAJI catalog verbatim or user edit.
 */
function buildEquivalenceTokens(raw: string): string[] {
  const translated = normalizeInvoiceChineseTokens(raw)
    .replace(/mp\s*\+/gi, 'mp+')
    .replace(/[^\x20-\x7E]/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9+/\-\s]/g, ' ');

  const rawTokens = translated
    .split(/[\s,/+\-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !SUPPLIER_FLUFF_WORDS.has(t));

  const out: string[] = [];
  for (const tok of rawTokens) {
    if (tok === 'apple' || tok === 'ipp' || tok === 'ip') {
      out.push('iphone');
    } else if (tok === 'sam' || tok === 'smg') {
      out.push('samsung');
    } else if (tok === 'huawie') {
      out.push('huawei');
    } else if (tok === 'incel') {
      out.push('incell');
    } else if (tok === 'org' || tok === 'orig' || tok === 'orginal') {
      out.push('original');
    } else if (tok === 'bat' || tok === 'batt') {
      out.push('battery');
    } else if (tok === 'moto') {
      out.push('motorola');
    } else if (/^x(\d{1,2})$/.test(tok)) {
      out.push(tok.slice(1));
    } else if (tok === 'xxr' || tok === 'xxs') {
      out.push(tok.slice(1));
    } else {
      out.push(tok);
    }
  }
  return Array.from(new Set(out));
}

const EDITION_MODIFIER_WORDS = new Set([
  'pro', 'max', 'plus', 'pluse', 'ultra', 'mini', 'lite', '4g', '5g'
]);

function extractModelTokens(text: string): string[] {
  const equiv = buildEquivalenceTokens(text);
  return equiv.filter(
    (t) => t.length >= 2 && !DESCRIPTIVE_NOISE_WORDS.has(t) && !EDITION_MODIFIER_WORDS.has(t)
  );
}

function extractBrands(text: string): Set<string> {
  const equiv = buildEquivalenceTokens(text);
  const found = new Set<string>();
  for (const t of equiv) {
    if (BRAND_WORDS.has(t)) {
      if (t === 'redmi' || t === 'xiaomi') {
        found.add('xiaomi_redmi');
      } else if (t === 'iphone' || t === 'apple' || t === 'ipp') {
        found.add('iphone');
      } else if (t === 'samsung' || t === 'sam' || t === 'smg') {
        found.add('samsung');
      } else if (t === 'huawei' || t === 'huawie') {
        found.add('huawei');
      } else {
        found.add(t);
      }
    }
  }
  return found;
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
  if (/\b(LCD|OLED|GX|ZY|JH|DD|MP\+|INCEL|INCELL|SCREEN|DISPLAY|TOUCH)\b/.test(rawUpper)) return 'LCD';
  return null;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function computeNormalizedSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let overlap = 0;
  for (const t of aSet) {
    if (bSet.has(t)) overlap += 1;
    else if ((t === 'xiaomi' && bSet.has('redmi')) || (t === 'redmi' && bSet.has('xiaomi'))) {
      overlap += 0.9;
    }
  }
  const tokenJaccard = overlap / (aSet.size + bSet.size - Math.min(overlap, Math.min(aSet.size, bSet.size)));

  const aStr = [...aSet].sort().join(' ');
  const bStr = [...bSet].sort().join(' ');
  const maxLen = Math.max(aStr.length, bStr.length, 1);
  const editSim = 1 - levenshteinDistance(aStr, bStr) / maxLen;

  return tokenJaccard * 0.7 + Math.max(0, editSim) * 0.3;
}

function stripNonAscii(str: string): string {
  return str.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildSuggestedCleanName(rawName: string): string {
  const normalized = normalizeInvoiceChineseTokens(rawName);
  const ascii = stripNonAscii(normalized);
  if (ascii && !/[\u4e00-\u9fff]/.test(rawName)) {
    return rawName.trim();
  }
  if (ascii) {
    return ascii.toUpperCase();
  }
  return rawName.trim();
}

/**
 * Public searchable NAJI catalog lookup helper supporting:
 * - Auto Detect (full catalog) or concrete Category scoping
 * - Equivalences (14 PRO MAX <-> X14 PRO MAX, Apple/iPP/iPhone, SMG/Samsung, Redmi/Xiaomi)
 * - Fuzzy & token matching sorted cleanly by relevance
 */
export function searchNajiCatalogAutocomplete(
  query: string,
  parts: SparePartItem[],
  categoryDefaultOrScope: string = '',
  expandAllCategories: boolean = true,
  limit: number = 15
): SparePartItem[] {
  const q = query.trim();
  if (!q) return [];

  const scopeParts =
    !expandAllCategories && categoryDefaultOrScope && !isAutoDetectCategoryMode(categoryDefaultOrScope)
      ? parts.filter((p) => normalizeCategoryKey(p.cat) === normalizeCategoryKey(categoryDefaultOrScope))
      : parts;

  const direct = searchCatalogSuggestions(q, scopeParts, '', limit);
  const directIds = new Set(direct.map((d) => d.id));
  if (direct.length >= limit) return direct;

  // Supplement with equivalence & fuzzy matching across scopeParts
  const qTokens = buildEquivalenceTokens(q);
  const qModels = extractModelTokens(q);
  const extras: { part: SparePartItem; score: number }[] = [];

  for (const p of scopeParts) {
    if (directIds.has(p.id)) continue;
    const pText = `${p.name} ${p.cat}`;
    const pTokens = buildEquivalenceTokens(pText);
    const pModels = extractModelTokens(pText);

    const modelHit =
      qModels.length > 0 &&
      qModels.every((qm) => pModels.some((pm) => pm === qm || pm.includes(qm) || qm.includes(pm)));
    const sim = computeNormalizedSimilarity(qTokens, pTokens);
    if (modelHit || sim >= 0.45) {
      extras.push({ part: p, score: (modelHit ? 0.5 : 0) + sim });
    }
  }

  extras.sort((a, b) => b.score - a.score || a.part.name.localeCompare(b.part.name));
  return [...direct, ...extras.map((e) => e.part)].slice(0, limit);
}

/**
 * Smart NAJI HASSAN Catalog Matcher following exact 5-tier priority:
 * 1. Exact existing catalog name -> 'exact'
 * 2. Exact normalized equivalence name with matching model & variant -> 'strong'
 * 3. Strong unambiguous model & variant match -> 'strong'
 * 4. Possible / ambiguous candidates (e.g. GX vs JH tie) -> 'possible' (requires confirmation)
 * 5. New Product -> 'new'
 */
export function matchExtractedLineToCatalog(
  line: ExtractedInvoiceLine,
  parts: SparePartItem[],
  registeredCategories: string[],
  batchCompany: string,
  batchShipping: 'air' | 'sea',
  categoryDefault: string = '',
  expandCategorySearch: boolean = false
): {
  matchedPart: SparePartItem | null;
  matchCandidates: SparePartItem[];
  matchConfidence: InvoiceMatchStatus;
  differentCompanyOrShipmentNotice: string | null;
  suggestedCat: string;
  catCandidates: string[];
} {
  const isFullCatalogScope = expandCategorySearch || !categoryDefault || isAutoDetectCategoryMode(categoryDefault);
  const scopedCatalog = isFullCatalogScope
    ? parts
    : parts.filter((p) => normalizeCategoryKey(p.cat) === normalizeCategoryKey(categoryDefault));

  const invoiceTranslated = normalizeInvoiceChineseTokens(line.originalName);
  const invoiceAscii = stripNonAscii(invoiceTranslated);
  const normRawOrig = normalizeProductKey(invoiceAscii || line.originalName);
  const invoiceEquivTokens = buildEquivalenceTokens(line.originalName);
  const invoiceEquivSorted = [...invoiceEquivTokens].sort().join(' ');
  const invoiceModels = extractModelTokens(line.originalName);
  const invoiceBrands = extractBrands(`${line.originalName} ${invoiceAscii}`);
  const invoicePartType = detectInvoicePartType(invoiceTranslated.toUpperCase());
  const invVariant = extractVariantProfile(invoiceTranslated);

  // Gather candidate pool: exact search + token subset + fuzzy scan across scopedCatalog
  const candidatePoolMap = new Map<string, SparePartItem>();
  if (invoiceAscii) {
    for (const p of searchNajiCatalogAutocomplete(invoiceAscii, scopedCatalog, '', true, 25)) {
      candidatePoolMap.set(p.id, p);
    }
  }
  const cleanCoreQuery = invoiceEquivTokens.join(' ');
  if (cleanCoreQuery && cleanCoreQuery !== invoiceAscii.toLowerCase()) {
    for (const p of searchNajiCatalogAutocomplete(cleanCoreQuery, scopedCatalog, '', true, 25)) {
      candidatePoolMap.set(p.id, p);
    }
  }

  // Always include catalog entries sharing all model tokens or high fuzzy overlap
  for (const p of scopedCatalog) {
    if (candidatePoolMap.has(p.id)) continue;
    const catText = `${p.name} ${p.cat}`;
    const candModels = extractModelTokens(catText);
    const sharesModel =
      invoiceModels.length > 0 &&
      invoiceModels.every((im) => candModels.some((cm) => cm === im));
    if (sharesModel) {
      candidatePoolMap.set(p.id, p);
      continue;
    }
    const candEquiv = buildEquivalenceTokens(catText);
    if (computeNormalizedSimilarity(invoiceEquivTokens, candEquiv) >= 0.52) {
      candidatePoolMap.set(p.id, p);
    }
  }

  const rawCandidates = Array.from(candidatePoolMap.values());

  // Enforce strict variant, part-type, brand & model boundaries
  const compatible = rawCandidates.filter((p) => {
    const catText = `${p.name} ${p.cat}`;
    if (hasVariantConflict(invoiceTranslated, catText)) return false;

    if (invoicePartType) {
      const candPartType = detectInvoicePartType(catText.toUpperCase());
      if (candPartType && candPartType !== invoicePartType) return false;
    }

    const candBrands = extractBrands(catText);
    if (invoiceBrands.size > 0 && candBrands.size > 0) {
      const sharesBrand = Array.from(invoiceBrands).some((b) => candBrands.has(b));
      if (!sharesBrand) return false;
    }

    const candModels = extractModelTokens(catText);
    if (invoiceModels.length > 0 && candModels.length > 0) {
      const allModelsShare = invoiceModels.every((im) => candModels.some((cm) => cm === im));
      const anyModelShare = invoiceModels.some((im) => candModels.some((cm) => cm === im));
      if (!allModelsShare && !(anyModelShare && computeNormalizedSimilarity(invoiceEquivTokens, buildEquivalenceTokens(catText)) >= 0.55)) {
        return false;
      }
    }

    return true;
  });

  const targetCompanyKey = normalizeProductKey(batchCompany);

  interface ScoredCandidate {
    part: SparePartItem;
    tier: 'exact' | 'normalized_exact' | 'strong' | 'possible';
    score: number;
  }

  const scored: ScoredCandidate[] = compatible.map((p) => {
    const normCatName = normalizeProductKey(p.name);
    const catText = `${p.name} ${p.cat}`;
    const candEquivSorted = [...buildEquivalenceTokens(p.name)].sort().join(' ');
    const candEquivWithCat = buildEquivalenceTokens(catText);
    const candVar = extractVariantProfile(catText);

    const isLiteralExact = Boolean(normRawOrig && normCatName === normRawOrig);
    const isNormalizedExact = Boolean(invoiceEquivSorted && candEquivSorted === invoiceEquivSorted);
    const similarity = computeNormalizedSimilarity(invoiceEquivTokens, candEquivWithCat);

    // Check missing/extra panel tiers or frame types on catalog side (e.g. invoice omits GX/JH while catalog has GX and JH)
    const missingTierOnInvoice =
      invVariant.panelTiers.size === 0 && candVar.panelTiers.size > 0;
    const missingFrameOnInvoice =
      invVariant.frameType === null && candVar.frameType !== null;

    let score = similarity * 100;
    if (isLiteralExact) score += 200;
    else if (isNormalizedExact) score += 140;

    for (const tierToken of invVariant.panelTiers) {
      if (candVar.panelTiers.has(tierToken)) score += 30;
    }
    if (invVariant.frameType && candVar.frameType === invVariant.frameType) score += 25;

    // Prioritize matching batch Company and Shipment when multiple catalog records exist
    const sameComp = Boolean(targetCompanyKey && normalizeProductKey(p.companyName) === targetCompanyKey);
    const sameShip = p.shippingMethod === batchShipping;
    if (sameComp && sameShip) score += 24;
    else if (sameComp) score += 10;
    else if (sameShip) score += 4;

    let tier: ScoredCandidate['tier'] = 'possible';
    if (isLiteralExact) {
      tier = 'exact';
    } else if (isNormalizedExact && !missingTierOnInvoice && !missingFrameOnInvoice) {
      tier = 'normalized_exact';
    } else {
      const sharedModelCount = invoiceModels.filter((im) =>
        extractModelTokens(catText).includes(im)
      ).length;
      const hasStrongModelAndVariant =
        sharedModelCount > 0 &&
        sharedModelCount === invoiceModels.length &&
        !missingTierOnInvoice &&
        !missingFrameOnInvoice &&
        similarity >= 0.48;
      tier = hasStrongModelAndVariant ? 'strong' : 'possible';
    }

    return { part: p, tier, score };
  });

  scored.sort((a, b) => b.score - a.score || a.part.name.localeCompare(b.part.name));
  const sortedCandidates = scored.map((s) => s.part);

  let matchedPart: SparePartItem | null = null;
  let matchConfidence: InvoiceMatchStatus = 'new';

  if (scored.length === 1) {
    const sole = scored[0];
    matchedPart = sole.part;
    if (sole.tier === 'exact') matchConfidence = 'exact';
    else if (sole.tier === 'normalized_exact' || sole.tier === 'strong') matchConfidence = 'strong';
    else {
      // Sole possible candidate still requires confirmation unless strong/exact
      matchConfidence = 'possible';
      matchedPart = null;
    }
  } else if (scored.length > 1) {
    const topNormName = normalizeProductKey(scored[0].part.name);
    const firstDifferentName = scored.find((s) => normalizeProductKey(s.part.name) !== topNormName);

    if (!firstDifferentName) {
      // Same product name across multiple companies/shipments — prioritized top candidate by batch Company + Shipment
      matchedPart = scored[0].part;
      matchConfidence = scored[0].tier === 'exact' ? 'exact' : scored[0].tier === 'possible' ? 'possible' : 'strong';
      if (matchConfidence === 'possible') matchedPart = null;
    } else if (scored[0].tier === 'exact' && firstDifferentName.tier !== 'exact') {
      matchedPart = scored[0].part;
      matchConfidence = 'exact';
    } else if (
      (scored[0].tier === 'normalized_exact' || scored[0].tier === 'strong') &&
      firstDifferentName.tier === 'possible' &&
      scored[0].score - firstDifferentName.score >= 25
    ) {
      matchedPart = scored[0].part;
      matchConfidence = 'strong';
    } else {
      // Multiple distinct catalog products/variants match -> require manual confirmation!
      matchedPart = null;
      matchConfidence = 'possible';
    }
  }

  let differentCompanyOrShipmentNotice: string | null = null;
  if (matchedPart) {
    const sameCompositeExists = sortedCandidates.some(
      (c) =>
        normalizeProductKey(c.name) === normalizeProductKey(matchedPart!.name) &&
        (!targetCompanyKey || normalizeProductKey(c.companyName) === targetCompanyKey) &&
        c.shippingMethod === batchShipping
    );
    if (!sameCompositeExists) {
      const compLabel = matchedPart.companyName || 'Another Supplier';
      const shipLabel = matchedPart.shippingMethod === 'sea' ? 'By Sea' : 'By Air';
      differentCompanyOrShipmentNotice = `Catalog item belongs to ${compLabel} (${shipLabel}) — importing creates a separate SKU without overwriting.`;
    }
  }

  // Inherit exact registered catalog category on match, else resolve from concrete default / auto suggestion
  let suggestedCat = matchedPart ? matchedPart.cat : '';
  let catCandidates: string[] = [];
  if (!suggestedCat) {
    if (!isAutoDetectCategoryMode(categoryDefault) && categoryDefault.trim()) {
      suggestedCat = categoryDefault.trim();
    } else {
      const catSearch = buildEquivalenceTokens(line.originalName).join(' ');
      const catSug = suggestCategoryForProductName(catSearch || invoiceAscii, registeredCategories, parts);
      if (catSug.status === 'suggested' && catSug.category) {
        suggestedCat = catSug.category;
      }
      catCandidates = catSug.candidates;
    }
  }

  return {
    matchedPart,
    matchCandidates: sortedCandidates.slice(0, 10),
    matchConfidence,
    differentCompanyOrShipmentNotice,
    suggestedCat,
    catCandidates
  };
}

/**
 * Evaluates simplified ReviewedInvoiceRow[] for statuses, duplicate checks, counts, and unresolved gating.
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
    existingDraftKeys.add(
      getPartCompositeKey({
        name: dr.name,
        companyName: dr.companyName || batchCompany,
        shippingMethod: dr.shippingMethod || batchShipping
      })
    );
  }

  const seenInvoiceKeys = new Map<string, number>();
  for (const r of rows) {
    const targetName = (r.editedName || r.originalName || '').trim();
    if (!targetName) continue;
    const rowCompany = (r.companyName !== undefined ? r.companyName : batchCompany).trim();
    const key = getPartCompositeKey({
      name: targetName,
      companyName: rowCompany,
      shippingMethod: batchShipping
    });
    seenInvoiceKeys.set(key, (seenInvoiceKeys.get(key) || 0) + 1);
  }

  let exactMatches = 0;
  let strongMatches = 0;
  let possibleMatches = 0;
  let newProducts = 0;
  let needsReviewCount = 0;
  let duplicateCount = 0;
  let selectedCount = 0;

  const evaluated = rows.map((r) => {
    const baseReasons = r.reviewReasons.filter(
      (msg) =>
        msg !== 'Product name is required' &&
        msg !== 'Valid unit price is required' &&
        msg !== 'Select category' &&
        !msg.startsWith('Multiple possible') &&
        !msg.startsWith('Ambiguous NAJI') &&
        !msg.startsWith('Possible NAJI')
    );

    const targetName = r.editedName.trim();
    const rowCompany = (r.companyName !== undefined ? r.companyName : batchCompany).trim();
    const unitNum = parseFloat(r.unitPriceInput);
    const hasValidPrice = Number.isFinite(unitNum) && unitNum > 0;
    const hasValidCat = Boolean(r.cat.trim());
    const hasUnreadableName = !targetName || targetName === '(Unreadable Item)';

    const reasons: string[] = [];
    if (hasUnreadableName) reasons.push('Product name is required');
    if (!hasValidPrice) reasons.push('Valid unit price is required');
    if (!hasValidCat) reasons.push('Select category');

    for (const prev of baseReasons) {
      if (prev === 'Unit price missing or unreadable' && hasValidPrice) continue;
      if (prev === 'Unreadable product name on invoice row' && !hasUnreadableName) continue;
      if (!reasons.includes(prev)) reasons.push(prev);
    }

    const dupKey = getPartCompositeKey({
      name: targetName || r.originalName,
      companyName: rowCompany,
      shippingMethod: batchShipping
    });
    const isDupDraft = Boolean(targetName && existingDraftKeys.has(dupKey));
    const isDupInvoice = Boolean(targetName && (seenInvoiceKeys.get(dupKey) || 0) > 1);
    const isDuplicateDraft = isDupDraft || isDupInvoice;
    const duplicateNotice = isDupDraft
      ? 'Already in unsaved Bulk Entry draft'
      : isDupInvoice
      ? 'Duplicate item within scanned invoice'
      : null;
    if (isDuplicateDraft) duplicateCount += 1;

    let differentCompanyOrShipmentNotice = r.differentCompanyOrShipmentNotice;
    let sameCompositeAsMatched = false;
    if (r.matchedPart) {
      const matchedCompNorm = normalizeProductKey(r.matchedPart.companyName || '');
      const rowCompNorm = normalizeProductKey(rowCompany);
      const differsByCompOrShip =
        matchedCompNorm !== rowCompNorm || r.matchedPart.shippingMethod !== batchShipping;
      sameCompositeAsMatched = !differsByCompOrShip;
      differentCompanyOrShipmentNotice = differsByCompOrShip
        ? `Catalog item belongs to ${r.matchedPart.companyName || 'Another Supplier'} (${r.matchedPart.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}) — importing creates a separate SKU without overwriting.`
        : null;
    }

    const effectiveSkuId = r.idManuallyEdited
      ? (r.skuId || '')
      : sameCompositeAsMatched
      ? (r.matchedPart?.id || '')
      : '';

    let status: InvoiceMatchStatus;
    if (hasUnreadableName || !hasValidPrice || !hasValidCat || reasons.length > 0) {
      status = 'needs_review';
      needsReviewCount += 1;
    } else if (r.matchConfidence === 'possible' && !r.confirmedByUser) {
      // Mark ambiguous/uncertain products explicitly as Needs Review without forcing a guess
      status = 'needs_review';
      if (!reasons.some((x) => x.startsWith('Ambiguous') || x.startsWith('Possible'))) {
        reasons.push('Ambiguous NAJI match — confirm catalog item or keep as new');
      }
      needsReviewCount += 1;
    } else if (r.matchedPart && r.matchConfidence === 'exact') {
      status = 'exact';
      exactMatches += 1;
    } else if (r.matchedPart && r.matchConfidence === 'strong') {
      status = 'strong';
      strongMatches += 1;
    } else {
      status = 'new';
      newProducts += 1;
    }

    if (r.selected) selectedCount += 1;

    return {
      ...r,
      companyName: rowCompany,
      skuId: effectiveSkuId,
      differentCompanyOrShipmentNotice,
      status,
      isDuplicateDraft,
      duplicateNotice,
      reviewReasons: reasons
    };
  });

  return {
    rows: evaluated,
    summary: {
      totalExtracted: rows.length,
      exactMatches,
      strongMatches,
      matchedCount: exactMatches + strongMatches,
      possibleMatches,
      newProducts,
      needsReviewCount,
      unresolvedCount: possibleMatches + needsReviewCount,
      selectedCount,
      duplicateCount
    }
  };
}

/**
 * Builds ReviewedInvoiceRow[] from simplified AI-extracted rows against NAJI HASSAN catalog.
 * Auto-selects ONLY unambiguous Exact / Strong / clear New Product rows with valid prices.
 * Marks Ambiguous & Missing fields as Needs Review and leaves them unselected until confirmed.
 */
export function buildReviewedInvoiceRows(
  extractedLines: ExtractedInvoiceLine[],
  parts: SparePartItem[],
  registeredCategories: string[],
  existingDraftRows: BulkDraftRow[],
  defaults: BulkBatchDefaults,
  expandCategorySearch: boolean = false
): { rows: ReviewedInvoiceRow[]; summary: InvoiceReviewSummary } {
  const initialRows: ReviewedInvoiceRow[] = extractedLines.map((line, idx) => {
    const match = matchExtractedLineToCatalog(
      line,
      parts,
      registeredCategories,
      defaults.companyName,
      defaults.shippingMethod,
      defaults.category,
      expandCategorySearch
    );

    const editedName = match.matchedPart
      ? match.matchedPart.name
      : buildSuggestedCleanName(line.originalName);

    const reviewReasons: string[] = [];
    if (line.aiNeedsReview && line.uncertainReason) {
      reviewReasons.push(line.uncertainReason);
    }

    const hasValidPrice = line.unitPrice !== null && line.unitPrice > 0;
    const isUnambiguous =
      match.matchConfidence === 'exact' ||
      match.matchConfidence === 'strong' ||
      match.matchConfidence === 'new';

    const autoSelected = Boolean(
      isUnambiguous &&
      hasValidPrice &&
      editedName &&
      editedName !== '(Unreadable Item)' &&
      match.suggestedCat.trim() &&
      !line.aiNeedsReview
    );

    const inheritedCompany = (defaults.companyName || match.matchedPart?.companyName || '').trim();
    const sameCompositeAsMatched = Boolean(
      match.matchedPart &&
      normalizeProductKey(match.matchedPart.companyName || '') === normalizeProductKey(inheritedCompany) &&
      match.matchedPart.shippingMethod === defaults.shippingMethod
    );

    return {
      rowId: line.lineId || `inv-row-${idx}-${Date.now()}`,
      rowIndex: line.rowIndex || idx + 1,
      selected: autoSelected,
      sourceFileName: line.sourceFileName,
      originalName: line.originalName,
      editedName,
      matchedPart: match.matchedPart,
      matchCandidates: match.matchCandidates,
      matchConfidence: match.matchConfidence,
      confirmedByUser: isUnambiguous,
      differentCompanyOrShipmentNotice: match.differentCompanyOrShipmentNotice,
      isDuplicateDraft: false,
      duplicateNotice: null,
      cat: match.suggestedCat,
      catCandidates: match.catCandidates,
      companyName: inheritedCompany,
      skuId: sameCompositeAsMatched ? (match.matchedPart?.id || '') : '',
      idManuallyEdited: false,
      unitPriceInput: hasValidPrice ? String(line.unitPrice) : '',
      status: match.matchConfidence === 'possible' ? 'needs_review' : match.matchConfidence,
      reviewReasons
    };
  });

  return evaluateReviewedInvoiceRows(
    initialRows,
    existingDraftRows,
    defaults.companyName,
    defaults.shippingMethod
  );
}

/**
 * Converts confirmed ReviewedInvoiceRow[] into BulkDraftRow[] for Bulk Product Entry:
 * - AED -> Origin 'Dubai', populates Dirham (dInput), clears Yuan, calculates landed USD+
 * - RMB -> Origin 'China', populates Yuan (yuanInput), clears Dirham, calculates landed USD+
 * - USD -> Supplier USD cost mapped directly into landed USD+ (supplierUsd + cargoExpense) WITHOUT converting USD to AED/RMB
 * - Preserves existing Sales Price from NAJI HASSAN catalog for matched products
 * - Inherits Common Batch Settings & per-row Company/ID edits while using 3-field identity matching
 */
export function buildBulkDraftRowsFromInvoice(
  reviewedRows: ReviewedInvoiceRow[],
  selectedCurrency: InvoiceCurrency,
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
    const cleanCat = item.cat.trim();

    if (!cleanName || cleanName === '(Unreadable Item)' || !Number.isFinite(priceNum) || priceNum <= 0 || !cleanCat) {
      skippedCount += 1;
      continue;
    }

    const rowCompany = (item.companyName !== undefined ? item.companyName : defaults.companyName).trim();
    const companyOverridden =
      normalizeProductKey(rowCompany) !== normalizeProductKey(defaults.companyName || '');

    const key = getPartCompositeKey({
      name: cleanName,
      companyName: rowCompany,
      shippingMethod: defaults.shippingMethod
    });
    if (seenKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    seenKeys.add(key);

    const companyDetectedOrigin =
      selectedCurrency === 'USD' ? detectOriginFromCompany(pricingCtx.companies, rowCompany) : null;
    const rowOrigin: 'Dubai' | 'China' =
      selectedCurrency === 'RMB'
        ? 'China'
        : selectedCurrency === 'AED'
        ? 'Dubai'
        : companyDetectedOrigin || defaults.origin || 'Dubai';
    const originOverridden = rowOrigin !== defaults.origin;

    const cleanManualSku = item.idManuallyEdited && item.skuId.trim() ? item.skuId.trim() : '';

    let draft = createEmptyBulkDraftRow(defaults, {
      name: cleanName,
      skuId: cleanManualSku,
      idManuallyEdited: Boolean(cleanManualSku),
      cat: cleanCat,
      catSource: item.matchedPart ? 'catalog' : 'auto',
      companyName: rowCompany,
      shippingMethod: defaults.shippingMethod,
      origin: rowOrigin,
      dateAdded: defaults.dateAdded,
      overrides: {
        cat: true,
        companyName: companyOverridden,
        origin: originOverridden,
        d: selectedCurrency === 'AED',
        yuan: selectedCurrency === 'RMB',
        usd: selectedCurrency === 'USD'
      }
    });

    if (selectedCurrency === 'USD') {
      const cargoExp = getCargoRateForShipping(
        defaults.shippingMethod,
        pricingCtx.airCargoRate,
        pricingCtx.seaCargoRate
      );
      const landedUsd = Number((priceNum + cargoExp).toFixed(2));
      draft.dInput = '';
      draft.yuanInput = '';
      draft.expenseInput = String(cargoExp);
      draft = recalculateBulkRowFields(draft, 'usd', String(landedUsd), pricingCtx);
    } else {
      draft = recalculateBulkRowFields(
        draft,
        selectedCurrency === 'RMB' ? 'yuan' : 'd',
        String(priceNum),
        pricingCtx
      );
    }

    // Preserve existing Sales Price from NAJI HASSAN catalog for correctly matched products
    const hasPreservedNajiSales = Boolean(
      item.matchedPart &&
      item.matchedPart.salesPrice > 0 &&
      (item.matchConfidence === 'exact' || item.matchConfidence === 'strong' || item.confirmedByUser)
    );
    if (hasPreservedNajiSales && item.matchedPart) {
      draft.salesPriceInput = String(item.matchedPart.salesPrice);
      draft.salesPriceManual = true;
      draft.najiSalesRestored = true;
    }

    // Ensure scanned supplier unit price & per-row overrides remain locked against Bulk Price Settings defaults
    draft = {
      ...draft,
      overrides: {
        ...(draft.overrides || {}),
        cat: true,
        companyName: companyOverridden,
        origin: originOverridden,
        d: selectedCurrency === 'AED',
        yuan: selectedCurrency === 'RMB',
        usd: selectedCurrency === 'USD',
        ...(hasPreservedNajiSales ? { salesPrice: true } : {})
      }
    };

    importedRows.push(draft);
  }

  return { importedRows, skippedCount };
}
