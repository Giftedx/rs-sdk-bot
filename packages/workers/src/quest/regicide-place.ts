// Where a Regicide run goes on after a stop. The journal stage, the tile and the items name the part of
// scripts/generated/quest-regicide.ts, and the tile names the rest of a leg through Tirannwn.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/quest_regicide/scripts/*.rs2.
import { passStep, passTakes, type PassStep } from './upass-resume';

type Tile = { readonly x: number; readonly z: number; readonly level: number };
type Box = readonly [x0: number, x1: number, z0: number, z1: number];
const inBox = (t: Tile, [x0, x1, z0, z1]: Box): boolean => t.level === 0 && t.x >= x0 && t.x <= x1 && t.z >= z0 && t.z <= z1;

export const REGICIDE_ITEM = {
    summons: 3206, message: 3207, pendant: 3208, sulphur: 3209, limestone: 3211, quicklime: 3213, limeDust: 3214, sulphurDust: 3215,
    barrel: 3216, lid: 3218, fused: 3219, tar: 3220, naphtha: 3221, mixQ: 3223, cloth: 3224, rawRabbit: 3226, rabbit: 3228, pestle: 233,
    pot: 1931, wool: 1759, bow: 841, unlit: 2532, lit: 2533, arrow: 884, tinderbox: 590, rope: 954, spade: 952, law: 563, coal: 453,
} as const;
/** The coal that one filling of the still burns (quest-regicide.ts COAL_PLAN). */
export const STILL_COAL = 7;
// One Falador and two Ardougne teleports. The last one leaves Tirannwn, which has no other way back.
const TELEPORT_LAWS = 5;
const I = REGICIDE_ITEM;

// The walk areas that the crossings of Tirannwn divide. They join as a tree, so a leg enters each area once. A box holds
// the tiles of one area and no tile of another (a flood fill of the static server maps with the step rule of
// packages/core/src/reach.ts canStepLocal).
const TIRANNWN = {
    exit: [[2266, 2317, 3204, 3228], [2264, 2266, 3203, 3208], [2268, 2317, 3203, 3228]],
    idris: [[2237, 2263, 3173, 3273], [2231, 2277, 3217, 3273], [2227, 2277, 3185, 3202], [2227, 2263, 3185, 3244], [2227, 2277, 3250, 3273],
        [2237, 2265, 3173, 3204], [2227, 2268, 3207, 3244], [2267, 2267, 3173, 3203]],
    tracker: [[2239, 2283, 3114, 3172], [2210, 2233, 3180, 3203], [2229, 2238, 3151, 3180], [2203, 2233, 3186, 3203], [2224, 2233, 3171, 3203],
        [2235, 2283, 3133, 3147], [2229, 2236, 3151, 3194], [2257, 2283, 3114, 3175]],
    'log east': [[2181, 2226, 3204, 3232], [2212, 2225, 3204, 3244], [2198, 2208, 3204, 3239]],
    iorwerth: [[2164, 2226, 3245, 3285], [2164, 2201, 3233, 3285], [2203, 2214, 3238, 3285], [2224, 2230, 3233, 3269], [2164, 2216, 3244, 3285]],
    'gap 1': [[2237, 2237, 3148, 3150]],
    'gap 2': [[2234, 2234, 3148, 3150]],
    'old camp': [[2205, 2233, 3116, 3153], [2205, 2237, 3116, 3141], [2222, 2233, 3116, 3159], [2205, 2219, 3116, 3154], [2205, 2238, 3116, 3135]],
    wire: [[2212, 2221, 3155, 3160], [2216, 2221, 3154, 3160]],
    'gap 3': [[2216, 2218, 3163, 3163]],
    'gap 4': [[2216, 2218, 3166, 3166]],
    catapult: [[2173, 2210, 3169, 3192], [2173, 2224, 3169, 3179], [2173, 2205, 3169, 3196], [2219, 2227, 3166, 3174]],
    'tyras camp': [[2187, 2189, 3168, 3168]],
} as const satisfies Record<string, readonly Box[]>;
export type TirannwnArea = keyof typeof TIRANNWN;
const AREAS = Object.entries(TIRANNWN) as [TirannwnArea, readonly Box[]][];

// The two pits under the jumps of the legs (quest_regicide.rs2 regicide_pitfall_falldown). The hand hold of the tile puts
// the bot out on one side of the pit (regicide_trap_hand_holds).
const PITS: readonly (readonly [x: number, z: number, top: Tile])[] = [
    [2354, 9656, { x: 2267, z: 3201, level: 0 }], [2354, 9657, { x: 2267, z: 3205, level: 0 }],
    [2313, 9656, { x: 2209, z: 3201, level: 0 }], [2313, 9657, { x: 2209, z: 3205, level: 0 }],
];
/** The tile where the hand hold of a Tirannwn pit puts the bot, or undefined outside the pits. */
export const pitTop = (t: Tile): Tile | undefined => PITS.find(([x, z]) => t.level === 0 && t.z === z && (t.x === x || t.x === x + 1))?.[2];

/** The walk area of Tirannwn that holds the tile. A tile in a pit counts for the area above its hand hold. */
export function tirannwnArea(t: Tile): TirannwnArea | undefined {
    const at = pitTop(t) ?? t;
    return AREAS.find(([, boxes]) => boxes.some(b => inBox(at, b)))?.[0];
}

type Point = { x: number; z: number };
const cheb = (a: Point, b: Point) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const point = (x: string, z: string): Point => ({ x: Number(x), z: Number(z) });
// A run whose tile lies this far beside the first line of a leg has not started the leg.
const LEG_WIDTH = 2;

/**
 * The part of a Tirannwn leg that is left from the tile `t`: the leg enters each walk area once, and in the area of the
 * tile the walk goes on at the next waypoint, so it keeps to the line that the planner laid off the trap tiles. '' past
 * the last crossing of a leg that ends there, undefined when the leg does not pass the area. A leg is a list of "x,z" waypoints and "K:loc:from>to"
 * crossings (quest-regicide.ts LEG).
 */
export function legFrom(leg: string, t: Tile): string | undefined {
    const area = tirannwnArea(t), toks = leg.split(' ');
    if (!area) return undefined;
    let line: { p: Point; tok: number }[] = [], entered = false;
    const rest = (): string | undefined => {
        if (!line.length || tirannwnArea({ ...line[0]!.p, level: 0 }) !== area) return undefined;
        let next = entered ? line[1]?.tok ?? toks.length : line[0]!.tok, least = entered ? Infinity : LEG_WIDTH;
        for (let i = 0; i + 1 < line.length; i++) {
            const a = line[i]!.p, b = line[i + 1]!.p, off = cheb(a, t) + cheb(t, b) - cheb(a, b);
            if (off <= least) { least = off; next = line[i + 1]!.tok; }
        }
        return toks.slice(next).join(' ');
    };
    for (const [i, tok] of toks.entries()) {
        const m = tok.match(/^[CLJPW]:\d+,\d+:(\d+),(\d+)>(\d+),(\d+)$/);
        if (!m) { const [x, z] = tok.split(','); line.push({ p: point(x!, z!), tok: i }); continue; }
        line.push({ p: point(m[1]!, m[2]!), tok: i });
        const left = rest();
        if (left !== undefined) return left;
        line = [{ p: point(m[3]!, m[4]!), tok: i }];
        entered = true;
    }
    return rest();
}

// The areas where a stage of the first visit can go on: the legs that the stage still has to walk pass them.
const WEST: readonly TirannwnArea[] = ['tracker', 'log east', 'iorwerth'];
const CAMPS: readonly TirannwnArea[] = ['old camp', 'wire', 'gap 3', 'gap 4', 'catapult'];
const FIRST_VISIT: Readonly<Record<number, readonly TirannwnArea[]>> = {
    2: ['exit', 'idris'], 3: ['exit', 'idris', ...WEST], 4: WEST, 5: WEST, 6: ['tracker'], 7: ['tracker'],
    8: ['tracker', 'gap 1', 'gap 2', ...CAMPS], 9: CAMPS, 10: [...CAMPS, 'tyras camp', 'gap 1', 'gap 2', ...WEST],
};
const SECOND_VISIT: readonly TirannwnArea[] = ['exit', 'idris', 'tracker', 'gap 1', 'gap 2', ...CAMPS];

// Ardougne from the south bank and the castle (its first floor holds King Lathas) to the cave in West Ardougne.
const ARDOUGNE: Box = [2430, 2690, 3255, 3345];
const inArdougne = (t: Tile): boolean => inBox({ ...t, level: 0 }, ARDOUGNE) && (t.level === 0 || (t.level === 1 && t.x >= 2565 && t.x <= 2590));
const SOUTH_BANK: Point = { x: 2655, z: 3283 };
/** Falador and Rimmington: the furnace, the west bank and the still of the bomb. */
export const byStill = (t: Tile): boolean => inBox(t, [2880, 3060, 3180, 3420]);

/**
 * Whether a run at stage 11 crosses the pass twice: a death took a part of the bomb that only Tirannwn gives (the tar, the
 * sulphur, the cloth from the loom) or the rabbit. The barrels, the pit, the formation and the loom ask for no stage
 * (quest_regicide.rs2:636-691), so the run fetches them again as on the first visit.
 */
export function regicideGathers(stage: number, held: (id: number) => number): boolean {
    const has = (...ids: number[]) => ids.some(id => held(id) > 0);
    return stage === 11 && !(has(I.rabbit, I.rawRabbit) && has(I.tar, I.naphtha, I.mixQ, I.lid, I.fused)
        && has(I.sulphurDust, I.lid, I.fused) && has(I.cloth, I.fused));
}

/** The parts of quest-regicide.ts, in the order of the quest. */
export type RegicidePart = 'castle' | 'pass 1' | 'tirannwn 1' | 'falador' | 'pass 2' | 'tirannwn 2' | 'home';

/**
 * The part that goes on where the account stands, or undefined when the run must fetch items or cross the pass again.
 * `held` counts the pack and the worn items. The journal shows stage 11 from Iorwerth's book to the catapult: the fused
 * bomb tells the way to the still from the second crossing.
 */
export function regicidePart(stage: number, here: Tile, held: (id: number) => number): RegicidePart | undefined {
    const has = (...ids: number[]) => ids.some(id => held(id) > 0), all = (...ids: number[]) => ids.every(id => held(id) > 0);
    const area = tirannwnArea(here), step = passStep(here);
    const arrows = held(I.arrow) + held(I.unlit) + held(I.lit);
    // What the crossing still takes from the pack: the fire arrow for the bridge, the rope for the swing, the spade for the mud.
    const canCross = (from: PassStep) => (!passTakes(from, 'bridge') || (all(I.bow, I.tinderbox) && arrows >= 1))
        && (!passTakes(from, 'swing') || has(I.rope)) && (!passTakes(from, 'ledge') || has(I.spade));
    const crossing = step !== undefined && canCross(step);
    const onSurface = inArdougne(here) && Math.max(Math.abs(here.x - SOUTH_BANK.x), Math.abs(here.z - SOUTH_BANK.z)) > 5;
    if (stage >= 1 && stage <= 10) {
        if (stage <= 2 && onSurface) {
            const kit = canCross('city') && all(I.limestone, I.pestle, I.pot) && arrows >= 2 && (held(I.wool) >= 4 || has(I.cloth)) && held(I.law) >= TELEPORT_LAWS;
            return kit ? 'castle' : undefined;
        }
        if (stage >= 2 && crossing) return 'pass 1';
        return area && FIRST_VISIT[stage]?.includes(area) ? 'tirannwn 1' : undefined;
    }
    if (stage === 11) {
        // On the way to fetch lost parts, with the kit that turns them into the bomb.
        if (crossing && regicideGathers(stage, held) && (has(I.cloth, I.fused) || held(I.wool) >= 4)
            && (has(I.limeDust, I.mixQ, I.lid, I.fused) || (has(I.quicklime, I.limestone) && all(I.pestle, I.pot)))) return 'pass 1';
        if (!has(I.fused) || byStill(here)) {
            const parts = (has(I.limeDust, I.mixQ, I.lid, I.fused) || (has(I.quicklime, I.limestone) && all(I.pestle, I.pot)))
                && has(I.tar, I.naphtha, I.mixQ, I.lid, I.fused) && has(I.sulphurDust, I.lid, I.fused) && has(I.cloth, I.fused);
            // A logout empties the still. It leaves an empty barrel and the coal that did not burn, and the bank holds no
            // more, so the prep mines the rest.
            const refill = has(I.naphtha, I.mixQ, I.lid, I.fused) || !has(I.barrel) || held(I.coal) >= STILL_COAL;
            return parts && refill && (area !== undefined || byStill(here)) ? 'falador' : undefined;
        }
        // The lazy guard by the catapult takes the rabbit.
        if (!has(I.rabbit) && area !== 'catapult') return undefined;
        if (crossing || (onSurface && here.level === 0 && canCross('city'))) return 'pass 2';
        return area && SECOND_VISIT.includes(area) ? 'tirannwn 2' : undefined;
    }
    if (stage === 12) return crossing ? 'pass 2' : area && area !== 'tyras camp' ? 'home' : undefined;
    if (stage === 13) return has(I.message) && (area || inArdougne(here)) ? 'home' : undefined;
    if (stage === 14) return inArdougne(here) ? 'home' : undefined;
    return undefined;
}

/**
 * Through the crossing of the Tyras camp. Below stage 9 the server lets no one pass: each click calls a camp guard, who says
 * "I remember you!" (quest_regicide.rs2:393-399). The guard of the old camp leaves after 500 ticks (:602-610), and a guard who
 * left looks the same as a dead one. So the page decides: `cross` ends inside the camp or on that page, and the fight follows.
 */
export async function crossToTyrasCamp(io: { cross(): Promise<void>; inside(): boolean; fight(): Promise<void> }, fights = 3): Promise<boolean> {
    for (let i = 0; ; i++) {
        await io.cross();
        if (io.inside()) return true;
        if (i === fights) return false;
        await io.fight();
    }
}
