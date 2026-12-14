import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { fakeSuppliersSource } from '../../testing/fakeSuppliersSource';
import { supplier } from '../../testing/renderSuppliers';
import { isBusy } from '../../session/busy';
import { fakeImportSource } from './testing/fakeImportSource';
import type { FakeImportSource } from './testing/fakeImportSource';
import type { StoredDoc } from '../suppliersSource';
import {
  FLOUR, LOAD, chooseFiles, findImportScreen, invoicesZip, renderImport, toIngredients,
} from './testing/renderImport';

// «Import from invoices» and the costs register («Spese»): WHEN the invoices are written to it (after the log at the end of a run, at
// «Done» with nothing to write, and — with no confirmation, because nothing else is touched — for a file whose invoices were all
// imported before), what the screen says, and above all that nothing the register does can change the import itself.

beforeAll(async () => {
  await import('../SuppliersSection');
  await import('./InvoiceImportScreen');
}, 60_000);

// Only the date is held still (the register keeps two years back from today); the timers stay real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SUPPLIER = supplier('sup-1', { name: 'Fornitore Esempio', vatNumber: 'IT00000000001' });
const SUGAR = { desc: 'ZUCCHERO VELO KG 10', code: 'Z1', qty: 10, unit: 'KG', total: 12 };
const BILL = { desc: 'CANONE NOLEGGIO MACCHINA', qty: 1, total: 80, vat: '22.00' };

// Invoices 9000000001 (flour, 1 Sep), 9000000002 (sugar, 10 Sep) and 9000000003 (a rental bill, 15 Sep).
const zip = (name = 'settembre.zip') => invoicesZip([
  { lines: [FLOUR], spec: { date: '2026-09-01' } },
  { lines: [SUGAR], spec: { date: '2026-09-10' } },
  { lines: [BILL], spec: { date: '2026-09-15', name: 'NOLEGGI ESEMPIO SRL', vat: '00000000002' } },
], name);

const record = (over: Partial<StoredDoc> = {}): StoredDoc => ({
  id: 'r1', fileName: 'settembre.zip', importedAt: '2026-10-20T12:00:00.000Z', firstDate: '2026-09-01', lastDate: '2026-09-15',
  months: ['2026-09'], invoiceIds: ['9000000001', '9000000002', '9000000003'], ...over,
});

async function open(importing: FakeImportSource = fakeImportSource({ suppliers: [SUPPLIER] })) {
  const source = fakeSuppliersSource({ suppliers: [SUPPLIER], ingredients: [] });
  const view = renderImport('/suppliers/import', { suppliers: source, importing });
  await findImportScreen();
  await screen.findByText(/^(The list starts with|Invoices loaded:)/);
  return { ...view, importing };
}

// The screen opened again on what a first run left behind, with the log emptied (as if its record had not been kept): every row is
// already in Mise.
async function reopen(importing: FakeImportSource) {
  cleanup();
  importing.importLog = [];
  const source = fakeSuppliersSource({ suppliers: [...importing.suppliers] as never, ingredients: [...importing.ingredients] });
  for (const [id, doc] of importing.prices) source.prices.set(id, doc);
  const view = renderImport('/suppliers/import', { suppliers: source, importing });
  await findImportScreen();
  await screen.findByText(/^The list starts with/);
  await toIngredients(view.user, zip());
  return { ...view, importing };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = () => screen.findByRole('alertdialog', undefined, LOAD);
const kinds = (importing: FakeImportSource) => importing.writes.map(write => write.kind);
const summaryText = () => screen.getByRole('heading', { level: 3, name: 'Import finished' }).parentElement?.textContent ?? '';

async function importAll(user: Parameters<typeof toIngredients>[0]) {
  await user.click(screen.getByRole('button', { name: /^Import \d+ products?$/ }));
  await user.click(within(await dialog()).getByRole('button', { name: 'Import' }));
  await screen.findByRole('heading', { level: 3, name: 'Import finished' }, LOAD);
}

// One whole import of the same file, with `fail` happening to the register (or nothing), and what it left behind.
async function runWith(fail: string | null) {
  const importing = fakeImportSource({ suppliers: [SUPPLIER] });
  if (fail) importing.failWith('saveExpenses', fail);
  const { user } = await open(importing);
  await toIngredients(user, zip());
  await importAll(user);
  const summary = summaryText();
  const result = {
    kinds: kinds(importing).filter(kind => kind !== 'expenses'),
    writes: importing.writes.filter(write => write.kind !== 'expenses'),
    ingredients: importing.ingredients,
    prices: [...importing.prices.entries()],
    changes: [...importing.priceChanges.entries()],
    log: importing.importLog,
    summary: summary.replace(/(\d+ invoices? in Expenses\.|Expenses not updated: load the same file again\.|\d+ documents? not read\.)/g, ''),
    expenses: importing.expenses.size,
    shown: summary,
  };
  cleanup();
  return result;
}

describe('the end of a run', () => {
  it('⚠️ writes the register AFTER the log, once, with every invoice of the file, and says how many', async () => {
    const { user, importing } = await open();
    await toIngredients(user, zip());
    await importAll(user);
    expect(kinds(importing).slice(-2)).toEqual(['importLog', 'expenses']);
    expect(importing.countOf('saveExpenses')).toBe(1);
    expect(importing.expenses.size).toBe(3);
    expect(screen.getByText('3 invoices in Expenses.')).toBeInTheDocument();
    const entries = [...importing.expenses.values()];
    for (const entry of entries) {
      expect(entry.id).toMatch(/^[0-9a-f]{40}$/);
      expect(entry.bakery).toBe('bakery');
    }
    expect(entries.map(entry => [entry.date, entry.net, entry.guess]).sort()).toEqual([
      ['2026-09-01', 14.25, 'ingredients'], ['2026-09-10', 12, 'ingredients'], ['2026-09-15', 80, 'services'],
    ]);
  });

  it('⚠️ nothing goes to the register before the person confirms: not on reading, not on Next, not when the question is declined', async () => {
    const { user, importing } = await open();
    await toIngredients(user, zip());
    expect(importing.countOf('saveExpenses')).toBe(0);
    await user.click(screen.getByRole('button', { name: /^Import \d+ products?$/ }));
    await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }));
    expect(importing.countOf('saveExpenses')).toBe(0);
    expect(importing.expenses.size).toBe(0);
  });

  it('a skipped supplier still counts as a cost', async () => {
    const { user, importing } = await open();
    await toIngredients(user, zip());
    await importAll(user);
    expect([...importing.expenses.values()].some(entry => entry.supplierName === 'NOLEGGI ESEMPIO SRL')).toBe(true);
  });

  it('⚠️ the invoices the log sets aside are still counted (it is how his old zips fill the register)', async () => {
    const importing = fakeImportSource({ suppliers: [SUPPLIER], importLog: [record({ invoiceIds: ['9000000001'], firstDate: '2026-09-01', lastDate: '2026-09-01' })] });
    const { user } = await open(importing);
    await toIngredients(user, zip());
    await importAll(user);
    expect(importing.expenses.size).toBe(3);
    expect(importing.importLog.at(-1)?.invoiceIds).not.toContain('9000000001');
  });

  it('a document that could not be read is said, below the count', async () => {
    const files = [zip(), new File(['x'], 'firmata.xml.p7m')];
    const { user, importing } = await open();
    await toIngredients(user, ...files);
    await importAll(user);
    expect(importing.expenses.size).toBe(3);
    expect(screen.getByText('1 document not read.')).toBeInTheDocument();
  });
});

describe('⚠️ whatever happens to the register, the import is the same', () => {
  it('refused, offline, timed out or fine: every write, price, change and log record of the import is identical', async () => {
    const fine = await runWith(null);
    expect(fine.expenses).toBe(3);
    for (const code of ['permission-denied', 'offline', 'timeout', 'internal']) {
      const failed = await runWith(code);
      expect(failed.expenses, code).toBe(0);
      expect(failed.kinds, code).toEqual(fine.kinds);
      expect(failed.writes, code).toEqual(fine.writes);
      expect(failed.ingredients, code).toEqual(fine.ingredients);
      expect(failed.prices, code).toEqual(fine.prices);
      expect(failed.changes, code).toEqual(fine.changes);
      expect(failed.log, code).toEqual(fine.log);
      // The summary is the same word for word, but for the one line about the register.
      expect(failed.summary, code).toBe(fine.summary);
      expect(failed.shown, code).toContain('Expenses not updated: load the same file again.');
      expect(failed.shown, code).not.toContain('invoices in Expenses.');
    }
  });

  it('the failure is an alert line, and the screen still ends on the summary with its Done button', async () => {
    const importing = fakeImportSource({ suppliers: [SUPPLIER] });
    importing.failWith('saveExpenses', 'permission-denied');
    const { user } = await open(importing);
    await toIngredients(user, zip());
    await importAll(user);
    expect(screen.getByRole('alert')).toHaveTextContent('Expenses not updated: load the same file again.');
    expect(button('Done')).toBeEnabled();
    expect(importing.importLog).toHaveLength(1);
    expect(screen.getByText('This file is now in the list of imports.')).toBeInTheDocument();
  });

  it('loading the same file again completes the register, and a third time changes nothing', async () => {
    const importing = fakeImportSource({ suppliers: [SUPPLIER] });
    importing.failWith('saveExpenses', 'offline');
    const first = await open(importing);
    await toIngredients(first.user, zip());
    await importAll(first.user);
    expect(importing.expenses.size).toBe(0);
    importing.failWith('saveExpenses', null);
    const second = await reopen(importing);
    await second.user.click(button('Done'));
    await waitFor(() => { expect(second.router.state.location.pathname).toBe('/suppliers'); });
    const filled = [...importing.expenses.keys()].sort();
    expect(filled).toHaveLength(3);
    const third = await reopen(importing);
    await third.user.click(button('Done'));
    await waitFor(() => { expect(third.router.state.location.pathname).toBe('/suppliers'); });
    expect([...importing.expenses.keys()].sort()).toEqual(filled);
  });
});

describe('«Done» with nothing to import', () => {
  async function secondScreen(fail: string | null = null) {
    const first = await open();
    await toIngredients(first.user, zip());
    await importAll(first.user);
    const { importing } = first;
    importing.expenses.clear();
    importing.writes.length = 0;
    if (fail) importing.failWith('saveExpenses', fail);
    return reopen(importing);
  }

  it('writes the register (also with no log entry to make) and closes', async () => {
    const { user, importing, router } = await secondScreen();
    await user.click(button('Done'));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/suppliers'); });
    expect(kinds(importing)).toEqual(['importLog', 'expenses']);
    expect(importing.expenses.size).toBe(3);
  });

  it('a failure is said in a dialog, then the screen closes all the same', async () => {
    const { user, importing, router } = await secondScreen('permission-denied');
    await user.click(button('Done'));
    const alert = await dialog();
    expect(alert).toHaveTextContent('Expenses not updated: load the same file again.');
    expect(router.state.location.pathname).toBe('/suppliers/import');
    await user.click(within(alert).getByRole('button', { name: 'OK' }));
    await waitFor(() => { expect(router.state.location.pathname).toBe('/suppliers'); });
    expect(importing.expenses.size).toBe(0);
    expect(kinds(importing)).toEqual(['importLog']);
  });
});

describe('a file whose invoices were ALL imported before', () => {
  const allOld = () => fakeImportSource({ suppliers: [SUPPLIER], importLog: [record()] });

  it('⚠️ fills the register at once, with no confirmation, and touches nothing else', async () => {
    const importing = allOld();
    const { user } = await open(importing);
    await chooseFiles(user, zip());
    await waitFor(() => { expect(importing.expenses.size).toBe(3); });
    expect(kinds(importing)).toEqual(['expenses']);
    expect(importing.suppliers).toHaveLength(1);
    expect(importing.ingredients).toHaveLength(0);
    expect(importing.prices.size).toBe(0);
    expect(importing.importLog).toHaveLength(1);
    expect(importing.countOf('loadDecisions')).toBe(0);
    expect(await screen.findByText('3 invoices in Expenses.')).toBeInTheDocument();
    expect(screen.getByText(/^These 3 invoices were already imported on /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('⚠️ while the register fills, the app\'s own reload waits (two years of invoices are many batches)', async () => {
    const importing = fakeImportSource({ suppliers: [SUPPLIER], importLog: [record()] });
    const release = importing.hold('saveExpenses');
    const { user } = await open(importing);
    expect(isBusy()).toBe(false);
    // Not awaited to the end: the file box comes back only when the register has answered.
    const chosen = chooseFiles(user, zip());
    await waitFor(() => { expect(importing.countOf('saveExpenses')).toBe(1); }, LOAD);
    await waitFor(() => { expect(isBusy()).toBe(true); });
    release();
    await chosen;
    await screen.findByText('3 invoices in Expenses.', undefined, LOAD);
    await waitFor(() => { expect(isBusy()).toBe(false); });
  });

  it('choosing the same file twice writes the same three documents', async () => {
    const importing = allOld();
    const { user } = await open(importing);
    await chooseFiles(user, zip());
    await screen.findByText('3 invoices in Expenses.');
    const first = [...importing.expenses.keys()].sort();
    await chooseFiles(user, zip());
    await waitFor(() => { expect(importing.countOf('saveExpenses')).toBe(2); });
    expect([...importing.expenses.keys()].sort()).toEqual(first);
    expect(importing.expenses.size).toBe(3);
  });

  it('a refusal is one line, nothing else changes, and another file can still be chosen', async () => {
    const importing = allOld();
    importing.failWith('saveExpenses', 'permission-denied');
    const { user } = await open(importing);
    await chooseFiles(user, zip());
    expect(await screen.findByText('Expenses not updated: load the same file again.')).toBeInTheDocument();
    expect(importing.expenses.size).toBe(0);
    expect(screen.getByText(/^These 3 invoices were already imported on /)).toBeInTheDocument();
    expect(screen.getByLabelText('Choose the file')).toBeEnabled();
  });

  it('a file of invoices that were not all imported before writes nothing on reading', async () => {
    const importing = fakeImportSource({ suppliers: [SUPPLIER], importLog: [record({ invoiceIds: ['9000000001'] })] });
    const { user } = await open(importing);
    await chooseFiles(user, zip());
    expect(importing.countOf('saveExpenses')).toBe(0);
  });
});
