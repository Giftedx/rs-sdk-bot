import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAZE_RESPAWN_TICKS, mazeAhead, mazeRoom, type MazeRoom } from '../src/quest/melzar-maze';

// The tile on each side of the key doors and ladders of quest-dragon.ts, in its order.
const TILES: [MazeRoom | undefined, number, number, number][] = [
    [undefined, 2941, 3248, 0], ['rat', 2940, 3248, 0], ['rat', 2926, 3253, 0], ['red', 2925, 3253, 0], ['red', 2928, 3255, 0],
    ['ghost', 2928, 3255, 1], ['ghost', 2930, 3253, 1], ['orange', 2931, 3253, 1], ['orange', 2933, 3254, 1], ['skeleton', 2933, 3254, 2],
    ['skeleton', 2924, 3250, 2], ['yellow', 2924, 3249, 2], ['yellow', 2939, 3240, 2], ['down', 2939, 3240, 1], ['down', 2938, 3240, 1],
    ['cellar ladder', 2938, 3240, 0], ['cellar ladder', 2933, 3240, 0], ['zombie', 2933, 9640, 0], ['zombie', 2931, 9643, 0],
    ['melzar', 2930, 9643, 0], ['melzar', 2929, 9651, 0], ['demon', 2929, 9652, 0], ['demon', 2934, 9654, 0], ['demon', 2936, 9655, 0],
    ['chest', 2936, 9656, 0], ['chest', 2939, 9656, 0], ['exit', 2939, 3256, 0], ['exit', 2938, 3252, 0], ['rat', 2937, 3252, 0],
    [undefined, 2851, 3235, 0], [undefined, 3221, 3218, 0],
];

test('mazeRoom names the room on each side of the doors and ladders', () => {
    expect(TILES.map(([, x, z, level]) => mazeRoom({ x, z, level }))).toEqual(TILES.map(t => t[0]));
    expect(mazeRoom(undefined)).toBeUndefined();
});

test('a run goes on with the rooms from its own on', () => {
    expect(mazeAhead('rat', 'demon')).toBe(false);
    expect(mazeAhead('demon', 'demon')).toBe(true);
    expect(mazeAhead('chest', 'demon')).toBe(true);
    expect(mazeAhead('rat', undefined)).toBe(true);
});

test('the wait for a maze NPC is longer than its respawn', () => {
    const file = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/quests/quest_dragon/configs/quest_dragon.npc'), 'utf8');
    for (const name of ['dragonslayer_giantrat', 'dragonslayer_ghost', 'dragonslayer_skeleton', 'dragonslayer_zombie', 'dragonslayer_demon', 'melzar_the_mad']) {
        const block = file.split(`[${name}]`)[1]!.split(/^\[/m)[0]!;
        expect(MAZE_RESPAWN_TICKS).toBeGreaterThan(Number(/^respawnrate=(\d+)/m.exec(block)?.[1] ?? 100));
    }
});
