import { useEffect, useState } from 'react';
import { useDataServices } from '../data/DataContext';
import { useSession } from '../session/SessionContext';
import type { DeletedBooking } from './bookingModel';
import { RETRY_FIRST_MS, RETRY_MAX_MS } from './bookingsStore';

// The deleted bookings, live, only while «Eliminate» is on screen (P14). `confirmed` once the SERVER has answered: from this device's
// copy alone an empty list is not proof that there are none. A broken stream is asked again like the bookings' own (30 s,
// doubling, at most 5 minutes); what was already shown stays.
export type DeletedState = {
  readonly status: 'loading' | 'ready' | 'error';
  readonly items: readonly DeletedBooking[];
  readonly confirmed: boolean;
};

export function useDeletedBookings(): DeletedState {
  const services = useDataServices();
  const { locationId } = useSession();
  const [state, setState] = useState<DeletedState>({ status: 'loading', items: [], confirmed: false });
  useEffect(() => {
    if (!locationId) return undefined;
    let stop: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = RETRY_FIRST_MS;
    const watch = () => {
      stop = services.bookings(locationId).watchDeleted(
        (items, fromCache) => {
          delay = RETRY_FIRST_MS;
          setState(current => ({ status: 'ready', items, confirmed: current.confirmed || !fromCache }));
        },
        // Logged once, by the source.
        () => {
          stop?.();
          stop = null;
          setState(current => ({ ...current, status: 'error' }));
          timer = setTimeout(watch, delay);
          delay = Math.min(delay * 2, RETRY_MAX_MS);
        },
      );
    };
    watch();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      stop?.();
    };
  }, [services, locationId]);
  return state;
}
