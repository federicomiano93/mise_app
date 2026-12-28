import { describe, expect, it } from 'vitest';
import { isSummaryDay, needWeight, rangeAfter } from './summaryWords';

const RANGE = { from: '2027-03-10', to: '2027-03-12' };

describe('rangeAfter', () => {
  it('moves the other end only when the range would run backwards', () => {
    expect(rangeAfter(RANGE, 'from', '2027-03-11')).toEqual({ from: '2027-03-11', to: '2027-03-12', capped: false });
    expect(rangeAfter(RANGE, 'from', '2027-03-20')).toEqual({ from: '2027-03-20', to: '2027-03-20', capped: false });
    expect(rangeAfter(RANGE, 'to', '2027-03-01')).toEqual({ from: '2027-03-01', to: '2027-03-01', capped: false });
  });

  it('⚠️ keeps at most 31 days, both ends counted', () => {
    expect(rangeAfter(RANGE, 'to', '2027-04-09')).toEqual({ from: '2027-03-10', to: '2027-04-09', capped: false });
    expect(rangeAfter(RANGE, 'to', '2027-04-10')).toEqual({ from: '2027-03-11', to: '2027-04-10', capped: true });
    expect(rangeAfter({ from: '2027-03-01', to: '2027-03-31' }, 'from', '2027-02-28')).toEqual({ from: '2027-02-28', to: '2027-03-30', capped: true });
  });

  it('an emptied or half-typed date changes nothing', () => {
    for (const value of ['', '0002-03-10', '0202-03-10', '2027-13-45x']) {
      expect(rangeAfter(RANGE, 'from', value), value).toEqual({ ...RANGE, capped: false });
    }
    expect(isSummaryDay('2027-03-10')).toBe(true);
  });
});

describe('needWeight', () => {
  it('kilos with two decimals from 1 kg, whole grams below, a decimal under a gram', () => {
    expect(needWeight(19200, 'it-IT')).toBe('19,20 kg');
    expect(needWeight(1000, 'en-GB')).toBe('1.00 kg');
    expect(needWeight(999.7, 'it-IT')).toBe('1,00 kg');
    expect(needWeight(320.4, 'it-IT')).toBe('320 g');
    expect(needWeight(0.4, 'it-IT')).toBe('0,4 g');
  });
});
