import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { editorSource } from '../testing/foodcostEditorFixtures';
import { bareProduct, LOAD, product, renderFoodcost, split } from '../testing/renderFoodcost';

// «Suggested prices» (28 Nov 2026): every finished product with only the price to sell it at, grouped as the list is, filtered from the
// address, and a product opened from it steps Back to it with the same filters. Fake data only.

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

// A kilo of flour at £2 in a batch of ten: a piece costs £0.20, so with 20% VAT and a 25% target the price is £0.96.
const PRODUCTS = [
  product('Focaccia', { model: 4, categoryId: 'c-pane' }),
  product('Ciabatta', { model: 4, categoryId: 'c-pane' }),
  product('Bagel', { model: 4, categoryId: 'c-pane', vatRate: null, components: [FLOUR_LINE, SALT_LINE] }),
  product('Half', { model: 4, categoryId: 'c-pane', components: [FLOUR_LINE, SALT_LINE] }),
  // Sold by the kilo: £2 a kilo of dough, so £9.60 a kilo.
  product('Bun', { model: 4, categoryId: 'c-dolci', sellingMode: 'weight', piecesPerBatch: null }),
  bareProduct('Bare', { model: 4, categoryId: 'c-dolci' }),
  product('cake-1', { name: 'Sacher', model: 4, kind: 'finished' }),
  product('Loose', { model: 4 }),
  product('Starter', { model: 4, kind: 'semi', categoryId: 'c-pane' }),
];

function source(products = PRODUCTS, words: string[] | null = WORDS) {
  return editorSource(products, { categories: DOCS, recipes: [], recipeCategories: words });
}

const sheet = () => screen.getByRole('region', { name: /^(Suggested prices|Prezzi consigliati)$/ });
const group = (name: string) => within(sheet()).getByRole('heading', { level: 3, name }).parentElement as HTMLElement;
// The names of a group's rows, in the order they are drawn.
const namesIn = (region: HTMLElement) => within(region).getAllByRole('listitem').map(item => item.querySelector('button > span')?.firstChild?.textContent);
const allNames = () => within(sheet()).queryAllByRole('listitem').map(item => item.querySelector('button > span')?.firstChild?.textContent);
const chip = (name: string, pressed?: boolean) => within(sheet()).getByRole('button', { name, ...(pressed === undefined ? {} : { pressed }) });
const row = (name: RegExp) => within(sheet()).getByRole('button', { name });

async function open(path = '/food-cost/prices', fake = source(), options: Record<string, unknown> = {}) {
  const view = renderFoodcost(path, { source: fake, ...options });
  await screen.findByRole('heading', { level: 2, name: /^(Suggested prices|Prezzi consigliati)$/ }, LOAD);
  await within(sheet()).findAllByRole('listitem', undefined, LOAD);
  return view;
}

describe('the way in', () => {
  it('is a button beside «New product» that opens the sheet at its own address, from the list', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    expect(await screen.findByRole('heading', { level: 2, name: 'Suggested prices' }, LOAD)).toBeInTheDocument();
  });

  it('is not drawn while the list is narrowed to a recipe', async () => {
    renderFoodcost('/food-cost?using=r1', { source: source() });
    await screen.findByRole('button', { name: 'New product' }, LOAD);
    expect(screen.queryByRole('button', { name: 'Suggested prices' })).not.toBeInTheDocument();
  });

  it('is drawn for an employee who is shown Food cost', async () => {
    renderFoodcost('/food-cost', {
      source: source(),
      session: { canManage: false, isOwner: false, role: 'staff', location: { staffShownCards: { foodcost: true } } },
    });
    expect(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD)).toBeInTheDocument();
  });

  it('Back returns to the list, and the button that opened the sheet has the focus', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Suggested prices' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Suggested prices' })).toHaveFocus(); });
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

  it('says only the price and its unit: per piece and per kilo', async () => {
    await open();
    expect(row(/^Focaccia/)).toHaveTextContent(/^Focaccia£0\.96per piece$/);
    expect(row(/^Bun/)).toHaveTextContent(/^Bun£9\.60per kg$/);
  });

  it('keeps a product with no VAT or target, and one with no cost, as a «—» row that says what is missing', async () => {
    await open();
    expect(row(/^Bagel/)).toHaveTextContent(/^Bagel—no VAT or target$/);
    expect(row(/^Bare/)).toHaveTextContent(/^Bare—no cost yet$/);
    // Bagel is partly priced too, but a row with no price has nothing to say «higher than this» about.
    expect(within(row(/^Bagel/)).queryByText('incomplete')).not.toBeInTheDocument();
    expect(row(/^Bagel/)).not.toHaveAccessibleName(/right price is higher/);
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

  it('puts the priced rows A to Z first, then the «—» rows A to Z', async () => {
    await open();
    expect(namesIn(group('Pane'))).toEqual(['Ciabatta', 'Focaccia', 'Half', 'Bagel']);
    expect(namesIn(group('Dolci'))).toEqual(['Bun', 'Bare']);
  });

  it('is one flat A to Z list, with no chips, when the venue has no category', async () => {
    await open('/food-cost/prices', source(PRODUCTS, []));
    expect(allNames()).toEqual(['Bun', 'Ciabatta', 'Focaccia', 'Half', 'Loose', 'Sacher', 'Bagel', 'Bare']);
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
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    expect(allNames()).toEqual(['Bun', 'Bare', 'Ciabatta', 'Bagel']);
  });

  it('keeps the filters written while the sheet was open as the entry Back returns to (replace, no pile of entries)', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    await within(await screen.findByRole('region', { name: 'Suggested prices' }, LOAD)).findAllByRole('listitem', undefined, LOAD);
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
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await user.click(row(/^Focaccia/));
    await user.click(await screen.findByRole('button', { name: 'Back' }, LOAD));
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await waitFor(() => { expect(row(/^Focaccia/)).toHaveFocus(); });
  });
});

describe('the list beside a product opened from the sheet (the split)', () => {
  beforeEach(() => { split(); });

  // The list beside the card shows «Suggested prices»: pressing it must not replace the card with a bare sheet.
  it('steps back to the sheet with its filters instead of adding a second sheet entry', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await user.click(chip('Pane'));
    await user.click(row(/^Focaccia/));
    await screen.findByRole('button', { name: 'Back' }, LOAD);

    await user.click(screen.getByRole('button', { name: 'Suggested prices' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost/prices'); });
    expect(router.state.location.search).toBe('?cat=pane');
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);

    // One sheet entry only: its Back is the list.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/food-cost');
  });
});

describe('the browser\'s Back from the sheet to the list', () => {
  it('gives the focus to the button that opened the sheet', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source() });
    await user.click(await screen.findByRole('button', { name: 'Suggested prices' }, LOAD));
    await screen.findByRole('region', { name: 'Suggested prices' }, LOAD);
    await within(sheet()).findAllByRole('listitem', undefined, LOAD);
    await router.navigate(-1);
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost'); });
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Suggested prices' })).toHaveFocus(); });
  });
});

describe('Italian', () => {
  const ITALY = { lang: 'it' as const, session: { location: { country: 'IT' } } };

  it('is called «Prezzi consigliati», with the venue\'s money and the Italian words', async () => {
    const { router, user } = renderFoodcost('/food-cost', { source: source(), ...ITALY });
    await user.click(await screen.findByRole('button', { name: 'Prezzi consigliati' }, LOAD));
    expect(router.state.location.pathname).toBe('/food-cost/prices');
    await within(await screen.findByRole('region', { name: 'Prezzi consigliati' }, LOAD)).findAllByRole('listitem', undefined, LOAD);
    expect(row(/^Focaccia/)).toHaveTextContent(/0,96/);
    expect(row(/^Focaccia/)).toHaveTextContent('al pezzo');
    expect(row(/^Bun/)).toHaveTextContent('al kg');
    expect(row(/^Bagel/)).toHaveTextContent('manca IVA o obiettivo');
    expect(row(/^Bare/)).toHaveTextContent('manca il costo');
    expect(within(row(/^Half/)).getByText('incompleto')).toBeInTheDocument();
    expect(chip('Tutte', true)).toBeInTheDocument();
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
