// Consolidated fishing module: Catherby sharks/lobsters/swordfish, staged native methods, Barbarian Village, and Lumbridge fly/cook.
import { PURCHASE_ARRIVE_TICKS } from '../../../core/src/shop-stock-wait';
import { healthFell } from '../../../core/src/hp-floor';
import { LIVE_SERVER } from '../../../core/src/websocket-proxy';
import { tickSplit } from '../../../core/src/tick-split';
import { tileKnownBlocked } from '../../../core/src/world';
import { packObserved } from '../../../core/src/container-observation';
import { isStopFilePresent } from '../stop';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    accountOf,
    countItems,
    finish,
    getWorld,
    openBot,
    randomEventsOf,
    serverFromEnv,
    sessionDied,
    settle,
} from '../../../core/src/bot';
import { depositAllFast, depositFast, openBankFast, withdrawFast, withdrawManyFast } from '../../../core/src/bank-fast';
import { bankShut, leaveBank, tryOpenBankerNpc, walkFromBank } from '../../../core/src/bank-trip';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { objPackIds } from '../../../core/src/obj-pack';
import { claimOrderJournal, settleOrderJournal } from '../../../core/src/order-journal';
import { readStatusRow, resolveBotEnvPath } from '../../../core/src/practice-paths';
import { questFlags } from '../../../core/src/quest-status';
import { opportunisticShopDecision, SHOP_RETRY_TICKS } from '../../../core/src/shop-seen';
import { depositItemsBatchFast, dismissDialogs, ensureFreshBankOpen, hasDirectChannel, withdrawItemsBatchFast } from '../bank-artisan/burst';
import { ensureSessionBankOpen } from '../shared/bank-staging';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { clearWaits, nextWait, offlineRespawnAsk, waitOfflineText, waitsOf } from '../../../core/src/wait-offline';
import { xpForLevel } from '../../../core/src/xp-curve';
import { type PathDeps, type PathPoint, type PathTile, eatBeforeWalk, expandPath, goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import { type BotWorldState, type NearbyLoc, type NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import {
    KNIFE,
    type KnifeAction,
    NORMAL_LOGS,
    USER_EVENT_CAP,
    dropSlotsBurst,
    hasKnifeAndLogs,
    knifeCut,
    protectedLogSlot,
} from './knife-reset';
import { LUNDAIL_RUNES, parseRunesHeld } from '../market/lundail-shelf';
import { shopUnitPrice } from '../market/shop-price';
import { chopRiverLog, lightRiverFire, litFires, normalTrees, planFireTile, RIVER_TINDERBOX } from './river-fire';
import { treeEdgeDistance } from './woodcutting';
import { BURN_LOGS, canBurn } from './wc-burn';
import { defaultApproach, defaultNearestBanks, defaultWalkTargetPersist } from './runtime';
import { type GatherExternalDeps, type GatherOutcome, type NormalizedGatherConfig, resolveSetting } from './types';

const ROOT = resolve(import.meta.dir, '../../../..');
const CONTENT = resolve(ROOT, 'vendor/rs-sdk/server/content');

// ---------------------------------------------------------------------------
// 1. Staged Native Fishing (`fishing:staged`, 10 FISH_PROFILES)
// ---------------------------------------------------------------------------
export const FISH_PROFILES = {
    net: { category: 'saltfish', op: 1, label: 'Net', level: 1, tool: 303, bait: 0, products: [317, 321] },
    seaBait: { category: 'saltfish', op: 3, label: 'Bait', level: 5, tool: 307, bait: 313, products: [327, 345] },
    fly: { category: 'freshfish', op: 1, label: 'Lure', level: 20, tool: 309, bait: 314, products: [335, 331] },
    riverBait: { category: 'freshfish', op: 3, label: 'Bait', level: 25, tool: 307, bait: 313, products: [349] },
    cage: { category: 'rarefish', op: 1, label: 'Cage', level: 40, tool: 301, bait: 0, products: [377] },
    harpoon: { category: 'rarefish', op: 3, label: 'Harpoon', level: 35, tool: 311, bait: 0, products: [359, 371] },
    karambwanji: { category: 'category_632', op: 1, label: 'Net', level: 5, tool: 303, bait: 0, products: [3150, 317] },
    karambwan: { category: 'category_633', op: 1, label: 'Fish', level: 65, tool: 3157, bait: 3150, products: [3142] },
    bigNet: {
        category: 'memberfish',
        op: 1,
        label: 'Net',
        level: 16,
        tool: 305,
        bait: 0,
        products: [353, 341, 363],
        byproducts: [1061, 401, 1059, 407, 405],
    },
    lava: { category: null, names: ['0_45_152_lavafish'], op: 1, label: 'Bait', level: 53, tool: 1585, bait: 313, products: [2148] },
} as const;

export type FishMethod = keyof typeof FISH_PROFILES;
export type FishReset = 'same' | 'delayed';

export const FISH_KNIFE_RESET: Readonly<Record<FishMethod, FishReset | null>> = {
    net: 'delayed',
    seaBait: 'delayed',
    fly: 'same',
    riverBait: 'same',
    cage: 'delayed',
    harpoon: 'delayed',
    karambwanji: 'delayed',
    karambwan: null,
    bigNet: 'delayed',
    lava: 'same',
};

export type FishAction =
    | KnifeAction
    | { type: 'interactNpc'; npcIndex: number; optionIndex: number }
    | { type: 'dropItem'; slot: number }
    | { type: 'walkTo'; x: number; z: number; running?: boolean };

export function canCutApproachSpot(steps: number, runOn: boolean, freeSlots: number, freeRequired: number): boolean {
    return steps >= 1 && steps <= (runOn ? 4 : 2) && freeSlots >= freeRequired;
}

export function fishingApproachSteps(
    from: { x: number; z: number },
    target: { x: number; z: number },
    waypoints?: readonly { x: number; z: number }[],
): number {
    if (waypoints && waypoints.length > 0) {
        return expandPath(from, waypoints as PathTile[]).length;
    }
    return Math.max(Math.abs(target.x - from.x), Math.abs(target.z - from.z));
}

export function pickFishingApproachTile(
    s: Pick<Session, 'sdk' | 'client'>,
    spot: { x: number; z: number },
    blocked: (level: number, x: number, z: number) => boolean = tileKnownBlocked,
): { x: number; z: number; steps: number; runOn: boolean } | null {
    const p = s.sdk.getState()?.player;
    if (!p || typeof s.sdk.findPath !== 'function') return null;
    const from = { x: p.worldX, z: p.worldZ };
    const runOn = (p.runEnergy ?? 0) >= 10 && (((s.client as { var?: ArrayLike<number> } | undefined)?.var?.[173] ?? 1) === 1);
    const tiles = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
    ]
        .map(([dx, dz]) => {
            const x = spot.x + dx!;
            const z = spot.z + dz!;
            return { x, z, cheb: Math.max(Math.abs(x - from.x), Math.abs(z - from.z)) };
        })
        .sort((a, b) => a.cheb - b.cheb);
    let best: { x: number; z: number; steps: number } | null = null;
    for (const t of tiles) {
        if (best && t.cheb >= best.steps) break;
        // Most tiles beside a spot are water. A query to one finds no route and searches all the ground in reach.
        if (blocked(p.level, t.x, t.z)) continue;
        const path = s.sdk.findPath(t.x, t.z);
        if (!path.success || path.reachedDestination !== true) continue;
        const steps = fishingApproachSteps(from, t, path.waypoints);
        if (!best || steps < best.steps) {
            best = { x: t.x, z: t.z, steps };
            if (steps <= t.cheb) break;
        }
    }
    return best ? { ...best, runOn } : null;
}

export function buildDelayedKnifeTickActions(
    cut: readonly FishAction[],
    opts: { approach?: { x: number; z: number }; dialogOpen?: boolean } = {},
): FishAction[] {
    return [
        ...(opts.dialogOpen && !opts.approach ? [{ type: 'closeModal' as const }] : []),
        ...(opts.approach ? [{ type: 'walkTo' as const, x: opts.approach.x, z: opts.approach.z, running: true }] : []),
        ...cut,
    ];
}

export function buildSameKnifeTickActions(
    cut: readonly FishAction[],
    click: FishAction,
    drop: FishAction | undefined,
    adjacent: boolean,
): FishAction[] {
    // Non-adjacent interactNpc emits MOVE_OPCLICK + OPNPC (2 wire packets), so omit drop to stay <= USER_EVENT_CAP (5).
    return [...(adjacent && drop ? [drop] : []), ...cut, click, { type: 'closeModal' }];
}

type NativeFishProfile = { category: string | null; names?: readonly string[]; products: readonly number[]; byproducts?: readonly number[] };

export const BIG_NET_RAW_XP: Readonly<Record<number, number>> = {
    1061: 10,
    401: 1,
    1059: 10,
    353: 200,
    407: 100,
    405: 100,
    341: 450,
    363: 1000,
};
const BIG_NET_ROLL_MAX: Readonly<Record<number, number>> = {
    1061: 1,
    401: 1,
    1059: 1,
    353: 2,
    407: 1,
    405: 1,
    341: 1,
    363: 1,
};

export const fishingByproducts = (method: FishMethod): readonly number[] =>
    (FISH_PROFILES[method] as NativeFishProfile).byproducts ?? [];
export const fishingOutputs = (method: FishMethod) => [...FISH_PROFILES[method].products, ...fishingByproducts(method)];
export const fishingCapacityOutputs = (method: FishMethod): Record<number, number> =>
    method === 'bigNet' ? { ...BIG_NET_ROLL_MAX } : { [FISH_PROFILES[method].products[0]!]: 1 };

export function bigNetSnapshot(s: BotWorldState) {
    const items: Record<number, number> = {};
    for (const i of s.inventory) items[i.id] = (items[i.id] ?? 0) + i.count;
    return { items, xp: s.skills.find(k => k.name === 'Fishing')?.experience ?? 0 };
}

export function bigNetReceipt(
    b: ReturnType<typeof bigNetSnapshot>,
    a: ReturnType<typeof bigNetSnapshot>,
    rawBefore = 0,
    initialXp = b.xp,
    rolls = 1,
    xpRate = 25,
) {
    let rawXp = 0;
    let primary = 0;
    let changed = false;
    const byproducts: Record<number, number> = {};
    for (const id of new Set([...Object.keys(b.items), ...Object.keys(a.items)].map(Number))) {
        const n = (a.items[id] ?? 0) - (b.items[id] ?? 0);
        if (!n) continue;
        changed = true;
        if (n < 0 || !Number.isSafeInteger(n) || !BIG_NET_ROLL_MAX[id] || n > BIG_NET_ROLL_MAX[id]! * rolls) {
            return { kind: 'invalid' as const };
        }
        rawXp += n * BIG_NET_RAW_XP[id]!;
        if (FISH_PROFILES.bigNet.products.includes(id as never)) primary += n;
        else byproducts[id] = n;
    }
    const total = (rawBefore + rawXp) * xpRate;
    const publicDelta = a.xp - initialXp;
    if (publicDelta < Math.floor(total / 10) || publicDelta > Math.ceil(total / 10)) return { kind: 'pending' as const };
    return { kind: changed ? ('made' as const) : ('none' as const), rawXp, primary, byproducts };
}

let cachedNpcPack: Map<string, number> | undefined;
let cachedNpcDefs: string[] | undefined;
const spotIdsCache = new Map<FishMethod, number[]>();

function npcPackMap() {
    return (cachedNpcPack ??= new Map(
        readFileSync(resolve(CONTENT, 'pack/npc.pack'), 'utf8')
            .split(/\r?\n/)
            .map(l => {
                const at = l.indexOf('=');
                return [l.slice(at + 1), Number(l.slice(0, at))];
            }),
    ));
}

function npcDefBlocks() {
    return (cachedNpcDefs ??= readFileSync(resolve(CONTENT, 'scripts/skill_fishing/configs/fishing.npc'), 'utf8').split(/(?=^\[)/m));
}

export function fishSpotIds(method: FishMethod) {
    const hit = spotIdsCache.get(method);
    if (hit) return hit;
    const profile = FISH_PROFILES[method] as NativeFishProfile;
    const pack = npcPackMap();
    const ids = npcDefBlocks()
        .filter(block =>
            profile.names
                ? profile.names.includes(block.match(/^\[([^\]]+)\]/)?.[1] ?? '')
                : new RegExp(`^category=${profile.category}\\r?$`, 'm').test(block),
        )
        .map(block => pack.get(block.match(/^\[([^\]]+)\]/)?.[1] ?? ''))
        .filter((id): id is number => id !== undefined);
    spotIdsCache.set(method, ids);
    return ids;
}

export function pickFishSpot(s: BotWorldState, method: FishMethod, radius = 8): NearbyNpc | undefined {
    const p = FISH_PROFILES[method];
    const ids = fishSpotIds(method);
    return s.nearbyNpcs
        .filter(
            n =>
                ids.includes(n.id) &&
                n.reachable !== false &&
                n.distance <= radius &&
                n.optionsWithIndex.some(o => o.opIndex === p.op && o.text.toLowerCase() === p.label.toLowerCase()),
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

export function catherbyFishingSearchPoints() {
    const body = readFileSync(resolve(CONTENT, 'scripts/skill_fishing/configs/fishing_movement.enum'), 'utf8')
        .split('[fishing_movement_catherby_enum]')[1]!
        .split('\n[')[0]!;
    const points = [...body.matchAll(/^val=\d+,(\d+)_(\d+)_(\d+)_(\d+)_(\d+)/gm)].map(m => ({
        x: Number(m[2]) * 64 + Number(m[4]),
        z: Number(m[3]) * 64 + Number(m[5]),
        level: Number(m[1]),
    }));
    return [points[0]!, points[Math.floor(points.length / 2)]!, points.at(-1)!];
}

export async function searchNativeCatherbyFishing(s: Session, method: FishMethod, pass: number, stop: () => boolean) {
    const player = s.sdk.getState()?.player;
    if (
        !player ||
        player.level !== 0 ||
        player.worldX < 2800 ||
        player.worldX > 2870 ||
        player.worldZ < 3410 ||
        player.worldZ > 3455 ||
        !['net', 'seaBait', 'cage', 'harpoon', 'bigNet'].includes(method) ||
        pass >= 3 ||
        stop()
    ) {
        return false;
    }
    const visible = pickFishSpot(s.sdk.getState()!, method, 16);
    const target = visible ?? catherbyFishingSearchPoints()[pass];
    if (!target) return false;
    let end: { x: number; z: number } | undefined;
    for (const distance of [2, 3, 4]) {
        for (const [x, z] of [
            [target.x, target.z + distance],
            [target.x - distance, target.z + distance],
            [target.x + distance, target.z + distance],
        ]) {
            const path = s.sdk.findPath(x!, z!);
            if (path.success && path.reachedDestination === true) {
                end = { x: x!, z: z! };
                break;
            }
        }
        if (end) break;
    }
    if (!end) return false;
    console.log('FISH_SEARCH ' + JSON.stringify({ method, pass, visible: visible?.index, target: { x: target.x, z: target.z }, shore: end }));
    const result = await walkPath(await sessionWalker(s), [{ ...end, tol: 0 }], { maxTicks: 20, stop });
    if (!result.ok || stop()) return false;
    return true;
}

const stateItemCount = (s: BotWorldState, id: number) => countById(s.inventory, id);
const fishCount = (s: BotWorldState, method: FishMethod) =>
    FISH_PROFILES[method].products.reduce((n, id) => n + stateItemCount(s, id), 0);
const fishingStateXp = (s: BotWorldState) => s.skills.find(k => k.name === 'Fishing')?.experience ?? 0;
const fishingStateHp = (s: BotWorldState) => s.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;
/** Below this part of the Hitpoints a staged catch eats, and an attacker ends it. */
const FISHING_FLOOR = 0.6;
/** An attacker who has just turned away still counts for this many ticks. */
const ATTACK_MEMORY = 5;
/** The largest poison hit of a monster: poison.rs2 deals (severity + 4) / 5, and the spider's severity of 27 is the highest. */
const POISON_HIT = 6;
/**
 * Lost Hitpoints stop a staged catch below 60%, and below level 40 at once. `quiet`: nobody attacks the account. Then
 * only a larger loss in one look than poison deals, or Hitpoints that the next poison hit can take, stop it.
 */
export function fishingHurt(hp: number, before: number, base: number, quiet?: { loss: number }): boolean {
    if (hp >= before || (base >= 40 && hp >= FISHING_FLOOR * base)) return false;
    return !quiet || quiet.loss > POISON_HIT || hp <= POISON_HIT;
}
const edible = (i: { optionsWithIndex?: readonly { text: string }[] }) => i.optionsWithIndex?.some(o => /^eat$/i.test(o.text)) === true;
// An eaten pie leaves its dish.
const PIE_DISH = 2313;

const protectedKit = (s: BotWorldState, method: FishMethod) => {
    const p = FISH_PROFILES[method];
    const allow = new Set<number>([
        ...p.products,
        ...fishingByproducts(method),
        p.bait,
        ...(method === 'karambwan' ? [3157, 3159] : []),
    ]);
    return JSON.stringify(
        [
            ...s.inventory
                .filter(i => !allow.has(i.id) && !edible(i) && i.id !== PIE_DISH)
                .reduce((m, i) => m.set(i.id, (m.get(i.id) ?? 0) + i.count), new Map<number, number>()),
        ].sort((a, b) => a[0] - b[0]),
    );
};

export interface FishBatchOptions {
    method: FishMethod;
    amount: number;
    cap: number;
    maxAttempts: number;
    progressTicks: number;
    xpRate?: number;
    untilLevel?: number;
    /** `dropPick` names the fish that the next knife cycle drops, in place of the first fish of the pack (`drop`). */
    knife?: { make1: number; drop?: boolean; dropPick?: (s: BotWorldState) => readonly { id: number; slot: number }[] };
}

export interface FishDriver {
    state: () => BotWorldState | null;
    tick: () => number;
    stopped: () => boolean;
    interact: (index: number, op: number) => Promise<{ success: boolean }>;
    combine: (a: number, b: number) => Promise<{ success: boolean }>;
    wait: (test: () => boolean, ticks: number) => Promise<boolean>;
    step: () => Promise<void>;
    search?: (pass: number, stop: () => boolean) => Promise<boolean>;
    pickSpot?: (s: BotWorldState, method: FishMethod, radius: number) => NearbyNpc | undefined;
    send?: (actions: FishAction[]) => Promise<void>;
    stand?: (spot: NearbyNpc) => Promise<boolean>;
    approachTile?: (spot: NearbyNpc) => { x: number; z: number; steps: number; runOn: boolean } | null;
    closeDialog?: () => Promise<unknown>;
    /** An NPC or a player attacks the account. Without this, each loss of Hitpoints counts as an attack. */
    attacked?: () => boolean;
    /** Eats pack food until the Hitpoints are above the line. False without food. */
    eat?: (line: number) => Promise<boolean>;
}

export function karambwanLoadEffect(before: BotWorldState, after: BotWorldState) {
    return (
        stateItemCount(before, 3157) - stateItemCount(after, 3157) === 1 &&
        stateItemCount(after, 3159) - stateItemCount(before, 3159) === 1 &&
        stateItemCount(before, 3150) - stateItemCount(after, 3150) === 1
    );
}

export function karambwanAttemptEffect(before: BotWorldState, after: BotWorldState) {
    if (stateItemCount(before, 3159) - stateItemCount(after, 3159) !== 1 || stateItemCount(after, 3157) - stateItemCount(before, 3157) !== 1) {
        throw Error('karambwan vessel debit does not reconcile');
    }
    const caught = stateItemCount(after, 3142) - stateItemCount(before, 3142);
    if ((caught !== 0 && caught !== 1) || (caught === 1 && fishingStateXp(after) <= fishingStateXp(before)) || (caught === 0 && fishingStateXp(after) !== fishingStateXp(before))) {
        throw Error('karambwan catch does not reconcile');
    }
    return caught;
}

export function karambwanReloadAndAttemptEffect(before: BotWorldState, after: BotWorldState) {
    if (
        stateItemCount(before, 3150) - stateItemCount(after, 3150) !== 1 ||
        stateItemCount(after, 3157) !== stateItemCount(before, 3157) ||
        stateItemCount(after, 3159) !== stateItemCount(before, 3159)
    ) {
        throw Error('karambwan vessel debit does not reconcile');
    }
    const caught = stateItemCount(after, 3142) - stateItemCount(before, 3142);
    if ((caught !== 0 && caught !== 1) || (caught === 1 && fishingStateXp(after) <= fishingStateXp(before)) || (caught === 0 && fishingStateXp(after) !== fishingStateXp(before))) {
        throw Error('karambwan catch does not reconcile');
    }
    return caught;
}

async function knifeFishing(
    d: FishDriver,
    o: FishBatchOptions,
    state: () => BotWorldState,
    initial: BotWorldState,
    start: number,
    feed: () => Promise<boolean>,
) {
    const reset = FISH_KNIFE_RESET[o.method];
    const k = o.knife!;
    const profile = FISH_PROFILES[o.method];
    const outputs = new Set<number>(fishingOutputs(o.method));
    const products: readonly number[] = profile.products;
    if (!reset) throw Error(`no knife reset for fishing ${o.method}`);
    const send = d.send;
    const stand = d.stand;
    if (!send || !stand) throw Error('knife fishing needs send and stand');
    if (!knifeCut(initial.inventory, k.make1)) throw Error('knife fishing needs a knife and logs');
    const freeRequired = o.method === 'bigNet' ? 9 : 1;
    const bait0 = profile.bait ? stateItemCount(initial, profile.bait) : 0;
    let held = fishCount(initial, o.method);
    let seenXp = fishingStateXp(initial);
    let caught = 0;
    let dropped = 0;
    let cycles = 0;
    let stands = 0;
    let progress = start;
    let searches = 0;
    let missingSince = start;
    const cycleStats: Record<string, { cycles: number; catches: number }> = {};
    let lastLevel = initial.skills.find(s => s.name === 'Fishing')?.baseLevel ?? 0;
    const observe = (drops: number) => {
        const s = state();
        const now = fishCount(s, o.method);
        const x = fishingStateXp(s);
        if (now < held) dropped += Math.min(drops, held - now);
        if (x > seenXp) {
            caught += Math.max(0, now - held + drops);
            progress = d.tick();
        }
        held = now;
        seenXp = x;
        return s;
    };
    while (
        caught < o.amount &&
        !(o.untilLevel && (state().skills.find(sk => sk.name === 'Fishing')?.baseLevel ?? state().skills.find(sk => sk.name === 'Fishing')?.level ?? 0) >= o.untilLevel)
    ) {
        let s = state();
        if (d.tick() - progress >= o.progressTicks) throw Error('fishing no progress');
        if (await feed()) continue;
        if (profile.bait && stateItemCount(s, profile.bait) < 1) throw Error('fishing bait exhausted');
        const keepLog = protectedLogSlot(s.inventory, true);
        const dropLimit = reset === 'same' ? 1 : USER_EVENT_CAP - 1;
        const dropItems = k.dropPick
            ? k.dropPick(s).slice(0, dropLimit)
            : k.drop
              ? s.inventory
                    .filter(i => outputs.has(i.id) && i.id !== KNIFE && i.slot !== keepLog)
                    .slice(0, dropLimit)
              : [];
        if (dropItems.length === 0 && 28 - s.inventory.length < freeRequired) throw Error('fishing pack capacity before next native roll');
        const spot = d.pickSpot ? d.pickSpot(s, o.method, 15) : pickFishSpot(s, o.method, 15);
        if (!spot) {
            if (d.search) {
                if (searches >= 3 || !(await d.search(searches++, () => { state(); return false; }))) {
                    throw Error('fishing no compatible native spot after bounded search');
                }
            } else {
                if (d.tick() - missingSince >= Math.min(12, o.progressTicks)) throw Error('fishing no compatible native spot');
                await d.step();
            }
            observe(0);
            continue;
        }
        searches = 0;
        missingSince = d.tick();
        const adjacent = Math.abs(s.player!.worldX - spot.x) + Math.abs(s.player!.worldZ - spot.z) === 1;
        let approach: { x: number; z: number } | undefined;
        if (!adjacent) {
            const freeSlots = 28 - s.inventory.length;
            const candidate = d.approachTile?.(spot) ?? null;
            if (candidate && canCutApproachSpot(candidate.steps, candidate.runOn, freeSlots, freeRequired)) {
                if (reset === 'delayed') approach = { x: candidate.x, z: candidate.z };
            } else {
                if (++stands > o.maxAttempts) throw Error('fishing dispatch limit');
                const t0 = d.tick();
                const dist = Math.max(Math.abs(s.player!.worldX - spot.x), Math.abs(s.player!.worldZ - spot.z));
                if (!(await stand(spot))) await d.step();
                observe(0);
                console.log(`FISH_STAND tick=${t0 - start} dist=${dist} ticks=${d.tick() - t0} sinceCatch=${t0 - progress}`);
                continue;
            }
        }
        const cut = knifeCut(s.inventory, k.make1);
        if (!cut) throw Error('knife fishing needs a knife and logs');
        const drops: FishAction[] = dropItems.map(i => ({ type: 'dropItem', slot: i.slot }));
        const n = !adjacent && reset === 'same' ? 0 : dropItems.filter(i => products.includes(i.id)).length;
        const click: FishAction = { type: 'interactNpc', npcIndex: spot.index, optionIndex: profile.op };
        cycles++;
        const lv = s.skills.find(sk => sk.name === 'Fishing')?.baseLevel ?? 0;
        const x0 = fishingStateXp(s);
        const kind = lv > lastLevel ? 'levelUp' : 'steady';
        lastLevel = lv;
        const close: FishAction = { type: 'closeModal' };
        if (reset === 'same') {
            await send(buildSameKnifeTickActions(cut, click, drops[0], adjacent));
            await d.step();
            observe(n);
            await send([close]);
            await d.step();
            observe(0);
            await d.step();
        } else {
            await send(buildDelayedKnifeTickActions(cut, { approach: adjacent ? undefined : approach, dialogOpen: !!s.dialog?.isOpen }));
            await d.step();
            observe(0);
            await send([...drops, close]);
            await d.step();
            s = observe(n);
            const nowAdjacent = !!s.player && Math.abs(s.player.worldX - spot.x) + Math.abs(s.player.worldZ - spot.z) === 1;
            if (nowAdjacent && s.nearbyNpcs.some(m => m.index === spot.index && m.x === spot.x && m.z === spot.z)) {
                await send(s.dialog?.isOpen ? [close, click] : [click]);
            }
            await d.step();
        }
        const e = observe(0);
        const moved = !e.nearbyNpcs.some(m => m.index === spot.index && m.x === spot.x && m.z === spot.z);
        const b = (cycleStats[moved ? 'moved' : kind] ??= { cycles: 0, catches: 0 });
        b.cycles++;
        if (fishingStateXp(e) > x0) b.catches++;
    }
    console.log(`FISH_CYCLES ${JSON.stringify(cycleStats)}`);
    const final = state();
    if (fishingStateXp(final) <= fishingStateXp(initial)) throw Error('fishing target unobserved');
    return {
        caught,
        baitUsed: profile.bait ? bait0 - stateItemCount(final, profile.bait) : 0,
        attempts: cycles,
        ticks: d.tick() - start,
        knife: { reset, dropped, stands },
    };
}

export interface FishBatchResult {
    caught: number;
    baitUsed: number;
    attempts: number;
    ticks: number;
    byproducts?: Record<number, number>;
    rawXp?: number;
    publicXpDelta?: number;
    knife?: { reset: FishReset; dropped: number; stands: number };
}

export function createFishingDriver(s: Session, stopped: () => boolean, blocked: (level: number, x: number, z: number) => boolean = tileKnownBlocked): FishDriver {
    let cachedWalker: Awaited<ReturnType<typeof sessionWalker>> | undefined;
    return {
        state: () => s.sdk.getState(),
        tick: () => s.tick(),
        stopped,
        interact: (i, op) => s.sdk.sendInteractNpc(i, op),
        combine: (a, b) => s.sdk.sendUseItemOnItem(a, b),
        wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
        step: () => waitTicks(s, 1),
        closeDialog: () => s.direct({ type: 'closeModal', reason: 'SDK' }),
        attacked: () => {
            const st = s.sdk.getState(), slot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
            if (!st?.player || slot === undefined || !Number.isSafeInteger(slot) || slot < 0) return true;
            return (st.nearbyNpcs ?? []).some(n => n.targetIndex === 32768 + slot && n.optionsWithIndex?.some(o => /^attack$/i.test(o.text)))
                || (st.nearbyPlayers ?? []).some(p => p.combatTargetType === 'player' && p.combatTargetIndex === slot);
        },
        eat: async line => (s.sdk.getState()?.inventory ?? []).some(edible) && eatBeforeWalk(s as unknown as Parameters<typeof eatBeforeWalk>[0], line, stopped),
        send: async acts => {
            await Promise.all(acts.map(a => s.direct({ ...a, reason: 'SDK' })));
        },
        approachTile: spot => pickFishingApproachTile(s, spot, blocked),
        stand: async (spot: NearbyNpc) => {
            const p = s.sdk.getState()?.player;
            if (!p) return false;
            if (Math.abs(p.worldX - spot.x) + Math.abs(p.worldZ - spot.z) === 1) return true;
            const adj = pickFishingApproachTile(s, spot, blocked);
            if (!adj) return false;
            if (adj.steps <= 15 && typeof s.direct === 'function') {
                await s.direct({ type: 'walkTo', x: adj.x, z: adj.z, running: true, reason: 'SDK' });
                const arriveTicks = adj.runOn ? Math.ceil(adj.steps / 2) : adj.steps;
                const arrived = await waitUntil(
                    s,
                    () => {
                        if (stopped()) return true;
                        const me = s.sdk.getState()?.player;
                        if (!me) return true;
                        if (Math.abs(me.worldX - spot.x) + Math.abs(me.worldZ - spot.z) === 1) return true;
                        return !s.sdk.getState()?.nearbyNpcs.some(n => n.index === spot.index && n.x === spot.x && n.z === spot.z);
                    },
                    { timeoutTicks: Math.max(4, Math.min(20, arriveTicks + 4)) },
                );
                const after = s.sdk.getState()?.player;
                if (arrived && after && Math.abs(after.worldX - spot.x) + Math.abs(after.worldZ - spot.z) === 1) return true;
            }
            cachedWalker ??= await sessionWalker(s);
            return (await walkPath(cachedWalker, [{ x: adj.x, z: adj.z, tol: 0 }], { maxTicks: 20, stop: stopped })).ok;
        },
    };
}

export async function runStagedFishing(d: FishDriver, o: FishBatchOptions): Promise<FishBatchResult> {
    if (!FISH_PROFILES[o.method]) throw Error('unknown fishing method');
    for (const [k, n] of Object.entries(o)) {
        if (k !== 'method' && k !== 'knife' && (!Number.isSafeInteger(n) || Number(n) < 1)) throw Error(`invalid fishing ${k}`);
    }
    const xpRate = o.xpRate ?? 25;
    if (!Number.isSafeInteger(xpRate) || xpRate < 1 || xpRate > 1000) throw Error('invalid fishing XP rate');
    const initial = d.state();
    const profile = FISH_PROFILES[o.method];
    if (!initial?.player || fishingStateHp(initial) < 1) throw Error('fishing state unknown');
    if ((initial.skills.find(k => k.name === 'Fishing')?.level ?? 0) < profile.level) throw Error(`requires Fishing${profile.level}`);
    if (!stateItemCount(initial, profile.tool) && !(o.method === 'karambwan' && stateItemCount(initial, 3159))) {
        throw Error(`missing fishing tool ${profile.tool}`);
    }
    const freeRequired = o.method === 'bigNet' ? 9 : 1;
    if (28 - initial.inventory.length < freeRequired) throw Error('fishing requires free space for native roll');
    const start = d.tick();
    const base = fishCount(initial, o.method);
    let last = base;
    let progress = start;
    let attempts = 0;
    let baitUsed = 0;
    let active: number | undefined;
    let searches = 0;
    let missingSince = start;
    const originalLife = initial.player.lifeId;
    const originalPlane = initial.player.level;
    const originalRespawns = initial.player.respawnCount ?? 0;
    const originalHp = fishingStateHp(initial);
    const baseHp = initial.skills.find(k => k.name === 'Hitpoints')?.baseLevel ?? 0;
    const originalKit = protectedKit(initial, o.method);
    const initialXp = fishingStateXp(initial);
    let netRawXp = 0;
    const netByproducts: Record<number, number> = {};
    let seenHp = originalHp, attackedAt = -Infinity;
    const quiet = () => {
        if (!d.attacked || d.attacked()) attackedAt = d.tick();
        return d.tick() - attackedAt > ATTACK_MEMORY;
    };
    const state = () => {
        const s = d.state();
        if (!s?.player) throw Error('fishing session ended');
        if (d.stopped()) throw Error('fishing stopped');
        if (d.tick() - start >= o.cap) throw Error('fishing tick cap');
        const hpNow = fishingStateHp(s), loss = seenHp - hpNow;
        seenHp = hpNow;
        if (
            s.player.level !== originalPlane ||
            s.player.lifeId !== originalLife ||
            (s.player.respawnCount ?? 0) !== originalRespawns ||
            fishingHurt(hpNow, originalHp, baseHp, quiet() ? { loss } : undefined) ||
            s.player.isDead
        ) {
            throw Error('fishing health or plane changed');
        }
        if (protectedKit(s, o.method) !== originalKit) throw Error('fishing protected assets changed');
        return s;
    };
    // One refused meal ends the eating: the pack has no food that lands.
    let hungry = d.eat !== undefined;
    const feed = async () => {
        const line = Math.floor(FISHING_FLOOR * baseHp);
        if (!hungry || fishingStateHp(state()) > line || !quiet()) return false;
        hungry = await d.eat!(line);
        return hungry;
    };
    if (o.knife) return knifeFishing(d, o, state, initial, start, feed);
    while (last - base < o.amount) {
        let s = state();
        if (d.tick() - progress >= o.progressTicks) throw Error('fishing no progress');
        if (await feed()) { active = undefined; continue; }
        if (s.dialog?.isOpen || s.modalOpen) {
            active = undefined;
            const dialogTick = d.tick();
            if (d.closeDialog) {
                await d.closeDialog();
                await d.wait(
                    () => {
                        const now = state();
                        return !now.dialog?.isOpen && !now.modalOpen;
                    },
                    Math.min(2, Math.max(1, o.cap - (d.tick() - start))),
                );
            }
            if (d.tick() === dialogTick) await d.step();
            continue;
        }
        if (28 - s.inventory.length < freeRequired) throw Error('fishing pack capacity before next native roll');
        if (profile.bait && stateItemCount(s, profile.bait) < 1 && !(o.method === 'karambwan' && stateItemCount(s, 3159))) {
            throw Error('fishing bait exhausted');
        }
        const spot = d.pickSpot ? d.pickSpot(s, o.method, 8) : pickFishSpot(s, o.method);
        if (!spot) {
            active = undefined;
            if (d.search) {
                if (searches >= 3 || !(await d.search(searches++, () => { state(); return false; }))) {
                    throw Error('fishing no compatible native spot after bounded search');
                }
                state();
            } else {
                if (d.tick() - missingSince >= Math.min(12, o.progressTicks)) throw Error('fishing no compatible native spot');
                await d.step();
            }
            continue;
        }
        searches = 0;
        missingSince = d.tick();
        if (o.method === 'karambwan') {
            if (attempts >= o.maxAttempts) throw Error('karambwan attempt limit');
            const needsLoad = !stateItemCount(s, 3159);
            if (needsLoad) {
                const vessel = s.inventory.find(i => i.id === 3157)!;
                const bait = s.inventory.find(i => i.id === 3150)!;
                if (bait.count !== 1) throw Error('native karambwanji must occupy single-item slots');
                // OpHeldU (quest_tbwt.rs2:42-56) has 0 p_delay and runs in processClientsIn() before OpNpc in processPlayers().
                // Dispatch strictly before interact so OpHeldUHandler:86 clearPendingAction() does not cancel OpNpc.
                if (!(await d.combine(vessel.slot, bait.slot)).success) throw Error('karambwan load refused');
                if (!(await d.interact(spot.index, profile.op)).success) throw Error('karambwan cast refused');
                attempts++;
                const expectedBait = stateItemCount(s, 3150) - 1;
                const expectedEmpty = stateItemCount(s, 3157);
                if (
                    !(await d.wait(
                        () => {
                            const cur = state();
                            return (
                                stateItemCount(cur, 3150) === expectedBait &&
                                stateItemCount(cur, 3159) === 0 &&
                                stateItemCount(cur, 3157) === expectedEmpty
                            );
                        },
                        Math.min(20, o.cap - (d.tick() - start)),
                    ))
                ) {
                    throw Error('karambwan attempt unobserved; check Lubufu vessel unlock');
                }
                karambwanReloadAndAttemptEffect(s, state());
                baitUsed++;
            } else {
                if (!(await d.interact(spot.index, profile.op)).success) throw Error('karambwan cast refused');
                attempts++;
                if (!(await d.wait(() => stateItemCount(state(), 3159) < stateItemCount(s, 3159), Math.min(20, o.cap - (d.tick() - start))))) {
                    throw Error('karambwan attempt unobserved; check Lubufu vessel unlock');
                }
                karambwanAttemptEffect(s, state());
            }
        } else if (o.method === 'bigNet') {
            const before = bigNetSnapshot(s);
            const began = d.tick();
            const x = spot.x;
            const z = spot.z;
            if (active !== spot.index) {
                if (++attempts > o.maxAttempts) throw Error('fishing dispatch limit');
                if (!(await d.interact(spot.index, profile.op)).success) throw Error('fishing action refused');
                active = spot.index;
            }
            let bigNetIdleTicks = 0;
            let bigNetPrevTick = d.tick();
            let bigNetPrevX = s.player?.worldX;
            let bigNetPrevZ = s.player?.worldZ;
            let bigNetIdleBroken = false;
            await d.wait(() => {
                const now = state();
                if (
                    !!now.dialog?.isOpen ||
                    !!now.modalOpen ||
                    fishingOutputs('bigNet').some(id => stateItemCount(now, id) > (before.items[id] ?? 0)) ||
                    !now.nearbyNpcs.some(n => n.index === active && n.x === x && n.z === z)
                ) {
                    return true;
                }
                const curTick = d.tick();
                if (curTick > bigNetPrevTick) {
                    bigNetPrevTick = curTick;
                    const p = now.player;
                    const moved = p && (p.worldX !== bigNetPrevX || p.worldZ !== bigNetPrevZ);
                    bigNetPrevX = p?.worldX;
                    bigNetPrevZ = p?.worldZ;
                    const hasAnimField = typeof p?.animId === 'number';
                    const idleAnim = hasAnimField && p!.animId === -1;
                    const adjacent = !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= 1;
                    if (!hasAnimField || !idleAnim || moved) {
                        bigNetIdleTicks = 0;
                    } else if (++bigNetIdleTicks >= (adjacent ? 7 : 9)) {
                        bigNetIdleBroken = true;
                        return true;
                    }
                }
                return false;
            }, Math.min(40, o.progressTicks - (d.tick() - progress), o.cap - (d.tick() - start)));
            const receipt = () =>
                bigNetReceipt(before, bigNetSnapshot(state()), netRawXp, initialXp, Math.max(1, Math.ceil((d.tick() - began) / 5)), xpRate);
            let effect = receipt();
            if (effect.kind === 'pending') {
                const nowState = state();
                if (nowState.dialog?.isOpen || nowState.modalOpen) {
                    active = undefined;
                    const dialogTick = d.tick();
                    if (d.closeDialog) {
                        await d.closeDialog();
                        await d.wait(
                            () => {
                                const now = state();
                                return !now.dialog?.isOpen && !now.modalOpen;
                            },
                            Math.min(2, Math.max(1, o.cap - (d.tick() - start))),
                        );
                    }
                    if (d.tick() === dialogTick) await d.step();
                    continue;
                }
                if (bigNetIdleBroken) {
                    active = undefined;
                    await d.step();
                    continue;
                }
                await d.wait(() => receipt().kind !== 'pending', Math.min(3, o.cap - (d.tick() - start)));
                effect = receipt();
            }
            if (effect.kind === 'invalid' || effect.kind === 'pending') throw Error('big-net whole-pack/native XP receipt unobserved');
            netRawXp += effect.rawXp;
            for (const [id, n] of Object.entries(effect.byproducts)) netByproducts[+id] = (netByproducts[+id] ?? 0) + n;
            const afterBigNet = state();
            if (
                !afterBigNet.nearbyNpcs.some(n => n.index === active && n.x === x && n.z === z) ||
                (typeof afterBigNet.player?.animId === 'number' && afterBigNet.player.animId === -1)
            ) {
                active = undefined;
            }
        } else {
            if (active !== spot.index) {
                if (++attempts > o.maxAttempts) throw Error('fishing dispatch limit');
                if (!(await d.interact(spot.index, profile.op)).success) throw Error('fishing action refused');
                active = spot.index;
            }
            const before = s;
            const beforeBait = profile.bait ? stateItemCount(s, profile.bait) : 0;
            const beforeCatch = fishCount(s, o.method);
            const beforeXp = fishingStateXp(s);
            let fishIdleTicks = 0;
            let fishPrevTick = d.tick();
            let fishPrevX = s.player?.worldX;
            let fishPrevZ = s.player?.worldZ;
            await d.wait(() => {
                const now = state();
                if (
                    !!now.dialog?.isOpen ||
                    !!now.modalOpen ||
                    fishCount(now, o.method) > last ||
                    !now.nearbyNpcs.some(n => n.index === active && n.x === spot.x && n.z === spot.z)
                ) {
                    return true;
                }
                const curTick = d.tick();
                if (curTick > fishPrevTick) {
                    fishPrevTick = curTick;
                    const p = now.player;
                    const moved = p && (p.worldX !== fishPrevX || p.worldZ !== fishPrevZ);
                    fishPrevX = p?.worldX;
                    fishPrevZ = p?.worldZ;
                    const hasAnimField = typeof p?.animId === 'number';
                    const idleAnim = hasAnimField && p!.animId === -1;
                    const adjacent = !!p && Math.max(Math.abs(p.worldX - spot.x), Math.abs(p.worldZ - spot.z)) <= 1;
                    const slowSpot = o.method === 'cage' || o.method === 'harpoon' || o.method === 'seaBait';
                    const idleLimit = slowSpot ? (adjacent ? 7 : 9) : adjacent ? 5 : 6;
                    if (!hasAnimField || !idleAnim || moved) {
                        fishIdleTicks = 0;
                    } else if (++fishIdleTicks >= idleLimit) {
                        return true;
                    }
                }
                return false;
            }, Math.min(40, o.progressTicks - (d.tick() - progress), o.cap - (d.tick() - start)));
            const after = state();
            const delta = fishCount(after, o.method) - (o.method === 'lava' ? beforeCatch : fishCount(before, o.method));
            const bait = profile.bait ? (o.method === 'lava' ? beforeBait : stateItemCount(before, profile.bait)) - stateItemCount(after, profile.bait) : 0;
            if (delta < 0 || (delta > 0 && fishingStateXp(after) <= (o.method === 'lava' ? beforeXp : fishingStateXp(before))) || bait < 0 || (profile.bait && bait !== delta)) {
                throw Error('fishing catch/bait does not reconcile');
            }
            if (o.method === 'lava' && fishingStateXp(after) - initialXp !== (fishCount(after, o.method) - base) * 60 * xpRate) {
                throw Error('lava eel native XP does not reconcile');
            }
            baitUsed += bait;
            if (
                delta === 0 ||
                (typeof after.player?.animId === 'number' && after.player.animId === -1) ||
                !after.nearbyNpcs.some(n => n.index === active && n.x === spot.x && n.z === spot.z)
            ) {
                active = undefined;
            }
        }
        const after = state();
        const previous = last;
        last = fishCount(after, o.method);
        if (last > (o.method === 'bigNet' || o.method === 'lava' ? previous : fishCount(s, o.method))) {
            progress = d.tick();
        }
        if (last - base < o.amount) {
            const pendingCatch = last;
            const pendingBait = profile.bait ? stateItemCount(after, profile.bait) : 0;
            const pendingXp = fishingStateXp(after);
            if (after.dialog?.isOpen || after.modalOpen) {
                active = undefined;
                const dialogTick = d.tick();
                if (d.closeDialog) {
                    await d.closeDialog();
                    await d.wait(
                        () => {
                            const now = state();
                            return !now.dialog?.isOpen && !now.modalOpen;
                        },
                        Math.min(2, Math.max(1, o.cap - (d.tick() - start))),
                    );
                }
                if (d.tick() === dialogTick) await d.step();
            } else if (o.method !== 'karambwan') {
                await d.step();
            }
            if (o.method !== 'bigNet' && o.method !== 'karambwan') {
                const next = state();
                const received = fishCount(next, o.method) - pendingCatch;
                const used = profile.bait ? pendingBait - stateItemCount(next, profile.bait) : 0;
                const gained = fishingStateXp(next) - pendingXp;
                if (
                    received < 0 ||
                    received > (o.method === 'karambwanji' ? 2 : 1) ||
                    (profile.bait && used !== received) ||
                    (received === 0 && gained !== 0) ||
                    (received > 0 && gained <= 0) ||
                    (o.method === 'lava' && gained !== received * 60 * xpRate)
                ) {
                    throw Error('fishing step catch/bait/XP does not reconcile');
                }
                baitUsed += used;
                last += received;
                if (received) progress = d.tick();
            }
        }
    }
    const final = state();
    if (last - base < o.amount || fishingStateXp(final) <= initialXp) throw Error('fishing target unobserved');
    return {
        caught: last - base,
        baitUsed,
        attempts,
        ticks: d.tick() - start,
        ...(o.method === 'bigNet' ? { byproducts: netByproducts, rawXp: netRawXp, publicXpDelta: fishingStateXp(final) - initialXp } : {}),
    };
}

const MEMBERS_FISH_METHODS = new Set<FishMethod>(['bigNet', 'karambwanji', 'karambwan', 'lava']);
const CATHERBY_SHOP_TOOLS = new Set<number>([301, 303, 305, 307, 311, 313]);

export function fishingMethodRequirements(method: FishMethod) {
    const profile = FISH_PROFILES[method];
    return {
        method,
        level: profile.level,
        toolId: profile.tool,
        baitId: profile.bait,
        members: MEMBERS_FISH_METHODS.has(method),
        shop: CATHERBY_SHOP_TOOLS.has(profile.tool) ? ('fishingshop2' as const) : profile.tool === 309 ? ('fishingshop' as const) : null,
    };
}

export function bestFishingMethod(
    fishingLevel: number,
    stock: readonly { id: number; count: number }[],
    options: { members?: boolean; methods?: readonly FishMethod[]; requireTool?: boolean } = {},
) {
    const allowMembers = options.members !== false;
    const requireTool = options.requireTool !== false;
    const totals = new Map<number, number>();
    for (const row of stock) totals.set(row.id, (totals.get(row.id) ?? 0) + row.count);
    const has = (id: number) => (totals.get(id) ?? 0) > 0;
    const candidates = (options.methods ?? (Object.keys(FISH_PROFILES) as FishMethod[]))
        .map(fishingMethodRequirements)
        .filter(req => fishingLevel >= req.level && (allowMembers || !req.members))
        .sort((a, b) => b.level - a.level);

    for (const req of candidates) {
        const hasTool = has(req.toolId) || (req.method === 'karambwan' && has(3159));
        const hasBait = req.baitId === 0 || has(req.baitId) || (req.method === 'karambwan' && has(3159));
        if (!requireTool || (hasTool && hasBait)) {
            return { ...req, hasTool, hasBait };
        }
    }
    return null;
}

// ---------------------------------------------------------------------------
// 2. Catherby Sharks, Lobsters & Swordfish/Tuna (`fishing:cage`, `fishing:harpoon`, `fishing:shark`)
// ---------------------------------------------------------------------------
export function sharkSpot(n: { id: number; name: string; optionsWithIndex: readonly { text: string; opIndex: number }[] }) {
    return (
        n.id === 322 &&
        /^fishing spot$/i.test(n.name) &&
        n.optionsWithIndex.some(o => o.opIndex === 1 && /^net$/i.test(o.text)) &&
        n.optionsWithIndex.some(o => o.opIndex === 3 && /^harpoon$/i.test(o.text))
    );
}

export function sharkFishingTrace(
    s: Session,
    emit: (row: unknown) => void = row => console.log('SHARK_FISH_TRACE ' + JSON.stringify(row)),
) {
    const key = (m: { observationId?: number; tick: number; type: number; text: string }) =>
        JSON.stringify([m.observationId ?? null, m.tick, m.type, m.text]);
    const seen = new Set<string>();
    const remember = (messages: { observationId?: number; tick: number; type: number; text: string }[]) => {
        for (const m of messages) if (m.type === 0) seen.add(key(m));
        while (seen.size > 500) seen.delete(seen.values().next().value!);
    };
    const npc = (n: NearbyNpc) => ({
        index: n.index,
        id: n.id,
        name: n.name,
        x: n.x,
        z: n.z,
        tileX: n.tileX ?? null,
        tileZ: n.tileZ ?? null,
        distance: n.distance,
        reachable: n.reachable ?? null,
        options: n.optionsWithIndex.map(o => ({ ...o })),
    });
    let selected: ReturnType<typeof npc> | undefined;
    let failed = false;
    const traceFailed = (error: unknown) => {
        if (failed) return;
        failed = true;
        try {
            console.warn('SHARK_FISH_TRACE_ERROR ' + String(error));
        } catch {}
    };
    try {
        remember(s.sdk.getState()?.gameMessages ?? []);
    } catch (error) {
        traceFailed(error);
    }
    const record = (event: string, detail?: unknown) => {
        if (failed) return;
        try {
            const st = s.sdk.getState();
            const p = st?.player;
            const messages = (st?.gameMessages ?? [])
                .filter(m => !seen.has(key(m)) && m.type === 0)
                .map(m => ({ tick: m.tick, observationId: m.observationId ?? null, text: m.text }));
            remember(st?.gameMessages ?? []);
            const fishing = s.sdk.getSkill('Fishing');
            emit({
                event,
                at: Date.now(),
                tick: s.tick(),
                stateTick: st?.tick ?? null,
                revision: st?.revision ?? null,
                stateAgeMs: s.sdk.getStateAge?.() ?? null,
                account: s.name,
                player: p ? { name: p.name, x: p.worldX, z: p.worldZ, level: p.level, hp: p.hp, animId: p.animId, spotanimId: p.spotanimId } : null,
                selected: selected ?? null,
                currentSelected: st?.nearbyNpcs.find(n => n.index === selected?.index)
                    ? npc(st.nearbyNpcs.find(n => n.index === selected?.index)!)
                    : null,
                candidates: (st?.nearbyNpcs ?? []).filter(sharkSpot).map(npc),
                rawSharks: countById(s.sdk.getInventory(), 383),
                slots: s.sdk.getInventory().length,
                harpoons: countById(s.sdk.getInventory(), 311),
                fishing: fishing ? { level: fishing.level, baseLevel: fishing.baseLevel, xp: fishing.experience } : null,
                opFeedback: st?.opFeedback ? { ...st.opFeedback } : null,
                dialog: st?.dialog ? { isOpen: st.dialog.isOpen } : null,
                actionSettlement: 'unknown',
                messages,
                detail: detail ?? null,
            });
        } catch (error) {
            traceFailed(error);
        }
    };
    return {
        record,
        select(n: NearbyNpc) {
            if (!failed) {
                try {
                    selected = npc(n);
                } catch (error) {
                    traceFailed(error);
                }
            }
        },
    };
}

const SHARK_START = /^You start Harpooning fish\.$/;
const messageKey = (m: { observationId?: number; tick: number; type: number; text: string }) =>
    JSON.stringify([m.observationId ?? null, m.tick, m.type, m.text]);

export const SHARK_HARPOON_ANIM = 618;
export const SHARK_IDLE_TICKS = 7;
export const SHARK_START_REFUSALS = 3;
export const SHARK_PROGRESS_TICKS = 420;

export async function catchSharks(
    s: Session,
    amount: number,
    stop: () => boolean,
    progressTicks = SHARK_PROGRESS_TICKS,
    options: { knife?: boolean } = {},
) {
    const count = () => countById(s.sdk.getInventory(), 383);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 27) throw Error('invalid shark batch');
    if ((s.sdk.getSkill('Fishing')?.level ?? 0) < 76) throw Error('sharks require Fishing76');
    if (!s.sdk.getInventory().some(i => i.id === 311)) throw Error('sharks require harpoon');
    const before = count();
    let last = before;
    let progress = s.tick();
    let active: { index: number; x: number; z: number; at: number } | undefined;
    let refusals = 0;
    const same = (n: NearbyNpc, a: { index: number; x: number; z: number }) => n.index === a.index && n.x === a.x && n.z === a.z && sharkSpot(n);
    const make1 = componentId('skill_multi3:make1_a');
    const trace = sharkFishingTrace(s);
    let missingSince: number | undefined;
    trace.record('begin', { amount, before, progressTicks, idleTicks: SHARK_IDLE_TICKS });
    let still = 0;
    const offStill = s.onTick(() => {
        still = s.sdk.getState()?.player?.animId === SHARK_HARPOON_ANIM ? 0 : still + 1;
    });
    const off = s.onTick(() => trace.record('tick'));
    try {
        while (count() - before < amount) {
            if (stop()) throw Error('shark fishing budget/health stop');
            if (s.sdk.getInventory().length >= 28) throw Error('shark fishing full pack');
            if (s.tick() - progress >= progressTicks) throw Error('shark fishing no progress');
            const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
            // Catherby spots move between x=2836 and 2860. From either end
            // all three shark spots can move out of the visible area together.
            if (!npcs.some(sharkSpot)) {
                const p = s.sdk.getState()?.player;
                if (p && p.level === 0 && p.worldX >= 2834 && p.worldX <= 2862 && p.worldZ >= 3423 && p.worldZ <= 3435) {
                    if (missingSince === undefined) {
                        missingSince = s.tick();
                        if (s.direct && (p.worldX !== 2848 || p.worldZ !== 3431)) {
                            await s.direct({ type: 'walkTo', x: 2848, z: 3431, running: true, reason: 'SDK' });
                        }
                    }
                    if (s.tick() - missingSince >= 12) throw Error('shark fishing no progress: no spots visible from Catherby beach');
                }
                active = undefined;
                await waitTicks(s, 1);
                continue;
            }
            missingSince = undefined;
            const until = (end: number) => Math.max(1, Math.min(end, progress + progressTicks) - s.tick());
            // memberfish.rs2:30-43 @attempt_fish_shark checks `else if (%action_delay = map_clock)` like rarefish.rs2,
            // so delayed 3t knife reset cuts 6t shark rolls to 3t (2.0x catch rate) when knife + normal logs are held.
            const cut = options.knife !== false && typeof s.direct === 'function' ? knifeCut(s.sdk.getInventory(), make1) : undefined;
            if (cut) {
                const sameActive = active && npcs.find(n => same(n, active!));
                const reachableSpots = npcs.filter(n => sharkSpot(n) && n.reachable !== false);
                const spot = sameActive ?? (reachableSpots.length ? reachableSpots : npcs.filter(sharkSpot)).sort((a, b) => a.distance - b.distance)[0];
                if (!spot) {
                    active = undefined;
                    await waitTicks(s, 1);
                    continue;
                }
                const p = s.sdk.getState()?.player;
                const adjacent = !!p && Math.abs(p.worldX - spot.x) + Math.abs(p.worldZ - spot.z) === 1;
                let approach: { x: number; z: number } | undefined;
                if (!adjacent) {
                    const candidate = pickFishingApproachTile(s, spot);
                    if (candidate && canCutApproachSpot(candidate.steps, candidate.runOn, 28 - s.sdk.getInventory().length, 1)) {
                        approach = { x: candidate.x, z: candidate.z };
                    } else {
                        active = undefined;
                        if (candidate) {
                            await s.direct({ type: 'walkTo', x: candidate.x, z: candidate.z, running: true, reason: 'SDK' });
                        } else {
                            await s.sdk.sendInteractNpc(spot.index, 3);
                        }
                        await waitUntil(
                            s,
                            st => {
                                if (stop() || count() > last) return true;
                                const cur = st?.player;
                                if (cur && Math.abs(cur.worldX - spot.x) + Math.abs(cur.worldZ - spot.z) === 1) return true;
                                return !(st?.nearbyNpcs ?? []).some((n: NearbyNpc) => same(n, { index: spot.index, x: spot.x, z: spot.z }));
                            },
                            { timeoutTicks: until(s.tick() + Math.max(4, Math.min(20, Math.ceil(spot.distance) + 4))) },
                        );
                        if (count() > last) {
                            last = count();
                            progress = s.tick();
                        }
                        continue;
                    }
                }
                trace.select(spot);
                trace.record('dispatch', { option: 3, knife: true, last, progress });
                const closeAct: FishAction = { type: 'closeModal' };
                const clickAct: FishAction = { type: 'interactNpc', npcIndex: spot.index, optionIndex: 3 };
                await Promise.all(
                    buildDelayedKnifeTickActions(cut, { approach, dialogOpen: !!s.sdk.getState()?.dialog?.isOpen }).map(a =>
                        s.direct({ ...a, reason: 'SDK' }),
                    ),
                );
                await waitTicks(s, 1);
                if (stop()) throw Error('shark fishing budget/health stop');
                if (count() > last) {
                    last = count();
                    progress = s.tick();
                    if (count() - before >= amount || s.sdk.getInventory().length >= 28) continue;
                }
                await s.direct({ ...closeAct, reason: 'SDK' });
                await waitTicks(s, 1);
                if (stop()) throw Error('shark fishing budget/health stop');
                const stLater = s.sdk.getState();
                const curP = stLater?.player;
                const nowAdj = !!curP && Math.abs(curP.worldX - spot.x) + Math.abs(curP.worldZ - spot.z) === 1;
                if (nowAdj && (stLater?.nearbyNpcs ?? []).some((n: NearbyNpc) => same(n, { index: spot.index, x: spot.x, z: spot.z }))) {
                    const finalActs = stLater?.dialog?.isOpen ? [closeAct, clickAct] : [clickAct];
                    await Promise.all(finalActs.map(a => s.direct({ ...a, reason: 'SDK' })));
                    active = { index: spot.index, x: spot.x, z: spot.z, at: s.tick() };
                    still = 0;
                    refusals = 0;
                } else {
                    active = undefined;
                }
                await waitTicks(s, 1);
                if (count() > last) {
                    last = count();
                    progress = s.tick();
                }
                continue;
            }
            if (s.sdk.getState()?.dialog?.isOpen) {
                await s.sdk.sendCloseModal?.();
                active = undefined;
                if (s.sdk.getState()?.dialog?.isOpen) {
                    await waitUntil(s, st => stop() || !st?.dialog?.isOpen, { timeoutTicks: 2 });
                    if (s.sdk.getState()?.dialog?.isOpen) continue;
                }
            }
            if (active) {
                const a = active;
                if (!npcs.some(n => same(n, a))) {
                    trace.record('spot-lost', a);
                    active = undefined;
                    continue;
                }
                await waitUntil(
                    s,
                    st =>
                        stop() ||
                        count() > last ||
                        still >= SHARK_IDLE_TICKS ||
                        !!st.dialog?.isOpen ||
                        !st.nearbyNpcs.some((n: NearbyNpc) => same(n, a)),
                    {
                        timeoutTicks: until(progress + progressTicks),
                    },
                );
                if (count() > last) {
                    last = count();
                    progress = s.tick();
                    a.at = s.tick();
                } else if (s.sdk.getState()?.dialog?.isOpen) {
                    await s.sdk.sendCloseModal?.();
                    active = undefined;
                    if (s.sdk.getState()?.dialog?.isOpen) {
                        await waitUntil(s, st => stop() || !st?.dialog?.isOpen, { timeoutTicks: 2 });
                    }
                } else if (still >= SHARK_IDLE_TICKS) {
                    trace.record('action-ended', { ...a, still });
                    active = undefined;
                }
                continue;
            }
            const reachableSpots = npcs.filter(n => sharkSpot(n) && n.reachable !== false);
            const spot = (reachableSpots.length ? reachableSpots : npcs.filter(sharkSpot)).sort((a, b) => a.distance - b.distance)[0];
            if (!spot) {
                await waitTicks(s, 1);
                continue;
            }
            const x = spot.x;
            const z = spot.z;
            const seen = new Set((s.sdk.getState()?.gameMessages ?? []).map(messageKey));
            const started = () => (s.sdk.getState()?.gameMessages ?? []).some(m => m.type === 0 && SHARK_START.test(m.text) && !seen.has(messageKey(m)));
            trace.select(spot);
            trace.record('dispatch', { option: 3, last, progress, refusals });
            const reply = await s.sdk.sendInteractNpc(spot.index, 3);
            trace.record('dispatch-reply', reply);
            await waitUntil(s, st => stop() || started() || !st.nearbyNpcs.some((n: NearbyNpc) => same(n, { index: spot.index, x, z })), {
                timeoutTicks: until(s.tick() + 8 + Math.min(20, Math.ceil(spot.distance))),
            });
            const moved = !(s.sdk.getState()?.nearbyNpcs ?? []).some(n => same(n, { index: spot.index, x, z }));
            if (count() > last) {
                last = count();
                progress = s.tick();
                refusals = 0;
            }
            if (started() && !moved) {
                active = { index: spot.index, x, z, at: s.tick() };
                still = 0;
                refusals = 0;
                trace.record('started', active);
            } else if (!moved && !stop() && ++refusals >= SHARK_START_REFUSALS) {
                throw Error('shark fishing dispatch refused');
            } else {
                trace.record('unstarted', { moved, refusals });
            }
        }
        trace.record('complete', { caught: count() - before });
        return { caught: count() - before };
    } catch (error) {
        trace.record('failure', { cause: String(error), caught: count() - before, last, progress, progressTicks });
        throw error;
    } finally {
        off();
        offStill();
    }
}

const CATHERBY_BANK = { x: 2811, z: 3441 };
const CATHERBY_BOOTH = { x: 2811, z: 3442 };
const BEACH_SPOT = { x: 2838, z: 3432 };

function findBankBooth(s: Session, preferred?: { x: number; z: number }, maxDist = 12) {
    const locs = s.sdk.getState()?.nearbyLocs ?? [];
    const booths = locs
        .map(loc => ({
            loc,
            op:
                loc.optionsWithIndex?.find(o => /use.quickly/i.test(o.text)) ??
                loc.optionsWithIndex?.find(o => /^bank$/i.test(o.text)),
        }))
        .filter(
            x =>
                x.op !== undefined &&
                /bank (booth|chest)/i.test(x.loc.name) &&
                x.loc.level === 0 &&
                x.loc.reachable !== false &&
                x.loc.distance <= maxDist,
        );
    if (!booths.length) return undefined;
    if (preferred) {
        const exact = booths.find(x => x.loc.x === preferred.x && x.loc.z === preferred.z);
        if (exact) return exact;
    }
    return booths.sort((a, b) => a.loc.distance - b.loc.distance)[0];
}

import { executeShopToolPurchase, sessionToolHooks } from './tools';
import { countById, countWhere, sumCounts } from '../../../core/src/inventory-count';

export async function ensureCatherbyFishingTool(
    s: Session,
    options: {
        toolId: number;
        maxCost?: number;
        coinReserve?: number;
        bankSpot?: { x: number; z: number; level?: number };
        walkTo: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
        openBank: () => Promise<unknown>;
        stop: () => boolean;
    },
): Promise<{ ok: boolean; bought: boolean; coinsSpent: number; reason?: string }> {
    const heldTool = () => s.sdk.getInventory().some(i => i.id === options.toolId);
    if (heldTool()) return { ok: true, bought: false, coinsSpent: 0 };

    await options.openBank();
    if (!(await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 })) || options.stop()) {
        return { ok: false, bought: false, coinsSpent: 0, reason: 'bank unavailable' };
    }
    const bankItem = s.sdk.getState()?.bank?.items.find(i => i.id === options.toolId && i.count > 0);
    if (bankItem) {
        await withdrawFast(s, bankItem, 1, { asNote: false });
        if ((await waitUntil(s, () => options.stop() || heldTool(), { timeoutTicks: 8 })) && heldTool()) {
            return { ok: true, bought: false, coinsSpent: 0 };
        }
    }

    const maxCost = options.maxCost ?? 50;
    const reserve = options.coinReserve ?? 0;
    const bankSpot = options.bankSpot ?? CATHERBY_BANK;
    const hooks = sessionToolHooks(s, {
        openBank: options.openBank,
        walkTo: options.walkTo,
        waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
        stop: options.stop,
    });
    const res = await executeShopToolPurchase(hooks, {
        targetId: options.toolId,
        shop: 'fishingshop2',
        maxBudget: maxCost + reserve,
        coinReserve: reserve,
        returnBankSpot: bankSpot,
    });
    if (!res.bought) {
        return { ok: false, bought: false, coinsSpent: 0, reason: res.reason };
    }
    await options.openBank();
    if ((await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 })) && !options.stop()) {
        const spareCoins = s.sdk.getInventory().find(i => i.id === 995);
        if (spareCoins) await depositObserved(s, spareCoins);
    }
    return { ok: heldTool(), bought: true, coinsSpent: res.coinsSpent };
}

export function catherbyFishLevelCheck(
    method: string,
    level: number,
): { ok: true } | { ok: false; required: number; detail: string } {
    const norm = method.toLowerCase() === 'cage' ? 'cage' : 'harpoon';
    const required = FISH_PROFILES[norm].level;
    if (level < required) {
        return { ok: false, required, detail: `Catherby ${norm} requires Fishing ${required} (got ${level})` };
    }
    return { ok: true };
}

export async function runCatherbyGatherFish(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const method = (cfg.method === 'harpoon' ? 'harpoon' : 'cage').toLowerCase();
    const offset = /^(cage|harpoon)$/i.test(cfg.args[0] ?? '') ? 1 : 0;
    const cap = cfg.target?.capTicks ?? Number(cfg.args[offset] ?? resolveSetting(cfg, 'CAP') ?? 15000);
    const bankAt = Number(cfg.args[offset + 1] ?? resolveSetting(cfg, 'BANK_AT') ?? 27);
    const isCage = method === 'cage';
    const requiredTool = isCage ? /lobster pot/i : /harpoon/i;
    const targetOp = isCage ? 'Cage' : 'Harpoon';

    await waitUntil(s, st => (st?.inGame ?? false) && st?.player !== null && packObserved(s.client, st?.inventory?.length ?? 0), { timeoutTicks: 10 });
    if (typeof s.sdk?.getSkill === 'function' && (s.sdk.getSkill('Fishing')?.baseLevel ?? 0) < 1) {
        await waitUntil(s, () => (s.sdk.getSkill('Fishing')?.baseLevel ?? 0) >= 1, { timeoutTicks: 10 });
    }
    const fishingLevel = typeof s.sdk?.getSkill === 'function' ? s.sdk.getSkill('Fishing')?.baseLevel : undefined;
    if (fishingLevel !== undefined && fishingLevel > 0) {
        const levelCheck = catherbyFishLevelCheck(method, fishingLevel);
        if (!levelCheck.ok) {
            throw Error(levelCheck.detail);
        }
    }

    const pos = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const countFish = () => countWhere(inv(), i => /raw (lobster|swordfish|tuna)/i.test(i.name));
    const freeSpace = () => 28 - inv().length;
    const t0 = s.tick();
    const used = () => s.tick() - t0;
    const over = () => stop() || used() >= cap;

    let caughtTotal = 0;
    let bankTrips = 0;
    let walkTicks = 0;

    let cachedWalker: ReturnType<typeof sessionWalker> | undefined;
    const walk = async (x: number, z: number, tol = 2): Promise<boolean> => {
        const a = s.tick();
        const p0 = pos();
        if (p0 && (p0.level !== 0 || Math.max(Math.abs(p0.worldX - x), Math.abs(p0.worldZ - z)) > 40)) {
            const routed = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { legTimeoutTicks: 120 });
            walkTicks += s.tick() - a;
            if (!routed.ok) {
                const detail = routed.detail ?? 'unreachable';
                console.log(`WALK fail ${detail} ticks=${routed.ticks}`);
                if (/walk danger|no route|no path/i.test(detail)) throw Error(`gather-fish travel failed: ${detail}`);
                return false;
            }
            const p = pos();
            return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol + 2;
        }
        const walker = await (cachedWalker ??= sessionWalker(s));
        for (let i = 0; i < 3 && !over(); i++) {
            const p = pos();
            if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
            const r = await walkPath(walker, [{ x, z, tol }], { stop: over });
            if (!r.ok) {
                console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                if (/walk danger|no path/i.test(r.detail ?? '')) throw Error(`gather-fish walk refused: ${r.detail}`);
                await waitTicks(s, 1);
            }
        }
        walkTicks += s.tick() - a;
        const p = pos();
        return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };

    let consecutiveBankFails = 0;
    const knifeEnabled = resolveSetting(cfg, 'FISH_KNIFE') !== '0';
    const bank = async () => {
        const reached = await walk(CATHERBY_BANK.x, CATHERBY_BANK.z, 2);
        if (!reached) {
            if (++consecutiveBankFails >= 2) throw Error(`gather-fish bank unreachable from ${pos()?.worldX},${pos()?.worldZ}`);
            return;
        }
        if (!s.sdk.getState()?.bank?.isOpen && typeof s.sdk.sendInteractLoc === 'function') {
            const cur = pos();
            const nearBank = !!cur && cur.level === 0 && Math.max(Math.abs(cur.worldX - CATHERBY_BANK.x), Math.abs(cur.worldZ - CATHERBY_BANK.z)) <= 6;
            if (nearBank) {
                const booth = findBankBooth(s, CATHERBY_BOOTH, 6);
                if (booth?.op) {
                    const reply = await s.sdk.sendInteractLoc(booth.loc.x, booth.loc.z, booth.loc.id, booth.op.opIndex);
                    if (reply.success) {
                        await waitUntil(s, () => over() || !!s.sdk.getState()?.bank?.isOpen || !!s.sdk.getState()?.dialog?.isOpen, { timeoutTicks: 6 });
                    }
                }
            }
        }
        if (!s.sdk.getState()?.bank?.isOpen) {
            const b = await openBankFast(s, { targetBank: CATHERBY_BANK, boundsRadius: 6, timeoutTicks: 12, stop: over });
            if (!b.ok) {
                console.log(`WARN openBank failed: ${b.message}`);
                if (++consecutiveBankFails >= 3) throw Error(`gather-fish openBank failed: ${b.message}`);
                await waitTicks(s, 1);
                return;
            }
        }
        consecutiveBankFails = 0;
        const currentFish = countFish();
        if (currentFish > 0) {
            await depositAllFast(s, [/raw (lobster|swordfish|tuna)/i]);
            if (countFish() >= currentFish) await waitUntil(s, () => over() || countFish() < currentFish, { timeoutTicks: 3 });
        }
        // Deposit non-target leftovers (e.g., raw karambwanji from a prior task) when the pack is still full.
        if (freeSpace() === 0) {
            let keptTool = false;
            const keepLogSlot = knifeEnabled ? protectedLogSlot(inv(), true) : undefined;
            const depositedNames = new Set<string>();
            const depositItems: { id: number; name: string }[] = [];
            for (const item of inv()) {
                if (!keptTool && requiredTool.test(item.name)) {
                    keptTool = true;
                    continue;
                }
                if (knifeEnabled && (item.id === KNIFE || (keepLogSlot !== undefined && item.slot === keepLogSlot))) continue;
                if (depositedNames.has(item.name)) continue;
                depositedNames.add(item.name);
                depositItems.push({ id: item.id, name: item.name });
            }
            if (depositItems.length > 0) await depositAllFast(s, depositItems.map(i => i.id));
            if (freeSpace() === 0) await waitUntil(s, () => over() || freeSpace() > 0, { timeoutTicks: 3 });
            if (freeSpace() === 0) throw Error('gather-fish pack full after bank deposit');
        }
        if (!inv().some(i => requiredTool.test(i.name))) {
            const toolId = isCage ? 301 : 311;
            const toolName = isCage ? 'Lobster pot' : 'Harpoon';
            const ensured = await ensureCatherbyFishingTool(s, {
                toolId,
                maxCost: 50,
                bankSpot: CATHERBY_BANK,
                walkTo: async spot => walk(spot.x, spot.z, 2),
                openBank: () => openBankFast(s, { targetBank: CATHERBY_BANK, boundsRadius: 6, timeoutTicks: 12, stop: over }),
                stop: over,
            });
            if (!ensured.ok || !inv().some(i => requiredTool.test(i.name))) {
                throw Error(`no ${toolName} in the pack, bank, or Harry's shop (${ensured.reason ?? 'unavailable'})`);
            }
        }
        if (knifeEnabled && typeof s.direct === 'function' && freeSpace() > 2 && !hasKnifeAndLogs(inv())) {
            const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            const needKnife = !inv().some(i => i.id === KNIFE) && bankItems.some(i => i.id === KNIFE && i.count > 0);
            const needLog = (inv().some(i => i.id === KNIFE) || needKnife) && !inv().some(i => i.id === NORMAL_LOGS) && bankItems.some(i => i.id === NORMAL_LOGS && i.count > 0);
            const reqs = [
                ...(needKnife ? [{ id: KNIFE, amount: 1 }] : []),
                ...(needLog ? [{ id: NORMAL_LOGS, amount: 1 }] : []),
            ];
            if (reqs.length > 0 && freeSpace() > reqs.length + 1) {
                if (!s.sdk.getState()?.bank?.isOpen) {
                    await openBankFast(s, { targetBank: CATHERBY_BANK, boundsRadius: 6, timeoutTicks: 5, stop: over });
                }
                if (s.sdk.getState()?.bank?.isOpen) await withdrawManyFast(s, reqs, { timeoutTicks: 5, asNote: false });
            }
        }
        // Count only the fish that left the pack; a refused deposit keeps them in countFish().
        caughtTotal += Math.max(0, currentFish - countFish());
        if (typeof s.direct === 'function') {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitUntil(s, () => over() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 2 });
        }
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeInterface();
        bankTrips++;
        console.log(`MILESTONE bank t=${used()} caughtTotal=${caughtTotal} bankTrips=${bankTrips}`);
    };

    console.log(`START gather-fish ${s.name} method=${method} at=${pos()?.worldX},${pos()?.worldZ}`);
    let activeSpot: { index: number; x: number; z: number } | undefined;
    while (!over()) {
        if (countFish() >= bankAt || freeSpace() === 0 || !inv().some(i => requiredTool.test(i.name))) {
            activeSpot = undefined;
            await bank();
            continue;
        }
        const p = pos();
        if (!p || Math.max(Math.abs(p.worldX - BEACH_SPOT.x), Math.abs(p.worldZ - BEACH_SPOT.z)) > 12) {
            activeSpot = undefined;
            await walk(BEACH_SPOT.x, BEACH_SPOT.z, 3);
            continue;
        }
        const stNow = s.sdk.getState();
        if (stNow?.dialog?.isOpen) {
            await s.sdk.sendCloseModal?.();
            activeSpot = undefined;
            if (s.sdk.getState()?.dialog?.isOpen) {
                await waitUntil(s, st => over() || !st?.dialog?.isOpen, { timeoutTicks: 2 });
                if (s.sdk.getState()?.dialog?.isOpen) continue;
            }
        }
        const npcs = stNow?.nearbyNpcs ?? [];
        const sameActive = activeSpot && npcs.find(n => n.index === activeSpot!.index && n.x === activeSpot!.x && n.z === activeSpot!.z && n.options.includes(targetOp));
        const spot = sameActive ?? npcs
            .filter(n => /fishing spot/i.test(n.name) && n.options.includes(targetOp) && n.reachable !== false)
            .sort((a, b) => a.distance - b.distance)[0]
            ?? npcs.find(n => /fishing spot/i.test(n.name) && n.options.includes(targetOp));
        if (!spot) {
            activeSpot = undefined;
            await waitTicks(s, 1);
            continue;
        }
        const invBefore = inv().length;
        const opt = spot.optionsWithIndex.find(o => new RegExp(`^${targetOp}$`, 'i').test(o.text));
        if (!opt) {
            activeSpot = undefined;
            await waitTicks(s, 1);
            continue;
        }
        const curInv = inv();
        const cut = knifeEnabled && typeof s.direct === 'function' ? knifeCut(curInv, componentId('skill_multi3:make1_a')) : undefined;
        if (cut) {
            const adjacent = Math.abs(p.worldX - spot.x) + Math.abs(p.worldZ - spot.z) === 1;
            let approach: { x: number; z: number } | undefined;
            if (!adjacent) {
                const candidate = pickFishingApproachTile(s, spot);
                if (candidate && canCutApproachSpot(candidate.steps, candidate.runOn, freeSpace(), 1)) {
                    approach = { x: candidate.x, z: candidate.z };
                } else {
                    activeSpot = undefined;
                    await s.sdk.sendInteractNpc(spot.index, opt.opIndex);
                    await waitUntil(
                        s,
                        st => {
                            if (over()) return true;
                            const cur = st?.player;
                            if (cur && Math.abs(cur.worldX - spot.x) + Math.abs(cur.worldZ - spot.z) === 1) return true;
                            return !(st?.nearbyNpcs ?? []).some((n: NearbyNpc) => n.index === spot.index && n.x === spot.x && n.z === spot.z);
                        },
                        { timeoutTicks: 10 },
                    );
                    continue;
                }
            }
            const closeAct: FishAction = { type: 'closeModal' };
            const clickAct: FishAction = { type: 'interactNpc', npcIndex: spot.index, optionIndex: opt.opIndex };
            await Promise.all(
                buildDelayedKnifeTickActions(cut, { approach, dialogOpen: !!stNow?.dialog?.isOpen }).map(a => s.direct({ ...a, reason: 'SDK' })),
            );
            await waitTicks(s, 1);
            if (!over()) {
                await s.direct({ ...closeAct, reason: 'SDK' });
                await waitTicks(s, 1);
            }
            if (!over()) {
                const stLater = s.sdk.getState();
                const curP = stLater?.player;
                const nowAdj = !!curP && Math.abs(curP.worldX - spot.x) + Math.abs(curP.worldZ - spot.z) === 1;
                if (nowAdj && (stLater?.nearbyNpcs ?? []).some((n: NearbyNpc) => n.index === spot.index && n.x === spot.x && n.z === spot.z)) {
                    const finalActs = stLater?.dialog?.isOpen ? [closeAct, clickAct] : [clickAct];
                    await Promise.all(finalActs.map(a => s.direct({ ...a, reason: 'SDK' })));
                    activeSpot = { index: spot.index, x: spot.x, z: spot.z };
                } else {
                    activeSpot = undefined;
                }
                await waitTicks(s, 1);
            }
            continue;
        }
        if (!sameActive) {
            await s.sdk.sendInteractNpc(spot.index, opt.opIndex);
            activeSpot = { index: spot.index, x: spot.x, z: spot.z };
        }
        let idleStreak = 0;
        await waitUntil(
            s,
            st => {
                if (over() || inv().length > invBefore || freeSpace() === 0 || !!st.dialog?.isOpen) return true;
                if (!st.nearbyNpcs.some((n: NearbyNpc) => n.index === spot.index && n.x === spot.x && n.z === spot.z)) {
                    activeSpot = undefined;
                    return true;
                }
                const anim = st.player?.animId ?? -1;
                if (anim !== -1) idleStreak = 0;
                else if (++idleStreak >= (spot.distance <= 1 ? 7 : 9)) {
                    activeSpot = undefined;
                    return true;
                }
                return false;
            },
            { timeoutTicks: 40 },
        );
    }

    const total = caughtTotal + countFish();
    const perK = ((total * 1000) / Math.max(1, used())).toFixed(2);
    const line = `ticks=${used()} totalCaught=${total} banked=${caughtTotal} held=${countFish()} bankTrips=${bankTrips} fishPer1kTicks=${perK}`;
    return {
        ok: total > 0,
        kind: total > 0 ? 'completed' : 'failed',
        detail: line,
        delta: { elapsedTicks: used() },
        recoverable: total <= 0,
        summary: { totalCaught: total, banked: caughtTotal, held: countFish(), bankTrips, walkTicks, ticks: used() },
        resultLine: line,
    };
}

// ---------------------------------------------------------------------------
// 3. Finite Cooked-Shark Order (`fishing:shark`)
// ---------------------------------------------------------------------------
type Row = { id: number; count: number };

export function sharkOrderConfig(args: readonly string[], env: Record<string, string | undefined>) {
    return {
        target: Number(args[0] ?? env.MAX_COOKED ?? env.SHARK_COUNT ?? 25),
        maxTicks: Number(args[1] ?? env.CAP ?? 9000),
        consumer: env.SHARK_CONSUMER ?? 'high-HP endgame combat staging',
        rawOnly: env.RAW_ONLY === '1' || env.SHARK_RAW_ONLY === '1',
    };
}

/** The shark order a run executes: cfg.target overrides the args and env values. */
export function effectiveSharkOrder(cfg: Pick<NormalizedGatherConfig, 'args' | 'env' | 'target'>) {
    const o = sharkOrderConfig(cfg.args, cfg.env);
    return { target: cfg.target?.count ?? o.target, maxTicks: cfg.target?.capTicks ?? o.maxTicks, consumer: o.consumer, rawOnly: o.rawOnly };
}

export function sharkOrderProblem(o: { target: number; maxTicks: number; consumer: string }): string | undefined {
    if (!Number.isSafeInteger(o.target) || o.target < 1 || o.target > 100 || !Number.isSafeInteger(o.maxTicks) || o.maxTicks < 1 || !o.consumer.trim()) {
        return 'invalid finite shark order/consumer';
    }
    return undefined;
}

export function sharkSummary(r: { banked: number; caught: number; cooked: number; burnt: number; coinsSpent: number; ticks: number }) {
    return `newBankedSharks=${r.banked} caught=${r.caught} cooked=${r.cooked} burnt=${r.burnt} coinsSpent=${r.coinsSpent} ticks=${r.ticks} detail=${JSON.stringify(r)}`;
}

export const SHARK_ORDER_DIR = resolve(ROOT, '.practice/shark-orders');

export function claimSharkOrder(
    dir: string,
    account: string,
    key: string,
    order: { target: number; maxTicks: number; consumer: string },
    now = Date.now(),
) {
    return claimOrderJournal(dir, account, key, order, now, 'shark order');
}

export function settleSharkOrder(
    path: string,
    r: { ok: boolean; banked: number; caught: number; cooked: number; burnt: number; failure: string },
    now = Date.now(),
) {
    settleOrderJournal(path, r, ({ banked, caught, cooked, burnt, failure }) => ({ banked, caught, cooked, burnt, failure }), now, 'shark order');
}

export const SHARK_BANK = { x: 2811, z: 3441 };
export const WEST_BANK = { x: 2619, z: 3332 };
const d8 = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
export const sharkCorridor = (p: PathTile) => p.x >= 2600 && p.x <= 2865 && p.z >= 3320 && p.z <= 3460;

export function sharkRoutePlan(level: number, from: PathTile, to: PathPoint, path: PathTile[]) {
    const end = path.at(-1) ?? from;
    if (level !== 0 || !sharkCorridor(from) || !path.every(sharkCorridor) || d8(end, to) > (to.tol ?? 2)) {
        throw Error('unsafe/incomplete shark route');
    }
    return path;
}

export function guardSharkRoute(deps: PathDeps, stop: () => boolean): PathDeps {
    const send = deps.walk.bind(deps);
    const plan = deps.plan.bind(deps);
    deps.plan = (level, from, to) => sharkRoutePlan(level, from, to, plan(level, from, to));
    deps.walk = (x, z) => {
        if (stop() || !sharkCorridor({ x, z })) throw Error('shark route stopped');
        return send(x, z);
    };
    return deps;
}

export function sharkEntry(p: { worldX: number; worldZ: number; level: number } | null | undefined) {
    if (!p || p.level !== 0) return null;
    if (Math.max(Math.abs(p.worldX - WEST_BANK.x), Math.abs(p.worldZ - WEST_BANK.z)) <= 8) return 'west-bank';
    if (p.worldX >= 2800 && p.worldX <= 2865 && p.worldZ >= 3420 && p.worldZ <= 3450) return 'catherby';
    return null;
}

export function sharkAssets(rows: readonly Row[]) {
    const out: Record<number, number> = {};
    for (const i of rows) out[i.id] = (out[i.id] ?? 0) + i.count;
    return out;
}

export function sharkAssetCheck(
    before: Record<number, number>,
    after: Record<number, number>,
    r: { caught: number; cooked: number; burnt: number; coinsSpent: number; toolBought: number; consumed: Record<number, number> },
) {
    const delta: Record<number, number> = {
        383: r.caught - r.cooked - r.burnt,
        385: r.cooked,
        387: r.burnt,
        995: -r.coinsSpent,
        311: r.toolBought,
    };
    for (const [id, n] of Object.entries(r.consumed)) delta[Number(id)] = (delta[Number(id)] ?? 0) - n;
    return [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(delta)])].every(k => {
        const id = Number(k);
        return (after[id] ?? 0) - (before[id] ?? 0) === (delta[id] ?? 0);
    });
}

export function fishingToolPurchase(price: number, stock: number, cash: number, maxCost = 200, reserve = 1000) {
    return Number.isSafeInteger(price) && price > 0 && price <= maxCost && Number.isSafeInteger(stock) && stock > 0 && cash - price >= reserve;
}

export function harpoonPurchase(price: number, stock: number, cash: number, maxCost = 200, reserve = 1000) {
    return fishingToolPurchase(price, stock, cash, maxCost, reserve);
}

export const SHARK_TRAVEL_FOOD_IDS = [333, 329, 379, 373, 385] as const;

export type SharkOptions = {
    target: number;
    maxTicks: number;
    consumer: string;
    rawOnly?: boolean;
    knife?: boolean;
    stop?: () => boolean;
    recoveryTicks?: number;
    walker?: (s: Session) => Promise<PathDeps>;
    cookSharks?: GatherExternalDeps['cookSharks'];
};

export async function supplySharks(s: Session, o: SharkOptions) {
    const problem = sharkOrderProblem(o);
    if (problem) throw Error(problem);
    const start = s.tick();
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const held = (id: number) => countById(inv(), id);
    const fastDirect = hasDirectChannel(s) && typeof s.bankObservation === 'function';
    const knifeAllowed = o.knife !== false && process.env.FISH_KNIFE !== '0';
    const r = {
        ok: false,
        target: o.target,
        consumer: o.consumer,
        caught: 0,
        cooked: 0,
        burnt: 0,
        banked: 0,
        coinsSpent: 0,
        toolBought: 0,
        consumed: {} as Record<number, number>,
        hpStart: hp(),
        hpMin: hp(),
        died: false,
        damage: 0,
        ticks: 0,
        atBank: false,
        assets: false,
        recovery: 'not-needed',
        failure: '',
        unbanked: {} as Record<number, number>,
    };
    let initial: Record<number, number> | undefined;
    let first: any;
    let ended = false;
    let damageBase = hp();
    let lastHp = hp();
    let ready = false;
    let deadline = start + o.maxTicks;
    const safety = () => {
        const p = state()?.player;
        const h = hp();
        r.hpMin = Math.min(r.hpMin, h);
        r.damage += Math.max(0, lastHp - h);
        lastHp = h;
        r.died ||= (!!first && sessionDied(first, p)) || h <= 0;
        return ended || r.died || !p || p.level !== 0 || h < Math.max(20, damageBase - 12) || r.damage > 12;
    };
    const stop = () => safety() || s.tick() >= deadline || !!o.stop?.();
    void s.ended.then(() => {
        ended = true;
    });
    const off = s.onTick(() => {
        if (ready) safety();
    });
    const observe = () => s.bankObservation?.();
    const closeBankFast = async () => {
        if (!state()?.bank?.isOpen) return;
        if (hasDirectChannel(s)) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (await waitUntil(s, () => stop() || !state()?.bank?.isOpen, { timeoutTicks: 2 })) return;
        }
        if (state()?.bank?.isOpen && typeof s.bot?.closeInterface === 'function') {
            await s.bot.closeInterface();
        }
    };
    const tryDirectBoothOpen = async (maxDist: number): Promise<boolean> => {
        if (!fastDirect || typeof s.sdk.sendInteractLoc !== 'function') return false;
        const generation = observe()?.generation ?? -1;
        const pick = findBankBooth(s, CATHERBY_BOOTH, maxDist);
        if (!pick?.op) return false;
        await dismissDialogs(s, stop);
        const reply = await s.sdk.sendInteractLoc(pick.loc.x, pick.loc.z, pick.loc.id, pick.op.opIndex);
        if (!reply.success) return false;
        const opened = await waitUntil(
            s,
            () => stop() || (!!state()?.bank?.isOpen && !!observe() && observe()!.generation > generation),
            { timeoutTicks: Math.min(20, Math.max(8, Math.ceil(pick.loc.distance) * 2 + 6)) },
        );
        return opened && !!state()?.bank?.isOpen && !!observe() && observe()!.generation > generation;
    };
    const open = async () => {
        const generation = observe()?.generation ?? -1;
        if (!state()?.bank?.isOpen && (await tryDirectBoothOpen(10))) {
            return observe()!;
        }
        if (fastDirect && !state()?.bank?.isOpen) {
            await dismissDialogs(s, stop);
            const res = await ensureFreshBankOpen(s, { waitObservation: true, stop, timeoutTicks: 15 });
            if (res.ok && observe() && observe()!.generation > generation) return observe()!;
        }
        if (!(await openBankFast(s, { timeoutTicks: 15, stop })).success || !(await waitUntil(s, () => !!observe() && observe()!.generation > generation, { timeoutTicks: 15 }))) {
            throw Error('fresh shark bank unavailable');
        }
        return observe()!;
    };
    const assets = () => sharkAssets([...inv(), ...s.sdk.getEquipment(), ...(observe()?.items ?? [])]);
    const walk = async (points: { x: number; z: number; tol?: number }[]) => {
        if (stop()) throw Error('shark route budget/health stop');
        const deps = guardSharkRoute(await (o.walker ?? sessionWalker)(s), stop);
        const result = await walkPath(deps, points, { maxTicks: Math.max(1, Math.min(700, deadline - s.tick())), stop });
        const p = state()?.player;
        const end = points.at(-1)!;
        if (!result.ok || stop() || !p || Math.max(Math.abs(p.worldX - end.x), Math.abs(p.worldZ - end.z)) > (end.tol ?? 2)) {
            throw Error(`shark route failed ${result.detail}`);
        }
    };
    const withdraw = async (id: number, name: RegExp, amount: number) => {
        const b = observe();
        if (!b) throw Error('withdraw bank unknown');
        const bankBefore = countById(b.items, id);
        const packBefore = held(id);
        const gen = b.generation;
        if (bankBefore < amount) throw Error(`missing owned stock ${id}`);
        await withdrawFast(s, name, amount);
        if (
            !(await waitUntil(
                s,
                () =>
                    held(id) === packBefore + amount &&
                    (observe()?.generation ?? 0) > gen &&
                    countById(observe()!.items, id) === bankBefore - amount,
                { timeoutTicks: 12 },
            ))
        ) {
            throw Error(`withdraw mismatch ${id}`);
        }
    };
    const withdrawMany = async (reqs: readonly { id: number; name: RegExp; amount: number }[]) => {
        if (!reqs.length) return;
        if (!fastDirect) {
            for (const req of reqs) await withdraw(req.id, req.name, req.amount);
            return;
        }
        const b = observe();
        if (!b) throw Error('withdraw bank unknown');
        const gen = b.generation;
        const snap = reqs.map(req => {
            const bankBefore = countById(b.items, req.id);
            if (bankBefore < req.amount) throw Error(`missing owned stock ${req.id}`);
            return { ...req, bankBefore, packBefore: held(req.id) };
        });
        await withdrawItemsBatchFast(
            s,
            snap.map(req => ({ id: req.id, amount: req.amount, name: req.name, asNote: false })),
            { stop, timeoutTicks: 12 },
        );
        const reconciled = () =>
            (observe()?.generation ?? 0) > gen &&
            snap.every(
                req =>
                    held(req.id) === req.packBefore + req.amount &&
                    countById(observe()!.items, req.id) === req.bankBefore - req.amount,
            );
        if (!reconciled() && !(await waitUntil(s, () => stop() || reconciled(), { timeoutTicks: 12 }))) {
            const bad = snap.find(
                req =>
                    held(req.id) !== req.packBefore + req.amount ||
                    (countById(observe()?.items, req.id, { absent: -1 })) !== req.bankBefore - req.amount,
            );
            throw Error(`withdraw mismatch ${bad?.id ?? snap[0]!.id}`);
        }
    };
    const store = async (all = false, count = !all, extraIds: readonly number[] = []) => {
        const creditId = o.rawOnly ? 383 : 385;
        const allowedIds = new Set<number>([383, 385, 387, ...extraIds]);
        const targets = [...new Map(inv().filter(i => all || allowedIds.has(i.id)).map(i => [i.id, i])).values()];
        if (targets.length === 0) return;
        if (fastDirect) {
            const b = observe();
            if (b) {
                const gen = b.generation;
                const snap = targets.map(item => ({
                    item,
                    packBefore: held(item.id),
                    bankBefore: countById(b.items, item.id),
                }));
                const depRes = await depositItemsBatchFast(
                    s,
                    snap.map(x => ({ id: x.item.id, amount: -1, name: x.item.name })),
                    { stop, timeoutTicks: 10 },
                );
                const bankCountOf = (obs: ReturnType<typeof observe>, id: number) =>
                    obs ? countById(obs.items, id) : -1;
                const confirmedDelta = (x: (typeof snap)[number]) => {
                    const packDelta = x.packBefore - held(x.item.id);
                    if (packDelta <= 0) return 0;
                    const cur = observe();
                    if (!cur || cur.generation <= gen) return 0;
                    return bankCountOf(cur, x.item.id) - x.bankBefore === packDelta ? packDelta : 0;
                };
                const changedSettled = () => {
                    const changed = snap.filter(x => held(x.item.id) < x.packBefore);
                    if (changed.length === 0) return true;
                    const cur = observe();
                    return (
                        !!cur &&
                        cur.generation > gen &&
                        changed.every(x => bankCountOf(cur, x.item.id) - x.bankBefore === x.packBefore - held(x.item.id))
                    );
                };
                const allReconciled = () => snap.every(x => held(x.item.id) === 0 && confirmedDelta(x) === x.packBefore);
                if (depRes.ok) {
                    if (!allReconciled()) await waitUntil(s, () => stop() || allReconciled(), { timeoutTicks: 6 });
                } else if (snap.some(x => held(x.item.id) < x.packBefore) && !changedSettled()) {
                    await waitUntil(s, () => stop() || changedSettled(), { timeoutTicks: 6 });
                }
                if (count) {
                    const creditSnap = snap.find(x => x.item.id === creditId);
                    if (creditSnap) {
                        const packDelta = creditSnap.packBefore - held(creditId);
                        if (packDelta > 0) {
                            const credited = confirmedDelta(creditSnap);
                            if (credited !== packDelta) {
                                throw Error(`shark batch deposit reconciliation mismatch for item ${creditId}`);
                            }
                            r.banked += credited;
                        }
                    }
                }
                if (allReconciled()) return;
            }
        }
        for (const item of [...new Map(inv().map(i => [i.id, i])).values()]) {
            if (all || allowedIds.has(item.id)) {
                const n = await depositObserved(s, item);
                if (count && item.id === creditId) r.banked += n;
            }
        }
    };
    const maybeWithdrawKnifeKit = async (plannedNewSlots = 0) => {
        if (!fastDirect || !knifeAllowed || hasKnifeAndLogs(inv())) return;
        const b = observe();
        if (!b) return;
        const needKnife = !held(KNIFE);
        const needLogs = !held(NORMAL_LOGS);
        const reqSlots = (needKnife ? 1 : 0) + (needLogs ? 1 : 0);
        if (28 - inv().length - plannedNewSlots < reqSlots + 2) return;
        const hasKnifeStock = !needKnife || b.items.some(i => i.id === KNIFE && i.count > 0);
        const hasLogStock = !needLogs || b.items.some(i => i.id === NORMAL_LOGS && i.count > 0);
        if (!hasKnifeStock || !hasLogStock) return;
        const reqs: { id: number; name: RegExp; amount: number }[] = [
            ...(needKnife ? [{ id: KNIFE, name: /^knife$/i, amount: 1 }] : []),
            ...(needLogs ? [{ id: NORMAL_LOGS, name: /^logs$/i, amount: 1 }] : []),
        ];
        if (reqs.length > 0) await withdrawMany(reqs);
    };
    const returnBank = async (extraIds: readonly number[] = []) => {
        let openedDirect = false;
        if (fastDirect && !state()?.bank?.isOpen) {
            const p = state()?.player;
            if (p && d8({ x: p.worldX, z: p.worldZ }, SHARK_BANK) <= 12) {
                openedDirect = await tryDirectBoothOpen(12);
            }
        }
        if (!openedDirect) {
            if (!fastDirect) await s.bot.closeInterface();
            await walk([{ ...SHARK_BANK, tol: 2 }]);
            await open();
        }
        await store(false, true, extraIds);
        r.atBank = true;
    };
    try {
        if (!(await waitUntil(s, st => !!st?.inGame && !!st.player && hp() > 0 && Array.isArray(st.equipment), { timeoutTicks: 20 }))) {
            throw Error('shark entry state deadline');
        }
        first = { ...state()!.player! };
        r.hpStart = hp();
        r.hpMin = hp();
        lastHp = hp();
        damageBase = hp();
        ready = true;
        // Verify skill and HP prerequisites before travelling across the map to Catherby.
        if ((s.sdk.getSkill('Fishing')?.level ?? 0) < 76 || (!o.rawOnly && (s.sdk.getSkill('Cooking')?.level ?? 0) < 80)) {
            throw Error(o.rawOnly ? 'shark order requires Fishing76' : 'shark order requires Fishing76 Cooking80');
        }
        const preMaxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0;
        if (preMaxHp < 40) throw Error('shark entry needs at least40 base HP');
        if (!sharkEntry(first)) {
            const there = await goTo(s, await getWorld(), { x: SHARK_BANK.x, z: SHARK_BANK.z, level: 0 }, accountOf(s), { legTimeoutTicks: 100 });
            if (!there.ok) throw Error(`shark travel to Catherby failed: ${there.detail}`);
            first = { ...state()!.player! };
        }
        const entry = sharkEntry(first);
        if (!entry) throw Error('shark entry requires west bank or Catherby ground floor');
        if (entry === 'catherby' && d8({ x: first.worldX, z: first.worldZ }, SHARK_BANK) > 5 && (o.walker || typeof (s as { direct?: unknown }).direct === 'function')) {
            await walk([{ ...SHARK_BANK, tol: 2 }]);
            first = { ...state()!.player! };
        }
        await open();
        initial = assets();
        await store(true);
        const maxHp = s.sdk.getSkill('Hitpoints')!.baseLevel;
        if (maxHp < 40) throw Error('shark entry needs at least40 base HP');
        let healsUsed = 0;
        while (hp() < maxHp - 3 && healsUsed < 12) {
            if (stop()) throw Error('shark entry budget/health stop');
            const food = observe()?.items.find(i => (SHARK_TRAVEL_FOOD_IDS as readonly number[]).includes(i.id) && i.count > 0);
            if (!food) throw Error('missing owned travel food');
            const healEst = food.id === 385 ? 20 : food.id === 373 ? 14 : food.id === 379 ? 12 : food.id === 329 ? 9 : 7;
            const want = Math.max(1, Math.min(12 - healsUsed, Math.ceil((maxHp - 3 - hp()) / healEst), food.count, 28 - inv().length));
            await withdrawMany([{ id: food.id, name: new RegExp(`^${food.name}$`, 'i'), amount: want }]);
            await closeBankFast();
            for (let k = 0; k < want && hp() < maxHp - 3 && healsUsed < 12; k++) {
                if (stop()) throw Error('shark entry budget/health stop');
                const item = inv().find(i => i.id === food.id);
                if (!item) break;
                const before = held(food.id);
                const h = hp();
                await s.bot.eatFood(item);
                if (!(await waitUntil(s, () => held(food.id) === before - 1 && hp() > h, { timeoutTicks: 8 }))) {
                    throw Error('travel food debit/heal unobserved');
                }
                r.consumed[food.id] = (r.consumed[food.id] ?? 0) + 1;
                healsUsed++;
            }
            await open();
            if (held(food.id) > 0) await store(true);
        }
        if (hp() < maxHp - 3) throw Error('entry heal budget exhausted');
        damageBase = hp();
        lastHp = hp();
        const stageWithdraws: { id: number; name: RegExp; amount: number }[] = [];
        const hasBankHarpoon = (observe()?.items.find(i => i.id === 311)?.count ?? 0) > 0;
        if (hasBankHarpoon) stageWithdraws.push({ id: 311, name: /^harpoon$/i, amount: 1 });
        const travel = observe()?.items.find(i => (SHARK_TRAVEL_FOOD_IDS as readonly number[]).includes(i.id) && i.count >= 2);
        if (!travel) throw Error('missing return food reserve');
        stageWithdraws.push({ id: travel.id, name: new RegExp(`^${travel.name}$`, 'i'), amount: 2 });
        const willHoldHarpoon = held(311) > 0 || hasBankHarpoon;
        if (!willHoldHarpoon) {
            const cash = observe()?.items.find(i => i.id === 995)?.count ?? 0;
            if (cash < 1200) throw Error('harpoon requires200 budget and1000 reserve');
            stageWithdraws.push({ id: 995, name: /^coins$/i, amount: 1200 });
        }
        if (fastDirect && knifeAllowed && willHoldHarpoon) {
            const bNow = observe();
            const needKnife = !held(KNIFE) && !!bNow?.items.some(i => i.id === KNIFE && i.count > 0);
            const needLogs = !held(NORMAL_LOGS) && !!bNow?.items.some(i => i.id === NORMAL_LOGS && i.count > 0);
            const plannedSlots = stageWithdraws.reduce((sum, req) => sum + (req.id === 995 ? 1 : req.amount), 0);
            if (needKnife && needLogs && 28 - inv().length - plannedSlots >= 4) {
                stageWithdraws.push({ id: KNIFE, name: /^knife$/i, amount: 1 });
                stageWithdraws.push({ id: NORMAL_LOGS, name: /^logs$/i, amount: 1 });
            }
        }
        await withdrawMany(stageWithdraws);
        // MoveClickHandler.ts:31 closes the bank synchronously on tick 1 of walking; close explicitly only on legacy mocks.
        if (!fastDirect) await s.bot.closeInterface();
        if (entry === 'west-bank') {
            await walk([
                { x: 2618, z: 3355, tol: 2 },
                { x: 2645, z: 3385, tol: 2 },
                { x: 2680, z: 3405, tol: 2 },
                { x: 2725, z: 3425, tol: 2 },
                { x: 2770, z: 3445, tol: 2 },
                { ...SHARK_BANK, tol: 2 },
            ]);
        }
        let boughtHarpoon = false;
        if (!held(311)) {
            await walk([{ x: 2834, z: 3445, tol: 2 }]);
            if (!(await s.bot.openShop(/^Harry$/i)).success) throw Error('Harry shop unavailable');
            const tool = state()?.shop.shopItems.find(i => i.id === 311);
            if (!tool || !harpoonPurchase(tool.buyPrice, tool.count, held(995))) throw Error('harpoon stock/price/reserve refused');
            const cash = held(995);
            const price = tool.buyPrice;
            await s.bot.buyFromShop(tool, 1);
            if (!(await waitUntil(s, () => held(311) === 1 && held(995) < cash, { timeoutTicks: 10 }))) {
                throw Error('harpoon purchase unobserved');
            }
            r.coinsSpent = cash - held(995);
            r.toolBought = 1;
            boughtHarpoon = true;
            if (r.coinsSpent !== price || r.coinsSpent > 200 || held(995) < 1000) throw Error('harpoon purchase cost mismatch');
            await s.bot.closeShop();
        }
        if (entry === 'west-bank' || boughtHarpoon || held(995) > 0) {
            await returnBank([995]);
            await maybeWithdrawKnifeKit();
            if (!fastDirect) await s.bot.closeInterface();
        }
        while (r.banked < o.target) {
            if (stop()) throw Error('shark order budget/health stop');
            r.atBank = false;
            const amount = Math.min(o.target - r.banked, 28 - inv().length);
            if (amount < 1) throw Error('shark full pack');
            await walk([{ x: 2845, z: 3431, tol: 2 }]);
            const rawBefore = held(383);
            try {
                await catchSharks(s, amount, stop, SHARK_PROGRESS_TICKS, { knife: knifeAllowed });
                if (!o.rawOnly) await walk([{ x: 2816, z: 3443, tol: 1 }]);
            } finally {
                r.caught += held(383) - rawBefore;
            }
            if (!o.rawOnly) {
                const cookedBefore = held(385);
                const burntBefore = held(387);
                try {
                    if (!o.cookSharks) throw Error('supplySharks requires deps.cookSharks');
                    await o.cookSharks(s, stop);
                } finally {
                    r.cooked += held(385) - cookedBefore;
                    r.burnt += held(387) - burntBefore;
                }
            }
            await returnBank();
            if (r.banked < o.target && !fastDirect) await s.bot.closeInterface();
            console.log('SHARK_PROGRESS ' + JSON.stringify(r));
        }
        if (!state()?.bank?.isOpen) await open();
        r.assets = sharkAssetCheck(initial, assets(), r);
        r.ok = o.rawOnly
            ? r.banked === o.target && r.caught === r.banked && r.cooked === 0 && r.burnt === 0 && r.assets && !stop()
            : r.banked === o.target && r.caught === r.cooked + r.burnt && r.assets && !stop();
        if (!r.ok) throw Error('shark final asset/life/target mismatch');
    } catch (error) {
        r.failure = String(error);
        r.ok = false;
        r.atBank = false;
        const p = state()?.player;
        const here = p && { x: p.worldX, z: p.worldZ };
        if (initial && !ended && !r.died && p?.level === 0 && here && sharkCorridor(here) && !o.stop?.()) {
            deadline = s.tick() + (o.recoveryTicks ?? 120);
            const bank = d8(here, WEST_BANK) < d8(here, SHARK_BANK) ? { ...WEST_BANK, tol: 8 } : { ...SHARK_BANK, tol: 2 };
            try {
                await closeBankFast();
                await walk([bank]);
                await open();
                await store(true, true);
                r.atBank = true;
                r.recovery = 'banked';
                r.assets = sharkAssetCheck(initial, assets(), r);
            } catch (e) {
                r.recovery = String(e);
            }
        } else {
            r.recovery = 'unsupported';
        }
        r.unbanked = sharkAssets(inv());
    } finally {
        off();
        r.ticks = s.tick() - start;
    }
    return r;
}

// ---------------------------------------------------------------------------
// 4. Barbarian Village Fly/Bait Fishing (`fishing:village`)
// ---------------------------------------------------------------------------
export type VillageMode = 'DROP_RAW' | 'COOK_AND_DROP' | 'COOK_AND_BANK' | 'BANK_RAW';
export type VillageOrder = {
    method: 'fly' | 'riverBait';
    mode: VillageMode;
    target: number;
    batch: number;
    reserve: number;
    cap: number;
    returnTicks: number;
    xpRate: number;
};

export const VILLAGE_BANK = { x: 3094, z: 3491, level: 0 };
export const VILLAGE_SPOT = { x: 3107, z: 3430, level: 0 };
export const VILLAGE_HEAT = { x: 3160, z: 3427, level: 0, id: 2728 };
export const VILLAGE_HEAT_STAND = { x: 3160, z: 3428 };

type NativeCookRecipe = {
    name: string;
    raw: number;
    products: number[];
    burnt?: number;
    level: number;
    xp: number;
    range: boolean;
    fire: boolean;
    source: string;
};

let cachedNativeCookRecipes: NativeCookRecipe[] | undefined;
let cachedHeatLocs: Map<number, 'range' | 'fire'> | undefined;

function parsePackNameMap(file: string): Map<string, number> {
    const text = readFileSync(file, 'utf8');
    const out = new Map<string, number>();
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const eq = text.indexOf('=', pos);
        if (eq > pos && eq < lineEnd) {
            const id = Number(text.slice(pos, eq));
            if (Number.isInteger(id) && id >= 0) out.set(text.slice(eq + 1, lineEnd), id);
        }
        pos = end + 1;
    }
    return out;
}

function readNativeVillageRecipes(): readonly NativeCookRecipe[] {
    if (cachedNativeCookRecipes) return cachedNativeCookRecipes;
    const objPack = objPackIds();
    const dbFile = 'scripts/skill_cooking/configs/cooking_source/cooking_generic.dbrow';
    const text = readFileSync(resolve(CONTENT, dbFile), 'utf8');
    const out: NativeCookRecipe[] = [];
    for (const m of text.matchAll(/^\[([^\]]+)\]\r?\n([^\[]*)/gm)) {
        const name = m[1]!;
        const body = m[2]!;
        const field = (k: string) => body.match(new RegExp('^data=' + k + ',(.+)$', 'm'))?.[1]?.trim();
        const raw = field('uncooked');
        const product = field('cooked');
        if (!raw || !product || product === 'null' || raw === product) continue;
        const rawId = objPack.get(raw);
        const prodId = objPack.get(product);
        if (rawId === undefined || prodId === undefined) continue;
        const burntName = field('burnt');
        const burntId = field('successchance') !== '1,1' && burntName && burntName !== 'null' ? objPack.get(burntName) : undefined;
        out.push({
            name,
            raw: rawId,
            products: [prodId],
            burnt: burntId,
            level: Number(field('levelrequired') ?? 0),
            xp: Number(field('experience') ?? 0),
            range: !field('cantcookmessage_range'),
            fire: !field('cantcookmessage_fire'),
            source: 'vendor/rs-sdk/server/content/' + dbFile,
        });
    }
    cachedNativeCookRecipes = out;
    return out;
}

function readNativeHeatMap(): ReadonlyMap<number, 'range' | 'fire'> {
    if (cachedHeatLocs) return cachedHeatLocs;
    const locPack = parsePackNameMap(resolve(CONTENT, 'pack/loc.pack'));
    const out = new Map<number, 'range' | 'fire'>();
    const walkDir = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (entry.name !== '_unpack') walkDir(resolve(dir, entry.name));
            } else if (entry.name.endsWith('.loc')) {
                const text = readFileSync(resolve(dir, entry.name), 'utf8');
                if (!text.includes('cooking_oven') && !text.includes('cooking_fire')) continue;
                for (const m of text.matchAll(/^\[([^\]]+)\]\r?\n([^\[]*)/gm)) {
                    const cat = m[2]!.match(/^category=(cooking_oven|cooking_fire)\r?$/m)?.[1];
                    const id = locPack.get(m[1]!);
                    if (cat && id !== undefined) out.set(id, cat === 'cooking_oven' ? 'range' : 'fire');
                }
            }
        }
    };
    walkDir(resolve(CONTENT, 'scripts'));
    cachedHeatLocs = out;
    return out;
}

export function villagePolicy(o: VillageOrder, recipesOverride?: readonly NativeCookRecipe[]) {
    if (
        !o ||
        !['fly', 'riverBait'].includes(o.method) ||
        !['DROP_RAW', 'COOK_AND_DROP', 'COOK_AND_BANK', 'BANK_RAW'].includes(o.mode) ||
        ![o.target, o.batch, o.cap, o.returnTicks, o.xpRate].every(n => Number.isSafeInteger(n) && n > 0) ||
        o.target > 10000 ||
        o.batch > 24 ||
        o.cap > 100000 ||
        o.returnTicks < 100 ||
        o.cap <= o.returnTicks ||
        o.xpRate > 1000 ||
        !Number.isSafeInteger(o.reserve) ||
        o.reserve < 0
    ) {
        throw Error('invalid finite village fishing order');
    }
    const fish = FISH_PROFILES[o.method];
    const cook = o.mode.startsWith('COOK_');
    const drop = o.mode.endsWith('DROP') || o.mode === 'DROP_RAW';
    const recipes = (recipesOverride ?? readNativeVillageRecipes()).filter(r => fish.products.includes(r.raw as never));
    if (recipes.length !== fish.products.length || recipes.some(r => !r.range || r.products.length !== 1 || r.burnt !== 343)) {
        throw Error('native village cooking recipes absent');
    }
    return { fish, cook, drop, recipes, outputs: [...fish.products, ...new Set(recipes.flatMap(r => [...r.products, r.burnt!]))] };
}

const VILLAGE_FISH_XP: Readonly<Record<number, number>> = { 335: 50, 331: 70, 349: 60 };
const villagePack = (s: Session) => {
    const out: Record<number, number> = {};
    for (const i of s.sdk.getInventory()) out[i.id] = (out[i.id] ?? 0) + i.count;
    return out;
};

export function villagePackEffect(
    before: Record<number, number>,
    after: Record<number, number>,
    expected: Record<number, number>,
) {
    return [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(expected)])].every(
        id => (after[+id] ?? 0) - (before[+id] ?? 0) === (expected[+id] ?? 0),
    );
}

export async function dropVillageOutput(s: Session, ids: readonly number[], maximum: number, stop: () => boolean) {
    const initial = villagePack(s);
    const dropped: Record<number, number> = {};
    let slots = 0;
    while (slots < maximum) {
        if (stop()) throw Error('village drop stopped');
        const invNow = s.sdk.getInventory();
        const keepLog = protectedLogSlot(invNow, true);
        const batch = invNow
            .filter(i => ids.includes(i.id) && i.id !== KNIFE && i.slot !== keepLog)
            .slice(0, Math.min(USER_EVENT_CAP, maximum - slots));
        if (batch.length === 0) break;
        const before = villagePack(s);
        const tickDelta: Record<number, number> = {};
        const entries: { id: number; count: number; slot: number }[] = [];
        for (const row of batch) {
            if (!Number.isSafeInteger(row.count) || row.count < 1 || row.optionsWithIndex.some(v => v.opIndex === 5 && !/^drop$/i.test(v.text))) {
                throw Error('village fresh native drop unknown');
            }
            entries.push({ id: row.id, count: row.count, slot: row.slot });
            tickDelta[row.id] = (tickDelta[row.id] ?? 0) - row.count;
        }
        await Promise.all(entries.map(row => s.direct({ type: 'dropItem', slot: row.slot, reason: 'finite village owned catch output' })));
        if (
            !(await waitUntil(s, () => stop() || villagePackEffect(before, villagePack(s), tickDelta), { timeoutTicks: 8 })) ||
            stop() ||
            !villagePackEffect(before, villagePack(s), tickDelta)
        ) {
            throw Error('village drop effect unresolved');
        }
        for (const row of entries) {
            dropped[row.id] = (dropped[row.id] ?? 0) + row.count;
            slots++;
        }
    }
    if (
        s.sdk.getInventory().some(i => ids.includes(i.id)) ||
        !villagePackEffect(initial, villagePack(s), Object.fromEntries(Object.entries(dropped).map(([id, n]) => [id, -n])))
    ) {
        throw Error('village drop stock mismatch');
    }
    return dropped;
}

async function fallbackVillageCookBatch(
    d: {
        state: () => BotWorldState | null;
        tick: () => number;
        stop: () => boolean;
        heat: (slot: number, source: 'range' | 'fire', r: NativeCookRecipe) => Promise<boolean>;
        wait: (test: () => boolean, ticks: number) => Promise<boolean>;
        step: () => Promise<void>;
        close: () => Promise<void>;
    },
    r: NativeCookRecipe,
    o: { maximum: number; cap: number; heat: 'range' | 'fire' },
) {
    const snap = (s: BotWorldState) => {
        const items: Record<number, number> = {};
        for (const i of s.inventory) items[i.id] = (items[i.id] ?? 0) + i.count;
        return { items, xp: s.skills.find(k => k.name === 'Cooking')?.experience ?? 0 };
    };
    const initial = d.state();
    if (!initial?.player) throw Error('cooking state unknown');
    const initialHp = initial.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;
    if (initialHp < 1) throw Error('cooking health unknown');
    if ((initial.skills.find(k => k.name === 'Cooking')?.level ?? 0) < r.level) throw Error('Cooking level insufficient');
    const start = d.tick();
    let cooked = 0;
    let burnt = 0;
    const products: Record<number, number> = {};
    const state = () => {
        const st = d.state();
        if (!st?.player) throw Error('cooking session ended');
        if (d.stop()) throw Error('cooking stopped');
        if (d.tick() - start >= o.cap) throw Error('cooking cap');
        if (
            st.player.lifeId !== initial.player!.lifeId ||
            st.player.level !== initial.player!.level ||
            st.player.isDead ||
            (st.skills.find(k => k.name === 'Hitpoints')?.level ?? 0) * 2 < initialHp
        ) {
            throw Error('cooking life, floor or health changed');
        }
        return st;
    };
    try {
        while (cooked + burnt < o.maximum) {
            const before = state();
            const raw = before.inventory.find(i => i.id === r.raw);
            if (!raw) throw Error('staged cooking input exhausted');
            const b = snap(before);
            if (before.interface?.isOpen || before.modalOpen) await d.close();
            if (!(await d.heat(raw.slot, o.heat, r))) throw Error('cooking heat action refused');
            let outcome: { kind: 'cooked' | 'burnt'; product: number } | null = null;
            const ok = await d.wait(() => {
                const a = snap(state());
                const keys = new Set([...Object.keys(b.items), ...Object.keys(a.items)].map(Number));
                if ([...keys].every(id => (a.items[id] ?? 0) === (b.items[id] ?? 0)) && a.xp >= b.xp) return false;
                for (const [kind, list] of [
                    ['cooked', r.products],
                    ['burnt', r.burnt === undefined ? [] : [r.burnt]],
                ] as const) {
                    for (const prod of list) {
                        const expected = new Map<number, number>([[r.raw, -1]]);
                        expected.set(prod, (expected.get(prod) ?? 0) + 1);
                        if (![...new Set([...keys, ...expected.keys()])].every(id => (a.items[id] ?? 0) - (b.items[id] ?? 0) === (expected.get(id) ?? 0))) continue;
                        if (kind === 'cooked' ? (r.xp > 0 ? a.xp <= b.xp : a.xp < b.xp) : a.xp !== b.xp) continue;
                        outcome = { kind, product: prod };
                        return true;
                    }
                }
                throw Error('cooking raw, product, returned container or XP does not reconcile');
            }, Math.min(12, o.cap - (d.tick() - start)));
            if (!ok || !outcome) throw Error('cooking effect unobserved');
            const obs = outcome as { kind: 'cooked' | 'burnt'; product: number };
            if (obs.kind === 'cooked') cooked++;
            else burnt++;
            products[obs.product] = (products[obs.product] ?? 0) + 1;
            if (cooked + burnt < o.maximum) await d.step();
        }
        return { processed: cooked + burnt, cooked, burnt, products, xp: snap(state()).xp - snap(initial).xp, ticks: d.tick() - start };
    } finally {
        await d.close();
    }
}

export type VillageDeps = {
    bank?: GatherExternalDeps['runBankProfile'];
    walk?: (s: Session, to: { x: number; z: number }, stop: () => boolean) => Promise<void>;
    cookingRecipes?: GatherExternalDeps['cookingRecipes'];
    nativeHeatSources?: GatherExternalDeps['nativeHeatSources'];
    runCookingBatch?: GatherExternalDeps['runCookingBatch'];
};

export async function runVillageFishing(
    original: Session,
    o: VillageOrder,
    requestStop: () => boolean = () => false,
    deps: VillageDeps = {},
) {
    const recipesList = deps.cookingRecipes ? deps.cookingRecipes().recipes : undefined;
    const policy = villagePolicy(o, recipesList);
    const heatMapFn = deps.nativeHeatSources ?? readNativeHeatMap;
    const cookBatchFn = deps.runCookingBatch ?? fallbackVillageCookBatch;
    const client = original.client;
    const executor = (client as any)?.executeBotAction;
    const first = original.sdk.getState()?.player;
    const life = first?.lifeId;
    const respawns = first?.respawnCount ?? 0;
    const hp = original.sdk.getSkill('Hitpoints')?.level ?? 0;
    const start = original.tick();
    let ended = false;
    let lost = false;
    let phase = 'admission';
    void original.ended.then(() => {
        ended = true;
    });
    const gear = () =>
        JSON.stringify(
            (original.sdk.getState()?.equipment ?? [])
                .map(i => ({ slot: i.slot, id: i.id, count: i.count }))
                .sort((a, b) => a.slot - b.slot),
        );
    const otherXp = () =>
        JSON.stringify(
            (original.sdk.getState()?.skills ?? [])
                .filter(k => !['Fishing', 'Cooking'].includes(k.name))
                .map(k => [k.name, k.experience]),
        );
    const initialGear = gear();
    const initialOtherXp = otherXp();
    const fatal = () => {
        const p = original.sdk.getState()?.player;
        if (original.client !== client || (client as any)?.executeBotAction !== executor) lost = true;
        return (
            lost ||
            typeof executor !== 'function' ||
            ended ||
            life === undefined ||
            !p ||
            p.isDead ||
            p.lifeId !== life ||
            (p.respawnCount ?? 0) !== respawns ||
            p.level !== 0 ||
            healthFell(original.sdk.getSkill('Hitpoints')?.level, hp) ||
            gear() !== initialGear ||
            otherXp() !== initialOtherXp ||
            original.tick() - start >= o.cap
        );
    };
    const stopped = () => fatal() || (isStopFilePresent(original.name) || requestStop());
    const guard = () => {
        if (fatal()) throw Error('village original life/owner/health/gear unavailable');
        if (phase === 'produce' && (isStopFilePresent(original.name) || requestStop())) {
            phase = 'return';
            throw Error('village work stopped; owned return permitted');
        }
    };
    const sdk = new Proxy(original.sdk, {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (typeof key === 'string' && key.startsWith('send')) guard();
                      return value.apply(receiver, args);
                  }
                : value;
        },
    });
    const s = {
        ...original,
        sdk,
        bot: new BotActions(sdk),
        direct: async (action: Parameters<Session['direct']>[0]) => {
            guard();
            return original.direct(action);
        },
    } as Session;
    if (hp < 1 || stopped()) throw Error('village admission stopped');
    const receipts: { caught: Record<number, number>; cooked: Record<number, number>; burnt: number; dropped: Record<number, number> }[] = [];
    const move = async (to: { x: number; z: number }, stop: () => boolean, tol = 1) => {
        if (stop()) throw Error('village route stopped');
        if (deps.walk) {
            await deps.walk(s, to, stop);
            if (stop()) throw Error('village route owner changed');
            const p = s.sdk.getState()?.player;
            if (!p || p.level !== 0 || Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) > tol) {
                throw Error('village cooking arrival unobserved');
            }
            return;
        }
        const result = await walkPath(await sessionWalker(s), [{ ...to, tol }], {
            stop,
            maxTicks: Math.min(250, o.cap - (s.tick() - start) - o.returnTicks),
        });
        if (!result.ok || stop()) throw Error('village cooking route ' + result.detail);
    };
    const bankFn = deps.bank;
    if (!bankFn) throw Error('village-fishing requires deps.runBankProfile or deps.bank');
    const profile = {
        bank: VILLAGE_BANK,
        site: VILLAGE_SPOT,
        inputs: { [policy.fish.bait]: 1 },
        tools: [policy.fish.tool],
        outputs: policy.outputs,
        capacityOutputs: { [policy.fish.products[0]!]: 1 },
        prepare: async () => {
            phase = 'produce';
            if (stopped()) throw Error('village stopped before travel');
        },
        run: async (n: number, cap: number, stop: () => boolean) => {
            phase = 'produce';
            try {
                const over = () => stop() || stopped();
                const before = villagePack(s);
                const xpBefore = s.sdk.getSkillXp('Fishing') ?? 0;
                await runStagedFishing(
                    {
                        state: () => s.sdk.getState(),
                        tick: () => s.tick(),
                        stopped: over,
                        interact: (i, op) => s.sdk.sendInteractNpc(i, op),
                        combine: (a, b) => s.sdk.sendUseItemOnItem(a, b),
                        wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
                        step: () => waitTicks(s, 1),
                        closeDialog: () => s.direct({ type: 'closeModal', reason: 'SDK' }),
                    },
                    { method: o.method, amount: n, cap, maxAttempts: 10, progressTicks: Math.min(300, cap), xpRate: o.xpRate },
                );
                const at = s.sdk.getState()?.player;
                if (!at || over()) throw Error('village stopped after fishing');
                await s.sdk.sendWalk(at.worldX, at.worldZ);
                await waitTicks(s, 1);
                if (over()) throw Error('village fishing settlement stopped');
                const after = villagePack(s);
                const caught = Object.fromEntries(policy.fish.products.map(id => [id, (after[id] ?? 0) - (before[id] ?? 0)]));
                const total = Object.values(caught).reduce((a, b) => a + b, 0);
                const fishingXp = Object.entries(caught).reduce((a, [id, cnt]) => a + cnt * (VILLAGE_FISH_XP[+id] ?? NaN) * o.xpRate, 0);
                const expected = { ...caught, [policy.fish.bait]: -total };
                if (
                    total < n ||
                    total > n + 1 ||
                    !villagePackEffect(before, after, expected) ||
                    (s.sdk.getSkillXp('Fishing') ?? 0) - xpBefore !== fishingXp
                ) {
                    throw Error('village fishing exact stock/XP mismatch');
                }
                const receipt = {
                    caught,
                    cooked: {} as Record<number, number>,
                    burnt: 0,
                    dropped: {} as Record<number, number>,
                };
                if (policy.cook) {
                    await move(VILLAGE_HEAT_STAND, over, 0);
                    for (const r of policy.recipes) {
                        const amount = caught[r.raw] ?? 0;
                        if (!amount) continue;
                        const cookingXp = s.sdk.getSkillXp('Cooking') ?? 0;
                        const cooked = await cookBatchFn(
                            {
                                state: () => s.sdk.getState(),
                                tick: () => s.tick(),
                                stop: over,
                                close: async () => {
                                    if (over()) throw Error('village cooking stopped');
                                    const stNow = s.sdk.getState();
                                    if (stNow?.dialog?.isOpen || stNow?.interface?.isOpen || stNow?.modalOpen) {
                                        await s.sdk.sendCloseModal();
                                    }
                                },
                                heat: async (slot, kind) => {
                                    if (over()) return false;
                                    const heat = s.sdk
                                        .getState()
                                        ?.nearbyLocs.find(
                                            l =>
                                                l.id === VILLAGE_HEAT.id &&
                                                l.x === VILLAGE_HEAT.x &&
                                                l.z === VILLAGE_HEAT.z &&
                                                heatMapFn().get(l.id) === kind &&
                                                l.distance <= 2 &&
                                                l.reachable !== false,
                                        );
                                    if (!heat) throw Error('native village substitute range unobserved');
                                    return (await s.sdk.sendUseItemOnLoc(slot, heat.x, heat.z, heat.id)).success;
                                },
                                wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
                                // cooking.rs2:172 runs p_delay(1) before inv_del/inv_add, so zero post-observation step hits 3.00t/fish.
                                step: () => Promise.resolve(),
                            },
                            r,
                            { maximum: amount, cap: Math.max(1, o.cap - o.returnTicks - (s.tick() - start)), heat: 'range' },
                        );
                        if ((s.sdk.getSkillXp('Cooking') ?? 0) - cookingXp !== (cooked.cooked * r.xp * o.xpRate) / 10) {
                            throw Error('village cooking native XP mismatch');
                        }
                        receipt.burnt += cooked.burnt;
                        for (const [id, cnt] of Object.entries(cooked.products)) receipt.cooked[+id] = (receipt.cooked[+id] ?? 0) + cnt;
                    }
                }
                if (policy.drop) {
                    receipt.dropped = await dropVillageOutput(
                        s,
                        policy.cook ? policy.outputs.filter(id => !policy.fish.products.includes(id as never)) : policy.fish.products,
                        28,
                        over,
                    );
                }
                receipts.push(receipt);
                return total;
            } finally {
                phase = 'return';
            }
        },
    };
    try {
        const result = await bankFn(
            s,
            {
                family: 'village-fishing',
                recipe: o.method + ':' + o.mode,
                target: o.target,
                batch: o.batch,
                reserve: o.reserve,
                cap: o.cap,
                returnTicks: o.returnTicks,
                members: false,
            },
            profile as any,
            stopped,
        );
        return { ...result, mode: o.mode, receipts };
    } finally {
        phase = 'return';
    }
}

// ---------------------------------------------------------------------------
// 5. Lumbridge Fly Fishing + Cooking (`fishing:fishcook`)
// ---------------------------------------------------------------------------
const starterCount = (s: Session, id: number) => countById(s.sdk.getInventory(), id);

export function starterCookingStock(s: Session) {
    return {
        raw: starterCount(s, 2138),
        cooked: starterCount(s, 2140),
        burnt: starterCount(s, 2144),
        xp: s.sdk.getSkillXp('Cooking') ?? 0,
    };
}

export class StarterCookingUnresolved extends Error {}

export async function cookStarterChicken(s: Session, stop: () => boolean = () => false) {
    const before = starterCookingStock(s);
    const start = s.tick();
    const fire = s.sdk.getState()?.nearbyLocs.find(l => /^fireplace$/i.test(l.name) && l.x === 3214 && l.z === 3249);
    const chicken = s.sdk.getInventory().find(i => i.id === 2138);
    let last = '';
    let dispatchReply: unknown;
    let accepted = false;
    let stopped = false;
    const isStopped = () => (stopped ||= stop());
    const record = (phase: string, action?: unknown) => {
        const state = s.sdk.getState();
        const observation = {
            phase,
            action,
            dispatchReply,
            loc: fire,
            position: state?.player,
            modalOpen: state?.modalOpen,
            modalInterface: state?.modalInterface,
            interface: state?.interface,
            dialog: s.sdk.getDialog(),
            messages: state?.gameMessages?.slice(-8),
            eventBusy: randomEventsOf(s)?.busy() ?? false,
            ...starterCookingStock(s),
        };
        const value = JSON.stringify(observation);
        if (value !== last) {
            last = value;
            console.log('STARTER_COOKING ' + JSON.stringify({ tick: s.tick(), ...observation }));
        }
    };
    record('entry');
    if (isStopped()) throw Error('bootstrap cooking stopped; ' + last);
    if (!fire || !chicken) throw Error('bootstrap chicken/fireplace unobserved; ' + last);
    const off = s.onTick(() => record('observation'));
    const send = s.sdk.sendUseItemOnLoc;
    const traced: typeof send = async (...args) => {
        if (isStopped()) return { success: false, message: 'bootstrap cooking stopped before dispatch' };
        const reply = await send.apply(s.sdk, args);
        accepted ||= reply.success;
        dispatchReply = reply;
        record('dispatch', reply);
        return reply;
    };
    s.sdk.sendUseItemOnLoc = traced;
    try {
        let action: Awaited<ReturnType<Session['bot']['useItemOnLoc']>> | undefined;
        let actionError: unknown;
        try {
            action = await s.bot.useItemOnLoc(chicken, fire);
        } catch (error) {
            actionError = error;
        }
        record('action', action);
        isStopped();
        if (!accepted) {
            if (stopped) throw Error('bootstrap cooking stopped; ' + last);
            if (actionError) throw actionError;
            throw Error('bootstrap cooking action rejected: ' + JSON.stringify(action) + '; ' + last);
        }
        const unresolved = (why: string) =>
            new StarterCookingUnresolved(`bootstrap cooking settlement unresolved: ${why}; stopped=${isStopped()}; ` + last);
        let observed: boolean;
        try {
            observed = await waitUntil(
                s,
                () => {
                    isStopped();
                    const now = starterCookingStock(s);
                    const cooked = now.cooked - before.cooked;
                    const burnt = now.burnt - before.burnt;
                    return now.raw < before.raw && cooked + burnt > 0 && (cooked === 0 || now.xp > before.xp);
                },
                { timeoutTicks: 8 },
            );
        } catch (error) {
            throw unresolved('observation failed: ' + String(error));
        }
        record('conversion', action);
        const after = starterCookingStock(s);
        const consumed = before.raw - after.raw;
        const cooked = after.cooked - before.cooked;
        const burnt = after.burnt - before.burnt;
        const xp = after.xp - before.xp;
        if (!observed && consumed === 0) throw unresolved('conversion unobserved');
        if (consumed !== 1 || cooked < 0 || burnt < 0 || cooked + burnt !== consumed) throw unresolved('output mismatch');
        if (cooked > 0 ? xp <= 0 : xp !== 0) throw unresolved('Cooking XP unobserved or inconsistent');
        if (isStopped()) throw Error('bootstrap cooking stopped after settled conversion; ' + last);
        if (actionError) throw actionError;
        if (!action?.success) throw Error('bootstrap cooking action failed after settled conversion: ' + JSON.stringify(action) + '; ' + last);
        return { consumed, cooked, burnt, xp, ticks: s.tick() - start };
    } finally {
        off();
        if (s.sdk.sendUseItemOnLoc === traced) s.sdk.sendUseItemOnLoc = send;
    }
}

export async function cookStarterChickens(
    s: Session,
    stop: () => boolean = () => false,
    options: { requiredFood?: number } = {},
) {
    const initial = starterCookingStock(s);
    const start = s.tick();
    const requiredFood = options.requiredFood ?? 1;
    if (!Number.isSafeInteger(requiredFood) || requiredFood < 0 || requiredFood > 28) throw Error('invalid starter food requirement');
    const result = () => {
        const now = starterCookingStock(s);
        return {
            ok: true,
            raw: initial.raw,
            consumed: initial.raw - now.raw,
            cooked: now.cooked - initial.cooked,
            burnt: now.burnt - initial.burnt,
            xp: now.xp - initial.xp,
            remainingRaw: now.raw,
            ticks: s.tick() - start,
        };
    };
    if (stop()) throw Error('bootstrap cooking stopped');
    if (!initial.raw) {
        if (initial.cooked >= requiredFood) return result();
        throw Error(`food acquisition: train chickens and collect raw chicken2138; cooked chicken2140 needs${requiredFood - initial.cooked}`);
    }
    const r = await walkPath(
        await sessionWalker(s),
        [
            { x: 3092, z: 3250, tol: 1 },
            { x: 3089, z: 3266, tol: 1 },
            { x: 3100, z: 3285, tol: 2 },
            { x: 3180, z: 3258, tol: 2 },
            { x: 3215, z: 3249, tol: 1 },
        ],
        { maxTicks: 500, stop },
    );
    if (!r.ok) throw Error('bootstrap food route: ' + r.detail);
    const boundedStop = () => stop() || s.tick() - start >= 650;
    while (starterCount(s, 2138) > 0 && !boundedStop()) {
        if (randomEventsOf(s)?.busy()) {
            if (!(await waitUntil(s, () => boundedStop() || !randomEventsOf(s)?.busy(), { timeoutTicks: 12 }))) {
                throw Error('bootstrap cooking event still busy; retain stock');
            }
            if (boundedStop()) break;
        }
        await cookStarterChicken(s, boundedStop);
    }
    const need = Math.max(0, requiredFood - starterCount(s, 2140));
    const final = { ...result(), ok: !boundedStop() && need === 0 };
    console.log('STARTER_COOKING_RESULT ' + JSON.stringify(final));
    if (boundedStop()) throw Error('bootstrap cooking stopped; ' + JSON.stringify(final));
    if (need) {
        throw Error(
            `food acquisition: cooked chicken2140 needs${need}; collect at least${need} raw chicken2138 (burns may require another finite batch); ` +
                JSON.stringify(final),
        );
    }
    return final;
}

export function cookCourierReady(c: any, courier: string, cook: string, now: number, requireTarget = false): boolean {
    return (
        typeof c?.name === 'string' &&
        c.name.toLowerCase() === courier.toLowerCase() &&
        c.server === LIVE_SERVER &&
        !c.result &&
        Number.isFinite(c.at) &&
        now - c.at >= 0 &&
        now - c.at < 30000 &&
        c.pos?.level === 0 &&
        Math.max(Math.abs(c.pos.x - 3092), Math.abs(c.pos.z - 3243)) <= 12 &&
        (!requireTarget || (typeof c.phase === 'string' && c.phase.toLowerCase() === `collecting ${cook.toLowerCase()}`))
    );
}

export async function fundFishingTool(s: Session, limit = 25, allowSale = true): Promise<number> {
    const held = () => countItems(s, /^coins$/i);
    const before = held();
    if (before >= 5 || countItems(s, /^fly fishing rod$/i) > 0) return 0;
    const bank = s.sdk.findBankItem(/^coins$/i);
    if (bank && Number.isSafeInteger(bank.count) && bank.count > 0) {
        await withdrawFast(s, bank, Math.min(bank.count, limit - before));
    }
    if (allowSale && held() < 5) {
        for (const raw of [/^raw shrimps$/i, /^raw anchovies$/i]) {
            const fish = s.sdk.findBankItem(raw);
            if (fish && Number.isSafeInteger(fish.count) && fish.count > 0) {
                await withdrawFast(s, fish, fish.count, { asNote: true });
            }
        }
    }
    return Math.max(0, held() - before);
}

export async function buyFishingSupplies(s: Session, feathers: number): Promise<number> {
    if (countItems(s, /^fly fishing rod$/i) === 0) {
        if (countItems(s, /^coins$/i) < 5) {
            for (const raw of [/^raw shrimps$/i, /^raw anchovies$/i]) {
                if (countItems(s, raw) > 0) await s.bot.sellToShop(raw, 'all');
            }
        }
        if (!(await s.bot.buyFromShop(/^fly fishing rod$/i, 1)).success) return 0;
    }
    const before = countItems(s, /^feather$/i);
    if (feathers > 0) await s.bot.buyFromShop(/^feather$/i, feathers);
    return Math.max(0, countItems(s, /^feather$/i) - before);
}

export type FiniteFoodProfile = {
    target: number;
    netCap: number;
    flyCap: number;
    catchCap: number;
    noProgressTicks: number;
    singleKind?: true;
};

export function finiteFoodProfile(raw: string | undefined, singleRaw?: string): FiniteFoodProfile | undefined {
    if (singleRaw !== undefined && !['0', '1'].includes(singleRaw)) throw Error('FOOD_SINGLE_KIND must be0 or1');
    if (raw === undefined) {
        if (singleRaw === '1') throw Error('FOOD_SINGLE_KIND needs FOOD_TARGET');
        return undefined;
    }
    const target = Number(raw);
    if (!Number.isSafeInteger(target) || target < 1 || target > 28) throw Error('FOOD_TARGET must be1..28 new banked trout/salmon');
    if (singleRaw === '1' && target > 16) throw Error('single-kind FOOD_TARGET must be1..16');
    const flyCap = singleRaw === '1' ? Math.max(3, target * 3) : target * 2;
    return { target, netCap: 16, flyCap, catchCap: 16 + flyCap, noProgressTicks: 240, ...(singleRaw === '1' ? { singleKind: true as const } : {}) };
}

export function finiteFoodEntryPosition(p: { worldX: number; worldZ: number; level: number } | null | undefined) {
    return (
        !!p &&
        p.level === 0 &&
        (Math.max(Math.abs(p.worldX - 3092), Math.abs(p.worldZ - 3243)) <= 4 ||
            (p.worldX >= 3217 && p.worldX <= 3253 && p.worldZ >= 3190 && p.worldZ <= 3255))
    );
}

export function finiteFoodWork(profile: FiniteFoodProfile, banked: number, packCooked: number, raw: number) {
    const needed = Math.max(0, profile.target - banked - packCooked);
    return { needed, cook: needed > 0 && raw > 0, fish: raw < needed, done: banked === profile.target };
}

export type FoodKinds = { trout: number; salmon: number };

export function finiteFoodKindsWork(profile: FiniteFoodProfile, bank: FoodKinds, pack: FoodKinds, raw: FoodKinds) {
    if (!profile.singleKind) return finiteFoodWork(profile, bank.trout + bank.salmon, pack.trout + pack.salmon, raw.trout + raw.salmon);
    const trout = bank.trout + pack.trout;
    const salmon = bank.salmon + pack.salmon;
    const progress = Math.max(trout, salmon);
    return {
        needed: Math.max(0, profile.target - progress),
        cook: progress < profile.target && raw.trout + raw.salmon > 0,
        fish: progress < profile.target && trout + raw.trout < profile.target && salmon + raw.salmon < profile.target,
        done: Math.max(bank.trout, bank.salmon) >= profile.target,
    };
}

export function finiteFoodPreferredRaw(profile: FiniteFoodProfile, bank: FoodKinds, pack: FoodKinds, raw: FoodKinds): number | undefined {
    if (!profile.singleKind || Math.max(bank.trout + pack.trout, bank.salmon + pack.salmon) >= profile.target) return undefined;
    const candidates = (
        [
            { kind: 'trout', rawId: 335 },
            { kind: 'salmon', rawId: 331 },
        ] as const
    )
        .map(k => ({ ...k, need: profile.target - bank[k.kind] - pack[k.kind] }))
        .filter(k => k.need > 0 && raw[k.kind] >= k.need)
        .sort((a, b) => a.need - b.need || a.rawId - b.rawId);
    return candidates[0]?.rawId;
}

const WHIRLPOOL = new Set([403, 404, 405, 406]);
const FINITE_RIVER_TILES = new Set(['3239,3241', '3239,3242', '3239,3243', '3239,3244', '3238,3251', '3238,3252', '3238,3254', '3238,3255']);

export function finiteFoodSpotAllowed(n: any, finite = false): boolean {
    if (!n || !/fishing spot/i.test(n.name) || WHIRLPOOL.has(n.id) || !n.optionsWithIndex?.some((o: any) => /^lure$/i.test(o.text))) {
        return false;
    }
    return finite ? n.id === 329 && n.reachable === true && FINITE_RIVER_TILES.has(`${n.x},${n.z}`) : n.z >= 3248;
}

export function finiteFoodCanCatch(profile: FiniteFoodProfile, net: number, fly: number, phase: 'net' | 'fly') {
    return net + fly < profile.catchCap - 1 && (phase === 'net' ? net < profile.netCap - 1 : fly < profile.flyCap - 1);
}

export function finiteFoodExitReady(
    profile: FiniteFoodProfile,
    done: boolean,
    net: number,
    fly: number,
    blocked: boolean,
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
) {
    return (
        done &&
        !blocked &&
        net <= profile.netCap &&
        fly <= profile.flyCap &&
        net + fly <= profile.catchCap &&
        !!p &&
        p.level === 0 &&
        Math.max(Math.abs(p.worldX - 3092), Math.abs(p.worldZ - 3243)) <= 4
    );
}

type Pt = [number, number, number];
const FLY_SPOT = { x: 3239, z: 3251 };
const FIREPLACE = { x: 3214, z: 3249 };
const FC_BANK = { x: 3092, z: 3243 };
const CHICKENS = { x: 3230, z: 3298 };
const NET_STAND = { x: 3088, z: 3227 };
const GERRANT = { x: 3014, z: 3224 };
const LOGS_AT = { x: 3089, z: 3266 };

const TO_FIRE: Pt[] = [[3226, 3250, 2], [FIREPLACE.x + 1, FIREPLACE.z, 1]];
const FIRE_TO_BANK: Pt[] = [[3180, 3258, 3], [3100, 3285, 3], [3089, 3266, 2], [3092, 3250, 1], [FC_BANK.x, FC_BANK.z, 2]];
const FLY_TO_BANK: Pt[] = [[3226, 3250, 2], ...FIRE_TO_BANK];
const BANK_TO_FLY: Pt[] = [[3092, 3250, 1], [3089, 3266, 2], [3100, 3285, 3], [3180, 3258, 3], [3226, 3250, 2], [FLY_SPOT.x, FLY_SPOT.z, 1]];
const FIRE_TO_FLY: Pt[] = [[3226, 3250, 2], [FLY_SPOT.x, FLY_SPOT.z, 1]];
const FLY_TO_CHICKENS: Pt[] = [[3226, 3262, 2], [3232, 3285, 2], [CHICKENS.x, CHICKENS.z, 3]];
const CHICKENS_TO_FIRE: Pt[] = [[3232, 3285, 2], [3226, 3262, 2], [FIREPLACE.x + 1, FIREPLACE.z, 1]];
const EAST_LANE: Pt[] = [[3094, 3247, 1], [3095, 3236, 1], [3093, 3228, 1]];
const BANK_TO_NET: Pt[] = [[3092, 3247, 1], ...EAST_LANE, [NET_STAND.x, NET_STAND.z, 1]];
const NET_TO_BANK: Pt[] = [[3093, 3228, 1], [3095, 3236, 1], [3094, 3247, 1], [3092, 3247, 1], [FC_BANK.x, FC_BANK.z, 2]];
const BANK_TO_SARIM: Pt[] = [[3092, 3250, 1], [LOGS_AT.x, LOGS_AT.z, 1], [3060, 3265, 3], [3047, 3237, 3], [3029, 3217, 3], [GERRANT.x, GERRANT.z, 2]];
const SARIM_TO_BANK: Pt[] = [[3029, 3217, 3], [3047, 3237, 3], [3060, 3265, 3], [LOGS_AT.x, LOGS_AT.z, 1], [3092, 3250, 1], [FC_BANK.x, FC_BANK.z, 2]];

const ROD = /^fly fishing rod$/i;
const FEATHER = /^feather$/i;
const RAW_FISH = /^raw (trout|salmon)$/i;
const RAW_ANY = /^raw (trout|salmon|chicken)$/i;
const COOKED = /^(trout|salmon)$/i;
const BURNT = /^burnt (fish|chicken)$/i;
const CHICKEN = /^chicken$/i;
const LURE = /^lure$/i;
const NEED: Record<string, number> = { 'raw trout': 15, 'raw salmon': 25, 'raw chicken': 1 };

class FishcookEnd extends Error {
    constructor(
        readonly outcome: {
            ok: boolean;
            detail: string;
            banked: number;
            ticks: number;
            summary: Record<string, unknown>;
        },
    ) {
        super(outcome.detail);
    }
}

export async function runFishcook(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const foodTarget = resolveSetting(cfg, 'FOOD_TARGET') ?? (cfg.target?.count ? String(cfg.target.count) : undefined);
    const FINITE = finiteFoodProfile(foodTarget, resolveSetting(cfg, 'FOOD_SINGLE_KIND'));
    const TICKS = cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'TICKS') ?? resolveSetting(cfg, 'CAP') ?? 1500);
    const GIVE_TO = resolveSetting(cfg, 'GIVE_TO')?.trim() || '';
    const TARGETED_COLLECTION = resolveSetting(cfg, 'TARGETED_COLLECTION') === '1';
    const HANDOFF_ONLY = resolveSetting(cfg, 'HANDOFF_ONLY') === '1';
    const EXTERNAL_REFILL = resolveSetting(cfg, 'EXTERNAL_REFILL') === '1';
    if (
        FINITE &&
        (!Number.isSafeInteger(TICKS) || TICKS < 1 || TICKS > 6000 || GIVE_TO || HANDOFF_ONLY || EXTERNAL_REFILL)
    ) {
        throw Error('finite food needs TICKS1..6000 and no handoff/external refill');
    }
    const MAX_CATCHES = Number(resolveSetting(cfg, 'MAX_CATCHES') ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(MAX_CATCHES) || MAX_CATCHES < 1) throw Error('MAX_CATCHES must be a positive safe integer');
    const FEATHER_MIN = Number(resolveSetting(cfg, 'FEATHER_MIN') ?? 3);
    const FEATHER_FILL = Number(resolveSetting(cfg, 'FEATHER_FILL') ?? 60);
    const CHICKEN_CAP = Number(resolveSetting(cfg, 'CHICKEN_CAP') ?? 400);
    const WAIT = Number(resolveSetting(cfg, 'WAIT') ?? 900);
    const TICK3 = !FINITE && resolveSetting(cfg, 'TICK3') !== '0';
    const cookMode = resolveSetting(cfg, 'COOK_MODE') ?? 'wait';

    await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) > 0, { timeoutTicks: 3 });
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const inv = () => (st()?.inventory ?? []) as any[];
    const invLen = () => inv().length;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const cook = () => s.sdk.getSkill('Cooking')?.baseLevel ?? 1;
    const fish = () => s.sdk.getSkill('Fishing')?.baseLevel ?? 1;
    const cookXp = () => s.sdk.getSkillXp('Cooking') ?? 0;
    const fishXp = () => s.sdk.getSkillXp('Fishing') ?? 0;
    const cheb = (a: { x: number; z: number }, p: { worldX: number; worldZ: number }) =>
        Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));
    const edible = (i: any) => (i.optionsWithIndex ?? []).some((o: any) => /^eat$/i.test(o.text));
    const cookedInPack = () => countWhere(inv(), i => COOKED.test(i.name) && edible(i));
    const cookable = () => inv().filter(i => RAW_ANY.test(i.name) && cook() >= (NEED[i.name.toLowerCase()] ?? 99));
    const slotOf = (re: RegExp) => inv().find(i => re.test(i.name))?.slot as number | undefined;
    const t0 = s.tick();
    const now = () => s.tick() - t0;
    const isFileStopped = () => isStopFilePresent(s.name);
    const make1 = componentId('skill_multi3:make1_a');

    let died = false;
    let hpMin = hp();
    let lastFail = '';
    const initialHp = hp();
    const initialLife = pos()?.lifeId;
    const initialRespawns = pos()?.respawnCount;
    let finiteHurt = false;
    let netCaught = 0;
    let flyCaught = 0;
    const rawIds = (ids: number[]) => {
        let n = 0;
        for (const i of inv()) if (ids.includes(i.id)) n += i.count;
        return n;
    };
    const rawNet = () => {
        let n = 0;
        for (const i of inv()) if (i.id === 317 || i.id === 321) n += i.count;
        return n;
    };
    const rawFly = () => {
        let n = 0;
        for (const i of inv()) if (i.id === 335 || i.id === 331) n += i.count;
        return n;
    };
    let lastRawNet = rawNet();
    let lastRawFly = rawFly();
    let lastCatchTick = s.tick();
    let activeFishingIndex: number | undefined;
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    const off = s.onTick(() => {
        const p = pos();
        hpMin = Math.min(hpMin, hp());
        if (FINITE) {
            finiteHurt ||= hp() < initialHp || p?.isDead === true || p?.lifeId !== initialLife || p?.respawnCount !== initialRespawns;
            let net = 0, fly = 0;
            for (const i of inv()) {
                if (i.id === 317 || i.id === 321) net += i.count;
                else if (i.id === 335 || i.id === 331) fly += i.count;
            }
            const a = Math.max(0, net - lastRawNet);
            const b = Math.max(0, fly - lastRawFly);
            netCaught += a;
            flyCaught += b;
            if (a + b > 0) lastCatchTick = s.tick();
            if (b > 0) {
                const state = st();
                console.log(
                    'FINITE_CATCH ' +
                        JSON.stringify({
                            tick: s.tick(),
                            delta: b,
                            player: p,
                            spot: state?.nearbyNpcs.find(n => n.index === activeFishingIndex) ?? null,
                            spiders: state?.nearbyNpcs.filter(n => n.id === 59).slice(0, 8),
                        }),
                );
            }
            lastRawNet = net;
            lastRawFly = fly;
        }
        if (sessionDied(life0, s.sdk.getState()?.player)) died = true;
    });

    let fishTicks = 0;
    let cookTicks = 0;
    let walkTicks = 0;
    let bankTicks = 0;
    let chickenTicks = 0;
    let idleTicks = 0;
    let giveTicks = 0;
    let noSpot = 0;
    let spotWaits = 0;
    let reclicks = 0;
    let caught = 0;
    let cooked = 0;
    let burnt = 0;
    let banked = 0;
    let bankFish = 0;
    let packs = 0;
    let cycles = 0;
    let kills = 0;
    let feathersGot = 0;
    let given = 0;
    let events = 0;
    let eats = 0;
    const cook0 = cook();
    const fishXp0 = fishXp();
    const newBankKinds: FoodKinds = { trout: 0, salmon: 0 };
    const packKinds = (): FoodKinds => ({ trout: rawIds([333]), salmon: rawIds([329]) });
    const rawKinds = (): FoodKinds => ({ trout: rawIds([335]), salmon: rawIds([331]) });
    const finiteWork = () => finiteFoodKindsWork(FINITE!, newBankKinds, packKinds(), rawKinds());
    let noSpotLogs = 0;
    const logNoSpot = (reason: string, final = false) => {
        if (!FINITE || noSpotLogs >= (final ? 2 : 1)) return;
        noSpotLogs++;
        console.log(
            'FINITE_NO_SPOT ' +
                JSON.stringify({
                    reason,
                    tick: s.tick(),
                    player: pos(),
                    hp: hp(),
                    newBankKinds,
                    npcs: (st()?.nearbyNpcs ?? []).slice(0, 32).map(n => ({
                        id: n.id,
                        index: n.index,
                        name: n.name,
                        x: n.x,
                        z: n.z,
                        distance: n.distance,
                        reachable: n.reachable,
                        options: n.optionsWithIndex?.slice(0, 6),
                        eligible: finiteFoodSpotAllowed(n, true),
                    })),
                }),
        );
    };

    const end = (ok: boolean, why: string): never => {
        const ticks = now();
        const p = pos();
        const tries = cooked + burnt;
        const detail =
            (FINITE
                ? `foodTarget=${FINITE.target} singleKind=${FINITE.singleKind ?? false} bankedTrout=${newBankKinds.trout} bankedSalmon=${newBankKinds.salmon} netCaught=${netCaught} flyCaught=${flyCaught} catchCap=${FINITE.catchCap} `
                : '') +
            `ticks=${ticks} caught=${caught} cooked=${cooked} burnt=${burnt} burnPct=${((100 * burnt) / Math.max(1, tries)).toFixed(1)} banked=${banked} bankFish=${bankFish} given=${given} ` +
            `foodPerKTicks=${((1000 * banked) / Math.max(1, ticks)).toFixed(1)} cooking=${cook0}->${cook()} fishXp=${fishXp() - fishXp0} packs=${packs} cycles=${cycles} kills=${kills} feathersGot=${feathersGot} ` +
            `fishTicks=${fishTicks} cookTicks=${cookTicks} walkTicks=${walkTicks} bankTicks=${bankTicks} chickenTicks=${chickenTicks} giveTicks=${giveTicks} idleTicks=${idleTicks} spotWaits=${spotWaits} reclicks=${reclicks} ` +
            `events=${events} eats=${eats} feathers=${countItems(s, FEATHER)} packCooked=${cookedInPack()} hp=${hp()} hpMin=${hpMin} died=${died} at=${p?.worldX},${p?.worldZ},${p?.level}`;
        const finalLine = ok ? detail : `${why} ${detail} last=${lastFail}`;
        throw new FishcookEnd({
            ok,
            detail: finalLine,
            banked,
            ticks,
            summary: { caught, cooked, burnt, banked, bankFish, given, ticks, died, hpMin },
        });
    };

    const over = () => stop() || died || (!!FINITE && finiteHurt) || now() >= TICKS || isFileStopped();

    const walk = async (points: Pt[]): Promise<boolean> => {
        const w0 = s.tick();
        try {
            const [gx, gz, gtol] = points[points.length - 1]!;
            let left = points.map(([x, z, tol]) => ({ x, z, tol }));
            for (let i = 0; i < 3 && !died && !(FINITE && over()); i++) {
                const p = pos();
                if (p && cheb({ x: gx, z: gz }, p) <= gtol + 1) return true;
                const r = await walkPath(await sessionWalker(s), left, {
                    stop: () => died || (!!FINITE && over()),
                    ...(FINITE ? { maxTicks: Math.max(1, Math.min(600, TICKS - now())) } : {}),
                });
                if (!r.ok) {
                    lastFail = `walk ${r.detail}`;
                    await waitTicks(s, 1);
                }
                left = left.slice(Math.min(r.next, left.length - 1));
            }
            const p = pos();
            return !died && !!p && cheb({ x: gx, z: gz }, p) <= gtol + 1;
        } finally {
            walkTicks += s.tick() - w0;
        }
    };

    const go = async (points: Pt[], where: string) => {
        if (points === BANK_TO_FLY && (over() || (FINITE && finiteWork().done))) return;
        if (!(await walk(points))) end(false, `walk ${where}`);
        if (FINITE && (points === BANK_TO_FLY || points === BANK_TO_NET)) lastCatchTick = s.tick();
    };

    const eatIfLow = async (): Promise<boolean> => {
        if (FINITE) return false;
        if (hp() >= 5) return false;
        const f = inv().find(i => /^(trout|salmon|cooked chicken)$/i.test(i.name) && edible(i));
        if (!f) return false;
        const e0 = s.tick();
        const r = await s.bot.eatFood(f);
        if (r.success) eats++;
        else lastFail = `eat:${r.message}`;
        if (s.tick() === e0) await waitTicks(s, 1);
        return true;
    };

    const troll = async (): Promise<boolean> => {
        const t = (st()?.nearbyNpcs ?? []).find((n: any) => /river troll/i.test(n.name) && n.distance <= 10);
        if (!t) return false;
        events++;
        await eatIfLow();
        await walk([[FLY_SPOT.x - 14, FLY_SPOT.z + 8, 2]]);
        await waitTicks(s, 3);
        return true;
    };

    const cookAll = async () => {
        if (cookable().length === 0) return;
        await go(TO_FIRE, 'to fireplace');
        const c0 = s.tick();
        try {
            const waitMode = cookMode === 'wait';
            let stall = 0;
            const raw0 = countItems(s, RAW_ANY);
            const burnt0 = countItems(s, BURNT);
            let rawPrev = raw0;
            while (cookable().length > 0 && stall < 12 && !died && !(FINITE && over()) && (!FINITE || finiteWork().cook)) {
                if (randomEventsOf(s)?.busy()) {
                    await waitTicks(s, 1);
                    continue;
                }
                const fire = (st()?.nearbyLocs ?? []).find((l: any) => /^fireplace$/i.test(l.name) && l.x === FIREPLACE.x && l.z === FIREPLACE.z) as any;
                if (!fire) {
                    lastFail = 'no fireplace';
                    stall++;
                    await waitTicks(s, 1);
                    continue;
                }
                const preferred = FINITE ? finiteFoodPreferredRaw(FINITE, newBankKinds, packKinds(), rawKinds()) : undefined;
                const items = cookable().sort(
                    (a, b) =>
                        (preferred === undefined ? 0 : Number(b.id === preferred) - Number(a.id === preferred)) ||
                        (NEED[b.name.toLowerCase()] ?? 0) - (NEED[a.name.toLowerCase()] ?? 0),
                );
                const item = items[0]!;
                // OpLocUHandler.ts:68 calls clearPendingAction()->closeModal() synchronously, so skip redundant closeModal.
                await s.direct({ type: 'useItemOnLoc', itemSlot: item.slot, x: fire.x, z: fire.z, locId: fire.id, reason: 'SDK' });
                if (waitMode) {
                    for (let i = 0; i < 5 && countItems(s, RAW_ANY) >= rawPrev && !died; i++) await waitTicks(s, 1);
                } else {
                    await waitTicks(s, 1);
                }
                const raw = countItems(s, RAW_ANY);
                if (raw < rawPrev) stall = 0;
                else stall++;
                rawPrev = raw;
            }
            if (stall >= 12) {
                if (FINITE) end(false, 'finite cooking no progress');
                console.log(`WARN cooking stalled: ${lastFail}`);
            }
            const b = countItems(s, BURNT) - burnt0;
            burnt += b;
            cooked += raw0 - countItems(s, RAW_ANY) - b;
        } finally {
            cookTicks += s.tick() - c0;
        }
        console.log(`COOK cooked=${cooked} burnt=${burnt} cooking=${cook()} t=${now()}`);
    };

    const chickenTrip = async (feathers: number, raw: number) => {
        await go(FLY_TO_CHICKENS, 'to chickens');
        const k0 = s.tick();
        const f0 = countItems(s, FEATHER);
        try {
            while (!over() && s.tick() - k0 < CHICKEN_CAP && (countItems(s, FEATHER) < feathers || countItems(s, /^raw chicken$/i) < raw)) {
                if (randomEventsOf(s)?.busy()) {
                    await waitTicks(s, 1);
                    continue;
                }
                if (await eatIfLow()) continue;
                const wantRaw = countItems(s, /^raw chicken$/i) < raw && invLen() < 28;
                const loot = (st()?.groundItems ?? [])
                    .filter(
                        (g: any) =>
                            g.distance <= 8 &&
                            g.reachable !== false &&
                            (FEATHER.test(g.name) || (wantRaw && /^raw chicken$/i.test(g.name))),
                    )
                    .sort((a: any, b: any) => a.distance - b.distance)[0] as any;
                if (loot && (FEATHER.test(loot.name) ? true : invLen() < 28)) {
                    const n0 = countItems(s, new RegExp(`^${loot.name}$`, 'i'));
                    await s.direct({ type: 'pickupItem', x: loot.x, z: loot.z, itemId: loot.id, reason: 'SDK' });
                    await waitUntil(s, () => countItems(s, new RegExp(`^${loot.name}$`, 'i')) > n0, {
                        timeoutTicks: Math.min(12, loot.distance + 3),
                    });
                    continue;
                }
                const me = pos();
                const c = (st()?.nearbyNpcs ?? [])
                    .filter(
                        (n: any) =>
                            CHICKEN.test(n.name) &&
                            n.reachable !== false &&
                            (n.hp ?? 1) > 0 &&
                            me &&
                            Math.max(Math.abs(n.x - CHICKENS.x), Math.abs(n.z - CHICKENS.z)) <= 10,
                    )
                    .sort((a: any, b: any) => a.distance - b.distance)[0] as any;
                if (!c) {
                    idleTicks++;
                    await waitTicks(s, 1);
                    continue;
                }
                const op = c.optionsWithIndex?.find((o: any) => /^attack$/i.test(o.text))?.opIndex;
                if (op === undefined) {
                    await waitTicks(s, 1);
                    continue;
                }
                await s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: op, reason: 'SDK' });
                const gone = await waitUntil(s, x => !(x?.nearbyNpcs ?? []).some((n: any) => n.index === c.index && (n.hp ?? 1) > 0), {
                    timeoutTicks: 20,
                });
                if (gone) {
                    kills++;
                    await waitUntil(s, x => (x?.groundItems ?? []).some((g: any) => FEATHER.test(g.name) && g.distance <= 8), {
                        timeoutTicks: 1,
                    });
                }
            }
        } finally {
            chickenTicks += s.tick() - k0;
            feathersGot += Math.max(0, countItems(s, FEATHER) - f0);
            console.log(`CHICKENS kills=${kills} feathers=${countItems(s, FEATHER)} raw=${countItems(s, /^raw chicken$/i)} t=${now()}`);
        }
        if (cookable().length) {
            await go(CHICKENS_TO_FIRE, 'chickens to fireplace');
            await cookAll();
        }
    };

    const readCourierStatus = () => {
        if (!/^[A-Za-z0-9_ -]{1,12}$/.test(GIVE_TO)) return undefined;
        return readStatusRow(GIVE_TO, ROOT);
    };

    const handOff = async (waitFor: number) => {
        const who = new RegExp(`^${GIVE_TO.replace(/[^a-zA-Z0-9 _-]/g, '')}$`, 'i');
        const near = () =>
            (!TARGETED_COLLECTION || cookCourierReady(readCourierStatus(), GIVE_TO, s.name, Date.now(), true)) &&
            (st()?.nearbyPlayers ?? []).some((p: any) => who.test(p.name) && p.distance <= 12);
        const g0 = s.tick();
        try {
            if (!near() && waitFor > 0) await waitUntil(s, () => near() || isFileStopped(), { timeoutTicks: waitFor });
            if (!near()) return;
            const o = await openDraynorBankFast();
            if (!o.success) {
                lastFail = `bank:${o.message}`;
                return;
            }
            const food = ['Trout', 'Salmon']
                .map(name => s.sdk.findBankItem(new RegExp(`^${name}$`, 'i')))
                .filter(b => !!b && b.count > 0)
                .map(b => ({ id: b!.id, amount: -1 }));
            if (food.length) {
                const w = await withdrawManyFast(s, food, { asNote: true });
                if (!w.ok) lastFail = `withdraw note food: ${JSON.stringify(w.withdrawn)}`;
            }
            await s.bot.closeBank();
            const notes = inv().filter(i => COOKED.test(i.name) && !edible(i));
            const n = sumCounts(notes);
            if (n === 0) {
                lastFail = 'no notes to give';
                return;
            }
            if (!cfg.deps?.sendHandoff) throw Error('fishcook GIVE_TO requires deps.sendHandoff');
            const server = serverFromEnv(readFileSync(resolveBotEnvPath(s.name, ROOT), 'utf8'));
            const delivered = await cfg.deps.sendHandoff(
                s,
                GIVE_TO,
                server,
                notes.map(i => ({ id: i.id, count: i.count })),
                () =>
                    s.bot.trade(who, {
                        give: notes.map(i => ({ item: new RegExp(`^${i.name}$`, 'i'), amount: i.count })),
                        timeout: 60_000,
                        retryOnBusy: false,
                    }),
            );
            given += delivered;
            console.log(`MILESTONE gave ${delivered} verified food t=${now()}`);
        } finally {
            giveTicks += s.tick() - g0;
        }
    };

    const restockFeathersFromShop = async () => {
        if (over() || EXTERNAL_REFILL || FINITE) return;
        console.log('MILESTONE restocking feathers from Gerrant\'s shop (Port Sarim)...');
        const p = pos();
        if (!p || cheb(FC_BANK, p) > 4) await go(FIRE_TO_BANK, 'to Draynor bank');
        if (countItems(s, /^coins$/i) < 200) {
            const o = await openDraynorBankFast();
            if (o.success) {
                const coinsBank = s.sdk.findBankItem(/^coins$/i);
                if (coinsBank && coinsBank.count > 0) {
                    await withdrawFast(s, coinsBank, Math.min(2000, coinsBank.count));
                }
                await fundFishingTool(s, FINITE ? 5 : 25, !FINITE);
                await s.bot.closeBank();
            }
        }
        const shopCheck = opportunisticShopDecision({
            account: s.name,
            shop: "Gerrant's Fishy Business.",
            itemId: 314,
            ticksSaved: 150,
            detourTicks: 90,
        });
        if (!shopCheck.visit || (countItems(s, /^coins$/i) < 10 && countItems(s, /^raw (shrimps|anchovies)$/i) === 0)) {
            console.log(shopCheck.visit ? 'WARN no coins to buy feathers; falling back to chickens' : 'MILESTONE Gerrant observed empty via SHOP_SEEN; falling back to chickens');
            await chickenTrip(FEATHER_FILL, 0);
            await go(CHICKENS_TO_FIRE, 'from chicken refill to fireplace');
            await go(FIRE_TO_BANK, 'from chicken refill to Draynor bank');
            return;
        }
        await go(BANK_TO_SARIM, 'to Gerrant at Port Sarim');
        const sh = await s.bot.openShop(/^gerrant$/i);
        if (sh.success) {
            const f0 = countItems(s, FEATHER);
            await buyFishingSupplies(s, 1000);
            await s.bot.closeShop();
            const bought = countItems(s, FEATHER) - f0;
            feathersGot += bought;
            console.log(`MILESTONE bought ${bought} feathers from Gerrant! Total held: ${countItems(s, FEATHER)}`);
        } else {
            lastFail = `openShop: ${sh.message}`;
        }
        await go(SARIM_TO_BANK, 'back to Draynor bank');
    };

    const fastDirect = hasDirectChannel(s);
    const openDraynorBankFast = async (): Promise<{ success: boolean; message?: string }> => {
        if (st()?.bank?.isOpen) return { success: true };
        const p = pos();
        const nearBank = !!p && p.level === 0 && cheb(FC_BANK, p) <= 6;
        if (fastDirect && nearBank) {
            if (st()?.modalOpen) await dismissDialogs(s, over, 64, { waitForClose: true });
            if (await tryOpenBankerNpc(s as any, { targetBank: FC_BANK, boundsRadius: 6, maxDistance: 2, requireObservation: !!s.bankObservation, timeoutTicks: 4, stop: over })) {
                return { success: true };
            }
        }
        if (fastDirect && typeof s.sdk.sendInteractLoc === 'function') {
            const p = pos();
            const nearBank = !!p && p.level === 0 && cheb(FC_BANK, p) <= 6;
            if (nearBank) {
                const pick = findBankBooth(s, undefined, 6);
                if (pick?.op) {
                    await dismissDialogs(s, over);
                    const reply = await s.sdk.sendInteractLoc(pick.loc.x, pick.loc.z, pick.loc.id, pick.op.opIndex);
                    if (reply.success) {
                        const genBefore = s.bankObservation?.()?.generation ?? -1;
                        await waitUntil(
                            s,
                            () =>
                                over() ||
                                !!st()?.dialog?.isOpen ||
                                (!!st()?.bank?.isOpen && (!s.bankObservation || (s.bankObservation()?.generation ?? -1) > genBefore)),
                            { timeoutTicks: 8 },
                        );
                        if (st()?.bank?.isOpen) return { success: true };
                    }
                }
            }
        }
        if (fastDirect) {
            await dismissDialogs(s, over);
            const res = await ensureFreshBankOpen(s, { waitObservation: !!s.bankObservation, stop: over, timeoutTicks: 8 });
            if (res.ok) return { success: true };
        }
        return openBankFast(s, { targetBank: FC_BANK, boundsRadius: 6, timeoutTicks: 12, stop: over });
    };
    const closeDraynorBankFast = async () => {
        if (!st()?.bank?.isOpen) return;
        if (fastDirect) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (await waitUntil(s, () => over() || !st()?.bank?.isOpen, { timeoutTicks: 2 })) return;
        }
        if (st()?.bank?.isOpen) await s.bot.closeBank();
    };

    const bankTrip = async () => {
        await go(FIRE_TO_BANK, 'to Draynor bank');
        const b0 = s.tick();
        try {
            const o = await openDraynorBankFast();
            if (!o.success) {
                if (FINITE) end(false, 'finite bank open failed');
                lastFail = `bank:${o.message}`;
                await waitTicks(s, 1);
                return;
            }
            const finiteDeposit = FINITE ? { food: cookedInPack(), banked } : null;
            const KEEP = TICK3 ? /^(fly fishing rod|feather|coins|knife|logs)$/i : /^(fly fishing rod|feather|coins)$/i;
            const depEntries = [...new Map(inv().filter(i => !KEEP.test(i.name)).map(i => [i.id, i])).values()];
            let batchDone = false;
            if (fastDirect && depEntries.length > 0) {
                const countId = (id: number) => countById(inv(), id);
                const obs0 = s.bankObservation?.();
                if (!FINITE || obs0) {
                    const gen0 = obs0?.generation ?? -1;
                    const snap = depEntries.map(item => ({
                        item,
                        cooked: COOKED.test(item.name),
                        before: countId(item.id),
                        bankBefore: obs0 ? countById(obs0.items, item.id) : undefined,
                    }));
                    const depRes = await depositItemsBatchFast(
                        s,
                        snap.map(x => ({ id: x.item.id, amount: -1, name: x.item.name })),
                        { stop: over, timeoutTicks: 6 },
                    );
                    const bankCountOf = (obs: ReturnType<NonNullable<typeof s.bankObservation>>, id: number) =>
                        obs ? countById(obs.items, id) : -1;
                    const confirmedDelta = (x: (typeof snap)[number]) => {
                        const packDelta = x.before - countId(x.item.id);
                        if (packDelta <= 0) return 0;
                        if (obs0) {
                            const cur = s.bankObservation?.();
                            if (!cur || cur.generation <= gen0) return 0;
                            return bankCountOf(cur, x.item.id) - (x.bankBefore ?? 0) === packDelta ? packDelta : 0;
                        }
                        return packDelta;
                    };
                    const changedSettled = () => {
                        const changed = snap.filter(x => countId(x.item.id) < x.before);
                        if (changed.length === 0) return true;
                        if (!obs0) return true;
                        const cur = s.bankObservation?.();
                        return (
                            !!cur &&
                            cur.generation > gen0 &&
                            changed.every(x => !x.cooked || bankCountOf(cur, x.item.id) - (x.bankBefore ?? 0) === x.before - countId(x.item.id))
                        );
                    };
                    const allReconciled = () =>
                        snap.every(x => countId(x.item.id) === 0 && (!x.cooked || confirmedDelta(x) === x.before));
                    if (depRes.ok) {
                        if (!allReconciled()) await waitUntil(s, () => over() || allReconciled(), { timeoutTicks: 6 });
                    } else if (snap.some(x => countId(x.item.id) < x.before) && !changedSettled()) {
                        await waitUntil(s, () => over() || changedSettled(), { timeoutTicks: 6 });
                    }
                    for (const x of snap) {
                        if (!x.cooked) continue;
                        const credited = confirmedDelta(x);
                        if (credited > 0) {
                            banked += credited;
                            if (x.item.id === 333) newBankKinds.trout += credited;
                            if (x.item.id === 329) newBankKinds.salmon += credited;
                        }
                    }
                    if (allReconciled()) batchDone = true;
                }
            }
            if (!batchDone) {
                const toDeposit = [...new Set(inv().filter(i => !KEEP.test(i.name)).map(i => i.name as string))];
                for (const name of toDeposit) {
                    const re = new RegExp(`^${name}$`, 'i');
                    const before = countItems(s, re);
                    if (before === 0) continue;
                    if (COOKED.test(name)) {
                        const ids = [...new Set(inv().filter(i => re.test(i.name)).map(i => i.id))];
                        for (const id of ids) {
                            const deposited = await depositObserved(s, { id, name });
                            banked += deposited;
                            if (id === 333) newBankKinds.trout += deposited;
                            if (id === 329) newBankKinds.salmon += deposited;
                        }
                    } else {
                        const d = await depositFast(s, re, -1);
                        if (!d.success) lastFail = `deposit ${name}:${d.message}`;
                    }
                }
            }
            if (finiteDeposit && (cookedInPack() !== 0 || banked - finiteDeposit.banked !== finiteDeposit.food)) {
                end(false, 'finite cooked deposit unresolved');
            }
            bankFish = ['Trout', 'Salmon'].reduce((n, name) => n + (s.sdk.findBankItem(new RegExp(`^${name}$`, 'i'))?.count ?? 0), 0);
            packs++;
            console.log(`BANK pack=${packs} banked=${banked} bankFish=${bankFish} t=${now()}`);
            const fInBank = s.sdk.findBankItem(FEATHER);
            if (!FINITE && fInBank && fInBank.count > 0 && countItems(s, FEATHER) < 100) {
                if (fastDirect) {
                    await withdrawItemsBatchFast(s, [{ id: fInBank.id, amount: -1, name: FEATHER, asNote: false }], { stop: over, timeoutTicks: 6 });
                } else {
                    await withdrawFast(s, fInBank, -1);
                }
            }
            await closeDraynorBankFast();
        } finally {
            bankTicks += s.tick() - b0;
        }
        if (GIVE_TO) await handOff(0);
        if (countItems(s, FEATHER) < 50) await restockFeathersFromShop();
    };

    const trainNetFishing = async () => {
        console.log(`MILESTONE Training Fishing from ${fish()} to 20 with Small fishing net at Draynor coast...`);
        const p = pos();
        if (!p || cheb(FC_BANK, p) > 4) await go(FLY_TO_BANK, 'to Draynor bank');
        let o = await openDraynorBankFast();
        if (FINITE && !o.success) end(false, 'finite net bank unavailable');
        if (o.success) {
            await depositAllFast(s, [/^(fly fishing rod|raw chicken|cooked chicken|burnt chicken|trout|salmon|burnt fish)$/i]);
            if (countItems(s, /^small fishing net$/i) === 0) {
                const netInBank = s.sdk.findBankItem(/^small fishing net$/i);
                if (netInBank) await withdrawFast(s, netInBank, 1);
            }
            await leaveBank(s);
        }
        if (FINITE && countItems(s, /^small fishing net$/i) === 0) end(false, 'finite food requires owned small fishing net');
        if (countItems(s, /^small fishing net$/i) === 0) {
            console.log('Buying small fishing net at Port Sarim...');
            await go(BANK_TO_SARIM, 'to Gerrant');
            const sh = await s.bot.openShop(/^gerrant$/i);
            if (FINITE && !sh.success) end(false, 'finite rod shop unavailable');
            if (sh.success) {
                await s.bot.buyFromShop(/^small fishing net$/i, 1);
                await s.bot.closeShop();
            }
            await go(SARIM_TO_BANK, 'back to Draynor');
        }
        await bankShut(s);
        if (countItems(s, /^small fishing net$/i) === 0) end(false, 'no small fishing net');
        let stall = 0;
        let activeNet: { index: number; x: number; z: number } | undefined;
        while (!over() && fish() < 20 && (!FINITE || finiteFoodCanCatch(FINITE, netCaught, flyCaught, 'net'))) {
            if (FINITE && s.tick() - lastCatchTick > FINITE.noProgressTicks) end(false, 'finite net no progress');
            if (randomEventsOf(s)?.busy()) {
                activeNet = undefined;
                await waitTicks(s, 1);
                continue;
            }
            if (await eatIfLow()) {
                activeNet = undefined;
                continue;
            }
            if (s.sdk.getDialog()?.isOpen || st()?.interface?.isOpen) {
                activeNet = undefined;
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            if (invLen() >= 28) {
                activeNet = undefined;
                await go(NET_TO_BANK, 'to Draynor bank');
                const ob = await openBankFast(s, { targetBank: FC_BANK, boundsRadius: 6, timeoutTicks: 12, stop: over });
                if (FINITE && !ob.ok) end(false, 'finite net deposit bank unavailable');
                if (ob.ok) {
                    await depositAllFast(s, [/^raw (shrimps|anchovies)$/i]);
                    if (countItems(s, /^raw (shrimps|anchovies)$/i) > 0) await depositAllFast(s, [/^raw (shrimps|anchovies)$/i]);
                    if (fastDirect) {
                        await s.direct({ type: 'closeModal', reason: 'SDK' });
                        await waitUntil(s, () => over() || !st()?.bank?.isOpen, { timeoutTicks: 2 });
                    }
                    if (st()?.bank?.isOpen) await s.bot.closeBank();
                }
                if (fish() >= 20) break;
                await go(BANK_TO_NET, 'to Draynor net spot');
                continue;
            }
            const curPos = pos();
            if (!curPos || cheb(NET_STAND, curPos) > 4) {
                activeNet = undefined;
                await go(BANK_TO_NET, 'to Draynor net spot');
            }
            const wiz = (st()?.nearbyNpcs ?? []).some((n: any) => /dark wizard/i.test(n.name) && n.distance <= 4);
            if (wiz) {
                activeNet = undefined;
                lastFail = 'dark wizard near net spot';
                await walk([[3093, 3228, 1]]);
                await waitUntil(s, () => over() || !(st()?.nearbyNpcs ?? []).some((n: any) => /dark wizard/i.test(n.name) && n.distance <= 4), {
                    timeoutTicks: 3,
                });
                continue;
            }
            const sp = (st()?.nearbyNpcs ?? [])
                .filter(
                    (n: any) =>
                        /fishing spot/i.test(n.name) &&
                        !WHIRLPOOL.has(n.id) &&
                        n.z <= 3228 &&
                        n.optionsWithIndex?.some((op: any) => /^net$/i.test(op.text)),
                )
                .sort((a: any, b: any) => a.distance - b.distance)[0] as any;
            if (!sp) {
                activeNet = undefined;
                stall++;
                if (stall % 5 === 0) await walk([[NET_STAND.x, NET_STAND.z, 1]]);
                await waitTicks(s, 1);
                continue;
            }
            stall = 0;
            const netOp = sp.optionsWithIndex.find((op: any) => /^net$/i.test(op.text))?.opIndex ?? 1;
            const invBefore = invLen();
            const sameNet = !!activeNet && activeNet.index === sp.index && activeNet.x === sp.x && activeNet.z === sp.z;
            if (!sameNet) {
                await s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: netOp, reason: 'SDK' });
                activeNet = { index: sp.index, x: sp.x, z: sp.z };
            }
            let idleNet = 0;
            for (let t = 0; t < 12 && !over() && fish() < 20; t++) {
                await waitTicks(s, 1);
                if (s.sdk.getDialog()?.isOpen || st()?.interface?.isOpen) {
                    activeNet = undefined;
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    break;
                }
                if (invLen() > invBefore || invLen() >= 28) break;
                if (!(st()?.nearbyNpcs ?? []).some((n: any) => n.index === sp.index && n.x === sp.x && n.z === sp.z)) {
                    activeNet = undefined;
                    break;
                }
                if ((pos()?.animId ?? -1) !== -1) idleNet = 0;
                else if (++idleNet >= (sp.distance <= 1 ? 3 : 6)) {
                    activeNet = undefined;
                    break;
                }
            }
        }
        if (FINITE && fish() < 20) end(false, 'finite net bootstrap budget/stop');
        console.log(`MILESTONE Fishing reached ${fish()}! Transitioning to fly fishing...`);
        await go(NET_TO_BANK, 'to Draynor bank');
        o = await openDraynorBankFast();
        if (FINITE && !o.success) end(false, 'finite bank unavailable');
        if (o.success) {
            await depositFast(s, /^small fishing net$/i, 1);
            await depositAllFast(s, [/^raw (shrimps|anchovies)$/i]);
            const rodItem = s.sdk.findBankItem(ROD);
            const fItem = s.sdk.findBankItem(FEATHER);
            await withdrawManyFast(s, [
                ...(rodItem ? [{ id: rodItem.id, amount: 1 }] : []),
                ...(!FINITE && fItem ? [{ id: fItem.id, amount: -1 }] : []),
            ]);
            await fundFishingTool(s, FINITE ? 5 : 25, !FINITE);
            await s.bot.closeBank();
        }
        if (countItems(s, FEATHER) < 200) await restockFeathersFromShop();
    };

    try {
        console.log(
            `FISHCOOK ticks=${TICKS} cooking=${cook()} fishing=${s.sdk.getSkill('Fishing')?.baseLevel} feathers=${countItems(s, FEATHER)} rod=${slotOf(ROD) !== undefined} giveTo=${GIVE_TO || '-'} handoffOnly=${HANDOFF_ONLY}`,
        );
        if (HANDOFF_ONLY) {
            if (!GIVE_TO) end(false, 'HANDOFF_ONLY needs GIVE_TO');
            const p = pos();
            if (p && cheb(FC_BANK, p) > 4) await go(FIRE_TO_BANK, 'to Draynor bank');
            await handOff(WAIT);
            end(given > 0, 'no hand-off');
        }
        if (FINITE) {
            const p = pos();
            if (
                !finiteFoodEntryPosition(p) ||
                !p ||
                !Number.isSafeInteger(p.combatLevel) ||
                p.combatLevel < 29 ||
                !Number.isSafeInteger(initialLife) ||
                !Number.isSafeInteger(initialRespawns) ||
                initialHp < 27 ||
                hp() !== (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) ||
                cook() < 25
            ) {
                end(false, 'finite food needs audited Draynor/Lumbridge combat29 fullHP27 Cooking25 entry');
            }
            if (inv().some(i => [317, 318, 321, 322, 335, 336, 331, 332, 333, 334, 329, 330, 379, 380].includes(i.id))) {
                end(false, 'finite food requires clean raw/cooked entry pack');
            }
            if (cheb(FC_BANK, p!) > 4) await go(FLY_TO_BANK, 'finite Lumbridge entry to Draynor bank');
            if (!(await openDraynorBankFast()).success) end(false, 'finite food entry bank unavailable');
            const f = s.sdk.findBankItem(FEATHER);
            const heldFeathers = countItems(s, FEATHER);
            if (heldFeathers + (f?.count ?? 0) < FINITE.flyCap) end(false, 'finite food missing owned feather budget');
            if (heldFeathers > FINITE.flyCap) await depositFast(s, FEATHER, heldFeathers - FINITE.flyCap);
            if (heldFeathers < FINITE.flyCap) await withdrawFast(s, FEATHER, FINITE.flyCap - heldFeathers);
            if (countItems(s, FEATHER) !== FINITE.flyCap) end(false, 'finite feather withdrawal unobserved');
            if (!countItems(s, ROD) && !s.sdk.findBankItem(ROD) && countItems(s, /^coins$/i) + (s.sdk.findBankItem(/^coins$/i)?.count ?? 0) < 5) {
                end(false, 'finite food missing5 coins for rod');
            }
            if (fish() < 20 && !countItems(s, /^small fishing net$/i) && !s.sdk.findBankItem(/^small fishing net$/i)) {
                end(false, 'finite food requires owned small fishing net');
            }
            await s.bot.closeBank();
            lastCatchTick = s.tick();
        }
        if (EXTERNAL_REFILL && (fish() < 20 || cook() < 25)) end(false, 'external refill requires Fishing20 and Cooking25');
        if (fish() < 20) await trainNetFishing();
        if (slotOf(ROD) === undefined) {
            const o = await openDraynorBankFast();
            if (FINITE && !o.success) end(false, 'finite bank unavailable');
            if (o.success) {
                await withdrawFast(s, ROD, 1);
                await fundFishingTool(s, FINITE ? 5 : 25, !FINITE);
                await leaveBank(s);
            }
            if (slotOf(ROD) === undefined && (countItems(s, /^coins$/i) >= 5 || countItems(s, /^raw (shrimps|anchovies)$/i) > 0)) {
                console.log('MILESTONE buying fly fishing rod at Port Sarim');
                await go(BANK_TO_SARIM, 'to Gerrant');
                const sh = await s.bot.openShop(/^gerrant$/i);
                if (FINITE && !sh.success) end(false, 'finite rod shop unavailable');
                if (sh.success) {
                    await buyFishingSupplies(s, FINITE ? 0 : Math.max(0, 200 - countItems(s, FEATHER)));
                    if (FINITE && countItems(s, ROD) !== 1) end(false, 'finite rod purchase unobserved');
                    await s.bot.closeShop();
                }
                await go(SARIM_TO_BANK, 'back to Draynor');
            }
            await bankShut(s);
        }
        if (slotOf(ROD) === undefined) end(false, 'no fly fishing rod');
        const KEEP_FLY = TICK3 ? /^(fly fishing rod|feather|coins|knife|logs)$/i : /^(fly fishing rod|feather|coins)$/i;
        if (inv().some(i => !KEEP_FLY.test(i.name) && !RAW_FISH.test(i.name))) {
            console.log('MILESTONE cleaning up unneeded starter/junk items at Draynor bank');
            const p = pos();
            if (p && cheb(FC_BANK, p) > 4) await go(FIRE_TO_BANK, 'to Draynor bank for cleanup');
            const o = await openDraynorBankFast();
            if (FINITE && !o.success) end(false, 'finite bank unavailable');
            if (o.success) {
                const cleanupItems = [...new Map(inv().filter(i => !KEEP_FLY.test(i.name)).map(i => [i.id, i])).values()];
                let cleanupDone = cleanupItems.length === 0;
                if (fastDirect && cleanupItems.length > 0) {
                    const depRes = await depositItemsBatchFast(
                        s,
                        cleanupItems.map(item => ({ id: item.id, amount: -1, name: item.name })),
                        { stop: over, timeoutTicks: 6 },
                    );
                    cleanupDone = depRes.ok && !inv().some(i => !KEEP_FLY.test(i.name));
                }
                if (!cleanupDone) await depositAllFast(s, inv().filter(i => !KEEP_FLY.test(i.name)).map(i => i.id));
                await closeDraynorBankFast();
            }
            if (!FINITE) await go(BANK_TO_FLY, 'back to Lumbridge river');
        }
        if (FINITE) await go(BANK_TO_FLY, 'finite initial safe river route');
        let chain: { index: number } | null = null;
        let stillAnim = 0;
        let lastCourierTrip = -1e9;
        const courierWaiting = () => {
            if (!GIVE_TO || s.tick() - lastCourierTrip < 600) return false;
            return cookCourierReady(readCourierStatus(), GIVE_TO, s.name, Date.now(), TARGETED_COLLECTION);
        };
        while (!over() && caught < MAX_CATCHES && (!FINITE || !finiteWork().done)) {
            if (FINITE) {
                if (s.tick() - lastCatchTick > FINITE.noProgressTicks) {
                    logNoSpot('finite fly no progress', true);
                    end(false, 'finite fly no progress');
                }
                const work = finiteWork();
                if (!work.fish || !finiteFoodCanCatch(FINITE, netCaught, flyCaught, 'fly')) {
                    await cookAll();
                    await bankTrip();
                    lastCatchTick = s.tick();
                    if (finiteWork().done) break;
                    if (!finiteFoodCanCatch(FINITE, netCaught, flyCaught, 'fly')) break;
                    await go(BANK_TO_FLY, 'finite refill trip');
                    chain = null;
                    lastCatchTick = s.tick();
                    continue;
                }
            }
            if (randomEventsOf(s)?.busy()) {
                idleTicks++;
                await waitTicks(s, 1);
                continue;
            }
            if (await eatIfLow()) continue;
            if (await troll()) continue;
            if (courierWaiting()) {
                lastCourierTrip = s.tick();
                console.log(`MILESTONE courier waiting at Draynor t=${now()}`);
                await cookAll();
                await bankTrip();
                await handOff(150);
                await go(BANK_TO_FLY, 'back to the river');
                chain = null;
                continue;
            }
            const feathers = countItems(s, FEATHER);
            if (cook() < 15 && cookable().length === 0 && invLen() <= 20) {
                await chickenTrip(Math.max(feathers, FEATHER_MIN), 8);
                await go(FIRE_TO_FLY, 'back to the river');
                continue;
            }
            if (feathers < (FINITE ? 1 : FEATHER_MIN)) {
                if (countItems(s, RAW_FISH) > 0 || cookedInPack() > 0) {
                    await cookAll();
                    await bankTrip();
                    await go(BANK_TO_FLY, 'back to the river');
                    continue;
                }
                if (EXTERNAL_REFILL || FINITE) break;
                await restockFeathersFromShop();
                await go(BANK_TO_FLY, 'back to the river');
                continue;
            }
            if (invLen() >= 28) {
                await cookAll();
                await bankTrip();
                await go(BANK_TO_FLY, 'back to the river');
                chain = null;
                continue;
            }
            const f0 = s.tick();
            const raw0 = countItems(s, RAW_FISH);
            const sp = (st()?.nearbyNpcs ?? [])
                .filter((n: any) => finiteFoodSpotAllowed(n, !!FINITE))
                .sort((a: any, b: any) => a.distance - b.distance)[0] as any;
            if (!sp) {
                logNoSpot('no allowed lure NPC');
                const p = pos();
                if (!p || cheb(FLY_SPOT, p) > 3) await walk([[FLY_SPOT.x, FLY_SPOT.z, 1]]);
                else if (++noSpot > 5 && countItems(s, RAW_FISH) > 0) {
                    noSpot = 0;
                    spotWaits++;
                    await cookAll();
                    await bankTrip();
                    await go(BANK_TO_FLY, 'back to the river');
                    chain = null;
                    continue;
                } else if (noSpot > 5 && invLen() <= 18) {
                    noSpot = 0;
                    spotWaits++;
                    if (feathers < 50) await restockFeathersFromShop();
                    else {
                        idleTicks++;
                        await waitTicks(s, 2);
                    }
                    chain = null;
                    continue;
                } else {
                    idleTicks++;
                    await waitTicks(s, 1);
                }
                fishTicks += s.tick() - f0;
                continue;
            }
            noSpot = 0;
            const lure = sp.optionsWithIndex.find((o: any) => LURE.test(o.text)).opIndex;
            if (s.sdk.getDialog()?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (sp.distance > 1) {
                activeFishingIndex = sp.index;
                await s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: lure, reason: 'SDK' });
                await waitUntil(s, () => ((st()?.nearbyNpcs ?? []).find((n: any) => n.index === sp.index)?.distance ?? 99) <= 1, {
                    timeoutTicks: 10,
                });
                chain = { index: sp.index };
            } else {
                const knife = slotOf(/^knife$/i);
                const log = slotOf(/^logs$/i);
                if (TICK3 && knife !== undefined && log !== undefined) {
                    activeFishingIndex = sp.index;
                    await Promise.all([
                        s.direct({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log, reason: 'SDK' }),
                        s.direct({ type: 'clickComponent', componentId: make1, reason: 'SDK' }),
                        s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: lure, reason: 'SDK' }),
                    ]);
                    cycles++;
                    await waitTicks(s, 1);
                    if (!over()) {
                        await s.direct({ type: 'closeModal', reason: 'SDK' });
                        await waitTicks(s, 2);
                    }
                } else {
                    stillAnim = (pos()?.animId ?? -1) === -1 ? stillAnim + 1 : 0;
                    if (chain?.index !== sp.index || stillAnim >= 2) {
                        activeFishingIndex = sp.index;
                        await s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: lure, reason: 'SDK' });
                        chain = { index: sp.index };
                        stillAnim = 0;
                        reclicks++;
                    }
                    await waitTicks(s, 1);
                }
            }
            caught += Math.max(0, countItems(s, RAW_FISH) - raw0);
            fishTicks += s.tick() - f0;
        }
        if (FINITE && finiteWork().done) {
            end(finiteFoodExitReady(FINITE, finiteWork().done, netCaught, flyCaught, over(), pos()), 'finite exact food output');
        }
        if (died) end(false, 'died');
        if (FINITE && over()) end(false, finiteHurt ? 'finite damage/death guard' : 'finite tick/stop budget');
        if (isFileStopped()) end(false, 'stopped');
        if (cookable().length > 0 || chain !== null) {
            const rawAtLimit = countItems(s, RAW_FISH);
            await go(TO_FIRE, 'final cooking checkpoint');
            caught += Math.max(0, countItems(s, RAW_FISH) - rawAtLimit);
            await cookAll();
        }
        await bankTrip();
        if (FINITE) return end(finiteFoodExitReady(FINITE, finiteWork().done, netCaught, flyCaught, over(), pos()), 'finite food target/catch budget');
        return end(true, 'ticks');
    } catch (e) {
        if (e instanceof FishcookEnd) {
            return {
                ok: e.outcome.ok,
                kind: e.outcome.ok ? 'completed' : 'failed',
                detail: e.outcome.detail,
                delta: { elapsedTicks: e.outcome.ticks },
                recoverable: !e.outcome.ok,
                summary: e.outcome.summary,
                resultLine: e.outcome.detail,
            };
        }
        throw e;
    } finally {
        off();
    }
}

// ---------------------------------------------------------------------------
// 6. Unified Fishing Session & CLI
// ---------------------------------------------------------------------------
function parseVillageOrder(cfg: NormalizedGatherConfig): VillageOrder {
    const rawPath = cfg.args[0];
    if (rawPath && rawPath.startsWith('{')) return JSON.parse(rawPath) as VillageOrder;
    if (rawPath && existsSync(rawPath)) return JSON.parse(readFileSync(rawPath, 'utf8')) as VillageOrder;
    const method = ((cfg.spot === 'riverBait' || resolveSetting(cfg, 'VILLAGE_METHOD') === 'riverBait') ? 'riverBait' : 'fly') as 'fly' | 'riverBait';
    const mode = (resolveSetting(cfg, 'VILLAGE_MODE') ?? (cfg.handling === 'drop' ? 'DROP_RAW' : cfg.handling === 'cook' ? 'COOK_AND_BANK' : 'COOK_AND_BANK')) as VillageMode;
    return {
        method,
        mode,
        target: cfg.target?.count ?? Number(resolveSetting(cfg, 'TARGET') ?? 10),
        batch: Number(resolveSetting(cfg, 'BATCH') ?? 10),
        reserve: Number(resolveSetting(cfg, 'RESERVE') ?? 0),
        cap: cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'CAP') ?? 3000),
        returnTicks: Number(resolveSetting(cfg, 'RETURN_TICKS') ?? 400),
        xpRate: Number(resolveSetting(cfg, 'FISHING_XP_RATE') ?? 25),
    };
}

export const KARAMBWANJI_LAKE = { x: 2801, z: 3009, level: 0 } as const;
export const KARAMBWAN_POINT = { x: 2901, z: 3113, level: 0 } as const;
export const SHILO_FISH_BANK = { x: 2852, z: 2955, level: 0 } as const;
export function inShiloVillage(x: number, z: number, level: number) {
    return level === 0 && x >= 2800 && x <= 2885 && z >= 2940 && z <= 3005;
}
export const SHILO_RIVER_SPOT = { x: 2848, z: 2970, level: 0 } as const;
export const SHILO_ROD_SHOP = { x: 2870, z: 2972, level: 0 } as const;
export const SHILO_SOUTH_ANCHORS = [
    { x: 2826, z: 2969, level: 0 },
    { x: 2855, z: 2977, level: 0 },
    { x: 2838, z: 2974, level: 0 },
] as const;
export const DRAYNOR_FISH_BANK = { x: 3092, z: 3243, level: 0 } as const;

const SHILO_AXE_IDS = [1359, 1357, 1355, 1353, 1351] as const;

function shiloSpotCandidates(s: BotWorldState, method: FishMethod, radius: number): NearbyNpc[] {
    const p = FISH_PROFILES[method];
    const ids = fishSpotIds(method);
    const tier = (z: number) => (z <= 2973 ? 0 : z <= 2974 ? 1 : 2);
    return s.nearbyNpcs
        .filter(
            n =>
                ids.includes(n.id) &&
                n.reachable !== false &&
                n.distance <= radius &&
                n.optionsWithIndex.some(o => o.opIndex === p.op && o.text.toLowerCase() === p.label.toLowerCase()),
        )
        .sort((a, b) => tier(a.z) - tier(b.z) || a.distance - b.distance);
}

/**
 * Pick a Shilo fly/bait fishing spot. With `cost` (path steps to a tile next to the spot, null when no path), the spot
 * with the fewest path steps wins: a north-bank spot 9 tiles away in a straight line is a walk of about 40 tiles around
 * the river (route chain 50252742357 seed 8, t30211). Without `cost`, or on equal cost, south-bank spots (z <= 2973)
 * come first, then west-north (z <= 2974), then north-bank, each by distance.
 */
export function pickShiloFishSpot(s: BotWorldState, method: FishMethod, radius = 40, cost?: (spot: NearbyNpc) => number | null): NearbyNpc | undefined {
    const list = shiloSpotCandidates(s, method, radius);
    if (!cost || list.length < 2) return list[0];
    // A spot next to the player costs 0 steps (findPath has no path to the tile the player stands on).
    const me = s.player;
    const next = me && list.find(n => Math.abs(n.x - me.worldX) + Math.abs(n.z - me.worldZ) === 1);
    if (next) return next;
    return list.map(n => ({ n, c: cost(n) ?? Infinity })).sort((a, b) => a.c - b.c)[0]!.n;
}

/**
 * Why a walk to a Shilo spot should stop now: 'moved' when the target is in view at another tile, or a spot in view
 * whose path cost plus `margin` is under the steps the walk still has. Route chain 50252742357 seed 8 walked 15 more
 * ticks to a north-bank spot after a south-bank spot 10 tiles away came into view.
 */
export function shiloWalkRedirect(
    s: BotWorldState,
    method: FishMethod,
    target: { index: number; x: number; z: number },
    remaining: number,
    cost: (spot: NearbyNpc) => number | null,
    margin = 2,
): NearbyNpc | 'moved' | undefined {
    const seen = s.nearbyNpcs.find(n => n.index === target.index);
    if (seen && (seen.x !== target.x || seen.z !== target.z)) return 'moved';
    for (const n of shiloSpotCandidates(s, method, 40)) {
        if (n.index === target.index || n.distance - 1 + margin >= remaining) continue;
        const c = cost(n);
        if (c !== null && c + margin < remaining) return n;
    }
    return undefined;
}

/** The steps left of a walk to a spot, in the measure the spot picker compares spots with, when it has one. */
export const shiloWalkSteps = (pickerSteps: number | undefined, walkerSteps: number) => Math.min(pickerSteps ?? walkerSteps, walkerSteps);

/** Conservative feather requirement for Shilo fly fishing to `untilLevel` (worst-case 1,250 XP/trout) or `amount`. */
export function shiloNeededFeathers(fishingXp: number, untilLevel?: number, amount = 4000): number {
    if (untilLevel !== undefined) {
        const remXp = Math.max(0, xpForLevel(untilLevel) - fishingXp);
        return remXp <= 0 ? 0 : Math.max(1, Math.ceil(remXp / 1250) + 10);
    }
    return Math.max(1, amount);
}

/**
 * The fewest feathers Shilo fly fishing to `untilLevel` can use: every catch a salmon (70 XP, 1,750 at 25x). A pack with
 * fewer runs out for sure; a pack with more can reach the level, as about half the catches are salmon. Route chain
 * 50247987017 caught 553-563 fish for the 665 feathers shiloNeededFeathers asks.
 */
export function shiloLeastFeathers(fishingXp: number, untilLevel?: number, amount = 4000): number {
    if (untilLevel !== undefined) {
        const remXp = Math.max(0, xpForLevel(untilLevel) - fishingXp);
        return Math.ceil(remXp / 1750);
    }
    return Math.max(1, amount);
}

// The early Shilo route starts Cooking before Gertrude and Chompy pay their XP.
// Allow 40 failed trout cooks at the Catherby range. Count actual banked species
// at each deposit, including stock on a resumed trip (cooking_generic.dbrow, 25x).
export function shiloCookingShort(cookingXp: number, trout: number, salmon: number): number {
    if (cookingXp >= xpForLevel(99)) return 0;
    const remaining = xpForLevel(99) - cookingXp + 40 * 1750 - trout * 1750 - salmon * 2250;
    return Math.max(0, Math.ceil(remaining / 1750));
}

/**
 * Cooking beside the Shilo river (FISH_COOK_FIRE=1): a full pack of raw fish is cooked on a fire of a banked log at the
 * spot, in place of the walk to the bank and the later Catherby range trips. A fire and a range cook at the
 * same rate and the same 3 ticks a fish (cooking.rs2 cook_item p_delay(1)); a fire burns 100 to 199 ticks, a pack takes
 * at most 66. Bench: extra:fish-cook-shilo-fire against extra:fish-cook-shilo-bank.
 */
/** Logs of one load. The food of the last fire of a load goes to the bank and the food of the others is dropped, so the
 * load sets the food that the later quests find there (finished runs ate 200 to 265 of about 510 banked fish). */
export const RIVER_FIRE_LOAD = 2;
/** The cart from Shilo (at most 200) and the boat from Brimhaven (30), with a margin for a second fare. */
const SHILO_EXIT_COINS = 300;
/** Rod, feathers, knife, reset log and tinderbox. */
const RIVER_KIT_SLOTS = 5;
/** At Firemaking 43 the light roll (stat_random 64, 512) always passes. */
const RIVER_FIRE_LEVEL = 43;
export const RIVER_COOKED = [333, 329] as const;
const RIVER_BURNT = 343;

/** The log the bank holds the most of, among the logs that are no knife reset log. */
export function riverFireLog(bank: readonly { id: number; count: number }[], firemaking: number): number | undefined {
    if (firemaking < RIVER_FIRE_LEVEL) return undefined;
    return Object.keys(BURN_LOGS).map(Number)
        .filter(id => canBurn(id, firemaking) && countById(bank, id) > 0)
        .sort((a, b) => countById(bank, b) - countById(bank, a))[0];
}

/** Raw fish still to cook for Cooking 99 when every cook is a trout. */
export const riverCooksLeft = (cookingXp: number) => Math.max(0, Math.ceil((xpForLevel(99) - cookingXp) / 1750));

/** Logs for the next load: each log lit frees a slot, so `n` logs cook the packs of 28 - kit - n to 28 - kit - 1 fish. */
export function riverFireLogs(cooksLeft: number, owned: number, load = RIVER_FIRE_LOAD): number {
    const most = Math.min(owned, load);
    for (let n = 1; n <= most; n++) {
        let fish = 0;
        for (let left = n; left >= 1; left--) fish += 28 - RIVER_KIT_SLOTS - left;
        if (fish >= cooksLeft) return cooksLeft > 0 ? n : 0;
    }
    return most;
}

/**
 * The one stand tile of each Shilo spot (fishing_movement.enum 0_44_46_*; the river blocks the other three sides). A
 * fire burns for 100-199 ticks, and on one of these tiles it closes a spot that a school can move to in that time.
 */
const SHILO_STAND_TILES: ReadonlySet<string> = new Set([
    '2822,2968', '2834,2975', '2835,2975', '2836,2970', '2841,2970', '2850,2977', '2857,2972', '2860,2977', '2862,2971', '2869,2978',
]);

/** The tile to light on at Shilo (planFireTile). A stand tile is never lit. */
export function planRiverFire(
    me: { x: number; z: number },
    spot: { x: number; z: number } | undefined,
    blocked: (x: number, z: number) => boolean,
    radius = 2,
) {
    return planFireTile({ me, spot, blocked, keepFree: SHILO_STAND_TILES, radius });
}

/** The log and the tinderbox of a pack that a stopped run left at the river, before any bank is open. */
export function riverFirePack(pack: readonly { id: number; count: number }[], firemaking: number, cooking: number): number | undefined {
    // Salmon needs Cooking 25.
    if (cooking < 25 || countById(pack, RIVER_TINDERBOX) < 1) return undefined;
    return riverFireLog(pack, firemaking);
}

/** Close an open bank via fast direct closeModal with BotActions.closeInterface/closeBank fallback. */
async function closeSessionBank(s: Session, fastDirect: boolean, over: () => boolean): Promise<void> {
    if (!s.sdk.getState()?.bank?.isOpen) return;
    if (fastDirect) {
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        if (await waitUntil(s, () => over() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 2 })) return;
    }
    if (!s.sdk.getState()?.bank?.isOpen) return;
    const bot = s.bot as { closeBank?: () => Promise<unknown>; closeInterface?: () => Promise<unknown> };
    if (typeof bot.closeInterface === 'function') await bot.closeInterface();
    else if (typeof bot.closeBank === 'function') await bot.closeBank();
    await waitUntil(s, () => over() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 });
}

/** Walk Shilo river bank anchors (west-south first, then north bank only if south spots are absent). */
export async function searchShiloFishing(s: Session, method: FishMethod, pass: number, stop: () => boolean): Promise<boolean> {
    if (pass >= SHILO_SOUTH_ANCHORS.length || stop()) return false;
    const st = s.sdk.getState();
    if (st && pickShiloFishSpot(st, method, 40)) return true;
    const target = SHILO_SOUTH_ANCHORS[pass]!;
    const res = await walkPath(await sessionWalker(s), [{ x: target.x, z: target.z, tol: 1 }], { maxTicks: 80, stop });
    return res.ok && !stop();
}

/**
 * The ticks of a Shilo fishing run split by what the account did: walks (travel), bank work (open, deposit,
 * withdraw, close) and the fishing loop (packages/core/src/tick-split.ts). The rest of the run (kit, feathers) is
 * `ticks` less the three parts.
 */
export type ShiloTickPart = 'walk' | 'bank' | 'fish' | 'cook';
export function shiloTickSplit(clock: () => number) {
    return tickSplit<ShiloTickPart>(['walk', 'bank', 'fish', 'cook'], clock);
}

/** The RESULT text of a Shilo fishing run: the walk, bank and fish ticks show where a trip's ticks went. */
export function shiloResultLine(r: {
    method: string; ok: boolean; level: number; banked: number; bankedByProduct: Readonly<Record<number, number>>;
    target: string | number; trips: number; ticks: number; split: Readonly<Record<Exclude<ShiloTickPart, 'cook'>, number>>; failure?: string;
    river?: { cooked: number; burnt: number; fires: number; food: number; ticks: number };
}): string {
    const { walk, bank, fish } = r.split;
    return `shilo_${r.method} ok=${r.ok} level=${r.level} banked=${r.banked} trout=${r.bankedByProduct[335] ?? 0} salmon=${r.bankedByProduct[331] ?? 0}`
        + ` target=${r.target} trips=${r.trips} ticks=${r.ticks} walkTicks=${walk} bankTicks=${bank} fishTicks=${fish}`
        + ` otherTicks=${Math.max(0, r.ticks - walk - bank - fish - (r.river?.ticks ?? 0))}`
        + `${r.river ? ` cooked=${r.river.cooked} burnt=${r.river.burnt} fires=${r.river.fires} food=${r.river.food} cookTicks=${r.river.ticks}` : ''}${r.failure ? ` failure=${r.failure}` : ''}`;
}

/** Banked Shilo 3-tick fly/bait fishing: keeps trout/salmon in Shilo bank with optional Lumbridge feather/kit prep. */
export async function runShiloFlyFishing(
    s: Session,
    method: 'fly' | 'riverBait',
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<GatherOutcome> {
    const rawTarget =
        cfg.target?.count ??
        (cfg.args[1] !== undefined && /^[0-9]+$/.test(cfg.args[1]) ? Number(cfg.args[1]) : undefined) ??
        resolveSetting(cfg, 'AMOUNT') ??
        resolveSetting(cfg, 'TARGET_COUNT') ??
        resolveSetting(cfg, 'BATCH_UNITS');
    const rawUntilLevel =
        cfg.target?.level ??
        (resolveSetting(cfg, 'FISH_UNTIL_LEVEL') ?? resolveSetting(cfg, 'TARGET_LEVEL')
            ? Number(resolveSetting(cfg, 'FISH_UNTIL_LEVEL') ?? resolveSetting(cfg, 'TARGET_LEVEL'))
            : undefined);
    const untilLevel = rawUntilLevel !== undefined && Number.isFinite(rawUntilLevel) ? rawUntilLevel : undefined;
    const target = rawTarget !== undefined ? Number(rawTarget) : untilLevel !== undefined ? 4000 : 24;
    const cap =
        cfg.target?.capTicks ??
        (cfg.args[2] !== undefined && /^[0-9]+$/.test(cfg.args[2]) ? Number(cfg.args[2]) : undefined) ??
        Number(resolveSetting(cfg, 'CAP') ?? 12000);
    if (!Number.isSafeInteger(target) || target < 1 || !Number.isSafeInteger(cap) || cap < 1) {
        throw Error(`invalid shilo ${method} fishing target/cap`);
    }
    if (untilLevel !== undefined && (!Number.isSafeInteger(untilLevel) || untilLevel < 1 || untilLevel > 99)) {
        throw Error(`invalid shilo ${method} target level`);
    }
    const profile = FISH_PROFILES[method];
    // Feathers come from chickens or Fernahei; fishing bait (riverBait) comes only from Fernahei.
    const usesFeathers = (profile.bait as number) === FISH_PROFILES.fly.bait;
    const start = s.tick();
    const used = () => s.tick() - start;
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const firstPlayer = s.sdk.getState()?.player;
    const over = () => ended || stop() || sessionDied(firstPlayer, s.sdk.getState()?.player) || used() >= cap;
    const pos = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const fishHeld = () => profile.products.reduce((n, id) => n + held(id), 0);
    const freeSpace = () => 28 - inv().length;
    const bankItems = () => s.sdk.getState()?.bank?.items ?? [];
    const bankObsItems = () => s.bankObservation?.()?.items ?? bankItems();
    const bankCount = (id: number) => countById(bankObsItems(), id);
    const fishingLevel = () => s.sdk.getSkill('Fishing')?.baseLevel ?? s.sdk.getSkill('Fishing')?.level ?? 0;
    const fishingXp = () => s.sdk.getSkillXp('Fishing') ?? 0;

    await waitUntil(s, () => over() || (!!pos() && fishingLevel() > 0), { timeoutTicks: 20 });
    const startLevel = fishingLevel();
    const forCooking = method === 'fly' && untilLevel === 99 && resolveSetting(cfg, 'FISH_COOK_99') === '1';
    let cookingShort = 0;
    const reached = () => untilLevel !== undefined && fishingLevel() >= untilLevel && !cookingShort;
    if (untilLevel !== undefined && startLevel >= untilLevel && !forCooking) {
        const msg = `refused: already at target Fishing ${startLevel}/${untilLevel}`;
        return { ok: true, kind: 'completed', detail: msg, delta: { elapsedTicks: used() }, recoverable: false, resultLine: msg };
    }
    if (startLevel < profile.level) {
        const msg = `no fishing progress: ${method} requires Fishing ${profile.level}, observed ${startLevel}`;
        return { ok: false, kind: 'refused', detail: msg, delta: { elapsedTicks: used() }, recoverable: false, resultLine: msg };
    }

    const preserveKnifeReset = resolveSetting(cfg, 'FISH_KNIFE') !== '0' && FISH_KNIFE_RESET[method] !== null;
    const autoFeathers = resolveSetting(cfg, 'FISH_FEATHERS_AUTO') !== '0';
    const xpRate = Number(resolveSetting(cfg, 'FISHING_XP_RATE') ?? 25);
    const progressTicks = Number(resolveSetting(cfg, 'PROGRESS_TICKS') ?? 420);
    const fastDirect = hasDirectChannel(s);
    const COINS_ID = 995;

    const inShilo = (p = pos()) => !!p && inShiloVillage(p.worldX, p.worldZ, p.level);
    let cachedWalker: ReturnType<typeof sessionWalker> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    const split = shiloTickSplit(() => s.tick());
    const travel = (to: { x: number; z: number; level: number }, label: string) => split.time('walk', () => travelUntimed(to, label));
    const travelUntimed = async (to: { x: number; z: number; level: number }, label: string) => {
        if (over()) throw Error(`shilo ${method} stopped before travel to ${label}`);
        const p = pos();
        if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 2) return;
        // AIO injects the retry wrapper. Keep the village walker inside it so
        // every full pack can cross the river without a fresh world search.
        const local = inShilo(p) && inShiloVillage(to.x, to.z, to.level);
        const walkVillage = async () => walkPath(await getWalker(), [{ x: to.x, z: to.z, tol: 1 }], { maxTicks: 85, stop: over });
        if (cfg.deps?.walkTargetPersist) {
            const res = await cfg.deps.walkTargetPersist(s, to, undefined, local ? walkVillage : undefined);
            if (!res.ok) throw Error(`shilo ${method} walk to ${label} failed: ${res.detail ?? res.reason ?? 'unreachable'}`);
            return;
        }
        if (local) {
            const res = await walkVillage();
            if (res.ok) return;
        } else if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 25) {
            const res = await walkPath(await getWalker(), [{ x: to.x, z: to.z, tol: 1 }], { stop: over });
            if (res.ok) return;
        }
        const world = await getWorld();
        const res = await goTo(s, world, to, accountOf(s));
        if (!res.ok) throw Error(`shilo ${method} route to ${label} failed: ${res.detail ?? 'unreachable'}`);
    };

    const openShiloBank = (targetBank: { x: number; z: number; level: number } = SHILO_FISH_BANK) => split.time('bank', () => openShiloBankUntimed(targetBank));
    const openShiloBankUntimed = async (targetBank: { x: number; z: number; level: number }) => {
        if (s.sdk.getState()?.bank?.isOpen && (!s.bankObservation || !!s.bankObservation())) return;
        if (fastDirect) {
            await dismissDialogs(s, over);
            if (
                await tryOpenBankerNpc(s as any, {
                    targetBank,
                    boundsRadius: 4,
                    maxDistance: 2,
                    requireObservation: !!s.bankObservation,
                    timeoutTicks: 4,
                    stop: over,
                })
            ) {
                return;
            }
        }
        await ensureSessionBankOpen(s, over, 15, `shilo ${method}`);
    };

    const closeBank = () => split.time('bank', () => closeSessionBank(s, fastDirect, over));

    const withdrawBatch = (reqs: readonly { id: number; amount: number }[]) => split.time('bank', () => withdrawBatchUntimed(reqs));
    const withdrawBatchUntimed = async (reqs: readonly { id: number; amount: number }[]) => {
        const todo = reqs.filter(r => r.amount > 0);
        if (!todo.length) return;
        if (!fastDirect) {
            for (const req of todo) {
                const row = bankItems().find(i => i.id === req.id);
                const before = held(req.id);
                if (!row || bankCount(req.id) < req.amount) throw Error(`next acquisition: item ${req.id} needs ${req.amount}, bank holds ${bankCount(req.id)}`);
                if (!(await withdrawFast(s, row, req.amount, { asNote: false })).success) throw Error(`shilo ${method}: withdraw item ${req.id} refused`);
                await waitUntil(s, () => over() || held(req.id) >= before + req.amount, { timeoutTicks: 10 });
            }
            return;
        }
        const snap = todo.map(req => {
            const row = bankItems().find(i => i.id === req.id);
            if (!row || bankCount(req.id) < req.amount) throw Error(`next acquisition: item ${req.id} needs ${req.amount}, bank holds ${bankCount(req.id)}`);
            return { ...req, before: held(req.id) };
        });
        const res = await withdrawItemsBatchFast(
            s,
            snap.map(req => ({ id: req.id, amount: req.amount, asNote: false })),
            { stop: over, timeoutTicks: 10 },
        );
        const okAll = () => snap.every(req => held(req.id) >= req.before + req.amount);
        if (!res.ok || (!okAll() && !(await waitUntil(s, () => over() || okAll(), { timeoutTicks: 6 })))) {
            const failed = snap.find(req => held(req.id) < req.before + req.amount);
            if (failed) throw Error(`shilo ${method}: withdraw item ${failed.id} refused`);
        }
    };

    const depositFiltered = (retainIds: ReadonlySet<number>, protectSingleLog: boolean) => split.time('bank', () => depositFilteredUntimed(retainIds, protectSingleLog));
    const depositFilteredUntimed = async (retainIds: ReadonlySet<number>, protectSingleLog: boolean) => {
        const keepLogSlot = protectSingleLog ? protectedLogSlot(inv(), true) : undefined;
        if (fastDirect) {
            const reqs: { id: number; amount: number }[] = [];
            const seenIds = new Set<number>();
            for (const item of inv()) {
                if (retainIds.has(item.id)) continue;
                if (keepLogSlot !== undefined && item.id === NORMAL_LOGS) {
                    if (!seenIds.has(NORMAL_LOGS)) {
                        seenIds.add(NORMAL_LOGS);
                        const excess = held(NORMAL_LOGS) - 1;
                        if (excess > 0) reqs.push({ id: NORMAL_LOGS, amount: excess });
                    }
                    continue;
                }
                if (seenIds.has(item.id)) continue;
                seenIds.add(item.id);
                reqs.push({ id: item.id, amount: -1 });
            }
            if (!reqs.length) return;
            const depRes = await depositItemsBatchFast(s, reqs, { stop: over, timeoutTicks: 10 });
            const allCleared = reqs.every(r => (r.id === NORMAL_LOGS && keepLogSlot !== undefined ? held(NORMAL_LOGS) <= 1 : held(r.id) === 0));
            if (depRes.ok && allCleared) return;
        }
        for (const item of [...inv()]) {
            if (retainIds.has(item.id)) continue;
            if (keepLogSlot !== undefined && item.id === NORMAL_LOGS && item.slot === keepLogSlot) continue;
            const live = inv().find(i => i.id === item.id && i.slot === item.slot);
            if (!live) continue;
            if (keepLogSlot !== undefined && item.id === NORMAL_LOGS) {
                const beforeLogs = held(NORMAL_LOGS);
                if (beforeLogs > 1) {
                    const dep = await depositFast(s, live, 1);
                    if (dep.success) await waitUntil(s, () => over() || held(NORMAL_LOGS) < beforeLogs, { timeoutTicks: 10 });
                }
            } else {
                await depositObserved(s, live);
            }
        }
    };

    const keepFishingSet = new Set<number>([profile.tool, profile.bait]);
    if (preserveKnifeReset) keepFishingSet.add(KNIFE);

    let banked = 0;
    const bankedByProduct: Record<number, number> = {};
    let trips = 0;
    let failure = '';
    // Set at the first bank read when the account can cook at the river (FISH_COOK_FIRE=1).
    let river: { log: number; cooked: number; burnt: number; fires: number; food: number } | undefined;
    const riverWanted = forCooking && resolveSetting(cfg, 'FISH_COOK_FIRE') === '1';
    const noFireTiles = new Set<string>();
    const cookingXp = () => s.sdk.getSkillXp('Cooking') ?? 0;
    const cooksLeft = () => riverCooksLeft(cookingXp());
    const riverFood = () => inv().filter(i => (RIVER_COOKED as readonly number[]).includes(i.id) || i.id === RIVER_BURNT);
    const useRiver = (log: number) => {
        river = { log, cooked: 0, burnt: 0, fires: 0, food: 0 };
        keepFishingSet.add(log);
        keepFishingSet.add(RIVER_TINDERBOX);
    };
    const stockRiverFires = async () => {
        if (!riverWanted || cooksLeft() < 1) return;
        if (!river) {
            const log = riverFireLog([...bankObsItems()], s.sdk.getSkill('Firemaking')?.baseLevel ?? 0);
            // Salmon needs Cooking 25.
            const canCook = (s.sdk.getSkill('Cooking')?.baseLevel ?? 0) >= 25;
            if (log === undefined || !canCook || held(RIVER_TINDERBOX) + bankCount(RIVER_TINDERBOX) < 1) return;
            useRiver(log);
        }
        if (!river) return;
        const logs = riverFireLogs(cooksLeft(), held(river.log) + bankCount(river.log)) - held(river.log);
        await withdrawBatch([
            { id: RIVER_TINDERBOX, amount: held(RIVER_TINDERBOX) > 0 ? 0 : 1 },
            { id: river.log, amount: Math.min(logs, bankCount(river.log)) },
        ]);
    };

    const creditBankedDeposit = async (retainIds: ReadonlySet<number> = keepFishingSet) => {
        const beforeByProduct = new Map(profile.products.map(id => [id, held(id)]));
        const food = () => RIVER_COOKED.reduce((sum, id) => sum + held(id), 0);
        const foodBefore = food();
        try {
            await depositFiltered(retainIds, preserveKnifeReset);
            if (river) river.food += Math.max(0, foodBefore - food());
            if (forCooking) cookingShort = shiloCookingShort(cookingXp(), bankCount(335), bankCount(331));
            if (river) cookingShort = Math.min(cookingShort, cooksLeft());
        } finally {
            for (const id of profile.products) {
                const delta = Math.max(0, (beforeByProduct.get(id) ?? 0) - held(id));
                if (delta > 0) {
                    banked += delta;
                    bankedByProduct[id] = (bankedByProduct[id] ?? 0) + delta;
                }
            }
        }
    };

    const ensureShiloKit = async () => {
        let neededFeathers = shiloNeededFeathers(fishingXp(), untilLevel, target);
        const readyInPack =
            !(forCooking && startLevel >= 99) &&
            inShilo() &&
            held(profile.tool) >= 1 &&
            held(profile.bait) >= Math.min(1, neededFeathers) &&
            (!autoFeathers || held(profile.bait) >= neededFeathers) &&
            (!preserveKnifeReset || (held(KNIFE) >= 1 && held(NORMAL_LOGS) >= 1)) &&
            freeSpace() >= 1;
        if (readyInPack) return;

        // Open Shilo bank (or nearby bank if starting far outside Shilo) to inspect/withdraw owned kit.
        if (inShilo()) {
            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
        } else if (await tryOpenBankerNpc(s as any, { boundsRadius: 6, maxDistance: 6, requireObservation: !!s.bankObservation, timeoutTicks: 6, stop: over })) {
            // Opened nearby bank directly.
        } else if (findBankBooth(s, undefined, 12)) {
            await ensureSessionBankOpen(s, over, 15, `shilo ${method}`);
        } else {
            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
        }

        const prepKeep = new Set<number>([...keepFishingSet, COINS_ID, ...SHILO_AXE_IDS]);
        await creditBankedDeposit(prepKeep);
        if (forCooking && reached()) {
            await closeBank();
            return;
        }
        neededFeathers = Math.max(neededFeathers, cookingShort);

        const withdrawPlan: { id: number; amount: number }[] = [];
        if (held(profile.tool) < 1 && bankCount(profile.tool) >= 1) withdrawPlan.push({ id: profile.tool, amount: 1 });
        if (held(profile.bait) < neededFeathers && bankCount(profile.bait) > 0) {
            withdrawPlan.push({ id: profile.bait, amount: Math.min(neededFeathers - held(profile.bait), bankCount(profile.bait)) });
        }
        if (preserveKnifeReset && held(KNIFE) < 1 && bankCount(KNIFE) >= 1) withdrawPlan.push({ id: KNIFE, amount: 1 });
        if (preserveKnifeReset && held(NORMAL_LOGS) < 1 && bankCount(NORMAL_LOGS) >= 1) withdrawPlan.push({ id: NORMAL_LOGS, amount: 1 });
        if (withdrawPlan.length > 0) await withdrawBatch(withdrawPlan);

        let needMoreFeathers = autoFeathers && held(profile.bait) < neededFeathers;
        let needTool = held(profile.tool) < 1;
        const needKnife = preserveKnifeReset && held(KNIFE) < 1;
        const needLog = preserveKnifeReset && held(NORMAL_LOGS) < 1;

        const openFernaheiShop = async () => {
            await travel(SHILO_ROD_SHOP, 'Fernahei fishing shop');
            let shopOpen = !!s.sdk.getState()?.shop?.isOpen;
            for (let attempt = 0; attempt < 4 && !shopOpen; attempt++) {
                const npc = (s.sdk.getState()?.nearbyNpcs ?? []).find((n: any) => /^fernahei$/i.test(n.name ?? ''));
                const tradeOpt = npc?.optionsWithIndex?.find((o: any) => /trade/i.test(o.text ?? ''));
                if (npc && tradeOpt) {
                    if (npc.distance > 2) await travel({ x: npc.x, z: npc.z, level: 0 }, 'Fernahei');
                    await s.sdk.sendInteractNpc(npc.index, tradeOpt.opIndex);
                    await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 15 });
                    shopOpen = !!s.sdk.getState()?.shop?.isOpen;
                    if (shopOpen) break;
                }
                const sh = await s.bot.openShop(/^fernahei$/i);
                shopOpen = sh.success || !!s.sdk.getState()?.shop?.isOpen;
                if (!shopOpen && attempt === 3) throw Error(`shilo ${method}: Fernahei shop refused (${sh.message})`);
                if (!shopOpen) await waitTicks(s, 2);
            }
        };

        const buyFromFernahei = async (buyTool: boolean, targetFeathers: number, maxSpendCoins?: number) => {
            if (!buyTool && targetFeathers <= held(profile.bait)) return;
            await openFernaheiShop();
            const startCoins = held(COINS_ID);
            try {
                if (buyTool && held(profile.tool) < 1) {
                    const toolRe = method === 'fly' ? /^fly fishing rod$/i : /^fishing rod$/i;
                    await s.bot.buyFromShop(toolRe, 1);
                    if (held(profile.tool) < 1) throw Error(`shilo ${method}: fly fishing rod purchase unobserved`);
                }
                while (targetFeathers > held(profile.bait) && !over() && s.sdk.getState()?.shop?.isOpen) {
                    const row = (s.sdk.getState()?.shop?.shopItems ?? []).find((i: any) => (i.id === profile.bait || (usesFeathers && /^feather$/i.test(i.name ?? ''))) && i.count > 0);
                    const coins = held(COINS_ID);
                    // Feather shop value scales with shop_delta=20 up to a 5x surcharge (12 gp max at shop.rs2:185);
                    // keep 250 gp unspent so the Shilo cart fare (max 200 gp) remains available, and preserve
                    // the 21,000 gp downstream coin reserve when entering Shilo above that threshold.
                    const price = Math.max(1, row?.buyPrice ?? 12);
                    const cartSpendable = Math.max(0, coins - 250);
                    const budgetSpendable = maxSpendCoins === undefined ? cartSpendable : Math.max(0, maxSpendCoins - Math.max(0, startCoins - coins));
                    const spendable = Math.min(cartSpendable, budgetSpendable);
                    const maxUnitPrice = Math.max(price, 12);
                    if (!row || spendable < price || (freeSpace() <= 0 && held(profile.bait) === 0)) break;
                    let want = Math.min(targetFeathers - held(profile.bait), row.count, Math.floor(spendable / maxUnitPrice) || (spendable >= price ? 1 : 0));
                    if (want <= 0) break;
                    if (fastDirect) {
                        let sent = 0;
                        const before = held(profile.bait);
                        for (const chunk of [10, 5, 1] as const) {
                            while (want >= chunk && sent < 5) {
                                await s.direct({ type: 'shopBuy', slot: row.slot, amount: chunk, reason: 'SDK' });
                                want -= chunk;
                                sent++;
                            }
                        }
                        if (sent <= 0) break;
                        await waitUntil(s, () => over() || held(profile.bait) > before || held(COINS_ID) < coins, { timeoutTicks: PURCHASE_ARRIVE_TICKS });
                        if (held(profile.bait) <= before && held(COINS_ID) >= coins) break;
                    } else {
                        const res = await s.bot.buyFromShop(row, Math.min(50, want));
                        if (!res.success && !(res as { amountBought?: number }).amountBought) break;
                    }
                }
            } finally {
                await s.bot.closeShop().catch(() => undefined);
            }
        };

        if (needMoreFeathers || needTool || needKnife || needLog) {
            const missingFeathers = needMoreFeathers ? Math.max(0, neededFeathers - held(profile.bait)) : 0;
            const totalCoins = held(COINS_ID) + bankCount(COINS_ID);
            const routeCoinReserve = totalCoins > 21_000 ? 21_000 : 250;
            const maxFernaheiSpend = Math.max(0, totalCoins - routeCoinReserve);
            const fernaheiCoinNeed = (needTool ? 50 : 0) + Math.min(800, missingFeathers) * 12 + (missingFeathers > 0 ? 250 : 0);
            const cappedFernaheiNeed = Math.min(fernaheiCoinNeed, maxFernaheiSpend + (missingFeathers > 0 ? 250 : 0));
            const wantCoins = Math.max(needKnife || needLog ? 300 : 0, cappedFernaheiNeed);
            const extraReqs: { id: number; amount: number }[] = [];
            if (held(COINS_ID) < wantCoins && bankCount(COINS_ID) > 0) {
                extraReqs.push({ id: COINS_ID, amount: Math.min(wantCoins - held(COINS_ID), bankCount(COINS_ID)) });
            }
            if (needLog && !SHILO_AXE_IDS.some(id => held(id) > 0 || s.sdk.getEquipment().some(e => e.id === id))) {
                const axeId = SHILO_AXE_IDS.find(id => bankCount(id) > 0);
                if (axeId) extraReqs.push({ id: axeId, amount: 1 });
            }
            if (extraReqs.length > 0) await withdrawBatch(extraReqs);
            await closeBank();

            // Buy tool + up to 800 feathers at Fernahei right inside Shilo before falling back to Lumbridge chickens.
            const canBuyFeathersAtFernahei =
                needMoreFeathers &&
                held(COINS_ID) >= (needTool ? 50 : 0) + 260 &&
                maxFernaheiSpend >= (needTool ? 50 : 0) + 12;
            const coinsBeforeFernahei = held(COINS_ID);
            if ((inShilo() || (!needKnife && !needLog)) && (needTool || canBuyFeathersAtFernahei)) {
                await buyFromFernahei(needTool, canBuyFeathersAtFernahei ? neededFeathers : 0, maxFernaheiSpend);
                needTool = held(profile.tool) < 1;
                needMoreFeathers = autoFeathers && held(profile.bait) < neededFeathers;
            }

            if (needMoreFeathers && !usesFeathers) {
                // The retry gets only what the first purchase left of the budget, which protects the route reserve.
                const budgetLeft = Math.max(0, maxFernaheiSpend - Math.max(0, coinsBeforeFernahei - held(COINS_ID)));
                if (canBuyFeathersAtFernahei && held(profile.bait) < neededFeathers && budgetLeft > 0) await buyFromFernahei(false, neededFeathers, budgetLeft);
                if (held(profile.bait) < 1) {
                    throw Error(`shilo ${method}: fishing bait acquisition failed (${held(profile.bait)}/${neededFeathers}); Fernahei sells it for coins`);
                }
            } else if (needMoreFeathers && held(profile.bait) < Math.max(shiloLeastFeathers(fishingXp(), untilLevel, target), cookingShort)) {
                // The chicken pen is a Lumbridge trip. A pack short only of the worst case starts fishing: the run
                // goes to the pen only when it runs out (the restock below). Route chain 50247987017 seed 7 bought 648
                // of 665 feathers at Fernahei within the coin reserve, walked to the pen (about 550 ticks), then
                // caught 553 fish.
                const { runFeathers } = await import('./foraging');
                const fRes = await runFeathers(s, {
                    pen: '3229,3298',
                    target: neededFeathers,
                    ticks: Math.max(200, cap - used() - 300),
                    stop: over,
                    deps: cfg.deps,
                });
                if (!fRes.ok || held(profile.bait) < 1) {
                    throw Error(`shilo ${method}: strict feather acquisition failed (${held(profile.bait)}/${neededFeathers})`);
                }
            }
            if (needKnife && held(KNIFE) < 1) {
                await travel({ x: 3224, z: 3202, level: 0 }, 'lumbridge knife spawn');
                for (let tries = 0; tries < 8 && held(KNIFE) < 1 && !over(); tries++) {
                    const k = s.sdk.findGroundItem(/^knife$/i);
                    if (k) await s.bot.pickupItem(k);
                    await waitTicks(s, 2);
                }
                if (held(KNIFE) < 1) throw Error(`shilo ${method}: knife acquisition failed`);
            }
            if (needLog && held(NORMAL_LOGS) < 1) {
                await travel({ x: 3226, z: 3237, level: 0 }, 'lumbridge normal trees');
                for (let tries = 0; tries < 8 && held(NORMAL_LOGS) < 1 && !over(); tries++) {
                    if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                    const tree = (s.sdk.getState()?.nearbyLocs ?? [])
                        .filter(l => /^tree$/i.test(l.name) && l.distance <= 12 && l.reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)))
                        .sort((a, b) => a.distance - b.distance)[0];
                    if (!tree) {
                        await waitTicks(s, 2);
                        continue;
                    }
                    const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
                    await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
                    await waitUntil(s, () => over() || held(NORMAL_LOGS) >= 1, { timeoutTicks: 30 });
                }
                if (held(NORMAL_LOGS) < 1) throw Error(`shilo ${method}: normal log chop failed`);
            }
            if (needTool) {
                await buyFromFernahei(true, 0);
            }
            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
        } else if (!inShilo()) {
            await walkFromBank(s, () => travel(SHILO_FISH_BANK, 'shilo bank'));
            await openShiloBank(SHILO_FISH_BANK);
        }

        if (s.sdk.getState()?.bank?.isOpen) {
            await depositFiltered(keepFishingSet, preserveKnifeReset);
            await stockRiverFires();
            await closeBank();
        } else if (inv().some(i => !keepFishingSet.has(i.id) && !(preserveKnifeReset && i.id === NORMAL_LOGS)) || held(NORMAL_LOGS) > (preserveKnifeReset ? 1 : 0)) {
            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
            await depositFiltered(keepFishingSet, preserveKnifeReset);
            await stockRiverFires();
            await closeBank();
        }
    };

    const isFireAt = async () => {
        const { nativeHeatSources } = await import('../bank-artisan/cooking');
        return (x: number, z: number) => (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.x === x && l.z === z && nativeHeatSources().get(l.id) === 'fire');
    };
    /** Light one log beside the spot and cook the raw fish of the pack on it. False when no fire was lit. */
    const cookAtRiver = async (): Promise<boolean> => {
        const fire = river!;
        const t0 = s.tick();
        const fireAt = await isFireAt();
        const locAt = (x: number, z: number) => (s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === x && l.z === z);
        const lit = await lightRiverFire(s, {
            log: fire.log, over, fireAt, refused: noFireTiles,
            tile: (me, level) => {
                const st = s.sdk.getState();
                return planRiverFire(me, st ? pickShiloFishSpot(st, method, 40) : undefined, (x, z) => noFireTiles.has(`${x},${z}`) || tileKnownBlocked(level, x, z) || locAt(x, z));
            },
        });
        if (!lit) return false;
        fire.fires++;
        // The food of the last fire goes to the bank with the trip that follows; the food of the others is dropped.
        const last = () => held(fire.log) < 1 || (fishingLevel() >= (untilLevel ?? 99) && cooksLeft() <= fishHeld());
        const drops = () => (last() ? [] : riverFood().slice(0, USER_EVENT_CAP - 1)).map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' }));
        for (let miss = 0; miss < 3 && !over() && fishHeld() > 0 && cooksLeft() > 0;) {
            const loc = fireAt(lit.x, lit.z);
            const raw = inv().find(i => (profile.products as readonly number[]).includes(i.id));
            if (!loc || !raw) break;
            const before = fishHeld();
            const xp = cookingXp();
            // A drop clears the pending action, so the drops of the last cook go out before the next one.
            await Promise.all([...drops(), s.direct({ type: 'useItemOnLoc', itemSlot: raw.slot, x: loc.x, z: loc.z, locId: loc.id, reason: 'SDK' })]);
            await waitUntil(s, () => over() || fishHeld() < before, { timeoutTicks: 6 });
            if (fishHeld() < before) {
                miss = 0;
                if (cookingXp() > xp) fire.cooked++;
                else fire.burnt++;
            } else miss++;
        }
        // The last food stays in the pack: a drop that lands in the fishing loop reads as a changed pack there. The first
        // cook on the next fire drops it.
        cookingShort = cooksLeft();
        console.log(`RIVER_FIRE ${JSON.stringify({ at: lit, ticks: s.tick() - t0, cooked: fire.cooked, burnt: fire.burnt, logs: held(fire.log), cooksLeft: cookingShort })}`);
        return true;
    };

    try {
        // A run that goes on after a stop at the river holds its log and tinderbox, and has not seen a bank.
        const left = riverWanted && cooksLeft() > 0
            ? riverFirePack(inv(), s.sdk.getSkill('Firemaking')?.baseLevel ?? 0, s.sdk.getSkill('Cooking')?.baseLevel ?? 0) : undefined;
        if (left !== undefined) useRiver(left);
        await ensureShiloKit();
        if (!reached() && preserveKnifeReset && !hasKnifeAndLogs(inv())) {
            throw Error(`shilo ${method}: knife and normal log required for 3-tick reset`);
        }
        if (!reached() && held(profile.tool) < 1) throw Error(`next acquisition: tool ${profile.tool} required`);
        if (!reached() && held(profile.bait) < 1) throw Error(`next acquisition: bait ${profile.bait} required`);

        const fireAt = riverWanted ? await isFireAt() : undefined;
        // A fire blocks its tile, which the loaded collision map does not hold.
        const withFires = (level: number, x: number, z: number) => tileKnownBlocked(level, x, z) || !!fireAt?.(x, z);
        const baseDriver = createFishingDriver(s, over, withFires);
        const shiloDriver: FishDriver = {
            ...baseDriver,
            pickSpot: (st, m) => pickShiloFishSpot(st, m, 40, n => pickFishingApproachTile(s, n, withFires)?.steps ?? null),
            search: (pass, guard) => searchShiloFishing(s, method, pass, () => over() || guard()),
            stand: async (spot: NearbyNpc) => {
                const p = s.sdk.getState()?.player;
                if (!p) return false;
                if (Math.abs(p.worldX - spot.x) + Math.abs(p.worldZ - spot.z) === 1) return true;
                const adj = pickFishingApproachTile(s, spot, withFires);
                if (adj && adj.steps <= 15 && typeof s.direct === 'function') {
                    return baseDriver.stand!(spot);
                }
                const walker = await getWalker();
                const from = { x: p.worldX, z: p.worldZ };
                const ortho = [
                    { x: spot.x + 1, z: spot.z },
                    { x: spot.x - 1, z: spot.z },
                    { x: spot.x, z: spot.z + 1 },
                    { x: spot.x, z: spot.z - 1 },
                ]
                    .filter(t => !fireAt?.(t.x, t.z))
                    .map(t => ({ ...t, path: walker.plan(0, from, t) }))
                    .filter(t => t.path.length > 0 && t.path[t.path.length - 1]!.x === t.x && t.path[t.path.length - 1]!.z === t.z)
                    .sort((a, b) => a.path.length - b.path.length)[0];
                if (!ortho) return false;
                // Stop the walk when the spot moves or a spot with a shorter path comes into view; the caller picks again.
                // The picker prices the spots by findPath. With the walker's own length here, two spots whose prices lie
                // between the two lengths sent the walk back to the picker each time, and no tick passed.
                const planned = shiloWalkSteps(adj?.steps, expandPath(from, ortho.path).length);
                const perTick = (p.runEnergy ?? 0) >= 10 ? 2 : 1;
                let ticks = 0, why: NearbyNpc | 'moved' | undefined;
                const redirect = () => {
                    const st = s.sdk.getState();
                    if (!st) return false;
                    why = shiloWalkRedirect(st, method, spot, planned - perTick * ticks++, n => pickFishingApproachTile(s, n, withFires)?.steps ?? null);
                    return why !== undefined;
                };
                const walked = await walkPath(walker, [{ x: ortho.x, z: ortho.z, tol: 0 }], { maxTicks: 85, stop: () => over() || redirect() });
                if (why) console.log(`FISH_REPICK ${JSON.stringify({ from: { x: spot.x, z: spot.z }, why: why === 'moved' ? why : { x: why.x, z: why.z }, planned, ticks })}`);
                return walked.ok || why !== undefined;
            },
        };

        let cookedHere = false;
        while (!over() && banked < target && !reached()) {
            // Cooking is 99: the fish of the rest of the level are dropped in the knife cycle.
            const fishOnly = !!river && cooksLeft() < 1 && !cookingShort;
            if (freeSpace() < 1 && !(fishOnly && fishHeld() > 0)) {
                await travel(SHILO_FISH_BANK, 'shilo bank');
                await openShiloBank(SHILO_FISH_BANK);
                await creditBankedDeposit();
                await stockRiverFires();
                trips++;
                if (banked >= target || reached() || over()) {
                    await closeBank();
                    break;
                }
            }
            if (held(profile.bait) < 1) {
                if (fishHeld() > 0) {
                    await travel(SHILO_FISH_BANK, 'shilo bank');
                    await openShiloBank(SHILO_FISH_BANK);
                    await creditBankedDeposit();
                    trips++;
                }
                if (reached()) {
                    await closeBank();
                    break;
                }
                if (!autoFeathers || cap - used() < 400) {
                    await closeBank();
                    if (banked > 0 && untilLevel === undefined) break;
                    throw Error(`shilo ${method}: feathers exhausted at Fishing ${fishingLevel()}`);
                }
                if (!usesFeathers) {
                    await ensureShiloKit();
                    if (held(profile.bait) < 1) throw Error(`shilo ${method}: fishing bait restock unobserved`);
                    continue;
                }
                const remFeathers = Math.max(shiloNeededFeathers(fishingXp(), untilLevel, target - banked), cookingShort);
                if (!s.sdk.getState()?.bank?.isOpen) await openShiloBank(SHILO_FISH_BANK);
                if (held(COINS_ID) < 300 && bankCount(COINS_ID) > 0) {
                    await withdrawBatch([{ id: COINS_ID, amount: Math.min(400 - held(COINS_ID), bankCount(COINS_ID)) }]);
                }
                await closeBank();
                const { runFeathers } = await import('./foraging');
                await runFeathers(s, { pen: '3229,3298', target: remFeathers, ticks: Math.max(200, cap - used() - 300), stop: over, deps: cfg.deps });
                await travel(SHILO_FISH_BANK, 'shilo bank');
                await openShiloBank(SHILO_FISH_BANK);
                await depositFiltered(keepFishingSet, preserveKnifeReset);
                await closeBank();
                if (held(profile.bait) < 1) throw Error(`shilo ${method}: feather restock unobserved`);
            }

            const curSt = s.sdk.getState();
            const curSpot = curSt ? pickShiloFishSpot(curSt, method, 40) : undefined;
            // After a river fire the player stands at the river, with the spots in view.
            if (!curSpot || (curSpot.z > 2973 && !cookedHere)) {
                await travel(SHILO_RIVER_SPOT, 'shilo river');
            }
            const topUp = forCooking && fishingLevel() >= 99;
            const tripAmount = fishOnly ? Math.max(1, held(profile.bait)) : topUp ? Math.min(cookingShort, target - banked, freeSpace())
                : untilLevel !== undefined ? freeSpace() : Math.min(target - banked, freeSpace());
            if (tripAmount < 1) continue;
            const remainingTicks = Math.max(1, cap - used());
            const knife =
                preserveKnifeReset && hasKnifeAndLogs(inv())
                    ? { make1: componentId('skill_multi3:make1_a'), drop: fishOnly }
                    : undefined;
            try {
                await split.time('fish', () => runStagedFishing(shiloDriver, {
                    method,
                    amount: tripAmount,
                    cap: remainingTicks,
                    maxAttempts: Math.max(40, tripAmount * 4),
                    progressTicks,
                    xpRate,
                    ...(untilLevel !== undefined && !topUp ? { untilLevel } : {}),
                    knife,
                }));
            } catch (fishErr) {
                const msg = String(fishErr);
                const packFull = /fishing pack capacity before next native roll/i.test(msg) && fishHeld() > 0;
                const baitOut = /fishing bait exhausted/i.test(msg) && fishHeld() > 0;
                if (!packFull && !baitOut) throw fishErr;
            }
            if (fishOnly) continue;
            if (river && held(river.log) > 0 && fishHeld() > 0 && (await split.time('cook', cookAtRiver)) && !over()) {
                // The next pack cooks on the next log. Without one the trip banks the food and takes more logs.
                cookedHere = true;
                if (reached() || cooksLeft() < 1 || held(river.log) > 0) continue;
            }
            cookedHere = false;

            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
            await creditBankedDeposit();
            await stockRiverFires();
            trips++;
        }

        if (river) for (const id of [river.log, RIVER_TINDERBOX]) keepFishingSet.delete(id);
        if (!over() && (fishHeld() > 0 || (river && riverFood().length > 0))) {
            await travel(SHILO_FISH_BANK, 'shilo bank');
            await openShiloBank(SHILO_FISH_BANK);
            await creditBankedDeposit();
        }
        // The next row leaves Shilo from here: the cart and the Brimhaven boat take coins.
        if (river && !over() && s.sdk.getState()?.bank?.isOpen && held(COINS_ID) < SHILO_EXIT_COINS) {
            await withdrawBatch([{ id: COINS_ID, amount: Math.min(SHILO_EXIT_COINS - held(COINS_ID), bankCount(COINS_ID)) }]);
        }
        await closeBank();
    } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
    }

    const doneByLevel = untilLevel === undefined || reached();
    const ok = !failure && doneByLevel && (banked > 0 || !!river?.cooked || (forCooking && startLevel >= 99)) && !sessionDied(firstPlayer, s.sdk.getState()?.player);
    const line = shiloResultLine({
        method, ok, level: fishingLevel(), banked, bankedByProduct, target: untilLevel ? `L${untilLevel}` : target, trips, ticks: used(), split: split.ticks,
        ...(river ? { river: { ...river, ticks: split.ticks.cook } } : {}),
        ...(failure ? { failure } : {}),
    });
    return {
        ok,
        kind: ok ? 'completed' : sessionDied(firstPlayer, s.sdk.getState()?.player) ? 'died' : 'failed',
        detail: line,
        delta: { items: bankedByProduct, elapsedTicks: used() },
        recoverable: !ok,
        summary: {
            method, level: fishingLevel(), banked, bankedByProduct, trips, ticks: used(),
            walkTicks: split.ticks.walk, bankTicks: split.ticks.bank, fishTicks: split.ticks.fish, ...(failure ? { failure } : {}),
        },
        resultLine: line,
    };
}

/** The south stand of the Lumbridge river, where the walk of a run ends. */
export const LUMBRIDGE_RIVER = { x: 3240, z: 3243, level: 0 } as const;
/** The tools of the river fires: a tinderbox, and the best axe owned (woodcut.rs2 woodcutting_axe_checker). */
export const RIVER_AXES = [1359, 1357, 1355, 1361, 1353, 1349, 1351] as const;
/** Bob sells a bronze axe for 16 coins and the general store a tinderbox for 1, both beside the castle. */
const RIVER_TOOL_COINS = 30;
const STEEL_AXE = 1353;
/** Bob's price of a steel axe with a margin, and the ticks of the way past his shop (68 steps and the buy). */
const STEEL_AXE_COINS = 250, STEEL_AXE_TICKS = 42;
/**
 * Whether a steel axe from Bob pays for its trip. A normal log takes 2.4 rolls of 4 ticks with a bronze axe at Woodcutting 29
 * and 1.25 with a steel one (trees.dbrow normal_tree_table), and each load of the river takes one log.
 */
export function steelAxePays(cookingLeft: number, axe: number | undefined, coins: number): boolean {
    if (coins < STEEL_AXE_COINS || (axe !== undefined && (RIVER_AXES as readonly number[]).indexOf(axe) <= (RIVER_AXES as readonly number[]).indexOf(STEEL_AXE))) return false;
    return (cookingLeft / RIVER_MEAN_COOK_XP / RIVER_FULL_LOAD) * 4.6 > STEEL_AXE_TICKS;
}
/** The steps to a fire that already burns, and around the account to a tile for its own fire. */
const RIVER_FIRE_STEPS = 6;
/** At Firemaking 31 one light of 100 misses three rolls. The log lies on the ground then, so a try waits for five rolls. */
const RIVER_LIGHT_TICKS = 24;
const RAW_TROUT = 335, RAW_SALMON = 331;
const RAW_SARDINE = 327, COOKED_SARDINE = 325, BURNT_SARDINE = 369;
const RAW_SHRIMPS = 317, SHRIMPS = 315, BURNT_SHRIMPS = 323;
const SARDINE_COOK_XP = 1000, SARDINE_TARGET_LEVEL = 15, SARDINE_BASE_PRICE = 10;
/** Cooking XP of a raw fish at 25x (cooking_generic.dbrow). */
const RIVER_COOK_XP: Readonly<Record<number, number>> = { [RAW_TROUT]: 1750, [RAW_SALMON]: 2250 };
/** Mean Fishing and Cooking XP of a catch from Fishing 74 to 99: 43 of 100 are salmon (extra:fishing-lumbridge-fly-74-99, 561 fish). */
const RIVER_SALMON_SHARE = 0.43, RIVER_CATCH_XP = 1465, RIVER_MEAN_COOK_XP = 1965;
/** Spare catches kept for the last load. Its full pack drops a trout for each of them, so it holds about 22 salmon. */
const RIVER_LAST_SPARE = 30;
/** Cooking XP that the last load can miss by a bad share of salmon and still finish the skill. */
const RIVER_LAST_MARGIN = 1500;
/** The raw fish of a full pack beside the kit, and the fewest that pay for the walk of a food load to the bank. */
const RIVER_FULL_LOAD = 22, RIVER_FOOD_LOAD = 18, RIVER_FOOD_TROUT = 10;

/** The eight spots of the river (fishing_movement_lumbridge_river_enum). */
const LUMBRIDGE_SPOTS: ReadonlySet<string> = new Set(['3239,3241', '3239,3242', '3239,3243', '3239,3244', '3238,3251', '3238,3252', '3238,3254', '3238,3255']);

/** The river spot with the fewest steps to its stand. A normal tree for the next fire stands within 4 steps of each one. */
export function pickLumbridgeFishSpot(s: BotWorldState, steps: (spot: NearbyNpc) => number | null): NearbyNpc | undefined {
    const me = s.player;
    let best: { spot: NearbyNpc; cost: number } | undefined;
    for (const spot of shiloSpotCandidates(s, 'fly', 40)) {
        if (!LUMBRIDGE_SPOTS.has(`${spot.x},${spot.z}`)) continue;
        const beside = !!me && Math.abs(spot.x - me.worldX) + Math.abs(spot.z - me.worldZ) === 1;
        const cost = beside ? 0 : steps(spot) ?? Infinity;
        if (cost < (best?.cost ?? Infinity)) best = { spot, cost };
    }
    return best?.spot;
}

/**
 * The catches of the next load, and whether it is the last one. Fishing 74 to 99 gives about 58 fish more than Cooking
 * 99 takes: a full pack drops a trout for each of them, so more of the cooks are salmon. The last load fishes on to the
 * level and then finishes Cooking, so the run ends at the fire. Its cooked fish are the food of the next rows, so the
 * load before it takes only the cooks that a full last load leaves over.
 */
export function lumbridgeLoad(o: { trout: number; salmon: number; free: number; fishingLeft: number; cookingLeft: number }): { catches: number; last: boolean } {
    const raw = o.trout + o.salmon, slots = raw + o.free;
    const rawXp = o.trout * RIVER_COOK_XP[RAW_TROUT]! + o.salmon * RIVER_COOK_XP[RAW_SALMON]!;
    if (o.cookingLeft <= 0) return { catches: o.fishingLeft > 0 ? Infinity : 0, last: true };
    if (o.fishingLeft <= 0) return { catches: Math.min(o.free, Math.max(0, Math.ceil((o.cookingLeft - rawXp) / RIVER_COOK_XP[RAW_TROUT]!))), last: rawXp >= o.cookingLeft };
    const toCatch = o.fishingLeft / RIVER_CATCH_XP;
    const fish = Math.min(slots, raw + toCatch), salmon = Math.min(fish, o.salmon + toCatch * RIVER_SALMON_SHARE);
    const cookXp = (of: number, salmons: number) => salmons * RIVER_COOK_XP[RAW_SALMON]! + (of - salmons) * RIVER_COOK_XP[RAW_TROUT]!;
    if (rawXp >= o.cookingLeft || o.cookingLeft + RIVER_LAST_MARGIN <= cookXp(fish, salmon)) return { catches: Infinity, last: true };
    const cooks = o.cookingLeft / RIVER_MEAN_COOK_XP;
    const lastSalmon = Math.min(slots, Math.min(slots + RIVER_LAST_SPARE, toCatch) * RIVER_SALMON_SHARE);
    const beforeLast = Math.ceil((o.cookingLeft - cookXp(slots, lastSalmon) + RIVER_LAST_MARGIN) / RIVER_MEAN_COOK_XP) - raw;
    if (beforeLast < o.free) return { catches: Math.max(raw > 0 ? 0 : 1, beforeLast), last: false };
    const spare = Math.max(0, toCatch + raw - cooks - RIVER_LAST_SPARE);
    return { catches: o.free + Math.floor(spare / Math.max(1, Math.ceil(cooks / Math.max(1, slots)))), last: false };
}

/**
 * Whether the raw fish of the pack are a load for the bank (FISH_FOOD_LOADS): a full load among the last few, where no
 * cook burns. Tenzing of Death Plateau takes 10 cooked trout, so a load with fewer waits for one of the last. The very
 * last load stays in the pack and is no load for the bank.
 */
export function riverFoodLoad(o: { toBank: number; raw: number; trout: number; rawXp: number; cookingLeft: number }): boolean {
    const after = o.cookingLeft - o.rawXp;
    const window = o.toBank + (o.trout >= RIVER_FOOD_TROUT ? 5 : 2);
    return o.toBank > 0 && o.raw >= RIVER_FOOD_LOAD && after > 0 && after <= window * RIVER_FULL_LOAD * RIVER_MEAN_COOK_XP;
}

/** The feathers for `fishingLeft` XP at the river: a kit is bought for 1,400 XP a feather, and a pack with one for each 1,440 goes on. A catch gives 1,465 on average. */
const riverFeathers = (fishingLeft: number, cooksShort: number) => ({
    least: Math.max(1, Math.ceil(fishingLeft / 1440), cooksShort),
    want: Math.max(Math.ceil(fishingLeft / 1400), cooksShort) + 10,
});

/** Raw sardines from Gerrant for Cooking 1 -> 15 (trout level) when `cook99` is set. */
export function sardinesNeeded(cookingXp: number, cook99: boolean): { least: number; want: number } {
    if (!cook99 || cookingXp >= xpForLevel(SARDINE_TARGET_LEVEL)) return { least: 0, want: 0 };
    const cooks = Math.ceil((xpForLevel(SARDINE_TARGET_LEVEL) - cookingXp) / SARDINE_COOK_XP);
    return { least: cooks, want: cooks * 4 + 3 };
}
/** Slots to drop when Lumbridge fly fishing finishes at 99: spare raw fish, or 1 cooked fish (salmon first so Death Plateau keeps trout) if the pack is full — never dropping the rod while food can free the slot. */
export function lumbridgeFinishDrops(inv: readonly { id: number; slot: number }[], freeSlots: number): number[] {
    const spare = inv.filter(i => i.id === RAW_TROUT || i.id === RAW_SALMON).slice(0, USER_EVENT_CAP);
    if (spare.length > 0 || freeSlots > 0) return spare.map(i => i.slot);
    const one = inv.find(i => i.id === 329) ?? inv.find(i => i.id === 333) ?? inv.find(i => i.id === FISH_PROFILES.fly.tool);
    return one ? [one.slot] : [];
}
/** Conservative upper bound for `count` raw sardines at Gerrant's 200-stock shelf. */
export function sardineCoins(count: number): number {
    return Math.max(0, count) * 15;
}

/** What a pack lacks for `fishingLeft` XP at the river (riverFeathers). */
export function lumbridgeKitLack(
    held: (id: number) => number,
    fishingLeft: number,
    cooksShort = 0,
    cookingXp = xpForLevel(SARDINE_TARGET_LEVEL),
    cook99 = false,
): { rod: boolean; feathers: number; knife: boolean; log: boolean; sardines?: number; axe?: true; tinderbox?: true } | undefined {
    const s = sardinesNeeded(cookingXp, cook99);
    const sardines = s.least > 0 && held(RAW_SARDINE) < s.least ? s.want - held(RAW_SARDINE) : 0;
    const fires = cook99 && cookingXp < xpForLevel(99), axe = RIVER_AXES.some(id => held(id) > 0);
    // Raw fish in the pack still take a fire when no catch is left.
    const tools = { ...(fires && !axe ? { axe: true as const } : {}), ...(fires && held(RIVER_TINDERBOX) < 1 ? { tinderbox: true as const } : {}) };
    if (fishingLeft <= 0 && cooksShort <= 0 && sardines <= 0 && !fires) return undefined;
    const { least, want } = riverFeathers(fishingLeft, cooksShort), catches = fishingLeft > 0 || cooksShort > 0;
    const lack = {
        rod: catches && held(FISH_PROFILES.fly.tool) < 1,
        feathers: !catches || held(FISH_PROFILES.fly.bait) >= least ? 0 : want - held(FISH_PROFILES.fly.bait),
        knife: catches && held(KNIFE) < 1,
        // The account chops its logs beside the river.
        log: !axe && !fires && held(NORMAL_LOGS) < 1,
        ...(sardines > 0 ? { sardines } : {}),
        ...tools,
    };
    return lack.rod || lack.feathers > 0 || lack.knife || lack.log || sardines > 0 || tools.axe || tools.tinderbox ? lack : undefined;
}

/** Gerrant's full shelf of feathers. One feather comes back each tick, and a rod each 100 (port_sarim.inv fishingshop). */
const GERRANT_SHELF = 1000, GERRANT_ROD_TICKS = 100;
/**
 * Coins for `feathers` and a rod at Gerrant: 2 for the first 50 feathers of a full shelf, 1 more for each 50 up to 12
 * (shop.rs2 shop_delta 10). The buyPrice of a shop item is the price of a full shelf at each count (StateCollector.ts).
 */
export function gerrantCoins(feathers: number, rod: boolean, shelf = GERRANT_SHELF): number {
    let sum = rod ? 5 : 0;
    for (let k = 0; k < feathers; k++) sum += 2 + Math.max(0, Math.min(10, Math.floor((GERRANT_SHELF - shelf + k) / 50)));
    return sum;
}
/** Ticks until Gerrant's shelf sells `feathers` for `coins`, or undefined when a full shelf costs more. */
export function gerrantWait(feathers: number, shelf: number, coins: number): number | undefined {
    for (let ticks = Math.max(0, feathers - shelf); ; ticks++) {
        if (gerrantCoins(feathers, false, shelf + ticks) <= coins) return ticks;
        if (shelf + ticks >= GERRANT_SHELF) return undefined;
    }
}
/** The coins that pay for one more login beside Gerrant: about 24 ticks with the relog, at the 19 coins a tick of the knights, twice. */
const GERRANT_LOOK_COINS = 1_000;
/** Ticks until Gerrant's shelf is full, or 0 when `feathers` cost less than GERRANT_LOOK_COINS more now than then. */
export function gerrantThinWait(feathers: number, shelf: number): number {
    return gerrantCoins(feathers, false, shelf) - gerrantCoins(feathers, false) < GERRANT_LOOK_COINS ? 0 : Math.max(0, GERRANT_SHELF - shelf);
}
/** The logged-out waits of a kit-only run for Gerrant's shelf. After them it takes what the shelf holds, and the fish row buys the rest. */
const GERRANT_KIT_WAITS = 2;
/** The two boats from Ardougne to Port Sarim, for an account west of Musa Point. */
const RIVER_BOAT_COINS = 60;
const boatCoins = (x: number) => (x < 2960 ? RIVER_BOAT_COINS : 0);
/** A shortfall of feathers up to this count comes from the chickens 31 ticks from the river at 3.3 ticks a feather, a larger one from Gerrant, 296 ticks there and back. */
const RIVER_PEN_FEATHERS = 70;
/**
 * The slots that a pack may hold beside the kit at Gerrant. Draynor's bank is about 15 ticks off the way to the river,
 * and two slots less in each load cost 19 ticks over the row, because a load costs 9 ticks for its way to the fire.
 */
const RIVER_SPARE_ITEMS = 1;

/** `FISH_KIT_ALSO=1470,1472`: one of each of these items comes out of the bank with the kit, for a quest on the way. */
export function parseKitAlso(text: string | undefined): number[] {
    if (text === undefined) return [];
    if (!/^\d+(,\d+)*$/.test(text)) throw Error(`invalid FISH_KIT_ALSO ${text}: want item ids`);
    return text.split(',').map(Number);
}
/** Betty in Port Sarim, about 34 tiles from Gerrant. */
const BETTY_SHOP = { x: 3013, z: 3258, level: 0 };
/** Coins for `count` of one element rune at Betty (port_sarim.inv magicshop) at the price of a low shelf, because other players keep hers low. */
export const bettyRuneCoins = (count: number): number => count * shopUnitPrice(4, 1000, 10, 0, 1000);
/** The coins that Betty leaves: the rows up to Monkey Madness spent 1,326 of them in practice, and Monkey Madness farms its own. */
export const BETTY_KEEP_COINS = 1_500;
/** How many of `count` runes `coins` pay on a shelf of `shelf`. */
export function bettyRunesFor(count: number, coins: number, shelf: number): number {
    let n = 0, left = coins;
    while (n < count && (left -= shopUnitPrice(4, 1000, 10, Math.max(0, shelf - n), 1000)) >= 0) n++;
    return n;
}
/** `FISH_KIT_ONLY=3109/3167`: the tile that the run goes to after it has the kit. */
export function parseKitOnly(text: string | undefined): { x: number; z: number; level: number } | undefined {
    if (text === undefined) return undefined;
    const m = /^(\d{4})\/(\d{4})$/.exec(text);
    if (!m) throw Error(`invalid FISH_KIT_ONLY ${text}: want x/z of the next place`);
    return { x: Number(m[1]), z: Number(m[2]), level: 0 };
}

/**
 * Waits for the effect of a click on a loc. The box of a level from the catch before the click opens one tick after it: the
 * walk goes on, but the server holds the click until the box is closed.
 */
export async function waitPastLevelBox(s: Session, landed: () => boolean, timeoutTicks: number): Promise<void> {
    const sent = s.tick(), box = () => s.tick() > sent && !!s.sdk.getState()?.dialog?.isOpen;
    await waitUntil(s, () => landed() || box(), { timeoutTicks });
    if (landed() || !box()) return;
    await s.direct({ type: 'closeModal', reason: 'SDK' });
    await waitUntil(s, landed, { timeoutTicks });
}

/**
 * Fly fishing at the Lumbridge river with the cooks on fires of its own beside the spots (FISH_BANK=lumbridge). It needs no
 * quest and no bank trip. The log of the knife reset lights the fire of a full pack, 22 fish cook in 3 ticks each, and a
 * normal tree beside the fire gives the next log. The cooked fish are dropped; the last load stays in the pack as food.
 * FISH_FOOD_LOADS=<n> banks n cooked loads before it at the nearest bank, for later rows that eat more than one load. The
 * kit is a fly rod, feathers, a knife, an axe, a tinderbox and coins. FISH_KIT_ONLY gets the kit and stops, for a row that
 * passes Port Sarim before. That row does not need the kit, so such a run ends ok with the part that it could get, and
 * names the rest (`unmet=`); the fish row gets the axe and the tinderbox when the bank of that run had none.
 * FISH_KIT_RUNES=<rune id>:<count>,... with it buys that many more runes at Betty. An empty shelf or a short purse there ends
 * the buy and not the run. FISH_COOK_ONLY=1 with FISH_COOK_99=1 ends the run at Cooking 99 at any Fishing level from 20.
 * Bench: extra:fish-cook-lumbridge-fire against extra:fish-cook-shilo-fire.
 */
export async function runLumbridgeFlyCooking(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const digits = (text: string | undefined) => (text !== undefined && /^\d+$/.test(text) ? Number(text) : undefined);
    const untilLevel = cfg.target?.level ?? Number(resolveSetting(cfg, 'FISH_UNTIL_LEVEL') ?? 99);
    const cap = cfg.target?.capTicks ?? digits(cfg.args[2]) ?? Number(resolveSetting(cfg, 'CAP') ?? 12000);
    if (!Number.isSafeInteger(untilLevel) || untilLevel < 21 || untilLevel > 99 || !Number.isSafeInteger(cap) || cap < 1) {
        throw Error('invalid lumbridge fly fishing level or cap');
    }
    const cook99 = resolveSetting(cfg, 'FISH_COOK_99') === '1';
    // The Cooking board of a new account: the run ends at Cooking 99, about four Fishing levels before 99.
    const cookOnly = cook99 && resolveSetting(cfg, 'FISH_COOK_ONLY') === '1';
    const kitFor = parseKitOnly(resolveSetting(cfg, 'FISH_KIT_ONLY')), also = parseKitAlso(resolveSetting(cfg, 'FISH_KIT_ALSO'));
    const kitRunes = Object.entries(kitFor ? parseRunesHeld(resolveSetting(cfg, 'FISH_KIT_RUNES')) : {}).map(([id, count]) => ({ id: Number(id), count }));
    let foodLoads = digits(resolveSetting(cfg, 'FISH_FOOD_LOADS')) ?? 0;
    const ROD = FISH_PROFILES.fly.tool, FEATHERS = FISH_PROFILES.fly.bait, COINS = 995;
    const start = s.tick();
    const used = () => s.tick() - start;
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const pos = () => s.sdk.getState()?.player;
    await waitUntil(s, () => ended || stop() || (!!pos() && (s.sdk.getSkill('Fishing')?.baseLevel ?? 0) > 0), { timeoutTicks: 20 });
    const firstPlayer = pos();
    const over = () => ended || stop() || sessionDied(firstPlayer, pos()) || used() >= cap;
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const free = () => 28 - inv().length;
    const level = (name: string) => s.sdk.getSkill(name)?.baseLevel ?? 0;
    const left = (name: string, to: number) => Math.max(0, xpForLevel(to) - (s.sdk.getSkillXp(name) ?? 0));
    const fishingLeft = () => (cookOnly ? 0 : left('Fishing', untilLevel));
    // The cooks count for the whole row only: a run to a lower level stops with the raw fish in the pack.
    const cookingLeft = () => (cook99 ? left('Cooking', 99) : 0);
    const done = () => fishingLeft() <= 0 && (untilLevel < 99 || cookingLeft() <= 0);
    const rawHeld = () => held(RAW_TROUT) + held(RAW_SALMON);
    const rawXp = () => held(RAW_TROUT) * RIVER_COOK_XP[RAW_TROUT]! + held(RAW_SALMON) * RIVER_COOK_XP[RAW_SALMON]!;
    const cooksShort = () => (untilLevel < 99 ? 0 : Math.max(0, Math.ceil((cookingLeft() - rawXp()) / RIVER_COOK_XP[RAW_TROUT]!)));
    const split = tickSplit<'kit' | 'walk' | 'fish' | 'cook' | 'bank'>(['kit', 'walk', 'fish', 'cook', 'bank'], () => s.tick());
    const got = { cooked: 0, burnt: 0, loads: 0, banked: 0, fires: 0 };

    const go = (to: { x: number; z: number; level: number }) => {
        const walk = () => defaultWalkTargetPersist(s, to, undefined, cfg.deps);
        return s.sdk.getState()?.bank?.isOpen ? walkFromBank(s, walk) : walk();
    };
    const walkTo = async (to: { x: number; z: number; level: number }, label: string) => {
        const p = pos();
        if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 1) return;
        const res = await go(to);
        if (!res.ok) throw Error(`lumbridge fly walk to ${label} failed: ${res.detail ?? res.reason ?? 'unreachable'}`);
    };
    const wornAxe = () => (s.sdk.getState()?.equipment ?? []).find(i => (RIVER_AXES as readonly number[]).includes(i.id));
    const owned = (id: number) => held(id) + (wornAxe()?.id === id ? 1 : 0);
    const bestAxe = () => RIVER_AXES.find(id => owned(id) > 0);
    // Shrimps of the pack give the first cooking levels in the place of the sardines.
    // A run to Cooking 99 alone fishes with the feathers it has, and goes back to the chickens when none is left.
    const kitHeld = (id: number) => (cookOnly && id === FEATHERS && held(id) > 0 ? Infinity : owned(id) + (id === RAW_SARDINE ? held(RAW_SHRIMPS) : 0));
    const lackAll = () => lumbridgeKitLack(kitHeld, fishingLeft(), cooksShort(), s.sdk.getSkillXp('Cooking') ?? 0, cook99);
    /** What the run goes for. A kit-only run takes the axe and the tinderbox from a bank that it visits, and makes no trip for them. */
    const lackNow = () => {
        const lack = lackAll();
        if (!kitFor || !lack) return lack;
        const { axe: _axe, tinderbox: _tinderbox, ...rest } = lack;
        return rest.rod || rest.feathers > 0 || rest.knife || rest.log || (rest.sardines ?? 0) > 0 ? { ...rest, axe: undefined, tinderbox: undefined } : undefined;
    };

    const KIT = new Set<number>([ROD, RIVER_TINDERBOX, ...RIVER_AXES, FEATHERS, KNIFE, NORMAL_LOGS, COINS, RAW_TROUT, RAW_SALMON, RAW_SARDINE, RAW_SHRIMPS, ...also]);
    /** Takes the kit and the coins of the shop from the nearest bank, and leaves everything else there. */
    const kitFromBank = async (coins: number) => {
        const p = pos()!;
        const bank = defaultNearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, cfg.deps)[0];
        if (!bank) throw Error('lumbridge fly kit: no bank known');
        await walkTo(bank, 'the bank');
        await ensureSessionBankOpen(s, over, 15, 'lumbridge fly kit');
        await depositPack(s, item => KIT.has(item.id));
        const lack = lackAll();
        const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
        const axe = lack?.axe && RIVER_AXES.find(id => countById(rows, id) > 0);
        const take = (id: number, n: number) => ({ id, amount: Math.min(n, countById(rows, id)), asNote: false });
        const wants = [
            take(ROD, lack?.rod ? 1 : 0), take(FEATHERS, lack?.feathers ?? 0), take(KNIFE, lack?.knife ? 1 : 0), take(NORMAL_LOGS, lack?.log ? 1 : 0),
            take(RAW_SARDINE, lack?.sardines ?? 0), take(RIVER_TINDERBOX, lack?.tinderbox ? 1 : 0), ...(axe ? [take(axe, 1)] : []),
            // The whole coin stack is one click, and an exact count takes the count dialog.
            take(COINS, held(COINS) < coins ? countById(rows, COINS) : 0), ...also.map(id => take(id, held(id) < 1 ? 1 : 0)),
        ].filter(r => r.amount > 0);
        if (wants.length) await withdrawItemsBatchFast(s, wants, { stop: over, timeoutTicks: 10 });
    };

    /** What a kit-only run could not get. The fish row gets it. */
    let unmet = '';
    const short = (why: string) => {
        if (!kitFor) throw Error(`next acquisition: ${why}`);
        unmet += `${unmet && '; '}${why}`;
    };

    /**
     * Buys the rod and the feathers. A drained shelf gets one feather back each tick, so a rest that costs more ticks than
     * another look at the shelf is a logged-out wait. A kit-only run waits before it buys from a dear shelf, and until the
     * shelf is full, because more ticks of the same wait cost no board. Another player can keep the shelf empty: that run gives
     * up after GERRANT_KIT_WAITS waits, and the fish row waits on as at a contested resource. Bench: extra:river-short-shelf.
     */
    const kitFromGerrant = async () => {
        const { FEATHER_BUY_SEEN_TICKS, GERRANT_SHOP, burstShopBuy } = await import('./foraging');
        const { openShopNpc } = await import('../bank-artisan/amulet-trip');
        await walkTo(GERRANT_SHOP, 'Gerrant');
        const { least, want } = riverFeathers(fishingLeft(), cooksShort());
        const sardineNeed = sardinesNeeded(s.sdk.getSkillXp('Cooking') ?? 0, cook99);
        const lacks = (): { rod: boolean; feathers: number; sardines?: number } => {
            const base = { rod: held(ROD) < 1, feathers: held(FEATHERS) < least ? want - held(FEATHERS) : 0 };
            return sardineNeed.least > 0
                ? { ...base, sardines: held(RAW_SARDINE) < sardineNeed.least ? sardineNeed.want - held(RAW_SARDINE) : 0 }
                : base;
        };
        const complete = () => { const l = lacks(); return !l.rod && l.feathers < 1 && (l.sardines ?? 0) < 1; };
        const shelf = (id: number) => (s.sdk.getState()?.shop?.shopItems ?? []).find(i => i.id === id)?.count ?? 0;
        /** Ticks until the shelf sells the rest of the feathers for the coins in the pack. */
        const fills = () => [want, least].map(n => gerrantWait(n - held(FEATHERS), shelf(FEATHERS), held(COINS))).find(ticks => ticks !== undefined);
        const beatsRelog = (ticks: number) => offlineRespawnAsk({ waitTicks: ticks, rerunCostTicks: SHOP_RETRY_TICKS }) !== null;
        // A shelf with no more than this shows only the feathers that came back since the last burst.
        const drained = (shown: number) => shown <= FEATHER_BUY_SEEN_TICKS + 1;
        // Coins that do not pay for an empty shelf run out at a short one, and pay for the rest once it is fuller.
        const dear = (shown: number) => held(COINS) < gerrantCoins(want - held(FEATHERS), false, 0)
            && (held(COINS) < gerrantCoins(1, false, shown) || beatsRelog(fills() ?? 0));
        const leave = (shown: number) => (drained(shown) ? held(FEATHERS) >= least || beatsRelog(least - held(FEATHERS) - shown) : dear(shown));
        /** What stops the buy of a kit that is not complete: undefined when the next burst can still land. */
        const ends = (): 'shelf' | 'coins' | 'pack' | undefined => {
            const l = lacks(), { rod } = l, ticks = fills(), shown = shelf(FEATHERS);
            if (!rod && l.feathers <= 0 && (l.sardines ?? 0) > 0) {
                if (free() < 1) return 'pack';
                if (held(COINS) < SARDINE_BASE_PRICE) return 'coins';
                return shelf(RAW_SARDINE) < 1 ? 'shelf' : undefined;
            }
            if (free() < 1 && held(rod ? ROD : FEATHERS) < 1) return 'pack';
            if (rod ? held(COINS) < gerrantCoins(0, true) : ticks === undefined) return 'coins';
            return (rod ? shelf(ROD) < 1 : drained(shown) || dear(shown) || beatsRelog(ticks!)) ? 'shelf' : undefined;
        };
        const LOOKS = 3, key = `${s.name}:gerrant`, waited = waitsOf(key) >= GERRANT_KIT_WAITS;
        let end: ReturnType<typeof ends>;
        for (let look = 0; look < LOOKS && !end && !over() && !complete(); look++) {
            await openShopNpc(s, /^gerrant$/i, 'fly fishing');
            // The items can come a tick after the interface, and no items look like an empty shelf.
            await waitUntil(s, () => (s.sdk.getState()?.shop?.shopItems ?? []).length > 0 || over(), { timeoutTicks: 5 });
            if (lacks().rod) await burstShopBuy(s, /^fly fishing rod$/i, 1, over);
            if (kitFor && !waited && s.sdk.getState()?.shop?.isOpen && gerrantThinWait(lacks().feathers, shelf(FEATHERS)) > 0) { end = 'shelf'; break; }
            if (lacks().feathers > 0) await burstShopBuy(s, /^feather$/i, want, over, leave);
            if (!lacks().rod && lacks().feathers <= 0 && (lacks().sardines ?? 0) > 0) {
                const sardineTarget = Math.min(sardineNeed.want, held(RAW_SARDINE) + free());
                if (sardineTarget > held(RAW_SARDINE)) await burstShopBuy(s, /^raw sardine$/i, sardineTarget, over);
            }
            if (s.sdk.getState()?.shop?.isOpen && !complete()) end = ends();
        }
        const onShelf = { rods: shelf(ROD), feathers: shelf(FEATHERS) }, ticks = fills() ?? 0;
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        const lack = lacks(), still = `still short ${JSON.stringify(lack)}`;
        console.log(`RIVER_KIT ${JSON.stringify({ rod: held(ROD), feathers: held(FEATHERS), short: lack, onShelf, coins: held(COINS), end })}`);
        if (complete()) return clearWaits(key);
        if (over()) return;
        if (end === 'coins') return short(`${held(COINS)} coins buy no more at Gerrant, ${still}`);
        if (end === 'pack') return short(`the pack has no slot for the goods of Gerrant, ${still}`);
        if (!end) return short(`a buy at Gerrant showed no result in ${FEATHER_BUY_SEEN_TICKS} ticks, ${LOOKS} times, ${still}`);
        const wait = kitFor ? nextWait(key, GERRANT_KIT_WAITS) : undefined;
        if (wait === 0) return short(`Gerrant's shelf is short after ${GERRANT_KIT_WAITS} waits, ${still}`);
        // A logged-out tick costs nothing, so the shortest wait gives a rod its time and another buyer time to leave.
        throw Error(`next acquisition: Gerrant's shelf is short, ${still}, ${wait ? `wait ${wait} of ${GERRANT_KIT_WAITS}` : 'contested'} (${waitOfflineText(Math.max(GERRANT_ROD_TICKS, kitFor && lack.feathers > 0 ? GERRANT_SHELF - onShelf.feathers : ticks))})`);
    };

    /** Buys the runes of FISH_KIT_RUNES. The rows after this one walk without them, so no trouble here stops the run. */
    const runesFromBetty = async () => {
        const { burstShopBuy } = await import('./foraging');
        const { openShopNpc } = await import('../bank-artisan/amulet-trip');
        const want = kitRunes.map(r => ({ ...r, to: held(r.id) + r.count })), coins = held(COINS), from = s.tick(), purse = () => held(COINS) - BETTY_KEEP_COINS;
        let why = '';
        // Too few coins for ten runes of a low shelf pay no walk. The next rows then walk where they have no cast.
        if (purse() < bettyRuneCoins(10)) why = 'coins';
        else try {
            await walkTo(BETTY_SHOP, 'Betty');
            await openShopNpc(s, /^betty$/i, 'rune');
            // One rune comes back each 10 ticks, so the last one on the shelf is no reason to stand here.
            for (const r of want) {
                const shelf = (s.sdk.getState()?.shop?.shopItems ?? []).find(i => i.id === r.id)?.count ?? 0;
                await burstShopBuy(s, LUNDAIL_RUNES[r.id]!, r.to - r.count + bettyRunesFor(r.count, purse(), shelf), over, shown => shown <= 1);
            }
        } catch (e) { why = e instanceof Error ? e.message : String(e); }
        const short = Object.fromEntries(want.filter(r => held(r.id) < r.to).map(r => [r.id, r.to - held(r.id)]));
        const row = (s.sdk.getState()?.shop?.shopItems ?? []).find(i => short[i.id]);
        const end = why || (Object.keys(short).length ? (row && row.count > 1 ? 'coins' : 'shelf') : undefined);
        if (s.tick() > from) await s.direct({ type: 'closeModal', reason: 'SDK' });
        console.log(`RIVER_KIT_RUNES ${JSON.stringify({ want: Object.fromEntries(kitRunes.map(r => [r.id, r.count])), short, spent: coins - held(COINS), coins: held(COINS), ticks: s.tick() - from, end })}`);
    };

    /** A ground log or knife on the way to `to`. Both spawns stand beside the roads to Lumbridge. */
    const kitFromGround = async (to: { x: number; z: number; level: number }) => {
        const { gatherItems } = await import('../../../core/src/gather');
        const lack = lackNow();
        const wants = [...(lack?.log ? [NORMAL_LOGS] : []), ...(lack?.knife ? [KNIFE] : [])].map(id => ({ id, count: 1, how: 'spawn' as const }));
        if (!wants.length) return;
        const why = await gatherItems(s, await getWorld(), wants, go, { destination: to });
        if (why) short(why);
    };

    /** Buys a tool that no bank holds from its shop beside the castle. */
    const toolFromShop = async (what: 'axe' | 'tinderbox') => {
        const steel = what === 'axe' && steelAxePays(cookingLeft(), bestAxe(), held(COINS));
        const { burstShopBuy } = await import('./foraging');
        const { openShopNpc } = await import('../bank-artisan/amulet-trip');
        const [at, npc, item] = what === 'axe'
            ? [{ x: 3230, z: 3203, level: 0 }, /^bob$/i, /^bronze axe$/i] as const
            : [{ x: 3211, z: 3247, level: 0 }, /^shop (keeper|assistant)$/i, /^tinderbox$/i] as const;
        await walkTo(at, `the shop with the ${what}`);
        await openShopNpc(s, npc, what);
        if (steel) await burstShopBuy(s, /^steel axe$/i, 1, over);
        if (lackNow()?.[what]) await burstShopBuy(s, item, 1, over);
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        // One axe is enough, and the slot holds a fish.
        const worse = inv().filter(i => (RIVER_AXES as readonly number[]).includes(i.id) && i.id !== bestAxe());
        if (worse.length) await Promise.all(worse.map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
        if (!over() && lackNow()?.[what]) short(`${held(COINS)} coins bought no ${what} at its shop`);
    };

    const ensureKit = async (to: { x: number; z: number; level: number }) => {
        for (let tries = 0; tries < 3 && !over() && !unmet; tries++) {
            const lack = lackNow(), view = s.bankView?.();
            const banked = (id: number) => countById(view ?? [], id) > 0;
            const alsoBanked = tries === 0 && also.some(id => held(id) < 1 && banked(id));
            if (!lack && !alsoBanked) return;
            const p = pos()!;
            const nearRiver = Math.max(Math.abs(p.worldX - LUMBRIDGE_RIVER.x), Math.abs(p.worldZ - LUMBRIDGE_RIVER.z)) <= 60;
            if (cookOnly && lack && !lack.rod && lack.feathers > 0 && nearRiver) {
                const { runFeathersAtPens } = await import('./foraging');
                await runFeathersAtPens(s, { target: held(FEATHERS) + lack.feathers, ticks: Math.max(200, cap - used()), stop: over, deps: cfg.deps });
                continue;
            }
            if (lack && !lack.rod && lack.feathers > 0 && lack.feathers <= RIVER_PEN_FEATHERS && nearRiver) {
                const { runFeathers } = await import('./foraging');
                await runFeathers(s, { pen: '3229,3298', target: held(FEATHERS) + lack.feathers, ticks: Math.max(200, cap - used()), stop: over, deps: cfg.deps });
                continue;
            }
            const shop = !!lack && (lack.rod || lack.feathers > 0 || (lack.sardines ?? 0) > 0);
            const tools = !!lack && (!!lack.axe || !!lack.tinderbox);
            const coins = (shop ? gerrantCoins(lack.feathers, lack.rod) + sardineCoins(lack.sardines ?? 0) + boatCoins(p.worldX) : 0) + (tools ? RIVER_TOOL_COINS : 0);
            const withRunes = coins + kitRunes.reduce((n, r) => n + bettyRuneCoins(r.count), 0);
            const slots = shop ? (lack.rod ? 1 : 0) + (lack.feathers > 0 && held(FEATHERS) < 1 ? 1 : 0) + (lack.sardines ?? 0) : 0;
            // A bank that no session saw can hold the coins too.
            const toolBanked = !!lack && ((!!lack.axe && RIVER_AXES.some(banked)) || (!!lack.tinderbox && banked(RIVER_TINDERBOX)));
            if (alsoBanked || (tries === 0 && tools && (toolBanked || !view || (held(COINS) < coins && banked(COINS)))) || (tries === 0 && shop && (free() < slots || (lack.rod && banked(ROD)) || (lack.feathers > 0 && banked(FEATHERS)) || ((lack.sardines ?? 0) > 0 && banked(RAW_SARDINE)) || (held(COINS) < coins && !view) || (held(COINS) < withRunes && banked(COINS))))) {
                await kitFromBank(withRunes);
                continue;
            }
            if (shop) {
                await kitFromGerrant();
                const spare = inv().filter(i => !KIT.has(i.id)).length;
                if (!over() && ((lackNow()?.knife && banked(KNIFE)) || (spare > RIVER_SPARE_ITEMS && !kitFor))) await kitFromBank(0);
            }
            await kitFromGround(to);
            if (lackNow()?.tinderbox && !over()) await toolFromShop('tinderbox');
            if (lackNow()?.axe && !over()) await toolFromShop('axe');
        }
        const lack = lackNow();
        if (lack && !over() && !unmet) short(`the lumbridge fly kit still lacks ${JSON.stringify(lack)}`);
    };

    const base = createFishingDriver(s, over);
    const stepsTo = (spot: NearbyNpc) => pickFishingApproachTile(s, spot)?.steps ?? null;
    let lastLoad = false;
    const driver: FishDriver = {
        ...base,
        pickSpot: st => pickLumbridgeFishSpot(st, stepsTo),
        search: async () => {
            await waitTicks(s, 2);
            return true;
        },
        stand: async spot => {
            const at = pickFishingApproachTile(s, spot);
            if (!at) return false;
            await s.direct({ type: 'walkTo', x: at.x, z: at.z, running: true, reason: 'SDK' });
            // The cut of the knife reset can go out before the stand, when the pack has room for the fish.
            const near = () => {
                const me = pos();
                if (!me) return false;
                if (Math.abs(me.worldX - spot.x) + Math.abs(me.worldZ - spot.z) === 1) return true;
                const now = free() > 0 ? pickFishingApproachTile(s, spot) : null;
                return !!now && canCutApproachSpot(now.steps, now.runOn, free(), 1);
            };
            const gone = () => !s.sdk.getState()?.nearbyNpcs.some(n => n.index === spot.index && n.x === spot.x && n.z === spot.z);
            if (await waitUntil(s, () => over() || gone() || near(), { timeoutTicks: at.steps + 4 })) return true;
            return base.stand!(spot);
        },
    };

    const food = () => inv().filter(i => (RIVER_COOKED as readonly number[]).includes(i.id) || i.id === RIVER_BURNT);
    const sardineTrash = () => inv().filter(i => i.id === COOKED_SARDINE || i.id === BURNT_SARDINE || i.id === SHRIMPS || i.id === BURNT_SHRIMPS || (level('Cooking') >= SARDINE_TARGET_LEVEL && i.id === RAW_SARDINE));
    const cooked = () => RIVER_COOKED.reduce((n, id) => n + held(id), 0);
    const drop = (i: { slot: number }) => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
    const locs = () => s.sdk.getState()?.nearbyLocs ?? [];
    const fireAt = (x: number, z: number) => litFires(locs()).find(l => l.x === x && l.z === z);
    const riverSpot = () => pickLumbridgeFishSpot(s.sdk.getState()!, stepsTo);
    const treeClient = s.client as Parameters<typeof treeEdgeDistance>[3];
    /** The steps from `from` to the nearest of `trees` and on to the spot, and that tree. */
    const wayPastTree = (from: { x: number; z: number }, trees: readonly NearbyLoc[], spot: NearbyNpc | undefined) => {
        let best: { tree: NearbyLoc; steps: number } | undefined;
        for (const tree of trees) {
            const steps = treeEdgeDistance(from.x, from.z, tree, treeClient) + (spot ? Math.max(Math.abs(tree.x - spot.x), Math.abs(tree.z - spot.z)) : 0);
            if (steps < (best?.steps ?? Infinity)) best = { tree, steps };
        }
        return best;
    };
    /** A normal log from the tree on the way to the spots. A full pack gives up one fish for it. */
    const chopLog = async (first: () => Promise<unknown>[] = () => []) => {
        if (free() < 1 && !first().length) {
            const spare = food().find(i => i.id === RIVER_BURNT) ?? food()[0] ?? inv().find(i => i.id === RAW_TROUT) ?? inv().find(i => i.id === RAW_SALMON);
            if (!spare) throw Error('lumbridge fly: no free slot for a log');
            await drop(spare);
            await waitUntil(s, () => over() || free() > 0, { timeoutTicks: 4 });
        }
        return chopRiverLog(s, {
            log: NORMAL_LOGS, over, first,
            pick: trees => { const p = pos(); return p ? wayPastTree({ x: p.worldX, z: p.worldZ }, trees, riverSpot())?.tree : undefined; },
        });
    };
    const refusedTiles = new Set<string>();
    /** The fire for the next cook: one that burns close by, or a new one from the log of the pack or of the next tree. */
    const riverFire = async (): Promise<NearbyLoc | undefined> => {
        const steps = (l: NearbyLoc) => {
            const p = pos();
            return p && Math.abs(l.x - p.worldX) + Math.abs(l.z - p.worldZ) === 1 ? 0 : pickFishingApproachTile(s, l)?.steps ?? Infinity;
        };
        const near = () => litFires(locs()).map(l => ({ l, steps: steps(l) }))
            .filter(f => f.steps <= RIVER_FIRE_STEPS).sort((a, b) => a.steps - b.steps)[0]?.l;
        const burning = near();
        if (burning) return burning;
        if (held(NORMAL_LOGS) < 1 && !(await chopLog())) return undefined;
        const spot = riverSpot(), trees = normalTrees(locs());
        const lit = await lightRiverFire(s, {
            log: NORMAL_LOGS, over, fireAt, refused: refusedTiles, lightTicks: RIVER_LIGHT_TICKS,
            tile: (me, level) => planFireTile({
                me, spot, radius: RIVER_FIRE_STEPS,
                blocked: (x, z) => refusedTiles.has(`${x},${z}`) || tileKnownBlocked(level, x, z) || locs().some(l => l.x === x && l.z === z),
                ...(trees.length ? { after: land => wayPastTree(land, trees, spot)!.steps } : {}),
            }),
        });
        if (!lit) return near();
        got.fires++;
        return fireAt(lit.x, lit.z);
    };
    /** Cooks raw fish until `more` is false or no fire burns. `pick` names the next one and `drops` the slots to empty. */
    const cookOnFire = async (more: () => boolean, pick: () => { id: number; slot: number } | undefined, drops: () => { slot: number }[]) => {
        for (let miss = 0; miss < 5 && !over() && more();) {
            const fire = await riverFire(), raw = pick();
            if (!raw || over()) break;
            if (!fire) { miss++; continue; }
            const had = held(raw.id), xp = cookingLeft();
            // A drop clears the pending action, so the drops of the last cook go out before the next one.
            await Promise.all([...drops().slice(0, USER_EVENT_CAP - 1).map(drop), s.direct({ type: 'useItemOnLoc', itemSlot: raw.slot, x: fire.x, z: fire.z, locId: fire.id, reason: 'SDK' })]);
            await waitPastLevelBox(s, () => over() || held(raw.id) < had || !fireAt(fire.x, fire.z), RIVER_FIRE_STEPS + 6);
            // A fire that dies in the cook still gives this fish, and the server takes no click before that.
            if (held(raw.id) >= had && !fireAt(fire.x, fire.z)) await waitUntil(s, () => over() || held(raw.id) < had, { timeoutTicks: 2 });
            if (held(raw.id) < had) {
                miss = 0;
                if (cookingLeft() < xp) got.cooked++;
                else got.burnt++;
            } else if (fireAt(fire.x, fire.z)) miss++;
        }
    };
    /** The drops of the cooked fish, the log of the next knife resets, and the start of the way back to the spots. */
    const backToSpots = async (drops: () => { slot: number }[]) => {
        const batch = () => drops().slice(0, USER_EVENT_CAP - 2).map(drop);
        if (held(NORMAL_LOGS) < 1) await chopLog(batch);
        for (let tries = 0; tries < 8 && !over(); tries++) {
            const left = drops().length, last = left <= USER_EVENT_CAP - 2;
            const spot = last ? riverSpot() : undefined, at = spot && pickFishingApproachTile(s, spot);
            const back = at && at.steps > 0 ? [s.direct({ type: 'walkTo', x: at.x, z: at.z, running: true, reason: 'SDK' })] : [];
            await Promise.all([...batch(), ...back]);
            if (!left) return;
            // A drop that lands in the fishing loop reads as a changed pack there.
            await waitUntil(s, () => over() || drops().length < left, { timeoutTicks: 4 });
            if (last && !drops().length) return;
        }
    };
    /** Cooks raw sardines until Cooking 15 (trout level) and all raw shrimps, then drops the leftovers. */
    const cookSardines = async () => {
        if (!riverSpot()) await walkTo(LUMBRIDGE_RIVER, 'the river');
        await cookOnFire(() => held(RAW_SHRIMPS) > 0 || (level('Cooking') < SARDINE_TARGET_LEVEL && held(RAW_SARDINE) > 0),
            () => inv().find(i => i.id === RAW_SHRIMPS) ?? inv().find(i => i.id === RAW_SARDINE), sardineTrash);
        if (level('Cooking') >= SARDINE_TARGET_LEVEL) await backToSpots(sardineTrash);
    };
    let wieldTried = false;
    /** An axe in an empty hand frees a slot for a fish. */
    const wieldAxe = async () => {
        if (wieldTried || (s.sdk.getState()?.equipment ?? []).some(i => i.slot === 3)) return;
        const axe = inv().find(i => i.id === bestAxe());
        const wield = axe?.optionsWithIndex?.find(o => /^wield$/i.test(o.text));
        if (!axe || !wield) return;
        wieldTried = true;
        await s.direct({ type: 'useInventoryItem', slot: axe.slot, optionIndex: wield.opIndex, reason: 'SDK' });
        await waitUntil(s, () => over() || !!wornAxe(), { timeoutTicks: 2 });
    };
    /** Leaves the cooked fish at the nearest bank and keeps the kit. The loop walks back to the river. */
    const bankFood = async () => {
        const p = pos()!, n = cooked();
        const bank = defaultNearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, cfg.deps)[0];
        if (!bank) throw Error('lumbridge fly food: no bank known');
        await walkTo(bank, 'the bank');
        await ensureSessionBankOpen(s, over, 15, 'lumbridge fly food');
        await depositPack(s, item => KIT.has(item.id));
        foodLoads--;
        got.banked += n - cooked();
    };
    /** Cooks the raw fish of the pack on a fire, salmon first, takes the next log and starts the walk back. */
    const cookLoad = async () => {
        const t0 = s.tick(), before = { ...got };
        // The load that finishes Cooking stays in the pack as food for the next rows, and a food load goes to the bank.
        const toBank = riverFoodLoad({ toBank: foodLoads, raw: rawHeld(), trout: held(RAW_TROUT), rawXp: rawXp(), cookingLeft: cookingLeft() });
        const keep = toBank || rawXp() >= cookingLeft();
        const spent = () => food().filter(i => !keep || i.id === RIVER_BURNT);
        await cookOnFire(() => rawHeld() > 0 && cookingLeft() > 0,
            // Salmon takes Cooking 25.
            () => inv().find(i => i.id === RAW_SALMON && level('Cooking') >= 25) ?? inv().find(i => i.id === RAW_TROUT), spent);
        got.loads++;
        const t1 = s.tick();
        if (!over() && !done() && !toBank) await backToSpots(spent);
        console.log(`RIVER_COOK ${JSON.stringify({ ticks: s.tick() - t0, logTicks: s.tick() - t1, cooked: got.cooked - before.cooked, burnt: got.burnt - before.burnt, fires: got.fires - before.fires, keep, cookingLeft: cookingLeft(), fishingLeft: fishingLeft() })}`);
    };

    const cheapestRaw = (st: BotWorldState) => (st.inventory.length < 28 ? [] : [
        ...st.inventory.filter(i => i.id === RAW_TROUT),
        ...(lastLoad ? st.inventory.filter(i => i.id === RAW_SALMON) : []),
    ]);
    const fishLoad = async (catches: number) => {
        if (free() < 1) {
            const spare = food().find(i => i.id === RIVER_BURNT) ?? cheapestRaw(s.sdk.getState()!)[0] ?? food()[0];
            if (!spare) throw Error('lumbridge fly: no free slot for the next fish');
            await drop(spare);
            await waitUntil(s, () => over() || free() > 0, { timeoutTicks: 4 });
        }
        const amount = Math.max(1, Math.min(catches, held(FEATHERS)));
        await runStagedFishing(driver, {
            method: 'fly', amount, cap: Math.max(1, cap - used()), maxAttempts: Math.max(40, amount * 4),
            progressTicks: Number(resolveSetting(cfg, 'PROGRESS_TICKS') ?? 420), xpRate: Number(resolveSetting(cfg, 'FISHING_XP_RATE') ?? 25),
            ...(fishingLeft() > 0 ? { untilLevel } : {}),
            knife: { make1: componentId('skill_multi3:make1_a'), dropPick: cheapestRaw },
        });
    };

    let failure = '';
    try {
        if (!done()) await split.time('kit', () => ensureKit(kitFor ?? LUMBRIDGE_RIVER));
        if (kitRunes.length && !over()) await split.time('kit', runesFromBetty);
        if (!kitFor && !over() && steelAxePays(cookingLeft(), bestAxe(), held(COINS)) && free() > 0) await split.time('kit', () => toolFromShop('axe'));
        const fishingXp = () => s.sdk.getSkillXp('Fishing') ?? 0;
        let faults = 0, idle = 0, seen = fishingXp();
        while (!kitFor && !over() && !done()) {
            const tick0 = s.tick();
            // A cooked food load goes to the bank, also in a run that goes on after a stop with it in the pack.
            if (foodLoads > 0 && rawHeld() === 0 && cooked() >= RIVER_FOOD_LOAD) {
                await split.time('bank', bankFood);
                continue;
            }
            if (cook99 && (level('Cooking') < SARDINE_TARGET_LEVEL || held(RAW_SHRIMPS) > 0)) {
                if (held(RAW_SARDINE) + held(RAW_SHRIMPS) < 1) {
                    await split.time('kit', () => ensureKit(LUMBRIDGE_RIVER));
                    continue;
                }
                await split.time('cook', cookSardines);
                continue;
            }
            if (cook99 && level('Cooking') >= SARDINE_TARGET_LEVEL && sardineTrash().length > 0) {
                const n = sardineTrash().length;
                await Promise.all(sardineTrash().slice(0, USER_EVENT_CAP).map(drop));
                await waitUntil(s, () => over() || sardineTrash().length < n, { timeoutTicks: 4 });
                continue;
            }
            if (lackNow()) await split.time('kit', () => ensureKit(LUMBRIDGE_RIVER));
            const spotSeen = () => !!riverSpot();
            if (!spotSeen()) await split.time('walk', async () => {
                // The walk ends where the first spot comes into view, so a north school needs no way back.
                const walk = () => defaultApproach(s, LUMBRIDGE_RIVER, () => over() || spotSeen(), cfg.deps);
                await (s.sdk.getState()?.bank?.isOpen ? walkFromBank(s, walk) : walk());
                if (!spotSeen()) await walkTo(LUMBRIDGE_RIVER, 'the river');
            });
            // A run that stopped at the fire holds cooked fish. The rest of its raw fish is cooked first, and the cooks drop
            // the cooked ones; without raw fish they are dropped here.
            const stopped = cookingLeft() > 0 && food().length > 0;
            while (stopped && !over() && !rawHeld() && food().length > 0) {
                const n = food().length;
                await Promise.all(food().slice(0, USER_EVENT_CAP).map(drop));
                await waitUntil(s, () => over() || food().length < n, { timeoutTicks: 4 });
            }
            const load = lumbridgeLoad({ trout: held(RAW_TROUT), salmon: held(RAW_SALMON), free: free(), fishingLeft: fishingLeft(), cookingLeft: cookingLeft() });
            lastLoad = load.last;
            if (load.catches > 0 && !(stopped && rawHeld() > 0)) {
                // The knife reset takes a log. A run starts without one, and a stop beside a fire leaves none.
                await wieldAxe();
                if (held(NORMAL_LOGS) < 1 && !(await split.time('cook', () => chopLog())) && !over()) throw Error('lumbridge fly: no tree beside the river gave a log');
                try {
                    await split.time('fish', () => fishLoad(load.catches));
                } catch (e) {
                    // Another load or another spot mends each of these: the pack is full, both schools are out of reach, a
                    // random event or a goblin hit the account, or a late drop changed the pack.
                    const mends = /pack capacity|bait exhausted|no compatible native spot|dispatch limit|health or plane changed|protected assets changed|target unobserved/;
                    if (fishingXp() > seen) faults = 0;
                    if (over() || !mends.test(String(e)) || ++faults > 6) throw e;
                    console.log(`RIVER_FISH_AGAIN ${JSON.stringify({ why: String(e), faults, raw: rawHeld() })}`);
                }
                seen = fishingXp();
            }
            if (!over() && !done() && rawHeld() > 0 && cookingLeft() > 0) await split.time('cook', cookLoad);
            if (s.tick() > tick0) idle = 0;
            else if (++idle > 5) throw Error('lumbridge fly: no progress');
            else await waitTicks(s, 1);
        }
        // Raw fish that no cook takes any more only fill the pack of the next row. A pack full of food drops one cooked
        // fish (salmon first so Death Plateau keeps trout) before touching the rod, so later rows still have the rod.
        if (done() && untilLevel === 99 && !kitFor) {
            const slots = lumbridgeFinishDrops(inv(), free());
            await Promise.all(slots.map(slot => drop({ slot })));
        }
    } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
    }

    const died = sessionDied(firstPlayer, pos());
    const ok = !failure && !died && (kitFor ? !lackNow() || (!!unmet && !over()) : done());
    const { kit, walk, fish, cook, bank } = split.ticks;
    // `stopped ... died=false` is the line of a safe stop (scripts/route/retry-safe-stop.ts): the same step goes on after it.
    // A cast or a walk that the stop cuts off throws, so the stop decides and not the failure.
    const line = `${!ok && !died && (stop() || used() >= cap) ? 'stopped ' : ''}lumbridge_${kitFor ? 'kit' : 'fly'} ok=${ok} level=${level('Fishing')} cooking=${level('Cooking')} cooked=${got.cooked} burnt=${got.burnt}`
        + ` loads=${got.loads} fires=${got.fires} food=${cooked()} raw=${rawHeld()} feathers=${held(FEATHERS)} coins=${held(COINS)}`
        + ` ticks=${used()} kitTicks=${kit} walkTicks=${walk} fishTicks=${fish} cookTicks=${cook} bankTicks=${bank} banked=${got.banked} otherTicks=${Math.max(0, used() - kit - walk - fish - cook - bank)}`
        + `${unmet ? ` unmet=${unmet}` : ''}${failure ? ` failure=${failure}` : ''}${ok ? '' : ` died=${died}`}`;
    return {
        ok,
        kind: ok ? 'completed' : died ? 'died' : 'failed',
        detail: line,
        delta: { elapsedTicks: used() },
        recoverable: !ok,
        summary: { level: level('Fishing'), cooking: level('Cooking'), ...got, ticks: used(), kitTicks: kit, walkTicks: walk, fishTicks: fish, cookTicks: cook, bankTicks: bank, ...(failure ? { failure } : {}) },
        resultLine: line,
    };
}


export function karambwanBankTile(
    completedQuests: ReadonlySet<string> = new Set(),
    bankOverride?: string,
): { x: number; z: number; level: number } {
    const override = bankOverride?.trim().toLowerCase();
    if (override === 'draynor') return { ...DRAYNOR_FISH_BANK };
    if (override === 'shilo') return { ...SHILO_FISH_BANK };
    for (const q of completedQuests) {
        if (/shilo|zombiequeen/i.test(q)) return { ...SHILO_FISH_BANK };
    }
    return { ...DRAYNOR_FISH_BANK };
}

export function karambwanTripCapacity(freeSlots: number, hasLoadedVessel: boolean): number {
    return Math.max(0, freeSlots - (hasLoadedVessel ? 1 : 0));
}

export async function runBankedKarambwanFishing(
    s: Session,
    method: 'karambwanji' | 'karambwan',
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<GatherOutcome> {
    const rawTarget =
        cfg.target?.count ??
        (cfg.args[1] !== undefined && /^[0-9]+$/.test(cfg.args[1]) ? Number(cfg.args[1]) : undefined) ??
        Number(resolveSetting(cfg, 'AMOUNT') ?? resolveSetting(cfg, 'TARGET_COUNT') ?? resolveSetting(cfg, 'BATCH_UNITS') ?? 27);
    const target = Number(rawTarget);
    const cap =
        cfg.target?.capTicks ??
        (cfg.args[2] !== undefined && /^[0-9]+$/.test(cfg.args[2]) ? Number(cfg.args[2]) : undefined) ??
        Number(resolveSetting(cfg, 'CAP') ?? 3000);
    if (!Number.isSafeInteger(target) || target < 1 || !Number.isSafeInteger(cap) || cap < 1) {
        throw Error(`invalid banked ${method} fishing target/cap`);
    }
    const profile = FISH_PROFILES[method];
    const primaryId = profile.products[0]!;
    const start = s.tick();
    const used = () => s.tick() - start;
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const firstPlayer = s.sdk.getState()?.player;
    const over = () => ended || stop() || sessionDied(firstPlayer, s.sdk.getState()?.player) || used() >= cap;
    const pos = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const freeSpace = () => 28 - inv().length;
    const bankCount = (id: number) =>
        countById((s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? []), id);

    await waitUntil(s, () => over() || (!!pos() && (s.sdk.getSkill('Fishing')?.level ?? 0) > 0), { timeoutTicks: 20 });
    const fishingLevel = s.sdk.getSkill('Fishing')?.level ?? 0;
    if (fishingLevel < profile.level) {
        const msg = `no fishing progress: ${method} requires Fishing ${profile.level}, observed ${fishingLevel}`;
        return { ok: false, kind: 'refused', detail: msg, delta: { elapsedTicks: used() }, recoverable: false, resultLine: msg };
    }
    const clientQuests = questFlags(s.client);
    const mockQuests = (s.sdk.getState() as { quests?: readonly { name?: string; state?: string }[] } | undefined)?.quests;
    const rawQuests = clientQuests && clientQuests.some(q => q.state !== 'unknown')
        ? clientQuests
        : (mockQuests ?? clientQuests ?? []);
    const completedQuests = new Set<string>(
        rawQuests
            .filter(q => typeof q.name === 'string' && q.state === 'complete')
            .map(q => q.name!.toLowerCase()),
    );
    const bankSpot = karambwanBankTile(completedQuests, resolveSetting(cfg, 'KARAMBWAN_BANK'));
    const needsDraynorFare = bankSpot.x === DRAYNOR_FISH_BANK.x && bankSpot.z === DRAYNOR_FISH_BANK.z;
    const DRAYNOR_FERRY_FARE = 60;
    const COINS_ID = 995;
    const fishKnifeOn = resolveSetting(cfg, 'FISH_KNIFE') !== '0';
    const preserveKnifeReset = fishKnifeOn && FISH_KNIFE_RESET[method] !== null;
    const fishSpot = method === 'karambwanji' ? KARAMBWANJI_LAKE : KARAMBWAN_POINT;
    const xpRate = Number(resolveSetting(cfg, 'FISHING_XP_RATE') ?? 25);
    const progressTicks = Number(resolveSetting(cfg, 'PROGRESS_TICKS') ?? 420);

    const travel = async (to: { x: number; z: number; level: number }, label: string) => {
        if (over()) throw Error(`banked ${method} stopped before travel to ${label}`);
        const p = pos();
        if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 3) return;
        if (cfg.deps?.walkTargetPersist) {
            const res = await cfg.deps.walkTargetPersist(s, to);
            if (!res.ok) throw Error(`banked ${method} walk to ${label} failed: ${res.detail ?? res.reason ?? 'unreachable'}`);
            return;
        }
        if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 20) {
            const res = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 2 }], { stop: over });
            if (res.ok) return;
        }
        const world = await getWorld();
        const res = await goTo(s, world, to, accountOf(s));
        if (!res.ok) throw Error(`banked ${method} route to ${label} failed: ${res.detail ?? 'unreachable'}`);
    };

    const fastDirect = hasDirectChannel(s);
    const openBank = async () => {
        if (s.sdk.getState()?.bank?.isOpen && (!s.bankObservation || !!s.bankObservation())) return;
        if (fastDirect && typeof s.sdk.sendInteractLoc === 'function') {
            const p = pos();
            const nearBank = !!p && p.level === bankSpot.level && Math.max(Math.abs(p.worldX - bankSpot.x), Math.abs(p.worldZ - bankSpot.z)) <= 10;
            if (nearBank) {
                const pick = findBankBooth(s, undefined, 10);
                if (pick?.op) {
                    const genBefore = s.bankObservation?.()?.generation ?? -1;
                    await dismissDialogs(s, over);
                    const reply = await s.sdk.sendInteractLoc(pick.loc.x, pick.loc.z, pick.loc.id, pick.op.opIndex);
                    if (reply.success) {
                        const opened = await waitUntil(
                            s,
                            () =>
                                over() ||
                                (!!s.sdk.getState()?.bank?.isOpen &&
                                    (!s.bankObservation || (s.bankObservation()?.generation ?? -1) > genBefore)),
                            { timeoutTicks: 10 },
                        );
                        if (opened && s.sdk.getState()?.bank?.isOpen) return;
                    }
                }
            }
        }
        await ensureSessionBankOpen(s, over, 15, `banked ${method}`);
    };

    const closeBank = () => closeSessionBank(s, fastDirect, over);

    const withdrawOne = async (id: number, n: number) => {
        if (n < 1) return;
        const row = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === id);
        const before = held(id);
        if (!row || bankCount(id) < n) throw Error(`next acquisition: item ${id} needs ${n}, bank holds ${bankCount(id)}`);
        if (!(await withdrawFast(s, row, n, { asNote: false })).success) {
            throw Error(`banked ${method}: withdraw item ${id} refused`);
        }
        await waitUntil(s, () => over() || held(id) >= before + n, { timeoutTicks: 10 });
    };

    const withdrawBatch = async (reqs: readonly { id: number; amount: number; fillAllIfFreeSlotsMatch?: boolean }[]) => {
        const todo = reqs.filter(r => r.amount > 0);
        if (!todo.length) return;
        if (!fastDirect) {
            for (const req of todo) await withdrawOne(req.id, req.amount);
            return;
        }
        const snap = todo.map(req => {
            const row = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === req.id);
            if (!row || bankCount(req.id) < req.amount) {
                throw Error(`next acquisition: item ${req.id} needs ${req.amount}, bank holds ${bankCount(req.id)}`);
            }
            return { ...req, before: held(req.id) };
        });
        const res = await withdrawItemsBatchFast(
            s,
            snap.map(req => ({ id: req.id, amount: req.amount, asNote: false, fillAllIfFreeSlotsMatch: req.fillAllIfFreeSlotsMatch })),
            { stop: over, timeoutTicks: 10 },
        );
        const okAll = () => snap.every(req => held(req.id) >= req.before + req.amount);
        if (!res.ok || (!okAll() && !(await waitUntil(s, () => over() || okAll(), { timeoutTicks: 6 })))) {
            const failed = snap.find(req => held(req.id) < req.before + req.amount);
            if (failed) throw Error(`banked ${method}: withdraw item ${failed.id} refused`);
        }
    };

    let banked = 0;
    let trips = 0;
    let failure = '';
    const keepSet = method === 'karambwanji' ? new Set([303]) : new Set([3157, 3159, 3150]);
    if (needsDraynorFare) keepSet.add(COINS_ID);
    if (preserveKnifeReset) keepSet.add(KNIFE);
    const depositFiltered = async (retainIds: ReadonlySet<number>) => {
        const keepLogSlot = preserveKnifeReset ? protectedLogSlot(inv(), true) : undefined;
        if (fastDirect) {
            const reqs: { id: number; amount: number }[] = [];
            const seenIds = new Set<number>();
            for (const item of inv()) {
                if (retainIds.has(item.id)) continue;
                if (keepLogSlot !== undefined && item.id === NORMAL_LOGS) {
                    if (!seenIds.has(NORMAL_LOGS)) {
                        seenIds.add(NORMAL_LOGS);
                        const excess = held(NORMAL_LOGS) - 1;
                        if (excess > 0) reqs.push({ id: NORMAL_LOGS, amount: excess });
                    }
                    continue;
                }
                if (seenIds.has(item.id)) continue;
                seenIds.add(item.id);
                reqs.push({ id: item.id, amount: -1 });
            }
            if (reqs.length > 0) {
                const depRes = await depositItemsBatchFast(s, reqs, { stop: over, timeoutTicks: 10 });
                const allCleared = reqs.every(r => (r.id === NORMAL_LOGS && keepLogSlot !== undefined ? held(NORMAL_LOGS) <= 1 : held(r.id) === 0));
                if (depRes.ok && allCleared) return;
            } else {
                return;
            }
        }
        for (const item of [...inv()]) {
            if (retainIds.has(item.id)) continue;
            if (keepLogSlot !== undefined && item.id === NORMAL_LOGS && item.slot === keepLogSlot) continue;
            const live = inv().find(i => i.id === item.id && i.slot === item.slot);
            if (!live) continue;
            if (keepLogSlot !== undefined && item.id === NORMAL_LOGS) {
                const beforeLogs = held(NORMAL_LOGS);
                if (beforeLogs > 1) {
                    const dep = await depositFast(s, live, 1);
                    if (dep.success) {
                        await waitUntil(s, () => over() || held(NORMAL_LOGS) < beforeLogs, { timeoutTicks: 10 });
                    }
                }
            } else {
                await depositObserved(s, live);
            }
        }
    };
    const postTripRetainSet = new Set<number>();
    if (method === 'karambwanji') postTripRetainSet.add(303);
    else {
        postTripRetainSet.add(3157);
        postTripRetainSet.add(3159);
    }
    if (needsDraynorFare) postTripRetainSet.add(COINS_ID);
    if (preserveKnifeReset) postTripRetainSet.add(KNIFE);

    try {
        while (banked < target && !over()) {
            await travel(bankSpot, 'bank');
            await openBank();
            const primaryBeforeDeposit = held(primaryId);
            try {
                await depositFiltered(keepSet);
                if (method === 'karambwanji') {
                    // Also deposit any pre-existing karambwanji before starting a fresh trip.
                    const heldBait = inv().find(i => i.id === 3150);
                    if (heldBait) {
                        if (fastDirect) {
                            await depositItemsBatchFast(s, [{ id: 3150, amount: -1 }], { stop: over, timeoutTicks: 10 });
                            const remainingBait = inv().find(i => i.id === 3150);
                            if (remainingBait) await depositObserved(s, remainingBait);
                        } else {
                            await depositObserved(s, heldBait);
                        }
                    }
                }
            } finally {
                banked += Math.max(0, primaryBeforeDeposit - held(primaryId));
            }
            if (banked >= target || over()) {
                await closeBank();
                break;
            }
            const tripWithdraws: { id: number; amount: number; fillAllIfFreeSlotsMatch?: boolean }[] = [];
            let plannedNewSlots = 0;
            if (needsDraynorFare && held(COINS_ID) < DRAYNOR_FERRY_FARE) {
                tripWithdraws.push({ id: COINS_ID, amount: DRAYNOR_FERRY_FARE - held(COINS_ID) });
                if (held(COINS_ID) === 0) plannedNewSlots += 1;
            }
            if (method === 'karambwanji') {
                if (held(303) < 1) {
                    if (bankCount(303) < 1) throw Error('next acquisition: small fishing net 303 required for karambwanji');
                    tripWithdraws.push({ id: 303, amount: 1 });
                }
                if (tripWithdraws.length > 0) await withdrawBatch(tripWithdraws);
            } else {
                let willHoldLoaded = held(3159) > 0;
                if (held(3157) < 1 && held(3159) < 1) {
                    if (bankCount(3159) > 0) {
                        tripWithdraws.push({ id: 3159, amount: 1 });
                        willHoldLoaded = true;
                        plannedNewSlots += 1;
                    } else if (bankCount(3157) > 0) {
                        tripWithdraws.push({ id: 3157, amount: 1 });
                        plannedNewSlots += 1;
                    } else {
                        throw Error('next acquisition: karambwan vessel 3157 required for karambwan');
                    }
                }
                const remFree = Math.max(0, freeSpace() - plannedNewSlots);
                const capSlots = karambwanTripCapacity(remFree, willHoldLoaded);
                const remaining = Math.max(0, target - banked - (willHoldLoaded ? 1 : 0) - held(3150));
                const wantBait = Math.min(capSlots, remaining, bankCount(3150));
                if (wantBait > 0) {
                    tripWithdraws.push({ id: 3150, amount: wantBait, fillAllIfFreeSlotsMatch: !willHoldLoaded && wantBait >= remFree });
                }
                if (tripWithdraws.length > 0) await withdrawBatch(tripWithdraws);
                if (held(3150) === 0 && held(3159) === 0) {
                    await closeBank();
                    if (banked > 0) break;
                    throw Error('next acquisition: raw karambwanji 3150 required for karambwan');
                }
            }
            await walkFromBank(s, () => travel(fishSpot, `${method} fishing spot`));
            // Measure freeSpace after travel because ferry fare coins may occupy one pack slot.
            const tripAmount =
                method === 'karambwanji'
                    ? Math.min(target - banked, freeSpace())
                    : Math.min(target - banked, held(3150) + (held(3159) > 0 ? 1 : 0));
            if (tripAmount < 1) {
                if (held(primaryId) === 0) throw Error(`banked ${method} no free space at ${method} fishing spot`);
                break;
            }
            const remainingTicks = Math.max(1, cap - used());
            const autoKarambwanjiKnife =
                preserveKnifeReset &&
                hasKnifeAndLogs(inv())
                    ? { make1: componentId('skill_multi3:make1_a'), drop: false }
                    : undefined;
            try {
                await runStagedFishing(createFishingDriver(s, over), {
                    method,
                    amount: tripAmount,
                    cap: remainingTicks,
                    maxAttempts: Math.max(40, tripAmount * 4),
                    progressTicks,
                    xpRate,
                    knife: autoKarambwanjiKnife,
                });
            } catch (fishErr) {
                // Karambwan casts can miss and consume bait, and karambwanji packs can fill with shrimp/karambwanji; bank what was caught.
                const packFull = method === 'karambwanji' && /fishing pack capacity before next native roll/i.test(String(fishErr)) && held(primaryId) > 0;
                const baitOut = method === 'karambwan' && /fishing bait exhausted/i.test(String(fishErr)) && held(primaryId) > 0;
                if (!packFull && !baitOut) {
                    throw fishErr;
                }
            }

            await travel(bankSpot, 'bank');
            await openBank();
            const beforeBank = held(primaryId);
            try {
                await depositFiltered(postTripRetainSet);
            } finally {
                banked += Math.max(0, beforeBank - held(primaryId));
            }
            trips++;
            await closeBank();
        }
    } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
    }
    const ok = !failure && banked > 0 && !sessionDied(firstPlayer, s.sdk.getState()?.player);
    const line = `banked_${method} ok=${ok} banked=${banked} target=${target} trips=${trips} ticks=${used()}${failure ? ` failure=${failure}` : ''}`;
    return {
        ok,
        kind: ok ? 'completed' : sessionDied(firstPlayer, s.sdk.getState()?.player) ? 'died' : 'failed',
        detail: line,
        delta: { items: { [primaryId]: banked }, elapsedTicks: used() },
        recoverable: !ok,
        summary: { method, banked, target, trips, ticks: used(), ...(failure ? { failure } : {}) },
        resultLine: line,
    };
}

export async function runFishingSession(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    switch (cfg.method) {
        case 'karambwanji':
        case 'karambwan':
            return runBankedKarambwanFishing(s, cfg.method, cfg, stop);
        case 'shark': {
            const r = await supplySharks(s, {
                ...effectiveSharkOrder(cfg),
                knife: resolveSetting(cfg, 'FISH_KNIFE') !== '0',
                stop,
                cookSharks: cfg.deps?.cookSharks,
            });
            console.log('SHARK_ORDER_RESULT ' + JSON.stringify(r));
            const line = sharkSummary(r);
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : r.died ? 'died' : 'failed',
                detail: line,
                delta: { items: { 385: r.banked }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'cage':
        case 'harpoon':
            return runCatherbyGatherFish(s, cfg, stop);
        case 'fishcook':
            return runFishcook(s, cfg, stop);
        case 'village': {
            const o = parseVillageOrder(cfg);
            const r = await runVillageFishing(s, o, stop, {
                bank: cfg.deps?.runBankProfile,
                cookingRecipes: cfg.deps?.cookingRecipes,
                nativeHeatSources: cfg.deps?.nativeHeatSources,
                runCookingBatch: cfg.deps?.runCookingBatch,
            });
            const line = 'VILLAGE_FISHING ' + JSON.stringify(r);
            console.log(line);
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { elapsedTicks: r.ticks ?? 0 },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'staged': {
            const rawMethod = cfg.spot ?? cfg.args[0] ?? resolveSetting(cfg, 'METHOD') ?? 'fly';
            if ((rawMethod === 'karambwanji' || rawMethod === 'karambwan') && (resolveSetting(cfg, 'BANKED') === '1' || cfg.handling === 'bank')) {
                return runBankedKarambwanFishing(s, rawMethod, cfg, stop);
            }
            if (rawMethod === 'fly' && resolveSetting(cfg, 'FISH_BANK') === 'lumbridge') return runLumbridgeFlyCooking(s, cfg, stop);
            if (
                (rawMethod === 'fly' || rawMethod === 'riverBait') &&
                (resolveSetting(cfg, 'BANKED') === '1' || resolveSetting(cfg, 'FISH_BANK') === 'shilo' || cfg.handling === 'bank')
            ) {
                return runShiloFlyFishing(s, rawMethod, cfg, stop);
            }
            const amount = cfg.target?.count ?? Number(cfg.args[1] ?? resolveSetting(cfg, 'AMOUNT') ?? 10);
            const cap = cfg.target?.capTicks ?? Number(cfg.args[2] ?? resolveSetting(cfg, 'CAP') ?? 1000);
            if (!(rawMethod in FISH_PROFILES) && rawMethod !== 'shark') throw Error('account method amount cap required');
            if (!Number.isSafeInteger(amount) || amount < 1 || !Number.isSafeInteger(cap) || cap < 1) {
                throw Error('account method amount cap required');
            }
            const start = s.tick();
            const entry = s.sdk.getState();
            const entryHp = entry ? fishingStateHp(entry) : 0;
            const invInit = entry?.inventory ?? s.sdk.getInventory() ?? [];
            const fishKnifeSetting = resolveSetting(cfg, 'FISH_KNIFE');
            const fishDropSetting = resolveSetting(cfg, 'FISH_DROP');
            const hasReset = rawMethod in FISH_KNIFE_RESET && !!FISH_KNIFE_RESET[rawMethod as FishMethod];
            const useKnife = fishKnifeSetting !== '0' && hasReset && (fishKnifeSetting === '1' || hasKnifeAndLogs(invInit));
            const autoDrop = fishDropSetting === '1' || (fishKnifeSetting !== '1' && fishDropSetting !== '0' && amount > Math.max(1, 28 - invInit.length));
            const knife = useKnife ? { make1: componentId('skill_multi3:make1_a'), drop: autoDrop } : undefined;
            const catches: { tick: number; xp: number }[] = [];
            let seen = entry ? fishingStateXp(entry) : 0;
            const offRate = s.onTick(() => {
                const now = s.sdk.getState();
                const x = now ? fishingStateXp(now) : seen;
                if (x > seen) catches.push({ tick: s.tick(), xp: x });
                seen = x;
            });
            try {
                const result =
                    rawMethod === 'shark'
                        ? await catchSharks(
                              s,
                              amount,
                              () => {
                                  const current = s.sdk.getState();
                                  return (
                                      stop() ||
                                      s.tick() - start >= cap ||
                                      !current?.player ||
                                      entryHp < 1 ||
                                      fishingStateHp(current) !== entryHp ||
                                      current.player.lifeId !== entry?.player?.lifeId ||
                                      current.player.level !== entry?.player?.level
                                  );
                              },
                              SHARK_PROGRESS_TICKS,
                              { knife: fishKnifeSetting !== '0' },
                          )
                        : await runStagedFishing(createFishingDriver(s, stop), {
                              method: rawMethod as FishMethod,
                              amount,
                              cap,
                              maxAttempts: Number(resolveSetting(cfg, 'MAX_ATTEMPTS') ?? 100),
                              progressTicks: Number(resolveSetting(cfg, 'PROGRESS_TICKS') ?? 420),
                              xpRate: Number(resolveSetting(cfg, 'FISHING_XP_RATE') ?? 25),
                              ...(resolveSetting(cfg, 'FISH_UNTIL_LEVEL') ? { untilLevel: Number(resolveSetting(cfg, 'FISH_UNTIL_LEVEL')) } : {}),
                              knife,
                          });
                offRate();
                if (catches.length > 1) {
                    const a = catches[0]!;
                    const b = catches.at(-1)!;
                    const per = (b.tick - a.tick) / (catches.length - 1);
                    console.log(
                        `FISH_RATE method=${rawMethod} knife=${knife ? 1 : 0} catches=${catches.length} ticksPerCatch=${per.toFixed(2)} xpPerTick=${((b.xp - a.xp) / (b.tick - a.tick)).toFixed(1)} runTicks=${s.tick() - start}`,
                    );
                }
                const line = JSON.stringify(result);
                return {
                    ok: true,
                    kind: 'completed',
                    detail: line,
                    delta: { elapsedTicks: s.tick() - start },
                    recoverable: false,
                    summary: result,
                    resultLine: line,
                };
            } finally {
                offRate();
            }
        }
        default:
            return {
                ok: false,
                kind: 'refused',
                detail: `unknown fishing method: ${cfg.method}`,
                delta: { elapsedTicks: 0 },
                recoverable: false,
            };
    }
}

export async function runFishingCli(account: string, cfg: NormalizedGatherConfig): Promise<number> {
    if (cfg.method === 'village') {
        const order = parseVillageOrder(cfg);
        villagePolicy(order, cfg.deps?.cookingRecipes?.().recipes);
        let stopped = false;
        const s = await openBot(account, { onStop: async () => { stopped = true; } });
        let ok = false;
        try {
            const outcome = await runFishingSession(s, cfg, () => stopped);
            ok = outcome.ok;
        } finally {
            ok = await settle([s], ok, 'finite village fishing order');
        }
        process.exitCode = ok ? 0 : 1;
        return ok ? 0 : 1;
    }

    let journal: string | undefined;
    if (cfg.method === 'shark') {
        const orderKey = resolveSetting(cfg, 'ORDER_KEY');
        if (orderKey) {
            const config = effectiveSharkOrder(cfg);
            const problem = sharkOrderProblem(config);
            if (problem) {
                await finish([], false, problem);
                return 1;
            }
            try {
                journal = claimSharkOrder(SHARK_ORDER_DIR, account, orderKey, config);
            } catch (e) {
                await finish([], false, String(e));
                return 1;
            }
        }
    }

    let stopped = false;
    const s = await openBot(account, {
        onStop: async () => {
            stopped = true;
        },
    }).catch(e => finish([], false, `login: ${String(e)}`));
    try {
        const outcome = await runFishingSession(s, cfg, () => stopped);
        if (cfg.method === 'shark' && journal && outcome.summary) {
            settleSharkOrder(journal, outcome.summary as any);
        }
        await finish([s], outcome.ok, outcome.resultLine ?? outcome.detail ?? '');
        return outcome.ok ? 0 : 1;
    } catch (e) {
        await finish([s], false, String(e));
        return 1;
    }
}
