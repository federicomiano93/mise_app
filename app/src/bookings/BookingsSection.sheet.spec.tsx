import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { bookingFixture, fakeBookingsSource, priceListOf } from '../testing/fakeBookingsSource';
import { renderApp } from '../testing/renderApp';
import type { BookingLine } from './bookingModel';
import { DEFAULT_SETTINGS } from './bookingSettings';
import { spellDate } from './bookingWords';
import { SLIP_HOST_ID, SLIP_PAGE_ID, SLIP_SHEET_PAGE_ID, closeSlipHost } from './slipHost';
import { SHEET_WEIGHT_KEY } from './SlotSheetDialog';

// «Stampa fascia»: the button, the dialog, the switch it remembers and what lands on the sheet. ⚠️ Fake customers only.

const LOAD = { timeout: 5000 };
const TODAY = todayISO();

const line = (over: Partial<BookingLine>): BookingLine => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'X', qty: 1, unit: 'pcs', note: '',
  ...over,
});
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata broccoli', qty: 3, weightKg: 1.5, unitPrice: 24, note: 'senza cipolla, + provola' });
const CANNOLI = line({ productId: 'pC', name: 'Cannoli siciliani', qty: 12, unitPrice: 2 });
const PRICES = priceListOf([
  { productId: 'pS', name: 'Scacciata broccoli', price: 16, per: 'kg', perPiece: true },
  { productId: 'pC', name: 'Cannoli siciliani', price: 2, per: 'piece' },
]);
const at = (id: string, time: string, over: Parameters<typeof bookingFixture>[0] | object = {}) => bookingFixture({
  id, date: TODAY, time, customerName: `Cliente ${id}`, phone: '+39 333 111 2222', number: 41, lines: [CANNOLI], total: 96, deposit: 20, ...over,
});
const SEED = () => [
  at('S1', '00:00', { customerName: 'Anna Finta', mode: 'delivery', address: 'Via Inventata 7', lines: [SCACCIATA], notes: 'ben cotta' }),
  at('C1', '00:30'),
  at('L1', '23:00'),
  at('X1', '00:10', { customerName: 'Carlo Annullato', status: 'cancelled' }),
  at('R1', '00:20', { customerName: 'Rita Ritirata', status: 'collected' }),
];
// The first slot of the night ends at 01:00, the last is open until midnight.
const SETTINGS = { ...DEFAULT_SETTINGS, slotFirst: '00:00', slotLast: '23:30', slotMinutes: 60 as const };

function show(seed = SEED(), lang: 'en' | 'it' = 'it') {
  const source = fakeBookingsSource(seed, PRICES, SETTINGS);
  return { ...renderApp('/bookings', { lang, session: { location: { country: 'IT' }, name: 'Panificio Prova' }, data: { bookings: () => source } }), source };
}

const host = () => document.getElementById(SLIP_HOST_ID) as HTMLElement;
const sheetSlips = () => [...host().querySelectorAll('.bk-sheet-slip')];

async function open(seed = SEED()) {
  const view = show(seed);
  await view.user.click(await screen.findByRole('button', { name: 'Stampa fascia' }, LOAD));
  const dialog = await screen.findByRole('dialog', { name: 'Stampa fascia' });
  await within(dialog).findAllByRole('checkbox');
  return { ...view, dialog };
}

// The rows ticked, by what they say.
const ticked = (dialog: HTMLElement) => within(dialog).getAllByRole<HTMLInputElement>('checkbox').filter(box => box.checked).map(box => box.closest('label')?.textContent);
// ⚠️ Which slot is ticked first depends on the clock: a spec leaves ticked only the one it means.
async function only(dialog: HTMLElement, user: { click: (e: Element) => Promise<void> }, name: RegExp) {
  for (const box of within(dialog).getAllByRole<HTMLInputElement>('checkbox')) {
    const wanted = name.test(box.closest('label')?.textContent ?? '');
    if (box.closest('label')?.textContent?.startsWith('Tutto') !== true && box.checked !== wanted) await user.click(box);
  }
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => {
  closeSlipHost();
  localStorage.removeItem(SHEET_WEIGHT_KEY);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the button', () => {
  it('is not there on a day with nothing to print', async () => {
    show([at('X1', '10:00', { status: 'cancelled' }), at('R1', '11:00', { status: 'collected' })]);
    expect(await screen.findByRole('link', { name: 'Cliente R1' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stampa fascia' })).toBeNull();
  });

  it('sits beside the settings gear as an icon alone, and the dialog says the day', async () => {
    const { dialog } = await open();
    const button = screen.getByRole('button', { name: 'Stampa fascia', hidden: true });
    expect(button).toHaveTextContent(/^$/);
    expect(button.previousElementSibling).toBe(screen.getByRole('button', { name: 'Impostazioni', hidden: true }));
    expect(within(dialog).getByText(spellDate(TODAY, 'it-IT'))).toBeInTheDocument();
  });

  it('in English: «Print slot», «Show the weight», the printing tip', async () => {
    const { user } = show(SEED(), 'en');
    await user.click(await screen.findByRole('button', { name: 'Print slot' }, LOAD));
    const dialog = await screen.findByRole('dialog', { name: 'Print slot' });
    expect(within(dialog).getByRole('switch', { name: 'Show the weight' })).toBeChecked();
    expect(dialog).toHaveTextContent('Print on A4 at 100%, without “Fit to page”.');
  });
});

describe('the dialog', () => {
  it('lists the slots with something to print, with their orders and pieces', async () => {
    const { dialog, user } = await open();
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes.map(r => r.closest('label')?.textContent)).toEqual([
      'Tutto il giorno · 3 ordinazioni, 5 pezzi', '00:00–01:00 · 2 ordinazioni, 4 pezzi', '23:00–23:30 · 1 ordinazione, 1 pezzo',
    ]);
    expect(dialog).toHaveTextContent('Stampa in A4 al 100%, senza “Adatta alla pagina”.');
    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.getElementById(SLIP_HOST_ID)).toBeNull();
  });

  it('⚠️ prints the chosen slot on A4: every piece, the number of pieces, weight and notes, and no phone, price, address or number', async () => {
    let dialogWhilePrinting = true;
    const print = vi.spyOn(window, 'print').mockImplementation(() => { dialogWhilePrinting = screen.queryByRole('dialog') !== null; });
    const { dialog, user } = await open();
    await only(dialog, user, /^00:00/);
    await user.click(within(dialog).getByRole('button', { name: 'Stampa' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(dialogWhilePrinting).toBe(false);
    expect((document.getElementById(SLIP_SHEET_PAGE_ID) as HTMLLinkElement).media).toBe('print');
    expect((document.getElementById(SLIP_PAGE_ID) as HTMLLinkElement).media).toBe('not all');
    expect(host().querySelector('.bk-sheet-head')?.textContent).toBe(`${spellDate(TODAY, 'it-IT')}, 00:00–01:002 ordinazioni, 4 pezzi`);
    const slips = sheetSlips();
    expect(slips.map(s => [s.querySelector('.bk-sheet-name')?.textContent, s.querySelector('.bk-sheet-count')?.textContent])).toEqual([
      ['Anna Finta', '3'], ['Anna Finta', '3'], ['Anna Finta', '3'], ['Cliente C1', '1'],
    ]);
    expect(slips[0]?.querySelector('.bk-sheet-product')).toHaveTextContent(/^Scacciata broccoli$/);
    expect(slips[0]?.querySelector('.bk-sheet-weight')).toHaveTextContent(/^1,5 kg$/);
    expect([...(slips[0]?.querySelectorAll('.bk-slip-hl') ?? [])].map(mark => mark.textContent)).toEqual(['senza cipolla', '+ provola', 'ben cotta']);
    expect(slips[3]?.querySelector('.bk-sheet-product')).toHaveTextContent(/^12 × Cannoli siciliani$/);
    for (const secret of ['333', 'Via Inventata', '€', '96', '24,00', '41', 'Annullato', 'Ritirata']) {
      expect(host(), secret).not.toHaveTextContent(secret);
    }
    closeSlipHost();
    expect((document.getElementById(SLIP_SHEET_PAGE_ID) as HTMLLinkElement).media).toBe('not all');
  });

  it('remembers the weight switch on this device; off, the sheet has no weight', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { dialog, user } = await open();
    const weight = () => within(screen.getByRole('dialog')).getByRole('switch', { name: 'Mostra il peso' });
    expect(weight()).toBeChecked();
    await user.click(weight());
    expect(localStorage.getItem(SHEET_WEIGHT_KEY)).toBe('0');
    await user.click(within(dialog).getByRole('button', { name: 'Annulla' }));
    await user.click(screen.getByRole('button', { name: 'Stampa fascia' }));
    expect(weight()).not.toBeChecked();
    await only(screen.getByRole('dialog'), user, /^00:00/);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stampa' }));
    expect(sheetSlips()).toHaveLength(4);
    expect(host().querySelector('.bk-sheet-weight')).toBeNull();
  });

  it('works when storage refuses', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    const { dialog, user } = await open();
    await user.click(within(dialog).getByRole('switch', { name: 'Mostra il peso' }));
    expect(within(dialog).getByRole('switch', { name: 'Mostra il peso' })).not.toBeChecked();
  });

  it('⚠️ without the weight, warns that one product in two weights gives identical slips', async () => {
    const { dialog, user } = await open([at('S1', '10:00', { customerName: 'Anna Finta', lines: [SCACCIATA, { ...SCACCIATA, weightKg: 2 }] })]);
    const warning = 'Anna Finta ha lo stesso prodotto con pesi diversi: senza peso i bigliettini saranno uguali.';
    expect(dialog).not.toHaveTextContent(warning);
    await user.click(within(dialog).getByRole('switch', { name: 'Mostra il peso' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(warning);
  });

  it('⚠️ above the limit says so and prints nothing', async () => {
    const { dialog } = await open([at('S1', '10:00', { lines: [{ ...SCACCIATA, qty: 100_000 }] })]);
    expect(dialog).toHaveTextContent('Troppi biglietti (100.000)');
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeDisabled();
  });

  it('many honest bookings past 300 pieces print; the limit is on one booking', async () => {
    const { dialog } = await open(Array.from({ length: 110 }, (_, n) => at(`S${n}`, '10:00', { lines: [SCACCIATA] })));
    expect(dialog).toHaveTextContent('110 ordinazioni, 330 pezzi');
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeEnabled();
    expect(dialog).not.toHaveTextContent('Le ordinazioni potrebbero');
    expect(dialog).not.toHaveTextContent('Il listino non si legge');
  });

  it('⚠️ says the bookings may not all be there when the reading breaks, and still prints', async () => {
    const { dialog, source } = await open();
    act(() => { source.breakStreams(); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Le ordinazioni potrebbero non essere tutte: controlla la connessione.');
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeEnabled();
  });

  it('⚠️ says that without the price list the pieces get a single slip', async () => {
    const { dialog, source } = await open();
    act(() => { source.priceList = priceListOf([]); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Il listino non si legge');
  });

  it('⚠️ the chosen slot never moves by itself: a new booking leaves it, an emptied slot leaves nothing to print', async () => {
    const { dialog, source, user } = await open();
    await only(dialog, user, /^23:00/);
    source.items.set('N1', at('N1', '22:00'));
    act(() => { source.push(); });
    expect(ticked(dialog)).toEqual(['23:00–23:30 · 1 ordinazione, 1 pezzo']);
    source.items.delete('L1');
    act(() => { source.push(); });
    expect(ticked(dialog)).toEqual([]);
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeDisabled();
  });

  it('⚠️ the whole day prints every slot, each on a sheet of its own with its own hours and counts', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { dialog, user } = await open();
    await only(dialog, user, /^23:00/);
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: /^Tutto il giorno/ }).indeterminate).toBe(true);
    await user.click(within(dialog).getByRole('checkbox', { name: /^Tutto il giorno/ }));
    expect(ticked(dialog)).toHaveLength(3);
    await user.click(within(dialog).getByRole('button', { name: 'Stampa' }));
    expect(print).toHaveBeenCalledTimes(1);
    const day = spellDate(TODAY, 'it-IT');
    expect([...host().querySelectorAll('.bk-sheet-page')].map(page => [page.querySelector('.bk-sheet-head')?.textContent, page.querySelectorAll('.bk-sheet-slip').length])).toEqual([
      [`${day}, 00:00–01:002 ordinazioni, 4 pezzi`, 4], [`${day}, 23:00–23:301 ordinazione, 1 pezzo`, 1],
    ]);
  });

  it('the whole day takes in a slot that appears later; unticking one slot leaves the others; unticking all prints nothing', async () => {
    const { dialog, source, user } = await open();
    const whole = () => within(dialog).getByRole('checkbox', { name: /^Tutto il giorno/ });
    if (!(whole() as HTMLInputElement).checked) await user.click(whole());
    source.items.set('N1', at('N1', '22:00'));
    act(() => { source.push(); });
    expect(ticked(dialog)).toHaveLength(4);
    await user.click(within(dialog).getByRole('checkbox', { name: /^22:00/ }));
    expect(ticked(dialog)).toEqual(['00:00–01:00 · 2 ordinazioni, 4 pezzi', '23:00–23:30 · 1 ordinazione, 1 pezzo']);
    await user.click(whole());
    await user.click(whole());
    expect(ticked(dialog)).toEqual([]);
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeDisabled();
  });

  it('honest slots past the limit together: says to choose fewer', async () => {
    const many = (hour: string) => Array.from({ length: 200 }, (_, n) => at(`${hour}x${n}`, `${hour}:00`, { lines: [SCACCIATA] }));
    const { dialog, user } = await open([...many('10'), ...many('11')]);
    await user.click(within(dialog).getByRole('checkbox', { name: /^Tutto il giorno/ }));
    expect(dialog).toHaveTextContent('Troppi biglietti insieme (1200): scegli meno fasce.');
    expect(within(dialog).getByRole('button', { name: 'Stampa' })).toBeDisabled();
  });

  it('⚠️ closed by the day running out of bookings, it does not come back with the next one', async () => {
    const { source } = await open([at('S1', '10:00')]);
    source.items.delete('S1');
    act(() => { source.push(); });
    expect(screen.queryByRole('dialog')).toBeNull();
    source.items.set('S2', at('S2', '11:00'));
    act(() => { source.push(); });
    expect(await screen.findByRole('button', { name: 'Stampa fascia' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a day with one slot has no «whole day»', async () => {
    const { dialog } = await open([at('S1', '10:00')]);
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    expect(ticked(dialog)).toHaveLength(1);
  });
});
