import { expect, test } from 'bun:test';
import { exitsToArdougne } from '../../packages/workers/src/quest/troll-rocks';
import { bakerBread, deathKit, eadgarPrepBuys, PINEAPPLE, TRIP_COINS, VODKA } from './eadgar-prep';

const own = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

test('the trip buys the Grand Tree items of both quests and the bread that Death Plateau is short of', () => {
    expect(eadgarPrepBuys(own({ 995: 15_060, 2309: 6 }), 'not started')).toEqual([
        { id: 2309, count: 4 }, { id: VODKA, count: 1 }, { id: PINEAPPLE, count: 1 }, { id: 2028, count: 1 },
    ]);
    expect(eadgarPrepBuys(own({ 995: 15_060, 2309: 10, 2028: 1, [VODKA]: 1 }), 'not started')).toEqual([{ id: PINEAPPLE, count: 1 }]);
});

test('no trip with the kit owned, with too few coins, or after Death Plateau started', () => {
    expect(eadgarPrepBuys(own({ 995: 15_060, [VODKA]: 1, [PINEAPPLE]: 1 }), 'not started')).toEqual([]);
    expect(eadgarPrepBuys(own({ 995: TRIP_COINS - 1 }), 'not started')).toEqual([]);
    for (const death of ['started', 'complete', 'unknown', undefined]) expect(eadgarPrepBuys(own({ 995: 15_060 }), death)).toEqual([]);
});

test('the Grand Tree bank fills the Death Plateau kit up to its stock, with runes only when Falador Teleport is castable', () => {
    const bank = own({ 995: 14_560, 2309: 6, 333: 298, 2351: 118, 563: 58, 556: 85, 555: 1 });
    expect(deathKit(own({ 995: 416, 2309: 4, 2028: 1 }), bank, 99)).toEqual([
        { id: 2309, amount: 6 }, { id: 333, amount: 10 }, { id: 2351, amount: 1 }, { id: 995, amount: 284 },
        { id: 563, amount: 2 }, { id: 556, amount: 6 }, { id: 555, amount: 1 },
    ]);
    // The laws that later quests and rows hold stay in the bank.
    expect(deathKit(own({}), bank, 99, 57).find((r) => r.id === 563)?.amount).toBe(1);
    expect(deathKit(own({}), bank, 99, 58).some((r) => r.id === 563)).toBe(false);
    expect(deathKit(own({ 995: 700, 2309: 10, 333: 10, 2351: 1 }), bank, 36)).toEqual([]);
});

test('Troll Stronghold ends in Ardougne only with both items banked and Eadgar\'s Ruse next', () => {
    expect(exitsToArdougne('eadgar', own({ [VODKA]: 1, [PINEAPPLE]: 1 }))).toBe(true);
    expect(exitsToArdougne('eadgar', own({ [VODKA]: 1 }))).toBe(false);
    expect(exitsToArdougne('eadgar', null)).toBe(false);
    expect(exitsToArdougne('trolllove', own({ [VODKA]: 1, [PINEAPPLE]: 1 }))).toBe(false);
});

/** A shelf that holds `shelf` loaves and gets one each 100 ticks. `taken`: the loaves that other players take in each wait. */
function baker(shelf: number, o: { pack?: number; taken?: number; clock?: boolean } = {}) {
    const waits: number[] = [];
    let pack = o.pack ?? 0, visits = 0;
    return {
        waits, visits: () => visits,
        held: () => pack,
        buy: async (count: number) => { visits++; const n = Math.min(count, shelf); shelf -= n; pack += n; },
        wait: async (ticks: number) => {
            if (o.clock === false) return false;
            waits.push(ticks);
            shelf = Math.max(0, shelf + Math.floor(ticks / 100) - (o.taken ?? 0));
            return true;
        },
    };
}

test('a short bread shelf fills while the account is logged out, and no other shop is visited', async () => {
    const short = baker(4);
    expect(await bakerBread(short, 7)).toEqual({ short: 0, waits: 1 });
    expect(short.waits).toEqual([310]);
    const empty = baker(0);
    expect(await bakerBread(empty, 7)).toEqual({ short: 0, waits: 1 });
    expect(empty.waits).toEqual([710]);
});

test('a full bread shelf needs no wait', async () => {
    const full = baker(10);
    expect(await bakerBread(full, 7)).toEqual({ short: 0, waits: 0 });
    expect(full.visits()).toBe(1);
});

test('the bread stop ends short with no clock for a wait, and after three waits at a shelf that others empty', async () => {
    expect(await bakerBread(baker(4, { clock: false }), 7)).toEqual({ short: 3, waits: 0 });
    const camped = baker(4, { taken: 99 });
    expect(await bakerBread(camped, 7)).toEqual({ short: 3, waits: 3 });
});
