import { describe, expect, test } from 'bun:test';
import { isContestedWait, parseWaitOffline } from '../packages/core/src/wait-offline';
import { penBusy } from '../packages/workers/src/gather/foraging';
import { cookStep, noRodText } from './ironman-cooking-specialist';

describe('the Cooking route of a new Iron Man', () => {
    const fresh = { knife: false, rod: false, fishing: 1, feathers: 0, cookingXp: 0, target: 520 };
    test('takes the knife, the feathers, the shrimps and the rod before the river', () => {
        expect(cookStep(fresh)).toBe('knife');
        expect(cookStep({ ...fresh, knife: true, feathers: 509 })).toBe('feathers');
        expect(cookStep({ ...fresh, knife: true, feathers: 510 })).toBe('shrimps');
        expect(cookStep({ ...fresh, knife: true, feathers: 510, fishing: 20 })).toBe('rod');
        expect(cookStep({ ...fresh, knife: true, feathers: 520, fishing: 20, rod: true })).toBe('river');
    });
    test('goes on at the river after a stop, and to the chickens only for a large shortfall', () => {
        const river = { ...fresh, knife: true, rod: true, fishing: 60 };
        expect(cookStep({ ...river, feathers: 250, cookingXp: 500_000 })).toBe('river');
        expect(cookStep({ ...river, feathers: 100, cookingXp: 500_000 })).toBe('feathers');
        expect(cookStep({ ...river, feathers: 0, cookingXp: 998_458 })).toBe('river');
    });
    test('leaves the pens with three loads of feathers once the time for them is over', () => {
        expect(cookStep({ ...fresh, knife: true, feathers: 65, late: true })).toBe('feathers');
        expect(cookStep({ ...fresh, knife: true, feathers: 66, late: true })).toBe('shrimps');
        expect(cookStep({ ...fresh, knife: true, rod: true, fishing: 20, feathers: 76, late: true })).toBe('river');
    });
    test('an empty rod shelf asks the runner for a logged-out wait at a contested shelf', () => {
        const line = `RESULT fail level=1 xp=0 Error: ${noRodText()}`;
        expect([parseWaitOffline(line), isContestedWait(line)]).toEqual([100, true]);
    });
});

test('a pen is left only when another player shares it and the feathers stay few', () => {
    expect(penBusy({ ticks: 250, gained: 20, rivalTicks: 200 })).toBe(true);
    expect(penBusy({ ticks: 250, gained: 20, rivalTicks: 10 })).toBe(false);
    expect(penBusy({ ticks: 250, gained: 90, rivalTicks: 250 })).toBe(false);
    expect(penBusy({ ticks: 120, gained: 0, rivalTicks: 120 })).toBe(false);
});
