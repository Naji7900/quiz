import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_DATA, getAllFlattenedParts, type SparePartItem } from '../src/data/initialData';
import {
  analyzeProfitLoss,
  computeProfitLossCounts,
  filterPartsByProfitLoss
} from '../src/utils/profitLoss';
import {
  buildPhasesFromQuestions,
  createPhasedSession,
  recordPhaseCompletion,
  computePhasedSessionStats,
  serializePhasedSessionToProgressRecord,
  deserializeProgressRecordToPhasedSession,
  parsePositivePrice,
  fmtQuizYuan,
  hasValidYuanPrice,
  getValidPriceKindsForPart,
  getAvailableQuizPoolCount,
  buildQuizQuestionPool,
  generateMcqOptionsForQuestion,
  generateTrueFalseDataForQuestion,
  evaluateTypedQuizAnswer,
  type BuildQuizPoolParams,
  type QuestionItem
} from '../src/utils/quizPhaseEngine';

// ============================================================================
// FEATURE 1: AUTOMATIC PROFIT & LOSS DETECTION TESTS
// ============================================================================

test('Profit & Loss: detects exact LOSS example (INFINIX SMART 9 / X6720)', () => {
  const analysis = analyzeProfitLoss({ usd: 5.7, salesPrice: 5.3 });
  assert.equal(analysis.status, 'loss');
  assert.equal(analysis.diff, -0.4);
  assert.equal(analysis.absDiff, 0.4);
  assert.equal(analysis.formattedDiff, '−$0.40');
  assert.equal(analysis.label, 'LOSS');
});

test('Profit & Loss: classifies PROFIT, BREAK EVEN, and INCOMPLETE PRICE DATA accurately', () => {
  const profit = analyzeProfitLoss({ usd: 4.2, salesPrice: 5.5 });
  assert.equal(profit.status, 'profit');
  assert.equal(profit.diff, 1.3);
  assert.equal(profit.formattedDiff, '+$1.30');
  assert.equal(profit.label, 'PROFIT');

  const even = analyzeProfitLoss({ usd: 5.7, salesPrice: 5.7 });
  assert.equal(even.status, 'breakeven');
  assert.equal(even.diff, 0);
  assert.equal(even.formattedDiff, '$0.00');
  assert.equal(even.label, 'BREAK EVEN');

  for (const invalid of [
    { usd: 0, salesPrice: 5.0 },
    { usd: 5.0, salesPrice: 0 },
    { usd: null, salesPrice: 5.0 },
    { usd: 5.0, salesPrice: undefined },
    { usd: Number.NaN, salesPrice: 5.0 },
    { usd: -2, salesPrice: 4.0 },
    { usd: '', salesPrice: '5.0' }
  ]) {
    const inc = analyzeProfitLoss(invalid);
    assert.equal(inc.status, 'incomplete');
    assert.equal(inc.diff, null);
    assert.equal(inc.formattedDiff, '—');
    assert.equal(inc.label, 'INCOMPLETE PRICE DATA');
  }
});

test('Profit & Loss: Loss Products filter spans all categories/companies/origins and live-updates', () => {
  const catalog: SparePartItem[] = [
    {
      id: 'p1',
      cat: 'Infinix LCD',
      name: 'INFINIX SMART 9 / X6720',
      d: 20,
      usd: 5.7,
      yuan: 39,
      salesPrice: 5.3,
      salesPriceD: 19.4,
      expense: 0.25,
      companyName: 'Company A',
      origin: 'China',
      shippingMethod: 'air'
    },
    {
      id: 'p2',
      cat: 'Samsung Battery',
      name: 'SAMSUNG A15 BATTERY',
      d: 18,
      usd: 5.0,
      yuan: 35,
      salesPrice: 4.25,
      salesPriceD: 15.6,
      expense: 0.1,
      companyName: 'Company B',
      origin: 'Dubai',
      shippingMethod: 'sea'
    },
    {
      id: 'p3',
      cat: 'iPhone LCD',
      name: 'IPHONE 13 INCELL',
      d: 40,
      usd: 11.0,
      yuan: 78,
      salesPrice: 13.5,
      salesPriceD: 49.5,
      expense: 0.1,
      companyName: 'Company C',
      origin: 'China',
      shippingMethod: 'air'
    },
    {
      id: 'p4',
      cat: 'Techno Charger',
      name: 'TECHNO SPARK PORT',
      d: 10,
      usd: 3.0,
      yuan: 20,
      salesPrice: 3.0,
      salesPriceD: 11.0,
      expense: 0.2,
      companyName: 'Company A',
      origin: 'Dubai',
      shippingMethod: 'air'
    },
    {
      id: 'p5',
      cat: 'Xiaomi LCD',
      name: 'REDMI NOTE 12 OLED',
      d: 0,
      usd: 0,
      yuan: 0,
      salesPrice: 15.0,
      salesPriceD: 55.0,
      expense: 0,
      companyName: 'Company D',
      origin: 'China',
      shippingMethod: 'sea'
    }
  ];

  const counts = computeProfitLossCounts(catalog);
  assert.deepEqual(counts, {
    all: 5,
    loss: 2,
    profit: 1,
    breakeven: 1,
    incomplete: 1
  });

  const losses = filterPartsByProfitLoss(catalog, 'loss');
  assert.equal(losses.length, 2);
  assert.deepEqual(losses.map((p) => p.id), ['p1', 'p2']);

  assert.equal(filterPartsByProfitLoss(catalog, 'profit').length, 1);
  assert.equal(filterPartsByProfitLoss(catalog, 'breakeven').length, 1);
  assert.equal(filterPartsByProfitLoss(catalog, 'incomplete').length, 1);
  assert.equal(filterPartsByProfitLoss(catalog, 'all').length, 5);

  // Live update simulation: fix INFINIX SMART 9 Sales Price to $6.00 (above USD+ $5.70)
  const updatedCatalog = catalog.map((item) =>
    item.id === 'p1' ? { ...item, salesPrice: 6.0 } : item
  );
  const nextCounts = computeProfitLossCounts(updatedCatalog);
  assert.equal(nextCounts.loss, 1);
  assert.equal(nextCounts.profit, 2);
  assert.deepEqual(filterPartsByProfitLoss(updatedCatalog, 'loss').map((p) => p.id), ['p2']);
});

// ============================================================================
// FEATURE 2: PHASE-BASED QUIZ STUDY & PRACTICE ENGINE TESTS
// ============================================================================

function makeMockQuestions(count: number, prefix = 'iPhone LCD'): QuestionItem[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `q-${idx + 1}`,
    title: `${prefix} Model #${idx + 1}`,
    subtitle: prefix,
    correctVal: `${(10 + idx).toFixed(1)} D`,
    priceKind: 'D',
    rawItem: {
      id: `q-${idx + 1}`,
      cat: prefix,
      name: `${prefix} Model #${idx + 1}`,
      d: 10 + idx,
      usd: Number(((10 + idx) / 3.67).toFixed(2)),
      yuan: Number((((10 + idx) / 3.67) * 7.23).toFixed(1)),
      salesPrice: Number(((10 + idx) / 3.67).toFixed(2)),
      salesPriceD: 10 + idx,
      expense: 0.25,
      companyName: 'Apple Co',
      origin: 'China',
      shippingMethod: 'air'
    } as SparePartItem,
    breakdownStr: `Price D: ${(10 + idx).toFixed(1)} D`,
    companyName: 'Apple Co',
    origin: 'China',
    shippingMethod: 'air'
  }));
}

test('Phased Quiz: partitions 70 questions across 10, 20, 30, Custom, and All without skips or duplicates', () => {
  const pool70 = makeMockQuestions(70);

  // 10 per phase -> 7 phases of 10
  const by10 = buildPhasesFromQuestions(pool70, 10);
  assert.equal(by10.length, 7);
  assert.deepEqual(by10.map((p) => p.questions.length), [10, 10, 10, 10, 10, 10, 10]);
  assert.equal(by10[0].startNumber, 1);
  assert.equal(by10[0].endNumber, 10);
  assert.equal(by10[6].startNumber, 61);
  assert.equal(by10[6].endNumber, 70);
  assert.equal(by10[0].status, 'studying');
  assert.equal(by10[1].status, 'not_started');

  // 20 per phase -> 4 phases: 20, 20, 20, 10
  const by20 = buildPhasesFromQuestions(pool70, 20);
  assert.equal(by20.length, 4);
  assert.deepEqual(by20.map((p) => p.questions.length), [20, 20, 20, 10]);
  assert.deepEqual(
    by20.map((p) => [p.startNumber, p.endNumber]),
    [[1, 20], [21, 40], [41, 60], [61, 70]]
  );

  // 30 per phase -> 3 phases: 30, 30, 10
  const by30 = buildPhasesFromQuestions(pool70, 30);
  assert.equal(by30.length, 3);
  assert.deepEqual(by30.map((p) => p.questions.length), [30, 30, 10]);

  // Custom 12 -> 6 phases: 12,12,12,12,12,10
  const byCustom12 = buildPhasesFromQuestions(pool70, 12);
  assert.equal(byCustom12.length, 6);
  assert.deepEqual(byCustom12.map((p) => p.questions.length), [12, 12, 12, 12, 12, 10]);

  // Verify zero skips / duplicates / exact order preservation
  const flattenedIds = byCustom12.flatMap((p) => p.questions.map((q) => q.id));
  assert.deepEqual(flattenedIds, pool70.map((q) => q.id));
  assert.equal(new Set(flattenedIds).size, 70);

  // 'all' -> single phase containing all 70
  const byAll = buildPhasesFromQuestions(pool70, 'all');
  assert.equal(byAll.length, 1);
  assert.equal(byAll[0].questions.length, 70);
});

test('Phased Quiz: Try Again never double-counts completed questions and preserves first/best scores', () => {
  const pool25 = makeMockQuestions(25);
  let session = createPhasedSession({
    questions: pool25,
    phaseSize: 10,
    specialChallenge: 'catalog',
    mode: 'mcq',
    pricePracticeTarget: 'dirham',
    isSurvivalMode: false,
    timerDuration: 0,
    shuffleOrder: false,
    categoriesLabel: 'iPhone LCD',
    selectedCats: ['iPhone LCD']
  });

  // Complete Phase 1 (questions 1-10) with 7/10 and 3 wrong
  session = recordPhaseCompletion(session, 0, {
    correctCount: 7,
    wrongAnswers: [
      { questionId: 'q-2', title: 'iPhone LCD Model #2', correct: '11.0 D', breakdown: 'Price D: 11.0 D', userAns: '15.0 D' },
      { questionId: 'q-5', title: 'iPhone LCD Model #5', correct: '14.0 D', breakdown: 'Price D: 14.0 D', userAns: '18.0 D' },
      { questionId: 'q-9', title: 'iPhone LCD Model #9', correct: '18.0 D', breakdown: 'Price D: 18.0 D', userAns: '12.0 D' }
    ],
    timeSpentSec: 45,
    maxStreak: 4
  });

  let stats = computePhasedSessionStats(session);
  assert.equal(stats.completedPhases, 1);
  assert.equal(stats.remainingPhases, 2);
  assert.equal(stats.completedQuestions, 10);
  assert.equal(stats.remainingQuestions, 15);
  assert.equal(stats.overallAccuracyPct, 70);

  // Try Again Phase 1 and score 9/10
  session = recordPhaseCompletion(session, 0, {
    correctCount: 9,
    wrongAnswers: [
      { questionId: 'q-2', title: 'iPhone LCD Model #2', correct: '11.0 D', breakdown: 'Price D: 11.0 D', userAns: '16.0 D' }
    ],
    timeSpentSec: 32,
    maxStreak: 8
  });

  const p1 = session.phases[0];
  assert.equal(p1.attempts, 2);
  assert.equal(p1.firstAttemptScore, 7);
  assert.equal(p1.latestScore, 9);
  assert.equal(p1.bestScore, 9);

  stats = computePhasedSessionStats(session);
  // Critical: Phase 1 retries must NOT double-count completedQuestions (still 10, NOT 20)
  assert.equal(stats.completedPhases, 1);
  assert.equal(stats.completedQuestions, 10);
  assert.equal(stats.remainingQuestions, 15);
  assert.equal(stats.overallAccuracyPct, 90);
  assert.equal(stats.weakProducts[0].title, 'iPhone LCD Model #2');
  assert.equal(stats.weakProducts[0].missCount, 2);

  // Complete remaining Phase 2 (10 questions) and Phase 3 (5 questions)
  session = recordPhaseCompletion(session, 1, {
    correctCount: 10,
    wrongAnswers: [],
    timeSpentSec: 30,
    maxStreak: 10
  });
  session = recordPhaseCompletion(session, 2, {
    correctCount: 5,
    wrongAnswers: [],
    timeSpentSec: 18,
    maxStreak: 5
  });

  stats = computePhasedSessionStats(session);
  assert.equal(stats.allCompleted, true);
  assert.equal(stats.completedPhases, 3);
  assert.equal(stats.completedQuestions, 25);
  assert.equal(stats.remainingQuestions, 0);
  assert.equal(stats.overallProgressPct, 100);
  assert.equal(stats.overallAccuracyPct, Math.round(((9 + 10 + 5) / 25) * 100));
});

test('Phased Quiz: Google Sheets serialization stays under 50k cell limit for 536 real products and roundtrips cleanly', () => {
  const realParts = getAllFlattenedParts(INITIAL_DATA);
  assert.ok(realParts.length >= 500, `Expected 500+ real catalog products, got ${realParts.length}`);

  const fullQuestions: QuestionItem[] = realParts.map((p) => ({
    id: p.id,
    title: p.name,
    subtitle: p.cat,
    correctVal: `${p.d.toFixed(1)} D`,
    priceKind: 'D',
    rawItem: p,
    breakdownStr: `Price D: ${p.d.toFixed(1)} D`,
    companyName: p.companyName,
    shippingMethod: p.shippingMethod || 'air',
    origin: p.origin || 'Dubai',
    allThreeAnswers: { d: p.d, usd: p.usd, salesPrice: p.salesPrice }
  }));

  let session = createPhasedSession({
    questions: fullQuestions,
    phaseSize: 30,
    specialChallenge: 'catalog',
    mode: 'mcq',
    pricePracticeTarget: 'dirham',
    isSurvivalMode: false,
    timerDuration: 0,
    shuffleOrder: false,
    categoriesLabel: 'All Categories',
    selectedCats: []
  });

  // Mark Phase 1 completed and pause mid-Phase 2
  session = recordPhaseCompletion(session, 0, {
    correctCount: 28,
    wrongAnswers: [
      { questionId: fullQuestions[0].id, title: fullQuestions[0].title, correct: fullQuestions[0].correctVal, breakdown: fullQuestions[0].breakdownStr, userAns: '99.0 D' },
      { questionId: fullQuestions[1].id, title: fullQuestions[1].title, correct: fullQuestions[1].correctVal, breakdown: fullQuestions[1].breakdownStr, userAns: '88.0 D' }
    ],
    timeSpentSec: 90,
    maxStreak: 15
  });
  session.phases[0].studyTimeSec = 120;
  session.currentPhaseIndex = 1;
  session.phases[1].status = 'in_progress';
  session.inPhaseQuestionIndex = 7;
  session.inPhaseScore = 6;

  const progressRecord = serializePhasedSessionToProgressRecord(session);
  assert.ok(
    progressRecord.snapshotsJson.length <= 50000,
    `snapshotsJson exceeded 50k chars: ${progressRecord.snapshotsJson.length}`
  );
  assert.ok(
    (progressRecord.stateJson || '').length <= 50000,
    `stateJson exceeded 50k chars: ${(progressRecord.stateJson || '').length}`
  );

  const restored = deserializeProgressRecordToPhasedSession(progressRecord, realParts, [], []);
  assert.ok(restored !== null);
  assert.equal(restored!.phases.length, session.phases.length);
  assert.equal(restored!.currentPhaseIndex, 1);
  assert.equal(restored!.inPhaseQuestionIndex, 7);
  assert.equal(restored!.inPhaseScore, 6);
  assert.equal(restored!.phases[0].status, 'completed');
  assert.equal(restored!.phases[0].bestScore, 28);
  assert.equal(restored!.phases[0].studyTimeSec, 120);
  assert.equal(
    restored!.phases.flatMap((p) => p.questions).length,
    fullQuestions.length
  );
});

// ============================================================================
// FEATURE 3: YUAN PRICE PRACTICE & ALL 4 (MIXED) QUIZ TESTS
// ============================================================================

function makeMixedCatalogParts(): SparePartItem[] {
  return [
    {
      id: 'cn-1',
      cat: 'Redmi LCD',
      name: 'REDMI A3 / A3X LCD',
      d: 100, // Deliberately different from converted Yuan so we verify actual saved Yuan is used
      usd: 1.5,
      yuan: 3.65,
      salesPrice: 2.3,
      salesPriceD: 8.4,
      expense: 0.2,
      companyName: 'Shenzhen Co',
      origin: 'China',
      shippingMethod: 'sea'
    },
    {
      id: 'cn-2',
      cat: 'Infinix LCD',
      name: 'INFINIX SMART 8 LCD',
      d: 50,
      usd: 2.1,
      yuan: 12,
      salesPrice: 2.8,
      salesPriceD: 10.3,
      expense: 0.2,
      companyName: 'Shenzhen Co',
      origin: 'China',
      shippingMethod: 'air'
    },
    {
      id: 'cn-3',
      cat: 'Tecno LCD',
      name: 'TECNO SPARK 20 LCD',
      d: 0, // China-only product with NO Dirham price
      usd: 2.4,
      yuan: 13.8,
      salesPrice: 3.2,
      salesPriceD: 11.7,
      expense: 0.2,
      companyName: 'Guangzhou LCD',
      origin: 'China',
      shippingMethod: 'air'
    },
    {
      id: 'dxb-1',
      cat: 'Samsung Battery',
      name: 'SAMSUNG A15 BATTERY',
      d: 19.5,
      usd: 5.5,
      yuan: 0, // Zero Yuan -> must be excluded from Yuan practice
      salesPrice: 6.0,
      salesPriceD: 22.0,
      expense: 0.19,
      companyName: 'Dubai Royal',
      origin: 'Dubai',
      shippingMethod: 'air'
    },
    {
      id: 'dxb-2',
      cat: 'iPhone Flex',
      name: 'IPHONE 13 FLEX CHARGER',
      d: 15,
      usd: 4.2,
      yuan: undefined as unknown as number, // Missing Yuan -> must be excluded
      salesPrice: 5.0,
      salesPriceD: 18.4,
      expense: 0.11,
      companyName: 'Dubai Royal',
      origin: 'Dubai',
      shippingMethod: 'sea'
    },
    {
      id: 'dxb-3',
      cat: 'iPhone Glass',
      name: 'IPHONE 14 BACK GLASS',
      d: 10,
      usd: 2.8,
      yuan: '' as unknown as number, // Empty string Yuan -> must be excluded
      salesPrice: 3.5,
      salesPriceD: 12.8,
      expense: 0.08,
      companyName: 'Dubai Royal',
      origin: 'Dubai',
      shippingMethod: 'air'
    }
  ];
}

function makeBasePoolParams(parts: SparePartItem[], overrides: Partial<BuildQuizPoolParams> = {}): BuildQuizPoolParams {
  return {
    specialChallenge: 'catalog',
    mode: 'mcq',
    pricePracticeTarget: 'yuan',
    parts,
    compatList: [
      { id: 'c1', lcd: 'LCD A15', fits: 'A15 / A25', note: '' },
      { id: 'c2', lcd: 'LCD X13', fits: 'iPhone 13', note: '' }
    ],
    changesList: [],
    priceChanges: [],
    priceTrackerQuizFilter: 'all',
    selectedSeriesModel: '__all__',
    availablePhoneModels: ['A3', 'A15'],
    phoneModelsMap: {
      A3: [parts[0], parts[3]], // 1 valid Yuan, 1 zero Yuan
      A15: [parts[3], parts[4]] // 0 valid Yuan
    },
    selMode: 'random',
    selectedCats: [],
    customPickedIds: new Set(),
    sortOrder: 'cheap',
    startRank: 1,
    questionCount: 20,
    shuffleOrder: false,
    ...overrides
  };
}

test('Yuan Price Practice: filters strictly > 0, preserves decimals (¥3.65, ¥12.00, ¥13.80), and updates eligible count', () => {
  const parts = makeMixedCatalogParts();
  assert.equal(parsePositivePrice(3.65), 3.65);
  assert.equal(parsePositivePrice(0), null);
  assert.equal(parsePositivePrice(''), null);
  assert.equal(parsePositivePrice(undefined), null);
  assert.equal(fmtQuizYuan(12), '12.00');
  assert.equal(fmtQuizYuan(13.8), '13.80');
  assert.equal(hasValidYuanPrice(parts[0]), true);
  assert.equal(hasValidYuanPrice(parts[3]), false);
  assert.equal(hasValidYuanPrice(parts[4]), false);
  assert.equal(hasValidYuanPrice(parts[5]), false);

  const dirhamCount = getAvailableQuizPoolCount(makeBasePoolParams(parts, { pricePracticeTarget: 'dirham' }));
  const yuanCount = getAvailableQuizPoolCount(makeBasePoolParams(parts, { pricePracticeTarget: 'yuan' }));
  const mixedCount = getAvailableQuizPoolCount(makeBasePoolParams(parts, { pricePracticeTarget: 'all' }));

  assert.equal(dirhamCount, 6);
  assert.equal(yuanCount, 3);
  assert.equal(mixedCount, 6);

  const yuanPool = buildQuizQuestionPool(makeBasePoolParams(parts, { pricePracticeTarget: 'yuan' }));
  assert.equal(yuanPool.length, 3);
  assert.deepEqual(
    yuanPool.map((q) => q.correctVal),
    ['¥3.65', '¥12.00', '¥13.80']
  );
  assert.ok(yuanPool.every((q) => q.priceKind === 'yuan'));
  // Ensure actual saved Yuan (¥3.65) is used, NOT converted from d=100 (which would be ~¥197)
  assert.equal(yuanPool[0].correctVal, '¥3.65');
});

test('All 4 (Mixed) Mode: asks only valid price types per product across all 4 targets', () => {
  const parts = makeMixedCatalogParts();
  // China-only item with d=0 has only yuan, costUsd, salesPrice
  assert.deepEqual(getValidPriceKindsForPart(parts[2]), ['yuan', 'costUsd', 'salesPrice']);
  // Dubai-only item with yuan=0 has only D, costUsd, salesPrice
  assert.deepEqual(getValidPriceKindsForPart(parts[3]), ['D', 'costUsd', 'salesPrice']);
  // Full item with all 4 > 0 has all 4 kinds
  assert.deepEqual(getValidPriceKindsForPart(parts[0]), ['D', 'yuan', 'costUsd', 'salesPrice']);

  // Sweep randomFn values [0..0.99] to verify mixed mode never emits invalid kinds
  for (const r of [0.0, 0.25, 0.5, 0.75, 0.99]) {
    const mixedPool = buildQuizQuestionPool(
      makeBasePoolParams(parts, { pricePracticeTarget: 'all', randomFn: () => r })
    );
    assert.equal(mixedPool.length, 6);
    const chinaOnlyQ = mixedPool.find((q) => q.id === 'cn-3')!;
    assert.notEqual(chinaOnlyQ.priceKind, 'D');
    const dubaiZeroYuanQ = mixedPool.find((q) => q.id === 'dxb-1')!;
    assert.notEqual(dubaiZeroYuanQ.priceKind, 'yuan');
  }
});

test('Yuan Practice Compatibility: MCQ, Type Price, True/False, Any, Match, Series, Price Tracker, Compat, and Phased Roundtrip', () => {
  const parts = makeMixedCatalogParts();
  const yuanPool = buildQuizQuestionPool(makeBasePoolParams(parts, { pricePracticeTarget: 'yuan' }));

  // 1. Multiple Choice: 4 positive ¥ options, never ¥0.00, always contains exact answer
  for (const q of yuanPool) {
    const opts = generateMcqOptionsForQuestion(q, parts, [], 'catalog');
    assert.equal(opts.length, 4);
    assert.ok(opts.includes(q.correctVal));
    assert.ok(opts.every((o) => o.startsWith('¥') && o !== '¥0.00'));
  }

  // 2. Type Price: decimal precision check (¥3.65, ¥12.00, ¥13.80)
  assert.equal(evaluateTypedQuizAnswer('3.65', yuanPool[0], 'catalog'), true);
  assert.equal(evaluateTypedQuizAnswer('¥3.65', yuanPool[0], 'catalog'), true);
  assert.equal(evaluateTypedQuizAnswer('3.60', yuanPool[0], 'catalog'), false);
  assert.equal(evaluateTypedQuizAnswer('12', yuanPool[1], 'catalog'), true);
  assert.equal(evaluateTypedQuizAnswer('12.00', yuanPool[1], 'catalog'), true);
  assert.equal(evaluateTypedQuizAnswer('13.8', yuanPool[2], 'catalog'), true);
  assert.equal(evaluateTypedQuizAnswer('13.80', yuanPool[2], 'catalog'), true);

  // 3. True / False: true displays exact ¥, false never displays ¥0.00 or identical value
  const tfTrue = generateTrueFalseDataForQuestion(yuanPool[0], parts, [], 'catalog', true);
  assert.equal(tfTrue.isActuallyTrue, true);
  assert.equal(tfTrue.shownVal, '¥3.65');

  const tfFalse = generateTrueFalseDataForQuestion(yuanPool[0], parts, [], 'catalog', false);
  assert.equal(tfFalse.isActuallyTrue, false);
  assert.ok(tfFalse.shownVal.startsWith('¥'));
  assert.notEqual(tfFalse.shownVal, '¥0.00');
  assert.notEqual(tfFalse.shownVal, yuanPool[0].correctVal);

  // 4. Series Products: filters to parts with valid Yuan only and renumbers indices
  const seriesYuanCount = getAvailableQuizPoolCount(
    makeBasePoolParams(parts, { specialChallenge: 'series', pricePracticeTarget: 'yuan' })
  );
  assert.equal(seriesYuanCount, 1);
  const seriesYuanPool = buildQuizQuestionPool(
    makeBasePoolParams(parts, { specialChallenge: 'series', pricePracticeTarget: 'yuan' })
  );
  assert.equal(seriesYuanPool.length, 1);
  assert.equal(seriesYuanPool[0].correctVal, '¥3.65');
  assert.equal(seriesYuanPool[0].seriesPartIndex, 1);
  assert.equal(seriesYuanPool[0].seriesTotalParts, 1);

  // 5. Price Tracker Quiz: includes records with Yuan data (either priceField:'yuan' or matchedPart.yuan > 0) and excludes Dubai-only records
  const priceChanges = [
    {
      id: 'pc-yuan-1',
      name: 'TECNO SPARK 20 LCD',
      cat: 'Tecno LCD',
      oldD: 0,
      newD: 0,
      oldUsd: 0,
      newUsd: 2.4,
      type: 'increase' as const,
      deltaD: 0,
      percentage: 15,
      date: '2026-12-01',
      priceField: 'yuan' as const,
      currency: 'CNY' as const,
      oldValue: 12.0,
      newValue: 13.8,
      deltaValue: 1.8
    },
    {
      id: 'pc-dxb-only',
      name: 'SAMSUNG A15 BATTERY',
      cat: 'Samsung Battery',
      oldD: 18,
      newD: 19.5,
      oldUsd: 5.0,
      newUsd: 5.5,
      type: 'increase' as const,
      deltaD: 1.5,
      percentage: 8.3,
      date: '2026-12-01'
    }
  ];
  const ptYuanCount = getAvailableQuizPoolCount(
    makeBasePoolParams(parts, { specialChallenge: 'pricetracker', pricePracticeTarget: 'yuan', priceChanges })
  );
  assert.equal(ptYuanCount, 1);
  const ptYuanPool = buildQuizQuestionPool(
    makeBasePoolParams(parts, { specialChallenge: 'pricetracker', pricePracticeTarget: 'yuan', priceChanges })
  );
  assert.equal(ptYuanPool.length, 1);
  assert.equal(ptYuanPool[0].priceKind, 'yuan');
  assert.equal(ptYuanPool[0].correctVal, '¥13.80');

  // 6. Compatibility Quiz preserved regardless of pricePracticeTarget='yuan'
  const compatPool = buildQuizQuestionPool(
    makeBasePoolParams(parts, { specialChallenge: 'compat', pricePracticeTarget: 'yuan' })
  );
  assert.equal(compatPool.length, 2);
  assert.equal(compatPool[0].correctVal, 'A15 / A25');

  // 7. Phased session serialization roundtrips pricePracticeTarget='yuan' and ¥ decimals intact
  const phasedYuan = createPhasedSession({
    questions: yuanPool,
    phaseSize: 10,
    specialChallenge: 'catalog',
    mode: 'any',
    pricePracticeTarget: 'yuan',
    isSurvivalMode: true,
    timerDuration: 20,
    shuffleOrder: false,
    categoriesLabel: 'All Categories',
    selectedCats: []
  });
  const record = serializePhasedSessionToProgressRecord(phasedYuan);
  const restored = deserializeProgressRecordToPhasedSession(record, parts, [], []);
  assert.ok(restored !== null);
  assert.equal(restored!.pricePracticeTarget, 'yuan');
  assert.equal(restored!.isSurvivalMode, true);
  assert.equal(restored!.phases[0].questions[0].priceKind, 'yuan');
  assert.equal(restored!.phases[0].questions[0].correctVal, '¥3.65');
});

