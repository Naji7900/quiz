import { SparePartItem, CompatItem, ChangeItem, PriceChangeRecord } from '../data/initialData';
import type { QuizProgressRecord } from '../services/googleSheetsService';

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

export type PricePracticeTarget = 'all' | 'dirham' | 'costUsd' | 'salesPrice';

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
  const matchedPart =
    parts.find((p) => p.id === snap.id || p.name.toLowerCase() === snap.t.toLowerCase()) ||
    ({
      id: snap.id,
      cat: snap.s || 'Catalog',
      name: snap.t,
      d: snap.a3?.d ?? 0,
      usd: snap.a3?.usd ?? 0,
      yuan: 0,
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
    const yuanVal = typeof matchedPart.yuan === 'number' ? matchedPart.yuan : 0;
    breakdownStr = `Price D: ${dVal.toFixed(1)} D · USD+: $${usdVal.toFixed(1)} · Yuan: ¥${yuanVal.toFixed(1)} · Sales $: $${salesVal.toFixed(1)}`;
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
