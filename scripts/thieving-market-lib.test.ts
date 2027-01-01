import { expect, test } from 'bun:test';
import { MarketWatch } from './thieving-market-lib';

const attack = [{ text: 'Attack', opIndex: 2 }];
const foe = (index: number, x: number, z: number, more = {}) => ({ index, name: 'Knight of Ardougne', x, z, inCombat: false, healthPercent: 100, reachable: true, optionsWithIndex: attack, ...more });

/** A guard of the market at 2660,3320, and the foes that he clicks. */
function guard(npcs: () => unknown[]) {
    let t = 0, tick = () => {};
    const clicks: number[] = [];
    const session = {
        tick: () => t, onTick: (cb: () => void) => { tick = cb; return () => {}; },
        sdk: { getState: () => ({ player: { worldX: 2660, worldZ: 3320 }, nearbyNpcs: npcs() }) },
        direct: async (a: { npcIndex: number }) => { clicks.push(a.npcIndex); },
    };
    return { session: session as never, clicks, run: (ticks: number) => { for (let i = 0; i < ticks; i++) { t++; tick(); } } };
}

test('A guard of the market leaves a knight whom he cannot reach', () => {
    let reachable = true;
    const shut = () => foe(3690, 2668, 3320, { reachable }), open = foe(3667, 2647, 3314);
    const one = guard(() => [shut()]);
    new MarketWatch([one.session]).start();
    one.run(3);
    expect(one.clicks).toEqual([3690]);
    reachable = false;
    one.run(40);
    expect(one.clicks).toEqual([3690]);

    const two = guard(() => [shut(), open]);
    new MarketWatch([two.session]).start();
    two.run(3);
    expect(two.clicks).toEqual([3667]);
});
