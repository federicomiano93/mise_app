import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import slipPageHref from './booking-slip-page.css?url';
import piecePageHref from './booking-slip-piece-page.css?url';
import sheetPageHref from './booking-slip-sheet-page.css?url';
import summaryPageHref from './booking-summary-page.css?url';

// The host a booking's slip prints from (18 Nov 2026): built when a print button is pressed, removed once the person is back
// in the app. The label's print host (recipes/printHost.tsx) paid for every rule below on the lab tablet; this is the same
// road for a different piece of paper, kept in this folder because one feature never imports another's.
//
// ⚠️⚠️ IT OUTLIVES THE SCREEN, ON PURPOSE: on Android Chrome window.print() does not block, so the person can leave the booking
// with the print dialog still up, and a host owned by the screen would vanish with it — a blank slip. So it has its OWN React
// root, appended to <body> (booking-slip.css hides every other child of the body while it prints).
//
// ⚠️⚠️ `afterprint` ONLY ARMS THE REMOVAL. Android fires it as soon as print() hands over, BEFORE the system's print screen has
// laid the page out; a host removed then leaves nothing to print. So the host waits for the first sign the person is back in
// the page — a pointer or a key — which cannot happen while the system's print screen covers it.
//
// ⚠️ THE `slip-printing` CLASS ON <html> AND THE 80 mm PAGE LIVE EXACTLY AS LONG AS THE HOST (closeSlipHost, the one way out):
// left behind, every later print of the app would come out blank or on receipt paper.
export const SLIP_PRINTING_CLASS = 'slip-printing';
export const SLIP_HOST_ID = 'bookingSlip';
export const SLIP_PAGE_ID = 'bookingSlipPage';
// The short page of the lab slips «Uno per pezzo» (bookings rebuild step 4): booking-slip-piece-page.css.
export const SLIP_PIECE_PAGE_ID = 'bookingSlipPiecePage';
// The A4 sheets of «Stampa fascia»: booking-slip-sheet-page.css.
export const SLIP_SHEET_PAGE_ID = 'bookingSlipSheetPage';
// The A4 pages of the bookings summary and of the order list («Stampa fascia», «Elenco»): booking-summary-page.css.
export const SLIP_SUMMARY_PAGE_ID = 'bookingSummaryPage';
export const SLIP_PAGE_OFF = 'not all';
export const SLIP_PAGE_ON = 'print';

// Which paper a print is laid out on: the 297 mm page of every slip, the 100 mm page of the per-piece lab slips, A4 slips, or the plain A4 pages (summary and order list).
export type SlipPage = 'receipt' | 'piece' | 'sheet' | 'summary';

// A static file, linked switched off as soon as this module loads (the browser downloads it anyway, so it is there when Print
// is pressed), never CSS built at run time (the page's CSP).
function pageLink(id: string, href: string): HTMLLinkElement {
  const existing = document.getElementById(id);
  if (existing instanceof HTMLLinkElement) return existing;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = href;
  link.media = SLIP_PAGE_OFF;
  document.head.appendChild(link);
  return link;
}

const slipPageLink = (): HTMLLinkElement => pageLink(SLIP_PAGE_ID, slipPageHref);
const piecePageLink = (): HTMLLinkElement => pageLink(SLIP_PIECE_PAGE_ID, piecePageHref);
const sheetPageLink = (): HTMLLinkElement => pageLink(SLIP_SHEET_PAGE_ID, sheetPageHref);
const summaryPageLink = (): HTMLLinkElement => pageLink(SLIP_SUMMARY_PAGE_ID, summaryPageHref);

const PAGE_LINKS: Readonly<Record<SlipPage, () => HTMLLinkElement>> = { receipt: slipPageLink, piece: piecePageLink, sheet: sheetPageLink, summary: summaryPageLink };

for (const link of Object.values(PAGE_LINKS)) link();

const BACK_IN_PAGE = ['pointerdown', 'keydown'] as const;

let current: { root: Root; node: HTMLElement; armed: () => void; back: () => void } | null = null;

export function closeSlipHost(): void {
  if (current === null) return;
  const { root, node, armed, back } = current;
  current = null;
  window.removeEventListener('afterprint', armed);
  for (const type of BACK_IN_PAGE) window.removeEventListener(type, back, true);
  root.unmount();
  node.remove();
  document.documentElement.classList.remove(SLIP_PRINTING_CLASS);
  for (const link of Object.values(PAGE_LINKS)) link().media = SLIP_PAGE_OFF;
}

// Puts the slip in the document (flushSync: it is there before print() is called) and opens the browser's print dialog.
// One host at a time: a second print removes the old one first. ⚠️ ONE PAGE SIZE PER PRINT: only the asked page's stylesheet is on.
export function printSlip(content: ReactNode, print: () => void = () => { window.print(); }, page: SlipPage = 'receipt'): void {
  closeSlipHost();
  const node = document.createElement('div');
  node.id = SLIP_HOST_ID;
  document.body.appendChild(node);
  document.documentElement.classList.add(SLIP_PRINTING_CLASS);
  PAGE_LINKS[page]().media = SLIP_PAGE_ON;
  const root = createRoot(node);
  const back = () => { closeSlipHost(); };
  // Capture phase: the removal happens before anything the tap or key goes on to do.
  const armed = () => {
    window.removeEventListener('afterprint', armed);
    for (const type of BACK_IN_PAGE) window.addEventListener(type, back, true);
  };
  current = { root, node, armed, back };
  window.addEventListener('afterprint', armed);
  flushSync(() => { root.render(content); });
  print();
}
