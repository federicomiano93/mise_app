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

  it('adds a line with an EMPTY markup box, its example as the placeholder, and says what it costs', async () => {
    const { user } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));

    const pieces = within(resale()).getByRole('textbox', { name: 'Pieces' });
    expect(pieces).toHaveFocus();
    const [markup] = markupBoxes();
    expect(markup).toHaveValue('');
    expect(markup).toHaveAttribute('placeholder', '2.5');
    await user.type(pieces, '1');
    expect(within(resale()).getByText('£3.35 each · this amount £3.35')).toBeInTheDocument();
    // The packaging section did not take the line.
    expect(within(packaging()).queryByRole('textbox', { name: 'Pieces' })).not.toBeInTheDocument();
  });

  it('blocks Save while the markup is empty or out of range: jumps to the box, marks it, says why, keeps what was typed', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', ANCHORED)]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    await user.type(within(resale()).getByRole('textbox', { name: 'Pieces' }), '1');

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

  it('saves the line inside `packaging`, after the packaging, with its markup as a number — a comma counts as a point', async () => {
    const { user, fake } = await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, packaging: [{ ingredientId: 'box', qtyPcs: 1 }] })]));
    await user.click(within(resale()).getByRole('button', { name: '+ Add resale item' }));
    await user.click(within(await chooser()).getByRole('button', { name: /^Pistachio cream/ }));
    await user.type(within(resale()).getByRole('textbox', { name: 'Pieces' }), '1');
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

  it('fills nothing when an existing card is opened', async () => {
    await open('/food-cost/product/Green', source([product('Green', { ...ANCHORED, sellingMode: 'piece', piecesPerBatch: null })]));
    expect(pieces()).toHaveValue('');
  });
});
