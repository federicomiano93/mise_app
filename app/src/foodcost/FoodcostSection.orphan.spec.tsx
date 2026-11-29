import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { addAnchor, anchoredSource, editorSource, intoForm, recipe } from '../testing/foodcostEditorFixtures';
import { madeWith } from '../testing/recipeLinkHelpers';
import { bareProduct, EMPLOYEE, LOAD, product, renderFoodcost } from '../testing/renderFoodcost';
import { renderCardEditor } from '../testing/renderCardEditor';

// Step B2 (29 Nov 2026): a card needs a recipe line (Save refuses one with none), and a card with no recipe left is an ORPHAN — read-only in Food
// cost, saying «No recipe», with «Delete» for whoever runs the place. (Only the FORM refuses a card with no lines: the store takes one — Cakes and
// «Cards from the recipe book» write such cards (the store method Cakes uses), pinned in foodcostStore.spec.ts.)

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const ADD = '+ Add recipe, ingredient or semi-finished';
const PENCIL = 'Edit product';
const made = () => screen.getByRole('region', { name: 'Made of' });

describe('Save needs a recipe line', () => {
  it('refuses a card with no line: nothing asked, nothing saved, the section red and the button focused, the sentence said', async () => {
    const fake = editorSource([], { recipes: [recipe('r1', { name: 'Dough' })] });
    const { user } = renderCardEditor('/food-cost/new', { source: fake });
    await intoForm(user);
    await user.type(screen.getByRole('combobox', { name: 'Name' }), 'Cornetto');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Add at least one recipe')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(fake.saved).toEqual([]);
    expect(made()).toHaveAttribute('data-invalid', 'true');
    expect(within(made()).getByRole('button', { name: ADD })).toHaveFocus();
  });

  it('a line that is only an ingredient does not count: it is a recipe line the card needs', async () => {
    const fake = editorSource([product('Plain', { name: 'Plain' })]);
    const { user } = renderCardEditor('/food-cost/product/Plain', { source: fake });
    await intoForm(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Add at least one recipe')).toBeInTheDocument();
    expect(fake.saved).toEqual([]);
  });

  it('adding a recipe takes the red away, and Save then asks as usual', async () => {
    const fake = anchoredSource([]);
    const { user } = renderCardEditor('/food-cost/new', { source: fake });
    await intoForm(user);
    await user.type(screen.getByRole('combobox', { name: 'Name' }), 'Cornetto');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await within(made()).findByText('Add at least one recipe');

    await addAnchor(user);
    await waitFor(() => { expect(made()).not.toHaveAttribute('data-invalid'); });

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByText('Save product?')).toBeInTheDocument();
  });

  it('says it in Italian', async () => {
    const fake = editorSource([], { recipes: [recipe('r1', { name: 'Dough' })] });
    const { user } = renderCardEditor('/food-cost/new', { source: fake, lang: 'it', session: { language: 'it' } });
    await intoForm(user);
    await user.type(screen.getByRole('combobox', { name: 'Nome' }), 'Cornetto');
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await within(screen.getByRole('region', { name: 'Composto da' })).findByText('Serve almeno una ricetta')).toBeInTheDocument();
    expect(fake.saved).toEqual([]);
  });

  it('a card with a recipe line saves as ever', async () => {
    const fake = editorSource([product('Loaf', { name: 'Loaf', components: madeWith('r1') })], { recipes: [recipe('r1', { name: 'Dough' })] });
    const { user } = renderCardEditor('/food-cost/product/Loaf', { source: fake });
    await intoForm(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByText('Save product?')).toBeInTheDocument();
  });
});

describe('an orphan in Food cost', () => {
  const ORPHAN = product('Rame', { name: 'Rame', components: madeWith('gone') });

  it('says «No recipe», has no pencil and no lab mode, and offers Delete to whoever runs the place', async () => {
    renderFoodcost('/food-cost/product/Rame', { source: editorSource([ORPHAN], { recipes: [recipe('r1')] }) });
    expect(await screen.findByText('No recipe', undefined, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Produce in the lab' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete product' })).toBeInTheDocument();
  });

  it('with nothing costed it still opens to READ, never into the form', async () => {
    renderFoodcost('/food-cost/product/Rame', { source: editorSource([bareProduct('Rame', { name: 'Rame', components: madeWith('gone') })]) });
    expect(await screen.findByText('No recipe', undefined, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
  });

  it('Delete is confirmed, then the card goes', async () => {
    const fake = editorSource([ORPHAN]);
    const { user, router } = renderFoodcost('/food-cost/product/Rame', { source: fake });
    await screen.findByText('No recipe', undefined, LOAD);
    await user.click(screen.getByRole('button', { name: 'Delete product' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Product deleted.')).toBeInTheDocument();
    expect(fake.products.has('Rame')).toBe(false);
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it('says «No recipe» and offers Delete only on the SERVER’s word: not on an empty local copy, not after the recipes stream died', async () => {
    const fake = editorSource([ORPHAN]);
    fake.holdRecipes([]);
    renderFoodcost('/food-cost/product/Rame', { source: fake });
    expect(await screen.findByRole('heading', { name: 'Rame' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit in Recipes' })).not.toBeInTheDocument();

    act(() => { fake.failRecipes(); });
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
  });

  it('…and the server then answering with no recipe for it makes it an orphan: the band and Delete appear', async () => {
    const fake = editorSource([ORPHAN]);
    fake.holdRecipes([]);
    renderFoodcost('/food-cost/product/Rame', { source: fake });
    await screen.findByRole('heading', { name: 'Rame' }, LOAD);
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
    act(() => { fake.releaseRecipes(); });
    expect(await screen.findByText('No recipe', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete product' })).toBeInTheDocument();
  });

  it('an employee sees «No recipe», no pencil and no Delete', async () => {
    renderFoodcost('/food-cost/product/Rame', { source: editorSource([ORPHAN]), session: EMPLOYEE });
    await screen.findByText('No recipe', undefined, LOAD);
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PENCIL })).not.toBeInTheDocument();
  });

  it('says it in Italian', async () => {
    renderFoodcost('/food-cost/product/Rame', { source: editorSource([ORPHAN]), lang: 'it', session: { language: 'it' } });
    expect(await screen.findByText('Nessuna ricetta', undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Elimina prodotto' })).toBeInTheDocument();
  });

  it('a card whose recipe exists is not an orphan: no «No recipe», and no Delete either (Food cost is view-only)', async () => {
    const fake = editorSource([product('hand', { name: 'Hand', components: madeWith('r1') })], { recipes: [recipe('r1', { name: 'Dough' })] });
    renderFoodcost('/food-cost/product/hand', { source: fake });
    expect(await screen.findByRole('heading', { name: 'Hand' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
  });

  it('a recipe-<id> card with no line, whose recipe exists, is not an orphan: it reads, never opens a form, and sends to its recipe', async () => {
    const fake = editorSource([bareProduct('recipe-r1', { name: 'Dough' })], { recipes: [recipe('r1', { name: 'Dough' })] });
    renderFoodcost('/food-cost/product/recipe-r1', { source: fake });
    expect(await screen.findByRole('button', { name: 'Edit in Recipes' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
  });

  it('a cake’s own card is never an orphan: its read view, with its link to Cakes', async () => {
    renderFoodcost('/food-cost/product/cake-1', { source: editorSource([product('cake-1', { name: 'Torta', components: [] })]) });
    expect(await screen.findByText('Open in Cakes', undefined, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('No recipe')).not.toBeInTheDocument();
  });
});
