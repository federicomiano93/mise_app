// price-doubt.ts — MISE 2 ONLY (13 Dec 2026): prices that are arithmetically right for the way the line was read, yet not believable
// for the product. A real year of invoices showed the ways a reading goes wrong without any rule noticing: a carton priced as if it
// were one piece, a weight taken from a code, a drink at a food price. None of them is refused: the point is marked
// `doubt: 'price'` and the import screen shows it as «Da controllare» before anything is written (invoice-import-model.ts, checkOf).
// Pure, used by build-import.ts only with `everyKind`. The limits are the owner's reading of what a pastry kitchen pays.

import { BEVERAGE_RE } from './keywords';
import type { LineType } from './classify';
import type { PricingParams } from './pricing';

// A believable price per kilo or litre of FOOD, in euros. Salt, water and ice are exempt from the floor (they really cost cents).
export const FOOD_PRICE_FLOOR = 0.3;
export const FOOD_PRICE_CEILING = 100;
// A believable price per litre of a DRINK, wine and prosecco excepted.
export const DRINK_PRICE_CEILING = 12;
// A price this many times above or below the product's own median is doubted (three prices at least are needed to have a median).
export const MEDIAN_FACTOR = 5;
// A carton with a piece of this weight or less and no count is probably a count of pieces read as a single piece.
export const SMALL_PIECE_G = 500;

const CHEAP_FOOD_RE = /(?:^|[^A-Z0-9])(?:SALE|ACQUA|GHIACCIO)(?![A-Z0-9])/iu;
const WINE_RE = /(?:^|[^A-Z0-9])(?:VINO|PROSECCO|SPUMANTE)(?![A-Z0-9])/iu;

export interface DoubtInput {
  type: LineType;
  description: string;
  params: PricingParams;
  // The invoice's own unit of measure on the newest line of the product («CT», «PZ», «KG»).
  unit: string;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[middle] as number) : (((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2);
};

// True when the carton of the newest line holds a small piece and no count: «110G», one CT, 30 euros.
function cartonOfSmallPiece(input: DoubtInput): boolean {
  if (String(input.unit || '').replace(/[\s.]+/g, '').toUpperCase() !== 'CT') return false;
  const { pack, packCount } = input.params;
  if (!pack || packCount) return false;
  const grams = pack.unit === 'kg' || pack.unit === 'l' ? pack.size * 1000 : pack.size;
  return grams > 0 && grams <= SMALL_PIECE_G;
}

// One flag per price, in the order of `prices`: true when that price is not believable for this product.
// `trusted` says which prices are «da verificare» (false): those are left out of the median, they are not what the product costs.
export function doubtfulPrices(input: DoubtInput, prices: readonly number[], trusted: readonly boolean[] = prices.map(() => true)): boolean[] {
  const unit = input.params.priceUnit;
  const scaled = unit === 'kg' || unit === 'l';
  const reliable = prices.filter((_, index) => trusted[index] !== false);
  const own = reliable.length >= 3 ? median(reliable) : null;
  const carton = cartonOfSmallPiece(input);
  const drink = input.type === 'rivendita' && BEVERAGE_RE.test(input.description) && !WINE_RE.test(input.description);
  const food = input.type === 'ingrediente';
  return prices.map((price) => {
    if (carton) return true;
    if (own !== null && own > 0 && (price > own * MEDIAN_FACTOR || price < own / MEDIAN_FACTOR)) return true;
    if (!scaled) return false;
    if (food) return price > FOOD_PRICE_CEILING || (price < FOOD_PRICE_FLOOR && !CHEAP_FOOD_RE.test(input.description));
    return drink && unit === 'l' && price > DRINK_PRICE_CEILING;
  });
}
