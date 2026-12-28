// summaryWords.ts — the text of the bookings summary (28 Dec 2026): the screen and the paper draw the same pieces, each in its own
// language rules, so the words are handed in. Pure: no React, no dictionary of its own.

import type { BookingNeeds, NeedProduct, NeedVariant, NeedWeight, Quantities, Uncounted, UncountedReason } from '@mise/shared/booking-needs';
import type { Money } from '@mise/shared/currency';
import { addDays, parseISODate, toISODate } from '@mise/shared/day';
import { formatMoney } from '@mise/shared/price-model';
import { formatWeight } from '@mise/shared/price-list';
import type { MessageKey } from '../i18n/en';
import type { MessageParams } from '../i18n/i18n';
import { lineQtyText } from './bookingWords';
import type { UnitWords } from './bookingWords';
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
};

export type SummaryGroup = {
  readonly key: string;
  // null: the venue has no categories, so the products stand alone.
  readonly heading: string | null;
  readonly products: readonly { readonly key: string; readonly name: string; readonly variants: string }[];
};
export type SummaryRow = { readonly key: string; readonly name: string; readonly weight: string };

export type SummaryContent = {
  readonly orders: readonly string[];
  readonly groups: readonly SummaryGroup[];
  readonly preparations: readonly SummaryRow[];
  readonly ingredients: readonly SummaryRow[];
  readonly uncounted: readonly string[];
};

// Only the figures above zero: pieces, packs, kilos.
function quantityTexts({ pieces, packs, kg }: Quantities, { t, locale, units }: SummaryOptions): string[] {
  const out: string[] = [];
  if (pieces > 0) out.push(t('bookings.summary.pieces', { n: pieces }));
  if (packs > 0) out.push(`${numberIn(locale, packs)} ${units.packs(packs)}`);
  if (kg > 0) out.push(`${numberIn(locale, kg)} ${units.unit('kg')}`);
  return out;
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

const sumOf = (products: readonly NeedProduct[]): Quantities => products.reduce<Quantities>(
  (sum, p) => ({ pieces: sum.pieces + p.pieces, packs: sum.packs + p.packs, kg: Math.round((sum.kg + p.kg) * 1000) / 1000 }),
  { pieces: 0, packs: 0, kg: 0 },
);

function groupsOf(products: readonly NeedProduct[], options: SummaryOptions): SummaryGroup[] {
  const { t, locale } = options;
  const groups = categoryGroups(products, p => p.category, locale);
  const plain = groups.length === 1 && groups[0]?.category === null;
  return groups.map(({ category, items }) => {
    const figures = quantityTexts(sumOf(items), options).join(', ');
    const word = category ?? t('bookings.category.other');
    return {
      key: category ?? '',
      heading: plain ? null : figures === '' ? word : `${word}: ${figures}`,
      products: [...items].sort((a, b) => a.name.localeCompare(b.name, locale)).map(p => ({
        key: p.key,
        name: p.name,
        variants: [...p.variants].sort(byVariant).map(v => variantText(v, options)).join(' · '),
      })),
    };
  });
}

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
  const { t, locale, money } = options;
  const orders = [
    [t('bookings.summary.count', { n: needs.bookings }), ...quantityTexts(needs, options)].join(' · '),
    t('bookings.summary.takings', { amount: formatMoney(needs.takings, money) }),
  ];
  if (needs.withoutTotal > 0) orders.push(t('bookings.summary.noPrice', { n: needs.withoutTotal }));
  if (needs.withChanges > 0) orders.push(t('bookings.summary.changes', { n: needs.withChanges }));
  return {
    orders,
    groups: groupsOf(needs.products, options),
    preparations: rowsOf(needs.preparations, locale),
    ingredients: rowsOf(needs.ingredients, locale),
    uncounted: needs.uncounted.map(one => uncountedText(one, t)),
  };
}
