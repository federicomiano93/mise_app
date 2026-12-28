import { useId, useState } from 'react';
import { flushSync } from 'react-dom';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { SettingSwitch } from '../ui/SettingSwitch';
import { monthMayBeCut } from './bookingModel';
import type { Booking } from './bookingModel';
import { slotsOf } from './bookingSettings';
import { useBookingSettings, useBookings } from './BookingsContext';
import { READ_LIMIT } from './bookingsSource';
import { slipLocale, slipUnitWords, spellDate } from './bookingWords';
import { perPieceProducts } from './labSlips';
import { printSlip } from './slipHost';
import { SlotSheetPages } from './SlotSheetPages';
import {
  chosenGroups, defaultGroup, groupPieces, sameProductTwoWeights, sheetPages, sheetRefused, sheetSlips, slotGroups, toggleSlot, tooManyTogether,
} from './slotSheet';
import type { SlotChoice, SlotGroup } from './slotSheet';
import { usePriceList } from './usePriceList';
import styles from './SlotSheetDialog.module.css';

// «Stampa fascia» (28 Dec 2026): which time slots of the day — one, several or the whole day, each on sheets of its own — with or without the weight, then Print — every slip of the slot on A4
// (slotSheet.ts). Paper, 21 slips a sheet: nothing is asked for a large print, only the refusal above the limit stands.

// The switch as this device left it; on the first time. Under a kept prefix (KEEP_PREFIXES, both local-data files): a
// sign-out leaves it as it was, it is about the device and holds nothing of anybody.
export const SHEET_WEIGHT_KEY = 'bookings-slot-sheet-weight';

// ⚠️ Storage can be blocked or full: the dialog works all the same.
function readShowWeight(): boolean {
  try { return window.localStorage.getItem(SHEET_WEIGHT_KEY) !== '0'; } catch { return true; }
}
function writeShowWeight(show: boolean): void {
  try { window.localStorage.setItem(SHEET_WEIGHT_KEY, show ? '1' : '0'); } catch { /* not remembered */ }
}

const nowTime = (): string => {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
};

type Props = {
  readonly day: string;
  readonly today: string;
  // The day's bookings still to hand over (sheetBookings).
  readonly bookings: readonly Booking[];
  readonly onClose: () => void;
};

export function SlotSheetDialog({ day, today, bookings, onClose }: Props) {
  const { t, locale } = useT();
  const { location } = useSession();
  const { settings, status } = useBookingSettings();
  const { list, loaded, unavailable } = usePriceList();
  // ⚠️ A SHEET THAT LOOKS COMPLETE AND IS NOT loses a customer: said in the dialog, never a block (printing offline is useful).
  const stored = useBookings();
  const incomplete = !navigator.onLine || !stored.confirmed || stored.status === 'error' || monthMayBeCut(stored.items.length, READ_LIMIT);
  // As the booking page's «Lab»: before the list and the settings have answered, the pieces cannot be counted.
  const ready = loaded && status === 'ready';
  const ids = useId();
  const [showWeight, setShowWeight] = useState(readShowWeight);
  const [now] = useState(nowTime);
  const [picked, setPicked] = useState<SlotChoice | null>(null);

  const perPiece = perPieceProducts(list.items, settings.perPieceSlips);
  const groups = ready ? slotGroups(bookings, slotsOf(settings)) : [];
  // ⚠️ THE SLOT NEVER MOVES BY ITSELF: the default is taken once, and a slot emptied by another device leaves nothing chosen — a
  // booking saved just before the tap must not send another slot to the printer.
  const first = defaultGroup(groups, day === today, now);
  if (picked === null && first !== null) setPicked([first.key]);
  const chosen = chosenGroups(groups, picked ?? []);
  const whole = chosen.length === groups.length;
  const wrong = chosen.filter(g => sheetRefused(g, perPiece));
  const tooMany = wrong.length > 0;
  const together = !tooMany && tooManyTogether(chosen, perPiece);
  const piecesOf = (some: readonly SlotGroup[]): number => some.reduce((sum, g) => sum + groupPieces(g, perPiece), 0);
  // Without the list every line is one slip, whatever its pieces (an empty one may be a list this device never read).
  const uncounted = ready && settings.perPieceSlips && (unavailable || list.items.length === 0);
  const alike = showWeight ? [] : sameProductTwoWeights(chosen.flatMap(g => g.bookings));

  const summaryOf = (some: readonly SlotGroup[]): string => t('bookings.sheet.summary', {
    orders: t('bookings.sheet.orders', { n: some.reduce((sum, g) => sum + g.bookings.length, 0) }),
    pieces: t('bookings.sheet.pieces', { n: piecesOf(some) }),
  });

  function print() {
    if (chosen.length === 0 || tooMany || together) return;
    const paperLocale = slipLocale(location, locale);
    const paper = { locale: paperLocale, unitWord: slipUnitWords(location), showWeight };
    // ⚠️ EVERY SLOT STARTS ON A SHEET OF ITS OWN: a slip does not say its time, so slots cut from one sheet could not be told apart.
    const sheet = chosen.map(g => (
      <SlotSheetPages
        key={g.key}
        pages={sheetPages(sheetSlips(g.bookings, perPiece, paper))}
        heading={`${spellDate(day, paperLocale)}, ${g.start}–${g.end}`}
        summary={summaryOf([g])}
      />
    ));
    // ⚠️ THE DIALOG GOES FIRST: while it is open the page cannot scroll, and a print taken then can stop at the first sheet.
    flushSync(onClose);
    printSlip(sheet, undefined, 'sheet');
  }

  return (
    <Dialog
      isOpen
      title={t('bookings.sheet.title')}
      onClose={onClose}
      actions={
        <>
          <Button key="cancel" autoFocus onPress={onClose}>{t('common.cancel')}</Button>
          <Button key="print" variant="primary" isPending={!ready} isDisabled={ready && (chosen.length === 0 || tooMany || together)} onPress={print}>
            {t('bookings.slipChoice.print')}
          </Button>
        </>
      }
    >
      {/* The door is in the title bar, away from the day's own heading: the dialog says which day it prints. */}
      <p className={styles.day}>{spellDate(day, locale)}</p>
      {!ready ? <p role="status">{t('bookings.loading')}</p> : (
        <div role="group" aria-label={t('bookings.sheet.slots')} className={styles.choices}>
          {groups.length > 1 ? (
            <label className={styles.choice} data-checked={whole}>
              <input
                type="checkbox"
                checked={whole}
                ref={box => { if (box) box.indeterminate = !whole && chosen.length > 0; }}
                className={styles.box}
                onChange={() => { setPicked(whole ? [] : 'all'); }}
              />
              <span className={styles.label}>{`${t('bookings.sheet.wholeDay')} · ${summaryOf(groups)}`}</span>
            </label>
          ) : null}
          {groups.map(g => (
            <label key={g.key} className={styles.choice} data-checked={chosen.includes(g)}>
              <input
                type="checkbox"
                checked={chosen.includes(g)}
                className={styles.box}
                onChange={() => { setPicked(toggleSlot(groups, picked ?? [], g.key)); }}
              />
              <span className={styles.label}>{`${g.start}–${g.end} · ${summaryOf([g])}`}</span>
            </label>
          ))}
        </div>
      )}
      <SettingSwitch
        selected={showWeight}
        onChange={show => {
          setShowWeight(show);
          writeShowWeight(show);
        }}
        labelledBy={`${ids}-weight`}
        className={styles.weight}
      >
        <span id={`${ids}-weight`}>{t('bookings.sheet.weight')}</span>
      </SettingSwitch>
      <div role="alert">
        {alike.map(name => <p key={name} className={styles.warn}>{t('bookings.sheet.sameWeight', { name })}</p>)}
        {ready && incomplete ? <p className={styles.warn}>{t('bookings.sheet.incomplete')}</p> : null}
        {uncounted ? <p className={styles.warn}>{t('bookings.sheet.noList')}</p> : null}
        {tooMany ? <p className={styles.warn}>{t('bookings.sheet.refused', { n: piecesOf(wrong) })}</p> : null}
        {together ? <p className={styles.warn}>{t('bookings.sheet.together', { n: piecesOf(chosen) })}</p> : null}
      </div>
      <p className={styles.tip}>{t('bookings.sheet.tip')}</p>
    </Dialog>
  );
}
