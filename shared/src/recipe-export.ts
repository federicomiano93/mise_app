// recipe-export.ts — the PURE half of a scaled recipe as a one-page PDF or an .xlsx. No DOM, no storage, no
// library: the two files themselves are built in the app (it loads jsPDF and write-excel-file), from the
// model, the page geometry and the sheet description that are made here.
//
// TypeScript PARTIAL port of js/recipe-export.js for Mise 2. Behaviour is identical, input for input, for
// everything ported: recipe-export.spec.ts runs every test against BOTH files and compares each ported export
// with the js/ file itself. It is NOT paired in parity.spec.ts, because of what is left out.
//
// LEFT OUT: `buildPdfBlob` and `buildXlsxBlob` (they `import()` the vendored libraries, which belong to the
// app: shared/ has no runtime dependency) and the private loader that wraps a failed `import()`. And, ON PURPOSE since
// 16 Nov 2026 (the owner's decision), the PDF's «round the weights» rule `roundLabWeight` and its question `hasRoundableRows`:
// the recipe book rounds once, to a clean step (clean-step.ts), and `rowTextOf` prints what it receives.
//
// ⚠️ DIFFERS ON PURPOSE (the owner's decision, 16 Nov 2026): the PDF's first row sits lower (FIRST_ROW_GAP 88, the original's 48),
// and `pdfLayout` takes an optional `total` — a Total row closing the list, label and weight bold, set apart by space and no line. Mise 2 only:
// `printedTotalGrams`, the rows as printed added up. The original's pdfLayout is no longer compared output for output. Also Mise 2
// only: `titleFileName`, the recipe book's file name (its title, as written); and `xlsxSheet` writes NO Total row when nothing in the
// list can be weighed (pieces only), where the original writes «Total 0 g». What the
// app's loader needs from here to make the SAME error the two functions below recognise is `LIBRARY_ERROR`
// and `libraryError(cause)` (new in the port: in the original they are private to the loader).
//
// The model: { name, trays, totalG, rows } (trays and totalG name the FILE only). A row is EITHER the Calculator's { name, grams } (the
// UNROUNDED grams it holds: the PDF shows them as the card does, Math.round + « g»; the spreadsheet keeps them exact so a formula over
// them is right) OR the Recipe catalogue's
// { name, value, unit, factor }: `value` in the row's OWN unit (null = «to taste»), `unit` the text
// the screen prints after the number, `factor` the grams in one unit (0 = not weighable: pieces,
// spoons, a pinch). exportRow() turns both into the second shape, so every builder reads one.
// A row may also carry `dividerAfter: true` (a line the owner put under it): the PDF draws it, the
// spreadsheet ignores it, and exportRow() leaves it out on purpose.
//
// ⚠️ THE TWO LIBRARIES ARE LOADED ONLY WHEN A FILE IS BUILT, WITH import(), in the app. jsPDF is ~400 KB and
// write-excel-file ~70 KB; nobody opening the Calculator should pay for them.
//
// ⚠️ NO t() AND NO DOM HERE. Words arrive from the caller (the title is the recipe's own
// name; the Excel total label is passed in), so this file is plain functions a test can run.

// ── Types ─────────────────────────────────────────────────────────────────────────────────

// A row as a screen hands it over: either shape, any field possibly missing (it is read, never trusted).
export interface ExportRowInput {
  name?: unknown;
  grams?: unknown;
  value?: unknown;
  unit?: unknown;
  factor?: unknown;
  decimals?: unknown;
  text?: unknown;
  dividerAfter?: unknown;
}

// The one shape every builder reads.
export interface ExportRow {
  name: unknown;
  value: number | null;
  unit: string;
  factor: number;
  decimals: number;
  text: string | null;
}

export interface ExportModel {
  name?: unknown;
  trays?: unknown;
  totalG?: unknown;
  rows: ExportRowInput[];
}

// What `pdfLayout` is handed: the page title and, per row, the name and the weight text; and (Mise 2, 16 Nov 2026) the Total row
// that closes the list — the caller's own word and the weight text — or nothing for no Total row.
export interface PdfLayoutInput {
  title: string;
  rows: { name: string; text: string; dividerAfter?: boolean }[];
  total?: { label: string; text: string } | null;
}

// The width in points of `text` in Helvetica at `size`, bold or not.
export type Measure = (text: string, size: number, bold: boolean) => number;

export interface PdfItem {
  text: string;
  x: number;
  y: number;
  size: number;
  bold: boolean;
}

// A divider line under a row: from x1 to x2 at y, `width` points thick, drawn black.
export interface PdfLine {
  x1: number;
  x2: number;
  y: number;
  width: number;
}

export interface PdfLayout {
  items: PdfItem[];
  lines: PdfLine[];
  titleSize: number;
  fontSize: number;
  leading: number;
}

// The least of jsPDF that `pdfMeasurer` uses, so a test or the app can hand over the real document.
export interface TextMeasuringDoc {
  setFont(fontName: string, fontStyle?: string): unknown;
  setFontSize(size: number): unknown;
  getTextWidth(text: string): number;
}

// One cell of write-excel-file's data, as far as this file writes it.
export interface SheetCell {
  value?: unknown;
  type?: StringConstructor | NumberConstructor | 'Formula';
  fontWeight?: 'bold';
  format?: string;
  columnSpan?: number;
}

export interface XlsxSheetInput {
  title: string;
  name?: unknown;
  rows: ExportRowInput[];
  totalLabel: unknown;
  sheetFallback?: string;
  totalG?: unknown;
}

export interface XlsxSheet {
  data: (SheetCell | null)[][];
  options: {
    columns: { width: number }[];
    orientation: 'portrait';
    sheet: string;
  };
}

// ── Rows ──────────────────────────────────────────────────────────────────────────────────

// One row in the general shape { name, value, unit, factor }. The Calculator's { name, grams } is
// a row in grams: factor 1, unit «g».
export function exportRow(r: ExportRowInput | null | undefined): ExportRow {
  if (r && (r.unit !== undefined || r.value !== undefined)) {
    return {
      name: r.name,
      value: r.value === null || r.value === undefined ? null : (Number(r.value) || 0),
      unit: String(r.unit ?? ''),
      factor: Number(r.factor) > 0 ? Number(r.factor) : 0,
      decimals: Math.max(0, Math.min(3, Math.trunc(Number(r.decimals)) || 0)),
      text: typeof r.text === 'string' && r.text ? r.text : null,
    };
  }
  return { name: r && r.name, value: Number(r && r.grams) || 0, unit: 'g', factor: 1, decimals: 0, text: null };
}

// ── Names ─────────────────────────────────────────────────────────────────────────────────

// What the page and the spreadsheet are titled: the recipe's name exactly as the app has it.
// The trays and the total name the FILE only (exportFileName), never the title.
export function exportTitle(m: ExportModel): string {
  return String(m.name ?? '');
}

// «Pizza_x3.pdf», «Focaccia_24000g.xlsx»: safe on Windows, Android and iOS file systems.
// The suffix keeps two batch sizes of one recipe from overwriting each other.
// `fallback` is the word for a recipe with no usable name; the caller reads it from t() when it asks.
export function exportFileName(m: ExportModel, ext: string, fallback: string = 'recipe'): string {
  const base = String(m.name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80) || fallback;
  const trays = Number(m.trays) || 0;
  const suffix = trays > 0 ? `_x${trays}` : (Number(m.totalG) > 0 ? `_${String(m.totalG)}g` : '');
  return `${base}${suffix}.${ext}`;
}

// The first `max` characters of a text as a person counts them: by GRAPHEME (Intl.Segmenter), so a composite emoji — a family joined
// by zero-width joiners, a flag, a skin tone — counts as one and is never cut in half into a broken one. Where Intl.Segmenter is
// missing (a browser older than the Chrome 101 floor, an old Node), by code point: a lone emoji is still whole, a composite one may
// lose its tail but never leaves half a surrogate pair.
// ⚠️ AND NEVER MORE THAN `maxBytes` IN UTF-8: a grapheme has no length limit (a family emoji is 18 bytes, a letter under a pile of
// accents can be thousands), and Android and Linux refuse a file name over 255 bytes — or the browser shortens it by bytes, cutting a
// character in half. The text stops BEFORE the first whole character that would not fit.
function firstCharacters(text: string, max: number, maxBytes: number): string {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const pieces = typeof Segmenter === 'function'
    ? Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), part => part.segment)
    : Array.from(text);
  let out = '';
  let bytes = 0;
  for (const piece of pieces.slice(0, max)) {
    bytes += utf8Length(piece);
    if (bytes > maxBytes) break;
    out += piece;
  }
  return out;
}

// The bytes a text takes in UTF-8 (no TextEncoder in shared/: plain ES2022).
function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

// The RECIPE BOOK's file name: the recipe's own title, as a person wrote it («Torta di prova.pdf»). Mise 2 only (the owner's decision,
// 16 Nov 2026): spaces, capitals, accents and apostrophes are kept; each character a file system refuses (/ \ : * ? " < > |) becomes
// «-»; control characters (C0, DEL, C1) and the invisible direction marks and overrides (U+061C, U+200E/F, U+202A–202E, U+2066–2069)
// are STRIPPED — an override could make «gpj.exe» read «exe.jpg» in a file list (review of PR #563) — save that a tab or a line
// break (also U+0085, U+2028, U+2029) becomes a space, so two words never run together; leading dots and spaces, and trailing dots and
// spaces (Windows drops them), are trimmed; 80 characters at most, counted by grapheme, and never over 200 bytes (room for the
// extension under the 255-byte limit of a file name); `fallback` (the caller's translated word) when nothing but dashes is left.
// No batch suffix: the recipe book exports one recipe at a time. ⚠️ THE CALCULATOR KEEPS exportFileName («Pizza_x3.pdf»,
// «Focaccia_12000g.pdf»): several batches of one recipe are made there in a day, and the suffix keeps their files apart.
export function titleFileName(name: unknown, ext: string, fallback: string = 'recipe'): string {
  const clean = String(name ?? '')
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^[.\s]+/, '');
  // 80 CHARACTERS, counted as a person counts them: an emoji is one, never cut in half into a broken character; 200 bytes at most.
  const base = firstCharacters(clean, 80, 200).replace(/[.\s]+$/, '');
  // A title made only of refused characters («///») would be a file called «---»: the fallback word says more.
  return `${/^[-.\s]*$/.test(base) ? fallback : base}.${ext}`;
}

// The weight as the result card prints it (js/calc.js renderIngredients).
export const rowText = (grams: unknown): string => `${Math.round(grams as number)} g`;

// A row as the PDF prints it: «14400 g», «500 ml», «3 pz», or just the unit word for «to taste».
// ⚠️ IT PRINTS WHAT IT RECEIVES (Mise 2, the owner's decision of 16 Nov 2026): no rounding option. The recipe book hands rows already
// rounded once, to a clean step, by its scaling; the Calculator's unrounded grams print as its card shows them (Math.round).
export function rowTextOf(row: ExportRowInput | null | undefined): string {
  const r = exportRow(row);
  if (r.value === null) return r.unit;
  // The screen's own number when the caller has it («1,846» in Italian): kg and l keep decimals.
  return `${r.text ?? Math.round(r.value)} ${r.unit}`;
}

// The PDF's Total, in whole grams: the rows AS PRINTED, added up — each weighable row (a factor in grams) at the number it prints
// (the screen's own number, or the whole gram the Calculator's card shows), times its grams per unit. Pieces, spoons and «to taste»
// do not count. null when no row is weighable: the PDF then has no Total row (a list of pieces has no weight to add up).
// Mise 2 only (16 Nov 2026): the original's PDF has no Total row.
export function printedTotalGrams(rows: readonly (ExportRowInput | null | undefined)[]): number | null {
  let grams = 0;
  let weighed = false;
  for (const row of rows) {
    const r = exportRow(row);
    if (r.value === null || !(r.factor > 0)) continue;
    weighed = true;
    grams += (r.text !== null ? r.value : Math.round(r.value)) * r.factor;
  }
  return weighed ? Math.round(grams) : null;
}

// ── The PDF page ──────────────────────────────────────────────────────────────────────────

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
const TITLE_SIZE = 28;
const TITLE_MIN = 14;
const TITLE_MAX_W = 483;
const TITLE_Y = 70;
const BLOCK_W = 300;                        // the rows' block, centred on the page
const NAME_X = (PAGE_W - BLOCK_W) / 2;
const WEIGHT_RIGHT = NAME_X + BLOCK_W;
const ROW_SIZE = 20;
const ROW_LEADING = 30;
// ⚠️ 88, NOT THE ORIGINAL'S 48 (the owner's decision, 16 Nov 2026): the first row sat too close under the title. js/ keeps 48.
const FIRST_ROW_GAP = 88;    // title baseline → first row baseline
const BOTTOM_MARGIN = 60;
const LEADING_RATIO = 1.25;    // never tighter than this × the font size, until the font itself shrinks
const VERTICAL_MIN_SIZE = 6;
const HORIZONTAL_MIN_SIZE = 9;
const MIN_DOTS = 3;
const DIVIDER_AIR = 14;        // extra space a divider line adds between two rows
const DIVIDER_WIDTH = 0.75;
// The extra space above the Total at the full 30 pt leading: 65 pt from the last row. It shrinks with the leading (the owner's
// decision of 13 Dec 2026), but the Total never sits closer to the list than two groups do to each other (DIVIDER_AIR).
const TOTAL_AIR = 2.5 * DIVIDER_AIR;
const ROW_ASCENT = 0.715;      // a row's height above its baseline, as a share of its font size
const ROW_DESCENT = 0.21;      // and below it
const ELLIPSIS = '…';

// Helvetica is drawn with WinAnsi (Windows-1252): the 0x80–0x9F block holds these.
const CP1252_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

// Characters the built-in font cannot draw become «?» instead of an empty box or a wrong glyph.
export function pdfSafe(text: unknown): string {
  let out = '';
  for (const ch of String(text ?? '').replace(/\s+/g, ' ')) {
    const c = ch.codePointAt(0) as number;
    const ok = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252_EXTRA.includes(ch);
    out += ok ? ch : '?';
  }
  return out;
}

// The longest start of `text` that, followed by «…», is no wider than maxW.
function truncated(text: string, maxW: number, size: number, bold: boolean, measure: Measure): string {
  if (measure(text, size, bold) <= maxW) return text;
  let s = text;
  while (s.length > 0 && measure(s.trimEnd() + ELLIPSIS, size, bold) > maxW) s = s.slice(0, -1);
  return s.trimEnd() + ELLIPSIS;
}

// pdfLayout({ title, rows: [{ name, text, dividerAfter? }], total? }, measure) -> { items, lines, titleSize, fontSize, leading }
// `measure(text, sizePt, bold)` is the width in points. Pure: the caller decides how to measure
// (jsPDF's getTextWidth in the app and in the tests), so the geometry can be checked without a PDF.
// ⚠️ THE TOTAL ROW (Mise 2, the owner's decisions of 16 Nov and 13 Dec 2026) is one more row at the end: its label AND its weight
// bold, NO line above it, and more space than between two groups (TOTAL_AIR). A divider put under the last ingredient is not
// drawn: it would be that line. The row takes part in the fit like any other: the vertical one counts it and its space, the
// horizontal one measures its label in bold.
export function pdfLayout({ title, rows, total = null }: PdfLayoutInput, measure: Measure): PdfLayout {
  const items: PdfItem[] = [];

  // Title: centred, bold, as large as fits the column, then cut.
  let titleSize = TITLE_SIZE;
  while (titleSize > TITLE_MIN && measure(title, titleSize, true) > TITLE_MAX_W) titleSize -= 1;
  const titleText = truncated(title, TITLE_MAX_W, titleSize, true, measure);
  items.push({
    text: titleText,
    x: (PAGE_W - measure(titleText, titleSize, true)) / 2,
    y: TITLE_Y, size: titleSize, bold: true,
  });

  // Every line of the list: the ingredients, then the Total. Only the Total's label is bold.
  const all: { name: string; text: string; dividerAfter?: boolean; bold: boolean }[] = rows.map(r => ({ ...r, bold: false }));
  if (total !== null) all.push({ name: total.label, text: total.text, bold: true });
  // A line under a row that asks for it, never under the last ingredient: below it there is nothing, or the Total's own space.
  const n = all.length;
  const lineAfter = (i: number): boolean => i < rows.length - 1 && all[i]!.dividerAfter === true;
  // The Total is set apart from the row above it; alone on the page it has nothing to be set apart from.
  const totalApart = total !== null && rows.length > 0;

  // Vertical size: the whole list on ONE page. Leading shrinks first, then the font.
  const firstY = TITLE_Y + FIRST_ROW_GAP;
  const room = PAGE_H - BOTTOM_MARGIN - firstY;
  // The gaps that hold a divider's air: the lines and, at its smallest, the space above the Total.
  const breaks = all.filter((_, i) => lineAfter(i)).length + (totalApart ? 1 : 0);
  const minLeading = LEADING_RATIO * VERTICAL_MIN_SIZE;
  let air = breaks > 0 ? DIVIDER_AIR : 0;
  // The air gives way only when the rows are already at their tightest, so a long recipe stays on one page.
  if (n > 1 && breaks > 0 && (room - breaks * air) / (n - 1) < minLeading) {
    air = Math.max(0, (room - (n - 1) * minLeading) / breaks);
  }
  let leading = Math.min(ROW_LEADING, n > 1 ? (room - breaks * air) / (n - 1) : ROW_LEADING);
  let totalAir = totalApart ? air : 0;
  // The Total's space is a share of the leading, so the two shrink together; once that share is no more than a divider's air
  // (leading of 12 pt and less) the Total keeps the divider's air, worked out above.
  if (totalApart && air === DIVIDER_AIR) {
    const share = TOTAL_AIR / ROW_LEADING;
    const together = Math.min(ROW_LEADING, (room - (breaks - 1) * air) / (n - 1 + share));
    if (together * share > air) {
      leading = together;
      totalAir = together * share;
    }
  }
  const fontSize = leading < LEADING_RATIO * ROW_SIZE
    ? Math.max(VERTICAL_MIN_SIZE, Math.floor((leading / LEADING_RATIO) * 2) / 2)
    : ROW_SIZE;

  // Horizontal size: one size for ALL rows, the largest where each row still holds its name,
  // three dots and its weight between NAME_X and WEIGHT_RIGHT.
  const span = WEIGHT_RIGHT - NAME_X;
  const fits = (size: number): boolean => all.every((r) => {
    const gap = measure(' ', size, false);
    const dot = measure('.', size, false);
    return measure(r.name, size, r.bold) + gap + MIN_DOTS * dot + gap + measure(r.text, size, true) <= span;
  });
  const floor = Math.min(fontSize, HORIZONTAL_MIN_SIZE);
  let size = fontSize;
  while (size > floor && !fits(size)) size = Math.max(floor, size - 0.5);

  const gap = measure(' ', size, false);
  const dot = measure('.', size, false);
  const lines: PdfLine[] = [];
  let breaksAbove = 0;
  all.forEach((r, i) => {
    const y = firstY + i * leading + breaksAbove * air + (i === n - 1 ? totalAir : 0);
    // ⚠️ RIGHT-ALIGNED BY MEASUREMENT, character by character (pdfMeasurer), never by jsPDF's align: 'right', whose width
    // counts kerning that a Tj does not draw: every weight, of any number of digits, ends exactly at WEIGHT_RIGHT.
    const weightW = measure(r.text, size, true);
    const weightX = WEIGHT_RIGHT - weightW;
    // A name that still does not fit at the smallest size is cut, never allowed to push the weight.
    const nameRoom = span - weightW - 2 * gap - MIN_DOTS * dot;
    const name = truncated(r.name, nameRoom, size, r.bold, measure);
    const nameEnd = NAME_X + measure(name, size, r.bold);
    const dots = Math.floor((weightX - gap - (nameEnd + gap)) / dot);
    items.push({ text: name, x: NAME_X, y, size, bold: r.bold });
    if (dots > 0) {
      const dotText = '.'.repeat(dots);
      items.push({ text: dotText, x: weightX - gap - measure(dotText, size, false), y, size, bold: false });
    }
    items.push({ text: r.text, x: weightX, y, size, bold: true });
    if (lineAfter(i)) {
      // Halfway between this row's lowest point and the next row's highest.
      const lineY = y + (leading + air + ROW_DESCENT * size - ROW_ASCENT * size) / 2;
      lines.push({ x1: NAME_X, x2: WEIGHT_RIGHT, y: lineY, width: DIVIDER_WIDTH });
      breaksAbove += 1;
    }
  });

  return { items, lines, titleSize, fontSize: size, leading };
}

// ── The spreadsheet ───────────────────────────────────────────────────────────────────────

const QUOTE = String.fromCharCode(34);
const GRAMS_FORMAT = `0 ${QUOTE}g${QUOTE}`;
// The number format that shows a value with its unit; a quote in the unit text would end the format.
// ⚠️ A UNIT WITH DECIMALS (kg, l) IS «General», NEVER «0»: «0» would print 1.846 kg as «2 kg», the
// very rounding the screen stopped doing, and «0.###» leaves a bare dot after a whole number.
const unitFormat = (unit: string, decimals: number = 0): string => {
  const clean = String(unit).replace(/"/g, '').trim();
  const num = decimals > 0 ? 'General' : '0';
  return clean ? `${num} ${QUOTE}${clean}${QUOTE}` : num;
};
// ⚠️ A formula is written WITHOUT its leading «=»: the library puts the text into <f> as it is,
// and the file format has no «=» there.

// A worksheet's name: no `[]:*?/\`, 31 characters at most, never starting or ending with an
// apostrophe and never «History» (Excel keeps both for itself); otherwise the caller's fallback.
export function sheetNameOf(name: unknown, fallback: string = 'Recipe'): string {
  const clean = String(name ?? '').replace(/[\[\]:*?/\\]/g, '').trim().slice(0, 31)
    .replace(/^['’\s]+|['’\s]+$/g, '');
  return !clean || clean.toLowerCase() === 'history' ? fallback : clean;
}

// The total row's value cell, always shown as grams.
// Only weighable rows count, each converted to grams (pieces, spoons, «to taste» are left out, as
// the screen's Total leaves them out). Gram-only rows keep the plain SUM.
// ⚠️ THE TOTAL MUST EQUAL THE SCREEN'S TOTAL. With mixed units each row is rounded in its OWN unit
// on screen, so the formula's value can differ by a gram from the total printed there. When it
// would not round to `totalG`, the cell is the screen's number as a plain value instead.
// ⚠️ THE CHECK COVERS THE PLAIN SUM TOO: grams and ml rows both count 1:1, but a catalogue recipe
// that mixes them rounds each row on its own (no exact-sum step), so even a SUM can miss by a gram.
// ⚠️ NOTHING TO WEIGH, NO TOTAL ROW (Mise 2 only, review of PR #563): a list of pieces, spoons and «to taste» answers null, and the
// sheet has no Total row — never «Total 0 g», as the PDF has none (printedTotalGrams). js/ still writes the 0 (rollback copy).
function totalCell(list: ExportRow[], last: number, totalG: unknown): SheetCell | null {
  const cell: SheetCell = { fontWeight: 'bold', format: GRAMS_FORMAT };
  const terms: string[] = [];
  let computed = 0;
  list.forEach((r, i) => {
    if (r.factor > 0 && r.value !== null) {
      terms.push(r.factor === 1 ? `B${i + 3}` : `B${i + 3}*${r.factor}`);
      computed += r.value * r.factor;
    }
  });
  if (terms.length === 0) return null;
  if (Number.isFinite(Number(totalG)) && Math.round(computed) !== Number(totalG)) {
    return { ...cell, value: Number(totalG), type: Number };
  }
  const formula = list.every(r => r.factor === 1 && r.value !== null) ? `SUM(B3:B${last})` : terms.join('+');
  return { ...cell, value: formula, type: 'Formula' };
}

// xlsxSheet({ title, name, rows, totalLabel, totalG }) -> { data, options } for write-excel-file.
// The sheet's tab is called after the recipe (`name`, else the title). Weights are real numbers (exact),
// each shown with its own unit; «to taste» is text. The total is a formula the spreadsheet computes itself.
export function xlsxSheet({ title, name, rows, totalLabel, sheetFallback = 'Recipe', totalG }: XlsxSheetInput): XlsxSheet {
  const data: (SheetCell | null)[][] = [
    [{ value: title, fontWeight: 'bold', columnSpan: 2 }, null],
    [],
  ];
  const list = rows.map(exportRow);
  for (const r of list) {
    data.push([
      { value: String(r.name ?? ''), type: String },
      r.value === null
        ? { value: r.unit, type: String }
        : { value: r.value, type: Number, format: unitFormat(r.unit, r.decimals) },
    ]);
  }
  const last = list.length + 2;
  const total = totalCell(list, last, totalG);
  if (total !== null) data.push([{ value: totalLabel, type: String, fontWeight: 'bold' }, total]);
  // The first column fits the longest name, and the Total's label when there is a Total row.
  const longest = list.reduce((w, r) => Math.max(w, String(r.name ?? '').length), total === null ? 0 : String(totalLabel ?? '').length);
  const sheet = sheetNameOf(name ?? title, sheetFallback);
  return {
    data,
    options: {
      columns: [{ width: Math.min(60, Math.max(18, longest + 4)) }, { width: 12 }],
      orientation: 'portrait',
      sheet,
    },
  };
}

// ── Library failures (the loader itself lives in the app) ─────────────────────────────────

// A library that cannot be fetched (offline before the precache finished, a dropped network)
// is told apart from a bug in the build: the first is solved by connecting, the second by retrying.
// The app's loader wraps a failed import() with `libraryError`, so the two functions below know it.
export const LIBRARY_ERROR = 'export/library';

export interface LibraryError extends Error {
  code: typeof LIBRARY_ERROR;
  cause: unknown;
}

export function libraryError(cause: unknown): LibraryError {
  const err = new Error(LIBRARY_ERROR) as LibraryError;
  err.code = LIBRARY_ERROR;
  err.cause = cause;
  return err;
}

// A library that did not load while the phone is ONLINE is not a connection problem, so only an
// offline phone is told to connect. `online` is navigator.onLine.
export const exportErrorKey = (err: unknown, online: boolean = true): 'export.needsConnection' | 'export.failed' => (
  err && (err as { code?: unknown }).code === LIBRARY_ERROR && online === false ? 'export.needsConnection' : 'export.failed');

// The fixed code that goes into the error report: what failed, never the recipe or its words.
export const exportErrorCode = (err: unknown): 'library' | 'build' => (
  err && (err as { code?: unknown }).code === LIBRARY_ERROR ? 'library' : 'build');

// ⚠️ WIDTHS WITHOUT KERNING. jsPDF's getTextWidth(string) applies kerning pairs, but a Tj draws the
// string without them, so a name like «Yogurt AVVolto» is drawn up to ~4.6 pt wider than measured
// and the gap before the dots shrinks. Summing the width of each character measures what is drawn.
export function pdfMeasurer(doc: TextMeasuringDoc): Measure {
  const cache = new Map<string, number>();
  return (text, size, bold) => {
    let width = 0;
    for (const ch of String(text)) {
      const key = `${bold ? 1 : 0}|${size}|${ch}`;
      let w = cache.get(key);
      if (w === undefined) {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(size);
        w = doc.getTextWidth(ch);
        cache.set(key, w);
      }
      width += w;
    }
    return width;
  };
}

// The file names its font. Without this the library writes a default font with no <sz> and no
// name, and each spreadsheet app picks its own — while column widths are counted in characters
// of that font, so the page width the two columns take would change from app to app. Calibri 11
// is Excel's own default: 94.5 + 63 pt of columns, well inside an A4 page's 494 pt (checked in
// Excel, 14 Oct 2026).
export const XLSX_FONT = Object.freeze({ fontFamily: 'Calibri', fontSize: 11 });
