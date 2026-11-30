import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { fakeSuppliersSource } from '../testing/fakeSuppliersSource';
import type { FakeSuppliersSource } from '../testing/fakeSuppliersSource';
import { LOAD, item, renderSuppliers, supplier } from '../testing/renderSuppliers';

// Step 1a: the Ingredients tab's «To complete (N)» filter, the sheet chips on the rows, and the card's «Spec sheet» choice.

beforeAll(async () => { await import('./SuppliersSection'); }, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });

const STAMP = '2026-11-01T10:00:00.000Z';
const SUPPLIERS = [supplier('s1', { name: 'Alpine Mills' })];
const base = { supplierId: 's1' };
const ITEMS = [
  item('undeclared', { name: 'Undeclared', ...base }),
  item('declared', { name: 'Declared', ...base, allergens: [], allergensCheckedAt: STAMP }),
  item('waiting', { name: 'Waiting one', ...base, allergens: [], allergensCheckedAt: STAMP, sheetStatus: 'waiting' }),
  item('verify', { name: 'Verify one', ...base, allergens: [], allergensCheckedAt: STAMP, sheetStatus: 'verify' }),
  item('off', { name: 'Switched off', ...base, active: false }),
  item('box', { name: 'Cake box', kind: 'packaging', ...base }),
  item('pack-verify', { name: 'Box verify', kind: 'packaging', sheetStatus: 'verify', ...base }),
];

const seeded = (): FakeSuppliersSource => fakeSuppliersSource({ suppliers: SUPPLIERS, ingredients: ITEMS });
async function loaded(options = {}, source = seeded()) {
  const view = renderSuppliers('/suppliers', { source, ...options });
  await screen.findAllByRole('listitem', undefined, LOAD);
  return { ...view, source };
}
const main = () => within(screen.getByRole('main'));
const chip = () => main().getByRole('button', { name: /^(To complete|Da completare)/ });
const rowNames = () => main().getAllByRole('listitem').map(row => row.querySelector('span')?.textContent ?? '');

describe('«To complete»', () => {
  it('counts the food still in use that nobody has declared or that carries a sheet reminder', async () => {
    await loaded();
    expect(chip()).toHaveTextContent('To complete (3)');
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
  });

  it('on, the list shows only those; off, everything again', async () => {
    const { user } = await loaded();
    await user.click(chip());
    expect(chip()).toHaveAttribute('aria-pressed', 'true');
    expect(rowNames().map(text => text.replace(/Alpine Mills.*$/, ''))).toEqual(['Undeclared', 'Verify one', 'Waiting one']);
    await user.click(chip());
    expect(rowNames().some(text => text.startsWith('Declared'))).toBe(true);
  });

  it('is said in Italian', async () => {
    await loaded({ lang: 'it', session: { language: 'it' } });
    expect(chip()).toHaveTextContent('Da completare (3)');
  });

  it('is not drawn when the venue shows no allergens', async () => {
    await loaded({ session: { location: { showAllergens: false } } });
    expect(main().queryByRole('button', { name: /^To complete/ })).not.toBeInTheDocument();
  });

  it('is cleared by a tab change, as the search is', async () => {
    const { user } = await loaded();
    await user.click(chip());
    await user.click(screen.getByRole('tab', { name: 'Packaging' }));
    await user.click(screen.getByRole('tab', { name: 'Ingredients' }));
    expect(chip()).toHaveAttribute('aria-pressed', 'false');
  });

  it('puts the sheet chips on the rows, beside «not declared»', async () => {
    await loaded();
    const rows = main().getAllByRole('listitem');
    const of = (name: string) => within(rows.find(row => row.textContent?.includes(name))!);
    expect(of('Undeclared').getByText('not declared')).toBeVisible();
    expect(of('Waiting one').getByText('Waiting for spec sheet')).toBeVisible();
    expect(of('Verify one').getByText('To verify')).toBeVisible();
  });
});

describe('the card’s «Spec sheet» choice', () => {
  async function open(id: string, options = {}) {
    const source = seeded();
    const view = renderSuppliers(`/suppliers/ingredient/${id}`, { source, ...options });
    const region = within(await screen.findByRole('region', { name: /^(Edit|Modifica) /i }, LOAD));
    return { ...view, source, region };
  }
  const radio = (region: Awaited<ReturnType<typeof open>>['region'], name: string) => region.getByRole('radio', { name });
  async function save(view: Awaited<ReturnType<typeof open>>) {
    await view.user.click(view.region.getByRole('button', { name: 'Save' }));
    await view.user.click(within(await screen.findByRole('alertdialog', { name: 'Save ingredient?' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(view.source.writes.some(write => write.op === 'ingredient-save')).toBe(true); });
    const write = view.source.writes.find(one => one.op === 'ingredient-save');
    if (write?.op !== 'ingredient-save') throw new Error('nothing saved');
    return write.data;
  }

  it('opens on what is stored, and saves «Waiting», «To verify» and clearing as null — with the card’s own Save', async () => {
    const view = await open('declared');
    expect(radio(view.region, 'None')).toHaveAttribute('aria-checked', 'true');
    await view.user.click(radio(view.region, 'Waiting'));
    expect(radio(view.region, 'Waiting')).toHaveAttribute('aria-checked', 'true');
    expect((await save(view)).sheetStatus).toBe('waiting');
  });

  it('saves «To verify»', async () => {
    const view = await open('declared');
    await view.user.click(radio(view.region, 'To verify'));
    expect((await save(view)).sheetStatus).toBe('verify');
  });

  it('clearing writes null, and the allergen keys are untouched', async () => {
    const view = await open('verify');
    expect(radio(view.region, 'To verify')).toHaveAttribute('aria-checked', 'true');
    await view.user.click(radio(view.region, 'None'));
    const data = await save(view);
    expect(data.sheetStatus).toBeNull();
    expect(data).not.toHaveProperty('allergensCheckedAt');
    expect(data).not.toHaveProperty('allergens');
  });

  it('choosing a reminder never declares an undeclared ingredient', async () => {
    const view = await open('undeclared');
    await view.user.click(radio(view.region, 'Waiting'));
    const data = await save(view);
    expect(data.sheetStatus).toBe('waiting');
    expect(data).not.toHaveProperty('allergensCheckedAt');
  });

  it('a choice is an unsaved edit: leaving asks first', async () => {
    const view = await open('declared');
    await view.user.click(radio(view.region, 'Waiting'));
    await view.user.click(view.region.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('alertdialog')).toBeVisible();
  });

  it('is not drawn for packaging, nor when the venue shows no allergens', async () => {
    const box = await open('box');
    expect(box.region.queryByRole('radiogroup', { name: 'Spec sheet' })).not.toBeInTheDocument();
    cleanup();
    const off = await open('declared', { session: { location: { showAllergens: false } } });
    expect(off.region.queryByRole('radiogroup', { name: 'Spec sheet' })).not.toBeInTheDocument();
  });
});

describe('«To complete» and the tree-nut family (30 Nov 2026)', () => {
  const PACK = 'Zucchero. Può contenere tracce di FRUTTA A GUSCIO.';
  const lostWarning = [
    item('choc-lost', { name: 'Cocoa spread lost', ...base, allergens: [], mayContain: [], allergensCheckedAt: STAMP, packIngredients: PACK }),
    item('choc-ticked', { name: 'Cocoa spread ticked', ...base, allergens: [], mayContain: ['nuts-unspecified'], allergensCheckedAt: STAMP, packIngredients: PACK }),
    item('choc-named', { name: 'Cocoa spread named', ...base, allergens: ['nuts-almond'], mayContain: ['nuts-hazelnut'], allergensCheckedAt: STAMP, packIngredients: PACK }),
  ];

  it('counts a checked ingredient whose pack warned about the family and whose traces lack it, a held nut or not, and only those', async () => {
    await loaded({}, fakeSuppliersSource({ suppliers: SUPPLIERS, ingredients: lostWarning }));
    expect(chip()).toHaveTextContent('To complete (2)');
  });
});
