import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { overrideBasisOf } from '@mise/shared/label-override';
import { composeIngredientLine } from '@mise/shared/label-pack-text';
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
  sheetHeight = 100;
  act(() => { closePrintHost(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'clipboard');
  window.localStorage.clear();
});

const STAMP = '2026-01-01';
const NUTRITION = { kj: 1000, kcal: 240, fat: 2, saturates: 1, carbs: 50, sugars: 3, protein: 8, salt: 0.5 };
const ingredient = (id: string, name: string, fields: Record<string, unknown> = {}): StoredDoc => ({ id, name, ...fields });
// ⚠️ The pack texts: an Italian venue's label is written from them (30 Nov 2026), so every ingredient of a complete recipe has one.
const PACKS: Record<string, string> = { flour: 'farina di grano', milk: 'latte', salt: 'sale' };
const declared = (id: string, name: string, allergens: string[]): StoredDoc =>
  ingredient(id, name, { allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION, packIngredients: PACKS[id] });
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

async function openLabel(recipe: StoredDoc, options: { location?: Record<string, unknown>; session?: Record<string, unknown>; others?: StoredDoc[] } = {}) {
  const lang = 'en';
  stubLayout();
  const source = fakeRecipesSource({ recipes: [recipe, ...(options.others ?? [])], ingredients: INGREDIENTS });
  const view = renderRecipes(`/recipes/${recipe.id}/label`, { source, lang, session: { location: options.location ?? GB, language: lang, ...options.session } });
  await screen.findByRole('group', { name: /^(What the label shows|Cosa mostra l’etichetta)$/ }, LOAD);
  return { ...view, source };
}

// The height the stubbed sheet reports; raised by a test of a label that does not fit.
let sheetHeight = 100;

function stubLayout() {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 400);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => sheetHeight);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 287);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 192);
}

const main = () => within(screen.getByRole('main'));
// Offered only once the label has been laid out and measured, so it arrives a moment after the refusal.
const anywayButton = () => main().findByRole('button', { name: 'Print anyway' });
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
    expect(await anywayButton()).toBeInTheDocument();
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
    await user.click(await anywayButton());
    expect(within(await dialog('Print on your responsibility?')).getByText('The label may not declare every allergen.')).toBeInTheDocument();
    await answer(user, 'Print on your responsibility?', 'Cancel');
    expect(source.labelOverrides).toEqual([]);
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
    await user.click(await anywayButton());
    expect(await dialog('Print on your responsibility?')).toBeInTheDocument();
  });

  it('⚠️ «Print» records the exact fields, lists the undeclared by name WITHOUT emphasis, keeps «Contains» to the declared, and says on screen it is not complete', async () => {
    const { user, source } = await openLabel(ONE_GAP);
    await user.click(await anywayButton());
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
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user, source } = await openLabel(ONE_GAP);
    source.refuseOverrideRecords = true;
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('an undeclared ingredient that is merely unchecked is listed without claiming anything about it', async () => {
    const { user } = await openLabel(YEASTY);
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    const card = within(document.querySelector('[class*="_card_"]') as HTMLElement);
    expect(await card.findByText('Yeast')).toBeInTheDocument();
    expect(card.getByText('Yeast').className).not.toMatch(/allergen/);
  });
});


const subRow = { label: 'Filling', grams: 100, unit: 'g', refId: 'sub', kind: 'recipe' };
const SUB = recipeDoc('sub', 'Filling', [row('Milk', 'milk', 100), row('Rum essence')]);
const WITH_SUB = recipeDoc('tart', 'Tart', [row('Flour', 'flour', 300), subRow]);

describe('«Print anyway» follows the recipe and the paper', () => {

  it('⚠️ an unlinked row INSIDE a sub-recipe is named on the label printed anyway', async () => {
    const { user } = await openLabel(WITH_SUB, { others: [SUB] });
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    const card = within(document.querySelector('[class*="_card_"]') as HTMLElement);
    expect(await card.findByText('Rum essence')).toBeInTheDocument();
    expect(card.getByText('Rum essence').className).not.toMatch(/allergen/);
    expect(card.getByText('Milk').className).toMatch(/allergen/);
  });

  it('⚠️ a sub-recipe that is not there keeps the refusal: no button', async () => {
    await openLabel(recipeDoc('tart2', 'Tart', [row('Flour', 'flour', 300), subRow, row('Vanilla')]));
    expect(await main().findByText(/ingredients? (is|are) not declared/)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ a recipe that contains itself keeps the refusal: no button', async () => {
    await openLabel(recipeDoc('loop', 'Loop', [row('Flour', 'flour', 300), { label: 'Itself', grams: 10, unit: 'g', refId: 'loop', kind: 'recipe' }]));
    expect(await main().findByText(/ingredients? (is|are) not declared/)).toBeInTheDocument();
    noAnyway();
  });

  it('⚠️ the confirmation covers the label in front of the person: a recipe that gains an undeclared row asks again', async () => {
    const { user, source } = await openLabel(ONE_GAP);
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    act(() => {
      source.recipes.set('gap1', { ...ONE_GAP, ingredients: [...(ONE_GAP.ingredients as unknown[]), row('Saffron')] });
      source.push();
    });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    expect(await main().findByText(/2 ingredients are not declared/)).toBeInTheDocument();
    expect(await anywayButton()).toBeInTheDocument();
  });

  it('⚠️ going back to an earlier identical label asks again: the confirmation is consumed by any change', async () => {
    const { user, source } = await openLabel(ONE_GAP);
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    act(() => { source.recipes.set('gap1', { ...ONE_GAP, ingredients: [...(ONE_GAP.ingredients as unknown[]), row('Saffron')] }); source.push(); });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    act(() => { source.recipes.set('gap1', ONE_GAP); source.push(); });
    expect(await anywayButton()).toBeInTheDocument();
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
  });

  it('⚠️ a new undeclared row INSIDE a sub-recipe asks again, and the sub-recipe deleted refuses the label again', async () => {
    const { user, source } = await openLabel(WITH_SUB, { others: [SUB] });
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    act(() => { source.recipes.set('sub', { ...SUB, ingredients: [...(SUB.ingredients as unknown[]), row('Cinnamon')] }); source.push(); });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    act(() => { source.recipes.delete('sub'); source.push(); });
    await waitFor(() => { expect(main().queryByText('Label not complete')).not.toBeInTheDocument(); });
    noAnyway();
  });

  it('a sub-recipe with no rows is named by its row on the label printed anyway', async () => {
    const empty = recipeDoc('sub', 'Empty filling', []);
    const { user } = await openLabel(recipeDoc('tart3', 'Tart', [row('Flour', 'flour', 300), subRow, row('Vanilla')]), { others: [empty] });
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    const card = within(document.querySelector('[class*="_card_"]') as HTMLElement);
    expect(await card.findByText('Filling')).toBeInTheDocument();
  });

  it('an employee with no stored line gets no empty panel', async () => {
    await openLabel(COMPLETE(), { location: IT, session: EMPLOYEE });
    await main().findByRole('button', { name: 'Copy the text' });
    expect(document.querySelector('[class*="_panel_"]')).toBeNull();
  });

  it('⚠️ a label that would not fit the paper offers no button and writes no record', async () => {
    sheetHeight = 900;
    const { source } = await openLabel(ONE_GAP);
    expect(await main().findByText(GAP_SENTENCE)).toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
    noAnyway();
    expect(source.labelOverrides).toEqual([]);
  });

  it('after the question the focus is not left on the page', async () => {
    const { user } = await openLabel(ONE_GAP);
    await user.click(await anywayButton());
    await answer(user, 'Print on your responsibility?', 'Print');
    await main().findByText('Label not complete');
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('the ingredients line written by hand', () => {
  // The automatic line of an Italian venue is the one composed from the pack texts (the hand-edit fingerprint and the box's prefill).
  const AUTO = () => {
    const tables = { ingredients: new Map(INGREDIENTS.map(doc => [doc.id, doc])), recipes: new Map() };
    const label = buildLabel(COMPLETE(), tables);
    return label.ok ? composeIngredientLine(label, tables).line : '';
  };
  // The line the names made before the pack texts: what a hand-written line saved earlier was fingerprinted against.
  const NAMES = () => ingredientLine(buildLabel(COMPLETE(), { ingredients: new Map(INGREDIENTS.map(doc => [doc.id, doc])), recipes: new Map() }));
  const STORED = (text = 'farina di GRANO, LATTE, sale') => COMPLETE({ labelIngredientsOverride: text, labelIngredientsBasis: overrideBasisOf(AUTO()) });
  const STALE = () => COMPLETE({ labelIngredientsOverride: 'farina di GRANO, LATTE, sale', labelIngredientsBasis: 'deadbeef' });
  // The editor is a dialog above the page, with one text box per ingredient (the page behind it is hidden from the tree while it is open).
  const editor = () => within(screen.getByRole('dialog', { name: 'Ingredients on the label' }));
  const boxes = () => editor().getAllByRole('textbox') as HTMLTextAreaElement[];
  const values = () => boxes().map(box => box.value);
  const noEditor = () => { expect(screen.queryByRole('dialog', { name: 'Ingredients on the label' })).not.toBeInTheDocument(); };
  const SAVE_ASK = 'Save the hand-written text?';
  const manager = (recipe: StoredDoc) => openLabel(recipe, { location: IT, session: MANAGER });
  const openEditor = async (user: User) => { await user.click(await main().findByRole('button', { name: 'Edit by hand' })); };

  it('is offered to a person who runs the place only, and never on a cake (CakeLabelView.spec)', async () => {
    await openLabel(COMPLETE(), { location: IT, session: EMPLOYEE });
    await main().findByRole('button', { name: 'Copy the text' });
    expect(editButton()).toBeNull();
  });

  it('⚠️ is offered only where the text can be checked: a venue whose labels are not Italian has no «Edit by hand»', async () => {
    await openLabel(COMPLETE(), { session: MANAGER });
    await main().findByRole('button', { name: 'Copy the text' });
    expect(editButton()).toBeNull();
  });

  it('⚠️ a line already stored for such a venue is NOT printed: the automatic line is, with no chip and no check', async () => {
    await openLabel(STORED('flour, latte'), { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredients: Flour, Milk, Salt.'); });
    expect(main().queryByText('Edited by hand')).not.toBeInTheDocument();
    expect(main().queryByText('The text check only reads Italian labels, so this text was not checked.')).not.toBeInTheDocument();
    expect(editButton()).toBeNull();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('a manager opens a dialog with one row per ingredient of the automatic line, allergens in capitals, and Cancel with no change closes it without asking', async () => {
    const { user } = await manager(COMPLETE());
    await openEditor(user);
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale']);
    expect(AUTO()).toBe('Farina di GRANO, LATTE, sale');
    expect(NAMES()).toBe('FLOUR, MILK, Salt');
    await user.click(editor().getByRole('button', { name: 'Cancel' }));
    noEditor();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(editButton());
  });

  it('⚠️ works on a COPY: nothing is written until Save, and Cancel with changes asks first', async () => {
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.clear(boxes()[0]!);
    await user.type(boxes()[0]!, 'farina di GRANO');
    expect(recordedWrites(source)).toEqual([]);
    await user.click(editor().getByRole('button', { name: 'Cancel' }));
    await answer(user, 'Discard changes?', 'Cancel');
    expect(values()).toEqual(['farina di GRANO', 'LATTE', 'sale']);
    await user.click(editor().getByRole('button', { name: 'Cancel' }));
    await answer(user, 'Discard changes?', 'Discard');
    noEditor();
    expect(recordedWrites(source)).toEqual([]);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('⚠️ every other way out asks before throwing a changed copy away: ×, Escape, and the router leaving the screen', async () => {
    const { user, router } = await manager(COMPLETE());
    await openEditor(user);
    await user.type(boxes()[2]!, ' fino');
    await user.click(editor().getByRole('button', { name: 'Close' }));
    await answer(user, 'Discard changes?', 'Cancel');
    expect(values()[2]).toBe('sale fino');
    // The question hands the focus back a frame after it closes; a key pressed before that goes to the page, not to the editor.
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Ingredients on the label' }).contains(document.activeElement)).toBe(true);
    });
    await user.keyboard('{Escape}');
    await answer(user, 'Discard changes?', 'Cancel');
    expect(values()[2]).toBe('sale fino');
    await act(async () => { void router.navigate('/recipes'); });
    await answer(user, 'Discard changes?', 'Cancel');
    expect(router.state.location.pathname).toBe('/recipes/bread/label');
    await act(async () => { void router.navigate('/recipes'); });
    await answer(user, 'Discard changes?', 'Discard');
    await waitFor(() => { expect(router.state.location.pathname).not.toBe('/recipes/bread/label'); });
  });

  it('⚠️ Save asks first (it is printed on the person’s responsibility); Cancel in the question writes nothing', async () => {
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.type(boxes()[2]!, ' fino');
    await user.click(editor().getByRole('button', { name: 'Save' }));
    expect(within(await dialog(SAVE_ASK)).getByText('You print it on your own responsibility.')).toBeInTheDocument();
    await answer(user, SAVE_ASK, 'Cancel');
    expect(recordedWrites(source)).toEqual([]);
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale fino']);
  });

  it('⚠️ Save stores the text with the fingerprint of today’s automatic line, ALONE, and the label prints it with the allergen words bold', async () => {
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.clear(boxes()[2]!);
    await user.type(boxes()[2]!, 'sale fino.');
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await answer(user, SAVE_ASK, 'Save');
    expect(recordedWrites(source).at(-1)).toEqual({
      id: 'bread', data: { labelIngredientsOverride: 'Farina di GRANO, LATTE, sale fino', labelIngredientsBasis: overrideBasisOf(AUTO()) },
    });
    noEditor();
    expect(await main().findByText('Edited by hand')).toBeInTheDocument();
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Farina di GRANO, LATTE, sale fino.'); });
    const bold = [...sheet()!.querySelectorAll('.lab-sheet-ing--allergen')].map(node => node.textContent);
    expect(bold).toEqual(['GRANO', 'LATTE']);
    // «Contains» and the nutrition stay the automatic ones.
    expect(sheet()!.textContent).toContain('Contiene:');
    expect(document.activeElement).not.toBe(document.body);
  });

  it('⚠️ a save the database refuses gives the typed text back in the box', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.clear(boxes()[2]!);
    await user.type(boxes()[2]!, 'sale fino');
    source.refuseRecipeWrites.save = true;
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await answer(user, SAVE_ASK, 'Save');
    await waitFor(() => { expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale fino']); });
    expect(screen.queryByText('Edited by hand')).not.toBeInTheDocument();
  });

  it('⚠️ a LATE refusal does not overwrite what was typed since', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.clear(boxes()[2]!);
    await user.type(boxes()[2]!, 'sale fino');
    const release = source.holdRecipeWrites();
    source.refuseRecipeWrites.save = true;
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await answer(user, SAVE_ASK, 'Save');
    await user.click(await main().findByRole('button', { name: 'Edit by hand' }));
    await user.type(boxes()[2]!, ' e pepe');
    release();
    await waitFor(() => { expect(screen.queryByText('Edited by hand')).not.toBeInTheDocument(); });
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale fino e pepe']);
  });

  it('⚠️ the copy survives the body being replaced while the screen stays open', async () => {
    const { user, source } = await manager(COMPLETE());
    await openEditor(user);
    await user.type(boxes()[2]!, ' fino');
    act(() => { source.labelConfig = { template: 'logo' }; source.push(); });
    await waitFor(() => { noEditor(); });
    act(() => { source.labelConfig = null; source.push(); });
    await waitFor(() => { expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale fino']); });
  });

  it('what is copied says what the paper says', async () => {
    const { user } = await manager(STORED());
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await main().findByRole('button', { name: 'Copy the text' }));
    expect(writeText.mock.calls[0]![0]).toContain('Ingredienti: farina di GRANO, LATTE, sale.');
    expect(writeText.mock.calls[0]![0]).toContain('Contiene:');
  });

  it('⚠️ every person sees that the line is hand-written; only a manager can touch it', async () => {
    await openLabel(STORED(), { location: IT, session: EMPLOYEE });
    expect(await main().findByText('Edited by hand')).toBeInTheDocument();
    expect(editButton()).toBeNull();
    expect(main().queryByText('The recipe changed after your edit')).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('⚠️ a recipe changed after the edit, seen by an employee: the old line, «Ask the manager», no buttons, and Print, Copy and Send held back', async () => {
    await openLabel(STALE(), { location: IT, session: EMPLOYEE });
    expect(await main().findByText('Edited by hand')).toBeInTheDocument();
    expect(main().getByText('The recipe changed after your edit')).toBeInTheDocument();
    expect(main().getByText('Ask the manager')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Keep my text' })).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Rebuild from the recipe' })).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeDisabled(); });
    expect(main().getByRole('button', { name: 'Copy the text' })).toBeDisabled();
    expect(main().getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('⚠️ a recipe changed after the edit, seen by a manager, says so, offers both ways, and Print stays possible', async () => {
    const { user, source } = await manager(STALE());
    expect(await main().findByText('The recipe changed after your edit')).toBeInTheDocument();
    expect(main().queryByText('Ask the manager')).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    // Keep: asks, then today's fingerprint, the same text.
    await user.click(main().getByRole('button', { name: 'Keep my text' }));
    await answer(user, SAVE_ASK, 'Save');
    expect(recordedWrites(source).at(-1)).toEqual({
      id: 'bread', data: { labelIngredientsOverride: 'farina di GRANO, LATTE, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) },
    });
    await waitFor(() => { expect(main().queryByText('The recipe changed after your edit')).not.toBeInTheDocument(); });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('⚠️ «Rebuild from the recipe» asks, and only then removes the text and its fingerprint together', async () => {
    const { user, source } = await manager(STALE());
    await user.click(await main().findByRole('button', { name: 'Rebuild from the recipe' }));
    expect(within(await dialog('Rebuild from the recipe')).getByText('Your text will be deleted.')).toBeInTheDocument();
    await answer(user, 'Rebuild from the recipe', 'Cancel');
    expect(recordedWrites(source)).toEqual([]);
    await user.click(main().getByRole('button', { name: 'Rebuild from the recipe' }));
    await answer(user, 'Rebuild from the recipe', 'Rebuild from the recipe');
    expect(recordedWrites(source).at(-1)).toEqual({ id: 'bread', data: { labelIngredientsOverride: null, labelIngredientsBasis: null } });
    await waitFor(() => { expect(main().queryByText('Edited by hand')).not.toBeInTheDocument(); });
    expect(document.activeElement).not.toBe(document.body);
  });

  it('saving an emptied box asks to go back to the recipe text and removes the line; saving the automatic text again stores nothing', async () => {
    const { user, source } = await manager(STORED());
    await openEditor(user);
    for (const name of ['Remove «farina di GRANO»', 'Remove «LATTE»', 'Remove «sale»']) await user.click(editor().getByRole('button', { name }));
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await answer(user, 'Go back to the recipe text?', 'Save');
    expect(recordedWrites(source).at(-1)).toEqual({ id: 'bread', data: { labelIngredientsOverride: null, labelIngredientsBasis: null } });
    await waitFor(() => { expect(main().queryByText('Edited by hand')).not.toBeInTheDocument(); });
    const before = recordedWrites(source).length;
    await user.click(main().getByRole('button', { name: 'Edit by hand' }));
    await user.click(editor().getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    noEditor();
    expect(recordedWrites(source)).toHaveLength(before);
  });

  describe('the allergen check of the typed line (Italian venues, as on the image label)', () => {
    const LOWER = () => COMPLETE({ labelIngredientsOverride: 'farina di GRANO, latte, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) });

    it('⚠️ an ERROR stops Print and Copy; a manager may print anyway after the question, and the record carries the sentence', async () => {
      const { user, source } = await openLabel(LOWER(), { location: IT, session: MANAGER });
      expect(await main().findByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeDisabled(); });
      expect(main().getByRole('button', { name: /^(Copy the text|Copia il testo)$/ })).toBeDisabled();
      await user.click(await anywayButton());
      await answer(user, 'Print on your responsibility?', 'Print');
      await waitFor(() => { expect(printButton()).toBeEnabled(); });
      expect(source.labelOverrides).toHaveLength(1);
      expect(source.labelOverrides[0]).toMatchObject({ recipeId: 'bread', model: 'standard', by: 'u1' });
      expect(String(source.labelOverrides[0]!.missing)).toContain('“latte” is an allergen written in small letters');
      expect(main().getByText('Label not complete')).toBeInTheDocument();
    });

    it('an employee sees the errors, a disabled Print and no button', async () => {
      await openLabel(LOWER(), { location: IT, session: EMPLOYEE });
      expect(await main().findByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeDisabled(); });
      noAnyway();
    });

    it('a clean text prints with no question', async () => {
      await openLabel(COMPLETE({ labelIngredientsOverride: 'farina di GRANO, LATTE, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) }), { location: IT, session: MANAGER });
      expect(await main().findByText('Nothing found in the text.')).toBeInTheDocument();
      await waitFor(() => { expect(printButton()).toBeEnabled(); });
    });
  });
});
