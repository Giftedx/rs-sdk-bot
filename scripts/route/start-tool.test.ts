import { expect, test } from 'bun:test';
import { bankTakes, startTool } from './start-tool';

const COINS = 995, PICKAXE = 1265;

test('the bank gives the tool itself, else the coins of a shop, and no coin that the pack has', () => {
    expect(bankTakes('pickaxe', [{ id: PICKAXE, count: 1 }, { id: COINS, count: 900 }], 0)).toEqual([{ id: PICKAXE, amount: 1 }]);
    expect(bankTakes('pickaxe', [{ id: COINS, count: 900 }], 12)).toEqual([{ id: COINS, amount: 18 }]);
    expect(bankTakes('pickaxe', [{ id: COINS, count: 4 }], 0)).toEqual([{ id: COINS, amount: 4 }]);
    expect(bankTakes('pickaxe', [{ id: COINS, count: 900 }], 30)).toEqual([]);
});

test('an account that reaches no bank still takes the tool of a spawn, and a held tool needs no trip', async () => {
    const inventory: { id: number; count: number; slot: number }[] = [];
    let banks = 0;
    const s: any = {
        name: 'test', tick: () => 0,
        sdk: { getInventory: () => inventory, getEquipment: () => [], getState: () => ({ player: { worldX: 2965, worldZ: 3378, level: 0 } }) },
    };
    const trip = { gather: async (id: number) => { inventory.push({ id, count: 1, slot: 0 }); return null; }, walk: async () => ({ ok: true }) };
    const noBank = async () => { banks++; throw Error('PLAN_ROW_BANK no reachable funding bank'); };
    await startTool(s, 'pickaxe', noBank, trip);
    expect(inventory.map(i => i.id)).toEqual([PICKAXE]);
    await startTool(s, 'pickaxe', noBank, trip);
    expect(banks).toBe(1);
});

/** An open bank with 900 coins and no tool, and a pack of 28 slots that refuses a 29th item, as the server does. */
function bankSession(ids: number[]) {
    const pack = ids.map((id, slot) => ({ id, count: 1, slot }));
    let open = true;
    const free = () => [...Array(28).keys()].find(slot => !pack.some(i => i.slot === slot));
    let tick = 0;
    const add = (id: number, count: number) => {
        const stack = id === COINS ? pack.find(i => i.id === id) : undefined;
        if (stack) { stack.count += count; return true; }
        const slot = free();
        if (slot === undefined) return false;
        pack.push({ id, count, slot });
        return true;
    };
    const bank = { get isOpen() { return open; }, items: [{ id: COINS, count: 900, slot: 0 }] };
    const s: any = {
        name: 'test', tick: () => tick, bankObservation: () => ({ generation: 1, items: bank.items }),
        sdk: { getInventory: () => pack, getEquipment: () => [], getState: () => ({ player: { worldX: 2965, worldZ: 3378, level: 0 }, inventory: pack, bank }) },
        onTick: (cb: () => void) => { const timer = setInterval(() => { tick++; cb(); }, 1); return () => clearInterval(timer); },
        bot: { closeBank: async () => { open = false; } },
        direct: async (a: { type: string; slot: number; amount: number }) => {
            if (a.type === 'bankDeposit') {
                const id = pack.find(i => i.slot === a.slot)!.id;
                for (let k = pack.length - 1; k >= 0; k--) if (pack[k]!.id === id) pack.splice(k, 1);
            } else if (a.type === 'bankWithdraw') add(bank.items[0]!.id, a.amount);
        },
    };
    const trip = { gather: async (id: number) => add(id, 1) ? null : 'pack full', walk: async () => ({ ok: true }) };
    return { s, trip, has: (id: number) => pack.some(i => i.id === id) };
}

const SINGLES = Array.from({ length: 28 }, (_, k) => 2000 + k);

for (const used of [28, 27]) test(`a pack with ${used} single items gets room for the coins and for the tool`, async () => {
    const { s, trip, has } = bankSession(SINGLES.slice(0, used));
    await startTool(s, 'pickaxe', async () => {}, trip);
    expect([has(COINS), has(PICKAXE)]).toEqual([true, true]);
});

test('runes and the other start tools stay in a full pack', async () => {
    const { s, trip, has } = bankSession([...SINGLES.slice(0, 24), 556, 563, 1351, 590]);
    await startTool(s, 'pickaxe', async () => {}, trip);
    expect([556, 563, 1351, 590, PICKAXE].map(has)).toEqual([true, true, true, true, true]);
    expect(SINGLES.slice(0, 24).filter(has)).toHaveLength(22);
});
