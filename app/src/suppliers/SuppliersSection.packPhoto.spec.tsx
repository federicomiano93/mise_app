import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { it as italian } from '../i18n/it';
import { isBusy } from '../session/busy';
import { fakeSuppliersSource } from '../testing/fakeSuppliersSource';
import type { FakeSuppliersSource } from '../testing/fakeSuppliersSource';
import { LOAD, item, renderSuppliers, supplier } from '../testing/renderSuppliers';

// «Ingredients & suppliers», step 3e-8: filling an ingredient's list, allergens and nutrition from a photo of the packet — the
// venue's switch, the button, the sheet (camera, gallery, five at most, offline, every answer) and what «Use on the card» writes:
// the WORKING COPY only, never «I have checked». The reader is a fake: nothing here can spend money.

beforeAll(async () => { await import('./SuppliersSection'); }, 60_000);

const inTheAir: Answer[] = [];

beforeEach(() => { window.localStorage.clear(); });
afterEach(async () => {
  await act(async () => { inTheAir.splice(0).forEach(call => { call.reject(new Error('the test is over')); }); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

const GB_ON = { country: 'GB', packPhoto: true };
const IT_ON = { country: 'IT', packPhoto: true };
const SUPPLIERS = [supplier('s-alp', { name: 'Alpine Mills Ltd' })];
const base = { supplierId: 's-alp', weight: '', unit: 'kg', category: 'Bakery' };
const PLAIN = item('i-plain', { name: 'Flour', ...base });
const DECLARED = item('i-declared', {
  name: 'Cream', ...base, allergens: ['milk'], mayContain: [], allergensCheckedAt: '2026-01-01T09:00:00.000Z',
  packIngredients: 'Cream (milk)', nutrition: { kcal: 0, fat: 12.5 },
});
const VERIFIED = item('i-verified', { name: 'Salt', ...base, allergens: [], mayContain: [], allergensCheckedAt: '2026-02-02T09:00:00.000Z' });
const BOX = item('i-box', { name: 'Cake box', kind: 'packaging', supplierId: 's-alp' });
const seeded = (): FakeSuppliersSource => fakeSuppliersSource({ suppliers: SUPPLIERS, ingredients: [PLAIN, DECLARED, VERIFIED, BOX] });

type Answer = { resolve: (value: unknown) => void; reject: (error: unknown) => void; images: { mediaType: string; data: string }[] };

function reader() {
  const calls: Answer[] = [];
  const readPack = vi.fn((images: Answer['images']) => new Promise<unknown>((resolve, reject) => {
    const call = { resolve, reject, images };
    calls.push(call);
    inTheAir.push(call);
  }));
  type Switch = { resolve: () => void; reject: (error: unknown) => void };
  const switches: Switch[] = [];
  const setPackPhoto = vi.fn((_enabled: boolean) => new Promise<unknown>((resolve, reject) => {
    switches.push({ resolve: () => { resolve({ ok: true }); }, reject });
  }));
  return { calls, readPack, setPackPhoto, switches };
}

// A device with a camera that can decode: every photograph is a few bytes.
function stubCamera() {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4000, height: 3000, close: () => undefined }) as unknown as ImageBitmap));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: () => undefined }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => `data:image/jpeg;base64,${'A'.repeat(1000)}`);
}
const file = (name = 'pack.jpg') => new File(['x'], name, { type: 'image/jpeg' });

const FULL = { kj: 1500, kcal: 360, fat: 1.2, saturates: 0.3, carbs: 72, sugars: 0, protein: 11, salt: 0.01 };
const BOTH = { ok: true, text: 'Farina di GRANO tenero, latte, sale.', notes: { truncated: false }, nutrition: { per: '100g', values: FULL } };

type Options = { location?: Record<string, unknown>; lang?: 'en' | 'it'; session?: Record<string, unknown>; source?: FakeSuppliersSource };

async function open(path: string, { location = GB_ON, lang = 'en', session = {}, source = seeded() }: Options = {}) {
  stubCamera();
  const pack = reader();
  const view = renderSuppliers(path, {
    source, lang, session: { location, ...(lang === 'it' ? { language: 'it' } : {}), ...session }, data: { packPhoto: () => pack },
  });
  const region = within(await screen.findByRole('region', { name: /^(Edit|New|Modifica|Nuovo) (ingredient|ingrediente|packaging|imballaggio)$/ }, LOAD));
  return { ...view, pack, source, region };
}
type View = Awaited<ReturnType<typeof open>>;

const FILL = { en: 'Fill from a photo', it: 'Compila da una foto' };
const doorOf = (region: View['region'], lang: 'en' | 'it' = 'en') => region.getByRole('button', { name: FILL[lang] });
async function openSheet(view: View, lang: 'en' | 'it' = 'en') {
  await view.user.click(doorOf(view.region, lang));
  return within(await screen.findByRole('dialog', { name: FILL[lang] }));
}
const answer = async (call: Answer | undefined, value: unknown) => { await act(async () => { call?.resolve(value); }); };

async function takeAndRead(view: View, sheet: ReturnType<typeof within>, lang: 'en' | 'it' = 'en') {
  const words = lang === 'it' ? { take: 'Scatta foto', read: 'Leggi' } : { take: 'Take a photo', read: 'Read' };
  await view.user.upload(sheet.getByLabelText(words.take), file());
  await sheet.findByRole('img');
  await view.user.click(sheet.getByRole('button', { name: words.read }));
}

describe('the venue’s switch in Settings', () => {
  async function openSettings(location: Record<string, unknown> = { country: 'GB' }) {
    const pack = reader();
    const view = renderSuppliers('/suppliers/settings', { source: seeded(), session: { location }, data: { packPhoto: () => pack } });
    const region = within(await screen.findByRole('region', { name: 'Settings' }, LOAD));
    const sw = () => region.getByRole('switch', { name: 'Read a packet from a photo' });
    return { ...view, pack, region, sw };
  }

  it.each([[undefined], [false], ['true'], [1], [null], [{}]])('⚠️ is OFF unless the venue says a literal true (%s is not)', async packPhoto => {
    const { sw } = await openSettings({ country: 'GB', packPhoto });
    expect(sw()).not.toBeChecked();
  });

  it('is ON when the venue says true, and is the third switch of the ingredient card', async () => {
    const { sw, region } = await openSettings(GB_ON);
    expect(sw()).toBeChecked();
    expect(region.getAllByRole('switch')).toHaveLength(3);
  });

  it('⚠️ is not drawn for the kitchen owner (the server refuses it): canManageVenue, not canManage', async () => {
    renderSuppliers('/suppliers/settings', {
      source: seeded(), session: { location: GB_ON, role: 'owner-kitchen', canManage: true, canManageVenue: false, isOwner: false },
    });
    await screen.findByRole('region', { name: 'Settings' }, LOAD);
    expect(screen.queryByRole('switch', { name: 'Read a packet from a photo' })).not.toBeInTheDocument();
  });

  it('asks on the way ON, with the cost; Cancel changes nothing', async () => {
    const { user, pack, sw, store } = await openSettings();
    await user.click(sw());
    const dialog = await screen.findByRole('alertdialog', { name: 'Switch it on?' });
    expect(within(dialog).getByText(/Each photo costs a few pence of the reading service\. You can switch it off whenever you like/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(pack.setPackPhoto).not.toHaveBeenCalled();
    expect(store.refreshLocation).not.toHaveBeenCalled();
    expect(sw()).not.toBeChecked();
  });

  it('on yes: the function is called, THEN the venue is read again, and the switch shows it', async () => {
    const { user, pack, sw, store } = await openSettings();
    await user.click(sw());
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Switch on' }));
    await waitFor(() => { expect(pack.setPackPhoto).toHaveBeenCalledWith(true); });
    expect(store.refreshLocation).not.toHaveBeenCalled();
    expect(isBusy()).toBe(true);
    await act(async () => { pack.switches[0]?.resolve(); });
    await waitFor(() => { expect(store.refreshLocation).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(sw()).toBeChecked(); });
    expect(isBusy()).toBe(false);
  });

  it('⚠️ never asks on the way OFF', async () => {
    const { user, pack, sw } = await openSettings(GB_ON);
    await user.click(sw());
    await waitFor(() => { expect(pack.setPackPhoto).toHaveBeenCalledWith(false); });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await act(async () => { pack.switches[0]?.resolve(); });
    await waitFor(() => { expect(sw()).not.toBeChecked(); });
  });

  it('a refusal is said in the person’s language and the venue is read again', async () => {
    const { user, pack, sw, store } = await openSettings();
    await user.click(sw());
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Switch on' }));
    await waitFor(() => { expect(pack.setPackPhoto).toHaveBeenCalled(); });
    await act(async () => { pack.switches[0]?.reject(Object.assign(new Error('Only an owner or a manager can change that.'), { code: 'functions/permission-denied' })); });
    const notice = await screen.findByRole('alertdialog');
    expect(within(notice).getByText('Only an owner or a manager can change this.')).toBeInTheDocument();
    await user.click(within(notice).getByRole('button', { name: 'OK' }));
    expect(sw()).not.toBeChecked();
    expect(store.refreshLocation).toHaveBeenCalled();
  });
});

describe('the button on the card', () => {
  it('is drawn when the switch is on, at the top, OUTSIDE every fold, with the camera icon', async () => {
    const { region } = await open('/suppliers/ingredient/i-plain');
    const door = doorOf(region);
    expect(door).toBeVisible();
    expect(door.closest('[hidden]')).toBeNull();
    expect(door.querySelector('svg')).not.toBeNull();
    const first = region.getByRole('button', { name: /^Ingredient list/ });
    expect(door.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([[undefined], [false], ['true'], [1]])('⚠️ is NOT drawn unless the switch is a literal true (%s)', async packPhoto => {
    const { region } = await open('/suppliers/ingredient/i-plain', { location: { country: 'GB', packPhoto } });
    expect(region.queryByRole('button', { name: FILL.en })).not.toBeInTheDocument();
  });

  it('is not drawn on packaging, nor when both allergens and nutrition are off; one of them is enough', async () => {
    const box = await open('/suppliers/ingredient/i-box');
    expect(box.region.queryByRole('button', { name: FILL.en })).not.toBeInTheDocument();
    cleanup();
    const none = await open('/suppliers/ingredient/i-plain', { location: { ...GB_ON, showAllergens: false, showNutrition: false } });
    expect(none.region.queryByRole('button', { name: FILL.en })).not.toBeInTheDocument();
    cleanup();
    const one = await open('/suppliers/ingredient/i-plain', { location: { ...GB_ON, showAllergens: false } });
    expect(doorOf(one.region)).toBeInTheDocument();
  });

  it('is not drawn on a new-ingredient card made from a recipe row (the overlay): only the section’s own card has it', async () => {
    const src = (await import('./CreateIngredientOverlay.tsx?raw')).default as string;
    expect(src).not.toMatch(/packPhoto/);
  });

  it('follows the switch when it is thrown while the card is open', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    expect(doorOf(view.region)).toBeInTheDocument();
    act(() => { view.store.set({ location: { country: 'GB', packPhoto: false } }); });
    await waitFor(() => { expect(view.region.queryByRole('button', { name: FILL.en })).not.toBeInTheDocument(); });
  });
});

describe('the sheet', () => {
  it('opens over the untouched card: what was typed survives, the focus goes in and comes back to the button', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    await view.user.type(view.region.getByRole('textbox', { name: 'Name in lists' }), 'x');
    const door = doorOf(view.region);
    const sheet = await openSheet(view);
    await waitFor(() => { expect(sheet.getByRole('heading', { name: FILL.en })).toHaveFocus(); });
    await view.user.click(sheet.getByRole('button', { name: 'Close' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(view.region.getByRole('textbox', { name: 'Name in lists' })).toHaveValue('x');
    await waitFor(() => { expect(door).toHaveFocus(); });
  });

  it('has a camera input and a gallery input, accepting the three formats, and Read waits for a photo', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    const camera = sheet.getByLabelText('Take a photo') as HTMLInputElement;
    const gallery = sheet.getByLabelText('From gallery') as HTMLInputElement;
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(gallery.getAttribute('capture')).toBeNull();
    expect(camera.accept).toBe('image/jpeg,image/png,image/webp');
    expect(gallery.accept).toBe('image/jpeg,image/png,image/webp');
    expect(sheet.getByRole('button', { name: 'Read' })).toBeDisabled();
  });

  it('takes photos from the camera AND the gallery, shows thumbnails with a remove each, and stops at five', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await view.user.upload(sheet.getByLabelText('Take a photo'), file('a.jpg'));
    await view.user.upload(sheet.getByLabelText('From gallery'), [file('b.jpg'), file('c.jpg')]);
    await waitFor(() => { expect(sheet.getAllByRole('img')).toHaveLength(3); });
    expect(sheet.getByRole('img', { name: 'Photo 3' })).toBeInTheDocument();
    expect(sheet.getAllByRole('button', { name: /^Remove photo \d$/ })).toHaveLength(3);
    await view.user.upload(sheet.getByLabelText('From gallery'), [file('d.jpg'), file('e.jpg'), file('f.jpg')]);
    await waitFor(() => { expect(sheet.getAllByRole('img')).toHaveLength(5); });
    expect(sheet.getByText('Up to 5 photos at a time.')).toBeInTheDocument();
    expect(sheet.getByLabelText('Take a photo')).toBeDisabled();
    await view.user.click(sheet.getAllByRole('button', { name: /^Remove photo \d$/ })[0]!);
    expect(sheet.getAllByRole('img')).toHaveLength(4);
    expect(sheet.getByLabelText('Take a photo')).toBeEnabled();
  });

  it('⚠️ offline is said BEFORE the call', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await takeAndRead(view, sheet);
    expect(await sheet.findByText(/No connection/)).toBeInTheDocument();
    expect(view.pack.readPack).not.toHaveBeenCalled();
  });

  it('sends the photographs, holds the busy mark for the call, and says it is reading', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.readPack).toHaveBeenCalledTimes(1); });
    expect(view.pack.calls[0]?.images).toHaveLength(1);
    expect(view.pack.calls[0]?.images[0]?.mediaType).toBe('image/jpeg');
    expect(isBusy()).toBe(true);
    expect(await sheet.findByText(/Reading the packet/)).toBeInTheDocument();
    await answer(view.pack.calls[0], BOTH);
    expect(isBusy()).toBe(false);
  });

  it.each([
    ['person-limit', 'You have read a lot of photos today.'],
    ['venue-limit', 'This venue has read a lot of photos today.'],
    ['photo-off', 'Reading a packet from a photo is switched off for this venue.'],
    ['not-allowed', 'You cannot change products in this venue.'],
    ['too-slow', 'Reading took too long'],
    ['read-failed', 'The photo could not be read. Try again.'],
  ])('a refused or failed call («%s») says its own sentence, never the server’s', async (key, words) => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await act(async () => { view.pack.calls[0]?.reject(Object.assign(new Error('English from the server'), { code: 'functions/internal', details: { key } })); });
    expect(await sheet.findByText(new RegExp(words))).toBeInTheDocument();
    expect(sheet.queryByText(/English from the server/)).not.toBeInTheDocument();
    expect(isBusy()).toBe(false);
  });

  it('«nothing readable» is an answer, not a failure: its own sentence, the photos still there to retake', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: false, reason: 'nothing-readable' });
    expect(await sheet.findByText(/No ingredient list or nutrition table was found/)).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Read' })).toBeEnabled();
  });
});

describe('what was read, and what «Use on the card» writes', () => {
  const pack = (region: View['region']) => region.getByRole('textbox', { name: 'The ingredient list printed on the pack', hidden: true });
  const nutBox = (region: View['region'], name: string) => region.getByRole('textbox', { name, hidden: true });

  it('an empty card: both halves are ticked, the text and the figures are shown, «—» for the ones not read', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ...BOTH, nutrition: { per: '100g', values: { ...FULL, saturates: null } } });
    const list = await sheet.findByRole('checkbox', { name: 'Ingredient list' });
    const table = sheet.getByRole('checkbox', { name: 'Nutrition per 100 g' });
    expect(list).toBeChecked();
    expect(table).toBeChecked();
    expect(sheet.getByText('Farina di GRANO tenero, latte, sale.')).toHaveAttribute('translate', 'no');
    expect(sheet.getByText('of which saturates (g)').parentElement).toHaveTextContent('—');
    expect(sheet.getByText('Energy (kcal)').parentElement).toHaveTextContent('360');
    expect(sheet.getByText('Photo read. Choose what to use.').closest('[role="status"]')).not.toBeNull();
    expect(sheet.getByRole('button', { name: 'Take the photo again' })).toBeInTheDocument();
    expect(sheet.queryByText('The card already has one')).not.toBeInTheDocument();
  });

  it('⚠️ Use fills the working copy: the text, the ticks the text proposes, the figures — and NEVER «I have checked» nor a stamp', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], BOTH);
    await view.user.click(await sheet.findByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    const { region } = view;
    expect(pack(region)).toHaveValue('Farina di GRANO tenero, latte, sale.');
    expect(nutBox(region, 'Energy (kcal)')).toHaveValue('360');
    expect(nutBox(region, 'of which sugars (g)')).toHaveValue('0');
    expect(nutBox(region, 'Salt (g)')).toHaveValue('0.01');
    // The proposal ran AT ONCE (no 450 ms wait): milk is ticked, the check is not.
    expect(region.getByRole('checkbox', { name: 'Milk has', hidden: true })).toBeChecked();
    expect(region.getByRole('checkbox', { name: 'I have checked the supplier’s specification', hidden: true })).not.toBeChecked();
    expect((await region.findByText('Filled in from the photo. Check it, then Save.')).closest('[role="status"]')).not.toBeNull();
    // Nothing is saved until the card's Save, and when it is, no stamp goes with it.
    expect(view.source.writes.some(write => write.op === 'ingredient-save')).toBe(false);
    await view.user.click(region.getByRole('button', { name: 'Save' }));
    await view.user.click(within(await screen.findByRole('alertdialog', { name: 'Save ingredient?' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(view.source.writes.some(write => write.op === 'ingredient-save')).toBe(true); });
    const write = view.source.writes.find(one => one.op === 'ingredient-save');
    if (write?.op !== 'ingredient-save') throw new Error('nothing was saved');
    expect(write.data.allergensCheckedAt ?? '').toBe('');
    expect(write.data).toMatchObject({ packIngredients: 'Farina di GRANO tenero, latte, sale.', nutrition: { kcal: 360, sugars: 0 } });
  });

  it('⚠️ the table REPLACES the whole table: a figure not read EMPTIES its box, 0 is a real value, and the head says how many are empty', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    await view.user.click(view.region.getByRole('button', { name: /^Nutrition/ }));
    await view.user.type(view.region.getByRole('textbox', { name: 'Protein (g)' }), '7');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: '', notes: {}, nutrition: { per: '100g', values: { ...FULL, protein: null, fat: 0, saturates: 0 } } });
    await sheet.findByRole('checkbox', { name: 'Nutrition per 100 g' });
    // The card already holds a figure (the 7): that half opens unticked, and the person chooses to use it anyway.
    await view.user.click(sheet.getByRole('checkbox', { name: 'Nutrition per 100 g' }));
    await view.user.click(sheet.getByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(nutBox(view.region, 'Protein (g)')).toHaveValue('');
    expect(nutBox(view.region, 'Fat (g)')).toHaveValue('0');
    expect(view.region.getByRole('button', { name: /^Nutrition/ })).toHaveAccessibleName('Nutrition 1 of 8 empty');
  });

  it('⚠️ a list that only asks questions still drops a stored check, opens the fold, and Save stores no stamp', async () => {
    const view = await open('/suppliers/ingredient/i-verified');
    expect(view.region.getByRole('checkbox', { name: 'I have checked the supplier’s specification', hidden: true })).toBeChecked();
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: 'Zucchero, lecitina, aromi naturali, frutta a guscio.', notes: {}, nutrition: null });
    await view.user.click(await sheet.findByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    // The fold is open: the questions are seen.
    expect(view.region.getByRole('button', { name: /^Ingredient list/ })).toHaveAttribute('aria-expanded', 'true');
    expect(pack(view.region)).toBeVisible();
    expect(view.region.getByRole('checkbox', { name: 'I have checked the supplier’s specification', hidden: true })).not.toBeChecked();
    await view.user.click(view.region.getByRole('button', { name: 'Save' }));
    await view.user.click(within(await screen.findByRole('alertdialog', { name: 'Save ingredient?' })).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(view.source.writes.some(write => write.op === 'ingredient-save')).toBe(true); });
    const write = view.source.writes.find(one => one.op === 'ingredient-save');
    if (write?.op !== 'ingredient-save') throw new Error('nothing was saved');
    expect(write.data.allergensCheckedAt ?? '').toBe('');
  });

  it('⚠️ a word the pack names that somebody had unticked is NAMED on the card, not lost in silence', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    await view.user.click(view.region.getByRole('button', { name: /^Allergens/ }));
    // A person ticks Milk and unticks it again: the box is theirs for good.
    await view.user.click(view.region.getByRole('checkbox', { name: 'Milk has' }));
    await view.user.click(view.region.getByRole('checkbox', { name: 'Milk has' }));
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: 'Latte intero, farina', notes: {}, nutrition: null });
    await view.user.click(await sheet.findByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(view.region.getByRole('checkbox', { name: 'Milk has' })).not.toBeChecked();
    expect(view.region.getByText('The pack also names: Milk')).toBeInTheDocument();
  });

  it('⚠️ replacing the pack text drops a stored check exactly as typing a different text does', async () => {
    const view = await open('/suppliers/ingredient/i-verified');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: 'latte', notes: {}, nutrition: null });
    await view.user.click(await sheet.findByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(view.region.getByRole('checkbox', { name: 'Milk has', hidden: true })).toBeChecked();
    expect(view.region.getByRole('checkbox', { name: 'I have checked the supplier’s specification', hidden: true })).not.toBeChecked();
  });

  it('a card that already holds something: that half is UNTICKED, with the short line', async () => {
    const view = await open('/suppliers/ingredient/i-declared');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], BOTH);
    expect(await sheet.findByRole('checkbox', { name: 'Ingredient list' })).not.toBeChecked();
    expect(sheet.getByRole('checkbox', { name: 'Nutrition per 100 g' })).not.toBeChecked();
    expect(sheet.getAllByText('The card already has one')).toHaveLength(2);
    // Nothing ticked: nothing to use.
    expect(sheet.getByRole('button', { name: 'Use on the card' })).toBeDisabled();
    await view.user.click(sheet.getByRole('checkbox', { name: 'Ingredient list' }));
    expect(sheet.getByRole('button', { name: 'Use on the card' })).toBeEnabled();
  });

  it('a table per 100 ml says so and is never ticked by itself', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ...BOTH, nutrition: { per: '100ml', values: FULL } });
    expect(await sheet.findByRole('checkbox', { name: 'Nutrition per 100 ml' })).not.toBeChecked();
    expect(sheet.getByRole('checkbox', { name: 'Ingredient list' })).toBeChecked();
  });

  it('a table that is neither is NOT offered, with one line saying why; the list still is', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ...BOTH, nutrition: { per: 'other', values: FULL } });
    expect(await sheet.findByText('The table is not per 100 g or 100 ml, so it is not offered.')).toBeInTheDocument();
    expect(sheet.queryByRole('checkbox', { name: /^Nutrition/ })).not.toBeInTheDocument();
    await view.user.click(sheet.getByRole('button', { name: 'Use on the card' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(nutBox(view.region, 'Energy (kcal)')).toHaveValue('');
  });

  it('only the table: no list block; only the list: no table block', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: '', notes: {}, nutrition: { per: '100g', values: FULL } });
    expect(await sheet.findByRole('checkbox', { name: 'Nutrition per 100 g' })).toBeInTheDocument();
    expect(sheet.queryByRole('checkbox', { name: 'Ingredient list' })).not.toBeInTheDocument();
    await view.user.click(sheet.getByRole('button', { name: 'Take the photo again' }));
    await view.user.upload(sheet.getByLabelText('Take a photo'), file());
    await sheet.findByRole('img');
    await view.user.click(sheet.getByRole('button', { name: 'Read' }));
    await waitFor(() => { expect(view.pack.calls).toHaveLength(2); });
    await answer(view.pack.calls[1], { ok: true, text: 'Sale', notes: {}, nutrition: null });
    expect(await sheet.findByRole('checkbox', { name: 'Ingredient list' })).toBeChecked();
    expect(sheet.queryByRole('checkbox', { name: /^Nutrition/ })).not.toBeInTheDocument();
  });

  it('a half the venue hides is not offered (nutrition off: the list only)', async () => {
    const view = await open('/suppliers/ingredient/i-plain', { location: { ...GB_ON, showNutrition: false } });
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], BOTH);
    expect(await sheet.findByRole('checkbox', { name: 'Ingredient list' })).toBeInTheDocument();
    expect(sheet.queryByRole('checkbox', { name: /^Nutrition/ })).not.toBeInTheDocument();
  });

  it('a text cut at 4000 is said in the sheet', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text: 'x'.repeat(4000), notes: { truncated: true }, nutrition: null });
    expect(await sheet.findByText(/only the first 4000 characters were kept/)).toBeInTheDocument();
  });

  it('«Take the photo again» starts over: the photos and the answer are gone', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], BOTH);
    await view.user.click(await sheet.findByRole('button', { name: 'Take the photo again' }));
    expect(sheet.queryByRole('img')).not.toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Read' })).toBeDisabled();
  });
});

describe('what the sheet says about the table', () => {
  async function readWith(nutrition: unknown, text = '', options: Options = {}) {
    const view = await open('/suppliers/ingredient/i-plain', options);
    const lang = options.lang ?? 'en';
    const sheet = await openSheet(view, lang);
    await takeAndRead(view, sheet, lang);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await answer(view.pack.calls[0], { ok: true, text, notes: {}, nutrition });
    return { view, sheet };
  }

  it('per 100 ml says the card is per 100 g', async () => {
    const { sheet } = await readWith({ per: '100ml', values: FULL });
    expect(await sheet.findByText('The card is per 100 g: the values may change.')).toBeInTheDocument();
  });

  it('⚠️ a table that does not add up opens UNTICKED with one warning, and no number is corrected', async () => {
    const { sheet } = await readWith({ per: '100g', values: { ...FULL, kj: 360, kcal: 1500 } });
    expect(await sheet.findByRole('checkbox', { name: 'Nutrition per 100 g' })).not.toBeChecked();
    expect(sheet.getByText('These values do not add up: check them on the packet.')).toBeInTheDocument();
    expect(sheet.getByText('Energy (kJ)').parentElement).toHaveTextContent('360');
  });

  it('a table that is «not per 100 g» with nothing read still says so', async () => {
    const { sheet } = await readWith({ per: 'other', values: {} });
    expect(await sheet.findByText('The table is not per 100 g or 100 ml, so it is not offered.')).toBeInTheDocument();
    expect(sheet.getByRole('button', { name: 'Use on the card' })).toBeDisabled();
  });

  it('⚠️ the figures are written in the venue’s number layout (30,9 in Italy)', async () => {
    const { sheet } = await readWith({ per: '100g', values: { ...FULL, fat: 30.9, saturates: 5.5 } }, '', { location: IT_ON, lang: 'it' });
    expect((await sheet.findByText('Grassi (g)')).parentElement).toHaveTextContent('30,9');
  });
});

describe('the focus and the scrim', () => {
  const scrim = () => document.querySelector('[class*="overlay"]') as HTMLElement;

  it('after a failed read the focus is back on «Read»; after an empty answer too', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await act(async () => { view.pack.calls[0]?.reject(Object.assign(new Error('x'), { code: 'functions/internal' })); });
    await waitFor(() => { expect(sheet.getByRole('button', { name: 'Read' })).toHaveFocus(); });
    await view.user.click(sheet.getByRole('button', { name: 'Read' }));
    await waitFor(() => { expect(view.pack.calls).toHaveLength(2); });
    await answer(view.pack.calls[1], { ok: false, reason: 'nothing-readable' });
    await waitFor(() => { expect(sheet.getByRole('button', { name: 'Read' })).toHaveFocus(); });
  });

  it('removing a photo sends the focus to the next one’s remove button, else to the gallery picker', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await view.user.upload(sheet.getByLabelText('From gallery'), [file('a.jpg'), file('b.jpg')]);
    await waitFor(() => { expect(sheet.getAllByRole('img')).toHaveLength(2); });
    await view.user.click(sheet.getByRole('button', { name: 'Remove photo 1' }));
    await waitFor(() => { expect(sheet.getByRole('button', { name: 'Remove photo 1' })).toHaveFocus(); });
    await view.user.click(sheet.getByRole('button', { name: 'Remove photo 1' }));
    await waitFor(() => { expect(sheet.getByLabelText('From gallery')).toHaveFocus(); });
  });

  it('⚠️ a tap on the scrim closes an idle sheet, but not while reading nor over an unused answer; the × always does', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    let sheet = await openSheet(view);
    await view.user.click(scrim());
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await view.user.click(scrim());
    expect(screen.getByRole('dialog', { name: FILL.en })).toBeInTheDocument();
    await answer(view.pack.calls[0], BOTH);
    await sheet.findByRole('button', { name: 'Use on the card' });
    await view.user.click(scrim());
    expect(screen.getByRole('dialog', { name: FILL.en })).toBeInTheDocument();
    await view.user.click(sheet.getByRole('button', { name: 'Close' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
  });

  it('a switch thrown off closes the sheet, and it does not come back when the switch does', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    await openSheet(view);
    act(() => { view.store.set({ location: { country: 'GB', packPhoto: false } }); });
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    act(() => { view.store.set({ location: GB_ON }); });
    await waitFor(() => { expect(doorOf(view.region)).toBeInTheDocument(); });
    expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument();
  });
});

describe('leaving mid-read', () => {
  it('closing asks nothing and loses nothing; the busy mark stays until the call ends; a late answer does nothing', async () => {
    const view = await open('/suppliers/ingredient/i-plain');
    const sheet = await openSheet(view);
    await takeAndRead(view, sheet);
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    await view.user.click(sheet.getByRole('button', { name: 'Close' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument(); });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(isBusy()).toBe(true);
    await answer(view.pack.calls[0], BOTH);
    expect(isBusy()).toBe(false);
    expect(screen.queryByRole('dialog', { name: FILL.en })).not.toBeInTheDocument();
    expect(view.region.getByRole('textbox', { name: 'The ingredient list printed on the pack', hidden: true })).toHaveValue('');
  });
});

describe('one full flow, in Italian', () => {
  it('Italian words around, the venue’s food words (Latte) inside; nothing is stamped', async () => {
    const view = await open('/suppliers/ingredient/i-plain', { location: IT_ON, lang: 'it' });
    const sheet = await openSheet(view, 'it');
    await view.user.upload(sheet.getByLabelText('Dalla galleria'), [file('a.jpg'), file('b.jpg')]);
    await waitFor(() => { expect(sheet.getAllByRole('img')).toHaveLength(2); });
    await view.user.click(sheet.getByRole('button', { name: 'Leggi' }));
    await waitFor(() => { expect(view.pack.calls).toHaveLength(1); });
    expect(await sheet.findByText(/Sto leggendo la confezione/)).toBeInTheDocument();
    await answer(view.pack.calls[0], BOTH);
    expect(await sheet.findByRole('checkbox', { name: 'Elenco ingredienti' })).toBeChecked();
    expect(sheet.getByRole('checkbox', { name: 'Valori nutrizionali per 100 g' })).toBeChecked();
    expect(sheet.getByText('Energia (kcal)')).toBeInTheDocument();
    await view.user.click(sheet.getByRole('button', { name: 'Usa nella scheda' }));
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: FILL.it })).not.toBeInTheDocument(); });
    const { region } = view;
    expect(region.getByRole('textbox', { name: italian['sup.alg.pack.label'], hidden: true })).toHaveValue('Farina di GRANO tenero, latte, sale.');
    expect(region.getByRole('textbox', { name: 'Energia (kcal)', hidden: true })).toHaveValue('360');
    expect(region.getByRole('textbox', { name: 'Grassi (g)', hidden: true })).toHaveValue('1,2');
    expect(region.getByRole('checkbox', { name: `Latte ${italian['sup.alg.has']}`, hidden: true })).toBeChecked();
    expect(region.getByRole('checkbox', { name: italian['sup.alg.iHaveChecked'], hidden: true })).not.toBeChecked();
    expect(await region.findByText(italian['sup.pack.used'])).toBeInTheDocument();
    expect(await region.findByText(italian['sup.pack.used'])).toBeInTheDocument();
  });
});
