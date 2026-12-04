import { SparePartItem, CompareItem, CompatItem, PhotoItem, RegisteredCompany, PriceChangeRecord, generateSmartPartId, dedupeSpareParts } from '../data/initialData';
import { buildAppsScriptCode, DEFAULT_SPREADSHEET_ID, DEFAULT_WEB_APP_URL } from './appsScriptTemplate';

export { DEFAULT_SPREADSHEET_ID, DEFAULT_WEB_APP_URL };

export type ConnectionState = 'connected' | 'connecting' | 'synchronizing' | 'offline' | 'error';

export interface SheetSyncResult {
  success: boolean;
  message: string;
  partsCount: number;
  photosCount?: number;
  compatCount?: number;
  compareCount?: number;
  syncedAt: string;
  source: string;
  sheetsFound?: string[];
}

export interface PendingSyncOperation {
  id: string;
  requestId: string;
  action: string;
  label: string;
  payload: Record<string, unknown>;
  overrideUrl?: string;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface SyncLogEntry {
  timestamp: string;
  source: string;
  action: string;
  status: string;
  summary: string;
  conflictsCount: number;
  details?: string;
}

export interface ConflictRecord {
  id: string;
  itemType: 'product' | 'company' | 'settings';
  key: string;
  label: string;
  localSummary: string;
  sheetSummary: string;
  resolution: 'sheet_wins';
  detectedAt: string;
}

export interface QuizHistoryRecord {
  id: string;
  timestamp: string;
  mode: string;
  categories: string;
  questionCount: number;
  score: number;
  total: number;
  accuracy: number;
  maxStreak: number;
  durationSec: number;
  summary?: string;
}

export interface QuizProgressRecord {
  id: string;
  timestamp: string;
  mode: string;
  categories: string;
  totalQuestions: number;
  currentIndex: number;
  score: number;
  streak: number;
  snapshotsJson: string;
  stateJson: string;
}

export interface SheetSettingsMap {
  yuan_rate?: string;
  air_cargo_rate?: string;
  sea_cargo_rate?: string;
  expense_rate?: string;
  sync_interval_sec?: string;
  [k: string]: string | undefined;
}

export interface StoredDatabaseState {
  spreadsheetId?: string;
  sheetUrl: string;
  webAppUrl?: string;
  lastSyncedAt: string | null;
  syncIntervalSec?: number;
  customParts: SparePartItem[];
  liveCompareItems: CompareItem[];
  liveCompatItems: CompatItem[];
  defaultExpense: number;
  defaultMarkupPercent: number;
  isFormattedEmpty?: boolean;
}

export interface CompleteSuiteBackupPayload {
  parts: SparePartItem[];
  companies?: RegisteredCompany[];
  priceChanges?: PriceChangeRecord[];
  photos?: PhotoItem[];
  compat?: CompatItem[];
}

export interface CompleteSuiteRestoreResult {
  success: boolean;
  message: string;
  parts: SparePartItem[];
  archivedParts?: SparePartItem[];
  companies: RegisteredCompany[];
  priceChanges: PriceChangeRecord[];
  photos: PhotoItem[];
  compat: CompatItem[];
  settings?: SheetSettingsMap;
  quizHistory?: QuizHistoryRecord[];
  quizProgress?: QuizProgressRecord | null;
  syncLogs?: SyncLogEntry[];
  spreadsheetId?: string;
  spreadsheetName?: string;
  spreadsheetUrl?: string;
  partsCount: number;
  archivedCount?: number;
  companiesCount: number;
  priceChangesCount: number;
  photosCount: number;
  compatCount: number;
  timestamp: string;
}

const STORAGE_KEY_DB = 'spareparts_db_config_v3';
const STORAGE_KEY_CUSTOM_PARTS = 'spareparts_custom_items_v3';
const STORAGE_KEY_PENDING_QUEUE = 'spareparts_pending_queue_v1';

function normalizeShippingForClient(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'sea' || lower === 'by sea') return 'sea';
  if (lower === 'air' || lower === 'by air') return 'air';
  return s;
}

function formatShippingForSheet(shippingMethod?: string): string {
  const s = String(shippingMethod ?? '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'sea' || lower === 'by sea') return 'By Sea';
  if (lower === 'air' || lower === 'by air') return 'By Air';
  return s;
}

function normalizeOriginForClient(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'china') return 'China';
  if (lower === 'dubai') return 'Dubai';
  return s;
}

const CLIENT_PROXY_ACTION_TIMEOUT_MS = 95_000;
const CLIENT_QUICK_CHECK_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number = CLIENT_QUICK_CHECK_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class GoogleSheetsService {
  // Stored strictly in JS runtime memory — never written to localStorage/sessionStorage
  private static authToken: string | null = null;
  private static authRequiredListeners = new Set<(info: { setupRequired: boolean; reason?: string }) => void>();
  private static retryQueuePromise: Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    remaining: number;
    lastError?: string;
  }> | null = null;

  public static setAuthToken(token: string | null) {
    this.authToken = token && token.trim() ? token.trim() : null;
  }

  public static hasAuthToken(): boolean {
    return Boolean(this.authToken);
  }

  public static getAuthToken(): string | null {
    return this.authToken;
  }

  public static onAuthRequired(cb: (info: { setupRequired: boolean; reason?: string }) => void): () => void {
    this.authRequiredListeners.add(cb);
    return () => {
      this.authRequiredListeners.delete(cb);
    };
  }

  private static notifyAuthRequired(setupRequired: boolean, reason?: string) {
    this.authRequiredListeners.forEach(cb => {
      try {
        cb({ setupRequired, reason });
      } catch {
        // ignore listener failure
      }
    });
  }

  public static async getAuthStatus(): Promise<{
    authenticated: boolean;
    setupRequired: boolean;
    mode: string;
  }> {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.authToken) {
        headers['Authorization'] = `Bearer ${this.authToken}`;
      }
      const res = await fetchWithTimeout('/api/auth/status', { headers }, CLIENT_QUICK_CHECK_TIMEOUT_MS);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        return { authenticated: false, setupRequired: false, mode: 'unreachable' };
      }
      return {
        authenticated: Boolean(json.authenticated),
        setupRequired: Boolean(json.setupRequired),
        mode: String(json.mode || 'unknown'),
      };
    } catch {
      return { authenticated: false, setupRequired: false, mode: 'unreachable' };
    }
  }

  public static async setupProxyPasscode(passcode: string): Promise<{
    success: boolean;
    message: string;
    token?: string;
    expiresAt?: string;
  }> {
    try {
      const res = await fetchWithTimeout('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ passcode }),
      }, CLIENT_QUICK_CHECK_TIMEOUT_MS);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || !json.success || !json.token) {
        return {
          success: false,
          message: json?.message || `Setup failed (HTTP ${res.status})`,
        };
      }
      this.setAuthToken(json.token);
      return {
        success: true,
        message: json.message || 'Passcode configured and proxy unlocked.',
        token: json.token,
        expiresAt: json.expiresAt,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.name === 'AbortError' ? 'Passcode setup request timed out. Please try again.' : (err?.message || 'Network error configuring passcode.'),
      };
    }
  }

  public static async loginProxy(passcode: string): Promise<{
    success: boolean;
    message: string;
    token?: string;
    expiresAt?: string;
    setupRequired?: boolean;
  }> {
    try {
      const res = await fetchWithTimeout('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ passcode }),
      }, CLIENT_QUICK_CHECK_TIMEOUT_MS);
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || !json.success || !json.token) {
        return {
          success: false,
          message: json?.message || `Sign in failed (HTTP ${res.status})`,
          setupRequired: Boolean(json?.setupRequired),
        };
      }
      this.setAuthToken(json.token);
      return {
        success: true,
        message: json.message || 'Proxy session unlocked.',
        token: json.token,
        expiresAt: json.expiresAt,
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.name === 'AbortError' ? 'Login request timed out. Please try again.' : (err?.message || 'Network error unlocking proxy.'),
      };
    }
  }

  public static async logoutProxy(): Promise<void> {
    const token = this.authToken;
    this.authToken = null;
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      // already cleared local in-memory token
    }
  }

  public static getSavedConfig(): StoredDatabaseState {
    const fallbackUrl = DEFAULT_WEB_APP_URL;
    try {
      const raw = localStorage.getItem(STORAGE_KEY_DB);
      if (raw) {
        const parsed: StoredDatabaseState = JSON.parse(raw);
        if (!parsed.spreadsheetId) {
          parsed.spreadsheetId = DEFAULT_SPREADSHEET_ID;
        }
        if (!parsed.sheetUrl && !parsed.webAppUrl) {
          parsed.sheetUrl = fallbackUrl;
          parsed.webAppUrl = fallbackUrl;
        } else if (!parsed.webAppUrl && parsed.sheetUrl && parsed.sheetUrl.includes('/exec')) {
          parsed.webAppUrl = parsed.sheetUrl;
        } else if (!parsed.sheetUrl && parsed.webAppUrl) {
          parsed.sheetUrl = parsed.webAppUrl;
        }
        if (parsed.syncIntervalSec === undefined) {
          parsed.syncIntervalSec = 60;
        }
        // Auto-upgrade legacy broken ID if stored
        if (parsed.spreadsheetId === '1zNmNffLiaPrgWVzwLgn52pEV2HsagMVtGeQEthIpmow') {
          parsed.spreadsheetId = DEFAULT_SPREADSHEET_ID;
        }
        return parsed;
      }
    } catch {
      // fallback
    }
    return {
      spreadsheetId: DEFAULT_SPREADSHEET_ID,
      sheetUrl: fallbackUrl,
      webAppUrl: fallbackUrl,
      lastSyncedAt: null,
      syncIntervalSec: 60,
      customParts: [],
      liveCompareItems: [],
      liveCompatItems: [],
      defaultExpense: 0,
      defaultMarkupPercent: 0,
      isFormattedEmpty: false
    };
  }

  public static isFormattedEmpty(): boolean {
    const config = this.getSavedConfig();
    return Boolean(config.isFormattedEmpty);
  }

  public static formatAllData() {
    this.saveCustomParts([]);
    this.saveConfig({
      sheetUrl: '',
      lastSyncedAt: null,
      customParts: [],
      liveCompareItems: [],
      liveCompatItems: [],
      isFormattedEmpty: true
    });
  }

  public static restoreDefaultData() {
    this.saveCustomParts([]);
    this.saveConfig({
      sheetUrl: '',
      lastSyncedAt: null,
      customParts: [],
      liveCompareItems: [],
      liveCompatItems: [],
      isFormattedEmpty: false
    });
  }

  public static saveConfig(state: Partial<StoredDatabaseState>) {
    try {
      const current = this.getSavedConfig();
      const updated = { ...current, ...state };
      localStorage.setItem(STORAGE_KEY_DB, JSON.stringify(updated));
    } catch (e) {
      console.error('Failed to save DB config', e);
    }
  }

  public static getCustomParts(): SparePartItem[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_PARTS);
      if (raw) {
        return JSON.parse(raw);
      }
    } catch {
      // fallback
    }
    return [];
  }

  public static saveCustomParts(items: SparePartItem[]) {
    try {
      localStorage.setItem(STORAGE_KEY_CUSTOM_PARTS, JSON.stringify(items));
      if (items.length > 0) {
        this.saveConfig({ isFormattedEmpty: false });
      }
    } catch (e) {
      console.error('Failed to save custom parts', e);
    }
  }

  /**
   * Parses CSV string into array of rows
   */
  public static parseCSV(text: string): string[][] {
    const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
    const result: string[][] = [];

    for (const line of lines) {
      const row: string[] = [];
      let inQuotes = false;
      let curVal = '';

      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"' || char === "'") {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          row.push(curVal.trim().replace(/^["']|["']$/g, ''));
          curVal = '';
        } else {
          curVal += char;
        }
      }
      row.push(curVal.trim().replace(/^["']|["']$/g, ''));
      result.push(row);
    }
    return result;
  }

  /**
   * Intelligently parses tabular rows (CSV/TSV from Google Sheets)
   * into SparePartItem[] matching the exact Google Sheet format:
   * Col A: Product Name
   * Col B: Category (Brand _Part Type)
   * Col C: Price D
   * Col D: Yuan ¥
   * Col E: USD+
   * Col F: Sales $
   */
  public static parseRowsToParts(rows: string[][]): {
    parts: SparePartItem[];
    compareItems: CompareItem[];
  } {
    const parts: SparePartItem[] = [];
    const compareItems: CompareItem[] = [];
    if (!rows || rows.length < 2) return { parts, compareItems };

    const rawHeaders = rows[0].map(h => (h || '').trim().toLowerCase());

    const idIdx = rawHeaders.findIndex(h => h === 'id' || h === 'sku' || h === 'product id' || h.includes('part id') || h === 'sku / id');
    const nameIdx = rawHeaders.findIndex(h => (h.includes('name') || h.includes('product') || h.includes('model') || h.includes('item')) && h !== 'id' && h !== 'product id' && h !== 'part id');
    const catIdx = rawHeaders.findIndex(h => h.includes('category') || h.includes('brand') || h.includes('part type') || h.includes('cat'));
    const dIdx = rawHeaders.findIndex(h => h === 'price d' || h === 'dirham' || h === 'd' || h.includes('price d') || h.includes('dirham') || (h.includes('price') && !h.includes('sale')));
    const yuanIdx = rawHeaders.findIndex(h => h.includes('yuan') || h.includes('¥') || h.includes('rmb') || h.includes('cny'));
    const usdIdx = rawHeaders.findIndex(h => h.includes('usd+') || h.includes('usd +') || h.includes('cost') || (h.includes('usd') && !h.includes('sales')));
    const salesIdx = rawHeaders.findIndex(h => h.includes('sales') || h.includes('sale') || h.includes('retail') || h.includes('selling'));
    const expIdx = rawHeaders.findIndex(h => h.includes('exp') || h.includes('shipping fee'));
    const compIdx = rawHeaders.findIndex(h => h.includes('company') || h.includes('supplier') || h.includes('vendor'));
    const shipIdx = rawHeaders.findIndex(h => h.includes('ship') || h.includes('cargo') || h.includes('air') || h.includes('sea'));
    const originIdx = rawHeaders.findIndex(h => h.includes('origin') || h.includes('from') || h.includes('dubai') || h.includes('china'));
    const dateIdx = rawHeaders.findIndex(h => h.includes('date') || h.includes('added') || h.includes('time') || h.includes('purchase') || h.includes('created'));
    const urlIdx = rawHeaders.findIndex(h => h.includes('url') || h.includes('photo') || h.includes('image'));

    const hasExplicitId = idIdx >= 0 || (rawHeaders.length >= 10 && rawHeaders[0] === 'id');
    const safeNameIdx = nameIdx >= 0 ? nameIdx : (hasExplicitId ? 1 : 0);
    const safeCatIdx = catIdx >= 0 ? catIdx : (hasExplicitId ? 2 : 1);
    const safeDIdx = dIdx >= 0 ? dIdx : (hasExplicitId ? 3 : 2);
    const safeYuanIdx = yuanIdx >= 0 ? yuanIdx : (hasExplicitId ? 4 : 3);
    const safeUsdIdx = usdIdx >= 0 ? usdIdx : (hasExplicitId ? 5 : 4);
    const safeSalesIdx = salesIdx >= 0 ? salesIdx : (hasExplicitId ? 6 : 5);
    const safeCompIdx = compIdx >= 0 ? compIdx : (hasExplicitId ? 7 : 6);
    const safeShipIdx = shipIdx >= 0 ? shipIdx : (hasExplicitId ? 8 : 7);
    const safeOriginIdx = originIdx >= 0 ? originIdx : (hasExplicitId ? 9 : 8);
    const safeDateIdx = dateIdx >= 0 ? dateIdx : (hasExplicitId ? 10 : 9);

    const todayStr = new Date().toISOString().split('T')[0];

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.length === 0) continue;
      const name = (row[safeNameIdx] || '').trim();
      if (!name || name.toLowerCase() === 'product name') continue;

      const rawId = (idIdx >= 0 && row[idIdx]) ? String(row[idIdx]).trim() : (hasExplicitId && row[0] ? String(row[0]).trim() : '');

      const cat = (row[safeCatIdx] || 'General Spare Parts').trim();
      const rawD = String(row[safeDIdx] || '0').replace(/[^0-9.]/g, '');
      const d = parseFloat(rawD) || 0;
      const exp = expIdx >= 0 ? (parseFloat(String(row[expIdx]).replace(/[^0-9.]/g, '')) || 0) : 0;
      const pricing = calculatePricing(d, exp);

      const rawUsd = safeUsdIdx >= 0 && row[safeUsdIdx] ? parseFloat(String(row[safeUsdIdx]).replace(/[^0-9.]/g, '')) : NaN;
      const rawYuan = safeYuanIdx >= 0 && row[safeYuanIdx] ? parseFloat(String(row[safeYuanIdx]).replace(/[^0-9.]/g, '')) : NaN;
      const rawSales = safeSalesIdx >= 0 && row[safeSalesIdx] ? parseFloat(String(row[safeSalesIdx]).replace(/[^0-9.]/g, '')) : NaN;

      const usd = !isNaN(rawUsd) && rawUsd > 0 ? rawUsd : pricing.costUsd;
      const yuan = !isNaN(rawYuan) && rawYuan > 0 ? rawYuan : pricing.yuan;
      const salesPrice = !isNaN(rawSales) && rawSales > 0 ? rawSales : usd;

      const rawComp = safeCompIdx >= 0 && row[safeCompIdx] ? row[safeCompIdx].trim() : '';
      const rawShip = safeShipIdx >= 0 && row[safeShipIdx] ? String(row[safeShipIdx]).trim() : '';
      const rawOrigin = safeOriginIdx >= 0 && row[safeOriginIdx] ? String(row[safeOriginIdx]).trim() : '';
      const rawDate = safeDateIdx >= 0 && row[safeDateIdx] ? String(row[safeDateIdx]).trim() : '';

      const companyName = rawComp;
      const shippingMethod = normalizeShippingForClient(rawShip);
      const origin = normalizeOriginForClient(rawOrigin);
      const purchaseDate = rawDate || todayStr;

      const finalId = rawId || `DX-${String(r).padStart(6, '0')}`;

      parts.push({
        id: finalId,
        cat: cat || 'General Spare Parts',
        name,
        d,
        usd,
        yuan,
        salesPrice,
        salesPriceD: Number((salesPrice * 3.67).toFixed(1)),
        expense: exp,
        companyName,
        shippingMethod,
        origin,
        purchaseDate
      });

      if (urlIdx >= 0 && row[urlIdx]) {
        compareItems.push({
          img: `row-img-${r}`,
          name,
          brand: cat,
          url: row[urlIdx].trim()
        });
      }
    }

    return { parts, compareItems };
  }

  /**
   * Format Google Sheet URL to direct CSV endpoint
   */
  public static formatSheetUrl(inputUrl: string): string {
    const url = inputUrl.trim();
    if (!url) return '';

    if (url.includes('/exec') || url.includes('output=csv') || url.includes('format=csv')) {
      return url;
    }

    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (match && match[1]) {
      const sheetId = match[1];
      const gidMatch = url.match(/[#&?]gid=([0-9]+)/);
      const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : '';
      return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;
    }

    return url;
  }

  /**
   * Sync from Google Sheet or Apps Script JSON endpoint
   * Handles multi-category sheets, 2D arrays, objects, Photos tab, and Compatible LCDs tab!
   */
  public static async syncFromSheet(rawUrl: string): Promise<{
    result: SheetSyncResult;
    parts: SparePartItem[];
    photos: PhotoItem[];
    compat: CompatItem[];
    compareItems: CompareItem[];
  }> {
    // Route /exec Web App endpoints through the authenticated Express proxy instead of direct unauthenticated fetches
    if (this.isWebAppUrl(rawUrl)) {
      const suite = await this.restoreCompleteSuite(rawUrl, 'get_all_data');
      const timestamp = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
      const result: SheetSyncResult = {
        success: true,
        message: suite.message,
        partsCount: suite.parts.length,
        photosCount: suite.photos.length,
        compatCount: suite.compat.length,
        compareCount: 0,
        syncedAt: timestamp,
        source: rawUrl
      };
      this.saveConfig({
        sheetUrl: rawUrl,
        webAppUrl: rawUrl,
        lastSyncedAt: timestamp
      });
      return {
        result,
        parts: suite.parts,
        photos: suite.photos,
        compat: suite.compat,
        compareItems: []
      };
    }

    let text = '';
    let contentType = '';
    let activeUrl = this.formatSheetUrl(rawUrl);

    const match = rawUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (match && match[1] && !rawUrl.includes('/exec')) {
      const sheetId = match[1];
      try {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=ALL+PRODUCT`;
        activeUrl = gvizUrl;
        const gvizRes = await fetch(gvizUrl, { cache: 'no-cache' });
        if (gvizRes.ok) {
          const gvizText = await gvizRes.text();
          if (gvizText && gvizText.length > 30 && !gvizText.includes('<!DOCTYPE html>')) {
            text = gvizText;
            contentType = 'text/csv';
          }
        }
      } catch (e) {
        console.warn('GViz ALL PRODUCT fetch notice:', e);
      }
    }

    if (!text) {
      if (!activeUrl) {
        activeUrl = this.formatSheetUrl(rawUrl);
      }
      if (!activeUrl) {
        throw new Error("Please enter a valid Google Sheet or Apps Script Web App URL.");
      }

      const res = await fetch(activeUrl, {
        method: 'GET',
        headers: {
          'Accept': 'application/json, text/csv, text/plain, */*'
        },
        cache: 'no-cache'
      });

      if (!res.ok) {
        throw new Error(`Google Sheets responded with HTTP ${res.status}. Please make sure the sheet is shared as "Anyone with the link can view" or Apps Script is deployed as "Anyone".`);
      }

      contentType = res.headers.get('content-type') || '';
      text = await res.text();
    }

    const parts: SparePartItem[] = [];
    const photos: PhotoItem[] = [];
    const compat: CompatItem[] = [];
    const compareItems: CompareItem[] = [];
    let sheetsFound: string[] = [];

    if (contentType.includes('application/json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
      try {
        const data = JSON.parse(text);

        if (data && typeof data === 'object' && !Array.isArray(data) && (data.parts || data.items || data.photos || data.compat)) {
          if (Array.isArray(data.sheetsFound)) {
            sheetsFound = data.sheetsFound;
          }

          const rawPartsList = Array.isArray(data.parts) ? data.parts : (Array.isArray(data.items) ? data.items : []);
          rawPartsList.forEach((item: any, index: number) => {
            let name = '';
            let cat = 'General Spare Parts';
            let d = 0;
            let yuan: number | undefined;
            let usd: number | undefined;
            let salesPrice: number | undefined;
            let expense = 0;

            if (Array.isArray(item)) {
              name = String(item[0] || '').trim();
              cat = String(item[1] || 'General Spare Parts').trim();
              d = parseFloat(String(item[2] || '0').replace(/[^0-9.]/g, '')) || 0;
              yuan = item[3] ? parseFloat(String(item[3]).replace(/[^0-9.]/g, '')) : undefined;
              usd = item[4] ? parseFloat(String(item[4]).replace(/[^0-9.]/g, '')) : undefined;
              salesPrice = item[5] ? parseFloat(String(item[5]).replace(/[^0-9.]/g, '')) : undefined;
            } else if (item && typeof item === 'object') {
              name = String(item.name || item.product || item.model || '').trim();
              cat = String(item.cat || item.category || 'General Spare Parts').trim();
              d = Number(item.d ?? item.priceD ?? item.price_d ?? item.dirham ?? 0);
              yuan = item.yuan !== undefined ? Number(item.yuan) : undefined;
              usd = item.usd !== undefined ? Number(item.usd) : undefined;
              salesPrice = item.salesPrice !== undefined ? Number(item.salesPrice) : undefined;
              expense = Number(item.expense ?? 0);
            }

            if (name && name.toLowerCase() !== 'product name') {
              const pricing = calculatePricing(d, expense);
              const finalUsd = usd !== undefined && usd > 0 ? usd : pricing.costUsd;
              const finalYuan = yuan !== undefined && yuan > 0 ? yuan : pricing.yuan;
              const finalSalesPrice = salesPrice !== undefined && salesPrice > 0 ? salesPrice : finalUsd;

              parts.push({
                id: `sheet-${index}-${Date.now()}`,
                cat: cat || 'General Spare Parts',
                name,
                d,
                usd: finalUsd,
                yuan: finalYuan,
                salesPrice: finalSalesPrice,
                salesPriceD: Number((finalSalesPrice * 3.67).toFixed(1)),
                expense
              });
            }
          });

          if (Array.isArray(data.photos)) {
            data.photos.forEach((ph: any, pIdx: number) => {
              if (Array.isArray(ph)) {
                const name = String(ph[0] || '').trim();
                const url = String(ph[1] || '').trim();
                const description = String(ph[2] || '').trim();
                const brand = String(ph[3] || '').trim();
                const createdAt = String(ph[4] || new Date().toISOString().split('T')[0]).trim();
                if (name && name.toLowerCase() !== 'photo name') {
                  photos.push({
                    id: `sheet-photo-${pIdx}-${Date.now()}`,
                    name,
                    url,
                    description,
                    brand,
                    createdAt
                  });
                }
              } else if (ph && typeof ph === 'object') {
                const name = String(ph.name || '').trim();
                if (name && name.toLowerCase() !== 'photo name') {
                  photos.push({
                    id: `sheet-photo-${pIdx}-${Date.now()}`,
                    name,
                    url: String(ph.url || ph.link || '').trim(),
                    description: String(ph.description || '').trim(),
                    brand: String(ph.brand || ph.category || '').trim(),
                    createdAt: String(ph.createdAt || new Date().toISOString().split('T')[0]).trim()
                  });
                }
              }
            });
          }

          if (Array.isArray(data.compat)) {
            data.compat.forEach((c: any, cIdx: number) => {
              if (Array.isArray(c)) {
                const lcd = String(c[0] || '').trim();
                const fits = String(c[1] || '').trim();
                const note = String(c[2] || '').trim();
                if (lcd && lcd.toLowerCase() !== 'main model' && lcd.toLowerCase() !== 'lcd') {
                  compat.push({
                    id: `sheet-compat-${cIdx}-${Date.now()}`,
                    lcd,
                    fits,
                    note
                  });
                }
              } else if (c && typeof c === 'object') {
                const lcd = String(c.lcd || c.mainModel || '').trim();
                if (lcd && lcd.toLowerCase() !== 'main model' && lcd.toLowerCase() !== 'lcd') {
                  compat.push({
                    id: `sheet-compat-${cIdx}-${Date.now()}`,
                    lcd,
                    fits: Array.isArray(c.fits) ? c.fits.join(', ') : String(c.fits || c.compatibleModels || '').trim(),
                    note: String(c.note || '').trim()
                  });
                }
              }
            });
          }
        } else if (Array.isArray(data) && data.length > 0 && Array.isArray(data[0])) {
          const parsed = this.parseRowsToParts(data as string[][]);
          parts.push(...parsed.parts);
          compareItems.push(...parsed.compareItems);
        } else if (Array.isArray(data)) {
          data.forEach((item: any, index: number) => {
            if (Array.isArray(item)) {
              const name = String(item[0] || '').trim();
              const cat = String(item[1] || 'General Spare Parts').trim();
              const d = parseFloat(String(item[2] || '0').replace(/[^0-9.]/g, '')) || 0;
              const yuan = item[3] ? parseFloat(String(item[3]).replace(/[^0-9.]/g, '')) : undefined;
              const usd = item[4] ? parseFloat(String(item[4]).replace(/[^0-9.]/g, '')) : undefined;
              const salesPrice = item[5] ? parseFloat(String(item[5]).replace(/[^0-9.]/g, '')) : undefined;

              if (name && name.toLowerCase() !== 'product name') {
                const pricing = calculatePricing(d, 0);
                const finalUsd = usd !== undefined && usd > 0 ? usd : pricing.costUsd;
                const finalYuan = yuan !== undefined && yuan > 0 ? yuan : pricing.yuan;
                const finalSalesPrice = salesPrice !== undefined && salesPrice > 0 ? salesPrice : finalUsd;

                parts.push({
                  id: `sheet-${index}-${Date.now()}`,
                  cat: cat || 'General Spare Parts',
                  name,
                  d,
                  usd: finalUsd,
                  yuan: finalYuan,
                  salesPrice: finalSalesPrice,
                  salesPriceD: Number((finalSalesPrice * 3.67).toFixed(1)),
                  expense: 0
                });
              }
            } else if (item && typeof item === 'object') {
              if (item.url && item.brand) {
                compareItems.push({
                  img: `live-${index}`,
                  name: String(item.name || '').trim(),
                  brand: String(item.brand || '').trim(),
                  url: String(item.url || '').trim()
                });
              }

              const name = String(item.name || item.product || item.model || '').trim();
              if (name && name.toLowerCase() !== 'product name') {
                const cat = String(item.cat || item.category || 'General Spare Parts').trim();
                const d = Number(item.d ?? item.priceD ?? item.price_d ?? item.dirham ?? 0);
                const expense = Number(item.expense ?? 0);
                const pricing = calculatePricing(d, expense);

                const usd = item.usd !== undefined ? Number(item.usd) : pricing.costUsd;
                const yuan = item.yuan !== undefined ? Number(item.yuan) : pricing.yuan;
                const salesPrice = item.salesPrice !== undefined ? Number(item.salesPrice) : usd;

                parts.push({
                  id: `sheet-${index}-${Date.now()}`,
                  cat,
                  name,
                  d,
                  usd,
                  yuan,
                  salesPrice,
                  salesPriceD: Number((salesPrice * 3.67).toFixed(1)),
                  expense
                });
              }
            }
          });
        }
      } catch (err) {
        throw new Error("Failed to parse JSON response from Google Sheet: " + (err as Error).message);
      }
    } else {
      const rows = this.parseCSV(text);
      if (rows.length < 2) {
        throw new Error("The CSV sheet does not contain enough rows.");
      }
      const parsedData = this.parseRowsToParts(rows);
      parts.push(...parsedData.parts);
      compareItems.push(...parsedData.compareItems);
    }

    const timestamp = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const sheetsMsg = sheetsFound.length > 0 ? ` across ${sheetsFound.length} categories (${sheetsFound.slice(0, 3).join(', ')}...)` : '';
    const extraMsg = (photos.length > 0 || compat.length > 0)
      ? ` + ${photos.length} photos and ${compat.length} compatible LCD sets`
      : '';

    const result: SheetSyncResult = {
      success: true,
      message: `Successfully synchronized ${parts.length} products${sheetsMsg}${extraMsg}!`,
      partsCount: parts.length,
      photosCount: photos.length,
      compatCount: compat.length,
      compareCount: compareItems.length,
      syncedAt: timestamp,
      source: activeUrl || rawUrl,
      sheetsFound
    };

    this.saveConfig({
      sheetUrl: rawUrl,
      lastSyncedAt: timestamp,
      liveCompareItems: compareItems
    });

    return { result, parts, photos, compat, compareItems };
  }

  public static exportToCSV(parts: SparePartItem[]) {
    const headers = [
      'ID',
      'Product Name',
      'Category (Brand _Part Type)',
      'Price D',
      'Yuan ¥',
      'USD+',
      'Sales $',
      'Company',
      'Shipment',
      'Origin',
      'Date Added'
    ];
    const today = new Date().toISOString().split('T')[0];
    const rows = parts.map((p, idx) => [
      `"${(p.id || `DX-${String(idx + 1).padStart(6, '0')}`).replace(/"/g, '""')}"`,
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.cat.replace(/"/g, '""')}"`,
      p.d,
      p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(2)),
      p.usd,
      p.salesPrice,
      `"${(p.companyName || '').replace(/"/g, '""')}"`,
      `"${formatShippingForSheet(p.shippingMethod).replace(/"/g, '""')}"`,
      `"${normalizeOriginForClient(p.origin).replace(/"/g, '""')}"`,
      `"${(p.purchaseDate || today).replace(/"/g, '""')}"`
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `NAJI_HASSAN_ALL_PRODUCT_11_COLUMNS_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  public static exportToMultiTabWorkbook(
    parts: SparePartItem[],
    photos: PhotoItem[] = [],
    compat: CompatItem[] = []
  ) {
    const xmlEscape = (str: any) =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const categoriesMap: { [cat: string]: SparePartItem[] } = {};
    for (const p of parts) {
      const cat = (p.cat || 'General Spare Parts').trim();
      if (!categoriesMap[cat]) categoriesMap[cat] = [];
      categoriesMap[cat].push(p);
    }

    const cleanSheetName = (name: string, usedNames: Set<string>): string => {
      let clean = name.replace(/[:\\?*\[\]\/]/g, ' - ').replace(/\s+/g, ' ').trim();
      if (!clean) clean = 'Sheet';
      if (clean.length > 28) clean = clean.substring(0, 28);
      let candidate = clean;
      let counter = 1;
      while (usedNames.has(candidate.toLowerCase())) {
        candidate = `${clean.substring(0, 25)}_${counter}`;
        counter++;
      }
      usedNames.add(candidate.toLowerCase());
      return candidate;
    };

    const usedNames = new Set<string>();
    let worksheetsXml = '';

    const allProdTabName = cleanSheetName('ALL PRODUCT', usedNames);
    worksheetsXml += `
  <Worksheet ss:Name="${xmlEscape(allProdTabName)}">
    <Table>
      <Row ss:StyleID="HeaderStyle">
        <Cell><Data ss:Type="String">Product Name</Data></Cell>
        <Cell><Data ss:Type="String">Category (Brand _Part Type)</Data></Cell>
        <Cell><Data ss:Type="String">Price D</Data></Cell>
        <Cell><Data ss:Type="String">Yuan ¥</Data></Cell>
        <Cell><Data ss:Type="String">USD+</Data></Cell>
        <Cell><Data ss:Type="String">Sales $</Data></Cell>
      </Row>
      ${parts.map(p => {
        const yuan = p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1));
        return `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(p.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(p.cat)}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.d}</Data></Cell>
        <Cell><Data ss:Type="Number">${yuan}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.usd}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.salesPrice}</Data></Cell>
      </Row>`;
      }).join('')}
    </Table>
  </Worksheet>`;

    const sortedCategories = Object.keys(categoriesMap).sort((a, b) => a.localeCompare(b));
    for (const cat of sortedCategories) {
      const catParts = categoriesMap[cat];
      const tabName = cleanSheetName(cat, usedNames);
      worksheetsXml += `
  <Worksheet ss:Name="${xmlEscape(tabName)}">
    <Table>
      <Row ss:StyleID="HeaderStyle">
        <Cell><Data ss:Type="String">Product Name</Data></Cell>
        <Cell><Data ss:Type="String">Category (Brand _Part Type)</Data></Cell>
        <Cell><Data ss:Type="String">Price D</Data></Cell>
        <Cell><Data ss:Type="String">Yuan ¥</Data></Cell>
        <Cell><Data ss:Type="String">USD+</Data></Cell>
        <Cell><Data ss:Type="String">Sales $</Data></Cell>
      </Row>
      ${catParts.map(p => {
        const yuan = p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1));
        return `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(p.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(p.cat)}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.d}</Data></Cell>
        <Cell><Data ss:Type="Number">${yuan}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.usd}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.salesPrice}</Data></Cell>
      </Row>`;
      }).join('')}
    </Table>
  </Worksheet>`;
    }

    if (photos.length > 0) {
      const photosTabName = cleanSheetName('Photos', usedNames);
      worksheetsXml += `
  <Worksheet ss:Name="${xmlEscape(photosTabName)}">
    <Table>
      <Row ss:StyleID="HeaderStyleEmerald">
        <Cell><Data ss:Type="String">Photo Name</Data></Cell>
        <Cell><Data ss:Type="String">Image URL / Link</Data></Cell>
        <Cell><Data ss:Type="String">Description</Data></Cell>
        <Cell><Data ss:Type="String">Brand / Category</Data></Cell>
        <Cell><Data ss:Type="String">Date Added</Data></Cell>
      </Row>
      ${photos.map(ph => `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(ph.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(ph.url || ph.link || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(ph.description || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(ph.brand || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(ph.createdAt || '')}</Data></Cell>
      </Row>`).join('')}
    </Table>
  </Worksheet>`;
    }

    if (compat.length > 0) {
      const compatTabName = cleanSheetName('Compatible LCDs', usedNames);
      worksheetsXml += `
  <Worksheet ss:Name="${xmlEscape(compatTabName)}">
    <Table>
      <Row ss:StyleID="HeaderStyleAmber">
        <Cell><Data ss:Type="String">Main Model (LCD)</Data></Cell>
        <Cell><Data ss:Type="String">Compatible Models (Fits)</Data></Cell>
        <Cell><Data ss:Type="String">Notes</Data></Cell>
      </Row>
      ${compat.map(c => `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(c.lcd)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.fits)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.note || '')}</Data></Cell>
      </Row>`).join('')}
    </Table>
  </Worksheet>`;
    }

    const xmlWorkbook = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Bottom"/>
   <Borders/>
   <Font ss:FontName="Segoe UI" x:Family="Swiss" ss:Size="10" ss:Color="#000000"/>
   <Interior/>
   <NumberFormat/>
   <Protection/>
  </Style>
  <Style ss:ID="HeaderStyle">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" x:Family="Swiss" ss:Size="11" ss:Color="#38BDF8" ss:Bold="1"/>
   <Interior ss:Color="#0B1324" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="HeaderStyleAmber">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" x:Family="Swiss" ss:Size="11" ss:Color="#F59E0B" ss:Bold="1"/>
   <Interior ss:Color="#0B1324" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="HeaderStyleEmerald">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:FontName="Segoe UI" x:Family="Swiss" ss:Size="11" ss:Color="#34D399" ss:Bold="1"/>
   <Interior ss:Color="#0B1324" ss:Pattern="Solid"/>
  </Style>
 </Styles>
${worksheetsXml}
</Workbook>`;

    const blob = new Blob([xmlWorkbook], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Spare_Parts_MultiTab_Workbook_${new Date().toISOString().slice(0, 10)}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  public static exportCategoryToCSV(parts: SparePartItem[], categoryName: string) {
    const filtered = parts.filter(p => p.cat.toLowerCase().trim() === categoryName.toLowerCase().trim());
    const headers = ['Product Name', 'Category (Brand _Part Type)', 'Price D', 'Yuan ¥', 'USD+', 'Sales $'];
    const rows = filtered.map(p => [
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.cat.replace(/"/g, '""')}"`,
      p.d,
      p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1)),
      p.usd,
      p.salesPrice
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const cleanFileCat = categoryName.replace(/[^a-zA-Z0-9_-]/g, '_');
    link.setAttribute('download', `${cleanFileCat}_Sheet_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  public static async copyCategoryProductsToClipboard(parts: SparePartItem[], categoryName: string): Promise<boolean> {
    try {
      const filtered = parts.filter(p => p.cat.toLowerCase().trim() === categoryName.toLowerCase().trim());
      const headers = ['Product Name', 'Category (Brand _Part Type)', 'Price D', 'Yuan ¥', 'USD+', 'Sales $'];
      const rows = filtered.map(p => [
        p.name,
        p.cat,
        p.d,
        p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1)),
        p.usd,
        p.salesPrice
      ]);
      const tsvContent = [headers.join('\t'), ...rows.map(r => r.join('\t'))].join('\n');
      await navigator.clipboard.writeText(tsvContent);
      return true;
    } catch (e) {
      console.warn('Category clipboard write failed', e);
      return false;
    }
  }

  public static async copyAllProductsToClipboard(parts: SparePartItem[]): Promise<boolean> {
    try {
      const headers = ['Product Name', 'Category (Brand _Part Type)', 'Price D', 'Yuan ¥', 'USD+', 'Sales $'];
      const rows = parts.map(p => [
        p.name,
        p.cat,
        p.d,
        p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1)),
        p.usd,
        p.salesPrice
      ]);
      const tsvContent = [headers.join('\t'), ...rows.map(r => r.join('\t'))].join('\n');
      await navigator.clipboard.writeText(tsvContent);
      return true;
    } catch (e) {
      console.warn('Clipboard write failed', e);
      return false;
    }
  }

  public static download11ColumnTemplate() {
    const headers = ["ID", "Product Name", "Category (Brand _Part Type)", "Price D", "Yuan ¥", "USD+", "Sales $", "Company / Supplier", "Shipment", "Origin", "Date Added"];
    const sampleRows = [
      ["DX0001", "A025", "SAMSUNG / LCD", "18.9", "37.23", "5.15", "5.7", "Royal Company", "By Air", "China", new Date().toISOString().split('T')[0]],
      ["DX0002", "A03 CORE", "SAMSUNG / LCD", "19.2", "37.82", "5.23", "5.7", "Dubai VX", "By Air", "China", new Date().toISOString().split('T')[0]]
    ];
    const csvContent = [headers.join(','), ...sampleRows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Blank_11_Column_Google_Sheet_Template.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  public static download11ColumnCsv(parts: SparePartItem[], filename: string = 'Catalog_11_Columns.csv') {
    const headers = ["ID", "Product Name", "Category (Brand _Part Type)", "Price D", "Yuan ¥", "USD+", "Sales $", "Company / Supplier", "Shipment", "Origin", "Date Added"];
    const rows = parts.map(p => [
      p.id,
      p.name,
      p.cat,
      p.d,
      p.yuan ?? Number(((p.d / 3.67) * 7.23).toFixed(1)),
      p.usd,
      p.salesPrice,
      p.companyName || '',
      formatShippingForSheet(p.shippingMethod),
      normalizeOriginForClient(p.origin),
      (p as any).createdAt || (p as any).date || new Date().toISOString().split('T')[0]
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  public static exportToJSON(parts: SparePartItem[], compat: CompatItem[], compare: CompareItem[], photos: PhotoItem[] = []) {
    const data = {
      exportedAt: new Date().toISOString(),
      formula: "Cost USD = Price D / 3.67 (No Extra Expenses)",
      parts,
      compat,
      compare,
      photos
    };
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Spare_Parts_AllInOne_Backup_${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  // =========================================================================
  // AUTHENTICATED SERVER PROXY & OFFLINE PENDING RETRY QUEUE
  // =========================================================================

  private static createRequestId(): string {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  public static getPendingQueue(): PendingSyncOperation[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PENDING_QUEUE);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private static savePendingQueue(queue: PendingSyncOperation[]) {
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_QUEUE, JSON.stringify(queue));
    } catch (e) {
      console.error('Failed to persist pending retry queue', e);
    }
  }

  public static removePendingOp(id: string): PendingSyncOperation[] {
    const next = this.getPendingQueue().filter(op => op.id !== id);
    this.savePendingQueue(next);
    return next;
  }

  public static clearPendingQueue() {
    this.savePendingQueue([]);
  }

  public static enqueuePendingOp(
    action: string,
    label: string,
    payload: Record<string, unknown>,
    overrideUrl?: string,
    requestId?: string,
    lastError?: string
  ): PendingSyncOperation {
    const existing = this.getPendingQueue();
    const op: PendingSyncOperation = {
      id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      requestId: requestId || this.createRequestId(),
      action,
      label,
      payload,
      overrideUrl,
      createdAt: new Date().toISOString(),
      attempts: 1,
      lastError
    };
    const next = [...existing.filter(item => item.requestId !== op.requestId), op];
    this.savePendingQueue(next);
    return op;
  }

  public static async getServerHealth(): Promise<{
    success: boolean;
    spreadsheetId: string;
    hasSecret: boolean;
    urlValid: boolean;
    maskedUrl: string;
    unauthorized?: boolean;
  }> {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.authToken) {
        headers['Authorization'] = `Bearer ${this.authToken}`;
      }
      const res = await fetchWithTimeout('/api/sheets/health', { headers }, CLIENT_QUICK_CHECK_TIMEOUT_MS);
      if (res.status === 401) {
        const json = await res.json().catch(() => null);
        this.authToken = null;
        this.notifyAuthRequired(Boolean(json?.setupRequired), json?.message);
        return {
          success: false,
          spreadsheetId: DEFAULT_SPREADSHEET_ID,
          hasSecret: false,
          urlValid: false,
          maskedUrl: 'locked',
          unauthorized: true
        };
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch {
      return {
        success: false,
        spreadsheetId: DEFAULT_SPREADSHEET_ID,
        hasSecret: false,
        urlValid: false,
        maskedUrl: 'unreachable'
      };
    }
  }

  private static isRetryableProxyFailure(errCode: string, httpStatus?: number): boolean {
    if (errCode === 'DATABASE_BUSY' || errCode === 'UPSTREAM_NETWORK_ERROR' || errCode === 'NETWORK_ERROR') {
      return true;
    }
    if (httpStatus === 502 || httpStatus === 503) {
      return true;
    }
    return false;
  }

  public static async callProxyAction<T = any>(
    action: string,
    payload: Record<string, unknown> = {},
    options?: {
      overrideUrl?: string;
      requestId?: string;
      queueOnFailure?: boolean;
      label?: string;
      maxAutoRetries?: number;
    }
  ): Promise<{ success: boolean; message: string; data?: T; errorCode?: string; timestamp?: string; queued?: boolean }> {
    const requestId = options?.requestId || this.createRequestId();
    const rawOverride = (options?.overrideUrl || '').trim();
    const overrideUrl = rawOverride && this.isWebAppUrl(rawOverride) ? rawOverride : undefined;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (options?.queueOnFailure) {
        this.enqueuePendingOp(action, options.label || action, payload, overrideUrl, requestId, 'Browser offline');
      }
      return {
        success: false,
        errorCode: 'OFFLINE',
        message: 'Device is offline. Change saved to Pending Sync Queue and will retry automatically.',
        queued: Boolean(options?.queueOnFailure)
      };
    }

    const maxAutoRetries = Math.max(0, Math.min(2, options?.maxAutoRetries ?? 1));
    let attempt = 0;

    while (true) {
      attempt++;
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (this.authToken) {
          headers['Authorization'] = `Bearer ${this.authToken}`;
        }

        const res = await fetchWithTimeout(
          '/api/sheets/action',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action,
              payload,
              overrideUrl,
              requestId
            })
          },
          CLIENT_PROXY_ACTION_TIMEOUT_MS
        );

        const json = await res.json().catch(() => null);
        if (!res.ok || !json || json.success === false) {
          const errMsg = json?.message || `Server returned HTTP ${res.status}`;
          const errCode = json?.errorCode || `HTTP_${res.status}`;

          if (res.status === 401 && errCode === 'UNAUTHORIZED_PROXY_ACCESS') {
            this.authToken = null;
            this.notifyAuthRequired(Boolean(json?.setupRequired), errMsg);
          }

          if (attempt <= maxAutoRetries && this.isRetryableProxyFailure(errCode, res.status)) {
            await new Promise(resolve => setTimeout(resolve, 1200 * attempt));
            if (typeof navigator === 'undefined' || navigator.onLine !== false) {
              continue;
            }
          }

          const nonQueueableErrors = new Set([
            'DUPLICATE_PRODUCT',
            'DUPLICATE_PRODUCT_ID',
            'VALIDATION_ERROR',
            'INVALID_HEADERS',
            'NOT_FOUND',
            'UNAUTHORIZED_PROXY_ACCESS',
            'UNAUTHORIZED',
            'SECRET_NOT_CONFIGURED',
            'SERVER_SECRET_NOT_CONFIGURED',
          ]);
          const shouldQueue = Boolean(options?.queueOnFailure && !nonQueueableErrors.has(errCode));
          if (shouldQueue) {
            this.enqueuePendingOp(action, options?.label || action, payload, overrideUrl, requestId, errMsg);
          }
          return {
            success: false,
            message: errMsg,
            errorCode: errCode,
            timestamp: json?.timestamp,
            queued: shouldQueue
          };
        }

        return {
          success: true,
          message: json.message || 'Success',
          data: (json.data !== undefined ? json.data : json) as T,
          timestamp: json.timestamp
        };
      } catch (err: any) {
        const isTimeout = err?.name === 'AbortError';
        const errCode = isTimeout ? 'CLIENT_TIMEOUT' : 'NETWORK_ERROR';
        const msg = isTimeout
          ? 'Sync request timed out waiting for server response (95s). Pending changes remain safely saved.'
          : (err?.message || 'Network error reaching Express proxy');

        if (!isTimeout && attempt <= maxAutoRetries && this.isRetryableProxyFailure(errCode)) {
          await new Promise(resolve => setTimeout(resolve, 1200 * attempt));
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            continue;
          }
        }

        if (options?.queueOnFailure) {
          this.enqueuePendingOp(action, options.label || action, payload, overrideUrl, requestId, msg);
        }
        return {
          success: false,
          errorCode: errCode,
          message: msg,
          queued: Boolean(options?.queueOnFailure)
        };
      }
    }
  }

  public static async retryPendingQueue(overrideUrl?: string): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    remaining: number;
    lastError?: string;
  }> {
    if (this.retryQueuePromise) {
      return this.retryQueuePromise;
    }

    const runner = (async () => {
      const queue = this.getPendingQueue();
      if (queue.length === 0) {
        return { processed: 0, succeeded: 0, failed: 0, remaining: 0 };
      }

      const initialRequestIds = new Set(queue.map(op => op.requestId));
      let succeeded = 0;
      let failed = 0;
      let lastError = '';
      const remaining: PendingSyncOperation[] = [];

      for (let i = 0; i < queue.length; i++) {
        const op = queue[i];
        const res = await this.callProxyAction(op.action, op.payload, {
          overrideUrl: overrideUrl || op.overrideUrl,
          requestId: op.requestId,
          queueOnFailure: false,
          maxAutoRetries: 1
        });
        if (res.success) {
          succeeded++;
        } else {
          failed++;
          lastError = res.message;
          remaining.push({
            ...op,
            attempts: (op.attempts || 1) + 1,
            lastError: res.message
          });
          if (res.errorCode === 'UNAUTHORIZED_PROXY_ACCESS' || res.errorCode === 'OFFLINE') {
            for (let j = i + 1; j < queue.length; j++) {
              remaining.push(queue[j]);
            }
            break;
          }
        }
      }

      // Preserve any new operations added to the queue while this flush was running
      const latestQueue = this.getPendingQueue();
      const newlyAdded = latestQueue.filter(op => !initialRequestIds.has(op.requestId));
      const mergedQueue = [...remaining, ...newlyAdded];

      this.savePendingQueue(mergedQueue);
      return {
        processed: queue.length,
        succeeded,
        failed,
        remaining: mergedQueue.length,
        lastError: lastError || undefined
      };
    })();

    this.retryQueuePromise = runner;
    try {
      return await runner;
    } finally {
      if (this.retryQueuePromise === runner) {
        this.retryQueuePromise = null;
      }
    }
  }

  public static async appendToGoogleSheet(
    endpointUrl: string,
    item: SparePartItem,
    sheetName: string = 'ALL PRODUCT'
  ): Promise<{ success: boolean; message: string; product?: any; errorCode?: string; queued?: boolean }> {
    const targetSheet = sheetName || 'ALL PRODUCT';
    const yuanVal = typeof item.yuan === 'number' && !isNaN(item.yuan) ? item.yuan : 0;
    const shipLabel = formatShippingForSheet(item.shippingMethod);
    const originLabel = normalizeOriginForClient(item.origin);
    const dateVal = item.purchaseDate || new Date().toISOString().split('T')[0];

    const payload = {
      sheetName: targetSheet,
      id: item.id,
      sku: item.id,
      productId: item.id,
      name: item.name,
      productName: item.name,
      category: item.cat,
      cat: item.cat,
      d: item.d,
      yuan: yuanVal,
      usd: item.usd,
      salesPrice: item.salesPrice,
      company: item.companyName || '',
      companyName: item.companyName || '',
      shipping: shipLabel,
      shippingMethod: shipLabel,
      origin: originLabel,
      date: dateVal,
      row: [
        item.id,
        item.name,
        item.cat,
        item.d,
        yuanVal,
        item.usd,
        item.salesPrice,
        item.companyName || '',
        shipLabel,
        originLabel,
        dateVal
      ]
    };

    const res = await this.callProxyAction('add_product', payload, {
      overrideUrl: endpointUrl,
      queueOnFailure: true,
      label: `Add "${item.name}"`
    });

    return {
      success: res.success,
      message: res.message,
      product: res.data?.product,
      errorCode: res.errorCode,
      queued: res.queued
    };
  }

  public static async deleteFromGoogleSheet(
    endpointUrl: string,
    productName: string,
    category?: string,
    id?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const res = await this.callProxyAction(
      'archive_product',
      {
        id: id || '',
        sku: id || '',
        productName,
        name: productName,
        category: category || ''
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Archive "${productName}"`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async bulkDeleteFromGoogleSheet(
    endpointUrl: string,
    productNames: string[],
    ids?: string[]
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    if (productNames.length === 0 && (!ids || ids.length === 0)) {
      return { success: false, message: 'No products selected to archive.' };
    }
    const res = await this.callProxyAction(
      'archive_product',
      {
        productNames,
        ids: ids || []
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Archive ${Math.max(productNames.length, (ids || []).length)} products`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async restoreArchivedProduct(
    endpointUrl: string,
    id: string,
    name?: string
  ): Promise<{ success: boolean; message: string; id?: string; queued?: boolean }> {
    const res = await this.callProxyAction<{ id?: string }>(
      'restore_product',
      { id },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Restore "${name || id}"`
      }
    );
    return { success: res.success, message: res.message, id: res.data?.id, queued: res.queued };
  }

  public static async updateInGoogleSheet(
    endpointUrl: string,
    oldProductName: string,
    updatedItem: SparePartItem,
    oldCompanyName?: string,
    oldShippingMethod?: string
  ): Promise<{ success: boolean; message: string; errorCode?: string; queued?: boolean }> {
    const yuanVal = typeof updatedItem.yuan === 'number' && !isNaN(updatedItem.yuan) ? updatedItem.yuan : 0;
    const preservedDate = updatedItem.purchaseDate || new Date().toISOString().split('T')[0];
    const resolvedShipLabel = formatShippingForSheet(updatedItem.shippingMethod);
    const resolvedOldShipLabel = oldShippingMethod !== undefined
      ? formatShippingForSheet(oldShippingMethod)
      : resolvedShipLabel;
    const originLabel = normalizeOriginForClient(updatedItem.origin);

    const payload = {
      oldName: oldProductName,
      oldCompany: oldCompanyName || updatedItem.companyName || '',
      oldShipping: resolvedOldShipLabel,
      id: updatedItem.id,
      sku: updatedItem.id,
      productId: updatedItem.id,
      productName: updatedItem.name,
      name: updatedItem.name,
      category: updatedItem.cat,
      cat: updatedItem.cat,
      sheetName: updatedItem.cat,
      d: updatedItem.d,
      yuan: yuanVal,
      usd: updatedItem.usd,
      salesPrice: updatedItem.salesPrice,
      company: updatedItem.companyName || '',
      companyName: updatedItem.companyName || '',
      shipping: resolvedShipLabel,
      shippingMethod: resolvedShipLabel,
      origin: originLabel,
      date: preservedDate
    };

    const res = await this.callProxyAction('update_product', payload, {
      overrideUrl: endpointUrl,
      queueOnFailure: true,
      label: `Update "${updatedItem.name}"`
    });
    return {
      success: res.success,
      message: res.message,
      errorCode: res.errorCode,
      queued: res.queued
    };
  }

  public static async bulkUpdateInGoogleSheet(
    endpointUrl: string,
    items: SparePartItem[]
  ): Promise<{ success: boolean; message: string; updatedCount?: number; errorCode?: string; queued?: boolean }> {
    if (!items.length) {
      return { success: true, message: 'No items to update.', updatedCount: 0 };
    }
    const products = items.map(item => {
      const yuanVal = typeof item.yuan === 'number' && !isNaN(item.yuan) ? item.yuan : 0;
      const shipLabel = formatShippingForSheet(item.shippingMethod);
      const originLabel = normalizeOriginForClient(item.origin);
      const preservedDate = item.purchaseDate || new Date().toISOString().split('T')[0];
      return {
        id: item.id,
        sku: item.id,
        productId: item.id,
        name: item.name,
        productName: item.name,
        cat: item.cat,
        category: item.cat,
        d: item.d,
        yuan: yuanVal,
        usd: item.usd,
        salesPrice: item.salesPrice,
        company: item.companyName || '',
        companyName: item.companyName || '',
        shipping: shipLabel,
        shippingMethod: shipLabel,
        origin: originLabel,
        date: preservedDate,
      };
    });

    const res = await this.callProxyAction<{ updatedCount?: number }>(
      'bulk_update_products',
      { products },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Bulk update ${items.length} products`,
      }
    );
    return {
      success: res.success,
      message: res.message,
      updatedCount: res.data?.updatedCount,
      errorCode: res.errorCode,
      queued: res.queued,
    };
  }

  public static async syncPhotoToGoogleSheet(
    endpointUrl: string,
    action: 'add' | 'update' | 'delete',
    photo: Partial<PhotoItem>,
    oldName?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const actionKey = action === 'delete' ? 'delete_photo' : action === 'update' ? 'update_photo' : 'add_photo';
    const res = await this.callProxyAction(
      actionKey,
      {
        oldName: oldName || photo.name || '',
        name: photo.name || '',
        photoName: photo.name || '',
        url: photo.url || photo.link || '',
        description: photo.description || '',
        brand: photo.brand || '',
        createdAt: photo.createdAt || new Date().toISOString().split('T')[0]
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `${action} photo "${photo.name || 'item'}"`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async syncCompatToGoogleSheet(
    endpointUrl: string,
    action: 'add' | 'update' | 'delete',
    compat: Partial<CompatItem>,
    oldLcd?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const actionKey = action === 'delete' ? 'delete_compat' : action === 'update' ? 'update_compat' : 'add_compat';
    const res = await this.callProxyAction(
      actionKey,
      {
        oldLcd: oldLcd || compat.lcd || '',
        lcd: compat.lcd || '',
        mainModel: compat.lcd || '',
        fits: compat.fits || '',
        note: compat.note || ''
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `${action} compat "${compat.lcd || 'LCD'}"`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async syncCompanyToGoogleSheet(
    endpointUrl: string,
    company: RegisteredCompany,
    action: 'add' | 'update' | 'delete' | 'archive' = 'add',
    oldName?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const actionKey =
      action === 'add' ? 'add_company' : action === 'update' ? 'update_company' : 'archive_company';

    const res = await this.callProxyAction(
      actionKey,
      {
        id: company.id,
        oldName: oldName || company.name,
        name: company.name,
        companyName: company.name,
        phone: company.phoneNo || '',
        phoneNo: company.phoneNo || '',
        whatsapp: company.whatsappNo || company.phoneNo || '',
        whatsappNo: company.whatsappNo || company.phoneNo || '',
        location: company.location || 'Dubai / China Market',
        category: company.category || 'All LCD Screens (Multi-Brand)',
        contactPerson: company.contactPerson || '',
        status: action === 'delete' || action === 'archive' ? 'archived' : company.status || 'active',
        note: company.note || '',
        createdAt: company.createdAt || new Date().toISOString().slice(0, 10)
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `${action} company "${company.name}"`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async syncAllCompaniesToGoogleSheet(
    endpointUrl: string,
    companies: RegisteredCompany[]
  ): Promise<{ success: boolean; message: string }> {
    const rows = companies.map(c => [
      c.name,
      c.phoneNo || '',
      c.whatsappNo || c.phoneNo || '',
      c.location || 'Dubai / China Market',
      c.category || 'All LCD Screens',
      c.contactPerson || '',
      c.status || 'active',
      c.note || '',
      c.createdAt || new Date().toISOString().slice(0, 10)
    ]);

    const res = await this.callProxyAction(
      'sync_all_companies',
      {
        companies,
        rows
      },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Sync ${companies.length} companies`
      }
    );
    return { success: res.success, message: res.message };
  }

  public static async createOrSyncRegisteredCompaniesTab(
    endpointUrl: string,
    companies: RegisteredCompany[]
  ): Promise<{ success: boolean; message: string }> {
    return this.syncAllCompaniesToGoogleSheet(endpointUrl, companies);
  }

  public static downloadRegisteredCompaniesCsv(companies: RegisteredCompany[]) {
    const headers = ["Company Name", "Phone No", "WhatsApp", "Location", "Category / Specialty", "Contact Person", "Status", "Notes", "Date Registered"];
    const escapeCsv = (val: any) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    let csvContent = headers.map(escapeCsv).join(',') + '\n';
    companies.forEach(c => {
      const row = [
        c.name,
        c.phoneNo,
        c.whatsappNo || '',
        c.location,
        c.category || 'All LCD Screens',
        c.contactPerson || '',
        c.status || 'active',
        c.note || '',
        c.createdAt || new Date().toISOString().slice(0, 10)
      ];
      csvContent += row.map(escapeCsv).join(',') + '\n';
    });

    if (companies.length === 0) {
      csvContent += [
        "Example Supplier",
        "+971 50 123 4567",
        "+971 50 123 4567",
        "Deira Dubai / Guangzhou",
        "All LCD Screens",
        "Manager",
        "active",
        "LCD & Battery Supplier",
        new Date().toISOString().slice(0, 10)
      ].map(escapeCsv).join(',') + '\n';
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `REGISTERED_COMPANIES_NAJI_HASSAN.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  public static exportCompaniesSpreadsheet(companies: RegisteredCompany[], parts: SparePartItem[]) {
    const xmlEscape = (str: any) =>
      String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const usedNames = new Set<string>();
    const cleanSheetName = (name: string): string => {
      let clean = name.replace(/[\\/?*[\]:]/g, '_').trim();
      if (!clean) clean = 'Sheet';
      if (clean.length > 31) clean = clean.slice(0, 31).trim();
      let unique = clean;
      let counter = 1;
      while (usedNames.has(unique.toLowerCase())) {
        const suffix = `_${counter}`;
        unique = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
        counter++;
      }
      usedNames.add(unique.toLowerCase());
      return unique;
    };

    const partsByCompany: Record<string, SparePartItem[]> = {};
    companies.forEach(c => {
      const cNorm = c.name.trim().toLowerCase();
      partsByCompany[c.id] = parts.filter(p => p.companyName && p.companyName.trim().toLowerCase() === cNorm);
    });

    let worksheetsXml = `
  <Worksheet ss:Name="${xmlEscape(cleanSheetName('REGISTERED COMPANIES'))}">
    <Table>
      <Row ss:StyleID="HeaderStyle">
        <Cell><Data ss:Type="String">Company Name</Data></Cell>
        <Cell><Data ss:Type="String">Phone No</Data></Cell>
        <Cell><Data ss:Type="String">WhatsApp</Data></Cell>
        <Cell><Data ss:Type="String">Location</Data></Cell>
        <Cell><Data ss:Type="String">Category / Specialty</Data></Cell>
        <Cell><Data ss:Type="String">Contact Person</Data></Cell>
        <Cell><Data ss:Type="String">Status</Data></Cell>
        <Cell><Data ss:Type="String">Notes</Data></Cell>
        <Cell><Data ss:Type="String">Supplied Parts Count</Data></Cell>
        <Cell><Data ss:Type="String">Date Registered</Data></Cell>
      </Row>
      ${companies.map(c => {
        const suppliedCount = (partsByCompany[c.id] || []).length;
        return `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(c.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.phoneNo)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.whatsappNo || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.location)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.category || 'All LCD Screens')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.contactPerson || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape((c.status || 'active').toUpperCase())}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.note || '')}</Data></Cell>
        <Cell><Data ss:Type="Number">${suppliedCount}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(c.createdAt || '')}</Data></Cell>
      </Row>`;
      }).join('')}
    </Table>
  </Worksheet>`;

    companies.forEach(c => {
      const supplied = partsByCompany[c.id] || [];
      if (supplied.length > 0) {
        const tabName = cleanSheetName(`${c.name.slice(0, 20)} Parts`);
        worksheetsXml += `
  <Worksheet ss:Name="${xmlEscape(tabName)}">
    <Table>
      <Row ss:StyleID="HeaderStyle">
        <Cell><Data ss:Type="String">Product Name</Data></Cell>
        <Cell><Data ss:Type="String">Category</Data></Cell>
        <Cell><Data ss:Type="String">Price D (AED)</Data></Cell>
        <Cell><Data ss:Type="String">Yuan ¥</Data></Cell>
        <Cell><Data ss:Type="String">USD+</Data></Cell>
        <Cell><Data ss:Type="String">Sales $</Data></Cell>
      </Row>
      ${supplied.map(p => `
      <Row>
        <Cell><Data ss:Type="String">${xmlEscape(p.name)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(p.cat)}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.d}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.yuan || 0}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.usd}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.salesPrice}</Data></Cell>
      </Row>`).join('')}
    </Table>
  </Worksheet>`;
      }
    });

    const fullXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Vertical="Center"/>
      <Borders/>
      <Font ss:FontName="Calibri" x:Family="Swiss" ss:Size="11" ss:Color="#000000"/>
      <Interior/>
      <NumberFormat/>
      <Protection/>
    </Style>
    <Style ss:ID="HeaderStyle">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#0284c7"/>
      </Borders>
      <Font ss:FontName="Calibri" x:Family="Swiss" ss:Size="11" ss:Color="#FFFFFF" ss:Bold="1"/>
      <Interior ss:Color="#0f172a" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  ${worksheetsXml}
</Workbook>`;

    const blob = new Blob([fullXml], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Registered_Companies_Spreadsheet_${new Date().toISOString().slice(0, 10)}.xls`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * Non-destructive merge backup of catalog, photos, compat, and companies to Google Sheets via proxy.
   */
  public static async backupAllToGoogleSheet(
    endpointUrl: string,
    items: SparePartItem[],
    photos: PhotoItem[] = [],
    compat: CompatItem[] = [],
    mode: 'all_in_one' | 'multi_tab' = 'all_in_one',
    companies: RegisteredCompany[] = []
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const cleanUrl = (endpointUrl || '').trim();
    if (cleanUrl && !this.isWebAppUrl(cleanUrl)) {
      return {
        success: false,
        message: 'Invalid Google Apps Script Web App URL. It must be an HTTPS URL ending with /exec.'
      };
    }

    const byCategory: { [cat: string]: any[] } = {};
    for (const p of items) {
      const catName = (p.cat || 'General Spare Parts').trim();
      if (!byCategory[catName]) byCategory[catName] = [];
      const pDate = p.purchaseDate || (p as any).createdAt || new Date().toISOString().split('T')[0];
      byCategory[catName].push([
        p.id || '',
        p.name,
        p.cat,
        p.d,
        p.yuan ?? 0,
        p.usd,
        p.salesPrice,
        p.companyName || '',
        formatShippingForSheet(p.shippingMethod),
        normalizeOriginForClient(p.origin),
        pDate
      ]);
    }

    const payloadRows = items.map(p => {
      const pDate = p.purchaseDate || (p as any).createdAt || new Date().toISOString().split('T')[0];
      return {
        sheetName: mode === 'all_in_one' ? 'ALL PRODUCT' : (p.cat || 'General Spare Parts'),
        category: p.cat || 'General Spare Parts',
        row: [
          p.id || '',
          p.name,
          p.cat,
          p.d,
          p.yuan ?? 0,
          p.usd,
          p.salesPrice,
          p.companyName || '',
          formatShippingForSheet(p.shippingMethod),
          normalizeOriginForClient(p.origin),
          pDate
        ]
      };
    });

    const payloadPhotos = photos.map(ph => ({
      name: ph.name,
      url: ph.url || ph.link || '',
      description: ph.description || '',
      brand: ph.brand || '',
      createdAt: ph.createdAt || ''
    }));

    const payloadCompat = compat.map(c => ({
      lcd: c.lcd,
      fits: c.fits,
      note: c.note || ''
    }));

    const payloadCompanies = companies.map(c => ({
      id: c.id,
      name: c.name,
      phone: c.phoneNo,
      phoneNo: c.phoneNo,
      whatsapp: c.whatsappNo || '',
      whatsappNo: c.whatsappNo || '',
      location: c.location,
      category: c.category || 'All LCD Screens',
      contactPerson: c.contactPerson || '',
      status: c.status || 'active',
      note: c.note || '',
      createdAt: c.createdAt || ''
    }));

    const res = await this.callProxyAction(
      'batch_backup_all',
      {
        backup_mode: mode,
        mode,
        is_all_in_one: mode === 'all_in_one',
        sheetName: mode === 'all_in_one' ? 'ALL PRODUCT' : 'General Spare Parts',
        categories: Object.keys(byCategory),
        byCategory,
        items: payloadRows,
        parts: payloadRows,
        photos: payloadPhotos,
        compat: payloadCompat,
        companies: payloadCompanies
      },
      {
        overrideUrl: cleanUrl || undefined,
        queueOnFailure: true,
        label: `Backup ${items.length} products`
      }
    );

    return {
      success: res.success,
      message: res.message,
      queued: res.queued
    };
  }

  /**
   * Complete Suite Backup (Non-destructive merge of all 5 collections into Google Sheets via proxy).
   */
  public static async backupCompleteSuite(
    endpointUrl: string,
    payload: CompleteSuiteBackupPayload
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const cleanUrl = (endpointUrl || '').trim();
    if (cleanUrl && !this.isWebAppUrl(cleanUrl)) {
      return {
        success: false,
        message: 'Invalid Google Apps Script Web App URL. It must be an HTTPS URL ending with /exec.'
      };
    }

    const parts = payload.parts || [];
    const companies = payload.companies || [];
    const priceChanges = payload.priceChanges || [];
    const photos = payload.photos || [];
    const compat = payload.compat || [];

    const partRows = parts.map((p, idx) => [
      p.id || `DX-${String(idx + 1).padStart(6, '0')}`,
      p.name,
      p.cat,
      p.d,
      p.yuan ?? 0,
      p.usd,
      p.salesPrice,
      p.companyName || '',
      formatShippingForSheet(p.shippingMethod),
      normalizeOriginForClient(p.origin),
      p.purchaseDate || new Date().toISOString().split('T')[0]
    ]);

    const companyRows = companies.map(c => [
      c.name,
      c.phoneNo || '',
      c.whatsappNo || '',
      c.location || '',
      c.category || 'All LCD Screens',
      c.contactPerson || '',
      c.status || 'active',
      c.note || '',
      c.createdAt || new Date().toISOString().split('T')[0]
    ]);

    const trackerRows = priceChanges.map(pc => {
      const baseLabel = pc.type === 'increase' ? 'Price Increase' : pc.type === 'decrease' ? 'Price Decrease' : 'New Product';
      const fieldTag =
        pc.priceField === 'yuan'
          ? 'Yuan ¥'
          : pc.priceField === 'usd'
          ? 'USD+'
          : pc.priceField === 'salesPrice'
          ? 'Sales $'
          : '';
      const movementLabel = fieldTag ? `${baseLabel} [${fieldTag}]` : baseLabel;
      const oldCell = pc.oldValue !== undefined ? pc.oldValue : pc.oldD;
      const newCell = pc.newValue !== undefined ? pc.newValue : pc.newD;
      const deltaCell = pc.deltaValue !== undefined ? pc.deltaValue : pc.deltaD;
      return [
        pc.date || new Date().toISOString().split('T')[0],
        pc.name,
        pc.cat,
        movementLabel,
        oldCell,
        newCell,
        deltaCell,
        pc.percentage,
        pc.note || ''
      ];
    });

    const photoRows = photos.map(ph => [
      ph.name,
      ph.url || ph.link || '',
      ph.description || '',
      ph.brand || (ph as any).category || '',
      ph.createdAt || new Date().toISOString().split('T')[0]
    ]);

    const compatRows = compat.map(c => [c.lcd, c.fits, c.note || '']);

    const res = await this.callProxyAction(
      'backup_complete',
      {
        partRows,
        companyRows,
        trackerRows,
        photoRows,
        compatRows,
        counts: {
          parts: parts.length,
          companies: companies.length,
          priceChanges: priceChanges.length,
          photos: photos.length,
          compat: compat.length
        }
      },
      {
        overrideUrl: cleanUrl || undefined,
        queueOnFailure: true,
        label: `Merge suite (${parts.length} parts)`
      }
    );

    return {
      success: res.success,
      message: res.message,
      queued: res.queued
    };
  }

  private static normalizePartFromSheet(p: any, idx: number, archivedFlag = false): SparePartItem {
    const rawId = String(p.id || p.sku || '').trim();
    const name = String(p.name || p.productName || '').trim();
    const cat = String(p.cat || p.category || 'General Spare Parts').trim();
    const d = Number(p.d ?? p.priceD ?? 0) || 0;
    const yuan = Number(p.yuan ?? 0) || 0;
    const usd = Number(p.usd ?? (d > 0 ? Number((d / 3.67).toFixed(2)) : 0)) || 0;
    const salesPrice = Number(p.salesPrice ?? usd) || 0;
    const companyName = p.companyName || p.company ? String(p.companyName || p.company).trim() : undefined;
    const shippingMethod = normalizeShippingForClient(p.shippingMethod !== undefined ? p.shippingMethod : p.shipping);
    const origin = normalizeOriginForClient(p.origin);
    const fallbackId = generateSmartPartId(name, companyName, shippingMethod, origin);
    const purchaseDate = String(p.purchaseDate || p.date || p.dateAdded || new Date().toISOString().split('T')[0]).trim();

    return {
      id: rawId || `${fallbackId}-${idx + 1}`,
      name,
      cat,
      d,
      usd,
      yuan,
      salesPrice,
      salesPriceD: Number((salesPrice * 3.67).toFixed(1)),
      expense: 0,
      companyName,
      shippingMethod,
      origin,
      purchaseDate,
      ...(archivedFlag || p.archived ? { archived: true, archivedAt: p.archivedAt ? String(p.archivedAt) : undefined } : {})
    };
  }

  private static normalizeCompleteSuitePayload(data: any): CompleteSuiteRestoreResult {
    const safeData = data && typeof data === 'object' ? data : {};
    const rawParts: any[] = Array.isArray(safeData.parts) ? safeData.parts : [];
    const rawArchivedParts: any[] = Array.isArray(safeData.archivedParts) ? safeData.archivedParts : [];
    const rawCompanies: any[] = Array.isArray(safeData.companies) ? safeData.companies : [];
    const rawPriceChanges: any[] = Array.isArray(safeData.priceChanges) ? safeData.priceChanges : [];
    const rawPhotos: any[] = Array.isArray(safeData.photos) ? safeData.photos : [];
    const rawCompat: any[] = Array.isArray(safeData.compat) ? safeData.compat : [];
    const rawQuizHistory: any[] = Array.isArray(safeData.quizHistory) ? safeData.quizHistory : [];
    const rawSyncLogs: any[] = Array.isArray(safeData.syncLogs) ? safeData.syncLogs : [];

    const mappedParts: SparePartItem[] = rawParts
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => this.normalizePartFromSheet(p, idx, false))
      .filter(p => Boolean(p.name));
    const parts: SparePartItem[] = dedupeSpareParts(mappedParts);

    const archivedParts: SparePartItem[] = rawArchivedParts
      .filter(p => p && typeof p === 'object')
      .map((p, idx) => this.normalizePartFromSheet(p, idx, true))
      .filter(p => Boolean(p.name));

    const companies: RegisteredCompany[] = rawCompanies
      .filter(c => c && String(c.name || c.companyName || '').trim())
      .map((c, idx) => {
        const rawStatus = String(c.status || 'active').trim().toLowerCase();
        const status: RegisteredCompany['status'] =
          rawStatus === 'preferred' || rawStatus === 'verified' || rawStatus === 'archived'
            ? rawStatus
            : 'active';
        return {
          id: c.id || `comp-${idx}-${Date.now()}`,
          name: String(c.name || c.companyName || '').trim(),
          phoneNo: String(c.phoneNo || c.phone || '').trim(),
          whatsappNo: String(c.whatsappNo || c.whatsapp || '').trim(),
          location: String(c.location || '').trim(),
          category: String(c.category || 'All LCD Screens').trim(),
          contactPerson: String(c.contactPerson || '').trim(),
          status,
          note: String(c.note || '').trim(),
          createdAt: String(c.createdAt || c.date || new Date().toISOString().split('T')[0]).trim()
        };
      });

    const priceChanges: PriceChangeRecord[] = rawPriceChanges
      .filter(pc => pc && String(pc.name || '').trim())
      .map((pc, idx) => {
        const priceField: PriceChangeRecord['priceField'] =
          pc.priceField === 'yuan' || pc.priceField === 'usd' || pc.priceField === 'salesPrice' || pc.priceField === 'd'
            ? pc.priceField
            : undefined;
        const currency: PriceChangeRecord['currency'] =
          pc.currency === 'CNY' || pc.currency === 'USD' || pc.currency === 'AED'
            ? pc.currency
            : priceField === 'yuan'
            ? 'CNY'
            : priceField === 'usd' || priceField === 'salesPrice'
            ? 'USD'
            : 'AED';
        return {
          id: pc.id || `pc-restored-${idx}-${Date.now()}`,
          name: String(pc.name || '').trim(),
          cat: String(pc.cat || '').trim(),
          oldD: Number(pc.oldD ?? 0),
          newD: Number(pc.newD ?? 0),
          oldUsd: Number(pc.oldUsd ?? 0),
          newUsd: Number(pc.newUsd ?? 0),
          type: (pc.type === 'increase' || pc.type === 'decrease' ? pc.type : 'new') as 'new' | 'increase' | 'decrease',
          deltaD: Number(pc.deltaD ?? 0),
          percentage: Number(pc.percentage ?? 0),
          date: String(pc.date || new Date().toISOString().split('T')[0]),
          note: String(pc.note || ''),
          ...(priceField ? { priceField } : {}),
          currency,
          ...(pc.oldValue !== undefined ? { oldValue: Number(pc.oldValue) } : {}),
          ...(pc.newValue !== undefined ? { newValue: Number(pc.newValue) } : {}),
          ...(pc.deltaValue !== undefined ? { deltaValue: Number(pc.deltaValue) } : {})
        };
      });

    const photos: PhotoItem[] = rawPhotos
      .filter(ph => ph && String(ph.name || '').trim())
      .map((ph, idx) => ({
        id: `photo-restored-${idx}-${Date.now()}`,
        name: String(ph.name || '').trim(),
        url: String(ph.url || ph.link || '').trim(),
        link: String(ph.url || ph.link || '').trim(),
        description: String(ph.description || '').trim(),
        brand: String(ph.brand || ph.category || '').trim(),
        createdAt: String(ph.createdAt || new Date().toISOString().split('T')[0]).trim()
      }));

    const compat: CompatItem[] = rawCompat
      .filter(c => c && String(c.lcd || '').trim())
      .map((c, idx) => ({
        id: `compat-restored-${idx}-${Date.now()}`,
        lcd: String(c.lcd || '').trim(),
        fits: String(c.fits || '').trim(),
        note: String(c.note || '').trim()
      }));

    const quizHistory: QuizHistoryRecord[] = rawQuizHistory
      .filter(q => q && (q.id || q.timestamp))
      .map((q, idx) => ({
        id: String(q.id || `qh-${idx}`),
        timestamp: String(q.timestamp || ''),
        mode: String(q.mode || 'dirham'),
        categories: String(q.categories || 'ALL'),
        questionCount: Number(q.questionCount ?? q.total ?? 0),
        score: Number(q.score ?? 0),
        total: Number(q.total ?? 0),
        accuracy: Number(q.accuracy ?? 0),
        maxStreak: Number(q.maxStreak ?? 0),
        durationSec: Number(q.durationSec ?? 0),
        summary: q.summary ? String(q.summary) : ''
      }));

    const quizProgress: QuizProgressRecord | null = data?.quizProgress
      ? {
          id: String(data.quizProgress.id || ''),
          timestamp: String(data.quizProgress.timestamp || ''),
          mode: String(data.quizProgress.mode || 'dirham'),
          categories: String(data.quizProgress.categories || 'ALL'),
          totalQuestions: Number(data.quizProgress.totalQuestions ?? 0),
          currentIndex: Number(data.quizProgress.currentIndex ?? 0),
          score: Number(data.quizProgress.score ?? 0),
          streak: Number(data.quizProgress.streak ?? 0),
          snapshotsJson: String(data.quizProgress.snapshotsJson || '[]'),
          stateJson: String(data.quizProgress.stateJson || '{}')
        }
      : null;

    const syncLogs: SyncLogEntry[] = rawSyncLogs.map(log => ({
      timestamp: String(log.timestamp || ''),
      source: String(log.source || 'apps_script'),
      action: String(log.action || ''),
      status: String(log.status || 'ok'),
      summary: String(log.summary || ''),
      conflictsCount: Number(log.conflictsCount ?? 0),
      details: log.details ? String(log.details) : ''
    }));

    const settings: SheetSettingsMap =
      data?.settings && typeof data.settings === 'object' ? data.settings : {};

    return {
      success: true,
      message:
        data?.message ||
        `Restored ${parts.length} parts, ${archivedParts.length} archived, ${companies.length} companies, ${priceChanges.length} price movements, ${photos.length} photos, ${compat.length} compat sets.`,
      parts,
      archivedParts,
      companies,
      priceChanges,
      photos,
      compat,
      settings,
      quizHistory,
      quizProgress,
      syncLogs,
      spreadsheetId: data?.spreadsheetId ? String(data.spreadsheetId) : DEFAULT_SPREADSHEET_ID,
      spreadsheetName: data?.spreadsheetName ? String(data.spreadsheetName) : 'NAJI HASSAN',
      spreadsheetUrl: data?.spreadsheetUrl ? String(data.spreadsheetUrl) : undefined,
      partsCount: parts.length,
      archivedCount: archivedParts.length,
      companiesCount: companies.length,
      priceChangesCount: priceChanges.length,
      photosCount: photos.length,
      compatCount: compat.length,
      timestamp: String(data?.timestamp || new Date().toISOString())
    };
  }

  /**
   * Complete Suite Restore / Two-Way Sync: Reads ALL tabs via authenticated Express proxy.
   */
  public static async restoreCompleteSuite(
    endpointUrl?: string,
    mode: 'get_all_data' | 'sync_data' = 'get_all_data'
  ): Promise<CompleteSuiteRestoreResult> {
    const rawUrl = (endpointUrl || '').trim();
    if (rawUrl && !this.isWebAppUrl(rawUrl)) {
      throw new Error('URL must be an HTTPS Google Apps Script Web App URL ending with /exec.');
    }

    const res = await this.callProxyAction(
      mode,
      {},
      {
        overrideUrl: rawUrl || undefined,
        queueOnFailure: false
      }
    );

    if (!res.success) {
      throw new Error(res.message || 'Failed to load data from Google Sheets.');
    }

    return this.normalizeCompleteSuitePayload(res.data);
  }

  /**
   * Two-way sync: First flushes pending offline writes, then pulls authoritative Google Sheet state.
   * Refuses to overwrite local state with Sheet data while unconfirmed pending changes remain.
   */
  public static async syncDataNow(endpointUrl?: string): Promise<{
    queueResult: { processed: number; succeeded: number; failed: number; remaining: number; lastError?: string };
    suite: CompleteSuiteRestoreResult;
  }> {
    const queueResult = await this.retryPendingQueue(endpointUrl);
    if (queueResult.remaining > 0) {
      throw new Error(
        `${queueResult.remaining} pending local change(s) could not be confirmed by Google Sheets yet${
          queueResult.lastError ? `: ${queueResult.lastError}` : ''
        }. Local changes remain safely queued and will not be overwritten.`
      );
    }
    const suite = await this.restoreCompleteSuite(endpointUrl, 'sync_data');
    return { queueResult, suite };
  }

  public static async updateSettings(
    settings: Record<string, string | number>,
    endpointUrl?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const res = await this.callProxyAction(
      'update_settings',
      { settings },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: 'Update Sheet Settings'
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async saveQuizResult(
    record: QuizHistoryRecord,
    endpointUrl?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const res = await this.callProxyAction(
      'save_quiz_result',
      record as unknown as Record<string, unknown>,
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Save quiz (${record.score}/${record.total})`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async saveQuizProgress(
    progress: QuizProgressRecord,
    endpointUrl?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const res = await this.callProxyAction(
      'save_quiz_progress',
      progress as unknown as Record<string, unknown>,
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: `Save quiz progress (${progress.currentIndex}/${progress.totalQuestions})`
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async clearQuizProgress(
    id?: string,
    endpointUrl?: string
  ): Promise<{ success: boolean; message: string; queued?: boolean }> {
    const res = await this.callProxyAction(
      'clear_quiz_progress',
      { id: id || '' },
      {
        overrideUrl: endpointUrl,
        queueOnFailure: true,
        label: 'Clear saved quiz progress'
      }
    );
    return { success: res.success, message: res.message, queued: res.queued };
  }

  public static async getSyncStatus(endpointUrl?: string): Promise<{
    success: boolean;
    message: string;
    counts?: Record<string, number>;
    syncLogs?: SyncLogEntry[];
    spreadsheetId?: string;
    spreadsheetName?: string;
    spreadsheetUrl?: string;
  }> {
    const res = await this.callProxyAction(
      'get_sync_status',
      {},
      {
        overrideUrl: endpointUrl,
        queueOnFailure: false
      }
    );
    return {
      success: res.success,
      message: res.message,
      counts: res.data?.counts,
      syncLogs: res.data?.syncLogs,
      spreadsheetId: res.data?.spreadsheetId,
      spreadsheetName: res.data?.spreadsheetName,
      spreadsheetUrl: res.data?.spreadsheetUrl
    };
  }

  /**
   * Check if URL is a Google Apps Script Web App endpoint (/exec)
   */
  public static isWebAppUrl(url: string): boolean {
    if (!url) return false;
    const trimmed = url.trim().toLowerCase();
    return (
      trimmed.startsWith('https://') &&
      (trimmed.includes('script.google.com') || trimmed.includes('script.googleusercontent.com')) &&
      trimmed.includes('/exec')
    );
  }

  /**
   * Test authenticated connection to Google Apps Script Web App via Express proxy
   */
  public static async testConnection(endpointUrl?: string): Promise<{
    success: boolean;
    sheetName?: string;
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    counts?: Record<string, number>;
    message: string;
    errorCode?: string;
  }> {
    const rawUrl = (endpointUrl || '').trim();
    if (rawUrl && !this.isWebAppUrl(rawUrl)) {
      return {
        success: false,
        errorCode: 'INVALID_URL',
        message: 'URL must be a Google Apps Script Web App URL starting with https:// and ending with /exec.'
      };
    }

    const res = await this.callProxyAction(
      'test_connection',
      {},
      {
        overrideUrl: rawUrl || undefined,
        queueOnFailure: false
      }
    );

    if (res.success) {
      return {
        success: true,
        sheetName: res.data?.spreadsheetName || 'NAJI HASSAN',
        spreadsheetId: res.data?.spreadsheetId || DEFAULT_SPREADSHEET_ID,
        spreadsheetUrl: res.data?.spreadsheetUrl,
        counts: res.data?.counts,
        message:
          res.message ||
          `Connected to "${res.data?.spreadsheetName || 'Google Sheet'}" (${res.data?.spreadsheetId || DEFAULT_SPREADSHEET_ID})`
      };
    }

    return {
      success: false,
      errorCode: res.errorCode,
      message: res.message || 'Connection test failed.'
    };
  }

  /**
   * Check if URL is a standard Google Sheet link
   */
  public static isSpreadsheetUrl(url: string): boolean {
    if (!url) return false;
    return url.includes('/spreadsheets/d/');
  }

  /**
   * Extract spreadsheet ID from Google Sheet URL
   */
  public static extractSpreadsheetId(url: string): string | null {
    if (!url) return null;
    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match && match[1] ? match[1] : null;
  }

  /**
   * Copy-ready Google Apps Script generated from appsScriptTemplate.ts
   */
  public static getAppsScriptCode(customSpreadsheetId?: string): string {
    let boundId = '';
    if (customSpreadsheetId) {
      const extracted = GoogleSheetsService.extractSpreadsheetId(customSpreadsheetId);
      if (extracted) {
        boundId = extracted;
      } else if (!customSpreadsheetId.includes(' ') && !customSpreadsheetId.includes('/') && customSpreadsheetId.length > 15) {
        boundId = customSpreadsheetId.trim();
      }
    }
    return buildAppsScriptCode(boundId || DEFAULT_SPREADSHEET_ID);
  }
}

function calculatePricing(d: number, expense: number = 0) {
  const costUsd = d > 0 ? Number(((d / 3.67) + expense).toFixed(2)) : Number(expense.toFixed(2));
  const yuan = d > 0 ? Number(((d / 3.67) * 7.23).toFixed(1)) : 0;
  return { costUsd, yuan };
}
