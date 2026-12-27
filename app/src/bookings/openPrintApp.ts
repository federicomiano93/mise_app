// Its own file so that a test can stand in for it (like reloadPage.ts): jsdom cannot leave the page.
export function openPrintApp(url: string): void {
  window.location.href = url;
}
