import { expect, test } from 'bun:test';
import { ENTRANA_VIAL_STEP, PLAN_ROWS, type RowStep } from '../ironman-live-run/plan-stages';
import { BACK_TRIES, runVialTrip, vialTrip, type VialActions, type VialTrip } from './entrana-vial';

const DRAYNOR = { x: 3092, z: 3245, level: 0 };

test('an account at the Draynor bank with no vial goes to Entrana, and one with a vial or far from the dock does not', () => {
    expect(vialTrip(DRAYNOR, 0)).toBe('trip');
    expect(vialTrip(DRAYNOR, 1)).toBe('skip');
    expect(vialTrip({ x: 3269, z: 3167, level: 0 }, 0)).toBe('skip');
    expect(vialTrip({ x: 2655, z: 3283, level: 0 }, 0)).toBe('skip');
});

test('a stopped trip leaves the island by the boat, with the vial or without it', () => {
    for (const vials of [0, 1]) {
        expect(vialTrip({ x: 2808, z: 3342, level: 0 }, vials)).toBe('leave');
        expect(vialTrip({ x: 2834, z: 3331, level: 1 }, vials)).toBe('leave');
    }
});

test('the dig-site row fetches the vial before its sweep, and no more once the quest runs', () => {
    const steps = (PLAN_ROWS['dig-site'] as { steps: RowStep[] }).steps;
    expect(steps.at(-2)).toBe(ENTRANA_VIAL_STEP);
    expect(steps.at(-1)!.text).toContain('sweep dig');
    expect(ENTRANA_VIAL_STEP.skipIfStarted).toBe('Digsite Quest');
});

/** A trip whose actions fail as often as `fails` says. The boats move the account, and `take` gives the vial. */
function world(fails: Partial<Record<'kit' | 'out' | 'take' | 'back', number>>, start: VialTrip = 'trip') {
    const calls: string[] = [], logs: string[] = [], left = { ...fails };
    let place = start, vials = 0;
    const act = (name: 'kit' | 'out' | 'take' | 'back', done: () => void) => async () => {
        calls.push(name);
        if ((left[name] ?? 0) > 0) { left[name]!--; throw Error(`${name} refused`); }
        done();
    };
    const actions: VialActions = {
        place: () => place, vials: () => vials, log: why => void logs.push(why),
        kit: act('kit', () => undefined), out: act('out', () => { place = 'leave'; }), take: act('take', () => { vials = 1; }), back: act('back', () => { place = 'skip'; }),
    };
    return { actions, calls, logs };
}

test('the trip fetches the vial and comes home', async () => {
    const w = world({});
    expect(await runVialTrip(w.actions)).toBe('vials=1');
    expect(w.calls).toEqual(['kit', 'out', 'take', 'back']);
});

test('gear that stays worn or a monk that refuses ends the step well with one line, so the sweep goes on', async () => {
    for (const [fails, calls] of [[{ kit: 1 }, ['kit']], [{ out: 1 }, ['kit', 'out']]] as const) {
        const w = world(fails);
        expect(await runVialTrip(w.actions)).toBe('no trip vials=0');
        expect(w.calls).toEqual([...calls]);
        expect(w.logs).toHaveLength(1);
    }
});

test('on the island a missing vial does not stop the way home, and the boat home is tried again', async () => {
    const w = world({ take: 1, back: BACK_TRIES - 1 });
    expect(await runVialTrip(w.actions)).toBe('vials=0');
    expect(w.calls.filter(c => c === 'back')).toHaveLength(BACK_TRIES);
    await expect(runVialTrip(world({ back: BACK_TRIES }, 'leave').actions)).rejects.toThrow('back refused');
});

test('a stop on the deck at Port Sarim only crosses the gangplank', async () => {
    expect(vialTrip({ x: 3048, z: 3231, level: 1 }, 1)).toBe('ashore');
    const w = world({}, 'ashore');
    await runVialTrip(w.actions);
    expect(w.calls).toEqual(['back']);
});
