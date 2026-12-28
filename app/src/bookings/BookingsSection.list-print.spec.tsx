import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { bookingFixture, fakeBookingsSource, priceListOf } from '../testing/fakeBookingsSource';
import { renderApp } from '../testing/renderApp';
import type { BookingLine } from './bookingModel';
import { DEFAULT_SETTINGS } from './bookingSettings';
import { spellDate } from './bookingWords';
import { SLIP_HOST_ID, SLIP_SHEET_PAGE_ID, SLIP_SUMMARY_PAGE_ID, closeSlipHost } from './slipHost';

// «Stampa fascia», «Elenco»: the choice in the dialog and the orders on A4. ⚠️ Fake customers only.

const LOAD = { timeout: 5000 };
const TODAY = todayISO();

const line = (over: Partial<BookingLine>): BookingLine => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'X', qty: 1, unit: 'pcs', note: '',
  ...over,
});
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata broccoli', qty: 3, weightKg: 1.5, unitPrice: 24, note: 'senza cipolla, + provola' });
const PANE = line({ name: 'Pane di casa', qty: 1.5, unit: 'kg', unitPrice: 4 });
const BISCOTTI = line({ name: 'Biscotti', qty: 3, packSize: 250, packUnit: 'g', unitPrice: 5 });
const PRICES = priceListOf([{ productId: 'pS', name: 'Scacciata broccoli', price: 16, per: 'kg', perPiece: true }]);
const at = (id: string, time: string, over: object = {}) => bookingFixture({
  id, date: TODAY, time, customerName: `Cliente ${id}`, phone: '+39 333 111 2222', number: 41, lines: [PANE], total: 96, deposit: 20, ...over,
});
const SEED = () => [
  at('S1', '00:00', { number: 14, customerName: 'Anna Finta', mode: 'delivery', address: 'Via Inventata 7', lines: [SCACCIATA, BISCOTTI], notes: 'ben cotta' }),
  at('C1', '00:00', { number: 9, phone: '', lines: [PANE] }),
  at('L1', '23:00', { number: 2, address: 'Via Nascosta 1' }),
  at('X1', '00:10', { customerName: 'Carlo Annullato', status: 'cancelled' }),
];
const SETTINGS = { ...DEFAULT_SETTINGS, slotFirst: '00:00', slotLast: '23:30', slotMinutes: 60 as const };

async function open(seed = SEED(), lang: 'en' | 'it' = 'it') {
  const source = fakeBookingsSource(seed, PRICES, SETTINGS);
  const view = renderApp('/bookings', { lang, session: { location: { country: lang === 'it' ? 'IT' : 'GB' }, name: 'Panificio Prova' }, data: { bookings: () => source } });
  const name = lang === 'it' ? 'Stampa fascia' : 'Print slot';
  await view.user.click(await screen.findByRole('button', { name }, LOAD));
  const dialog = await screen.findByRole('dialog', { name });
  await within(dialog).findAllByRole('checkbox');
  return { ...view, dialog, source };
}

const host = () => document.getElementById(SLIP_HOST_ID) as HTMLElement;
const orders = () => [...host().querySelectorAll('.bk-list-order')];
const texts = (root: Element, selector: string) => [...root.querySelectorAll(selector)].map(node => node.textContent);
const media = (id: string) => (document.getElementById(id) as HTMLLinkElement).media;
const radio = (dialog: HTMLElement, name: string) => within(dialog).getByRole('radio', { name });
const printButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Stampa' });

// ⚠️ Which slot is ticked first depends on the clock: a spec ticks what it means.
async function tick(dialog: HTMLElement, user: { click: (e: Element) => Promise<void> }, name: RegExp) {
  for (const box of within(dialog).getAllByRole<HTMLInputElement>('checkbox')) {
    const text = box.closest('label')?.textContent ?? '';
    if (!text.startsWith('Tutto') && box.checked !== name.test(text)) await user.click(box);
  }
}
const ticked = (dialog: HTMLElement) => within(dialog).getAllByRole<HTMLInputElement>('checkbox').filter(box => box.checked).map(box => box.closest('label')?.textContent);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(window, 'print').mockImplementation(() => undefined);
});
afterEach(() => {
  closeSlipHost();
  vi.restoreAllMocks();
});

describe('the choice', () => {
  it('starts on the slips every time, and the arrows move it', async () => {
    const { dialog, user } = await open();
    expect(within(dialog).getByRole('radiogroup', { name: 'Cosa stampare' })).toBeInTheDocument();
    expect(radio(dialog, 'Bigliettini')).toBeChecked();
    await user.click(radio(dialog, 'Bigliettini'));
    await user.keyboard('{ArrowRight}');
    expect(radio(dialog, 'Elenco')).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await user.click(screen.getByRole('button', { name: 'Stampa fascia' }));
    expect(radio(screen.getByRole('dialog'), 'Bigliettini')).toBeChecked();
  });

  it('⚠️ hides what is only about slips, and keeps the chosen slots across the two', async () => {
    const { dialog, user } = await open();
    await tick(dialog, user, /^23:00/);
    const chosen = ticked(dialog);
    await user.click(radio(dialog, 'Elenco'));
    expect(ticked(dialog)).toEqual(chosen);
    expect(within(dialog).queryByRole('switch')).toBeNull();
    expect(dialog).not.toHaveTextContent('Stampa in A4 al 100%');
    await user.click(radio(dialog, 'Bigliettini'));
    expect(ticked(dialog)).toEqual(chosen);
    expect(within(dialog).getByRole('switch', { name: 'Mostra il peso' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Stampa in A4 al 100%');
  });

  it('⚠️ the slip limits do not hold the list back; no slot chosen does', async () => {
    const { dialog, user } = await open([at('S1', '10:00', { lines: [{ ...SCACCIATA, qty: 100_000 }] })]);
    expect(printButton(dialog)).toBeDisabled();
    await user.click(radio(dialog, 'Elenco'));
    expect(dialog).not.toHaveTextContent('Troppi biglietti');
    expect(printButton(dialog)).toBeEnabled();
    await user.click(within(dialog).getByRole('checkbox'));
    expect(printButton(dialog)).toBeDisabled();
  });

  it('⚠️ keeps the warning that bookings may be missing, on the paper too', async () => {
    const { dialog, user, source } = await open();
    await user.click(radio(dialog, 'Elenco'));
    act(() => { source.breakStreams(); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Le ordinazioni potrebbero non essere tutte');
    await user.click(printButton(dialog));
    expect(host().querySelector('.bk-list-notice')).toHaveTextContent('Le ordinazioni potrebbero non essere tutte');
  });
});

describe('the paper', () => {
  it('⚠️ one list of the chosen slots on A4, by time then number, with no price', async () => {
    const { dialog, user } = await open();
    await user.click(radio(dialog, 'Elenco'));
    const whole = within(dialog).getByRole<HTMLInputElement>('checkbox', { name: /^Tutto il giorno/ });
    if (!whole.checked) await user.click(whole);
    await user.click(printButton(dialog));
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(media(SLIP_SUMMARY_PAGE_ID)).toBe('print');
    expect(media(SLIP_SHEET_PAGE_ID)).toBe('not all');
    expect(host().querySelector('h1')?.textContent).toBe(`Ordini di ${spellDate(TODAY, 'it-IT')}`);
    expect(host().querySelector('.bk-list-head p')?.textContent).toBe('3 ordini');
    expect(host().querySelector('.bk-list-slots')).toBeNull();
    expect(orders().map(o => o.querySelector('.bk-list-name')?.textContent)).toEqual(['Cliente C1', 'Anna Finta', 'Cliente L1']);
    expect(orders().map(o => o.querySelector('.bk-list-time')?.textContent)).toEqual(['00:00 · N. 9', '00:00 · N. 14', '23:00 · N. 2']);
    for (const secret of ['€', '96', '24,00', 'Panificio', 'Annullato', 'Via Nascosta']) expect(host(), secret).not.toHaveTextContent(secret);
    expect(host().querySelector('input')).toBeNull();
  });

  it('says the slot in the title when one is chosen; phone or an empty line; quantities, notes and address', async () => {
    const seed = SEED().map(b => ({ ...b, slotEnd: b.time === '00:00' ? '01:00' : null }));
    const { dialog, user } = await open(seed);
    await user.click(radio(dialog, 'Elenco'));
    await tick(dialog, user, /^00:00/);
    await user.click(printButton(dialog));
    expect(host().querySelector('h1')?.textContent).toBe(`Ordini di ${spellDate(TODAY, 'it-IT')} · 00:00–01:00`);
    const [carlo, anna] = orders() as [Element, Element];
    expect(carlo.querySelector('.bk-list-time strong')?.textContent).toBe('00:00–01:00');
    expect(carlo.querySelector('.bk-list-phone')?.textContent).toBe('Tel. ');
    expect(carlo.querySelector('.bk-list-blank')).not.toBeNull();
    expect(carlo.querySelector('.bk-list-address')).toBeNull();
    expect(texts(carlo, '.bk-list-qty')).toEqual(['1,5 kg']);
    expect(texts(carlo, '.bk-list-product p')).toEqual(['Pane di casa']);
    expect(anna.querySelector('.bk-list-phone strong')?.textContent).toBe('+39 333 111 2222');
    expect(anna.querySelector('.bk-list-blank')).toBeNull();
    expect(anna.querySelector('.bk-list-address')?.textContent).toBe('Via Inventata 7');
    expect(texts(anna, '.bk-list-qty')).toEqual(['3 ×', '3 confezioni (250 g)']);
    expect(texts(anna, '.bk-list-product p')).toEqual(['Scacciata broccoli · 1,5 kg', 'senza cipolla, + provola', 'Biscotti']);
    expect(texts(anna, '.bk-list-note')).toEqual(['senza cipolla, + provola']);
    expect(anna.querySelector('.bk-list-general')?.textContent).toBe('ben cotta');
  });

  it('⚠️ some slots of the day: the paper says which; the general note keeps its lines', async () => {
    const seed = [...SEED(), at('M1', '10:00', { number: 5, notes: 'senza sale\n2 candeline' })];
    const { dialog, user } = await open(seed);
    await user.click(radio(dialog, 'Elenco'));
    await tick(dialog, user, /^(00|10):00/);
    await user.click(printButton(dialog));
    expect(host().querySelector('.bk-list-slots')?.textContent).toBe('00:00–01:00, 10:00–11:00');
    expect(host().querySelector('h1')?.textContent).toBe(`Ordini di ${spellDate(TODAY, 'it-IT')}`);
    expect(orders()[2]?.querySelector('.bk-list-general')?.textContent).toBe('senza sale\n2 candeline');
  });

  it('one order, in English: a booking at an exact time shows the time alone', async () => {
    const { dialog, user } = await open([at('S1', '10:15', { slotEnd: null })], 'en');
    await user.click(radio(dialog, 'List'));
    await user.click(within(dialog).getByRole('button', { name: 'Print' }));
    expect(host().querySelector('h1')?.textContent).toBe(`Orders for ${spellDate(TODAY, 'en-GB')} · 10:00–11:00`);
    expect(host().querySelector('.bk-list-head p')?.textContent).toBe('1 order');
    expect(host().querySelector('.bk-list-time strong')?.textContent).toBe('10:15');
  });
});
