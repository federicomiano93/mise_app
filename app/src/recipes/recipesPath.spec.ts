import { describe, expect, it } from 'vitest';
import { recipeCostCardAddress, recipeCostEditAddress } from '@mise/shared/recipe-link';
import { costCardPath, costEditPath, costHistoryPath, costNewPath, costPath, ALLERGENS_PATH, HACCP_PATH, INGREDIENTS_PATH, NEW_PATH, PHOTO_PATH, RECIPES_PATH, SETTINGS_PATH, editPath, haccpPath, labelPath, mixPath, parseRecipesPath, recipePath, resolveRecipesPath, stepsPath } from './recipesPath';

describe('the addresses of the Recipe catalogue', () => {
  it('has the list at /recipes and a recipe at /recipes/<id>', () => {
    expect(RECIPES_PATH).toBe('/recipes');
    expect(parseRecipesPath('')).toEqual({ kind: 'list' });
    expect(parseRecipesPath(undefined)).toEqual({ kind: 'list' });
    expect(parseRecipesPath('/')).toEqual({ kind: 'list' });
    expect(parseRecipesPath('/abc123')).toEqual({ kind: 'recipe', id: 'abc123' });
  });

  it('writes an id whole and reads it back whole: a slash, a space and a percent sign survive', () => {
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      const path = recipePath(id);
      expect(path.startsWith('/recipes/')).toBe(true);
      expect(parseRecipesPath(path.slice(RECIPES_PATH.length))).toEqual({ kind: 'recipe', id });
    }
  });

  it('takes an address that is not valid percent-encoding, or has more to it, for an unknown one', () => {
    expect(parseRecipesPath('/%')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/%E0%A4%A')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/def/ghi')).toEqual({ kind: 'unknown' });
  });

  // The words a later step will take as its own: a recipe's id is never one of them (a Firestore auto
  // id has 20 characters), so they are not looked up as recipes that do not exist.
  it('has the Allergen sheet at /recipes/allergens, and nothing more under it', () => {
    expect(ALLERGENS_PATH).toBe('/recipes/allergens');
    expect(parseRecipesPath('/allergens')).toEqual({ kind: 'allergens' });
    expect(parseRecipesPath('/allergens/')).toEqual({ kind: 'allergens' });
    expect(parseRecipesPath('/allergens/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/allergens')).toEqual({ view: { kind: 'allergens' } });
  });

  // The label (step 3d-3) is one level below its recipe: «label» after an id, and nothing else.
  it('has the label of a recipe at /recipes/<id>/label, the id written whole and read back whole', () => {
    expect(labelPath('abc')).toBe('/recipes/abc/label');
    expect(parseRecipesPath('/abc/label')).toEqual({ kind: 'label', id: 'abc' });
    expect(parseRecipesPath('/abc/label/')).toEqual({ kind: 'label', id: 'abc' });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(labelPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'label', id });
    }
    expect(resolveRecipesPath('/abc/label')).toEqual({ view: { kind: 'label', id: 'abc' } });
  });

  it('keeps the reserved words and bad ids out of the label address', () => {
    for (const word of ['new', 'allergens', 'settings', 'photo']) {
      expect(parseRecipesPath(`/${word}/label`), word).toEqual({ kind: 'unknown' });
    }
    expect(parseRecipesPath('/%/label')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('//label')).toEqual({ kind: 'recipe', id: 'label' });
    expect(parseRecipesPath('/abc/label/x')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/labels')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/Label')).toEqual({ kind: 'unknown' });
  });

  it('reads «photo» as the photo screen, never as a recipe', () => {
    expect(PHOTO_PATH).toBe('/recipes/photo');
    expect(parseRecipesPath('/photo')).toEqual({ kind: 'photo' });
    expect(parseRecipesPath('/photo/')).toEqual({ kind: 'photo' });
    expect(parseRecipesPath('/photo/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/photo')).toEqual({ view: { kind: 'photo' } });
  });

  it('sends an unknown address back to the list, and draws a known one', () => {
    expect(resolveRecipesPath('/abc/edits')).toEqual({ redirect: '/recipes' });
    expect(resolveRecipesPath('/abc')).toEqual({ view: { kind: 'recipe', id: 'abc' } });
    expect(resolveRecipesPath('')).toEqual({ view: { kind: 'list' } });
  });
});

describe('the label Settings address (step 3d-5)', () => {
  it('is /recipes/settings, and nothing more under it', () => {
    expect(SETTINGS_PATH).toBe('/recipes/settings');
    expect(parseRecipesPath('/settings')).toEqual({ kind: 'settings' });
    expect(parseRecipesPath('/settings/')).toEqual({ kind: 'settings' });
    expect(parseRecipesPath('/settings/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/settings')).toEqual({ view: { kind: 'settings' } });
  });
});

describe('the editor addresses (step 3d-6)', () => {
  it('has a new recipe at /recipes/new, and nothing more under it', () => {
    expect(NEW_PATH).toBe('/recipes/new');
    expect(parseRecipesPath('/new')).toEqual({ kind: 'new' });
    expect(parseRecipesPath('/new/')).toEqual({ kind: 'new' });
    expect(parseRecipesPath('/new/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/new')).toEqual({ view: { kind: 'new' } });
  });

  it('has the editor of a recipe at /recipes/<id>/edit, the id written whole and read back whole', () => {
    expect(editPath('abc')).toBe('/recipes/abc/edit');
    expect(parseRecipesPath('/abc/edit')).toEqual({ kind: 'edit', id: 'abc' });
    expect(parseRecipesPath('/abc/edit/')).toEqual({ kind: 'edit', id: 'abc' });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(editPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'edit', id });
    }
    expect(resolveRecipesPath('/abc/edit')).toEqual({ view: { kind: 'edit', id: 'abc' } });
  });

  it('keeps the reserved words and bad ids out of the editor address', () => {
    for (const word of ['new', 'allergens', 'settings', 'photo']) {
      expect(parseRecipesPath(`/${word}/edit`), word).toEqual({ kind: 'unknown' });
    }
    expect(parseRecipesPath('/%/edit')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/Edit')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/edit/x')).toEqual({ kind: 'unknown' });
  });
});

describe('the mixing steps address (step 3d-8)', () => {
  it('has the steps of a recipe at /recipes/<id>/steps, the id written whole and read back whole', () => {
    expect(stepsPath('abc')).toBe('/recipes/abc/steps');
    expect(parseRecipesPath('/abc/steps')).toEqual({ kind: 'steps', id: 'abc' });
    expect(parseRecipesPath('/abc/steps/')).toEqual({ kind: 'steps', id: 'abc' });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(stepsPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'steps', id });
    }
    expect(resolveRecipesPath('/abc/steps')).toEqual({ view: { kind: 'steps', id: 'abc' } });
  });

  it('keeps the reserved words and bad ids out of the steps address', () => {
    for (const word of ['new', 'allergens', 'settings', 'photo']) {
      expect(parseRecipesPath(`/${word}/steps`), word).toEqual({ kind: 'unknown' });
    }
    expect(parseRecipesPath('/%/steps')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/Steps')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/step')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/steps/x')).toEqual({ kind: 'unknown' });
  });
});

describe('the guided mix address (step 3d-8, slice B)', () => {
  it('has the run of a recipe at /recipes/<id>/mix, the id written whole and read back whole', () => {
    expect(mixPath('abc')).toBe('/recipes/abc/mix');
    expect(parseRecipesPath('/abc/mix')).toEqual({ kind: 'mix', id: 'abc' });
    expect(parseRecipesPath('/abc/mix/')).toEqual({ kind: 'mix', id: 'abc' });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(mixPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'mix', id });
    }
    expect(resolveRecipesPath('/abc/mix')).toEqual({ view: { kind: 'mix', id: 'abc' } });
  });

  it('keeps the reserved words and bad ids out of the mix address', () => {
    for (const word of ['new', 'allergens', 'settings', 'photo']) {
      expect(parseRecipesPath(`/${word}/mix`), word).toEqual({ kind: 'unknown' });
    }
    expect(parseRecipesPath('/%/mix')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/Mix')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/mixes')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/mix/x')).toEqual({ kind: 'unknown' });
  });
});

describe('the recipe’s Food cost sheet addresses (step B1, 29 Nov 2026)', () => {
  it('builds the addresses, ids written whole', () => {
    expect(costPath('abc')).toBe('/recipes/abc/cost');
    expect(costNewPath('abc')).toBe('/recipes/abc/cost/new');
    expect(costCardPath('abc', 'recipe-abc')).toBe('/recipes/abc/cost/recipe-abc');
    expect(costEditPath('abc', 'p1')).toBe('/recipes/abc/cost/p1/edit');
    expect(costHistoryPath('abc', 'p1')).toBe('/recipes/abc/cost/p1/history');
  });

  it('reads each of them back, with encoded ids split before they are decoded', () => {
    expect(parseRecipesPath('/abc/cost')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'sheet', cardId: null } });
    expect(parseRecipesPath('/abc/cost/')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'sheet', cardId: null } });
    expect(parseRecipesPath('/abc/cost/new')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'new' } });
    expect(parseRecipesPath('/abc/cost/p1')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'sheet', cardId: 'p1' } });
    expect(parseRecipesPath('/abc/cost/p1/edit')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'edit', cardId: 'p1' } });
    expect(parseRecipesPath('/abc/cost/p1/history')).toEqual({ kind: 'cost', id: 'abc', screen: { kind: 'history', cardId: 'p1' } });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(costPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'cost', id, screen: { kind: 'sheet', cardId: null } });
      expect(parseRecipesPath(costCardPath('r', id).slice(RECIPES_PATH.length))).toEqual({ kind: 'cost', id: 'r', screen: { kind: 'sheet', cardId: id } });
      expect(parseRecipesPath(costEditPath('r', id).slice(RECIPES_PATH.length))).toEqual({ kind: 'cost', id: 'r', screen: { kind: 'edit', cardId: id } });
      expect(parseRecipesPath(costHistoryPath(id, id).slice(RECIPES_PATH.length))).toEqual({ kind: 'cost', id, screen: { kind: 'history', cardId: id } });
    }
    expect(resolveRecipesPath('/abc/cost/p1')).toEqual({ view: { kind: 'cost', id: 'abc', screen: { kind: 'sheet', cardId: 'p1' } } });
  });

  it('the retired /cost/history redirects to the sheet', () => {
    expect(resolveRecipesPath('/abc/cost/history')).toEqual({ redirect: '/recipes/abc/cost' });
  });

  it('keeps «new» and «history» as reserved card ids, and the reserved recipe words out', () => {
    expect(parseRecipesPath('/abc/cost/new/history')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/history/history')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/new/edit')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/new/x')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/p1/x')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/p1/edit/x')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/p1/history/x')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/cost/%')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/Cost')).toEqual({ kind: 'unknown' });
    for (const word of ['new', 'allergens', 'settings', 'photo', 'haccp', 'ingredients']) {
      expect(parseRecipesPath(`/${word}/cost`), word).toEqual({ kind: 'unknown' });
    }
  });
});

describe('the ingredient book’s address (14 Nov 2026)', () => {
  it('is /recipes/ingredients, a reserved word, with nothing more under it', () => {
    expect(INGREDIENTS_PATH).toBe('/recipes/ingredients');
    expect(parseRecipesPath('/ingredients')).toEqual({ kind: 'ingredients' });
    expect(parseRecipesPath('/ingredients/')).toEqual({ kind: 'ingredients' });
    expect(parseRecipesPath('/ingredients/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/ingredients')).toEqual({ view: { kind: 'ingredients' } });
    // Never a recipe whose id is «ingredients»: not its label, editor, steps, mix or HACCP label either.
    for (const tail of ['label', 'edit', 'steps', 'mix', 'haccp']) expect(parseRecipesPath(`/ingredients/${tail}`), tail).toEqual({ kind: 'unknown' });
  });
});

describe('the HACCP addresses (image labels step 2)', () => {
  it('has the HACCP list at /recipes/haccp, and nothing more under it', () => {
    expect(HACCP_PATH).toBe('/recipes/haccp');
    expect(parseRecipesPath('/haccp')).toEqual({ kind: 'haccp' });
    expect(parseRecipesPath('/haccp/')).toEqual({ kind: 'haccp' });
    expect(parseRecipesPath('/haccp/x')).toEqual({ kind: 'unknown' });
    expect(resolveRecipesPath('/haccp')).toEqual({ view: { kind: 'haccp' } });
  });

  it('has the HACCP label of a recipe at /recipes/<id>/haccp, the id written whole and read back whole', () => {
    expect(haccpPath('abc')).toBe('/recipes/abc/haccp');
    expect(parseRecipesPath('/abc/haccp')).toEqual({ kind: 'haccpLabel', id: 'abc' });
    for (const id of ['a/b c', '100%', 'é', 'x?y#z']) {
      expect(parseRecipesPath(haccpPath(id).slice(RECIPES_PATH.length))).toEqual({ kind: 'haccpLabel', id });
    }
  });

  it('keeps the reserved words and bad ids out of the HACCP label address', () => {
    for (const word of ['new', 'allergens', 'settings', 'photo', 'haccp']) {
      expect(parseRecipesPath(`/${word}/haccp`), word).toEqual({ kind: 'unknown' });
    }
    expect(parseRecipesPath('/%/haccp')).toEqual({ kind: 'unknown' });
    expect(parseRecipesPath('/abc/HACCP')).toEqual({ kind: 'unknown' });
  });
});

// Food cost may not import recipes/, so a Food cost card spells the address of its editor in the sheet itself (shared/recipe-link): the two must agree.
describe('the editor address a Food cost card opens', () => {
  it('is the sheet’s own, for every kind of id', () => {
    for (const [recipe, card] of [['r1', 'recipe-r1'], ['a b', 'x%y'], ['é', 'c-1'], ['r', 'cake-1']] as const) {
      expect(recipeCostEditAddress(recipe, card)).toBe(costEditPath(recipe, card));
    }
  });

  it('and so is the address of its preview, where a lab draft is resumed', () => {
    for (const [recipe, card] of [['r1', 'recipe-r1'], ['a b', 'x%y'], ['é', 'c-1'], ['r', 'cake-1']] as const) {
      expect(recipeCostCardAddress(recipe, card)).toBe(costCardPath(recipe, card));
    }
  });
});
