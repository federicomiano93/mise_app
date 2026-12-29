import { describe, expect, it } from 'vitest';
import { en } from '../i18n/en';
import { failureWords, parsePrintError, UNKNOWN_FAILURE } from './printOutcome';

const FAULTS = ['unreachable', 'no-answer', 'paper-out', 'ribbon-out', 'head-open', 'paused', 'busy', 'fault', 'unconfirmed'];

describe('parsePrintError', () => {
  it('reads «when:fault» for every fault, both ways', () => {
    for (const when of ['before', 'after']) {
      for (const fault of FAULTS) expect(parsePrintError(`${when}:${fault}`)).toEqual({ when, fault });
    }
  });

  it('reads anything else as a failure it cannot name', () => {
    for (const error of ['', 'printer said no', 'before:', 'later:busy', 'before:toString', 'before:busy:again', undefined, 3]) {
      expect(parsePrintError(error)).toEqual(UNKNOWN_FAILURE);
    }
  });
});

describe('failureWords', () => {
  const say = (error: string) => failureWords(parsePrintError(error)).keys.map(key => en[key]).join(' ');

  it('says what to fix before anything was sent', () => {
    expect(say('before:unreachable')).toBe('The printer is off or not connected.');
    expect(say('before:no-answer')).toBe('The printer is off or not connected.');
    expect(say('before:paper-out')).toBe('The roll has run out.');
  });

  it('⚠️ after sending, says the label comes out later so nobody prints it twice', () => {
    expect(say('after:paper-out')).toBe('The roll has run out. The label comes out once it is fixed: don’t print again.');
    expect(failureWords(parsePrintError('after:paper-out')).doubtful).toBe(false);
  });

  it('is unsure after silence', () => {
    for (const error of ['after:no-answer', 'after:unconfirmed', 'before:unconfirmed']) {
      expect(failureWords(parsePrintError(error))).toEqual({ keys: ['print.outcome.unconfirmed'], doubtful: true });
    }
  });

  it('falls back to the «could not send» words', () => {
    expect(say('x')).toBe('Could not send it — try again');
  });
});
