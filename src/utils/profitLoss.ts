import { SparePartItem } from '../data/initialData';

export type ProfitLossStatus = 'loss' | 'profit' | 'breakeven' | 'incomplete';
export type ProfitLossFilter = 'all' | ProfitLossStatus;

export interface ProfitLossAnalysis {
  status: ProfitLossStatus;
  diff: number | null; // Sales Price - USD+ (rounded to 2 decimal places)
  absDiff: number | null;
  formattedDiff: string; // e.g., "−$0.40", "+$0.50", "$0.00", "—"
  label: string; // "LOSS" | "PROFIT" | "BREAK EVEN" | "INCOMPLETE PRICE DATA"
}

function parseValidPrice(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

/**
 * Computes Profit / Loss = Sales Price − USD+
 * - Sales Price < USD+ => LOSS (e.g., USD+ $5.70, Sales $5.30 => −$0.40)
 * - Sales Price > USD+ => PROFIT
 * - Sales Price === USD+ => BREAK EVEN
 * - Missing / invalid / non-positive USD+ or Sales Price => INCOMPLETE PRICE DATA
 */
export function analyzeProfitLoss(item: {
  usd?: number | string | null;
  salesPrice?: number | string | null;
}): ProfitLossAnalysis {
  const usd = parseValidPrice(item?.usd);
  const sales = parseValidPrice(item?.salesPrice);

  if (usd === null || sales === null) {
    return {
      status: 'incomplete',
      diff: null,
      absDiff: null,
      formattedDiff: '—',
      label: 'INCOMPLETE PRICE DATA'
    };
  }

  const diff = Math.round((sales - usd) * 100) / 100;
  const absDiff = Math.abs(diff);

  if (diff < 0) {
    return {
      status: 'loss',
      diff,
      absDiff,
      formattedDiff: `−$${absDiff.toFixed(2)}`,
      label: 'LOSS'
    };
  }

  if (diff > 0) {
    return {
      status: 'profit',
      diff,
      absDiff,
      formattedDiff: `+$${diff.toFixed(2)}`,
      label: 'PROFIT'
    };
  }

  return {
    status: 'breakeven',
    diff: 0,
    absDiff: 0,
    formattedDiff: '$0.00',
    label: 'BREAK EVEN'
  };
}

export interface ProfitLossCounts {
  all: number;
  loss: number;
  profit: number;
  breakeven: number;
  incomplete: number;
}

export function computeProfitLossCounts(parts: Pick<SparePartItem, 'usd' | 'salesPrice'>[]): ProfitLossCounts {
  let loss = 0;
  let profit = 0;
  let breakeven = 0;
  let incomplete = 0;

  for (const item of parts) {
    const { status } = analyzeProfitLoss(item);
    if (status === 'loss') loss += 1;
    else if (status === 'profit') profit += 1;
    else if (status === 'breakeven') breakeven += 1;
    else incomplete += 1;
  }

  return {
    all: parts.length,
    loss,
    profit,
    breakeven,
    incomplete
  };
}

export function filterPartsByProfitLoss<T extends Pick<SparePartItem, 'usd' | 'salesPrice'>>(
  parts: T[],
  filter: ProfitLossFilter
): T[] {
  if (filter === 'all') return parts;
  return parts.filter((item) => analyzeProfitLoss(item).status === filter);
}
