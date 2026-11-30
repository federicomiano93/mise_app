// Measuring like Pillow: every width the owner's script measured for the golden corpus must come out of the font
// table to the 64th of a pixel (the table and the corpus: label-image-fonts.ts, label-image-layout.spec.ts).

import { describe, expect, test } from 'vitest';
import { ascentOf, inkLikePillow, kernSixtyFourths, measureLikePillow, unsupportedChars } from './label-image-fonts';
import type { LabelFont } from './label-image-layout';
import { labelMetrics } from './label-image-metrics';
import { golden } from './fixtures/label-image-golden';
import { nologoGolden } from './fixtures/label-image-nologo-golden';

describe('measuring like Pillow', () => {
  const m = labelMetrics();
  const all = golden.products.flatMap(p => Object.entries(p.widths));

  test('every width the script measured', () => {
    expect(all.length).toBeGreaterThan(400);
    for (const [key, width] of all) {
      const [font, px, ...rest] = key.split('|');
      expect([key, measureLikePillow(m, rest.join('|'), font as LabelFont, Number(px))]).toEqual([key, width]);
    }
  });

  test('kerning is FreeType’s rounding, added as 64ths (the pair that rounds the other way at exactly half)', () => {
    // DejaVu Sans Bold «L”»: −491 units at 73 px is −17.5015 px, FreeType gives −17 (its fixed point), never −18.
    expect(kernSixtyFourths(-491, 73, 2048)).toBe(-17);
    expect(kernSixtyFourths(-55, 56, 2048)).toBe(-1);
    expect(kernSixtyFourths(57, 73, 2048)).toBe(2);
  });

  test('a character the font does not hold is NaN, never a guess, and is named once', () => {
    expect(measureLikePillow(m, 'pane ☃', 'regular', 73)).toBeNaN();
    expect(unsupportedChars(m, 'pane ☃ e ☃ e 🍞', 'regular', 73)).toEqual(['☃', '🍞']);
    expect(unsupportedChars(m, 'farina di GRANO, più già d’AVENA — 5° € “x”', 'regular', 73)).toEqual([]);
    expect(measureLikePillow(m, 'pane', 'regular', 999)).toBeNaN();
  });

  test('the ascent Pillow anchors text by', () => {
    expect(ascentOf(m, 'regular', 73)).toBe(68);
    expect(ascentOf(m, 'title', 128)).toBeGreaterThan(100);
    expect(ascentOf(m, 'title', 1)).toBe(0);
  });

  test('the ink of every string the no-logo script boxed: left, top and bottom, exactly', () => {
    const boxes = nologoGolden.products.flatMap(p => Object.entries(p.inks));
    expect(boxes.length).toBeGreaterThan(900);
    for (const [key, box] of boxes) {
      const [font, px, ...rest] = key.split('|');
      const got = inkLikePillow(m, rest.join('|'), font as LabelFont, Number(px));
      expect([key, [got.left, got.top, got.bottom]]).toEqual([key, box]);
    }
  });

  test('Pillow’s box always holds the baseline and the origin; an empty text has none; no ink at a size is NaN', () => {
    // «-» sits above the baseline but its box reaches it; «j» hangs left of the pen; a space has only the baseline.
    expect(inkLikePillow(m, '-', 'regular', 73)).toEqual({ left: 0, top: 45, bottom: 68 });
    expect(inkLikePillow(m, 'j', 'regular', 73).left).toBe(-2);
    expect(inkLikePillow(m, ' ', 'regular', 73)).toEqual({ left: 0, top: 68, bottom: 68 });
    expect(inkLikePillow(m, '', 'regular', 73)).toEqual({ left: 0, top: 0, bottom: 0 });
    expect(inkLikePillow(m, 'A', 'regular', 74).top).toBeNaN();
    expect(inkLikePillow(m, '☃', 'regular', 73).left).toBeNaN();
  });
});
