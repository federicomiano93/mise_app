// zebra-status.mjs — asks a Zebra on the network how it is, before a label is sent and until it is out.
//
// ⚠️ WHY IT EXISTS (28 Dec 2026). A Zebra takes a job with no paper, with its door open or paused, and says nothing: the
// label waits in its memory and comes out hours later, or never. Raw bytes alone can only ever be «sent». The same
// printer does answer ~HS (Host Status), and what each answer means was measured on the owner's ZD620.
//
// ⚠️⚠️ THE THIRD LINE OF THE ~HS ANSWER HOLDS THE PRINTER'S PASSWORD. Only the first two are read; the answer itself is
// never logged, kept, returned or put in an error message.
//
// Plain Node, no dependencies, like agent.mjs.

import net from 'node:net';

// What goes in a failed job's `error`, for the app to put into words (app/src/labels/printOutcome.ts). «before» = nothing
// was sent, tapping again is safe; «after» = the label is in the printer's memory, tapping again may print it twice.
export const FAULTS = Object.freeze([
  'unreachable', 'no-answer', 'paper-out', 'ribbon-out', 'head-open', 'paused', 'busy', 'fault', 'unconfirmed',
]);

export class PrinterFault extends Error {
  constructor(when, fault) {
    super(`${when}:${fault}`);
    this.name = 'PrinterFault';
  }
}

const flag = (text) => (text === '0' ? false : text === '1' ? true : null);
const count = (text) => (/^\d{1,10}$/.test(text) ? Number(text) : null);

// The two lines this program reads, or null when the answer is not one (which counts as no answer).
export function parseHostStatus(text) {
  const frames = [...String(text).matchAll(/\x02([^\x02\x03]*)\x03/g)].slice(0, 2).map(m => m[1].split(',').map(v => v.trim()));
  if (frames.length < 2 || frames[0].length !== 12 || frames[1].length !== 11) return null;
  const [one, two] = frames;
  const status = {
    paperOut: flag(one[1]), paused: flag(one[2]), formats: count(one[4]), bufferFull: flag(one[5]),
    corrupt: flag(one[9]), cold: flag(one[10]), hot: flag(one[11]),
    headOpen: flag(two[2]), ribbonOut: flag(two[3]), remaining: count(two[8]),
  };
  return Object.values(status).some(v => v === null) ? null : status;
}

// The one fault worth telling, the cause before its consequence: an open door also reads as paused.
export function faultOf(status) {
  if (status.headOpen) return 'head-open';
  if (status.paperOut) return 'paper-out';
  if (status.ribbonOut) return 'ribbon-out';
  if (status.paused) return 'paused';
  if (status.corrupt || status.cold || status.hot || status.bufferFull) return 'fault';
  return null;
}

// Measured on the printer: the first count moves about 1.3 s after sending, each copy takes about 1.5 s.
const TIMES = Object.freeze({ answerMs: 4000, connectMs: 6000, pollMs: 300, firstMoveMs: 10000, stallMs: 20000 });

function connect(host, port, connectMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const fail = () => { clearTimeout(timer); socket.destroy(); reject(new PrinterFault('before', 'unreachable')); };
    const timer = setTimeout(fail, connectMs);
    socket.once('error', fail);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.off('error', fail);
      // A connection that drops later shows as an answer that never comes.
      socket.on('error', () => {});
      resolve(socket);
    });
  });
}

// One question, one answer; null when the printer does not give one in time.
function askStatus(socket, answerMs) {
  return new Promise((resolve) => {
    let text = '';
    const end = (value) => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('close', onClose);
      text = '';
      resolve(value);
    };
    const onData = (chunk) => {
      text += chunk.toString('latin1');
      // The third line is waited for only so that it is not left behind to be read as the next answer.
      if ((text.match(/\x03/g) || []).length >= 3) end(parseHostStatus(text));
    };
    const onClose = () => end(null);
    const timer = setTimeout(() => end(null), answerMs);
    if (socket.destroyed) { end(null); return; }
    socket.on('data', onData);
    socket.on('close', onClose);
    socket.write('~HS\r\n');
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Sends one label and resolves only when the printer has counted every copy out. Anything else is a PrinterFault that
// says whether the label had already left this computer.
export async function printChecked(host, port, bytes, times = {}) {
  const t = { ...TIMES, ...times };
  const socket = await connect(host, port, t.connectMs);
  try {
    const before = await askStatus(socket, t.answerMs);
    if (before === null) throw new PrinterFault('before', 'no-answer');
    const stop = faultOf(before);
    if (stop !== null) throw new PrinterFault('before', stop);
    // ⚠️ A label still inside from somebody else's job would be counted as this one.
    if (before.formats > 0 || before.remaining > 0) throw new PrinterFault('before', 'busy');

    socket.write(bytes);

    let moved = false;
    let last = '';
    let changedAt = Date.now();
    for (;;) {
      await sleep(t.pollMs);
      const now = await askStatus(socket, t.answerMs);
      if (now === null) throw new PrinterFault('after', 'no-answer');
      const fault = faultOf(now);
      if (fault !== null) throw new PrinterFault('after', fault);
      if (now.formats > 0 || now.remaining > 0) moved = true;
      // ⚠️ A ZERO RIGHT AFTER SENDING IS NOT PROOF: the printer has not counted the label in yet.
      else if (moved) return;
      const seen = `${now.formats}/${now.remaining}`;
      if (seen !== last) { last = seen; changedAt = Date.now(); }
      if (Date.now() - changedAt > (moved ? t.stallMs : t.firstMoveMs)) throw new PrinterFault('after', 'unconfirmed');
    }
  } finally {
    socket.end();
    setTimeout(() => socket.destroy(), 1000).unref();
  }
}
