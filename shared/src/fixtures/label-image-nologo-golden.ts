// The golden file of the image label WITHOUT a logo, recorded from the owner's genera_etichetta.py (disegna) on a FAKE corpus
// by algprobe/label-golden/harness_nologo.py (outside the repository). Read by the no-logo specs.

import goldenText from './label-image-nologo-golden.json?raw';
import type { LabelFont } from '../label-image-layout';

export interface NoLogoGoldenText { x: number; y: number; text: string; font: LabelFont; px: number }
// What the script itself reports about each label (its `info` dictionary).
export interface NoLogoGoldenInfo {
  righe_nome: number;
  misura_nome: number;
  corpo: number;
  interlinea: number;
  righe: number;
  spazio_sopra_sotto: number;
  troppo_lungo: boolean;
  nome_troppo_largo: boolean;
  operatore_troppo_largo: boolean;
}
export interface NoLogoGoldenProduct {
  id: string;
  title: string;
  ingredients: string;
  header: [string, string];
  info: NoLogoGoldenInfo;
  layout: { texts: NoLogoGoldenText[]; rects: number[][] };
  // `font|px|text` → the width the script measured (textlength) / [left, top, bottom] of the ink (textbbox, at y 0).
  widths: Record<string, number>;
  inks: Record<string, [number, number, number]>;
  zplHead: string;
}
export interface NoLogoGolden { products: NoLogoGoldenProduct[] }

export const nologoGolden: NoLogoGolden = JSON.parse(goldenText) as NoLogoGolden;
