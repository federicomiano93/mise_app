import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Plus } from 'lucide-react';
import { semiCardCost, sortByMargin } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { useFoodcost } from './FoodcostContext';
import { NEW_OPENER, productOpener, useHandBack } from './handBack';
import { ProductRow } from './ProductRow';
import { semiFigures } from './semiWords';
import { useProductRoutes, useUpLeave } from './productRoutes';
import type { ProductRoutes } from './productRoutes';
import { cardsOfRecipe } from './recipeCards';
import type { CostLinks } from './RecipeCostHost';
import styles from './RecipeCostHost.module.css';

// «Cards with this recipe»: the hub when SEVERAL cards use the recipe (step A, 28 Nov 2026). The card made from the recipe itself
// (`recipe-<id>`) comes first, then the others by food cost like Food cost's own list; a cake's card is never here. A row opens that card one
// level down; «New product with this recipe» opens a new card made from it (a random id, never giving way to a card already there).
//
// Back from a card or a new card hands the focus back to the row (or the button) that opened it: the rows register in the host's hand-back
// and this list asks for the focus once it is on screen again.
export function RecipeCostList({ recipeId, links, routes, focusTitle }: { recipeId: string; links: CostLinks; routes: ProductRoutes; focusTitle: boolean }) {
  const { t } = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const handBack = useHandBack();
  const { products, tables, recipes } = useFoodcost();
  const title = useRef<HTMLHeadingElement>(null);
  const newRef = useCallback((node: HTMLButtonElement | null) => { handBack.register(NEW_OPENER, node); }, [handBack]);
  // Back is the hub's own: one step up, to the recipe.
  const up = useUpLeave(useProductRoutes(), null, () => undefined);

  const ranked = useMemo(() => {
    const using = cardsOfRecipe(products, recipeId);
    const own = recipeProductId(recipeId);
    const sorted = sortByMargin(using, tables);
    return [...sorted.filter(row => row.product.id === own), ...sorted.filter(row => row.product.id !== own)];
  }, [products, tables, recipeId]);

  // Back to the list: the button that opened the card is owed the focus — once, now that the rows are on screen. Not on a move forward,
  // where the title takes it.
  useLayoutEffect(() => { handBack.deliver(); }, [handBack]);
  useEffect(() => { if (focusTitle) title.current?.focus(); }, []);

  const open = (to: string, opener: string) => {
    handBack.expect(opener);
    void navigate(to, { state: routes.below });
  };
  const recipeName = String((recipes[recipeId] as { name?: unknown } | undefined)?.name ?? '').trim();

  return (
    <section className={styles.column} aria-labelledby="recipe-cost-list-title">
      <FormBar
        backLabel={t('ui.back')}
        onBack={up}
        title={t('fc.recipeCards.title')}
        titleId="recipe-cost-list-title"
        titleRef={title}
        sub={recipeName === '' ? undefined : <p className={styles.sub}>{recipeName}</p>}
      />
      <div className={styles.actions}>
        <Button ref={newRef} variant="primary" className={styles.add} onPress={() => { open(links.newCard, NEW_OPENER); }}>
          <Plus aria-hidden="true" />
          {t('fc.recipeCards.new')}
        </Button>
      </div>
      <ul className={styles.rows}>
        {ranked.map(({ product, result }) => (
          <ProductRow
            key={product.id}
            id={product.id}
            name={product.name}
            result={result}
            money={money}
            isOpen={false}
            onOpen={() => { open(links.card(product.id), productOpener(product.id)); }}
            semi={product.kind === 'semi' ? semiFigures(t, money, semiCardCost(product, tables)) : null}
          />
        ))}
      </ul>
    </section>
  );
}
