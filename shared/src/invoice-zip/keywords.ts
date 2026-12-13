// keywords.ts — the eight keyword patterns (seven of the original; Mise 2 splits NONFOOD_RE out of packaging) that classify an invoice line's description. They are the
// ones part of classify that the original (js/orders/invoice-zip/classify.js) keeps private; they live
// in a module of their own here so that keywords.spec.ts can read them and compare each, word for word,
// with its twin in invoice-import/classify.py. NOT paired in parity.spec.ts: the original exports none of
// them, so there is no counterpart to compare.
//
// ⚠️ THE PATTERNS MUST STAY THE SAME AS THE ORIGINAL'S (same alternatives, same order, flags `iu`). The
// Python `\b` is written B_START / B_END, `\w` WORD and `\W` `[^\p{L}\p{N}_]` (see py-compat.ts): accented
// letters are word characters. Pure.

import { B_END, B_START, WORD } from './py-compat';

// Lines that carry information, not goods (offer, lot, delivery note, stamp duty note…).
export const NOISE_RE = new RegExp(
  '^\\*?(offerta|lotto|ordine|ddt|rif\\.|consegna|riga ausiliaria|cassa num|\\*\\*|\\.|\\*i suddetti'
  + '|contributo ambientale)|non disponibile|assolve gli obblighi', 'iu');
export const COSTS_RE = new RegExp(`^[^\\p{L}\\p{N}_]*(spese|incasso|trasporto|imposta di bollo)${B_END}`, 'iu');
export const DISCOUNT_RE = new RegExp(`^[^\\p{L}\\p{N}_]*(sconto|abbuono|ribasso)${B_END}`, 'iu');

// Checked BEFORE packaging: "ZUCCHERO SACCHI DA KG 25" is sugar in sacks, not a sack.
export const FOOD_RE = new RegExp(
  `${B_START}(zucchero|farina|sfarinat${WORD}*|semola|sale|lievito|burro|margarina|strutto|olio|uova|uovo|latte|panna`
  + `|cacao|cioccolato|miele|mandorl${WORD}*|nocciol${WORD}*|pistacch${WORD}*|fragol${WORD}*|lampon${WORD}*|mirtill${WORD}*|gelat${WORD}*|noci|uvetta|canditi|marmellata`
  + `|confettura|crema|ricotta|mascarpone|formaggio|mozzarella`
  // Ready-made food: «patate padellate» is not a pan, «cornetto fantasia» is not a Fanta.
  + `|patate|cornett[oi]|panzerott${WORD}*|pasticciott${WORD}*|treccia|trecce)${B_END}`, 'iu');
// Only bar and shelf goods sold as they are are resale (5 Oct 2026, from the first real import).
// Ready-made FOOD (frozen croissants, panzerotti, sliced potatoes) is proposed as an ingredient,
// because food cost and the order lists need it (owner's decision, 1 Nov 2026); a keyword list of
// article prefixes let identical goods land on both sides. Looked at before FOOD_RE because the
// food word is often only the filling.
export const READY_RE = new RegExp(
  `${B_START}yog\\.|yogurt|kefir|dolcificante|capsul|${B_START}caps${B_END}|caff\\S*\\s*cialde`, 'iu');
export const PACKAGING_RE = new RegExp(
  'sh\\. ml|b\\.sch|grattugia|flacone|posate|asciugamano|vasch|rotolo|buste|carta |carta$'
  + '|sacch|cont\\. plastica|fogli pol|pellicola|stagnola|millerigh|vaso cottura|box +pizza|velina|bicch|tappo'
  + '|bobina|laccetti|black nitro|carta forno|staccante|alluminio|coprivassoi', 'iu');
// ⚠️ MISE 2 ONLY (14 Nov 2026): what is not food at all — tools, clothing, cleaning, shop bags — is no longer packaging but a
// line type of its own, «altro», imported as an item of kind 'other'. In invoice-import/classify.py (and the frozen current
// app) these words are still the tail of PACKAGING_RE: keywords.spec.ts compares PACKAGING_RE + «|» + NONFOOD_RE with it.
// Not food at all — tools, clothing, cleaning, shop bags (5 Oct 2026, from the first real
// import). Food words are checked first, so «olio … ml10» or «zucchero … bustina» never land here.
export const NONFOOD_RE = new RegExp(
  `grembiul|palett|carte pizzo|shopper|${B_START}borsa${B_END}|${B_START}bags${B_END}|caraffa`
  + `|coppetta|anticalcare|detersiv|sgrassa|igienizz|candeggin|pennello|asciugaman|organza`
  + `|spolett|pentol|padell|${B_START}padel${B_END}|guanti`
  // A potato peeler (the word «patate» no longer catches it as resale).
  + '|pelapatate'
  // Cleaning goods given free: a product received only free is now created with no price (build-import.ts).
  + '|lavastovigl|micronizzator', 'iu');
// Beverages are bought to be sold: resale, whatever the liquid.
export const BEVERAGE_RE = new RegExp(
  ['coca cola', `${B_START}acqua${B_END}`, 'birra', 'redbull', 'succo', `${B_START}the${B_END}`, 'fanta', 'sprite',
    'lemonsoda', 'aranciata', 'chinotto',
    // Soft drinks proposed as ingredients on a real invoice (14 Nov 2026: «LIMONATA TOM LATTINA CL 33X24», «TONICA SCHWEPPES
    // LEMON CL 18X24»), and their kin. Also in invoice-import/classify.py; NOT in the frozen current app. Whole words only («GINGER
    // CANDITO» is candied ginger, a pastry ingredient): ginger is a drink only as «ginger ale», «ginger beer» or «gingerino».
    `${B_START}limonata${B_END}`, `${B_START}tonica${B_END}`, `${B_START}gassosa${B_END}`, `${B_START}spuma${B_END}`,
    `${B_START}cedrata${B_END}`, `${B_START}ginger\\s+(?:ale|beer)${B_END}`, `${B_START}gingerino${B_END}`,
    'prosecco', `${B_START}vino${B_END}`].join('|'), 'iu');

// ── MISE 2 ONLY (13 Dec 2026): what a real year of invoices showed the reader got wrong ─────────────────────────────────────
// Five patterns after the original seven, in classify.ts's order. They are also in invoice-import/classify.py (which files the
// «altro» ones as packaging, as it always did) and keywords.spec.ts compares each with its twin there. Never in the frozen
// current app. `[0-9]` and not `\d`, because the spec's converter reads Python's `\d` as an error.

// Bills that are not goods at all: the utility bill's components, the packaging levy, labour, a top-up. START OF THE LINE only:
// «SHOPPER … CONTRIBUTO CONAI ASSOLTO» is a shop bag, «SERVIZIO PIATTI» is a dish service, «RICARICA SIFONE» a soda siphon refill.
export const NOT_GOODS_RE = new RegExp(
  '^[^\\p{L}\\p{N}_]*(canone|conai|contributo conai|componente\\s+(?:ui|fognatura|energia|acquedotto|depurazione)'
  + '|quota\\s+(?:fissa|variabile|potenza)|oneri di sistema|accise|deposito cauzionale|manodopera'
  + '|diritto di chiamata|servizio\\s+(?:idrico|tecnico)|buoni pasto|ricarica\\s+sim)', 'iu');
// Looked at BEFORE the food words: not food, whatever else the line says. Never a bare «gel».
export const NONFOOD_FIRST_RE = new RegExp(
  'deodorant|shampoo|bagnoschiuma|b\\.sch|sh\\. ml|detergent|repellent|ombrellon|saccapoche|puly|black nitro', 'iu');
// «spugna», «griglia» and «pul.» only at the START of the line, and only when the line names no food and has no weight with a unit
// («PAN DI SPUGNA», «POLLO GRIGLIA» are food, «SPUGNA AL CACAO KG 1» is a cake, «CALAMARI PUL.» is cleaned squid).
export const NONFOOD_START_RE = new RegExp(
  '^[^\\p{L}\\p{N}_]*(?:pul\\.|spugn[ae]' + B_END + '|grigli[ae]' + B_END + ')', 'iu');
// Packaging also when a food word stands in the line («PIROTTINI CIOCCOLATO»). «nastro» but not the beer «nastro azzurro».
export const PACKAGING_FIRST_RE = new RegExp(
  `pirott|laccett|${B_START}lacc\\.|nastro(?! azz)|porta colomba|porta panettone|tovagliol|cannucc|cont\\. ?allum`, 'iu');
// The shape words, only at the start of the line, after an optional count, and only when the line has NO weight with a unit
// (classify.ts): «BISCOTTI IN SCATOLA», «LASAGNE VASSOIO», «TONNO SCATOLA» are food, so are «SCATOLA CIOCCOLATINI KG 1» and
// «VASSOIO CORNETTI MISTI KG 2». «scatolette» are tins of food.
export const PACKAGING_START_RE = new RegExp(
  '^[^\\p{L}\\p{N}_]*(?:[0-9]+\\s*(?:x|pz|nr)?\\s*)?(?:scatol(?!ett)|vassoi|cest[ae]' + B_END + '|forc\\.|forchett|piatti(?! pront))', 'iu');
// Food-like words of a bakery or a café that carry a box size in their description («CIALDE 2,5X10», «DISCHI PIZZA 30X40X2»):
// with one of them, a box size alone does not make the line packaging.
export const FOODISH_BOX_RE = new RegExp('ciald|pizz|pasta|pane' + B_END + '|biscott|wafer|sfogli|focacc', 'iu');
// Food words the original list lacks, looked at together with FOOD_RE. «sgrassat[aoie]» is degreased meat, never the degreaser
// «sgrassatore» (the whole word is required).
export const FOOD_MORE_RE = new RegExp(
  `${B_START}(perciasacch${WORD}*|sgrassat[aoie]|setteveli)${B_END}`, 'iu');
// Drinks whose other words look like food: «SUCCO MIRTILLO». Fruit «al succo» («ANANAS AL SUCCO») is food, so «succo» counts
// only at the start of the line.
export const DRINK_FIRST_RE = new RegExp(
  '^[^\\p{L}\\p{N}_]*(?:succo|succhi)|coca[\\s.\\-]*cola', 'iu');
