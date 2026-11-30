import { describe, expect, test } from 'vitest';
import { needsCompleting } from './toComplete';

const declared = { allergensCheckedAt: '2026-11-01T10:00:00.000Z', allergens: [] };

describe('needsCompleting', () => {
  test('a food ingredient nobody has declared needs completing', () => {
    expect(needsCompleting({ name: 'Flour' })).toBe(true);
    expect(needsCompleting({ name: 'Flour', kind: 'ingredient' })).toBe(true);
  });

  test('a declared one does not, unless it carries a sheet reminder', () => {
    expect(needsCompleting({ name: 'Flour', ...declared })).toBe(false);
    expect(needsCompleting({ name: 'Flour', ...declared, sheetStatus: 'waiting' })).toBe(true);
    expect(needsCompleting({ name: 'Flour', ...declared, sheetStatus: 'verify' })).toBe(true);
    expect(needsCompleting({ name: 'Flour', ...declared, sheetStatus: null })).toBe(false);
  });

  test('only food: packaging, resale and other never', () => {
    for (const kind of ['packaging', 'resale', 'other']) {
      expect(needsCompleting({ name: 'x', kind })).toBe(false);
      expect(needsCompleting({ name: 'x', kind, sheetStatus: 'verify' })).toBe(false);
    }
  });

  test('only what is in use: a switched-off one never', () => {
    expect(needsCompleting({ name: 'Flour', active: false })).toBe(false);
    expect(needsCompleting({ name: 'Flour', active: false, sheetStatus: 'verify' })).toBe(false);
    expect(needsCompleting({ name: 'Flour', active: true })).toBe(true);
  });
});
