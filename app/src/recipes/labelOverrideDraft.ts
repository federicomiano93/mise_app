import { overrideRowsChanged, splitOverrideRows } from '@mise/shared/label-override-rows';

// One ingredient of the hand-written line while it is edited. `key` never changes and is never reused, so a row keeps its identity (its focus, its
// place in a drag) whatever is typed or moved.
export type OverrideRow = { readonly key: number; readonly text: string };

// What the dialog holds while it is open: the rows, and the LINE it opened with (`opened`, kept as it was stored: an untouched line is saved, or
// not, exactly as it was, whatever composing would make of it). `nextKey` is the key the next added row takes.
export type OverrideDraft = { readonly rows: readonly OverrideRow[]; readonly opened: string; readonly nextKey: number };

export function overrideDraftOf(line: string): OverrideDraft {
  const rows = splitOverrideRows(line).map((text, key) => ({ key, text }));
  return { rows, opened: line, nextKey: rows.length };
}

export const rowTexts = (draft: OverrideDraft): string[] => draft.rows.map(row => row.text);

// Compared as ROWS, never as text: see label-override-rows.ts.
export const draftChanged = (draft: OverrideDraft): boolean => overrideRowsChanged(rowTexts(draft), draft.opened);

// The rows as one string, to tell whether two drafts hold the same thing.
export const draftSignature = (draft: OverrideDraft): string => JSON.stringify(rowTexts(draft));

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

// Line breaks (a paste, a mobile keyboard) are spaces: a row is one line.
export const singleLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/gu, ' ');
