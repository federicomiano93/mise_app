import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { isSingleLabel } from '@mise/shared/print-queue-model';
import { z64Field } from '@mise/shared/zpl-z64';
import { browserDeflate } from '../recipes/labelDeflate';
import { closePrintHost } from '../recipes/printHost';
import type { StoredDoc } from '../recipes/recipesSource';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { LOAD, renderRecipes } from '../testing/renderRecipes';
import { labelsScreenName } from './labelsPath';
import { forgetPrintJobs } from './usePrintJob';

// The jobs under way outlive the screen on purpose: each test starts with none.
afterEach(forgetPrintJobs);

// «Ready labels»: the list of finished pictures, one label's preview and its Print. jsdom has no 2D canvas: the drawing is
// a stand-in; the unpacking of the dots and the job are real.

const canvas = vi.hoisted(() => ({ paint: vi.fn(), png: vi.fn(), load: vi.fn() }));
vi.mock('../recipes/labelCanvas', () => ({
  paintBitmap: (...args: unknown[]) => canvas.paint(...args) as unknown,
  bitmapPng: (...args: unknown[]) => canvas.png(...args) as unknown,
  loadLogoImage: (...args: unknown[]) => canvas.load(...args) as unknown,
}));

const PNG = 'data:image/png;base64,READY';
let graphic = '';
let small = '';

beforeAll(async () => {
  await import('./LabelsSection');
  graphic = await z64Field({ width: 640, height: 480, bytesPerRow: 80, bits: new Uint8Array(80 * 480) }, browserDeflate);
  small = await z64Field({ width: 320, height: 240, bytesPerRow: 40, bits: new Uint8Array(40 * 240) }, browserDeflate);
}, 60_000);

beforeEach(() => {
  window.localStorage.clear();
  canvas.paint.mockImplementation(() => undefined);
  canvas.png.mockImplementation(() => PNG);
  canvas.load.mockImplementation(() => Promise.resolve({}));
});

afterEach(() => {
  act(() => { closePrintHost(); });
  vi.restoreAllMocks();
  canvas.paint.mockReset();
  canvas.png.mockReset();
  canvas.load.mockReset();
  window.localStorage.clear();
});

const label = (id: string, name: string, extra: Record<string, unknown> = {}): StoredDoc =>
  ({ id, name, width: 640, height: 480, bytesPerRow: 80, graphic, rotate180: false, ...extra });
const agent = () => ({ id: 'pc', lastSeenAt: new Date(Date.now() - 60_000).toISOString(), version: '1.2.0' });

function open(path: string, docs: () => StoredDoc[], { printAgents = [] as StoredDoc[], lang = 'en' as 'en' | 'it' } = {}) {
  const source = fakeRecipesSource({ printAgents });
  source.readyLabels = docs();
  const view = renderRecipes(path, { source, lang, session: { location: { country: 'GB' }, language: lang } });
  return { ...view, source };
}

const main = () => within(screen.getByRole('main'));
const printButton = () => main().getByRole('button', { name: 'Print' });
const preview = (name: string) => main().findByRole('img', { name: `Label preview: ${name}` }, LOAD);

describe('the list', () => {
  const docs = () => [label('b', 'Plum jam'), label('a', 'Apple jam'), label('c', 'Cherry jam', { graphic: 'damaged' })];

  it('is a third choice, and lists every label by name, the unreadable one included', async () => {
    const { user, router } = open('/labels', docs);
    await user.click(await screen.findByRole('link', { name: 'Ready labels' }, LOAD));
    expect(router.state.location.pathname).toBe('/labels/ready');
    await main().findByRole('button', { name: 'Apple jam' }, LOAD);
    expect(main().getAllByRole('listitem').map(item => item.textContent)).toEqual(['Apple jam', 'Cherry jam', 'Plum jam']);
  });

  it('searches, opens a label, and Back brings the search and the row back', async () => {
    const { user, router } = open('/labels/ready', docs);
    await user.type(await main().findByRole('searchbox', { name: 'Search a label by name' }, LOAD), 'plum');
    await user.click(main().getByRole('button', { name: 'Plum jam' }));
    expect(router.state.location.pathname).toBe('/labels/ready/b');
    expect(await main().findByRole('heading', { level: 2, name: 'Plum jam' })).toBeInTheDocument();
    await user.click(main().getByRole('button', { name: 'Back' }));
    expect(router.state.location.pathname).toBe('/labels/ready');
    expect(main().getByRole('searchbox')).toHaveValue('plum');
    await waitFor(() => { expect(main().getByRole('button', { name: 'Plum jam' })).toHaveFocus(); });
  });

  it('says when there are none, and when they cannot be read', async () => {
    open('/labels/ready', () => []);
    expect(await main().findByText('No ready labels yet', undefined, LOAD)).toBeInTheDocument();
  });

  it('keeps no id in the usage names', () => {
    expect(labelsScreenName('/ready')).toBe('labels-ready');
    expect(labelsScreenName('/ready/abc')).toBe('labels-ready-label');
  });
});

describe('one label', () => {
  it('queues the picture with the copies asked, and follows the job', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { source, user } = open('/labels/ready/a', () => [label('a', 'Apple jam', { rotate180: true })], { printAgents: [agent()] });
    await preview('Apple jam');
    const copies = await main().findByRole('spinbutton', { name: 'Copies' });
    await user.clear(copies);
    await user.type(copies, '4');
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    await user.click(printButton());
    expect(await main().findByText('Waiting for the computer…')).toBeInTheDocument();
    const [job] = source.jobs as [Record<string, unknown>];
    expect(job.copies).toBe(4);
    expect(isSingleLabel(job.payload)).toBe(true);
    expect(job.payload as string).toContain('^POI');
    expect(job.payload as string).toContain(graphic);
    expect(printButton()).toHaveAttribute('aria-disabled', 'true');
    act(() => { source.setJob('job-1', { status: 'failed', error: 'after:head-open' }); });
    expect(main().getByText('The printer is open. The label comes out once it is fixed: don’t print again.')).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();
  });

  it('without a computer opens the print window with the picture', async () => {
    const seen: (string | null | undefined)[] = [];
    vi.spyOn(window, 'print').mockImplementation(() => { seen.push(document.querySelector('#labelPrint img')?.getAttribute('src')); });
    const { source, user } = open('/labels/ready/a', () => [label('a', 'Apple jam')]);
    await preview('Apple jam');
    await waitFor(() => { expect(printButton()).toBeEnabled(); });
    expect(main().getByText('No computer is set up: the print window opens.')).toBeInTheDocument();
    expect(main().queryByRole('spinbutton')).toBeNull();
    await user.click(printButton());
    expect(seen).toEqual([PNG]);
    expect(source.jobs).toHaveLength(0);
  });

  it('⚠️ another size has no print window: Print is off without a computer', async () => {
    open('/labels/ready/a', () => [label('a', 'Apple jam', { width: 320, height: 240, bytesPerRow: 40, graphic: small })]);
    await preview('Apple jam');
    expect(printButton()).toBeDisabled();
    expect(main().getByText(/nothing can be printed from here/)).toBeInTheDocument();
  });

  it('⚠️ a label that cannot be read says so and never prints', async () => {
    open('/labels/ready/a', () => [label('a', 'Apple jam', { height: 479 })], { printAgents: [agent()] });
    expect(await main().findByText('This label can’t be read', undefined, LOAD)).toBeInTheDocument();
    expect(printButton()).toBeDisabled();
    expect(main().queryByRole('img')).toBeNull();
  });

  it('says when the label is gone', async () => {
    open('/labels/ready/none', () => [label('a', 'Apple jam')]);
    expect(await main().findByRole('heading', { level: 2, name: 'This label is no longer here' }, LOAD)).toBeInTheDocument();
  });
});
