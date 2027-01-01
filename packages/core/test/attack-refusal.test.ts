import { expect, test } from 'bun:test';
import { refusalStepSince } from '../src/attack-refusal';

test('a refused attack gives the step that ends the wait for that fight', () => {
    const refusal = (text: string, observationId = 490, sender = '') => [{ type: sender ? 2 : 0, text, sender, tick: 362, observationId }];
    const at = { cursor: 480, stateTick: 362, lastDamageTick: 361 };
    // The dying hobgoblin hit at tick 361, so the game refuses each other target up to tick 369.
    expect(refusalStepSince({ ...at, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'wait', ticks: 7 });
    expect(refusalStepSince({ ...at, stateTick: 375, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'wait', ticks: 1 });
    expect(refusalStepSince({ ...at, attackerIndex: 5788, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'fight-attacker', npcIndex: 5788 });
    expect(refusalStepSince({ ...at, messages: refusal('Someone else is fighting that.') })).toEqual({ kind: 'block', ticks: 8 });
    // An old message, another message and the words of a player are no refusal.
    expect(refusalStepSince({ ...at, messages: refusal("I'm already under attack!", 480) })).toBeNull();
    expect(refusalStepSince({ ...at, messages: refusal('Oh dear, you are low on arrows.') })).toBeNull();
    expect(refusalStepSince({ ...at, messages: refusal("I'm already under attack!", 490, 'Someone') })).toBeNull();
});
