// receipt-model.mjs — a booking slip as bytes for a plain receipt printer (ESC/POS), and when a waiting slip is too old.
//
// The shop's ST20 is a NON-FISCAL 80 mm printer that the till also uses for its pre-bills. The app queues WORDS
// (shared/src/receipt-job.ts), and only this file turns them into printer commands.
//
// ⚠️⚠️ NO COMMAND CAN COME FROM THE QUEUE. Anybody who takes bookings may queue a slip, and a receipt printer obeys control
// bytes: open the cash drawer, change its settings. So a job holds text and one of three styles, every character is looked up
// in the table below, and one that is not there is dropped. No byte under 0x20 can be made from a job.
//
// PURE: no network, no files, no imports.

export const MAX_RECEIPT_CHARS = 60000;
export const MAX_SLIPS = 300;
export const MAX_LINES = 400;
export const MAX_LINE_CHARS = 200;

const STYLES = Object.freeze(['n', 'b', 'x']);   // normal, bold, double size

// The job's payload, checked whole: { v: 1, slips: [[['n', 'text'], …], …] }. Null when it is anything else.
export function readReceipt(payload) {
  if (typeof payload !== 'string' || payload.length > MAX_RECEIPT_CHARS) return null;
  let job;
  try { job = JSON.parse(payload); } catch { return null; }
  if (!job || job.v !== 1 || !Array.isArray(job.slips)) return null;
  if (job.slips.length < 1 || job.slips.length > MAX_SLIPS) return null;
  for (const slip of job.slips) {
    if (!Array.isArray(slip) || slip.length < 1 || slip.length > MAX_LINES) return null;
    for (const line of slip) {
      if (!Array.isArray(line) || line.length !== 2) return null;
      if (!STYLES.includes(line[0]) || typeof line[1] !== 'string' || line[1].length > MAX_LINE_CHARS) return null;
    }
  }
  return job.slips;
}

// ── Letters ──────────────────────────────────────────────────────────────────
// Code page 858 (Western Europe with €), the characters from 0x80 up, in order.
// Written as codes: some of these letters look alike, and a wrong one shifts every byte after it.
const CP858_HIGH =
  '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5' +
  '\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192' +
  '\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb' +
  '\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510' +
  '\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4' +
  '\u00f0\u00d0\u00ca\u00cb\u00c8\u20ac\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580' +
  '\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4' +
  '\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0';
const BYTE_OF = new Map([...CP858_HIGH].map((char, at) => [char, 0x80 + at]));

// Signs a person's keyboard or the app writes that the page does not have, as the nearest it does.
const NEAREST = Object.freeze({
  '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '•': '·', '\u202f': ' ', '\u00a0': ' ',
});

export function textBytes(text) {
  const out = [];
  const put = (char) => {
    const code = char.codePointAt(0);
    if (code >= 0x20 && code <= 0x7e) { out.push(code); return true; }
    if (BYTE_OF.has(char)) { out.push(BYTE_OF.get(char)); return true; }
    return false;
  };
  for (const char of text.normalize('NFC')) {
    if (char in NEAREST) { for (const c of NEAREST[char]) put(c); continue; }
    // A letter the page lacks keeps its base («ş» → «s»); anything else is dropped.
    if (!put(char)) for (const c of char.normalize('NFD')) put(c);
  }
  return out;
}

// ── Commands ─────────────────────────────────────────────────────────────────
const ESC = 0x1b, GS = 0x1d, LF = 0x0a;
const RESET = [ESC, 0x40];
const LOOK = Object.freeze({
  n: [ESC, 0x45, 0, GS, 0x21, 0x00],
  b: [ESC, 0x45, 1, GS, 0x21, 0x00],
  x: [ESC, 0x45, 1, GS, 0x21, 0x11],
});
// Feeds past the blade, then cuts leaving a point of paper.
const CUT = [GS, 0x56, 66, 3];

// The number most ESC/POS printers give code page 858. ⚠️ Not confirmed on the ST20: `printer.codePage` in this computer's
// settings changes it, if the test slip prints the accents wrong.
export const DEFAULT_CODE_PAGE = 19;

export function codePageOf(printer) {
  const value = printer ? printer.codePage : undefined;
  if (value === undefined || value === null) return DEFAULT_CODE_PAGE;
  return Number.isInteger(value) && value >= 0 && value <= 255 ? value : undefined;
}

// Every slip of a job in one go, each cut from the next.
// ⚠️ IT ENDS WITH A RESET: the till prints its pre-bills on this same printer and must find it as it left it.
export function receiptBytes(slips, codePage = DEFAULT_CODE_PAGE) {
  const out = [];
  for (const slip of slips) {
    out.push(...RESET, ESC, 0x74, codePage);
    for (const [style, text] of slip) out.push(...LOOK[style], ...textBytes(text), LF);
    out.push(...LOOK.n, ...CUT);
  }
  out.push(...RESET);
  return Buffer.from(out);
}

// ── Is it ready? ─────────────────────────────────────────────────────────────
// «Real-time status»: what is wrong if the printer is off line, then its paper. One byte comes back for each.
export const ASK_OFFLINE = Buffer.from([0x10, 0x04, 0x02]);
export const ASK_PAPER = Buffer.from([0x10, 0x04, 0x04]);

// A status byte always has bits 1 and 4 set and bits 0 and 7 clear; anything else is not an answer.
const isStatus = (byte) => Number.isInteger(byte) && (byte & 0x93) === 0x12;

// The fault in words the app knows, or null. ⚠️ NO ANSWER IS NOT A FAULT: not every printer of this kind replies, and one that
// stays silent still prints.
export function faultOf(offline, paper) {
  if (isStatus(offline) && (offline & 0x04)) return 'cover';
  if ((isStatus(paper) && (paper & 0x60)) || (isStatus(offline) && (offline & 0x20))) return 'paper';
  return null;
}

// ── How old is too old? ──────────────────────────────────────────────────────
// ⚠️ A SLIP NOBODY PRINTED IS SOON THE WRONG SLIP: by then the person has printed it another way. And it holds a customer's
// name, so nothing stays in the queue longer than it has to.
export const RECEIPT_TTL_MS = 2 * 60 * 1000;

// ⚠️ BOTH TIMES ARE THE SERVER'S (`_createTime` from the document, `now` from the answer's Date header): a tablet or a shop
// computer with a wrong clock must not make every slip look old, or an old one look new.
const ageOf = (job, now) => now - Date.parse(job && job._createTime);

export function nextReceipt(jobs, now) {
  return jobs
    .filter(job => job.status === 'queued' && ageOf(job, now) <= RECEIPT_TTL_MS)
    .sort((a, b) => Date.parse(a._createTime) - Date.parse(b._createTime))[0] || null;
}

// What to delete: everything past its time, whatever became of it. A printed slip waits that long too, so the tablet that
// asked for it can read that it printed.
export function staleReceipts(jobs, now) {
  return jobs.filter(job => !(ageOf(job, now) <= RECEIPT_TTL_MS));
}

// ── How often to ask ─────────────────────────────────────────────────────────
// ⚠️ THE NUMBER (P14): every 5 seconds from 5:00 to 22:00 and every 30 at night is about 13 000 reads a day, of 50 000 free.
export function receiptIdleMs(date) {
  const hour = date.getHours();
  return hour >= 5 && hour < 22 ? 5000 : 30000;
}
