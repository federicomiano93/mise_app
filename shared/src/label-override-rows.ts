// label-override-rows.ts — the hand-written ingredients line as ONE ROW PER INGREDIENT (13 Dec 2026).
// NEW IN MISE 2 (no original in js/), pure, asserted under Node.
//
// The owner's words (30 Nov 2026): «si apra una finestra dove ogni ingrediente è separato… posso modificare posizione, togliere un
// ingrediente e modificare il testo, poi l'app compone l'etichetta con le virgole, spazi e tutto». What is STORED does not change
// (`labelIngredientsOverride` is still one string, label-override.ts): this file only cuts that string into rows for the editor and
// composes the rows back into the string.
//
// ⚠️ THE CUT IS AT THE TOP LEVEL ONLY. A comma inside ( ) or [ ] belongs to the ingredient that names its parts («crema (latte,
// zucchero)»), and a comma between two digits is a decimal («zucchero 1,5%»). Brackets never closed: nothing is lost or reordered, the
// rest of the line stays in the row where the bracket opened.
//
// ⚠️ A SEMICOLON SEPARATES ONLY A LINE WITH NO TOP-LEVEL COMMA at all. In «lecitina; aromi, sale» the semicolon is the packaging's own
// punctuation inside one ingredient's wording, and cutting there would split what the person wrote.
//
// ⚠️ THE ROUND TRIP IS NOT PROMISED FOR EVERY LINE: for the lines the automatic composer writes, composeOverrideRows(splitOverrideRows(line))
// equals cleanOverrideText(line) (asserted over the composer's own fixtures), but a pack text with a top-level semicolon, or a name with a
// double space, does not come back byte for byte. So the screen never compares TEXTS to know whether the person changed something: it
// compares ROWS (overrideRowsChanged), and an untouched line is saved, or not, exactly as it was.

import { cleanOverrideText, OVERRIDE_TEXT_MAX } from './label-override';

const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

// The line cut into rows, trimmed, empty ones dropped. A row keeps its own text exactly (no capital, no stop taken off): composing does that.
export function splitOverrideRows(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  const line = text.normalize('NFC');
  // Pass 1: where the top-level commas, line breaks and semicolons are.
  const commas: number[] = [];
  const breaks: number[] = [];
  const semicolons: number[] = [];
  const open: string[] = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (c === '(') open.push(')');
    else if (c === '[') open.push(']');
    else if (c === ')' || c === ']') {
      // A closer that matches the innermost opener closes it; a stray one is just a character.
      if (open[open.length - 1] === c) open.pop();
    } else if (open.length === 0) {
      if (c === ',' && !(isDigit(line[i - 1]) && isDigit(line[i + 1]))) commas.push(i);
      else if (c === '\n' || c === '\r') breaks.push(i);
      else if (c === ';') semicolons.push(i);
    }
  }
  // A line break outside brackets always separates (a list pasted one ingredient per line); a semicolon only when there is no comma.
  const cuts = (commas.length > 0 ? [...commas, ...breaks] : [...breaks, ...semicolons]).sort((a, b) => a - b);
  const rows: string[] = [];
  let start = 0;
  for (const cut of cuts) {
    rows.push(line.slice(start, cut));
    start = cut + 1;
  }
  rows.push(line.slice(start));
  return rows.map(row => row.replace(/\s+/gu, ' ').trim()).filter(row => row !== '');
}

// «q.b.», «s.p.a.»: a last word with a full stop inside it is an abbreviation, and its closing stop belongs to it.
const endsWithAbbreviation = (text: string): boolean => /(?:^|\s)\p{L}+(?:\.\p{L}+)+\.$/u.test(text);
// «q.b», «s.p.a»: the same word whose closing stop was taken off (a stored line loses the stop of its very last word).
const endsWithBareAbbreviation = (text: string): boolean => /(?:^|\s)\p{L}+(?:\.\p{L}+)+$/u.test(text);

// The rows a stored line OPENS with: its split, and the stop of an abbreviation at the very end given back («sale q.b» → «sale q.b.»), so
// that row keeps its stop when it is moved to the middle. Compared with the rows now, never texts (overrideRowsChanged).
export function openingRows(line: unknown): string[] {
  const rows = splitOverrideRows(line);
  const last = rows[rows.length - 1];
  if (last !== undefined && endsWithBareAbbreviation(last)) rows[rows.length - 1] = `${last}.`;
  return rows;
}

// One row as it is printed: inner whitespace one space, leading and trailing commas, semicolons and full stops off (a stop that closes an
// abbreviation stays; a trailing «)» or «%» is never touched). A row that is one of the rows the line opened with (`asOpened`) keeps its own
// final stop («aromi nat.», «vit. C.», «ecc.»): only its leading and trailing separators go.
function tidyRow(row: string, asOpened: boolean): string {
  let text = row.normalize('NFC').replace(/\s+/gu, ' ').trim().replace(asOpened ? /^[\s,;]+/u : /^[\s,;.]+/u, '');
  for (;;) {
    const before = text;
    text = text.replace(/[\s,;]+$/u, '');
    if (!asOpened && text.endsWith('.') && !endsWithAbbreviation(text)) text = text.slice(0, -1);
    if (text === before) return text;
  }
}

// «Farina di GRANO» → «farina di GRANO»; «BURRO» and «TUORLO d’UOVO» stay (the first word has two characters or more and no small letter).
function lowerFirstLetter(text: string): string {
  const first = /^[\p{L}\p{N}]+/u.exec(text)?.[0] ?? '';
  if (first.length >= 2 && /\p{L}/u.test(first) && first === first.toUpperCase()) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

// The rows joined as the line, BEFORE the length bound: empty rows dropped, the first letter of the whole in capitals (the rest as it is, so
// an allergen in capitals stays), then cleaned as every stored line is.
// `opened` are the rows the line opened with (openingRows): a row equal to one of them keeps its final stop, and the row that was FIRST and
// is not any more, unchanged, has its first letter lowered (it was in capitals only for being first; an allergen word stays). Moving it back
// to the top gives the line back exactly.
export function composeOverrideRowsUncut(rows: readonly string[], opened: readonly string[] = []): string {
  const first = opened[0]?.trim();
  const joined = rows
    .map((row, index) => {
      const trimmed = row.trim();
      const same = trimmed !== '' && opened.some(candidate => candidate.trim() === trimmed);
      const tidy = tidyRow(row, same);
      return same && index > 0 && trimmed === first ? lowerFirstLetter(tidy) : tidy;
    })
    .filter(row => row !== '')
    .join(', ');
  const capital = joined.charAt(0).toUpperCase() + joined.slice(1);
  return capital.normalize('NFC').trim().replace(/\.$/u, '').trim();
}

// The line the rows make, as it is stored and printed (cut at the bound: a screen blocks Save before that matters). '' when every row is empty.
export function composeOverrideRows(rows: readonly string[], opened: readonly string[] = []): string {
  return cleanOverrideText(composeOverrideRowsUncut(rows, opened));
}

// How many characters a line is over the stored bound (0 when it fits): the screen blocks Save and says how many to take off, instead of
// cutting the text silently.
export function overCount(line: string): number {
  return Math.max(0, line.length - OVERRIDE_TEXT_MAX);
}

// A bracket opened and never closed, or closed that was never opened: «crema (latte» / «latte)». Brackets of the two kinds must nest.
export function hasUnbalancedBrackets(text: string): boolean {
  const open: string[] = [];
  for (const c of text) {
    if (c === '(') open.push(')');
    else if (c === '[') open.push(']');
    else if (c === ')' || c === ']') {
      if (open[open.length - 1] !== c) return true;
      open.pop();
    }
  }
  return open.length > 0;
}

// The rows that count: trimmed, the empty ones gone.
const meaningful = (rows: readonly string[]): string[] => rows.map(row => row.trim()).filter(row => row !== '');

// True when the rows are not the rows the stored line opens with. An empty row added and left empty changes nothing; a row moved, removed or
// retyped does.
export function overrideRowsChanged(rows: readonly string[], openedText: string): boolean {
  const now = meaningful(rows);
  const then = openingRows(openedText);
  return now.length !== then.length || now.some((row, index) => row !== then[index]);
}
