import { describe, expect, it } from 'vitest';
import { imageLabelJob } from './image-label-print';
import { readReadyLabel, readyLabelBitmap } from './ready-label';
import { imageLabelZpl, z64Field } from './zpl-z64';
import type { Deflate, Inflate } from './zpl-z64';

// shared/ has no DOM or Node types; Node 18+ has the Compression Streams as globals (as in zpl-z64.spec.ts).
declare const CompressionStream: new (format: string) => unknown;
declare const DecompressionStream: new (format: string) => unknown;
declare const Blob: new (parts: unknown[]) => { stream(): { pipeThrough(t: unknown): unknown } };
declare const Response: new (body: unknown) => { arrayBuffer(): Promise<ArrayBuffer> };
const through = (T: new (f: string) => unknown) => async (bytes: Uint8Array) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new T('deflate'))).arrayBuffer());
const deflate: Deflate = through(CompressionStream);
const inflate: Inflate = through(DecompressionStream);

const bitmap = (width = 640, height = 480) => {
  const bytesPerRow = Math.ceil(width / 8);
  const bits = new Uint8Array(bytesPerRow * height);
  bits[0] = 0xff;
  bits[bits.length - 1] = 0x01;
  return { width, height, bytesPerRow, bits };
};

const doc = async (extra: Record<string, unknown> = {}) => ({
  id: 'x', bakery: 'b', name: 'Test label', width: 640, height: 480, bytesPerRow: 80,
  graphic: await z64Field(bitmap(), deflate), rotate180: true, ...extra,
});

describe('readReadyLabel', () => {
  it('reads a whole document and drops what the screen has no use for', async () => {
    const stored = await doc();
    expect(readReadyLabel({ ...stored, source: 'made up' })).toEqual({
      id: 'x', name: 'Test label', width: 640, height: 480, bytesPerRow: 80, graphic: stored.graphic, rotate180: true,
    });
  });

  it('refuses anything that is not a picture a label can be', async () => {
    const bad: Record<string, unknown>[] = [
      { name: '' }, { name: '   ' }, { name: 'x'.repeat(201) }, { name: 5 }, { id: '' },
      { width: 0 }, { width: 640.5 }, { width: '640' }, { width: 1025, bytesPerRow: 129 }, { height: 0 }, { height: 2001 },
      { bytesPerRow: 79 }, { graphic: 'ABCD' }, { graphic: ':Z64:abc' }, { graphic: ':Z64:ab~c:0000' },
      { graphic: `:Z64:${'A'.repeat(19000)}:0000` }, { graphic: undefined },
    ];
    for (const extra of bad) expect(readReadyLabel(await doc(extra)), JSON.stringify(extra).slice(0, 60)).toBeNull();
    expect(readReadyLabel(null)).toBeNull();
  });

  it('takes a name of 200 characters', async () => {
    expect(readReadyLabel(await doc({ name: 'x'.repeat(200) }))).not.toBeNull();
  });
});

describe('readyLabelBitmap', () => {
  it('unpacks the very dots, and they make a job the queue accepts', async () => {
    const label = readReadyLabel(await doc())!;
    const dots = await readyLabelBitmap(label, inflate);
    expect(dots).toEqual(bitmap());
    const payload = await imageLabelZpl(dots!, { copies: 3, rotate180: label.rotate180 }, deflate);
    expect(imageLabelJob({ payload, copies: 3, createdBy: 'u', bakery: 'b', now: 0 })).not.toBeNull();
  });

  it('is null for a wrong check, or a size that is not the one declared', async () => {
    const label = readReadyLabel(await doc())!;
    const wrongCrc = label.graphic.endsWith('0000') ? '1111' : '0000';
    expect(await readyLabelBitmap({ ...label, graphic: label.graphic.slice(0, -4) + wrongCrc }, inflate)).toBeNull();
    expect(await readyLabelBitmap({ ...label, height: 479 }, inflate)).toBeNull();
  });
});
