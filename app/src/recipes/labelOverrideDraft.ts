import { cleanOverrideText } from '@mise/shared/label-override';
import { composeOverrideRowsUncut, openingRows, overCount, overrideRowsChanged } from '@mise/shared/label-override-rows';

// One ingredient of the hand-written line while it is edited. `key` never changes and is never reused, so a row keeps its identity (its focus, its
// place in a drag) whatever is typed or moved.
export type OverrideRow = { readonly key: number; readonly text: string };

// What the dialog holds while it is open: the rows, the LINE it opened with (`opened`, kept as it was stored: an untouched line is saved, or
// not, exactly as it was, whatever composing would make of it) and the AUTOMATIC line as it was at that moment (`automatic`: the fingerprint a
// save stores and the line it is compared with are THAT one, not whatever the recipe says by the time Save is pressed, so a recipe that
// changed meanwhile shows as out of date afterwards). `nextKey` is the key the next added row takes.
export type OverrideDraft = { readonly rows: readonly OverrideRow[]; readonly opened: string; readonly automatic: string; readonly nextKey: number };

export function overrideDraftOf(line: string, automatic: string): OverrideDraft {
  const rows = openingRows(line).map((text, key) => ({ key, text }));
  return { rows, opened: line, automatic, nextKey: rows.length };
}

export const rowTexts = (draft: OverrideDraft): string[] => draft.rows.map(row => row.text);

// Compared as ROWS, never as text: see label-override-rows.ts.
export const draftChanged = (draft: OverrideDraft): boolean => overrideRowsChanged(rowTexts(draft), draft.opened);

// ⚠️ THE ONE FUNCTION FOR THE TEXT of a draft — what the preview shows, the check reads, the length counts and Save stores: an untouched line is
// the line as it was opened, a changed one is its rows composed against the rows it opened with. NOT cut at the bound: the 2000 only counts
// characters and blocks Save (draftOver), so the preview and the check never lose the end of a long line.
export function draftLine(draft: OverrideDraft): string {
  if (!draftChanged(draft)) return draft.opened.normalize('NFC').trim().replace(/\.$/u, '').trim();
  return composeOverrideRowsUncut(rowTexts(draft), openingRows(draft.opened));
}

// What is stored: the line, never longer than the bound (a draft over it cannot be saved).
export const draftText = (draft: OverrideDraft): string => cleanOverrideText(draftLine(draft));

export const draftOver = (draft: OverrideDraft): number => overCount(draftLine(draft));

// A paste with line breaks into a row: that row takes the first line, and every other line is a row after it, in place. The key of the last row
// is where the focus goes.
export function pastedRows(draft: OverrideDraft, key: number, raw: string): { readonly draft: OverrideDraft; readonly focusKey: number } {
  const lines = raw.split(/\r\n|\r|\n/u).map(line => line.replace(/\s+/gu, ' ').trim()).filter(line => line !== '');
  const at = draft.rows.findIndex(row => row.key === key);
  if (at < 0) return { draft, focusKey: key };
  const [first = '', ...rest] = lines;
  let nextKey = draft.nextKey;
  const added = rest.map(text => ({ key: nextKey++, text }));
  const rows = [...draft.rows];
  rows.splice(at, 1, { key, text: first }, ...added);
  return { draft: { ...draft, rows, nextKey }, focusKey: added.length > 0 ? (added[added.length - 1] as OverrideRow).key : key };
}

export function withRows(draft: OverrideDraft, rows: readonly OverrideRow[]): OverrideDraft {
  return { ...draft, rows };
}

export function retyped(draft: OverrideDraft, key: number, text: string): OverrideDraft {
  return withRows(draft, draft.rows.map(row => (row.key === key ? { key, text } : row)));
}

// A row moved to a place before or after another (a drop), or one place up or down (the arrows). Unknown keys move nothing.
export function movedRow(draft: OverrideDraft, key: number, target: number, position: 'before' | 'after' | 'on'): OverrideDraft {
  const from = draft.rows.findIndex(row => row.key === key);
  const over = draft.rows.findIndex(row => row.key === target);
  if (from < 0 || over < 0 || key === target) return draft;
  const rows = [...draft.rows];
  const [row] = rows.splice(from, 1);
  if (row === undefined) return draft;
  const at = rows.findIndex(candidate => candidate.key === target);
  rows.splice(position === 'before' ? at : at + 1, 0, row);
  return withRows(draft, rows);
}

export function steppedRow(draft: OverrideDraft, key: number, delta: -1 | 1): OverrideDraft {
  const from = draft.rows.findIndex(row => row.key === key);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= draft.rows.length) return draft;
  const rows = [...draft.rows];
  const [row] = rows.splice(from, 1);
  if (row === undefined) return draft;
  rows.splice(to, 0, row);
  return withRows(draft, rows);
}

// A row put back where it was (the index it had, or the end when the list is shorter now).
export function insertedRow(draft: OverrideDraft, row: OverrideRow, index: number): OverrideDraft {
  const rows = [...draft.rows];
  rows.splice(Math.min(Math.max(index, 0), rows.length), 0, row);
  return withRows(draft, rows);
}

export function withoutRow(draft: OverrideDraft, key: number): OverrideDraft {
  return withRows(draft, draft.rows.filter(row => row.key !== key));
}

// An empty row at the end, and the key it was given.
export function appendedRow(draft: OverrideDraft): { readonly draft: OverrideDraft; readonly key: number } {
  const key = draft.nextKey;
  return { draft: { ...draft, rows: [...draft.rows, { key, text: '' }], nextKey: key + 1 }, key };
}

