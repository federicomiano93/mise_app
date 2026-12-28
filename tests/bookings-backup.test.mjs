// The second copy of the bookings (29 Dec 2026): what one write leaves in the bucket, and the way back into Firestore.
// ⚠️ The shell (functions/bookings-backup.js) is read as text: CI does not install firebase-functions here.
// ⚠️ FAKE CUSTOMERS ONLY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BACKUP_BUCKET, alreadySaved, backupFile, toPlain } from '../functions/bookings-backup-model.js';
import { fromRest, toRest } from '../scripts/bookings-backup.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-29T08:00:00Z');
const stamp = iso => ({ toDate: () => new Date(iso) });
const booking = (over = {}) => ({
  bakery: 'loc-1', customerName: 'Mario Prova', phone: '', date: '2026-12-31', time: '20:00', number: 7, total: 22.5, deposit: null,
  lines: [{ name: 'Scacciata', qty: 1, unitPrice: 22.5, note: 'senza olive' }], createdAt: stamp('2026-12-28T21:00:00Z'), ...over,
});
const write = over => backupFile({ lid: 'loc-1', id: 'b1', before: null, after: null, time: '2026-12-29T08:00:00.123Z', eventId: 'e1', ...over }, NOW);

test('a booking created, changed and deleted each leaves its own file', () => {
  const kinds = [write({ after: booking() }), write({ before: booking(), after: booking({ time: '19:00' }) }), write({ before: booking() })];
  assert.deepEqual(kinds.map(file => JSON.parse(file.body).change), ['created', 'changed', 'deleted']);
  assert.equal(new Set(kinds.map(file => file.name)).size, 3);
  // A change keeps the NEW version (the old one has its own file); a deletion keeps the booking as it was.
  assert.equal(JSON.parse(kinds[1].body).booking.time, '19:00');
  assert.equal(JSON.parse(kinds[2].body).booking.customerName, 'Mario Prova');
});

test('the file name says venue, day, booking and moment, and never the customer', () => {
  const { name } = write({ after: booking() });
  assert.equal(name, 'locations/loc-1/2026-12-31/b1/2026-12-29T08:00:00.123Z-created-e1.json');
  assert.ok(!name.includes('Mario'));
});

test('the 30 days run from the booking\'s own day, also for one taken months ahead', () => {
  assert.equal(write({ after: booking({ date: '2027-04-04' }) }).customTime, '2027-04-04T12:00:00.000Z');
});

test('a day that cannot be read still gets a time to be deleted', () => {
  for (const date of [undefined, '', '31/12/2026', '2026-99-99', 7]) {
    const file = write({ after: booking({ date }) });
    assert.equal(file.customTime, NOW.toISOString());
    assert.match(file.name, /\/no-day\//);
  }
});

test('the 30-day clean-up\'s own deletions are not copied, a deletion by hand is', () => {
  assert.equal(write({ before: booking({ date: '2026-11-28' }) }), null);
  assert.notEqual(write({ before: booking({ date: '2026-11-29' }) }), null);
  assert.equal(write({}), null);
});

test('the same event delivered twice is one file, and «already there» is a success', () => {
  assert.equal(write({ after: booking() }).name, write({ after: booking() }).name);
  assert.equal(alreadySaved({ code: 412 }), true);
  for (const err of [{ code: 403 }, { code: 404 }, new Error('x'), null]) assert.equal(alreadySaved(err), false);
});

test('a booking comes back exactly as it was: numbers, empty values and server times', () => {
  const kept = JSON.parse(write({ after: booking() }).body).booking;
  const rest = toRest(kept).mapValue.fields;
  assert.deepEqual(rest.createdAt, { timestampValue: '2026-12-28T21:00:00.000Z' });
  assert.deepEqual(rest.number, { integerValue: '7' });
  assert.deepEqual(rest.total, { doubleValue: 22.5 });
  assert.deepEqual(rest.deposit, { nullValue: null });
  assert.deepEqual(fromRest(toRest(kept)), kept);
  assert.deepEqual(toPlain({ a: [null, true, 0] }), { a: [null, true, 0] });
});

test('the shell: every write, retried, never overwriting, and nothing personal in the log', () => {
  const code = read('functions/bookings-backup.js').replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /onDocumentWritten\(\s*\{[^}]*document: 'locations\/\{lid\}\/bookings\/\{id\}', retry: true/);
  assert.match(code, /ifGenerationMatch: 0/);
  assert.match(code, /metadata: \{ customTime: file\.customTime \}/);
  assert.deepEqual(code.match(/logger\.\w+\(.*\)/g), ["logger.error('Booking backup failed', { location: lid, code: err?.code ?? 'unknown' })"]);
  assert.match(read('functions/index.js'), /^export \{ backupBooking \} from '\.\/bookings-backup\.js';/m);
});

test('the bucket the docs tell to make is the one the function writes to, with the 30-day rule', () => {
  const doc = read('docs/bookings-backup.md');
  assert.ok(doc.includes(`gs://${BACKUP_BUCKET}`));
  assert.ok(JSON.parse(read('scripts/bookings-backup-lifecycle.json')).rule.some(rule => rule.action.type === 'Delete' && rule.condition.daysSinceCustomTime === 31));
});
