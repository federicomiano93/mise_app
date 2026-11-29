import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { costProduct } from '@mise/shared/foodcost-model';
import { ANCHORED, ANCHOR_LINE, addAnchor, anchoredSource, editorSource, intoForm } from '../testing/foodcostEditorFixtures';
import { bareProduct, EMPLOYEE, LOAD, MANAGER, product, renderFoodcost, split } from '../testing/renderFoodcost';
import { renderCardEditor } from '../testing/renderCardEditor';

// The product editor: opening it, the answers at the top, saving, leaving, deleting. The chooser, the
// lines and the weighings are in FoodcostSection.editor.lines.spec.tsx; the VAT and the price in
// FoodcostSection.editor.vat.spec.tsx.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const saveBar = () => screen.getByRole('button', { name: 'Save' });
const question = () => screen.findByRole('alertdialog', undefined, LOAD);
const nameBox = () => screen.getByRole('combobox', { name: 'Name' });
const priceBox = () => screen.getByRole('textbox', { name: 'Selling price, including VAT (£)' });
// The summary at the top of the card: its heading names it («Summary per piece»), each figure is a row (a term and its value).
const summary = () => screen.getByRole('group', { name: /^Summary/ });
const figure = (label: string | RegExp) => within(summary()).getByText(label).closest('div') as HTMLElement;

async function confirmSave(user: UserEvent) {
  const asked = await question();
  expect(within(asked).getByText('Save product?')).toBeInTheDocument();
  await user.click(within(asked).getByRole('button', { name: 'Save' }));
}

// `inSection`: the spec is about the section around the editor (its list beside it, its page), so it goes through the section.
async function openProduct(id = 'Green', fake = anchoredSource([product('Green', ANCHORED)]), options = {}, inSection = false) {
  const view = (inSection ? renderFoodcost : renderCardEditor)(`/food-cost/product/${id}`, { source: fake, ...options });
  await intoForm(view.user);
  return { ...view, fake };
}

async function openNew(fake = anchoredSource([]), options = {}, inSection = false) {
  const view = (inSection ? renderFoodcost : renderCardEditor)('/food-cost/new', { source: fake, ...options });
  await intoForm(view.user);
  return { ...view, fake };
}

describe('a new product', () => {
  it('opens empty, with placeholders, and leaving it asks nothing', async () => {
    const { router, user } = await openNew();
    expect(nameBox()).toHaveValue('');
    expect(nameBox()).toHaveAttribute('placeholder', 'Product name');
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Margin history' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it('refuses a save with no name: highlighted, focused, said — and asks nothing', async () => {
    const { user } = await openNew();
    await user.click(saveBar());
    expect(await screen.findByText('Please enter a product name.')).toBeInTheDocument();
    expect(nameBox()).toHaveAttribute('aria-invalid', 'true');
    expect(nameBox()).toHaveFocus();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // The highlight goes as soon as there is a name.
    await user.type(nameBox(), 'C');
    expect(nameBox()).not.toHaveAttribute('aria-invalid');
  });

  it('saves a named product after the question, says so and shows the saved product to read, at its own address', async () => {
    const actions: string[] = [];
    const listen = (event: Event) => { actions.push(String((event as CustomEvent).detail)); };
    window.addEventListener('mise:action', listen);
    try {
      const { router, user, fake } = await openNew(undefined, {}, true);
      await user.type(nameBox(), '  Cornetto ');
      await addAnchor(user);
      await user.click(saveBar());
      await confirmSave(user);

      expect(await screen.findByText('Product added.')).toBeInTheDocument();
      // ⚠️ THE READ VIEW OF THE SAVED PRODUCT, not the list: the new-product entry became the product's own address.
      expect(router.state.location.pathname).toBe('/food-cost/product/fake-1');
      expect(await screen.findByRole('button', { name: 'Edit product' }, LOAD)).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: 'Cornetto' })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
      expect(await screen.findByRole('button', { name: /^Cornetto/ }, LOAD)).toBeInTheDocument();
      expect(fake.saved).toHaveLength(1);
      expect(fake.saved[0]).toMatchObject({ kind: 'product', data: { name: 'Cornetto', model: 4 }, snapshot: null });
      expect(actions).toContain('foodcost-saved');
    } finally {
      window.removeEventListener('mise:action', listen);
    }
  });

  it('keeps everything when the question is answered no', async () => {
    const { router, user, fake } = await openNew();
    await user.type(nameBox(), 'Cornetto');
    await addAnchor(user);
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Cancel' }));
    expect(fake.saved).toEqual([]);
    expect(router.state.location.pathname).toBe('/food-cost/new');
    expect(nameBox()).toHaveValue('Cornetto');
  });
});

describe('the cost in the summary', () => {
  it('is not drawn at all while nothing is priced, never «£0.00» — only what is still missing', async () => {
    await openNew();
    expect(screen.queryByRole('group', { name: /^Summary/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/£0\.00/)).not.toBeInTheDocument();
    expect(screen.getByText('Still missing:')).toBeInTheDocument();
  });

  it.each([
    ['per piece', {}, '£0.20', 'Summary per piece', 'Whole batch (10 pieces)', '£2.00'],
    ['per kg', { sellingMode: 'weight', piecesPerBatch: null }, '£2.00', 'Summary per kg', 'Whole batch', '£2.00'],
    ['per pack', { sellingMode: 'pack', packSize: 500, packUnit: 'g', piecesPerBatch: null }, '£1.00', 'Summary per pack', 'Whole batch', '£2.00'],
  ])('says it %s, with the whole batch under «Details»', async (_way, fields, cost, caption, batchLabel, batch) => {
    await openProduct('Green', editorSource([product('Green', fields)]));
    expect(summary()).toHaveAccessibleName(caption);
    expect(figure('Cost')).toHaveTextContent(cost);
    expect(figure(batchLabel)).toHaveTextContent(batch);
  });

  it('says the whole batch while the way of selling is not said', async () => {
    await openProduct('Green', editorSource([product('Green', { sellingMode: null, piecesPerBatch: null })]));
    expect(summary()).toHaveAccessibleName('Summary');
    expect(figure('Cost')).toHaveTextContent('—');
    expect(figure('Whole batch')).toHaveTextContent('£2.00');
  });

  it('says it is only part when a line has no price — the cost is then too low', async () => {
    const fake = editorSource([product('Green', { components: [
      { kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' },
      { kind: 'ingredient', ingredientId: 'salt', qty: 10, unit: 'g' },
    ] })]);
    await openProduct('Green', fake);
    expect(within(summary()).getByText('1 line has no cost: the real cost is higher.')).toBeInTheDocument();
    expect(figure('Cost')).toHaveTextContent('more than £0.20');
  });
});

describe('the food cost in the summary', () => {
  it('shows the percentage, the figures and the traffic light as a word', async () => {
    await openProduct();
    const row = figure('Food cost');
    expect(row).toHaveTextContent('20.00% · target 25.00%');
    expect(row).toHaveTextContent('On target');
    expect(row).toHaveAttribute('data-status', 'green');
    expect(figure(/^Margin/)).toHaveTextContent('£0.80');
    expect(figure('Price without VAT')).toHaveTextContent('£1.00');
  });

  it.each([
    ['slightly over', 0.77, 'amber'],
    ['over target', 0.5, 'red'],
  ])('says %s', async (word, price, status) => {
    await openProduct('Green', editorSource([product('Green', { sellingPrice: price, vatRate: 0 })]));
    expect(figure('Food cost')).toHaveAttribute('data-status', status);
    expect(figure('Food cost')).toHaveTextContent(new RegExp(word, 'i'));
  });

  it('lists everything still missing, not just the first thing', async () => {
    await openNew();
    const listed = within(screen.getByText('Still missing:').parentElement as HTMLElement).getAllByRole('listitem').map(item => item.textContent);
    const expected = costProduct({ components: [], packaging: [] }, {}).blockers;
    expect(expected.length).toBeGreaterThan(2);
    // The summary's list is the blockers plus the target, which only the summary needs (it is why there is no ideal price).
    expect(listed).toHaveLength(expected.length + 1);
    expect(listed).toContain('Enter a food cost target');
    expect(listed).toContain('Add at least one recipe or ingredient to this product');
    expect(listed).toContain('Choose the VAT rate');
    expect(listed).toContain('Enter the selling price');
  });

  it('follows what is typed, live', async () => {
    const { user } = await openProduct();
    await user.clear(priceBox());
    await user.type(priceBox(), '2,4');
    expect(figure('Food cost')).toHaveTextContent('10.00%');
  });

  it('says a partly priced product is really higher than it looks', async () => {
    const fake = editorSource([product('Green', { components: [
      { kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' },
      { kind: 'ingredient', ingredientId: 'salt', qty: 10, unit: 'g' },
    ] })]);
    await openProduct('Green', fake);
    expect(figure('Food cost')).toHaveTextContent('more than 20.00%');
    expect(figure(/^Margin/)).toHaveTextContent('less than £0.80');
  });

  it('is not a live region (it would re-read every figure at each keystroke): only the suggested price speaks', async () => {
    await openProduct();
    expect(summary().closest('[aria-live]')).toBeNull();
    expect(screen.getByRole('group', { name: 'Suggested price' }).closest('[aria-live="polite"]')).not.toBeNull();
  });
});

describe('saving a product that exists', () => {
  it('writes a margin point in the same save when the price changes and there is an answer', async () => {
    const { user, fake } = await openProduct();
    await user.clear(priceBox());
    await user.type(priceBox(), '2.4');
    await user.click(saveBar());
    await confirmSave(user);

    expect(await screen.findByText('Product saved.')).toBeInTheDocument();
    expect(fake.saved[0]).toMatchObject({
      kind: 'product',
      id: 'Green',
      data: { sellingPrice: 2.4, model: 4 },
      snapshot: { foodCostPct: 10, sellingPrice: 2.4 },
    });
  });

  it('writes no margin point for a rename', async () => {
    const { user, fake } = await openProduct();
    await user.clear(nameBox());
    await user.type(nameBox(), 'Plain cornetto');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect(fake.saved[0]).toMatchObject({ kind: 'product', id: 'Green', data: { name: 'Plain cornetto' }, snapshot: null });
  });

  it('writes no margin point when there is no answer to record', async () => {
    const { user, fake } = await openProduct('Bare', anchoredSource([bareProduct('Bare', { components: [ANCHOR_LINE] })]));
    await user.type(priceBox(), '3');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect(fake.saved[0]).toMatchObject({ kind: 'product', id: 'Bare', data: { sellingPrice: 3 }, snapshot: null });
  });

  it('writes the lines without the ids that live only in the editor', async () => {
    const { user, fake } = await openProduct('Green', anchoredSource([product('Green', {
      ...ANCHORED, packaging: [{ ingredientId: 'box', qtyPcs: 1 }],
    })]));
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    const data = fake.saved[0]?.data as Record<string, unknown>;
    expect(data.components).toEqual([{ kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' }, ANCHOR_LINE]);
    expect(data.packaging).toEqual([{ ingredientId: 'box', qtyPcs: 1 }]);
  });
});

describe('a number the database would refuse', () => {
  it('stops the save BEFORE the question, names the box and highlights it', async () => {
    const { user, fake } = await openProduct();
    const people = screen.getByRole('textbox', { name: 'People working on it' });
    await user.type(people, '0');
    await user.click(saveBar());

    expect(await screen.findByText(/^Check «People working on it»/)).toBeInTheDocument();
    expect(people).toHaveAttribute('aria-invalid', 'true');
    expect(people).toHaveFocus();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(fake.saved).toEqual([]);

    await user.clear(people);
    await user.type(people, '2');
    expect(people).not.toHaveAttribute('aria-invalid');
  });

  it('refuses something that is not a number', async () => {
    const { user } = await openProduct();
    await user.type(screen.getByRole('textbox', { name: 'Minutes of work for one batch' }), 'ten');
    await user.click(saveBar());
    expect(await screen.findByText(/^Check «Minutes of work for one batch»/)).toBeInTheDocument();
  });

  it('clears, without asking, a value in a box that is not shown', async () => {
    const { user, fake } = await openProduct();
    // Pieces is shown for a product sold by the piece: type a number the rules refuse, then sell by
    // weight, which takes the box away.
    const pieces = screen.getByRole('textbox', { name: 'Pieces per batch' });
    await user.clear(pieces);
    await user.type(pieces, '0');
    await user.selectOptions(screen.getByRole('combobox', { name: 'How it is sold' }), 'weight');
    expect(screen.queryByRole('textbox', { name: 'Pieces per batch' })).not.toBeInTheDocument();

    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect(fake.saved[0]).toMatchObject({ data: { sellingMode: 'weight', piecesPerBatch: null } });
  });
});

describe('leaving with changes', () => {
  it('asks «Discard changes?» on Back, and keeps the typing when the answer is no', async () => {
    const { router, user } = await openProduct();
    await user.type(nameBox(), '!');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    const asked = await question();
    expect(within(asked).getByText('Discard changes?')).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Cancel' }));
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
    expect(nameBox()).toHaveValue('Green!');
  });

  it('goes back to the read view when the answer is yes, and one more Back leaves for the list', async () => {
    const { router, user } = await openProduct();
    await user.type(nameBox(), '!');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(within(await question()).getByRole('button', { name: 'Discard' }));
    // One level up: the product as stored, to read — nothing typed survives.
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
    expect(await screen.findByRole('button', { name: 'Edit product' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Green' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it('asks nothing for a product opened and left untouched', async () => {
    const { router, user } = await openProduct();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Edit product' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it('asks on every other way out too — the browser\'s Back, a link, the rail', async () => {
    const { router, user } = await openProduct();
    await user.type(nameBox(), '!');
    act(() => { void router.navigate('/orders'); });
    const asked = await question();
    expect(within(asked).getByText('Discard changes?')).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Cancel' }));
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
  });

  it('asks nothing after a save', async () => {
    const { router, user } = await openProduct();
    await user.type(nameBox(), '!');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // Back to the read view of the saved product, at the same address.
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
    expect(await screen.findByRole('button', { name: 'Edit product' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Green!' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost');
  });
});

describe('on the tablet\'s split', () => {
  it('swaps the editor for another product, and asks first when there is typing', async () => {
    split();
    const fake = anchoredSource([product('Green', { ...ANCHORED, name: 'Green' }), product('Red', { ...ANCHORED, name: 'Red', sellingPrice: 0.5, vatRate: 0 })]);
    const { router, user } = renderFoodcost('/food-cost/product/Green', { source: fake });
    await intoForm(user);
    expect(nameBox()).toHaveValue('Green');

    // Untouched: no question, the screen follows the address — to the other product's READ view.
    await user.click(screen.getByRole('button', { name: /^Red/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Red' }, LOAD)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost/product/Red');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    await intoForm(user);

    // With typing: the question first.
    await user.type(nameBox(), '!');
    await user.click(screen.getByRole('button', { name: /^Green/ }));
    const asked = await question();
    expect(within(asked).getByText('Discard changes?')).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Cancel' }));
    expect(nameBox()).toHaveValue('Red!');

    await user.click(screen.getByRole('button', { name: /^Green/ }));
    await user.click(within(await question()).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Green' }, LOAD)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
  });
});

describe('delete', () => {
  it('is for whoever runs the place only: confirmed, then said, then the list', async () => {
    const { router, user, fake } = await openProduct();
    await user.click(screen.getByRole('button', { name: 'Delete product' }));
    const asked = await question();
    expect(within(asked).getByText('Delete product?')).toBeInTheDocument();
    expect(within(asked).getByText(/^Delete “Green”\?/)).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Product deleted.')).toBeInTheDocument();
    expect(fake.saved).toEqual([{ kind: 'remove', id: 'Green' }]);
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it("hands the focus to «New product» when the deleted product's row is gone", async () => {
    const { user } = await openProduct(undefined, undefined, {}, true);
    await user.click(screen.getByRole('button', { name: 'Delete product' }));
    await user.click(within(await question()).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Product deleted.');
    await vi.waitFor(() => { expect(screen.getByRole('button', { name: 'New product' })).toHaveFocus(); });
  });

  it('keeps the product when the answer is no', async () => {
    const { user, fake } = await openProduct();
    await user.click(screen.getByRole('button', { name: 'Delete product' }));
    await user.click(within(await question()).getByRole('button', { name: 'Cancel' }));
    expect(fake.saved).toEqual([]);
    expect(nameBox()).toHaveValue('Green');
  });

  it('is offered to a manager', async () => {
    await openProduct('Green', anchoredSource([product('Green', ANCHORED)]), { session: MANAGER });
    expect(screen.getByRole('button', { name: 'Delete product' })).toBeInTheDocument();
  });

  it('is not offered to an employee, who still edits and saves', async () => {
    const { user, fake } = await openProduct('Green', anchoredSource([product('Green', ANCHORED)]), { session: EMPLOYEE });
    expect(screen.queryByRole('button', { name: 'Delete product' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Margin history' })).toBeInTheDocument();
    await user.type(nameBox(), '!');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect(fake.saved[0]).toMatchObject({ kind: 'product', data: { name: 'Green!' } });
  });
});

describe('a product changed or deleted elsewhere', () => {
  it('closes with «Product deleted.» when nobody has typed anything', async () => {
    const { router, fake } = await openProduct(undefined, undefined, {}, true);
    fake.products.delete('Green');
    act(() => { fake.push(); });
    expect(await screen.findByText('Product deleted.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost');
    await vi.waitFor(() => { expect(screen.getByRole('button', { name: 'New product' })).toHaveFocus(); });
  });

  it('is kept when there is typing on it', async () => {
    const { router, user, fake } = await openProduct();
    await user.type(nameBox(), '!');
    fake.products.delete('Green');
    act(() => { fake.push(); });
    await vi.waitFor(() => { expect(screen.queryByText('Product deleted.')).not.toBeInTheDocument(); });
    expect(router.state.location.pathname).toBe('/food-cost/product/Green');
    expect(nameBox()).toHaveValue('Green!');
  });

  it('never replaces the copy being typed on with the product as it changed elsewhere', async () => {
    const { user, fake } = await openProduct();
    await user.type(nameBox(), '!');
    fake.products.set('Green', { ...product('Green'), name: 'Renamed elsewhere', sellingPrice: 3 });
    act(() => { fake.push(); });
    expect(nameBox()).toHaveValue('Green!');
    expect(priceBox()).toHaveValue('1.2');
  });

  it('keeps asking the stored recipes: a recipe that arrives late stops being «no longer exists»', async () => {
    const fake = editorSource([product('Late', { components: [{ recipeId: 'dough', qtyKg: 1 }] })]);
    await openProduct('Late', fake);
    expect(screen.getByRole('button', { name: 'Change: This recipe no longer exists' })).toBeInTheDocument();
    fake.recipes.set('dough', { id: 'dough', name: 'Dough', ingredients: [], lossPct: 0 });
    act(() => { fake.push(); });
    expect(await screen.findByRole('button', { name: 'Change: Dough' })).toBeInTheDocument();
  });
});

describe('a phone that has not heard the recipes or the prices yet', () => {
  // The first answer of a stream held back: the phone has no local copy of it yet.
  function holdFirst(stream: 'watchRecipes' | 'watchIngredients', fake: ReturnType<typeof editorSource>) {
    let deliver: () => void = () => undefined;
    vi.mocked(fake[stream]).mockImplementation(onChange => {
      deliver = () => { onChange(stream === 'watchRecipes' ? [...fake.recipes.values()] : []); };
      return () => undefined;
    });
    return () => { deliver(); };
  }

  it('calls a recipe «no longer exists» only once the recipes have answered', async () => {
    const fake = editorSource([product('Late', { components: [{ recipeId: 'dough', qtyKg: 1 }], model: 3 })]);
    fake.recipes.set('dough', { id: 'dough', name: 'Dough', ingredients: [], lossPct: 0 });
    const arrive = holdFirst('watchRecipes', fake);
    await openProduct('Late', fake);
    expect(screen.getByRole('button', { name: 'Change: Loading…' })).toBeInTheDocument();
    expect(screen.queryByText('This recipe no longer exists')).not.toBeInTheDocument();
    act(() => { arrive(); });
    expect(await screen.findByRole('button', { name: 'Change: Dough' })).toBeInTheDocument();
    expect(screen.queryByText('This recipe no longer exists')).not.toBeInTheDocument();
  });

  it('calls an item «no longer exists» only once the ingredients have answered', async () => {
    const fake = editorSource([product('Late', { components: [{ kind: 'ingredient', ingredientId: 'nothing', qty: 10, unit: 'g' }] })]);
    const arrive = holdFirst('watchIngredients', fake);
    await openProduct('Late', fake);
    expect(screen.getByRole('button', { name: 'Change: Loading…' })).toBeInTheDocument();
    expect(screen.queryByText('This item no longer exists')).not.toBeInTheDocument();
    act(() => { arrive(); });
    expect(await screen.findByRole('button', { name: 'Change: This item no longer exists' })).toBeInTheDocument();
    expect(screen.getByText('This item no longer exists', { selector: 'p' })).toBeInTheDocument();
  });
});

describe('the work time', () => {
  const WORKED = product('Worked', { labourMinutes: 60, labourPeople: 1 });

  it('shows what the work costs to whoever runs the place, once the rate is known', async () => {
    await openProduct('Worked', editorSource([WORKED], { settings: { labourCostPerHour: 12 } }));
    await vi.waitFor(() => { expect(figure('Labour')).toHaveTextContent('£1.20'); });
    expect(figure('Cost')).toHaveTextContent('£1.40');
    expect(figure('Raw materials')).toHaveTextContent('£0.20');
    expect(figure(/^Margin/)).toHaveTextContent('Margin (without VAT, before labour)');
    expect(summary()).toHaveTextContent('Labour 120.00% · everything 140.00% of the net price');
    expect(screen.queryByText('Set the hourly labour cost in the Food cost settings to see what the work costs.')).not.toBeInTheDocument();
  });

  it('says where the rate is set when there are minutes and no rate — to whoever can set it', async () => {
    await openProduct('Worked', editorSource([WORKED], { settings: null }));
    expect(await screen.findByText('Set the hourly labour cost in the Food cost settings to see what the work costs.')).toBeInTheDocument();
    expect(within(summary()).queryByText('Labour')).not.toBeInTheDocument();
  });

  it('does not say the rate is missing while the rate has not been heard yet', async () => {
    const fake = editorSource([WORKED], { settings: { labourCostPerHour: 12 } });
    let arrive: () => void = () => undefined;
    vi.mocked(fake.watchSettings).mockImplementation(onChange => {
      arrive = () => { onChange({ labourCostPerHour: 12 }, { fromServer: true }); };
      return () => undefined;
    });
    await openProduct('Worked', fake);
    expect(screen.queryByText('Set the hourly labour cost in the Food cost settings to see what the work costs.')).not.toBeInTheDocument();
    act(() => { arrive(); });
    await screen.findByRole('group', { name: /^Summary/ });
    expect(screen.queryByText('Set the hourly labour cost in the Food cost settings to see what the work costs.')).not.toBeInTheDocument();
  });

  it('shows an employee the minutes and people but never any labour money, and never reads the rate', async () => {
    const fake = editorSource([WORKED], { settings: { labourCostPerHour: 12 } });
    await openProduct('Worked', fake, { session: EMPLOYEE });
    expect(screen.getByRole('textbox', { name: 'Minutes of work for one batch' })).toHaveValue('60');
    expect(screen.getByRole('textbox', { name: 'People working on it' })).toHaveValue('1');
    expect(within(summary()).queryByText('Labour')).not.toBeInTheDocument();
    expect(summary()).not.toHaveTextContent('Labour 120');
    expect(screen.queryByText('Set the hourly labour cost in the Food cost settings to see what the work costs.')).not.toBeInTheDocument();
    expect(fake.watchSettings).not.toHaveBeenCalled();
  });
});

describe('the editor in Italian', () => {
  it('speaks Italian: the words, the question and the VAT menu of the country', async () => {
    const fake = anchoredSource([]);
    const { user } = renderCardEditor('/food-cost/new', {
      source: fake, lang: 'it', session: { language: 'it', location: { country: 'IT' } },
    });
    await screen.findByRole('combobox', { name: 'Nome' }, LOAD);
    expect(screen.getByRole('heading', { level: 2, name: 'Nuovo prodotto' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Nome' })).toHaveAttribute('placeholder', 'Nome del prodotto');
    expect(screen.getByRole('heading', { level: 3, name: 'Composto da' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '22% — ordinaria' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Inserisci il nome del prodotto.')).toBeInTheDocument();

    await user.type(screen.getByRole('combobox', { name: 'Nome' }), 'Cornetto');
    await addAnchor(user);
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    const asked = await question();
    expect(within(asked).getByText('Vuoi salvare il prodotto?')).toBeInTheDocument();
    await user.click(within(asked).getByRole('button', { name: 'Salva' }));
    expect(await screen.findByText('Prodotto aggiunto.')).toBeInTheDocument();
    expect(fake.saved).toHaveLength(1);
  });
});

describe('the page', () => {
  it('has one h1, one main, and the product\'s name as its screen\'s title', async () => {
    await openProduct(undefined, undefined, {}, true);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: 'Green' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Green' })).toBeInTheDocument();
  });

  it('keeps the title the product has while its name is retyped', async () => {
    const { user } = await openProduct();
    await user.type(nameBox(), ' extra');
    expect(screen.getByRole('heading', { level: 2, name: 'Green' })).toBeInTheDocument();
  });
});
