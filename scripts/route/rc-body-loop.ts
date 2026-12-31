// Train Runecraft with no bank between the trips (packages/workers/src/runecraft/teleport-loop.ts): Air below 20, then Body.
// When its law runes end at Runecraft 54 or more, one batch at the Law altar makes the laws of all later trips. Below 54 a
// batch from the bank at the loop's own altar takes the place of the trips that have no laws.
// Needs: Rune Mysteries, Plague City with the read scroll, the body talisman, and three air runes a trip. Below Runecraft 20
// it also needs the air talisman, and gets a lost one from the goblins.
// BODY_BATCH=1: no Law altar, so no law talisman and no troll quest. The loop spends the laws above KEEP_LAWS, and one batch from
// the bank at the Body altar gives the rest of the XP.
// LAMP_XP=<n>: a later step gives up to this Runecraft XP from the lamps of One Small Favour, so the loop and its batches stop
// that much below the level. The lamps that the account has used already do not count.
// UNTIL_BATCH=1: the loop ends after the first batch at the Law altar, and a later step plays the rest. An account with the laws
// of all its trips makes no batch, and the loop then goes on to its level.
// LAW_STOCK=<n>: no loop. One batch at the Law altar until the account owns this many laws, for the teleports of a later step.
// It needs the law talisman (Dunstan gives a lost one again), Runecraft 54 and a pickaxe, and leaves the whole pack and the gear in the bank. The banked
// essence and laws of a stopped batch count, so a new start makes only the rest.
// Usage: bun scripts/route/rc-body-loop.ts <account> [runecraft level] [CAP=<ticks>] [MAX_TRIPS=<n>] [KEEP_LAWS=<n>] [LAMP_XP=<n>] [UNTIL_BATCH=1] [BODY_BATCH=1] [LAW_STOCK=<n>]
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { gatherItems } from '../../packages/core/src/gather';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { questFlags } from '../../packages/core/src/quest-status';
import { waitUntil } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { runEssenceGatherer } from '../../packages/workers/src/gather/mining';
import { MINING_PICKAXES_DESC, usablePickaxe } from '../../packages/workers/src/gather/tools';
import { bankCounts, closeBankChecked, depositAllExcept, fromBank, openBankChecked, prepHandle, unequipAll, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { FAVOUR_MULTI_VARP, FAVOUR_VARP, lampXpToCome } from '../../packages/workers/src/quest/favour';
import { ESSENCE, insideRuneAltar } from '../../packages/workers/src/runecraft/altars';
import { runRuneBankCraft } from '../../packages/workers/src/runecraft/bank-craft';
import { airBatchEssence, bodyBatchEssence, castTeleport, FALADOR, inEssenceMine, laterBatchEssence, lawBatchEssence, lawTalismanSource, lawTopUp, loopAltar, LOOP_TRIP_RUNES, lowBatchEssence, runTeleportLoop, tripRunes, WATER_STAFF, wearsWaterStaff } from '../../packages/workers/src/runecraft/teleport-loop';
import { openQuest } from '../generated/quest-lib';

const PICKAXES: readonly number[] = MINING_PICKAXES_DESC;
const LAW_RUNE = 563, AIR_RUNE = 556, LAW_TALISMAN = 1458, AIR_TALISMAN = 1438;
/** Falador Teleport, from the essence bank to the bank of the Law altar route. */
const FALADOR_RUNES = [{ id: LAW_RUNE, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }];

/** With the staff of water in hand the pickaxe mines from the pack. Without it the hand holds the pickaxe.
 *  Case extra:rc-body-loop-mining-40. */
const pickLevels = (s: Session, staff: boolean) => ({ mining: s.sdk.getSkill('Mining')?.baseLevel ?? 1, ...(staff ? {} : { attack: s.sdk.getSkill('Attack')?.baseLevel ?? 1 }) });

/** The pack of a run that stopped between two banks: a worn pickaxe or staff of water, the talisman and the runes of a trip, and no other item.
 *  In the essence mine the other items may stay, and the pickaxe may be in the pack. A batch from the bank mines there with no
 *  runes, so a run that stopped in one leaves the mine for the bank. */
export function packReady(s: Session): boolean {
    const p = s.sdk.getState()?.player, inv = s.sdk.getInventory(), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const count = (id: number) => countById(inv, id);
    // Inside the altar with no essence the trip is over, and the next one needs its runes.
    if (insideRuneAltar(loopAltar(level), p) && count(ESSENCE) > 0) return true;
    const staff = wearsWaterStaff(s), paid = count(loopAltar(level).talisman) > 0 && Object.entries(tripRunes(staff)).every(([id, n]) => count(Number(id)) >= n);
    if (inEssenceMine(p)) return paid && (inv.length >= 28 || usablePickaxe(id => countById(inv, id) + countById(s.sdk.getEquipment(), id), pickLevels(s, true)) !== undefined);
    const kit = new Set([...Object.keys(LOOP_TRIP_RUNES).map(Number), ...(staff ? PICKAXES : []), loopAltar(1).talisman, loopAltar(20).talisman, loopAltar(20).rune, ESSENCE]);
    const held = staff ? inv : s.sdk.getEquipment();
    return usablePickaxe(id => countById(held, id), pickLevels(s, staff)) !== undefined
        && inv.every(i => kit.has(i.id)) && paid;
}

/** Banks the pack and takes the kit. `law` or `air` when those runes are short: a batch from the bank comes first. */
async function takeKit(s: Session, account: string, cap: number, reserve = 0): Promise<'ready' | 'law' | 'air' | 'talisman'> {
    const q0 = await openQuest({ session: s, ownsSession: false, name: account, cap, eatAt: 0, food: [] });
    try {
        const q = prepHandle(q0);
        await openBankChecked(q, 'runecraft loop bank');
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        const owned = bankCounts(s), level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
        // The reserve stays in the bank for the teleports of a later step.
        owned[LAW_RUNE] = Math.max(0, (owned[LAW_RUNE] ?? 0) - reserve);
        if ((owned[LAW_RUNE] ?? 0) < LOOP_TRIP_RUNES[LAW_RUNE]!) return 'law';
        const staff = (owned[WATER_STAFF] ?? 0) > 0, pick = usablePickaxe(id => owned[id] ?? 0, pickLevels(s, staff));
        const runes = Object.entries(tripRunes(staff)).map(([id, n]) => ({ id: Number(id), n }));
        const talismans = [...new Set([loopAltar(level).talisman, loopAltar(20).talisman])];
        if (talismans.includes(AIR_TALISMAN) && !owned[AIR_TALISMAN]) return 'talisman';
        const missing = [...(pick ? [] : ['pickaxe']), ...talismans.filter(id => !owned[id]).map(id => `talisman ${id}`), ...runes.filter(r => (owned[r.id] ?? 0) < r.n).map(r => `rune ${r.id}`)];
        if (missing.length === 1 && missing[0] === `rune ${AIR_RUNE}` && owned[loopAltar(1).talisman]) return 'air';
        if (missing.length) await q.fail(`the bank has no ${missing.join(', ')}`);
        await withdrawIdsChecked(q, [{ id: pick!, amount: 1 }, ...talismans.map(id => ({ id, amount: 1 })), ...runes.map(r => ({ id: r.id, amount: owned[r.id]! })), ...(staff ? [{ id: WATER_STAFF, amount: 1 }] : [])]);
        await closeBankChecked(q);
        const hand = staff ? WATER_STAFF : pick;
        const worn = () => s.sdk.getEquipment().some(e => e.id === hand);
        const wield = await s.bot.equipItem(s.sdk.getInventory().find(i => i.id === hand)!);
        if (!await waitUntil(s, worn, { timeoutTicks: 5 })) await q.fail(`item ${hand} is not worn: ${wield.message}`);
        return 'ready';
    } finally {
        await q0.dispose();
    }
}

/** Mines and crafts the essence that the laws of the loop need, or below Runecraft 54 the essence to the next altar. The
 *  banked essence of a stopped batch counts. With no Falador Teleport for the way to the altar it mines at Varrock, which is
 *  nearer to each altar than Yanille. */
async function bankBatch(s: Session, account: string, cap: number, keepLaws: number, goalXp: number, runes: 'law' | 'air' = 'law', bodyBatch = false): Promise<number> {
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
    const xp0 = s.sdk.getSkillXp('Runecraft') ?? 0, level = s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const altar = runes === 'air' ? 'air' : level >= 54 && !bodyBatch ? 'law' : loopAltar(level).name;
    let essence = 0, held = 0, falador = false, talisman = 'bank' as ReturnType<typeof lawTalismanSource>;
    const hasFalador = (owned: Record<number, number>) => FALADOR_RUNES.every(r => (owned[r.id] ?? 0) >= r.amount);
    await banked(async (q, owned) => {
        if (altar === 'law') talisman = lawTalismanSource(owned[LAW_TALISMAN] ?? 0, !!questFlags(s.client)?.some(f => f.name === 'Troll Stronghold' && f.state === 'complete'));
        if (talisman === 'none') await q.fail('the bank has no law talisman for the law batch');
        essence = runes === 'air' ? airBatchEssence(xp0, level, owned[AIR_RUNE] ?? 0, goalXp) : altar === 'law' ? lawBatchEssence(xp0, owned[LAW_RUNE] ?? 0, goalXp, keepLaws)
            : bodyBatch && altar === 'body' ? bodyBatchEssence(xp0, goalXp) : lowBatchEssence(xp0);
        held = owned[ESSENCE] ?? 0;
        // Distentor's essence is behind the Magic 66 door of the guild, and a body batch comes before that level.
        falador = !bodyBatch && hasFalador(owned);
    });
    if (essence <= 0) return 0;
    // A stay at the essence bank ends with the later batches in the bank too. Enough essence for this batch makes no stay.
    const site = falador ? 'distentor' : 'aubury', later = bodyBatch ? bodyBatchEssence(xp0, goalXp) - essence : laterBatchEssence(xp0, keepLaws, goalXp);
    const goal = essence + (runes === 'law' && held < essence ? later : 0);
    console.log(`RUNE_LOOP_BATCH ${JSON.stringify({ altar, essence, held, site, goal })}`);
    for (let attempt = 0; attempt < 4 && held < goal; attempt++) {
        const r = await runEssenceGatherer(s, { cap: left(), bankAt: 28, bankTarget: goal, allowShopUpgrade: false, site });
        held += r.totalBanked;
        if (!r.ok) console.log(`RUNE_LOOP_BATCH_MINE ${JSON.stringify({ held, failure: r.failure })}`);
    }
    if (held < essence) throw Error(`the ${altar} batch has ${held} of ${essence} essence`);
    await banked(async (q, owned) => {
        if (bodyBatch || !hasFalador(owned)) return;
        await withdrawIdsChecked(q, FALADOR_RUNES);
        await fromBank(q, async () => { await castTeleport(s, FALADOR, () => false); });
    });
    // Burthorpe is north of the Falador bank of the Law altar route.
    if (talisman === 'dunstan') {
        const from = s.tick(), why = await gatherItems(s, await getWorld(), [{ id: LAW_TALISMAN, count: 1, how: 'npc' }]);
        console.log(`RUNE_LOOP_TALISMAN ${JSON.stringify({ ok: !why, ...(why ? { why } : {}), ticks: s.tick() - from })}`);
        if (why) throw Error(`the law talisman: ${why}`);
    }
    const r = await runRuneBankCraft(s, 99, { altar, essenceTarget: essence, cap: left() });
    if (!r.ok) throw Error(`${altar} batch: ${'failure' in r ? r.failure : `craft failed ${JSON.stringify(r.ledger)}`}`);
    return essence;
}

export async function runBodyLoop(account: string, level = 99, cap = 60_000, maxTrips?: number, keepLaws = 0, lampXp = 0, untilBatch = false, bodyBatch = false): Promise<void> {
    const s = await openBot(account);
    const varp = (n: number): number => (s.client as { var?: number[] } | undefined)?.var?.[n] ?? 0;
    const goalXp = Math.max(0, xpForLevel(level) - Math.min(lampXp, lampXpToCome(varp(FAVOUR_VARP), varp(FAVOUR_MULTI_VARP))));
    const start = s.tick();
    const left = () => cap - (s.tick() - start);
    const total = { trips: 0, essence: 0, xp: 0, batches: 0 };
    let result: Awaited<ReturnType<typeof runTeleportLoop>> | undefined, failure: string | undefined, atBatch = false;
    /** True when that batch gave laws and ends this step. */
    const batch = async (runes: 'law' | 'air' = 'law'): Promise<boolean> => {
        const laws = runes === 'law' && (s.sdk.getSkill('Runecraft')?.baseLevel ?? 1) >= 54, essence = await bankBatch(s, account, left(), keepLaws, goalXp, runes, bodyBatch);
        total.batches++;
        return atBatch = untilBatch && laws && essence > 0;
    };
    try {
        while ((s.sdk.getSkillXp('Runecraft') ?? 0) < goalXp) {
            const kit = packReady(s) ? 'ready' : await takeKit(s, account, left(), bodyBatch ? keepLaws : 0);
            // A death can take the air talisman of Rune Mysteries, and below Runecraft 20 each trip needs it.
            if (kit === 'talisman') {
                const from = s.tick(), why = await gatherItems(s, await getWorld(), [{ id: AIR_TALISMAN, count: 1, how: 'kill' }]);
                console.log(`RUNE_LOOP_TALISMAN ${JSON.stringify({ item: AIR_TALISMAN, ok: !why, ...(why ? { why } : {}), ticks: s.tick() - from })}`);
                if (why) throw Error(`the air talisman: ${why}`);
                continue;
            }
            if (kit !== 'ready') {
                if (await batch(kit)) break;
                continue;
            }
            // A restarted run that lacks the laws of later rows makes them now. A trip that is under way ends first.
            const p = s.sdk.getState()?.player, xp = s.sdk.getSkillXp('Runecraft') ?? 0;
            const held = (id: number) => countById(s.sdk.getInventory(), id);
            const topUp = !bodyBatch && maxTrips === undefined && total.batches === 0 && lawTopUp(xp, held(LAW_RUNE), keepLaws, goalXp);
            const inTrip = held(ESSENCE) > 0 || inEssenceMine(p) || insideRuneAltar(loopAltar(s.sdk.getSkill('Runecraft')?.baseLevel ?? 1), p);
            if (topUp && !inTrip) {
                if (await batch()) break;
                continue;
            }
            const at = s.tick();
            result = await runTeleportLoop(s, level, { cap: left(), goalXp, maxTrips: maxTrips === undefined ? (topUp ? 1 : undefined) : maxTrips - total.trips });
            total.trips += result.trips; total.essence += result.essence; total.xp += result.xp;
            if (topUp && result.ok && (s.sdk.getSkillXp('Runecraft') ?? 0) < goalXp) continue;
            // packReady is false now, so the next round banks and makes the laws or the levels, or names the runes that are missing.
            if (result.failure !== 'no teleport runes' || total.batches >= 5) break;
            // A round with no tick comes again with the same pack and gives the client no turn: the process hangs.
            if (s.tick() === at) throw Error(`a round of the loop took no tick: ${result.failure}`);
        }
    } catch (e) {
        failure = String(e).slice(0, 300);
    }
    // A law batch can pass the goal itself, after a trip that ended with no teleport runes.
    const reached = (s.sdk.getSkillXp('Runecraft') ?? 0) >= goalXp;
    if ((reached || atBatch) && !failure && result) result = { ...result, ok: true, failure: undefined };
    await finish([s], !failure && (reached || atBatch || !!result?.ok), `rc-body-loop ${JSON.stringify({ ...result, ...total, ...(atBatch ? { ended: 'law batch' } : {}), ...(failure ? { failure } : {}), totalTicks: s.tick() - start })}`);
}

/** One batch at the Law altar up to `stock` owned laws. */
export async function runLawStock(account: string, stock: number, cap = 6_000): Promise<void> {
    const s = await openBot(account);
    const start = s.tick();
    let essence = 0, failure: string | undefined;
    try {
        if ((s.sdk.getSkill('Runecraft')?.baseLevel ?? 1) < 54) throw Error('the Law altar needs Runecraft 54');
        // The XP of the batch is no aim here, so the goal is the XP that the account has.
        essence = await bankBatch(s, account, cap, stock, s.sdk.getSkillXp('Runecraft') ?? 0);
    } catch (e) {
        failure = String(e).slice(0, 300);
    }
    await finish([s], !failure, `law-stock ${JSON.stringify({ stock, essence, ...(failure ? { failure } : {}), ticks: s.tick() - start })}`);
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    const arg = (name: string) => { const v = rest.map(a => new RegExp(`^${name}=(\\d+)$`).exec(a)?.[1]).find(Boolean); return v ? Number(v) : undefined; };
    const level = rest.find(a => /^\d+$/.test(a));
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/rc-body-loop.ts <account> [runecraft level] [CAP=<ticks>] [MAX_TRIPS=<n>] [KEEP_LAWS=<n>] [LAMP_XP=<n>] [UNTIL_BATCH=1] [BODY_BATCH=1] [LAW_STOCK=<n>]');
        process.exit(2);
    }
    const stock = arg('LAW_STOCK');
    if (stock) await runLawStock(account, stock, arg('CAP'));
    else await runBodyLoop(account, level ? Number(level) : 99, arg('CAP'), arg('MAX_TRIPS'), arg('KEEP_LAWS'), arg('LAMP_XP'), arg('UNTIL_BATCH') === 1, arg('BODY_BATCH') === 1);
}
