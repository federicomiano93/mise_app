// bookings-backup.mjs — reads the second copy of the bookings (functions/bookings-backup.js) and puts a booking back.
//
//   node scripts/bookings-backup.mjs --list <venue> <YYYY-MM-DD>   every version of the bookings of that day, oldest first
//   node scripts/bookings-backup.mjs --show <file>                 one version, in full
//   node scripts/bookings-backup.mjs --restore <file>              puts that version back, ONLY if the booking is not there now
//   node scripts/bookings-backup.mjs --snapshot <venue>            copies today's bookings of a venue (once, when it goes live)
//
// ⚠️ PRODUCTION, with the owner's own Google login (`gcloud auth login`), as scripts/read-feedback.mjs. It never overwrites a
// booking and never deletes anything. ⚠️ It prints customers' names on screen: never paste its output anywhere public.
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { BACKUP_BUCKET, backupFile } from '../functions/bookings-backup-model.js';

const PROJECT = 'bakery-app-ebf90';
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const STORE = 'https://storage.googleapis.com';
const VENUE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const FILE_RE = /^locations\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[^/]+\.json$/;
const BOOKING_RE = /^locations\/[A-Za-z0-9_-]+\/bookings\/[A-Za-z0-9_-]+$/;

// A plain value of the copy as Firestore's REST writes it.
export function toRest(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toRest) } };
  if (typeof value.$time === 'string') return { timestampValue: value.$time };
  return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, toRest(inner)])) } };
}

// The other way round, for the snapshot.
export function fromRest(value) {
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, inner]) => [key, fromRest(inner)]));
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(fromRest);
  if ('integerValue' in value) return Number(value.integerValue);
  if ('timestampValue' in value) return { $time: value.timestampValue };
  return Object.values(value)[0] ?? null;
}

function accessToken() {
  const out = execSync('gcloud auth print-access-token', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 }).trim();
  if (!/^[\w.\-~+/]+=*$/.test(out)) throw new Error('gcloud could not print an access token — run `gcloud auth login`.');
  return out;
}

async function main([command, first, second]) {
  const headers = { Authorization: `Bearer ${accessToken()}`, 'x-goog-user-project': PROJECT };
  const call = async (url, init = {}) => {
    const res = await fetch(url, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${init.method ?? 'GET'}: Google answered ${res.status}${res.status === 409 ? ' — the booking is there already, nothing was written' : ''}`);
    return res.json();
  };
  const read = async file => {
    if (!FILE_RE.test(file ?? '')) throw new Error('Not a file of the copy: take its name from --list.');
    return call(`${STORE}/storage/v1/b/${BACKUP_BUCKET}/o/${encodeURIComponent(file)}?alt=media`);
  };

  if (command === '--list' && VENUE_RE.test(first ?? '') && DAY_RE.test(second ?? '')) {
    const files = [];
    let page = '';
    do {
      const answer = await call(`${STORE}/storage/v1/b/${BACKUP_BUCKET}/o?prefix=${encodeURIComponent(`locations/${first}/`)}&pageToken=${encodeURIComponent(page)}`);
      files.push(...(answer.items ?? []).map(item => item.name));
      page = answer.nextPageToken ?? '';
    } while (page);
    // Every version of a booking that was ever on that day: one moved since is found from either day.
    const folderOf = file => file.slice(0, file.lastIndexOf('/') + 1);
    const folders = new Set(files.filter(file => file.includes(`_${second}_`)).map(folderOf));
    const versions = await Promise.all(files.filter(file => folders.has(folderOf(file))).map(async file => ({ file, ...(await read(file)) })));
    versions.sort((a, b) => a.time.localeCompare(b.time));
    for (const { file, change, time, booking } of versions) console.log(`${time}  ${change.padEnd(8)}  ${booking.date} ${booking.time}  N. ${booking.number}  ${booking.customerName}\n    ${file}`);
    console.log(`${versions.length} versions.`);
  } else if (command === '--show') {
    console.log(JSON.stringify(await read(first), null, 2));
  } else if (command === '--restore') {
    const { path, booking } = await read(first);
    if (!BOOKING_RE.test(path)) throw new Error('This file does not hold a booking.');
    const cut = path.lastIndexOf('/');
    // ⚠️ createDocument, never a patch: Google refuses it (409) when the booking exists.
    await call(`${DOCS}/${path.slice(0, cut)}?documentId=${path.slice(cut + 1)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: toRest(booking).mapValue.fields }),
    });
    console.log(`Put back: N. ${booking.number}, ${booking.date} ${booking.time}.`);
  } else if (command === '--snapshot' && VENUE_RE.test(first ?? '')) {
    let page = '';
    let saved = 0;
    do {
      const answer = await call(`${DOCS}/locations/${first}/bookings?pageSize=300&pageToken=${encodeURIComponent(page)}`);
      for (const doc of answer.documents ?? []) {
        const file = backupFile({ lid: first, id: doc.name.split('/').pop(), before: null, after: fromRest({ mapValue: { fields: doc.fields } }), time: doc.updateTime, eventId: 'snapshot' });
        const res = await fetch(`${STORE}/upload/storage/v1/b/${BACKUP_BUCKET}/o?uploadType=multipart&ifGenerationMatch=0`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'multipart/related; boundary=mise' },
          body: `--mise\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ name: file.name, customTime: file.customTime })}\r\n--mise\r\nContent-Type: application/json\r\n\r\n${file.body}\r\n--mise--`,
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok && res.status !== 412) throw new Error(`POST: Google answered ${res.status}`);
        saved += 1;
      }
      page = answer.nextPageToken ?? '';
    } while (page);
    console.log(`${saved} bookings copied.`);
  } else {
    throw new Error('Use --list <venue> <day>, --show <file>, --restore <file> or --snapshot <venue>.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exitCode = 1; });
}
