import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { cardFigures, rankedCards } from '../foodcost/cardFigures';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { bareProduct, product } from '../testing/renderFoodcost';
import { madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';

// Step B1 (29 Nov 2026), D2: the figures on the recipe's Food cost card, drawn from the phone's copy.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const open = (products: ReturnType<typeof product>[], options: Parameters<typeof renderRecipes>[1] = {}) => {
  const food = editorSource(products, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderRecipes('/recipes/r1', { source: sourceWith([recipe('r1', { name: 'Focaccia' })]), data: { foodcost: () => food }, ...options });
  return { ...view, food };
};
const card = async () => (await screen.findByRole('heading', { level: 3, name: 'Food cost' }, LOAD)).closest('section')!;

describe('the figures on the Food cost card', () => {
  it('one card: its food cost with the light and the word, the cost per piece and the price that would hit the target', async () => {
    open([product('recipe-r1', { name: 'Focaccia', components: madeWith('r1') })]);
    const section = await card();
    const button = await within(section).findByRole('button', { name: /Open$/ }, LOAD);
    expect(button).toHaveTextContent('20.00%');
    expect(button).toHaveTextContent('On target');
    expect(button).toHaveTextContent('Cost per piece');
    expect(button).toHaveTextContent('Suggested price');
  });

  it('until the figures are there the card shows the empty frame (busy, words hidden); then the figures replace it', async () => {
    // The frame is there only for a moment, so it is caught as it is drawn.
    let sawFrame = false;
    let hidden = false;
    let figuresAlready = false;
    const watch = new MutationObserver(() => {
      const frame = document.querySelector('[aria-busy="true"] > [aria-hidden="true"]');
      if (frame === null) return;
      sawFrame = true;
      hidden = frame.textContent?.includes('Food cost') === true;
      if (document.querySelector('button[class*="card"]') !== null) figuresAlready = true;
    });
    watch.observe(document.body, { childList: true, subtree: true });
    open([product('recipe-r1', { name: 'Focaccia', components: madeWith('r1') })]);
    const section = await card();
    const button = await within(section).findByRole('button', { name: /Open$/ }, LOAD);
    expect(button).toHaveTextContent('20.00%');
    watch.disconnect();
    expect(sawFrame).toBe(true);
    expect(hidden).toBe(true);
    expect(figuresAlready).toBe(false);
    expect(section.querySelector('[aria-busy="true"]')).toBeNull();
  });

  describe('a copy the server has not confirmed', () => {
    const held = (cached: ReturnType<typeof costRecipe>[]) => {
      const food = editorSource([product('recipe-r1', { name: 'Focaccia', components: madeWith('r1') })], { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
      food.holdRecipes(cached as never);
      renderRecipes('/recipes/r1', { source: sourceWith([recipe('r1', { name: 'Focaccia' })]), data: { foodcost: () => food } });
      return food;
    };

    it('⚠️ a copy without the recipe shows the placeholder, never «To complete»; the server’s word then shows the true figures', async () => {
      const food = held([]);
      const section = await card();
      await new Promise(resolve => { setTimeout(resolve, 150); });
      expect(within(section).queryByText('To complete')).not.toBeInTheDocument();
      expect(within(section).queryByText('No card yet')).not.toBeInTheDocument();
      expect(section.querySelector('[aria-busy="true"]')).not.toBeNull();
      food.releaseRecipes();
      const button = await within(section).findByRole('button', { name: /Open$/ }, LOAD);
      expect(button).toHaveTextContent('20.00%');
    });

    it('after the copy wait, with no word from the server, the true state shows', async () => {
      held([]);
      const section = await card();
      expect(await within(section).findByText('To complete', undefined, { timeout: 4000 })).toBeInTheDocument();
    });

    it('⚠️ once the figures are drawn, a server answer that turns them to-do never brings the empty frame back', async () => {
      const food = held([costRecipe('r1', { name: 'Focaccia' })]);
      const section = await card();
      const button = await within(section).findByRole('button', { name: /Open$/ }, { timeout: 900 });
      button.focus();
      food.recipes.delete('r1');
      food.releaseRecipes();
      await within(section).findByText('To complete', undefined, LOAD);
      expect(section.querySelector('[aria-busy="true"]')).toBeNull();
      expect(within(section).getByRole('button', { name: /Open$/ })).toBe(button);
      expect(button).toHaveFocus();
    });

    it('a complete copy shows its figures at once, without waiting for the server', async () => {
      held([costRecipe('r1', { name: 'Focaccia' })]);
      const section = await card();
      const button = await within(section).findByRole('button', { name: /Open$/ }, { timeout: 900 });
      expect(button).toHaveTextContent('20.00%');
    });
  });

  it('several cards: one row each, the recipe’s own first, three at most and «+ N more»', async () => {
    const using = (id: string, name: string, price: number) => product(id, { name, components: madeWith('r1'), sellingPrice: price });
    open([using('b', 'Bravo', 2.4), using('recipe-r1', 'Own', 1.2), using('c', 'Charlie', 1.5), using('d', 'Delta', 3), using('e', 'Echo', 3.5)]);
    const section = await card();
    const button = await within(section).findByRole('button', { name: /Open$/ }, LOAD);
    const rows = within(button).getAllByText(/Focaccia|Bravo|Charlie|Delta|Echo/).map(node => node.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe('Focaccia');
    expect(button).toHaveTextContent('+ 2 more');
  });

  it('no card: «No card yet» and «Create card»', async () => {
    open([]);
    const section = await card();
    expect(await within(section).findByText('No card yet', undefined, LOAD)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Create card' })).toBeInTheDocument();
  });

  it('a card with nothing costed says «To complete»', async () => {
    open([bareProduct('recipe-r1', { name: 'Focaccia', components: madeWith('r1') })]);
    const section = await card();
    expect(await within(section).findByText('To complete', undefined, LOAD)).toBeInTheDocument();
  });

  it('⚠️ a person who may not open Food cost sees no figures at all', async () => {
    open([product('recipe-r1', { name: 'Focaccia', components: madeWith('r1') })], { session: { role: 'owner-kitchen', canManage: true, isOwner: false } });
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    expect(screen.queryByRole('heading', { level: 3, name: 'Food cost' })).not.toBeInTheDocument();
    expect(screen.queryByText('20.00%')).not.toBeInTheDocument();
  });
});

describe('the figures themselves are the Food cost models’ — no second sum', () => {
  const tables = { recipes: { r1: costRecipe('r1') }, ingredients: {}, products: {}, labourCostPerHour: null };
  it('a card with nothing in it is «todo», never a zero', () => {
    const figures = cardFigures(bareProduct('x') as never, tables);
    expect(figures.todo).toBe(true);
  });
  it('ranks the recipe’s own card first, then the rest by name when none can be costed', () => {
    const own = product('recipe-r1', { components: madeWith('r1') }) as never;
    const other = product('z', { components: madeWith('r1') }) as never;
    const bare = bareProduct('a', { components: madeWith('r1') }) as never;
    const ranked = rankedCards([bare, other, own], 'r1', tables);
    expect(ranked.map(row => row.product.id)).toEqual(['recipe-r1', 'a', 'z']);
  });
});
