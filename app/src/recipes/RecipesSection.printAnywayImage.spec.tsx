import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';
import { closePrintHost } from './printHost';

// «Print anyway» on the «with logo» label (step 1b, 30 Nov 2026): somebody who runs the place may print a label whose ingredients
// are not all declared, or whose text has check ERRORS, after a question asked every time, and the app records it. What is never
// overridden — allergens off, no country, no weight, no text, and every layout refusal — keeps its refusal and offers no button.
// The drawing is a stand-in, as in RecipesSection.imageLabel.spec.tsx.

const canvas = vi.hoisted(() => ({ bitmap: null as unknown, render: vi.fn(), paint: vi.fn(), png: vi.fn(), load: vi.fn() }));
vi.mock('./labelCanvas', () => ({
  renderLogoLabelBitmap: (...args: unknown[]) => canvas.render(...args) as unknown,
  paintBitmap: (...args: unknown[]) => canvas.paint(...args) as unknown,
  bitmapPng: (...args: unknown[]) => canvas.png(...args) as unknown,
  loadLogoImage: (...args: unknown[]) => canvas.load(...args) as unknown,
}));
vi.mock('./labelFonts', async importOriginal => {
  const original = await importOriginal<typeof import('./labelFonts')>();
  return { ...original, useLabelFonts: () => 'ready' as const };
});

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => {
  window.localStorage.clear();
  canvas.bitmap = { width: 640, height: 480, bytesPerRow: 80, bits: new Uint8Array(80 * 480) };
  canvas.render.mockImplementation(() => canvas.bitmap);
  canvas.paint.mockImplementation(() => undefined);
  canvas.png.mockImplementation(() => 'data:image/png;base64,PNGPNG');
  canvas.load.mockImplementation(() => Promise.resolve({}));
});

afterEach(() => {
  act(() => { closePrintHost(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  canvas.render.mockReset();
  canvas.paint.mockReset();
  canvas.png.mockReset();
  canvas.load.mockReset();
  window.localStorage.clear();
});

const STAMP = '2026-01-01';
const NUTRITION = { kj: 1000, kcal: 240, fat: 2, saturates: 1, carbs: 50, sugars: 3, protein: 8, salt: 0.5 };
const declared = (id: string, allergens: string[]): StoredDoc => ({ id, name: id, allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION });
const INGREDIENTS = [declared('flour', ['gluten-wheat']), declared('milk', ['milk'])];
const row = (label: string, refId?: string) => ({ label, grams: 100, unit: 'g', ...(refId === undefined ? {} : { refId }) });
const CLEAN_TEXT = 'farina di GRANO, LATTE, zucchero';
const cake = (extra: Record<string, unknown> = {}): StoredDoc =>
  ({ id: 'cake', name: 'Cake', ingredients: [row('Flour', 'flour'), row('Milk', 'milk')], ...extra });
const GAPPY = (extra: Record<string, unknown> = {}) => cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Flour', 'flour'), row('Mystery')], ...extra });

const LOGO = { png: 'data:image/png;base64,AAAA', width: 1320, height: 300 };
const IT = { country: 'IT' };
const EMPLOYEE = { role: 'staff', canManage: false, isOwner: false } as const;
const GAP_SENTENCE = '1 ingredient is not declared. The recipe screen lists them.';
const PREVIEW = 'Label preview, 80 × 60 mm';

function open(recipe: StoredDoc, { location = IT, session = {}, others = [] }: { location?: Record<string, unknown>; session?: Record<string, unknown>; others?: StoredDoc[] } = {}) {
  const source = fakeRecipesSource({ recipes: [recipe, ...others], ingredients: INGREDIENTS, labelConfig: { template: 'logo' }, logo: LOGO });
  const view = renderRecipes('/recipes/cake/label', { source, session: { location, language: 'en', ...session } });
  return { ...view, source };
}

const main = () => within(screen.getByRole('main'));
// Offered only once the label has been laid out and drawn, so it arrives after the refusal.
const anywayButton = () => main().findByRole('button', { name: 'Print anyway' }, LOAD);
const noAnyway = () => { expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument(); };
const dialog = () => screen.findByRole('alertdialog', { name: 'Print on your responsibility?' });
const answer = async (user: ReturnType<typeof open>['user'], name: 'Print' | 'Cancel') => {
  await user.click(within(await dialog()).getByRole('button', { name }));
};

describe('an ingredient nobody has declared', () => {
  it('a person who runs the place sees «Print anyway» under the refusal', async () => {
    open(GAPPY());
    expect(await main().findByText(GAP_SENTENCE, undefined, LOAD)).toBeInTheDocument();
    expect(await anywayButton()).toBeInTheDocument();
  });

  it('an employee sees the refusal as before: no button', async () => {
    open(GAPPY(), { session: EMPLOYEE });
    expect(await main().findByText(GAP_SENTENCE, undefined, LOAD)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ is asked EVERY time: Cancel changes nothing and writes nothing, and the question comes back at the next tap', async () => {
    const { user, source } = open(GAPPY());
    await main().findByText(GAP_SENTENCE, undefined, LOAD);
    await user.click(await anywayButton());
    expect(within(await dialog()).getByText('The label may not declare every allergen.')).toBeInTheDocument();
    await answer(user, 'Cancel');
    expect(source.labelOverrides).toEqual([]);
    expect(main().queryByRole('img', { name: PREVIEW })).not.toBeInTheDocument();
    await user.click(await anywayButton());
    expect(await dialog()).toBeInTheDocument();
  });

  it('⚠️ «Print» records exactly who, what and why, draws the label, says on screen that it is not complete, and Print works', async () => {
    const { user, source } = open(GAPPY());
    await main().findByText(GAP_SENTENCE, undefined, LOAD);
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(source.labelOverrides).toEqual([{ recipeId: 'cake', recipeName: 'Cake', model: 'logo', missing: 'Mystery', by: 'u1' }]);
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    expect(main().getByText('Label not complete')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(main().getByRole('button', { name: 'Copy the printer code (ZPL)' })).toBeEnabled();
    noAnyway();
  });

  it('a record the database refuses never stops the print', async () => {
    const { user, source } = open(GAPPY());
    source.refuseOverrideRecords = true;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await main().findByText(GAP_SENTENCE, undefined, LOAD);
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Print' })).toBeEnabled();
  });

  it('no text to print is never overridden: the refusal stays, with no button', async () => {
    open(GAPPY({ labelIngredientsText: undefined }));
    expect(await main().findByText(GAP_SENTENCE, undefined, LOAD)).toBeInTheDocument();
    expect(main().getByText(/no label ingredients text yet/)).toBeInTheDocument();
    noAnyway();
  });

  it('no rows at all: the no-weight refusal, no button', async () => {
    open(cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [] }));
    expect(await main().findByText('This recipe has no ingredients with a weight.', undefined, LOAD)).toBeInTheDocument();
    noAnyway();
  });

  it('allergens off stays blocked, with no button', async () => {
    open(GAPPY(), { location: { country: 'IT', showAllergens: false } });
    expect(await main().findByText(/does not track allergens/, undefined, LOAD)).toBeInTheDocument();
    noAnyway();
  });

  it('no country stays blocked, with no button', async () => {
    open(GAPPY(), { location: {} });
    expect(await main().findByText(/nobody has said which country/, undefined, LOAD)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ a layout refusal is never overridden: a text that does not fit offers no button at all, and nothing is recorded', async () => {
    const { source } = open(GAPPY({ labelIngredientsText: `${CLEAN_TEXT} ${'zucchero '.repeat(400)}` }));
    await main().findByText(GAP_SENTENCE, undefined, LOAD);
    expect(await main().findByText('This label cannot be printed as it is', undefined, LOAD)).toBeInTheDocument();
    noAnyway();
    expect(main().queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
    expect(source.labelOverrides).toEqual([]);
  });

  it('⚠️ the text is held against the declared allergens of an incomplete sub-recipe too, as on the standard label', async () => {
    const sub = { id: 'sub', name: 'Filling', ingredients: [row('Milk', 'milk'), row('Mystery')] };
    const parent = cake({ labelIngredientsText: 'farina di GRANO, zucchero', ingredients: [row('Flour', 'flour'), { label: 'Filling', grams: 100, unit: 'g', refId: 'sub', kind: 'recipe' }] });
    const { user, source } = open(parent, { others: [sub] });
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(await main().findByText(/Mise holds this recipe as containing Latte/, undefined, LOAD)).toBeInTheDocument();
    expect(source.labelOverrides[0]!.missing).toContain('Latte');
  });

  it('⚠️ the confirmation covers the label in front of the person: a recipe that gains an undeclared row asks again', async () => {
    const { user, source } = open(GAPPY());
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(await main().findByText('Label not complete', undefined, LOAD)).toBeInTheDocument();
    act(() => {
      source.recipes.set('cake', { ...GAPPY(), ingredients: [row('Flour', 'flour'), row('Mystery'), row('Saffron')] });
      source.push();
    });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    expect(await anywayButton()).toBeInTheDocument();
  });

  it('after the question the focus is not left on the page', async () => {
    const { user } = open(GAPPY());
    await user.click(await anywayButton());
    await answer(user, 'Print');
    await main().findByText('Label not complete', undefined, LOAD);
    await waitFor(() => { expect(document.activeElement).not.toBe(document.body); });
  });
});

describe('after the choice the label is really drawn', () => {
  it('⚠️ the canvas is painted and the size note shows once «Print» is confirmed', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: (80 * 96) / 25.4 } as DOMRect);
    const { user } = open(GAPPY());
    await user.click(await anywayButton());
    expect(canvas.paint).not.toHaveBeenCalled();
    await answer(user, 'Print');
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    await waitFor(() => { expect(canvas.paint).toHaveBeenCalled(); });
    expect(await main().findByText('Actual size — 80 × 60 mm')).toBeInTheDocument();
  });

  it('⚠️ the button needs no weighted LINKED row: every row unlinked, a typed text, and it is offered', async () => {
    open(cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Mystery'), row('Vanilla')] }));
    expect(await main().findByText(/2 ingredients are not declared/, undefined, LOAD)).toBeInTheDocument();
    expect(await anywayButton()).toBeInTheDocument();
  });

  it('⚠️ a new undeclared row INSIDE a sub-recipe asks again; the sub-recipe deleted turns it off and refuses', async () => {
    const sub = { id: 'sub', name: 'Filling', ingredients: [row('Milk', 'milk'), row('Mystery')] };
    const parent = cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Flour', 'flour'), { label: 'Filling', grams: 100, unit: 'g', refId: 'sub', kind: 'recipe' }] });
    const { user, source } = open(parent, { others: [sub] });
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(await main().findByText('Label not complete', undefined, LOAD)).toBeInTheDocument();
    act(() => { source.recipes.set('sub', { ...sub, ingredients: [...sub.ingredients, row('Cinnamon')] }); source.push(); });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    await user.click(await anywayButton());
    await answer(user, 'Print');
    expect(await main().findByText('Label not complete', undefined, LOAD)).toBeInTheDocument();
    act(() => { source.recipes.delete('sub'); source.push(); });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    noAnyway();
  });
});

describe('errors in the text of a complete recipe', () => {
  const LOWER = () => cake({ labelIngredientsText: 'farina di GRANO, latte, zucchero' });

  it('Print is off, as before, and a person who runs the place is offered «Print anyway» inside the errors', async () => {
    open(LOWER());
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Print' })).toBeDisabled();
    expect(await anywayButton()).toBeInTheDocument();
  });

  it('an employee sees the errors and no button', async () => {
    open(LOWER(), { session: EMPLOYEE });
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Print' })).toBeDisabled();
    noAnyway();
  });

  it('⚠️ after the question the errors no longer stop Print, the record carries the check’s sentence, and the errors stay on screen', async () => {
    const { user, source } = open(LOWER());
    await main().findByRole('img', { name: PREVIEW }, LOAD);
    await user.click(await anywayButton());
    await answer(user, 'Print');
    await waitFor(() => { expect(main().getByRole('button', { name: 'Print' })).toBeEnabled(); });
    expect(source.labelOverrides).toHaveLength(1);
    expect(source.labelOverrides[0]!.missing).toBe('“latte” is an allergen written in small letters: write it in CAPITALS.; Mise holds this recipe as containing Latte, but the text never says it in CAPITALS.');
    expect(source.labelOverrides[0]!.model).toBe('logo');
    expect(main().getByText('Label not complete')).toBeInTheDocument();
    expect(main().getByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
    noAnyway();
  });
});
