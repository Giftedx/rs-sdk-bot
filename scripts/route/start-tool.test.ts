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
