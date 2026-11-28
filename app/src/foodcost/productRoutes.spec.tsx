import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';
import { NO_ORIGIN } from './foodcostPath';
import { ProductRoutesProvider, useAfterFirstSave, useHistoryLeave, useOpenBelow } from './productRoutes';
import type { ProductRoutes } from './productRoutes';
import { useProductExit } from './useProductExit';

// A fake host: cards live at /host/<id>, histories at /host/<id>/h, the parent of every card is /host.
const routes: ProductRoutes = {
  card: id => `/host/${id}`,
  history: id => `/host/${id}/h`,
  up: () => '/host',
  below: { fromBelow: true },
  cameFromAbove: state => typeof state === 'object' && state !== null && 'fromBelow' in state,
};

function Where() {
  const { pathname, state } = useLocation();
  return <p data-testid="where">{pathname}|{JSON.stringify(state)}</p>;
}

function Buttons({ id }: { id: string }) {
  const { leave, goBack } = useProductExit(id, NO_ORIGIN);
  const { openCard, openHistory } = useOpenBelow(NO_ORIGIN);
  const historyLeave = useHistoryLeave(id, NO_ORIGIN);
  const afterFirstSave = useAfterFirstSave(NO_ORIGIN);
  return (
    <>
      <button onClick={leave}>leave</button>
      <button onClick={goBack}>goBack</button>
      <button onClick={() => { openCard('b'); }}>openCard</button>
      <button onClick={() => { openHistory(id); }}>openHistory</button>
      <button onClick={historyLeave}>historyLeave</button>
      <button onClick={() => { afterFirstSave('fresh'); }}>first</button>
      <button onClick={() => { afterFirstSave('fresh', created => { document.title = created; }); }}>firstHosted</button>
    </>
  );
}

function renderAt(entries: Parameters<typeof MemoryRouter>[0]['initialEntries'], index?: number) {
  return render(
    <MemoryRouter {...(entries === undefined ? {} : { initialEntries: entries })} {...(index === undefined ? {} : { initialIndex: index })}>
      <ProductRoutesProvider value={routes}>
        <Routes>
          <Route path="*" element={<><Buttons id="a" /><Where /></>} />
        </Routes>
      </ProductRoutesProvider>
    </MemoryRouter>,
  );
}

describe('hosted product routes', () => {
  it('goes one level up with the browser Back when the entry behind is the parent', async () => {
    renderAt(['/host', { pathname: '/host/a', state: { fromBelow: true } }], 1);
    await userEvent.click(screen.getByText('leave'));
    expect(screen.getByTestId('where').textContent).toMatch(/^\/host\|/);
  });

  it('replaces itself with the parent when it was opened by its address', async () => {
    renderAt(['/host/a']);
    await userEvent.click(screen.getByText('goBack'));
    expect(screen.getByTestId('where').textContent).toMatch(/^\/host\|/);
  });

  it('opens a card and a history one level down with the host marker, never replacing', async () => {
    renderAt(['/host/a']);
    await userEvent.click(screen.getByText('openCard'));
    expect(screen.getByTestId('where').textContent).toBe('/host/b|{"fromBelow":true}');
    await userEvent.click(screen.getByText('openHistory'));
    expect(screen.getByTestId('where').textContent).toBe('/host/a/h|{"fromBelow":true}');
  });

  it('steps a history up to its card, by Back or by replacing', async () => {
    renderAt(['/host/a/h']);
    await userEvent.click(screen.getByText('historyLeave'));
    expect(screen.getByTestId('where').textContent).toMatch(/^\/host\/a\|/);
  });

  it('gives a first save its own address, or tells the host', async () => {
    renderAt(['/host/new']);
    await userEvent.click(screen.getByText('first'));
    expect(screen.getByTestId('where').textContent).toMatch(/^\/host\/fresh\|/);
    document.title = '';
    await userEvent.click(screen.getByText('firstHosted'));
    expect(document.title).toBe('fresh');
  });
});
