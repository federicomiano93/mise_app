// packaging-name.ts — MISE 2 ONLY (13 Dec 2026): the proposed name of a PACKAGING product. A food name loses its sizes and pack words
// (cleanName): «FARINA SACCO KG 25» is «Farina». For a box, a tray or a holder the size IS the product: «SCATOLA 33X33X5» and
// «SCATOLA 30X30X12» are two different boxes, and «Scatola» is its name. So the sizes and the word stay; only the lot text, a leading
// code and the article code go. A leading code is dropped when it mixes letters and digits («467K») or has four digits or more;
// «300 COPRIPIATTI» starts with a COUNT and keeps it. Used by build-import.ts only with `everyKind`. Pure.

import { WORD, escapeRegex, stripChars } from './py-compat';
import { stripLot } from './lot-text';

const TRIM_CHARS = ' \t-.,;:*/';
const DANGLING_RE = /(?:^|\s)(?:DA|IN|DI|CON|X)\s*$/iu;

// A mixed code is digits and one or two letters, nothing else («467K»); a unit after a number is a size, not a code («50M» of film).
const UNIT_LETTERS = new Set(['M', 'G', 'L', 'MM', 'CM', 'MT', 'MQ', 'ML', 'CL', 'KG', 'GR', 'PZ', 'LT']);
const isCode = (token: string): boolean => {
  if (/^[0-9]+$/u.test(token)) return token.length >= 4;
  const mixed = /^[0-9]{2,}([A-Z]{1,2})$/iu.exec(token);
  return mixed !== null && !UNIT_LETTERS.has((mixed[1] as string).toUpperCase());
};

export function packagingName(description?: unknown, articleCode: unknown = ''): string {
  const original = stripLot(String(description || '').replace(/\{.*?\}/g, ' ')).replace(/\s+/g, ' ').trim().replace(/^\*+/, '').trim();
  let s = original;
  const [first = '', ...rest] = s.split(' ');
  if (rest.length > 0 && isCode(first)) s = rest.join(' ');
  const code = String(articleCode || '').trim();
  if (code) s = s.replace(new RegExp(`(?<!${WORD})${escapeRegex(code)}(?!${WORD})`, 'giu'), ' ');
  s = stripChars(s.replace(/\s+/g, ' ').trim(), TRIM_CHARS);
  for (;;) {
    const trimmed = stripChars(s.replace(DANGLING_RE, '').trim(), TRIM_CHARS);
    if (trimmed === s) break;
    s = trimmed;
  }
  s = (s || original).toLowerCase();
  const [head = ''] = Array.from(s);
  return head.toUpperCase() + s.slice(head.length);
}
