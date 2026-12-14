import { createContext, useContext, useMemo, useRef } from 'react';

// Back from a product, a new product or Settings hands the focus back to the button that opened
// it, so a keyboard or screen-reader user lands where they left instead of at the top of the page.
//
// The buttons that open a screen one level down (a row, «New product», «Settings») register
// themselves here under a name; the section says which one it wants when it opens that screen (and
// the screen says it again when its own Back is pressed); once the list is on screen again, the
// section gives the focus to it — once. Wanted from the opening, so the phone's own back gesture
// (the browser's Back, which runs no code of the screen it leaves) hands the focus back too.
//
// (A copy of stocktake/handBack.ts with this section's openers: a feature never imports from
// another feature's folder.)

// The names the openers register under.
export const NEW_OPENER = 'new';
export const SETTINGS_OPENER = 'settings';
const PRODUCT_PREFIX = 'product:';
export const productOpener = (id: string): string => `${PRODUCT_PREFIX}${id}`;
// The «Overview» and its rows: apart from the list's own rows, which stay mounted (hidden) behind it.
export const PRICES_OPENER = 'prices';
// The costs register's button, beside «Overview».
export const EXPENSES_OPENER = 'expenses';
export const priceOpener = (id: string): string => `price:${id}`;

export interface HandBack {
  // A button that opens a screen one level down. null when it goes away.
  register(name: string, node: HTMLElement | null): void;
  // This opener's screen is open: give it the focus when the list is back.
  expect(name: string): void;
  // The list comes back by a move that is not a step back: nobody is owed the focus.
  forget(): void;
  // Is some opener owed the focus? (a screen that appears asks once, to know whether its own title may take the focus)
  owes(): boolean;
  // The product about to open was picked on the prices sheet: Back hands the focus to ITS row there (the sheet's own button), not to the
  // list's row of the same product, which stays mounted (hidden) behind it. Until the next deliver or forget.
  viaPrices(): void;
  // Gives the focus to the opener that was expected — or, if that one is gone, to «New product» — and
  // forgets it. `onSheet`: the prices sheet is what is on screen — it takes only a product it opened (the expectation is KEPT otherwise,
  // for the list that is still to come back), and falls back to the sheet's own title when that row is gone.
  deliver(onSheet?: boolean): void;
}

// The sheet's title: what the focus falls back to there, because «New product» is on the hidden list.
export const SHEET_TITLE = 'sheet-title';

const NOTHING: HandBack = {
  register() { /* no section around: nothing to hand back to */ },
  expect() { /* ditto */ },
  forget() { /* ditto */ },
  owes: () => false,
  viaPrices() { /* ditto */ },
  deliver() { /* ditto */ },
};

const HandBackContext = createContext<HandBack>(NOTHING);
export const HandBackProvider = HandBackContext.Provider;

export function useHandBack(): HandBack {
  return useContext(HandBackContext);
}

// The state behind the provider: one object for the life of the section, so it never re-renders
// whoever reads it.
export function useHandBackState(): HandBack {
  const openers = useRef(new Map<string, HTMLElement>());
  const wanted = useRef<string | null>(null);
  const onPrices = useRef(false);
  return useMemo<HandBack>(() => ({
    register(name, node) {
      if (node) openers.current.set(name, node);
      else openers.current.delete(name);
    },
    expect(name) {
      wanted.current = name;
    },
    forget() {
      wanted.current = null;
      onPrices.current = false;
    },
    owes: () => wanted.current !== null,
    viaPrices() {
      onPrices.current = true;
    },
    deliver(onSheet = false) {
      const picked = wanted.current;
      if (picked === null) return;
      // The sheet arrived by a move of its own (a product's Back is the only one owed a row): what is expected waits for the list.
      if (onSheet && !onPrices.current) return;
      wanted.current = null;
      // A product opened from the sheet comes back to the sheet's row, named after the same id.
      const viaSheet = onSheet && onPrices.current;
      const name = viaSheet && picked.startsWith(PRODUCT_PREFIX) ? priceOpener(picked.slice(PRODUCT_PREFIX.length)) : picked;
      // ⚠️ ALWAYS CLEARED HERE: a flag left over from a product that was left any other way must not send the list's focus to the sheet.
      onPrices.current = false;
      // ⚠️ THE OPENER MAY BE GONE (a product that was deleted has no row any more): «New product» is always there in Cakes, and «Overview» in
      // Food cost (which has no «New product» since step B2), so the focus lands somewhere instead of dropping to the page. On the sheet both
      // are hidden: its title.
      (openers.current.get(name) ?? openers.current.get(viaSheet ? SHEET_TITLE : NEW_OPENER) ?? (viaSheet ? undefined : openers.current.get(PRICES_OPENER)))?.focus();
    },
  }), []);
}
