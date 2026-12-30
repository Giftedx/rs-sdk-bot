// The small moves that a quest script on scripts/generated/quest-lib.ts shares with the others: shut a page, go to a spot,
// talk, click an item, a loc or a npc, a bank stop and an errand loop that fails on a state that does not move.
import type { openQuest } from '../generated/quest-lib';
import { closeBankChecked, coinsMissing, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { bankStock, itemName } from '../../packages/core/src/trip';
import { accountServer } from '../../packages/core/src/quest-complete';

export type Quest = Awaited<ReturnType<typeof openQuest>>;
export interface Spot { x: number; z: number; level?: number; tol?: number }
export interface LocAt { id: number; x: number; z: number; level?: number }

export const TELEPORT_RUNES = [554, 555, 556, 557, 563];
const COINS = 995;

/** The amounts to take so that the pack holds `want` of each id, as far as the bank has them. */
export function bankTakes(want: readonly (readonly [number, number])[], held: (id: number) => number, stock: (id: number) => number): { id: number; amount: number }[] {
    return want.map(([id, n]) => ({ id, amount: Math.min(stock(id), n - held(id)) })).filter(t => t.amount > 0);
}

/** `walk` replaces the plain walk for a quest whose places have ways in and out that the router does not know. */
/** The failure text of a shop that gave nothing: the lack of coins when the pack holds fewer than `need`, else `why`. */
export const shopFailure = (why: string, coins: number, need: number): string => coins < need ? `${why}, the pack ${coinsMissing('', coins, need).trim()}` : why;

export function errandKit(q: Quest, name: string, walk?: (label: string, to: Spot) => Promise<void>) {
    const p = prepHandle(q);
    const word = (n: number): number => (q.s.client as { var?: number[] } | undefined)?.var?.[n] ?? 0;
    const held = (id: number): number => q.cnt(id);
    const worn = (): { id: number; slot: number; count: number }[] => q.s.sdk.getEquipment().filter((i: any) => i.count > 0) as any;
    const wearing = (id: number): boolean => worn().some(i => i.id === id);
    const free = (): number => 28 - q.inv().length;
    const modal = (): boolean => q.dialogOpen() || ((q.s.client as any)?.mainModalId ?? -1) !== -1;
    // A page ends with the next click in the world. A spell or an item click needs it shut.
    const shut = async () => {
        if (!modal()) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !modal(), 3);
    };
    const go = async (label: string, to: Spot) => {
        if (walk) return walk(label, to);
        await shut();
        if (q.lvl() === (to.level ?? 0) && q.near(to.x, to.z, to.tol ?? 2)) return;
        await q.travel(label, { x: to.x, z: to.z, level: to.level ?? 0, tol: to.tol ?? 2 });
    };
    /** Talk until ok(). The page of the last answer stays open unless `hold` asks to see it to its end. */
    const talk = async (label: string, re: RegExp, at: Spot, pats: RegExp[], ok: () => boolean, max = 60, hold = false) => {
        const n = q.npc(re);
        if (!ok() && (!n || q.lvl() !== (at.level ?? 0) || n.distance > 7 || n.reachable === false)) await go(label, { tol: 3, ...at });
        for (let k = 0; k < 4 && !ok(); k++) await q.talk(label, re, pats, ok, { x: at.x, z: at.z }, max, true, undefined, undefined, hold ? () => true : undefined);
        if (!ok()) await q.fail(`${label}: no answer that moves the quest`);
    };
    const locOf = (l: LocAt): any => q.findLoc((k: any) => k.x === l.x && k.z === l.z && k.id === l.id) ?? l;
    const useLoc = (label: string, l: LocAt, op: number, ok: () => boolean, ticks = 12, tries = 4) => q.step(label, () => q.opLoc(locOf(l), op), ok, ticks, tries);
    const itemOnLoc = (label: string, id: number, l: LocAt, ok: () => boolean, ticks = 12, tries = 4) => q.step(label, () => q.useOnLoc(id, locOf(l)), ok, ticks, tries);
    const itemOnItem = async (label: string, used: number, on: number, ok: () => boolean, ticks = 4, tries = 4) => {
        await shut();
        await q.step(label, () => q.useOnItem(used, on), ok, ticks, tries);
    };
    /** The npc option that `op` names, on the nearest npc that `pick` allows, and on one behind a closed door only when no other is near. */
    const npcOp = async (label: string, pick: (n: any) => boolean, op: RegExp, ok: () => boolean, ticks = 10, tries = 5) => {
        const find = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => pick(n) && n.optionsWithIndex?.some((o: any) => op.test(o.text)))
            .sort((a: any, b: any) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance)[0];
        await q.waitUntil(() => !!find() || ok(), 10);
        await q.step(label, () => {
            const n = find();
            if (!n) return { success: false, message: `no npc with ${op}` };
            return q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex.find((o: any) => op.test(o.text)).opIndex, reason: 'SDK' });
        }, ok, ticks, tries);
    };
    const itemOnNpc = async (label: string, id: number, re: RegExp, ok: () => boolean, ticks = 10, tries = 5) => {
        await q.waitUntil(() => !!q.npc(re) || ok(), 10);
        await q.step(label, () => { const n = q.npc(re); return n ? q.useOnNpc(id, n) : { success: false, message: `no npc ${re}` }; }, ok, ticks, tries);
    };
    /** Click option `option` of a pack item: 1 is the first one (Read, Open, Wear). */
    const itemOp = async (label: string, id: number, option: number, ok: () => boolean, ticks = 4, tries = 4) => {
        await shut();
        await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: option, reason: 'SDK' }), ok, ticks, tries);
    };
    const wear = async (id: number) => {
        const item = q.inv().find((i: any) => i.id === id);
        if (!item || wearing(id)) return;
        await shut();
        await q.s.bot.equipItem(item as any);
        await q.waitUntil(() => wearing(id), 4);
    };
    const takeOff = async (id: number) => {
        const item = q.s.sdk.getEquipment().find((i: any) => i.id === id && i.count > 0);
        if (!item) return;
        await shut();
        await q.step(`take off ${id}`, () => q.s.bot.unequipItem(item as any), () => !wearing(id), 4);
    };
    /** The nearest item of this id on the ground. */
    const pickUp = async (label: string, id: number, ok: () => boolean) => {
        await shut();
        await q.step(label, () => {
            const g = ((q.st()?.groundItems ?? []) as any[]).filter(i => i.id === id).sort((a, b) => a.distance - b.distance)[0];
            return g && q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
        }, ok, 10, 4);
    };
    /** Drops the items of `ids` in the pack but `keep` of them, five in a tick. */
    const drop = async (ids: readonly number[], keep = 0) => {
        await shut();
        const rows = () => (q.inv() as { id: number; slot: number }[]).filter(i => ids.includes(i.id)).slice(keep, keep + 5);
        for (let k = 0; k < 6 && rows().length; k++) {
            await Promise.all(rows().map(i => q.s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
            await q.waitTicks(1);
        }
    };
    // The bank of the last login (the status file): undefined for an account that no bank was seen of.
    const last = bankStock(q.s.name, { server: accountServer(q.s.name) });
    let bank: ((id: number) => number) | undefined = last ? id => (id === COINS ? last.coins : last.items?.[itemName(id) ?? '']) ?? 0 : undefined;
    /** What the last seen bank holds of an id; undefined when no bank was seen. */
    const banked = (id: number): number | undefined => bank?.(id);
    /** One bank stop: puts all but `keep` and the worn kit away and takes what `wants` names ([id, total in the pack]) for the stock that it sees.
     *  An id of `trim` that the pack holds more of than `wants` names goes back, and the named count comes out again. */
    const bankStop = async (label: string, keep: Iterable<number>, wants: (stock: (id: number) => number) => readonly (readonly [number, number])[], at?: { x: number; z: number; level: number }, trim: readonly number[] = []) => {
        await shut();
        const rows = await openBankChecked(p, label, at), want = wants(id => rows[id] ?? 0);
        const over = new Set(trim.filter(id => held(id) > (want.find(([w]) => w === id)?.[1] ?? 0)));
        for (const id of over) rows[id] = (rows[id] ?? 0) + held(id);
        await depositAllExcept(p, new Set([...[...keep, ...want.map(([id]) => id)].filter(id => !over.has(id)), ...worn().map(i => i.id)]));
        const take = bankTakes(want, held, id => rows[id] ?? 0);
        await withdrawIdsChecked(p, take);
        for (const t of take) rows[t.id] = (rows[t.id] ?? 0) - t.amount;
        bank = id => rows[id] ?? 0;
        console.log(`${name}_BANK ${JSON.stringify({ label, took: take })}`);
        await closeBankChecked(p);
    };
    /** Cast a city teleport when its landing `to` is farther than `far` tiles from here and the pack has the runes. */
    const teleportNear = async (label: string, comp: string, to: { x: number; z: number }, far = 100) => {
        if (q.pos() && q.lvl() === 0 && q.near(to.x, to.z, far)) return;
        if (!q.canCast(comp)) return;
        await shut();
        await q.teleport(label, comp, to.x, to.z, { noWalkFallback: true });
    };
    /** Run `errand` for the state that `key` names until it is done. Four errands that change no state end the run. */
    const run = async (key: () => string, done: () => boolean, errand: () => Promise<void>) => {
        let stuck = 0;
        while (!done()) {
            const from = key(), t0 = q.T();
            await errand();
            console.log(`${name} ${JSON.stringify({ from, to: key(), ticks: q.T() - t0, t: q.T() })}`);
            stuck = key() === from ? stuck + 1 : 0;
            if (stuck >= 4) await q.fail(`the state does not move: ${from}`);
        }
    };
    return { p, word, held, worn, wearing, free, shut, go, talk, locOf, useLoc, itemOnLoc, itemOnItem, npcOp, itemOnNpc, itemOp, wear, takeOff, pickUp, drop, banked, bankStop, teleportNear, run };
}
