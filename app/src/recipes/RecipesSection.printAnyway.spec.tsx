import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { overrideBasisOf } from '@mise/shared/label-override';
import { buildLabel, ingredientLine } from '@mise/shared/recipe-label-model';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';
import { closePrintHost } from './printHost';

// «Print anyway» and the hand-written ingredients line on the STANDARD label (step 1b, 30 Nov 2026). The paper is the real model's;
// jsdom lays nothing out, so the browser's measurement is stubbed as in RecipesSection.label.spec.tsx.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  act(() => { closePrintHost(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
  window.localStorage.clear();
});

const STAMP = '2026-01-01';
const NUTRITION = { kj: 1000, kcal: 240, fat: 2, saturates: 1, carbs: 50, sugars: 3, protein: 8, salt: 0.5 };
const ingredient = (id: string, name: string, fields: Record<string, unknown> = {}): StoredDoc => ({ id, name, ...fields });
const declared = (id: string, name: string, allergens: string[]): StoredDoc =>
  ingredient(id, name, { allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION });
const INGREDIENTS = [
  declared('flour', 'Flour', ['gluten-wheat']), declared('milk', 'Milk', ['milk']), declared('salt', 'Salt', []),
  ingredient('yeast', 'Yeast', { allergens: [] }),
];
const row = (label: string, refId?: string, grams = 100) => ({ label, grams, unit: 'g', ...(refId === undefined ? {} : { refId }) });
const recipeDoc = (id: string, name: string, ingredients: unknown[], extra: Record<string, unknown> = {}): StoredDoc => ({ id, name, ingredients, ...extra });

const COMPLETE = (extra: Record<string, unknown> = {}) => recipeDoc('bread', 'Bread', [row('Flour', 'flour', 500), row('Milk', 'milk', 300), row('Salt', 'salt', 10)], extra);
const ONE_GAP = recipeDoc('gap1', 'One gap', [row('Flour', 'flour', 500), row('Mystery')]);
const YEASTY = recipeDoc('gap2', 'Yeasty', [row('Flour', 'flour', 500), row('Yeast', 'yeast', 5)]);
const NO_WEIGHT = recipeDoc('nowt', 'No weight', [row('Flour', 'flour', 0)]);
const GAP_NO_WEIGHT = recipeDoc('nowt2', 'Gap, no weight', [row('Flour', 'flour', 0), row('Mystery', undefined, 0)]);

const GB = { country: 'GB' };
const IT = { country: 'IT' };
const EMPLOYEE = { role: 'staff', canManage: false, isOwner: false } as const;
const MANAGER = { role: 'manager', canManage: true, isOwner: false } as const;

async function openLabel(recipe: StoredDoc, options: { location?: Record<string, unknown>; session?: Record<string, unknown> } = {}) {
  const lang = 'en';
  const source = fakeRecipesSource({ recipes: [recipe], ingredients: INGREDIENTS });
  const view = renderRecipes(`/recipes/${recipe.id}/label`, { source, lang, session: { location: options.location ?? GB, language: lang, ...options.session } });
  await screen.findByRole('group', { name: /^(What the label shows|Cosa mostra l’etichetta)$/ }, LOAD);
  return { ...view, source };
}

function stubLayout() {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 400);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 287);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 192);
}

const main = () => within(screen.getByRole('main'));
const anywayButton = () => main().getByRole('button', { name: 'Print anyway' });
const noAnyway = () => { expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument(); };
const editButton = () => main().queryByRole('button', { name: 'Edit by hand' });
const printButton = () => main().getByRole('button', { name: /^(Print|Print dialog|Stampa|Finestra di stampa)$/ });
const sheet = () => document.querySelector('.lab-preview .lab-sheet') as HTMLElement | null;
const dialog = (name: string) => screen.findByRole('alertdialog', { name });
const GAP_SENTENCE = '1 ingredient is not declared. The recipe screen lists them.';
type User = Awaited<ReturnType<typeof openLabel>>['user'];
const answer = async (user: User, title: string, button: string) => {
  await user.click(within(await dialog(title)).getByRole('button', { name: button }));
};
const recordedWrites = (source: Awaited<ReturnType<typeof openLabel>>['source']) => source.recipeWrites.filter(write => write.data !== undefined);

describe('«Print anyway» under an undeclared ingredient', () => {
  it('a manager sees it under the refusal; an employee sees the refusal alone, as before', async () => {
    await openLabel(ONE_GAP, { session: MANAGER });
    expect(await main().findByText(GAP_SENTENCE)).toBeInTheDocument();
    expect(anywayButton()).toBeInTheDocument();
  });

  it('an employee: no button', async () => {
    await openLabel(ONE_GAP, { session: EMPLOYEE });
    expect(await main().findByText(GAP_SENTENCE)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ nothing with a weight is never overridden', async () => {
    await openLabel(NO_WEIGHT);
    expect(await main().findByText('This recipe has no ingredients with a weight.')).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ a recipe with an undeclared ingredient and no weight at all keeps its refusal: nothing to print, no button', async () => {
    await openLabel(GAP_NO_WEIGHT);
    expect(await main().findByText(GAP_SENTENCE)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ allergens switched off is never overridden', async () => {
    await openLabel(ONE_GAP, { location: { ...GB, showAllergens: false } });
    expect(await main().findByText(/does not track allergens/)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ no country is never overridden', async () => {
    await openLabel(ONE_GAP, { location: {} });
    expect(await main().findByText(/nobody has said which country/)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ is asked EVERY time: Cancel writes nothing and the question comes back', async () => {
    const { user, source } = await openLabel(ONE_GAP);
    await user.click(anywayButton());
    expect(within(await dialog('Print on your responsibility?')).getByText('The label may not declare every allergen.')).toBeInTheDocument();
    await answer(user, 'Print on your responsibility?', 'Cancel');
    expect(source.labelOverrides).toEqual([]);
    expect(sheet()).toBeNull();
    await user.click(anywayButton());
    expect(await dialog('Print on your responsibility?')).toBeInTheDocument();
  });

  it('⚠️ «Print» records the exact fields, lists the undeclared by name WITHOUT emphasis, keeps «Contains» to the declared, and says on screen it is not complete', async () => {
    stubLayout();
    const { user, source } = await openLabel(ONE_GAP);
    await user.click(anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    expect(source.labelOverrides).toEqual([{ recipeId: 'gap1', recipeName: 'One gap', model: 'standard', missing: 'Mystery', by: 'u1' }]);
    const card = within(document.querySelector('[class*="_card_"]') as HTMLElement);
    expect(await card.findByText('Mystery')).toBeInTheDocument();
    expect(card.getByText('Mystery').className).not.toMatch(/allergen/);
    expect(card.getByText('Flour').className).toMatch(/allergen/);
    expect(card.getByText('Contains: Wheat')).toBeInTheDocument();
    expect(main().getByText('Label not complete')).toBeInTheDocument();
    // ON SCREEN ONLY: never on the paper.
    expect(sheet()!.textContent).not.toContain('Label not complete');
    expect(sheet()!.textContent).toContain('Mystery');
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    noAnyway();
  });

  it('a record the database refuses never stops the print', async () => {
    stubLayout();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user, source } = await openLabel(ONE_GAP);
    source.refuseOverrideRecords = true;
    await user.click(anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('an undeclared ingredient that is merely unchecked is listed without claiming anything about it', async () => {
    stubLayout();
    const { user } = await openLabel(YEASTY);
    await user.click(anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    const card = within(document.querySelector('[class*="_card_"]') as HTMLElement);
    expect(await card.findByText('Yeast')).toBeInTheDocument();
    expect(card.getByText('Yeast').className).not.toMatch(/allergen/);
  });
});

describe('the ingredients line written by hand', () => {
  const AUTO = () => ingredientLine(buildLabel(COMPLETE(), {
    ingredients: new Map(INGREDIENTS.map(doc => [doc.id, doc])), recipes: new Map(),
  }));

  it('is offered to a person who runs the place only, and never on a cake (CakeLabelView.spec)', async () => {
    await openLabel(COMPLETE(), { session: EMPLOYEE });
    expect(editButton()).toBeNull();
  });

  it('a manager opens a box prefilled with the automatic line, allergens in capitals, and Cancel with no change closes it without asking', async () => {
    const { user } = await openLabel(COMPLETE(), { session: MANAGER });
    await user.click(editButton()!);
    const box = main().getByRole('textbox', { name: 'Ingredients on the label' });
    expect(box).toHaveValue(AUTO());
    expect(AUTO()).toBe('FLOUR, MILK, Salt');
    await user.click(main().getByRole('button', { name: 'Cancel' }));
    expect(main().queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('⚠️ works on a COPY: nothing is written until Save, and Cancel with changes asks first', async () => {
    const { user, source } = await openLabel(COMPLETE(), { session: MANAGER });
    await user.click(editButton()!);
    const box = main().getByRole('textbox', { name: 'Ingredients on the label' });
    await user.clear(box);
    await user.type(box, 'farina di GRANO');
    expect(recordedWrites(source)).toEqual([]);
    await user.click(main().getByRole('button', { name: 'Cancel' }));
    await answer(user, 'Discard changes?', 'Cancel');
    expect(main().getByRole('textbox', { name: 'Ingredients on the label' })).toHaveValue('farina di GRANO');
    await user.click(main().getByRole('button', { name: 'Cancel' }));
    await answer(user, 'Discard changes?', 'Discard');
    expect(main().queryByRole('textbox')).not.toBeInTheDocument();
    expect(recordedWrites(source)).toEqual([]);
  });

  it('⚠️ the screen’s own Back asks before throwing a changed copy away', async () => {
    const { user, router } = await openLabel(COMPLETE(), { session: MANAGER });
    await user.click(editButton()!);
    await user.type(main().getByRole('textbox', { name: 'Ingredients on the label' }), ' e sale');
    await user.click(main().getByRole('button', { name: 'Back' }));
    await answer(user, 'Discard changes?', 'Cancel');
    expect(router.state.location.pathname).toBe('/recipes/bread/label');
    await user.click(main().getByRole('button', { name: 'Back' }));
    await answer(user, 'Discard changes?', 'Discard');
    await waitFor(() => { expect(router.state.location.pathname).not.toBe('/recipes/bread/label'); });
  });

  it('⚠️ Save stores the text with the fingerprint of today’s automatic line, ALONE, and the label prints it with the allergen words bold', async () => {
    stubLayout();
    const { user, source } = await openLabel(COMPLETE(), { session: MANAGER });
    await user.click(editButton()!);
    const box = main().getByRole('textbox', { name: 'Ingredients on the label' });
    await user.clear(box);
    await user.type(box, 'farina di GRANO, LATTE, sale.');
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(recordedWrites(source).at(-1)).toEqual({
      id: 'bread', data: { labelIngredientsOverride: 'farina di GRANO, LATTE, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) },
    });
    expect(main().queryByRole('textbox')).not.toBeInTheDocument();
    expect(await main().findByText('Edited by hand')).toBeInTheDocument();
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredients: farina di GRANO, LATTE, sale.'); });
    const bold = [...sheet()!.querySelectorAll('.lab-sheet-ing--allergen')].map(node => node.textContent);
    expect(bold).toEqual(['GRANO', 'LATTE']);
    // «Contains» and the nutrition stay the automatic ones.
    expect(sheet()!.textContent).toContain('Contains: Wheat, Milk');
  });

  it('what is copied says what the paper says', async () => {
    stubLayout();
    const { user } = await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { session: MANAGER });
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(main().getByRole('button', { name: 'Copy the text' }));
    expect(writeText.mock.calls[0]![0]).toContain('Ingredients: farina di GRANO.');
    expect(writeText.mock.calls[0]![0]).toContain('Contains: Wheat, Milk');
  });

  it('every person sees a stored line printed and marked, but only a manager can touch it', async () => {
    await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { session: EMPLOYEE });
    expect(editButton()).toBeNull();
    expect(main().queryByText('The recipe changed after your edit')).not.toBeInTheDocument();
  });

  it('⚠️ a recipe changed after the edit says so, offers both ways, and Print stays possible', async () => {
    stubLayout();
    const { user, source } = await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: 'deadbeef' }), { session: MANAGER });
    expect(await main().findByText('The recipe changed after your edit')).toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    // Keep: today's fingerprint, the same text.
    await user.click(main().getByRole('button', { name: 'Keep my text' }));
    expect(recordedWrites(source).at(-1)).toEqual({
      id: 'bread', data: { labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: overrideBasisOf(AUTO()) },
    });
    await waitFor(() => { expect(main().queryByText('The recipe changed after your edit')).not.toBeInTheDocument(); });
  });

  it('⚠️ «Rebuild from the recipe» asks, and only then removes the text and its fingerprint together', async () => {
    const { user, source } = await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: 'deadbeef' }), { session: MANAGER });
    await user.click(await main().findByRole('button', { name: 'Rebuild from the recipe' }));
    expect(within(await dialog('Rebuild from the recipe')).getByText('Your text will be deleted.')).toBeInTheDocument();
    await answer(user, 'Rebuild from the recipe', 'Cancel');
    expect(recordedWrites(source)).toEqual([]);
    await user.click(main().getByRole('button', { name: 'Rebuild from the recipe' }));
    await answer(user, 'Rebuild from the recipe', 'Rebuild from the recipe');
    expect(recordedWrites(source).at(-1)).toEqual({ id: 'bread', data: { labelIngredientsOverride: null, labelIngredientsBasis: null } });
    await waitFor(() => { expect(main().queryByText('Edited by hand')).not.toBeInTheDocument(); });
  });

  it('saving an emptied box removes the line; saving the automatic text again stores nothing', async () => {
    const { user, source } = await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { session: MANAGER });
    await user.click(editButton()!);
    await user.clear(main().getByRole('textbox', { name: 'Ingredients on the label' }));
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(recordedWrites(source).at(-1)).toEqual({ id: 'bread', data: { labelIngredientsOverride: null, labelIngredientsBasis: null } });
    const before = recordedWrites(source).length;
    await user.click(editButton()!);
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(recordedWrites(source)).toHaveLength(before);
  });

  describe('the allergen check of the typed line (Italian venues, as on the image label)', () => {
    const LOWER = () => COMPLETE({ labelIngredientsOverride: 'farina di GRANO, latte, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) });

    it('⚠️ an ERROR stops Print and Copy; a manager may print anyway after the question, and the record carries the sentence', async () => {
      stubLayout();
      const { user, source } = await openLabel(LOWER(), { location: IT, session: MANAGER });
      expect(await main().findByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeDisabled(); });
      expect(main().getByRole('button', { name: /^(Copy the text|Copia il testo)$/ })).toBeDisabled();
      await user.click(anywayButton());
      await answer(user, 'Print on your responsibility?', 'Print');
      await waitFor(() => { expect(printButton()).toBeEnabled(); });
      expect(source.labelOverrides).toHaveLength(1);
      expect(source.labelOverrides[0]).toMatchObject({ recipeId: 'bread', model: 'standard', by: 'u1' });
      expect(String(source.labelOverrides[0]!.missing)).toContain('“latte” is an allergen written in small letters');
      expect(main().getByText('Label not complete')).toBeInTheDocument();
    });

    it('an employee sees the errors, a disabled Print and no button', async () => {
      stubLayout();
      await openLabel(LOWER(), { location: IT, session: EMPLOYEE });
      expect(await main().findByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeDisabled(); });
      noAnyway();
    });

    it('a clean text prints with no question', async () => {
      stubLayout();
      await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO, LATTE, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { location: IT, session: MANAGER });
      expect(await main().findByText('Nothing found in the text.')).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeEnabled(); });
    });

    it('a venue whose labels are not Italian gets the plain note, never an Italian check', async () => {
      stubLayout();
      await openLabel(COMPLETE({ labelIngredientsOverride: 'flour, latte', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { session: MANAGER });
      expect(await main().findByText('The text check only reads Italian labels, so this text was not checked.')).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeEnabled(); });
    });
  });
});
