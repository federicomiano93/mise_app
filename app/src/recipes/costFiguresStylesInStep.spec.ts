import { describe, expect, test } from 'vitest';

// ⚠️ THE EMPTY FRAME AND THE REAL CARD MUST BE THE SAME HEIGHT, or the page jumps when the figures arrive. The frame's stylesheet
// (recipes/CostFiguresPlaceholder.module.css) copies the metrics of the figures' (foodcost/RecipeCostFigures.module.css); this spec fails when one
// side changes and the other does not. Read as raw text, like css-modules.spec.ts.
const placeholder = import.meta.glob<string>('./CostFiguresPlaceholder.module.css', { query: '?raw', import: 'default', eager: true });
const real = import.meta.glob<string>('../foodcost/RecipeCostFigures.module.css', { query: '?raw', import: 'default', eager: true });

// The declarations of one rule (`.name { … }`, or a group `.a,\n.b { … }` it appears in), as a sorted list, comments left out.
function rule(css: string, name: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? '').split(',').map(selector => selector.trim());
    if (!selectors.includes(`.${name}`)) continue;
    return (match[2] ?? '').split(';').map(line => line.trim().replace(/\s+/g, ' ')).filter(line => line !== '').sort();
  }
  return [];
}

const PLACEHOLDER = Object.values(placeholder)[0] ?? '';
const REAL = Object.values(real)[0] ?? '';

describe('the Food cost card and its empty frame stay in step', () => {
  test('both stylesheets are read', () => {
    expect(rule(REAL, 'card').length).toBeGreaterThan(5);
    expect(rule(PLACEHOLDER, 'card').length).toBeGreaterThan(5);
  });

  test.each(['lines', 'line', 'label', 'value', 'light', 'dot', 'open'])('.%s has the same declarations', name => {
    const expected = rule(REAL, name);
    expect(expected.length).toBeGreaterThan(0);
    expect(rule(PLACEHOLDER, name)).toEqual(expected);
  });

  // The real card is one flex column on the button; the frame splits it in two: .card keeps the box, .content the flex column.
  test('the frame’s .card and .content together are the real .card', () => {
    const own = (declarations: string[]) => declarations.filter(line => !line.startsWith('visibility'));
    const frame = [...rule(PLACEHOLDER, 'card'), ...own(rule(PLACEHOLDER, 'content'))].sort();
    // What only a button needs: the pointer.
    const button = rule(REAL, 'card').filter(line => !line.startsWith('cursor'));
    expect(frame).toEqual(button);
  });
});
