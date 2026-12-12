import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { ANCHORED, anchoredSource, intoForm } from '../testing/foodcostEditorFixtures';
import { LOAD, product } from '../testing/renderFoodcost';
import { renderCardEditor } from '../testing/renderCardEditor';
import { NONE_TARGET, wordTargetKey } from './targetsModel';

// The food cost target in the card's editor and its read view (12 Dec 2026): an empty box follows the category — its number is the box's
// placeholder and a note says so — a number typed is the card's own, and «Back to …» gives the card back to its category. Fake data only.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const DOLCI = wordTargetKey('Dolci');
const PANE = wordTargetKey('Pane');
const DOCS = [{ id: 'c-dolci', name: 'Dolci', rank: 1 }, { id: 'c-pane', name: 'Pane', rank: 2 }];
const CARD = { ...ANCHORED, model: 4, name: 'Bun', categoryId: 'c-dolci', foodCostTarget: null };

function source(fields: Record<string, unknown> = {}, targets: Record<string, number> | null = { [DOLCI]: 30, [PANE]: 22 }) {
  return anchoredSource([product('bun', { ...CARD, ...fields })], {
    categories: DOCS,
    recipeCategories: ['Dolci', 'Pane'],
    targets,
  });
}

async function form(fake = source(), options = {}) {
  const view = renderCardEditor('/food-cost/product/bun', { source: fake, ...options });
  await intoForm(view.user);
  return { ...view, fake, box: await screen.findByRole('textbox', { name: 'Food cost target (%)' }, LOAD) };
}

describe('the target box of the card\'s editor', () => {
  it('shows the category\'s number as the placeholder and says where it comes from', async () => {
    const { box } = await form();
    expect(box).toHaveValue('');
    expect(box).toHaveAttribute('placeholder', '30');
    expect(box).toHaveAccessibleDescription('From the Dolci category');
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it('has the guide\'s «?» beside the label', async () => {
    await form();
    expect(screen.getAllByRole('button', { name: 'Food cost guide' }).length).toBeGreaterThan(0);
  });

  it('says nothing, and keeps the plain placeholder, when the category has no target', async () => {
    const { box } = await form(source({}, { [PANE]: 22 }));
    expect(box).toHaveAttribute('placeholder', '0');
    expect(box).not.toHaveAccessibleDescription();
  });

  it('a number typed is «For this product only», with a way back to the category\'s number', async () => {
    const { box, user } = await form();
    await user.type(box, '27');
    expect(box).toHaveAccessibleDescription('For this product only');
    expect(screen.getByRole('button', { name: 'Back to Dolci (30%)' })).toBeInTheDocument();
  });

  it('«Back to» empties the box and leaves the focus on it, and the note follows the category again', async () => {
    const { box, user } = await form();
    await user.type(box, '27');
    await user.click(screen.getByRole('button', { name: 'Back to Dolci (30%)' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    expect(box).toHaveAccessibleDescription('From the Dolci category');
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it('a number typed with no category target says «For this product only» and offers no way back', async () => {
    const { box, user } = await form(source({}, null));
    await user.type(box, '27');
    expect(box).toHaveAccessibleDescription('For this product only');
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it('follows the category picked in the form BEFORE it is saved', async () => {
    const { box, user, fake } = await form();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Pane');
    expect(box).toHaveAttribute('placeholder', '22');
    expect(box).toHaveAccessibleDescription('From the Pane category');
    await user.type(box, '27');
    expect(screen.getByRole('button', { name: 'Back to Pane (22%)' })).toBeInTheDocument();
    expect(fake.saved).toEqual([]);
  });

  it('quotes the group\'s name for the two groups that are no category word', async () => {
    const { box, user } = await form(source({ categoryId: null }, { [NONE_TARGET]: 20 }));
    expect(box).toHaveAttribute('placeholder', '20');
    expect(box).toHaveAccessibleDescription('From “No category”');
    await user.type(box, '27');
    expect(screen.getByRole('button', { name: 'Back to No category (20%)' })).toBeInTheDocument();
  });

  it('writes the card with an empty target when the person went back to the category', async () => {
    const { box, user, fake } = await form(source({ foodCostTarget: 27 }));
    expect(box).toHaveValue('27');
    await user.click(screen.getByRole('button', { name: 'Back to Dolci (30%)' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved.some(save => save.kind === 'product')).toBe(true); });
    expect(fake.saved.find(save => save.kind === 'product')?.data).toMatchObject({ foodCostTarget: null });
  });
});

describe('in Italian', () => {
  it('speaks Italian: the note, the way back and the group\'s quoted name', async () => {
    const view = renderCardEditor('/food-cost/product/bun', {
      source: source(), lang: 'it', session: { language: 'it', location: { country: 'IT' } },
    });
    await intoForm(view.user);
    const box = await screen.findByRole('textbox', { name: 'Obiettivo di food cost (%)' }, LOAD);
    expect(box).toHaveAccessibleDescription('Dalla categoria Dolci');
    await view.user.type(box, '27');
    expect(box).toHaveAccessibleDescription('Solo per questo prodotto');
    expect(screen.getByRole('button', { name: 'Torna a Dolci (30%)' })).toBeInTheDocument();
  });

  it('quotes a group with the Italian guillemets', async () => {
    const view = renderCardEditor('/food-cost/product/bun', {
      source: source({ categoryId: null }, { [NONE_TARGET]: 20 }), lang: 'it', session: { language: 'it', location: { country: 'IT' } },
    });
    await intoForm(view.user);
    expect(await screen.findByRole('textbox', { name: 'Obiettivo di food cost (%)' }, LOAD)).toHaveAccessibleDescription('Da «Senza categoria»');
  });
});

describe('the read view', () => {
  async function read(fake = source(), options = {}) {
    renderCardEditor('/food-cost/product/bun', { source: fake, ...options });
    const price = await screen.findByRole('region', { name: 'Price' }, LOAD);
    return price;
  }
  const rowOf = (card: HTMLElement, label: string) => within(card).getByText(label).closest('div') as HTMLElement;

  it('shows the category\'s number and says whose it is', async () => {
    const price = await read();
    expect(rowOf(price, 'Food cost target (%)')).toHaveTextContent('30.00% · from the Dolci category');
  });

  it('shows the card\'s own number as it is, with no source, when it has one', async () => {
    const price = await read(source({ foodCostTarget: 27 }));
    const row = rowOf(price, 'Food cost target (%)');
    expect(row).toHaveTextContent('27.00%');
    expect(row).not.toHaveTextContent('from the');
  });

  it('quotes the name of the two groups that are no category word', async () => {
    const price = await read(source({ categoryId: null }, { [NONE_TARGET]: 20 }));
    expect(rowOf(price, 'Food cost target (%)')).toHaveTextContent('20.00% · from “No category”');
  });

  it('says «Not set» with no own number and no category number', async () => {
    const price = await read(source({}, null));
    expect(rowOf(price, 'Food cost target (%)')).toHaveTextContent('Not set');
  });

  it('has the guide\'s «?» in the row, and no box to type in', async () => {
    const price = await read();
    expect(within(rowOf(price, 'Food cost target (%)')).getByRole('button', { name: 'Food cost guide' })).toBeInTheDocument();
    expect(within(price).queryByRole('textbox')).not.toBeInTheDocument();
  });
});
