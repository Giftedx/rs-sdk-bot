import { describe, expect, test } from 'bun:test';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSpikeGridReplayTiles, crossSpikeGrid, gridRunTargets, gridTrials, passGrid, practiceGrid, spikeGridBandZ, spikeGridColumnTiles } from '../../packages/workers/src/quest/upass-grid';
import { handOver } from '../../packages/workers/src/quest/sweep-travel';
import { borrowSession } from '../ironman-live-run/plan-row-live';
import { BRIDGE_SHOT_TICKS, ORB_FURNACE_DONE_RE, orbFurnaceDone } from '../../packages/workers/src/quest/upass-bow';
import { crossPassTraps } from '../../packages/workers/src/quest/upass-traps';
import { selectQuestFood } from '../../packages/core/src/sustain';
import { legFrom, tirannwnArea } from '../../packages/workers/src/quest/regicide-place';
import {
    LEG,
    REGICIDE_CATAPULT_POST_TELEPORT_TICKS,
    REGICIDE_CATAPULT_WAIT_TICKS,
    REGICIDE_FOOD,
    RETURN_SUPPLY,
    ambushBusy,
    crossingRecoveryTicks,
    regicideBankWithdrawals,
    keepForRegicide,
    keepForReturn,
    regicideBombReady,
    returnMeals,
    bakerMeal,
    chadwellBread,
    RETURN_FLOOR,
} from './quest-regicide';
import { resolveQuestFood } from './quest-lib';

test('tripwire step-over accounts for the forced move and trailing input lock', () => {
    expect(crossingRecoveryTicks('W', 1255, 1260)).toBe(4);
    expect(crossingRecoveryTicks('W', 1255, 1264)).toBe(0);
});

test('spear corridor runs skip all five trigger columns in either direction', async () => {
    for (const leg of ['east', 'west'] as const) {
        let x: number | undefined;
        const landings: number[] = [];
        await crossPassTraps(async (_, points) => {
            expect(points).toHaveLength(1);
            const target = points[0]!;
            expect(target.tol).toBe(0);
            x ??= target.x;
            while (x !== target.x) {
                x += Math.sign(target.x - x) * Math.min(2, Math.abs(target.x - x));
                landings.push(x);
            }
        }, leg);
        expect(x).toBe(leg === 'east' ? 2444 : 2425);
        expect(landings.filter(t => [2443, 2440, 2435, 2432, 2430].includes(t))).toEqual([]);
    }
});

test('Tirannwn crossings resume on the first open input tick, including delayed observations', () => {
    // Cross-over accepted at 1129. The client shows the far side at 1130
    // but the engine still refuses input at 1133.
    expect(crossingRecoveryTicks('C', 1129, 1130)).toBe(4);
    expect(crossingRecoveryTicks('C', 1129, 1133)).toBe(1);
    expect(crossingRecoveryTicks('C', 1129, 1134)).toBe(0);
    expect(crossingRecoveryTicks('C', 1129, 1136)).toBe(0);
    expect(crossingRecoveryTicks('J', 801, 802)).toBe(2);
    expect(crossingRecoveryTicks('L', 820, 827)).toBe(1);
    expect(crossingRecoveryTicks('P', 780, 784)).toBe(1);
    expect(crossingRecoveryTicks('P', 780, 787)).toBe(0);
    expect(crossingRecoveryTicks('C', undefined, 1130)).toBe(0);
});

test('Idris movement stays blocked through the escape delay after closing the final page', () => {
    expect(ambushBusy([{ id: 1186 }], false)).toBe(true);
    expect(ambushBusy([{ id: 1187 }, { id: 1188 }], true)).toBe(true);
    expect(ambushBusy([{ id: 1188 }], true)).toBe(true);
    expect(ambushBusy([{ id: 1192 }], true)).toBe(false);
});

test('Underground Pass bridge shot and orb furnace waits cover full server cutscenes', () => {
    expect(BRIDGE_SHOT_TICKS).toBeGreaterThanOrEqual(30);
    expect(ORB_FURNACE_DONE_RE.test('You feel a cold shudder run down your spine.')).toBe(true);
    expect(orbFurnaceDone(true, 0, 0)).toBe(false);
    // inv_del runs before p_delay(2); do not advance until the post-delay cold shudder message arrives.
    expect(orbFurnaceDone(false, 0, 0)).toBe(false);
    expect(orbFurnaceDone(false, 1, 0)).toBe(true);
});

describe('Regicide cooked rabbit', () => {
    test('a 29 HP arrival needs three salmon before the furnace and keeps the rabbit', async () => {
        const { QUICKLIME_RESERVE } = await import('./quest-regicide');
        expect(returnMeals(29, [{id:3228,count:1}], {329:20}, QUICKLIME_RESERVE).requests).toEqual([{id:329,amount:3}]);
        expect(QUICKLIME_RESERVE - 8).toBeGreaterThan(45);
    });

    test('the generated quest handoff sees the same crossing after a borrowed logout and a new session', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'grid-handoff-'));
        const quest = join(dir, 'observe.ts');
        try {
            writeFileSync(quest, 'globalThis.QUEST_SESSION.observe();');
            for (const bands of [[4,4,4], [4,3,4], [5,5,5]]) {
                const bind = practiceGrid('One');
                for (const stage of ['pass', 'regicide']) {
                    let observed = false;
                    const owner = { name: 'one', lifecycle: { server: '127.0.0.1:43594' }, observe() {
                        const grid = passGrid(loan.session)!;
                        expect(grid.read()).toEqual(stage === 'pass' ? null : bands);
                        if (stage === 'pass') grid.save(bands);
                        observed = true;
                    } };
                    bind(owner);
                    const loan = borrowSession(owner as unknown as Parameters<typeof borrowSession>[0]);
                    try {
                        expect(loan.session.lifecycle).toBeUndefined();
                        await handOver(loan.session, quest, stage + bands.join(''));
                        expect(observed).toBe(true);
                    } finally { loan.cleanup(); }
                }
            }
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    test('a quest script runs at each handover, also after another module imported it', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'twice-handoff-'));
        const quest = join(dir, 'twice.ts');
        try {
            writeFileSync(quest, 'globalThis.QUEST_SESSION?.observe();');
            await import(quest);
            let runs = 0;
            const owner = { name: 'one', observe() { runs++; } } as unknown as Parameters<typeof handOver>[0];
            // The sweep names the script by its file: URL.
            for (const fresh of ['run=one-1', 'run=one-2', 'run=one-3']) await handOver(owner, pathToFileURL(quest).href, fresh);
            expect(runs).toBe(3);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    test('rehearsal records stay on one character, world and run', () => {
        const bind = practiceGrid('One');
        const local = (name: string, server = '127.0.0.1:43594') => {
            const session = { name, lifecycle: { server } };
            bind(session);
            return passGrid(session);
        };
        local('One')!.save([5,5,4]);
        expect(local('one')!.read()).toEqual([5,5,4]);
        expect(local('Two')).toBeUndefined();
        expect(passGrid({ name: 'One', lifecycle: { server: '127.0.0.1:43594' } })).toBeUndefined();
        expect(local('One', '127.0.0.1:43595')!.read()).toBeNull();
        expect(local('One')!.read()).toBeNull();
    });
    test('refill uses banked fish and reserves five slots for the second pass', () => {
        const pack = Array.from({ length: 12 }, () => ({ id: 952, count: 1 }));
        const bank = { 329: 182, 333: 298 };
        expect(returnMeals(25, pack, bank).requests).toEqual([{ id: 329, amount: 11 }]);
        expect(returnMeals(99, [...pack, ...Array(8).fill({id:329, count:1})], bank).requests).toEqual([]);
        expect(returnMeals(99, [{id:3228,count:1}], bank).supply).toBe(99);
        // The sweep stages cakes (sweep-plan MEALS) when the fish run short. The eater eats them, so they are supply.
        const cakes = Array.from({ length: 4 }, () => ({ id: 1891, count: 1 }));
        expect(returnMeals(50, cakes, {}).supply).toBe(50 + 4 * 12);
        const fish = Array.from({length: 4}, () => ({id:329, count:1}));
        expect(returnMeals(54, [...pack,...fish], bank).requests).toEqual([{id:329,amount:7}]);
        expect(returnMeals(64, [...pack,...fish.slice(1)], bank).requests).toEqual([{id:329,amount:8}]);
    });
    test('an account with few meals keeps its cakes and buys the rest from the Baker', () => {
        // Live WeeHaggis: 93 Hitpoints, 3 tuna, 3 cake pieces and a banked pizza. The bank pass stored the cakes, then the row failed.
        const pack = [3219, 3228, 954, 361, 361, 361, 1893, 1893, 1895].map(id => ({ id, count: 1 }));
        expect(pack.every(i => keepForReturn(i.id))).toBe(true);
        expect(keepForReturn(3226)).toBe(false);
        expect(returnMeals(93, pack, { 2293: 1 })).toEqual({ supply: 143, requests: [{ id: 2293, amount: 1 }] });
        // The Baker's shelf was empty live. The 157 with the pizza are enough to go.
        const { supply } = returnMeals(93, [...pack, { id: 2293, count: 1 }], {});
        expect(supply).toBe(157);
        expect(supply).toBeGreaterThanOrEqual(RETURN_FLOOR);
        expect(bakerMeal(1891, 157, 10)).toMatchObject({ npc: 'Baker', count: 1, atLeast: 0 });
        expect(bakerMeal(2309, 157, 10)).toMatchObject({ count: 2 });
        expect(bakerMeal(2309, 165, 10)).toBeUndefined();
    });
    test('the second pass buys the bread that Death Plateau is short of, with room and coins for it', () => {
        expect(chadwellBread(0, 17, 400)).toMatchObject({ npc: 'Chadwell', count: 5, atLeast: 0 });
        expect(chadwellBread(8, 17, 400)).toMatchObject({ count: 2 });
        expect(chadwellBread(0, 21, 400)).toMatchObject({ count: 2 });
        expect(chadwellBread(10, 17, 400)).toBeUndefined();
        expect(chadwellBread(0, 17, 40)).toBeUndefined();
        expect(chadwellBread(0, 23, 400)).toBeUndefined();
    });
    test('a pack full of other items makes room for the fish of the second pass', () => {
        // The bomb, the rabbit, the crossing kit, the runes and the coins for bread stay, with the salmon of the pack.
        const kit = [3219, 3228, 954, 952, 841, 884, 590, 555, 563].map(id => ({ id, count: 1 }));
        const coins = { id: 995, count: 1 };
        const other = [1759, 1759, 1759, 1759, 1931, 233, 556, 554, 560, 1409, 3215].map(id => ({ id, count: 1 }));
        const salmon = Array.from({ length: 7 }, () => ({ id: 329, count: 1 }));
        const pack = [...kit, coins, ...other, ...salmon];
        expect(pack).toHaveLength(28);
        expect(returnMeals(79, pack, { 329: 90 })).toEqual({ supply: 142, requests: [] });
        const kept = pack.filter(i => keepForReturn(i.id));
        expect(kept).toEqual([...kit, coins, ...salmon]);
        const { supply, requests } = returnMeals(79, kept, { 329: 90 });
        expect(supply + requests.reduce((n, r) => n + r.amount * 9, 0)).toBeGreaterThanOrEqual(RETURN_SUPPLY);
    });
    const item = (id: number, slot: number) => ({ id, slot, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
    // The rabbit cooked from a Tirannwn kill sits in a slot before the Falador sharks; hitpoints 34 of 93 at eatAt 45.
    const state = { skills: [{ name: 'Hitpoints', level: 34, baseLevel: 93 }], inventory: [item(3228, 0), item(385, 1)] };
    const food = resolveQuestFood(REGICIDE_FOOD);

    test('the sustain eats a shark, not the rabbit for the lazy guard', () => {
        expect(selectQuestFood(state, { food, eatAt: 45 })?.item.id).toBe(385);
        expect(selectQuestFood({ ...state, inventory: [item(3228, 0)] }, { food, eatAt: 45 })).toBeNull();
    });

    test('the Falador bank gives its cooked rabbit even when the pack holds a raw one', () => {
        expect(regicideBankWithdrawals(false).map(([re]) => re.test('Cooked rabbit'))).toEqual([false, true, false]);
        expect(regicideBankWithdrawals(true).some(([re]) => re.test('Cooked rabbit'))).toBe(false);
        expect(regicideBankWithdrawals(false, false).some(([re]) => re.test('Coal'))).toBe(false);
        expect(regicideBankWithdrawals(true, false).some(([re]) => re.test('Coal'))).toBe(false);
    });
    test('a start at 11 with the fused bomb and the cooked rabbit has no work in Falador', () => {
        const has = (...ids: number[]) => (id: number) => ids.includes(id);
        expect(regicideBombReady(11, has(3219, 3228))).toBe(true);
        // A raw rabbit needs the Rimmington range, and a lid without its fuse needs the cloth.
        expect([has(3219, 3226), has(3218, 3228)].map((h) => regicideBombReady(11, h))).toEqual([false, false]);
        // A run that comes from Tirannwn has no journal start: it makes the bomb first.
        expect(regicideBombReady(0, has(3219, 3228))).toBe(false);
    });
    test('the Falador deposit keeps both rabbit forms, bomb parts, rope and unlisted items', () => {
        expect(keepForRegicide(233)).toBe(false); // Store the pestle for Eadgar's Ruse.
        expect([3226, 3228, 3214, 3220, 3219, 954, 453, 995, 563].filter(keepForRegicide)).toHaveLength(9);
        expect([385, 379, 373, 365, 361, 329, 333, 2309, 2003, 1409, 554, 560, 35, 1305, 4587, 1333].filter(keepForRegicide)).toEqual([]);
    });
});

test('each Tirannwn leg goes on from each of its tiles with what is left of it', () => {
    // Each waypoint and landing lies in one walk area, and the leg enters each area once.
    for (const [name, leg] of Object.entries(LEG)) {
        const toks = leg.split(' ');
        toks.forEach((tok, i) => {
            const [x, z] = (tok.match(/>(.*)$/)?.[1] ?? tok).split(',').map(Number);
            const here = { x: x!, z: z!, level: 0 };
            expect([name, tok, tirannwnArea(here)]).not.toEqual([name, tok, undefined]);
            // A walk that stands on a waypoint can name it again: the bot takes no step for it.
            const left = legFrom(leg, here), after = toks.slice(i + 1).join(' ');
            expect([name, tok, left === after || left === `${tok}${after && ' '}${after}`]).toEqual([name, tok, true]);
        });
    }
});

describe('Regicide spike grid replay helper', () => {
    test('an invalidated observation recovers from the pit before searching from the east edge', async () => {
        let pos = { worldX: 2477, worldZ: 9677 };
        let climbs = 0;
        const path = await crossSpikeGrid({
            pos: () => pos,
            guard: async () => {},
            waitTicks: async () => {},
            waitUntil: async done => expect(done()).toBe(true),
            fail: async reason => { throw Error(reason); },
            s: { direct: async ({ x, z }) => {
                pos = x < 2477 && x > 2466 && z !== 9677
                    ? { worldX: 2396, worldZ: 9559 }
                    : { worldX: x, worldZ: z };
            } },
        }, async () => {
            climbs++;
            pos = { worldX: 2477, worldZ: 9677 };
        }, [2, 3, 3]);
        expect(climbs).toBe(1);
        expect(path).toEqual([3, 3, 3]);
        expect(pos).toEqual({ worldX: 2466, worldZ: 9673 });
    });

    // Band 3 of each column is the path (z 9677). A step on another band drops the bot into the pit.
    const walkGrid = (start: { worldX: number; worldZ: number }) => {
        let pos = start, climbs = 0;
        const walked: string[] = [];
        const q = {
            pos: () => pos, guard: async () => {}, waitTicks: async () => {}, waitUntil: async () => {},
            fail: async (reason: string) => { throw Error(reason); },
            s: { direct: async ({ x, z }: { x: number; z: number }) => {
                walked.push(`${x},${z}`);
                pos = x < 2477 && x > 2466 && z !== 9677 ? { worldX: 2396, worldZ: 9559 } : { worldX: x, worldZ: z };
            } },
        };
        const climbOut = async () => { climbs++; pos = { worldX: 2477, worldZ: 9677 }; };
        return { q, climbOut, walked, climbs: () => climbs };
    };
    test('a run that stands on a tile of its path walks what is left of the grid', async () => {
        const run = walkGrid({ worldX: 2472, worldZ: 9677 });
        expect(await crossSpikeGrid(run.q, run.climbOut, [3, 3, 3])).toEqual([3, 3, 3]);
        expect(run.walked).toEqual(['2467,9677', '2466,9677', '2466,9673']);
    });
    test('a run on the grid with no path goes east before it searches', async () => {
        const run = walkGrid({ worldX: 2472, worldZ: 9677 });
        expect(await crossSpikeGrid(run.q, run.climbOut)).toEqual([3, 3, 3]);
        expect(run.walked[0]).toBe('2477,9677');
        expect(run.climbs()).toBe(0);
    });
    test('a run in the pit climbs out before it walks east', async () => {
        const run = walkGrid({ worldX: 2396, worldZ: 9559 });
        expect(await crossSpikeGrid(run.q, run.climbOut, [3, 3, 3])).toEqual([3, 3, 3]);
        expect(run.climbs()).toBe(1);
    });

    test('all 35 compressed replays visit exactly the original tiles and turn outside the grid for the lever', () => {
        for (let a = 1; a <= 5; a++) for (let b = 1; b <= 5; b++) for (let c = 1; c <= 5; c++) {
            if (Math.abs(b - a) > 1 || Math.abs(c - b) > 1) continue;
            const tiles = buildSpikeGridReplayTiles([a, b, c]);
            const visited: Array<[number, number]> = [];
            let x = 2477, z = spikeGridBandZ(a);
            for (const [tx, tz] of gridRunTargets([x, z], tiles)) {
                expect(tx === x || tz === z).toBe(true);
                while (x !== tx || z !== tz) {
                    x += Math.sign(tx - x);
                    z += Math.sign(tz - z);
                    visited.push([x, z]);
                }
            }
            expect(visited).toEqual(tiles);
            expect(gridRunTargets([x, z], [[2466, z], [2466, 9673]])[0]).toEqual([2466, z]);
        }
    });

    test('all 35 legal grids can be discovered in at most six falls without a record', () => {
        let total = 0, worst = 0;
        for (let a = 1; a <= 5; a++) for (let b = 1; b <= 5; b++) for (let c = 1; c <= 5; c++) {
            if (Math.abs(b - a) > 1 || Math.abs(c - b) > 1) continue;
            const misses = [gridTrials(0).indexOf(a), gridTrials(1, a).indexOf(b), gridTrials(2, b).indexOf(c)];
            expect(Math.min(...misses)).toBeGreaterThanOrEqual(0);
            worst = Math.max(worst, misses.reduce((n, v) => n + v, 0));
            total++;
        }
        expect(total).toBe(35);
        expect(worst).toBe(6);
    });

    test('observations stay on one character and server and invalid paths fall back to search', () => {
        const dir = mkdtempSync(join(tmpdir(), 'upass-'));
        try {
            const grid = (name: string, server = 'world.example') => passGrid({ name, lifecycle: { server } }, dir);
            expect(grid('One', '127.0.0.1:43594')).toBeUndefined();
            expect(passGrid({ name: 'One' }, dir)).toBeUndefined();
            grid('One')!.save([5, 4, 5]);
            const loan = borrowSession({ name: 'One', lifecycle: { server: 'world.example' } } as Parameters<typeof borrowSession>[0]);
            try { expect(passGrid(loan.session, dir)!.read()).toEqual([5, 4, 5]); }
            finally { loan.cleanup(); }
            expect(grid('one')!.read()).toEqual([5, 4, 5]);
            expect(grid('Two')!.read()).toBeNull();
            expect(grid('One', 'other.example')!.read()).toBeNull();
            for (const value of ['[2,4,3]', '[0,1,2]', '[1,2]', '{']) {
                writeFileSync(join(dir, readdirSync(dir)[0]!), value);
                expect(grid('One')!.read()).toBeNull();
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('maps straight paths across all three columns using exact server band z-coords', () => {
        expect(spikeGridBandZ(1)).toBe(9673);
        expect(spikeGridBandZ(5)).toBe(9681);
        expect(buildSpikeGridReplayTiles([3, 3, 3])).toEqual([
            [2476, 9677], [2475, 9677], [2474, 9677],
            [2473, 9677], [2472, 9677], [2471, 9677], [2470, 9677],
            [2469, 9677], [2468, 9677], [2467, 9677],
        ]);
    });

    test('inserts vertical band step tiles on the previous column end x before crossing diagonally', () => {
        expect(spikeGridColumnTiles(0, 4, 2)).toEqual([
            [2476, 9679], [2475, 9679], [2474, 9679],
        ]);
        expect(spikeGridColumnTiles(1, 4, 2)).toEqual([
            [2474, 9676], [2474, 9677], [2474, 9678], [2474, 9679],
            [2473, 9679], [2472, 9679], [2471, 9679], [2470, 9679],
        ]);
        expect(buildSpikeGridReplayTiles([2, 3, 2])).toEqual([
            [2476, 9675], [2475, 9675], [2474, 9675],
            [2474, 9676], [2474, 9677],
            [2473, 9677], [2472, 9677], [2471, 9677], [2470, 9677],
            [2470, 9676], [2470, 9675],
            [2469, 9675], [2468, 9675], [2467, 9675],
        ]);
    });

    test('guards top-level execution and persists savedGridPath across pass(1) and pass(2)', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-regicide.ts'), 'utf8');
        expect(src).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
        expect(src).toContain('let savedGridPath = grid?.read() ?? null;');
        expect(src).toContain('grid?.save(path);');
        expect(src).toContain('crossSpikeGrid(q, climbOut, savedGridPath)');
        expect(src).toContain('savedGridPath = [...path];');
    });

    test('catapult step waits through wind-up inv_del and post-teleport p_delay(3) without refused retries', () => {
        // quest_regicide.rs2:513-528 takes ~17t before inv_del(regicide_barrel_lid_fused); :594-597 runs p_delay(3) = 4t.
        expect(REGICIDE_CATAPULT_WAIT_TICKS).toBeGreaterThanOrEqual(20);
        expect(REGICIDE_CATAPULT_POST_TELEPORT_TICKS).toBeGreaterThanOrEqual(4);
        const src = readFileSync(join(import.meta.dir, 'quest-regicide.ts'), 'utf8');
        expect(src).toContain('REGICIDE_CATAPULT_WAIT_TICKS');
        expect(src).toContain('await q.waitTicks(REGICIDE_CATAPULT_POST_TELEPORT_TICKS);');
    });

    test('goTo waits out player.delayed before sending walkTo after Isafdar crossings', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-regicide.ts'), 'utf8');
        const idx = src.indexOf('const goTo = async');
        expect(idx).toBeGreaterThan(-1);
        const slice = src.slice(idx, idx + 900);
        expect(slice).toContain('if ((q.st() as any)?.player?.delayed) await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 5);');
    });
});
