// The tools of the start kit that a death can take (strict-start.ts prints the kit), and the way to a new one: the nearest
// ground spawn or shop, on the account's own coins. A row that passes a source on its way calls replaceTool itself. For each
// other stop, the row runner reads the tool with lostTool, plays scripts/route/start-tool.ts and then the step again.
import { accountOf, getWorld } from '../../../core/src/bot';
import { gatherItems, openTiles } from '../../../core/src/gather';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { offMap, sellersByDistance } from '../../../core/src/shop-index';
import { spawnsByDistance } from '../../../core/src/spawn-index';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { MINING_PICKAXES_DESC, WOODCUTTING_AXES_DESC } from './tools';

/**
 * `ids`: every item that does the job, best first. `replace`: the cheapest one, with its name in the shop index. `stop`: the
 * words of a row script that ends because the account has none.
 */
export const START_TOOLS = {
    pickaxe: { ids: MINING_PICKAXES_DESC, replace: 1265, item: 'bronze_pickaxe', stop: /\b(?:no|missing) (?:usable |eligible owned native )?pickaxe\b/i },
    axe: { ids: WOODCUTTING_AXES_DESC, replace: 1351, item: 'bronze_axe', stop: /\bno (?:(?:owned )?woodcutting |bronze )?axe\b/i },
    tinderbox: { ids: [590], replace: 590, item: 'tinderbox', stop: /\b(?:no|an owned|needs a) tinderbox\b|\btinderbox (?:unaffordable|shop observed empty)\b/i },
    hammer: { ids: [2347], replace: 2347, item: 'hammer', stop: /\bno hammer in (?:the )?(?:pack|bank|Falador General Store|stock at)\b/i },
    knife: { ids: [946], replace: 946, item: 'knife', stop: /\bno (?:slash weapon or )?knife\b(?! reset)|\bcould not pick up Lumbridge knife\b/i },
    bucket: { ids: [1925], replace: 1925, item: 'bucket_empty', stop: /\bno bucket for\b/i },
} as const satisfies Record<string, { ids: readonly number[]; replace: number; item: string; stop: RegExp }>;
export type StartTool = keyof typeof START_TOOLS;
const TOOLS = Object.keys(START_TOOLS) as StartTool[];
/** The words that name a missing tool in the same way for each tool: "missing knife", "needs an axe", "requires hammer and", "owned bucket missing", "pickaxe required". */
const LACKS = Object.fromEntries(TOOLS.map(t => [t, new RegExp(`\\b(?:missing|needs|requires) (?:(?:an?|one|bronze|owned|usable) )*${t}\\b|\\b${t}\\b[^:;.]{0,40}\\b(?:missing|required|absent)\\b`, 'i')])) as Record<StartTool, RegExp>;
export const isStartTool = (name: string | undefined): name is StartTool => name !== undefined && Object.hasOwn(START_TOOLS, name);

/** The tool that a failed step names as missing, or undefined for a stop with another cause. */
export const lostTool = (result: string): StartTool | undefined => {
    if (/^RESULT ok\b/.test(result)) return undefined;
    // The bank trips of a quest, the fishing trips and the quest preps name the item by its id, and the quest sweep names all that it lacks: "missing 1893:2,590:1".
    const short = [...result.matchAll(/\b(?:short on item |no item |missing owned stock |next acquisition: item )(\d+)\b/g)].map(m => Number(m[1]));
    for (const m of result.matchAll(/\bmissing ((?:\d+:\d+,? ?)+)/g)) short.push(...m[1]!.split(',').map(row => parseInt(row)));
    // A step with a choice of tools names them all: "no item of 1275/1271/1265 in the pack, the worn items or the bank".
    const choice = /\bno item of ([\d/]+) in the pack\b/.exec(result)?.[1]!.split('/').map(Number) ?? [];
    return TOOLS.find(t => { const { replace, stop } = START_TOOLS[t]; return short.includes(replace) || choice.includes(replace) || stop.test(result) || LACKS[t].test(result); });
};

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
