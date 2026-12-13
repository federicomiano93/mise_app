import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { overrideBasisOf } from '@mise/shared/label-override';
import { composeIngredientLine } from '@mise/shared/label-pack-text';
import { buildLabel } from '@mise/shared/recipe-label-model';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';
import { closePrintHost } from './printHost';
import css from './LabelOverrideDialog.module.css?raw';

// The hand-written ingredients line as one row per ingredient (13 Dec 2026): the dialog «Edit by hand» opens. The model of the rows is
// label-override-rows.spec.ts; what is saved and asked on the way out is RecipesSection.printAnyway.spec.tsx. jsdom lays nothing out and has
// no drag, so what is driven here is the keyboard and the pointer's clicks; the drag itself is for the tablet.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  act(() => { closePrintHost(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const STAMP = '2026-01-01';
const NUTRITION = { kj: 1000, kcal: 240, fat: 2, saturates: 1, carbs: 50, sugars: 3, protein: 8, salt: 0.5 };
const declared = (id: string, name: string, allergens: string[], pack: string): StoredDoc =>
  ({ id, name, allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION, packIngredients: pack });
const INGREDIENTS = [declared('flour', 'Flour', ['gluten-wheat'], 'farina di grano'), declared('milk', 'Milk', ['milk'], 'latte'), declared('salt', 'Salt', [], 'sale')];
const row = (label: string, refId: string, grams: number) => ({ label, grams, unit: 'g', refId });
const COMPLETE = (extra: Record<string, unknown> = {}): StoredDoc =>
  ({ id: 'bread', name: 'Bread', ingredients: [row('Flour', 'flour', 500), row('Milk', 'milk', 300), row('Salt', 'salt', 10)], ...extra });
const AUTO = () => {
  const tables = { ingredients: new Map(INGREDIENTS.map(doc => [doc.id, doc])), recipes: new Map() };
  const label = buildLabel(COMPLETE(), tables);
  return label.ok ? composeIngredientLine(label, tables).line : '';
};
const STORED = (text: string) => COMPLETE({ labelIngredientsOverride: text, labelIngredientsBasis: overrideBasisOf(AUTO()) });
const MANAGER = { role: 'manager', canManage: true, isOwner: false } as const;

async function openEditor(recipe: StoredDoc, lang: 'en' | 'it' = 'en') {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 400);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => 100);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 287);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 192);
  const source = fakeRecipesSource({ recipes: [recipe], ingredients: INGREDIENTS });
  const view = renderRecipes(`/recipes/${recipe.id}/label`, { source, lang, session: { location: { country: 'IT' }, language: lang, ...MANAGER } });
  await screen.findByRole('group', { name: /^(What the label shows|Cosa mostra l’etichetta)$/ }, LOAD);
  await view.user.click(await within(screen.getByRole('main')).findByRole('button', { name: lang === 'en' ? 'Edit by hand' : 'Modifica a mano' }));
  return { ...view, source };
}

const TITLE = { en: 'Ingredients on the label', it: 'Ingredienti dell’etichetta' } as const;
const editor = (lang: 'en' | 'it' = 'en') => within(screen.getByRole('dialog', { name: TITLE[lang] }));
const boxes = () => within(screen.getByRole('dialog')).getAllByRole('textbox') as HTMLTextAreaElement[];
const values = () => boxes().map(box => box.value);
const preview = () => screen.getByRole('region', { name: /^(On the label|Sull’etichetta)$/ });
const line = () => preview().querySelector('p')!.textContent;
const grip = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name: `Move «${name}»` });

describe('the rows', () => {
  it('a stored line opens as one row per ingredient, a comma inside brackets or a decimal staying in its row', async () => {
    await openEditor(STORED('Farina di GRANO, crema (LATTE, sale), zucchero 1,5%'));
    expect(values()).toEqual(['Farina di GRANO', 'crema (LATTE, sale)', 'zucchero 1,5%']);
  });

  it('every row has its name, its dots and its ×, each one named after the ingredient', async () => {
    await openEditor(COMPLETE());
    expect(boxes().map(box => box.getAttribute('aria-label'))).toEqual(['Ingredient 1', 'Ingredient 2', 'Ingredient 3']);
    expect(editor().getByRole('button', { name: 'Move «LATTE»' })).toBeInTheDocument();
    expect(editor().getByRole('button', { name: 'Remove «LATTE»' })).toBeInTheDocument();
  });

  it('the box is as tall as its text: its height is set from the content, and typing sets it again', async () => {
    const { user } = await openEditor(COMPLETE());
    expect(boxes()[0]!.style.height).toMatch(/px$/);
    boxes()[0]!.style.height = '1px';
    await user.type(boxes()[0]!, 'x');
    expect(boxes()[0]!.style.height).not.toBe('1px');
  });

  it('typing is the box’s own: the arrows, Home, End and Space move the caret and type, and move no row', async () => {
    const { user } = await openEditor(COMPLETE());
    const box = boxes()[2]!;
    await user.clear(box);
    await user.type(box, 'ab{ArrowLeft}c d{Home}x{End}y{ArrowUp}{ArrowDown}');
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'xac dby']);
  });

  it('Enter in a box adds no line break: it goes to the next row, and after the last one it adds a row', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(boxes()[0]!);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(boxes()[1]);
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale']);
    await user.click(boxes()[2]!);
    await user.keyboard('{Enter}');
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale', '']);
    await waitFor(() => { expect(document.activeElement).toBe(boxes()[3]); });
    // On an empty last row Enter adds nothing more.
    await user.keyboard('{Enter}');
    expect(boxes()).toHaveLength(4);
  });

  it('a paste with line breaks makes one row per line, in place, with the focus on the last', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(boxes()[1]!);
    await user.clear(boxes()[1]!);
    await user.paste('burro\nzucchero\r\n\nuova');
    expect(values()).toEqual(['Farina di GRANO', 'burro', 'zucchero', 'uova', 'sale']);
    await waitFor(() => { expect(document.activeElement).toBe(boxes()[3]); });
  });

  it('a focus asked for from script on a box, the first into the list, stays on that box', async () => {
    await openEditor(COMPLETE());
    act(() => { boxes()[1]!.focus(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
    expect(document.activeElement).toBe(boxes()[1]);
  });

  it('a bracket never closed is told beside the preview, and does not block Save', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.type(boxes()[2]!, ' (latte');
    expect(await editor().findByText('A bracket is missing in «sale (latte»')).toBeInTheDocument();
    expect(editor().getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('«+ Add ingredient» adds an empty row at the end and puts the focus in it', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(editor().getByRole('button', { name: '+ Add ingredient' }));
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale', '']);
    await waitFor(() => { expect(document.activeElement).toBe(boxes()[3]); });
  });

  it('an empty row is never printed, and is no change by itself', async () => {
    const { user, source } = await openEditor(COMPLETE());
    await user.click(editor().getByRole('button', { name: '+ Add ingredient' }));
    await user.click(editor().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Edit by hand' }));
    await user.click(editor().getByRole('button', { name: '+ Add ingredient' }));
    await user.type(boxes()[0]!, ' tipo 0');
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save' }));
    expect(source.recipeWrites.at(-1)).toEqual({
      id: 'bread', data: { labelIngredientsOverride: 'Farina di GRANO tipo 0, LATTE, sale', labelIngredientsBasis: overrideBasisOf(AUTO()) },
    });
  });
});

describe('removing a row', () => {
  it('takes it out, says so with «Undo», and Undo puts it back where it was', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(editor().getByRole('button', { name: 'Remove «LATTE»' }));
    expect(values()).toEqual(['Farina di GRANO', 'sale']);
    expect(line()).toBe('Farina di GRANO, sale');
    expect(editor().getByText('Removed «LATTE»')).toBeInTheDocument();
    await user.click(editor().getByRole('button', { name: 'Put back «LATTE»' }));
    expect(values()).toEqual(['Farina di GRANO', 'LATTE', 'sale']);
    expect(editor().queryByText('Removed «LATTE»')).not.toBeInTheDocument();
  });

  it('the line goes away at the next edit, a move or an addition', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(editor().getByRole('button', { name: 'Remove «LATTE»' }));
    await user.type(boxes()[0]!, 'x');
    expect(editor().queryByText('Removed «LATTE»')).not.toBeInTheDocument();
    await user.click(editor().getByRole('button', { name: 'Remove «sale»' }));
    await user.click(editor().getByRole('button', { name: '+ Add ingredient' }));
    expect(editor().queryByText('Removed «sale»')).not.toBeInTheDocument();
  });

  it('a second removal replaces the first line, and the line is a polite live region that was there before', async () => {
    const { user } = await openEditor(COMPLETE());
    const regions = within(screen.getByRole('dialog')).getAllByRole('status');
    expect(regions.length).toBeGreaterThan(0);
    await user.click(editor().getByRole('button', { name: 'Remove «LATTE»' }));
    await user.click(editor().getByRole('button', { name: 'Remove «sale»' }));
    expect(editor().getByText('Removed «sale»')).toBeInTheDocument();
    expect(editor().queryByText('Removed «LATTE»')).not.toBeInTheDocument();
    expect(regions.some(region => region.textContent?.includes('Removed «sale»'))).toBe(true);
  });

  it('the focus goes to the × of the row that took its place, never to a box, and after Undo to the dots of the returned row', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.click(editor().getByRole('button', { name: 'Remove «LATTE»' }));
    await waitFor(() => { expect(document.activeElement).toBe(editor().getByRole('button', { name: 'Remove «sale»' })); });
    await user.click(editor().getByRole('button', { name: 'Put back «LATTE»' }));
    await waitFor(() => { expect(document.activeElement).toBe(grip('LATTE')); });
  });

  it('a long name is cut to one line, and the button is on the same row', async () => {
    const { user } = await openEditor(STORED('Farina di GRANO, crema pasticcera con tanto latte e burro e uova, sale'));
    await user.click(editor().getByRole('button', { name: /^Remove «crema/ }));
    const line = editor().getByText(/^Removed «crema/);
    expect(line.parentElement).toContainElement(editor().getByRole('button', { name: /^Put back/ }));
  });
});

describe('moving a row with the keyboard', () => {
  it('ArrowDown and ArrowUp on the dots move the row one place and keep the focus on them, and the move is announced', async () => {
    const { user } = await openEditor(COMPLETE());
    grip('LATTE').focus();
    await user.keyboard('{ArrowDown}');
    expect(values()).toEqual(['Farina di GRANO', 'sale', 'LATTE']);
    await waitFor(() => { expect(document.activeElement).toBe(grip('LATTE')); });
    expect(within(screen.getByRole('dialog')).getByText('Moved «LATTE» to place 3 of 3')).toBeInTheDocument();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(values()).toEqual(['LATTE', 'Farina di GRANO', 'sale']);
    expect(document.activeElement).toBe(grip('LATTE'));
    // The first row has nowhere to go up to.
    await user.keyboard('{ArrowUp}');
    expect(values()).toEqual(['LATTE', 'Farina di GRANO', 'sale']);
    expect(line()).toBe('LATTE, farina di GRANO, sale');
  });

  it('Tab walks the dots, the box and the × of every row, then on to the next row', async () => {
    const { user } = await openEditor(COMPLETE());
    grip('Farina di GRANO').focus();
    await user.tab();
    expect(document.activeElement).toBe(boxes()[0]);
    await user.tab();
    expect(document.activeElement).toBe(editor().getByRole('button', { name: 'Remove «Farina di GRANO»' }));
    await user.tab();
    expect(document.activeElement).toBe(grip('LATTE'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(editor().getByRole('button', { name: 'Remove «Farina di GRANO»' }));
  });
});

describe('what is on the label', () => {
  it('shows the composed line with the allergen words in capitals bold, as the label does', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.type(boxes()[2]!, ' q.b.,');
    const bold = [...preview().querySelectorAll('span')].filter(node => node.className !== '').map(node => node.textContent);
    expect(bold).toEqual(['GRANO', 'LATTE']);
    expect(line()).toBe('Farina di GRANO, LATTE, sale q.b');
  });

  it('the allergen check is the label’s own: a small-letter allergen is an error, in the same words, live', async () => {
    const { user } = await openEditor(COMPLETE());
    await user.clear(boxes()[1]!);
    await user.type(boxes()[1]!, 'latte');
    expect(await editor().findByText(/“latte” is an allergen written in small letters/)).toBeInTheDocument();
    await user.clear(boxes()[1]!);
    await user.type(boxes()[1]!, 'LATTE');
    await waitFor(() => { expect(editor().queryByText(/small letters/)).not.toBeInTheDocument(); });
    expect(editor().getByText('Nothing found in the text.')).toBeInTheDocument();
  });

  it('«Contains» and «May contain» are not edited here', async () => {
    await openEditor(COMPLETE());
    expect(within(screen.getByRole('dialog')).queryByText(/^Contiene/)).not.toBeInTheDocument();
  });
});

describe('a line too long', () => {
  it('blocks Save with how many characters to take off, and never cuts the text', async () => {
    const { user, source } = await openEditor(COMPLETE());
    fireEvent.change(boxes()[0]!, { target: { value: 'a'.repeat(2001) } });
    expect(await editor().findByText('The line is too long: remove 14 characters.')).toBeInTheDocument();
    const save = editor().getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(boxes()[0]!.value).toHaveLength(2001);
    await user.click(save);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(source.recipeWrites.filter(write => write.data !== undefined)).toEqual([]);
    fireEvent.change(boxes()[0]!, { target: { value: 'a'.repeat(1800) } });
    await waitFor(() => { expect(editor().getByRole('button', { name: 'Save' })).toBeEnabled(); });
    expect(editor().queryByText(/too long/)).not.toBeInTheDocument();
  });
});

describe('a line stored by hand that the rows would write differently', () => {
  const ODD = 'Farina di GRANO;  LATTE';

  it('opened and cancelled, it changes nothing and asks nothing', async () => {
    const { user, source } = await openEditor(STORED(ODD));
    expect(values()).toEqual(['Farina di GRANO', 'LATTE']);
    await user.click(editor().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(source.recipeWrites.filter(write => write.data !== undefined)).toEqual([]);
  });

  it('opened and saved without a change, it is stored as it was, not as the rows compose it', async () => {
    const { user, source } = await openEditor(STORED(ODD));
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save' }));
    expect(source.recipeWrites.at(-1)).toEqual({ id: 'bread', data: { labelIngredientsOverride: ODD, labelIngredientsBasis: overrideBasisOf(AUTO()) } });
  });
});

describe('in Italian', () => {
  it('the dialog, the rows and the line after a removal say it in Italian', async () => {
    const { user } = await openEditor(COMPLETE(), 'it');
    expect(editor('it').getByRole('heading', { name: 'Ingredienti dell’etichetta' })).toBeInTheDocument();
    expect(boxes().map(box => box.getAttribute('aria-label'))).toEqual(['Ingrediente 1', 'Ingrediente 2', 'Ingrediente 3']);
    expect(editor('it').getByRole('button', { name: 'Sposta «LATTE»' })).toBeInTheDocument();
    await user.click(editor('it').getByRole('button', { name: 'Togli «LATTE»' }));
    expect(editor('it').getByText('Tolto «LATTE»')).toBeInTheDocument();
    expect(editor('it').getByRole('button', { name: 'Rimetti «LATTE»' })).toBeInTheDocument();
    expect(editor('it').getByRole('button', { name: '+ Aggiungi ingrediente' })).toBeInTheDocument();
    expect(line()).toBe('Farina di GRANO, sale');
    expect(editor('it').getByRole('button', { name: 'Salva' })).toBeInTheDocument();
  });
});

describe('the line as one text, whatever the rows', () => {
  it('a stored line untouched is held against the recipe as it is: no error it would not have outside the dialog', async () => {
    await openEditor(STORED('Malto; farina di ORZO'));
    expect(line()).toBe('Malto; farina di ORZO');
    expect(editor().queryByText(/malt contain barley/)).not.toBeInTheDocument();
  });

  it('a line longer than the bound is previewed and checked whole: the end is not cut', async () => {
    await openEditor(COMPLETE());
    fireEvent.change(boxes()[0]!, { target: { value: 'a'.repeat(2005) } });
    await waitFor(() => { expect(line()!.endsWith(', LATTE, sale')).toBe(true); });
    expect(line()!.length).toBeGreaterThan(2000);
  });

  it('a row keeps its final stop as it was; a row moved to the middle keeps its «q.b.»', async () => {
    const { user } = await openEditor(STORED('Aromi nat., vit. C., sale q.b'));
    expect(values()).toEqual(['Aromi nat.', 'vit. C.', 'sale q.b.']);
    grip('sale q.b.').focus();
    await user.keyboard('{ArrowUp}');
    expect(line()).toBe('Aromi nat., sale q.b., vit. C');
  });

  it('the row that was first is lowered when it is not any more, and moving it back gives the line back', async () => {
    const { user } = await openEditor(COMPLETE());
    grip('Farina di GRANO').focus();
    await user.keyboard('{ArrowDown}');
    expect(line()).toBe('LATTE, farina di GRANO, sale');
    await user.keyboard('{ArrowUp}');
    expect(line()).toBe('Farina di GRANO, LATTE, sale');
  });
});

describe('the recipe changes while the dialog is open', () => {
  const without = (source: Awaited<ReturnType<typeof openEditor>>['source']) => {
    act(() => {
      source.recipes.set('bread', { ...COMPLETE(), ingredients: [row('Flour', 'flour', 500), row('Salt', 'salt', 10)] });
      source.push();
    });
  };

  it('says so at the top, in a region that was there before', async () => {
    const { source } = await openEditor(COMPLETE());
    const dialog = screen.getByRole('dialog');
    const regions = within(dialog).getAllByRole('status');
    expect(editor().queryByText('The recipe changed while you were editing')).not.toBeInTheDocument();
    without(source);
    expect(await editor().findByText('The recipe changed while you were editing')).toBeInTheDocument();
    expect(regions.some(region => region.textContent === 'The recipe changed while you were editing')).toBe(true);
  });

  it('nothing touched and nothing stored: Save writes nothing', async () => {
    const { user, source } = await openEditor(COMPLETE());
    without(source);
    await editor().findByText('The recipe changed while you were editing');
    await user.click(editor().getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(source.recipeWrites.filter(write => write.data !== undefined)).toEqual([]);
  });

  it('a save stores the fingerprint of the line the editor opened with, so the stale panel fires by itself', async () => {
    const { user, source } = await openEditor(COMPLETE());
    await user.type(boxes()[2]!, ' fino');
    without(source);
    await editor().findByText('The recipe changed while you were editing');
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save' }));
    expect(source.recipeWrites.at(-1)!.data).toEqual({ labelIngredientsOverride: 'Farina di GRANO, LATTE, sale fino', labelIngredientsBasis: overrideBasisOf(AUTO()) });
    expect(await within(screen.getByRole('main')).findByText('The recipe changed after your edit')).toBeInTheDocument();
  });
});

describe('a refused save', () => {
  it('gives back what was typed even when the rows were moved and the line reopened untouched meanwhile', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user, source } = await openEditor(COMPLETE());
    grip('LATTE').focus();
    await user.keyboard('{ArrowUp}');
    expect(values()).toEqual(['LATTE', 'Farina di GRANO', 'sale']);
    const release = source.holdRecipeWrites();
    source.refuseRecipeWrites.save = true;
    await user.click(editor().getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Save' }));
    await user.click(await within(screen.getByRole('main')).findByRole('button', { name: 'Edit by hand' }));
    release();
    await waitFor(() => { expect(values()).toEqual(['LATTE', 'Farina di GRANO', 'sale']); });
    expect(within(screen.getByRole('dialog')).queryByText('Edited by hand')).not.toBeInTheDocument();
  });
});

describe('the stylesheet', () => {
  it('no live region of the dialog is ever display: none when empty', () => {
    const rules = [...css.matchAll(/([^{}]*:empty[^{}]*)\{([^}]*)\}/gu)];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule[2]).not.toMatch(/display:\s*none/u);
  });
});
