// loose-pack.ts — MISE 2 ONLY (13 Dec 2026): the weights the description of a food line gives only in loose, unreliable spellings.
// parsePack (classify.ts) reads the spellings that are certain. These are READINGS, not facts: «PROVOLA 250» might be 250 g, and
// might be a code. A price worked out from one is therefore always marked `doubt: 'weight'`, and the import screen shows it as
// «Da controllare» before anything is written (invoice-import-model.ts, checkOf). Used by build-import.ts only with `everyKind`,
// and only for food invoiced by the piece whose weight parsePack could not read. Pure, no import from the rollback copy.
//
// Every spelling is a pattern a real invoice once showed; the examples in the comments are INVENTED.

import { B_END } from './py-compat';
import { packInfo } from './classify';
import { stripLot } from './lot-text';
import type { PackInfo } from './classify';

export interface LooseReading {
  // The size read, or null when only the doubt is raised (the line already has a size from parsePack, but its spelling conflicts).
  pack: PackInfo | null;
}

const NUM = '[0-9]+(?:[.,][0-9]+)?';
const toNumber = (text: string): number => Number(text.replace(',', '.'));

// «4X2.5» (a carton of four, 2.5 kg each): a DECIMAL is required (a whole «4X2» says nothing), and a length unit after it («4X2.5CM»,
// «MM») makes it a size of the thing, not a weight.
const COUNT_X_KG = new RegExp(`(?<![0-9.,/])([0-9]+)\\s*[X×]\\s*([0-9]+[.,][0-9]+)(?![0-9])(?!\\s*(?:CM|MM|MT|M)${B_END})`, 'u');
// «G850», «G 850» is already read by parsePack; the glued spelling is not. Whole token only.
const G_GLUED = new RegExp('(?<![A-Z0-9])G([0-9]{2,4})(?![0-9A-Z])', 'u');
// «L1», «L1.5»: litres, glued.
const L_GLUED = new RegExp(`(?<![A-Z0-9])L(${NUM})(?![0-9A-Z])`, 'u');
// A number at the very end, 50 to 5000, set apart by a space: grams. NOT after the words that introduce a code or a size of something
// else (W, T, TIPO, N, COD, ART), and never a year of invoicing (2020–2035).
const TRAILING = /(?<=\s)([0-9]{2,4})\s*$/u;
// Words after which a number is a code, a count or a size of something else, never a weight. A bare «X» is in the list on purpose:
// «PASTE X 200» may be a count, so it is refused rather than guessed.
const CODE_WORDS = new Set(['W', 'T', 'TIPO', 'N', 'COD', 'ART', 'LOT', 'LOTTO', 'PZ', 'NR', 'X', 'DA', 'CF', 'CONF', 'CT', 'CRT', 'CM', 'MM', 'DIAM',
  'CAL', 'MIS', 'RIF', 'MOD', 'REF']);
// No pack of a food line weighs more than this (kilos or litres): a bigger number is a lot or a code.
const MAX_KG_L = 25;
const afterCodeWord = (d: string, index: number): boolean => {
  const previous = /([A-Z]+)\.?$/u.exec(d.slice(0, index).trimEnd());
  return previous !== null && CODE_WORDS.has(previous[1] as string);
};
// «4X1.5 KG.2»: a carton count and a decimal weight, and then a «KG.» that parsePack reads as one kilo. The two disagree.
const CONFLICT = new RegExp(`(?<![0-9.,/])[0-9]+\\s*[X×]\\s*[0-9]+[.,][0-9]+\\s*KG\\.\\s*[0-9]+`, 'u');

function trailingGrams(d: string): PackInfo | null {
  const m = TRAILING.exec(d);
  if (!m) return null;
  const number = Number(m[1]);
  if (number < 50 || number > 5000 || (number >= 2020 && number <= 2035)) return null;
  const before = d.slice(0, m.index).trimEnd();
  if (afterCodeWord(d, m.index)) return null;
  // «tra 2 e 150», «da 300 a 900»: the end of a range, never a weight.
  if (/[0-9]\s+[AE]$/u.test(before)) return null;
  return packInfo(number, 'g', null);
}

// description: the line's text. parsed: what parsePack made of it (null = nothing).
// -> a reading to be marked as doubtful, or null when the line has nothing loose to read.
export function readLoosePack(description: unknown, parsed: PackInfo | null): LooseReading | null {
  // The lot and expiry text first: «LOTTO L24123» must not read as one litre.
  const d = stripLot(String(description || '').toUpperCase());
  if (parsed) return CONFLICT.test(d) ? { pack: null } : null;
  const carton = COUNT_X_KG.exec(d);
  if (carton && toNumber(carton[2] as string) <= MAX_KG_L) {
    return { pack: packInfo(toNumber(carton[2] as string), 'kg', Number(carton[1]) > 1 ? Number(carton[1]) : null) };
  }
  const grams = G_GLUED.exec(d);
  if (grams && Number(grams[1]) <= MAX_KG_L * 1000 && !afterCodeWord(d, grams.index)) return { pack: packInfo(Number(grams[1]), 'g', null) };
  const litres = L_GLUED.exec(d);
  if (litres && toNumber(litres[1] as string) > 0 && toNumber(litres[1] as string) <= MAX_KG_L && !afterCodeWord(d, litres.index)) {
    return { pack: packInfo(toNumber(litres[1] as string), 'l', null) };
  }
  const tail = trailingGrams(d);
  return tail ? { pack: tail } : null;
}
