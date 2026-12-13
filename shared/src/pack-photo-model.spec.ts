// The ingredient card's pack photo: what is said when a read does not work, and what an answer means (P15).
//
// ⚠️ THE ANSWER'S SHAPE IS A CONTRACT WITH functions/pack-photo-model.js, and the sentence-choosing is the part that matters
// most: exactly one answer may mention the connection (the app's spec checks the words). The dictionaries belong to the app
// (app/src/suppliers/packPhotoKeys.spec.ts).

import { describe, expect, test } from 'vitest';
import {
  MAX_PACK_TEXT, PACK_PHOTO_KEYS, packAnswerKey, packErrorKey, readPackAnswer,
} from './pack-photo-model';

const CODES = [
  'signed-out', 'no-location', 'no-images', 'too-many-images', 'image-too-large', 'images-too-large', 'bad-image',
  'not-allowed', 'person-limit', 'venue-limit', 'photo-off', 'read-failed', 'too-slow', 'nothing-readable', 'refused',
  'truncated', 'no-tool', 'undecodable', 'offline',
];

const FULL = { kj: 1500, kcal: 360, fat: 1.2, saturates: 0.3, carbs: 72, sugars: 0, protein: 11, salt: 0.01 };

describe('the sentences', () => {
  test('every code of the server and of the phone has a key', () => {
    expect(Object.keys(PACK_PHOTO_KEYS).sort()).toEqual([...CODES].sort());
    for (const code of CODES) expect(packErrorKey({ details: { key: code } })).toMatch(/^sup\.pack\.err\.[a-zA-Z]+$/);
  });

  test('a bare Firebase code still lands somewhere sensible, and an unknown one never leaves the screen blank', () => {
    expect(packErrorKey({ code: 'functions/unauthenticated' })).toBe('sup.pack.err.signedOut');
    expect(packErrorKey({ code: 'functions/unavailable' })).toBe('sup.pack.err.offline');
    expect(packErrorKey({ code: 'functions/deadline-exceeded' })).toBe('sup.pack.err.tooSlow');
    for (const err of [null, undefined, {}, new Error('boom'), { code: 'functions/weird' }]) {
      expect(packErrorKey(err)).toBe('sup.pack.err.failed');
    }
  });

  test('a read that worked and found nothing has its own sentences; an unknown reason falls back to «nothing found»', () => {
    expect(packAnswerKey('refused')).toBe('sup.pack.err.refused');
    expect(packAnswerKey('truncated')).toBe('sup.pack.err.tooLong');
    expect(packAnswerKey('who-knows')).toBe('sup.pack.err.nothingFound');
    expect(packAnswerKey(undefined)).toBe('sup.pack.err.nothingFound');
  });
});

describe('what an answer means', () => {
  test('both halves', () => {
    const out = readPackAnswer({ ok: true, text: ' Farina, acqua ', notes: { truncated: false }, nutrition: { per: '100g', values: FULL } });
    expect(out.kind).toBe('read');
    if (out.kind !== 'read') return;
    expect(out.reading.text).toBe('Farina, acqua');
    expect(out.reading.nutrition?.per).toBe('g');
    expect(out.reading.nutrition?.values.sugars).toBe(0);
  });

  test('only the table: the text is empty', () => {
    const out = readPackAnswer({ ok: true, text: '', notes: { truncated: false }, nutrition: { per: '100ml', values: { ...FULL, kj: null } } });
    expect(out.kind === 'read' && out.reading.text).toBe('');
    expect(out.kind === 'read' && out.reading.nutrition?.per).toBe('ml');
    expect(out.kind === 'read' && out.reading.nutrition?.values.kj).toBeNull();
  });

  test('only the list: no nutrition', () => {
    const out = readPackAnswer({ ok: true, text: 'Sale', notes: { truncated: false }, nutrition: null });
    expect(out.kind === 'read' && out.reading.nutrition).toBeNull();
  });

  test('an unknown «per» is «other»; a table of nothing is no table', () => {
    const odd = readPackAnswer({ ok: true, text: 'x', nutrition: { per: 'portion', values: FULL } });
    expect(odd.kind === 'read' && odd.reading.nutrition?.per).toBe('other');
    const empty = readPackAnswer({ ok: true, text: 'x', nutrition: { per: '100g', values: {} } });
    expect(empty.kind === 'read' && empty.reading.nutrition).toBeNull();
  });

  test('a text over the cap is cut and said so', () => {
    const out = readPackAnswer({ ok: true, text: 'x'.repeat(MAX_PACK_TEXT + 10), notes: { truncated: true } });
    expect(out.kind === 'read' && out.reading.text.length).toBe(MAX_PACK_TEXT);
    expect(out.kind === 'read' && out.reading.truncated).toBe(true);
  });

  test('«nothing found» is an answer: a reason, an empty ok, a wrong shape', () => {
    expect(readPackAnswer({ ok: false, reason: 'refused' })).toEqual({ kind: 'nothing', key: 'sup.pack.err.refused' });
    expect(readPackAnswer({ ok: true, text: '', nutrition: null })).toEqual({ kind: 'nothing', key: 'sup.pack.err.nothingFound' });
    for (const bad of [null, undefined, 'x', 7, []]) expect(readPackAnswer(bad).kind).toBe('nothing');
  });

  test('the module never names the verification stamp', async () => {
    const src = (await import('./pack-photo-model.ts?raw')).default as string;
    expect(src.replace(/^\s*\/\/.*$/gm, '')).not.toMatch(/allergensCheckedAt/);
  });
});
