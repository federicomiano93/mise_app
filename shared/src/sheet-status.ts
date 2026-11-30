// sheet-status.ts — the technical-sheet reminder of an ingredient (MISE 2 ONLY, 29 Nov 2026).
//
// `ingredients/{id}.sheetStatus` is `'waiting'` («in attesa di scheda»: the supplier's sheet has been asked for) or `'verify'`
// («da verificare»: a sheet is in hand and still has to be read), or absent/null.
//
// ⚠️ IT IS A REMINDER AND NOTHING ELSE. It never declares an allergen and never replaces `allergensCheckedAt`: the three allergen
// states are told apart by the stamp alone (allergen-model.ts). It does not block a label by itself either — the one place that
// reads it as a stop is the recipe card's one-tap «no allergens», which is never offered for a `'waiting'` ingredient. PURE.

export const SHEET_STATUSES = Object.freeze(['waiting', 'verify'] as const);

export type SheetStatus = (typeof SHEET_STATUSES)[number];

// What an ingredient says, or '' when it says nothing (absent, null, or a value this version does not know).
export function sheetStatusOf(ingredient: unknown): SheetStatus | '' {
  const raw = ingredient && typeof ingredient === 'object' ? (ingredient as { sheetStatus?: unknown }).sheetStatus : undefined;
  return raw === 'waiting' || raw === 'verify' ? raw : '';
}
