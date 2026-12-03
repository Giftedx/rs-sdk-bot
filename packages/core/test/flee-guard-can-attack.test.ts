import { expect, test } from 'bun:test';
import { canAttack } from '../src/randomevents/combat';

test('the flee guard counts only NPCs that can attack: a ferry captain who talks is not an attacker', () => {
    expect(canAttack({ options: ['Talk-to'] })).toBe(false);
    expect(canAttack({ options: ['Talk-to', 'Attack'] })).toBe(true);
    expect(canAttack({ options: ['attack'] })).toBe(true);
    // Unknown options stay a threat.
    expect(canAttack({ options: [] })).toBe(true);
    expect(canAttack({})).toBe(true);
});
