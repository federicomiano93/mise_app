import { Suspense, useEffect, useMemo } from 'react';
import type { ComponentType } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { mayOpenFoodCost } from '@mise/shared/recipe-link';
import { PartBoundary } from '../errors/PartBoundary';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { KEEP_FOCUS } from '../shell/Page';
import { lazyPart } from '../shell/sectionScreens';
import { FormBar } from '../ui/FormBar';
import { useCostStoreSlot } from './costStoreSlot';
import { useRecipes } from './RecipesContext';
import { recipeCostLinks } from './recipeCostRoutes';
import { RECIPES_PATH, recipePath } from './recipesPath';
import type { CostScreen as CostScreenView } from './recipesPath';
import type { CostFiguresProps, RecipeCostHostProps } from '../foodcost/RecipeCostHost';
import styles from './RecipesDetail.module.css';

// The recipe's Food cost (step A, 28 Nov 2026): the editor of Food cost drawn here, under the recipe. This file is the gate and the wait;
// the screens are foodcost/RecipeCostHost, loaded only when somebody gets here (the one declared import from foodcost/, recipes/foodcostHost.spec.ts).
type HostModule = { default: ComponentType<RecipeCostHostProps>; CostFigures: ComponentType<CostFiguresProps> };

// ⚠️ THE ONE LOADER (step B1, F1): the Ricettario preloads the chunk at idle (`usePreloadCostHost`), so a tap finds it parsed; the lazy part and the
// preload share this one promise, and a failed download is forgotten so the next ask tries again. It is the file's only import() of foodcost/.
let loading: Promise<HostModule> | null = null;
export function loadCostHost(): Promise<HostModule> {
  loading ??= import('../foodcost/RecipeCostHost').catch((error: unknown) => { loading = null; throw error; });
  return loading;
}
const Host = lazyPart<RecipeCostHostProps>(loadCostHost);
// The figures of the recipe page's Food cost card: the same chunk, its other export (step B1).
export const LazyCostFigures = lazyPart<CostFiguresProps>(() => loadCostHost().then(module => ({ default: module.CostFigures })));

// Called once by the Ricettario for whoever may open Food cost: the chunk is downloaded and parsed while the phone is idle (0 reads), not on the tap.
export function usePreloadCostHost(wanted: boolean): void {
  useEffect(() => {
    if (!wanted) return undefined;
    const idle = (window as { requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void });
    const load = () => { loadCostHost().catch(() => undefined); };
    if (idle.requestIdleCallback !== undefined) {
      const handle = idle.requestIdleCallback(load, { timeout: 4000 });
      return () => { idle.cancelIdleCallback?.(handle); };
    }
    const timer = window.setTimeout(load, 1500);
    return () => { window.clearTimeout(timer); };
  }, [wanted]);
}

// ⚠️ THE SCREEN RE-CHECKS ITS OWN GATE, exactly Food cost's door (`mayOpenFoodCost`): a venue without Food cost, or a role the card is
// hidden from, has no cost screen whatever address is in the bar. An employee in a venue that shows staff the Food cost card keeps it, as
// the rules allow. A gate on a door is a gate on everything later put behind it.
//
// ⚠️ A RECIPE ADDRESS WAITS FOR THE SERVER'S FIRST ANSWER before it says the recipe does not exist: the local copy can be a partial one.
export function CostScreen({ id, screen, onScrollTop }: { id: string; screen: CostScreenView; onScrollTop: () => void }) {
  const { t } = useT();
  const navigate = useNavigate();
  const { location, canManage, role } = useSession();
  const { recipes, recipesFromServer, streamBroken } = useRecipes();
  const links = useMemo(() => recipeCostLinks(id), [id]);
  const slot = useCostStoreSlot();
  const recipe = recipes.find(candidate => candidate.id === id) ?? null;

  if (!mayOpenFoodCost(location, canManage, role) || slot === null) return <Navigate to={recipePath(id)} replace state={KEEP_FOCUS} />;
  if (recipe === null) {
    if (!(recipesFromServer || streamBroken)) {
      return (
        <section className={styles.waiting} aria-busy="true">
          <p className={styles.loading}>{t('session.loading')}</p>
        </section>
      );
    }
    return (
      <section className={styles.missing} aria-label={t('recipes.notFound')}>
        <FormBar backLabel={t('ui.back')} onBack={() => { void navigate(RECIPES_PATH, { replace: true, state: KEEP_FOCUS }); }} title={t('recipes.notFound')} />
      </section>
    );
  }
  return (
    <PartBoundary resetKey={id}>
      <Suspense fallback={<section className={styles.waiting} aria-busy="true"><p className={styles.loading}>{t('session.loading')}</p></section>}>
        <Host recipeId={id} slot={slot} screen={screen} links={links} onScrollTop={onScrollTop} />
      </Suspense>
    </PartBoundary>
  );
}
