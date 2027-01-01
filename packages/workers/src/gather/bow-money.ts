// A new account earns its first steel axe alone: it chops the trees west of Lumbridge Castle, cuts bows with the knife of the castle cellar
// side, sells them with its starter items at the general store, and buys the axe from Bob. Nothing comes from another player.
//
// Server rules (code-read, vendor/rs-sdk/server/content/scripts): cut_logs.dbrow gives 15 shafts, a shortbow (Fletching 5) or a longbow
// (Fletching 10) for one log; each cut takes 2 ticks. shop.rs2 pays 40% of the cost, 3% less for each unit on the shelf, and at least 10%.
import { isTileWalkable } from '../../../../vendor/rs-sdk/sdk/pathfinding';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { componentId } from '../../../core/src/logout';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { KNIFE, NORMAL_LOGS, OAK_LOGS } from './knife-reset';

type Stop = () => boolean;
type Tile = { readonly x: number; readonly z: number };
export const STEEL_AXE = 1353, BRONZE_AXE = 1351, SHORTBOW_U = 50, LONGBOW_U = 48, STEEL_AXE_PRICE = 200;
export const STORE_KEEPER = /^shop\s?(keeper|assistant)$/i;
/** Aggressive to a low level within one tile (giantspider1, huntmode cowardly). It wanders 10 tiles round 3200,3238. */
const SPIDER = /^giant spider$/i;
const COINS = 995, COST: Readonly<Record<number, number>> = { [SHORTBOW_U]: 23, [LONGBOW_U]: 60 };
/** The logs that become shafts and shortbows before the first longbow, and the longbows that pay for the axe with the starter items. */
export const SHAFT_LOGS = 2, SHORTBOW_LOGS = 5, LONGBOW_LOGS = 6;

const send = (s: Session, a: Record<string, unknown>) => s.direct({ ...a, reason: 'SDK' } as never);
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const here = (s: Session): Tile | undefined => { const p = s.sdk.getState()?.player; return p ? { x: p.worldX, z: p.worldZ } : undefined; };
export const held = (s: Session, id: number): number => countById(s.sdk.getInventory(), id);

/** What the store pays for `n` units when `stock` units of an item that it does not stock itself are on the shelf. */
export function storePays(cost: number, n: number, stock = 0): number {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.floor(cost * Math.max(100, 400 - 30 * (stock + i)) / 1000);
    return sum;
}
export function longbowsFor(missing: number, stock: number): number {
    for (let n = 0; n < 20; n++) if (storePays(COST[LONGBOW_U]!, n, stock) >= missing) return n;
    return 20;
}

/** The steps from `from` to a tile beside each 2x2 tree. */
export function treeSteps(from: Tile, trees: readonly Tile[], open: (x: number, z: number) => boolean, limit = 30): (Tile & { steps: number })[] {
    const steps = new Map<string, number>([[`${from.x},${from.z}`, 0]]), queue: Tile[] = [from], out: (Tile & { steps: number })[] = [];
    const left = new Set(trees);
    for (const at of queue) {
        const d = steps.get(`${at.x},${at.z}`)!;
        for (const t of left) {
            const side = (at.x === t.x - 1 || at.x === t.x + 2) && at.z >= t.z && at.z < t.z + 2, end = (at.z === t.z - 1 || at.z === t.z + 2) && at.x >= t.x && at.x < t.x + 2;
            if (side || end) { out.push({ ...t, steps: d }); left.delete(t); }
        }
        if (d >= limit || !left.size) continue;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const x = at.x + dx, z = at.z + dz, key = `${x},${z}`;
            if (steps.has(key) || !open(x, z) || (dx && dz && (!open(x, at.z) || !open(at.x, z)))) continue;
            steps.set(key, d + 1);
            queue.push({ x, z });
        }
    }
    return out;
}

/** Chop normal trees until the pack holds `want` logs. The knife gives a roll each 3 ticks, and a walk of 4 tiles fits between two rolls. */
export async function chopLogs(s: Session, want: number, toward: Tile, stop: Stop, trace: (l: string) => void = () => {}): Promise<number> {
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a');
    let target: Tile | undefined, delay = -1, clickedAt = -99, logs = held(s, NORMAL_LOGS);
    while (!stop() && held(s, NORMAL_LOGS) < want) {
        const now = s.tick(), t = now + 1, st = s.sdk.getState(), at = here(s);
        if (!st || !at) { await waitTicks(s, 1); continue; }
        eatLow(s);
        const up = st.nearbyLocs.filter(l => /^tree$/i.test(l.name) && l.optionsWithIndex.some(o => /chop/i.test(o.text)));
        const got = held(s, NORMAL_LOGS);
        if (got !== logs) { logs = got; target = undefined; }
        if (!target || !up.some(l => l.x === target!.x && l.z === target!.z)) {
            const spiders = st.nearbyNpcs.filter(n => SPIDER.test(n.name)), cost = (q: Tile & { steps: number }) => q.steps + cheb(q, toward) * 0.35 + (spiders.some(n => cheb({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, q) <= 4) ? 15 : 0);
            const ranked = treeSteps(at, up.filter(l => cheb(l, at) <= 26), (x, z) => isTileWalkable(0, x, z)).sort((a, b) => cost(a) - cost(b));
            target = ranked[0];
            clickedAt = -99;
        }
        const loc = target && up.find(l => l.x === target!.x && l.z === target!.z), acts: Record<string, unknown>[] = [];
        if (st.dialog?.isOpen || st.modalOpen) acts.push({ type: 'closeModal' });
        if (loc) {
            const steps = treeSteps(at, [loc], (x, z) => isTileWalkable(0, x, z))[0]?.steps ?? 99;
            const inv = s.sdk.getInventory(), knife = inv.find(i => i.id === KNIFE)?.slot, log = inv.find(i => i.id === NORMAL_LOGS)?.slot;
            const click = { type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: loc.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex };
            if (delay < t && steps <= 4 && knife !== undefined && log !== undefined) {
                acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log }, { type: 'clickComponent', componentId: makeOne }, click, { type: 'closeModal' });
                delay = t + 2;
                clickedAt = now;
            } else if (now - clickedAt > (clickedAt < 0 ? 0 : knife !== undefined && log !== undefined ? 8 : 14)) { acts.push(click); clickedAt = now; }
            trace(`LOGS t=${now - begin} at=${at.x},${at.z} logs=${got} tree=${loc.x},${loc.z} steps=${steps} delay=${delay - now} n=${acts.map(a => a.type).join('+')} e=${st.player?.runEnergy} ${(st.gameMessages ?? []).filter(m => m.tick === now).map(m => m.text).join('|')}`);
        } else if (cheb(at, toward) > 4 && now - clickedAt > 5) { clickedAt = now; acts.push({ type: 'walkTo', x: toward.x, z: toward.z, running: true }); }
        for (const a of acts) void send(s, a).catch(() => undefined);
        await waitTicks(s, 1);
    }
    return s.tick() - begin;
}

/** Cut logs into bows until `keep` logs are left: shafts to Fletching 5, shortbows to Fletching 10, then longbows. */
export async function cutBows(s: Session, keep: number, stop: Stop, trace: (l: string) => void = () => {}, logs = NORMAL_LOGS): Promise<number> {
    const begin = s.tick(), oak = logs === OAK_LOGS;
    while (!stop() && held(s, logs) > keep) {
        const level = s.sdk.getSkill('Fletching')?.baseLevel ?? 1, st = s.sdk.getState();
        const kind = oak ? (level >= 25 ? 'b' : 'a') : level >= 10 ? 'c' : level >= 5 ? 'b' : 'a';
        const left = held(s, logs) - keep;
        eatLow(s);
        // OpHeldUHandler clears any level-up dialog synchronously via clearPendingAction (sending closeModal instead sets requestModalClose and wipes weakQueue in processQueues).
        // Clicking make1 on the final log avoids leaving a +2 %action_delay or queued cut behind.
        const inv = s.sdk.getInventory(), knife = inv.find(i => i.id === KNIFE)?.slot, log = inv.find(i => i.id === logs)?.slot;
        if (knife === undefined || log === undefined) throw Error('no knife or no logs to cut bows');
        void send(s, { type: 'useItemOnItem', sourceSlot: knife, targetSlot: log }).catch(() => undefined);
        void send(s, { type: 'clickComponent', componentId: componentId(`skill_multi${oak ? 2 : 3}:make${left === 1 ? 1 : 10}_${kind}` as never) }).catch(() => undefined);
        trace(`BOWS t=${s.tick() - begin} logs=${held(s, logs)} fletching=${level} kind=${kind} dialog=${!!st?.dialog?.isOpen} ${(st?.gameMessages ?? []).filter(m => m.tick === s.tick()).map(m => m.text).join('|')}`);
        await waitTicks(s, 1);
    }
    // A step ends the cut that is still queued, so the last logs stay.
    const at = here(s);
    if (at && keep) await send(s, { type: 'walkTo', x: at.x, z: at.z, running: true });
    return s.tick() - begin;
}

export async function openShop(s: Session, keeper: RegExp, stop: Stop): Promise<void> {
    for (let i = 0; i < 8 && !stop(); i++) {
        if (s.sdk.getState()?.shop?.isOpen) return;
        const npc = s.sdk.getState()?.nearbyNpcs.filter(n => keeper.test(n.name) && n.optionsWithIndex.some(o => /^trade$/i.test(o.text))).sort((a, b) => a.distance - b.distance)[0];
        if (!npc) { await waitTicks(s, 1); continue; }
        await send(s, { type: 'interactNpc', npcIndex: npc.index, optionIndex: npc.optionsWithIndex.find(o => /^trade$/i.test(o.text))!.opIndex });
        await waitUntil(s, () => stop() || !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 10 });
    }
    if (!stop() && !s.sdk.getState()?.shop?.isOpen) throw Error(`the shop of ${keeper.source} did not open`);
}

/** Starter items for which each store pays 0 gp. */
const WORTHLESS = [1265, 1925, 1931, 590], ARROWS = 882;
/** Make room for the logs in one tick: wear the arrows and drop what no store pays for. */
export function clearPack(s: Session): void {
    for (const i of s.sdk.getInventory()) {
        const wear = i.id === ARROWS ? i.optionsWithIndex.find(o => /^(wield|wear)$/i.test(o.text))?.opIndex : undefined;
        if (wear !== undefined) void send(s, { type: 'useInventoryItem', slot: i.slot, optionIndex: wear }).catch(() => undefined);
        else if (WORTHLESS.includes(i.id)) void send(s, { type: 'dropItem', slot: i.slot }).catch(() => undefined);
    }
}

/** Food of the starter pack, the cheaper one first. The bread pays 4 gp of the axe. */
const FOOD: readonly { readonly id: number; readonly below: number }[] = [{ id: 315, below: 7 }, { id: 2309, below: 5 }];
/** Eat before the spiders beside the castle can kill a new account with 10 Hitpoints. */
export function eatLow(s: Session): void {
    const hp = s.sdk.getSkill('Hitpoints')?.level ?? 10;
    for (const f of FOOD) {
        const slot = s.sdk.getInventory().find(i => i.id === f.id);
        if (!slot || hp >= f.below) continue;
        void send(s, { type: 'useInventoryItem', slot: slot.slot, optionIndex: slot.optionsWithIndex.find(o => /^eat$/i.test(o.text))?.opIndex ?? 1 }).catch(() => undefined);
        return;
    }
}

/** Sell each item that is not in `keep`, 5 clicks a tick. A click of 10 sells all units of one kind. */
export async function sellPack(s: Session, keep: ReadonlySet<number>, stop: Stop): Promise<number> {
    const before = held(s, COINS);
    for (let round = 0; round < 5 && !stop(); round++) {
        const clicks: Record<string, unknown>[] = [], kinds = new Set<number>();
        for (const i of s.sdk.getInventory()) {
            if (keep.has(i.id) || i.id === COINS || kinds.has(i.id)) continue;
            kinds.add(i.id);
            // The store pays nothing for a rune after the sixth.
            if (round > 0 && i.count > 1) continue;
            clicks.push({ type: 'shopSell', slot: i.slot, amount: held(s, i.id) > 1 ? 10 : 1 });
        }
        if (!clicks.length) break;
        for (let k = 0; k < clicks.length; k += 5) {
            for (const c of clicks.slice(k, k + 5)) void send(s, c).catch(() => undefined);
            await waitTicks(s, 1);
        }
        await waitTicks(s, 1);
        if (round > 0) break;
    }
    return held(s, COINS) - before;
}
