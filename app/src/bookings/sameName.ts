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
// The box suggests the commonest; here the rest count too, or «Giovanna Rossi» would warn about «Giovanna Greco».
const MORE_FIRST_NAMES = 'ada adele agata agatino agnese alba alberto alda aldo alessandra alessia alessio alfio alfonso alfredo alice alida amalia '
  + 'amedeo amelia anastasia andreina angela angelica angelina angelo anita annalisa annamaria annunziata antonella antonello antonina antonino '
  + 'arianna armando arturo asia assunta aurelio aurora barbara bartolomeo beatrice benedetta benedetto benito bernardo bianca biagio brigida bruna '
  + 'bruno calogera calogero camilla carla carlotta carmela carmelina carmelo carmen carolina caterina cataldo catia cecilia celeste cesare cettina '
  + 'chiara cinzia cira ciro clara claudia claudio clelia concetta concettina corrado cosimo costantino cristian cristiano cristina damiano daniela '
  + 'daniele danilo daria dario davide debora deborah delia denise desiree diana diego dino domenica domenico donata donatella donato dora edoardo '
  + 'elena eleonora elia eliana elio elisa elisabetta emanuela emanuele emilia emiliano emilio emma enrica enrico enza enzo ermanno ernesto ester '
  + 'ettore eugenia eugenio eva fabiana fabio fabiola fabrizio fatima federica federico felice ferdinando fernando filippa filippo fiorella flavia '
  + 'flavio franca francesca francesco franco fulvio gabriele gabriella gaetana gaetano gaia gaspare gemma gennaro gerardo gessica giacoma giacomo '
  + 'giada gianfranco gianluca gianluigi gianmarco gianna gianni gianpaolo gianpiero gilda gina gino gioacchino gioia giordano giorgia giorgio '
  + 'giovanna giovanni giuditta giulia giuliana giuliano giulio giuseppa giuseppe giuseppina giusi giusy grazia graziana graziano graziella greta '
  + 'guglielmo guido ida ignazia ignazio igor ilaria ilenia immacolata ines irene iris isabella isidoro italia italo ivan ivana ivano jessica katia '
  + 'lara laura lea leonarda leonardo letizia lia liborio licia lidia liliana lina lino lisa livia livio loredana lorena lorenza lorenzo loretta '
  + 'luca lucia luciana luciano lucio lucrezia ludovica luigi luigia luigina luisa maddalena manuel manuela mara marcella marcello marco margherita '
  + 'maria marianna mariano mariella marina marinella mario marisa marta martina martino massimiliano massimo matilde matteo mattia maura maurizio '
  + 'mauro melania melissa melo michela michele milena mimmo mirco mirella miriam mirko monica morena nadia natale natalia nella nello nicola '
  + 'nicoletta nicolo nicolas nina ninetta nino noemi nunzia nunzio olga orazia orazio oriana ornella osvaldo ottavio palma palmira paola paolo '
  + 'pasquale pasqualina patrizia patrizio piera pierangelo pierluigi piero pietra pietro pina pino pinuccia pippa pippo placido provvidenza rachele '
  + 'raffaela raffaele raffaella raimondo rebecca regina renata renato renzo riccardo rita roberta roberto rocco romina rosa rosalba rosalia rosanna '
  + 'rosario rosaria rosetta rosita rossana rossella rosy rosi sabina sabrina salvatore salvatrice salvina salvo samantha samuel samuele sandra '
  + 'sandro santa santina santino santo sara saro sarina saverio sebastiana sebastiano serena sergio silvana silvano silvia silvio simona simone '
  + 'sofia sonia stefania stefano stella susanna tania tanino tatiana tea teresa tina tino tiziana tiziano tommaso tony toni totò tullio turi ugo '
  + 'umberto valentina valentino valeria valerio vanessa vera veronica vincenza vincenzo viola violetta virginia vito vittoria vittorio viviana '
  + 'walter wanda ylenia yvonne zaira';
const FIRST_NAMES: ReadonlySet<string> = new Set([...COMMON_FIRST_NAMES, ...MORE_FIRST_NAMES.split(' ')].map(foldName));

// Said before a name, never part of it: «Sig.ra Rossi» is «Rossi».
const TITLES: ReadonlySet<string> = new Set([
  'sig', 'ra', 'sigra', 'signor', 'signore', 'signora', 'signorina', 'dott', 'dottor', 'dottore', 'dottoressa', 'ssa', 'dr', 'prof', 'avv', 'ing', 'geom',
  'mr', 'mrs', 'ms', 'miss',
]);
// ⚠️ Punctuation parts words too: «Rossi.» (two quick spaces on a tablet's keyboard) is «Rossi».
const BETWEEN_WORDS = /[^\p{L}\p{M}\p{N}'’‘`´]+/u;

// The shortest word two different names can be alike through (initials and particles are not enough).
const SHARED_LETTERS = 3;

// The name as words, case, accents and apostrophes folded away. A particle at the end has nothing to join and stays a word.
function nameWords(name: string): string[] {
  const all = name.split(BETWEEN_WORDS).map(foldName).filter(word => word !== '');
  const telling = all.filter(word => !TITLES.has(word));
  const words: string[] = [];
  let particles = '';
  for (const word of telling.length > 0 ? telling : all) {
    if (PARTICLES.has(word)) particles += word;
    else {
      words.push(particles + word);
      particles = '';
    }
  }
  if (particles !== '') words.push(particles);
  return words;
}

// SAME: the same words in any order, or the same letters parted otherwise («Mariagrazia», «Maria Grazia»). SIMILAR: one telling word in common. ⚠️ The first-name list is Italian: anywhere else only the
// two LAST words (the surnames) are compared.
export function nameMatch(typed: string, other: string, italian: boolean): NameMatchKind | null {
  const mine = nameWords(typed);
  const theirs = nameWords(other);
  if (mine.length === 0 || theirs.length === 0) return null;
  const mineSet = new Set(mine);
  const theirSet = new Set(theirs);
  if (mineSet.size === theirSet.size && [...mineSet].every(word => theirSet.has(word))) return 'same';
  if (mine.join('') === theirs.join('')) return 'same';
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
