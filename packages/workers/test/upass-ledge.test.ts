import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tileKey } from '../../knowledge/src/jm2';
import { loadCollision, smallRegion } from '../../knowledge/src/loc-reach';
import { contentRoot } from '../../knowledge/src/paths';
import { BRIDGE_FALLS, crossPassBridge, inRatPit, LEDGE_STAND, PASS_BRIDGES, type PassBridge, type PassBridgeOps, wayBack } from '../src/quest/upass-ledge';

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

// The bridges in the order that they are crossed; `fallAt` names the crossings (from 1) that end in the cave.
const passOps = (fallAt: (crossing: number) => boolean) => {
    const seen: string[] = [];
    let down = false, crossings = 0;
    const ops: PassBridgeOps = {
        cross: async label => { seen.push(label); down = fallAt(++crossings); },
        below: () => down,
        climb: async (_, tunnel) => { seen.push(`up ${tunnel.x}`); down = false; },
    };
    return { ops, seen };
};

test('a crossing with no fall takes one bridge', async () => {
    const { ops, seen } = passOps(() => false);
    expect(await crossPassBridge('cat', ops, { back: true })).toBe(0);
    expect(seen).toEqual(['bridge cat back']);
});

test('after a fall the bot crosses from the hub to the side where the crossing ends', async () => {
    const out = passOps(n => n === 1 || n === 3);
    expect(await crossPassBridge('temple 2', out.ops, { tag: '.1' })).toBe(2);
    expect(out.seen).toEqual(['bridge temple 2.1', 'up 2304', 'bridge north.1', 'bridge temple 1.1', 'up 2304',
        'bridge north.1', 'bridge temple 1.1', 'bridge temple 2.1']);
    // Back over west 2 ends between west 1 and west 2. Back over the witch's bridge ends in the hub, at the tunnel's top.
    const west = passOps(n => n === 1);
    await crossPassBridge('west 2', west.ops, { back: true });
    expect(west.seen).toEqual(['bridge west 2 back', 'up 2336', 'bridge witch', 'bridge cat', 'bridge west 1']);
    const witch = passOps(n => n === 1);
    await crossPassBridge('witch', witch.ops, { back: true });
    expect(witch.seen).toEqual(['bridge witch back', 'up 2336']);
});

test('a caller that goes down next stays down, and falls without end stop the run', async () => {
    const stay = passOps(() => true);
    expect(await crossPassBridge('demons', stay.ops, { back: true, stayDown: true })).toBe(1);
    expect(stay.seen).toEqual(['bridge demons back']);
    const fall = passOps(() => true);
    await expect(crossPassBridge('north', fall.ops)).rejects.toThrow(`${BRIDGE_FALLS} falls`);
    expect(fall.seen.filter(s => s.startsWith('up'))).toHaveLength(BRIDGE_FALLS - 1);
});

test.skipIf(!existsSync(COLLISION))('walks join both sides of each bridge to the parts of the cavern that the table names', () => {
    const c = loadCollision()!;
    const part = (t: { x: number; z: number }) => new Set(smallRegion(c, { ...t, level: 1 }, 100000) ?? []);
    const hub = part({ x: 2173, z: 4725 });
    const key = (t: { x: number; z: number }) => tileKey(t.x, t.z, 1);
    expect(hub.has(key({ x: 2113, z: 4729 })) && hub.has(key({ x: 2150, z: 4546 }))).toBe(true);
    for (const name of Object.keys(PASS_BRIDGES) as PassBridge[]) {
        const b = PASS_BRIDGES[name], before = wayBack(name, true).at(-1);
        const near = before ? part(PASS_BRIDGES[before].back) : hub;
        expect([name, near.has(key(b.out)), near.has(key(b.back))]).toEqual([name, true, false]);
    }
});
