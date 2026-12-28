import { MAX_IMAGE_COPIES } from '@mise/shared/zpl-z64';

// A copies box holds text; what is printed is a whole number from 1 to the queue's limit.
export function clampCopies(text: string): number {
  const n = Math.floor(Number(text));
  return Number.isFinite(n) ? Math.min(MAX_IMAGE_COPIES, Math.max(1, n)) : 1;
}
