// build-import.ts — the invoices the owner picked -> the import file the «Import from invoices» screen reads
// (invoice-import/README.md, «The import file — the contract with the app»), built in memory.
// The Python script needed a workbook in the middle where the owner marked «importa» row by row; here every
// product proposed as an ingredient is taken with its proposals unchanged, and the rest is returned
// beside it (`products`) so a screen can show what was left out and why.
// Pure: no DOM, no Firebase, no clock (`options.now` is injected), no file names or tax codes in the output.
//
// PARTIAL port of js/orders/invoice-zip/build-import.js (decision T5 of the suppliers plan): it exports every
// name of the original EXCEPT `buildImportFromInvoices`. That function opens the zip archives, which needs fflate,
// and shared/ has no runtime dependency (the Cloud Functions may one day import it); the zip reader therefore stays
// app code (app/src/suppliers/invoiceImport/zipRead.ts) and so does `buildImportFromInvoices` there. In its place this
// file exports `buildImportFromRead(read, options)` — the original's body from the line after `readInvoiceArchives(...)`
// on: it receives the reader's result. Because of that the file is NOT in parity.spec.ts's PAIRS; the specs run every
// test against both files instead (tests that open zips are in app/src/suppliers/invoiceImport/buildImport.spec.ts).
// ⚠️ ONE MISE-2-ONLY OPTION, `alreadyImported` (the import log, 25 Oct 2026): the ids of the invoices the venue imported
// before. Those invoices are set aside right after they are read — before any product, price or supplier is made of them —
// and returned as `alreadyImported`, so the screen can say «A new, B already imported» and the run never sees them. Without
// the option the result carries no `alreadyImported` at all.
// ⚠️ A SECOND MISE-2-ONLY OPTION, `everyKind` (14 Nov 2026, «tutti i prodotti delle fatture in Mise»): EVERY product that can be
// read goes into the import file, each carrying the `kind` its line type stands for (ingrediente → 'ingredient', packaging →
// 'packaging', rivendita → 'resale', altro → 'other'), and a resale or other product invoiced by the piece with no weight is
// priced per piece (it never needs a per-kilo cost); so is packaging since 15 Nov 2026 (Food cost counts it by the piece).
// Without the option the file holds only the ingredients and no `kind` anywhere. NOT everything else is the original's: the line type
// «altro», the soft drinks, `TYPE_ORDER` and the «1/2X» drink reading apply in the port even without it (deliberate, pinned by
// classify.spec.ts, keywords.spec.ts, products.spec.ts and parity.spec.ts).

import type { IngredientKind } from '../ingredient-kind';
import { buildExpenseEntries } from '../expenses-build';
import type { ExpenseEntry } from '../expenses-model';
import { formatPackSize, invoiceNameOf, parsePack } from './classify';
import type { LineType } from './classify';
import { loadInvoices } from './fatturapa';
import type { InvoiceLine, InvoiceRead, LoadOptions, LoadResult, SkippedFile } from './fatturapa';
import { PIECES, params as makeParams, roundHalfUp, unitClass } from './pricing';
import { readLoosePack } from './loose-pack';
import { doubtfulPrices } from './price-doubt';
import {
  EGG_PACK_WORD, NO_SDI_REASON, TYPE_ORDER, buildCatalogue, descriptionOf, evaluate, latestOf, makeConfig,
  paramsFromCells, proposeName, proposePackWord, proposeParams, typeOf, unitCell, vatOf,
} from './products';
import type { Catalogue, CatalogueSupplier, ConfigOptions, ExcludedRow, Product } from './products';
import { LEFT_OUT, NOTE } from './reasons';

export const IMPORT_FORMAT = 'mise-invoice-import';
export const IMPORT_VERSION = 1;
// Only ingredients are imported; packaging and resale are told apart so the owner sees what the program
// took each product for.
export const IMPORTED_TYPE = 'ingrediente';
export const NOT_IMPORTED_REASON = LEFT_OUT.NOT_AN_INGREDIENT;

// MISE 2 (`everyKind`): the item kind each line type is imported as. Not an export of the original.
const KIND_OF_TYPE: Readonly<Record<LineType, IngredientKind>> = Object.freeze({
  ingrediente: 'ingredient', packaging: 'packaging', rivendita: 'resale', altro: 'other',
});
// The kinds priced per piece with no weight when the invoice gives none: never food (its cost per kilo is the point). Packaging
// too since 15 Nov 2026 (his decision): Food cost counts packaging by the piece, so a box needs no weight either.
const WEIGHTLESS_TYPES: ReadonlySet<LineType> = new Set<LineType>(['packaging', 'rivendita', 'altro']);
export { NO_SDI_REASON };

// The invoice units that count single pieces (FatturaPA `UnitaMisura`, spaces and dots ignored, case ignored). A BLANK unit counts
// as pieces for packaging too (28 Nov 2026: «SCATOLA MILLERIGHE … 500 GR», 60 boxes, no unit, is not 30 kg of anything).
const PIECE_UNITS: ReadonlySet<string> = new Set(['', 'PZ', 'NR', 'N', 'PEZZI', 'PEZZO']);
const isPieceUnit = (rawUnit: string): boolean => PIECE_UNITS.has(String(rawUnit || '').replace(/[\s.]+/g, '').toUpperCase());

const NEEDS_CHECK = 'da verificare';
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function generatedAt(now: unknown): string {
  if (now === undefined || now === null) return '';
  const date = now instanceof Date ? now : new Date(now as string | number);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// One price of a product in the import file.
export interface ImportPrice {
  invoiceId: string;
  line: number;
  invoiceDate: string;
  pricePerUnit: number;
  qty: number;
  reliability: string;
  fromPack?: true;
  // Mise 2 only (`everyKind`): the reading behind this price is not certain, so the screen shows the row as «to check» (price-doubt.ts,
  // loose-pack.ts). `weight`: the weight was read from a loose spelling; `price`: the price is not believable for the product.
  doubt?: 'weight' | 'price';
}

// One product as the screen lists it (`products`).
export interface ProductRow {
  key: string;
  supplierKey: string;
  supplierName: string;
  vatNumber: string;
  type: LineType;
  name: string;
  brand: string;
  category: string;
  supplierCode: string;
  description: string;
  weight: string;
  packUnit: string;
  packCount: number | null;
  priceUnit: string | null;
  unitWeightKg: number | null;
  vatRate: number | null;
  reliability: string;
  note: string;
  prices: (ImportPrice & { good: boolean })[];
  lastPrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  purchases: number;
  totalQty: number | null;
  lastDate: string;
  inImport: boolean;
  leftOutReason: string;
  canImport?: boolean;
  unreadableReason?: string;
}

// One product as the import file carries it.
export interface ImportIngredient {
  key: string;
  supplierKey: string;
  mergeWith: string;
  name: string;
  invoiceName?: string;
  brand: string;
  category: string;
  supplierCode: string;
  weight: string;
  packUnit: string;
  packCount: number | null;
  priceUnit: string | null;
  unitWeightKg: number | null;
  vatRate: number | null;
  prices: ImportPrice[];
  latestUnverified?: true;
  priceCheck?: string;
  // Mise 2 only (`everyKind`): what the product is imported as. Absent means an ingredient.
  kind?: IngredientKind;
}

export interface ImportSupplier { key: string; vatNumber: string; name: string }

export interface ImportFile {
  format: string;
  version: number;
  generatedAt: string;
  suppliers: ImportSupplier[];
  ingredients: ImportIngredient[];
}

// One document of the read, as the screen lists it.
export interface ImportDocument {
  docId: string;
  sdiId: string;
  file: string;
  supplierKey: string;
  supplierName: string;
  vatNumber: string;
  docType: string;
  date: string;
  number: string;
  total: number | null;
  status: string;
  reason: string;
  detail: string;
  lines: number;
}

// An invoice of the files that the venue had imported before (the option `alreadyImported`): set aside, never read further.
export interface AlreadyImportedDocument {
  docId: string;
  sdiId: string;
  date: string;
}

export interface ImportResult {
  importFile: ImportFile;
  products: ProductRow[];
  candidates: ImportIngredient[];
  excluded: ExcludedRow[];
  skippedFiles: SkippedFile[];
  p7mCount: number;
  salesSkipped: number;
  documents: ImportDocument[];
  duplicates: number;
  otherXml: number;
  // Only when the option `alreadyImported` was given (Mise 2): the invoices it set aside, in the order they were read.
  alreadyImported?: AlreadyImportedDocument[];
  // Only with the option `expenses` (Mise 2): one entry per distinct invoice, and how many documents were left out of it
  // (a p7m file, an unreadable file, another document type, no readable date, a month to come).
  expenses?: ExpenseEntry[];
  expensesUnread?: number;
  // The entries could not be worked out (a bug, never a reason to refuse the file): the screen says the register was not updated.
  expensesFailed?: true;
}

// options: { parseXml (required: text -> tree), now (Date | ms | ISO text), salt, noVatKey(taxCode, name),
//            eggWeightG (default 50), excludedSuppliers }
// `now` is `unknown` on purpose: a Date, a number, a text or nothing (anything else gives '').
export interface BuildOptions extends LoadOptions, ConfigOptions {
  now?: unknown;
  // Mise 2 only: the ids (`docId`: the SDI id, else the file-name id) of the invoices imported before.
  alreadyImported?: ReadonlySet<string>;
  // Mise 2 only: every readable product is imported, with its kind (see the head of this file).
  everyKind?: boolean;
  // Mise 2 only (the costs register): the result also carries `expenses` and `expensesUnread`. Built from EVERY invoice the reader
  // found, BEFORE `alreadyImported` sets any aside (a venue's old zips are how its register is filled). The venue id that makes the
  // register's ids is `salt` (the screen passes the venue's id there for the suppliers without a VAT number); `now` sets how far back
  // the register goes. Without the option the result has neither key.
  expenses?: boolean;
}

// What one product looks like in the result and, when it can be imported, in the file.
// -> { row, ingredient } where `ingredient` is null when the product stays out (and row.leftOutReason says why).
function describeProduct(catalogue: Catalogue, product: Product, everyKind = false, allowLoose = true): { row: ProductRow; ingredient: ImportIngredient | null } {
  const supplier = catalogue.suppliers.get(product.supplierKey) as CatalogueSupplier;
  let proposal = proposeParams(product, catalogue.config);
  const latestLine = latestOf(product).lines[0] as InvoiceLine;
  const type = typeOf(product);
  // MISE 2 (`everyKind`, 13 Dec 2026): food sold by the piece whose weight parsePack could not read may carry it in a loose spelling
  // («G850», a trailing «250»). The reading is used, and every price made from it is marked `doubt: 'weight'` (loose-pack.ts).
  let weightDoubt = false;
  let looseUsed = false;
  if (allowLoose && everyKind && type === IMPORTED_TYPE && !proposal.egg && unitClass(latestLine.unit)[0] === PIECES) {
    const lines = latestOf(product).lines;
    const reading = readLoosePack(latestLine.description, lines.map((ln) => parsePack(ln.description)).find(Boolean) ?? null);
    if (reading) {
      weightDoubt = true;
      if (reading.pack && proposal.pack === null) {
        looseUsed = true;
        const { size, unit, count } = reading.pack;
        proposal = makeParams({
          priceUnit: unit === 'kg' || unit === 'g' ? 'kg' : 'l', pack: { size, unit }, packCount: count && count > 1 ? count : null,
          egg: false, eggWeightKg: proposal.eggWeightKg,
        });
      }
    }
  }
  const cells = {
    unit: unitCell(proposal.priceUnit),
    weight: proposal.pack ? formatPackSize(proposal.pack.size, proposal.pack.unit) : '',
    count: proposal.packCount || '',
  };
  const imported = everyKind || type === IMPORTED_TYPE;
  let { params, problems } = paramsFromCells(cells.unit, cells.weight, cells.count, proposal);
  // MISE 2 (`everyKind`): a packaging, resale or other product invoiced by the piece whose weight the description does not give
  // (no price unit could be proposed, or a kilo/litre unit with no package size) is priced per piece, as the invoice counts it.
  const weightless = everyKind && WEIGHTLESS_TYPES.has(type) && problems.length === 0 && !params.egg
    && unitClass(latestLine.unit)[0] === PIECES
    && (params.priceUnit === null || ((params.priceUnit === 'kg' || params.priceUnit === 'l') && params.pack === null));
  // MISE 2 (28 Nov 2026): a packaging line counted in single pieces is priced per piece even when the description gives a size
  // («VASO COTTURA 850ML» x 48 PZ): 850 ml is the jar's capacity, not what is paid for. No weight, no case fields. Packaging
  // bought by weight or in cartons keeps its reading.
  const packagingByPiece = everyKind && type === 'packaging' && problems.length === 0 && !params.egg
    && params.pack !== null && isPieceUnit(latestLine.unit);
  if (weightless) ({ params, problems } = paramsFromCells('pz', '', cells.count, proposal));
  else if (packagingByPiece) ({ params, problems } = paramsFromCells('pz', '', '', proposal));
  // MISE 2 (`everyKind`): a drinks supplier counts bottles, so a resale product's carton count is not multiplied into its price (pricing.ts).
  const evaluation = evaluate(product, params, catalogue, problems, {
    ...(weightless || packagingByPiece ? { weightlessPieces: true } : {}),
    ...(everyKind && type === 'rivendita' ? { singleBottles: true } : {}),
  });
  const { points } = evaluation;
  // A loose weight is kept only when it gives at least one price a person can look at: otherwise the product stays unreadable, as before.
  if (looseUsed && !points.some((p) => p.reliability !== NEEDS_CHECK)) return describeProduct(catalogue, product, everyKind, false);
  // MISE 2 (`everyKind`): the prices nobody can vouch for, by their own look (price-doubt.ts); a loose weight marks every price.
  const priceDoubts = everyKind
    ? doubtfulPrices({ type, description: descriptionOf(product), params, unit: latestLine.unit }, points.map((p) => p.price),
      points.map((p) => p.reliability !== NEEDS_CHECK))
    : points.map(() => false);
  const doubtOf = (index: number): 'weight' | 'price' | null => (weightDoubt ? 'weight' : (priceDoubts[index] ? 'price' : null));
  // ⚠️ THE VAT OF THE NEWEST PAID LINE: a free line carries 0 % because it is outside the tax base, not because the
  // goods are zero-rated, and a VAT of 0 is a real answer. Never paid = null, «not stated».
  const paidLine = [...product.entries].reverse().flatMap((entry) => entry.lines).find((ln) => (ln.total ?? 0) > 0);
  const name = proposeName(product, everyKind && type === 'packaging');
  const packUnit = proposePackWord(product);

  const row: ProductRow = {
    key: product.key,
    supplierKey: product.supplierKey,
    supplierName: supplier.name,
    vatNumber: supplier.vatNumber,
    type,
    name,
    brand: '',
    category: '',
    supplierCode: product.code,
    description: descriptionOf(product),
    weight: params.pack ? formatPackSize(params.pack.size, params.pack.unit) : '',
    packUnit,
    packCount: params.packCount,
    priceUnit: params.priceUnit,
    unitWeightKg: params.priceUnit === 'pcs' && evaluation.unitWeightKg
      ? roundHalfUp(evaluation.unitWeightKg, 6) : null,
    vatRate: vatOf(paidLine ? paidLine.vatRate : null),
    reliability: evaluation.reliability,
    note: evaluation.note,
    prices: points.map((p, index) => ({
      invoiceId: p.invoiceId, line: p.line, invoiceDate: p.date, pricePerUnit: p.price, qty: p.qty,
      good: p.reliability !== NEEDS_CHECK,
      // How far this price can be trusted, and whether it was worked out from the pack weight written in the
      // invoice description: the app re-reads such a price with the weight the venue keeps (invoice-import-model.js).
      reliability: p.reliability,
      ...(p.note === NOTE.WEIGHT_FROM_DESCRIPTION ? { fromPack: true as const } : {}),
      ...(doubtOf(index) ? { doubt: doubtOf(index) as 'weight' | 'price' } : {}),
    })),
    lastPrice: points.length ? (points[points.length - 1] as { price: number }).price : null,
    minPrice: points.length ? Math.min(...points.map((p) => p.price)) : null,
    maxPrice: points.length ? Math.max(...points.map((p) => p.price)) : null,
    purchases: product.entries.length,
    totalQty: points.length ? roundHalfUp(points.reduce((sum, p) => sum + p.qty, 0), 3) : null,
    lastDate: latestOf(product).doc.date,
    inImport: false,
    leftOutReason: '',
  };

  // Why the product cannot be turned into an ingredient at all (null = it can, whatever its type).
  const invoicedByPieces = unitClass(latestLine.unit)[0] === PIECES;
  let unreadable: string | null = null;
  if (problems.length) unreadable = problems.join('; ');
  else if (params.priceUnit === null) {
    unreadable = invoicedByPieces ? LEFT_OUT.PIECES_NEED_UNIT_AND_WEIGHT : NOTE.NO_PRICE_UNIT;
  } else if (invoicedByPieces && (params.priceUnit === 'kg' || params.priceUnit === 'l') && params.pack === null) {
    unreadable = LEFT_OUT.PIECES_NEED_PACK_WEIGHT;
  } else if (!points.length) {
    const last = evaluation.results[evaluation.results.length - 1];
    // A product only ever received free (every line has an amount of exactly zero) is still a product the recipes and
    // the order lists need: it is created with no price and `priceCheck` below says why. ⚠️ THE LINES, NOT THE NOTE:
    // the note also covers negative amounts, and a return or a credit must never be proposed as a new ingredient.
    // Any other reason for having no price, and an empty list of results, stays unreadable.
    const onlyFree = evaluation.results.length > 0
      && evaluation.results.every((r) => r.computed.note === NOTE.AMOUNT_ZERO_OR_NEGATIVE)
      && product.entries.every((entry) => entry.lines.every((ln) => ln.total === 0));
    if (!onlyFree) unreadable = last ? last.computed.note : LEFT_OUT.NO_COMPUTABLE_PRICE;
  }
  row.canImport = unreadable === null;
  if (!imported) row.leftOutReason = NOT_IMPORTED_REASON;
  else if (unreadable !== null) row.leftOutReason = unreadable;
  if (unreadable !== null) {
    row.unreadableReason = unreadable;
    return { row, ingredient: null };
  }

  // ⚠️ A PRICE NOBODY COULD VOUCH FOR IS NEVER IMPORTED, BUT THE PRODUCT IS: only the points of invoices that are
  // not «da verificare» go in. With none left the ingredient is still created (the recipes and the order list
  // need it), with no price, and `priceCheck` says why so the screen can ask for a look.
  const good = row.prices.filter((p) => p.good);
  // ⚠️ THE NEWEST INVOICE CANNOT BE VOUCHED FOR WHILE OLDER ONES CAN: the current price would then come from an
  // older invoice without anybody being told. The import file says so, and the app asks (planIngredients).
  const newest = evaluation.results[evaluation.results.length - 1];
  const latestUnverified = good.length > 0 && Boolean(newest) && (newest as { computed: { reliability: string } }).computed.reliability === NEEDS_CHECK;
  const checkReason = evaluation.reliability === NEEDS_CHECK ? (evaluation.note || LEFT_OUT.NEEDS_CHECKING) : '';
  const ingredient: ImportIngredient = {
    key: product.key,
    supplierKey: product.supplierKey,
    mergeWith: '',
    name,
    // The description of the NEWEST invoice, as the supplier wrote it (only the lot blocks removed).
    ...(invoiceNameOf(row.description) ? { invoiceName: invoiceNameOf(row.description) } : {}),
    brand: '',
    category: '',
    supplierCode: product.code,
    weight: row.weight,
    // An egg tray still needs the egg word, or the app names the 30 eggs «bags».
    packUnit: packUnit || (params.egg && params.packCount ? EGG_PACK_WORD : ''),
    packCount: params.packCount,
    priceUnit: params.priceUnit,
    unitWeightKg: row.unitWeightKg,
    vatRate: row.vatRate,
    prices: good.map(({ good: _good, ...p }) => p),
    ...(latestUnverified ? { latestUnverified: true as const } : {}),
    ...(checkReason && good.length === 0 ? { priceCheck: checkReason.split('; ')[0] as string } : {}),
    ...(everyKind ? { kind: KIND_OF_TYPE[type] } : {}),
  };
  row.inImport = imported;
  return { row, ingredient };
}

const rowOrder = (_catalogue: Catalogue) => (a: ProductRow, b: ProductRow): number => (
  (TYPE_ORDER[a.type] - TYPE_ORDER[b.type])
  || cmp(a.supplierName.toLowerCase(), b.supplierName.toLowerCase())
  || cmp(a.name.toLowerCase(), b.name.toLowerCase())
  || cmp(a.key, b.key)
);

// The costs register's half of a file. ⚠️ IT NEVER THROWS: whatever goes wrong here, the import of the products goes on as it was.
function costsOf(loaded: LoadResult, options: BuildOptions): Pick<ImportResult, 'expenses' | 'expensesUnread' | 'expensesFailed'> {
  try {
    const { entries, unread } = buildExpenseEntries([...loaded.documents, ...(loaded.costOnly ?? [])], { venueId: options.salt || '', now: options.now });
    return { expenses: entries, expensesUnread: unread + loaded.p7mCount + loaded.skipped.length + (loaded.simplified ?? 0) };
  } catch {
    return { expenses: [], expensesUnread: 0, expensesFailed: true };
  }
}

// read: what the zip reader returned for the files the owner picked (app/src/suppliers/invoiceImport/zipRead.ts).
// options: { parseXml (required: text -> tree), now (Date | ms | ISO text), salt, noVatKey(taxCode, name),
//            eggWeightG (default 50), excludedSuppliers }
// -> { importFile, products, excluded, skippedFiles, p7mCount, documents, duplicates, otherXml }
export function buildImportFromRead(read: InvoiceRead, options: BuildOptions = {}): ImportResult {
  const loaded = loadInvoices(read, options.expenses === true ? { ...options, withNet: true } : options);
  // ⚠️ SET ASIDE AFTER loadInvoices, never before: it is what drops the duplicates and the owner's own sales invoices, and an
  // invoice imported before must still count as a duplicate of its twin in the same file.
  const costs = options.expenses === true ? costsOf(loaded, options) : null;
  const skip = options.alreadyImported;
  const setAside = skip ? loaded.documents.filter((doc) => skip.has(doc.docId)) : [];
  const load = skip ? { ...loaded, documents: loaded.documents.filter((doc) => !skip.has(doc.docId)) } : loaded;
  const catalogue = buildCatalogue(load, makeConfig(options));

  const everyKind = options.everyKind === true;
  const described = [...catalogue.products.values()].map((product) => describeProduct(catalogue, product, everyKind));
  const products = described.map((d) => d.row).sort(rowOrder(catalogue));

  const candidates = described.map((d) => d.ingredient).filter((i): i is ImportIngredient => Boolean(i))
    .sort((a, b) => cmp(a.key, b.key));
  const typeByKey = new Map(described.map((d) => [d.row.key, d.row.type]));
  // MISE 2 (`everyKind`): every candidate is in the file; otherwise only those proposed as ingredients.
  const ingredients = everyKind ? candidates : candidates.filter((i) => typeByKey.get(i.key) === IMPORTED_TYPE);
  const used = [...new Set(ingredients.map((i) => i.supplierKey))].sort();
  const suppliers = used.map((key) => {
    const s = catalogue.suppliers.get(key) as { vatNumber: string; name: string };
    return { key, vatNumber: s.vatNumber, name: s.name };
  });

  const documents = catalogue.documents.map((doc) => ({
    docId: doc.docId,
    sdiId: doc.sdiId,
    file: doc.file,
    supplierKey: doc.supplierKey,
    supplierName: doc.supplierName,
    vatNumber: doc.vatNumber,
    docType: doc.docType,
    date: doc.date,
    number: doc.number,
    total: doc.total,
    ...(catalogue.docStatus.get(doc.docId) || { status: '', reason: '', detail: '' }),
    lines: doc.lines.length,
  }));

  return {
    importFile: {
      format: IMPORT_FORMAT,
      version: IMPORT_VERSION,
      generatedAt: generatedAt(options.now),
      suppliers,
      ingredients,
    },
    products,
    // Every product that COULD be imported, whatever it was taken for: what a person may still promote to an
    // ingredient (selection.ts). importFile.ingredients is the subset proposed as ingredients.
    candidates,
    excluded: catalogue.excluded,
    skippedFiles: load.skipped,
    p7mCount: load.p7mCount,
    // Invoices the owner issued himself (he is the seller): dropped before any price is read (fatturapa.ts).
    salesSkipped: load.salesSkipped || 0,
    documents,
    duplicates: load.duplicates,
    otherXml: load.otherXml,
    ...(skip ? { alreadyImported: setAside.map((doc) => ({ docId: doc.docId, sdiId: doc.sdiId, date: doc.date })) } : {}),
    ...(costs ?? {}),
  };
}
