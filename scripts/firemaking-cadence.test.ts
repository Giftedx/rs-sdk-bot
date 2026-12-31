import { describe, expect, test } from 'bun:test';
import { type FmOp, OBJ_JOGRE_BONES } from './firemaking-cadence';
import { buildJogreRoute } from './firemaking-jogre';
import { playLine } from './measure/fm-line-world';

const route = buildJogreRoute();
const drops = route.tiles.flatMap(t => t.ids.map(id => ({ id, x: t.x, z: t.z })));
const seeded = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const logGaps = (fires: readonly { op: string; tick: number }[]) => {
    const logs = fires.filter(f => f.op !== 'jogre');
    return logs.slice(1).map((f, i) => f.tick - logs[i]!.tick);
};
const MAGIC = 1513, XP_90 = 420_000;

describe('Jogre line in a copy of the server rules', () => {
    test('with good rolls and no late click, each log comes 4 ticks after the one before and each bone burns', async () => {
        const r = await playLine(route.ops, drops, { random: () => 0 });
        expect(r.level).toBe(99);
        expect(new Set(logGaps(r.result.fires))).toEqual(new Set([4]));
        expect(r.result.fires.filter(f => f.op === 'jogre')).toHaveLength(route.jogres);
        expect(r.result.fires).toHaveLength(route.logs + route.jogres);
    });

    test('a run with late clicks still ends at level 99', async () => {
        for (const seed of [3, 11, 27]) {
            const r = await playLine(route.ops, drops, { late: 0.06, random: seeded(seed) });
            expect({ seed, level: r.level, late: r.late > 0 }).toEqual({ seed, level: 99, late: true });
        }
    });

    test('a pack log one tick late costs one log and no more: the bone of the timer burns on its tile', async () => {
        const at = (x: number) => ({ x, z: 10 });
        const ops: FmOp[] = [
            { op: 'ground-log', id: MAGIC, ...at(20) }, { op: 'arm', ...at(19) }, { op: 'pack-log', id: MAGIC, ...at(19) },
            { op: 'jogre', ...at(18) }, { op: 'ground-log', id: MAGIC, ...at(17) },
        ];
        const lie = [{ id: MAGIC, ...at(20) }, { id: OBJ_JOGRE_BONES, ...at(18) }, { id: MAGIC, ...at(17) }];
        // The first fire comes in tick 4, the timer starts in tick 6, and the pack log is due in tick 8.
        let ask = 0;
        const fires = async (lateAsk: number) => {
            ask = 0;
            const r = await playLine(ops, lie, { late: 0.5, xp: XP_90, pack: [OBJ_JOGRE_BONES, MAGIC], random: () => (ask++ === lateAsk ? 0 : 0.6) });
            return r.result.fires.map(f => `${f.op}@${f.tick}`);
        };
        expect(await fires(-1)).toEqual(['ground-log@4', 'pack-log@8', 'jogre@9', 'ground-log@12']);
        expect(await fires(3)).toEqual(['ground-log@4', 'jogre@9', 'ground-log@12']);
    });
});
