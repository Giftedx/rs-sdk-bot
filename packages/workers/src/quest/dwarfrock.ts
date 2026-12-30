// Between a Rock... (vendor/rs-sdk quest_dwarfrock): what the state of the quest says about the next step, the gold, the
// pickaxe and the puzzle of the schematics. The server transmits %dwarfrock_main (varp 433), so a new login resumes from it.

import { MINING_PICKAXES_DESC } from '../gather/tools';

export const DWARFROCK_VARP = 433;
/** quest_dwarfrock.constant. */
export const ROCK = {
    notStarted: 0, toldOfRock: 10, metEngineer: 20, pages: 30, givenBook: 40, readBook: 50, toldDondakan: 60, firedBall: 70,
    schematics: 80, inside: 90, defeated: 100, complete: 110,
} as const;
export const DWARFROCK_LEVELS = { Defence: 30, Mining: 40, Smithing: 50 } as const;
export const DWARFROCK_QUESTS: readonly string[] = ['Fishing Contest', 'Dwarf Cannon'];

export const ROCK_ITEM = {
    coins: 995, mould: 4, hammer: 2347, ore: 444, bar: 2357, runePickaxe: 1275,
    helmet: 4567, book: 4568, page1: 4569, page2: 4570, page3: 4571, pages: 4573, base: 4574, part1: 4575, part2: 4576, part3: 4577, assembled: 4578, ball: 4579,
} as const;
const I = ROCK_ITEM;
export const ROCK_QUEST_ITEMS: readonly number[] = Object.values(I).filter(id => id >= I.helmet);

/** `heard`: Rolad has said that he drew the base schematics on a page of his book. */
export interface RockState { stage: number; heard: boolean }
/** %dwarfrock_main: the stage in bits 0 to 7, %dwarfrock_rolad_schematics_heardof in bit 10. */
export const rockState = (word: number): RockState => ({ stage: word & 0xff, heard: ((word >>> 10) & 1) === 1 });
export const rockWord = (s: RockState): number => s.stage | (s.heard ? 1 << 10 : 0);

export type Counts = (id: number) => number;
export type RockStep = 'offer' | 'engineer' | 'scholar' | 'scorpion' | 'cart' | 'rock' | 'return pages' | 'read' | 'another book' | 'tell' | 'cast ball' | 'fire ball' | 'fire me'
    | 'part 1' | 'part 2' | 'ask schematics' | 'tear' | 'part 3' | 'assemble' | 'helmet' | 'launch' | 'inside' | 'reward' | 'done';

/**
 * The next step; `held` counts the worn helmet too. The first cart stands beside the ladder of the Dwarven Mine. After the ball
 * the engineer by the river comes first, then Rolad, the anvils in the mine below him, and Khorvak on the way back to the rock.
 */
export function rockStep(s: RockState, held: Counts): RockStep {
    const has = (id: number) => held(id) > 0;
    if (s.stage >= ROCK.complete) return 'done';
    if (s.stage >= ROCK.defeated) return 'reward';
    if (s.stage >= ROCK.inside) return has(I.helmet) ? 'inside' : 'helmet';
    if (s.stage >= ROCK.schematics) {
        if (!has(I.assembled)) {
            if (!has(I.part1)) return 'part 1';
            if (!has(I.part2)) return 'part 2';
            if (!has(I.base)) return !s.heard ? 'ask schematics' : has(I.book) ? 'tear' : 'another book';
        }
        if (!has(I.helmet)) return 'helmet';
        return has(I.assembled) ? 'launch' : has(I.part3) ? 'assemble' : 'part 3';
    }
    if (s.stage >= ROCK.firedBall) return 'fire me';
    if (s.stage >= ROCK.toldDondakan) return has(I.ball) ? 'fire ball' : 'cast ball';
    if (s.stage >= ROCK.readBook) return 'tell';
    if (s.stage >= ROCK.givenBook) return has(I.book) ? 'read' : 'another book';
    if (s.stage >= ROCK.pages) {
        if (has(I.pages)) return 'return pages';
        const left = pagesLeft(held);
        return left.cart ? 'cart' : left.scorpion ? 'scorpion' : left.rock ? 'rock' : 'return pages';
    }
    return s.stage >= ROCK.metEngineer ? 'scholar' : s.stage >= ROCK.toldOfRock ? 'engineer' : 'offer';
}
export const pagesLeft = (held: Counts) => {
    const none = held(I.pages) === 0;
    return { scorpion: none && !held(I.page1), cart: none && !held(I.page2), rock: none && !held(I.page3) };
};

/** The gold that the pack still lacks, as ore or bars: one bar for the ball and three for the helmet. */
export function goldLeft(s: RockState, held: Counts): number {
    const ball = s.stage <= ROCK.toldDondakan && !held(I.ball) ? 1 : 0, helmet = s.stage < ROCK.defeated && !held(I.helmet) ? 3 : 0;
    return Math.max(0, ball + helmet - held(I.ore) - held(I.bar));
}

/** The city teleports that the script still casts, the last one off the north bank, where no router finds a way. */
export function rockCasts(s: RockState, held: Counts): { falador: number; camelot: number } {
    if (s.stage >= ROCK.complete) return { falador: 0, camelot: 1 };
    if (s.stage >= ROCK.inside || held(I.assembled)) return { falador: 0, camelot: held(I.helmet) || s.stage >= ROCK.defeated ? 1 : 2 };
    if (s.stage >= ROCK.schematics) return held(I.part3) ? { falador: 0, camelot: 2 } : { falador: held(I.base) || held(I.book) ? 0 : 1, camelot: 3 };
    if (s.stage >= ROCK.firedBall || held(I.ball)) return { falador: 1, camelot: 3 };
    if (s.stage >= ROCK.toldDondakan) return { falador: 2, camelot: 4 };
    return { falador: s.stage >= ROCK.pages ? 2 : 3, camelot: 5 };
}
/** The runes of those casts: [id, count]. */
export function rockRunes(s: RockState, held: Counts): [number, number][] {
    const { falador, camelot } = rockCasts(s, held);
    return [[563, falador + camelot], [556, 3 * falador + 5 * camelot], [555, falador]];
}

/** pickaxes.obj: mining_rate, the ticks between two tries at a rock, and the shop price at Nurmof. */
const PICKAXES: Readonly<Record<number, { rate: number; price: number }>> = {
    1265: { rate: 7, price: 1 }, 1267: { rate: 6, price: 140 }, 1269: { rate: 5, price: 500 }, 1273: { rate: 4, price: 1_300 }, 1271: { rate: 3, price: 3_200 }, 1275: { rate: 2, price: 32_000 },
};
/** The quest gives a rune pickaxe, so Nurmof sells one tier below it at most. */
const SHOP_TIERS = [1271, 1273, 1269, 1267, 1265] as const;
export const bestPickaxe = (held: Counts): number | undefined => MINING_PICKAXES_DESC.find(id => held(id) > 0);
/**
 * The pickaxe to buy at Nurmof on the way to the pages; undefined when the one in the pack is good enough. The quest takes about 70
 * tries at rocks, the gold inside the rock most of them, and the way round by the shop costs about 75 ticks: two ticks a try pay for it.
 */
export function pickaxeToBuy(held: Counts, coins: number): number | undefined {
    const now = bestPickaxe(held), buy = SHOP_TIERS.find(id => PICKAXES[id]!.price * 1.1 + 40 <= coins);
    if (buy === undefined) return undefined;
    return now === undefined || PICKAXES[now]!.rate - PICKAXES[buy]!.rate >= 2 ? buy : undefined;
}

/** Trips to the vein while gold is `short`. False when three trips in a row give no ore: without a pickaxe a trip ends at once. */
export async function goldTrips(short: () => boolean, ore: () => number, trip: () => Promise<void>): Promise<boolean> {
    for (let empty = 0; short();) {
        const n = ore();
        await trip();
        empty = ore() > n ? 0 : empty + 1;
        if (empty >= 3) return false;
    }
    return true;
}

// ---- inside the rock

export const inRock = (t: { x: number; z: number }): boolean => t.x >= 2304 && t.x <= 2431 && t.z >= 4928 && t.z <= 4991;
export type Tile = { x: number; z: number };
export interface Chamber { landing: Tile; stand: Tile; flame: { id: number; x: number; z: number } }
/** The four chambers where the cannon lands you (dwarfrock_random_landing) and a wall of flame that leads inward from each. */
export const CHAMBERS: readonly Chamber[] = [
    { landing: { x: 2420, z: 4965 }, stand: { x: 2389, z: 4967 }, flame: { id: 5977, x: 2388, z: 4967 } },
    { landing: { x: 2391, z: 4936 }, stand: { x: 2390, z: 4953 }, flame: { id: 5977, x: 2389, z: 4953 } },
    { landing: { x: 2329, z: 4973 }, stand: { x: 2355, z: 4975 }, flame: { id: 5978, x: 2356, z: 4974 } },
    { landing: { x: 2329, z: 4939 }, stand: { x: 2351, z: 4946 }, flame: { id: 5977, x: 2352, z: 4946 } },
];
/** The chamber whose wall of flame the bot can walk to. Undefined in the ring round the centre: a leap has no way back. */
export function chamberAt(can: (x: number, z: number, dx: number, dz: number) => boolean, from: Tile): Chamber | undefined {
    const seen = new Set([`${from.x},${from.z}`]), queue: Tile[] = [from];
    for (let i = 0; i < queue.length; i++) {
        const at = queue[i]!, found = CHAMBERS.find(c => c.stand.x === at.x && c.stand.z === at.z);
        if (found) return found;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const to = { x: at.x + dx, z: at.z + dz }, key = `${to.x},${to.z}`;
            if (seen.has(key) || !inRock(to) || !can(at.x, at.z, dx, dz)) continue;
            seen.add(key);
            queue.push(to);
        }
    }
    return undefined;
}
/** The flames of the centre: "Talk-to" calls the avatar. */
export const CENTRE_FLAMES: readonly number[] = [5979, 5980];
/** The veins and the gold rocks (goldrock1, goldrock2) inside the rock and in the Mining Guild. */
export const GOLD_ROCKS: readonly number[] = [5989, 5990, 5991, 2098, 2099];
export const COPPER_ROCKS: readonly number[] = [2090, 2091];
/** From 15 pieces of ore on the avatar is at its weakest (dwarfrock_ore_to_weaken); a blow that takes one below brings it back. */
export const AVATAR_ORE = 15;
/** Protect from Magic, Missiles or Melee against the avatar that came. */
export const avatarPrayer = (name: string): number => (/magic/i.test(name) ? 12 : /rang/i.test(name) ? 13 : 14);

// ---- the schematics

/** Where a sheet lies: 0 to 15 across and down, and its quarter turns. It belongs on 8, 8, 0. */
export interface Sheet { across: number; down: number; turn: number }
export type PuzzleButton = 'f4_select1' | 'f4_select2' | 'f4_select3' | 'dr_move_left' | 'dr_move_right' | 'dr_move_up' | 'dr_move_down' | 'dr_rotate_button';
const HOME = 8;
const SETS = [1, 2, 3, 4, 5, 6, 7];
const inSet = (set: number, sheet: number) => (set >> sheet) & 1;
/** The amounts for three sets of sheets that give each sheet its need, or undefined. */
function solve(sets: readonly number[], need: readonly number[]): number[] | undefined {
    const m = [0, 1, 2].map(i => sets.map(s => inSet(s, i))), det3 = (a: number[][]) =>
        a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) - a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) + a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
    const det = det3(m);
    if (!det) return undefined;
    const out = [0, 1, 2].map(c => det3(m.map((row, r) => row.map((v, k) => (k === c ? need[r]! : v)))) / det);
    return out.every(Number.isInteger) ? out : undefined;
}
/**
 * The shortest row of presses that lays the three sheets in place. A press moves each selected sheet, so sheets with the same way
 * to go move together. It tries every row of three sets; no sheet may touch the edge, where a move is lost.
 */
export function schematicPresses(sheets: readonly Sheet[], selected: readonly boolean[]): PuzzleButton[] {
    const start = selected.reduce((s, on, i) => s | (on ? 1 << i : 0), 0);
    const needs = { across: sheets.map(s => HOME - s.across), down: sheets.map(s => HOME - s.down), turn: sheets.map(s => (4 - s.turn) % 4) };
    let best: PuzzleButton[] | undefined;
    for (const a of SETS) for (const b of SETS) for (const c of SETS) {
        const sets = [a, b, c];
        const across = solve(sets, needs.across), down = solve(sets, needs.down), turn = solve(sets, needs.turn);
        if (!across || !down || !turn) continue;
        const at = sheets.map(s => ({ ...s })), row: PuzzleButton[] = [];
        let on = start, good = true;
        for (let k = 0; k < 3 && good; k++) {
            const n = { across: across[k]!, down: down[k]!, turn: ((turn[k]! % 4) + 4) % 4 };
            if (!n.across && !n.down && !n.turn) continue;
            for (let i = 0; i < 3; i++) if (inSet(on ^ sets[k]!, i)) row.push(`f4_select${i + 1}` as PuzzleButton);
            on = sets[k]!;
            for (let i = 0; i < 3; i++) if (inSet(on, i)) {
                const s = at[i]!;
                s.across += n.across; s.down += n.down;
                good &&= s.across >= 0 && s.across <= 15 && s.down >= 0 && s.down <= 15;
            }
            for (let i = 0; i < Math.abs(n.across); i++) row.push(n.across > 0 ? 'dr_move_right' : 'dr_move_left');
            for (let i = 0; i < Math.abs(n.down); i++) row.push(n.down > 0 ? 'dr_move_down' : 'dr_move_up');
            for (let i = 0; i < n.turn; i++) row.push('dr_rotate_button');
        }
        if (good && (!best || row.length < best.length)) best = row;
    }
    return best ?? [];
}
/** A sheet from its drawing: five pixels a step (dwarfrock_draw_sheet) and the sequence of its turn, 1856 for sheet 1 unturned. */
export const sheetOf = (i: number, com: { x: number; y: number; modelAnim: number }): Sheet => ({ across: com.x / 5 + HOME, down: com.y / 5 + HOME, turn: com.modelAnim - 1856 - 4 * i });
