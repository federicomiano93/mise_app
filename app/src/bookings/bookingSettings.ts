// bookingSettings.ts — how the venue takes bookings, the pure half (bookings settings, 18 Nov 2026).
//
// NEW IN MISE 2, no original in the current app. One document per venue, `locations/{lid}/config/bookings`, chosen in
// Bookings' «Impostazioni» by whoever manages bookings (firestore.rules, `match /config/bookings`) and obeyed by the booking
// form on every device. Plain TypeScript, no React, no Firebase: what the settings are, how a stored document is read, what
// is written, and the time slots the form offers.
//
// ⚠️ EVERY FIELD IS OPTIONAL AND A MISSING ONE MEANS TODAY'S BEHAVIOUR (DEFAULT_SETTINGS): a venue that never opened the
// screen — or a document that cannot be read — sees the form exactly as before (phone asked, WhatsApp reminder, pickup or
// delivery, the exact time). Every bound below is the rules' own.

import type { ExtraGrams, VenueExtra } from '@mise/shared/booking-needs';
import type { Booking } from './bookingModel';
import { TIME_RE, inSlotOf } from './bookingModel';

export type BookingModes = 'both' | 'pickup' | 'delivery';
export const BOOKING_MODES_SETTING: readonly BookingModes[] = ['both', 'pickup', 'delivery'];

export type SlotMinutes = 30 | 60 | 120;
export const SLOT_MINUTES: readonly SlotMinutes[] = [30, 60, 120];

export const MAX_SLOT_LIMIT = 999;
export const MAX_EXTRAS = 40;
export const MAX_EXTRA_LENGTH = 40;
export const MAX_EXTRA_GRAMS = 5000;

export type BookingSettings = {
  // Off: the form neither asks nor shows the phone, the booking page hides it, and there is no WhatsApp reminder.
  readonly askPhone: boolean;
  // Off hides the WhatsApp reminder. ⚠️ Only meaningful with the phone asked: reminderOn() says whether it shows.
  readonly whatsappReminder: boolean;
  readonly modes: BookingModes;
  // The first slot's start and the last slot's END, 'HH:MM'. Both null: no slots, the form keeps the exact time.
  readonly slotFirst: string | null;
  readonly slotLast: string | null;
  readonly slotMinutes: SlotMinutes;
  // How many bookings one slot takes (1–999), null: no limit.
  readonly slotLimit: number | null;
  // «Biglietti per pezzo», the master switch: stored now, used by the per-piece lab slips (step 4 of the rebuild).
  readonly perPieceSlips: boolean;
  // What «Riepilogo» says beside bookings and pieces (28 Dec 2026), each on its own, all off to begin with.
  readonly summaryKg: boolean;
  readonly summaryTakings: boolean;
  readonly summaryChanges: boolean;
  // «Da aggiungere»: the extras the form offers (step 2 of the rebuild).
  readonly extras: readonly string[];
  // How many grams of an extra go on a piece of EXTRA_PIECE_KG (29 Dec 2026), for «Riepilogo»; an extra not here has none.
  readonly extraGrams: readonly ExtraGrams[];
};

export const DEFAULT_SETTINGS: BookingSettings = Object.freeze({
  askPhone: true,
  whatsappReminder: true,
  modes: 'both',
  slotFirst: null,
  slotLast: null,
  slotMinutes: 60,
  slotLimit: null,
  perPieceSlips: true,
  summaryKg: false,
  summaryTakings: false,
  summaryChanges: false,
  extras: Object.freeze([]) as readonly string[],
  extraGrams: Object.freeze([]) as readonly ExtraGrams[],
});

const fold = (text: string): string => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

// The extras as kept: trimmed, cut to MAX_EXTRA_LENGTH, each once (case and spaces aside), at most MAX_EXTRAS.
export function cleanExtras(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const word = value.trim().replace(/\s+/g, ' ').slice(0, MAX_EXTRA_LENGTH);
    if (word === '' || seen.has(fold(word))) continue;
    seen.add(fold(word));
    out.push(word);
    if (out.length >= MAX_EXTRAS) break;
  }
  return out;
}

const validGrams = (grams: unknown): grams is number =>
  typeof grams === 'number' && Number.isInteger(grams) && grams >= 0 && grams <= MAX_EXTRA_GRAMS;

// The grams as kept: only of an extra the venue still has, under its name as written there, each once, in the extras' order.
// ⚠️ A LIST, never a map: the document is written with merge, and a map would keep the grams of an extra taken away.
export function cleanExtraGrams(raw: unknown, extras: readonly string[]): ExtraGrams[] {
  if (!Array.isArray(raw)) return [];
  const held = new Map<string, number>();
  for (const one of raw as unknown[]) {
    if (one === null || typeof one !== 'object') continue;
    const { name, grams } = one as { name?: unknown; grams?: unknown };
    if (typeof name === 'string' && validGrams(grams) && !held.has(fold(name))) held.set(fold(name), grams);
  }
  return extras.flatMap(name => {
    const grams = held.get(fold(name));
    return grams === undefined ? [] : [{ name, grams }];
  });
}

// A grams box as typed: '' is none, a whole number 1–MAX_EXTRA_GRAMS the grams, anything else is said on Save.
export function parseExtraGrams(text: string): number | null | 'invalid' {
  const typed = text.trim();
  if (typed === '') return null;
  // ⚠️ Refused as typed: «1,5» stripped of its comma would be saved as 15.
  const grams = /^[0-9]+$/.test(typed) ? Number(typed) : NaN;
  return validGrams(grams) ? grams : 'invalid';
}

// Every extra with its grams, or null where nobody gave them.
export const venueExtras = ({ extras, extraGrams }: Pick<BookingSettings, 'extras' | 'extraGrams'>): VenueExtra[] =>
  extras.map(name => ({ name, grams: extraGrams.find(one => fold(one.name) === fold(name))?.grams ?? null }));

const isTime = (value: unknown): value is string => typeof value === 'string' && TIME_RE.test(value);

// A stored document as the form reads it. Each field on its own: a wrong one is its default, never the end of the others.
// Slots count only as a pair, first before last; otherwise there are none.
export function readSettings(data: Record<string, unknown> | null | undefined): BookingSettings {
  if (!data) return DEFAULT_SETTINGS;
  const first = isTime(data.slotFirst) ? data.slotFirst : null;
  const last = isTime(data.slotLast) ? data.slotLast : null;
  const slots = first !== null && last !== null && first < last;
  const limit = data.slotLimit;
  return {
    askPhone: typeof data.askPhone === 'boolean' ? data.askPhone : DEFAULT_SETTINGS.askPhone,
    whatsappReminder: typeof data.whatsappReminder === 'boolean' ? data.whatsappReminder : DEFAULT_SETTINGS.whatsappReminder,
    modes: BOOKING_MODES_SETTING.find(mode => mode === data.modes) ?? DEFAULT_SETTINGS.modes,
    slotFirst: slots ? first : null,
    slotLast: slots ? last : null,
    slotMinutes: SLOT_MINUTES.find(minutes => minutes === data.slotMinutes) ?? DEFAULT_SETTINGS.slotMinutes,
    slotLimit: typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= MAX_SLOT_LIMIT ? limit : null,
    perPieceSlips: typeof data.perPieceSlips === 'boolean' ? data.perPieceSlips : DEFAULT_SETTINGS.perPieceSlips,
    summaryKg: data.summaryKg === true,
    summaryTakings: data.summaryTakings === true,
    summaryChanges: data.summaryChanges === true,
    extras: cleanExtras(data.extras),
    extraGrams: cleanExtraGrams(data.extraGrams, cleanExtras(data.extras)),
  };
}

// What is written: the fields that have a value, and the names of the ones to DELETE (no slots, no limit). The source writes
// them with merge, so a key a later version adds is never wiped by this one.
export function settingsToStore(settings: BookingSettings): { fields: Record<string, unknown>; cleared: string[] } {
  const fields: Record<string, unknown> = {
    askPhone: settings.askPhone,
    // ⚠️ THE REMINDER NEEDS THE PHONE: with the phone off it is stored off too, so the two can never disagree on a device.
    whatsappReminder: settings.askPhone && settings.whatsappReminder,
    modes: settings.modes,
    slotMinutes: settings.slotMinutes,
    perPieceSlips: settings.perPieceSlips,
    summaryKg: settings.summaryKg,
    summaryTakings: settings.summaryTakings,
    summaryChanges: settings.summaryChanges,
    extras: cleanExtras(settings.extras),
    extraGrams: cleanExtraGrams(settings.extraGrams, cleanExtras(settings.extras)),
  };
  const cleared: string[] = [];
  const slots = isTime(settings.slotFirst) && isTime(settings.slotLast) && settings.slotFirst < settings.slotLast;
  if (slots) {
    fields.slotFirst = settings.slotFirst;
    fields.slotLast = settings.slotLast;
  } else {
    cleared.push('slotFirst', 'slotLast');
  }
  if (settings.slotLimit !== null && Number.isInteger(settings.slotLimit) && settings.slotLimit >= 1 && settings.slotLimit <= MAX_SLOT_LIMIT) {
    fields.slotLimit = settings.slotLimit;
  } else {
    cleared.push('slotLimit');
  }
  return { fields, cleared };
}

// Only what a Save CHANGED, from the settings the screen opened on to the ones saved (review, 18 Nov 2026): with merge, a setting
// another device changed meanwhile and this screen did not touch is left as that device saved it.
export function settingsChanges(previous: BookingSettings, next: BookingSettings): { fields: Record<string, unknown>; cleared: string[] } {
  const before = settingsToStore(previous);
  const after = settingsToStore(next);
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(after.fields)) {
    if (JSON.stringify(before.fields[key]) !== JSON.stringify(value)) fields[key] = value;
  }
  // ⚠️ The slots go as a whole: the rules compare slotFirst with slotLast, so a Save that changed one sends the others too (the pair
  // this screen chose), never one half checked against whatever another device saved meanwhile.
  if ('slotFirst' in fields || 'slotLast' in fields || 'slotMinutes' in fields) {
    for (const key of ['slotFirst', 'slotLast', 'slotMinutes']) {
      if (key in after.fields) fields[key] = after.fields[key];
    }
  }
  return { fields, cleared: after.cleared.filter(key => !before.cleared.includes(key)) };
}

// Whether two settings say the same (what «unsaved changes» compares).
export function sameSettings(a: BookingSettings, b: BookingSettings): boolean {
  return a.askPhone === b.askPhone && a.whatsappReminder === b.whatsappReminder && a.modes === b.modes
    && a.slotFirst === b.slotFirst && a.slotLast === b.slotLast && a.slotMinutes === b.slotMinutes && a.slotLimit === b.slotLimit
    && a.perPieceSlips === b.perPieceSlips && a.summaryKg === b.summaryKg && a.summaryTakings === b.summaryTakings
    && a.summaryChanges === b.summaryChanges && JSON.stringify(a.extras) === JSON.stringify(b.extras)
    && JSON.stringify(cleanExtraGrams(a.extraGrams, a.extras)) === JSON.stringify(cleanExtraGrams(b.extraGrams, b.extras));
}

// The WhatsApp reminder shows only with the phone asked AND the reminder on.
export const reminderOn = (settings: BookingSettings): boolean => settings.askPhone && settings.whatsappReminder;

// The one mode a venue takes, or null when it takes both.
export const onlyMode = (settings: BookingSettings): 'pickup' | 'delivery' | null => (settings.modes === 'both' ? null : settings.modes);

// ── Time slots ───────────────────────────────────────────────────────────────

export type Slot = { readonly start: string; readonly end: string };

const toMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// The slots from `first` to `last`, `minutes` long each. ⚠️ THE LAST SLOT NEVER RUNS PAST `last`: when the hours do not divide
// evenly it is cut short (08:00–12:30 in hours ends with 12:00–12:30), so no booking is offered after closing time.
// Nothing when the times are not 'HH:MM' or `last` is not after `first`.
export function generateSlots(first: string, last: string, minutes: number): Slot[] {
  if (!isTime(first) || !isTime(last) || !Number.isInteger(minutes) || minutes <= 0) return [];
  const from = toMinutes(first);
  const to = toMinutes(last);
  const slots: Slot[] = [];
  for (let start = from; start < to; start += minutes) {
    slots.push({ start: toTime(start), end: toTime(Math.min(start + minutes, to)) });
  }
  return slots;
}

// The venue's slots, or null when it has none (the form keeps the exact time).
export function slotsOf(settings: BookingSettings): Slot[] | null {
  if (settings.slotFirst === null || settings.slotLast === null) return null;
  const slots = generateSlots(settings.slotFirst, settings.slotLast, settings.slotMinutes);
  return slots.length > 0 ? slots : null;
}


// How many bookings a slot still takes: the limit less the bookings of that day and slot, cancelled ones aside. The booking
// being edited is counted ONCE — as the working copy places it (`chosen`: the slot is the one picked in the form), never also
// as it is stored. null when there is no limit.
// ⚠️ COUNTED ON THIS DEVICE (the owner accepted it, 18 Nov 2026): two tablets taking the last place in the same second, or one
// offline, can put one booking more in a slot than its limit. The rules cannot count a collection.
export function placesLeft(
  bookings: readonly Booking[],
  { date, slot, limit, editingId, chosen }: { date: string; slot: Slot; limit: number | null; editingId: string | null; chosen: boolean },
): number | null {
  if (limit === null) return null;
  const others = bookings.filter(b => b.id !== editingId && b.status !== 'cancelled' && inSlotOf(b, date, slot)).length;
  return limit - others - (chosen ? 1 : 0);
}

// The value of a slot in the form's select, and back.
export const slotValue = (slot: Slot): string => `${slot.start}-${slot.end}`;
export function slotFromValue(value: string): Slot | null {
  const [start, end] = value.split('-');
  return start !== undefined && end !== undefined && isTime(start) && isTime(end) && start < end ? { start, end } : null;
}

// The half hours of a day, for the settings' «Prima fascia dalle» / «Ultima fascia fino alle».
export const HALF_HOURS: readonly string[] = Array.from({ length: 48 }, (_, i) => toTime(i * 30));

// One more extra typed in the add box: the list with it (unchanged when it is already there or the box is blank), or `full` when
// the list is at its limit. The box's «Add» and the screen's Save both use it, so text left in the box is never silently lost.
export function addExtra(extras: readonly string[], text: string): { extras: string[]; added: boolean; full: boolean } {
  const [word] = cleanExtras([text]);
  if (word === undefined) return { extras: [...extras], added: false, full: false };
  if (extras.some(e => e.toLocaleLowerCase() === word.toLocaleLowerCase())) return { extras: [...extras], added: true, full: false };
  if (extras.length >= MAX_EXTRAS) return { extras: [...extras], added: false, full: true };
  return { extras: [...extras, word], added: true, full: false };
}
