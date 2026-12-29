// The second copy of the bookings (29 Dec 2026): what one write leaves in the bucket, and the way back into Firestore.
// ⚠️ The shell (functions/bookings-backup.js) is read as text: CI does not install firebase-functions here.
// ⚠️ FAKE CUSTOMERS ONLY.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BACKUP_BUCKET, WAITS, alreadySaved, backupFile, bookingFolder, isCleanUp, saveWithRetries, toPlain } from '../functions/bookings-backup-model.js';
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
  assert.equal(name, 'locations/loc-1/b1/2026-12-29T08:00:00.123Z_2026-12-31_created_e1.json');
  assert.ok(!name.includes('Mario'));
});

test('the 30 days run from the booking\'s own day, also for one taken months ahead', () => {
  assert.equal(write({ after: booking({ date: '2027-04-04' }) }).customTime, '2027-04-04T12:00:00.000Z');
});

test('a day that cannot be read still gets a time to be deleted', () => {
  for (const date of [undefined, '', '31/12/2026', '2026-99-99', '2026-02-30', 7]) {
    const file = write({ after: booking({ date }) });
    assert.equal(file.customTime, NOW.toISOString());
    assert.match(file.name, /_no-day_/);
  }
});

test('the 30-day clean-up is told from a deletion by hand, a change and a new booking', () => {
  assert.equal(isCleanUp({ before: booking({ date: '2026-11-28' }), after: null }, NOW), true);
  assert.equal(isCleanUp({ before: booking({ date: '2026-11-29' }), after: null }, NOW), false);
  assert.equal(isCleanUp({ before: booking({ date: 'nonsense' }), after: null }, NOW), false);
  assert.equal(isCleanUp({ before: booking({ date: '2026-11-28' }), after: booking({ date: '2026-11-28' }) }, NOW), false);
  assert.equal(isCleanUp({ before: null, after: null }, NOW), false);
  assert.equal(write({}), null);
});

test('a booking moved to another day keeps one folder, and no booking\'s folder holds another\'s', () => {
  const before = write({ after: booking({ date: '2027-04-04' }) });
  const after = write({ before: booking({ date: '2027-04-04' }), after: booking({ date: '2027-01-05' }) });
  for (const file of [before, after]) assert.ok(file.name.startsWith(bookingFolder('loc-1', 'b1')));
  assert.ok(!bookingFolder('loc-1', 'b12').startsWith(bookingFolder('loc-1', 'b1')));
});

test('a copy that fails is tried again, for less than the function may run; one already there is done', async () => {
  const waited = [];
  let calls = 0;
  await saveWithRetries(async () => { calls += 1; if (calls < 3) throw Object.assign(new Error('x'), { code: 503 }); }, async s => { waited.push(s); });
  assert.deepEqual([calls, waited], [3, [2, 8]]);
  calls = 0;
  await saveWithRetries(async () => { calls += 1; throw Object.assign(new Error('x'), { code: 412 }); }, async () => assert.fail('waited'));
  assert.equal(calls, 1);
  await assert.rejects(saveWithRetries(async () => { throw Object.assign(new Error('x'), { code: 403 }); }, async () => {}), { code: 403 });
  assert.ok(WAITS.reduce((sum, s) => sum + s, 0) <= 240);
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

test('the shell: every write, never overwriting, nothing personal in the log, and no option that stops the deploy', () => {
  const code = read('functions/bookings-backup.js').replace(/^\s*\/\/.*$/gm, '');
  assert.match(code, /onDocumentWritten\(\s*\{[^}]*document: 'locations\/\{lid\}\/bookings\/\{id\}', timeoutSeconds: 300/);
  // ⚠️ firebase-tools refuses a NEW function with `retry` in a deploy nobody is there to answer (read in 15.34.2), and with it every other function's.
  assert.doesNotMatch(code, /\bretry\b/);
  assert.match(code, /deleteFiles\(\{ prefix: bookingFolder\(lid, id\)/);
  assert.match(code, /ifGenerationMatch: 0/);
  assert.match(code, /metadata: \{ customTime: file\.customTime \}/);
  assert.deepEqual(code.match(/logger\.\w+\(.*\)/g), ["logger.error(what, { location: lid, code: err?.code ?? 'unknown' })"]);
  assert.match(read('functions/index.js'), /^export \{ backupBooking \} from '\.\/bookings-backup\.js';/m);
});

test('the bucket the docs tell to make is the one the function writes to, with the 30-day rule', () => {
  const doc = read('docs/bookings-backup.md');
  assert.ok(doc.includes(`gs://${BACKUP_BUCKET}`));
  assert.ok(JSON.parse(read('scripts/bookings-backup-lifecycle.json')).rule.some(rule => rule.action.type === 'Delete' && rule.condition.daysSinceCustomTime === 31));
});
