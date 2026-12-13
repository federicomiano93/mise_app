// lot-text.ts — MISE 2 ONLY (13 Dec 2026): the lot and expiry text some suppliers write INSIDE the description, with no braces
// («SALSA ESEMPIO LOTTO A123 SCAD. 01/27»). It changes on every delivery, so it must not be part of a product's name or of
// the key that tells one product from another. The braces `{…}` are already taken out by classify.ts; this takes out the rest.
//
// ⚠️ NEVER a bare «L.» or «SC.»: they are abbreviations of other words («L.S.» is a cheese). A lot needs the word LOT or LOTTO and a
// code with a digit in it; an expiry needs SCAD, SCADENZA, EXP or TMC and a date.
// The same rule in invoice-import/classify.py (`_strip_lot`). Pure.

import { B_END, B_START } from './py-compat';

const LOT_RE = new RegExp(`${B_START}LOT(?:TO)?${B_END}\\.?[\\s:]*(?:N[.°]?\\s*)?(?=[A-Z0-9/\\-]*[0-9])[A-Z0-9][A-Z0-9/\\-]*`, 'giu');
const EXPIRY_RE = new RegExp(
  `${B_START}(?:SCAD(?:ENZA)?|EXP|TMC)${B_END}\\.?[\\s:]*[0-9]{1,2}(?:[/.\\-][0-9]{1,4}){1,2}`, 'giu');

// The text with lot and expiry taken out, the rest of the spaces and separators left for the caller to tidy.
export function stripLot(text: unknown): string {
  return String(text ?? '').replace(LOT_RE, ' ').replace(EXPIRY_RE, ' ');
}

// The product key a no-code product had BEFORE lot text was taken out of names (normaliseName without stripLot): a remembered
// «do not import» was saved under it, and must still be found (selection.ts).
export function legacyNormaliseName(description?: unknown): string {
  let s = String(description || '').replace(/\{.*?\}/g, ' ');
  s = s.trim().replace(/^\*+/, '');
  s = s.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
