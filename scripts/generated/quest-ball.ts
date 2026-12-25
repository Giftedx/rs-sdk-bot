// Witch's House from preset quest_ball or quest_ball_partner (beside the boy south of the witch's garden, Taverley;
// leather gloves worn, cheese). Reward: 4 QP, 158,125 Hitpoints XP (quest_ball.rs2:198-204).
// Varp %ballquest (226): 0 -> 1 the boy; 2 the magnet; 3 the magnet on the mouse; 6 the experiment's 4th form dead;
// 7 the ball to the boy (queued completion).
// Server truth: quests/quest_ball/scripts/*.rs2, areas/area_taverly/scripts/boy.rs2, maps/m45_54.jm2, m45_154.jm2.
// The witch (Nora T. Hagg) patrols z 3463 from x 2930 to 2904 and catches a player within 3 tiles in line of sight
// who is north or south of her and not behind a hedge (witch.rs2:1-34). A catch takes the shed key and the ball, sets
// 3 back to 1 and puts the player outside at 2929,3456. A player on her own row (dz 0) is never caught.
// BALL_FROM=<%ballquest> starts at that stage from the start tile, or from the room behind the front door where the
// account stands (ballPlace). On a started journal the quest sweep reads the stage from the journal (ball_journal.rs2; 3
// and 5 show one text, and run alike here) and the script starts there. From outside each stage goes in by the front
// door: the pot gives the door key again to a pack without it (it looks at the pack only, quest_ball.rs2:1-8). 1: the
// basement. 2: the basement only for a pack without the magnet (the cupboard gives one only when the pack and the bank
// hold none, :65-75; the sweep withdraws a banked one), then the mouse. 3, 5: the garden, and the fountain only for a
// pack without the shed key (it looks at the bank too, :162-169). In the shed the form that the experiment left stays
// 500 ticks, and a hand on the ball brings a new one (:171-196). 6: the shed door opens to op1 (:127-131; the shed key
// on it spawns the experiment again, :134-157), then the ball; a pack with the ball goes to the boy.
// A stop waits from the cheese to the way back into the house: until the mouse has the magnet, until the next garden
// tile that the witch never sees, and until the last form is dead.
// The gate shocks a hand with no leather gloves worn and the player stays out (:33-38; live "fail step gate in" took
// floor(hp/10)+1 a try): the gloves are worn from the pack, or the run fails by name before the ladder.
import { openQuest, fireSpell as resolveFireSpell } from './quest-lib';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import {
    canUseMeleeProtectFlick,
    holdSessionPrayer,
    meleeFlickDue,
    meleeProtectPrayerOps,
} from '../../packages/core/src/prayer-guard';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { ballPlace } from '../../packages/workers/src/quest/resume';

const BOY = { x: 2928, z: 3456 };
const POT = { id: 2867, x: 2900, z: 3474 };               // witchpot: the door key (quest_ball.rs2:1-8)
const FRONT = { id: 2861, x: 2901, z: 3473 };             // witchhousedoor, west wall
const LADDER_DOWN = { id: 1754, x: 2907, z: 3476 };
const LADDER_UP = { id: 1755, x: 2907, z: 9876 };
const GATE = { x: 2902, z: 9873 };                        // shockgatel/r 2865/2866 at 2902,9873-9874, east wall
const CUPBOARD = { x: 2898, z: 9873 };                    // magnetcbshut 2868 -> magnetcbopen 2869
const HOLE = { id: 2870, x: 2903, z: 3466 };              // witchmousehole
const HOLE_TILE = { x: 2902, z: 3467 };                   // on the porch between the hall and the back door
const BACK = { id: 2862, x: 2901, z: 3465 };              // witchbackdoor, north wall of 2901,3465
const FOUNTAIN = { id: 2864, x: 2909, z: 3470 };          // op2 Check: the shed key
const FOUNTAIN_TILE: [number, number] = [2912, 3467];     // the way into its court from the north corridor
const SHED = { id: 2863, x: 2934, z: 3463 };              // witchsheddoor, west wall
// The garden (SDK and client collision; the soil and grass patches in the hedge rows z 3461 and 3465 block walking):
// the witch's pen is z 3462-3464, x 2904-2930, shut. A player walks the corridors round it: x 2901 (z 3460-3465),
// z 3460 (x 2901-2933), x 2933 (z 3460-3466), z 3466 (x 2912-2933). Hedge tiles from maps/m45_54.jm2.
const WITCH_X0 = 2904, WITCH_X1 = 2930;
const COVER_S = new Set([2903, 2907, 2908, 2909, 2915, 2916, 2917, 2923, 2924, 2925, 2929, 2930, 2931].map(x => `${x},3461`));
const COVER_N = new Set([2902, 2903, 2904, 2905, 2906, 2907, 2908, 2909, 2911, 2912, 2913, 2914, 2919, 2920, 2921, 2926, 2927, 2928, 2932].map(x => `${x},3465`));
const ITEM = { key: 2409, magnet: 2410, witchesShedkey: 2411, ball: 2407, cheese: 1985, food: 379, gloves: 1059 };
const PFM = 14;
type Tile = [number, number];
const ROW = 3463;                                          // the witch's patrol row (witches_house.npc patrol1-6)

// The witch walks her row 1 tile a tick and turns at x 2904 and x 2930 with no stop (route chain 50237482484 seed 7:
// x 2929 at tick 8360, 2930 at 8361, 2929 at 8362). From her x and direction, her x k ticks later is known.
export function witchXAfter(x: number, dir: 1 | -1, k: number): number {
    const span = WITCH_X1 - WITCH_X0, period = 2 * span;
    // The position on a line that runs out and back: 0..span east, span..period west.
    let u = dir > 0 ? x - WITCH_X0 : period - (x - WITCH_X0);
    u = (((u + k) % period) + period) % period;
    return WITCH_X0 + (u <= span ? u : period - u);
}
// The witch x positions a tile must be safe from `k` ticks from now. With her direction: her x at k, as her patrol
// gives it. Without it: every x she can reach either way by k + 1. Not seen: her whole row. A walk that lands late is
// the `late` margin of planSneak.
export function witchRange(x: number | undefined, dir: 1 | -1 | 0, k: number): [number, number] {
    if (x === undefined) return [WITCH_X0, WITCH_X1];
    if (dir === 0) return [Math.max(WITCH_X0, x - k - 1), Math.min(WITCH_X1, x + k + 1)];
    const w = witchXAfter(x, dir, k);
    return [w, w];
}

// Exposure (witch.rs2:4-8): within 3 tiles of the witch, not on her row, and no cover: a hedge on the tile toward her row
// (a hedge or hedge corner for a player north of her, a hedge only for a player south of her). Her timer (timer=1) runs
// before she and the players move, so her check in a tick sees the tiles of the tick before. Line of sight is not
// modelled (conservative).
export function witchExposed(t: Tile, wx: number): boolean {
    const [tx, tz] = t;
    if (Math.max(Math.abs(tx - wx), Math.abs(tz - ROW)) > 3 || tz === ROW) return false;
    return !(tz > ROW ? COVER_N.has(`${tx},${tz - 1}`) : COVER_S.has(`${tx},${tz + 1}`));
}

/** True for a tile that the witch never catches, wherever she is on her row: a stop can leave the account there. */
export function witchNeverSees(t: Tile): boolean {
    for (let wx = WITCH_X0; wx <= WITCH_X1; wx++) if (witchExposed(t, wx)) return false;
    return true;
}

/**
 * The earliest way along `path` from index `at` to its last tile: the path index for each tick from now (the first is
 * `at`). The player moves 0, 1 or 2 tiles a tick (2 with run) and is never on a tile that the witch catches at any x of
 * `range(k)` at tick k. It goes behind her and waits on cover only as long as her walk needs. Null when no way ends
 * within `maxK` ticks. With `late` = 1, each tile is also safe at the tick after its own: a walk that lands a tick late
 * keeps the player on each tile one tick longer.
 */
export function planSneak(path: readonly Tile[], at: number, range: (k: number) => [number, number], maxK = 120, late = 0): number[] | null {
    const last = path.length - 1;
    const safe = (i: number, k: number) => {
        const [lo, hi] = range(k);
        for (let wx = lo; wx <= hi; wx++) if (witchExposed(path[i]!, wx)) return false;
        return true;
    };
    const safeLate = (i: number, k: number) => { for (let d = 0; d <= late; d++) if (!safe(i, k + d)) return false; return true; };
    const from: Map<number, number>[] = [new Map([[at, -1]])];
    for (let k = 0; k < maxK; k++) {
        const now = from[k]!;
        if (now.has(last)) {
            const out = [last];
            for (let j = k; j > 0; j--) out.unshift(from[j]!.get(out[0]!)!);
            return out;
        }
        const next = new Map<number, number>();
        for (const i of now.keys()) for (let n = Math.min(last, i + 2); n >= i; n--) if (!next.has(n) && safeLate(n, k + 1)) next.set(n, i);
        if (!next.size) return null;
        from.push(next);
    }
    return null;
}

// Live walks land a tick late: of 321 walks from a stop with no command, interface or fight just before, in the
// HaggisIron and IronKilt live tick records, 309 moved on the next tick and 12 later. Practice lockstep showed 0 of 25.
// The sneak plans for a walk one tick late, on live and practice alike.
export const SNEAK_LATE_TICKS = 1;

// The tile inside the back door has no hedge: the witch on 2904 sees it. The back door click on state t puts the
// player there on state t + 2 (route chain 50268358759 seeds 7-9), and the sneak's first walk moves it off on t + 3, or
// on t + 4 when the walk lands late. True when the witch can be on 2904 on one of those states: the click waits a tick.
export const BACK_TILE: Tile = [2901, 3465];
export function backTileWatched(x: number | undefined, dir: 1 | -1 | 0, drift: number): boolean {
    for (let k = 2; k <= 4; k++) {
        const [lo, hi] = witchRange(x, dir, drift + k);
        for (let wx = lo; wx <= hi; wx++) if (witchExposed(BACK_TILE, wx)) return true;
    }
    return false;
}

/** The path index to walk to now: along the plan while it runs 2 tiles a tick, then one last step of 1 tile. */
export function sneakTarget(plan: readonly number[]): number {
    let k = 0;
    while (k + 1 < plan.length && plan[k + 1]! - plan[k]! === 2) k++;
    if (k + 1 < plan.length && plan[k + 1]! - plan[k]! === 1) k++;
    return plan[k]!;
}

export interface QuestBallOptions {
    session?: Session;
    stop?: () => boolean;
    cap?: number;
    eatAt?: number;
    food?: number[];
    burst?: boolean;
    keepAlive?: boolean;
}

export function ballShouldAttack(
    dialogOpen: boolean,
    toggled: boolean,
    engaged: boolean,
    targetChanged: boolean,
    periodic: boolean,
): boolean {
    return !dialogOpen && (toggled || ((targetChanged || periodic) && !engaged));
}

export async function runQuestBall(opts: QuestBallOptions = {}): Promise<void> {
const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-ball';
const q = await openQuest({
    session: opts.session,
    stop: opts.stop,
    cap: opts.cap ?? 1500,
    eatAt: opts.eatAt ?? 6,
    food: opts.food ?? [ITEM.food],
    burst: opts.burst ?? true,
    keepAlive: opts.keepAlive,
});
let off: (() => void) | undefined;
let offCatch: (() => void) | undefined;
let offWitch: (() => void) | undefined;
try {
    const FROM = q.stageFrom('BALL_FROM');
    console.log(`BALL_FROM ${FROM}`);
    // The partner (Defence 1, 10 HP) fights under Protect from Melee; the main (Defence 99) does not need it.
    const PARTNER = (q.s.sdk.getSkill('Defence')?.level ?? 1) < 40;
    let questDone = false;
    let caught = 0;
    off = q.s.onTick(() => {
        if (q.msgCount(/quest complete/i) > 0) questDone = true;
    });
    const boy = /^boy$/i;
    const witch = () => q.npc(/^nora t\. hagg$/i);
    const shut = () => q.converse([], () => !q.dialogOpen(), 10);
    const z = () => q.pos()?.worldZ ?? 0;
    const x = () => q.pos()?.worldX ?? 0;
    const wantPfm = PARTNER;
    const pfmOn = (): boolean => !!q.st()?.prayers?.activePrayers?.[PFM];
    const setPfm = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        if (pfmOn() === on) return;
        await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };
    // A catch puts the player at 2929,3456 (witch.rs2:29); the boy's side of the hedge is never reached otherwise
    // after step 1.
    let inGarden = false;
    offCatch = q.s.onTick(() => {
        if (inGarden && q.near(2929, 3456, 1) && q.lvl() === 0) { caught++; inGarden = false; console.log(`WARN caught at ${q.T()}`); }
    });
    // Walks `path` (tile by tile, the bot already on path[0]) on the earliest way that the witch's predicted walk allows
    // (planSneak), planned again each tick from her last seen x and direction. The client routes each walk along the
    // 1-tile corridor.
    let waited = 0;
    let wLast: number | undefined, wSeen = 0, wDir: 1 | -1 | 0 = 0;
    offWitch = q.s.onTick(() => {
        const w = witch();
        if (!w) return;
        const now = q.T();
        // A step of 1 tile in 1 tick gives her direction. A longer gap out of view can hide a turn.
        if (wLast !== undefined && now - wSeen === 1 && Math.abs(w.x - wLast) === 1) wDir = w.x > wLast ? 1 : -1;
        else if (wLast === undefined || now - wSeen > 1) wDir = 0;
        wLast = w.x; wSeen = now;
    });
    // A path starts at its first tile, or at the tile of it where a resumed run stands.
    let hold: Awaited<ReturnType<typeof q.holdStop>>;
    const sneak = async (label: string, path: Tile[]): Promise<void> => {
        let at = 0;
        let sentIdx = -1;
        let stuck = 0;
        for (let k = 0; k < 400 && at < path.length - 1; k++) {
            await q.guard(label);
            const cur = q.pos();
            if (cur) {
                const idx = path.findIndex(([px, pz], j) => j >= at && px === cur.worldX && pz === cur.worldZ);
                if (idx >= 0) at = idx;
                else if (sentIdx >= 0 && Math.max(Math.abs(cur.worldX - path[sentIdx]![0]), Math.abs(cur.worldZ - path[sentIdx]![1])) === 0) at = sentIdx;
            }
            if (at >= path.length - 1) break;
            // A stop that waits takes the account off on the next tile that the witch never sees.
            const rest = hold.asked() ? path.findIndex((t, j) => j >= at && witchNeverSees(t)) : -1;
            if (rest === at && !cur?.moving) await hold.safePoint();
            const drift = wLast === undefined ? 99 : q.T() - wSeen;
            const plan = planSneak(rest < 0 ? path : path.slice(0, rest + 1), at, k => witchRange(wLast, wDir, drift + k), 120, SNEAK_LATE_TICKS);
            const go = plan ? sneakTarget(plan) : at;
            // A new target, or a stop on this tile while a walk runs on.
            if (go !== sentIdx && (go > at || sentIdx > at)) {
                sentIdx = go;
                stuck = 0;
                const [gx, gz] = path[sentIdx]!;
                await q.s.direct({ type: 'walkTo', x: gx, z: gz, running: true, reason: 'SDK' });
            } else if (sentIdx > at) {
                if (!cur?.moving && ++stuck >= 2) {
                    stuck = 0;
                    const [gx, gz] = path[sentIdx]!;
                    await q.s.direct({ type: 'walkTo', x: gx, z: gz, running: true, reason: 'SDK' });
                }
            } else {
                waited++;
            }
            await q.waitTicks(1);
        }
        if (at < path.length - 1) await q.fail(`sneak ${label}`);
    };
    const line = (x0: number, z0: number, x1: number, z1: number): Tile[] => {
        const out: Tile[] = [];
        const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
        for (let i = 0; i <= n; i++) out.push([x0 + Math.sign(x1 - x0) * i, z0 + Math.sign(z1 - z0) * i]);
        return out;
    };
    const join = (...ls: Tile[][]): Tile[] => ls.reduce((acc, l) => acc.concat(acc.length ? l.slice(1) : l), [] as Tile[]);

    // 1. The boy: "What's the matter?", "Ok, I'll see what I can do." sets 1 (boy.rs2:3-15).
    if (FROM < 1) {
        await q.talk('boy 1', boy, [/what's the matter/i, /ok, i'll see what i can do/i], () => q.sawText(/thanks (mister|lady)/i), BOY);
        q.milestone(1);
    }

    const place = () => { const p = q.pos(); return p ? ballPlace({ x: p.worldX, z: p.worldZ, level: p.level }) : undefined; };
    const takeBall = () => {
        const g = (q.st()?.groundItems ?? []).find((i: any) => i.id === ITEM.ball);
        return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1);
    };
    // At 6 a pack with the ball goes to the boy: he takes the ball in the pack (boy.rs2:27-33), and the witch takes it
    // from a player she catches (witch.rs2:28).
    const ballHeld = FROM >= 6 && q.has(ITEM.ball);
    if (!ballHeld) {
        // 2. The key under the pot outside the front door; the door opens with the key in the pack (quest_ball.rs2:10-31).
        if (!place()) {
            await q.walk('to pot', [{ x: 2899, z: 3474, tol: 1 }]);
            await q.step('pot', () => q.opLoc(POT, 1), () => q.has(ITEM.key), 10, 4);
            await shut();
            await q.step('front door', () => q.opLoc(FRONT, 1), () => x() >= 2901 && z() >= 3466, 8, 4);
            q.milestone('key');
        }

        // 3. The basement: the ladder, the gate (gloves worn), the cupboard: Open, then Search gives the magnet (2).
        const gate = () => q.findLoc(l => l.x === GATE.x && (l.z === GATE.z || l.z === GATE.z + 1) && /gate/i.test(l.name));
        if (FROM < 2 || (FROM < 3 && !q.has(ITEM.magnet))) {
            const gloved = () => q.s.sdk.getEquipment().some((e: any) => e.id === ITEM.gloves);
            const gloves = q.inv().find((i: any) => i.id === ITEM.gloves);
            if (!gloved() && gloves) await q.s.bot.equipItem(gloves);
            for (let i = 0; i < 5 && !gloved(); i++) await q.waitTicks(1);
            if (!gloved()) await q.fail('gate in: leather gloves 1059 not worn, the gate shocks a bare hand (quest_ball.rs2:33-38)');
            if (place() !== 'basement') {
                await q.openDoor('hall door', 2902, 3474);
                await q.climb('ladder down', () => q.locAt(LADDER_DOWN.x, LADDER_DOWN.z), /climb-down/i, () => z() > 9000);
            }
            if (x() > GATE.x) {
                await q.walk('to gate', [{ x: GATE.x + 1, z: GATE.z, tol: 0 }]);
                await q.step('gate in', () => { const g = gate(); return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1); }, () => x() <= GATE.x, 8, 4);
            }
            const cb = () => q.findLoc(l => l.x === CUPBOARD.x && l.z === CUPBOARD.z);
            await q.step('cupboard open', () => { const c = cb(); return c ? q.opLoc(c, q.opIndex(c, /open/i)) : q.waitTicks(1); }, () => /search/i.test((cb()?.optionsWithIndex ?? []).map((o: any) => o.text).join(' ')), 10, 4);
            await q.step('cupboard search', () => { const c = cb(); return c ? q.opLoc(c, q.opIndex(c, /search/i)) : q.waitTicks(1); }, () => q.has(ITEM.magnet), 10, 4);
            await shut();
            q.milestone(2);
        }
        if (place() === 'basement') {
            await q.step('gate out', () => { const g = gate(); return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1); }, () => x() > GATE.x, 8, 4);
            await q.climb('ladder up', () => q.locAt(LADDER_UP.x, LADDER_UP.z), /climb-up/i, () => z() < 9000);
        }
        if (place() === 'house') {
            if (z() > 3474) await q.openDoor('hall door 2', 2902, 3474);
            if (z() > HOLE_TILE.z) await q.openDoor('porch door', 2902, 3468);
            await q.walk('to hole', [{ ...HOLE_TILE, tol: 0 }]);
        }
    }

    hold = await q.holdStop();
    if (!ballHeld) {
        // 4. The cheese on the mouse hole spawns the mouse; the magnet on the mouse unlocks the back door (3).
        if (FROM < 3) {
            const mouse = () => q.npc(/^mouse$/i);
            await q.step('cheese', () => q.useOnLoc(ITEM.cheese, HOLE), () => !!mouse(), 8, 4);
            await shut();
            await q.step('magnet', () => { const m = mouse(); return m ? q.useOnNpc(ITEM.magnet, m) : q.waitTicks(1); }, () => !q.has(ITEM.magnet), 8, 4);
            await shut();
            q.milestone(3);
            await hold.safePoint();
        }

        // 5. The back door, the fountain (shed key), the shed door with the key (spawns the experiment), by the garden
        // corridors round the witch's pen.
        inGarden = place() !== 'shed';
        if (place() === 'house') {
            // Out of view (x 2917 or more from the house) the witch needs 13 ticks or more to reach 2904.
            for (let w = 0; w < 8 && witch() && backTileWatched(wLast, wDir, q.T() - wSeen); w++) { waited++; await q.waitTicks(1); }
            await q.step('back door', () => q.opLoc(BACK, 1), () => z() <= 3465, 8, 4);
            await shut();
        }
        const atFountain = () => z() >= FOUNTAIN_TILE[1];
        if (FROM < 6 && place() === 'garden' && !q.has(ITEM.witchesShedkey)) {
            if (!atFountain()) await sneak('to fountain', join(line(2901, 3465, 2901, 3460), line(2901, 3460, 2933, 3460), line(2933, 3460, 2933, 3466), line(2933, 3466, 2912, 3466), [FOUNTAIN_TILE]));
            await q.step('fountain', () => q.opLoc(FOUNTAIN, 2), () => q.has(ITEM.witchesShedkey), 12, 4);
            await shut();
            q.milestone('shedkey');
            await hold.safePoint();
        }
        if (place() === 'garden') {
            const north = join([FOUNTAIN_TILE], line(2912, 3466, 2933, 3466), line(2933, 3466, 2933, 3463));
            if (atFountain()) await q.dash('fountain back', ...FOUNTAIN_TILE, 0, 20);
            if (north.some(([tx, tz]) => tx === x() && tz === z())) await sneak('to shed', north);
            // The way back from the shed, the other way round.
            else await sneak('to shed', join(line(2901, 3465, 2901, 3460), line(2901, 3460, 2933, 3460), line(2933, 3460, 2933, 3463)));
            await hold.safePoint();
        }
        const resumedInShed = place() === 'shed';
        if (FROM < 6 && wantPfm) await setPfm(true);
        if (!resumedInShed) {
            await q.step('shed door', () => (FROM < 6 ? q.useOnLoc(ITEM.witchesShedkey, SHED) : q.opLoc(SHED, 1)), () => x() >= SHED.x, 8, 4);
            await shut();
        }
        q.milestone('shed');

        // 6. The 4 forms: each death spawns the next, which attacks (witches_experiement.rs2:37-81).
        if (FROM < 6) {
            const experimentPfm = wantPfm ? q.protectPrayer(PFM) : null;
            const prayLevel = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
            const meleeOffence = demonOffencePrayers(prayLevel);
            const meleeXp = (): number => (q.st()?.skills ?? [])
                .filter((k: any) => k.name === 'Attack' || k.name === 'Strength' || k.name === 'Defence')
                .reduce((sum: number, k: any) => sum + (k.experience ?? 0), 0);
            let meleeHold: { release(): void } | undefined;
            try {
            const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
            const hasStaff = () => q.has(1387) || q.s.sdk.getEquipment().some((e: any) => e.id === 1387);
            const useMagic = (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 35 && hasStaff() && (q.has(562) || q.has(560) || q.has(565));
            if (useMagic && q.has(1387)) {
                const staff = q.inv().find((i: any) => i.id === 1387);
                if (staff) await q.s.bot.equipItem(staff);
            }
            const FORMS = [/^witches experiment$/i, /second form/i, /third form/i, /fourth form/i];
            const exp = (): any => { for (let i = FORMS.length - 1; i >= 0; i--) { const n = q.npc(FORMS[i]!); if (n) return n; } return undefined; };
            // The shed key on the door brought the experiment. A run resumed in the shed after its form went away has none.
            if (resumedInShed && !exp()) await q.step('experiment', takeBall, () => !!exp(), 8, 4);
            const retaliate = () => q.s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
            if (!useMagic) await retaliate();
            let killed = false;
            let lastTarget = -1;
            let lastCast = -99;
            let lastPrayerPot = -10;
            let lastFlick = q.T();
            let lastHitTick: number | undefined;
            let prevMeleeXp = meleeXp();
            const PRAY_POTS = [2434, 139, 141, 143];
            for (let t = 0; t < 600 && !killed; t++) {
                await q.guard('experiment');
                if (q.msgCount(/kill the shapeshifter once and for all/i) > 0) { killed = true; break; }
                const curMeleeXp = meleeXp();
                if (curMeleeXp > prevMeleeXp) { prevMeleeXp = curMeleeXp; lastHitTick = q.T(); }
                if (wantPfm) {
                    const pts = q.st()?.prayers?.prayerPoints ?? 0;
                    if (pts <= 6 && t - lastPrayerPot >= 4) {
                        const pot = PRAY_POTS.find(id => q.has(id));
                        if (pot) {
                            lastPrayerPot = t;
                            await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
                        }
                    }
                    if (!meleeHold && !q.prayerGuardOn() && (q.st()?.prayers?.prayerPoints ?? 0) > 0 && !pfmOn()) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                    }
                }
                if (q.dialogOpen()) {
                    const d: any = q.st()?.dialog;
                    if (d && !d.isWaiting && (d.options?.length ?? 0) <= 1) void q.s.sdk.sendClickDialog(0);
                }
                const n = exp();
                if (useMagic) {
                    if (n && !q.dialogOpen() && q.T() - lastCast >= 5) {
                        lastCast = q.T();
                        await q.s.direct({
                            type: 'spellOnNpc',
                            npcIndex: n.index,
                            spellComponent: componentId(resolveFireSpell(q.s.sdk.getSkill('Magic')?.level ?? 1, id => q.has(id))),
                            reason: 'SDK',
                        });
                    }
                } else {
                    const pts = q.st()?.prayers?.prayerPoints ?? 0;
                    const wantFlick = wantPfm && canUseMeleeProtectFlick(prayLevel, meleeOffence, pts);
                    let toggled = false;
                    if (wantFlick && (n || meleeHold)) {
                        if (!meleeHold) {
                            meleeHold = holdSessionPrayer(q.s.sdk);
                            lastFlick = q.T() - 3;
                        }
                        const active = q.st()?.prayers?.activePrayers;
                        const activeOffence = meleeOffence.filter(idx => !!active?.[idx]);
                        const due = !q.dialogOpen() && meleeFlickDue(q.T() - lastFlick, lastHitTick, q.T());
                        const ops = meleeProtectPrayerOps({
                            protectOn: !!active?.[PFM],
                            activeOffence,
                            offence: meleeOffence,
                            points: pts,
                            needFlick: due,
                        });
                        if (ops.toggles.length > 0 && (!q.dialogOpen() || !active?.[PFM])) {
                            for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                            toggled = true;
                            if (ops.flicked) lastFlick = q.T();
                        }
                    } else if (meleeHold && !wantFlick) {
                        const active = q.st()?.prayers?.activePrayers;
                        if (!q.dialogOpen()) {
                            for (const idx of meleeOffence) {
                                if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                            }
                        }
                        meleeHold.release();
                        meleeHold = undefined;
                    }
                    if (n && ballShouldAttack(q.dialogOpen(), toggled, q.engaged(n), n.index !== lastTarget, t % 6 === 0)) {
                        await attack(n);
                        lastTarget = n.index;
                    }
                }
                await q.waitTicks(1);
            }
            if (!useMagic) await retaliate();
            if (!killed) await q.fail('experiment not killed');
            q.milestone(6);
            if (wantPfm) await setPfm(false);
        } finally {
            if (meleeHold) {
                const active = q.st()?.prayers?.activePrayers;
                for (const idx of meleeOffence) {
                    if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                }
                meleeHold.release();
                meleeHold = undefined;
            }
            experimentPfm?.release();
        }
        }

        // 7. The ball, out of the shed, back through the house, the boy (7).
        await q.step('ball', takeBall, () => q.has(ITEM.ball), 12, 4);
        q.milestone('ball');
    }
    if (place() === 'shed') await q.step('shed out', () => q.opLoc(SHED, 1), () => x() < SHED.x, 8, 4);
    if (place() === 'garden') {
        inGarden = true;
        await sneak('from shed', join(line(2933, 3463, 2933, 3460), line(2933, 3460, 2901, 3460), line(2901, 3460, 2901, 3465)));
        await q.step('back door in', () => q.opLoc(BACK, 1), () => z() >= 3466, 8, 4);
        inGarden = false;
        await hold.safePoint();
    }
    hold.release();
    if (place() === 'house') {
        if (z() <= HOLE_TILE.z) await q.openDoor('porch door 2', 2902, 3468);
        await q.walk('to front door out', [{ x: 2901, z: 3473, tol: 0 }]);
        await q.step('front door out', () => q.opLoc(FRONT, 1), () => x() <= 2900, 8, 4);
    }
    await q.talk('boy 2', boy, [], () => questDone, BOY, 40, true);
    await shut();
    q.milestone(7);
    await q.end(questDone, `qp=4 caught=${caught} witchWait=${waited} pfm=${wantPfm}`);
} catch (e) {
    await q.fail(String(e));
} finally {
    off?.(); offCatch?.(); offWitch?.();
    handoff.QUEST_SCRIPT_ID = prevQuestId;
}
}
if (import.meta.main || !!(globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) await runQuestBall();
