import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { loadCostHost, usePreloadCostHost } from './CostScreen';
import { createCostStoreSlot } from './costStoreSlot';

// Step B1 (29 Nov 2026), F1 and F2: the Food cost chunk is fetched at idle by ONE loader, and the Food cost store of a visit lives in a slot
// the Ricettario closes.

describe('the slot of the Ricettario’s one Food cost store', () => {
  it('makes the value once, hands the same one to everybody, and stops it once when the Ricettario closes', () => {
    const slot = createCostStoreSlot();
    const stop = vi.fn();
    const make = vi.fn(() => ({ value: { name: 'store' }, stop }));
    const first = slot.obtain(make);
    expect(slot.obtain(make)).toBe(first);
    expect(make).toHaveBeenCalledTimes(1);
    slot.close();
    expect(stop).toHaveBeenCalledTimes(1);
    slot.close();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('lets go of what it held: the next visit starts from nothing', () => {
    const slot = createCostStoreSlot();
    const first = slot.obtain(() => ({ value: { n: 1 }, stop: () => undefined }));
    slot.close();
    expect(slot.obtain(() => ({ value: { n: 2 }, stop: () => undefined }))).not.toBe(first);
  });

  it('is empty until somebody asks: closing an unused slot stops nothing', () => {
    expect(() => { createCostStoreSlot().close(); }).not.toThrow();
  });
});

describe('the one loader of the Food cost chunk', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('is one promise however many ask (the preload and the lazy part share it)', () => {
    expect(loadCostHost()).toBe(loadCostHost());
  });

  it('preloads only for whoever may open Food cost, and only when idle', async () => {
    vi.useFakeTimers();
    const asked = vi.spyOn(window, 'setTimeout');
    function Probe({ wanted }: { wanted: boolean }) {
      usePreloadCostHost(wanted);
      return null;
    }
    const before = asked.mock.calls.length;
    render(<Probe wanted={false} />);
    expect(asked.mock.calls.length).toBe(before);
    render(<Probe wanted />);
    // Idle callbacks where the browser has them (jsdom has none: the timer fallback).
    expect(asked.mock.calls.length).toBeGreaterThan(before);
    asked.mockRestore();
  });
});
