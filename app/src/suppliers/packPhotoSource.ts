// packPhotoSource.ts — reading a packet from photographs, and the venue's switch for it (step 3e-8): the two Cloud Functions
// of js/orders/firebase-photo.js and js/orders/firebase-features.js, `readPackIngredientsFromPhotos` and `setPackPhoto`,
// behind an injected call so a spec can fake them (packPhotoSource.spec.ts). Nothing here touches Firestore: the photographs
// are sent to the function and thrown away, and the switch is written by the server.
//
// ⚠️ THE VENUE IS THE ONE THIS SOURCE WAS MADE FOR, never one a screen passes in: the source is made per open venue
// (DataServices), as every other section's.
import { PHOTO_CLIENT_TIMEOUT_MS, SWITCH_TIMEOUT_MS } from '../recipes/photoSource';
import type { CallFunction, PhotoImage } from '../recipes/photoSource';

// ⚠️ THE SAME TWO NUMBERS AS THE RECIPE READER, ON PURPOSE: the same function options (`PHOTO_CALL`, 120 s) and the same
// platform default for the switch. packPhotoSource.spec.ts reads both server files and pins the margin.
export { PHOTO_CLIENT_TIMEOUT_MS, SWITCH_TIMEOUT_MS };

export interface PackPhotoSource {
  // The reader's answer as the function returned it (the card reads it through the shared pack-photo-model). REJECTS with the
  // SDK's error (`code`, `message`) when the call fails.
  readPack(images: readonly PhotoImage[]): Promise<unknown>;
  // Turns the venue's pack reader on or off (owner/manager; the server checks). REJECTS when refused or unreachable. The caller
  // then reads the venue again (session.refreshLocation()).
  setPackPhoto(enabled: boolean): Promise<unknown>;
}

export function createPackPhotoSource(call: CallFunction, locationId: string): PackPhotoSource {
  return {
    readPack: images => call('readPackIngredientsFromPhotos', { locationId, images }, PHOTO_CLIENT_TIMEOUT_MS),
    setPackPhoto: enabled => call('setPackPhoto', { locationId, enabled }, SWITCH_TIMEOUT_MS),
  };
}
