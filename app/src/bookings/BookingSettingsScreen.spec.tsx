import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { screenNameFor } from '../shell/sections';
import { fakeBookingsSource, priceListOf } from '../testing/fakeBookingsSource';
import type { FakeBookingsSource } from '../testing/fakeBookingsSource';
import { fakeFoodcostSource } from '../testing/fakeFoodcostSource';
import type { FakeFoodcostSource } from '../testing/fakeFoodcostSource';
import { renderApp } from '../testing/renderApp';
import { DEFAULT_SETTINGS, settingsChanges } from './bookingSettings';
import type { BookingSettings } from './bookingSettings';
import { parseBookingsPath } from './bookingsPath';

// «Impostazioni prenotazioni» (bookings settings, 18 Nov 2026): the phone, the reminder, the modes, the slots and the products
// the counter books (the price list that used to be published from Food cost). One Save writes the settings and publishes the list.

const LOAD = { timeout: 5000 };

const products = () => [
  { id: 'pPizza', name: 'Pizza di cipolla', sellingMode: 'weight', sellingPrice: 16, components: [{ recipeId: 'r1', qtyKg: 1 }] },
  { id: 'pCornetto', name: 'Cornetto', sellingMode: 'piece', sellingPrice: 1.5, components: [] },
  { id: 'pTorta', name: 'Torta', sellingMode: 'piece', sellingPrice: null, components: [] },
];
const recipes = () => [{ id: 'r1', name: 'Pizza', ingredients: [{ label: 'Farina' }, { label: 'Cipolla' }, { label: 'Acciughe' }] }];

function show(
  { settings = DEFAULT_SETTINGS, priceList = null, session = {} }: {
    settings?: BookingSettings; priceList?: Record<string, unknown> | null; session?: NonNullable<Parameters<typeof renderApp>[1]>['session'];
  } = {},
) {
  const bookings: FakeBookingsSource = fakeBookingsSource([], priceListOf((priceList?.items as Array<Record<string, unknown>> | undefined) ?? []), settings);
  const foodcost: FakeFoodcostSource = fakeFoodcostSource({ products: products(), recipes: recipes(), priceList });
  const view = renderApp('/bookings/settings', { session, data: { bookings: () => bookings, foodcost: () => foodcost } });
  return { ...view, bookings, foodcost };
}

const opened = () => screen.findByRole('heading', { level: 2, name: 'Booking settings' }, LOAD);
const question = (name: string) => screen.findByRole('alertdialog', { name }, LOAD);
const card = (name: string) => screen.getByRole('checkbox', { name });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the address', () => {
  it('/bookings/settings is the settings, named apart in the usage record', () => {
    expect(parseBookingsPath('settings')).toEqual({ kind: 'settings' });
    expect(screenNameFor('/bookings/settings')).toBe('bookings-settings');
  });

  it('⚠️ an employee who types the address is sent to the list', async () => {
    show({ session: { canManage: false, role: 'staff' } });
    await screen.findByRole('button', { name: 'New booking' }, LOAD);
    expect(screen.queryByRole('heading', { name: 'Booking settings' })).toBeNull();
  });

  it('the list\'s «Settings» button opens them, for whoever manages bookings', async () => {
    const { user, router } = show();
    await opened();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await opened();
  });

  it('Back from the settings hands the focus to the gear that opened them', async () => {
    const { user, router } = show();
    await opened();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
    const gear = await screen.findByRole('button', { name: 'Settings' });
    await user.click(gear);
    await opened();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Settings' })).toHaveFocus(); });
  });

  it('…and an employee has no «Settings» button', async () => {
    renderApp('/bookings', { session: { canManage: false, role: 'staff' }, data: { bookings: () => fakeBookingsSource() } });
    await screen.findByRole('button', { name: 'Receipt printer' }, LOAD);
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
  });
});

describe('the settings', () => {
  it('opens on today\'s behaviour for a venue that never saved them', async () => {
    show();
    await opened();
    expect(screen.getByRole('switch', { name: 'Ask for the phone number' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'WhatsApp reminder' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Bookings are' })).toHaveValue('both');
    expect(screen.getByRole('combobox', { name: 'First slot from' })).toHaveValue('');
    expect(screen.getByText('No slots: the form asks for the exact time.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Slips per piece' })).toBeChecked();
  });

  it('⚠️ waits for the server: a phone with no copy is never offered the defaults to save over the real settings', async () => {
    const bookings = fakeBookingsSource([], undefined, { ...DEFAULT_SETTINGS, askPhone: false });
    bookings.holdSettings();
    renderApp('/bookings/settings', { data: { bookings: () => bookings, foodcost: () => fakeFoodcostSource({ products: products() }) } });
    expect(await screen.findByText('Waiting for the settings from the server — this needs a connection.', {}, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    bookings.releaseSettings();
    await opened();
    expect(screen.getByRole('switch', { name: 'Ask for the phone number' })).not.toBeChecked();
  });

  it('⚠️ the reminder needs the phone: with the phone off it is off and cannot be switched, and its «?» says why', async () => {
    const { user } = show();
    await opened();
    await user.click(screen.getByRole('switch', { name: 'Ask for the phone number' }));
    const reminder = screen.getByRole('switch', { name: 'WhatsApp reminder' });
    expect(reminder).not.toBeChecked();
    expect(reminder).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /WhatsApp reminder/ }));
    expect(screen.getByText(/It needs the phone number/)).toBeVisible();
  });

  it('the slots: half hours, the resulting chips, the last one never past closing', async () => {
    const { user } = show();
    await opened();
    await user.selectOptions(screen.getByRole('combobox', { name: 'First slot from' }), '08:00');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Last slot until' }), '10:30');
    const chips = within(screen.getByRole('list', { name: 'The form’s slots' })).getAllByRole('listitem').map(li => li.textContent);
    expect(chips).toEqual(['08:00–09:00', '09:00–10:00', '10:00–10:30']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Length of a slot' }), '120');
    expect(within(screen.getByRole('list', { name: 'The form’s slots' })).getAllByRole('listitem').map(li => li.textContent))
      .toEqual(['08:00–10:00', '10:00–10:30']);
  });

  it('saves after a question: the settings written, the limit read, leaving to the list', async () => {
    const { user, bookings, foodcost, router } = show();
    await opened();
    await user.click(screen.getByRole('switch', { name: 'Ask for the phone number' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Bookings are' }), 'pickup');
    await user.selectOptions(screen.getByRole('combobox', { name: 'First slot from' }), '08:00');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Last slot until' }), '13:00');
    await user.type(screen.getByRole('textbox', { name: 'Bookings per slot' }), '12');
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(bookings.saveSettings).toHaveBeenCalledTimes(1); });
    expect(vi.mocked(bookings.saveSettings).mock.calls[0]?.[0]).toEqual({
      ...DEFAULT_SETTINGS, askPhone: false, modes: 'pickup', slotFirst: '08:00', slotLast: '13:00', slotLimit: 12,
    });
    // Nothing about the products changed: nothing is published.
    expect(foodcost.publishPriceList).not.toHaveBeenCalled();
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
  });

  it('refuses a limit that is not a whole number from 1 to 999', async () => {
    const { user, bookings } = show();
    await opened();
    await user.type(screen.getByRole('textbox', { name: 'Bookings per slot' }), '0');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A whole number from 1 to 999, or empty.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(bookings.saveSettings).not.toHaveBeenCalled();
  });

  it('⚠️ leaving with changes asks first', async () => {
    const { user, router } = show();
    await opened();
    await user.click(screen.getByRole('switch', { name: 'Slips per piece' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(within(await question('Discard changes?')).getByRole('button', { name: 'Cancel' }));
    expect(router.state.location.pathname).toBe('/bookings/settings');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(within(await question('Discard changes?')).getByRole('button', { name: 'Discard' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/bookings'); });
  });
});

describe('the products', () => {
  it('one card per product with a selling price, and a line for each product without one', async () => {
    show();
    await opened();
    expect(card('Cornetto')).not.toBeChecked();
    expect(card('Pizza di cipolla')).not.toBeChecked();
    expect(screen.getByText('Torta is not on the list: in Food cost it has no selling price.')).toBeInTheDocument();
  });

  it('⚠️ publishes on Save: favourite, per piece, weights, and the recipe\'s ingredients pre-filled then unticked', async () => {
    const { user, foodcost } = show();
    await opened();
    await user.click(card('Pizza di cipolla'));
    await user.click(screen.getByRole('button', { name: 'Favourite: Pizza di cipolla' }));
    expect(screen.getByRole('button', { name: 'Favourite: Pizza di cipolla' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('switch', { name: 'Ask per piece: Pizza di cipolla' }));
    // Weights.
    await user.click(screen.getByRole('button', { name: 'Add weights' }));
    const weights = await screen.findByRole('dialog', { name: 'Weights of Pizza di cipolla' });
    await user.type(within(weights).getByRole('textbox', { name: 'Weight' }), '800 g');
    await user.click(within(weights).getByRole('button', { name: 'Add' }));
    await user.type(within(weights).getByRole('textbox', { name: 'Weight' }), '1,5{Enter}');
    await user.type(within(weights).getByRole('textbox', { name: 'Weight' }), 'heavy');
    await user.click(within(weights).getByRole('button', { name: 'Add' }));
    expect(within(weights).getByText('A weight from 1 g to 50 kg, like 800 g or 1.5 kg.')).toBeInTheDocument();
    await user.clear(within(weights).getByRole('textbox', { name: 'Weight' }));
    await user.click(within(weights).getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Weights: 800 g · 1.5 kg' })).toBeInTheDocument();
    // Removable: pre-filled from the recipe when it was ticked; the basic one unticked.
    await user.click(screen.getByRole('button', { name: 'Can be left out: Farina, Cipolla, Acciughe' }));
    const removable = await screen.findByRole('dialog', { name: 'What can be left out of Pizza di cipolla' });
    await user.click(within(removable).getByRole('checkbox', { name: 'Farina' }));
    await user.click(within(removable).getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Can be left out: Cipolla, Acciughe' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    const ask = await question('Save the settings?');
    expect(ask).toHaveTextContent('the counter books the ticked products at these prices');
    await user.click(within(ask).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(foodcost.publishPriceList).toHaveBeenCalledTimes(1); });
    expect(vi.mocked(foodcost.publishPriceList).mock.calls[0]?.[0]).toEqual([{
      productId: 'pPizza', name: 'Pizza di cipolla', price: 16, per: 'kg',
      favourite: true, perPiece: true, weights: [0.8, 1.5], removable: ['Cipolla', 'Acciughe'],
      // Sold by the kilo: the card's one line is 1 kg of r1, which loses nothing, so 1 kg comes out. 1000 g ÷ 1 kg = 1000 g a kilo.
      makes: [{ recipeId: 'r1', grams: 1000 }],
    }]);
  });

  it('starts from what is published; the per-piece column goes with the master switch', async () => {
    const { user } = show({ priceList: { items: [{ productId: 'pCornetto', name: 'Cornetto', price: 1.5, per: 'piece', perPiece: true }] } });
    await opened();
    expect(card('Cornetto')).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Ask per piece: Cornetto' })).toBeChecked();
    await user.click(screen.getByRole('switch', { name: 'Slips per piece' }));
    expect(screen.queryByRole('switch', { name: 'Ask per piece: Cornetto' })).toBeNull();
    expect(screen.queryByText('Ask per piece')).toBeNull();
  });

  it('⚠️ a Save that changed only a setting publishes nothing: no recipe list slipped into a product never chosen', async () => {
    const { user, foodcost, bookings } = show({
      priceList: { items: [{ productId: 'pPizza', name: 'Pizza di cipolla', price: 16, per: 'kg', makes: [{ recipeId: 'r1', grams: 1000 }] }] },
    });
    await opened();
    expect(screen.getByRole('button', { name: 'Choose what can be left out' })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Ask for the phone number' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(bookings.saveSettings).toHaveBeenCalledTimes(1); });
    expect(foodcost.publishPriceList).not.toHaveBeenCalled();
  });

  it('says when a price changed in Food cost since the last publish', async () => {
    show({ priceList: { items: [{ productId: 'pCornetto', name: 'Cornetto', price: 1.2, per: 'piece' }] } });
    await opened();
    expect(screen.getByText('Some products changed in Food cost (name, price, category or recipe): save to update the counter.')).toBeInTheDocument();
  });

  it('⚠️ read only, with who can change them, for a venue whose Food cost is off', async () => {
    const { user, foodcost } = show({
      priceList: { items: [{ productId: 'pCornetto', name: 'Cornetto', price: 1.5, per: 'piece', favourite: true }] },
      session: { location: { name: 'Test', sections: { foodcost: false } } },
    });
    await opened();
    expect(screen.getByText('Only whoever runs Food cost can change the products.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Cornetto' })).toBeNull();
    expect(screen.getByText('Cornetto')).toBeInTheDocument();
    expect(foodcost.watchProducts).not.toHaveBeenCalled();
    await user.click(screen.getByRole('switch', { name: 'Slips per piece' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(screen.queryByRole('heading', { name: 'Booking settings' })).toBeNull(); });
    expect(foodcost.publishPriceList).not.toHaveBeenCalled();
  });

  it('the «Da aggiungere» list: rows, add, remove, saved with the settings', async () => {
    const { user, bookings } = show();
    await opened();
    await user.type(screen.getByRole('textbox', { name: 'New extra' }), 'Candeline{Enter}');
    await user.type(screen.getByRole('textbox', { name: 'New extra' }), 'Scritta');
    await user.click(screen.getAllByRole('button', { name: 'Add' }).at(-1) as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Remove Candeline' }));
    // The focus goes to the add field, never to the page.
    expect(screen.getByRole('textbox', { name: 'New extra' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(bookings.saveSettings).toHaveBeenCalledTimes(1); });
    expect(vi.mocked(bookings.saveSettings).mock.calls[0]?.[0].extras).toEqual(['Scritta']);
  });

  describe('the grams of each extra', () => {
    const stored: BookingSettings = {
      ...DEFAULT_SETTINGS,
      extras: ['Acciughe', 'Olive', 'Candeline'],
      extraGrams: [{ name: 'Acciughe', grams: 80 }, { name: 'Olive', grams: 120 }],
    };
    const grams = (name: string) => screen.getByRole('textbox', { name: `Grams of ${name}` });
    const save = async (user: ReturnType<typeof show>['user']) => {
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
    };
    // What the merge write sends: only what differs from what the screen opened on.
    const written = async (bookings: FakeBookingsSource) => {
      await waitFor(() => { expect(bookings.saveSettings).toHaveBeenCalledTimes(1); });
      const [next, previous] = vi.mocked(bookings.saveSettings).mock.calls[0] as [BookingSettings, BookingSettings];
      return settingsChanges(previous, next);
    };

    it('shows the stored grams under «Per 1.5 kg», an extra without them empty', async () => {
      show({ settings: stored });
      await opened();
      expect(screen.getByText('Per 1.5 kg')).toBeInTheDocument();
      expect(within(screen.getByRole('list', { name: 'To add' })).getAllByRole('listitem')).toHaveLength(3);
      expect(grams('Acciughe')).toHaveValue('80');
      expect(grams('Olive')).toHaveValue('120');
      expect(grams('Candeline')).toHaveValue('');
      expect(grams('Candeline')).toHaveAttribute('inputmode', 'numeric');
      expect(screen.queryByText('Not saved')).toBeNull();
    });

    it('typing keeps only digits, and Save writes only the grams', async () => {
      const { user, bookings } = show({ settings: stored });
      await opened();
      await user.type(grams('Candeline'), '1,5 a');
      expect(grams('Candeline')).toHaveValue('15');
      await save(user);
      expect(await written(bookings)).toEqual({
        fields: { extraGrams: [{ name: 'Acciughe', grams: 80 }, { name: 'Olive', grams: 120 }, { name: 'Candeline', grams: 15 }] },
        cleared: [],
      });
    });

    it('a cleared box writes the list without that extra', async () => {
      const { user, bookings } = show({ settings: stored });
      await opened();
      await user.clear(grams('Acciughe'));
      await save(user);
      expect(await written(bookings)).toEqual({ fields: { extraGrams: [{ name: 'Olive', grams: 120 }] }, cleared: [] });
    });

    it.each(['0', '5001'])('%s blocks the Save: the error under the row and the focus in the box', async wrong => {
      const { user, bookings } = show({ settings: stored });
      await opened();
      await user.clear(grams('Olive'));
      await user.type(grams('Olive'), wrong);
      expect(screen.getByText('Not saved')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('From 1 to 5000 g')).toBeInTheDocument();
      expect(grams('Olive')).toHaveFocus();
      expect(grams('Olive')).toHaveAttribute('aria-invalid', 'true');
      expect(grams('Olive')).toHaveAccessibleDescription('From 1 to 5000 g');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(bookings.saveSettings).not.toHaveBeenCalled();
      await user.clear(grams('Olive'));
      await user.type(grams('Olive'), '5000');
      expect(screen.queryByText('From 1 to 5000 g')).toBeNull();
    });

    it('removing an extra removes its grams and keeps the others\', also when it is added again', async () => {
      const { user, bookings } = show({ settings: stored });
      await opened();
      await user.click(screen.getByRole('button', { name: 'Remove Acciughe' }));
      expect(grams('Olive')).toHaveValue('120');
      await user.type(screen.getByRole('textbox', { name: 'New extra' }), 'Acciughe{Enter}');
      expect(grams('Acciughe')).toHaveValue('');
      expect(grams('Olive')).toHaveValue('120');
      await save(user);
      expect(await written(bookings)).toEqual({
        fields: { extras: ['Olive', 'Candeline', 'Acciughe'], extraGrams: [{ name: 'Olive', grams: 120 }] },
        cleared: [],
      });
    });

    it('a new extra, then its grams', async () => {
      const { user, bookings } = show();
      await opened();
      await user.type(screen.getByRole('textbox', { name: 'New extra' }), 'Provola{Enter}');
      await user.type(grams('Provola'), '200');
      await save(user);
      expect(await written(bookings)).toEqual({
        fields: { extras: ['Provola'], extraGrams: [{ name: 'Provola', grams: 200 }] },
        cleared: [],
      });
    });

    it('leaving with an unsaved figure asks', async () => {
      const { user, router, bookings } = show({ settings: stored });
      await opened();
      await user.type(grams('Candeline'), '10');
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(within(await question('Discard changes?')).getByRole('button', { name: 'Cancel' }));
      expect(router.state.location.pathname).toBe('/bookings/settings');
      expect(grams('Candeline')).toHaveValue('10');
      expect(bookings.saveSettings).not.toHaveBeenCalled();
    });

    it('reads in Italian, the piece with a comma', async () => {
      renderApp('/bookings/settings', { lang: 'it', data: { bookings: () => fakeBookingsSource([], undefined, stored), foodcost: () => fakeFoodcostSource({ products: products() }) } });
      await screen.findByRole('heading', { level: 2, name: 'Impostazioni prenotazioni' }, LOAD);
      expect(screen.getByText('Per 1,5 kg')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Grammi di Acciughe' })).toHaveValue('80');
    });
  });

  it('reads in Italian', async () => {
    renderApp('/bookings/settings', { lang: 'it', data: { bookings: () => fakeBookingsSource(), foodcost: () => fakeFoodcostSource({ products: products() }) } });
    await screen.findByRole('heading', { level: 2, name: 'Impostazioni prenotazioni' }, LOAD);
    expect(screen.getByRole('switch', { name: 'Chiedi il numero di telefono' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Le prenotazioni sono' })).toBeInTheDocument();
    expect(screen.getByText('Torta non è nell’elenco: in Food cost non ha un prezzo di vendita.')).toBeInTheDocument();
  });
});

describe('the categories and what a product is made of', () => {
  // The bread is made from its recipe (its category is the recipe's), the cornetto holds a category card's id, the biscuit nothing.
  const book = () => ({
    products: [
      { id: 'recipe-r1', name: 'Pagnotta', sellingMode: 'weight', sellingPrice: 6, components: [{ recipeId: 'r1', qtyKg: 1 }] },
      { id: 'pCornetto', name: 'Cornetto', sellingMode: 'piece', sellingPrice: 1.5, categoryId: 'cDolci', components: [] },
      { id: 'pBiscotto', name: 'Biscotto', sellingMode: 'piece', sellingPrice: 0.5, components: [] },
    ],
    recipes: [{ id: 'r1', name: 'Pagnotta', category: 'Pane', ingredients: [] }],
    categories: [{ id: 'cDolci', name: 'dolci', rank: 1 }],
    recipeCategories: ['Pane', 'Dolci'],
  });
  const ticked = { name: 'Pagnotta', productId: 'recipe-r1', price: 6, per: 'kg' };
  function open(priceList: Record<string, unknown> | null, refuseRecipes = false) {
    const items = (priceList?.items as Array<Record<string, unknown>> | undefined) ?? [];
    const bookings = fakeBookingsSource([], priceListOf(items), DEFAULT_SETTINGS);
    const foodcost = fakeFoodcostSource({ ...book(), priceList });
    foodcost.refuse.recipes = refuseRecipes;
    return { ...renderApp('/bookings/settings', { data: { bookings: () => bookings, foodcost: () => foodcost } }), foodcost };
  }
  const save = async (user: ReturnType<typeof open>['user']) => {
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await question('Save the settings?')).getByRole('button', { name: 'Save' }));
  };
  const published = (foodcost: FakeFoodcostSource) => (vi.mocked(foodcost.publishPriceList).mock.calls[0]?.[0] ?? []) as Array<Record<string, unknown>>;

  it('publishes the category of a card made from a recipe and of one with a category, and none without', async () => {
    const { user, foodcost } = open(null);
    await opened();
    await screen.findByRole('heading', { level: 4, name: 'Pane' }, LOAD);
    for (const name of ['Pagnotta', 'Cornetto', 'Biscotto']) await user.click(card(name));
    await save(user);
    await waitFor(() => { expect(foodcost.publishPriceList).toHaveBeenCalledTimes(1); });
    const byName = new Map(published(foodcost).map(item => [item.name, item]));
    expect(byName.get('Pagnotta')?.category).toBe('Pane');
    expect(byName.get('Cornetto')?.category).toBe('Dolci');
    expect(byName.get('Biscotto')).not.toHaveProperty('category');
  });

  it('⚠️ with the recipes refused, a Save that ticks another product keeps the published category and makes', async () => {
    const kept = { ...ticked, category: 'Pane', makes: [{ recipeId: 'r1', grams: 750 }] };
    const { user, foodcost } = open({ items: [kept] }, true);
    await opened();
    await user.click(card('Biscotto'));
    await save(user);
    await waitFor(() => { expect(foodcost.publishPriceList).toHaveBeenCalledTimes(1); });
    expect(published(foodcost).find(item => item.productId === 'recipe-r1')).toMatchObject({ category: 'Pane', makes: kept.makes });
  });

  it('⚠️ a list published before these fields says it changed, and Save publishes them', async () => {
    const { user, foodcost } = open({ items: [ticked] });
    await opened();
    expect(await screen.findByText('Some products changed in Food cost (name, price, category or recipe): save to update the counter.', {}, LOAD)).toBeInTheDocument();
    await screen.findByRole('heading', { level: 4, name: 'Pane' }, LOAD);
    await save(user);
    await waitFor(() => { expect(foodcost.publishPriceList).toHaveBeenCalledTimes(1); });
    expect(published(foodcost)[0]).toMatchObject({ category: 'Pane', makes: [{ recipeId: 'r1', grams: 1000 }] });
  });

  it('lists the cards under their categories, in order, «Other» last', async () => {
    open(null);
    await opened();
    await screen.findByRole('heading', { level: 4, name: 'Pane' }, LOAD);
    expect(screen.getAllByRole('heading', { level: 4 }).map(h => h.textContent)).toEqual(['Dolci', 'Pane', 'Other']);
    const under = (name: string) => within(screen.getByRole('list', { name })).getAllByRole('checkbox');
    expect(under('Dolci')).toEqual([card('Cornetto')]);
    expect(under('Pane')).toEqual([card('Pagnotta')]);
    expect(under('Other')).toEqual([card('Biscotto')]);
  });

  it('⚠️ waits for the server on the words too: a copy on this device never decides what is published', async () => {
    const foodcost = fakeFoodcostSource({ ...book(), priceList: null });
    let answer: (fromServer: boolean) => void = () => undefined;
    vi.mocked(foodcost.watchRecipeCategories).mockImplementation(onChange => {
      answer = fromServer => { onChange(fromServer ? ['Pane', 'Dolci'] : ['Vecchia'], { fromServer }); };
      return () => undefined;
    });
    renderApp('/bookings/settings', { data: { bookings: () => fakeBookingsSource([], priceListOf([]), DEFAULT_SETTINGS), foodcost: () => foodcost } });
    await waitFor(() => { expect(foodcost.watchRecipeCategories).toHaveBeenCalled(); }, LOAD);
    await act(async () => { answer(false); await Promise.resolve(); });
    expect(screen.queryByRole('checkbox', { name: 'Pagnotta' })).toBeNull();
    act(() => { answer(true); });
    expect(await screen.findByRole('heading', { level: 4, name: 'Pane' }, LOAD)).toBeInTheDocument();
  });
});
