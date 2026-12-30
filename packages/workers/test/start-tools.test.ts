import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { START_TOOLS, lostTool, replaceTool, toolSources, type StartTool } from '../src/gather/start-tools';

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

/** The stops of the row scripts for want of a tool of the start kit. The row runner gets the tool and plays the step again. */
const STOPS: [file: string, text: string, tool: StartTool][] = [
    ['scripts/route/steel-nails.ts', 'no pickaxe in the bank', 'pickaxe'],
    ['scripts/route/bronze-wire.ts', 'no pickaxe in the bank', 'pickaxe'],
    ['scripts/route/morytania-prep.ts', 'no pickaxe in the bank', 'pickaxe'],
    ['scripts/route/rune-axe.ts', 'no pickaxe in pack, worn, or bank', 'pickaxe'],
    ['scripts/route/crest-prep.ts', 'missing pickaxe in bank', 'pickaxe'],
    ['scripts/generated/quest-mdaughter.ts', 'no pickaxe for the Ancient Rock', 'pickaxe'],
    ['scripts/generated/quest-favour.ts', 'no pickaxe for the steel bars', 'pickaxe'],
    ['packages/workers/src/gather/mining.ts', 'no usable pickaxe in pack, worn, or bank', 'pickaxe'],
    ['packages/workers/src/gather/mining.ts', 'no eligible owned native pickaxe', 'pickaxe'],
    ['scripts/route/fm-unlock.ts', 'no axe in the pack or the bank', 'axe'],
    ['scripts/route/arrows-own.ts', 'no woodcutting axe in pack, worn, or bank', 'axe'],
    ['scripts/generated/quest-zanaris.ts', 'no bronze axe', 'axe'],
    ['packages/workers/src/gather/woodcutting.ts', 'No owned woodcutting axe in Edgeville bank', 'axe'],
    ['scripts/route/morytania-prep.ts', 'no hammer in bank', 'hammer'],
    ['scripts/route/rune-axe.ts', 'no hammer in pack or bank', 'hammer'],
    ['packages/workers/src/bank-artisan/smithing.ts', 'no hammer in pack, worn or bank', 'hammer'],
    ['scripts/route/fm-unlock.ts', 'no tinderbox in the pack or the bank', 'tinderbox'],
    ['packages/workers/src/bank-artisan/firemaking.ts', 'site requires an owned tinderbox', 'tinderbox'],
    ['packages/workers/src/bank-artisan/firemaking.ts', 'tinderbox unaffordable: budget', 'tinderbox'],
    ['packages/workers/src/bank-artisan/firemaking.ts', 'tinderbox shop observed empty', 'tinderbox'],
    ['scripts/generated/woodcutting.ts', 'needs a tinderbox in the pack or the site bank', 'tinderbox'],
    ['packages/workers/src/gather/knife-reset.ts', 'needs knife and normal logs', 'knife'],
    ['packages/workers/src/gather/fishing.ts', 'knife fishing needs a knife and logs', 'knife'],
    ['packages/workers/src/quest/legends-prep.ts', 'no slash weapon or knife in bank or worn', 'knife'],
    ['scripts/route/lundail-laws.ts', 'no slash weapon or knife in the bank or worn', 'knife'],
    ['scripts/generated/quest-magearena.ts', 'web: no knife', 'knife'],
    ['scripts/generated/quest-ahoy.ts', 'no bucket for the slime', 'bucket'],
    ['packages/workers/src/bank-artisan/crafting-production.ts', 'no soft clay progress: owned bucket missing', 'bucket'],
    ['packages/workers/src/bank-artisan/firemaking.ts', 'tinderbox or log missing from pack', 'tinderbox'],
    ['packages/workers/src/bank-artisan/fletching.ts', 'shafts owned knife required', 'knife'],
    ['packages/workers/src/gather/fishing.ts', 'knife and normal log required for 3-tick reset', 'knife'],
    ['packages/workers/src/gather/mining.ts', 'native eligible owned pickaxe required', 'pickaxe'],
    ['packages/workers/src/gather/woodcutting.ts', 'supply owned or shop axe required', 'axe'],
    ['packages/workers/src/gather/woodcutting.ts', 'oak needs owned usable axe', 'axe'],
    ['packages/workers/src/quest/cook-job.ts', 'Cook wear-pickaxe route needs one bronze pickaxe in the pack', 'pickaxe'],
    ['scripts/generated/quest-legends.ts', 'axe, machete or notes missing', 'axe'],
    ['scripts/generated/quest-vampire.ts', 'Vampire requires hammer and garlic', 'hammer'],
    ['scripts/route/ensure-knife.ts', 'could not pick up Lumbridge knife', 'knife'],
    ['scripts/route/steel-nails.ts', 'no hammer in the Falador General Store', 'hammer'],
    ['scripts/route/bronze-wire.ts', 'no hammer in stock at', 'hammer'],
];

test('the row runner reads the missing tool in each stop of a row script', () => {
    for (const [file, text, tool] of STOPS) {
        expect([file, readFileSync(join(import.meta.dir, '../../..', file), 'utf8').includes(text)]).toEqual([file, true]);
        expect([text, lostTool(`RESULT fail x Error: ${text}`)]).toEqual([text, tool]);
    }
});

test('a bank trip that is short of a tool names it by its id', () => {
    expect(lostTool('RESULT fail bank withdraw short on item 1265  xp= at=2945,3368,0 ticks=663')).toBe('pickaxe');
    expect(lostTool('RESULT fail bank withdraw short on item 590  xp= at=2945,3368,0 ticks=529')).toBe('tinderbox');
    expect(lostTool('RESULT fail river trout: no item 590  xp= at=2615,3332,0 ticks=48')).toBe('tinderbox');
    expect(lostTool('RESULT fail bank withdraw short on item 12650')).toBeUndefined();
    // The two wordings of the fishing trips. The knife of their three-tick reset is the start tool that they take from the bank.
    const ids: [file: string, text: string][] = [
        ['packages/workers/src/gather/fishing.ts', 'missing owned stock ${id}'],
        ['packages/workers/src/gather/fishing.ts', 'next acquisition: item ${id} needs ${n}, bank holds ${bankCount(id)}'],
    ];
    for (const [file, text] of ids) {
        expect([file, readFileSync(join(import.meta.dir, '../../..', file), 'utf8').includes(text)]).toEqual([file, true]);
        const says = (id: number) => 'RESULT fail Error: ' + text.replaceAll('${id}', String(id));
        expect([text, lostTool(says(946)), lostTool(says(1265)), lostTool(says(9460))]).toEqual([text, 'knife', 'pickaxe', undefined]);
    }
    // The quest sweep names each item that it lacks and cannot buy.
    expect(lostTool('RESULT fail quest-sweep merlin missing 1893:2,590:1 (unsold; others in shops)')).toBe('tinderbox');
    expect(lostTool('RESULT fail quest-sweep horror missing 4587:1 (unsold; others in shops)')).toBeUndefined();
    expect(lostTool('RESULT fail quest-sweep merlin missing 590:1 (unsold; others in shops)')).toBe('tinderbox');
    expect(lostTool('RESULT fail Error: no item of 1275/1271/1273/1269/1267/1265 in the pack, the worn items or the bank')).toBe('pickaxe');
    expect(lostTool('RESULT fail Error: no item of 1333/1329 in the pack, the worn items or the bank')).toBeUndefined();
    expect(lostTool('RESULT fail bank withdraw short on item 1580')).toBeUndefined();
});

test('a stop with another cause names no tool', () => {
    for (const text of ['RESULT ok smith-unlock', 'RESULT fail pickaxe withdraw refused', 'RESULT fail no rune axe on the shelf',
        'RESULT fail no knife reset for fishing fly', 'RESULT fail no new pickaxe: spawn 3009,3342: spawn taken', 'RESULT fail the pack has no rune pickaxe',
        'RESULT fail Hetty carry checkpoint needs at most one bronze pickaxe in the entry pack', 'RESULT fail smith refused: pack needs 14 free slots plus a hammer slot', 'RESULT fail missing 995:96160 to buy 1933,1275']) expect([text, lostTool(text)]).toEqual([text, undefined]);
});
