// foodcost-guide.ts — the food cost guide's table and example, per country. PURE DATA, no imports.
//
// ⚠️ THE PRODUCT NAMES FOLLOW THE VENUE'S COUNTRY, NOT THE SCREEN: they name foods, and every food word in this app does. An English-
// speaking employee at an Italian bakery reads «Pane», and this file never reaches the interface dictionary (it imports nothing).
// The sentences around the table are interface text and live in the dictionaries.
//
// ⚠️ ORIENTATION VALUES OF THE TRADE, NOT RULES (the guide says so under the table): `good` is the range that is fine, `over` the
// percentage from which a product of that kind is too far above. Bread sits lower than the rest because it costs little in ingredients
// and much in work.

export interface FoodcostGuideRow {
  readonly name: string;
  // The range that is fine, in percent.
  readonly goodFrom: number;
  readonly goodTo: number;
  // «Too high» from here, in percent.
  readonly over: number;
}

// Round, made-up numbers: the net price is the gross one without the VAT, and cost / net is the food cost the guide states (30%).
export interface FoodcostGuideExample {
  readonly cost: number;
  readonly gross: number;
  readonly vat: number;
  readonly net: number;
  readonly foodCostPct: number;
}

export interface FoodcostGuide {
  readonly rows: readonly FoodcostGuideRow[];
  readonly example: FoodcostGuideExample;
}

const row = (name: string, goodFrom: number, goodTo: number, over: number): FoodcostGuideRow =>
  Object.freeze({ name, goodFrom, goodTo, over });

export const FOODCOST_GUIDE_BY_COUNTRY: Readonly<Record<'IT' | 'GB', FoodcostGuide>> = Object.freeze({
  IT: Object.freeze({
    rows: Object.freeze([
      row('Pane', 15, 25, 30),
      row('Focacce, pizza, rosticceria', 20, 30, 33),
      row('Biscotti e dolci da forno', 20, 30, 35),
      row('Cornetti e lievitati', 20, 30, 35),
      row('Torte e pasticceria fresca', 25, 35, 38),
      row('Panettoni, frutta secca, pistacchio', 30, 35, 40),
    ]),
    example: Object.freeze({ cost: 3, gross: 11, vat: 10, net: 10, foodCostPct: 30 }),
  }),
  GB: Object.freeze({
    rows: Object.freeze([
      row('Bread', 15, 25, 30),
      row('Focaccia, pizza, savoury bakes', 20, 30, 33),
      row('Biscuits and baked sweets', 20, 30, 35),
      row('Croissants and leavened pastries', 20, 30, 35),
      row('Cakes and fresh pastry', 25, 35, 38),
      row('Panettone, nuts, pistachio', 30, 35, 40),
    ]),
    example: Object.freeze({ cost: 3, gross: 12, vat: 20, net: 10, foodCostPct: 30 }),
  }),
});

// The guide for a venue's country. ⚠️ An unknown country gets the UK's, the direction vatGuideFor() falls back in, so the VAT in the
// example and the VAT guide beside it always agree.
export function foodcostGuideFor(country: unknown): FoodcostGuide {
  return Object.prototype.hasOwnProperty.call(FOODCOST_GUIDE_BY_COUNTRY, country as PropertyKey)
    ? FOODCOST_GUIDE_BY_COUNTRY[country as 'IT' | 'GB']
    : FOODCOST_GUIDE_BY_COUNTRY.GB;
}
