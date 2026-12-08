// label-pack-text.ts — the ingredients line of a recipe's label, COMPOSED FROM EACH INGREDIENT'S PACK TEXT.
// NEW IN MISE 2, not paired with a `js/` file. The owner's decision of 30 Nov 2026 («opzione A»): the label used to print each
// ingredient's `name`, an invoice-ish name such as «Burro cake 82%», which is not what the law asks the packaging to say. He types the
// list as it reads on the supplier's packaging (`ingredients/{id}.packIngredients`), and a multi-component pack as «Nome (componente,
// componente…)», e.g. «Preparato per colomba (farina di GRANO tenero, zucchero, sale). Può contenere tracce di SOIA.»
//
// ⚠️ `buildLabel` IS UNTOUCHED: it is a parity port of `js/recipe-label-model.js` and its spec compares both files. The order, the
// flattening of sub-recipes and the summing of a repeated ingredient come from its list, exactly as before; only the WORDS of each
// line are swapped for the pack text here.
//
// A pack text that cannot stand as one line item is a GAP, never guessed at: nothing typed (`no-pack`), brackets not closed
// (`brackets`), or an allergen the text does not name in capitals (`no-allergen`). The screen blocks the label on a gap and names it.
//
// ⚠️ TRACES NEVER BLOCK A LABEL (the owner, 8 Dec 2026: «me lo deve segnalare ma non bloccare»). «Può contenere frutta a guscio» is on almost
// every supplier label, often naming no nut, and a block on it stopped real labels. A trace SENTENCE is dropped from the line (the «May
// contain» line is built from the ticked codes). Traces mixed into the list where it cannot be told where they end are NOT cut or guessed at:
// the text prints as typed and the ingredient is reported as a NOTICE (`traces`). A pack text that names an allergen or a trace the card has
// not ticked is a NOTICE too (`unticked-allergens`, `unticked-traces`): the label would print without it. Notices never hold the label.
//
// ⚠️ Changed 1 Dec 2026: several components with NO name in front («farina di GRANO, zucchero, sale») is no longer a gap. The card's
// own name goes in front, «divina mm (farina di GRANO, zucchero, sale)», and the ingredient is reported in `notices`, which never hold
// the label: the screen shows a notice with a door to the card. The own-allergen check reads the COMPONENTS only, never the card name,
// so a name such as «Burro cake» can never stand in for «LATTE» in the list.

import { readPackIngredients } from './allergen-match';
import { normalizeAllergens, normalizeMayContain } from './allergen-model';
import type { AllergenCode } from './allergen-model';
import { capitaliseAllergenWords, namesAllergen } from './label-text-check';
import type { LabelIngredient, RecipeLabelTables } from './recipe-label-model';

export type PackGapReason = 'no-pack' | 'brackets' | 'no-allergen';
export type PackNoticeReason = 'no-name' | 'traces' | 'unticked-allergens' | 'unticked-traces';

export interface PackGap {
  readonly id: string;
  readonly name: string;
  readonly reason: PackGapReason;
}

export interface PackNotice {
  readonly id: string;
  readonly name: string;
  readonly reason: PackNoticeReason;
  // The allergens an `unticked-*` notice names.
  readonly codes?: readonly AllergenCode[];
}

// A Map or a plain object, like the other shared files.
function lookup(table: unknown, id: unknown): unknown {
  if (!table || !id) return null;
  const t = table as { get?: unknown } & Record<PropertyKey, unknown>;
  if (typeof t.get === 'function') return (t.get as (id: unknown) => unknown).call(table, id) || null;
  return Object.prototype.hasOwnProperty.call(table, id as PropertyKey) ? t[id as PropertyKey] : null;
}

const LEADING_TITLE = /^(?:ingredienti|ingredients)\s*:\s*/iu;
// The wording of a trace phrase. A SENTENCE that starts with it is dropped: traces live in the label's own «May contain» line, built from the
// ticked codes. The same wording anywhere else in the text is a notice (`traces`), never cut out: see packPieceOf. No lookbehind (old Safari).
const TRACE_WORDS = String.raw`(?:pu[oòó]['’]?\s+(?:\p{L}+\s+)?contenere|potrebbe\s+(?:\p{L}+\s+)?contenere|possono\s+contenere|(?:(?:contiene|possibili|eventuali)\s+){0,2}tracc(?:e|ia)|possibile\s+presenza|(?:prodott|confezionat|lavorat)[oa]\s+in\s+(?:uno?\s+)?(?:stabilimento|laboratorio)|may\s+contain)`;
// «Il prodotto può contenere…», «Questo prodotto può contenere…», «This product may contain…» are trace sentences too.
const TRACE_SENTENCE = new RegExp(`^(?:(?:(?:il|questo)\\s+prodotto(?:\\s+finito)?|this\\s+product)\\s+)?${TRACE_WORDS}`, 'iu');
// Looser than the sentence: a false match here only raises a notice.
const TRACE_ANYWHERE = new RegExp(`(?:^|[^\\p{L}])(?:${TRACE_WORDS}|stabilimento|presenza\\s+(?:\\p{L}+\\s+)?di|non\\s+si\\s+esclude)`, 'iu');
// Where the food comes from («Origine del grano: UE»): common after the traces on flour, milk and butter, and never part of them.
const ORIGIN_SENTENCE = /^(?:origine|paese)(?:\s|:)/iu;

// Does the text name any allergen, capitals or not? Lower-cased first: a word already in capitals would come back unchanged. The group names
// of a trace list («frutta a guscio», «cereali contenenti glutine») are not among the words that get capitals.
const namesAnyAllergen = (text: string): boolean => {
  const lower = text.toLowerCase();
  return capitaliseAllergenWords(lower) !== lower || /guscio|glutine|cereali|nuts|gluten/u.test(lower);
};
const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

// «Può contenere: Latte;» at the very end: a trace phrase with no `;`, no full stop and no line break inside it (trailing `;`, `.`, `:` and
// spaces allowed). Anything else after a `;` is left to the as-typed `traces` notice, never cut.
function endsWithTracePhrase(rest: string): boolean {
  const phrase = rest.trim();
  if (!TRACE_SENTENCE.test(phrase)) return false;
  return !/[;.\r\n]/u.test(phrase.replace(/[\s;.:]+$/u, ''));
}

// Sentences: cut at a «.» followed by a space, or at a line break, outside every parenthesis. Inside a trace sentence a line break after a
// comma, or before a small letter, is the packaging's own wrapping («Può contenere tracce di» / «soia»), but only when EVERY item of the next
// line names an allergen: «può contenere soia» / «sale» is a list typed one per line, and «sale» must not vanish with the traces.
function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  const wrapped = (i: number): boolean => {
    const before = text.slice(start, i).trim();
    const after = text.slice(i).trimStart();
    if (!TRACE_SENTENCE.test(before) || TRACE_SENTENCE.test(after) || !(before.endsWith(',') || /^\p{Ll}/u.test(after))) return false;
    const items = (after.split(/[\r\n]/u)[0] ?? '').split(/[,;.]|\s[eo]\s|\s[eo]$/u).filter(item => item.trim() !== '');
    return items.every(namesAnyAllergen);
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === '\n' || c === '\r')) {
      if (wrapped(i)) continue;
      out.push(text.slice(start, i));
      start = i + 1;
    } else if (c === ';' && depth === 0 && endsWithTracePhrase(text.slice(i + 1)) && text.slice(start, i).trim() !== '') {
      // «…lecitine (soia); Può contenere: Latte;» — a trace phrase after a semicolon is a sentence of its own, but ONLY when it runs to the
      // end of the text: nothing after it can then be an ingredient swallowed with the traces.
      out.push(text.slice(start, i));
      start = i + 1;
    } else if (c === '.' && depth === 0 && /\s/u.test(text[i + 1] ?? '')) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map(s => s.trim()).filter(s => s !== '');
}

// A «)» with no «(» open, or a «(» never closed: the text cannot be read as «Name (…)».
function unbalanced(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === '(') depth++;
    else if (c === ')') {
      if (depth === 0) return true;
      depth--;
    }
  }
  return depth !== 0;
}

// Top-level components: the commas outside every parenthesis, except one between two digits («70,5%»). Empty pieces do not count.
function componentCount(text: string): number {
  let depth = 0;
  let pieces = 0;
  let current = '';
  const close = (): void => {
    if (current.trim() !== '') pieces++;
    current = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    if (c === ',' && depth === 0 && !(isDigit(text[i - 1]) && isDigit(text[i + 1]))) close();
    else current += c;
  }
  close();
  return pieces;
}

// What is left once the trace sentences are gone, or `null` when it cannot be told where the traces end.
// ⚠️ NEVER GUESSED: a piece of a trace list left behind prints as an INGREDIENT, and can stand in for the ingredient's own allergen. A sentence
// AFTER a trace one is kept only when the traces clearly ended (a full stop, then no small letter: «fr. a guscio, soia» is an abbreviation)
// and it names no allergen («Conservare al fresco») or says where the food comes from («Origine del grano: UE»).
function withoutTraces(sentences: readonly string[]): string | null {
  const kept: string[] = [];
  let traces = false;
  let ended = true;
  for (const sentence of sentences) {
    if (TRACE_SENTENCE.test(sentence)) {
      traces = true;
      ended = ended && sentence.endsWith('.');
    } else {
      if (traces && !(ended && ORIGIN_SENTENCE.test(sentence)) && (!ended || /^\p{Ll}/u.test(sentence) || namesAnyAllergen(sentence))) return null;
      kept.push(sentence);
    }
  }
  return kept.join(' ');
}

// «Farina di GRANO» → «farina di GRANO»; «BURRO», «TUORLO d’UOVO» and «E300 acido» stay: the first word has two characters or more, a
// letter, and no small letter.
function lowerFirstLetter(text: string): string {
  const first = /^[\p{L}\p{N}]+/u.exec(text)?.[0] ?? '';
  if (first.length >= 2 && /\p{L}/u.test(first) && first === first.toUpperCase()) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// One ingredient's piece of the line, or why it has none. The line's own capital and full stop are NOT here (composeIngredientLine).
// `needsName`: several components and no name in front; `text` is the components only, to be wrapped in the card's name.
// `tracesInside`: traces are mixed into the list and it cannot be told where they end; `text` is then the whole text AS TYPED, never cut.
export function packPieceOf(
  packText: unknown,
// `ownText`: with `tracesInside`, the part before the first trace wording, the only part the own-allergen check may read.
): { ok: true; text: string; needsName?: true; tracesInside?: true; ownText?: string } | { ok: false; reason: PackGapReason } {
  if (typeof packText !== 'string') return { ok: false, reason: 'no-pack' };
  // Every run of spaces (the non-breaking one included) is one space BEFORE anything is matched; the line breaks stay, they end sentences.
  const typed = packText.normalize('NFC').replace(/[^\S\r\n]+/gu, ' ').trim().replace(LEADING_TITLE, '');
  const kept = withoutTraces(sentencesOf(typed));
  // A trailing comma, colon, semicolon or full stop is the typist's, never the list's; a line break inside a piece is a space.
  const joined = (kept ?? typed).replace(/\s+/gu, ' ').replace(/[\s,;:.]+$/u, '').trim();
  if (joined === '') return { ok: false, reason: 'no-pack' };
  if (unbalanced(joined)) return { ok: false, reason: 'brackets' };
  const tracesInside = kept === null || TRACE_ANYWHERE.test(joined);
  const text = lowerFirstLetter(capitaliseAllergenWords(joined));
  return {
    ok: true,
    text,
    ...(componentCount(joined) > 1 ? { needsName: true as const } : {}),
    ...(tracesInside ? { tracesInside: true as const, ownText: text.slice(0, TRACE_ANYWHERE.exec(text)?.index ?? text.length) } : {}),
  };
}

// What the pack text names that the card has NOT ticked: the label's «Contains» and «May contain» lines come from the ticks, so each of
// these would print without it. Only a warning (never a gap). `.questions` of the reading are never used: they are for the card's own screen.
export function untickedFromPack(card: { packIngredients?: unknown; allergens?: unknown; mayContain?: unknown }): { allergens: AllergenCode[]; traces: AllergenCode[] } {
  if (typeof card.packIngredients !== 'string' || card.packIngredients.trim() === '') return { allergens: [], traces: [] };
  const reading = readPackIngredients(card.packIngredients);
  const ticked = normalizeAllergens(card.allergens);
  const trace = normalizeMayContain(card.mayContain);
  return {
    allergens: normalizeAllergens(reading.allergens).filter(code => !ticked.includes(code)),
    traces: normalizeMayContain(reading.mayContain).filter(code => !ticked.includes(code) && !trace.includes(code)),
  };
}

// The whole ingredients line of a label (the list buildLabel / buildLabelAnyway made), and the ingredients that could not be written
// from their pack text (`gaps`, blocking) or only need a look (`notices`: written with the card's name in front, traces mixed into the list, an allergen or trace the card has not ticked), in list order. A gap is printed by the old fallback — its name, upper-cased when it carries an allergen — so
// the line is never shorter than the list; the screen holds the label back until the gap is closed or somebody prints anyway.
// A row with no ingredient behind it (`gap:` rows of the label built anyway, a card that is gone) is printed by its name as before and
// is not a pack gap: it is already a gap of another kind.
export function composeIngredientLine(
  label: { readonly ingredients: readonly LabelIngredient[] },
  tables: RecipeLabelTables,
): { line: string; gaps: PackGap[]; notices: PackNotice[] } {
  const gaps: PackGap[] = [];
  const notices: PackNotice[] = [];
  const pieces = label.ingredients.map(item => {
    const byName = item.emphasise ? item.name.toUpperCase() : item.name;
    if (item.id.startsWith('gap:')) return byName;
    const card = lookup(tables.ingredients, item.id) as { packIngredients?: unknown; allergens?: unknown; mayContain?: unknown } | null;
    if (card === null) return byName;
    // ⚠️ WHATEVER HAPPENS TO THE PIECE: a notice for what the pack names and the card has not ticked. Never a gap.
    const unticked = untickedFromPack(card);
    if (unticked.allergens.length > 0) notices.push({ id: item.id, name: item.name, reason: 'unticked-allergens', codes: unticked.allergens });
    if (unticked.traces.length > 0) notices.push({ id: item.id, name: item.name, reason: 'unticked-traces', codes: unticked.traces });
    const piece = packPieceOf(card.packIngredients);
    if (piece.ok) {
      // ⚠️ AN ALLERGEN-BEARING INGREDIENT MUST NAME ITS OWN ALLERGEN IN CAPITALS: the line check passes when ANOTHER ingredient names it,
      // and this one would print with no emphasis of its own.
      const missing = item.allergens.some(code => namesAllergen(piece.ownText ?? piece.text, code) === false);
      if (missing) {
        gaps.push({ id: item.id, name: item.name, reason: 'no-allergen' });
        return byName;
      }
      if (piece.tracesInside) notices.push({ id: item.id, name: item.name, reason: 'traces' });
      if (piece.needsName) {
        notices.push({ id: item.id, name: item.name, reason: 'no-name' });
        // The name is an allergen carrier too («Uova Delta»): its allergen words are capitals, or the line check would flag them.
        return `${lowerFirstLetter(capitaliseAllergenWords(item.name))} (${piece.text})`;
      }
      return piece.text;
    }
    gaps.push({ id: item.id, name: item.name, reason: piece.reason });
    return byName;
  });
  const joined = pieces.join(', ');
  return { line: joined.charAt(0).toUpperCase() + joined.slice(1), gaps, notices };
}
