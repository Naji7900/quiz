import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePricing, type SparePartItem, type RegisteredCompany } from '../src/data/initialData';
import {
  createEmptyBulkDraftRow,
  recalculateBulkRowFields,
  applyBatchDefaultsToRows,
  hasRowManualOverrides,
  searchCatalogSuggestions,
  applyExistingSuggestionToRow,
  evaluateBulkRows,
  buildPartFromEvaluatedRow,
  parseBulkPasteText,
  type BulkBatchDefaults,
  type BulkPricingContext,
  type BulkDraftRow
} from '../src/utils/bulkProductEngine';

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
