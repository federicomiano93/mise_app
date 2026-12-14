import { costProduct, effectiveTarget, productionCost, resaleFigures, semiCardCost, suggestedGrossPrice } from '@mise/shared/foodcost-model';
import type { CostTables, FoodCostStatus, Product, SaleUnit } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';
import { cardsOfRecipe } from './recipeCards';

// The few figures of one Food cost card that the recipe's page shows at once (step B1, D2) — ⚠️ NOTHING HERE IS A SECOND SUM: every number
// comes from the models the Food cost list and the card's own summary use (costProduct, productionCost, suggestedGrossPrice, semiCardCost).
//   finished card   the food cost % with its light, the cost per piece / kg / pack and the price that would hit the target
//   semi-finished   its cost per kilo (the materials: the number other cards put in their cost)
//   nothing costed  `todo`: nothing to show yet, the card says «To complete»
//   partial         something has no price yet: the figures say so
export type CardFigures =
  | { readonly kind: 'semi'; readonly materialsPerKg: number | null; readonly partial: boolean; readonly todo: boolean }
  | {
    readonly kind: 'finished';
    readonly pct: number | null;
    readonly status: FoodCostStatus | null;
    readonly unitCost: number | null;
    readonly unit: SaleUnit | null;
    readonly suggested: number | null;
    readonly partial: boolean;
    readonly todo: boolean;
  };

export function cardFigures(product: Product, tables: CostTables): CardFigures {
  try {
    if (product.kind === 'semi') {
      const cost = semiCardCost(product, tables);
      return { kind: 'semi', materialsPerKg: cost.materialsPerKg, partial: cost.partial, todo: cost.materialsPerKg === null };
    }
    const cost = productionCost(product, tables);
    const result = costProduct(product, tables);
    const suggested = cost.unitCost === null
      ? null
      : suggestedGrossPrice({ unitCost: cost.unitCost, vatRate: product.vatRate, targetPct: effectiveTarget(product, tables), ...resaleFigures(product, tables) });
    return {
      kind: 'finished',
      pct: result.foodCostPct,
      status: result.status,
      unitCost: cost.unitCost,
      unit: cost.unit,
      suggested,
      partial: cost.partial,
      // Nothing to say about the card yet: no batch cost, or no cost per piece, kilo or pack to show.
      todo: cost.batchCost === null || cost.unitCost === null,
    };
  } catch {
    // ⚠️ A FAULT IN THE COST MODEL MUST NOT TAKE THE RECIPE PAGE DOWN (P17): the card says «To complete» instead.
    return { kind: 'finished', pct: null, status: null, unitCost: null, unit: null, suggested: null, partial: false, todo: true };
  }
}

export interface RankedCard {
  readonly product: Product;
  readonly figures: CardFigures;
}

// The cards of a recipe in the order the sheet and the recipe's card list them (D2): the card made from the recipe itself (`recipe-<id>`)
// first, then the others by food cost, worst first, as the Food cost list ranks them (an uncosted card last, by name).
export function rankedCards(products: readonly Product[], recipeId: string, tables: CostTables): RankedCard[] {
  const own = recipeProductId(recipeId);
  const rows = cardsOfRecipe(products, recipeId).map(product => ({ product, figures: cardFigures(product, tables) }));
  const byName = (a: RankedCard, b: RankedCard) => a.product.name.localeCompare(b.product.name);
  const rank = (a: RankedCard, b: RankedCard) => {
    if (a.product.id === own && b.product.id !== own) return -1;
    if (b.product.id === own && a.product.id !== own) return 1;
    const av = a.figures.kind === 'finished' ? a.figures.pct : null;
    const bv = b.figures.kind === 'finished' ? b.figures.pct : null;
    if (av === null && bv === null) return byName(a, b);
    if (av === null) return 1;
    if (bv === null) return -1;
    return bv - av || byName(a, b);
  };
  return rows.sort(rank);
}
