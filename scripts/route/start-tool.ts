// Gets one tool of the start kit that a death took: from the nearest bank, else from the nearest spawn or shop with the
// account's own coins (gather/start-tools.ts). The row runner plays it before it tries a step again that stopped for want of
// that tool. The tool ends in the pack.
// Usage: bun scripts/route/start-tool.ts <account> pickaxe|axe|tinderbox|hammer|knife|bucket
import { depositBatchFast, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { waitUntil } from '../../packages/core/src/ticks';
import { START_TOOLS, TOOL_COINS, isStartTool, replaceTool, toolHeld, type StartTool, type ToolTrip } from '../../packages/workers/src/gather/start-tools';

const COINS = 995;
/** Fire (554) to soul (566) are the runes. */
const KEPT = new Set<number>([COINS, ...Array.from({ length: 13 }, (_, k) => 554 + k), ...Object.values(START_TOOLS).flatMap(t => [...t.ids])]);

/** What the open bank gives for the trip: the tool itself, else the coins of a shop. */
export function bankTakes(tool: StartTool, bank: readonly { id: number; count: number }[], heldCoins: number): { id: number; amount: number }[] {
    const { replace } = START_TOOLS[tool];
    if (countById(bank, replace) > 0) return [{ id: replace, amount: 1 }];
    const amount = Math.min(TOOL_COINS - heldCoins, countById(bank, COINS));
    return amount > 0 ? [{ id: COINS, amount }] : [];
}

/**
 * The items that go to the bank so that `slots` slots of the pack are free, from the end of the pack. The coins, the runes and
 * the start tools stay: the stopped step or its way can need them. A deposit takes every slot of its item.
 */
export function packRoom(pack: readonly { id: number }[], slots: number): number[] {
    const out: number[] = [];
    for (let free = 28 - pack.length, k = pack.length - 1; free < slots && k >= 0; k--) {
        const { id } = pack[k]!;
        if (KEPT.has(id) || out.includes(id)) continue;
        out.push(id);
        free += pack.filter(i => i.id === id).length;
    }
    return out;
}

/** `openBank` opens the nearest bank. An account that cannot reach one still has the spawns. */
export async function startTool(s: Session, tool: StartTool, openBank: () => Promise<unknown>, trip?: ToolTrip): Promise<void> {
    if (toolHeld(s, tool)) return;
    const no = await openBank().then(() => undefined, String);
    if (no) console.log(`START_TOOL_BANK ${JSON.stringify({ tool, why: no })}`);
    else {
        const pack = s.sdk.getInventory(), coins = countById(pack, COINS);
        const takes = bankTakes(tool, s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [], coins);
        // The tool needs a slot, and so do the first coins.
        const room = packRoom(pack, takes.some(t => t.id === COINS) && coins < 1 ? 2 : 1);
        if (room.length) await depositBatchFast(s, room.map(id => ({ id })));
        if (takes.length) await withdrawBatchFast(s, takes, (pred, ticks) => waitUntil(s, pred, { timeoutTicks: ticks }), { timeoutTicks: 10 });
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    }
    await replaceTool(s, tool, trip);
}

if (import.meta.main) {
    const [account, tool] = process.argv.slice(2);
    if (!account || !isStartTool(tool)) { console.log(`RESULT fail usage: bun scripts/route/start-tool.ts <account> ${Object.keys(START_TOOLS).join('|')}`); process.exit(2); }
    const s = await openBot(account);
    try {
        const { inspectFundingBank } = await import('../ironman-live-run/plan-row-live');
        await startTool(s, tool, () => inspectFundingBank(s));
        await finish([s], true, `start-tool ${tool}`);
    } catch (e) { await finish([s], false, String(e)); }
}
