import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('Plague City quest script', () => {
    test('targets rehnisonstairstop (2540) at 2527,3332 across the full Rehnison upstairs room', () => {
        const locPack = readFileSync('vendor/rs-sdk/server/content/pack/loc.pack', 'utf8');
        expect(locPack).toMatch(/^2539=rehnisonstairs$/m);
        expect(locPack).toMatch(/^2540=rehnisonstairstop$/m);

        const map = readFileSync('vendor/rs-sdk/server/content/maps/m39_52.jm2', 'utf8');
        expect(map).toMatch(/^1 31 4: 2540\b/m);

        const source = readFileSync('scripts/generated/quest-elena.ts', 'utf8');
        expect(source).toContain('STAIRS_TOP = { id: 2540, x: 2527, z: 3332 }');
        expect(source).toContain('l.distance <= 12');
    });

    test('a run without the gas mask takes one from the cupboard of the house', () => {
        const pack = readFileSync('vendor/rs-sdk/server/content/pack/loc.pack', 'utf8');
        expect(pack).toMatch(/^2524=alrenascupboardshut$/m);
        expect(pack).toMatch(/^2525=alrenascupboardopen$/m);
        // Square m40_52, tile 14,6: 2574,3334.
        expect(readFileSync('vendor/rs-sdk/server/content/maps/m40_52.jm2', 'utf8')).toMatch(/^0 14 6: 2524\b/m);
        expect(readFileSync('scripts/generated/quest-elena.ts', 'utf8')).toContain('CUPBOARD = { shut: 2524, open: 2525, x: 2574, z: 3334 }');
    });
});
