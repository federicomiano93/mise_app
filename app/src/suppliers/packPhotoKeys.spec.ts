import { describe, expect, it } from 'vitest';
import { PACK_PHOTO_KEYS, packAnswerKey, packErrorKey } from '@mise/shared/pack-photo-model';
import { en } from '../i18n/en';
import { it as italian } from '../i18n/it';
import sheetSource from '../records/PackPhotoSheet.tsx?raw';
import sectionsSource from '../records/AllergenSections.tsx?raw';

// The walk of the pack reader's table: every one of the 19 codes lands on a sentence that exists in BOTH dictionaries, and only
// the offline one blames the connection (the same walk as the recipe reader's, recipes/photoKeys.spec.ts).

const CODES = Object.keys(PACK_PHOTO_KEYS);
const NOT_ERRORS = ['nothing-readable', 'refused', 'truncated', 'no-tool'];
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('the pack photo sentences', () => {
  it('has the 19 codes of the current app', () => {
    expect(CODES).toHaveLength(19);
  });

  it.each(CODES)('«%s» maps to a key that exists in English and in Italian', codeName => {
    const key = packErrorKey({ details: { key: codeName } });
    expect(key in en, `${key} is not in en.ts`).toBe(true);
    expect(key in italian, `${key} is not in it.ts`).toBe(true);
  });

  it.each(NOT_ERRORS)('the answer «%s» (the call worked) maps to a key in both dictionaries', reason => {
    const key = packAnswerKey(reason);
    expect(key in en).toBe(true);
    expect(key in italian).toBe(true);
  });

  it('⚠️ ONLY the offline case mentions the connection', () => {
    const offline = packErrorKey({ code: 'functions/unavailable' }) as keyof typeof en;
    expect(en[offline]).toMatch(/connection/i);
    expect(italian[offline]).toMatch(/connessione/i);
    for (const codeName of CODES.filter(candidate => candidate !== 'offline')) {
      const key = packErrorKey({ details: { key: codeName } }) as keyof typeof en;
      expect(en[key], codeName).not.toMatch(/connection/i);
      expect(italian[key], codeName).not.toMatch(/connessione/i);
    }
  });

  it('every sup.pack key and the settings words exist in both dictionaries, with the same placeholders', () => {
    const keys = (Object.keys(en) as Array<keyof typeof en>).filter(key => key.startsWith('sup.pack.') || key.startsWith('sup.settings.packPhoto'));
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) {
      expect(key in italian, key).toBe(true);
      expect(JSON.stringify(italian[key]).match(/\{\w+\}/g)?.sort(), key).toEqual(JSON.stringify(en[key]).match(/\{\w+\}/g)?.sort());
    }
  });
});

// ⚠️ WHAT NO SCREEN SHOWS: that the photograph's path never touches the verification stamp. It looks exactly like typing.
describe('the photograph proposes; it never declares', () => {
  it('the sheet never names the stamp or the «I have checked» box', () => {
    expect(code(sheetSource)).not.toMatch(/allergensCheckedAt|withChecked|checked:\s*true/);
  });

  it('the card’s «use» handler fills the text and the figures, then runs the SAME proposal typing ends in; no check, no stamp', () => {
    const source = code(sectionsSource);
    const start = source.indexOf('function applyPhoto');
    expect(start).toBeGreaterThan(-1);
    const handler = source.slice(start, source.indexOf('function propose()', start));
    expect(handler).toMatch(/withPackText\(next, choice\.text\)/);
    expect(handler).toMatch(/withNutrient\(next, key,/);
    expect(handler).toMatch(/propose\(\)/);
    expect(handler).not.toMatch(/withChecked|allergensCheckedAt|checked/);
    // Replacing the text is never «add to the end».
    expect(handler).not.toMatch(/packText\s*\+|`\$\{[^}]*packText/);
  });
});
