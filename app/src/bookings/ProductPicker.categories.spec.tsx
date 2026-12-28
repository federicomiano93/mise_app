import { useState } from 'react';
import type { ReactElement } from 'react';
import type { PriceItem } from '@mise/shared/price-list';
import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { priceListOf } from '../testing/fakeBookingsSource';
import { renderWithSession } from '../testing/renderWithSession';
import { ProductPicker } from './ProductPicker';

// The category buttons of the product window (bookings categories, 28 Dec 2026). ⚠️ Fake products only.

const LIST = priceListOf([
  { productId: 'pB', name: 'Biscotto', price: 1, per: 'piece' },
  { productId: 'pC', name: 'Cannolo', price: 3, per: 'piece', category: 'Pasticceria' },
  { productId: 'pF', name: 'Focaccia', price: 12, per: 'kg', category: 'Pane', favourite: true, weights: [1] },
  { productId: 'pG', name: 'Grissini', price: 9, per: 'kg', category: 'Pane', weights: [1] },
]).items;
const NO_FAVOURITES = LIST.map(item => ({ ...item, favourite: false }));
const NO_CATEGORIES = LIST.map(item => ({ ...item, category: null }));

const noop = () => undefined;
const picker = (items: readonly PriceItem[]) => (
  <ProductPicker items={items} extras={[]} unavailable={false} loaded onClose={noop} onAdd={noop} />
);

// A window whose list changes while it is open, as a live price list does: the button stands for the answer, and back again.
function Changing({ first, then }: { first: readonly PriceItem[]; then: readonly PriceItem[] }) {
  const [changed, setChanged] = useState(false);
  return (
    <>
      <button type="button" onClick={() => { setChanged(value => !value); }}>list changes</button>
      {picker(changed ? then : first)}
    </>
  );
}

const open = async (ui: ReactElement) => {
  const view = renderWithSession(ui);
  await screen.findByRole('dialog');
  return view;
};
const inWin = () => within(screen.getByRole('dialog'));
const categories = () => within(inWin().getByRole('group', { name: 'Categories' })).getAllByRole('button');
const category = (name: string) => within(inWin().getByRole('group', { name: 'Categories' })).getByRole('button', { name });
const tile = (name: string) => inWin().queryByRole('button', { name: new RegExp(`^${name} `) });
const tiles = () => ['Biscotto', 'Cannolo', 'Focaccia', 'Grissini'].filter(name => tile(name) !== null);
const back = () => inWin().queryByRole('button', { name: 'Back' });

describe('the category buttons', () => {
  it('stand above the favourites, in the book’s order, «Other» last', async () => {
    await open(picker(LIST));
    expect(categories().map(button => button.textContent)).toEqual(['Pane', 'Pasticceria', 'Other']);
    expect(categories().map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false']);
    expect(tiles()).toEqual(['Focaccia']);
    expect(category('Pane').compareDocumentPosition(tile('Focaccia') as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(back()).toBeNull();
  });

  it('show only the tapped category’s products, keep the focus, and a second tap goes back to the favourites', async () => {
    const { user } = await open(picker(LIST));
    await user.click(category('Pane'));
    expect(tiles()).toEqual(['Focaccia', 'Grissini']);
    expect(category('Pane')).toHaveAttribute('aria-pressed', 'true');
    expect(category('Pane')).toHaveFocus();
    await user.click(category('Other'));
    expect(tiles()).toEqual(['Biscotto']);
    await user.click(category('Other'));
    expect(tiles()).toEqual(['Focaccia']);
  });

  it('the arrow leaves a category, and the title takes the focus', async () => {
    const { user } = await open(picker(LIST));
    await user.click(category('Pasticceria'));
    await user.click(back() as HTMLElement);
    expect(tiles()).toEqual(['Focaccia']);
    expect(category('Pasticceria')).toHaveAttribute('aria-pressed', 'false');
    expect(back()).toBeNull();
    expect(inWin().getByRole('heading', { name: 'Choose the product' })).toHaveFocus();
  });

  it('keep the search under them: the arrow goes search → category → favourites', async () => {
    const { user } = await open(picker(LIST));
    await user.click(category('Pane'));
    await user.click(inWin().getByRole('button', { name: 'Search all products' }));
    expect(inWin().queryByRole('group', { name: 'Categories' })).toBeNull();
    expect(tiles()).toEqual(['Biscotto', 'Cannolo', 'Focaccia', 'Grissini']);
    await user.click(back() as HTMLElement);
    expect(tiles()).toEqual(['Focaccia', 'Grissini']);
    await user.click(back() as HTMLElement);
    expect(tiles()).toEqual(['Focaccia']);
  });

  it('are still open after the arrow of the weight step', async () => {
    const { user } = await open(picker(LIST));
    await user.click(category('Pane'));
    await user.click(tile('Grissini') as HTMLElement);
    await user.click(back() as HTMLElement);
    expect(tiles()).toEqual(['Focaccia', 'Grissini']);
    expect(category('Pane')).toHaveAttribute('aria-pressed', 'true');
  });

  it('open a window with no favourites on the categories, with no tiles until one is tapped', async () => {
    const { user } = await open(picker(NO_FAVOURITES));
    expect(inWin().queryByLabelText('Search the price list')).toBeNull();
    expect(tiles()).toEqual([]);
    expect(back()).toBeNull();
    await user.click(inWin().getByRole('button', { name: 'Search all products' }));
    await user.click(back() as HTMLElement);
    expect(categories()).toHaveLength(3);
  });

  it('are not there without any category: the window is as before', async () => {
    await open(picker(NO_CATEGORIES));
    expect(inWin().queryByRole('group', { name: 'Categories' })).toBeNull();
    expect(tiles()).toEqual(['Focaccia']);
  });

  it('…and with neither favourites nor categories it opens on the search, with no arrow', async () => {
    await open(picker(NO_CATEGORIES.map(item => ({ ...item, favourite: false }))));
    expect(inWin().getByLabelText('Search the price list')).toBeInTheDocument();
    expect(back()).toBeNull();
  });
});

describe('a list that changes while the window is open', () => {
  it('arriving late, turns the untouched search into the categories', async () => {
    const { user } = await open(<Changing first={[]} then={NO_FAVOURITES} />);
    await user.click(screen.getByText('list changes'));
    expect(categories()).toHaveLength(3);
    expect(inWin().queryByLabelText('Search the price list')).toBeNull();
  });

  it('⚠️ never moves a person who has typed', async () => {
    const { user } = await open(<Changing first={[]} then={NO_FAVOURITES} />);
    await user.type(inWin().getByLabelText('Search the price list'), 'can');
    await user.click(screen.getByText('list changes'));
    expect(inWin().getByLabelText('Search the price list')).toHaveValue('can');
  });

  it('forgets a category that is gone, and does not reopen it when it comes back', async () => {
    const without = LIST.filter(item => item.category !== 'Pasticceria');
    const { user } = await open(<Changing first={LIST} then={without} />);
    await user.click(category('Pasticceria'));
    await user.click(screen.getByText('list changes'));
    expect(tiles()).toEqual(['Focaccia']);
    await user.click(screen.getByText('list changes'));
    expect(category('Pasticceria')).toHaveAttribute('aria-pressed', 'false');
    expect(tiles()).toEqual(['Focaccia']);
  });
});
