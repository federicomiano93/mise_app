import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, MANAGER, product, renderFoodcost } from '../testing/renderFoodcost';
import { recipe, renderRecipes, sourceWith as recipesWith } from '../testing/renderRecipes';
import { labDraftKey, serializeDraft } from './lab/labDraft';
import { newDraft, startDraft } from './lab/labModel';

// Step B2 (29 Nov 2026): lab mode lives ONLY in the Ricettario's Food cost sheet. A production left open on this tablet (the «Resume» banner) is
// offered there, and Food cost's own card — read-only now — has neither the door nor the banner.

beforeAll(async () => { await import('./FoodcostSection'); await import('../recipes/RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1'), model: 3 });
const food = () => editorSource([LOAF], { recipes: [costRecipe('r1', { name: 'Focaccia' })] });

// A production started a moment ago on this tablet, for that card.
function openProduction() {
  const draft = startDraft(newDraft({
    id: 'hand-made-1',
    name: 'Loaf',
    components: [{ recipeId: 'r1', qtyKg: 1 }],
    packaging: [],
    sellingMode: 'piece',
    piecesPerBatch: 10,
    packSize: null,
    packUnit: null,
    sellingPrice: 1.2,
    vatRate: 20,
    foodCostTarget: 25,
    labourMinutes: null,
    labourPeople: null,
    noWeightLoss: false,
    rawGrams: null,
    cookedGrams: null,
    model: 3,
    kind: 'finished',
    categoryId: null,
  }), Date.now());
  window.localStorage.setItem(labDraftKey('bakery', 'hand-made-1'), serializeDraft(draft));
}

describe('lab mode after step B2', () => {
  it('the Ricettario’s sheet offers the door and, with a production left open, the «Resume» banner', async () => {
    openProduction();
    renderRecipes('/recipes/r1/cost/hand-made-1', { source: recipesWith([recipe('r1', { name: 'Focaccia' })]), data: { foodcost: food } });
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    expect(await within(dialog).findByRole('button', { name: 'Produce in the lab' }, LOAD)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Resume' })).toBeInTheDocument();
  });

  it('Food cost’s own card has neither the door nor the banner, even with a production left open', async () => {
    openProduction();
    renderFoodcost('/food-cost/product/hand-made-1', { source: food(), session: MANAGER });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(screen.queryByRole('button', { name: 'Produce in the lab' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
  });
});
