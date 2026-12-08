import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecipeFullScreen } from './RecipeFullScreen';

// jsdom has no modal <dialog>: the view only needs showModal() and close() to exist.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
});

const rows = [
  { name: 'Whole eggs', num: '400', unit: 'g', dividerAfter: true },
  { name: 'Salt', num: '', unit: 'to taste', note: '→ 5 g + 5 g' },
  { name: 'Flour', num: '1000', unit: 'g', dividerAfter: true },
];

function show(onClose = vi.fn()) {
  render(<RecipeFullScreen name="Focaccia" rows={rows} total={{ name: 'Total', num: '1464', unit: 'g' }} storageKey="mise.testZoomStep" onClose={onClose} />);
  return within(screen.getByRole('dialog', { name: 'Focaccia' }));
}

describe('RecipeFullScreen', () => {
  it('reads each row unit, then number, then name', () => {
    const view = show();
    const first = Array.from(view.getAllByRole('row')[0]?.querySelectorAll('td') ?? []).map(cell => cell.textContent);
    expect(first).toEqual(['g', '400', 'Whole eggs']);
  });

  it('shows a unit-only amount in the unit cell and leaves the number empty', () => {
    const view = show();
    const cells = Array.from(view.getByText('Salt').closest('tr')?.querySelectorAll('td') ?? []).map(cell => cell.textContent);
    expect(cells).toEqual(['to taste', '', 'Salt']);
  });

  it('marks a divider under its row, and never under the last row', () => {
    show();
    const marks = Array.from(document.querySelectorAll('tbody')).map(part => part.getAttribute('data-divider-after'));
    expect(marks).toEqual(['true', null, null]);
  });

  it('sets the total apart from the ingredient rows, with its unit and number', () => {
    show();
    const total = document.querySelector('tfoot');
    expect(total).not.toBeNull();
    expect(Array.from(total?.querySelectorAll('td') ?? []).map(cell => cell.textContent).filter(text => text !== '')).toEqual(['g', '1464', 'Total']);
    expect(document.querySelectorAll('tbody tr td')).not.toContain(within(total as HTMLElement).queryByText('Total'));
  });

  it('puts the split note on its own line under its row, in the name column', () => {
    const view = show();
    const note = view.getByText('→ 5 g + 5 g');
    const row = note.closest('tr');
    expect(row?.previousElementSibling?.textContent).toBe('to tasteSalt');
    expect(row?.lastElementChild).toBe(note);
  });

  it('changes the text size with − and +, and stops at the ends', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('mise.testZoomStep', '0');
    const view = show();
    const dialog = screen.getByRole('dialog', { name: 'Focaccia' });
    const size = () => dialog.style.fontSize;
    const start = size();
    await user.click(view.getByRole('button', { name: 'Smaller text' }));
    expect(size()).toBe(start);
    expect(view.getByRole('button', { name: 'Smaller text' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(view.getByRole('button', { name: 'Larger text' }));
    expect(size()).not.toBe(start);
  });
});
