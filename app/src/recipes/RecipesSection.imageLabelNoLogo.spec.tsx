import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';
import { closePrintHost } from './printHost';

// The label screen for the «without logo» model (step 2 of the labels): the same screen as the «with logo» one — the same
// refusals, the same check, the same roads — with no logo anywhere. The drawing and the typeface are stand-ins, as in
// RecipesSection.imageLabel.spec.tsx; the layout, with the real width and ink table, is real.

const canvas = vi.hoisted(() => ({
  bitmap: null as unknown, renderLogo: vi.fn(), renderNoLogo: vi.fn(), paint: vi.fn(), png: vi.fn(), load: vi.fn(),
}));
vi.mock('./labelCanvas', () => ({
  renderLogoLabelBitmap: (...args: unknown[]) => canvas.renderLogo(...args) as unknown,
  renderNoLogoLabelBitmap: (...args: unknown[]) => canvas.renderNoLogo(...args) as unknown,
  paintBitmap: (...args: unknown[]) => canvas.paint(...args) as unknown,
  bitmapPng: (...args: unknown[]) => canvas.png(...args) as unknown,
  loadLogoImage: (...args: unknown[]) => canvas.load(...args) as unknown,
}));
const fonts = vi.hoisted(() => ({ state: 'ready' as 'loading' | 'ready' | 'failed' }));
vi.mock('./labelFonts', async importOriginal => {
  const original = await importOriginal<typeof import('./labelFonts')>();
  return { ...original, useLabelFonts: () => fonts.state };
});

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => {
  window.localStorage.clear();
  fonts.state = 'ready';
  canvas.bitmap = { width: 640, height: 480, bytesPerRow: 80, bits: new Uint8Array(80 * 480) };
  canvas.renderNoLogo.mockImplementation(() => canvas.bitmap);
  canvas.renderLogo.mockImplementation(() => canvas.bitmap);
  canvas.paint.mockImplementation(() => undefined);
  canvas.png.mockImplementation(() => 'data:image/png;base64,PNGPNG');
  canvas.load.mockImplementation(() => Promise.resolve({}));
});

afterEach(() => {
  act(() => { closePrintHost(); });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const fn of [canvas.renderLogo, canvas.renderNoLogo, canvas.paint, canvas.png, canvas.load]) fn.mockReset();
  Reflect.deleteProperty(navigator, 'clipboard');
  window.localStorage.clear();
});

const STAMP = '2026-01-01';
const NUTRITION = { kj: 1000, kcal: 240, fat: 2, saturates: 1, carbs: 50, sugars: 3, protein: 8, salt: 0.5 };
const declared = (id: string, allergens: string[]): StoredDoc => ({ id, name: id, allergens, allergensCheckedAt: STAMP, nutrition: NUTRITION });
const INGREDIENTS = [declared('flour', ['gluten-wheat']), declared('milk', ['milk'])];
const row = (label: string, refId?: string) => ({ label, grams: 100, unit: 'g', ...(refId === undefined ? {} : { refId }) });
const CLEAN_TEXT = 'farina di GRANO, LATTE, zucchero';
const cake = (extra: Record<string, unknown> = {}): StoredDoc =>
  ({ id: 'cake', name: 'Cake', ingredients: [row('Flour', 'flour'), row('Milk', 'milk')], ...extra });
const IT = { country: 'IT' };
const NOLOGO = { template: 'nologo', businessName: 'PANIFICIO DI PROVA', businessAddress: 'VIA DELLE PROVE, 12' };
const PREVIEW = 'Label preview, 80 × 60 mm';

type Options = {
  recipe?: StoredDoc;
  labelConfig?: Record<string, unknown> | null;
  logo?: Record<string, unknown> | null;
  session?: Record<string, unknown>;
  lang?: 'en' | 'it';
};

function open({ recipe = cake({ labelIngredientsText: CLEAN_TEXT }), labelConfig = NOLOGO, logo = null, session = {}, lang = 'en' }: Options = {}) {
  const source = fakeRecipesSource({ recipes: [recipe], ingredients: INGREDIENTS, labelConfig, logo });
  const view = renderRecipes('/recipes/cake/label', { source, lang, session: { location: IT, language: lang, ...session } });
  return { ...view, source };
}

const main = () => within(screen.getByRole('main'));
const preview = () => main().findByRole('img', { name: PREVIEW }, LOAD);
const noButtons = () => {
  expect(main().queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  expect(main().queryByRole('button', { name: 'Copy the printer code (ZPL)' })).not.toBeInTheDocument();
};

describe('the «without logo» label needs no logo', () => {
  it('⚠️ is drawn for a venue with no logo at all, never watches for one and never loads one', async () => {
    const { source } = open({ logo: null });
    expect(await preview()).toBeInTheDocument();
    expect(source.watchLabelLogo).not.toHaveBeenCalled();
    expect(canvas.renderLogo).not.toHaveBeenCalled();
    expect(canvas.renderNoLogo).toHaveBeenCalledTimes(1);
    // Only the label's own picture is decoded (to warm it for printing), never a logo.
    expect(canvas.load.mock.calls.every(call => call[0] === 'data:image/png;base64,PNGPNG')).toBe(true);
    expect(main().queryByText(/no logo for this venue/)).not.toBeInTheDocument();
    await waitFor(() => { expect(canvas.paint).toHaveBeenCalledWith(expect.anything(), canvas.bitmap); });
  });

  it('draws what the layout says: the title at the top, the header lines at the foot, no picture', async () => {
    open({ recipe: cake({ labelIngredientsText: CLEAN_TEXT, labelName: 'TORTA' }) });
    await preview();
    expect(canvas.renderNoLogo).toHaveBeenCalledTimes(1);
    const layout = canvas.renderNoLogo.mock.calls[0]?.[0] as { elements: Array<{ kind: string; text?: string; y?: number }> };
    expect(layout.elements.some(e => e.kind === 'image')).toBe(false);
    const at = (text: string) => layout.elements.find(e => e.text === text);
    expect(at('PANIFICIO DI PROVA')?.y).toBe(424 * 4);
    expect(at('VIA DELLE PROVE, 12')?.y).toBe(446 * 4);
    expect(at('TORTA')?.y).toBeLessThan(108 * 4);
    expect(at('PRODOTTO IL:')?.y).toBe(378 * 4);
  });

  it('the «with logo» model is untouched: it still wants its logo', async () => {
    open({ labelConfig: { template: 'logo' }, logo: null });
    expect(await main().findByText('There is no logo for this venue’s labels. Add it in Label settings.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
    expect(canvas.renderNoLogo).not.toHaveBeenCalled();
  });

  it('says the text in the venue country’s language: «PRODUCED ON:» for an English venue', async () => {
    open({ labelConfig: NOLOGO, session: { location: { country: 'GB' } } });
    await preview();
    const layout = canvas.renderNoLogo.mock.calls[0]?.[0] as { elements: Array<{ text?: string }> };
    expect(layout.elements.some(e => e.text === 'PRODUCED ON:')).toBe(true);
  });
});

describe('the refusals are the same', () => {
  it('refuses a recipe whose allergens are not fully declared, with no logo question', async () => {
    open({ recipe: cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Flour', 'flour'), row('Mystery')] }), session: { role: 'staff', canManage: false, isOwner: false } });
    expect(await main().findByText('1 ingredient is not declared. The recipe screen lists them.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });

  it('refuses ingredients that do not fit, draws nothing and offers no button', async () => {
    open({ recipe: cake({ labelIngredientsText: `${CLEAN_TEXT} ${'zucchero '.repeat(400)}` }) });
    expect(await main().findByText('This label cannot be printed as it is', undefined, LOAD)).toBeInTheDocument();
    expect(main().getByText('The ingredients do not fit: shorten the text.')).toBeInTheDocument();
    noButtons();
    expect(canvas.renderNoLogo).not.toHaveBeenCalled();
    expect(document.querySelector('[data-image-label]')).toBeNull();
  });

  it('names a header that is too wide, without talking about a logo', async () => {
    open({ labelConfig: { template: 'nologo', businessName: 'W'.repeat(80) } });
    expect(await main().findByText('The business name or the address is too wide for the label: shorten it in Label settings.', undefined, LOAD)).toBeInTheDocument();
    expect(main().queryByText(/under the logo/)).not.toBeInTheDocument();
    noButtons();
  });

  it('⚠️ names a missing header in a short sentence, offers nothing to print, and «Print anyway» does not step over it', async () => {
    open({
      labelConfig: { template: 'nologo', businessName: '', businessAddress: '  ' },
      recipe: cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Flour', 'flour'), row('Mystery')] }),
    });
    expect(await main().findByText('The header is missing: add it in the label settings.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
    expect(main().queryByRole('button', { name: 'Print anyway' })).not.toBeInTheDocument();
    expect(canvas.renderNoLogo).not.toHaveBeenCalled();
  });

  it('a missing header in Italian says it in Italian', async () => {
    open({ labelConfig: { template: 'nologo' }, lang: 'it' });
    expect(await main().findByText('Manca l’intestazione: scrivila nelle impostazioni etichette.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });

  it('names a title too wide at the smallest size, a word wider than the label, and a letter the fonts lack', async () => {
    open({ recipe: cake({ labelIngredientsText: CLEAN_TEXT, labelName: 'W'.repeat(80) }) });
    expect(await main().findByText('The title is too wide even at the smallest size: split it with | or shorten it.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });

  it('a word wider than the label', async () => {
    open({ recipe: cake({ labelIngredientsText: `${CLEAN_TEXT}, ${'W'.repeat(120)}` }) });
    expect(await main().findByText(/One word of the ingredients is wider than the label/, undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });

  it('lists every character the fonts do not hold, each once', async () => {
    open({ recipe: cake({ labelIngredientsText: `${CLEAN_TEXT} ✓ 漢 ✓` }) });
    expect(await main().findByText('The label typeface has no letter for: ✓ 漢. Replace it in the text.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });

  it('waits for the typeface, and says so when it cannot be loaded', async () => {
    fonts.state = 'loading';
    open();
    expect(await main().findByText('Preparing the label…', undefined, LOAD)).toBeInTheDocument();
    expect(canvas.renderNoLogo).not.toHaveBeenCalled();
  });

  it('says so when the label cannot be drawn on this device', async () => {
    canvas.renderNoLogo.mockImplementation(() => { throw new Error('no-canvas'); });
    open();
    expect(await main().findByText('The label could not be drawn on this device. Try Chrome or Edge.', undefined, LOAD)).toBeInTheDocument();
    noButtons();
  });
});

describe('the check, the print roads and «Print anyway» work as on the «with logo» label', () => {
  it('a clean text leaves Print and Copy on; an allergen in small letters turns them off', async () => {
    open();
    await preview();
    expect(main().getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(main().getByText('Nothing found in the text.')).toBeInTheDocument();
  });

  it('⚠️ an error in the text stops Print and Copy', async () => {
    open({ recipe: cake({ labelIngredientsText: 'farina di grano, LATTE' }) });
    await preview();
    expect(main().getByText('ERROR')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Print' })).toBeDisabled();
    expect(main().getByRole('button', { name: 'Copy the printer code (ZPL)' })).toBeDisabled();
  });

  it('copies one label turned round (^POI)', async () => {
    const { user } = open();
    await preview();
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(main().getByRole('button', { name: 'Copy the printer code (ZPL)' }));
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1); });
    const zpl = writeText.mock.calls[0]?.[0] as string;
    expect(zpl).toContain('^POI');
    expect(zpl).toContain('^PQ1');
    expect(zpl).toContain('^GFA,38400,38400,80,:Z64:');
  });

  it('⚠️ «Print anyway» records the model «nologo»', async () => {
    const { user, source } = open({ recipe: cake({ labelIngredientsText: CLEAN_TEXT, ingredients: [row('Flour', 'flour'), row('Mystery')] }) });
    await user.click(await main().findByRole('button', { name: 'Print anyway' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Print on your responsibility?' })).getByRole('button', { name: 'Print' }));
    expect(await main().findByRole('img', { name: PREVIEW }, LOAD)).toBeInTheDocument();
    expect(source.labelOverrides).toEqual([{ recipeId: 'cake', recipeName: 'Cake', model: 'nologo', missing: 'Mystery', by: 'u1' }]);
  });
});
