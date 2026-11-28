import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { isBusy } from '../session/busy';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step A (28 Nov 2026): the leave guard (P20) holds inside the Ricettario — Back, the browser's Back and another recipe all ask first when the
// card has unsaved edits, and the editor holds the app busy while it does.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;

function open(options: Parameters<typeof renderRecipes>[1] = {}) {
  const food = editorSource([], { recipes: [costRecipe('r1', { name: 'Focaccia' }), costRecipe('r2', { name: 'Pane' })] });
  return renderRecipes('/recipes/r1/cost', {
    source: sourceWith([recipe('r1', { name: 'Focaccia' }), recipe('r2', { name: 'Pane' })]),
    data: { foodcost: () => food },
    entries: ['/recipes/r1', { pathname: '/recipes/r1/cost', state: FROM_RECIPE }],
    ...options,
  });
}

async function dirty(user: ReturnType<typeof open>['user']) {
  await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
  await user.selectOptions(screen.getByLabelText('How it is sold'), 'piece');
}

describe('leaving a card with unsaved edits', () => {
  it('Back asks; Cancel stays (and the app is busy), Discard goes back to the recipe', async () => {
    const { user, router } = open();
    await dirty(user);
    expect(isBusy()).toBe(true);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    let question = await screen.findByRole('alertdialog', undefined, LOAD);
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(where(router)).toBe('/recipes/r1/cost');
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    question = await screen.findByRole('alertdialog', undefined, LOAD);
    await user.click(within(question).getByRole('button', { name: 'Discard' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
  });

  it('the browser’s Back asks too', async () => {
    const { user, router } = open();
    await dirty(user);
    await act(async () => { await router.navigate(-1); });
    const question = await screen.findByRole('alertdialog', undefined, LOAD);
    expect(within(question).getByText('Discard changes?')).toBeInTheDocument();
    expect(where(router)).toBe('/recipes/r1/cost');
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(where(router)).toBe('/recipes/r1/cost');
  });

  it('another recipe picked on the split asks too', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1000px)', media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
    }));
    const { user, router } = open();
    await dirty(user);
    await user.click(await screen.findByRole('button', { name: /^Pane/ }, LOAD));
    const question = await screen.findByRole('alertdialog', undefined, LOAD);
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(where(router)).toBe('/recipes/r1/cost');
    await user.click(screen.getByRole('button', { name: /^Pane/ }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Discard' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r2'); });
  });
});

describe('an untouched card', () => {
  it('asks nothing and holds nothing', async () => {
    const { user, router } = open();
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(isBusy()).toBe(false);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
