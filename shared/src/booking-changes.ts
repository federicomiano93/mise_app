// booking-changes.ts — a customer's changes («senza cipolla, + acciughe») read back from a booking line's note (Mise 2 only, 29 Dec 2026).
//
// The booking window writes them, one piece for each change, in the words of the venue's country (app/src/bookings/bookingWords.ts,
// changeWords); a person can type the same by hand. PURE: no Firebase, no DOM, no dictionary.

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

export type Change = { readonly kind: 'without' | 'extra'; readonly name: string };

// Only what says it is a change; any other words («ben cotta») are not about an ingredient.
export function changesOf(note: string): Change[] {
  const out: Change[] = [];
  for (const part of noteParts(note)) {
    const without = /^(?:senza|without|no)\s+(.+)$/iu.exec(part);
    const extra = /^\+\s*(.+)$/u.exec(part);
    if (without?.[1] !== undefined) out.push({ kind: 'without', name: without[1].trim() });
    else if (extra?.[1] !== undefined) out.push({ kind: 'extra', name: extra[1].trim() });
  }
  return out;
}

const SMALL_WORDS: ReadonlySet<string> = new Set(['di', 'del', 'della', 'e', 'con', 'al', 'alla', 'the', 'of', 'and', 'with']);

// The words that tell one ingredient from another, without case, accents or the ending that makes a plural («cipolla» = «Cipolle»).
const wordsOf = (name: string): string[] => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u)
  .filter(word => word !== '' && !SMALL_WORDS.has(word))
  .map(word => (word.length > 3 ? word.replace(/(?:h?[aeiou]|s)$/, '') : word));

// Which of `names` a change means: the one written the same, else the ONE that starts with the same word and says more, or less
// («olive» = «Olive nere», never «Olio di oliva»). ⚠️ Two that fit are nobody: a guess would weigh the wrong ingredient. Names repeated count once.
export function ingredientMeant(name: string, names: Iterable<string>): string | null {
  const asked = wordsOf(name);
  if (asked.length === 0) return null;
  const held = new Map<string, { name: string; words: string[] }>();
  for (const one of names) {
    const words = wordsOf(one);
    const key = [...words].sort().join(' ');
    if (words.length > 0 && !held.has(key)) held.set(key, { name: one, words });
  }
  const same = held.get([...asked].sort().join(' '));
  if (same) return same.name;
  const within = (a: readonly string[], b: readonly string[]) => a[0] === b[0] && a.every(word => b.includes(word));
  const close = [...held.values()].filter(one => within(asked, one.words) || within(one.words, asked));
  return close.length === 1 ? close[0]!.name : null;
}
