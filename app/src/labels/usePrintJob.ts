import { useCallback, useEffect, useRef, useState } from 'react';
import { parsePrintError, UNKNOWN_FAILURE } from './printOutcome';
import type { PrintFailure } from './printOutcome';
import type { PrintJobState, RecipesSource } from '../recipes/recipesSource';

// One print through the shop computer's queue, followed to its end: queued → claimed → done | failed (NEW IN MISE 2).
//
// ⚠️ «SENT» MUST NEVER BE THE LAST WORD FOR A LABEL NOBODY TOOK: a job still queued after a minute is taken back out of the
// queue, in a transaction, so the screen can say truthfully that nothing will come out. A job the computer has claimed is
// never taken back; if it then says nothing, the screen says it does not know.

export const NO_TAKER_MS = 60_000;
export const CLAIMED_SILENCE_MS = 5 * 60_000;

export type PrintState =
  | { readonly kind: 'idle' | 'sending' | 'waiting' | 'printing' | 'printed' | 'sent' | 'noTaker' | 'unconfirmed' }
  | { readonly kind: 'failed'; readonly failure: PrintFailure };

export type PrintQueue = Pick<RecipesSource, 'queuePrintJob' | 'watchPrintJob' | 'withdrawPrintJob'>;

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

export function usePrintJob(queue: PrintQueue): PrintJobHandle {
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

  const follow = useCallback((id: string) => {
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
      show(next);
    };
    const armSilence = () => {
      silence ??= setTimeout(() => { end({ kind: 'unconfirmed' }); }, CLAIMED_SILENCE_MS);
    };
    const vanished = () => { end({ kind: claimed ? 'sent' : 'unconfirmed' }); };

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
    noTaker = setTimeout(() => {
      withdrawing = true;
      queue.withdrawPrintJob(id).then(withdrawn => {
        withdrawing = false;
        if (ended) return;
        if (withdrawn) end({ kind: 'noTaker' });
        else if (gone) vanished();
        // Taken just now: go on following, and never wait for ever.
        else armSilence();
      }).catch(() => { end({ kind: 'unconfirmed' }); });
    }, NO_TAKER_MS);
    unwatch = queue.watchPrintJob(id, onChange, () => { end({ kind: 'unconfirmed' }); });
    // It may have ended before the stop was handed back.
    if (ended) unwatch();
  }, [queue, show]);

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
    } catch {
      if (alive.current) show({ kind: 'failed', failure: UNKNOWN_FAILURE });
      return false;
    }
    // Left the screen meanwhile: the job is queued, and the agent drops one nobody takes.
    if (alive.current) follow(id);
    return true;
  }, [queue, show, follow]);

  const reset = useCallback(() => {
    if (busy.current) return;
    setState(IDLE);
  }, []);

  return { state, busy: inFlight(state), send, reset };
}
