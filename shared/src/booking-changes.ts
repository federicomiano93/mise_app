// booking-changes.ts — a customer's changes («senza cipolla, + acciughe») read back from a booking line's note (Mise 2 only, 29 Dec 2026).
//
// The booking window writes them, one piece for each change, in the words of the venue's country (app/src/bookings/bookingWords.ts,
// changeWords); a person can type the same by hand. PURE: no Firebase, no DOM, no dictionary.

import { foldName } from './price-list';

// A line's note in its pieces, each on its own: «senza cipolla, + provola» → «senza cipolla», «+ provola». ⚠️ A comma between two
// digits is a decimal one («+ 0,5 kg ricotta») and does not split.
// ⚠️ SPLIT BY HAND, NOT BY A REGEX LOOKBEHIND: an older iPad (Safari before 16.4) cannot even parse `(?<!…)`, and one such regex
// stops the whole bundle from loading. A comma splits unless a digit stands on BOTH sides of it.
export function noteParts(note: string): string[] {
  const isDigit = (char: string | undefined): boolean => char !== undefined && char >= '0' && char <= '9';
  const parts: string[] = [];
  let start = 0;
  for (let at = 0; at < note.length; at += 1) {
    if (note[at] !== ',' || (isDigit(note[at - 1]) && isDigit(note[at + 1]))) continue;
    parts.push(note.slice(start, at));
    start = at + 1;
  }
  parts.push(note.slice(start));
  return parts.map(part => part.trim()).filter(part => part !== '');
}

// `other`: words that ask for more, less or none of something in a way this file does not work out («poca cipolla», «1 senza olive»).
export type Change = { readonly kind: 'without' | 'extra' | 'other'; readonly name: string };

// ⚠️ Word by word, never a lookbehind (see noteParts).
const CHANGE_WORD = /^(?:senza|poc[aoh]|poch[ie]|più|piu|meno|metà|doppi[aoe]?|aggiun\p{L}+|togli\p{L}*|without|no|less|more|extra|half|double|add|remove)$/iu;
const soundsLikeChange = (part: string): boolean => part.split(/[^\p{L}]+/u).some(word => CHANGE_WORD.test(word));

// ⚠️ WHAT SOUNDS LIKE A CHANGE AND IS NOT UNDERSTOOD COMES BACK AS `other`, never dropped: the summary says it, and somebody works it out.
// Words that are no change («ben cotta») are left out: a note may hold a name, which the summary never shows.
export function changesOf(note: string): Change[] {
  const out: Change[] = [];
  // «senza cipolla + acciughe», the comma forgotten, is still two changes.
  for (const part of noteParts(note).flatMap(one => one.split(/[;\n]+|(?=\+)/)).map(one => one.trim())) {
    const without = /^(?:senza|without|no)\s+(.+)$/iu.exec(part);
    const extra = /^\+\s*(.+)$/u.exec(part);
    if (without?.[1] !== undefined) out.push({ kind: 'without', name: without[1].trim() });
    else if (extra?.[1] !== undefined) out.push({ kind: 'extra', name: extra[1].trim() });
    else if (soundsLikeChange(part)) out.push({ kind: 'other', name: part });
  }
  return out;
}

const SMALL_WORDS: ReadonlySet<string> = new Set(['di', 'del', 'della', 'e', 'con', 'al', 'alla', 'the', 'of', 'and', 'with']);

// The words that tell one ingredient from another, without case, accents or the ending that makes a plural («cipolla» = «Cipolle»).
const wordsOf = (name: string): string[] => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u)
  .filter(word => word !== '' && !SMALL_WORDS.has(word))
  .map(word => (word.length > 3 ? word.replace(/(?:h?[aeiou]|s)$/, '') : word));

const keyOf = (name: string): string => [...wordsOf(name)].sort().join(' ');

// The same ingredient, written in the singular or the plural, its words in any order.
export const sameIngredient = (a: string, b: string): boolean => keyOf(a) !== '' && keyOf(a) === keyOf(b);

// Which of `names` a change means: the ones written the same (all of them: «Cipolla» and «Cipolle» of two recipes are one thing), else the
// ONE that starts with the same word and says MORE («olive» = «Olive nere», never «Olio di oliva»). None: an empty list.
// ⚠️ NEVER A GUESS, a wrong one weighs the wrong thing. Two that fit are nobody; and a change that says more than the ingredient («cipolla e
// olive», «farina di mandorle» with only «Farina») is not it.
export function ingredientMeant(name: string, names: Iterable<string>): string[] {
  const all = [...new Set(names)];
  const same = all.filter(one => sameIngredient(name, one));
  if (same.length > 0) return same;
  const asked = wordsOf(name);
  if (asked.length === 0) return [];
  const close = all.filter(one => {
    const words = wordsOf(one);
    return words[0] === asked[0] && asked.every(word => words.includes(word));
  });
  return new Set(close.map(keyOf)).size === 1 ? close : [];
}

// Of the venue's extras, the one a change means: the very name first («Mele» beside «Mela»), else as above when it is one only.
export function extraMeant<T extends { readonly name: string }>(name: string, extras: readonly T[]): T | null {
  const exact = extras.find(one => foldName(one.name) === foldName(name));
  if (exact) return exact;
  const meant = ingredientMeant(name, extras.map(one => one.name));
  return meant.length === 1 ? extras.find(one => one.name === meant[0]) ?? null : null;
}
