import { describe, expect, test } from 'bun:test';
import type { RosterRow } from '../packages/core/src/roster-feed';
import { onCourseWay, WildWatch } from './agility-wild-watch';

const row = (name: string, x: number, z: number, combat: number): RosterRow => [1, name, x, z, 0, combat];
function watchOf(rows: RosterRow[], now = { ms: 0 }) {
    let send = (_: RosterRow[]) => {};
    const w = new WildWatch(new Set(['haggisluck']), accept => { send = accept; return () => {}; }, () => now.ms);
    send(rows);
    return { w, now, send: (r: RosterRow[]) => send(r) };
}

describe('the feed guard of the Wilderness course', () => {
    test('solo checks the lever landing, web and east approach without blocking on a distant Edgeville hunter', () => {
        const { w } = watchOf([row('landing', 3154, 3924, 35), row('web', 3158, 3951, 35),
            row('ridge', 3096, 3957, 35), row('south', 3100, 3700, 35), row('strong', 3096, 3957, 126),
            row('HaggisLuck', 3096, 3957, 35)]);
        expect(w.soloHunters(null, 8).sort()).toEqual(['landing', 'ridge', 'web']);
        expect(new WildWatch(new Set()).soloHunters(null, 8)).toEqual([]);
    });
    test('solo waits for a fresh quiet approach and stays offline if roster updates stop', async () => {
        const { w, now, send } = watchOf([]);
        await w.clear(8, 3000, 20_000, async () => {
            now.ms += 1000;
            send(now.ms <= 5000 ? [row('east', 3096, 3957, 35)] : []);
        }, 'solo');
        expect(now.ms).toBe(8000);
        now.ms += 20_000;
        expect(w.soloHunters(null, 8)).toEqual(['roster unavailable']);
        await expect(w.clear(8, 3000, 5000, async () => { now.ms += 1000; }, 'solo')).rejects.toThrow('approach');
    });
    test('a killer on the way counts before the account reaches the level where it can attack', () => {
        // The tiles of 31 December, 17:38:43: the account at level 33, Goondelf 5 tiles away.
        expect(watchOf([row('Goondelf', 3080, 3778, 126)]).w.wayHunters(null, 92)).toEqual(['Goondelf']);
    });
    test('the tile where Goondelf lands with its teleport counts', () => {
        for (const [x, z] of [[2975, 3873], [2960, 3884], [2988, 3861]] as const) expect(watchOf([row('Goondelf', x, z, 126)]).w.wayHunters(null, 92)).toEqual(['Goondelf']);
    });
    test('its place at Edgeville, a weak player and an own account do not count', () => {
        expect(watchOf([row('Goondelf', 3072, 3519, 126), row('Weak', 3040, 3820, 20), row('Haggisluck', 3000, 3930, 123)]).w.wayHunters(null, 92)).toEqual([]);
    });
    test('a strong miner on its way home does not count at a level where it cannot attack', () => {
        expect(watchOf([row('Hylic Samael', 3120, 3722, 126)]).w.wayHunters(null, 92)).toEqual([]);
        expect(watchOf([row('Hylic Samael', 3062, 3790, 126)]).w.wayHunters(null, 92)).toEqual(['Hylic Samael']);
    });
    test('on the course a killer counts from 20 seconds before its spell reaches the account', () => {
        const me = { worldX: 3004, worldZ: 3945 }, of = (x: number, z: number) => watchOf([row('Goondelf', x, z, 126)]).w.wayHunters(null, 92, me).length;
        expect([of(2975, 3873), of(2998, 3889), of(2998, 3910), of(2998, 3918), of(2998, 3932), of(3014, 3950)]).toEqual([0, 0, 1, 1, 1, 1]);
    });
    test('an old roster says nothing, and the guard knows it', () => {
        const { w, now } = watchOf([row('Goondelf', 2975, 3873, 126)]);
        now.ms = 20_000;
        expect([w.wayHunters(null, 92), w.fresh()]).toEqual([[], false]);
    });
    test('the wait offline ends after the quiet time, counted from the last killer on the way', async () => {
        const { w, now, send } = watchOf([row('Goondelf', 3060, 3780, 126)]);
        await w.clear(92, 45_000, undefined, async () => { now.ms += 1000; send(now.ms <= 30_000 ? [row('Goondelf', 3060, 3780, 126)] : []); }, true);
        expect(now.ms).toBe(75_000);
    });
    test('a silent feed is no quiet time on the way', async () => {
        const { w, now } = watchOf([]);
        await w.clear(92, 45_000, 200_000, async () => { now.ms += 1000; }, true);
        expect(now.ms).toBe(200_000);
    });
    test('the way, the gate and the course are inside, Edgeville and the Lava Maze are not', () => {
        const at = (worldX: number, worldZ: number) => onCourseWay({ worldX, worldZ, level: 0 });
        expect([at(3067, 3790), at(2998, 3916), at(3001, 3960), at(3094, 3500), at(3070, 3860), at(3246, 3711)]).toEqual([true, true, true, false, false, false]);
    });
});
