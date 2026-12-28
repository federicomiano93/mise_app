// summaryWords.ts — the text of the bookings summary (28 Dec 2026): the screen and the paper draw the same pieces, each in its own
// language rules, so the words are handed in. Pure: no React, no dictionary of its own.

import { countedBookings, productOfLine, variantOf } from '@mise/shared/booking-needs';
import type { BookingNeeds, NeedProduct, NeedVariant, NeedWeight, Quantities, Uncounted, UncountedReason } from '@mise/shared/booking-needs';
import type { Money } from '@mise/shared/currency';
import { addDays, parseISODate, toISODate } from '@mise/shared/day';
import { formatMoney } from '@mise/shared/price-model';
import { formatWeight } from '@mise/shared/price-list';
import type { PriceItem } from '@mise/shared/price-list';
import type { MessageKey } from '../i18n/en';
import type { MessageParams } from '../i18n/i18n';
import type { Booking } from './bookingModel';
import { lineQtyText, shortDate } from './bookingWords';
import type { UnitWords } from './bookingWords';
import type { BookingSettings } from './bookingSettings';
import { categoryGroups } from './productCategories';

export type SummaryRange = { readonly from: string; readonly to: string };
export const MAX_SUMMARY_DAYS = 31;

const DAY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

// ⚠️ A year before 2000 is a year still being typed (a desktop date input reports 0002, 0020, 0202 on the way to 2026).
export const isSummaryDay = (value: string): boolean => DAY_RE.test(value) && value >= '2000' && !Number.isNaN(parseISODate(value).getTime());

const shifted = (day: string, days: number): string => toISODate(addDays(parseISODate(day), days));

// The range after one of its ends was set: the other end follows so it never runs backwards nor past MAX_SUMMARY_DAYS (`capped`).
export function rangeAfter(range: SummaryRange, which: 'from' | 'to', value: string): SummaryRange & { readonly capped: boolean } {
  if (!isSummaryDay(value)) return { ...range, capped: false };
  const span = MAX_SUMMARY_DAYS - 1;
  if (which === 'from') {
    const to = range.to < value ? value : range.to;
    const last = shifted(value, span);
    return { from: value, to: to > last ? last : to, capped: to > last };
  }
  const from = range.from > value ? value : range.from;
  const first = shifted(value, -span);
  return { from: from < first ? first : from, to: value, capped: from < first };
}

const numberIn = (locale: string, n: number, decimals = 3): string => new Intl.NumberFormat(locale, { maximumFractionDigits: decimals }).format(n);

// A weight to put on the scale: kilos with two decimals from 1 kg, whole grams below, one decimal under a gram.
export function needWeight(grams: number, locale: string): string {
  if (Math.round(grams) >= 1000) {
    return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(grams / 1000)} kg`;
  }
  return `${numberIn(locale, grams, grams < 1 ? 1 : 0)} g`;
}

export type SummaryTranslate = (key: MessageKey, params?: MessageParams) => string;

export type SummaryOptions = {
  readonly t: SummaryTranslate;
  // The language of numbers and of the alphabetical order; the unit words go with it.
  readonly locale: string;
  readonly units: UnitWords;
  readonly money: Money;
  // What the venue switched on beside bookings and pieces (config/bookings); all off to begin with.
  readonly show: Pick<BookingSettings, 'summaryKg' | 'summaryTakings' | 'summaryChanges'>;
};

export type SummaryProduct = {
  readonly key: string;
  readonly name: string;
  // How many, alone (screen): «3»; what is sold by the kilo or the pack keeps its unit.
  readonly count: string;
  // How many of each weight (paper, where nothing can be tapped): «3 da 1,5 kg».
  readonly variants: string;
};

// One line of a booking, under its product: who ordered it, for when, how much and the changes asked for.
export type SummaryOrder = { readonly key: string; readonly when: string; readonly customer: string; readonly figure: string; readonly note: string };
export type SummaryRow = { readonly key: string; readonly name: string; readonly weight: string };

export type SummaryContent = {
  readonly orders: readonly string[];
  readonly products: readonly SummaryProduct[];
  readonly preparations: readonly SummaryRow[];
  readonly ingredients: readonly SummaryRow[];
  readonly uncounted: readonly string[];
};

// Only the figures above zero: pieces, packs, and the kilos where the venue asked for them.
function quantityTexts({ pieces, packs, kg }: Quantities, { t, locale, units, show }: SummaryOptions): string[] {
  const out: string[] = [];
  if (pieces > 0) out.push(t('bookings.summary.pieces', { n: pieces }));
  if (packs > 0) out.push(`${numberIn(locale, packs)} ${units.packs(packs)}`);
  if (show.summaryKg && kg > 0) out.push(`${numberIn(locale, kg)} ${units.unit('kg')}`);
  return out;
}

// Who ordered each product, by the product's key, in the order they are due. ⚠️ SCREEN ONLY: the paper never carries a customer's name.
export function summaryOrders(
  bookings: readonly Booking[], items: readonly PriceItem[], options: SummaryOptions, withDay: boolean,
): ReadonlyMap<string, readonly SummaryOrder[]> {
  const out = new Map<string, SummaryOrder[]>();
  const due = countedBookings(bookings).sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`) || a.number - b.number);
  for (const booking of due) {
    booking.lines.forEach((line, n) => {
      const { key } = productOfLine(line, items);
      const held = out.get(key) ?? [];
      held.push({
        key: `${booking.id}-${n}`,
        when: withDay ? `${shortDate(booking.date, options.locale)} ${booking.time}` : booking.time,
        customer: booking.customerName,
        figure: variantText(variantOf(line), options),
        note: line.note,
      });
      out.set(key, held);
    });
  }
  return out;
}

function countText(product: NeedProduct, options: SummaryOptions): string {
  const pieces = product.pieces > 0 ? [numberIn(options.locale, product.pieces)] : [];
  return [...pieces, ...product.variants.filter(v => v.unit !== 'pcs').sort(byVariant).map(v => variantText(v, options))].join(' + ');
}

function variantText(variant: NeedVariant, { t, locale, units }: SummaryOptions): string {
  if (variant.unit === 'pcs') {
    return variant.weightKg !== null
      ? t('bookings.summary.pieceOf', { n: numberIn(locale, variant.qty), weight: formatWeight(variant.weightKg, locale) })
      : t('bookings.summary.pieces', { n: variant.qty });
  }
  return lineQtyText(
    { qty: variant.qty, unit: variant.unit === 'kg' ? 'kg' : 'pcs', packSize: variant.packSize, packUnit: variant.packUnit },
    locale,
    units,
  );
}

// Pieces with a weight (lightest first), pieces, packs (smallest first), kilos.
const rank = (v: NeedVariant): number => (v.unit === 'pcs' ? (v.weightKg !== null ? 0 : 1) : v.unit === 'pack' ? 2 : 3);
const byVariant = (a: NeedVariant, b: NeedVariant): number =>
  rank(a) - rank(b) || (a.weightKg ?? 0) - (b.weightKg ?? 0) || (a.packSize ?? 0) - (b.packSize ?? 0);

// One flat list (the owner's ask, 28 Dec 2026): the products of a category stay side by side, no heading and no sum between them.
const productsOf = (products: readonly NeedProduct[], options: SummaryOptions): SummaryProduct[] =>
  categoryGroups(products, p => p.category, options.locale).flatMap(({ items }) =>
    [...items].sort((x, y) => x.name.localeCompare(y.name, options.locale)).map(p => ({
      key: p.key,
      name: p.name,
      count: countText(p, options),
      variants: [...p.variants].sort(byVariant).map(v => variantText(v, options)).join(' · '),
    })));

// One sentence per reason; a second one where the reason can name the recipe it is in (never two halves glued).
const REASON: Readonly<Record<UncountedReason, { readonly alone: MessageKey; readonly within?: MessageKey }>> = {
  'free-text': { alone: 'bookings.summary.why.freeText' },
  'not-listed': { alone: 'bookings.summary.why.notListed' },
  'no-recipe': { alone: 'bookings.summary.why.noRecipe' },
  'other-unit': { alone: 'bookings.summary.why.otherUnit' },
  'recipe-gone': { alone: 'bookings.summary.why.recipeGone', within: 'bookings.summary.why.recipeGoneIn' },
  'recipe-empty': { alone: 'bookings.summary.why.recipeEmpty' },
  'recipe-loop': { alone: 'bookings.summary.why.recipeLoop', within: 'bookings.summary.why.recipeLoopIn' },
  'recipe-deep': { alone: 'bookings.summary.why.recipeDeep', within: 'bookings.summary.why.recipeDeepIn' },
  'row-zero': { alone: 'bookings.summary.why.rowZero' },
  'row-no-weight': { alone: 'bookings.summary.why.rowNoWeight' },
};

function uncountedText({ reason, name, within }: Uncounted, t: SummaryTranslate): string {
  const keys = REASON[reason];
  if (within === null) return t(keys.alone, { name });
  return t(keys.within ?? keys.alone, { name, within });
}

const rowsOf = (list: readonly NeedWeight[], locale: string): SummaryRow[] =>
  list.map(one => ({ key: one.key, name: one.name, weight: needWeight(one.grams, locale) }));

export function summaryContent(needs: BookingNeeds, options: SummaryOptions): SummaryContent {
  const { t, locale, money, show } = options;
  const orders = [[t('bookings.summary.count', { n: needs.bookings }), ...quantityTexts(needs, options)].join(' · ')];
  if (show.summaryTakings) {
    orders.push(t('bookings.summary.takings', { amount: formatMoney(needs.takings, money) }));
    if (needs.withoutTotal > 0) orders.push(t('bookings.summary.noPrice', { n: needs.withoutTotal }));
  }
  if (show.summaryChanges && needs.withChanges > 0) orders.push(t('bookings.summary.changes', { n: needs.withChanges }));
  return {
    orders,
    products: productsOf(needs.products, options),
    preparations: rowsOf(needs.preparations, locale),
    ingredients: rowsOf(needs.ingredients, locale),
    uncounted: needs.uncounted.map(one => uncountedText(one, t)),
  };
}
