import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { NEW_OPENER, SHEET_TITLE, priceOpener, productOpener, useHandBackState } from './handBack';

// The openers are real buttons; the focus is what the section hands back.
function setup() {
  const { result } = renderHook(() => useHandBackState());
  const handBack = result.current;
  const button = (name: string): HTMLButtonElement => {
    const node = document.createElement('button');
    document.body.append(node);
    handBack.register(name, node);
    return node;
  };
  return { handBack, button };
}

describe('the prices sheet in the hand-back', () => {
  it('hands a product opened from the sheet back to the sheet\'s row, not the list\'s', () => {
    const { handBack, button } = setup();
    const listRow = button(productOpener('a'));
    const sheetRow = button(priceOpener('a'));
    handBack.expect(productOpener('a'));
    handBack.viaPrices();
    handBack.deliver(true);
    expect(sheetRow).toHaveFocus();
    expect(listRow).not.toHaveFocus();
  });

  it('keeps what is expected when the sheet merely arrives, for the list that is still to come back', () => {
    const { handBack, button } = setup();
    const opener = button('prices');
    handBack.expect('prices');
    handBack.deliver(true);
    expect(opener).not.toHaveFocus();
    handBack.deliver();
    expect(opener).toHaveFocus();
  });

  it('falls back to the sheet\'s title, not the hidden «New product», when the row is gone', () => {
    const { handBack, button } = setup();
    const newButton = button(NEW_OPENER);
    const title = button(SHEET_TITLE);
    handBack.expect(productOpener('gone'));
    handBack.viaPrices();
    handBack.deliver(true);
    expect(title).toHaveFocus();
    expect(newButton).not.toHaveFocus();
  });

  it('forgets a «via the sheet» left over, so the list\'s own row takes the focus', () => {
    const { handBack, button } = setup();
    const listRow = button(productOpener('a'));
    const sheetRow = button(priceOpener('a'));
    handBack.expect(productOpener('a'));
    handBack.viaPrices();
    handBack.deliver();
    expect(listRow).toHaveFocus();
    expect(sheetRow).not.toHaveFocus();
  });
});
