// ready-label.ts — a «ready label»: a finished label picture stored in the database (locations/{lid}/ready-labels) and
// printed exactly as it is on a Zebra, through the print queue. NEW IN MISE 2 (no original in js/), so not paired; PURE, no DOM.
//
// ⚠️ NOTHING IS LAID OUT HERE AND NOTHING IS WRITTEN BY A CLIENT: the pictures are loaded by a script on the owner's request.
// What this module does is refuse a document that is not exactly a picture a label can be, because the dots go straight to
// a printer: a wrong size or a damaged field would come out as a wrong label.

import type { Bitmap } from './label-image-raster';
import { readZ64 } from './zpl-z64';
import type { Inflate } from './zpl-z64';

export const MAX_READY_NAME = 200;
export const MAX_READY_WIDTH = 1024;
export const MAX_READY_HEIGHT = 2000;
// The job carries the field and a few commands, and the queue refuses more than 20 000 characters.
export const MAX_READY_GRAPHIC = 19000;

export interface ReadyLabel {
  readonly id: string;
  readonly name: string;
  // Dots, 8 to the millimetre.
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  // `:Z64:<base64>:<CRC>` (zpl-z64.ts).
  readonly graphic: string;
  readonly rotate180: boolean;
}

const whole = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;

export function readReadyLabel(doc: unknown): ReadyLabel | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const { id, name, width, height, bytesPerRow, graphic, rotate180 } = doc as Record<string, unknown>;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_READY_NAME) return null;
  if (!whole(width, MAX_READY_WIDTH) || !whole(height, MAX_READY_HEIGHT)) return null;
  if (bytesPerRow !== Math.ceil(width / 8)) return null;
  if (typeof graphic !== 'string' || graphic.length > MAX_READY_GRAPHIC || !/^:Z64:[A-Za-z0-9+/]+={0,2}:[0-9A-F]{4}$/.test(graphic)) return null;
  return { id, name, width, height, bytesPerRow: bytesPerRow as number, graphic, rotate180: rotate180 === true };
}

// The dots. Null when the field does not unpack, its check does not match, or it is not exactly the size the document says.
export async function readyLabelBitmap(label: ReadyLabel, inflate: Inflate): Promise<Bitmap | null> {
  const bits = await readZ64(label.graphic, inflate);
  if (bits === null || bits.length !== label.bytesPerRow * label.height) return null;
  return { width: label.width, height: label.height, bytesPerRow: label.bytesPerRow, bits };
}
