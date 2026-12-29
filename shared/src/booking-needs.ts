// booking-needs.ts — what the bookings of a few days ask of the kitchen (Mise 2 only, bookings summary, 28 Dec 2026).
//
// NEW IN MISE 2, no original in the current app. PURE: no Firebase, no DOM, no dictionary, no order for the reader's language.
//
//   line → units sold (kilos, pieces, packs) → × what one unit takes (the price list's `makes`, RAW grams)
//        → the rows of the product's own recipe, shared out in proportion.
//
// ⚠️ ONE LEVEL ONLY (the owner's ask, 28 Dec 2026): what goes INTO a scacciata. A preparation inside it («Broccoli saltati», 250 g) is asked
// for finished, as its row says; its own flour and water are not opened.
// ⚠️ DOUGH BALLS ARE COUNTED: a row named «Panetto…» is one ball for each piece the recipe makes, so two rows are two balls.
// ⚠️ NOTHING IS LEFT OUT IN SILENCE: whatever cannot be worked out is in `uncounted`, with why.
// ⚠️ A CUSTOMER'S CHANGES ARE WEIGHED (the owner's ask, 28 Dec 2026): «senza cipolla» takes away what that product's recipe puts in it,
// «+ acciughe» adds the grams the venue's settings give for that extra on a 1.5 kg piece, in proportion to the piece. A change that
// cannot be weighed is in `uncounted`. Dough balls are never touched by one.

import { changesOf, extraMeant, ingredientMeant, sameIngredient } from './booking-changes';
import { ingredientGrams, isWeighableUnit, linkOf, normalizeLossPct, unitOf } from './catalogue-model';
import { foldName, itemNamed } from './price-list';
import type { PriceItem } from './price-list';

export type NeedLine = {
  readonly productId: string | null;
  readonly name: string;
  readonly qty: number;
  readonly unit: 'pcs' | 'kg';
  readonly weightKg: number | null;
  readonly packSize: number | null;
  readonly packUnit: 'g' | 'kg' | 'pcs' | null;
  readonly note: string;
};
export type NeedBooking = { readonly status: string; readonly total: number | null; readonly lines: readonly NeedLine[] };

// How many of a product, in one way of selling it: 6 pieces of 1.5 kg, 3 kg, 2 packs of 250 g.
export type NeedVariant = {
  readonly qty: number;
  readonly unit: 'pcs' | 'kg' | 'pack';
  readonly weightKg: number | null;
  readonly packSize: number | null;
  readonly packUnit: 'g' | 'kg' | 'pcs' | null;
};
export type Quantities = { readonly pieces: number; readonly packs: number; readonly kg: number };
export type NeedProduct = Quantities & {
  readonly key: string;
  readonly name: string;
  readonly category: string | null;
  readonly variants: readonly NeedVariant[];
};
export type NeedWeight = { readonly key: string; readonly name: string; readonly grams: number };
// An ingredient; a cooked one («Broccoli saltati») also says what goes into the pan for it, from its own recipe and its cooking loss.
// ⚠️ `lossKnown` false: that recipe says no loss, so the raw kilos may read low and the screen says so.
// `unweighed`: its rows with no weight (eggs in pieces, a 0), named so nobody prepares without them.
export type NeedIngredient = NeedWeight & {
  readonly raw: { readonly lossKnown: boolean; readonly rows: readonly { readonly name: string; readonly grams: number }[]; readonly unweighed: readonly string[] } | null;
};
// Dough balls: how many in all, how much they weigh together, and how many of each weight.
export type NeedBalls = NeedWeight & { readonly count: number; readonly sizes: readonly { readonly grams: number; readonly count: number }[] };

export type UncountedReason =
  // A line: typed by hand; a product no longer on the list; one with no recipe published; sold in a way the list no longer says.
  | 'free-text' | 'not-listed' | 'no-recipe' | 'other-unit'
  // A recipe: gone; with no weight in it.
  | 'recipe-gone' | 'recipe-empty'
  // A row of a recipe: an ingredient at 0; one in pieces, spoons or «to taste».
  | 'row-zero' | 'row-no-weight'
  // A customer's change: an extra with no grams in the settings; one that cannot be weighed («senza» something not in the recipe).
  | 'extra-no-grams' | 'change-unknown';
export const CHANGE_REASONS: ReadonlySet<UncountedReason> = new Set(['extra-no-grams', 'change-unknown']);
// `pieces`: how many pieces ask a change that is not weighed, for whoever works it out by hand; 0 for every other reason.
export type Uncounted = { readonly reason: UncountedReason; readonly name: string; readonly within: string | null; readonly pieces: number };

export type BookingNeeds = Quantities & {
  readonly bookings: number;
  readonly withChanges: number;
  readonly takings: number;
  // Bookings with no price in all: `takings` leaves them out.
  readonly withoutTotal: number;
  readonly products: readonly NeedProduct[];
  // To get ready, heaviest first.
  readonly balls: readonly NeedBalls[];
  readonly ingredients: readonly NeedIngredient[];
  readonly uncounted: readonly Uncounted[];
};

// The grams of an extra on a piece of EXTRA_PIECE_KG, from the venue's settings. 0: nothing to weigh (a candle).
export const EXTRA_PIECE_KG = 1.5;
export type ExtraGrams = { readonly name: string; readonly grams: number };
// Every extra of the venue, the ones nobody gave the grams of too (null): without them «+ Provola affumicata» would take those of «Provola».
export type VenueExtra = { readonly name: string; readonly grams: number | null };

type Recipe = { readonly name?: unknown; readonly lossPct?: unknown; readonly ingredients?: unknown };
type RecipeTable = ReadonlyMap<string, unknown>;

const amount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const BALL_RE = /^(panett[oi]|dough balls?)(?![\p{L}])/iu;
const round1 = (value: number): number => Math.round(value * 10) / 10;
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// The units of the list's price a line asks for (kilos, pieces, packs), or null when the line and the list no longer speak alike.
function unitsOf(line: NeedLine, item: PriceItem): number | null {
  const qty = amount(line.qty);
  if (item.per === 'kg') {
    if (line.packSize !== null) return null;
    if (line.unit === 'kg') return qty;
    return amount(line.weightKg) > 0 ? qty * amount(line.weightKg) : null;
  }
  if (line.unit !== 'pcs') return null;
  if (item.per === 'pack') return line.packSize === item.packSize && line.packUnit === item.packUnit ? qty : null;
  return line.packSize === null ? qty : null;
}

// The kilos of product a line is, or null when nothing says it (pieces with no weight).
function kilosOf(line: NeedLine): number | null {
  const qty = amount(line.qty);
  if (line.unit === 'kg') return qty;
  if (line.packSize !== null) return line.packUnit === 'kg' ? qty * amount(line.packSize) : line.packUnit === 'g' ? qty * amount(line.packSize) / 1000 : null;
  return amount(line.weightKg) > 0 ? qty * amount(line.weightKg) : null;
}

const rowsOf = (recipe: Recipe): readonly unknown[] =>
  (Array.isArray(recipe.ingredients) ? (recipe.ingredients as unknown[]).filter(row => row !== null && typeof row === 'object') : []);
const labelOf = (row: unknown): string => textOf((row as { label?: unknown }).label);
const weightOf = (row: unknown): number => (isWeighableUnit(unitOf(row)) ? amount(ingredientGrams(row)) : 0);

function variantOf(line: NeedLine): NeedVariant {
  const qty = amount(line.qty);
  if (line.unit === 'kg') return { qty, unit: 'kg', weightKg: null, packSize: null, packUnit: null };
  if (line.packSize !== null) return { qty, unit: 'pack', weightKg: null, packSize: line.packSize, packUnit: line.packUnit };
  return { qty, unit: 'pcs', weightKg: line.weightKg, packSize: null, packUnit: null };
}

const quantitiesOf = (variants: Iterable<NeedVariant>): Quantities => {
  let pieces = 0;
  let packs = 0;
  let kg = 0;
  for (const variant of variants) {
    if (variant.unit === 'kg') kg += variant.qty;
    else if (variant.unit === 'pack') packs += variant.qty;
    else {
      pieces += variant.qty;
      kg += variant.qty * amount(variant.weightKg);
    }
  }
  return { pieces: round3(pieces), packs: round3(packs), kg: round3(kg) };
};

// The bookings that count: every one that was not cancelled, collected ones included (they were made too).
export function bookingNeeds(
  bookings: readonly NeedBooking[], items: readonly PriceItem[], recipes: RecipeTable, venueExtras: readonly VenueExtra[] = [],
): BookingNeeds {
  const counted = bookings.filter(booking => booking.status !== 'cancelled');
  const products = new Map<string, { name: string; category: string | null; variants: Map<string, NeedVariant> }>();
  const uncounted = new Map<string, Uncounted>();
  const miss = (reason: UncountedReason, name: string, within: string | null = null, pieces = 0): void => {
    const key = JSON.stringify([reason, foldName(name), within]);
    uncounted.set(key, { reason, name, within, pieces: round3(pieces + (uncounted.get(key)?.pieces ?? 0)) });
  };
  // What every unit sold asks for, before any recipe is opened: the products a recipe is for are kept to name one that is gone.
  const asked = new Map<string, { grams: number; products: Set<string> }>();
  const linked = new Map<string, { name: string; grams: number }>();
  const unlinked = new Map<string, { name: string; grams: number }>();
  const add = (map: Map<string, { name: string; grams: number }>, key: string, name: string, grams: number): void => {
    const held = map.get(key);
    if (held) held.grams += grams;
    else map.set(key, { name, grams });
  };

  // What the changes move, kept apart until every recipe is open: an extra joins the ingredient of its name wherever that comes from.
  const extras = new Map<string, { name: string; grams: number }>();
  const removed: { row: unknown; name: string; grams: number }[] = [];
  const change = (line: NeedLine, item: PriceItem | null, name: string): void => {
    // «Senza»: a product whose recipe is not worked out is already said; nothing of it was counted, so nothing is taken away.
    const units = item === null ? null : unitsOf(line, item);
    // Everything this product takes, one entry a row: the rows of its recipes, and the ingredients it takes as they are.
    const takes = item === null || item.makes === null || units === null ? null : item.makes.flatMap(make => {
      const grams = make.grams * units;
      if ('ingredientId' in make) return [{ row: { refId: make.ingredientId }, name: make.name, grams }];
      const recipe = recipes.get(make.recipeId) as Recipe | undefined;
      const rows = recipe ? rowsOf(recipe) : [];
      const total = rows.reduce<number>((sum, row) => sum + weightOf(row), 0);
      return rows.filter(row => labelOf(row) !== '' && !BALL_RE.test(labelOf(row)))
        .map(row => ({ row, name: labelOf(row), grams: total > 0 ? grams * weightOf(row) / total : 0 }));
    });
    // ⚠️ A ROW LEAVES A LINE ONCE, however many times its note says so: twice would take another customer's.
    const out = new Set<NonNullable<typeof takes>[number]>();
    const pieces = line.unit === 'pcs' ? amount(line.qty) : 0;
    for (const one of changesOf(line.note)) {
      const said = one.name.slice(0, 60);
      if (one.kind === 'other') {
        miss('change-unknown', said, name, pieces);
        continue;
      }
      if (one.kind === 'extra') {
        const extra = extraMeant(one.name, venueExtras);
        const kilos = kilosOf(line);
        if (extra?.grams === 0) continue;
        if (extra === null || extra.grams === null) miss('extra-no-grams', said, null, pieces);
        else if (kilos === null) miss('change-unknown', `+ ${said}`, name, pieces);
        else add(extras, foldName(extra.name), extra.name, amount(extra.grams) * kilos / EXTRA_PIECE_KG);
        continue;
      }
      if (takes === null) continue;
      const meant = ingredientMeant(one.name, takes.map(take => take.name));
      const rows = takes.filter(take => meant.includes(take.name));
      // Not in it; or in it with no weight (two eggs): what the kitchen makes without it is not known here.
      if (rows.length === 0 || rows.some(take => take.grams === 0)) miss('change-unknown', said, name, pieces);
      for (const take of rows) out.add(take);
    }
    removed.push(...out);
  };

  for (const line of counted.flatMap(booking => booking.lines)) {
    // A line typed by hand whose name is exactly a product's is that product, as the form itself takes it.
    const item = line.productId === null ? itemNamed(line.name, items) : items.find(one => one.productId === line.productId) ?? null;
    const name = item?.name ?? line.name;
    const key = item?.productId ?? line.productId ?? `name:${foldName(line.name)}`;
    const product = products.get(key) ?? { name, category: item?.category ?? null, variants: new Map<string, NeedVariant>() };
    products.set(key, product);
    const variant = variantOf(line);
    const variantKey = JSON.stringify([variant.unit, variant.weightKg, variant.packSize, variant.packUnit]);
    product.variants.set(variantKey, { ...variant, qty: round3(variant.qty + (product.variants.get(variantKey)?.qty ?? 0)) });

    change(line, item, name);
    if (item === null) { miss(line.productId === null ? 'free-text' : 'not-listed', name); continue; }
    if (item.makes === null) { miss('no-recipe', name); continue; }
    const units = unitsOf(line, item);
    if (units === null) { miss('other-unit', name); continue; }
    for (const make of item.makes) {
      const grams = make.grams * units;
      if ('ingredientId' in make) { add(linked, make.ingredientId, make.name, grams); continue; }
      const held = asked.get(make.recipeId) ?? { grams: 0, products: new Set<string>() };
      held.grams += grams;
      held.products.add(name);
      asked.set(make.recipeId, held);
    }
  }

  const addRow = (row: unknown, label: string, grams: number): void => {
    const link = linkOf(row);
    if (link === null) add(unlinked, foldName(label), label, grams);
    else add(linked, link.kind === 'ingredient' ? link.refId : `recipe:${link.refId}`, label, grams);
  };
  const balls = new Map<string, { name: string; grams: number; sizes: Map<number, number> }>();
  // `grams` RAW grams of a product's recipe, shared out over its rows in proportion.
  const open = (recipe: Recipe, name: string, grams: number): void => {
    const rows = rowsOf(recipe);
    const total = rows.reduce<number>((sum, row) => sum + weightOf(row), 0);
    if (!(total > 0)) { miss('recipe-empty', name); return; }
    for (const row of rows) {
      const label = labelOf(row);
      const weight = weightOf(row);
      if (weight === 0) {
        if (label !== '') miss(isWeighableUnit(unitOf(row)) ? 'row-zero' : 'row-no-weight', label, name);
        continue;
      }
      const batches = grams / total;
      if (BALL_RE.test(label)) {
        const ball = balls.get(foldName(label)) ?? { name: label, grams: 0, sizes: new Map<number, number>() };
        ball.grams += weight * batches;
        ball.sizes.set(weight, (ball.sizes.get(weight) ?? 0) + batches);
        balls.set(foldName(label), ball);
        continue;
      }
      addRow(row, label, weight * batches);
    }
  };
  for (const [id, { grams, products: users }] of asked) {
    const recipe = recipes.get(id) as Recipe | undefined;
    if (recipe) open(recipe, textOf(recipe.name) || [...users].join(', '), grams);
    else for (const user of users) miss('recipe-gone', user);
  }
  for (const { row, name, grams } of removed) if (grams > 0) addRow(row, name, -grams);
  // A row nobody linked joins the linked ingredient of the same name, when there is exactly one: two «Farina 00» would each read short.
  const byName = new Map<string, string[]>();
  for (const [id, { name }] of linked) byName.set(foldName(name), [...(byName.get(foldName(name)) ?? []), id]);
  for (const [key, { name, grams }] of unlinked) {
    const same = byName.get(key) ?? [];
    if (same.length === 1) add(linked, same[0]!, name, grams);
    else add(linked, `name:${key}`, name, grams);
  }
  // Left out of every piece: what remains is a rounding, not an ingredient to weigh.
  const less = new Set(removed.map(one => foldName(one.name)));
  for (const [key, { name, grams }] of linked) if (grams < 0.01 && less.has(foldName(name))) linked.delete(key);
  // ⚠️ Only the same ingredient: «Pomodoro secco» is not the «Pomodoro» of another product of that day.
  for (const { name, grams } of extras.values()) {
    const joins = [...linked].filter(([, one]) => sameIngredient(one.name, name)).map(([key]) => key);
    if (joins.length === 1) add(linked, joins[0]!, name, grams);
    else add(linked, `name:${foldName(name)}`, name, grams);
  }

  const heaviest = (map: ReadonlyMap<string, { name: string; grams: number }>): NeedWeight[] => [...map.entries()]
    .map(([key, { name, grams }]) => ({ key, name, grams: round3(grams) }))
    .sort((a, b) => b.grams - a.grams || a.name.localeCompare(b.name));
  const rawOf = (key: string, label: string, finished: number): NeedIngredient['raw'] => {
    if (!key.startsWith('recipe:')) return null;
    const recipe = recipes.get(key.slice('recipe:'.length)) as Recipe | undefined;
    if (!recipe) { miss('recipe-gone', label); return null; }
    const all = (Array.isArray(recipe.ingredients) ? (recipe.ingredients as unknown[]) : [])
      .filter(row => row !== null && typeof row === 'object')
      .map(row => ({ name: textOf((row as { label?: unknown }).label), grams: isWeighableUnit(unitOf(row)) ? amount(ingredientGrams(row)) : 0 }));
    const rows = all.filter(row => row.grams > 0);
    const total = rows.reduce((sum, row) => sum + row.grams, 0);
    if (!(total > 0)) { miss('recipe-empty', label); return null; }
    const loss = normalizeLossPct(recipe.lossPct);
    const raw = finished / (1 - loss / 100);
    return {
      lossKnown: loss > 0,
      rows: rows.map(row => ({ name: row.name, grams: round3(raw * row.grams / total) })),
      unweighed: all.filter(row => row.grams === 0 && row.name !== '').map(row => row.name),
    };
  };
  const list = [...products.entries()].map(([key, { name, category, variants }]) => ({
    key, name, category, variants: [...variants.values()], ...quantitiesOf(variants.values()),
  }));
  return {
    ...quantitiesOf(list.flatMap(product => product.variants)),
    bookings: counted.length,
    withChanges: counted.filter(booking => booking.lines.some(line => line.note.trim() !== '')).length,
    takings: Math.round(counted.reduce((sum, booking) => sum + amount(booking.total), 0) * 100) / 100,
    withoutTotal: counted.filter(booking => booking.total === null).length,
    products: list,
    // ⚠️ One decimal: the list holds the grams a kilo rounded, so 14 balls come out as 13.998.
    balls: heaviest(balls).map(one => {
      const sizes = [...(balls.get(one.key)?.sizes ?? [])].map(([size, count]) => ({ grams: size, count: round1(count) })).sort((a, b) => a.grams - b.grams);
      return { ...one, count: round1(sizes.reduce((sum, size) => sum + size.count, 0)), sizes };
    }),
    ingredients: heaviest(linked).map(one => ({ ...one, raw: rawOf(one.key, one.name, one.grams) })),
    uncounted: [...uncounted.values()],
  };
}
