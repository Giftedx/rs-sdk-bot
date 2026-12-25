// Train Runecraft with no bank between the trips (packages/workers/src/runecraft/teleport-loop.ts): Air below 20, then Body.
// Usage: bun scripts/route/rc-body-loop.ts <account> [runecraft level] [CAP=<ticks>] [MAX_TRIPS=<n>]
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitUntil } from '../../packages/core/src/ticks';
import { MINING_PICKAXES_DESC } from '../../packages/workers/src/gather/tools';
import { bankCounts, depositAllExcept, fromBank, openBankChecked, prepHandle, unequipAll, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { insideRuneAltar } from '../../packages/workers/src/runecraft/altars';
import { inEssenceMine, loopAltar, LOOP_TRIP_RUNES, runTeleportLoop } from '../../packages/workers/src/runecraft/teleport-loop';
import { openQuest } from '../generated/quest-lib';

const RUNES = Object.keys(LOOP_TRIP_RUNES).map(Number);

/** The pack of a run that stopped between two banks: a worn pickaxe, the talisman and the runes of a trip, and no other item. */
function packReady(s: Session): boolean {
    const p = s.sdk.getState()?.player, inv = s.sdk.getInventory(), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    if (inEssenceMine(p) || insideRuneAltar(loopAltar(level), p)) return true;
    const count = (id: number) => inv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const kit = new Set([...RUNES, loopAltar(1).talisman, loopAltar(20).talisman, loopAltar(20).rune, 1436]);
    return s.sdk.getEquipment().some(e => (MINING_PICKAXES_DESC as readonly number[]).includes(e.id))
        && inv.every(i => kit.has(i.id)) && count(loopAltar(level).talisman) > 0 && RUNES.every(id => count(id) >= LOOP_TRIP_RUNES[id]!);
}

async function takeKit(s: Session, account: string, cap: number): Promise<void> {
    const q0 = await openQuest({ session: s, ownsSession: false, name: account, cap, eatAt: 0, food: [] });
    try {
        const q = prepHandle(q0);
        await openBankChecked(q, 'runecraft loop bank');
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        const owned = bankCounts(s), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
        const pick = MINING_PICKAXES_DESC.find(id => (owned[id] ?? 0) > 0);
        const talismans = [...new Set([loopAltar(level).talisman, loopAltar(20).talisman])];
        const missing = [...(pick ? [] : ['pickaxe']), ...talismans.filter(id => !owned[id]).map(id => `talisman ${id}`), ...RUNES.filter(id => (owned[id] ?? 0) < LOOP_TRIP_RUNES[id]!).map(id => `rune ${id}`)];
        if (missing.length) await q.fail(`the bank has no ${missing.join(', ')}`);
        await withdrawIdsChecked(q, [{ id: pick!, amount: 1 }, ...talismans.map(id => ({ id, amount: 1 })), ...RUNES.map(id => ({ id, amount: owned[id]! }))]);
        await fromBank(q, async () => {
            const item = s.sdk.getInventory().find(i => i.id === pick)!;
            await s.bot.equipItem(item);
            await waitUntil(s, () => s.sdk.getEquipment().some(e => e.id === pick), { timeoutTicks: 5 });
        });
    } finally {
        await q0.dispose();
    }
}

export async function runBodyLoop(account: string, level = 99, cap = 60_000, maxTrips?: number): Promise<void> {
    const s = await openBot(account);
    const start = s.tick();
    let result: Awaited<ReturnType<typeof runTeleportLoop>> | undefined, failure: string | undefined;
    try {
        if (!packReady(s)) await takeKit(s, account, cap);
        result = await runTeleportLoop(s, level, { cap: cap - (s.tick() - start), maxTrips });
    } catch (e) {
        failure = String(e).slice(0, 300);
    }
    await finish([s], !failure && !!result?.ok, `rc-body-loop ${JSON.stringify({ ...result, ...(failure ? { failure } : {}), totalTicks: s.tick() - start })}`);
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    const arg = (name: string) => { const v = rest.map(a => new RegExp(`^${name}=(\\d+)$`).exec(a)?.[1]).find(Boolean); return v ? Number(v) : undefined; };
    const level = rest.find(a => /^\d+$/.test(a));
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/rc-body-loop.ts <account> [runecraft level] [CAP=<ticks>] [MAX_TRIPS=<n>]');
        process.exit(2);
    }
    await runBodyLoop(account, level ? Number(level) : 99, arg('CAP'), arg('MAX_TRIPS'));
}
