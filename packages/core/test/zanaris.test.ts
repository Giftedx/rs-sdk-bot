import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROFILES } from '../../workers/src/market/preflight';
import { COSMIC_ALTAR } from '../../workers/src/runecraft/altars';
import { isRandomEventNpcId } from '../src/randomevents/model';
import { wildernessLevel } from '../src/danger/catalog';
import { CHAELDAR_TILE, inZanaris, inZanarisRealm, surfaceTile, ZANARIS_BANK, ZANARIS_SHED } from '../src/zanaris';

const ROOT = resolve(import.meta.dir, '..', '..', '..');
const CONTENT = join(ROOT, 'vendor/rs-sdk/server/content');
const read = (file: string) => readFileSync(join(ROOT, 'knowledge', file), 'utf8');
type Spawn = { x: number; z: number; level: number };
const spawns = (id: number): Spawn[] => (JSON.parse(read('npcs.json')) as { id: number; spawns: Spawn[] }[]).find(n => n.id === id)!.spawns;
/** The loc ids that a map file of the pinned SDK holds on a ground tile. */
const locsAt = (x: number, z: number): number[] => {
    const locs = readFileSync(join(CONTENT, 'maps', `m${x >> 6}_${z >> 6}.jm2`), 'utf8').split('==== LOC ====')[1]!.split('====')[0]!;
    return [...locs.matchAll(new RegExp(`^0 ${x & 63} ${z & 63}: (\\d+)`, 'gm'))].map(m => Number(m[1]));
};

test('the pinned map holds every Zanaris tile that the workers use', () => {
    const landing = (JSON.parse(read('teleports.json')) as { teleports: { id: string; to: { candidates: Spawn[] }[] }[] })
        .teleports.find(t => t.id === 'loc:zanarisdoor')!.to[0]!.candidates[0]!;
    expect(landing).toMatchObject({ x: 2452, z: 4472, level: 0 });
    expect(inZanaris(landing)).toBe(true);
    expect(spawns(1598)).toMatchObject([CHAELDAR_TILE]);
    for (const [profile, npc] of [['jukat', 564], ['jukat_dagger', 564], ['irksol', 566]] as const) {
        const { npcSpot, realm } = PROFILES[profile]!;
        expect(spawns(npc)).toMatchObject([npcSpot]);
        expect(locsAt(realm!.toll!.x, realm!.toll!.z)).toContain(realm!.toll!.id);
        expect(locsAt(realm!.ladder.x, realm!.ladder.z)).toContain(realm!.ladder.id);
        expect(locsAt(realm!.door.x, realm!.door.z)).toContain(realm!.door.id);
        expect(realm!.inside({ worldX: landing.x, worldZ: landing.z })).toBe(true);
    }
    const bankers = spawns(498).filter(inZanaris);
    expect(bankers.length).toBeGreaterThan(0);
    expect(bankers.every(b => Math.max(Math.abs(b.x - ZANARIS_BANK.x), Math.abs(b.z - ZANARIS_BANK.z)) <= 3)).toBe(true);
    const bank = (JSON.parse(read('banks.json')) as (Spawn & { site: string })[]).find(b => b.site === 'bank:zanaris-bank:0')!;
    expect(inZanaris(bank)).toBe(true);
    expect(inZanaris(COSMIC_ALTAR.ruins) && inZanaris(COSMIC_ALTAR.outside)).toBe(true);
});

test('the caves on the ground of the old Zanaris are not Zanaris, and Zanaris is no Wilderness', () => {
    for (const [x, z] of [[3220, 9592], [3152, 9578], [3173, 9501]] as const) expect(inZanarisRealm({ worldX: x, worldZ: z })).toBe(false);
    expect(wildernessLevel(CHAELDAR_TILE.x, CHAELDAR_TILE.z)).toBe(0);
});

test('a distance to the surface counts from the shed in Zanaris and from the ground above in a dungeon', () => {
    expect(surfaceTile(CHAELDAR_TILE)).toEqual(ZANARIS_SHED);
    expect(surfaceTile({ x: 2884, z: 9798, level: 0 })).toEqual({ x: 2884, z: 3398, level: 0 });
    expect(surfaceTile(ZANARIS_SHED)).toEqual(ZANARIS_SHED);
});

test('the ents of the pinned content are random events, and the goblins and guards on their old ids are not', () => {
    const pack = new Map(readFileSync(join(CONTENT, 'pack/npc.pack'), 'utf8').split('\n').filter(Boolean).map(l => [Number(l.split('=')[0]), l.split('=')[1]!.trim()]));
    for (const [id, name] of pack) {
        if (name.startsWith('macro_ent_')) expect([name, isRandomEventNpcId(id)]).toEqual([name, true]);
        if (id >= 444 && id <= 452) expect([name, isRandomEventNpcId(id)]).toEqual([name, false]);
    }
});
