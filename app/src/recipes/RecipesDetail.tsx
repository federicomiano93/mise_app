import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { cameFromFoodcostCard } from '@mise/shared/recipe-link';
import { KEEP_FOCUS } from '../shell/Page';
import { useT } from '../i18n/useT';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { AllergenSheet } from './AllergenSheet';
import { CostScreen } from './CostScreen';
import { HaccpLabelScreen } from './HaccpLabelScreen';
import { HaccpList } from './HaccpList';
import { IngredientBook } from './IngredientBook';
import { LabelSettings } from './LabelSettings';
import { LabelScreen } from './LabelScreen';
import { PhotoScreen } from './PhotoScreen';
import { RecipeEditorScreen } from './RecipeEditorScreen';
import { GuidedRunScreen } from './GuidedRunScreen';
import { StepsEditorScreen } from './StepsEditorScreen';
import { useRecipes } from './RecipesContext';
import { RecipeView } from './RecipeView';
import { cameFromGap, cameFromList, cameFromRecipe, cameFromSheet, ingredientRowOf, useLeave } from './recipesNav';
import { RECIPES_PATH, parseRecipesPath, recipePath } from './recipesPath';
import type { ShownView } from './recipesPath';
import { ALLERGENS_OPENER, HACCP_OPENER, INGREDIENTS_OPENER, SETTINGS_OPENER, recipeOpener, sheetOpener, useHandBack } from './handBack';
import { useRecipeDeletions } from './recipeDeletions';
import { useRecipeReturn } from './recipeReturn';
import { usePlaceName } from '../feedback/FeedbackContext';
import styles from './RecipesDetail.module.css';

// The right-hand side of the split — and, on a phone, the whole screen when a recipe is open. With
// nothing chosen it says what to do.
//
// (No `key` on the recipe screen here: the section keeps one screen from one recipe to the next on
// the split, so the focus stays on the row that was pressed.)
// Back is the browser's Back when the entry behind is the list, the recipe whose gap opened this one, OR the Food cost card whose «Open the
// recipe» opened it (step B2: Back returns to THAT card).
const cameFromListOrGap = (state: unknown): boolean => cameFromList(state) || cameFromGap(state) || cameFromFoodcostCard(state);

export function RecipesDetail({ view, onOpenFromSheet, onOpenFromHaccp, onOpenFromIngredients }: {
  view: ShownView;
  onOpenFromSheet: (id: string) => void;
  onOpenFromHaccp: (id: string) => void;
  onOpenFromIngredients: (ingredientId: string, recipeId: string) => void;
}) {
  if (view.kind === 'list') return <Prompt />;
  if (view.kind === 'allergens') return <SheetScreen onOpenRecipe={onOpenFromSheet} />;
  if (view.kind === 'settings') return <SettingsScreen />;
  // The HACCP list and a recipe's HACCP label (image labels step 2): open to everybody the section is open to.
  if (view.kind === 'haccp') return <HaccpScreen onOpenRecipe={onOpenFromHaccp} />;
  // The ingredient book (14 Nov 2026): open to everybody the section is open to, read-only.
  if (view.kind === 'ingredients') return <IngredientsScreen onOpenRecipe={onOpenFromIngredients} />;
  if (view.kind === 'haccpLabel') return <HaccpLabelScreen key={`haccp:${view.id}`} id={view.id} />;
  // The editor (step 3d-6): a new recipe, or one recipe's, one level below the list / the recipe.
  if (view.kind === 'new') return <RecipeEditorScreen key="new" id={null} />;
  if (view.kind === 'edit') return <RecipeEditorScreen key="edit" id={view.id} />;
  // Reading a recipe from photographs (step 3d-9), reached from the new-recipe editor; its gate is checked by the section.
  if (view.kind === 'photo') return <PhotoScreen key="photo" />;
  // The mixing steps editor (step 3d-8), one level below the recipe, drawn like the recipe's editor.
  if (view.kind === 'steps') return <StepsEditorScreen key="steps" id={view.id} />;
  // The guided mix (step 3d-8, slice B), one level below the recipe and full width: the section draws no list beside it.
  if (view.kind === 'mix') return <GuidedRunScreen key={`mix:${view.id}`} id={view.id} />;
  // ⚠️ THE RECIPE STAYS MOUNTED UNDER ITS FOOD COST SHEET (step B1, 29 Nov 2026): the sheet is a modal over it, so closing it finds the recipe
  // exactly as it was left — its scroll, its focus, what was typed in its batch box — with nothing to restore. The two share one element
  // position, so going from the recipe to the sheet and back never remounts it.
  if (view.kind === 'recipe' || view.kind === 'cost') {
    return (
      <>
        <RecipeScreen key="recipe" id={view.id} label={false} />
        {view.kind === 'cost' ? <CostScreen key={view.id} id={view.id} screen={view.screen} /> : null}
      </>
    );
  }
  // Keyed on the KIND, so a recipe and its label are two screens (each puts the focus on its own title when it opens).
  return <RecipeScreen key={view.kind} id={view.id} label />;
}

// The Allergen sheet (its gate, allergens on, is checked by the section before it gets here). Back steps up to the list
// and hands the focus back to the door that opened it; a recipe opened from a row comes back to that row.
function SheetScreen({ onOpenRecipe }: { onOpenRecipe: (id: string) => void }) {
  const { state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const title = useRef<HTMLHeadingElement>(null);
  const leave = useLeave(RECIPES_PATH, () => { handBack.expect(ALLERGENS_OPENER); });

  // Opened from the list the page does not move the focus (FROM_LIST): it goes to this title. Not when Back from a
  // recipe brings the sheet again (POP): the row that opened that recipe is owed the focus.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  return <AllergenSheet titleRef={title} onBack={leave} onOpenRecipe={onOpenRecipe} />;
}

// The HACCP list. Back steps up to the recipe list and hands the focus back to the door that opened it; a label opened from a
// row comes back to that row.
function HaccpScreen({ onOpenRecipe }: { onOpenRecipe: (id: string) => void }) {
  const { state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const title = useRef<HTMLHeadingElement>(null);
  const leave = useLeave(RECIPES_PATH, () => { handBack.expect(HACCP_OPENER); });

  // Opened from the list the page does not move the focus (FROM_LIST): it goes to this title. Not when Back from a label
  // brings the list again (POP): the row that opened that label is owed the focus.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  return <HaccpList titleRef={title} onBack={leave} onOpenRecipe={onOpenRecipe} />;
}

// The ingredient book. Back steps up to the recipe list and hands the focus back to the door that opened it; a recipe opened from one
// of its links comes back to that link (the ingredient still open: the book remembers which, IngredientBook.tsx).
function IngredientsScreen({ onOpenRecipe }: { onOpenRecipe: (ingredientId: string, recipeId: string) => void }) {
  const { state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const title = useRef<HTMLHeadingElement>(null);
  const leave = useLeave(RECIPES_PATH, () => { handBack.expect(INGREDIENTS_OPENER); });

  // Opened from the list the page does not move the focus (FROM_LIST): it goes to this title. Not when Back from a recipe
  // brings the book again (POP): the link that opened that recipe is owed the focus.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  return <IngredientBook titleRef={title} onBack={leave} onOpenRecipe={onOpenRecipe} />;
}

// The label Settings (its gate, whoever runs the place, is checked by the section before it gets here). Back steps up to
// the list and hands the focus back to the door that opened it.
function SettingsScreen() {
  const { state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const title = useRef<HTMLHeadingElement>(null);
  const leave = useLeave(RECIPES_PATH, () => { handBack.expect(SETTINGS_OPENER); });

  // Opened from the list the page does not move the focus (FROM_LIST): it goes to this title.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  return <LabelSettings titleRef={title} onBack={leave} />;
}

// Only the split draws this (a phone hides the right-hand side while the list is the screen).
//
// ⚠️ NOT BESIDE «NO RECIPES YET»: a prompt to tap a recipe, next to a list that says there are none,
// would send somebody looking for what is not there.
function Prompt() {
  const { t } = useT();
  const { recipes } = useRecipes();
  if (recipes.length === 0) return null;
  return (
    <div className={styles.prompt}>
      <p className={styles.promptTitle}>{t('cat.split.empty.title')}</p>
      <p>{t('cat.split.empty.text')}</p>
    </div>
  );
}

// A recipe by its address, followed live — and, one level below it, the recipe's label (`label`).
//
// ⚠️ A RECIPE ADDRESS WAITS FOR THE SERVER'S FIRST ANSWER (`recipesFromServer`) — or the stream
// breaking — before it says the recipe does not exist: the local copy can be a stale partial one, and
// «this recipe no longer exists» about a recipe that does is worse than a moment of «Loading…».
//
// ⚠️ A RECIPE DELETED ELSEWHERE WHILE IT IS OPEN leaves for the list and says so (the status
// message); one changed elsewhere is simply redrawn by RecipeView, in place: nothing here touches the
// scroll or the focus.
function RecipeScreen({ id, label }: { id: string; label: boolean }) {
  const navigate = useNavigate();
  const { t } = useT();
  const { state, pathname } = useLocation();
  const handBack = useHandBack();
  const recipeReturn = useRecipeReturn();
  const say = useStatusMessage();
  const deletions = useRecipeDeletions();
  const { recipes, recipesFromServer, streamBroken } = useRecipes();
  const title = useRef<HTMLHeadingElement>(null);

  const recipe = recipes.find(candidate => candidate.id === id) ?? null;
  // «Nota per Claude» carries the name of the recipe that is open (feedback/).
  usePlaceName(recipe?.name);
  // A recipe that is back after a delete the database refused is news again if it is deleted later (recipeDeletions.ts).
  useEffect(() => { if (recipe !== null) deletions.unmark(id); }, [recipe, deletions, id]);

  // The id whose recipe has been on screen: one that leaves the list afterwards was deleted.
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (recipe !== null && shownFor !== id) setShownFor(id);
  const settled = recipesFromServer || streamBroken;
  // ⚠️ «DELETED» ONLY ON THE SERVER'S WORD (or a dead stream), like «does not exist» below: before it,
  // an answer from the browser's own database can lack a recipe that exists (it may hold only the few
  // the Calculator read one by one), and the screen then waits on «Loading…» instead.
  const gone = recipe === null && shownFor === id && settled;

  // A recipe opened from the Allergen sheet gives the focus back to the sheet's row, not the list's.
  // Back hands the focus to whatever opened the recipe: a row of the Allergen sheet, a link of the ingredient book, or the list's row.
  const fromBook = ingredientRowOf(state);
  // A sub-recipe opened from a gap of its parent's allergen card goes back to that parent, not to a list row: the parent is owed the
  // focus on its gap row (recipeReturn.ts), and what the list was owed when the parent opened stays owed.
  const leave = useLeave(RECIPES_PATH, () => {
    // The Food cost card that opened this recipe is owed the focus, not a row of the list (foodcost/foodcostReturn.ts).
    if (cameFromGap(state) || cameFromFoodcostCard(state)) return;
    handBack.expect(fromBook ?? (cameFromSheet(state) ? sheetOpener(id) : recipeOpener(id)));
  }, cameFromListOrGap);
  // The label steps up ONE level, to its recipe (the browser's Back when the recipe is the entry behind it).
  const leaveLabel = useLeave(recipePath(id), () => undefined, cameFromRecipe);

  useEffect(() => {
    if (!gone) return;
    // ⚠️ A DELETE MADE HERE (the trash on the page, or in the editor) has already said «Recipe deleted.» and is leaving by
    // itself: saying it again, and stepping back again, would be two messages and two moves for one delete.
    if (deletions.has(id)) return;
    say(t('cat.recipeDeleted'));
    // The row of a deleted recipe is gone: the hand-back then falls to the search box (handBack.ts).
    if (label) {
      // A label's Back would land on the recipe that is gone: a deleted recipe has no label either, so it goes to the list.
      handBack.expect(recipeOpener(id));
      void navigate(RECIPES_PATH, { replace: true, state: KEEP_FOCUS });
    } else {
      leave();
    }
  }, [gone]);

  // Opened from the list, the page does not move the focus (FROM_LIST): it goes to this title. Only
  // when the screen first appears — picking another recipe beside it (the split) keeps the focus on
  // the row that was pressed.
  // A label opened from its recipe the same, but not when Back from the recipe above it brings it again (a POP).
  const navigationType = useNavigationType();
  const shown = recipe !== null;
  useEffect(() => {
    if (!shown) return;
    // Back from the label: the card has put the focus on «Make a label», where the person left (recipeReturn.ts).
    if (!label && recipeReturn.wasDelivered()) return;
    // ⚠️ A FOOD COST CARD'S marker also rides on the Food cost sheet and its editor, which stay mounted OVER this recipe: the heading behind
    // a sheet takes no focus — only the recipe's own address does.
    const here = parseRecipesPath(pathname.slice(RECIPES_PATH.length));
    const atRecipe = here.kind === 'recipe' && here.id === id;
    if (label ? cameFromRecipe(state) && navigationType !== 'POP' : cameFromList(state) || (cameFromFoodcostCard(state) && atRecipe)) title.current?.focus();
  }, [shown]);
  // A sub-recipe opened from a gap replaces the recipe on THIS same screen (the effect above ran once, for the first), so its title takes
  // the focus here. Not on Back (POP): the parent's gap row is owed it.
  useEffect(() => {
    if (shown && !label && cameFromGap(state) && navigationType !== 'POP') title.current?.focus();
  }, [id]);

  if (recipe !== null && label) {
    return <LabelScreen key={recipe.id} recipe={recipe} titleRef={title} onBack={leaveLabel} />;
  }
  if (recipe !== null) {
    return <RecipeView key={recipe.id} recipe={recipe} titleRef={title} onBack={leave} />;
  }
  if (gone || !settled) {
    return (
      <section className={styles.waiting} aria-busy="true">
        <p className={styles.loading}>{t('session.loading')}</p>
      </section>
    );
  }
  return (
    <section className={styles.missing} aria-label={t('recipes.notFound')}>
      <FormBar backLabel={t('ui.back')} onBack={label ? leaveLabel : leave} title={t('recipes.notFound')} titleRef={title} />
    </section>
  );
}
