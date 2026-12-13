import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { expense, fakeExpensesSource } from '../testing/fakeExpensesSource';
import type { FakeExpensesSource } from '../testing/fakeExpensesSource';
import { renderWithSession } from '../testing/renderWithSession';
import { useMayOpenExpenses } from './useMayOpenExpenses';
import { EMPLOYEE, LOAD, MANAGER, renderFoodcost, split } from '../testing/renderFoodcost';

// «Expenses» (13 Dec 2026, NEW in Mise 2): the costs register page, reading only. Invented invoices only.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => {
  window.localStorage.clear();
  // Today is 13 Dec 2026: the current month is December and the arrows reach back to January 2025.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 13, 12, 0, 0));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const IT_MANAGER = { ...MANAGER, location: { country: 'IT' } };

const ENTRIES = [
  expense('o1', '2026-10-04', 'Mills Ltd', 50, 'ingredients'),
  expense('n1', '2026-11-03', 'Mills Ltd', 100, 'ingredients'),
  expense('n2', '2026-11-10', 'Boxes Ltd', 30, 'packaging'),
  expense('n3', '2026-11-20', 'Bottles Ltd', -15, 'resale'),
  expense('d1', '2026-12-05', 'Mills Ltd', 40, 'ingredients'),
];

const page = () => screen.getByRole('region', { name: 'Expenses' });

async function open(fake: FakeExpensesSource = fakeExpensesSource({ entries: ENTRIES }), path = '/food-cost/expenses', session: object = IT_MANAGER) {
  const view = renderFoodcost(path, { session, data: { expenses: () => fake } });
  await screen.findByRole('heading', { level: 2, name: 'Expenses' }, LOAD);
  return { ...view, fake };
}

describe('the way in', () => {
  it('is a button beside the overview for whoever runs an Italian venue', async () => {
    renderFoodcost('/food-cost', { session: IT_MANAGER });
    expect(await screen.findByRole('button', { name: 'Expenses' }, LOAD)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Overview' })).toBeTruthy();
  });

  it.each([
    ['a venue outside Italy', { ...MANAGER, location: { country: 'GB' } }],
    ['an employee', { ...EMPLOYEE, location: { country: 'IT', staffShownCards: { foodcost: true } } }],
  ])('is not drawn for %s, and its address goes back to the list', async (_who, session) => {
    const { router } = renderFoodcost('/food-cost/expenses', { session });
    await screen.findByRole('button', { name: 'Overview' }, LOAD);
    expect(router.state.location.pathname).toBe('/food-cost');
    expect(screen.queryByRole('button', { name: 'Expenses' })).toBeNull();
  });

  it('opens from the list at its own address, and Back returns to the button that opened it', async () => {
    const { router, user } = renderFoodcost('/food-cost', { session: IT_MANAGER, data: { expenses: () => fakeExpensesSource({ entries: ENTRIES }) } });
    await user.click(await screen.findByRole('button', { name: 'Expenses' }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Expenses' }, LOAD);
    expect(router.state.location.pathname).toBe('/food-cost/expenses');
    await user.click(within(page()).getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/food-cost'); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Expenses' })); });
  });
});

describe('who may open it', () => {
  function Probe() { return <span>{useMayOpenExpenses() ? 'yes' : 'no'}</span>; }
  it.each([
    ['an Italian manager', { canManage: true, role: 'manager' as const, location: { country: 'IT' } }, 'yes'],
    ['the sales owner', { canManage: true, role: 'owner-sales' as const, location: { country: 'IT' } }, 'yes'],
    ['the kitchen owner, who cannot read it', { canManage: true, role: 'owner-kitchen' as const, location: { country: 'IT' } }, 'no'],
    ['an employee', { canManage: false, role: 'staff' as const, location: { country: 'IT' } }, 'no'],
    ['a venue with no country', { canManage: true, role: 'owner' as const, location: {} }, 'no'],
  ])('is %s: %s', (_who, session, answer) => {
    renderWithSession(<Probe />, { session });
    expect(screen.getByText(answer)).toBeTruthy();
  });
});

describe('reading', () => {
  it('opens on the month of the newest invoice, reading that month and the one before it only', async () => {
    const { fake } = await open();
    await within(page()).findByText('December 2026', undefined, LOAD);
    await waitFor(() => { expect(fake.asked).toEqual(['2026-12', '2026-11']); });
    expect(fake.newestAsked).toBe(1);
    expect(within(page()).getByText('40,00 €', { selector: 'p' })).toBeTruthy();
  });

  it('draws only the categories that have invoices, the largest first, with a bar that is never negative', async () => {
    await open(undefined, '/food-cost/expenses?month=2026-11');
    const list = await within(page()).findByRole('list', undefined, LOAD).catch(() => null);
    expect(list).not.toBeNull();
    const names = within(page()).getAllByRole('button', { name: /€/ }).map(button => button.textContent);
    expect(names.map(text => text?.replace(/\s/g, ' '))).toEqual(['Ingredients100,00 €', 'Packaging30,00 €', 'Resale-15,00 €']);
    expect(within(page()).queryByRole('button', { name: /Energy/ })).toBeNull();
    // The credit note's category has a bar of nothing, never a negative width.
    const resale = within(page()).getByRole('button', { name: /Resale/ });
    expect((resale.querySelector('span[style]') as HTMLElement).style.width).toBe('0%');
    expect((within(page()).getByRole('button', { name: /Ingredients/ }).querySelector('span[style]') as HTMLElement).style.width).toBe('100%');
  });

  it('adds up the month with a credit note taken off, and says how much it is against the month before', async () => {
    await open(undefined, '/food-cost/expenses?month=2026-11');
    expect(await within(page()).findByText('115,00 €', { selector: 'p' }, LOAD)).toBeTruthy();
    expect(within(page()).getByText('+65,00 € compared with October 2026')).toBeTruthy();
  });

  it('shows no difference for the unfinished current month, nor when the month before is empty', async () => {
    const { user } = await open();
    await within(page()).findByText('40,00 €', { selector: 'p' }, LOAD);
    expect(within(page()).queryByText(/compared with/)).toBeNull();
    await user.click(within(page()).getByRole('button', { name: 'The month before' }));
    await within(page()).findByText('November 2026', undefined, LOAD);
    await user.click(within(page()).getByRole('button', { name: 'The month before' }));
    await within(page()).findByText('October 2026', undefined, LOAD);
    await within(page()).findByText('50,00 €', { selector: 'p' }, LOAD);
    expect(within(page()).queryByText(/compared with/)).toBeNull();
  });

  it('says a month with nothing in it has none, and reads each month once', async () => {
    const { user, fake } = await open(undefined, '/food-cost/expenses?month=2026-09');
    expect(await within(page()).findByText('No invoices this month.', undefined, LOAD)).toBeTruthy();
    await user.click(within(page()).getByRole('button', { name: 'The month after' }));
    await within(page()).findByText('October 2026', undefined, LOAD);
    await user.click(within(page()).getByRole('button', { name: 'The month before' }));
    await within(page()).findByText('September 2026', undefined, LOAD);
    expect(fake.asked.filter(month => month === '2026-09')).toHaveLength(1);
  });

  it('reaches the current month and the 23 before it, and no further', async () => {
    const { user, router } = await open(undefined, '/food-cost/expenses?month=2026-12');
    await within(page()).findByText('December 2026', undefined, LOAD);
    expect(within(page()).getByRole('button', { name: 'The month after' }).hasAttribute('disabled')).toBe(true);
    await user.click(within(page()).getByRole('button', { name: 'The month before' }));
    await waitFor(() => { expect(router.state.location.search).toBe('?month=2026-11'); });
    expect(router.state.location.pathname).toBe('/food-cost/expenses');
  });

  it('puts a month out of reach back on the newest month', async () => {
    await open(undefined, '/food-cost/expenses?month=2024-01');
    expect(await within(page()).findByText('December 2026', undefined, LOAD)).toBeTruthy();
    expect(within(page()).getByRole('button', { name: 'The month before' }).hasAttribute('disabled')).toBe(false);
  });

  it('stops the month before at January 2025', async () => {
    await open(undefined, '/food-cost/expenses?month=2025-01');
    expect(await within(page()).findByText('January 2025', undefined, LOAD)).toBeTruthy();
    expect(within(page()).getByRole('button', { name: 'The month before' }).hasAttribute('disabled')).toBe(true);
  });

  it('says it could not read, never that there are no invoices, when the answer is missing', async () => {
    const fake = fakeExpensesSource({ entries: ENTRIES });
    fake.fail.read = true;
    const { user } = await open(fake);
    expect((await within(page()).findByRole('alert', undefined, LOAD)).textContent).toBe('Expenses could not be read. Check the connection.');
    expect(within(page()).queryByText('No invoices this month.')).toBeNull();
    expect(within(page()).queryByText('No expenses yet')).toBeNull();
    fake.fail.read = false;
    await user.click(within(page()).getByRole('button', { name: 'Try again' }));
    expect(await within(page()).findByText('December 2026', undefined, LOAD)).toBeTruthy();
  });

  it('says there are no expenses yet, with a way to the import, only when the server holds none', async () => {
    const { user, router } = await open(fakeExpensesSource());
    expect(await within(page()).findByText('No expenses yet', undefined, LOAD)).toBeTruthy();
    await user.click(within(page()).getByRole('button', { name: 'Import from invoices' }));
    await waitFor(() => { expect(router.state.location.pathname).not.toBe('/food-cost/expenses'); });
  });

  it('applies the category the venue chose to every invoice of that supplier', async () => {
    const fake = fakeExpensesSource({ entries: ENTRIES, choices: { 'mills-ltd': 'packaging' } });
    await open(fake, '/food-cost/expenses?month=2026-11');
    await within(page()).findByText('115,00 €', { selector: 'p' }, LOAD);
    expect(within(page()).getAllByRole('button', { name: /€/ }).map(button => button.textContent?.replace(/\s/g, ' '))).toEqual(['Packaging130,00 €', 'Resale-15,00 €']);
  });
});

describe('the invoices of a category', () => {
  it('open under the tapped category on a phone, with the day, the amount and a credit note told in words', async () => {
    const { user } = await open(undefined, '/food-cost/expenses?month=2026-11');
    await within(page()).findByText('115,00 €', { selector: 'p' }, LOAD);
    expect(within(page()).queryAllByRole('listitem').filter(item => item.textContent?.includes('Bottles'))).toHaveLength(0);
    await user.click(within(page()).getByRole('button', { name: /Resale/ }));
    const row = within(page()).getByText('Bottles Ltd').closest('li') as HTMLElement;
    expect(row.textContent).toContain('20 Nov');
    expect(row.textContent).toContain('Credit note');
    expect(row.textContent).toMatch(/[-\u2212]15,00\s€/);
    await user.click(within(page()).getByRole('button', { name: /Resale/ }));
    expect(within(page()).queryByText('Bottles Ltd')).toBeNull();
  });

  it('sit beside the categories from 1000px, the largest category chosen at first', async () => {
    split();
    const { user } = await open(undefined, '/food-cost/expenses?month=2026-11');
    await within(page()).findByText('115,00 €', { selector: 'p' }, LOAD);
    expect(within(page()).getByRole('heading', { level: 3, name: 'Ingredients' })).toBeTruthy();
    expect(within(page()).getByText('Mills Ltd')).toBeTruthy();
    expect(within(page()).getByRole('button', { name: /Ingredients/ }).getAttribute('aria-pressed')).toBe('true');
    await user.click(within(page()).getByRole('button', { name: /Packaging/ }));
    expect(within(page()).getByRole('heading', { level: 3, name: 'Packaging' })).toBeTruthy();
    expect(within(page()).getByText('Boxes Ltd')).toBeTruthy();
    expect(within(page()).queryByText('Mills Ltd')).toBeNull();
  });
});

describe('in Italian', () => {
  it('names the page, the total and the months in Italian', async () => {
    const fake = fakeExpensesSource({ entries: ENTRIES });
    renderFoodcost('/food-cost/expenses?month=2026-11', { lang: 'it', session: IT_MANAGER, data: { expenses: () => fake } });
    expect(await screen.findByRole('heading', { level: 2, name: 'Spese' }, LOAD)).toBeTruthy();
    expect(await screen.findByText('Totale senza IVA', undefined, LOAD)).toBeTruthy();
    expect(screen.getByText('novembre 2026')).toBeTruthy();
    expect(screen.getByText(/rispetto a ottobre 2026/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ingredienti/ })).toBeTruthy();
  });
});
