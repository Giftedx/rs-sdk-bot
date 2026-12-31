// A new Iron Man account from level 1 to Mining 99, played alone with the bronze pickaxe of the tutorial. The starter items pay the two boats
// to Ardougne. A log lies beside the road north of Draynor and the knife in the general store of Karamja. One log is enough: the knife sets each
// roll, and no cut ends.
// Nothing comes from another player.
// Usage: bun scripts/iron-mining-solo.ts <account> [CAP=ticks] [TRACE=ticks] [UNTIL=iron]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { initPathfinding, isTileWalkable } from '../vendor/rs-sdk/sdk/pathfinding';
import { disembark, sail, sendTalkPlan } from '../packages/core/src/boat';
import { finish, openBot } from '../packages/core/src/bot';
import { countById } from '../packages/core/src/inventory-count';
import { attachOwnKillLootGuard } from '../packages/core/src/loot/own-kill';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { runIronBeat } from '../packages/workers/src/gather/iron-beat-run';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';
import { RELOG_TICKS } from './iron-fishing-specialist';
import { onStarterIsland } from './rune-starter';

const COINS = 995, SHORTBOW = 841, KNIFE = 946, LOG = 1511, BRONZE_PICKAXE = 1265, BRONZE_AXE = 1351, FARE = 30;
/** pickaxes.obj: mining_rate 7. */
const BRONZE_SWING = 7;
const IRON_LEVEL = 15;
type Tile = { readonly x: number; readonly z: number };
const STORE = { x: 3211, z: 3245 }, SARIM_DOCK = { x: 3028, z: 3218 }, LOG_AT = { x: 3089, z: 3266 }, TREES = { x: 2939, z: 3146 }, KNIFE_AT = { x: 2903, z: 3148 };
const TO_BRIMHAVEN: [number, number, number][] = [[2850, 3175, 5], [2800, 3200, 5], [2774, 3227, 2]];
const FIRST_ORE = { x: 2630, z: 3149 }, IRON = { x: 2603, z: 3234 };
const FIRST_ROCKS: readonly Tile[] = [{ x: 2630, z: 3148 }, { x: 2630, z: 3150 }, { x: 2631, z: 3147 }, { x: 2630, z: 3145 }];
const IRON_ROCKS: readonly Tile[] = [[2602, 3233], [2602, 3234], [2602, 3236], [2605, 3233], [2605, 3235], [2605, 3237]].map(([x, z]) => ({ x: x!, z: z! }));
/** loc.pack: copperrock1, copperrock2, tinrock1, tinrock2. */
const COPPER_AND_TIN = [2090, 2091, 2094, 2095];

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-mining-solo.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
/** The ticks of all logins of the account together, at which the run stops: rank 1 of the board. */
const CAP = Number(args.CAP ?? 4095), TRACE = Number(args.TRACE ?? 0);
const s = await openBot(account);
attachOwnKillLootGuard(s, { log: l => console.log(l) });
const guard = attachIronmanShopGuard(s, { account });
await waitUntil(s, () => !!s.sdk.getState()?.player, { timeoutTicks: 20 });
const t0 = s.tick(), clockFile = `.practice/iron-mining-${account.toLowerCase()}.json`;
/** The ticks of the logins before this one. A new account has none, also when a file of an older account with this name is there. */
let before = 0;
try { if ((s.sdk.getSkillXp('Mining') ?? 0) > 0 || !onStarterIsland(s.sdk.getState()!.player!)) before = JSON.parse(readFileSync(clockFile, 'utf8')).ticks + RELOG_TICKS; } catch { /* the first login has no file */ }
const elapsed = () => before + s.tick() - t0;
const keepClock = () => { mkdirSync('.practice', { recursive: true }); writeFileSync(clockFile, JSON.stringify({ ticks: elapsed() })); };
s.onTick(() => { if ((s.tick() - t0) % 25 === 0) keepClock(); });
const over = () => elapsed() >= CAP || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all');
const held = (id: number) => countById(s.sdk.getInventory(), id);
const level = () => s.sdk.getSkill('Mining')?.baseLevel ?? 1;
const marks: string[] = [];
let minHp = 99;
s.onTick(() => { minHp = Math.min(minHp, s.sdk.getSkill('Hitpoints')?.level ?? 99); });
const mark = (name: string) => {
    marks.push(`${name}=${elapsed()}`);
    const p = s.sdk.getState()?.player;
    console.log(`MARK ${name} t=${elapsed()} at=${p?.worldX},${p?.worldZ} mining=${level()} hp=${s.sdk.getSkill('Hitpoints')?.level} minHp=${minHp} coins=${held(COINS)}`);
};
const walk = (...points: [number, number, number][]) => walkWaypointsSafe(s, points, over);
const at = () => { const p = s.sdk.getState()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
/** The side of the two boats on which the account stands. */
const land = (): 'mainland' | 'karamja' | 'ardougne' => { const p = at(); return p.x < 2745 ? 'ardougne' : p.x < 2963 && p.z < 3235 && !(p.x > 2915 && p.z > 3190) ? 'karamja' : 'mainland'; };
async function take(name: RegExp, id: number, tries: number): Promise<void> {
    for (let i = 0; i < tries && !held(id) && !over(); i++) {
        const pile = s.sdk.findGroundItem(name);
        if (!pile || !(await s.bot.pickupItem(pile)).success) await waitTicks(s, 1);
    }
}

/** Run straight, also past the scorpions of Karamja: a way round them swings with their steps and costs 40 to 60 ticks. */
async function runStraight(...points: [number, number, number][]): Promise<void> {
    const goal = points.at(-1)!;
    const there = () => { const p = s.sdk.getState()?.player; return !!p && Math.max(Math.abs(p.worldX - goal[0]), Math.abs(p.worldZ - goal[1])) <= goal[2] + 1; };
    for (let i = 0; i < 2 && !there() && !over(); i++) await walkPath({ ...await sessionWalker(s), hunters: undefined }, points.map(([x, z, tol]) => ({ x, z, tol })), { maxTicks: 200, stop: over });
    if (!there()) await walk(...points);
}
const send = (a: Record<string, unknown>) => s.direct({ ...a, reason: 'SDK' } as never);

/** Sell all items that the run does not need. The store takes 5 clicks a tick, and a click of 10 sells all units of one kind that it pays for. */
async function sellKit(want: number): Promise<void> {
    const keep = new Set([COINS, KNIFE, LOG, BRONZE_PICKAXE, ...(held(LOG) ? [] : [BRONZE_AXE])]);
    for (let i = 0; i < 8 && !over() && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.getState()?.nearbyNpcs.filter(n => /^shop\s?(keeper|assistant)$/i.test(n.name) && n.optionsWithIndex.some(o => /^trade$/i.test(o.text))).sort((a, b) => a.distance - b.distance)[0];
        if (!npc) { await waitTicks(s, 1); continue; }
        await send({ type: 'interactNpc', npcIndex: npc.index, optionIndex: npc.optionsWithIndex.find(o => /^trade$/i.test(o.text))!.opIndex });
        await waitUntil(s, () => over() || !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 10 });
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error('the general store did not open');
    const kinds = new Map(s.sdk.getInventory().filter(i => !keep.has(i.id)).map(i => [i.id, i] as const)), sold = [...kinds.values()];
    for (let k = 0; k < sold.length; k += 5) {
        for (const i of sold.slice(k, k + 5)) void send({ type: 'shopSell', slot: i.slot, amount: held(i.id) > 1 ? 10 : 1 }).catch(() => undefined);
        await waitTicks(s, 1);
    }
    await waitUntil(s, () => held(COINS) >= want, { timeoutTicks: 1 });
    await send({ type: 'closeModal' });
}

/** Chop one log from a normal tree near this place. */
async function chopLog(): Promise<void> {
    let target: Tile | undefined;
    for (let i = 0; i < 150 && !over() && !held(LOG); i++) {
        const p = s.sdk.getState()?.player, here = { x: p?.worldX ?? 0, z: p?.worldZ ?? 0 }, far = (t: Tile) => Math.max(Math.abs(t.x - here.x), Math.abs(t.z - here.z));
        const trees = (s.sdk.getState()?.nearbyLocs ?? []).filter(l => /^tree$/i.test(l.name) && l.optionsWithIndex.some(o => /chop/i.test(o.text)) && far(l) <= 16).sort((a, b) => far(a) - far(b));
        const tree = trees.find(l => l.x === target?.x && l.z === target.z) ?? trees[0];
        if (tree && (tree.x !== target?.x || tree.z !== target.z || i % 20 === 0)) {
            target = { x: tree.x, z: tree.z };
            void send({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex }).catch(() => undefined);
        }
        await waitTicks(s, 1);
    }
    if (!held(LOG)) throw Error('no log');
}

/** The answers of a boat talk: R goes to the next page, a number is the component of a choice (multi2:com_1 2461, multi3:com_2 2472). */
const SAILOR: readonly ('R' | number)[] = ['R', 'R', 2461, 'R'], CUSTOMS: readonly ('R' | number)[] = ['R', 2461, 'R', 'R', 2472, 'R', 'R', 2461, 'R'];
async function boat(npc: RegExp, choices: RegExp[], deck: Tile, plan: readonly ('R' | number)[]): Promise<void> {
    const talk = async () => {
        const n = (s.sdk.getState()?.nearbyNpcs ?? []).filter(q => npc.test(q.name) && q.optionsWithIndex.some(o => /^talk-to$/i.test(o.text))).sort((a, b) => a.distance - b.distance)[0];
        if (!n) return { success: false, message: 'no sailor in view' };
        await send({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex.find(o => /^talk-to$/i.test(o.text))!.opIndex });
        return { success: await waitUntil(s, () => over() || !!s.sdk.getState()?.dialog?.isOpen, { timeoutTicks: 12 }) };
    };
    const crossed = await sail(s, { npc, choices, deck, stop: over, retryTicks: 1, talk, answerAll: () => sendTalkPlan(s.client, plan) });
    if (!crossed.ok) throw Error(crossed.detail);
    const ashore = await disembark(s, { stop: over, attempts: 6, missTicks: 1 });
    if (!ashore.ok) throw Error(ashore.detail);
}

function blockedNear(rocks: readonly Tile[]): Set<string> {
    const out = new Set<string>();
    for (const r of rocks) for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) if (!isTileWalkable(0, r.x + dx, r.z + dz)) out.add(`${r.x + dx},${r.z + dz}`);
    return out;
}

let ok = false, detail = '';
try {
    initPathfinding();
    await skipTutorialFast(s, over);
    mark('tutorial');
    // A login after a lost connection goes on from the place, the coins and the items of the account.
    if (at().level === 1) await disembark(s, { stop: over, attempts: 6, missTicks: 1 });
    if (land() === 'mainland') {
        if (held(COINS) < 2 * FARE && held(SHORTBOW)) {
            await walk([STORE.x, STORE.z, 2]);
            await sellKit(2 * FARE);
            mark('sold');
        }
        await walk([LOG_AT.x, LOG_AT.z, 2]);
        await take(/^logs$/i, LOG, 2);
        mark('log');
        await walk([3060, 3265, 3], [SARIM_DOCK.x, SARIM_DOCK.z, 2]);
        mark('sarim');
        await boat(/^(seaman|captain tobias)/i, [/^yes please/i], { x: 2956, z: 3143 }, SAILOR);
        mark('karamja');
    }
    if (land() === 'karamja') {
        if (!held(LOG)) {
            await walk([TREES.x, TREES.z, 1]);
            await chopLog();
            mark('chopped');
        }
        if (!held(KNIFE)) {
            await walk([KNIFE_AT.x, KNIFE_AT.z, 1]);
            await take(/^knife$/i, KNIFE, 100);
            if (!held(KNIFE)) throw Error('no knife');
        }
        // The shelf of the first store can hold the same items of other players, and then it pays less.
        if (held(COINS) < FARE) await sellKit(FARE);
        if (held(COINS) < FARE) throw Error(`no fare to Ardougne: ${held(COINS)} coins`);
        mark('knife');
        await runStraight(...TO_BRIMHAVEN);
        mark('brimhaven');
        await boat(/^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], { x: 2683, z: 3268 }, CUSTOMS);
        mark('ardougne');
    }
    if (level() < IRON_LEVEL) {
        await walk([FIRST_ORE.x, FIRST_ORE.z, 0]);
        mark('tin');
        const warm = await runIronBeat(s, { stop: over, done: () => level() >= IRON_LEVEL, rocks: FIRST_ROCKS, rockIds: COPPER_AND_TIN, blocked: blockedNear(FIRST_ROCKS), respawn: 5, swing: BRONZE_SWING, trace: TRACE });
        if (level() < IRON_LEVEL) throw Error(`Mining ${level()} after the first rocks ${JSON.stringify(warm)}`);
        mark('level15');
    }
    await walk([IRON.x, IRON.z, 0]);
    mark('iron');
    if (args.UNTIL === 'iron') ok = true;
    else {
        const res = await runIronBeat(s, { stop: over, done: () => level() >= 99, rocks: IRON_ROCKS, blocked: blockedNear(IRON_ROCKS), swing: BRONZE_SWING, trace: TRACE });
        mark('done');
        ok = level() >= 99;
        detail = JSON.stringify(res);
    }
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
const total = elapsed();
keepClock();
guard();
await finish([s], ok, `level=${level()} xp=${s.sdk.getSkillXp('Mining')} ticks=${total} minHp=${minHp} ${marks.join(' ')} ${detail}`);
