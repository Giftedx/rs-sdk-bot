// Crafting 1 to 99 of one new Iron Man account. Sheep Shearer and its spun wool bring Crafting 25 (packages/workers/src/gather/sheep-solo.ts). Then
// the account buys and cuts emeralds at the gem trader of Al Kharid, where a normal account sells them into the shop (gem-shelf.ts). This is
// the only Iron Man run that may buy goods of a helper, and it serves the Crafting board alone. The shop guard and /api/ironman watch the status.
// A second start with the chisel and the quest done goes on at the trader.
// Usage: bun scripts/iron-crafting-gems.ts <account> [HELPER=name] [CAP=ticks] [TRACE=ticks] [RELOG=1]
// HELPER plays the helper in this process, for practice. Live, scripts/gem-shelf-helper.ts plays it in its own process.
import { existsSync } from 'node:fs';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { finish, openBot, relogSession } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { offlineClock } from '../packages/core/src/wait-offline';
import { accountServer, fetchIronmanStatus, ironmanStatusUrl, ironmanVerdict } from '../packages/core/src/ironman-status';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { RETALIATE_OFF } from '../packages/core/src/retaliate';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { held } from '../packages/workers/src/gather/bow-money';
import { SHEEP_PEN_GATE_ENTRY } from '../packages/workers/src/gather/foraging';
import { runGemBuyer, runGemHelper, SAPPHIRE_LEVEL, SAVING_STOP_GP } from '../packages/workers/src/gather/gem-shelf';
import {
    AK_GENERAL_STORE,
    BALL_OF_WOOL,
    boardClockTicks,
    BRONZE_SWORD,
    buyShearsAndChisel,
    CHISEL,
    climbSouthStairs,
    COINS,
    completeSheepShearer,
    crossAlKharidTollGate,
    DOMMIK_SHOP,
    dropItemsById,
    fallbackGroundShears,
    GEM_TRADER,
    isSheepComplete,
    LUMBRIDGE_STORE,
    QUEST_WOOL,
    setRunMode,
    SHEARS,
    shearSheepSolo,
    SOUTH_STAIRS_GROUND,
    spinWoolFast,
    startStarterDropper,
    TOLL_WEST,
    walkToFredViaStile,
    WOOL,
} from '../packages/workers/src/gather/sheep-solo';
import { attachIronmanShopGuard, readIronmanShopSaving } from '../packages/workers/src/market/ironman-shop-guard';
import { skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-crafting-gems.ts <account> [HELPER=name] [CAP=ticks] [TRACE=ticks]');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const CAP = Number(args.CAP ?? 1_600);
const TRACE = Number(args.TRACE ?? 0);
/** Ticks between two reads of /api/ironman. */
const STATUS_TICKS = 50;
const ALLOW_RELOG = args.RELOG === '1';

const practice = process.env.SIM_LOCKSTEP === '1';
let stopFlag = false;
let relogging = false;
let pastTicks = 0;
let relogs = 0;
let sessStart = 0;
let s!: Session;
let detachShopGuard: () => void = () => {};

const attach = (next: Session) => {
    detachShopGuard();
    s = next;
    attachOwnKillLootGuard(s, { log: l => console.log(l) });
    detachShopGuard = attachIronmanShopGuard(s, { account });
    sessStart = s.tick();
};

const loggedIn = () => pastTicks + Math.max(0, s.tick() - sessStart);
const scored = () => boardClockTicks(loggedIn(), relogs);
const stop = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || scored() >= CAP;
const marks: string[] = [];
const mark = (name: string) => {
    const t = loggedIn();
    marks.push(`${name}=${t}`);
    const p = s.sdk.getState()?.player;
    console.log(`MARK ${name} t=${t} board=${scored()} at=${p?.worldX},${p?.worldZ},${p?.level} craft=${s.sdk.getSkill('Crafting')?.baseLevel} xp=${s.sdk.getSkillXp('Crafting')} coins=${held(s, COINS)} wool=${held(s, WOOL)} balls=${held(s, BALL_OF_WOOL)} chisel=${held(s, CHISEL)} e=${p?.runEnergy}`);
};
// The helper starts before the buyer has a session.
const trace = (line: string) => { if (!s || loggedIn() < TRACE) console.log(line); };

let ok = false;
let detail = '';
let over = false;
const helper: Session | undefined = args.HELPER ? await openBot(args.HELPER) : undefined;
const served = helper ? runGemHelper(helper, account, { stop: () => over || existsSync('.practice/stop-all'), trace }).catch(e => { console.log(`WARN helper: ${String(e)}`); return { sold: 0 }; }) : undefined;
try {
    initPathfinding();
    attach(await openBot(account, {
        onStop: async () => { stopFlag = true; },
        onSessionEnd: async (_sess, why) => { if (!relogging) { stopFlag = true; console.log(`WARN sheep session ended: ${why}`); } },
    }));
    const offline = ALLOW_RELOG ? offlineClock({ live: !practice, tick: () => s.tick() }) : null;

    const ready = (s.sdk.getSkill('Crafting')?.baseLevel ?? 1) >= SAPPHIRE_LEVEL && held(s, CHISEL) > 0 && (s.sdk.getState()?.player?.worldX ?? 0) >= TOLL_WEST.x;
    if (!ready) {
        await skipTutorialFast(s, stop);
        mark('tutorial');
        void s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'SDK' }).catch(() => undefined);

        // 1. Run to Lumbridge General Store while dropping heavy starter junk (weight < 1 kg, 25 free slots).
        if (!isSheepComplete(s, 0) && (!held(s, CHISEL) || (!held(s, SHEARS) && held(s, WOOL) + held(s, BALL_OF_WOOL) < QUEST_WOOL))) {
            const stopDrop = startStarterDropper(s);
            try {
                await walkWaypointsSafe(s, [[LUMBRIDGE_STORE.x, LUMBRIDGE_STORE.z, 2]], stop);
            } finally {
                stopDrop();
            }
            mark('store-arrive');
            const bought = await buyShearsAndChisel(s, stop);
            dropItemsById(s, [BRONZE_SWORD]);
            mark('store-buy');
            if (!bought.hasShears) {
                await fallbackGroundShears(s, stop);
                mark('ground-shears');
            }
        }

        // 2. Shear 20 wool in Fred's pen (relog once across the 16-sheep 100t regrowth wall when offlineClock exists).
        const doRelog = offline ? async (wait: number): Promise<Session> => {
            const until = Date.now() + wait * LIVE_TICK_MS * 1.05;
            let waited = false;
            const old = s;
            relogging = true;
            try {
                const next = await relogSession(old, {
                    beforeLogin: async () => {
                        if (practice) {
                            if (!waited) await offline.wait(wait);
                        } else {
                            await Bun.sleep(Math.max(0, until - Date.now()));
                        }
                        waited = true;
                    },
                });
                pastTicks += Math.max(1, old.tick() - sessStart);
                relogs++;
                attach(next);
                return next;
            } finally {
                relogging = false;
            }
        } : undefined;

        if (held(s, WOOL) + held(s, BALL_OF_WOOL) < QUEST_WOOL && !isSheepComplete(s, 0)) {
            await walkWaypointsSafe(s, [[SHEEP_PEN_GATE_ENTRY.x, SHEEP_PEN_GATE_ENTRY.z, 1]], stop);
            mark('pen');
            const sheared = await shearSheepSolo(s, QUEST_WOOL, stop, { relog: doRelog, trace });
            s = sheared.session;
            dropItemsById(s, [SHEARS]);
            mark('shear');
        }

        // 3. Spin all 20 wool on Lumbridge Castle L1 wheel (optimal hybrid oploc2/oplocu = 79 ticks).
        if (held(s, WOOL) > 0 && !isSheepComplete(s, 0)) {
            await walkWaypointsSafe(s, [[SOUTH_STAIRS_GROUND.x, SOUTH_STAIRS_GROUND.z, 2]], stop);
            await climbSouthStairs(s, 1, stop);
            mark('wheel-arrive');
            await spinWoolFast(s, stop, trace);
            mark('spin');
            await climbSouthStairs(s, 0, stop);
        }

        // 4. Return to Fred via the north pen stile, burst start + hand-in + completion.
        if (!isSheepComplete(s, 0)) {
            await walkToFredViaStile(s, stop);
            mark('fred-arrive');
            const completed = await completeSheepShearer(s, stop, trace);
            if (!completed) throw Error('Sheep Shearer completion unobserved');
            mark('quest');
        }

        // 5. Direct road to Al Kharid toll gate (1-tick dialogue burst), fallback chisel if needed, end at Gem Trader.
        await walkWaypointsSafe(s, [[TOLL_WEST.x, TOLL_WEST.z, 1]], stop);
        mark('toll-arrive');
        if (!(await crossAlKharidTollGate(s, stop, trace))) throw Error('Al Kharid toll gate crossing failed');
        mark('toll-cross');

        // Keep run active on the last sprint whenever >= 1% energy is available.
        const offRun = s.onTick(() => { void setRunMode(s, true).catch(() => undefined); });
        try {
            if (!held(s, CHISEL)) {
                await walkWaypointsSafe(s, [[DOMMIK_SHOP.x, DOMMIK_SHOP.z, 2]], stop);
                const fallback = await buyShearsAndChisel(s, stop, { needShears: false, needChisel: true, keeper: /^dommik$/i });
                if (!fallback.hasChisel) {
                    await walkWaypointsSafe(s, [[AK_GENERAL_STORE.x, AK_GENERAL_STORE.z, 2]], stop);
                    await buyShearsAndChisel(s, stop, { needShears: false, needChisel: true });
                }
                mark('chisel-fallback');
            }
            await walkWaypointsSafe(s, [[GEM_TRADER.x, GEM_TRADER.z, 2]], stop);
        } finally {
            offRun();
        }
    } else await walkWaypointsSafe(s, [[GEM_TRADER.x, GEM_TRADER.z, 2]], stop);
    if (!held(s, CHISEL) || (s.sdk.getSkill('Crafting')?.baseLevel ?? 1) < SAPPHIRE_LEVEL || !(ready || isSheepComplete(s, 0))) {
        const at = s.sdk.getState()?.player;
        throw Error(`not ready at the gem trader: at=${at?.worldX},${at?.worldZ},${at?.level} xp=${s.sdk.getSkillXp('Crafting')} chisel=${held(s, CHISEL)}`);
    }
    mark('trader');
    // The server's own count of shop savings. The run stops long before the 1,000 gp that end the status, and the local guard stops it at 200 gp.
    const server = accountServer(account);
    let fault = '', reading = false, lastRead = -STATUS_TICKS;
    const offStatus = s.onTick(() => {
        if (!server || reading || fault || s.tick() - lastRead < STATUS_TICKS) return;
        reading = true;
        lastRead = s.tick();
        void fetchIronmanStatus(ironmanStatusUrl(server, account)).then(now => {
            if (now && (ironmanVerdict(undefined, now) === 'lost' || now.shopAdvantageGp > SAVING_STOP_GP)) fault = `Iron Man status at risk: ${JSON.stringify(now)}`;
            else console.log(`STATUS t=${loggedIn()} ${now ? `ironman=${now.ironman} shopSaving=${now.shopAdvantageGp}` : 'unread'}`);
        }).catch(() => undefined).finally(() => { reading = false; });
    });
    const res = await runGemBuyer(s, account, { stop: () => !!fault || stop(), trace }).finally(() => offStatus());
    if (fault) throw Error(fault);
    mark('done');
    ok = (s.sdk.getSkillXp('Crafting') ?? 0) >= xpForLevel(99);
    detail = `gemTicks=${res.ticks} cuts=${res.cut} bought=${res.bought}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}

detachShopGuard();
const total = s ? scored() : 0;
const active = s ? loggedIn() : 0;
over = true;
const sold = await served;
const level = s?.sdk.getSkill('Crafting')?.baseLevel ?? 1;
await finish([...(s ? [s] : []), ...(helper ? [helper] : [])], ok, `level=${level} xp=${s?.sdk.getSkillXp('Crafting')} ticks=${total} loggedIn=${active} relogs=${relogs} shopSaving=${readIronmanShopSaving(account)} helperSold=${sold?.sold ?? '-'} ${marks.join(' ')} ${detail}`);
