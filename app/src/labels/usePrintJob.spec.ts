import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintJobState } from '../recipes/recipesSource';
import { CLAIMED_SILENCE_MS, GIVE_UP_MS, NO_TAKER_MS, forgetPrintJobs, usePrintJob } from './usePrintJob';

function fakeQueue() {
  let change: ((job: PrintJobState) => void) | null = null;
  let fail: ((err: unknown) => void) | null = null;
  const unwatch = vi.fn();
  const queue = {
    queuePrintJob: vi.fn(async (_job: Readonly<Record<string, unknown>>) => 'job-1'),
    watchPrintJob: vi.fn((_id: string, onChange: (job: PrintJobState) => void, onError: (err: unknown) => void) => {
      change = onChange;
      fail = onError;
      return unwatch;
    }),
    printQueueBusy: vi.fn(async () => false),
    withdrawPrintJob: vi.fn(async (_id: string) => true),
  };
  const say = (status: string | null, more: Partial<PrintJobState> = {}) => {
    act(() => { change!({ exists: status !== null, status, error: null, confirmed: false, fromServer: true, ...more }); });
  };
  return { queue, unwatch, say, broken: () => { act(() => { fail!(new Error('denied')); }); } };
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); forgetPrintJobs(); });
afterEach(() => { vi.useRealTimers(); });

async function sent() {
  const fake = fakeQueue();
  const view = renderHook(() => usePrintJob(fake.queue, 'ready:x'));
  await act(async () => { await view.result.current.send(async () => ({ payload: 'x' })); });
  return { ...fake, ...view };
}

describe('usePrintJob', () => {
  it('goes waiting → printing → printed, and stops listening', async () => {
    const { result, say, unwatch } = await sent();
    expect(result.current.state.kind).toBe('waiting');
    say('queued');
    say('claimed');
    expect(result.current.state.kind).toBe('printing');
    expect(result.current.busy).toBe(true);
    say('done', { confirmed: true });
    expect(result.current.state.kind).toBe('printed');
    expect(result.current.busy).toBe(false);
    expect(unwatch).toHaveBeenCalled();
  });

  it('says «sent» for a done nobody counted; ⚠️ a job gone after it was claimed is unsure, it may have failed', async () => {
    const one = await sent();
    one.say('done');
    expect(one.result.current.state.kind).toBe('sent');
    const two = await sent();
    two.say('claimed');
    two.say(null);
    expect(two.result.current.state.kind).toBe('unconfirmed');
  });

  it('⚠️ a job gone from the phone’s own copy says nothing; gone on the server without a word is unsure', async () => {
    const { result, say } = await sent();
    say(null, { fromServer: false });
    expect(result.current.state.kind).toBe('waiting');
    say(null);
    expect(result.current.state.kind).toBe('unconfirmed');
  });

  it('carries the agent’s reason', async () => {
    const { result, say } = await sent();
    say('failed', { error: 'before:paper-out' });
    expect(result.current.state).toEqual({ kind: 'failed', failure: { when: 'before', fault: 'paper-out' } });
  });

  it('⚠️ refuses a second send while one is under way, and reset leaves it alone', async () => {
    const { result, queue } = await sent();
    const prepare = vi.fn(async () => ({}));
    await act(async () => { expect(await result.current.send(prepare)).toBe(false); });
    expect(prepare).not.toHaveBeenCalled();
    expect(queue.queuePrintJob).toHaveBeenCalledTimes(1);
    act(() => { result.current.reset(); });
    expect(result.current.state.kind).toBe('waiting');
  });

  it('takes back a job nobody claimed in a minute', async () => {
    const { result, queue, unwatch } = await sent();
    await wait(NO_TAKER_MS - 1);
    expect(queue.withdrawPrintJob).not.toHaveBeenCalled();
    await wait(1);
    expect(queue.withdrawPrintJob).toHaveBeenCalledWith('job-1');
    expect(result.current.state.kind).toBe('noTaker');
    expect(unwatch).toHaveBeenCalled();
    act(() => { result.current.reset(); });
    expect(result.current.state.kind).toBe('idle');
  });

  it('⚠️ our own delete seen before the answer is not «unsure»', async () => {
    const { result, queue, say } = await sent();
    let answer: (value: boolean) => void = () => undefined;
    queue.withdrawPrintJob.mockImplementationOnce(() => new Promise<boolean>(resolve => { answer = resolve; }));
    await wait(NO_TAKER_MS);
    say(null);
    expect(result.current.state.kind).toBe('waiting');
    await act(async () => { answer(true); });
    expect(result.current.state.kind).toBe('noTaker');
  });

  it('goes on following a job that was claimed just as it was taken back', async () => {
    const { result, queue, say } = await sent();
    queue.withdrawPrintJob.mockResolvedValueOnce(false);
    await wait(NO_TAKER_MS);
    say('claimed');
    expect(result.current.state.kind).toBe('printing');
    say('done', { confirmed: true });
    expect(result.current.state.kind).toBe('printed');
  });

  it('is unsure when it cannot take the job back, when the listener breaks, and after a long silence', async () => {
    const offline = await sent();
    offline.queue.withdrawPrintJob.mockRejectedValueOnce(new Error('unavailable'));
    await wait(NO_TAKER_MS);
    expect(offline.result.current.state.kind).toBe('unconfirmed');

    const broken = await sent();
    broken.broken();
    expect(broken.result.current.state.kind).toBe('unconfirmed');

    const silent = await sent();
    silent.say('claimed');
    await wait(CLAIMED_SILENCE_MS - 1);
    expect(silent.result.current.state.kind).toBe('printing');
    await wait(1);
    expect(silent.result.current.state.kind).toBe('unconfirmed');
    expect(silent.queue.withdrawPrintJob).not.toHaveBeenCalled();
  });

  it('a refused write is a failure with no reason; no job at all leaves nothing said', async () => {
    const fake = fakeQueue();
    fake.queue.queuePrintJob.mockRejectedValueOnce(new Error('denied'));
    const { result } = renderHook(() => usePrintJob(fake.queue, 'ready:x'));
    await act(async () => { await result.current.send(async () => ({})); });
    expect(result.current.state).toEqual({ kind: 'failed', failure: { when: null, fault: null } });
    await act(async () => { await result.current.send(async () => null); });
    expect(result.current.state.kind).toBe('idle');
    expect(fake.queue.queuePrintJob).toHaveBeenCalledTimes(1);
  });

  it('stops listening and takes nothing back once the screen is gone', async () => {
    const { unmount, unwatch, queue } = await sent();
    unmount();
    expect(unwatch).toHaveBeenCalled();
    await wait(NO_TAKER_MS * 10);
    expect(queue.withdrawPrintJob).not.toHaveBeenCalled();
  });

  it('⚠️⚠️ only the answer was lost: unsure, never «try again»', async () => {
    for (const [code, kind] of [['unavailable', 'unconfirmed'], ['deadline-exceeded', 'unconfirmed'], ['permission-denied', 'failed'], ['offline', 'failed']]) {
      const fake = fakeQueue();
      fake.queue.queuePrintJob.mockRejectedValueOnce(Object.assign(new Error('x'), { code }));
      const { result } = renderHook(() => usePrintJob(fake.queue, `ready:${code}`));
      await act(async () => { await result.current.send(async () => ({})); });
      expect(result.current.state.kind).toBe(kind);
    }
  });

  it('⚠️ behind somebody else’s long batch it waits its turn, but not for ever', async () => {
    const { result, queue } = await sent();
    queue.printQueueBusy.mockResolvedValue(true);
    await wait(NO_TAKER_MS * 3);
    expect(result.current.state.kind).toBe('waiting');
    expect(queue.withdrawPrintJob).not.toHaveBeenCalled();
    await wait(GIVE_UP_MS);
    expect(result.current.state.kind).toBe('noTaker');
  });

  it('⚠️ Back and in again finds the wait, not a second Print', async () => {
    const first = await sent();
    first.unmount();
    await wait(20_000);
    const again = renderHook(() => usePrintJob(first.queue, 'ready:x'));
    expect(again.result.current.busy).toBe(true);
    await act(async () => { expect(await again.result.current.send(async () => ({}))).toBe(false); });
    expect(first.queue.queuePrintJob).toHaveBeenCalledTimes(1);
    // The minute counts from the first tap.
    await wait(NO_TAKER_MS - 20_000);
    expect(again.result.current.state.kind).toBe('noTaker');
    // Another label is free, and one that ended meanwhile says nothing.
    const other = renderHook(() => usePrintJob(first.queue, 'ready:y'));
    expect(other.result.current.state.kind).toBe('idle');
  });

  it('a print that ended while the screen was closed leaves nothing said', async () => {
    const first = await sent();
    first.unmount();
    const again = renderHook(() => usePrintJob(first.queue, 'ready:x'));
    first.say(null);
    expect(again.result.current.state.kind).toBe('idle');
  });
});
