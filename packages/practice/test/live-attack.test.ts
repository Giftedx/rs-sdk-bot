import { beforeEach, expect, test } from 'bun:test';
import { armAttacks, attackRuns, attackTicks, GONE, type Attack, type AttackWorld, type Target } from '../src/live-attack';

const ATTACK: Attack = { at: 100, x: 3226, z: 3745, l: 0, n: 10, p: [[90, 0, 9, 0, 2, 3, 0, 8, GONE, GONE]], hits: [[3, 24], [7, 35]], holds: [[3, 5]] };
const seen: string[] = [];
const world: AttackWorld = {
    show: (id, combat, x, z) => { seen.push(`show ${id} ${combat} ${x},${z}`); },
    move: (id, x, z) => { seen.push(`move ${id} ${x},${z}`); },
    hide: id => { seen.push(`hide ${id}`); },
    hit: (account, damage, id) => { seen.push(`hit ${account} ${damage} by ${id}`); },
    hold: (account, ticks) => { seen.push(`hold ${account} ${ticks}`); },
};
const us = (playtime: number, more: Partial<Target> = {}): Target => ({ username: 'aiob_7', playtime, x: 3226, z: 3745, level: 0, hp: 60, ...more });
beforeEach(() => { seen.length = 0; armAttacks('Aiob_7', 1_000, [ATTACK]); });

test('the attacker walks into view, then hits and holds the account at the live ticks', () => {
    const step = attackTicks(world);
    step([us(1_099)]);
    expect(seen).toEqual([]);
    for (let t = 0; t <= 19; t++) step([us(1_100 + t)]);
    expect(seen[0]).toBe('show 99000 90 3235,3745');
    expect(seen.indexOf('move 99000 3229,3745')).toBeLessThan(seen.indexOf('hit aiob_7 24 by 99000'));
    expect(seen.filter(s => /^h/.test(s))).toEqual(['hold aiob_7 5', 'hit aiob_7 24 by 99000', 'hit aiob_7 35 by 99000', 'hide 99000']);
    expect(attackRuns('aiob_7')).toEqual([{ at: 100, hits: 2, ticks: 19, end: 'survived' }]);
    step([us(1_300)]);
    expect(attackRuns('aiob_7')).toHaveLength(1);
});

test('the attack follows the account, and loses it after a logout, a teleport or a way out of the Wilderness', () => {
    for (const gone of [[], [us(1_102, { x: 3260 })], [us(1_102, { z: 3519 })]]) {
        seen.length = 0;
        armAttacks('aiob_7', 1_000, [ATTACK]);
        const step = attackTicks(world);
        step([us(1_100)]);
        step([us(1_101, { x: 3228 })]);
        expect(seen.at(-1)).toBe('move 99000 3237,3745');
        step(gone);
        expect(seen.at(-1)).toBe('hide 99000');
        expect(attackRuns('aiob_7')[0]!.end).toBe('escaped');
    }
});

test('it waits for the account to come near the live place, and a dead account takes no more hits', () => {
    const step = attackTicks(world);
    step([us(1_200, { x: 3100, z: 3500 })]);
    step([us(1_201, { x: 2998, z: 3933 })]);
    expect(seen).toEqual([]);
    step([us(1_202)]);
    step([us(1_203, { hp: 0 })]);
    expect(attackRuns('aiob_7')).toEqual([{ at: 202, hits: 0, ticks: 1, end: 'killed' }]);
});
