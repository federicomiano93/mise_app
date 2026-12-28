// printOutcome.ts — what the shop computer says about a job that did not come out, turned into words. NEW IN MISE 2; PURE.
//
// The agent (1.2.0 and later) writes `error` as '<when>:<fault>': when = 'before' (nothing was sent, safe to tap again) or
// 'after' (the label is in the printer's memory and comes out once the printer is fixed). Any other text is an older agent
// or a failure it could not name. ⚠️ EVERY FAULT THE AGENT CAN REPORT IS A STRING HERE: a root test reads this file.

import type { MessageKey } from '../i18n/en';

export type PrintWhen = 'before' | 'after';
export type PrintFault =
  | 'unreachable' | 'no-answer' | 'paper-out' | 'ribbon-out' | 'head-open' | 'paused' | 'busy' | 'fault' | 'unconfirmed';

export type PrintFailure = { readonly when: PrintWhen; readonly fault: PrintFault } | { readonly when: null; readonly fault: null };

export const UNKNOWN_FAILURE: PrintFailure = { when: null, fault: null };

const WORDS: Readonly<Record<PrintFault, MessageKey>> = {
  'unreachable': 'print.fault.off',
  'no-answer': 'print.fault.off',
  'paper-out': 'print.fault.paper',
  'ribbon-out': 'print.fault.ribbon',
  'head-open': 'print.fault.open',
  'paused': 'print.fault.paused',
  'busy': 'print.fault.busy',
  'fault': 'print.fault.other',
  'unconfirmed': 'print.outcome.unconfirmed',
};

export function parsePrintError(error: unknown): PrintFailure {
  if (typeof error !== 'string') return UNKNOWN_FAILURE;
  const [when, fault, ...rest] = error.split(':');
  if (rest.length > 0 || (when !== 'before' && when !== 'after') || fault === undefined) return UNKNOWN_FAILURE;
  if (!Object.prototype.hasOwnProperty.call(WORDS, fault)) return UNKNOWN_FAILURE;
  return { when, fault: fault as PrintFault };
}

export interface FailureWords {
  // The sentences, in order.
  readonly keys: readonly MessageKey[];
  // Nobody knows whether it came out: amber, not red.
  readonly doubtful: boolean;
}

export function failureWords(failure: PrintFailure): FailureWords {
  if (failure.when === null) return { keys: ['label.print.queueFailed'], doubtful: false };
  const { when, fault } = failure;
  // ⚠️ SENT AND THEN SILENCE IS NOT A FAILURE ONE CAN ACT ON: the label may be out already.
  if (fault === 'unconfirmed' || (when === 'after' && fault === 'no-answer')) return { keys: ['print.outcome.unconfirmed'], doubtful: true };
  return { keys: when === 'after' ? [WORDS[fault], 'print.fault.comesLater'] : [WORDS[fault]], doubtful: false };
}
