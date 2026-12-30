// Acquires and banks quest prerequisite items for supported orders (cook, hetty).
import { isFleetAccountName } from '../../../core/src/account-name';
import { shelfStop } from '../../../core/src/shop-seen';
import { existsSync } from 'node:fs';
import { accountOf, getWorld, openBot, settle } from '../../../core/src/bot';
import { BANK_BATCH_MAX, depositBatchFast, hasFastBankDirect, withdrawBatchFast } from '../../../core/src/bank-trip';
import { depositObserved } from '../../../core/src/deposit';
import type { BankObservation, Session } from '../../../core/src/inprocess';
import { guardGatedSession } from '../../../core/src/loot';
import { readPracticeSave, waitPracticeSave, type PracticeSave } from '../../../core/src/player-save';
import { questFlags } from '../../../core/src/quest-status';
import { planTripOffThread } from '../../../core/src/route-plan';
import { holdSessionEater } from '../../../core/src/sustain';
import { waitUntil } from '../../../core/src/ticks';
import { COWS } from '../../../core/src/gather';
import { FAR_WALK_TILES, goTo, sessionWalker, walkPath, walkRoute, withoutJewelry, withoutTeleports, type PathPoint } from '../../../core/src/walk';
import { envReserveCounts, withoutReserveCounts } from '../../../core/src/walk-leg';
import type { Leg } from '../../../core/src/world';
import { questSpec, savedQuest } from './order';
import { coinsMissing } from './prep-utils';

type Item = { id: number; count: number };
type Save = PracticeSave;

export const QUEST_ITEM_RECIPES = {
    cook: { items: [1944, 1927, 1933], containers: [1925, 1931], grain: 1947 },
    hetty: { items: [1957, 221, 2146], containers: [], grain: 1947 },
} as const;

export const questItemsRuntime = {
    read: readPracticeSave,
    wait: waitPracticeSave,
};

const total = (items: readonly Item[] | undefined, id: number) => {
    if (!items) return 0;
    let n = 0;
    for (let i = 0; i < items.length; i++) {
        const row = items[i]!;
        if (row.id === id) n += row.count;
    }
    return n;
};

export function itemRecipe(key: string) {
    if (!Object.hasOwn(QUEST_ITEM_RECIPES, key)) throw Error(`quest items: unknown quest ${key}`);
    return QUEST_ITEM_RECIPES[key as keyof typeof QUEST_ITEM_RECIPES];
}

export function itemEntry(key: string, save: Save) {
    const recipe = itemRecipe(key);
    const spec = questSpec(key);
    const pack = save.inventories[93] ?? [];
    if (savedQuest(save, spec).done) return 'quest already complete';
    if (recipe.items.every((id) => total(pack, id) === 1)) return 'items already in pack';
    if (key === 'cook') {
        for (const [product, container] of [
            [1927, 1925],
            [1933, 1931],
        ]) {
            if (!total(pack, product!) && !total(save.inventories[95], product!) && !total(pack, container!) && !total(save.inventories[95], container!)) {
                return `missing container ${container}`;
            }
        }
    }
    return null;
}

/** The price of the last eye of newt on Betty's shelf (lastUnitPrice). A full shelf of 300 asks 3, and 222 asks 5. The client's
 *  buyPrice shows 3 at each shelf. */
export const HETTY_EYE_MAX = 11;

export function itemSaveChecks(key: string, before: Save, after: Save, travel: HettyTravelDebit[] = []) {
    const r = itemRecipe(key);
    const spec = questSpec(key);
    const pack = after.inventories[93] ?? [];
    if (key === 'hetty') {
        const assets = (s: Save, id: number) => total(s.inventories[93], id) + total(s.inventories[95], id);
        const meat = [2146, 2142, 2132].find((id) => assets(before, id) > 0);
        const ids = new Set([before, after].flatMap((s) => [...(s.inventories[93] ?? []), ...(s.inventories[95] ?? [])].map((i) => i.id)));
        const paid = assets(before, 995) - assets(after, 995) - travel.reduce((n, d) => n + d.coins, 0) - (meat ? 0 : 1);
        return {
            pack: r.items.every((id) => total(pack, id) === 1) && pack.every((i) => [1957, 221, 2146, 300, 995].includes(i.id)),
            quest: savedQuest(after, spec).progress === savedQuest(before, spec).progress && savedQuest(after, spec).qp === savedQuest(before, spec).qp,
            ingredients:
                [1957, 221].every((id) => assets(after, id) === Math.max(1, assets(before, id))) &&
                assets(after, 2146) === Math.max(1, assets(before, 2146)) &&
                [2132, 2142].every((id) => assets(after, id) === assets(before, id) - (meat === id ? 1 : 0)),
            travel: hettyTravelChecks(travel),
            coins: assets(before, 221) ? paid === 0 : paid >= 1 && paid <= HETTY_EYE_MAX,
            assets: [...ids].filter((id) => ![1957, 221, 2146, 2142, 2132, 995].includes(id)).every((id) => assets(before, id) === assets(after, id)),
            equipment: JSON.stringify(before.inventories[94] ?? []) === JSON.stringify(after.inventories[94] ?? []),
            alive: (after.skills.find((s) => s.index === 3)?.level ?? 0) > 0,
        };
    }
    const changed = new Set<number>([...r.items, ...r.containers, r.grain]);
    const ids = new Set([...(before.inventories[93] ?? []), ...(before.inventories[95] ?? []), ...pack, ...(after.inventories[95] ?? [])].map((i) => i.id));
    const assets = (s: Save, id: number) => total(s.inventories[93], id) + total(s.inventories[95], id);
    return {
        pack: r.items.every((id) => total(pack, id) === 1) && pack.every((i) => (r.items as readonly number[]).includes(i.id)),
        quest: savedQuest(after, spec).progress === savedQuest(before, spec).progress && savedQuest(after, spec).qp === savedQuest(before, spec).qp,
        assets: [...ids].filter((id) => !changed.has(id)).every((id) => assets(before, id) === assets(after, id)),
        containers: [
            [1927, 1925],
            [1933, 1931],
        ].every(
            ([product, container]) =>
                assets(after, product!) >= 1 && assets(after, product!) - assets(before, product!) === assets(before, container!) - assets(after, container!),
        ),
        eggs: assets(after, 1944) === Math.max(1, assets(before, 1944)),
        equipment: JSON.stringify(before.inventories[94] ?? []) === JSON.stringify(after.inventories[94] ?? []),
        alive: (after.skills.find((s) => s.index === 3)?.level ?? 0) > 0,
    };
}

// Barnaby uses karamja_sailor_dialogue (sailors.rs2); customs_pay charges 30.
// Only these two ground-to-ground boats are authorized. Ship-deck walks are refused.
/** What the casts of a walk cost: the runes that left the pack, and the Magic XP. */
export interface CastDebit { runes: Record<number, number>; magicXp: number }
const TELEPORT_RUNES = [554, 555, 556, 557, 563];
/** The ticks that a cast must save: the Law altar gives a law rune in about 17 ticks (25 in 425), and a cast takes air runes too. */
const CAST_SAVES = 20;
const casts = (legs: readonly Leg[]) => legs.filter((l) => l.kind === 'travel' && l.travel.kind === 'spell').length;

export type HettyTravelDebit = { id: string; coins: number; packBefore: number; packAfter: number };
const barnaby = 'npc:captain_barnaby:brimhaven@2679,3275';
const customs = ['npc:customs_officer:port-sarim@2953,3147', 'npc:customs_officer:port-sarim@2955,3146'];

export function hettyTravelChecks(debits: readonly HettyTravelDebit[]) {
    return (
        debits.length === 0 ||
        (debits.length === 2 &&
            debits[0]!.id === barnaby &&
            customs.includes(debits[1]!.id) &&
            debits.every((d) => d.coins === 30 && Number.isSafeInteger(d.packBefore) && d.packBefore >= 30 && d.packAfter === d.packBefore - 30) &&
            debits[1]!.packBefore === debits[0]!.packAfter)
    );
}

function hettyRouteAllowed(legs: readonly Leg[], castAllowed = false) {
    const boats = legs.filter((l): l is Extract<Leg, { kind: 'travel' }> => l.kind === 'travel' && l.travel.kind === 'boat');
    const isAllowedBoat = (l: Leg) =>
        l.kind === 'travel' && l.travel.coins === 30 && l.travel.kind === 'boat' && l.travel.run.how === 'npc' && l.travel.run.deck === true;
    const isFreeGroundShortcut = (l: Leg) =>
        l.kind === 'travel' && l.travel.coins === 0 && l.travel.kind === 'shortcut' && l.travel.needs.length === 0 && l.travel.run.how === 'loc';
    const isCast = (l: Leg) => l.kind === 'travel' && l.travel.kind === 'spell' && l.travel.coins === 0;
    const hasUnexpectedTravel = legs.some((l) => l.kind === 'travel' && !isAllowedBoat(l) && !isFreeGroundShortcut(l) && !(castAllowed && isCast(l)));
    return (
        !hasUnexpectedTravel &&
        legs.every((l) => l.to.level === 0) &&
        (boats.length === 0 || (boats.length === 2 && boats[0]!.travel.id === barnaby && customs.includes(boats[1]!.travel.id)))
    );
}

type Observe = (pred: () => boolean, label: string, ticks?: number) => Promise<void>;

// food_store.rs2 reserves door2069 for employees. Trade from the public room;
// SDK openShop's automatic walk must not pursue a wandering keeper into it.
const TRADE_TRIES = 3;
const TRADE_WAIT_TICKS = 8;

export async function openHettyFoodShop(s: Session, observe: Observe, check: () => void) {
    const keeper = () =>
        (s.sdk.getState()?.nearbyNpcs ?? []).find(
            (n) => n.id === 557 && /^wydin$/i.test(n.name) && n.x >= 3012 && n.reachable === true && n.optionsWithIndex.some((o) => /^trade$/i.test(o.text)),
        );
    const evidence = () => ({
        at: s.sdk.getState()?.player,
        keepers: (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter((n) => n.id === 557)
            .map((n) => ({ id: n.id, index: n.index, x: n.x, z: n.z, reachable: n.reachable, options: n.optionsWithIndex })),
        dialog: s.sdk.getDialog(),
    });
    try {
        await observe(() => !!keeper(), 'Hetty public Wydin', 24);
        // Wydin wanders behind his counter, and an NPC is reached from a side tile only, so one Trade can stall with the
        // player diagonal to him (seed 11: 23 idle ticks at 3015,3205 with Wydin at 3016,3204, run 47062711471). Trade
        // is sent again at his current tile, within the same 24-tick budget.
        for (let attempt = 1; ; attempt++) {
            check();
            const npc = keeper();
            if (!npc) throw Error('public keeper changed');
            const trade = npc.optionsWithIndex.find((o) => /^trade$/i.test(o.text))!;
            const result = await s.sdk.sendInteractNpc(npc.index, trade.opIndex);
            check();
            if (!result.success) throw Error(`Trade refused: ${result.message}`);
            try {
                await observe(() => s.sdk.getState()?.shop?.isOpen === true, 'Hetty food shop open', TRADE_WAIT_TICKS);
                break;
            } catch (error) {
                if (attempt >= TRADE_TRIES || !/effect unobserved/.test(String(error))) throw error;
                console.log('QUEST_HETTY_SHOP_RETRY ' + JSON.stringify({ attempt, ...evidence() }));
            }
        }
    } catch (error) {
        const info = evidence();
        console.log('QUEST_HETTY_SHOP_FAIL ' + JSON.stringify({ reason: String(error), ...info }));
        throw Error(`Hetty food shop refused: ${String(error)} ${JSON.stringify(info)}`);
    }
}

// windmills.rs2 debits grain BEFORE p_arrivedelay/p_delay. The SDK can return on
// that debit. Wait for the script's final message before sending another action.
// Publication IDs also distinguish messages first seen in the same game tick.
export async function operateQuestHopper(s: Session, fill: boolean, observe: Observe) {
    const messages = () => s.sdk.getState()?.gameMessages ?? [];
    const cursor = () => ({ revision: Math.max(0, ...messages().map((m) => m.observationId ?? 0)), tick: Math.max(-1, ...messages().map((m) => m.tick)) });
    const fresh = (m: ReturnType<typeof messages>[number], c: ReturnType<typeof cursor>) => (m.observationId !== undefined ? m.observationId > c.revision : m.tick > c.tick);
    const evidence: Record<string, unknown> = { entry: s.sdk.getState()?.player };
    const seen: ReturnType<typeof messages> = [];
    let baseline = cursor();
    const capture = () => {
        for (const m of messages()) {
            if (fresh(m, baseline) && !seen.some((a) => a.observationId === m.observationId && a.tick === m.tick && a.text === m.text)) {
                seen.push({ ...m });
            }
        }
    };
    const off = s.onTick(capture);
    try {
        if (fill) {
            const grain = s.sdk.getState()?.inventory.find((i) => i.id === 1947);
            const hopper = s.sdk.findNearbyLoc(/^hopper$/i);
            if (!grain || !hopper) throw Error('grain/hopper missing');
            evidence.hopper = { ...hopper };
            evidence.fill = await s.bot.useItemOnLoc(grain, hopper);
            capture();
            await observe(() => {
                capture();
                return (
                    seen.some((m) => /there is already grain in the hopper/i.test(m.text)) ||
                    (!s.sdk.getState()?.inventory.some((i) => i.id === 1947) && seen.some((m) => /you put the grain in the hopper/i.test(m.text)))
                );
            }, 'hopper fill complete');
            evidence.fillObserved = seen.map((m) => ({ ...m }));
        }
        baseline = cursor();
        seen.length = 0;
        const controls = s.sdk.findNearbyLoc(/^hopper controls$/i);
        if (!controls) throw Error('hopper controls missing');
        evidence.controls = { ...controls };
        evidence.operate = await s.bot.interactLoc(controls, 1);
        capture();
        await observe(() => {
            capture();
            return seen.some((m) => /you operate the hopper\. the grain slides down the chute/i.test(m.text));
        }, 'hopper operation');
        return evidence;
    } finally {
        off();
        console.log('QUEST_ITEMS_HOPPER ' + JSON.stringify({ ...evidence, exit: s.sdk.getState()?.player, messages: messages(), observed: seen }));
    }
}

// cooking_generic.dbrow: raw beef -> cooked or burnt meat; cooked meat -> burnt meat.
// Both inventory counts must change before the next action is allowed.
export async function cookHettyMeat(s: Session, observe: Observe) {
    const cnt = (id: number) => total(s.sdk.getState()?.inventory, id);
    const transitions: { from: number; to: number }[] = [];
    if (cnt(2146)) return transitions;
    const range = s.sdk.findNearbyLoc(/^range$/i);
    if (!range) throw Error('Hetty range missing');
    for (const from of [2132, 2142]) {
        if (cnt(from)) {
            const item = s.sdk.getState()!.inventory.find((i) => i.id === from)!;
            const held = cnt(from);
            const cooked = cnt(2142);
            const burnt = cnt(2146);
            if (typeof s.sdk.sendUseItemOnLoc === 'function' && item.slot !== undefined) {
                const sent = await s.sdk.sendUseItemOnLoc(item.slot, range.x, range.z, range.id);
                if (!sent.success) await s.bot.useItemOnLoc(item, range);
            } else {
                await s.bot.useItemOnLoc(item, range);
            }
            await observe(() => cnt(from) === held - 1 && (cnt(2146) === burnt + 1 || (from === 2132 && cnt(2142) === cooked + 1)), `meat conversion ${from}`, 24);
            transitions.push({ from, to: cnt(2146) === burnt + 1 ? 2146 : 2142 });
        }
    }
    if (!cnt(2146)) throw Error('Hetty burnt meat unobserved');
    return transitions;
}

/** The south edge of East Ardougne: a coin farm ends at the market or at the south bank. */
const ARDOUGNE_SOUTH_Z = 3260;
// Helpers never close a session. The entry owns settle and the saved-state check.
// gatherQuestItems' walk() refuses these plans before the first step, so the caller may try another way.
export const refusedBeforeWalking = (error: unknown) =>
    /^Error: (route: no funded HP-safe route|route: unsupported route|Hetty route unfunded)/.test(String(error));

// Hetty skips Draynor bank when fromPack is set and the tool (worn or pack), onion, shop coins and free slots fit.
export function canGatherHettyFromPack(
    pack: readonly Item[],
    equipment: readonly Item[],
    retainPackId?: number,
): boolean {
    const hasTool = retainPackId === undefined
        || total(pack, retainPackId) > 0
        || total(equipment, retainPackId) > 0;
    const hasOnion = total(pack, 1957) >= 1;
    const hasEye = total(pack, 221) >= 1;
    const hasMeat = total(pack, 2146) >= 1 || total(pack, 2142) >= 1 || total(pack, 2132) >= 1;
    const hasTail = total(pack, 300) >= 1;
    const needCoins = (hasEye ? 0 : HETTY_EYE_MAX) + (hasMeat ? 0 : 1);
    const hasCoins = total(pack, 995) >= needCoins;
    const needSlots = (hasEye ? 0 : 1) + (hasMeat ? 0 : 1) + (hasTail ? 0 : 1);
    return hasTool && hasOnion && hasCoins && 28 - pack.length >= needSlots;
}

export type GatherQuestItemsResult = {
    ok: boolean;
    ticks: number;
    pack: { id: number; count: number }[];
    purchases?: { id: number; coins: number }[];
    transitions?: { from: number; to: number }[];
    travel?: HettyTravelDebit[];
    fromPack?: true;
};

export async function gatherQuestItems(
    s: Session,
    key: string,
    start: Save | null,
    cap: number,
    // fromPack: skips the Draynor bank trip for Cook (containers held) or Hetty (canGatherHettyFromPack satisfied).
    // stayAtFarm: a pack gather stops at the mill, for a caller that walks on west (cook-job routeBankFirst/routeOnion).
    // retainPackId: keeps this one tool in pack or equipment (worn bronze pickaxe on guide route, pack on strict route).
    // freshBinEmpty: skips the floor-0 flour bin probe when the caller knows %flour === 0 (fresh practice account).
    // westFirst: a pack gather from the west (cook-job routeWestFirst) takes the flour first, runs afterFlour, then
    // the egg and the milk from the east cows.
    // onCast: Hetty's walks may take a teleport that the pack pays, and each cast reports what it cost. Without it they walk.
    options: { onCast?: (debit: CastDebit) => void; onBank?: (bank: BankObservation) => void; stop?: () => boolean; fromPack?: boolean; stayAtFarm?: boolean; retainPackId?: number; freshBinEmpty?: boolean; westFirst?: { afterFlour: () => Promise<void> } } = {},
): Promise<GatherQuestItemsResult> {
    // Standalone gathers need the same ground ownership check as a carried stage.
    guardGatedSession(s);
    if (key === 'hetty' && (!Number.isSafeInteger(cap) || cap < 1 || cap > 6000)) throw Error('Hetty CAP must be 1..6000');
    const r = itemRecipe(key);
    const spec = questSpec(key);
    const deadline = s.tick() + cap;
    const abort = new AbortController();
    const travel: HettyTravelDebit[] = [];
    let ended = false;
    void s.ended.then(() => {
        ended = true;
        abort.abort();
    });
    const stopped = () => ended || s.tick() >= deadline || abort.signal.aborted || options.stop?.() === true;
    const off = s.onTick(() => {
        if (s.tick() >= deadline || s.sdk.getState()?.player?.isDead || options.stop?.()) abort.abort();
    });
    const check = () => {
        if (stopped()) throw Error('quest items stopped/deadline');
    };
    const inv = () => s.sdk.getState()?.inventory ?? [];
    const cnt = (id: number) => total(inv(), id);
    const observe = async (pred: () => boolean, label: string, ticks = 12) => {
        check();
        if (!(await waitUntil(s, pred, { timeoutTicks: Math.max(1, Math.min(ticks, deadline - s.tick())), signal: abort.signal }))) {
            throw Error(`${label}: effect unobserved`);
        }
        check();
    };
    const walk = async (x: number, z: number, level = 0) => {
        check();
        const p = s.sdk.getState()?.player;
        if (p?.level !== level) {
            const result = await goTo(s, await getWorld(), { x, z, level }, accountOf(s), {
                legTimeoutTicks: Math.min(100, deadline - s.tick()),
                signal: abort.signal,
            });
            if (!result.ok) throw Error(`route: ${result.detail}`);
        } else if (Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) > FAR_WALK_TILES) {
            const from = { x: p.worldX, z: p.worldZ, level };
            const to = { x, z, level };
            const remaining = 60 - travel.reduce((n, d) => n + d.coins, 0);
            // No teleport is allowed below. With its runes in the pack the plan would hold one, and the ground has a way too.
            const actor = { ...withoutTeleports(accountOf(s)), coins: key === 'hetty' ? Math.min(cnt(995), remaining) : 0 };
            let plan = await planTripOffThread(from, to, actor, undefined, undefined, 0, { recordTimeout: true });
            check();
            let cast = false;
            const laterRunes = envReserveCounts() ?? {};
            // The direct route can use a spirit tree. From Ardougne even a route to Taverley can
            // take a glider, so cross Seers first. Validate the combined trip before moving.
            if (key === 'hetty' && level === 0 && from.x < 2850 && from.z >= ARDOUGNE_SOUTH_Z && x === 3092 && z === 3243
                && plan && !plan.bank && !hettyRouteAllowed(plan.legs)) {
                const stops = [{ x: 2894, z: 3430, level }, to];
                if (from.z < 3400) stops.unshift({ x: 2724, z: 3493, level });
                const legs: Leg[] = [];
                let at = from, cost = 0;
                for (const stop of stops) {
                    const part = await planTripOffThread(at, stop, actor);
                    check();
                    if (!part || part.bank) break;
                    legs.push(...part.legs);
                    cost += part.cost;
                    at = stop;
                }
                if (at === to) plan = { cost, legs };
            }
            check();
            if (options.onCast && key === 'hetty' && TELEPORT_RUNES.some((id) => cnt(id) > 0) && cnt(563) > 0) {
                // The laws that a later row needs stay in the pack.
                const mage = { ...withoutReserveCounts(withoutJewelry(accountOf(s)), laterRunes), coins: 0 };
                const quick = await planTripOffThread(from, to, mage);
                check();
                if (quick && !quick.bank && casts(quick.legs) && hettyRouteAllowed(quick.legs, true)
                    && (!plan || quick.cost + CAST_SAVES * casts(quick.legs) <= plan.cost)) {
                    plan = quick;
                    cast = true;
                }
            }
            if (!plan) throw Error(`route: no funded HP-safe route ${from.x},${from.z} -> ${x},${z}`);
            if (plan.bank || (key === 'hetty' ? !hettyRouteAllowed(plan.legs, cast) : plan.legs.some((l) => l.kind === 'travel'))) {
                throw Error(`route: unsupported route ${from.x},${from.z} -> ${x},${z}`);
            }
            const fares = plan.legs.reduce((n, l) => n + (l.kind === 'travel' ? l.travel.coins : 0), 0);
            if (fares > remaining || fares > cnt(995)) throw Error('Hetty route unfunded');
            for (const leg of plan.legs) {
                check();
                const coins = cnt(995);
                const fare = leg.kind === 'travel' ? leg.travel.coins : 0;
                const spell = leg.kind === 'travel' && leg.travel.kind === 'spell';
                const held = new Map(TELEPORT_RUNES.map((id) => [id, cnt(id)])), magicXp = s.sdk.getSkillXp?.('Magic') ?? 0;
                if (fare && coins < fare) throw Error('Hetty leg unfunded');
                // Never retry a charged crossing. Observe its actual debit before continuing.
                const result = await walkRoute(s, [leg], { maxRetriesPerLeg: fare ? 1 : 3, legTimeoutTicks: Math.min(100, deadline - s.tick()), signal: abort.signal, ...(spell ? { reserveCounts: laterRunes } : {}) });
                if (fare) {
                    await observe(() => cnt(995) === coins - fare, 'travel debit');
                    const debit = { id: (leg as Extract<Leg, { kind: 'travel' }>).travel.id, coins: fare, packBefore: coins, packAfter: cnt(995) };
                    travel.push(debit);
                    console.log('QUEST_HETTY_TRAVEL ' + JSON.stringify(debit));
                } else if (cnt(995) !== coins) {
                    throw Error('unexpected walking coin delta');
                }
                if (spell) {
                    const runes = Object.fromEntries(TELEPORT_RUNES.map((id) => [id, held.get(id)! - cnt(id)] as const).filter(([, n]) => n > 0));
                    const debit = { runes, magicXp: (s.sdk.getSkillXp?.('Magic') ?? 0) - magicXp };
                    if (Object.keys(runes).length) options.onCast?.(debit);
                    console.log('QUEST_HETTY_CAST ' + JSON.stringify({ id: (leg as Extract<Leg, { kind: 'travel' }>).travel.id, ...debit }));
                }
                if (!result.ok) throw Error(`route: ${result.detail}`);
            }
        } else {
            const result = await walkPath(await sessionWalker(s), [{ x, z, tol: 1 }], { maxTicks: deadline - s.tick(), stop: stopped });
            if (!result.ok) throw Error(`walk: ${result.detail}`);
        }
        await observe(() => {
            const p = s.sdk.getState()?.player;
            return !!p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= 2;
        }, 'arrival');
    };
    const corridor: PathPoint[] = [
        { x: 3092, z: 3250 },
        { x: 3089, z: 3266 },
        { x: 3100, z: 3270 },
        { x: 3140, z: 3270 },
        { x: 3180, z: 3258 },
        { x: 3218, z: 3256 },
    ];
    const pickOnion = async () => {
        const onion = s.sdk.findNearbyLoc(/^onion$/i);
        if (!onion) throw Error('Hetty onion missing');
        const held = cnt(1957);
        if (typeof s.sdk.sendInteractLoc === 'function') {
            const sent = await s.sdk.sendInteractLoc(onion.x, onion.z, onion.id, 2);
            if (!sent.success) await s.bot.interactLoc(onion, 2);
        } else {
            await s.bot.interactLoc(onion, 2);
        }
        await observe(() => cnt(1957) === held + 1, 'onion pick');
    };
    const bank = async () => {
        const start = s.sdk.getState()?.player;
        const upstairs = start?.level !== 0;
        const north = upstairs || (start?.worldX ?? 0) > 3150;
        const bankTile = { x: 3092, z: north ? 3245 : 3243 };
        if (upstairs) {
            // goTo plans the stairs and the whole ground leg. The mill belongs only to the flour trip.
            await walk(bankTile.x, bankTile.z);
        } else if (north) {
            // One planned leg first to the open north booth (3091,3245 is loc 2213); the corridor stays for starts
            // whose planned leg crosses a refused travel leg (a stile).
            try {
                await walk(bankTile.x, bankTile.z);
            } catch (error) {
                if (!refusedBeforeWalking(error)) throw error;
                for (const p of [...corridor].reverse()) await walk(p.x, p.z);
            }
        }
        const cur = s.sdk.getState()?.player;
        if (!north || !cur || cur.level !== 0 || Math.max(Math.abs(cur.worldX - bankTile.x), Math.abs(cur.worldZ - bankTile.z)) > 1) {
            await walk(bankTile.x, bankTile.z);
        }
        const generation = s.bankObservation?.()?.generation ?? 0;
        if (!(await s.bot.openBank()).success) throw Error('bank refused');
        await observe(() => (s.bankObservation?.()?.generation ?? 0) > generation, 'bank observation');
    };
    const withdraw = async (id: number) => {
        check();
        const b = s.bankObservation?.();
        const item = b?.items.find((i) => i.id === id);
        if (!b || !item) throw Error(`bank item missing ${id}`);
        const before = cnt(id);
        const stored = total(b.items, id);
        const generation = b.generation;
        const target = s.sdk.getState()?.bank?.items.find((i) => i.id === id);
        if (!target) throw Error(`bank slot unobserved ${id}`);
        await s.bot.withdrawItem(target, 1);
        await observe(() => {
            const a = s.bankObservation?.();
            return !!a && a.generation > generation && cnt(id) === before + 1 && total(a.items, id) === stored - 1;
        }, `withdraw ${id}`);
    };
    const closeBank = async () => {
        if (!(await s.bot.closeBank()).success) throw Error('bank close refused');
    };
    const closeBankForWalk = async () => {
        if (typeof s.sdk.sendCloseModal === 'function') {
            if (!(await s.sdk.sendCloseModal()).success) throw Error('bank close refused');
        } else {
            await closeBank();
        }
    };
    try {
        await observe(() => {
            const f = questFlags(s.client)?.find((q) => q.name === spec.label)?.state;
            return (f === 'not started' || f === 'started' || f === 'complete') && Array.isArray(s.sdk.getState()?.inventory) && !!s.sdk.getState()?.player;
        }, 'entry state', 20);
        if (questFlags(s.client)?.find((q) => q.name === spec.label)?.state === 'complete') throw Error('quest already complete');
        if (start && r.items.every((id) => cnt(id) === 1)) throw Error('items already in pack');
        const equip = () => s.sdk.getState()?.equipment ?? [];
        const hettyFromPack = options.fromPack === true && key === 'hetty' && canGatherHettyFromPack(inv(), equip(), options.retainPackId);
        const fromPack = (options.fromPack === true && key === 'cook') || hettyFromPack;
        const waitBank = (pred: () => boolean, timeoutTicks: number) => waitUntil(s, pred, { timeoutTicks });
        const withdrawBatch = async (reqs: readonly { id: number; amount: number }[]) => {
            if (!reqs.length) return;
            if (!hasFastBankDirect(s)) {
                for (const req of reqs) for (let k = 0; k < req.amount; k++) await withdraw(req.id);
                return;
            }
            check();
            const b = s.bankObservation?.();
            if (!b) throw Error('bank observation unavailable');
            const bankRows = s.sdk.getState()?.bank?.items ?? [];
            const expectedById = new Map<number, number>();
            const beforeById = new Map<number, number>();
            const storedById = new Map<number, number>();
            for (const req of reqs) {
                if (!b.items.some((i) => i.id === req.id) || !bankRows.some((i) => i.id === req.id)) {
                    if (req.id === 995) throw Error(coinsMissing(spec.label, cnt(995), cnt(995) + reqs.reduce((n, r) => n + (r.id === 995 ? r.amount : 0), 0)));
                    throw Error(`bank item missing ${req.id}`);
                }
                if (!beforeById.has(req.id)) {
                    beforeById.set(req.id, cnt(req.id));
                    storedById.set(req.id, total(b.items, req.id));
                }
                expectedById.set(req.id, (expectedById.get(req.id) ?? 0) + req.amount);
            }
            for (const [id, want] of expectedById) {
                if ((storedById.get(id) ?? 0) < want) throw Error(id === 995 ? coinsMissing(spec.label, (beforeById.get(id) ?? 0) + (storedById.get(id) ?? 0), (beforeById.get(id) ?? 0) + want) : `bank item missing ${id}`);
            }
            const generation = b.generation;
            // Decompose small non-preset counts (2..4, e.g. 4 gp for Hetty) into instant Withdraw-1 packets so up to
            // BANK_BATCH_MAX (5) withdrawals execute in one server tick without a p_countdialog round-trip.
            const instant = reqs.every((req) => req.amount === 1 || req.amount === 2 || req.amount === 3 || req.amount === 4 || req.amount === 5 || req.amount === 10);
            if (instant && reqs.some((req) => req.amount >= 2 && req.amount <= 4)) {
                if (s.sdk.getState()?.bank?.noteMode === true) {
                    await s.direct({ type: 'clickComponent', componentId: 5387, reason: 'SDK' });
                    await observe(() => s.sdk.getState()?.bank?.noteMode === false, 'bank note mode off');
                }
                const packets: { id: number; slot: number; amount: number }[] = [];
                for (const req of reqs) {
                    const row = bankRows.find((i) => i.id === req.id && i.count > 0);
                    if (!row) throw Error(`bank item missing ${req.id}`);
                    if (req.amount >= 2 && req.amount <= 4) {
                        for (let k = 0; k < req.amount; k++) packets.push({ id: req.id, slot: row.slot, amount: 1 });
                    } else {
                        packets.push({ id: req.id, slot: row.slot, amount: req.amount });
                    }
                }
                const doneById = new Map<number, number>();
                for (let offset = 0; offset < packets.length; offset += BANK_BATCH_MAX) {
                    check();
                    const chunk = packets.slice(offset, offset + BANK_BATCH_MAX);
                    const genBefore = s.bankObservation?.()?.generation ?? generation;
                    for (const p of chunk) doneById.set(p.id, (doneById.get(p.id) ?? 0) + p.amount);
                    await Promise.all(chunk.map((p) => s.direct({ type: 'bankWithdraw', slot: p.slot, amount: p.amount, reason: 'SDK' })));
                    await observe(() => {
                        const a = s.bankObservation?.();
                        if (!a || a.generation <= genBefore) return false;
                        for (const [id, want] of doneById) {
                            if (cnt(id) !== beforeById.get(id)! + want || total(a.items, id) !== storedById.get(id)! - want) return false;
                        }
                        return true;
                    }, `withdraw batch ${reqs.map((r) => `${r.id}:${r.amount}`).join(',')}`);
                }
                return;
            }
            const res = await withdrawBatchFast(s, reqs, waitBank, { timeoutTicks: 10 });
            if (!res.ok) throw Error(`withdraw batch failed`);
            await observe(() => {
                const a = s.bankObservation?.();
                if (!a || a.generation <= generation) return false;
                for (const [id, want] of expectedById) {
                    if (cnt(id) !== beforeById.get(id)! + want || total(a.items, id) !== storedById.get(id)! - want) return false;
                }
                return true;
            }, `withdraw batch ${reqs.map((r) => `${r.id}:${r.amount}`).join(',')}`);
        };
        if (fromPack) {
            if (key === 'cook') {
                for (const [product, container] of [
                    [1927, 1925],
                    [1933, 1931],
                ]) {
                    if (!cnt(product!) && !cnt(container!)) throw Error(`missing container ${container}`);
                }
            }
        } else {
            await bank();
            options.onBank?.(structuredClone(s.bankObservation?.()!));
            // Normalize surplus by depositing first, then withdrawing one. No item is dropped.
            // Hetty keeps an optional carried tool (bronze pickaxe) and a single already-carried onion (1957).
            const retainedIds = new Set<number>();
            if (key === 'hetty') {
                if (options.retainPackId !== undefined) retainedIds.add(options.retainPackId);
                if (cnt(1957) === 1) retainedIds.add(1957);
            }
            const packIds = [...new Set(inv().map((i) => i.id))];
            const surplusIds = packIds.filter((id) => !retainedIds.has(id));
            if (surplusIds.length && hasFastBankDirect(s)) {
                check();
                const generation = s.bankObservation?.()?.generation ?? 0;
                const res = await depositBatchFast(s, surplusIds.map((id) => ({ id, amount: -1 })), waitBank, { timeoutTicks: 10 });
                if (!res.ok) throw Error('deposit surplus batch failed');
                await observe(() => inv().every((item) => retainedIds.has(item.id)) && (s.bankObservation?.()?.generation ?? 0) > generation, 'deposit surplus');
            } else {
                for (const id of surplusIds) {
                    check();
                    const item = inv().find((i) => i.id === id);
                    if (item) await depositObserved(s, item);
                }
            }
            const bankItems = s.bankObservation?.()?.items;
            const reqs: { id: number; amount: number }[] = [];
            for (const id of r.items) if (!cnt(id) && total(bankItems, id) > 0) reqs.push({ id, amount: 1 });
            if (key === 'hetty') {
                if (!cnt(300) && total(bankItems, 300) > 0) reqs.push({ id: 300, amount: 1 });
                if (!cnt(2146)) {
                    for (const id of [2142, 2132]) {
                        if (total(bankItems, id) > 0) {
                            reqs.push({ id, amount: 1 });
                            break;
                        }
                    }
                }
                // A retained tool an earlier segment banked comes back out unless already held or worn.
                const retained = options.retainPackId;
                if (retained !== undefined && cnt(retained) === 0 && total(equip(), retained) === 0 && total(s.bankObservation?.()?.items, retained) > 0) reqs.push({ id: retained, amount: 1 });
                const hasMeat = cnt(2146) > 0 || cnt(2142) > 0 || cnt(2132) > 0 || reqs.some((x) => x.id === 2146 || x.id === 2142 || x.id === 2132);
                const hasEye = cnt(221) > 0 || reqs.some((x) => x.id === 221);
                const budget = (!hasMeat ? 1 : 0) + (!hasEye ? HETTY_EYE_MAX : 0);
                if (budget > 0) reqs.push({ id: 995, amount: Math.min(budget, Math.max(1, total(bankItems, 995))) });
            } else if (key === 'cook') {
                const hasMilk = cnt(1927) > 0 || reqs.some((x) => x.id === 1927);
                const hasFlour = cnt(1933) > 0 || reqs.some((x) => x.id === 1933);
                if (!hasMilk) reqs.push({ id: 1925, amount: 1 });
                if (!hasFlour) reqs.push({ id: 1931, amount: 1 });
                if (!hasFlour && !(start?.vars[202] ?? 0) && !(start?.vars[203] ?? 0) && total(bankItems, r.grain) > 0) {
                    reqs.push({ id: r.grain, amount: 1 });
                }
            }
            await withdrawBatch(reqs);
        }
        if (key === 'hetty') {
            const meat = !cnt(2146) && !cnt(2142) && !cnt(2132);
            const eye = !cnt(221);
            if (!fromPack) {
                if (eye || meat || !cnt(1957) || !cnt(2146)) await closeBankForWalk();
                else await closeBank();
            }
            const purchases: { id: number; coins: number }[] = [];
            const transitions: { from: number; to: number }[] = [];
            const buy = async (id: number, seller: RegExp, x: number, z: number, limit: number) => {
                await walk(x, z);
                check();
                if (id === 2132) await openHettyFoodShop(s, observe, check);
                else {
                    const findSeller = () =>
                        (s.sdk.getState()?.nearbyNpcs ?? []).find(
                            (n) => seller.test(n.name) && n.reachable !== false && n.optionsWithIndex?.some((o) => /^trade$/i.test(o.text)),
                        );
                    const directNpc = typeof s.sdk.sendInteractNpc === 'function' ? findSeller() : undefined;
                    if (directNpc) {
                        let openedDirect = false;
                        for (let attempt = 1; attempt <= TRADE_TRIES && !openedDirect; attempt++) {
                            check();
                            const npc = findSeller();
                            const trade = npc?.optionsWithIndex.find((o) => /^trade$/i.test(o.text));
                            if (!npc || !trade) break;
                            const res = await s.sdk.sendInteractNpc(npc.index, trade.opIndex);
                            check();
                            if (!res.success) break;
                            try {
                                await observe(() => s.sdk.getState()?.shop?.isOpen === true, 'Hetty shop open', TRADE_WAIT_TICKS);
                                openedDirect = true;
                            } catch (error) {
                                if (!/effect unobserved/.test(String(error))) throw error;
                            }
                        }
                        if (!openedDirect) {
                            const opened = await s.bot.openShop(seller);
                            if (!opened.success) throw Error(`Hetty shop refused: ${opened.message}`);
                        }
                    } else {
                        const opened = await s.bot.openShop(seller);
                        if (!opened.success) throw Error(`Hetty shop refused: ${opened.message}`);
                    }
                }
                let bought = false;
                try {
                    const shelf = s.sdk.getState()?.shop.shopItems.find((i) => i.id === id);
                    if (!shelf || shelf.count < 1 || !Number.isSafeInteger(shelf.buyPrice) || shelf.buyPrice < 1 || shelf.buyPrice > limit || cnt(995) < shelf.buyPrice) {
                        throw Error(shelfStop(s.name, id, 1, `Hetty price/stock refused ${id}`));
                    }
                    const coins = cnt(995);
                    const held = cnt(id);
                    const sale = await s.bot.buyFromShop(shelf, 1);
                    if (sale?.success === false && cnt(id) === held && coins < limit) throw Error(coinsMissing(`Hetty purchase ${id}`, coins, limit));
                    await observe(() => cnt(id) === held + 1 && cnt(995) < coins && cnt(995) >= coins - limit, `purchase ${id}`);
                    purchases.push({ id, coins: coins - cnt(995) });
                    bought = true;
                    console.log('QUEST_HETTY_PURCHASE ' + JSON.stringify(purchases.at(-1)));
                } finally {
                    if (bought && typeof s.sdk.sendCloseShop === 'function') {
                        if (!(await s.sdk.sendCloseShop()).success) throw Error('Hetty shop close refused');
                    } else if (!(await s.bot.closeShop()).success) {
                        throw Error('Hetty shop close refused');
                    }
                }
            };
            // Each shop walk is one planned HP-safe leg from the current tile; fixed waypoints cost more tiles.
            if (eye) await buy(221, /^betty$/i, 3013, 3258, HETTY_EYE_MAX);
            if (meat) await buy(2132, /^wydin$/i, 3015, 3206, 1);
            if (!cnt(1957)) {
                await walk(2950, 3255);
                await pickOnion();
            }
            if (!cnt(2146)) {
                // Inside tile directly west of Rimmington range (2970,3209); avoids landing outside the x=2971 brick wall.
                await walk(2969, 3209);
                transitions.push(...(await cookHettyMeat(s, observe)));
            }
            check();
            return { ok: true, ticks: cap - (deadline - s.tick()), pack: inv().map((i) => ({ id: i.id, count: i.count })), purchases, transitions, travel, ...(fromPack ? { fromPack: true as const } : {}) };
        }
        const gather = !r.items.every((id) => cnt(id) === 1);
        if (!fromPack) {
            if (gather) await closeBankForWalk();
            else await closeBank();
        }
        if (gather && (s.sdk.getState()?.player?.worldX ?? 0) < 3131) {
            const result = await walkPath(
                await sessionWalker(s),
                [
                    { x: 3092, z: 3250, tol: 1 },
                    { x: 3107, z: 3279, tol: 2 },
                    { x: 3131, z: 3293, tol: 2 },
                ],
                { maxTicks: deadline - s.tick(), stop: stopped },
            );
            if (!result.ok) throw Error(`walk: ${result.detail}`);
        }
        const via = async (points: PathPoint[]) => {
            check();
            const result = await walkPath(await sessionWalker(s), points, { maxTicks: deadline - s.tick(), stop: stopped });
            if (!result.ok) throw Error(`walk: ${result.detail}`);
        };
        const flour = async () => {
            if (!cnt(1933)) {
                if (!(start?.vars[203] ?? 0) && !(start?.vars[202] ?? 0) && !cnt(r.grain)) {
                    // Two tiles north of the south wheat gate (3162..3163,3290) so tol:2 arrival always crosses inside the gate.
                    await walk(3162, 3293);
                    for (let tries = 0; tries < 3 && !cnt(r.grain); tries++) {
                        const p = s.sdk.getState()?.player;
                        const far = (l: { x: number; z: number }) => (p ? Math.max(Math.abs(l.x - p.worldX), Math.abs(l.z - p.worldZ)) : 0);
                        const wheat = (s.sdk.getState()?.nearbyLocs ?? []).filter((l) => /^wheat$/i.test(l.name)).sort((a, b) => far(a) - far(b))[0];
                        if (!wheat) throw Error('wheat missing');
                        if (!(await s.sdk.sendInteractLoc(wheat.x, wheat.z, wheat.id, 2)).success) throw Error('wheat click refused');
                        await waitUntil(s, () => cnt(r.grain) === 1, { timeoutTicks: 8, signal: abort.signal });
                        check();
                    }
                    if (cnt(r.grain) !== 1) throw Error('wheat pickup: effect unobserved');
                }
                if (!start && !options.freshBinEmpty) {
                    await walk(3166, 3304, 0);
                    await probeQuestFlourBin(s, observe);
                }
                if (!cnt(1933) && !(start?.vars[203] ?? 0)) {
                    await walk(3165, 3307, 2);
                    await operateQuestHopper(s, !(start?.vars[202] ?? 0), observe);
                }
                if (!cnt(1933)) {
                    await walk(3165, 3307, 0);
                    const bin = s.sdk.findNearbyLoc(/^flour bin$/i);
                    if (!bin) throw Error('flour bin missing');
                    // take_flour_bin (windmills.rs2) has no anim/delay/dialog; direct sendInteractLoc avoids interactLoc's idle timeout.
                    if (typeof s.sdk.sendInteractLoc === 'function') {
                        const sent = await s.sdk.sendInteractLoc(bin.x, bin.z, bin.id, 1);
                        if (!sent.success) throw Error('flour bin take refused');
                    } else {
                        await s.bot.interactLoc(bin, 1);
                    }
                    await observe(() => cnt(1933) === 1 && cnt(1931) === 0, 'flour conversion');
                }
            }
        };
        const milk = async (x = 3154, z = 3325) => {
            if (!cnt(1927)) {
                await walk(x, z);
                await observe(() => s.sdk.getState()?.nearbyNpcs.some((n) => COWS.includes(n.id)) ?? false, 'cow', 20);
                const me = s.sdk.getState()?.player;
                const off = (n: { x: number; z: number }) => (me ? Math.max(Math.abs(n.x - me.worldX), Math.abs(n.z - me.worldZ)) : 0);
                const cows = (s.sdk.getState()?.nearbyNpcs ?? []).filter((n) => COWS.includes(n.id));
                const reachableCows = cows.filter((n) => n.reachable !== false);
                const cow = (reachableCows.length ? reachableCows : cows).sort((a, b) => off(a) - off(b))[0];
                const bucket = inv().find((i) => i.id === 1925);
                if (!cow || !bucket) throw Error('cow/bucket missing');
                if (cow.reachable !== false && typeof s.sdk.sendUseItemOnNpc === 'function') {
                    const sent = await s.sdk.sendUseItemOnNpc(bucket.slot, cow.index);
                    if (!sent.success) await s.bot.useItemOnNpc(bucket, cow);
                } else {
                    await s.bot.useItemOnNpc(bucket, cow);
                }
                await observe(() => cnt(1927) === 1 && cnt(1925) === 0, 'milk conversion');
            }
        };
        const egg = async () => {
            if (!cnt(1944)) {
                if (!fromPack) await walk(3229, 3299);
                let egg = await s.sdk.scanFindGroundItem(/^egg$/i, 12);
                if (!egg) {
                    await observe(() => s.sdk.getState()?.groundItems.some((i) => i.id === 1944) ?? false, 'egg respawn', 100);
                    egg = s.sdk.findGroundItem(/^egg$/i);
                }
                if (!egg) throw Error('egg unavailable');
                const before = cnt(1944);
                if (typeof s.direct === 'function') {
                    const res = (await s.direct({ type: 'pickupItem', x: egg.x, z: egg.z, itemId: egg.id, reason: 'SDK' })) as { success?: boolean } | undefined;
                    if (res && res.success === false) await s.bot.pickupItem(egg);
                } else {
                    await s.bot.pickupItem(egg);
                }
                await observe(() => cnt(1944) === before + 1, 'egg pickup');
            }
        };
        if (fromPack && options.westFirst) {
            await flour();
            check();
            await options.westFirst.afterFlour();
            if (!cnt(1944)) await walk(3229, 3299);
            await egg();
            await milk(3255, 3263);
        } else if (fromPack) {
            // walk() plans each far leg as one HP-safe route; the fixed waypoint chains cost more tiles.
            const at = () => s.sdk.getState()?.player;
            if (!cnt(1927) && ((at()?.worldZ ?? 0) < 3264 || (at()?.worldX ?? 0) > 3215)) await milk(3255, 3263);
            if (!cnt(1944)) await walk(3229, 3299);
            await egg();
            await flour();
            await milk();
        } else {
            await flour();
            await milk();
            await egg();
        }
        if (!fromPack && inv().some((i) => !(r.items as readonly number[]).includes(i.id))) {
            await bank();
            const extraIds = [...new Set(inv().filter((i) => !(r.items as readonly number[]).includes(i.id)).map((i) => i.id))];
            if (extraIds.length && hasFastBankDirect(s)) {
                check();
                const generation = s.bankObservation?.()?.generation ?? 0;
                const res = await depositBatchFast(s, extraIds.map((id) => ({ id, amount: -1 })), waitBank, { timeoutTicks: 10 });
                if (!res.ok) throw Error('deposit extra batch failed');
                await observe(() => extraIds.every((id) => cnt(id) === 0) && (s.bankObservation?.()?.generation ?? 0) > generation, 'deposit extra');
            } else {
                for (const id of extraIds) {
                    check();
                    const item = inv().find((i) => i.id === id);
                    if (item) await depositObserved(s, item);
                }
            }
            await closeBank();
        } else if (!(fromPack && (options.stayAtFarm || options.westFirst)) && ((gather && (s.sdk.getState()?.player?.worldX ?? 0) < 3215) || (gather && (s.sdk.getState()?.player?.worldZ ?? 0) > 3275))) {
            // A direct planned leg from the farm to the castle crosses the stile at 3197,3276 (a travel leg walk() refuses).
            // Passing west of Fred's farm (3183,3268 -> 3207,3218) avoids the stile and stays HP-10 safe in 137 tiles.
            const west = (s.sdk.getState()?.player?.worldX ?? 0) < 3200;
            if (west) {
                await walk(3183, 3268);
                await walk(3207, 3218);
            } else {
                await via([
                    { x: 3237, z: 3294, tol: 2 },
                    { x: 3240, z: 3270, tol: 2 },
                    { x: 3228, z: 3262, tol: 2 },
                    { x: 3218, z: 3256, tol: 2 },
                ]);
            }
        }
        if (!r.items.every((id) => cnt(id) === 1) || (!fromPack && inv().some((i) => !(r.items as readonly number[]).includes(i.id)))) {
            throw Error('quest pack short/surplus');
        }
        check();
        return { ok: true, ticks: cap - (deadline - s.tick()), pack: inv().map((i) => ({ id: i.id, count: i.count })) };
    } finally {
        off();
    }
}

export async function probeQuestFlourBin(s: Session, observe: Observe) {
    const messages = () => s.sdk.getState()?.gameMessages ?? [];
    const revision = Math.max(0, ...messages().map((m) => m.observationId ?? 0));
    const tick = Math.max(-1, ...messages().map((m) => m.tick));
    let empty = false;
    const capture = () => {
        empty ||= messages().some((m) => (m.observationId !== undefined ? m.observationId > revision : m.tick > tick) && /the flour bin is already empty/i.test(m.text));
    };
    const off = s.onTick(capture);
    try {
        const bin = s.sdk.findNearbyLoc(/^flour bin$/i);
        if (!bin) throw Error('flour bin missing');
        // The bin shows each player the state of their own flour: an empty one has no option (windmills.rs2:25-26).
        if (bin.optionsWithIndex && !bin.optionsWithIndex.some(o => /empty/i.test(o.text))) return;
        const sent = await s.sdk.sendInteractLoc(bin.x, bin.z, bin.id, 1);
        if (!sent.success) throw Error('flour bin probe refused');
        capture();
        await observe(() => {
            capture();
            return empty || s.sdk.getState()?.inventory.some((i) => i.id === 1933) === true;
        }, 'flour bin probe');
    } finally {
        off();
    }
}

export async function runQuestItemsOrder(name: string, key: string, options: { save?: string; cap: number; session?: Session }) {
    itemRecipe(key);
    if (!isFleetAccountName(name) || !Number.isSafeInteger(options.cap) || options.cap < 1) {
        throw Error('invalid account or CAP');
    }
    const existingSession = options.session;
    let before: Save | null = null;
    if (!existingSession) {
        if (!options.save || !existsSync(options.save)) return { ok: false, refused: 'save required or not found', login: false };
        before = questItemsRuntime.read(options.save);
        const refused = itemEntry(key, before);
        if (refused) return { ok: false, refused, login: false };
    } else if (options.save && existsSync(options.save)) {
        before = questItemsRuntime.read(options.save);
        const refused = itemEntry(key, before);
        if (refused) return { ok: false, refused, login: false };
    }
    const s = existingSession ?? (await openBot(name));
    holdSessionEater(s.sdk);
    let child: Awaited<ReturnType<typeof gatherQuestItems>> | undefined;
    let detail = '';
    try {
        child = await gatherQuestItems(s, key, before, options.cap);
        detail = `quest-items ${key} ticks=${child.ticks}`;
    } catch (e) {
        detail = String(e);
    }
    if (existingSession) {
        return { ok: child?.ok === true, child, logout: false, detail };
    }
    let logout = false;
    const settled = await settle([s], child?.ok === true, detail, {
        log: (line) => {
            console.log(line);
            if (line === 'LOGOUT logged-out') logout = true;
        },
    });
    if (child?.ok !== true || !settled || !logout) return { ok: false, child, logout, detail };
    const saved = await questItemsRuntime.wait(options.save!, (sv) => Object.values(itemSaveChecks(key, before!, sv, child!.travel ?? [])).every(Boolean), { timeoutMs: 15000 });
    return { ok: saved.matched, child, logout, checks: itemSaveChecks(key, before!, saved.save, child.travel ?? []) };
}
