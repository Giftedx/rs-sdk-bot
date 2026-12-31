// The Rogue's Purse loop against a model of the server rules it depends on: 5 clicks a tick, the held-item id check
// (OpHeldHandler.ts), a held click clears the object click, one object interaction a tick, a herb goes into the first free slot.
import { expect, test } from 'bun:test';
import { inPurseCave, PURSE_WALLS, PURSE_XP, purseClicks, purseRefusal, purseSlots, purseStageOpen, purseUnsafe, purseWall, QUIET_WALL, CLEAN_PURSE, UNID_PURSE, type PurseClick } from '../src/bank-artisan/purse';
import { parsePurseArgs, purseExitKeep } from '../../../scripts/route/herb-purse';
import { planFirstBankedStandardTeleport } from '../src/bank-artisan/smithing';

function world(filled: number) {
    const pack: (number | null)[] = Array.from({ length: 28 }, (_, i) => (i < filled ? 995 : null));
    let xp = 0, refused = 0, shown = [...pack];
    return {
        xp: () => xp, refused: () => refused,
        view: () => shown.map((id, slot) => ({ id: id ?? -1, slot })).filter(i => i.id > 0),
        tick(clicks: readonly PurseClick[]) {
            let target = false;
            for (const a of clicks.slice(0, 5)) {
                if (a.type === 'interactLoc') { target = true; continue; }
                target = false;
                const slot = a.slot as number;
                if (shown[slot] === null || pack[slot] !== shown[slot]) { refused++; continue; }
                if (a.type === 'useInventoryItem' && pack[slot] === UNID_PURSE) { pack[slot] = CLEAN_PURSE; xp += PURSE_XP; }
                else if (a.type === 'dropItem') pack[slot] = null;
            }
            const free = pack.indexOf(null);
            if (target && free >= 0) pack[free] = UNID_PURSE;
            shown = [...pack];
        },
    };
}

test('one herb a tick from tick 2 on, with two free slots', () => {
    const w = world(26);
    for (let t = 0; t < 1000; t++) w.tick(purseClicks(w.view(), PURSE_WALLS[0]!));
    expect(w.xp()).toBe(999 * PURSE_XP);
    expect(w.refused()).toBe(0);
});

test('one free slot gives half the rate, so the loop needs two', () => {
    const w = world(27);
    for (let t = 0; t < 1000; t++) w.tick(purseClicks(w.view(), PURSE_WALLS[0]!));
    expect(w.xp()).toBeLessThan(600 * PURSE_XP);
});

test('ticks with no state leave a backlog that at most four held clicks a tick clear', () => {
    const w = world(20);
    const search: PurseClick[] = [{ type: 'interactLoc', locId: 2583, reason: 'test' }];
    for (let t = 0; t < 5; t++) w.tick(search);
    for (let t = 0; t < 20; t++) {
        const clicks = purseClicks(w.view(), PURSE_WALLS[0]!);
        expect(clicks.length).toBeLessThanOrEqual(5);
        w.tick(clicks);
    }
    expect(w.view().filter(i => i.id !== 995).length).toBeLessThanOrEqual(2);
});

test('the last herbs in the pack end the Search', () => {
    const pack = [{ id: UNID_PURSE, slot: 3 }, { id: CLEAN_PURSE, slot: 4 }];
    expect(purseClicks(pack, PURSE_WALLS[0]!, PURSE_XP).map(c => c.type)).toEqual(['useInventoryItem', 'dropItem']);
    expect(purseClicks(pack, PURSE_WALLS[0]!, PURSE_XP + 1).map(c => c.type)).toEqual(['useInventoryItem', 'dropItem', 'interactLoc']);
});

test('the needs refuse before any walk', () => {
    const ok = { herblore: 3, ritual: 'complete', potion: 'complete' };
    expect(purseRefusal(ok)).toBeUndefined();
    expect(purseRefusal({ ...ok, potion: 'started' })).toBeUndefined();
    expect(purseRefusal({ ...ok, herblore: 1 })).toContain('Herblore 3');
    expect(purseRefusal({ ...ok, ritual: 'not started' })).toContain('Druidic Ritual');
    expect(purseRefusal({ ...ok, potion: undefined })).toContain('Jungle Potion');
    expect(purseStageOpen('I need to pick some fresh Rogues Purse for Trufitus.')).toBe(true);
    expect(purseStageOpen('I need to pick some fresh Volencia Moss for Trufitus.')).toBe(false);
});

test('low Hitpoints end the loop only while a monster hits and no food is left', () => {
    const hurt = { hp: 30, maxHp: 85, sinceHit: 6, food: false };
    expect(purseUnsafe(hurt)).toBe(true);
    expect(purseUnsafe({ ...hurt, food: true })).toBe(false);
    expect(purseUnsafe({ ...hurt, sinceHit: 40 })).toBe(false);
    expect(purseUnsafe({ ...hurt, sinceHit: Infinity })).toBe(false);
    expect(purseUnsafe({ ...hurt, hp: 60 })).toBe(false);
});

test('no jogre spawn is within its chase range of the quiet wall', () => {
    // m44_148.jm2: npc 113. A jogre drops a target more than 6 tiles from its spawn (Npc.ts targetWithinMaxRange).
    const spawns = [[10, 46], [18, 27], [18, 41], [20, 50], [22, 18], [32, 11], [33, 45], [41, 29], [41, 51], [44, 45], [47, 21], [50, 40]];
    const nearest = (w: { x: number; z: number }) => Math.min(...spawns.map(([x, z]) => Math.max(Math.abs(w.x - 2816 - x!), Math.abs(w.z - 9472 - z!))));
    expect(nearest(QUIET_WALL)).toBeGreaterThan(6);
    expect(PURSE_WALLS.map(nearest)).toEqual([5, 6, 7]);
});

test('purses count as free slots, and the wall follows the combat level', () => {
    expect(purseSlots([])).toBe(28);
    expect(purseSlots([...Array.from({ length: 26 }, (_, slot) => ({ id: 1511, slot })), { id: UNID_PURSE, slot: 26 }, { id: CLEAN_PURSE, slot: 27 }])).toBe(2);
    expect(purseWall(107)).toBe(PURSE_WALLS[0]!);
    expect(purseWall(106)).toBe(QUIET_WALL);
    expect(inPurseCave({ worldX: 2830, worldZ: 9520 })).toBe(true);
    expect(inPurseCave({ worldX: 2824, worldZ: 3120 })).toBe(false);
});

test('the target and the cap come from the arguments or the environment', () => {
    expect(parsePurseArgs([], {})).toEqual({ level: 99, cap: 20_000, exits: ['varrock', 'falador'] });
    expect(parsePurseArgs(['71', 'CAP=2500', 'EXIT=falador'], {})).toEqual({ level: 71, cap: 2500, exits: ['falador', 'varrock'] });
    expect(parsePurseArgs(['TARGET_LEVEL=80'], { TARGET_LEVEL: '90', CAP: '9000', EXIT: 'walk' })).toEqual({ level: 80, cap: 9000, exits: [] });
    expect(parsePurseArgs(['EXIT=stay'], {})).toEqual({ level: 99, cap: 20_000, exits: [], stay: true });
    expect(() => parsePurseArgs(['3'], {})).toThrow('level 4..99');
    expect(() => parsePurseArgs(['EXIT=camelot'], {})).toThrow('EXIT varrock');
});

test('the way to the cave keeps the runes of the way out', () => {
    const plan = (inv: { id: number; count: number }[]) => planFirstBankedStandardTeleport(['varrock', 'falador'], { magicLevel: 99, members: true, worn: [], inv, bank: [] });
    // Varrock Teleport: 1 law, 3 airs, 1 fire. One more law in the pack stays free for the router.
    expect(purseExitKeep(plan([{ id: 563, count: 2 }, { id: 556, count: 3 }, { id: 554, count: 1 }]))).toEqual(new Map([[563, 1], [556, 3], [554, 1]]));
    expect(purseExitKeep(plan([{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }]))).toEqual(new Map([[563, 1], [556, 3], [555, 1]]));
    expect(purseExitKeep(plan([{ id: 556, count: 30 }])).size).toBe(0);
});
