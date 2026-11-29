import { describe, expect, it } from 'vitest';
import {
  FOODCOST_PATH, historyPath, parseFoodcostPath, productPath, pricesPath, resolveFoodcostPath, settingsPath,
} from './foodcostPath';

describe('parseFoodcostPath', () => {
  it.each([
    ['', { kind: 'list' }],
    ['/', { kind: 'list' }],
    ['/settings', { kind: 'settings' }],
    ['/prices', { kind: 'prices' }],
    ['/prices/', { kind: 'prices' }],
    ['/product/abc', { kind: 'product', id: 'abc' }],
    ['/product/abc/', { kind: 'product', id: 'abc' }],
    ['/product/abc/history', { kind: 'history', id: 'abc' }],
  ])('%s → %j', (rest, expected) => {
    expect(parseFoodcostPath(rest)).toEqual(expected);
  });

  it('reads no address at all as the list', () => {
    expect(parseFoodcostPath(undefined)).toEqual({ kind: 'list' });
  });

  // A Firestore document id may hold a slash, a percent sign or a space: the segments are split
  // BEFORE they are decoded, so «a%2Fb» is one id and not two segments.
  it('splits the segments before decoding them, so an id with a slash comes back whole', () => {
    expect(parseFoodcostPath('/product/a%2Fb%20c')).toEqual({ kind: 'product', id: 'a/b c' });
    expect(parseFoodcostPath('/product/a%2Fb%20c/history')).toEqual({ kind: 'history', id: 'a/b c' });
  });

  it('does not decode an id twice', () => {
    expect(parseFoodcostPath('/product/100%2525')).toEqual({ kind: 'product', id: '100%25' });
  });

  it('leaves a product named «new» or «settings» to its own address', () => {
    expect(parseFoodcostPath('/product/new')).toEqual({ kind: 'product', id: 'new' });
    expect(parseFoodcostPath('/product/settings/history')).toEqual({ kind: 'history', id: 'settings' });
  });

  it.each([
    '/product', '/product/', '/product/a/b', '/product/a/history/more', '/product/a/other',
    '/new', '/new/', '/new/more', '/settings/more', '/prices/more', '/nonsense', '/product/%', '/product/%E0%A4%A',
  ])('%s is unknown', rest => {
    expect(parseFoodcostPath(rest)).toEqual({ kind: 'unknown' });
  });
});

describe('resolveFoodcostPath', () => {
  it('shows what it knows', () => {
    expect(resolveFoodcostPath('')).toEqual({ view: { kind: 'list' } });
    expect(resolveFoodcostPath('/product/x/history')).toEqual({ view: { kind: 'history', id: 'x' } });
    expect(resolveFoodcostPath('/settings')).toEqual({ view: { kind: 'settings' } });
  });

  it('keeps the prices sheet’s own query', () => {
    expect(resolveFoodcostPath('/prices', '?cat=a&q=b')).toEqual({ view: { kind: 'prices' } });
    expect(resolveFoodcostPath('/prices', '?cat=a&q=b&recipe=r&using=u')).toEqual({ view: { kind: 'prices' } });
  });

  // Food cost is view-only (step B2): the ways in that used to make or narrow a card all go to the list, with the query gone.
  it('sends the new product, the recipe’s entry and the narrowed list to the list', () => {
    expect(resolveFoodcostPath('/new')).toEqual({ redirect: FOODCOST_PATH });
    expect(resolveFoodcostPath('/new', '?recipe=r1')).toEqual({ redirect: FOODCOST_PATH });
    expect(resolveFoodcostPath('', '?recipe=r1')).toEqual({ redirect: FOODCOST_PATH });
    expect(resolveFoodcostPath('', '?using=r1')).toEqual({ redirect: FOODCOST_PATH });
    expect(resolveFoodcostPath('/', '?using=a&recipe=b')).toEqual({ redirect: FOODCOST_PATH });
  });

  it('drops the recipe query from a card and from its history, and keeps the card', () => {
    expect(resolveFoodcostPath('/product/p', '?recipe=r1')).toEqual({ redirect: '/food-cost/product/p' });
    expect(resolveFoodcostPath('/product/a%2Fb', '?using=r1')).toEqual({ redirect: '/food-cost/product/a%2Fb' });
    expect(resolveFoodcostPath('/product/p/history', '?using=r1')).toEqual({ redirect: '/food-cost/product/p/history' });
  });

  it('an id that cannot be a recipe’s is the plain address', () => {
    expect(resolveFoodcostPath('', '?recipe=a%2Fb')).toEqual({ view: { kind: 'list' } });
    expect(resolveFoodcostPath('', '?recipe=')).toEqual({ view: { kind: 'list' } });
    expect(resolveFoodcostPath('/settings', '?recipe=r')).toEqual({ view: { kind: 'settings' } });
  });

  it('sends anything else back to the list', () => {
    expect(resolveFoodcostPath('/nonsense')).toEqual({ redirect: FOODCOST_PATH });
    expect(resolveFoodcostPath('/product/a/b')).toEqual({ redirect: FOODCOST_PATH });
  });
});

describe('the paths', () => {
  it('are built the way they are read', () => {
    expect(FOODCOST_PATH).toBe('/food-cost');
    expect(settingsPath).toBe('/food-cost/settings');
    expect(pricesPath).toBe('/food-cost/prices');
    expect(productPath('p')).toBe('/food-cost/product/p');
    for (const id of ['abc', 'a/b c', '100%25', 'é']) {
      expect(parseFoodcostPath(productPath(id).slice(FOODCOST_PATH.length))).toEqual({ kind: 'product', id });
      expect(parseFoodcostPath(historyPath(id).slice(FOODCOST_PATH.length))).toEqual({ kind: 'history', id });
    }
  });
});
