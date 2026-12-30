import { expect, test } from 'bun:test';
import { GuardHedge, StyleArms } from '../src/pvp/pk-read';

test('StyleArms starts on avoid and stays there while its attacks are not guarded', () => {
    const arms = new StyleArms();
    expect(arms.pick(() => 0.5)).toBe('avoid');
    for (let i = 0; i < 10; i++) arms.record('avoid', false);
    expect(arms.pick(() => 0.5)).toBe('avoid');
});

test('StyleArms moves to into when avoid meets the overhead, and back when into does', () => {
    const arms = new StyleArms();
    for (let i = 0; i < 4; i++) arms.record('avoid', true);
    expect(arms.pick(() => 0.5)).toBe('into');
    for (let i = 0; i < 8; i++) arms.record('into', true);
    for (let i = 0; i < 3; i++) arms.record('avoid', false);
    expect(arms.pick(() => 0.5)).toBe('avoid');
});

test('StyleArms tries the other way on one draw in ten', () => {
    const arms = new StyleArms();
    expect(arms.pick(() => 0.05)).toBe('into');
});

test('GuardHedge takes the rule that reads the opponent, and stays mixed against one that reads it back', () => {
    let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const fixed = new GuardHedge(); let met = 0;
    for (let i = 0; i < 100; i++) { const came = i % 2 ? 'melee' : 'ranged', advice = { held: i % 2 ? 'ranged' : 'melee', turn: came } as const; if (fixed.pick(advice, rand) === came) met++; fixed.score(advice, came); }
    expect(met).toBeGreaterThan(85);
    // An opponent that always comes with the style of the rule that has the least weight: half of its attacks still meet it.
    const mixed = new GuardHedge(); let kept = 0, last = { turn: 0, stay: 0 };
    for (let i = 0; i < 400; i++) { const advice = { turn: 'melee', stay: 'ranged' } as const; const came = last.turn < last.stay ? 'ranged' : 'melee'; if (mixed.pick(advice, rand) === came) kept++; last[came === 'melee' ? 'turn' : 'stay']++; mixed.score(advice, came); }
    expect(kept / 400).toBeGreaterThan(0.4);
});
