// classify.ts — reading an invoice line's description: product key, proposed type, package size.
// A port of invoice-import/classify.py, function by function. Everything here is a PROPOSAL: the owner
// overrides any of it, so a rule that is wrong costs one edited cell, not a wrong price in the database.
// Pure. The Python `\b` is written B_START / B_END (see py-compat.ts): accented letters are word characters.
//
// FULL port of js/orders/invoice-zip/classify.js: same exported names, same behaviour input for input.
// Typing only differs. ONE structural difference, invisible from outside: the seven keyword patterns
// (NOISE_RE … BEVERAGE_RE), private in the original, are in keywords.ts, so a spec can compare them with
// invoice-import/classify.py. They are still NOT exported from here, so the exports match the original's.

import { B_END, B_START, WORD, escapeRegex, roundHalfUp, stripChars } from './py-compat';
import { EXCLUDED } from './reasons';
import { stripLot } from './lot-text';
import {
  BEVERAGE_RE, COSTS_RE, DISCOUNT_RE, DRINK_FIRST_RE, FOOD_MORE_RE, FOODISH_BOX_RE, FOOD_RE, NOISE_RE, NONFOOD_FIRST_RE,
  NONFOOD_RE, NONFOOD_START_RE, NOT_GOODS_RE, PACKAGING_FIRST_RE, PACKAGING_RE, PACKAGING_START_RE, READY_RE,
} from './keywords';

// MISE 2 ONLY (not exported, so the exports stay the original's): the NONFOOD_RE words that name a tool or a cleaning good, looked at
// BEFORE PACKAGING_RE. Built from words already in NONFOOD_RE, so the keyword lists stay equal across the three files.
const TOOLS_FIRST_RE = new RegExp(
  `${B_START}padel${B_END}|pentol|palett|caraffa|detersiv|sgrassa|igienizz|candeggin|anticalcare`, 'iu');

// ── product key ───────────────────────────────────────────────────────────────

// NFD, accents stripped, lower case, `{lot/expiry}` removed, leading `*` removed, punctuation -> space,
// spaces collapsed. The key must survive the supplier changing the lot text on every delivery.
export function normaliseName(description?: unknown): string {
  // MISE 2 (13 Dec 2026): lot and expiry written in the text itself, with no braces, are taken out too (lot-text.ts).
  let s = stripLot(String(description || '').replace(/\{.*?\}/g, ' '));
  s = s.trim().replace(/^\*+/, '');
  s = s.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function productKey(supplierKey: string, articleCode: unknown, description: unknown): string {
  const code = String(articleCode || '').trim();
  if (code) return `${supplierKey}|code:${code}`;
  return `${supplierKey}|name:${normaliseName(description)}`;
}

// ── line classification ───────────────────────────────────────────────────────

// A discount that names no product cannot be shared out among the products.
export function isUnattributedDiscount(description: unknown, quantity: number | null | undefined,
  total: number | null | undefined): boolean {
  if (total === null || total === undefined || total >= 0) return false;
  if (!quantity) return true;
  return DISCOUNT_RE.test((description as string) || '');
}

// MISE 2: 'altro' (14 Nov 2026) — what is neither food nor packaging nor resale (cleaning, tools, clothing). The original
// files those lines as 'packaging'.
export type LineType = 'ingrediente' | 'packaging' | 'rivendita' | 'altro';

// ['excluded', reason] for a line that is not goods, else [type, ''].
// type is `ingrediente`, `packaging`, `rivendita` or (Mise 2) `altro`.
export function classify(description: unknown, quantity: number | null | undefined,
  total: number | null | undefined): ['excluded', string] | [LineType, ''] {
  const d = String(description || '').trim();
  const low = d.toLowerCase();
  if (!d || NOISE_RE.test(low)) return ['excluded', EXCLUDED.INFO_LINE];
  if (!quantity && !(total || 0)) return ['excluded', EXCLUDED.INFO_LINE];
  if (COSTS_RE.test(low) || NOT_GOODS_RE.test(low)) return ['excluded', EXCLUDED.COSTS];
  // MISE 2 (13 Dec 2026): not food, packaging and drinks that the food words below would otherwise claim («PIROTTINI CIOCCOLATO»,
  // «SUCCO MIRTILLO»). Same order in invoice-import/classify.py, which files the first two as packaging.
  if (NONFOOD_FIRST_RE.test(low)) return ['altro', ''];
  if (PACKAGING_FIRST_RE.test(low)) return ['packaging', ''];
  // The start-of-line words only apply when the line has no weight with a unit (a real weight means food: «SCATOLA CIOCCOLATINI KG 1»);
  // «spugna», «griglia» and «pul.» also give way to a food word, the shape words do not («SCATOLA TORTA PANNA 30X30X12» is a box).
  if (parsePack(d) === null) {
    if (NONFOOD_START_RE.test(low) && !(FOOD_RE.test(low) || FOOD_MORE_RE.test(low))) return ['altro', ''];
    if (PACKAGING_START_RE.test(low)) return ['packaging', ''];
  }
  if (DRINK_FIRST_RE.test(low)) return ['rivendita', ''];
  if (READY_RE.test(low)) return ['rivendita', ''];
  if (FOOD_RE.test(low) || FOOD_MORE_RE.test(low)) return ['ingrediente', ''];
  // MISE 2 (28 Nov 2026): tools and cleaning words win over the packaging words «alluminio» and «vasch»
  // («PADEL ALLUMINIO ANTIAD 24CM» is a pan, «DETERSIVO VASCHE» a detergent). All of them are words of NONFOOD_RE.
  if (TOOLS_FIRST_RE.test(low)) return ['altro', ''];
  if (PACKAGING_RE.test(low)) return ['packaging', ''];
  // MISE 2: the tools, clothing and cleaning words were the tail of the packaging list (keywords.ts says why they moved).
  if (NONFOOD_RE.test(low)) return ['altro', ''];
  if (BEVERAGE_RE.test(low)) return ['rivendita', ''];
  // MISE 2 (13 Dec 2026): a box size, no food word and no weight: a box, a tray, a holder («PORTA TORTA 30X30X5»).
  if (withoutBoxSize(withFractions(d)) !== withFractions(d) && !parsePack(d) && !FOODISH_BOX_RE.test(low)) return ['packaging', ''];
  return ['ingrediente', ''];
}

// ── package size from the description ────────────────────────────────────────

const NUM = '(\\d+(?:[.,]\\d+)?)';

export type PackUnit = 'g' | 'kg' | 'ml' | 'l';
export interface PackInfo { size: number; unit: PackUnit; count: number | null }

// ONE package's size, and how many packages the invoiced unit holds (null = one).
// unit: 'g' | 'kg' | 'ml' | 'l'
export function packInfo(size: number, unit: PackUnit, count: number | null = null): PackInfo {
  return { size, unit, count };
}

const f = (s: unknown): number => Number(String(s).replace(',', '.'));

// «(X12PZ)» after a size: twelve packages in the unit.
function countAfter(d: string): number | null {
  const m = new RegExp(`${B_START}X\\s*(\\d+)\\s*(?:PZ|PEZZI|NR)${B_END}`, 'u').exec(d);
  return m && Number(m[1]) > 1 ? Number(m[1]) : null;
}

// Python's str(round(a / b, 3)): «0.5», «2.0».
function fractionText(a: number, b: number): string {
  const x = Number((a / b).toFixed(3));
  return Number.isInteger(x) ? x.toFixed(1) : String(x);
}

// A bare K is a kilo only in the shape «2,5k* 4pz», as older invoices of one supplier write it: never in a code.
const BARE_K = 'K(?=\\s*\\*\\s*\\d+\\s*PZ)';
const FRACTION_RE = new RegExp(`(?<![\\d/])(\\d)\\s*/\\s*(\\d)(?=\\s*(?:(?:KG|GR|G|LT|L|ML)${B_END}|${BARE_K}))`, 'gu');
const P_KG_X = new RegExp(`${NUM}\\s*(KG|${BARE_K}|GR|G)\\.?\\s*[*X]\\s*(\\d+)(?!\\d)`, 'u');
const P_PZ_GR = new RegExp(`${B_START}PZ\\.?\\s*(\\d+)\\s*GR\\.?\\s*(\\d+)`, 'u');
const P_UNIT_FIRST = new RegExp(`(?<![A-Z])(ML|CL|LT|L|GR|G|KG)\\s*\\.?\\s*${NUM}\\s*[X×*]\\s*(\\d+)(?!\\d)`, 'u');
const P_KG_NUM_X = new RegExp(`${B_START}KG\\.?\\s*${NUM}\\s*X\\s*(\\d+)(?!\\d)`, 'u');
const P_GR_X = new RegExp(`${B_START}GR?\\.?\\s*(\\d+)\\s*X\\s*(\\d+)(?!\\d)`, 'u');
// «2000x4g»: the COUNT first, then the size of each. Grams only — in «22x50 Kg.0,500» the 22x50 is a roll in cm.
const P_COUNT_X_G = new RegExp(`(?<![\\d.,/])(\\d+)\\s*[X×]\\s*${NUM}\\s*(?:GR?|G)${B_END}`, 'u');
const P_KG = new RegExp(`${B_START}KG\\.?\\s*${NUM}|${NUM}\\s*KG${B_END}`, 'u');
const P_G_DOT = new RegExp(
  `${B_START}(?:GR?|G)\\.\\s*(\\d+)${B_END}|${B_START}GR\\s+(\\d+)${B_END}|${B_START}G\\s+(\\d{3,4})${B_END}`, 'u');
const P_G = new RegExp(`${NUM}\\s*(?:GR?|G)${B_END}`, 'u');
const P_LT = new RegExp(`${B_START}LT\\.?\\s*${NUM}|${NUM}\\s*(?:LT|L)${B_END}`, 'u');
const P_ML = new RegExp(`${B_START}ML\\.?\\s*(\\d+)|(\\d+)\\s*ML${B_END}`, 'u');
// MISE 2 (13 Dec 2026): «CL.75» (the unit first, a dot, two or three digits) is 75 cl too, as «ML 500» and «LT 1» already are.
const P_CL = new RegExp(`(\\d+)\\s*CL${B_END}|${B_START}CL\\.?\\s*(\\d{2,3})(?!\\d)`, 'u');

// «35/40gr 2Kg* 55pz»: the piece weight is written too, and 55 pieces of 35–40 g ARE the 2 kg, so the 55 counts
// pieces in one carton, not cartons (real invoice, 1 Nov 2026: read as 110 kg, a believable-looking 0.13 €/kg).
const P_PIECE_G = new RegExp(`(?<![\\d/.,])(\\d+)(?:\\s*/\\s*(\\d+))?\\s*GR?${B_END}`, 'u');
function countsPiecesInCarton(before: string, sizeKg: number, count: number): boolean {
  const m = P_PIECE_G.exec(before);
  if (!m) return false;
  const low = Number(m[1]);
  const high = m[2] ? Number(m[2]) : low;
  const grams = ((low + high) / 2) * count;
  return Math.abs(grams - sizeKg * 1000) <= sizeKg * 1000 * 0.15;
}

// "1/2KG", "1/4 KG": a fraction of a unit. Without this the "2KG" inside "1/2KG" reads as
// a 2 kg pack — four times the real half kilo (real invoice, 3 Oct 2026).
const withFractions = (description: unknown): string => String(description || '').toUpperCase()
  .replace(FRACTION_RE, (match: string, a: string, b: string) => (
    Number(b) === 0 ? match : fractionText(Number(a), Number(b))));

// «1/2X12»: a fraction of a litre, then how many — never inside a longer number («11/2», «1,1/2») or a date. «NAT.1/2X24»: a dot
// after a word is fine.
// «ACQUA NAT 1 1/2X6» is a litre and a half (15 Nov 2026): a single digit and a space may come before the fraction.
const BARE_FRACTION_X = /(?<![\d/]|\d[.,])(?:(\d)\s+)?(\d)\s*\/\s*(\d)\s*[X×*]\s*(\d+)(?!\d)/u;

// MISE 2 (15 Nov 2026): a drinks supplier writes «CL» for millilitres on the big sizes, «SUCCO … CL 200X24» is 200 ml, not two litres
// (the frozen app and classify.py read 2000 ml). On a line the beverage words name, a «CL» number above 100 is millilitres; up to 100
// it stays centilitres («CL 33» is 330 ml, «CL 100» one litre). Any other line reads CL as the original does.
const CL_IS_ML_ABOVE = 100;
function centilitresToMl(size: number, d: string): number {
  return BEVERAGE_RE.test(d) && size > CL_IS_ML_ABOVE ? size : size * 10;
}

// MISE 2 (13 Dec 2026): a BOX SIZE is not a weight. «PORTA COLOMBA MIS 20,5X30X15 G.ESEMPIO» read 15 g (the «G.» of a brand), «SCATOLA
// 33X33X5» a 5 g box. Three numbers joined by X (or two, the first with a decimal) are taken out before the size is read, unless a
// real unit sits right after them («BURRO 6X4X100G», «SO-FOR 5X 1KG») or right before them («LT 1,5X6», «CL 5 X 24»). «G.» followed by
// a letter is the start of a name, not grams. The same rule in invoice-import/classify.py (`_without_box_size`).
const BOX_NUM = '[0-9]+(?:[.,][0-9]+)?';
const BOX_RE = new RegExp(
  `(?<![0-9.,/])(${BOX_NUM})\\s*[X×]\\s*(${BOX_NUM})(?:\\s*[X×]\\s*(${BOX_NUM}))?(?![0-9]|[.,][0-9])`, 'gu');
const UNIT_AFTER_RE = new RegExp(`^\\s*(?:KG|GR|G|LT|ML|CL|L)${B_END}(?!\\.[A-Z])`, 'u');
const UNIT_BEFORE_RE = /(?:^|[^A-Z])(?:KG|GR?|LT|L|ML|CL)\.?\s*$/u;
function withoutBoxSize(d: string): string {
  return d.replace(BOX_RE, (whole: string, first: string, _second: string, third: string | undefined, offset: number) => {
    if (third === undefined && !/[.,]/u.test(first)) return whole;
    if (UNIT_AFTER_RE.test(d.slice(offset + whole.length)) || UNIT_BEFORE_RE.test(d.slice(0, offset))) return whole;
    return ' ';
  });
}

export function parsePack(description?: unknown): PackInfo | null {
  const d = withoutBoxSize(withFractions(description));

  // MISE 2 (14 Nov 2026): a drink sized by a fraction then a count, «ACQUA SABRINELLA NAT 1/2X12», «ACQUA VERA NAT.1/2X24»: half a
  // litre, twelve (twenty-four) bottles. Without it the line had no size at all, and «LT 1/2X24» read as ONE litre (the «LT 1»
  // below), twice the real bottle. First, so nothing below reads the fraction's numerator as the size. Only on a line the
  // beverage words name: elsewhere a bare «1/2» means nothing certain.
  if (BEVERAGE_RE.test(d)) {
    const bare = BARE_FRACTION_X.exec(d);
    if (bare && Number(bare[3]) > 0) {
      const count = Number(bare[4]);
      const size = Number(bare[1] || 0) + Number(fractionText(Number(bare[2]), Number(bare[3])));
      return packInfo(size, 'l', count > 1 ? count : null);
    }
  }

  // "2,5kg* 4pz", "85gr* 50pz", "2,5 KG X 4", "1kgx6", "7gx80"
  let m = P_KG_X.exec(d);
  if (m) {
    const size = f(m[1]);
    const count = Number(m[3]);
    const kilos = (m[2] as string).startsWith('K');
    if (kilos && countsPiecesInCarton(d.slice(0, m.index), size, count)) return packInfo(size, 'kg', null);
    return packInfo(size, kilos ? 'kg' : 'g', count);
  }
  // "PZ.50 GR.85": pieces first, then grams each
  m = P_PZ_GR.exec(d);
  if (m) return packInfo(Number(m[2]), 'g', Number(m[1]));
  // Unit FIRST, then size x count: "ML10X102" is 102 portions of 10 ml, "GR25X40" 40 of 25 g,
  // "KG1X10" ten of 1 kg. The unit must not be the tail of a longer word.
  m = P_UNIT_FIRST.exec(d);
  if (m) {
    const unit = m[1];
    const size = f(m[2]);
    const count = Number(m[3]);
    if (unit === 'KG') return packInfo(size, 'kg', count);
    if (unit === 'GR' || unit === 'G') return packInfo(size, 'g', count);
    if (unit === 'ML') return packInfo(size, 'ml', count);
    if (unit === 'CL') return packInfo(centilitresToMl(size, d), 'ml', count);
    return packInfo(size, 'l', count);
  }
  // "kg 2,5 x 4", "KG.2,5X4"
  m = P_KG_NUM_X.exec(d);
  if (m) return packInfo(f(m[1]), 'kg', Number(m[2]));
  // "gr.70x6" (not when "PZ" is there: that is a count in front of something else)
  m = P_GR_X.exec(d);
  if (m && !d.includes('PZ')) return packInfo(Number(m[1]), 'g', Number(m[2]));
  // "2000x4g": two thousand sachets of 4 g, 8 kg. Read as one 4 g pack the sugar cost 4,032 €/kg and was refused
  // (real invoices, 5 Nov 2026).
  m = P_COUNT_X_G.exec(d);
  if (m && Number(m[1]) > 1) return packInfo(f(m[2]), 'g', Number(m[1]));
  // "KG 25", "2,5KG"
  m = P_KG.exec(d);
  if (m) return packInfo(f(m[1] || m[2]), 'kg', countAfter(d));
  // "GR.250", "G.1000", "GR 250", "G 570" (three or four digits: «G 5» is not a weight)
  m = P_G_DOT.exec(d);
  if (m) return packInfo(Number(m[1] || m[2] || m[3]), 'g', countAfter(d));
  // "500 g", "100G"
  m = P_G.exec(d);
  if (m) return packInfo(f(m[1]), 'g', countAfter(d));
  // "LT 1", "1L", "5 LT"
  m = P_LT.exec(d);
  if (m) return packInfo(f(m[1] || m[2]), 'l');
  // "ML 500", "500 ml"
  m = P_ML.exec(d);
  if (m) return packInfo(Number(m[1] || m[2]), 'ml');
  m = P_CL.exec(d);
  if (m) return packInfo(centilitresToMl(Number(m[1] || m[2]), d), 'ml');
  return null;
}

// ⚠️ A PRODUCT COUNTED IN PIECES IS PRICED PER PIECE (his rule, 5 Nov 2026): a cornetto, a panzerotto, an arancino,
// a graffa carries its price per piece with the piece weight beside it (0.464 €/pz, 85 g), never «5.46 €/kg of
// 50 bags». Goods sold by weight stay per kilo. The description tells them apart: the count is written AS PIECES
// («85gr* 50pz», «PZ.50 GR.85», «GR.85X50P») and one piece weighs at most MAX_PIECE_G grams. A count without «pz»
// («G 100X3», «gr.60X6», «2000x4g») is packs of goods used by weight; a size in kilos («2,5kg* 4pz», «KG.2.5X4») is
// a bag, not a piece; «G 570 (X12PZ)» is a box. The carton whose pieces add up to its weight («35/40gr 2Kg* 55pz»)
// is pieces too, each the carton's weight shared out (36.4 g), so its price per kilo does not move.
// -> { count, size (grams of one piece) } or null.
export const MAX_PIECE_G = 500;
const PIECE_MARKS_RE = new RegExp(`(?<![\\d.,])(\\d+)\\s*(?:PZ|PEZZI|P)${B_END}|${B_START}PZ\\.?\\s*(\\d+)`, 'gu');
export function piecesOf(description?: unknown): { count: number; size: number } | null {
  const d = withFractions(description);
  const marked = new Set([...d.matchAll(PIECE_MARKS_RE)].map((mk) => Number(mk[1] || mk[2])).filter((n) => n > 1));
  if (!marked.size) return null;
  const info = parsePack(description);
  if (!info) return null;
  if (info.unit === 'g' && info.count !== null && marked.has(info.count) && info.size > 0 && info.size <= MAX_PIECE_G) {
    return { count: info.count, size: info.size };
  }
  if (info.unit !== 'kg' || info.count !== null) return null;
  const m = P_KG_X.exec(d);
  if (!m || !(m[2] as string).startsWith('K')) return null;
  const count = Number(m[3]);
  const size = roundHalfUp((f(m[1]) * 1000) / count, 1);
  const carton = countsPiecesInCarton(d.slice(0, m.index), f(m[1]), count);
  return carton && marked.has(count) && size > 0 && size <= MAX_PIECE_G ? { count, size } : null;
}

// f"{x:.6f}".rstrip("0").rstrip(".")
export function formatNumber(x: number): string {
  let s = x.toFixed(6);
  s = s.replace(/0+$/, '');
  return s.replace(/\.$/, '');
}

// The `weight` string the ingredient card stores: dot decimal, g/kg/ml/l.
export function formatPackSize(size: number, unit: string): string {
  return `${formatNumber(size)} ${unit}`;
}

const WEIGHT_TEXT_RE = /^\s*(\d+(?:[.,]\d+)?)\s*(kg|kgm|g|gr|grammi|l|lt|litri|litro|ml|cl)\.?\s*$/i;

// «2,5 kg», «250g», «1 l», «500 ml» typed by hand -> [2.5, 'kg'], null if unreadable.
export function parsePackText(text: unknown): [number, string] | null {
  const m = WEIGHT_TEXT_RE.exec(String(text ?? ''));
  if (!m) return null;
  let value = f(m[1]);
  let unit = (m[2] as string).toLowerCase();
  if (unit === 'kg' || unit === 'kgm') unit = 'kg';
  else if (unit === 'g' || unit === 'gr' || unit === 'grammi') unit = 'g';
  else if (unit === 'l' || unit === 'lt' || unit === 'litri' || unit === 'litro') unit = 'l';
  else if (unit === 'cl') { value *= 10; unit = 'ml'; }
  if (value <= 0) return null;
  return [value, unit];
}

// ── eggs ─────────────────────────────────────────────────────────────────────

const EGG_RE = new RegExp(`${B_START}UOV[AO]${B_END}`, 'u');

export function isEgg(description?: unknown): boolean {
  return EGG_RE.test(String(description || '').toUpperCase());
}

const EGG_TRAYS_RE = new RegExp(`${B_START}(\\d+)\\s*[X*]\\s*(\\d+)\\s*UOV[AO]${B_END}`, 'u');
const EGG_COUNT_RES = [
  new RegExp(`${B_START}DA\\s+(\\d+)\\s+UOV[AO]${B_END}`, 'u'),
  new RegExp(`${B_START}(\\d+)\\s*UOV[AO]${B_END}`, 'u'),
  new RegExp(`${B_START}X\\s*(\\d+)(?!\\d)`, 'u'),
  new RegExp(`${B_START}(\\d+)\\s*(?:PZ|PEZZI)${B_END}`, 'u'),
];

// «DA 30 UOVA», «30 UOVA», «X30», «30 PZ» -> 30; «6 X 10 UOVA» (six trays of ten) -> 60;
// null when the invoice does not say.
export function eggsPerPack(description?: unknown): number | null {
  const d = String(description || '').toUpperCase();
  let m = EGG_TRAYS_RE.exec(d);
  if (m && Number(m[1]) >= 1 && Number(m[2]) >= 1) return Number(m[1]) * Number(m[2]);
  for (const re of EGG_COUNT_RES) {
    m = re.exec(d);
    if (m && Number(m[1]) >= 1) return Number(m[1]);
  }
  return null;
}

// ── proposed card fields ─────────────────────────────────────────────────────

const PACK_WORD_SOURCES: [string, string][] = [
  [`${B_START}SACC(?:O|HI)${B_END}`, 'sacco'],
  [`${B_START}BUST[AE]${B_END}`, 'busta'],
  [`${B_START}CARTON[EI]${B_END}`, 'cartone'],
  [`${B_START}LATTA${B_END}`, 'latta'],
  [`${B_START}SECCHI[O]?${B_END}`, 'secchio'],
  [`${B_START}BOTTIGLI[AE]${B_END}`, 'bottiglia'],
  [`${B_START}VASETT[OI]${B_END}`, 'vasetto'],
  [`${B_START}BARATTOL[OI]${B_END}`, 'barattolo'],
  [`${B_START}SCATOL[AE]${B_END}`, 'scatola'],
  [`${B_START}VASCHETT[AE]${B_END}`, 'vaschetta'],
];
const PACK_WORDS: [RegExp, string][] = PACK_WORD_SOURCES.map(([pattern, word]) => [new RegExp(pattern, 'u'), word]);

export function packWord(description?: unknown): string {
  const d = String(description || '').toUpperCase();
  for (const [re, word] of PACK_WORDS) {
    if (re.test(d)) return word;
  }
  return '';
}

const N = '\\d+(?:[.,]\\d+)?';
const CLEAN_RES = [
  `${B_START}PZ\\.?\\s*\\d+\\s*GR?\\.?\\s*\\d+`,
  // «35/40gr», «4X2,5k*»: what stands in front of the size goes with it.
  `${B_START}(?:DA\\s+)?(?:\\d+\\s*[/X]\\s*)?${N}\\s*(?:(?:KG|GR|G|LT|L|ML|CL)${B_END}|K(?=\\s*\\*))\\.?(?:\\s*[*X]\\s*\\d+(?!\\d)(?:\\s*(?:PZ|NR|PEZZI)${B_END})?)?`,
  `${B_START}(?:DA\\s+)?(?:KG|GR?|LT|ML|CL)\\.?\\s*${N}(?:\\s*X\\s*${N})?(?!\\d)`,
  `${B_START}(?:DA\\s+)?\\d+\\s*(?:PZ|NR|PEZZI)${B_END}`,
  `${B_START}PZ\\.?\\s*\\d+${B_END}`,
  `${B_START}DA\\s+\\d+\\s+(?=UOV)`,
].map((pattern) => new RegExp(pattern, 'giu'));
const PACK_NOISE_RE = new RegExp(
  `${B_START}(?:SACCO|SACCHI|BUSTA|BUSTE|CARTONE|CARTONI|LATTA|SECCHIO|SECCHI|BOTTIGLIA|BOTTIGLIE`
  + `|VASETTO|VASETTI|BARATTOLO|SCATOLA|VASCHETTA|CONFEZIONE|CONF|CF|CT)${B_END}\\.?`, 'giu');
const DANGLING_RE = /(?:^|\s)(?:DA|IN|DI|CON|X)\s*$/iu;
const TRIM_CHARS = ' \t-.,;:*/';

// «Nome in fattura»: the description exactly as the supplier wrote it, with ONLY the {…} lot blocks taken away and the
// whitespace collapsed — case and everything else kept. It is how the import tells a product it already holds
// from a new one, so it must never be «cleaned» further.
// MISE 2 (13 Dec 2026): the lot and expiry text written without braces goes too (lot-text.ts), and the separators it leaves behind.
export function invoiceNameOf(description?: unknown): string {
  const text = String(description || '').replace(/\{.*?\}/g, ' ');
  const stripped = stripLot(text);
  const name = stripped.replace(/\s+/g, ' ').trim();
  return stripped === text ? name : stripChars(name, ' \t-,;:/');
}

// The proposed «Nome in Mise»: sizes, pack words, codes and lot text taken away,
// only the first letter in capitals.
export function cleanName(description?: unknown, articleCode: unknown = ''): string {
  const original = stripLot(String(description || '').replace(/\{.*?\}/g, ' ')).replace(/\s+/g, ' ').trim()
    .replace(/^\*+/, '').trim();
  let s = original;
  for (const re of CLEAN_RES) s = s.replace(re, ' ');
  // «SACCHI DA KG 25»: the pack word is a detail of the delivery. Without a size next to
  // it the word is the product itself («BUSTE PLASTICA») and must stay.
  if (s !== original) s = s.replace(PACK_NOISE_RE, ' ');
  const code = String(articleCode || '').trim();
  if (code) s = s.replace(new RegExp(`(?<!${WORD})${escapeRegex(code)}(?!${WORD})`, 'giu'), ' ');
  s = stripChars(s.replace(/\s+/g, ' ').trim(), TRIM_CHARS);
  for (;;) {
    const trimmed = stripChars(s.replace(DANGLING_RE, '').trim(), TRIM_CHARS);
    if (trimmed === s) break;
    s = trimmed;
  }
  s = (s || original).toLowerCase();
  const [first = ''] = Array.from(s);
  return first.toUpperCase() + s.slice(first.length);
}
