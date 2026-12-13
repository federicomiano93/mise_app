import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { LOAD, renderFoodcost, sourceWith, product } from '../testing/renderFoodcost';

// The food cost guide (12 Dec 2026): opened by the «?» beside every food cost target, it explains the figure, gives the trade's rough
// values and the colours. ⚠️ ITS FOOD NAMES FOLLOW THE VENUE'S COUNTRY, the sentences around them the interface language. Fake data only.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

async function open(options: Parameters<typeof renderFoodcost>[1] = {}) {
  const view = renderFoodcost('/food-cost/settings', { source: sourceWith([product('a')], { settings: null, targets: null }), ...options });
  const opener = await screen.findByRole('button', { name: /^(Food cost guide|Guida al food cost)$/ }, LOAD);
  await view.user.click(opener);
  const dialog = await screen.findByRole('dialog', undefined, LOAD);
  return { ...view, opener, dialog: within(dialog) };
}

describe('the guide', () => {
  it('opens from the «?» and says what the food cost is, with an example in the venue\'s money', async () => {
    const { dialog } = await open();
    expect(dialog.getByRole('heading', { level: 2, name: 'Food cost guide' })).toBeInTheDocument();
    expect(dialog.getByRole('heading', { level: 3, name: 'What it is' })).toBeInTheDocument();
    expect(dialog.getByText('The part of the price, without VAT, that you spend on ingredients and packaging.')).toBeInTheDocument();
    expect(dialog.getByText('Example: cost £3.00, price £12.00 with 20% VAT, that is £10.00 without it. Food cost: 30%.')).toBeInTheDocument();
  });

  it('has a real table: product, fine, too high', async () => {
    const { dialog } = await open();
    expect(dialog.getByRole('heading', { level: 3, name: 'How high it should be' })).toBeInTheDocument();
    const table = dialog.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Product', 'Fine', 'Too high']);
    const rows = within(table).getAllByRole('row').slice(1).map(row => [...row.children].map(cell => cell.textContent));
    expect(rows).toEqual([
      ['Bread', '15–25%', '30%'],
      ['Focaccia, pizza, savoury bakes', '20–30%', '33%'],
      ['Biscuits and baked sweets', '20–30%', '35%'],
      ['Croissants and leavened pastries', '20–30%', '35%'],
      ['Cakes and fresh pastry', '25–35%', '38%'],
      ['Panettone, nuts, pistachio', '30–35%', '40%'],
    ]);
    expect(dialog.getByText('Rough values of the trade, not fixed rules.')).toBeInTheDocument();
  });

  it('explains the three colours, the work that is not included and what to do when it is too high', async () => {
    const { dialog } = await open();
    expect(dialog.getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Green: up to the target', 'Yellow: up to a tenth above (with 30%, up to 33%)', 'Red: above that',
    ]);
    expect(dialog.getByRole('heading', { level: 3, name: 'The work is not included' })).toBeInTheDocument();
    expect(dialog.getByRole('heading', { level: 3, name: 'If it is too high' })).toBeInTheDocument();
    expect(dialog.getByText(/^Look at the ideal price in the card/)).toBeInTheDocument();
  });

  it('closes with «Close» and gives the focus back to the «?»', async () => {
    const { user, opener } = await open();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    // The dialog hands the focus back a frame after it has gone.
    await waitFor(() => { expect(opener).toHaveFocus(); });
  });

  it('closes with Escape too, and the focus goes back', async () => {
    const { user, opener } = await open();
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    // The dialog hands the focus back a frame after it has gone.
    await waitFor(() => { expect(opener).toHaveFocus(); });
  });
});

describe('two languages on one screen', () => {
  it('an Italian venue read in English: Italian food names and euros, English sentences', async () => {
    const { dialog } = await open({ session: { location: { country: 'IT' } } });
    expect(dialog.getByRole('heading', { level: 3, name: 'What it is' })).toBeInTheDocument();
    expect(dialog.getByText('Example: cost 3,00 €, price 11,00 € with 10% VAT, that is 10,00 € without it. Food cost: 30%.')).toBeInTheDocument();
    const names = within(dialog.getByRole('table')).getAllByRole('rowheader').map(cell => cell.textContent);
    expect(names).toEqual([
      'Pane', 'Focacce, pizza, rosticceria', 'Biscotti e dolci da forno', 'Cornetti e lievitati',
      'Torte e pasticceria fresca', 'Panettoni, frutta secca, pistacchio',
    ]);
  });

  it('an English venue read in Italian: English food names, Italian sentences', async () => {
    const { dialog } = await open({ lang: 'it', session: { language: 'it' } });
    expect(dialog.getByRole('heading', { level: 2, name: 'Guida al food cost' })).toBeInTheDocument();
    expect(dialog.getByRole('heading', { level: 3, name: 'Che cos’è' })).toBeInTheDocument();
    expect(dialog.getByText('Esempio: costo £3.00, prezzo £12.00 con IVA al 20%, cioè £10.00 senza. Food cost: 30%.')).toBeInTheDocument();
    expect(within(dialog.getByRole('table')).getAllByRole('rowheader')[0]).toHaveTextContent('Bread');
    expect(within(dialog.getByRole('table')).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Prodotto', 'Va bene', 'Troppo sopra']);
    expect(screen.getByRole('button', { name: 'Chiudi' })).toBeInTheDocument();
  });
});
