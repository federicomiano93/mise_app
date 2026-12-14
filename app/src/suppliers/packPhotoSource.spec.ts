// The pack reader's two calls (step 3e-8): their names, what they send, the venue they name, and the client timeout that must
// never be shorter than the function's own (the current app's tests/photo-timeouts.test.mjs).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test, vi } from 'vitest';
import { PHOTO_CLIENT_TIMEOUT_MS, SWITCH_TIMEOUT_MS, createPackPhotoSource } from './packPhotoSource';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

describe('packPhotoSource', () => {
  test('a read sends the venue the source was made for and the images, to readPackIngredientsFromPhotos, with the long timeout', async () => {
    const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ ok: true }));
    const source = createPackPhotoSource(call, 'panificio-miano');
    const images = [{ mediaType: 'image/jpeg', data: 'AAAA' }];
    await expect(source.readPack(images)).resolves.toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith('readPackIngredientsFromPhotos', { locationId: 'panificio-miano', images }, PHOTO_CLIENT_TIMEOUT_MS);
  });

  test('the switch sends the venue and the wanted state to setPackPhoto, and a refusal rejects', async () => {
    const call = vi.fn(async (..._args: unknown[]): Promise<unknown> => { throw Object.assign(new Error('Only an owner or a manager'), { code: 'functions/permission-denied' }); });
    const source = createPackPhotoSource(call, 'bakery');
    await expect(source.setPackPhoto(true)).rejects.toThrow('Only an owner or a manager');
    expect(call.mock.calls[0]![0]).toBe('setPackPhoto');
    expect(call.mock.calls[0]![1]).toEqual({ locationId: 'bakery', enabled: true });
    expect(call.mock.calls[0]![2]).toBe(SWITCH_TIMEOUT_MS);
  });

  test('⚠️ the client waits at least as long as the function runs (a phone that gives up first abandons a paid read)', () => {
    const shell = readFileSync(join(root, 'functions', 'pack-photo.js'), 'utf8');
    expect(shell).toMatch(/PHOTO_CALL/);
    const server = readFileSync(join(root, 'functions', 'recipe-photo.js'), 'utf8');
    const match = server.match(/timeoutSeconds:\s*(\d+)/);
    expect(match, 'functions/recipe-photo.js no longer states timeoutSeconds').not.toBeNull();
    expect(PHOTO_CLIENT_TIMEOUT_MS).toBeGreaterThanOrEqual(Number(match![1]) * 1000 + 20_000);
  });

  test('⚠️ the switch waits longer than its function may run (no timeoutSeconds there: the platform default, 60 s)', () => {
    const server = readFileSync(join(root, 'functions', 'onboarding.js'), 'utf8');
    const start = server.indexOf('export const setPackPhoto');
    expect(start, 'functions/onboarding.js no longer exports setPackPhoto').toBeGreaterThan(-1);
    const own = server.slice(start, server.indexOf('export ', start + 1)).match(/timeoutSeconds:\s*(\d+)/);
    expect(SWITCH_TIMEOUT_MS).toBeGreaterThan((own ? Number(own[1]) : 60) * 1000);
  });
});
