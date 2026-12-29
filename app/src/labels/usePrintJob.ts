import { useCallback, useEffect, useRef, useState } from 'react';
import { parsePrintError, UNKNOWN_FAILURE } from './printOutcome';
import type { PrintFailure } from './printOutcome';
import { maybeQueued } from '../recipes/recipesSource';
import type { PrintJobState, RecipesSource } from '../recipes/recipesSource';

// One print through the shop computer's queue, followed to its end: queued → claimed → done | failed (NEW IN MISE 2).
//
// ⚠️ «SENT» MUST NEVER BE THE LAST WORD FOR A LABEL NOBODY TOOK: a job still queued after a minute is taken back out of the
// queue, in a transaction, so the screen can say truthfully that nothing will come out. A job the computer has claimed is
// never taken back; if it then says nothing, the screen says it does not know.

export const NO_TAKER_MS = 60_000;
// Longer than the longest batch: 99 long labels at the slowest speed take about eight minutes.
export const CLAIMED_SILENCE_MS = 12 * 60_000;
// Just under the ten minutes after which the shop computer throws an untaken job away itself.
export const GIVE_UP_MS = 9 * 60_000;

// ⚠️ THE JOBS UNDER WAY, BY WHAT THEY PRINT, OUTSIDE ANY SCREEN: somebody who goes Back while it says «Waiting» and opens the
// label again must find that wait, not a fresh Print button that makes two labels.
const underWay = new Map<string, { readonly id: string; readonly at: number }>();
export const forgetPrintJobs = (): void => { underWay.clear(); };

export type PrintState =
  | { readonly kind: 'idle' | 'sending' | 'waiting' | 'printing' | 'printed' | 'sent' | 'noTaker' | 'unconfirmed' }
  | { readonly kind: 'failed'; readonly failure: PrintFailure };

export type PrintQueue = Pick<RecipesSource, 'queuePrintJob' | 'watchPrintJob' | 'printQueueBusy' | 'withdrawPrintJob'>;

export interface PrintJobHandle {
  readonly state: PrintState;
  // Sending, waiting or printing: a second send is refused.
  readonly busy: boolean;
  // `prepare` builds the job; null means there is none to send (the caller says why). Resolves true when it is in the queue.
  send(prepare: () => Promise<Readonly<Record<string, unknown>> | null>): Promise<boolean>;
  // Forgets a finished outcome; a job still under way is left alone.
  reset(): void;
}

const IDLE: PrintState = { kind: 'idle' };
const inFlight = (state: PrintState) => state.kind === 'sending' || state.kind === 'waiting' || state.kind === 'printing';

// `what` names the label (its kind and id): the same `what` is the same print.
export function usePrintJob(queue: PrintQueue, what: string): PrintJobHandle {
  const [state, setState] = useState<PrintState>(IDLE);
  // ⚠️ THE REF IS THE REAL GUARD: two taps in one frame both see the state as it was.
  const busy = useRef(false);
  const alive = useRef(true);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop.current?.();
      stop.current = null;
    };
  }, []);

  const show = useCallback((next: PrintState) => {
    busy.current = inFlight(next);
    setState(next);
  }, []);

  const follow = useCallback((id: string, at: number, resumed: boolean) => {
    let ended = false;
    let claimed = false;
    let withdrawing = false;
    // Seen gone while our own withdrawal was in the air: it may have been our delete.
    let gone = false;
    let unwatch: (() => void) | null = null;
    let noTaker: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;

    const close = () => {
      ended = true;
      clearTimeout(noTaker);
      clearTimeout(silence);
      unwatch?.();
    };
    const end = (next: PrintState) => {
      if (ended) return;
      close();
      underWay.delete(what);
      show(next);
    };
    const armSilence = () => {
      silence ??= setTimeout(() => { end({ kind: 'unconfirmed' }); }, CLAIMED_SILENCE_MS);
    };
    // ⚠️ GONE IS NOT «PRINTED»: a failed job is cleared away too. The shop computer leaves a finished one there for a minute,
    // so this is a phone that was away. Come back to: it ended while nobody looked, and there is nothing to say.
    const vanished = () => { end(resumed && !claimed ? IDLE : { kind: 'unconfirmed' }); };

    const onChange = (job: PrintJobState) => {
      if (ended) return;
      if (!job.exists) {
        // The phone's own copy not holding it says nothing.
        if (!job.fromServer) return;
        if (withdrawing) gone = true;
        else vanished();
        return;
      }
      if (job.status === 'claimed') {
        claimed = true;
        clearTimeout(noTaker);
        armSilence();
        show({ kind: 'printing' });
      } else if (job.status === 'done') {
        end({ kind: job.confirmed ? 'printed' : 'sent' });
      } else if (job.status === 'failed') {
        end({ kind: 'failed', failure: parsePrintError(job.error) });
      }
    };

    stop.current = close;
    show({ kind: 'waiting' });
    const giveUp = async () => {
      // Behind somebody else's long batch: wait for the turn, up to the limit.
      if (Date.now() - at < GIVE_UP_MS && await queue.printQueueBusy()) {
        if (!ended && !claimed) noTaker = setTimeout(tryGiveUp, NO_TAKER_MS);
        return;
      }
      if (ended || claimed) return;
      withdrawing = true;
      const withdrawn = await queue.withdrawPrintJob(id);
      withdrawing = false;
      if (ended) return;
      if (withdrawn) end({ kind: 'noTaker' });
      else if (gone) vanished();
      // Taken just now: go on following, and never wait for ever.
      else armSilence();
    };
    const tryGiveUp = () => { giveUp().catch(() => { end({ kind: 'unconfirmed' }); }); };
    noTaker = setTimeout(tryGiveUp, Math.max(0, NO_TAKER_MS - (Date.now() - at)));
    unwatch = queue.watchPrintJob(id, onChange, () => { end({ kind: 'unconfirmed' }); });
    // It may have ended before the stop was handed back.
    if (ended) unwatch();
  }, [queue, show, what]);

  // Back on a label whose print is still under way: its wait goes on.
  useEffect(() => {
    const held = underWay.get(what);
    if (held === undefined) return;
    stop.current?.();
    if (Date.now() - held.at > CLAIMED_SILENCE_MS) underWay.delete(what);
    else follow(held.id, held.at, true);
  }, [what, follow]);

  const send = useCallback(async (prepare: () => Promise<Readonly<Record<string, unknown>> | null>) => {
    if (busy.current) return false;
    stop.current?.();
    stop.current = null;
    show({ kind: 'sending' });
    let id: string;
    try {
      const job = await prepare();
      if (job === null) {
        if (alive.current) show(IDLE);
        return false;
      }
      id = await queue.queuePrintJob(job);
    } catch (error) {
      // ⚠️ «TRY AGAIN» ONLY WHEN IT CERTAINLY DID NOT GO: when only the answer was lost, the label may be coming out.
      if (alive.current) show(maybeQueued(error) ? { kind: 'unconfirmed' } : { kind: 'failed', failure: UNKNOWN_FAILURE });
      return false;
    }
    const at = Date.now();
    underWay.set(what, { id, at });
    // Left the screen meanwhile: the job is queued, and the agent drops one nobody takes.
    if (alive.current) follow(id, at, false);
    return true;
  }, [queue, show, follow, what]);

  const reset = useCallback(() => {
    if (busy.current) return;
    setState(IDLE);
  }, []);

  return { state, busy: inFlight(state), send, reset };
}
