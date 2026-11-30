// label-image-layout-nologo.ts — WHERE everything goes on the owner's product label WITHOUT a logo (the «no logo» model),
// in the pixels of the canvas it is drawn on. NEW IN MISE 2: a port of `disegna()` in the owner's no-logo label script
// (`genera_etichetta.py`, 29 Nov 2026, outside the repository) and of §3 of its specification. The «with logo» layout
// is label-image-layout.ts; both draw the same canvas, with the same fonts, raster and ZPL.
// label-image-layout-nologo.spec.ts compares this file with the script itself through the golden file its harness
// recorded (algprobe/label-golden/harness_nologo.py).
//
// THE CANVAS IS FOUR TIMES THE LABEL (640 × 480 dots → 2560 × 1920 pixels). The script thinks in dots and measures in
// canvas pixels (`/ S`); this port does the same, and every position it hands out is in canvas pixels, worked out in the
// script's own order of operations so the lines break where they break today and the numbers agree to the last digit.
//
// ⚠️ TEXT IS MEASURED TWO WAYS, BOTH HANDED IN. `Measure` is the advance width (`textlength`); `Ink` is the box of the
// LETTERS (`textbbox`: the left edge, the top and the bottom of the ink). The script centres the title, puts the first
// letter of every line on x 26 and fits the block of ingredients by the ink, not by the font's box, so equal gaps are
// really equal (label-image-fonts.ts: `measureLikePillow`, `inkLikePillow`).
//
// ⚠️⚠️ TOO LONG IS REFUSED, NEVER SHRUNK, NEVER CUT — the script's three «errors» and the cases it drew cut. The
// ingredients are printed at 18.3 px of DejaVu Sans or bigger, never smaller (an «x» 1.25 mm high, the legal minimum
// 1.2 mm): if the block does not leave 14 dots above and below, the label says so (`tooLong`). A title still too wide
// (or too tall) at 22 px, a header line wider than the label inside its margins, one word of the ingredients wider than the line, a letter the
// fonts do not hold: refused too (`tooWide`, `unmeasurable`), where the script drew them cut or cut off.
//
// ⚠️ WHAT THIS LABEL KEEPS OF MISE'S OWN, NOT THE SCRIPT'S: the BOLD words are Mise's checked words (`runsOf`), not the
// script's shorter list; the check of the typed text is `checkLabelText`; the product notes of the script are the
// owner's business data and are not here. The two header lines are the label profile's `businessName` and
// `businessAddress`, «PRODOTTO IL:» is handed in already in the venue country's language (`producedOnWord`): nothing
// about a business is written in this file.

import { runsOf } from './label-text-check';
import { CANVAS_W, S, ingredientWords } from './label-image-layout';
import type { LabelFont, LayoutElement, Measure } from './label-image-layout';

// The box of the letters of a text, in canvas pixels: the left edge, the top and the bottom, from the pen and the
// ascender line. NaN fields: a character the fonts do not hold.
export interface InkBox {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}
export type Ink = (text: string, font: LabelFont, px: number) => InkBox;

// ── The script's fixed specification («SPECIFICHE FISSE»), in dots unless it says otherwise ──────────────────────────
// The common side margins: the title, the rule, the ingredients and the date all start at x 26 and end at x 614.
export const MARGIN_LEFT = 26;
export const MARGIN_RIGHT = 614;
// The rule under the title: y 108, 2 dots thick.
export const RULE_Y = 108;
export const RULE_THICKNESS = 2;
// «PRODOTTO IL:» is drawn at this y, with the line to write the date on 14 to 16 dots under it, from x 160 to x 350.
export const PRODUCED_Y = 378;
export const DATE_LINE_X = [160, 350] as const;
export const DATE_LINE_DY = [14, 16] as const;
// The two header lines (the operator, the address), centred: y 424 and y 446. No rule above them.
export const HEADER_Y = [424, 446] as const;
// The title: from 40 px down to 32 on one line, down to 22 on two (the same size on both), the second line 1.05 sizes
// under the first, never closer than 10 dots to the top edge or to the rule.
export const TITLE_MAX = 40;
export const TITLE_MIN_ONE_LINE = 32;
export const TITLE_MIN = 22;
export const TITLE_LEADING = 1.05;
export const TITLE_MARGIN = 10;
// The ingredients: 18.3 px of DejaVu (x = 10 dots = 1.25 mm), 25 dots between lines at that size, at least 14 dots
// above and below the block.
export const BODY_SIZE = 18.3;
export const BODY_LEADING = 25;
export const BODY_MARGIN = 14;
// A short list is made to fill 55 % of its zone: the text grows 0.5 px at a time (the leading in proportion) up to 26 px,
// while spreading the lines to 1.5 × the text size is still not enough; then the leading takes up what is left.
export const FILL = 0.55;
export const BODY_STEP = 0.5;
export const BODY_MAX = 26;
export const LEADING_MAX = 1.5;
// The size of «PRODOTTO IL:» in canvas pixels (14 px × 4), and the lines of the ingredients are at most 586 dots wide.
const SMALL_BOLD = 56;
const LINE_WIDTH = (MARGIN_RIGHT - MARGIN_LEFT - 2) * S;
// The word the first line of the ingredients is measured by (the top of capitals), whatever the text really says.
const CAPITALS_WORD = 'INGREDIENTI';

export interface NoLogoLabelInput {
  // The title as typed: `|` starts a new line.
  readonly title: string;
  // The ingredients as typed, allergens in capitals.
  readonly ingredients: string;
  // The two header lines (profile `businessName`, `businessAddress`); an empty one is left out of the drawing but keeps its
  // place, as the script's fixed positions do.
  readonly header: readonly [string, string];
  // «PRODOTTO IL:» in the label's language.
  readonly producedOn: string;
}

export interface NoLogoLabelLayout {
  readonly elements: readonly LayoutElement[];
  readonly titleLines: readonly string[];
  // The title's size in px (the script's «misura_nome»), 22 to 40.
  readonly titleSize: number;
  // The ingredients' text size in px (18.3 to 25.8) and the dots between two lines, as the script reports them.
  readonly bodySize: number;
  readonly lineSpacing: number;
  readonly lines: readonly (readonly string[])[];
  // The empty space above and below the block of ingredients, in dots (never under 14).
  readonly spaceAround: number;
  // The ingredients do not leave 14 dots above and below: refuse.
  readonly tooLong: boolean;
  // Text that would be cut off or run over the edge: a header line wider than the label, a title that does not fit at 22
  // px, a single word of the ingredients wider than its 586 dots. Refuse.
  readonly tooWide: readonly ('header' | 'title' | 'word')[];
  // Something the label cannot be printed without: the ingredients (empty or only blanks) or the operator's identity (both
  // header lines empty: food-labelling law needs the operator's name and address). Refuse, never print anyway.
  readonly missing: readonly ('ingredients' | 'header')[];
  // A width or an ink that could not be measured (a character the fonts do not hold): refuse, never guess.
  readonly unmeasurable: boolean;
  // Any of the three: the label must not be printed.
  readonly refused: boolean;
}

// Python's round(x, 2) for the values the script computes (18.3 + n × 0.5): the nearest hundredth.
const round2 = (x: number): number => Math.round(x * 100) / 100;

export function layoutNoLogoLabel(input: NoLogoLabelInput, rawMeasure: Measure, rawInk: Ink): NoLogoLabelLayout {
  const elements: LayoutElement[] = [];
  let unmeasurable = false;
  const measure: Measure = (t, font, px) => {
    const w = rawMeasure(t, font, px);
    if (!Number.isFinite(w)) unmeasurable = true;
    return w;
  };
  const ink: Ink = (t, font, px) => {
    const box = rawInk(t, font, px);
    if (!Number.isFinite(box.left) || !Number.isFinite(box.top) || !Number.isFinite(box.bottom)) unmeasurable = true;
    return box;
  };
  const tooWide = new Set<'header' | 'title' | 'word'>();
  // Text pasted with its accents as separate marks (NFD) is brought to the composed form the fonts hold.
  const nfc = (t: string) => t.normalize('NFC');
  const text = (x: number, yDots: number, t: string, font: LabelFont, px: number) => {
    if (t !== '') elements.push({ kind: 'text', x, y: yDots * S, text: t, font, px });
  };
  const centred = (yDots: number, t: string, font: LabelFont, px: number) => {
    text((CANVAS_W - measure(t, font, px)) / 2, yDots, t, font, px);
  };
  const codePoints = (t: string) => Array.from(t).length;

  // ───────────── THE TITLE: between the top edge and the rule, centred on the INK both ways ─────────────
  const widthMax = MARGIN_RIGHT - MARGIN_LEFT;
  const widest = (rows: readonly string[], size: number) =>
    Math.max(...rows.map(r => measure(r, 'title', Math.round(size * S)))) / S;
  const inkHeight = (rows: readonly string[], size: number) => {
    const boxes = rows.map((r, i) => {
      const box = ink(r, 'title', Math.round(size * S));
      const y = i * size * TITLE_LEADING * S; // the script's `inchiostro(r, f, i * size * 1.05)`: y × S, added to the box
      return { top: box.top + y, bottom: box.bottom + y };
    });
    return (Math.max(...boxes.map(b => b.bottom)) - Math.min(...boxes.map(b => b.top))) / S;
  };
  const biggestTitle = (rows: readonly string[], minimum: number): number | null => {
    for (let size = TITLE_MAX; size >= minimum; size--) {
      if (widest(rows, size) <= widthMax && inkHeight(rows, size) <= RULE_Y - 2 * TITLE_MARGIN) return size;
    }
    return null;
  };

  const title = nfc(input.title);
  const words = title.replace(/\|/gu, ' ').split(/\s+/u).filter(w => w !== '');
  let titleLines: string[] = [words.join(' ')];
  let found: number | null = null;
  if (!title.includes('|')) found = biggestTitle(titleLines, TITLE_MIN_ONE_LINE);
  if (found === null) {
    if (title.includes('|')) {
      titleLines = title.split('|').map(r => r.trim());
    } else if (words.length > 1) {
      // The cut where the two lines are most alike in length (characters); the first of equals wins, as `min` does.
      let best = 1;
      let bestGap = Number.POSITIVE_INFINITY;
      for (let i = 1; i < words.length; i++) {
        const gap = Math.abs(codePoints(words.slice(0, i).join(' ')) - codePoints(words.slice(i).join(' ')));
        if (gap < bestGap) { bestGap = gap; best = i; }
      }
      titleLines = [words.slice(0, best).join(' '), words.slice(best).join(' ')];
    }
    // ⚠️ A SINGLE WORD has nowhere to be cut (the script stops with an error here): it keeps its one line, which may
    // shrink down to 22 like two lines do.
    found = biggestTitle(titleLines, TITLE_MIN);
  }
  if (found === null) tooWide.add('title');
  const size = found ?? TITLE_MIN;
  const titlePx = Math.round(size * S);
  const boxes = titleLines.map((r, i) => {
    const box = ink(r, 'title', titlePx);
    const y = i * size * TITLE_LEADING * S;
    return { top: box.top + y, bottom: box.bottom + y };
  });
  const inkTop = Math.min(...boxes.map(b => b.top)) / S;
  const inkBottom = Math.max(...boxes.map(b => b.bottom)) / S;
  const shift = (RULE_Y - (inkBottom - inkTop)) / 2 - inkTop;
  titleLines.forEach((r, i) => { centred(shift + i * size * TITLE_LEADING, r, 'title', titlePx); });
  // The rule: both corners included, as Pillow's rectangle (the dots go from x 27 to x 613 after the reduction).
  elements.push({
    kind: 'rect', x0: (MARGIN_LEFT + 1) * S, y0: RULE_Y * S, x1: MARGIN_RIGHT * S, y1: (RULE_Y + RULE_THICKNESS) * S,
  });

  // ───────────── THE INGREDIENTS: between the rule and «PRODOTTO IL:» ─────────────
  const zoneTop = RULE_Y + RULE_THICKNESS;
  const zoneBottom = PRODUCED_Y + ink(input.producedOn, 'bold', SMALL_BOLD).top / S;
  const zone = zoneBottom - zoneTop;
  const target = FILL * zone;
  const allWords = ingredientWords(nfc(input.ingredients));
  const missing: ('ingredients' | 'header')[] = [];
  if (allWords.length === 0) missing.push('ingredients');
  if (input.header.every(h => nfc(h).trim() === '')) missing.push('header');

  const lay = (bodySize: number, leading: number) => {
    const px = Math.round(bodySize * S);
    const runWidth = (t: string, bold: boolean) => measure(t, bold ? 'bold' : 'regular', px);
    const widthOf = (w: string) => runsOf(w).reduce((sum, r) => sum + runWidth(r.text, r.bold), 0);
    const space = measure(' ', 'regular', px);
    const rows: string[][] = [];
    let cur: string[] = [];
    let curW = 0;
    let wordTooWide = false;
    for (const w of allWords) {
      const ww = widthOf(w);
      if (ww > LINE_WIDTH) wordTooWide = true;
      const add = cur.length === 0 ? ww : space + ww;
      // A word wider than a whole line starts its own line, never after an empty one (the script pushed an empty one).
      if (curW + add <= LINE_WIDTH || cur.length === 0) {
        cur.push(w);
        curW += add;
      } else {
        rows.push(cur);
        cur = [w];
        curW = ww;
      }
    }
    rows.push(cur);
    // The block's ink: from the top of the capitals of the first line to the bottom of the letters of the last (g, p and
    // brackets included). ⚠️ As the script does it, the last line is measured whole in the REGULAR face and the top by the
    // word «INGREDIENTI», whatever the text says.
    const inkTop = ink(CAPITALS_WORD, 'regular', px).top / S;
    const inkBottom = allWords.length === 0 ? inkTop : ink((rows[rows.length - 1] as string[]).join(' '), 'regular', px).bottom / S;
    const height = (rows.length - 1) * leading + (inkBottom - inkTop);
    return { bodySize, px, leading, rows, space, inkTop, height, runWidth, wordTooWide };
  };

  // ⚠️ NO INGREDIENTS: nothing to lay out, and a row with no first word would break the drawing. Only the foot is drawn.
  let L = lay(BODY_SIZE, BODY_LEADING);
  if (allWords.length > 0 && L.height < target) {
    // A short list: the leading that would bring the block to the target with the lines it has now (∞ with one line).
    const needed = (b: typeof L): number => {
      const n = b.rows.length;
      return n < 2 ? Number.POSITIVE_INFINITY : (target - (b.height - (n - 1) * b.leading)) / (n - 1);
    };
    let bodySize = BODY_SIZE;
    while (needed(L) > LEADING_MAX * bodySize && round2(bodySize + BODY_STEP) <= BODY_MAX) {
      // ⚠️ GROWTH STOPS AT THE LAST SIZE WHERE EVERY WORD STILL FITS ITS LINE: a word is refused only if it does not fit even at
      // 18.3 px, never because the text was made bigger than the word allows.
      const grown = lay(round2(bodySize + BODY_STEP), BODY_LEADING * round2(bodySize + BODY_STEP) / BODY_SIZE);
      if (grown.wordTooWide) break;
      bodySize = grown.bodySize;
      L = grown;
    }
    const leading = Math.max(BODY_LEADING * bodySize / BODY_SIZE, Math.min(LEADING_MAX * bodySize, needed(L)));
    L = lay(bodySize, leading);
  }
  if (L.wordTooWide) tooWide.add('word');
  const free = zone - L.height;
  const tooLong = free < 2 * BODY_MARGIN;
  const spaceAround = Math.max(BODY_MARGIN, free / 2);
  let y = zoneTop + spaceAround - L.inkTop;
  for (const row of L.rows) {
    // The ink of the first letter starts exactly on the margin.
    const first = row[0] === undefined ? undefined : runsOf(row[0])[0];
    let x = MARGIN_LEFT * S;
    if (first !== undefined) x -= ink(first.text, first.bold ? 'bold' : 'regular', L.px).left;
    row.forEach((w, i) => {
      if (i > 0) x += L.space;
      for (const r of runsOf(w)) {
        text(x, y, r.text, r.bold ? 'bold' : 'regular', L.px);
        x += L.runWidth(r.text, r.bold);
      }
    });
    y += L.leading;
  }

  // ───────────── THE FIXED FOOT ─────────────
  const producedLeft = ink(input.producedOn, 'bold', SMALL_BOLD).left;
  text(MARGIN_LEFT * S - producedLeft, PRODUCED_Y, input.producedOn, 'bold', SMALL_BOLD);
  elements.push({
    kind: 'rect', x0: DATE_LINE_X[0] * S, y0: (PRODUCED_Y + DATE_LINE_DY[0]) * S,
    x1: DATE_LINE_X[1] * S, y1: (PRODUCED_Y + DATE_LINE_DY[1]) * S,
  });
  const bodyPx = Math.round(BODY_SIZE * S);
  for (const [i, dy] of HEADER_Y.entries()) {
    const line = nfc(input.header[i] as string).trim();
    // Inside the same side margins as the title and the body (588 dots): never clipped, and the die-cut drifts at the paper edge.
    if (measure(line, 'regular', bodyPx) > (MARGIN_RIGHT - MARGIN_LEFT) * S) tooWide.add('header');
    centred(dy, line, 'regular', bodyPx);
  }

  // A letter the fonts do not hold makes every other answer unreliable: only that is said.
  const wide = unmeasurable ? [] : [...tooWide].sort();
  const long = unmeasurable ? false : tooLong;
  return {
    elements, titleLines, titleSize: size, bodySize: L.bodySize, lineSpacing: L.leading, lines: L.rows, spaceAround,
    tooLong: long, tooWide: wide, missing, unmeasurable,
    refused: long || wide.length > 0 || missing.length > 0 || unmeasurable,
  };
}
