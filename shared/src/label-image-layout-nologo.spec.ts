// The «no logo» layout against the owner's own script. The golden file was recorded from genera_etichetta.py itself by
// algprobe/label-golden/harness_nologo.py on a FAKE corpus (the operator lines swapped for fake ones, no product note
// read): every text it drew, where, in which face and size, every rectangle, every width and every ink box it measured,
// and the numbers it reports about each label. Fed those same measures, the port must draw the same texts at the same
// places, to the last fraction of a pixel — and the same again measured from the font table.

import { describe, expect, test } from 'vitest';
import { layoutNoLogoLabel } from './label-image-layout-nologo';
import type { Ink, NoLogoLabelInput } from './label-image-layout-nologo';
import { producedOnWord } from './label-image-layout';
import type { LayoutElement, Measure } from './label-image-layout';
import { inkLikePillow, measureLikePillow } from './label-image-fonts';
import { labelMetrics } from './label-image-metrics';
import { nologoGolden as golden } from './fixtures/label-image-nologo-golden';
import type { NoLogoGoldenProduct } from './fixtures/label-image-nologo-golden';

const m = labelMetrics();
const table: Measure = (t, f, px) => measureLikePillow(m, t, f, px);
const tableInk: Ink = (t, f, px) => inkLikePillow(m, t, f, px);

const scriptMeasure = (p: NoLogoGoldenProduct): Measure => (text, font, px) => {
  if (text === '') return 0;
  const w = p.widths[`${font}|${px}|${text}`];
  if (w === undefined) throw new Error(`the script never measured «${text}» (${font} ${px}) for ${p.id}`);
  return w;
};
const scriptInk = (p: NoLogoGoldenProduct): Ink => (text, font, px) => {
  const box = p.inks[`${font}|${px}|${text}`];
  if (box === undefined) throw new Error(`the script never boxed «${text}» (${font} ${px}) for ${p.id}`);
  return { left: box[0], top: box[1], bottom: box[2] };
};

const texts = (elements: readonly LayoutElement[]) =>
  elements.filter((e): e is Extract<LayoutElement, { kind: 'text' }> => e.kind === 'text')
    .map(({ x, y, text, font, px }) => ({ x, y, text, font, px }));
const rects = (elements: readonly LayoutElement[]) =>
  elements.filter((e): e is Extract<LayoutElement, { kind: 'rect' }> => e.kind === 'rect').map(e => [e.x0, e.y0, e.x1, e.y1]);

const input = (p: NoLogoGoldenProduct): NoLogoLabelInput => ({
  title: p.title, ingredients: p.ingredients, header: p.header, producedOn: producedOnWord('it'),
});

const byId = (id: string) => golden.products.find(p => p.id === id) as NoLogoGoldenProduct;

describe('the «no logo» layout, against the owner’s script', () => {
  test('the corpus covers the cases that matter', () => {
    const infos = golden.products.map(p => p.info);
    expect(golden.products.length).toBeGreaterThanOrEqual(50);
    expect(infos.some(i => i.righe_nome === 1 && i.misura_nome === 40)).toBe(true);
    expect(infos.some(i => i.righe_nome === 1 && i.misura_nome < 40 && i.misura_nome >= 32)).toBe(true);
    expect(infos.some(i => i.righe_nome >= 2 && i.misura_nome < 32)).toBe(true);
    expect(golden.products.some(p => p.title.includes('|'))).toBe(true);
    expect(golden.products.some(p => !p.title.includes('|') && p.info.righe_nome === 2)).toBe(true);
    expect(infos.some(i => i.nome_troppo_largo)).toBe(true);
    expect(infos.some(i => i.troppo_lungo)).toBe(true);
    expect(infos.some(i => i.operatore_troppo_largo)).toBe(true);
    expect(infos.some(i => i.righe === 1)).toBe(true);
    // The text grows to different sizes, with different leadings, and stays at 18.3 with the leading stretched or not.
    expect(new Set(infos.map(i => i.corpo)).size).toBeGreaterThanOrEqual(7);
    expect(infos.some(i => i.corpo === 18.3 && i.interlinea > 25)).toBe(true);
    expect(infos.some(i => i.corpo === 18.3 && i.interlinea === 25)).toBe(true);
    expect(infos.some(i => i.corpo === 25.8)).toBe(true);
    expect(golden.products.some(p => p.layout.texts.some(t => t.text.includes('’')))).toBe(true);
    expect(golden.products.some(p => p.layout.texts.some(t => t.text.includes("'")))).toBe(true);
  });

  const same = golden.products.map(p => [p.id, p] as const);

  test.each(same)('%s: the same texts, at the same places, in the same faces, with the same numbers', (_id, p) => {
    const laid = layoutNoLogoLabel(input(p), scriptMeasure(p), scriptInk(p));
    expect(texts(laid.elements)).toEqual(p.layout.texts);
    expect(rects(laid.elements)).toEqual(p.layout.rects);
    expect(laid.titleLines.length).toBe(p.info.righe_nome);
    expect(laid.titleSize).toBe(p.info.misura_nome);
    expect(laid.bodySize).toBe(p.info.corpo);
    expect(Math.abs(laid.lineSpacing - p.info.interlinea)).toBeLessThanOrEqual(0.005 + 1e-9);
    expect(laid.lines.length).toBe(p.info.righe);
    expect(Math.abs(laid.spaceAround - p.info.spazio_sopra_sotto)).toBeLessThanOrEqual(0.05 + 1e-9);
    expect(laid.tooLong).toBe(p.info.troppo_lungo);
    expect(laid.tooWide.includes('title')).toBe(p.info.nome_troppo_largo);
    expect(laid.tooWide.includes('header')).toBe(p.info.operatore_troppo_largo);
  });

  test.each(same)('%s: and the same again measured from the font table', (_id, p) => {
    const laid = layoutNoLogoLabel(input(p), table, tableInk);
    expect(texts(laid.elements)).toEqual(p.layout.texts);
    expect(rects(laid.elements)).toEqual(p.layout.rects);
    expect([laid.titleSize, laid.bodySize, laid.lines.length]).toEqual([p.info.misura_nome, p.info.corpo, p.info.righe]);
    expect([laid.tooLong, laid.unmeasurable]).toEqual([p.info.troppo_lungo, false]);
    expect(laid.refused).toBe(p.info.troppo_lungo || p.info.nome_troppo_largo || p.info.operatore_troppo_largo);
  });

  test('the recorded ZPL head is the one the app writes: ~SD28, 640 × 480, turned round, one copy', () => {
    for (const p of golden.products) {
      expect(p.zplHead).toBe('~SD28\n^XA\n^PW640\n^LL480\n^LH0,0\n^POI\n^PR2\n^PQ1\n');
    }
  });

  test('the fixed parts sit where the specification puts them', () => {
    const p = golden.products[0] as NoLogoGoldenProduct;
    const laid = layoutNoLogoLabel(input(p), table, tableInk);
    // The rule: y 108, 2 dots thick, the dots from x 27 to x 613; the date line 14 to 16 dots under «PRODOTTO IL:».
    expect(laid.elements).toContainEqual({ kind: 'rect', x0: 108, y0: 432, x1: 2456, y1: 440 });
    expect(laid.elements).toContainEqual({ kind: 'rect', x0: 640, y0: 1568, x1: 1400, y1: 1576 });
    const produced = texts(laid.elements).find(t => t.text === 'PRODOTTO IL:');
    expect(produced).toMatchObject({ font: 'bold', px: 56 });
    expect((produced as { y: number }).y).toBe(378 * 4);
    const header = texts(laid.elements).filter(t => p.header.includes(t.text));
    expect(header.map(h => [h.y, h.px, h.font])).toEqual([[424 * 4, 73, 'regular'], [446 * 4, 73, 'regular']]);
    // Every header line is centred on the whole label.
    for (const h of header) expect(h.x + table(h.text, 'regular', 73) / 2).toBeCloseTo(1280, 6);
  });

  test('the ink of the first letter of every line lands on x 26 (to the nearest dot)', () => {
    for (const p of golden.products.filter(g => !g.info.nome_troppo_largo && !g.info.troppo_lungo)) {
      const laid = layoutNoLogoLabel(input(p), table, tableInk);
      // The first text of each row of ingredients: the ones at x = 26 dots minus the ink's bearing.
      const body = texts(laid.elements).filter(t => t.font !== 'title' && t.px !== 56 && t.y > 110 * 4 && t.y < 378 * 4);
      const starts = body.filter((t, i) => i === 0 || t.y !== body[i - 1]?.y);
      expect(starts.length).toBe(laid.lines.length);
      for (const t of starts) {
        expect(Math.abs((t.x + inkLikePillow(m, t.text, t.font, t.px).left) / 4 - 26)).toBeLessThanOrEqual(1e-9);
      }
    }
  });

  test('a one-line list grows as far as the text may and then spreads', () => {
    const one = byId('list-1');
    const laid = layoutNoLogoLabel(input(one), table, tableInk);
    expect([laid.bodySize, laid.lines.length]).toEqual([25.8, 1]);
  });
});

describe('what the script drew cut or stopped on is refused here', () => {
  const base = (): NoLogoLabelInput => input(byId('list-5'));

  test('a title still too wide at 22 px on two lines; a header line wider than the label', () => {
    const t = layoutNoLogoLabel(input(byId('title-too-wide')), table, tableInk);
    expect([t.titleSize, t.tooWide, t.refused]).toEqual([22, ['title'], true]);
    const h = layoutNoLogoLabel({ ...base(), header: ['X'.repeat(80), ''] }, table, tableInk);
    expect([h.tooWide, h.refused]).toEqual([['header'], true]);
  });

  test('ingredients that do not leave 14 dots above and below', () => {
    const laid = layoutNoLogoLabel(input(byId('list-32')), table, tableInk);
    expect([laid.tooLong, laid.refused, laid.bodySize, laid.lineSpacing]).toEqual([true, true, 18.3, 25]);
  });

  test('one word wider than a line starts its own line, never after an empty one, and is refused', () => {
    const glued = layoutNoLogoLabel({ ...base(), ingredients: 'INGREDIENTI:' + 'farina,zucchero,BURRO,UOVA,LATTE,sale,lievito,acqua,olio,'.repeat(2) }, table, tableInk);
    expect([glued.tooWide, glued.refused, glued.lines.length, glued.lines[0]?.length]).toEqual([['word'], true, 1, 1]);
  });

  test('a one-word title keeps its one line and shrinks down to 22 (the script stops on it); refused if it still does not fit', () => {
    const fits = layoutNoLogoLabel({ ...base(), title: 'PANETTONCINIALLAMANDORLAEALLARANCIA' }, table, tableInk);
    expect(fits.titleLines).toEqual(['PANETTONCINIALLAMANDORLAEALLARANCIA']);
    expect(fits.titleSize).toBeLessThan(32);
    expect(fits.tooWide).toEqual([]);
    const big = layoutNoLogoLabel({ ...base(), title: 'PANETTONCINIALLAMANDORLAEALLARANCIAEALCIOCCOLATO' }, table, tableInk);
    expect([big.titleLines.length, big.titleSize, big.tooWide]).toEqual([1, 22, ['title']]);
  });

  test('a character the fonts cannot measure refuses the label and says nothing else; decomposed accents are composed first', () => {
    const snow = layoutNoLogoLabel({ ...base(), ingredients: 'farina ☃, sale' }, table, tableInk);
    expect([snow.unmeasurable, snow.refused, snow.tooWide, snow.tooLong]).toEqual([true, true, [], false]);
    const inTitle = layoutNoLogoLabel({ ...base(), title: 'PANE ☃' }, table, tableInk);
    expect([inTitle.unmeasurable, inTitle.refused, inTitle.tooWide]).toEqual([true, true, []]);
    const composed = layoutNoLogoLabel({ ...base(), title: 'PIÙ BUONO', ingredients: 'farina, così sale' }, table, tableInk);
    const nfd = layoutNoLogoLabel({ ...base(), title: 'PIÙ BUONO', ingredients: 'farina, così sale' }, table, tableInk);
    expect([nfd.unmeasurable, nfd.refused]).toEqual([false, false]);
    expect(nfd.titleLines).toEqual(['PIÙ BUONO']);
    expect(nfd).toEqual(composed);
  });

  test('growth stops where every word still fits: a short list of long glued words is laid out, not refused', () => {
    const glued = 'acqua,farina,sale,lievito,zucchero,olio,semi,miele,uva';
    const laid = layoutNoLogoLabel({ ...base(), ingredients: glued }, table, tableInk);
    expect([laid.tooWide, laid.refused]).toEqual([[], false]);
    expect(laid.bodySize).toBeGreaterThanOrEqual(18.3);
    expect(laid.bodySize).toBeLessThan(25.8);
    // One half-point bigger and the word would not fit its line: that is where the growth stopped.
    const px = Math.round((laid.bodySize + 0.5) * 4);
    const wider = Math.max(...glued.split(' ').map(w => table(w, 'regular', px)));
    expect(wider).toBeGreaterThan(586 * 4);
    // A word wider than the line even at 18.3 is still refused.
    const huge = layoutNoLogoLabel({ ...base(), ingredients: glued.repeat(3) }, table, tableInk);
    expect([huge.bodySize, huge.tooWide, huge.refused]).toEqual([18.3, ['word'], true]);
  });

  test('empty or blank ingredients are refused with their own reason, never an error', () => {
    for (const ingredients of ['', '   ', ' \n ']) {
      const laid = layoutNoLogoLabel({ ...base(), ingredients }, table, tableInk);
      expect([laid.missing, laid.refused, laid.unmeasurable, laid.tooLong]).toEqual([['ingredients'], true, false, false]);
    }
  });

  test('no operator on the label: both header lines empty or blank is refused with its own reason; one line is enough', () => {
    for (const header of [['', ''], ['  ', ' 	']] as const) {
      const laid = layoutNoLogoLabel({ ...base(), header }, table, tableInk);
      expect([laid.missing, laid.refused]).toEqual([['header'], true]);
    }
    const one = layoutNoLogoLabel({ ...base(), header: ['', base().header[1]] }, table, tableInk);
    expect([one.missing, one.refused]).toEqual([[], false]);
    expect(layoutNoLogoLabel(base(), table, tableInk).missing).toEqual([]);
  });

  test('a header line must fit inside the side margins (588 dots), not the whole 640 — a deliberate deviation from the script', () => {
    // The script only refuses a line wider than the whole label; here it is never clipped, and the die-cut drifts at the paper edge.
    let n = 1;
    while (table('X'.repeat(n + 1), 'regular', 73) <= 588 * 4) n++;
    const fits = layoutNoLogoLabel({ ...base(), header: ['X'.repeat(n), ''] }, table, tableInk);
    const over = layoutNoLogoLabel({ ...base(), header: ['X'.repeat(n + 1), ''] }, table, tableInk);
    expect(table('X'.repeat(n + 1), 'regular', 73)).toBeLessThanOrEqual(640 * 4);
    expect([fits.tooWide, over.tooWide]).toEqual([[], ['header']]);
  });

  test('an empty header line keeps its place and draws nothing', () => {
    const both = layoutNoLogoLabel(base(), table, tableInk);
    const one = layoutNoLogoLabel({ ...base(), header: [base().header[0], ''] }, table, tableInk);
    expect(texts(one.elements).length).toBe(texts(both.elements).length - 1);
    expect(one.spaceAround).toBe(both.spaceAround);
  });

  test('the bold words are Mise’s checked words: the nine the script checks but never printed bold are bold here', () => {
    const ingredients = 'INGREDIENTI: farina di SPELTA, ALBUME, TUORLO, SIERO, CASEINA, YOGURT, MANDORLA, NOCCIOLA, PISTACCHIO, zucchero.';
    const laid = texts(layoutNoLogoLabel({ ...base(), ingredients }, table, tableInk).elements);
    for (const w of ['SPELTA', 'ALBUME', 'TUORLO', 'SIERO', 'CASEINA', 'YOGURT', 'MANDORLA', 'NOCCIOLA', 'PISTACCHIO']) {
      expect(laid.find(t => t.text === w)?.font).toBe('bold');
    }
  });

  test('«PRODOTTO IL:» follows the language handed in', () => {
    const en = layoutNoLogoLabel({ ...base(), producedOn: producedOnWord('en') }, table, tableInk);
    expect(texts(en.elements).some(t => t.text === 'PRODUCED ON:' && t.px === 56 && t.font === 'bold')).toBe(true);
    expect(texts(en.elements).some(t => t.text === 'PRODOTTO IL:')).toBe(false);
  });
});
