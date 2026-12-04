import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePricing,
  AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
  type SparePartItem,
  type RegisteredCompany
} from '../src/data/initialData';
import {
  BULK_AUTO_DETECT_CATEGORY,
  isAutoDetectCategoryMode,
  suggestCategoryForProductName,
  createEmptyBulkDraftRow,
  computeBulkDefaultUsdPreview,
  recalculateBulkRowFields,
  applyBatchDefaultsToRows,
  applyBulkPriceSettingsToRows,
  countBulkPriceManualConflicts,
  hasRowManualOverrides,
  searchCatalogSuggestions,
  applyExistingSuggestionToRow,
  evaluateBulkRows,
  buildPartFromEvaluatedRow,
  parseBulkPasteText,
  type BulkBatchDefaults,
  type BulkPriceDefaults,
  type BulkPricingContext,
  type BulkDraftRow
} from '../src/utils/bulkProductEngine';
import {
  MAX_INVOICE_SCAN_RETRIES,
  classifyClientScanResponseError,
  computeRateLimitRetryDelayMs,
  clientPointToNormalized,
  rectFromDragPoints,
  applyRegionMove,
  applyRegionResize,
  hasVariantConflict,
  matchExtractedLineToCatalog,
  searchNajiCatalogAutocomplete,
  buildReviewedInvoiceRows,
  evaluateReviewedInvoiceRows,
  buildBulkDraftRowsFromInvoice,
  type ExtractedInvoiceLine
} from '../src/utils/invoiceScannerEngine';
import {
  applyFillNajiSalesToRows,
  countManualSalesOverwriteConflicts,
  getRowLossWarning,
  matchDraftRowForNajiSales
} from '../src/utils/najiSalesFillEngine';

const TEST_COMPANIES: RegisteredCompany[] = [
  { id: 'c1', name: 'Dubai VX', phoneNo: '0501234', location: 'Deira Dubai', note: '', createdAt: '2026-01-01' },
  { id: 'c2', name: 'Naji Hassan', phoneNo: '0509999', location: 'Shenzhen China', note: '', createdAt: '2026-01-01' }
];

const TEST_DEFAULTS: BulkBatchDefaults = {
  companyName: 'Dubai VX',
  category: 'IPhone / LCD',
  origin: 'Dubai',
  shippingMethod: 'air',
  airCargoRate: 0.65,
  seaCargoRate: 0.2,
  idFormat: 'DX-000001',
  dateAdded: '2026-12-01'
};

const TEST_CTX: BulkPricingContext = {
  yuanRate: 7.23,
  airCargoRate: 0.65,
  seaCargoRate: 0.2,
  companies: TEST_COMPANIES
};

const EXISTING_CATALOG: SparePartItem[] = [
  {
    id: 'DX-000100',
    name: 'IPHONE 13 PRO MAX OLED',
    cat: 'IPhone / LCD',
    d: 183.5,
    usd: 50.65,
    yuan: 0,
    salesPrice: 58,
    salesPriceD: 183.5,
    expense: 0.65,
    companyName: 'Dubai VX',
    shippingMethod: 'air',
    origin: 'Dubai',
    purchaseDate: '2025-10-12',
    isCustom: true
  },
  {
    id: 'DX-000101',
    name: 'SAMSUNG A54 ORIGINAL',
    cat: 'Samsung / LCD',
    d: 0,
    usd: 22.34,
    yuan: 160,
    salesPrice: 28,
    salesPriceD: 102.8,
    expense: 0.2,
    companyName: 'Naji Hassan',
    shippingMethod: 'sea',
    origin: 'China',
    purchaseDate: '2025-11-01',
    isCustom: true
  },
  {
    id: 'DX-000105',
    name: 'SAMSUNG A12 BATTERY ORIGINAL',
    cat: 'SAMSUNG / BATTERY',
    d: 25,
    usd: 7.46,
    yuan: 0,
    salesPrice: 10,
    salesPriceD: 25,
    expense: 0.65,
    companyName: 'Dubai VX',
    shippingMethod: 'air',
    origin: 'Dubai',
    purchaseDate: '2025-11-10',
    isCustom: true
  },
  {
    id: 'DX-000106',
    name: 'LCD A12 ORIGINAL',
    cat: 'Samsung / LCD',
    d: 55,
    usd: 15.64,
    yuan: 0,
    salesPrice: 20,
    salesPriceD: 55,
    expense: 0.65,
    companyName: 'Dubai VX',
    shippingMethod: 'air',
    origin: 'Dubai',
    purchaseDate: '2025-11-10',
    isCustom: true
  }
];

const ARCHIVED_CATALOG: SparePartItem[] = [
  {
    id: 'DX-000102',
    name: 'OLD ARCHIVED LCD',
    cat: 'IPhone / LCD',
    d: 50,
    usd: 14.27,
    yuan: 0,
    salesPrice: 18,
    salesPriceD: 50,
    expense: 0.65,
    companyName: 'Dubai VX',
    shippingMethod: 'air',
    origin: 'Dubai',
    archived: true
  }
];

test('Bulk Product Engine: Add Part math parity for Dubai AED, China Yuan, Cargo Air/Sea, and manual Sales Price', () => {
  let row = createEmptyBulkDraftRow(TEST_DEFAULTS);
  row = recalculateBulkRowFields(row, 'd', '110.1', TEST_CTX);
  const expectedDubai = calculatePricing(110.1, 0.65, 7.23);
  assert.equal(Number(row.usdInput), expectedDubai.costUsd);
  assert.equal(Number(row.salesPriceInput), expectedDubai.costUsd);

  // Manual Sales Price should be preserved across shipping change
  row = recalculateBulkRowFields(row, 'salesPrice', '39.5', TEST_CTX);
  row = recalculateBulkRowFields(row, 'shipping', 'sea', TEST_CTX);
  const expectedSeaDubai = calculatePricing(110.1, 0.2, 7.23);
  assert.equal(Number(row.usdInput), expectedSeaDubai.costUsd);
  assert.equal(row.salesPriceInput, '39.5');

  // Switch to China origin & enter Yuan price
  row = recalculateBulkRowFields(row, 'origin', 'China', TEST_CTX);
  assert.equal(row.dInput, '');
  row = recalculateBulkRowFields(row, 'yuan', '144.6', TEST_CTX);
  const expectedChinaUsd = Number(((144.6 / 7.23) + 0.2).toFixed(2));
  assert.equal(Number(row.usdInput), expectedChinaUsd);
  assert.equal(row.salesPriceInput, '39.5');
});

test('Bulk Product Engine: 48-product multi-category batch generates unique sequential IDs and clean counts', () => {
  const categories = ['IPhone / LCD', 'Samsung / LCD', 'Infinix / LCD', 'Battery / Original'];
  const rows: BulkDraftRow[] = Array.from({ length: 48 }, (_, i) => {
    let r = createEmptyBulkDraftRow(TEST_DEFAULTS, {
      name: `TEST MODEL BULK ${i + 1}`,
      cat: categories[i % categories.length]
    });
    r = recalculateBulkRowFields(r, 'd', String(55 + i), TEST_CTX);
    r = recalculateBulkRowFields(r, 'salesPrice', String(22 + i), TEST_CTX);
    return r;
  });

  const { evaluated, summary } = evaluateBulkRows(rows, EXISTING_CATALOG, ARCHIVED_CATALOG, TEST_DEFAULTS, 7.23);
  assert.equal(summary.nonEmptyProducts, 48);
  assert.equal(summary.newProducts, 48);
  assert.equal(summary.readyToSaveCount, 48);
  assert.equal(summary.hasBlockers, false);

  const assignedIds = new Set(evaluated.map((e) => e.resolvedId));
  assert.equal(assignedIds.size, 48);
  assert.equal(assignedIds.has('DX-000100'), false);
  assert.equal(assignedIds.has('DX-000101'), false);
  assert.equal(assignedIds.has('DX-000102'), false);
  assert.equal(assignedIds.has('DX-000105'), false);
  assert.equal(assignedIds.has('DX-000106'), false);
  assert.equal(evaluated[0].resolvedId, 'DX-000107');
  assert.equal(evaluated[47].resolvedId, 'DX-000154');
});

test('Bulk Product Engine: 3-field identity matching & autocomplete preserves selected batch Company/Shipment/Origin', () => {
  // Row 1: Matches DX-000100 (IPHONE 13 PRO MAX OLED + Dubai VX + Air) with higher price => Update + Price Increase + preserve ID/date
  let updateRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'iphone 13 pro max oled',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  updateRow = recalculateBulkRowFields(updateRow, 'd', '220', TEST_CTX);
  updateRow = recalculateBulkRowFields(updateRow, 'salesPrice', '65', TEST_CTX);

  // Row 2: Same product name & company, DIFFERENT shipment (sea) => Separate New Product
  let seaVariantRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'IPHONE 13 PRO MAX OLED',
    companyName: 'Dubai VX',
    shippingMethod: 'sea'
  });
  seaVariantRow = recalculateBulkRowFields(seaVariantRow, 'd', '175', TEST_CTX);
  seaVariantRow = recalculateBulkRowFields(seaVariantRow, 'salesPrice', '54', TEST_CTX);

  // Row 3: Selecting autocomplete suggestion when batch defaults DIFFER must NOT silently replace Company/Shipment/Origin
  const samsungMatches = searchCatalogSuggestions('SAMSUNG A54', EXISTING_CATALOG, 'Samsung / LCD');
  assert.equal(samsungMatches.length, 1);
  let diffBatchSuggestionRow = applyExistingSuggestionToRow(
    createEmptyBulkDraftRow(TEST_DEFAULTS),
    samsungMatches[0],
    TEST_DEFAULTS
  );
  assert.equal(diffBatchSuggestionRow.companyName, 'Dubai VX');
  assert.equal(diffBatchSuggestionRow.shippingMethod, 'air');
  assert.equal(diffBatchSuggestionRow.origin, 'Dubai');
  diffBatchSuggestionRow = recalculateBulkRowFields(diffBatchSuggestionRow, 'd', '95', TEST_CTX);

  // Row 4: Selecting autocomplete suggestion when batch settings MATCH existing (Naji Hassan + Sea + China) => Unchanged / skipped
  const chinaSeaDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: 'Samsung / LCD',
    origin: 'China',
    shippingMethod: 'sea'
  };
  const unchangedRow = applyExistingSuggestionToRow(
    createEmptyBulkDraftRow(chinaSeaDefaults),
    samsungMatches[0],
    chinaSeaDefaults
  );

  const { evaluated, summary } = evaluateBulkRows(
    [updateRow, seaVariantRow, diffBatchSuggestionRow, unchangedRow],
    EXISTING_CATALOG,
    ARCHIVED_CATALOG,
    TEST_DEFAULTS,
    7.23
  );

  assert.equal(evaluated[0].effectiveIntent, 'update');
  assert.equal(evaluated[0].resolvedId, 'DX-000100');
  assert.equal(evaluated[0].status, 'increase');
  assert.equal(buildPartFromEvaluatedRow(evaluated[0]).purchaseDate, '2025-10-12');

  assert.equal(evaluated[1].effectiveIntent, 'add');
  assert.notEqual(evaluated[1].resolvedId, 'DX-000100');
  assert.equal(evaluated[1].sameNameOtherVariants.length, 1);

  assert.equal(evaluated[2].effectiveIntent, 'add');
  assert.notEqual(evaluated[2].resolvedId, 'DX-000101');
  assert.notEqual(evaluated[2].resolvedId, evaluated[1].resolvedId);

  assert.equal(evaluated[3].status, 'unchanged');
  assert.equal(evaluated[3].resolvedId, 'DX-000101');
  assert.equal(evaluated[3].effectiveIntent, 'skip');

  assert.equal(summary.productsToUpdate, 1);
  assert.equal(summary.priceIncreases, 1);
  assert.equal(summary.newProducts, 2);
  assert.equal(summary.unchangedProducts, 1);
  assert.equal(summary.readyToSaveCount, 3);
  assert.equal(summary.hasBlockers, false);
});

test('Bulk Product Engine: Duplicate and Validation blockers guard against empty or conflicting submissions', () => {
  const invalidRow = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'NO PRICE PART' });

  let dup1 = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'XIAOMI NOTE 12', companyName: 'Dubai VX', shippingMethod: 'air' });
  dup1 = recalculateBulkRowFields(dup1, 'd', '70', TEST_CTX);
  let dup2 = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'xiaomi note 12 ', companyName: 'dubai vx', shippingMethod: 'air' });
  dup2 = recalculateBulkRowFields(dup2, 'd', '72', TEST_CTX);

  let badIdRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'NEW GOOD PART',
    skuId: 'DX-000102',
    idManuallyEdited: true
  });
  badIdRow = recalculateBulkRowFields(badIdRow, 'd', '60', TEST_CTX);

  const { evaluated, summary } = evaluateBulkRows(
    [invalidRow, dup1, dup2, badIdRow],
    EXISTING_CATALOG,
    ARCHIVED_CATALOG,
    TEST_DEFAULTS,
    7.23
  );

  assert.equal(evaluated[0].status, 'error');
  assert.equal(evaluated[1].status, 'duplicate');
  assert.equal(evaluated[2].status, 'duplicate');
  assert.equal(evaluated[3].status, 'duplicate');
  assert.equal(summary.hasBlockers, true);
  assert.equal(summary.invalidProducts, 1);
  assert.equal(summary.duplicateProducts, 3);
  assert.equal(summary.readyToSaveCount, 0);
});

test('Bulk Product Engine: Excel / Google Sheets TSV paste parser preserves overrides only for explicitly supplied columns', () => {
  const tsvWithHeaders = [
    'Product Name\tPrice D\tYuan\tSales $\tCategory\tCompany\tShipment\tOrigin',
    'INFINIX NOTE 30 OLED\t95\t\t32\tInfinix / LCD\tDubai VX\tAir\tDubai',
    'REDMI 13C LCD\t\t88\t17.5\tXiaomi / LCD\tNaji Hassan\tSea\tChina'
  ].join('\n');

  const parsed = parseBulkPasteText(tsvWithHeaders, TEST_DEFAULTS, TEST_CTX);
  assert.equal(parsed.length, 2);

  assert.equal(parsed[0].name, 'INFINIX NOTE 30 OLED');
  assert.equal(parsed[0].origin, 'Dubai');
  assert.equal(parsed[0].shippingMethod, 'air');
  assert.equal(parsed[0].dInput, '95');
  assert.equal(parsed[0].salesPriceInput, '32');
  assert.equal(parsed[0].overrides?.companyName, true);

  assert.equal(parsed[1].name, 'REDMI 13C LCD');
  assert.equal(parsed[1].origin, 'China');
  assert.equal(parsed[1].shippingMethod, 'sea');
  assert.equal(parsed[1].yuanInput, '88');
  assert.equal(parsed[1].salesPriceInput, '17.5');

  // Minimal paste without optional Company/Category/Shipment/Origin leaves overrides false so batch defaults propagate
  const minimalTsv = 'IPHONE 15 LCD\t110.1\t35';
  const parsedMin = parseBulkPasteText(minimalTsv, TEST_DEFAULTS, TEST_CTX);
  assert.equal(parsedMin.length, 1);
  assert.equal(parsedMin[0].overrides?.cat, false);
  assert.equal(parsedMin[0].overrides?.companyName, false);
  assert.equal(parsedMin[0].overrides?.shippingMethod, false);

  const nextDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'New Supplier',
    category: 'Apple / Battery',
    shippingMethod: 'sea'
  };
  const updatedMin = applyBatchDefaultsToRows(parsedMin, nextDefaults, TEST_CTX, false);
  assert.equal(updatedMin[0].companyName, 'New Supplier');
  assert.equal(updatedMin[0].cat, 'Apple / Battery');
  assert.equal(updatedMin[0].shippingMethod, 'sea');
  // Cargo switched air (0.65) -> sea (0.20), so USD+ recalculated cleanly & manual Sales $ preserved
  assert.equal(Number(updatedMin[0].usdInput), calculatePricing(110.1, 0.2, 7.23).costUsd);
  assert.equal(updatedMin[0].salesPriceInput, '35');
});

test('Bulk Product Engine: Automatic Common Batch Defaults protect manual row overrides and synced rows', () => {
  let inheritedRow = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'INHERITED LCD' });
  inheritedRow = recalculateBulkRowFields(inheritedRow, 'd', '110.1', TEST_CTX);

  let manualOverrideRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'MANUAL OVERRIDE BATTERY',
    cat: 'SAMSUNG / BATTERY',
    companyName: 'Manual Supplier',
    shippingMethod: 'sea',
    overrides: { cat: true, companyName: true, shippingMethod: true }
  });
  manualOverrideRow = recalculateBulkRowFields(manualOverrideRow, 'd', '73.4', TEST_CTX);

  const syncedRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'ALREADY SYNCED ROW',
    syncState: 'synced_added'
  });

  assert.equal(hasRowManualOverrides([inheritedRow, manualOverrideRow, syncedRow]), true);

  const nextDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: 'Samsung / LCD',
    shippingMethod: 'sea',
    airCargoRate: 0.8,
    seaCargoRate: 0.35,
    dateAdded: '2026-12-15'
  };
  const nextCtx: BulkPricingContext = {
    yuanRate: 7.23,
    airCargoRate: 0.8,
    seaCargoRate: 0.35,
    companies: TEST_COMPANIES
  };

  // Automatic propagation (forceReplaceOverrides = false): updates inherited row only, protects manual overrides & synced row
  const autoApplied = applyBatchDefaultsToRows([inheritedRow, manualOverrideRow, syncedRow], nextDefaults, nextCtx, false);

  assert.equal(autoApplied[0].companyName, 'Naji Hassan');
  assert.equal(autoApplied[0].cat, 'Samsung / LCD');
  assert.equal(autoApplied[0].shippingMethod, 'sea');
  assert.equal(autoApplied[0].dateAdded, '2026-12-15');
  assert.equal(Number(autoApplied[0].usdInput), calculatePricing(110.1, 0.35, 7.23).costUsd);

  assert.equal(autoApplied[1].companyName, 'Manual Supplier');
  assert.equal(autoApplied[1].cat, 'SAMSUNG / BATTERY');
  assert.equal(autoApplied[1].shippingMethod, 'sea');

  assert.equal(autoApplied[2].companyName, 'Dubai VX');
  assert.equal(autoApplied[2].cat, 'IPhone / LCD');

  // Explicit force replace (forceReplaceOverrides = true): replaces unsynced manual overrides, STILL skips synced rows
  const forced = applyBatchDefaultsToRows([inheritedRow, manualOverrideRow, syncedRow], nextDefaults, nextCtx, true);
  assert.equal(forced[1].companyName, 'Naji Hassan');
  assert.equal(forced[1].cat, 'Samsung / LCD');
  assert.equal(forced[2].companyName, 'Dubai VX');
});

test('Bulk Product Engine: Strict category filtering prevents cross-category autocomplete matches', () => {
  // Searching "A12" inside "SAMSUNG / BATTERY" must return only SAMSUNG A12 BATTERY ORIGINAL, NEVER LCD A12 ORIGINAL
  const batteryMatches = searchCatalogSuggestions('A12', EXISTING_CATALOG, 'SAMSUNG / BATTERY');
  assert.equal(batteryMatches.length, 1);
  assert.equal(batteryMatches[0].id, 'DX-000105');

  // Case-insensitive & slash spacing tolerant matching within category
  const batteryCaseMatches = searchCatalogSuggestions('a12', EXISTING_CATALOG, 'samsung/battery');
  assert.equal(batteryCaseMatches.length, 1);
  assert.equal(batteryCaseMatches[0].id, 'DX-000105');

  // Searching "A12" inside a category with no A12 items returns empty (New Product indicator in UI)
  const iphoneMatches = searchCatalogSuggestions('A12', EXISTING_CATALOG, 'IPhone / LCD');
  assert.equal(iphoneMatches.length, 0);
});

test('Bulk Product Engine: Retry Failed Products skips already-synced rows without re-creating or duplicating them', () => {
  let rowSynced = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'SYNCED FIRST PART',
    syncState: 'synced_added',
    submitRequestId: 'req-1',
    skuId: 'DX-000107',
    idManuallyEdited: true,
    syncedPart: {
      id: 'DX-000107',
      name: 'SYNCED FIRST PART',
      cat: 'IPhone / LCD',
      d: 100,
      usd: 27.9,
      yuan: 0,
      salesPrice: 32,
      salesPriceD: 100,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai'
    }
  });
  rowSynced = recalculateBulkRowFields(rowSynced, 'd', '100', TEST_CTX);

  let rowFailed = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'FAILED SECOND PART',
    syncState: 'failed',
    syncError: 'DATABASE_BUSY',
    submitRequestId: 'req-2'
  });
  rowFailed = recalculateBulkRowFields(rowFailed, 'd', '120', TEST_CTX);
  rowFailed = recalculateBulkRowFields(rowFailed, 'salesPrice', '38', TEST_CTX);

  const catalogAfterPartialCommit = [rowSynced.syncedPart!, ...EXISTING_CATALOG];

  const { evaluated, summary } = evaluateBulkRows(
    [rowSynced, rowFailed],
    catalogAfterPartialCommit,
    ARCHIVED_CATALOG,
    TEST_DEFAULTS,
    7.23
  );

  assert.equal(evaluated[0].willSubmit, false);
  assert.equal(evaluated[1].willSubmit, true);
  assert.equal(evaluated[1].resolvedId, 'DX-000108');
  assert.equal(summary.hasBlockers, false);
  assert.equal(summary.readyToSaveCount, 1);
  assert.equal(summary.duplicateProducts, 0);
});

test('Bulk Price Settings: 48-product China batch (Yuan = 12, Sales = $2.30, Auto USD+) and Dubai batch (Dirham = 19.50, Sales = $6.00)', () => {
  // 1) China Example: 48 draft products inheriting Yuan = 12, Sales = $2.30, Auto USD+ via Auto-Apply to New Rows
  const chinaDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    origin: 'China',
    shippingMethod: 'sea'
  };
  const chinaPriceDefaults: BulkPriceDefaults = {
    defaultDirham: '',
    defaultYuan: '12',
    defaultSales: '2.30',
    autoApplyToNewRows: true
  };

  const expectedChinaUsdPreview = computeBulkDefaultUsdPreview(chinaDefaults, chinaPriceDefaults, 7.23);
  assert.equal(expectedChinaUsdPreview, Number(((12 / 7.23) + 0.2).toFixed(2)));

  const chinaRows: BulkDraftRow[] = Array.from({ length: 48 }, (_, i) =>
    createEmptyBulkDraftRow(
      chinaDefaults,
      { name: `CHINA BULK PART ${i + 1}` },
      chinaPriceDefaults,
      TEST_CTX
    )
  );
  const chinaEval = evaluateBulkRows(chinaRows, EXISTING_CATALOG, ARCHIVED_CATALOG, chinaDefaults, 7.23);
  assert.equal(chinaEval.summary.nonEmptyProducts, 48);
  assert.equal(chinaEval.summary.readyToSaveCount, 48);
  assert.equal(chinaEval.summary.hasBlockers, false);
  assert.equal(chinaEval.evaluated[0].yuanNum, 12);
  assert.equal(chinaEval.evaluated[0].dirhamNum, 0);
  assert.equal(chinaEval.evaluated[0].usdNum, expectedChinaUsdPreview);
  assert.equal(chinaEval.evaluated[0].salesPriceNum, 2.3);
  assert.equal(chinaEval.evaluated[47].yuanNum, 12);
  assert.equal(chinaEval.evaluated[47].salesPriceNum, 2.3);

  // 2) Dubai Example: 48 draft products with Bulk Apply (Dirham = 19.50, Sales = $6.00, Auto USD+)
  const dubaiDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    origin: 'Dubai',
    shippingMethod: 'air'
  };
  const dubaiPriceDefaults: BulkPriceDefaults = {
    defaultDirham: '19.50',
    defaultYuan: '',
    defaultSales: '6.00',
    autoApplyToNewRows: true
  };

  const expectedDubaiUsdPreview = computeBulkDefaultUsdPreview(dubaiDefaults, dubaiPriceDefaults, 7.23);
  assert.equal(expectedDubaiUsdPreview, calculatePricing(19.5, 0.65, 7.23).costUsd);

  const dubaiRows: BulkDraftRow[] = Array.from({ length: 48 }, (_, i) =>
    createEmptyBulkDraftRow(dubaiDefaults, { name: `DUBAI BULK PART ${i + 1}` })
  );
  // Simulate manual price override on row 5
  dubaiRows[4] = {
    ...recalculateBulkRowFields(dubaiRows[4], 'd', '30', TEST_CTX),
    overrides: { ...(dubaiRows[4].overrides || {}), d: true }
  };
  dubaiRows[4] = {
    ...recalculateBulkRowFields(dubaiRows[4], 'salesPrice', '9.50', TEST_CTX),
    overrides: { ...(dubaiRows[4].overrides || {}), salesPrice: true }
  };

  // Detect manual price conflict before overwriting
  assert.equal(countBulkPriceManualConflicts(dubaiRows, dubaiPriceDefaults, { mode: 'all' }), 1);

  // Apply keeping manual override on row 5
  const keepManualRes = applyBulkPriceSettingsToRows(dubaiRows, dubaiPriceDefaults, TEST_CTX, {
    mode: 'all',
    overwriteManualOverrides: false
  });
  assert.equal(keepManualRes.updatedCount, 47);
  assert.equal(keepManualRes.skippedManualCount, 1);
  assert.equal(keepManualRes.rows[0].dInput, '19.50');
  assert.equal(Number(keepManualRes.rows[0].usdInput), expectedDubaiUsdPreview);
  assert.equal(keepManualRes.rows[0].salesPriceInput, '6.00');
  assert.equal(keepManualRes.rows[4].dInput, '30');
  assert.equal(keepManualRes.rows[4].salesPriceInput, '9.50');

  // Explicitly overwrite manual overrides too
  const forceRes = applyBulkPriceSettingsToRows(keepManualRes.rows, dubaiPriceDefaults, TEST_CTX, {
    mode: 'all',
    overwriteManualOverrides: true
  });
  assert.equal(forceRes.rows[4].dInput, '19.50');
  assert.equal(forceRes.rows[4].salesPriceInput, '6.00');
});

test('Bulk Price Settings: Mixed-origin safety, Selected Rows, Empty Price Fields, blank default protection, and synced row preservation', () => {
  // Mixed batch: 1 Dubai row (Air), 1 China row (Sea), 1 Empty-price Dubai row, 1 Synced row
  let dubaiRow = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'MIXED DUBAI', origin: 'Dubai', shippingMethod: 'air' });
  dubaiRow = {
    ...recalculateBulkRowFields(dubaiRow, 'd', '40', TEST_CTX),
    overrides: { d: true }
  };

  let chinaRow = createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'MIXED CHINA', origin: 'China', shippingMethod: 'sea' });
  chinaRow = {
    ...recalculateBulkRowFields(chinaRow, 'yuan', '25', TEST_CTX),
    overrides: { yuan: true }
  };

  const emptyPriceDubaiRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'MIXED DUBAI EMPTY',
    origin: 'Dubai',
    shippingMethod: 'sea'
  });

  const syncedRow = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'ALREADY SYNCED',
    origin: 'Dubai',
    syncState: 'synced_added',
    dInput: '99',
    usdInput: '27.63',
    salesPriceInput: '35'
  });

  // 1) Apply only Default Dirham = 19.50 with blank Default Sales (blank Sales must NOT overwrite Sales)
  const dirhamOnlyDefaults: BulkPriceDefaults = {
    defaultDirham: '19.50',
    defaultYuan: '',
    defaultSales: '',
    autoApplyToNewRows: true
  };

  // Apply to Empty Price Fields: touches ONLY emptyPriceDubaiRow (does NOT touch dubaiRow, chinaRow, or syncedRow)
  const emptyModeRes = applyBulkPriceSettingsToRows(
    [dubaiRow, chinaRow, emptyPriceDubaiRow, syncedRow],
    dirhamOnlyDefaults,
    TEST_CTX,
    { mode: 'empty' }
  );
  assert.equal(emptyModeRes.updatedCount, 1);
  assert.equal(emptyModeRes.rows[0].dInput, '40');
  assert.equal(emptyModeRes.rows[1].yuanInput, '25');
  assert.equal(emptyModeRes.rows[2].dInput, '19.50');
  // Sea cargo (0.20) used for row 2 USD+ calculation individually!
  assert.equal(Number(emptyModeRes.rows[2].usdInput), calculatePricing(19.5, 0.2, 7.23).costUsd);
  assert.equal(emptyModeRes.rows[3].dInput, '99');

  // 2) Mixed-origin Yuan application on Selected Rows (chinaRow selected + dubaiRow selected):
  // Yuan applies ONLY to chinaRow, NEVER to dubaiRow; syncedRow remains untouched
  const yuanAndSalesDefaults: BulkPriceDefaults = {
    defaultDirham: '',
    defaultYuan: '12',
    defaultSales: '2.30',
    autoApplyToNewRows: true
  };
  const selectedIds = new Set<string>([chinaRow.draftId, dubaiRow.draftId, syncedRow.draftId]);
  const selectedMixedRes = applyBulkPriceSettingsToRows(
    emptyModeRes.rows,
    yuanAndSalesDefaults,
    TEST_CTX,
    {
      mode: 'selected',
      selectedDraftIds: selectedIds,
      overwriteManualOverrides: true
    }
  );

  // Dubai row kept Dirham = 40 (Yuan NOT applied to Dubai!), and received Default Sales = 2.30
  assert.equal(selectedMixedRes.rows[0].yuanInput, '');
  assert.equal(selectedMixedRes.rows[0].dInput, '40');
  assert.equal(selectedMixedRes.rows[0].salesPriceInput, '2.30');

  // China row updated to Yuan = 12, Sales = 2.30, Sea USD+ recalculated
  assert.equal(selectedMixedRes.rows[1].yuanInput, '12');
  assert.equal(Number(selectedMixedRes.rows[1].usdInput), Number(((12 / 7.23) + 0.2).toFixed(2)));
  assert.equal(selectedMixedRes.rows[1].salesPriceInput, '2.30');

  // Synced row untouched even if in selectedIds
  assert.equal(selectedMixedRes.rows[3].dInput, '99');
  assert.equal(selectedMixedRes.rows[3].salesPriceInput, '35');
});

test('Smart Auto Category Detection: All-category catalog search, variation matching, and exact DB category assignment', () => {
  const richCatalog: SparePartItem[] = [
    ...EXISTING_CATALOG,
    {
      id: 'DX-000201',
      name: 'LCD TECNO KL6 / x6882',
      cat: 'TECNO /  LCD',
      d: 20.3,
      usd: 6.38,
      yuan: 0,
      salesPrice: 9.0,
      salesPriceD: 20.3,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000202',
      name: 'LCD IPHONE GX X14 PRO MAX',
      cat: 'IPhone / LCD',
      d: 97,
      usd: 27.1,
      yuan: 0,
      salesPrice: 34,
      salesPriceD: 97,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000203',
      name: 'LCD REDMI 13C',
      cat: 'REDMI / LCD',
      d: 22,
      usd: 6.64,
      yuan: 0,
      salesPrice: 9.5,
      salesPriceD: 22,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    }
  ];

  // Auto Detect mode searches across ALL categories when categoryFilter is BULK_AUTO_DETECT_CATEGORY or ''
  const tecnoMatches = searchCatalogSuggestions('TECNO KL6', richCatalog, BULK_AUTO_DETECT_CATEGORY);
  assert.equal(tecnoMatches.length, 1);
  assert.equal(tecnoMatches[0].cat, 'TECNO /  LCD');

  // Variation matching: "GX 14 PRO MAX" finds "LCD IPHONE GX X14 PRO MAX"
  const gxMatches = searchCatalogSuggestions('GX 14 PRO MAX', richCatalog, '');
  assert.equal(gxMatches.length, 1);
  assert.equal(gxMatches[0].id, 'DX-000202');
  assert.equal(gxMatches[0].cat, 'IPhone / LCD');

  // Multiple matching products for model "A12" are ALL returned across categories (never silently picks 1)
  const a12Matches = searchCatalogSuggestions('A12', richCatalog, BULK_AUTO_DETECT_CATEGORY);
  assert.equal(a12Matches.length, 2);
  const a12Cats = new Set(a12Matches.map((m) => m.cat));
  assert.equal(a12Cats.has('SAMSUNG / BATTERY'), true);
  assert.equal(a12Cats.has('Samsung / LCD'), true);

  // Selecting an existing product from a DIFFERENT company/shipment populates exact DB category
  // while preserving batch Company, Shipment, Origin & 3-field identity (creates new SKU, no overwrite)
  const autoChinaDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: BULK_AUTO_DETECT_CATEGORY,
    origin: 'China',
    shippingMethod: 'sea'
  };
  assert.equal(isAutoDetectCategoryMode(autoChinaDefaults.category), true);

  let row = createEmptyBulkDraftRow(autoChinaDefaults);
  assert.equal(row.cat, ''); // Auto Detect starts empty until recognized/confirmed

  row = applyExistingSuggestionToRow(row, tecnoMatches[0], autoChinaDefaults);
  assert.equal(row.cat, 'TECNO /  LCD');
  assert.equal(row.catSource, 'catalog');
  assert.equal(row.companyName, 'Naji Hassan');
  assert.equal(row.shippingMethod, 'sea');
  assert.equal(row.origin, 'China');

  // Changing a batch setting later (e.g. shipping air) must NOT wipe the catalog-detected category
  const updatedBatch = applyBatchDefaultsToRows(
    [row],
    { ...autoChinaDefaults, shippingMethod: 'air' },
    TEST_CTX,
    false
  );
  assert.equal(updatedBatch[0].cat, 'TECNO /  LCD');

  // Evaluate 3-field identity: Naji Hassan + Sea != Dubai VX + Air -> classifies as NEW Product (won't overwrite DX-000201)
  row = recalculateBulkRowFields(row, 'yuan', '25', TEST_CTX);
  row = recalculateBulkRowFields(row, 'salesPrice', '6.5', TEST_CTX);
  const ev = evaluateBulkRows([row], richCatalog, ARCHIVED_CATALOG, autoChinaDefaults, 7.23);
  assert.equal(ev.evaluated[0].effectiveIntent, 'add');
  assert.notEqual(ev.evaluated[0].resolvedId, 'DX-000201');
  assert.equal(ev.evaluated[0].sameNameOtherVariants.length, 1);
});

test('Smart Auto Category Detection: Suggests only registered categories, blocks uncertain/ambiguous products, and supports mixed paste', () => {
  const catalogWithA12: SparePartItem[] = [
    ...EXISTING_CATALOG,
    {
      id: 'DX-000301',
      name: 'LCD SAM A12 ORIGINAL',
      cat: 'SAMSUNG / LCD',
      d: 40,
      usd: 11.55,
      yuan: 0,
      salesPrice: 15,
      salesPriceD: 40,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    }
  ];

  // 1) Reliable examples resolved strictly against registered categories
  const sTecno = suggestCategoryForProductName('TECNO KL6 PRO', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sTecno.status, 'suggested');
  assert.equal(sTecno.category, 'TECNO /  LCD');

  const sLcdA12 = suggestCategoryForProductName('LCD A12 OLED', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sLcdA12.status, 'suggested');
  assert.equal(sLcdA12.category, 'SAMSUNG / LCD');

  const sBatA12 = suggestCategoryForProductName('BATTERY A12', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sBatA12.status, 'suggested');
  assert.equal(sBatA12.category, 'SAMSUNG / BATTERY');

  const sGx14 = suggestCategoryForProductName('GX 14 PRO MAX', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sGx14.status, 'suggested');
  assert.equal(sGx14.category, 'IPhone / LCD');

  const sRedmi13c = suggestCategoryForProductName('LCD REDMI 13C', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sRedmi13c.status, 'suggested');
  assert.equal(sRedmi13c.category, 'REDMI / LCD');

  // 2) Never invents unregistered categories (e.g., ITEL / BATTERY does not exist in AUTHENTIC_GOOGLE_SHEET_CATEGORIES)
  const sItelBat = suggestCategoryForProductName('BATTERY ITEL A60', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.notEqual(sItelBat.category, 'ITEL / BATTERY');
  assert.equal(sItelBat.category, null);

  // 3) Ambiguous model without part type ("A12" matches both BATTERY and LCD in catalog) -> never silently guesses
  const sAmbiguousA12 = suggestCategoryForProductName('A12', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sAmbiguousA12.status, 'ambiguous');
  assert.equal(sAmbiguousA12.category, null);
  assert.equal(sAmbiguousA12.candidates.length >= 2, true);

  // 4) Completely unknown product -> none (requires manual selection, validation blocks saving empty category)
  const sUnknown = suggestCategoryForProductName('MYSTERY MODULE 999', AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(sUnknown.status, 'none');
  assert.equal(sUnknown.category, null);

  // 5) Mixed-category TSV paste in Auto Detect mode without Category column
  const autoDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    category: BULK_AUTO_DETECT_CATEGORY
  };
  const mixedPaste = [
    'TECNO KL6\t22\t7',
    'BATTERY A12\t10\t4',
    'MYSTERY MODULE 999\t15\t5'
  ].join('\n');
  const parsedMixed = parseBulkPasteText(mixedPaste, autoDefaults, TEST_CTX, AUTHENTIC_GOOGLE_SHEET_CATEGORIES, catalogWithA12);
  assert.equal(parsedMixed.length, 3);
  assert.equal(parsedMixed[0].cat, 'TECNO /  LCD');
  assert.equal(parsedMixed[1].cat, 'SAMSUNG / BATTERY');
  assert.equal(parsedMixed[2].cat, ''); // Uncertain left blank

  const evalMixed = evaluateBulkRows(parsedMixed, catalogWithA12, ARCHIVED_CATALOG, autoDefaults, 7.23);
  assert.equal(evalMixed.evaluated[0].effectiveIntent, 'add');
  assert.equal(evalMixed.evaluated[1].effectiveIntent, 'add');
  assert.equal(evalMixed.evaluated[2].status, 'error'); // Category is required
  assert.equal(evalMixed.evaluated[2].validationErrors.includes('Category is required'), true);
});

test('Visual Column Selection Geometry: zoom/pan normalized coordinates, drag create, move clamp & 8-handle resize', () => {
  // At 200% zoom and panned preview container offset (-150, -80) with size 1200x1600:
  const containerRect = { left: -150, top: -80, width: 1200, height: 1600 };
  const p1 = clientPointToNormalized(90, 240, containerRect);  // (90 - (-150))/1200 = 0.20, (240 - (-80))/1600 = 0.20
  const p2 = clientPointToNormalized(570, 1200, containerRect); // (570+150)/1200 = 0.60, (1200+80)/1600 = 0.80

  const drawn = rectFromDragPoints(p2.x, p2.y, p1.x, p1.y); // reversed drag direction supported cleanly
  assert.equal(drawn.x, 0.2);
  assert.equal(drawn.y, 0.2);
  assert.equal(drawn.width, 0.4);
  assert.equal(drawn.height, 0.6);

  // Move right past boundary clamps cleanly without shrinking width
  const moved = applyRegionMove(drawn, 0.9, 0.05);
  assert.equal(moved.x, 0.6);
  assert.equal(moved.width, 0.4);
  assert.equal(moved.y, 0.25);

  // Resize east handle expands width up to 1.0, resize west shrinks cleanly
  const resized = applyRegionResize(drawn, 'se', 0.1, 0.1);
  assert.equal(resized.width, 0.5);
  assert.equal(resized.height, 0.7);
});

test('NAJI Catalog Smart Matching: exact/strong/possible priority, equivalences, variant isolation, category inheritance & autocomplete', () => {
  const najiCatalog: SparePartItem[] = [
    ...EXISTING_CATALOG,
    {
      id: 'DX-000401',
      name: 'LCD SAM A12 INCELL NF',
      cat: 'SAMSUNG / LCD',
      d: 32,
      usd: 9.37,
      yuan: 0,
      salesPrice: 12,
      salesPriceD: 32,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000402',
      name: 'LCD SAM A12 OLED WF',
      cat: 'SAMSUNG / LCD',
      d: 75,
      usd: 21.09,
      yuan: 0,
      salesPrice: 26,
      salesPriceD: 75,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000403',
      name: 'LCD IPHONE X14 PRO MAX GX',
      cat: 'IPhone / LCD',
      d: 140,
      usd: 38.8,
      yuan: 0,
      salesPrice: 46,
      salesPriceD: 140,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000404',
      name: 'LCD IPHONE X14 PRO MAX JH',
      cat: 'IPhone / LCD',
      d: 110,
      usd: 30.62,
      yuan: 0,
      salesPrice: 37,
      salesPriceD: 110,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000405',
      name: 'LCD REDMI 13C',
      cat: 'REDMI / LCD',
      d: 25,
      usd: 7.46,
      yuan: 0,
      salesPrice: 10,
      salesPriceD: 25,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    }
  ];

  // Strict variant isolation: never cross-match tiers, frame, edition, network, or Original vs Copy
  assert.equal(hasVariantConflict('LCD A12 OLED', 'LCD SAM A12 INCELL'), true);
  assert.equal(hasVariantConflict('LCD A12 WF', 'LCD SAM A12 NF'), true);
  assert.equal(hasVariantConflict('LCD IPHONE 14 PRO MAX GX', 'LCD IPHONE 14 PRO MAX JH'), true);
  assert.equal(hasVariantConflict('LCD IPHONE 14 PRO MAX MP+', 'LCD IPHONE 14 PRO MAX DD'), true);
  assert.equal(hasVariantConflict('LCD A12 ORIGINAL', 'LCD A12 COPY'), true);
  assert.equal(hasVariantConflict('LCD A15 4G', 'LCD A15 5G'), true);
  assert.equal(hasVariantConflict('LCD 14 PRO MAX', 'LCD 14 PRO'), true);

  // Equivalence 1: Apple / IPP + 14 PRO MAX GX -> inherits actual NAJI name 'LCD IPHONE X14 PRO MAX GX' & 'IPhone / LCD'
  const ippLine: ExtractedInvoiceLine = {
    lineId: 'l-ipp',
    rowIndex: 1,
    sourceFileIndex: 0,
    sourceFileName: 'inv.png',
    originalName: 'New IPP 14 Pro Max GX LCD For iPhone',
    unitPrice: 135,
    aiNeedsReview: false
  };
  const ippMatch = matchExtractedLineToCatalog(
    ippLine,
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Dubai VX',
    'air',
    BULK_AUTO_DETECT_CATEGORY
  );
  assert.equal(ippMatch.matchedPart?.id, 'DX-000403');
  assert.equal(ippMatch.matchedPart?.name, 'LCD IPHONE X14 PRO MAX GX');
  assert.equal(ippMatch.matchedPart?.cat, 'IPhone / LCD'); // Inherits registered category, NEVER 'Apple'
  assert.equal(ippMatch.matchConfidence === 'exact' || ippMatch.matchConfidence === 'strong', true);

  // Equivalence 2: Mixed Chinese-English '三星 A12 液晶总成 INCELL 不带框' -> DX-000401 ('LCD SAM A12 INCELL NF')
  const cnMatch = matchExtractedLineToCatalog(
    {
      lineId: 'l-cn',
      rowIndex: 2,
      sourceFileIndex: 0,
      sourceFileName: 'cn.png',
      originalName: '三星 A12 液晶总成 INCELL 不带框',
      unitPrice: 45,
      aiNeedsReview: false
    },
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Naji Hassan',
    'sea',
    BULK_AUTO_DETECT_CATEGORY
  );
  assert.equal(cnMatch.matchedPart?.id, 'DX-000401');
  assert.ok(cnMatch.differentCompanyOrShipmentNotice);

  // Equivalence 3: Xiaomi / 红米 13C -> 'LCD REDMI 13C'
  const redmiMatch = matchExtractedLineToCatalog(
    {
      lineId: 'l-xm',
      rowIndex: 3,
      sourceFileIndex: 0,
      sourceFileName: 'cn.png',
      originalName: 'XIAOMI 13C LCD',
      unitPrice: 40,
      aiNeedsReview: false
    },
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Dubai VX',
    'air',
    BULK_AUTO_DETECT_CATEGORY
  );
  assert.equal(redmiMatch.matchedPart?.id, 'DX-000405');

  // Ambiguous GX vs JH when invoice omits tier -> Possible Match requiring confirmation (NOT auto-selected!)
  const ambMatch = matchExtractedLineToCatalog(
    {
      lineId: 'l-amb',
      rowIndex: 4,
      sourceFileIndex: 0,
      sourceFileName: 'inv.png',
      originalName: 'LCD IPHONE 14 PRO MAX',
      unitPrice: 120,
      aiNeedsReview: false
    },
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Dubai VX',
    'air',
    BULK_AUTO_DETECT_CATEGORY
  );
  assert.equal(ambMatch.matchConfidence, 'possible');
  assert.equal(ambMatch.matchedPart, null);
  assert.equal(ambMatch.matchCandidates.length >= 2, true);

  // Category Default Scoping: Concrete Category Default ('SAMSUNG / LCD') restricts matches unless expanded
  const scopedOut = matchExtractedLineToCatalog(
    ippLine,
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Dubai VX',
    'air',
    'SAMSUNG / LCD',
    false
  );
  assert.equal(scopedOut.matchedPart, null);
  assert.equal(scopedOut.matchConfidence, 'new');

  // Expanded search recovers iPhone match even when Category Default is fixed
  const expanded = matchExtractedLineToCatalog(
    ippLine,
    najiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    'Dubai VX',
    'air',
    'SAMSUNG / LCD',
    true
  );
  assert.equal(expanded.matchedPart?.id, 'DX-000403');

  // Manual searchable NAJI catalog autocomplete for '14 PRO MAX' returns GX, JH & 13 PRO MAX variants
  const autoResults = searchNajiCatalogAutocomplete('14 PRO MAX', najiCatalog, '', true, 10);
  const autoNames = new Set(autoResults.map((p) => p.name));
  assert.equal(autoNames.has('LCD IPHONE X14 PRO MAX GX'), true);
  assert.equal(autoNames.has('LCD IPHONE X14 PRO MAX JH'), true);
});

test('AI Invoice Scanner Import: enforces AED/RMB columns, protects scanned prices from Bulk Price Settings, preserves drafts & 48-row batches', () => {
  const existingDraft = [
    createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'ALREADY IN DRAFT LCD' })
  ];

  const lines: ExtractedInvoiceLine[] = [
    {
      lineId: 'r1',
      rowIndex: 1,
      sourceFileIndex: 0,
      sourceFileName: 'dubai.jpg',
      originalName: 'IPHONE 13 PRO MAX OLED',
      unitPrice: 180,
      aiNeedsReview: false
    },
    {
      // Possible match / ambiguous -> must start UNSELECTED until user confirms
      lineId: 'r2',
      rowIndex: 2,
      sourceFileIndex: 0,
      sourceFileName: 'dubai.jpg',
      originalName: 'LCD BRANDNEW UNLISTED MODEL X1',
      unitPrice: 55,
      aiNeedsReview: false
    },
    {
      // Missing unit price -> Needs Review & UNSELECTED
      lineId: 'r3',
      rowIndex: 3,
      sourceFileIndex: 0,
      sourceFileName: 'dubai.jpg',
      originalName: 'BLURRY ROW LCD',
      unitPrice: null,
      aiNeedsReview: true,
      uncertainReason: 'Unreadable unit price'
    }
  ];

  const reviewed = buildReviewedInvoiceRows(
    lines,
    EXISTING_CATALOG,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    existingDraft,
    { ...TEST_DEFAULTS, category: 'IPhone / LCD' },
    false
  );

  assert.equal(reviewed.rows[0].status, 'exact');
  assert.equal(reviewed.rows[0].selected, true);
  assert.equal(reviewed.rows[2].status, 'needs_review');
  assert.equal(reviewed.rows[2].selected, false);

  // Import with AED selected -> populates Dirham, Origin Dubai, locks overrides.d = true
  const { importedRows: aedImported } = buildBulkDraftRowsFromInvoice(
    reviewed.rows,
    'AED',
    TEST_DEFAULTS,
    TEST_CTX,
    existingDraft
  );
  assert.equal(aedImported.length >= 1, true);
  assert.equal(aedImported[0].origin, 'Dubai');
  assert.equal(aedImported[0].dInput, '180');
  assert.equal(aedImported[0].yuanInput, '');
  assert.equal(aedImported[0].overrides?.d, true);
  assert.equal(Number(aedImported[0].usdInput), calculatePricing(180, 0.65, 7.23).costUsd);

  // Bulk Price Settings Default Dirham=999 MUST NOT overwrite scanned invoice price unless user confirms overwrite!
  const conflictCount = countBulkPriceManualConflicts(
    aedImported,
    { defaultDirham: '999', defaultYuan: '', defaultSales: '', autoApplyToNewRows: true },
    { mode: 'all' }
  );
  assert.equal(conflictCount, aedImported.length);

  // Import 48 RMB products -> populates Yuan, Origin China, locks overrides.yuan = true, 48 unique IDs
  const batch48: ExtractedInvoiceLine[] = Array.from({ length: 48 }, (_, i) => ({
    lineId: `b48-${i}`,
    rowIndex: i + 1,
    sourceFileIndex: 0,
    sourceFileName: 'cn_batch.png',
    originalName: `LCD INFINIX SMART ${200 + i} OLED`,
    unitPrice: 18 + i * 0.5,
    aiNeedsReview: false
  }));
  const chinaDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: 'Infinix / LCD',
    origin: 'China',
    shippingMethod: 'sea'
  };
  const rev48 = buildReviewedInvoiceRows(
    batch48,
    EXISTING_CATALOG,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    existingDraft,
    chinaDefaults
  );
  assert.equal(rev48.summary.totalExtracted, 48);

  const { importedRows: rmb48 } = buildBulkDraftRowsFromInvoice(
    rev48.rows,
    'RMB',
    chinaDefaults,
    TEST_CTX,
    existingDraft
  );
  assert.equal(rmb48.length, 48);
  assert.equal(rmb48[0].origin, 'China');
  assert.equal(rmb48[0].yuanInput, '18');
  assert.equal(rmb48[0].dInput, '');
  assert.equal(rmb48[0].overrides?.yuan, true);

  const eval48 = evaluateBulkRows(rmb48, EXISTING_CATALOG, ARCHIVED_CATALOG, chinaDefaults, 7.23);
  assert.equal(eval48.summary.nonEmptyProducts, 48);
  assert.equal(eval48.summary.readyToSaveCount, 48);
  assert.equal(eval48.summary.hasBlockers, false);
  assert.equal(new Set(eval48.evaluated.map((e) => e.resolvedId)).size, 48);
});

test('Fill NAJI Sales: exact fill, different supplier suggestion, variant isolation, manual protection, no USD+ fallback & loss warning', () => {
  const najiCatalog: SparePartItem[] = [
    {
      id: 'DX-000501',
      name: 'INFINIX SMART 9 / X6720',
      cat: 'Infinix / LCD',
      d: 15,
      usd: 4.74,
      yuan: 0,
      salesPrice: 5.3,
      salesPriceD: 19.45,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000502',
      name: 'LCD SAM A12 INCELL',
      cat: 'SAMSUNG / LCD',
      d: 25,
      usd: 7.46,
      yuan: 0,
      salesPrice: 9.5,
      salesPriceD: 35,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000503',
      name: 'LCD SAM A12 OLED',
      cat: 'SAMSUNG / LCD',
      d: 60,
      usd: 17,
      yuan: 0,
      salesPrice: 22.0,
      salesPriceD: 80,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000504',
      name: 'LCD REDMI 13C',
      cat: 'REDMI / LCD',
      d: 0,
      yuan: 30,
      usd: 4.35,
      salesPrice: 6.25,
      salesPriceD: 23,
      expense: 0.2,
      companyName: 'Naji Hassan',
      shippingMethod: 'sea',
      origin: 'China',
      isCustom: true
    },
    {
      id: 'DX-000505',
      name: 'ZERO PRICE PART',
      cat: 'Infinix / LCD',
      d: 10,
      usd: 3.37,
      yuan: 0,
      salesPrice: 0,
      salesPriceD: 0,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    }
  ];

  // Row 1: Exact composite match (INFINIX SMART 9 / X6720 under Dubai VX Air) with HIGHER new Dirham cost ($5.70 USD+) -> fills $5.30 AND triggers Loss -$0.40 warning!
  let rowLossExact = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'INFINIX SMART 9 / X6720',
    cat: 'Infinix / LCD',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  rowLossExact = recalculateBulkRowFields(rowLossExact, 'd', '18.53', TEST_CTX); // 18.53/3.67 + 0.65 = $5.70 (also auto-copied to salesPriceInput initially while salesPriceManual=false)

  // Row 2: Variant check - A12 OLED entered for Dubai VX Air must NEVER pull INCELL ($9.50) and must match OLED ($22.00)
  let rowVariantOled = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'LCD SAM A12 OLED',
    cat: 'SAMSUNG / LCD',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  rowVariantOled = recalculateBulkRowFields(rowVariantOled, 'd', '62', TEST_CTX);

  // Row 3: Different Company/Shipment ('LCD REDMI 13C' saved under Naji Hassan Sea at $6.25, draft is Dubai VX Air) -> Needs Confirmation suggestion (NOT silent fill!)
  let rowOtherCompany = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'LCD REDMI 13C',
    cat: 'REDMI / LCD',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  rowOtherCompany = recalculateBulkRowFields(rowOtherCompany, 'd', '15', TEST_CTX);

  // Row 4: Brand new / zero-price product -> No Previous Sales Price; auto-copied USD+ cost placeholder MUST be cleared (NEVER left as Sales $)
  let rowBrandNew = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'BRAND NEW TECNO SPARK 30',
    cat: 'TECNO /  LCD',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  rowBrandNew = recalculateBulkRowFields(rowBrandNew, 'd', '20', TEST_CTX);
  assert.ok(parseFloat(rowBrandNew.salesPriceInput) > 0); // had auto-copied USD+ placeholder before fill

  // Row 5: Manually edited Sales Price on exact catalog match -> protected unless overwriteManualSales is true
  let rowManualProtected = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'LCD SAM A12 INCELL',
    cat: 'SAMSUNG / LCD',
    companyName: 'Dubai VX',
    shippingMethod: 'air'
  });
  rowManualProtected = recalculateBulkRowFields(rowManualProtected, 'd', '25', TEST_CTX);
  rowManualProtected = {
    ...recalculateBulkRowFields(rowManualProtected, 'salesPrice', '14.00', TEST_CTX),
    overrides: { salesPrice: true }
  };

  // Row 6: Synced row -> completely untouched
  const rowSynced = createEmptyBulkDraftRow(TEST_DEFAULTS, {
    name: 'INFINIX SMART 9 / X6720',
    cat: 'Infinix / LCD',
    salesPriceInput: '99.00',
    syncState: 'synced_added'
  });

  const allDrafts = [rowLossExact, rowVariantOled, rowOtherCompany, rowBrandNew, rowManualProtected, rowSynced];

  // Conflict check detects 1 manually edited row (rowManualProtected)
  assert.equal(countManualSalesOverwriteConflicts(allDrafts, TEST_DEFAULTS, najiCatalog), 1);

  // Run Fill NAJI Sales preserving manual edits
  const preservedRun = applyFillNajiSalesToRows(allDrafts, TEST_DEFAULTS, najiCatalog, 7.23, {
    overwriteManualSales: false
  });

  // Row 1 filled $5.30, cost Dirham/USD+ untouched, Loss -$0.40 flagged without raising Sales $
  assert.equal(preservedRun.rows[0].salesPriceInput, '5.30');
  assert.equal(preservedRun.rows[0].dInput, '18.53');
  assert.equal(preservedRun.rows[0].usdInput, '5.7');
  assert.equal(preservedRun.feedbackByDraftId[rowLossExact.draftId].status, 'filled');
  const lossInfo = getRowLossWarning(Number(preservedRun.rows[0].usdInput), preservedRun.rows[0].salesPriceInput);
  assert.equal(lossInfo.isLoss, true);
  assert.equal(lossInfo.lossAmount, 0.4);

  // Subsequent cost edit (e.g., cargo/Dirham adjustment) MUST NOT overwrite restored NAJI Sales Price
  const afterCostEdit = recalculateBulkRowFields(preservedRun.rows[0], 'd', '22', TEST_CTX);
  assert.equal(afterCostEdit.salesPriceInput, '5.30');

  // Row 2 matched OLED ($22.00), NOT INCELL ($9.50)
  assert.equal(preservedRun.rows[1].salesPriceInput, '22.00');
  assert.equal(preservedRun.rows[1].dInput, '62');

  // Row 3 other company/shipment suggests $6.25 without blindly filling
  assert.equal(preservedRun.feedbackByDraftId[rowOtherCompany.draftId].status, 'needs_confirmation');
  assert.equal(preservedRun.feedbackByDraftId[rowOtherCompany.draftId].candidates[0].salesPrice, 6.25);
  assert.equal(preservedRun.rows[2].salesPriceInput, '');

  // Row 4 completely new -> no_previous_price and USD+ placeholder NEVER substituted into Sales $
  assert.equal(preservedRun.feedbackByDraftId[rowBrandNew.draftId].status, 'no_previous_price');
  assert.equal(preservedRun.rows[3].salesPriceInput, '');
  assert.equal(preservedRun.rows[3].dInput, '20');

  // Row 5 manual Sales $14.00 preserved
  assert.equal(preservedRun.rows[4].salesPriceInput, '14.00');
  assert.equal(preservedRun.feedbackByDraftId[rowManualProtected.draftId].status, 'manual_preserved');

  // Row 6 synced row untouched
  assert.equal(preservedRun.rows[5].salesPriceInput, '99.00');

  // Verify completion summary counts
  assert.deepEqual(preservedRun.summary, {
    filledCount: 2,
    manualPreservedCount: 1,
    noPreviousPriceCount: 1,
    needsConfirmationCount: 1,
    lossWarningCount: 1
  });

  // Explicit overwrite mode updates manual Sales Price to catalog's $9.50
  const overwriteRun = applyFillNajiSalesToRows(allDrafts, TEST_DEFAULTS, najiCatalog, 7.23, {
    overwriteManualSales: true
  });
  assert.equal(overwriteRun.rows[4].salesPriceInput, '9.50');
  assert.equal(overwriteRun.summary.filledCount, 3);
  assert.equal(overwriteRun.summary.manualPreservedCount, 0);

  // Zero-price existing catalog record also reports no_previous_price
  const zeroMatch = matchDraftRowForNajiSales(
    createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'ZERO PRICE PART', cat: 'Infinix / LCD' }),
    TEST_DEFAULTS,
    najiCatalog
  );
  assert.equal(zeroMatch.status, 'no_previous_price');

  // Variant conflict guard: 'LCD SAM A12 WF' must NOT match 'LCD SAM A12 NF'
  const nfOnlyCatalog: SparePartItem[] = [
    { ...najiCatalog[1], id: 'DX-NF', name: 'LCD SAM A12 NF', salesPrice: 11 }
  ];
  const wfMatch = matchDraftRowForNajiSales(
    createEmptyBulkDraftRow(TEST_DEFAULTS, { name: 'LCD SAM A12 WF', cat: 'SAMSUNG / LCD' }),
    TEST_DEFAULTS,
    nfOnlyCatalog
  );
  assert.equal(wfMatch.status, 'no_previous_price');
});

test('Invoice Scanner Company Column: inherits batch default, shows catalog reference without replacing, supports per-row changes & preserves company SKU rules on import', () => {
  const catalog: SparePartItem[] = [
    {
      id: 'DX-000601',
      name: 'IPHONE 13 PRO MAX OLED',
      cat: 'IPhone / LCD',
      d: 180,
      usd: 49.7,
      yuan: 0,
      salesPrice: 60,
      salesPriceD: 220,
      expense: 0.65,
      companyName: 'Naji Hassan', // Differs from batch company 'Dubai VX'
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000602',
      name: 'LCD SAM A12 INCELL',
      cat: 'SAMSUNG / LCD',
      d: 25,
      usd: 7.46,
      yuan: 0,
      salesPrice: 11,
      salesPriceD: 40,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    }
  ];

  const batchDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Dubai VX',
    category: BULK_AUTO_DETECT_CATEGORY,
    origin: 'Dubai',
    shippingMethod: 'air'
  };

  const lines: ExtractedInvoiceLine[] = [
    {
      lineId: 'comp-1',
      rowIndex: 1,
      sourceFileIndex: 0,
      sourceFileName: 'inv.jpg',
      originalName: 'IPHONE 13 PRO MAX OLED',
      unitPrice: 175,
      aiNeedsReview: false
    },
    {
      // Same product name on second row — initially duplicates row 1 until its Company is changed individually
      lineId: 'comp-2',
      rowIndex: 2,
      sourceFileIndex: 0,
      sourceFileName: 'inv.jpg',
      originalName: 'IPHONE 13 PRO MAX OLED',
      unitPrice: 178,
      aiNeedsReview: false
    }
  ];

  const initialReview = buildReviewedInvoiceRows(
    lines,
    catalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    [],
    batchDefaults
  );

  // Inherited selected batch company 'Dubai VX' WITHOUT auto-replacing with catalog item's 'Naji Hassan'
  assert.equal(initialReview.rows[0].companyName, 'Dubai VX');
  assert.equal(initialReview.rows[0].matchedPart?.companyName, 'Naji Hassan');
  assert.ok(initialReview.rows[0].differentCompanyOrShipmentNotice);
  assert.equal(initialReview.rows[1].companyName, 'Dubai VX');
  assert.equal(initialReview.rows[0].isDuplicateDraft, true);
  assert.equal(initialReview.rows[1].isDuplicateDraft, true);

  // User changes ONLY row 2's Company individually to 'Naji Hassan'
  const editedRows = initialReview.rows.map((r, idx) =>
    idx === 1 ? { ...r, companyName: 'Naji Hassan' } : r
  );
  const reEvaluated = evaluateReviewedInvoiceRows(
    editedRows,
    [],
    batchDefaults.companyName,
    batchDefaults.shippingMethod
  );

  // Separate Companies now make them distinct SKUs (no false duplicate!), and row 2's notice clears since it matches catalog's 'Naji Hassan' Air
  assert.equal(reEvaluated.rows[0].companyName, 'Dubai VX');
  assert.equal(reEvaluated.rows[1].companyName, 'Naji Hassan');
  assert.equal(reEvaluated.rows[0].isDuplicateDraft, false);
  assert.equal(reEvaluated.rows[1].isDuplicateDraft, false);
  assert.ok(reEvaluated.rows[0].differentCompanyOrShipmentNotice);
  assert.equal(reEvaluated.rows[1].differentCompanyOrShipmentNotice, null);

  // Confirm & Import transfers each row's selected company & locks manual company override only on edited row 2
  const { importedRows, skippedCount } = buildBulkDraftRowsFromInvoice(
    reEvaluated.rows,
    'AED',
    batchDefaults,
    TEST_CTX,
    []
  );
  assert.equal(skippedCount, 0);
  assert.equal(importedRows.length, 2);
  assert.equal(importedRows[0].companyName, 'Dubai VX');
  assert.equal(importedRows[0].overrides?.companyName, false);
  assert.equal(importedRows[1].companyName, 'Naji Hassan');
  assert.equal(importedRows[1].overrides?.companyName, true);

  // Bulk evaluator preserves company-specific SKU rules: Row 1 is a New SKU (DX-...), Row 2 updates DX-000601 under Naji Hassan!
  const bulkEval = evaluateBulkRows(importedRows, catalog, ARCHIVED_CATALOG, batchDefaults, 7.23);
  assert.equal(bulkEval.evaluated[0].effectiveIntent, 'add');
  assert.notEqual(bulkEval.evaluated[0].resolvedId, 'DX-000601');
  assert.equal(bulkEval.evaluated[1].effectiveIntent, 'update');
  assert.equal(bulkEval.evaluated[1].resolvedId, 'DX-000601');
});

test('Invoice Scanner USD Currency: maps supplier USD + cargo into landed USD+ without AED/RMB conversion and preserves shipping recalculation', () => {
  const catalog: SparePartItem[] = [
    {
      id: 'DX-000701',
      name: 'IPHONE 13 PRO MAX OLED',
      cat: 'IPhone / LCD',
      d: 0,
      usd: 52.65,
      yuan: 0,
      salesPrice: 68,
      salesPriceD: 249.56,
      expense: 0.65,
      companyName: 'Naji Hassan',
      shippingMethod: 'air',
      origin: 'China',
      isCustom: true
    }
  ];

  const batchDefaults: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: BULK_AUTO_DETECT_CATEGORY,
    origin: 'China',
    shippingMethod: 'air'
  };

  const reviewed = buildReviewedInvoiceRows(
    [
      {
        lineId: 'usd-1',
        rowIndex: 1,
        sourceFileIndex: 0,
        sourceFileName: 'usd_invoice.pdf',
        originalName: 'IPHONE 13 PRO MAX OLED',
        unitPrice: 48.5,
        aiNeedsReview: false
      },
      {
        lineId: 'usd-2',
        rowIndex: 2,
        sourceFileIndex: 0,
        sourceFileName: 'usd_invoice.pdf',
        originalName: 'LCD TECNO SPARK 20 PRO',
        unitPrice: 12.25,
        aiNeedsReview: false
      }
    ],
    catalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    [],
    batchDefaults
  );

  assert.equal(reviewed.rows[0].status, 'exact');
  assert.equal(reviewed.rows[0].skuId, 'DX-000701');
  assert.equal(reviewed.rows[0].companyName, 'Naji Hassan');

  const { importedRows, skippedCount } = buildBulkDraftRowsFromInvoice(
    reviewed.rows,
    'USD',
    batchDefaults,
    TEST_CTX,
    []
  );

  assert.equal(skippedCount, 0);
  assert.equal(importedRows.length, 2);

  // Row 1: Supplier USD $48.50 + Air cargo $0.65 = $49.15 landed USD+, no AED/RMB conversion
  assert.equal(importedRows[0].dInput, '');
  assert.equal(importedRows[0].yuanInput, '');
  assert.equal(importedRows[0].expenseInput, '0.65');
  assert.equal(Number(importedRows[0].usdInput), 49.15);
  assert.equal(importedRows[0].overrides?.usd, true);
  assert.equal(importedRows[0].overrides?.d, false);
  assert.equal(importedRows[0].overrides?.yuan, false);
  // Preserves existing NAJI salesPrice ($68)
  assert.equal(importedRows[0].salesPriceInput, '68');
  assert.equal(importedRows[0].salesPriceManual, true);
  assert.equal(importedRows[0].najiSalesRestored, true);
  assert.equal(importedRows[0].overrides?.salesPrice, true);

  // Row 2: New product $12.25 USD + $0.65 Air cargo = $12.90 landed USD+
  assert.equal(importedRows[1].dInput, '');
  assert.equal(importedRows[1].yuanInput, '');
  assert.equal(Number(importedRows[1].usdInput), 12.9);
  assert.equal(importedRows[1].overrides?.usd, true);

  // Switching row 1 shipping method Air ($0.65) -> Sea ($0.20) adjusts landed USD+ cleanly: 49.15 - 0.65 + 0.20 = 48.70
  const seaUpdated = recalculateBulkRowFields(importedRows[0], 'shipping', 'sea', TEST_CTX);
  assert.equal(seaUpdated.shippingMethod, 'sea');
  assert.equal(Number(seaUpdated.usdInput), 48.7);
  assert.equal(seaUpdated.dInput, '');
  assert.equal(seaUpdated.yuanInput, '');

  // Bulk Price Settings Default Yuan=100 MUST NOT overwrite scanned USD invoice price unless user confirms overwrite!
  const usdConflict = countBulkPriceManualConflicts(
    importedRows,
    { defaultDirham: '', defaultYuan: '100', defaultSales: '', autoApplyToNewRows: false },
    { mode: 'all' }
  );
  assert.equal(usdConflict, 2);
});

test('Invoice Scanner NAJI Matching: prioritizes batch Company + Shipment, marks ambiguous variants as Needs Review, supports editable SKU ID & loss warnings', () => {
  const multiCatalog: SparePartItem[] = [
    {
      id: 'DX-000100',
      name: 'IPHONE 13 PRO MAX OLED',
      cat: 'IPhone / LCD',
      d: 185,
      usd: 51.06,
      yuan: 0,
      salesPrice: 62,
      salesPriceD: 227.54,
      expense: 0.65,
      companyName: 'Dubai VX',
      shippingMethod: 'air',
      origin: 'Dubai',
      isCustom: true
    },
    {
      id: 'DX-000601',
      name: 'IPHONE 13 PRO MAX OLED',
      cat: 'IPhone / LCD',
      d: 0,
      usd: 49.2,
      yuan: 354.27,
      salesPrice: 54,
      salesPriceD: 198.18,
      expense: 0.2,
      companyName: 'Naji Hassan',
      shippingMethod: 'sea',
      origin: 'China',
      isCustom: true
    },
    {
      id: 'DX-000801',
      name: 'LCD IPHONE X14 PRO MAX GX',
      cat: 'IPhone / LCD',
      d: 150,
      usd: 41.5,
      yuan: 0,
      salesPrice: 50,
      salesPriceD: 183.5,
      expense: 0.65,
      companyName: 'Naji Hassan',
      shippingMethod: 'sea',
      origin: 'China',
      isCustom: true
    },
    {
      id: 'DX-000802',
      name: 'LCD IPHONE X14 PRO MAX JH',
      cat: 'IPhone / LCD',
      d: 140,
      usd: 38.77,
      yuan: 0,
      salesPrice: 46,
      salesPriceD: 168.82,
      expense: 0.65,
      companyName: 'Naji Hassan',
      shippingMethod: 'sea',
      origin: 'China',
      isCustom: true
    }
  ];

  const batchNajiSea: BulkBatchDefaults = {
    ...TEST_DEFAULTS,
    companyName: 'Naji Hassan',
    category: BULK_AUTO_DETECT_CATEGORY,
    origin: 'China',
    shippingMethod: 'sea'
  };

  // Same name exists for Dubai VX (Air) & Naji Hassan (Sea) -> prioritizes Naji Hassan (Sea) DX-000601!
  const reviewed = buildReviewedInvoiceRows(
    [
      {
        lineId: 'prio-1',
        rowIndex: 1,
        sourceFileIndex: 0,
        sourceFileName: 'inv.png',
        originalName: 'IPHONE 13 PRO MAX OLED',
        unitPrice: 55, // Higher USD cost than old $54 Sales price -> preserved $54 triggers loss warning!
        aiNeedsReview: false
      },
      {
        lineId: 'amb-gx-jh',
        rowIndex: 2,
        sourceFileIndex: 0,
        sourceFileName: 'inv.png',
        originalName: 'LCD IPHONE 14 PRO MAX',
        unitPrice: 40,
        aiNeedsReview: false
      },
      {
        lineId: 'new-custom-id',
        rowIndex: 3,
        sourceFileIndex: 0,
        sourceFileName: 'inv.png',
        originalName: 'LCD IPHONE X16 PRO MAX OLED',
        unitPrice: 75,
        aiNeedsReview: false
      }
    ],
    multiCatalog,
    AUTHENTIC_GOOGLE_SHEET_CATEGORIES,
    [],
    batchNajiSea
  );

  // Row 1 matched Naji Hassan Sea (DX-000601) rather than Dubai VX Air (DX-000100)
  assert.equal(reviewed.rows[0].status, 'exact');
  assert.equal(reviewed.rows[0].matchedPart?.id, 'DX-000601');
  assert.equal(reviewed.rows[0].skuId, 'DX-000601');
  assert.equal(reviewed.rows[0].selected, true);

  // Row 2 has ambiguous GX vs JH -> explicitly marked 'needs_review' & left UNSELECTED (never forces a guess)
  assert.equal(reviewed.rows[1].matchConfidence, 'possible');
  assert.equal(reviewed.rows[1].status, 'needs_review');
  assert.equal(reviewed.rows[1].selected, false);
  assert.equal(reviewed.rows[1].skuId, '');
  assert.ok(reviewed.rows[1].reviewReasons.some((msg) => msg.includes('Ambiguous')));

  // User confirms GX candidate for Row 2 and enters a custom SKU ID on new Row 3
  const userConfirmedRows = reviewed.rows.map((r, idx) => {
    if (idx === 1) {
      return {
        ...r,
        selected: true,
        editedName: multiCatalog[2].name,
        matchedPart: multiCatalog[2],
        matchConfidence: 'exact' as const,
        confirmedByUser: true,
        cat: multiCatalog[2].cat,
        skuId: 'DX-000801'
      };
    }
    if (idx === 2) {
      return {
        ...r,
        skuId: 'DX-CUSTOM-901',
        idManuallyEdited: true
      };
    }
    return r;
  });

  const reEval = evaluateReviewedInvoiceRows(
    userConfirmedRows,
    [],
    batchNajiSea.companyName,
    batchNajiSea.shippingMethod
  );
  assert.equal(reEval.rows[1].status, 'exact');
  assert.equal(reEval.rows[1].skuId, 'DX-000801');
  assert.equal(reEval.rows[2].status, 'new');
  assert.equal(reEval.rows[2].skuId, 'DX-CUSTOM-901');

  const { importedRows } = buildBulkDraftRowsFromInvoice(
    reEval.rows,
    'USD',
    batchNajiSea,
    TEST_CTX,
    []
  );
  assert.equal(importedRows.length, 3);

  // Row 1 preserves DX-000601's Sales Price ($54), while new landed cost $55.20 > $54 triggers loss warning!
  assert.equal(importedRows[0].salesPriceInput, '54');
  assert.equal(Number(importedRows[0].usdInput), 55.2);
  assert.equal(getRowLossWarning(Number(importedRows[0].usdInput), importedRows[0].salesPriceInput).isLoss, true);

  // Row 2 carries DX-000801's preserved Sales Price ($50)
  assert.equal(importedRows[1].salesPriceInput, '50');
  assert.equal(getRowLossWarning(Number(importedRows[1].usdInput), importedRows[1].salesPriceInput).isLoss, false);

  // Row 3 carries manually edited SKU ID DX-CUSTOM-901 into Bulk Product Entry
  assert.equal(importedRows[2].skuId, 'DX-CUSTOM-901');
  assert.equal(importedRows[2].idManuallyEdited, true);

  const evalBulk = evaluateBulkRows(importedRows, multiCatalog, ARCHIVED_CATALOG, batchNajiSea, 7.23);
  assert.equal(evalBulk.evaluated[0].resolvedId, 'DX-000601');
  assert.equal(evalBulk.evaluated[0].effectiveIntent, 'update');
  assert.equal(evalBulk.evaluated[1].resolvedId, 'DX-000801');
  assert.equal(evalBulk.evaluated[1].effectiveIntent, 'update');
  assert.equal(evalBulk.evaluated[2].resolvedId, 'DX-CUSTOM-901');
  assert.equal(evalBulk.evaluated[2].effectiveIntent, 'add');
});

test('Invoice Scanner Rate-Limit Handling: Retry-After priority, exponential backoff with jitter (max 3 attempts) & distinct error classification', () => {
  assert.equal(MAX_INVOICE_SCAN_RETRIES, 3);

  // Respects server Retry-After header/seconds directly when present
  const delayRetryAfter = computeRateLimitRetryDelayMs(0, 9, () => 0.5);
  assert.ok(delayRetryAfter >= 9000 && delayRetryAfter <= 9350);

  // Exponential backoff with jitter when Retry-After is absent: attempt 0 -> ~2s, 1 -> ~4s, 2 -> ~8s
  assert.equal(computeRateLimitRetryDelayMs(0, null, () => 0), 2000);
  assert.equal(computeRateLimitRetryDelayMs(0, null, () => 1), 2600);
  assert.equal(computeRateLimitRetryDelayMs(1, null, () => 0), 4000);
  assert.equal(computeRateLimitRetryDelayMs(1, null, () => 0.5), 4600);
  assert.equal(computeRateLimitRetryDelayMs(2, null, () => 0), 8000);
  assert.equal(computeRateLimitRetryDelayMs(2, null, () => 1), 10400);

  // Temporary 429 rate limit -> retryable with parsed Retry-After
  const tempRate = classifyClientScanResponseError(
    429,
    { errorCode: 'GEMINI_RATE_LIMITED', message: 'Gemini AI is temporarily busy (rate limit reached).' },
    '6'
  );
  assert.equal(tempRate.kind, 'rate_limit');
  assert.equal(tempRate.retryable, true);
  assert.equal(tempRate.retryAfterSeconds, 6);

  // Exhausted quota -> NOT retryable (stops immediately instead of retrying endlessly)
  const quotaOut = classifyClientScanResponseError(
    429,
    { errorCode: 'GEMINI_QUOTA_EXHAUSTED', message: 'Quota exhausted.', retryable: false },
    null
  );
  assert.equal(quotaOut.kind, 'quota_exhausted');
  assert.equal(quotaOut.retryable, false);

  // Invalid API key -> auth_error, NOT retryable
  const authFail = classifyClientScanResponseError(
    403,
    { errorCode: 'GEMINI_AUTH_ERROR', message: 'Invalid API key.' },
    null
  );
  assert.equal(authFail.kind, 'auth_error');
  assert.equal(authFail.retryable, false);

  // Network error -> network_error, retryable
  const netFail = classifyClientScanResponseError(
    503,
    { errorCode: 'GEMINI_NETWORK_ERROR', message: 'Temporary network error.' },
    null
  );
  assert.equal(netFail.kind, 'network_error');
  assert.equal(netFail.retryable, true);

  // Extraction/parse failure -> extraction_error, NOT retryable
  const parseFail = classifyClientScanResponseError(
    502,
    { errorCode: 'INVOICE_PARSE_ERROR', message: 'Could not read lines.' },
    null
  );
  assert.equal(parseFail.kind, 'extraction_error');
  assert.equal(parseFail.retryable, false);
});







