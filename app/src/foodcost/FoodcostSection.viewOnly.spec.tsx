import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { fakeCakesSource } from '../testing/fakeCakesSource';
import { REFERENCE, cakeDoc, storedReference } from '../testing/renderCakes';
import { anchoredSource, editorSource, recipe } from '../testing/foodcostEditorFixtures';
import { entriesBehind, madeWith } from '../testing/recipeLinkHelpers';
import { EMPLOYEE, LOAD, MANAGER, bareProduct, product, renderFoodcost } from '../testing/renderFoodcost';

// Step B2 (29 Nov 2026): Food cost is VIEW-ONLY. A card is read here whatever its state; it is edited in the Ricettario, which two buttons open — only
// for somebody the venue shows the Ricettario to. The list has no «New product» and no box of cards from the recipe book; its empty state says where
// cards come from. The old ways in (`/food-cost/new`, `?recipe=`, `?using=`) all land on the list.

beforeAll(async () => { await import('./FoodcostSection'); await import('../cakes/CakesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const PENCIL = 'Edit product';
const EDIT_IN_BOOK = 'Edit in Recipes';
const OPEN_RECIPE = 'Open the recipe';

// The sales owner has Food cost and no Ricettario; an employee shown Food cost may be shown the Ricettario or not (a venue hides it from staff).
const OWNER_SALES = { canManage: true, isOwner: false, role: 'owner-sales' as const };
const EMPLOYEE_NO_BOOK = { ...EMPLOYEE, location: { staffShownCards: { foodcost: true }, staffHiddenCards: { catalogue: true } } };

const LOAF = product('Loaf', { name: 'Loaf', components: madeWith('r1') });
const withRecipe = (products = [LOAF]) => editorSource(products, { recipes: [recipe('r1', { name: 'Dough' })] });
const open = async (path = '/food-cost/product/Loaf', options: Parameters<typeof renderFoodcost>[1] = {}) => {
  const view = renderFoodcost(path, { source: withRecipe(), session: MANAGER, ...options });
  await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
  return view;
};

describe('a card in Food cost is only read', () => {
  it('has no pencil, no lab mode and no Delete, for the manager as for anybody; its margin history stays', async () => {
    await open();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByText('Produce in the lab')).not.toBeInTheDocument();
    expect(screen.queryByText('Resume')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Margin history' })).toBeInTheDocument();
  });

  it('with nothing costed it still reads, never falling into the form, even by its typed address', async () => {
    renderFoodcost('/food-cost/product/Loaf', {
      source: withRecipe([bareProduct('Loaf', { name: 'Loaf', components: madeWith('r1') })]), session: MANAGER,
    });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: EDIT_IN_BOOK })).toBeInTheDocument();
  });

  it('a card made from a recipe with no line yet reads too, and sends to its recipe', async () => {
    renderFoodcost('/food-cost/product/recipe-r1', {
      source: withRecipe([bareProduct('recipe-r1', { name: 'Dough' })]), session: MANAGER,
    });
    await screen.findByRole('heading', { level: 2, name: 'Dough' }, LOAD);
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: EDIT_IN_BOOK })).toBeInTheDocument();
  });

  it('a card with no recipe left is an orphan: «No recipe» and Delete for the manager, and no way to the Ricettario', async () => {
    renderFoodcost('/food-cost/product/Rame', {
      source: withRecipe([product('Rame', { name: 'Rame', components: madeWith('gone') })]), session: MANAGER,
    });
    expect(await screen.findByText('No recipe', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete product' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: EDIT_IN_BOOK })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OPEN_RECIPE })).not.toBeInTheDocument();
  });

  it('a cake’s card keeps «Open in Cakes» and has no button to the Ricettario', async () => {
    const cakes = () => fakeCakesSource({ cakes: [cakeDoc('c1', 'Sacher', { diameterCm: 22, discs: 2, ref: REFERENCE })], reference: storedReference() });
    renderFoodcost('/food-cost/product/cake-c1', {
      source: anchoredSource([product('cake-c1', { name: 'Sacher', kind: 'finished', model: 4 })]), data: { cakes }, session: MANAGER,
    });
    expect(await screen.findByRole('link', { name: 'Open in Cakes' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: EDIT_IN_BOOK })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OPEN_RECIPE })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
  });

  it('a semi-finished card is read the same way', async () => {
    renderFoodcost('/food-cost/product/Dough', {
      source: withRecipe([product('Dough', { name: 'Dough', kind: 'semi', components: madeWith('r1') })]), session: MANAGER,
    });
    await screen.findByRole('heading', { level: 2, name: 'Dough' }, LOAD);
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
  });
});

describe('the two buttons to the Ricettario', () => {
  it('are shown to the manager, in this order: edit, then open the recipe', async () => {
    await open();
    const edit = screen.getByRole('button', { name: EDIT_IN_BOOK });
    const recipeButton = screen.getByRole('button', { name: OPEN_RECIPE });
    expect(edit.compareDocumentPosition(recipeButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('are shown to an employee Food cost is shown to, when the Ricettario is shown to them too', async () => {
    await open('/food-cost/product/Loaf', { session: EMPLOYEE });
    expect(screen.getByRole('button', { name: EDIT_IN_BOOK })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: OPEN_RECIPE })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
  });

  it('are NOT shown to an employee the venue hides the Ricettario from: the card stays read-only', async () => {
    await open('/food-cost/product/Loaf', { session: EMPLOYEE_NO_BOOK });
    expect(screen.queryByRole('button', { name: EDIT_IN_BOOK })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OPEN_RECIPE })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
  });

  it('are NOT shown to the sales owner, who has no Ricettario: view-only, and Delete only on an orphan', async () => {
    await open('/food-cost/product/Loaf', { session: OWNER_SALES });
    expect(screen.queryByRole('button', { name: EDIT_IN_BOOK })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OPEN_RECIPE })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
  });

  it('say it in Italian', async () => {
    renderFoodcost('/food-cost/product/Loaf', { source: withRecipe(), session: { ...MANAGER, language: 'it' }, lang: 'it' });
    expect(await screen.findByRole('button', { name: 'Modifica nel Ricettario' }, LOAD)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apri la ricetta' })).toBeInTheDocument();
  });
});

describe('the list', () => {
  it('has no «New product» and no box of cards from the recipe book, even with recipes that have no card', async () => {
    renderFoodcost('/food-cost', { source: withRecipe([LOAF]), session: MANAGER });
    await screen.findByText('Loaf', undefined, LOAD);
    expect(screen.queryByRole('button', { name: 'New product' })).not.toBeInTheDocument();
    expect(screen.queryByText(/recipe without a product|recipes without a product/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create the missing/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Suggested prices' })).toBeInTheDocument();
  });

  it('with no card says where cards come from, and opens the Ricettario', async () => {
    const { user, router } = renderFoodcost('/food-cost', { source: withRecipe([]), session: MANAGER });
    expect(await screen.findByText('No cards yet', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByText('Cards are made from recipes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a product' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Recipes' }));
    expect(router.state.location.pathname).toBe('/recipes');
  });

  it('with no card and no Ricettario for this person, says it and offers nothing to press', async () => {
    renderFoodcost('/food-cost', { source: withRecipe([]), session: OWNER_SALES });
    expect(await screen.findByText('No cards yet', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByText('Cards are made from recipes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Recipes' })).not.toBeInTheDocument();
  });

  it('with no card, in Italian', async () => {
    renderFoodcost('/food-cost', { source: withRecipe([]), session: { ...MANAGER, language: 'it' }, lang: 'it' });
    expect(await screen.findByText('Ancora nessuna scheda', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByText('Le schede si fanno dalle ricette.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apri il Ricettario' })).toBeInTheDocument();
  });

  it('the empty list beside nothing is not drawn with a prompt (a split with no card)', async () => {
    renderFoodcost('/food-cost', { source: withRecipe([]), session: MANAGER });
    await screen.findByText('No cards yet', undefined, LOAD);
    expect(screen.queryByText('Choose a product')).not.toBeInTheDocument();
  });
});

describe('the old ways in all land on the list, replacing themselves', () => {
  it.each([
    ['/food-cost/new'],
    ['/food-cost/new?recipe=r1'],
    ['/food-cost?recipe=r1'],
    ['/food-cost?using=r1'],
  ])('%s', async path => {
    const { router } = renderFoodcost(path, { source: withRecipe(), session: MANAGER });
    await screen.findByText('Loaf', undefined, LOAD);
    expect(router.state.location.pathname).toBe('/food-cost');
    expect(router.state.location.search).toBe('');
    expect(screen.queryByRole('button', { name: 'New product' })).not.toBeInTheDocument();
    // Replaced, not pushed: nothing sits behind the list.
    expect(await entriesBehind(router)).toBe(0);
  });

  it('a card with a recipe query keeps the card and drops the query', async () => {
    const { router } = renderFoodcost('/food-cost/product/Loaf?recipe=r1', { source: withRecipe(), session: MANAGER });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(router.state.location.pathname).toBe('/food-cost/product/Loaf');
    expect(router.state.location.search).toBe('');
  });

  it('nothing is written by any of them', async () => {
    const source = withRecipe();
    renderFoodcost('/food-cost/new?recipe=r1', { source, session: MANAGER });
    await screen.findByText('Loaf', undefined, LOAD);
    expect(source.saved).toEqual([]);
    expect(within(document.body).queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
