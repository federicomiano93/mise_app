import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintJobState } from '../recipes/recipesSource';
import { CLAIMED_SILENCE_MS, NO_TAKER_MS, usePrintJob } from './usePrintJob';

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
    withdrawPrintJob: vi.fn(async (_id: string) => true),
  };
  const say = (status: string | null, more: Partial<PrintJobState> = {}) => {
    act(() => { change!({ exists: status !== null, status, error: null, confirmed: false, fromServer: true, ...more }); });
  };
  return { queue, unwatch, say, broken: () => { act(() => { fail!(new Error('denied')); }); } };
}

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

async function sent() {
  const fake = fakeQueue();
  const view = renderHook(() => usePrintJob(fake.queue));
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

  it('says «sent» for a done nobody counted, and for a job gone after it was claimed', async () => {
    const one = await sent();
    one.say('done');
    expect(one.result.current.state.kind).toBe('sent');
    const two = await sent();
    two.say('claimed');
    two.say(null);
    expect(two.result.current.state.kind).toBe('sent');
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

  it('is unsure when it cannot take the job back, when the listener breaks, and after five silent minutes', async () => {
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
    const { result } = renderHook(() => usePrintJob(fake.queue));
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
});
