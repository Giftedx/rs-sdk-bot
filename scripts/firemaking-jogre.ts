// Fresh-clock Firemaking 1 to 99 with Jogre bone fires between the log fires (scripts/firemaking-cadence.ts).
// Four helpers lay the logs and the bones of one line of tiles. Four more each hand over a full pack in the 4 ticks between
// two log fires. The player makes no bank trip.
// Usage: bun scripts/firemaking-jogre.ts <account> <helper,helper,...>
//        bun scripts/firemaking-jogre.ts <helper> --supplier <account> --load=<n>   one helper of an external run
// START_LIMIT=<fires>:<tick> ends a run that has fewer fires at that tick. Such a run reports a failure. Off by default.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { walkFromBank } from '../packages/core/src/bank-trip';
import { finish, openBot, serverFromEnv } from '../packages/core/src/bot';
import { countById } from '../packages/core/src/inventory-count';
import type { Session } from '../packages/core/src/inprocess';
import { resolveBotEnvPath } from '../packages/core/src/practice-paths';
import { waitTicks } from '../packages/core/src/ticks';
import { type OwnedAccountsOptions, ownedAccounts, recordOwnedAccount, tradePartners } from '../packages/core/src/tradeguard';
import { levelForXp, xpForLevel } from '../packages/planner/src/curve';
import { type FmOp, JOGRE_XP, OBJ_JOGRE_BONES, runFmOps, TINDERBOX, TRADE_ACCEPT, TRADE_CONFIRM, TRADE_OFFER_ALL } from './firemaking-cadence';
import { FIREMAKING_TIERS } from './firemaking-specialist';
import { externalSupplierName, skipTutorialFast, slotOfId } from './gathering-specialist-lib';

/** The level that starts the timer, and the level where each roll of a fire succeeds (stat_random(firemaking, 64, 512)). */
export const JOGRE_ARM_LEVEL = 30, JOGRE_MIN_LEVEL = 43;
const PACK_ROOM = 27, LOAD = 28;
/** Logs after the plan. They burn when fires were lost. */
const SPARE_LOGS = 33;
/** The first logs of a tier have a log of the tier before beside them, by the level of the new tier. A lost fire leaves
 * the player below that level. */
const LOWER_LOGS: Readonly<Record<number, number>> = { 45: 3, 60: 6, 75: 9 };
/** The helpers that lay a load. The helpers after them hand over one load each. */
const LAYERS = 4;
/** The ticks between two looks at the list of owned accounts, and the longest wait for the helpers in it. */
const OWNED_CHECK_TICKS = 2, OWNED_WAIT_MS = 5_000;
export const JOGRE_FM_HELPERS = 8;

// Rows of the line: z, first x, last x. Each fire pushes the player one tile west, or east at a wall. A row starts at
// most 4 steps from the end of the row before it.
const ROWS: readonly (readonly [number, number, number])[] = [
    [3218, 3230, 3230], [3220, 3233, 3233], [3224, 3233, 3232], [3228, 3231, 3230], [3232, 3231, 3228],
    [3234, 3231, 3224], [3237, 3227, 3215], [3240, 3218, 3215], [3243, 3217, 3216], [3245, 3219, 3216],
    [3249, 3219, 3216], [3253, 3219, 3195], [3254, 3198, 3190], [3257, 3190, 3190], [3261, 3191, 3184],
    [3263, 3187, 3150], [3264, 3153, 3093], [3260, 3095, 3089], [3258, 3094, 3089], [3257, 3094, 3090], [3259, 3095, 3091],
    [3261, 3094, 3093], [3262, 3098, 3093], [3263, 3098, 3092], [3265, 3097, 3096], [3262, 3101, 3099], [3265, 3102, 3098],
];
export const JOGRE_FM_PATH: readonly { x: number; z: number }[] = ROWS.flatMap(([z, a, b]) => Array.from({ length: a - b + 1 }, (_, i) => ({ x: a - i, z })));

/** The last tiles of rows with a wall in the west. The fire pushes the player one tile east there. */
export const JOGRE_WALLS: ReadonlySet<string> = new Set(['3089,3260', '3089,3258', '3090,3257', '3093,3261', '3093,3262', '3092,3263', '3096,3265']);

// One letter for each act: G ground log, P pack log, J Jogre fire, a start of the Jogre timer, l take a log, b take a bone,
// r trade request before a fire, T trade of a full pack after it.
// From a search over the tiles, the pack and the XP curve: 133 logs and 67 Jogre fires from an empty pack.
export const JOGRE_PLAN = 'bGGGbbGGbbGGbbGlbGllGGaPJGllGaPJGGaPJGaPJlGaPJGaPJlGGaPJbGGlbGGaPJlGGaPJlGGaPJrGTGaPJaPJPaPJaPJPaPJaPJPaPJaPJPPaPJ'
    + 'aPJGaPJGGGlrPTGaPJaPJPPaPJaPJPaPJaPJPaPJaPJGaPJaPJGaPJlGaPJrGTGaPJaPJGaPJaPJGGaPJaPJGaPJaPJGaPJaPJGaPJaPJGaPJlGaPJ'
    + 'rGTGaPJaPJGaPJaPJGaPJaPJGaPJaPJGaPJaPJGaPJaPJGaPJbGGllGaPJaPJGGlbGaPJ';
/** The logs and the bones of each trade. */
export const JOGRE_TRADES: readonly (readonly [number, number])[] = [[16, 11], [15, 12], [13, 14], [13, 14]];

type Tile = { x: number; z: number };
/** One try of a trade: where the player asks, where it stands after the fire, and where the helper waits beside both tiles.
 * `stays`: the player lights no log until this trade is done. */
export interface JogreTradeSpot { ask: Tile; trade: Tile; wait: Tile; stays?: true }
export interface JogreTrade { ids: number[]; spots: JogreTradeSpot[]; tick: number }

/** The columns of the trades where the helper waits south of the line. North of it is a wall, or the line itself. */
const TRADE_SOUTH: ReadonlySet<number> = new Set([3161, 3159, 3157]);

export interface JogreRoute {
    ops: FmOp[];
    /** The items that lie on each tile when the player gets there. */
    tiles: { x: number; z: number; ids: number[]; tick: number }[];
    trades: JogreTrade[];
    counts: Record<number, number>;
    logs: number;
    jogres: number;
    xp: number;
    /** Ticks from the first click to the last XP when no roll fails. */
    ticks: number;
}

/** Turns the plan letters into acts with tiles and items. It throws when the pack, the level or the XP does not fit. */
export function buildJogreRoute(plan = JOGRE_PLAN): JogreRoute {
    const ops: FmOp[] = [], tiles: JogreRoute['tiles'] = [], trades: JogreTrade[] = [];
    const goal = xpForLevel(99);
    let xp = 0, logs = 0, jogres = 0, n = 0, tick = 0;
    // Pack logs burn in the order of the pack counts, so a taken log gets its kind from the level at its own fire.
    const packFires: { op: number }[] = [], sources: ({ op: number; tile: number } | { trade: number })[] = [];
    let packBones = 0, packLogs = 0;
    const lower = new Map<number, number>();
    const tile = (k = n) => {
        const p = JOGRE_FM_PATH[k];
        if (!p) throw Error('Jogre plan: the line is too short');
        return tiles[k] ??= { ...p, ids: [], tick: 0 };
    };
    const kind = () => [...FIREMAKING_TIERS].reverse().find(t => levelForXp(xp) >= t.reqLevel)!;
    // The second try of a trade comes one fire later. The logs before and after it lie on the line, because the pack is empty then.
    let again: { fire: number; load: number; size: number } | undefined, waitAt: typeof again;
    const spares: number[] = [];
    const spot = (ask: Tile, trade: Tile): JogreTradeSpot => ({ ask: { x: ask.x, z: ask.z }, trade: { x: trade.x, z: trade.z }, wait: { x: ask.x, z: ask.z + (TRADE_SOUTH.has(ask.x) ? -1 : 1) } });
    for (let i = 0; i < plan.length; i++) {
        const c = plan[i]!;
        if (xp >= goal) throw Error('Jogre plan: acts after level 99');
        const t = tile();
        if (c === 'l' || c === 'b') {
            ops.push({ op: 'take', id: c === 'b' ? OBJ_JOGRE_BONES : 0, x: t.x, z: t.z });
            if (c === 'b') { t.ids.push(OBJ_JOGRE_BONES); packBones++; } else { sources.push({ op: ops.length - 1, tile: n }); packLogs++; }
            if (packBones + packLogs > PACK_ROOM) throw Error('Jogre plan: the pack is full');
            continue;
        }
        if (c === 'r') { ops.push({ op: 'ask', x: t.x, z: t.z, load: trades.length, size: (JOGRE_TRADES[trades.length] ?? [0, 0]).reduce((a, b) => a + b) }); continue; }
        if (c === 'T') {
            const [l, b] = JOGRE_TRADES[trades.length] ?? [0, 0], load = trades.length, size = l + b;
            if (!/r[GP]$/.test(plan.slice(0, i))) throw Error('Jogre plan: a trade needs a request before the fire');
            packLogs += l; packBones += b;
            if (packBones + packLogs > PACK_ROOM) throw Error('Jogre plan: the pack is full');
            for (let k = 0; k < l; k++) sources.push({ trade: load });
            trades.push({ ids: Array.from({ length: b }, () => OBJ_JOGRE_BONES), spots: [spot(tile(n - 1), t)], tick });
            ops.push({ op: 'trade', x: t.x, z: t.z, load, size });
            if (plan.startsWith('GaPJaP', i + 1)) { again = { fire: n + 1, load, size }; trades[load]!.spots.push(spot(tile(n + 1), tile(n + 2))); spares.push(n + 1); }
            continue;
        }
        if (again && n === again.fire && c === 'a') ops.push({ op: 'ask', x: t.x, z: t.z, load: again.load, size: again.size, again: true });
        if (again && n === again.fire + 1 && c === 'J') { ops.push({ op: 'trade', x: t.x, z: t.z, load: again.load, size: again.size, again: true });
            // The kind is the kind of the next log.
            t.ids.push(kind().itemId);
            ops.push({ op: 'ground-log', id: kind().itemId, x: t.x, z: t.z, again: true });
            waitAt = { fire: n + 1, load: again.load, size: again.size };
            again = undefined;
        }
        if (waitAt && n === waitAt.fire && c === 'a') {
            ops.push({ op: 'trade', x: t.x, z: t.z, load: waitAt.load, size: waitAt.size, again: true, wait: true });
            trades[waitAt.load]!.spots.push({ ...spot(t, t), stays: true });
            waitAt = undefined;
        }
        if (c === 'a') {
            if (--packBones < 0 || levelForXp(xp) < JOGRE_ARM_LEVEL) throw Error('Jogre plan: no bone or level for the timer');
            ops.push({ op: 'arm', x: t.x, z: t.z });
            continue;
        }
        t.tick = tick;
        n++;
        if (c === 'J') {
            if (levelForXp(xp) < JOGRE_MIN_LEVEL) throw Error('Jogre plan: this fire can fail');
            t.ids.push(OBJ_JOGRE_BONES);
            ops.push({ op: 'jogre', x: t.x, z: t.z });
            xp += JOGRE_XP; jogres++;
            continue;
        }
        const k = kind();
        xp += k.xp25x; logs++; tick += 4;
        const used = lower.get(k.reqLevel) ?? 0;
        if (c === 'G') t.ids.push(k.itemId);
        if (used < (LOWER_LOGS[k.reqLevel] ?? 0)) { t.ids.push(FIREMAKING_TIERS[FIREMAKING_TIERS.indexOf(k) - 1]!.itemId); lower.set(k.reqLevel, used + 1); }
        if (c === 'P') {
            if (spares.includes(n - 1)) t.ids.push(k.itemId); if (--packLogs < 0) throw Error('Jogre plan: no log in the pack'); packFires.push({ op: ops.length }); }
        ops.push({ op: c === 'G' ? 'ground-log' : 'pack-log', id: k.itemId, x: t.x, z: t.z });
    }
    if (xp < goal) throw Error(`Jogre plan: ends at ${xp} XP`);
    sources.forEach((from, i) => {
        // A log that the plan leaves in the pack is of the last tier.
        const id = packFires[i] ? (ops[packFires[i].op] as { id: number }).id : FIREMAKING_TIERS.at(-1)!.itemId;
        if ('trade' in from) { trades[from.trade]!.ids.push(id); return; }
        (ops[from.op] as { id: number }).id = id;
        tiles[from.tile]!.ids.push(id);
    });
    for (let i = 0; i < SPARE_LOGS; i++) {
        const t = tile(n + i), id = FIREMAKING_TIERS.at(-1)!.itemId;
        t.ids.push(id); t.tick = tick + 4 * i;
        ops.push({ op: 'ground-log', id, x: t.x, z: t.z });
    }
    const counts: Record<number, number> = {};
    for (const t of [...tiles, ...trades]) for (const id of t.ids) counts[id] = (counts[id] ?? 0) + 1;
    return { ops, tiles, trades, counts, logs, jogres, xp, ticks: 3 + (logs - 1) * 4 + 1 };
}

/** The ticks between a drop and its fire: 100 until other players see it, 300 until it goes. */
const DROP_AHEAD = 155;
/** The same for load 0. No failed roll comes before its first fire, so a shorter wait is enough. It leaves 30 more ticks for a
 * bad start before the first items go. */
const FIRST_DROP_AHEAD = 125;
/** The earliest drop before a fire. Other players see the item after 100 ticks. It goes after 300, so a run with many failed
 * rolls still finds its logs. */
const LAST_AHEAD = 165;
/** The ticks from the login to the first click. */
const TO_LINE_TICKS = 15;
/** Files between the processes of an external run. A helper renews its stand file, which holds its name, while it waits at its place. The process
 * of the player writes the go file when all helpers stand, and then the clock of the drops starts. */
const standFile = (account: string, load: number) => `.practice/fm-jogre-stand-${account.toLowerCase()}-${load}`;
const goFile = (account: string) => `.practice/fm-jogre-go-${account.toLowerCase()}`;
const STAND_RENEW_TICKS = 10, STAND_FRESH_MS = 15_000;
/** The ticks that a helper stands ready for the player process: 20 minutes. */
const STAND_TICKS = 3000;
const fileTime = (f: string) => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0;
/** An external helper writes this file when the player can log in. An older file is from another run, and the items of
 * load 0 go 300 ticks after their drop. */
const readyMs = (load: number) => load === 0 ? 40_000 : 180_000;
const readyFile = (account: string, load: number) => `.practice/fm-jogre-ready-${account.toLowerCase()}-${load}`;
/** The expected ticks of the failed rolls below level 43. All of them come in the first 12 logs. */
const EARLY_FAIL_TICKS = 30;
const useTick = (t: { tick: number }) => t.tick + Math.min(EARLY_FAIL_TICKS, t.tick * 0.6);

/** `from`: the first tick when the items of a tile can go to the ground. */
export interface JogreLoad { index: number; tiles: { x: number; z: number; ids: number[]; from: number }[]; ids: number[]; dropTick: number }

/** Splits the line into helper loads. `dropTick` counts from the first click of the player; it is negative before the login. */
export function jogreLoads(route = buildJogreRoute()): JogreLoad[] {
    const loads: JogreLoad[] = [];
    for (const t of route.tiles) for (const id of t.ids) {
        let load = loads.at(-1);
        if (!load || load.ids.length === LOAD) loads.push(load = { index: loads.length, tiles: [], ids: [], dropTick: Math.round(useTick(t) - (loads.length ? DROP_AHEAD : FIRST_DROP_AHEAD)) });
        load.ids.push(id);
        const last = load.tiles.at(-1);
        if (last && last.x === t.x && last.z === t.z) last.ids.push(id);
        else load.tiles.push({ x: t.x, z: t.z, ids: [id], from: Math.round(useTick(t) - LAST_AHEAD) });
    }
    return loads;
}

export const JOGRE_WAIT_TILE = { x: 3226, z: 3221 } as const;
const DRAYNOR_BANK = { x: 3092, z: 3245 } as const;
// North of the Draynor jail: its guards attack a low-level helper near 3121,3252.
const BANK_WAY = [{ x: 3190, z: 3261 }, { x: 3150, z: 3264 }, { x: 3104, z: 3264 }] as const;

/** Save files of the helpers: one load each in the pack. The layers have a second load in the bank. */
export function buildJogreHelperSaves(): { position: { x: number; z: number; level: number }; inventory: { id: number; count: number }[]; bank: { id: number; count: number }[] }[] {
    const route = buildJogreRoute(), loads = jogreLoads(route);
    const rows = (ids: readonly number[]) => [...ids.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<number, number>())].map(([id, count]) => ({ id, count }));
    return [...loads.slice(0, LAYERS), ...route.trades].map((l, i) => ({
        position: { x: JOGRE_WAIT_TILE.x - (i % 4), z: JOGRE_WAIT_TILE.z + (i >> 2), level: 0 },
        inventory: l.ids.map(id => ({ id, count: 1 })),
        bank: rows(i < LAYERS ? loads[i + LAYERS]?.ids ?? [] : []),
    }));
}

const at = (s: Session, t: { x: number; z: number }, d = 0) => {
    const p = s.sdk.getState()?.player;
    return !!p && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= d;
};

async function goTo(s: Session, t: { x: number; z: number }, d: number, stop: () => boolean): Promise<void> {
    for (let n = 0; !at(s, t, d) && n < 60 && !stop(); n++) {
        await s.bot.walkTo(t.x, t.z, d);
        if (!at(s, t, d)) await waitTicks(s, 1);
    }
    if (!at(s, t, d) && !stop()) throw Error(`no way to ${t.x},${t.z}`);
}

async function layLoad(s: Session, load: JogreLoad, clock: () => number, stop: () => boolean): Promise<void> {
    for (let i = 0; i < load.tiles.length && !stop(); i++) {
        const t = load.tiles[i]!;
        for (let n = 0; !at(s, t) && n < 40 && !stop(); n++) {
            if (n % 6 === 5 || i === 0) await s.bot.walkTo(t.x, t.z, 0);
            else { if (n % 3 === 0) void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' }); await waitTicks(s, 1); }
        }
        while (clock() < t.from && !stop()) await waitTicks(s, 1);
        const left = [...s.sdk.getInventory()], slots: number[] = [];
        for (const id of t.ids) {
            const k = left.findIndex(it => it.id === id);
            if (k < 0) { console.log(`WARN load ${load.index}: no ${id} for ${t.x},${t.z}`); continue; }
            slots.push(left.splice(k, 1)[0]!.slot);
        }
        for (const slot of slots) void s.direct({ type: 'dropItem', slot, reason: 'SDK' });
        const next = load.tiles[i + 1];
        if (next) void s.direct({ type: 'walkTo', x: next.x, z: next.z, running: true, reason: 'SDK' });
        await waitTicks(s, 1);
    }
}

/** The items of a load that the pack does not hold, as `<count>x<id>`. */
export function missingItems(ids: readonly number[], pack: readonly { id: number; count?: number }[]): string[] {
    return [...new Set(ids)].map(id => [id, ids.filter(q => q === id).length - countById(pack, id)] as const).filter(([, n]) => n > 0).map(([id, n]) => `${n}x${id}`);
}

/** The ticks before its trade when a helper leaves for its place. */
const TRADE_AHEAD = 130;
/** The ticks with items gone and no trade window after which the trade is complete. */
const TRADE_DONE_TICKS = 2;

/** Hands one load to the player at the first spot where the trade works. It asks only in the two ticks after the push:
 * a later window would stop the next log. */
export async function giveJogreLoad(s: Session, mainName: string, trade: JogreTrade, stop: () => boolean): Promise<boolean> {
    const main = mainName.toLowerCase(), kinds = [...new Set(trade.ids)];
    const send = (a: Parameters<Session['direct']>[0]) => void s.direct(a);
    let gone = 0, seenAt = -1, spotAt = -1;
    for (; !stop(); await waitTicks(s, 1)) {
        const t = s.sdk.getTradeState(), pack = s.sdk.getInventory();
        if (t.isOpen) {
            gone = 0;
            if (t.partner && t.partner.toLowerCase() !== main) send({ type: 'closeModal', reason: 'SDK' });
            else if (t.screen === 'confirm') { if (!t.myAccepted) send({ type: 'clickComponent', componentId: TRADE_CONFIRM, reason: 'SDK' }); }
            else if (!t.myOffer.length) {
                for (const id of kinds) {
                    const slot = pack.find(i => i.id === id)?.slot;
                    if (slot !== undefined) send({ type: 'clickComponentWithOption', ...TRADE_OFFER_ALL, slot, reason: 'SDK' });
                }
                send({ type: 'clickComponent', componentId: TRADE_ACCEPT, reason: 'SDK' });
            } else {
                if (!t.myAccepted) send({ type: 'clickComponent', componentId: TRADE_ACCEPT, reason: 'SDK' });
                send({ type: 'clickComponent', componentId: TRADE_CONFIRM, reason: 'SDK' });
            }
            continue;
        }
        if (!kinds.some(id => pack.some(i => i.id === id))) { if (++gone > TRADE_DONE_TICKS) return true; continue; }
        gone = 0;
        const p = (s.sdk.getState()?.nearbyPlayers ?? []).find(q => q.name.toLowerCase() === main);
        const k = trade.spots.findIndex(o => !p || p.worldZ !== o.trade.z || p.worldX! >= o.trade.x), o = trade.spots[k];
        if (!o) {
            console.log(`WARN trade messages: ${(s.sdk.getState()?.gameMessages ?? []).slice(-6).map(m => `${m.tick} ${m.text}`).join(' | ')} at=${JSON.stringify(s.sdk.getState()?.player?.worldX)}`);
            return false;
        }
        if (p && p.worldX === o.trade.x && p.worldZ === o.trade.z) {
            if (spotAt !== k) { spotAt = k; seenAt = s.tick(); }
            if (o.stays || s.tick() - seenAt < 2) send({ type: 'interactPlayer', playerIndex: p.index, optionIndex: 4, reason: 'SDK' });
        } else if (!at(s, o.wait)) send({ type: 'walkTo', x: o.wait.x, z: o.wait.z, running: true, reason: 'SDK' });
        else if (s.sdk.getState()?.dialog?.isOpen) send({ type: 'closeModal', reason: 'SDK' });
    }
    return false;
}

/** The tick of the route when the player stands on this tile. A helper far up the line does not see the player on the first tile. */
export function jogreClock(route: JogreRoute, p: Tile): number | undefined {
    if (p.x === JOGRE_FM_PATH[0]!.x && p.z === JOGRE_FM_PATH[0]!.z) return 0;
    const t = route.tiles.find(q => q.x === p.x && q.z === p.z);
    return t && Math.round(useTick(t));
}

/** One helper: lays its load at its drop tick, then a second load from the bank. The clock starts when the player stands on the line.
 * A helper after the layers hands its load to the player.
 * `go` says that the first items can go to the ground. They last 300 ticks, so the helper stands and waits for it. */
export async function serveJogreLoad(s: Session, mainName: string, n: number, stop: () => boolean, onReady: () => void, go: () => boolean = () => true): Promise<void> {
    const route = buildJogreRoute(), loads = jogreLoads(route), trade = route.trades[n - LAYERS];
    const mine = n < LAYERS ? [loads[n], loads[n + LAYERS]].filter((l): l is JogreLoad => !!l) : [];
    const first = loads[0]!, early = (mine[0]?.dropTick ?? 0) < 0;
    let zero: number | undefined;
    const seen = () => {
        const p = (s.sdk.getState()?.nearbyPlayers ?? []).find(q => q.name.toLowerCase() === mainName.toLowerCase());
        if (zero === undefined && p) {
            const t = jogreClock(route, { x: p.worldX!, z: p.worldZ! });
            if (t !== undefined) zero = s.tick() - t;
        }
        return zero !== undefined;
    };
    const until = async (ok: () => boolean) => { while (!ok() && !stop()) { seen(); await waitTicks(s, 1); } };
    const lacks = missingItems((trade ?? mine[0]!).ids, s.sdk.getInventory());
    if (lacks.length) throw Error(`load ${n} is not in the pack: ${lacks.join(' ')}`);
    await goTo(s, early ? mine[0]!.tiles[0]! : JOGRE_WAIT_TILE, early ? 1 : 3, stop);
    await until(go);
    const begin = s.tick();
    let k = 0;
    // Load 0 sets the time of the login. A wait for the other loads would only age its items.
    if (n > 0) onReady();
    if (early) {
        const l = mine[0]!;
        await until(() => s.tick() - begin >= l.dropTick - first.dropTick);
        // The player can come to the first tile while this load goes down.
        await layLoad(s, l, () => (seen() ? s.tick() - zero! : s.tick() - begin + first.dropTick), stop);
        console.log(`NOTE load ${l.index} down at ${s.tick() - begin}`);
        k = 1;
    }
    // The player passes the end of loads 1 and 2. It can be gone from the first tile when they are down.
    if (!early || n === 0) await goTo(s, JOGRE_WAIT_TILE, 3, stop);
    // The player logs in when the first tiles show to it.
    if (n === 0) {
        await until(() => s.tick() - begin >= -first.dropTick - TO_LINE_TICKS);
        onReady();
    }
    await until(seen);
    if (trade) {
        const spot = trade.spots[0]!;
        await until(() => s.tick() - zero! >= trade.tick - TRADE_AHEAD);
        for (const t of BANK_WAY) if (t.x > spot.wait.x + 5) await goTo(s, t, 3, stop);
        await goTo(s, spot.wait, 0, stop);
        const ok = await giveJogreLoad(s, mainName, trade, stop);
        console.log(`${ok ? 'NOTE' : 'WARN'} trade ${n - LAYERS} ${ok ? 'done' : 'failed'} at ${s.tick() - zero!}`);
    }
    for (; k < mine.length && !stop(); k++) {
        const l = mine[k]!;
        if (l.index >= LAYERS) {
            for (const t of BANK_WAY) await goTo(s, t, 3, stop);
            await goTo(s, DRAYNOR_BANK, 2, stop);
            await s.bot.openBank();
            for (const id of new Set(l.ids)) {
                const row = s.sdk.getState()?.bank?.items?.find(b => b.id === id), want = l.ids.filter(q => q === id).length;
                if (!row || row.count < want) throw Error(`bank short of ${id}`);
                await s.bot.withdrawItem(row, want, { asNote: false });
            }
            await walkFromBank(s, () => goTo(s, BANK_WAY.at(-1)!, 3, stop));
        }
        await goTo(s, l.tiles[0]!, 1, stop);
        await until(() => zero !== undefined && s.tick() - zero >= l.dropTick);
        await layLoad(s, l, () => s.tick() - zero!, stop);
        console.log(`NOTE load ${l.index} down at ${s.tick() - (zero ?? s.tick())}`);
    }
}

/** Reads START_LIMIT, `<fires>:<tick>`. */
export function parseStartLimit(text: string | undefined): { fires: number; tick: number } | undefined {
    if (!text) return undefined;
    const m = /^([1-9]\d*):([1-9]\d*)$/.exec(text);
    if (!m) throw Error(`START_LIMIT must be <fires>:<tick>, not ${text}`);
    return { fires: Number(m[1]), tick: Number(m[2]) };
}

/** Records an account again when the shared list of owned accounts lost it: two processes that log in at the same time can
 * overwrite each other. Only the process that logged the account in may call this. Returns true when it wrote. */
export function keepOwned(name: string, server: string, opts?: OwnedAccountsOptions): boolean {
    if (ownedAccounts(server, opts).has(name.toLowerCase())) return false;
    recordOwnedAccount(name, server, opts?.verifiedFile);
    return true;
}

/** The partners that the trade guard would refuse. */
export function unownedPartners(names: readonly string[], owned: ReadonlySet<string>): string[] {
    return names.filter(n => !owned.has(n.toLowerCase()));
}

const serverOf = (name: string) => serverFromEnv(readFileSync(resolveBotEnvPath(name), 'utf8'));

/** Keeps the own name of a session in the list until the end of the run. */
async function holdOwned(s: Session, stop: () => boolean): Promise<void> {
    try {
        const server = serverOf(s.name);
        for (; !stop(); await waitTicks(s, OWNED_CHECK_TICKS)) keepOwned(s.name, server);
    } catch (e) { if (!stop()) console.log(`WARN owned accounts ${s.name}: ${String(e)}`); }
}

/** Waits until the trade guard knows every partner. Throws with the missing names. */
async function partnersOwned(account: string, names: readonly string[]): Promise<void> {
    const server = serverOf(account);
    let missing: string[];
    for (const end = Date.now() + OWNED_WAIT_MS; (missing = unownedPartners(names, tradePartners(server))).length > 0; await Bun.sleep(25)) {
        if (Date.now() > end) throw Error(`not in the list of owned accounts: ${missing.join(' ')}`);
    }
}

async function dropJunk(s: Session, stop: () => boolean): Promise<void> {
    for (let n = 0; n < 12 && !stop(); n++) {
        const box = slotOfId(s, TINDERBOX), junk = s.sdk.getInventory().filter(i => i.slot !== box);
        if (!junk.length) return;
        for (const it of junk.slice(0, 4)) void s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
        await waitTicks(s, 1);
    }
}

if (import.meta.main) {
    const argv = process.argv.slice(2), pos = argv.filter(a => !a.startsWith('-') && !a.includes('='));
    const cap = Number(process.env.CAP ?? 900), startLimit = parseStartLimit(process.env.START_LIMIT);
    if (argv.includes('--supplier')) {
        const [name, target] = pos;
        const load = Number(argv.find(a => a.startsWith('--load='))?.slice(7));
        if (!name || !target || !Number.isInteger(load)) throw Error('usage: firemaking-jogre.ts <helper> --supplier <account> --load=<n>');
        mkdirSync('.practice', { recursive: true });
        rmSync(readyFile(target, load), { force: true });
        const s = await openBot(name);
        void holdOwned(s, () => gone && stop());
        let end = s.tick() + STAND_TICKS, stoodAt = 0, renewAt = 0, gone = false;
        const stop = () => existsSync(`.practice/stop-${name}`) || existsSync('.practice/stop-all') || s.tick() >= end;
        const go = () => {
            if (gone) return true;
            if (stoodAt === 0) {
                stoodAt = Date.now();
                console.log(`SUPPLIER_READY ${JSON.stringify({ helper: name, target, load })}`);
            } else if (fileTime(goFile(target)) >= stoodAt) {
                end = s.tick() + 2 * cap;
                return gone = true;
            }
            if (s.tick() >= renewAt) { writeFileSync(standFile(target, load), name); renewAt = s.tick() + STAND_RENEW_TICKS; }
            return false;
        };
        let ok = true, detail = `load ${load} laid`;
        try {
            await serveJogreLoad(s, target, load, stop, () => writeFileSync(readyFile(target, load), ''), go);
            if (!gone) { ok = false; detail = `load ${load} not laid: the player did not start`; }
        } catch (e) { ok = false; detail = String(e); }
        rmSync(standFile(target, load), { force: true });
        await finish([s], ok && !stop(), detail);
        process.exit(ok ? 0 : 1);
    }
    const [account, ...names] = pos;
    if (!account) throw Error('usage: firemaking-jogre.ts <account> <helper,helper,...>');
    const route = buildJogreRoute();
    const helpers: Session[] = [];
    let givers = names.flatMap(t => t.split(',')).filter(Boolean).slice(LAYERS);
    let stopFlag = false;
    let tail: Promise<unknown> = Promise.resolve();
    if (!externalSupplierName()) {
        for (const h of names.flatMap(t => t.split(',')).filter(Boolean)) helpers.push(await openBot(h, { onStop: async () => { console.log(`WARN helper ${h} stopped`); } }));
        if (helpers.length < JOGRE_FM_HELPERS) await finish(helpers, false, `needs ${JOGRE_FM_HELPERS} helpers`);
        let left = helpers.length, go!: () => void;
        const ready = new Promise<void>(res => { go = res; }), standing = new Set<number>();
        tail = Promise.all(helpers.map((h, n) => serveJogreLoad(h, account, n, () => stopFlag, () => { if (--left === 0) go(); }, () => standing.add(n).size === helpers.length)
            .catch(e => { standing.add(n); if (!stopFlag) console.log(`WARN helper ${n}: ${String(e)}`); if (--left === 0) go(); })));
        for (const h of helpers) void holdOwned(h, () => stopFlag);
        await ready;
        try { await partnersOwned(account, givers); } catch (e) { stopFlag = true; await finish(helpers, false, String(e)); }
    } else {
        const each = (f: (account: string, load: number) => string) => Array.from({ length: JOGRE_FM_HELPERS }, (_, n) => f(account, n));
        const all = async (files: string[], ms: (load: number) => number) => {
            const old = () => files.filter((f, n) => Date.now() - fileTime(f) >= ms(n));
            for (const end = Date.now() + readyMs(1); old().length > 0; await Bun.sleep(25)) {
                if (Date.now() > end) throw Error(`helpers not ready: ${old().join(' ')}`);
            }
        };
        for (const f of each(readyFile)) rmSync(f, { force: true });
        await all(each(standFile), () => STAND_FRESH_MS);
        givers = each(standFile).slice(LAYERS).map(f => readFileSync(f, 'utf8'));
        await partnersOwned(account, givers);
        writeFileSync(goFile(account), '');
        await all(each(readyFile), readyMs);
    }
    const main = await openBot(account, { onStop: async () => { stopFlag = true; } });
    const t0 = main.tick();
    void holdOwned(main, () => stopFlag);
    const xp = () => main.sdk.getSkillXp('Firemaking') ?? 0, level = () => main.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
    let lit = 0, slow = false;
    const slowStart = () => slow ||= !!startLimit && lit < startLimit.fires && main.tick() - t0 >= startLimit.tick;
    const stop = () => stopFlag || level() >= 99 || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap || slowStart();
    let ok = false, detail = '';
    try {
        const tut = await skipTutorialFast(main, stop);
        const start = JOGRE_FM_PATH[0]!;
        if ((main.client as { var?: number[] } | undefined)?.var?.[173] !== 1) void main.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
        void main.direct({ type: 'walkTo', x: start.x, z: start.z, running: true, reason: 'SDK' });
        await dropJunk(main, stop);
        await goTo(main, start, 0, stop);
        const begin = main.tick() - t0;
        const trace: string[] = [];
        const r = await runFmOps(main, route.ops, { stop, givers, trace: l => { trace.push(l); if (l.startsWith('FIRE')) lit++; if (!/^(FIRE|ARM|TAKE|ASK|WINDOW)/.test(l)) console.log(`NOTE ${l}`); } });
        for (let n = 0; n < 4 && level() < 99; n++) await waitTicks(main, 1);
        const ticks = main.tick() - t0, logs = r.fires.filter(f => f.op !== 'jogre');
        ok = level() >= 99 && !slow;
        const gaps = logs.slice(1).map((f, i) => f.tick - logs[i]!.tick), late = gaps.map((g, i) => ({ g, i: i + 1 })).filter(q => q.g !== 4);
        console.log(`NOTE log gaps over 4: ${late.map(q => `${q.i}:${q.g}`).join(' ') || 'none'}`);
        if (process.env.FM_TRACE === '1') console.log(trace.map(l => `NOTE ${l}`).join('\n'));
        detail = `level=${level()} xp=${xp()} ticks=${ticks} tut=${tut} start=${begin} logs=${logs.length} jogre=${r.fires.length - logs.length} skipped=${r.skipped} end=${slow ? `slow start, ${lit} fires` : r.reason}`;
    } catch (e) { detail = String(e); }
    stopFlag = true;
    await Promise.race([tail, waitTicks(main, 2)]);
    await finish([...helpers, main], ok, detail);
}
