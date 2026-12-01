// label-text-check.ts — the allergen check on the ingredients TEXT of an image label, and which of its words are
// printed bold. NEW IN MISE 2: a port of `controlla_allergeni` and of the bold words of the owner's label script
// (`genera_etichetta.py`, outside the repository — real business data stays there). Pinned against the script itself by
// label-text-check.spec.ts, through the golden file its harness recorded (fixtures/label-image-golden.json).
//
// ⚠️ IT DOES NOT REPLACE THE HACCP CONSULTANT, and the owner's own words say so: it stops the obvious mistakes before a
// label is printed. ERRORE stops the printing, DA VERIFICARE asks for the product sheet.
//
// THE ONLY DIFFERENCES FROM THE SCRIPT — four defects found in it on 25 Oct 2026, fixed here on purpose:
//   (a) BOLD = CHECKED. The script checks SPELTA, ALBUME, TUORLO, SIERO, CASEINA, YOGURT, MANDORLA, NOCCIOLA and
//       PISTACCHIO for capitals but does not print them bold; the law asks for both. One list now does both jobs.
//   (b) «malto» IS A WHOLE WORD. The script looks for words STARTING with «malto», so «maltodestrina» (a sugar, no
//       barley) and «maltitolo» raised a false ERRORE.
//   (c) ORZO NEXT TO THE BEER. The script accepted «birra» or «malto» whenever ORZO appeared ANYWHERE in the text — the
//       barley of another ingredient made the beer look declared. Now ORZO must be in the SAME ingredient: the piece
//       between commas, at the word's own depth, with its parentheses («birra (contiene ORZO, alcol 5°)»).
//   (d) EVERY LECITHIN NAMES ITS ORIGIN. The script accepted a bare «lecitina» whenever a «lecitina di …» stood anywhere
//       in the text; the bare one may be soy. Now each one must be followed by its own «di …».
// Text pasted with separate accent marks (NFD) is composed first, so it reads as typed.
// One addition the script has no equivalent for, because it knows nothing of the recipe: when Mise holds the recipe's
// allergens fully declared, each one must appear in CAPITALS in the text (`declared`), and so must each allergen the
// recipe may contain as a trace (`mayContain`), else ERRORE. A trace is held to the same words as an allergen: a
// generic «FRUTTA A GUSCIO» does not name the almond the supplier declared.
//
// ⚠️ WORD BOUNDARIES ARE PYTHON'S, NOT JAVASCRIPT'S. JS `\b` only knows ASCII letters: «farina di grano» would match
// but «più» would split in two, and «già» next to a word would look like a boundary. Python 3's `\b` is Unicode-aware
// (a word character is a letter, a digit or `_`), so every boundary here is written as a look-around over exactly that
// class, with the `u` flag.
//
// The lists are ITALIAN, as the script's: the text is the venue's own words in the language of its labels. A venue
// whose labels are not Italian gets no check (`available: false`) and the screen says so — never an Italian check
// pretending to read English.

import type { AllergenCode } from './allergen-model';

// A word character for Python 3's `\b`.
const W = '[\\p{L}\\p{N}_]';
const word = (body: string): string => `(?<!${W})(?:${body})(?!${W})`;
const prefix = (body: string): string => `(?<!${W})(?:${body})`;

// 1) Allergens (and their forms) that must be written in CAPITALS — the script's DA_EVIDENZIARE, in its order.
export const CHECKED_WORDS: readonly string[] = Object.freeze([
  'grano', 'frumento', 'segale', 'orzo', 'avena', 'farro', 'kamut', 'spelta',
  'uova', 'uovo', 'albume', 'tuorlo', 'latte', 'burro', 'panna', 'formaggio',
  'ricotta', 'mascarpone', 'siero', 'lattosio', 'caseina', 'yogurt',
  'mandorle', 'mandorla', 'nocciole', 'nocciola', 'noci', 'pistacchi',
  'pistacchio', 'anacardi', 'arachidi', 'sesamo', 'soia', 'senape', 'sedano',
  'lupini', 'pesce', 'crostacei', 'molluschi', 'solfiti',
]);

// …except in these phrases, which are not allergens (the script's ECCEZIONI).
export const NOT_ALLERGENS: readonly string[] = Object.freeze([
  'grano saraceno', 'burro di cacao', 'burro di karit', 'latte di cocco',
  'noci di cocco', 'noce di cocco', 'noce moscata',
]);

// (a) The words printed bold: the checked list in capitals, longest first so the longer form wins (the script's
// `sorted(ALLERGENI, key=len, reverse=True)`; both sorts are stable, so equal lengths keep the list's order).
export const BOLD_WORDS: readonly string[] = Object.freeze(
  CHECKED_WORDS.map(w => w.toUpperCase()).sort((a, b) => b.length - a.length),
);
const BOLD_SPLIT = new RegExp(`(${BOLD_WORDS.join('|')})`);
const BOLD_SET = new Set(BOLD_WORDS);

export interface TextRun {
  readonly text: string;
  readonly bold: boolean;
}

// One word of the ingredients (no spaces in it) as runs of plain and bold text, exactly as the script splits it: an
// allergen word in capitals ANYWHERE inside the word is bold («d’AVENA,» → «d’», «AVENA», «,»).
export function runsOf(token: string): TextRun[] {
  return token.split(BOLD_SPLIT).filter(p => p !== '').map(p => ({ text: p, bold: BOLD_SET.has(p) }));
}

// The capitals that satisfy a declared allergen in the cross-check. All of them are on the checked list, so every one is printed bold,
// EXCEPT the tree-nut family phrase «FRUTTA A GUSCIO» (`nuts-unspecified`): it is NOT on the checked list (that list is the owner's script,
// pinned by its golden file), so it is required in capitals but never bolded and never flagged in lower case. The walnut's family —
// pecan, Brazil, macadamia — is written «noci …» in Italian.
export const DECLARED_WORDS: Readonly<Record<AllergenCode, readonly string[]>> = Object.freeze({
  'gluten-wheat': ['GRANO', 'FRUMENTO'],
  'gluten-rye': ['SEGALE'],
  'gluten-barley': ['ORZO'],
  'gluten-oats': ['AVENA'],
  'gluten-spelt': ['FARRO', 'SPELTA'],
  'gluten-kamut': ['KAMUT'],
  'nuts-almond': ['MANDORLE', 'MANDORLA'],
  'nuts-hazelnut': ['NOCCIOLE', 'NOCCIOLA'],
  'nuts-walnut': ['NOCI'],
  'nuts-cashew': ['ANACARDI'],
  'nuts-pecan': ['NOCI'],
  'nuts-brazil': ['NOCI'],
  'nuts-pistachio': ['PISTACCHI', 'PISTACCHIO'],
  'nuts-macadamia': ['NOCI'],
  // traces only (allergen-model.ts): the family the supplier did not break down. Never in `declared`, only in `mayContain`.
  'nuts-unspecified': ['FRUTTA A GUSCIO'],
  celery: ['SEDANO'],
  crustaceans: ['CROSTACEI'],
  eggs: ['UOVA', 'UOVO', 'ALBUME', 'TUORLO'],
  fish: ['PESCE'],
  lupin: ['LUPINI'],
  milk: ['LATTE', 'BURRO', 'PANNA', 'FORMAGGIO', 'RICOTTA', 'MASCARPONE', 'SIERO', 'LATTOSIO', 'CASEINA', 'YOGURT'],
  molluscs: ['MOLLUSCHI'],
  mustard: ['SENAPE'],
  peanuts: ['ARACHIDI'],
  sesame: ['SESAMO'],
  soybeans: ['SOIA'],
  sulphites: ['SOLFITI'],
});

export type CheckIssue =
  // ERRORE: an allergen written in small letters (`word` as written).
  | { readonly kind: 'lowercase'; readonly word: string }
  // ERRORE: beer or malt without ORZO in the same ingredient.
  | { readonly kind: 'hidden'; readonly word: 'birra' | 'malto' }
  // ERRORE: a lecithin whose origin is not said.
  | { readonly kind: 'lecithin' }
  // ERRORE: Mise holds this allergen declared for the recipe and the text never says it in capitals.
  | { readonly kind: 'declared-missing'; readonly code: AllergenCode }
  // ERRORE: Mise holds this allergen as a possible TRACE of the recipe and the text never says it in capitals.
  | { readonly kind: 'trace-missing'; readonly code: AllergenCode }
  // DA VERIFICARE: wine, vermouth, vinegar, raisins… (possible SULPHITES); chocolate; margarine.
  | { readonly kind: 'sulphites' }
  | { readonly kind: 'chocolate' }
  | { readonly kind: 'margarine' };

export interface CheckResult {
  // False when the labels are not in Italian: no check was made (the screen says so).
  readonly available: boolean;
  readonly errors: readonly CheckIssue[];
  readonly warnings: readonly CheckIssue[];
}

export interface CheckOptions {
  // The language the venue's labels are printed in (market.outputLanguage).
  readonly lang: string | null;
  // The recipe's allergens when Mise holds them FULLY declared, else null (no cross-check).
  readonly declared?: readonly AllergenCode[] | null;
  // The allergens the recipe may contain as traces, under the same condition (null: no cross-check).
  readonly mayContain?: readonly AllergenCode[] | null;
}

// Lower case that keeps every index where it was (a character whose lower case is longer stays as it is), so a match
// found in it points at the same place in the text.
function lowerSameLength(text: string): string {
  const all = text.toLowerCase();
  if (all.length === text.length) return all;
  let out = '';
  for (const ch of text) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

// The ingredient a word belongs to: the piece between commas at the word's own depth of parentheses, with any
// parentheses inside it («birra (contiene ORZO, alcol 5°)»), and never crossing the parenthesis that holds it.
export function ingredientAt(text: string, index: number): string {
  let start = index;
  let depth = 0;
  for (let j = index - 1; j >= 0; j--) {
    const c = text[j];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth === 0) break;
      depth--;
    } else if (c === ',' && depth === 0) break;
    start = j;
  }
  let end = index;
  depth = 0;
  for (; end < text.length; end++) {
    const c = text[end];
    if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) break;
      depth--;
    } else if (c === ',' && depth === 0) break;
  }
  return text.slice(start, end);
}

const HIDDEN: readonly { readonly word: 'birra' | 'malto'; readonly re: RegExp }[] = [
  { word: 'birra', re: new RegExp(prefix('birra'), 'gu') },
  // (b) a whole word: «maltodestrina» and «maltitolo» are not malt.
  { word: 'malto', re: new RegExp(word('malto'), 'gu') },
];
const LECITHIN = new RegExp(prefix('lecitina'), 'gu');
// Read AT each lecithin (sticky): its own origin must follow it.
const LECITHIN_WITH_ORIGIN = new RegExp(`lecitina\\s+di\\s+${W}+`, 'yu');
// «lievito di birra» is a yeast and holds no barley (the script's ECCEZIONI_NASCOSTI).
const HIDDEN_EXCEPTION = 'lievito di birra';

export type VerifyKind = 'sulphites' | 'chocolate' | 'margarine';

const TO_VERIFY: readonly { readonly kind: VerifyKind; readonly re: RegExp; readonly unless: string | null }[] = [
  { kind: 'sulphites', re: new RegExp(`${word('vin[oi]')}|vermut|vermouth|marsala|liquore|aceto|uvetta|uva passa`, 'u'), unless: 'SOLFITI' },
  { kind: 'chocolate', re: /cioccolat/u, unless: null },
  { kind: 'margarine', re: /margarina/u, unless: null },
];

// The «DA VERIFICARE» words of a text, in the check's order: the same patterns `checkLabelText` warns with, for a screen that only
// needs to know them (the recipe's one-tap «no allergens» on a pack list). Whatever the language: they are Italian words, harmless
// in a text that has none of them.
export function verifyKindsIn(typed: string): VerifyKind[] {
  const text = typed.normalize('NFC');
  const lower = lowerSameLength(text);
  return TO_VERIFY.filter(v => v.re.test(lower) && (v.unless === null || !text.includes(v.unless))).map(v => v.kind);
}

// The check, in the script's order: small-letter allergens (list order, then where they stand), the hidden ones, then
// the three to verify, then the cross-check with the recipe.
export function checkLabelText(typed: string, options: CheckOptions): CheckResult {
  if (options.lang !== 'it') return { available: false, errors: [], warnings: [] };
  // Accents pasted as separate marks (NFD) are composed first, as the layout does, so «più» is one word either way.
  const text = typed.normalize('NFC');
  const errors: CheckIssue[] = [];
  const warnings: CheckIssue[] = [];
  const lower = lowerSameLength(text);

  for (const w of CHECKED_WORDS) {
    for (const m of text.matchAll(new RegExp(word(w), 'giu'))) {
      const found = m[0];
      if (found === found.toUpperCase()) continue;
      const at = m.index;
      if (NOT_ALLERGENS.some(e => lower.startsWith(e, at))) continue;
      errors.push({ kind: 'lowercase', word: found });
    }
  }

  // Where «lievito di birra» stands, so a beer inside it is not counted.
  const exceptions: number[] = [];
  for (let i = lower.indexOf(HIDDEN_EXCEPTION); i >= 0; i = lower.indexOf(HIDDEN_EXCEPTION, i + 1)) exceptions.push(i);
  const inException = (at: number): boolean => exceptions.some(s => at >= s && at < s + HIDDEN_EXCEPTION.length);

  for (const h of HIDDEN) {
    // (c) every occurrence needs ORZO in its own ingredient; one that lacks it is enough for the error (said once).
    const bad = [...lower.matchAll(h.re)].some(m => !inException(m.index) && !ingredientAt(text, m.index).includes('ORZO'));
    if (bad) errors.push({ kind: 'hidden', word: h.word });
  }
  // (d) every lecithin names its own origin: the script let one «lecitina di girasole» anywhere excuse a bare one,
  // which may be soy.
  const bareLecithin = [...lower.matchAll(LECITHIN)].some(m => {
    LECITHIN_WITH_ORIGIN.lastIndex = m.index;
    return !LECITHIN_WITH_ORIGIN.test(lower);
  });
  if (bareLecithin) errors.push({ kind: 'lecithin' });

  for (const kind of verifyKindsIn(text)) warnings.push({ kind });

  // A code this list does not know (older stored data) is not a word the check can look for: skipped.
  const named = (code: AllergenCode): boolean | null => {
    const words = (DECLARED_WORDS as Readonly<Record<string, readonly string[] | undefined>>)[code];
    return words === undefined ? null : words.some(w => new RegExp(word(w), 'u').test(text));
  };
  for (const code of options.declared ?? []) {
    if (named(code) === false) errors.push({ kind: 'declared-missing', code });
  }
  for (const code of options.mayContain ?? []) {
    if (named(code) === false) errors.push({ kind: 'trace-missing', code });
  }

  return { available: true, errors, warnings };
}

// The text with every allergen word written in CAPITALS, the way the check above demands and the sheet prints bold: the owner types a
// pack list as it reads on the packaging («burro», «farina di grano») and the label must carry «BURRO», «farina di GRANO». The same
// words, the same Python-style boundary and the same exceptions as `checkLabelText` («burro di cacao», «latte di cocco»… stay as they
// are), so what this makes passes that check's small-letter rule by construction. Nothing else about the text changes.
export function capitaliseAllergenWords(text: string): string {
  const lower = lowerSameLength(text);
  const found: { readonly at: number; readonly length: number }[] = [];
  for (const w of CHECKED_WORDS) {
    for (const m of text.matchAll(new RegExp(word(w), 'giu'))) {
      if (m[0] === m[0].toUpperCase()) continue;
      if (NOT_ALLERGENS.some(e => lower.startsWith(e, m.index))) continue;
      found.push({ at: m.index, length: m[0].length });
    }
  }
  let out = text;
  for (const { at, length } of found.sort((a, b) => b.at - a.at)) {
    out = out.slice(0, at) + out.slice(at, at + length).toUpperCase() + out.slice(at + length);
  }
  return out;
}

// Does the text say this allergen in CAPITALS, by one of the words the cross-check accepts for it (`DECLARED_WORDS`)? `null` when the code
// has no words (older stored data): nothing to look for. The same whole-word boundary as `checkLabelText`'s cross-check.
export function namesAllergen(text: string, code: AllergenCode): boolean | null {
  const words = (DECLARED_WORDS as Readonly<Record<string, readonly string[] | undefined>>)[code];
  return words === undefined ? null : words.some(w => new RegExp(word(w), 'u').test(text));
}
