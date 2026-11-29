import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Step A (28 Nov 2026): the ONE declared exception to «a feature never imports another feature's folder» for recipes/ → foodcost/. The
// Food cost screens of a recipe are one module, foodcost/RecipeCostHost, loaded lazily by CostScreen; recipes/ also takes its TYPES.
describe('the one import from foodcost/', () => {
  it('⚠️ no file under recipes/ imports ../foodcost/ except RecipeCostHost', () => {
    const offenders: string[] = [];
    const allowed: string[] = [];
    // Every file under recipes/ (folders too): a static import, an import() and a bare '../foodcost', with either quote.
    for (const file of readdirSync(__dirname, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || /\.spec\./.test(file)) continue;
      const source = readFileSync(join(__dirname, file), 'utf8');
      for (const match of source.matchAll(/(?:from|import)\s*\(?\s*['"](\.\.\/foodcost[^'"]*)['"]/g)) {
        if (match[1] === '../foodcost/RecipeCostHost') allowed.push(file);
        else offenders.push(`${file}: ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
    // The guard finds the imports that exist (the lazy load and the type, the type of the routes), so it is not blind.
    expect([...new Set(allowed)].sort()).toEqual(['CostScreen.tsx', 'costStoreSlot.ts', 'recipeCostRoutes.ts']);
    expect(allowed.length).toBe(4);
  });
});
