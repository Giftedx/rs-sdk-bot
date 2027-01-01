// A new Iron Man account from level 1 to Woodcutting 99, played alone: bows pay for a steel axe, then the oaks south of Falador with one
// rat that sets the rolls (packages/workers/src/gather/bow-money.ts and rat-oaks.ts). Nothing comes from another player.
// Usage: bun scripts/iron-woodcutting-solo.ts <account> [CAP=ticks] [TRACE=ticks] [UNTIL=axe] [BOARD=fletching]
// BOARD=fletching: the oak logs become longbows, a pack at a time, to Fletching 99.
import { existsSync } from 'node:fs';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { finish, openBot } from '../packages/core/src/bot';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { RETALIATE_OFF, RETALIATE_ON } from '../packages/core/src/retaliate';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { xpForLevel } from '../packages/core/src/xp-curve';
import {
    BRONZE_AXE, chopLogs, clearPack, cutBows, held, LONGBOW_LOGS, LONGBOW_U, longbowsFor, openShop, sellPack, SHAFT_LOGS, SHORTBOW_LOGS, STEEL_AXE, STEEL_AXE_PRICE, STORE_KEEPER, storePays,
} from '../packages/workers/src/gather/bow-money';
import { KNIFE, NORMAL_LOGS, OAK_LOGS } from '../packages/workers/src/gather/knife-reset';
import { readyBow, runRatOaks, takeRat } from '../packages/workers/src/gather/rat-oaks-run';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';

const COINS = 995, SHORTBOW = 841, ARROWS = 882, SHAFTS = 52;
const KNIFE_AT = { x: 3224, z: 3202 }, STORE = { x: 3211, z: 3245 }, BOB = { x: 3230, z: 3203 }, FARM_ROAD = { x: 3030, z: 3288 };
const BOWS_BOARD = 'fletching', OAK_LONGBOW_XP = 625;
/** All else goes at the oaks: each free slot makes the pack of logs bigger. */
const BOWS_PACK = new Set([STEEL_AXE, KNIFE, NORMAL_LOGS, OAK_LOGS, SHORTBOW]), rest = (id: number) => !BOWS_PACK.has(id);
/** Normal longbows that bring Fletching 17 to 20, the level of an oak shortbow. */
const FIRST_LONGBOWS = 5;
/** Bob pays 60% of 16 gp for the bronze axe. */
const BRONZE_AXE_PAYS = 9;

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-woodcutting-solo.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const CAP = Number(args.CAP ?? 5600), TRACE = Number(args.TRACE ?? 0);
const s = await openBot(account);
attachOwnKillLootGuard(s, { log: l => console.log(l) });
const guard = attachIronmanShopGuard(s, { account });
const t0 = s.tick(), stop = () => existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || s.tick() - t0 >= CAP;
const marks: string[] = [];
const mark = (name: string) => {
    marks.push(`${name}=${s.tick() - t0}`);
    const p = s.sdk.getState()?.player;
    console.log(`MARK ${name} t=${s.tick() - t0} at=${p?.worldX},${p?.worldZ} wc=${s.sdk.getSkill('Woodcutting')?.baseLevel} fl=${s.sdk.getSkill('Fletching')?.baseLevel} coins=${held(s, COINS)} logs=${held(s, NORMAL_LOGS)} e=${p?.runEnergy}`);
};
const log = (l: string) => { if (s.tick() - t0 < TRACE) console.log(l); };
let ok = false, detail = '';
try {
    initPathfinding();
    await skipTutorialFast(s, stop);
    mark('tutorial');
    clearPack(s);
    // A spider or a goblin beside the castle must not pull the player off the trees. The rat needs it on again (readyBow).
    void s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'SDK' }).catch(() => undefined);
    // A second start after a lost connection holds the axe and the knife, and goes on at the oaks.
    if (!held(s, STEEL_AXE) || !held(s, KNIFE)) {
        await walkWaypointsSafe(s, [[KNIFE_AT.x, KNIFE_AT.z, 1]], stop);
        // Only the knife of the world: the pile of another player ends Iron Man status. A taken one is back after 100 ticks.
        for (const from = s.tick(); s.tick() - from < 220 && !held(s, KNIFE) && !stop();) {
            const g = s.sdk.getState()?.groundItems.find(i => i.id === KNIFE && i.x === KNIFE_AT.x && i.z === KNIFE_AT.z);
            if (g) await s.bot.pickupItem(g);
            if (!held(s, KNIFE)) await waitTicks(s, 1);
        }
        if (!held(s, KNIFE)) throw Error('no knife at its place in Lumbridge castle');
        mark('knife');
        const keep = new Set([STEEL_AXE, BRONZE_AXE, KNIFE, NORMAL_LOGS, SHORTBOW, ARROWS, SHAFTS]);
        let want = SHAFT_LOGS + SHORTBOW_LOGS + LONGBOW_LOGS + 1;
        for (let round = 0; round < 4 && !stop(); round++) {
            await chopLogs(s, want, STORE, stop, log);
            mark(`logs${round}`);
            // The bows are cut in the store, away from the spiders at the castle wall.
            await walkWaypointsSafe(s, [[STORE.x, STORE.z, 2]], stop);
            await cutBows(s, 1, stop, log);
            mark(`bows${round}`);
            await openShop(s, STORE_KEEPER, stop);
            const shelf = s.sdk.getState()?.shop?.shopItems.find(i => i.id === LONGBOW_U)?.count ?? 0;
            log(`STORE longbows on the shelf ${shelf}, this pack pays ${storePays(60, held(s, LONGBOW_U), shelf)}`);
            await sellPack(s, keep, stop);
            const missing = STEEL_AXE_PRICE - BRONZE_AXE_PAYS - held(s, COINS), stock = s.sdk.getState()?.shop?.shopItems.find(i => i.id === LONGBOW_U)?.count ?? 0;
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            mark(`sold${round}`);
            if (missing <= 0) break;
            want = longbowsFor(missing, stock) + 1;
        }
        await walkWaypointsSafe(s, [[BOB.x, BOB.z, 2]], stop);
        await openShop(s, /^bob$/i, stop);
        if (held(s, COINS) < STEEL_AXE_PRICE) await sellPack(s, new Set([...keep].filter(i => i !== BRONZE_AXE)), stop);
        for (let i = 0; i < 6 && !held(s, STEEL_AXE) && !stop(); i++) {
            const line = s.sdk.getState()?.shop?.shopItems.find(q => q.id === STEEL_AXE);
            if (!line) throw Error('no steel axe on the shelf of Bob');
            await s.direct({ type: 'shopBuy', slot: line.slot, amount: 1, reason: 'SDK' });
            await waitUntil(s, () => held(s, STEEL_AXE) > 0, { timeoutTicks: 3 });
        }
        if (!held(s, STEEL_AXE)) throw Error(`no steel axe with ${held(s, COINS)} coins`);
    }
    mark('axe');
    if (args.UNTIL === 'axe') ok = true;
    else {
        if (args.BOARD === BOWS_BOARD && (s.sdk.getSkill('Fletching')?.baseLevel ?? 1) < 20) {
            await chopLogs(s, FIRST_LONGBOWS + 1, STORE, stop, log);
            await cutBows(s, 1, stop, log);
            mark('longbows');
        }
        await Promise.all([walkWaypointsSafe(s, [[FARM_ROAD.x, FARM_ROAD.z, 1]], stop), waitTicks(s, 2).then(() => readyBow(s))]);
        mark('farm');
        const goal = xpForLevel(99), taken = await takeRat(s, stop, log);
        mark('oaks');
        if (args.BOARD === BOWS_BOARD) {
            const bowXp = () => s.sdk.getSkillXp('Fletching') ?? 0, over = () => stop() || bowXp() >= goal;
            const sum = { packs: 0, oaks: 0, chopTicks: 0, cutTicks: 0, rolls: 0, damage: 0, noTree: 0, lost: 0 };
            while (!over()) {
                const res = await runRatOaks(s, taken.index, { stop, done: () => (s.sdk.getInventory().length >= 28 && !s.sdk.getInventory().some(i => rest(i.id))) || bowXp() + held(s, OAK_LOGS) * OAK_LONGBOW_XP >= goal, trace: TRACE, junk: rest });
                // An answer to the rat would end the queued cut.
                void s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'SDK' }).catch(() => undefined);
                sum.oaks += held(s, OAK_LOGS);
                const cut = await cutBows(s, 0, over, log, OAK_LOGS);
                void s.direct({ type: 'clickComponent', componentId: RETALIATE_ON, reason: 'SDK' }).catch(() => undefined);
                if (!res.ticks && !cut) await waitTicks(s, 1);
                sum.packs++; sum.chopTicks += res.ticks; sum.cutTicks += cut; sum.rolls += res.rolls; sum.damage += res.damage; sum.noTree += res.noTree; sum.lost += res.lost ? 1 : 0;
                if (sum.packs % 10 === 1) mark(`pack${sum.packs}`);
            }
            mark('done');
            ok = bowXp() >= goal;
            detail = `fletching=${s.sdk.getSkill('Fletching')?.baseLevel} fletchXp=${bowXp()} ${JSON.stringify(sum)}`;
        } else {
            const res = await runRatOaks(s, taken.index, { stop, done: (_rolls, xp) => xp >= goal, trace: TRACE });
            mark('done');
            ok = (s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0) >= 99;
            detail = JSON.stringify(res);
        }
    }
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
const total = s.tick() - t0;
guard();
if (ok && args.UNTIL !== 'axe') {
    // The rat leaves the player before the logout: a hit refuses it for 10 seconds.
    await s.bot.walkTo(2992, 3318, 2).catch(() => undefined);
    await waitTicks(s, 14);
}
await finish([s], ok, `level=${s.sdk.getSkill('Woodcutting')?.baseLevel} xp=${s.sdk.getSkillXp('Woodcutting')} ticks=${total} ${marks.join(' ')} ${detail}`);
