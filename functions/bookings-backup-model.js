// bookings-backup-model.js — the second copy of every customer booking (29 Dec 2026), the part that can be tested.
//
// The owner's ask: «non posso perdere gli ordini». Firestore already keeps every minute of the last 7 days and a daily backup,
// but both live inside Firestore. This copy lives in ANOTHER service and another continent: a Cloud Storage bucket in Milan.
// Every booking created, changed or deleted leaves one small file there, so any version can be read or put back
// (scripts/bookings-backup.mjs). Nothing is ever overwritten.
//
// ⚠️ PERSONAL DATA (UK/EU GDPR), kept as long as the booking itself: each file carries the booking's DAY as its «custom time»
// and the bucket deletes files 30 days after it (docs/bookings-backup.md has the rule). A booking the 30-day clean-up deletes is
// not copied again.
// ⚠️ THE FILE'S NAME HOLDS NO CUSTOMER'S NAME, only the venue, the day, the booking's id and the moment.
//
// No Firebase import on purpose, as booking-cleanup-model.js: CI cannot load the shell (bookings-backup.js).

import { cutoffDate } from './booking-cleanup-model.js';

export const BACKUP_BUCKET = 'bakery-app-ebf90-bookings-backup';

const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const isDay = value => typeof value === 'string' && DAY_RE.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));

// A Firestore value as plain JSON. A server time becomes { $time: ISO }, so a restore gives back a time and not a string.
export function toPlain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toDate === 'function') return { $time: value.toDate().toISOString() };
  if (Array.isArray(value)) return value.map(toPlain);
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, toPlain(inner)]));
}

// The file one write leaves, or null when it must leave none.
//   before / after: the booking's data before and after the write (null = not there)
//   time: the event's own moment (ISO); eventId: its id, the same when Google delivers it twice
export function backupFile({ lid, id, before, after, time, eventId }, now = new Date()) {
  const booking = after ?? before;
  if (!booking) return null;
  const change = after === null || after === undefined ? 'deleted' : before ? 'changed' : 'created';
  // The clean-up's own deletion: the 30 days are over, so there is nothing to keep.
  if (change === 'deleted' && isDay(booking.date) && booking.date < cutoffDate(now)) return null;
  const day = isDay(booking.date) ? booking.date : null;
  return {
    name: `locations/${lid}/${day ?? 'no-day'}/${id}/${time}-${change}-${eventId}.json`,
    // Without a readable day the 30 days run from now: a file is never kept for ever.
    customTime: day ? `${day}T12:00:00.000Z` : now.toISOString(),
    body: JSON.stringify({ path: `locations/${lid}/bookings/${id}`, change, time, booking: toPlain(booking) }),
  };
}

// «Already there»: the same event delivered twice. The copy exists, so it is a success.
export const alreadySaved = err => Number(err?.code) === 412;
