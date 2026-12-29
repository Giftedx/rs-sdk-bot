import { expect, test } from 'bun:test';
import { LUMBRIDGE_CHURCH, prayAtChurch } from '../src/quest/helpers';

function account(points: number, base = 47) {
    const calls: string[] = [];
    let left = points;
    const altar = { id: 409, x: 3243, z: 3207, name: 'Altar' };
    const q = {
        s: { sdk: { getSkill: () => ({ baseLevel: base }) } },
        st: () => ({ prayers: { prayerPoints: left } }),
        T: () => 0,
        guard: async () => {},
        findLoc: (pred: (l: any) => boolean) => [{ ...altar, id: 1 }, altar].find(pred),
        opIndex: () => 1,
        opLoc: async (l: any) => { calls.push(`pray ${l.id}`); left = base; },
        waitUntil: async () => {},
    };
    const walk = async (_: string, to: { x: number; z: number }[]) => { calls.push(`walk ${to[0]!.x},${to[0]!.z}`); };
    return { q, walk, calls };
}

test('the bot prays in the church when too few points are left for the fight', async () => {
    const a = account(25);
    expect(await prayAtChurch(a.q, LUMBRIDGE_CHURCH, 40, a.walk)).toBe(true);
    expect(a.calls).toEqual(['walk 3243,3208', 'pray 409']);
});

test('the bot does not leave its way with enough points, or with full points at a low level', async () => {
    for (const a of [account(40), account(20, 20)]) {
        expect(await prayAtChurch(a.q, LUMBRIDGE_CHURCH, 40, a.walk)).toBe(false);
        expect(a.calls).toEqual([]);
    }
});
