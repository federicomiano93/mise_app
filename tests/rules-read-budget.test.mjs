// The security rules have a READ BUDGET, and nothing else in this project can see it.
//
// ⚠️ WHY A SEPARATE TEST. tests/rules/firestore-rules-check.mjs runs the real rules
// against the real emulator and is the right tool for "is this allowed?" — but it
// is BLIND to this particular failure, and says so in its own comments: a rule that
// runs out of document reads is refused with 403, and an ordinary refusal is also
// 403. A ruleset that had exhausted its budget would still report every one of its
// 538 checks as passing. So the budget has to be COUNTED, not exercised.
//
// ⚠️ THE THREE FACTS BELOW WERE MEASURED against the Firestore emulator, not
// reasoned about — because a previous note in firestore.rules reasoned about them
// and got them wrong. It described the ruleset as sitting exactly on the limit when
// it had five reads to spare, which is the kind of error that makes the next person
// either panic or stop believing the comments:
//
//   1. The limit is 10 document ACCESSES per rule evaluation.
//      10 different documents pass; 11 are refused.
//   2. It counts CALLS, not distinct documents. Reading the SAME document twice
//      costs two. 5 documents read twice each (10 calls) pass; 6 read twice each
//      (12 calls) are refused, exactly like 11 different documents. This is why
//      `exists(X) && get(X)` is a bug and not a style choice.
//   3. The budget is PER RULE EVALUATION and is NOT shared across the several
//      rules that may match one request. Two matching rules costing 10 accesses
//      each — 20 in total — both evaluate fine.
//
// Fact 3 retires an old warning: a rule answering FALSE does NOT make the next one
// pay again. The ruleset was never one read from breaking.
//
// ⚠️ WHAT IS STILL AT STAKE, since it is not a cliff edge. Every one of these calls
// is BILLED as a document read, on every gated operation, for ever. Halving them
// halves that bill. And the headroom is what lets the next feature add a read
// without anyone having to rediscover all of the above.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RULES = readFileSync(join(ROOT, 'firestore.rules'), 'utf8');

// A commented-out get() costs nothing, so comments go before anything is counted.
const CODE = RULES.split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n');

// Pull one `function name(...) { ... }` body out, brace-matched so a nested block
// cannot end it early.
function bodyOf(name) {
  const start = CODE.indexOf(`function ${name}(`);
  if (start === -1) return null;
  const open = CODE.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) return CODE.slice(open + 1, i);
  }
  return null;
}

// Every document access in a piece of rules code, as {kind, path}.
//
// ⚠️ THE PARENTHESES MUST BE BALANCED, not matched to the first `)`. Every path in
// this ruleset contains `$(database)` and most contain `$(request.auth.uid)`, so a
// lazy `[^)]*` stops inside the first interpolation and returns the same stub for
// EVERY access — which makes two reads of two DIFFERENT documents look like one
// document read twice, and fails an innocent helper.
function accessesIn(text) {
  const out = [];
  for (const m of text.matchAll(/\b(get|exists|getAfter)\s*\(/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const from = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
      i++;
    }
    if (depth !== 0) continue;
    const path = text.slice(from, i - 1).replace(/\s+/g, '');
    if (path.startsWith('/databases/')) out.push({ kind: m[1], path });
  }
  return out;
}

const costOf = name => accessesIn(bodyOf(name)).length;

// The helpers that read documents. Each cost is pinned individually, so a
// regression names the function it happened in instead of a total that moved.
const HELPERS = { member: 1, sectionOn: 1, roleIn: 1, orderClientOf: 1, cardAccess: 2 };

test('the helpers this test is about still exist, so it cannot pass by finding nothing', () => {
  for (const name of Object.keys(HELPERS)) {
    assert.ok(bodyOf(name), `firestore.rules has no function ${name}() — this test is checking nothing`);
  }
  assert.ok(accessesIn(CODE).length > 0, 'no document accesses found at all — the parser has stopped matching');
});

test('the access parser reads a whole interpolated path, not a stub', () => {
  // Guards the parser itself: the bug it is written against is silent, and a
  // truncated path would make every check below compare the wrong things.
  const paths = accessesIn(bodyOf('member')).map(a => a.path);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /^\/databases\/\$\(database\)\/documents\/users\/\$\(request\.auth\.uid\)$/,
    `parsed "${paths[0]}" — expected the complete users/{uid} path`);
});

test('⚠️ a money card\'s gate costs two reads — users and locations, each once — and never more', () => {
  // cardAccess() binds users/{uid} and locations/{lid} once and reuses them; the two
  // stocktake helpers call it ONCE each. Written as canManage() || (canUse() && …) the
  // employee's path would have cost 6.
  const paths = accessesIn(bodyOf('cardAccess')).map(a => a.path);
  assert.deepEqual(paths.sort(), [
    '/databases/$(database)/documents/locations/$(lid)',
    '/databases/$(database)/documents/users/$(request.auth.uid)',
  ]);
  for (const name of ['stocktakeMayRead', 'stocktakeMayWrite']) {
    const body = bodyOf(name);
    assert.ok(body, `firestore.rules has no function ${name}()`);
    assert.equal(accessesIn(body).length, 0, `${name}() must not read a document of its own`);
    assert.equal((body.match(/\bcardAccess\(/g) || []).length, 1, `${name}() must ask cardAccess() exactly once`);
  }
});

test('every document-reading helper costs exactly one read', () => {
  for (const [name, budget] of Object.entries(HELPERS)) {
    assert.equal(costOf(name), budget,
      `${name}() makes ${costOf(name)} document accesses, expected ${budget}. ` +
      'Firestore charges per CALL: exists(X) && get(X) on one document costs TWO. ' +
      'Use a single get() and compare against null — get() on a missing document ' +
      'returns null, it does not raise.');
  }
});

test('no helper reads the same document twice', () => {
  for (const name of Object.keys(HELPERS)) {
    const seen = new Set();
    for (const { path } of accessesIn(bodyOf(name))) {
      assert.ok(!seen.has(path),
        `${name}() reads ${path} more than once. Each call is charged and billed ` +
        'separately — bind it once and reuse it.');
      seen.add(path);
    }
  }
});

test('exists() is not reintroduced beside a get() on the same document', () => {
  const pairs = [];
  for (const name of Object.keys(HELPERS)) {
    const kinds = new Map();
    for (const { kind, path } of accessesIn(bodyOf(name))) {
      if (!kinds.has(path)) kinds.set(path, new Set());
      kinds.get(path).add(kind);
    }
    for (const [path, set] of kinds) {
      if (set.has('exists') && set.has('get')) pairs.push(`${name}(): ${path}`);
    }
  }
  assert.deepEqual(pairs, [],
    `exists() and get() are both called on the same document here: ${pairs.join(', ')}. ` +
    'That is two charged reads for one document; one get() and a null check does it.');
});

test('the most expensive gated rule stays well inside the budget of 10', () => {
  // canManage() is the deepest path a request can take: it calls canUse(), which
  // reads through roleIn() and sectionOn(), and then roleIn() again.
  const cost = costOf('roleIn') + costOf('sectionOn') + costOf('roleIn');

  assert.equal(cost, 3,
    `a canManage()-gated rule now costs ${cost} reads, not 3. That is not automatically ` +
    'wrong — the measured limit is 10 — but it is paid on every gated operation and ' +
    'billed every time, so it should be a decision and not a surprise. If the new cost ' +
    'is intended, run `npm run test:rules:emulated` and update this number.');

  assert.ok(cost <= 6,
    `a canManage()-gated rule costs ${cost} of the 10 reads a rule evaluation is allowed. ` +
    'Past 6 there is no room for the next feature, and the failure when it runs out is a ' +
    '403 that looks exactly like an ordinary refusal.');
});

// ⚠️ canUse() IS ON NEARLY EVERY RULE OF THE FILE, so one more read here is billed on nearly
// every operation of every phone. Each helper hands the value it read to a second function,
// which is what lets it ask the value and the section with one read of each document.
for (const [helper, inner, section] of [
  ['canUse', 'canUseAs', true],
  ['worksOnClients', 'worksOnClientsAs', true],
  ['managesClients', 'managesClientsAs', true],
  ['writesCalculatorConfig', 'writesCalculatorConfigAs', true],
  // Mise 2's customer bookings (18 Nov 2026): canUseAs() plus the kitchen owner's refusal, on the value already read.
  ['usesBookings', 'usesBookingsAs', false],
  // Bookings settings (18 Nov 2026): usesBookingsAs() plus runsThePlace(), on the same value.
  ['managesBookings', 'managesBookingsAs', false],
]) {
  test(`⚠️ ${helper}() costs 2 reads: users/{uid} once and locations/{lid} once`, () => {
    const outer = bodyOf(helper);
    const body = bodyOf(inner);
    assert.ok(outer && body, `firestore.rules has no ${helper}() or ${inner}()`);
    assert.equal(accessesIn(outer).length + accessesIn(body).length, 0, 'it reads through the helpers, never by itself');
    assert.equal((outer.match(/\broleIn\(/g) || []).length, 1, `${helper}() must read the value once`);
    assert.equal((body.match(/\bsectionOn\(/g) || []).length, section ? 1 : 0, `${inner}() must ask the section once`);
    assert.doesNotMatch(outer + body, /\bmember\(|\bcardAccess\(/,
      'a member() here would be a third read of the same two documents');
  });
}

test('managesPrices() costs what cardAccess() costs, and the weighing door 3', () => {
  assert.match(bodyOf('managesPrices'), /cardAccess\(lid, 'foodcost', 'prices'\)/);
  assert.equal((bodyOf('managesPrices').match(/\bcardAccess\(/g) || []).length, 1);
  const door = bodyOf('weighsRecipeLoss');
  assert.equal((door.match(/\broleIn\(/g) || []).length, 1);
  assert.equal((door.match(/\bsectionOn\(/g) || []).length, 2);
});

test('the feedback create rule costs exactly 2 reads — member()\'s users get and one locations get', () => {
  const MATCH = 'match /feedback/{id}';
  const start = CODE.indexOf(MATCH);
  assert.notEqual(start, -1, 'firestore.rules has no match /feedback/{id} — this test is checking nothing');
  const open = CODE.indexOf('{', start + MATCH.length);
  let depth = 0;
  let end = -1;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
  }
  const block = CODE.slice(open + 1, end);
  const own = accessesIn(block).map(a => a.path);
  assert.deepEqual(own, ['/databases/$(database)/documents/locations/$(lid)'],
    'the feedback rule must read locations/{lid} exactly once itself');
  assert.match(block, /\bmember\(lid\)/, 'the feedback rule must go through member(lid)');
  assert.equal(accessesIn(bodyOf('stampedFor')).length, 0, 'stampedFor() must not read a document');
  assert.equal(costOf('member') + own.length, 2, 'the feedback create rule must cost exactly 2 document reads');
});

test('the devices create/update rule costs exactly 1 read — member()\'s users get, nothing else', () => {
  const MATCH = 'match /devices/{id}';
  const start = CODE.indexOf(MATCH);
  assert.notEqual(start, -1, 'firestore.rules has no match /devices/{id} — this test is checking nothing');
  const open = CODE.indexOf('{', start + MATCH.length);
  let depth = 0;
  let end = -1;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
  }
  const block = CODE.slice(open + 1, end);
  assert.deepEqual(accessesIn(block), [], 'the devices rule must not read a document itself');
  assert.match(block, /\bmember\(lid\)/, 'the devices rule must go through member(lid)');
  assert.equal(accessesIn(bodyOf('stampedFor')).length, 0, 'stampedFor() must not read a document');
  assert.equal(costOf('member'), 1, 'member() must cost exactly one read for this to hold');
  assert.equal(costOf('member') + accessesIn(block).length, 1, 'the devices rule must cost exactly 1 document read');
});

test('the todos rules cost exactly 1 read — member() reads users/{uid}, nothing else (Mise 2 «Da fare»)', () => {
  const MATCH = 'match /todos/{id}';
  const start = CODE.indexOf(MATCH);
  assert.notEqual(start, -1, 'firestore.rules has no match /todos/{id} — this test is checking nothing');
  const open = CODE.indexOf('{', start + MATCH.length);
  let depth = 0;
  let end = -1;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
  }
  const block = CODE.slice(open + 1, end);
  // The block's own shape helper is inside it, so this counts it too.
  assert.deepEqual(accessesIn(block), [], 'the todos rules must not read a document themselves');
  assert.match(block, /\bmember\(lid\)/, 'the todos rules must go through member(lid)');
  assert.doesNotMatch(block, /\bcanUse\(|\bcanManage\(/, 'the to-do list is every member\'s, behind no section or role');
  assert.equal(costOf('member') + accessesIn(block).length, 1, 'every todos rule must cost exactly 1 document read');
});

test('the errors create rule costs exactly 1 read — member()\'s users get, nothing else', () => {
  const MATCH = 'match /errors/{id}';
  const start = CODE.indexOf(MATCH);
  assert.notEqual(start, -1, 'firestore.rules has no match /errors/{id} — this test is checking nothing');
  const open = CODE.indexOf('{', start + MATCH.length);
  let depth = 0;
  let end = -1;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
  }
  const block = CODE.slice(open + 1, end);
  assert.deepEqual(accessesIn(block), [], 'the errors rule must not read a document itself');
  assert.match(block, /\bmember\(lid\)/, 'the errors rule must go through member(lid)');
  assert.equal(accessesIn(bodyOf('stampedFor')).length, 0, 'stampedFor() must not read a document');
  assert.equal(costOf('member'), 1, 'member() must cost exactly one read for this to hold');
  assert.equal(costOf('member') + accessesIn(block).length, 1, 'the errors rule must cost exactly 1 document read');
});

test('the usage create/update rule costs exactly 1 read — member()\'s users get, nothing else', () => {
  const MATCH = 'match /usage/{id}';
  const start = CODE.indexOf(MATCH);
  assert.notEqual(start, -1, 'firestore.rules has no match /usage/{id} — this test is checking nothing');
  const open = CODE.indexOf('{', start + MATCH.length);
  let depth = 0;
  let end = -1;
  for (let i = open; i < CODE.length; i++) {
    if (CODE[i] === '{') depth++;
    else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
  }
  const block = CODE.slice(open + 1, end);
  assert.deepEqual(accessesIn(block), [], 'the usage rule must not read a document itself');
  assert.match(block, /\bmember\(lid\)/, 'the usage rule must go through member(lid)');
  assert.equal(accessesIn(bodyOf('stampedFor')).length, 0, 'stampedFor() must not read a document');
  assert.equal(costOf('member'), 1, 'member() must cost exactly one read for this to hold');
  assert.equal(costOf('member') + accessesIn(block).length, 1, 'the usage rule must cost exactly 1 document read');
});

test('the bookings price list costs at most 4 reads: usesBookings() 2 and cardAccess() 2, each asked once (bookings step 2)', () => {
  const MATCH = 'match /price-list/{listId}';
  const at = CODE.indexOf(MATCH);
  assert.ok(at > 0, 'firestore.rules has no price-list block');
  const block = CODE.slice(at, CODE.indexOf('allow delete', at));
  const read = block.slice(block.indexOf('allow read'), block.indexOf('allow create'));
  assert.equal((read.match(/\busesBookings\(/g) || []).length, 1);
  assert.equal((read.match(/\bcardAccess\(/g) || []).length, 1);
  assert.equal(accessesIn(block).length, 0, 'it reads through the helpers, never by itself');
  const write = block.slice(block.indexOf('allow create'));
  assert.equal((write.match(/\bcardAccess\(/g) || []).length, 1);
  assert.doesNotMatch(write, /\bcanManage\(|\bmember\(/);
});

test('the costs register costs 2 reads on every rule: cardAccess() or managesPrices(), asked once, nothing read by itself (Spese)', () => {
  for (const MATCH of ['match /expenses/{id}', 'match /expense-settings/{sid}']) {
    const at = CODE.indexOf(MATCH);
    assert.ok(at > 0, `firestore.rules has no ${MATCH} — this test is checking nothing`);
    const open = CODE.indexOf('{', at + MATCH.length);
    let depth = 0;
    let end = -1;
    for (let i = open; i < CODE.length; i++) {
      if (CODE[i] === '{') depth++;
      else if (CODE[i] === '}' && --depth === 0) { end = i; break; }
    }
    const block = CODE.slice(open + 1, end);
    assert.deepEqual(accessesIn(block), [], `${MATCH} must read through the helpers, never by itself`);
    assert.doesNotMatch(block, /\bcanManage\(|\bcanUse\(|\bmember\(/, `${MATCH} must not add a second helper to the budget`);
    const rules = block.split(/\n\s*allow /).slice(1);
    assert.ok(rules.length >= 2, `${MATCH} has no allow rules`);
    for (const rule of rules.filter(r => !/^delete: if false/.test(r))) {
      const asks = (rule.match(/\bcardAccess\(/g) || []).length + (rule.match(/\bmanagesPrices\(/g) || []).length;
      assert.equal(asks, 1, `${MATCH}: every allow rule asks exactly one access helper`);
    }
  }
  assert.equal(costOf('cardAccess'), 2);
  assert.equal((bodyOf('managesPrices').match(/\bcardAccess\(/g) || []).length, 1, 'managesPrices() is one cardAccess() call: 2 reads');
});

test('the recipes create/update rule asks canManage exactly ONCE, so its worst case is canUse 2 + canManage 3 = 5 of 10 (allergen book)', () => {
  // ⚠️ `archived` and `inBook` are both «for whoever runs the place», asked only when the flag
  // MOVES. They share ONE combined clause on purpose: two separate `|| canManage(...)` clauses
  // would cost 2 + 3 + 3 = 8 in the worst case and leave no room for the next flag.
  const MATCH = 'match /recipes/{id}';
  const at = CODE.indexOf(MATCH);
  assert.ok(at > 0, 'firestore.rules has no match /recipes/{id} — this test is checking nothing');
  const from = CODE.indexOf('allow create, update', at);
  const to = CODE.indexOf('allow update', from + 1);
  assert.ok(from > 0 && to > from, 'the recipes create/update rule was not found');
  const rule = CODE.slice(from, to);
  assert.equal((rule.match(/\bcanManage\(/g) || []).length, 1, 'canManage must be asked once, for both flags together');
  assert.equal((rule.match(/\bcanUse\(/g) || []).length, 1);
  assert.match(rule, /get\('inBook', false\)/, 'the inBook flag must be part of the combined clause');
  assert.equal(accessesIn(rule).length, 0, 'the rule reads through the helpers, never by itself');
});
