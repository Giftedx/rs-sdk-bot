import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hauntedmineJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { HAUNTED_MINE_WAY_OUT, hauntedMineArea, hauntedMineDarkLevelStairs, exitMorytaniaPocketsToSurface, inHauntedMineGrid, inMorytania, onMorytaniaSurface, type HauntedMineArea } from '../src/quest/sweep-travel';
import { findLongPath, initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { isLiveTreusBoss, mineEndRoom, onTreusFloor, takeTreusRewardKey, treusOwnGhost, type TreusBossNpc } from '../src/quest/treus';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_hauntedmine';

// The journal page that hauntedmine_journal.rs2 builds for %hauntedmine: the appended lines of the switch_int case
// that names the stage (the requirement lines of the not-started case are left out).
function serverPage(stage: number): string {
    const constants = new Map<string, number>([['hauntedmine_complete', 11]]);
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/hauntedmine.constant'), 'utf8').matchAll(/^\^(hauntedmine_\w+) = (\d+)/gm)) constants.set(m[1]!, Number(m[2]));
    let text = '', inCase = false;
    for (const raw of readFileSync(join(REPO_ROOT, DIR, 'scripts/hauntedmine_journal.rs2'), 'utf8').split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '').trim();
        const m = line.match(/^case (.+?) :$/);
        if (m) {
            inCase = m[1]!.split(/,\s*/).some(c => constants.get(c.replace(/^\^/, '')) === stage);
            continue;
        }
        const add = line.match(/^\$text = append\(\$text, "([^"]*)"\);$/);
        if (inCase && add) text += add[1]!;
    }
    return text;
}

describe('Haunted Mine resume', () => {
    test('reads every stage from its server journal page', () => {
        for (const stage of [0, 1, 3, 4, 5, 6, 7, 9, 10, 11]) expect(hauntedmineJournalStage(serverPage(stage))).toBe(stage);
        // 7 and 8 share one page.
        expect(hauntedmineJournalStage(serverPage(8))).toBe(7);
    });

    test('every started stage resumes and takes its keys and a kept fungus', () => {
        const resume = QUEST_RESUME.hauntedmine!;
        expect(questEntry('hauntedmine', 'Haunted Mine', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [1, 3, 4, 5, 6, 7, 9, 10]) expect(resumeStart(resume, 'Haunted Mine', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Haunted Mine', 11).kind).toBe('refuse');
        expect(resume.held!(1)).toEqual([4078]);
        expect(resume.held!(4)).toEqual([4078, 4075]);
        expect(resume.held!(5)).toEqual([4075]);
        expect(resume.held!(9)).toEqual([4075, 4077]);
    });

    // Three stops of the plan row after the fight: the boss room at 2782,4456 and 2788,4454, and the flooded level at
    // 2743,4436. Each left the mine for a bank and bought runes and food for a fight that was won.
    test('a stop after the fight goes on in its room, and stages no runes for the fight', () => {
        const resume = QUEST_RESUME.hauntedmine!;
        const start = (stage: number, x: number, z: number, items: readonly number[]) =>
            resumeStart(resume, 'Haunted Mine', stage, { here: { x, z, level: 0 }, held: id => (items.includes(id) ? 1 : 0) });
        const kit = [1755, 4075, 4077];
        for (const [x, z] of [[2782, 4456], [2788, 4454], [2808, 4453], [2743, 4436], [2695, 4437]] as const) {
            expect(start(9, x, z, kit)).toMatchObject({ kind: 'resume', from: 9, inPlace: true });
            // The boss key gives another reward key, and the stairs west need the fungus.
            expect(start(9, x, z, [1755, 4075])).toMatchObject({ inPlace: true });
            expect(start(9, x, z, [1755, 4077])).not.toHaveProperty('inPlace');
            expect(start(9, x, z, [4075, 4077])).not.toHaveProperty('inPlace');
        }
        for (const [x, z] of [[2758, 4454], [2772, 4451], [2776, 4454]] as const) {
            expect(start(10, x, z, [1755, 4077])).toMatchObject({ inPlace: true });
            expect(start(9, x, z, [1755, 4075])).not.toHaveProperty('inPlace');
        }
        expect(start(10, 2789, 4430, [1755])).toMatchObject({ inPlace: true });
        for (const [x, z] of [[3446, 3236], [2730, 4563], [3512, 3480]] as const) expect(start(9, x, z, kit)).not.toHaveProperty('inPlace');
        expect(resume.spent!(9)).toEqual([565, 556]);
        expect(resume.spent!(8)).toEqual([]);
    });

    test('the rooms of the last part follow the walls', () => {
        initPathfinding();
        const near = (x: number, z: number, to: readonly [number, number]) => {
            const end = findLongPath(0, x, z, to[0], to[1])?.at(-1);
            return !!end && Math.max(Math.abs(end.x - to[0]), Math.abs(end.z - to[1])) <= 1;
        };
        for (let x = 2768; x < 2799; x++) for (let z = 4450; z <= 4463; z++) {
            const room = mineEndRoom({ x, z });
            if (near(x, z, [2788, 4454])) expect([x, z, room]).toEqual([x, z, 'boss']);
            else if (near(x, z, [2772, 4452])) expect([x, z, room]).toEqual([x, z, 'reward-side']);
        }
    });

    test('an entry without a fungus plays the cart puzzle at each stage, as both dark stairs take one', () => {
        const stairs = readFileSync(join(REPO_ROOT, DIR, 'scripts/hauntedmine_darkstairs.rs2'), 'utf8');
        expect(stairs).toMatch(/^if \(inv_total\(inv, glowing_fungus\) < 1\) \{$/m);
        const script = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-hauntedmine.ts'), 'utf8');
        expect(script).toMatch(/^ {4}if \(q\.has\(ITEM\.fungus\)\) \{$/m);
        expect(script).not.toMatch(/STAGE >= [7-9]\b.*fungus/);
    });

    test('the way out of the dark level is the nearest dark stairs', () => {
        expect(hauntedMineDarkLevelStairs(2730, 4563)).toEqual({ x: 2731, z: 4561 });
        expect(hauntedMineDarkLevelStairs(2712, 4593)).toEqual({ x: 2709, z: 4591 });
        for (const [x, z] of [[2733, 4536], [2774, 4577], [2811, 4454]]) expect(hauntedMineDarkLevelStairs(x!, z!)).toBeUndefined();
    });
});

describe('Haunted Mine way out', () => {
    // Tiles of each part, with the stop beside the levers (2790,4513) that the way out took for the lift side.
    const TILES: Record<HauntedMineArea, readonly (readonly [number, number])[]> = {
        fungus: [[2790, 4513], [2796, 4519], [2769, 4521], [2779, 4505]], lift: [[2796, 4530], [2807, 4496]], cartEnd: [[2774, 4539]],
        southLane: [[2725, 4487], [2726, 4496], [2728, 4510], [2734, 4504]], north: [[2733, 4536], [2737, 4526], [2724, 4497]],
        southLevel: [[2798, 4568], [2782, 4570]], upper: [[2774, 4577], [2797, 4598]],
        area2: [[3421, 9625], [3409, 9623]], area1: [[3405, 9631], [3414, 9633], [3436, 9637]], ledge: [[3428, 3225], [3430, 3232], [3425, 3262]], landing: [[3444, 3236], [3441, 3232]],
    };
    const at = ([x, z]: readonly [number, number]) => ({ worldX: x, worldZ: z, level: 0 });

    test('names the part of each tile, and none for the boss level, the dark level and the ground outside', () => {
        for (const [part, tiles] of Object.entries(TILES)) for (const [x, z] of tiles) expect([x, z, hauntedMineArea({ x, z })]).toEqual([x, z, part as HauntedMineArea]);
        for (const [x, z] of [[2788, 4454], [2745, 4437], [2730, 4563], [3446, 3236], [3443, 3257], [3512, 3480]]) expect(hauntedMineArea({ x: x!, z: z! })).toBeUndefined();
        expect(hauntedMineArea({ x: 2790, z: 4513, level: 1 })).toBeUndefined();
    });

    test('each part walks to its own ladder and ends outside, or on a level with a step of its own', () => {
        initPathfinding();
        for (const [part, out] of Object.entries(HAUNTED_MINE_WAY_OUT)) {
            for (const [x, z] of TILES[part as HauntedMineArea]) {
                const end = findLongPath(0, x, z, out.stand.x, out.stand.z)?.at(-1) ?? { x, z };
                expect([part, x, z, Math.max(Math.abs(end.x - out.stand.x), Math.abs(end.z - out.stand.z)) <= out.stand.tol]).toEqual([part, x, z, true]);
            }
            let next: HauntedMineArea | undefined = part as HauntedMineArea;
            for (let i = 0; i < 9 && next && HAUNTED_MINE_WAY_OUT[next]; i++) next = HAUNTED_MINE_WAY_OUT[next]!.to;
            expect([part, next]).toEqual([part, part === 'cartEnd' ? 'north' : undefined]);
        }
    });

    test('an exit starts with the step of its own part, on the ground beside the caves too', async () => {
        // A dead player ends each walk at its start, and the detail names the place that the walk was for. A living one
        // on that place uses the loc at once.
        const first = async ([x, z]: readonly [number, number], isDead = true): Promise<number | number[] | undefined> => {
            const player = { ...at([x, z]), x, z, isDead };
            let tick = 0;
            const s: any = {
                tick: () => ++tick, onTick: () => () => {}, direct: async (action: { type: string; locId?: number }) => { throw action.type === 'interactLoc' ? action.locId : Error(action.type); }, ended: new Promise(() => {}), client: {},
                bot: {}, sdk: { getState: () => ({ player, nearbyNpcs: [], nearbyLocs: [], inventory: [] }) },
            };
            try {
                return /to \[\{"x":(\d+),"z":(\d+)/.exec((await exitMorytaniaPocketsToSurface(s)).detail ?? '')?.slice(1).map(Number);
            } catch (used) {
                if (typeof used === 'number') return used;
                throw used;
            }
        };
        for (const part of ['ledge', 'landing', 'area1', 'area2', 'fungus', 'southLevel'] as const) for (const tile of TILES[part]) {
            const { stand, loc } = HAUNTED_MINE_WAY_OUT[part]!, near = Math.max(Math.abs(tile[0] - stand.x), Math.abs(tile[1] - stand.z)) <= stand.tol;
            expect([part, ...tile, await first(tile, !near)]).toEqual([part, ...tile, near ? loc.id : [stand.x, stand.z]]);
        }
        expect(await first([3430, 3232], false)).toBe(4914);
        expect(await first([3444, 3236], false)).toBe(4918);
        expect(await first([2790, 4440])).toEqual([2772, 4449]);
        expect(await first([2808, 4453])).toEqual([2811, 4454]);
    });

    test('the caves, the ledge and the tiles behind the cart are in the mine, not on the open ground', () => {
        for (const part of ['area1', 'area2', 'ledge', 'landing'] as const) for (const tile of TILES[part]) {
            expect([part, inHauntedMineGrid(at(tile)), inMorytania(at(tile)), onMorytaniaSurface(at(tile))]).toEqual([part, true, true, false]);
        }
        expect(inHauntedMineGrid(at([3446, 3236]))).toBe(false);
        expect(onMorytaniaSurface(at([3446, 3236]))).toBe(true);
    });
});

describe('Haunted Mine on the boss level', () => {
    const ghost = (index: number, x: number, z: number, name = 'Treus Dayth') => ({ index, name, x, z });

    test('the ghost of another player is not the own one, before and after the key', () => {
        const own = treusOwnGhost(), theirs = ghost(9203, 2780, 4459);
        own.wake([theirs]);
        own.see([theirs]);
        expect(own.find([theirs])).toBeUndefined();
        own.see([theirs, ghost(9310, 2788, 4458)]);
        expect(own.find([theirs, ghost(9310, 2794, 4452)])?.index).toBe(9310);
        expect(own.find([theirs, ghost(9310, 2794, 4452, 'Ghost')])?.index).toBe(9310);
        expect(own.find([theirs])).toBeUndefined();
        expect(own.find([ghost(9400, 2788, 4458)])).toBeUndefined();
    });

    test('a Take that wakes no ghost keeps the living one, and a new ghost replaces a dead one', () => {
        const own = treusOwnGhost(), first = ghost(1, 2788, 4458);
        own.wake([]);
        own.see([first]);
        own.wake([]);
        own.see([]);
        expect(own.find([first])?.index).toBe(1);
        own.see([ghost(2, 2788, 4458)]);
        expect(own.find([first, ghost(2, 2780, 4454)])?.index).toBe(2);
    });

    test('a stop in the fight goes on in place with the live kit, and leaves without it', () => {
        const pack = new Map([[1755, 1], [1387, 1], [560, 18], [562, 36], [556, 183], [385, 18], [4075, 1]]);
        const start = (at: { x: number; z: number }, held = pack, stage = 7) =>
            resumeStart(QUEST_RESUME.hauntedmine!, 'Haunted Mine', stage, { here: { ...at, level: 0 }, held: id => held.get(id) ?? 0 });
        expect(start({ x: 2782, z: 4456 })).toMatchObject({ kind: 'resume', from: 7, inPlace: true });
        expect(start({ x: 2808, z: 4453 })).toMatchObject({ inPlace: true });
        for (const [id, count] of [[385, 1], [1755, 0], [1387, 0], [556, 40], [562, 5]] as const)
            expect(start({ x: 2782, z: 4456 }, new Map([...pack, [id, count]]))).not.toHaveProperty('inPlace');
        // Fire Wave takes 5 air runes: 120 give 24 casts.
        expect(start({ x: 2782, z: 4456 }, new Map([[1755, 1], [1387, 1], [565, 30], [556, 120], [385, 18]]))).not.toHaveProperty('inPlace');
        expect(start({ x: 2745, z: 4437 })).not.toHaveProperty('inPlace');
        expect(onTreusFloor({ x: 2772, z: 4449, level: 0 })).toBe(false);
    });
});

describe('Haunted Mine reward key pickup', () => {
    test('waits for inv_add(4077) and closes the take mesbox even while dying Treus Dayth (hp=0) is still in nearbyNpcs', async () => {
        let tick = 0;
        let hasKey = false;
        let dialogOpen = false;
        let takes = 0;
        let shuts = 0;
        let bossNpc: TreusBossNpc = { hp: 0, maxHp: 100 }; // ~npc_death npc_delay(2) still visible on arrival from W cast tile

        const ok = await takeTreusRewardKey({
            hasKey: () => hasKey,
            defeated: () => true,
            boss: () => bossNpc,
            keyNpc: () => (hasKey ? undefined : { index: 19327 }),
            dialogOpen: () => dialogOpen,
            takeKey: async () => { takes++; },
            waitUntil: async (cond, maxTicks) => {
                for (let i = 0; i < maxTicks && !cond(); i++) {
                    tick++;
                    if (tick === 1) hasKey = true; // inv_add(hauntedmine_reward_key, 1) arrives 1 tick after Take
                    if (tick === 2) { bossNpc = undefined; dialogOpen = true; } // p_delay(0); npc_del; ~mesbox(...)
                }
            },
            shut: async () => { if (dialogOpen) { shuts++; dialogOpen = false; } },
        });

        expect(ok).toBe(true);
        expect(hasKey).toBe(true);
        expect(takes).toBe(1);
        expect(shuts).toBe(1);
        expect(dialogOpen).toBe(false);
    });

    test('does not short-circuit on dying hp=0 boss when kill page was missed, and still detects a fresh living boss respawn', async () => {
        expect(isLiveTreusBoss(undefined)).toBe(false);
        expect(isLiveTreusBoss({ hp: 0, maxHp: 100 })).toBe(false);
        expect(isLiveTreusBoss({ hp: 100, maxHp: 100 })).toBe(true);

        // Unobserved defeat with dying hp=0 ghost still visible -> still waits for key pickup.
        let tickA = 0;
        let keyA = false;
        const okA = await takeTreusRewardKey({
            hasKey: () => keyA,
            defeated: () => false,
            boss: () => (tickA < 2 ? { hp: 0, maxHp: 100 } : undefined),
            keyNpc: () => ({ index: 19327 }),
            dialogOpen: () => false,
            takeKey: async () => {},
            waitUntil: async (cond, maxTicks) => {
                for (let i = 0; i < maxTicks && !cond(); i++) {
                    tickA++;
                    if (tickA === 2) keyA = true;
                }
            },
            shut: async () => {},
        });
        expect(okA).toBe(true);

        // Real boss respawn (not defeated) -> closes cutscene dialog and yields false once living hp=100 boss spawns.
        let tickB = 0;
        let dialogB = false;
        let bossB: TreusBossNpc = undefined;
        let shutsB = 0;
        const okB = await takeTreusRewardKey({
            hasKey: () => false,
            defeated: () => false,
            boss: () => bossB,
            keyNpc: () => ({ index: 19327 }),
            dialogOpen: () => dialogB,
            takeKey: async () => {},
            waitUntil: async (cond, maxTicks) => {
                for (let i = 0; i < maxTicks && !cond(); i++) {
                    tickB++;
                    if (tickB === 2) dialogB = true;
                    if (tickB === 4) bossB = { hp: 100, maxHp: 100 };
                }
            },
            shut: async () => { if (dialogB) { shutsB++; dialogB = false; } },
        });
        expect(okB).toBe(false);
        expect(shutsB).toBe(1);
        expect(isLiveTreusBoss(bossB)).toBe(true);
    });
});
