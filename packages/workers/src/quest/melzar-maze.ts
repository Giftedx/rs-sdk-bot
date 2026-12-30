// The rooms of Melzar's Maze (maps/m45_50.jm2, m45_150.jm2) on the way of quest-dragon.ts, in its order. Each colour
// door shuts behind the player and takes its key (melzars_maze.rs2:57-69), so a login inside has no route to a bank.
const ROOMS = ['rat', 'red', 'ghost', 'orange', 'skeleton', 'yellow', 'down', 'cellar ladder', 'zombie', 'melzar', 'demon', 'chest', 'exit'] as const;
export type MazeRoom = (typeof ROOMS)[number];
type Box = readonly [x0: number, x1: number, z0: number, z1: number];
const GROUND: readonly [MazeRoom, readonly Box[]][] = [
    ['red', [[2922, 2929, 3255, 3257], [2923, 2925, 3251, 3254]]],
    ['exit', [[2938, 2940, 3251, 3257]]],
    ['cellar ladder', [[2937, 2940, 3237, 3239], [2932, 2940, 3240, 3242], [2938, 2940, 3243, 3245]]],
    ['rat', [[2930, 2937, 3255, 3256], [2926, 2937, 3251, 3254], [2926, 2940, 3246, 3250], [2926, 2936, 3243, 3245]]],
];
const FIRST: readonly [MazeRoom, readonly Box[]][] = [
    ['ghost', [[2922, 2930, 3250, 3257], [2926, 2930, 3247, 3249]]],
    ['orange', [[2931, 2936, 3252, 3254], [2933, 2936, 3255, 3256]]],
    ['down', [[2937, 2940, 3237, 3241]]],
];
const SECOND: readonly [MazeRoom, readonly Box[]][] = [
    ['skeleton', [[2922, 2935, 3253, 3257], [2922, 2932, 3250, 3252]]],
    ['yellow', [[2923, 2925, 3240, 3249], [2924, 2940, 3238, 3241], [2936, 2940, 3242, 3243]]],
];
const CELLAR: readonly [MazeRoom, readonly Box[]][] = [
    ['zombie', [[2931, 2933, 9639, 9644]]],
    ['melzar', [[2927, 2930, 9646, 9651], [2928, 2930, 9643, 9645]]],
    ['demon', [[2924, 2938, 9654, 9655], [2929, 2938, 9652, 9653], [2934, 2938, 9647, 9651]]],
    ['chest', [[2928, 2941, 9656, 9657]]],
];

export function mazeRoom(p: { x: number; z: number; level: number } | undefined): MazeRoom | undefined {
    if (!p) return undefined;
    const rooms = p.level === 1 ? FIRST : p.level === 2 ? SECOND : p.level === 0 ? (p.z > 6400 ? CELLAR : GROUND) : [];
    return rooms.find(([, boxes]) => boxes.some(([x0, x1, z0, z1]) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1))?.[0];
}

/** Ticks until a dead NPC of the maze stands again: at most the server's default of 100 (NpcType.ts), and a look more. */
export const MAZE_RESPAWN_TICKS = 110;

/** True while `room` is still to play from `here`. An account outside the maze plays each room. */
export const mazeAhead = (room: MazeRoom, here: MazeRoom | undefined): boolean => !here || ROOMS.indexOf(here) <= ROOMS.indexOf(room);
