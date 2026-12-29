import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { bookingFixture, fakeBookingsSource, permissionDenied } from '../testing/fakeBookingsSource';
import type { FakeBookingsSource } from '../testing/fakeBookingsSource';
import { renderApp } from '../testing/renderApp';
import type { DeletedBooking } from './bookingModel';
import { DELETED_LIMIT } from './bookingsSource';
import { RETRY_FIRST_MS } from './bookingsStore';

// «Prenotazioni eliminate» (29 Dec 2026). ⚠️ Fake customers only.

const LOAD = { timeout: 5000 };
const TODAY = todayISO();

const gone = (id: string, name: string, over: Partial<DeletedBooking> = {}): DeletedBooking => ({
  ...bookingFixture({ id, customerName: name, date: '2026-12-31', time: '18:00', slotEnd: '18:30' }),
  deletedAt: new Date(2026, 11, 29, 10, 32),
  ...over,
});

function sourceWith(...items: DeletedBooking[]): FakeBookingsSource {
  const source = fakeBookingsSource();
  // Stored the last deleted LAST (the fake gives them the other way round).
  for (const item of [...items].reverse()) source.deleted.set(item.id, item);
  return source;
}

const THREE = () => sourceWith(
  gone('D1', 'Anna Finta', { lines: [{ recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'Pane', qty: 2, unit: 'pcs', note: 'ben cotto' }] }),
  gone('D2', 'Luca Prova', { status: 'cancelled', deletedAt: null }),
  gone('D3', 'Sara Finta'),
);

function show(source: FakeBookingsSource, lang: 'en' | 'it' = 'it', path = '/bookings/deleted') {
  const view = renderApp(path, { lang, data: { bookings: () => source } });
  return { ...view, source };
}

const names = () => within(screen.getByRole('region', { name: /Prenotazioni eliminate|Deleted bookings/ })).queryAllByRole('heading', { level: 3 }).map(heading => heading.textContent);
const card = (name: string) => screen.getByRole('heading', { level: 3, name }).closest('li') as HTMLElement;
const putBack = (name: string) => screen.getByRole('button', { name: `Rimetti: ${name}` });
const bin = (name: string) => screen.getByRole('button', { name: `Elimina per sempre: ${name}` });
const loaded = () => screen.findByRole('heading', { level: 3, name: 'Anna Finta' }, LOAD);

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the deleted bookings', () => {
  it('opens from the list\'s door with the title focused, and Back returns to the list, leaving the query', async () => {
    const source = THREE();
    const stopped = vi.fn();
    const watch = source.watchDeleted;
    source.watchDeleted = vi.fn<typeof watch>((onChange, onError) => {
      const stop = watch(onChange, onError);
      return () => { stopped(); stop(); };
    });
    const { user, router } = show(source, 'it', '/bookings');
    await screen.findByRole('button', { name: 'Eliminate' }, LOAD);
    expect(source.watchDeleted).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Eliminate' }));
    expect(await screen.findByRole('heading', { name: 'Prenotazioni eliminate' })).toHaveFocus();
    await loaded();
    expect(router.state.location.pathname).toBe('/bookings/deleted');
    await user.click(screen.getByRole('button', { name: 'Indietro' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
    expect(stopped).toHaveBeenCalled();
  });

  it('one card each, the last deleted first: name, day and time, products with notes, status, when it was deleted', async () => {
    show(THREE());
    await loaded();
    expect(names()).toEqual(['Anna Finta', 'Luca Prova', 'Sara Finta']);
    expect(card('Anna Finta')).toHaveTextContent('giovedì 31 dicembre · 18:00–18:30');
    expect(card('Anna Finta')).toHaveTextContent('2 pz Pane');
    expect(card('Anna Finta')).toHaveTextContent('ben cotto');
    expect(card('Anna Finta')).toHaveTextContent('Eliminata il 29 dic, 10:32');
    expect(card('Anna Finta')).not.toHaveTextContent('Annullata');
    expect(card('Luca Prova')).toHaveTextContent('Annullata');
    expect(card('Luca Prova')).not.toHaveTextContent('Eliminata il');
    expect(screen.getByText('Restano fino a 30 giorni dopo il loro giorno.')).toBeInTheDocument();
  });

  it('in English', async () => {
    show(THREE(), 'en');
    await loaded();
    expect(screen.getByRole('heading', { name: 'Deleted bookings' })).toBeInTheDocument();
    expect(card('Anna Finta')).toHaveTextContent('Deleted 29 Dec, 10:32');
    expect(screen.getByRole('button', { name: 'Put back: Anna Finta' })).toHaveTextContent('Put back');
    expect(screen.getByRole('button', { name: 'Delete for good: Anna Finta' })).toBeInTheDocument();
  });

  it('⚠️ «Rimetti» puts it back at once with no question, says so, and the focus moves to the next card', async () => {
    const { user, source } = show(THREE());
    await loaded();
    await user.click(putBack('Luca Prova'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(source.restore).toHaveBeenCalledWith('D2');
    await waitFor(() => { expect(names()).toEqual(['Anna Finta', 'Sara Finta']); });
    expect(source.items.has('D2')).toBe(true);
    expect(screen.getByText('Rimessa: Luca Prova, 31 dic.')).toBeInTheDocument();
    await waitFor(() => { expect(putBack('Sara Finta')).toHaveFocus(); });
  });

  it('the last card gone gives the focus to the one before, and the only one to the title', async () => {
    const { user } = show(sourceWith(gone('D1', 'Anna Finta'), gone('D2', 'Sara Finta')));
    await loaded();
    await user.click(putBack('Sara Finta'));
    await waitFor(() => { expect(putBack('Anna Finta')).toHaveFocus(); });
    await new Promise(resolve => { setTimeout(resolve, 900); });
    await user.click(putBack('Anna Finta'));
    await waitFor(() => { expect(screen.getByRole('heading', { name: 'Prenotazioni eliminate' })).toHaveFocus(); });
    expect(screen.getByText('Nessuna prenotazione eliminata.')).toBeInTheDocument();
  });

  it('⚠️ a double tap writes once, also when the next card has slid under the finger', async () => {
    const { user, source } = show(THREE());
    await loaded();
    await user.click(putBack('Anna Finta'));
    await waitFor(() => { expect(names()).toHaveLength(2); });
    await user.click(putBack('Luca Prova'));
    expect(source.restore).toHaveBeenCalledTimes(1);
  });

  it('⚠️ for good asks first; cancel keeps it; yes deletes it and moves the focus', async () => {
    const { user, source } = show(THREE());
    await loaded();
    await user.click(bin('Anna Finta'));
    let ask = await screen.findByRole('alertdialog', { name: 'Vuoi eliminarla per sempre?' });
    expect(ask).toHaveTextContent('La prenotazione di Anna Finta non si potrà più recuperare. Usalo quando un cliente chiede di cancellare i suoi dati.');
    await user.click(within(ask).getByRole('button', { name: 'Annulla' }));
    expect(source.erase).not.toHaveBeenCalled();
    expect(names()).toHaveLength(3);
    await user.click(bin('Anna Finta'));
    ask = await screen.findByRole('alertdialog', { name: 'Vuoi eliminarla per sempre?' });
    await user.click(within(ask).getByRole('button', { name: 'Elimina' }));
    await waitFor(() => { expect(names()).toEqual(['Luca Prova', 'Sara Finta']); });
    expect(source.erase).toHaveBeenCalledWith('D1');
    expect(source.deleted.has('D1')).toBe(false);
    expect(source.items.has('D1')).toBe(false);
    expect(screen.getByText('Eliminata per sempre.')).toBeInTheDocument();
    await waitFor(() => { expect(putBack('Luca Prova')).toHaveFocus(); });
  });

  it('⚠️ a refused put back says so and the card stays', async () => {
    const { user, source } = show(THREE());
    await loaded();
    source.refuseWith = permissionDenied();
    await user.click(putBack('Anna Finta'));
    expect(await screen.findByText('Non rimessa: controlla la connessione e riprova.')).toBeInTheDocument();
    expect(names()).toContain('Anna Finta');
    expect(screen.queryByText(/^Rimessa:/)).toBeNull();
  });

  it('⚠️ «put back» is said only once the server has done it; erased meanwhile, it says it is not there', async () => {
    const source = THREE();
    let answer: (done: boolean) => void = () => undefined;
    source.restore = vi.fn<typeof source.restore>(() => new Promise(resolve => { answer = resolve; }));
    const { user } = show(source);
    await loaded();
    await user.click(putBack('Anna Finta'));
    expect(screen.queryByText(/^Rimessa:/)).toBeNull();
    await user.click(putBack('Sara Finta'));
    expect(source.restore).toHaveBeenCalledTimes(1);
    await act(async () => { answer(false); });
    expect(await screen.findByText('Non è più tra le eliminate.')).toBeInTheDocument();
  });

  it('⚠️ a list that may be cut says so', async () => {
    show(sourceWith(gone('D1', 'Anna Finta'), ...Array.from({ length: DELETED_LIMIT - 1 }, (_, i) => gone(`X${i}`, `Prova ${i}`))));
    await loaded();
    expect(screen.getByText('Qui ci sono solo le ultime 100.')).toBeInTheDocument();
  });

  it('none deleted', async () => {
    show(sourceWith());
    expect(await screen.findByText('Nessuna prenotazione eliminata.', {}, LOAD)).toBeInTheDocument();
  });

  it('⚠️ this device\'s copy alone and empty does not claim there are none', async () => {
    const source = sourceWith();
    source.watchDeleted = vi.fn<typeof source.watchDeleted>(onChange => {
      queueMicrotask(() => { onChange([], true); });
      return () => undefined;
    });
    show(source);
    expect(await screen.findByText('Le ordinazioni potrebbero non essere tutte: controlla la connessione.', {}, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('Nessuna prenotazione eliminata.')).toBeNull();
  });

  it('⚠️ a broken stream says so, claims nothing, and is asked again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const source = sourceWith();
    let fail = true;
    source.watchDeleted = vi.fn<typeof source.watchDeleted>((onChange, onError) => {
      queueMicrotask(() => { if (fail) onError(new Error('unavailable')); else onChange([gone('D1', 'Anna Finta')], false); });
      return () => undefined;
    });
    show(source);
    expect(await screen.findByText(/Sincronizzazione interrotta/, {}, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('Nessuna prenotazione eliminata.')).toBeNull();
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS); });
    expect(await loaded()).toBeInTheDocument();
  });
});

describe('deleting puts a booking among the deleted ones', () => {
  const seeded = () => fakeBookingsSource([bookingFixture({ id: 'A1', customerName: 'Mario Prova', date: TODAY })]);

  for (const path of ['/bookings/A1', '/bookings/A1/edit']) {
    it(`from ${path.endsWith('edit') ? 'the editor' : 'its page'}`, async () => {
      const source = seeded();
      const { user, router } = show(source, 'it', path);
      await user.click(await screen.findByRole('button', { name: 'Elimina prenotazione' }, LOAD));
      const ask = await screen.findByRole('alertdialog', { name: 'Vuoi eliminare questa prenotazione?' });
      expect(ask).toHaveTextContent('La prenotazione di Mario Prova va tra le eliminate: da lì puoi rimetterla, o eliminarla per sempre se il cliente chiede di cancellare i suoi dati.');
      await user.click(within(ask).getByRole('button', { name: 'Elimina' }));
      expect(await screen.findByText('Prenotazione eliminata. La trovi in “Eliminate”.')).toBeInTheDocument();
      await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
      await user.click(screen.getByRole('button', { name: 'Eliminate' }));
      expect(await screen.findByRole('heading', { level: 3, name: 'Mario Prova' }, LOAD)).toBeInTheDocument();
    });
  }
});
