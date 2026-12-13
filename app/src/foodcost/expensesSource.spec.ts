import { afterEach, describe, expect, test, vi } from 'vitest';
import type { FirestoreKit } from '../session/firebaseBackend';
import { SERVER_READ_TIMEOUT_MS, choicesOf, createFirestoreExpensesSource, entryOf } from './expensesSource';

// The read of the costs register against a recording fake of the Firestore SDK. What it pins: the server is asked first and the cache only
// after a failure, offline, or a server that never answers; an EMPTY cache is no answer (never a false «no invoices»); one single-field
// range under the venue; a malformed document is left out; the category is written as ONE leaf of the map, never the whole of it.

type Ref = { kind: string; path: string; constraints?: unknown[] };
type Snap = { id: string; data: () => Record<string, unknown> };

const VENUE = 'panificio-miano';
const PATH = `locations/${VENUE}/expenses`;
const KEY = 'a'.repeat(40);

function make({ offline = false }: { offline?: boolean } = {}) {
  const server: Snap[] = [];
  const cache: Snap[] = [];
  const settings = { server: null as Record<string, unknown> | null, cache: null as Record<string, unknown> | null | 'missing' };
  const fs = {
    collection: (_db: unknown, ...segments: string[]): Ref => ({ kind: 'collection', path: segments.join('/') }),
    doc: (_db: unknown, ...segments: string[]): Ref => ({ kind: 'doc', path: segments.join('/') }),
    where: (field: string, op: string, value: unknown) => ({ where: [field, op, value] }),
    orderBy: (field: string, direction?: string) => ({ orderBy: [field, direction ?? 'asc'] }),
    limit: (n: number) => ({ limit: n }),
    query: (target: Ref, ...constraints: unknown[]) => ({ ...target, constraints }),
    getDocsFromServer: vi.fn(async (_q: Ref) => ({ docs: server })),
    getDocsFromCache: vi.fn(async (_q: Ref) => ({ docs: cache })),
    getDocFromServer: vi.fn(async (_r: Ref) => ({ exists: () => settings.server !== null, data: () => settings.server })),
    getDocFromCache: vi.fn(async (_r: Ref) => {
      if (settings.cache === 'missing') throw new Error('not in the cache');
      return { exists: () => settings.cache !== null, data: () => settings.cache };
    }),
    setDoc: vi.fn(async (_r: Ref, _data: unknown, _options: unknown) => undefined),
    getDocs: vi.fn(),
  };
  const kit = { fs, db: {} } as unknown as FirestoreKit;
  const source = createFirestoreExpensesSource(() => Promise.resolve(kit), VENUE, { isOffline: () => offline });
  return { fs, source, server, cache, settings };
}

const invoice = (id: string, date: string, net = 10): Snap => ({
  id,
  data: () => ({ bakery: VENUE, date, supplierKey: KEY, supplierName: 'Mills Ltd', net, guess: 'ingredients' }),
});

afterEach(() => { vi.useRealTimers(); });

describe('a month', () => {
  test('one single-field range under the venue, asked of the SERVER, every document keeping its id', async () => {
    const { fs, source, server } = make();
    server.push(invoice('x1', '2026-11-03'));
    const entries = await source.listMonth('2026-11');
    expect(entries).toEqual([{ id: 'x1', bakery: VENUE, date: '2026-11-03', supplierKey: KEY, supplierName: 'Mills Ltd', net: 10, guess: 'ingredients' }]);
    const [q] = fs.getDocsFromServer.mock.calls[0]!;
    expect(q.path).toBe(PATH);
    expect(q.constraints).toEqual([{ where: ['date', '>=', '2026-11-01'] }, { where: ['date', '<=', '2026-11-31'] }, { orderBy: ['date', 'asc'] }]);
    expect(fs.getDocs, 'getDocs would answer from the cache without saying so').not.toHaveBeenCalled();
  });

  test('an empty answer from the SERVER is an empty month', async () => {
    const { source } = make();
    expect(await source.listMonth('2026-11')).toEqual([]);
  });

  test('a refused server read falls back to the cache, when the cache holds something', async () => {
    const { fs, source, cache } = make();
    fs.getDocsFromServer.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
    cache.push(invoice('c1', '2026-11-05'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await source.listMonth('2026-11')).map(entry => entry.id)).toEqual(['c1']);
    warn.mockRestore();
  });

  test('⚠️ never a false «no invoices»: an EMPTY cache is a rejection, offline or after a refusal', async () => {
    const offline = make({ offline: true });
    await expect(offline.source.listMonth('2026-11')).rejects.toThrow('expenses:no-answer');
    expect(offline.fs.getDocsFromServer).not.toHaveBeenCalled();
    const refused = make();
    refused.fs.getDocsFromServer.mockRejectedValueOnce(new Error('unavailable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(refused.source.listMonth('2026-11')).rejects.toThrow('expenses:no-answer');
    await expect(make({ offline: true }).source.newestDay()).rejects.toThrow('expenses:no-answer');
    warn.mockRestore();
  });

  test('a server that never answers is given up after the bound', async () => {
    vi.useFakeTimers();
    const { fs, source, cache } = make();
    fs.getDocsFromServer.mockImplementationOnce(() => new Promise(() => undefined));
    cache.push(invoice('c1', '2026-11-05'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answer = source.listMonth('2026-11');
    await vi.advanceTimersByTimeAsync(SERVER_READ_TIMEOUT_MS + 1);
    expect((await answer).map(entry => entry.id)).toEqual(['c1']);
    warn.mockRestore();
  });

  test('a malformed document is left out, never drawn as nothing', async () => {
    const { source, server } = make();
    server.push(invoice('ok', '2026-11-03'));
    server.push({ id: 'bad-date', data: () => ({ ...invoice('', '').data(), date: 'yesterday' }) });
    server.push({ id: 'bad-net', data: () => ({ ...invoice('', '2026-11-04').data(), net: 'ten' }) });
    server.push({ id: 'huge', data: () => ({ ...invoice('', '2026-11-04').data(), net: 1e12 }) });
    expect((await source.listMonth('2026-11')).map(entry => entry.id)).toEqual(['ok']);
  });
});

describe('the newest invoice', () => {
  test('is one document, newest first', async () => {
    const { fs, source, server } = make();
    server.push(invoice('x1', '2026-12-05'));
    expect(await source.newestDay()).toBe('2026-12-05');
    const [q] = fs.getDocsFromServer.mock.calls[0]!;
    expect(q.constraints).toEqual([{ orderBy: ['date', 'desc'] }, { limit: 1 }]);
  });

  test('is null when the server says the register is empty', async () => {
    expect(await make().source.newestDay()).toBeNull();
  });
});

describe('the venue\'s choices', () => {
  test('are read from the server, and only known categories count', async () => {
    const { source, settings } = make();
    settings.server = { categories: { [KEY]: 'services', other: 'nonsense', n: 4 }, updatedAt: 'x' };
    expect(await source.readChoices()).toEqual({ [KEY]: 'services' });
  });

  test('are {} when the document does not exist', async () => {
    expect(await make().source.readChoices()).toEqual({});
  });

  test('offline come from the cache, and a cache that never held them is a rejection', async () => {
    const held = make({ offline: true });
    held.settings.cache = { categories: { [KEY]: 'energy' } };
    expect(await held.source.readChoices()).toEqual({ [KEY]: 'energy' });
    const none = make({ offline: true });
    none.settings.cache = 'missing';
    await expect(none.source.readChoices()).rejects.toThrow();
  });
});

describe('saving a category', () => {
  test('writes ONE leaf of the map with merge, the venue stamp and the time, nothing else', async () => {
    const { fs, source } = make();
    await source.saveCategory(KEY, 'packaging', '2026-12-13T10:00:00.000Z');
    const [ref, data, options] = fs.setDoc.mock.calls[0]!;
    expect(ref.path).toBe(`locations/${VENUE}/expense-settings/main`);
    expect(data).toEqual({ bakery: VENUE, categories: { [KEY]: 'packaging' }, updatedAt: '2026-12-13T10:00:00.000Z' });
    expect(options).toEqual({ merge: true });
  });

  test('refuses a venue id that could point anywhere else', () => {
    expect(() => createFirestoreExpensesSource(() => Promise.reject(new Error('no')), '../x')).toThrow();
  });
});

describe('the pure readers', () => {
  test('entryOf keeps the six stored fields and turns an unknown guess into other', () => {
    expect(entryOf('i', { bakery: 'b', date: '2026-01-02', supplierKey: 'k', supplierName: 'n', net: -5, guess: 'weird' })).toEqual({
      id: 'i', bakery: 'b', date: '2026-01-02', supplierKey: 'k', supplierName: 'n', net: -5, guess: 'other',
    });
    expect(entryOf('i', { date: '2026-01-02', supplierKey: 'k', supplierName: 'n', net: Number.NaN })).toBeNull();
    expect(entryOf('i', { date: '2026-13-45', supplierKey: 'k', supplierName: 'n', net: 1 })).toBeNull();
  });

  test('choicesOf reads a map of known categories and nothing else', () => {
    expect(choicesOf(null)).toEqual({});
    expect(choicesOf([1, 2])).toEqual({});
    expect(choicesOf({ a: 'other', b: 'bad' })).toEqual({ a: 'other' });
  });
});
