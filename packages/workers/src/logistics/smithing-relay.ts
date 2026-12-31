// The helpers and the smith of a Smithing 1 to 99 run at the Seers' Village anvil. One helper sends the new account to
// Camelot with Teleother. Two helpers bring the bars. A load of 25 bars takes 29 ticks: 25 at the anvil and 4 in the trade.
// Every step reads only the client of its own account, so the helpers can run in their own processes.
import type { Session } from '../../../core/src/inprocess';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { componentId } from '../../../core/src/logout';
import { loadPathfinding } from '../../../core/src/pathcache';
import { waitTicks } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';

export const SEERS_BANK_SPOT = { x: 2725, z: 3492, level: 0 } as const;
/** The smith stands south of the anvil. The north side of the anvil is outside the house. */
export const SEERS_SMITH_STAND = { x: 2712, z: 3494, level: 0 } as const;
export const SEERS_GIVER_STANDS = [{ x: 2711, z: 3494, level: 0 }, { x: 2713, z: 3494, level: 0 }] as const;
export const SMITH_GIVERS = SEERS_GIVER_STANDS.length;
export const CAMELOT_LANDING = { x: 2757, z: 3478 } as const;

export const RELAY_BARS = { bronze: 2349, iron: 2351, steel: 2353, mithril: 2359, adamantite: 2361 } as const;
export const RELAY_HAMMER = 2347;
const SOUL = 566, LAW = 563, AIR = 556;
const BACKPACK = 28;

export interface SmithRun { product: number; bar: number; bars: number; level: number; count: number }
export type SmithLoad = readonly SmithRun[];
type BarCount = { id: number; count: number };
const B = RELAY_BARS;
const XP_PER_BAR: Record<number, number> = { [B.bronze]: 312.5, [B.iron]: 625, [B.steel]: 937.5, [B.mithril]: 1250, [B.adamantite]: 1562.5 };
const run = (product: number, bar: number, bars: number, level: number, count: number): SmithRun => ({ product, bar, bars, level, count });
const plate = { steel: run(1119, B.steel, 5, 48, 1), mithril: run(1121, B.mithril, 5, 68, 1), adamantite: run(1123, B.adamantite, 5, 88, 1) };
const xpOf = (r: SmithRun) => XP_PER_BAR[r.bar]! * r.bars * r.count;
const totalXp = (runs: readonly SmithRun[]) => runs.reduce((xp, r) => xp + xpOf(r), 0);

// Bronze and iron: the first item of each kind is made at the level that it needs.
const FIRST_LOAD: SmithLoad = [
    run(1205, B.bronze, 1, 1, 1), run(1205, B.bronze, 1, 1, 1), run(1321, B.bronze, 2, 5, 1), run(1337, B.bronze, 3, 9, 1),
    run(1337, B.bronze, 3, 9, 1), run(1117, B.bronze, 5, 18, 1), run(1335, B.iron, 3, 24, 3),
];
const SECOND_LOAD: SmithLoad = [run(1115, B.iron, 5, 33, 5)];
const THIRD_LOAD_IRON = run(1115, B.iron, 5, 33, 1);

export interface SmithStock { steel: number; mithril: number; adamantite: number }
export const FULL_SMITH_STOCK: SmithStock = { steel: 95, mithril: 280, adamantite: 340 };

/** The loads for the bars in stock. All platebodies take 5 ticks, so the shortest plan has the fewest of them. Each
 *  metal waits for its level. Throws when the stock cannot reach level 99. */
export function smithLoads(stock: SmithStock = FULL_SMITH_STOCK): SmithLoad[] {
    const start = totalXp([...FIRST_LOAD, ...SECOND_LOAD, THIRD_LOAD_IRON]);
    let best: { steel: number; mithril: number; adamantite: number; items: number } | undefined;
    for (let steel = 0; steel <= Math.floor(stock.steel / 5); steel++) {
        const afterSteel = start + steel * xpOf(plate.steel);
        if (afterSteel < xpForLevel(plate.mithril.level)) continue;
        for (let mithril = 0; mithril <= Math.floor(stock.mithril / 5); mithril++) {
            const afterMithril = afterSteel + mithril * xpOf(plate.mithril);
            const adamantite = Math.max(0, Math.ceil((xpForLevel(99) - afterMithril) / xpOf(plate.adamantite)));
            if (adamantite > 0 && afterMithril < xpForLevel(plate.adamantite.level)) continue;
            if (adamantite * 5 > stock.adamantite) continue;
            const items = steel + mithril + adamantite;
            if (!best || items < best.items) best = { steel, mithril, adamantite, items };
        }
    }
    if (!best) throw Error(`smithing stock cannot reach level 99: ${JSON.stringify(stock)}`);
    const items = [
        THIRD_LOAD_IRON, ...Array<SmithRun>(best.steel).fill(plate.steel), ...Array<SmithRun>(best.mithril).fill(plate.mithril),
        ...Array<SmithRun>(best.adamantite).fill(plate.adamantite),
    ];
    const loads: SmithLoad[] = [FIRST_LOAD, SECOND_LOAD];
    for (let i = 0; i < items.length; i += 5) {
        const load: SmithRun[] = [];
        for (const item of items.slice(i, i + 5)) {
            const last = load.at(-1);
            if (last?.product === item.product) last.count++;
            else load.push({ ...item });
        }
        loads.push(load);
    }
    return loads;
}

/** `95,280,340` is steel, mithril, adamantite. The smith and both helpers must get the same text. */
export function parseSmithStock(text: string | undefined): SmithStock {
    if (!text) return FULL_SMITH_STOCK;
    const counts = text.split(',').map(Number);
    if (counts.length !== 3 || counts.some(n => !Number.isSafeInteger(n) || n < 0)) throw Error(`bad smithing stock "${text}": want steel,mithril,adamantite`);
    return { steel: counts[0]!, mithril: counts[1]!, adamantite: counts[2]! };
}

const addTo = (m: Map<number, number>, id: number, n: number) => m.set(id, (m.get(id) ?? 0) + n);

/** The bars that the smith must hold after the trade of load `li`: the load and one bar of the next load. The client
 *  shows the new bars one tick late, so this one bar opens the anvil in the tick in which the trade ends. */
export function barsAfterTrade(loads: readonly SmithLoad[], li: number): Map<number, number> {
    const m = new Map<number, number>();
    for (const r of loads[li]!) addTo(m, r.bar, r.bars * r.count);
    const next = loads[li + 1]?.[0];
    if (next) addTo(m, next.bar, 1);
    return m;
}

/** The items that the helper brings for load `li`. */
export function deliveryOf(loads: readonly SmithLoad[], li: number): BarCount[] {
    const m = barsAfterTrade(loads, li);
    if (li > 0) addTo(m, loads[li]![0]!.bar, -1);
    const bars = [...m].filter(([, count]) => count > 0).map(([id, count]) => ({ id, count }));
    return li === 0 ? [{ id: RELAY_HAMMER, count: 1 }, ...bars] : bars;
}

export function relayTotals(loads: readonly SmithLoad[]): BarCount[] {
    const m = new Map<number, number>();
    for (let li = 0; li < loads.length; li++) for (const d of deliveryOf(loads, li)) addTo(m, d.id, d.count);
    return [...m].map(([id, count]) => ({ id, count }));
}

/** What the caster holds at the start: two Teleothers (one is a spare) and one Camelot Teleport. */
export const CASTER_RUNES: readonly BarCount[] = [{ id: SOUL, count: 4 }, { id: LAW, count: 3 }, { id: AIR, count: 5 }];
/** Helper 1 is the caster. It brings loads 2, 4, 6 and so on, so it has the time of load 1 to fetch its first bars. */
export const CASTER_INDEX = 1;
export const giverOfLoad = (li: number) => li % SMITH_GIVERS;

/** All bars and runes of one helper for the whole run. */
export function helperTotals(loads: readonly SmithLoad[], index: number): BarCount[] {
    const m = new Map<number, number>();
    for (let li = index; li < loads.length; li += SMITH_GIVERS) for (const d of deliveryOf(loads, li)) addTo(m, d.id, d.count);
    if (index === CASTER_INDEX) for (const r of CASTER_RUNES) addTo(m, r.id, r.count);
    return [...m].map(([id, count]) => ({ id, count }));
}

const lower = (x: string) => x.toLowerCase().replace(/[\s_\u00a0-]+/g, ' ');
const playerNamed = (s: Session, name: string) => s.sdk.getNearbyPlayers().find(p => lower(p.name) === lower(name));
const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const slotOf = (s: Session, id: number) => s.sdk.getInventory().find(i => i.id === id)?.slot;
const send = (s: Session, action: Record<string, unknown>) => void s.direct({ ...action, reason: 'SDK' } as Parameters<Session['direct']>[0]);
const at = (s: Session, to: { x: number; z: number }, tol = 0) => {
    const p = s.sdk.getState()?.player;
    return !!p && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol;
};
/** A trade request to a player who is not beside us starts a walk, so both sides ask only side by side. */
const beside = (s: Session, a: { x: number; z: number }) => {
    const p = s.sdk.getState()?.player;
    return !!p && Math.abs(p.worldX - a.x) + Math.abs(p.worldZ - a.z) === 1;
};
const nearCamelot = (s: Session) => at(s, CAMELOT_LANDING, 12);

// The way into the smithy is its south-west door. Fixed corners need no route search, which would hold the tick.
type Corner = { x: number; z: number; tol: number };
const SMITHY_DOOR_WAY: readonly Corner[] = [{ x: 2710, z: 3486, tol: 1 }, { x: 2708, z: 3489, tol: 0 }, { x: 2708, z: 3491, tol: 0 }, { x: 2709, z: 3491, tol: 0 }];
const CAMELOT_TO_SEERS: readonly Corner[] = [{ x: 2741, z: 3478, tol: 2 }, { x: 2731, z: 3484, tol: 2 }];
const BANK_DOOR: Corner = { x: 2725, z: 3486, tol: 1 };
const ANVIL_TO_BANK: readonly Corner[] = [{ x: 2709, z: 3491, tol: 0 }, { x: 2708, z: 3491, tol: 0 }, { x: 2708, z: 3489, tol: 0 }, { x: 2710, z: 3486, tol: 1 }, BANK_DOOR];

// Walk `way` with no game: the first click ends it. It reads the map and the doors of the way from the disk.
async function dryWalk(from: { x: number; z: number }, way: readonly Corner[]): Promise<void> {
    let clicked = false;
    const state = { tick: 1, inGame: true, player: { worldX: from.x, worldZ: from.z, level: 0 }, inventory: [], equipment: [], skills: [], nearbyLocs: [], nearbyNpcs: [], nearbyPlayers: [], gameMessages: [], prayers: {} };
    const w = await sessionWalker({
        sdk: { getState: () => state, getInventory: () => [], getSkill: () => null },
        client: { var: [] },
        onTick: cb => { const timer = setInterval(cb, 1); return () => clearInterval(timer); },
        direct: async a => { clicked ||= a.type === 'walkTo'; },
    });
    await walkPath(w, [...way], { maxTicks: 5, stop: () => clicked });
}

/** Load the path data before the login. The first walk would load it otherwise and hold a tick for 150 to 550 ms. */
export async function preloadRelay(): Promise<void> {
    await Promise.all([
        loadPathfinding(), import('../../../core/src/danger'), import('../../../core/src/reach'), import('../../../core/src/route-service-client'),
    ]);
    await dryWalk(CAMELOT_LANDING, [...CAMELOT_TO_SEERS, BANK_DOOR, { ...SEERS_BANK_SPOT, tol: 0 }]);
    await dryWalk(SEERS_BANK_SPOT, [BANK_DOOR, ...SMITHY_DOOR_WAY, { ...SEERS_SMITH_STAND, tol: 0 }]);
}

async function runWay(s: Session, way: readonly Corner[], to: { x: number; z: number }, stop: () => boolean): Promise<void> {
    const RUN_ON = 153, RUN_VARP = 173;
    if (((s.client as { var?: number[] } | undefined)?.var?.[RUN_VARP] ?? 0) !== 1) send(s, { type: 'clickComponent', componentId: RUN_ON });
    const w = await sessionWalker(s);
    const end = { x: to.x, z: to.z, tol: 0 };
    for (let tries = 0; tries < 3 && !at(s, to) && !stop(); tries++) await walkPath(w, tries ? [end] : [...way, end], { maxTicks: 120, stop });
    if (!at(s, to) && !stop()) throw Error(`no way to ${to.x},${to.z}`);
}

// The server reads 5 of these packets from one player in a tick. The sixth waits for the next tick.
const PACKETS_PER_TICK = 5;
// A new account holds 18 starter items, and the server closes a trade whose items do not fit. A drop does not stop a walk.
const dropSome = (s: Session, count: number) => { for (const i of s.sdk.getInventory().slice(0, count)) send(s, { type: 'dropItem', slot: i.slot }); };

// The walk needs the other packets: a walk click that waits a tick stops the runner.
const DROPS_WHILE_WALKING = 2;

/** Smith side: run from the teleport to the anvil and drop the last starter items on the way. */
export async function walkCamelotToAnvil(s: Session, stop: () => boolean): Promise<void> {
    let walking = true;
    const walk = runWay(s, [...CAMELOT_TO_SEERS, ...SMITHY_DOOR_WAY], SEERS_SMITH_STAND, stop).finally(() => { walking = false; });
    while ((walking || s.sdk.getInventory().length > 0) && !stop()) { dropSome(s, DROPS_WHILE_WALKING); await waitTicks(s, 1); }
    await walk;
}

/** Smith side: turn Accept Aid on (its default is off), drop the starter items and accept the teleport offer. */
export async function acceptTeleother(s: Session, deadline: number): Promise<void> {
    const offer = componentId('teleport_other'), accept = componentId('teleport_other:teleport_accept');
    // The options tab is one of two interfaces, one for each detail mode. The server ignores the one that is not shown.
    const aid = [componentId('options:accept_aid_on'), componentId('options_ld:com_33')];
    let aidAt = -10;
    while (!nearCamelot(s)) {
        if (s.tick() >= deadline) throw Error('Teleother Camelot did not arrive');
        const st = s.sdk.getState();
        if (st?.modalOpen && st.modalInterface === offer) send(s, { type: 'clickComponent', componentId: accept });
        else {
            let left = PACKETS_PER_TICK;
            if (s.tick() - aidAt >= 6) { aidAt = s.tick(); for (const c of aid) { send(s, { type: 'clickComponent', componentId: c }); left--; } }
            dropSome(s, left);
        }
        await waitTicks(s, 1);
    }
}

/** Caster side: Teleother Camelot on the smith, then Camelot Teleport for the caster when the smith is gone. */
export async function castTeleother(s: Session, smith: string, stop: () => boolean): Promise<boolean> {
    const other = componentId('magic:teleother_camelot'), own = componentId('magic:camelot_teleport');
    let castAt = -20, souls = held(s, SOUL);
    while (!stop() && !nearCamelot(s)) {
        const target = playerNamed(s, smith);
        if (held(s, SOUL) < souls) { souls = held(s, SOUL); castAt = s.tick(); }
        if (target) {
            // The spell has a pause of 10 ticks. A refused cast (Accept Aid is still off) takes no rune and has no pause.
            if (s.tick() - castAt >= 11) send(s, { type: 'spellOnPlayer', playerIndex: target.index, spellComponent: other });
        } else if (castAt >= 0) send(s, { type: 'clickComponent', componentId: own });
        await waitTicks(s, 1);
    }
    return nearCamelot(s);
}

const OFFER_ITEM = 'tradeside:inv', ACCEPT = 'trademain:accept', CONFIRM = 'tradeconfirm:accept';
const offerAll = (s: Session, ids: Iterable<number>) => {
    for (const id of ids) {
        const slot = slotOf(s, id);
        if (slot !== undefined) send(s, { type: 'clickComponentWithOption', componentId: componentId(OFFER_ITEM), optionIndex: 4, slot });
    }
};
const click = (s: Session, name: string) => send(s, { type: 'clickComponent', componentId: componentId(name) });
// The server reads the players in a random order, and draws a new order every 100 to 150 ticks (PlayerLoop.ts). With T0
// the tick of both requests, and T1 the tick of both offers, each side sends the same packets in both orders:
//   helper first: T2 the helper accepts both screens, and the smith's accept ends the trade. Its bar opens the anvil in T2.
//   smith first:  T2 the smith accepts both screens, and the helper's accept ends the trade. The bar opens the anvil in T3.
// A request while a trade is open closes it. Between its two screens the client shows no trade for a moment.
const TRADE_GONE_TICKS = 4;

/** Helper side of one trade: ask in every tick, offer everything, accept both screens. */
export async function giveLoad(
    s: Session, smith: string, load: readonly BarCount[], stop: () => boolean, absentTicks = 180,
): Promise<'ok' | 'finished' | 'aborted'> {
    let opened = false, closedTicks = 0, seenAt = -1;
    while (!stop()) {
        const t = s.sdk.getTradeState(), target = playerNamed(s, smith);
        if (target) seenAt = s.tick();
        if (!t.isOpen) {
            closedTicks++;
            if (opened && load.every(l => held(s, l.id) < l.count)) return 'ok';
            if (seenAt >= 0 && s.tick() - seenAt >= absentTicks) return 'finished';
            if (target && beside(s, target) && (!opened || closedTicks >= TRADE_GONE_TICKS)) {
                opened = false;
                send(s, { type: 'interactPlayer', playerIndex: target.index, optionIndex: 4 });
            }
        } else if (t.partner && lower(t.partner) !== lower(smith)) {
            send(s, { type: 'closeModal' });
        } else {
            opened = true; closedTicks = 0;
            if (t.screen === 'confirm') { if (!t.myAccepted) click(s, CONFIRM); }
            else if (!t.myOffer.length) { offerAll(s, load.map(l => l.id)); click(s, ACCEPT); }
            else { if (!t.myAccepted) click(s, ACCEPT); click(s, CONFIRM); }
        }
        await waitTicks(s, 1);
    }
    return 'aborted';
}

/** The product kinds that must go so that `incoming` bars fit. The kind with the most items goes first. */
export function productsToHandOver(inv: readonly { id: number }[], keep: ReadonlySet<number>, incoming: number): number[] {
    const kinds = new Map<number, number>();
    for (const i of inv) if (!keep.has(i.id)) addTo(kinds, i.id, 1);
    let over = inv.length + incoming - BACKPACK;
    const out: number[] = [];
    for (const [id, count] of [...kinds].sort((a, b) => b[1] - a[1])) {
        if (over <= 0 || out.length >= PACKETS_PER_TICK - 1) break;
        out.push(id);
        over -= count;
    }
    return out;
}

type Anvil = { x: number; z: number; id: number };
export function useBar(s: Session, slot: number, anvil: Anvil): void {
    send(s, { type: 'useItemOnLoc', itemSlot: slot, x: anvil.x, z: anvil.z, locId: anvil.id });
}

/** Smith side of one trade. The finished items go to the helper. In the tick in which the trade ends, the smith uses
 *  the bar that it still holds on the anvil. A second try waits until it sees the bars. */
export async function takeLoad(s: Session, giver: string, loads: readonly SmithLoad[], li: number, anvil: Anvil, deadline: number): Promise<void> {
    const want = barsAfterTrade(loads, li), total = sumCounts(deliveryOf(loads, li));
    const keep = new Set<number>([RELAY_HAMMER, ...Object.values(RELAY_BARS)]);
    const done = () => held(s, RELAY_HAMMER) > 0 && [...want].every(([id, count]) => held(s, id) >= count);
    let opened = false, closedTicks = 0, tries = 0, offered = false;
    while (!done()) {
        if (s.tick() >= deadline) throw Error(`load ${li + 1} did not arrive from ${giver}`);
        const t = s.sdk.getTradeState();
        if (!t.isOpen) {
            closedTicks++;
            const target = playerNamed(s, giver);
            if (target && beside(s, target) && (!opened || closedTicks >= TRADE_GONE_TICKS)) {
                if (opened) { opened = false; offered = false; tries++; console.log(`SMITH_TRADE_RETRY load=${li + 1} try=${tries} tick=${s.tick()}`); }
                send(s, { type: 'interactPlayer', playerIndex: target.index, optionIndex: 4 });
            }
        } else {
            opened = true; closedTicks = 0;
            const openAnvil = () => {
                const slot = slotOf(s, loads[li]![0]!.bar);
                if (li > 0 && tries === 0 && slot !== undefined) useBar(s, slot, anvil);
            };
            if (t.screen === 'confirm') {
                if (!t.myAccepted) { click(s, CONFIRM); if (t.partnerAccepted) openAnvil(); }
            } else if (!offered) {
                offered = true;
                offerAll(s, productsToHandOver(s.sdk.getInventory(), keep, total));
                click(s, ACCEPT);
            } else if (sumCounts(t.theirOffer) >= total) {
                if (!t.myAccepted) click(s, ACCEPT);
                click(s, CONFIRM);
                if (t.myAccepted) openAnvil();
            }
        }
        await waitTicks(s, 1);
    }
}

export interface RelayHelperOptions {
    index: number;
    smith: string;
    loads: readonly SmithLoad[];
    stop: () => boolean;
    /** Deposit everything and take exactly these items at the bank where the helper stands. */
    withdraw: (items: readonly BarCount[]) => Promise<void>;
    ready?: () => void;
}

/** One helper for the whole run. Helper 0 starts at the Seers' Village bank with load 1. Helper 1 starts in Lumbridge
 *  with the runes. Both must be ready before the smith logs in. */
export async function runRelayHelper(s: Session, o: RelayHelperOptions): Promise<'done' | 'aborted'> {
    const stand = SEERS_GIVER_STANDS[o.index]!;
    if (o.index === CASTER_INDEX) {
        o.ready?.();
        if (!await castTeleother(s, o.smith, o.stop)) return 'aborted';
        await runWay(s, [...CAMELOT_TO_SEERS, BANK_DOOR], SEERS_BANK_SPOT, o.stop);
    }
    for (let li = o.index; li < o.loads.length && !o.stop(); li += SMITH_GIVERS) {
        const load = deliveryOf(o.loads, li);
        if (!load.every(d => held(s, d.id) === d.count)) {
            if (beside(s, SEERS_SMITH_STAND)) await runWay(s, ANVIL_TO_BANK, SEERS_BANK_SPOT, o.stop);
            await o.withdraw(load);
        }
        if (!at(s, stand)) await runWay(s, [BANK_DOOR, ...SMITHY_DOOR_WAY], stand, o.stop);
        if (li === 0) o.ready?.();
        const res = await giveLoad(s, o.smith, load, o.stop);
        if (res !== 'ok') return res === 'finished' ? 'done' : 'aborted';
    }
    return o.stop() ? 'aborted' : 'done';
}
