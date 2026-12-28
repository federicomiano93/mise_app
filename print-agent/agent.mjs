// agent.mjs — the program on the shop computer that turns queued labels into paper.
//
// ⚠️⚠️ THIS IS THE ONLY WAY A PHONE CAN PRINT TO A PRINTER ON A CABLE. No browser on
// any phone can reach a printer attached to a different machine; that is a fact about
// phones and no amount of app can change it. So the phone writes a job to Firestore
// and this program, running where the printer is plugged in, takes it and prints it.
//
// ⚠️ ZERO DEPENDENCIES, ON PURPOSE. It is plain Node — global fetch, node:net,
// node:child_process — and there is no package.json and no node_modules. The
// alternative was the Firebase SDK, which would have put a dependency tree on a shop
// computer that nobody will ever update. This repository's rule is that a new
// dependency is a decision to escalate rather than to make, and this one turned out
// not to be needed at all.
//
// ⚠️ WHAT THAT COSTS, STATED AS A NUMBER (P14): with no SDK there is no live
// listener, so the queue is POLLED. Idle it asks every 15 seconds — about 5 800
// reads a day against a free allowance of 50 000 — and speeds up to every 3 seconds
// for ten minutes after it sees work, so printing feels immediate when somebody is
// actually printing. POLL_IDLE_MS below is the dial if that ever needs turning down.
//
// ⚠️ IT SIGNS IN AS AN ORDINARY EMPLOYEE, never with a service account. A service
// account key on a shop computer would bypass every Firestore rule in the database;
// this account can do what any employee's phone on the counter can do, and no more.
// ⚠️ THAT IS STILL A LOT (security audit, 2 Nov 2026): an employee saves doughs,
// orders and recipes, not only labels. So the settings file holding its password is a
// real login, and is treated as one — outside the repository, never in a shared temp
// folder, and readable by this computer's user alone (see configPath and loadConfig).
//
// Run it:   node print-agent/agent.mjs
// Set it up: see print-agent/README.md

import { readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { writeFile, unlink, mkdtemp } from 'node:fs/promises';
import { tmpdir, hostname, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import net from 'node:net';

import { printChecked } from './zebra-status.mjs';
import {
  canMove, nextJob, expiredJobs, isSingleLabel, HEARTBEAT_MS,
} from '../js/print-queue-model.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

// 1.0.1: labels sent as UTF-8 (14 Oct 2026). 1.1.0: the image label (^GF Z64) and the darkness setting (26 Oct
// 2026) — Mise 2 offers the queue for an image label only to an agent at 1.1.0 or later (shared/src/image-label-print.ts).
// 1.2.0: a network printer is asked how it is (zebra-status.mjs), and a label nobody took for ten minutes is dropped.
const VERSION = '1.2.0';
const POLL_IDLE_MS = 15000;
const POLL_BUSY_MS = 3000;
// Quick for ten minutes after seeing work: labels are printed in bursts, and the second one should not wait 15 seconds.
const BUSY_FOR_MS = 10 * 60 * 1000;

// ⚠️⚠️ A LABEL NOBODY PRINTED IS THROWN AWAY, NOT KEPT FOR TOMORROW (28 Dec 2026). The queue's own limit is 24 hours: a
// label asked for in the evening with this computer off came out by itself in the morning. The app withdraws its own
// job after a minute (app/src/labels/usePrintJob.ts); this is for the phone that was closed before it could.
const JOB_TTL_MS = 10 * 60 * 1000;
const CLEANUP_EVERY_MS = 30 * 60 * 1000;

// ── Where the credentials live ───────────────────────────────────────────────
//
// ⚠️⚠️ OUTSIDE THIS REPOSITORY, ALWAYS. GitHub Pages serves everything in the repo,
// so a credentials file that drifted in here would publish an account password on
// the web the moment somebody committed it. The default is under LOCALAPPDATA and
// it is not a suggestion.
//
// ⚠️ NEVER THE TEMP FOLDER (security audit, 2 Nov 2026). The last fallback used to be
// tmpdir(), which on a Mac or Linux machine with neither variable set is /tmp: shared
// by every account on the computer, so another user could read the password there or
// plant a settings file of their own. ~/.config is the user's own.
function configPath() {
  if (process.env.MISE_AGENT_CONFIG) return process.env.MISE_AGENT_CONFIG;
  const base = process.env.LOCALAPPDATA || process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(base, 'Mise', 'print-agent.json');
}

// ⚠️ A PASSWORD FILE OTHER ACCOUNTS CAN READ IS REFUSED, on Mac and Linux. Windows
// keeps %LOCALAPPDATA% private to the user already, and its mode bits mean nothing,
// so the check is skipped there. The fix is one command, and the message says it.
function refuseIfShared(path) {
  if (process.platform === 'win32') return;
  let mode;
  try { mode = statSync(path).mode; } catch { return; }
  if (mode & 0o077) {
    die(`${path} can be read or changed by other accounts on this computer, and it holds a password.\n`
      + `Run:  chmod 600 "${path}"  and start the agent again.`);
  }
}

function loadConfig() {
  const path = configPath();
  refuseIfShared(path);
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (e) {
    die(`No settings file at ${path}.\nCopy print-agent/print-agent.example.json there and fill it in.`);
  }
  let cfg;
  try { cfg = JSON.parse(raw); } catch { die(`${path} is not valid JSON.`); }   // never e.message: it can quote the password

  for (const key of ['email', 'password', 'locationId', 'printer']) {
    if (!cfg[key]) die(`${path} is missing "${key}".`);
  }
  const mode = cfg.printer.mode;
  if (mode !== 'share' && mode !== 'tcp') {
    die(`printer.mode must be "share" (a printer on this computer) or "tcp" (one on the network).`);
  }
  if (mode === 'share' && !cfg.printer.target) die('printer.target is missing — e.g. "\\\\\\\\THIS-PC\\\\ZEBRA".');
  if (mode === 'tcp' && !cfg.printer.host) die('printer.host is missing — the printer\'s address on the network.');
  if (![undefined, true, false].includes(cfg.printer.checkStatus)) die('printer.checkStatus must be true or false, or left out.');
  if (darknessOf(cfg.printer) === undefined) die('printer.darkness must be a whole number from 0 to 30, or left out.');
  return cfg;
}

// ⚠️ THE PROJECT'S OWN PUBLIC CONFIG IS READ OUT OF THE APP, NOT COPIED HERE. Two
// copies of an api key is two things to change when a project moves, and the one
// that gets forgotten is the one on a computer in a back room. Each field is pulled
// with its own narrow pattern and a named failure, rather than by parsing the whole
// object — a parser that half-works would hand this program a wrong project id and
// it would fail as «permission denied», which explains nothing.
//
// ⚠️ PRODUCTION'S BLOCK, BY NAME — never the hostname switch. Since the preview project
// (30 Sep 2026) the app's config lives in js/firebase-target.js, which also holds the
// preview project's; a web page picks one by its address, but this program has no address,
// and configForHost() would hand it the PREVIEW project: labels queued in the shop would
// never print. So it reads the PRODUCTION_CONFIG block only, as text (no import: the shop
// computer's Node need not understand the app's module syntax).
// tests/print-agent-config.test.mjs pins it.
function readAppConfig() {
  const file = join(REPO, 'js', 'firebase-target.js');
  const src = readFileSync(file, 'utf8');
  const start = src.indexOf('export const PRODUCTION_CONFIG');
  const block = start < 0 ? '' : src.slice(start, src.indexOf('});', start));
  if (!block) die('Could not find PRODUCTION_CONFIG in js/firebase-target.js — has that file changed shape?');
  const one = (field) => {
    const m = block.match(new RegExp(`${field}:\\s*"([^"]+)"`));
    if (!m) die(`Could not find ${field} in PRODUCTION_CONFIG (js/firebase-target.js) — has that file changed shape?`);
    return m[1];
  };
  return { apiKey: one('apiKey'), projectId: one('projectId') };
}

// ── Signing in ───────────────────────────────────────────────────────────────

async function signIn({ apiKey }, { email, password }) {
  const r = await fetch(`${authBase()}/accounts:signInWithPassword?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body = await r.json();
  if (!r.ok) die(`Sign-in refused: ${body.error && body.error.message}`);
  return {
    uid: body.localId,
    idToken: body.idToken,
    refreshToken: body.refreshToken,
    // ⚠️ REFRESHED EARLY, NOT ON EXPIRY. A token that expires mid-print turns one
    // label into a permission error, and this program is meant to run for months.
    expiresAt: Date.now() + (Number(body.expiresIn || 3600) - 300) * 1000,
  };
}

async function freshToken({ apiKey }, session) {
  if (Date.now() < session.expiresAt) return session;
  const r = await fetch(`${tokenBase()}/token?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(session.refreshToken)}`,
  });
  const body = await r.json();
  if (!r.ok) die(`Could not refresh the sign-in: ${body.error && body.error.message}`);
  session.idToken = body.id_token;
  session.refreshToken = body.refresh_token;
  session.expiresAt = Date.now() + (Number(body.expires_in || 3600) - 300) * 1000;
  return session;
}

// ── Talking to Firestore over REST ───────────────────────────────────────────
//
// The SDK's shapes by hand: a document is { fields: { name: { stringValue } } }.
// Only the four types this program uses are handled, and anything else is left
// alone rather than guessed at.

const encode = (v) => {
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { nullValue: null };
};

const decode = (f) => {
  if (!f) return null;
  if ('stringValue' in f) return f.stringValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return f.doubleValue;
  return null;
};

const toDoc = (fields) => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, encode(v)]));
const fromDoc = (d) => Object.fromEntries(Object.entries((d && d.fields) || {}).map(([k, v]) => [k, decode(v)]));

// ⚠️⚠️ THE EMULATOR SWITCH, AND IT EXISTS BECAUSE OF A LESSON THIS PROJECT HAS
// ALREADY PAID FOR THREE TIMES. Without it the only way to try this program is
// against the REAL database — the same trap as the Cloud Functions calls that ran
// against production from a page whose console said «LOCAL EMULATOR mode». Set
// MISE_AGENT_EMULATOR=127.0.0.1:8080 (and 9099 for auth) and nothing here can reach
// Google at all.
//
// ⚠️ IT IS AN ENVIRONMENT VARIABLE, NEVER A SETTING IN THE FILE. A settings file is
// copied from machine to machine; a shop computer that inherited «emulator» from
// somebody's test would print nothing and explain nothing.
const EMULATOR = process.env.MISE_AGENT_EMULATOR || '';
const AUTH_EMULATOR = process.env.MISE_AGENT_AUTH_EMULATOR || '';

function api(cfg) {
  const base = EMULATOR
    ? `http://${EMULATOR}/v1`
    : 'https://firestore.googleapis.com/v1';
  return `${base}/projects/${cfg.projectId}/databases/(default)/documents`;
}

function authBase() {
  return AUTH_EMULATOR
    ? `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1`
    : 'https://identitytoolkit.googleapis.com/v1';
}

function tokenBase() {
  return AUTH_EMULATOR
    ? `http://${AUTH_EMULATOR}/securetoken.googleapis.com/v1`
    : 'https://securetoken.googleapis.com/v1';
}

async function call(url, session, init = {}) {
  const r = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.idToken}`,
      ...(init.headers || {}),
    },
  });
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (e) { body = { raw: text }; }
  return { ok: r.ok, status: r.status, body };
}

// ── The queue ────────────────────────────────────────────────────────────────

async function listJobs(app, cfg, session) {
  const url = `${api(app)}/locations/${cfg.locationId}/print-jobs?pageSize=50`;
  const { ok, body, status } = await call(url, session);
  if (!ok) throw new Error(`could not read the queue (${status}): ${body && body.error && body.error.message}`);
  return (body.documents || []).map(jobFromDoc);
}

// ⚠️ A JOB'S AGE IS THE SERVER'S, not the phone's: `createdAt` is written by the device that asked, and with a limit of ten
// minutes a tablet whose clock is slow would have every label thrown away before it printed.
function jobFromDoc(d) {
  const job = { _name: d.name, _updateTime: d.updateTime, ...fromDoc(d) };
  return d.createTime ? { ...job, createdAt: d.createTime } : job;
}

// ⚠️⚠️ THE CLAIM IS CONDITIONAL, AND THIS IS WHAT STOPS A LABEL PRINTING TWICE.
// The write carries the document's updateTime as a precondition: if another agent
// touched it first, the server refuses this one outright. The security rules refuse
// queued→claimed from anything that is no longer queued as well — two locks, because
// the failure they prevent is a duplicate allergen label on somebody's food, and the
// program on the other side of the race is one nobody is watching.
// ⚠️⚠️ IT GOES THROUGH :commit AND NOT THROUGH A REST PATCH, AND BOTH REASONS COST
// AN AFTERNOON TO FIND. A `PATCH …?currentDocument.updateTime=…`:
//
//   1. IGNORED THE PRECONDITION ENTIRELY. The server answered «the stored version
//      does not match the required base version (0)» — the timestamp never reached
//      it, so the one lock against two agents printing the same label was not there
//      at all, and nothing said so.
//   2. WAS EVALUATED AS A **CREATE** as well as an update, because a PATCH on a path
//      may create. That ran this collection's create rule against a document that
//      already existed and produced an EVALUATION ERROR — which comes back as 403,
//      indistinguishable from an ordinary refusal. Hours of «why can the agent not
//      claim a job» that had nothing to do with permissions.
//
// The :commit endpoint takes the precondition as a structured field, is unambiguously
// an update, and was proved against the emulator three ways: a stale precondition is
// refused, the current one succeeds, and a second agent using the same one is refused.
async function commitWrite(app, session, write) {
  const root = api(app).replace(/\/documents$/, '');
  const { ok, status, body } = await call(`${root}/documents:commit`, session, {
    method: 'POST',
    body: JSON.stringify({ writes: [write] }),
  });
  return { ok, status, body };
}

async function claim(app, session, job, uid) {
  if (!canMove(job.status, 'claimed')) return false;
  const { ok, status } = await commitWrite(app, session, {
    update: {
      name: job._name,
      fields: toDoc({ status: 'claimed', claimedBy: uid, claimedAt: new Date().toISOString() }),
    },
    updateMask: { fieldPaths: ['status', 'claimedBy', 'claimedAt'] },
    // ⚠️ THE LOCK. If another agent touched the document first its version has moved
    // and this write is refused outright.
    currentDocument: { updateTime: job._updateTime },
  });
  // ⚠️ A REFUSED PRECONDITION IS THE SYSTEM WORKING, not an error to report or
  // retry: it means the other agent got there first and is printing it.
  if (!ok && (status === 400 || status === 409 || status === 412)) return false;
  if (!ok) throw new Error(`could not claim a job (${status})`);
  return true;
}

// `confirmed`: the printer itself counted the label out (a network printer, zebra-status.mjs). Never set for a share,
// where «done» only means the bytes were handed over.
async function finish(app, session, job, ok, error, confirmed = false) {
  const fields = ok
    ? { status: 'done', ...(confirmed ? { confirmed: true } : {}) }
    : { status: 'failed', error: String(error).slice(0, 500) };
  await commitWrite(app, session, {
    update: { name: job._name, fields: toDoc(fields) },
    updateMask: { fieldPaths: Object.keys(fields) },
    currentDocument: { exists: true },
  });
}

// ⚠️⚠️ WHAT HAPPENED ON PAPER IS NOT CHANGED BY A NETWORK THAT DROPS WHILE IT IS WRITTEN DOWN (28 Dec 2026): a label that is
// out must never end up «failed», or somebody prints it again. So the writing is tried again by itself, and when it cannot
// be done the job stays «claimed»: the app then says it does not know, which is the truth.
async function report(write, waits = [1000, 3000, 6000, 10000]) {
  for (const ms of [...waits, null]) {
    try { await write(); return true; } catch { if (ms !== null) await new Promise(r => setTimeout(r, ms)); }
  }
  return false;
}

// ⚠️ A PRINTED JOB IS CLEARED AWAY (an unbounded queue is unbounded reads), BUT A MINUTE LATER: deleted at once, a phone whose
// Wi-Fi blinked would find it gone and could not tell printed from failed. A failed one stays until the sweep, so its reason
// can still be read.
const KEEP_DONE_MS = 60 * 1000;
const printed = [];
async function clearPrinted(app, session, now = Date.now()) {
  while (printed.length > 0 && now - printed[0].at > KEEP_DONE_MS) {
    await commitWrite(app, session, { delete: printed[0].name });
    printed.shift();
  }
}

// expiredJobs also names every job just finished, whose outcome a phone may still be reading: only the old ones go.
function oldJobs(jobs, now) {
  return expiredJobs(jobs, now, JOB_TTL_MS).filter((job) => {
    const made = Date.parse(job.createdAt);
    return !Number.isFinite(made) || now - made > JOB_TTL_MS;
  });
}

async function sweep(app, cfg, session, jobs) {
  for (const job of oldJobs(jobs, Date.now())) {
    await commitWrite(app, session, { delete: job._name });
  }
}

// ── Saying «I am here» ───────────────────────────────────────────────────────
//
// ⚠️ THE PHONE MUST BE TOLD, NOT LEFT TO GUESS (P17). Somebody at the counter who
// taps Print and sees nothing has no way to tell a slow network from a computer that
// was switched off last night. This is what lets the app say which, before the tap.
async function beat(app, cfg, session, agentId, printerName) {
  const path = `locations/${cfg.locationId}/print-agents/${agentId}`;
  await call(`${api(app)}/${path}`, session, {
    method: 'PATCH',
    body: JSON.stringify({
      fields: toDoc({
        bakery: cfg.locationId,
        lastSeenAt: new Date().toISOString(),
        printer: printerName,
        version: VERSION,
      }),
    }),
  });
}

// ── Putting bytes on paper ───────────────────────────────────────────────────

// ⚠️⚠️ UTF-8, BECAUSE THE LABEL SAYS SO. Every job opens with ^CI28, which tells the
// printer to read the bytes that follow as UTF-8 (js/catalogue/label-zpl.js). Until
// 14 Oct 2026 both paths below wrote the text as 'binary' (latin1): «Può» went out
// as 50 75 F2 instead of 50 75 C3 B2, so every accented word printed wrong, and €
// or œ — outside latin1 — lost their high byte entirely. The encoding here and the
// ^CI28 there are one decision; change neither alone.
//
// ⚠️ IT ALSO KEEPS THE LABEL FILTER HONEST. latin1 kept only the low byte of each
// character, so «ž» (U+017E) left as 0x7E — a ~ — and «Ş» as 0x5E — a ^: a job that
// isSingleLabel() passed could reach the printer carrying a control command. In
// UTF-8 every byte of a non-ASCII character is 0x80 or above, so what the filter
// reads is what the printer reads.
const labelBytes = (text) => Buffer.from(String(text), 'utf8');

// ⚠️⚠️ THE DARKNESS COMES FROM THIS COMPUTER'S SETTINGS, NEVER FROM A JOB. The owner's own
// image-label script starts with ~SD28, but a tilde is a CONTROL command and the queue
// refuses every one (the rules and isSingleLabel): anybody who can queue a label could
// otherwise send any control command. So the setting lives here, in `printer.darkness`
// (0–30, Zebra's scale), and is sent in front of EVERY job. A Zebra keeps the darkness
// until it is switched off, so it is the printer's setting, not one label's: the text
// labels printed after an image label come out at the same darkness — said in the README.
// Left out, nothing is sent and the printer keeps its own.
//
// null = not set; undefined = set to something that is not a darkness (loadConfig stops).
function darknessOf(printer) {
  const value = printer ? printer.darkness : undefined;
  if (value === undefined || value === null) return null;
  return Number.isInteger(value) && value >= 0 && value <= 30 ? value : undefined;
}

// What goes to the printer for one job: the darkness first, when this computer sets one.
function jobText(printer, payload) {
  const darkness = darknessOf(printer);
  return typeof darkness === 'number' ? `~SD${String(darkness).padStart(2, '0')}\n${payload}` : String(payload);
}

// A printer on this computer, shared so raw bytes can be written to it.
//
// ⚠️⚠️ RAW, WHICH IS THE WHOLE POINT — a Windows driver would RASTERISE the ZPL and
// print a page of the codes as text. Sharing the printer and copying bytes to the
// share bypasses the driver's rendering, which is why the README asks for a share
// rather than a printer name.
//
// ⚠️ AND THE EXIT CODE IS CHECKED. A copy to a share that does not exist fails
// quietly enough to look like success if nobody asks — "the network path was not
// found" goes to stderr and the job would otherwise be marked printed.
async function printToShare(target, text) {
  const dir = await mkdtemp(join(tmpdir(), 'mise-label-'));
  const file = join(dir, 'label.zpl');
  await writeFile(file, labelBytes(text));
  try {
    await new Promise((resolve, reject) => {
      const p = spawn('cmd.exe', ['/c', 'copy', '/b', file, target], { windowsHide: true });
      let err = '';
      p.stderr.on('data', d => { err += d.toString(); });
      p.stdout.on('data', d => { err += d.toString(); });
      p.on('error', reject);
      p.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`copy to ${target} failed (${code}): ${err.trim()}`));
      });
    });
  } finally {
    await unlink(file).catch(() => {});
  }
}

// A printer with its own address on the network, on the port every label printer
// listens on. Node can open this socket; no browser can, which is half the reason
// this program exists.
function printToTcp(host, port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: port || 9100 });
    const fail = (e) => { socket.destroy(); reject(e); };
    socket.setTimeout(15000, () => fail(new Error(`${host}:${port || 9100} did not answer`)));
    socket.on('error', fail);
    socket.on('connect', () => socket.end(labelBytes(text)));
    socket.on('close', () => resolve());
  });
}

// Resolves true when the printer confirmed the label is out, false when it could only be sent.
// `checkStatus: false` is for a network label printer that does not answer ~HS.
async function printJob(cfg, payload) {
  const text = jobText(cfg.printer, payload);
  if (cfg.printer.mode === 'tcp' && cfg.printer.checkStatus !== false) {
    await printChecked(cfg.printer.host, cfg.printer.port || 9100, labelBytes(text));
    return true;
  }
  if (cfg.printer.mode === 'tcp') await printToTcp(cfg.printer.host, cfg.printer.port, text);
  else await printToShare(cfg.printer.target, text);
  return false;
}

// ── Setting it up: `node print-agent/agent.mjs --setup` ──────────────────────
//
// Asks the few things a network printer needs and writes the settings file. ⚠️ THE PASSWORD IS TYPED HERE BY WHOEVER OWNS
// THE ACCOUNT, is not shown while typed, and is tried once before anything is saved: a wrong one is found out now, not by a
// window nobody reads. Settings already there and not asked about (darkness…) are kept.
function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(hidden ? answer : answer.trim());
    });
    // Set after the question itself is on screen: from here on nothing typed is echoed.
    if (hidden) rl._writeToOutput = () => {};
  });
}

// What is saved: the answers over what was there. Leaving a question empty keeps the value shown in brackets.
function setupConfig(held, answers) {
  const pick = (key) => answers[key] || held[key] || '';
  const heldPrinter = held.printer && held.printer.mode === 'tcp' ? held.printer : {};
  return {
    email: pick('email'),
    password: answers.password,
    locationId: pick('locationId'),
    printer: { port: 9100, darkness: 28, ...heldPrinter, mode: 'tcp', host: answers.host || heldPrinter.host || '' },
  };
}

async function setup() {
  if (!process.stdin.isTTY) die('Run --setup in a window you can type in.');
  const path = configPath();
  let held = {};
  try { held = JSON.parse(readFileSync(path, 'utf8')); } catch { /* the first time there is none */ }
  const heldHost = held.printer && held.printer.mode === 'tcp' ? held.printer.host : '';
  const shown = (v) => (v ? ` [${v}]` : '');
  const answers = {
    email: await ask(`Email of the printer's account${shown(held.email)}: `),
    password: await ask('Password (not shown): ', { hidden: true }),
    locationId: await ask(`Venue id${shown(held.locationId)}: `),
    host: await ask(`Printer address${shown(heldHost)}: `),
  };
  const cfg = setupConfig(held, answers);
  if (!cfg.email || !cfg.password || !cfg.locationId || !cfg.printer.host) die('Something was left empty: nothing saved.');
  await signIn(readAppConfig(), cfg);   // stops here, saying why, when the account is refused
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  console.log(`\n  Signed in and saved: ${path}\n  Now start it:  node print-agent/agent.mjs\n`);
}

// ── The loop ─────────────────────────────────────────────────────────────────

function die(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

const printerName = (cfg) => (cfg.printer.mode === 'tcp'
  ? `${cfg.printer.host}:${cfg.printer.port || 9100}`
  : cfg.printer.target);

async function main() {
  const cfg = loadConfig();
  const app = readAppConfig();
  const agentId = (process.env.MISE_AGENT_ID || hostname() || 'shop-pc')
    .replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 60) || 'shop-pc';

  let session = await signIn(app, cfg);
  console.log(`Mise print agent ${VERSION}`);
  // ⚠️ SAID OUT LOUD, EVERY TIME. A window that does not say which database it is
  // talking to is how somebody tests against production and never finds out.
  console.log(`  data:    ${EMULATOR ? `LOCAL EMULATOR ${EMULATOR}` : 'PRODUCTION'}`);
  console.log(`  venue:   ${cfg.locationId}`);
  console.log(`  printer: ${printerName(cfg)}`);
  console.log(`  darkness: ${darknessOf(cfg.printer) ?? 'the printer\'s own'}`);
  console.log(`  agent:   ${agentId}`);
  console.log('  waiting for labels — leave this window open.\n');

  let busyUntil = 0;
  let lastBeat = 0;
  let lastSweep = 0;

  // ⚠️ ONE FAILURE MUST NOT STOP THE PROGRAM. A shop computer loses its network
  // several times a day; an agent that exits on the first hiccup is one somebody has
  // to notice and restart, and nobody is watching this window.
  for (;;) {
    try {
      session = await freshToken(app, session);

      if (Date.now() - lastBeat > HEARTBEAT_MS) {
        await beat(app, cfg, session, agentId, printerName(cfg));
        lastBeat = Date.now();
      }

      const jobs = await listJobs(app, cfg, session);

      if (Date.now() - lastSweep > CLEANUP_EVERY_MS) {
        await sweep(app, cfg, session, jobs);
        lastSweep = Date.now();
      }

      await clearPrinted(app, session);

      const job = nextJob(jobs, Date.now(), JOB_TTL_MS);
      if (job) {
        busyUntil = Date.now() + BUSY_FOR_MS;
        if (await claim(app, session, job, session.uid)) {
          const when = new Date().toLocaleTimeString();
          // ⚠️⚠️ ONLY A LABEL REACHES THE PRINTER (security audit, 23 Sep 2026). Any
          // member may queue a job, and the printer obeys setup commands as readily as
          // labels. A job that is not one ^XA … ^XZ label made of the app's own
          // commands is marked failed and never sent (js/print-queue-model.js).
          if (!isSingleLabel(job.payload)) {
            await report(() => finish(app, session, job, false, 'Refused: not a single label made by the app'));
            console.error(`${when}  REFUSED a job that is not a single label`);
          } else {
            let confirmed = false;
            let failure = null;
            try { confirmed = await printJob(cfg, job.payload); } catch (err) { failure = err.message; }
            if (failure === null) {
              await report(() => finish(app, session, job, true, '', confirmed));
              printed.push({ name: job._name, at: Date.now() });
              console.log(`${when}  printed 1 label`);
            } else {
              await report(() => finish(app, session, job, false, failure));
              console.error(`${when}  FAILED: ${failure}`);
            }
          }
        }
      }
    } catch (err) {
      console.error(`${new Date().toLocaleTimeString()}  ${err.message}`);
    }
    const wait = Date.now() < busyUntil ? POLL_BUSY_MS : POLL_IDLE_MS;
    await new Promise(r => setTimeout(r, wait));
  }
}

// Exported for the tests; nothing else imports this file.
export { encode, decode, toDoc, fromDoc, readAppConfig, printerName, labelBytes, printToTcp, darknessOf, jobText, jobFromDoc, oldJobs, report, setupConfig, JOB_TTL_MS, VERSION };

if (process.argv[1] && process.argv[1].endsWith('agent.mjs')) {
  (process.argv.includes('--setup') ? setup() : main()).catch((err) => die(err.stack || err.message));
}
