import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { overrideBasisOf } from '@mise/shared/label-override';
import { buildLabel, ingredientLine } from '@mise/shared/recipe-label-model';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';
import { closePrintHost } from './printHost';

// The standard label's ingredients line, COMPOSED FROM THE PACK TEXTS (30 Nov 2026, the owner's «opzione A»): where the labels are Italian,
// each ingredient prints the list typed from its packaging, not its name. An ingredient with no usable pack text blocks the label, by
// name, with a door to its card; a manager may print anyway. Elsewhere the names, as ever. Made-up products only.

beforeAll(async () => {
  await import('./RecipesSection');
  await import('../suppliers/SuppliersSection');
}, 60_000);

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
const declared = (id: string, name: string, allergens: string[], extra: Record<string, unknown> = {}): StoredDoc =>
  ({ id, name, allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION, ...extra });
const row = (label: string, refId: string, grams: number) => ({ label, grams, unit: 'g', refId });
const recipeDoc = (id: string, name: string, ingredients: unknown[], extra: Record<string, unknown> = {}): StoredDoc => ({ id, name, ingredients, ...extra });

const FLOUR = declared('flour', 'Mix Gamma', ['gluten-wheat'], { packIngredients: 'farina di grano tenero' });
const MILK = declared('milk', 'Latte Delta', ['milk'], { packIngredients: 'latte' });
const SALT = declared('salt', 'Sale Delta', [], { packIngredients: 'sale' });
const ROWS = [row('Mix', 'flour', 500), row('Latte', 'milk', 300), row('Sale', 'salt', 10)];
const BREAD = (extra: Record<string, unknown> = {}) => recipeDoc('bread', 'Bread', ROWS, extra);

const GB = { country: 'GB' };
const IT = { country: 'IT' };
const EMPLOYEE = { role: 'staff', canManage: false, isOwner: false } as const;
const MANAGER = { role: 'manager', canManage: true, isOwner: false } as const;

function stubLayout() {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 400);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 287);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 192);
}

async function openLabel(recipe: StoredDoc, ingredients: StoredDoc[], options: { location?: Record<string, unknown>; session?: Record<string, unknown> } = {}) {
  stubLayout();
  const source = fakeRecipesSource({ recipes: [recipe], ingredients });
  const view = renderRecipes(`/recipes/${recipe.id}/label`, { source, lang: 'en', session: { location: options.location ?? IT, language: 'en', ...options.session } });
  await screen.findByRole('group', { name: /^What the label shows$/ }, LOAD);
  return { ...view, source };
}

const main = () => within(screen.getByRole('main'));
const sheet = () => document.querySelector('.lab-preview .lab-sheet') as HTMLElement | null;
const printButton = () => main().getByRole('button', { name: /^(Print|Print dialog)$/ });
const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;
const NAMES_LINE = () => ingredientLine(buildLabel(BREAD(), { ingredients: new Map([FLOUR, MILK, SALT].map(doc => [doc.id, doc])), recipes: new Map() }));

describe('an Italian venue prints the pack texts', () => {
  it('the sheet carries the composed line, the allergen words bold, no full stop doubled', async () => {
    await openLabel(BREAD(), [FLOUR, MILK, SALT], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Farina di GRANO tenero, LATTE, sale.'); });
    expect(sheet()!.textContent).not.toContain('Mix Gamma');
    expect([...sheet()!.querySelectorAll('.lab-sheet-ing--allergen')].map(node => node.textContent)).toEqual(['GRANO', 'LATTE']);
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('a pack typed in small letters prints its allergen words in capitals', async () => {
    const lower = declared('milk', 'Latte Delta', ['milk'], { packIngredients: 'latte intero' });
    await openLabel(BREAD(), [FLOUR, lower, SALT], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Farina di GRANO tenero, LATTE intero, sale.'); });
  });

  it('a multi-component pack with its name prints whole, and its trace sentence is not in the list nor an error', async () => {
    const mix = declared('flour', 'Mix Gamma', ['gluten-wheat'], { mayContain: ['soybeans'], packIngredients: 'Preparato per colomba (farina di grano tenero, zucchero, sale). Può contenere tracce di SOIA.' });
    await openLabel(BREAD(), [mix, MILK, SALT], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Preparato per colomba (farina di GRANO tenero, zucchero, sale), LATTE, sale.'); });
    expect(await main().findByText('Nothing found in the text.')).toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('what is copied says what the paper says', async () => {
    const { user } = await openLabel(BREAD(), [FLOUR, MILK, SALT], { session: MANAGER });
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await main().findByRole('button', { name: 'Copy the text' }));
    expect(writeText.mock.calls[0]![0]).toContain('Ingredienti: Farina di GRANO tenero, LATTE, sale.');
  });
});

describe('an ingredient with no usable pack text holds the label back', () => {
  const NO_PACK = declared('salt', 'Sale Delta', [], {});

  it('names it, says why, and a manager may open its card', async () => {
    const { user, router } = await openLabel(BREAD(), [FLOUR, MILK, NO_PACK], { session: MANAGER });
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    expect(main().getByText('Sale Delta')).toBeInTheDocument();
    expect(main().getByText('no ingredient list')).toBeInTheDocument();
    // Every ingredient is declared: the «not declared» sentence would be untrue.
    expect(main().queryByText(/not declared/)).not.toBeInTheDocument();
    // One title only, as in the approved mockup: not «No label can be made» above «Label not complete».
    expect(main().queryByText('No label can be made')).not.toBeInTheDocument();
    expect(main().getAllByText('Label not complete')).toHaveLength(1);
    expect(document.querySelector('[class*="_card_"]')).toBeNull();
    await user.click(main().getByRole('button', { name: 'Open Sale Delta' }));
    expect(where(router)).toBe('/suppliers/ingredient/salt');
  });

  it('«Print anyway» prints the name where the list is missing', async () => {
    const { user, source } = await openLabel(BREAD(), [FLOUR, MILK, NO_PACK], { session: MANAGER });
    await user.click(await main().findByRole('button', { name: 'Print anyway' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Print on your responsibility?' })).getByRole('button', { name: 'Print' }));
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Farina di GRANO tenero, LATTE, Sale Delta.'); });
    expect(source.labelOverrides[0]).toMatchObject({ recipeId: 'bread', model: 'standard', missing: 'Sale Delta · no ingredient list' });
  });

  it('⚠️ an allergen-bearing ingredient whose pack does not name its allergen is a gap, though another ingredient names it', async () => {
    const mozzarella = declared('salt', 'Mozzarella Kappa', ['milk'], { packIngredients: 'mozzarella' });
    await openLabel(BREAD(), [FLOUR, MILK, mozzarella], { session: MANAGER });
    expect(await main().findByText('allergen not in the list')).toBeInTheDocument();
    expect(main().getByText('Mozzarella Kappa')).toBeInTheDocument();
  });

  it('⚠️ a pack text with brackets not closed blocks the label and says so', async () => {
    const broken = declared('salt', 'Sale Delta', [], { packIngredients: 'Mix (zucchero, sale' });
    await openLabel(BREAD(), [FLOUR, MILK, broken], { session: MANAGER });
    expect(await main().findByText('brackets not closed in the list')).toBeInTheDocument();
    expect(main().getByText('Label not complete')).toBeInTheDocument();
    expect(await main().findByRole('button', { name: 'Print anyway' })).toBeInTheDocument();
  });

  it('an employee sees why and has no «Print anyway»', async () => {
    await openLabel(BREAD(), [FLOUR, MILK, NO_PACK], { session: EMPLOYEE });
    expect(await main().findByText('no ingredient list')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument();
  });
});

describe('several components with no name in front: a notice, not a block', () => {
  const BARE = declared('salt', 'Sale Delta', [], { packIngredients: 'sale, zucchero' });
  const NO_PACK = declared('salt', 'Sale Delta', [], {});

  it('draws the label with the card name in front, a notice with a door, Print on and no «Print anyway»', async () => {
    const { user, router } = await openLabel(BREAD(), [FLOUR, MILK, BARE], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: Farina di GRANO tenero, LATTE, sale Delta (sale, zucchero).'); });
    expect(main().getByText('Sale Delta')).toBeInTheDocument();
    expect(main().getByText('no name before the list')).toBeInTheDocument();
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    await user.click(main().getByRole('button', { name: 'Open Sale Delta' }));
    // The Suppliers section may already have redirected an unknown ingredient to its list by the time this is read: the door was taken.
    await waitFor(() => { expect(where(router).startsWith('/suppliers')).toBe(true); });
  });

  it('an employee sees the notice and the label too', async () => {
    await openLabel(BREAD(), [FLOUR, MILK, BARE], { session: EMPLOYEE });
    expect(await main().findByText('no name before the list')).toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('⚠️ a card named with an allergen word: the word is in capitals, no check error, Print on, no «Print anyway»', async () => {
    const eggs = declared('salt', 'Uova Delta', ['eggs'], { packIngredients: 'uova, tuorlo' });
    await openLabel(BREAD(), [FLOUR, MILK, eggs], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('UOVA Delta (UOVA, TUORLO)'); });
    expect(main().getByText('no name before the list')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    expect(main().getByRole('button', { name: 'Copy the text' })).toBeEnabled();
  });

  it('the notice stays above the blocked panel when another ingredient holds the label', async () => {
    const flour = declared('flour', 'Mix Gamma', ['gluten-wheat'], { packIngredients: 'farina di grano, sale' });
    await openLabel(BREAD(), [flour, MILK, NO_PACK], { session: MANAGER });
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    expect(main().getByText('no ingredient list')).toBeInTheDocument();
    expect(main().getByText('no name before the list')).toBeInTheDocument();
    expect(main().getByText('Mix Gamma')).toBeInTheDocument();
  });

  it('what is copied carries the composed line', async () => {
    const { user } = await openLabel(BREAD(), [FLOUR, MILK, BARE], { session: MANAGER });
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await main().findByRole('button', { name: 'Copy the text' }));
    expect(writeText.mock.calls[0]![0]).toContain('sale Delta (sale, zucchero)');
  });
});

describe('⚠️ traces never block the label (the owner, 8 Dec 2026): they are a notice', () => {
  it('traces mixed into the list: the label is drawn as typed, the notice is shown, Print stays on, no «Print anyway»', async () => {
    const mixed = declared('salt', 'Sale Delta', [], { packIngredients: 'sale, può contenere tracce di soia, latte' });
    await openLabel(BREAD(), [FLOUR, MILK, mixed], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('SOIA'); });
    expect(await main().findByText('traces inside the list')).toBeInTheDocument();
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('a trace on the pack that the card has not ticked: the notice names it in the venue’s food words, the label prints, the notice is not copied', async () => {
    const pack = declared('salt', 'Sale Delta', [], { packIngredients: 'sale. Può contenere tracce di FRUTTA A GUSCIO.' });
    const { user } = await openLabel(BREAD(), [FLOUR, MILK, pack], { session: MANAGER });
    expect(await main().findByText('traces not ticked: Frutta a guscio')).toBeInTheDocument();
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(await main().findByRole('button', { name: 'Copy the text' }));
    expect(writeText.mock.calls[0]![0]).not.toContain('not ticked');
    expect(sheet()!.textContent).not.toContain('not ticked');
  });

  it('an allergen of the composition that the card has not ticked: a notice, never a block', async () => {
    const celery = declared('salt', 'Sale Delta', [], { packIngredients: 'sale, SEDANO' });
    await openLabel(BREAD(), [FLOUR, MILK, celery], { session: MANAGER });
    expect(await main().findByText('allergens not ticked: Sedano')).toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('the unticked notice stays under a stored hand-written line, which has no «traces» or «no name» notice', async () => {
    const pack = declared('salt', 'Sale Delta', [], { packIngredients: 'sale, zucchero. Può contenere tracce di FRUTTA A GUSCIO.' });
    await openLabel(BREAD({ labelIngredientsOverride: 'farina di GRANO, LATTE', labelIngredientsBasis: overrideBasisOf('Farina di GRANO tenero, LATTE, sale Delta (sale, zucchero)') }), [FLOUR, MILK, pack], { session: MANAGER });
    expect(await main().findByText('traces not ticked: Frutta a guscio')).toBeInTheDocument();
    expect(main().queryByText('no name before the list')).not.toBeInTheDocument();
  });

  it('the «traces inside the list» notice goes with a stored hand-written line too', async () => {
    const mixed = declared('salt', 'Sale Delta', [], { packIngredients: 'sale, può contenere tracce di soia, latte' });
    await openLabel(BREAD({ labelIngredientsOverride: 'farina di GRANO, LATTE', labelIngredientsBasis: overrideBasisOf('Farina di GRANO tenero, LATTE, sale, può contenere tracce di SOIA, LATTE') }), [FLOUR, MILK, mixed], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: farina di GRANO, LATTE.'); });
    expect(main().queryByText('traces inside the list')).not.toBeInTheDocument();
  });
});

describe('the magnifier on the label', () => {
  const zoomButton = () => main().getByRole('button', { name: 'Zoom label' });
  const view = () => screen.queryByRole('dialog', { name: 'Bread' });
  const open = async () => {
    const opened = await openLabel(BREAD(), [FLOUR, MILK, SALT], { session: MANAGER });
    await waitFor(() => { expect(sheet()).not.toBeNull(); });
    return opened;
  };

  it('opens a full-screen view of the same label, with the focus on the ×, and gives the focus back', async () => {
    const { user } = await open();
    await user.click(zoomButton());
    const dialog = within(view()!);
    expect(dialog.getByRole('button', { name: 'Exit full screen' })).toHaveFocus();
    expect(view()!.querySelector('.lab-sheet')!.textContent).toContain('Ingredienti: Farina di GRANO tenero, LATTE, sale.');
    await user.click(dialog.getByRole('button', { name: 'Exit full screen' }));
    expect(view()).not.toBeInTheDocument();
    expect(zoomButton()).toHaveFocus();
  });

  it('the scrolling area is a named region the keyboard can reach', async () => {
    const { user } = await open();
    await user.click(zoomButton());
    const region = within(view()!).getByRole('region', { name: 'Bread' });
    expect(region).toHaveAttribute('tabindex', '0');
  });

  it('⚠️ the view ends with its label: the focus goes back to the magnifier and it never reopens by itself', async () => {
    const { user, source } = await open();
    await user.click(zoomButton());
    expect(view()).toBeInTheDocument();
    const original = source.ingredients.get('milk')!;
    act(() => { source.ingredients.set('milk', { ...original, packIngredients: 'latte intero' }); source.push(); });
    await waitFor(() => { expect(view()).not.toBeInTheDocument(); });
    expect(zoomButton()).toHaveFocus();
    act(() => { source.ingredients.set('milk', original); source.push(); });
    await waitFor(() => { expect(sheet()!.textContent).toContain('LATTE, sale.'); });
    expect(view()).not.toBeInTheDocument();
  });

  it('closes with Escape', async () => {
    const { user } = await open();
    await user.click(zoomButton());
    await user.keyboard('{Escape}');
    expect(view()).not.toBeInTheDocument();
    expect(zoomButton()).toHaveFocus();
  });

  it('steps through the sizes with − and +, never disabled: aria-disabled at both ends, and remembers the step', async () => {
    const { user } = await open();
    await user.click(zoomButton());
    const smaller = screen.getByRole('button', { name: 'Smaller' });
    const larger = screen.getByRole('button', { name: 'Larger' });
    expect(smaller).not.toBeDisabled();
    for (let i = 0; i < 6; i++) await user.click(larger);
    expect(larger).toHaveAttribute('aria-disabled', 'true');
    expect(larger).not.toBeDisabled();
    expect(smaller).toHaveAttribute('aria-disabled', 'false');
    expect(window.localStorage.getItem('mise.labelZoomStep')).toBe('5');
    for (let i = 0; i < 6; i++) await user.click(smaller);
    expect(smaller).toHaveAttribute('aria-disabled', 'true');
    expect(window.localStorage.getItem('mise.labelZoomStep')).toBe('0');
  });

  it('is not offered on a blocked label', async () => {
    await openLabel(BREAD(), [FLOUR, MILK, declared('salt', 'Sale Delta', [], {})], { session: MANAGER });
    expect(await main().findByText('Label not complete')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Zoom label' })).not.toBeInTheDocument();
  });
});

describe('the hand-written line and the English venue', () => {
  it('a stored hand line still wins when its basis is the composed line', async () => {
    const composed = 'Farina di GRANO tenero, LATTE, sale';
    await openLabel(BREAD({ labelIngredientsOverride: 'farina di GRANO, LATTE', labelIngredientsBasis: overrideBasisOf(composed) }), [FLOUR, MILK, SALT], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: farina di GRANO, LATTE.'); });
    expect(main().queryByText('The recipe changed after your edit')).not.toBeInTheDocument();
  });

  it('⚠️ a stored hand line gets past a pack gap: the label is shown and printable, with no «not complete» list', async () => {
    const noPack = declared('salt', 'Sale Delta', [], {});
    await openLabel(BREAD({ labelIngredientsOverride: 'farina di GRANO, LATTE', labelIngredientsBasis: overrideBasisOf('Farina di GRANO tenero, LATTE, Sale Delta') }), [FLOUR, MILK, noPack], { session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredienti: farina di GRANO, LATTE.'); });
    expect(main().queryByText('no ingredient list')).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });

  it('a hand line made on the old name line is reported stale', async () => {
    await openLabel(BREAD({ labelIngredientsOverride: 'farina di GRANO, LATTE', labelIngredientsBasis: overrideBasisOf(NAMES_LINE()) }), [FLOUR, MILK, SALT], { session: MANAGER });
    expect(await main().findByText('The recipe changed after your edit')).toBeInTheDocument();
    expect(sheet()!.textContent).toContain('Ingredienti: farina di GRANO, LATTE.');
  });

  it('a venue whose labels are not Italian is unchanged: the names, and no pack gap', async () => {
    await openLabel(BREAD(), [declared('flour', 'Mix Gamma', ['gluten-wheat']), MILK, SALT], { location: GB, session: MANAGER });
    await waitFor(() => { expect(sheet()!.textContent).toContain('Ingredients: Mix Gamma, Latte Delta, Sale Delta.'); });
    expect(main().queryByText('Label not complete')).not.toBeInTheDocument();
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
  });
});
