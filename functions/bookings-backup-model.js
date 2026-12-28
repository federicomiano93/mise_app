// bookings-backup-model.js — the second copy of every customer booking (29 Dec 2026), the part that can be tested.
//
// The owner's ask: «non posso perdere gli ordini». Firestore already keeps every minute of the last 7 days and a daily backup,
// but both live inside Firestore. This copy lives in ANOTHER service and another continent: a Cloud Storage bucket in Milan.
// Every booking created, changed or deleted leaves one small file there, so any version can be read or put back
// (scripts/bookings-backup.mjs). Nothing is ever overwritten.
//
// ⚠️ PERSONAL DATA (UK/EU GDPR), kept as long as the booking itself: when the 30-day clean-up deletes a booking, ALL its files go
// with it, whatever day they carried. For a booking deleted by hand (nobody cleans it up later) each file carries its DAY as its
// «custom time» and the bucket deletes it 30 days after that (docs/bookings-backup.md).
// ⚠️ THE FILE'S NAME HOLDS NO CUSTOMER'S NAME, only the venue, the day, the booking's id and the moment.
//
// No Firebase import on purpose, as booking-cleanup-model.js: CI cannot load the shell (bookings-backup.js).

import { cutoffDate } from './booking-cleanup-model.js';

export const BACKUP_BUCKET = 'bakery-app-ebf90-bookings-backup';

const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const isDay = value => {
  if (typeof value !== 'string' || !DAY_RE.test(value)) return false;
  const time = new Date(`${value}T12:00:00Z`);
  // «2026-02-30» parses, as 2 March: a day that is not on the calendar is no day.
  return !Number.isNaN(time.getTime()) && time.toISOString().slice(0, 10) === value;
};

// A Firestore value as plain JSON. A server time becomes { $time: ISO }, so a restore gives back a time and not a string.
export function toPlain(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof value.toDate === 'function') return { $time: value.toDate().toISOString() };
  if (Array.isArray(value)) return value.map(toPlain);
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, toPlain(inner)]));
}

// ⚠️ BY BOOKING, never by day: a booking moved to another day keeps one folder, so all its versions are found and deleted together.
export const bookingFolder = (lid, id) => `locations/${lid}/${id}/`;

// Whether this write is the 30-day clean-up deleting the booking: nothing to keep, and its files go too.
export const isCleanUp = ({ before, after }, now = new Date()) => !after && isDay(before?.date) && before.date < cutoffDate(now);

// The file one write leaves, or null when there is nothing to keep.
//   before / after: the booking's data before and after the write (null = not there)
//   time: the event's own moment (ISO); eventId: its id, the same when Google delivers it twice
export function backupFile({ lid, id, before, after, time, eventId }, now = new Date()) {
  const booking = after ?? before;
  if (!booking) return null;
  const change = after === null || after === undefined ? 'deleted' : before ? 'changed' : 'created';
  const day = isDay(booking.date) ? booking.date : null;
  return {
    name: `${bookingFolder(lid, id)}${time}_${day ?? 'no-day'}_${change}_${eventId}.json`,
    // Without a readable day the 30 days run from now: a file is never kept for ever.
    customTime: day ? `${day}T12:00:00.000Z` : now.toISOString(),
    body: JSON.stringify({ path: `locations/${lid}/bookings/${id}`, change, time, booking: toPlain(booking) }),
  };
}

// «Already there»: the same event delivered twice. The copy exists, so it is a success.
export const alreadySaved = err => Number(err?.code) === 412;

// How long to wait before each new try, in seconds: about four minutes in all, inside the function's own time limit.
// ⚠️ NOT Google's «retry» option on the function: turning it on makes the automatic deploy stop and ask, so every server update
// would fail until somebody deployed by hand.
export const WAITS = Object.freeze([2, 8, 30, 60, 120]);

export async function saveWithRetries(save, wait) {
  for (let tries = 0; ; tries += 1) {
    try {
      await save();
      return;
    } catch (err) {
      if (alreadySaved(err)) return;
      if (tries >= WAITS.length) throw err;
      await wait(WAITS[tries]);
    }
  }
}
