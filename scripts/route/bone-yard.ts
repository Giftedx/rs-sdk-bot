// Train Prayer on the bones that respawn in the Wilderness bone yard (packages/workers/src/gather/bone-yard.ts).
// The account banks its pack and its worn items first, so a death there costs only the walk back. It logs out while a
// player who can attack is near (site-census.ts bone-yard), and the next login goes on from the same tile.
// Usage: bun scripts/route/bone-yard.ts <account> [prayer level] [CAP=<ticks>] [KEEP_BONES=<count>]
// KEEP_BONES: the plain bones that the pack holds at the end, for a later quest.
import { rechargePrayerNearest } from '../../packages/core/src/altar';
import { mealIds } from '../../packages/core/src/meals';
import { PRAYER_ALTARS } from '../../packages/core/src/altar-catalog';
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { inWilderness } from '../../packages/core/src/danger';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { accountServer } from '../../packages/core/src/ironman-status';
import { censusExclude, playersIn, playersInView, SITE_CLEARED_ENV, siteBox } from '../../packages/core/src/site-census';
import { objSpawns } from '../../packages/core/src/spawn-index';
import { isInputDelayed } from '../../packages/core/src/sustain';
import { ownedAccounts } from '../../packages/core/src/tradeguard';
import { nextWait } from '../../packages/core/src/wait-offline';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { isLiveWorld } from '../../packages/core/src/websocket-proxy';
import { bonesToKeep, boneYardSpawns, keepWaitOver, mealToDrop, nextYardBone, PLAIN_BONES, VISITOR_CLEAR_MS, yardHunterError, yardMeals, YardVisitors, YardWatch } from '../../packages/workers/src/gather/bone-yard';
import { PACK_SLOTS } from '../../packages/workers/src/logistics/loadout-space';
import { bankCounts, closeBankChecked, depositAllExcept, fromBank, openBankChecked, prepHandle, unequipAll, withdrawIdsChecked, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { equipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { connectRadar, Radar } from '../../packages/workers/src/pvp/wild-rules';
import { openQuest } from '../generated/quest-lib';

const FOOD_PACK = Number(process.env.FOOD_PACK ?? 10);
/** YARD_ARMOUR=1: a body and a helmet from the two shops on the way, best first, for an account whose Hitpoints are low.
 *  At Defence 85 a skeleton hits 16% of the time without them and 10% with steel. */
const YARD_ARMOUR = process.env.YARD_ARMOUR === '1', ARMOUR_COINS = 1_500, COINS = 995;
const ARMOUR_SHOPS = [
    { npcId: 581, npc: 'Wayne', tile: { x: 2972, z: 3312, level: 0 }, items: [{ id: 1105, name: 'Steel chainbody' }, { id: 1101, name: 'Iron chainbody' }] },
    { npcId: 538, npc: 'Peksa', tile: { x: 3076, z: 3429, level: 0 }, items: [{ id: 1157, name: 'Steel full helm' }, { id: 1153, name: 'Iron full helm' }] },
];
const VARROCK_RUNES = [{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 554, amount: 1 }];
const YARD_ENTRY = { x: 3229, z: 3741, tol: 6 };
/** The altar beside the way from the Varrock Teleport to the Wilderness, about 19 ticks more. */
const WAY_ALTARS = PRAYER_ALTARS.filter(a => a.name === 'Varrock East Church Altar');
/** The Varrock Teleport and 74 tiles. A plan that walks from a far bank costs hundreds. */
const ALTAR_COST = 120;
/** The skeletons take up to 30 prayer points in a trip, and the rows after it meet more attackers before an altar. */
const YARD_PRAYER = 60;
const MAX_TRIPS = 5;
/** Below this many Prayer XP a tick over a whole window another player takes the bones, and the dragons or giants pay more. */
const SLOW_XP_A_TICK = 12;
const SLOW_WINDOW = 500;
/** The longest wait in a row for other players to leave the yard. */
const VISITOR_WAIT = 300;
/** The logged-out waits for players near the yard. After them the row trains on the dragons or the giants. */
const HUNTER_WAITS = 12;
/** YARD_ONLY=1: the order has no other Prayer method, so a visit or a slow window never ends the training. The account waits
 *  logged out as soon as a visitor blocks the bones. */
const YARD_ONLY = process.env.YARD_ONLY === '1', ONLY_VISITOR_WAIT = 10, ONLY_WAITS = 200;
/** The longest wait before the login for the first frame of the feed. */
const FEED_START_MS = 10_000;
/** A practice run plays a hunter at this tick, one time (PRACTICE_HUNTER_AT), to prove the logout and the way back. */
let practiceHunterAt = Number(process.env.PRACTICE_HUNTER_AT ?? 6_000);

/** Trial: the account drops its food at this tick, one time, and stands still until the skeletons kill it. */
let practiceDeathAt = Number(process.env.PRACTICE_DEATH_AT ?? 2_500);
let dieNow: () => boolean = () => false;
let lowHpOn: () => void = () => {};

interface YardResult { buried: number; trips: number; deaths: number; stop: string }

/** Kits the account at a bank and takes it to the yard. */
async function goToYard(q: QuestPrepHandle): Promise<void> {
    const s = q.s;
    const bank = await openBankChecked(q, 'bone yard bank');
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    const owned = bankCounts(s);
    const teleport = VARROCK_RUNES.every(r => (owned[r.id] ?? 0) >= r.amount);
    const runes = teleport ? VARROCK_RUNES : [];
    const meals = yardMeals(owned, mealIds(), FOOD_PACK);
    const armour = YARD_ARMOUR ? ARMOUR_SHOPS.flatMap(shop => shop.items.find(i => (owned[i.id] ?? 0) > 0) ?? []) : [];
    const shops = YARD_ARMOUR ? ARMOUR_SHOPS.filter(shop => !shop.items.some(i => armour.includes(i))) : [];
    const coins = shops.length ? Math.min(ARMOUR_COINS, owned[COINS] ?? 0) : 0;
    await withdrawIdsChecked(q, [...runes, ...armour.map(({ id }) => ({ id, amount: 1 })), ...(coins ? [{ id: COINS, amount: coins }] : []), ...meals]);
    console.log(`BONE_YARD_KIT ${JSON.stringify({ meals, teleport, bank: Object.keys(bank).length })}`);
    await fromBank(q, async () => {
        if (armour.length) {
            // With the bank open the pack has no wear click.
            await closeBankChecked(q);
            await equipBatchFastOrBot(s, armour.map(i => i.id), { timeoutTicks: 6 });
            console.log(`BONE_YARD_ARMOUR ${JSON.stringify({ shop: 'bank', worn: s.sdk.getEquipment().map(i => i.id), tick: s.tick() })}`);
        }
        if (teleport && ((q.st() as any)?.prayers?.prayerPoints ?? 0) < YARD_PRAYER) {
            const altar = await rechargePrayerNearest(s, await getWorld(), { altars: WAY_ALTARS, maxCost: ALTAR_COST, legTimeoutTicks: 150 });
            // Without the points the trip still pays: the skeletons hit for 3 at most.
            if (!altar.ok) console.log(`BONE_YARD_NO_ALTAR ${JSON.stringify(altar.detail ?? '')}`);
        }
        for (const shop of coins ? shops : []) {
            let error: string | null = 'none';
            for (const { id, name } of shop.items) {
                if (error !== null) error = await buyFromShops(s, await getWorld(), [{ id, name, count: 1, npcId: shop.npcId, npc: shop.npc, tile: shop.tile }]);
                if (q.has(id)) { await equipBatchFastOrBot(s, [id], { timeoutTicks: 6 }); break; }
            }
            console.log(`BONE_YARD_ARMOUR ${JSON.stringify({ shop: shop.npc, error, worn: s.sdk.getEquipment().map(i => i.id), coins: q.cnt(COINS), tick: s.tick() })}`);
        }
        return q.travel('to the bone yard', YARD_ENTRY);
    });
}

async function yardTrip(q: QuestPrepHandle, targetXp: number, keep: number, deadline: number, result: YardResult, yardClear: () => boolean): Promise<void> {
    const s = q.s, here = q.pos();
    // A trip that logged out for a hunter stands near the yard with nothing to bank.
    if (here && inWilderness(here.worldX, here.worldZ)) await q.travel('back to the bone yard', YARD_ENTRY);
    else await goToYard(q);

    const watch = new YardWatch(boneYardSpawns(objSpawns()));
    const spawns = watch.spawns;
    const xp = () => q.xp('Prayer');
    const at = () => ({ x: q.pos()!.worldX, z: q.pos()!.worldZ });
    const plain = spawns.map(spawn => (spawn.id === PLAIN_BONES ? spawn : { ...spawn, xp: 0 }));
    const toBury = () => q.inv().find(i => i.id !== PLAIN_BONES && spawns.some(spawn => spawn.id === i.id))
        ?? (q.cnt(PLAIN_BONES) > bonesToKeep(keep, targetXp - xp()) ? q.inv().find(i => i.id === PLAIN_BONES) : undefined);
    // Two piles on the tile: one can be another player's (YardVisitors), so the bone counts as gone.
    const up = (i: number) => (q.st()?.groundItems ?? []).filter((g: any) => g.id === spawns[i]!.id && g.x === spawns[i]!.x && g.z === spawns[i]!.z).length === 1;
    const look = () => watch.observe(at(), s.tick(), spawn => up(spawns.indexOf(spawn)));
    let windowAt = s.tick(), windowXp = xp(), blockedTicks = 0, kept = 0, keptAt = s.tick();
    while (xp() < targetXp || q.cnt(PLAIN_BONES) < keep) {
        if (dieNow()) {
            practiceDeathAt = 0;
            console.log(`PRACTICE_DEATH start tick=${s.tick()} hp=${s.sdk.getSkill('Hitpoints')?.level} food=${q.inv().filter(i => mealIds().includes(i.id)).length}`);
            hpFloorOf(s)?.stop();
            lowHpOn();
            for (const i of q.inv().filter(i => mealIds().includes(i.id))) { await s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' }); await waitTicks(s, 1); }
            for (let i = 0; i < 400 && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0 && inWilderness(q.pos()!.worldX, q.pos()!.worldZ); i++) {
                if (i % 5 === 0 && q.cheb(3276, 3782) > 1) await s.direct({ type: 'walkTo', x: 3276, z: 3782, running: true, reason: 'SDK' });
                await waitTicks(s, 1);
            }
            console.log(`PRACTICE_DEATH end tick=${s.tick()} hp=${s.sdk.getSkill('Hitpoints')?.level}`);
            await waitTicks(s, 5);
        }
        await q.guard('bone yard');
        if (s.tick() > deadline) { result.stop = 'cap'; return; }
        if (xp() < targetXp || q.cnt(PLAIN_BONES) > kept) keptAt = s.tick();
        kept = q.cnt(PLAIN_BONES);
        if (keepWaitOver(targetXp - xp(), s.tick() - keptAt)) break;
        if (xp() < targetXp && s.tick() - windowAt >= SLOW_WINDOW) {
            const rate = (xp() - windowXp) / (s.tick() - windowAt);
            console.log(`BONE_YARD_RATE ${JSON.stringify({ xpPerTick: Number(rate.toFixed(1)), buried: result.buried, scale: Number(watch.scale.toFixed(2)), prayer: xp() })}`);
            if (rate < SLOW_XP_A_TICK && !YARD_ONLY) { result.stop = 'slow'; return; }
            windowAt = s.tick(); windowXp = xp();
        }
        look();
        const held = toBury();
        if (held) {
            const op = held.optionsWithIndex?.find(o => /^bury$/i.test(o.text))?.opIndex ?? 1;
            const before = xp();
            await waitUntil(s, () => !isInputDelayed(s, s.tick()), { timeoutTicks: 4 });
            await s.direct({ type: 'useInventoryItem', slot: held.slot, optionIndex: op, reason: 'SDK' });
            if (await q.waitUntil(() => xp() > before, 4)) result.buried++;
            continue;
        }
        if (!yardClear()) {
            if (++blockedTicks > (YARD_ONLY ? ONLY_VISITOR_WAIT : VISITOR_WAIT)) { result.stop = 'visitors'; return; }
            await waitTicks(s, 1);
            continue;
        }
        blockedTicks = 0;
        const i = nextYardBone(xp() < targetXp ? spawns : plain, watch.due, at(), s.tick(), (q.st()?.player?.runEnergy ?? 0) > 5 ? 2 : 1, watch.scale);
        const spawn = spawns[i];
        if (!spawn) await q.fail('no bone spawns in the server maps');
        const spare = mealToDrop(q.inv(), mealIds(), PACK_SLOTS);
        if (spare && up(i)) await s.direct({ type: 'dropItem', slot: spare.slot, reason: 'SDK' });
        if (up(i)) {
            const had = q.cnt(spawn!.id), got = () => q.cnt(spawn!.id) > had;
            await s.direct({ type: 'pickupItem', x: spawn!.x, z: spawn!.z, itemId: spawn!.id, reason: 'SDK' });
            const sent = s.tick();
            await q.waitUntil(() => { look(); return got() || (s.tick() > sent && !up(i)); }, q.cheb(spawn!.x, spawn!.z) + 4);
            if (got()) watch.taken(i, s.tick()); else watch.missed(i, s.tick());
        } else {
            if (q.cheb(spawn!.x, spawn!.z) > 0) await s.direct({ type: 'walkTo', x: spawn!.x, z: spawn!.z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
        }
    }
    result.stop = 'target';
}

export async function runBoneYard(account: string, level = 99, cap = 12_000, keep = 0): Promise<void> {
    const server = accountServer(account) ?? '', live = isLiveWorld(server);
    const radar = new Radar(), closeRadar = live ? connectRadar(server, radar) : () => {};
    // The census of the runner found the yard empty for longer than VISITOR_CLEAR_MS, and the account is logged out.
    const cleared = live && process.env[SITE_CLEARED_ENV] === 'bone-yard';
    delete process.env[SITE_CLEARED_ENV];
    for (const until = Date.now() + FEED_START_MS; cleared && !radar.fresh() && Date.now() < until;) await Bun.sleep(200);
    const visitors = new YardVisitors(Date.now() - (cleared ? VISITOR_CLEAR_MS : 0), account);
    const s = await openBot(account);
    const start = s.tick(), targetXp = xpForLevel(level), startXp = s.sdk.getSkillXp('Prayer') ?? 0;
    const result: YardResult = { buried: 0, trips: 0, deaths: 0, stop: startXp >= targetXp ? 'target' : '' };
    // The practice world has no other players and no feed.
    const yardClear = () => { visitors.accept(radar.tracks.values(), Date.now()); return !live || visitors.clear(Date.now(), radar.fresh()); };
    const own = live ? censusExclude({ site: 'bone-yard', account, owned: ownedAccounts(server) }) : new Set([account.toLowerCase()]);
    dieNow = () => !live && startXp < 330_000 && practiceDeathAt > 0 && s.tick() - start >= practiceDeathAt;
    const combat = s.sdk.getState()!.player!.combatLevel, box = siteBox('bone-yard', combat);
    let hunters: string[] = [];
    const offRadar = s.onTick(() => {
        yardClear();
        // The first sight ends the trip, also when a later frame shows nobody.
        if (hunters.length) return;
        hunters = playersIn(playersInView(s.sdk.getState()), box, own);
        if (hunters.length) return;
        if (live) hunters = radar.fresh() ? playersIn([...radar.tracks.values()].map(t => [0, t.name, t.x, t.z, 0, t.combatLevel]), box, own) : [];
        else if (practiceHunterAt > 0 && s.tick() - start >= practiceHunterAt) { practiceHunterAt = 0; hunters = ['practice']; }
    });
    const waitOut = (names: readonly string[]) => (nextWait(`${account}:bone-yard`, YARD_ONLY ? ONLY_WAITS : HUNTER_WAITS) > 0 ? yardHunterError(names, combat) : 'visitors');
    while (!result.stop && result.trips < MAX_TRIPS) {
        result.trips++;
        const q = await openQuest({ session: s, ownsSession: false, name: account, cap: cap + 1000, eatAt: Math.min(40, Math.floor((s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99) / 2)), food: [...mealIds()], stop: () => hunters.length > 0 });
        lowHpOn = () => q.planLowHp(true);
        try {
            await yardTrip(prepHandle(q), targetXp, keep, start + cap, result, yardClear);
        } catch (e) {
            if (hunters.length) { result.stop = waitOut(hunters); break; }
            // A death keeps the banked goods: the next trip takes new food and walks back.
            if (!/died/i.test(String(e))) { result.stop = String(e).slice(0, 300); break; }
            result.deaths++;
            await waitUntil(s, () => (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0, { timeoutTicks: 20 });
        } finally {
            await q.dispose();
        }
    }
    offRadar();
    closeRadar();
    if (YARD_ONLY && result.stop === 'visitors') { hunters = hunters.length ? hunters : ['visitor']; result.stop = waitOut(hunters); }
    if (hunters.length && result.stop !== 'visitors') { await finish([s], false, result.stop); return; }
    const gained = (s.sdk.getSkillXp('Prayer') ?? 0) - startXp, ticks = s.tick() - start;
    // A slow or visited yard is no failure: the next steps of the row train the rest.
    const ok = ['target', 'slow', 'cap', 'visitors'].includes(result.stop);
    await finish([s], ok, `bone-yard ${JSON.stringify({ ...result, gained, ticks, xpPerTick: Number((gained / Math.max(1, ticks)).toFixed(1)) })}`);
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    // A step text puts its settings into the environment, a command line into the arguments.
    const setting = (name: string, value: number) => Number(rest.find(a => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? process.env[name] ?? value);
    const level = rest.find(a => /^\d+$/.test(a));
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/bone-yard.ts <account> [prayer level] [CAP=<ticks>] [KEEP_BONES=<count>]');
        process.exit(2);
    }
    await runBoneYard(account, level ? Number(level) : 99, setting('CAP', 12_000), setting('KEEP_BONES', 0));
}
