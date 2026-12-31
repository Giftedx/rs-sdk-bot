import { describe, expect, test } from 'bun:test';
import { attackLineZ, entryLack, lineThreat, waitHunterAway } from '../src/combat/wild-line';

const ours = new Set(['haggisluck']), me = (worldX: number, worldZ: number) => ({ worldX, worldZ, combatLevel: 92 });
const hunter = (x: number, z: number) => ({ name: 'Hunter', x, z, combatLevel: 126 });

describe('the attack line', () => {
    test('a gap of 34 levels meets at Wilderness level 34', () => expect(attackLineZ(34)).toBe(3784));
    test('the walk that ended in a death stops before the line, not on it', () => {
        // The tiles of the account and of the hunter, tick 292 to 305 of the record.
        const way = [[3089, 3760, 3081, 3763], [3089, 3766, 3086, 3769], [3087, 3770, 3084, 3771], [3083, 3776, 3087, 3777], [3075, 3782, 3080, 3778]] as const;
        const first = way.find(([x, z, hx, hz]) => lineThreat(me(x, z), [hunter(hx, hz)], ours));
        expect(first?.[1]).toBe(3770);
        expect(lineThreat(me(3087, 3770), [hunter(3084, 3771)], ours)?.line).toBe(3784);
    });
    test('the walk home, a weaker player, an own account and a town do not start a flight', () => {
        expect(lineThreat(me(3087, 3770), [hunter(3084, 3771)], ours, false)).toBeNull();
        expect(lineThreat(me(3087, 3770), [{ ...hunter(3084, 3771), combatLevel: 58 }], ours)).toBeNull();
        expect(lineThreat(me(3087, 3800), [{ ...hunter(3084, 3801), name: 'HaggisLuck' }], ours)).toBeNull();
        expect(lineThreat({ worldX: 3094, worldZ: 3510, combatLevel: 125 }, [hunter(3094, 3511)], ours)).toBeNull();
    });
    test('past the line each player who can attack counts, also on the walk home', () => {
        expect(lineThreat(me(3067, 3790), [hunter(3072, 3784)], ours, false)?.name).toBe('Hunter');
        expect(lineThreat(me(3067, 3790), [{ ...hunter(3066, 3790), combatLevel: 70 }], ours)?.combatLevel).toBe(70);
    });
});

test('an account with no Prayer points or few Hitpoints does not go in', () => {
    expect(entryLack({ hp: 55, maxHp: 89, prayer: 99, basePrayer: 99 })).toBe('hp 55/89');
    expect(entryLack({ hp: 89, maxHp: 89, prayer: 0, basePrayer: 99 })).toBe('prayer 0/99');
    expect(entryLack({ hp: 85, maxHp: 89, prayer: 20, basePrayer: 20 })).toBeNull();
});

describe('the wait for the hunter', () => {
    const play = async (at: (ms: number) => [number, number] | null | 'silent') => {
        let t = 0, tell = (_: any[]) => {};
        const end = await waitHunterAway('Hunter', { now: () => t, follow: accept => { tell = accept; return () => {}; }, sleep: async ms => {
            t += ms;
            const where = at(t);
            if (where !== 'silent') tell(where ? [[1, 'Hunter', ...where, 0, 126]] : [[2, 'Other', 3200, 3200, 0, 3]]);
        } });
        return [end, Math.round(t / 1000)];
    };
    test('goes on a minute after he left, and his post beside the Wilderness is no absence', async () =>
        expect(await play(ms => ms < 200_000 ? [3072, 3519] : [2500, 3400])).toEqual(['away', 259]));
    test('a silent feed is no absence', async () => expect(await play(() => 'silent')).toEqual(['time', 1200]));
});
