import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { failureWords } from './printOutcome';
import type { PrintState } from './usePrintJob';
import styles from './PrintOutcomeLine.module.css';

type Tone = 'plain' | 'done' | 'doubt' | 'failed';

const WORDS: Readonly<Record<Exclude<PrintState['kind'], 'idle' | 'failed'>, { key: MessageKey; tone: Tone }>> = {
  sending: { key: 'print.outcome.sending', tone: 'plain' },
  waiting: { key: 'print.outcome.waiting', tone: 'plain' },
  printing: { key: 'print.outcome.printing', tone: 'plain' },
  printed: { key: 'print.outcome.printed', tone: 'done' },
  sent: { key: 'print.outcome.sent', tone: 'done' },
  noTaker: { key: 'print.outcome.noTaker', tone: 'failed' },
  unconfirmed: { key: 'print.outcome.unconfirmed', tone: 'doubt' },
};

// What became of the print, one line under the Print button. Always in the page, so a change is announced.
export function PrintOutcomeLine({ state }: { state: PrintState }) {
  const { t } = useT();
  let text = '';
  let tone: Tone = 'plain';
  if (state.kind === 'failed') {
    const words = failureWords(state.failure);
    text = words.keys.map(key => t(key)).join(' ');
    tone = words.doubtful ? 'doubt' : 'failed';
  } else if (state.kind !== 'idle') {
    text = t(WORDS[state.kind].key);
    tone = WORDS[state.kind].tone;
  }
  return <p role="status" className={styles.line} data-tone={tone}>{text}</p>;
}
