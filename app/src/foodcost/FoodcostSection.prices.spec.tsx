import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { editorSource, SALT } from '../testing/foodcostEditorFixtures';
import { bareProduct, FLOUR, FLOUR_PRICES, LOAD, product, renderFoodcost, split } from '../testing/renderFoodcost';

// «Overview» (13 Dec 2026; «Suggested prices» from 28 Nov 2026): every finished product with its food cost against its target, its prices
// and its margin, grouped as the list is, filtered by search, category and status from the address, ordered worst first, and a product
// opened from it steps Back to it with the same filters. Fake data only.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const WORDS = ['Pane', 'Dolci'];
const DOCS = [{ id: 'c-pane', name: 'Pane', rank: 1 }, { id: 'c-dolci', name: 'Dolci', rank: 2 }];
const SALT_LINE = { kind: 'ingredient', ingredientId: 'salt', qty: 10, unit: 'g' };
const FLOUR_LINE = { kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' };

// A kilo of flour at £2 in a batch of ten: a piece costs £0.20, so with 20% VAT and a 25% target the price is £0.96. Sold at £1.20 a piece
// leaves 20% (green); Loose at £0.90 is 26.67% (amber); Bun sold by the kilo costs £2 a kilo against £1 net: 200% (red); Bagel (no VAT)
// and Bare (nothing said) cannot be costed.
const PRODUCTS = [
  product('Focaccia', { model: 4, categoryId: 'c-pane' }),
  product('Ciabatta', { model: 4, categoryId: 'c-pane' }),
  product('Bagel', { model: 4, categoryId: 'c-pane', vatRate: null, components: [FLOUR_LINE, SALT_LINE] }),
  product('Half', { model: 4, categoryId: 'c-pane', components: [FLOUR_LINE, SALT_LINE] }),
  // Sold by the kilo: £2 a kilo of dough, so £9.60 a kilo.
  product('Bun', { model: 4, categoryId: 'c-dolci', sellingMode: 'weight', piecesPerBatch: null }),
  bareProduct('Bare', { model: 4, categoryId: 'c-dolci' }),
  product('cake-1', { name: 'Sacher', model: 4, kind: 'finished' }),
  product('Loose', { model: 4, sellingPrice: 0.9 }),
  product('Starter', { model: 4, kind: 'semi', categoryId: 'c-pane' }),
];

function source(products = PRODUCTS, words: string[] | null = WORDS) {
  return editorSource(products, { categories: DOCS, recipes: [], recipeCategories: words });
}

const sheet = () => screen.getByRole('region', { name: /^(Overview|Panoramica)$/ });
const group = (name: string) => within(sheet()).getByRole('heading', { level: 3, name }).parentElement as HTMLElement;
// The names of a group's rows, in the order they are drawn.
const namesIn = (region: HTMLElement) => within(region).getAllByRole('listitem').map(item => item.querySelector('button > span')?.firstChild?.textContent);
const allNames = () => within(sheet()).queryAllByRole('listitem').map(item => item.querySelector('button > span')?.firstChild?.textContent);
const chip = (name: string, pressed?: boolean) => within(sheet()).getByRole('button', { name, ...(pressed === undefined ? {} : { pressed }) });
const row = (name: RegExp) => within(sheet()).getByRole('button', { name });

async function open(path = '/food-cost/prices', fake = source(), options: Record<string, unknown> = {}) {
  const view = renderFoodcost(path, { source: fake, ...options });
  await screen.findByRole('heading', { level: 2, name: /^(Overview|Panoramica)$/ }, LOAD);
  await within(sheet()).findAllByRole('listitem', undefined, LOAD);
  return view;
}

describe('the way in', () => {
  it('is a button on the list that opens the sheet at its own address, from the list', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    expect(await screen.findByRole('heading', { level: 2, name: 'Overview' }, LOAD)).toBeInTheDocument();
  });

  it('is drawn for an employee who is shown Food cost', async () => {
    renderFoodcost('/food-cost', {
      source: source(),
      session: { canManage: false, isOwner: false, role: 'staff', location: { staffShownCards: { foodcost: true } } },
    });
    expect(await screen.findByRole('button', { name: 'Overview' }, LOAD)).toBeInTheDocument();
  });

  it('Back returns to the list, and the button that opened the sheet has the focus', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Overview' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Overview' })).toHaveFocus(); });
  });

  it('opened by its address, Back replaces the sheet with the list', async () => {
    const { router, user } = await open();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
  });
});

describe('the rows', () => {
  it('lists the finished products only (a cake\'s card included), never a semi-finished card', async () => {
    await open();
    expect(allNames().sort()).toEqual(['Bagel', 'Bare', 'Bun', 'Ciabatta', 'Focaccia', 'Half', 'Loose', 'Sacher'].sort());
    expect(within(sheet()).queryByText('Starter')).not.toBeInTheDocument();
  });

  it('says the food cost against its target, the price, the suggested price with its unit and the margin', async () => {
    await open();
    expect(row(/^Focaccia/)).toHaveAccessibleName('Focaccia Food cost 20.00% / 25% On target Price £1.20 Suggested £0.96 per piece Margin £0.80');
    const bun = row(/^Bun/);
    expect(bun).toHaveAccessibleName(/^Bun Food cost 200\.00% \/ 25% Over target Price £1\.20 Suggested £9\.60 per kg Margin /);
    expect(within(bun).getByText('£9.60')).toBeInTheDocument();
  });

  it('shows the light as a dot that a screen reader never meets, with its word read instead', async () => {
    await open();
    for (const [name, status, word] of [['Bun', 'red', 'Over target'], ['Loose', 'amber', 'Slightly over'], ['Focaccia', 'green', 'On target']] as const) {
      const dot = row(new RegExp('^' + name)).querySelector('[data-status]');
      expect(dot).toHaveAttribute('data-status', status);
      expect(dot).toHaveAttribute('aria-hidden', 'true');
      expect(row(new RegExp('^' + name))).toHaveAccessibleName(new RegExp(word));
    }
  });

  it('shows «—» and the first thing missing for a product that cannot be costed, never a 0', async () => {
    await open();
    const bagel = row(/^Bagel/);
    expect(bagel).toHaveAccessibleName(/^Bagel Choose the VAT rate Food cost — /);
    expect(within(bagel).getByText('Choose the VAT rate')).toBeInTheDocument();
    expect(bagel).not.toHaveTextContent('0.00');
    expect(row(/^Bare/)).toHaveAccessibleName(/^Bare Add at least one recipe or ingredient to this product Food cost — /);
    // Bagel is partly priced too, but a row with no price has nothing to say «higher than this» about.
    expect(within(bagel).queryByText('incomplete')).not.toBeInTheDocument();
    expect(bagel).not.toHaveAccessibleName(/right price is higher/);
    // No suggested price either: the reason says why.
    expect(within(bagel).getByText('no VAT or target')).toBeInTheDocument();
    expect(within(row(/^Bare/)).getByText('no cost yet')).toBeInTheDocument();
  });

  it('still shows a suggested price for a product that has no selling price yet, and «—» for the price and the margin', async () => {
    await open('/food-cost/prices', source([...PRODUCTS, product('Fresh', { model: 4, sellingPrice: null })]));
    const fresh = row(/^Fresh/);
    expect(fresh).toHaveAccessibleName('Fresh Enter the selling price Food cost — Price — Suggested £0.96 per piece Margin —');
  });

  it('says «—» beside the % when there is no target, and keeps the light grey', async () => {
    await open('/food-cost/prices', source([...PRODUCTS, product('Free', { model: 4, foodCostTarget: null })]));
    const free = row(/^Free/);
    expect(free).toHaveAccessibleName(/^Free Food cost 20\.00% \/ — No target set Price £1\.20 /);
    expect(free.querySelector('[data-status]')).toHaveAttribute('data-status', 'none');
  });

  it('says «incomplete» on a costed row that is partly priced even when it has no suggested price, in words that fit', async () => {
    await open('/food-cost/prices', source([...PRODUCTS, product('Hollow', { model: 4, foodCostTarget: null, components: [FLOUR_LINE, SALT_LINE] })]));
    const hollow = row(/^Hollow/);
    expect(within(hollow).getByText('incomplete')).toBeInTheDocument();
    expect(hollow).toHaveAccessibleName(/Part of this product is not priced yet\./);
    expect(hollow).not.toHaveAccessibleName(/right price is higher/);
    expect(within(hollow).getByText('no VAT or target')).toBeInTheDocument();
  });

  it('says «with resale» beside a card whose % is measured against a blended target, and on no other', async () => {
    const jar = product('Cream cake', {
      model: 4, categoryId: 'c-dolci', sellingPrice: 11.01, packaging: [{ ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }],
    });
    await open('/food-cost/prices', editorSource([...PRODUCTS, jar], {
      categories: DOCS, recipes: [], recipeCategories: WORDS,
      ingredients: [FLOUR, SALT, { id: 'jar', name: 'Jar', active: true }],
      prices: { ...FLOUR_PRICES, jar: { priceUnit: 'pcs', pricePerUnit: 3.35 } },
    }));
    const cake = row(/^Cream cake/);
    expect(within(cake).getByText('with resale')).toBeInTheDocument();
    expect(cake).toHaveAccessibleName(/^Cream cake with resale Food cost 38\.69% \/ 38\.70% On target /);
    expect(within(row(/^Focaccia/)).queryByText('with resale')).not.toBeInTheDocument();
  });

  it('has a header row of labels that a screen reader skips (the cells carry their own labels)', async () => {
    await open();
    const header = within(group('Pane')).getByText('Product').parentElement as HTMLElement;
    expect(header).toHaveAttribute('aria-hidden', 'true');
    expect(within(header).getAllByText(/^(Product|Food cost|Price|Suggested|Margin)$/)).toHaveLength(5);
  });

  it('tags a partly priced product «incomplete», and says what that means', async () => {
    await open();
    const half = row(/^Half/);
    expect(within(half).getByText('incomplete')).toBeInTheDocument();
    expect(half).toHaveAccessibleName(/Part of this product is not priced yet, so the right price is higher than this\./);
    expect(within(row(/^Focaccia/)).queryByText('incomplete')).not.toBeInTheDocument();
  });

  it('draws a real list', async () => {
    await open();
    expect(within(group('Pane')).getByRole('list')).toBeInTheDocument();
  });
});

describe('the groups and their order', () => {
  it('draws the groups as the list does (the words A to Z, «Cakes», «No category» last), none that is empty', async () => {
    await open();
    const names = within(sheet()).getAllByRole('heading', { level: 3 }).map(h => h.textContent);
    expect(names).toEqual(['Dolci', 'Pane', 'Cakes', 'No category']);
  });

  it('puts the worst first, then the others by name, then the rows that cannot be costed', async () => {
    await open();
    expect(namesIn(group('Pane'))).toEqual(['Ciabatta', 'Focaccia', 'Half', 'Bagel']);
    expect(namesIn(group('Dolci'))).toEqual(['Bun', 'Bare']);
  });

  it('orders each group worst first by how far above ITS OWN target it is, then by name; the not costed last', async () => {
    await open('/food-cost/prices', source([...PRODUCTS, product('Zero', { model: 4, categoryId: 'c-pane', sellingPrice: 0.7 })]));
    // Zero: 34.29% against 25%; the three greens are at 20%, the same distance from theirs; Bagel cannot be costed.
    expect(namesIn(group('Pane'))).toEqual(['Zero', 'Ciabatta', 'Focaccia', 'Half', 'Bagel']);
  });

  it('is one flat list, worst first, with no chips, when the venue has no category', async () => {
    await open('/food-cost/prices', source(PRODUCTS, []));
    expect(allNames()).toEqual(['Bun', 'Loose', 'Ciabatta', 'Focaccia', 'Half', 'Sacher', 'Bagel', 'Bare']);
    expect(within(sheet()).queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
    expect(within(sheet()).queryByRole('group', { name: 'Categories' })).not.toBeInTheDocument();
  });
});

describe('the filters', () => {
  it('searches the names, and says how many products are shown', async () => {
    const { router, user } = await open();
    expect(within(sheet()).getByRole('status')).toHaveTextContent('8 products');
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'ciab');
    expect(allNames()).toEqual(['Ciabatta']);
    expect(within(sheet()).getByRole('status')).toHaveTextContent('1 product');
    expect(router.state.location.search).toBe('?q=ciab');
  });

  it('says so when nothing matches', async () => {
    const { user } = await open();
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'zzz');
    expect(within(sheet()).getByText('No product with these filters.')).toBeInTheDocument();
    expect(within(sheet()).getByRole('status')).toHaveTextContent('0 products');
  });

  it('has «All» on to begin with, and several chips can be on together', async () => {
    const { router, user } = await open();
    expect(chip('All', true)).toBeInTheDocument();
    await user.click(chip('Dolci'));
    await user.click(chip('Cakes'));
    expect(chip('All', false)).toBeInTheDocument();
    expect(chip('Dolci', true)).toBeInTheDocument();
    expect(chip('Cakes', true)).toBeInTheDocument();
    expect(chip('Pane', false)).toBeInTheDocument();
    expect(allNames()).toEqual(['Bun', 'Bare', 'Sacher']);
    expect(router.state.location.search).toBe('?cat=dolci&cat=__cakes__');
  });

  it('«All» clears the chips, and turning every chip off is «All» again', async () => {
    const { router, user } = await open();
    await user.click(chip('Pane'));
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half', 'Bagel']);
    await user.click(chip('All'));
    expect(chip('All', true)).toBeInTheDocument();
    expect(allNames()).toHaveLength(8);
    await user.click(chip('Pane'));
    await user.click(chip('Pane'));
    expect(chip('All', true)).toBeInTheDocument();
    expect(router.state.location.search).toBe('');
  });

  it('combines a chip with the search', async () => {
    const { user } = await open();
    await user.click(chip('Pane'));
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'a');
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half', 'Bagel']);
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'c');
    expect(allNames()).toEqual(['Focaccia']);
  });

  it('reads the filters from the address, and ignores a category the venue does not have', async () => {
    await open('/food-cost/prices?cat=dolci&cat=gone&q=bu');
    expect(allNames()).toEqual(['Bun']);
    expect(chip('Dolci', true)).toBeInTheDocument();
    expect(within(sheet()).getByRole('searchbox', { name: 'Search product' })).toHaveValue('bu');
  });

  it('treats an address with only unknown categories as «All»', async () => {
    await open('/food-cost/prices?cat=gone');
    expect(chip('All', true)).toBeInTheDocument();
    expect(allNames()).toHaveLength(8);
  });
});

const light = (name: string, pressed?: boolean, group = 'Status') => within(within(sheet()).getByRole('group', { name: group })).getByRole('button', { name, ...(pressed === undefined ? {} : { pressed }) });

describe('the status filter', () => {
  it('has «All» on to begin with, then one chip per light, each with its count', async () => {
    await open();
    expect(light('All 8', true)).toBeInTheDocument();
    expect(light('Over target 1', false)).toBeInTheDocument();
    expect(light('Close 1', false)).toBeInTheDocument();
    expect(light('On target 4', false)).toBeInTheDocument();
    expect(light('To complete 2', false)).toBeInTheDocument();
  });

  it('shows only that light (one at a time), writes it in the address, and pressing it again is «All»', async () => {
    const { router, user } = await open();
    await user.click(light('Over target 1'));
    expect(allNames()).toEqual(['Bun']);
    expect(light('Over target 1', true)).toBeInTheDocument();
    expect(light('All 8', false)).toBeInTheDocument();
    expect(router.state.location.search).toBe('?light=red');
    expect(within(sheet()).getByRole('status')).toHaveTextContent('1 product');
    await user.click(light('To complete 2'));
    expect(allNames()).toEqual(['Bare', 'Bagel']);
    expect(light('Over target 1', false)).toBeInTheDocument();
    expect(router.state.location.search).toBe('?light=todo');
    await user.click(light('To complete 2'));
    expect(allNames()).toHaveLength(8);
    expect(router.state.location.search).toBe('');
  });

  it('counts what the search and the category chips leave, never what the status itself leaves', async () => {
    const { user } = await open();
    await user.click(chip('Pane'));
    expect(light('All 4')).toBeInTheDocument();
    expect(light('Over target 0')).toBeInTheDocument();
    expect(light('On target 3')).toBeInTheDocument();
    expect(light('To complete 1')).toBeInTheDocument();
    await user.click(light('On target 3'));
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half']);
    // The counts stay: the status is not among their reasons.
    expect(light('All 4')).toBeInTheDocument();
    expect(light('To complete 1')).toBeInTheDocument();
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'foc');
    expect(allNames()).toEqual(['Focaccia']);
    expect(light('All 1')).toBeInTheDocument();
    expect(light('On target 1', true)).toBeInTheDocument();
    expect(light('To complete 0')).toBeInTheDocument();
  });

  it('combines with the categories and the search from the address, and a group left with nothing is not drawn', async () => {
    await open('/food-cost/prices?cat=pane&cat=dolci&light=todo');
    expect(allNames()).toEqual(['Bare', 'Bagel']);
    expect(within(sheet()).getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Dolci', 'Pane']);
    expect(light('To complete 2', true)).toBeInTheDocument();
  });

  it('says so when the status leaves nothing', async () => {
    const { user } = await open('/food-cost/prices?cat=dolci');
    await user.click(light('Close 0'));
    expect(within(sheet()).getByText('No product with these filters.')).toBeInTheDocument();
  });

  it('ignores a status it does not know', async () => {
    await open('/food-cost/prices?light=purple');
    expect(light('All 8', true)).toBeInTheDocument();
    expect(allNames()).toHaveLength(8);
  });

  it('keeps an old address (?cat=…&q=…) working, with the original order', async () => {
    await open('/food-cost/prices?cat=pane&q=a');
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half', 'Bagel']);
    expect(light('All 4', true)).toBeInTheDocument();
  });
});

describe('the chips on a phone', () => {
  // jsdom has no layout: the offsets are answered by hand. A chip at 400px in a box 200px wide is centred: 400 − (200 − 80) / 2 = 340.
  it('brings a chip that is on when the page opens into view, inside its own line', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function offsetLeft(this: HTMLElement) { return this.getAttribute('aria-pressed') === 'true' ? 400 : 0; });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    await open('/food-cost/prices?cat=pane&light=green');
    expect(within(sheet()).getByRole('group', { name: 'Categories' }).scrollLeft).toBe(340);
    expect(within(sheet()).getByRole('group', { name: 'Status' }).scrollLeft).toBe(340);
    vi.restoreAllMocks();
  });

  it('leaves a line that starts with «All» where it is', async () => {
    await open();
    expect(within(sheet()).getByRole('group', { name: 'Status' }).scrollLeft).toBe(0);
  });
});

describe('the order', () => {
  const sort = (name: string, pressed?: boolean) => within(within(sheet()).getByRole('group', { name: 'Sort' })).getByRole('button', { name, ...(pressed === undefined ? {} : { pressed }) });

  it('is worst first to begin with, and «Name» puts each group A to Z, in the address', async () => {
    const { router, user } = await open();
    expect(sort('Worst first', true)).toBeInTheDocument();
    expect(namesIn(group('Dolci'))).toEqual(['Bun', 'Bare']);
    await user.click(sort('Name'));
    expect(sort('Name', true)).toBeInTheDocument();
    expect(sort('Worst first', false)).toBeInTheDocument();
    expect(namesIn(group('Dolci'))).toEqual(['Bare', 'Bun']);
    expect(namesIn(group('Pane'))).toEqual(['Bagel', 'Ciabatta', 'Focaccia', 'Half']);
    expect(router.state.location.search).toBe('?sort=name');
    await user.click(sort('Worst first'));
    expect(namesIn(group('Dolci'))).toEqual(['Bun', 'Bare']);
    expect(router.state.location.search).toBe('');
  });

  it('is read from the address and kept with the other filters', async () => {
    const { router, user } = await open('/food-cost/prices?sort=name&light=todo');
    expect(sort('Name', true)).toBeInTheDocument();
    expect(allNames()).toEqual(['Bare', 'Bagel']);
    await user.click(chip('Pane'));
    expect(router.state.location.search).toBe('?cat=pane&light=todo&sort=name');
  });

  it('ignores an order it does not know', async () => {
    await open('/food-cost/prices?sort=price');
    expect(sort('Worst first', true)).toBeInTheDocument();
  });
});

describe.each([['a phone', false], ['the tablet\'s split', true]])('a product opened from the sheet, on %s', (_where, onSplit) => {
  beforeEach(() => { if (onSplit) split(); });

  it('opens its card, and Back (the card\'s and the browser\'s) returns to the sheet with the same filters', async () => {
    const { router, user } = await open('/food-cost/prices?cat=dolci&cat=pane&q=b');
    expect(allNames()).toEqual(['Bun', 'Bare', 'Ciabatta', 'Bagel']);
    await user.click(row(/^Bun/));
    expect(router.state.location.pathname).toBe('/food-cost/product/Bun');
    const back = await screen.findByRole('button', { name: 'Back' }, LOAD);

    await user.click(back);
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    expect(router.state.location.search).toBe('?cat=dolci&cat=pane&q=b');
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    expect(allNames()).toEqual(['Bun', 'Bare', 'Ciabatta', 'Bagel']);
    expect(chip('Dolci', true)).toBeInTheDocument();
    expect(within(sheet()).getByRole('searchbox', { name: 'Search product' })).toHaveValue('b');
    await waitFor(() => { expect(row(/^Bun/)).toHaveFocus(); });

    await user.click(row(/^Bun/));
    await screen.findByRole('button', { name: 'Back' }, LOAD);
    await router.navigate(-1);
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost/prices'); });
    expect(router.state.location.search).toBe('?cat=dolci&cat=pane&q=b');
    await screen.findByRole('region', { name: 'Overview' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    expect(allNames()).toEqual(['Bun', 'Bare', 'Ciabatta', 'Bagel']);
  });

  it('brings the status and the order back with Back, and the focus to the row', async () => {
    const { router, user } = await open('/food-cost/prices?cat=pane&light=green&sort=name');
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half']);
    await user.click(row(/^Half/));
    expect(router.state.location.pathname).toBe('/food-cost/product/Half');
    await user.click(await screen.findByRole('button', { name: 'Back' }, LOAD));
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    expect(router.state.location.search).toBe('?cat=pane&light=green&sort=name');
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    expect(allNames()).toEqual(['Ciabatta', 'Focaccia', 'Half']);
    expect(light('On target 3', true)).toBeInTheDocument();
    await waitFor(() => { expect(row(/^Half/)).toHaveFocus(); });
  });

  it('keeps the filters written while the sheet was open as the entry Back returns to (replace, no pile of entries)', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    await within(await screen.findByRole('region', { name: 'Overview' }, LOAD)).findAllByRole('listitem', undefined, LOAD);
    await user.click(chip('Pane'));
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Search product' }), 'foc');
    await user.click(row(/^Focaccia/));
    await user.click(await screen.findByRole('button', { name: 'Back' }, LOAD));
    expect(router.state.location.search).toBe('?cat=pane&q=foc');
    // The sheet's Back goes straight to the list: the filters wrote no entry of their own.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  // From the list, not by address: the row that opened the card has the focus when Back lands on the sheet, not the sheet's heading.
  it('gives the focus back to the row that opened the product, when the sheet was reached from the list', async () => {
    const { user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    await screen.findByRole('region', { name: 'Overview' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await user.click(row(/^Focaccia/));
    await user.click(await screen.findByRole('button', { name: 'Back' }, LOAD));
    await screen.findByRole('region', { name: 'Overview' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await waitFor(() => { expect(row(/^Focaccia/)).toHaveFocus(); });
  });
});

describe('the list beside a product opened from the sheet (the split)', () => {
  beforeEach(() => { split(); });

  // The list beside the card shows «Overview»: pressing it must not replace the card with a bare sheet.
  it('steps back to the sheet with its filters instead of adding a second sheet entry', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    await screen.findByRole('region', { name: 'Overview' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await user.click(chip('Pane'));
    await user.click(row(/^Focaccia/));
    await screen.findByRole('button', { name: 'Back' }, LOAD);

    await user.click(screen.getByRole('button', { name: 'Overview' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost/prices'); });
    expect(router.state.location.search).toBe('?cat=pane');
    await screen.findByRole('region', { name: 'Overview' }, LOAD);

    // One sheet entry only: its Back is the list.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
  });
});

describe('the browser\'s Back from the sheet to the list', () => {
  it('gives the focus to the button that opened the sheet', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Overview' }, LOAD));
    await screen.findByRole('region', { name: 'Overview' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await router.navigate(-1);
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost'); });
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Overview' })).toHaveFocus(); });
  });
});

describe('Italian', () => {
  const ITALY = { lang: 'it' as const, session: { location: { country: 'IT' } } };

  it('is called «Panoramica», with the venue\'s money and the Italian words', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source(), ...ITALY });
    await user.click(await screen.findByRole('button', { name: 'Panoramica' }, LOAD));
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    await within(await screen.findByRole('region', { name: 'Panoramica' }, LOAD)).findAllByRole('listitem', undefined, LOAD);
    expect(row(/^Focaccia/)).toHaveTextContent(/0,96/);
    expect(row(/^Focaccia/)).toHaveTextContent('al pezzo');
    expect(row(/^Bun/)).toHaveTextContent('al kg');
    expect(row(/^Bagel/)).toHaveTextContent('manca IVA o obiettivo');
    expect(row(/^Bare/)).toHaveTextContent('manca il costo');
    expect(within(row(/^Half/)).getByText('incompleto')).toBeInTheDocument();
    expect(chip('Tutte', true)).toBeInTheDocument();
    expect(within(sheet()).getAllByText('Prodotto')).toHaveLength(4);
    expect(light('Tutti 8', true, 'Stato')).toBeInTheDocument();
    expect(light('Sopra l’obiettivo 1', undefined, 'Stato')).toBeInTheDocument();
    expect(light('Vicino 1', undefined, 'Stato')).toBeInTheDocument();
    expect(light('A posto 4', undefined, 'Stato')).toBeInTheDocument();
    expect(light('Da completare 2', undefined, 'Stato')).toBeInTheDocument();
    const order = within(within(sheet()).getByRole('group', { name: 'Ordina' }));
    expect(order.getByRole('button', { name: 'Peggiori prima', pressed: true })).toBeInTheDocument();
    expect(order.getByRole('button', { name: 'Nome', pressed: false })).toBeInTheDocument();
    expect(row(/^Focaccia/)).toHaveAccessibleName(/^Focaccia Food cost 20,00% \/ 25% In linea con l’obiettivo Prezzo 1,20.*Consigliato 0,96.* al pezzo Margine 0,80/);
    expect(row(/^Bagel/)).toHaveAccessibleName(/^Bagel Scegli l’aliquota IVA Food cost — /);
    expect(within(sheet()).getByRole('status')).toHaveTextContent('8 prodotti');
    expect(within(sheet()).getByRole('searchbox', { name: 'Cerca prodotto' })).toBeInTheDocument();
  });

  it('says «1 prodotto» and the empty line in Italian', async () => {
    const { user } = await open('/food-cost/prices', source(), ITALY);
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Cerca prodotto' }), 'ciab');
    expect(within(sheet()).getByRole('status')).toHaveTextContent('1 prodotto');
    await user.type(within(sheet()).getByRole('searchbox', { name: 'Cerca prodotto' }), 'zz');
    expect(within(sheet()).getByText('Nessun prodotto con questi filtri.')).toBeInTheDocument();
  });
});
