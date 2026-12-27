// printApp.ts — a booking slip handed to «Mise Stampa», our own small Android app (print-app/, 27 Dec 2026).
//
// A web page cannot open a plain connection to a printer, so a receipt printer that is not Epson's fiscal one (the shop's ST20)
// is out of the browser's reach. The app is not: this file only opens it, with the slips' words, and it prints them, says on its
// own screen how it went, and comes back here.
//
// ⚠️ THE WORDS TRAVEL AS AN EXTRA (`S.job`), NEVER IN THE ADDRESS: Android writes the address of what it opens in its system log,
// and not the extras. Nothing leaves the tablet but for the printer.
//
// ⚠️ THIS PAGE NEVER LEARNS THE OUTCOME, so it never says «printed»: only that the app was opened.

import { printerPath } from './bookingsPath';
import { PRINT_APP_KEY } from './printerHost';
import { wrapLines } from './receiptPrinter';
import type { SlipLine, SlipStyle } from './receiptPrinter';

export const PRINT_APP_PACKAGE = 'app.mise.receiptprinter';

// ⚠️ THE SAME LIMITS AS THE APP'S (print-app/src/…/Slips.java): what it would refuse is not sent.
const MAX_CHARS = 60_000;
const MAX_SLIPS = 300;
const MAX_LINES = 400;

const STYLE: Readonly<Record<SlipStyle, string>> = { normal: 'n', bold: 'b', big: 'x' };

export const isAndroid = (agent: string = navigator.userAgent): boolean => /\bAndroid\b/.test(agent);

// Whether this device prints with the app. Guarded like the printer's address: no storage is «no».
export function usesPrintApp(): boolean {
  try { return window.localStorage.getItem(PRINT_APP_KEY) === '1'; } catch { return false; }
}

export function writePrintApp(on: boolean): boolean {
  try {
    if (on) window.localStorage.setItem(PRINT_APP_KEY, '1'); else window.localStorage.removeItem(PRINT_APP_KEY);
    return true;
  } catch {
    return false;
  }
}

// The slips as the app reads them: «1», then a line per printed line (its style's letter and its words), «=» between two slips.
// Null when they are more than it takes. ⚠️ wrapLines takes every line break out of the words, so none can start a line of its own.
export function printAppJob(documents: readonly (readonly SlipLine[])[]): string | null {
  // ⚠️ Emoji go first: the printer has none, and wrapLines may cut one in half, which cannot be put in an address (URIError).
  const slips = documents.map(lines => wrapLines(lines.map(line => ({ ...line, text: line.text.replace(/[\ud800-\udfff]/g, '') }))).map(line => `${STYLE[line.style]}${line.text}`));
  if (slips.length === 0 || slips.length > MAX_SLIPS || slips.some(slip => slip.length === 0 || slip.length > MAX_LINES)) return null;
  const job = `1\n${slips.map(slip => slip.join('\n')).join('\n=\n')}`;
  return job.length > MAX_CHARS ? null : job;
}

// Where Chrome goes when the app is not on this device: the printer screen, which says so.
export const APP_MISSING = 'app=missing';

export function printAppUrl(job: string, page: string = window.location.href): string {
  const missing = `${page.split('#')[0] ?? ''}#${printerPath()}?${APP_MISSING}`;
  return `intent://slips#Intent;scheme=mise-print;package=${PRINT_APP_PACKAGE}`
    + `;S.job=${encodeURIComponent(job)};S.browser_fallback_url=${encodeURIComponent(missing)};end`;
}
