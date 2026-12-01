export interface SparePartItem {
  id: string;
  cat: string;
  name: string;
  d: number;            // Price D (Dirham)
  usd: number;          // USD+ = (Dirham / 3.67 + expense)
  yuan: number;         // Yuan ¥ = (Dirham / 3.67) * yuanRate
  salesPrice: number;   // Sales $
  salesPriceD: number;  // Sales D
  expense: number;      // Shipping & handling expense in USD
  isCustom?: boolean;
  changeType?: 'New Product' | 'Price Decrease' | 'Price Increase';
  oldPriceD?: number;
  companyName?: string;
  shippingMethod?: 'air' | 'sea' | string;
  origin?: 'Dubai' | 'China' | string;
  quantity?: number;
  purchaseDate?: string;
  brand?: string;
  model?: string;
  archived?: boolean;
  archivedAt?: string;
  updatedAt?: string;
}

export interface CompatItem {
  id: string;
  lcd: string;
  fits: string;
  note?: string;
}

export interface PhotoItem {
  id: string;
  name: string;
  url: string;
  link?: string;
  description: string;
  brand?: string;
  createdAt?: string;
}

export interface PriceChangeRecord {
  id: string;
  name: string;
  cat: string;
  oldD: number;
  newD: number;
  oldUsd: number;
  newUsd: number;
  type: 'increase' | 'decrease' | 'new';
  deltaD: number;
  percentage: number;
  date: string;
  note?: string;
  priceField?: 'd' | 'yuan' | 'usd' | 'salesPrice';
  currency?: 'AED' | 'CNY' | 'USD';
  oldValue?: number;
  newValue?: number;
  deltaValue?: number;
}

export interface ChangeItem {
  cat: string;
  name: string;
  type: 'new' | 'chg';
  oldD: number | null;
  oldUsd: number | null;
}

export interface CompareItem {
  img: string;
  name: string;
  brand: string;
  url: string;
}

// Official Exchange Rate: 1 USD = 3.67 AED (Dirham automatic), Yuan manually entered by user (default 7.23)
// Exact formula: USD+ = Price D / 3.67 (+ optional custom expense)
// 1 Dirham = (1 / 3.67) = 0.27 USD+
// Yuan ¥ = (Dirham / 3.67) * yuanRate
// Sales $ strictly follows the origin Google Sheet price $ (NO 1.3 markup added)
export function calculatePricing(dirhamPrice: number, customExpense: number = 0, yuanRate: number = 7.23): {
  costUsd: number;
  yuan: number;
  salesPrice: number;
  salesPriceD: number;
  expense: number;
} {
  const expense = customExpense || 0;
  const baseUsd = dirhamPrice / 3.67;
  const costUsd = Number((baseUsd + expense).toFixed(2));
  const rate = yuanRate && !isNaN(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;
  const yuan = Number((baseUsd * rate).toFixed(2));
  const salesPrice = costUsd; // Direct origin price $, no 1.3 multiplier
  const salesPriceD = Number((salesPrice * 3.67).toFixed(1));
  return { costUsd, yuan, salesPrice, salesPriceD, expense };
}

/**
 * Smart Part ID / SKU Generator
 * Distinguishes identical products that differ by supplier, cargo method, or country of origin:
 * e.g.
 * - LCD 13 PRO MAX + By Sea + Royal Company + Dubai -> "13PM-SEA-ROYAL-DXB"
 * - LCD 13 PRO MAX + By Air + Royal Company + Dubai -> "13PM-AIR-ROYAL-DXB"
 * - LCD 13 PRO MAX + By Sea + Dubai VX + Dubai      -> "13PM-SEA-DXBVX-DXB"
 * - LCD 13 PRO MAX + By Air + Dubai VX + China      -> "13PM-AIR-DXBVX-CHN"
 */
export function generateSmartPartId(
  name: string,
  companyName?: string,
  shippingMethod?: 'air' | 'sea' | string,
  origin?: 'Dubai' | 'China' | string,
  existingIds?: string[] | Set<string>
): string {
  const hasId = (id: string) => {
    if (!existingIds) return false;
    if (existingIds instanceof Set) return existingIds.has(id);
    return existingIds.includes(id);
  };

  const rawName = (name || 'PART').toUpperCase().trim();
  let clean = rawName
    .replace(/^LCD\s+/i, '')
    .replace(/^BATTERY\s+/i, 'BAT-')
    .replace(/^FLEX\s+CHARGER\s+/i, 'FLX-')
    .replace(/\bIPHONE\s+/i, '')
    .replace(/\bSAMSUNG\s+/i, 'SAM-')
    .replace(/\bPRO\s+MAX\b/g, 'PM')
    .replace(/\bPRO\b/g, 'P')
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9-]/g, '')
    .substring(0, 10);

  if (!clean) clean = 'PART';

  const cargoTag = (shippingMethod || '').toLowerCase().includes('sea') ? 'SEA' : 'AIR';

  let compTag = '';
  if (companyName && companyName.trim()) {
    const cClean = companyName
      .trim()
      .toUpperCase()
      .replace(/\bCOMPANY\b/g, '')
      .replace(/\s+/g, '')
      .replace(/[^A-Z0-9]/g, '')
      .substring(0, 6);
    if (cClean) compTag = `-${cClean}`;
  }

  const originTag = (origin || '').toLowerCase().includes('china') ? 'CHN' : 'DXB';

  let candidate = `${clean}-${cargoTag}${compTag}-${originTag}`;
  if (hasId(candidate)) {
    let suffix = 2;
    while (hasId(`${candidate}-${suffix}`)) {
      suffix++;
    }
    candidate = `${candidate}-${suffix}`;
  }

  return candidate;
}

/**
 * Sequential DX ID Generator (matches Google Sheet Col A "ID"):
 * e.g. "DX-000001" or "DX0001", scanning all existing catalog IDs to find max number + 1
 */
export function getNextSequentialDxId(
  existingParts: { id?: string }[] = [],
  preferredFormat: 'DX-000001' | 'DX0001' = 'DX-000001'
): string {
  let maxNum = 0;
  for (const p of existingParts) {
    if (!p.id) continue;
    const m = p.id.match(/^DX-?(\d+)/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  const nextNum = maxNum + 1;
  if (preferredFormat === 'DX-000001' || maxNum >= 10000) {
    return `DX-${String(nextNum).padStart(6, '0')}`;
  }
  return `DX${String(nextNum).padStart(4, '0')}`;
}

export const INITIAL_DATA: Record<string, [string, number, number][]> = {
  "iPhone LCD": [
    ["LCD IPHONE X8 +", 17.5, 4.97],
    ["LCD IPHONE X7 +", 17.5, 5.0],
    ["LCD IPHONE X7 G", 16.2, 5.0],
    ["LCD IPHONE X8 G", 16.2, 5.0],
    ["LCD IPHONE DD X13 PRO", 117.0, 32.6],
    ["LCD IPHONE DD X13 PRO MAX", 115.0, 32.02],
    ["LCD IPHONE DD X14 PRO MaX", 121.0, 33.65],
    ["LCD IPHONE DD X15 PRO MaX", 121.0, 33.57],
    ["LCD IPHONE DD X16 PRO MaX", 134.0, 37.1],
    ["LCD IPHONE DD X17 PRO MaX", 154.0, 42.6],
    ["LCD IPHONE GX X11", 23.8, 6.7],
    ["LCD IPHONE GX X11 PRO", 68.5, 19.3],
    ["LCD IPHONE GX X11 PRO MAX", 81.0, 22.75],
    ["LCD IPHONE GX X12 PRO / X12", 76.5, 21.44],
    ["LCD IPHONE GX X12 PRO MAX", 105.0, 29.3],
    ["LCD IPHONE GX X13", 89.0, 24.9],
    ["LCD IPHONE GX X13 PRO", 96.0, 26.8],
    ["LCD IPHONE GX X13 PRO MAX", 103.0, 28.75],
    ["LCD IPHONE GX X14 PRO", 97.0, 27.28],
    ["LCD IPHONE GX X14", 92.0, 25.75],
    ["LCD IPHONE GX X14 PRO MAX", 97.0, 27.1],
    ["LCD IPHONE GX X15", 97.0, 27.1],
    ["LCD IPHONE GX X15 PRO", 94.0, 26.5],
    ["LCD IPHONE GX X15 PRO MAX", 97.0, 27.1],
    ["LCD IPHONE GX X16 PRO MaX", 134.0, 37.4],
    ["LCD IPHONE GX XR", 23.8, 6.7],
    ["LCD IPHONE GX XS", 58.5, 16.8],
    ["LCD IPHONE GX XS MaX", 78.0, 22.1],
    ["LCD IPHONE JH X", 35.8, 10.6],
    ["LCD IPHONE JH X11 PRO", 47.5, 13.8],
    ["LCD IPHONE JH X11 PRO MAX", 47.5, 13.5],
    ["LCD IPHONE JH X12 PRO", 44.5, 12.7],
    ["LCD IPHONE JH X12 PRO MAX", 62.5, 17.7],
    ["LCD IPHONE JH X13 PRO", 52.0, 15.0],
    ["LCD IPHONE JH X13 PRO MAX", 58.0, 16.5],
    ["LCD IPHONE JH X14 PRO MAX", 65.5, 18.45],
    ["LCD IPHONE JH X16 PRO MAX", 99.0, 27.8],
    ["LCD IPHONE JH XS MAX", 44.0, 12.7],
    ["LCD IPHONE ZY X", 23.5, 6.6],
    ["LCD IPHONE ZY X11 PRO", 28.5, 8.4],
    ["LCD IPHONE ZY X11 PRO MAX", 29.2, 8.2],
    ["LCD IPHONE ZY X12 PRO", 29.0, 8.6],
    ["LCD IPHONE ZY X12 PRO MAX", 32.5, 9.06],
    ["LCD IPHONE ZY X13", 29.5, 8.6],
    ["LCD IPHONE ZY X13 PRO", 37.5, 11.1],
    ["LCD IPHONE ZY X13 PRO MAX", 43.0, 11.9],
    ["LCD IPHONE ZY X14", 31.5, 9.2],
    ["LCD IPHONE ZY X14 pluse", 38.0, 10.95],
    ["LCD IPHONE ZY X14 PRO", 39.5, 11.4],
    ["LCD IPHONE ZY X14 PRO MAX", 43.0, 11.92],
    ["LCD IPHONE ZY X15 PRO MAX", 42.5, 12.2],
    ["LCD IPHONE ZY Xs", 23.8, 7.3],
    ["LCD IPHONE ZY XS MAX", 27.0, 7.6],
    ["LCD IPHONE DD X17 PRO", 154.0, 42.56]
  ],
  "Samsung LCD": [
    ["LCD SAM A175 INCEL Caa NF", 19.4, 5.5],
    ["LCD SAM A155 INCEL WF BRAND", 37.0, 10.78],
    ["LCD SAM A165 INCEL WF BRAND", 41.0, 11.8],
    ["LCD SAM A175 INCEL WF BRAND", 42.0, 12.0],
    ["LCD SAM A24 INCEL WF BRAND", 37.0, 10.78],
    ["LCD SAM A345 INCEL WF BRAND", 41.0, 11.87],
    ["LCD SAM A25 INCEL WF BRAND", 39.0, 11.2],
    ["LCD SAM A17 INCEL WF", 22.0, 6.19],
    ["LCD SAM M15 INCEL NF caa", 19.4, 5.5],
    ["LCD SAM M15 WF caa", 23.7, 6.7],
    ["LCD SAM M16 4G INCEL NF caa", 19.4, 5.5],
    ["LCD SAM M16 4G INCEL wf caa", 22.8, 6.91],
    ["LCD SAM M32 INCELCD WF Caa", 22.8, 6.4],
    ["LCD SAM A155f/ A15 4G/5G wf", 21.3, 6.0],
    ["LCD SAM A165 / A16 4G wf", 21.5, 6.06],
    ["LCD SAM A20 / A205F / M10S", 19.0, 5.4],
    ["LCD SAM A225f / A22 4G", 20.7, 5.8],
    ["LCD SAM A245F / A24 4G", 23.8, 6.7],
    ["LCD SAM A256B / A25 5G", 23.0, 6.5],
    ["LCD SAM A266B / A26 5G", 29.0, 8.5],
    ["LCD SAM A30 / A305F", 21.5, 6.01],
    ["LCD SAM A307 / A307F", 19.0, 5.4],
    ["LCD SAM A315F / A31", 20.6, 5.8],
    ["LCD SAM A325F / A32 4G", 21.3, 6.0],
    ["LCD SAM A336 / A33 5G", 28.0, 7.8],
    ["LCD SAM A346B / A34 5G", 27.6, 7.7],
    ["LCD SAM A356 / A35 5G", 30.2, 8.4],
    ["LCD SAM A366B / A36 5G", 33.0, 9.8],
    ["LCD SAM A515F / A51", 21.5, 6.06],
    ["LCD SAM A525F / A52", 26.5, 7.4],
    ["LCD SAM A536B / A53 5G", 27.5, 8.2],
    ["LCD SAM A546B / A54 5G", 31.5, 8.8],
    ["LCD SAM A556B / A55 5G", 31.5, 9.2],
    ["LCD SAM A566B / A56 5G", 37.0, 10.7],
    ["LCD SAM A70 / A705F", 21.7, 6.61],
    ["LCD SAM A715F / A71", 23.0, 6.5],
    ["LCD SAM A725f / A72 4G", 28.0, 8.2],
    ["LCD SAM A736B / A73 5G", 29.5, 8.6],
    ["LCD SAM A750F / A7 (TFT)", 19.2, 5.9],
    ["LCD SAM J600F / J6", 16.3, 5.0],
    ["LCD SAM A6 +", 18.8, 5.8],
    ["LCD SAM J810F / J8", 16.0, 5.0],
    ["LCD SAM M22 5F", 22.5, 6.33],
    ["LCD SAM M30 / M30S", 18.5, 5.24],
    ["LCD SAM A17 Orginal  4G", 127.0, 35.3],
    ["LCD SAM A16 Orginal WF  4G", 149.0, 41.3],
    ["LCD SAM A17 Orginal  5G", 123.0, 34.21]
  ],
  "Redmi LCD": [
    ["LCD Redmi 9", 16.5, 5.18],
    ["LCD Redmi 9c", 15.4, 4.4],
    ["LCD Redmi 12c", 16.5, 5.1],
    ["LCD Redmi 13c", 16.5, 4.7],
    ["LCD Redmi 14c", 16.5, 4.7],
    ["LCD Redmi 9T", 16.3, 4.64],
    ["LCD redmi a5", 17.5, 5.45],
    ["LCD Redmi NOTE 8", 15.9, 5.18],
    ["LCD Redmi a2 pLuse", 16.0, 5.21],
    ["LCD Redmi 10c", 16.5, 5.2],
    ["LCD Redmi NOTE 11e , redmi 10 5g", 17.8, 5.5],
    ["LCD Redmi Note 10 4g", 16.9, 5.3],
    ["LCD Redmi note 9 PRO", 17.0, 5.48],
    ["LCD Redmi 12", 18.0, 5.1],
    ["LCD redmi a3", 17.0, 5.31],
    ["LCD Redmi 10", 18.8, 5.8],
    ["LCD Redmi 15c Two cable", 18.2, 5.66],
    ["LCD Redmi note 9", 17.3, 5.39],
    ["LCD Redmi Note 10 5G", 19.0, 5.83],
    ["LCD Redmi Note 10 PRO 4G", 19.2, 5.43],
    ["LCD Redmi Note 13", 19.4, 5.49],
    ["LCD redmi 13", 18.5, 5.89],
    ["LCD Redmi Note 11S", 18.5, 5.72],
    ["LCD Redmi Note 13 PRO", 21.0, 6.32],
    ["LCD Redmi NOTE 12", 19.2, 5.43],
    ["LCD Redmi 15c one cable", 23.5, 7.0],
    ["LCD redmi a5 uk", 23.5, 7.08]
  ],
  "Infinix / Tecno LCD": [
    ["LCD INFINIX X665 , Hot 12i , SAM art 6", 15.9, 5.01],
    ["LCD INFINIX X655", 15.5, 4.87],
    ["LCD INFINIX X650", 15.0, 4.69],
    ["LCD INFINIX X612", 17.25, 5.55],
    ["LCD TECNO KM4 , hot 60i", 18.2, 5.66],
    ["LCD TECNO KJ6 , Spark 20 PRO", 18.5, 5.89],
    ["LCD TECNO KJ7 , Spark 20 PRO +", 26.0, 7.76],
    ["LCD TECNO ki7", 18.2, 5.16],
    ["LCD INFINIX X6725 , SAM ART 10", 18.2, 5.16],
    ["LCD INFINIX X663", 18.8, 5.32],
    ["LCD TECNO LC6", 15.1, 4.76],
    ["LCD TECNO KL6", 17.8, 5.55],
    ["LCD TECNO KL4", 17.3, 5.56],
    ["LCD INFINIX KM7, SPARK 40 PRO , HOT 60 PRO +", 30.0, 8.17],
    ["LCD ITEL A60", 15.9, 4.53],
    ["LCD INFINIX X689", 17.3, 5.36],
    ["LCD INFINIX X680", 17.9, 5.73],
    ["LCD INFINIX X6720 , SAM art 9", 18.2, 5.16],
    ["LCD INFINIX X657 , SMART 5", 15.2, 4.74],
    ["LCD INFINIX X6525 , Smart 8 , bg6", 16.8, 4.78],
    ["LCD INFINIX Bg6 caa", 16.3, 5.05],
    ["LCD INFINIX X688", 17.3, 5.39],
    ["LCD INFINIX X6517 , SMart 7", 15.9, 4.53],
    ["LCD INFINIX X693", 17.8, 5.5],
    ["LCD TECNO COMMON 15 X660", 18.5, 5.89],
    ["LCD TECNO COMMON 15 PRO X660", 17.2, 5.37],
    ["LCD TECNO CK6", 21.0, 6.57],
    ["LCD TECNO BD4", 15.9, 4.93],
    ["LCD INFINIX  SMART 20 / KN8 / SPARK 50", 20.3, 6.13],
    ["LCD INFINIX X682", 19.0, 6.03],
    ["LCD TECNO KL7 , hote 50 pro", 80.5, 22.63],
    ["LCD TECNO Km7 , hote 40 pro pluse", 17.3, 5.56],
    ["LCD TECNO KL6 / x6882", 17.8, 5.55],
    ["LCD INFINIX X6720 , Smart 9", 18.2, 5.16]
  ],
  "Honor LCD": [
    ["LCD HONOR 50 LITE 4G / NOVA 8I", 20.0, 6.1],
    ["LCD HONOR X5c", 17.5, 5.45],
    ["LCD HONOR X6 5G", 16.5, 5.35],
    ["LCD HONOR X6A", 16.1, 5.07],
    ["LCD HONOR X6B", 16.1, 5.24],
    ["LCD HONOR X6C", 18.2, 5.61],
    ["LCD HONOR X7", 17.2, 5.39],
    ["LCD HONOR X7A", 17.4, 5.34],
    ["LCD HONOR X7B", 21.5, 6.71],
    ["LCD HONOR X7C", 18.2, 5.64],
    ["LCD HONOR X8", 17.2, 5.29],
    ["LCD HONOR X8A / 90 lite", 17.3, 5.39]
  ],
  "Motorola LCD": [
    ["LCD MOTOROLA E13", 17.1, 5.34],
    ["LCD MOTOROLA E20", 17.0, 5.31],
    ["LCD MOTOROLA e22", 17.5, 5.42],
    ["LCD MOTOROLA E40", 18.7, 5.95],
    ["LCD MOTOROLA G PLAY", 21.0, 6.37],
    ["LCD MOTOROLA G22", 18.3, 5.84],
    ["LCD MOTOROLA G23 , G13", 18.0, 5.55],
    ["LCD MOTOROLA G24", 17.8, 5.53],
    ["LCD MOTOROLA G pure", 19.3, 5.94],
    ["LCD MOTOROLA G30", 17.4, 5.44],
    ["LCD MOTOROLA e15", 19.0, 5.86],
    ["LCD MOTOROLA G31", 19.5, 6.16],
    ["LCD MOTOROLA G32", 20.7, 6.29],
    ["LCD MOTOROLA G34", 19.3, 5.94],
    ["LCD MOTOROLA G40", 18.7, 5.95],
    ["LCD MOTOROLA G53", 18.7, 5.95],
    ["LCD MOTOROLA G54", 22.0, 6.59],
    ["LCD MOTOROLA G64", 19.56, 6.18],
    ["LCD MOTOROLA G8 power", 24.0, 7.39],
    ["LCD MOTOROLA G84", 23.5, 7.01],
    ["LCD MOTOROLA e7 power", 17.2, 5.54],
    ["LCD MOTOROLA G06", 21.1, 6.43]
  ],
  "Oppo LCD": [
    ["LCD Oppo A15 2020", 15.5, 4.42],
    ["LCD Oppo A16 2020", 15.8, 4.51],
    ["LCD oppo A17", 16.6, 4.72],
    ["LCD oppo A1K", 15.3, 5.02],
    ["LCD oppo a52 4g 2020", 16.5, 5.15],
    ["LCD oppo A53", 15.8, 4.91],
    ["LCD Oppo A54 4G", 16.7, 5.2],
    ["LCD Oppo A54 5G", 19.3, 5.86],
    ["LCD oppo a76", 17.0, 5.48],
    ["LCD oppo a78 , reno 8", 19.3, 5.46],
    ["LCD Oppo A9 2020 / A31", 15.5, 5.07],
    ["LCD Oppo A93 4G", 22.0, 6.19],
    ["LCD Oppo A94 4G", 17.3, 4.91],
    ["LCD Oppo A96", 19.2, 5.91],
    ["LCD Oppo A98 5G , Realme c55", 18.8, 5.32],
    ["LCD oppo F11", 16.0, 5.21],
    ["LCD oppo F11 PRO", 21.0, 6.57],
    ["LCD oppo F15", 17.0, 5.33],
    ["LCD Oppo Reno 5", 19.6, 6.19]
  ],
  "Huawei LCD": [
    ["LCD HUAWIE Y6 2019", 15.8, 5.16],
    ["LCD HUAWIE P30 Lite", 16.0, 5.04],
    ["LCD HUAWIE Y70", 17.0, 5.48],
    ["LCD HUAWIE P40 Lite", 17.8, 5.7],
    ["LCD HUAWIE P SMART 2019", 15.5, 4.87],
    ["LCD HUAWIE P20 Lite", 18.5, 5.89],
    ["LCD HUAWIE Y9 prime 2019", 16.7, 5.2],
    ["LCD HUAWIE y7A 2020", 17.0, 5.48],
    ["LCD HUAWIE Y9A", 17.0, 5.48],
    ["LCD HUAWIE Y9 2019", 17.2, 5.29]
  ],
  "Samsung LCD (ORG)": [
    ["LCD SAM A105", 18.5, 5.14],
    ["LCD SAM A107", 18.5, 5.14],
    ["LCD SAM A03 CORE", 19.5, 5.41],
    ["LCD SAM A12", 19.8, 5.5],
    ["LCD SAM A025", 19.5, 5.41],
    ["LCD SAM A047", 19.5, 5.41],
    ["LCD SAM A04E", 19.5, 5.41],
    ["LCD SAM A135", 19.8, 5.5],
    ["LCD SAM M127", 20.0, 5.55],
    ["LCD SAM A145", 22.4, 6.2],
    ["LCD SAM A217", 20.3, 5.63],
    ["LCD SAM A11", 21.0, 5.82],
    ["LCD SAM A146", 21.0, 5.82],
    ["LCD SAM A055", 21.0, 5.82],
    ["LCD SAM A235", 21.5, 5.96],
    ["LCD SAM M336", 21.5, 5.96],
    ["LCD SAM A065", 21.8, 6.04],
    ["LCD SAM A07", 22.8, 6.31],
    ["LCD SAM A057", 23.0, 6.37],
    ["LCD SAM J4 +", 20.5, 5.7],
    ["LCD SAM A207", 22.4, 6.2]
  ],
  "Vivo / ZTE / Realme LCD": [
    ["LCD VIVO Y04", 18.0, 5.55],
    ["LCD VIVO Y03", 16.5, 5.1],
    ["LCD VIVO V50", 20.5, 6.19],
    ["LCD VIVO V80", 37.0, 10.68],
    ["LCD VIVO Y20", 16.0, 4.96],
    ["LCD VIVO Y21", 15.7, 4.88],
    ["LCD VIVO Y29", 22.5, 6.78],
    ["LCD ZTE A76/A56", 19.5, 5.99],
    ["LCD ZTE C35e", 18.7, 5.78],
    ["LCD ZTE V80 MAX", 25.0, 7.46],
    ["LCD ZTE V50", 20.5, 6.44],
    ["LCD ZTE C35", 18.8, 5.97],
    ["LCD ZTE A55 / A35", 18.7, 5.7],
    ["LCD REALMEC53", 17.7, 5.02],
    ["LCD REALMEC35", 15.4, 4.8],
    ["LCD REALMEC61", 17.2, 5.34],
    ["LCD REALMEC21Y", 16.1, 4.99],
    ["LCD REALMEC30", 16.2, 5.09],
    ["LCD REALMEC21", 15.9, 4.93],
    ["LCD REALMEC65", 16.9, 5.3],
    ["LCD REALME9 PRO , 1+", 21.0, 6.57]
  ],
  "iPhone Battery": [
    ["BATTERY IPHONE X14", 13.5, 4.53],
    ["BATTERY IPHONE X16 PRO MAX", 27.0, 7.96],
    ["BATTERY IPHONE X13", 11.8, 3.82],
    ["BATTERY IPHONE X", 11.0, 3.2],
    ["BATTERY IPHONE X11", 10.8, 3.14],
    ["BATTERY IPHONE X11 PRO MAX", 16.5, 4.7],
    ["BATTERY IPHONE X11 PRO", 14.8, 4.88],
    ["BATTERY IPHONE X12 PRO MAX", 15.2, 4.34],
    ["BATTERY IPHONE X12PRO", 11.0, 3.2],
    ["BATTERY IPHONE X13 PRO", 16.5, 5.2],
    ["BATTERY IPHONE X13 PRO MAX", 16.5, 4.7],
    ["BATTERY IPHONE X14 PRO MAX", 17.3, 4.91],
    ["BATTERY IPHONE X14 PRO", 16.2, 5.26],
    ["BATTERY IPHONE X15 PRO MAX", 17.5, 5.37],
    ["BATTERY IPHONE X6+", 7.7, 2.95],
    ["BATTERY IPHONE X6S", 7.7, 2.95],
    ["BATTERY IPHONE X7 +", 7.5, 2.24],
    ["BATTERY IPHONE X7 G", 7.5, 2.89],
    ["BATTERY IPHONE X8 +", 7.7, 2.3],
    ["BATTERY IPHONE X8 G", 7.7, 2.95],
    ["BATTERY IPHONE Xr", 9.8, 3.27],
    ["BATTERY IPHONE Xs maX", 11.5, 3.33]
  ],
  "Samsung Battery": [
    ["BATTERY SAM  A34", 1.86, 2.4],
    ["BATTERY SAM  A16", 1.86, 2.4],
    ["BATTERY SAM  A20", 1.86, 2.4],
    ["BATTERY SAM  M13", 1.86, 2.4],
    ["BATTERY SAM  A26", 1.86, 2.4],
    ["BATTERY SAM  A56", 1.86, 2.4],
    ["BATTERY SAM  M32", 1.86, 2.4],
    ["BATTERY SAM  A70", 1.86, 2.4],
    ["BATTERY SAM  A17", 1.86, 2.4],
    ["BATTERY SAM  A10", 1.86, 2.4],
    ["BATTERY SAM  A04", 1.86, 2.4],
    ["BATTERY SAM  A057", 1.86, 2.4],
    ["BATTERY SAM  A05", 1.86, 2.4],
    ["BATTERY SAM  A12", 1.86, 2.4],
    ["BATTERY SAM  A31", 1.86, 2.4],
    ["BATTERY SAM  A025", 1.86, 2.4],
    ["BATTERY SAM  A15", 1.86, 2.4],
    ["BATTERY SAM  A51", 1.86, 2.4],
    ["BATTERY SAM  A107", 1.86, 2.4],
    ["BATTERY SAM  A13", 1.86, 2.4],
    ["BATTERY SAM  A146B", 1.86, 2.4],
    ["BATTERY SAM  A06", 1.86, 2.4]
  ],
  "Redmi Battery": [
    ["BATTERY REDMI 13C", 1.86, 3.2],
    ["BATTERY REDMI 10", 1.86, 3.2],
    ["BATTERY INFINIX SAMART 8", 1.86, 3.2],
    ["BATTERY HUAWIE Y7 2019", 1.94, 3.2],
    ["BATTERY INFINIX SAMART 9", 1.94, 3.2],
    ["BATTERY REDMI 9C", 2.07, 3.2],
    ["BATTERY REDMI 9T", 2.15, 3.2],
    ["BATTERY REDMI NOTE 10", 2.15, 3.2],
    ["BATTERY HUAWIE Y9 PRIME", 2.15, 3.2],
    ["BATTERY INFINIX SAMART 10", 2.15, 3.2],
    ["BATTERY REDMI NOTE 12", 2.15, 3.2],
    ["BATTERY REDMI 12", 2.15, 3.2],
    ["BATTERY REDMI NOTE 10 PRO", 5.32, 3.2]
  ],
  "iPhone Backglass": [
    ["BACKGLASS IPHONE X14 PRO MAX", 1.2, 1.3],
    ["BACKGLASS IPHONE X13 PRO MAX", 1.2, 1.3],
    ["BACKGLASS IPHONE X12 PRO MAX", 1.2, 1.3],
    ["BACKGLASS IPHONE X14", 0.63, 0.73],
    ["BACKGLASS IPHONE XXS", 0.55, 0.65],
    ["BACKGLASS IPHONE XXS MAX", 0.65, 0.75],
    ["BACKGLASS IPHONE X11 PRO MAX", 1.2, 1.3],
    ["BACKGLASS IPHONE X15 PRO", 1.2, 1.3],
    ["BACKGLASS IPHONE X15", 1.2, 1.3],
    ["BACKGLASS IPHONE X14 PRO", 1.2, 1.3],
    ["BACKGLASS IPHONE X12 PRO", 1.2, 1.3],
    ["BACKGLASS IPHONE X11 PRO", 1.2, 1.3],
    ["BACKGLASS IPHONE X8+", 0.53, 0.63],
    ["BACKGLASS IPHONE X13", 0.63, 0.73],
    ["BACKGLASS IPHONE X12", 0.63, 0.73],
    ["BACKGLASS IPHONE X11", 0.63, 0.73],
    ["BACKGLASS IPHONE XXR", 0.45, 0.55],
    ["BACKGLASS IPHONE X16 PRO MAX", 1.2, 1.3]
  ],
  "Samsung Covers": [
    ["COVER SAM  A022", 0.62, 0.75],
    ["COVER SAM A10", 0.62, 0.75],
    ["COVER SAM A2 CORE", 0.62, 0.75],
    ["COVER SAM  A025", 1.02, 1.15],
    ["COVER SAM A03 CORE", 1.2, 1.33],
    ["COVER SAM A03", 1.02, 1.15],
    ["COVER SAM A047", 1.12, 1.25],
    ["COVER SAM A04E", 1.15, 1.28],
    ["COVER SAM A11", 0.99, 1.12],
    ["COVER SAM A12", 1.1, 1.23],
    ["COVER SAM A14 4G", 1.1, 1.23],
    ["COVER SAM A145P", 1.1, 1.23],
    ["COVER SAM M12", 1.12, 1.25],
    ["COVER SAM A16 4G", 1.22, 1.35],
    ["COVER SAM A13 4G", 1.2, 1.33],
    ["COVER SAM A107", 1.38, 1.51],
    ["COVER SAM A217", 1.8, 1.93],
    ["COVER SAM A057", 1.99, 2.12],
    ["COVER SAM A05", 1.9, 2.03],
    ["COVER SAM A06", 1.99, 2.12],
    ["COVER SAM A07", 2.22, 2.35],
    ["COVER SAM A32 4G", 1.99, 2.12],
    ["COVER SAM A15 4G", 2.1, 2.23]
  ],
  "iPhone Flex Charger": [
    ["FLEX CHARGER IPHONE X14 PRO", 6.5, 6.5],
    ["FLEX CHARGER IPHONE X12 PRO MAX", 7.0, 7.0],
    ["FLEX CHARGER IPHONE X14 PRO MAX", 7.0, 7.0],
    ["FLEX CHARGER IPHONE X13 PRO MAX", 6.0, 6.0],
    ["FLEX CHARGER IPHONE X11 PRO MAX", 13.0, 13.0],
    ["FLEX CHARGER IPHONE X11", 3.0, 3.0],
    ["FLEX CHARGER IPHONE X15 PRO MAX", 8.5, 8.5],
    ["FLEX CHARGER IPHONE X7+", 2.0, 2.0],
    ["FLEX CHARGER IPHONE X15", 5.0, 5.0],
    ["FLEX CHARGER IPHONE XXS MAX", 3.0, 3.0],
    ["FLEX CHARGER IPHONE X14", 4.0, 4.0]
  ],
  "Samsung Flex Charger": [
    ["FLEX CHARGER A72", 3.87, 4.0],
    ["FLEX CHARGER A70", 1.83, 1.96],
    ["FLEX CHARGER A26", 0.61, 0.74],
    ["FLEX CHARGER A25", 0.5, 0.63],
    ["FLEX CHARGER A73", 3.47, 3.6],
    ["FLEX CHARGER A04", 0.47, 0.6],
    ["FLEX CHARGER A52", 4.37, 4.5],
    ["FLEX CHARGER A73 NORMAL", 3.47, 3.6],
    ["FLEX CHARGER SAM  A11", 0.56, 0.56],
    ["FLEX CHARGER SAM  A107 M16", 0.56, 0.56],
    ["FLEX CHARGER SAM  A107 M15", 0.56, 0.56],
    ["FLEX CHARGER SAM  A307", 0.56, 0.56],
    ["FLEX CHARGER SAM  A057", 0.6, 0.6],
    ["FLEX CHARGER SAM  A02", 0.6, 0.6],
    ["FLEX CHARGER SAM  A04E", 0.6, 0.6],
    ["FLEX CHARGER SAM  A03 CORE", 0.6, 0.6],
    ["FLEX CHARGER SAM  A03", 0.6, 0.6],
    ["FLEX CHARGER SAM  A025", 0.6, 0.6],
    ["FLEX CHARGER SAM  A047", 0.6, 0.6],
    ["FLEX CHARGER SAM  A31", 0.6, 0.6],
    ["FLEX CHARGER SAM  A22", 0.6, 0.6],
    ["FLEX CHARGER SAM  M13", 0.6, 0.6],
    ["FLEX CHARGER SAM  A207 M14", 0.6, 0.6],
    ["FLEX CHARGER SAM  A207 M12", 0.6, 0.6],
    ["FLEX CHARGER SAM  A30", 0.6, 0.6],
    ["FLEX CHARGER SAM  A146B", 0.6, 0.6],
    ["FLEX CHARGER SAM  A145P", 0.6, 0.6],
    ["FLEX CHARGER SAM  A20", 0.6, 0.6],
    ["FLEX CHARGER SAM  A15", 0.6, 0.6],
    ["FLEX CHARGER SAM  A13", 0.6, 0.6],
    ["FLEX CHARGER SAM  A12", 2.25, 0.43],
    ["FLEX CHARGER SAM  A32 4G", 0.6, 0.6],
    ["FLEX CHARGER SAM  A32 5G", 0.61, 0.61],
    ["FLEX CHARGER SAM  A05", 0.62, 0.62],
    ["FLEX CHARGER SAM  A25", 0.63, 0.63],
    ["FLEX CHARGER SAM  A17 UK", 0.67, 0.67],
    ["FLEX CHARGER SAM  A06 UK", 0.67, 0.67],
    ["FLEX CHARGER SAM  A51", 0.73, 0.73],
    ["FLEX CHARGER SAM  A16 UK", 0.73, 0.73],
    ["FLEX CHARGER SAM  A107 UK", 0.77, 0.77],
    ["FLEX CHARGER SAM  A33", 0.9, 0.9],
    ["FLEX CHARGER SAM  A34", 0.91, 0.91],
    ["FLEX CHARGER SAM  A35", 0.93, 0.93],
    ["FLEX CHARGER SAM  A23", 1.66, 1.66],
    ["FLEX CHARGER SAM  A72", 4.0, 4.0],
    ["FLEX CHARGER SAM A57", 12.0, 1.86],
    ["FLEX CHARGER SAM A37", 11.5, 1.79],
    ["FLEX CHARGER SAM A56", 11.0, 1.72],
    ["FLEX CHARGER SAM A55", 5.7, 0.94],
    ["FLEX CHARGER SAM  A10", 2.2, 0.42],
    ["FLEX CHARGER SAM M32 4G", 4.5, 0.76],
    ["FLEX CHARGER SAM A24", 3.8, 0.66],
    ["FLEX CHARGER SAM A22 5G", 3.7, 0.64]
  ],
  "iPhone Sensor / Speaker": [
    ["SPEAKER IPHONE X 11PRO", 3.53, 4.0],
    ["SPEAKER IPHONE XXS MAX", 2.92, 3.5],
    ["SPEAKER IPHONE XXS", 2.68, 3.2],
    ["SPEAKER IPHONE XXR", 2.8, 3.2],
    ["SPEAKER IPHONE XX", 2.61, 3.2],
    ["SENSOR 13 PRO MAX", 2.65, 3.5],
    ["SENSOR +SPEAKER 13 PRO MAX", 3.04, 4.0],
    ["SPEAKER IPHONE X12 PRO MAX", 3.61, 4.0],
    ["SPEAKER IPHONE X11 PRO MAX", 3.8, 4.0],
    ["SENSOR 15 PRO MAX", 1.12, 3.0]
  ],
  "Samsung SIM Tray": [
    ["SIM SAM A04E", 0.15, 0.28],
    ["SIM SAM A25", 0.15, 0.28],
    ["SIM SAM A14", 0.15, 0.28],
    ["SIM SAM A11", 0.15, 0.28],
    ["SIM SAM A13", 0.15, 0.28],
    ["SIM SAM A56", 0.15, 0.28],
    ["SIM SAM A26", 0.15, 0.28],
    ["SIM SAM A23", 0.15, 0.28],
    ["SIM SAM A55", 0.15, 0.28],
    ["SIM SAM A17", 0.15, 0.28],
    ["SIM SAM A057", 0.15, 0.28],
    ["SIM SAM A15", 0.15, 0.28],
    ["SIM SAM A73", 0.15, 0.28],
    ["SIM SAM A31", 0.15, 0.28],
    ["SIM SAM A217", 0.15, 0.28],
    ["SIM SAM A53", 0.15, 0.28],
    ["SIM SAM A70", 0.15, 0.28],
    ["SIM SAM A71", 0.15, 0.28],
    ["SIM SAM M33", 0.15, 0.28],
    ["SIM SAM A72", 0.15, 0.28],
    ["SIM SAM A107", 0.15, 0.28],
    ["SIM SAM A105", 0.15, 0.28],
    ["SIM SAM A03 CORE", 0.15, 0.28],
    ["SIM SAM A12", 0.15, 0.28],
    ["BIRTA SWICH SAM A12", 0.22, 0.28],
    ["BIRTA SWICH SAM 15", 0.22, 0.28],
    ["MIC CHINES", 0.02, 0.28]
  ],
  "Samsung Cable": [
    ["CABLE SAM A32", 0.5, 0.7],
    ["CABLE SAM A55", 0.5, 0.7],
    ["CABLE SAM A50", 0.5, 0.7],
    ["CABLE SAM A22", 0.5, 0.7],
    ["CABLE SAM A71", 0.5, 0.7],
    ["CABLE SAM A16", 1.8, 1.8],
    ["CABLE SAM A51", 1.8, 0.7],
    ["CABLE SAM A17", 0.5, 0.7],
    ["CABLE SAM A31", 0.5, 0.7],
    ["CABLE SAM A34", 0.5, 0.7],
    ["SALATORE HOVER", 1.6, 0.7],
    ["GACAN HOVER", 2.6, 0.7],
    ["CABLE SAM A15", 1.75, 1.75],
    ["CABLE SAM A53", 2.0, 2.0],
    ["CABLE SAM A52", 1.8, 1.8]
  ],
  "USB (Samsung & Others)": [
    ["USB BMB", 0.01, 0.04],
    ["USB TECNO NEW", 0.015, 0.04],
    ["USB A03 CORE", 0.016, 0.04],
    ["USB A105", 0.02, 0.04],
    ["USB RAYAN", 0.05, 0.07],
    ["USB TECN T349", 0.029, 0.04],
    ["USB A107", 0.03, 0.04],
    ["USB BG6", 0.048, 0.06],
    ["USB A12", 0.06, 0.07],
    ["USB A11", 0.077, 0.085],
    ["USB A057", 0.12, 0.015]
  ],
  "Charging Pins (Mini)": [
    ["BMB 15 PIN", 0.65, 1.1],
    ["BMB 3310", 1.0, 1.1],
    ["RUMAAN 14 PIN", 1.0, 1.1],
    ["TECNO T302", 2.25, 0.71],
    ["BMB 230", 1.15, 1.1],
    ["BMB 310 17PIN", 1.0, 1.1],
    ["TECNO T528", 1.05, 1.1],
    ["HORMUUD 18PIN", 1.0, 1.1],
    ["SAHAL 16 PIN", 1.0, 1.1],
    ["RAYAN 20 PIN", 1.0, 1.1],
    ["BMB 330 37PIN", 1.0, 1.1],
    ["TECNO T349 16PIN", 0.65, 0.7],
    ["TECNO 20PIN", 0.65, 1.1],
    ["TECNO T402", 0.82, 0.9]
  ],
  "Samsung Fingerprint Sensors": [
    ["FINGER  SAM A16", 1.56, 1.56],
    ["FINGER  SAM A057", 1.3, 1.3],
    ["FINGER  SAM A23", 0.4, 0.4],
    ["FINGER  SAM A15", 0.36, 0.36],
    ["FINGER  SAM A12", 1.15, 0.32],
    ["FINGER  SAM A14", 0.18, 0.18]
  ],
  "Samsung Switches": [
    ["SWICH SAM A16", 0.19, 0.19],
    ["SWICH SAM A037", 0.18, 0.18],
    ["SWICH SAM A14", 0.18, 0.18],
    ["SWICH SAM A03 CORE", 0.18, 0.18],
    ["SWICH SAM A107", 0.18, 0.18],
    ["SWICH SAM A025", 0.18, 0.18],
    ["SWICH SAM A105", 0.18, 0.18],
    ["SWICH SAM A207", 0.18, 0.18],
    ["VOLUME A107", 0.18, 0.18],
    ["SWICH SAM A217", 0.18, 0.18],
    ["VOLUMEN A207", 0.18, 0.18],
    ["SWICH SMART 8", 0.29, 0.18],
    ["SWICH SMART 9", 0.3, 0.18],
    ["SWICH SMART 7", 0.3, 0.18]
  ],
  "Tools": [
    ["CUTTER WEYN MY723", 2.14, 2.44],
    ["HUUFAR A210 MaX", 55.8, 56.1],
    ["MICROSCOBE MOS300", 229.0, 229.3],
    ["ASTAANYO  GD900/7g", 0.22, 0.52],
    ["KASHWIITO 8199 /Y0.6 / ＋1.5 / 0.8", 0.8, 1.1],
    ["MYC210 SPARE", 1.47, 1.77],
    ["CUTTER Mechanic PWR", 11.0, 11.3],
    ["HEAT REMOVER Lanrui D6", 2.2, 2.5],
    ["HEAT REMOVER SPARE Lanrui U8", 3.15, 3.45],
    ["USB ROEVER Lanrui A98", 1.35, 1.65]
  ]
};

export const INITIAL_COMPAT: CompatItem[] = [
  { id: "c1", lcd: "Realme NOTE 60", fits: "REALME C61" },
  { id: "c2", lcd: "INFINIX HOT 60i", fits: "TECNO KM4 / SPARK GO 2" },
  { id: "c3", lcd: "INFINIX X6517", fits: "Ki5 / Spark 10 / itel A60 / Smart 7" },
  { id: "c4", lcd: "OPPO A60", fits: "Realme c65" },
  { id: "c5", lcd: "OPPO a58", fits: "OPPO a98 / Realme c55" },
  { id: "c6", lcd: "REDMI NOTE 10 pro", fits: "REDMI NOTE 13" },
  { id: "c7", lcd: "MOTOROLA G24", fits: "Motorola G14 / Motorola G04" },
  { id: "c8", lcd: "infinix X663", fits: "infinix Hot 30i" },
  { id: "c9", lcd: "REDMI 9A", fits: "REDMI 9c" },
  { id: "c10", lcd: "MOTOROLA G34", fits: "MOTOROLA G45" },
  { id: "c11", lcd: "MOTOROLA G14", fits: "MOTOROLA G54" },
  { id: "c12", lcd: "MOTOROLA G23", fits: "MOTOROLA G13" },
  { id: "c13", lcd: "REDMI A1+", fits: "REDMI A2+" },
  { id: "c14", lcd: "INFINIX X660", fits: "Common 15 pro" },
  { id: "c15", lcd: "MOTOROLA E20", fits: "MOTOROLA G30" },
  { id: "c16", lcd: "COMMOM 20", fits: "CK6" },
  { id: "c17", lcd: "OPPO a74", fits: "OPPO A94" },
  { id: "c18", lcd: "Tecno KL6", fits: "Infinix Hote 50 4g / X6882" },
  { id: "c19", lcd: "Redmi Note 10 4G", fits: "Redmi Note 11 pro" },
  { id: "c20", lcd: "Realme 9 pro / 8i", fits: "OPPO a96" },
  { id: "c21", lcd: "OPPO a53", fits: "Realme .7i" },
  { id: "c22", lcd: "Motorola G24", fits: "Motorala G04 / Motorola E14" },
  { id: "c23", lcd: "Tecno KJ6 , X6832", fits: "Infinix hote 40 pro / Infinix X6836 / X6832 / Spark 20 pro" },
  { id: "c24", lcd: "infinix x665", fits: "Infinix hote 12i / Smart 6" },
  { id: "c25", lcd: "Tecno kj7", fits: "Spark 20 pro +" },
  { id: "c26", lcd: "Tecno ki7", fits: "Spark 10 pro" },
  { id: "c27", lcd: "Tecno kl4", fits: "tecno Pop 9" },
  { id: "c28", lcd: "Tecno kl7", fits: "infinix Hote 50 pro" },
  { id: "c29", lcd: "Tecno km7", fits: "infinix Hote 50 pro +" },
  { id: "c30", lcd: "Smart 9", fits: "infinix X6720" },
  { id: "c31", lcd: "Smart 5", fits: "infinix x657" },
  { id: "c32", lcd: "Smart 8", fits: "infinix X6525" },
  { id: "c33", lcd: "infinix x660", fits: "Common 15 Pro" },
  { id: "c34", lcd: "Tecno Ck6", fits: "Commom 20" }
];

export const INITIAL_CHANGES: ChangeItem[] = [
  { cat: "IPhone / LCD", name: "LCD IPHONE DD X17 PRO", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A17 Orginal  4G", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A16 Orginal WF  4G", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A17 Orginal  5G", type: "new", oldD: null, oldUsd: null },
  { cat: "TECNO /  LCD", name: "LCD TECNO KL7 , hote 50 pro", type: "new", oldD: null, oldUsd: null },
  { cat: "TECNO /  LCD", name: "LCD TECNO Km7 , hote 40 pro pluse", type: "new", oldD: null, oldUsd: null },
  { cat: "TECNO /  LCD", name: "LCD TECNO KL6 / x6882", type: "new", oldD: null, oldUsd: null },
  { cat: "INFINIX /  LCD", name: "LCD INFINIX X6720 , Smart 9", type: "new", oldD: null, oldUsd: null },
  { cat: "MOTOROLA / LCD", name: "LCD MOTOROLA G06", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / LCD", name: "LCD SAM J4 +", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A207", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CABLE", name: "CABLE SAM A15", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CABLE", name: "CABLE SAM A53", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CABLE", name: "CABLE SAM A52", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / SWICH", name: "SWICH SMART 8", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / SWICH", name: "SWICH SMART 9", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / SWICH", name: "SWICH SMART 7", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A57", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A37", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A56", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A55", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM  A10", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM M32 4G", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A24", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM A22 5G", type: "new", oldD: null, oldUsd: null },
  { cat: "SAMSUNG / FINGER", name: "FINGER  SAM A12", type: "chg", oldD: 0.3, oldUsd: 0.3 },
  { cat: "SAMSUNG / FLEX CHARGER", name: "FLEX CHARGER SAM  A12", type: "chg", oldD: 0.6, oldUsd: 0.6 },
  { cat: "SAMSUNG / FLEX CABLE", name: "CABLE SAM A16", type: "chg", oldD: 0.5, oldUsd: 0.7 },
  { cat: "SAMSUNG / FLEX CABLE", name: "CABLE SAM A51", type: "chg", oldD: 0.5, oldUsd: 0.7 },
  { cat: "MINI / LCD", name: "TECNO T302", type: "chg", oldD: 0.78, oldUsd: 0.85 },
  { cat: "REALME / LCD", name: "LCD REALME9 PRO , 1+", type: "chg", oldD: 46280.2, oldUsd: 21.0 },
  { cat: "MOTOROLA / LCD", name: "LCD MOTOROLA G8 power", type: "chg", oldD: 18.6, oldUsd: 5.92 },
  { cat: "TECNO /  LCD", name: "LCD TECNO KL6", type: "chg", oldD: 20.3, oldUsd: 6.38 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A145", type: "chg", oldD: 20.0, oldUsd: 5.55 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A17 INCEL WF", type: "chg", oldD: 23.5, oldUsd: 6.6 },
  { cat: "IPhone / LCD", name: "LCD IPHONE GX X14 PRO", type: "chg", oldD: 102.0, oldUsd: 28.6 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A165 / A16 4G wf", type: "chg", oldD: 22.5, oldUsd: 6.3 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A515F / A51", type: "chg", oldD: 22.5, oldUsd: 6.3 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A70 / A705F", type: "chg", oldD: 22.5, oldUsd: 6.7 },
  { cat: "HUAWIE / LCD", name: "LCD HUAWIE P30 Lite", type: "chg", oldD: 15.5, oldUsd: 4.9 },
  { cat: "TECNO /  LCD", name: "LCD TECNO ki7", type: "chg", oldD: 18.8, oldUsd: 5.32 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A155f/ A15 4G/5G wf", type: "chg", oldD: 22.0, oldUsd: 6.2 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A325F / A32 4G", type: "chg", oldD: 22.0, oldUsd: 6.2 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM M16 4G INCEL wf caa", type: "chg", oldD: 23.5, oldUsd: 7.1 },
  { cat: "IPhone / LCD", name: "LCD IPHONE X8 +", type: "chg", oldD: 17.0, oldUsd: 4.8 },
  { cat: "MOTOROLA / LCD", name: "LCD MOTOROLA G24", type: "chg", oldD: 17.3, oldUsd: 5.39 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A155 INCEL WF BRAND", type: "chg", oldD: 38.0, oldUsd: 11.0 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A24 INCEL WF BRAND", type: "chg", oldD: 38.0, oldUsd: 11.0 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM M30 / M30S", type: "chg", oldD: 19.0, oldUsd: 5.4 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A345 INCEL WF BRAND", type: "chg", oldD: 42.0, oldUsd: 12.0 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A30 / A305F", type: "chg", oldD: 21.0, oldUsd: 5.9 },
  { cat: "HONOR / LCD", name: "LCD HONOR X7", type: "chg", oldD: 16.9, oldUsd: 5.21 },
  { cat: "IPhone / LCD", name: "LCD IPHONE DD X14 PRO MaX", type: "chg", oldD: 119.0, oldUsd: 33.1 },
  { cat: "IPhone / LCD", name: "LCD IPHONE DD X15 PRO MaX", type: "chg", oldD: 119.0, oldUsd: 33.0 },
  { cat: "REDMI / LCD", name: "LCD Redmi 15c Two cable", type: "chg", oldD: 18.5, oldUsd: 5.74 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM A12", type: "chg", oldD: 19.5, oldUsd: 5.41 },
  { cat: "IPhone / LCD", name: "LCD IPHONE ZY X12 PRO MAX", type: "chg", oldD: 33.0, oldUsd: 9.2 },
  { cat: "REDMI / LCD", name: "LCD Redmi 10c", type: "chg", oldD: 16.3, oldUsd: 5.29 },
  { cat: "INFINIX /  LCD", name: "LCD INFINIX X6525 , Smart 8 , bg6", type: "chg", oldD: 17.0, oldUsd: 4.83 },
  { cat: "IPhone / LCD", name: "LCD IPHONE ZY X14 PRO MAX", type: "chg", oldD: 43.5, oldUsd: 12.1 },
  { cat: "MOTOROLA / LCD", name: "LCD MOTOROLA G30", type: "chg", oldD: 17.6, oldUsd: 5.65 },
  { cat: "REDMI / LCD", name: "LCD Redmi NOTE 12", type: "chg", oldD: 19.0, oldUsd: 5.83 },
  { cat: "IPhone / LCD", name: "LCD IPHONE DD X13 PRO MAX", type: "chg", oldD: 114.0, oldUsd: 31.7 },
  { cat: "IPhone / LCD", name: "LCD IPHONE GX X12 PRO / X12", type: "chg", oldD: 76.0, oldUsd: 21.3 },
  { cat: "IPhone / LCD", name: "LCD IPHONE GX X11 PRO MAX", type: "chg", oldD: 81.0, oldUsd: 22.8 },
  { cat: "IPhone / LCD", name: "LCD IPHONE GX X13 PRO MAX", type: "chg", oldD: 103.0, oldUsd: 28.7 },
  { cat: "IPhone / LCD", name: "LCD IPHONE GX X14", type: "chg", oldD: 92.0, oldUsd: 25.7 },
  { cat: "IPhone / LCD", name: "LCD IPHONE JH X14 PRO MAX", type: "chg", oldD: 65.5, oldUsd: 18.4 },
  { cat: "IPhone / LCD", name: "LCD IPHONE ZY X14 pluse", type: "chg", oldD: 38.0, oldUsd: 11.0 },
  { cat: "SAMSUNG / LCD", name: "LCD SAM M22 5F", type: "chg", oldD: 22.5, oldUsd: 6.8 },
  { cat: "REDMI / LCD", name: "LCD Redmi Note 10 4g", type: "chg", oldD: 16.9, oldUsd: 5.45 },
  { cat: "TECNO /  LCD", name: "LCD TECNO KM4 , hot 60i", type: "chg", oldD: 18.2, oldUsd: 5.57 },
  { cat: "OPPO / LCD", name: "LCD Oppo A16 2020", type: "chg", oldD: 15.8, oldUsd: 5.16 },
  { cat: "OPPO / LCD", name: "LCD oppo F15", type: "chg", oldD: 17.0, oldUsd: 5.23 },
  { cat: "REALME / LCD", name: "LCD REALMEC65", type: "chg", oldD: 16.9, oldUsd: 5.45 }
];

export const INITIAL_COMPARE_ITEMS: CompareItem[] = [
  { img: "img01", name: "LCD Redmi 10c", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=19daFbXna2DOPjsMqxa7XEbnf4U-wG763&sz=w1000" },
  { img: "img02", name: "LCD Redmi 12c", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1kCIW-8-4s1KBq1S7eqcWcNHnWOruG3AZ&sz=w1000" },
  { img: "img03", name: "LCD Redmi 13c", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1OPzPrRLr47k7iQK41DSPdzLBUDGl04dY&sz=w1000" },
  { img: "img04", name: "LCD Redmi 14c", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=19jHBJnIUUc8LPm6u64nnRrx7ngUENBMy&sz=w1000" },
  { img: "img05", name: "LCD Redmi 15c", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1PNu_jINBiSN6FRUNM1Ub3R05y8nSFFRg&sz=w1000" },
  { img: "img06", name: "LCD Redmi a2 pLuse", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1OPzPrRLr47k7iQK41DSPdzLBUDGl04dY&sz=w1000" },
  { img: "img07", name: "LCD redmi a3", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1PXyccN-LmCUMbOknMy-iRP2mBxraOb6_&sz=w1000" },
  { img: "img08", name: "LCD redmi a5", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=10NMtmfhGkOww37fmPK2huLrBUcCORhxp&sz=w1000" },
  { img: "img09", name: "LCD ZTE C35", brand: "ZTE", url: "https://drive.google.com/thumbnail?id=1zrKRjz-2hwo_qjXpB5nujjzpD-nDX6GC&sz=w1000" },
  { img: "img10", name: "LCD Mota E20", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1O0z1oh5Tsgx27RSFzJkjakLWftaHwx5U&sz=w1000" },
  { img: "img11", name: "LCD Mota E13", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=12vyzQL_dgoC_jfJUhfsa1V3cADYI2lWX&sz=w1000" },
  { img: "img12", name: "LCD Mota G8 POWER", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=14QYXlK6wSEgPjLwMf7k8TT1F7uKEIdkM&sz=w1000" },
  { img: "img13", name: "LCD Mota G22", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=14Tseo-WmAq14WNH_mvmpqwtRxpMY_rgF&sz=w1000" },
  { img: "img14", name: "LCD Mota G32", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=17aGVn8hcTfp2aOTUas51YbbNy18quYt9&sz=w1000" },
  { img: "img15", name: "LCD Mota G64", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1gP42pnNwp7lNrMEvxsPO5RCgKHLEsYyR&sz=w1000" },
  { img: "img16", name: "LCD Motarola e7 power", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1mwH-3Plr6CE2LdG06sGDn02TEhLPCSfe&sz=w1000" },
  { img: "img17", name: "LCD Mota G54", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1OMdGq8A4eqZcEVkMMHFIdsvCRWemtOz8&sz=w1000" },
  { img: "img18", name: "LCD Mota G53", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1qNwLEbcCnFMocE4zQvRJUIZgSzNMMHWX&sz=w1000" },
  { img: "img19", name: "LCD Mota G PLAY", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1qzIGbWucUocGh6SU_J8KmDrJgXY02OqM&sz=w1000" },
  { img: "img20", name: "LCD Mota G31", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1rNsTrKXQps8ROnAWu12rDapbBCGrGyIT&sz=w1000" },
  { img: "img21", name: "LCD Mota e22", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1RvLy1zd7_GGxivjwmZTxqgMy7EFsreea&sz=w1000" },
  { img: "img22", name: "LCD Mota G30", brand: "Motorola", url: "https://drive.google.com/thumbnail?id=1t_rfcNUDNvqC4t0DDkwtW28VX4IMZ6an&sz=w1000" },
  { img: "img23", name: "LCD Redmi Note 10 5G", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=16fk1p8F6tcBxkbpey-4GCM8bsB_MicJx&sz=w1000" },
  { img: "img24", name: "LCD Redmi Note 10 pro 4G", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1abCHDQZoAOY6CIBmTwEdNejOyg7NNeek&sz=w1000" },
  { img: "img25", name: "LCD Redmi Note 11S", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1hzpFFKtKAS7bJ35oarHCvg8O-Vp3sfcD&sz=w1000" },
  { img: "img26", name: "LCD Redmi Note 13", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=18nTskxR8E2XXhTkBdY8EG9pBTmOJrDuT&sz=w1000" },
  { img: "img27", name: "LCD Redmi note 9 pro", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=13bI_w47b8StOAAlxoPdVfCw1caB5uVw5&sz=w1000" },
  { img: "img28", name: "LCD oppo F15", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1_krDHJH2QkpEvuiutusvcu_C5qxBSlQV&sz=w1000" },
  { img: "img29", name: "LCD oppo F11 PRO", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=18tjjYiayBzZ8U7ngnzFXeipLKbyElKhV&sz=w1000" },
  { img: "img30", name: "LCD Oppo A98 5G , Realme c55", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1L0YHg02ttnPjNjbCBqNIS8mcHBEYM9Mm&sz=w1000" },
  { img: "img31", name: "LCD Oppo A96", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=15LwxOXmR260wfpVH9_xn54f9BGiELmx7&sz=w1000" },
  { img: "img32", name: "LCD Oppo A94 4G", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1Vt2DwS8PmxvGirw13a5z9_E6u6X-kV4-&sz=w1000" },
  { img: "img33", name: "LCD Oppo A93 4G", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1dFYX6JfQtaMJ-M794vsOqhUbBf0sjbHZ&sz=w1000" },
  { img: "img34", name: "LCD oppo a78 , reno 8", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1dMj2NHuSZiPKjlkOh56cBofp-mnzHtfH&sz=w1000" },
  { img: "img35", name: "LCD oppo a76", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1B7Ll7CaZppng58rP5yzOOEFHH1UlDaJI&sz=w1000" },
  { img: "img36", name: "LCD Oppo A54 5G", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1F9IwybqURUq0HYN2ojI1kq_SwTOi3VTq&sz=w1000" },
  { img: "img37", name: "LCD Oppo A54 4G", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1QcDUlnIhnGgEBDJTwJS6Dw9R3qTST0pW&sz=w1000" },
  { img: "img38", name: "LCD oppo A53", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1DTU_aU-fRYdd_eH93tyJoR6787jVJc14&sz=w1000" },
  { img: "img39", name: "LCD Huawie P30 Lite", brand: "Huawei", url: "https://drive.google.com/thumbnail?id=1nMTdDOZYjlqSo_yDUWo8j2Wvq4rgEBEX&sz=w1000" },
  { img: "img40", name: "LCD huawie P20 Lite", brand: "Huawei", url: "https://drive.google.com/thumbnail?id=1GtE89iOET3fO0RTkgaozdyDgdIfcx8Nv&sz=w1000" },
  { img: "img41", name: "LCD huawie P40 Lite", brand: "Huawei", url: "https://drive.google.com/thumbnail?id=1oShQ0DUPxKdZQBQGFeG5M7KPDiOele0E&sz=w1000" },
  { img: "img42", name: "LCD Redmi 10", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1Pal7ancH99NxCsFo1rJVZMT5pwJqx9If&sz=w1000" },
  { img: "img43", name: "LCD Redmi 12", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1x_zU436tYcgTCTANu2osRQ7cMZ5oDah_&sz=w1000" },
  { img: "img44", name: "LCD redmi 13", brand: "Redmi", url: "https://drive.google.com/thumbnail?id=1MSZPtmGwS4FIMYdsdwIy--i3PuI2a6Y7&sz=w1000" },
  { img: "img45", name: "LCD ZTE V50", brand: "ZTE", url: "https://drive.google.com/thumbnail?id=1tK-D6kRuMt8a494NZ0ogZuogBnpR-ANo&sz=w1000" },
  { img: "img46", name: "LCD Honor x6 5G", brand: "Honor", url: "https://drive.google.com/thumbnail?id=1tpu155QLwiy1qz-sV288e_-_o7BjdpYm&sz=w1000" },
  { img: "img47", name: "LCD Honor x6A", brand: "Honor", url: "https://drive.google.com/thumbnail?id=1dRDPG1MxwTkYRU8XHJjlFkJj83HslDUa&sz=w1000" },
  { img: "img48", name: "LCD Honor x7", brand: "Honor", url: "https://drive.google.com/thumbnail?id=1pj45273xlWopyOvRvOBfTu0M9TbzEjmb&sz=w1000" },
  { img: "img49", name: "LCD Honor x7C", brand: "Honor", url: "https://drive.google.com/thumbnail?id=1TeDhc0xDW4Du_8pLRGJVG8LDoHnoZf1F&sz=w1000" },
  { img: "img50", name: "LCD ZTE A76/A56", brand: "ZTE", url: "https://drive.google.com/thumbnail?id=1pvFAsiQyWsUrVoLenAtOCOdgB0zN8fMn&sz=w1000" },
  { img: "img51", name: "LCD oppo a52 4g 2020", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1rtWf6DOJhwIkD4K4XXZb5obUksAVNH7Y&sz=w1000" },
  { img: "img52", name: "LCD Oppo A16 2020", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1bxmTjkI007x53hFca5SnCGkKewUZMq7r&sz=w1000" },
  { img: "img53", name: "LCD Oppo A15 2020", brand: "Oppo", url: "https://drive.google.com/thumbnail?id=1PlC0NiDL2okSeCm98h0KxCntDvW9FwZI&sz=w1000" }
];

export function getAllFlattenedParts(dataset: Record<string, [string, number, number][]>): SparePartItem[] {
  const result: SparePartItem[] = [];
  let count = 0;
  for (const cat of Object.keys(dataset)) {
    for (const item of dataset[cat]) {
      count++;
      const dirham = item[1];
      const originUsd = item[2]; // Exact origin price $ from Google Sheet
      const pricing = calculatePricing(dirham);
      const exactUsd = originUsd !== undefined && originUsd !== null && !isNaN(originUsd) ? originUsd : pricing.costUsd;
      result.push({
        id: `p-${count}-${encodeURIComponent(item[0])}`,
        cat,
        name: item[0],
        d: dirham,
        usd: exactUsd,
        yuan: pricing.yuan,
        salesPrice: exactUsd, // Directly follow origin price $ - no 1.3 multiplier added
        salesPriceD: Number((exactUsd * 3.67).toFixed(1)),
        expense: pricing.expense
      });
    }
  }
  return result;
}

export const AUTHENTIC_GOOGLE_SHEET_CATEGORIES: string[] = [
  "SAMSUNG / LCD",
  "IPhone / LCD",
  "REDMI / LCD",
  "MOTOROLA / LCD",
  "OPPO / LCD",
  "REALME / LCD",
  "TECNO /  LCD",
  "INFINIX /  LCD",
  "ITEL /  LCD",
  "HONOR / LCD",
  "HUAWIE / LCD",
  "VIVO / LCD",
  "ZTE / LCD",
  "MINI / LCD",
  "IPhone / BATTERY",
  "SAMSUNG / BATTERY",
  "REDMI / BATTERY",
  "INFINIX / BATTERY",
  "INFINIX/ BATTERY",
  "HUAWIE/ BATTERY",
  "SAMSUNG / FLEX CHARGER",
  "FLEX CHARGER / INFINIX",
  "FLEX CHARGER REDMI",
  "IPHONE / BACK GLASS",
  "IPHONE / FLASH",
  "IPHONE / SPEAKER",
  "IPHONE / SENSOR",
  "SAMSUNG / BIRTAA",
  "SAMSUNG / COVER",
  "SAMSUNG / FINGER",
  "SAMSUNG / FLEX CABLE",
  "SAMSUNG / SIM TRY",
  "SAMSUNG / SWICH",
  "INFINIX /  SWICH",
  "SAMSUNG / USB",
  "SAMSUNG / VOLUME",
  "TOOL",
  "HUFAR"
];

export const PART_CATEGORY_GROUPS: Record<string, { label: string; iconKey: string }> = {
  // 38 Authentic Google Sheet Categories (Column "Category (Brand _Part Type)")
  "SAMSUNG / LCD": { label: "Samsung LCD Screen", iconKey: "screen" },
  "IPhone / LCD": { label: "iPhone LCD Screen", iconKey: "screen" },
  "REDMI / LCD": { label: "Redmi LCD Screen", iconKey: "screen" },
  "MOTOROLA / LCD": { label: "Motorola LCD Screen", iconKey: "screen" },
  "OPPO / LCD": { label: "Oppo LCD Screen", iconKey: "screen" },
  "REALME / LCD": { label: "Realme LCD Screen", iconKey: "screen" },
  "TECNO /  LCD": { label: "Tecno LCD Screen", iconKey: "screen" },
  "INFINIX /  LCD": { label: "Infinix LCD Screen", iconKey: "screen" },
  "ITEL /  LCD": { label: "Itel LCD Screen", iconKey: "screen" },
  "HONOR / LCD": { label: "Honor LCD Screen", iconKey: "screen" },
  "HUAWIE / LCD": { label: "Huawei LCD Screen", iconKey: "screen" },
  "VIVO / LCD": { label: "Vivo LCD Screen", iconKey: "screen" },
  "ZTE / LCD": { label: "ZTE LCD Screen", iconKey: "screen" },
  "MINI / LCD": { label: "Mini LCD Screen", iconKey: "screen" },
  "IPhone / BATTERY": { label: "iPhone Battery", iconKey: "battery" },
  "SAMSUNG / BATTERY": { label: "Samsung Battery", iconKey: "battery" },
  "REDMI / BATTERY": { label: "Redmi Battery", iconKey: "battery" },
  "INFINIX / BATTERY": { label: "Infinix Battery", iconKey: "battery" },
  "INFINIX/ BATTERY": { label: "Infinix Battery", iconKey: "battery" },
  "HUAWIE/ BATTERY": { label: "Huawei Battery", iconKey: "battery" },
  "SAMSUNG / FLEX CHARGER": { label: "Samsung Flex Charger Port", iconKey: "port" },
  "FLEX CHARGER / INFINIX": { label: "Infinix Flex Charger Port", iconKey: "port" },
  "FLEX CHARGER REDMI": { label: "Redmi Flex Charger Port", iconKey: "port" },
  "IPHONE / BACK GLASS": { label: "iPhone Back Glass", iconKey: "glass" },
  "IPHONE / FLASH": { label: "iPhone Flash Light", iconKey: "port" },
  "IPHONE / SPEAKER": { label: "iPhone Earpiece / Loudspeaker", iconKey: "speaker" },
  "IPHONE / SENSOR": { label: "iPhone Proximity Sensor", iconKey: "speaker" },
  "SAMSUNG / BIRTAA": { label: "Samsung Metal Bracket (Birtaa)", iconKey: "tool" },
  "SAMSUNG / COVER": { label: "Samsung Back Cover / Housing", iconKey: "glass" },
  "SAMSUNG / FINGER": { label: "Samsung Fingerprint Sensor", iconKey: "port" },
  "SAMSUNG / FLEX CABLE": { label: "Samsung Flex Cable", iconKey: "port" },
  "SAMSUNG / SIM TRY": { label: "Samsung SIM Tray", iconKey: "port" },
  "SAMSUNG / SWICH": { label: "Samsung Power / Vol Switch", iconKey: "port" },
  "INFINIX /  SWICH": { label: "Infinix Power / Vol Switch", iconKey: "port" },
  "SAMSUNG / USB": { label: "Samsung USB Port", iconKey: "port" },
  "SAMSUNG / VOLUME": { label: "Samsung Volume Button", iconKey: "port" },
  "TOOL": { label: "Repair Tool / Equipment", iconKey: "tool" },
  "HUFAR": { label: "Hufar / Protective Film", iconKey: "glass" },

  // Backwards compatibility aliases
  "iPhone LCD": { label: "iPhone LCD Screen", iconKey: "screen" },
  "Samsung LCD": { label: "Samsung LCD Screen", iconKey: "screen" },
  "Samsung LCD (ORG)": { label: "Samsung LCD (ORG)", iconKey: "screen" },
  "Redmi LCD": { label: "Redmi LCD Screen", iconKey: "screen" },
  "Huawei LCD": { label: "Huawei LCD Screen", iconKey: "screen" },
  "Honor LCD": { label: "Honor LCD Screen", iconKey: "screen" },
  "Infinix / Tecno LCD": { label: "Infinix / Tecno LCD Screen", iconKey: "screen" },
  "Motorola LCD": { label: "Motorola LCD Screen", iconKey: "screen" },
  "Oppo LCD": { label: "Oppo LCD Screen", iconKey: "screen" },
  "Vivo / ZTE / Realme LCD": { label: "Vivo / ZTE / Realme LCD Screen", iconKey: "screen" },
  "iPhone Battery": { label: "iPhone Battery", iconKey: "battery" },
  "Redmi Battery": { label: "Redmi Battery", iconKey: "battery" },
  "Samsung Battery": { label: "Samsung Battery", iconKey: "battery" },
  "iPhone Backglass": { label: "iPhone Back Glass", iconKey: "glass" },
  "Samsung Covers": { label: "Samsung Cover / Housing", iconKey: "glass" },
  "iPhone Flex Charger": { label: "iPhone Flex Charger Port", iconKey: "port" },
  "Samsung Flex Charger": { label: "Samsung Flex Charger Port", iconKey: "port" },
  "iPhone Sensor / Speaker": { label: "iPhone Sensor & Speaker", iconKey: "speaker" },
  "Samsung SIM Tray": { label: "Samsung SIM Tray", iconKey: "port" },
  "Samsung Cable": { label: "Samsung Flex Cable", iconKey: "port" },
  "USB (Samsung & Others)": { label: "USB Charging Port", iconKey: "port" },
  "Charging Pins (Mini)": { label: "Micro / Mini Charging Pin", iconKey: "port" },
  "Samsung Fingerprint Sensors": { label: "Fingerprint Sensor", iconKey: "port" },
  "Samsung Switches": { label: "Power & Volume Switch", iconKey: "port" },
  "Tools": { label: "Repair Tool / Consumable", iconKey: "tool" }
};

export const INITIAL_PHOTOS: PhotoItem[] = INITIAL_COMPARE_ITEMS.map((item, idx) => ({
  id: `photo-${idx + 1}`,
  name: item.name,
  url: item.url,
  brand: item.brand,
  description: `${item.name} original mobile screen replacement module with connector flex cable and factory packaging.`,
  link: `https://www.google.com/search?q=${encodeURIComponent(item.name + ' replacement screen')}`,
  createdAt: '2026-10-22'
}));

export const INITIAL_PRICE_CHANGES: PriceChangeRecord[] = [
  {
    id: "pc-1",
    name: "LCD REALME9 PRO , 1+",
    cat: "REALME / LCD",
    oldD: 24.5,
    newD: 21.0,
    oldUsd: 7.68,
    newUsd: 6.72,
    type: "decrease",
    deltaD: -3.5,
    percentage: -14.3,
    date: "2026-10-22",
    note: "Supplier promotional discount"
  },
  {
    id: "pc-2",
    name: "LCD SAM A165 / A16 4G wf",
    cat: "SAMSUNG / LCD",
    oldD: 22.5,
    newD: 21.5,
    oldUsd: 6.3,
    newUsd: 6.06,
    type: "decrease",
    deltaD: -1.0,
    percentage: -4.4,
    date: "2026-10-22",
    note: "Factory price markdown"
  },
  {
    id: "pc-3",
    name: "LCD SAM A17 INCEL WF",
    cat: "SAMSUNG / LCD",
    oldD: 23.5,
    newD: 22.0,
    oldUsd: 6.6,
    newUsd: 6.19,
    type: "decrease",
    deltaD: -1.5,
    percentage: -6.4,
    date: "2026-10-21",
    note: "Volume discount applied"
  },
  {
    id: "pc-4",
    name: "LCD IPHONE GX X14 PRO",
    cat: "IPhone / LCD",
    oldD: 102.0,
    newD: 97.0,
    oldUsd: 28.6,
    newUsd: 27.28,
    type: "decrease",
    deltaD: -5.0,
    percentage: -4.9,
    date: "2026-10-21",
    note: "OLED panel price drop"
  },
  {
    id: "pc-5",
    name: "LCD IPHONE DD X14 PRO MaX",
    cat: "IPhone / LCD",
    oldD: 119.0,
    newD: 121.0,
    oldUsd: 33.1,
    newUsd: 33.65,
    type: "increase",
    deltaD: 2.0,
    percentage: 1.7,
    date: "2026-10-20",
    note: "Supply shortage adjustment"
  },
  {
    id: "pc-6",
    name: "LCD IPHONE DD X15 PRO MaX",
    cat: "IPhone / LCD",
    oldD: 119.0,
    newD: 121.0,
    oldUsd: 33.0,
    newUsd: 33.57,
    type: "increase",
    deltaD: 2.0,
    percentage: 1.7,
    date: "2026-10-20",
    note: "High market demand"
  },
  {
    id: "pc-7",
    name: "LCD SAM A30 / A305F",
    cat: "SAMSUNG / LCD",
    oldD: 21.0,
    newD: 21.5,
    oldUsd: 5.9,
    newUsd: 6.01,
    type: "increase",
    deltaD: 0.5,
    percentage: 2.4,
    date: "2026-10-19",
    note: "Material cost update"
  },
  {
    id: "pc-8",
    name: "LCD SAM A155 INCEL WF BRAND",
    cat: "SAMSUNG / LCD",
    oldD: 38.0,
    newD: 37.0,
    oldUsd: 11.0,
    newUsd: 10.78,
    type: "decrease",
    deltaD: -1.0,
    percentage: -2.6,
    date: "2026-10-19",
    note: "Supplier rate decrease"
  },
  {
    id: "pc-9",
    name: "LCD SAM A345 INCEL WF BRAND",
    cat: "SAMSUNG / LCD",
    oldD: 42.0,
    newD: 41.0,
    oldUsd: 12.0,
    newUsd: 11.87,
    type: "decrease",
    deltaD: -1.0,
    percentage: -2.4,
    date: "2026-10-18",
    note: "Stock clearance discount"
  },
  {
    id: "pc-10",
    name: "LCD SAM A70 / A705F",
    cat: "SAMSUNG / LCD",
    oldD: 22.5,
    newD: 21.7,
    oldUsd: 6.7,
    newUsd: 6.61,
    type: "decrease",
    deltaD: -0.8,
    percentage: -3.6,
    date: "2026-10-18",
    note: "Price reduction"
  },
  {
    id: "pc-11",
    name: "LCD IPHONE X8 +",
    cat: "IPhone / LCD",
    oldD: 17.0,
    newD: 17.5,
    oldUsd: 4.8,
    newUsd: 4.97,
    type: "increase",
    deltaD: 0.5,
    percentage: 2.9,
    date: "2026-10-17",
    note: "Legacy part surcharge"
  },
  {
    id: "pc-12",
    name: "LCD MOTOROLA G24",
    cat: "MOTOROLA / LCD",
    oldD: 17.3,
    newD: 17.0,
    oldUsd: 5.39,
    newUsd: 5.3,
    type: "decrease",
    deltaD: -0.3,
    percentage: -1.7,
    date: "2026-10-16",
    note: "Supplier discount"
  },
  {
    id: "pc-13",
    name: "FINGER  SAM A12",
    cat: "SAMSUNG / FINGER",
    oldD: 0.3,
    newD: 1.15,
    oldUsd: 0.3,
    newUsd: 0.32,
    type: "increase",
    deltaD: 0.85,
    percentage: 283.3,
    date: "2026-10-15",
    note: "Original flex assembly update"
  },
  {
    id: "pc-14",
    name: "TECNO T302",
    cat: "MINI / LCD",
    oldD: 0.78,
    newD: 2.25,
    oldUsd: 0.85,
    newUsd: 0.71,
    type: "increase",
    deltaD: 1.47,
    percentage: 188.5,
    date: "2026-10-14",
    note: "Bulk pack adjustment"
  },
  {
    id: "pc-15",
    name: "LCD SAM M16 4G INCEL wf caa",
    cat: "SAMSUNG / LCD",
    oldD: 23.5,
    newD: 22.8,
    oldUsd: 7.1,
    newUsd: 6.91,
    type: "decrease",
    deltaD: -0.7,
    percentage: -3.0,
    date: "2026-10-14",
    note: "Supplier cost markdown"
  },
  {
    id: "pc-16",
    name: "LCD Redmi 10c",
    cat: "REDMI / LCD",
    oldD: 16.3,
    newD: 16.0,
    oldUsd: 5.29,
    newUsd: 5.2,
    type: "decrease",
    deltaD: -0.3,
    percentage: -1.8,
    date: "2026-10-13",
    note: "Competitive price match"
  },
  {
    id: "pc-17",
    name: "LCD IPHONE DD X13 PRO MAX",
    cat: "IPhone / LCD",
    oldD: 114.0,
    newD: 115.0,
    oldUsd: 31.7,
    newUsd: 32.02,
    type: "increase",
    deltaD: 1.0,
    percentage: 0.9,
    date: "2026-10-12",
    note: "Supplier rate increase"
  },
  {
    id: "pc-18",
    name: "LCD SAM A145",
    cat: "SAMSUNG / LCD",
    oldD: 20.0,
    newD: 19.5,
    oldUsd: 5.55,
    newUsd: 5.42,
    type: "decrease",
    deltaD: -0.5,
    percentage: -2.5,
    date: "2026-10-11",
    note: "Bulk volume markdown"
  },
  {
    id: "pc-19",
    name: "LCD IPHONE DD X17 PRO",
    cat: "IPhone / LCD",
    oldD: 0,
    newD: 154.0,
    oldUsd: 0,
    newUsd: 42.56,
    type: "new",
    deltaD: 154.0,
    percentage: 100,
    date: "2026-10-23",
    note: "New product sent from Google Sheet"
  },
  {
    id: "pc-20",
    name: "LCD SAM A17 Orginal  4G",
    cat: "SAMSUNG / LCD",
    oldD: 0,
    newD: 127.0,
    oldUsd: 0,
    newUsd: 35.3,
    type: "new",
    deltaD: 127.0,
    percentage: 100,
    date: "2026-10-23",
    note: "New product sent from Google Sheet"
  },
  {
    id: "pc-21",
    name: "SWICH SMART 9",
    cat: "SAMSUNG / SWICH",
    oldD: 0,
    newD: 0.3,
    oldUsd: 0,
    newUsd: 0.18,
    type: "new",
    deltaD: 0.3,
    percentage: 100,
    date: "2026-10-22",
    note: "New switch component added"
  }
];

export interface RegisteredCompany {
  id: string;
  name: string;
  contactPerson?: string;
  phoneNo: string;
  whatsappNo?: string;
  location: string;
  origin?: 'Dubai' | 'China';
  note: string;
  createdAt: string;
  status?: 'active' | 'preferred' | 'verified' | 'archived';
  category?: string;
  rating?: number;
}

// Alias for backwards compatibility
export type RejectedCompany = RegisteredCompany;

export const INITIAL_REGISTERED_COMPANIES: RegisteredCompany[] = [
  {
    id: "comp-1",
    name: "Royal Company",
    phoneNo: "+971 50 123 4567",
    whatsappNo: "+971 50 123 4567",
    location: "Deira, Dubai, UAE",
    origin: "Dubai",
    category: "iPhone & Samsung Screens",
    contactPerson: "Ali Royal",
    status: "active",
    note: "Preferred supplier for GX & OLED displays",
    createdAt: "2026-11-08"
  },
  {
    id: "comp-2",
    name: "Dubai VX",
    phoneNo: "+971 55 987 6543",
    whatsappNo: "+971 55 987 6543",
    location: "Naif, Dubai, UAE",
    origin: "Dubai",
    category: "Flex Chargers & Batteries",
    contactPerson: "Hassan VX",
    status: "active",
    note: "Fast delivery by air cargo",
    createdAt: "2026-11-08"
  },
  {
    id: "comp-3",
    name: "Al-Baraka Telecom",
    phoneNo: "+971 52 444 8899",
    whatsappNo: "+971 52 444 8899",
    location: "Sabkha, Dubai, UAE",
    origin: "Dubai",
    category: "Original Disassembled Parts",
    contactPerson: "Tariq",
    status: "active",
    note: "High quality original service packs",
    createdAt: "2026-11-08"
  },
  {
    id: "comp-4",
    name: "King Phone Guangzhou",
    phoneNo: "+86 138 0000 1111",
    whatsappNo: "+86 138 0000 1111",
    location: "Guangzhou, China",
    origin: "China",
    category: "Incell & OLED Direct Factory",
    contactPerson: "Mr. Chen",
    status: "active",
    note: "By sea bulk shipments & factory pricing",
    createdAt: "2026-11-08"
  }
];

export const INITIAL_REJECTED_COMPANIES = INITIAL_REGISTERED_COMPANIES;

export const PRESET_COMPANY_NAMES: string[] = [
  "Royal Company",
  "Dubai VX",
  "Al-Baraka Telecom",
  "King Phone Guangzhou"
];

/**
 * Detect product Origin ('Dubai' | 'China' | null) automatically by reading
 * a matching company's details from the Company Register (location, phone/WhatsApp, name, note).
 */
export function detectOriginFromCompany(
  companies: RegisteredCompany[],
  companyName?: string
): 'Dubai' | 'China' | null {
  const cleanName = String(companyName || '').trim();
  if (!cleanName || cleanName === '__custom__') return null;

  const norm = (v?: string) => String(v || '').trim().toLowerCase();
  const targetLower = norm(cleanName);
  const comp = (companies || []).find(c => norm(c.name) === targetLower);

  const checkText = (txt: string): 'Dubai' | 'China' | null => {
    const cleaned = String(txt || '').trim();
    if (!cleaned || cleaned.toLowerCase() === 'dubai / china market') return null;
    const hasChina = /\b(china|chn|chinese|guangzhou|shenzhen|hong\s*kong|hongkong|yiwu|foshan|dongguan|beijing|shanghai|zhuhai|huaqiangbei)\b/i.test(cleaned);
    const hasDubai = /\b(dubai|dubia|dubiaa|dxb|uae|emirates|deira|naif|sabkha|sharjah|abu\s*dhabi|ajman)\b/i.test(cleaned);
    if (hasChina && !hasDubai) return 'China';
    if (hasDubai && !hasChina) return 'Dubai';
    if (hasChina && hasDubai) {
      const cIdx = cleaned.search(/\b(china|chn|chinese|guangzhou|shenzhen|hong\s*kong|hongkong|yiwu)\b/i);
      const dIdx = cleaned.search(/\b(dubai|dubia|dubiaa|dxb|uae|deira|naif|sabkha)\b/i);
      if (cIdx !== -1 && dIdx !== -1) return cIdx < dIdx ? 'China' : 'Dubai';
    }
    return null;
  };

  if (comp) {
    // 0. Explicit origin chosen in Company Register ('Dubai' | 'China')
    if (comp.origin === 'China' || comp.origin === 'Dubai') {
      return comp.origin;
    }

    // 1. Primary: Check Company Register location/address
    const fromLocation = checkText(comp.location || '');
    if (fromLocation) return fromLocation;

    // 2. Secondary: Check Phone / WhatsApp country calling code (+86 China, +971 UAE/Dubai)
    const phones = `${comp.phoneNo || ''} ${comp.whatsappNo || ''}`.replace(/[\s\-()]/g, '');
    if (/(\+86|0086)/.test(phones)) return 'China';
    if (/(\+971|00971)/.test(phones)) return 'Dubai';

    // 3. Tertiary: Check registered company name & notes
    const fromName = checkText(comp.name || '');
    if (fromName) return fromName;

    const fromNote = checkText(comp.note || '');
    if (fromNote) return fromNote;
  }

  // Fallback: check company name directly
  return checkText(cleanName);
}

/**
 * Shared 3-Field Key Normalization (Product Name + Company Name + Cargo / Shipping)
 * - Same Product Name + Same Company Name + Same Cargo/Shipping => SAME record (update only, never duplicate)
 * - Same Product Name + Different Company Name OR Different Cargo/Shipping => NEW separate record
 */
export function normalizeProductKey(str?: string): string {
  return String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeCargoKey(str?: string): string {
  const s = String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!s) return '';
  if (s === 'sea' || s === 'by sea' || s.includes('by sea')) return 'by sea';
  if (s === 'air' || s === 'by air' || s.includes('by air')) return 'by air';
  return s;
}

export function getPartCompositeKey(
  part: Pick<SparePartItem, 'name' | 'companyName' | 'shippingMethod'>
): string {
  return `${normalizeProductKey(part.name)}||${normalizeProductKey(part.companyName)}||${normalizeCargoKey(part.shippingMethod)}`;
}

export function dedupeSpareParts(items: SparePartItem[]): SparePartItem[] {
  const seen = new Map<string, number>();
  const result: SparePartItem[] = [];
  for (const item of items) {
    if (!item || !String(item.name || '').trim()) continue;
    const key = getPartCompositeKey(item);
    if (!seen.has(key)) {
      seen.set(key, result.length);
      result.push(item);
    }
  }
  return result;
}
