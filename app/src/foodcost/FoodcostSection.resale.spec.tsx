import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { ANCHORED, anchoredSource, editorSource, intoForm } from '../testing/foodcostEditorFixtures';
import { LOAD, product } from '../testing/renderFoodcost';
import { renderCardEditor } from '../testing/renderCardEditor';

// Resale lines (13 Dec 2026): something bought and sold as it is (a jar of cream in the box of a panettone), in a section of its own
// after the packaging, with a «Markup ×» box that is required. In the saved card they are lines of `packaging` that carry a `markup`.
// Also here: «By the piece» starts the pieces box at 1.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

// A jar of cream filed as resale and priced £3.35 each; a second one bought by the kilo with its piece weight said; a box.
const JAR = { id: 'jar', name: 'Pistachio cream', kind: 'resale', active: true } as const;
const JAR_KG = { id: 'jarkg', name: 'Cream by weight', active: true, unit: 'kg' } as const;
const PRICES = { jar: { priceUnit: 'pcs', pricePerUnit: 3.35 }, jarkg: { priceUnit: 'kg', pricePerUnit: 10, unitWeightKg: 0.19 } } as const;

const resale = () => screen.getByRole('region', { name: 'Resale' });
const packaging = () => screen.getByRole('region', { name: 'Packaging' });
const saveBar = () => screen.getByRole('button', { name: 'Save' });
const chooser = () => screen.findByRole('dialog', undefined, LOAD);
const question = () => screen.findByRole('alertdialog', undefined, LOAD);
const markupBoxes = () => within(resale()).getAllByRole('textbox', { name: 'Markup ×' });

const source = (products: ReturnType<typeof product>[]) => anchoredSource(products, {
  ingredients: [
    { id: 'flour', name: 'Flour', active: true, unit: 'kg' }, JAR, JAR_KG,
    { id: 'box', name: 'Box', kind: 'packaging', active: true },
  ],
  prices: { flour: { priceUnit: 'kg', pricePerUnit: 2 }, box: { priceUnit: 'pcs', pricePerUnit: 0.25 }, ...PRICES },
});

async function open(path: string, fake: ReturnType<typeof source>) {
  const view = renderCardEditor(path, { source: fake });
  await intoForm(view.user);
  return { ...view, fake };
}

async function confirmSave(user: UserEvent) {
  await user.click(within(await question()).getByRole('button', { name: 'Save' }));
}

describe('the Resale section', () => {
  it('comes right after the packaging, with an add button of its own', async () => {
    await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    const titles = screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent);
    expect(titles.indexOf('Resale')).toBe(titles.indexOf('Packaging') + 1);
    expect(within(resale()).getByRole('button', { name: '+ Add resale item' })).toBeInTheDocument();
  });

  it('offers what is resale or food, never packaging, and says so when there is nothing', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    const dialog = await chooser();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Choose a resale item' })).toBeInTheDocument();
    const names = within(dialog).getAllByRole('listitem').map(item => item.textContent);
    expect(names).toEqual(['Cream by weightpriced by weight', 'Flourpriced by weight', 'Pistachio cream£3.35 each']);
    expect(within(dialog).queryByText('Box')).not.toBeInTheDocument();
  });

  it('is not drawn for a semi-finished card', async () => {
    await open('/food-cost/product/Base', source([product('Base', { ...ANCHORED, kind: 'semi' })]));
    expect(screen.queryByRole('region', { name: 'Resale' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Packaging' })).not.toBeInTheDocument();
  });

  it('adds a line with quantity 1 and an EMPTY markup box, its example as the placeholder, and says what it costs', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));

    const pieces = within(resale()).getByRole('textbox', { name: 'Pieces' });
    expect(pieces).toHaveFocus();
    const [markup] = markupBoxes();
    expect(markup).toHaveValue('');
    expect(markup).toHaveAttribute('placeholder', '2.5');
    expect(pieces).toHaveValue('1');
    expect(within(resale()).getByText('£3.35 each · this amount £3.35')).toBeInTheDocument();
    // The packaging section did not take the line.
    expect(within(packaging()).queryByRole('textbox', { name: 'Pieces' })).not.toBeInTheDocument();
  });

  it('blocks Save while the markup is empty or out of range: jumps to the box, marks it, says why, keeps what was typed', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));

    await user.click(saveBar());
    const [markup] = markupBoxes();
    expect(markup).toHaveFocus();
    expect(markup).toHaveAttribute('aria-invalid', 'true');
    expect(within(resale()).getByText('Check «Markup ×»: it must be between 1 and 20.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await user.type(markup!, '25');
    expect(markup).not.toHaveAttribute('aria-invalid');
    await user.click(saveBar());
    expect(markupBoxes()[0]).toHaveValue('25');
    expect(markupBoxes()[0]).toHaveAttribute('aria-invalid', 'true');
    expect(fake.saved).toEqual([]);
  });

  it('blocks Save while the quantity is empty or zero: jumps to the box, marks it, says why, keeps what was typed', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    await user.type(markupBoxes()[0]!, '2.5');
    const pieces = within(resale()).getByRole('textbox', { name: 'Pieces' });
    await user.clear(pieces);

    await user.click(saveBar());
    expect(pieces).toHaveFocus();
    expect(pieces).toHaveAttribute('aria-invalid', 'true');
    expect(pieces).toHaveAccessibleDescription('Check the quantity: it must be more than 0.');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await user.type(pieces, '0');
    expect(pieces).not.toHaveAttribute('aria-invalid');
    await user.click(saveBar());
    expect(within(resale()).getByRole('textbox', { name: 'Pieces' })).toHaveValue('0');
    expect(within(resale()).getByRole('textbox', { name: 'Pieces' })).toHaveAttribute('aria-invalid', 'true');
    expect(markupBoxes()[0]).toHaveValue('2.5');
    expect(fake.saved).toEqual([]);
  });

  it('never asks that of ordinary packaging: an empty quantity there still opens the usual question', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(packaging()).getByRole('button', { name: /^\+ Add/ }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Box/ }));
    await user.click(saveBar());
    expect(await question()).toBeInTheDocument();
  });

  it('names the quantity as the packaging does, above the lines, and its help says it is per unit sold', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, sellingMode: 'piece', piecesPerBatch: 10 })]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    expect(within(resale()).getByText('Quantity per piece')).toBeInTheDocument();
    await user.click(within(resale()).getByRole('button', { name: 'Explanation: Resale' }));
    expect(await screen.findByText(/The quantity is for each unit you sell\./)).toBeInTheDocument();
  });

  it('gives no suggested price, and no «Use this price», while a resale line has no markup; the price comes with it', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, vatRate: 10, foodCostTarget: 25, sellingPrice: null })]));
    const suggestion = () => screen.getByRole('group', { name: 'Suggested price' });
    expect(within(suggestion()).getByRole('button', { name: 'Use this price' })).toBeInTheDocument();
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    expect(within(suggestion()).getByText('—')).toBeInTheDocument();
    expect(within(suggestion()).queryByRole('button', { name: 'Use this price' })).not.toBeInTheDocument();
    await user.type(markupBoxes()[0]!, '2.5');
    expect(within(suggestion()).queryByText('—')).not.toBeInTheDocument();
    expect(within(suggestion()).getByRole('button', { name: 'Use this price' })).toBeInTheDocument();
    expect(within(suggestion()).getByText('With VAT at 10.00%, for a 25.00% food cost + resale.')).toBeInTheDocument();
  });

  it('saves the line inside `packaging`, after the packaging, with its markup as a number — a comma counts as a point', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, packaging: [{ ingredientId: 'box', qtyPcs: 1 }] })]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    await user.type(markupBoxes()[0]!, '2,5');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect((fake.saved[0]?.data as { packaging: unknown[] }).packaging).toEqual([
      { ingredientId: 'box', qtyPcs: 1 },
      { ingredientId: 'jar', qtyPcs: 1, markup: 2.5 },
    ]);
  });

  it('opens a saved resale line in its own section, and saving with nothing changed keeps its markup', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', {
      ...ANCHORED, packaging: [{ ingredientId: 'box', qtyPcs: 1 }, { ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }],
    })]));
    expect(markupBoxes()).toHaveLength(1);
    expect(markupBoxes()[0]).toHaveValue('2.5');
    expect(within(packaging()).getAllByRole('textbox', { name: 'Pieces' })).toHaveLength(1);
    // Only the name changes; the saved lines come back as they were.
    await user.type(screen.getByRole('combobox', { name: 'Name' }), 'x');
    await user.click(saveBar());
    await confirmSave(user);
    await screen.findByText('Product saved.');
    expect((fake.saved[0]?.data as { packaging: unknown[] }).packaging).toEqual([
      { ingredientId: 'box', qtyPcs: 1 },
      { ingredientId: 'jar', qtyPcs: 1, markup: 2.5 },
    ]);
  });

  it('counts a resale item bought by weight through what one piece weighs', async () => {
    await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, packaging: [{ ingredientId: 'jarkg', qtyPcs: 2, markup: 2 }] })]));
    // 2 pieces × 0.19 kg × £10/kg
    expect(within(resale()).getByText(/this amount £3\.80/)).toBeInTheDocument();
  });

  it('removes a resale line with its bin', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, packaging: [{ ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }] })]));
    await user.click(within(resale()).getByRole('button', { name: 'Remove resale item' }));
    expect(screen.queryByRole('textbox', { name: 'Markup ×' })).not.toBeInTheDocument();
  });
});

describe('the read view and the preview', () => {
  it('draws a Resale section only when there are resale lines: name, quantity, cost and «×2.5»', async () => {
    const fake = source([product('Green', { ...ANCHORED, packaging: [{ ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }] })]);
    renderCardEditor('/food-cost/product/Green', { source: fake });
    await screen.findByRole('button', { name: 'Edit product' }, LOAD);
    const section = screen.getByRole('region', { name: 'Resale' });
    expect(within(section).getByText('Pistachio cream')).toBeInTheDocument();
    expect(section).toHaveTextContent('×2.5');
    expect(section).toHaveTextContent('£3.35');
    // Packaging, which holds no ordinary line here, says so.
    expect(within(screen.getByRole('region', { name: 'Packaging' })).getByText('Nothing yet')).toBeInTheDocument();
  });

  it('draws none for a card with no resale line', async () => {
    renderCardEditor('/food-cost/product/Green', { source: source([product('Green', ANCHORED)]) });
    await screen.findByRole('button', { name: 'Edit product' }, LOAD);
    expect(screen.queryByRole('region', { name: 'Resale' })).not.toBeInTheDocument();
  });
});

describe('«By the piece» starts the pieces at 1', () => {
  const sold = () => screen.getByRole('combobox', { name: 'How it is sold' });
  const pieces = () => screen.getByRole('textbox', { name: 'Pieces per batch' });

  it('fills an empty pieces box when the person chooses «By the piece»', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('1');
  });

  it('never replaces a number already typed', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'piece');
    await user.clear(pieces());
    await user.type(pieces(), '12');
    await user.selectOptions(sold(), 'weight');
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('12');
  });

  it('leaves a pack alone: no pieces box, nothing filled', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'pack');
    expect(screen.queryByRole('textbox', { name: 'Pieces per batch' })).not.toBeInTheDocument();
  });

  // The 1 was the app's, not the person's: when the way of selling no longer asks for pieces, the box goes back to what it held (nothing).
  it('takes its automatic 1 away again when the card is no longer sold by the piece', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('1');
    await user.selectOptions(sold(), 'pack');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'pcs');
    expect(pieces()).toHaveValue('');
    // …and fills it again for the piece, the person having typed nothing.
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('1');
    await user.selectOptions(sold(), 'weight');
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('1');
  });

  it('takes it away when the pack stops being counted in pieces, and keeps it while it is', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'pack');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'pcs');
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('1');
    await user.selectOptions(sold(), 'pack');
    expect(pieces()).toHaveValue('1');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'g');
    expect(screen.queryByRole('textbox', { name: 'Pieces per batch' })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'pcs');
    expect(pieces()).toHaveValue('');
  });

  it('keeps a number the person typed, and a number the card already held, through weight and back', async () => {
    const { user } = await open('/food-cost/new', editorSource([]));
    await user.selectOptions(sold(), 'piece');
    await user.clear(pieces());
    await user.type(pieces(), '12');
    await user.selectOptions(sold(), 'pack');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Unit' }), 'pcs');
    expect(pieces()).toHaveValue('12');
  });

  it('leaves the stored pieces of an existing card alone when the person goes to weight and back', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, sellingMode: 'piece', piecesPerBatch: 8 })]));
    await user.selectOptions(sold(), 'weight');
    await user.selectOptions(sold(), 'piece');
    expect(pieces()).toHaveValue('8');
    await user.selectOptions(sold(), 'weight');
    await user.selectOptions(sold(), 'pack');
    // The pack's own unit menu is the one with a «Choose» option (the recipe lines have menus of their own).
    const packUnit = screen.getAllByRole('combobox', { name: 'Unit' }).find(menu => menu.querySelector('option[value=""]') !== null);
    await user.selectOptions(packUnit!, 'pcs');
    expect(pieces()).toHaveValue('8');
  });

  it('fills nothing when an existing card is opened', async () => {
    await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, sellingMode: 'piece', piecesPerBatch: null })]));
    expect(pieces()).toHaveValue('');
  });
});
