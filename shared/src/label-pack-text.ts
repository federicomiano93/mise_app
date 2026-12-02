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
// ⚠️ Changed 1 Dec 2026: several components with NO name in front («farina di GRANO, zucchero, sale») is no longer a gap. The card's
// own name goes in front, «divina mm (farina di GRANO, zucchero, sale)», and the ingredient is reported in `notices`, which never hold
// the label: the screen shows a notice with a door to the card. The own-allergen check reads the COMPONENTS only, never the card name,
// so a name such as «Burro cake» can never stand in for «LATTE» in the list.

import { capitaliseAllergenWords, namesAllergen } from './label-text-check';
import type { LabelIngredient, RecipeLabelTables } from './recipe-label-model';

export type PackGapReason = 'no-pack' | 'brackets' | 'no-allergen';
export type PackNoticeReason = 'no-name';

export interface PackGap {
  readonly id: string;
  readonly name: string;
  readonly reason: PackGapReason;
}

export interface PackNotice {
  readonly id: string;
  readonly name: string;
  readonly reason: PackNoticeReason;
}

// A Map or a plain object, like the other shared files.
function lookup(table: unknown, id: unknown): unknown {
  if (!table || !id) return null;
  const t = table as { get?: unknown } & Record<PropertyKey, unknown>;
  if (typeof t.get === 'function') return (t.get as (id: unknown) => unknown).call(table, id) || null;
  return Object.prototype.hasOwnProperty.call(table, id as PropertyKey) ? t[id as PropertyKey] : null;
}

const LEADING_TITLE = /^(?:ingredienti|ingredients)\s*:\s*/iu;
// The sentences about traces: they live in the label's own «May contain» line, built from the ticked codes, not in the list.
const TRACE_SENTENCE = /^(?:può contenere|puó contenere|potrebbe contenere|puo['’]? contenere|contiene tracce|tracce di|prodotto in uno stabilimento|may contain)/iu;
const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

// Sentences: cut at a «.» followed by a space, or at a line break, outside every parenthesis. A line break right after a comma is the
// packaging's own wrapping, not an end: «può contenere soia,» / «latte» is one sentence.
function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === '\n' || c === '\r') && !/,\s*$/u.test(text.slice(start, i))) {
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

// A trace phrase typed after a comma («farina, sale, può contenere tracce di soia, latte, uova») is dropped like a trace sentence: the label's
// own «May contain» line is built from the ticked codes.
// ⚠️ IT RUNS TO THE END OF ITS SENTENCE, never to the next comma: what follows is more of the same list, and «latte, uova» left behind would
// print traces as INGREDIENTS (and stand in for the ingredient's own allergen). Takes ONE sentence; only top-level commas are looked at.
function cutAtTrace(sentence: string): string {
  let depth = 0;
  for (let i = 0; i < sentence.length; i++) {
    const c = sentence[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0 && TRACE_SENTENCE.test(sentence.slice(i + 1).trimStart())) return sentence.slice(0, i);
  }
  return sentence;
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
export function packPieceOf(
  packText: unknown,
): { ok: true; text: string; needsName?: true } | { ok: false; reason: PackGapReason } {
  if (typeof packText !== 'string') return { ok: false, reason: 'no-pack' };
  const typed = packText.normalize('NFC').trim().replace(LEADING_TITLE, '');
  const kept = sentencesOf(typed).filter(sentence => !TRACE_SENTENCE.test(sentence)).map(cutAtTrace);
  // A trailing comma, colon, semicolon or full stop is the typist's, never the list's; a line break inside a piece is a space.
  const joined = kept.join(' ').replace(/\s+/gu, ' ').replace(/^[\s,;:.]+|[\s,;:.]+$/gu, '');
  if (joined === '') return { ok: false, reason: 'no-pack' };
  if (unbalanced(joined)) return { ok: false, reason: 'brackets' };
  if (componentCount(joined) > 1) return { ok: true, text: lowerFirstLetter(capitaliseAllergenWords(joined)), needsName: true };
  return { ok: true, text: lowerFirstLetter(capitaliseAllergenWords(joined)) };
}

// The whole ingredients line of a label (the list buildLabel / buildLabelAnyway made), and the ingredients that could not be written
// from their pack text (`gaps`, blocking) or were written with the card's name in front (`notices`), in list order. A gap is printed by the old fallback — its name, upper-cased when it carries an allergen — so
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
    const card = lookup(tables.ingredients, item.id) as { packIngredients?: unknown } | null;
    if (card === null) return byName;
    const piece = packPieceOf(card.packIngredients);
    if (piece.ok) {
      // ⚠️ AN ALLERGEN-BEARING INGREDIENT MUST NAME ITS OWN ALLERGEN IN CAPITALS: the line check passes when ANOTHER ingredient names it,
      // and this one would print with no emphasis of its own.
      const missing = item.allergens.some(code => namesAllergen(piece.text, code) === false);
      if (missing) {
        gaps.push({ id: item.id, name: item.name, reason: 'no-allergen' });
        return byName;
      }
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
