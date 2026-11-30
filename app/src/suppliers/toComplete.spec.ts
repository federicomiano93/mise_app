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

// ── The tree-nut family that used to have no box (30 Nov 2026) ────────────────────────────────────────────────────────────
describe('needsCompleting: a checked ingredient whose pack warned about the whole tree-nut family', () => {
  const PACK = 'Zucchero, cacao. Può contenere tracce di sesamo e FRUTTA A GUSCIO.';
  const checked = { name: 'Cocoa spread', allergensCheckedAt: '2026-11-01T10:00:00.000Z', allergens: [], mayContain: ['sesame'], packIngredients: PACK };

  test('it shows until somebody ticks the family under «traces» and confirms again', () => {
    expect(needsCompleting(checked)).toBe(true);
    expect(needsCompleting({ ...checked, mayContain: ['sesame', 'nuts-unspecified'] })).toBe(false);
  });

  test('⚠️ a nut the ingredient CONTAINS or may contain does not hide it: those are different statements', () => {
    expect(needsCompleting({ ...checked, mayContain: ['sesame', 'nuts-hazelnut'] })).toBe(true);
    expect(needsCompleting({ ...checked, allergens: ['nuts-almond'] })).toBe(true);
    expect(needsCompleting({ ...checked, allergens: ['nuts-almond'], mayContain: ['nuts-unspecified'] })).toBe(false);
  });

  test('the family stored by hand under «contains» counts as ticked in «traces»', () => {
    expect(needsCompleting({ ...checked, allergens: ['nuts-unspecified'] })).toBe(false);
  });

  test('only when the warning is in the TRACES part and names no nut there', () => {
    expect(needsCompleting({ ...checked, packIngredients: 'Zucchero, frutta a guscio, cacao.' })).toBe(false);
    expect(needsCompleting({ ...checked, packIngredients: 'Zucchero. Può contenere tracce di nocciole e frutta a guscio.' })).toBe(true);
    expect(needsCompleting({ ...checked, packIngredients: 'Zucchero. Può contenere tracce di altri frutti a guscio.' })).toBe(true);
    expect(needsCompleting({ ...checked, packIngredients: 'Zucchero. Può contenere tracce di monkey nuts.' })).toBe(false);
    expect(needsCompleting({ ...checked, packIngredients: 'Zucchero. Può contenere tracce di sesamo.' })).toBe(false);
    expect(needsCompleting({ ...checked, packIngredients: '' })).toBe(false);
    expect(needsCompleting({ ...checked, packIngredients: undefined })).toBe(false);
  });

  test('packaging and switched-off ingredients are never in it', () => {
    expect(needsCompleting({ ...checked, kind: 'packaging' })).toBe(false);
    expect(needsCompleting({ ...checked, active: false })).toBe(false);
  });
});
