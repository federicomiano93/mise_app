import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { todayISO } from '@mise/shared/day';
import { bookingFixture, fakeBookingsSource } from '../testing/fakeBookingsSource';
import { renderApp } from '../testing/renderApp';
import { isAndroid, printAppJob, printAppUrl } from './printApp';
import { PRINTER_HOST_KEY, PRINT_APP_KEY } from './printerHost';

// «Mise Stampa», our Android app (27 Dec 2026): the slips handed to it instead of the browser. ⚠️ Fake customers.

vi.mock('./reloadPage', () => ({ reloadPage: vi.fn() }));
vi.mock('./openPrintApp', () => ({ openPrintApp: vi.fn() }));
const { openPrintApp } = await import('./openPrintApp');

const LOAD = { timeout: 5000 };
const ANDROID = 'Mozilla/5.0 (Linux; Android 7.1.1; SM-T550) AppleWebKit/537.36 Chrome/101.0.4951.61 Safari/537.36';

function show(path: string) {
  return renderApp(path, {
    session: { location: { country: 'IT' }, name: 'Panificio Prova' },
    data: { bookings: () => fakeBookingsSource([
      bookingFixture({ id: 'A2', date: todayISO(), time: '09:00', customerName: 'Anna; Finta=#', number: 4,
        lines: [{ recipeId: null, productId: 'pF', unitPrice: 12, packSize: null, packUnit: null, weightKg: null, name: 'Focaccia', qty: 1.5, unit: 'kg', note: 'senza cipolla' }],
        total: 18, deposit: null, notes: '' }),
    ]) },
  });
}
// What the app would read out of the address Mise opened.
const opened = () => {
  const url = String(vi.mocked(openPrintApp).mock.calls[0]?.[0]);
  return { url, job: decodeURIComponent(/;S\.job=([^;]*);/.exec(url)?.[1] ?? '') };
};

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => {
  localStorage.removeItem(PRINT_APP_KEY);
  localStorage.removeItem(PRINTER_HOST_KEY);
  vi.mocked(openPrintApp).mockClear();
  vi.restoreAllMocks();
});

describe('the job', () => {
  it('a line per printed line, its style first, «=» between two slips; long lines wrapped', () => {
    expect(printAppJob([[{ text: 'Anna', style: 'big' }, { text: '', style: 'normal' }], [{ text: 'a'.repeat(43), style: 'bold' }]]))
      .toBe(`1\nxAnna\nn\n=\nb${'a'.repeat(42)}\nba`);
  });

  it('⚠️ a line break in a note cannot start a line, or a slip, of its own', () => {
    expect(printAppJob([[{ text: 'uno\n=\ndue', style: 'normal' }]])).toBe('1\nnuno = due');
  });

  it('⚠️ emoji are left out, never cut in half', () => {
    const job = printAppJob([[{ text: `Anna ${'🎂'.repeat(12)} ok`, style: 'big' }]]);
    expect(job).toBe('1\nxAnna  ok');
    expect(() => printAppUrl(job ?? '')).not.toThrow();
  });

  it('⚠️ more than the app takes is refused here', () => {
    expect(printAppJob([])).toBeNull();
    expect(printAppJob(Array.from({ length: 301 }, () => [{ text: 'a', style: 'normal' as const }]))).toBeNull();
    expect(printAppJob(Array.from({ length: 300 }, () => Array.from({ length: 6 }, () => ({ text: 'a'.repeat(42), style: 'normal' as const }))))).toBeNull();
  });

  it('⚠️ the words are an extra, never the address; no app → the printer screen says so', () => {
    const url = printAppUrl('1\nnAnna; x=1#', 'https://mise.test/app/#/bookings/A2');
    expect(url).toBe('intent://slips#Intent;scheme=mise-print;package=app.mise.receiptprinter;S.job=1%0AnAnna%3B%20x%3D1%23'
      + ';S.browser_fallback_url=https%3A%2F%2Fmise.test%2Fapp%2F%23%2Fbookings%2Fprinter%3Fapp%3Dmissing;end');
  });

  it('Android or not', () => {
    expect(isAndroid(ANDROID)).toBe(true);
    expect(isAndroid('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0')).toBe(false);
  });
});

describe('a slip from a booking', () => {
  it('⚠️ goes to the app, not to the browser nor to the Epson; never said to be printed', async () => {
    localStorage.setItem(PRINT_APP_KEY, '1');
    localStorage.setItem(PRINTER_HOST_KEY, '192.168.1.50');
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { user } = show('/bookings/A2');
    const card = await screen.findByRole('region', { name: 'Anna; Finta=#' }, LOAD);
    await user.click(within(card).getByRole('button', { name: 'Print for the lab' }));
    await waitFor(() => { expect(openPrintApp).toHaveBeenCalledTimes(1); });
    expect(opened().job).toBe(`1\nxAnna; Finta=#       1\nn${'-'.repeat(42)}\nb1,5 kg Focaccia\nxsenza cipolla`);
    expect(screen.getByText('Sent to the Mise Print app: it says whether it printed.')).toBeInTheDocument();
    expect(screen.queryByText('Printed ✓')).toBeNull();
    expect(print).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the customer slip, with its prices and the euro', async () => {
    localStorage.setItem(PRINT_APP_KEY, '1');
    const { user } = show('/bookings/A2');
    const card = await screen.findByRole('region', { name: 'Anna; Finta=#' }, LOAD);
    await user.click(within(card).getByRole('button', { name: 'Print for the customer' }));
    await waitFor(() => { expect(openPrintApp).toHaveBeenCalledTimes(1); });
    expect(opened().job).toMatch(/\nn1\. 1,5 kg Focaccia +18,00 €\n/);
  });
});

describe('the printer screen', () => {
  it('not offered away from Android', async () => {
    show('/bookings/printer');
    await screen.findByLabelText('Printer address', undefined, LOAD);
    expect(screen.queryByRole('checkbox', { name: 'Print with the Mise Print app' })).toBeNull();
  });

  it('on Android: ticked, the address is not asked; saved after a question, then a test page through the app', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID);
    localStorage.setItem(PRINTER_HOST_KEY, '192.168.1.50');
    const { user } = show('/bookings/printer');
    await user.click(await screen.findByRole('checkbox', { name: 'Print with the Mise Print app' }, LOAD));
    expect(screen.queryByLabelText('Printer address')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print a test page' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const question = await screen.findByRole('alertdialog', { name: 'Save the printer?' });
    expect(question).toHaveTextContent('with the Mise Print app');
    await user.click(within(question).getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(PRINT_APP_KEY)).toBe('1');
    // The Epson's address stays, for the day the app is turned off.
    expect(localStorage.getItem(PRINTER_HOST_KEY)).toBe('192.168.1.50');
    await user.click(await screen.findByRole('button', { name: 'Print a test page' }));
    expect(opened().job).toContain('\nxDouble size\n');
  });

  it('turned off: the address is asked again and the choice is forgotten', async () => {
    localStorage.setItem(PRINT_APP_KEY, '1');
    const { user } = show('/bookings/printer');
    await user.click(await screen.findByRole('checkbox', { name: 'Print with the Mise Print app' }, LOAD));
    expect(screen.getByLabelText('Printer address')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', { name: 'Save the printer?' })).getByRole('button', { name: 'Save' }));
    expect(localStorage.getItem(PRINT_APP_KEY)).toBeNull();
  });

  it('⚠️ the app is not installed: said', async () => {
    localStorage.setItem(PRINT_APP_KEY, '1');
    const { user, router } = show('/bookings/printer?app=missing');
    const notice = await screen.findByText(/the Mise Print app is not on this device/, undefined, LOAD);
    expect(notice).toHaveAttribute('role', 'alert');
    // Once: the address no longer says it, and unticking takes it away.
    expect(router.state.location.search).toBe('');
    await user.click(screen.getByRole('checkbox', { name: 'Print with the Mise Print app' }));
    expect(notice).not.toBeInTheDocument();
  });
});
