import { useEffect, useState } from 'react';
import { useDataServices } from '../data/DataContext';
import { useSession } from '../session/SessionContext';

// The recipe book, live only while the bookings summary is open (P14). `confirmed`: the server has answered at least once —
// this device's own copy may hold only the few recipes it once read. `failed`: refused or broken (onSnapshot does not resubscribe).
export type SummaryRecipes = {
  readonly byId: ReadonlyMap<string, unknown>;
  readonly loaded: boolean;
  readonly confirmed: boolean;
  readonly failed: boolean;
};

const START: SummaryRecipes = { byId: new Map(), loaded: false, confirmed: false, failed: false };

export function useSummaryRecipes(): SummaryRecipes {
  const services = useDataServices();
  const { locationId } = useSession();
  const [state, setState] = useState<SummaryRecipes>(START);
  useEffect(() => {
    if (!locationId) return undefined;
    return services.recipes(locationId).watchRecipes(
      (list, { fromServer }) => {
        setState(was => ({ byId: new Map(list.map(doc => [doc.id, doc])), loaded: true, confirmed: was.confirmed || fromServer, failed: false }));
      },
      () => { setState(was => ({ ...was, loaded: true, failed: true })); },
    );
  }, [services, locationId]);
  return state;
}
