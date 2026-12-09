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
});
