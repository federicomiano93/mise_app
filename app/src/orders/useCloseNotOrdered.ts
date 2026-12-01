import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { useT } from '../i18n/useT';
import { useStatusMessage } from '../ui/StatusMessage';
import { useConfirm } from '../ui/useConfirm';
import { useOrdersStore } from './OrdersContext';

// «Close as not ordered» and «Reopen», shared by the supplier's own screen and the order summary (the owner looked for them on the
// supplier's screen on 30 Nov 2026). What differs per screen is given to `track()` on every draw: the supplier's name, what the screen
// offers NOW and how many lines it holds, and where «leave to the list» goes. `fallback` says where the focus goes after «Reopen» when
// the close button is not drawn.
export type CloseTrack = { offer: '' | 'skip' | 'reopen'; lines: number; name: string; leaveToList: () => void };

export function useCloseNotOrdered(id: string, fallback: () => HTMLElement | null | undefined): {
  track: (now: CloseTrack) => void;
  close: () => void;
  reopen: () => void;
  dialog: ReactNode;
  closeButton: RefObject<HTMLButtonElement | null>;
} {
  const { t } = useT();
  const store = useOrdersStore();
  const say = useStatusMessage();
  const [confirm, dialog, dismiss] = useConfirm();
  const askingToClose = useRef(false);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  // After «Reopen» its own button goes: the focus is handed to what takes its place, once drawn. ⚠️ ONCE THE SCREEN NO LONGER
  // OFFERS «Reopen», not at the next draw: Firestore reports the reopen a moment later, and focused before it the title took it.
  const [refocus, setRefocus] = useState(false);
  // What the screen offers NOW, for the question below, which is answered later (code review, 8 Nov 2026).
  const latest = useRef<CloseTrack>({ offer: '', lines: 0, name: '', leaveToList: () => undefined });
  // The supplier on show NOW, and the frames a close waits before leaving (cancelled if the screen goes first).
  const shownId = useRef(id);
  shownId.current = id;
  const leaving = useRef<number[]>([]);

  // ⚠️ ANOTHER SUPPLIER IN THE SAME SCREEN (the split keeps one supplier screen while the person picks the next row): a question
  // still open, or a focus still owed after «Reopen», belonged to the one before. Without this a close asked on A could be answered
  // over B and announce «B closed» (code review, 1 Dec 2026).
  useEffect(() => () => {
    dismiss();
    setRefocus(false);
  }, [id, dismiss]);
  useEffect(() => () => { leaving.current.forEach(cancelAnimationFrame); }, []);

  useEffect(() => {
    if (!refocus || latest.current.offer === 'reopen') return;
    setRefocus(false);
    (closeButton.current ?? fallback())?.focus();
  });

  const closeAsNotOrdered = async () => {
    if (askingToClose.current) return;
    askingToClose.current = true;
    let ok = false;
    try {
      ok = await confirm({
        title: t('ord.summary.closeTitle', { supplier: latest.current.name }),
        message: t('ord.summary.closeMessage'),
        okLabel: t('ord.summary.closeOk'),
        cancelLabel: t('common.cancel'),
      });
    } finally {
      askingToClose.current = false;
    }
    if (!ok || shownId.current !== id) return;
    // ⚠️ ASKED AGAIN AFTER THE ANSWER, a DIFFERENCE from the current app: quantities typed by a colleague (or the order placed)
    // while the question was open would otherwise be closed as «not ordered», and the strip and the kiosk would stay silent
    // about an order that is typed. Nothing is said: the screen now shows what changed.
    if (latest.current.offer !== 'skip' || latest.current.lines > 0) return;
    // LOCAL-FIRST: Firestore shows the close at once (offline too); a refusal is said by the section and taken back.
    void store.closeNotOrdered(id);
    say(t('ord.summary.closedDone', { supplier: latest.current.name }));
    // ⚠️ LEAVE ONLY ONCE THE QUESTION HAS GIVEN THE FOCUS BACK: the dialog hands it to the pressed button a frame after it closes,
    // and that button is gone by then, so a list already showing lost the focus its row had just been given (driven on the
    // emulator, 1 Dec 2026: the supplier's screen left the focus on the page). Two frames, as useKeepFocus waits for a dialog.
    const first = requestAnimationFrame(() => {
      leaving.current.push(requestAnimationFrame(() => { latest.current.leaveToList(); }));
    });
    leaving.current = [first];
  };

  const reopen = () => {
    setRefocus(true);
    // Refused: «Reopen» stays, and nothing is owed the focus any more.
    void store.reopenToday(id).then(saved => { if (!saved) setRefocus(false); });
    say(t('ord.summary.reopened', { supplier: latest.current.name }));
  };

  return {
    track: now => { latest.current = now; },
    close: () => { void closeAsNotOrdered(); },
    reopen,
    dialog,
    closeButton,
  };
}
