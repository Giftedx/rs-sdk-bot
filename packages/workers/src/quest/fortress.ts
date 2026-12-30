// The rooms of the Black Knights' Fortress (maps/m47_54.jm2) and the ladders and doors between them
// (quest_blackknight.rs2). The route service has no way through the guards' door and the secret walls, so
// quest-blackknight.ts and the exit of the quest sweep read their way from this table.
import { journalText } from '../../../core/src/quest-journal';

export type FortressRoom = 'out' | 'entry' | 'alcove' | 'loft' | 'west roof' | 'west' | 'east roof' | 'east' | 'gallery' | 'grill' | 'hall' | 'corridor' | 'hole';
type Pos = { readonly x: number; readonly z: number; readonly level: number };
export interface FortressStep { readonly to: FortressRoom; readonly name: string; readonly loc: { readonly id: number; readonly x: number; readonly z: number } }

/** Outside the guards' door. */
export const FORTRESS_FRONT = { x: 3016, z: 3512, level: 0 } as const;
/** The two wooden doors of the west room on level 1. */
export const FORTRESS_WEST_DOORS = [{ x: 3019, z: 3515 }, { x: 3021, z: 3515 }] as const;

export function fortressRoom({ x, z, level }: Pos): FortressRoom {
    if (x < 3013 || x > 3031 || z < 3504 || z > 3519) return 'out';
    if (level === 0) {
        if (x >= 3015 && x <= 3016 && z >= 3517) return 'alcove';
        if (x >= 3015 && x <= 3019 && z >= 3515 && z <= 3516) return 'entry';
        if (x >= 3021 && x <= 3025 && z >= 3506 && z <= 3510) return 'grill';
        return x >= 3020 && x <= 3030 && z >= 3511 && z <= 3518 ? 'hall' : 'out';
    }
    if (level === 2) return x <= 3018 ? 'west roof' : 'east roof';
    if (level !== 1) return 'out';
    if (x >= 3026 && z <= 3509) return 'hole';
    if ((x >= 3022 && z >= 3517) || (x >= 3029 && z >= 3516) || x >= 3030) return 'corridor';
    if (x <= 3016 && z >= 3517) return 'loft';
    if (x <= 3025 && (z <= 3512 || (x === 3021 && z === 3513))) return 'gallery';
    return x >= 3025 ? 'east' : 'west';
}

const step = (to: FortressRoom, name: string, id: number, x: number, z: number): FortressStep => ({ to, name, loc: { id, x, z } });
const DOOR1 = [2337, 3016, 3514] as const, DOOR2 = [2338, 3020, 3515] as const, DOOR3 = [2339, 3025, 3511] as const;
const WALL0 = [2341, 3016, 3517] as const, WALL1 = [2341, 3030, 3510] as const;
const STEPS: Readonly<Record<FortressRoom, readonly FortressStep[]>> = {
    out: [step('entry', 'door1', ...DOOR1)],
    entry: [step('out', 'door1 out', ...DOOR1), step('alcove', 'secret wall in', ...WALL0), step('hall', 'door2', ...DOOR2)],
    alcove: [step('entry', 'secret wall out', ...WALL0), step('loft', 'ladder0 up', 1750, 3015, 3519)],
    loft: [step('alcove', 'top1 3015,3519 down', 1749, 3015, 3519), step('west roof', 'ladder1 up', 1750, 3016, 3519)],
    'west roof': [step('loft', 'top2 3016,3519 down', 1749, 3016, 3519), step('west', 'top2w down', 1746, 3017, 3516)],
    west: [step('west roof', 'ladder 3017,3516 up', 1747, 3017, 3516), step('east roof', 'ladder 3023,3513 up', 1750, 3023, 3513)],
    'east roof': [step('west', 'top2 3023,3513 down', 1749, 3023, 3513), step('east', 'top2 3025,3513 down', 1749, 3025, 3513)],
    east: [step('east roof', 'ladder 3025,3513 up', 1750, 3025, 3513), step('gallery', 'door3 west', ...DOOR3)],
    gallery: [step('east', 'door3 east', ...DOOR3), step('grill', 'top1 down', 1746, 3021, 3510)],
    grill: [step('gallery', 'grill ladder up', 1747, 3021, 3510)],
    hall: [step('entry', 'door2 out', ...DOOR2), step('corridor', 'hall ladder up', 1750, 3022, 3518)],
    corridor: [step('hall', 'hall ladder down', 1749, 3022, 3518), step('hole', 'secret wall', ...WALL1)],
    hole: [step('corridor', 'secret wall back', ...WALL1)],
};

/** The ladders and doors from one room to another, in order. */
export function fortressWay(from: FortressRoom, to: FortressRoom): FortressStep[] {
    const seen = new Map<FortressRoom, FortressStep[]>([[from, []]]);
    for (const [room, way] of seen) {
        if (room === to) return way;
        for (const s of STEPS[room]) if (!seen.has(s.to)) seen.set(s.to, [...way, s]);
    }
    return [];
}

/** %spy (varp 130) from the lines of blackknight_journal.rs2: 1 the grill, 2 the cabbage, 3 back to Sir Amik, 4 complete. */
export function blackknightJournalStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return 4;
    if (/I have sabotaged the witch's potion/i.test(text)) return 3;
    if (/I eavesdropped on a Witch and the Black Knight Captain/i.test(text)) return 2;
    if (/asked me to investigate the Black Knight's Fortress/i.test(text)) return 1;
    return /I can start this quest at the White Knight's Castle/i.test(text) ? 0 : undefined;
}

const CABBAGE = 1965, HELM = 1139, CHAIN = 1101;
/** After the hole the quest needs no cabbage and no uniform. */
export const blackknightSpent = (stage: number): readonly number[] => (stage >= 3 ? [CABBAGE, HELM, CHAIN] : []);
/** A run inside the fortress goes on there: the rooms open from each side, and only the hole takes an item. */
export function blackknightInPlace(stage: number, here: Pos, held: (id: number) => number): number | undefined {
    return (stage === 1 || stage === 2) && fortressRoom(here) !== 'out' && held(CABBAGE) > 0 ? stage : undefined;
}
