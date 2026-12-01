// «Close as not ordered» and «Reopen» on the supplier's OWN screen (the owner looked for them there on 30 Nov 2026, tablet and
// phone). The summary's own behaviour stays pinned by OrdersSection.closeNotOrdered.spec.tsx; this file pins what the supplier's
// screen offers, and that it asks and writes in the same way.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { addDays, parseISODate, todayISO, toISODate, weekdayOf } from '@mise/shared/day';
import { fakeOrdersSource } from '../testing/fakeOrdersSource';
import type { FakeOrdersSource } from '../testing/fakeOrdersSource';
import { LOAD, ingredient, renderOrders, split, supplier } from '../testing/renderOrders';

beforeAll(async () => { await import('./OrdersSection'); }, 60_000);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const TODAY = todayISO();
const TODAY_WEEKDAY = weekdayOf(TODAY) as string;
const OTHER_WEEKDAY = weekdayOf(toISODate(addDays(parseISODate(TODAY), 2))) as string;

const SUPPLIERS = [
  supplier('s-alp', { name: 'Alpine Mills', orderDays: [TODAY_WEEKDAY] }),
  supplier('s-cat', { name: 'Cat Foods', orderDays: [OTHER_WEEKDAY] }),
  supplier('s-off', { name: 'Off Duty', orderDays: [TODAY_WEEKDAY], active: false }),
];
const ITEMS = [
  ingredient('i-flour', { name: 'Flour 00', supplierId: 's-alp' }),
  ingredient('i-food', { name: 'Food', supplierId: 's-cat' }),
  ingredient('i-off', { name: 'Offcut', supplierId: 's-off' }),
];

function record(date: string, supplierId: string) {
  return { date, supplierId, supplierName: supplierId, quantities: { 'i-flour': 1 }, stock: {}, names: {}, createdAt: `${date}T09:12:00.000Z`, updatedAt: `${date}T09:12:00.000Z` };
}

function seeded(extra: Partial<Parameters<typeof fakeOrdersSource>[0]> = {}): FakeOrdersSource {
  return fakeOrdersSource({ suppliers: SUPPLIERS, ingredients: ITEMS, draft: { entries: {}, days: {} }, ...extra });
}

type View = ReturnType<typeof renderOrders>;
const path = (view: View) => view.router.state.location.pathname;
const pane = (name = 'Alpine Mills') => within(screen.getByRole('region', { name }));
const CLOSE = { name: 'Close as not ordered' };

// The supplier's screen opened from the list, so the list is the entry behind it.
async function supplierFromList(source: FakeOrdersSource, id = 's-alp', name = 'Alpine Mills') {
  const view = renderOrders('/orders', { source });
  await screen.findAllByRole('listitem', undefined, LOAD);
  await view.router.navigate(`/orders/supplier/${id}`, { state: { keepFocus: true, fromList: true } });
  await screen.findByRole('heading', { level: 2, name }, LOAD);
  return view;
}

// Both streams have answered: the screen is settled, whatever it then offers.
async function settled(name = 'Alpine Mills') {
  await pane(name).findByRole('button', { name: 'Order placed…' }, LOAD).catch(() => undefined);
  await new Promise(resolve => { setTimeout(resolve, 50); });
}

describe('the supplier\'s own screen: «Close as not ordered»', () => {
  it('with nothing typed on the order day, offers the close IN PLACE OF the grey «Order placed…», with no hint', async () => {
    await supplierFromList(seeded());
    expect(await pane().findByRole('button', CLOSE, LOAD)).toBeInTheDocument();
    expect(pane().queryByRole('button', { name: 'Order placed…' })).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing needed today? Close it and it leaves “To order”.')).not.toBeInTheDocument();
  });

  it('a phone (not the split) offers it too', async () => {
    await supplierFromList(seeded());
    expect(await pane().findByRole('button', CLOSE, LOAD)).toBeInTheDocument();
  });

  it('the split offers it too', async () => {
    split();
    await supplierFromList(seeded());
    expect(await pane().findByRole('button', CLOSE, LOAD)).toBeInTheDocument();
  });

  it('on another day: no close, the grey «Order placed…» as before', async () => {
    await supplierFromList(seeded(), 's-cat', 'Cat Foods');
    expect(await pane('Cat Foods').findByRole('button', { name: 'Order placed…' }, LOAD)).toBeDisabled();
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
  });

  it('already placed today: no close and no reopen, even with a close stored', async () => {
    await supplierFromList(seeded({
      draft: { entries: {}, days: {}, skipped: { 's-alp': TODAY } },
      records: { [`${TODAY}_s-alp`]: record(TODAY, 's-alp') },
    }));
    expect(await pane().findByRole('button', { name: 'Order placed…' }, LOAD)).toBeDisabled();
    await settled();
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
  });

  it('a supplier switched off has no screen, so no close', async () => {
    const view = renderOrders('/orders/supplier/s-off', { source: seeded() });
    expect(await screen.findByText('This supplier is not in the order list.', undefined, LOAD)).toBeInTheDocument();
    await new Promise(resolve => { setTimeout(resolve, 50); });
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
    expect(path(view)).toBe('/orders/supplier/s-off');
  });

  it('⚠️ nothing is offered before the draft has arrived, nor over a dead draft stream', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const late = seeded();
    const watch = late.watchDraft.bind(late);
    let letIn = () => undefined as void;
    late.watchDraft = (onChange, onError) => {
      let stop = () => undefined as void;
      letIn = () => { stop = watch(onChange, onError); };
      return () => { stop(); };
    };
    renderOrders('/orders/supplier/s-alp', { source: late });
    // The section draws nothing of the supplier until the draft answers; whatever it draws meanwhile has no close.
    await new Promise(resolve => { setTimeout(resolve, 300); });
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
    act(() => { letIn(); });
    await screen.findByRole('region', { name: 'Alpine Mills' }, LOAD);
    expect(await pane().findByRole('button', CLOSE, LOAD)).toBeInTheDocument();
  });

  it('⚠️ no close and no reopen over a draft stream dead from the start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const source = seeded({ draft: { entries: {}, days: {}, skipped: { 's-alp': TODAY } } });
    source.refuse.draft = true;
    renderOrders('/orders/supplier/s-alp', { source });
    await screen.findByRole('heading', { level: 2, name: 'Alpine Mills' }, LOAD);
    await new Promise(resolve => { setTimeout(resolve, 100); });
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument();
  });

  it('⚠️ nothing is offered while the records have not arrived (placed this morning), nor over a dead records stream', async () => {
    const late = seeded({ records: { [`${TODAY}_s-alp`]: record(TODAY, 's-alp') } });
    const watch = late.watchRecentHistory.bind(late);
    let letIn = () => undefined as void;
    late.watchRecentHistory = (from, onChange, onError) => {
      let stop = () => undefined as void;
      letIn = () => { stop = watch(from, onChange, onError); };
      return () => { stop(); };
    };
    await supplierFromList(late);
    // The draft is in, so the screen is drawn: without the records it must not take the order for «nothing needed».
    await new Promise(resolve => { setTimeout(resolve, 200); });
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
    act(() => { letIn(); });
    await new Promise(resolve => { setTimeout(resolve, 100); });
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dead = seeded();
    dead.refuse.history = true;
    await supplierFromList(dead);
    await new Promise(resolve => { setTimeout(resolve, 200); });
    expect(screen.queryAllByRole('button', CLOSE)).toEqual([]);
  });

  it('⚠️ the split: another supplier picked while the question is open drops the question, nothing written', async () => {
    split();
    const source = seeded({
      suppliers: [...SUPPLIERS, supplier('s-bee', { name: 'Bee Bakery', orderDays: [TODAY_WEEKDAY] })],
      ingredients: [...ITEMS, ingredient('i-honey', { name: 'Honey', supplierId: 's-bee' })],
    });
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', CLOSE, LOAD));
    await screen.findByRole('alertdialog', { name: 'Close Alpine Mills as not ordered?' });
    await act(async () => { await view.router.navigate('/orders/supplier/s-bee', { state: { keepFocus: true, fromList: true } }); });
    expect(await pane('Bee Bakery').findByRole('button', CLOSE, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(source.skippedWrites).toEqual([]);
  });

  it('with quantities typed: no close, «Order placed…» and «Clear quantities…» as before', async () => {
    await supplierFromList(seeded({ draft: { entries: { 'i-flour': { qty: 3 } }, days: {} } }));
    expect(await pane().findByRole('button', { name: 'Order placed…' }, LOAD)).toBeEnabled();
    expect(pane().getByRole('button', { name: 'Clear quantities…' })).toBeInTheDocument();
    expect(screen.queryByRole('button', CLOSE)).not.toBeInTheDocument();
  });

  it('asks first; Cancel writes nothing and stays', async () => {
    const source = seeded();
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', CLOSE, LOAD));
    const ask = await screen.findByRole('alertdialog', { name: 'Close Alpine Mills as not ordered?' });
    await view.user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(source.skippedWrites).toEqual([]);
    expect(path(view)).toBe('/orders/supplier/s-alp');
  });

  it('Close writes today\'s close, says so and goes back to the list', async () => {
    const source = seeded();
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', CLOSE, LOAD));
    await view.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Close' }));
    expect(source.skippedWrites).toEqual([{ op: 'set', supplierId: 's-alp', day: TODAY }]);
    expect(source.writes).toEqual([]);
    await waitFor(() => { expect(path(view)).toBe('/orders'); });
    expect(await screen.findByText('Alpine Mills closed as not ordered.')).toBeInTheDocument();
  });

  it('offline the close is local-first: written, no refusal', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const source = seeded();
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', CLOSE, LOAD));
    await view.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Close' }));
    expect(source.skippedWrites).toEqual([{ op: 'set', supplierId: 's-alp', day: TODAY }]);
    await waitFor(() => { expect(path(view)).toBe('/orders'); });
    expect(screen.queryByText('Not saved — try again in a moment.')).not.toBeInTheDocument();
  });

  it('⚠️ quantities that arrive while the question is open: nothing is closed', async () => {
    const source = seeded();
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', CLOSE, LOAD));
    const ask = await screen.findByRole('alertdialog');
    act(() => { source.remoteMerge({ entries: { 'i-flour': { qty: 2 } } }); });
    await view.user.click(within(ask).getByRole('button', { name: 'Close' }));
    expect(source.skippedWrites).toEqual([]);
    expect(path(view)).toBe('/orders/supplier/s-alp');
    expect(await pane().findByRole('button', { name: 'Order placed…' })).toBeEnabled();
  });
});

describe('the supplier\'s own screen: closed today and «Reopen»', () => {
  it('nothing typed: the strip with «Reopen» only, no grey «Order placed…»', async () => {
    await supplierFromList(seeded({ draft: { entries: {}, days: {}, skipped: { 's-alp': TODAY } } }));
    expect(await pane().findByText('Closed as not ordered today', undefined, LOAD)).toBeInTheDocument();
    expect(pane().getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(pane().queryByRole('button', { name: 'Order placed…' })).not.toBeInTheDocument();
    expect(pane().queryByRole('button', CLOSE)).not.toBeInTheDocument();
  });

  it('with quantities: the strip AND «Order placed…» and «Clear quantities…»', async () => {
    await supplierFromList(seeded({ draft: { entries: { 'i-flour': { qty: 3 } }, days: {}, skipped: { 's-alp': TODAY } } }));
    expect(await pane().findByRole('button', { name: 'Reopen' }, LOAD)).toBeInTheDocument();
    expect(pane().getByText('Closed as not ordered today')).toBeInTheDocument();
    expect(pane().getByRole('button', { name: 'Order placed…' })).toBeEnabled();
    expect(pane().getByRole('button', { name: 'Clear quantities…' })).toBeInTheDocument();
  });

  it('Reopen takes only its key away; the focus waits for the screen to change, then goes to the close button', async () => {
    const source = seeded({ draft: { entries: {}, days: {}, skipped: { 's-alp': TODAY } } });
    // Real Firestore reports the reopen a moment after the tap: the fake tells its listeners only later.
    const clear = source.clearSupplierSkipped.bind(source);
    let release: () => void = () => undefined;
    source.clearSupplierSkipped = id => new Promise<void>(resolve => { release = () => { void clear(id).then(resolve); }; });
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', { name: 'Reopen' }, LOAD));
    expect(pane().queryByRole('button', CLOSE)).not.toBeInTheDocument();
    act(() => { release(); });
    const close = await pane().findByRole('button', CLOSE);
    await waitFor(() => { expect(close).toHaveFocus(); });
    expect(source.draft?.skipped ?? {}).toEqual({});
    expect(await screen.findByText('Alpine Mills is back on today’s orders.')).toBeInTheDocument();
    expect(path(view)).toBe('/orders/supplier/s-alp');
  });

  it('Reopen with quantities typed: the focus goes to «Order placed…»', async () => {
    const source = seeded({ draft: { entries: { 'i-flour': { qty: 3 } }, days: {}, skipped: { 's-alp': TODAY } } });
    const view = await supplierFromList(source);
    await view.user.click(await pane().findByRole('button', { name: 'Reopen' }, LOAD));
    expect(source.skippedWrites).toEqual([{ op: 'clear', supplierId: 's-alp' }]);
    await waitFor(() => { expect(pane().queryByRole('button', { name: 'Reopen' })).not.toBeInTheDocument(); });
    await waitFor(() => { expect(pane().getByRole('button', { name: 'Order placed…' })).toHaveFocus(); });
  });
});
