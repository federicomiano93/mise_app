import type { Booking } from './bookingModel';
import { COMMON_FIRST_NAMES } from './commonNames';
import { foldName } from './nameSuggestions';

// «Is this customer already booked that day?» (the owner's ask, 29 Dec 2026), so two bookings are never confused. Pure: the name
// being typed and the held bookings in, the matching ones out. It only warns; nothing is ever blocked or stored.

export type NameMatchKind = 'same' | 'similar';
export type NameMatch = { readonly booking: Booking; readonly kind: NameMatchKind };

// Words that belong to the one after them, so «Di Gregorio», «di gregorio» and «DiGregorio» are one surname and «D Agata» is D'Agata.
// ⚠️ Not «santa»: it is a first name too, and «Santa Russo» must still be a Russo.
const PARTICLES: ReadonlySet<string> = new Set([
  'di', 'de', 'del', 'della', 'dello', 'dei', 'da', 'la', 'lo', 'li', 'd', 'san', 'mac', 'mc', 'van', 'von', 'el', 'al',
]);

// The first names a great many people share: two customers with only one of these in common are not alike.
const FIRST_NAMES: ReadonlySet<string> = new Set(COMMON_FIRST_NAMES.map(foldName));

// The shortest word two different names can be alike through (initials and particles are not enough).
const SHARED_LETTERS = 3;

// The name as words, case, accents and apostrophes folded away. A particle at the end has nothing to join and stays a word.
function nameWords(name: string): string[] {
  const words: string[] = [];
  let particles = '';
  for (const word of name.split(/\s+/).map(foldName)) {
    if (word === '') continue;
    if (PARTICLES.has(word)) particles += word;
    else {
      words.push(particles + word);
      particles = '';
    }
  }
  if (particles !== '') words.push(particles);
  return words;
}

// SAME: the same words in any order. SIMILAR: one telling word in common. ⚠️ The first-name list is Italian: anywhere else only the
// two LAST words (the surnames) are compared.
export function nameMatch(typed: string, other: string, italian: boolean): NameMatchKind | null {
  const mine = nameWords(typed);
  const theirs = nameWords(other);
  if (mine.length === 0 || theirs.length === 0) return null;
  const mineSet = new Set(mine);
  const theirSet = new Set(theirs);
  if (mineSet.size === theirSet.size && [...mineSet].every(word => theirSet.has(word))) return 'same';
  const telling = (word: string) => word.length >= SHARED_LETTERS && (!italian || !FIRST_NAMES.has(word));
  const last = mine[mine.length - 1] ?? '';
  const alike = italian
    ? mine.some(word => telling(word) && theirSet.has(word))
    : telling(last) && last === theirs[theirs.length - 1];
  return alike ? 'similar' : null;
}

// The bookings of `date` whose customer has the same or a similar name, earliest first. Cancelled ones and the one being edited
// are left out; nothing while no day is chosen.
export function findNameMatches({ name, date, editingId, bookings, italian }: {
  readonly name: string;
  readonly date: string;
  readonly editingId: string | null;
  readonly bookings: readonly Booking[];
  readonly italian: boolean;
}): NameMatch[] {
  if (date === '') return [];
  const found: NameMatch[] = [];
  for (const booking of bookings) {
    if (booking.date !== date || booking.status === 'cancelled' || booking.id === editingId) continue;
    const kind = nameMatch(name, booking.customerName, italian);
    if (kind !== null) found.push({ booking, kind });
  }
  return found.sort((a, b) => a.booking.time.localeCompare(b.booking.time) || (a.booking.number ?? 0) - (b.booking.number ?? 0));
}
