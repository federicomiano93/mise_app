import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { entriesBehind, madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step B1 review fixes (29 Nov 2026): what the new card does (gives way, fixed id taken, first save), how a delete and a Close reach the recipe,
// what outlives the sheet (messages, the listeners), the focus on a card switch, and the leave guards of the editor inside the sheet.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const FOCACCIA = recipe('r1', { name: 'Focaccia' });
const PIZZA = recipe('r2', { name: 'Pizza' });
const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });
const ROLL = product('hand-made-2', { name: 'Roll', components: madeWith('r1'), sellingPrice: 2.4 });

function open(path: string, products: ReturnType<typeof product>[], options: Parameters<typeof renderRecipes>[1] = {}, before: (food: ReturnType<typeof editorSource>) => void = () => undefined) {
  const food = editorSource(products, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  before(food);
  const view = renderRecipes(path, { source: sourceWith([FOCACCIA, PIZZA]), data: { foodcost: () => food }, ...options });
  return { ...view, food };
}
const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;
const sheet = () => screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
const FROM = (path: string) => ['/recipes/r1', { pathname: path, state: FROM_RECIPE }];
const PRICE = 'Selling price, including VAT (£)';
const DRAFT = (path: string) => ['/recipes/r1', { pathname: path, state: { ...FROM_RECIPE, costDraft: true } }];

// A phone that has been here before: its copy says «no cards», the server has not answered yet (held). The new card waits for a list to exist.
const WITH_COPY = () => { window.localStorage.setItem('foodcost-products', '[]'); };

describe('the new card gives way (Step A’s rule), as «Create card» made it', () => {
  it('⚠️ untouched, it is replaced by the preview of a card the server reveals', async () => {
    WITH_COPY();
    const { food, router } = open('/recipes/r1', [], { entries: DRAFT('/recipes/r1/cost/new') });
    food.hold();
    const dialog = await sheet();
    await within(dialog).findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    food.products.set('hand-made-1', LOAF);
    await act(async () => { food.release(); });
    expect(await within(dialog).findByRole('heading', { level: 2, name: 'Loaf' }, LOAD)).toBeInTheDocument();
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost'); });
    // The recipe is the one entry behind it: the draft's entry was replaced, not pushed over.
    expect(await entriesBehind(router)).toBe(1);
  });

  it('⚠️ once something is typed it never gives way', async () => {
    WITH_COPY();
    const { user, food } = open('/recipes/r1', [], { entries: DRAFT('/recipes/r1/cost/new') });
    food.hold();
    const dialog = await sheet();
    await within(dialog).findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.type(within(dialog).getByRole('textbox', { name: PRICE }), '5');
    food.products.set('hand-made-1', LOAF);
    await act(async () => { food.release(); });
    await act(async () => { await Promise.resolve(); });
    expect(within(dialog).getByRole('heading', { level: 2, name: 'New product' })).toBeInTheDocument();
  });

  it('«+ New card» (an extra card on purpose) never gives way', async () => {
    WITH_COPY();
    const { food } = open('/recipes/r1', [], { entries: FROM('/recipes/r1/cost/new') });
    food.hold();
    const dialog = await sheet();
    await within(dialog).findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    food.products.set('hand-made-1', LOAF);
    await act(async () => { food.release(); });
    await act(async () => { await Promise.resolve(); });
    expect(within(dialog).getByRole('heading', { level: 2, name: 'New product' })).toBeInTheDocument();
  });

  it('⚠️ the fixed id found taken on the server shows that card and says so; nothing is written over it', async () => {
    const { user, food, router } = open('/recipes/r1', [], { entries: DRAFT('/recipes/r1/cost/new') });
    const dialog = await sheet();
    await within(dialog).findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    // Another phone made `recipe-r1` a moment ago: the server has it, this phone's list does not yet.
    food.products.set('recipe-r1', product('recipe-r1', { name: 'Theirs', components: madeWith('r1') }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This recipe already has its card', undefined, LOAD)).toBeInTheDocument();
    await act(async () => { food.push(); });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/recipe-r1'); });
    expect(food.saved.some(write => write.kind === 'create')).toBe(false);
    expect(await within(dialog).findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD)).toBeInTheDocument();
  });
});

describe('the first save of a new card', () => {
  it('writes products/recipe-<id> named after the recipe, and Close is one step to the recipe', async () => {
    const { user, food, router } = open('/recipes/r1', [], { entries: DRAFT('/recipes/r1/cost/new') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'create' && write.id === 'recipe-r1')).toBe(true); });
    expect(food.saved.find(write => write.kind === 'product')?.data).toMatchObject({ name: 'Focaccia' });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/recipe-r1'); });
    await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(await entriesBehind(router)).toBe(0);
  });

  it('⚠️ made with «+ New card» over a preview, it leaves no second preview behind: Close reaches the recipe in one step', async () => {
    const { user, food, router } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: '+ New card' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/new'); }, LOAD);
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'product')).toBe(true); });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/recipe-r1'); });
    await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(await entriesBehind(router)).toBe(0);
  });

  it('the fixed id is held by a card that no longer uses the recipe: the new card gets another id and nothing is overwritten', async () => {
    const { user, food } = open('/recipes/r1', [product('recipe-r1', { name: 'Old', components: [] })], { entries: FROM('/recipes/r1/cost/new') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'product')).toBe(true); });
    expect(food.saved.some(write => write.id === 'recipe-r1')).toBe(false);
  });

  it('⚠️ offline (the server cannot be asked) the first save is refused and the form stays as typed', async () => {
    const { user, food } = open('/recipes/r1', [], { entries: DRAFT('/recipes/r1/cost/new') });
    food.refuse.create = true;
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/1 product was not created/, undefined, LOAD)).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { level: 2, name: 'New product' })).toBeInTheDocument();
    expect(food.saved).toEqual([]);
  });

  it('a cake’s own card is not counted: the recipe has no card yet', async () => {
    open('/recipes/r1', [product('cake-c1', { name: 'Sacher', components: madeWith('r1') })]);
    expect(await screen.findByRole('button', { name: 'Create card' }, LOAD)).toBeInTheDocument();
  });
});

describe('a delete from the editor', () => {
  it('⚠️ closes the whole sheet to the recipe, by the common path (card → sheet → Edit → Delete): no empty sheet, no next card', async () => {
    const { user, router } = open('/recipes/r1', [LOAF, ROLL], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Edit' }, LOAD));
    await waitFor(() => { expect(where(router)).toMatch(/\/edit$/); });
    await user.click(await within(dialog).findByRole('button', { name: 'Delete product' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Delete' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    expect(await entriesBehind(router)).toBe(0);
  });
});

describe('the leave guards of the editor inside the sheet', () => {
  const edit = async () => {
    const view = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    await view.user.click(await within(dialog).findByRole('button', { name: 'Edit' }, LOAD));
    await view.user.type(await within(dialog).findByRole('textbox', { name: PRICE }, LOAD), '9');
    return { ...view, dialog };
  };

  it('⚠️ Back with typing asks «Discard changes?»; Discard leaves for the preview', async () => {
    const { user, router, dialog } = await edit();
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Discard changes?' }, LOAD);
    await user.click(within(ask).getByRole('button', { name: 'Discard' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost'); });
  });

  it('⚠️ the browser’s Back asks too, and Cancel stays', async () => {
    const { user, router } = await edit();
    await act(async () => { void router.navigate(-1); });
    const ask = await screen.findByRole('alertdialog', { name: 'Discard changes?' }, LOAD);
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit');
  });

  it('the recipes list under the sheet cannot be reached while a card is edited', async () => {
    await edit();
    expect(screen.queryByRole('button', { name: /Pizza/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Pizza/, hidden: true }).length).toBeGreaterThan(0);
  });
});

describe('reading the editor’s address before the form may open', () => {
  it('the pencil switches in place — no second entry for the same address', async () => {
    const { user, food, router } = open('/recipes/r1/cost/hand-made-1/edit', [LOAF], {}, held => { held.holdRecipes([costRecipe('r1', { name: 'Focaccia' })]); });
    const dialog = await sheet();
    const pencil = await within(dialog).findByRole('button', { name: 'Edit' }, LOAD);
    await act(async () => { food.releaseRecipes(); });
    await user.click(pencil);
    expect(await within(dialog).findByRole('button', { name: 'Save' }, LOAD)).toBeInTheDocument();
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit');
    expect(router.state.historyAction).not.toBe('PUSH');
  });
});

describe('what outlives the sheet', () => {
  it('⚠️ a refusal that comes AFTER Close is still said', async () => {
    const { user, food, router } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    let refuse: (reason: unknown) => void = () => undefined;
    vi.mocked(food.saveProduct).mockImplementation(() => new Promise<void>((_resolve, reject) => { refuse = reject; }));
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Edit' }, LOAD));
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    await act(async () => { refuse(Object.assign(new Error('refused'), { code: 'permission-denied' })); });
    expect(await screen.findByText(/Couldn’t save “Loaf”/, undefined, LOAD)).toBeInTheDocument();
  });

  it('the products stream is stopped when the Ricettario is left, not before', async () => {
    const { user, food, router } = open('/recipes/r1', [LOAF]);
    const stopped = vi.fn();
    const original = vi.mocked(food.watchProducts).getMockImplementation()!;
    vi.mocked(food.watchProducts).mockImplementation((onChange, onError) => { const stop = original(onChange, onError); return () => { stopped(); stop(); }; });
    await user.click(await screen.findByRole('button', { name: /Open$/ }, LOAD));
    await user.click(await within(await sheet()).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(stopped).not.toHaveBeenCalled();
    await act(async () => { await router.navigate('/orders'); });
    await waitFor(() => { expect(stopped).toHaveBeenCalledTimes(1); });
  });

  it('an employee never starts the labour-rate listener (settings are for whoever runs the place)', async () => {
    const { food } = open('/recipes/r1', [LOAF], { session: { role: 'staff', canManage: false, isOwner: false, location: { staffShownCards: { foodcost: true } } } });
    await waitFor(() => { expect(food.watchProducts).toHaveBeenCalled(); }, LOAD);
    expect(food.watchSettings).not.toHaveBeenCalled();
  });
});

describe('the sheet’s focus and scroll', () => {
  it('⚠️ switching cards keeps the focus on the chip that was pressed', async () => {
    const { user } = open('/recipes/r1', [LOAF, ROLL], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    const nav = await within(dialog).findByRole('navigation', { name: 'Cards:' }, LOAD);
    await user.click(within(nav).getByRole('button', { name: 'Roll' }));
    await within(dialog).findByRole('heading', { level: 2, name: 'Roll' }, LOAD);
    await waitFor(() => { expect(within(dialog).getByRole('button', { name: 'Roll' })).toHaveFocus(); });
  });

  it('each screen of the sheet starts at the top', async () => {
    const { user } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    const edit = await within(dialog).findByRole('button', { name: 'Edit' }, LOAD);
    const scrolled: HTMLElement[] = [];
    for (let node: HTMLElement | null = dialog; node !== null && node !== document.body; node = node.parentElement) {
      Object.defineProperty(node, 'scrollTop', { value: 300, writable: true, configurable: true });
      scrolled.push(node);
    }
    await user.click(edit);
    await within(dialog).findByRole('button', { name: 'Save' }, LOAD);
    expect(scrolled.every(node => node.scrollTop === 0)).toBe(true);
  });
});

describe('«Create card» is not offered before the server has answered', () => {
  it('⚠️ a copy that says «no cards» shows no «Create card» while the server is silent, so a card that exists is never offered a second one', async () => {
    // A phone that has been here before: its copy says «no cards», the server has not answered yet.
    window.localStorage.setItem('foodcost-products', '[]');
    const { food, router } = open('/recipes/r1', [], {}, held => { held.hold(); });
    await screen.findByRole('heading', { level: 3, name: 'Food cost' }, LOAD);
    await act(async () => { await new Promise(resolve => { setTimeout(resolve, 150); }); });
    expect(screen.queryByRole('button', { name: 'Create card' })).not.toBeInTheDocument();
    expect(screen.queryByText('No card yet')).not.toBeInTheDocument();
    food.products.set('hand-made-1', LOAF);
    await act(async () => { food.release(); });
    await screen.findByRole('button', { name: /Open$/ }, LOAD);
    food.products.delete('hand-made-1');
    await act(async () => { food.push(); });
    await screen.findByRole('button', { name: 'Create card' }, LOAD);
    await act(async () => { await new Promise(resolve => { setTimeout(resolve, 50); }); });
    expect(where(router)).toBe('/recipes/r1');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
