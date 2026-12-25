// Train Runecraft with no bank between the trips (packages/workers/src/runecraft/teleport-loop.ts): Air below 20, then Body.
// When its law runes end at Runecraft 54 or more, one batch at the Law altar makes the laws of all later trips.
// Needs: Rune Mysteries, Plague City with the read scroll, the body talisman, and below level 54 three laws a trip.
// Usage: bun scripts/route/rc-body-loop.ts <account> [runecraft level] [CAP=<ticks>] [MAX_TRIPS=<n>]
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { waitUntil } from '../../packages/core/src/ticks';
import { runEssenceGatherer } from '../../packages/workers/src/gather/mining';
import { MINING_PICKAXES_DESC } from '../../packages/workers/src/gather/tools';
import { bankCounts, depositAllExcept, fromBank, openBankChecked, prepHandle, unequipAll, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { ESSENCE, insideRuneAltar } from '../../packages/workers/src/runecraft/altars';
import { runRuneBankCraft } from '../../packages/workers/src/runecraft/bank-craft';
import { castTeleport, FALADOR, inEssenceMine, lawBatchEssence, loopAltar, LOOP_TRIP_RUNES, runTeleportLoop } from '../../packages/workers/src/runecraft/teleport-loop';
import { openQuest } from '../generated/quest-lib';

const RUNES = Object.keys(LOOP_TRIP_RUNES).map(Number);
const LAW_RUNE = 563, LAW_TALISMAN = 1458;
/** Falador Teleport, from the essence bank to the bank of the Law altar route. */
const FALADOR_RUNES = [{ id: LAW_RUNE, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }];

/** The pack of a run that stopped between two banks: a worn pickaxe, the talisman and the runes of a trip, and no other item. */
function packReady(s: Session): boolean {
    const p = s.sdk.getState()?.player, inv = s.sdk.getInventory(), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    if (inEssenceMine(p) || insideRuneAltar(loopAltar(level), p)) return true;
    const count = (id: number) => countById(inv, id);
    const kit = new Set([...RUNES, loopAltar(1).talisman, loopAltar(20).talisman, loopAltar(20).rune, 1436]);
    return s.sdk.getEquipment().some(e => (MINING_PICKAXES_DESC as readonly number[]).includes(e.id))
        && inv.every(i => kit.has(i.id)) && count(loopAltar(level).talisman) > 0 && RUNES.every(id => count(id) >= LOOP_TRIP_RUNES[id]!);
}

/** Banks the pack and takes the kit. False when the laws are short and a law batch can make them. */
async function takeKit(s: Session, account: string, cap: number): Promise<boolean> {
    const q0 = await openQuest({ session: s, ownsSession: false, name: account, cap, eatAt: 0, food: [] });
    try {
        const q = prepHandle(q0);
        await openBankChecked(q, 'runecraft loop bank');
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        const owned = bankCounts(s), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
        if ((owned[LAW_RUNE] ?? 0) < LOOP_TRIP_RUNES[LAW_RUNE]! && lawBatchEssence(s.sdk.getSkillXp('Runecraft') ?? 0, 0) > 0) return false;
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
        return true;
    } finally {
        await q0.dispose();
    }
}

/** Mines and crafts the essence that lawBatchEssence gives. The banked essence of a stopped batch counts. */
async function lawBatch(s: Session, account: string, cap: number): Promise<void> {
    const start = s.tick(), left = () => Math.max(1, cap - (s.tick() - start));
    const banked = async (work: (q: ReturnType<typeof prepHandle>, owned: Record<number, number>) => Promise<void>) => {
        const q0 = await openQuest({ session: s, ownsSession: false, name: account, cap: left(), eatAt: 0, food: [] });
        try {
            const q = prepHandle(q0);
            await openBankChecked(q, 'law batch bank');
            await unequipAll(q);
            await depositAllExcept(q, new Set());
            await work(q, bankCounts(s));
        } finally { await q0.dispose(); }
    };
    let essence = 0, held = 0;
    await banked(async (q, owned) => {
        if (!owned[LAW_TALISMAN]) await q.fail('the bank has no law talisman for the law batch');
        essence = lawBatchEssence(s.sdk.getSkillXp('Runecraft') ?? 0, owned[LAW_RUNE] ?? 0);
        held = owned[ESSENCE] ?? 0;
    });
    console.log(`RUNE_LAW_BATCH ${JSON.stringify({ essence, held })}`);
    for (let attempt = 0; attempt < 4 && held < essence; attempt++) {
        const r = await runEssenceGatherer(s, { cap: left(), bankAt: 28, bankTarget: essence, allowShopUpgrade: false, site: 'distentor' });
        held = countById(s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], ESSENCE);
        if (!r.ok) console.log(`RUNE_LAW_BATCH_MINE ${JSON.stringify({ held, failure: r.failure })}`);
    }
    if (held < essence) throw Error(`the law batch has ${held} of ${essence} essence`);
    await banked(async (q, owned) => {
        if (FALADOR_RUNES.some(r => (owned[r.id] ?? 0) < r.amount)) return;
        await withdrawIdsChecked(q, FALADOR_RUNES);
        await fromBank(q, async () => { await castTeleport(s, FALADOR, () => false); });
    });
    const r = await runRuneBankCraft(s, 99, { altar: 'law', essenceTarget: essence, cap: left() });
    if (!r.ok) throw Error(`law batch: ${'failure' in r ? r.failure : 'craft failed'}`);
}

export async function runBodyLoop(account: string, level = 99, cap = 60_000, maxTrips?: number): Promise<void> {
    const s = await openBot(account);
    const start = s.tick();
    const left = () => cap - (s.tick() - start);
    const total = { trips: 0, essence: 0, xp: 0, lawBatches: 0 };
    let result: Awaited<ReturnType<typeof runTeleportLoop>> | undefined, failure: string | undefined;
    try {
        for (;;) {
            if (!packReady(s) && !await takeKit(s, account, left())) {
                await lawBatch(s, account, left());
                total.lawBatches++;
                continue;
            }
            result = await runTeleportLoop(s, level, { cap: left(), maxTrips: maxTrips === undefined ? undefined : maxTrips - total.trips });
            total.trips += result.trips; total.essence += result.essence; total.xp += result.xp;
            // packReady is false now, so the next round banks and makes the laws, or names the runes that are missing.
            if (result.failure !== 'no teleport runes' || total.lawBatches >= 3) break;
        }
    } catch (e) {
        failure = String(e).slice(0, 300);
    }
    await finish([s], !failure && !!result?.ok, `rc-body-loop ${JSON.stringify({ ...result, ...total, ...(failure ? { failure } : {}), totalTicks: s.tick() - start })}`);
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
