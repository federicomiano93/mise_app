import { describe, expect, test, vi } from 'vitest';
import type { FirestoreKit } from '../session/firebaseBackend';
import type { BookingData } from './bookingModel';
import { DEFAULT_SETTINGS } from './bookingSettings';
import { createFirestoreBookingsSource } from './bookingsSource';

// The writes of the bookings source that the rules judge field by field (bookings settings, 18 Nov 2026), against a recording fake
// of the Firestore SDK. ⚠️ A merge never removes a key by itself: a booking moved from a slot to an exact time keeping its old
// `slotEnd` would be refused by the rules at every later save (an end before the start). Fake customers only.

type Ref = { kind: string; path: string };
const SERVER_TIME = { sentinel: 'serverTimestamp' };
const DELETE = { sentinel: 'deleteField' };

function make() {
  const fs = {
    collection: (_db: unknown, path: string): Ref => ({ kind: 'collection', path }),
    doc: (_db: unknown, path: string, id: string): Ref => ({ kind: 'doc', path: `${path}/${id}` }),
    serverTimestamp: () => SERVER_TIME,
    deleteField: () => DELETE,
    setDoc: vi.fn(async (..._args: unknown[]) => undefined),
    updateDoc: vi.fn(async (..._args: unknown[]) => undefined),
  };
  const kit = { fs, db: {} } as unknown as FirestoreKit;
  return { fs, source: createFirestoreBookingsSource(() => Promise.resolve(kit), 'panificio-miano') };
}

const data = (over: Partial<BookingData> = {}): BookingData => ({
  customerName: 'Mario Prova', phone: '', mode: 'pickup', address: '', date: '2026-12-24', time: '09:00', slotEnd: '10:00',
  lines: [{ recipeId: null, productId: null, unitPrice: null, name: 'Pane', qty: 2, unit: 'pcs' }],
  deposit: null, total: null, notes: '', status: 'todo', number: 4, ...over,
});

describe('bookings with time slots', () => {
  test('a new booking in a slot carries slotEnd; one at an exact time carries no slotEnd key at all (never null)', async () => {
    const { fs, source } = make();
    await source.create(data()).written;
    await source.create(data({ time: '09:40', slotEnd: null })).written;
    const [first, second] = fs.setDoc.mock.calls.map(call => call[1] as Record<string, unknown>);
    expect(first).toMatchObject({ bakery: 'panificio-miano', time: '09:00', slotEnd: '10:00', phone: '' });
    expect(second).not.toHaveProperty('slotEnd');
  });

  test('⚠️ an edit to an exact time DELETES slotEnd in the same merge', async () => {
    const { fs, source } = make();
    await source.update('B1', data({ time: '11:00', slotEnd: null }));
    const [ref, payload, options] = fs.setDoc.mock.calls[0] as [Ref, Record<string, unknown>, unknown];
    expect(ref.path).toBe('locations/panificio-miano/bookings/B1');
    expect(options).toEqual({ merge: true });
    expect(payload).toMatchObject({ time: '11:00', slotEnd: DELETE, updatedAt: SERVER_TIME });
  });

  test('an edit to another slot writes its end', async () => {
    const { fs, source } = make();
    await source.update('B1', data({ time: '10:00', slotEnd: '11:00' }));
    expect(fs.setDoc.mock.calls[0]?.[1]).toMatchObject({ time: '10:00', slotEnd: '11:00' });
  });
});

describe('the settings', () => {
  test('written to config/bookings with merge, stamped, only what changed; cleared slots and limit deleted', async () => {
    const { fs, source } = make();
    const slots = { ...DEFAULT_SETTINGS, slotFirst: '08:00', slotLast: '12:00', slotLimit: 3 };
    await source.saveSettings({ ...DEFAULT_SETTINGS, modes: 'pickup' }, slots);
    const [ref, payload, options] = fs.setDoc.mock.calls[0] as [Ref, Record<string, unknown>, unknown];
    expect(ref.path).toBe('locations/panificio-miano/config/bookings');
    expect(options).toEqual({ merge: true });
    expect(payload).toEqual({ bakery: 'panificio-miano', modes: 'pickup', slotFirst: DELETE, slotLast: DELETE, slotLimit: DELETE });
  });
});

// Deleting moves a booking to `deleted-bookings` and back (29 Dec 2026), as STORED, in one batch.
describe('the deleted bookings', () => {
  const BOOKING = 'locations/panificio-miano/bookings/B1';
  const GONE = 'locations/panificio-miano/deleted-bookings/B1';
  const stored = { bakery: 'panificio-miano', customerName: 'Mario Prova', date: '2026-12-24', createdAt: 'then', updatedAt: 'then', oldKey: 'kept' };

  function moving({ cached = null, server = null }: { cached?: Record<string, unknown> | null; server?: Record<string, unknown> | null }) {
    const snap = (data: Record<string, unknown> | null) => ({ exists: () => data !== null, data: () => data });
    const batch = { set: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => undefined) };
    const fs = {
      doc: (_db: unknown, path: string, id: string): Ref => ({ kind: 'doc', path: `${path}/${id}` }),
      serverTimestamp: () => SERVER_TIME,
      getDocFromCache: vi.fn(async () => { if (cached === null) throw new Error('not in the cache'); return snap(cached); }),
      getDoc: vi.fn(async () => snap(server)),
      getDocFromServer: vi.fn(async () => snap(server)),
      runTransaction: vi.fn(async (_db: unknown, run: (tx: unknown) => Promise<unknown>) => run({ get: async () => snap(server), set: batch.set, delete: batch.delete })),
      writeBatch: vi.fn(() => batch),
      deleteDoc: vi.fn(async (..._args: unknown[]) => undefined),
    };
    const kit = { fs, db: {} } as unknown as FirestoreKit;
    return { fs, batch, source: createFirestoreBookingsSource(() => Promise.resolve(kit), 'panificio-miano') };
  }
  const written = (batch: ReturnType<typeof moving>['batch']) => {
    const [ref, data] = batch.set.mock.calls[0] as [Ref, Record<string, unknown>];
    return { path: ref.path, data, removed: (batch.delete.mock.calls[0]?.[0] as Ref).path };
  };

  test('⚠️ remove is ONE batch: the booking as stored among the deleted ones, with deletedAt, and the delete', async () => {
    const { batch, fs, source } = moving({ cached: stored });
    await source.remove('B1');
    expect(written(batch)).toEqual({ path: GONE, removed: BOOKING, data: { ...stored, updatedAt: SERVER_TIME, deletedAt: SERVER_TIME } });
    expect(batch.commit).toHaveBeenCalledTimes(1);
    expect(fs.getDoc).not.toHaveBeenCalled();
    expect(fs.deleteDoc).not.toHaveBeenCalled();
  });

  test('⚠️ restore is a transaction on the server\'s document, never this device\'s copy: deletedAt gone, both times stamped', async () => {
    const { batch, fs, source } = moving({ cached: { ...stored, customerName: 'old' }, server: { ...stored, deletedAt: 'gone' } });
    expect(await source.restore('B1')).toBe(true);
    const { path, data, removed } = written(batch);
    expect([path, removed]).toEqual([BOOKING, GONE]);
    expect(data).toEqual({ ...stored, createdAt: SERVER_TIME, updatedAt: SERVER_TIME });
    expect(fs.getDocFromCache).not.toHaveBeenCalled();
  });

  test('⚠️ erased for good on another device: restore writes nothing and says it is not there', async () => {
    const { batch, source } = moving({ cached: stored });
    expect(await source.restore('B1')).toBe(false);
    expect(batch.set).not.toHaveBeenCalled();
  });

  test('remove asks the server when this device has no copy; already gone, nothing is written', async () => {
    const there = moving({ server: stored });
    await there.source.remove('B1');
    expect(there.batch.commit).toHaveBeenCalledTimes(1);
    const none = moving({});
    await none.source.remove('B1');
    expect(none.fs.writeBatch).not.toHaveBeenCalled();
  });

  test('⚠️ remove refused because the copy is old: moved as the server has it; already gone there, done; any other error is said', async () => {
    const refused = Object.assign(new Error('no'), { code: 'permission-denied' });
    const changed = moving({ cached: stored, server: { ...stored, customerName: 'New' } });
    changed.batch.commit.mockRejectedValueOnce(refused);
    await changed.source.remove('B1');
    expect(changed.batch.set).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ customerName: 'New' }));
    const gone = moving({ cached: stored });
    gone.batch.commit.mockRejectedValueOnce(refused);
    await expect(gone.source.remove('B1')).resolves.toBeUndefined();
    expect(gone.batch.commit).toHaveBeenCalledTimes(1);
    const broken = moving({ cached: stored, server: stored });
    broken.batch.commit.mockRejectedValueOnce(new Error('broken'));
    await expect(broken.source.remove('B1')).rejects.toThrow('broken');
  });

  test('erase deletes the deleted one for good', async () => {
    const { fs, source } = moving({});
    await source.erase('B1');
    expect((fs.deleteDoc.mock.calls[0]?.[0] as Ref).path).toBe(GONE);
  });
});
