import React, { useState, useRef } from 'react';
import {
  BookOpen,
  Play,
  RotateCcw,
  Pause,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Trophy,
  Clock,
  Layers,
  AlertTriangle,
  Building2,
  Plane,
  Ship,
  ArrowRight,
  Search,
  Sparkles,
  Target,
  Award
} from 'lucide-react';
import { SparePartItem, CompatItem, PriceChangeRecord } from '../data/initialData';
import {
  PhasedQuizSession,
  QuizPhaseRecord,
  PhaseWrongAnswer,
  PricePracticeTarget,
  computePhasedSessionStats,
  formatDurationCompact,
  parsePositivePrice,
  fmtQuizYuan
} from '../utils/quizPhaseEngine';
import { sound } from '../services/soundService';

interface StudyPreviewScreenProps {
  session: PhasedQuizSession;
  activePhase: QuizPhaseRecord;
  studyElapsedSec: number;
  pricePracticeTarget: PricePracticeTarget;
  onStartQuizPhase: () => void;
  onSelectPhaseForStudy: (phaseIndex: number) => void;
  onPreviousPhase: () => void;
  onSaveAndPause: () => void;
  onBackToSetup: () => void;
}

const fmtPrice = (num: number | undefined | null) => {
  const n = Number(num ?? 0);
  if (!Number.isFinite(n)) return '0.0';
  const r = Math.round(n * 10) / 10;
  return r === 0 && n !== 0 ? n.toFixed(2) : r.toFixed(1);
};

export const StudyPreviewScreen: React.FC<StudyPreviewScreenProps> = ({
  session,
  activePhase,
  studyElapsedSec,
  pricePracticeTarget,
  onStartQuizPhase,
  onSelectPhaseForStudy,
  onPreviousPhase,
  onSaveAndPause,
  onBackToSetup
}) => {
  const stats = computePhasedSessionStats(session);
  const isCompat = session.specialChallenge === 'compat';
  const isPriceTracker = session.specialChallenge === 'pricetracker';
  const hasPrevPhase = session.currentPhaseIndex > 0;

  const targetHint =
    isCompat
      ? 'Compatibility (Fits Models)'
      : pricePracticeTarget === 'dirham'
      ? 'Price D (AED)'
      : pricePracticeTarget === 'yuan'
      ? 'Price Yuan (¥)'
      : pricePracticeTarget === 'costUsd'
      ? 'USD+ (Cost)'
      : pricePracticeTarget === 'salesPrice'
      ? 'Sales Price ($)'
      : 'All 4 Prices (Mixed)';

  return (
    <div className="bg-[#0b111e] border-2 border-cyan-500/40 rounded-3xl p-4 sm:p-7 lg:p-8 shadow-2xl space-y-5 w-full animate-in fade-in duration-150">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-mono text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" />
              <span>Study Preview · Phase {String(activePhase.phaseNumber).padStart(2, '0')} of {String(session.phases.length).padStart(2, '0')}</span>
            </span>
            <span className="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 font-mono text-xs font-semibold">
              Questions {activePhase.startNumber}–{activePhase.endNumber} ({activePhase.questions.length} items)
            </span>
            <span className="px-2.5 py-1 rounded-xl bg-indigo-950/70 border border-indigo-700/60 text-indigo-300 text-xs font-semibold">
              Target: {targetHint}
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Study These {activePhase.questions.length} {isCompat ? 'Compatible LCDs' : 'Products'} Before Starting Phase {String(activePhase.phaseNumber).padStart(2, '0')} Quiz
          </h2>
          <p className="text-xs sm:text-sm text-slate-400">
            Unlimited study time — take as long as you need to memorize the exact values, then click <strong className="text-cyan-300">Start Quiz</strong> when ready.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="px-3.5 py-2 rounded-2xl bg-[#070c18] border border-slate-800 flex items-center gap-2 font-mono text-xs">
            <Clock className="w-4 h-4 text-cyan-400" />
            <div className="text-left">
              <span className="text-[10px] text-slate-400 block font-sans">Study Time</span>
              <span className="text-cyan-300 font-bold text-sm">{formatDurationCompact(studyElapsedSec)}</span>
            </div>
          </div>
          <div className="px-3.5 py-2 rounded-2xl bg-[#070c18] border border-slate-800 flex items-center gap-2 font-mono text-xs">
            <Layers className="w-4 h-4 text-emerald-400" />
            <div className="text-left">
              <span className="text-[10px] text-slate-400 block font-sans">Session Progress</span>
              <span className="text-emerald-300 font-bold text-sm">
                {stats.completedQuestions}/{stats.totalQuestions} ({stats.overallProgressPct}%)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Phase Step Strip */}
      {session.phases.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {session.phases.map((p, idx) => {
            const isCurrent = idx === session.currentPhaseIndex;
            const isDone = p.status === 'completed';
            return (
              <button
                key={p.phaseNumber}
                type="button"
                onClick={() => {
                  sound.playTick();
                  onSelectPhaseForStudy(idx);
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-semibold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  isCurrent
                    ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold shadow-md'
                    : isDone
                    ? 'bg-emerald-950/60 border-emerald-600/50 text-emerald-300 hover:bg-emerald-900/50'
                    : 'bg-[#070c18] border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
              >
                <span>P{String(p.phaseNumber).padStart(2, '0')}</span>
                <span className="text-[10px] opacity-80">({p.startNumber}-{p.endNumber})</span>
                {isDone && !isCurrent && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Study Content: Adapted for Compatibility vs Price Tracker vs Catalog/Series */}
      {isCompat ? (
        <>
          {/* Desktop/Tablet Table */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-800 bg-[#070c18]">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-900/90 text-slate-300 uppercase text-[11px] font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3.5 w-16 text-center">#</th>
                  <th className="py-3 px-4">Main Model / LCD</th>
                  <th className="py-3 px-4 text-cyan-300">Compatible Models (Fits)</th>
                  <th className="py-3 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {activePhase.questions.map((q, idx) => {
                  const compat = q.rawItem as CompatItem;
                  return (
                    <tr key={`${q.id}-${idx}`} className="hover:bg-slate-900/60">
                      <td className="py-3 px-3.5 text-center font-mono text-xs text-slate-400">
                        {activePhase.startNumber + idx}
                      </td>
                      <td className="py-3 px-4 font-semibold text-white">{q.title}</td>
                      <td className="py-3 px-4 font-mono font-bold text-cyan-300">{compat?.fits || q.correctVal}</td>
                      <td className="py-3 px-4 text-xs text-slate-400">{compat?.note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Study Cards */}
          <div className="grid md:hidden grid-cols-1 gap-2.5">
            {activePhase.questions.map((q, idx) => {
              const compat = q.rawItem as CompatItem;
              return (
                <div key={`${q.id}-${idx}`} className="p-3.5 rounded-2xl bg-[#070c18] border border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>#{activePhase.startNumber + idx}</span>
                    <span>Compatibility</span>
                  </div>
                  <div className="font-bold text-white text-sm">{q.title}</div>
                  <div className="text-xs font-mono font-bold text-cyan-300 bg-cyan-950/50 border border-cyan-800/50 rounded-xl px-2.5 py-1.5">
                    Fits: {compat?.fits || q.correctVal}
                  </div>
                  {compat?.note && <div className="text-xs text-slate-400">{compat.note}</div>}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {/* Price Quizzes Study Table (Desktop & Tablet) */}
          <div className="hidden md:block overflow-x-auto max-h-[540px] rounded-2xl border border-slate-800 bg-[#070c18]">
            <table className="w-full min-w-[860px] text-left text-xs sm:text-sm">
              <thead className="sticky top-0 bg-slate-900 text-slate-300 uppercase text-[11px] font-semibold border-b border-slate-800 z-10">
                <tr>
                  <th className="py-3 px-3 text-center w-16">#</th>
                  <th className="py-3 px-3.5">Product Name</th>
                  <th className="py-3 px-3 font-mono text-cyan-300">Product ID</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3">Company</th>
                  <th className={`py-3 px-3 text-right font-mono ${pricePracticeTarget === 'dirham' || pricePracticeTarget === 'all' ? 'text-cyan-300 bg-cyan-950/40' : 'text-cyan-400/80'}`}>
                    Price D {pricePracticeTarget === 'dirham' ? '★' : ''}
                  </th>
                  <th className={`py-3 px-3 text-right font-mono ${pricePracticeTarget === 'yuan' || pricePracticeTarget === 'all' ? 'text-amber-300 bg-amber-950/40' : 'text-amber-400/80'}`}>
                    Yuan ¥ {pricePracticeTarget === 'yuan' ? '★' : ''}
                  </th>
                  <th className={`py-3 px-3 text-right font-mono ${pricePracticeTarget === 'costUsd' || pricePracticeTarget === 'all' ? 'text-emerald-300 bg-emerald-950/40' : 'text-emerald-400/80'}`}>
                    USD+ {pricePracticeTarget === 'costUsd' ? '★' : ''}
                  </th>
                  <th className={`py-3 px-3 text-right font-mono ${pricePracticeTarget === 'salesPrice' || pricePracticeTarget === 'all' ? 'text-violet-300 bg-violet-950/40' : 'text-violet-400/80'}`}>
                    Sales Price {pricePracticeTarget === 'salesPrice' ? '★' : ''}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {activePhase.questions.map((q, idx) => {
                  const part = q.rawItem as SparePartItem;
                  const pc = isPriceTracker ? (q.rawItem as PriceChangeRecord) : null;
                  const globalNum = activePhase.startNumber + idx;
                  const prodId = (part && part.id && !String(part.id).startsWith('pt-')) ? part.id : q.id;
                  const cat = part?.cat || pc?.cat || q.subtitle || '—';
                  const company = q.companyName || part?.companyName || '—';
                  const dVal = q.allThreeAnswers?.d ?? (pc ? pc.newD : part?.d);
                  const yuanVal =
                    parsePositivePrice(part?.yuan) ??
                    (pc && (pc.priceField === 'yuan' || pc.currency === 'CNY')
                      ? (parsePositivePrice(pc.newValue) ?? parsePositivePrice(pc.newD))
                      : null) ??
                    (q.priceKind === 'yuan' ? parsePositivePrice(q.correctVal) : null);
                  const usdVal = q.allThreeAnswers?.usd ?? (pc ? pc.newUsd : part?.usd);
                  const salesVal = q.allThreeAnswers?.salesPrice ?? part?.salesPrice;

                  const hlD = q.priceKind === 'D' || q.priceKind === 'allThree';
                  const hlYuan = q.priceKind === 'yuan';
                  const hlUsd = q.priceKind === 'costUsd' || q.priceKind === 'allThree';
                  const hlSales = q.priceKind === 'salesPrice' || q.priceKind === 'allThree';

                  return (
                    <tr key={`${q.id}-${idx}`} className="hover:bg-slate-900/60 transition-colors">
                      <td className="py-3 px-3 text-center font-mono text-xs text-slate-400 tabular-nums">
                        {globalNum}
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-white">{q.title}</div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-mono text-slate-400">
                          <span>{q.shippingMethod === 'sea' ? '🚢 By Sea' : '✈️ By Air'}</span>
                          <span>·</span>
                          <span>{q.origin === 'China' ? '🇨🇳 China' : '🇦🇪 Dubai'}</span>
                          {pricePracticeTarget === 'all' && (
                            <span className="px-1.5 py-0.2 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                              Quiz: {q.priceKind === 'D' ? 'Price D' : q.priceKind === 'yuan' ? 'Yuan ¥' : q.priceKind === 'costUsd' ? 'USD+' : 'Sales $'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-cyan-300 whitespace-nowrap">{prodId}</td>
                      <td className="py-3 px-3 text-xs text-slate-300 whitespace-nowrap">{cat}</td>
                      <td className="py-3 px-3 text-xs text-indigo-300 whitespace-nowrap">{company}</td>
                      <td className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${hlD ? 'text-cyan-300 bg-cyan-950/25' : 'text-slate-300'}`}>
                        {dVal !== undefined && dVal !== null ? `${fmtPrice(dVal)} D` : '—'}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${hlYuan ? 'text-amber-300 bg-amber-950/25' : 'text-amber-300'}`}>
                        {yuanVal !== null ? `¥${fmtQuizYuan(yuanVal)}` : '—'}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${hlUsd ? 'text-emerald-300 bg-emerald-950/25' : 'text-slate-300'}`}>
                        {usdVal !== undefined && usdVal !== null ? `$${fmtPrice(usdVal)}` : '—'}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${hlSales ? 'text-violet-300 bg-violet-950/25' : 'text-slate-300'}`}>
                        {salesVal !== undefined && salesVal !== null ? `$${fmtPrice(salesVal)}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Study Cards */}
          <div className="grid md:hidden grid-cols-1 gap-2.5 max-h-[540px] overflow-y-auto pr-0.5">
            {activePhase.questions.map((q, idx) => {
              const part = q.rawItem as SparePartItem;
              const pc = isPriceTracker ? (q.rawItem as PriceChangeRecord) : null;
              const globalNum = activePhase.startNumber + idx;
              const prodId = (part && part.id && !String(part.id).startsWith('pt-')) ? part.id : q.id;
              const cat = part?.cat || pc?.cat || q.subtitle || '—';
              const company = q.companyName || part?.companyName || '—';
              const dVal = q.allThreeAnswers?.d ?? (pc ? pc.newD : part?.d);
              const yuanVal =
                parsePositivePrice(part?.yuan) ??
                (pc && (pc.priceField === 'yuan' || pc.currency === 'CNY')
                  ? (parsePositivePrice(pc.newValue) ?? parsePositivePrice(pc.newD))
                  : null) ??
                (q.priceKind === 'yuan' ? parsePositivePrice(q.correctVal) : null);
              const usdVal = q.allThreeAnswers?.usd ?? (pc ? pc.newUsd : part?.usd);
              const salesVal = q.allThreeAnswers?.salesPrice ?? part?.salesPrice;

              return (
                <div key={`${q.id}-${idx}`} className="p-3.5 rounded-2xl bg-[#070c18] border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-400">#{globalNum}</span>
                      <span className="px-2 py-0.5 rounded bg-cyan-950/80 border border-cyan-700/60 text-cyan-300 font-bold">{prodId}</span>
                    </div>
                    <span className="text-slate-400">{cat}</span>
                  </div>
                  <div className="font-bold text-white text-sm leading-snug">{q.title}</div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                    <span className="text-indigo-300 font-semibold">🏢 {company}</span>
                    <span>{q.shippingMethod === 'sea' ? '🚢 By Sea' : '✈️ By Air'}</span>
                    <span>{q.origin === 'China' ? '🇨🇳 China' : '🇦🇪 Dubai'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-xs pt-1">
                    <div className={`p-2 rounded-xl border ${q.priceKind === 'D' ? 'bg-cyan-950/35 border-cyan-500/50' : 'bg-slate-900/70 border-slate-800'}`}>
                      <span className="text-[10px] text-slate-400 block font-sans">Price D</span>
                      <span className="text-cyan-300 font-bold">{dVal !== undefined ? `${fmtPrice(dVal)} D` : '—'}</span>
                    </div>
                    <div className={`p-2 rounded-xl border ${q.priceKind === 'yuan' ? 'bg-amber-950/35 border-amber-500/50' : 'bg-slate-900/70 border-slate-800'}`}>
                      <span className="text-[10px] text-slate-400 block font-sans">Yuan ¥</span>
                      <span className="text-amber-300 font-bold">{yuanVal !== null ? `¥${fmtQuizYuan(yuanVal)}` : '—'}</span>
                    </div>
                    <div className={`p-2 rounded-xl border ${q.priceKind === 'costUsd' ? 'bg-emerald-950/35 border-emerald-500/50' : 'bg-slate-900/70 border-slate-800'}`}>
                      <span className="text-[10px] text-slate-400 block font-sans">USD+</span>
                      <span className="text-emerald-300 font-bold">{usdVal !== undefined ? `$${fmtPrice(usdVal)}` : '—'}</span>
                    </div>
                    <div className={`p-2 rounded-xl border ${q.priceKind === 'salesPrice' ? 'bg-violet-950/35 border-violet-500/50' : 'bg-slate-900/70 border-slate-800'}`}>
                      <span className="text-[10px] text-slate-400 block font-sans">Sales Price</span>
                      <span className="text-violet-300 font-bold">{salesVal !== undefined ? `$${fmtPrice(salesVal)}` : '—'}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Mandatory Study Action Buttons */}
      <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!hasPrevPhase}
            onClick={() => {
              sound.playTick();
              onPreviousPhase();
            }}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-700 text-slate-200 font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Previous Phase</span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onSaveAndPause();
            }}
            className="px-4 py-2.5 rounded-xl bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-700/60 text-cyan-200 font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Pause className="w-4 h-4" />
            <span>Save &amp; Pause</span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onBackToSetup();
            }}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Back to Quiz Setup</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            sound.playTick();
            onStartQuizPhase();
          }}
          className="px-7 py-3.5 rounded-2xl bg-gradient-to-r from-cyan-500 via-indigo-600 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 active:scale-95 text-white font-bold text-sm sm:text-base shadow-xl shadow-cyan-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>Start Quiz (Phase {String(activePhase.phaseNumber).padStart(2, '0')} · {activePhase.questions.length} Questions)</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

interface PhaseResultScreenProps {
  session: PhasedQuizSession;
  completedPhase: QuizPhaseRecord;
  lastScore: number;
  lastTimeSec: number;
  lastWrongAnswers: PhaseWrongAnswer[];
  onNextPhase: () => void;
  onTryAgain: () => void;
  onPracticeWrongOnly: () => void;
  onSaveAndPause: () => void;
  onOpenFinalSummary: () => void;
}

export const PhaseResultScreen: React.FC<PhaseResultScreenProps> = ({
  session,
  completedPhase,
  lastScore,
  lastTimeSec,
  lastWrongAnswers,
  onNextPhase,
  onTryAgain,
  onPracticeWrongOnly,
  onSaveAndPause,
  onOpenFinalSummary
}) => {
  const [showWrongPanel, setShowWrongPanel] = useState<boolean>(lastWrongAnswers.length > 0);
  const wrongSectionRef = useRef<HTMLDivElement | null>(null);

  const stats = computePhasedSessionStats(session);
  const phaseTotal = completedPhase.questions.length;
  const wrongCount = Math.max(0, phaseTotal - lastScore);
  const accuracyPct = phaseTotal > 0 ? Math.round((lastScore / phaseTotal) * 100) : 0;

  const hasNextPhase = session.currentPhaseIndex + 1 < session.phases.length;
  const nextPhase = hasNextPhase ? session.phases[session.currentPhaseIndex + 1] : null;
  const nextIncompleteIndex = session.phases.findIndex((p, idx) => idx !== session.currentPhaseIndex && p.status !== 'completed');
  const targetNextPhase = nextPhase || (nextIncompleteIndex !== -1 ? session.phases[nextIncompleteIndex] : null);

  return (
    <div className="bg-[#0b111e] border border-slate-800 rounded-3xl p-5 sm:p-8 lg:p-10 shadow-2xl max-w-5xl mx-auto space-y-6 animate-in fade-in duration-150">
      {/* Top Celebration & Phase Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="flex items-center gap-3.5">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-amber-500 to-yellow-300 flex items-center justify-center shadow-lg shadow-amber-500/30 shrink-0">
            <Trophy className="w-7 h-7 text-slate-950" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold">
                Phase {String(completedPhase.phaseNumber).padStart(2, '0')} of {String(session.phases.length).padStart(2, '0')} Completed
              </span>
              <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 font-mono text-xs">
                Attempt #{completedPhase.attempts}
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              Questions {completedPhase.startNumber}–{completedPhase.endNumber} Results
            </h2>
          </div>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs">
          <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800">
            <span className="text-[10px] text-slate-400 block font-sans">First</span>
            <span className="text-slate-200 font-bold">{completedPhase.firstAttemptScore ?? lastScore}/{phaseTotal}</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800">
            <span className="text-[10px] text-slate-400 block font-sans">Best</span>
            <span className="text-emerald-400 font-bold">{completedPhase.bestScore}/{phaseTotal}</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800">
            <span className="text-[10px] text-slate-400 block font-sans">Time</span>
            <span className="text-cyan-300 font-bold">{formatDurationCompact(lastTimeSec)}</span>
          </div>
        </div>
      </div>

      {/* Phase Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 font-mono">
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-slate-800 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Phase</span>
          <span className="text-xl font-bold text-white">#{String(completedPhase.phaseNumber).padStart(2, '0')}</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-slate-800 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Total Questions</span>
          <span className="text-xl font-bold text-slate-200">{phaseTotal}</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-emerald-500/30 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Correct</span>
          <span className="text-xl font-bold text-emerald-400">{lastScore}</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-rose-500/30 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Wrong</span>
          <span className="text-xl font-bold text-rose-300">{wrongCount}</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-cyan-500/30 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Accuracy</span>
          <span className="text-xl font-bold text-cyan-300">{accuracyPct}%</span>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#070c18] border border-slate-800 text-center">
          <span className="text-[11px] text-slate-400 font-sans block">Score</span>
          <span className="text-xl font-bold text-amber-300">{lastScore}/{phaseTotal}</span>
        </div>
      </div>

      {/* Overall Session Progress Tracker */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#070c18] border border-cyan-500/30 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
            <Target className="w-4 h-4 text-cyan-400" />
            <span>Overall Session Progress</span>
          </span>
          <span className="font-mono font-bold text-white">
            {stats.overallProgressPct}% Complete ({stats.completedQuestions}/{stats.totalQuestions} Questions)
          </span>
        </div>

        <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
          <div
            className="h-full bg-gradient-to-r from-cyan-500 via-indigo-500 to-emerald-400 transition-all duration-300 rounded-full"
            style={{ width: `${stats.overallProgressPct}%` }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono pt-1">
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <span className="text-[10px] text-slate-400 font-sans block">Completed Questions</span>
            <span className="text-emerald-400 font-bold text-sm">{stats.completedQuestions}</span>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <span className="text-[10px] text-slate-400 font-sans block">Remaining Questions</span>
            <span className="text-slate-200 font-bold text-sm">{stats.remainingQuestions}</span>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <span className="text-[10px] text-slate-400 font-sans block">Completed Phases</span>
            <span className="text-cyan-300 font-bold text-sm">{stats.completedPhases} / {stats.totalPhases}</span>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <span className="text-[10px] text-slate-400 font-sans block">Remaining Phases</span>
            <span className="text-amber-300 font-bold text-sm">{stats.remainingPhases}</span>
          </div>
        </div>
      </div>

      {/* Mandatory Buttons After Every Completed Phase (A, B, C, D, E) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
        {/* A. Next Phase (or View Final Summary when all complete) */}
        {stats.allCompleted ? (
          <button
            type="button"
            onClick={() => {
              sound.playVictory();
              onOpenFinalSummary();
            }}
            className="sm:col-span-2 lg:col-span-1 px-5 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-sm shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <Award className="w-4 h-4" />
            <span>View Final Learning Summary</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        ) : targetNextPhase ? (
          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onNextPhase();
            }}
            className="sm:col-span-2 lg:col-span-1 px-5 py-3.5 rounded-2xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white font-bold text-sm shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <span>Next {targetNextPhase.questions.length} Questions (Phase {String(targetNextPhase.phaseNumber).padStart(2, '0')})</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : null}

        {/* B. Try Again */}
        <button
          type="button"
          onClick={() => {
            sound.playTick();
            onTryAgain();
          }}
          className="px-5 py-3.5 rounded-2xl bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-600/60 text-cyan-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Try Again (Study &amp; Retry Phase)</span>
        </button>

        {/* C. Review Wrong Answers */}
        <button
          type="button"
          onClick={() => {
            sound.playTick();
            setShowWrongPanel(prev => !prev);
            setTimeout(() => {
              wrongSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 60);
          }}
          className="px-5 py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <AlertTriangle className={`w-4 h-4 ${lastWrongAnswers.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`} />
          <span>Review Wrong Answers ({lastWrongAnswers.length})</span>
        </button>

        {/* D. Practice Wrong Answers Only */}
        <button
          type="button"
          disabled={lastWrongAnswers.length === 0}
          onClick={() => {
            sound.playTick();
            onPracticeWrongOnly();
          }}
          className="px-5 py-3.5 rounded-2xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md"
        >
          <Sparkles className="w-4 h-4" />
          <span>Practice Wrong Answers Only ({lastWrongAnswers.length})</span>
        </button>

        {/* E. Save & Pause */}
        <button
          type="button"
          onClick={() => {
            sound.playTick();
            onSaveAndPause();
          }}
          className="px-5 py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Pause className="w-4 h-4 text-cyan-400" />
          <span>Save &amp; Pause</span>
        </button>
      </div>

      {/* Incorrect Answers Review Panel */}
      {showWrongPanel && (
        <div ref={wrongSectionRef} className="text-left bg-[#070c18] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-rose-400">
              {lastWrongAnswers.length > 0
                ? `Incorrect Answers in Phase ${String(completedPhase.phaseNumber).padStart(2, '0')} (${lastWrongAnswers.length})`
                : 'Perfect Score — No Wrong Answers in This Phase!'}
            </span>
          </div>

          {lastWrongAnswers.length > 0 && (
            <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto pr-1">
              {lastWrongAnswers.map((w, idx) => (
                <div key={`${w.title}-${idx}`} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-white">{w.title}</span>
                      {w.companyName && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-950/80 border border-indigo-700/60 text-[10px] text-indigo-300 font-mono">
                          <Building2 className="w-2.5 h-2.5" />
                          {w.companyName}
                        </span>
                      )}
                      {w.shippingMethod === 'sea' ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-700/60 text-[10px] text-cyan-300 font-mono">
                          <Ship className="w-2.5 h-2.5" /> By Sea
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-950/80 border border-sky-700/60 text-[10px] text-sky-300 font-mono">
                          <Plane className="w-2.5 h-2.5" /> By Air
                        </span>
                      )}
                    </div>
                    <span className="text-slate-400 text-xs font-mono block">{w.breakdown}</span>
                  </div>
                  <div className="flex flex-col sm:items-end gap-0.5 font-mono text-xs shrink-0">
                    {w.userAns && (
                      <span className="text-rose-300">Your Answer: {w.userAns}</span>
                    )}
                    <span className="text-emerald-400 font-bold">Correct: {w.correct}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface FinalLearningSummaryScreenProps {
  session: PhasedQuizSession;
  onRestartAllPhases: () => void;
  onPracticeAllWrongAnswers: () => void;
  onReturnToSetup: () => void;
}

export const FinalLearningSummaryScreen: React.FC<FinalLearningSummaryScreenProps> = ({
  session,
  onRestartAllPhases,
  onPracticeAllWrongAnswers,
  onReturnToSetup
}) => {
  const [showAllProductsReview, setShowAllProductsReview] = useState(false);
  const [reviewSearch, setReviewSearch] = useState('');

  const stats = computePhasedSessionStats(session);
  const allProducts = session.phases.flatMap((p) => p.questions);
  const filteredReviewProducts = reviewSearch.trim()
    ? allProducts.filter((q) => {
        const s = reviewSearch.trim().toLowerCase();
        return (
          q.title.toLowerCase().includes(s) ||
          (q.subtitle || '').toLowerCase().includes(s) ||
          (q.companyName || '').toLowerCase().includes(s)
        );
      })
    : allProducts;

  return (
    <div className="bg-[#0b111e] border-2 border-emerald-500/40 rounded-3xl p-5 sm:p-8 lg:p-10 shadow-2xl max-w-6xl mx-auto space-y-6 animate-in fade-in duration-150">
      {/* Header */}
      <div className="text-center space-y-2 pb-5 border-b border-slate-800">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 to-cyan-400 mx-auto flex items-center justify-center shadow-xl shadow-emerald-500/30">
          <Trophy className="w-8 h-8 text-slate-950" />
        </div>
        <h2 className="text-2xl sm:text-4xl font-bold text-white tracking-tight">
          Final Learning Summary
        </h2>
        <p className="text-xs sm:text-sm text-slate-300">
          All {stats.totalPhases} Phases Completed ({session.categoriesLabel})
        </p>
      </div>

      {/* Top Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
        <div className="p-4 rounded-2xl bg-[#070c18] border border-emerald-500/35 text-center">
          <span className="text-xs text-slate-400 font-sans block">Total Questions Completed</span>
          <span className="text-2xl sm:text-3xl font-bold text-emerald-400">{stats.completedQuestions}</span>
        </div>
        <div className="p-4 rounded-2xl bg-[#070c18] border border-cyan-500/35 text-center">
          <span className="text-xs text-slate-400 font-sans block">Total Phases Completed</span>
          <span className="text-2xl sm:text-3xl font-bold text-cyan-300">{stats.completedPhases} / {stats.totalPhases}</span>
        </div>
        <div className="p-4 rounded-2xl bg-[#070c18] border border-indigo-500/35 text-center">
          <span className="text-xs text-slate-400 font-sans block">Overall Accuracy</span>
          <span className="text-2xl sm:text-3xl font-bold text-indigo-300">{stats.overallAccuracyPct}%</span>
          <span className="text-[10px] text-slate-400 block mt-0.5">Best: {stats.bestAccuracyPct}%</span>
        </div>
        <div className="p-4 rounded-2xl bg-[#070c18] border border-amber-500/35 text-center">
          <span className="text-xs text-slate-400 font-sans block">Total Study + Quiz Time</span>
          <span className="text-xl sm:text-2xl font-bold text-amber-300">{formatDurationCompact(stats.totalTimeSec)}</span>
          <span className="text-[10px] text-slate-400 block mt-0.5">Study: {formatDurationCompact(stats.totalStudyTimeSec)}</span>
        </div>
      </div>

      {/* Best Phase Scores Table */}
      <div className="bg-[#070c18] border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
          Best Phase Scores ({stats.totalPhases} Phases)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-900 text-slate-400 uppercase text-[10px] border-b border-slate-800">
              <tr>
                <th className="py-2 px-3">Phase</th>
                <th className="py-2 px-3">Questions</th>
                <th className="py-2 px-3 text-right">First Score</th>
                <th className="py-2 px-3 text-right">Latest Score</th>
                <th className="py-2 px-3 text-right">Best Score</th>
                <th className="py-2 px-3 text-right">Attempts</th>
                <th className="py-2 px-3 text-right">Study + Quiz Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {session.phases.map((p) => {
                const qLen = p.questions.length;
                const bestPct = qLen > 0 ? Math.round((p.bestScore / qLen) * 100) : 0;
                return (
                  <tr key={p.phaseNumber} className="hover:bg-slate-900/50">
                    <td className="py-2.5 px-3 font-bold text-cyan-300">Phase {String(p.phaseNumber).padStart(2, '0')}</td>
                    <td className="py-2.5 px-3 text-slate-300">{p.startNumber}–{p.endNumber} ({qLen})</td>
                    <td className="py-2.5 px-3 text-right text-slate-300">{p.firstAttemptScore ?? 0}/{qLen}</td>
                    <td className="py-2.5 px-3 text-right text-white">{p.latestScore ?? 0}/{qLen}</td>
                    <td className="py-2.5 px-3 text-right font-bold text-emerald-400">{p.bestScore}/{qLen} ({bestPct}%)</td>
                    <td className="py-2.5 px-3 text-right text-slate-400">{p.attempts}</td>
                    <td className="py-2.5 px-3 text-right text-amber-300">
                      {formatDurationCompact((p.studyTimeSec || 0) + (p.quizTimeSpentSec || 0))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Weak Products & All Incorrect Answers */}
      {(stats.weakProducts.length > 0 || stats.allWrongAnswers.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {stats.weakProducts.length > 0 && (
            <div className="bg-[#070c18] border border-rose-500/30 rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-rose-300">
                Weak Products ({stats.weakProducts.length})
              </h3>
              <div className="divide-y divide-slate-800/70 max-h-60 overflow-y-auto pr-1">
                {stats.weakProducts.map((wp, idx) => (
                  <div key={`${wp.title}-${idx}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-white block truncate">{wp.title}</span>
                      <span className="text-[11px] font-mono text-slate-400 block truncate">{wp.breakdown}</span>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span className="px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300 font-bold block">
                        Missed {wp.missCount}x
                      </span>
                      <span className="text-emerald-400 text-[11px] font-bold block mt-0.5">{wp.correct}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {stats.allWrongAnswers.length > 0 && (
            <div className="bg-[#070c18] border border-slate-800 rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Incorrect Answers ({stats.allWrongAnswers.length})
              </h3>
              <div className="divide-y divide-slate-800/70 max-h-60 overflow-y-auto pr-1">
                {stats.allWrongAnswers.map((w, idx) => (
                  <div key={`${w.title}-${idx}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-white block truncate">{w.title}</span>
                      {w.userAns && (
                        <span className="text-rose-300 font-mono text-[11px] block">Answered: {w.userAns}</span>
                      )}
                    </div>
                    <span className="font-mono text-emerald-400 font-bold shrink-0">{w.correct}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mandatory Final Completion Action Buttons */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => {
            sound.playTick();
            onRestartAllPhases();
          }}
          className="px-5 py-3 rounded-2xl bg-cyan-600 hover:bg-cyan-500 text-white font-semibold text-sm flex items-center gap-2 transition-all cursor-pointer shadow-md"
        >
          <RotateCcw className="w-4 h-4" />
          <span>Restart All Phases</span>
        </button>

        <button
          type="button"
          onClick={() => {
            sound.playTick();
            setShowAllProductsReview(prev => !prev);
          }}
          className="px-5 py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-sm flex items-center gap-2 transition-colors cursor-pointer"
        >
          <BookOpen className="w-4 h-4 text-cyan-400" />
          <span>Review All Products ({allProducts.length})</span>
        </button>

        {stats.allWrongAnswers.length > 0 && (
          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onPracticeAllWrongAnswers();
            }}
            className="px-5 py-3 rounded-2xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-sm flex items-center gap-2 transition-all cursor-pointer shadow-md"
          >
            <Sparkles className="w-4 h-4" />
            <span>Practice All Wrong Answers ({stats.allWrongAnswers.length})</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            sound.playTick();
            onReturnToSetup();
          }}
          className="px-5 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm flex items-center gap-2 transition-colors cursor-pointer"
        >
          <span>Return to Quiz Setup</span>
        </button>
      </div>

      {/* Expandable Review All Products Drawer */}
      {showAllProductsReview && (
        <div className="bg-[#070c18] border border-cyan-500/30 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
              All Studied Products ({filteredReviewProducts.length})
            </h4>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-cyan-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={reviewSearch}
                onChange={(e) => setReviewSearch(e.target.value)}
                placeholder="Search reviewed products..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-900 border border-slate-700 rounded-xl text-white outline-none focus:border-cyan-400"
              />
            </div>
          </div>
          <div className="overflow-x-auto max-h-72 rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs font-mono">
              <thead className="sticky top-0 bg-slate-900 text-slate-400 uppercase text-[10px] border-b border-slate-800">
                <tr>
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">Product Name</th>
                  <th className="py-2 px-3">Company</th>
                  <th className="py-2 px-3 text-right">Answer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredReviewProducts.map((q, i) => (
                  <tr key={`${q.id}-${i}`} className="hover:bg-slate-900/50">
                    <td className="py-2 px-3 text-slate-500">{i + 1}</td>
                    <td className="py-2 px-3 font-sans font-semibold text-white">{q.title}</td>
                    <td className="py-2 px-3 text-indigo-300">{q.companyName || '—'}</td>
                    <td className="py-2 px-3 text-right font-bold text-emerald-400">{q.correctVal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
