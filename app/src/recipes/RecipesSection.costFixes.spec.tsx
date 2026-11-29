import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step A, review fixes (28 Nov 2026): a card at a fixed id is created on the server's word; the focus after Back; the history's own address;
// the first-save mark taken off the entry; the listeners.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });
const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;

function open(products: ReturnType<typeof product>[], options: Parameters<typeof renderRecipes>[1] = {}, path = '/recipes/r1/cost') {
  const food = editorSource(products, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderRecipes(path, {
    source: sourceWith([recipe('r1', { name: 'Focaccia' })]),
    data: { foodcost: () => food },
    entries: ['/recipes/r1', { pathname: path, state: FROM_RECIPE }],
    ...options,
  });
  return { ...view, food };
}

const back = () => screen.getAllByRole('button', { name: 'Back' }).at(-1)!;
const saveForm = async (user: ReturnType<typeof open>['user']) => {
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
};

describe('⚠️ the hub’s first Save is made on the server’s word', () => {
  it('a card another phone made at recipe-<id> meanwhile is NOT overwritten: nothing is written, that card is shown, and it is said', async () => {
    const { user, food } = open([]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.selectOptions(screen.getByLabelText('How it is sold'), 'piece');
    // The other phone's card is on the server but not (yet) in this phone's copy: no push.
    const theirs = product('recipe-r1', { name: 'Remote', components: madeWith('r1'), sellingPrice: 9 });
    food.products.set(theirs.id, theirs);
    await saveForm(user);
    expect(await screen.findByText('This recipe already has its card', undefined, LOAD)).toBeInTheDocument();
    expect(food.saved.filter(write => write.kind === 'product' || write.kind === 'create')).toEqual([]);
    expect(food.products.get('recipe-r1')).toBe(theirs);
    // The stream brings the card in: it is the one shown, as it is stored.
    await act(async () => { food.push(); });
    await screen.findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD);
    expect(food.products.get('recipe-r1')).toBe(theirs);
  });

  it('offline, it is refused: the form stays as typed and nothing is written', async () => {
    const { user, food } = open([]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.selectOptions(screen.getByLabelText('How it is sold'), 'piece');
    food.refuse.create = true;
    await saveForm(user);
    expect(await screen.findByText(/was not created: this needs an internet connection/, undefined, LOAD)).toBeInTheDocument();
    expect(screen.getByLabelText('How it is sold')).toHaveValue('piece');
    expect(food.saved).toEqual([]);
    // Back online, the same Save works.
    food.refuse.create = false;
    await saveForm(user);
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'create' && write.id === 'recipe-r1')).toBe(true); });
  });

  it('a card at recipe-<id> that no longer uses the recipe is left alone: the draft saves under another id', async () => {
    const stale = product('recipe-r1', { name: 'Stale', components: [] });
    const { user, food } = open([stale]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await saveForm(user);
    await waitFor(() => { expect(food.saved.find(write => write.kind === 'product')?.id).toMatch(/^fake-/); });
    expect(food.saved.some(write => write.kind === 'create')).toBe(false);
    expect(food.products.get('recipe-r1')).toBe(stale);
  });
});

describe('the focus after Back', () => {
  it('from a card’s history to the card: on the card’s title', async () => {
    const { user } = open([LOAF, product('b-hand', { name: 'Big', components: madeWith('r1') })]);
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    await user.click(within(screen.getByRole('region', { name: 'Cards with this recipe' })).getByRole('button', { name: /^Loaf/ }));
    await user.click(await screen.findByRole('button', { name: /history/i }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Margin history' }, LOAD);
    await user.click(back());
    const title = await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await waitFor(() => { expect(title).toHaveFocus(); });
  });

  it('from the history of the card the hub shows directly: on the card’s title', async () => {
    const { user } = open([LOAF]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(await screen.findByRole('button', { name: /history/i }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Margin history' }, LOAD);
    await user.click(back());
    const title = await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await waitFor(() => { expect(title).toHaveFocus(); });
  });

  it('from «New product with this recipe» to the one card at the hub: on that button', async () => {
    const { user, router } = open([LOAF]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'New product with this recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.click(back());
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost');
    await waitFor(() => { expect(screen.getByRole('button', { name: 'New product with this recipe' })).toHaveFocus(); });
  });
});

describe('the history has its card’s own address', () => {
  it('opened from the card shown at the hub it is /cost/<cardId>/history, whatever the hub shows later', async () => {
    const { user, router, food } = open([LOAF]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(await screen.findByRole('button', { name: /history/i }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Margin history' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/history');
    // A second card appears meanwhile: the history is still that card's.
    await act(async () => { food.products.set('b', product('b', { name: 'Big', components: madeWith('r1') })); food.push(); });
    expect(screen.getByRole('heading', { level: 2, name: 'Margin history' })).toBeInTheDocument();
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/history');
  });

  it('/cost/history typed by hand goes to the history of the one card, or to the hub when there is not exactly one', async () => {
    const one = open([LOAF], { entries: ['/recipes/r1/cost/history'] }, '/recipes/r1/cost/history');
    await waitFor(() => { expect(where(one.router)).toBe('/recipes/r1/cost/hand-made-1/history'); }, LOAD);
  });

  it('/cost/history with two cards goes to the hub', async () => {
    const two = open([LOAF, product('b', { name: 'Big', components: madeWith('r1') })], { entries: ['/recipes/r1/cost/history'] }, '/recipes/r1/cost/history');
    await waitFor(() => { expect(where(two.router)).toBe('/recipes/r1/cost'); }, LOAD);
  });
});

describe('the first-save mark', () => {
  it('is taken off the history entry once read, so a reload cannot skip the wait for the server', async () => {
    const { user, router } = open([LOAF]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'New product with this recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await saveForm(user);
    await waitFor(() => { expect(where(router)).toMatch(/^\/recipes\/r1\/cost\/fake-/); }, LOAD);
    await screen.findByRole('button', { name: 'Edit product' }, LOAD);
    await waitFor(() => { expect(router.state.location.state).not.toHaveProperty('justSaved'); });
    // The rest of what the entry said is kept: Back is still one level up.
    expect(router.state.location.state).toMatchObject({ fromCostAbove: true });
  });
});

describe('the listeners', () => {
  it('the products stream is stopped when the Ricettario is left, not before', async () => {
    const food = editorSource([], { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
    const stopped = vi.fn();
    const original = food.watchProducts;
    food.watchProducts = (onChange, onError) => {
      const stop = original(onChange, onError);
      return () => { stopped(); stop(); };
    };
    const { user, router } = renderRecipes('/recipes/r1/cost', {
      source: sourceWith([recipe('r1', { name: 'Focaccia' })]),
      data: { foodcost: () => food },
      entries: ['/recipes/r1', { pathname: '/recipes/r1/cost', state: FROM_RECIPE }],
    });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(stopped).not.toHaveBeenCalled();
    await user.click(back());
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(stopped).not.toHaveBeenCalled();
    await act(async () => { await router.navigate('/orders'); });
    await waitFor(() => { expect(stopped).toHaveBeenCalledTimes(1); });
  });

  it('an employee never starts the labour-rate listener (settings are for whoever runs the place)', async () => {
    const { food } = open([], { session: { role: 'staff', canManage: false, isOwner: false, location: { staffShownCards: { foodcost: true } } } });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(food.watchProducts).toHaveBeenCalled();
    expect(food.watchSettings).not.toHaveBeenCalled();
  });
});
