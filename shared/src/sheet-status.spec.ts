import { describe, expect, test } from 'vitest';
import { SHEET_STATUSES, sheetStatusOf } from './sheet-status';

describe('sheetStatusOf', () => {
  test('reads the two known values', () => {
    expect(sheetStatusOf({ sheetStatus: 'waiting' })).toBe('waiting');
    expect(sheetStatusOf({ sheetStatus: 'verify' })).toBe('verify');
    expect(SHEET_STATUSES).toEqual(['waiting', 'verify']);
  });

  test('absent, null, unknown and non-objects say nothing', () => {
    expect(sheetStatusOf({})).toBe('');
    expect(sheetStatusOf({ sheetStatus: null })).toBe('');
    expect(sheetStatusOf({ sheetStatus: 'done' })).toBe('');
    expect(sheetStatusOf({ sheetStatus: true })).toBe('');
    expect(sheetStatusOf(null)).toBe('');
    expect(sheetStatusOf('waiting')).toBe('');
  });
});
