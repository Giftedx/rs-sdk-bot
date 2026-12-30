// The tools of the start kit that a death can take (strict-start.ts prints the kit), and the way to a new one: the nearest
// ground spawn or shop, on the account's own coins. A row that finds no such tool in the pack and the bank calls replaceTool.
import { accountOf, getWorld } from '../../../core/src/bot';
import { gatherItems } from '../../../core/src/gather';
import { openTiles } from '../../../core/src/gather/sources';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { offMap, sellersByDistance } from '../../../core/src/shop-index';
import { spawnsByDistance } from '../../../core/src/spawn-index';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { MINING_PICKAXES_DESC, WOODCUTTING_AXES_DESC } from './tools';

/** `ids`: every item that does the job, best first. `replace`: the cheapest one, with its name in the shop index. */
export const START_TOOLS = {
    pickaxe: { ids: MINING_PICKAXES_DESC, replace: 1265, item: 'bronze_pickaxe' },
    axe: { ids: WOODCUTTING_AXES_DESC, replace: 1351, item: 'bronze_axe' },
    tinderbox: { ids: [590], replace: 590, item: 'tinderbox' },
    hammer: { ids: [2347], replace: 2347, item: 'hammer' },
    knife: { ids: [946], replace: 946, item: 'knife' },
} as const satisfies Record<string, { ids: readonly number[]; replace: number; item: string }>;
export type StartTool = keyof typeof START_TOOLS;

/** Coins that pay each tool in each shop. The caller takes them from the bank: with none, only a spawn is left. */
export const TOOL_COINS = 30;
const COINS = 995, SHOP_TRIES = 3;

// The straight line ignores the sea and the desert heat, so a place there counts only for an account that is there.
const AWAY = [{ x0: 2740, x1: 2975, z0: 2880, z1: 3239 }, { x0: 3130, x1: 3520, z0: 2750, z1: 3116 }];
const awayAt = (t: Tile) => AWAY.findIndex(b => t.x >= b.x0 && t.x <= b.x1 && t.z >= b.z0 && t.z <= b.z1);
/** A cave lies 6,400 tiles north of the ground above it: Nurmof's shop is under Falador. */
const ground = (z: number) => z > 6400 ? z - 6400 : z;

export type ToolSource = { how: 'spawn'; tile: Tile } | { how: 'shop'; tile: Tile; npc: string };
/** The places of one new tool, nearest first by the straight line. The gather takes a farther spawn itself, so one entry stands for all. */
export function toolSources(tool: StartTool, at: Tile, coins: number): ToolSource[] {
    const { replace, item } = START_TOOLS[tool];
    const far = (a: { tile: Tile }) => Math.max(Math.abs(a.tile.x - at.x), Math.abs(ground(a.tile.z) - ground(at.z)));
    const open = (t: Tile) => !offMap(t) && openTiles([t]).length > 0 && (awayAt(t) < 0 || awayAt(t) === awayAt(at));
    const spawn = spawnsByDistance(replace, at).find(open);
    const shops = coins < 1 ? [] : sellersByDistance(item, at).filter(s => open(s.tile)).sort((a, b) => far(a) - far(b)).slice(0, SHOP_TRIES);
    return [
        ...(spawn ? [{ how: 'spawn' as const, tile: spawn }] : []),
        ...shops.map(s => ({ how: 'shop' as const, tile: s.tile, npc: s.npc })),
    ].sort((a, b) => far(a) - far(b));
}

export interface ToolTrip {
    gather: (id: number) => Promise<string | null>;
    walk: (to: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }>;
}

/** True when the pack or the hand holds the tool. */
export const toolHeld = (s: Session, tool: StartTool): boolean =>
    START_TOOLS[tool].ids.some(id => countById(s.sdk.getInventory(), id) > 0 || s.sdk.getEquipment().some(e => e.id === id));

/**
 * Gets a new tool for one that a death took, and leaves it in the pack. The bank is shut and has none. A place that fails (a
 * rival took the spawn, an empty shelf) gives way to the next one. Throws with each refusal when all of them fail.
 */
export async function replaceTool(s: Session, tool: StartTool, trip?: ToolTrip): Promise<void> {
    if (toolHeld(s, tool)) return;
    const { replace } = START_TOOLS[tool], start = s.tick(), refused: string[] = [];
    const go: ToolTrip = trip ?? await (async () => {
        const world = await getWorld();
        return { gather: id => gatherItems(s, world, [{ id, count: 1, how: 'spawn' }]), walk: to => goTo(s, world, to, accountOf(s), { legTimeoutTicks: 120 }) };
    })();
    const p = s.sdk.getState()!.player!;
    const sources = toolSources(tool, { x: p.worldX, z: p.worldZ, level: p.level }, countById(s.sdk.getInventory(), COINS));
    for (const source of sources) {
        const why = source.how === 'spawn' ? await go.gather(replace).catch(String) : await buy(s, source, replace, go).catch(String);
        const ok = toolHeld(s, tool);
        console.log(`START_TOOL ${JSON.stringify({ tool, id: replace, how: source.how, at: `${source.tile.x},${source.tile.z},${source.tile.level}`, ok, ...(ok ? {} : { why }), ticks: s.tick() - start })}`);
        if (ok) return;
        refused.push(`${source.how} ${source.tile.x},${source.tile.z}: ${why}`);
    }
    throw Error(`no new ${tool}: ${refused.join('; ') || 'no spawn and no shop'}`);
}

async function buy(s: Session, shop: ToolSource & { how: 'shop' }, id: number, go: ToolTrip): Promise<string | null> {
    const walked = await go.walk(shop.tile);
    if (!walked.ok) return walked.detail ?? walked.reason ?? 'no way';
    const open = await s.bot.openShop(new RegExp(`^${shop.npc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
    if (!open.success) return open.message ?? 'shop did not open';
    try {
        const row = s.sdk.getState()?.shop?.shopItems.find(i => i.id === id && i.count > 0);
        if (!row) return 'empty shelf';
        const got = await s.bot.buyFromShop(row, 1);
        return got.success ? null : got.message ?? 'refused';
    } finally { await s.bot.closeShop(); }
}
