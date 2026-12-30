// The Golem (vendor/rs-sdk quest_golem): what the state of the quest says about the next step and the goods it still uses.
// The server transmits %golem_quest (varp 437), so the numbers come from the client and a new login resumes from them.

import { MINING_PICKAXES_DESC, bestMiningPickaxe } from '../gather/tools';

export const GOLEM_VARP = 437;
export const GOLEM_COMPLETE = 10;
export const GOLEM_LEVELS = { Crafting: 20, Thieving: 25 } as const;

export const GOLEM_ITEM = {
    coins: 995, clay: 434, softClay: 1761, jugWater: 1937, papyrus: 970, pestle: 233, vial: 229, pass: 1854,
    letter: 4615, notes: 4616, key: 4617, statuette: 4618, implement: 4619, mushroom: 4620, feather: 4621, ink: 4622, pen: 4623, program: 4624,
} as const;
const I = GOLEM_ITEM;

/** golem.varbit: %golem_a, %golem_b, the pieces of clay, the four alcoves, the flag of the empty display case and that of the temple stairs. */
export interface GolemState { a: number; b: number; clay: number; turned: readonly [number, number, number, number]; temple: boolean; taken: boolean }
export function golemState(word: number): GolemState {
    const bits = (from: number, size: number) => (word >>> from) & ((1 << size) - 1);
    return { a: bits(0, 5), b: bits(5, 2), clay: bits(7, 3), turned: [bits(10, 1), bits(11, 1), bits(12, 1), bits(13, 2)], temple: bits(18, 1) === 1, taken: bits(17, 1) === 1 };
}
export const golemWord = (s: GolemState): number =>
    s.a | (s.b << 5) | (s.clay << 7) | (s.turned[0] << 10) | (s.turned[1] << 11) | (s.turned[2] << 12) | (s.turned[3] << 13) | (s.taken ? 1 << 17 : 0) | (s.temple ? 1 << 18 : 0);

export const CLAY_PIECES = 4;
/** The door opens with a and b to the left, c and d to the right (golem_statuette.rs2 golem_statuette_turned). */
const DOOR_PATTERN = [1, 1, 0, 2] as const;
/** The alcoves that still need one turn. */
export const turnsLeft = (s: GolemState): number[] => DOOR_PATTERN.map((want, i) => (s.turned[i] === want ? -1 : i)).filter(i => i >= 0);

export type Counts = (id: number) => number;
export type GolemStep = 'offer' | 'repair' | 'letter' | 'read letter' | 'temple' | 'implement' | 'elissa' | 'bookcase' | 'read notes' | 'curator'
    | 'key' | 'case' | 'empty case' | 'insert' | 'turn' | 'door' | 'tell' | 'write' | 'program' | 'done';

/**
 * The next step. The museum talks about the statuette only when the golem is repaired, the temple seen and the notes read
 * (golem_elissa.rs2 golem_misses_statuette), so the first visit to Uzer takes all that Uzer has.
 */
export function golemStep(s: GolemState, held: Counts): GolemStep {
    if (s.a >= GOLEM_COMPLETE) return 'done';
    if (s.a === 0) return 'offer';
    if (s.a === 1) return 'repair';
    if (s.a === 2) {
        if (s.b === 0) return held(I.letter) ? 'read letter' : 'letter';
        if (!s.temple) return 'temple';
        if (!held(I.implement) && s.b === 1) return 'implement';
        return s.b === 1 ? 'elissa' : s.b === 2 ? (held(I.notes) ? 'read notes' : 'bookcase') : 'curator';
    }
    // The case that he emptied has no Open (golem.loc). The key on it gives a lost statuette again (golem_curator.rs2).
    if (s.a === 3) return held(I.statuette) ? 'insert' : !held(I.key) ? 'key' : s.taken ? 'empty case' : 'case';
    if (s.a === 4) return 'turn';
    if (s.a === 5) return 'door';
    if (s.a === 6) return 'tell';
    if (!held(I.implement)) return 'implement';
    return held(I.program) ? 'program' : 'write';
}

export interface GolemNeeds { clay: number; feather: boolean; ink: boolean; papyrus: boolean; pestle: boolean; vial: boolean; passes: number }
/**
 * What the pack still lacks for the rest of the quest. The pen needs a feather and the ink, the ink a mushroom, a vial and
 * the pestle. `passes` are the crossings of the Shantay Pass to the south that are left: two before the museum, one after.
 */
export function golemNeeds(s: GolemState, held: Counts, inDesert: boolean): GolemNeeds {
    const open = s.a < GOLEM_COMPLETE, pen = held(I.pen) + held(I.program) > 0, ink = !pen && !held(I.ink);
    const museum = s.a < 3 || (s.a === 3 && !held(I.statuette));
    const uzerFirst = s.a < 2 || !s.temple || s.b === 0;
    const visits = !open ? 0 : (uzerFirst ? 1 : 0) + (museum || !uzerFirst ? 1 : 0);
    return {
        clay: open && s.a < 2 ? Math.max(0, CLAY_PIECES - s.clay - held(I.softClay)) : 0,
        feather: open && !pen && !held(I.feather),
        ink: open && ink,
        papyrus: open && !held(I.papyrus) && !held(I.program),
        pestle: open && ink && !held(I.pestle),
        vial: open && ink && !held(I.vial),
        passes: Math.max(0, visits - (inDesert ? 1 : 0) - held(I.pass)),
    };
}

/** The best pickaxe that `count` names and that this Mining level can use; undefined without one. */
export const golemPickaxe = (count: (id: number) => number, mining: number): number | undefined =>
    bestMiningPickaxe(MINING_PICKAXES_DESC.map(id => ({ id, count: count(id) })), { mining }).current?.item.id;
