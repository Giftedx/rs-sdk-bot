// The places that only Plague City and Ernest the Chicken can leave: the sewer, West Ardougne with its plague house and
// cell (maps/m39_51, m39_52, m39_151, m40_152), and the manor with its secret room and cellar (maps/m48_52, m48_152). The
// quest sweep, the resume table and both quest scripts read their place from here.

type Pos = { readonly x: number; readonly z: number; readonly level: number };
const within = (p: Pos, x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;

export type ElenaPlace = 'sewer' | 'cell' | 'plague house' | 'rehnison' | 'city';
export function elenaPlace(p: Pos): ElenaPlace | undefined {
    if (p.level === 0 && within(p, 2526, 2565, 9696, 9742)) return 'sewer';
    if (p.level === 0 && within(p, 2536, 2542, 9668, 9674)) return 'cell';
    if (p.level > 1 || !within(p, 2496, 2557, 3264, 3335)) return undefined;
    if (p.level === 0 && (within(p, 2532, 2541, 3268, 3271) || within(p, 2535, 2541, 3272, 3272))) return 'plague house';
    // The room of the stairs is west of the main room, one row further north.
    if (within(p, 2530, 2533, 3329, 3333) || within(p, 2527, 2529, 3331, 3333)) return 'rehnison';
    return 'city';
}

export type ErnestPlace = 'cellar' | 'secret room' | 'manor' | 'upstairs';
export function ernestPlace(p: Pos): ErnestPlace | undefined {
    if (p.level === 0 && within(p, 3090, 3118, 9745, 9767)) return 'cellar';
    if (p.level === 0 && within(p, 3091, 3096, 3354, 3362)) return 'secret room';
    if (p.level === 0 && within(p, 3097, 3118, 3354, 3373)) return 'manor';
    return (p.level === 1 || p.level === 2) && within(p, 3091, 3126, 3354, 3373) ? 'upstairs' : undefined;
}

// The cellar of the manor (quest_haunted.rs2:147-181). The server keeps the six levers over a logout and does not send
// them, so a run that enters in the cellar works them out: a pulled lever tells "up" or "down", and a door opens or not.
export type CellarRoom = 'S' | 'R9' | 'CA' | 'R2' | 'R3' | 'R5' | 'R6';
export type CellarLever = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type CellarDoor = '1to2' | '2to3' | '4to5' | '5to6' | '8to9' | '2to5' | '3to6' | '4to7' | '5to8';
export type CellarMove = readonly ['lever', CellarLever] | readonly ['door', CellarDoor];

/**
 * The rooms by the wall lines x 3100 / 3105 and z 9758 / 9763. The door names count 9 rooms, but rooms 1 and 4
 * (x >= 3105) are one room, and so are 7 and 8 (z < 9758, x >= 3100; the ladder, levers A and B).
 */
export function cellarRoom(x: number, z: number): CellarRoom {
    if (z < 9758) return x >= 3100 ? 'S' : 'R9';
    if (x >= 3105) return 'CA';
    if (z >= 9763) return x >= 3100 ? 'R2' : 'R3';
    return x >= 3100 ? 'R5' : 'R6';
}

const LEVERS: Readonly<Record<CellarLever, { room: CellarRoom; bit: number }>> = {
    A: { room: 'S', bit: 1 }, B: { room: 'S', bit: 2 }, C: { room: 'CA', bit: 4 }, D: { room: 'CA', bit: 8 }, E: { room: 'R3', bit: 16 }, F: { room: 'R3', bit: 32 },
};
export const CELLAR_SIDES: Readonly<Record<CellarDoor, readonly [CellarRoom, CellarRoom]>> = {
    '1to2': ['CA', 'R2'], '2to3': ['R2', 'R3'], '4to5': ['CA', 'R5'], '5to6': ['R5', 'R6'], '8to9': ['S', 'R9'],
    '2to5': ['R2', 'R5'], '3to6': ['R3', 'R6'], '4to7': ['CA', 'S'], '5to8': ['R5', 'S'],
};
// The levers that must be down and those that must be up for each door.
const OPEN: Readonly<Record<CellarDoor, readonly (readonly [down: string, up: string])[]>> = {
    '1to2': [['DEF', 'AB']], '2to3': [['DF', 'B']], '4to5': [['ABD', '']], '5to6': [['D', '']], '8to9': [['F', 'E']],
    '2to5': [['CDF', 'ABE']], '3to6': [['D', 'BF']], '4to7': [['AB', 'CDEF']], '5to8': [['D', 'C'], ['CDF', 'ABE']],
};
const bits = (names: string) => [...names].reduce((n, l) => n | LEVERS[l as CellarLever].bit, 0);
export const cellarDoorOpen = (door: CellarDoor, levers: number): boolean =>
    OPEN[door].some(([down, up]) => (levers & bits(down)) === bits(down) && (levers & bits(up)) === 0);

/** The other side of the door. */
export const cellarBeyond = (door: CellarDoor, room: CellarRoom): CellarRoom => CELLAR_SIDES[door][CELLAR_SIDES[door][0] === room ? 1 : 0];
const NAMES = Object.keys(LEVERS) as CellarLever[], DOORS = Object.keys(CELLAR_SIDES) as CellarDoor[];
type Cell = { room: CellarRoom; levers: number };
function movesOf({ room, levers }: Cell): { move: CellarMove; to: Cell }[] {
    return [
        ...DOORS.filter(d => CELLAR_SIDES[d].includes(room) && cellarDoorOpen(d, levers)).map(d => ({ move: ['door', d] as const, to: { room: cellarBeyond(d, room), levers } })),
        ...NAMES.filter(l => LEVERS[l].room === room).map(l => ({ move: ['lever', l] as const, to: { room, levers: levers ^ LEVERS[l].bit } })),
    ];
}

/** The first of the fewest moves from `from` to the room `goal`; undefined when the bot is there or no moves lead there. */
export function cellarMove(from: Cell, goal: CellarRoom): CellarMove | undefined {
    const seen = new Set([`${from.room}${from.levers}`]), queue: { cell: Cell; first?: CellarMove }[] = [{ cell: from }];
    for (const { cell, first } of queue) {
        if (cell.room === goal) return first;
        for (const { move, to } of movesOf(cell)) {
            const key = `${to.room}${to.levers}`;
            if (seen.has(key)) continue;
            seen.add(key);
            queue.push({ cell: to, first: first ?? move });
        }
    }
    return undefined;
}

/** The lever settings that a walk from the ladder can have in `room`: the levers are all up there. */
export function cellarLevers(room: CellarRoom): number[] {
    const seen = new Set(['S0']), queue: Cell[] = [{ room: 'S', levers: 0 }];
    for (const cell of queue) for (const { to } of movesOf(cell)) {
        const key = `${to.room}${to.levers}`;
        if (!seen.has(key)) { seen.add(key); queue.push(to); }
    }
    return queue.filter(c => c.room === room).map(c => c.levers);
}

/** The lever settings that are left after a move and its answer: the way a lever went, or whether a door opened. */
export function cellarAfter(levers: readonly number[], move: CellarMove, answer: 'down' | 'up' | 'open' | 'locked'): number[] {
    if (move[0] === 'door') return levers.filter(n => cellarDoorOpen(move[1], n) === (answer === 'open'));
    const bit = LEVERS[move[1]].bit;
    return levers.map(n => n ^ bit).filter(n => ((n & bit) !== 0) === (answer === 'down'));
}
