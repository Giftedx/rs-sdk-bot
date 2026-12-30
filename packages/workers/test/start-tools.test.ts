import { expect, test } from 'bun:test';
import { START_TOOLS, replaceTool, toolSources, type StartTool } from '../src/gather/start-tools';

const FALADOR = { x: 2965, z: 3378, level: 0 }, LUMBRIDGE = { x: 3222, z: 3222, level: 0 };

function session(o: { coins?: number; worn?: number[]; shelf?: number } = {}) {
    const inventory = o.coins ? [{ id: 995, count: o.coins, slot: 0 }] : [] as { id: number; count: number; slot: number }[];
    const calls: string[] = [];
    let shop: { shopItems: { id: number; count: number }[] } | undefined;
    const s: any = {
        name: 'test', tick: () => 0,
        sdk: {
            getInventory: () => inventory, getEquipment: () => (o.worn ?? []).map(id => ({ id, slot: 3 })),
            getState: () => ({ player: { worldX: FALADOR.x, worldZ: FALADOR.z, level: 0 }, shop }),
        },
        bot: {
            openShop: async (npc: RegExp) => { calls.push(`open ${npc.source}`); shop = { shopItems: [{ id: 1265, count: o.shelf ?? 5 }] }; return { success: true }; },
            buyFromShop: async (row: { id: number }) => { calls.push(`buy ${row.id}`); inventory.push({ id: row.id, count: 1, slot: 1 }); return { success: true }; },
            closeShop: async () => { calls.push('close'); shop = undefined; },
        },
    };
    return { s, calls, inventory };
}

test('a lost pickaxe comes from the spawn beside the Falador east bank, on the way to the Dwarven Mine', async () => {
    expect(toolSources('pickaxe', FALADOR, 0)[0]).toEqual({ how: 'spawn', tile: { x: 3009, z: 3342, level: 0 } });
    const { s, calls, inventory } = session();
    await replaceTool(s, 'pickaxe', { gather: async id => { inventory.push({ id, count: 1, slot: 1 }); return null; }, walk: async () => ({ ok: true }) });
    expect(inventory.map(i => i.id)).toEqual([1265]);
    expect(calls).toEqual([]);
});

test('a taken spawn sends the account to a shop, and only with coins', async () => {
    const trip = { gather: async () => 'spawn taken', walk: async () => ({ ok: true }) };
    const rich = session({ coins: 30 });
    await replaceTool(rich.s, 'pickaxe', trip);
    expect(rich.calls).toContain('buy 1265');
    expect(rich.calls.at(-1)).toBe('close');
    const poor = session();
    await expect(replaceTool(poor.s, 'pickaxe', trip)).rejects.toThrow('no new pickaxe: spawn 3009,3342: spawn taken');
    await expect(replaceTool(session({ coins: 30, shelf: 0 }).s, 'pickaxe', trip)).rejects.toThrow('empty shelf');
});

test('no trip leads into the Wilderness, over the sea or into the desert', () => {
    const shops = (at: typeof FALADOR) => toolSources('pickaxe', at, 30).flatMap(p => p.how === 'shop' ? [p.npc] : []);
    expect(shops(FALADOR)[0]).toBe('Nurmof');
    expect(shops({ x: 3253, z: 3420, level: 0 })).toEqual(['Bob', 'Drogo dwarf', 'Nurmof']);
    // On Karamja the shops there are the near ones.
    expect(shops({ x: 2852, z: 2955, level: 0 })[0]).toBe('Obli');
});

test('a held or worn tool of any tier needs no new one', async () => {
    const trip = { gather: async () => { throw Error('no trip'); }, walk: async () => { throw Error('no trip'); } };
    await replaceTool(session({ worn: [1275] }).s, 'pickaxe', trip);
});

test('each tool of the start kit has a second source', () => {
    for (const tool of Object.keys(START_TOOLS) as StartTool[])
        for (const at of [FALADOR, LUMBRIDGE]) expect(toolSources(tool, at, 30).length).toBeGreaterThan(1);
});
