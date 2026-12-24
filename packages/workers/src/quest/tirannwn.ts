// The way into Tirannwn: the Underground Pass from West Ardougne and the fixed legs through the elf forest. The Regicide
// quest (scripts/generated/quest-regicide.ts) and the elf tasks of the Slayer worker use it.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { type FoodPolicy, selectQuestFood } from '../../../core/src/sustain';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { BRIDGE_SHOT_TICKS } from './upass-bow';
import { crossSpikeGrid, passGrid } from './upass-grid';
import { inRatPit, LEDGE_ATTEMPTS, LEDGE_STAND } from './upass-ledge';
import { crossPassTraps } from './upass-traps';

const ITEM = { arrow: 884, bow: 841, unlit: 2532, lit: 2533, tinderbox: 590, rope: 954, spade: 952 };
/** What one crossing takes besides a bow: the arrow and the rope stay behind. */
export const PASS_KIT: readonly number[] = [ITEM.arrow, ITEM.tinderbox, ITEM.rope, ITEM.spade];
/** The elf forest, from the temple exit (2312,3216) to the west coast. */
export const inTirannwn = (p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean =>
    !!p && p.level === 0 && p.worldX >= 2170 && p.worldX <= 2320 && p.worldZ >= 3100 && p.worldZ <= 3300;
const ENTRANCE = { id: 3213, x: 2433, z: 3313 };            // upass_caveentrance2
const ROPE = { id: 3340, x: 2443, z: 9718 };
const KOFTIK = { x: 2450, z: 9722 };                        // caveguide2 by the bridge, 3 tiles from the shot tile
const DAMP_CLOTH = 1485;
const SWING = { id: 2276, x: 2460, z: 9699 };
const LEVER = { id: 3337, x: 2466, z: 9672 };
const HOLDS = { id: 3365, x: 2395, z: 9559 };
const VOYAGE_WELL = { id: 4004, x: 2008, z: 4711 };         // level 1 -> 2343,9622 level 0 (quest_regicide.rs2:10-17)
const TEMPLE_EXIT = { id: 4007, x: 2312, z: 9623 };         // -> 2312,3216 (quest_regicide.rs2:28-29)

type Loc = { id: number; x: number; z: number; name?: string; distance?: number; optionsWithIndex?: { text: string; opIndex: number }[] };
type Point = { x: number; z: number; tol: number };
type PackItem = { id: number; count: number; slot: number; optionsWithIndex?: { text: string; opIndex: number }[] };

/** The part of a quest runner (quest-lib.ts openQuest) that the crossing uses. sessionPassRunner makes one from a session. */
export interface PassRunner {
    s: Pick<Session, 'tick' | 'direct' | 'sdk'>;
    food: readonly number[];
    T(): number;
    st(): any;
    pos(): { worldX: number; worldZ: number } | undefined;
    lvl(): number;
    xp(skill: string): number;
    inv(): PackItem[];
    has(id: number): boolean;
    cnt(id: number): number;
    guard(label: string): Promise<void>;
    fail(message: string): Promise<never>;
    waitTicks(ticks: number): Promise<unknown>;
    waitUntil(done: () => boolean, ticks: number): Promise<unknown>;
    walk(label: string, points: Point[]): Promise<void>;
    step(label: string, send: () => unknown, ok: () => boolean, ticks?: number, tries?: number): Promise<void>;
    findLoc(pred: (l: Loc & { distance: number; name: string }) => boolean): Loc | undefined;
    locAt(x: number, z: number): Loc | undefined;
    opLoc(l: Loc, op?: number): unknown;
    opIndex(l: Loc, re: RegExp): number;
    useOnLoc(item: number, l: Loc): unknown;
    useOnItem(a: number, b: number): unknown;
    talk(label: string, npc: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, maxTicks?: number): Promise<void>;
    milestone(m: string): void;
}

const pace = (q: PassRunner) => {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    return { x, z, at: (tx: number, tz: number) => x() === tx && z() === tz };
};

export interface LegHooks { beforeWalk?: () => Promise<void>; interrupted?: () => boolean; retried?: () => void; walked?: (ticks: number) => void }

/** The walks and the legs (LEG) of the elf forest. The hooks let a quest answer the pages of an ambush on the way. */
export function tirannwnWalker(q: PassRunner, hooks: LegHooks = {}) {
    const { x, z, at } = pace(q);
    const goTo = async (label: string, tx: number, tz: number, running = true, tol = 0) => {
        const nearTarget = () => tol === 0 ? at(tx, tz) : Math.max(Math.abs(x() - tx), Math.abs(z() - tz)) <= tol;
        const rejected = () => (q.st() as any)?.opFeedback?.opRejectedCount ?? 0;
        for (let k = 0; k < 5 && !nearTarget(); k++) {
            await q.guard(label);
            await hooks.beforeWalk?.();
            // Isafdar crossings (e.g. pit jump J:2267,3204>2267,3201) can still be in server p_delay
            // when goTo starts; wait for !player.delayed so MoveClick is never refused.
            if ((q.st() as any)?.player?.delayed) await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 5);
            if (k > 0) hooks.retried?.();
            const r0 = rejected();
            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running, reason: 'SDK' });
            let still = 0, p0 = '';
            for (let w = 0; w < 30 && !nearTarget() && still < 2; w++) {
                await q.waitTicks(1);
                if (hooks.interrupted?.() || rejected() > r0) break;
                const p = `${x()},${z()}`; still = p === p0 ? still + 1 : 0; p0 = p;
            }
        }
        if (!nearTarget()) await q.fail(`walk ${label} to ${tx},${tz}`);
    };
    const tw = async (label: string, leg: string) => {
        const t1 = q.T();
        const toks = leg.split(' ');
        for (let i = 0; i < toks.length; i++) {
            const tok = toks[i]!;
            const m = tok.match(/^([CLJPW]):(\d+),(\d+):(\d+),(\d+)>(\d+),(\d+)$/);
            if (!m) {
                const [tx, tz] = tok.split(',').map(Number);
                const nextIsWalk = i + 1 < toks.length && !/^[CLJPW]:/.test(toks[i + 1]!);
                await goTo(label, tx!, tz!, true, nextIsWalk ? 1 : 0);
                continue;
            }
            const [k, lx, lz, fx, fz, dx, dz] = [m[1]!, ...m.slice(2).map(Number)] as [string, number, number, number, number, number, number];
            await goTo(label, fx, fz);
            // Step over W at any HP. Walking into it guarantees both hits and poison.
            let sent: number | undefined;
            await q.step(`${label} ${tok}`, async () => {
                await hooks.beforeWalk?.();
                if (at(dx, dz)) return;
                const l = q.findLoc(o => o.x === lx && o.z === lz && (LOC_IDS[k] ?? []).includes(o.id)) ?? { id: k === 'L' ? logId(lx) : LOC_IDS[k]![0]!, x: lx, z: lz };
                sent = q.T();
                return q.opLoc(l, 1);
            // The woodspring trap rolls stat_random(agility, 30, 155) on 256 (quest_regicide.rs2:32): 46 in 100 at
            // Agility 69 and 60 in 100 at 99, so four tries fail 1 run in 12. A failed try leaves the bot on its tile.
            }, () => at(dx, dz), k === 'P' ? 5 : 14, k === 'P' ? 12 : 4);
            if (i + 1 < toks.length) {
                const remaining = crossingRecoveryTicks(k, sent, q.T());
                if (remaining) await q.waitTicks(remaining);
            }
        }
        hooks.walked?.(q.T() - t1);
    };
    return { goTo, leg: tw };
}

// Tirannwn legs: "x,z" walk (every shortest path off trap tiles), "K:loc:from>to" a loc op:
// C cross_over (Agility 56, %regicide_quest >= 8, quest_regicide.rs2:388-477), L log balance (:341-386), J pit jump
// (:237-281), P woodspring pass (:31-77), W step over the tripwire (:136-226).
export const LEG = {
    // From the temple exit to the elf camp with no pit and no woodspring. Regicide complete.
    E_ELVES: '2288,3209 2279,3222 C:2278,3223:2279,3222>2279,3225 C:2278,3226:2279,3225>2279,3228 C:2278,3229:2279,3228>2279,3231 2264,3250 L:2263,3250:2264,3250>2258,3250 2239,3249 C:2237,3248:2239,3249>2236,3249 C:2234,3248:2236,3249>2233,3249 C:2231,3248:2233,3249>2230,3249 2210,3250 2205,3251',
    E_IDRIS: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2266,3198',
    IDRIS_I: '2257,3186 2243,3182 2238,3181 P:2235,3181:2238,3181>2234,3181 2221,3184 2211,3198 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    I_T: '2196,3246 2196,3237 L:2197,3237:2196,3237>2202,3237 2203,3223 2208,3209 2209,3205 J:2209,3204:2209,3205>2209,3201 2219,3187 2231,3178 2239,3164 2253,3152 2257,3150',
    T_I: '2243,3160 2233,3174 2221,3183 2212,3197 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    T_FP: '2243,3150 2241,3151',
    FP_T: '2255,3151 2257,3150',
    T_TAR: '2257,3136 2263,3128',
    TAR_G: '2254,3142 2241,3148 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149',
    G_CAMP: '2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
    CAMP_I: '2199,3178 2212,3174 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    E_CAMP: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2260,3187 2246,3183 2238,3181 P:2235,3181:2238,3181>2234,3181 2237,3167 2240,3153 2240,3150 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149 2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
    CAT_I: '2194,3185 2208,3179 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
};
const LOC_IDS: Record<string, number[]> = { C: [3937, 3938, 3939, 3998, 3999], L: [3931, 3932, 3933], J: [3925], P: [3922], W: [3921] };
// The map holds the logs on level 1, so the loc list of the client does not show them (maps/m34_50.jm2, m35_50.jm2).
const logId = (x: number): number => (x < 2240 ? 3931 : x < 2280 ? 3932 : 3933);

// quest_regicide.rs2 uses p_delay(3) for cross-over and agility_exactmove
// with delay 1 for pit jumps. Input precedes script resumption by one tick.
// The six-tile log also has a mid-crossing pause.
export function crossingRecoveryTicks(kind: string, sent: number | undefined, now: number): number {
    if (sent === undefined) return 0;
    const duration = kind === 'C' ? 5 : kind === 'J' ? 3 : kind === 'L' ? 8 : kind === 'P' ? 6 : kind === 'W' ? 9 : 0;
    const remaining = Math.max(0, sent + duration - now);
    return kind === 'L' || kind === 'P' ? Math.min(1, remaining) : remaining;
}

/** The crossing number of a spike grid, kept between two crossings. */
export interface GridMemory { read(): number[] | null; save(path: number[]): void }
export function gridMemory(s: Parameters<typeof passGrid>[0]): GridMemory {
    const file = passGrid(s);
    let path = file?.read() ?? null;
    return { read: () => path, save: p => { path = [...p]; file?.save(p); } };
}

// The Underground Pass from West Ardougne to Tirannwn (quest-upass.ts route; the obstacles stay as they are after
// the quest: a lit arrow for the bridge rope, a rope for the swing, the spike grid by trial, the orbs' well, the
// cells, the unicorn's door at 2375,9611 straight to the paladins (quest_upass.rs2:318-327), the skull door with
// the badges in the well (:340-405), then Iban's temple door).
export async function crossUndergroundPass(q: PassRunner, n: number, opts: {
    grid: GridMemory;
    /** Wields the fight weapon again after the bow. */
    arm: (n: number) => Promise<void>;
    bow?: number;
    reserved?: FoodPolicy['reserved'];
}): Promise<void> {
    const { x, z, at } = pace(q);
    const equipped = (id: number) => q.s.sdk.getEquipment().some(e => e.id === id);
    const wield = async (label: string, id: number) => {
        if (equipped(id)) return;
        const item = () => q.inv().find(i => i.id === id);
        const op = item()?.optionsWithIndex?.find(o => /wield|wear/i.test(o.text))?.opIndex ?? 2;
        await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: item()!.slot, optionIndex: op, reason: 'SDK' }), () => equipped(id), 4, 3);
    };
    const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
    const slide = async (label: string, lx: number, lz: number) => {
        const t0 = q.s.tick();
        await q.step(label, () => q.opLoc(q.locAt(lx, lz) ?? { id: 3309, x: lx, z: lz }, 1), () => msgSince(/step down the other side/i, t0), 20, 4);
        await q.waitTicks(3);
    };
    const cross = async (label: string, lx: number, lz: number, id: number, op: RegExp, done: () => boolean, ticks = 15) => {
        await q.step(label, () => { const l = q.locAt(lx, lz) ?? q.findLoc(k => k.id === id && Math.abs(k.x - lx) <= 1 && Math.abs(k.z - lz) <= 1) ?? { id, x: lx, z: lz }; return q.opLoc(l, q.opIndex(l, op)); }, done, ticks, 4);
    };
    const bridge = async (label: string, lx: number, lz: number, ax: number, az: number) => {
        await q.walk(`${label} approach`, [{ x: ax, z: az, tol: 0 }]);
        const t0 = q.s.tick();
        await cross(label, lx, lz, 3255, /cross/i, () => msgSince(/manage to cross safely/i, t0), 25);
    };

    await q.walk(`to city doors ${n}`, [{ x: 2559, z: 3300, tol: 1 }]);
    await q.step(`city doors ${n}`, () => { const d = q.findLoc(l => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() <= 2556, 12, 4);
    await q.walk(`to entrance ${n}`, [{ x: 2435, z: 3313, tol: 2 }]);
    await q.step(`cave ${n}`, () => q.opLoc(q.locAt(ENTRANCE.x, ENTRANCE.z) ?? ENTRANCE, 1), () => z() > 9000, 15, 4);
    await slide(`slide 1.${n}`, 2478, 9721);
    await slide(`slide 2.${n}`, 2467, 9723);
    await slide(`slide 3.${n}`, 2460, 9720);
    // With no carried unlit arrow: Koftik by the bridge gives a damp cloth after Underground Pass (koftik.rs2
    // caveguide2, the default case) and the cloth on an iron arrow makes it (upass_bridge.rs2 make_clotharrow).
    // Free the slot for Koftik's cloth before spending a meal to make room.
    await wield(`bow ${n}`, opts.bow ?? ITEM.bow);
    // The shot uses up the arrow and misses by the Ranged level (upass_bridge.rs2 stat_random(ranged, 160, 300)): a miss
    // needs a new cloth and a new arrow.
    for (let shot = 1; x() > 2442; shot++) {
        if (!q.has(ITEM.unlit)) {
            if (!q.has(ITEM.arrow)) await q.fail(`no iron arrow for the bridge ${n}`);
            if (!q.has(DAMP_CLOTH)) await q.talk(`koftik ${n}`, /^koftik$/i, [], () => q.has(DAMP_CLOTH), KOFTIK, 40);
            // With more than one arrow held the unlit arrow needs a free slot (upass_bridge.rs2 make_clotharrow:14):
            // eat one meal, or at full HP drop one.
            if (q.inv().length >= 28 && q.cnt(ITEM.arrow) > 1) {
                const meal = selectQuestFood(q.st(), { food: [...q.food], eatAt: 999, reserved: opts.reserved });
                const before = q.inv().length;
                if (meal) await q.s.direct({ type: 'useInventoryItem', slot: meal.item.slot, optionIndex: meal.opIndex, reason: 'SDK' });
                else {
                    const it = q.inv().find(e => q.food.includes(e.id) && !opts.reserved?.[e.id]);
                    if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                }
                await q.waitUntil(() => q.inv().length < before, 4);
            }
            await q.step(`cloth arrow ${n}`, () => q.useOnItem(ITEM.arrow, DAMP_CLOTH), () => q.has(ITEM.unlit), 4, 3);
        }
        await q.step(`light arrow ${n}`, () => q.useOnItem(ITEM.tinderbox, ITEM.unlit), () => q.has(ITEM.lit), 4, 3);
        await wield(`lit arrow ${n}`, ITEM.lit);
        await q.walk(`to shot ${n}`, [{ x: 2447, z: 9722, tol: 0 }]);
        const t0 = q.s.tick();
        const missed = () => !equipped(ITEM.lit) && msgSince(/just misses the rope/i, t0);
        await q.step(`shoot rope ${n}`, () => q.opLoc(q.locAt(ROPE.x, ROPE.z) ?? ROPE, 1), () => x() <= 2442 || missed(), BRIDGE_SHOT_TICKS, 3);
        if (x() > 2442) console.log(`PASS_SHOT missed ${shot}`);
    }
    await opts.arm(n);
    q.milestone(`bridge${n}`);
    await q.walk(`to swing ${n}`, [{ x: 2462, z: 9699, tol: 1 }]);
    await q.step(`swing ${n}`, () => q.useOnLoc(ITEM.rope, q.locAt(SWING.x, SWING.z) ?? SWING), () => x() >= 2465, 15, 3);
    await slide(`slide 4.${n}`, 2491, 9691);
    await slide(`slide 5.${n}`, 2482, 9679);
    // The spike grid (upass_grid.rs2:62-106): the path is kept in %ibanmulti bits 22-31 from the Underground Pass
    // run. Replay the observed crossing, or search by trial when there is no usable record.
    const climbOut = async () => {
        await q.waitTicks(2);
        await q.step('hand holds', () => q.opLoc(q.findLoc(l => l.id === HOLDS.id) ?? HOLDS, 1), () => z() > 9600, 10, 4);
        await q.waitTicks(1);
    };
    opts.grid.save(await crossSpikeGrid(q, climbOut, opts.grid.read()));
    await q.step(`lever ${n}`, () => q.opLoc(q.locAt(LEVER.x, LEVER.z) ?? LEVER, 1), () => at(2464, 9677), 15, 3);
    q.milestone(`grid${n}`);
    await q.waitTicks(1);
    // The well takes the bot down while all 4 orb bits are set (quest_upass.rs2:119-131).
    await crossPassTraps(q.walk, 'west');
    await q.step(`well ${n}`, () => q.opLoc(q.findLoc(l => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);
    // A failed Agility roll on the ledge drops the bot into the rat pit (upass_obstacles.rs2:272-280), which joins the
    // corridor outside the cell: the bot picks the lock and digs the mud again (packages/workers/src/quest/upass-ledge.ts).
    for (let attempt = 1; ; attempt++) {
        await q.walk(`to cell ${n}`, [{ x: 2393, z: 9656, tol: 0 }]);
        await cross(`cell lock ${n}`, 2393, 9655, 3266, /pick|open/i, () => z() <= 9654);
        await q.step(`mud ${n}`, () => q.useOnLoc(ITEM.spade, q.findLoc(l => l.id === 3216) ?? { id: 3216, x: 2393, z: 9650 }), () => z() <= 9647, 12, 3);
        await q.walk(`to ledge ${n}`, [{ x: LEDGE_STAND.x, z: LEDGE_STAND.z, tol: 0 }]);
        await cross(`ledge ${n}`, 2374, 9644, 3238, /.*/, () => z() <= 9639 || inRatPit(x(), z()), 20);
        if (!inRatPit(x(), z())) break;
        console.log(`LEDGE fell attempt ${attempt}`);
        if (attempt >= LEDGE_ATTEMPTS) await q.fail(`ledge rat pit ${n}`);
    }
    await q.walk(`to cage door 1.${n}`, [{ x: 2379, z: 9619, tol: 0 }]);
    const firstLock = q.xp('Thieving');
    await cross(`cage door 1.${n}`, 2380, 9619, 3268, /pick|open/i, () => x() >= 2381);
    await q.waitUntil(() => q.xp('Thieving') > firstLock, 2);
    await q.walk(`to cage door 2.${n}`, [{ x: 2403, z: 9620, tol: 0 }]);
    const secondLock = q.xp('Thieving');
    await cross(`cage door 2.${n}`, 2404, 9620, 3268, /pick|open/i, () => x() >= 2404);
    await q.waitUntil(() => q.xp('Thieving') > secondLock, 2);
    await q.walk(`to pipe ${n}`, [{ x: 2419, z: 9605, tol: 0 }]);
    const pipeXp = q.xp('Agility');
    await cross(`pipe ${n}`, 2417, 9605, 3237, /.*/, () => x() <= 2413, 25);
    // upass_pipe6 awards Agility after the last squeeze and its trailing delay.
    await q.waitUntil(() => q.xp('Agility') > pipeXp, 6);
    // The pipe ends at 2390,9605 by the unicorn's cage; its door (upass_unicorn_doorl 2375,9611, angle south) puts
    // the bot at 2371,9666 once the unicorn is dead (quest_upass.rs2:318-327).
    await q.walk(`to unicorn door ${n}`, [{ x: 2375, z: 9610, tol: 1 }]);
    await cross(`unicorn door ${n}`, 2375, 9611, 3219, /.*/, () => z() > 9660, 12);
    q.milestone(`area2.${n}`);
    await q.walk(`to skull door ${n}`, [{ x: 2370, z: 9718, tol: 1 }]);
    await cross(`skull door ${n}`, 2368, 9717, 3220, /open/i, () => q.lvl() === 1, 15);
    // Main cavern (2173,4725 level 1): the bridge east at 2121,4686, two bridges south, Iban's temple door.
    await q.walk(`to bridge north ${n}`, [{ x: 2120, z: 4686, tol: 0 }]);
    await bridge(`bridge north ${n}`, 2121, 4686, 2120, 4686);
    await bridge(`bridge temple 1.${n}`, 2162, 4663, 2162, 4666);
    await bridge(`bridge temple 2.${n}`, 2161, 4654, 2161, 4657);
    await q.walk(`to temple door ${n}`, [{ x: 2145, z: 4647, tol: 1 }]);
    await cross(`temple door ${n}`, 2143, 4647, 3334, /open/i, () => x() < 2100, 12);
    q.milestone(`temple${n}`);
    await q.step(`voyage well ${n}`, () => q.opLoc(q.findLoc(l => l.id === VOYAGE_WELL.id) ?? VOYAGE_WELL, 1), () => z() > 9000, 15, 4);
    await q.step(`temple exit ${n}`, () => q.opLoc(q.findLoc(l => l.id === TEMPLE_EXIT.id) ?? TEMPLE_EXIT, 1), () => z() < 4000, 20, 4);
    q.milestone(`tirannwn${n}`);
}

/** A PassRunner on the session of a worker. The eater of the session feeds the crossing, and `stop` ends it with an error. */
export async function sessionPassRunner(s: Session, stop: () => boolean, food: readonly number[]): Promise<PassRunner> {
    const walker = await sessionWalker(s);
    const st = () => s.sdk.getState() as any;
    const pack = () => s.sdk.getInventory() as PackItem[];
    const fail = (message: string): Promise<never> => Promise.reject(Error('Underground Pass: ' + message));
    const guard = async (label: string) => { if (stop()) await fail('stopped during ' + label); };
    const rejected = () => st()?.opFeedback?.opRejectedCount ?? 0;
    const findLoc = (pred: (l: any) => boolean): Loc | undefined =>
        (st()?.nearbyLocs ?? []).filter(pred).sort((a: any, b: any) => a.distance - b.distance)[0];
    const from = s.tick();
    const q: PassRunner = {
        s, food, st, fail, guard, findLoc,
        T: () => s.tick(),
        pos: () => s.sdk.getState()?.player ?? undefined,
        lvl: () => s.sdk.getState()?.player?.level ?? 0,
        xp: skill => s.sdk.getSkill(skill)?.experience ?? 0,
        inv: pack,
        has: id => countById(pack(), id) > 0,
        cnt: id => countById(pack(), id),
        waitTicks: ticks => waitTicks(s, ticks),
        waitUntil: (done, ticks) => waitUntil(s, () => done() || stop(), { timeoutTicks: ticks }),
        locAt: (x, z) => findLoc(l => l.x === x && l.z === z),
        opIndex: (l, re) => l.optionsWithIndex?.find(o => re.test(o.text))?.opIndex ?? 1,
        opLoc: (l, op = 1) => s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' }),
        useOnLoc: (item, l) => s.direct({ type: 'useItemOnLoc', itemSlot: pack().find(i => i.id === item)!.slot, x: l.x, z: l.z, locId: l.id, reason: 'SDK' }),
        useOnItem: (a, b) => s.direct({ type: 'useItemOnItem', sourceSlot: pack().find(i => i.id === a)!.slot, targetSlot: pack().find(i => i.id === b)!.slot, reason: 'SDK' }),
        async walk(label, points) {
            await guard(label);
            const ac = new AbortController();
            const off = s.onTick(() => { if (stop()) ac.abort(); });
            try {
                for (let i = 0; i < 3; i++) {
                    const r = await walkPath(walker, points, { signal: ac.signal, maxTicks: 220 });
                    await guard(label);
                    if (r.ok) return;
                    if (i === 2) await fail(`walk ${label}: ${r.detail ?? ''}`);
                    await waitTicks(s, 2);
                }
            } finally { off(); }
        },
        // The engine refuses a click inside a script delay and only opRejectedCount shows it, so a refused click goes again after 2 ticks.
        async step(label, send, ok, ticks = 20, tries = 3) {
            for (let i = 0; i < tries; i++) {
                const end = s.tick() + ticks;
                for (let sends = 0; sends < 5 && s.tick() < end; sends++) {
                    await guard(label);
                    if (ok()) return;
                    const r0 = rejected();
                    await send();
                    await waitUntil(s, () => ok() || stop() || (sends < 4 && rejected() > r0), { timeoutTicks: Math.max(1, end - s.tick()) });
                    if (!ok() && rejected() > r0) await waitUntil(s, () => ok() || stop(), { timeoutTicks: 2 });
                }
                await guard(label);
                if (ok()) return;
                if (s.sdk.getDialog()?.isOpen) await s.sdk.sendClickDialog(0);
            }
            await fail(label);
        },
        async talk(label, npc, _pats, ok, home, maxTicks = 40) {
            const find = () => s.sdk.getState()?.nearbyNpcs.find(n => npc.test(n.name));
            if (!find()) await q.walk(label, [{ ...home, tol: 5 }]);
            for (let i = 0; i < 4 && !ok(); i++) {
                await guard(label);
                const n = find();
                if (n) await s.sdk.sendInteractNpc(n.index, n.optionsWithIndex.find(o => /talk/i.test(o.text))?.opIndex ?? 1);
                await waitUntil(s, () => ok() || stop() || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 12 });
                for (let t = 0; t < maxTicks && s.sdk.getDialog()?.isOpen; t++) {
                    await guard(label);
                    if (!s.sdk.getDialog()?.isWaiting) await s.sdk.sendClickDialog(0);
                    await waitTicks(s, 1);
                }
            }
            if (!ok()) await fail(label);
        },
        milestone: m => console.log(`PASS ${m} tick=${s.tick() - from} hp=${s.sdk.getState()?.player?.hp ?? 0}`),
    };
    return q;
}
