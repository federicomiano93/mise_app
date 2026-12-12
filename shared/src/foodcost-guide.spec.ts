import { describe, expect, test } from 'vitest';
import { FOODCOST_GUIDE_BY_COUNTRY, foodcostGuideFor } from './foodcost-guide';
import { COUNTRIES } from './market';

describe('the food cost guide', () => {
  test('every country the app sells in has its own guide', () => {
    for (const country of COUNTRIES) expect(foodcostGuideFor(country)).toBe(FOODCOST_GUIDE_BY_COUNTRY[country]);
  });

  test('an unknown country, or none, gets the UK guide', () => {
    for (const odd of ['FR', '', null, undefined, 7, 'toString', '__proto__']) {
      expect(foodcostGuideFor(odd)).toBe(FOODCOST_GUIDE_BY_COUNTRY.GB);
    }
  });

  test('both guides have the six kinds of product, in the same order, with the same numbers', () => {
    const numbers = (country: 'IT' | 'GB') => FOODCOST_GUIDE_BY_COUNTRY[country].rows.map(r => [r.goodFrom, r.goodTo, r.over]);
    expect(FOODCOST_GUIDE_BY_COUNTRY.IT.rows).toHaveLength(6);
    expect(numbers('GB')).toEqual(numbers('IT'));
    expect(numbers('IT')).toEqual([[15, 25, 30], [20, 30, 33], [20, 30, 35], [20, 30, 35], [25, 35, 38], [30, 35, 40]]);
  });

  test('the food names are in the country\'s language', () => {
    expect(FOODCOST_GUIDE_BY_COUNTRY.IT.rows[0]?.name).toBe('Pane');
    expect(FOODCOST_GUIDE_BY_COUNTRY.GB.rows[0]?.name).toBe('Bread');
  });

  test('a range starts below where it ends, and «too high» starts at or above its end', () => {
    for (const guide of Object.values(FOODCOST_GUIDE_BY_COUNTRY)) {
      for (const r of guide.rows) {
        expect(r.goodFrom).toBeLessThan(r.goodTo);
        expect(r.over).toBeGreaterThanOrEqual(r.goodTo);
      }
    }
  });

  test('the example adds up: the cost over the price without VAT is the 30% it states', () => {
    for (const guide of Object.values(FOODCOST_GUIDE_BY_COUNTRY)) {
      const { cost, gross, vat, net, foodCostPct } = guide.example;
      expect(gross / (1 + vat / 100)).toBeCloseTo(net, 10);
      expect((cost / net) * 100).toBeCloseTo(foodCostPct, 10);
    }
    expect(FOODCOST_GUIDE_BY_COUNTRY.IT.example.vat).toBe(10);
    expect(FOODCOST_GUIDE_BY_COUNTRY.GB.example.vat).toBe(20);
  });

  test('everything is deep-frozen', () => {
    for (const guide of Object.values(FOODCOST_GUIDE_BY_COUNTRY)) {
      expect(Object.isFrozen(guide)).toBe(true);
      expect(Object.isFrozen(guide.rows)).toBe(true);
      expect(Object.isFrozen(guide.example)).toBe(true);
      for (const r of guide.rows) expect(Object.isFrozen(r)).toBe(true);
    }
  });
});
