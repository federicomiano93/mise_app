import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { ANCHORED, anchoredSource } from '../testing/foodcostEditorFixtures';
import { EMPLOYEE, LOAD, product, renderFoodcost } from '../testing/renderFoodcost';
import { wordTargetKey } from './targetsModel';

// The Food cost settings' first card (12 Dec 2026): one number per category, the questions Save asks about cards that carry a target of
// their own, and only what changed is written. The pure rules: targetsModel.spec.ts. Fake data only.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const DOLCI = wordTargetKey('Dolci');
const DOCS = [{ id: 'c-dolci', name: 'Dolci', rank: 1 }];
const OWN = { ...ANCHORED, model: 4, categoryId: 'c-dolci', foodCostTarget: 25 };
const FOLLOWING = { ...ANCHORED, model: 4, categoryId: 'c-dolci', foodCostTarget: null };
const LOOSE = { ...ANCHORED, model: 4, foodCostTarget: null };

function source(options: {
  products?: ReturnType<typeof product>[];
  words?: string[] | null;
  targets?: Record<string, number> | null;
  settings?: Record<string, unknown> | null;
  categories?: { id: string; name: string; rank: number }[];
} = {}) {
  return anchoredSource(
    options.products ?? [product('a', FOLLOWING), product('b', FOLLOWING), product('c', LOOSE)],
    {
      categories: options.categories ?? DOCS,
      recipeCategories: options.words === undefined ? ['Dolci', 'Pane'] : options.words,
      targets: options.targets === undefined ? { [DOLCI]: 30 } : options.targets,
      settings: options.settings === undefined ? { labourCostPerHour: 12.5 } : options.settings,
    },
  );
}

const targetBox = (name: string) => screen.findByRole('textbox', { name: `Food cost target for ${name}, percent` }, LOAD);
const rate = () => screen.findByRole('textbox', { name: 'Labour cost per hour (£)' }, LOAD);
const saveBar = () => screen.getByRole('button', { name: 'Save' });
const question = () => screen.findByRole('alertdialog', undefined, LOAD);

async function open(fake = source(), options = {}) {
  const view = renderFoodcost('/food-cost/settings', { source: fake, ...options });
  await rate();
  return { ...view, fake };
}

describe('the targets card', () => {
  it('is the first card, titled and with the guide\'s «?», one row per category with its number of cards', async () => {
    await open();
    const cards = screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent);
    expect(cards).toEqual(['Food cost target (%)', 'Costs']);
    const card = screen.getByRole('region', { name: 'Food cost target (%)' });
    expect(within(card).getByRole('button', { name: 'Food cost guide' })).toBeInTheDocument();
    const rows = within(card).getAllByRole('listitem').map(row => row.textContent);
    expect(rows).toEqual(['Dolci2 cards', 'Pane0 cards', 'No category1 card']);
    expect(await targetBox('Dolci')).toHaveValue('30');
    expect(await targetBox('Pane')).toHaveValue('');
    expect(await targetBox('No category')).toHaveValue('');
  });

  it('counts only the sold cards: a semi-finished one is not in any row', async () => {
    await open(source({ products: [product('a', FOLLOWING), product('s', { ...FOLLOWING, kind: 'semi' })] }));
    expect(within(screen.getByRole('region', { name: 'Food cost target (%)' })).getAllByRole('listitem')[0]).toHaveTextContent('Dolci1 card');
  });

  it('says «All products» where the venue has no category word at all', async () => {
    await open(source({ words: [], products: [product('c', LOOSE)], targets: null }));
    expect(await targetBox('All products')).toBeInTheDocument();
    expect(screen.queryByText('No category')).not.toBeInTheDocument();
  });

  it('has a row for the cakes, said apart, where a cake exists', async () => {
    await open(source({ products: [product('cake-x', { ...LOOSE, name: 'Cake' }), product('c', LOOSE)], words: ['Dolci'] }));
    const row = within(screen.getByRole('region', { name: 'Food cost target (%)' })).getAllByRole('listitem')[1];
    expect(row).toHaveTextContent('CakesFrom the Cakes section · 1 card');
    expect(await targetBox('Cakes')).toBeInTheDocument();
  });

  it('keeps the two rows apart when a Ricettario word reads like the cakes\' label', async () => {
    await open(source({
      products: [product('cake-x', LOOSE), product('a', { ...FOLLOWING, categoryId: 'c-cakes' })],
      words: ['Cakes'],
      categories: [{ id: 'c-cakes', name: 'Cakes', rank: 1 }],
      targets: null,
    }));
    const rows = within(screen.getByRole('region', { name: 'Food cost target (%)' })).getAllByRole('listitem').map(row => row.textContent);
    expect(rows).toEqual(['Cakes1 card', 'CakesFrom the Cakes section · 1 card', 'No category0 cards']);
  });

  it('waits for the targets before it draws a box', async () => {
    const fake = source();
    let answer: (data: Record<string, number> | null, meta: { readonly fromServer: boolean }) => void = () => undefined;
    vi.mocked(fake.watchTargets).mockImplementation(onChange => {
      answer = onChange as typeof answer;
      return () => undefined;
    });
    renderFoodcost('/food-cost/settings', { source: fake });
    const region = await screen.findByText('Loading…', undefined, LOAD);
    expect(region.closest('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    act(() => { answer({ [DOLCI]: 41 }, { fromServer: true }); });
    expect(await targetBox('Dolci')).toHaveValue('41');
  });

  it('reads the stored numbers once: a colleague\'s change does not rewrite what is typed, and a row that appears late shows its stored number', async () => {
    const fake = source({ words: null, targets: { [DOLCI]: 30, [wordTargetKey('Pane')]: 22 } });
    const { user } = await open(fake);
    expect(screen.queryByRole('textbox', { name: 'Food cost target for Pane, percent' })).not.toBeInTheDocument();
    const dolci = await targetBox('Dolci');
    await user.clear(dolci);
    await user.type(dolci, '31');

    act(() => {
      fake.recipeCategories = ['Dolci', 'Pane'];
      fake.targets = { [DOLCI]: 99 };
      fake.push();
    });
    expect(await targetBox('Pane')).toHaveValue('22');
    expect(dolci).toHaveValue('31');
  });
});

describe('a number the rules would refuse', () => {
  it.each([['0'], ['101'], ['abc'], ['-5'], ['1e1']])('stops %s before it asks, red and focused', async text => {
    const { fake, user } = await open();
    const box = await targetBox('Pane');
    await user.type(box, text);
    await user.click(saveBar());
    expect(await screen.findByText('Each target must be more than 0 and at most 100. Leave it empty for none.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveFocus();
    expect(fake.saved).toEqual([]);
  });

  it('takes the red off the box as soon as it is typed in again', async () => {
    const { user } = await open();
    const box = await targetBox('Pane');
    await user.type(box, '0');
    await user.click(saveBar());
    await screen.findByText(/^Each target must be/);
    await user.type(box, '5');
    expect(box).not.toHaveAttribute('aria-invalid');
  });

  it('focuses the first wrong box of the card, not the last', async () => {
    const { user } = await open();
    const dolci = await targetBox('Dolci');
    await user.clear(dolci);
    await user.type(dolci, '500');
    await user.type(await targetBox('No category'), '0');
    await user.click(saveBar());
    expect(dolci).toHaveFocus();
  });

  it('still checks the labour rate', async () => {
    const { user } = await open();
    const box = await rate();
    await user.clear(box);
    await user.type(box, '0');
    await user.click(saveBar());
    expect(await screen.findByText(/^The hourly cost must be more than 0/)).toBeInTheDocument();
    expect(box).toHaveFocus();
  });

  it('lets a comma through as a decimal point, and an empty box as «no target»', async () => {
    const { fake, user } = await open(source({ products: [product('c', LOOSE)] }));
    await user.type(await targetBox('Pane'), '27,5');
    const dolci = await targetBox('Dolci');
    await user.clear(dolci);
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect(fake.saved[0]).toMatchObject({ kind: 'targets', data: { targets: { [wordTargetKey('Pane')]: 27.5 } } });
    expect((fake.saved[0]?.data as { targets: Record<string, number | null> }).targets[DOLCI]).toBeNull();
  });
});

describe('what Save writes', () => {
  it('asks the ordinary question and writes only the targets when only a target changed', async () => {
    const { fake, user, router } = await open(source({ products: [product('c', LOOSE)] }));
    await user.type(await targetBox('Pane'), '22');
    await user.click(saveBar());
    const dialog = within(await question());
    expect(dialog.getByText('Save the Food cost settings?')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect(fake.saved[0]).toMatchObject({ kind: 'targets' });
    expect(await screen.findByText('Food cost settings saved.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/food-cost');
  });

  it('writes only the rate when only the rate changed', async () => {
    const { fake, user } = await open(source({ products: [product('c', LOOSE)] }));
    const box = await rate();
    await user.clear(box);
    await user.type(box, '15');
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect(fake.saved[0]).toMatchObject({ kind: 'rate', data: { labourCostPerHour: 15 } });
  });

  it('writes both when both changed', async () => {
    const { fake, user } = await open(source({ products: [product('c', LOOSE)] }));
    const box = await rate();
    await user.type(box, '1');
    await user.type(await targetBox('Pane'), '22');
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved.map(save => save.kind).sort()).toEqual(['rate', 'targets']); });
  });

  it('writes nothing on Cancel and stays on the form', async () => {
    const { fake, user, router } = await open(source({ products: [product('c', LOOSE)] }));
    await user.type(await targetBox('Pane'), '22');
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Cancel' }));
    expect(fake.saved).toEqual([]);
    expect(router.state.location.pathname).toBe('/food-cost/settings');
  });
});

describe('cards that carry a target of their own', () => {
  const withOwn = () => source({
    products: [product('a', OWN), product('b', FOLLOWING), product('c', { ...OWN, foodCostTarget: 28 })],
    targets: null,
  });

  async function setDolci(user: Awaited<ReturnType<typeof open>>['user']) {
    await user.type(await targetBox('Dolci'), '30');
    await user.click(saveBar());
    return within(await question());
  }

  it('asks ONE question with three answers, in the plural, instead of the plain one', async () => {
    const { user, fake } = await open(withOwn());
    const dialog = await setDolci(user);
    expect(dialog.getByText('2 cards already have their own target')).toBeInTheDocument();
    expect(dialog.getByText('Should they follow their category too?')).toBeInTheDocument();
    expect(dialog.getAllByRole('button').map(button => button.textContent)).toEqual(['Yes, follow the category', 'No, keep their own', 'Cancel']);
    expect(screen.queryByText('Save the Food cost settings?')).not.toBeInTheDocument();
    expect(fake.saved).toEqual([]);
  });

  it('says it in the singular for one card', async () => {
    const { user } = await open(source({ products: [product('a', OWN), product('b', FOLLOWING)], targets: null }));
    const dialog = await setDolci(user);
    expect(dialog.getByText('1 card already has its own target')).toBeInTheDocument();
    expect(dialog.getByText('Should it follow its category too?')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'No, keep its own' })).toBeInTheDocument();
  });

  it('«Yes» saves the targets and lets those cards go to their category', async () => {
    const { user, fake } = await open(withOwn());
    const dialog = await setDolci(user);
    await user.click(dialog.getByRole('button', { name: 'Yes, follow the category' }));
    await waitFor(() => { expect(fake.saved.filter(save => save.kind === 'clear-target').map(save => save.id).sort()).toEqual(['a', 'c']); });
    expect(fake.saved[0]).toMatchObject({ kind: 'targets', data: { targets: { [DOLCI]: 30 } } });
    expect(await screen.findByText('Food cost settings saved.')).toBeInTheDocument();
  });

  it('«No» saves the targets and leaves those cards as they are', async () => {
    const { user, fake } = await open(withOwn());
    const dialog = await setDolci(user);
    await user.click(dialog.getByRole('button', { name: 'No, keep their own' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect(fake.saved[0]).toMatchObject({ kind: 'targets' });
    expect(fake.saved.some(save => save.kind === 'clear-target')).toBe(false);
  });

  it('Cancel and Escape save nothing and stay on the form', async () => {
    const { user, fake, router } = await open(withOwn());
    const dialog = await setDolci(user);
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(fake.saved).toEqual([]);
    expect(router.state.location.pathname).toBe('/food-cost/settings');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    await user.click(saveBar());
    await question();
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(); });
    expect(fake.saved).toEqual([]);
    expect(await targetBox('Dolci')).toHaveValue('30');
  });

  it('asks nothing special when the category already had no cards of their own', async () => {
    const { user } = await open(source({ products: [product('b', FOLLOWING)], targets: null }));
    await user.type(await targetBox('Dolci'), '30');
    await user.click(saveBar());
    expect(within(await question()).getByText('Save the Food cost settings?')).toBeInTheDocument();
  });

  it('asks nothing special when only the rate changed', async () => {
    const { user } = await open(withOwn());
    const box = await rate();
    await user.type(box, '1');
    await user.click(saveBar());
    expect(within(await question()).getByText('Save the Food cost settings?')).toBeInTheDocument();
  });

  it('speaks Italian', async () => {
    const view = renderFoodcost('/food-cost/settings', {
      source: withOwn(), lang: 'it', session: { language: 'it', location: { country: 'IT' } },
    });
    const box = await screen.findByRole('textbox', { name: 'Obiettivo di food cost per Dolci, in percentuale' }, LOAD);
    await view.user.type(box, '30');
    await view.user.click(screen.getByRole('button', { name: 'Salva' }));
    const dialog = within(await question());
    expect(dialog.getByText('2 schede hanno già un obiettivo scritto a mano')).toBeInTheDocument();
    expect(dialog.getByText('Vuoi che seguano anche loro la categoria?')).toBeInTheDocument();
    expect(dialog.getAllByRole('button').map(button => button.textContent)).toEqual(['Sì, seguono la categoria', 'No, tengono il loro', 'Annulla']);
  });
});

describe('somebody else at the same time', () => {
  const TWO = { [DOLCI]: 30, [wordTargetKey('Pane')]: 25 };

  it('⚠️ writes only the number changed here: a colleague\'s number set while the form was open stays', async () => {
    const { fake, user } = await open(source({ targets: TWO }));
    act(() => { fake.targets = { [DOLCI]: 38, [wordTargetKey('Pane')]: 25 }; fake.push(); });
    const box = await targetBox('Pane');
    await user.clear(box);
    await user.type(box, '22');
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect((fake.saved[0]?.data as { targets: unknown }).targets).toEqual({ [wordTargetKey('Pane')]: 22 });
    expect(fake.targets).toEqual({ [DOLCI]: 38, [wordTargetKey('Pane')]: 22 });
  });

  it('⚠️ does not ask about the cards of a category nobody touched', async () => {
    const { fake, user } = await open(source({ products: [product('a', OWN)], targets: TWO }));
    const box = await targetBox('Pane');
    await user.clear(box);
    await user.type(box, '22');
    await user.click(saveBar());
    const dialog = within(await question());
    expect(dialog.getByText('Save the Food cost settings?')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect(fake.saved.some(save => save.kind === 'clear-target')).toBe(false);
  });

  it('⚠️ keeps the row of a number typed under a word taken off the Ricettario meanwhile, and saves it', async () => {
    const { fake, user } = await open(source({ targets: null }));
    await user.type(await targetBox('Pane'), '22');
    act(() => { fake.recipeCategories = ['Dolci']; fake.push(); });
    expect(await targetBox('Pane')).toHaveValue('22');
    await user.click(saveBar());
    await user.click(within(await question()).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(fake.saved).toHaveLength(1); });
    expect((fake.saved[0]?.data as { targets: unknown }).targets).toEqual({ [wordTargetKey('Pane')]: 22 });
  });
});

describe('leaving with a changed target', () => {
  it('asks «Discard changes?» on Back after a target was typed, and nothing after it was put back', async () => {
    const { user, router } = await open(source({ products: [product('c', LOOSE)] }));
    const box = await targetBox('Pane');
    await user.type(box, '2');
    await user.type(box, '{Backspace}');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost'); });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks on Back when a target was typed, and stays on Cancel', async () => {
    const { user, router, fake } = await open(source({ products: [product('c', LOOSE)] }));
    const box = await targetBox('Pane');
    await user.type(box, '2');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    const dialog = within(await question());
    expect(dialog.getByText('Discard changes?')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(router.state.location.pathname).toBe('/food-cost/settings');
    expect(box).toHaveValue('2');
    expect(fake.saved).toEqual([]);
  });
});

describe('who may see it', () => {
  it('sends an employee back to the list and draws nothing of it', async () => {
    const { router } = renderFoodcost('/food-cost/settings', { source: source(), session: EMPLOYEE });
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost'); });
    expect(screen.queryByRole('textbox', { name: /^Food cost target for/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Food cost target (%)')).not.toBeInTheDocument();
  });
});
