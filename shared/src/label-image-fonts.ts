// label-image-fonts.ts — measuring text the way the owner's label script measures it, so Mise breaks the ingredients
// into the same lines and shrinks the title to the same size. NEW IN MISE 2.
//
// ⚠️ WHY NOT ASK THE BROWSER. The script measures with Pillow, which asks FreeType for HINTED advances — every letter a
// whole number of pixels at that size — and adds kerning in a way of its own: FreeType's kerning rounded to whole
// pixels, added by Pillow as 64ths of a pixel. A browser measures unhinted, in fractions, with its own kerning. A pixel
// or two over a 2360-pixel line is enough to send a word to the next line, and a label that breaks differently from the
// one on the owner's paper today is not «the same label».
//
// So the label's metrics are a TABLE (fixtures/label-image-metrics.json), written by the golden harness
// (algprobe/label-golden/build_fonts.py, outside the repository) from Pillow itself on the official font files the
// vendored subsets were cut from: each character's advance at each size the layout uses, and each font's kerning pairs
// in font units. The harness checked this file's kerning arithmetic against Pillow on every pair at every size; the
// spec checks it against every width the script reported for the golden corpus.

import type { LabelFont } from './label-image-layout';

// The table as stored: per font, the characters it holds (code points), the kerning pairs [first, second, units], and
// per pixel size the ascent and the advances aligned with `chars`.
export interface StoredFontMetrics {
  readonly upm: number;
  readonly chars: readonly number[];
  readonly kern: readonly (readonly [number, number, number])[];
  // `ink`, at the sizes the no-logo layout measures ink at: per character (aligned with `chars`) the left edge, the top and
  // the bottom of Pillow's own box for it alone (`getbbox(ch)`, anchor «la», in pixels from the pen and the ascender line).
  readonly sizes: Readonly<Record<string, {
    readonly ascent: number;
    readonly adv: readonly number[];
    readonly ink?: { readonly l: readonly number[]; readonly t: readonly number[]; readonly b: readonly number[] };
  }>>;
}
export interface StoredLabelMetrics {
  readonly fonts: Readonly<Record<LabelFont, StoredFontMetrics>>;
}

interface FontTable {
  readonly upm: number;
  readonly kern: ReadonlyMap<number, number>; // first * 0x110000 + second → units
  readonly sizes: ReadonlyMap<number, {
    readonly ascent: number;
    readonly adv: ReadonlyMap<number, number>;
    readonly ink: ReadonlyMap<number, { readonly left: number; readonly top: number; readonly bottom: number }> | null;
  }>;
}
export interface LabelMetrics {
  readonly fonts: Readonly<Record<LabelFont, FontTable>>;
}

const pairKey = (a: number, b: number): number => a * 0x110000 + b;

// The stored table made ready for lookups (once, when the label screen loads it).
export function loadMetrics(stored: StoredLabelMetrics): LabelMetrics {
  const font = (f: StoredFontMetrics): FontTable => ({
    upm: f.upm,
    kern: new Map(f.kern.map(([a, b, v]) => [pairKey(a, b), v])),
    sizes: new Map(Object.entries(f.sizes).map(([px, s]) => [
      Number(px),
      {
        ascent: s.ascent,
        adv: new Map(f.chars.map((cp, i) => [cp, s.adv[i] as number])),
        ink: s.ink === undefined ? null : new Map(f.chars.map((cp, i) => [cp, {
          left: (s.ink as NonNullable<typeof s.ink>).l[i] as number,
          top: (s.ink as NonNullable<typeof s.ink>).t[i] as number,
          bottom: (s.ink as NonNullable<typeof s.ink>).b[i] as number,
        }])),
      },
    ])),
  });
  return { fonts: { regular: font(stored.fonts.regular), bold: font(stored.fonts.bold), title: font(stored.fonts.title) } };
}

// FreeType's fixed-point arithmetic (FT_DivFix, FT_MulFix: on magnitudes, rounded, sign put back).
const sign = (x: number): number => (x < 0 ? -1 : 1);
const ftDivFix = (a: number, b: number): number =>
  sign(a) * sign(b) * Math.floor((Math.abs(a) * 65536 + Math.floor(Math.abs(b) / 2)) / Math.abs(b));
const ftMulFix = (a: number, b: number): number =>
  sign(a) * sign(b) * Math.floor((Math.abs(a) * Math.abs(b) + 0x8000) / 65536);

// A pair's kerning as Pillow adds it, in 64ths of a pixel: FT_Get_Kerning (FT_KERNING_DEFAULT: scaled, then rounded
// to whole pixels — FT_PIX_ROUND), whose PIXEL count Pillow adds to a 26.6 advance.
export function kernSixtyFourths(units: number, px: number, upm: number): number {
  const v = ftMulFix(units, ftDivFix(px * 64, upm));
  return Math.floor((v + 32) / 64);
}

// The width of `text`, as Pillow 12's basic layout gives it (ImageDraw.textlength), or NaN when a character has no
// advance in the table at that size (a character the font does not have — see unsupportedChars).
export function measureLikePillow(metrics: LabelMetrics, text: string, font: LabelFont, px: number): number {
  const f = metrics.fonts[font];
  const size = f.sizes.get(px);
  if (size === undefined) return Number.NaN;
  let sixtyFourths = 0;
  let prev: number | null = null;
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    const adv = size.adv.get(cp);
    if (adv === undefined) return Number.NaN;
    sixtyFourths += adv * 64;
    if (prev !== null) {
      const units = f.kern.get(pairKey(prev, cp));
      if (units !== undefined) sixtyFourths += kernSixtyFourths(units, px, f.upm);
    }
    prev = cp;
  }
  return sixtyFourths / 64;
}

// The INK of `text` as Pillow's `ImageDraw.textbbox((0, 0), text)` gives it (anchor «la»): the left edge, the top and the
// bottom of the letters, in pixels, the way the no-logo label script measures to centre the title, to put the first
// letter of every line on the margin and to fit the block of ingredients. NaN fields when a character, or the size, has no
// ink in the table (the same «cannot measure, refuse» contract as measureLikePillow).
//
// ⚠️ Pillow's box ALWAYS holds the baseline and the pen origin, so a «-» or a «'» has its bottom on the baseline and a
// letter with no overhang has its left on 0 — that is what the script uses, bearing and all, and so does this. The
// table holds the box of each character ALONE (`getbbox(ch)`); a string's box is their union at the pen positions
// (advances and kerning in 64ths, the left edge at the whole pixel under the pen). algprobe/label-golden/build_fonts.py
// checked that against Pillow's own textbbox on tens of thousands of strings and fails if one differs.
export function inkLikePillow(
  metrics: LabelMetrics, text: string, font: LabelFont, px: number,
): { readonly left: number; readonly top: number; readonly bottom: number } {
  const f = metrics.fonts[font];
  const size = f.sizes.get(px);
  const nan = { left: Number.NaN, top: Number.NaN, bottom: Number.NaN };
  if (size === undefined || size.ink === null) return nan;
  if (text === '') return { left: 0, top: 0, bottom: 0 };
  let pen64 = 0;
  let prev: number | null = null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    const box = size.ink.get(cp);
    const adv = size.adv.get(cp);
    if (box === undefined || adv === undefined) return nan;
    if (prev !== null) {
      const units = f.kern.get(pairKey(prev, cp));
      if (units !== undefined) pen64 += kernSixtyFourths(units, px, f.upm);
    }
    left = Math.min(left, box.left + Math.floor(pen64 / 64));
    top = Math.min(top, box.top);
    bottom = Math.max(bottom, box.bottom);
    pen64 += adv * 64;
    prev = cp;
  }
  return { left, top, bottom };
}

// The characters of `text` that a face cannot print at a size (no glyph in the vendored font), each listed once.
// ⚠️ A LABEL WITH ONE OF THESE IS REFUSED: the browser would draw it in another font, or as an empty box, on a
// document somebody's food wears.
export function unsupportedChars(metrics: LabelMetrics, text: string, font: LabelFont, px: number): string[] {
  const adv = metrics.fonts[font].sizes.get(px)?.adv;
  const out: string[] = [];
  for (const ch of text) {
    if (/\s/u.test(ch)) continue;
    if (adv?.get(ch.codePointAt(0) as number) === undefined && !out.includes(ch)) out.push(ch);
  }
  return out;
}

// The top of the ascender above the baseline at that size, in pixels (0 for a size not in the table).
export function ascentOf(metrics: LabelMetrics, font: LabelFont, px: number): number {
  return metrics.fonts[font].sizes.get(px)?.ascent ?? 0;
}
