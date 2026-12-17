import { expect, test } from 'bun:test';
import { templeSpace } from '../src/quest/upass-bow';
import { templeSpaceStep } from '../src/quest/upass-temple';

// The temple loop of quest-upass.ts on a model pack: a meal every 3 ticks, every other action 1 tick.
function freeTempleSpace(pack: { id: number }[], worn: number[], meals: readonly number[]) {
    pack = [...pack];
    worn = [...worn];
    let t = 0, nextMeal = 0;
    const log: string[] = [];
    for (let i = 0; i < 3 * (pack.length + worn.length) + 6; i++) {
        const step = templeSpaceStep({ short: templeSpace(pack, worn.length + 2), pack, eatReady: t >= nextMeal, canRemove: worn.length > 0 && pack.length < 28, meals });
        log.push(step.kind);
        if (step.kind === 'done' || step.kind === 'fail') break;
        if (step.kind === 'eat') { pack.splice(pack.findIndex(p => p.id === step.id), 1); nextMeal = t + 3; }
        if (step.kind === 'remove') pack.push({ id: worn.pop()! });
        if (step.kind === 'drop') pack.splice(pack.findIndex(p => p.id === step.id), 1);
        t += step.kind === 'wait' ? Math.max(1, nextMeal - t) : 1;
    }
    return { short: templeSpace(pack, worn.length + 2), pack, worn, log, t };
}

test('temple frees reward space with every meal it holds, not 6', () => {
    // Route chain run 50007666165 seed 9 at the robes: 26 items with 15 salmon, 7 worn items besides the robes. Short 7.
    const meals = [385, 379, 373, 365, 361, 329, 333];
    const salmon = Array.from({ length: 15 }, () => ({ id: 329 }));
    const pack = [1492, 590, 995, 555, 2327, 861, 1495, 423, 2327, 2293, 426].map(id => ({ id })).concat(salmon);
    const worn = [74, 1478, 1387, 2890, 88, 1580, 1059];
    expect(pack.length).toBe(26);
    expect(templeSpace(pack, worn.length + 2)).toBe(7);
    const out = freeTempleSpace(pack, worn, meals);
    expect(out.short).toBe(0);
    // Past the last worn item a pie drops instead of a wait on the eat delay: 5 salmon and 2 pies in 21 ticks.
    expect(out.log.filter(k => k === 'eat').length).toBe(5);
    expect(out.log.filter(k => k === 'drop').length).toBe(2);
    expect(out.pack.filter(i => i.id === 329).length).toBe(10);
    expect(out.t).toBeLessThanOrEqual(21);
    // 4 salmon, 2 pies and a pizza for short 7: every meal and every pie or pizza go.
    const keep = Array.from({ length: 11 }, (_, k) => ({ id: 1601 + k }));
    const few = pack.filter(i => i.id !== 329).concat(salmon.slice(0, 4), keep);
    expect(templeSpace(few, worn.length + 2)).toBe(7);
    const out2 = freeTempleSpace(few, worn, meals);
    expect(out2.short).toBe(0);
    expect(out2.log.filter(k => k === 'eat').length).toBe(4);
    expect(out2.pack.filter(i => [329, 2327, 2293].includes(i.id))).toEqual([]);
    // One more filler item and nothing left to eat or drop: the loop reports the failure instead of waiting.
    const out3 = freeTempleSpace([...few, { id: 1700 }], worn, meals);
    expect(out3.short).toBe(1);
    expect(out3.log.at(-1)).toBe('fail');
    // No meal and nothing to drop: the loop reports the failure instead of waiting.
    expect(templeSpaceStep({ short: 1, pack: [{ id: 995 }], eatReady: true, canRemove: false, meals })).toEqual({ kind: 'fail' });
    expect(templeSpaceStep({ short: 0, pack: salmon, eatReady: true, canRemove: true, meals })).toEqual({ kind: 'done' });
    // A meal on its eat delay waits only when no worn item can come off and nothing can drop.
    expect(templeSpaceStep({ short: 1, pack: salmon, eatReady: false, canRemove: true, meals })).toEqual({ kind: 'remove' });
    expect(templeSpaceStep({ short: 1, pack: salmon, eatReady: false, canRemove: false, meals })).toEqual({ kind: 'wait' });
});
