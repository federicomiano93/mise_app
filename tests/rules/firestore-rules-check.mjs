// firestore-rules-check.mjs — prove the Orders security rules accept every write
// the app really makes, and reject everything else.
//
// Run it, emulator and all, with:
//   npm run test:rules:emulated
// or, against an emulator you already have running under the same project id:
//   npm run test:rules
//
// It also runs in CI on every push — see .github/workflows/test.yml.
//
// WHY THIS EXISTS. The four Orders collections used to validate nothing but
// `bakery == 'main'`. Tightening them is dangerous in one specific way: suppliers,
// ingredients and drafts are written with setDoc(merge: true), and on an update
// Firestore evaluates rules against the FULL MERGED document. So a retired field
// still sitting on a live document — and production really does carry
// notifyHoursBefore and weekId — makes keys().hasOnly() reject every future write
// to it. The failure is silent at the database level and permanent. These tests
// pin exactly that: the legacy shapes must stay writable.
//
// HOW IT WORKS, and why there are no dependencies:
//   * Seeding uses `Authorization: Bearer owner`, which the emulator treats as
//     admin — rules are skipped. That is the only way to plant a legacy shape the
//     new rules would themselves refuse.
//   * Assertions use a real anonymous ID token minted from the Auth emulator, so
//     rules ARE enforced, exactly as in the browser.
//   * Everything is hardcoded to 127.0.0.1. It can never reach production.
//
// FIDELITY NOTE. setDoc(merge:true) is reproduced as PATCH + updateMask listing the
// payload's TOP-LEVEL keys. The SDK deep-merges nested maps where a top-level mask
// replaces them wholesale — immaterial here, because rules only ever see the
// post-write document, and the property under test ("fields outside the mask
// survive, so hasOnly sees them") is reproduced exactly.
//
// Deliberately NOT named *.test.mjs: `node --test` auto-discovers that pattern, and
// the `test` job has no emulator. This suite has its own CI job, which does — see
// .github/workflows/test.yml. Keep the naming as it is.

import { toFields, wipe, seedDoc, readDoc, requireEmulators, PROJECT, FIXTURE } from './seed-emulator.mjs';
import { deflateSync } from 'node:zlib';

// PROJECT is imported, never re-declared: two independent defaults for the same id
// would drift, and the day they did, this file and the seeder would be writing into
// two different namespaces inside the emulator.
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake';

// ── Accounts ─────────────────────────────────────────────────────────────────
// Real email/password accounts from the Auth emulator, because that is what the
// app uses now. Anonymous sign-in is gone: it was the reason anyone who knew the
// address could read everything.
async function account(label) {
  const res = await fetch(AUTH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
      password: 'password-for-tests',
      returnSecureToken: true,
    }),
  });
  const body = await res.json();
  if (!body.idToken) throw new Error(`Sign-up failed: ${JSON.stringify(body).slice(0, 200)}`);
  return { uid: body.localId, token: body.idToken };
}

// ALICE belongs to location 'main' and uses the whole app; the scenarios below
// run as her. BOB belongs to 'trattoria-x' and uses ORDERS ONLY; he exists to
// prove what he CANNOT reach. NOBODY has an account but no access document.
let ALICE = null, BOB = null, NOBODY = null;

// SAM works at 'main' and is explicitly STAFF. LEGACY also works at 'main' and
// has NO `roles` field at all — the shape of every users document in production
// until the backfill runs, and the one that has to answer 'staff' cleanly
// rather than throw. They are two accounts and not one on purpose: "written
// down as staff" and "nobody has said" must be proved to behave the same, or
// the backfill becomes load-bearing for safety instead of for convenience.
let SAM = null, LEGACY = null;

// MAYA runs 'main' as its MANAGER. She is the third role, and the checks that
// name her are the ones this account exists for: she must be able to do
// everything ALICE can do INSIDE the location — deleting included — and must be
// refused nothing that SAM is allowed. The one thing she may not do never
// reaches these rules at all: hiring is functions/onboarding.js.
//
// ⚠️ SHE ALSO PROVES SHE CAN GET IN. Membership and role are the same value, so
// an unrecognised 'manager' would not demote her — it would lock her out of the
// location entirely, which is a different and much louder failure.
let MAYA = null;

// The two partial owners (Federico, 1 Nov 2026): the sales side only, the kitchen only.
let SALES = null, KITCHEN = null;

// CLIENT_A and CLIENT_B are ORDERING accounts: wholesale customers, the first people
// outside the business ever to hold an account here. They have no users/{uid}
// document at all — only a client-accounts document inside one location — so every
// rule written for staff must refuse them without having been told about them.
let CLIENT_A = null, CLIENT_B = null;

let TOKEN = null;
const asUser = () => ({ Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' });
const asAccount = who => ({ Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' });
const noAuth = () => ({ 'Content-Type': 'application/json' });

// wipe() empties the database, so the access documents have to go back in after
// every scenario — without them, every check would fail for the wrong reason.
async function seedAccess() {
  // ALICE is the OWNER of main: most checks below run as her and expect the full
  // set of powers, including the deletes that isOwner() now guards.
  await seedDoc(`users/${ALICE.uid}`, { locations: { main: 'owner' } });
  // ⚠️ BOB DELIBERATELY HAS NO `roles` FIELD AT ALL. That is not laziness — it is
  // the shape of EVERY users document in production until the backfill runs, and
  // roleIn() has to answer 'staff' for it cleanly rather than throw.
  await seedDoc(`users/${BOB.uid}`, { locations: { 'trattoria-x': true } });
  // ⚠️ SAM's membership is a plain `true`, which is EXACTLY what every users
  // document in production says today. He is not a contrived case: he is the
  // whole database on the morning the rules land, and he must be able to work.
  await seedDoc(`users/${SAM.uid}`, { locations: { main: true } });
  // LEGACY starts the same and gets rewritten inside the roles scenario to try
  // the values that must grant nothing.
  await seedDoc(`users/${LEGACY.uid}`, { locations: { main: true } });
  // MAYA runs 'main'. The value is the membership AND the role, so this single
  // line is what lets her in and what gives her the deletes.
  await seedDoc(`users/${MAYA.uid}`, { locations: { main: 'manager' } });
  await seedDoc(`users/${SALES.uid}`, { locations: { main: 'owner-sales' } });
  await seedDoc(`users/${KITCHEN.uid}`, { locations: { main: 'owner-kitchen' } });
    await seedDoc('locations/main', { name: 'The Italian Club Bakery' });
  // ⚠️ EVERY SECTION THE VENUE DOES NOT USE MUST BE LISTED false, INCLUDING NEW
  // ONES. sectionOn() defaults to TRUE for a key that is not there, so a section
  // added to the app after this document was written is silently switched on —
  // here, and in production, for exactly the same reason. Forgetting `pastries`
  // below does not fail loudly: it quietly makes BOB a Pastries user and the
  // "an orders-only location is refused…" checks start passing for the wrong
  // reason. The fix in production is the same one line, typed in the console.
  await seedDoc('locations/trattoria-x', {
    name: 'Trattoria X',
    sections: { orders: true, calculator: false, catalogue: false, pastries: false, foodcost: false },
  });
}

// ── The four write shapes the app uses, over REST ────────────────────────────

// setDoc(ref, data, { merge: true })  →  saveDoc()
function mergeWrite(path, data, headers = asUser()) {
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  return fetch(`${FS}/${path}?${mask}`, {
    method: 'PATCH', headers, body: JSON.stringify({ fields: toFields(data) }),
  });
}

// setDoc(ref, data)  →  replaceDoc() and the transaction's tx.set()
function wholeWrite(path, data, headers = asUser()) {
  return fetch(`${FS}/${path}`, {
    method: 'PATCH', headers, body: JSON.stringify({ fields: toFields(data) }),
  });
}

// updateDoc with deleteField() on dotted paths  →  clearFields() / clearSupplier()
// The deleted paths go in the MASK but not in the body, which is what deletes them.
function clearWrite(path, patch, deletePaths, headers = asUser()) {
  const mask = [...Object.keys(patch), ...deletePaths]
    .map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  return fetch(`${FS}/${path}?${mask}`, {
    method: 'PATCH', headers, body: JSON.stringify({ fields: toFields(patch) }),
  });
}

// setDoc(ref, data, { mergeFields: [...] })  →  saveFields(): only the named DOTTED paths are
// written, each one whole — the mask names them, the body carries them nested.
function pathWrite(path, data, maskPaths, headers = asUser()) {
  const mask = maskPaths.map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  return fetch(`${FS}/${path}?${mask}`, {
    method: 'PATCH', headers, body: JSON.stringify({ fields: toFields(data) }),
  });
}

// addDoc()  →  createDoc()
function createWrite(collection, data, headers = asUser()) {
  return fetch(`${FS}/${collection}`, {
    method: 'POST', headers, body: JSON.stringify({ fields: toFields(data) }),
  });
}

// deleteDoc()  →  removeDoc()
function deleteWrite(path, headers = asUser()) {
  return fetch(`${FS}/${path}`, { method: 'DELETE', headers });
}

// ── Tiny assertion harness ───────────────────────────────────────────────────
let passed = 0;
const failures = [];

async function expectAllowed(label, run) {
  const res = await run();
  // ⚠️ The answer is let go of: a big one left unread (200 food cost targets) holds its connection open, and the suite never exits.
  if (res.ok) { passed++; await res.body?.cancel(); return; }
  failures.push(`ALLOW expected — ${label}\n      got ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function expectDenied(label, run) {
  const res = await run();
  // A rules refusal is 403. A 400 means the REQUEST was malformed, which would be a
  // bug in this harness masquerading as a passing test — so it is called out.
  if (res.status === 403) { passed++; await res.body?.cancel(); return; }
  if (res.ok) { failures.push(`DENY expected — ${label}\n      but the write SUCCEEDED (${res.status})`); return; }
  failures.push(`DENY expected — ${label}\n      got ${res.status} (not 403): ${(await res.text()).slice(0, 200)}`);
}

// ⚠️ A REFUSAL AND A CRASH ARE BOTH 403, AND IN THIS RULESET THEY ARE THE SAME
// THING — which is worth knowing before the next person loses an afternoon to it.
//
// A helper was written here that insisted a denial be an ANSWER and not an
// evaluation error, on the reasoning that a security rule whose failure mode
// nobody can explain is not finished. It reported thirteen failures against the
// new owner-gated rules. Ten reformulations later, the CONTROL check below —
// pointed at `orders-history`, whose delete rule was NOT touched and still reads
// plain canUse() — failed identically. Every rule in this file that reads a
// document refuses by raising an evaluation error, and always has; production
// has behaved this way for months.
//
// So the standard was wrong, not the code: expectDenied() is the right gate, and
// a 403 is a 403. The lesson kept here is the one that cost the time — when a
// new check fails, aim the same check at code that has always worked BEFORE
// concluding the new code is broken.

function check(label, condition) {
  if (condition) { passed++; return; }
  failures.push(`STATE wrong — ${label}`);
}

const bigString = n => 'x'.repeat(n);

// ── Scenarios ────────────────────────────────────────────────────────────────
async function suppliers() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/suppliers/SUP_LEGACY', FIXTURE.suppliers.SUP_LEGACY);
  await seedDoc('locations/main/suppliers/SUP_MODERN', FIXTURE.suppliers.SUP_MODERN);

  // THE ONE THAT MATTERS: Deactivate on a supplier that still carries the retired
  // field and has no orderDays. This is the write that a naive hasOnly() breaks.
  await expectAllowed('Deactivate a pre-6-Jul supplier (notifyHoursBefore: null, no orderDays)',
    () => mergeWrite('locations/main/suppliers/SUP_LEGACY', { active: false, bakery: 'main' }));

  await seedDoc('locations/main/suppliers/SUP_NUM', { ...FIXTURE.suppliers.SUP_LEGACY, notifyHoursBefore: 12 });
  await expectAllowed('Deactivate a supplier whose notifyHoursBefore is a number',
    () => mergeWrite('locations/main/suppliers/SUP_NUM', { active: false, bakery: 'main' }));

  await expectAllowed('save the whole supplier form onto a legacy document', () =>
    mergeWrite('locations/main/suppliers/SUP_LEGACY', {
      name: 'Aldo Legacy Foods', category: 'Dry goods', phone: '447700900123',
      email: 'orders@aldolegacy.example', deliveryDays: ['Tuesday'],
      orderDays: ['Monday'], active: true, bakery: 'main',
    }));

  const after = await readDoc('locations/main/suppliers/SUP_LEGACY');
  check('notifyHoursBefore survives a full-form merge (it must, or hasOnly would be wrong)',
    Boolean(after?.fields?.notifyHoursBefore));

  await expectAllowed('create a brand-new supplier', () =>
    createWrite('locations/main/suppliers', {
      name: 'New Co', category: '', phone: '', email: '',
      deliveryDays: [], orderDays: [], active: true, bakery: 'main',
    }));

  await expectAllowed('save a supplier with the name to show (shortName)', () =>
    mergeWrite('locations/main/suppliers/SUP_MODERN', { shortName: 'Aldo', bakery: 'main' }));
  await expectAllowed('clear the name to show (empty shortName)', () =>
    mergeWrite('locations/main/suppliers/SUP_MODERN', { shortName: '', bakery: 'main' }));
  await expectAllowed('save a supplier VAT number', () =>
    mergeWrite('locations/main/suppliers/SUP_MODERN', { vatNumber: 'IT00000000077', bakery: 'main' }));
  await expectAllowed('clear the VAT number', () =>
    mergeWrite('locations/main/suppliers/SUP_MODERN', { vatNumber: '', bakery: 'main' }));
  await expectDenied('a VAT number long enough to be a payload',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { vatNumber: bigString(31), bakery: 'main' }));
  await expectDenied('a VAT number sent as a number',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { vatNumber: 2903820872, bakery: 'main' }));
  await expectDenied('a 500-character name to show',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { shortName: bigString(500), bakery: 'main' }));
  await expectDenied('a name to show that is not text',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { shortName: 42, bakery: 'main' }));

  await expectDenied('an unknown key on a supplier',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { evil: 'x', bakery: 'main' }));
  await expectDenied('a supplier stamped with the wrong bakery',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { active: true, bakery: 'other' }));
  await expectDenied('a supplier write with no authentication',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { active: true, bakery: 'main' }, noAuth()));
  await expectDenied('a 5000-character supplier name',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { name: bigString(5000), bakery: 'main' }));
  await expectDenied('50 order days on a supplier',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { orderDays: Array(50).fill('Monday'), bakery: 'main' }));
  await expectDenied('deliveryDays sent as a string instead of a list',
    () => mergeWrite('locations/main/suppliers/SUP_MODERN', { deliveryDays: 'Monday', bakery: 'main' }));

  await expectAllowed('delete a supplier', () => deleteWrite('locations/main/suppliers/SUP_MODERN'));
}

async function ingredients() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/ingredients/ING_LEGACY', FIXTURE.ingredients.ING_LEGACY);
  await seedDoc('locations/main/ingredients/ING_MODERN', FIXTURE.ingredients.ING_MODERN);

  await expectAllowed('Deactivate a pre-v1.10.0 ingredient (no brand, no weight)',
    () => mergeWrite('locations/main/ingredients/ING_LEGACY', { active: false, bakery: 'main' }));

  // The technical-sheet reminder (29 Nov 2026): two values and null, nothing else.
  await expectAllowed('mark an ingredient as waiting for its technical sheet', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { sheetStatus: 'waiting', bakery: 'main' }));
  await expectAllowed('mark an ingredient as to verify on the original', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { sheetStatus: 'verify', bakery: 'main' }));
  await expectAllowed('clear the technical-sheet reminder', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { sheetStatus: null, bakery: 'main' }));
  await expectDenied('an unknown technical-sheet state',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { sheetStatus: 'done', bakery: 'main' }));
  await expectDenied('a technical-sheet state that is not a string',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { sheetStatus: true, bakery: 'main' }));

  await expectAllowed('save the whole ingredient form', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      name: 'Bacon', supplierId: 'SUP_MODERN', brand: 'Galbani', weight: '2.27kg',
      category: 'Other', unit: 'casse', active: true, bakery: 'main',
    }));

  await expectAllowed('create a brand-new ingredient', () =>
    createWrite('locations/main/ingredients', {
      name: 'Olives', supplierId: 'SUP_MODERN', brand: '', weight: '',
      category: 'Other', unit: '', active: true, bakery: 'main',
    }));

  // ── The name the app shows (2 Oct 2026) ──
  await expectAllowed('an ingredient with the name to show (shortName)', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: 'Flour', bakery: 'main' }));
  await expectAllowed('…cleared back to empty', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: '', bakery: 'main' }));
  await expectAllowed('…a 60-character name to show', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: bigString(60), bakery: 'main' }));
  await expectDenied('a 61-character name to show on an ingredient',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: bigString(61), bakery: 'main' }));
  await expectDenied('a name to show on an ingredient that is not text',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: 42, bakery: 'main' }));
  await mergeWrite('locations/main/ingredients/ING_MODERN', { shortName: '', bakery: 'main' });
  await expectAllowed('an ingredient with the supplier article code', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCode: 'FAR-00-25', bakery: 'main' }));
  await expectAllowed('clear the supplier article code', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCode: '', bakery: 'main' }));
  await expectDenied('a supplier article code longer than 60',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCode: bigString(61), bakery: 'main' }));
  await expectDenied('a supplier article code sent as a number',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCode: 12345, bakery: 'main' }));
  // «Un ingrediente, più confezioni» (5 Oct 2026): the article codes of its other packs.
  await expectAllowed('an ingredient with the codes of its other packs', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCodes: ['ZEUS-1', 'PEG-5'], bakery: 'main' }));
  await expectAllowed('…none any more', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCodes: [], bakery: 'main' }));
  await expectAllowed('…exactly 20', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCodes: Array.from({ length: 20 }, (_, i) => 'C' + i), bakery: 'main' }));
  await expectDenied('…but not 21',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCodes: Array.from({ length: 21 }, (_, i) => 'C' + i), bakery: 'main' }));
  await expectDenied('the other codes must be a list, not text',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { supplierCodes: 'ZEUS-1,PEG-5', bakery: 'main' }));
  // «Nome in fattura» (7 Oct 2026): the invoice's own description, written by the import.
  await expectAllowed('an ingredient with its name on the invoice', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: 'FARINA TIPO 00 SACCO KG 25', bakery: 'main' }));
  await expectAllowed('…cleared back to empty', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: '', bakery: 'main' }));
  await expectAllowed('…the longest description an invoice allows (1000)', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: bigString(1000), bakery: 'main' }));
  await expectDenied('a name on the invoice longer than 1000',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: bigString(1001), bakery: 'main' }));
  await expectDenied('a name on the invoice that is not text',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: 42, bakery: 'main' }));
  await mergeWrite('locations/main/ingredients/ING_MODERN', { invoiceName: '', bakery: 'main' });

  await expectDenied('an unknown key on an ingredient',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { evil: 'x', bakery: 'main' }));
  // ── Packaging is an item too (13 Sep 2026) ──
  await expectAllowed('an item filed as packaging',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'packaging', bakery: 'main' }));
  await expectAllowed('…and filed back as an ingredient',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'ingredient', bakery: 'main' }));
  await expectAllowed('…or with the kind cleared', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { kind: null, bakery: 'main' }));
  // ── Resale and Other are items too (14 Nov 2026, Mise 2) ──
  await expectAllowed('an item filed as resale (sold as it arrives)',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'resale', bakery: 'main' }));
  await expectAllowed('an item filed as other (cleaning, tools)',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'other', bakery: 'main' }));
  await expectAllowed('…a new item created as resale by an employee',
    () => createWrite('locations/main/ingredients', { bakery: 'main', name: 'Acqua naturale', kind: 'resale' }, asAccount(SAM)));
  await expectAllowed('…a new item created as other by an employee',
    () => createWrite('locations/main/ingredients', { bakery: 'main', name: 'Sgrassatore', kind: 'other' }, asAccount(SAM)));
  await expectDenied('…but not by a member of another venue',
    () => createWrite('locations/main/ingredients', { bakery: 'main', name: 'Acqua', kind: 'resale' }, asAccount(BOB)));
  await expectAllowed('…a new item created with no kind at all (absent means food)',
    () => createWrite('locations/main/ingredients', { bakery: 'main', name: 'Farina' }, asAccount(SAM)));
  await expectAllowed('…and an other item filed back as an ingredient',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'ingredient', bakery: 'main' }));
  await expectDenied('a kind nobody writes',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'box', bakery: 'main' }));
  await expectDenied('a kind spelt in capitals',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'Resale', bakery: 'main' }));
  await expectDenied('a kind with a space after it',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 'other ', bakery: 'main' }));
  await expectDenied('a kind sent as a number',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { kind: 1, bakery: 'main' }));
  await expectDenied('an ingredient stamped with the wrong bakery',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { active: true, bakery: 'other' }));
  await expectDenied('a 5000-character ingredient name',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { name: bigString(5000), bakery: 'main' }));
  await expectDenied('active sent as a string instead of a boolean',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { active: 'yes', bakery: 'main' }));

  // ── Prices on the ingredient ──
  // ⚠️⚠️ NOT ANY MORE (security audit, 23 Sep 2026). What an ingredient costs has
  // lived in ingredient-prices/{id}, behind canManage(…, 'foodcost'), since 12 Aug
  // 2026. The keys stay in the whitelist so every save can write them null and drain
  // the old values, but a NUMBER there let any employee who may edit ingredients put
  // a made-up price on one with no price document — and the app used it. The phone
  // still on pre-12-Aug code is refused; the compulsory update gate moves it on.
  await expectDenied('a price written onto the ingredient itself', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      priceUnit: 'kg', pricePerUnit: 7.2, packPrice: null, packSize: null,
      unitWeightKg: null, priceUpdatedAt: '2026-08-10T09:00:00.000Z', bakery: 'main',
    }));
  await expectDenied('an employee putting a price on an ingredient', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { pricePerUnit: 0.01, bakery: 'main' },
      asAccount(SAM)));
  // The control: the same employee still saves the ingredient, so the refusal above
  // is about the price and not about who is asking.
  await expectAllowed('…while the same employee still saves the ingredient itself', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { active: true, pricePerUnit: null, bakery: 'main' },
      asAccount(SAM)));
  await expectDenied('the pack fields a phone on the old code still sends', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      priceUnit: 'kg', pricePerUnit: 7.2, packPrice: 180, packSize: 25,
      unitWeightKg: null, priceUpdatedAt: '2026-08-10T09:00:00.000Z', bakery: 'main',
    }));
  await expectDenied('a per-piece price on the ingredient', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      priceUnit: 'pcs', pricePerUnit: 2.1, packPrice: null, packSize: null,
      unitWeightKg: 0.0035, priceUpdatedAt: '2026-08-10T09:00:00.000Z', bakery: 'main',
    }));

  // ⚠️ THE ONE THAT MAKES A PRICE REMOVABLE. These documents are merge-written, so
  // a field left OUT of the payload keeps its old value — "clear the price" can
  // only be said by writing null. Refuse null here and a wrong price entered once
  // could never be taken off the ingredient again.
  await expectAllowed('clear a price by writing nulls', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      priceUnit: null, pricePerUnit: null, packPrice: null, packSize: null,
      unitWeightKg: null, priceUpdatedAt: null, bakery: 'main',
    }));

  await expectDenied('a price unit that is not one of the three',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { priceUnit: 'crate', bakery: 'main' }));
  await expectDenied('a negative price',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { pricePerUnit: -7.2, bakery: 'main' }));
  await expectDenied('a price of zero',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { pricePerUnit: 0, bakery: 'main' }));
  await expectDenied('a pack size of zero — it is a divisor',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { packSize: 0, bakery: 'main' }));
  await expectDenied('a piece weight of zero — it is a divisor too',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { unitWeightKg: 0, bakery: 'main' }));
  await expectDenied('a price sent as text',
    () => mergeWrite('locations/main/ingredients/ING_MODERN', { pricePerUnit: '7.20', bakery: 'main' }));
  await expectDenied('a priceUpdatedAt long enough to be a payload',
    () => mergeWrite('locations/main/ingredients/ING_MODERN',
      { priceUpdatedAt: bigString(65), bakery: 'main' }));

  // ── Allergens and nutrition on the ingredient ──
  // ⚠️ THE CONTENTS OF THESE LISTS ARE NOT VALIDATED BY THE RULES AND CANNOT BE —
  // rules cannot look inside a list, the same limitation as `steps` on a recipe.
  // Which codes are legal is js/allergen-model.js's job, and it is tested there.
  // What is checked here is the SHAPE and the SIZE.
  await expectAllowed('an ingredient may declare its allergens and nutrition', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      allergens: ['gluten-wheat', 'milk'],
      mayContain: ['nuts-hazelnut'],
      allergensCheckedAt: '2026-08-11T09:00:00.000Z',
      nutrition: { kj: 1400, kcal: 330, fat: 1.2, saturates: 0.2, carbs: 70, sugars: 1.5, protein: 11, salt: 0.01 },
      bakery: 'main',
    }));

  // ⚠️ "CHECKED, CONTAINS NONE" IS A REAL ANSWER and must save: an empty list with
  // a stamp is how water and salt are declared, and refusing it would leave them
  // permanently "unknown" and block every label they appear in.
  await expectAllowed('checked, contains none of the 14', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      allergens: [], mayContain: [], allergensCheckedAt: '2026-08-11T09:00:00.000Z', bakery: 'main',
    }));

  // ⚠️ AND THE STAMP MUST BE REMOVABLE. These documents are merge-written, so a
  // field left out keeps its old value — "this was verified wrongly, un-verify it"
  // can only be said by writing an empty string. Refuse it and a mistaken
  // verification could never be taken back.
  await expectAllowed('un-verify an ingredient by clearing the stamp', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { allergensCheckedAt: '', bakery: 'main' }));

  // A nutrition value not filled in is null, and null is NOT zero.
  await expectAllowed('a half-filled nutrition table saves, with nulls', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      nutrition: { kj: null, kcal: 330, fat: null, saturates: null, carbs: null, sugars: null, protein: null, salt: null },
      bakery: 'main',
    }));

  // ⚠️ THE REGRESSION THAT MATTERS, the same one as `steps` and `endNote`: rules
  // land on every phone the instant they deploy while code arrives one device at a
  // time, so a phone still on the old build sends NONE of these and must keep
  // saving. Refuse that and every ingredient edit from an un-updated phone fails.
  await expectAllowed('an ingredient with none of the new fields still saves', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { name: 'Flour T45', bakery: 'main' }));

  await expectDenied('a runaway allergen list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN',
      { allergens: Array.from({ length: 41 }, (_, i) => 'a' + i), bakery: 'main' }));
  await expectDenied('a runaway may-contain list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN',
      { mayContain: Array.from({ length: 41 }, (_, i) => 'a' + i), bakery: 'main' }));
  await expectDenied('allergens sent as anything but a list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { allergens: 'milk', bakery: 'main' }));
  await expectDenied('a nutrition key nobody declared', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN',
      { nutrition: { kcal: 330, sodium: 0.4 }, bakery: 'main' }));
  await expectDenied('nutrition sent as anything but a map', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { nutrition: [330], bakery: 'main' }));
  await expectDenied('a stamp long enough to be a payload', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { allergensCheckedAt: bigString(65), bakery: 'main' }));

  // ── The pack's own ingredient list, typed in so the app can read it ────────
  //
  // ⚠️ THE KEY LIST ON THIS COLLECTION IS CLOSED, so before these rules deployed an
  // ingredient carrying this field had its WHOLE save refused — not just the new
  // field. That is why the rules go out before the code, and why it is optional in
  // both directions: rules land on every phone instantly, code arrives per device.
  await expectAllowed('the pack ingredient list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', {
      packIngredients: 'Farina di GRANO tenero tipo 0, acqua, LATTE in polvere, sale.',
      bakery: 'main',
    }));
  // Clearing it must be possible — a pack gets re-read and the old text is wrong.
  await expectAllowed('clearing the pack ingredient list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packIngredients: '', bakery: 'main' }));
  await expectAllowed('an ingredient that has never carried one', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { name: 'Flour T45', bakery: 'main' }));
  await expectDenied('a pack list long enough to be a payload', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN',
      { packIngredients: bigString(4001), bakery: 'main' }));
  await expectDenied('the pack list sent as anything but text', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN',
      { packIngredients: ['grano'], bakery: 'main' }));

  // ── The word for one package (30 Sep 2026): «busta», «sacco». Optional text, at most 40. ──
  await expectAllowed('a package word on an ingredient, saved by a manager', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: 'busta', bakery: 'main' }, asAccount(MAYA)));
  await expectAllowed('…and by an employee', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: 'sacco', bakery: 'main' }, asAccount(SAM)));
  await expectAllowed('clearing it with an empty string', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: '', bakery: 'main' }, asAccount(SAM)));
  await expectAllowed('exactly 40 characters', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: bigString(40), bakery: 'main' }));
  await expectDenied('a package word of 41 characters', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: bigString(41), bakery: 'main' }));
  await expectDenied('a package word sent as a number', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: 5, bakery: 'main' }));
  await expectDenied('a package word sent as a list', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packUnit: ['busta'], bakery: 'main' }));

  // ── How many packages one carton holds (1 Oct 2026): a whole number 1–10000, or null. ──
  // Negative ones first: a check that only ever sends good data stays green with the rule gone.
  await expectDenied('a carton of nothing', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 0, bakery: 'main' }));
  await expectDenied('a carton of two and a half', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 2.5, bakery: 'main' }));
  await expectDenied('a carton count sent as text', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: '4', bakery: 'main' }));
  await expectDenied('a carton of more than 10000', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 10001, bakery: 'main' }));
  await expectDenied('a negative carton', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: -4, bakery: 'main' }));
  await expectAllowed('a carton of 4, saved by a manager', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 4, packUnit: 'busta', unit: 'cartone', bakery: 'main' }, asAccount(MAYA)));
  await expectAllowed('…and by an employee — it is product data, not money', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 6, bakery: 'main' }, asAccount(SAM)));
  await expectAllowed('exactly 10000', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: 10000, bakery: 'main' }));
  await expectAllowed('back to «Singola» with null', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { packCount: null, bakery: 'main' }));
  await expectAllowed('a document that never had the key stays writable', () =>
    mergeWrite('locations/main/ingredients/ING_MODERN', { name: 'Bacon', bakery: 'main' }));

  await expectAllowed('delete an ingredient', () => deleteWrite('locations/main/ingredients/ING_MODERN'));
}

// The append-only record of what an ingredient has cost. It is a SUBCOLLECTION,
// which inherits nothing from the rules of the document above it — without its own
// block every write here is refused by the default-deny at the bottom of the file.
async function ingredientPrices() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/ingredients/ING_MODERN', FIXTURE.ingredients.ING_MODERN);

  const PRICES = 'locations/main/ingredients/ING_MODERN/prices';
  const entry = (over = {}) => ({
    recordedAt: '2026-08-10T09:00:00.000Z',
    priceUnit: 'kg', pricePerUnit: 7.2,
    supplierId: 'SUP_MODERN', source: 'manual', bakery: 'main', ...over,
  });

  await expectAllowed('append a price to the history', () => createWrite(PRICES, entry()));
  await expectAllowed('append a second one — the history accumulates', () =>
    createWrite(PRICES, entry({ recordedAt: '2026-08-11T09:00:00.000Z', pricePerUnit: 7.6 })));
  await expectAllowed('a per-piece price records the piece weight', () =>
    createWrite(PRICES, entry({ priceUnit: 'pcs', pricePerUnit: 2.1, unitWeightKg: 0.0035 })));
  await expectAllowed('an ingredient bought without a supplier still records', () =>
    createWrite(PRICES, entry({ supplierId: '' })));

  // ⚠️ THE ROLLOUT CHECK, and the reason this rules change had to be deployed
  // BEFORE the code merged. The rate used to be derived from a pack price and a
  // pack size and both were REQUIRED here; a phone still on that code sends them,
  // a phone on the new code sends neither, and for a while both are in the two
  // kitchens at once. Whichever of the two this block refuses, somebody's price
  // silently fails to record.
  await expectAllowed('a price from a phone still on the old two-box form', () =>
    createWrite(PRICES, entry({ packPrice: 180, packSize: 25 })));
  await expectAllowed('a price from a phone that has updated', () =>
    createWrite(PRICES, entry({ recordedAt: '2026-08-12T09:00:00.000Z' })));

  // ⚠️ APPEND-ONLY IS THE WHOLE POINT. A history that can be rewritten afterwards
  // answers nothing about what was actually paid, and this is the record the margin
  // history will later be rebuilt from. Correcting a price means adding the
  // corrected one — which is also what really happened.
  await seedDoc(`${PRICES}/SEEDED`, entry());
  await expectDenied('editing a price already recorded',
    () => mergeWrite(`${PRICES}/SEEDED`, { pricePerUnit: 1, bakery: 'main' }));
  await expectDenied('replacing a price already recorded',
    () => wholeWrite(`${PRICES}/SEEDED`, entry({ pricePerUnit: 1 })));
  await expectDenied('deleting a price already recorded',
    () => deleteWrite(`${PRICES}/SEEDED`));

  // ── A price read from an invoice (3 Oct 2026, invoice import) ──
  // Its id is "inv-<SDI id>-<line>", so importing the same invoice twice aims at a
  // document that exists — an update, which the block denies. The server, not the app,
  // is what makes a second copy impossible.
  const fromInvoice = (over = {}) => entry({
    source: 'invoice', invoiceId: '18000000072', invoiceDate: '2026-08-31', invoiceQty: 25, ...over,
  });
  await expectAllowed('a price read from an invoice, under its invoice id', () =>
    wholeWrite(`${PRICES}/inv-18000000072-5`, fromInvoice()));
  await expectDenied('⚠️ the same invoice line imported a second time',
    () => wholeWrite(`${PRICES}/inv-18000000072-5`, fromInvoice()));
  await expectAllowed('another line of the same invoice', () =>
    wholeWrite(`${PRICES}/inv-18000000072-7`, fromInvoice({ pricePerUnit: 0.85 })));
  await expectAllowed('an invoice price that says which pack it was', () =>
    wholeWrite(`${PRICES}/inv-18000000072-8`, fromInvoice({ packLabel: 'Lievito pacco 1 kg' })));
  await expectDenied('a pack label longer than 120',
    () => wholeWrite(`${PRICES}/inv-18000000072-9`, fromInvoice({ packLabel: bigString(121) })));
  await expectDenied('a pack label that is not text',
    () => wholeWrite(`${PRICES}/inv-18000000072-9`, fromInvoice({ packLabel: 5 })));
  await expectAllowed('an invoice price with its pack article code', () =>
    wholeWrite(`${PRICES}/inv-18000000072-10`, fromInvoice({ packLabel: 'Lievito 1 kg', packCode: 'LV-1' })));
  await expectDenied('a pack code longer than 60',
    () => wholeWrite(`${PRICES}/inv-18000000072-11`, fromInvoice({ packCode: bigString(61) })));
  await expectAllowed('an invoice price without the quantity bought', () => {
    const e = fromInvoice({ invoiceId: '18000000073' }); delete e.invoiceQty;
    return wholeWrite(`${PRICES}/inv-18000000073-1`, e);
  });
  await expectDenied('an invoice price under a generated id',
    () => createWrite(PRICES, fromInvoice()));
  await expectDenied('an invoice price whose id names ANOTHER invoice',
    () => wholeWrite(`${PRICES}/inv-99999999999-5`, fromInvoice()));
  await expectDenied('an invoice id that is not digits (it is spliced into a pattern)',
    () => wholeWrite(`${PRICES}/inv-.*-5`, fromInvoice({ invoiceId: '.*' })));
  await expectDenied('an invoice price with no invoice id', () => {
    const e = fromInvoice(); delete e.invoiceId;
    return wholeWrite(`${PRICES}/inv-18000000074-1`, e);
  });
  await expectDenied('an invoice price with no invoice date', () => {
    const e = fromInvoice({ invoiceId: '18000000074' }); delete e.invoiceDate;
    return wholeWrite(`${PRICES}/inv-18000000074-1`, e);
  });
  await expectDenied('an invoice date that is not YYYY-MM-DD',
    () => wholeWrite(`${PRICES}/inv-18000000074-1`, fromInvoice({ invoiceId: '18000000074', invoiceDate: '31/08/2026' })));
  await expectDenied('an invoice quantity of zero',
    () => wholeWrite(`${PRICES}/inv-18000000074-1`, fromInvoice({ invoiceId: '18000000074', invoiceQty: 0 })));
  await expectDenied('a MANUAL price carrying invoice keys',
    () => createWrite(PRICES, entry({ invoiceId: '18000000075', invoiceDate: '2026-08-31' })));

  // A field left OUT, not sent as null: toValue() encodes undefined as an explicit
  // null, which is a different thing from absent and would test a different rule.
  const without = key => { const e = entry(); delete e[key]; return e; };

  await expectDenied('an unknown key on a price record',
    () => createWrite(PRICES, entry({ evil: 'x' })));
  await expectDenied('a price record with no date at all',
    () => createWrite(PRICES, without('recordedAt')));
  await expectDenied('a price record with an empty date',
    () => createWrite(PRICES, entry({ recordedAt: '' })));
  await expectDenied('a price record with no rate at all',
    () => createWrite(PRICES, without('pricePerUnit')));
  await expectDenied('a price record with no source',
    () => createWrite(PRICES, without('source')));
  await expectDenied('a rate of zero',
    () => createWrite(PRICES, entry({ pricePerUnit: 0 })));
  // Optional does not mean unchecked: a retired field is still validated when it
  // IS sent, or an old phone becomes the way to write junk into the archive.
  await expectDenied('a negative pack price',
    () => createWrite(PRICES, entry({ packPrice: -180 })));
  await expectDenied('a pack size of zero — it was a divisor',
    () => createWrite(PRICES, entry({ packSize: 0 })));
  await expectDenied('a pack price sent as text',
    () => createWrite(PRICES, entry({ packPrice: '180' })));
  await expectDenied('a price unit that is not one of the three',
    () => createWrite(PRICES, entry({ priceUnit: 'crate' })));
  await expectDenied('a source nobody writes',
    () => createWrite(PRICES, entry({ source: 'guessed' })));
  await expectDenied('a piece weight of zero',
    () => createWrite(PRICES, entry({ unitWeightKg: 0 })));
  await expectDenied('a supplierId long enough to be a payload',
    () => createWrite(PRICES, entry({ supplierId: bigString(201) })));
  await expectDenied('a price record stamped for another location',
    () => createWrite(PRICES, entry({ bakery: 'trattoria-x' })));
  await expectDenied('a signed-out device appends nothing',
    () => createWrite(PRICES, entry(), noAuth()));

  // ── Who may see a price ──
  // The design's rule: the ingredient LIST is read by Orders and by the Recipe
  // catalogue (which links a row to an ingredient to cost it), but it is still
  // WRITTEN only from Orders. trattoria-x is re-seeded here as a catalogue-only
  // venue to prove exactly that split — BOB's own location, so nothing about
  // crossing between locations is involved.
  await seedDoc('locations/trattoria-x', {
    name: 'Trattoria X',
    sections: { orders: false, calculator: false, catalogue: true, pastries: false, foodcost: false },
  });
  await seedDoc('locations/trattoria-x/ingredients/ING_X', {
    bakery: 'trattoria-x', name: 'Olive oil', supplierId: '', active: true,
  });
  const X_PRICES = 'locations/trattoria-x/ingredients/ING_X/prices';

  await seedDoc('locations/trattoria-x/suppliers/SUP_X', { bakery: 'trattoria-x', name: 'Theirs' });

  await expectAllowed('a catalogue-only venue may READ its own ingredients',
    () => fetch(`${FS}/locations/trattoria-x/ingredients/ING_X`, { headers: asAccount(BOB) }));
  // ⚠️ THIS CHECK WAS FLIPPED ON PURPOSE, and the reason is the whole point of
  // moving the price out of the ingredient. The history answers "what did we pay,
  // and when did it go up" — the same money the Food Cost screen is closed over.
  // Reading the ingredient LIST is the catalogue's job; reading what it COST is
  // not. BOB is an employee at a venue with foodcost off, so both halves of
  // canManage(lid, 'foodcost') refuse him.
  await expectDenied('…but NOT their price history',
    () => fetch(`${FS}/${X_PRICES}`, { headers: asAccount(BOB) }));
  // The chooser names the supplier so two similar articles can be told apart, so
  // the supplier LIST is readable on the same terms — and writable on the old ones.
  await expectAllowed('…and read the supplier list the chooser names',
    () => fetch(`${FS}/locations/trattoria-x/suppliers/SUP_X`, { headers: asAccount(BOB) }));
  await expectDenied('…but may not WRITE a supplier', () =>
    mergeWrite('locations/trattoria-x/suppliers/SUP_X',
      { name: 'Renamed', bakery: 'trattoria-x' }, asAccount(BOB)));
  await expectDenied('…but may not WRITE an ingredient', () =>
    mergeWrite('locations/trattoria-x/ingredients/ING_X',
      { pricePerUnit: 9, bakery: 'trattoria-x' }, asAccount(BOB)));
  await expectDenied('…nor append a price', () =>
    createWrite(X_PRICES, { ...entry(), bakery: 'trattoria-x' }, asAccount(BOB)));

  // A venue that uses neither section reaches nothing at all.
  await seedDoc('locations/trattoria-x', {
    name: 'Trattoria X',
    sections: { orders: false, calculator: true, catalogue: false, pastries: false, foodcost: false },
  });
  await expectDenied('a venue with neither Orders nor the catalogue reads no ingredients',
    () => fetch(`${FS}/locations/trattoria-x/ingredients/ING_X`, { headers: asAccount(BOB) }));
  await expectDenied('…and no price history',
    () => fetch(`${FS}/${X_PRICES}`, { headers: asAccount(BOB) }));
  await expectDenied('…and no supplier list',
    () => fetch(`${FS}/locations/trattoria-x/suppliers/SUP_X`, { headers: asAccount(BOB) }));

  // Isolation: prices are business data, and they stay inside their own location.
  await expectDenied('reading another location\'s price history',
    () => fetch(`${FS}/${X_PRICES}`, { headers: asAccount(ALICE) }));
  await expectDenied('writing a price into another location', () =>
    createWrite(X_PRICES, { ...entry(), bakery: 'trattoria-x' }, asAccount(ALICE)));
}

async function drafts() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/drafts/current', FIXTURE.draft);

  // THE OTHER ONE THAT MATTERS: the autosave writes onto a draft that still carries
  // the retired weekId. If this is refused, typing an order saves nothing.
  await expectAllowed('autosave onto a draft that still carries the retired weekId', () =>
    mergeWrite('locations/main/drafts/current', {
      entries: { ING_LEGACY: { qty: 3, stock: 1 } },
      days: { SUP_LEGACY: '2026-07-24' },
      updatedAt: new Date().toISOString(),
      bakery: 'main',
    }));

  // «Ordina da un altro fornitore»: a line carries `supplierId` INSIDE its entry. The rules look
  // only at the top-level keys and at `entries` being a map, so this needs no rules change — pinned
  // here so a future tightening of the entry shape cannot silently lock the feature out. The
  // second write is how the key leaves again (a merge cannot delete a nested key).
  await expectAllowed('a draft line sent to another supplier (entries.<id>.supplierId)', () =>
    mergeWrite('locations/main/drafts/current', {
      entries: { ING_ELSEWHERE: { qty: 4, stock: 0, supplierId: 'SUP_OTHER' } },
      days: { SUP_OTHER: '2026-10-02' },
      updatedAt: new Date().toISOString(),
      bakery: 'main',
    }));
  await expectAllowed('…and the same line going back to its usual supplier (supplierId: \'\')', () =>
    mergeWrite('locations/main/drafts/current', {
      entries: { ING_ELSEWHERE: { qty: 4, stock: 0, supplierId: '' } },
      updatedAt: new Date().toISOString(),
      bakery: 'main',
    }));
  await expectAllowed('…and a surgical clear of just that key', () =>
    clearWrite('locations/main/drafts/current',
      { updatedAt: new Date().toISOString(), bakery: 'main' },
      ['entries.ING_ELSEWHERE.supplierId', 'days.SUP_OTHER']));

  await expectAllowed('clearSupplier removes one supplier\'s rows', () =>
    clearWrite('locations/main/drafts/current',
      { updatedAt: new Date().toISOString(), bakery: 'main' },
      ['entries.ING_LEGACY', 'days.SUP_LEGACY']));

  const after = await readDoc('locations/main/drafts/current');
  check('the cleared row is gone',
    !after?.fields?.entries?.mapValue?.fields?.ING_LEGACY);
  check('weekId survives the clear',
    after?.fields?.weekId?.stringValue === '2026-W28');

  // «Chiudi come non ordinato» (6 Nov 2026): a supplier due today, closed because nothing was
  // needed. Written by an EMPLOYEE too — closing the day's order is ordinary daily work — with no
  // updatedAt (the draft's own stamp stands in for undated rows, so the mark must not move it).
  await expectAllowed('an employee closes a supplier as not ordered today (skipped.<id>)', () =>
    mergeWrite('locations/main/drafts/current', {
      skipped: { SUP_LEGACY: '2026-11-06' },
      bakery: 'main',
    }, asAccount(SAM)));
  await expectAllowed('…and reopens it (a surgical clear of skipped.<id>)', () =>
    clearWrite('locations/main/drafts/current', { bakery: 'main' }, ['skipped.SUP_LEGACY'], asAccount(SAM)));
  await expectDenied('skipped sent as a string instead of a map',
    () => mergeWrite('locations/main/drafts/current', { skipped: '2026-11-06', bakery: 'main' }));
  const manySkipped = {};
  for (let i = 0; i < 201; i++) manySkipped[`S${i}`] = '2026-11-06';
  await expectDenied('a draft stuffed with 201 closed suppliers',
    () => mergeWrite('locations/main/drafts/current', { skipped: manySkipped, bakery: 'main' }));
  await expectDenied('a member of ANOTHER venue closing a supplier here',
    () => mergeWrite('locations/main/drafts/current', { skipped: { SUP_LEGACY: '2026-11-06' }, bakery: 'main' },
      asAccount(BOB)));

  // «Ordine a X inviato alle 10:42: è partito?» (14 Nov 2026, js/orders/awaiting-sent.js). The
  // send editor writes ONE supplier's question whole (saveFields → a dotted mask), from an
  // EMPLOYEE's phone too — sending the order is daily work; «No» and the «Sì» claim both remove
  // the one key (the claim is a transaction whose update carries the bakery stamp).
  const waiting = {
    at: '2026-11-14T10:42:00.000Z', date: '2026-11-14',
    quantities: { ING_LEGACY: 3 }, units: { ING_LEGACY: 'cartone' },
  };
  await expectAllowed('an employee asks «did it go?» for one supplier (awaitingSent.<id>, written whole)', () =>
    pathWrite('locations/main/drafts/current',
      { bakery: 'main', awaitingSent: { SUP_LEGACY: waiting } },
      ['bakery', 'awaitingSent.SUP_LEGACY'], asAccount(SAM)));
  await expectAllowed('…the autosave still writes onto a draft that carries the question', () =>
    mergeWrite('locations/main/drafts/current', {
      entries: { ING_LEGACY: { qty: 5, stock: 0 } },
      updatedAt: new Date().toISOString(),
      bakery: 'main',
    }, asAccount(SAM)));
  const asked = await readDoc('locations/main/drafts/current');
  check('the question is stored with its quantities',
    asked?.fields?.awaitingSent?.mapValue?.fields?.SUP_LEGACY?.mapValue?.fields?.quantities
      ?.mapValue?.fields?.ING_LEGACY?.integerValue === '3');
  await expectAllowed('…«Sì» on another device: the claim removes the key (transaction update)', () =>
    clearWrite('locations/main/drafts/current', { bakery: 'main' }, ['awaitingSent.SUP_LEGACY'], asAccount(MAYA)));
  await expectAllowed('…a newer send asks again, and «No» removes it', async () => {
    const res = await pathWrite('locations/main/drafts/current',
      { bakery: 'main', awaitingSent: { SUP_LEGACY: waiting } },
      ['bakery', 'awaitingSent.SUP_LEGACY'], asAccount(SAM));
    if (!res.ok) return res;
    return clearWrite('locations/main/drafts/current', { bakery: 'main' }, ['awaitingSent.SUP_LEGACY'], asAccount(SAM));
  });
  await expectDenied('awaitingSent sent as a string instead of a map',
    () => mergeWrite('locations/main/drafts/current', { awaitingSent: 'SUP_LEGACY', bakery: 'main' }));
  const manyWaiting = {};
  for (let i = 0; i < 201; i++) manyWaiting[`S${i}`] = waiting;
  await expectDenied('a draft stuffed with 201 suppliers waiting for an answer',
    () => mergeWrite('locations/main/drafts/current', { awaitingSent: manyWaiting, bakery: 'main' }));
  await expectDenied('a member of ANOTHER venue asking «did it go?» here',
    () => pathWrite('locations/main/drafts/current',
      { bakery: 'main', awaitingSent: { SUP_LEGACY: waiting } },
      ['bakery', 'awaitingSent.SUP_LEGACY'], asAccount(BOB)));
  await expectDenied('signed out, asking «did it go?»',
    () => pathWrite('locations/main/drafts/current',
      { bakery: 'main', awaitingSent: { SUP_LEGACY: waiting } },
      ['bakery', 'awaitingSent.SUP_LEGACY'], noAuth()));
  await expectDenied('a question stamped for another venue',
    () => pathWrite('locations/main/drafts/current',
      { bakery: 'trattoria-x', awaitingSent: { SUP_LEGACY: waiting } },
      ['bakery', 'awaitingSent.SUP_LEGACY'], asAccount(SAM)));

  await expectDenied('an unknown key on the draft',
    () => mergeWrite('locations/main/drafts/current', { evil: 'x', bakery: 'main' }));
  await expectDenied('entries sent as a string instead of a map',
    () => mergeWrite('locations/main/drafts/current', { entries: 'nope', bakery: 'main' }));

  const huge = {};
  for (let i = 0; i < 2001; i++) huge[`k${i}`] = { qty: 1, stock: 0 };
  await expectDenied('a draft stuffed with 2001 entries',
    () => mergeWrite('locations/main/drafts/current', { entries: huge, bakery: 'main' }));

  await expectDenied('deleting the draft (nothing in the app does this any more)',
    () => deleteWrite('locations/main/drafts/current'));
  await expectDenied('writing a draft document other than "current"',
    () => mergeWrite('locations/main/drafts/other', { entries: {}, days: {}, bakery: 'main' }));
}

async function history() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/orders-history/2026-W28', FIXTURE.history['2026-W28']);

  const legacyPayload = {
    bakery: 'main', weekStart: '2026-07-06', createdAt: '2026-07-09T10:00:00.000Z',
    quantities: { ING_LEGACY: 4 }, stock: { ING_LEGACY: 1 },
    updatedAt: new Date().toISOString(),
  };
  await expectAllowed('edit the legacy weekly record from the History editor',
    () => wholeWrite('locations/main/orders-history/2026-W28', legacyPayload));

  // REGRESSION TEST for the bug fixed in js/orders/history-edit.js: the editor used
  // to spread watchCollection's injected `id` into the payload.
  await expectDenied('the legacy record with a stray top-level id',
    () => wholeWrite('locations/main/orders-history/2026-W28', { ...legacyPayload, id: '2026-W28' }));

  const modern = {
    bakery: 'main', date: '2026-07-24', supplierId: 'SUP_MODERN',
    supplierName: 'Brava Fresh', quantities: { ING_MODERN: 5 }, stock: { ING_MODERN: 1 },
    createdAt: '2026-07-24T08:00:00.000Z', updatedAt: '2026-07-24T08:00:00.000Z',
  };
  await expectAllowed('record an order in the current model',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', modern));
  await expectDenied('a current-model record with a stray top-level id',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', { ...modern, id: 'x' }));

  const { date, ...noDate } = modern;
  await expectDenied('a current-model record with no date',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', noDate));
  await expectDenied('quantities sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', { ...modern, quantities: [1, 2] }));
  await expectDenied('a date written the British way',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', { ...modern, date: '24/07/2026' }));

  // ── names: the labels frozen into the record ───────────────────────────────
  //
  // Rules reach every phone the instant they deploy; code arrives per device. So the
  // field has to be OPTIONAL in both directions at once: a phone on the new version
  // writes it, a phone still on the old one does not, and both must be able to record
  // an order for as long as the rollout takes.
  await expectAllowed('an order carrying the names it was placed under',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, names: { ING_MODERN: 'Bacon 2.27kg' } }));
  await expectAllowed('an order from a phone that has not updated yet (no names)',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', modern));
  await expectDenied('names sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, names: ['Bacon'] }));

  // ── deliveredAt / missing: the delivery half of an order's life ────────────
  //
  // ⚠️ THE NEGATIVE ONES ARE WRITTEN FIRST, because a check that only ever sends
  // well-formed data stays green with the whole validation deleted.
  //
  // Both are OPTIONAL IN BOTH DIRECTIONS, for the same reason as `names`: rules
  // reach every phone the instant they deploy while code arrives per device, so a
  // phone on either version has to be able to record an order for the whole rollout.
  await expectDenied('a delivery stamp sent as a number',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: 20260814 }));
  // ⚠️ THE LIST CASE IS THE ONE THAT NEEDS `is string`, AND ONLY MUTATION TESTING
  // FOUND THAT OUT. Deleting `deliveredAt is string` left every check green: a
  // NUMBER has no .size(), so the length check below was already refusing it by
  // type error. A LIST does have .size() — so without the type check, an order
  // could arrive carrying a list where a timestamp belongs, and every screen that
  // reads it would be reading something it cannot understand.
  await expectDenied('a delivery stamp sent as a list',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: ['2026-08-14'] }));
  await expectDenied('missing sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, missing: ['ING_MODERN'] }));
  await expectDenied('a delivery stamp longer than any timestamp',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: 'x'.repeat(65) }));

  await expectAllowed('confirming an order arrived',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: '2026-07-25T09:00:00.000Z' }));
  await expectAllowed('recording that one ingredient never came',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: '2026-07-25T09:00:00.000Z', missing: { ING_MODERN: true } }));
  // ⚠️ An empty stamp is a REAL value — "we looked and it has not arrived" — and it
  // is how a confirmation is taken back after a mis-tap.
  await expectAllowed('un-confirming a delivery by clearing the stamp',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: '' }));
  await expectAllowed('an order from a phone that has not updated yet (no delivery fields)',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', modern));

  // ── missingResolved: a missing line somebody marked «Risolto» ─────────────
  // Negative ones first: a list has .size(), so only `is map` refuses it.
  await expectDenied('missingResolved sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, missing: { ING_MODERN: true }, missingResolved: ['ING_MODERN'] }));
  await expectDenied('missingResolved sent as a string',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, missing: { ING_MODERN: true }, missingResolved: 'ING_MODERN' }));
  const tooMany = Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`ING_${i}`, '2026-10-01T09:00:00.000Z']));
  await expectDenied('missingResolved with more lines than an order may have',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, missing: { ING_MODERN: true }, missingResolved: tooMany }));
  await expectAllowed('a missing line marked «Risolto»',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, deliveredAt: '2026-07-25T09:00:00.000Z', missing: { ING_MODERN: true },
        missingResolved: { ING_MODERN: '2026-10-01T09:00:00.000Z' } }));
  await expectDenied('names sent as a string',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, names: 'Bacon' }));

  // ── sends: each order of the day kept apart, with its time (3 Oct 2026) ────
  // Negative ones first: a list has .size(), so only `is map` refuses it.
  const send = { at: '2026-07-24T08:00:00.000Z', quantities: { ING_MODERN: 5 } };
  await expectDenied('sends sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, sends: [send] }));
  await expectDenied('sends sent as a string',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, sends: 'morning' }));
  const tooManySends = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`s${i}`, send]));
  await expectDenied('more sends than one day may hold',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, sends: tooManySends }));
  await expectAllowed('an order carrying its sends',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, sends: { s20260724080000000: send,
        s20260724154000000: { at: '2026-07-24T15:40:00.000Z', quantities: { ING_MODERN: 2 }, units: { ING_MODERN: 'busta' } } } }));
  await expectAllowed('an order from a phone that has not updated yet (no sends)',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', modern));

  // ── units: the unit each line was ordered in ───────────────────────────────
  //
  // OPTIONAL IN BOTH DIRECTIONS, like `names`: a phone that does not know the choice
  // sends none, a phone that does sends it, and both must be able to record an order.
  // The denials come with their types because a list HAS .size(): without `is map` a
  // list of 500 or fewer items would pass the ceiling alone.
  await expectAllowed('an order carrying the unit each line was ordered in',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, units: { ING_MODERN: 'busta' } }));
  await expectAllowed('an order with no units at all (an ordinary one)',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', modern));
  await expectDenied('units sent as a list instead of a map',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, units: ['busta'] }));
  await expectDenied('units sent as a string',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, units: 'busta' }));
  const manyUnits = {};
  for (let i = 0; i < 501; i++) manyUnits[`ING_${i}`] = 'busta';
  await expectDenied('units with more than 500 keys',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN',
      { ...modern, units: manyUnits }));

  // The two allow statements must not OR into a hole: a weekly-shaped payload has to
  // stay out of the daily ids.
  await expectDenied('a legacy-shaped payload smuggled under a current-model id',
    () => wholeWrite('locations/main/orders-history/2026-07-24_SUP_MODERN', legacyPayload));
  await expectDenied('names smuggled onto a legacy weekly record',
    () => wholeWrite('locations/main/orders-history/2026-W28',
      { ...legacyPayload, names: { ING_LEGACY: 'Type 00 Flour' } }));
  await expectDenied('units smuggled onto a legacy weekly record',
    () => wholeWrite('locations/main/orders-history/2026-W28',
      { ...legacyPayload, units: { ING_LEGACY: 'busta' } }));

  await expectAllowed('delete a recorded order',
    () => deleteWrite('locations/main/orders-history/2026-07-24_SUP_MODERN'));
}

// The edit must not have disturbed its neighbours, and the default-deny must hold.
async function neighbours() {
  await wipe();
  await seedAccess();

  await expectDenied('a write to a collection nobody declared',
    () => mergeWrite('some-other-collection/x', { anything: 1 }));

  await expectAllowed('daily-logs still accepts a dough entry',
    () => mergeWrite('locations/main/daily-logs/2026-07-24', { focaccia: { text: 'ok' } }));

  await expectAllowed('recipes still accepts a recipe', () =>
    wholeWrite('locations/main/recipes/r1', { bakery: 'main', name: 'Focaccia', ingredients: [] }));

  // A divider line under a row is a field INSIDE the ingredients list: rules cannot look in there.
  await expectAllowed('recipes accepts a row carrying dividerAfter', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Focaccia', ingredients: [{ label: 'Flour', grams: 100, unit: 'g', dividerAfter: true }],
    }));

  // ── A recipe that knows what it costs ──
  // The link a row carries (kind/refId) is NOT checked here and cannot be: rules
  // cannot look inside a list. Only the recipe's own new field is.
  await expectAllowed('a recipe may record the weight it loses', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: 12 }));
  await expectAllowed('…including none at all', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: 0 }));
  await expectAllowed('a recipe written by a phone that has not updated yet still saves', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [] }));
  await expectAllowed('a linked row is stored, links and all', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Focaccia', lossPct: 8,
      ingredients: [{ label: 'Flour', grams: 800, unit: 'g', kind: 'ingredient', refId: 'ING_MODERN' }],
    }));

  // ⚠️ A loss of 100 would divide the price per kilo by zero and make every
  // recipe built on this one cost Infinity — capped in the model AND here.
  await expectDenied('a weight loss of 100%', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: 100 }));
  await expectDenied('a negative weight loss', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: -5 }));
  await expectDenied('a weight loss sent as text', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: '12' }));
  await expectDenied('an unknown key on a recipe', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], costPerKg: 3.2 }));

  // ── The two weighings the loss is worked out from ──
  // ⚠️ They do NOT replace lossPct — that is still the field every reader uses. They
  // are stored so reopening the editor can show the numbers somebody typed.
  await expectAllowed('a recipe may record the dough before and after the oven', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: 20,
      rawGrams: 1000, cookedGrams: 800,
    }));
  // ⚠️ THE CASE THAT BREAKS EVERY PHONE IF IT IS WRONG. Rules reach every device the
  // instant they deploy; code arrives one device at a time. A phone still on the old
  // build sends neither weight and must keep saving.
  await expectAllowed('…and a phone that has not updated yet, sending neither, still saves', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], lossPct: 20 }));
  await expectAllowed('one weight without the other is still legal', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], rawGrams: 1000 }));
  await expectDenied('a weight sent as text', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], rawGrams: '1000' }));
  await expectDenied('a negative raw weight', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], rawGrams: -1 }));
  await expectDenied('a negative cooked weight', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], cookedGrams: -1 }));
  await expectDenied('a runaway weight', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Focaccia', ingredients: [], cookedGrams: 10000001 }));

  // ⚠️ THE SHAPE FOOD COST SENDS, since 13 Sep 2026: a weighing typed on a product's
  // recipe line is written onto the recipe as THREE fields and the stamp — never the
  // whole document, which belongs to the catalogue. The rules judge the MERGED result.
  await expectAllowed('Food cost may write a weighing onto an existing recipe', () =>
    mergeWrite('locations/main/recipes/r1',
      { bakery: 'main', lossPct: 20, rawGrams: 1000, cookedGrams: 800 }));
  // ⚠️ A KEPT WRONG PAIR (cooked heavier than raw, Nov 2026) sends ONLY the two weights and the
  // stamp — never the loss, which is whatever that phone last saw. The rules judge the MERGED
  // document, so a partial write must land.
  await expectAllowed('…and a kept wrong pair sends only rawGrams and cookedGrams', () =>
    mergeWrite('locations/main/recipes/r1',
      { bakery: 'main', rawGrams: 1000, cookedGrams: 1100 }));
  await expectDenied('…but the two weights alone are still range-checked', () =>
    mergeWrite('locations/main/recipes/r1',
      { bakery: 'main', rawGrams: 1000, cookedGrams: 10000001 }));
  await expectDenied('…but that shape cannot conjure a nameless recipe out of nothing', () =>
    mergeWrite('locations/main/recipes/no-such-recipe',
      { bakery: 'main', lossPct: 20, rawGrams: 1000, cookedGrams: 800 }));

  // ── The guided mixing procedure ──
  // A step's own fields are NOT checked and cannot be (rules cannot look inside a
  // list) — js/catalogue/guided-model.js owns that. Only the list itself is.
  await expectAllowed('a recipe may carry its mixing steps', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Croissant', ingredients: [],
      steps: [
        { id: 's1', text: 'Add the flour and the water', rows: ['a'], seconds: 0, speed: '' },
        { id: 's2', text: 'Mix', rows: [], seconds: 240, speed: '1' },
      ],
    }));
  // Mise 2's «Duplicate» CREATES a recipe that already carries its procedure, in one write (a document that does not exist yet).
  await expectAllowed('a NEW recipe may be created with its steps, closing message and label fields in the same write', () =>
    wholeWrite('locations/main/recipes/duplicate-of-r1', {
      bakery: 'main', name: 'Croissant (copy)', netWeightG: 250, shelfLifeDays: 3,
      ingredients: [{ label: 'Flour', grams: 1000, unit: 'g', rid: 'rflour001' }],
      steps: [{ text: 'Mix', rows: ['rflour001'], seconds: 240, speed: '1' }],
      endNote: 'Let it rest',
    }));
  await expectAllowed('…and a procedure that has been emptied again', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [], steps: [] }));
  // ⚠️ THE REGRESSION THAT MATTERS: hundreds of recipes carry no steps at all, and
  // a phone still on the previous version never sends the field. Both must save.
  await expectAllowed('a recipe with no procedure at all still saves', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [] }));

  await expectDenied('a runaway number of mixing steps', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Croissant', ingredients: [],
      steps: Array.from({ length: 101 }, (_, i) => ({ id: 's' + i, text: 'x' })),
    }));
  await expectDenied('a procedure sent as anything but a list', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [], steps: { s1: 'Mix' } }));

  // ── The closing message ──
  await expectAllowed('a recipe may carry a closing message', () =>
    wholeWrite('locations/main/recipes/r1', {
      bakery: 'main', name: 'Croissant', ingredients: [],
      endNote: 'Final dough temperature 24-26 degrees',
    }));
  await expectAllowed('…and one that has been cleared again', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [], endNote: '' }));
  // ⚠️ THE SAME REGRESSION THAT MATTERS FOR steps, for the same reason: rules land
  // on every phone the instant they deploy while code arrives one device at a
  // time, so a phone still on the old build sends NO endNote and must keep saving.
  await expectAllowed('a recipe with no closing message at all still saves', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [] }));
  await expectDenied('a closing message longer than the cap', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [], endNote: 'x'.repeat(301) }));
  await expectDenied('a closing message sent as anything but a string', () =>
    wholeWrite('locations/main/recipes/r1',
      { bakery: 'main', name: 'Croissant', ingredients: [], endNote: ['Mix'] }));

  await expectDenied('config still refuses a delete', () => deleteWrite('locations/main/config/calculator'));
}

// ── The location tree ──────────────────────────────────────────────────────
// The data moved from the top of the database into locations/{id}/… . The
// validation rules there were ported from the flat ones, and "ported verbatim"
// is exactly the kind of claim that has to be tested rather than trusted — so
// the legacy shapes that broke merge writes are re-checked at the new address.
//
// The rule that is NEW: `bakery` must equal the folder the document sits in, so
// the field and the path can never drift apart.
async function locationTree() {
  await wipe();
  await seedAccess();
  const A = 'locations/main';
  const B = 'locations/trattoria-x';

  await seedDoc(`${A}/suppliers/SUP_LEGACY`, FIXTURE.suppliers.SUP_LEGACY);
  await seedDoc(`${A}/drafts/current`, FIXTURE.draft);
  await seedDoc(`${A}/orders-history/2026-W28`, FIXTURE.history['2026-W28']);

  // The legacy shapes must stay writable at the new address too.
  await expectAllowed('tenant: Deactivate a pre-6-Jul supplier (retired field, no orderDays)',
    () => mergeWrite(`${A}/suppliers/SUP_LEGACY`, { active: false, bakery: 'main' }));

  await expectAllowed('tenant: draft autosave with the retired weekId still on the document',
    () => mergeWrite(`${A}/drafts/current`, { entries: { ING: 3 }, bakery: 'main' }));

  await expectAllowed('tenant: the legacy weekly history record stays editable',
    () => wholeWrite(`${A}/orders-history/2026-W28`, {
      bakery: 'main', weekStart: '2026-07-06', quantities: {}, stock: {},
    }));

  await expectAllowed('tenant: a normal daily order is recorded',
    () => wholeWrite(`${A}/orders-history/2026-07-30_SUP`, {
      bakery: 'main', date: '2026-07-30', supplierId: 'SUP', supplierName: 'S',
      quantities: {}, stock: {}, createdAt: 'x', updatedAt: 'x',
    }));

  await expectAllowed('tenant: config/orders is written like any other config',
    () => mergeWrite(`${A}/config/orders`, { bakery: 'main', showStock: false }));

  await expectAllowed('tenant: a recipe is saved', () =>
    wholeWrite(`${A}/recipes/r1`, { bakery: 'main', name: 'Focaccia', ingredients: [] }));

  await expectAllowed('tenant: a production log is saved', () =>
    wholeWrite(`${A}/logs/L1`, { bakery: 'main', dough: 'Focaccia', versions: [] }));

  // The new rule: the stamp has to name the folder it is written into.
  await expectDenied('tenant: a supplier stamped with ANOTHER location id',
    () => mergeWrite(`${A}/suppliers/SUP_X`, { bakery: 'trattoria-x', name: 'X' }));

  await expectDenied('tenant: an order stamped with another location id',
    () => wholeWrite(`${A}/orders-history/2026-07-30_Y`, {
      bakery: 'trattoria-x', date: '2026-07-30', supplierId: 'Y', supplierName: 'Y',
      quantities: {}, stock: {}, createdAt: 'x', updatedAt: 'x',
    }));

  // Field validation is genuinely in force here, not just at the old address.
  await expectDenied('tenant: an unknown field on a supplier',
    () => mergeWrite(`${A}/suppliers/SUP_Y`, { bakery: 'main', name: 'Y', sneaky: 'x' }));

  await expectDenied('tenant: a draft other than drafts/current',
    () => mergeWrite(`${A}/drafts/other`, { bakery: 'main', entries: {} }));

  await expectDenied('tenant: the order in progress can never be deleted',
    () => deleteWrite(`${A}/drafts/current`));

  // A second location is a separate folder that behaves the same way — for the
  // people who belong to IT. Alice, who runs the checks above, is refused here;
  // that is not an aside, it is the release.
  await expectAllowed('tenant: a second location writes its own supplier',
    () => mergeWrite(`${B}/suppliers/S1`, { bakery: 'trattoria-x', name: 'Theirs' },
      asAccount(BOB)));

  check('the two locations are separate documents, not one shared one',
    (await readDoc(`${A}/suppliers/SUP_LEGACY`)) !== null
    && (await readDoc(`${B}/suppliers/SUP_LEGACY`)) === null);

  // The location's own document (its name and which sections it uses) decides
  // what the app shows and who it belongs to: the console writes it, never a client.
  await expectDenied('tenant: the location document itself is not app-writable',
    () => mergeWrite(A, { name: 'Renamed' }));

  await expectDenied('tenant: nothing can be written outside the location tree',
    () => mergeWrite('nonsense/x', { a: 1 }));

  // The old address is CLOSED. The documents are still in the database — nothing
  // was deleted, and they remain the way back — but no client can reach them.
  await expectDenied('the old flat collections are no longer readable',
    () => fetch(`${FS}/suppliers/SUP_LEGACY`, { headers: asUser() }));
  await expectDenied('the old flat collections are no longer writable',
    () => mergeWrite('suppliers/SUP_FLAT', { bakery: 'main', name: 'Old address' }));
}

// ── Isolation: the whole point of the release ────────────────────────────────
// Everything above proves the app can still do its job. This proves the app
// cannot do somebody else's. ALICE is location 'main'; BOB is 'trattoria-x'
// and uses Orders only; NOBODY has an account with no access document.
async function isolation() {
  await wipe();
  await seedAccess();
  await seedDoc('locations/main/suppliers/S1', { bakery: 'main', name: 'Ours' });
  await seedDoc('locations/main/recipes/R1',
    { bakery: 'main', name: 'Focaccia', ingredients: [] });
  await seedDoc('locations/trattoria-x/suppliers/S1',
    { bakery: 'trattoria-x', name: 'Theirs' });
  await seedDoc('locations/trattoria-x/recipes/R1',
    { bakery: 'trattoria-x', name: 'Theirs', ingredients: [] });

  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });

  await expectAllowed('a member reads their own location',
    readAs(ALICE, 'locations/main/suppliers/S1'));
  await expectDenied('a member CANNOT read another location',
    readAs(ALICE, 'locations/trattoria-x/suppliers/S1'));
  await expectDenied('a member CANNOT write into another location',
    () => mergeWrite('locations/trattoria-x/suppliers/S9',
      { bakery: 'trattoria-x', name: 'Intruder' }, asAccount(ALICE)));
  await expectDenied('a member CANNOT delete in another location',
    () => deleteWrite('locations/trattoria-x/suppliers/S1', asAccount(ALICE)));
  await expectDenied('the other way round too',
    readAs(BOB, 'locations/main/suppliers/S1'));

  await expectDenied('an account with no access document sees nothing',
    readAs(NOBODY, 'locations/main/suppliers/S1'));
  await expectDenied('…and cannot write either',
    () => mergeWrite('locations/main/suppliers/S9',
      { bakery: 'main', name: 'Intruder' }, asAccount(NOBODY)));

  // The access list is the boundary, so it must be untouchable from the app.
  await expectAllowed('you can read your OWN access document',
    readAs(ALICE, `users/${ALICE.uid}`));
  await expectDenied('you cannot read someone else’s access document',
    readAs(ALICE, `users/${BOB.uid}`));
  await expectDenied('you cannot grant yourself another location',
    () => mergeWrite(`users/${ALICE.uid}`,
      { locations: { main: true, 'trattoria-x': true } }, asAccount(ALICE)));
  await expectDenied('you cannot create an access document for someone else',
    () => mergeWrite(`users/${NOBODY.uid}`, { locations: { main: true } }, asAccount(ALICE)));

  // The location document decides the name on the WhatsApp message and which
  // sections exist: an app that could write it could hand itself a section.
  await expectDenied('you cannot rename your location from the app',
    () => mergeWrite('locations/main', { name: 'Renamed' }, asAccount(ALICE)));
  await expectDenied('you cannot turn a section on from the app',
    () => mergeWrite('locations/trattoria-x',
      { sections: { calculator: true } }, asAccount(BOB)));

  // Sections: BOB has Orders only.
  await expectAllowed('an orders-only location reads its suppliers',
    readAs(BOB, 'locations/trattoria-x/suppliers/S1'));
  await expectDenied('an orders-only location is refused the recipe catalogue',
    readAs(BOB, 'locations/trattoria-x/recipes/R1'));
  await expectDenied('…and the calculator configuration',
    () => mergeWrite('locations/trattoria-x/config/calculator',
      { bakery: 'trattoria-x', clients: [] }, asAccount(BOB)));
  // ⚠️ SEEDED FIRST: reading a document that does not exist comes back "not found"
  // whoever asks, so it would prove nothing about permission.
  await seedDoc('locations/trattoria-x/config/orders',
    { bakery: 'trattoria-x', showStock: true });

  // ⚠️ THIS CHECK USED TO EXPECT ALLOW, AND THE CHANGE IS THE POINT. Since the
  // send-routes work, config/orders is a decision about how the venue works and
  // belongs to whoever runs it. BOB is a plain employee, so he is refused.
  //
  // ⚠️ AND IT RECORDS A REAL CONSEQUENCE: trattoria-x has exactly one member and
  // he is an employee, so NOBODY there can change the Orders settings. That is
  // the rule working, not a bug - but a venue whose memberships are all plain
  // `true` has nobody who can. Production was checked: every venue has an owner.
  await expectDenied('…and its Orders settings, which belong to whoever runs the place',
    () => mergeWrite('locations/trattoria-x/config/orders',
      { bakery: 'trattoria-x', showStock: false }, asAccount(BOB)));
  await expectAllowed('…while an employee can still READ them, or no send screen could draw',
    readAs(BOB, 'locations/trattoria-x/config/orders'));
  await expectDenied('…and the category list is theirs too: an employee may not write it',
    () => mergeWrite('locations/trattoria-x/config/orders',
      { bakery: 'trattoria-x', ingredientCategories: ['Bakery'] }, asAccount(BOB)));
  await expectAllowed('a location with every section keeps its recipes',
    readAs(ALICE, 'locations/main/recipes/R1'));
}

// ── config/* and logs/* field validation ─────────────────────────────────────
// config/calculator was the ONE collection with no field validation at all: any
// signed-in device could write anything of any shape into the document holding
// the clients, their products and the recipes — which no client can delete or
// roll back. These checks pin both directions: everything the app really writes
// stays legal, and a document of arbitrary shape or runaway size is refused.
async function configAndLogs() {
  await wipe();
  await seedAccess();
  const A = 'locations/main';

  // ── Everything the app actually writes must still be accepted ──
  await expectAllowed('config: the full calculator document the app saves', () =>
    wholeWrite(`${A}/config/calculator`, {
      bakery: 'main', configRev: 3,
      clients: [{ id: 'c1', name: 'Bakery', products: [] }],
      recipes: [{ id: 'focaccia', name: 'Focaccia', ingredients: [] }],
      ingredients: ['Flour'],
      whatsappLists: [], whatsappClients: [],
      extraDough: {}, divisorIncluded: {},
      logVisibility: {}, logRetentionHours: 24, logRetentionByDough: {},
    }));

  await expectAllowed('config: a manager writes the ingredient category list', () =>
    mergeWrite(`${A}/config/orders`, { bakery: 'main', ingredientCategories: ['Panetteria', 'Pasticceria'] }));
  await expectAllowed('config: an empty category list (every category deleted)', () =>
    mergeWrite(`${A}/config/orders`, { bakery: 'main', ingredientCategories: [] }));
  await expectAllowed('config: exactly 100 categories', () =>
    mergeWrite(`${A}/config/orders`, {
      bakery: 'main', ingredientCategories: Array.from({ length: 100 }, (_, i) => 'c' + i),
    }));
  await expectDenied('config: 101 categories', () =>
    mergeWrite(`${A}/config/orders`, {
      bakery: 'main', ingredientCategories: Array.from({ length: 101 }, (_, i) => 'c' + i),
    }));
  await expectDenied('config: categories sent as something other than a list', () =>
    mergeWrite(`${A}/config/orders`, { bakery: 'main', ingredientCategories: 'Bakery' }));
  await expectAllowed('config: the Orders settings patch', () =>
    mergeWrite(`${A}/config/orders`, { bakery: 'main', showStock: false, historyDays: 15 }));

  // ── Which days the WhatsApp order form fills itself from ──
  // A closed set, because this value decides which quantities are offered for a
  // message sent to a real client. An unrecognised one must not reach the database.
  for (const w of ['both', 'yesterday', 'today']) {
    await expectAllowed(`config: the order prefill window can be "${w}"`, () =>
      mergeWrite(`${A}/config/calculator`, { bakery: 'main', orderPrefillWindow: w }));
  }
  await expectDenied('config: a prefill window nobody recognises',
    () => mergeWrite(`${A}/config/calculator`, { bakery: 'main', orderPrefillWindow: 'ieri' }));
  await expectDenied('config: a prefill window sent as a number',
    () => mergeWrite(`${A}/config/calculator`, { bakery: 'main', orderPrefillWindow: 2 }));
  // ⚠️ OPTIONAL, and it has to be: a phone still on older code writes this whole
  // document without the field, and rules reach every phone the instant they deploy
  // while code arrives per device.
  await expectAllowed('config: a phone that never heard of the prefill window', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', clients: [] }));

  // ⚠️ An un-updated phone still sends the retired shared catalogue. Rules land
  // on every device instantly while code rolls out per device, so refusing this
  // would break saving for anyone who has not updated yet.
  await expectAllowed('config: a phone still on the shared-catalogue shape', () =>
    wholeWrite(`${A}/config/calculator`, {
      bakery: 'main', configRev: 1, clients: [], recipes: [],
      products: [{ id: 'p1', name: 'Pizzas' }], groups: {},
    }));

  // ── The Orders-button switch and the old-phone guard (4 Oct 2026) ──
  await expectAllowed('config: the Orders button switched off', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', showClientOrdersButton: false }));
  await expectDenied('config: the Orders button switch sent as text', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', showClientOrdersButton: 'no' }));
  // ── «Ask which day the dough is for» (5 Oct 2026) ──
  await expectAllowed('config: the day question switched off', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', askDoughDay: false }));
  await expectDenied('config: the day question switch sent as text', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', askDoughDay: 'no' }));
  await expectDenied('config: a model sent as text', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', configModel: '2' }));
  await expectDenied('config: a model of zero', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', configModel: 0 }));
  await seedDoc(`${A}/config/calculator`, {
    bakery: 'main', configRev: 5, configModel: 2, clients: [], recipes: [], showClientOrdersButton: false,
  });
  await expectDenied('⚠️⚠️ an out-of-date phone saving a model-2 config WITHOUT the model', () =>
    wholeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 6, clients: [], recipes: [] }));
  await expectDenied('…nor saving it back as an older model', () =>
    wholeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 6, configModel: 1, clients: [], recipes: [] }));
  await expectAllowed('…while the current app saves it', () =>
    wholeWrite(`${A}/config/calculator`, {
      bakery: 'main', configRev: 6, configModel: 2, clients: [], recipes: [], showClientOrdersButton: false,
    }));
  await expectAllowed('…and a merge that does not send the model keeps the stored one', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', orderPrefillWindow: 'today' }));
  await expectAllowed('…and a newer app may raise it', () =>
    wholeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 7, configModel: 3, clients: [], recipes: [] }));
  await expectAllowed('…up to model 4, which carries the day question', () =>
    wholeWrite(`${A}/config/calculator`, {
      bakery: 'main', configRev: 8, configModel: 4, clients: [], recipes: [], askDoughDay: false,
    }));
  await expectDenied('…and a model-3 phone may then no longer save it', () =>
    wholeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 9, configModel: 3, clients: [], recipes: [] }));
  // ⚠️⚠️ The ceiling: a member saving a higher model by hand would lock every phone out of
  // the Calculator for ever (delete is false) — found by the 7 Oct 2026 security audit.
  await expectDenied('⚠️⚠️ a member raising the model past the app\'s (5) by hand', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', configModel: 5 }));
  await expectDenied('…nor to 100, the old ceiling', () =>
    wholeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 9, configModel: 100, clients: [], recipes: [] }));
  await expectAllowed('config/orders is untouched by the calculator model', () =>
    mergeWrite(`${A}/config/orders`, { bakery: 'main', showStock: true }));

  // ── ...and nothing else ──
  await expectDenied('config: a key nobody declared', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', surprise: 'anything' }));

  await expectDenied('config: clients as something other than a list', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'main', clients: 'not a list' }));

  await expectDenied('config: a runaway number of recipes', () =>
    mergeWrite(`${A}/config/calculator`, {
      bakery: 'main', recipes: Array.from({ length: 201 }, (_, i) => ({ id: 'r' + i })),
    }));

  await expectDenied('config: stamped with another location', () =>
    mergeWrite(`${A}/config/calculator`, { bakery: 'trattoria-x', clients: [] }));

  // ── logs: the whole document, and the cap that keeps it under 1MB ──
  await expectAllowed('logs: the document the Calculator writes', () =>
    wholeWrite(`${A}/logs/L2`, {
      bakery: 'main', id: 'L2', dough: 'Focaccia', recipeId: 'focaccia',
      forDay: 'tomorrow', origin: 'calculator', createdAtMs: 1785926647303,
      versions: [{ kind: 'create' }],
    }));

  await expectDenied('logs: a key nobody declared', () =>
    wholeWrite(`${A}/logs/L3`, {
      bakery: 'main', dough: 'Focaccia', versions: [], smuggled: 'x',
    }));

  await expectDenied('logs: forDay outside today/tomorrow', () =>
    wholeWrite(`${A}/logs/L4`, {
      bakery: 'main', dough: 'Focaccia', forDay: 'someday', versions: [],
    }));

  // The append-only chain never shrinks, and a document dies at 1MB.
  await expectDenied('logs: a version chain past the cap', () =>
    wholeWrite(`${A}/logs/L5`, {
      bakery: 'main', dough: 'Focaccia',
      versions: Array.from({ length: 101 }, () => ({ kind: 'edit' })),
    }));

  // ── orders-history: the legacy branch is no longer a free-for-all ──
  await expectAllowed('history: the real legacy weekly id still writes', () =>
    wholeWrite(`${A}/orders-history/2026-W28`, {
      bakery: 'main', weekStart: '2026-07-06', quantities: {}, stock: {},
    }));

  await expectDenied('history: an id that is neither daily nor weekly', () =>
    wholeWrite(`${A}/orders-history/whatever-i-like`, {
      bakery: 'main', weekStart: '2026-07-06', quantities: {}, stock: {},
    }));

  // ── config/labels: the paper a venue prints food labels on ────────────────
  //
  // ⚠️ ITS OWN BLOCK IN THE RULES, BESIDE match /config/{doc} rather than inside
  // it. Rules are ADDITIVE, so this grant sits alongside the shared one; folding
  // these keys into that document's whitelist would have tied a CATALOGUE setting
  // to the calculator section, which is what that rule's ternary falls back to.
  //
  // ⚠️⚠️ THE DOOR THE AUDIT OF 23 SEP 2026 FOUND — and it is open only BEFORE anybody
  // has saved the labels, which is why these two come first. `match /config/{doc}`
  // matches 'labels' too, and rules are additive: through it an employee with the
  // Calculator could CREATE the label document with calculator keys, after which
  // every save from the labels block failed its own whitelist and nothing could
  // delete it. Once the document holds label keys, the generic whitelist refuses
  // anyway — so a check placed after the first save passes for the wrong reason.
  await expectDenied('labels: an employee cannot create it through the calculator\'s rule',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', configRev: 1 }, asAccount(SAM)));
  await expectAllowed('…while the same employee still saves the calculator itself',
    () => mergeWrite(`${A}/config/calculator`, { bakery: 'main', configRev: 1 }, asAccount(SAM)));
  // ⚠️ Any OTHER name used to pass the calculator branch, and delete is refused, so an
  // employee could leave config/<anything> of up to 1 MB that nobody could remove
  // (security audit, 2 Nov 2026).
  await expectDenied('an employee cannot create a config document of any other name',
    () => mergeWrite(`${A}/config/junk`, { bakery: 'main', configRev: 1 }, asAccount(SAM)));
  await expectDenied('…nor can the owner',
    () => mergeWrite(`${A}/config/junk`, { bakery: 'main', configRev: 1 }));

  await expectAllowed('labels: the profile the settings screen saves', () =>
    mergeWrite(`${A}/config/labels`, {
      bakery: 'main', widthMm: 76, heightMm: 51, marginMm: 2.5,
      baseFontMm: 2.6, dpi: 203, printerLanguage: 'os', showDate: false,
    }));

  // ⚠️ OPTIONAL IN BOTH DIRECTIONS, like every config field: rules reach every
  // phone the instant they deploy while code arrives one device at a time.
  await expectAllowed('labels: a phone that only knows about the paper size', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', widthMm: 102, heightMm: 76 }));

  // ── Recipe categories (1 Nov 2026; the same fields as Mise 2) ─────────────
  //
  // Filing a recipe under a category is everybody's work, like the rest of the
  // recipe; the venue's list of words is for whoever runs the place.
  await expectAllowed('recipes: a recipe filed under a category', () =>
    wholeWrite(`${A}/recipes/R_CATEGORY`, { bakery: 'main', name: 'Panettone', ingredients: [], category: 'Natale' }));
  await expectAllowed('recipes: an employee files a recipe under a category', () =>
    mergeWrite(`${A}/recipes/R_CATEGORY`, { bakery: 'main', name: 'Panettone', ingredients: [], category: 'Dolci' },
      asAccount(SAM)));
  await expectAllowed('recipes: an old phone\'s save, which knows nothing of categories, keeps working', () =>
    mergeWrite(`${A}/recipes/R_CATEGORY`, { bakery: 'main', name: 'Panettone classico', ingredients: [] }, asAccount(SAM)));
  const filed = await fetch(`${FS}/${A}/recipes/R_CATEGORY`, { headers: asUser() }).then(r => r.json());
  check('recipes: that save did not take the category away',
    filed.fields?.category?.stringValue === 'Dolci' && filed.fields?.name?.stringValue === 'Panettone classico');
  await expectAllowed('recipes: an employee takes the category away (the field removed)', () =>
    clearWrite(`${A}/recipes/R_CATEGORY`, { bakery: 'main', name: 'Panettone', ingredients: [] }, ['category'],
      asAccount(SAM)));
  await expectDenied('recipes: an empty category (no category is no field)',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: '' }));
  await expectDenied('recipes: a category longer than any word on a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: 'x'.repeat(101) }));
  await expectDenied('recipes: a category sent as a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: ['Natale'] }));
  await expectDenied('recipes: a member of another venue cannot file a recipe here',
    () => mergeWrite(`${A}/recipes/R_CATEGORY`, { bakery: 'main', name: 'Pane', ingredients: [], category: 'Dolci' },
      asAccount(BOB)));

  await expectAllowed('labels: the venue\'s list of recipe categories', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: ['Natale', 'Estate', 'Pane'] }));
  await expectAllowed('labels: …and an empty one, the manager writing', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: [] }, asAccount(MAYA)));
  await expectAllowed('labels: the longest list', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: Array.from({ length: 100 }, (_, i) => `c${i}`) }));
  await expectDenied('labels: a list of categories used as free storage',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: Array.from({ length: 101 }, (_, i) => `c${i}`) }));
  await expectDenied('labels: the categories sent as one word',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: 'Natale' }));
  await expectDenied('labels: an employee cannot change the categories',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: ['Natale'] }, asAccount(SAM)));
  await expectDenied('labels: a member of another venue cannot change the categories',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: ['Natale'] }, asAccount(BOB)));

  // ⚠️ A 0 mm LABEL IS NOT A SMALLER ANSWER, IT IS NO LABEL — and it would be drawn
  // as an empty rectangle with no error anywhere. The app refuses it too, but the
  // app can be an old build on somebody's phone.
  await expectDenied('labels: a paper size of zero',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', widthMm: 0, heightMm: 51 }));
  await expectDenied('labels: a paper size bigger than any label printer',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', widthMm: 5000, heightMm: 51 }));
  await expectDenied('labels: a size sent as a string',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', widthMm: '76' }));

  // ⚠️ dpi and printerLanguage are validated NOW even though nothing reads them
  // yet: they are what raw printing will send, and having them in the rules means
  // that work needs no rules deploy.
  await expectDenied('labels: a printer resolution nobody supports',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', dpi: 600 }));
  await expectDenied('labels: a printer language this app cannot speak',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', printerLanguage: 'escpos' }));
  await expectDenied('labels: a key nobody put in the whitelist',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', logoUrl: 'http://example.test/x.png' }));

  // ⚠️ CHOOSING THE PAPER IS A DECISION ABOUT HOW THE PLACE WORKS, so it belongs to
  // whoever runs it. SAM's membership is a plain `true` — the shape of every
  // production document — which makes him an employee.
  await expectDenied('labels: an employee cannot change the paper the venue prints on',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', widthMm: 57, heightMm: 32 }, asAccount(SAM)));

  // ⚠️ …BUT HE MUST BE ABLE TO READ IT, or he could not print a label at all — and
  // printing one is exactly the counter job this feature exists for.
  // (Declared locally, like every other reader in this file.)
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  await expectAllowed('labels: an employee CAN read it, or no label could be printed',
    readAs(SAM, `${A}/config/labels`));

  // Turning a setting off is a write. Nothing deletes a settings document.
  await expectDenied('labels: the profile cannot be deleted',
    () => deleteWrite(`${A}/config/labels`));

  // ── The venue-wide half of a FULL label ───────────────────────────────────
  await expectAllowed('labels: the full-label settings the screen saves', () =>
    mergeWrite(`${A}/config/labels`, {
      bakery: 'main', showWeight: true, showStorage: true, showBusiness: true,
      dateKind: 'bestBefore', storageText: 'Keep refrigerated below 5C',
      businessName: 'A Bakery', businessAddress: '1 High Street',
    }));

  // ⚠️ «Use by» is a SAFETY statement and «best before» a quality one. A third value
  // has no business reaching the database: the app would fall back to the stricter
  // of the two, and a fallback nobody chose is not an answer.
  await expectDenied('labels: a kind of date nobody recognises',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', dateKind: 'whenever' }));
  await expectDenied('labels: a switch sent as a word',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', showWeight: 'yes' }));
  await expectDenied('labels: an address longer than a label',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', businessAddress: 'x'.repeat(201) }));

  // ── The per-recipe half ───────────────────────────────────────────────────
  //
  // ⚠️ A KEY THE RULES DO NOT KNOW REFUSES THE WHOLE SAVE, not just the field — a
  // permission error with nothing on screen explaining it. These two arrived with
  // the full label and the whitelist had to grow for them.
  await expectAllowed('recipes: a recipe with a net weight and a shelf life', () =>
    wholeWrite(`${A}/recipes/R_FULL`, {
      bakery: 'main', name: 'Pane', ingredients: [], netWeightG: 500, shelfLifeDays: 3,
    }));

  // ⚠️ OPTIONAL IN BOTH DIRECTIONS: every recipe written before these existed sends
  // neither, and must keep saving.
  await expectAllowed('recipes: …and one that has never heard of either', () =>
    wholeWrite(`${A}/recipes/R_PLAIN`, { bakery: 'main', name: 'Pane', ingredients: [] }));

  // ⚠️ TEN YEARS. A mistyped phone number would otherwise become a shelf life, and
  // the app that would have refused it can be an old build on somebody's phone.
  await expectDenied('recipes: a shelf life of two hundred years',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], shelfLifeDays: 73000,
    }));
  await expectDenied('recipes: a negative shelf life',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], shelfLifeDays: -1,
    }));
  await expectDenied('recipes: a shelf life sent as a word',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], shelfLifeDays: 'a week',
    }));
  await expectDenied('recipes: a net weight of zero, which is not a pack',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], netWeightG: 0,
    }));

  // ── Mise 2's image label («with logo», 25 Oct 2026) ──────────────────────
  //
  // The two recipe texts it prints, the model and the rotation in the label
  // profile, and the logo in a collection of its own.
  await expectAllowed('recipes: the title and the ingredients text of the image label', () =>
    wholeWrite(`${A}/recipes/R_LOGO`, {
      bakery: 'main', name: 'Biscotti', ingredients: [],
      labelName: 'BISCOTTI|AL CACAO', labelIngredientsText: 'INGREDIENTI: farina di GRANO tenero, BURRO.',
    }));
  // ⚠️ AN EMPLOYEE TOO: the recipe is canUse, and typing a recipe's label text is work
  // the people at the bench do.
  await expectAllowed('recipes: an employee can save the label texts', () =>
    mergeWrite(`${A}/recipes/R_LOGO`, { bakery: 'main', name: 'Biscotti', ingredients: [], labelName: '' },
      asAccount(SAM)));
  await expectDenied('recipes: a label title longer than any label',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], labelName: 'x'.repeat(201),
    }));
  await expectDenied('recipes: an ingredients text of a whole page',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], labelIngredientsText: 'x'.repeat(2001),
    }));
  await expectDenied('recipes: an ingredients text sent as a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, {
      bakery: 'main', name: 'Pane', ingredients: [], labelIngredientsText: ['farina'],
    }));

  // ── Mise 2's recipe shelf: a category and the archive (25 Oct 2026) ───────
  //
  // Filing a recipe under a category is everybody's work, like the rest of the
  // recipe; archiving and restoring it are for whoever runs the place — but an
  // employee must still be able to save an archived recipe that stays archived.
  await expectAllowed('recipes: a recipe filed under a category', () =>
    wholeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', name: 'Panettone', ingredients: [], category: 'Natale' }));
  await expectAllowed('recipes: an employee files a recipe under a category', () =>
    mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', name: 'Panettone', ingredients: [], category: 'Dolci' },
      asAccount(SAM)));
  await expectAllowed('recipes: an employee takes the category away (the field removed)', () =>
    clearWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', name: 'Panettone', ingredients: [] }, ['category'],
      asAccount(SAM)));
  await expectDenied('recipes: an empty category (no category is no field)',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: '' }));
  await expectDenied('recipes: a category longer than any word on a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: 'x'.repeat(101) }));
  await expectDenied('recipes: a category sent as a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], category: ['Natale'] }));
  await expectDenied('recipes: an archived flag sent as a word',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], archived: 'yes' }));
  await expectDenied('recipes: an employee cannot archive a recipe',
    () => mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', archived: true }, asAccount(SAM)));
  await expectDenied('recipes: an employee cannot create a recipe already archived',
    () => wholeWrite(`${A}/recipes/R_STAFF_NEW`, { bakery: 'main', name: 'Pane', ingredients: [], archived: true },
      asAccount(SAM)));
  await expectAllowed('recipes: …but may send «not archived» on a new one', () =>
    wholeWrite(`${A}/recipes/R_STAFF_NEW`, { bakery: 'main', name: 'Pane', ingredients: [], archived: false },
      asAccount(SAM)));
  await expectAllowed('recipes: the manager archives it', () =>
    mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', archived: true }, asAccount(MAYA)));
  await expectAllowed('recipes: an employee still edits the archived recipe (the flag untouched)', () =>
    mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', name: 'Panettone classico', ingredients: [] }, asAccount(SAM)));
  await expectAllowed('recipes: …even when the save carries the flag as it is', () =>
    mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', name: 'Panettone classico', archived: true }, asAccount(SAM)));
  await expectDenied('recipes: an employee cannot restore it (the flag removed)',
    () => clearWrite(`${A}/recipes/R_SHELF`, { bakery: 'main' }, ['archived'], asAccount(SAM)));
  await expectDenied('recipes: …nor by sending false',
    () => mergeWrite(`${A}/recipes/R_SHELF`, { bakery: 'main', archived: false }, asAccount(SAM)));
  await expectAllowed('recipes: the owner restores it', () =>
    clearWrite(`${A}/recipes/R_SHELF`, { bakery: 'main' }, ['archived']));
  const shelf = await fetch(`${FS}/${A}/recipes/R_SHELF`, { headers: asUser() }).then(r => r.json());
  check('recipes: the restored recipe holds no archived flag and keeps its name',
    !('archived' in (shelf.fields ?? {})) && shelf.fields?.name?.stringValue === 'Panettone classico');

  // ── Mise 2's allergen book: `inBook` (27 Nov 2026) ────────────────────────
  //
  // Whether a loose product is in the counter's printable allergen book. Only `true` is
  // ever stored; absent is «not in the book». Like archiving it is for whoever runs the
  // place — the role is asked only when the flag MOVES — and the one combined clause
  // asks canManage at most once.
  await expectAllowed('recipes: the owner creates a recipe for the allergen book', () =>
    wholeWrite(`${A}/recipes/R_BOOK`, { bakery: 'main', name: 'Torta di prova', ingredients: [] }));
  await expectAllowed('recipes: the owner puts it in the allergen book', () =>
    mergeWrite(`${A}/recipes/R_BOOK`, { bakery: 'main', inBook: true }));
  await expectAllowed('recipes: an employee saves it with the flag untouched', () =>
    mergeWrite(`${A}/recipes/R_BOOK`, { bakery: 'main', name: 'Torta di prova', ingredients: [] }, asAccount(SAM)));
  await expectAllowed('recipes: …and with the flag carried as stored', () =>
    mergeWrite(`${A}/recipes/R_BOOK`, { bakery: 'main', name: 'Torta di prova 2', inBook: true }, asAccount(SAM)));
  await expectDenied('recipes: an employee cannot take it out of the allergen book',
    () => clearWrite(`${A}/recipes/R_BOOK`, { bakery: 'main' }, ['inBook'], asAccount(SAM)));
  await expectAllowed('recipes: the manager takes it out of the allergen book', () =>
    clearWrite(`${A}/recipes/R_BOOK`, { bakery: 'main' }, ['inBook'], asAccount(MAYA)));
  const bookOut = await fetch(`${FS}/${A}/recipes/R_BOOK`, { headers: asUser() }).then(r => r.json());
  check('recipes: the removed flag is no field at all',
    !('inBook' in (bookOut.fields ?? {})) && bookOut.fields?.name?.stringValue === 'Torta di prova 2');
  await expectAllowed('recipes: the manager puts it back', () =>
    mergeWrite(`${A}/recipes/R_BOOK`, { bakery: 'main', inBook: true }, asAccount(MAYA)));
  const bookIn = await fetch(`${FS}/${A}/recipes/R_BOOK`, { headers: asUser() }).then(r => r.json());
  check('recipes: the added flag is stored as true',
    bookIn.fields?.inBook?.booleanValue === true);
  await expectAllowed('recipes: an employee creates a recipe for another test', () =>
    wholeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', name: 'Biscotto di prova', ingredients: [] }, asAccount(SAM)));
  await expectDenied('recipes: an employee cannot put a recipe in the allergen book',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', inBook: true }, asAccount(SAM)));
  await expectDenied('recipes: an employee cannot create a recipe already in the book',
    () => wholeWrite(`${A}/recipes/R_BOOK_NEW`, { bakery: 'main', name: 'Pane di prova', ingredients: [], inBook: true },
      asAccount(SAM)));
  await expectDenied('recipes: the flag is never false, even for the owner',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', inBook: false }));
  await expectDenied('recipes: the flag sent as a word',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', inBook: 'yes' }));
  await expectDenied('recipes: a member of another venue cannot put it in the book',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', inBook: true }, asAccount(BOB)));
  await expectDenied('recipes: signed out cannot put it in the book',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', inBook: true }, noAuth()));
  const bookEnd = await fetch(`${FS}/${A}/recipes/R_BOOK2`, { headers: asUser() }).then(r => r.json());
  check('recipes: the refused writes left the second recipe out of the book',
    !('inBook' in (bookEnd.fields ?? {})));

  // ── Mise 2's hand-edited ingredient line (30 Nov 2026) ─────────────────────
  //
  // labelIngredientsOverride (≤ 2000) + labelIngredientsBasis (≤ 64): what a sold label
  // declares, on the responsibility of whoever runs the place — so only they may write,
  // change or remove it; an employee's save that leaves both as stored still passes.
  const handLine = 'Farina di GRANO tenero tipo 0, acqua, sale';
  await expectAllowed('recipes: the owner saves a hand-edited ingredient line', () =>
    mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: handLine, labelIngredientsBasis: '9e3779b9' }));
  await expectAllowed('recipes: an employee saves the recipe with the line untouched', () =>
    mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', name: 'Biscotto di prova 2', ingredients: [] }, asAccount(SAM)));
  await expectAllowed('recipes: …and with the line carried as stored', () =>
    mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: handLine, labelIngredientsBasis: '9e3779b9' },
      asAccount(SAM)));
  await expectDenied('recipes: an employee cannot change the hand-edited line',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: 'Farina, acqua' }, asAccount(SAM)));
  await expectDenied('recipes: …nor its fingerprint',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsBasis: '00000000' }, asAccount(SAM)));
  await expectDenied('recipes: …nor remove it',
    () => clearWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main' }, ['labelIngredientsOverride', 'labelIngredientsBasis'],
      asAccount(SAM)));
  await expectDenied('recipes: an employee cannot create a recipe with a hand-edited line',
    () => wholeWrite(`${A}/recipes/R_HAND_NEW`, { bakery: 'main', name: 'Pane di prova', ingredients: [], labelIngredientsOverride: 'x' },
      asAccount(SAM)));
  await expectAllowed('recipes: the manager keeps the text with a new fingerprint', () =>
    mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsBasis: 'a1b2c3d4' }, asAccount(MAYA)));
  await expectDenied('recipes: a runaway hand-edited line',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: 'x'.repeat(2001) }));
  await expectAllowed('recipes: …but 2000 characters is fine', () =>
    mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: 'x'.repeat(2000) }));
  await expectDenied('recipes: a fingerprint longer than 64',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsBasis: 'f'.repeat(65) }));
  await expectDenied('recipes: a hand-edited line that is not text',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: 12 }));
  await expectDenied('recipes: a member of another venue cannot write the line',
    () => mergeWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main', labelIngredientsOverride: handLine }, asAccount(BOB)));
  await expectAllowed('recipes: the manager rebuilds from the recipe (both removed)', () =>
    clearWrite(`${A}/recipes/R_BOOK2`, { bakery: 'main' }, ['labelIngredientsOverride', 'labelIngredientsBasis'], asAccount(MAYA)));
  const handEnd = await fetch(`${FS}/${A}/recipes/R_BOOK2`, { headers: asUser() }).then(r => r.json());
  check('recipes: the rebuilt recipe holds neither field and keeps its name',
    !('labelIngredientsOverride' in (handEnd.fields ?? {})) && !('labelIngredientsBasis' in (handEnd.fields ?? {}))
      && handEnd.fields?.name?.stringValue === 'Biscotto di prova 2');

  await expectAllowed('labels: the venue\'s list of recipe categories', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: ['Natale', 'Estate', 'Pane'] }));
  await expectAllowed('labels: …and an empty one', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: [] }, asAccount(MAYA)));
  await expectDenied('labels: a list of categories used as free storage',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: Array.from({ length: 101 }, (_, i) => `c${i}`) }));
  await expectDenied('labels: the categories sent as one word',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: 'Natale' }));
  await expectDenied('labels: an employee cannot change the categories',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', recipeCategories: ['Natale'] }, asAccount(SAM)));

  await expectAllowed('labels: the model and the rotation of the image label', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', template: 'logo', rotate180: true }));
  await expectAllowed('labels: the sale label without a logo', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', template: 'nologo' }));
  await expectDenied('labels: a model the app has never heard of',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', template: 'fancy' }));
  await expectDenied('labels: a rotation sent as a word',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', rotate180: 'yes' }));
  await expectDenied('labels: an employee cannot switch the model',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', template: 'standard' }, asAccount(SAM)));

  // ── Mise 2's HACCP label (image labels step 2, 26 Oct 2026) ──────────────
  await expectAllowed('labels: the HACCP fields, size and list category', () =>
    mergeWrite(`${A}/config/labels`, {
      bakery: 'main',
      haccpFields: {
        name: 'print', preparedOn: 'print', useBy: 'print', lot: 'blank', preparedBy: 'off', storage: 'print',
        blastChilledOn: 'blank', frozenOn: 'off', openedOn: 'off', quantity: 'blank', allergens: 'print',
      },
      haccpSize: '60x40', haccpCategory: 'Semilavorati',
    }));
  await expectAllowed('labels: the manager changes the HACCP fields', () =>
    mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpFields: { lot: 'print', allergens: 'blank' } }, asAccount(MAYA)));
  await expectAllowed('labels: the HACCP list category taken away (every recipe)', () =>
    clearWrite(`${A}/config/labels`, { bakery: 'main' }, ['haccpCategory']));
  await expectDenied('labels: a HACCP field the app does not know',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpFields: { colour: 'print' } }));
  await expectDenied('labels: a HACCP state the app does not know',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpFields: { lot: 'maybe' } }));
  await expectDenied('labels: the last HACCP field with a state the app does not know',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpFields: { allergens: 'never' } }));
  await expectDenied('labels: the HACCP fields sent as a list',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpFields: ['name'] }));
  await expectDenied('labels: a HACCP size the app has no page for',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpSize: '100x100' }));
  await expectDenied('labels: an empty HACCP list category (none is no field)',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpCategory: '' }));
  await expectDenied('labels: an employee cannot change the HACCP label',
    () => mergeWrite(`${A}/config/labels`, { bakery: 'main', haccpSize: '50x30' }, asAccount(SAM)));
  await expectAllowed('recipes: an employee writes how a semi-finished good is kept', () =>
    mergeWrite(`${A}/recipes/R_LOGO`, { bakery: 'main', name: 'Biscotti', ingredients: [], haccpStorage: 'In frigorifero a +4 °C' },
      asAccount(SAM)));
  await expectDenied('recipes: a storage text of a whole page',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], haccpStorage: 'x'.repeat(201) }));
  await expectDenied('recipes: a storage text sent as a list',
    () => wholeWrite(`${A}/recipes/R_BAD`, { bakery: 'main', name: 'Pane', ingredients: [], haccpStorage: ['frigo'] }));

  const logo = (over = {}) => ({
    bakery: 'main', png: 'data:image/png;base64,iVBORw0KGgo=', width: 1320, height: 364,
    updatedAt: '2026-10-25T10:00:00.000Z', ...over,
  });
  await expectAllowed('logo: whoever runs the place uploads it',
    () => wholeWrite(`${A}/label-assets/logo`, logo()));
  await expectAllowed('logo: the manager too',
    () => wholeWrite(`${A}/label-assets/logo`, logo(), asAccount(MAYA)));
  await expectDenied('logo: an employee cannot change it',
    () => wholeWrite(`${A}/label-assets/logo`, logo(), asAccount(SAM)));
  await expectAllowed('logo: …but can read it, or no label could be printed',
    readAs(SAM, `${A}/label-assets/logo`));
  await expectDenied('logo: any other document in that collection',
    () => wholeWrite(`${A}/label-assets/banner`, logo()));
  await expectDenied('logo: another venue\'s member reads nothing here',
    readAs(BOB, `${A}/label-assets/logo`));
  await seedDoc('locations/trattoria-x/label-assets/logo', logo({ bakery: 'trattoria-x' }));
  await expectDenied('logo: a venue with the catalogue off shows it to nobody',
    readAs(BOB, 'locations/trattoria-x/label-assets/logo'));
  const big = 'data:image/png;base64,' + 'A'.repeat(400000 - 'data:image/png;base64,'.length);
  await expectAllowed('logo: a picture exactly at the ceiling',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ png: big })));
  await expectDenied('logo: a picture bigger than the ceiling',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ png: big + 'A' })));
  await expectDenied('logo: an address elsewhere instead of the picture itself',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ png: 'https://example.test/logo.png' })));
  await expectDenied('logo: a picture that is not a PNG',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ png: 'data:image/svg+xml;base64,PHN2Zz4=' })));
  await expectDenied('logo: drawn at a width the label does not use',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ width: 2400 })));
  await expectDenied('logo: taller than the label',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ height: 5000 })));
  await expectDenied('logo: a key nobody put in the whitelist',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ url: 'http://example.test/x.png' })));
  await expectDenied('logo: stamped with another venue',
    () => wholeWrite(`${A}/label-assets/logo`, logo({ bakery: 'trattoria-x' })));
  await expectDenied('logo: an employee cannot take it away',
    () => deleteWrite(`${A}/label-assets/logo`, asAccount(SAM)));
  await expectAllowed('logo: whoever runs the place can',
    () => deleteWrite(`${A}/label-assets/logo`));
  await expectDenied('logo: not readable by a signed-out visitor',
    () => fetch(`${FS}/${A}/label-assets/logo`, { headers: noAuth() }));

  // ── The print queue ───────────────────────────────────────────────────────
  //
  // ⚠️ THE TRANSITIONS ARE THE POINT. Two agents running at once both see a queued
  // job and both try to take it; only the one whose write lands on a document still
  // saying «queued» may win, or the label prints twice.
  const job = (over = {}) => ({
    bakery: 'main', status: 'queued', payload: '^XA^CI28^FDPane^FS^XZ', copies: 1,
    createdAt: '2026-09-03T10:00:00.000Z', createdBy: ALICE.uid, ...over,
  });

  await expectAllowed('queue: the counter can put a label in the queue', () =>
    wholeWrite(`${A}/print-jobs/J1`, job()));

  // ⚠️ CREATING A JOB IS canUse, NOT canManage — printing a label at the counter is
  // exactly who this exists for. SAM is a plain employee.
  await expectAllowed('queue: an EMPLOYEE can print, which is the whole point', () =>
    wholeWrite(`${A}/print-jobs/J_SAM`, job({ createdBy: SAM.uid }), asAccount(SAM)));

  await expectDenied('queue: a job created in somebody else s name',
    () => wholeWrite(`${A}/print-jobs/J_FAKE`, job({ createdBy: SAM.uid })));
  await expectDenied('queue: a job that is born already claimed',
    () => wholeWrite(`${A}/print-jobs/J_BORN`, job({ status: 'claimed' })));
  await expectDenied('queue: an empty job — a sheet of blank paper',
    () => wholeWrite(`${A}/print-jobs/J_EMPTY`, job({ payload: '' })));
  await expectDenied('queue: a runaway job',
    () => wholeWrite(`${A}/print-jobs/J_HUGE`, job({ payload: 'x'.repeat(20001) })));
  await expectDenied('queue: a whole roll of copies from one tap',
    () => wholeWrite(`${A}/print-jobs/J_MANY`, job({ copies: 5000 })));
  await expectDenied('queue: a key nobody put in the whitelist',
    () => wholeWrite(`${A}/print-jobs/J_EXTRA`, { ...job(), printerIp: '10.0.0.5' }));

  // ⚠️⚠️ A PRINTER OBEYS MORE THAN LABELS (security audit, 23 Sep 2026). In ZPL a ~ is
  // a control command — ~JR resets the printer — and the app writes every ~ in a
  // product's text as its hex code, so a real label never holds one.
  await expectAllowed('queue: a real label, over several lines, as the app writes it',
    () => wholeWrite(`${A}/print-jobs/J_LINES`, job({ payload: '^XA\n^CI28\n^FH\n^FDAroma _7E naturale^FS\n^XZ\n' })));
  await expectDenied('queue: a printer reset instead of a label',
    () => wholeWrite(`${A}/print-jobs/J_RESET`, job({ payload: '~JR' })));
  await expectDenied('queue: a control command tucked inside a label, past a line break',
    () => wholeWrite(`${A}/print-jobs/J_HIDDEN`, job({ payload: '^XA\n^FDPane^FS\n~JR\n^XZ' })));

  // ⚠️ THE «WITH LOGO» LABEL (Mise 2, image labels 1b): a picture as ^GFA Z64, through the
  // same door and under the same limit — measured far under it, so the limit was kept.
  // Its darkness (the owner's ~SD28) belongs to the agent's own settings, never to a job.
  const z64 = deflateSync(Buffer.alloc(80 * 480, 0x0f)).toString('base64');
  const imageLabel = ['^XA', '^PW640', '^LL480', '^LH0,0', '^POI', '^PR2', '^PQ2',
    `^FO0,0^GFA,38400,38400,80,:Z64:${z64}:1A2B^FS`, '^XZ', ''].join('\n');
  await expectAllowed('queue: the «with logo» label, a picture, as the app writes it',
    () => wholeWrite(`${A}/print-jobs/J_IMAGE`, job({ payload: imageLabel, copies: 2 })));
  await expectAllowed('queue: …up to the limit itself, 20 000 characters',
    () => wholeWrite(`${A}/print-jobs/J_EDGE`, job({ payload: `^XA^FD${'x'.repeat(20000 - 12)}^FS^XZ` })));
  await expectDenied('queue: the darkness sent from a phone instead of the agent’s settings',
    () => wholeWrite(`${A}/print-jobs/J_DARK`, job({ payload: `~SD28\n${imageLabel}` })));
  await expectDenied('queue: a darkness key beside the job',
    () => wholeWrite(`${A}/print-jobs/J_DARKKEY`, { ...job({ payload: imageLabel }), darkness: 28 }));
  await expectDenied('queue: an employee cannot queue a picture in somebody else s name either',
    () => wholeWrite(`${A}/print-jobs/J_IMG_FAKE`, job({ payload: imageLabel, createdBy: ALICE.uid }), asAccount(SAM)));

  // Claiming it.
  await expectAllowed('queue: an agent claims a waiting job', () =>
    mergeWrite(`${A}/print-jobs/J1`, {
      status: 'claimed', claimedBy: ALICE.uid, claimedAt: '2026-09-03T10:00:05.000Z',
    }));
  await expectDenied('queue: …and a SECOND agent cannot claim the same one',
    () => mergeWrite(`${A}/print-jobs/J1`, {
      status: 'claimed', claimedBy: SAM.uid, claimedAt: '2026-09-03T10:00:06.000Z',
    }, asAccount(SAM)));

  // ⚠️⚠️ THE ONE THAT PREVENTS A LABEL PRINTING TWICE.
  await expectDenied('queue: a claimed job can never go back to the queue',
    () => mergeWrite(`${A}/print-jobs/J1`, { status: 'queued' }));

  // ⚠️ AND THE ONE THAT PREVENTS A LABEL SAYING SOMETHING ELSE. An update that could
  // rewrite the payload would let one device change what another device's label
  // prints, between the tap and the paper.
  await expectDenied('queue: what a job SAYS cannot be rewritten after it is queued',
    () => mergeWrite(`${A}/print-jobs/J1`, { payload: '^XA^FDsomething else^FS^XZ' }));
  await expectDenied('queue: nor who asked for it',
    () => mergeWrite(`${A}/print-jobs/J1`, { createdBy: SAM.uid }));

  await expectAllowed('queue: the agent reports it printed', () =>
    mergeWrite(`${A}/print-jobs/J1`, { status: 'done' }));
  await expectDenied('queue: a finished job cannot be reopened',
    () => mergeWrite(`${A}/print-jobs/J1`, { status: 'claimed' }));

  await expectAllowed('queue: a printed job is cleared away', () =>
    deleteWrite(`${A}/print-jobs/J1`));

  await expectAllowed('queue: another label, claimed…', () => wholeWrite(`${A}/print-jobs/J_SURE`, job()));
  await expectAllowed('queue: …by the shop computer', () => mergeWrite(`${A}/print-jobs/J_SURE`, {
    status: 'claimed', claimedBy: ALICE.uid, claimedAt: '2026-09-03T10:00:05.000Z' }));
  await expectDenied('queue: «confirmed» is yes or no, never a text',
    () => mergeWrite(`${A}/print-jobs/J_SURE`, { status: 'done', confirmed: 'yes' }));
  await expectAllowed('queue: the printer counted the label out', () =>
    mergeWrite(`${A}/print-jobs/J_SURE`, { status: 'done', confirmed: true }));
  await expectDenied('queue: a job is not born confirmed',
    () => wholeWrite(`${A}/print-jobs/J_BORNSURE`, job({ confirmed: true })));

  // ── The ready labels: read by the venue, written by no client ─────────────
  await seedDoc(`${A}/ready-labels/L1`, { bakery: 'main', name: 'Test biscuits', width: 640, height: 480 });
  await expectAllowed('ready labels: an employee reads them', readAs(SAM, `${A}/ready-labels/L1`));
  await expectDenied('ready labels: not even the owner writes one from the app',
    () => wholeWrite(`${A}/ready-labels/L2`, { bakery: 'main', name: 'Mine' }));
  await expectDenied('ready labels: …nor changes one',
    () => mergeWrite(`${A}/ready-labels/L1`, { name: 'Changed' }));
  await expectDenied('ready labels: …nor deletes one', () => deleteWrite(`${A}/ready-labels/L1`));

  // ── The heartbeat ─────────────────────────────────────────────────────────
  await expectAllowed('agent: the shop computer says it is listening', () =>
    wholeWrite(`${A}/print-agents/PC1`, {
      bakery: 'main', lastSeenAt: '2026-09-03T10:00:00.000Z',
      printer: 'ZDesigner ZD620', version: '1.0.0',
    }, asAccount(SAM)));
  await expectDenied('agent: a heartbeat with no time on it',
    () => wholeWrite(`${A}/print-agents/PC2`, { bakery: 'main', lastSeenAt: 12345 }));
  await expectAllowed('agent: an employee CAN read whether the printer is there',
    readAs(SAM, `${A}/print-agents/PC1`));
  await expectDenied('agent: retiring a computer belongs to whoever runs the place',
    () => deleteWrite(`${A}/print-agents/PC1`, asAccount(SAM)));
  await expectAllowed('agent: …and the owner can', () => deleteWrite(`${A}/print-agents/PC1`));
}

// ── Run ──────────────────────────────────────────────────────────────────────
await requireEmulators();
ALICE = await account('alice');
BOB = await account('bob');
NOBODY = await account('nobody');
CLIENT_A = await account('client-a');
CLIENT_B = await account('client-b');
SAM = await account('sam');
LEGACY = await account('legacy');
MAYA = await account('maya');
SALES = await account('sales');
KITCHEN = await account('kitchen');
TOKEN = ALICE.token;

// ── pastries/{Weekday} ───────────────────────────────────────────────────────
// Seven documents, one per weekday, holding what has to be put to prove. Unlike
// suppliers/ingredients/drafts this collection is written WHOLE, so its fields
// can be REQUIRED — there is no phone anywhere still running an older writer.
// The id is pinned to the seven weekday names, so the collection cannot grow a
// document that means nothing.
async function pastries() {
  await wipe();
  await seedAccess();
  const A = 'locations/main';
  const day = (d, extra = {}) => ({
    bakery: 'main', day: d, items: [], updatedAt: '2026-08-05T20:00:00.000Z', ...extra,
  });
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });

  // ── What the app really writes must be accepted ──
  await expectAllowed('a day with its pastries on it', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', {
      items: [{ name: 'Cornetti', qty: 24 }, { name: 'Bomboloni', qty: 10 }],
    })));

  // An empty list is how a day gets CLEARED — the app has no other way to do it,
  // because delete is refused below.
  await expectAllowed('a day with nothing to prove', () =>
    wholeWrite(`${A}/pastries/Sunday`, day('Sunday')));

  for (const d of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    await expectAllowed(`the weekday id ${d}`, () => wholeWrite(`${A}/pastries/${d}`, day(d)));
  }

  // The row's own note («9x3»). ⚠️ THE RULES DO NOT JUDGE IT, because they cannot look inside a
  // list: this pins that the note needs no rules change and reaches the database as it is. Its
  // length is kept by js/pastries/pastries-model.js, like the length of a name.
  await expectAllowed('a pastry carrying its own note, next to one without', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', {
      items: [{ name: 'Cornetti', qty: 27, note: '9x3' }, { name: 'Bomboloni', qty: 10 }],
    })));

  await expectAllowed('a member reads a day', readAs(ALICE, `${A}/pastries/Monday`));

  // ── The standing note ──
  await expectAllowed('a day carrying its standing note', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', {
      items: [{ name: 'Cornetti', qty: 24 }],
      note: 'Butter is low\nCheck the fridge',
    })));

  // ⚠️ THE CHECK THAT MATTERS MOST. `note` is optional, so a phone still on the
  // version before notes existed — which writes no note at all — must keep
  // saving. Make this required and every one of its saves is refused, silently
  // and permanently, until someone updates it.
  await expectAllowed('a phone that predates the note still saves its day', () =>
    wholeWrite(`${A}/pastries/Tuesday`, {
      bakery: 'main', day: 'Tuesday', items: [], updatedAt: '2026-08-05T20:00:00.000Z',
    }));

  await expectAllowed('an empty note', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { note: '' })));
  await expectDenied('a note longer than the cap', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { note: bigString(501) })));
  await expectDenied('a note that is not text', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { note: 42 })));
  await expectDenied('a note that is a list', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { note: ['a'] })));

  // ── ...and nothing else ──
  await expectDenied('an id that is not a weekday', () =>
    wholeWrite(`${A}/pastries/Funday`, day('Funday')));
  await expectDenied('a weekday in the wrong case', () =>
    wholeWrite(`${A}/pastries/monday`, day('monday')));
  await expectDenied('a date instead of a weekday', () =>
    wholeWrite(`${A}/pastries/2026-08-05`, day('2026-08-05')));
  // ⚠️ matches() in rules is RE2 and UNANCHORED unless you say so, which is why
  // the id is checked against a LIST. This is the check that would catch it.
  await expectDenied('a weekday with something stuck to it', () =>
    wholeWrite(`${A}/pastries/xMondayx`, day('xMondayx')));

  await expectDenied('a key nobody declared', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { qty: 3 })));
  await expectDenied('a day missing its stamp', () =>
    wholeWrite(`${A}/pastries/Monday`, { day: 'Monday', items: [], updatedAt: 'x' }));
  await expectDenied('items as a string', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { items: 'Cornetti' })));
  await expectDenied('items as a map', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { items: { a: 1 } })));
  await expectDenied('a runaway number of pastries', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', {
      items: Array.from({ length: 101 }, (_, i) => ({ name: `P${i}`, qty: 1 })),
    })));
  await expectDenied('an updatedAt long enough to be a payload', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { updatedAt: bigString(65) })));

  // The field and the folder can never disagree.
  await expectDenied('a document filed under a different day than it names', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Tuesday')));

  // ── Isolation ──
  await expectDenied('a stamp naming another location', () =>
    wholeWrite(`${A}/pastries/Monday`, day('Monday', { bakery: 'trattoria-x' })));
  await expectDenied('writing into another location entirely', () =>
    wholeWrite('locations/trattoria-x/pastries/Monday',
      { bakery: 'trattoria-x', day: 'Monday', items: [], updatedAt: 'x' }, asAccount(ALICE)));
  await expectDenied('reading another location',
    readAs(ALICE, 'locations/trattoria-x/pastries/Monday'));

  // ── The section gate ──
  await expectDenied('an orders-only location is refused pastries',
    readAs(BOB, 'locations/trattoria-x/pastries/Monday'));
  await expectDenied('…and cannot write them either', () =>
    wholeWrite('locations/trattoria-x/pastries/Monday',
      { bakery: 'trattoria-x', day: 'Monday', items: [], updatedAt: 'x' }, asAccount(BOB)));

  // ── Never deletable ──
  // Emptying a day is items: [], an ordinary update, so the destructive verb is
  // simply not reachable from a phone.
  await expectDenied('a day cannot be deleted, even by its owner', () =>
    deleteWrite(`${A}/pastries/Monday`, asAccount(ALICE)));

  await expectDenied('a signed-out device reads nothing', () =>
    fetch(`${FS}/${A}/pastries/Monday`, { headers: noAuth() }));
}

// ── pastry-logs/{date}_{Weekday} ─────────────────────────────────────────────
// A night's proving, kept as a record. One document per work date per weekday
// list; accepting twice in one night replaces rather than adds.
async function pastryLogs() {
  await wipe();
  await seedAccess();
  const A = 'locations/main';
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const log = (date, day, extra = {}) => ({
    bakery: 'main', date, day,
    items: [{ name: 'Cornetti', qty: 24 }],
    createdAt: '2026-08-05T20:00:00.000Z',
    updatedAt: '2026-08-05T20:00:00.000Z',
    ...extra,
  });

  // ── What Accept really writes ──
  await expectAllowed('a record of a night', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Wednesday`, log('2026-08-05', 'Wednesday')));
  await expectAllowed('…carrying the standing note it was proved under', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Wednesday`,
      log('2026-08-05', 'Wednesday', { note: 'Butter is low' })));
  await expectAllowed('…with a pastry carrying its own note', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Wednesday`,
      log('2026-08-05', 'Wednesday', { items: [{ name: 'Cornetti', qty: 27, note: '9x3' }] })));
  await expectAllowed('a night with nothing proved', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-06_Thursday`,
      log('2026-08-06', 'Thursday', { items: [] })));
  for (const d of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    await expectAllowed(`a record for the ${d} list`, () =>
      wholeWrite(`${A}/pastry-logs/2026-08-05_${d}`, log('2026-08-05', d)));
  }
  await expectAllowed('a member reads a record', readAs(ALICE, `${A}/pastry-logs/2026-08-05_Wednesday`));

  // ── The id has to be the two fields, joined ──
  await expectDenied('an id that does not match its own fields', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`, log('2026-08-05', 'Tuesday')));
  await expectDenied('a weekday that is not one', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Funday`, log('2026-08-05', 'Funday')));
  await expectDenied('a weekday in the wrong case', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_monday`, log('2026-08-05', 'monday')));
  await expectDenied('a date the wrong way round', () =>
    wholeWrite(`${A}/pastry-logs/05-08-2026_Monday`, log('05-08-2026', 'Monday')));
  // ⚠️ Probed against the emulator rather than assumed: matches() compares the
  // WHOLE string, so this stays refused even with the anchors removed. The
  // check is kept because it pins the BEHAVIOUR — an id with rubbish around the
  // date is refused — which is what matters whoever rewrites the pattern.
  await expectDenied('a date with something stuck to it', () =>
    wholeWrite(`${A}/pastry-logs/xx2026-08-05xx_Monday`, log('xx2026-08-05xx', 'Monday')));
  await expectDenied('an id with no weekday at all', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05`, log('2026-08-05', 'Monday')));

  // ── …and nothing else ──
  await expectDenied('a key nobody declared', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`, log('2026-08-05', 'Monday', { total: 60 })));
  await expectDenied('a record missing its stamp', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`, {
      date: '2026-08-05', day: 'Monday', items: [], createdAt: 'x', updatedAt: 'x',
    }));
  await expectDenied('items as a string', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`, log('2026-08-05', 'Monday', { items: 'Cornetti' })));
  await expectDenied('a runaway number of rows', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`, log('2026-08-05', 'Monday', {
      items: Array.from({ length: 101 }, (_, i) => ({ name: `P${i}`, qty: 1 })),
    })));
  await expectDenied('a note past the cap', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`,
      log('2026-08-05', 'Monday', { note: bigString(501) })));
  await expectDenied('a createdAt long enough to be a payload', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`,
      log('2026-08-05', 'Monday', { createdAt: bigString(65) })));

  // ── Isolation ──
  await expectDenied('a stamp naming another location', () =>
    wholeWrite(`${A}/pastry-logs/2026-08-05_Monday`,
      log('2026-08-05', 'Monday', { bakery: 'trattoria-x' })));
  await expectDenied('writing a record into another location', () =>
    wholeWrite('locations/trattoria-x/pastry-logs/2026-08-05_Monday',
      { ...log('2026-08-05', 'Monday'), bakery: 'trattoria-x' }, asAccount(ALICE)));
  await expectDenied('reading another location\'s records',
    readAs(ALICE, 'locations/trattoria-x/pastry-logs/2026-08-05_Monday'));
  await expectDenied('an orders-only location is refused the records',
    readAs(BOB, 'locations/trattoria-x/pastry-logs/2026-08-05_Monday'));
  await expectDenied('…and cannot write one either', () =>
    wholeWrite('locations/trattoria-x/pastry-logs/2026-08-05_Monday',
      { ...log('2026-08-05', 'Monday'), bakery: 'trattoria-x' }, asAccount(BOB)));
  await expectDenied('a signed-out device reads nothing', () =>
    fetch(`${FS}/${A}/pastry-logs/2026-08-05_Monday`, { headers: noAuth() }));

  // ⚠️ DELETE IS ALLOWED, DELIBERATELY — and nothing but a person ever asks for
  // it. The app deletes no record on its own; the 15 days are a display window
  // in pastries-log-model.js that hides and never removes. Refusing the delete
  // would take away the only way to undo a record made by mistake.
  await expectAllowed('a member can remove a record — the window is enforced in code, not here',
    () => deleteWrite(`${A}/pastry-logs/2026-08-05_Monday`, asAccount(ALICE)));
  await expectDenied('…but not one belonging to another location',
    () => deleteWrite('locations/trattoria-x/pastry-logs/2026-08-05_Monday', asAccount(ALICE)));
}


// Finished products and their append-only margin history. A brand-new collection
// and a brand-new SECTION: the venues that must not have it list it false, exactly
// as production must before this deploys.
async function products() {
  await wipe();
  await seedAccess();

  const P = 'locations/main/products';
  const product = (over = {}) => ({
    bakery: 'main', name: 'Cornetto',
    components: [{ recipeId: 'DOUGH', qtyKg: 10 }],
    packaging: [{ ingredientId: 'BOX', qtyPcs: 100 }],
    sellingMode: 'piece', piecesPerBatch: 100,
    sellingPrice: 1.2, vatRate: 20, foodCostTarget: 30, ...over,
  });

  await expectAllowed('save a finished product', () => wholeWrite(`${P}/P1`, product()));
  await expectAllowed('create one with an auto id', () => createWrite(P, product()));

  // A product is created before anybody knows its price, so a half-filled one has
  // to be saveable — the screen says what is missing, it is not the rules' job.
  await expectAllowed('save a product with nothing but a name', () =>
    wholeWrite(`${P}/P2`, { bakery: 'main', name: 'Not filled in yet' }));
  await expectAllowed('…and one whose fields are explicitly empty', () =>
    wholeWrite(`${P}/P2`, {
      bakery: 'main', name: 'Not filled in yet', components: [], packaging: [],
      sellingMode: null, piecesPerBatch: null, sellingPrice: null,
      vatRate: null, foodCostTarget: null,
    }));

  // ⚠️ ZERO IS A REAL VAT RATE. Most takeaway bakery in the UK is zero-rated, so a
  // rule demanding a positive rate would refuse the bakery's main line.
  await expectAllowed('a zero-rated product', () => wholeWrite(`${P}/P1`, product({ vatRate: 0 })));
  await expectAllowed('sold by weight, with no pieces-per-batch', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'weight', piecesPerBatch: null })));

  await expectDenied('a product with no name', () =>
    wholeWrite(`${P}/P3`, { bakery: 'main', components: [] }));
  await expectDenied('a product with an empty name', () =>
    wholeWrite(`${P}/P3`, { bakery: 'main', name: '' }));
  await expectDenied('an unknown key on a product', () =>
    wholeWrite(`${P}/P1`, product({ costPerKg: 3.2 })));
  await expectDenied('a selling mode nobody writes', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pezzo' })));
  await expectDenied('a negative VAT rate', () => wholeWrite(`${P}/P1`, product({ vatRate: -20 })));
  await expectDenied('a VAT rate above 100', () => wholeWrite(`${P}/P1`, product({ vatRate: 120 })));
  await expectDenied('a selling price of zero', () => wholeWrite(`${P}/P1`, product({ sellingPrice: 0 })));
  await expectDenied('a price sent as text', () => wholeWrite(`${P}/P1`, product({ sellingPrice: '1.20' })));
  await expectDenied('pieces-per-batch of zero — it is a divisor', () =>
    wholeWrite(`${P}/P1`, product({ piecesPerBatch: 0 })));
  await expectDenied('a food-cost target above 100', () =>
    wholeWrite(`${P}/P1`, product({ foodCostTarget: 150 })));
  await expectDenied('a runaway number of components', () =>
    wholeWrite(`${P}/P1`, product({ components: Array.from({ length: 101 }, () => ({ recipeId: 'X', qtyKg: 1 })) })));
  await expectDenied('a product stamped for another location', () =>
    wholeWrite(`${P}/P1`, product({ bakery: 'trattoria-x' })));

  // ── By the pack, ingredients on the lines, and the product model (13 Sep 2026) ──
  await expectAllowed('sold by the pack, the pack holding a weight', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pack', packSize: 250, packUnit: 'g', model: 2 })));
  await expectAllowed('sold by the pack, the pack holding pieces', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pack', packSize: 6, packUnit: 'pcs', model: 2 })));
  await expectAllowed('an ingredient added straight to the product, beside its recipe', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, components: [
      { recipeId: 'DOUGH', qtyKg: 10 }, { kind: 'ingredient', ingredientId: 'SUGAR', qty: 50, unit: 'g' },
    ] })));
  await expectDenied('a pack unit nobody writes', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pack', packSize: 250, packUnit: 'box', model: 2 })));
  await expectDenied('a pack that holds nothing', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pack', packSize: 0, packUnit: 'g', model: 2 })));
  await expectDenied('a pack size sent as text', () =>
    wholeWrite(`${P}/P1`, product({ sellingMode: 'pack', packSize: '250', packUnit: 'g', model: 2 })));
  await expectDenied('a product model sent as text', () => wholeWrite(`${P}/P1`, product({ model: '2' })));
  await expectDenied('a product model of zero', () => wholeWrite(`${P}/P1`, product({ model: 0 })));
  // ⚠️⚠️ The ceiling: a product saved by hand with a higher model could never be saved by
  // any phone again (7 Oct 2026 security audit). Mise 2 writes 4 (20 Nov 2026; 3 from 10 Nov), so 5 is the
  // first number above the app's.
  await expectDenied('⚠️⚠️ a product model above the app\'s (5)', () =>
    wholeWrite(`${P}/P1`, product({ model: 5 })));
  await expectDenied('…nor 100, the old ceiling', () => createWrite(P, product({ model: 100 })));

  // ⚠️⚠️ THE OLD-PHONE GUARD. A product is written WHOLE; a phone on the version before
  // ingredient lines and packs would save one back without them and delete them.
  await seedDoc(`${P}/MODEL2`, product({ model: 2, sellingMode: 'pack', packSize: 250, packUnit: 'g' }));
  await expectDenied('⚠️⚠️ an out-of-date phone saving a model-2 product WITHOUT the model', () =>
    wholeWrite(`${P}/MODEL2`, product()));
  await expectDenied('…nor saving it back as an older model', () =>
    wholeWrite(`${P}/MODEL2`, product({ model: 1 })));
  await expectAllowed('the current app saves it', () =>
    wholeWrite(`${P}/MODEL2`, product({ model: 2, sellingMode: 'pack', packSize: 300, packUnit: 'g' })));
  await seedDoc(`${P}/LEGACY`, product());
  await expectAllowed('a product nobody has saved since stays writable by an old phone', () =>
    wholeWrite(`${P}/LEGACY`, product({ sellingPrice: 1.3 })));
  await expectAllowed('…and the current app brings it up to the model', () =>
    wholeWrite(`${P}/LEGACY`, product({ model: 2 })));
  await expectAllowed('a new product created with the model', () => createWrite(P, product({ model: 2 })));

  // ── The time one batch takes (13 Sep 2026). Not money: the rate is elsewhere. ──
  await expectAllowed('a product with the time one batch takes, and how many people', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, labourMinutes: 90, labourPeople: 2 })));
  await expectAllowed('…or with the time cleared', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, labourMinutes: null, labourPeople: null })));
  await expectDenied('work time of zero minutes', () => wholeWrite(`${P}/P1`, product({ model: 2, labourMinutes: 0 })));
  await expectDenied('work time sent as text', () => wholeWrite(`${P}/P1`, product({ model: 2, labourMinutes: '90' })));
  await expectDenied('nobody working on it', () => wholeWrite(`${P}/P1`, product({ model: 2, labourPeople: 0 })));

  // ── «Finished product, no weight loss» (Nov 2026): a boolean, nothing else ──
  await expectAllowed('a product marked as losing no weight', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, noWeightLoss: true })));
  await expectAllowed('…or explicitly not', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, noWeightLoss: false })));
  await expectDenied('no weight loss sent as text', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, noWeightLoss: 'true' })));
  await expectDenied('no weight loss sent as a number', () =>
    wholeWrite(`${P}/P1`, product({ model: 2, noWeightLoss: 1 })));

  // ── Mise 2: the product owns its oven loss (model 3, 10 Nov 2026) ──
  // The recipe lines hold RAW kilos and two weights in grams say what the batch loses. Its own
  // document, so P1 stays at model 2 for every case above and below.
  const OWN = `${P}/OWNLOSS`;
  await expectAllowed('Mise 2 saves a product with its raw and cooked weights', () =>
    wholeWrite(OWN, product({ model: 3, rawGrams: 790, cookedGrams: 690 })));
  await expectAllowed('…with a cooked weight alone (the raw one is the lines\' total)', () =>
    wholeWrite(OWN, product({ model: 3, cookedGrams: 690 })));
  await expectAllowed('…with a weight that has decimals', () =>
    wholeWrite(OWN, product({ model: 3, cookedGrams: 689.5 })));
  await expectAllowed('…not weighed at all', () => wholeWrite(OWN, product({ model: 3 })));
  await expectAllowed('…keeping a wrong pair in red: cooked heavier than raw', () =>
    wholeWrite(OWN, product({ model: 3, rawGrams: 690, cookedGrams: 790 })));
  await expectAllowed('a new product created by Mise 2', () =>
    createWrite(P, product({ model: 3, cookedGrams: 880 })));
  await expectDenied('a cooked weight of zero', () => wholeWrite(OWN, product({ model: 3, cookedGrams: 0 })));
  await expectDenied('a negative raw weight', () => wholeWrite(OWN, product({ model: 3, rawGrams: -790 })));
  await expectDenied('a weight sent as text', () => wholeWrite(OWN, product({ model: 3, cookedGrams: '690' })));
  await expectDenied('a weight of null — absent is how «not said» is written', () =>
    wholeWrite(OWN, product({ model: 3, rawGrams: null })));
  await expectDenied('a weight above ten tonnes', () =>
    wholeWrite(OWN, product({ model: 3, cookedGrams: 10000001 })));
  // ⚠️⚠️ THE OLD-PHONE GUARD, ONE MODEL UP: the current app reads raw kilos as finished ones,
  // so it must never write them back over a product Mise 2 has saved.
  await seedDoc(`${P}/MODEL3`, product({ model: 3, cookedGrams: 690 }));
  await expectDenied('⚠️⚠️ the current app (model 2) saving over a model-3 product', () =>
    wholeWrite(`${P}/MODEL3`, product({ model: 2 })));
  await expectDenied('…nor an older phone without the model', () => wholeWrite(`${P}/MODEL3`, product()));
  await expectAllowed('Mise 2 saves it again', () =>
    wholeWrite(`${P}/MODEL3`, product({ model: 3, cookedGrams: 700 })));
  // A product the current app saved — finished kilos, maybe «no weight loss» — is brought up to
  // 3 by Mise 2's first save, which drops the old flag; one never saved since goes up too.
  await seedDoc(`${P}/MODEL2B`, product({ model: 2, noWeightLoss: true }));
  await expectAllowed('Mise 2 brings a model-2 product up to 3', () =>
    wholeWrite(`${P}/MODEL2B`, product({ model: 3, cookedGrams: 880 })));
  await seedDoc(`${P}/NOMODEL`, product());
  await expectAllowed('…and a product saved before the model existed', () =>
    wholeWrite(`${P}/NOMODEL`, product({ model: 3 })));

  // ── Mise 2, model 4 (20 Nov 2026, the cakes plan): a card is finished or SEMI-FINISHED, sits in a category, and may hold
  // semi-finished lines ──
  const SEMI = { kind: 'semi', productId: 'GANACHE', qtyKg: 0.4 };
  await expectAllowed('a semi-finished card in a category, model 4', () =>
    wholeWrite(`${P}/SEMI1`, product({ model: 4, kind: 'semi', categoryId: 'cat-1', sellingMode: null, sellingPrice: null, vatRate: null })));
  await expectAllowed('a finished card with no category (null)', () =>
    wholeWrite(`${P}/SEMI2`, product({ model: 4, kind: 'finished', categoryId: null })));
  await expectAllowed('a card holding a semi-finished line', () =>
    wholeWrite(`${P}/SEMI3`, product({ model: 4, components: [{ recipeId: 'DOUGH', qtyKg: 1 }, SEMI] })));
  await expectAllowed('a category id of exactly 64 characters', () =>
    wholeWrite(`${P}/SEMI4`, product({ model: 4, categoryId: 'c'.repeat(64) })));
  await expectDenied('a kind nobody writes', () => wholeWrite(`${P}/SEMI1`, product({ model: 4, kind: 'other' })));
  await expectDenied('a kind sent as a number', () => wholeWrite(`${P}/SEMI1`, product({ model: 4, kind: 1 })));
  await expectDenied('a category id of 65 characters', () => wholeWrite(`${P}/SEMI1`, product({ model: 4, categoryId: 'c'.repeat(65) })));
  await expectDenied('an empty category id', () => wholeWrite(`${P}/SEMI1`, product({ model: 4, categoryId: '' })));
  await expectDenied('a category id sent as a number', () => wholeWrite(`${P}/SEMI1`, product({ model: 4, categoryId: 7 })));
  // THE OLD-PHONE GUARD, ONE MODEL UP AGAIN: a phone still on model 3 would save a card back WITHOUT its kind, category and
  // semi-finished lines (it writes whole), so it must never write over a model-4 card.
  await seedDoc(`${P}/MODEL4`, product({ model: 4, kind: 'semi', categoryId: 'cat-1' }));
  await expectDenied('a model-3 save over a model-4 card', () => wholeWrite(`${P}/MODEL4`, product({ model: 3 })));
  await expectDenied('…nor the current app (model 2)', () => wholeWrite(`${P}/MODEL4`, product({ model: 2 })));
  await expectAllowed('Mise 2 saves it again at 4', () =>
    wholeWrite(`${P}/MODEL4`, product({ model: 4, kind: 'semi', categoryId: 'cat-1' })));
  await seedDoc(`${P}/MODEL3B`, product({ model: 3, cookedGrams: 690 }));
  await expectAllowed('a model-3 card is brought up to 4 by Mise 2', () =>
    wholeWrite(`${P}/MODEL3B`, product({ model: 4, cookedGrams: 690, kind: 'finished', categoryId: null })));

  // ── The categories of the list: foodcost-categories/{id} = { bakery, name, rank } ──
  const CAT = 'locations/main/foodcost-categories';
  const category = (over = {}) => ({ bakery: 'main', name: 'Cakes', rank: 1_760_000_000_000, ...over });
  await expectAllowed('a member with Food cost makes a category', () => wholeWrite(`${CAT}/c1`, category()));
  await expectAllowed('…and renames it', () => wholeWrite(`${CAT}/c1`, category({ name: 'Torte' })));
  await expectAllowed('…and reads it', () => fetch(`${FS}/${CAT}/c1`, { headers: asAccount(ALICE) }));
  await expectAllowed('a name of exactly 60 characters', () => wholeWrite(`${CAT}/c2`, category({ name: 'n'.repeat(60) })));
  await expectDenied('a name of 61 characters', () => wholeWrite(`${CAT}/c3`, category({ name: 'n'.repeat(61) })));
  await expectDenied('an empty name', () => wholeWrite(`${CAT}/c3`, category({ name: '' })));
  await expectDenied('a name sent as a number', () => wholeWrite(`${CAT}/c3`, category({ name: 5 })));
  await expectDenied('a rank sent as text', () => wholeWrite(`${CAT}/c3`, category({ rank: '1' })));
  await expectDenied('a negative rank', () => wholeWrite(`${CAT}/c3`, category({ rank: -1 })));
  await expectDenied('an unknown key on a category', () => wholeWrite(`${CAT}/c3`, category({ colour: 'red' })));
  await expectDenied('a category stamped for another location', () => wholeWrite(`${CAT}/c3`, category({ bakery: 'trattoria-x' })));
  await expectDenied('a signed-out device makes no category', () => wholeWrite(`${CAT}/c3`, category(), noAuth()));
  await expectDenied('a venue without Food Cost reads no category', () =>
    fetch(`${FS}/locations/trattoria-x/foodcost-categories/c1`, { headers: asAccount(BOB) }));
  await expectDenied('…and writes none', () =>
    wholeWrite('locations/trattoria-x/foodcost-categories/c1', { bakery: 'trattoria-x', name: 'Theirs', rank: 1 }, asAccount(BOB)));
  await expectDenied('reading another location\'s categories', () =>
    fetch(`${FS}/locations/trattoria-x/foodcost-categories/c1`, { headers: asAccount(ALICE) }));
  await expectAllowed('a member removes a category', () => deleteWrite(`${CAT}/c1`));

  // ── Cakes (20 Nov 2026, the cakes plan step 2): cakes/{id} + its product cake-<id>, one batch ──
  const CK = 'locations/main/cakes';
  const REF = { diameterCm: 22, discs: 3, discHeightCm: 3, baseG: 300, soakG: 90, fillingG: 280, coatingG: 450, decorationG: 200 };
  const cake = (over = {}) => ({
    bakery: 'main', name: 'Chantilly e frutta', diameterCm: 24, tiers: 1, discs: 3, slices: 12,
    lines: [{ tier: 0, part: 'base', productId: 'PDS', grams: 360, manual: false }],
    packaging: [{ ingredientId: 'BOX', qtyPcs: 1 }],
    assemblyMinutes: 40, sellingPrice: 60, vatRate: 10, foodCostTarget: 30, categoryId: null,
    ref: REF, model: 1, updatedAt: '2026-11-20T20:00:00.000Z', ...over,
  });
  await expectAllowed('a member with Food cost saves a cake', () => wholeWrite(`${CK}/K1`, cake()));
  await expectAllowed('…and reads it', () => fetch(`${FS}/${CK}/K1`, { headers: asAccount(ALICE) }));
  await expectAllowed('a cake with nothing priced yet (nulls)', () =>
    wholeWrite(`${CK}/K2`, cake({ assemblyMinutes: null, sellingPrice: null, vatRate: null, foodCostTarget: null, ref: null })));
  await expectAllowed('a zero VAT rate on a cake', () => wholeWrite(`${CK}/K2`, cake({ vatRate: 0 })));
  await expectAllowed('three tiers from 22 cm (the top one is 10 cm)', () => wholeWrite(`${CK}/K2`, cake({ diameterCm: 22, tiers: 3 })));
  await expectDenied('three tiers from 21 cm (the top one would be 9 cm)', () => wholeWrite(`${CK}/K3`, cake({ diameterCm: 21, tiers: 3 })));
  await expectDenied('two tiers from 15 cm', () => wholeWrite(`${CK}/K3`, cake({ diameterCm: 15, tiers: 2 })));
  await expectDenied('four tiers', () => wholeWrite(`${CK}/K3`, cake({ diameterCm: 60, tiers: 4 })));
  await expectDenied('a tier count sent as a decimal', () => wholeWrite(`${CK}/K3`, cake({ tiers: 1.5 })));
  await expectDenied('a 9 cm cake', () => wholeWrite(`${CK}/K3`, cake({ diameterCm: 9 })));
  await expectDenied('a 61 cm cake', () => wholeWrite(`${CK}/K3`, cake({ diameterCm: 61 })));
  await expectDenied('six discs', () => wholeWrite(`${CK}/K3`, cake({ discs: 6 })));
  await expectDenied('no slices', () => wholeWrite(`${CK}/K3`, cake({ slices: 0 })));
  await expectAllowed('200 slices', () => wholeWrite(`${CK}/K3`, cake({ slices: 200 })));
  await expectDenied('201 slices', () => wholeWrite(`${CK}/K3`, cake({ slices: 201 })));
  await expectDenied('discs sent as a decimal', () => wholeWrite(`${CK}/K3`, cake({ discs: 2.5 })));
  await expectDenied('assembly of 0 minutes (absent or null says «not said»)', () => wholeWrite(`${CK}/K3`, cake({ assemblyMinutes: 0 })));
  await expectAllowed('a price of exactly 100000', () => wholeWrite(`${CK}/K3`, cake({ sellingPrice: 100000 })));
  await expectDenied('a price over 100000', () => wholeWrite(`${CK}/K3`, cake({ sellingPrice: 100000.01 })));
  await expectDenied('a reference with decimal discs', () => wholeWrite(`${CK}/K3`, cake({ ref: { ...REF, discs: 2.5 } })));
  await expectDenied('an empty cake name', () => wholeWrite(`${CK}/K3`, cake({ name: '' })));
  await expectDenied('a cake name of 201 characters', () => wholeWrite(`${CK}/K3`, cake({ name: 'n'.repeat(201) })));
  await expectAllowed('90 lines', () =>
    wholeWrite(`${CK}/K3`, cake({ lines: Array.from({ length: 90 }, () => ({ tier: 0, part: 'base', productId: 'PDS', grams: 1 })) })));
  await expectDenied('91 lines', () =>
    wholeWrite(`${CK}/K3`, cake({ lines: Array.from({ length: 91 }, () => ({ tier: 0, part: 'base', productId: 'PDS', grams: 1 })) })));
  await expectDenied('21 packaging lines', () =>
    wholeWrite(`${CK}/K3`, cake({ packaging: Array.from({ length: 21 }, () => ({ ingredientId: 'BOX', qtyPcs: 1 })) })));
  await expectDenied('lines sent as a map', () => wholeWrite(`${CK}/K3`, cake({ lines: { a: 1 } })));
  await expectDenied('a selling price of zero', () => wholeWrite(`${CK}/K3`, cake({ sellingPrice: 0 })));
  await expectDenied('a VAT rate over 100', () => wholeWrite(`${CK}/K3`, cake({ vatRate: 101 })));
  await expectDenied('a category id of 65 characters on a cake', () => wholeWrite(`${CK}/K3`, cake({ categoryId: 'c'.repeat(65) })));
  await expectDenied('a reference missing a key', () => {
    const { decorationG, ...short } = REF;
    return wholeWrite(`${CK}/K3`, cake({ ref: short }));
  });
  await expectDenied('a reference with an unknown key', () => wholeWrite(`${CK}/K3`, cake({ ref: { ...REF, sugarG: 5 } })));
  await expectDenied('a reference with negative grams', () => wholeWrite(`${CK}/K3`, cake({ ref: { ...REF, fillingG: -1 } })));
  await expectDenied('a reference disc 0 cm high', () => wholeWrite(`${CK}/K3`, cake({ ref: { ...REF, discHeightCm: 0 } })));
  // The cake's own disc height (22 Nov 2026): optional, null, or 0.5–20 cm.
  await expectAllowed('a cake with its own disc height of 4.5 cm', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: 4.5 })));
  await expectAllowed('a cake whose disc height is null (the reference\'s)', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: null })));
  await expectAllowed('the lowest disc height, 0.5 cm', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: 0.5 })));
  await expectAllowed('the highest disc height, 20 cm', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: 20 })));
  await expectDenied('a disc 0.4 cm high', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: 0.4 })));
  await expectDenied('a disc 20.1 cm high', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: 20.1 })));
  await expectDenied('a disc height sent as text', () => wholeWrite(`${CK}/K3`, cake({ discHeightCm: '4' })));
  await expectDenied('an unknown key on a cake', () => wholeWrite(`${CK}/K3`, cake({ customer: 'Rossi' })));
  await expectDenied('a cake stamped for another location', () => wholeWrite(`${CK}/K3`, cake({ bakery: 'trattoria-x' })));
  await expectDenied('a cake with no model', () => {
    const { model, ...noModel } = cake();
    return wholeWrite(`${CK}/K3`, noModel);
  });
  await expectDenied('a cake model 2 (from a future build)', () => wholeWrite(`${CK}/K3`, cake({ model: 2 })));
  await seedDoc(`${CK}/FUTURE`, cake({ model: 2 }));
  await expectDenied('⚠️ a save that lowers the cake model', () => wholeWrite(`${CK}/FUTURE`, cake({ model: 1 })));
  await expectDenied('a cake id of 65 characters', () => wholeWrite(`${CK}/${'k'.repeat(65)}`, cake()));
  await expectDenied('a signed-out device saves no cake', () => wholeWrite(`${CK}/K3`, cake(), noAuth()));
  await expectDenied('a signed-out device reads no cake', () => fetch(`${FS}/${CK}/K1`));
  await expectDenied('a venue without Food Cost reads no cake', () =>
    fetch(`${FS}/locations/trattoria-x/cakes/K1`, { headers: asAccount(BOB) }));
  await expectDenied('…and saves none', () =>
    wholeWrite('locations/trattoria-x/cakes/K1', cake({ bakery: 'trattoria-x' }), asAccount(BOB)));
  await expectDenied('reading another location\'s cakes', () =>
    fetch(`${FS}/locations/trattoria-x/cakes/K1`, { headers: asAccount(ALICE) }));
  // ⚠️ «Salva a listino» = the cake, its product cake-<id> and the product's first margin snapshot in ONE commit.
  const cakeBatch = (id, headers = asUser()) => fetch(`${FS.replace(/\/documents$/, '')}/documents:commit`, {
    method: 'POST', headers,
    body: JSON.stringify({ writes: [
      { update: { name: `projects/${PROJECT}/databases/(default)/documents/${CK}/${id}`, fields: toFields(cake()) } },
      { update: { name: `projects/${PROJECT}/databases/(default)/documents/${P}/cake-${id}`,
        fields: toFields(product({ name: 'Chantilly e frutta', model: 4, kind: 'finished', categoryId: null,
          components: [{ kind: 'semi', productId: 'PDS', qtyKg: 0.36 }], sellingMode: 'piece', piecesPerBatch: 1 })) } },
      { update: { name: `projects/${PROJECT}/databases/(default)/documents/${P}/cake-${id}/snapshots/S1`,
        fields: toFields({ bakery: 'main', recordedAt: '2026-11-20T20:00:00.000Z', unitCost: 18, foodCostPct: 33,
          sellingPrice: 60, vatRate: 10, sellingMode: 'piece', frozenPrices: { FLOUR: 2 } }) } },
    ] }),
  });
  await expectAllowed('«Salva a listino»: the cake, its product and the snapshot in one batch', () => cakeBatch('K9'));
  await expectDenied('…and none of it from a venue without Food Cost', () => cakeBatch('K8', asAccount(BOB)));
  // The reference grams: one document, read by whoever sees Food cost, written by whoever runs the place.
  const CREF = 'locations/main/cake-settings';
  const refDoc = (over = {}) => ({ bakery: 'main', grams: REF, updatedAt: '2026-11-20T20:00:00.000Z', ...over });
  await expectAllowed('the owner sets the reference grams', () => wholeWrite(`${CREF}/reference`, refDoc()));
  await expectAllowed('…and reads them', () => fetch(`${FS}/${CREF}/reference`, { headers: asAccount(ALICE) }));
  await expectDenied('a second settings document', () => wholeWrite(`${CREF}/other`, refDoc()));
  await expectDenied('reference grams with an unknown key', () => wholeWrite(`${CREF}/reference`, refDoc({ grams: { ...REF, x: 1 } })));
  await expectDenied('an unknown key beside the grams', () => wholeWrite(`${CREF}/reference`, refDoc({ note: 'x' })));
  await expectDenied('reference grams stamped for another location', () => wholeWrite(`${CREF}/reference`, refDoc({ bakery: 'trattoria-x' })));
  await expectDenied('a venue without Food Cost reads no reference', () =>
    fetch(`${FS}/locations/trattoria-x/cake-settings/reference`, { headers: asAccount(BOB) }));
  await expectDenied('the reference is never deleted', () => deleteWrite(`${CREF}/reference`));
  // The table per diameter (22 Nov 2026, cakes rework step 4): `rows` is optional (the old shape above stays allowed for phones not yet
  // updated) and judged by its type and count only — row by row hit the 1000-expressions limit at four full rows (see the rule).
  const row = (over = {}) => ({ diameterCm: 22, baseG: 220, soakG: 70, fillingG: 300, coatingG: 350, decorationG: 120.5, ...over });
  const twentyFull = Array.from({ length: 20 }, (_, i) => row({ diameterCm: 10 + 2 * i }));
  await expectAllowed('the owner sets the table per diameter', () =>
    wholeWrite(`${CREF}/reference`, refDoc({ rows: [row({ diameterCm: 16, baseG: null }), row(), row({ diameterCm: 26, soakG: null })] })));
  await expectAllowed('…twenty FULL rows (the expressions limit is not reached)', () =>
    wholeWrite(`${CREF}/reference`, refDoc({ rows: twentyFull })));
  await expectDenied('…twenty-one rows', () => wholeWrite(`${CREF}/reference`, refDoc({ rows: [...twentyFull, row({ diameterCm: 60 })] })));
  await expectDenied('…an empty table', () => wholeWrite(`${CREF}/reference`, refDoc({ rows: [] })));
  await expectDenied('…rows that are not a list', () => wholeWrite(`${CREF}/reference`, refDoc({ rows: { a: row() } })));
  await expectDenied('…a table without the old reference beside it (old phones read only that)', () => {
    const d = refDoc({ rows: [row()] }); delete d.grams;
    return wholeWrite(`${CREF}/reference`, d);
  });
  await expectAllowed('the owner deletes a cake', () => deleteWrite(`${CK}/K2`));

  await expectAllowed('a member may delete a product', () => deleteWrite(`${P}/P2`));

  // ── The margin history ──
  const SNAPS = `${P}/P1/snapshots`;
  const snap = (over = {}) => ({
    bakery: 'main', recordedAt: '2026-08-10T09:00:00.000Z',
    unitCost: 0.32, foodCostPct: 32, sellingPrice: 1.2, vatRate: 20,
    sellingMode: 'piece', frozenPrices: { FLOUR: 2, BUTTER: 8 }, ...over,
  });

  await expectAllowed('record what a product cost today', () => createWrite(SNAPS, snap()));
  await expectAllowed('record a second one later', () =>
    createWrite(SNAPS, snap({ recordedAt: '2026-08-11T09:00:00.000Z', foodCostPct: 35 })));
  await expectAllowed('a zero-rated snapshot', () => createWrite(SNAPS, snap({ vatRate: 0 })));
  await expectAllowed('a snapshot of a product sold by the pack', () => createWrite(SNAPS, snap({ sellingMode: 'pack' })));
  await expectAllowed('a product that costs nothing to make is still a valid point', () =>
    createWrite(SNAPS, snap({ unitCost: 0, foodCostPct: 0 })));

  // ⚠️ APPEND-ONLY IS THE POINT. A margin series that can be rewritten afterwards
  // answers nothing about what was actually decided.
  await seedDoc(`${SNAPS}/SEEDED`, snap());
  await expectDenied('editing a recorded margin', () =>
    mergeWrite(`${SNAPS}/SEEDED`, { foodCostPct: 1, bakery: 'main' }));
  await expectDenied('replacing a recorded margin', () =>
    wholeWrite(`${SNAPS}/SEEDED`, snap({ foodCostPct: 1 })));
  await expectDenied('deleting a recorded margin', () => deleteWrite(`${SNAPS}/SEEDED`));

  await expectDenied('a snapshot with no frozen VAT rate', () => {
    const s2 = snap(); delete s2.vatRate; return createWrite(SNAPS, s2);
  });
  await expectDenied('a snapshot with no date', () => {
    const s2 = snap(); delete s2.recordedAt; return createWrite(SNAPS, s2);
  });
  await expectDenied('a snapshot with no frozen prices', () => {
    const s2 = snap(); delete s2.frozenPrices; return createWrite(SNAPS, s2);
  });
  // Added after a mutation test came back GREEN: relaxing the frozen rate's range
  // broke nothing, which meant the guard was not tested at all. A run that stays
  // green after a real mutation proves the check is missing, not that it is safe.
  await expectDenied('a snapshot with a negative VAT rate', () => createWrite(SNAPS, snap({ vatRate: -20 })));
  await expectDenied('a snapshot with a VAT rate above 100', () => createWrite(SNAPS, snap({ vatRate: 120 })));
  await expectDenied('a snapshot with a negative cost', () => createWrite(SNAPS, snap({ unitCost: -1 })));
  await expectDenied('a snapshot with a selling mode nobody writes', () =>
    createWrite(SNAPS, snap({ sellingMode: 'pezzo' })));
  await expectDenied('an unknown key on a snapshot', () => createWrite(SNAPS, snap({ evil: 'x' })));
  await expectDenied('a snapshot stamped for another location', () =>
    createWrite(SNAPS, snap({ bakery: 'trattoria-x' })));
  await expectDenied('a signed-out device records nothing', () =>
    createWrite(SNAPS, snap(), noAuth()));

  // ── The section gate, and the boundary ──
  await expectDenied('a venue without Food Cost reads no products',
    () => fetch(`${FS}/locations/trattoria-x/products/P1`, { headers: asAccount(BOB) }));
  await expectDenied('…and writes none', () =>
    wholeWrite('locations/trattoria-x/products/P1',
      { bakery: 'trattoria-x', name: 'Theirs' }, asAccount(BOB)));
  await expectDenied('reading another location\'s products',
    () => fetch(`${FS}/locations/trattoria-x/products/P1`, { headers: asAccount(ALICE) }));
  await expectDenied('writing a product into another location', () =>
    wholeWrite('locations/trattoria-x/products/P1',
      { bakery: 'trattoria-x', name: 'Theirs' }, asAccount(ALICE)));

  // Food Cost costs a product FROM the recipes, so it must be able to read them.
  await seedDoc('locations/main/recipes/R1', { bakery: 'main', name: 'Dough', ingredients: [] });
  await expectAllowed('Food Cost may read the recipes it costs from',
    () => fetch(`${FS}/locations/main/recipes/R1`, { headers: asUser() }));
}

// ── A client orders for itself ───────────────────────────────────────────────
// The first accounts in this app that belong to somebody OUTSIDE the business. The
// checks below are in two halves, and the second half is the one that matters:
// first that a client can do its own two things, then — at length — that it cannot
// reach anything else in the database, including the things nobody thought to
// mention when the feature was built.
async function clientOrders() {
  await wipe();
  await seedAccess();

  const L = 'locations/main';
  const day = offset => {
    const d = new Date(Date.now() + offset * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const TOMORROW = day(1);

  // The grant: one document per ordering account, inside the location.
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await seedDoc(`${L}/client-accounts/${CLIENT_B.uid}`,
    { bakery: 'main', clientId: 'c-two', clientName: 'CLIENT B', createdAt: '2026-08-10T09:00:00.000Z' });
  await seedDoc(`${L}/client-menus/c-one`, {
    bakery: 'main', clientName: 'CLIENT A', updatedAt: '2026-08-10T09:00:00.000Z',
    products: [{ id: 'p-buns', name: 'Buns', kind: 'number' }],
  });
  await seedDoc(`${L}/client-menus/c-two`, {
    bakery: 'main', clientName: 'CLIENT B', updatedAt: '2026-08-10T09:00:00.000Z', products: [],
  });

  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const order = (over = {}) => ({
    bakery: 'main', date: TOMORROW, clientId: 'c-one', clientName: 'CLIENT A',
    quantities: { 'p-buns': 40 }, names: { 'p-buns': 'Buns' }, note: 'half cut',
    createdAt: '2026-08-10T09:00:00.000Z', updatedAt: '2026-08-10T09:00:00.000Z', ...over,
  });
  const ORDER_A = `${L}/client-orders/${TOMORROW}_c-one`;

  // ── The ordering account's own two things ──
  await expectAllowed('a client reads its own account document to learn who it is',
    readAs(CLIENT_A, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectAllowed('a client reads its own product list',
    readAs(CLIENT_A, `${L}/client-menus/c-one`));
  await expectAllowed('a client sends its order', () =>
    wholeWrite(ORDER_A, order(), asAccount(CLIENT_A)));
  await expectAllowed('a client reads its own order back', readAs(CLIENT_A, ORDER_A));
  await expectAllowed('a client corrects its order', () =>
    wholeWrite(ORDER_A, order({ quantities: { 'p-buns': 60 }, updatedAt: '2026-08-10T11:00:00.000Z' }),
      asAccount(CLIENT_A)));
  await expectAllowed('a client may order nothing at all — that is a statement too', () =>
    wholeWrite(ORDER_A, order({ quantities: {}, names: {}, updatedAt: '2026-08-10T12:00:00.000Z' }),
      asAccount(CLIENT_A)));
  await expectAllowed('an order with no note and no frozen names (a future page version)', () => {
    const o = order({ updatedAt: '2026-08-10T13:00:00.000Z' });
    delete o.note; delete o.names;
    return wholeWrite(ORDER_A, o, asAccount(CLIENT_A));
  });

  // ── The country on a published menu ──
  //
  // ⚠️ IT DECIDES WHAT LANGUAGE THE CLIENT'S OWN ORDERING PAGE IS IN, for the
  // same reason it decides a label's: that page is read by the bakery's customer,
  // in the country the bakery sells in. It travels on the menu because the client
  // cannot read locations/{lid}.
  await expectAllowed('a menu MAY carry the country the venue sells in', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A', country: 'GB',
      updatedAt: '2026-08-13T09:00:00.000Z',
      products: [{ id: 'p-buns', name: 'Buns', kind: 'number' }],
    }, asUser()));
  // ⚠️ OPTIONAL IN BOTH DIRECTIONS. Every menu published before today has none,
  // and a phone still on the old code sends none — a required field would refuse
  // every one of those saves the moment these rules landed.
  await expectAllowed('…and a menu WITHOUT one is still accepted', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A',
      updatedAt: '2026-08-13T09:01:00.000Z',
      products: [{ id: 'p-buns', name: 'Buns', kind: 'number' }],
    }, asUser()));
  // ⚠️ OPTIONAL IS NOT UNCHECKED. A country the app does not know would leave the
  // client page with no language it can resolve, and the app must not invent one.
  await expectDenied('a country the app does not know is refused', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A', country: 'FR',
      updatedAt: '2026-08-13T09:02:00.000Z', products: [],
    }, asUser()));
  await expectDenied('…and so is a country that is not even a string', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A', country: 7,
      updatedAt: '2026-08-13T09:03:00.000Z', products: [],
    }, asUser()));
  // ⚠️ AND A CLIENT STILL CANNOT WRITE ITS OWN MENU — the country is the venue's
  // fact about itself, not something the customer may set.
  await expectDenied('a client CANNOT set the country on its own menu', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A', country: 'IT',
      updatedAt: '2026-08-13T09:04:00.000Z', products: [],
    }, asAccount(CLIENT_A)));

  // ── One client is not another ──
  await expectDenied('a client CANNOT read another client\'s product list',
    readAs(CLIENT_A, `${L}/client-menus/c-two`));
  await expectDenied('a client CANNOT read another client\'s account document',
    readAs(CLIENT_A, `${L}/client-accounts/${CLIENT_B.uid}`));
  await expectDenied('a client CANNOT list the ordering accounts',
    readAs(CLIENT_A, `${L}/client-accounts`));

  // ── Who else reads a grant: only those who may manage the Calculator ──
  // ⚠️ The grant carries linkToken, which IS the ordering account's password (audit,
  // 25 Oct 2026): an employee who read it kept a way to order as that client after
  // leaving. The people who mint and revoke a link read it; nobody else on the staff.
  await expectDenied('an employee CANNOT read an ordering account — it holds the link\'s secret',
    readAs(SAM, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectDenied('…nor list them', readAs(SAM, `${L}/client-accounts`));
  await expectAllowed('a manager reads an ordering account',
    readAs(MAYA, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectAllowed('…and lists them, to re-send a link', readAs(MAYA, `${L}/client-accounts`));
  await expectAllowed('the owner lists them', readAs(ALICE, `${L}/client-accounts`));
  await expectDenied('a member of another venue CANNOT list them', readAs(BOB, `${L}/client-accounts`));
  await seedDoc(`${L}/client-orders/${TOMORROW}_c-two`,
    { ...order({ clientId: 'c-two', clientName: 'CLIENT B' }) });
  await expectDenied('a client CANNOT read another client\'s order',
    readAs(CLIENT_A, `${L}/client-orders/${TOMORROW}_c-two`));
  await expectDenied('a client CANNOT write an order as another client', () =>
    wholeWrite(`${L}/client-orders/${TOMORROW}_c-two`,
      order({ clientId: 'c-two', clientName: 'CLIENT B' }), asAccount(CLIENT_A)));
  // The payload says one client, the folder says another. Pinning the id to the
  // fields is what stops an order being filed where its own rules do not apply.
  await expectDenied('a client CANNOT file its order under another client\'s id', () =>
    wholeWrite(`${L}/client-orders/${TOMORROW}_c-two`, order(), asAccount(CLIENT_A)));
  await expectDenied('…nor under a date that is not the one in the order', () =>
    wholeWrite(`${L}/client-orders/${day(3)}_c-one`, order(), asAccount(CLIENT_A)));

  // ── A client cannot promote itself ──
  await expectDenied('a client CANNOT re-point its own account at another client', () =>
    mergeWrite(`${L}/client-accounts/${CLIENT_A.uid}`,
      { bakery: 'main', clientId: 'c-two' }, asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT create an account document for itself elsewhere', () =>
    wholeWrite(`locations/trattoria-x/client-accounts/${CLIENT_A.uid}`,
      { bakery: 'trattoria-x', clientId: 'c-one', clientName: 'X', createdAt: 'now' },
      asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT make itself a member', () =>
    mergeWrite(`users/${CLIENT_A.uid}`, { locations: { main: true } }, asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT publish its own product list', () =>
    mergeWrite(`${L}/client-menus/c-one`,
      { bakery: 'main', products: [{ id: 'p-free', name: 'Free bread', kind: 'number' }] },
      asAccount(CLIENT_A)));

  // ── The venue's own name travels to the client on the menu ──
  //
  // ⚠️ IT HAS TO TRAVEL, because locations/{lid} is NOT readable by a client — it
  // is staff-only on purpose, since it also lists which sections the venue uses.
  // Without a name on something the client may read, their ordering page can only
  // say who it is from by hardcoding one venue's name, which is precisely the
  // defect: one bakery's customer told they are ordering from another.
  await expectAllowed('the bakery may publish its own name onto a menu', () =>
    wholeWrite(`${L}/client-menus/c-one`,
      { bakery: 'main', bakeryName: 'Panificio Maria', clientName: 'C ONE',
        products: [], updatedAt: 'now' }, asAccount(ALICE)));
  await expectAllowed('the client may read it',
    readAs(CLIENT_A, `${L}/client-menus/c-one`));
  // ⚠️ OPTIONAL IN BOTH DIRECTIONS: every menu published before today lacks the
  // field, and rules reach every phone instantly while code arrives per device.
  await expectAllowed('a menu with no name at all is still accepted', () =>
    wholeWrite(`${L}/client-menus/c-two`,
      { bakery: 'main', clientName: 'C TWO', products: [], updatedAt: 'now' },
      asAccount(ALICE)));
  await expectDenied('but it is still validated when present', () =>
    wholeWrite(`${L}/client-menus/c-two`,
      { bakery: 'main', bakeryName: 42, clientName: 'C TWO', products: [], updatedAt: 'now' },
      asAccount(ALICE)));
  await expectDenied('a client still cannot write its own', () =>
    mergeWrite(`${L}/client-menus/c-one`,
      { bakery: 'main', bakeryName: 'Not mine' }, asAccount(CLIENT_A)));

  // ── THE HALF THAT MATTERS: everything else in the database ──
  // Seeded first, so a refusal is the rules refusing and not the document missing.
  await seedDoc(`${L}/config/calculator`, { bakery: 'main', clients: [] });
  await seedDoc(`${L}/recipes/R1`, { bakery: 'main', name: 'Focaccia', ingredients: [] });
  await seedDoc(`${L}/ingredients/I1`, { bakery: 'main', name: 'Flour', pricePerUnit: 7.2 });
  await seedDoc(`${L}/suppliers/S1`, { bakery: 'main', name: 'A supplier' });
  await seedDoc(`${L}/products/P1`, { bakery: 'main', name: 'A product' });
  await seedDoc(`${L}/logs/G1`, { bakery: 'main', dough: 'Focaccia', versions: [] });
  await seedDoc(`${L}/orders-history/2026-08-10_S1`, { bakery: 'main', date: '2026-08-10' });
  await seedDoc(`${L}/pastries/Monday`, { bakery: 'main', day: 'Monday', items: [] });
  await seedDoc(`${L}/drafts/current`, { bakery: 'main', entries: {} });

  for (const [what, path] of [
    ['the address book, every client and every recipe in one read', `${L}/config/calculator`],
    ['a recipe', `${L}/recipes/R1`],
    ['what an ingredient costs', `${L}/ingredients/I1`],
    ['who the bakery buys from', `${L}/suppliers/S1`],
    ['a product and its margin', `${L}/products/P1`],
    ['a production log', `${L}/logs/G1`],
    ['what was ordered from a supplier', `${L}/orders-history/2026-08-10_S1`],
    ['the pastry list', `${L}/pastries/Monday`],
    ['the order in progress', `${L}/drafts/current`],
    ['the location\'s own settings', 'locations/main'],
  ]) {
    await expectDenied(`a client CANNOT read ${what}`, readAs(CLIENT_A, path));
  }
  await expectDenied('a client CANNOT write the address book', () =>
    mergeWrite(`${L}/config/calculator`, { bakery: 'main', clients: [] }, asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT touch another location at all',
    readAs(CLIENT_A, 'locations/trattoria-x/suppliers/S1'));
  await expectDenied('an account with no grant anywhere sends no order', () =>
    wholeWrite(`${L}/client-orders/${TOMORROW}_c-one`, order(), asAccount(NOBODY)));
  await expectDenied('a signed-out device sends no order', () =>
    wholeWrite(`${L}/client-orders/${TOMORROW}_c-one`, order(), noAuth()));

  // ── "The bakery has used this" is the bakery's to say ──
  await expectDenied('a client CANNOT claim its order was already used', () =>
    wholeWrite(ORDER_A, order({ appliedAt: '2026-08-10T10:00:00.000Z' }), asAccount(CLIENT_A)));

  // ⚠️ AND ON A FIRST ORDER TOO, WHERE THERE IS NOTHING TO COMPARE AGAINST. This
  // needed its own check and would not have been written without one: the line above
  // aims at a document that already exists, so it is the UPDATE branch that refuses
  // it, and deleting the create branch's guard altogether left the whole suite green.
  // Found by mutation, which is the only thing that could have found it — a guard
  // whose removal changes nothing is a guard nobody is testing.
  await expectDenied('…on a first order as well, where there is nothing to compare against', () =>
    wholeWrite(`${L}/client-orders/${day(5)}_c-one`,
      order({ date: day(5), appliedAt: '2026-08-10T10:00:00.000Z' }), asAccount(CLIENT_A)));
  await expectDenied('…including a first order that only claims WHICH version was used', () =>
    wholeWrite(`${L}/client-orders/${day(6)}_c-one`,
      order({ date: day(6), appliedFor: '2026-08-10T09:00:00.000Z' }), asAccount(CLIENT_A)));

  await seedDoc(ORDER_A, order({
    appliedAt: '2026-08-10T10:00:00.000Z', appliedFor: '2026-08-10T09:00:00.000Z',
  }));
  await expectAllowed('a client corrects an order the bakery has used, carrying that forward', () =>
    wholeWrite(ORDER_A, order({
      quantities: { 'p-buns': 99 }, updatedAt: '2026-08-10T14:00:00.000Z',
      appliedAt: '2026-08-10T10:00:00.000Z', appliedFor: '2026-08-10T09:00:00.000Z',
    }), asAccount(CLIENT_A)));

  // ⚠️ THE SUBTLEST RULE IN THE BLOCK, and the one that bakes the wrong amount if it
  // goes. A correction is written WHOLE, so a payload that merely OMITS these two
  // erases the bakery's record that this order was already in the Calculator — and
  // the screen stops warning that it changed afterwards.
  await expectDenied('a client CANNOT erase the record that its order was already used', () =>
    wholeWrite(ORDER_A, order({ quantities: { 'p-buns': 1 }, updatedAt: '2026-08-10T15:00:00.000Z' }),
      asAccount(CLIENT_A)));
  await expectDenied('…nor rewrite which version was used', () =>
    wholeWrite(ORDER_A, order({
      updatedAt: '2026-08-10T15:00:00.000Z',
      appliedAt: '2026-08-10T10:00:00.000Z', appliedFor: '2026-08-10T15:00:00.000Z',
    }), asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT delete an order the bakery may already have baked',
    () => deleteWrite(ORDER_A, asAccount(CLIENT_A)));

  // ── The coarse floor on dates ──
  // Not the business deadline (that is the page's, and it is shown to the bakery) —
  // just the two things no page may talk the database out of.
  await expectDenied('a client CANNOT rewrite an order for a day well past', () =>
    wholeWrite(`${L}/client-orders/${day(-5)}_c-one`,
      order({ date: day(-5) }), asAccount(CLIENT_A)));
  await expectDenied('a client CANNOT book a year of deliveries in an afternoon', () =>
    wholeWrite(`${L}/client-orders/${day(400)}_c-one`,
      order({ date: day(400) }), asAccount(CLIENT_A)));
  await expectAllowed('…while an order a fortnight ahead is ordinary', () =>
    wholeWrite(`${L}/client-orders/${day(14)}_c-one`,
      order({ date: day(14) }), asAccount(CLIENT_A)));

  // ── Shape ──
  await expectDenied('an unknown key on an order', () =>
    wholeWrite(ORDER_A, order({ evil: 'x' }), asAccount(CLIENT_A)));
  await expectDenied('an order stamped for another location', () =>
    wholeWrite(ORDER_A, order({ bakery: 'trattoria-x' }), asAccount(CLIENT_A)));
  await expectDenied('quantities sent as a string instead of a map', () =>
    wholeWrite(ORDER_A, order({ quantities: 'lots' }), asAccount(CLIENT_A)));
  await expectDenied('a 5000-character note', () =>
    wholeWrite(ORDER_A, order({ note: bigString(5000) }), asAccount(CLIENT_A)));
  await expectDenied('a runaway number of lines', () => {
    const many = {};
    for (let i = 0; i < 201; i++) many[`p-${i}`] = 1;
    return wholeWrite(ORDER_A, order({ quantities: many }), asAccount(CLIENT_A));
  });
  await expectDenied('a date that is not a date', () =>
    wholeWrite(`${L}/client-orders/tomorrow_c-one`, order({ date: 'tomorrow' }), asAccount(CLIENT_A)));

  // ⚠️ An underscore in a client id would split `{date}_{clientId}` into three pieces
  // and make the rule compare the wrong half. Refused where ids are minted.
  await expectDenied('an ordering account for a client id containing an underscore', () =>
    wholeWrite(`${L}/client-accounts/${CLIENT_B.uid}`,
      { bakery: 'main', clientId: 'c_two', clientName: 'B', createdAt: 'now' }));
  await expectDenied('an unknown key on an ordering account', () =>
    mergeWrite(`${L}/client-accounts/${CLIENT_A.uid}`, { bakery: 'main', evil: 'x' }));

  // ── The one setting a client's page has to read ──
  // It is a collection of its own precisely so it CAN be shared: config/calculator is
  // the whole address book, and there is no way to share one field of that without
  // sharing every client, every product and every recipe with it.
  await seedDoc(`${L}/client-settings/orders`,
    { bakery: 'main', cutoff: '16:00', updatedAt: '2026-08-10T09:00:00.000Z' });

  await expectAllowed('a client reads when orders close',
    readAs(CLIENT_A, `${L}/client-settings/orders`));
  await expectAllowed('the bakery changes when orders close', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: '15:30', updatedAt: '2026-08-10T18:00:00.000Z' }));
  // ⚠️ An EMPTY cutoff is how "no deadline at all" is expressed. Refusing it would
  // make switching the deadline off impossible, and a cleared box would silently keep
  // the old time — the same trap as a VAT rate of 0 in Food Cost.
  await expectAllowed('…and can switch the deadline off entirely', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: '', updatedAt: '2026-08-10T18:00:00.000Z' }));

  await expectDenied('a client CANNOT change when orders close', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: '23:59', updatedAt: 'now' }, asAccount(CLIENT_A)));
  await expectDenied('a deadline that is not a time', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: 'whenever', updatedAt: 'now' }));
  await expectDenied('a 25th hour', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: '25:00', updatedAt: 'now' }));
  await expectDenied('an unknown key on the setting', () =>
    wholeWrite(`${L}/client-settings/orders`,
      { bakery: 'main', cutoff: '16:00', updatedAt: 'now', evil: 'x' }));
  await expectDenied('a second settings document nobody reads', () =>
    wholeWrite(`${L}/client-settings/something-else`,
      { bakery: 'main', cutoff: '16:00', updatedAt: 'now' }));
  await expectDenied('the setting cannot be deleted, only changed', () =>
    deleteWrite(`${L}/client-settings/orders`));
  await expectDenied('another location cannot read this bakery\'s deadline',
    readAs(BOB, `${L}/client-settings/orders`));
  await expectDenied('an account with no grant anywhere reads no deadline',
    readAs(NOBODY, `${L}/client-settings/orders`));

  // ── The bakery's own side ──
  await expectAllowed('the bakery reads the orders it has been sent', () =>
    fetch(`${FS}/${ORDER_A}`, { headers: asUser() }));
  await expectAllowed('the bakery records that it has put an order in the Calculator', () =>
    wholeWrite(ORDER_A, order({
      appliedAt: '2026-08-10T16:00:00.000Z', appliedFor: '2026-08-10T09:00:00.000Z',
    })));
  await expectAllowed('the bakery publishes a product list', () =>
    wholeWrite(`${L}/client-menus/c-one`, {
      bakery: 'main', clientName: 'CLIENT A', updatedAt: '2026-08-10T17:00:00.000Z',
      products: [{ id: 'p-buns', name: 'Burger buns', kind: 'number' }],
    }));
  await expectAllowed('the bakery creates an ordering account', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`,
      { bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C', createdAt: 'now' }));
  // Kept so the owner can re-send a link to a client who changed phone without
  // revoking the phone that still works. It is a capability token for an account
  // that can do two things — not a person's password.
  await expectAllowed('…carrying the token inside its ordering link', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`, {
      bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C',
      createdAt: 'now', linkToken: 'a'.repeat(43),
    }));
  // ⚠️ NEVER A PERSON'S OWN ACCOUNT (security audit, 2 Nov 2026): a manager who named
  // their own uid kept a client's menu and orders after being removed from the business.
  await expectDenied('a manager CANNOT turn their own account into a client\'s', () =>
    wholeWrite(`${L}/client-accounts/${MAYA.uid}`,
      { bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C', createdAt: 'now' },
      asAccount(MAYA)));
  await expectDenied('…nor the owner hand a client\'s grant to any member\'s account', () =>
    wholeWrite(`${L}/client-accounts/${SAM.uid}`,
      { bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C', createdAt: 'now' }));
  await expectDenied('…nor to the account of a member of another business', () =>
    wholeWrite(`${L}/client-accounts/${BOB.uid}`,
      { bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C', createdAt: 'now' }));
  await expectDenied('a link token cannot become a payload of its own', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`, {
      bakery: 'main', clientId: 'c-three', clientName: 'CLIENT C',
      createdAt: 'now', linkToken: bigString(500),
    }));
  await expectDenied('a client CANNOT read the token of another client\'s link',
    readAs(CLIENT_A, `${L}/client-accounts/${NOBODY.uid}`));
  await expectAllowed('the bakery revokes a link', () =>
    deleteWrite(`${L}/client-accounts/${NOBODY.uid}`));
  await expectAllowed('the bakery deletes an order', () => deleteWrite(ORDER_A));

  // ── And the boundary between the two businesses still holds ──
  await expectDenied('another location cannot read these orders',
    readAs(BOB, `${L}/client-orders/${TOMORROW}_c-two`));
  await expectDenied('another location cannot read these product lists',
    readAs(BOB, `${L}/client-menus/c-one`));
  await expectDenied('another location cannot create an ordering account here', () =>
    wholeWrite(`${L}/client-accounts/${CLIENT_B.uid}`,
      { bakery: 'main', clientId: 'c-two', clientName: 'B', createdAt: 'now' }, asAccount(BOB)));

  // A venue without the Calculator has no clients to take orders for.
  await expectDenied('a venue without the Calculator publishes no product lists', () =>
    wholeWrite('locations/trattoria-x/client-menus/c-one',
      { bakery: 'trattoria-x', clientName: 'X', products: [], updatedAt: 'now' }, asAccount(BOB)));
}

// ── Notifications that arrive with the app closed ───────────────────────────
//
// Two collections a phone writes about ITSELF. The server reads them with the
// Admin SDK, which bypasses rules entirely, so everything here is about what a
// CLIENT may do — and the check that matters most is the last group: an ordering
// account, the only account here belonging to somebody outside the business, must
// not be able to touch either of them.
async function pushNotifications() {
  await wipe();
  await seedAccess();

  const L = 'locations/main';
  const TOKEN_A = 'device-token-alice';
  const TOKEN_B = 'device-token-somebody-else';
  const soon = Date.now() + 20 * 60 * 1000;

  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });

  const tokenDoc = (over = {}) => ({ bakery: 'main', uid: ALICE.uid, updatedAt: Date.now(), ...over });
  const timer = (over = {}) => ({
    bakery: 'main', uid: ALICE.uid, token: TOKEN_A, fireAt: soon,
    title: 'Croissant', body: 'Add the butter', active: true, createdAt: Date.now(), ...over,
  });
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });

  // ── A phone registers itself ──
  await expectAllowed('a phone registers itself for notifications', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc()));
  await expectAllowed('…and unregisters itself again', () =>
    deleteWrite(`${L}/fcm-tokens/${TOKEN_A}`));

  // ⚠️ WITHOUT THE uid CHECK a member could register a token belonging to
  // somebody else and quietly redirect this location's alerts to another phone.
  await expectDenied('a phone registered in somebody else\'s name', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_B}`, tokenDoc({ uid: BOB.uid })));
  await expectDenied('a token stamped for another location', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc({ bakery: 'trattoria-x' })));
  await expectDenied('an unknown key on a token', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc({ evil: 'x' })));

  await seedDoc(`${L}/fcm-tokens/${TOKEN_B}`, { bakery: 'main', uid: BOB.uid, updatedAt: Date.now() });
  await expectDenied('deleting somebody else\'s registration', () =>
    deleteWrite(`${L}/fcm-tokens/${TOKEN_B}`));

  // ⚠️⚠️ AUDIT A2-1: the update checks the STORED uid too. Before, ALICE knowing her
  // colleague SAM's token could re-register his phone under her own uid (whole write
  // AND merge), and then aim «timers» with her own words at it — the server sends a
  // timer only to a row under the timer's uid, which this takeover had just made true.
  const TOKEN_SAM = 'device-token-sam';
  await seedDoc(`${L}/fcm-tokens/${TOKEN_SAM}`, { bakery: 'main', uid: SAM.uid, updatedAt: Date.now() });
  await expectDenied("A2-1: taking over a colleague's phone registration (whole write)", () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_SAM}`, tokenDoc()));
  await expectDenied("A2-1: taking over a colleague's phone registration (merge)", () =>
    mergeWrite(`${L}/fcm-tokens/${TOKEN_SAM}`, tokenDoc()));
  await expectDenied("A2-1: silencing a colleague's phone through its registration", () =>
    mergeWrite(`${L}/fcm-tokens/${TOKEN_SAM}`, { muteOrderRequests: true }));
  await seedDoc(`${L}/fcm-tokens/legacy-no-uid`, { bakery: 'main', updatedAt: Date.now() });
  await expectDenied("A2-1: a row with no stored owner is nobody's to take over", () =>
    wholeWrite(`${L}/fcm-tokens/legacy-no-uid`, tokenDoc()));
  // Her own row still updates: registering again, the weekly refresh, the mute switch.
  await seedDoc(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc({ updatedAt: 1 }));
  await expectAllowed('A2-1: a phone re-registers its own row', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc()));
  await expectAllowed('A2-1: the weekly refresh stamps its own row', () =>
    mergeWrite(`${L}/fcm-tokens/${TOKEN_A}`, { uid: ALICE.uid, updatedAt: Date.now() }));
  await expectAllowed('A2-1: the mute switch merges into its own row', () =>
    mergeWrite(`${L}/fcm-tokens/${TOKEN_A}`, { muteOrderRequests: true }));
  // A shared phone changes hands through delete + create: once SAM's row is gone,
  // ALICE may register that same token as a NEW row.
  await expectAllowed('A2-1: a phone changes hands — its owner deletes his row…', () =>
    deleteWrite(`${L}/fcm-tokens/${TOKEN_SAM}`, asAccount(SAM)));
  await expectAllowed('A2-1: …and the next person registers it as a new row', () =>
    wholeWrite(`${L}/fcm-tokens/${TOKEN_SAM}`, tokenDoc()));

  // ⚠️⚠️ READ ONLY YOUR OWN (security audit, 23 Sep 2026). A token is the key to a
  // phone: knowing one is enough to take its registration over or silence it.
  await seedDoc(`${L}/fcm-tokens/${TOKEN_A}`, tokenDoc());
  await expectAllowed('a phone may read its own registration',
    readAs(ALICE, `${L}/fcm-tokens/${TOKEN_A}`));
  await expectDenied('nobody may read a colleague\'s registration',
    readAs(ALICE, `${L}/fcm-tokens/${TOKEN_B}`));
  await expectDenied('nobody may list every phone in the venue',
    readAs(ALICE, `${L}/fcm-tokens`));

  // ── A scheduled alarm ──
  await expectAllowed('a phone schedules an alarm for itself', () =>
    wholeWrite(`${L}/push-timers/t1`, timer()));
  await expectAllowed('a fresh alarm always starts active', () =>
    wholeWrite(`${L}/push-timers/t2`, timer()));

  await expectDenied('an alarm scheduled in somebody else\'s name', () =>
    wholeWrite(`${L}/push-timers/t3`, timer({ uid: BOB.uid })));
  await expectDenied('an alarm created already cancelled', () =>
    wholeWrite(`${L}/push-timers/t4`, timer({ active: false })));
  await expectDenied('an alarm with nowhere to send it', () =>
    wholeWrite(`${L}/push-timers/t5`, timer({ token: '' })));
  await expectDenied('an alarm with nothing to say', () =>
    wholeWrite(`${L}/push-timers/t6`, timer({ title: '' })));
  await expectDenied('an alarm whose time is not a number', () =>
    wholeWrite(`${L}/push-timers/t7`, timer({ fireAt: 'later' })));
  await expectDenied('a runaway notification body', () =>
    wholeWrite(`${L}/push-timers/t8`, timer({ body: 'x'.repeat(200) })));
  await expectDenied('an unknown key on an alarm', () =>
    wholeWrite(`${L}/push-timers/t9`, timer({ evil: 'x' })));

  // ── Cancelling, which is the only update allowed ──
  await expectAllowed('cancelling an alarm', () =>
    mergeWrite(`${L}/push-timers/t1`, { active: false }));
  // ⚠️ THE NARROW UPDATE IS THE POINT. An update that could also move `fireAt` or
  // repoint `token` would let one member retime another's alarm, or send it to a
  // different phone, while looking like an ordinary cancel.
  await expectDenied('retiming an alarm instead of cancelling it', () =>
    mergeWrite(`${L}/push-timers/t2`, { fireAt: Date.now() + 60000 }));
  await expectDenied('repointing an alarm at another phone', () =>
    mergeWrite(`${L}/push-timers/t2`, { token: TOKEN_B }));
  await expectDenied('rewriting what an alarm says', () =>
    mergeWrite(`${L}/push-timers/t2`, { body: 'something else' }));
  await expectDenied('cancelling AND retiming in one write', () =>
    mergeWrite(`${L}/push-timers/t2`, { active: false, fireAt: Date.now() + 60000 }));

  // ⚠️ A TIMER CARRIES ITS PHONE'S TOKEN, so a colleague's timers were a second way
  // to learn one (security audit, 23 Sep 2026).
  await seedDoc(`${L}/push-timers/bob-timer`, timer({ uid: BOB.uid, token: TOKEN_B }));
  await expectAllowed('a phone may read its own alarm', readAs(ALICE, `${L}/push-timers/t1`));
  await expectDenied('nobody may read a colleague\'s alarm', readAs(ALICE, `${L}/push-timers/bob-timer`));
  await expectDenied('nobody may list every alarm in the venue', readAs(ALICE, `${L}/push-timers`));

  await seedDoc(`${L}/push-timers/other`, {
    bakery: 'main', uid: BOB.uid, token: TOKEN_B, fireAt: soon,
    title: 'X', body: '', active: true, createdAt: Date.now(),
  });
  await expectDenied('cancelling somebody else\'s alarm', () =>
    mergeWrite(`${L}/push-timers/other`, { active: false }));

  // ── The boundary between two businesses ──
  await expectDenied('another location cannot read these registrations',
    readAs(BOB, `${L}/fcm-tokens/${TOKEN_B}`));
  await expectDenied('another location cannot schedule an alarm here', () =>
    wholeWrite(`${L}/push-timers/t10`, timer({ uid: BOB.uid }), asAccount(BOB)));

  // ⚠️ THE CHECK THAT MATTERS MOST. An ordering account belongs to somebody
  // OUTSIDE the business. It has no users/{uid} document, so member() refuses it
  // by construction rather than because a rule remembered to ask — and that is
  // the property these four checks exist to keep from being lost.
  await expectDenied('a client cannot register a phone for notifications', () =>
    wholeWrite(`${L}/fcm-tokens/client-token`,
      { bakery: 'main', uid: CLIENT_A.uid, updatedAt: Date.now() }, asAccount(CLIENT_A)));
  await expectDenied('a client cannot read who is registered',
    readAs(CLIENT_A, `${L}/fcm-tokens/${TOKEN_B}`));
  await expectDenied('a client cannot schedule an alarm', () =>
    wholeWrite(`${L}/push-timers/client-timer`,
      { bakery: 'main', uid: CLIENT_A.uid, token: 'x', fireAt: soon,
        title: 'X', body: '', active: true, createdAt: Date.now() }, asAccount(CLIENT_A)));
  await expectDenied('a client cannot read the alarms', readAs(CLIENT_A, `${L}/push-timers/t2`));
}

// ── Roles: what a person may do inside a location they ALREADY belong to ─────
//
// Membership is the boundary between two businesses, and it is proved elsewhere
// in this file. This is the smaller boundary between two people in the SAME
// business. It exists because the app is going to be sold: with one owner's own
// two venues, everybody being able to delete everything is a shrug; with a
// paying customer it is their counter staff emptying their supplier list.
//
// ⚠️ THE SECOND HALF OF THIS SCENARIO MATTERS MORE THAN THE FIRST. Proving that
// staff cannot delete a supplier is the easy, obvious half. Proving that staff
// can STILL correct their own log is what stops this change from quietly making
// the app useless to everybody who is not the owner — and a baker who cannot fix
// a mistyped entry at 5am stops recording things altogether.
async function roles() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const stamp = { bakery: 'main' };
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });

  await seedDoc(`${L}/suppliers/S1`, { ...stamp, name: 'S', active: true });
  await seedDoc(`${L}/ingredients/I1`, { ...stamp, name: 'I', active: true });
  await seedDoc(`${L}/recipes/R1`, { ...stamp, name: 'R', ingredients: [] });
  await seedDoc(`${L}/products/P1`, { ...stamp, name: 'P' });
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { ...stamp, clientId: 'c-one', clientName: 'C ONE', createdAt: 'now' });
  await seedDoc(`${L}/client-menus/c-one`,
    { ...stamp, clientName: 'C ONE', products: [], updatedAt: 'now' });
  await seedDoc(`${L}/logs/LG1`, { ...stamp, versions: [] });
  await seedDoc(`${L}/log/focaccia`, { ...stamp, dough: 'focaccia', text: 'x' });
  await seedDoc(`${L}/orders-history/2026-08-11_S1`, { ...stamp, date: '2026-08-11', supplierId: 'S1' });
  await seedDoc(`${L}/client-orders/2026-08-11_c-one`, { ...stamp, date: '2026-08-11', clientId: 'c-one' });
  await seedDoc(`${L}/pastry-logs/2026-08-11_Tuesday`, { ...stamp, date: '2026-08-11', day: 'Tuesday' });

  // ⚠️ THE CONTROL, and it is the reason the note above the assertions exists.
  // This delete rule was NOT touched by the roles change — it still reads plain
  // canUse(lid, 'orders'). It refuses exactly the way the new owner-gated rules
  // do, which is what proved the roles introduced nothing. Keep it.
  await expectDenied('CONTROL: an untouched delete rule refuses a stranger',
    () => deleteWrite(`${L}/orders-history/2026-08-11_S1`, asAccount(BOB)));

  // ── ⚠️ WHO DECIDES HOW THE VENUE SENDS ITS ORDERS ────────────────────────
  //
  // The NEGATIVE ones are written first, and the third is the one that matters
  // most: config/{doc} is ONE rule covering config/orders AND config/calculator,
  // so tightening it is one careless edit away from stopping every employee from
  // saving the address book, the recipes and the products. That failure would
  // arrive as a permission error with nothing on screen explaining it.
  // ⚠️ SEEDED FIRST. Reading a document that does not exist proves nothing about
  // permission - it comes back "not found" whoever asks.
  await seedDoc(`${L}/config/orders`, { ...stamp, showStock: true });

  await expectDenied('staff cannot change how orders may be sent',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, sendRoutes: { manager: true, whatsapp: false, whatsappSupplier: false, email: false } },
      asAccount(SAM)));
  await expectDenied('staff cannot change any Orders setting at all',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, showStock: false }, asAccount(SAM)));

  // ── Order lists on/off for the whole venue (28 Sep 2026): a manager's switch,
  // a boolean and nothing else.
  await expectDenied('staff cannot turn order lists off',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, orderLists: false }, asAccount(SAM)));
  await expectAllowed('a manager can turn order lists off',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, orderLists: false }, asAccount(MAYA)));
  await expectAllowed('…and on again',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, orderLists: true }, asAccount(MAYA)));
  await expectDenied('order lists must be a true/false, not text',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, orderLists: 'off' }, asAccount(MAYA)));

  // ── The goods-arrived switch (Mise 2, decision F4, 29 Oct 2026): an owner's or a
  // manager's switch, a boolean, and the day it was turned on as a plain YYYY-MM-DD.
  await expectDenied('staff cannot turn the goods-arrived check off',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheck: false }, asAccount(SAM)));
  await expectDenied('staff cannot move the day it counts from either',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheckFrom: '2026-10-29' }, asAccount(SAM)));
  await expectAllowed('a manager can turn the goods-arrived check off',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheck: false, deliveryCheckOffOn: '2026-10-29' }, asAccount(MAYA)));
  await expectDenied('staff cannot stamp the day it went off',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheckOffOn: '2026-10-29' }, asAccount(SAM)));
  await expectDenied('the day it went off must be a plain day',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheckOffOn: 'yesterday' }, asAccount(MAYA)));
  await expectAllowed('…and an owner on again, from today',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheck: true, deliveryCheckFrom: '2026-10-29' }, asAccount(ALICE)));
  await expectDenied('the goods-arrived check must be a true/false, not text',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheck: 'off' }, asAccount(MAYA)));
  await expectDenied('the day it counts from must be a plain day, not a time',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheckFrom: '2026-10-29T10:00:00Z' }, asAccount(MAYA)));
  await expectDenied('…nor a number',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheckFrom: 20261029 }, asAccount(MAYA)));
  await expectDenied('a member of another venue cannot touch it',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, deliveryCheck: false }, asAccount(BOB)));

  // ── The order of the supplier list (4 Oct 2026): a manager's setting, a capped list.
  await expectAllowed('a manager sets the supplier order',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, supplierOrder: ['s2', 's1'] }, asAccount(MAYA)));
  await expectAllowed('…an empty supplier order (back to alphabetical)',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, supplierOrder: [] }, asAccount(MAYA)));
  await expectAllowed('…exactly 300 suppliers',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, supplierOrder: Array.from({ length: 300 }, (_, i) => 's' + i) }, asAccount(MAYA)));
  await expectDenied('…but not 301',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, supplierOrder: Array.from({ length: 301 }, (_, i) => 's' + i) }, asAccount(MAYA)));
  await expectDenied('the supplier order must be a list, not text',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, supplierOrder: 's1,s2' }, asAccount(MAYA)));
  await expectDenied('staff cannot change the supplier order',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, supplierOrder: ['s1'] }, asAccount(SAM)));

  // ── Favourite suppliers (5 Oct 2026): the same shape and writer as the supplier order.
  await expectAllowed('a manager stars favourite suppliers',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: ['s2', 's1'] }, asAccount(MAYA)));
  await expectAllowed('…the owner too',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: ['s1'] }, asAccount(ALICE)));
  await expectAllowed('…no favourites at all',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: [] }, asAccount(MAYA)));
  await expectAllowed('…exactly 300 favourites',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, favouriteSuppliers: Array.from({ length: 300 }, (_, i) => 's' + i) }, asAccount(MAYA)));
  await expectDenied('…but not 301',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, favouriteSuppliers: Array.from({ length: 301 }, (_, i) => 's' + i) }, asAccount(MAYA)));
  await expectDenied('the favourites must be a list, not a map',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: { s1: true } }, asAccount(MAYA)));
  await expectDenied('staff cannot star a favourite supplier',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: ['s1'] }, asAccount(SAM)));
  await expectDenied('a member of ANOTHER venue cannot star favourites here',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: ['s1'] }, asAccount(BOB)));
  await expectDenied('an account with no venue cannot star favourites',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, favouriteSuppliers: ['s1'] }, asAccount(NOBODY)));

  // ⚠️ THE PROOF THE TIGHTENING DID NOT INVADE THE CALCULATOR.
  await expectAllowed('staff CAN still save the Calculator config',
    () => mergeWrite(`${L}/config/calculator`, { ...stamp, extraDough: 5 }, asAccount(SAM)));
  // ⚠️ AND THAT THEY CAN STILL READ THEIR OWN ROADS — an employee who cannot read
  // this could not draw the send screen at all.
  await expectAllowed('staff CAN read how orders may be sent',
    readAs(SAM, `${L}/config/orders`));

  await expectAllowed('a manager decides how orders may be sent',
    () => mergeWrite(`${L}/config/orders`,
      { ...stamp, sendRoutes: { manager: true, whatsapp: true, whatsappSupplier: false, email: false },
        preferredRoute: 'manager' }, asAccount(MAYA)));
  await expectDenied('sendRoutes sent as a list instead of a map',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, sendRoutes: ['manager'] }, asAccount(MAYA)));
  await expectDenied('a preferred road sent as a number',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, preferredRoute: 3 }, asAccount(MAYA)));

  // ── Which day the working week starts on ─────────────────────────────────
  //
  // ⚠️ Negatives first, and the LIST one is deliberate: `String(['Monday'])` is
  // 'Monday', so a list holding a valid day nearly became a decision in the app
  // itself. The rules refuse the shape as well, because a phone can be running old
  // code while the rules are always current.
  await expectDenied('staff cannot change which day the week starts on',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, weekStartsOn: 'Monday' }, asAccount(SAM)));
  await expectDenied('a week start sent as a list',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, weekStartsOn: ['Monday'] }, asAccount(MAYA)));
  await expectDenied('a week start sent as a number',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, weekStartsOn: 2 }, asAccount(MAYA)));
  await expectAllowed('a manager sets which day the week starts on',
    () => mergeWrite(`${L}/config/orders`, { ...stamp, weekStartsOn: 'Monday' }, asAccount(MAYA)));

  // ── "Do not buzz me about order lists" ───────────────────────────────────
  //
  // ⚠️ Negatives first. A preference of one PHONE, on the phone's own token document.
  await expectDenied('a mute flag sent as a string',
    () => mergeWrite(`${L}/fcm-tokens/TOK1`,
      { ...stamp, uid: MAYA.uid, updatedAt: 1, muteOrderRequests: 'yes' }, asAccount(MAYA)));
  await expectAllowed('a phone silences order-list alerts for itself',
    () => mergeWrite(`${L}/fcm-tokens/TOK1`,
      { ...stamp, uid: MAYA.uid, updatedAt: 1, muteOrderRequests: true }, asAccount(MAYA)));
  await expectAllowed('a phone that has not updated yet writes no flag at all',
    () => mergeWrite(`${L}/fcm-tokens/TOK1`,
      { ...stamp, uid: MAYA.uid, updatedAt: 1 }, asAccount(MAYA)));

  // ── Staff may not take away what everybody else's work rests on ──
  await expectDenied('staff cannot delete a supplier',
    () => deleteWrite(`${L}/suppliers/S1`, asAccount(SAM)));
  await expectDenied('staff cannot delete an ingredient',
    () => deleteWrite(`${L}/ingredients/I1`, asAccount(SAM)));
  await expectDenied('staff cannot delete a recipe',
    () => deleteWrite(`${L}/recipes/R1`, asAccount(SAM)));
  await expectDenied('staff cannot delete a Food Cost product',
    () => deleteWrite(`${L}/products/P1`, asAccount(SAM)));

  // Handing an account to somebody outside the business is the nearest thing
  // this app has to granting access, so it is the owner's by definition.
  await expectDenied('staff cannot hand a client an ordering account', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`,
      { ...stamp, clientId: 'c-two', clientName: 'C TWO', createdAt: 'now' }, asAccount(SAM)));
  await expectDenied('staff cannot revoke a client ordering account',
    () => deleteWrite(`${L}/client-accounts/${CLIENT_A.uid}`, asAccount(SAM)));
  await expectDenied('staff cannot delete a client menu',
    () => deleteWrite(`${L}/client-menus/c-one`, asAccount(SAM)));

  // ── …and an account nobody has said anything about behaves the SAME ──
  // ⚠️ THIS IS THE PRODUCTION STATE, and it is the reason the change is safe to
  // deploy at all: every membership in the real database is written `true`. It
  // keeps working and it grants no owner powers, so the backfill decides who is
  // an owner rather than the deploy deciding who is locked out.
  await expectDenied('a plain `true` membership cannot delete a supplier',
    () => deleteWrite(`${L}/suppliers/S1`, asAccount(LEGACY)));
  await expectDenied('a plain `true` membership cannot delete an ingredient',
    () => deleteWrite(`${L}/ingredients/I1`, asAccount(LEGACY)));
  await expectDenied('a plain `true` membership cannot delete a recipe',
    () => deleteWrite(`${L}/recipes/R1`, asAccount(LEGACY)));

  // A role is not a passport. Owner somewhere else is staff here.
  await seedDoc(`users/${LEGACY.uid}`,
    { locations: { main: true, 'trattoria-x': 'owner' } });
  await expectDenied('owner of ANOTHER location is only staff in this one',
    () => deleteWrite(`${L}/suppliers/S1`, asAccount(LEGACY)));

  // A role nobody recognises must never read as more power than staff — the
  // same rule js/roles.js keeps, checked here against the database itself.
  await seedDoc(`users/${LEGACY.uid}`, { locations: { main: 'head-chef' } });
  await expectDenied('an unrecognised role is not an owner',
    () => deleteWrite(`${L}/suppliers/S1`, asAccount(LEGACY)));
  await seedDoc(`users/${LEGACY.uid}`, { locations: { main: 'Owner' } });
  await expectDenied('the role is case sensitive: Owner is not owner',
    () => deleteWrite(`${L}/suppliers/S1`, asAccount(LEGACY)));

  // ── THE HALF THAT MATTERS MORE: staff can still do the work ──
  // Every one of these is somebody correcting their OWN entry, and every one of
  // them stays open on purpose. If a future change gates one of these, it should
  // fail here loudly rather than be discovered by a baker at five in the morning.
  await expectAllowed('staff can still delete a production log entry',
    () => deleteWrite(`${L}/logs/LG1`, asAccount(SAM)));
  await expectAllowed('staff can still delete a legacy per-dough log',
    () => deleteWrite(`${L}/log/focaccia`, asAccount(SAM)));
  await expectAllowed('staff can still delete a recorded order',
    () => deleteWrite(`${L}/orders-history/2026-08-11_S1`, asAccount(SAM)));
  await expectAllowed('staff can still delete a client order',
    () => deleteWrite(`${L}/client-orders/2026-08-11_c-one`, asAccount(SAM)));
  await expectAllowed('staff can still delete a pastry record',
    () => deleteWrite(`${L}/pastry-logs/2026-08-11_Tuesday`, asAccount(SAM)));

  // ⚠️ config/calculator is NOT gated, and that is a decision, not an oversight:
  // it holds the address book, every client's products AND every recipe the
  // Calculator owns. Gating it would stop a baker editing a recipe — the most
  // ordinary act in this app — to protect a few settings that share the document
  // by history. This check pins the decision so nobody "tightens" it by accident.
  await expectAllowed('staff can still edit the address book and the recipes', () =>
    mergeWrite(`${L}/config/calculator`, { ...stamp, clients: [] }, asAccount(SAM)));
  await expectAllowed('staff can still type quantities into the draft', () =>
    mergeWrite(`${L}/drafts/current`, { ...stamp, updatedAt: 'now' }, asAccount(SAM)));

  // ── Mise 2's recipe save (step 3d-6, app/src/recipes/recipesSource.ts saveRecipeDoc) ──
  // It writes the catalogue's hand-listed fields by MERGE — name, ingredients (rows with
  // their links and row ids), the label's net weight — and an emptied shelf life as a
  // REMOVAL (deleteField: the path in the mask, not in the body). It never sends the
  // oven loss Food cost weighed, nor the mixing steps (their editor is a later step):
  // the merge must leave all of them standing, and the whitelist must still pass with
  // them in the stored document.
  await seedDoc(`${L}/recipes/R3`, {
    ...stamp, name: 'Focaccia', ingredients: [{ label: 'Flour', grams: 1000, unit: 'g', rid: 'rabc12345' }],
    lossPct: 12, rawGrams: 1000, cookedGrams: 880,
    steps: [{ id: 's1', text: 'Mix', rows: ['rabc12345'], seconds: 60, speed: '1' }], endNote: 'Done', shelfLifeDays: 3,
  });
  await expectAllowed('⚠️ Mise 2: staff save a recipe Food cost has weighed, emptying its shelf life', () =>
    clearWrite(`${L}/recipes/R3`, {
      ...stamp, name: 'Focaccia alta',
      ingredients: [
        { label: 'Flour', grams: 1000, unit: 'g', rid: 'rabc12345', kind: 'ingredient', refId: 'I1' },
        { label: 'Salt', grams: 0, unit: 'pinch', rid: 'rdef67890' },
      ],
      netWeightG: 250,
    }, ['shelfLifeDays'], asAccount(SAM)));
  const r3 = await readDoc(`${L}/recipes/R3`);
  check('…and the weighing, the steps and the closing message are still there, the shelf life gone',
    r3 && r3.fields.lossPct?.integerValue === '12' && r3.fields.rawGrams?.integerValue === '1000'
      && r3.fields.cookedGrams?.integerValue === '880' && Array.isArray(r3.fields.steps?.arrayValue?.values)
      && r3.fields.endNote?.stringValue === 'Done' && !('shelfLifeDays' in r3.fields)
      && r3.fields.netWeightG?.integerValue === '250' && r3.fields.name?.stringValue === 'Focaccia alta');
  await expectAllowed('Mise 2: staff create a new recipe by the same merge', () =>
    clearWrite(`${L}/recipes/R_NEW_M2`, {
      ...stamp, name: 'Pane', ingredients: [{ label: 'Flour', grams: 500, unit: 'g', rid: 'rxyz00001' }],
    }, ['netWeightG', 'shelfLifeDays'], asAccount(SAM)));
  // The editor's box stops at 199 (maxLength counts UTF-16 units; an accented letter is one of them, and one
  // character for the rules too), so the longest name it lets through must still land.
  await expectAllowed('Mise 2: a name of 199 characters is accepted, the most the editor allows', () =>
    mergeWrite(`${L}/recipes/R3`, { ...stamp, name: bigString(199), ingredients: [] }, asAccount(SAM)));
  await expectAllowed('…and so is one of 199 accented letters', () =>
    mergeWrite(`${L}/recipes/R3`, { ...stamp, name: 'à'.repeat(199), ingredients: [] }, asAccount(SAM)));
  await expectDenied('Mise 2: a name of 200 characters is refused (the editor caps the box at 199)', () =>
    mergeWrite(`${L}/recipes/R3`, { ...stamp, name: bigString(200), ingredients: [] }, asAccount(SAM)));
  await expectDenied('…and staff still cannot delete it', () => deleteWrite(`${L}/recipes/R3`, asAccount(SAM)));

  // ── And the owner is still the owner ──
  await expectAllowed('the owner can delete a supplier',
    () => deleteWrite(`${L}/suppliers/S1`));
  await expectAllowed('the owner can delete an ingredient',
    () => deleteWrite(`${L}/ingredients/I1`));
  await expectAllowed('the owner can delete a recipe',
    () => deleteWrite(`${L}/recipes/R1`));
  await expectAllowed('the owner can delete a product',
    () => deleteWrite(`${L}/products/P1`));
  await expectAllowed('the owner can revoke a client ordering account',
    () => deleteWrite(`${L}/client-accounts/${CLIENT_A.uid}`));

  // ── And the manager runs the place ──
  //
  // ⚠️ FRESH DOCUMENTS, because the owner's checks above DELETED S1/I1/R1/P1.
  // A read of a document that is not there answers 404 and would fail here for a
  // reason that has nothing to do with permissions.
  await seedDoc(`${L}/suppliers/S2`, { ...stamp, name: 'S2', active: true });
  await seedDoc(`${L}/ingredients/I2`, { ...stamp, name: 'I2', active: true });
  await seedDoc(`${L}/recipes/R2`, { ...stamp, name: 'R2', ingredients: [] });
  await seedDoc(`${L}/products/P2`, { ...stamp, name: 'P2' });

  // ⚠️ THE FIRST CHECK IS NOT A FORMALITY, IT IS THE DEFECT THAT HAS ALREADY
  // HAPPENED ONCE — and it caught it again here. The membership and the role are
  // the SAME value, so a 'manager' the rules do not recognise does not quietly
  // demote her: it locks her out of the location altogether. member() had not
  // learnt the new value, and this is the check that said so. Reading something
  // ordinary proves she is IN before anything below asks what she may do.
  await expectAllowed('a manager is a member at all, and can read',
    readAs(MAYA, `${L}/suppliers/S2`));

  // She may take away what everybody's work rests on. This is the whole point of
  // the third role: an owner's powers inside ONE location, without the hiring.
  await expectAllowed('a manager can delete a supplier',
    () => deleteWrite(`${L}/suppliers/S2`, asAccount(MAYA)));
  await expectAllowed('a manager can delete an ingredient',
    () => deleteWrite(`${L}/ingredients/I2`, asAccount(MAYA)));
  await expectAllowed('a manager can delete a recipe',
    () => deleteWrite(`${L}/recipes/R2`, asAccount(MAYA)));
  await expectAllowed('a manager can delete a product',
    () => deleteWrite(`${L}/products/P2`, asAccount(MAYA)));

  // And she must lose nothing an ordinary employee already had.
  await expectAllowed('a manager can still do the daily work', () =>
    mergeWrite(`${L}/drafts/current`, { ...stamp, updatedAt: 'now' }, asAccount(MAYA)));

  // ⚠️ HER LIMIT IS NOT IN THESE RULES, AND THAT IS THE DESIGN. Hiring means
  // writing a membership or minting a join code, and both are `allow write: if
  // false` for EVERY account — the owner's included. The owner does it through a
  // Cloud Function that checks for the owner itself. So the rules need two tiers
  // and not three, and the check that proves the manager cannot hire is the one
  // below: she is refused exactly as anybody else is.
  await expectDenied('a manager cannot write a membership either',
    () => mergeWrite(`users/${SAM.uid}`, { locations: { main: 'manager' } }, asAccount(MAYA)));
  await expectDenied('a manager cannot mint a join code',
    () => mergeWrite('join-codes/whatever', { locationId: 'main' }, asAccount(MAYA)));

  // ⚠️ A ROLE NARROWS, IT NEVER WIDENS. MAYA runs 'main' and nothing else, so
  // being a manager somewhere must not reach into another business at all.
  await expectDenied('a manager of one location is nobody in another',
    readAs(MAYA, 'locations/trattoria-x/suppliers/S1'));

  // ── The money is the one thing an employee may not even READ ──
  //
  // ⚠️ THIS IS THE ONLY PLACE IN THE RULESET WHERE A ROLE GATES A READ. Everywhere
  // else the role guards what cannot be undone and reading stays open to anybody
  // in the location. Here the reading IS the thing: products carries what each
  // one sells for and what it costs to make.
  await seedDoc(`${L}/products/P3`, { ...stamp, name: 'P3' });
  await seedDoc(`${L}/products/P3/snapshots/S1`, { ...stamp, takenAt: 1 });

  await expectAllowed('the owner can read a Food Cost product',
    readAs(ALICE, `${L}/products/P3`));
  await expectAllowed('a manager can read a Food Cost product',
    readAs(MAYA, `${L}/products/P3`));
  await expectDenied('an employee cannot read a Food Cost product',
    readAs(SAM, `${L}/products/P3`));
  await expectDenied('an employee cannot read the margin history either',
    readAs(SAM, `${L}/products/P3/snapshots/S1`));
  await expectDenied('an employee cannot write one',
    () => mergeWrite(`${L}/products/P9`, { ...stamp, name: 'Nope' }, asAccount(SAM)));

  // ── And what an ingredient COSTS is money too ──
  //
  // ⚠️ THIS IS THE OTHER HALF, AND WITHOUT IT THE FIRST HALF IS DECORATION. The
  // rate used to live ON the ingredient, which Orders must read to work at all —
  // so closing the Food Cost screen hid the margin and left "what a sack of flour
  // costs" in plain view of everybody.
  await seedDoc(`${L}/ingredient-prices/I3`,
    { ...stamp, priceUnit: 'kg', pricePerUnit: 7.2, priceUpdatedAt: '2026-08-12' });

  await expectAllowed('the owner can read what an ingredient costs',
    readAs(ALICE, `${L}/ingredient-prices/I3`));
  await expectAllowed('a manager can too',
    readAs(MAYA, `${L}/ingredient-prices/I3`));
  await expectDenied('an employee cannot',
    readAs(SAM, `${L}/ingredient-prices/I3`));
  await expectDenied('and cannot write one either',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 1 }, asAccount(SAM)));
  await expectAllowed('a manager can write one',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 1 }, asAccount(MAYA)));

  // ── What the number in the price box refers to (7 Oct 2026): priceBasis ──
  for (const basis of ['pack', 'case', 'rate', null]) {
    await expectAllowed(`a manager saves a price with priceBasis ${basis}`,
      () => mergeWrite(`${L}/ingredient-prices/IB1`,
        { ...stamp, priceUnit: 'kg', pricePerUnit: 9.6, priceBasis: basis }, asAccount(MAYA)));
  }
  await expectDenied('a priceBasis outside the closed list is refused',
    () => mergeWrite(`${L}/ingredient-prices/IB2`,
      { ...stamp, priceUnit: 'pcs', pricePerUnit: 9.6, priceBasis: 'kilo' }, asAccount(MAYA)));
  await expectDenied('a priceBasis that is not a string is refused',
    () => mergeWrite(`${L}/ingredient-prices/IB3`,
      { ...stamp, priceUnit: 'pcs', pricePerUnit: 9.6, priceBasis: 5 }, asAccount(MAYA)));
  // The older-phone path: a save (an invoice import, a merge) that does not mention priceBasis, onto a
  // document that already carries 'rate', must go through and must not need the key.
  await seedDoc(`${L}/ingredient-prices/IB6`,
    { ...stamp, priceUnit: 'pcs', pricePerUnit: 9.6, unitWeightKg: 10, priceBasis: 'rate' });
  await expectAllowed('a manager\'s write WITHOUT priceBasis onto a document that has «rate»',
    () => mergeWrite(`${L}/ingredient-prices/IB6`,
      { ...stamp, priceUnit: 'pcs', pricePerUnit: 9.9, unitWeightKg: 10, priceUpdatedAt: '2026-10-07T10:00:00.000Z' }, asAccount(MAYA)));
  // priceBasis belongs to ingredient-prices only: the ingredient document refuses the key.
  await seedDoc(`${L}/ingredients/IB5`, { ...stamp, name: 'Flour' });
  await expectAllowed('control: an ordinary write to that ingredient goes through',
    () => mergeWrite(`${L}/ingredients/IB5`, { ...stamp, shortName: 'Flour' }, asAccount(MAYA)));
  await expectDenied('an ingredient write carrying priceBasis is refused',
    () => mergeWrite(`${L}/ingredients/IB5`, { ...stamp, shortName: 'Flour', priceBasis: 'rate' }, asAccount(MAYA)));

  // ── What the owner decided about an invoice product (5 Oct 2026) ──
  // «Do not import this» / «import it as an ingredient», remembered for next month.
  const DEC = 'a'.repeat(64);
  const decision = { ...stamp, decision: 'skip', label: 'DETERSIVO PAVIMENTI 5 L', updatedAt: '2026-10-05T10:00:00.000Z' };
  await expectAllowed('a manager remembers «do not import»',
    () => mergeWrite(`${L}/invoice-decisions/${DEC}`, decision, asAccount(MAYA)));
  await expectAllowed('the owner switches it to «import as an ingredient»',
    () => mergeWrite(`${L}/invoice-decisions/${DEC}`, { ...decision, decision: 'ingredient' }, asAccount(ALICE)));
  await expectAllowed('a manager reads the decisions',
    readAs(MAYA, `${L}/invoice-decisions/${DEC}`));
  await expectDenied('an employee cannot read them',
    readAs(SAM, `${L}/invoice-decisions/${DEC}`));
  await expectDenied('an employee cannot write one',
    () => mergeWrite(`${L}/invoice-decisions/${'b'.repeat(64)}`, decision, asAccount(SAM)));
  await expectDenied('a member of ANOTHER venue cannot write one here',
    () => mergeWrite(`${L}/invoice-decisions/${'b'.repeat(64)}`, decision, asAccount(BOB)));
  await expectDenied('a decision must be skip or ingredient',
    () => mergeWrite(`${L}/invoice-decisions/${'c'.repeat(64)}`, { ...decision, decision: 'maybe' }, asAccount(MAYA)));
  await expectDenied('…and must say it',
    () => mergeWrite(`${L}/invoice-decisions/${'c'.repeat(64)}`, { ...stamp, label: 'x' }, asAccount(MAYA)));
  await expectDenied('the id must be a SHA-256 hex, not the raw key',
    () => mergeWrite(`${L}/invoice-decisions/IT01234567890-code-F00`, decision, asAccount(MAYA)));
  await expectDenied('no other keys',
    () => mergeWrite(`${L}/invoice-decisions/${'d'.repeat(64)}`, { ...decision, vatNumber: 'IT01234567890' }, asAccount(MAYA)));
  await expectDenied('a label is capped at 300 characters',
    () => mergeWrite(`${L}/invoice-decisions/${'d'.repeat(64)}`, { ...decision, label: 'x'.repeat(301) }, asAccount(MAYA)));
  await expectDenied('stamped with another venue',
    () => mergeWrite(`${L}/invoice-decisions/${'d'.repeat(64)}`, { ...decision, bakery: 'trattoria-x' }, asAccount(MAYA)));
  await expectDenied('an employee cannot undo one',
    () => deleteWrite(`${L}/invoice-decisions/${DEC}`, asAccount(SAM)));
  await expectAllowed('a manager undoes one',
    () => deleteWrite(`${L}/invoice-decisions/${DEC}`, asAccount(MAYA)));

  // ── Which invoices were imported, and from which file (25 Oct 2026, Mise 2) ──
  // One record per import run, written once (whole) and never edited; no person named in it.
  const IMP = `${L}/invoice-imports`;
  const imported = {
    ...stamp, fileName: 'fatture-settembre.zip', importedAt: '2026-10-25T10:00:00.000Z',
    firstDate: '2026-09-01', lastDate: '2026-09-30', months: ['2026-09'],
    invoiceIds: ['18000000001', '18000000002'],
  };
  await expectAllowed('a manager records an import',
    () => wholeWrite(`${IMP}/imp1`, imported, asAccount(MAYA)));
  await expectAllowed('the owner records one too',
    () => wholeWrite(`${IMP}/imp2`, imported, asAccount(ALICE)));
  await expectAllowed('a manager reads the record',
    readAs(MAYA, `${IMP}/imp1`));
  // The screen reads the whole list (a collection query), not one record.
  await expectAllowed('a manager LISTS the records (what the import screen reads)',
    () => fetch(`${FS}/${IMP}`, { headers: asAccount(MAYA) }));
  await expectDenied('an employee cannot list them',
    () => fetch(`${FS}/${IMP}`, { headers: asAccount(SAM) }));
  await expectDenied('a member of ANOTHER venue cannot list them',
    () => fetch(`${FS}/${IMP}`, { headers: asAccount(BOB) }));
  await expectDenied('an employee cannot read it',
    readAs(SAM, `${IMP}/imp1`));
  await expectDenied('a member of ANOTHER venue cannot read it',
    readAs(BOB, `${IMP}/imp1`));
  await expectDenied('a signed-out device cannot read it',
    () => fetch(`${FS}/${IMP}/imp1`, { headers: noAuth() }));
  await expectDenied('an employee cannot write one',
    () => wholeWrite(`${IMP}/imp3`, imported, asAccount(SAM)));
  await expectDenied('a member of ANOTHER venue cannot write one here',
    () => wholeWrite(`${IMP}/imp3`, imported, asAccount(BOB)));
  await expectDenied('a signed-out device cannot write one',
    () => wholeWrite(`${IMP}/imp3`, imported, noAuth()));
  await expectDenied('a record is never edited',
    () => mergeWrite(`${IMP}/imp1`, { ...imported, fileName: 'other.zip' }, asAccount(MAYA)));
  await expectDenied('…not even by the owner',
    () => mergeWrite(`${IMP}/imp1`, { ...imported, invoiceIds: ['1'] }, asAccount(ALICE)));
  await expectDenied('no «who imported» or any other key',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, importedBy: 'maya@example.com' }, asAccount(MAYA)));
  await expectDenied('stamped with another venue',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, bakery: 'trattoria-x' }, asAccount(MAYA)));
  await expectDenied('a record without invoices',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, invoiceIds: [] }, asAccount(MAYA)));
  await expectDenied('more than 5000 invoice ids',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, invoiceIds: Array.from({ length: 5001 }, (_, i) => String(i)) }, asAccount(MAYA)));
  await expectAllowed('…5000 are fine',
    () => wholeWrite(`${IMP}/imp5000`, { ...imported, invoiceIds: Array.from({ length: 5000 }, (_, i) => String(i)) }, asAccount(MAYA)));
  await expectDenied('the invoice ids must be a list',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, invoiceIds: '18000000001' }, asAccount(MAYA)));
  await expectDenied('a record without months',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, months: [] }, asAccount(MAYA)));
  await expectDenied('a date that is not YYYY-MM-DD',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, firstDate: '01/09/2026' }, asAccount(MAYA)));
  await expectDenied('the first date after the last',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, firstDate: '2026-10-01' }, asAccount(MAYA)));
  await expectDenied('a missing last date',
    () => wholeWrite(`${IMP}/imp4`, (({ lastDate, ...rest }) => rest)(imported), asAccount(MAYA)));
  await expectDenied('an import date that is not a moment',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, importedAt: 'yesterday' }, asAccount(MAYA)));
  await expectDenied('an empty file name',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, fileName: '' }, asAccount(MAYA)));
  await expectDenied('a file name longer than 500',
    () => wholeWrite(`${IMP}/imp4`, { ...imported, fileName: bigString(501) }, asAccount(MAYA)));
  await expectDenied('an employee cannot delete one',
    () => deleteWrite(`${IMP}/imp2`, asAccount(SAM)));
  await expectAllowed('a manager may delete one',
    () => deleteWrite(`${IMP}/imp2`, asAccount(MAYA)));

  // ── How a price moved from one invoice to the next (5 Oct 2026) ──
  const change = {
    ...stamp, ingredientId: 'I3', supplierId: 'S1', name: 'Farina 00', priceUnit: 'kg',
    oldPrice: 0.57, newPrice: 0.62, oldDate: '2026-08-31', date: '2026-09-30',
    invoiceId: '18000000002', line: 5, pct: 8.77, oldPack: '25 kg', newPack: '25 kg',
    recordedAt: '2026-10-05T10:00:00.000Z',
  };
  const CH = `${L}/price-changes/inv-18000000002-5-I3`;
  await expectAllowed('a manager records a price change',
    () => wholeWrite(CH, change, asAccount(MAYA)));
  await expectAllowed('a manager reads it', readAs(MAYA, CH));
  await expectAllowed('the owner reads it', readAs(ALICE, CH));
  await expectDenied('an employee cannot read it', readAs(SAM, CH));
  await expectDenied('a change is never edited',
    () => mergeWrite(CH, { ...change, newPrice: 0.5 }, asAccount(MAYA)));
  await expectDenied('an employee cannot record one',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-6-I3`, { ...change, line: 6 }, asAccount(SAM)));
  await expectDenied('a member of ANOTHER venue cannot record one here',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-6-I3`, { ...change, line: 6 }, asAccount(BOB)));
  await expectDenied('the id must name the invoice line and the ingredient it holds',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-7-I4`, { ...change, line: 7 }, asAccount(MAYA)));
  await expectDenied('…not a free id',
    () => wholeWrite(`${L}/price-changes/whatever`, change, asAccount(MAYA)));
  await expectDenied('a price must be above zero',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-8-I3`, { ...change, line: 8, oldPrice: 0 }, asAccount(MAYA)));
  await expectDenied('the unit is kg, l or pcs',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-8-I3`, { ...change, line: 8, priceUnit: 'box' }, asAccount(MAYA)));
  await expectDenied('the date is YYYY-MM-DD',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-8-I3`, { ...change, line: 8, date: '30/09/2026' }, asAccount(MAYA)));
  await expectDenied('no other keys',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-8-I3`, { ...change, line: 8, note: 'x' }, asAccount(MAYA)));
  await expectDenied('stamped with another venue',
    () => wholeWrite(`${L}/price-changes/inv-18000000002-8-I3`, { ...change, line: 8, bakery: 'trattoria-x' }, asAccount(MAYA)));
  await expectDenied('an employee cannot delete one', () => deleteWrite(CH, asAccount(SAM)));
  await expectAllowed('a manager deletes one', () => deleteWrite(CH, asAccount(MAYA)));

  // ── Deleting an ingredient (1 Oct 2026): the ingredient AND its price in ONE batch ──
  //
  // ⚠️ THE APP INCLUDES THE PRICE DELETE ONLY FOR SOMEBODY ALLOWED TO MAKE IT
  // (mayWritePrices): a refused member fails the whole batch and the ingredient stays.
  // These pin the rule that decision mirrors — canManage(lid, 'foodcost') on the price.
  const batchDelete = (paths, headers) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`,
    {
      method: 'POST', headers,
      body: JSON.stringify({
        writes: paths.map(p => ({ delete: `projects/${PROJECT}/databases/(default)/documents/${p}` })),
      }),
    });
  await seedDoc(`${L}/ingredient-prices/D1`, { ...stamp, priceUnit: 'kg', pricePerUnit: 2 });
  await seedDoc(`${L}/ingredient-prices/D2`, { ...stamp, priceUnit: 'kg', pricePerUnit: 2 });
  await seedDoc(`${L}/ingredient-prices/D3`, { ...stamp, priceUnit: 'kg', pricePerUnit: 2 });
  await expectDenied('an employee cannot delete an ingredient price',
    () => deleteWrite(`${L}/ingredient-prices/D1`, asAccount(SAM)));
  await expectDenied('a member of ANOTHER venue cannot delete this venue\'s ingredient price',
    () => deleteWrite(`${L}/ingredient-prices/D1`, asAccount(BOB)));
  await expectAllowed('a manager can delete an ingredient price',
    () => deleteWrite(`${L}/ingredient-prices/D1`, asAccount(MAYA)));
  await expectAllowed('an owner can delete an ingredient price',
    () => deleteWrite(`${L}/ingredient-prices/D2`, asAccount(ALICE)));

  await seedDoc(`${L}/ingredients/DB`, { ...stamp, name: 'Batch flour', active: true });
  await seedDoc(`${L}/ingredient-prices/DB`, { ...stamp, priceUnit: 'kg', pricePerUnit: 1 });
  await expectAllowed('a manager deletes an ingredient and its price in ONE batch',
    () => batchDelete([`${L}/ingredients/DB`, `${L}/ingredient-prices/DB`], asAccount(MAYA)));
  await expectDenied('an employee\'s batch with the price delete fails WHOLE',
    () => batchDelete([`${L}/ingredients/D3`, `${L}/ingredient-prices/D3`], asAccount(SAM)));

  // The append-only history under an ingredient can never be deleted — it stays behind.
  await seedDoc(`${L}/ingredients/DH`, { ...stamp, name: 'History flour', active: true });
  await seedDoc(`${L}/ingredients/DH/prices/H1`, {
    bakery: 'main', recordedAt: '2026-09-01T10:00:00.000Z', priceUnit: 'kg', pricePerUnit: 1,
    supplierId: 'S1', source: 'manual',
  });
  await expectDenied('nobody deletes a price-history entry, not even the owner',
    () => deleteWrite(`${L}/ingredients/DH/prices/H1`, asAccount(ALICE)));
  await expectDenied('…nor a manager',
    () => deleteWrite(`${L}/ingredients/DH/prices/H1`, asAccount(MAYA)));

  // ── The purchase VAT rate (28 Sep 2026): one of the six the app offers, or
  // nothing. A typo must not be stored as a rate every order total then trusts.
  for (const rate of [0, 4, 5, 10, 20, 22]) {
    await expectAllowed(`a manager can store purchase VAT ${rate}%`,
      () => mergeWrite(`${L}/ingredient-prices/I9`,
        { ...stamp, priceUnit: 'kg', pricePerUnit: 1, vatRate: rate }, asAccount(MAYA)));
  }
  await expectAllowed('a manager can clear the VAT rate (null = not stated)',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 1, vatRate: null }, asAccount(MAYA)));
  for (const bad of [21, -4, 100, '22']) {
    await expectDenied(`a VAT rate of ${JSON.stringify(bad)} is refused`,
      () => mergeWrite(`${L}/ingredient-prices/I9`,
        { ...stamp, priceUnit: 'kg', pricePerUnit: 1, vatRate: bad }, asAccount(MAYA)));
  }
  await expectDenied('an employee cannot set a VAT rate either',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, vatRate: 4 }, asAccount(SAM)));

  // ── A price quoted per CASE (30 Sep 2026): the case is stored beside the rate the
  // app derived from it. Numbers strictly positive, the unit from a closed list.
  const caseDoc = { ...stamp, priceUnit: 'kg', pricePerUnit: 2,
    casePrice: 20, caseCount: 4, caseItemSize: 2.5, caseItemUnit: 'kg' };
  await expectAllowed('a manager can store a price per case',
    () => mergeWrite(`${L}/ingredient-prices/I9`, caseDoc, asAccount(MAYA)));
  await expectAllowed('…and the owner can',
    () => mergeWrite(`${L}/ingredient-prices/I9`, caseDoc, asAccount(ALICE)));
  await expectAllowed('a case of pieces stores no size (null)',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'pcs', pricePerUnit: 0.4,
        casePrice: 20, caseCount: 50, caseItemSize: null, caseItemUnit: 'pcs' }, asAccount(MAYA)));
  await expectAllowed('switching back to per-kilo clears the case with nulls',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 2,
        casePrice: null, caseCount: null, caseItemSize: null, caseItemUnit: null }, asAccount(MAYA)));
  for (const unit of ['pcs', 'kg', 'g', 'l', 'ml', 'pack']) {
    await expectAllowed(`a case unit of ${unit} is accepted`,
      () => mergeWrite(`${L}/ingredient-prices/I9`, { ...caseDoc, caseItemUnit: unit }, asAccount(MAYA)));
  }
  for (const key of ['casePrice', 'caseCount', 'caseItemSize']) {
    for (const bad of [0, -1, '20']) {
      await expectDenied(`${key} of ${JSON.stringify(bad)} is refused`,
        () => mergeWrite(`${L}/ingredient-prices/I9`, { ...caseDoc, [key]: bad }, asAccount(MAYA)));
    }
  }
  for (const bad of ['oz', 'KG', '', 5]) {
    await expectDenied(`a case unit of ${JSON.stringify(bad)} is refused`,
      () => mergeWrite(`${L}/ingredient-prices/I9`, { ...caseDoc, caseItemUnit: bad }, asAccount(MAYA)));
  }
  await expectAllowed('a case of packages stores the size of ONE package (kg or litres), copied from the weight',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 2,
        casePrice: 20, caseCount: 4, caseItemSize: 2.5, caseItemUnit: 'pack' }, asAccount(MAYA)));
  await expectDenied('…and a size of zero is refused for packages too',
    () => mergeWrite(`${L}/ingredient-prices/I9`,
      { ...stamp, priceUnit: 'kg', pricePerUnit: 2,
        casePrice: 20, caseCount: 4, caseItemSize: 0, caseItemUnit: 'pack' }, asAccount(MAYA)));
  await expectDenied('an employee cannot store a price per case',
    () => mergeWrite(`${L}/ingredient-prices/I9`, caseDoc, asAccount(SAM)));
  await expectAllowed('(control) the same ingredient write without a case key is fine',
    () => mergeWrite(`${L}/ingredients/I9`,
      { ...stamp, name: 'I9', active: true }, asAccount(MAYA)));
  await expectDenied('the case keys are refused on the ingredient itself',
    () => mergeWrite(`${L}/ingredients/I9`,
      { ...stamp, name: 'I9', active: true, casePrice: 20 }, asAccount(MAYA)));

  // ⚠️ AND THE PRICE HISTORY MOVED BEHIND THE SAME GATE. Leaving it on the Orders
  // gate would be the back door into the thing the front door just locked.
  await seedDoc(`${L}/ingredients/I3/prices/H1`,
    { ...stamp, recordedAt: '2026-08-12', priceUnit: 'kg', pricePerUnit: 7.2 });
  await expectDenied('an employee cannot read the price history',
    readAs(SAM, `${L}/ingredients/I3/prices/H1`));
  await expectAllowed('a manager can read the price history',
    readAs(MAYA, `${L}/ingredients/I3/prices/H1`));

  // ⚠️ AND THE DAILY WORK IS UNTOUCHED. An employee who lost Orders because the
  // money moved would be a far worse outcome than seeing a margin.
  // ⚠️ A FRESH ONE: I1 and I2 were deleted by the owner's and the manager's own
  // checks above, and a read of a document that is not there answers 404 — which
  // fails here for a reason that has nothing to do with permissions.
  await seedDoc(`${L}/ingredients/I3`, { ...stamp, name: 'I3', active: true });
  await expectAllowed('an employee can still read an ingredient',
    readAs(SAM, `${L}/ingredients/I3`));
}


// ── The collections only the server may touch ────────────────────────────────
//
// Onboarding writes membership from a Cloud Function, because users/{uid} is the
// boundary between two businesses and no client may write it. That server code
// leans on four collections, and if any one of them were reachable from a phone
// the whole arrangement would be theatre.
async function onboardingCollections() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';

  await seedDoc(`admins/${ALICE.uid}`, { note: 'the app owner' });
  await seedDoc('join-codes/deadbeef', {
    kind: 'digits', locationId: 'main', role: 'staff',
    expiresAt: Date.now() + 60000, failedAttempts: 0, usedAt: null,
  });
  await seedDoc(`rate-limits/${ALICE.uid}`, { attempts: [Date.now()] });
  await seedDoc(`${L}/members/${ALICE.uid}`,
    { bakery: 'main', email: 'alice@example.com', role: 'owner', joinedAt: Date.now() });

  // ⚠️ THE ONE THAT MATTERS MOST. If a code could be read, six digits would be
  // worthless — anybody could list the collection and learn which location each
  // code opens, and the guessing would be over before it started.
  await expectDenied('nobody can read a join code, not even an owner',
    () => fetch(`${FS}/join-codes/deadbeef`, { headers: asUser() }));
  await expectDenied('nobody can LIST the join codes',
    () => fetch(`${FS}/join-codes`, { headers: asUser() }));
  await expectDenied('nobody can mint a join code from a phone', () =>
    wholeWrite('join-codes/forged', {
      kind: 'digits', locationId: 'main', role: 'owner',
      expiresAt: Date.now() + 60000, failedAttempts: 0,
    }, asUser()));
  await expectDenied('nobody can revive a spent code',
    () => mergeWrite('join-codes/deadbeef', { usedAt: null }, asUser()));

  // ⚠️ IT IS THE ACCOUNT'S OWN DOCUMENT AND IT STILL MAY NOT TOUCH IT. A limit
  // somebody can reset is not a limit, and this one is the whole reason a
  // six-digit code is safe to hand out loud.
  await expectDenied('an account cannot clear its own rate limit',
    () => mergeWrite(`rate-limits/${ALICE.uid}`, { attempts: [] }, asUser()));
  await expectDenied('an account cannot read its own rate limit',
    () => fetch(`${FS}/rate-limits/${ALICE.uid}`, { headers: asUser() }));

  // ⚠️ THE PHOTO ALLOWANCE IS THE FIRST THING IN THIS APP THAT COSTS REAL MONEY
  // PER TAP, so the same rule applies for a sharper reason: a limit somebody can
  // reset is not a limit, it is a button that spends. Both directions, both
  // documents, including the account's and the venue's own.
  await expectDenied('an account cannot clear its own photo allowance',
    () => mergeWrite(`recipe-photo-limits/${ALICE.uid}`, { at: [] }, asUser()));
  await expectDenied('an account cannot read its own photo allowance',
    () => fetch(`${FS}/recipe-photo-limits/${ALICE.uid}`, { headers: asUser() }));
  await expectDenied('a member cannot clear the venue photo allowance',
    () => mergeWrite('recipe-photo-venue/bakery', { at: [] }, asUser()));
  await expectDenied('a member cannot read the venue photo allowance',
    () => fetch(`${FS}/recipe-photo-venue/bakery`, { headers: asUser() }));

  // Making yourself the app's administrator would mean creating locations for
  // anybody, so WRITING here is closed to everybody, including an administrator.
  await expectDenied('nobody can make themselves the app administrator',
    () => wholeWrite(`admins/${BOB.uid}`, { note: 'me' }, asAccount(BOB)));
  await expectDenied('an administrator cannot even rewrite their own row',
    () => mergeWrite(`admins/${ALICE.uid}`, { note: 'still me' }, asUser()));

  // ⚠️ READING YOUR OWN IS ALLOWED, and it is the whole reason the "New customer"
  // entry can exist. Without it the app could only discover who may create a
  // business by CALLING createWorkspace and being refused — so it would either
  // show everybody a door that opens for one person, or hide it from the one
  // person who needs it. Reading grants nothing: the function checks this same
  // document server-side and never trusts what the app sends.
  await expectAllowed('an administrator can read their OWN row, so the app can ask',
    () => fetch(`${FS}/admins/${ALICE.uid}`, { headers: asUser() }));

  // ⚠️ AND ONLY THEIR OWN. These two are what keep "read your own" from becoming
  // "read the collection": nobody can learn who the administrators are, and
  // nobody can enumerate them.
  await expectDenied('nobody can read somebody ELSE’s administrator row',
    () => fetch(`${FS}/admins/${ALICE.uid}`, { headers: asAccount(BOB) }));
  await expectDenied('nobody can LIST the administrators',
    () => fetch(`${FS}/admins`, { headers: asUser() }));
  await expectDenied('a client ordering account cannot read an administrator row',
    () => fetch(`${FS}/admins/${ALICE.uid}`, { headers: asAccount(CLIENT_A) }));

  // The roster is for the screen. Readable inside the location, writable nowhere
  // — the functions write it in the same transaction as the membership itself.
  await expectAllowed('a member can see who else works here',
    () => fetch(`${FS}/${L}/members/${ALICE.uid}`, { headers: asUser() }));
  await expectDenied('another location cannot see the people here',
    () => fetch(`${FS}/${L}/members/${ALICE.uid}`, { headers: asAccount(BOB) }));
  await expectDenied('a client ordering account cannot see the staff',
    () => fetch(`${FS}/${L}/members/${ALICE.uid}`, { headers: asAccount(CLIENT_A) }));

  // ⚠️ THE ROSTER MUST NOT BECOME A SECOND PLACE TO GRANT ACCESS. Nothing in the
  // rules consults it, so writing it would grant nothing — but it would let
  // somebody put a convincing lie on their colleague's screen, and the next
  // person to add a shortcut that reads it would turn that lie into a key.
  await expectDenied('an owner cannot write the roster by hand', () =>
    mergeWrite(`${L}/members/${ALICE.uid}`, { role: 'owner' }, asUser()));
  await expectDenied('staff cannot promote themselves on the roster', () =>
    mergeWrite(`${L}/members/${SAM.uid}`, { role: 'owner' }, asAccount(SAM)));

  // ⚠️ AND THE REAL PRIZE IS STILL SHUT. Everything above would be pointless if
  // the document the RULES actually read were writable — this is the check that
  // says the whole design still holds.
  await expectDenied('and users/{uid} is STILL writable by nobody', () =>
    mergeWrite(`users/${SAM.uid}`, { locations: { main: 'owner' } }, asAccount(SAM)));
  await expectDenied('…not even by the owner of the location', () =>
    mergeWrite(`users/${SAM.uid}`, { locations: { main: 'owner' } }, asUser()));
}

// ── An order list one person sends to another ────────────────────────────────
//
// The negative cases are written FIRST and deliberately: a scenario that only
// ever proves the happy path stays green with the whole guard deleted. What has
// to hold is that a list cannot be sent in somebody else's name, that ticking an
// ingredient off can never become the door to rewriting the quantities, and that
// an ordinary employee cannot delete work addressed to somebody else.
async function orderRequests() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const REQ = `${L}/order-requests/REQ1`;

  const sent = {
    bakery: 'main', date: '2026-08-14',
    fromUid: SAM.uid, fromName: 'Sam Baker',
    quantities: { ING_A: 4, ING_B: 2 },
    names: { ING_A: 'Flour 00 25kg', ING_B: 'Butter 5kg' },
    supplierOf: { ING_A: 'SUP_1', ING_B: 'SUP_1' },
    supplierNames: { SUP_1: 'Borgo' },
    done: {}, note: '',
    createdAt: '2026-08-14T08:00:00.000Z', updatedAt: '2026-08-14T08:00:00.000Z',
  };

  // ⚠️ NOBODY MAY SEND A LIST IN SOMEBODY ELSE'S NAME. The receiving screen
  // prints fromName, and a manager acts on who they believe asked for it.
  await expectDenied('a list sent in somebody else’s name',
    () => wholeWrite(REQ, { ...sent, fromUid: ALICE.uid }, asAccount(SAM)));

  // ⚠️ AN EMPTY LIST IS NOT A LIST. It is a list of work; with no work in it, it
  // can only mislead the person it was sent to.
  await expectDenied('an order list with nothing in it',
    () => wholeWrite(REQ, { ...sent, quantities: {} }, asAccount(SAM)));

  // ⚠️ IT MUST ARRIVE UNTICKED. A list born finished never appears in the
  // banner — sent and silently done is the one outcome the feature exists to stop.
  await expectDenied('a list that arrives already ticked off',
    () => wholeWrite(REQ, { ...sent, done: { ING_A: true } }, asAccount(SAM)));

  await expectDenied('quantities sent as a list instead of a map',
    () => wholeWrite(REQ, { ...sent, quantities: [4, 2] }, asAccount(SAM)));
  await expectDenied('a date written the British way',
    () => wholeWrite(REQ, { ...sent, date: '14/08/2026' }, asAccount(SAM)));
  await expectDenied('a stray field nobody validated',
    () => wholeWrite(REQ, { ...sent, priority: 'urgent' }, asAccount(SAM)));
  await expectDenied('units sent as a list instead of a map',
    () => wholeWrite(REQ, { ...sent, units: ['busta'] }, asAccount(SAM)));
  await expectDenied('units sent as a string',
    () => wholeWrite(REQ, { ...sent, units: 'busta' }, asAccount(SAM)));
  await expectDenied('a list stamped for another location',
    () => wholeWrite(REQ, { ...sent, bakery: 'trattoria-x' }, asAccount(SAM)));
  await expectDenied('somebody with no access at all sending a list',
    () => wholeWrite(REQ, { ...sent, fromUid: NOBODY.uid }, asAccount(NOBODY)));
  await expectDenied('a client ordering account sending a staff order list',
    () => wholeWrite(REQ, { ...sent, fromUid: CLIENT_A.uid }, asAccount(CLIENT_A)));

  // Now the list really is sent — by an ordinary EMPLOYEE, which is the whole point.
  await expectAllowed('an employee sends an order list to whoever runs the place',
    () => wholeWrite(REQ, sent, asAccount(SAM)));
  // A list that names the unit of the lines that have a choice; another document, because
  // REQ now exists and an overwrite is an update, which only ever touches the ticks.
  await expectAllowed('an order list carrying the unit of each line that has a choice',
    () => wholeWrite(`${L}/order-requests/REQ_UNITS`,
      { ...sent, units: { ING_A: 'busta' } }, asAccount(SAM)));

  // ⚠️⚠️ THE NARROWEST UPDATE IN THE FILE, AND HERE IS WHY IT MATTERS. Ticking is
  // open to everybody in the location, so if the update were not pinned to `done`
  // it would be a way for anybody to rewrite an order after it was sent —
  // silently, on a screen the manager is reading numbers off.
  // ⚠️ THE `bakery` FIELD IS SENT, BECAUSE saveDoc() ALWAYS SENDS IT. Without it
  // this check would be testing a write the app never makes: if an unchanged key
  // counted as affected, the rule would refuse every tick in production while
  // this scenario stayed green. The value is identical to what is stored, which
  // is exactly the case that has to be proved harmless.
  await expectAllowed('a manager ticks an ingredient off', () =>
    mergeWrite(REQ, { bakery: 'main', done: { ING_A: true }, updatedAt: new Date().toISOString() },
      asAccount(MAYA)));
  await expectAllowed('and unticking a mis-tap is allowed too', () =>
    mergeWrite(REQ, { bakery: 'main', done: { ING_A: false }, updatedAt: new Date().toISOString() },
      asAccount(MAYA)));
  // ⚠️ …but the stamp may not be MOVED to another location under cover of a tick.
  await expectDenied('a list dragged into another location by a tick', () =>
    mergeWrite(REQ, { bakery: 'trattoria-x', done: { ING_A: true } }, asAccount(MAYA)));
  await expectDenied('a quantity changed under cover of a tick', () =>
    mergeWrite(REQ, { done: { ING_A: true }, quantities: { ING_A: 99 } }, asAccount(MAYA)));
  await expectDenied('the sender’s name rewritten under cover of a tick', () =>
    mergeWrite(REQ, { done: { ING_A: true }, fromName: 'Someone else' }, asAccount(MAYA)));
  await expectDenied('the frozen labels rewritten under cover of a tick', () =>
    mergeWrite(REQ, { names: { ING_A: 'Something cheaper' } }, asAccount(MAYA)));
  await expectDenied('ticks sent as a list instead of a map',
    () => mergeWrite(REQ, { done: ['ING_A'] }, asAccount(MAYA)));

  // ⚠️ AND THE WHOLE THING IS STILL SHUT TO THE OUTSIDE. A wholesale client and
  // another venue must not even be able to LOOK at what this bakery is buying.
  await expectDenied('another venue reading this venue’s order lists',
    () => fetch(`${FS}/${REQ}`, { headers: asAccount(BOB) }));
  await expectDenied('a client ordering account reading an order list',
    () => fetch(`${FS}/${REQ}`, { headers: asAccount(CLIENT_A) }));
  await expectAllowed('anybody who works here can read the lists',
    () => fetch(`${FS}/${REQ}`, { headers: asAccount(SAM) }));

  // ⚠️ DELETING IS THE ONE THING BEHIND THE ROLE, and it is a deliberate
  // departure from orders-history and pastry-logs. Those are RECORDS of work
  // already done; this is work NOT yet done, addressed to somebody else. Deleting
  // it means the ingredients are never bought and nobody finds out — and no
  // backup helps, because nothing was lost, it simply never happened.
  await expectDenied('an employee deleting a list addressed to the manager',
    () => deleteWrite(REQ, asAccount(SAM)));
  await expectDenied('…not even the employee who sent it',
    () => deleteWrite(REQ, asAccount(SAM)));
  await expectAllowed('a manager throws away a list that should not be there',
    () => deleteWrite(REQ, asAccount(MAYA)));
}

// ── "I am on holiday" ────────────────────────────────────────────────────────
//
// ⚠️ THE REFUSAL THAT MATTERS IS FIRST: nobody may silence somebody else's phone.
// Without that guard, any employee could switch off the manager's notifications
// and nothing on any screen would show it — the exact opposite of the feature.
async function awayDays() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const mine = { bakery: 'main', uid: SAM.uid, until: '2026-08-20', updatedAt: Date.now() };

  await expectDenied('silencing somebody ELSE’s phone',
    () => wholeWrite(`${L}/away/${MAYA.uid}`, { ...mine, uid: MAYA.uid }, asAccount(SAM)));
  await expectDenied('…not even by writing your own uid into their document',
    () => wholeWrite(`${L}/away/${MAYA.uid}`, mine, asAccount(SAM)));
  await expectDenied('a document whose uid is not the person writing it',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, uid: MAYA.uid }, asAccount(SAM)));

  // ⚠️ A DATE, NOT A BOOLEAN. A switch with no end is one flicked in August and
  // found in November, having missed three months of orders.
  await expectDenied('a holiday with no end date',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, until: true }, asAccount(SAM)));
  await expectDenied('a date written the British way',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, until: '20/08/2026' }, asAccount(SAM)));
  await expectDenied('a stray field nobody validated',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, reason: 'beach' }, asAccount(SAM)));
  await expectDenied('a holiday stamped for another location',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, bakery: 'trattoria-x' }, asAccount(SAM)));
  await expectDenied('somebody with no access at all setting one',
    () => wholeWrite(`${L}/away/${NOBODY.uid}`, { ...mine, uid: NOBODY.uid }, asAccount(NOBODY)));
  await expectDenied('a client ordering account setting one',
    () => wholeWrite(`${L}/away/${CLIENT_A.uid}`, { ...mine, uid: CLIENT_A.uid }, asAccount(CLIENT_A)));

  await expectAllowed('anybody may say THEY are away',
    () => wholeWrite(`${L}/away/${SAM.uid}`, mine, asAccount(SAM)));
  // ⚠️ "I am back" is an empty string rather than a delete: a delete that fails
  // leaves somebody silenced with nothing on record to explain why.
  await expectAllowed('…and may say they are back',
    () => wholeWrite(`${L}/away/${SAM.uid}`, { ...mine, until: '' }, asAccount(SAM)));

  // ⚠️ READABLE INSIDE THE VENUE, ON PURPOSE: the send screen has to be able to
  // say "nobody will be told, they are all away" BEFORE the list goes.
  await expectAllowed('a colleague can see who is away, so the warning can exist',
    () => fetch(`${FS}/${L}/away/${SAM.uid}`, { headers: asAccount(MAYA) }));
  await expectDenied('another venue cannot see who is away here',
    () => fetch(`${FS}/${L}/away/${SAM.uid}`, { headers: asAccount(BOB) }));
  await expectDenied('a client ordering account cannot see who is away',
    () => fetch(`${FS}/${L}/away/${SAM.uid}`, { headers: asAccount(CLIENT_A) }));

  await expectDenied('deleting somebody else’s holiday',
    () => deleteWrite(`${L}/away/${SAM.uid}`, asAccount(MAYA)));
  await expectAllowed('deleting your own', () => deleteWrite(`${L}/away/${SAM.uid}`, asAccount(SAM)));
}


// ── Notes for Claude (the «?» sheet) ─────────────────────────────────────────
// Write-only from the app, and only where the venue switched it on. The interesting
// checks are the default (a venue that never heard of the switch refuses) and that
// nobody — the writer included — can read a note back from a phone.
async function feedbackNotes() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const note = { bakery: 'main', uid: SAM.uid, text: 'The Save button is hidden', screen: 'orders', appVersion: '644' };

  // addDoc(…, { createdAt: serverTimestamp() }) — a create carrying a REQUEST_TIME
  // transform, which is the only way `createdAt == request.time` can hold.
  // An id shaped like addDoc()'s: 20 letters and digits.
  const autoId = () => Array.from({ length: 20 }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]).join('');
  const create = (data, headers, { serverTime = true, id = autoId() } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`,
    {
      method: 'POST', headers,
      body: JSON.stringify({
        writes: [{
          update: { name: `projects/${PROJECT}/databases/(default)/documents/${L}/feedback/${id}`, fields: toFields(data) },
          currentDocument: { exists: false },
          ...(serverTime ? { updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] } : {}),
        }],
      }),
    });

  // ⚠️ OFF UNTIL THE VENUE SAYS YES — a missing key must not open a write path.
  await expectDenied('a venue that never switched it on refuses a note', () => create(note, asAccount(SAM)));
  await seedDoc(L, { name: 'The Italian Club Bakery', feedbackToClaude: false });
  await expectDenied('…and so does one that switched it off', () => create(note, asAccount(SAM)));
  await seedDoc(L, { name: 'The Italian Club Bakery', feedbackToClaude: 'yes' });
  await expectDenied('…and one whose switch is not literally true', () => create(note, asAccount(SAM)));

  await seedDoc(L, { name: 'The Italian Club Bakery', feedbackToClaude: true });
  await expectAllowed('an employee sends a note', () => create(note, asAccount(SAM)));
  await expectAllowed('…so does the manager', () => create({ ...note, uid: MAYA.uid }, asAccount(MAYA)));
  await expectAllowed('…and the owner', () => create({ ...note, uid: ALICE.uid }, asAccount(ALICE)));
  await expectAllowed('a note whose version could not be read', () => create({ ...note, appVersion: null }, asAccount(SAM)));
  const { screen, appVersion, ...bare } = note;
  await expectAllowed('a note with only the text', () => create(bare, asAccount(SAM)));

  await expectDenied('a note signed with somebody else\'s uid', () => create({ ...note, uid: MAYA.uid }, asAccount(SAM)));
  await expectDenied('an empty note', () => create({ ...note, text: '' }, asAccount(SAM)));
  await expectDenied('a runaway note', () => create({ ...note, text: 'x'.repeat(2001) }, asAccount(SAM)));
  await expectAllowed('…but 2000 characters is fine', () => create({ ...note, text: 'x'.repeat(2000) }, asAccount(SAM)));
  await expectDenied('a stray field nobody validated', () => create({ ...note, name: 'Sam' }, asAccount(SAM)));
  await expectDenied('a note stamped for another venue', () => create({ ...note, bakery: 'trattoria-x' }, asAccount(SAM)));
  // A real timestamp, so a rule weakened to `createdAt is timestamp` would be caught.
  await expectDenied('a note dated by the phone, not the server', () => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers: asAccount(SAM),
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${L}/feedback/${autoId()}`,
          fields: { ...toFields(note), createdAt: { timestampValue: '2026-10-09T10:00:00Z' } },
        },
        currentDocument: { exists: false },
      }] }),
    }));
  await expectDenied('a hand-picked id the owner\'s script could not list or delete',
    () => create(note, asAccount(SAM), { id: 'my_note-1' }));
  await expectAllowed('a screen name of exactly 40 (a Mise 2 address)', () => create({ ...note, screen: 'recipes/' + 'a'.repeat(32), appVersion: 'm2-abc1234' }, asAccount(SAM)));
  await expectDenied('a runaway screen name', () => create({ ...note, screen: 's'.repeat(41) }, asAccount(SAM)));
  await expectDenied('a version that is not text', () => create({ ...note, appVersion: 644 }, asAccount(SAM)));

  await expectDenied('another venue\'s employee cannot write here', () => create({ ...note, uid: BOB.uid }, asAccount(BOB)));
  // A REAL ordering account of this venue — holding its grant — so the refusal is about what
  // it is, not about having no access at all (NOBODY, below).
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await expectDenied('a client ordering account cannot write one', () => create({ ...note, uid: CLIENT_A.uid }, asAccount(CLIENT_A)));
  await expectDenied('an account with no access cannot write one', () => create({ ...note, uid: NOBODY.uid }, asAccount(NOBODY)));
  await expectDenied('signed out, nothing', () => create(note, noAuth()));

  // ⚠️ NOBODY READS ONE BACK FROM A PHONE — not even its author.
  await seedDoc(`${L}/feedback/N1`, { ...note, createdAt: '2026-10-09T10:00:00Z' });
  await expectDenied('the author cannot read their own note', () => fetch(`${FS}/${L}/feedback/N1`, { headers: asAccount(SAM) }));
  await expectDenied('the owner cannot read a note either', () => fetch(`${FS}/${L}/feedback/N1`, { headers: asAccount(ALICE) }));
  await expectDenied('…nor list them', () => fetch(`${FS}/${L}/feedback`, { headers: asAccount(ALICE) }));
  await expectDenied('a note cannot be rewritten', () => mergeWrite(`${L}/feedback/N1`, { text: 'changed' }, asAccount(SAM)));
  await expectDenied('a note cannot be deleted from a phone', () => deleteWrite(`${L}/feedback/N1`, asAccount(ALICE)));
}


// ── «Stampa comunque»: the record of an incomplete label printed anyway (30 Nov 2026) ──
// Created by whoever runs the place, in their own name, at the server's clock; read by them;
// never changed and never deleted by any client.
async function labelOverrides() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const rec = { bakery: 'main', recipeId: 'R1', recipeName: 'Pane di prova', model: 'standard',
    missing: 'Farina speciale; Burro', by: ALICE.uid };
  const autoId = () => Array.from({ length: 20 }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]).join('');
  const commitUrl = `${FS.replace(/\/documents$/, '')}/documents:commit`;
  // addDoc(…, { at: serverTimestamp() }) — a create carrying a REQUEST_TIME transform.
  const create = (data, headers, { serverTime = true, id = autoId() } = {}) => fetch(commitUrl, {
    method: 'POST', headers,
    body: JSON.stringify({
      writes: [{
        update: { name: `projects/${PROJECT}/databases/(default)/documents/${L}/label-overrides/${id}`, fields: toFields(data) },
        currentDocument: { exists: false },
        ...(serverTime ? { updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] } : {}),
      }],
    }),
  });

  await expectAllowed('the owner records a label printed anyway', () => create(rec, asAccount(ALICE)));
  await expectAllowed('…so does the manager', () => create({ ...rec, by: MAYA.uid, model: 'logo' }, asAccount(MAYA)));
  await expectAllowed('…for the no-logo label too', () => create({ ...rec, model: 'nologo' }, asAccount(ALICE)));
  await expectAllowed('nothing listed as missing is still a record', () => create({ ...rec, missing: '' }, asAccount(ALICE)));
  await expectAllowed('2000 characters of reasons is fine', () => create({ ...rec, missing: 'x'.repeat(2000) }, asAccount(ALICE)));
  await expectDenied('an employee cannot record one (they may not print past the refusal)',
    () => create({ ...rec, by: SAM.uid }, asAccount(SAM)));
  await expectDenied('a record signed with somebody else\'s uid', () => create({ ...rec, by: MAYA.uid }, asAccount(ALICE)));
  await expectDenied('a record with no time', () => create(rec, asAccount(ALICE), { serverTime: false }));
  await expectDenied('a record dated by the phone, not the server', () => fetch(commitUrl, {
    method: 'POST', headers: asAccount(ALICE),
    body: JSON.stringify({ writes: [{
      update: {
        name: `projects/${PROJECT}/databases/(default)/documents/${L}/label-overrides/${autoId()}`,
        fields: { ...toFields(rec), at: { timestampValue: '2026-11-30T03:00:00Z' } },
      },
      currentDocument: { exists: false },
    }] }),
  }));
  await expectDenied('an unknown label model', () => create({ ...rec, model: 'haccp' }, asAccount(ALICE)));
  await expectDenied('a runaway list of reasons', () => create({ ...rec, missing: 'x'.repeat(2001) }, asAccount(ALICE)));
  await expectDenied('a runaway recipe name', () => create({ ...rec, recipeName: 'x'.repeat(201) }, asAccount(ALICE)));
  await expectDenied('an empty recipe id', () => create({ ...rec, recipeId: '' }, asAccount(ALICE)));
  await expectDenied('a recipe id longer than 128', () => create({ ...rec, recipeId: 'r'.repeat(129) }, asAccount(ALICE)));
  const { missing, ...noMissing } = rec;
  await expectDenied('a record missing one of the seven fields', () => create(noMissing, asAccount(ALICE)));
  await expectDenied('a stray field nobody validated', () => create({ ...rec, email: 'x@example.test' }, asAccount(ALICE)));
  await expectDenied('a record stamped for another venue', () => create({ ...rec, bakery: 'trattoria-x' }, asAccount(ALICE)));
  await expectDenied('another venue\'s member cannot write here', () => create({ ...rec, by: BOB.uid }, asAccount(BOB)));
  await expectDenied('signed out, nothing', () => create(rec, noAuth()));

  await seedDoc(`${L}/label-overrides/O1`, { ...rec, at: '2026-11-30T03:00:00Z' });
  await expectAllowed('the owner reads the records', () => fetch(`${FS}/${L}/label-overrides/O1`, { headers: asAccount(ALICE) }));
  await expectAllowed('…and the manager lists them', () => fetch(`${FS}/${L}/label-overrides`, { headers: asAccount(MAYA) }));
  await expectDenied('an employee cannot read them', () => fetch(`${FS}/${L}/label-overrides/O1`, { headers: asAccount(SAM) }));
  await expectDenied('another venue\'s member cannot read them', () => fetch(`${FS}/${L}/label-overrides/O1`, { headers: asAccount(BOB) }));
  await expectDenied('a record cannot be rewritten, not even by the owner',
    () => mergeWrite(`${L}/label-overrides/O1`, { missing: '' }, asAccount(ALICE)));
  await expectDenied('a record cannot be deleted from a phone', () => deleteWrite(`${L}/label-overrides/O1`, asAccount(ALICE)));
}


// ── «Da fare», the venue's to-do list (Mise 2, app/src/home/todosSource.ts) ─────
// Every member, any role; the server's clock on createdAt and doneAt; expireAt only on a
// ticked item, at most 32 days ahead (Firestore's TTL deletes by it).
async function todos() {
  await wipe();
  await seedAccess();
  const T = 'locations/main/todos';
  const item = { bakery: 'main', text: 'Call the flour mill', day: '2026-11-06', done: false, doneAt: null, expireAt: null };
  const inDays = n => new Date(Date.now() + n * 86400000).toISOString();
  // A phone's clock an hour behind the server's: a real timestamp (so a rule weakened to `is timestamp`
  // is still caught), but never the same millisecond as request.time — new Date() could be, and then
  // the emulator allowed the write and the check failed at random (CI, 9 Nov 2026).
  const phoneClock = () => new Date(Date.now() - 3600000).toISOString();
  // The writes the app makes, as the SDK sends them: addDoc / setDoc with serverTimestamp()
  // (a REQUEST_TIME transform), updateDoc (an update mask).
  const commit = (id, data, headers, { server = [], stamps = {}, mask = null, exists } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers,
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${T}/${id}`,
          fields: { ...toFields(data), ...Object.fromEntries(Object.entries(stamps).map(([k, v]) => [k, { timestampValue: v }])) },
        },
        ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
        ...(exists === undefined ? {} : { currentDocument: { exists } }),
        ...(server.length ? { updateTransforms: server.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' })) } : {}),
      }] }),
    });
  const create = (id, data, who, opts = {}) => commit(id, data, asAccount(who), { server: ['createdAt'], exists: false, ...opts });
  const tick = (id, who, expireAt = inDays(30), opts = {}) =>
    commit(id, { done: true }, asAccount(who), { server: ['doneAt'], stamps: { expireAt }, mask: ['done', 'doneAt', 'expireAt'], ...opts });
  const edit = (id, patch, who, opts = {}) => commit(id, patch, asAccount(who), { mask: Object.keys(patch), ...opts });

  // ── Adding ──
  await expectAllowed('an employee adds an item', () => create('A', item, SAM));
  await expectAllowed('…so does the manager', () => create('B', item, MAYA));
  await expectAllowed('…and the owner', () => create('C', item, ALICE));
  await expectAllowed('a past day is allowed', () => create('D', { ...item, day: '2026-10-01' }, SAM));
  await expectAllowed('200 characters is fine', () => create('E', { ...item, text: 'x'.repeat(200) }, SAM));
  await expectDenied('201 characters is not', () => create('F', { ...item, text: 'x'.repeat(201) }, SAM));
  // The app's maxLength counts UTF-16 units; the rules count characters. An accented text of 200 must pass.
  await expectAllowed('200 accented characters is fine', () => create('G', { ...item, text: 'è'.repeat(200) }, SAM));
  await expectDenied('an empty item', () => create('F', { ...item, text: '' }, SAM));
  await expectDenied('a day that is not YYYY-MM-DD', () => create('F', { ...item, day: '6 Nov' }, SAM));
  await expectDenied('a stray key (a name on the item)', () => create('F', { ...item, who: 'Sam' }, SAM));
  const { expireAt: _e, ...noExpire } = item;
  await expectDenied('a key missing', () => create('F', noExpire, SAM));
  await expectDenied('stamped for another venue', () => create('F', { ...item, bakery: 'trattoria-x' }, SAM));
  await expectDenied('born ticked', () => create('F', { ...item, done: true }, SAM, { server: ['createdAt', 'doneAt'], stamps: { expireAt: inDays(30) } }));
  await expectDenied('dated by the phone, not the server', () => create('F', item, SAM, { server: [], stamps: { createdAt: phoneClock() } }));
  await expectDenied('done that is not a yes/no', () => create('F', { ...item, done: 'no' }, SAM));
  await expectDenied('a deletion date on an item not ticked', () => create('F', item, SAM, { stamps: { expireAt: inDays(30) } }));

  // ── Ticking, editing, unticking ──
  await expectAllowed('an employee ticks an item', () => tick('A', SAM));
  await expectAllowed('…and edits its words once ticked', () => edit('A', { text: 'Called the mill' }, SAM));
  await expectDenied('…but cannot push its deletion further away', () =>
    commit('A', {}, asAccount(SAM), { stamps: { expireAt: inDays(31) }, mask: ['expireAt'] }));
  await expectDenied('…nor re-stamp the tick', () =>
    commit('A', {}, asAccount(SAM), { server: ['doneAt'], mask: ['doneAt'] }));
  // ⚠️ Two phones ticking the same item: the second tick is refused (it would re-stamp doneAt). The app stays quiet
  // about it because its own copy already shows the item ticked (todosStore.ts).
  await expectDenied('a second tick of an item already ticked', () => tick('A', MAYA));
  await expectDenied('an edit that moves the item to another venue', () => edit('A', { bakery: 'trattoria-x' }, SAM));
  await expectAllowed('the manager unticks it', () => edit('A', { done: false, doneAt: null, expireAt: null }, MAYA));
  await expectDenied('an untick that keeps the deletion date', () => {
    return tick('B', SAM).then(() => edit('B', { done: false, doneAt: null }, SAM));
  });
  await expectDenied('a tick dated by the phone', () =>
    commit('C', { done: true }, asAccount(SAM), { stamps: { doneAt: phoneClock(), expireAt: inDays(30) }, mask: ['done', 'doneAt', 'expireAt'] }));
  await expectDenied('a tick with no deletion date', () =>
    commit('C', { done: true, expireAt: null }, asAccount(SAM), { server: ['doneAt'], mask: ['done', 'doneAt', 'expireAt'] }));
  await expectDenied('a tick kept for 60 days', () => tick('C', SAM, inDays(60)));
  await expectAllowed('a tick kept 31 days (a phone a day fast)', () => tick('C', SAM, inDays(31)));
  await expectAllowed('an item moved to another day', () => edit('D', { day: '2026-11-20' }, SAM));
  await expectDenied('an edit that rewrites when it was added', () => edit('D', {}, SAM, { server: ['createdAt'], mask: ['createdAt'] }));
  await expectDenied('an edit that empties the words', () => edit('D', { text: '' }, SAM));
  await expectDenied('an edit that adds a stray key', () => edit('D', { who: 'Sam' }, SAM));

  // ── Reading and deleting ──
  await expectAllowed('an employee reads an item', () => fetch(`${FS}/${T}/D`, { headers: asAccount(SAM) }));
  await expectAllowed('…and lists them', () => fetch(`${FS}/${T}`, { headers: asAccount(SAM) }));
  await expectAllowed('an employee deletes an item', () => deleteWrite(`${T}/E`, asAccount(SAM)));

  // ── Nobody outside the venue ──
  await expectDenied('another venue\'s employee reads nothing here', () => fetch(`${FS}/${T}/D`, { headers: asAccount(BOB) }));
  await expectDenied('…lists nothing', () => fetch(`${FS}/${T}`, { headers: asAccount(BOB) }));
  await expectDenied('…adds nothing', () => create('G', item, BOB));
  await expectDenied('…ticks nothing', () => tick('D', BOB));
  await expectDenied('…deletes nothing', () => deleteWrite(`${T}/D`, asAccount(BOB)));
  await seedDoc(`locations/main/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await expectDenied('a client ordering account reads nothing', () => fetch(`${FS}/${T}/D`, { headers: asAccount(CLIENT_A) }));
  await expectDenied('an account with no access adds nothing', () => create('G', item, NOBODY));
  await expectDenied('signed out, nothing', () => fetch(`${FS}/${T}/D`, { headers: noAuth() }));
}

// ── The device count (js/device-ping.js) ─────────────────────────────────────
// Write-only, any member, at most the six keys; the uid is always the writer's own.
async function deviceCount() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const ID = 'Dev1ce2Id3Abc4Def5Gh';
  const line = { bakery: 'main', uid: SAM.uid, kind: 'phone', appVersion: '649', installed: true };
  // setDoc(…, { …, lastSeen: serverTimestamp() }) — a write with a REQUEST_TIME transform.
  const ping = (data, headers, { id = ID, serverTime = true, at = null } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers,
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${L}/devices/${id}`,
          fields: { ...toFields(data), ...(at ? { lastSeen: { timestampValue: at } } : {}) },
        },
        ...(serverTime ? { updateTransforms: [{ fieldPath: 'lastSeen', setToServerValue: 'REQUEST_TIME' }] } : {}),
      }] }),
    });

  await expectAllowed('an employee\'s phone says it is here', () => ping(line, asAccount(SAM)));
  await expectAllowed('…and again the next day (an update)', () => ping({ ...line, appVersion: '650' }, asAccount(SAM)));
  await expectAllowed('a tablet whose version could not be read', () => ping({ ...line, uid: MAYA.uid, kind: 'tablet', appVersion: null }, asAccount(MAYA), { id: 'Tab1et2Id3Abc4Def5Gh' }));
  await expectAllowed('the bare minimum', () => ping({ bakery: 'main', uid: ALICE.uid, kind: 'computer' }, asAccount(ALICE), { id: 'Pc0000000000000000Ab' }));

  await expectDenied('a name cannot ride along', () => ping({ ...line, name: 'Sam' }, asAccount(SAM)));
  await expectDenied('a line signed with somebody else’s uid', () => ping({ ...line, uid: MAYA.uid }, asAccount(SAM)));
  await expectDenied('a line with no uid', () => { const { uid, ...rest } = line; return ping(rest, asAccount(SAM)); });
  await expectDenied('a kind nobody listed', () => ping({ ...line, kind: 'fridge' }, asAccount(SAM)));
  await expectDenied('a date from the phone\'s clock', () => ping(line, asAccount(SAM), { serverTime: false, at: '2026-10-09T10:00:00Z' }));
  await expectDenied('installed must be a yes or a no', () => ping({ ...line, installed: 'yes' }, asAccount(SAM)));
  await expectDenied('a runaway version', () => ping({ ...line, appVersion: 'x'.repeat(13) }, asAccount(SAM)));
  await expectDenied('stamped for another venue', () => ping({ ...line, bakery: 'trattoria-x' }, asAccount(SAM)));
  await expectDenied('a hand-picked id', () => ping(line, asAccount(SAM), { id: 'my-phone' }));
  await expectDenied('another venue\'s employee', () => ping({ ...line, uid: BOB.uid }, asAccount(BOB)));
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await expectDenied('a client ordering account', () => ping({ ...line, uid: CLIENT_A.uid }, asAccount(CLIENT_A)));
  await expectDenied('an account with no access', () => ping({ ...line, uid: NOBODY.uid }, asAccount(NOBODY)));
  await expectDenied('signed out', () => ping(line, noAuth()));

  await expectDenied('nobody reads a device line back', () => fetch(`${FS}/${L}/devices/${ID}`, { headers: asAccount(ALICE) }));
  await expectDenied('…nor lists them', () => fetch(`${FS}/${L}/devices`, { headers: asAccount(ALICE) }));
  await expectDenied('…nor deletes one', () => deleteWrite(`${L}/devices/${ID}`, asAccount(ALICE)));
}


// ── The error reports (js/error-report.js) ───────────────────────────────────
// Create-only, any member of the venue, a closed shape; the uid is always the writer's own and
// createdAt is the server's clock. Nobody reads, edits or deletes one from a phone.
async function errorReports() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const line = {
    bakery: 'main', uid: SAM.uid, source: 'error', screen: 'orders', appVersion: '649',
    deviceId: 'Dev1ce2Id3Abc4Def5Gh', deviceKind: 'phone', online: true, code: 'unavailable',
    message: 'x is not a function', stack: 'TypeError: x is not a function\n    at a (orders.js:1:1)',
  };
  const autoId = () => Array.from({ length: 20 }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]).join('');
  // addDoc(…, { createdAt: serverTimestamp() }) — a create carrying a REQUEST_TIME transform.
  const create = (data, headers, { serverTime = true, id = autoId(), at = null } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers,
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${L}/errors/${id}`,
          fields: { ...toFields(data), ...(at ? { createdAt: { timestampValue: at } } : {}) },
        },
        currentDocument: { exists: false },
        ...(serverTime ? { updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] } : {}),
      }] }),
    });

  await expectAllowed('an employee\'s phone reports an error', () => create(line, asAccount(SAM)));
  await expectAllowed('…so does the manager', () => create({ ...line, uid: MAYA.uid }, asAccount(MAYA)));
  await expectAllowed('…and the owner', () => create({ ...line, uid: ALICE.uid }, asAccount(ALICE)));
  await expectAllowed('a rejection', () => create({ ...line, source: 'rejection' }, asAccount(SAM)));
  await expectAllowed('a console error', () => create({ ...line, source: 'console' }, asAccount(SAM)));
  await expectAllowed('every optional field null', () => create(
    { ...line, screen: null, appVersion: null, deviceId: null, code: null, stack: null }, asAccount(SAM)));
  await expectAllowed('the bare minimum', () => create(
    { bakery: 'main', uid: SAM.uid, source: 'error', message: 'boom' }, asAccount(SAM)));
  await expectAllowed('300 characters of message are fine', () => create({ ...line, message: 'm'.repeat(300) }, asAccount(SAM)));
  await expectAllowed('2000 characters of stack are fine', () => create({ ...line, stack: 's'.repeat(2000) }, asAccount(SAM)));
  await expectAllowed('an offline phone', () => create({ ...line, online: false, deviceKind: 'tablet' }, asAccount(SAM)));

  await expectDenied('another venue\'s employee', () => create({ ...line, uid: BOB.uid }, asAccount(BOB)));
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await expectDenied('a client ordering account', () => create({ ...line, uid: CLIENT_A.uid }, asAccount(CLIENT_A)));
  await expectDenied('an account with no access', () => create({ ...line, uid: NOBODY.uid }, asAccount(NOBODY)));
  await expectDenied('signed out', () => create(line, noAuth()));

  await expectDenied('a line signed with somebody else’s uid', () => create({ ...line, uid: MAYA.uid }, asAccount(SAM)));
  await expectDenied('a line with no message', () => { const { message, ...rest } = line; return create(rest, asAccount(SAM)); });
  await expectDenied('an empty message', () => create({ ...line, message: '' }, asAccount(SAM)));
  await expectDenied('a runaway message', () => create({ ...line, message: 'm'.repeat(301) }, asAccount(SAM)));
  await expectDenied('a message that is not text', () => create({ ...line, message: 12 }, asAccount(SAM)));
  await expectDenied('a runaway stack', () => create({ ...line, stack: 's'.repeat(2001) }, asAccount(SAM)));
  await expectDenied('a source nobody listed', () => create({ ...line, source: 'log' }, asAccount(SAM)));
  await expectDenied('a kind nobody listed', () => create({ ...line, deviceKind: 'fridge' }, asAccount(SAM)));
  await expectDenied('a device id of the wrong shape', () => create({ ...line, deviceId: 'my-phone' }, asAccount(SAM)));
  await expectDenied('online must be a yes or a no', () => create({ ...line, online: 'yes' }, asAccount(SAM)));
  await expectDenied('a runaway screen name', () => create({ ...line, screen: 's'.repeat(61) }, asAccount(SAM)));
  await expectDenied('a runaway version', () => create({ ...line, appVersion: 'x'.repeat(13) }, asAccount(SAM)));
  await expectDenied('a runaway code', () => create({ ...line, code: 'c'.repeat(61) }, asAccount(SAM)));
  await expectDenied('a date from the phone\'s clock', () => create(line, asAccount(SAM), { serverTime: false, at: '2026-10-09T10:00:00Z' }));
  await expectDenied('stamped for another venue', () => create({ ...line, bakery: 'trattoria-x' }, asAccount(SAM)));
  await expectDenied('a hand-picked id the owner\'s script could not list or delete',
    () => create(line, asAccount(SAM), { id: 'my_error-1' }));
  await expectDenied('a stray field nobody validated', () => create({ ...line, name: 'Sam' }, asAccount(SAM)));
  await expectDenied('a code that is a number', () => create({ ...line, code: 404 }, asAccount(SAM)));
  await expectDenied('a stack that is a number', () => create({ ...line, stack: 12 }, asAccount(SAM)));
  await expectDenied('a screen that is a number', () => create({ ...line, screen: 7 }, asAccount(SAM)));
  await expectDenied('a line with no uid', () => { const { uid, ...rest } = line; return create(rest, asAccount(SAM)); });
  await expectDenied('a line with no bakery stamp', () => { const { bakery, ...rest } = line; return create(rest, asAccount(SAM)); });
  await expectDenied('a line with no source', () => { const { source, ...rest } = line; return create(rest, asAccount(SAM)); });

  // ⚠️ NOBODY READS, EDITS OR DELETES ONE FROM A PHONE — not even its author or the owner.
  await seedDoc(`${L}/errors/E1`, { ...line, createdAt: '2026-10-09T10:00:00Z' });
  await expectDenied('the author cannot read their own line', () => fetch(`${FS}/${L}/errors/E1`, { headers: asAccount(SAM) }));
  await expectDenied('the owner cannot read one either', () => fetch(`${FS}/${L}/errors/E1`, { headers: asAccount(ALICE) }));
  await expectDenied('…nor list them', () => fetch(`${FS}/${L}/errors`, { headers: asAccount(ALICE) }));
  await expectDenied('a line cannot be rewritten', () => mergeWrite(`${L}/errors/E1`, { message: 'changed' }, asAccount(SAM)));
  await expectDenied('a line cannot be deleted from a phone', () => deleteWrite(`${L}/errors/E1`, asAccount(ALICE)));
}


// ── The usage record (js/usage.js) ───────────────────────────────────────────
// One line per person per device per day, sent whole now and then: any member, a closed shape,
// the id <deviceId>_<YYYYMMDD>_<uid> proves whose it is, updatedAt is the server's clock and the
// maps are bounded. Nobody reads, lists or deletes one from a phone.
async function usageStats() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const DEV = 'Dev1ce2Id3Abc4Def5Gh';
  const DAY = '20261009';
  const idFor = (uid, device = DEV, day = DAY) => `${device}_${day}_${uid}`;
  const line = (uid, over = {}) => ({
    bakery: 'main', uid, deviceId: DEV, dayKey: DAY, kind: 'phone', appVersion: '649',
    screens: { index: 2, orders: 3, 'orders:supplier': 1 },
    seconds: { orders: 300 },
    taps: { orders: 12 },
    routes: { 'index>orders': 2, 'orders>orders:supplier': 1 },
    actions: { 'order-sent': 1 },
    loads: { orders: 2 },
    loadMs: { orders: 1800 },
    firstMinute: 480, lastMinute: 1020, offlineSeconds: 30,
    ...over,
  });
  const manyKeys = (n, prefix = 'k') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}${i}`, 1]));
  // setDoc(…, { …, updatedAt: serverTimestamp() }) — a whole-document write with a REQUEST_TIME transform.
  const save = (id, data, headers, { serverTime = true, at = null } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers,
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${L}/usage/${id}`,
          fields: { ...toFields(data), ...(at ? { updatedAt: { timestampValue: at } } : {}) },
        },
        ...(serverTime ? { updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] } : {}),
      }] }),
    });

  await expectAllowed('an employee\'s phone sends the day', () => save(idFor(SAM.uid), line(SAM.uid), asAccount(SAM)));
  await expectAllowed('…and again later the same day (a whole update)', () => save(idFor(SAM.uid), line(SAM.uid, { taps: { orders: 40 } }), asAccount(SAM)));
  await expectAllowed('…so does the manager', () => save(idFor(MAYA.uid), line(MAYA.uid), asAccount(MAYA)));
  await expectAllowed('…and the owner', () => save(idFor(ALICE.uid), line(ALICE.uid), asAccount(ALICE)));
  await expectAllowed('the bare minimum', () => save(idFor(SAM.uid, 'Pc0000000000000000Ab'), { bakery: 'main', uid: SAM.uid, deviceId: 'Pc0000000000000000Ab', dayKey: DAY }, asAccount(SAM)));
  await expectAllowed('a version that could not be read', () => save(idFor(SAM.uid, 'Dev2ce2Id3Abc4Def5Gh'), line(SAM.uid, { deviceId: 'Dev2ce2Id3Abc4Def5Gh', appVersion: null }), asAccount(SAM)));
  await expectAllowed('empty maps and no minutes', () => {
    const { firstMinute, lastMinute, ...rest } = line(SAM.uid, {
      deviceId: 'Dev3ce2Id3Abc4Def5Gh', screens: {}, seconds: {}, taps: {}, routes: {}, actions: {}, loads: {}, loadMs: {},
    });
    return save(idFor(SAM.uid, 'Dev3ce2Id3Abc4Def5Gh'), rest, asAccount(SAM));
  });
  await expectAllowed('300 routes are the most', () => save(idFor(SAM.uid, 'Dev4ce2Id3Abc4Def5Gh'), line(SAM.uid, { deviceId: 'Dev4ce2Id3Abc4Def5Gh', routes: manyKeys(300) }), asAccount(SAM)));
  await expectAllowed('80 screens, 40 actions and 20 loads are the most', () => save(idFor(SAM.uid, 'Dev5ce2Id3Abc4Def5Gh'), line(SAM.uid, {
    deviceId: 'Dev5ce2Id3Abc4Def5Gh', screens: manyKeys(80), seconds: manyKeys(80), taps: manyKeys(80),
    actions: manyKeys(40), loads: manyKeys(20), loadMs: manyKeys(20),
  }), asAccount(SAM)));
  await expectAllowed('the last minute of the day and a full day offline', () => save(idFor(SAM.uid, 'Dev6ce2Id3Abc4Def5Gh'), line(SAM.uid, {
    deviceId: 'Dev6ce2Id3Abc4Def5Gh', firstMinute: 0, lastMinute: 1439, offlineSeconds: 86400,
  }), asAccount(SAM)));
  await expectAllowed('a tablet shared by a second person, same device and day', () => save(idFor(MAYA.uid), line(MAYA.uid, { kind: 'tablet' }), asAccount(MAYA)));
  await expectAllowed('the active seconds of each hour', () => save(idFor(SAM.uid), line(SAM.uid, { hours: { '07': 1800, '08': 3600, 13: 45 } }), asAccount(SAM)));
  await expectAllowed('all 24 hours, and an empty hours map', () => save(idFor(SAM.uid, 'Dev8ce2Id3Abc4Def5Gh'), line(SAM.uid, {
    deviceId: 'Dev8ce2Id3Abc4Def5Gh', hours: Object.fromEntries(Array.from({ length: 24 }, (_, h) => [String(h).padStart(2, '0'), 60])),
  }), asAccount(SAM)).then(r => (r.ok ? save(idFor(SAM.uid, 'Dev8ce2Id3Abc4Def5Gh'), line(SAM.uid, { deviceId: 'Dev8ce2Id3Abc4Def5Gh', hours: {} }), asAccount(SAM)) : r)));
  await expectAllowed('a line from an older release, with no hours, still goes', () => save(idFor(SAM.uid), line(SAM.uid), asAccount(SAM)));

  await expectDenied('an id that names another uid', () => save(idFor(MAYA.uid, 'Dev7ce2Id3Abc4Def5Gh'), line(SAM.uid, { deviceId: 'Dev7ce2Id3Abc4Def5Gh' }), asAccount(SAM)));
  await expectDenied('a line signed with somebody else’s uid (and their id)', () => save(idFor(MAYA.uid, 'Dev7ce2Id3Abc4Def5Gh'), line(MAYA.uid, { deviceId: 'Dev7ce2Id3Abc4Def5Gh' }), asAccount(SAM)));
  await expectDenied('a day key that does not match the id', () => save(idFor(SAM.uid), line(SAM.uid, { dayKey: '20261010' }), asAccount(SAM)));
  await expectDenied('a device id that does not match the id', () => save(idFor(SAM.uid), line(SAM.uid, { deviceId: 'Dev9ce2Id3Abc4Def5Gh' }), asAccount(SAM)));
  await expectDenied('a hand-picked id', () => save('my-phone', line(SAM.uid), asAccount(SAM)));
  await expectDenied('a device id of the wrong shape', () => save(idFor(SAM.uid, 'my-phone'), line(SAM.uid, { deviceId: 'my-phone' }), asAccount(SAM)));
  await expectDenied('a day key of the wrong shape', () => save(idFor(SAM.uid, DEV, '2026-10-09'), line(SAM.uid, { dayKey: '2026-10-09' }), asAccount(SAM)));
  await expectDenied('a date from the phone\'s clock', () => save(idFor(SAM.uid), line(SAM.uid), asAccount(SAM), { serverTime: false, at: '2026-10-09T10:00:00Z' }));
  await expectDenied('a line with no clock at all', () => save(idFor(SAM.uid), line(SAM.uid), asAccount(SAM), { serverTime: false }));
  await expectDenied('301 routes', () => save(idFor(SAM.uid), line(SAM.uid, { routes: manyKeys(301) }), asAccount(SAM)));
  await expectDenied('81 screens', () => save(idFor(SAM.uid), line(SAM.uid, { screens: manyKeys(81) }), asAccount(SAM)));
  await expectDenied('81 seconds entries', () => save(idFor(SAM.uid), line(SAM.uid, { seconds: manyKeys(81) }), asAccount(SAM)));
  await expectDenied('81 tap entries', () => save(idFor(SAM.uid), line(SAM.uid, { taps: manyKeys(81) }), asAccount(SAM)));
  await expectDenied('41 actions', () => save(idFor(SAM.uid), line(SAM.uid, { actions: manyKeys(41) }), asAccount(SAM)));
  await expectDenied('21 loads', () => save(idFor(SAM.uid), line(SAM.uid, { loads: manyKeys(21) }), asAccount(SAM)));
  await expectDenied('21 load times', () => save(idFor(SAM.uid), line(SAM.uid, { loadMs: manyKeys(21) }), asAccount(SAM)));
  await expectDenied('a map that is a list', () => save(idFor(SAM.uid), line(SAM.uid, { routes: ['a>b'] }), asAccount(SAM)));
  await expectDenied('an hour that does not exist', () => save(idFor(SAM.uid), line(SAM.uid, { hours: { 24: 60 } }), asAccount(SAM)));
  await expectDenied('an hour written as one digit', () => save(idFor(SAM.uid), line(SAM.uid, { hours: { 7: 60 } }), asAccount(SAM)));
  await expectDenied('something else hidden in the hours', () => save(idFor(SAM.uid), line(SAM.uid, { hours: { '08': 60, note: 1 } }), asAccount(SAM)));
  await expectDenied('hours that are a list', () => save(idFor(SAM.uid), line(SAM.uid, { hours: [60, 60] }), asAccount(SAM)));
  await expectDenied('a minute that is not whole', () => save(idFor(SAM.uid), line(SAM.uid, { firstMinute: 90.5 }), asAccount(SAM)));
  await expectDenied('minute 1440', () => save(idFor(SAM.uid), line(SAM.uid, { lastMinute: 1440 }), asAccount(SAM)));
  await expectDenied('a negative minute', () => save(idFor(SAM.uid), line(SAM.uid, { firstMinute: -1 }), asAccount(SAM)));
  await expectDenied('more than a day offline', () => save(idFor(SAM.uid), line(SAM.uid, { offlineSeconds: 86401 }), asAccount(SAM)));
  await expectDenied('offline time that is not whole', () => save(idFor(SAM.uid), line(SAM.uid, { offlineSeconds: 1.5 }), asAccount(SAM)));
  await expectDenied('a kind nobody listed', () => save(idFor(SAM.uid), line(SAM.uid, { kind: 'fridge' }), asAccount(SAM)));
  await expectDenied('a runaway version', () => save(idFor(SAM.uid), line(SAM.uid, { appVersion: 'x'.repeat(13) }), asAccount(SAM)));
  await expectDenied('a name cannot ride along', () => save(idFor(SAM.uid), line(SAM.uid, { name: 'Sam' }), asAccount(SAM)));
  await expectDenied('stamped for another venue', () => save(idFor(SAM.uid), line(SAM.uid, { bakery: 'trattoria-x' }), asAccount(SAM)));
  await expectDenied('a line with no uid', () => { const { uid, ...rest } = line(SAM.uid); return save(idFor(SAM.uid), rest, asAccount(SAM)); });
  await expectDenied('a line with no day key', () => { const { dayKey, ...rest } = line(SAM.uid); return save(idFor(SAM.uid), rest, asAccount(SAM)); });
  await expectDenied('another venue\'s employee', () => save(idFor(BOB.uid), line(BOB.uid), asAccount(BOB)));
  await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
    { bakery: 'main', clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
  await expectDenied('a client ordering account', () => save(idFor(CLIENT_A.uid), line(CLIENT_A.uid), asAccount(CLIENT_A)));
  await expectDenied('an account with no access', () => save(idFor(NOBODY.uid), line(NOBODY.uid), asAccount(NOBODY)));
  await expectDenied('signed out', () => save(idFor(SAM.uid), line(SAM.uid), noAuth()));

  // ⚠️ NOBODY READS, LISTS OR DELETES ONE FROM A PHONE — not even its author or the owner.
  await expectDenied('the author cannot read their own line', () => fetch(`${FS}/${L}/usage/${idFor(SAM.uid)}`, { headers: asAccount(SAM) }));
  await expectDenied('the owner cannot read one either', () => fetch(`${FS}/${L}/usage/${idFor(SAM.uid)}`, { headers: asAccount(ALICE) }));
  await expectDenied('…nor list them', () => fetch(`${FS}/${L}/usage`, { headers: asAccount(ALICE) }));
  await expectDenied('a line cannot be deleted from a phone', () => deleteWrite(`${L}/usage/${idFor(SAM.uid)}`, asAccount(ALICE)));
}


// ── The monthly stocktake ────────────────────────────────────────────────────
// A new collection on an OLD gate: it rides on 'foodcost', so the interesting
// checks are the two the shortcut has to survive — an ordinary employee is
// refused (it is money), and a venue that does not use Food Cost has no stocktake
// either. Everything else is the shape of the month document itself.
async function stocktake() {
  await wipe();
  await seedAccess();

  const L = 'locations/main';
  const M = `${L}/inventory`;
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const month = (over = {}) => ({
    bakery: 'main', month: '2026-09',
    opening: { flour: 3 }, purchased: { flour: 12 }, closing: { flour: 4 },
    packKg: { flour: 25 }, names: {}, unitPrice: {},
    closedAt: '', createdAt: '2026-09-01T08:00:00.000Z',
    updatedAt: '2026-09-30T18:00:00.000Z', ...over,
  });

  // ── The writes the app actually makes ──
  await expectAllowed('the owner opens a month', () => wholeWrite(`${M}/2026-09`, month()));
  await expectAllowed('the manager runs the place, so she counts too',
    () => wholeWrite(`${M}/2026-10`, month({ month: '2026-10' }), asAccount(MAYA)));
  // The real shape of typing a number: a MERGE of one map, never the whole
  // document, so two phones counting at once cannot undo each other.
  await expectAllowed('one count is a merge of one map', () =>
    mergeWrite(`${M}/2026-09`, {
      bakery: 'main', month: '2026-09', closing: { flour: 5 },
      updatedAt: '2026-09-30T18:05:00.000Z',
    }));
  // ⚠️ AND THE SHAPE OF EMPTYING A BOX, which a merge cannot express as a value:
  // the path goes in the mask and not in the body. Without this the number would
  // stay in the database and the row would come back counted.
  await expectAllowed('emptying a count box deletes the entry', () =>
    clearWrite(`${M}/2026-09`, { bakery: 'main', month: '2026-09' }, ['closing.flour']));
  await expectAllowed('a month is closed by stamping it',
    () => mergeWrite(`${M}/2026-09`, { bakery: 'main', month: '2026-09', closedAt: '2026-10-01T09:00:00.000Z' }));
  // ⚠️ AN EMPTY closedAt IS A REAL VALUE — it is how a month closed by mistake is
  // reopened. A rule that demanded a non-empty string would make that impossible.
  await expectAllowed('…and reopened by emptying the stamp',
    () => mergeWrite(`${M}/2026-09`, { bakery: 'main', month: '2026-09', closedAt: '' }));
  await expectAllowed('a month with nothing counted yet is still a month',
    () => wholeWrite(`${M}/2026-08`, { bakery: 'main', month: '2026-08' }));

  // ── The id, and the field that must agree with it ──
  await expectDenied('a document id that is not a month',
    () => wholeWrite(`${M}/september`, month({ month: 'september' })));
  await expectDenied('a thirteenth month',
    () => wholeWrite(`${M}/2026-13`, month({ month: '2026-13' })));
  await expectDenied('a month written without its leading zero',
    () => wholeWrite(`${M}/2026-9`, month({ month: '2026-9' })));
  await expectDenied('a whole date where a month belongs',
    () => wholeWrite(`${M}/2026-09-30`, month({ month: '2026-09-30' })));
  await expectDenied('a month whose field disagrees with its own id',
    () => wholeWrite(`${M}/2026-09`, month({ month: '2026-08' })));
  await expectDenied('a month with no month field at all',
    () => wholeWrite(`${M}/2026-07`, { bakery: 'main', closing: { flour: 1 } }));

  // ── The shape of the document ──
  await expectDenied('a field nobody validated',
    () => wholeWrite(`${M}/2026-09`, month({ notes: 'counted with Gigi' })));
  await expectDenied('a count map that is not a map',
    () => wholeWrite(`${M}/2026-09`, month({ closing: 'four sacks' })));
  await expectDenied('a list of counts instead of a map',
    () => wholeWrite(`${M}/2026-09`, month({ opening: [1, 2, 3] })));
  await expectDenied('a closing stamp that is not text',
    () => wholeWrite(`${M}/2026-09`, month({ closedAt: true })));
  await expectDenied('a month stamped for another venue',
    () => wholeWrite(`${M}/2026-09`, month({ bakery: 'trattoria-x' })));

  // ── Who may see it ──
  // ⚠️ THE CHECK THE WHOLE SHORTCUT RESTS ON. The stocktake says what the business
  // consumed and what it cost; an ordinary employee is refused here exactly as
  // they are refused Food Cost, and this is what proves the shared gate holds.
  await expectDenied('an ordinary employee cannot read the stocktake',
    readAs(SAM, `${M}/2026-09`));
  await expectDenied('…nor write one',
    () => mergeWrite(`${M}/2026-09`, { bakery: 'main', month: '2026-09', closing: { flour: 9 } }, asAccount(SAM)));
  await expectDenied('a signed-out stranger reads nothing',
    () => fetch(`${FS}/${M}/2026-09`, { headers: noAuth() }));
  await expectDenied('a venue without Food Cost has no stocktake either',
    readAs(BOB, 'locations/trattoria-x/inventory/2026-09'));
  await expectDenied('…and cannot write one', () =>
    wholeWrite('locations/trattoria-x/inventory/2026-09',
      { bakery: 'trattoria-x', month: '2026-09' }, asAccount(BOB)));
  await expectDenied('reading another location\'s stocktake',
    readAs(ALICE, 'locations/trattoria-x/inventory/2026-09'));

  // ── Nobody deletes a month ──
  // The next month's opening figures were copied out of this one, so removing it
  // would take away the only record of where they came from. A month closed by
  // mistake is reopened, never deleted.
  await expectDenied('the owner cannot delete a month', () => deleteWrite(`${M}/2026-09`));
  await expectDenied('nor can the manager', () => deleteWrite(`${M}/2026-09`, asAccount(MAYA)));

  // The stocktake counts Orders' ingredients and prices them from Food Cost's
  // prices, so both have to stay readable from here.
  await seedDoc(`${L}/ingredients/flour`, { bakery: 'main', name: 'Farina 00', active: true });
  await seedDoc(`${L}/ingredient-prices/flour`, { bakery: 'main', priceUnit: 'kg', pricePerUnit: 0.72 });
  await expectAllowed('the stocktake may read the ingredients it counts',
    readAs(ALICE, `${L}/ingredients/flour`));
  await expectAllowed('…and the prices it values them at',
    readAs(ALICE, `${L}/ingredient-prices/flour`));
}

// ── The money cards a venue may SHOW its employees (13 Sep 2026) ─────────────
// Federico: every Home card is decided from the app, Food cost and the Stocktake
// included. Shown Food cost is the whole screen; a shown Stocktake is COUNTS ONLY —
// open, unpriced months, the three count maps, nothing that is money and nothing that
// closes a month. Nothing shown is exactly the world the stocktake() and roles()
// scenarios above already prove.
async function staffCards() {
  await wipe();
  await seedAccess();

  const L = 'locations/main';
  const M = `${L}/inventory`;
  const stamp = { bakery: 'main' };
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const showMain = shown => seedDoc(L, { name: 'The Italian Club Bakery', staffShownCards: shown });

  await seedDoc(`${L}/products/P1`, { ...stamp, name: 'P1' });
  await seedDoc(`${L}/products/P1/snapshots/S1`, { ...stamp, recordedAt: '2026-09-01' });
  await seedDoc(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 0.72 });
  await seedDoc(`${L}/ingredients/flour/prices/H1`,
    { ...stamp, recordedAt: '2026-09-01', priceUnit: 'kg', pricePerUnit: 0.72 });
  await seedDoc(`${M}/2026-09`, { ...stamp, month: '2026-09', closing: { flour: 2 }, packKg: { flour: 25 }, closedAt: '' });
  await seedDoc(`${M}/2026-08`,
    { ...stamp, month: '2026-08', closing: { flour: 3 }, unitPrice: { flour: 18 }, closedAt: '2026-09-01T09:00:00.000Z' });
  // Closed by mistake and reopened: open again, but still carrying what a sack cost.
  await seedDoc(`${M}/2026-07`, { ...stamp, month: '2026-07', closing: { flour: 1 }, unitPrice: { flour: 17 }, closedAt: '' });

  // ── Only Food cost shown ──
  await showMain({ foodcost: true });
  await expectAllowed('a shown employee reads a Food Cost product', readAs(SAM, `${L}/products/P1`));
  await expectAllowed('…and its margin history', readAs(SAM, `${L}/products/P1/snapshots/S1`));
  await expectAllowed('…and what an ingredient costs', readAs(SAM, `${L}/ingredient-prices/flour`));
  await expectAllowed('…and the price history', readAs(SAM, `${L}/ingredients/flour/prices/H1`));
  await expectAllowed('…and writes a product', () =>
    mergeWrite(`${L}/products/P2`, { ...stamp, name: 'P2' }, asAccount(SAM)));
  // ⚠️⚠️ BUT NOT WHAT AN HOUR OF WORK COSTS (13 Sep 2026). Federico: the hourly labour cost
  // is for whoever runs the place, even where employees are shown the rest of Food cost.
  await seedDoc(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 14.5, updatedAt: '2026-09-13' });
  await expectDenied('⚠️⚠️ a shown employee still cannot read the hourly labour cost', readAs(SAM, `${L}/foodcost-settings/main`));
  await expectDenied('…nor change it', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 1 }, asAccount(SAM)));
  await expectAllowed('the manager reads it', readAs(MAYA, `${L}/foodcost-settings/main`));
  await expectAllowed('…and sets it', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 15, updatedAt: '2026-09-14' }, asAccount(MAYA)));
  await expectAllowed('…or clears it', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: null }, asAccount(MAYA)));
  await expectDenied('a rate of zero', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 0 }, asAccount(MAYA)));
  await expectDenied('a rate sent as text', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: '15' }, asAccount(MAYA)));
  await expectDenied('an unknown key in the settings', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, wages: 1 }, asAccount(MAYA)));
  await expectDenied('a second settings document', () =>
    mergeWrite(`${L}/foodcost-settings/other`, { ...stamp, labourCostPerHour: 15 }, asAccount(MAYA)));
  await expectDenied('deleting the settings', () => deleteWrite(`${L}/foodcost-settings/main`, asAccount(MAYA)));

  // ── Food cost targets, one per category (12 Dec 2026): foodcost-targets/main = { bakery, targets, updatedAt } ──
  const TG = `${L}/foodcost-targets`;
  const targets = (over = {}) => ({ ...stamp, targets: { 'c:biscotti': 30, cakes: 35, none: 30 }, updatedAt: '2026-12-12', ...over });
  await expectAllowed('the manager sets the food cost targets', () => wholeWrite(`${TG}/main`, targets(), asAccount(MAYA)));
  await expectAllowed('…changes them', () => wholeWrite(`${TG}/main`, targets({ targets: { 'c:pane': 25 } }), asAccount(MAYA)));
  await expectAllowed('…and empties them', () => wholeWrite(`${TG}/main`, targets({ targets: {} }), asAccount(MAYA)));
  await expectAllowed('a shown employee reads the targets (the cards follow them)', readAs(SAM, `${TG}/main`));
  await expectDenied('⚠️ …but cannot change them', () => wholeWrite(`${TG}/main`, targets(), asAccount(SAM)));
  await expectDenied('a signed-out device reads no target', () => fetch(`${FS}/${TG}/main`, { headers: noAuth() }));
  await expectDenied('…and sets none', () => wholeWrite(`${TG}/main`, targets(), noAuth()));
  await expectDenied('targets sent as text', () => wholeWrite(`${TG}/main`, targets({ targets: '30' }), asAccount(MAYA)));
  await expectDenied('no targets at all', () =>
    wholeWrite(`${TG}/main`, { ...stamp, updatedAt: '2026-12-12' }, asAccount(MAYA)));
  await expectAllowed('exactly 200 targets', () =>
    wholeWrite(`${TG}/main`, targets({ targets: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`c:${i}`, 30])) }), asAccount(MAYA)));
  await expectDenied('201 targets', () =>
    wholeWrite(`${TG}/main`, targets({ targets: Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`c:${i}`, 30])) }), asAccount(MAYA)));
  await expectDenied('an unknown key beside the targets', () => wholeWrite(`${TG}/main`, targets({ rate: 1 }), asAccount(MAYA)));
  await expectDenied('targets stamped for another location', () =>
    wholeWrite(`${TG}/main`, targets({ bakery: 'trattoria-x' }), asAccount(MAYA)));
  await expectDenied('a second targets document', () => wholeWrite(`${TG}/other`, targets(), asAccount(MAYA)));
  await expectDenied('…nor is one read', readAs(MAYA, `${TG}/other`));
  await expectDenied('deleting the targets', () => deleteWrite(`${TG}/main`, asAccount(MAYA)));
  // A card handed back to its category: one field of it, nothing else (the app's clearProductTarget).
  await seedDoc(`${L}/products/OWNT`, { ...stamp, name: 'Own target', foodCostTarget: 38, model: 4, kind: 'finished', categoryId: null });
  await expectAllowed('a card lets go of its own target', () =>
    mergeWrite(`${L}/products/OWNT`, { ...stamp, foodCostTarget: null }, asAccount(MAYA)));
  await expectAllowed('one target alone, merged beside the others', () =>
    mergeWrite(`${TG}/main`, { ...stamp, targets: { 'c:pane': 26 }, updatedAt: '2026-12-13' }, asAccount(MAYA)));
  await expectAllowed('…and records a margin snapshot', () =>
    createWrite(`${L}/products/P1/snapshots`, {
      ...stamp, recordedAt: '2026-09-13', unitCost: 1.2, foodCostPct: 30, sellingPrice: 4,
      vatRate: 10, sellingMode: 'piece', frozenPrices: { flour: 0.72 },
    }, asAccount(SAM)));
  await expectDenied('⚠️ but deleting a product stays with whoever runs the place',
    () => deleteWrite(`${L}/products/P1`, asAccount(SAM)));
  // A Food cost category: an employee shown the card may name one, but taking it off
  // everybody's list is the managers' only, like deleting a card (decided at review).
  await expectAllowed('…makes a Food cost category',
    () => wholeWrite(`${L}/foodcost-categories/K1`, { ...stamp, name: 'Torte', rank: 1 }, asAccount(SAM)));
  await expectDenied('⚠️ but deleting a category stays with whoever runs the place',
    () => deleteWrite(`${L}/foodcost-categories/K1`, asAccount(SAM)));
  await expectAllowed('…and the owner removes it',
    () => deleteWrite(`${L}/foodcost-categories/K1`));
  // Cakes (20 Nov 2026): shown to exactly whoever is shown Food cost; deleting a cake and setting the
  // reference grams stay with whoever runs the place.
  const cakeDoc = {
    ...stamp, name: 'Torta', diameterCm: 24, tiers: 1, discs: 3, slices: 12, lines: [], packaging: [],
    model: 1, updatedAt: '2026-11-20',
  };
  const refGrams = { diameterCm: 22, discs: 3, discHeightCm: 3, baseG: 300, soakG: 90, fillingG: 280, coatingG: 450, decorationG: 200 };
  await expectAllowed('…saves a cake', () => wholeWrite(`${L}/cakes/C1`, cakeDoc, asAccount(SAM)));
  // «Salva a listino» as the shown employee sends it: the cake, its model-4 product and the margin snapshot in ONE commit.
  const docName = path => `projects/${PROJECT}/databases/(default)/documents/${path}`;
  await expectAllowed('…and «Salva a listino» whole: cake + product + snapshot in one batch', () =>
    fetch(`${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers: asAccount(SAM),
      body: JSON.stringify({ writes: [
        { update: { name: docName(`${L}/cakes/C2`), fields: toFields(cakeDoc) } },
        { update: { name: docName(`${L}/products/cake-C2`), fields: toFields({
          ...stamp, name: 'Torta', components: [{ kind: 'semi', productId: 'P1', qtyKg: 0.4 }], packaging: [],
          sellingMode: 'piece', piecesPerBatch: 1, sellingPrice: 40, vatRate: 10, foodCostTarget: 30,
          model: 4, kind: 'finished', categoryId: null,
        }) } },
        { update: { name: docName(`${L}/products/cake-C2/snapshots/S1`), fields: toFields({
          ...stamp, recordedAt: '2026-11-21', unitCost: 12, foodCostPct: 33, sellingPrice: 40,
          vatRate: 10, sellingMode: 'piece', frozenPrices: { flour: 0.72 },
        }) } },
      ] }),
    }));
  await expectAllowed('…and reads it', readAs(SAM, `${L}/cakes/C1`));
  await expectDenied('⚠️ but deleting a cake stays with whoever runs the place',
    () => deleteWrite(`${L}/cakes/C1`, asAccount(SAM)));
  await expectAllowed('the manager sets the reference grams',
    () => wholeWrite(`${L}/cake-settings/reference`, { ...stamp, grams: refGrams, updatedAt: '2026-11-20' }, asAccount(MAYA)));
  await expectAllowed('…the shown employee reads them', readAs(SAM, `${L}/cake-settings/reference`));
  await expectDenied('⚠️ …but does not change them',
    () => wholeWrite(`${L}/cake-settings/reference`, { ...stamp, grams: { ...refGrams, baseG: 1 }, updatedAt: '2026-11-20' }, asAccount(SAM)));
  await expectDenied('⚠️ …nor the table per diameter', () => wholeWrite(`${L}/cake-settings/reference`, {
    ...stamp, grams: refGrams, updatedAt: '2026-11-22',
    rows: [{ diameterCm: 22, baseG: 1, soakG: 1, fillingG: 1, coatingG: 1, decorationG: 1 }],
  }, asAccount(SAM)));
  await expectAllowed('the manager sets the table per diameter', () => wholeWrite(`${L}/cake-settings/reference`, {
    ...stamp, grams: refGrams, updatedAt: '2026-11-22',
    rows: [{ diameterCm: 22, baseG: 1, soakG: 1, fillingG: 1, coatingG: 1, decorationG: null }],
  }, asAccount(MAYA)));
  await expectAllowed('…a cake lets go of its own target (written with its card)', () =>
    mergeWrite(`${L}/cakes/C1`, { ...stamp, foodCostTarget: null }, asAccount(MAYA)));
  await expectAllowed('the manager deletes a cake', () => deleteWrite(`${L}/cakes/C1`, asAccount(MAYA)));
  await expectDenied('⚠️ and a price is still written only by whoever runs the place',
    () => mergeWrite(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 9 }, asAccount(SAM)));
  await expectDenied('…nor added to the price history',
    () => createWrite(`${L}/ingredients/flour/prices`,
      { ...stamp, recordedAt: '2026-09-13', priceUnit: 'kg', pricePerUnit: 9, supplierId: '', source: 'manual' }, asAccount(SAM)));
  await expectDenied('⚠️ showing Food cost does not show the Stocktake', readAs(SAM, `${M}/2026-09`));
  // ⚠️ SINCE 13 SEP 2026 THE OVEN LOSS IS WEIGHED ON A PRODUCT'S RECIPE LINE, so an
  // employee this venue has shown Food cost to reaches the two boxes — and Save must
  // land. It is the catalogue's rule that decides, in the shape Food cost sends.
  await seedDoc(`${L}/recipes/R1`, { ...stamp, name: 'Focaccia', ingredients: [], lossPct: 12 });
  await expectAllowed('⚠️ a shown employee can save a weighing onto the recipe', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 20, rawGrams: 1000, cookedGrams: 800 }, asAccount(SAM)));
  await expectAllowed('…and a kept wrong pair, which sends only the two weights', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, rawGrams: 1000, cookedGrams: 1100 }, asAccount(SAM)));

  // ── Only the Stocktake shown: COUNTS, and no money ──
  await showMain({ inventory: true });
  await expectAllowed('a shown employee reads the open month', readAs(SAM, `${M}/2026-09`));
  check('…and a month nobody has opened yet answers «not there», not «refused»',
    (await readAs(SAM, `${M}/2026-10`)()).status === 404);
  await expectAllowed('…types a count', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closing: { flour: 5 }, updatedAt: '2026-09-30T18:00:00.000Z' }, asAccount(SAM)));
  await expectAllowed('…empties a count box', () =>
    clearWrite(`${M}/2026-09`, { ...stamp, month: '2026-09' }, ['closing.flour'], asAccount(SAM)));
  await expectAllowed('…fills in what was bought', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', purchased: { flour: 12 } }, asAccount(SAM)));
  await expectAllowed('…and opens a new month with counts in it', () =>
    wholeWrite(`${M}/2026-10`, { ...stamp, month: '2026-10', closing: { flour: 1 }, createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z' }, asAccount(SAM)));
  await expectDenied('⚠️ an employee cannot close a month', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closedAt: '2026-10-01T09:00:00.000Z' }, asAccount(SAM)));
  await expectDenied('⚠️ …nor write a frozen price', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', unitPrice: { flour: 1 } }, asAccount(SAM)));
  await expectDenied('…nor the frozen names', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', names: { flour: 'Farina' } }, asAccount(SAM)));
  await expectDenied('⚠️ …nor a pack weight, which is what turns a count into money', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', packKg: { flour: 1 } }, asAccount(SAM)));
  await expectDenied('…nor open a month that already carries a pack weight', () =>
    wholeWrite(`${M}/2026-11`, { ...stamp, month: '2026-11', packKg: { flour: 25 } }, asAccount(SAM)));
  await expectDenied('⚠️ a closed month is not an employee\'s to read', readAs(SAM, `${M}/2026-08`));
  await expectDenied('…nor to write', () =>
    mergeWrite(`${M}/2026-08`, { ...stamp, month: '2026-08', closing: { flour: 9 } }, asAccount(SAM)));
  await expectDenied('⚠️ …and nor to REOPEN', () =>
    mergeWrite(`${M}/2026-08`, { ...stamp, month: '2026-08', closedAt: '' }, asAccount(SAM)));
  await expectDenied('⚠️ a reopened month still carrying frozen prices is not theirs either', readAs(SAM, `${M}/2026-07`));
  await expectDenied('…nor writable by them', () =>
    mergeWrite(`${M}/2026-07`, { ...stamp, month: '2026-07', closing: { flour: 4 } }, asAccount(SAM)));
  await expectDenied('⚠️⚠️ counting gives no price: an ingredient\'s cost stays refused', readAs(SAM, `${L}/ingredient-prices/flour`));
  await expectDenied('…and so does Food cost', readAs(SAM, `${L}/products/P1`));

  // ⚠️⚠️ A QUERY IS NOT A READ OF ONE MONTH. Found by the code review of 819cadc: with
  // `allow read`, an employee's LIST of the collection came back with every closed month
  // and its frozen prices, while every single-month read above was refused.
  const listAs = who => () => fetch(`${FS}/${M}`, { headers: asAccount(who) });
  const queryAs = who => () => fetch(`${FS}/${L}:runQuery`, {
    method: 'POST',
    headers: { ...asAccount(who), 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'inventory' }],
      where: { fieldFilter: { field: { fieldPath: 'month' }, op: 'EQUAL', value: { stringValue: '2026-08' } } },
    } }),
  });
  await expectDenied('⚠️⚠️ an employee cannot LIST the months — that is how closed prices would leak', listAs(SAM));
  await expectDenied('⚠️⚠️ …nor query for a closed one', queryAs(SAM));
  await expectAllowed('the manager still lists them', listAs(MAYA));
  await expectAllowed('…and queries them', queryAs(MAYA));
  await expectDenied('an employee cannot open a month carrying an empty close stamp', () =>
    wholeWrite(`${M}/2026-12`, { ...stamp, month: '2026-12', closedAt: '' }, asAccount(SAM)));
  await expectDenied('…nor an empty price map', () =>
    wholeWrite(`${M}/2026-12`, { ...stamp, month: '2026-12', unitPrice: {} }, asAccount(SAM)));
  await expectDenied('…nor names', () =>
    wholeWrite(`${M}/2026-12`, { ...stamp, month: '2026-12', names: { flour: 'Farina' } }, asAccount(SAM)));
  await expectDenied('⚠️ a whole write that would drop the pack weights is refused', () =>
    wholeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closing: { flour: 1 } }, asAccount(SAM)));
  await expectAllowed('the manager still reads the closed month', readAs(MAYA, `${M}/2026-08`));
  await expectAllowed('…and still closes one', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closedAt: '2026-10-01T09:00:00.000Z' }, asAccount(MAYA)));

  // ── A value that only looks like «shown» shows nothing ──
  await showMain({ inventory: 'true', foodcost: 1 });
  await expectDenied('a string "true" does not show the Stocktake', readAs(SAM, `${M}/2026-10`));
  await expectDenied('a 1 does not show Food cost', readAs(SAM, `${L}/products/P1`));

  // ── A venue without Food cost shows neither, whatever it says ──
  await seedDoc('locations/trattoria-x', {
    name: 'Trattoria X',
    sections: { orders: true, calculator: false, catalogue: false, pastries: false, foodcost: false },
    staffShownCards: { foodcost: true, inventory: true },
  });
  await expectDenied('a venue without Food cost gives an employee no product', readAs(BOB, 'locations/trattoria-x/products/P1'));
  await expectDenied('…and no stocktake', readAs(BOB, 'locations/trattoria-x/inventory/2026-09'));
  // ⚠️ AND WITH THE CATALOGUE OFF, A RECIPE IS NOT WRITABLE — which is why a Food cost
  // product on such a venue offers no weighing boxes (canWriteRecipes in the app).
  await seedDoc('locations/trattoria-x/recipes/R1', { bakery: 'trattoria-x', name: 'Pane', ingredients: [], lossPct: 12 });
  await expectDenied('⚠️ a venue with the catalogue off refuses a weighing on its recipe', () =>
    mergeWrite('locations/trattoria-x/recipes/R1',
      { bakery: 'trattoria-x', lossPct: 20, rawGrams: 1000, cookedGrams: 800 }, asAccount(BOB)));

  // ── One venue's choice reaches nobody in another ──
  await showMain({ foodcost: true, inventory: true });
  await expectDenied('another venue\'s employee reads nothing here', readAs(BOB, `${L}/products/P1`));
  await expectDenied('…and counts nothing here', readAs(BOB, `${M}/2026-10`));
}

// ── The owner of the sales side and the owner of the kitchen (1 Nov 2026) ────
// Federico: besides the owner who sees everything, one for each side, refused by the
// database and not merely hidden. Every line below is one cell of that table. The other
// three roles must see no difference at all, so the end of this scenario asks them too.
async function partialOwners() {
  await wipe();
  await seedAccess();

  const L = 'locations/main';
  const M = `${L}/inventory`;
  const CFG = `${L}/config/calculator`;
  const stamp = { bakery: 'main' };
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const menu = { ...stamp, clientName: 'CLIENT A', updatedAt: '2026-11-01T09:00:00.000Z', products: [] };
  const grant = { ...stamp, clientId: 'c-two', clientName: 'CLIENT B', createdAt: '2026-11-01T09:00:00.000Z' };
  const inDays = offset => {
    const d = new Date(Date.now() + offset * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const TOMORROW = inDays(1);
  const ORDER = `${L}/client-orders/${TOMORROW}_c-one`;
  const order = (over = {}) => ({
    ...stamp, date: TOMORROW, clientId: 'c-one', clientName: 'CLIENT A',
    quantities: { 'p-buns': 40 }, names: { 'p-buns': 'Buns' }, note: 'half cut',
    createdAt: '2026-08-10T09:00:00.000Z', updatedAt: '2026-08-10T09:00:00.000Z', ...over,
  });
  const usedInADough = { appliedAt: '2026-08-10T16:00:00.000Z', appliedFor: '2026-08-10T09:00:00.000Z' };
  const LOG = { ...stamp, dough: 'Focaccia', versions: [] };
  const PRICE = {
    ...stamp, recordedAt: '2026-11-01T09:00:00.000Z', priceUnit: 'kg', pricePerUnit: 9, supplierId: '', source: 'manual',
  };
  const SNAP = {
    ...stamp, recordedAt: '2026-11-01T09:00:00.000Z', unitCost: 0.32, foodCostPct: 32, sellingPrice: 1.2, vatRate: 20,
    sellingMode: 'piece', frozenPrices: { FLOUR: 2 },
  };
  const DECISION = { ...stamp, decision: 'skip', label: 'DETERSIVO', updatedAt: '2026-11-01T10:00:00.000Z' };
  const change = invoiceId => ({
    ...stamp, ingredientId: 'flour', invoiceId, line: 1, priceUnit: 'kg', oldPrice: 1, newPrice: 2, pct: 100,
    oldDate: '2026-10-01', date: '2026-11-01',
  });
  const PASTRY = {
    ...stamp, date: '2026-11-03', day: 'Tuesday', items: [{ name: 'Cornetti', qty: 24 }],
    createdAt: '2026-11-03T20:00:00.000Z', updatedAt: '2026-11-03T20:00:00.000Z',
  };
  const showMain = shown => seedDoc(L, { name: 'The Italian Club Bakery', staffShownCards: shown });

  const seedWorld = async () => {
    await seedDoc(L, { name: 'The Italian Club Bakery' });
    await seedDoc(`${L}/members/${SALES.uid}`, { ...stamp, role: 'owner-sales' });
    await seedDoc(`${L}/members/${KITCHEN.uid}`, { ...stamp, role: 'owner-kitchen' });
    await seedDoc(`${L}/logs/L1`, { ...stamp, name: 'L1' });
    await seedDoc(`${L}/log/focaccia`, { ...stamp });
    await seedDoc(`${L}/daily-logs/2026-11-01`, { ...stamp, date: '2026-11-01' });
    await seedDoc(`${L}/suppliers/S1`, { ...stamp, name: 'S1' });
    await seedDoc(`${L}/ingredients/flour`, { ...stamp, name: 'Flour' });
    await seedDoc(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 0.72 });
    await seedDoc(`${L}/ingredients/flour/prices/H1`,
      { ...stamp, recordedAt: '2026-09-01', priceUnit: 'kg', pricePerUnit: 0.72 });
    await seedDoc(`${L}/price-changes/PC1`, { ...stamp });
    await seedDoc(`${L}/invoice-decisions/ID1`, { ...stamp });
    await seedDoc(`${L}/drafts/current`, { ...stamp });
    await seedDoc(`${L}/orders-history/O1`, { ...stamp });
    await seedDoc(`${L}/order-requests/OR1`, { ...stamp });
    await seedDoc(`${L}/recipes/R1`, { ...stamp, name: 'Pane', ingredients: [], lossPct: 12 });
    await seedDoc(`${L}/products/P1`, { ...stamp, name: 'P1' });
    await seedDoc(`${L}/products/P1/snapshots/SN1`, { ...stamp, recordedAt: '2026-09-01' });
    await seedDoc(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 14.5, updatedAt: '2026-09-13' });
    await seedDoc(`${L}/pastries/Monday`, { ...stamp });
    await seedDoc(`${L}/pastry-logs/2026-11-02_Monday`, { ...stamp });
    await seedDoc(`${L}/print-jobs/J1`, { ...stamp });
    await seedDoc(`${L}/config/orders`, { ...stamp, showStock: true });
    await seedDoc(`${L}/config/labels`, { ...stamp });
    await seedDoc(CFG, {
      ...stamp, configModel: 4, configRev: 1,
      clients: [{ id: 'c-one', name: 'CLIENT A', products: [] }],
      recipes: [{ id: 'r-one', name: 'Pane' }],
    });
    await seedDoc(`${L}/client-accounts/${CLIENT_A.uid}`,
      { ...stamp, clientId: 'c-one', clientName: 'CLIENT A', createdAt: '2026-08-10T09:00:00.000Z' });
    await seedDoc(`${L}/client-menus/c-one`, menu);
    await seedDoc(`${L}/client-settings/orders`, { ...stamp });
    await seedDoc(`${L}/client-orders/2026-11-02_c-one`, { ...stamp, clientId: 'c-one' });
    await seedDoc(ORDER, order());
    await seedDoc(`${M}/2026-08`,
      { ...stamp, month: '2026-08', closing: { flour: 3 }, unitPrice: { flour: 18 }, closedAt: '2026-09-01T09:00:00.000Z' });
    await seedDoc(`${M}/2026-09`, { ...stamp, month: '2026-09', closing: { flour: 2 }, closedAt: '' });
  };
  await seedWorld();

  // ── Both of them are inside the venue ──
  for (const who of [SALES, KITCHEN]) {
    await expectAllowed('a partial owner opens the location', readAs(who, L));
    await expectAllowed('…and sees who works there', readAs(who, `${L}/members/${who.uid}`));
    await expectDenied('⚠️ but writes no membership', () =>
      mergeWrite(`users/${who.uid}`, { locations: { main: 'owner' } }, asAccount(who)));
    await expectDenied('…no roster row', () =>
      mergeWrite(`${L}/members/${who.uid}`, { role: 'owner' }, asAccount(who)));
    await expectDenied('…and no venue document', () =>
      mergeWrite(L, { name: 'Mine now' }, asAccount(who)));
    await expectDenied('…and is nobody in another venue', readAs(who, 'locations/trattoria-x'));
  }

  // ── The owner of the KITCHEN: everything that is making things ──
  for (const path of [`${L}/logs/L1`, `${L}/log/focaccia`, `${L}/daily-logs/2026-11-01`, `${L}/drafts/current`,
    `${L}/orders-history/O1`, `${L}/order-requests/OR1`, `${L}/pastries/Monday`, `${L}/pastry-logs/2026-11-02_Monday`,
    `${L}/print-jobs/J1`, `${L}/recipes/R1`, `${L}/suppliers/S1`, `${L}/ingredients/flour`, `${L}/config/orders`,
    `${L}/config/labels`, CFG]) {
    await expectAllowed(`the kitchen reads ${path}`, readAs(KITCHEN, path));
  }
  await expectAllowed('the kitchen saves a production log', () =>
    wholeWrite(`${L}/logs/L2`, LOG, asAccount(KITCHEN)));
  await expectAllowed('…saves a recipe', () =>
    wholeWrite(`${L}/recipes/R9`, { ...stamp, name: 'Focaccia', ingredients: [] }, asAccount(KITCHEN)));
  await expectAllowed('…changes an ingredient', () =>
    mergeWrite(`${L}/ingredients/flour`, { ...stamp, shortName: 'Farina' }, asAccount(KITCHEN)));
  await expectAllowed('…changes a supplier', () =>
    mergeWrite(`${L}/suppliers/S1`, { ...stamp, active: false }, asAccount(KITCHEN)));
  await expectAllowed('…records the pastries of a day', () =>
    wholeWrite(`${L}/pastry-logs/2026-11-03_Tuesday`, PASTRY, asAccount(KITCHEN)));
  await expectAllowed('the kitchen deletes a supplier, as whoever runs that side', () =>
    deleteWrite(`${L}/suppliers/S1`, asAccount(KITCHEN)));
  await expectAllowed('…deletes a recipe', () => deleteWrite(`${L}/recipes/R1`, asAccount(KITCHEN)));
  await expectAllowed('…deletes a production log', () => deleteWrite(`${L}/logs/L1`, asAccount(KITCHEN)));
  await expectAllowed('…changes how orders leave', () =>
    mergeWrite(`${L}/config/orders`, { ...stamp, showStock: false }, asAccount(KITCHEN)));
  await expectAllowed('…saves the Calculator whole, recipes and clients together', () =>
    mergeWrite(CFG, { ...stamp, configModel: 4, recipes: [], clients: [{ id: 'c-one', name: 'CLIENT A', products: [] }] }, asAccount(KITCHEN)));

  // ── …the purchase prices, because the kitchen buys ──
  await expectAllowed('the kitchen reads what an ingredient costs', readAs(KITCHEN, `${L}/ingredient-prices/flour`));
  await expectAllowed('…the price history', readAs(KITCHEN, `${L}/ingredients/flour/prices/H1`));
  await expectAllowed('…the price changes', readAs(KITCHEN, `${L}/price-changes/PC1`));
  await expectAllowed('…the invoice decisions', readAs(KITCHEN, `${L}/invoice-decisions/ID1`));
  await expectAllowed('…writes a purchase price', () =>
    mergeWrite(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 0.8 }, asAccount(KITCHEN)));
  await expectAllowed('…adds to the history', () =>
    createWrite(`${L}/ingredients/flour/prices`, PRICE, asAccount(KITCHEN)));
  await expectAllowed('…records a price change', () =>
    wholeWrite(`${L}/price-changes/inv-1-1-flour`, change('1'), asAccount(KITCHEN)));
  await expectAllowed('…remembers an invoice decision', () =>
    mergeWrite(`${L}/invoice-decisions/${'a'.repeat(64)}`, DECISION, asAccount(KITCHEN)));
  // Mise 2's import log follows invoice-decisions (managesPrices): the kitchen loads the invoices.
  await expectAllowed('…records an invoice import (Mise 2)', () =>
    wholeWrite(`${L}/invoice-imports/impk`, { ...stamp, fileName: 'fatture.zip', importedAt: '2026-11-08T10:00:00.000Z', firstDate: '2026-10-01', lastDate: '2026-10-31', months: ['2026-10'], invoiceIds: ['18000000001'] }, asAccount(KITCHEN)));
  await expectAllowed('…lists the invoice imports (Mise 2)', readAs(KITCHEN, `${L}/invoice-imports`));
  await expectAllowed('…and removes a price', () => deleteWrite(`${L}/ingredient-prices/flour`, asAccount(KITCHEN)));

  // ── …the Stocktake, whole, though it shares a section with Food cost ──
  await expectAllowed('the kitchen reads a closed month, prices included', readAs(KITCHEN, `${M}/2026-08`));
  await expectAllowed('…lists the months', readAs(KITCHEN, M));
  await expectAllowed('…and closes one', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closedAt: '2026-10-01T09:00:00.000Z' }, asAccount(KITCHEN)));

  // ── …what the clients asked for, without running them ──
  await expectAllowed('the kitchen reads a client order, to work out the dough',
    readAs(KITCHEN, `${L}/client-orders/2026-11-02_c-one`));
  await expectAllowed('…marks it as used in a dough', () =>
    wholeWrite(ORDER, order(usedInADough), asAccount(KITCHEN)));
  await expectAllowed('…and removes it', () =>
    deleteWrite(`${L}/client-orders/2026-11-02_c-one`, asAccount(KITCHEN)));
  await expectAllowed('…reads a menu', readAs(KITCHEN, `${L}/client-menus/c-one`));

  // ⚠️ THE REFUSALS THAT ARE THE WHOLE POINT.
  await expectDenied('⚠️ the kitchen reads no product', readAs(KITCHEN, `${L}/products/P1`));
  await expectDenied('⚠️ …no margin history', readAs(KITCHEN, `${L}/products/P1/snapshots/SN1`));
  await expectDenied('⚠️ …and not the hourly labour cost', readAs(KITCHEN, `${L}/foodcost-settings/main`));
  await expectDenied('…writes no product', () =>
    mergeWrite(`${L}/products/P2`, { ...stamp, name: 'P2' }, asAccount(KITCHEN)));
  await expectDenied('…records no margin, in the exact shape the sales side saves', () =>
    createWrite(`${L}/products/P1/snapshots`, SNAP, asAccount(KITCHEN)));
  await expectDenied('…deletes no product', () => deleteWrite(`${L}/products/P1`, asAccount(KITCHEN)));
  await expectDenied('…sets no labour cost', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 1 }, asAccount(KITCHEN)));
  await expectDenied('…reads no food cost target', readAs(KITCHEN, `${L}/foodcost-targets/main`));
  await expectDenied('…sets none', () =>
    wholeWrite(`${L}/foodcost-targets/main`, { ...stamp, targets: { none: 30 }, updatedAt: 'x' }, asAccount(KITCHEN)));
  await expectDenied('⚠️ …reads no ordering link', readAs(KITCHEN, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectDenied('…mints none', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`, grant, asAccount(KITCHEN)));
  await expectDenied('…revokes none', () =>
    deleteWrite(`${L}/client-accounts/${CLIENT_A.uid}`, asAccount(KITCHEN)));
  await expectDenied('…publishes no menu', () => wholeWrite(`${L}/client-menus/c-one`, menu, asAccount(KITCHEN)));
  await expectDenied('…deletes no menu', () => deleteWrite(`${L}/client-menus/c-one`, asAccount(KITCHEN)));
  await expectDenied('…and changes no client setting', () =>
    mergeWrite(`${L}/client-settings/orders`, { ...stamp, cutoff: '16:00', updatedAt: '2026-11-01T09:00:00.000Z' }, asAccount(KITCHEN)));
  // Cakes follow Food cost (20 Nov 2026): the kitchen side sees none of them.
  const PO_CAKE = { ...stamp, name: 'Torta', diameterCm: 24, tiers: 1, discs: 3, slices: 12, lines: [], packaging: [], model: 1, updatedAt: '2026-11-20' };
  const PO_REF = { ...stamp, grams: { diameterCm: 22, discs: 3, discHeightCm: 3, baseG: 300, soakG: 90, fillingG: 280, coatingG: 450, decorationG: 200 }, updatedAt: '2026-11-20' };
  await seedDoc(`${L}/cakes/C1`, PO_CAKE);
  await seedDoc(`${L}/cake-settings/reference`, PO_REF);
  await expectDenied('⚠️ …reads no cake', readAs(KITCHEN, `${L}/cakes/C1`));
  await expectDenied('…saves none', () => wholeWrite(`${L}/cakes/C2`, PO_CAKE, asAccount(KITCHEN)));
  await expectDenied('…and reads no reference grams', readAs(KITCHEN, `${L}/cake-settings/reference`));

  // ⚠️ A SWITCH ABOUT EMPLOYEES OPENS NOTHING FOR THEM.
  await showMain({ foodcost: true });
  await expectDenied('⚠️ showing Food cost to employees does not show it to the kitchen',
    readAs(KITCHEN, `${L}/products/P1`));
  await seedDoc(L, { name: 'The Italian Club Bakery' });

  // ── The owner of the SALES side: Food cost and the clients ──
  await seedWorld();
  for (const path of [`${L}/products/P1`, `${L}/products/P1/snapshots/SN1`, `${L}/foodcost-settings/main`,
    `${L}/ingredient-prices/flour`, `${L}/ingredients/flour/prices/H1`, `${L}/price-changes/PC1`,
    `${L}/invoice-decisions/ID1`, `${L}/recipes/R1`, `${L}/ingredients/flour`, `${L}/suppliers/S1`, CFG,
    `${L}/client-accounts/${CLIENT_A.uid}`, `${L}/client-menus/c-one`, `${L}/client-settings/orders`,
    `${L}/client-orders/2026-11-02_c-one`]) {
    await expectAllowed(`sales reads ${path}`, readAs(SALES, path));
  }
  await expectAllowed('sales writes a product', () =>
    mergeWrite(`${L}/products/P2`, { ...stamp, name: 'P2' }, asAccount(SALES)));
  await expectAllowed('…deletes one', () => deleteWrite(`${L}/products/P2`, asAccount(SALES)));
  await expectAllowed('…records a margin', () =>
    createWrite(`${L}/products/P1/snapshots`, SNAP, asAccount(SALES)));
  await expectAllowed('…writes a purchase price', () =>
    mergeWrite(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 0.8 }, asAccount(SALES)));
  await expectAllowed('…adds to the history', () =>
    createWrite(`${L}/ingredients/flour/prices`, PRICE, asAccount(SALES)));
  await expectAllowed('…saves a cake', () => wholeWrite(`${L}/cakes/C2`, PO_CAKE, asAccount(SALES)));
  await expectAllowed('…sets the reference grams', () => wholeWrite(`${L}/cake-settings/reference`, PO_REF, asAccount(SALES)));
  await expectAllowed('…deletes a cake', () => deleteWrite(`${L}/cakes/C2`, asAccount(SALES)));
  await expectAllowed('…records a price change', () =>
    wholeWrite(`${L}/price-changes/inv-2-1-flour`, change('2'), asAccount(SALES)));
  await expectAllowed('…remembers an invoice decision', () =>
    mergeWrite(`${L}/invoice-decisions/${'b'.repeat(64)}`, DECISION, asAccount(SALES)));
  await expectAllowed('…records an invoice import (Mise 2)', () =>
    wholeWrite(`${L}/invoice-imports/imps`, { ...stamp, fileName: 'fatture.zip', importedAt: '2026-11-08T10:00:00.000Z', firstDate: '2026-10-01', lastDate: '2026-10-31', months: ['2026-10'], invoiceIds: ['18000000001'] }, asAccount(SALES)));
  await expectAllowed('…sets the labour cost', () =>
    mergeWrite(`${L}/foodcost-settings/main`, { ...stamp, labourCostPerHour: 15, updatedAt: '2026-11-01' }, asAccount(SALES)));
  await expectAllowed('…sets the food cost targets', () =>
    wholeWrite(`${L}/foodcost-targets/main`, { ...stamp, targets: { none: 30 }, updatedAt: 'x' }, asAccount(SALES)));
  await expectAllowed('…and reads them', readAs(SALES, `${L}/foodcost-targets/main`));
  await expectAllowed('…mints an ordering link', () =>
    wholeWrite(`${L}/client-accounts/${NOBODY.uid}`, grant, asAccount(SALES)));
  await expectAllowed('…revokes it', () => deleteWrite(`${L}/client-accounts/${NOBODY.uid}`, asAccount(SALES)));
  await expectAllowed('…publishes a menu', () => wholeWrite(`${L}/client-menus/c-two`, { ...menu, clientName: 'B' }, asAccount(SALES)));
  await expectAllowed('…deletes it', () => deleteWrite(`${L}/client-menus/c-two`, asAccount(SALES)));
  await expectAllowed('…changes a client setting', () =>
    mergeWrite(`${L}/client-settings/orders`, { ...stamp, cutoff: '16:00', updatedAt: '2026-11-01T09:00:00.000Z' }, asAccount(SALES)));

  // ⚠️ config/calculator: THE CLIENTS, AND NEVER A RECIPE.
  await expectAllowed('⚠️ sales changes the address book, the one field', () =>
    mergeWrite(CFG, { ...stamp, configRev: 2, clients: [{ id: 'c-one', name: 'RENAMED', products: [] }] }, asAccount(SALES)));
  await expectAllowed('⚠️ …with exactly what the Clients page sends (js/firebase.js saveCalculatorClients)', () =>
    mergeWrite(CFG, { ...stamp, configRev: 3, configModel: 4, clients: [{ id: 'c-one', name: 'RENAMED', products: [] }] }, asAccount(SALES)));
  await expectDenied('⚠️ sales cannot change a recipe in the Calculator', () =>
    mergeWrite(CFG, { ...stamp, recipes: [] }, asAccount(SALES)));
  await expectDenied('…nor hide one in a save of the clients', () =>
    mergeWrite(CFG, { ...stamp, clients: [], recipes: [] }, asAccount(SALES)));
  await expectDenied('…nor change a Calculator setting', () =>
    mergeWrite(CFG, { ...stamp, extraDough: 5 }, asAccount(SALES)));
  await expectDenied('…nor replace the whole document', () =>
    wholeWrite(CFG, { ...stamp, configModel: 4, clients: [] }, asAccount(SALES)));
  await expectDenied('…nor start a document that is not there', () =>
    wholeWrite(`${L}/config/another`, { ...stamp, clients: [] }, asAccount(SALES)));

  // The oven loss Food cost weighs: those three numbers, on a recipe that exists.
  await expectAllowed('sales records a weighing on a recipe', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 20, rawGrams: 1000, cookedGrams: 800 }, asAccount(SALES)));
  await expectAllowed('…and a kept wrong pair: only rawGrams and cookedGrams, no loss', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, rawGrams: 1000, cookedGrams: 1100 }, asAccount(SALES)));
  await expectDenied('⚠️ …but changes nothing else of it', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 21, name: 'Mine now' }, asAccount(SALES)));
  await expectDenied('…not its rows', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, ingredients: ['flour'], lossPct: 22 }, asAccount(SALES)));
  await expectDenied('…no loss the model would divide by zero', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 100 }, asAccount(SALES)));
  await expectDenied('…no weighing that is not a number', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, rawGrams: 'a lot' }, asAccount(SALES)));
  await expectDenied('…creates no recipe', () =>
    wholeWrite(`${L}/recipes/R2`, { ...stamp, name: 'New', ingredients: [] }, asAccount(SALES)));
  await expectDenied('…deletes none', () => deleteWrite(`${L}/recipes/R1`, asAccount(SALES)));

  // ⚠️ THE REFUSALS THAT ARE THE WHOLE POINT.
  for (const path of [`${L}/logs/L1`, `${L}/log/focaccia`, `${L}/daily-logs/2026-11-01`, `${L}/drafts/current`,
    `${L}/orders-history/O1`, `${L}/order-requests/OR1`, `${L}/pastries/Monday`, `${L}/pastry-logs/2026-11-02_Monday`,
    `${L}/print-jobs/J1`, `${L}/config/orders`, `${M}/2026-08`, `${M}/2026-09`]) {
    await expectDenied(`⚠️ sales reads nothing of ${path}`, readAs(SALES, path));
  }
  await expectDenied('sales lists no stocktake month', readAs(SALES, M));
  await expectDenied('…writes no stocktake', () =>
    mergeWrite(`${M}/2026-09`, { ...stamp, month: '2026-09', closing: { flour: 1 } }, asAccount(SALES)));
  await expectDenied('…writes no supplier', () =>
    mergeWrite(`${L}/suppliers/S1`, { ...stamp, name: 'Mine' }, asAccount(SALES)));
  await expectDenied('…deletes none', () => deleteWrite(`${L}/suppliers/S1`, asAccount(SALES)));
  await expectDenied('…writes no ingredient', () =>
    mergeWrite(`${L}/ingredients/flour`, { ...stamp, name: 'Mine' }, asAccount(SALES)));
  await expectDenied('…deletes none', () => deleteWrite(`${L}/ingredients/flour`, asAccount(SALES)));
  await expectDenied('…changes nothing in how orders leave', () =>
    mergeWrite(`${L}/config/orders`, { ...stamp, showStock: false }, asAccount(SALES)));
  await expectDenied('…nothing on a label', () =>
    mergeWrite(`${L}/config/labels`, { ...stamp }, asAccount(SALES)));
  await expectDenied('…writes no production log, in the exact shape the kitchen saves', () =>
    wholeWrite(`${L}/logs/L3`, LOG, asAccount(SALES)));
  await expectDenied('…no pastries of a day, likewise', () =>
    wholeWrite(`${L}/pastry-logs/2026-11-03_Tuesday`, PASTRY, asAccount(SALES)));
  await expectDenied('…and a client order only reads: no delete', () =>
    deleteWrite(`${L}/client-orders/2026-11-02_c-one`, asAccount(SALES)));
  await expectDenied('…no update, in the exact shape the kitchen saves', () =>
    wholeWrite(ORDER, order(usedInADough), asAccount(SALES)));
  await expectDenied('…and no new one', () =>
    wholeWrite(`${L}/client-orders/${TOMORROW}_c-two`, order({ clientId: 'c-two' }), asAccount(SALES)));
  // A switch about employees opens nothing here either.
  await showMain({ inventory: true });
  await expectDenied('⚠️ showing the Stocktake to employees does not show it to sales', readAs(SALES, `${M}/2026-09`));

  // ── A venue that does not use a section gives nobody that section ──
  await seedDoc(L, { name: 'The Italian Club Bakery', sections: { foodcost: false, calculator: false, catalogue: false, orders: false } });
  await expectDenied('Food cost off: no product for sales', readAs(SALES, `${L}/products/P1`));
  await expectDenied('Calculator off: no ordering link for sales', readAs(SALES, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectDenied('Calculator off: no address book for sales', () =>
    mergeWrite(CFG, { ...stamp, clients: [] }, asAccount(SALES)));
  await expectDenied('Food cost off: no purchase price for the kitchen', readAs(KITCHEN, `${L}/ingredient-prices/flour`));
  await expectDenied('Food cost off: no stocktake for the kitchen', readAs(KITCHEN, `${M}/2026-08`));
  await expectDenied('Orders off: no supplier deleted by the kitchen', () =>
    deleteWrite(`${L}/suppliers/S1`, asAccount(KITCHEN)));
  await seedDoc(L, { name: 'The Italian Club Bakery', sections: { catalogue: false } });
  await expectDenied('⚠️ Catalogue off: nobody weighs on a recipe, sales included', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 30 }, asAccount(SALES)));
  await seedDoc(L, { name: 'The Italian Club Bakery' });

  // ── A value that only looks like one of them opens nothing ──
  for (const wrong of ['owner-Sales', 'owner_kitchen', 'sales', 'kitchen', 'owner-sales ']) {
    await seedDoc(`users/${LEGACY.uid}`, { locations: { main: wrong } });
    await expectDenied(`«${wrong}» is no access at all`, readAs(LEGACY, L));
    await expectDenied(`«${wrong}» reads no recipe`, readAs(LEGACY, `${L}/recipes/R1`));
    await expectDenied(`«${wrong}» writes no daily work`, () =>
      deleteWrite(`${L}/logs/L1`, asAccount(LEGACY)));
  }
  await seedDoc(`users/${LEGACY.uid}`, { locations: { main: 'owner-sales', 'trattoria-x': true } });
  await expectDenied('a partial owner somewhere is only staff elsewhere', () =>
    deleteWrite('locations/trattoria-x/suppliers/S1', asAccount(LEGACY)));

  // ── The three roles that existed before see no difference ──
  await seedWorld();
  for (const [who, name] of [[ALICE, 'the owner'], [MAYA, 'a manager']]) {
    await expectAllowed(`${name} still reads a product`, readAs(who, `${L}/products/P1`));
    await expectAllowed(`${name} still reads the labour cost`, readAs(who, `${L}/foodcost-settings/main`));
    await expectAllowed(`${name} still reads an ordering link`, readAs(who, `${L}/client-accounts/${CLIENT_A.uid}`));
    await expectAllowed(`${name} still reads a closed stocktake`, readAs(who, `${M}/2026-08`));
    await expectAllowed(`${name} still reads a log`, readAs(who, `${L}/logs/L1`));
    await expectAllowed(`${name} still writes a purchase price`, () =>
      mergeWrite(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 0.9 }, asAccount(who)));
    await expectAllowed(`${name} still saves the Calculator whole`, () =>
      mergeWrite(CFG, { ...stamp, configModel: 4, recipes: [] }, asAccount(who)));
  }
  await expectAllowed('an employee still saves the Calculator whole, clients included', () =>
    mergeWrite(CFG, { ...stamp, configModel: 4, clients: [] }, asAccount(SAM)));
  await expectAllowed('an employee still publishes a menu', () =>
    wholeWrite(`${L}/client-menus/c-one`, menu, asAccount(SAM)));
  await expectAllowed('an employee still changes a client setting', () =>
    mergeWrite(`${L}/client-settings/orders`, { ...stamp, cutoff: '16:00', updatedAt: '2026-11-01T09:00:00.000Z' }, asAccount(SAM)));
  await expectAllowed('an employee still reads a client order', readAs(SAM, `${L}/client-orders/2026-11-02_c-one`));
  await expectDenied('an employee still reads no ordering link', readAs(SAM, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectDenied('an employee still deletes no menu', () => deleteWrite(`${L}/client-menus/c-one`, asAccount(SAM)));
  await expectDenied('an employee still reads no price change', readAs(SAM, `${L}/price-changes/PC1`));
  await expectDenied('an employee still reads no price without the Food cost switch', readAs(SAM, `${L}/ingredient-prices/flour`));
  await expectAllowed('an employee still records a weighing, through the catalogue\'s own rule', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 15 }, asAccount(SAM)));
  await expectAllowed('…and still changes the rest of a recipe', () =>
    mergeWrite(`${L}/recipes/R1`, { ...stamp, name: 'Pane nuovo' }, asAccount(SAM)));
  await expectAllowed('an employee still saves a production log', () =>
    wholeWrite(`${L}/logs/L4`, LOG, asAccount(SAM)));
  await expectAllowed('…and still marks a client order as used', () =>
    wholeWrite(ORDER, order(usedInADough), asAccount(SAM)));
  await showMain({ foodcost: true });
  await expectAllowed('a shown employee still reads a purchase price', readAs(SAM, `${L}/ingredient-prices/flour`));
  await expectDenied('…and still writes none', () =>
    mergeWrite(`${L}/ingredient-prices/flour`, { ...stamp, priceUnit: 'kg', pricePerUnit: 1 }, asAccount(SAM)));
  await seedDoc(L, { name: 'The Italian Club Bakery' });

  // ── An ordering client is nobody here, with no users document at all ──
  await expectAllowed('a client still reads its own grant', readAs(CLIENT_A, `${L}/client-accounts/${CLIENT_A.uid}`));
  await expectAllowed('a client still reads its own menu', readAs(CLIENT_A, `${L}/client-menus/c-one`));
  await expectDenied('a client reads nobody else\'s grant', readAs(CLIENT_A, `${L}/client-accounts/${NOBODY.uid}`));
  await expectDenied('a client saves no address book', () => mergeWrite(CFG, { ...stamp, clients: [] }, asAccount(CLIENT_A)));
  await expectDenied('a client weighs nothing', () => mergeWrite(`${L}/recipes/R1`, { ...stamp, lossPct: 1 }, asAccount(CLIENT_A)));
  await expectDenied('an account with no document reads no log', readAs(NOBODY, `${L}/logs/L1`));
}

// ── Customer bookings (Mise 2, app/src/bookings/bookingsSource.ts) ─────────────
// Every member value but the kitchen's owner; every key on every write; the server's clock
// on createdAt (once) and updatedAt (every write); the section `bookings` switchable off.
// Fake customers only (P13): no real name or phone anywhere in a fixture.
async function bookings() {
  await wipe();
  await seedAccess();
  const B = 'locations/main/bookings';
  const booking = {
    bakery: 'main', customerName: 'Mario Prova', phone: '+39 333 000 0000', mode: 'pickup', address: '',
    date: '2026-12-24', time: '09:30',
    lines: [{ recipeId: null, name: 'Panettone', qty: 2, unit: 'pcs' }, { recipeId: 'R1', name: 'Focaccia', qty: 1.5, unit: 'kg', note: 'sliced' }],
    deposit: 10, total: 42.5, notes: '', status: 'todo', number: 7,
  };
  const phoneClock = () => new Date(Date.now() - 3600000).toISOString();
  const commit = (id, data, headers, { server = [], stamps = {}, mask = null, exists } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers,
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${B}/${id}`,
          fields: { ...toFields(data), ...Object.fromEntries(Object.entries(stamps).map(([k, v]) => [k, { timestampValue: v }])) },
        },
        ...(mask ? { updateMask: { fieldPaths: mask } } : {}),
        ...(exists === undefined ? {} : { currentDocument: { exists } }),
        ...(server.length ? { updateTransforms: server.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' })) } : {}),
      }] }),
    });
  // The editor's save of a new booking: setDoc with both stamps from the server.
  const create = (id, data, who, opts = {}) => commit(id, data, asAccount(who), { server: ['createdAt', 'updatedAt'], exists: false, ...opts });
  // The editor's save of an existing booking: setDoc with merge of every key but createdAt (the app's own write).
  const save = (id, data, who, opts = {}) => commit(id, data, asAccount(who), { server: ['updatedAt'], mask: Object.keys(data), ...opts });
  // A status button: updateDoc of the status and the stamp.
  const status = (id, value, who) => commit(id, { bakery: 'main', status: value }, asAccount(who), { server: ['updatedAt'], mask: ['bakery', 'status', 'updatedAt'] });

  // ── Making one ──
  await expectAllowed('an employee takes a booking', () => create('A', booking, SAM));
  await expectAllowed('…so does the manager', () => create('B', booking, MAYA));
  await expectAllowed('…the owner', () => create('C', booking, ALICE));
  await expectAllowed('…and the owner of the sales side', () => create('S', booking, SALES));
  await expectDenied('the owner of the kitchen does not (bookings are the sales side\'s)', () => create('K', booking, KITCHEN));
  await expectAllowed('a delivery with an address', () => create('D', { ...booking, mode: 'delivery', address: 'Via Finta 1, Roma' }, SAM));
  await expectAllowed('no deposit and no total yet', () => create('E', { ...booking, deposit: null, total: null }, SAM));
  await expectAllowed('fifty lines', () => create('F', { ...booking, lines: Array.from({ length: 50 }, () => booking.lines[0]) }, SAM));
  await expectAllowed('the longest name, phone, address and notes', () => create('G', {
    ...booking, customerName: 'x'.repeat(80), phone: '1'.repeat(30), mode: 'delivery', address: 'a'.repeat(200), notes: 'n'.repeat(500),
  }, SAM));
  await expectAllowed('a booking in the past (kept until the cleanup)', () => create('H', { ...booking, date: '2026-01-02' }, SAM));
  await expectDenied('stamped for another venue', () => create('X', { ...booking, bakery: 'trattoria-x' }, SAM));
  await expectDenied('an unknown key (an allergy field)', () => create('X', { ...booking, allergies: 'nuts' }, SAM));
  const { notes: _n, ...noNotes } = booking;
  await expectDenied('a key missing', () => create('X', noNotes, SAM));
  await expectDenied('an empty name', () => create('X', { ...booking, customerName: '' }, SAM));
  await expectDenied('a name of 81 characters', () => create('X', { ...booking, customerName: 'x'.repeat(81) }, SAM));
  await expectDenied('a phone of 31 characters', () => create('X', { ...booking, phone: '1'.repeat(31) }, SAM));
  await expectDenied('a phone with letters', () => create('X', { ...booking, phone: '333-CALL-ME' }, SAM));
  await expectDenied('a phone with no digit', () => create('X', { ...booking, phone: '+ ' }, SAM));
  await expectDenied('a mode that is neither pickup nor delivery', () => create('X', { ...booking, mode: 'post' }, SAM));
  await expectDenied('a delivery with no address', () => create('X', { ...booking, mode: 'delivery', address: '' }, SAM));
  await expectDenied('an address of 201 characters', () => create('X', { ...booking, mode: 'delivery', address: 'a'.repeat(201) }, SAM));
  await expectDenied('a date that is not YYYY-MM-DD', () => create('X', { ...booking, date: '24/12/2026' }, SAM));
  await expectDenied('a time that is not HH:MM', () => create('X', { ...booking, time: '9.30' }, SAM));
  await expectDenied('a time past 23:59', () => create('X', { ...booking, time: '24:00' }, SAM));
  await expectDenied('no line at all', () => create('X', { ...booking, lines: [] }, SAM));
  await expectDenied('fifty-one lines', () => create('X', { ...booking, lines: Array.from({ length: 51 }, () => booking.lines[0]) }, SAM));
  await expectDenied('a negative deposit', () => create('X', { ...booking, deposit: -1 }, SAM));
  await expectDenied('a total as text', () => create('X', { ...booking, total: '42' }, SAM));
  await expectDenied('notes of 501 characters', () => create('X', { ...booking, notes: 'n'.repeat(501) }, SAM));
  await expectDenied('a status that is not one of the four', () => create('X', { ...booking, status: 'paid' }, SAM));
  await expectDenied('a number of 0', () => create('X', { ...booking, number: 0 }, SAM));
  await expectDenied('a number with decimals', () => create('X', { ...booking, number: 1.5 }, SAM));
  await expectDenied('dated by the phone, not the server', () => create('X', booking, SAM, { server: ['updatedAt'], stamps: { createdAt: phoneClock() } }));

  // ── Bookings settings (18 Nov 2026): no phone, and time slots ──
  await expectAllowed('no phone (the venue does not ask for it)', () => create('P', { ...booking, phone: '' }, SAM));
  await expectAllowed('a booking in a slot: time is its start, slotEnd its end', () => create('T', { ...booking, time: '09:00', slotEnd: '10:00' }, SAM));
  await expectAllowed('an old booking without slotEnd still saves as before', () => create('U', booking, SAM));
  await expectDenied('a phone of spaces only is still refused', () => create('X', { ...booking, phone: '  ' }, SAM));
  await expectDenied('a slot that ends when it starts', () => create('X', { ...booking, time: '09:00', slotEnd: '09:00' }, SAM));
  await expectDenied('a slot that ends before it starts', () => create('X', { ...booking, time: '10:00', slotEnd: '09:00' }, SAM));
  await expectDenied('a slot end that is not HH:MM', () => create('X', { ...booking, time: '09:00', slotEnd: '10' }, SAM));
  await expectDenied('a slot end that is a number', () => create('X', { ...booking, time: '09:00', slotEnd: 1000 }, SAM));
  await expectAllowed('the editor moves a slot booking to another slot', () => save('T', { ...booking, time: '10:00', slotEnd: '11:00' }, SAM));
  await expectAllowed('…and back to an exact time, slotEnd deleted (merge with deleteField)',
    () => commit('T', { ...booking, time: '10:15' }, asAccount(SAM), { server: ['updatedAt'], mask: [...Object.keys(booking), 'slotEnd'] }));
  // ── A piece of a chosen weight (bookings rebuild step 2, 19 Nov 2026): a line may carry weightKg ──
  const weighed = { recipeId: null, productId: 'pS', unitPrice: 24, name: 'Scacciata broccoli', qty: 3, unit: 'pcs', weightKg: 1.5, note: 'senza cipolla' };
  await expectAllowed('a line with the weight of one piece (weightKg)', () => create('W', { ...booking, lines: [weighed] }, SAM));
  await expectAllowed('…beside lines without it', () => create('W2', { ...booking, lines: [...booking.lines, weighed] }, SAM));
  await expectAllowed('…at the bound of the price list\'s weights (50 kg)', () => create('W3', { ...booking, lines: [{ ...weighed, weightKg: 50 }] }, SAM));
  await expectAllowed('the editor adds a weighed line to a booking saved before the weights', () => save('U', { ...booking, lines: [...booking.lines, weighed] }, SAM));
  await expectAllowed('…and a booking with no weighed line saves exactly as before', () => save('U', booking, SAM));
  // ⚠️ The rules judge only the size of `lines` (they cannot look inside a list): a wrong weightKg is NOT refused here. The app
  // never writes one (bookingModel.ts weightStorable, pinned by bookingModel.spec.ts). Pinned so a reader does not take these
  // for refused: if a per-line check is ever added, turn them into expectDenied.
  for (const [what, bad] of [['0', 0], ['negative', -1], ['over 50 kg', 50.5], ['text', '1.5']]) {
    await expectAllowed(`a weightKg of ${what} is not judged by the rules (the app refuses it)`, () => create(`WX${what.length}`, { ...booking, lines: [{ ...weighed, weightKg: bad }] }, SAM));
  }
  await expectAllowed('a status change keeps the slot', () => status('T', 'ready', SAM));

  // ── Changing one ──
  await expectAllowed('an employee marks it ready', () => status('A', 'ready', SAM));
  await expectAllowed('…collected', () => status('A', 'collected', SAM));
  await expectAllowed('…or cancelled', () => status('B', 'cancelled', SAM));
  await expectDenied('a status that is not one of the four, on an update', () => status('A', 'lost', SAM));
  await expectAllowed('the editor saves every key again', () => save('C', { ...booking, customerName: 'Maria Prova', time: '10:00' }, SAM));
  await expectDenied('an edit that rewrites when it was made', () => commit('C', { bakery: 'main' }, asAccount(SAM), { server: ['createdAt', 'updatedAt'], mask: ['bakery', 'createdAt', 'updatedAt'] }));
  await expectDenied('an edit that changes the short number', () => save('C', { ...booking, number: 8 }, SAM));
  await expectDenied('an edit that adds a key', () => save('C', { ...booking, email: 'x@y.test' }, SAM));
  await expectDenied('an edit dated by the phone', () => commit('C', { bakery: 'main', status: 'ready' }, asAccount(SAM), { stamps: { updatedAt: phoneClock() }, mask: ['bakery', 'status', 'updatedAt'] }));
  await expectDenied('an edit that moves it to another venue', () => status('C', 'ready', BOB));

  // ── Reading and deleting ──
  await expectAllowed('an employee reads a booking', () => fetch(`${FS}/${B}/C`, { headers: asAccount(SAM) }));
  await expectAllowed('…and lists them', () => fetch(`${FS}/${B}`, { headers: asAccount(SAM) }));
  await expectDenied('the owner of the kitchen reads none', () => fetch(`${FS}/${B}/C`, { headers: asAccount(KITCHEN) }));
  await expectAllowed('an employee deletes a booking (a customer asked)', () => deleteWrite(`${B}/E`, asAccount(SAM)));

  // ── Deleting and putting back («Eliminate», 29 Dec 2026): the copy and the delete are ONE write ──
  const D = 'locations/main/deleted-bookings';
  const nameOf = path => `projects/${PROJECT}/databases/(default)/documents/${path}`;
  const move = (from, to, data, who, { server, stamps = {} }) => fetch(`${FS.replace(/\/documents$/, '')}/documents:commit`, {
    method: 'POST', headers: asAccount(who),
    body: JSON.stringify({ writes: [
      {
        update: { name: nameOf(to), fields: { ...toFields(data), ...Object.fromEntries(Object.entries(stamps).map(([k, v]) => [k, { timestampValue: v }])) } },
        updateTransforms: server.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' })),
      },
      { delete: nameOf(from) },
    ] }),
  });
  const bin = (id, who, data = booking, opts = {}) => move(`${B}/${id}`, `${D}/${id}`, data, who, { server: ['updatedAt', 'deletedAt'], stamps: { createdAt: phoneClock() }, ...opts });
  const back = (id, who, data = booking) => move(`${D}/${id}`, `${B}/${id}`, data, who, { server: ['createdAt', 'updatedAt'] });
  const slotted = { ...booking, time: '09:00', slotEnd: '10:00' };
  for (const [id, data] of [['D1', booking], ['D2', slotted], ['D3', booking]]) await expectAllowed(`a booking to delete (${id})`, () => create(id, data, SAM));
  await expectAllowed('an employee deletes a booking: it moves to the deleted ones', () => bin('D1', SAM));
  await expectDenied('⚠️ …a second device deleting it late writes nothing over it', () => bin('D1', MAYA));
  await expectAllowed('…a booking in a slot', () => bin('D2', SAM, slotted));
  await expectAllowed('…is read', () => fetch(`${FS}/${D}/D1`, { headers: asAccount(SAM) }));
  await expectAllowed('…is listed', () => fetch(`${FS}/${D}`, { headers: asAccount(SAM) }));
  await expectDenied('a deleted booking dated by the phone', () => bin('D3', SAM, booking, { server: ['updatedAt'], stamps: { createdAt: phoneClock(), deletedAt: phoneClock() } }));
  await expectDenied('a deleted booking without its deletedAt', () => bin('D3', SAM, booking, { server: ['updatedAt'] }));
  await expectDenied('a deleted booking with an unknown key', () => bin('D3', SAM, { ...booking, why: 'x' }));
  await expectDenied('a deleted booking stamped for another venue', () => bin('D3', SAM, { ...booking, bakery: 'trattoria-x' }));
  await expectDenied('⚠️ an old copy of a booking changed since', () => bin('D3', SAM, { ...booking, lines: [booking.lines[0]] }));
  await expectDenied('⚠️ …or of one whose status changed since', () => bin('D3', SAM, { ...booking, status: 'ready' }));
  await expectDenied('a live booking carrying a deletedAt', () => create('X', booking, SAM, { server: ['createdAt', 'updatedAt', 'deletedAt'] }));
  await expectAllowed('an employee puts it back', () => back('D1', SAM));
  await expectAllowed('…and deletes it again', () => bin('D1', ALICE));
  await expectAllowed('…or for good (a customer asked)', () => deleteWrite(`${D}/D2`, asAccount(SAM)));
  await expectDenied('⚠️ erased for good, a late delete does not write the customer again', () => bin('D2', SAM, slotted));
  await expectDenied('the owner of the kitchen reads no deleted booking', () => fetch(`${FS}/${D}/D1`, { headers: asAccount(KITCHEN) }));
  await expectDenied('another venue reads no deleted booking', () => fetch(`${FS}/${D}/D1`, { headers: asAccount(BOB) }));
  await expectDenied('…lists none', () => fetch(`${FS}/${D}`, { headers: asAccount(BOB) }));
  await expectDenied('…puts none back', () => back('D1', BOB));
  await expectDenied('…deletes none for good', () => deleteWrite(`${D}/D1`, asAccount(BOB)));
  await expectDenied('signed out, no deleted booking', () => fetch(`${FS}/${D}/D1`, { headers: noAuth() }));

  // ── Nobody outside the venue ──
  await expectDenied('another venue\'s employee reads nothing here', () => fetch(`${FS}/${B}/C`, { headers: asAccount(BOB) }));
  await expectDenied('…lists nothing', () => fetch(`${FS}/${B}`, { headers: asAccount(BOB) }));
  await expectDenied('…makes nothing', () => create('Y', booking, BOB));
  await expectDenied('…deletes nothing', () => deleteWrite(`${B}/C`, asAccount(BOB)));
  await expectDenied('an account with no access makes nothing', () => create('Y', booking, NOBODY));
  await expectDenied('signed out, nothing', () => fetch(`${FS}/${B}/C`, { headers: noAuth() }));

  // ── The section switched off for the venue ──
  await seedDoc('locations/main', { name: 'The Italian Club Bakery', sections: { bookings: false } });
  await expectDenied('a venue with bookings off: no read', () => fetch(`${FS}/${B}/C`, { headers: asAccount(ALICE) }));
  await expectDenied('…no new booking', () => create('Z', booking, ALICE));
  await expectDenied('…no deleted one read', () => fetch(`${FS}/${D}/D1`, { headers: asAccount(ALICE) }));
  await expectDenied('…no delete', () => deleteWrite(`${B}/C`, asAccount(ALICE)));
  // ⚠️ Hiding the section from employees is a display switch, never access: the counter keeps working.
  await seedDoc('locations/main', { name: 'The Italian Club Bakery', staffHiddenCards: { bookings: true } });
  await expectAllowed('hidden from employees, an employee still reads (display switch only)', () => fetch(`${FS}/${B}/C`, { headers: asAccount(SAM) }));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery' });
}

// ── The bookings settings (Mise 2, bookings settings: config/bookings) ─────────────
// Read by whoever takes bookings, written by whoever manages them (owner, manager, the sales side's owner);
// every field optional; a closed key list; the general config block must not leak it.
async function bookingSettings() {
  await wipe();
  await seedAccess();
  const C = 'locations/main/config/bookings';
  const full = {
    bakery: 'main', askPhone: false, whatsappReminder: false, modes: 'pickup',
    slotFirst: '08:00', slotLast: '13:00', slotMinutes: 60, slotLimit: 12,
    perPieceSlips: true, extras: ['Cipolla', 'Acciughe'],
    summaryKg: true, summaryTakings: true, summaryChanges: false,
  };
  const readAs = who => () => fetch(`${FS}/${C}`, { headers: asAccount(who) });

  await expectAllowed('the owner saves every setting', () => mergeWrite(C, full, asAccount(ALICE)));
  await expectAllowed('…the manager too', () => mergeWrite(C, { ...full, modes: 'both' }, asAccount(MAYA)));
  await expectAllowed('…and the owner of the sales side (bookings are their side)', () => mergeWrite(C, { ...full, modes: 'delivery' }, asAccount(SALES)));
  await expectDenied('an employee changes no setting', () => mergeWrite(C, full, asAccount(SAM)));
  await expectDenied('…nor the owner of the kitchen', () => mergeWrite(C, full, asAccount(KITCHEN)));
  await expectDenied('…nor another venue', () => mergeWrite(C, full, asAccount(BOB)));
  await expectDenied('…nor an account with no access', () => mergeWrite(C, full, asAccount(NOBODY)));
  await expectDenied('signed out, nothing', () => mergeWrite(C, full, noAuth()));

  // Every field optional: the stamp alone, and each field alone.
  await expectAllowed('the stamp alone (every field optional)', () => wholeWrite(C, { bakery: 'main' }, asAccount(ALICE)));
  for (const [key, value] of Object.entries(full)) {
    if (key === 'bakery') continue;
    await expectAllowed(`only ${key}`, () => wholeWrite(C, { bakery: 'main', [key]: value }, asAccount(ALICE)));
  }
  await expectAllowed('a cleared slot limit and slots (fields deleted by the merge)',
    () => clearWrite(C, { bakery: 'main', askPhone: true }, ['slotFirst', 'slotLast', 'slotLimit'], asAccount(ALICE)));

  await expectDenied('an unknown key', () => mergeWrite(C, { bakery: 'main', phoneRequired: true }, asAccount(ALICE)));
  await expectDenied('stamped for another venue', () => mergeWrite(C, { ...full, bakery: 'trattoria-x' }, asAccount(ALICE)));
  await expectDenied('no stamp', () => wholeWrite(C, { askPhone: true }, asAccount(ALICE)));
  await expectDenied('askPhone as text', () => mergeWrite(C, { bakery: 'main', askPhone: 'no' }, asAccount(ALICE)));
  await expectDenied('whatsappReminder as a number', () => mergeWrite(C, { bakery: 'main', whatsappReminder: 1 }, asAccount(ALICE)));
  await expectDenied('a mode that is not one of the three', () => mergeWrite(C, { bakery: 'main', modes: 'post' }, asAccount(ALICE)));
  await expectDenied('a first slot that is not HH:MM', () => mergeWrite(C, { bakery: 'main', slotFirst: '8:00' }, asAccount(ALICE)));
  await expectDenied('a last slot past 23:59', () => mergeWrite(C, { bakery: 'main', slotLast: '24:00' }, asAccount(ALICE)));
  await expectDenied('slots that end before they start', () => mergeWrite(C, { ...full, slotFirst: '13:00', slotLast: '08:00' }, asAccount(ALICE)));
  await expectDenied('slots that end when they start', () => mergeWrite(C, { ...full, slotFirst: '08:00', slotLast: '08:00' }, asAccount(ALICE)));
  await expectDenied('a slot of 45 minutes', () => mergeWrite(C, { bakery: 'main', slotMinutes: 45 }, asAccount(ALICE)));
  await expectDenied('a limit of 0', () => mergeWrite(C, { bakery: 'main', slotLimit: 0 }, asAccount(ALICE)));
  await expectDenied('a limit of 1000', () => mergeWrite(C, { bakery: 'main', slotLimit: 1000 }, asAccount(ALICE)));
  await expectDenied('a limit with decimals', () => mergeWrite(C, { bakery: 'main', slotLimit: 2.5 }, asAccount(ALICE)));
  await expectDenied('perPieceSlips as text', () => mergeWrite(C, { bakery: 'main', perPieceSlips: 'yes' }, asAccount(ALICE)));
  for (const key of ['summaryKg', 'summaryTakings', 'summaryChanges']) {
    await expectAllowed(`${key} alone`, () => mergeWrite(C, { bakery: 'main', [key]: true }, asAccount(ALICE)));
    await expectDenied(`${key} as text`, () => mergeWrite(C, { bakery: 'main', [key]: 'yes' }, asAccount(ALICE)));
    await expectDenied(`${key} from an employee`, () => mergeWrite(C, { bakery: 'main', [key]: true }, asAccount(SAM)));
  }
  await expectDenied('extras that are not a list', () => mergeWrite(C, { bakery: 'main', extras: 'Cipolla' }, asAccount(ALICE)));
  await expectAllowed('forty extras', () => mergeWrite(C, { bakery: 'main', extras: Array.from({ length: 40 }, (_, i) => `x${i}`) }, asAccount(ALICE)));
  await expectAllowed('the grams of forty extras', () => mergeWrite(C, { bakery: 'main', extraGrams: Array.from({ length: 40 }, (_, i) => ({ name: `x${i}`, grams: 100 })) }, asAccount(ALICE)));
  await expectDenied('the grams of forty-one extras', () => mergeWrite(C, { bakery: 'main', extraGrams: Array.from({ length: 41 }, (_, i) => ({ name: `x${i}`, grams: 100 })) }, asAccount(ALICE)));
  await expectDenied('grams that are not a list', () => mergeWrite(C, { bakery: 'main', extraGrams: { Acciughe: 100 } }, asAccount(ALICE)));
  await expectDenied('forty-one extras', () => mergeWrite(C, { bakery: 'main', extras: Array.from({ length: 41 }, (_, i) => `x${i}`) }, asAccount(ALICE)));
  await expectDenied('nobody deletes it', () => deleteWrite(C, asAccount(ALICE)));

  await expectAllowed('an employee at the counter reads it (the form obeys it)', readAs(SAM));
  await expectAllowed('the owner reads it', readAs(ALICE));
  await expectAllowed('the owner of the sales side reads it', readAs(SALES));
  await expectDenied('the owner of the kitchen reads it not (not through the general config block either)', readAs(KITCHEN));
  await expectDenied('another venue reads it not', readAs(BOB));
  await expectDenied('signed out, nothing', () => fetch(`${FS}/${C}`, { headers: noAuth() }));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery', sections: { bookings: false } });
  await expectDenied('bookings switched off: an employee with the Calculator reads it not', readAs(SAM));
  await expectDenied('…and the owner saves no setting', () => mergeWrite(C, full, asAccount(ALICE)));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery' });
  // The general block still answers for the Calculator's own document.
  await seedDoc('locations/main/config/calculator', { bakery: 'main' });
  await expectAllowed('the general config block still reads config/calculator', () => fetch(`${FS}/locations/main/config/calculator`, { headers: asAccount(SAM) }));
}

// ── The bookings price list (Mise 2, bookings step 2: published from Food cost, read by the counter) ──
async function priceList() {
  await wipe();
  await seedAccess();
  const P = 'locations/main/price-list';
  const items = [{ productId: 'p1', name: 'Focaccia', price: 12, per: 'kg' }, { productId: 'p2', name: 'Grissini', price: 3.5, per: 'pack', packSize: 250, packUnit: 'g' }];
  const list = { bakery: 'main', items };
  const phoneClock = () => new Date(Date.now() - 3600000).toISOString();
  const publish = (id, data, who, { server = ['publishedAt'], stamps = {} } = {}) => fetch(
    `${FS.replace(/\/documents$/, '')}/documents:commit`, {
      method: 'POST', headers: asAccount(who),
      body: JSON.stringify({ writes: [{
        update: {
          name: `projects/${PROJECT}/databases/(default)/documents/${P}/${id}`,
          fields: { ...toFields(data), ...Object.fromEntries(Object.entries(stamps).map(([k, v]) => [k, { timestampValue: v }])) },
        },
        ...(server.length ? { updateTransforms: server.map(f => ({ fieldPath: f, setToServerValue: 'REQUEST_TIME' })) } : {}),
      }] }),
    });
  const readAs = (who, id = 'bookings') => () => fetch(`${FS}/${P}/${id}`, { headers: asAccount(who) });

  await expectAllowed('the owner publishes the list', () => publish('bookings', list, ALICE));
  await expectAllowed('…the manager publishes it again', () => publish('bookings', list, MAYA));
  await expectAllowed('…the owner of the sales side too', () => publish('bookings', list, SALES));
  await expectAllowed('an empty list (nothing for the counter) is a publish too', () => publish('bookings', { bakery: 'main', items: [] }, ALICE));
  await expectAllowed('three hundred items', () => publish('bookings', { bakery: 'main', items: Array.from({ length: 300 }, () => items[0]) }, ALICE));
  await expectDenied('an employee publishes nothing', () => publish('bookings', list, SAM));
  await expectDenied('…nor the owner of the kitchen', () => publish('bookings', list, KITCHEN));
  await expectDenied('…nor another venue', () => publish('bookings', list, BOB));
  await expectDenied('three hundred and one items', () => publish('bookings', { bakery: 'main', items: Array.from({ length: 301 }, () => items[0]) }, ALICE));
  await expectDenied('an unknown key (a cost)', () => publish('bookings', { ...list, foodCost: 3 }, ALICE));
  await expectDenied('items that are not a list', () => publish('bookings', { bakery: 'main', items: 'Focaccia' }, ALICE));
  await expectDenied('stamped for another venue', () => publish('bookings', { ...list, bakery: 'trattoria-x' }, ALICE));
  await expectDenied('dated by the phone', () => publish('bookings', list, ALICE, { server: [], stamps: { publishedAt: phoneClock() } }));
  await expectDenied('a document of another name', () => publish('other', list, ALICE));
  await expectDenied('nobody deletes it', () => deleteWrite(`${P}/bookings`, asAccount(ALICE)));

  await expectAllowed('an employee at the counter reads it', readAs(SAM));
  await expectAllowed('the owner reads it', readAs(ALICE));
  await expectAllowed('the owner of the sales side reads it', readAs(SALES));
  await expectDenied('the owner of the kitchen reads it not', readAs(KITCHEN));
  await expectDenied('another venue reads it not', readAs(BOB));
  await expectDenied('signed out, nothing', () => fetch(`${FS}/${P}/bookings`, { headers: noAuth() }));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery', sections: { bookings: false } });
  await expectDenied('bookings switched off: an employee reads it not', readAs(SAM));
  await expectAllowed('…while the owner, who runs Food cost, still does', readAs(ALICE));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery' });
}

// ── The costs register, «Spese» (14 Dec 2026, Mise 2) ────────────────────────
// One document per invoice (`expenses`, id = 40 hex) and ONE document of per-supplier categories
// (`expense-settings/main`). The import writes the first with the gate of the invoice import itself
// (managesPrices: the kitchen's owner loads invoices too) and the screen reads both with Food cost's
// «manage» (the kitchen's owner and every employee read nothing).
async function expensesRegister() {
  await wipe();
  await seedAccess();
  const L = 'locations/main';
  const E = `${L}/expenses`;
  const S = `${L}/expense-settings`;
  const stamp = { bakery: 'main' };
  const readAs = (who, path) => () => fetch(`${FS}/${path}`, { headers: asAccount(who) });
  const hex = (n, c = 'a') => c.repeat(n);
  const ID = hex(40);
  const doc = (over = {}) => ({
    ...stamp, date: '2026-11-20', supplierKey: hex(40, 'b'), supplierName: 'MOLINO ESEMPIO SRL', net: 123.45, guess: 'ingredients', ...over,
  });
  const batchSet = (docs, headers) => fetch(`${FS.replace(/\/documents$/, '')}/documents:commit`, {
    method: 'POST', headers,
    body: JSON.stringify({ writes: docs.map(([path, data]) => ({
      update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields: toFields(data) },
    })) }),
  });

  // Who writes a document: whoever loads invoices.
  await expectAllowed('the owner writes an invoice', () => wholeWrite(`${E}/${ID}`, doc(), asAccount(ALICE)));
  await expectAllowed('…a manager', () => wholeWrite(`${E}/${hex(40, 'c')}`, doc(), asAccount(MAYA)));
  await expectAllowed('…the owner of the sales side', () => wholeWrite(`${E}/${hex(40, 'd')}`, doc(), asAccount(SALES)));
  await expectAllowed('…the owner of the kitchen, who loads the invoices', () => wholeWrite(`${E}/${hex(40, 'e')}`, doc(), asAccount(KITCHEN)));
  await expectAllowed('a whole second `set` of the same invoice (a file loaded twice)', () => wholeWrite(`${E}/${ID}`, doc({ net: 99 }), asAccount(MAYA)));
  await expectDenied('an employee writes none', () => wholeWrite(`${E}/${hex(40, 'f')}`, doc(), asAccount(SAM)));
  await expectDenied('…not even where Food cost is shown to employees (read the next lines)', async () => {
    await seedDoc('locations/main', { name: 'The Italian Club Bakery', staffShownCards: { foodcost: true } });
    return wholeWrite(`${E}/${hex(40, 'f')}`, doc(), asAccount(SAM));
  });
  await expectDenied('another venue\'s member writes none here', () => wholeWrite(`${E}/${hex(40, 'f')}`, doc(), asAccount(BOB)));
  await expectDenied('a signed-out device writes none', () => wholeWrite(`${E}/${hex(40, 'f')}`, doc(), noAuth()));
  await expectDenied('stamped with another venue', () => wholeWrite(`${E}/${hex(40, 'f')}`, doc({ bakery: 'trattoria-x' }), asAccount(MAYA)));

  // Who reads: whoever runs the money side, and nobody else — an employee shown Food cost included.
  await expectAllowed('the owner reads one', readAs(ALICE, `${E}/${ID}`));
  await expectAllowed('a manager reads one', readAs(MAYA, `${E}/${ID}`));
  await expectAllowed('the owner of the sales side reads one', readAs(SALES, `${E}/${ID}`));
  await expectAllowed('a manager LISTS the register (what the screen reads)', () => fetch(`${FS}/${E}`, { headers: asAccount(MAYA) }));
  await expectAllowed('…ordered and limited, as the first month is found',
    () => fetch(`${FS}/${L}:runQuery`, {
      method: 'POST', headers: asAccount(MAYA),
      body: JSON.stringify({
        structuredQuery: { from: [{ collectionId: 'expenses' }], orderBy: [{ field: { fieldPath: 'date' }, direction: 'DESCENDING' }], limit: 1 },
      }),
    }));
  await expectDenied('⚠️ an employee reads none, though Food cost is shown to employees', readAs(SAM, `${E}/${ID}`));
  await expectDenied('…and lists none', () => fetch(`${FS}/${E}`, { headers: asAccount(SAM) }));
  await expectDenied('the owner of the kitchen writes but reads nothing', readAs(KITCHEN, `${E}/${ID}`));
  await expectDenied('…nor lists', () => fetch(`${FS}/${E}`, { headers: asAccount(KITCHEN) }));
  await expectDenied('another venue reads none', readAs(BOB, `${E}/${ID}`));
  await expectDenied('a signed-out device reads none', () => fetch(`${FS}/${E}/${ID}`, { headers: noAuth() }));
  await seedDoc('locations/main', { name: 'The Italian Club Bakery' });

  // The shape of a document.
  const bad = (label, over, id = hex(40, '1')) => expectDenied(label, () => wholeWrite(`${E}/${id}`, doc(over), asAccount(MAYA)));
  await bad('an id that is not 40 hex', {}, 'not-a-hash');
  await bad('…64 hex is the wrong length', {}, hex(64));
  await bad('…upper case is refused', {}, hex(40, 'A'));
  await bad('a date that is not YYYY-MM-DD', { date: '20/11/2026' });
  await bad('a date that is not a string', { date: 20261120 });
  await bad('a supplier key that is not 40 hex', { supplierKey: 'IT01234567890' });
  await bad('a supplier key of the wrong length', { supplierKey: hex(39) });
  await bad('an empty supplier name', { supplierName: '' });
  await bad('a supplier name over 200', { supplierName: bigString(201) });
  await expectAllowed('…200 is fine', () => wholeWrite(`${E}/${hex(40, '2')}`, doc({ supplierName: bigString(200) }), asAccount(MAYA)));
  await bad('a net that is text', { net: '10' });
  await bad('a net above ten million', { net: 10000001 });
  await bad('a net below minus ten million', { net: -10000001 });
  await expectAllowed('a credit note is a negative net', () => wholeWrite(`${E}/${hex(40, '3')}`, doc({ net: -250.5 }), asAccount(MAYA)));
  await expectAllowed('…and a net of exactly ten million', () => wholeWrite(`${E}/${hex(40, '4')}`, doc({ net: 10000000 }), asAccount(MAYA)));
  await bad('a category that does not exist', { guess: 'drinks' });
  await bad('a category that is not text', { guess: 3 });
  for (const guess of ['ingredients', 'packaging', 'resale', 'energy', 'maintenance', 'services', 'other']) {
    await expectAllowed(`the category «${guess}» is allowed`, () => wholeWrite(`${E}/${hex(40, '5')}`, doc({ guess }), asAccount(MAYA)));
  }
  await bad('an extra key: a VAT number', { vatNumber: 'IT01234567890' });
  await bad('an extra key: the invoice number', { number: 'FT-1' });
  await bad('an extra key: who imported it', { importedBy: 'maya@example.com' });
  for (const key of ['bakery', 'date', 'supplierKey', 'supplierName', 'net', 'guess']) {
    await expectDenied(`a document without ${key}`, () => wholeWrite(`${E}/${hex(40, '6')}`, (({ [key]: _gone, ...rest }) => rest)(doc()), asAccount(MAYA)));
  }

  // A batch of 20, as the import writes them (each document costs its own 2 reads of the rules, within the budget).
  const twenty = Array.from({ length: 20 }, (_, i) => [`${E}/${String(i).padStart(2, '0').repeat(20)}`, doc({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, net: i + 1 })]);
  await expectAllowed('a batch of 20 invoices, as the import writes them', () => batchSet(twenty, asAccount(KITCHEN)));
  await expectAllowed('…the same batch again (a file loaded twice)', () => batchSet(twenty, asAccount(MAYA)));
  await expectDenied('a batch of 20 with ONE bad document writes none', () => batchSet(
    twenty.map(([path, data], i) => [path.replace(/.$/, 'f'), i === 13 ? { ...data, net: 'x' } : data]), asAccount(MAYA)));
  check('…and the good ones of that batch were not written either',
    (await readDoc(`${E}/${'00'.repeat(20).replace(/.$/, 'f')}`)) === null);

  // Tidying by hand.
  await expectAllowed('a manager deletes one', () => deleteWrite(`${E}/${ID}`, asAccount(MAYA)));
  await expectDenied('an employee cannot delete one', () => deleteWrite(`${E}/${hex(40, 'c')}`, asAccount(SAM)));
  await expectDenied('the owner of the kitchen cannot delete one', () => deleteWrite(`${E}/${hex(40, 'c')}`, asAccount(KITCHEN)));
  await expectDenied('another venue cannot delete one', () => deleteWrite(`${E}/${hex(40, 'c')}`, asAccount(BOB)));

  // ── expense-settings/main: the venue's category for each supplier ──
  const settings = (categories, over = {}) => ({ ...stamp, categories, updatedAt: '2026-12-14T10:00:00.000Z', ...over });
  const MAIN = `${S}/main`;
  // What the app does: setDoc(..., { merge: true }) with a nested map, which the SDK sends as one mask path per leaf.
  const leaf = (who, key, value) => pathWrite(MAIN, settings({ [key]: value }), [`categories.${key}`, 'bakery', 'updatedAt'], asAccount(who));
  await expectAllowed('a manager sets a supplier\'s category', () => leaf(MAYA, hex(40, 'b'), 'energy'));
  await expectAllowed('…the owner adds another (a merge keeps the first)', () => leaf(ALICE, hex(40, 'c'), 'other'));
  check('…both are there', JSON.stringify((await readDoc(MAIN))?.fields?.categories ?? '').includes(hex(40, 'b'))
    && JSON.stringify((await readDoc(MAIN))?.fields?.categories ?? '').includes(hex(40, 'c')));
  await expectAllowed('the owner of the sales side too', () => leaf(SALES, hex(40, 'd'), 'services'));
  await expectAllowed('a manager reads it', readAs(MAYA, MAIN));
  await expectAllowed('the owner of the sales side reads it', readAs(SALES, MAIN));
  await expectDenied('an employee reads it not', readAs(SAM, MAIN));
  await expectDenied('the owner of the kitchen reads it not', readAs(KITCHEN, MAIN));
  await expectDenied('another venue reads it not', readAs(BOB, MAIN));
  await expectDenied('an employee writes it not', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 'other' }), asAccount(SAM)));
  await expectDenied('the owner of the kitchen writes it not', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 'other' }), asAccount(KITCHEN)));
  await expectDenied('another venue writes it not', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 'other' }), asAccount(BOB)));
  await expectDenied('a document of another name', () => mergeWrite(`${S}/other`, settings({}), asAccount(MAYA)));
  await expectDenied('another name cannot be read', readAs(MAYA, `${S}/other`));
  await expectDenied('⚠️ a category value that does not exist', () => leaf(MAYA, hex(40, 'e'), 'drinks'));
  await expectDenied('⚠️ …even with good ones beside it (the whole map is judged)', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 'other', [hex(40, 'f')]: 'bogus' }), asAccount(MAYA)));
  await expectAllowed('…the good ones alone go through', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 'other', [hex(40, 'f')]: 'services' }), asAccount(MAYA)));
  await expectDenied('a category value that is not text', () => mergeWrite(MAIN, settings({ [hex(40, 'e')]: 4 }), asAccount(MAYA)));
  await expectDenied('categories that are not a map', () => mergeWrite(MAIN, settings('energy'), asAccount(MAYA)));
  await expectDenied('an extra key', () => mergeWrite(MAIN, settings({}, { note: 'x' }), asAccount(MAYA)));
  await expectDenied('stamped with another venue', () => mergeWrite(MAIN, settings({}, { bakery: 'trattoria-x' }), asAccount(MAYA)));
  await expectDenied('an updatedAt that is not text', () => mergeWrite(MAIN, settings({}, { updatedAt: 5 }), asAccount(MAYA)));
  await expectDenied('an updatedAt over 40', () => mergeWrite(MAIN, settings({}, { updatedAt: bigString(41) }), asAccount(MAYA)));
  await expectDenied('the document is never deleted', () => deleteWrite(MAIN, asAccount(ALICE)));
  await expectAllowed('1000 suppliers fit', () => wholeWrite(`${S}/main`, settings(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [String(i).padStart(40, '0'), 'other']))), asAccount(MAYA)));
  await expectDenied('…1001 do not', () => wholeWrite(`${S}/main`, settings(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [String(i).padStart(40, '0'), 'other']))), asAccount(MAYA)));
}

for (const scenario of [suppliers, ingredients, ingredientPrices, drafts, history, neighbours,
                        locationTree, isolation, configAndLogs, pastries, pastryLogs,
                        products, stocktake, staffCards, clientOrders, orderRequests, awayDays,
                        pushNotifications, feedbackNotes, labelOverrides, todos, bookings, bookingSettings, priceList, deviceCount, errorReports, usageStats,
                        roles, partialOwners, expensesRegister, onboardingCollections]) {
  await scenario();
}

// Leave the emulator holding a world the app can actually be DRIVEN in — data,
// locations AND accounts. Restoring only the data would leave a database where
// no account can sign in, which looks exactly like a broken login.
await wipe();
const { seedDemoWorld } = await import('./seed-emulator.mjs');
await seedDemoWorld();

console.log(`\n${passed} checks passed, ${failures.length} failed.`);
if (failures.length) {
  console.log('\n--- FAILURES ---');
  failures.forEach(f => console.log('  ✖ ' + f));
  process.exit(1);
}
console.log('Every write the app makes is allowed; everything else is refused.\n');
