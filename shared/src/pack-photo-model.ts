// pack-photo-model.ts — the ingredient card's half of "read a packet from a photograph": what to SAY when a read does not work,
// and what an answer of `readPackIngredientsFromPhotos` means. No DOM, no Firebase, no phrases (a KEY is never a t() call: a
// phrase resolved when the module loads freezes in whatever language the app started in).
//
// New in Mise 2 (step 3e-8): there is no js/ original. The server answer is `{ ok, text, notes, nutrition, remaining }` or
// `{ ok: false, reason }` (functions/pack-photo-model.js).
//
// ⚠️⚠️ NOTHING HERE DECLARES ANYTHING. It turns an answer into two proposals — a text and eight figures — that the card puts
// in its working copy; the stamp «I have checked» is never mentioned by this file.
import { NUTRIENT_KEYS, normalizeNutrition } from './allergen-model';
import type { NutrientKey } from './allergen-model';
import { answerKey, errorKey } from './photo-model';

// The same 4000 the rules cap the pack text at (functions/pack-photo-model.js MAX_PACK_TEXT).
export const MAX_PACK_TEXT = 4000;

// Every code of the server and of the phone → a key of the app's dictionary (`sup.pack.err.*`). The phrases for a read that
// worked and found nothing (`nothing-readable`, `refused`, `truncated`, `no-tool`) sit in the same table, so one lookup
// covers both.
export const PACK_PHOTO_KEYS: Readonly<Record<string, string>> = {
  'signed-out': 'sup.pack.err.signedOut',
  'no-location': 'sup.pack.err.failed',
  'no-images': 'sup.pack.err.noImages',
  'too-many-images': 'sup.pack.err.tooMany',
  'image-too-large': 'sup.pack.err.tooLarge',
  'images-too-large': 'sup.pack.err.tooLarge',
  'bad-image': 'sup.pack.err.badImage',
  'not-allowed': 'sup.pack.err.notAllowed',
  'person-limit': 'sup.pack.err.personLimit',
  'venue-limit': 'sup.pack.err.venueLimit',
  'photo-off': 'sup.pack.err.photoOff',
  'read-failed': 'sup.pack.err.failed',
  'too-slow': 'sup.pack.err.tooSlow',
  'nothing-readable': 'sup.pack.err.nothingFound',
  refused: 'sup.pack.err.refused',
  truncated: 'sup.pack.err.tooLong',
  'no-tool': 'sup.pack.err.nothingFound',
  // Raised on the phone, before anything is sent.
  undecodable: 'sup.pack.err.badFormat',
  offline: 'sup.pack.err.offline',
};

export function packErrorKey(err: unknown): string {
  return errorKey(err, PACK_PHOTO_KEYS);
}

// The key for an answer that arrived and carried nothing usable.
export function packAnswerKey(reason: unknown): string {
  return answerKey(reason, PACK_PHOTO_KEYS);
}

// What the table's figures are for: 'g' = per 100 g, 'ml' = per 100 ml, 'other' = a table that is neither (a per-portion one),
// which is never offered.
export type NutritionPer = 'g' | 'ml' | 'other';

export interface PackNutrition {
  readonly per: NutritionPer;
  // null = not printed / not read. 0 is a real value.
  readonly values: Readonly<Record<NutrientKey, number | null>>;
}

export interface PackReading {
  // The ingredient list as printed, '' when only the table was read.
  readonly text: string;
  // The server cut it at 4000.
  readonly truncated: boolean;
  readonly nutrition: PackNutrition | null;
}

export type PackAnswer =
  | { readonly kind: 'read'; readonly reading: PackReading }
  | { readonly kind: 'nothing'; readonly key: string };

// The answer as the screen needs it. ⚠️ NOT AN ERROR when nothing was found: the call worked. An answer of the wrong shape, or
// `ok: true` with neither half, is «nothing found» too — never a blank screen and never a throw.
export function readPackAnswer(answer: unknown): PackAnswer {
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as {
    ok?: unknown; reason?: unknown; text?: unknown; notes?: { truncated?: unknown } | null; nutrition?: unknown;
  };
  if (a.ok !== true) return { kind: 'nothing', key: packAnswerKey(a.reason) };

  const text = typeof a.text === 'string' ? a.text.trim().slice(0, MAX_PACK_TEXT) : '';
  const truncated = a.notes?.truncated === true || (typeof a.text === 'string' && a.text.trim().length > MAX_PACK_TEXT);

  let nutrition: PackNutrition | null = null;
  const n = a.nutrition;
  if (typeof n === 'object' && n !== null) {
    const raw = n as { per?: unknown; values?: unknown };
    // ⚠️ normalizeNutrition is the app's own sanity: a figure that is not a number, or is negative, becomes null; 0 stays 0.
    const values = normalizeNutrition(raw.values);
    if (NUTRIENT_KEYS.some(key => values[key] !== null)) {
      nutrition = { per: raw.per === '100g' ? 'g' : raw.per === '100ml' ? 'ml' : 'other', values };
    }
  }
  if (text === '' && nutrition === null) return { kind: 'nothing', key: packAnswerKey('nothing-readable') };
  return { kind: 'read', reading: { text, truncated, nutrition } };
}
