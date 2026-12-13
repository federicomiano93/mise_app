// MISE 2 ONLY (14 Nov 2026, «tutti i prodotti delle fatture in Mise»): the invoice import brings in EVERY product, each with its
// item kind — the `everyKind` options of build-import.ts, selection.ts and invoice-import-model.ts's plan. The paired specs run the
// original's behaviour (no option) against both files; this one runs the port alone, with the options, through the whole chain:
// invented invoices → build → selection → plan → writes. Invented invoices only (testing/invoice-builders.ts), never real ones.

import { describe, expect, test } from 'vitest';
import { CHECK_REASONS, ingredientWrites, parseImportFile, planIngredients } from '../invoice-import-model';
import type { FileIngredient } from '../invoice-import-model';
import { selectImport, decisionId, supplierDecisionKey } from './selection';
import { legacyNormaliseName } from './lot-text';
import { computeDocument, params } from './pricing';
import { ported } from './testing/implementations';
import { makeCase } from './testing/invoice-builders';
import type { LineSpec } from './testing/invoice-builders';
import type { ImportResult } from './build-import';
import { changesFromPoints } from '../price-changes-model';
import { applyDecisions, bucketOf, importTotals, needsConfirmation, planPriceChanges, priceChange, replanRow, rowToWrite } from '../invoice-import-plan';

const SUPPLIER = 'IT00000000001';
const FLOUR: LineSpec = { desc: 'FARINA TIPO 00 SACCO KG 25', code: 'F00', qty: 25, unit: 'KG', total: 14.25 };
const FILM: LineSpec = { desc: 'PELLICOLA ALIMENTARE ROTOLO', code: 'PEL', qty: 3, unit: 'KG', total: 15 };
const WATER: LineSpec = { desc: 'ACQUA SABRINELLA NAT 1/2X12', code: 'AQ', qty: 10, unit: 'CT', total: 30 };
const SOAP: LineSpec = { desc: 'DETERSIVO PAVIMENTI', code: 'DT', qty: 4, unit: 'PZ', total: 12 };
const COLA: LineSpec = { desc: 'COCA COLA ZERO', code: 'CZ', qty: 24, unit: 'PZ', total: 12 };
// Packaging counted in pieces, with no weight anywhere on the line (15 Nov 2026: priced per piece like resale and other).
const TRAYS: LineSpec = { desc: 'VASCHETTE ALLUMINIO', code: 'VA', qty: 200, unit: 'PZ', total: 30 };
const key = (code: string): string => `${SUPPLIER}|code:${code}`;

function built(lines: readonly LineSpec[], everyKind = true): ImportResult {
  const c = makeCase(ported.caseImpl);
  c.add(lines);
  return c.build(everyKind ? { everyKind: true } : {});
}

const fileOf = (result: ImportResult): FileIngredient[] => {
  const parsed = parseImportFile(JSON.stringify(result.importFile));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.file.ingredients;
};

describe('build-import with everyKind', () => {
  test('one line of each kind: four products in the file, each with its kind', () => {
    const result = built([FLOUR, FILM, WATER, SOAP]);
    const kinds = Object.fromEntries(result.importFile.ingredients.map(i => [i.key, i.kind]));
    expect(kinds).toStrictEqual({ [key('F00')]: 'ingredient', [key('PEL')]: 'packaging', [key('AQ')]: 'resale', [key('DT')]: 'other' });
    for (const row of result.products) {
      expect(row.inImport, row.key).toBe(true);
      expect(row.leftOutReason, row.key).toBe('');
    }
  });

  test('«ACQUA … 1/2X12» is priced per litre: ten cases of twelve half-litre bottles for 30.00 is 0.50 a litre', () => {
    const water = built([WATER]).importFile.ingredients[0];
    expect(water).toMatchObject({ kind: 'resale', priceUnit: 'l', weight: '0.5 l', packCount: 12 });
    expect(water?.prices.map(p => p.pricePerUnit)).toStrictEqual([0.5]);
  });

  test('resale and other with no weight on the invoice are priced per piece, with no piece weight', () => {
    const file = built([SOAP, COLA]).importFile.ingredients;
    expect(file.find(i => i.key === key('DT'))).toMatchObject({ kind: 'other', priceUnit: 'pcs', unitWeightKg: null });
    expect(file.find(i => i.key === key('DT'))?.prices.map(p => p.pricePerUnit)).toStrictEqual([3]);
    expect(file.find(i => i.key === key('CZ'))).toMatchObject({ kind: 'resale', priceUnit: 'pcs', unitWeightKg: null });
    expect(file.find(i => i.key === key('CZ'))?.prices.map(p => p.pricePerUnit)).toStrictEqual([0.5]);
  });

  test('⚠️ packaging counted in pieces with no weight is priced per piece too, with no piece weight (15 Nov 2026)', () => {
    const result = built([TRAYS]);
    expect(result.products[0]).toMatchObject({ type: 'packaging', canImport: true, inImport: true, leftOutReason: '' });
    const trays = result.importFile.ingredients[0];
    expect(trays).toMatchObject({ key: key('VA'), kind: 'packaging', priceUnit: 'pcs', unitWeightKg: null });
    expect(trays?.prices.map(p => p.pricePerUnit)).toStrictEqual([0.15]);
  });

  test('food keeps today\'s rule: counted in pieces with no weight is still unreadable', () => {
    const result = built([{ desc: 'FARINA SPECIALE', code: 'FS', qty: 4, unit: 'PZ', total: 12 }]);
    expect(result.importFile.ingredients).toStrictEqual([]);
    expect(result.products[0]).toMatchObject({ type: 'ingrediente', canImport: false, unreadableReason: 'pieces-need-price-unit-and-weight' });
  });

  test('without the option the result is the original\'s: only the ingredient, no kind, the soap unreadable', () => {
    const result = built([FLOUR, FILM, WATER, SOAP], false);
    expect(result.importFile.ingredients.map(i => i.key)).toStrictEqual([key('F00')]);
    expect(result.importFile.ingredients[0]).not.toHaveProperty('kind');
    expect(result.products.find(r => r.key === key('DT'))).toMatchObject({ type: 'altro', canImport: false, leftOutReason: 'not-an-ingredient' });
  });
});

describe('selection with everyKind', () => {
  test('everything readable goes in, grouped and counted by kind; nothing is «not imported»', () => {
    const selection = selectImport(built([FLOUR, FILM, WATER, SOAP]), { everyKind: true });
    expect(selection.importFile.ingredients).toHaveLength(4);
    expect(selection.groups.notImported).toStrictEqual([]);
    expect(selection.counts.byKind).toStrictEqual({ ingredient: 1, packaging: 1, resale: 1, other: 1 });
    expect(selection.groups.byKind?.resale.map(item => item.key)).toStrictEqual([key('AQ')]);
    expect(selection.groups.byKind?.other[0]).toMatchObject({ key: key('DT'), kind: 'other' });
  });

  test('«skip this product» and «skip this supplier» still work; a stored «ingredient» means «import»', () => {
    const result = built([FLOUR, FILM, WATER, SOAP]);
    const skipSoap = selectImport(result, { everyKind: true, decisions: [{ id: decisionId(key('DT')), decision: 'skip' }] });
    expect(skipSoap.importFile.ingredients.map(i => i.key)).not.toContain(key('DT'));
    expect(skipSoap.groups.skippedByYou.map(item => item.key)).toStrictEqual([key('DT')]);
    expect(skipSoap.counts.byKind?.other).toBe(0);
    // Ticked «import again» on the first screen: back in.
    const again = selectImport(result, {
      everyKind: true, decisions: [{ id: decisionId(key('DT')), decision: 'skip' }], overrides: { [key('DT')]: 'ingredient' },
    });
    expect(again.importFile.ingredients.map(i => i.key)).toContain(key('DT'));

    const skipSupplier = selectImport(result, { everyKind: true, decisions: [{ id: decisionId(supplierDecisionKey(SUPPLIER)), decision: 'skip' }] });
    expect(skipSupplier.importFile.ingredients).toStrictEqual([]);

    const stored = selectImport(result, {
      everyKind: true,
      decisions: [{ id: decisionId(supplierDecisionKey(SUPPLIER)), decision: 'skip' }, { id: decisionId(key('AQ')), decision: 'ingredient' }],
    });
    // Fix of 15 Nov: for a NEW item the stored «ingredient» answer wins over the reader's guess (packaging here), in the file and the groups.
    expect(stored.importFile.ingredients.map(i => [i.key, i.kind])).toStrictEqual([[key('AQ'), 'ingredient']]);
  });

  test('⚠️ a remembered «import as an ingredient» makes the NEW item an ingredient, in the file and in the groups', () => {
    const result = built([FLOUR, FILM, WATER]);
    const selection = selectImport(result, { everyKind: true, decisions: [{ id: decisionId(key('PEL')), decision: 'ingredient' }] });
    const kinds = Object.fromEntries(selection.importFile.ingredients.map(i => [i.key, i.kind]));
    expect(kinds).toStrictEqual({ [key('F00')]: 'ingredient', [key('PEL')]: 'ingredient', [key('AQ')]: 'resale' });
    expect(selection.counts.byKind).toStrictEqual({ ingredient: 2, packaging: 0, resale: 1, other: 0 });
    expect(selection.groups.byKind?.ingredient.map(item => item.key).sort()).toStrictEqual([key('F00'), key('PEL')]);
    // Another product, no decision: unchanged.
    expect(selectImport(result, { everyKind: true }).importFile.ingredients.find(i => i.key === key('PEL'))?.kind).toBe('packaging');
  });
});

describe('the plan and the writes with every kind', () => {
  const SUPPLIER_ID = 's-cerere';
  const ctx = (ingredients: readonly Record<string, unknown>[] = []) => ({
    supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, ingredients, pricesById: {}, invoicePointIds: {}, everyKind: true,
  });
  const createdKinds = (file: FileIngredient[], context: ReturnType<typeof ctx>): (string | undefined)[] => {
    const rows = planIngredients(file, context);
    return rows.flatMap((row, index) => ingredientWrites(row, file[index], '2026-11-14T10:00:00.000Z', { language: 'it' }).flat())
      .filter(op => op.type === 'create-ingredient')
      .map(op => (op as { data: { kind?: string } }).data.kind);
  };

  test('⚠️ a file with one line of each kind ends with four NEW items with the right kinds', () => {
    const file = fileOf(built([FLOUR, FILM, WATER, SOAP]));
    expect(createdKinds(file, ctx()).sort()).toStrictEqual(['ingredient', 'other', 'packaging', 'resale']);
  });

  test('a per-piece packaging, resale or other entry with no weight is valid; an ingredient one is not', () => {
    const file = fileOf(built([SOAP, COLA, TRAYS]));
    expect(file.map(entry => entry.invalid)).toStrictEqual([undefined, undefined, undefined]);
    const raw = JSON.parse(JSON.stringify(built([SOAP]).importFile)) as { ingredients: Record<string, unknown>[] };
    raw.ingredients = raw.ingredients.map(entry => ({ ...entry, kind: undefined }));
    const parsed = parseImportFile(JSON.stringify(raw));
    expect(parsed.ok && parsed.file.ingredients[0]?.invalid).toBe('unit-weight-missing');
  });

  test('⚠️ an existing RESALE item matched by its article code is never turned into an ingredient', () => {
    // The same water, but this month's line no longer says it is a drink: the reader takes it for an ingredient.
    const result = built([{ ...WATER, desc: 'SABRINELLA NATURALE 1/2 LT X 12' }]);
    const file = fileOf(result);
    expect(file[0]?.kind).toBeUndefined();
    const existing = [{ id: 'w1', supplierId: SUPPLIER_ID, name: 'Acqua naturale', supplierCode: 'AQ', kind: 'resale' }];
    const rows = planIngredients(file, ctx(existing));
    expect(rows[0]).toMatchObject({ ingredientId: 'w1' });
    const ops = ingredientWrites(rows[0], file[0], '2026-11-14T10:00:00.000Z', { language: 'it' }).flat();
    expect(ops.some(op => op.type === 'create-ingredient')).toBe(false);
    expect(ops.every(op => !('kind' in (op.data as object)))).toBe(true);
  });

  test('⚠️ a packaging line with no weight becomes a NEW packaging item priced per piece, with no piece weight', () => {
    const file = fileOf(built([TRAYS]));
    const rows = planIngredients(file, ctx());
    const ops = ingredientWrites(rows[0], file[0], '2026-11-15T10:00:00.000Z', { language: 'it' }).flat();
    const created = ops.find(op => op.type === 'create-ingredient') as { data: Record<string, unknown> } | undefined;
    expect(created?.data).toMatchObject({ kind: 'packaging' });
    // The price in force: per piece, the piece weight null (the card's own shape); the history point names no weight at all.
    const current = ops.find(op => op.type === 'set-current-price') as { data: Record<string, unknown> } | undefined;
    expect(current?.data).toMatchObject({ priceUnit: 'pcs', pricePerUnit: 0.15, unitWeightKg: null });
    const points = ops.filter(op => op.type === 'add-price-point') as { data: Record<string, unknown> }[];
    expect(points).toHaveLength(1);
    expect(points[0]?.data).toMatchObject({ priceUnit: 'pcs', pricePerUnit: 0.15 });
    expect(points[0]?.data).not.toHaveProperty('unitWeightKg');
  });

  test('a packaging line finds the packaging item it already is (every kind is matched)', () => {
    const file = fileOf(built([FILM]));
    const existing = [{ id: 'p1', supplierId: SUPPLIER_ID, name: 'Pellicola', supplierCode: 'PEL', kind: 'packaging' }];
    expect(planIngredients(file, ctx(existing))[0]).toMatchObject({ ingredientId: 'p1' });
    // Without the option (the original) a packaging item is never a match: a new item would be proposed.
    expect(planIngredients(file, { ...ctx(existing), everyKind: false })[0]).not.toMatchObject({ ingredientId: 'p1' });
  });
});

// Code review of 15 Nov 2026: a product priced per piece with NO weight must keep being priced by the next invoices, and must
// never put that price on a FOOD item.
describe('per-piece prices with no weight, on the next invoices', () => {
  const SUPPLIER_ID = 's-cerere';
  const ctx = (ingredients: readonly Record<string, unknown>[], pricesById: Record<string, Record<string, unknown>> = {}) => ({
    supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, ingredients, pricesById, invoicePointIds: {}, everyKind: true,
  });
  const trays = (fields: Record<string, unknown> = {}) =>
    ({ id: 'p1', supplierId: SUPPLIER_ID, name: 'Vaschette', supplierCode: 'VA', kind: 'packaging', ...fields });
  const storedPrice = (fields: Record<string, unknown> = {}) =>
    ({ priceUnit: 'pcs', pricePerUnit: 0.14, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z', ...fields });

  test('⚠️ an item already priced per piece with no weight gets the newer price (never «a piece of another size»)', () => {
    const file = fileOf(built([TRAYS]));
    const row = planIngredients(file, ctx([trays()], { p1: storedPrice() }))[0];
    expect(row).toMatchObject({ ingredientId: 'p1', status: 'update-price', updateCurrent: true });
    expect(row).not.toHaveProperty('reason', 'piece-differs');
    const ops = ingredientWrites(row, file[0], '2026-11-15T10:00:00.000Z', { language: 'it' }).flat();
    expect(ops.find(op => op.type === 'set-current-price')?.data).toMatchObject({ priceUnit: 'pcs', pricePerUnit: 0.15, unitWeightKg: null });
  });

  test('a stored piece WITH a weight is still another piece: the new prices go to the history only', () => {
    const file = fileOf(built([TRAYS]));
    const row = planIngredients(file, ctx([trays()], { p1: storedPrice({ unitWeightKg: 0.02 }) }))[0];
    expect(row).toMatchObject({ ingredientId: 'p1', status: 'history-only', updateCurrent: false });
  });

  test.each([
    ['no kind', {}],
    ['kind «ingredient»', { kind: 'ingredient' }],
  ])('⚠️ never on a FOOD item (%s): matched by its code, the row is an error and nothing is written', (_label, fields) => {
    const file = fileOf(built([TRAYS]));
    const row = planIngredients(file, ctx([trays({ kind: undefined, ...fields })]))[0];
    expect(row).toMatchObject({ status: 'error', reason: 'unit-weight-missing' });
    expect(ingredientWrites(row, file[0], '2026-11-15T10:00:00.000Z', { language: 'it' }).flat()).toStrictEqual([]);
  });

  test('price changes: two per-piece prices with no weight are compared (Mise 2 option); a weighed and a weightless one never', () => {
    const point = (invoiceId: string, invoiceDate: string, pricePerUnit: number, unitWeightKg?: number) => ({
      invoiceId, line: 1, invoiceDate, pricePerUnit, priceUnit: 'pcs', ...(unitWeightKg ? { unitWeightKg } : {}),
    });
    const item = { id: 'p1', supplierId: SUPPLIER_ID, name: 'Vaschette' };
    const weightless = [point('A', '2026-10-01', 0.14), point('B', '2026-11-01', 0.17)];
    expect(changesFromPoints(item, weightless)).toStrictEqual([]);
    expect(changesFromPoints(item, weightless, { weightlessPieces: true })).toMatchObject([{ oldPrice: 0.14, newPrice: 0.17 }]);
    expect(changesFromPoints(item, [point('A', '2026-10-01', 0.14, 0.02), point('B', '2026-11-01', 0.17)], { weightlessPieces: true }))
      .toStrictEqual([]);
  });

  test('planPriceChanges records the change of a per-piece price with no weight', async () => {
    const plan = await planPriceChanges({
      ingredientId: 'p1', supplierId: SUPPLIER_ID, name: 'Vaschette', priceUnit: 'pcs', unitWeightKg: null, isNew: false,
      storedPoints: [{ invoiceId: '101', line: 1, invoiceDate: '2026-10-01', pricePerUnit: 0.14, priceUnit: 'pcs' }],
      newPoints: [{ invoiceId: '102', line: 1, invoiceDate: '2026-11-01', pricePerUnit: 0.17, priceUnit: 'pcs' }],
      read: { changeIds: () => [] }, nowIso: '2026-11-15T10:00:00.000Z',
    });
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]).toMatchObject({ type: 'add-price-change', data: { oldPrice: 0.14, newPrice: 0.17 } });
  });
});

describe('the re-check before each row is written, with every kind', () => {
  const SUPPLIER_ID = 's-cerere';
  const packaging = { id: 'p1', supplierId: SUPPLIER_ID, name: 'Pellicola', supplierCode: 'PEL', kind: 'packaging' };
  const read = {
    ingredients: async () => [packaging],
    pointIds: async () => new Set<string>() as Set<string> & { points?: unknown[] },
    price: async () => null,
  };

  test('⚠️ a line matched to an existing PACKAGING item by its code stays an update of that item, never a new one', async () => {
    const file = fileOf(built([FILM]));
    const out = await replanRow({ fileIngredient: file[0] as FileIngredient, supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, everyKind: true, read });
    expect(out.row).toMatchObject({ ingredientId: 'p1', status: 'update-price' });
    expect(out.ingredient).toMatchObject({ id: 'p1' });
  });

  test('without the option the packaging item is not seen (the original pool): the same line is planned new', async () => {
    const file = fileOf(built([FILM]));
    const out = await replanRow({ fileIngredient: file[0] as FileIngredient, supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, read });
    expect(out.row.status).toBe('new');
  });
});

// Mise 2, 15 Nov 2026: a drinks supplier counts BOTTLES on the invoice, so the carton count of the description must not be
// multiplied into the price (found with a real drinks zip: every such drink was priced 6 to 24 times too low). Invented lines only.
describe('drinks counted in single bottles', () => {
  const priceOf = (line: LineSpec, everyKind = true) => {
    const ingredient = built([line], everyKind).importFile.ingredients[0];
    return { ingredient, price: ingredient?.prices.map(p => p.pricePerUnit) };
  };
  const COLA_ML: LineSpec = { desc: 'CHINOTTO BRAND ML 450 X24', code: 'CB', qty: 12, unit: 'PZ', total: 8.98 };
  const WATER_L: LineSpec = { desc: 'ACQUA BRAND NAT LT 1,5X6', code: 'WB', qty: 12, unit: 'PZ', total: 3.77 };

  test('12 bottles of 0.45 l counted as PZ are 1.66 a litre, not 24 times less', () => {
    const { ingredient, price } = priceOf(COLA_ML);
    expect(ingredient).toMatchObject({ kind: 'resale', priceUnit: 'l', weight: '450 ml', packCount: 24 });
    expect(price).toStrictEqual([1.6630]);
  });

  test('12 bottles of 1.5 l (a «X6» carton) counted as PZ are 0.21 a litre; NR and BT count single bottles too', () => {
    expect(priceOf(WATER_L).price).toStrictEqual([0.2094]);
    expect(priceOf({ ...WATER_L, unit: 'NR' }).price).toStrictEqual([0.2094]);
    expect(priceOf({ ...WATER_L, unit: 'BT' }).price).toStrictEqual([0.2094]);
    expect(priceOf({ ...WATER_L, unit: 'N.' }).price).toStrictEqual([0.2094]);
  });

  test('a pack unit (CF) keeps the reading pieces × size × count', () => {
    const pack: LineSpec = { desc: 'ACQUA BRAND NAT LT 1,5X6', code: 'WB', qty: 1, unit: 'CF', total: 2.31 };
    expect(priceOf(pack).price).toStrictEqual([0.2567]);
  });

  test('a retail multipack (count under 6, «CL.33X3» sold as one PZ) keeps the reading too', () => {
    const beer: LineSpec = { desc: 'BEER BRAND CL.33X3', code: 'BB', qty: 1, unit: 'PZ', total: 1.49 };
    expect(priceOf(beer).price).toStrictEqual([1.5051]);
  });

  test('a food line with PZ and «X24» is not touched (and is not a drink)', () => {
    const food = built([{ desc: 'FARINA SPECIALE KG 1 X24', code: 'FS', qty: 2, unit: 'PZ', total: 48 }]).importFile.ingredients[0];
    expect(food).toMatchObject({ kind: 'ingredient', priceUnit: 'kg' });
    expect(food?.prices.map(p => p.pricePerUnit)).toStrictEqual([1]);
  });

  test('without everyKind the price is the original\'s (the count is multiplied in)', () => {
    const lines = [{ number: 1, unit: 'PZ', quantity: 12, total: 8.98 }];
    const pack = params({ priceUnit: 'l', pack: { size: 450, unit: 'ml' }, packCount: 24 });
    expect(computeDocument(lines, pack).price).toBeCloseTo(0.0693, 4);
    expect(computeDocument(lines, pack, false, { singleBottles: true }).price).toBeCloseTo(1.663, 3);
  });

  test('the lines of one product in both kinds of unit keep today\'s reading and need a look', () => {
    const result = built([COLA_ML, { ...COLA_ML, qty: 1, total: 12, unit: 'CF' }]);
    const point = result.products.find(row => row.supplierCode === 'CB');
    expect(point?.reliability).toBe('da verificare');
  });
});

// 28 Nov 2026, real case: «467K VASO COTTURA 850ML», 48 pieces at 2.8566. The 850 ml is the jar's capacity, not what is paid for.
describe('packaging counted in pieces with a size in the description is priced per piece', () => {
  const SUPPLIER_ID = 's-cerere';
  const JAR: LineSpec = { desc: '467K VASO COTTURA 850ML', code: 'VC', qty: 48, unit: 'Pezzi', total: 137.1168 };
  const ctx = (ingredients: readonly Record<string, unknown>[], pricesById: Record<string, Record<string, unknown>> = {}) => ({
    supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, ingredients, pricesById, invoicePointIds: {}, everyKind: true,
  });

  test('a NEW packaging item: no weight, per piece, no case fields', () => {
    const jar = built([JAR]).importFile.ingredients[0];
    expect(jar).toMatchObject({ kind: 'packaging', priceUnit: 'pcs', unitWeightKg: null, weight: '', packCount: null });
    expect(jar?.prices.map(p => p.pricePerUnit)).toStrictEqual([2.8566]);
    expect(jar?.invoiceName).toContain('850ML');
    const file = fileOf(built([JAR]));
    const ops = ingredientWrites(planIngredients(file, ctx([]))[0], file[0], '2026-11-28T10:00:00.000Z', { language: 'it' }).flat();
    expect(ops.find(op => op.type === 'set-current-price')?.data).toMatchObject({ priceUnit: 'pcs', pricePerUnit: 2.8566, unitWeightKg: null });
  });

  test('an existing packaging item matched by code is updated per piece, and a per-piece price compares as equal', () => {
    const file = fileOf(built([JAR]));
    const jar = { id: 'j1', supplierId: SUPPLIER_ID, name: 'Vaso cottura', supplierCode: 'VC', kind: 'packaging' };
    const stored = { priceUnit: 'pcs', pricePerUnit: 2.8566, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z' };
    const row = planIngredients(file, ctx([jar], { j1: { ...stored, pricePerUnit: 2.5 } }))[0];
    expect(row).toMatchObject({ ingredientId: 'j1', status: 'update-price', updateCurrent: true });
    const ops = ingredientWrites(row, file[0], '2026-11-28T10:00:00.000Z', { language: 'it' }).flat();
    expect(ops.find(op => op.type === 'set-current-price')?.data).toMatchObject({ priceUnit: 'pcs', pricePerUnit: 2.8566, unitWeightKg: null });
    // «Equal price», asserted POSITIVELY: the row is a price update and the comparison reads 0 % (the «(=)» and «Price confirmed»).
    const same = planIngredients(file, ctx([jar], { j1: stored }))[0];
    expect(same).toMatchObject({ ingredientId: 'j1', status: 'update-price' });
    const next = same?.newPoints[same.newPoints.length - 1];
    expect(priceChange(stored, next?.pricePerUnit as number, 'pcs')).toStrictEqual({ percent: 0 });
  });

  test('⚠️ an existing packaging item stored per kilo meeting a per-piece line: history only, «unit-differs», never overwritten', () => {
    const file = fileOf(built([JAR]));
    const jar = { id: 'j1', supplierId: SUPPLIER_ID, name: 'Vaso cottura', supplierCode: 'VC', kind: 'packaging' };
    const row = planIngredients(file, ctx([jar], { j1: { priceUnit: 'kg', pricePerUnit: 5, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z' } }))[0];
    expect(row).toMatchObject({ ingredientId: 'j1', status: 'history-only', reason: 'unit-differs', updateCurrent: false });
    const ops = ingredientWrites(row, file[0], '2026-11-28T10:00:00.000Z', { language: 'it' }).flat();
    expect(ops.some(op => op.type === 'set-current-price')).toBe(false);
  });

  test('⚠️ an existing FOOD item matched by a packaging line gets no per-piece write', () => {
    const file = fileOf(built([JAR]));
    const food = { id: 'f1', supplierId: SUPPLIER_ID, name: 'Vaso', supplierCode: 'VC', kind: 'ingredient' };
    const row = planIngredients(file, ctx([food]))[0];
    expect(row).toMatchObject({ status: 'error', reason: 'unit-weight-missing' });
    expect(ingredientWrites(row, file[0], '2026-11-28T10:00:00.000Z', { language: 'it' }).flat()).toStrictEqual([]);
  });

  test('a blank invoice unit counts as pieces for packaging: the real box lines are priced per piece, with no weight', () => {
    for (const desc of ['SCATOLA MILLERIGHE + FINESTRA PVC SICILIA 25X16X5 500 GR', 'SCATOLA MILLERIGHE + FINESTRA PVC SICILIA 32X22X5 1 KG']) {
      const box = built([{ desc, code: 'SC', qty: 60, unit: '', total: 90 }]).importFile.ingredients[0];
      expect(box, desc).toMatchObject({ kind: 'packaging', priceUnit: 'pcs', unitWeightKg: null, weight: '', packCount: null });
      expect(box?.prices.map(p => p.pricePerUnit), desc).toStrictEqual([1.5]);
    }
  });

  test('packaging in cartons or packs (CT, CF) with a size keeps the reading it had, not the per-piece rule', () => {
    for (const unit of ['CT', 'CF']) {
      const jar = built([{ desc: '467K VASO COTTURA 850ML', code: 'VC', qty: 2, unit, total: 20 }]).importFile.ingredients[0];
      expect(jar, unit).toMatchObject({ kind: 'packaging', priceUnit: 'l', weight: '850 ml' });
    }
  });

  test('a quantity of zero and a credit note give no price and no NaN, only a reason', () => {
    for (const spec of [{ qty: 0, total: 10 }, { qty: -48, total: -137.12 }, { qty: 48, total: -137.12 }]) {
      const result = built([{ ...JAR, ...spec }]);
      const prices = result.importFile.ingredients.flatMap(i => i.prices.map(p => p.pricePerUnit));
      expect(prices.every(Number.isFinite), JSON.stringify(spec)).toBe(true);
      expect(prices, JSON.stringify(spec)).toStrictEqual([]);
      expect(JSON.stringify(result.products)).not.toContain('NaN');
    }
  });

  // The count of a «X 50» is not multiplied in for packaging billed in PZ: the invoice counts what it sells, so the price is total ÷
  // quantity (the same reading the drinks rule gives single bottles). Pinned so a change of it is deliberate.
  test('a «X 50» count on a packaging line billed in PZ: the price is total ÷ quantity', () => {
    const bags = built([{ desc: 'BUSTE CARTA 250G X50', code: 'BC', qty: 4, unit: 'PZ', total: 40 }]).importFile.ingredients[0];
    expect(bags).toMatchObject({ kind: 'packaging', priceUnit: 'pcs', unitWeightKg: null, packCount: null });
    expect(bags?.prices.map(p => p.pricePerUnit)).toStrictEqual([10]);
  });

  test('food with «ML» and PZ keeps today\'s reading (a 500 ml bottle of milk sold by the piece)', () => {
    const milk = built([{ desc: 'LATTE UHT 500ML', code: 'LT', qty: 12, unit: 'PZ', total: 12 }]).importFile.ingredients[0];
    expect(milk).toMatchObject({ kind: 'ingredient', priceUnit: 'l', weight: '500 ml' });
  });

  test('packaging bought by weight keeps its price per kilo', () => {
    const film = built([FILM]).importFile.ingredients[0];
    expect(film).toMatchObject({ kind: 'packaging', priceUnit: 'kg' });
  });
});

// 13 Dec 2026: what a real year of invoices showed about weights and prices. Every line is INVENTED.
describe('capsules, «CL.75», loose weights and doubtful prices', () => {
  const SUPPLIER_ID = 's-esempio';
  const ctx = (ingredients: readonly Record<string, unknown>[] = [], pricesById: Record<string, Record<string, unknown>> = {}) => ({
    supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, ingredients, pricesById, invoicePointIds: {}, everyKind: true,
  });
  const only = (lines: LineSpec[]) => built(lines).importFile.ingredients[0];

  test('«7GX80» capsules billed in pieces: the count of 80 IS multiplied in (2 pieces, 30.00 = 26.79 per kilo)', () => {
    const caps = only([{ desc: 'CAPS ESEMPIO 7GX80', code: 'CP', qty: 2, unit: 'PZ', total: 30 }]);
    expect(caps).toMatchObject({ kind: 'resale', priceUnit: 'kg' });
    expect(caps?.prices.map(p => p.pricePerUnit)).toStrictEqual([26.7857]);
  });

  test('bottles are still counted single when the pack is in litres', () => {
    const cola: LineSpec = { desc: 'COCA COLA ESEMPIO ML 450 X24', code: 'CB', qty: 12, unit: 'PZ', total: 8.98 };
    expect(only([cola])?.prices.map(p => p.pricePerUnit)).toStrictEqual([1.6630]);
  });

  test('«CL.75» is 750 ml', () => {
    expect(only([{ desc: 'BIRRA ESEMPIO CL.75', code: 'BR', qty: 6, unit: 'PZ', total: 9 }])).toMatchObject({ kind: 'resale', weight: '750 ml', priceUnit: 'l' });
  });

  test('a loose weight («PROVOLA ESEMPIO 250», pieces) is read as 250 g and every price made from it is marked «weight»', () => {
    const provola = only([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ', total: 10 }]);
    expect(provola).toMatchObject({ kind: 'ingredient', priceUnit: 'kg', weight: '250 g' });
    expect(provola?.prices.map(p => [p.pricePerUnit, p.doubt])).toStrictEqual([[10, 'weight']]);
  });

  test('the loose spellings: «G850», «L1», «4x2.5» (a decimal is required); a code word, a year and a length are never a weight', () => {
    const weightOf = (desc: string) => only([{ desc, code: 'XX', qty: 2, unit: 'PZ', total: 20 }])?.weight ?? null;
    expect(weightOf('SALSA ESEMPIO G850')).toBe('850 g');
    expect(weightOf('OLIO ESEMPIO L1')).toBe('1 l');
    expect(weightOf('SALAME ESEMPIO 4x2.5')).toBe('2.5 kg');
    for (const desc of ['SALAME ESEMPIO 4x2', 'FARINA ESEMPIO TIPO 00', 'PASTA ESEMPIO W 260', 'PASTA ESEMPIO COD 1234', 'LISTINO ESEMPIO 2026', 'ESEMPIO 4x2.5CM', 'PASTA ESEMPIO 40', 'QUOTA ESEMPIO da 300 a 900', 'ESEMPIO tra 2 e 150']) {
      expect(weightOf(desc), desc).toBe(null);
    }
  });

  test('the loose spellings are never read after a code word, a lot, or as a size above 25 kilos or litres', () => {
    const weightOf = (desc: string) => only([{ desc, code: 'XX', qty: 2, unit: 'PZ', total: 20 }])?.weight ?? null;
    for (const desc of ['SALSA ESEMPIO LOTTO L24123', 'OLIO ESEMPIO L30', 'SALSA ESEMPIO G30000', 'PASTA ESEMPIO CF 250', 'PASTA ESEMPIO PZ 250',
      'PASTA ESEMPIO X 200', 'PASTA ESEMPIO CONF 250', 'TUBO ESEMPIO DIAM 120', 'PASTA ESEMPIO MIS 300', 'PASTA ESEMPIO MOD 120',
      'PASTA ESEMPIO REF 150', 'PASTA ESEMPIO RIF 150', 'PASTA ESEMPIO CAL 80', 'PASTA ESEMPIO CT 250', 'PASTA ESEMPIO LOTTO 250', 'PASTA ESEMPIO NR 250']) {
      expect(weightOf(desc), desc).toBe(null);
    }
    expect(weightOf('SALSA ESEMPIO LOTTO A1 G850')).toBe('850 g');
  });

  test('a loose weight that leaves no price to look at is not kept: the product stays unreadable, as before', () => {
    const result = built([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ', total: -10 }]);
    expect(result.importFile.ingredients).toStrictEqual([]);
    expect(result.products[0]).toMatchObject({ canImport: false, weight: '' });
  });

  test('«4X1.5 KG.2»: the reading parsePack gives is kept, but every price is marked «weight»', () => {
    const conflict = only([{ desc: 'FORMAGGIO ESEMPIO 4X1.5 KG.2', code: 'FE', qty: 2, unit: 'PZ', total: 20 }]);
    expect(conflict?.prices.map(p => p.doubt)).toStrictEqual(['weight']);
  });

  test('a loose weight is read only for food sold by the piece, and only with everyKind', () => {
    expect(built([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ', total: 10 }], false).importFile.ingredients).toStrictEqual([]);
    expect(only([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'KG', total: 40 }])?.prices.map(p => p.doubt)).toStrictEqual([undefined]);
  });

  test('doubtful prices: food outside 0.30–100 per kilo, a drink above 12 a litre, a small carton piece, a price 5 times its own median', () => {
    const doubtOf = (line: LineSpec) => only([line])?.prices.map(p => p.doubt);
    expect(doubtOf({ desc: 'PASTICCIOTTO ESEMPIO 110G', code: 'PA', qty: 1, unit: 'CT', total: 30 })).toStrictEqual(['price']);
    expect(doubtOf({ desc: 'ZAFFERANO ESEMPIO KG 1', code: 'ZA', qty: 1, unit: 'KG', total: 150 })).toStrictEqual(['price']);
    expect(doubtOf({ desc: 'FARINA ESEMPIO KG 1', code: 'FA', qty: 1, unit: 'KG', total: 0.1 })).toStrictEqual(['price']);
    expect(doubtOf({ desc: 'SALE ESEMPIO KG 1', code: 'SA', qty: 1, unit: 'KG', total: 0.2 })).toStrictEqual([undefined]);
    expect(doubtOf({ desc: 'FARINA ESEMPIO KG 1', code: 'FB', qty: 10, unit: 'KG', total: 12 })).toStrictEqual([undefined]);
    expect(doubtOf({ desc: 'SUCCO ESEMPIO CL 20X24', code: 'SU', qty: 1, unit: 'CT', total: 80 })).toStrictEqual(['price']);
    expect(doubtOf({ desc: 'VINO ESEMPIO CL 75X6', code: 'VI', qty: 6, unit: 'PZ', total: 150 })).toStrictEqual([undefined]);
    const c = makeCase(ported.caseImpl);
    const farina = { desc: 'FARINA ESEMPIO KG 25', code: 'FM', qty: 25, unit: 'KG' };
    c.add([{ ...farina, total: 25 }]);
    c.add([{ ...farina, total: 25.5 }]);
    c.add([{ ...farina, total: 24.5 }]);
    c.add([{ ...farina, total: 250 }]);
    const prices = c.build({ everyKind: true }).importFile.ingredients[0]?.prices ?? [];
    expect(prices.map(p => p.doubt)).toStrictEqual([undefined, undefined, undefined, 'price']);
  });

  describe('the model: a doubted price waits for a look', () => {
    const doubtedFile = (): FileIngredient[] => fileOf(built([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ', total: 10 }]));
    const item = { id: 'p1', supplierId: SUPPLIER_ID, name: 'Provola', supplierCode: 'PV', kind: 'ingredient' };

    test('a NEW row says why; the doubt is never saved', () => {
      const file = doubtedFile();
      const row = planIngredients(file, ctx())[0];
      expect(row).toMatchObject({ status: 'new', checkReason: 'weight-doubt' });
      const ops = ingredientWrites(row, file[0], '2026-12-13T10:00:00.000Z', { language: 'it' }).flat();
      expect(JSON.stringify(ops)).not.toContain('doubt');
    });

    test('a matched row waits for a confirmation, with no price in force and with one far away', () => {
      const file = doubtedFile();
      const stored = { priceUnit: 'kg', pricePerUnit: 30, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z' };
      const far = planIngredients(file, ctx([item], { p1: stored }))[0];
      expect(far).toMatchObject({ status: 'update-price', checkReason: 'weight-doubt' });
      const none = planIngredients(file, ctx([item]))[0];
      expect(none?.checkReason).toBe('weight-doubt');
    });

    test('a stored price in the same unit within 30% vouches for it; another unit does not', () => {
      const file = doubtedFile();
      const near = planIngredients(file, ctx([item], { p1: { priceUnit: 'kg', pricePerUnit: 8, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z' } }))[0];
      expect(near?.checkReason).toBeUndefined();
      const otherUnit = planIngredients(file, ctx([item], { p1: { priceUnit: 'pcs', pricePerUnit: 10, unitWeightKg: 0.25, priceUpdatedAt: '2020-01-01T12:00:00.000Z' } }))[0];
      expect(otherUnit?.checkReason).toBe('weight-doubt');
    });

    test('every doubted point is tried: a stored price vouches for the newest one only, the older one still waits for a look', () => {
      const c = makeCase(ported.caseImpl);
      const line = { desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ' };
      c.add([{ ...line, total: 240 }]);
      c.add([{ ...line, total: 10 }]);
      const file = fileOf(c.build({ everyKind: true }));
      expect(file[0]?.prices.map(p => p.pricePerUnit)).toStrictEqual([240, 10]);
      const stored = { priceUnit: 'kg', pricePerUnit: 10, unitWeightKg: null, priceUpdatedAt: '2020-01-01T12:00:00.000Z' };
      expect(planIngredients(file, ctx([item], { p1: stored }))[0]?.checkReason).toBe('weight-doubt');
    });

    test('an old price point in the file is still marked after a re-read of the file', () => {
      const parsed = parseImportFile(JSON.stringify({ ...built([{ desc: 'PROVOLA ESEMPIO 250', code: 'PV', qty: 4, unit: 'PZ', total: 10 }]).importFile }));
      expect(parsed.ok && parsed.file.ingredients[0]?.prices[0]?.doubt).toBe('weight');
    });

    test('⚠️ a NEW row with a doubted weight or price is HELD by default: nothing is written until «Use this price»', () => {
      const file = doubtedFile();
      const planned = planIngredients(file, ctx())[0] as NonNullable<ReturnType<typeof planIngredients>[number]>;
      expect(needsConfirmation(planned)).toBe(true);
      const held = applyDecisions([planned], {}, ctx(), new Set(), new Set())[0];
      expect(held).toMatchObject({ row: { status: 'skipped', held: true }, waiting: false });
      expect(bucketOf(held as never)).toBe('check');
      expect(importTotals([held as never])).toMatchObject({ rows: 0, newIngredients: 0 });
      expect(rowToWrite(planned, {})).toBeNull();
      const used = applyDecisions([planned], {}, ctx(), new Set(), new Set([planned.key]))[0];
      expect(used?.row.status).toBe('new');
      expect(importTotals([used as never])).toMatchObject({ rows: 1, newIngredients: 1 });
      expect(rowToWrite(planned, { confirmed: true })).not.toBeNull();
    });

    test('a question answered «create new» is held too; the older-invoice reason of a new row is not', () => {
      const file = doubtedFile();
      const near = { id: 'p9', supplierId: SUPPLIER_ID, name: 'Provola', supplierCode: 'OTHER', kind: 'ingredient' };
      const asked = planIngredients(file, ctx([near]))[0] as NonNullable<ReturnType<typeof planIngredients>[number]>;
      expect(asked.status).toBe('maybe-duplicate');
      const answered = applyDecisions([asked], { [asked.key]: { createNew: true } }, ctx([near]), new Set(), new Set())[0];
      expect(answered?.row).toMatchObject({ status: 'skipped', held: true });
      expect(needsConfirmation({ status: 'new', checkReason: 'older-invoice' } as never)).toBe(false);
    });

    test('the original reasons plus exactly the two new ones', () => {
      expect(Object.values(CHECK_REASONS).sort()).toStrictEqual(
        ['older-invoice', 'price-doubt', 'price-jump', 'weight-doubt', 'weight-rescaled', 'weight-unreadable']);
    });
  });
});

describe('names and the lot text (13 Dec 2026)', () => {
  const SUPPLIER_ID = 's-esempio';
  const ctx = (ingredients: readonly Record<string, unknown>[]) => ({
    supplierIdByKey: { [SUPPLIER]: SUPPLIER_ID }, ingredients, pricesById: {}, invoicePointIds: {}, everyKind: true,
  });

  test('⚠️ a «do not import» remembered under the key the name had before the lot text was taken out is still found', () => {
    const lines: LineSpec[] = [{ desc: 'SALSA ESEMPIO LOTTO A123 SCAD. 01/27', code: '', qty: 3, unit: 'KG', total: 9 }];
    const result = built(lines);
    const oldKey = `${SUPPLIER}|name:${legacyNormaliseName(lines[0]?.desc)}`;
    expect(oldKey).not.toBe(result.products[0]?.key);
    const selection = selectImport(result, { everyKind: true, decisions: [{ id: decisionId(oldKey), decision: 'skip' }] });
    expect(selection.groups.skippedByYou.map(g => g.name)).toHaveLength(1);
    expect(selection.importFile.ingredients).toStrictEqual([]);
  });

  test('a packaging product is proposed with its size; food is not', () => {
    const items = built([
      { desc: 'SCATOLA 33X33X5', code: 'SC', qty: 10, unit: 'PZ', total: 20 },
      { desc: 'FARINA ESEMPIO SACCO KG 25', code: 'F00', qty: 25, unit: 'KG', total: 14.25 },
    ]).importFile.ingredients;
    expect(items.find(i => i.key === key('SC'))?.name).toBe('Scatola 33x33x5');
    expect(items.find(i => i.key === key('F00'))?.name).toBe('Farina esempio');
  });

  test('⚠️ a product already imported is still recognised: by its code, and by its invoice name with the lot text folded away', () => {
    const lines: LineSpec[] = [{ desc: 'SALSA ESEMPIO LOTTO A123 SCAD. 01/27', code: '', qty: 3, unit: 'KG', total: 9 }];
    const file = fileOf(built(lines));
    expect(file[0]?.invoiceName).toBe('SALSA ESEMPIO');
    const saved = { id: 's1', supplierId: SUPPLIER_ID, name: 'Salsa esempio', supplierCode: '', kind: 'ingredient', invoiceName: 'SALSA ESEMPIO LOTTO B999 SCAD. 05/28' };
    const row = planIngredients(file, ctx([saved]))[0];
    expect(row).toMatchObject({ ingredientId: 's1' });
    expect(row?.status).not.toBe('new');
    // The separator the lot text leaves is not part of the name on either side.
    const dashed = { id: 's3', supplierId: SUPPLIER_ID, name: 'Altro nome', supplierCode: '', kind: 'ingredient', invoiceName: 'SALSA ESEMPIO - LOTTO A123' };
    const again = planIngredients(file, ctx([dashed]))[0];
    expect(again).toMatchObject({ ingredientId: 's3' });
    expect(again?.status).not.toBe('new');
    const byCode = fileOf(built([{ ...(lines[0] as LineSpec), code: 'SE1' }]));
    const coded = { id: 's2', supplierId: SUPPLIER_ID, name: 'Salsa', supplierCode: 'SE1', kind: 'ingredient', invoiceName: 'SALSA ESEMPIO LOTTO Z1 SCAD. 02/26' };
    expect(planIngredients(byCode, ctx([coded]))[0]).toMatchObject({ ingredientId: 's2' });
  });
});
