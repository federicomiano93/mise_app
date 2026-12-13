import type { DocData } from '../session/backend';

// Is reading a packet from a photograph switched on for this venue?
//
// ⚠️ OFF UNLESS THE FIELD SAYS true, and only a literal true — its own field, not recipePhoto (two switches, his decision of
// 24 Aug 2026), and NOT inside `sections` (a missing key there means yes). Each tap spends money, so a venue that never asked
// for it must never find it on. The function that actually refuses (functions/pack-photo-model.js packPhotoEnabled) reads it
// the same way.
export function packPhotoOn(location: DocData | null): boolean {
  return location !== null && location.packPhoto === true;
}
