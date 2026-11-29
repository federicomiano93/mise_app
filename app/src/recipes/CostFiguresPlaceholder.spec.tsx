import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithSession } from '../testing/renderWithSession';
import { CostFiguresPlaceholder } from './CostFiguresPlaceholder';

// The empty frame of the recipe's Food cost card: busy for a screen reader, its words hidden from it (and from the eye) but taking their room.

describe('CostFiguresPlaceholder', () => {
  it('is busy, and its labels are in the page but hidden from the accessibility tree', () => {
    const { container } = renderWithSession(<CostFiguresPlaceholder />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.textContent).toContain('Food cost');
    expect(container.textContent).toContain('Suggested price');
    expect(container.textContent).toContain('Cost per piece');
    expect(screen.queryByText('Food cost')).not.toBeNull();
    expect(screen.queryByText('Food cost')!.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
