import { expect, test } from 'bun:test';
import { packObserved, setEquipmentObserved } from '../src/container-observation';

test('an empty pack is known once the worn items came', () => {
    // extra:rune-pickaxe-row-yanille started with an empty pack: a wait for an item in the pack held the bank open
    // for its whole 10 ticks.
    const client = {};
    expect(packObserved(client, 0)).toBe(false);
    expect(packObserved(client, 3)).toBe(true);
    setEquipmentObserved(client, true);
    expect(packObserved(client, 0)).toBe(true);
    setEquipmentObserved(client, false);
    expect(packObserved(client, 0)).toBe(false);
    expect(packObserved(undefined, 0)).toBe(false);
});
