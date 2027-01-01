import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../src/quest/types';
import { firedProd, herdStep, inGateZone, inPen, ownMove, PlayerWalls, pushCollision, pushPath, tileKey, type CanStep, type HerdAction, type Pending, type Tile } from '../src/quest/sheepherder-plan';

// An open field: only the pen fence blocks (a step into or out of the pen).
const field: CanStep = (x, z, dx, dz) => inPen(x, z) === inPen(x + dx, z + dz);
const open = () => true;

// A small copy of the server rules the planner relies on (see sheepherder-plan.ts): input, then the NPC phase, then the
// player phase; p_arrivedelay; ops dropped while delayed; a prod pushes the sheep one tile away, a tick later.
function simulate(sheep0: Tile, bot0: Tile, maxTicks = 200) {
    let sheep = { ...sheep0 }, bot = { ...bot0 }, way = null as Tile | null;
    let fireAt = -1, target = false, walkTo: Tile | null = null, lastMove = -10, movedAt = -10, jumped = -1;
    let pending: Pending | null = null, prods = 0;
    const fire = (t: number) => {
        prods++;
        if (inGateZone(sheep.x, sheep.z)) { jumped = t; return; }
        const dx = sheep.x - bot.x, dz = sheep.z - bot.z;
        const d = Math.abs(dz) > Math.abs(dx) ? [0, Math.sign(dz)] : [dx > 0 ? 1 : -1, 0];
        way = { x: sheep.x + d[0]!, z: sheep.z + d[1]! };
    };
    const adjacent = () => Math.abs(bot.x - sheep.x) + Math.abs(bot.z - sheep.z) === 1;
    const step = (to: Tile, t: number, n: number) => {
        for (let i = 0; i < n && (bot.x !== to.x || bot.z !== to.z); i++) {
            bot = { x: bot.x + Math.sign(to.x - bot.x), z: bot.z + Math.sign(to.z - bot.z) };
            lastMove = t;
        }
    };
    let action: HerdAction | null = null;
    for (let t = 1; t <= maxTicks && jumped < 0; t++) {
        // Input.
        if (action && fireAt !== t) {
            if (action.kind === 'prod') { target = true; walkTo = null; }
            if (action.kind === 'walk') { target = false; walkTo = action.to; }
        }
        // NPC phase.
        if (way && field(sheep.x, sheep.z, way.x - sheep.x, way.z - sheep.z)) sheep = way;
        way = null;
        // Player phase.
        if (fireAt === t) { fire(t); fireAt = -1; }
        else if (target) {
            if (!adjacent()) {
                // The nearest side of the sheep.
                const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: sheep.x + dx!, z: sheep.z + dz! }))
                    .sort((a, b) => Math.max(Math.abs(a.x - bot.x), Math.abs(a.z - bot.z)) - Math.max(Math.abs(b.x - bot.x), Math.abs(b.z - bot.z)));
                step(sides[0]!, t, 2);
            }
            if (adjacent()) { target = false; if (lastMove >= t - 1) fireAt = t + 1; else fire(t); }
        } else if (walkTo) step(walkTo, t, 2);
        if (lastMove === t) movedAt = t;
        // The bot reads the state of tick t and acts in tick t + 1.
        action = herdStep({ tick: t, bot, botMovedAt: movedAt, sheep, pending }, field, (s, d) => pushPath(s.x, s.z, field, open, new Set(), d));
        if (action.kind === 'prod' && action.pending) pending = action.pending;
    }
    return { jumped, prods };
}

describe('sheep herder push planner', () => {
    test('pushPath goes straight along the open side of the pen and ends in the gate zone', () => {
        const path = pushPath(2600, 3370, field, open)!;
        expect(path[0]).toEqual({ x: 2600, z: 3370 });
        expect(inGateZone(path.at(-1)!.x, path.at(-1)!.z)).toBe(true);
        // 6 tiles west and 7 south: 13 pushes, one turn.
        expect(path.length - 1).toBe(13);
        const turns = path.slice(2).filter((p, i) => p.x - path[i + 1]!.x !== path[i + 1]!.x - path[i]!.x || p.z - path[i + 1]!.z !== path[i + 1]!.z - path[i]!.z).length;
        expect(turns).toBe(1);
        expect(path.every(p => !inPen(p.x, p.z))).toBe(true);
    });

    test('pushCollision bans door tiles for the sheep and the bot', () => {
        const can = pushCollision(field, new Set([tileKey(2598, 3370)]));
        const path = pushPath(2600, 3370, can, open)!;
        expect(path.some(p => p.x === 2598 && p.z === 3370)).toBe(false);
        expect(path.some(p => p.x === 2599 && p.z === 3370 && path.some(q => q.x === 2598 && q.z === 3370))).toBe(false);
    });

    test('other NPC tiles block the sheep step and the bot tile', () => {
        const path = pushPath(2600, 3370, field, open, new Set([tileKey(2599, 3370)]))!;
        expect(path[1]).not.toEqual({ x: 2599, z: 3370 });
    });

    test('the push goes round a player who stands in the gate zone (live HaggisAgain, 2594,3363)', () => {
        const player = new Set([tileKey(2594, 3363)]);
        const legal = (path: Tile[] | null) => {
            expect(path).not.toBeNull();
            expect(path!.some(t => t.x === 2594 && t.z === 3363)).toBe(false);
            expect(inGateZone(path!.at(-1)!.x, path!.at(-1)!.z)).toBe(true);
        };
        legal(pushPath(2594, 3370, field, open, new Set(), null, player));
        // The sheep already beside him: the bot shares his tile to push it back north.
        const back = pushPath(2594, 3364, field, open, new Set(), null, player);
        legal(back);
        expect(back![1]).toEqual({ x: 2594, z: 3365 });
        expect(pushPath(2594, 3364, field, open, new Set(), null)).toHaveLength(2);
    });

    test('PlayerWalls: a player who stands still blocks from afar, one who walks blocks beside the sheep, the bot never', () => {
        const w = new PlayerWalls(), far = { x: 2594, z: 3380 }, near = { x: 2594, z: 3365 };
        for (let t = 1; t <= 6; t++) w.see(t, [{ index: 7, x: 2594, z: 3363 }, { index: 8, x: 2590 + t, z: 3370 }, { index: 9, x: 2594, z: 3366 }], 9);
        expect([...w.tiles(far)]).toEqual([tileKey(2594, 3363)]);
        w.see(7, [{ index: 7, x: 2594, z: 3362 }], 9);
        expect([...w.tiles(far)]).toEqual([]);
        expect([...w.tiles({ x: 2594, z: 3364 })]).toEqual([tileKey(2594, 3362)]);
        expect([...w.tiles(near)]).toEqual([]);
    });

    test('a straight run costs 2 ticks a push', () => {
        // 2 tiles north of a sheep 7 tiles north of the gate zone: 7 pushes, then the jump prod.
        const { jumped, prods } = simulate({ x: 2594, z: 3370 }, { x: 2594, z: 3372 });
        expect(prods).toBe(8);
        // The first op goes out in tick 2 and moves the bot, so it fires in tick 3; then one prod each 2 ticks.
        expect(jumped).toBe(3 + 7 * 2);
    });

    test('a turn costs one extra tick', () => {
        // 6 pushes west, a turn, 7 pushes south, the jump.
        const { jumped, prods } = simulate({ x: 2600, z: 3370 }, { x: 2602, z: 3370 });
        expect(prods).toBe(14);
        expect(jumped).toBe(3 + 13 * 2 + 1);
    });

    test('ownMove tells the step of a prod from the sheep\'s own wander', () => {
        const pending: Pending = { fireAt: 10, dir: [-1, 0], from: { x: 2600, z: 3370 }, bot: { x: 2601, z: 3370 } };
        expect(ownMove(11, { x: 2600, z: 3370 }, { x: 2599, z: 3370 }, pending)).toBe(false);
        expect(ownMove(11, { x: 2600, z: 3370 }, { x: 2600, z: 3369 }, pending)).toBe(true);
        expect(ownMove(12, { x: 2599, z: 3370 }, { x: 2598, z: 3370 }, pending)).toBe(true);
        expect(ownMove(12, { x: 2599, z: 3370 }, { x: 2599, z: 3370 }, pending)).toBe(false);
    });

    test('a wandering sheep gets a prod from any side', () => {
        const v = { tick: 20, bot: { x: 2605, z: 3375 }, botMovedAt: 18, sheep: { x: 2600, z: 3370 }, pending: null, wandering: true };
        expect(herdStep(v, field, s => pushPath(s.x, s.z, field, open)).kind).toBe('prod');
        expect(herdStep({ ...v, wandering: false }, field, s => pushPath(s.x, s.z, field, open)).kind).toBe('walk');
    });

    test('a wander after the click leaves the firing side unknown', () => {
        const bot = { x: 2590, z: 3369 }, sheep = { x: 2590, z: 3368 };
        const pending: Pending = { bot, from: { x: 2591, z: 3368 }, fireAt: 4, dir: null };
        expect(firedProd(pending, 4, bot, sheep)).toEqual(pending);
    });

    test('the prod that stops a wander is a push too: no push too many at the turn (recorded herd of sheep 3)', () => {
        // The bot's and the sheep's tiles of a recorded herd, a row a tick from the first tick of the wander. A held tick has
        // `delayed`. No push leads out of 2590,3362 and 2589,3363, so the sheep has to turn at 2590,3363.
        const rows: [number, number, number, number, boolean][] = [
            [2592, 3369, 2592, 3368, false], [2592, 3369, 2591, 3368, false], [2591, 3369, 2590, 3368, false], [2590, 3369, 2590, 3368, true], [2590, 3369, 2590, 3368, false],
            [2590, 3368, 2590, 3367, true], [2590, 3368, 2590, 3367, false], [2590, 3367, 2590, 3366, true], [2590, 3367, 2590, 3366, false], [2590, 3366, 2590, 3365, true],
            [2590, 3366, 2590, 3365, false], [2590, 3365, 2590, 3364, true], [2590, 3365, 2590, 3364, false],
        ];
        const shut = (x: number, z: number) => (x <= 2588 && z <= 3363) || (x === 2589 && z <= 3362) || (x <= 2590 && z <= 3361);
        const ground: CanStep = (x, z, dx, dz) => field(x, z, dx, dz) && !shut(x, z) && !shut(x + dx, z + dz);
        const isOpen = (x: number, z: number) => !shut(x, z);
        let pending: Pending | null = null, lastSeen: Tile | null = null, ownBefore = false, movedAt = -1, lastBot = '';
        const acts = rows.map(([bx, bz, sx, sz, delayed], tick) => {
            const bot = { x: bx, z: bz }, sheep = { x: sx, z: sz };
            if (lastBot !== `${bx},${bz}`) { lastBot = `${bx},${bz}`; movedAt = tick; }
            pending = firedProd(pending, tick, bot, sheep);
            const own = ownMove(tick, lastSeen, sheep, pending), wandering = own && ownBefore;
            ownBefore = own; lastSeen = sheep;
            const act = herdStep({ tick, bot, botMovedAt: movedAt, sheep, pending, wandering, delayed }, ground, (t, d) => pushPath(t.x, t.z, ground, isOpen, new Set(), d));
            if (act.kind === 'prod' && act.pending) pending = act.pending;
            return act;
        });
        expect(acts[2]).toMatchObject({ kind: 'prod', why: 'stop wander' });
        // The prod that fires in the last row brings the sheep to 2590,3363: the bot goes round to its west side.
        expect(acts.at(-1)).toMatchObject({ kind: 'walk', to: { x: 2589, z: 3363 } });
    });

    test('a bot far from the sheep walks to the push tile first', () => {
        const { jumped, prods } = simulate({ x: 2594, z: 3370 }, { x: 2604, z: 3380 });
        expect(prods).toBe(8);
        // 10 tiles at 2 a tick, then the straight run.
        expect(jumped).toBeGreaterThan(3 + 7 * 2);
        expect(jumped).toBeLessThanOrEqual(3 + 7 * 2 + 6);
    });

    // Qual #15 s7 t=155175..155177 at 2594,3365->2594,3364: prodding a sheep already in the gate zone from 1 step
    // away (or adjacent right after moving) triggers p_arrivedelay; herdStep must wait on the next tick instead of
    // firing a refused OpNpc|delayed=true.
    test('gate-zone prod tracks pending fireAt so p_arrivedelay does not fire a duplicate prod', () => {
        const plan = (s: Tile, d: readonly [number, number] | null) => pushPath(s.x, s.z, field, open, new Set(), d);
        const a1 = herdStep({ tick: 100, bot: { x: 2594, z: 3365 }, botMovedAt: 99, sheep: { x: 2594, z: 3363 }, pending: null }, field, plan);
        expect(a1.kind).toBe('prod');
        expect(a1.kind === 'prod' && a1.pending?.fireAt).toBe(102);
        const a2 = herdStep({
            tick: 101,
            bot: { x: 2594, z: 3364 },
            botMovedAt: 101,
            sheep: { x: 2594, z: 3363 },
            pending: a1.kind === 'prod' ? a1.pending : null,
        }, field, plan);
        expect(a2).toEqual({ kind: 'wait', why: 'prod fires next tick' });

        // Adjacent right after moving: fireFromHere = tick + 2 -> next tick waits.
        const b1 = herdStep({ tick: 200, bot: { x: 2594, z: 3364 }, botMovedAt: 200, sheep: { x: 2594, z: 3363 }, pending: null }, field, plan);
        expect(b1.kind).toBe('prod');
        expect(b1.kind === 'prod' && b1.pending?.fireAt).toBe(202);
        const b2 = herdStep({
            tick: 201,
            bot: { x: 2594, z: 3364 },
            botMovedAt: 200,
            sheep: { x: 2594, z: 3363 },
            pending: b1.kind === 'prod' ? b1.pending : null,
        }, field, plan);
        expect(b2).toEqual({ kind: 'wait', why: 'prod fires next tick' });
    });

    test('stop wander tracks p_arrivedelay when reaching a wandering sheep in one tick', () => {
        // 50761061312 s8 t=146384->146385, 146652->146653, 146754->146755: stop wander reached the sheep in 1-2 steps
        // (p_arrivedelay -> delayed=true) and pending=null let the next tick send refused OpNpc/MoveClick.
        const field = () => true;
        const plan = (s: Tile) => [s, { x: s.x - 1, z: s.z }];
        // 2 tiles away (1 run step -> p_arrivedelay fires at tick + 2): next tick waits cleanly.
        const w1 = herdStep({ tick: 300, bot: { x: 2611, z: 3344 }, botMovedAt: 299, sheep: { x: 2610, z: 3346 }, pending: null, wandering: true }, field, plan);
        expect(w1.kind).toBe('prod');
        expect(w1.kind === 'prod' ? w1.pending?.fireAt : null).toBe(302);
        const w2 = herdStep({ tick: 301, bot: { x: 2610, z: 3346 }, botMovedAt: 301, sheep: { x: 2610, z: 3347 }, pending: w1.kind === 'prod' ? w1.pending : null, wandering: true }, field, plan);
        expect(w2).toEqual({ kind: 'wait', why: 'prod fires next tick' });
        // Adjacent without recent move fires immediately (tick + 1): no extra wait on next tick.
        const adj = herdStep({ tick: 310, bot: { x: 2610, z: 3345 }, botMovedAt: 308, sheep: { x: 2610, z: 3346 }, pending: null, wandering: true }, field, plan);
        expect(adj.kind === 'prod' ? adj.pending?.fireAt : null).toBe(311);
        // Far away (manhattan > 3 and cheb > 2): pending stays null until within 1-tick reach.
        const far = herdStep({ tick: 320, bot: { x: 2600, z: 3340 }, botMovedAt: 319, sheep: { x: 2610, z: 3346 }, pending: null, wandering: true }, field, plan);
        expect(far).toEqual({ kind: 'prod', pending: null, why: 'stop wander' });
        // Server bot_delayed (Player.ts:1958-1970): always waits so delayed=true ticks never fire refused OpNpc/MoveClick.
        expect(herdStep({ tick: 321, bot: { x: 2578, z: 3388 }, botMovedAt: 321, sheep: { x: 2577, z: 3388 }, pending: null, wandering: true, delayed: true }, field, plan))
            .toEqual({ kind: 'wait', why: 'player delayed' });
        expect(herdStep({ tick: 321, bot: { x: 2578, z: 3388 }, botMovedAt: 321, sheep: { x: 2577, z: 3388 }, pending: null, wandering: false, delayed: true }, field, plan))
            .toEqual({ kind: 'wait', why: 'player delayed' });
        const shSrc = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-sheepherder.ts'), 'utf8');
        expect(shSrc).toContain('delayed: Boolean(q.st()?.player?.delayed)');
    });
});
