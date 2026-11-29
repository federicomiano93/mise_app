import { useEffect, useState } from 'react';
import { markBusy } from '../session/busy';
import type { MessageKey } from '../i18n/en';
import type { MessageParams } from '../i18n/i18n';
import { useMakeHeldStore } from './FoodcostContext';
import { messageText } from './foodcostMessages';
import type { FoodcostStore } from './foodcostStore';

// How the Ricettario says what the store reports: its status message and the interface language, read when something is said (so the
// current ones). Set by the Ricettario for the whole visit, so a refusal that comes AFTER the sheet has closed is still heard.
export interface CostVoice {
  say(text: string, ms?: number): void;
  t(key: MessageKey, params?: MessageParams): string;
}

// The Ricettario's slot for the ONE store of a visit (recipes/costStoreSlot.ts): it holds what the lazy module makes, without knowing what
// it is.
export interface CostStoreSlot {
  // The value held, or — the first time — the one `make` makes, held with the way to stop it.
  obtain(make: () => { value: unknown; stop: () => void }): unknown;
  // The Ricettario closes: stop what is held and let go of it.
  close(): void;
  // Who says the store's messages (CostVoice); the Ricettario puts itself here while it is on screen.
  readonly voice: { current: CostVoice | null };
}

// ⚠️ THE STORE'S TWO DUTIES THAT LAST THE WHOLE VISIT, not only while the sheet is open (review, 29 Nov 2026): what it reports (a refused save, a
// broken stream) goes to the Ricettario's status message, and a write not yet answered holds the session's busy marker (quiet: a closed window
// loses nothing, the browser's own database keeps the write). Both stop with the store.
function held(store: FoodcostStore, slot: CostStoreSlot): { value: unknown; stop: () => void } {
  const offMessages = store.onMessage(message => {
    const voice = slot.voice.current;
    if (voice !== null) voice.say(messageText(voice.t, message));
  });
  let release: (() => void) | null = null;
  const offBusy = store.subscribe(() => {
    const unsent = store.getSnapshot().unsent;
    if (unsent && release === null) release = markBusy({ quiet: true });
    else if (!unsent && release !== null) { release(); release = null; }
  });
  return { value: store, stop: () => { offMessages(); offBusy(); release?.(); release = null; store.stop(); } };
}

// ⚠️ THE STORE OF THE VISIT (step B1, F2): made here the first time a recipe page needs it, kept by the Ricettario's slot, started by whoever
// shows it (start() is idempotent) and stopped ONLY by the slot when the Ricettario closes. Every consumer asks the slot in its render, so two
// parts drawn in the same commit never make two stores (two sets of listeners); the effect asks again, because StrictMode's clean-up of the
// section lets the slot go of a store its children are still holding.
export function useHeldCostStore(slot: CostStoreSlot): FoodcostStore {
  const make = useMakeHeldStore();
  const [store] = useState(() => slot.obtain(() => held(make(), slot)) as FoodcostStore);
  useEffect(() => {
    slot.obtain(() => held(store, slot));
    store.start();
  }, [slot, store]);
  return store;
}

