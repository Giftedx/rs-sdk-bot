import { expect, test } from 'bun:test';
import { questFoodDefinitions, startQuestSustain } from '../../packages/core/src/sustain';
import { stoneInputLocked } from '../../packages/core/src/walk';
import { mealIds } from '../../packages/core/src/meals';

test('a slip holds cake inputs through the swim and releases on wash-up, including a repeated crossing', async () => {
    let tick = 9330, advance = () => {};
    const player = { level: 0, worldX: 2925, worldZ: 2950 };
    const gameMessages = [{ tick, type: 0, text: 'You attempt to balance on the stepping stone.' }];
    const inventory = [{ id: 1891, count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    const state = { player, gameMessages, inventory, skills: [{ name: 'Hitpoints', level: 26, baseLevel: 99 }] };
    const sends: number[] = [];
    let confirmed = 0;
    const sustain = startQuestSustain({
        tick: () => tick, sdk: { getState: () => state }, onTick: cb => { advance = cb; return () => {}; },
        direct: async () => { sends.push(tick); return { success: true }; },
    }, { food: [...mealIds()], eatAt: 45, inputLocked: stoneInputLocked, dropRetries: 2, onConsumed: () => confirmed++ });
    for (; tick < 9350; tick++) {
        if (tick === 9334) gameMessages.push({ tick, type: 0, text: 'You manage to make the jump.' },
            { tick, type: 0, text: 'You attempt to balance on the stepping stone.' });
        if (tick === 9338) gameMessages.push({ tick, type: 0, text: 'You slip and fall...' });
        if (tick === 9346) Object.assign(player, { worldX: 2931, worldZ: 2945 });
        advance();
        await Promise.resolve();
    }
    expect(sends).toEqual([]);
    gameMessages.push({ tick, type: 0, text: 'You get washed up on the side of the river.' });
    advance();
    await Promise.resolve();
    expect(sends).toEqual([9350]);
    inventory[0]!.id = 1893;
    tick++;
    advance();
    expect(confirmed).toBe(1);
    expect(sustain.failure()).toBeNull();
    sustain.stop();
});

test('a successful jump releases without a timer and an unrelated or stale fall never locks food', () => {
    const player = { level: 0, worldX: 2925, worldZ: 2948 };
    const gameMessages = [{ tick: 12, type: 0, text: 'You slip and fall...' }];
    expect(stoneInputLocked({ player: { ...player, worldX: 3000 }, gameMessages }, 13)).toBe(false);
    expect(stoneInputLocked({ player, gameMessages }, 44)).toBe(false);
    gameMessages.push({ tick: 15, type: 0, text: 'You manage to make the jump.' });
    expect(stoneInputLocked({ player, gameMessages }, 15)).toBe(false);
});

test('Shilo Village eats the food the sweep stages from the bank, not only sharks and lobsters', () => {
    // Route run 48219508467 seed 8 staged swordfish, cakes, a slice of cake and bread, then retreated at 25 of 99 HP
    // with eats=0 under the old [shark, lobster] list.
    for (const id of [373, 1891, 1895, 2309]) expect(mealIds()).toContain(id);
    for (const id of [385, 379]) expect(mealIds()).toContain(id);
    // Every id is a food the quest sustain layer knows how to eat.
    const known = questFoodDefinitions();
    for (const id of mealIds()) expect(known.has(id)).toBe(true);
});
