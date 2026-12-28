import type { Ref } from 'react';
import { Printer } from 'lucide-react';
import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import iconStyles from '../shell/BandIcon.module.css';
import { monthOf } from './bookingModel';
import type { Booking } from './bookingModel';
import { useBookings } from './BookingsContext';
import { sheetBookings } from './slotSheet';

// The picked day's bookings still to hand over: what «Stampa fascia» can print. None while the day's month is not read yet.
export function useSheetBookings(day: string): readonly Booking[] {
  const { status, month, through, items } = useBookings();
  const shown = monthOf(day);
  const covered = status !== 'loading' && month !== null && through !== null && month <= shown && shown <= through;
  return covered ? sheetBookings(items, day) : [];
}

// «Stampa fascia» / «Print slot» (28 Dec 2026): a printer icon beside the settings gear, the owner's choice after trying the tablet
// (it was a wide button beside the day's title). Its name is said to assistive technology only.
export function SlotSheetButton({ onPress, ref }: { onPress: () => void; ref?: Ref<HTMLButtonElement> }) {
  const { t } = useT();
  return (
    <Button ref={ref} variant="bare" className={iconStyles.icon} aria-label={t('bookings.sheet.button')} onPress={onPress}>
      <Printer aria-hidden="true" />
    </Button>
  );
}
