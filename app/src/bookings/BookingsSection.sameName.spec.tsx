import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { addProduct } from '../testing/bookingForm';
import { bookingFixture, fakeBookingsSource, priceListOf } from '../testing/fakeBookingsSource';
import { renderApp } from '../testing/renderApp';
import { dayAfter } from './bookingModel';
import { DEFAULT_SETTINGS } from './bookingSettings';

// «Already booked» under the customer's name, and in the save question (29 Dec 2026). ⚠️ Fake customers only.

const LOAD = { timeout: 5000 };
const TOMORROW = dayAfter(todayISO(), 1);
const LATER = dayAfter(todayISO(), 2);
const line = (name: string) => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name, qty: 1, unit: 'pcs' as const, note: '',
});
const there = (id: string, customerName: string, time = '18:00') => bookingFixture({
  id, customerName, date: TOMORROW, time, slotEnd: time === '18:00' ? '18:30' : null, lines: [line('Scacciata tuma')], phone: '',
});

function show(path: string, seed = [there('A1', 'Lombardo')], lang: 'en' | 'it' = 'en') {
  const source = fakeBookingsSource(seed, priceListOf([]), { ...DEFAULT_SETTINGS, askPhone: false });
  const view = renderApp(path, { lang, data: { bookings: () => source }, session: { location: { country: 'IT' } } });
  return { ...view, source };
}

async function openNew(seed?: Parameters<typeof show>[1]) {
  const view = show('/bookings/new', seed);
  await screen.findByRole('region', { name: 'New booking' }, LOAD);
  return { ...view, box: screen.getByLabelText('Customer name') };
}

const setDay = (day: string) => { fireEvent.change(screen.getByLabelText('Day'), { target: { value: day } }); };

async function fill(user: ReturnType<typeof renderApp>['user'], name: string) {
  await addProduct(user, 'Torta su misura');
  await user.type(screen.getByLabelText('Customer name'), name);
  await user.click(screen.getByRole('radio', { name: 'Pickup' }));
  setDay(TOMORROW);
  fireEvent.change(screen.getByLabelText('Time'), { target: { value: '10:15' } });
}

const notice = () => document.querySelector('[aria-live="polite"] ul');
const save = () => screen.getByRole('button', { name: 'Save' });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the notice under the name', () => {
  it('appears when the name matches, follows the day, and goes when it no longer matches', async () => {
    const { user, box } = await openNew();
    setDay(TOMORROW);
    const region = box.closest('div[class*="withBelow"]')?.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(region).toBeEmptyDOMElement();
    await user.type(box, 'Lombard');
    expect(region).toBeEmptyDOMElement();
    await user.type(box, 'o');
    expect(region).toHaveTextContent('Already booked: Lombardo · 18:00–18:30');
    expect(region).toHaveTextContent('1 pcs Scacciata tuma');
    expect(region.querySelector('strong')?.textContent).toBe('Lombardo');
    setDay(LATER);
    expect(region).toBeEmptyDOMElement();
    setDay(TOMORROW);
    expect(notice()).not.toBeNull();
    await user.type(box, 'ni');
    expect(region).toBeEmptyDOMElement();
  });

  it('nothing while the day is empty', async () => {
    const { user, box } = await openNew();
    setDay('');
    await user.type(box, 'Lombardo');
    expect(notice()).toBeNull();
  });

  it('three rows at most, then how many more', async () => {
    const seed = ['09:00', '10:00', '11:00', '12:00', '13:00'].map((time, i) => there(`A${i}`, 'Lombardo', time));
    const { user, box } = await openNew(seed);
    setDay(TOMORROW);
    await user.type(box, 'Lombardo');
    const rows = within(notice() as HTMLElement).getAllByRole('listitem');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('09:00');
    expect(rows[3]).toHaveTextContent('and 2 more');
  });
});

describe('the save question', () => {
  it('the same name: one question saying who is there; «Change the name» gives the focus back to the box, text kept', async () => {
    const { user, source } = await openNew();
    await fill(user, 'lombardo');
    await user.click(save());
    const ask = await screen.findByRole('alertdialog', { name: 'Lombardo is already booked' });
    expect(ask).toHaveTextContent('Already booked: 18:00–18:30 · 1 pcs Scacciata tuma.');
    expect(ask).toHaveTextContent(/lombardo, .* at 10:15\./);
    await user.click(within(ask).getByRole('button', { name: 'Change the name' }));
    await waitFor(() => { expect(screen.getByLabelText('Customer name')).toHaveFocus(); });
    expect(screen.getByLabelText('Customer name')).toHaveValue('lombardo');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(source.create).not.toHaveBeenCalled();
  });

  it('Escape is «Change the name» too', async () => {
    const { user, source } = await openNew();
    await fill(user, 'Lombardo');
    await user.click(save());
    await screen.findByRole('alertdialog', { name: 'Lombardo is already booked' });
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(screen.getByLabelText('Customer name')).toHaveFocus(); });
    expect(source.create).not.toHaveBeenCalled();
  });

  it('«Save anyway» saves', async () => {
    const { user, source } = await openNew([there('A1', 'Lombardo'), there('A2', 'Lombardo', '19:00')]);
    await fill(user, 'Lombardo');
    await user.click(save());
    const ask = await screen.findByRole('alertdialog', { name: 'Lombardo is already booked' });
    expect(ask).toHaveTextContent('(and 1 more)');
    await user.click(within(ask).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => { expect(source.create).toHaveBeenCalledWith(expect.objectContaining({ customerName: 'Lombardo' })); });
  });

  it('a similar name only: the notice, and the normal question', async () => {
    const { user } = await openNew();
    await fill(user, 'Lombardo tappezziere');
    expect(notice()).not.toBeNull();
    await user.click(save());
    expect(await screen.findByRole('alertdialog', { name: 'Save this booking?' })).not.toHaveTextContent('Already booked');
  });

  it('editing with the name unchanged: the notice, and the normal question; a changed name asks about it', async () => {
    const { user } = show('/bookings/A2/edit', [there('A1', 'Lombardo'), there('A2', 'Lombardo', '19:00')]);
    await screen.findByRole('region', { name: /^Edit booking/ }, LOAD);
    expect(notice()).not.toBeNull();
    await user.click(save());
    const normal = await screen.findByRole('alertdialog', { name: 'Save this booking?' });
    await user.click(within(normal).getByRole('button', { name: 'Cancel' }));
    await user.clear(screen.getByLabelText('Customer name'));
    await user.type(screen.getByLabelText('Customer name'), 'LOMBARDO');
    await user.click(save());
    expect(await screen.findByRole('alertdialog', { name: 'Lombardo is already booked' })).toBeInTheDocument();
  });

  it('⚠️ moved to a day where a namesake is booked: asked, though the name is the same', async () => {
    const { user } = show('/bookings/A2/edit', [{ ...there('A1', 'Lombardo'), date: LATER }, there('A2', 'Lombardo', '19:00')]);
    await screen.findByRole('region', { name: /^Edit booking/ }, LOAD);
    expect(notice()).toBeNull();
    setDay(LATER);
    await user.click(save());
    expect(await screen.findByRole('alertdialog', { name: 'Lombardo is already booked' })).toBeInTheDocument();
  });

  it('in Italian', async () => {
    const { user } = show('/bookings/A2/edit', [there('A1', 'Lombardo'), there('A2', 'Prova', '19:00')], 'it');
    await screen.findByRole('region', { name: /^Modifica/ }, LOAD);
    await user.clear(screen.getByLabelText('Nome cliente'));
    await user.type(screen.getByLabelText('Nome cliente'), 'Lombardo');
    expect(notice()).toHaveTextContent('C’è già Lombardo · 18:00–18:30');
    await user.click(screen.getByRole('button', { name: 'Salva' }));
    const ask = await screen.findByRole('alertdialog', { name: 'C’è già Lombardo' });
    expect(within(ask).getByRole('button', { name: 'Salva lo stesso' })).toBeInTheDocument();
    expect(within(ask).getByRole('button', { name: 'Cambia nome' })).toBeInTheDocument();
  });
});
