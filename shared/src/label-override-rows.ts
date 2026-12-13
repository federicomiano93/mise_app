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
  // Pass 1: where the top-level commas and semicolons are.
  const commas: number[] = [];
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
      else if (c === ';') semicolons.push(i);
    }
  }
  const cuts = commas.length > 0 ? commas : semicolons;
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

// One row as it is printed: inner whitespace one space, leading and trailing commas, semicolons and full stops off (a stop that closes an
// abbreviation stays; a trailing «)» or «%» is never touched).
function tidyRow(row: string): string {
  let text = row.normalize('NFC').replace(/\s+/gu, ' ').trim().replace(/^[\s,;.]+/u, '');
  for (;;) {
    const before = text;
    text = text.replace(/[\s,;]+$/u, '');
    if (text.endsWith('.') && !endsWithAbbreviation(text)) text = text.slice(0, -1);
    if (text === before) return text;
  }
}

// The rows joined as the line, BEFORE the length bound: empty rows dropped, the first letter of the whole in capitals (the rest as it is, so
// an allergen in capitals stays), then cleaned as every stored line is.
function joinedRows(rows: readonly string[]): string {
  const joined = rows.map(tidyRow).filter(row => row !== '').join(', ');
  const capital = joined.charAt(0).toUpperCase() + joined.slice(1);
  return capital.normalize('NFC').trim().replace(/\.$/u, '').trim();
}

// The line the rows make, as it is stored and printed. '' when every row is empty.
export function composeOverrideRows(rows: readonly string[]): string {
  return cleanOverrideText(joinedRows(rows));
}

// How many characters the line the rows make is over the stored bound (0 when it fits): the screen blocks Save and says how many to take off,
// instead of cutting the text silently.
export function overrideRowsOver(rows: readonly string[]): number {
  return Math.max(0, joinedRows(rows).length - OVERRIDE_TEXT_MAX);
}

// The rows that count: trimmed, the empty ones gone.
const meaningful = (rows: readonly string[]): string[] => rows.map(row => row.trim()).filter(row => row !== '');

// True when the rows are not the rows the stored line opens with. An empty row added and left empty changes nothing; a row moved, removed or
// retyped does.
export function overrideRowsChanged(rows: readonly string[], openedText: string): boolean {
  const now = meaningful(rows);
  const then = splitOverrideRows(openedText);
  return now.length !== then.length || now.some((row, index) => row !== then[index]);
}
