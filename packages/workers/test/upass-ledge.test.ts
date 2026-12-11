import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tileKey } from '../../knowledge/src/jm2';
import { loadCollision, smallRegion } from '../../knowledge/src/loc-reach';
import { contentRoot } from '../../knowledge/src/paths';
import { inRatPit, LEDGE_STAND } from '../src/quest/upass-ledge';

const COLLISION = join(contentRoot(), '..', '..', 'sdk', 'collision-data.json');

describe('Underground Pass ledge', () => {
    test('the fall tile (one west of the ledge column) is in the rat pit; the stand and the far side are not', () => {
        expect(inRatPit(2373, 9642)).toBe(true);
        expect(inRatPit(2373, 9644)).toBe(true);
        expect(inRatPit(LEDGE_STAND.x, LEDGE_STAND.z)).toBe(false);
        expect(inRatPit(2374, 9638)).toBe(false);
        expect(inRatPit(2393, 9656)).toBe(false);
    });

    test.skipIf(!existsSync(COLLISION))('the rat pit joins the corridor outside the cell, not the ledge stand', () => {
        const c = loadCollision()!;
        const region = (x: number, z: number) => new Set(smallRegion(c, { x, z, level: 0 }, 100000) ?? []);
        const pit = region(2373, 9642);
        expect(pit.has(tileKey(LEDGE_STAND.x, LEDGE_STAND.z, 0))).toBe(false);
        expect(pit.has(tileKey(2393, 9656, 0))).toBe(true);
        // The mud's tunnel exit (upass_mud p_teleport 2392,9646) walks to the ledge stand.
        expect(region(2392, 9646).has(tileKey(LEDGE_STAND.x, LEDGE_STAND.z, 0))).toBe(true);
    });

    test('the spade stays in the pack until the bot is across the ledge, so a fall can dig the mud again', () => {
        const src = readFileSync(join(import.meta.dir, '..', '..', '..', 'scripts', 'generated', 'quest-upass.ts'), 'utf8');
        const area2 = src.slice(src.indexOf("if (from('area2'))"), src.indexOf("if (from('paladins'))"));
        const ledge = area2.indexOf("cross('ledge'");
        expect(ledge).toBeGreaterThan(area2.indexOf("q.step('mud'"));
        expect(area2.indexOf("drop('spade'")).toBeGreaterThan(ledge);
        expect(area2).toContain('inRatPit(x(), z())');
    });
});
