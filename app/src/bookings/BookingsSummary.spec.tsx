import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { bookingFixture, fakeBookingsSource, priceListOf } from '../testing/fakeBookingsSource';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { renderApp } from '../testing/renderApp';
import type { Booking, BookingLine } from './bookingModel';
import { DEFAULT_SETTINGS } from './bookingSettings';
import type { BookingSettings } from './bookingSettings';
import { spellDate } from './bookingWords';
import { SLIP_HOST_ID, SLIP_PAGE_ID, SLIP_SUMMARY_PAGE_ID, closeSlipHost } from './slipHost';

// «Riepilogo ordinazioni». ⚠️ Fake customers, products and recipes only.

const LOAD = { timeout: 5000 };
const TODAY = todayISO();
const DAY = '2027-03-20';

const line = (over: Partial<BookingLine>): BookingLine => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'X', qty: 1, unit: 'pcs', note: '',
  ...over,
});
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata tuma', qty: 6, weightKg: 1.5 });
const CANNOLI = line({ productId: 'pC', name: 'Cannolo', qty: 12 });
const PRICES = priceListOf([
  { productId: 'pS', name: 'Scacciata tuma', price: 16, per: 'kg', category: 'Scacciate', makes: [{ recipeId: 'S', grams: 1280 }] },
  { productId: 'pC', name: 'Cannolo', price: 2, per: 'piece', category: 'Dolci', makes: [{ recipeId: 'R', grams: 60 }, { ingredientId: 'sugar', name: 'Zucchero a velo', grams: 5 }] },
]);
const row = (label: string, grams: number, over: Record<string, unknown> = {}) => ({ label, grams, unit: 'g', ...over });
const RECIPES = [
  { id: 'S', name: 'Impasto scacciata', ingredients: [row('Panetto di semola', 350, { refId: 'K', kind: 'recipe' }), row('Panetto di semola', 350, { refId: 'K', kind: 'recipe' }), row('Farina', 300, { refId: 'flour' }), row('Olio', 250), row('Tuma', 320), row('Sale', 350)] },
  { id: 'R', name: 'Ripieno', ingredients: [row('Ricotta', 750), row('Crema', 250, { refId: 'K', kind: 'recipe' })] },
  { id: 'K', name: 'Crema', lossPct: 10, ingredients: [row('Latte', 800), row('farina', 200)] },
];

const booking = (id: string, date: string, over: Partial<Booking> = {}) => bookingFixture({
  id, date, customerName: `Cliente ${id}`, phone: '+39 333 111 2222', number: 41, lines: [SCACCIATA], total: 144, ...over,
});
const SEED = (day = DAY) => [
  booking('A', day, { customerName: 'Anna Finta', notes: 'ben cotta' }),
  booking('B', day, { lines: [{ ...SCACCIATA, qty: 4 }], total: 96, status: 'collected' }),
  booking('C', day, { lines: [{ ...CANNOLI, note: 'senza zucchero' }], total: null }),
  booking('X', day, { customerName: 'Carlo Annullato', status: 'cancelled', total: 500 }),
];

type Show = { seed?: Booking[]; lang?: 'en' | 'it'; day?: string; recipes?: ReturnType<typeof fakeRecipesSource>; path?: string; fromCache?: boolean; settings?: Partial<BookingSettings> };

function show({ seed = SEED(), lang = 'it', day = DAY, recipes = fakeRecipesSource({ recipes: RECIPES }), path = '/bookings', fromCache = false, settings = {} }: Show = {}) {
  const source = fakeBookingsSource(seed, PRICES, { ...DEFAULT_SETTINGS, ...settings });
  // This device's own copy answers and the server never does (offline).
  if (fromCache) {
    source.watch = vi.fn<typeof source.watch>((_range, onChange) => {
      queueMicrotask(() => { onChange(seed, true); });
      return () => undefined;
    });
  }
  const view = renderApp(path, {
    lang,
    session: { location: { country: 'IT' }, name: 'Panificio Prova' },
    data: { bookings: () => source, recipes: () => recipes },
    entries: [{ pathname: path, state: { bookingDay: day } }],
  });
  return { ...view, source, recipes };
}

// Through the door on the list.
async function open(options: Show = {}) {
  const view = show(options);
  await view.user.click(await screen.findByRole('button', { name: 'Riepilogo' }, LOAD));
  await screen.findByRole('heading', { name: 'Riepilogo ordinazioni' });
  return view;
}

const from = () => screen.getByLabelText('Dal') as HTMLInputElement;
const to = () => screen.getByLabelText('Al') as HTMLInputElement;
const part = (name: string) => screen.getByRole('region', { name });
const listed = (name: string) => [...(within(part(name)).getAllByRole('list')[0]?.children ?? [])].map(li => [li.children[0]?.textContent, li.children[1]?.textContent]);
const products = () => [...(within(part('Prodotti ordinati')).getAllByRole('list')[0]?.children ?? [])].map(li => li.textContent);
const host = () => document.getElementById(SLIP_HOST_ID) as HTMLElement;
const notices = () => document.body.textContent ?? '';
const INCOMPLETE = 'Le ordinazioni potrebbero non essere tutte: controlla la connessione.';
const NO_RECIPES = 'Le ricette non sono tutte lette: i pesi possono mancare.';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => {
  closeSlipHost();
  vi.restoreAllMocks();
});

describe('the door and the screen', () => {
  it('opens on the picked day, the title focused, and Back returns to the list', async () => {
    const { user, router } = await open();
    expect(router.state.location.pathname).toBe('/bookings/summary');
    expect(from().value).toBe(DAY);
    expect(to().value).toBe(DAY);
    expect(screen.getByRole('heading', { name: 'Riepilogo ordinazioni' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Indietro' }));
    expect(router.state.location.pathname).toBe('/bookings');
  });

  it('opened by its address alone starts today and Back goes to the list', async () => {
    const source = fakeBookingsSource([], PRICES, DEFAULT_SETTINGS);
    const { user, router } = renderApp('/bookings/summary', { lang: 'it', data: { bookings: () => source } });
    await screen.findByRole('heading', { name: 'Riepilogo ordinazioni' }, LOAD);
    expect(from().value).toBe(TODAY);
    await user.click(screen.getByRole('button', { name: 'Indietro' }));
    expect(router.state.location.pathname).toBe('/bookings');
  });

  it('a range with no booking says so and has nothing to print', async () => {
    await open({ seed: [booking('X', DAY, { status: 'cancelled' })] });
    expect(await screen.findByText('Nessuna ordinazione in questi giorni.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stampa' })).toBeNull();
  });
});

describe('the dates', () => {
  it('⚠️ over two months listens to both; past 31 days the other end is brought along and said', async () => {
    const { source } = await open();
    fireEvent.change(to(), { target: { value: '2027-04-05' } });
    await waitFor(() => { expect(vi.mocked(source.watch).mock.lastCall?.[0]).toEqual({ from: '2027-03-01', until: '2027-05-01' }); });
    expect(screen.queryByText('Al massimo 31 giorni.')).toBeNull();
    fireEvent.change(to(), { target: { value: '2027-06-01' } });
    expect(from().value).toBe('2027-05-02');
    expect(screen.getByText('Al massimo 31 giorni.')).toBeInTheDocument();
    fireEvent.change(from(), { target: { value: '2027-06-10' } });
    expect(to().value).toBe('2027-06-10');
  });

  it('counts the bookings of every day in the range', async () => {
    await open({ seed: [booking('A', DAY), booking('L', '2027-04-02', { lines: [{ ...SCACCIATA, qty: 4 }] })] });
    expect(await screen.findByText('1 ordinazione · 6 pezzi')).toBeInTheDocument();
    fireEvent.change(to(), { target: { value: '2027-04-02' } });
    expect(await screen.findByText('2 ordinazioni · 10 pezzi')).toBeInTheDocument();
  });

  it('an emptied date keeps the last good one', async () => {
    await open();
    fireEvent.change(from(), { target: { value: '' } });
    expect(await screen.findByText('3 ordinazioni · 22 pezzi')).toBeInTheDocument();
    fireEvent.blur(from());
    expect(from().value).toBe(DAY);
  });
});

describe('after a save', () => {
  it('⚠️ Back keeps the day picked since, not the saved booking’s', async () => {
    const { user, router } = show();
    await screen.findByRole('button', { name: 'Riepilogo' }, LOAD);
    await act(async () => { await router.navigate('/bookings', { state: { bookingSavedDate: DAY, bookingSavedId: null } }); });
    const other = '2027-03-25';
    await user.click(await waitFor(() => document.querySelector(`[data-day="${other}"]`) as HTMLElement));
    await user.click(screen.getByRole('button', { name: 'Riepilogo' }));
    expect((await screen.findByLabelText('Dal') as HTMLInputElement).value).toBe(other);
    await user.click(screen.getByRole('button', { name: 'Indietro' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
    expect(screen.getByRole('heading', { name: spellDate(other, 'it-IT') })).toBeInTheDocument();
  });
});

describe('typed on a keyboard', () => {
  it('⚠️ a half-typed day never moves the other end for good', async () => {
    await open({ day: '2027-03-24' });
    fireEvent.focus(to());
    fireEvent.change(to(), { target: { value: '2027-03-03' } });
    fireEvent.change(to(), { target: { value: '2027-03-31' } });
    expect([from().value, to().value]).toEqual(['2027-03-24', '2027-03-31']);
  });
});

describe('the five parts', () => {
  it('⚠️ cancelled out, collected in: 10 pieces of 1.5 kg are 10 recipes', async () => {
    await open();
    await screen.findByText('3 ordinazioni · 22 pezzi');
    expect(products()).toEqual(['Cannolo12', 'Scacciata tuma10']);
    expect(within(part('Prodotti ordinati')).queryByRole('heading', { level: 4 })).toBeNull();
    expect(listed('Ingredienti da preparare')).toEqual([
      ['Panetto di semola', '20'], ['Sale', '3,50 kg'], ['Tuma', '3,20 kg'], ['Farina', '3,00 kg'], ['Olio', '2,50 kg'], ['Ricotta', '540 g'], ['Crema', '180 g'],
      // No sugar: the one booking of cannoli asks for none.
    ]);
    expect(screen.queryByRole('region', { name: 'Non calcolati' })).toBeNull();
    expect(notices()).not.toContain(INCOMPLETE);
    expect(notices()).not.toContain(NO_RECIPES);
  });

  it('the button opens how many of each weight and closes it; a product with no weight has none', async () => {
    const { user } = await open({ seed: [...SEED(), booking('E', DAY, { lines: [{ ...SCACCIATA, qty: 2, weightKg: 0.75 }] })] });
    const button = await screen.findByRole('button', { name: 'Pesi: Scacciata tuma' });
    expect(products()).toEqual(['Cannolo12', 'Scacciata tuma12']);
    expect(screen.queryByRole('button', { name: 'Pesi: Cannolo' })).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const lines = within(part('Prodotti ordinati')).getAllByRole('list')[1] as HTMLElement;
    expect(within(lines).getAllByRole('listitem').map(li => li.textContent)).toEqual(['2 da 750 g', '10 da 1,5 kg']);
    await user.click(button);
    expect(within(part('Prodotti ordinati')).getAllByRole('list')).toHaveLength(1);
  });

  it('the dough balls and a cooked ingredient open their own detail', async () => {
    const { user } = await open();
    const lines = async (name: string) => {
      const button = await screen.findByRole('button', { name: `Pesi: ${name}` });
      await user.click(button);
      const said = [...(document.getElementById(button.getAttribute('aria-controls') ?? '')?.children ?? [])].map(li => li.textContent);
      await user.click(button);
      return said;
    };
    expect(await lines('Panetto di semola')).toEqual(['20 da 350 g', 'Totale: 7,00 kg']);
    // 180 g of cream losing 10%: 200 g raw.
    expect(await lines('Crema')).toEqual(['Da crudo:', 'Latte: 160 g', 'farina: 40 g']);
    expect(screen.queryByRole('button', { name: 'Pesi: Tuma' })).toBeNull();
  });

  it('says why something is not worked out', async () => {
    const odd = fakeRecipesSource({ recipes: [{ id: 'S', name: 'Impasto scacciata', ingredients: [row('Farina', 1000), row('Sale', 0)] }] });
    await open({ recipes: odd, seed: [booking('A', DAY, { lines: [SCACCIATA, CANNOLI, line({ name: 'Torta su misura' })] })] });
    const list = await screen.findByRole('region', { name: 'Non calcolati' });
    expect(within(list).getAllByRole('listitem').map(li => li.textContent).sort()).toEqual([
      '«Cannolo»: ricetta non trovata', '«Sale» in Impasto scacciata: a 0 g', '«Torta su misura»: scritto a mano',
    ]);
  });

  it.each<[string, Partial<BookingSettings>, string[]]>([
    ['nothing on', {}, ['3 ordinazioni · 22 pezzi']],
    ['the kilos', { summaryKg: true }, ['3 ordinazioni · 22 pezzi · 15 kg']],
    ['the takings', { summaryTakings: true }, ['3 ordinazioni · 22 pezzi', 'Incasso previsto: 240,00 €', '1 senza prezzo, non contata nell’incasso.']],
    ['the changes', { summaryChanges: true }, ['3 ordinazioni · 22 pezzi', 'In 1 ordinazione ci sono modifiche, contate nei pesi.']],
  ])('«Ordinazioni» with %s, on screen and on paper', async (_name, settings, lines) => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { user } = await open({ settings });
    await screen.findByRole('region', { name: 'Ordinazioni' }, LOAD);
    const said = (root: ParentNode) => [...root.querySelectorAll('p')].map(p => (p.textContent ?? '').replace(/\s/g, ' '));
    await waitFor(() => { expect(said(part('Ordinazioni'))).toEqual(lines); });
    await user.click(screen.getByRole('button', { name: 'Stampa' }));
    expect(said(host()).slice(1, 1 + lines.length)).toEqual(lines);
    expect(said(host())).toHaveLength(1 + lines.length);
  });

  it('in English', async () => {
    const { user } = show({ lang: 'en' });
    await user.click(await screen.findByRole('button', { name: 'Summary' }, LOAD));
    expect(await screen.findByText('3 bookings · 22 pieces')).toBeInTheDocument();
    expect(listed('Ingredients to get ready')[0]).toEqual(['Panetto di semola', '20']);
  });
});

describe('the notices', () => {
  it('⚠️ recipes refused: said, never a block', async () => {
    const recipes = fakeRecipesSource();
    recipes.refuse.recipes = true;
    await open({ recipes });
    expect(await screen.findByText(NO_RECIPES)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stampa' })).toBeEnabled();
  });

  it('⚠️ recipes only from this device are not confirmed; the server’s answer clears the line', async () => {
    const recipes = fakeRecipesSource({ recipes: RECIPES });
    recipes.hold();
    await open({ recipes });
    act(() => { recipes.pushRecipes(false); });
    expect(await screen.findByText(NO_RECIPES)).toBeInTheDocument();
    act(() => { recipes.pushRecipes(true); });
    expect(screen.queryByText(NO_RECIPES)).toBeNull();
  });

  it('⚠️ bookings the server has not confirmed', async () => {
    await open({ fromCache: true });
    expect(await screen.findByText(INCOMPLETE)).toBeInTheDocument();
  });

  it('⚠️ the signal lost after the server had answered: said on the open screen and on paper', async () => {
    const { user } = await open();
    await screen.findByRole('region', { name: 'Ordinazioni' }, LOAD);
    expect(notices()).not.toContain(INCOMPLETE);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(notices()).toContain(INCOMPLETE);
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await user.click(screen.getByRole('button', { name: 'Stampa' }));
    expect(host().textContent).toContain(INCOMPLETE);
  });

  it('⚠️ the products refused: said once, and none of them is called «no longer there»', async () => {
    const source = fakeBookingsSource(SEED(), PRICES, DEFAULT_SETTINGS);
    source.watchPriceList = vi.fn<typeof source.watchPriceList>((_onChange, onError) => {
      queueMicrotask(() => { onError(new Error('refused')); });
      return () => undefined;
    });
    renderApp('/bookings/summary', {
      lang: 'it', session: { location: { country: 'IT' } }, data: { bookings: () => source, recipes: () => fakeRecipesSource({ recipes: RECIPES }) },
      entries: [{ pathname: '/bookings/summary', state: null }],
    });
    fireEvent.change(await screen.findByLabelText('Dal', {}, LOAD), { target: { value: DAY } });
    expect(await screen.findByText('I prodotti prenotabili non sono stati letti: i pesi mancano.', {}, LOAD)).toBeInTheDocument();
    expect(notices()).not.toContain('non è più tra i prodotti');
  });

  it('⚠️ a broken stream', async () => {
    const { source } = await open();
    await screen.findByText('3 ordinazioni · 22 pezzi');
    act(() => { source.breakStreams(); });
    expect(screen.getByText(INCOMPLETE)).toBeInTheDocument();
  });
});

describe('print', () => {
  it('⚠️ an A4 sheet with the five parts and no customer name, phone or note', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const odd = [...SEED(), booking('D', DAY, { lines: [line({ name: 'Torta su misura' })], total: 0 })];
    const { user } = await open({ seed: odd });
    await user.click(await screen.findByRole('button', { name: 'Stampa' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect((document.getElementById(SLIP_SUMMARY_PAGE_ID) as HTMLLinkElement).media).toBe('print');
    expect((document.getElementById(SLIP_PAGE_ID) as HTMLLinkElement).media).toBe('not all');
    expect(host().querySelector('h1')?.textContent).toBe('Riepilogo ordinazioni');
    expect(host()).toHaveTextContent(spellDate(DAY, 'it-IT'));
    expect([...host().querySelectorAll('h2')].map(h => h.textContent))
      .toEqual(['Ordinazioni', 'Prodotti ordinati', 'Ingredienti da preparare', 'Non calcolati']);
    expect(host().querySelectorAll('.bk-sum-tick')).toHaveLength(7);
    expect(host()).toHaveTextContent('20 · 20 da 350 g · Totale: 7,00 kg');
    for (const secret of ['Anna', 'Cliente', 'Carlo', '333', 'ben cotta', 'senza zucchero']) expect(host(), secret).not.toHaveTextContent(secret);
    closeSlipHost();
    expect((document.getElementById(SLIP_SUMMARY_PAGE_ID) as HTMLLinkElement).media).toBe('not all');
  });

  it('a notice is printed too', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const recipes = fakeRecipesSource();
    recipes.refuse.recipes = true;
    const { user } = await open({ recipes });
    await user.click(await screen.findByRole('button', { name: 'Stampa' }));
    expect(host()).toHaveTextContent(NO_RECIPES);
  });
});
