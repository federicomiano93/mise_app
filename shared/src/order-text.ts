// order-text.ts — the WhatsApp message for an order. PURE: no DOM, no Firestore.
//
// TypeScript port of js/orders/order-text.js for Mise 2. Behaviour is identical, input for input:
// order-text.spec.ts runs every test against BOTH files, parity.spec.ts compares their exports and
// odd-inputs.spec.ts feeds both the same strange values. The comments below are the ones the original
// paid for in bugs.
//
// Extracted from preview.js because the same text is now built from two different
// sources: the draft (the order you are typing) and a history record (an order
// already placed, which you may want to send, or send again). Keeping one builder
// means the supplier can never receive two differently-formatted messages for the
// same order.
//
// The format (one supplier — «Ordine» on an Italian venue; with several suppliers each
// one's lines sit under a bold *Supplier name* heading):
//   *Order — The Italian Club*
//
//   - Bacon: 5
//   - Mozzarella: 2
//
// The pack weight is NOT in the message (the owner's decision, 5 Oct 2026: «togli il peso
// dal messaggio whatsapp»). ⚠️ ONE EXCEPTION, ours: two lines of the same block with the same
// name keep their weights — «- Flour 5kg: 2», «- Flour 25kg: 3» — or nobody could tell them
// apart (messageLabels). The screens still show the weight everywhere.
//
// The order unit (casse/box) is a private reminder on the order screen and is NOT in
// the message — the supplier gets the number only.
// ⚠️ ONE EXCEPTION: a line of an ingredient that can be ordered in more than one unit
// («cartone» or «busta») says which — «- Flour: 2 × busta» — because 2 of the
// wrong one is a different order. The item carries `unit` only for those lines
// (order-unit.ts decides), so every other line stays byte-identical.
//
// ⚠️ MISE 2 SAYS TWO THINGS THE CURRENT APP DOES NOT (both intended, both pinned in order-text.spec.ts «what only the port can
// say»): the flat list's numeric order (finding F-5), and the PACKAGE WORD — a line of an ingredient whose card says what its
// single pack is reads «- Panna: 2 bottiglie» (pack-type.ts). The word follows the venue's country, like the title.
//
// The name in the title is the LOCATION PLACING THE ORDER, passed in by the caller
// from the session. It used to be the constant 'The Italian Club', which was harmless
// with one location and wrong the moment there were two: a supplier would receive
// another location's order signed with this one's name. With no name the title
// falls back to a plain '*Order*' — anonymous is recoverable, wrong is not.

import { lineUnit, cleanUnit, qtyWithUnit } from './order-unit';
import { labelWord } from './market';
import { linePackWord, packTypeOf, qtyWithPack } from './pack-type';
import { ingredientDisplayName, supplierMessageName } from './ingredient-name';

// One line of a message: a name, its weight, a quantity and, only for an ingredient that can be ordered in more
// than one unit, the unit.
// ⚠️ MISE 2 ONLY (the second intended difference from js/orders/order-text.js, after the flat list's order, F-5): `pack` is the
// package word of an ingredient whose card says what its single pack is («bottiglia»), set only on a line that shows no unit of
// its own. The line then reads «- Panna: 2 bottiglie» where the current app sends «- Panna: 2». Nothing else about a line changes,
// and an ingredient with no such word produces the same bytes as before (pack-type.ts says what the word is and who may set it).
export interface OrderItem { name: unknown; weight: unknown; qty: unknown; unit?: string; pack?: string }

// ⚠️ THE TITLE WORD FOLLOWS THE VENUE'S COUNTRY, NOT THE SCREEN. The supplier reads this
// message in the language of the place the food is bought in, whatever language the owner's
// phone speaks. `language` is outputLanguage(location) — 'it' | 'en' | null — passed in by
// the caller so this file stays pure; null (country not set) falls back to English.
export function orderTitle(locationName?: unknown, language: unknown = null): string {
  const word = labelWord('orderTitle', language);
  const name = String(locationName || '').trim();
  return name ? `*${word} — ${name}*` : `*${word}*`;
}

// Round a quantity the same way every other Orders module does (archive.ts).
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

// "Bacon 2.27kg" — the name with its weight, skipping an empty one.
export function itemLabel(name?: unknown, weight?: unknown): string {
  return [name, weight].filter(Boolean).join(' ');
}

// How two labels are put in order, everywhere a supplier's products are listed — the
// message, the order screen, the read-only list (archive.ts compareByLabel). NUMERIC, so
// «Flour 5kg» comes before «Flour 25kg»: a plain localeCompare reads digits as letters and
// put the 25kg bag first. One collator, so the screen and the message cannot drift apart.
export const compareLabels: (a: string, b: string) => number = new Intl.Collator(undefined, { numeric: true }).compare;

// The rows one supplier's order is built from: everything with a quantity
// typed, and nothing else. ⚠️ THE ONE SELECTION EVERY SCREEN THAT SHOWS "what
// is in this supplier's order right now" MUST CALL — the WhatsApp send screen and the
// tablet read-only summary sheet both call this rather than each
// filtering `entries` its own way, so the two can never quietly select a
// different set of rows from the same draft.
export function orderedItems(ingredients?: readonly unknown[] | null, entries?: unknown): OrderItem[] {
  return orderedRows(ingredients, entries).map(row => row.item);
}

// ⚠️ MISE 2 ONLY (two names, review of Dec 2026): two lines of ONE order that would read the same — the same name the supplier
// reads AND the same weight — get the list name behind, «CORNETTO SURG. GR.80 (Cornetto crema)», so the message, the flat list and the
// print agree and two products are never added into one line. When the list name is the same as the sent name there is nothing to
// add, and the lines stay as they are (nothing can tell them apart).
function withListNames<T extends { item: OrderItem; list: string }>(rows: T[]): T[] {
  const key = (item: OrderItem): string => `${String(item.name || '').trim().toLowerCase()}|${String(item.weight || '').trim().toLowerCase()}`;
  const counts = new Map<string, number>();
  rows.forEach(row => counts.set(key(row.item), (counts.get(key(row.item)) || 0) + 1));
  return rows.map(row => {
    if ((counts.get(key(row.item)) as number) < 2) return row;
    const name = String(row.item.name || '').trim();
    const list = row.list.trim();
    if (!list || list.toLowerCase() === name.toLowerCase()) return row;
    return { ...row, item: { ...row.item, name: `${name} (${list})` } };
  });
}

// The rows of orderedItems with the ingredient each one came from, so a screen that needs the ingredient behind a line (the summary
// sheet: its price) pairs by identity, never by the text of the label.
export interface OrderedRow { id: string; ingredient: unknown; item: OrderItem }
export function orderedRows(ingredients?: readonly unknown[] | null, entries?: unknown): OrderedRow[] {
  const byId = entries as Record<string, { qty?: number } & Record<string, unknown>> | null | undefined;
  const rows = (ingredients || [])
    .filter(ing => (byId?.[(ing as { id: string }).id]?.qty || 0) > 0)
    .map(ing => {
      const i = ing as { id: string; weight?: unknown };
      // ⚠️ MISE 2 ONLY: what the supplier reads is the invoice name when there is one (supplierMessageName), not the list name.
      const base: OrderItem = { name: supplierMessageName(ing), weight: i.weight || '', qty: byId![i.id]!.qty };
      const unit = lineUnit(ing, byId![i.id]);
      let item: OrderItem = base;
      if (unit) item = { ...base, unit };
      else {
        const pack = linePackWord(ing, byId![i.id]);
        if (pack) item = { ...base, pack };
      }
      return { id: i.id, ingredient: ing, item, list: ingredientDisplayName(ing) };
    });
  return withListNames(rows).map(({ id, ingredient, item }) => ({ id, ingredient, item }));
}

// One supplier's items as sorted `{ label, qty }` lines — the EXACT shape and
// order the message's own lines are built from. The tablet summary sheet
// calls this too, so a supplier's summary can never
// show something different from what the message they receive actually says.
export function summaryLines(items?: readonly OrderItem[] | null): { label: string; qty: number; unit?: string; pack?: string }[] {
  return sortItems(items).map(it => {
    const line = { label: itemLabel(it.name, it.weight), qty: num(it.qty) };
    const unit = cleanUnit(it.unit);
    if (unit) return { ...line, unit };
    const pack = cleanUnit(it.pack);
    return pack ? { ...line, pack } : line;
  });
}

// How one line's quantity reads in the message: «2 × busta» for a unit, «2 bottiglie» for a package word (Mise 2 only, see
// OrderItem), else the bare number. A unit wins: the two never come together from orderedItems.
function quantityText(qty: number, item: { unit?: unknown; pack?: unknown }, language: unknown): string {
  const unit = cleanUnit(item.unit);
  if (unit) return qtyWithUnit(qty, unit);
  return qtyWithPack(qty, item.pack, language);
}

// The label each line of ONE block carries in the MESSAGE a supplier receives: the name
// alone. Owner's decision, 5 Oct 2026 — the pack weight is not sent. ⚠️ ONE EXCEPTION: when
// two lines of the same block read the same name (trimmed, case-insensitive), those lines
// — and only those — keep their weight, because «- Flour: 2» and «- Flour: 3» could not be
// told apart. Screens (summaryLines, itemLabel) keep the weight everywhere.
// `entries`: [{ name, weight }] → labels, same order.
export function messageLabels(entries: readonly { name?: unknown; weight?: unknown }[]): string[] {
  const key = (e: { name?: unknown }): string => String(e.name || '').trim().toLowerCase();
  const counts = new Map<string, number>();
  entries.forEach(e => counts.set(key(e), (counts.get(key(e)) || 0) + 1));
  return entries.map(e => ((counts.get(key(e)) as number) > 1 ? itemLabel(e.name, e.weight) : String(e.name || '')));
}

// One supplier's block: bold name, then "- label: qty" lines, BY NAME.
//
// The sort lives here, in the one place every message passes through, and not in the
// callers. Two reasons. The draft used to send items in raw Firestore order while the
// order screen shows them sorted, so the message never matched what the operator had
// just checked. And now the same order can be sent twice — once from the draft, later
// re-sent from History — so without a single deterministic order the supplier would
// receive the same order twice with the lines shuffled, and reasonably read it as a
// different order.
// group: { supplierName, items: [{ name, weight, qty }] }
//
// `heading` false leaves the bold supplier line out: a message that carries ONE supplier
// is addressed to that supplier, who needs no reminder of their own name.
function sectionFor({ supplierName, items }: OrderGroup, heading = true, language: unknown = null): string {
  const sorted = sortItems(items);
  const labels = messageLabels(sorted);
  const lines = sorted.map((it, i) => `- ${labels[i]}: ${quantityText(num(it.qty), it, language)}`).join('\n');
  return heading ? `*${supplierName || fallbackSupplierName(language)}*\n${lines}` : lines;
}

// The heading of a supplier with no name — the venue's country language, like the title.
export function fallbackSupplierName(language: unknown = null): string {
  return labelWord('orderTitle', language);
}

// The subject of an order sent by email: the body is in the venue's country language, so
// the subject must be too (it used to follow the screen).
export function emailSubject(locationName?: unknown, language: unknown = null): string {
  return labelWord('emailSubject', language).replace('{name}', String(locationName || '').trim());
}

// By displayed label, so the message reads in the order the eye expects.
export function sortItems<T extends { name?: unknown; weight?: unknown }>(items?: readonly T[] | null): T[] {
  return (items || []).slice().sort((a, b) =>
    compareLabels(itemLabel(a.name, a.weight), itemLabel(b.name, b.weight)));
}

// One group of a message: a supplier and what is ordered from it.
export interface OrderGroup { supplierName?: unknown; items?: readonly OrderItem[] | null }

// One flat shopping list: every item from every group, no supplier headings.
//
// Two lines carrying the SAME label AND unit are added together — 2 buste and 1 cartone
// are never summed (nor converted), so a line with a unit is grouped on both. That is what a shopping list
// wants — the same flour bought from two suppliers is still "buy this much flour" to
// the person walking round the shop. (In the grouped format they stay apart, because
// there each line is addressed to a different supplier.)
//
// Rows adding up to nothing are dropped: this format is read as "what to buy", and
// "- Bacon: 0" is not something to buy.
function flatLines(groups: readonly OrderGroup[], language: unknown = null): string[] {
  interface Total { label: string; name: unknown; weight: unknown; unit: string; pack: string; qty: number }
  const totals = new Map<string, Total>();
  groups.forEach(group => (group.items || []).forEach(item => {
    const label = itemLabel(item.name, item.weight);
    const unit = cleanUnit(item.unit);
    // Mise 2 only: a line with a unit has no package word (a unit wins), so two lines are one only when both agree on both.
    const pack = unit ? '' : cleanUnit(item.pack);
    // Keyed on the lower-cased unit so «Busta» and «busta» are one line; the text shown
    // is the first spelling met. A NUL separator cannot occur in a typed label.
    const key = `${label}\u0000${unit.toLowerCase()}\u0000${pack.toLowerCase()}`;
    const seen = totals.get(key);
    totals.set(key, {
      label, name: item.name, weight: item.weight, unit: seen ? seen.unit : unit, pack: seen ? seen.pack : pack, qty: (seen?.qty || 0) + num(item.qty),
    });
  }));

  // ⚠️ NUMERIC, like every other list of labels (finding F-5, fixed here only, decision T7): the current app sorts this one
  // with a plain localeCompare and puts «Flour 25kg» before «Flour 5kg». order-text.spec.ts shows where the two differ.
  const sorted = [...totals.values()]
    .filter(line => line.qty > 0)
    .sort((a, b) => compareLabels(a.label, b.label) || a.unit.localeCompare(b.unit) || a.pack.localeCompare(b.pack));
  const labels = messageLabels(sorted);
  return sorted.map(({ unit, pack, qty }, i) => `- ${labels[i]}: ${quantityText(qty, { unit, pack }, language)}`);
}

// The whole message, in one of two formats.
// groups: [{ supplierName, items: [{ name, weight, qty }] }]
//
//   grouped: true  (the default) — one bold section per supplier, the heading left out
//                  when only one supplier is in the message. This is the format a
//                  SUPPLIER receives, so tests/order-text.test.mjs pins it to the byte.
//   grouped: false — one flat A→Z list with no headings: a shopping list for yourself.
//                  It does NOT say who sells what, so sending it to a supplier shows
//                  them everyone else's order too. Hence the default above.
//
// Returns '' when there is nothing to send, so callers can refuse rather than open
// WhatsApp with an empty order.
//
// ⚠️ ONE SUPPLIER, NO HEADING: with a single supplier the message is title, blank line and
// the lines. With several, each keeps its bold name — otherwise nobody could tell who sells
// what. `language` is the venue's output language (see orderTitle).
export function buildOrderMessage(
  groups?: readonly OrderGroup[] | null,
  { grouped = true, locationName = '', language = null }: { grouped?: boolean; locationName?: unknown; language?: unknown } = {},
): string {
  const withItems = (groups || []).filter(g => (g.items || []).length);
  if (!withItems.length) return '';
  const title = orderTitle(locationName, language);

  if (grouped) {
    const heading = withItems.length > 1;
    return `${title}\n\n` + withItems.map(g => sectionFor(g, heading, language)).join('\n\n');
  }

  const lines = flatLines(withItems, language);
  if (!lines.length) return '';
  return `${title}\n\n` + lines.join('\n');
}

// Turn a stored `quantities` map into message items, resolving names and weights from
// the CURRENT ingredient list — the same lens history uses on screen, so what the
// supplier reads matches what the operator sees.
//
// An ingredient deleted since the order was placed falls back to the name FROZEN into
// the record (`names`), and only then to a placeholder — never to its document id,
// which would send a supplier a line like "Fdx92kQ1: 4". It never vanishes from its
// own order either: a wrong-looking line is recoverable, a silently missing one is
// not. Rows with a quantity of 0 are dropped — there is no such thing as ordering
// none of something.
//
// Same order of preference as recordedName (archive); name and weight stay
// SEPARATE fields here because the message composes them itself, and a frozen name
// already carries its weight.
//
// `units` is the record's frozen `units` map: only what was frozen is shown, never the
// card's unit, so a message re-sent from History reads exactly as it did the first time.
//
// `language` is the venue's output language: the stand-in for a deleted ingredient is a word
// the supplier reads, so it follows the country like the title.
export function itemsFromQuantities(
  quantities?: unknown,
  ingredientsById?: unknown,
  names?: unknown,
  units?: unknown,
  language: unknown = null,
): OrderItem[] {
  const qs = (quantities || {}) as Record<string, unknown>;
  const live = ingredientsById as Record<string, { name?: unknown; weight?: unknown; unit?: unknown; packUnit?: unknown; packCount?: unknown } | undefined> | null | undefined;
  const frozen = names as Record<string, unknown> | null | undefined;
  const unitOf = units as Record<string, unknown> | null | undefined;
  const rows = Object.keys(qs)
    .map(id => {
      const l = live?.[id];
      const base: OrderItem = {
        // The same name the first send used (supplierMessageName); a deleted ingredient falls back to the one frozen on the day.
        name: (l && supplierMessageName(l)) || frozen?.[id] || labelWord('deletedIngredient', language),
        weight: (l && l.weight) || '',
        qty: num(qs[id]),
      };
      const unit = cleanUnit(unitOf?.[id]);
      let item: OrderItem = base;
      if (unit) item = { ...base, unit };
      else {
        // Mise 2 only: no unit was frozen into the record, so the line reads as the card's CURRENT package word, if it has one.
        const pack = l ? packTypeOf(l) : '';
        if (pack) item = { ...base, pack };
      }
      return { item, list: l ? ingredientDisplayName(l) : '' };
    })
    .filter(row => (row.item.qty as number) > 0);
  return withListNames(rows)
    .map(row => row.item)
    .sort((a, b) => compareLabels(itemLabel(a.name, a.weight), itemLabel(b.name, b.weight)));
}

// Index a list of ingredients by id, for itemsFromQuantities.
export function indexById<T extends { id?: unknown }>(items?: readonly T[] | null): Record<string, T> {
  return (items || []).reduce<Record<string, T>>((acc, it) => { acc[it.id as string] = it; return acc; }, {});
}

// The wa.me URL for a message. One place, so the "no recipient — the operator picks
// the chat" decision is stated once instead of being re-derived at every call site.
// (The whole app sends this way: whatsapp, the Calculator, and here.)
export function whatsappUrl(text?: unknown): string {
  return 'https://wa.me/?text=' + encodeURIComponent(text as string);
}
