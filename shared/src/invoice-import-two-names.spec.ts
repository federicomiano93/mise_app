// Two names per ingredient (Dec 2026): a card saved after the change keeps the OLD message name as `invoiceName` when the
// card had a list name and no invoice name (ingredientCardModel.ts nameKeys). The invoice import must treat that name like any
// other — Mise 2 only, so this file runs the port alone. Every name, code and price is INVENTED.

import { describe, expect, test } from 'vitest';
import * as model from './invoice-import-model';
import { withRename } from './invoice-import-plan';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Loose = any;

const SUPPLIER_KEY = 'IT00000000001';
const SUPPLIER_ID = 'sup-1';
const { IMPORT_FORMAT, IMPORT_VERSION, parseImportFile, planIngredients } = model;

const point = (): Loose => ({ invoiceId: '18000000001', line: 1, invoiceDate: '2026-09-10', pricePerUnit: 0.9, qty: 50, reliability: 'alta' });
const rawIngredient = (over: Loose = {}): Loose => ({
  key: `${SUPPLIER_KEY}|code:M-25`, supplierKey: SUPPLIER_KEY, mergeWith: '', name: 'Mozzarella julienne',
  invoiceName: 'FORM. ESEMPIO FILANTE LISTARELLE KG.2,5', brand: '', category: '', supplierCode: 'M-25', weight: '2.5 kg', packUnit: 'busta',
  packCount: null, priceUnit: 'kg', unitWeightKg: null, vatRate: 4, prices: [point()], ...over,
});
const fileOf = (ingredients: Loose[]): Loose => {
  const parsed = parseImportFile(JSON.stringify({
    format: IMPORT_FORMAT, version: IMPORT_VERSION, generatedAt: '2026-10-06T10:00:00Z',
    suppliers: [{ key: SUPPLIER_KEY, vatNumber: SUPPLIER_KEY, name: 'FORNITORE ESEMPIO SRL' }],
    ingredients,
  }));
  expect(parsed.ok).toBe(true);
  return (parsed as Loose).file;
};
// As the card leaves an old ingredient: the list name in `name`, `shortName` emptied, the old message name in `invoiceName`.
const savedByTheCard = (over: Loose = {}): Loose => ({
  id: 'ing-1', name: 'Mozzarella julienne', shortName: '', supplierId: SUPPLIER_ID, supplierCode: 'M-25',
  invoiceName: 'Formaggio Esempio Filante Listarelle', weight: '2.5 kg', kind: 'ingredient', ...over,
});
const ctxOf = (ingredients: Loose[]): Loose => ({
  supplierIdByKey: { [SUPPLIER_KEY]: SUPPLIER_ID }, ingredients, pricesById: {}, invoicePointIds: {},
});

describe('an invoice name kept by the card behaves like any other', () => {
  test('the next invoice with the same article code offers the «name changed» question, and nothing is created twice', () => {
    const rows = planIngredients(fileOf([rawIngredient()]).ingredients, ctxOf([savedByTheCard()])) as Loose[];
    expect(rows).toHaveLength(1);
    expect(rows[0].status).not.toBe('new');
    expect(rows[0].invoiceRename).toStrictEqual({ stored: 'Formaggio Esempio Filante Listarelle', file: 'FORM. ESEMPIO FILANTE LISTARELLE KG.2,5' });
    expect(rows[0].patchInvoiceName).toBe(null);
  });

  test('the same wording on the invoice asks nothing', () => {
    const rows = planIngredients(fileOf([rawIngredient({ invoiceName: 'formaggio esempio filante listarelle' })]).ingredients, ctxOf([savedByTheCard()])) as Loose[];
    expect(rows[0].invoiceRename ?? null).toBe(null);
  });

  test('the match by invoice name alone (no article code in the file) finds the same ingredient', () => {
    const raw = rawIngredient({ key: `${SUPPLIER_KEY}|name:x`, supplierCode: '', invoiceName: 'Formaggio Esempio Filante Listarelle' });
    const rows = planIngredients(fileOf([raw]).ingredients, ctxOf([savedByTheCard({ supplierCode: '' })])) as Loose[];
    expect(rows).toHaveLength(1);
    expect(rows[0].status).not.toBe('new');
  });
});

// ⚠️ THE KEPT NAME MUST BE REPLACEABLE ON EVERY PATH (review, Dec 2026): not only on the main-code match.
describe('a kept invoice name is offered a rename on the paths with no main code', () => {
  const NEW_WORDS = 'FORM. ESEMPIO FILANTE LISTARELLE KG.2,5';

  test('(A) a supplier with no article codes: «Uguale a» offers the real invoice name, and next month it matches by itself', () => {
    const kept = savedByTheCard({ supplierCode: '' });
    const raw = rawIngredient({ key: `${SUPPLIER_KEY}|name:mozz`, supplierCode: '', name: 'Mozzarella julienne fior' });
    const [asked] = planIngredients(fileOf([raw]).ingredients, ctxOf([kept])) as Loose[];
    const resolved = model.resolveRow(asked, { sameAs: 'ing-1' }, ctxOf([kept])) as Loose;
    expect(resolved.invoiceRename).toStrictEqual({ stored: 'Formaggio Esempio Filante Listarelle', file: NEW_WORDS });
    const chosen = withRename(resolved, resolved.invoiceRename) as Loose;
    expect(chosen.patchInvoiceName).toBe(NEW_WORDS);
    const next = planIngredients(fileOf([raw]).ingredients, ctxOf([{ ...kept, invoiceName: NEW_WORDS }])) as Loose[];
    expect(next[0].status).not.toBe('new');
    expect(next[0].status).not.toBe('maybe-duplicate');
  });

  test('(B) an item with no code linked to a coded line: the code and the name are offered together', () => {
    const kept = savedByTheCard({ supplierCode: '' });
    const [row] = planIngredients(fileOf([rawIngredient({ name: 'Mozzarella julienne' })]).ingredients, ctxOf([kept])) as Loose[];
    expect(row.patchSupplierCode).toBe('M-25');
    expect(row.invoiceRename).toStrictEqual({ stored: 'Formaggio Esempio Filante Listarelle', file: NEW_WORDS });
  });

  test('a collapsed item whose code and description both changed is a question, never a silent new item', () => {
    const kept = savedByTheCard({ name: 'Latticino speciale', supplierCode: 'OLD-1', invoiceName: 'Formaggio Esempio Filante Listarelle' });
    const raw = rawIngredient({ supplierCode: 'NEW-9', name: 'Formaggio esempio filante listarelle kg 2,5', invoiceName: 'FORMAGGIO ESEMPIO FILANTE LISTARELLE KG 2,5' });
    const [row] = planIngredients(fileOf([raw]).ingredients, ctxOf([kept])) as Loose[];
    expect(row.status).toBe('maybe-duplicate');
    expect(row.candidates.map((c: Loose) => c.id)).toContain('ing-1');
  });
});
