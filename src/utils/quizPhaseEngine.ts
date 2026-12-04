import { SparePartItem, CompatItem, ChangeItem, PriceChangeRecord } from '../data/initialData';
import type { QuizProgressRecord } from '../services/googleSheetsService';
import { shuffleArray } from './productUtils';

export type QuizMode =
  | 'mcq'
  | 'type'
  | 'truefalse'
  | 'any'
  | 'match'
  | 'samePrice'
  | 'compat'
  | 'changes'
  | 'survival'
  | 'pricetracker'
  | 'series';

export type PricePracticeTarget = 'all' | 'dirham' | 'yuan' | 'costUsd' | 'salesPrice';
export type QuizPriceKind = 'D' | 'yuan' | 'costUsd' | 'salesPrice';

export interface QuestionItem {
  id: string;
  title: string;
  subtitle?: string;
  correctVal: string;
  priceKind: 'D' | 'costUsd' | 'salesPrice' | 'yuan' | 'allThree';
  rawItem: SparePartItem | CompatItem | ChangeItem | PriceChangeRecord;
  breakdownStr: string;
  assignedMode?: 'mcq' | 'type' | 'truefalse';
  allThreeAnswers?: {
    d: number;
    usd: number;
    salesPrice: number;
  };
  seriesModel?: string;
  seriesPartName?: string;
  seriesPartIndex?: number;
  seriesTotalParts?: number;
  priceTargetLabel?: string;
  priceStep?: string;
  priceTrackerType?: 'new' | 'increase' | 'decrease';
  oldD?: number;
  newD?: number;
  oldUsd?: number;
  newUsd?: number;
  deltaD?: number;
  percentage?: number;
  date?: string;
  companyName?: string;
  shippingMethod?: 'air' | 'sea' | string;
  origin?: 'Dubai' | 'China' | string;
}

export type PhaseStatus = 'not_started' | 'studying' | 'in_progress' | 'completed';

export interface PhaseWrongAnswer {
  questionId?: string;
  title: string;
  correct: string;
  breakdown: string;
  userAns?: string;
  companyName?: string;
  shippingMethod?: string;
  origin?: string;
}

export interface QuizPhaseRecord {
  phaseNumber: number; // 1-based
  startNumber: number; // 1-based global question index
  endNumber: number; // 1-based global question index
  questions: QuestionItem[];
  status: PhaseStatus;
  attempts: number;
  firstAttemptScore: number | null;
  latestScore: number | null;
  bestScore: number;
  wrongAnswers: PhaseWrongAnswer[];
  studyTimeSec: number;
  quizTimeSpentSec: number;
  lastMaxStreak: number;
}

export interface PhasedQuizSession {
  id: string;
  createdAt: string;
  updatedAt: string;
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker';
  mode: QuizMode;
  pricePracticeTarget: PricePracticeTarget;
  isSurvivalMode: boolean;
  timerDuration: number;
  shuffleOrder: boolean;
  categoriesLabel: string;
  selectedCats: string[];
  phaseSize: number | 'all';
  currentPhaseIndex: number; // 0-based
  phases: QuizPhaseRecord[];
  /** Live in-phase cursor so resuming mid-phase restores exact question & score */
  inPhaseQuestionIndex?: number;
  inPhaseScore?: number;
  inPhaseStreak?: number;
  inPhaseMaxStreak?: number;
  inPhaseLives?: number;
  inPhaseWrongAnswers?: PhaseWrongAnswer[];
  inPhaseMatchedPairs?: string[];
  inPhaseElapsedQuizSec?: number;
  mistakeCountsByTitle: Record<string, {
    title: string;
    correct: string;
    breakdown: string;
    missCount: number;
    companyName?: string;
    shippingMethod?: string;
    origin?: string;
  }>;
}

export interface WeakProductStat {
  title: string;
  correct: string;
  breakdown: string;
  missCount: number;
  companyName?: string;
  shippingMethod?: string;
  origin?: string;
}

export interface PhasedSessionStats {
  totalQuestions: number;
  completedQuestions: number;
  remainingQuestions: number;
  overallProgressPct: number;
  totalPhases: number;
  completedPhases: number;
  remainingPhases: number;
  allCompleted: boolean;
  overallAccuracyPct: number;
  bestAccuracyPct: number;
  totalStudyTimeSec: number;
  totalQuizTimeSec: number;
  totalTimeSec: number;
  weakProducts: WeakProductStat[];
  allWrongAnswers: PhaseWrongAnswer[];
}

export const PHASED_SESSION_STORAGE_KEY = 'do_or_die_phased_quiz_session_v1';

export function buildPhasesFromQuestions(
  questions: QuestionItem[],
  phaseSize: number | 'all'
): QuizPhaseRecord[] {
  if (!Array.isArray(questions) || questions.length === 0) return [];

  const effectiveSize =
    phaseSize === 'all' || !Number.isFinite(Number(phaseSize)) || Number(phaseSize) <= 0
      ? questions.length
      : Math.max(1, Math.floor(Number(phaseSize)));

  const phases: QuizPhaseRecord[] = [];
  for (let i = 0; i < questions.length; i += effectiveSize) {
    const slice = questions.slice(i, i + effectiveSize);
    phases.push({
      phaseNumber: phases.length + 1,
      startNumber: i + 1,
      endNumber: i + slice.length,
      questions: slice,
      status: phases.length === 0 ? 'studying' : 'not_started',
      attempts: 0,
      firstAttemptScore: null,
      latestScore: null,
      bestScore: 0,
      wrongAnswers: [],
      studyTimeSec: 0,
      quizTimeSpentSec: 0,
      lastMaxStreak: 0
    });
  }

  return phases;
}

export function createPhasedSession(params: {
  id?: string;
  questions: QuestionItem[];
  phaseSize: number | 'all';
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker';
  mode: QuizMode;
  pricePracticeTarget: PricePracticeTarget;
  isSurvivalMode: boolean;
  timerDuration: number;
  shuffleOrder: boolean;
  categoriesLabel: string;
  selectedCats: string[];
}): PhasedQuizSession {
  const now = new Date().toISOString();
  const phases = buildPhasesFromQuestions(params.questions, params.phaseSize);

  return {
    id: params.id || `ph-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: now,
    updatedAt: now,
    specialChallenge: params.specialChallenge,
    mode: params.mode,
    pricePracticeTarget: params.pricePracticeTarget,
    isSurvivalMode: params.isSurvivalMode,
    timerDuration: params.timerDuration,
    shuffleOrder: params.shuffleOrder,
    categoriesLabel: params.categoriesLabel,
    selectedCats: [...params.selectedCats],
    phaseSize: params.phaseSize,
    currentPhaseIndex: 0,
    phases,
    mistakeCountsByTitle: {}
  };
}

export function recordPhaseCompletion(
  session: PhasedQuizSession,
  phaseIndex: number,
  outcome: {
    correctCount: number;
    wrongAnswers: PhaseWrongAnswer[];
    timeSpentSec: number;
    maxStreak: number;
  }
): PhasedQuizSession {
  const target = session.phases[phaseIndex];
  if (!target) return session;

  const clampedScore = Math.max(0, Math.min(target.questions.length, outcome.correctCount));
  const nextMistakes = { ...session.mistakeCountsByTitle };

  outcome.wrongAnswers.forEach((w) => {
    const key = w.title.trim().toLowerCase();
    const existing = nextMistakes[key];
    nextMistakes[key] = {
      title: w.title,
      correct: w.correct,
      breakdown: w.breakdown,
      missCount: (existing?.missCount || 0) + 1,
      companyName: w.companyName || existing?.companyName,
      shippingMethod: w.shippingMethod || existing?.shippingMethod,
      origin: w.origin || existing?.origin
    };
  });

  const nextPhases = session.phases.map((p, idx) => {
    if (idx !== phaseIndex) return p;
    return {
      ...p,
      status: 'completed' as PhaseStatus,
      attempts: p.attempts + 1,
      firstAttemptScore: p.firstAttemptScore === null ? clampedScore : p.firstAttemptScore,
      latestScore: clampedScore,
      bestScore: Math.max(p.bestScore, clampedScore),
      wrongAnswers: [...outcome.wrongAnswers],
      quizTimeSpentSec: p.quizTimeSpentSec + Math.max(1, Math.round(outcome.timeSpentSec)),
      lastMaxStreak: Math.max(p.lastMaxStreak, outcome.maxStreak)
    };
  });

  return {
    ...session,
    updatedAt: new Date().toISOString(),
    phases: nextPhases,
    inPhaseQuestionIndex: undefined,
    inPhaseScore: undefined,
    inPhaseStreak: undefined,
    inPhaseMaxStreak: undefined,
    inPhaseLives: undefined,
    inPhaseWrongAnswers: undefined,
    inPhaseMatchedPairs: undefined,
    inPhaseElapsedQuizSec: undefined,
    mistakeCountsByTitle: nextMistakes
  };
}

export function computePhasedSessionStats(session: PhasedQuizSession | null): PhasedSessionStats {
  if (!session || session.phases.length === 0) {
    return {
      totalQuestions: 0,
      completedQuestions: 0,
      remainingQuestions: 0,
      overallProgressPct: 0,
      totalPhases: 0,
      completedPhases: 0,
      remainingPhases: 0,
      allCompleted: false,
      overallAccuracyPct: 0,
      bestAccuracyPct: 0,
      totalStudyTimeSec: 0,
      totalQuizTimeSec: 0,
      totalTimeSec: 0,
      weakProducts: [],
      allWrongAnswers: []
    };
  }

  let totalQuestions = 0;
  let completedQuestions = 0;
  let completedPhases = 0;
  let sumLatestCorrect = 0;
  let sumBestCorrect = 0;
  let totalStudyTimeSec = 0;
  let totalQuizTimeSec = 0;
  const wrongSeen = new Map<string, PhaseWrongAnswer>();

  for (const phase of session.phases) {
    const qLen = phase.questions.length;
    totalQuestions += qLen;
    totalStudyTimeSec += phase.studyTimeSec || 0;
    totalQuizTimeSec += phase.quizTimeSpentSec || 0;

    if (phase.status === 'completed') {
      // Each unique completed phase counts its questions exactly once (retries never double count)
      completedQuestions += qLen;
      completedPhases += 1;
      sumLatestCorrect += phase.latestScore ?? 0;
      sumBestCorrect += phase.bestScore ?? 0;
    }

    for (const w of phase.wrongAnswers || []) {
      const k = `${w.title}::${w.correct}`;
      if (!wrongSeen.has(k)) {
        wrongSeen.set(k, w);
      }
    }
  }

  const remainingQuestions = Math.max(0, totalQuestions - completedQuestions);
  const remainingPhases = Math.max(0, session.phases.length - completedPhases);
  const overallProgressPct = totalQuestions > 0 ? Math.round((completedQuestions / totalQuestions) * 100) : 0;
  const overallAccuracyPct = completedQuestions > 0 ? Math.round((sumLatestCorrect / completedQuestions) * 100) : 0;
  const bestAccuracyPct = completedQuestions > 0 ? Math.round((sumBestCorrect / completedQuestions) * 100) : 0;

  const weakProducts: WeakProductStat[] = Object.values(session.mistakeCountsByTitle || {}).sort(
    (a, b) => b.missCount - a.missCount
  );

  return {
    totalQuestions,
    completedQuestions,
    remainingQuestions,
    overallProgressPct,
    totalPhases: session.phases.length,
    completedPhases,
    remainingPhases,
    allCompleted: session.phases.length > 0 && completedPhases === session.phases.length,
    overallAccuracyPct,
    bestAccuracyPct,
    totalStudyTimeSec,
    totalQuizTimeSec,
    totalTimeSec: totalStudyTimeSec + totalQuizTimeSec,
    weakProducts,
    allWrongAnswers: Array.from(wrongSeen.values())
  };
}

export function formatDurationCompact(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (mins < 60) return `${mins}m ${String(rem).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${String(remMins).padStart(2, '0')}m`;
}

// Compact serialization so Google Sheets single cell (<50,000 chars) never truncates large 500+ item phased sessions
interface CompactQuestionSnapshot {
  id: string;
  t: string;
  s?: string;
  c: string;
  pk: QuestionItem['priceKind'];
  am?: QuestionItem['assignedMode'];
  comp?: string;
  sh?: string;
  o?: string;
  a3?: QuestionItem['allThreeAnswers'];
  sm?: string;
  spn?: string;
  spi?: number;
  spt?: number;
  ptl?: string;
  ptt?: QuestionItem['priceTrackerType'];
  od?: number;
  nd?: number;
  ou?: number;
  nu?: number;
  dd?: number;
  pct?: number;
  dt?: string;
}

function compactQuestion(q: QuestionItem): CompactQuestionSnapshot {
  const out: CompactQuestionSnapshot = {
    id: q.id,
    t: q.title,
    c: q.correctVal,
    pk: q.priceKind
  };
  if (q.subtitle) out.s = q.subtitle;
  if (q.assignedMode) out.am = q.assignedMode;
  if (q.companyName) out.comp = q.companyName;
  if (q.shippingMethod) out.sh = q.shippingMethod;
  if (q.origin) out.o = q.origin;
  if (q.allThreeAnswers) out.a3 = q.allThreeAnswers;
  if (q.seriesModel) out.sm = q.seriesModel;
  if (q.seriesPartName) out.spn = q.seriesPartName;
  if (q.seriesPartIndex !== undefined) out.spi = q.seriesPartIndex;
  if (q.seriesTotalParts !== undefined) out.spt = q.seriesTotalParts;
  if (q.priceTargetLabel) out.ptl = q.priceTargetLabel;
  if (q.priceTrackerType) out.ptt = q.priceTrackerType;
  if (q.oldD !== undefined) out.od = q.oldD;
  if (q.newD !== undefined) out.nd = q.newD;
  if (q.oldUsd !== undefined) out.ou = q.oldUsd;
  if (q.newUsd !== undefined) out.nu = q.newUsd;
  if (q.deltaD !== undefined) out.dd = q.deltaD;
  if (q.percentage !== undefined) out.pct = q.percentage;
  if (q.date) out.dt = q.date;
  return out;
}

function hydrateQuestion(
  snap: CompactQuestionSnapshot,
  parts: SparePartItem[],
  compatList: CompatItem[],
  priceChanges: PriceChangeRecord[]
): QuestionItem {
  const parsedSnapYuan = snap.pk === 'yuan' ? (parsePositivePrice(snap.c) ?? 0) : 0;
  const matchedPart =
    parts.find((p) => p.id === snap.id || p.name.toLowerCase() === snap.t.toLowerCase()) ||
    ({
      id: snap.id,
      cat: snap.s || 'Catalog',
      name: snap.t,
      d: snap.a3?.d ?? 0,
      usd: snap.a3?.usd ?? 0,
      yuan: parsedSnapYuan,
      salesPrice: snap.a3?.salesPrice ?? 0,
      salesPriceD: 0,
      expense: 0,
      companyName: snap.comp,
      shippingMethod: snap.sh,
      origin: snap.o
    } as SparePartItem);

  const matchedCompat = snap.s === 'Compatible Screen Model'
    ? compatList.find((c) => c.id === snap.id || c.lcd === snap.t)
    : undefined;

  const matchedPriceChange = snap.ptt
    ? priceChanges.find((pc) => `pt-${pc.id}` === snap.id || pc.name === snap.t)
    : undefined;

  const rawItem = matchedCompat || matchedPriceChange || matchedPart;

  let breakdownStr = '';
  if (matchedCompat) {
    breakdownStr = `Cross-compatible with: ${snap.c}`;
  } else {
    const dVal = snap.a3?.d ?? matchedPart.d ?? 0;
    const usdVal = snap.a3?.usd ?? matchedPart.usd ?? 0;
    const salesVal = snap.a3?.salesPrice ?? matchedPart.salesPrice ?? 0;
    const yuanVal = parsePositivePrice(matchedPart.yuan) ?? (snap.pk === 'yuan' ? parsePositivePrice(snap.c) : null);
    const yuanText = yuanVal !== null ? `¥${fmtQuizYuan(yuanVal)}` : '—';
    breakdownStr = `Price D: ${dVal.toFixed(1)} D · USD+: $${usdVal.toFixed(1)} · Yuan: ${yuanText} · Sales $: $${salesVal.toFixed(1)}`;
  }

  return {
    id: snap.id,
    title: snap.t,
    subtitle: snap.s,
    correctVal: snap.c,
    priceKind: snap.pk,
    rawItem,
    breakdownStr,
    assignedMode: snap.am,
    allThreeAnswers: snap.a3,
    seriesModel: snap.sm,
    seriesPartName: snap.spn,
    seriesPartIndex: snap.spi,
    seriesTotalParts: snap.spt,
    priceTargetLabel: snap.ptl,
    priceTrackerType: snap.ptt,
    oldD: snap.od,
    newD: snap.nd,
    oldUsd: snap.ou,
    newUsd: snap.nu,
    deltaD: snap.dd,
    percentage: snap.pct,
    date: snap.dt,
    companyName: snap.comp ?? matchedPart.companyName,
    shippingMethod: snap.sh ?? matchedPart.shippingMethod ?? 'air',
    origin: snap.o ?? matchedPart.origin
  };
}

export function savePhasedSessionLocal(session: PhasedQuizSession | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!session) {
      localStorage.removeItem(PHASED_SESSION_STORAGE_KEY);
    } else {
      localStorage.setItem(PHASED_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage quota errors cleanly
  }
}

export function loadPhasedSessionLocal(): PhasedQuizSession | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PHASED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PhasedQuizSession;
    if (!parsed || !Array.isArray(parsed.phases) || parsed.phases.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function serializePhasedSessionToProgressRecord(session: PhasedQuizSession): QuizProgressRecord {
  const stats = computePhasedSessionStats(session);
  const allCompactQuestions: CompactQuestionSnapshot[] = [];
  const phaseBoundaries: {
    phaseNumber: number;
    startNumber: number;
    endNumber: number;
    count: number;
    status: PhaseStatus;
    attempts: number;
    firstAttemptScore: number | null;
    latestScore: number | null;
    bestScore: number;
    wrongAnswers: PhaseWrongAnswer[];
    studyTimeSec: number;
    quizTimeSpentSec: number;
    lastMaxStreak: number;
  }[] = [];

  for (const p of session.phases) {
    phaseBoundaries.push({
      phaseNumber: p.phaseNumber,
      startNumber: p.startNumber,
      endNumber: p.endNumber,
      count: p.questions.length,
      status: p.status,
      attempts: p.attempts,
      firstAttemptScore: p.firstAttemptScore,
      latestScore: p.latestScore,
      bestScore: p.bestScore,
      wrongAnswers: p.wrongAnswers,
      studyTimeSec: p.studyTimeSec,
      quizTimeSpentSec: p.quizTimeSpentSec,
      lastMaxStreak: p.lastMaxStreak
    });
    for (const q of p.questions) {
      allCompactQuestions.push(compactQuestion(q));
    }
  }

  let snapshotsJson = JSON.stringify(allCompactQuestions);
  // Safety guard against Google Sheets 50,000-character cell cap on very large custom pools
  if (snapshotsJson.length > 45000) {
    const ultraCompact = allCompactQuestions.map((c) => ({
      id: c.id,
      t: c.t,
      c: c.c,
      pk: c.pk,
      am: c.am
    }));
    snapshotsJson = JSON.stringify(ultraCompact);
  }

  const currentPhase = session.phases[session.currentPhaseIndex] || session.phases[0];
  const statePayload = {
    v: 2,
    phased: true,
    sessionId: session.id,
    createdAt: session.createdAt,
    specialChallenge: session.specialChallenge,
    mode: session.mode,
    pricePracticeTarget: session.pricePracticeTarget,
    isSurvivalMode: session.isSurvivalMode,
    timerDuration: session.timerDuration,
    shuffleOrder: session.shuffleOrder,
    selectedCats: session.selectedCats,
    phaseSize: session.phaseSize,
    currentPhaseIndex: session.currentPhaseIndex,
    phasesMeta: phaseBoundaries,
    inPhaseQuestionIndex: session.inPhaseQuestionIndex,
    inPhaseScore: session.inPhaseScore,
    inPhaseStreak: session.inPhaseStreak,
    inPhaseMaxStreak: session.inPhaseMaxStreak,
    inPhaseLives: session.inPhaseLives,
    inPhaseWrongAnswers: session.inPhaseWrongAnswers,
    inPhaseMatchedPairs: session.inPhaseMatchedPairs,
    inPhaseElapsedQuizSec: session.inPhaseElapsedQuizSec,
    mistakeCountsByTitle: session.mistakeCountsByTitle
  };

  return {
    id: session.id,
    timestamp: session.updatedAt || new Date().toISOString(),
    mode: `${session.specialChallenge}:${session.mode}:phased`,
    categories: session.categoriesLabel || 'All Categories',
    totalQuestions: stats.totalQuestions,
    currentIndex: stats.completedQuestions,
    score: currentPhase?.latestScore ?? session.inPhaseScore ?? 0,
    streak: session.inPhaseStreak ?? 0,
    snapshotsJson,
    stateJson: JSON.stringify(statePayload)
  };
}

export function deserializeProgressRecordToPhasedSession(
  record: QuizProgressRecord | null,
  parts: SparePartItem[],
  compatList: CompatItem[],
  priceChanges: PriceChangeRecord[]
): PhasedQuizSession | null {
  if (!record || !record.stateJson) return null;
  try {
    const parsedState = JSON.parse(record.stateJson);
    if (!parsedState || !parsedState.phased || !Array.isArray(parsedState.phasesMeta)) {
      return null;
    }

    const rawSnaps = JSON.parse(record.snapshotsJson || '[]') as CompactQuestionSnapshot[];
    if (!Array.isArray(rawSnaps) || rawSnaps.length === 0) return null;

    const hydratedAll = rawSnaps.map((s) => hydrateQuestion(s, parts, compatList, priceChanges));

    let cursor = 0;
    const phases: QuizPhaseRecord[] = [];
    for (const meta of parsedState.phasesMeta) {
      const count = Number(meta.count) || 0;
      const slice = hydratedAll.slice(cursor, cursor + count);
      cursor += count;
      if (slice.length === 0) continue;
      phases.push({
        phaseNumber: meta.phaseNumber,
        startNumber: meta.startNumber,
        endNumber: meta.endNumber,
        questions: slice,
        status: meta.status || 'not_started',
        attempts: meta.attempts || 0,
        firstAttemptScore: meta.firstAttemptScore ?? null,
        latestScore: meta.latestScore ?? null,
        bestScore: meta.bestScore || 0,
        wrongAnswers: Array.isArray(meta.wrongAnswers) ? meta.wrongAnswers : [],
        studyTimeSec: meta.studyTimeSec || 0,
        quizTimeSpentSec: meta.quizTimeSpentSec || 0,
        lastMaxStreak: meta.lastMaxStreak || 0
      });
    }

    if (phases.length === 0) return null;

    return {
      id: parsedState.sessionId || record.id,
      createdAt: parsedState.createdAt || record.timestamp,
      updatedAt: record.timestamp,
      specialChallenge: parsedState.specialChallenge || 'catalog',
      mode: parsedState.mode || 'mcq',
      pricePracticeTarget: parsedState.pricePracticeTarget || 'dirham',
      isSurvivalMode: Boolean(parsedState.isSurvivalMode),
      timerDuration: typeof parsedState.timerDuration === 'number' ? parsedState.timerDuration : 0,
      shuffleOrder: Boolean(parsedState.shuffleOrder),
      categoriesLabel: record.categories || 'All Categories',
      selectedCats: Array.isArray(parsedState.selectedCats) ? parsedState.selectedCats : [],
      phaseSize: parsedState.phaseSize ?? 10,
      currentPhaseIndex: Math.min(Math.max(0, Number(parsedState.currentPhaseIndex) || 0), phases.length - 1),
      phases,
      inPhaseQuestionIndex: parsedState.inPhaseQuestionIndex,
      inPhaseScore: parsedState.inPhaseScore,
      inPhaseStreak: parsedState.inPhaseStreak,
      inPhaseMaxStreak: parsedState.inPhaseMaxStreak,
      inPhaseLives: parsedState.inPhaseLives,
      inPhaseWrongAnswers: parsedState.inPhaseWrongAnswers,
      inPhaseMatchedPairs: parsedState.inPhaseMatchedPairs,
      inPhaseElapsedQuizSec: parsedState.inPhaseElapsedQuizSec,
      mistakeCountsByTitle: parsedState.mistakeCountsByTitle || {}
    };
  } catch {
    return null;
  }
}

// ============================================================================
// YUAN & ALL-4 MIXED QUIZ ENGINE HELPERS
// ============================================================================

export function parsePositivePrice(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return null;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[¥$AEDd,\s]/gi, '');
    if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export function fmtQuizPrice(num: number): string {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0.0';
  const r = Math.round(n * 10) / 10;
  return r === 0 && n !== 0 ? n.toFixed(2) : r.toFixed(1);
}

export function fmtQuizYuan(num: number): string {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return '0.00';
  return n.toFixed(2);
}

export function hasValidYuanPrice(part: Partial<SparePartItem> | null | undefined): boolean {
  return parsePositivePrice(part?.yuan) !== null;
}

export function getValidPriceKindsForPart(
  part: Partial<SparePartItem> | null | undefined
): QuizPriceKind[] {
  if (!part) return [];
  const kinds: QuizPriceKind[] = [];
  if (parsePositivePrice(part.d) !== null) kinds.push('D');
  if (parsePositivePrice(part.yuan) !== null) kinds.push('yuan');
  if (parsePositivePrice(part.usd) !== null) kinds.push('costUsd');
  if (parsePositivePrice(part.salesPrice) !== null) kinds.push('salesPrice');
  return kinds;
}

export function getPartTargetPriceLabel(
  item: SparePartItem,
  target: QuizPriceKind | 'allThree'
): string {
  if (target === 'D') return `${fmtQuizPrice(item.d)} D`;
  if (target === 'costUsd') return `$${fmtQuizPrice(item.usd)}`;
  if (target === 'yuan') {
    const yuanVal = parsePositivePrice(item.yuan);
    return `¥${fmtQuizYuan(yuanVal ?? 0)}`;
  }
  if (target === 'allThree') {
    return `${fmtQuizPrice(item.d)} D · $${fmtQuizPrice(item.usd)} · $${fmtQuizPrice(item.salesPrice)}`;
  }
  return `$${fmtQuizPrice(item.salesPrice)}`;
}

export function getPartBreakdownStr(item: SparePartItem): string {
  const yuanVal = parsePositivePrice(item.yuan);
  const yuanText = yuanVal !== null ? `¥${fmtQuizYuan(yuanVal)}` : '—';
  return `Price D: ${fmtQuizPrice(item.d)} D · USD+: $${fmtQuizPrice(item.usd)} · Yuan: ${yuanText} · Sales $: $${fmtQuizPrice(item.salesPrice)}`;
}

export function getPriceTrackerItemValues(item: PriceChangeRecord, matchedPart?: SparePartItem) {
  const isYuanRecord = item.priceField === 'yuan' || item.currency === 'CNY';
  const isUsdRecord = item.priceField === 'usd' || item.priceField === 'salesPrice' || item.currency === 'USD';

  const newYuan = isYuanRecord
    ? (parsePositivePrice(item.newValue) ?? parsePositivePrice(item.newD) ?? parsePositivePrice(matchedPart?.yuan))
    : parsePositivePrice(matchedPart?.yuan);

  const oldYuan = isYuanRecord
    ? (parsePositivePrice(item.oldValue) ?? parsePositivePrice(item.oldD) ?? 0)
    : 0;

  const newD = (!isYuanRecord && !isUsdRecord)
    ? (parsePositivePrice(item.newD) ?? parsePositivePrice(matchedPart?.d))
    : parsePositivePrice(matchedPart?.d);

  const newUsd = item.priceField === 'usd'
    ? (parsePositivePrice(item.newValue) ?? parsePositivePrice(item.newUsd) ?? parsePositivePrice(matchedPart?.usd))
    : (parsePositivePrice(item.newUsd) ?? parsePositivePrice(matchedPart?.usd));

  const computedSales = item.priceField === 'salesPrice'
    ? (parsePositivePrice(item.newValue) ?? parsePositivePrice(matchedPart?.salesPrice))
    : (parsePositivePrice(matchedPart?.salesPrice) ?? (item.newUsd > 0 ? Number((item.newUsd * 1.3).toFixed(1)) : null));

  return { isYuanRecord, isUsdRecord, oldYuan, newYuan, newD, newUsd, computedSales };
}

export function getPriceTrackerValidKinds(
  item: PriceChangeRecord,
  matchedPart?: SparePartItem
): QuizPriceKind[] {
  const vals = getPriceTrackerItemValues(item, matchedPart);
  const kinds: QuizPriceKind[] = [];
  if (vals.newD !== null) kinds.push('D');
  if (vals.newYuan !== null) kinds.push('yuan');
  if (vals.newUsd !== null) kinds.push('costUsd');
  if (vals.computedSales !== null) kinds.push('salesPrice');
  return kinds;
}

export interface BuildQuizPoolParams {
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker';
  mode: QuizMode;
  pricePracticeTarget: PricePracticeTarget;
  parts: SparePartItem[];
  compatList: CompatItem[];
  changesList: ChangeItem[];
  priceChanges: PriceChangeRecord[];
  priceTrackerQuizFilter: 'all' | 'new' | 'increase' | 'decrease';
  selectedSeriesModel: string;
  availablePhoneModels: string[];
  phoneModelsMap: Record<string, SparePartItem[]>;
  selMode: 'random' | 'range' | 'custom';
  selectedCats: string[];
  customPickedIds: Set<string>;
  sortOrder: 'cheap' | 'expensive' | 'az';
  startRank: number;
  questionCount: number;
  shuffleOrder: boolean;
  randomFn?: () => number;
}

export function getAvailableQuizPoolCount(params: BuildQuizPoolParams): number {
  const {
    specialChallenge,
    mode,
    pricePracticeTarget,
    parts,
    compatList,
    changesList,
    priceChanges,
    priceTrackerQuizFilter,
    selectedSeriesModel,
    availablePhoneModels,
    phoneModelsMap,
    selMode,
    selectedCats,
    customPickedIds
  } = params;

  if (specialChallenge === 'compat') return compatList.length;

  if (specialChallenge === 'pricetracker') {
    const hasRealChanges = Array.isArray(priceChanges) && priceChanges.length > 0;
    if (!hasRealChanges) {
      const synthBase = pricePracticeTarget === 'yuan'
        ? parts.filter(hasValidYuanPrice)
        : pricePracticeTarget === 'all'
        ? parts.filter(p => getValidPriceKindsForPart(p).length > 0)
        : parts;
      return synthBase.slice(0, 30).length;
    }
    const filteredByType = priceTrackerQuizFilter !== 'all'
      ? priceChanges.filter(c => c.type === priceTrackerQuizFilter)
      : priceChanges;
    if (pricePracticeTarget === 'yuan') {
      return filteredByType.filter(item => {
        const matchedPart = parts.find(p => p.name.toLowerCase() === item.name.toLowerCase());
        return getPriceTrackerItemValues(item, matchedPart).newYuan !== null;
      }).length;
    }
    if (pricePracticeTarget === 'all') {
      return filteredByType.filter(item => {
        const matchedPart = parts.find(p => p.name.toLowerCase() === item.name.toLowerCase());
        return getPriceTrackerValidKinds(item, matchedPart).length > 0;
      }).length;
    }
    return filteredByType.length;
  }

  if (specialChallenge === 'series') {
    const models = selectedSeriesModel && selectedSeriesModel !== '__all__'
      ? [selectedSeriesModel]
      : availablePhoneModels;
    return models.reduce((sum, m) => {
      const mParts = phoneModelsMap[m] || [];
      if (pricePracticeTarget === 'yuan') return sum + mParts.filter(hasValidYuanPrice).length;
      if (pricePracticeTarget === 'all') return sum + mParts.filter(p => getValidPriceKindsForPart(p).length > 0).length;
      return sum + mParts.length;
    }, 0);
  }

  if (mode === 'changes') {
    const partsMap = new Map(parts.map(p => [p.name, p]));
    return changesList.filter(c => {
      if (!(/LCD/i.test(c.cat) || /LCD/i.test(c.name))) return false;
      const actual = partsMap.get(c.name);
      if (!actual) return false;
      if (pricePracticeTarget === 'yuan') return hasValidYuanPrice(actual);
      if (pricePracticeTarget === 'all') return getValidPriceKindsForPart(actual).length > 0;
      return true;
    }).length;
  }

  let base = selMode === 'custom'
    ? parts.filter(p => customPickedIds.has(p.id))
    : selectedCats.length > 0
    ? parts.filter(p => selectedCats.includes(p.cat))
    : parts;

  if (pricePracticeTarget === 'yuan') {
    base = base.filter(hasValidYuanPrice);
  } else if (pricePracticeTarget === 'all') {
    base = base.filter(p => getValidPriceKindsForPart(p).length > 0);
  }

  return base.length;
}

export function buildQuizQuestionPool(params: BuildQuizPoolParams): QuestionItem[] {
  const {
    specialChallenge,
    mode,
    pricePracticeTarget,
    parts,
    compatList,
    changesList,
    priceChanges,
    priceTrackerQuizFilter,
    selectedSeriesModel,
    availablePhoneModels,
    phoneModelsMap,
    selMode,
    selectedCats,
    customPickedIds,
    sortOrder,
    startRank,
    questionCount,
    shuffleOrder
  } = params;
  const rand = params.randomFn || Math.random;
  const pickAssignedMode = () => (['mcq', 'type', 'truefalse'] as const)[Math.floor(rand() * 3)];

  // 1. Compatibility Mode (preserved unchanged)
  if (specialChallenge === 'compat') {
    return compatList.map(c => ({
      id: c.id,
      title: c.lcd,
      subtitle: 'Compatible Screen Model',
      correctVal: c.fits,
      priceKind: 'D',
      rawItem: c,
      breakdownStr: `Cross-compatible with: ${c.fits}`,
      assignedMode: pickAssignedMode()
    }));
  }

  // 2. Price Tracker Quiz Mode (Respects Step 1 Price choice including Yuan & All 4 Mixed)
  if (specialChallenge === 'pricetracker') {
    let trackerList = (priceChanges && priceChanges.length > 0) ? priceChanges : [];
    if (trackerList.length === 0) {
      const synthSource = pricePracticeTarget === 'yuan'
        ? parts.filter(hasValidYuanPrice)
        : pricePracticeTarget === 'all'
        ? parts.filter(p => getValidPriceKindsForPart(p).length > 0)
        : parts;
      trackerList = synthSource.slice(0, 30).map((p, i) => {
        const type: 'new' | 'increase' | 'decrease' = (i % 3 === 0 ? 'increase' : (i % 3 === 1 ? 'decrease' : 'new'));
        const oldD = type === 'new' ? 0 : (type === 'increase' ? Number((p.d * 0.85).toFixed(1)) : Number((p.d * 1.15).toFixed(1)));
        const deltaD = Math.round((p.d - oldD) * 10) / 10;
        return {
          id: `pc-${p.id}`,
          name: p.name,
          cat: p.cat,
          oldD,
          newD: p.d,
          oldUsd: Number((oldD / 3.67).toFixed(2)),
          newUsd: p.usd,
          type,
          deltaD,
          percentage: oldD > 0 ? Math.round(((p.d - oldD) / oldD) * 100) : 100,
          date: new Date().toISOString().split('T')[0],
          note: 'Tracked product change'
        };
      });
    }

    if (priceTrackerQuizFilter !== 'all') {
      trackerList = trackerList.filter(c => c.type === priceTrackerQuizFilter);
    }

    const result: QuestionItem[] = [];
    for (const item of trackerList) {
      const matchedPart = parts.find(p => p.name.toLowerCase() === item.name.toLowerCase());
      const vals = getPriceTrackerItemValues(item, matchedPart);

      let targetKind: QuizPriceKind = 'D';
      if (pricePracticeTarget === 'yuan') {
        if (vals.newYuan === null) continue; // Exclude records without Yuan data
        targetKind = 'yuan';
      } else if (pricePracticeTarget === 'all') {
        const validKinds = getPriceTrackerValidKinds(item, matchedPart);
        if (validKinds.length === 0) continue;
        targetKind = validKinds[Math.floor(rand() * validKinds.length)];
      } else if (pricePracticeTarget === 'dirham') {
        targetKind = 'D';
      } else if (pricePracticeTarget === 'costUsd') {
        targetKind = 'costUsd';
      } else {
        targetKind = 'salesPrice';
      }

      const typeLabel =
        item.type === 'new' ? 'NEW PRODUCT ARRIVAL' :
        item.type === 'increase' ? 'PRICE INCREASE' : 'PRICE DECREASE';

      const oldInfo = item.type === 'new'
        ? `Category: ${item.cat} · Newly Added`
        : vals.isYuanRecord
        ? `Old Price was: ¥${fmtQuizYuan(vals.oldYuan)}`
        : `Old Price was: ${fmtQuizPrice(item.oldD)} D ($${fmtQuizPrice(item.oldUsd)})`;

      const effD = vals.newD ?? item.newD ?? 0;
      const effUsd = vals.newUsd ?? item.newUsd ?? 0;
      const effSales = vals.computedSales ?? Number((item.newUsd * 1.3).toFixed(1));
      const effYuan = vals.newYuan;

      const correctVal =
        targetKind === 'D'
          ? `${fmtQuizPrice(effD)} D`
          : targetKind === 'yuan'
          ? `¥${fmtQuizYuan(effYuan ?? 0)}`
          : targetKind === 'costUsd'
          ? `$${fmtQuizPrice(effUsd)}`
          : `$${fmtQuizPrice(effSales)}`;

      const yuanBreakdownPart = effYuan !== null ? ` · Yuan: ¥${fmtQuizYuan(effYuan)}` : '';
      const breakdownStr = item.type === 'new'
        ? `New Product: ${item.name} (${item.cat}) · Price D: ${fmtQuizPrice(effD)} D${yuanBreakdownPart} · USD+: $${fmtQuizPrice(effUsd)} · Sales $: $${fmtQuizPrice(effSales)}`
        : vals.isYuanRecord
        ? `Old Yuan: ¥${fmtQuizYuan(vals.oldYuan)} ➔ New Yuan: ¥${fmtQuizYuan(effYuan ?? 0)} · Price D: ${fmtQuizPrice(effD)} D · USD+: $${fmtQuizPrice(effUsd)} · Sales $: $${fmtQuizPrice(effSales)}`
        : `Old: ${fmtQuizPrice(item.oldD)} D ($${fmtQuizPrice(item.oldUsd)}) ➔ New: ${fmtQuizPrice(item.newD)} D ($${fmtQuizPrice(item.newUsd)})${yuanBreakdownPart} · Sales $: $${fmtQuizPrice(effSales)} · Delta: ${item.deltaD > 0 ? '+' : ''}${fmtQuizPrice(item.deltaD)} D (${item.percentage}%)`;

      result.push({
        id: `pt-${item.id}`,
        title: item.name,
        subtitle: `${typeLabel} · ${oldInfo}`,
        correctVal,
        priceKind: targetKind,
        rawItem: item,
        breakdownStr,
        assignedMode: pickAssignedMode(),
        priceTrackerType: item.type,
        oldD: item.oldD,
        newD: item.newD,
        oldUsd: item.oldUsd,
        newUsd: item.newUsd,
        deltaD: item.deltaD,
        percentage: item.percentage,
        date: item.date,
        companyName: matchedPart?.companyName || (item as any).companyName,
        shippingMethod: matchedPart?.shippingMethod || (item as any).shippingMethod || 'air',
        origin: matchedPart?.origin || (item as any).origin || (item.cat && item.cat.includes('LCD') ? 'China' : 'Dubai')
      });
    }
    return result;
  }

  // 3. Series Products Mode (Respects Step 1 Price choice including Yuan & All 4 Mixed)
  if (specialChallenge === 'series') {
    const modelsToPractice = (selectedSeriesModel && selectedSeriesModel !== '__all__')
      ? [selectedSeriesModel]
      : availablePhoneModels;

    const seriesPool: QuestionItem[] = [];
    modelsToPractice.forEach(model => {
      const rawModelParts = phoneModelsMap[model] || [];
      const modelParts = pricePracticeTarget === 'yuan'
        ? rawModelParts.filter(hasValidYuanPrice)
        : pricePracticeTarget === 'all'
        ? rawModelParts.filter(p => getValidPriceKindsForPart(p).length > 0)
        : rawModelParts;

      modelParts.forEach((part, idx) => {
        const makeSeriesQ = (
          targetKind: QuizPriceKind,
          label: string,
          stepText?: string
        ): QuestionItem => {
          const yuanVal = parsePositivePrice(part.yuan);
          const yuanPart = yuanVal !== null ? ` · Yuan: ¥${fmtQuizYuan(yuanVal)}` : '';
          return {
            id: `series-${model}-${part.id}-${targetKind}`,
            title: part.name,
            subtitle: `📱 Series: ${model} · Part ${idx + 1} of ${modelParts.length} (${part.cat})`,
            priceTargetLabel: label,
            priceStep: stepText || `Part ${idx + 1} of ${modelParts.length}`,
            correctVal: getPartTargetPriceLabel(part, targetKind),
            priceKind: targetKind,
            rawItem: part,
            breakdownStr: `Model: ${model} · Part: ${part.name} (${part.cat}) ➔ Price D: ${fmtQuizPrice(part.d)} D${yuanPart} · USD+: $${fmtQuizPrice(part.usd)} · Sales $: $${fmtQuizPrice(part.salesPrice)}`,
            seriesModel: model,
            seriesPartName: part.name,
            seriesPartIndex: idx + 1,
            seriesTotalParts: modelParts.length,
            assignedMode: pickAssignedMode(),
            companyName: part.companyName,
            shippingMethod: part.shippingMethod || 'air',
            origin: part.origin || (part.cat && part.cat.includes('LCD') ? 'China' : 'Dubai')
          };
        };

        if (pricePracticeTarget === 'dirham') {
          seriesPool.push(makeSeriesQ('D', 'Price D (Dirham AED)'));
        } else if (pricePracticeTarget === 'yuan') {
          seriesPool.push(makeSeriesQ('yuan', 'Price Yuan (¥)'));
        } else if (pricePracticeTarget === 'costUsd') {
          seriesPool.push(makeSeriesQ('costUsd', 'USD+ (Cost in USD)'));
        } else if (pricePracticeTarget === 'salesPrice') {
          seriesPool.push(makeSeriesQ('salesPrice', 'Sale Price ($)'));
        } else {
          const validKinds = getValidPriceKindsForPart(part);
          if (validKinds.length === 0) return;
          const chosen = validKinds[Math.floor(rand() * validKinds.length)];
          const label =
            chosen === 'D' ? 'Price D (Dirham AED)' :
            chosen === 'yuan' ? 'Price Yuan (¥)' :
            chosen === 'costUsd' ? 'USD+ (Cost in USD)' :
            'Sale Price ($)';
          seriesPool.push(makeSeriesQ(chosen, label));
        }
      });
    });
    return seriesPool;
  }

  // 4. Standard Catalog Changes Mode
  if (mode === 'changes') {
    const partsMap = new Map(parts.map(p => [p.name, p]));
    return changesList
      .filter(c => /LCD/i.test(c.cat) || /LCD/i.test(c.name))
      .map(c => {
        const actual = partsMap.get(c.name);
        if (!actual) return null;

        let target: QuizPriceKind = 'D';
        if (pricePracticeTarget === 'yuan') {
          if (!hasValidYuanPrice(actual)) return null;
          target = 'yuan';
        } else if (pricePracticeTarget === 'all') {
          const validKinds = getValidPriceKindsForPart(actual);
          if (validKinds.length === 0) return null;
          target = validKinds[Math.floor(rand() * validKinds.length)];
        } else if (pricePracticeTarget === 'dirham') {
          target = 'D';
        } else if (pricePracticeTarget === 'costUsd') {
          target = 'costUsd';
        } else {
          target = 'salesPrice';
        }

        return {
          id: `chg-${c.name}`,
          title: c.name,
          subtitle: c.type === 'new' ? 'NEW STOCK' : 'PRICE CHANGE',
          correctVal: getPartTargetPriceLabel(actual, target),
          priceKind: target,
          rawItem: actual,
          breakdownStr: getPartBreakdownStr(actual),
          assignedMode: pickAssignedMode(),
          companyName: actual.companyName,
          shippingMethod: actual.shippingMethod || 'air',
          origin: actual.origin || (actual.cat && actual.cat.includes('LCD') ? 'China' : 'Dubai')
        } as QuestionItem;
      })
      .filter(Boolean) as QuestionItem[];
  }

  // 5. Standard Catalog Products Mode with Category, Custom, or Range filtering
  let pool = selMode === 'custom'
    ? parts.filter(p => customPickedIds.has(p.id))
    : selectedCats.length > 0
    ? parts.filter(p => selectedCats.includes(p.cat))
    : [...parts];

  if (pricePracticeTarget === 'yuan') {
    pool = pool.filter(hasValidYuanPrice);
  } else if (pricePracticeTarget === 'all') {
    pool = pool.filter(p => getValidPriceKindsForPart(p).length > 0);
  }

  if (selMode === 'range') {
    if (sortOrder === 'cheap') {
      pool.sort((a, b) =>
        pricePracticeTarget === 'yuan'
          ? ((parsePositivePrice(a.yuan) ?? 0) - (parsePositivePrice(b.yuan) ?? 0))
          : (a.d - b.d)
      );
    } else if (sortOrder === 'expensive') {
      pool.sort((a, b) =>
        pricePracticeTarget === 'yuan'
          ? ((parsePositivePrice(b.yuan) ?? 0) - (parsePositivePrice(a.yuan) ?? 0))
          : (b.d - a.d)
      );
    } else {
      pool.sort((a, b) => a.name.localeCompare(b.name));
    }
    const startIdx = Math.max(0, startRank - 1);
    pool = pool.slice(startIdx, startIdx + questionCount);
  } else if (shuffleOrder) {
    pool = shuffleArray(pool);
  }

  return pool.map(p => {
    let targetKind: QuizPriceKind = 'D';
    if (pricePracticeTarget === 'all') {
      const validKinds = getValidPriceKindsForPart(p);
      targetKind = validKinds[Math.floor(rand() * validKinds.length)] || 'D';
    } else if (pricePracticeTarget === 'dirham') {
      targetKind = 'D';
    } else if (pricePracticeTarget === 'yuan') {
      targetKind = 'yuan';
    } else if (pricePracticeTarget === 'costUsd') {
      targetKind = 'costUsd';
    } else if (pricePracticeTarget === 'salesPrice') {
      targetKind = 'salesPrice';
    }

    const frozenPart: SparePartItem = { ...p };
    return {
      id: frozenPart.id,
      title: frozenPart.name,
      subtitle: frozenPart.cat,
      correctVal: getPartTargetPriceLabel(frozenPart, targetKind),
      priceKind: targetKind,
      rawItem: frozenPart,
      allThreeAnswers: {
        d: frozenPart.d,
        usd: frozenPart.usd,
        salesPrice: frozenPart.salesPrice
      },
      breakdownStr: getPartBreakdownStr(frozenPart),
      assignedMode: pickAssignedMode(),
      companyName: frozenPart.companyName,
      shippingMethod: frozenPart.shippingMethod || 'air',
      origin: frozenPart.origin || (frozenPart.cat && frozenPart.cat.includes('LCD') ? 'China' : 'Dubai')
    };
  });
}

export function generateMcqOptionsForQuestion(
  currentQ: QuestionItem,
  parts: SparePartItem[],
  compatList: CompatItem[],
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker'
): string[] {
  const correct = currentQ.correctVal;
  const options = new Set<string>([correct]);

  if (specialChallenge === 'compat') {
    const allFits = compatList.map(c => c.fits);
    const shuffled = shuffleArray(allFits);
    for (const fit of shuffled) {
      if (options.size >= 4) break;
      options.add(fit);
    }
  } else if (specialChallenge === 'pricetracker' && currentQ.priceKind === 'D') {
    if (currentQ.oldD && currentQ.oldD > 0) {
      options.add(`${fmtQuizPrice(currentQ.oldD)} D`);
    }
    const shuffled = shuffleArray(parts);
    for (const p of shuffled) {
      if (options.size >= 4) break;
      options.add(`${fmtQuizPrice(p.d)} D`);
    }
  } else if (specialChallenge === 'pricetracker' && currentQ.priceKind === 'yuan') {
    const rawPc = currentQ.rawItem as PriceChangeRecord;
    const oldVal = rawPc && (rawPc.priceField === 'yuan' || rawPc.currency === 'CNY')
      ? parsePositivePrice(rawPc.oldValue ?? rawPc.oldD)
      : null;
    if (oldVal !== null) {
      options.add(`¥${fmtQuizYuan(oldVal)}`);
    }
    const shuffledYuanParts = shuffleArray(parts.filter(hasValidYuanPrice));
    for (const p of shuffledYuanParts) {
      if (options.size >= 4) break;
      options.add(getPartTargetPriceLabel(p, 'yuan'));
    }
  } else if (currentQ.priceKind === 'allThree') {
    const otherParts = shuffleArray(parts.filter(p => p.name !== currentQ.title));
    for (const p of otherParts) {
      if (options.size >= 4) break;
      options.add(`${fmtQuizPrice(p.d)} D · $${fmtQuizPrice(p.usd)} · $${fmtQuizPrice(p.salesPrice)}`);
    }
    if (options.size < 4 && currentQ.allThreeAnswers) {
      const { d, usd, salesPrice } = currentQ.allThreeAnswers;
      options.add(`${fmtQuizPrice(d * 1.2)} D · $${fmtQuizPrice(usd * 1.2)} · $${fmtQuizPrice(salesPrice * 1.2)}`);
      options.add(`${fmtQuizPrice(d * 0.8)} D · $${fmtQuizPrice(usd * 0.8)} · $${fmtQuizPrice(salesPrice * 0.8)}`);
      options.add(`${fmtQuizPrice(d * 1.5)} D · $${fmtQuizPrice(usd * 1.5)} · $${fmtQuizPrice(salesPrice * 1.5)}`);
    }
  } else {
    const targetKind = currentQ.priceKind as QuizPriceKind;
    const candidateParts = targetKind === 'yuan'
      ? parts.filter(hasValidYuanPrice)
      : parts;
    const shuffledParts = shuffleArray(candidateParts);
    for (const p of shuffledParts) {
      if (options.size >= 4) break;
      options.add(getPartTargetPriceLabel(p, targetKind));
    }
  }

  // Ensure up to 4 positive options when target is yuan and catalog has <4 distinct Yuan prices
  if (currentQ.priceKind === 'yuan' && options.size < 4) {
    const baseNum = parsePositivePrice(correct) ?? 10;
    const deltas = [2.5, -1.5, 5.0, 1.25, -2.5, 8.0];
    for (const delta of deltas) {
      if (options.size >= 4) break;
      const cand = Math.max(0.5, Number((baseNum + delta).toFixed(2)));
      options.add(`¥${fmtQuizYuan(cand)}`);
    }
  }

  return shuffleArray(Array.from(options));
}

export function generateTrueFalseDataForQuestion(
  currentQ: QuestionItem,
  parts: SparePartItem[],
  compatList: CompatItem[],
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker',
  forceShouldBeTrue?: boolean,
  randomFn: () => number = Math.random
): { shownVal: string; isActuallyTrue: boolean } {
  const shouldBeTrue = forceShouldBeTrue !== undefined ? forceShouldBeTrue : randomFn() > 0.5;
  if (shouldBeTrue) {
    return { shownVal: currentQ.correctVal, isActuallyTrue: true };
  }

  if (specialChallenge === 'compat') {
    const otherCompat = compatList.find(c => c.fits !== currentQ.correctVal);
    return { shownVal: otherCompat ? otherCompat.fits : 'iPhone 13 Pro / 13 Pro Max', isActuallyTrue: false };
  }

  if (currentQ.priceKind === 'allThree') {
    const other = parts.find(p => p.name !== currentQ.title);
    const fake = other
      ? `${fmtQuizPrice(other.d)} D · $${fmtQuizPrice(other.usd)} · $${fmtQuizPrice(other.salesPrice)}`
      : (currentQ.allThreeAnswers
          ? `${fmtQuizPrice(currentQ.allThreeAnswers.d * 1.3)} D · $${fmtQuizPrice(currentQ.allThreeAnswers.usd * 1.3)} · $${fmtQuizPrice(currentQ.allThreeAnswers.salesPrice * 1.3)}`
          : '24.5 D · $6.8 · $6.8');
    return { shownVal: fake, isActuallyTrue: false };
  }

  const targetKind = currentQ.priceKind as QuizPriceKind;
  const candidateParts = parts.filter(p => {
    if (p.name === currentQ.title) return false;
    if (targetKind === 'yuan' && !hasValidYuanPrice(p)) return false;
    return getPartTargetPriceLabel(p, targetKind) !== currentQ.correctVal;
  });

  if (candidateParts.length > 0) {
    const picked = candidateParts[Math.floor(randomFn() * candidateParts.length)];
    return { shownVal: getPartTargetPriceLabel(picked, targetKind), isActuallyTrue: false };
  }

  if (targetKind === 'yuan') {
    const baseNum = parsePositivePrice(currentQ.correctVal) ?? 10;
    const alt = Math.max(0.5, Number((baseNum + 2.5).toFixed(2)));
    return { shownVal: `¥${fmtQuizYuan(alt)}`, isActuallyTrue: false };
  }

  const fallback = targetKind === 'D' ? '24.5 D' : '$24.5';
  return { shownVal: fallback === currentQ.correctVal ? '$29.5' : fallback, isActuallyTrue: false };
}

export function evaluateTypedQuizAnswer(
  userInput: string,
  currentQ: QuestionItem,
  specialChallenge: 'catalog' | 'series' | 'compat' | 'pricetracker'
): boolean {
  if (!userInput.trim()) return false;
  if (specialChallenge === 'compat' || currentQ.subtitle === 'Compatible Screen Model') {
    const u = userInput.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const c = currentQ.correctVal.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return u.length >= 2 && (c === u || c.includes(u) || u.includes(c));
  }
  const cleanUser = userInput.trim().toLowerCase().replace(/[^0-9.]/g, '');
  const cleanCorrect = currentQ.correctVal.toLowerCase().replace(/[^0-9.]/g, '');
  const userNum = parseFloat(cleanUser);
  const correctNum = parseFloat(cleanCorrect);
  const tolerance = currentQ.priceKind === 'yuan' ? 0.015 : 0.25;
  return !isNaN(userNum) && !isNaN(correctNum) && Math.abs(userNum - correctNum) < tolerance;
}

