import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import type { RouteObject } from 'react-router';
import { useT } from '../i18n/useT';
import { FoodcostProvider, useFoodcostStore } from '../foodcost/FoodcostContext';
import { messageText } from '../foodcost/foodcostMessages';
import { NO_ORIGIN } from '../foodcost/foodcostPath';
import { ScrollTopContext } from '../foodcost/foodcostNav';
import { HandBackProvider, useHandBackState } from '../foodcost/handBack';
import { MarginHistory } from '../foodcost/MarginHistory';
import { ProductEditor } from '../foodcost/ProductEditor';
import { StatusMessageProvider, useStatusMessage } from '../ui/StatusMessage';
import { fakeFoodcostSource } from './fakeFoodcostSource';
import type { FakeFoodcostSource } from './fakeFoodcostSource';
import { renderApp } from './renderApp';

// Draws the product editor (its read view and its form) ALONE, inside a FoodcostProvider fed by the same in-memory source as renderFoodcost,
// behind a router of its own (step B2, 29 Nov 2026). The editor's specs go through this, not through the Food cost section's routes: those
// become read-only (slice 8), while the editor lives on in the Ricettario's sheet.
//
// The addresses are the ones the editor has always been written for, so a spec says the same thing it did in the section:
//   /food-cost/product/<id>          a card (read, then the pencil, as ever)
//   /food-cost/product/<id>/history  its margin history
//   /food-cost/new                   a new card
//   anything else, `/food-cost` included: a bare landing page (where Back and a delete lead to)
// There is no list beside the editor and no shell: a spec that needs the list, the tabs or the routing is a spec of the SECTION.
type Options = NonNullable<Parameters<typeof renderApp>[1]> & {
  source?: FakeFoodcostSource;
};

function StoreMessages() {
  const { t } = useT();
  const store = useFoodcostStore();
  const say = useStatusMessage();
  useEffect(() => store.onMessage(message => { say(messageText(t, message)); }), [store, say, t]);
  return null;
}

// One frame for every address, as the section is one: the store and the status line outlive a move from the card to the landing page
// (a delete says «Product deleted.» on the way out).
function Frame() {
  const handBack = useHandBackState();
  return (
    <FoodcostProvider>
      <StatusMessageProvider>
        <StoreMessages />
        <HandBackProvider value={handBack}>
          <ScrollTopContext value={() => undefined}><Outlet /></ScrollTopContext>
        </HandBackProvider>
      </StatusMessageProvider>
    </FoodcostProvider>
  );
}

// ⚠️ ONE ELEMENT FOR EVERY ADDRESS, as the section has: a new card saved for the first time moves from `/food-cost/new` to its own address and
// the editor must stay mounted through that move (it holds the «just saved» read view), so the route table cannot give each address its own element.
function Screen() {
  const { pathname } = useLocation();
  const rest = pathname.replace(/^\/food-cost\/?/, '');
  if (rest === 'new') return <ProductEditor id={null} origin={NO_ORIGIN} />;
  const match = /^product\/([^/]+)(\/history)?$/.exec(rest);
  if (match === null) return <p>Food cost landing</p>;
  let id: string;
  try { id = decodeURIComponent(match[1] ?? ''); } catch { return <p>Food cost landing</p>; }
  return match[2] === undefined ? <ProductEditor id={id} origin={NO_ORIGIN} /> : <MarginHistory id={id} origin={NO_ORIGIN} />;
}

export const cardEditorRoutes: RouteObject[] = [{ element: <Frame />, children: [{ path: '*', element: <Screen /> }] }];

export function renderCardEditor(path: string, { source = fakeFoodcostSource(), ...options }: Options = {}) {
  const view = renderApp(path, { ...options, routes: cardEditorRoutes, data: { foodcost: () => source, ...options.data } });
  return { ...view, source };
}
