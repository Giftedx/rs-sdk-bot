// Unified crafting worker combining bowstrings, jewellery, jewellery-trip, legacy-jewelry, glass, and production.
// spins flax into bow strings | TIER: sapphire | emerald | ruby | diamond | dragonstone
import { healthFell } from '../../../core/src/hp-floor';
import { existsSync, readFileSync } from 'node:fs';
import { isStopFilePresent } from '../stop';
import { join } from 'node:path';
import { accountOf, borrowedFrom, chainTick, countItems, finish, getWorld, isRelogEnded, logoutSession, openBot, relogAllowed, relogSession, settle } from '../../../core/src/bot';
import { disembark, sail } from '../../../core/src/boat';
import { bankCargo } from '../../../core/src/cargo';
import { onEntrana } from '../../../core/src/danger';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import { gatherItems } from '../../../core/src/gather';
import { componentId } from '../../../core/src/logout';
import { RELOG_PENALTY_TICKS, relogBeatsWait } from '../../../core/src/relog-cost';
import { isLevelUpDialog } from '../../../core/src/tick-burst';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { offlineClock, RESPAWN_MARGIN_TICKS, type OfflineClock } from '../../../core/src/wait-offline';
import { goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { envReserveCounts } from '../../../core/src/walk-leg';
import { isServiceWindowOpen } from '../../../core/src/windows';
import { xpForLevel } from '../../../core/src/xp-curve';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import { abortable, executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { BotWorldState } from '../../../../vendor/rs-sdk/sdk/types';
import { CONTENT_DIR, packMap } from './catalog';
import {
    burstUseItemOnItem,
    depositItemsBatchFast,
    dismissDialogs,
    ensureFreshBankOpen,
    hasDirectChannel,
    noteUserEvent,
    reserveUserEvents,
    USER_EVENT_CAP,
    withdrawItemsBatchFast,
} from './burst';
import { itemMagicRecipe, jewelleryRecipes, type JewelleryRecipe } from './recipes';
import { runItemMagicBanked, walkCloseBank } from './magic';
import { cookingRecipes, runCookingBatch } from './cooking';
import {
    canSendCountNow,
    canWriteHeldUse,
    clearCountFlag,
    inventoryRecipes,
    menuBatchOption,
    productionEffect,
    runBlackDhideSetsCli,
    runInventoryBank,
    runProductionCli,
    runProgressiveProductionCli,
    runSoftenClayCli,
    runTanningCli,
    sendCountNow,
    writeHeldUse,
    type InventoryRecipe,
    type ProductionSnapshot,
    type Tile,
} from './crafting-production';
import { glassMenu } from './glass-menu';
import { actionSessionOwner, BANKS, finishActionSession, nearestBank, productionStopRequested, watchProductionLife } from './runtime';
import type { ArtisanExternalDeps, Session } from './types';
import { countById, countWhere } from '../../../core/src/inventory-count';

export * from './crafting-production';

let defaultBankJobRunner: ((s: Session, j: any, stop?: () => boolean) => Promise<any>) | undefined;
export function registerDefaultJewelleryBankJobRunner(fn: (s: Session, j: any, stop?: () => boolean) => Promise<any>) {
    defaultBankJobRunner = fn;
}

// ---- Spin Bowstrings (spin-bowstrings.ts) ----

const SEERS_BANK = { x: 2727, z: 3492, level: 0 };
const SEERS_BANK_BOOTH_ANCHOR = { x: 2727, z: 3494 };
const SEERS_BANK_EXIT = { x: 2726, z: 3478 };
const WHEEL_HOUSE = { x: 2715, z: 3471, level: 0 };
const SEERS_LADDER = { x: 2715, z: 3470, level: 0 };
// Seers flax west-gate pocket (2738,3444): directly inside the open west fence gap at (2736,3445),
// avoiding both fence 980 (2738,3451) and drifting north into the fenced (2738,3449) corner.
const SEERS_FLAX = { x: 2738, z: 3444, level: 0 };
const SEERS_FLAX_GATE = { x: 2736, z: 3445 };
const SEERS_FLAX_GATE_BOX = { minX: 2735, maxX: 2742, minZ: 3442, maxZ: 3446 };
const SEERS_LADDER_DOOR_BOX = { minX: 2714, maxX: 2718, minZ: 3472, maxZ: 3473 };
const GNOME_BANK = { x: 2445, z: 3425, level: 1 };
const GNOME_BANK_STAIRS_UP = { x: 2444, z: 3414, level: 0 };
const GNOME_BANK_STAIRS_DOWN = { x: 2445, z: 3415, level: 1 };
const GNOME_WHEEL_HOUSE = { x: 2475, z: 3400, level: 0 };
const GNOME_WHEEL_STAIRS_DOWN = { x: 2475, z: 3400, level: 1 };
const GNOME_FLAX = { x: 2470, z: 3404, level: 0 };

type SpinNearbyLoc = {
    id: number;
    name: string;
    x: number;
    z: number;
    level?: number;
    distance?: number;
    reachable?: boolean;
    optionsWithIndex?: readonly { text: string; opIndex: number }[];
};

export function pickSeersBankBooth(
    locs: readonly SpinNearbyLoc[],
    playerPos: { worldX: number; worldZ: number; level?: number } | null | undefined,
    anchor: { x: number; z: number } = SEERS_BANK_BOOTH_ANCHOR,
    maxDist = 13,
): (SpinNearbyLoc & { opIndex: number }) | undefined {
    if (!playerPos || (playerPos.level !== undefined && playerPos.level !== 0)) return undefined;
    let best: (SpinNearbyLoc & { opIndex: number }) | undefined;
    let bestKey = Infinity;
    for (const loc of locs) {
        if (!/^bank booth$/i.test(loc.name) || loc.reachable === false) continue;
        if (loc.level !== undefined && loc.level !== 0) continue;
        const playerDist = Math.max(Math.abs(loc.x - playerPos.worldX), Math.abs(loc.z - playerPos.worldZ));
        if (playerDist > maxDist) continue;
        const anchorDist = Math.abs(loc.x - anchor.x) + Math.abs(loc.z - anchor.z);
        if (Math.max(Math.abs(loc.x - anchor.x), Math.abs(loc.z - anchor.z)) > 10) continue;
        const opts = loc.optionsWithIndex ?? [];
        const op = opts.find(o => /^use-quickly$/i.test(o.text)) ?? opts.find(o => /^bank$/i.test(o.text));
        if (!op) continue;
        const key = anchorDist * 100 + playerDist;
        if (key < bestKey) {
            bestKey = key;
            best = { ...loc, opIndex: op.opIndex };
        }
    }
    return best;
}

export function pickReachableClimbLoc(
    locs: readonly SpinNearbyLoc[],
    locRe: RegExp,
    opName: string,
    nearTile: { x: number; z: number },
    playerPos: { worldX: number; worldZ: number; level?: number } | null | undefined,
    maxDist = 13,
    nearRadius = 2,
    playerBox?: { minX: number; maxX: number; minZ: number; maxZ: number },
): (SpinNearbyLoc & { opIndex: number }) | undefined {
    if (!playerPos) return undefined;
    if (
        playerBox
        && (playerPos.worldX < playerBox.minX
            || playerPos.worldX > playerBox.maxX
            || playerPos.worldZ < playerBox.minZ
            || playerPos.worldZ > playerBox.maxZ)
    ) {
        return undefined;
    }
    const opRe = new RegExp(`^${opName}$`, 'i');
    let best: (SpinNearbyLoc & { opIndex: number }) | undefined;
    let bestKey = Infinity;
    for (const loc of locs) {
        if (!locRe.test(loc.name) || loc.reachable === false) continue;
        const nearDist = Math.max(Math.abs(loc.x - nearTile.x), Math.abs(loc.z - nearTile.z));
        if (nearDist > nearRadius) continue;
        const playerDist = Math.max(Math.abs(loc.x - playerPos.worldX), Math.abs(loc.z - playerPos.worldZ));
        if (playerDist > maxDist) continue;
        const op = (loc.optionsWithIndex ?? []).find(o => opRe.test(o.text));
        if (!op) continue;
        const key = nearDist * 100 + playerDist;
        if (key < bestKey) {
            bestKey = key;
            best = { ...loc, opIndex: op.opIndex };
        }
    }
    return best;
}

export function pickSpinningFlaxLoc(
    locs: readonly SpinNearbyLoc[],
    playerPos: { worldX: number; worldZ: number; level?: number } | null | undefined,
    preferNear?: { x: number; z: number },
    opts?: { approachBox?: { minX: number; maxX: number; minZ: number; maxZ: number }; maxDist?: number },
): SpinNearbyLoc | undefined {
    if (!playerPos) return undefined;
    const box = opts?.approachBox;
    const maxDist = opts?.maxDist;
    let best: SpinNearbyLoc | undefined;
    let bestKey = Infinity;
    for (const loc of locs) {
        if (!/^flax$/i.test(loc.name) || loc.reachable === false) continue;
        const cheb = Math.max(Math.abs(loc.x - playerPos.worldX), Math.abs(loc.z - playerPos.worldZ));
        if (maxDist !== undefined && cheb > maxDist) continue;
        if (box && (loc.x < box.minX || loc.x > box.maxX || loc.z < box.minZ || loc.z > box.maxZ)) continue;
        const manhattan = Math.abs(loc.x - playerPos.worldX) + Math.abs(loc.z - playerPos.worldZ);
        const cardinalPenalty = manhattan === 1 ? 0 : 1;
        const nearPenalty = preferNear ? Math.abs(loc.x - preferNear.x) + Math.abs(loc.z - preferNear.z) : 0;
        const key = cardinalPenalty * 1_000_000 + manhattan * 1_000 + nearPenalty;
        if (key < bestKey) {
            bestKey = key;
            best = loc;
        }
    }
    return best;
}

export function spinMenuStep(dialog: { isOpen: boolean; options: readonly { text: string; componentId?: number }[] } | null, direct: boolean) {
    if (!dialog?.isOpen) return 'open';
    if (dialog.options.some(o => o.componentId === 8875)) return 'select';
    if (direct && dialog.options.length === 1 && /continue/i.test(dialog.options[0]!.text)) return 'open';
    return 'clear';
}

// Glassblowing after a level-up banner. The pipe-on-glass OPHELDU closes the banner itself (OpHeldUHandler ->
// Player.clearPendingAction -> closeModal) and starts the next batch in the same tick. A continue click ends the batch
// too (Player.executeScript clears the weak queue when it resumes the banner script) and costs one more tick.
// 'restart': send the fast restart with the banner open. 'stale': the banner of a restart already sent is still in
// the state. 'click': click continue first. 'other': no continue page.
export function glassLevelUpStep(
    dialog: { isOpen: boolean; pageId?: unknown; options: readonly { text: string }[] } | null | undefined,
    levelUp: boolean,
    fast: boolean,
    restartedPage: unknown,
): 'none' | 'restart' | 'stale' | 'click' | 'other' {
    if (!dialog?.isOpen) return 'none';
    const page = dialog.pageId;
    if (page !== undefined && page !== null && page === restartedPage) return 'stale';
    if (dialog.options.length !== 1 || !/continue/i.test(dialog.options[0]!.text)) return 'other';
    return levelUp && fast && page !== undefined && page !== null ? 'restart' : 'click';
}

export function spinLimits(maximum: number, reserve: number, cap: number, trips: number) {
    if (![maximum, reserve, cap, trips].every(Number.isSafeInteger) || maximum < 1 || reserve < 0 || cap < 1 || trips < 1) {
        throw Error('invalid finite spinning limits');
    }
    return { maximum, reserve, cap, trips };
}

export function spinAssets(items: readonly { id: number; count: number }[]) {
    const result: Record<number, number> = {};
    for (const row of items) {
        const id = row.id === 1780 ? 1779 : row.id === 1778 ? 1777 : row.id;
        result[id] = (result[id] ?? 0) + row.count;
    }
    return result;
}

export function spinConversion(before: { items: Record<number, number>; xp: number }, after: { items: Record<number, number>; xp: number }, remaining: number) {
    const made = (before.items[1779] ?? 0) - (after.items[1779] ?? 0);
    const valid =
        Number.isSafeInteger(made) &&
        made >= 0 &&
        made <= remaining &&
        [before.xp, after.xp].every(Number.isFinite) &&
        (made ? after.xp > before.xp : after.xp === before.xp) &&
        [...new Set([...Object.keys(before.items), ...Object.keys(after.items)])].every(k => {
            const id = +k;
            return (after.items[id] ?? 0) === (before.items[id] ?? 0) + (id === 1779 ? -made : id === 1777 ? made : 0);
        });
    if (!valid) throw Error('spinning conversion asset/XP mismatch');
    return made;
}

export function spinOwnedSession(
    raw: Session,
    requested: () => boolean = () => false,
    cleanupWithinDeadline: () => boolean = () => true,
    stopFile?: string,
) {
    const sdk = raw.sdk;
    const client = raw.client as { selfSlot?: number; executeBotAction?: unknown };
    const direct = raw.direct;
    const close = raw.close;
    const ended = raw.ended;
    const name = raw.name;
    const config = sdk.config;
    const endpoint = JSON.stringify([config?.host, config?.port, config?.gatewayUrl]);
    const slot = client?.selfSlot;
    const p = sdk.getState()?.player;
    const life = p?.lifeId;
    const respawns = p?.respawnCount ?? 0;
    const hp = sdk.getSkill('Hitpoints')?.level ?? 0;
    let lost = false;
    let cleaning = false;
    let endedNow = false;
    let loggedOut = false;
    let executor = client?.executeBotAction;
    void ended.then(e => {
        endedNow = true;
        loggedOut = e.reason === 'logged-out';
    });
    const owns = () => {
        const player = sdk.getState()?.player;
        if (
            raw.sdk !== sdk ||
            raw.client !== client ||
            (!cleaning && raw.direct !== direct) ||
            raw.close !== close ||
            raw.ended !== ended ||
            raw.name !== name ||
            sdk.config !== config ||
            JSON.stringify([config?.host, config?.port, config?.gatewayUrl]) !== endpoint ||
            client?.selfSlot !== slot ||
            client?.executeBotAction !== executor ||
            ((!loggedOut || player != null) && (player?.lifeId !== life || (player?.respawnCount ?? 0) !== respawns))
        ) {
            lost = true;
        }
        return !lost && typeof executor === 'function' && Number.isSafeInteger(slot) && Number.isSafeInteger(life);
    };
    const stopped = () =>
        !owns() ||
        endedNow ||
        productionStopRequested(name, requested, undefined, stopFile ?? process.env.STOP_FILE ?? '.practice/stop-spin-bowstrings') ||
        !sdk.getState()?.player ||
        sdk.getState()?.player?.isDead ||
        hp < 1 ||
        (sdk.getSkill('Hitpoints')?.level ?? 0) < hp ||
        !Number.isFinite(sdk.getStateAge()) ||
        sdk.getStateAge() < 0 ||
        sdk.getStateAge() > 5000;
    const cleanupUnsafe = () =>
        endedNow ||
        !cleanupWithinDeadline() ||
        !sdk.getState()?.player ||
        !!sdk.getState()?.player?.isDead ||
        (sdk.getSkill('Hitpoints')?.level ?? 0) < 7 ||
        !Number.isFinite(sdk.getStateAge()) ||
        sdk.getStateAge() < 0 ||
        sdk.getStateAge() > 5000;
    const guard = () => {
        if (!owns() || !cleanupWithinDeadline() || (cleaning ? cleanupUnsafe() : stopped())) {
            throw Error('spinning original session input unavailable');
        }
    };
    const guarded = new Proxy(sdk, {
        get(t, k, r) {
            const value = Reflect.get(t, k, r);
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (String(k).startsWith('send')) guard();
                      return value.apply(r, args);
                  }
                : value;
        },
    });
    const session = Object.create(raw) as Session;
    Object.defineProperties(session, {
        sdk: { value: guarded },
        bot: { value: new BotActions(guarded) },
        direct: {
            value: (a: Parameters<Session['direct']>[0]) => {
                guard();
                return direct.call(raw, a);
            },
        },
        close: {
            value: () => {
                if (!owns()) throw Error('spinning original close unavailable');
                return close.call(raw);
            },
        },
    });
    return {
        session,
        owns,
        stopped,
        cleanup: () => {
            cleaning = true;
        },
        settled: () => {
            if (cleaning) executor = client?.executeBotAction;
        },
    };
}

export function spinInputFailure(made: number, maximum: number, rawBank: number, reserve: number): string {
    return made < maximum && rawBank <= reserve ? 'no spinning progress: bank flax at reserve' : '';
}

function mergeSpinEnv(args: readonly string[], env: Record<string, string | undefined>): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = { ...env };
    for (const token of args) {
        const m = /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/.exec(token);
        if (m) out[m[1]!] = m[2]!;
    }
    return out;
}

export async function runSpinBowstrings(
    botName: string,
    restArgs: readonly string[],
    rawEnv: Record<string, string | undefined> = process.env,
    io: {
        open?: typeof openBot;
        ready?: (s: Session) => Promise<boolean>;
        finalize?: Parameters<typeof finishActionSession>[3];
        session?: Session;
        stop?: () => boolean;
    } = {},
): Promise<{ ok: boolean; made: number; spunTotal: number; ticks: number; summary: string; failure?: string }> {
    const env = mergeSpinEnv(restArgs, rawEnv);
    const posArgs = restArgs.filter(a => !/^[A-Z][A-Z0-9_]*=/.test(a));
    const PICK_FLAX = env.PICK_FLAX === '1';
    const DEPOSIT_CLUTTER = env.DEPOSIT_CLUTTER === '1';
    const PRODUCT_TARGET = env.PRODUCT_TARGET !== undefined ? Number(env.PRODUCT_TARGET) : undefined;
    const TARGET_LEVEL = env.TARGET_LEVEL !== undefined ? Number(env.TARGET_LEVEL) : undefined;
    if (PRODUCT_TARGET !== undefined && (!Number.isSafeInteger(PRODUCT_TARGET) || PRODUCT_TARGET < 1)) {
        throw Error('invalid finite spinning limits');
    }
    if (TARGET_LEVEL !== undefined && (!Number.isSafeInteger(TARGET_LEVEL) || TARGET_LEVEL < 2 || TARGET_LEVEL > 99)) {
        throw Error('invalid finite spinning limits');
    }
    const MAX_MAKE = Number(env.MAX_MAKE ?? (PRODUCT_TARGET !== undefined ? PRODUCT_TARGET : TARGET_LEVEL !== undefined ? 1_000_000 : 56));
    const RAW_RESERVE = Number(env.RAW_RESERVE ?? 50);
    const CAP = Number(posArgs[0] ?? env.CAP ?? 15000);
    const MAX_TRIPS = Number(env.MAX_TRIPS ?? (PICK_FLAX || PRODUCT_TARGET !== undefined ? Math.max(MAX_MAKE + 2, 100) : MAX_MAKE + 2));
    spinLimits(MAX_MAKE, RAW_RESERVE, CAP, MAX_TRIPS);
    const externalSession = io.session;
    let requested = false;
    const stopRequested = () => requested || !!io.stop?.();
    const raw = externalSession
        ?? (await (io.open ?? openBot)(botName, { onStop: async () => { requested = true; } }).catch(e => finish([], false, `login: ${String(e)}`)));
    const entryTick = raw.tick();
    const owner = externalSession ? undefined : actionSessionOwner(raw, stopRequested);
    const owned = spinOwnedSession(raw, stopRequested, () => raw.tick() - entryTick < CAP, env.STOP_FILE);
    let unwatch: (() => void) | undefined;
    let recovery: (() => Promise<void>) | undefined;
    let cleaning = false;
    const complete = async (ok: boolean, detail: string) => {
        if (externalSession || !owner) return;
        if (!owned.owns()) {
            console.log('RESULT fail spinning original session replaced; cleanup refused');
            process.exitCode = 1;
            return;
        }
        owned.cleanup();
        await finishActionSession(owner, ok, detail, io.finalize ?? finish, async () => {
            owned.settled();
            if (!owned.owns()) throw Error('spinning cleanup owner unavailable');
            const result = await logoutSession(owner.cleanup);
            if (!owned.owns()) throw Error('spinning cleanup owner changed');
            return result;
        });
    };
    try {
        if (!await (io.ready ? io.ready(raw) : waitUntil(owned.session, st => ((st?.inGame ?? false) && !!st?.player) || !owned.owns(), { timeoutTicks: 10 })) || !owned.owns()) {
            throw Error('spinning initial state unavailable');
        }
        if (owned.stopped()) throw Error('spinning stopped before admission');
        const s = owned.session;
        const pos = () => s.sdk.getState()?.player;
        const flaxCount = () => countById(s.sdk.getInventory(), 1779);
        const bowstringsCount = () => countItems(s, /^bow string$/i);
        const t0 = s.tick();
        const used = () => s.tick() - t0;
        let ended = false;
        void s.ended.then(() => { ended = true; });
        const over = () => used() >= CAP || ended || !owned.owns() || (cleaning ? hpMin < 7 || !!pos()?.isDead : owned.stopped());
        const snapshot = () => ({
            items: Object.fromEntries(s.sdk.getInventory().reduce((m, i) => m.set(i.id, (m.get(i.id) ?? 0) + i.count), new Map<number, number>())),
            xp: s.sdk.getSkillXp('Crafting') ?? 0,
        });
        const bankSnapshot = () => {
            const bank = s.bankObservation?.();
            if (!bank || !s.sdk.getState()?.bank.isOpen) throw Error('spinning bank stock unobserved');
            return { items: spinAssets([...bank.items, ...s.sdk.getInventory(), ...s.sdk.getEquipment()]), xp: s.sdk.getSkillXp('Crafting') ?? 0 };
        };
        let initialStock: ReturnType<typeof bankSnapshot> | undefined;
        const freshBank = async (directSeersBooth = false) => {
            if (hasDirectChannel(s) && s.sdk.getState()?.bank?.isOpen) {
                if ((await ensureFreshBankOpen(s, { waitObservation: true, stop: over, timeoutTicks: 10 })).ok) return;
            }
            if (s.sdk.getState()?.bank.isOpen) {
                await s.bot.closeBank();
                if (!await waitUntil(s, () => !s.sdk.getState()?.bank.isOpen, { timeoutTicks: 8 })) throw Error('spinning bank closure unobserved');
            }
            const generation = s.bankObservation?.()?.generation ?? -1;
            if (directSeersBooth && hasDirectChannel(s)) {
                const booth = pickSeersBankBooth((s.sdk.getState()?.nearbyLocs ?? []) as SpinNearbyLoc[], pos(), SEERS_BANK_BOOTH_ANCHOR, 16);
                if (booth) {
                    const dist = Math.max(Math.abs(booth.x - (pos()?.worldX ?? booth.x)), Math.abs(booth.z - (pos()?.worldZ ?? booth.z)));
                    await reserveUserEvents(s, 1);
                    await s.sdk.sendInteractLoc(booth.x, booth.z, booth.id, booth.opIndex);
                    const waitT = Math.min(18, Math.max(8, Math.ceil(dist / 2) + 6));
                    if (await waitUntil(s, () => over() || (!!s.sdk.getState()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation), { timeoutTicks: waitT })) {
                        if (s.sdk.getState()?.bank.isOpen) return;
                    }
                }
            }
            if (!(await s.bot.openBank()).success || !await waitUntil(s, () => !!s.sdk.getState()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation, { timeoutTicks: 10 })) {
                throw Error('spinning fresh bank unobserved');
            }
        };
        const xp0 = s.sdk.getSkillXp('Crafting') ?? 0;
        const protectedKit = DEPOSIT_CLUTTER
            ? []
            : s.sdk.getInventory().filter(i => !/^flax$|^bow string$/i.test(i.name)).map(i => ({ id: i.id, count: i.count }));
        let hpMin = s.sdk.getSkill('Hitpoints')?.level ?? 10;
        const life = pos()?.lifeId;
        let died = false;
        const off = s.onTick(() => {
            hpMin = Math.min(hpMin, s.sdk.getSkill('Hitpoints')?.level ?? hpMin);
            if (pos()?.isDead || (life !== undefined && (pos()?.lifeId ?? life) !== life)) died = true;
        });
        unwatch = off;
        let made = 0;
        let spunTotal = 0;
        let pickedFlax = 0;
        let bankTrips = 0;
        let walkTicks = 0;
        let cachedWalker: ReturnType<typeof sessionWalker> | undefined;
        const bankStringsCount = () => {
            const items = s.sdk.getState()?.bank?.items ?? [];
            return countWhere(items, i => i.id === 1777 || i.id === 1778);
        };
        const targetReached = () =>
            (PRODUCT_TARGET !== undefined && ((initialStock ? bankStringsCount() : 0) + bowstringsCount() >= PRODUCT_TARGET || made >= MAX_MAKE))
            || (TARGET_LEVEL !== undefined && (s.sdk.getSkill('Crafting')?.baseLevel ?? 1) >= TARGET_LEVEL);
        const remainingNeeded = () => {
            let need = MAX_MAKE - made;
            if (PRODUCT_TARGET !== undefined) {
                const knownStrings = (s.sdk.getState()?.bank?.items ? bankStringsCount() : (initialStock?.items[1777] ?? 0) + spunTotal) + bowstringsCount();
                need = Math.min(need, Math.max(0, PRODUCT_TARGET - knownStrings));
            }
            if (TARGET_LEVEL !== undefined) {
                const remXp = Math.max(0, xpForLevel(TARGET_LEVEL) - (s.sdk.getSkillXp('Crafting') ?? 0));
                if (remXp <= 0) need = 0;
                else need = Math.min(need, Math.ceil(remXp / 375));
            }
            return Math.max(0, need);
        };
        let useGnome: boolean | undefined;
        const chooseGnomeSite = async () => {
            if (useGnome !== undefined) return useGnome;
            const forced = String(env.SPIN_SITE ?? '').trim().toLowerCase();
            if (forced === 'gnome') return (useGnome = true);
            if (forced === 'seers' || !PICK_FLAX) return (useGnome = false);
            const p = pos();
            if (!p || (p.level === SEERS_BANK.level && Math.max(Math.abs(p.worldX - SEERS_BANK.x), Math.abs(p.worldZ - SEERS_BANK.z)) <= 60)) {
                return (useGnome = false);
            }
            try {
                const world = await getWorld();
                const acct = accountOf(s);
                const from = { x: p.worldX, z: p.worldZ, level: p.level };
                const gnomeRoute = world.route(from, GNOME_BANK, acct);
                const seersRoute = world.route(from, SEERS_BANK, acct);
                useGnome = gnomeRoute.ok && (!seersRoute.ok || gnomeRoute.cost < seersRoute.cost);
            } catch {
                useGnome = false;
            }
            return useGnome;
        };
        const walk = async (x: number, z: number, tol = 2, level = 0, earlyStop?: () => boolean): Promise<boolean> => {
            const a = s.tick();
            const stopWalk = () => over() || Boolean(earlyStop?.());
            const curPos = pos();
            if (curPos && !earlyStop?.() && (curPos.level !== level || Math.max(Math.abs(curPos.worldX - x), Math.abs(curPos.worldZ - z)) > 48)) {
                const acFar = new AbortController();
                const offFar = s.onTick(() => { if (stopWalk()) acFar.abort(); });
                try {
                    const far = await goTo(s, await getWorld(), { x, z, level }, accountOf(s), { signal: acFar.signal });
                    if (!far.ok && !earlyStop?.()) console.log(`WALK goTo fail ${far.detail} ticks=${far.ticks}`);
                } finally {
                    offFar();
                }
            }
            if (level === 0) {
                const walker = await (cachedWalker ??= sessionWalker(s));
                for (let i = 0; i < 3 && !stopWalk(); i++) {
                    const p = pos();
                    if (p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
                    const r = await walkPath(walker, [{ x, z, tol }], { stop: stopWalk });
                    if (stopWalk()) break;
                    if (!r.ok) {
                        console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                        await waitTicks(s, 1);
                    }
                }
            }
            walkTicks += s.tick() - a;
            if (earlyStop?.()) return true;
            const p = pos();
            return !!p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
        };
        const climbNear = async (
            targetLevel: number,
            locRe: RegExp,
            opName: string,
            nearTile?: { x: number; z: number },
        ): Promise<boolean> => {
            for (let attempt = 0; attempt < 4 && !over(); attempt++) {
                if (pos()?.level === targetLevel) return true;
                const locs = (s.sdk.getState()?.nearbyLocs ?? [])
                    .filter((l: any) => locRe.test(l.name) && l.reachable !== false && (!nearTile || Math.max(Math.abs(l.x - nearTile.x), Math.abs(l.z - nearTile.z)) <= 6))
                    .sort((a: any, b: any) => (nearTile
                        ? Math.max(Math.abs(a.x - nearTile.x), Math.abs(a.z - nearTile.z)) - Math.max(Math.abs(b.x - nearTile.x), Math.abs(b.z - nearTile.z))
                        : 0) || a.distance - b.distance);
                const loc = locs[0];
                if (loc) {
                    const op = (loc.optionsWithIndex ?? []).find((o: any) => new RegExp(`^${opName}$`, 'i').test(o.text));
                    if (hasDirectChannel(s) && op) {
                        await reserveUserEvents(s, 1);
                        await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, op.opIndex);
                    } else {
                        await s.bot.interactLoc(loc, opName);
                    }
                    const dist = loc.distance ?? (pos() ? Math.max(Math.abs(loc.x - pos()!.worldX), Math.abs(loc.z - pos()!.worldZ)) : 1);
                    const waitT = Math.min(16, Math.max(6, Math.ceil(dist / 2) + 6));
                    if (await waitUntil(s, () => over() || pos()?.level === targetLevel, { timeoutTicks: waitT })) {
                        if (pos()?.level === targetLevel) return true;
                    }
                } else {
                    await waitTicks(s, 1);
                }
            }
            return pos()?.level === targetLevel;
        };
        const bank = async (withdraw = true, keepOpen = false) => {
            const gnome = await chooseGnomeSite();
            if (gnome) {
                const p0 = pos();
                if (p0?.level === 1 && Math.max(Math.abs(p0.worldX - GNOME_WHEEL_HOUSE.x), Math.abs(p0.worldZ - GNOME_WHEEL_HOUSE.z)) <= 12) {
                    if (!await climbNear(0, /^staircase$/i, 'Climb-down', GNOME_WHEEL_STAIRS_DOWN)) {
                        throw Error('spinning gnome wheel stairs descent unconfirmed');
                    }
                }
                const p1 = pos();
                if (p1?.level === 0 && Math.max(Math.abs(p1.worldX - GNOME_BANK_STAIRS_UP.x), Math.abs(p1.worldZ - GNOME_BANK_STAIRS_UP.z)) <= 45) {
                    await walk(GNOME_BANK_STAIRS_UP.x, GNOME_BANK_STAIRS_UP.z, 3, 0);
                    if (!await climbNear(1, /^staircase$/i, 'Climb-up', GNOME_BANK_STAIRS_UP)) {
                        throw Error('spinning gnome bank stairs ascent unconfirmed');
                    }
                }
                const p2 = pos();
                if (!p2 || p2.level !== 1 || Math.max(Math.abs(p2.worldX - GNOME_BANK.x), Math.abs(p2.worldZ - GNOME_BANK.z)) > 12) {
                    if (!await walk(GNOME_BANK.x, GNOME_BANK.z, 3, 1)) throw Error('spinning gnome bank arrival unconfirmed');
                }
                await freshBank(false);
            } else {
                if (pos()?.level === 1 && Math.max(Math.abs(pos()!.worldX - WHEEL_HOUSE.x), Math.abs(pos()!.worldZ - WHEEL_HOUSE.z)) <= 12) {
                    if (!await climbNear(0, /^ladder$/i, 'Climb-down', SEERS_LADDER)) throw Error('spinning bank ladder descent unconfirmed');
                }
                const canDirectSeersBank = () =>
                    hasDirectChannel(s)
                    && Boolean(pickSeersBankBooth((s.sdk.getState()?.nearbyLocs ?? []) as SpinNearbyLoc[], pos(), SEERS_BANK_BOOTH_ANCHOR, 13));
                if (!canDirectSeersBank()) {
                    if (!await walk(SEERS_BANK.x, SEERS_BANK.z, 2, 0, canDirectSeersBank)) {
                        throw Error('spinning bank arrival unconfirmed');
                    }
                }
                if (canDirectSeersBank()) {
                    try {
                        await freshBank(true);
                    } catch {
                        if (!await walk(SEERS_BANK.x, SEERS_BANK.z, 2, 0) || pos()?.level !== 0 || Math.max(Math.abs(pos()!.worldX - SEERS_BANK.x), Math.abs(pos()!.worldZ - SEERS_BANK.z)) > 2) {
                            throw Error('spinning bank arrival unconfirmed');
                        }
                        await freshBank(false);
                    }
                } else {
                    if (pos()?.level !== 0 || Math.max(Math.abs(pos()!.worldX - SEERS_BANK.x), Math.abs(pos()!.worldZ - SEERS_BANK.z)) > 2) {
                        throw Error('spinning bank arrival unconfirmed');
                    }
                    await freshBank(true);
                }
            }
            initialStock ??= bankSnapshot();
            if (DEPOSIT_CLUTTER && s.sdk.getInventory().some(i => i.id !== 1779 && i.id !== 1777 && i.id !== 1780)) {
                await depositPack(s, i => i.id === 1779 || i.id === 1777 || i.id === 1780);
            }
            const note = s.sdk.getInventory().find(i => i.id === 1780);
            const beforeBankFlax = note
                ? (countById(s.sdk.getState()?.bank?.items, 1779))
                : 0;
            const beforeBowstrings = bowstringsCount();
            const batchDeposits: { id: number; amount: number }[] = [];
            if (note) batchDeposits.push({ id: 1780, amount: -1 });
            if (beforeBowstrings > 0) batchDeposits.push({ id: 1777, amount: -1 });
            if (!withdraw && s.sdk.getInventory().some(i => i.id === 1779)) batchDeposits.push({ id: 1779, amount: -1 });
            const bankFlaxStock = countById(s.sdk.getState()?.bank?.items, 1779);
            const bowSlot = s.sdk.getInventory().find(i => i.id === 1777)?.slot;
            const depositAndLeaveSouth =
                withdraw
                && PICK_FLAX
                && !gnome
                && !cleaning
                && !keepOpen
                && hasDirectChannel(s)
                && batchDeposits.length === 1
                && batchDeposits[0]!.id === 1777
                && bowSlot !== undefined
                && !s.sdk.getInventory().some(i => i.id !== 1779 && i.id !== 1777)
                && bankFlaxStock <= RAW_RESERVE
                && !targetReached()
                && remainingNeeded() > 0;
            if (depositAndLeaveSouth) {
                // InvButton (deposit-all bow strings) runs before MoveClick in processClientsIn; MoveClick closes the
                // bank modal synchronously and starts sprinting south out of Seers Bank in the same tick.
                await reserveUserEvents(s, 2);
                await s.direct({ type: 'bankDeposit', slot: bowSlot, amount: -1, reason: 'SDK' });
                await s.direct({ type: 'walkTo', x: SEERS_BANK_EXIT.x, z: SEERS_BANK_EXIT.z, running: true, reason: 'SDK' });
                await waitUntil(s, () => bowstringsCount() === 0 || over(), { timeoutTicks: 4 });
                spunTotal += Math.max(0, beforeBowstrings - bowstringsCount());
            } else if (batchDeposits.length && hasDirectChannel(s)) {
                await depositItemsBatchFast(s, batchDeposits, { stop: over, timeoutTicks: 6 });
                if (note) {
                    const after = countById(s.sdk.getState()?.bank?.items, 1779);
                    if (s.sdk.getInventory().some(i => i.id === 1780) || after !== beforeBankFlax + note.count) {
                        throw new Error('noted flax did not become raw bank stock');
                    }
                    console.log(`SPIN_NOTES deposited=${note.count} rawBank=${after}`);
                }
                if (beforeBowstrings > 0) spunTotal += Math.max(0, beforeBowstrings - bowstringsCount());
            } else {
                if (note) {
                    const amount = note.count;
                    await s.bot.depositItem(note, -1);
                    await waitUntil(s, () => over() || !s.sdk.getInventory().some(i => i.id === 1780), { timeoutTicks: 2 });
                    const after = countById(s.sdk.getState()?.bank?.items, 1779);
                    if (s.sdk.getInventory().some(i => i.id === 1780) || after !== beforeBankFlax + amount) throw new Error('noted flax did not become raw bank stock');
                    console.log(`SPIN_NOTES deposited=${amount} rawBank=${after}`);
                }
                if (beforeBowstrings > 0) {
                    await s.bot.depositItem(/^bow string$/i, -1);
                    await waitUntil(s, () => bowstringsCount() === 0 || over(), { timeoutTicks: 4 });
                    spunTotal += Math.max(0, beforeBowstrings - bowstringsCount());
                }
            }
            if (!cleaning && !over() && !DEPOSIT_CLUTTER && s.sdk.getInventory().some(i => i.id !== 1779 && i.id !== 1777)) {
                await bankCargo(s, [/^bow string$/i], 0, { stopped: over });
            }
            if (!withdraw) {
                const rawItem = s.sdk.getInventory().find(i => i.id === 1779);
                if (rawItem) await depositObserved(s, rawItem);
            }
            const flaxRow = s.sdk.getState()?.bank?.items.find(i => /^flax$/i.test(i.name));
            const stock = flaxRow?.count ?? 0;
            const held = s.sdk.getInventory().length;
            const free = 28 - held;
            const remNeed = remainingNeeded();
            const take = !depositAndLeaveSouth && withdraw && !targetReached() ? Math.min(free, remNeed, Math.max(0, stock - RAW_RESERVE)) : 0;
            if (take > 0) {
                const have0 = flaxCount();
                if (hasDirectChannel(s) && flaxRow) {
                    const wRes = await withdrawItemsBatchFast(
                        s,
                        [{ id: flaxRow.id, amount: take, name: /^flax$/i, fillAllIfFreeSlotsMatch: take >= free && MAX_MAKE - made >= free && stock - RAW_RESERVE >= free }],
                        { stop: over, timeoutTicks: 6 },
                    );
                    if (!wRes.ok) throw new Error('withdraw flax failed');
                } else {
                    const r = await s.bot.withdrawItem(/^flax$/i, take);
                    if (!r.success) throw new Error(`withdraw flax: ${r.message}`);
                    await waitUntil(s, () => flaxCount() >= have0 + take || over(), { timeoutTicks: 4 });
                }
            }
            if (!keepOpen && (!hasDirectChannel(s) || !withdraw)) {
                await s.bot.closeInterface();
            }
            bankTrips++;
            console.log(`MILESTONE bank t=${used()} spunTotal=${spunTotal} bankTrips=${bankTrips} flax=${flaxCount()}`);
        };
        recovery = async () => {
            if (!owned.owns() || ended || hpMin < 7 || pos()?.isDead || used() >= CAP || s.sdk.getStateAge() > 5000) return;
            cleaning = true;
            owned.cleanup();
            await bank(false);
        };
        const spin = async () => {
            const gnome = await chooseGnomeSite();
            if (pos()?.level === 0) {
                if (gnome) {
                    const cur = pos();
                    if (!cur || Math.max(Math.abs(cur.worldX - GNOME_WHEEL_HOUSE.x), Math.abs(cur.worldZ - GNOME_WHEEL_HOUSE.z)) > 6) {
                        await walk(GNOME_WHEEL_HOUSE.x, GNOME_WHEEL_HOUSE.z, 4, 0);
                    }
                    await climbNear(1, /^staircase$/i, 'Climb-up', GNOME_WHEEL_HOUSE);
                } else {
                    const canDirectLadder = () =>
                        hasDirectChannel(s)
                        && Boolean(pickReachableClimbLoc(
                            (s.sdk.getState()?.nearbyLocs ?? []) as SpinNearbyLoc[],
                            /^ladder$/i,
                            'Climb-up',
                            SEERS_LADDER,
                            pos(),
                            4,
                            2,
                            SEERS_LADDER_DOOR_BOX,
                        ));
                    if (!canDirectLadder()) {
                        await walk(WHEEL_HOUSE.x, WHEEL_HOUSE.z, 1, 0, canDirectLadder);
                    }
                    if (!await climbNear(1, /^ladder$/i, 'Climb-up', SEERS_LADDER) && !over() && pos()?.level === 0) {
                        await walk(WHEEL_HOUSE.x, WHEEL_HOUSE.z, 1, 0);
                        await climbNear(1, /^ladder$/i, 'Climb-up', SEERS_LADDER);
                    }
                }
            }
            const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
            if (!wheel) {
                console.log('WARN spinning wheel not found nearby');
                await waitUntil(s, () => over() || !!s.sdk.findNearbyLoc(/^spinning wheel$/i), { timeoutTicks: 3 });
                return;
            }
            if ((s.sdk.getSkill('Crafting')?.baseLevel ?? 1) < 10) throw new Error('flax requires Crafting 10');
            const clearLevelup = async () => {
                let lastPage = '';
                for (let i = 0; i < 12; i++) {
                    const d = s.sdk.getDialog();
                    if (!d?.isOpen) return;
                    const option = d.options.length === 1 && /continue/i.test(d.options[0]!.text) ? d.options[0] : null;
                    if (!option) throw new Error('unexpected dialog during batch spinning');
                    const key = d.pageId ?? JSON.stringify(d.options);
                    if (key !== lastPage) {
                        console.log(`SPIN_CONTINUE page=${key}`);
                        await s.sdk.sendClickDialog(option.index);
                        lastPage = key;
                    }
                    await waitUntil(
                        s,
                        () => {
                            if (over()) return true;
                            const cur = s.sdk.getDialog();
                            return !cur?.isOpen || (cur.pageId ?? JSON.stringify(cur.options)) !== lastPage;
                        },
                        { timeoutTicks: 2 },
                    );
                }
                throw new Error('level-up dialog did not clear');
            };
            let missed = 0;
            const madeAtWheel = made;
            // Flax used on the wheel gives its string at once and then holds the player (spinning.rs2 craft_spinning, p_delay(2)): a string
            // in 3 ticks. The menu queues each string behind an animation and takes longer. SPIN_MENU=1 keeps the menu.
            const useOnWheel = hasDirectChannel(s) && env.SPIN_MENU !== '1';
            while (useOnWheel && flaxCount() > 0 && made < MAX_MAKE && !over()) {
                const liveWheel = s.sdk.findNearbyLoc(/^spinning wheel$/i) ?? wheel;
                const flax = s.sdk.getInventory().filter(i => i.id === 1779).at(-1);
                if (!flax) break;
                const observed = snapshot(), before = flaxCount();
                await reserveUserEvents(s, 1);
                await s.sdk.sendUseItemOnLoc(flax.slot, liveWheel.x, liveWheel.z, liveWheel.id);
                // The first use can walk to the wheel. A later one that came inside the hold is refused with no message, so it goes out again.
                await waitUntil(s, () => over() || flaxCount() < before, { timeoutTicks: made === madeAtWheel ? 10 : 1 });
                const gain = spinConversion(observed, snapshot(), MAX_MAKE - made);
                if (!gain) {
                    if (++missed >= 8) throw new Error('flax on the wheel made no string');
                    continue;
                }
                missed = 0;
                made += gain;
                await waitTicks(s, 2);
            }
            if (useOnWheel) return;
            const fastSpin = hasDirectChannel(s) && canSendCountNow(s.client);
            while (flaxCount() > 0 && made < MAX_MAKE && !over()) {
                const liveWheel = s.sdk.findNearbyLoc(/^spinning wheel$/i) ?? wheel;
                const spinOpt = (liveWheel.optionsWithIndex ?? []).find((o: any) => /spin/i.test(o.text));
                const amount = Math.min(flaxCount(), MAX_MAKE - made);
                const before = flaxCount();
                let observed = snapshot();
                let lastProgress = s.tick();
                if (over()) break;
                // The wheel opens the menu after input processing. Only the button and count can share a tick.
                const step = spinMenuStep(s.sdk.getDialog(), fastSpin && !!spinOpt);
                if (step === 'clear') await clearLevelup();
                if (step !== 'select') {
                    if (hasDirectChannel(s) && spinOpt) {
                        await reserveUserEvents(s, 1);
                        await s.sdk.sendInteractLoc(liveWheel.x, liveWheel.z, liveWheel.id, spinOpt.opIndex);
                    } else {
                        await s.bot.interactLoc(liveWheel, 'Spin');
                    }
                }
                const menu = await waitUntil(s, () => spinMenuStep(s.sdk.getDialog(), false) === 'select', { timeoutTicks: 8 });
                const d = s.sdk.getDialog();
                console.log('SPIN_MENU ' + JSON.stringify(d));
                const makeX = d?.options.find(o => o.componentId === 8875);
                const flax = d?.options.find(o => o.componentId === 8878 && /flax/i.test(o.text));
                if (!menu || !makeX || !flax) throw new Error('fresh flax MakeX menu not observed');
                if (fastSpin) {
                    await reserveUserEvents(s, amount > 1 ? 2 : 1);
                    await s.direct({ type: 'clickComponent', componentId: amount === 1 ? 8878 : 8875, reason: 'SDK' });
                    if (amount > 1) sendCountNow(s.client, amount);
                } else {
                    await s.sdk.sendClickDialog(makeX.index);
                    await s.sdk.sendCountDialog(amount);
                }
                while (!over()) {
                    const next = snapshot();
                    const n = flaxCount();
                    const gain = spinConversion(observed, next, MAX_MAKE - made);
                    observed = next;
                    if (gain) {
                        made += gain;
                        lastProgress = s.tick();
                        missed = 0;
                    }
                    if (n <= before - amount) break;
                    const dialog = s.sdk.getDialog();
                    if (dialog?.isOpen && dialog.options.length === 1 && /continue/i.test(dialog.options[0]!.text)) {
                        if (!fastSpin) await clearLevelup();
                        break;
                    }
                    if (s.tick() - lastProgress >= 8) {
                        if (++missed >= 3) throw new Error('batch flax spinning made no progress');
                        break;
                    }
                    await waitTicks(s, 1);
                }
            }
        };
        const pickFlaxBatch = async (wantTotal: number) => {
            if (wantTotal <= flaxCount() || over()) return;
            const gnome = await chooseGnomeSite();
            const flaxSite = gnome ? GNOME_FLAX : SEERS_FLAX;
            const preferNear = gnome ? GNOME_WHEEL_HOUSE : SEERS_FLAX_GATE;
            if (gnome && pos()?.level === 1 && Math.max(Math.abs(pos()!.worldX - GNOME_BANK.x), Math.abs(pos()!.worldZ - GNOME_BANK.z)) <= 15) {
                if (!await climbNear(0, /^staircase$/i, 'Climb-down', GNOME_BANK_STAIRS_DOWN)) {
                    throw Error('spinning gnome bank stairs descent unconfirmed');
                }
            }
            const insideFlaxGate = (p: { worldX: number; worldZ: number; level?: number } | null | undefined) =>
                !!p
                && p.level === 0
                && p.worldX >= SEERS_FLAX_GATE_BOX.minX
                && p.worldX <= SEERS_FLAX_GATE_BOX.maxX
                && p.worldZ >= SEERS_FLAX_GATE_BOX.minZ
                && p.worldZ <= SEERS_FLAX_GATE_BOX.maxZ;
            const approachFlax = () => {
                const p = pos();
                if (gnome || !hasDirectChannel(s) || !insideFlaxGate(p)) return undefined;
                return pickSpinningFlaxLoc((s.sdk.getState()?.nearbyLocs ?? []) as SpinNearbyLoc[], p, SEERS_FLAX_GATE, { maxDist: 4 });
            };
            if (!approachFlax()) {
                if (!await walk(flaxSite.x, flaxSite.z, gnome ? 4 : 2, 0, () => Boolean(approachFlax()))) {
                    throw Error('spinning flax field arrival unconfirmed');
                }
            }
            let idle = 0;
            while (flaxCount() < wantTotal && s.sdk.getInventory().length < 28 && !over()) {
                const p = pos();
                if (!p || p.level !== 0 || Math.max(Math.abs(p.worldX - flaxSite.x), Math.abs(p.worldZ - flaxSite.z)) > 15) {
                    await walk(flaxSite.x, flaxSite.z, gnome ? 4 : 2, 0, () => Boolean(approachFlax()));
                    continue;
                }
                const nearby = (s.sdk.getState()?.nearbyLocs ?? []) as SpinNearbyLoc[];
                const loc = pickSpinningFlaxLoc(nearby, p, preferNear);
                if (!loc) {
                    await waitTicks(s, 1);
                    if (++idle >= 40) throw Error('flax spawns unavailable');
                    continue;
                }
                idle = 0;
                const before = flaxCount();
                const pickOpt = (loc.optionsWithIndex ?? []).find((o: any) => /pick/i.test(o.text));
                if (hasDirectChannel(s) && pickOpt) {
                    await reserveUserEvents(s, 1);
                    await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, pickOpt.opIndex);
                } else {
                    await s.bot.interactLoc(loc as any, 'Pick');
                }
                const dist = Math.max(Math.abs(loc.x - p.worldX), Math.abs(loc.z - p.worldZ));
                await waitUntil(
                    s,
                    st =>
                        over()
                        || flaxCount() > before
                        || !(st?.nearbyLocs ?? []).some((l: any) => l.id === loc.id && l.x === loc.x && l.z === loc.z),
                    { timeoutTicks: Math.min(14, Math.max(5, Math.ceil(dist / 2) + 5)) },
                );
                const delta = Math.max(0, flaxCount() - before);
                if (delta > 0) pickedFlax += delta;
            }
        };
        console.log(`START spin-bowstrings ${botName} at=${pos()?.worldX},${pos()?.worldZ},${pos()?.level}`);
        await bank();
        while (!over() && !targetReached() && made < MAX_MAKE && bankTrips < MAX_TRIPS) {
            if (flaxCount() === 0 && !PICK_FLAX) {
                await bank();
                if (flaxCount() === 0) break;
            }
            if (PICK_FLAX && flaxCount() < remainingNeeded() && s.sdk.getInventory().length < 28) {
                const tripCap = Math.min(28 - s.sdk.getInventory().filter(i => i.id !== 1779).length, remainingNeeded());
                if (tripCap > flaxCount()) await pickFlaxBatch(tripCap);
            }
            if (flaxCount() === 0) break;
            await spin();
            if (!over() && !targetReached() && made < MAX_MAKE && bankTrips < MAX_TRIPS) {
                await bank();
            }
        }
        if (over()) throw Error('spinning stop/life/session/budget limit');
        await bank(false, true);
        if (flaxCount() > 0) throw new Error('unprocessed flax remains after bound');
        if (!s.sdk.getState()?.bank?.isOpen || !s.bankObservation?.()) await freshBank(true);
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        const rawBank = countWhere(bankItems, i => /^flax$/i.test(i.name));
        const stringsBank = countWhere(bankItems, i => /^bow string$/i.test(i.name));
        const finalStock = bankSnapshot();
        const conversionBase =
            initialStock && pickedFlax > 0
                ? { ...initialStock, items: { ...initialStock.items, 1779: (initialStock.items[1779] ?? 0) + pickedFlax } }
                : initialStock;
        const reconciled = !!conversionBase && spinConversion(conversionBase, finalStock, Math.max(MAX_MAKE, made)) === made;
        spunTotal = initialStock ? stringsBank - (initialStock.items[1777] ?? 0) : 0;
        const preserved = protectedKit.every(i => countById(s.sdk.getInventory(), i.id) === i.count);
        const xpGain = (s.sdk.getSkillXp('Crafting') ?? 0) - xp0;
        const customTarget = PRODUCT_TARGET !== undefined || TARGET_LEVEL !== undefined;
        const targetMet = customTarget
            ? (PRODUCT_TARGET === undefined || stringsBank >= PRODUCT_TARGET)
              && (TARGET_LEVEL === undefined || (s.sdk.getSkill('Crafting')?.baseLevel ?? 1) >= TARGET_LEVEL)
            : made === MAX_MAKE;
        const ok = !over() && reconciled && targetMet && spunTotal === made && rawBank >= RAW_RESERVE && preserved && !died && hpMin >= 7 && (made === 0 ? customTarget : xpGain > 0);
        const inputFailure = ok ? '' : spinInputFailure(made, MAX_MAKE, rawBank, RAW_RESERVE);
        const stop = inputFailure ? 'input-wait' : ok ? 'target' : 'incomplete';
        console.log('SPIN_BANK ' + JSON.stringify({ ok, made, spunTotal, pickedFlax, rawBank, stringsBank, reconciled, preserved, xpGain, hpMin, died, targetMet: ok, stop, inventory: s.sdk.getInventory(), bank: bankItems }));
        await s.bot.closeBank();
        off();
        const detail = `${inputFailure ? inputFailure + ' ' : ''}ticks=${used()} made=${made} spunTotal=${spunTotal} pickedFlax=${pickedFlax} rawBank=${rawBank} stringsBank=${stringsBank} xpGain=${xpGain} preserved=${preserved} hpMin=${hpMin} died=${died} targetMet=${ok ? 1 : 0} stop=${stop}`;
        await complete(ok, detail);
        return { ok, made, spunTotal, ticks: used(), summary: detail, failure: ok ? undefined : detail };
    } catch (e) {
        let detail = String(e);
        try {
            await recovery?.();
        } catch (recoveryError) {
            detail += '; original bank cleanup ' + String(recoveryError);
        }
        unwatch?.();
        await complete(false, detail);
        return { ok: false, made: 0, spunTotal: 0, ticks: raw.tick() - entryTick, summary: detail, failure: detail };
    }
}
export const spinMain = (
    io: { open?: typeof openBot; ready?: (s: Session) => Promise<boolean>; finalize?: Parameters<typeof finishActionSession>[3] } = {},
) => runSpinBowstrings(process.env.BOT ?? 'Ballspinner', [], process.env, io);

// ---- Furnace Jewellery (microbot-b-jewellery.ts) ----

const objIdByName = (name: string) => {
    const n = packMap('obj').get(name);
    if (n === undefined) throw Error('unknown native jewellery item ' + name);
    return n;
};

export { jewelleryRecipes, type JewelleryRecipe };

export type JewelleryMenuChoice = {
    component: string;
    slot: number | undefined;
    option: number | undefined;
    count?: number;
};

export function jewelleryMenu(r: JewelleryRecipe, items: Record<number, number>, members: boolean, quantity = 1): JewelleryMenuChoice {
    const perfectGoldBar = objIdByName('perfect_gold_bar');
    if (r.shape !== 'silver') {
        const component = `crafting_jewelry:${r.shape === 'ring' ? 'rings' : r.shape === 'necklace' ? 'necklaces' : 'amulets'}_inv`;
        if (r.bar === perfectGoldBar || quantity <= 1) {
            return { component, slot: r.slot, option: 1 };
        }
        const held = Math.min(...r.inputs.map(input => Math.floor((items[input.id] ?? 0) / input.units)));
        // jewellery.rs2:1-9,260-267: Make-10 (opt 3) / Make-5 (opt 2) stop cleanly when gold bars or gems run out.
        const option =
            quantity >= 10 || (quantity > 5 && held > 0 && quantity === held)
                ? 3
                : quantity >= 5 || (quantity >= 2 && held > 0 && quantity === held)
                  ? 2
                  : 1;
        return { component, slot: r.slot, option };
    }
    const sickle = members && (items[objIdByName('sickle_mould')] ?? 0) > 0;
    const lightning = members && (items[objIdByName('fenk_lightning_mould')] ?? 0) > 0;
    const count = 2 + Number(sickle) + Number(lightning);
    if (r.name === 'fenk_conductor' && !lightning) throw Error('conductor needs members and lightning mould');
    const letter = r.name === 'fenk_conductor' && sickle ? 'd' : r.silverLetter;
    if (r.name === 'silver_sickle' && !sickle) throw Error('silver sickle needs members and sickle mould');
    if (quantity <= 1) {
        return { component: `skill_multi${count}:make1_${letter}`, slot: undefined, option: undefined };
    }
    const held = items[r.bar] ?? 0;
    if (quantity === 10 || (quantity > 5 && quantity < 10 && held > 0 && quantity === held)) {
        return { component: `skill_multi${count}:make10_${letter}`, slot: undefined, option: undefined, count: quantity };
    }
    if (quantity === 5 || (quantity >= 2 && quantity < 5 && held > 0 && quantity === held)) {
        return { component: `skill_multi${count}:make5_${letter}`, slot: undefined, option: undefined, count: quantity };
    }
    return { component: `skill_multi${count}:makex_${letter}`, slot: undefined, option: undefined, count: quantity };
}

export const jewellerySnapshot = (s: BotWorldState): ProductionSnapshot => ({
    items: Object.fromEntries([...s.inventory.reduce((m, i) => m.set(i.id, (m.get(i.id) ?? 0) + i.count), new Map<number, number>())]),
    xp: s.skills.find(k => k.name === 'Crafting')?.experience ?? 0,
});

export interface JewelleryDriver {
    state: () => BotWorldState | null;
    tick: () => number;
    stop: () => boolean;
    open: (barSlot: number) => Promise<boolean>;
    choose: (menu: JewelleryMenuChoice) => Promise<boolean>;
    close: () => Promise<void>;
    wait: (test: () => boolean, ticks: number) => Promise<boolean>;
    step: () => Promise<void>;
}

export async function runJewellery(d: JewelleryDriver, r: JewelleryRecipe, o: { maximum: number; cap: number; members: boolean }) {
    if (!Number.isSafeInteger(o.maximum) || o.maximum < 1 || !Number.isSafeInteger(o.cap) || o.cap < 1) throw Error('invalid jewellery bounds');
    const initial = d.state();
    if (!initial?.player) throw Error('jewellery state unknown');
    const initialHp = initial.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;
    if (initialHp < 1) throw Error('jewellery health unknown');
    if ((initial.skills.find(k => k.name === 'Crafting')?.level ?? 0) < r.level) throw Error('jewellery Crafting level insufficient');
    if (r.members && !o.members) throw Error('jewellery needs confirmed members world');
    const first = jewellerySnapshot(initial);
    const start = d.tick();
    let made = 0;
    if (r.bar !== objIdByName('perfect_gold_bar') && (first.items[objIdByName('perfect_gold_bar')] ?? 0) > 0) {
        throw Error('remove perfect gold bars before ordinary jewellery; native precedence');
    }
    const state = () => {
        const s = d.state();
        if (!s?.player) throw Error('jewellery session ended');
        if (d.stop()) throw Error('jewellery stopped');
        if (d.tick() - start >= o.cap) throw Error('jewellery tick cap');
        if (
            s.player.lifeId !== initial.player!.lifeId ||
            s.player.level !== initial.player!.level ||
            s.player.isDead ||
            healthFell(s.skills.find(k => k.name === 'Hitpoints')?.level, initialHp)
        ) {
            throw Error('jewellery health or floor changed');
        }
        return s;
    };
    const craftingLevel = (st: BotWorldState) =>
        st.skills.find(k => k.name === 'Crafting')?.baseLevel ?? st.skills.find(k => k.name === 'Crafting')?.level ?? 0;
    const isFurnaceReady = (st: BotWorldState) => {
        if (r.shape !== 'silver') return Boolean(st.interface?.isOpen);
        const opts = st.dialog?.options ?? [];
        const isContinue = Boolean(st.dialog?.isOpen && opts.length === 1 && /continue/i.test(opts[0]?.text ?? ''));
        return Boolean(st.interface?.isOpen || (st.dialog?.isOpen && !isContinue));
    };
    const remTicks = () => Math.max(1, o.cap - (d.tick() - start));
    const drainQueuedDialogs = async (waitFirstTick: boolean) => {
        if (waitFirstTick && !state().dialog?.isOpen && !isFurnaceReady(state())) {
            const t0 = d.tick();
            await d.wait(() => d.tick() > t0 || Boolean(state().dialog?.isOpen), Math.min(2, remTicks()));
        }
        for (let tries = 0; tries < 24; tries++) {
            const stNow = state();
            if (!stNow.dialog?.isOpen || isFurnaceReady(stNow)) break;
            const tBefore = d.tick();
            await d.close();
            await d.wait(() => d.tick() > tBefore, Math.min(2, remTicks()));
            if (d.tick() === tBefore) break;
        }
    };
    try {
        while (made < o.maximum) {
            const before = state();
            const batchStartLevel = craftingLevel(before);
            const snapshot = jewellerySnapshot(before);
            if (r.tools.some(tool => (snapshot.items[tool] ?? 0) < 1) || r.inputs.some(input => (snapshot.items[input.id] ?? 0) < input.units)) {
                throw Error('jewellery staged inputs or mould exhausted');
            }
            const heldCraftable = Math.min(...r.inputs.map(input => Math.floor((snapshot.items[input.id] ?? 0) / input.units)));
            const want = Math.min(o.maximum - made, heldCraftable);
            let opened = false;
            for (let openTry = 0; openTry < 12; openTry++) {
                await d.close();
                const freshBar = state().inventory.find(i => i.id === r.bar);
                if (!freshBar) throw Error('jewellery staged inputs or mould exhausted');
                const openOk = await d.open(freshBar.slot);
                const readyNow =
                    openOk &&
                    (isFurnaceReady(state()) ||
                        (r.shape !== 'silver' &&
                            (await d.wait(() => isFurnaceReady(state()), Math.min(openTry === 0 ? 4 : 3, remTicks())))));
                if (readyNow && isFurnaceReady(state())) {
                    opened = true;
                    break;
                }
                const stAfter = state();
                if (stAfter.dialog?.isOpen && !isFurnaceReady(stAfter)) {
                    await drainQueuedDialogs(false);
                    continue;
                }
                const tWait = d.tick();
                await d.wait(() => d.tick() > tWait || isFurnaceReady(state()) || Boolean(state().dialog?.isOpen), Math.min(2, remTicks()));
                if (isFurnaceReady(state())) {
                    opened = true;
                    break;
                }
                if (d.tick() === tWait && !state().dialog?.isOpen) break;
            }
            if (!opened) throw Error('jewellery furnace interface unobserved');
            const menu = jewelleryMenu(r, snapshot.items, o.members, want);
            const batchTarget = menu.count ?? (menu.option === 3 ? Math.min(want, 10) : menu.option === 2 ? Math.min(want, 5) : 1);
            if (!(await d.choose(menu))) throw Error('jewellery menu refused');
            let batchMade = 0;
            let snapPrev = snapshot;
            while (batchMade < batchTarget && made < o.maximum) {
                const obs: { effect: ReturnType<typeof productionEffect>; snap: typeof snapPrev } = { effect: 'none', snap: snapPrev };
                const ok = await d.wait(() => {
                    const stNow = state();
                    obs.snap = jewellerySnapshot(stNow);
                    obs.effect = productionEffect(r, snapPrev, obs.snap);
                    if (obs.effect === 'invalid' || obs.effect === 'loss') throw Error('jewellery assets do not reconcile');
                    if (obs.effect === 'made') return true;
                    // Level-up mesbox or out-of-materials dialog interrupts batch; break to dismiss and resume remainder.
                    if (batchMade > 0 && stNow.dialog?.isOpen && !stNow.interface?.isOpen) return true;
                    return false;
                }, Math.min(batchMade === 0 ? 12 : 8, remTicks()));
                if (obs.effect === 'made') {
                    batchMade++;
                    made++;
                    snapPrev = obs.snap;
                    continue;
                }
                if (batchMade > 0) {
                    if (state().dialog?.isOpen) await drainQueuedDialogs(false);
                    break;
                }
                if (!ok) throw Error('jewellery product unobserved');
            }
            // Crafting gold runs protected until count reaches 0, so level-ups queued via ADVANCESTAT fire on the next tick.
            if (made < o.maximum && (state().dialog?.isOpen || craftingLevel(state()) > batchStartLevel)) {
                await drainQueuedDialogs(craftingLevel(state()) > batchStartLevel);
            }
        }
        const final = jewellerySnapshot(state());
        if ((final.items[r.product] ?? 0) - (first.items[r.product] ?? 0) !== made) throw Error('jewellery total output mismatch');
        return { made, ticks: d.tick() - start, product: r.product };
    } finally {
        await d.close();
    }
}

export async function chooseJewelleryMenu(
    s: Session,
    menu: JewelleryMenuChoice,
    stop: () => boolean,
): Promise<boolean> {
    if (stop()) return false;
    if (menu.option !== undefined) {
        return (await s.sdk.sendClickComponentWithOption(componentId(menu.component), menu.option, menu.slot)).success;
    }
    if (!(await s.sdk.sendClickComponent(componentId(menu.component))).success) return false;
    if (/:makex_[abc]$/.test(menu.component) && menu.count !== undefined) {
        const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
        if (typeof c?.isChatBackInputOpen === 'function') {
            await waitUntil(s, () => stop() || Boolean(c.isChatBackInputOpen?.()), { timeoutTicks: 4 });
        }
        if (stop()) return false;
        return (await s.sdk.sendCountDialog(menu.count)).success;
    }
    return true;
}

export function createJewelleryDriver(
    s: Session,
    o: { stop: () => boolean; cap: number; furnaceDistance?: number; missingFurnaceError?: string },
): JewelleryDriver {
    const start = s.tick();
    const state = () => s.sdk.getState();
    const maxDist = o.furnaceDistance ?? 2;
    return {
        state,
        tick: () => s.tick(),
        stop: o.stop,
        close: async () => {
            const st = state();
            if (st?.dialog?.isOpen || st?.interface?.isOpen || st?.modalOpen) {
                await s.sdk.sendCloseModal();
            }
        },
        open: async slot => {
            if (o.stop() || s.tick() - start >= o.cap) return false;
            const furnace = state()?.nearbyLocs.find(l => /^furnace$/i.test(l.name) && l.distance <= maxDist && l.reachable !== false);
            if (!furnace) {
                if (o.missingFurnaceError) throw Error(o.missingFurnaceError);
                return false;
            }
            if (!(await s.sdk.sendUseItemOnLoc(slot, furnace.x, furnace.z, furnace.id)).success) return false;
            return waitUntil(s, () => o.stop() || !!state()?.interface?.isOpen || !!state()?.dialog?.isOpen, {
                timeoutTicks: Math.min(8, Math.max(1, o.cap - (s.tick() - start))),
            });
        },
        choose: menu => chooseJewelleryMenu(s, menu, o.stop),
        wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
        step: () => Promise.resolve(),
    };
}

export async function runJewelleryCli(
    name: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
) {
    const recipeName = restArgs[0];
    const maximum = Number(restArgs[1] ?? 1);
    const cap = Number(restArgs[2] ?? 200);
    const r = jewelleryRecipes().find(r => r.name === recipeName);
    if (!name || !r) throw Error('account and native jewellery recipe name required');
    const s = await openBot(name).catch(e => finish([], false, `login: ${String(e)}`));
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const stop = () => ended || isStopFilePresent(name);
    try {
        const result = await runJewellery(
            createJewelleryDriver(s, { stop, cap, furnaceDistance: 2, missingFurnaceError: 'stage beside observed furnace' }),
            r,
            { maximum, cap, members: env.MEMBERS === '1' },
        );
        await finish([s], true, JSON.stringify(result));
    } catch (e) {
        await finish([s], false, String(e));
    }
}

// ---- Jewellery Trip (microbot-jewellery-trip.ts) ----

export interface JewelleryOrder {
    recipe: string;
    target: number;
    batch: number;
    cap: number;
    returnTicks: number;
    reserve: number;
    members: boolean;
    stringAmulet: boolean;
    bank: Tile;
    furnace: Tile;
}

export interface JewellerySnapshot {
    assets: Record<number, number>;
    bank: Record<number, number>;
    pack: Record<number, number>;
    gear: { id: number; slot: number; count: number }[];
    xp: Record<string, number>;
}

type JewelleryStage = { family: 'inventory' | 'jewellery'; recipe: string; target: number; product: number; delta: Record<number, number> };
type JobReceipt = { ok: boolean; completed: number; atBank: boolean; banked: Record<number, number>; failure?: string };
type JewelleryClient = { executeBotAction?: unknown; membersAccount?: number; selfSlot?: number };
type ApproachResult = { ok: boolean; detail?: string };
export type JewelleryDeps = {
    audit?: () => Promise<JewellerySnapshot>;
    job?: (s: Session, j: any, stop: () => boolean) => Promise<JobReceipt>;
    approach?: (s: Session, to: Tile, maxTicks: number, stop: () => boolean) => Promise<ApproachResult>;
};

export async function approachJewelleryBank(s: Session, to: Tile, maxTicks: number, stop: () => boolean): Promise<ApproachResult> {
    const start = s.tick();
    const controller = new AbortController();
    const bounded = () => stop() || s.tick() - start >= maxTicks;
    const off = s.onTick(() => {
        if (bounded()) controller.abort('jewellery bank approach bound');
    });
    try {
        const r = await goTo(s, await getWorld(), to, accountOf(s), { signal: controller.signal, legTimeoutTicks: Math.max(1, Math.min(120, maxTicks)), maxRetriesPerLeg: 1 });
        if (controller.signal.aborted) return { ok: false, detail: 'bound ' + maxTicks + ' ticks or stop' };
        return r.ok ? { ok: true } : { ok: false, detail: r.detail };
    } finally {
        off();
    }
}

export function jewelleryCleanup(raw: Session, finalize: typeof settle = settle, logout: (session: Session) => Promise<string> = logoutSession) {
    const owner = actionSessionOwner(raw);
    const sdk = raw.sdk;
    const client = raw.client as JewelleryClient | undefined;
    const direct = raw.direct;
    const close = raw.close;
    const ended = raw.ended;
    const lifecycle = raw.lifecycle;
    const name = raw.name;
    const slot = client?.selfSlot;
    const config = sdk.config;
    const origin = JSON.stringify([config?.gatewayUrl, config?.host, config?.port]);
    const player = sdk.getState()?.player;
    const life = player?.lifeId;
    const respawns = player?.respawnCount ?? 0;
    let lost = false;
    let loggedOut = false;
    let executor = client?.executeBotAction;
    let ownDirect = direct;
    void ended.then(e => { loggedOut = e.reason === 'logged-out'; });
    const owns = () => {
        const p = sdk.getState()?.player;
        if (
            raw.sdk !== sdk ||
            raw.client !== client ||
            raw.direct !== ownDirect ||
            raw.close !== close ||
            raw.ended !== ended ||
            raw.lifecycle !== lifecycle ||
            raw.name !== name ||
            client?.executeBotAction !== executor ||
            sdk.config !== config ||
            JSON.stringify([config?.gatewayUrl, config?.host, config?.port]) !== origin ||
            client?.selfSlot !== slot ||
            ((!loggedOut || p != null) && (p?.lifeId !== life || (p?.respawnCount ?? 0) !== respawns))
        ) {
            lost = true;
        }
        return !lost && typeof executor === 'function' && Number.isSafeInteger(slot) && Number.isSafeInteger(life);
    };
    const guard = () => {
        if (!owns()) throw Error('jewellery cleanup original session replaced');
    };
    const settled = () => {
        executor = client?.executeBotAction;
        ownDirect = raw.direct;
    };
    const guarded = new Proxy(sdk, {
        get(t, k, r) {
            const value = Reflect.get(t, k, r);
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (String(k).startsWith('send')) guard();
                      return value.apply(r, args);
                  }
                : value;
        },
    });
    const session = Object.create(raw) as Session;
    Object.defineProperties(session, {
        sdk: { value: guarded },
        client: { value: client },
        bot: { value: new BotActions(guarded) },
        direct: {
            value: (a: Parameters<Session['direct']>[0]) => {
                guard();
                return direct.call(raw, a);
            },
        },
        close: {
            value: () => {
                guard();
                return close.call(raw);
            },
        },
        ended: { value: ended },
        lifecycle: { value: lifecycle },
        name: { value: name },
    });
    return {
        owns,
        finish: async (ok: boolean, detail: string) => {
            if (!owns()) return false;
            if (!owner.own()) {
                const end = await Promise.race([ended, Promise.resolve({ reason: '' })]);
                return end.reason === 'logged-out' && owns() && owner.identity() && owner.sameLife() ? finalize([raw], ok, detail) : false;
            }
            return (
                (await finishActionSession(
                    owner,
                    ok,
                    detail,
                    async (sessions, valid, message, options) => (owns() ? finalize(sessions, valid, message, options) : false),
                    async () => {
                        settled();
                        guard();
                        const outcome = await logout(session);
                        guard();
                        return outcome;
                    },
                )) === true
            );
        },
    };
}

const equalRec = (a: Record<number, number>, b: Record<number, number>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)].map(Number))].every(id => (a[id] ?? 0) === (b[id] ?? 0));
const addRec = (to: Record<number, number>, delta: Record<number, number>) => {
    for (const [id, n] of Object.entries(delta)) to[Number(id)] = (to[Number(id)] ?? 0) + n;
};

export function validateJewelleryOrder(o: JewelleryOrder) {
    if (
        !o ||
        !Number.isSafeInteger(o.target) ||
        o.target < 1 ||
        o.target > 10000 ||
        !Number.isSafeInteger(o.batch) ||
        o.batch < 1 ||
        o.batch > 27 ||
        !Number.isSafeInteger(o.cap) ||
        o.cap < 1 ||
        o.cap > 100000 ||
        !Number.isSafeInteger(o.returnTicks) ||
        o.returnTicks < 40 ||
        o.returnTicks >= o.cap - 100 ||
        !Number.isSafeInteger(o.reserve) ||
        o.reserve < 0 ||
        typeof o.members !== 'boolean' ||
        typeof o.stringAmulet !== 'boolean'
    ) {
        throw Error('invalid finite jewellery order');
    }
    for (const tile of [o.bank, o.furnace]) {
        if (!tile || ![tile.x, tile.z, tile.level].every(Number.isSafeInteger) || tile.x < 0 || tile.x > 16383 || tile.z < 0 || tile.z > 16383 || tile.level < 0 || tile.level > 3) {
            throw Error('jewellery bank/furnace unknown');
        }
    }
    const recipe = jewelleryRecipes().find(r => r.name === o.recipe);
    if (!recipe) throw Error('unknown native jewellery recipe');
    if (o.stringAmulet && (recipe.shape !== 'amulet' || !inventoryRecipes().some(r => r.name.startsWith('string-') && r.inputs.some(i => i.id === recipe.product)))) {
        throw Error('native amulet stringing unavailable');
    }
    if (recipe.members && !o.members) throw Error('jewellery member recipe unavailable');
    return recipe;
}

export function jewelleryOrderFromEnv(env: Record<string, string | undefined>): JewelleryOrder {
    const n = (key: string, fallback: number) => (env[key] === undefined || env[key] === '' ? fallback : Number(env[key]));
    return {
        recipe: env.RECIPE ?? '',
        target: n('TARGET', NaN),
        batch: n('BATCH', 13),
        cap: n('CAP', 1500),
        returnTicks: n('RETURN_TICKS', 100),
        reserve: n('RESERVE', 0),
        members: env.MEMBERS === '1',
        stringAmulet: env.STRING_AMULET === '1',
        bank: { x: 3269, z: 3167, level: 0 },
        furnace: { x: 3275, z: 3186, level: 0 },
    };
}

export function planJewelleryOrder(o: JewelleryOrder, stock: Record<number, number>, level: number) {
    const recipe = validateJewelleryOrder(o);
    const inventory = inventoryRecipes();
    if (!Number.isSafeInteger(level) || level < recipe.level || Object.values(stock).some(n => !Number.isSafeInteger(n) || n < 0)) {
        throw Error('jewellery base level/owned stock unknown');
    }
    const simulated = { ...stock };
    const floor = Object.fromEntries(Object.entries(stock).map(([id, n]) => [id, Math.min(n, o.reserve)]));
    const stages: JewelleryStage[] = [];
    const available = (id: number) => Math.max(0, (simulated[id] ?? 0) - (floor[id] ?? 0));
    const stage = (family: JewelleryStage['family'], r: Pick<InventoryRecipe, 'name' | 'inputs' | 'tools' | 'product' | 'level' | 'members'>, n: number) => {
        if (level < r.level || (r.members && !o.members) || r.tools.some(id => (simulated[id] ?? 0) < 1)) {
            throw Error('jewellery stage level/tool/member unavailable ' + r.name);
        }
        const delta: Record<number, number> = {};
        for (const input of r.inputs) {
            const cost = input.units * n;
            if (available(input.id) < cost) throw Error('owned jewellery ingredient/reserve unavailable ' + input.id);
            delta[input.id] = (delta[input.id] ?? 0) - cost;
        }
        delta[r.product] = (delta[r.product] ?? 0) + n;
        addRec(simulated, delta);
        stages.push({ family, recipe: r.name, target: n, product: r.product, delta });
    };
    const gem = recipe.inputs.find(i => i.id !== recipe.bar);
    if (gem && available(gem.id) < o.target) {
        const cut = inventory.find(r => r.name.startsWith('cut-') && r.product === gem.id && !r.lossProduct && (r.productUnits ?? 1) === 1);
        if (!cut) throw Error('native lossless gem preparation unavailable');
        stage('inventory', cut, o.target - available(gem.id));
    }
    stage('jewellery', recipe, o.target);
    let product = recipe.product;
    if (o.stringAmulet) {
        const string = inventory.find(r => r.name.startsWith('string-') && r.inputs.some(i => i.id === recipe.product) && (r.productUnits ?? 1) === 1);
        if (!string || recipe.shape !== 'amulet') throw Error('native amulet stringing unavailable');
        stage('inventory', string, o.target);
        product = string.product;
    }
    const delta: Record<number, number> = {};
    for (const s of stages) addRec(delta, s.delta);
    return { stages, delta, product, floor };
}

export async function runJewelleryOrder(
    raw: Session,
    o: JewelleryOrder,
    requested: () => boolean = () => false,
    deps: JewelleryDeps = {},
    extDeps?: ArtisanExternalDeps,
) {
    const recipe = validateJewelleryOrder(o);
    const originalSdk = raw.sdk;
    const originalDirect = raw.direct;
    const config = originalSdk.config;
    const origin = JSON.stringify([config?.gatewayUrl, config?.host, config?.port]);
    const initialPlayer = raw.sdk.getState()?.player;
    const life = initialPlayer?.lifeId;
    const respawns = initialPlayer?.respawnCount ?? 0;
    const hp = raw.sdk.getSkill('Hitpoints')?.level ?? 0;
    const client = raw.client as JewelleryClient | undefined;
    const executor = client?.executeBotAction;
    const slot = client?.selfSlot;
    const start = raw.tick();
    let ended = false;
    let lost = false;
    let uncertain = false;
    let failure = '';
    let made = 0;
    void raw.ended.then(() => { ended = true; });
    const fatal = () => {
        const p = raw.sdk.getState()?.player;
        const age = raw.sdk.getStateAge();
        if (
            raw.sdk !== originalSdk ||
            raw.direct !== originalDirect ||
            raw.client !== client ||
            client?.executeBotAction !== executor ||
            client?.selfSlot !== slot ||
            originalSdk.config !== config ||
            JSON.stringify([config?.gatewayUrl, config?.host, config?.port]) !== origin
        ) {
            lost = true;
        }
        return (
            lost ||
            typeof executor !== 'function' ||
            !Number.isSafeInteger(slot) ||
            ended ||
            !p ||
            !Number.isSafeInteger(life) ||
            p.lifeId !== life ||
            (p.respawnCount ?? 0) !== respawns ||
            p.isDead ||
            hp < 1 ||
            healthFell(raw.sdk.getSkill('Hitpoints')?.level, hp) ||
            !Number.isFinite(age) ||
            age < 0 ||
            age > 5000
        );
    };
    const stop = () => fatal() || productionStopRequested(raw.name, requested, existsSync, process.env.STOP_FILE ?? '.practice/stop-microbot-jewellery') || raw.tick() - start >= o.cap - o.returnTicks;
    const guard = () => {
        if (fatal() || raw.tick() - start >= o.cap) throw Error('jewellery original owner/life/budget unavailable');
    };
    const invRecipes = inventoryRecipes();
    const gem = recipe.inputs.find(i => i.id !== recipe.bar);
    const cut = gem && invRecipes.find(r => r.name.startsWith('cut-') && r.product === gem.id && !r.lossProduct);
    const string = o.stringAmulet && invRecipes.find(r => r.name.startsWith('string-') && r.inputs.some(i => i.id === recipe.product));
    const productionItems = new Set([recipe, ...(cut ? [cut] : []), ...(string ? [string] : [])].flatMap(r => [...r.inputs.map(i => i.id), ...r.tools]));
    const sickle = objIdByName('sickle_mould');
    const lightning = objIdByName('fenk_lightning_mould');
    const tools = Object.fromEntries(recipe.tools.map(id => [id, 1]));
    const paidComponents = new Set(
        [tools, { ...tools, [sickle]: 1 }, { ...tools, [lightning]: 1 }, { ...tools, [sickle]: 1, [lightning]: 1 }]
            .map(items => componentId(jewelleryMenu(recipe, items, o.members).component)),
    );
    for (const r of [cut, string]) if (r && r.menu) paidComponents.add(componentId(r.menu));
    const newProduction = (key: PropertyKey, args: unknown[]): boolean => {
        if (key === 'send' || key === 'sendAction') {
            const envelope = args[0];
            if (!envelope || typeof envelope !== 'object') return false;
            const value = key === 'send' ? (envelope as Record<string, unknown>).action : envelope;
            if (!value || typeof value !== 'object') return false;
            const a = value as Record<string, unknown>;
            if (a.type === 'clickComponent' || a.type === 'clickComponentWithOption') return newProduction(a.type === 'clickComponent' ? 'sendClickComponent' : 'sendClickComponentWithOption', [a.componentId]);
            if (a.type === 'useInventoryItem') return newProduction('sendUseItem', [a.slot]);
            if (a.type === 'useItemOnItem') return newProduction('sendUseItemOnItem', [a.sourceSlot, a.targetSlot]);
            if (a.type === 'useItemOnLoc') return newProduction('sendUseItemOnLoc', [a.itemSlot]);
            return false;
        }
        const item = (slotNum: unknown) => raw.sdk.getInventory().find(i => i.slot === slotNum)?.id;
        if ((key === 'sendClickComponent' || key === 'sendClickComponentWithOption') && paidComponents.has(Number(args[0]))) return true;
        if (key === 'sendUseItemOnLoc') return item(args[0]) === recipe.bar;
        if (key === 'sendUseItem' || key === 'sendUseItemOnItem') {
            return [item(args[0]), ...(key === 'sendUseItemOnItem' ? [item(args[1])] : [])].some(id => id !== undefined && productionItems.has(id));
        }
        return false;
    };
    const sdk = new Proxy(raw.sdk, {
        get(t, k, r) {
            const value = Reflect.get(t, k, r);
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (String(k).startsWith('send')) {
                          guard();
                          if (newProduction(k, args) && stop()) throw Error('jewellery stopped before new production input');
                      }
                      return value.apply(r, args);
                  }
                : value;
        },
    });
    const s = Object.create(raw) as Session;
    Object.defineProperties(s, {
        sdk: { value: sdk },
        client: { value: client },
        bot: { value: new BotActions(sdk) },
        direct: {
            value: (action: Parameters<Session['direct']>[0]) => {
                guard();
                if (newProduction('sendAction', [action]) && stop()) throw Error('jewellery stopped before new production input');
                return raw.direct(action);
            },
        },
    });
    const audit =
        deps.audit ??
        (async (): Promise<JewellerySnapshot> => {
            guard();
            const p = s.sdk.getState()?.player;
            if (!p || p.level !== o.bank.level || Math.max(Math.abs(p.worldX - o.bank.x), Math.abs(p.worldZ - o.bank.z)) > 3 || o.cap - (s.tick() - start) < 30) {
                throw Error('jewellery fresh bank position/budget absent');
            }
            const tick = s.tick();
            await s.sdk.sendCloseModal();
            if (!await waitUntil(s, () => fatal() || (s.tick() > tick && !s.sdk.getState()?.bank.isOpen && !s.sdk.getState()?.interface.isOpen && !s.sdk.getDialog()?.isOpen), { timeoutTicks: 10 }) || fatal()) {
                throw Error('jewellery modal closure unobserved');
            }
            const generation = s.bankObservation?.()?.generation ?? -1;
            if (!(await s.bot.openBank()).success || !await waitUntil(s, () => fatal() || (!!s.sdk.getState()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation), { timeoutTicks: 10 }) || fatal()) {
                throw Error('jewellery fresh bank unavailable');
            }
            const cnt = (rows: readonly { id: number; count: number }[]) => {
                const out: Record<number, number> = {};
                for (const row of rows) out[row.id] = (out[row.id] ?? 0) + row.count;
                return out;
            };
            const gear = s.sdk.getEquipment().map(i => ({ id: i.id, slot: i.slot, count: i.count })).sort((a, b) => a.slot - b.slot);
            const bank = cnt(s.bankObservation!()!.items);
            const pack = cnt(s.sdk.getInventory());
            const assets = { ...bank };
            addRec(assets, pack);
            addRec(assets, cnt(gear));
            const snapshot = { assets, bank, pack, gear, xp: Object.fromEntries((s.sdk.getState()?.skills ?? []).map(k => [k.name, k.experience])) };
            if (!Object.keys(snapshot.xp).length) throw Error('jewellery skill observation absent');
            if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => fatal() || !s.sdk.getState()?.bank.isOpen, { timeoutTicks: 8 }) || fatal()) {
                throw Error('jewellery bank closure unobserved');
            }
            return snapshot;
        });
    let initial: JewellerySnapshot | undefined;
    let final: JewellerySnapshot | undefined;
    let expected: Record<number, number> = {};
    let product = -1;
    const receipts: { stage: JewelleryStage; result: JobReceipt }[] = [];
    try {
        if (stop() || (o.members && client?.membersAccount !== 1)) throw Error('jewellery entry stop/member/life unavailable');
        const away = () => {
            const p = raw.sdk.getState()?.player;
            return !p || p.level !== o.bank.level || Math.max(Math.abs(p.worldX - o.bank.x), Math.abs(p.worldZ - o.bank.z)) > 3;
        };
        if (away()) {
            const bound = o.cap - o.returnTicks - 100 - (raw.tick() - start);
            const approached = async (): Promise<ApproachResult> => {
                if (bound < 1) return { ok: false, detail: 'no tick budget' };
                guard();
                try {
                    const r = await (deps.approach ?? approachJewelleryBank)(s, o.bank, bound, stop);
                    guard();
                    return r.ok && away() ? { ok: false, detail: 'arrival unobserved' } : r;
                } catch (error) {
                    return { ok: false, detail: String(error) };
                }
            };
            const r = await approached();
            if (!r.ok) throw Error('jewellery bank approach failed: ' + (r.detail ?? '-'));
        }
        initial = await audit();
        const plan = planJewelleryOrder(o, initial.assets, raw.sdk.getSkill('Crafting')?.baseLevel ?? 0);
        product = plan.product;
        expected = { ...initial.assets };
        const jobRunner = deps.job ?? (extDeps?.runBankJob as JewelleryDeps['job']) ?? (defaultBankJobRunner as JewelleryDeps['job']);
        if (!jobRunner) throw Error('jewellery trip requires runBankJob dependency');
        for (let stageIdx = 0; stageIdx < plan.stages.length; stageIdx++) {
            const stage = plan.stages[stageIdx]!;
            if (stop()) throw Error('jewellery stopped before next stage');
            const before = stageIdx === 0 ? initial : final!;
            if (!equalRec(before.assets, expected) || JSON.stringify(before.gear) !== JSON.stringify(initial.gear)) {
                throw Error('jewellery stock/gear drift before stage');
            }
            const cap = o.cap - (raw.tick() - start) - 40;
            if (cap <= o.returnTicks + 40) throw Error('jewellery stage/return budget unavailable');
            uncertain = true;
            const result = await jobRunner(
                s,
                {
                    family: stage.family,
                    recipe: stage.recipe,
                    target: stage.target,
                    batch: o.batch,
                    cap,
                    returnTicks: o.returnTicks,
                    members: o.members,
                    reserve: 0,
                    bank: o.bank,
                    site: stage.family === 'jewellery' ? o.furnace : o.bank,
                },
                stop,
            );
            receipts.push({ stage, result });
            if (!result.ok || !result.atBank || result.completed !== stage.target || result.banked[stage.product] !== stage.target) {
                throw Error('jewellery child receipt incomplete');
            }
            addRec(expected, stage.delta);
            final = await audit();
            if (
                !equalRec(final.assets, expected) ||
                JSON.stringify(final.gear) !== JSON.stringify(initial.gear) ||
                Object.keys(initial.xp).some(skill => skill !== 'Crafting' && final!.xp[skill] !== initial!.xp[skill]) ||
                (final.xp.Crafting ?? 0) <= (before.xp.Crafting ?? 0)
            ) {
                throw Error('jewellery stage asset/XP/gear reconciliation failed');
            }
            uncertain = false;
        }
        made = o.target;
    } catch (error) {
        failure = String(error);
    }
    const preserved = !!initial && !!final && equalRec(final.assets, expected) && JSON.stringify(final.gear) === JSON.stringify(initial.gear);
    const banked = initial && final ? (final.bank[product] ?? 0) - (initial.bank[product] ?? 0) : 0;
    const ok = !failure && !stop() && !uncertain && preserved && made === o.target && banked >= made && (final?.pack[product] ?? 0) === 0;
    return { ok, recipe: o.recipe, product, made, banked, preserved, uncertain, receipts, ticks: raw.tick() - start, failure: failure || '-' };
}

export async function runJewelleryTripCli(
    actor: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
    deps?: ArtisanExternalDeps,
) {
    const path = restArgs[0];
    if (!actor || (!path && !env.RECIPE)) throw Error('account and finite jewellery order JSON, or RECIPE and TARGET, required');
    const order = path ? (JSON.parse(readFileSync(path, 'utf8')) as JewelleryOrder) : jewelleryOrderFromEnv(env);
    validateJewelleryOrder(order);
    let stopped = false;
    const s = await openBot(actor, { onStop: async () => { stopped = true; } });
    const cleanup = jewelleryCleanup(s);
    try {
        const result = await runJewelleryOrder(s, order, () => stopped, {}, deps);
        if (!cleanup.owns()) {
            result.ok = false;
            result.failure = 'jewellery original session replaced; cleanup refused';
        }
        console.log('JEWELLERY_ORDER ' + JSON.stringify(result));
        process.exitCode = (await cleanup.finish(result.ok, JSON.stringify(result))) ? 0 : 1;
    } catch (error) {
        await cleanup.finish(false, String(error));
        throw error;
    }
}

export type PvpJewelleryKey =
    | 'ring_of_recoil'
    | 'amulet_of_magic'
    | 'amulet_of_defence'
    | 'amulet_of_strength'
    | 'amulet_of_power'
    | 'ring_of_life'
    | 'amulet_of_glory';

export interface PvpJewellerySpec {
    key: PvpJewelleryKey;
    gem: 'sapphire' | 'emerald' | 'ruby' | 'diamond' | 'dragonstone';
    shape: 'ring' | 'amulet';
    uncutGem: number;
    cutGem: number;
    mould: number;
    jewelleryRecipe: string;
    mouldedItem: number;
    stringRecipe?: string;
    enchantTargetName: string;
    enchantTargetId: number;
    enchantMode: string;
    productId: number;
    craftLevel: number;
    magicLevel: number;
    members: boolean;
}

// Pinned content/pack/obj.pack & jewellery.struct & magic_spells.dbrow IDs for PvP jewelry chains.
export const PVP_JEWELLERY_PIPELINES: Readonly<Record<PvpJewelleryKey, PvpJewellerySpec>> = {
    ring_of_recoil: {
        key: 'ring_of_recoil',
        gem: 'sapphire',
        shape: 'ring',
        uncutGem: 1623,
        cutGem: 1607,
        mould: 1592,
        jewelleryRecipe: 'sapphire_ring',
        mouldedItem: 1637,
        enchantTargetName: 'sapphire_ring',
        enchantTargetId: 1637,
        enchantMode: 'enchant:sapphire_ring',
        productId: 2550,
        craftLevel: 20,
        magicLevel: 7,
        members: true,
    },
    amulet_of_magic: {
        key: 'amulet_of_magic',
        gem: 'sapphire',
        shape: 'amulet',
        uncutGem: 1623,
        cutGem: 1607,
        mould: 1595,
        jewelleryRecipe: 'unstrung_sapphire_amulet',
        mouldedItem: 1675,
        stringRecipe: 'string-sapphire-amulet',
        enchantTargetName: 'strung_sapphire_amulet',
        enchantTargetId: 1694,
        enchantMode: 'enchant:strung_sapphire_amulet',
        productId: 1727,
        craftLevel: 24,
        magicLevel: 7,
        members: false,
    },
    amulet_of_defence: {
        key: 'amulet_of_defence',
        gem: 'emerald',
        shape: 'amulet',
        uncutGem: 1621,
        cutGem: 1605,
        mould: 1595,
        jewelleryRecipe: 'unstrung_emerald_amulet',
        mouldedItem: 1677,
        stringRecipe: 'string-emerald-amulet',
        enchantTargetName: 'strung_emerald_amulet',
        enchantTargetId: 1696,
        enchantMode: 'enchant:strung_emerald_amulet',
        productId: 1729,
        craftLevel: 31,
        magicLevel: 27,
        members: false,
    },
    amulet_of_strength: {
        key: 'amulet_of_strength',
        gem: 'ruby',
        shape: 'amulet',
        uncutGem: 1619,
        cutGem: 1603,
        mould: 1595,
        jewelleryRecipe: 'unstrung_ruby_amulet',
        mouldedItem: 1679,
        stringRecipe: 'string-ruby-amulet',
        enchantTargetName: 'strung_ruby_amulet',
        enchantTargetId: 1698,
        enchantMode: 'enchant:strung_ruby_amulet',
        productId: 1725,
        craftLevel: 50,
        magicLevel: 49,
        members: false,
    },
    amulet_of_power: {
        key: 'amulet_of_power',
        gem: 'diamond',
        shape: 'amulet',
        uncutGem: 1617,
        cutGem: 1601,
        mould: 1595,
        jewelleryRecipe: 'unstrung_diamond_amulet',
        mouldedItem: 1681,
        stringRecipe: 'string-diamond-amulet',
        enchantTargetName: 'strung_diamond_amulet',
        enchantTargetId: 1700,
        enchantMode: 'enchant:strung_diamond_amulet',
        productId: 1731,
        craftLevel: 70,
        magicLevel: 57,
        members: false,
    },
    ring_of_life: {
        key: 'ring_of_life',
        gem: 'diamond',
        shape: 'ring',
        uncutGem: 1617,
        cutGem: 1601,
        mould: 1592,
        jewelleryRecipe: 'diamond_ring',
        mouldedItem: 1643,
        enchantTargetName: 'diamond_ring',
        enchantTargetId: 1643,
        enchantMode: 'enchant:diamond_ring',
        productId: 2570,
        craftLevel: 43,
        magicLevel: 57,
        members: true,
    },
    amulet_of_glory: {
        key: 'amulet_of_glory',
        gem: 'dragonstone',
        shape: 'amulet',
        uncutGem: 1631,
        cutGem: 1615,
        mould: 1595,
        jewelleryRecipe: 'unstrung_dragonstone_amulet',
        mouldedItem: 1683,
        stringRecipe: 'string-dragonstone-amulet',
        enchantTargetName: 'strung_dragonstone_amulet',
        enchantTargetId: 1702,
        enchantMode: 'enchant:strung_dragonstone_amulet',
        productId: 1704,
        craftLevel: 80,
        magicLevel: 68,
        members: true,
    },
};

export function planPvpJewelleryChain(
    key: PvpJewelleryKey,
    stock: Record<number, number>,
    levels: { crafting: number; magic: number },
    target: number,
    members = true,
) {
    const spec = PVP_JEWELLERY_PIPELINES[key];
    if (!Number.isSafeInteger(target) || target < 1) throw Error('invalid PvP jewellery target');
    if (levels.crafting < spec.craftLevel) throw Error(`${key} requires Crafting ${spec.craftLevel}, has ${levels.crafting}`);
    if (levels.magic < spec.magicLevel) throw Error(`${key} requires Magic ${spec.magicLevel}, has ${levels.magic}`);
    if (spec.members && !members) throw Error(`${key} requires members world`);
    const enchantRecipe = itemMagicRecipe(spec.enchantMode);
    const haveReadyToEnchant = stock[spec.enchantTargetId] ?? 0;
    const needCraft = Math.max(0, target - haveReadyToEnchant);
    const craftPlan =
        needCraft > 0
            ? planJewelleryOrder(
                  {
                      recipe: spec.jewelleryRecipe,
                      target: needCraft,
                      batch: 13,
                      cap: 1500,
                      returnTicks: 100,
                      reserve: 0,
                      members,
                      stringAmulet: spec.shape === 'amulet',
                      bank: { x: 3269, z: 3167, level: 0 },
                      furnace: { x: 3275, z: 3186, level: 0 },
                  },
                  stock,
                  levels.crafting,
              )
            : { stages: [], delta: {} as Record<number, number>, product: spec.enchantTargetId, floor: {} };
    const runeShortfalls: Record<number, number> = {};
    for (const [idStr, perCast] of Object.entries(enchantRecipe.inputs)) {
        const id = Number(idStr);
        if (id === enchantRecipe.target) continue;
        const need = perCast * target;
        const have = stock[id] ?? 0;
        if (have < need) runeShortfalls[id] = need - have;
    }
    return {
        spec,
        target,
        needCraft,
        craftStages: craftPlan.stages,
        enchantRecipe,
        runeShortfalls,
        canEnchantNow: Object.keys(runeShortfalls).length === 0,
    };
}

// Heroes' Guild basement Fountain of Heroes (m45_154.jm2: 2638 @ 2917,9893,0; fountain_of_heroes.rs2:1-8).
export const FOUNTAIN_OF_HEROES = {
    locId: 2638,
    x: 2917,
    z: 9893,
    level: 0,
    stand: { x: 2918, z: 9894, level: 0 },
} as const;
export const UNCHARGED_GLORY_IDS = [1704, 1706, 1708, 1710] as const;
export const CHARGED_GLORY_ID = 1712;

export async function rechargeGloriesAtFountain(
    s: Pick<Session, 'sdk' | 'bot' | 'tick' | 'onTick'>,
    o: { cap?: number; stop?: () => boolean } = {},
): Promise<{ ok: boolean; recharged: number; remaining: number; ticks: number; failure?: string }> {
    const cap = o.cap ?? 120;
    const stop = o.stop ?? (() => false);
    const start = s.tick();
    const over = () => stop() || s.tick() - start >= cap;
    const unchargedSet = new Set<number>(UNCHARGED_GLORY_IDS);
    const nextUncharged = () => s.sdk.getInventory().find(i => unchargedSet.has(i.id));
    const countCharged = () => countById(s.sdk.getInventory(), CHARGED_GLORY_ID);
    const countUncharged = () => countWhere(s.sdk.getInventory(), i => unchargedSet.has(i.id));
    let recharged = 0;
    let failure = '';
    try {
        while (!over()) {
            const item = nextUncharged();
            if (!item) break;
            const fountain = s.sdk.getState()?.nearbyLocs.find(l => l.id === FOUNTAIN_OF_HEROES.locId || /fountain of heroes/i.test(l.name));
            if (!fountain) throw Error('fountain of heroes not nearby');
            const before = countCharged();
            const used = await s.sdk.sendUseItemOnLoc(item.slot, fountain.x, fountain.z, fountain.id);
            if (!used.success) throw Error(`fountain recharge refused: ${used.message ?? 'unknown'}`);
            const settled = await waitUntil(s, () => countCharged() > before || over(), {
                timeoutTicks: Math.min(8, Math.max(1, cap - (s.tick() - start))),
            });
            if (!settled || countCharged() <= before) throw Error('fountain recharge unobserved');
            recharged += countCharged() - before;
            if (s.sdk.getState()?.dialog?.isOpen) await s.sdk.sendClickDialog(0).catch(() => {});
        }
    } catch (error) {
        failure = String(error);
    }
    const remaining = countUncharged();
    return { ok: !failure && remaining === 0 && recharged > 0, recharged, remaining, ticks: s.tick() - start, failure: failure || undefined };
}

// ---- Legacy Jewelry Crafter (craft-jewelry.ts) ----

export async function runLegacyCraftJewelryCli(
    botName: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
    io?: {
        openBot?: typeof openBot;
        finish?: typeof finish;
        countItems?: typeof countItems;
        waitTicks?: typeof waitTicks;
        waitUntil?: typeof waitUntil;
        walkPath?: typeof walkPath;
        sessionWalker?: typeof sessionWalker;
        session?: Session;
        stop?: () => boolean;
    },
): Promise<{ ok: boolean; crafted: number; ticks: number; summary: string; failure?: string }> {
    const openBotFn = io?.openBot ?? openBot;
    const finishFn = io?.finish ?? finish;
    const countItemsFn = io?.countItems ?? countItems;
    const waitTicksFn = io?.waitTicks ?? waitTicks;
    const waitUntilFn = io?.waitUntil ?? waitUntil;
    const walkPathFn = io?.walkPath ?? walkPath;
    const sessionWalkerFn = io?.sessionWalker ?? sessionWalker;
    const FURNACE_SPOT = { x: 3275, z: 3186 };
    const BANK_SPOT = { x: 3269, z: 3167 };
    const CAP = Number(restArgs[0] ?? env.CAP ?? 15000);
    const ACTION = (restArgs[1] ?? env.ACTION ?? 'cut').toLowerCase();
    const TIER = (restArgs[2] ?? env.TIER ?? 'sapphire').toLowerCase();
    if (!botName) {
        throw Error('Usage: bun scripts/aio-skiller.ts <botName> artisan crafting legacy-jewelry [CAP] [ACTION: cut | smelt | enchant] [TIER]');
    }
    const externalSession = io?.session;
    const s = externalSession ?? (await openBotFn(botName).catch(e => finishFn([], false, `login: ${String(e)}`)));
    const t0 = s.tick();
    const used = () => s.tick() - t0;
    try {
        const inv = () => s.sdk.getInventory();
        const pos = () => s.sdk.getState()?.player;
        const over = () => used() >= CAP || !!io?.stop?.();
        let crafted = 0;
        let bankTrips = 0;
        let walkTicks = 0;
        const findItem = (re: RegExp) => inv().find(i => re.test(i.name));
        const countRe = (re: RegExp) => countItemsFn(s, re);
        const uncutRe = new RegExp(`uncut ${TIER}`, 'i');
        const cutRe = new RegExp(`^${TIER}$`, 'i');
        const walk = async (x: number, z: number, tol = 2): Promise<boolean> => {
            const a = s.tick();
            for (let i = 0; i < 3 && !over(); i++) {
                const p = pos();
                if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
                const r = await walkPathFn(await sessionWalkerFn(s), [{ x, z, tol }], { stop: over });
                if (!r.ok) {
                    console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                    await waitTicksFn(s, 1);
                }
            }
            walkTicks += s.tick() - a;
            const p = pos();
            return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
        };
        const SHAPE = (env.SHAPE ?? 'ring').toLowerCase() === 'amulet' ? 'amulet' : 'ring';
        const bank = async () => {
            await dismissDialogs(s, over);
            await walk(BANK_SPOT.x, BANK_SPOT.z, 2);
            if (hasDirectChannel(s)) {
                const openRes = await ensureFreshBankOpen(s, { waitObservation: true, stop: over, timeoutTicks: 6 });
                if (!openRes.ok) {
                    await waitTicksFn(s, 1);
                    return;
                }
                const bankItems = () => s.sdk.getState()?.bank?.items ?? [];
                if (ACTION === 'cut') {
                    const cutIds = [...new Set(inv().filter(i => cutRe.test(i.name)).map(i => i.id))];
                    if (cutIds.length) {
                        await depositItemsBatchFast(s, cutIds.map(id => ({ id, amount: -1 })), { stop: over });
                    }
                    const reqs: { id: number; amount: number; name?: RegExp; fillAllIfFreeSlotsMatch?: boolean }[] = [];
                    if (!findItem(/^chisel$/i)) {
                        const chiselRow = bankItems().find(i => /^chisel$/i.test(i.name));
                        if (chiselRow) reqs.push({ id: chiselRow.id, amount: 1, name: /^chisel$/i });
                    }
                    const uncutRow = bankItems().find(i => uncutRe.test(i.name));
                    if (uncutRow) {
                        reqs.push({ id: uncutRow.id, amount: 27, name: uncutRe, fillAllIfFreeSlotsMatch: true });
                    }
                    if (reqs.length) await withdrawItemsBatchFast(s, reqs, { stop: over });
                } else if (ACTION === 'smelt') {
                    const smeltIds = [...new Set(inv().filter(i => /ring|amulet|necklace/i.test(i.name) && !/mould/i.test(i.name)).map(i => i.id))];
                    if (smeltIds.length) {
                        await depositItemsBatchFast(s, smeltIds.map(id => ({ id, amount: -1 })), { stop: over });
                    }
                    const mouldRe = SHAPE === 'amulet' ? /amulet mould/i : /ring mould/i;
                    const reqs: { id: number; amount: number; name?: RegExp }[] = [];
                    if (!findItem(mouldRe)) {
                        const mouldRow = bankItems().find(i => mouldRe.test(i.name));
                        if (mouldRow) reqs.push({ id: mouldRow.id, amount: 1, name: mouldRe });
                    }
                    const goldRow = bankItems().find(i => /gold bar/i.test(i.name));
                    const cutRow = bankItems().find(i => cutRe.test(i.name));
                    const smeltReqs: { id: number; amount: number; name?: RegExp; fillAllIfFreeSlotsMatch?: boolean }[] = [...reqs];
                    if (goldRow) smeltReqs.push({ id: goldRow.id, amount: 13, name: /gold bar/i });
                    if (cutRow) smeltReqs.push({ id: cutRow.id, amount: 13, name: cutRe, fillAllIfFreeSlotsMatch: true });
                    if (smeltReqs.length) await withdrawItemsBatchFast(s, smeltReqs, { stop: over });
                }
                bankTrips++;
                const readyAfterBank =
                    ACTION === 'cut'
                        ? Boolean(findItem(/^chisel$/i) && inv().some(i => uncutRe.test(i.name)))
                        : ACTION === 'smelt'
                          ? Boolean(findItem(SHAPE === 'amulet' ? /amulet mould/i : /ring mould/i) && findItem(/gold bar/i) && findItem(cutRe))
                          : false;
                if (!readyAfterBank) {
                    await s.bot.closeInterface();
                }
                return;
            }
            const b = await s.bot.openBank();
            if (!b.success) {
                await waitTicksFn(s, 1);
                return;
            }
            if (ACTION === 'cut') {
                await s.bot.depositItem(cutRe, -1);
                if (!findItem(/^chisel$/i)) await s.bot.withdrawItem(/^chisel$/i, 1);
                await s.bot.withdrawItem(uncutRe, 27);
            } else if (ACTION === 'smelt') {
                await s.bot.depositItem(/ring|amulet|necklace/i, -1);
                const mouldRe = SHAPE === 'amulet' ? /amulet mould/i : /ring mould/i;
                if (!findItem(mouldRe)) await s.bot.withdrawItem(mouldRe, 1);
                await s.bot.withdrawItem(/gold bar/i, 13);
                await s.bot.withdrawItem(cutRe, 13);
            }
            bankTrips++;
            await s.bot.closeInterface();
        };
        console.log(`START jewelry crafter ${botName} action=${ACTION} tier=${TIER} shape=${SHAPE}`);
        if (ACTION === 'enchant') {
            const enchantTarget = SHAPE === 'amulet' ? `strung_${TIER}_amulet` : `${TIER}_ring`;
            const enchantRecipe = itemMagicRecipe(`enchant:${enchantTarget}`);
            const maxCasts = Number(env.MAX_MAKE ?? 1000);
            const r = await runItemMagicBanked(s, enchantRecipe, {
                count: maxCasts,
                cap: Math.max(1, CAP - used()),
                members: env.MEMBERS !== '0',
                stop: over,
            });
            crafted = r.casts;
            const perK = ((crafted * 1000) / Math.max(1, used())).toFixed(2);
            const summary = `ticks=${used()} crafted=${crafted} action=${ACTION} tier=${TIER} shape=${SHAPE} product=${r.product} craftPer1kTicks=${perK}`;
            if (!externalSession) await finishFn([s], r.ok, summary);
            return { ok: r.ok, crafted, ticks: used(), summary, failure: r.ok ? undefined : `legacy-jewelry enchant ${r.stop}` };
        }
        const smeltSlot = ['gold', 'sapphire', 'emerald', 'ruby', 'diamond', 'dragonstone'].indexOf(TIER.toLowerCase());
        const smeltComponent = SHAPE === 'amulet' ? 'crafting_jewelry:amulets_inv' : 'crafting_jewelry:rings_inv';
        let walkFails = 0;
        let outOfMaterials = false;
        while (!over()) {
            if (ACTION === 'cut') {
                const chisel = findItem(/^chisel$/i);
                const uncut = inv().filter(i => uncutRe.test(i.name));
                if (!chisel || uncut.length === 0) {
                    await bank();
                    if (!findItem(/^chisel$/i) || inv().filter(i => uncutRe.test(i.name)).length === 0) {
                        outOfMaterials = true;
                        break;
                    }
                }
                const uncutCount = () => countWhere(inv(), i => uncutRe.test(i.name));
                if (hasDirectChannel(s)) {
                    let idleTicks = 0;
                    let didWalkClose = false;
                    while (!over()) {
                        const chNow = findItem(/^chisel$/i);
                        const bankOpenNow = !didWalkClose && Boolean(s.sdk.getState()?.bank?.isOpen);
                        const pClose = pos();
                        const capPerTick = bankOpenNow && pClose ? USER_EVENT_CAP - 1 : USER_EVENT_CAP;
                        const batchGems = inv().filter(i => uncutRe.test(i.name)).slice(0, capPerTick);
                        if (!chNow || !batchGems.length) break;
                        const before = uncutCount();
                        if (bankOpenNow && pClose) {
                            didWalkClose = true;
                            await reserveUserEvents(s, 1 + batchGems.length);
                            const sentTick = s.tick();
                            await walkCloseBank(s, { reserve: false }).catch(() => false);
                            await Promise.all(
                                batchGems.map(g => s.direct({ type: 'useItemOnItem', sourceSlot: chNow.slot, targetSlot: g.slot, reason: 'SDK' }).catch(() => undefined)),
                            );
                            await waitUntilFn(s, () => over() || s.tick() > sentTick, { timeoutTicks: 2 });
                            if (s.sdk.getState()?.bank?.isOpen && !over()) {
                                await s.bot.closeInterface();
                            }
                        } else {
                            await burstUseItemOnItem(
                                s,
                                batchGems.map(g => ({ sourceSlot: chNow.slot, targetSlot: g.slot })),
                                USER_EVENT_CAP,
                            );
                        }
                        const after = uncutCount();
                        const diff = before - after;
                        if (diff > 0) {
                            crafted += diff;
                            idleTicks = 0;
                        } else if (++idleTicks >= 6) {
                            break;
                        }
                    }
                } else {
                    const ch = findItem(/^chisel$/i)!;
                    const toCut = inv().filter(i => uncutRe.test(i.name));
                    const before = uncutCount();
                    for (const g of toCut) void s.sdk.sendUseItemOnItem(ch.slot, g.slot).catch(() => {});
                    await waitUntilFn(s, () => uncutCount() < before, { timeoutTicks: 15 });
                    const after = uncutCount();
                    const diff = before - after;
                    if (diff > 0) crafted += diff;
                }
            } else if (ACTION === 'smelt') {
                const mouldRe = SHAPE === 'amulet' ? /amulet mould/i : /ring mould/i;
                const mould = findItem(mouldRe);
                const gold = findItem(/gold bar/i);
                const gem = findItem(cutRe);
                if (!mould || !gold || !gem) {
                    await bank();
                    if (!findItem(mouldRe) || !findItem(/gold bar/i) || !findItem(cutRe)) {
                        outOfMaterials = true;
                        break;
                    }
                }
                const cur = pos();
                if (!cur || Math.max(Math.abs(cur.worldX - FURNACE_SPOT.x), Math.abs(cur.worldZ - FURNACE_SPOT.z)) > 3) {
                    const arrived = await walk(FURNACE_SPOT.x, FURNACE_SPOT.z, 2);
                    if (!arrived) {
                        if (++walkFails >= 5) break;
                        await waitTicksFn(s, 1);
                    } else {
                        walkFails = 0;
                    }
                    continue;
                }
                walkFails = 0;
                const furnace = s.sdk.getState()?.nearbyLocs?.find(l => /^furnace$/i.test(l.name) && l.distance <= 3 && l.reachable !== false);
                const goldNow = findItem(/gold bar/i);
                const canDirectMake =
                    smeltSlot >= 0
                    && Boolean(furnace)
                    && Boolean(goldNow)
                    && typeof s.sdk.sendUseItemOnLoc === 'function'
                    && typeof s.sdk.sendClickComponentWithOption === 'function';
                if (canDirectMake && furnace && goldNow) {
                    const pairCount = () => Math.min(countRe(/gold bar/i), countRe(cutRe));
                    const want = pairCount();
                    if (want < 1) continue;
                    const option = want >= 10 || want > 5 ? 3 : want >= 2 ? 2 : 1;
                    const batchTarget = option === 3 ? Math.min(want, 10) : option === 2 ? Math.min(want, 5) : 1;
                    const st0 = s.sdk.getState();
                    const hadDialogBefore = Boolean(st0?.dialog?.isOpen);
                    if (st0?.modalOpen && !st0?.interface?.isOpen) await dismissDialogs(s, over, 64, { waitForClose: true });
                    const openTick = s.tick();
                    const openSent = await s.sdk.sendUseItemOnLoc(goldNow.slot, furnace.x, furnace.z, furnace.id);
                    const ifaceOpened =
                        openSent.success
                        && await waitUntilFn(
                            s,
                            () =>
                                over()
                                || Boolean(
                                    s.sdk.getState()?.interface?.isOpen
                                    || (s.sdk.getState()?.dialog?.isOpen && (!hadDialogBefore || s.tick() > openTick)),
                                ),
                            { timeoutTicks: 8 },
                        );
                    if (!ifaceOpened || !s.sdk.getState()?.interface?.isOpen || over()) {
                        if (s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.interface?.isOpen) {
                            await dismissDialogs(s, over);
                        } else if (!over()) {
                            await waitTicksFn(s, 1);
                        }
                        continue;
                    }
                    const countProduct = () => countWhere(inv(), i => /ring|amulet/i.test(i.name) && !/mould/i.test(i.name));
                    let lastCount = countProduct();
                    const chosen = await s.sdk.sendClickComponentWithOption(componentId(smeltComponent), option, smeltSlot);
                    if (!chosen.success) {
                        await waitTicksFn(s, 1);
                        continue;
                    }
                    let batchMade = 0;
                    while (batchMade < batchTarget && !over()) {
                        const progressed = await waitUntilFn(
                            s,
                            () => {
                                if (over()) return true;
                                if (countProduct() > lastCount) return true;
                                const stLoop = s.sdk.getState();
                                return batchMade > 0 && Boolean(stLoop?.dialog?.isOpen && !stLoop?.interface?.isOpen);
                            },
                            { timeoutTicks: batchMade === 0 ? 12 : 8 },
                        );
                        const nowCount = countProduct();
                        const diff = nowCount - lastCount;
                        if (diff > 0) {
                            crafted += diff;
                            batchMade += diff;
                            lastCount = nowCount;
                            continue;
                        }
                        if (batchMade > 0 && s.sdk.getState()?.dialog?.isOpen) {
                            await dismissDialogs(s, over);
                        }
                        if (!progressed || batchMade > 0) break;
                    }
                    if (batchMade === 0 && !over()) await waitTicksFn(s, 1);
                } else {
                    const before = countRe(/ring|amulet/i);
                    await s.bot.craftJewelry({ product: SHAPE, gem: TIER });
                    const made = countRe(/ring|amulet/i) - before;
                    if (made > 0) crafted += made;
                    else await waitTicksFn(s, 1);
                }
            }
        }
        const perK = ((crafted * 1000) / Math.max(1, used())).toFixed(2);
        const summary = `ticks=${used()} crafted=${crafted} action=${ACTION} tier=${TIER} bankTrips=${bankTrips} craftPer1kTicks=${perK}`;
        const failure = crafted > 0 ? undefined : outOfMaterials ? 'legacy-jewelry out of materials' : 'legacy-jewelry crafted 0';
        if (!externalSession) await finishFn([s], crafted > 0, failure ? `${failure} ${summary}` : summary);
        return { ok: crafted > 0, crafted, ticks: used(), summary, failure };
    } catch (e) {
        const msg = String(e);
        if (!externalSession) await finishFn([s], false, msg);
        return { ok: false, crafted: 0, ticks: used(), summary: msg, failure: msg };
    }
}

// ---- Furnace & Banked Glass Supply (microbot-glass.ts) ----

export const furnaceGlassRecipe: InventoryRecipe = {
    name: 'furnace-glass',
    inputs: [{ id: 1783, units: 1 }, { id: 1781, units: 1 }],
    tools: [],
    product: 1775,
    byproducts: [{ id: 1925, units: 1 }],
    skill: 'Crafting',
    level: 1,
    xp: true,
    members: true,
    source: 'vendor/rs-sdk/server/content/scripts/skill_crafting/scripts/glass/glass.rs2',
};

export async function runFurnaceGlass(s: Session, maximum: number, cap: number, stop: () => boolean = () => false) {
    if (!Number.isSafeInteger(maximum) || maximum < 1 || !Number.isSafeInteger(cap) || cap < 1) throw Error('invalid glass order');
    const life = watchProductionLife(s, stop);
    const start = s.tick();
    const over = () => life.stopped() || s.tick() - start >= cap;
    const read = (): ProductionSnapshot => {
        const items: Record<number, number> = {};
        for (const i of s.sdk.getInventory()) items[i.id] = (items[i.id] ?? 0) + i.count;
        return { items, xp: s.sdk.getSkillXp('Crafting') ?? 0 };
    };
    let made = 0;
    let failure = '';
    try {
        const initial = read();
        if (furnaceGlassRecipe.inputs.some(i => (initial.items[i.id] ?? 0) < maximum)) throw Error('glass supplies not staged');
        while (made < maximum && !over()) {
            const p = s.sdk.getState()?.player;
            const furnace = s.sdk.getState()?.nearbyLocs.find(l => /^furnace$/i.test(l.name) && l.reachable !== false && l.distance <= 3 && l.level === p?.level);
            if (!furnace) throw Error('stage beside observed native furnace');
            if (s.sdk.getDialog()?.isOpen || s.sdk.getState()?.interface?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
            const before = read();
            const sand = s.sdk.getInventory().find(i => i.id === 1783);
            if (!sand) throw Error('glass sand missing');
            await s.sdk.sendUseItemOnLoc(sand.slot, furnace.x, furnace.z, furnace.id);
            await waitUntil(s, () => over() || productionEffect(furnaceGlassRecipe, before, read()) !== 'none', {
                timeoutTicks: Math.min(8, Math.max(1, cap - (s.tick() - start))),
            });
            if (productionEffect(furnaceGlassRecipe, before, read()) !== 'made') throw Error('glass ingredient/product/container/XP receipt failed');
            made++;
        }
        if (made !== maximum || over()) throw Error('glass target incomplete');
    } catch (e) {
        failure = String(e);
    }
    return { ok: !failure, made, ticks: s.tick() - start, failure: failure || '-', output: 'held molten glass and returned empty buckets; no bank claim' };
}

export type GlassStock = Record<number, number>;
export type GlassSupplyOptions = { maximum: number; cap: number; maxSpend: number; cashReserve: number; members: boolean };
export const GLASS_BANK = { x: 3185, z: 3436 };
export const GLASS_RETURN_BANK = { x: 3092, z: 3243 };
export const GLASS_BEAR = { x: 2809, z: 3376, range: 13 };
export const SEAWEED_TILES = [{ x: 2810, z: 3387 }, { x: 2809, z: 3385 }];
export const GLASS_BEAR_EXIT = { x: 2821, z: 3351 };

export const inGlassBearArea = (p: { x: number; z: number; level: number }) =>
    p.level === 0 && Math.max(Math.abs(p.x - GLASS_BEAR.x), Math.abs(p.z - GLASS_BEAR.z)) <= GLASS_BEAR.range;

export function glassDamageTolerated(r: { hp: number; initialHp: number; alive: boolean; sameLife: boolean; at: { x: number; z: number; level: number } }) {
    return r.alive && r.sameLife && r.hp > 0 && r.hp >= Math.ceil(r.initialHp / 2) && inGlassBearArea(r.at);
}

export function glassSupplyOptions(env: Record<string, string | undefined>): GlassSupplyOptions {
    const o = {
        maximum: Number(env.MAX_MAKE ?? 1),
        cap: Number(env.CAP ?? 4000),
        maxSpend: Number(env.MAX_SPEND ?? 0),
        cashReserve: Number(env.CASH_RESERVE ?? 0),
        members: env.MEMBERS === '1',
    };
    if (!Number.isSafeInteger(o.maximum) || o.maximum < 1 || o.maximum > 10 || !Number.isSafeInteger(o.cap) || o.cap < 1 || ![o.maxSpend, o.cashReserve].every(n => Number.isSafeInteger(n) && n >= 0)) {
        throw Error('invalid glass supply bounds');
    }
    return o;
}

export function planGlassSupply(stock: GlassStock, maximum: number) {
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 10) throw Error('invalid glass supply target');
    const make = Math.max(0, maximum - (stock[1775] ?? 0));
    const sand = Math.min(make, stock[1783] ?? 0);
    const ash = Math.min(make, stock[1781] ?? 0);
    const cook = make - ash;
    return {
        make,
        sand,
        ash,
        fill: make - sand,
        cook,
        seaweed: Math.min(cook, stock[401] ?? 0),
        gatherSeaweed: Math.max(0, cook - (stock[401] ?? 0)),
        gatherBucket: make > sand && sand === 0 && (stock[1925] ?? 0) < 1 ? 1 : 0,
    };
}

export function glassSupplyLedger(
    before: GlassStock,
    after: GlassStock,
    r: { made: number; filled: number; cooked: number; seaweed: number; buckets: number; spent: number },
    o: GlassSupplyOptions,
) {
    const delta: GlassStock = {
        1775: r.made,
        1783: r.filled - r.made,
        1781: r.cooked - r.made,
        401: r.seaweed - r.cooked,
        1925: r.buckets + r.made - r.filled,
        995: -r.spent,
    };
    return (
        Number.isSafeInteger(r.spent) &&
        r.spent === 0 &&
        r.spent <= o.maxSpend &&
        (after[995] ?? 0) >= Math.min(o.cashReserve, before[995] ?? 0) &&
        [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(delta)])].every(k => (after[+k] ?? 0) - (before[+k] ?? 0) === (delta[+k] ?? 0))
    );
}

export interface GlassSupplyIO {
    tick(): number;
    check(): void;
    bank(): Promise<GlassStock>;
    take(id: number, n: number): Promise<void>;
    close(): Promise<void>;
    gather(id: number, n: number): Promise<void>;
    island(): Promise<void>;
    fill(): Promise<void>;
    cook(n: number): Promise<void>;
    smelt(n: number): Promise<number>;
    returnBank(): Promise<void>;
}

export async function runGlassSupply(d: GlassSupplyIO, o: GlassSupplyOptions) {
    const start = d.tick();
    let made = 0;
    let filled = 0;
    let cooked = 0;
    let seaweed = 0;
    let buckets = 0;
    let banked = 0;
    let conserved = false;
    let failure = '';
    const check = () => {
        d.check();
        if (d.tick() - start >= o.cap) throw Error('glass supply CAP reached');
    };
    try {
        if (!o.members) throw Error('glass supply refused: MEMBERS=1 required');
        check();
        const before = await d.bank();
        const p = planGlassSupply(before, o.maximum);
        check();
        console.log('GLASS_SUPPLY_PLAN ' + JSON.stringify({ target: o.maximum, ...p, spent: 0, maxSpend: o.maxSpend, cashReserve: o.cashReserve }));
        if (p.make) {
            await d.take(1783, p.sand);
            await d.take(1781, p.ash);
            await d.take(401, p.seaweed);
            if (p.fill && p.sand === 0 && !p.gatherBucket) await d.take(1925, 1);
            await d.close();
            check();
            if (p.gatherBucket) {
                await d.gather(1925, 1);
                buckets = 1;
                check();
            }
            await d.island();
            check();
            if (p.gatherSeaweed) {
                await d.gather(401, p.gatherSeaweed);
                seaweed = p.gatherSeaweed;
                check();
            }
            if (p.cook) {
                await d.cook(p.cook);
                cooked = p.cook;
                check();
            }
            for (let i = 0; i < p.make; i++) {
                check();
                if (i >= p.sand) {
                    await d.fill();
                    filled++;
                    check();
                }
                if ((await d.smelt(1)) !== 1) throw Error('glass supply furnace shortfall');
                made++;
                check();
            }
            await d.returnBank();
            check();
        }
        const after = await d.bank();
        check();
        banked = after[1775] ?? 0;
        conserved = glassSupplyLedger(before, after, { made, filled, cooked, seaweed, buckets, spent: 0 }, o);
        if (!conserved) throw Error('glass supply assets/costs/buckets do not reconcile');
        if (banked < o.maximum || made !== p.make) throw Error('glass supply bank target unobserved');
        await d.close();
        check();
    } catch (e) {
        failure = String(e);
    }
    return { ok: !failure, target: o.maximum, made, filled, cooked, seaweed, buckets, spent: 0, banked, conserved, ticks: d.tick() - start, failure: failure || '-', output: 'banked molten glass for finite named consumer' };
}

export async function runBankedGlass(s: Session, o: GlassSupplyOptions, stop: () => boolean = () => false) {
    const start = s.tick();
    const ac = new AbortController();
    const parent = executionContext.getStore();
    let life = watchProductionLife(s, stop);
    const first = s.sdk.getState()?.player;
    const initialHp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const here = () => {
        const p = s.sdk.getState()?.player;
        return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? -1 };
    };
    const check = () => {
        let why = life.reason();
        if (why === 'damage observed') {
            const p = s.sdk.getState()?.player;
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            if (glassDamageTolerated({ hp, initialHp, alive: !!p && !p.isDead, sameLife: !!p && p.lifeId === first?.lifeId && (p.respawnCount ?? 0) === (first?.respawnCount ?? 0), at: here() })) {
                console.log('GLASS_SUPPLY_DAMAGE ' + JSON.stringify({ hp, initialHp, at: here() }));
                life = watchProductionLife(s, stop);
                why = '';
            }
        }
        if (why) throw Error('glass supply ' + why);
        if (s.tick() - start >= o.cap) throw Error('glass supply CAP reached');
        ac.signal.throwIfAborted();
    };
    const guard = () => {
        try {
            check();
        } catch (e) {
            ac.abort(e);
        }
    };
    const off = s.onTick(guard);
    const cancel = () => ac.abort(parent?.signal.reason);
    parent?.signal.addEventListener('abort', cancel, { once: true });
    if (parent?.signal.aborted) cancel();
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const wait = async (test: () => boolean, n = 12) => {
        check();
        if (!await waitUntil(s, test, { timeoutTicks: Math.min(n, o.cap - (s.tick() - start)), signal: ac.signal })) throw Error('glass supply effect deadline');
        check();
    };
    const close = async () => {
        check();
        await s.sdk.sendCloseModal();
        await wait(() => !s.sdk.getState()?.bank.isOpen && !s.sdk.getState()?.interface?.isOpen && !s.sdk.getDialog()?.isOpen);
    };
    const walk = async (to: { x: number; z: number; level?: number }) => {
        check();
        if (to.level && to.level !== s.sdk.getState()?.player?.level) throw Error('glass supply walk floor');
        const r = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 1 }], { maxTicks: Math.min(700, o.cap - (s.tick() - start)), stop: () => ac.signal.aborted });
        check();
        const p = s.sdk.getState()?.player;
        if (!r.ok || !p || p.level !== 0 || Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) > 1) {
            throw Error('glass supply travel failed ' + JSON.stringify({ to, r }));
        }
        console.log('GLASS_SUPPLY_ARRIVE ' + JSON.stringify(to));
        return { ok: true };
    };
    const deposit = async () => {
        if (hasDirectChannel(s)) {
            const ids = [...new Set(inv().map(i => i.id))];
            if (ids.length) {
                const beforeBank = new Map(ids.map(id => [id, countById(s.sdk.getBankItems(), id)]));
                const expected = new Map(ids.map(id => [id, held(id)]));
                const res = await depositItemsBatchFast(s, ids.map(id => ({ id, amount: -1 })), { timeoutTicks: 10 });
                if (!res.ok) throw Error('glass supply inventory not banked');
                await wait(() => ids.every(id => held(id) === 0 && countById(s.sdk.getBankItems(), id) === (beforeBank.get(id) ?? 0) + (expected.get(id) ?? 0)));
            }
            if (inv().length) throw Error('glass supply inventory not banked');
            return;
        }
        for (let tries = 0; inv().length && tries < 60; tries++) {
            check();
            const item = inv()[0]!;
            const n = held(item.id);
            const b = countById(s.sdk.getBankItems(), item.id);
            await s.bot.depositItem(item, -1);
            await wait(() => held(item.id) === 0 && countById(s.sdk.getBankItems(), item.id) === b + n);
        }
        if (inv().length) throw Error('glass supply inventory not banked');
    };
    const bank = async () => {
        check();
        if (hasDirectChannel(s)) {
            if (!(await ensureFreshBankOpen(s, { waitObservation: true, timeoutTicks: 10 })).ok) {
                throw Error('glass supply ordinary bank unavailable');
            }
        } else {
            if (!(await s.bot.openBank()).success) throw Error('glass supply ordinary bank unavailable');
            await wait(() => s.sdk.isBankOpen());
        }
        await deposit();
        const equipment = s.sdk.getEquipment();
        if (equipment.length) {
            await close();
            for (const item of equipment) {
                check();
                await s.bot.unequipItem(item.name);
                await wait(() => !s.sdk.getEquipment().some(i => i.id === item.id));
            }
            check();
            if (!(await s.bot.openBank()).success) throw Error('glass supply kit bank unavailable');
            await wait(() => s.sdk.isBankOpen());
            await deposit();
        }
        await wait(() => !!s.bankObservation?.());
        const observed = s.bankObservation?.();
        if (!observed) throw Error('glass supply fresh bank unobserved');
        const stock: GlassStock = {};
        for (const i of observed.items) stock[i.id] = (stock[i.id] ?? 0) + i.count;
        return stock;
    };
    const take = async (id: number, n: number) => {
        if (!n) return;
        check();
        const row = s.sdk.getBankItems().find(i => i.id === id);
        const b = held(id);
        if (!row || row.count < n) throw Error('glass supply bank short ' + id);
        const res = await withdrawItemsBatchFast(
            s,
            [{ id, amount: n, name: row.name, fillAllIfFreeSlotsMatch: true }],
            { timeoutTicks: 10 },
        );
        if (!res.ok) throw Error('glass supply bank short ' + id);
        await wait(() => held(id) === b + n);
    };
    const gatherSeaweed = async (n: number) => {
        await walk(SEAWEED_TILES[0]!);
        for (let got = 0; got < n; got++) {
            const before = held(401);
            const spot = () => s.sdk.getState()?.groundItems.find(i => i.id === 401 && SEAWEED_TILES.some(t => t.x === i.x && t.z === i.z));
            await wait(() => !!spot(), 200);
            const item = spot()!;
            check();
            await s.bot.pickupItem(item);
            await wait(() => held(401) === before + 1, 20);
        }
    };
    const gather = async (id: number, n: number) => {
        check();
        if (id === 401) return gatherSeaweed(n);
        await walk({ x: 3026, z: 3289 });
        const before = held(id);
        const why = await gatherItems(s, await getWorld(), [{ id, count: n, how: 'spawn' }], async at => {
            check();
            if (!(at.level === 0 && at.x >= 3020 && at.x <= 3026 && at.z >= 3289 && at.z <= 3291)) {
                return { ok: false, reason: 'outside pinned supply spawn area' };
            }
            return walk(at);
        });
        check();
        if (why || held(id) !== before + n) throw Error('glass supply acquisition ' + (why ?? 'wrong item delta'));
    };
    const island = async () => {
        await walk({ x: 3046, z: 3236 });
        check();
        const r = await sail(s, { npc: /^monk of entrana$/i, choices: [/^yes, okay/i], deck: { x: 2834, z: 3331 }, attempts: 2, converseTicks: 80, stop: () => ac.signal.aborted, deadline: start + o.cap, before: check });
        if (!r.ok) throw Error('glass supply outward boat ' + r.detail);
        if (!(await disembark(s, { stop: () => ac.signal.aborted, deadline: start + o.cap, before: check })).ok) throw Error('glass supply outward gangplank');
        check();
    };
    const fill = async () => {
        await close();
        await walk({ x: 2815, z: 3341 });
        const b = held(1925);
        const sand = held(1783);
        const item = inv().find(i => i.id === 1925);
        const pit = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2645 && l.x === 2816 && l.z === 3341);
        if (!item || !pit) throw Error('glass supply bucket/pinned sandpit missing');
        check();
        await s.sdk.sendUseItemOnLoc(item.slot, pit.x, pit.z, pit.id);
        await wait(() => held(1925) === b - 1 && held(1783) === sand + 1);
    };
    const cook = async (n: number) => {
        await close();
        await walk({ x: 2821, z: 3351 });
        const recipe = cookingRecipes().recipes.find(r => r.raw === 401 && r.products.includes(1781));
        if (!recipe) throw Error('glass supply pinned ash recipe missing');
        const r = await runCookingBatch(
            {
                state: () => s.sdk.getState(),
                tick: () => s.tick(),
                stop: () => ac.signal.aborted,
                close,
                step: () => waitTicks(s, 1),
                wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks, signal: ac.signal }),
                heat: async slot => {
                    check();
                    const loc = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2728 && l.x === 2822 && l.z === 3351 && l.distance <= 3);
                    if (!loc) throw Error('glass supply pinned range missing');
                    return (await s.sdk.sendUseItemOnLoc(slot, loc.x, loc.z, loc.id)).success;
                },
            },
            recipe,
            { maximum: n, cap: Math.max(1, o.cap - (s.tick() - start)), heat: 'range', expectedProduct: 1781 },
        );
        if (r.cooked !== n || r.burnt) throw Error('glass supply ash conversion incomplete');
        check();
    };
    const smelt = async (n: number) => {
        await close();
        await walk({ x: 2832, z: 3351 });
        const r = await runFurnaceGlass(s, n, Math.max(1, o.cap - (s.tick() - start)), () => ac.signal.aborted);
        check();
        if (!r.ok) throw Error(r.failure);
        return r.made;
    };
    const returnBank = async () => {
        await close();
        await walk({ x: 2830, z: 3335 });
        const r = await sail(s, { npc: /^monk of entrana$/i, choices: [/^yes, i'm ready/i], deck: { x: 3048, z: 3231 }, attempts: 2, converseTicks: 80, stop: () => ac.signal.aborted, deadline: start + o.cap, before: check });
        if (!r.ok) throw Error('glass supply return boat ' + r.detail);
        if (!(await disembark(s, { stop: () => ac.signal.aborted, deadline: start + o.cap, before: check })).ok) throw Error('glass supply return gangplank');
        await walk(GLASS_RETURN_BANK);
    };
    const leaveBear = async () => {
        const p = s.sdk.getState()?.player;
        if (!p || p.isDead || !inGlassBearArea(here()) || parent?.signal.aborted) return;
        const t = s.tick();
        const r = await walkPath(await sessionWalker(s), [{ ...GLASS_BEAR_EXIT, tol: 1 }], { maxTicks: 100, stop: () => s.tick() - t >= 100 || !!parent?.signal.aborted }).catch(e => ({
            ok: false,
            error: String(e),
        }));
        console.log('GLASS_SUPPLY_LEAVE_BEAR ' + JSON.stringify({ ok: r.ok, at: here() }));
    };
    let result: { ok: boolean; failure: string; ticks: number } & Record<string, unknown>;
    try {
        result = await executionContext.run({ ...parent, signal: ac.signal }, () =>
            abortable(runGlassSupply({ tick: () => s.tick(), check, bank, take, close, gather, island, fill, cook, smelt, returnBank }, o)),
        );
    } catch (e) {
        result = { ok: false, failure: String(e), ticks: s.tick() - start };
    } finally {
        off();
        parent?.signal.removeEventListener('abort', cancel);
    }
    if (!result.ok) await leaveBear();
    return result;
}

// ---- Entrana Bankless Glassblowing (research/tick-tricks-web.md §19.2) ----

export const ENTRANA_SEAWEED_TOUR = [
    { x: 2810, z: 3387 },
    { x: 2809, z: 3388 },
    { x: 2809, z: 3385 },
    { x: 2807, z: 3386 },
    { x: 2807, z: 3384 },
    { x: 2805, z: 3384 },
    { x: 2805, z: 3381 },
    { x: 2804, z: 3380 },
    { x: 2803, z: 3382 },
    { x: 2804, z: 3385 },
] as const;

const ENTRANA_PIPE_TILE = { x: 2822, z: 3355 };
export const ENTRANA_RANGE_STAND = { x: 2821, z: 3352 };
export const ENTRANA_RANGE_LOC = { id: 2728, x: 2822, z: 3351 };
/** The range of the south-east house, whose west side is open: shore, range and sandpit are 7 tiles closer than by the range above, and no door is on the way. */
export const ENTRANA_HOUSE_RANGE_STAND = { x: 2856, z: 3335 };
export const ENTRANA_HOUSE_RANGE_LOC = { id: 2728, x: 2856, z: 3334 };
export const ENTRANA_SANDPIT_STAND = { x: 2816, z: 3340 };
export const ENTRANA_SANDPIT_LOC = { id: 2645, x: 2816, z: 3341 };
export const ENTRANA_FURNACE_STAND = { x: 2832, z: 3351 };
export const ENTRANA_FURNACE_LOC = { id: 2781, x: 2833, z: 3351 };
const ENTRANA_PORT_DOCK = { x: 3046, z: 3236 };
const ENTRANA_RETURN_DOCK = { x: 2830, z: 3335 };
const CATHERBY_ARHEIN = { x: 2804, z: 3430 };
const PORT_SARIM_BUCKETS = [{ x: 3026, z: 3289 }, { x: 3020, z: 3291 }] as const;
const UNPOWERED_ORB = 567, LANTERN_LENS = 4542;
const ENTRANA_GLASS_PRODUCT_IDS = new Set([1919, 229, UNPOWERED_ORB, LANTERN_LENS]);
const LAW_RUNE = 563;
const AIR_RUNE = 556;
const ENTRANA_KEEP_IDS = new Set([1925, 1783, 1785, 401, 1781, 1775, 1919, 229, UNPOWERED_ORB, LANTERN_LENS, 995, LAW_RUNE, AIR_RUNE]);
// Two of the ten tour spawns (2803,3382 and 2804,3385) lie on water tiles whose side neighbours are water too
// (m43_52.jm2 flag f1), so no pickup reaches them. Telekinetic Grab (Magic 33, one law and one air rune) takes them.
const TELEGRAB_MAGIC = 33;
/** World ticks from the pick of a ground seaweed to its respawn, at most: the default respawnrate 100, which World.ts scaleByPlayerCount shortens. */
export const SEAWEED_RESPAWN_TICKS = 100;
const ENTRANA_SHORE_STANDS = new Map<string, { x: number; z: number }>([
    ['2809,3388', { x: 2809, z: 3387 }],
    ['2807,3386', { x: 2807, z: 3385 }],
    ['2805,3384', { x: 2806, z: 3384 }],
]);
const ENTRANA_SLOW_SPAWNS: ReadonlySet<string> = new Set([...ENTRANA_SHORE_STANDS.keys(), '2803,3382', '2804,3385']);

export type EntranaGlassOptions = {
    maximum?: number;
    targetLevel?: number;
    cap: number;
    bucketCount: number;
    members: boolean;
    returnPort: boolean;
    /** Telekinetic Grab the water spawns with banked law and air runes (TELEGRAB=1). Off by default: it spends laws a teleport float holds. */
    telegrab: boolean;
    /** Laws that a later row needs (WALK_RESERVE_COUNTS lawrune): the Grabs leave them in the bank. */
    lawReserve: number;
    /** Wait at the seaweed for respawns until the batch is full (SEAWEED_WAIT=1). */
    waitRespawn: boolean;
    /**
     * Log out at the empty shore until the picked seaweed is back, then fill the batch (SEAWEED_RELOG=1). The loop then
     * sweeps the shore from its east end and cooks on the range of the open house. Bench: extra:craft-entrana-glass-relog-99
     * against extra:craft-entrana-glass-99 and extra:craft-entrana-glass-telegrab-99.
     */
    relogRespawn: boolean;
    /** Seaweed a cycle (SEAWEED_BATCH, default BUCKETS). More than the buckets hold goes to the sandpit and the furnace again. */
    seaweedBatch: number;
    /** Keep one blown Unpowered orb (567) at completion so Legends' Quest skips a second Entrana trip (default true when targetLevel >= 46). */
    keepOrb: boolean;
    /** Keep one unblown Molten glass (1775) at completion so Horror from the Deep skips cross-world glassmaking (default true when targetLevel >= 46). */
    /** Molten glass (1775) that stays unblown for a quest: KEEP_MOLTEN_GLASS=<count>. */
    keepMoltenGlass?: number | boolean;
};

/** Pick the level-0 mainland bank that minimizes travel from `at` to the bank plus the Port Sarim Entrana dock. */
export function entranaStartBank(at: { x: number; z: number; level: number }) {
    if (at.level !== 0) return nearestBank(at);
    let best = nearestBank(at);
    let bestScore = Infinity;
    for (const b of BANKS) {
        if (b.level !== 0) continue;
        const dStart = Math.max(Math.abs(b.x - at.x), Math.abs(b.z - at.z));
        const dDock = Math.max(Math.abs(b.x - ENTRANA_PORT_DOCK.x), Math.abs(b.z - ENTRANA_PORT_DOCK.z));
        const score = dStart + dDock;
        if (score < bestScore) {
            bestScore = score;
            best = b;
        }
    }
    return best;
}

/** How to take one tour seaweed: walk onto it, stand on its shore tile, cast Telekinetic Grab, or leave it. */
export function entranaSeaweedTake(
    item: { x: number; z: number; reachable?: boolean },
    canTelegrab: boolean,
): 'pickup' | 'shore' | 'telegrab' | 'skip' {
    if (item.reachable !== false) return 'pickup';
    if (ENTRANA_SHORE_STANDS.has(`${item.x},${item.z}`)) return 'shore';
    return canTelegrab ? 'telegrab' : 'skip';
}

/** Logged-out waits in a row that may end with no seaweed at the shore: another player took it, so one more try, then the pack goes on. */
export const EMPTY_SEAWEED_RELOGS = 2;

/**
 * What to do when no seaweed lies at the shore and the batch is not full. A relog costs each open board 6 ticks plus the
 * login and the wait before it is free, so it beats a respawn wait in game and a walk of 134 ticks with a short batch.
 * `cook` goes on with the pack.
 */
export function entranaEmptyShore(o: {
    held: number;
    want: number;
    /** The session may log out here (SEAWEED_RELOG=1, an open release gate, a clock for the logged-out wait). */
    relog: boolean;
    /** Relogs since the last pick. */
    emptyRelogs: number;
    /** Ticks until the last own pick is back. */
    respawnIn: number;
    /** SEAWEED_WAIT=1, or the last cycle of the row. */
    waitInGame: boolean;
}): 'relog' | 'wait' | 'cook' {
    if (o.relog && o.emptyRelogs < EMPTY_SEAWEED_RELOGS && relogBeatsWait(o.respawnIn)) return 'relog';
    if (o.relog) return o.held > 0 ? 'cook' : 'wait';
    return !o.waitInGame && o.held >= Math.min(o.want, 6) ? 'cook' : 'wait';
}

/** The seaweed that one sweep of the shore gives with no Telekinetic Grab. */
export const ENTRANA_SHORE_SPAWNS = 8;

/**
 * Seaweed for the next cycle. Each whole sweep past the first costs one relog, and so does a part of a sweep. The last
 * cycles take whole sweeps when they hold all that is left: the same number of cycles with fewer relogs.
 */
export function entranaCycleSeaweed(total: number, batch: number): number {
    const whole = Math.floor(batch / ENTRANA_SHORE_SPAWNS) * ENTRANA_SHORE_SPAWNS;
    return Math.max(0, Math.min(total, whole > 0 && total <= Math.ceil(total / batch) * whole ? whole : batch));
}

/**
 * The seaweed to take next on one sweep along the shore, from its east or its west end. The spawns that a pick takes from
 * beside, or with a spell, cost at least one tick more, so a sweep that needs fewer than lie there leaves those first.
 */
export function entranaSweepTarget<T extends { x: number; z: number }>(spots: readonly T[], need: number, fromEast: boolean): T | undefined {
    const rank = (g: T) => {
        const gap = ENTRANA_SEAWEED_TOUR.map(t => Math.max(Math.abs(g.x - t.x), Math.abs(g.z - t.z)));
        return gap.indexOf(Math.min(...gap)) * (fromEast ? 1 : -1);
    };
    const slow = (g: T) => (ENTRANA_SLOW_SPAWNS.has(`${g.x},${g.z}`) ? 1 : 0);
    const taken = [...spots].sort((a, b) => slow(a) - slow(b) || rank(a) - rank(b)).slice(0, Math.max(1, need));
    return taken.sort((a, b) => rank(a) - rank(b))[0];
}

/** Law (and air) runes to take from the bank: two casts a cycle for the glass left, plus one spare cycle, less the laws a later row holds. */
export function entranaTelegrabRunes(remaining: number, bucketCount: number, magicLevel: number, banked: number, reserve = 0): number {
    if (magicLevel < TELEGRAB_MAGIC || remaining <= 0 || bucketCount < 1) return 0;
    return Math.min(Math.max(0, banked - reserve), 2 * (Math.ceil(remaining / bucketCount) + 1));
}

function keptGlass(value: string): number {
    const kept = Number(value);
    if (!Number.isSafeInteger(kept) || kept < 0 || kept > 13) throw Error(`KEEP_MOLTEN_GLASS=${value}: expected 0..13`);
    return kept;
}

/** True when the run has nothing to do. MAX_MAKE=0 asks only for the kept glass, so the trip is due while the pack lacks it. */
export function entranaGlassNeedsNoTrip(o: { targetReached: boolean; maximum?: number; keep: number; held: number }): boolean {
    return o.targetReached || (o.maximum !== undefined && o.maximum <= 0 && o.held >= o.keep);
}

export function entranaGlassOptions(env: Record<string, string | undefined>): EntranaGlassOptions {
    const maximum = env.MAX_MAKE !== undefined ? Number(env.MAX_MAKE) : undefined;
    const targetLevel = env.TARGET_LEVEL !== undefined ? Number(env.TARGET_LEVEL) : undefined;
    const cap = Number(env.CAP ?? 90000);
    const bucketCount = Number(env.BUCKETS ?? 10);
    const seaweedBatch = Number(env.SEAWEED_BATCH ?? bucketCount);
    // MAX_MAKE=0 blows nothing: the trip ends with the kept molten glass.
    const least = env.KEEP_MOLTEN_GLASS !== undefined && keptGlass(env.KEEP_MOLTEN_GLASS) > 0 ? 0 : 1;
    if (
        (maximum !== undefined && (!Number.isSafeInteger(maximum) || maximum < least))
        || (targetLevel !== undefined && (!Number.isSafeInteger(targetLevel) || targetLevel < 2 || targetLevel > 99))
        || !Number.isSafeInteger(cap)
        || cap < 1
        || !Number.isSafeInteger(bucketCount)
        || bucketCount < 1
        // Each bucket needs one seaweed slot beside it, plus the pipe and coins: 2*13 + 2 = 28.
        || bucketCount > 13
        // The pipe, the buckets and the seaweed share 28 slots.
        || !Number.isSafeInteger(seaweedBatch)
        || seaweedBatch < 1
        || seaweedBatch + bucketCount > 27
    ) {
        throw Error('invalid entrana glass options');
    }
    return {
        maximum: maximum ?? (targetLevel === undefined ? 10 : undefined),
        targetLevel,
        cap,
        bucketCount,
        members: env.MEMBERS === '1',
        returnPort: env.RETURN_MAINLAND !== '0',
        telegrab: env.TELEGRAB === '1',
        lawReserve: envReserveCounts(env)?.lawrune ?? 0,
        waitRespawn: env.SEAWEED_WAIT === '1',
        relogRespawn: env.SEAWEED_RELOG === '1',
        seaweedBatch,
        keepOrb: env.KEEP_ORB !== undefined ? env.KEEP_ORB === '1' : (targetLevel !== undefined && targetLevel >= 46),
        keepMoltenGlass: env.KEEP_MOLTEN_GLASS !== undefined ? keptGlass(env.KEEP_MOLTEN_GLASS) : (targetLevel !== undefined && targetLevel >= 46),
    };
}

/** Exact number of blows of the current Entrana glass product needed to cover `remXp` (using blowXp, not smelt+blow totalXp). */
export function entranaRemainingBlowCount(remXp: number, level: number): number {
    if (remXp <= 0) return 0;
    return Math.ceil(remXp / entranaGlassProduct(level).blowXp);
}

/**
 * Uncapped seaweed/sand/glass units needed to finish the Entrana goal, reserving +1 unblown Molten glass (1775) when
 * `keepMoltenGlass` is enabled so smelting `k` and blowing `k - 1` reaches `targetLevel` with 1 molten glass left.
 */
export function entranaTotalNeededUnits(o: {
    remXp?: number;
    level: number;
    maxRemaining?: number;
    keepMoltenGlass: number | boolean;
    heldMoltenGlass: number;
}): number {
    const extraGlass = Math.max(0, Number(o.keepMoltenGlass) - o.heldMoltenGlass);
    if (o.remXp !== undefined) {
        if (o.remXp <= 0) return extraGlass;
        const prod = entranaGlassProduct(o.level);
        const need = extraGlass > 0
            ? Math.ceil((o.remXp + extraGlass * prod.blowXp) / prod.totalXp)
            : Math.ceil(o.remXp / prod.totalXp);
        return o.maxRemaining !== undefined ? Math.max(0, Math.min(o.maxRemaining + extraGlass, need)) : need;
    }
    const maxNeed = Math.max(0, o.maxRemaining ?? 0);
    return maxNeed > 0 ? maxNeed + extraGlass : extraGlass;
}

/** Capped batch size for the next Entrana glass cycle (at most `bucketCount`). */
export function entranaBatchTarget(o: {
    remXp?: number;
    level: number;
    maxRemaining?: number;
    bucketCount: number;
    keepMoltenGlass: number | boolean;
    heldMoltenGlass: number;
}): number {
    return Math.max(0, Math.min(o.bucketCount, entranaTotalNeededUnits(o)));
}

/** The glass product with the most XP at `level`. `orb` asks for the unpowered orb, which gives 62.5 XP less than the lens. */
export function entranaGlassProduct(level: number, orb = false) {
    if (level >= 49 && !orb) return { id: LANTERN_LENS, menu: glassMenu('bullseye_lantern_lens'), blowXp: 1375, totalXp: 1875, level: 49 };
    if (level >= 46) return { id: UNPOWERED_ORB, menu: glassMenu('stafforb'), blowXp: 1312.5, totalXp: 1812.5, level: 46 };
    if (level >= 33) return { id: 229, menu: glassMenu('vial_empty'), blowXp: 875, totalXp: 1375, level: 33 };
    return { id: 1919, menu: glassMenu('beer_glass'), blowXp: 437.5, totalXp: 937.5, level: 1 };
}

/** The XP that the last glass lacks when it has to be an orb. */
export const entranaOrbXp = (level: number, needsOrb: boolean): number =>
    needsOrb ? entranaGlassProduct(level).blowXp - entranaGlassProduct(level, true).blowXp : 0;

/** The next product and its count. An orb that has to stay is the last glass of the run: each glass before it gives more XP.
 *  `left` is the XP to the target. When the glasses before the orb reach the target, the run ends there, so the orb comes one earlier. */
export function entranaBlowPlan(o: { level: number; held: number; remaining: number; needsOrb: boolean; left?: number }) {
    const remaining = Math.max(1, o.remaining), best = entranaGlassProduct(o.level);
    if (!o.needsOrb || entranaOrbXp(o.level, true) === 0) return { product: best, want: Math.min(o.held, remaining) };
    const before = remaining - 1, reaches = o.left !== undefined && before * best.blowXp >= o.left;
    const want = Math.min(o.held, reaches ? before - 1 : before);
    return want > 0 ? { product: best, want } : { product: entranaGlassProduct(o.level, true), want: 1 };
}

/** Glass products in inventory eligible to drop, keeping one Unpowered orb (567) when `keepOneOrb` is set. */
export function entranaProductsToDrop<T extends { id: number; slot: number }>(
    items: readonly T[],
    keepOneOrb: boolean,
): T[] {
    let keptOrb = false;
    return items.filter(i => {
        if (!ENTRANA_GLASS_PRODUCT_IDS.has(i.id)) return false;
        if (keepOneOrb && i.id === UNPOWERED_ORB && !keptOrb) {
            keptOrb = true;
            return false;
        }
        return true;
    });
}

/** True when the player is unobstructed and close enough to pipeline a direct OpLocU approach without settling first. */
export function entranaCanApproachLocDirect(
    kind: 'range' | 'house-range' | 'sandpit' | 'furnace',
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
): boolean {
    if (!p || p.level !== 0) return false;
    if (kind === 'range') {
        return p.worldX >= 2819 && p.worldX <= 2822 && p.worldZ >= 3351 && p.worldZ <= 3354;
    }
    if (kind === 'house-range') {
        return p.worldX >= 2850 && p.worldX <= 2858 && p.worldZ >= 3335 && p.worldZ <= 3341;
    }
    if (kind === 'sandpit') {
        return p.worldX >= 2812 && p.worldX <= 2822 && p.worldZ >= 3336 && p.worldZ <= 3345;
    }
    // Open south entrance of the Entrana furnace room (m44_52: walls at x=2829 and z=3353).
    return p.worldX >= 2830 && p.worldX <= 2834 && p.worldZ >= 3344 && p.worldZ <= 3352;
}

export function atGlassStop(
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
    to: { x: number; z: number; level?: number },
    tol: number,
): boolean {
    return !!p && p.level === (to.level ?? 0) && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol;
}

export type EntranaWalkBlowDecision = 'arm' | 'drop' | 'wait';

/**
 * Decides the glassblowing/dropping action for one tick during an Entrana transit walk (`glass.rs2:87-114`
 * `weakqueue(crafting_glass)` runs concurrently with full running movement; `MoveClickHandler` clears `weakqueue`
 * via `clearPendingAction()` while leaving `walkqueue` intact, so we re-arm right after each `MoveClick`).
 */
export function entranaWalkBlowAction(state: {
    delayed: boolean;
    moltenGlass: number;
    targetReached: boolean;
    droppableCount: number;
    afterMove: boolean;
    banner: 'none' | 'restart' | 'click' | 'stale' | 'other';
    nowTick: number;
    armedAtTick: number;
    lastProgressTick: number;
}): EntranaWalkBlowDecision {
    if (state.delayed) return 'wait';
    if (state.moltenGlass > 0 && !state.targetReached) {
        if (state.afterMove || state.armedAtTick < 0 || state.banner === 'restart') return 'arm';
        if (state.nowTick - Math.max(state.armedAtTick, state.lastProgressTick) >= 5) return 'arm';
        return 'wait';
    }
    return state.droppableCount > 0 ? 'drop' : 'wait';
}

export async function runEntranaGlass(
    s: Session,
    o: EntranaGlassOptions,
    stop: () => boolean = () => false,
    // A lockstep bench runs the world through its save port, so the clock follows SIM_LOCKSTEP. A test gives its own.
    deps: { clock?: (tick: () => number) => OfflineClock | null } = {},
) {
    if (!o.members) throw Error('entrana glass refused: MEMBERS=1 required');
    // SEAWEED_RELOG replaces `s`, whose ticks count from 0 again: chainTick counts on.
    const root = s;
    const start = chainTick(root);
    const elapsed = () => chainTick(root) - start;
    const deadline = () => s.tick() + o.cap - elapsed();
    let relogs = 0;
    const first = s.sdk.getState()?.player;
    const initialHp = s.sdk.getSkill('Hitpoints')?.level ?? 10;
    const minSafeHp = Math.max(5, Math.ceil(initialHp / 2));
    const initialXp = s.sdk.getSkillXp('Crafting') ?? 0;
    const ac = new AbortController();
    const parent = executionContext.getStore();
    let life = watchProductionLife(s, stop, { allowDamage: true });
    const check = () => {
        const why = life.reason();
        if (why) throw Error('entrana glass ' + why);
        const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
        if (hp < minSafeHp) throw Error(`entrana glass hp ${hp} below safe floor ${minSafeHp}`);
        if (elapsed() >= o.cap) throw Error('entrana glass CAP reached');
        ac.signal.throwIfAborted();
    };
    const guard = () => {
        try {
            check();
        } catch (e) {
            ac.abort(e);
        }
    };
    let off = s.onTick(guard);
    const cancel = () => ac.abort(parent?.signal.reason);
    parent?.signal.addEventListener('abort', cancel, { once: true });
    if (parent?.signal.aborted) cancel();
    const over = () => ac.signal.aborted;
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const craftingXp = () => s.sdk.getSkillXp('Crafting') ?? 0;
    const craftingLvl = () => s.sdk.getSkill('Crafting')?.baseLevel ?? s.sdk.getSkill('Crafting')?.level ?? 1;
    let cachedWalker: ReturnType<typeof sessionWalker> | undefined;
    const walker = () => (cachedWalker ??= sessionWalker(s));
    const wait = async (test: () => boolean, timeoutTicks = 12) => {
        check();
        return waitUntil(s, () => over() || test(), { timeoutTicks: Math.min(timeoutTicks, Math.max(1, o.cap - elapsed())), signal: ac.signal });
    };
    const walkLocal = async (
        to: { x: number; z: number; level?: number },
        tol = 1,
        stopEarly?: () => boolean,
    ) => {
        check();
        if (atGlassStop(s.sdk.getState()?.player, to, tol) || stopEarly?.()) return;
        const r = await walkPath(await walker(), [{ x: to.x, z: to.z, tol }], {
            maxTicks: Math.min(200, Math.max(10, o.cap - elapsed())),
            stop: () => over() || Boolean(stopEarly?.()),
        });
        check();
        if (stopEarly?.()) return;
        const after = s.sdk.getState()?.player;
        if (!r.ok || !atGlassStop(after, to, Math.max(tol, 2))) {
            throw Error('entrana glass local walk failed ' + JSON.stringify({ to, r }));
        }
    };
    const walkFar = async (to: { x: number; z: number; level?: number }, tol = 2) => {
        check();
        const goal = { x: to.x, z: to.z, level: to.level ?? 0 };
        const r = await goTo(s, await getWorld(), goal, accountOf(s), { signal: ac.signal });
        check();
        if (!r.ok && !atGlassStop(s.sdk.getState()?.player, goal, tol + 1)) {
            throw Error('entrana glass goTo failed ' + JSON.stringify({ goal, r }));
        }
        await walkLocal(goal, tol);
    };
    const closeModals = async (keepDialog = false) => {
        check();
        if (s.sdk.getState()?.bank?.isOpen || s.sdk.getState()?.interface?.isOpen || s.sdk.getState()?.shop?.isOpen) {
            await s.sdk.sendCloseModal();
            await wait(() => !s.sdk.getState()?.bank?.isOpen && !s.sdk.getState()?.interface?.isOpen && !s.sdk.getState()?.shop?.isOpen, 8);
        }
        if (!keepDialog && s.sdk.getDialog()?.isOpen) {
            await dismissDialogs(s, over);
        }
    };
    const newClock = deps.clock ?? ((tick: () => number) => offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick }));
    /**
     * Logs out at the shore for `ticks` world ticks and goes on with the new session: every closure here reads `s`, and the
     * watches move to it. False when the server refused the logout: the old session goes on. A login that failed ends the run.
     */
    const relogFor = async (clock: OfflineClock, ticks: number): Promise<boolean> => {
        const old = s, bank = old.bankView?.() ?? null;
        off();
        let next: Session;
        try {
            next = await relogSession(old, {
                beforeLogin: async () => {
                    await clock.wait(Math.max(0, ticks - clock.elapsed()));
                    if (stop()) throw Error('entrana glass stop requested logged out');
                },
            });
        } catch (error) {
            // A row lends its session, and the relog marks the lender's (plan-row-live.ts lendRelog).
            if (isRelogEnded(borrowedFrom(old) ?? old)) throw error;
            console.log('GLASS_ENTRANA_RELOG refused ' + String(error).slice(0, 160));
            off = s.onTick(guard);
            return false;
        }
        s = next;
        relogs++;
        cachedWalker = undefined;
        // The bank stays as it is while the account is logged out: without this view the next step opens the bank to read it.
        const view = s.bankView;
        if (bank) s.bankView = () => view?.() ?? bank;
        life = watchProductionLife(s, stop, { allowDamage: true });
        off = s.onTick(guard);
        return true;
    };
    const targetReached = () => o.targetLevel !== undefined && craftingLvl() >= o.targetLevel;
    const keepMoltenGlass = Number(o.keepMoltenGlass ?? 0);
    const needReserveGlass = () => held(1775) < keepMoltenGlass;
    let made = 0;
    let smelted = 0;
    let filled = 0;
    let cooked = 0;
    let gatheredSeaweed = 0;
    let telegrabbed = 0;
    let cycles = 0;
    let failure = '';
    const blowsDone = () => targetReached() || (o.maximum !== undefined && made >= o.maximum);
    /** Slots for seaweed and soda ash. The glass products are dropped on the way to the shore. */
    const seaweedRoom = () => 28 - inv().filter(i => i.id !== 401 && i.id !== 1781 && !ENTRANA_GLASS_PRODUCT_IDS.has(i.id)).length;
    const cookAt = o.relogRespawn
        ? { kind: 'house-range' as const, stand: ENTRANA_HOUSE_RANGE_STAND, loc: ENTRANA_HOUSE_RANGE_LOC }
        : { kind: 'range' as const, stand: ENTRANA_RANGE_STAND, loc: ENTRANA_RANGE_LOC };
    const nearEast = () => {
        const p = s.sdk.getState()?.player;
        const [east, west] = [ENTRANA_SEAWEED_TOUR[0]!, ENTRANA_SEAWEED_TOUR[7]!].map(t => (p ? Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) : 0));
        return west! > 8 || east! <= west!;
    };
    /** Where a visit to the shore starts. The west end is 4 tiles farther from the furnace and from both ranges. */
    const shoreEnd = () => ENTRANA_SEAWEED_TOUR[o.relogRespawn && nearEast() ? 0 : 7]!;
    const needsOrb = () => o.keepOrb === true && held(UNPOWERED_ORB) < 1;
    const xpLeft = () => (o.targetLevel === undefined ? undefined : xpForLevel(o.targetLevel) - craftingXp());
    const remainingXp = (target: number) => {
        const left = xpForLevel(target) - craftingXp();
        return left <= 0 ? 0 : left + entranaOrbXp(craftingLvl(), needsOrb());
    };
    const remainingTargetCount = () => {
        if (o.targetLevel !== undefined) {
            const remXp = remainingXp(o.targetLevel);
            if (remXp <= 0) return 0;
            const prod = entranaGlassProduct(craftingLvl());
            const est = Math.ceil(remXp / prod.totalXp);
            return o.maximum !== undefined ? Math.min(o.maximum - made, est) : est;
        }
        return o.maximum !== undefined ? Math.max(0, o.maximum - made) : 0;
    };
    const remainingBlowCount = () => {
        if (o.targetLevel !== undefined) {
            const est = entranaRemainingBlowCount(remainingXp(o.targetLevel), craftingLvl());
            return o.maximum !== undefined ? Math.min(Math.max(0, o.maximum - made), est) : est;
        }
        return o.maximum !== undefined ? Math.max(0, o.maximum - made) : 0;
    };
    const totalNeededUnits = () => entranaTotalNeededUnits({
        remXp: o.targetLevel !== undefined ? remainingXp(o.targetLevel) : undefined,
        level: craftingLvl(),
        maxRemaining: o.maximum !== undefined ? Math.max(0, o.maximum - made) : undefined,
        keepMoltenGlass,
        heldMoltenGlass: held(1775),
    });
    const dropProducts = async () => {
        while (!over()) {
            const moreCycles = !blowsDone() || needReserveGlass();
            const products = entranaProductsToDrop(inv(), blowsDone() && o.keepOrb);
            if (!products.length) return;
            if (hasDirectChannel(s)) {
                const cap = moreCycles && products.length <= USER_EVENT_CAP - 1 ? USER_EVENT_CAP - 1 : USER_EVENT_CAP;
                const batch = products.slice(0, cap);
                await reserveUserEvents(s, batch.length);
                const sentTick = s.tick();
                await Promise.all(batch.map(item => s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }).catch(() => undefined)));
                if (moreCycles && products.length <= cap) return;
                await wait(() => s.tick() > sentTick, 2);
            } else {
                const firstProd = products[0]!;
                await s.bot.dropItem(firstProd, 1);
            }
        }
    };
    const walkWithPendingDrops = async (
        to: { x: number; z: number; level?: number },
        tol: number,
        stopEarly?: () => boolean,
    ) => {
        const keepOneOrb = o.keepOrb && blowsDone();
        if (!hasDirectChannel(s) || !entranaProductsToDrop(inv(), keepOneOrb).length) {
            await walkLocal(to, tol, stopEarly);
            return;
        }
        let lastDropTick = -1;
        const dropTick = () => {
            if (over()) return;
            const now = s.tick();
            if (now === lastDropTick) return;
            const prods = entranaProductsToDrop(inv(), keepOneOrb);
            if (!prods.length) return;
            lastDropTick = now;
            // Keep 1 slot free in the 5-event/tick budget so walkPath's MoveClick never collides.
            const batch = prods.slice(0, USER_EVENT_CAP - 1);
            noteUserEvent(s, batch.length);
            for (const item of batch) {
                void s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }).catch(() => undefined);
            }
        };
        dropTick();
        const offDrop = s.onTick(dropTick);
        try {
            await walkLocal(to, tol, stopEarly);
        } finally {
            offDrop();
        }
        if (entranaProductsToDrop(inv(), keepOneOrb).length) await dropProducts();
    };
    const fastLevelUp = () => hasDirectChannel(s) && canWriteHeldUse(s.client) && canSendCountNow(s.client);
    const levelUpStep = (restartedPage: unknown) =>
        glassLevelUpStep(s.sdk.getDialog(), isLevelUpDialog(s.sdk.getState()), fastLevelUp(), restartedPage);
    const walkWhileBlowingAndDropping = async (
        to: { x: number; z: number; level?: number },
        tol: number,
        stopEarly: (() => boolean) | undefined,
        keepOneOrb: boolean,
    ) => {
        check();
        if (atGlassStop(s.sdk.getState()?.player, to, tol) || stopEarly?.()) return;
        let prevGlass = held(1775);
        let lastActionTick = -1;
        let walkedTick = -1;
        let armedAtTick = -1;
        let lastProgressTick = s.tick();
        let restartedPage: unknown;
        const syncMade = () => {
            const cur = held(1775);
            if (cur < prevGlass) {
                made += prevGlass - cur;
                prevGlass = cur;
                lastProgressTick = s.tick();
            }
        };
        const doneTarget = () => targetReached() || (o.maximum !== undefined && made >= o.maximum);
        const stepBlowOrDrop = (afterMove: boolean) => {
            syncMade();
            if (over()) return;
            const now = s.tick();
            if (now === lastActionTick) return;
            const st = s.sdk.getState();
            if (isServiceWindowOpen(st)) return;
            const banner = afterMove ? 'none' : levelUpStep(restartedPage);
            const prods = entranaProductsToDrop(inv(), keepOneOrb);
            const action = entranaWalkBlowAction({
                delayed: st?.player?.delayed === true,
                moltenGlass: held(1775),
                targetReached: doneTarget(),
                droppableCount: prods.length,
                afterMove,
                banner,
                nowTick: now,
                armedAtTick,
                lastProgressTick,
            });
            if (action === 'arm') {
                const pipe = inv().find(i => i.id === 1785);
                const glass = inv().find(i => i.id === 1775);
                if (!pipe || !glass) return;
                const plan = entranaBlowPlan({ level: craftingLvl(), held: held(1775), remaining: remainingBlowCount(), needsOrb: needsOrb(), left: xpLeft() });
                const opt = menuBatchOption(plan.product.menu, plan.want, held(1775), true);
                lastActionTick = now;
                armedAtTick = now;
                restartedPage = banner === 'restart' ? s.sdk.getDialog()?.pageId : undefined;
                noteUserEvent(s, 2 + (opt.makeX ? 1 : 0));
                writeHeldUse(s.client, { obj: glass.id, slot: glass.slot, useObj: pipe.id, useSlot: pipe.slot });
                const clickP = s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
                if (opt.makeX) {
                    void clickP.then(() => sendCountNow(s.client, opt.count)).catch(() => undefined);
                } else {
                    void clickP.catch(() => undefined);
                }
            } else if (action === 'drop') {
                // Keep headroom in the 5-event/tick budget so MoveClick/Run never collide.
                const cap = afterMove ? USER_EVENT_CAP - 2 : USER_EVENT_CAP - 1;
                const batch = prods.slice(0, Math.max(1, cap));
                lastActionTick = now;
                noteUserEvent(s, batch.length);
                for (const item of batch) {
                    void s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }).catch(() => undefined);
                }
            }
        };
        const baseDeps = await walker();
        const blowDeps = {
            ...baseDeps,
            walk: (x: number, z: number) => {
                walkedTick = s.tick();
                const p = baseDeps.walk(x, z);
                void Promise.resolve(p).then(() => stepBlowOrDrop(true)).catch(() => undefined);
                return p;
            },
        };
        const offBlow = s.onTick(() => {
            syncMade();
            const t = s.tick();
            queueMicrotask(() => {
                if (s.tick() === t && walkedTick !== t) stepBlowOrDrop(false);
            });
        });
        try {
            const r = await walkPath(blowDeps, [{ x: to.x, z: to.z, tol }], {
                maxTicks: Math.min(200, Math.max(10, o.cap - elapsed())),
                stop: () => over() || Boolean(stopEarly?.()),
            });
            check();
            if (!stopEarly?.()) {
                const after = s.sdk.getState()?.player;
                if (!r.ok || !atGlassStop(after, to, Math.max(tol, 2))) {
                    throw Error('entrana glass local walk failed ' + JSON.stringify({ to, r }));
                }
            }
        } finally {
            offBlow();
            syncMade();
            clearCountFlag(s.client);
        }
    };
    const blowHeld = async () => {
        let idle = 0;
        let restartedPage: unknown;
        while (held(1775) > 0 && !over() && !targetReached() && (o.maximum === undefined || made < o.maximum)) {
            const banner = levelUpStep(restartedPage);
            // A closeModal on a stale banner would clear the weak queue of the batch that the restart started.
            await closeModals(banner === 'restart' || banner === 'stale');
            const bannerPage = banner === 'restart' ? s.sdk.getDialog()?.pageId : undefined;
            const pipe = inv().find(i => i.id === 1785);
            const glass = inv().find(i => i.id === 1775);
            if (!pipe || !glass) throw Error('entrana glass pipe/molten missing during blow');
            const plan = entranaBlowPlan({ level: craftingLvl(), held: held(1775), remaining: remainingBlowCount(), needsOrb: needsOrb(), left: xpLeft() });
            const opt = menuBatchOption(plan.product.menu, plan.want, held(1775), true);
            const xpBefore = craftingXp();
            const glassBefore = held(1775);
            let startedFast = false;
            try {
                if (hasDirectChannel(s) && canWriteHeldUse(s.client) && (!opt.makeX || canSendCountNow(s.client))) {
                    await reserveUserEvents(s, 2 + (opt.makeX ? 1 : 0));
                    writeHeldUse(s.client, { obj: glass.id, slot: glass.slot, useObj: pipe.id, useSlot: pipe.slot });
                    await s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
                    if (opt.makeX) sendCountNow(s.client, opt.count);
                    if (bannerPage !== undefined) restartedPage = bannerPage;
                    startedFast = await wait(
                        () => held(1775) < glassBefore || craftingXp() > xpBefore || (levelUpStep(restartedPage) !== 'stale' && !!s.sdk.getDialog()?.isOpen),
                        4,
                    );
                    if (!startedFast && opt.makeX) clearCountFlag(s.client);
                }
                if (!startedFast && !over()) {
                    await closeModals();
                    const freshPipe = inv().find(i => i.id === 1785);
                    const freshGlass = inv().find(i => i.id === 1775);
                    if (!freshPipe || !freshGlass) continue;
                    await s.sdk.sendUseItemOnItem(freshPipe.slot, freshGlass.slot);
                    await wait(() => !!s.sdk.getState()?.interface?.isOpen || !!s.sdk.getDialog()?.isOpen, 6);
                    await s.sdk.sendClickComponent(componentId(opt.component));
                    if (opt.makeX) {
                        await wait(() => !!s.sdk.getDialog()?.isOpen, 6);
                        await s.sdk.sendCountDialog(opt.count);
                    }
                }
                let lastChange = s.tick();
                let prevGlass = held(1775);
                if (prevGlass < glassBefore) idle = 0;
                while (held(1775) > 0 && !over() && !targetReached() && (o.maximum === undefined || made < o.maximum)) {
                    const step = levelUpStep(restartedPage);
                    if (step === 'restart') break;
                    if (step === 'click') {
                        const d = s.sdk.getDialog()!;
                        await s.sdk.sendClickDialog(d.options[0]!.index);
                        await wait(() => !s.sdk.getDialog()?.isOpen, 3);
                        break;
                    }
                    const curGlass = held(1775);
                    if (curGlass < prevGlass) {
                        prevGlass = curGlass;
                        lastChange = s.tick();
                        idle = 0;
                        continue;
                    }
                    if (s.tick() - lastChange >= 6) {
                        idle++;
                        break;
                    }
                    await waitTicks(s, 1);
                }
            } finally {
                const delta = Math.max(0, glassBefore - held(1775));
                if (delta > 0) {
                    made += delta;
                    idle = 0;
                }
            }
            if (idle >= 3) throw Error('entrana glass blowing stalled');
        }
        const moreCycles = !targetReached() && (o.maximum === undefined || made < o.maximum);
        if (!moreCycles || !hasDirectChannel(s)) await dropProducts();
    };
    try {
        if (entranaGlassNeedsNoTrip({ targetReached: targetReached(), maximum: o.maximum, keep: keepMoltenGlass, held: held(1775) })) {
            off();
            parent?.signal.removeEventListener('abort', cancel);
            return { ok: true, made: 0, smelted: 0, filled: 0, cooked: 0, gatheredSeaweed: 0, cycles: 0, xpGain: 0, xpPerTick: 0, ticks: 0, failure: '-' };
        }
        const curPos = s.sdk.getState()?.player;
        if (curPos && curPos.level === 1 && Math.abs(curPos.worldX - 2834) <= 10 && Math.abs(curPos.worldZ - 3331) <= 10) {
            if (!(await disembark(s, { stop: over, deadline: deadline(), before: check })).ok) throw Error('entrana glass disembark failed');
        }
        const pAfter = s.sdk.getState()?.player;
        if (!pAfter || !onEntrana({ x: pAfter.worldX, z: pAfter.worldZ, level: pAfter.level })) {
            const needBank =
                s.sdk.getEquipment().length > 0
                || inv().some(i => !ENTRANA_KEEP_IDS.has(i.id))
                || (held(1925) + held(1783) < o.bucketCount);
            if (needBank) {
                const bank = entranaStartBank({ x: pAfter?.worldX ?? 3046, z: pAfter?.worldZ ?? 3236, level: pAfter?.level ?? 0 });
                await walkFar(bank, 2);
                // Unequip worn gear before opening the bank when pack slots allow, saving a close+reopen cycle.
                const wornPre = [...s.sdk.getEquipment()];
                if (wornPre.length > 0 && inv().length + wornPre.length <= 28 && !s.sdk.isBankOpen()) {
                    for (const eq of wornPre) {
                        check();
                        await s.bot.unequipItem(eq.name);
                        await wait(() => !s.sdk.getEquipment().some(e => e.id === eq.id), 6);
                    }
                }
                if (hasDirectChannel(s)) {
                    if (!(await ensureFreshBankOpen(s, { waitObservation: true, stop: over, timeoutTicks: 10 })).ok) {
                        throw Error('entrana glass mainland bank unavailable');
                    }
                } else {
                    if (!(await s.bot.openBank()).success) throw Error('entrana glass mainland bank unavailable');
                    await wait(() => s.sdk.isBankOpen(), 10);
                }
                if (s.sdk.getEquipment().length > 0) {
                    await closeModals();
                    for (const eq of [...s.sdk.getEquipment()]) {
                        check();
                        await s.bot.unequipItem(eq.name);
                        await wait(() => !s.sdk.getEquipment().some(e => e.id === eq.id), 6);
                    }
                    if (!(await s.bot.openBank()).success) throw Error('entrana glass kit bank reopen failed');
                    await wait(() => s.sdk.isBankOpen(), 10);
                }
                await depositPack(s, i => [1925, 1783, 1785, 401, 1781, 1775, LAW_RUNE, AIR_RUNE].includes(i.id));
                const bankItems = s.sdk.getBankItems();
                const withdrawList: { id: number; amount: number; name?: string }[] = [];
                if (o.telegrab) {
                    const magic = s.sdk.getSkill('Magic')?.baseLevel ?? s.sdk.getSkill('Magic')?.level ?? 1;
                    const lawRow = bankItems.find(i => i.id === LAW_RUNE && i.count > 0);
                    const airRow = bankItems.find(i => i.id === AIR_RUNE && i.count > 0);
                    const casts = Math.min(
                        entranaTelegrabRunes(remainingTargetCount(), o.bucketCount, magic, held(LAW_RUNE) + (lawRow?.count ?? 0), o.lawReserve),
                        held(AIR_RUNE) + (airRow?.count ?? 0),
                    );
                    // Far banks (e.g. Catherby) may spend one Falador/Lumbridge teleport (1 Law + 3 Air) en route to Port Sarim.
                    const farFromDock = Math.max(Math.abs(bank.x - ENTRANA_PORT_DOCK.x), Math.abs(bank.z - ENTRANA_PORT_DOCK.z)) > 80;
                    const wantLaw = farFromDock ? casts + 1 : casts;
                    const wantAir = farFromDock ? casts + 3 : casts;
                    if (lawRow && wantLaw > held(LAW_RUNE)) withdrawList.push({ id: LAW_RUNE, amount: Math.min(lawRow.count, wantLaw - held(LAW_RUNE)), name: lawRow.name });
                    if (airRow && wantAir > held(AIR_RUNE)) withdrawList.push({ id: AIR_RUNE, amount: Math.min(airRow.count, wantAir - held(AIR_RUNE)), name: airRow.name });
                }
                let bucketsHave = held(1925) + held(1783);
                if (held(1785) < 1) {
                    const pipeRow = bankItems.find(i => i.id === 1785 && i.count > 0);
                    if (pipeRow) withdrawList.push({ id: 1785, amount: 1, name: pipeRow.name });
                }
                for (const id of [1783, 1925]) {
                    if (bucketsHave >= o.bucketCount) break;
                    const row = bankItems.find(i => i.id === id && i.count > 0);
                    if (row) {
                        const take = Math.min(row.count, o.bucketCount - bucketsHave);
                        if (take > 0) {
                            withdrawList.push({ id, amount: take, name: row.name });
                            bucketsHave += take;
                        }
                    }
                }
                if (bucketsHave < o.bucketCount && held(995) < 100) {
                    const coinRow = bankItems.find(i => i.id === 995 && i.count > 0);
                    if (coinRow) {
                        withdrawList.push({ id: 995, amount: Math.min(coinRow.count, 100), name: coinRow.name });
                    }
                }
                if (withdrawList.length) {
                    if (hasDirectChannel(s)) {
                        const w = await withdrawItemsBatchFast(s, withdrawList, { stop: over, timeoutTicks: 8 });
                        if (!w.ok) throw Error('entrana glass bank withdraw failed');
                    } else {
                        for (const req of withdrawList) {
                            await s.bot.withdrawItem(req.name ?? String(req.id), req.amount);
                        }
                    }
                }
                await closeModals();
            }
            let bucketsHave = held(1925) + held(1783);
            if (bucketsHave < o.bucketCount && held(995) >= 10) {
                await walkFar(CATHERBY_ARHEIN, 3);
                if ((await s.bot.openShop(/^arhein$/i)).success) {
                    await wait(() => !!s.sdk.getState()?.shop?.isOpen, 8);
                    const shopBucket = s.sdk.getState()?.shop?.shopItems.find(i => i.id === 1925 && i.count > 0);
                    if (shopBucket) {
                        const wantBuy = Math.min(shopBucket.count, o.bucketCount - bucketsHave);
                        if (wantBuy > 0) {
                            await s.bot.buyFromShop(/^bucket$/i, wantBuy);
                            await wait(() => held(1925) + held(1783) >= bucketsHave + wantBuy, 6);
                        }
                    }
                    await closeModals();
                }
            }
            bucketsHave = held(1925) + held(1783);
            if (bucketsHave < o.bucketCount) {
                const needBuckets = o.bucketCount - bucketsHave;
                await walkFar(PORT_SARIM_BUCKETS[0], 2);
                const why = await gatherItems(s, await getWorld(), [{ id: 1925, count: needBuckets, how: 'spawn' }], async at => {
                    check();
                    if (at.level !== 0 || at.x < 3015 || at.x > 3032 || at.z < 3284 || at.z > 3296) {
                        return { ok: false, reason: 'outside Port Sarim bucket spawns' };
                    }
                    await walkFar(at, 1);
                    return { ok: true };
                });
                if (why || held(1925) + held(1783) < o.bucketCount) {
                    throw Error('entrana glass bucket acquisition incomplete: ' + (why ?? `${held(1925) + held(1783)}/${o.bucketCount}`));
                }
            }
            await walkFar(ENTRANA_PORT_DOCK, 2);
            const sailRes = await sail(s, {
                npc: /^monk of entrana$/i,
                choices: [/^yes, okay/i],
                deck: { x: 2834, z: 3331 },
                attempts: 3,
                converseTicks: 80,
                stop: over,
                deadline: deadline(),
                before: check,
            });
            if (!sailRes.ok) throw Error('entrana glass outward boat ' + sailRes.detail);
            if (!(await disembark(s, { stop: over, deadline: deadline(), before: check })).ok) {
                throw Error('entrana glass outward disembark failed');
            }
        }
        // The island has one pipe. Another player can take it first; it is back after the same time as a seaweed.
        for (let misses = 0; held(1785) < 1 && !over(); misses++) {
            if (misses > 2) throw Error('entrana glassblowingpipe pickup failed');
            const pipe = () => s.sdk.getState()?.groundItems.find(i => i.id === 1785);
            await walkLocal(ENTRANA_PIPE_TILE, 1);
            await wait(() => !!pipe(), 3);
            if (!pipe()) {
                const clock = o.relogRespawn && await relogAllowed(s) ? newClock(() => s.tick()) : null;
                const away = clock !== null && await relogFor(clock, SEAWEED_RESPAWN_TICKS + RESPAWN_MARGIN_TICKS);
                await wait(() => !!pipe(), away ? 3 : 115);
                if (!pipe() && !away) throw Error('entrana glassblowingpipe spawn unobserved');
            }
            const ground = pipe();
            if (ground && (await s.bot.pickupItem(ground)).success) await wait(() => held(1785) >= 1, 10);
        }
        while (!over() && (!blowsDone() || needReserveGlass())) {
            if (held(1775) > 0 && !blowsDone()) {
                await blowHeld();
                if (over() || (blowsDone() && !needReserveGlass())) break;
            }
            const totalNeed = totalNeededUnits();
            const wantBatch = o.relogRespawn
                ? Math.min(entranaCycleSeaweed(totalNeed, o.seaweedBatch), seaweedRoom())
                : Math.min(o.seaweedBatch, totalNeed);
            if (wantBatch <= 0) break;
            const keepOrbOnShore = o.keepOrb && blowsDone();
            if (held(401) + held(1781) < wantBatch) {
                const canTelegrab = () =>
                    o.telegrab
                    && (s.sdk.getSkill('Magic')?.level ?? 1) >= TELEGRAB_MAGIC
                    && held(LAW_RUNE) >= 1
                    && held(AIR_RUNE) >= 1
                    && inv().length < 28;
                const skipTiles = new Set<string>();
                // The live gate reads files, so it is asked before the walk and not at the empty shore.
                let mayRelog = o.relogRespawn ? relogAllowed(s) : Promise.resolve(false);
                let emptyRelogs = 0;
                let lastPick = chainTick(root);
                const picked = () => { lastPick = chainTick(root); emptyRelogs = 0; };
                const end = shoreEnd();
                let fromEast = end === ENTRANA_SEAWEED_TOUR[0];
                const spot = () => {
                    const spots = (s.sdk.getState()?.groundItems ?? []).filter(
                        i =>
                            i.id === 401
                            && entranaSeaweedTake(i as { x: number; z: number; reachable?: boolean }, canTelegrab()) !== 'skip'
                            && !skipTiles.has(`${i.x},${i.z}`)
                            && ENTRANA_SEAWEED_TOUR.some(t => Math.max(Math.abs(i.x - t.x), Math.abs(i.z - t.z)) <= 2),
                    );
                    return o.relogRespawn
                        ? entranaSweepTarget(spots, wantBatch - held(401) - held(1781), fromEast)
                        : spots.sort((a, b) => a.distance - b.distance)[0];
                };
                const shoreReady = () => {
                    if (entranaProductsToDrop(inv(), keepOrbOnShore).length > 0) return false;
                    const p = s.sdk.getState()?.player;
                    if (!atGlassStop(p, end, 6)) return false;
                    const g = spot();
                    return !!g && entranaSeaweedTake(g as { x: number; z: number; reachable?: boolean }, canTelegrab()) === 'pickup';
                };
                await walkWithPendingDrops(end, 3, hasDirectChannel(s) ? shoreReady : undefined);
                while (held(401) + held(1781) < wantBatch && !over()) {
                    let ground = spot();
                    if (!ground) {
                        const finishFinalCycle = wantBatch >= 9 && wantBatch <= o.bucketCount && totalNeed === wantBatch;
                        const clock = o.relogRespawn && await mayRelog ? newClock(() => s.tick()) : null;
                        const respawnIn = lastPick + SEAWEED_RESPAWN_TICKS + RESPAWN_MARGIN_TICKS - chainTick(root);
                        const step = entranaEmptyShore({
                            held: held(401) + held(1781),
                            want: wantBatch,
                            relog: clock !== null,
                            emptyRelogs,
                            respawnIn,
                            waitInGame: o.waitRespawn || finishFinalCycle,
                        });
                        if (step === 'cook') break;
                        if (step === 'relog' && clock) {
                            if (await relogFor(clock, respawnIn)) {
                                emptyRelogs++;
                                skipTiles.clear();
                                mayRelog = relogAllowed(s);
                                lastPick = chainTick(root);
                                fromEast = nearEast();
                                await wait(() => Boolean(spot()), 3);
                            } else mayRelog = Promise.resolve(false);
                            continue;
                        }
                        // Another player can be first at each spawn. The wait must see the next seaweed of those tiles too.
                        if (o.relogRespawn) skipTiles.clear();
                        await wait(() => Boolean(spot()), 115);
                        ground = spot();
                    }
                    if (!ground) throw Error('entrana seaweed ground spawn timeout');
                    const key = `${ground.x},${ground.z}`;
                    const take = entranaSeaweedTake(ground as { x: number; z: number; reachable?: boolean }, canTelegrab());
                    if (take === 'skip') {
                        skipTiles.add(key);
                        continue;
                    }
                    if (take === 'telegrab') {
                        const beforeWeed = held(401);
                        if (hasDirectChannel(s)) await reserveUserEvents(s, 1);
                        await s.sdk.sendSpellOnGroundItem(ground.x, ground.z, 401, componentId('magic:telekinetic_grab')).catch(() => undefined);
                        const timeout = Math.max(8, Math.min(24, Math.ceil((ground.distance ?? 4) / 2) + 6));
                        if (!(await wait(() => held(401) > beforeWeed, timeout)) || held(401) <= beforeWeed) skipTiles.add(key);
                        else {
                            gatheredSeaweed += held(401) - beforeWeed;
                            picked();
                            telegrabbed++;
                            // telegrab.rs2:75-77 runs obj_takeitem(inv) then p_delay(1); let the trailing delay
                            // expire so the next walk/pickup packet is never refused while delayed.
                            if (s.sdk.getState()?.player?.delayed) {
                                await wait(() => !s.sdk.getState()?.player?.delayed, 3);
                            }
                        }
                        continue;
                    }
                    if (take === 'shore') {
                        const stand = ENTRANA_SHORE_STANDS.get(key)!;
                        const p = s.sdk.getState()?.player;
                        if (!p || p.level !== 0 || Math.abs(p.worldX - ground.x) + Math.abs(p.worldZ - ground.z) !== 1) {
                            if (hasDirectChannel(s) && p && p.level === 0 && Math.max(Math.abs(p.worldX - stand.x), Math.abs(p.worldZ - stand.z)) <= 3) {
                                await reserveUserEvents(s, 1);
                                await s.direct({ type: 'walkTo', x: stand.x, z: stand.z, running: true, reason: 'SDK' }).catch(() => undefined);
                                await wait(() => atGlassStop(s.sdk.getState()?.player, stand, 0), 4);
                            }
                            if (!atGlassStop(s.sdk.getState()?.player, stand, 0)) {
                                await walkLocal(stand, 0);
                            }
                        }
                    }
                    const beforeWeed = held(401);
                    if (hasDirectChannel(s)) {
                        await reserveUserEvents(s, 1);
                        await s.direct({ type: 'pickupItem', x: ground.x, z: ground.z, itemId: 401, reason: 'SDK' }).catch(() => undefined);
                        const timeout = Math.max(4, Math.min(18, Math.ceil((ground.distance ?? 2) / 2) + 3));
                        const taken = await wait(() => held(401) > beforeWeed, timeout);
                        if (!taken || held(401) <= beforeWeed) skipTiles.add(key);
                        else {
                            gatheredSeaweed += Math.max(0, held(401) - beforeWeed);
                            picked();
                        }
                    } else {
                        const pickRes = await s.bot.pickupItem(ground);
                        if (!pickRes.success) {
                            skipTiles.add(key);
                            continue;
                        }
                        await wait(() => held(401) > beforeWeed, 8);
                        gatheredSeaweed += Math.max(0, held(401) - beforeWeed);
                        picked();
                    }
                }
            } else if (entranaProductsToDrop(inv(), keepOrbOnShore).length) {
                await dropProducts();
            }
            const activeBatch = Math.min(wantBatch, held(401) + held(1781));
            const stepUseOnLoc = async (
                itemId: number,
                loc: { id: number; x: number; z: number },
                outputId: number,
                stand?: { x: number; z: number },
            ) => {
                const row = inv().find(i => i.id === itemId);
                if (!row) return 0;
                const beforeOut = held(outputId);
                if (hasDirectChannel(s)) {
                    const approaching = !!stand && !atGlassStop(s.sdk.getState()?.player, stand, 1);
                    await reserveUserEvents(s, 1);
                    const sentTick = s.tick();
                    await s.direct({ type: 'useItemOnLoc', itemSlot: row.slot, x: loc.x, z: loc.z, locId: loc.id, reason: 'SDK' }).catch(() => undefined);
                    if (approaching) {
                        await wait(() => held(outputId) > beforeOut, 6);
                    } else {
                        await wait(() => held(outputId) > beforeOut || s.tick() > sentTick, 3);
                    }
                } else {
                    await s.sdk.sendUseItemOnLoc(row.slot, loc.x, loc.z, loc.id);
                    await wait(() => held(outputId) > beforeOut, 6);
                }
                return Math.max(0, held(outputId) - beforeOut);
            };
            if (held(401) > 0 && !over()) {
                const rangeNear = () => s.sdk.getState()?.nearbyLocs.find(l => l.id === cookAt.loc.id && l.x === cookAt.loc.x && l.z === cookAt.loc.z);
                await walkLocal(
                    cookAt.stand,
                    0,
                    hasDirectChannel(s) ? () => entranaCanApproachLocDirect(cookAt.kind, s.sdk.getState()?.player) && Boolean(rangeNear()) : undefined,
                );
                while (held(401) > 0 && !over()) {
                    const weed = inv().find(i => i.id === 401);
                    const range = rangeNear();
                    if (!weed || !range) throw Error('entrana range or seaweed missing');
                    const beforeWeed = held(401);
                    const beforeAsh = held(1781);
                    if (hasDirectChannel(s)) {
                        // OpLocUHandler.ts:68 calls clearPendingAction()->closeModal() synchronously.
                        await reserveUserEvents(s, 1);
                        await s.direct({ type: 'useItemOnLoc', itemSlot: weed.slot, x: range.x, z: range.z, locId: range.id, reason: 'SDK' }).catch(() => undefined);
                    } else {
                        const st = s.sdk.getState();
                        if (st?.bank.isOpen || st?.interface?.isOpen || s.sdk.getDialog()?.isOpen) await closeModals();
                        await s.sdk.sendUseItemOnLoc(weed.slot, range.x, range.z, range.id);
                    }
                    await wait(() => held(401) < beforeWeed, 8);
                    cooked += Math.max(0, held(1781) - beforeAsh);
                }
            }
            // The glass of an earlier load is blown on the way. A batch that the buckets hold takes one load.
            const walkLoad: typeof walkLocal = (to, tol = 1, stopEarly) =>
                held(1775) > 0 && !blowsDone() && fastLevelUp() ? walkWhileBlowingAndDropping(to, tol, stopEarly, false) : walkLocal(to, tol, stopEarly);
            const moreLoads = () => o.seaweedBatch > o.bucketCount && held(1781) > 0 && (!blowsDone() || needReserveGlass()) && !over();
            for (let left = activeBatch, load = 0; load === 0 || (left > 0 && moreLoads()); load++) {
                const sand = load === 0 ? left : Math.min(left, held(1781));
                const smeltedBefore = smelted, madeBefore = made, glassBefore = held(1775);
                if (held(1925) > 0 && held(1783) < sand && !over()) {
                    await walkLoad(
                        ENTRANA_SANDPIT_STAND,
                        0,
                        hasDirectChannel(s)
                            ? () => entranaCanApproachLocDirect('sandpit', s.sdk.getState()?.player)
                                && Boolean(s.sdk.getState()?.nearbyLocs.find(l => l.id === ENTRANA_SANDPIT_LOC.id && l.x === ENTRANA_SANDPIT_LOC.x && l.z === ENTRANA_SANDPIT_LOC.z))
                            : undefined,
                    );
                    while (held(1925) > 0 && held(1783) < sand && !over()) {
                        const pit = s.sdk.getState()?.nearbyLocs.find(l => l.id === ENTRANA_SANDPIT_LOC.id && l.x === ENTRANA_SANDPIT_LOC.x && l.z === ENTRANA_SANDPIT_LOC.z);
                        if (!pit) throw Error('entrana sandpit missing');
                        const delta = await stepUseOnLoc(1925, pit, 1783, ENTRANA_SANDPIT_STAND);
                        if (delta === 0 && !inv().some(i => i.id === 1925)) break;
                        filled += delta;
                    }
                }
                if (held(1783) > 0 && held(1781) > 0 && !over()) {
                    await walkLoad(
                        ENTRANA_FURNACE_STAND,
                        0,
                        hasDirectChannel(s)
                            ? () => entranaCanApproachLocDirect('furnace', s.sdk.getState()?.player)
                                && Boolean(s.sdk.getState()?.nearbyLocs.find(l => l.id === ENTRANA_FURNACE_LOC.id && l.x === ENTRANA_FURNACE_LOC.x && l.z === ENTRANA_FURNACE_LOC.z))
                            : undefined,
                    );
                    while (held(1783) > 0 && held(1781) > 0 && !over()) {
                        const furnace = s.sdk.getState()?.nearbyLocs.find(l => l.id === ENTRANA_FURNACE_LOC.id && l.x === ENTRANA_FURNACE_LOC.x && l.z === ENTRANA_FURNACE_LOC.z);
                        if (!furnace) throw Error('entrana furnace missing');
                        const delta = await stepUseOnLoc(1783, furnace, 1775, ENTRANA_FURNACE_STAND);
                        if (delta === 0 && !inv().some(i => i.id === 1783)) break;
                        smelted += delta;
                    }
                }
                left -= smelted - smeltedBefore;
                // A glass that was blown between the end of a walk and the next use of a loc.
                made += Math.max(0, glassBefore + smelted - smeltedBefore - (made - madeBefore) - held(1775));
                if (smelted === smeltedBefore) break;
            }
            if (held(1775) > 0 && !over()) {
                const needBlows = remainingBlowCount();
                const moreBlowsAfter = !blowsDone() && needBlows > held(1775);
                const moreCyclesAfter = moreBlowsAfter || held(1775) - needBlows < keepMoltenGlass;
                const keepOrbNow = o.keepOrb && !moreBlowsAfter;
                if (fastLevelUp() && moreCyclesAfter) {
                    const end = shoreEnd();
                    const shoreDone = () => {
                        if ((!blowsDone() && held(1775) > 0) || entranaProductsToDrop(inv(), keepOrbNow).length > 0) return false;
                        const p = s.sdk.getState()?.player;
                        if (!atGlassStop(p, end, 6)) return false;
                        return (s.sdk.getState()?.groundItems ?? []).some(
                            i => i.id === 401
                                && entranaSeaweedTake(i as { x: number; z: number; reachable?: boolean }, false) === 'pickup'
                                && ENTRANA_SEAWEED_TOUR.some(t => Math.max(Math.abs(i.x - t.x), Math.abs(i.z - t.z)) <= 2),
                        );
                    };
                    await walkWhileBlowingAndDropping(end, 3, shoreDone, keepOrbNow);
                } else if (fastLevelUp() && o.returnPort) {
                    await walkWhileBlowingAndDropping(ENTRANA_RETURN_DOCK, 2, undefined, o.keepOrb);
                }
                if (held(1775) > 0 && !over() && !blowsDone()) {
                    await blowHeld();
                } else if (!moreCyclesAfter && entranaProductsToDrop(inv(), o.keepOrb).length && !over()) {
                    await dropProducts();
                }
            }
            cycles++;
            if (cycles % 20 === 0 || targetReached() || (o.maximum !== undefined && made >= o.maximum)) {
                const ticks = Math.max(1, elapsed());
                const xpGain = craftingXp() - initialXp;
                console.log(
                    'GLASS_ENTRANA_MILESTONE '
                        + JSON.stringify({ cycles, made, smelted, level: craftingLvl(), xpGain, xpPerTick: +(xpGain / (ticks + relogs * RELOG_PENALTY_TICKS)).toFixed(2), ticks, relogs }),
                );
            }
        }
        if (entranaProductsToDrop(inv(), o.keepOrb).length && !over()) await dropProducts();
        if (o.returnPort && !over()) {
            const pExit = s.sdk.getState()?.player;
            if (pExit && onEntrana({ x: pExit.worldX, z: pExit.worldZ, level: pExit.level })) {
                await walkLocal(ENTRANA_RETURN_DOCK, 2);
                const retSail = await sail(s, {
                    npc: /^monk of entrana$/i,
                    choices: [/^yes, i'm ready/i],
                    deck: { x: 3048, z: 3231 },
                    attempts: 3,
                    converseTicks: 80,
                    stop: over,
                    deadline: deadline(),
                    before: check,
                });
                if (!retSail.ok) throw Error('entrana glass return boat ' + retSail.detail);
                if (!(await disembark(s, { stop: over, deadline: deadline(), before: check })).ok) {
                    throw Error('entrana glass return disembark failed');
                }
            }
        }
        if (o.targetLevel !== undefined && !targetReached()) throw Error('entrana glass target level unreached');
        if (o.targetLevel === undefined && o.maximum === 0 && needReserveGlass()) throw Error('entrana glass kept count unreached');
        if (o.targetLevel === undefined && o.maximum !== undefined && made < o.maximum) throw Error('entrana glass target count unreached');
    } catch (e) {
        failure = String(e);
    } finally {
        off();
        parent?.signal.removeEventListener('abort', cancel);
    }
    const ticks = elapsed();
    // Each open board also counts the penalty of each relog.
    const boardTicks = ticks + relogs * RELOG_PENALTY_TICKS;
    const xpGain = craftingXp() - initialXp;
    const xpPerTick = +(xpGain / Math.max(1, boardTicks)).toFixed(2);
    const ok = !failure && (o.targetLevel !== undefined ? targetReached() : o.maximum === undefined || made >= o.maximum);
    const result = {
        ok,
        made,
        smelted,
        filled,
        cooked,
        gatheredSeaweed,
        telegrabbed,
        cycles,
        level: craftingLvl(),
        xpGain,
        xpPerTick,
        ticks,
        relogs,
        boardTicks,
        failure: failure || '-',
    };
    console.log('GLASS_ENTRANA_RESULT ' + JSON.stringify(result));
    return result;
}

export async function runGlassCli(
    botName: string,
    restArgs: readonly string[],
    rawEnv: Record<string, string | undefined> = process.env,
) {
    const env = mergeSpinEnv(restArgs, rawEnv);
    const supply = env.SUPPLY_MODE === '1';
    const entrana = env.ENTRANA === '1';
    let stopped = false;
    const maximum = Number(env.MAX_MAKE ?? 1);
    const cap = Number(env.CAP ?? 200);
    if (!supply && !entrana && env.MEMBERS !== '1') throw Error('furnace glass requires explicit MEMBERS=1 scope');
    const s = await openBot(botName, { onStop: async () => { stopped = true; } });
    const stop = () => stopped || isStopFilePresent(s.name);
    try {
        const result = entrana
            ? await runEntranaGlass(s, entranaGlassOptions(env), stop)
            : supply
              ? await runBankedGlass(s, glassSupplyOptions(env), stop)
              : await runFurnaceGlass(s, maximum, cap, stop);
        if (supply) console.log('GLASS_SUPPLY_RESULT ' + JSON.stringify(result));
        await finish([s], result.ok, JSON.stringify(result));
    } catch (e) {
        await finish([s], false, String(e));
    }
}

// ---- Unified Crafting CLI Router ----

export async function runCraftingCli(
    method: string,
    botName: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
    deps?: ArtisanExternalDeps,
) {
    if (method === 'bowstrings') return runSpinBowstrings(botName, restArgs, env);
    if (method === 'jewellery') return runJewelleryCli(botName, restArgs, env);
    if (method === 'jewellery-trip') return runJewelleryTripCli(botName, restArgs, env, deps);
    if (method === 'legacy-jewelry') return runLegacyCraftJewelryCli(botName, restArgs, env);
    if (method === 'glass') return runGlassCli(botName, restArgs, env);
    if (method === 'tanning') return runTanningCli(botName, restArgs);
    if (method === 'black-dhide-sets') return runBlackDhideSetsCli(botName, restArgs, env, deps);
    if (method === 'soften-clay') return runSoftenClayCli(botName, restArgs, env);
    if (method === 'progressive') return runProgressiveProductionCli(botName, restArgs, deps);
    return runProductionCli(botName, restArgs, env);
}
