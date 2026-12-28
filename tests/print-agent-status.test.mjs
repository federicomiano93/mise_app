// The shop computer asks a network Zebra how it is, before and after a label (print-agent/zebra-status.mjs). Everything
// here runs against a pretend printer on this machine: what is NOT covered is a real one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { parseHostStatus, faultOf, printChecked, FAULTS } from '../print-agent/zebra-status.mjs';
import { jobFromDoc, oldJobs, report, setupConfig, JOB_TTL_MS } from '../print-agent/agent.mjs';
import { nextJob } from '../js/print-queue-model.js';

const FAST = { answerMs: 300, connectMs: 500, pollMs: 5, firstMoveMs: 120, stallMs: 150 };
const SECRET = '9876';

function reply({ paperOut = 0, paused = 0, formats = 0, headOpen = 0, ribbonOut = 0, remaining = 0 } = {}) {
  const num = (n, w) => String(n).padStart(w, '0');
  return `\x02030,${paperOut},${paused},0480,${num(formats, 3)},0,0,0,000,0,0,0\x03\r\n`
    + `\x02000,0,${headOpen},${ribbonOut},1,2,4,0,${num(remaining, 8)},1,000\x03\r\n`
    + `\x02${SECRET},0\x03\r\n`;
}

// A pretend printer: `answers(n, sent)` gives the reply to the n-th question (null = silence).
async function printer(answers) {
  const got = { label: '', asked: 0 };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      let text = chunk.toString('utf8');
      while (text.includes('~HS\r\n')) {
        text = text.replace('~HS\r\n', '');
        const answer = answers(got.asked++, got.label !== '');
        if (answer !== null) socket.write(answer);
      }
      got.label += text;
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    got, port: server.address().port,
    close: () => { for (const s of sockets) s.destroy(); return new Promise(r => server.close(r)); },
  };
}

async function printing(answers, times = FAST) {
  const p = await printer(answers);
  try {
    let error = null;
    try { await printChecked('127.0.0.1', p.port, Buffer.from('^XA^XZ'), times); } catch (e) { error = e.message; }
    return { error, ...p.got };
  } finally { await p.close(); }
}

test('a healthy printer reads as healthy, and garbage as no answer', () => {
  assert.equal(faultOf(parseHostStatus(reply())), null);
  for (const text of ['', 'hello', '\x021,2\x03\x023\x03', reply().replace('030,0', '030,x')]) {
    assert.equal(parseHostStatus(text), null);
  }
});

test('⚠️⚠️ the printer password in the third line never comes out', async () => {
  assert.ok(!JSON.stringify(parseHostStatus(reply())).includes(SECRET));
  const { error } = await printing(() => reply({ paperOut: 1 }));
  assert.ok(!error.includes(SECRET));
  assert.ok(!/console\./.test(readFileSync(new URL('../print-agent/zebra-status.mjs', import.meta.url), 'utf8')));
});

test('the cause is told before its consequence: an open door also reads as paused', () => {
  assert.equal(faultOf(parseHostStatus(reply({ headOpen: 1, paused: 1 }))), 'head-open');
  assert.equal(faultOf(parseHostStatus(reply({ paperOut: 1, paused: 1 }))), 'paper-out');
  assert.equal(faultOf(parseHostStatus(reply({ ribbonOut: 1, paused: 1 }))), 'ribbon-out');
  assert.equal(faultOf(parseHostStatus(reply({ paused: 1 }))), 'paused');
});

test('⚠️⚠️ a printer that cannot print is never sent the label', async () => {
  for (const [state, fault] of [[{ paperOut: 1 }, 'paper-out'], [{ headOpen: 1 }, 'head-open'], [{ paused: 1 }, 'paused'],
    [{ remaining: 2 }, 'busy']]) {
    const { error, label } = await printing(() => reply(state));
    assert.equal(error, `before:${fault}`);
    assert.equal(label, '');
  }
});

test('silence blocks too, and so does a printer that is switched off', async () => {
  const { error, label } = await printing(() => null);
  assert.equal(error, 'before:no-answer');
  assert.equal(label, '');
  const p = await printer(() => reply());
  await p.close();
  await assert.rejects(printChecked('127.0.0.1', p.port, Buffer.from('x'), FAST), { message: 'before:unreachable' });
});

test('⚠️⚠️ done only when the count has gone up and back to zero', async () => {
  const counts = [0, 0, 2, 1, 0];
  const { error, label, asked } = await printing(n => reply({ remaining: counts[Math.min(n, 4)] }));
  assert.equal(error, null);
  assert.equal(label, '^XA^XZ');
  assert.equal(asked, 5);
});

test('a count that never moves, or stops half way, is «unconfirmed» and not done', async () => {
  assert.equal((await printing(() => reply())).error, 'after:unconfirmed');
  assert.equal((await printing((n, sent) => reply({ remaining: sent ? 3 : 0 }))).error, 'after:unconfirmed');
});

test('⚠️ a fault after sending says so: the label is inside the printer', async () => {
  const { error } = await printing((n, sent) => reply(sent ? { paperOut: 1, paused: 1, remaining: 1 } : {}));
  assert.equal(error, 'after:paper-out');
  assert.equal((await printing((n, sent) => (sent ? null : reply()))).error, 'after:no-answer');
});

test('⚠️⚠️ a label nobody printed in ten minutes never comes out later', () => {
  const now = Date.parse('2026-12-28T08:00:00Z');
  const job = minutes => ({ status: 'queued', createdAt: new Date(now - minutes * 60000).toISOString() });
  assert.equal(JOB_TTL_MS, 10 * 60 * 1000);
  assert.ok(nextJob([job(9)], now, JOB_TTL_MS));
  assert.equal(nextJob([job(11)], now, JOB_TTL_MS), null);
  assert.equal(oldJobs([job(11)], now).length, 1);
  // One that has just ended is still being read by the phone that asked.
  assert.equal(oldJobs([{ ...job(1), status: 'failed' }, { ...job(1), status: 'done' }], now).length, 0);
  assert.equal(oldJobs([{ ...job(11), status: 'failed' }], now).length, 1);
  // The program passes the short limit, not the queue's own 24 hours.
  const src = readFileSync(new URL('../print-agent/agent.mjs', import.meta.url), 'utf8');
  assert.match(src, /nextJob\(jobs, Date\.now\(\), JOB_TTL_MS\)/);
  assert.match(src, /expiredJobs\(jobs, now, JOB_TTL_MS\)/);
});

test('⚠️⚠️ writing down what happened is tried again, and never turns a printed label into a failed one', async () => {
  let tries = 0;
  assert.equal(await report(async () => { if (++tries < 3) throw new Error('fetch failed'); }, [1, 1, 1]), true);
  assert.equal(tries, 3);
  assert.equal(await report(async () => { throw new Error('fetch failed'); }, [1, 1]), false);
  // The «done» write is outside the try that catches a printer's failure.
  const src = readFileSync(new URL('../print-agent/agent.mjs', import.meta.url), 'utf8');
  assert.match(src, /try \{ confirmed = await printJob\(cfg, job\.payload\); \} catch \(err\) \{ failure = err\.message; \}/);
});

test('⚠️ a job is as old as the SERVER says, whatever the clock of the tablet that asked', () => {
  const doc = { name: 'n', updateTime: 'u', createTime: '2026-12-28T08:00:00Z',
    fields: { createdAt: { stringValue: '2026-12-28T06:00:00Z' }, status: { stringValue: 'queued' } } };
  assert.equal(jobFromDoc(doc).createdAt, '2026-12-28T08:00:00Z');
  assert.equal(jobFromDoc({ ...doc, createTime: undefined }).createdAt, '2026-12-28T06:00:00Z');
});

test('--setup keeps what it did not ask about, and never fills in an empty password', () => {
  const held = { email: 'a@x.test', password: 'old', locationId: 'v1', printer: { mode: 'tcp', host: '10.0.0.5', port: 9100, darkness: 20 } };
  const cfg = setupConfig(held, { email: '', password: '', locationId: '', host: '10.0.0.9' });
  assert.deepEqual(cfg, { ...held, password: '', printer: { ...held.printer, host: '10.0.0.9' } });
  // From a shared USB printer to a network one: the share's own settings do not follow.
  const moved = setupConfig({ ...held, printer: { mode: 'share', target: 'T' } }, { password: 'p', host: 'h' });
  assert.deepEqual(moved.printer, { mode: 'tcp', host: 'h', port: 9100, darkness: 28 });
});

test('every fault the program can report is one the app has words for', () => {
  const words = readFileSync(new URL('../app/src/labels/printOutcome.ts', import.meta.url), 'utf8');
  for (const fault of FAULTS) assert.ok(words.includes(`'${fault}'`), `no words for ${fault}`);
});
