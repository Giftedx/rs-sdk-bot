// Unified smithing worker combining smelt-batch, smelt-bars, smith-batch, and cannonballs.
// Usage: BAR_TYPE: iron | bronze | steel | gold | mithril | silver | adamantite | runite
import { healthFell } from '../../../core/src/hp-floor';
import { existsSync, readFileSync } from 'node:fs';
import { isStopFilePresent } from '../stop';
import { join } from 'node:path';
import { accountOf, finish, getWorld, ledgerIdleByOf, openBot } from '../../../core/src/bot';
import { directLocRouted, pickNearestDirectBankLoc } from '../../../core/src/bank-trip';
import { ensureBankOpen } from '../../../core/src/bank-trip';
import { equipmentObserved } from '../../../core/src/container-observation';
import { depositObserved } from '../../../core/src/deposit';
import { idleByDelta, ledgerPhaseOf, setLedgerPhase } from '../../../core/src/ledger';
import { otherTicks, tickSplit } from '../../../core/src/tick-split';
import { componentId } from '../../../core/src/logout';
import { elementalRuneCost, nativeTeleport, type NativeTeleport } from '../../../core/src/magic-data';
import { questFlags } from '../../../core/src/quest-status';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo, sessionWalker, walkPath, type PathDeps } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';
import { parseConfigs } from '../../../knowledge/src/config';
import { runBankedRotationMining } from '../gather/mining';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import {
    depositItemsBatchFast,
    ensureFreshBankOpen,
    hasDirectChannel,
    tryDirectBankOpen,
    trySingleTickBankTurnaround,
    withdrawItemsBatchFast,
} from './burst';
import { FIRE_STAVES, runItemMagic, runItemMagicBanked, runWalkWeaveSuperheat } from './magic';
import { CONTENT_DIR, packMap, parsePackNameToId, productionBatch, SMITH_ANVIL, SMITH_BANK as CATALOG_SMITH_BANK, smeltEntryRoute, smithStageRoute } from './catalog';
import { SMELT_BAR_TYPES, itemMagicRecipe, smeltingStructByName, smeltRecipe, smithRecipe, type SmeltRecipe, type SmithRecipe } from './recipes';
import { loadItems } from '../../../knowledge/src/runtime-catalog';
import { lastUnitPrice, shopRules, shopUnitPrice, type ShopRule } from '../market/shop-price';
import { actionSessionOwner, finishActionSession, productionStopRequested } from './runtime';
import type { Session } from './types';
import { countById } from '../../../core/src/inventory-count';
import { inZanarisRealm } from '../../../core/src/zanaris';

export { SMELT_BAR_TYPES, smeltRecipe, smithRecipe, type SmeltRecipe, type SmithRecipe };

type Stock = readonly { id: number; count: number }[];
const count = (rows: Stock, id: number) => {
    let n = 0;
    for (let i = 0; i < rows.length; i++) if (rows[i]!.id === id) n += rows[i]!.count;
    return n;
};

// ---- Smelt Batch & Native Smelting (smelt-batch.ts) ----

export type SmeltBonusGear =
    | { kind: 'goldsmith'; xpRate: number }
    | { kind: 'forging'; xpRate: number; maximumRings: number; ringReserve: number; spendWorn?: boolean };

type SmeltTile = { x: number; z: number; level: number };

export type SmeltLocalRoute = {
    bank: SmeltTile;
    stand: SmeltTile;
    furnace: SmeltTile & { id: number };
    access?: 'shilo-furnace';
    maxEntries?: number;
    coinReserve?: number;
};

export type SmeltOrder = {
    bar: string;
    cap: number;
    maximum: number;
    reserve: number;
    mode: 'exact' | 'best-effort';
    stop?: () => boolean;
    bonusGear?: SmeltBonusGear;
    route?: SmeltLocalRoute;
    nearest?: boolean;
    superheat?: boolean;
    xpRate?: number;
    smeltHeldFirst?: boolean;
    depositExtraIds?: readonly number[];
};

const SMELT_MENU_COMPONENTS: Readonly<Record<string, { make1: string; make10: string; makex: string }>> = {
    bronze: { make1: 'smelting:com_15', make10: 'smelting:com_13', makex: 'smelting:com_12' },
    iron: { make1: 'smelting:com_19', make10: 'smelting:com_17', makex: 'smelting:com_16' },
    silver: { make1: 'smelting:com_23', make10: 'smelting:com_21', makex: 'smelting:com_20' },
    steel: { make1: 'smelting:com_27', make10: 'smelting:com_25', makex: 'smelting:com_24' },
    gold: { make1: 'smelting:com_31', make10: 'smelting:com_29', makex: 'smelting:com_28' },
    mithril: { make1: 'smelting:com_35', make10: 'smelting:com_33', makex: 'smelting:com_32' },
    adamantite: { make1: 'smelting:com_39', make10: 'smelting:com_37', makex: 'smelting:com_36' },
    runite: { make1: 'smelting:com_43', make10: 'smelting:com_41', makex: 'smelting:com_40' },
};

// Server smelting.rs2:100-105 resolves oplocu via oc_param(ore, smeltsto), except iron_ore with >=2 coal
// at Smithing >= 30 which resolves to steel_bar.
export function smeltSingleOreMatchesBar(bar: string, coalHeld: number, smithingLevel: number): boolean {
    if (bar === 'iron') return !(coalHeld >= 2 && smithingLevel >= 30);
    return bar === 'bronze' || bar === 'silver' || bar === 'steel' || bar === 'gold' || bar === 'mithril' || bar === 'adamantite' || bar === 'runite';
}

const furnaceCache = new Map<number, { name: string; fremennik: boolean; width: number; length: number }>();

function findPackNameById(file: string, id: number): string | undefined {
    const text = readFileSync(file, 'utf8');
    const prefix = id + '=';
    if (text.startsWith(prefix)) {
        const end = text.indexOf('\n', prefix.length);
        const lineEnd = end < 0 ? text.length : text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        return text.slice(prefix.length, lineEnd);
    }
    const needle = '\n' + prefix;
    const idx = text.indexOf(needle);
    if (idx < 0) return undefined;
    const start = idx + needle.length;
    const end = text.indexOf('\n', start);
    const lineEnd = end < 0 ? text.length : text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    return text.slice(start, lineEnd);
}

export function nativeSmeltFurnace(id: number) {
    const cached = furnaceCache.get(id);
    if (cached) return cached;
    const name = findPackNameById(join(CONTENT_DIR, 'pack/loc.pack'), id);
    if (!name || !['furnace1', 'viking_furnace', 'viking_furnace2'].includes(name)) {
        throw Error('declared furnace lacks the ordinary Native Smelt contract');
    }
    const file = name.startsWith('viking_')
        ? 'scripts/quests/quest_viking/configs/viking.loc'
        : 'scripts/skill_smithing/configs/smelting/smelting.loc';
    const block = parseConfigs(readFileSync(join(CONTENT_DIR, file), 'utf8'), file).find(b => b.name === name);
    if (block?.props.category?.[0] !== 'smithing_furnace' || block.props.op2?.[0] !== 'Smelt') {
        throw Error('ordinary Native furnace metadata changed');
    }
    if (block.props.forceapproach?.[0] !== 'east') {
        throw Error('ordinary Native furnace approach metadata changed');
    }
    const value = {
        name,
        fremennik: name.startsWith('viking_'),
        width: Number(block.props.width?.[0] ?? 1),
        length: Number(block.props.length?.[0] ?? 1),
    };
    furnaceCache.set(id, value);
    return value;
}

const smeltStandsCache = new Map<string, readonly { level: number; x: number; z: number }[]>();

export function nativeSmeltStands(f: SmeltTile & { id: number }) {
    const key = `${f.id}:${f.x}:${f.z}:${f.level}`;
    const cached = smeltStandsCache.get(key);
    if (cached) return cached.map(t => ({ ...t }));
    const type = nativeSmeltFurnace(f.id);
    const map = join(CONTENT_DIR, `maps/m${f.x >> 6}_${f.z >> 6}.jm2`);
    const placement = readFileSync(map, 'utf8').match(new RegExp(`^${f.level} ${f.x & 63} ${f.z & 63}: ${f.id} 10(?: ([0-3]))?\\r?$`, 'm'));
    if (!placement) throw Error('declared ordinary furnace Native placement absent');
    const angle = Number(placement[1] ?? 0);
    const width = angle % 2 ? type.length : type.width;
    const length = angle % 2 ? type.width : type.length;
    const side = (1 + angle) % 4;
    const out = Array.from({ length: side % 2 ? length : width }, (_, i) => ({
        level: f.level,
        x: side === 1 ? f.x + width : side === 3 ? f.x - 1 : f.x + i,
        z: side === 0 ? f.z + length : side === 2 ? f.z - 1 : f.z + i,
    }));
    smeltStandsCache.set(key, out);
    return out.map(t => ({ ...t }));
}

export function validateSmeltRoute(route: SmeltLocalRoute) {
    const point = (p: SmeltTile) =>
        !!p &&
        [p.x, p.z, p.level].every(Number.isSafeInteger) &&
        p.x >= 0 &&
        p.x <= 16383 &&
        p.z >= 0 &&
        p.z <= 16383 &&
        p.level >= 0 &&
        p.level <= 3;
    if (
        !route ||
        !point(route.bank) ||
        !point(route.stand) ||
        !point(route.furnace) ||
        !Number.isSafeInteger(route.furnace.id) ||
        route.bank.level !== route.stand.level ||
        route.stand.level !== route.furnace.level ||
        Math.max(Math.abs(route.bank.x - route.stand.x), Math.abs(route.bank.z - route.stand.z)) > 160 ||
        Math.max(Math.abs(route.furnace.x - route.stand.x), Math.abs(route.furnace.z - route.stand.z)) > 4
    ) {
        throw Error('invalid finite local furnace/bank/stand route');
    }
    const f = route.furnace;
    if (!nativeSmeltStands(f).some(p => p.x === route.stand.x && p.z === route.stand.z)) {
        throw Error('declared stand differs from Native rotated furnace approach');
    }
    const shilo = f.id === 2781 && f.x === 2856 && f.z === 2966 && f.level === 0;
    if (shilo || route.access !== undefined || route.maxEntries !== undefined || route.coinReserve !== undefined) {
        if (
            !shilo ||
            route.access !== 'shilo-furnace' ||
            route.bank.x !== 2852 ||
            route.bank.z !== 2955 ||
            !Number.isSafeInteger(route.maxEntries) ||
            route.maxEntries! < 1 ||
            route.maxEntries! > 100 ||
            !Number.isSafeInteger(route.coinReserve) ||
            route.coinReserve! < 0
        ) {
            throw Error('Shilo furnace requires explicit finite entry and coin reserve policy');
        }
    }
    return route;
}

/** Smelts a load plans for `barsLeft` bars. A furnace iron smelt with no ring of forging refines half the time
 *  (smelting.rs2 randominc(1)), so its load carries twice the bars still to make; a load sized to the bars left sends
 *  the account back to the bank for 3-10 ores at a time. */
export function smeltLoadUnits(halfFails: boolean, barsLeft: number): number {
    return (halfFails ? 2 : 1) * Math.max(0, barsLeft);
}

export function planSmeltLoad(r: SmeltRecipe, bank: Stock, freeSlots: number, maximum: number, reserved: Readonly<Record<number, number>>) {
    return productionBatch(
        r.ingredients.map(i => ({ ...i, available: count(bank, i.id), reserved: reserved[i.id] ?? 0, stackable: false })),
        freeSlots,
        maximum,
        'best-effort',
    );
}

export function smeltEffect(r: SmeltRecipe, before: Stock, after: Stock, xpBefore: number, xpAfter: number): { kind: 'none' | 'made' | 'loss'; made: number } {
    const debits = r.ingredients.map(i => count(before, i.id) - count(after, i.id));
    const made = count(after, r.product) - count(before, r.product);
    if (made === 0 && debits.every(v => v === 0) && xpAfter === xpBefore) return { kind: 'none', made: 0 };
    if (!debits.every((v, n) => v === r.ingredients[n]!.units)) throw Error('smelt ingredient debit mismatch');
    if (made === (r.productUnits ?? 1) && xpAfter > xpBefore) return { kind: 'made', made: 1 };
    if (r.iron && made === 0 && xpAfter === xpBefore) return { kind: 'loss', made: 0 };
    throw Error('smelt output/XP mismatch');
}

const bonusXpCache = new Map<string, number>();

export function smeltBonusRawXp(b: SmeltBonusGear) {
    let base = bonusXpCache.get(b.kind);
    if (base === undefined) {
        const block = smeltingStructByName().get(`smelting_${b.kind === 'goldsmith' ? 'gold' : 'iron'}_bar`);
        base = Number(block?.props.param?.find(i => i.startsWith('productexp,'))?.split(',')[1]);
        if (!Number.isSafeInteger(base) || base <= 0) throw Error('native smelt XP missing');
        bonusXpCache.set(b.kind, base);
    }
    return (b.kind === 'goldsmith' ? Math.floor((base * 5) / 2) : base) * b.xpRate;
}

export function validateSmeltOrder(o: SmeltOrder) {
    if (![o.cap, o.maximum, o.reserve].every(Number.isSafeInteger) || o.cap < 1 || o.maximum < 1 || o.reserve < 0 || !['exact', 'best-effort'].includes(o.mode)) {
        throw Error('invalid finite smelt order');
    }
    if (o.route) validateSmeltRoute(o.route);
    if ((o.nearest !== undefined && typeof o.nearest !== 'boolean') || (o.nearest && o.route)) {
        throw Error('nearest and explicit smelt routes are mutually exclusive');
    }
    if (o.bar === 'cannonballs' && (!Number.isSafeInteger(o.xpRate) || o.xpRate! < 1 || o.xpRate! > 1000 || o.maximum > 100000 || o.cap > 10000)) {
        throw Error('cannonballs require finite operations and explicit XP rate');
    }
    const b = o.bonusGear;
    if (b) {
        if (!Number.isSafeInteger(b.xpRate) || b.xpRate < 1 || b.xpRate > 1000 || !((b.kind === 'goldsmith' && o.bar === 'gold') || (b.kind === 'forging' && o.bar === 'iron'))) {
            throw Error('invalid native smelt bonus policy');
        }
        if (b.kind === 'forging' && (![b.maximumRings, b.ringReserve].every(Number.isSafeInteger) || b.maximumRings < 1 || b.maximumRings > 100 || b.ringReserve < 0)) {
            throw Error('invalid finite forging ring budget');
        }
        smeltBonusRawXp(b);
    }
    if (o.smeltHeldFirst !== undefined && typeof o.smeltHeldFirst !== 'boolean') {
        throw Error('invalid finite smelt order');
    }
    const r = smeltRecipe(o.bar);
    if (o.depositExtraIds !== undefined) {
        const forbidden = new Set<number>([995, ...(r.tools ?? []), ...(b ? [b.kind === 'goldsmith' ? 776 : 2568] : [])]);
        if (!Array.isArray(o.depositExtraIds) || o.depositExtraIds.some(id => !Number.isSafeInteger(id) || id < 0 || forbidden.has(id))) {
            throw Error('invalid finite smelt order');
        }
    }
    return r;
}

export function smeltOwnedSession(raw: Session, stop: () => boolean = () => false, inputGuard: () => void = () => {}) {
    const client = raw.client as { executeBotAction?: unknown; selfSlot?: number } | undefined;
    const executor = client?.executeBotAction;
    const sdk = raw.sdk;
    const config = sdk.config;
    const origin = JSON.stringify([config?.gatewayUrl, config?.host, config?.port]);
    const p = sdk.getState()?.player;
    const life = p?.lifeId;
    const respawns = p?.respawnCount ?? 0;
    const self = client?.selfSlot;
    let ended = false;
    let cleaning = false;
    let released = false;
    void raw.ended.then(() => { ended = true; });
    const own = () => {
        const now = sdk.getState()?.player;
        return (
            !ended &&
            !!p &&
            Number.isSafeInteger(life) &&
            Number.isSafeInteger(self) &&
            !!client &&
            typeof executor === 'function' &&
            raw.client === client &&
            client.executeBotAction === executor &&
            client.selfSlot === self &&
            raw.sdk === sdk &&
            sdk.config === config &&
            JSON.stringify([config?.gatewayUrl, config?.host, config?.port]) === origin &&
            !!now &&
            !now.isDead &&
            now.lifeId === life &&
            (now.respawnCount ?? 0) === respawns
        );
    };
    const stopped = () => !own() || productionStopRequested(raw.name, stop) || productionStopRequested('smelt-bars', () => false);
    const guard = () => {
        if (released) return;
        if (!own() || (!cleaning && stopped())) throw Error('smelt original session/input owner/life/stop unavailable');
        inputGuard();
    };
    const proxy = new Proxy(sdk, {
        get(target, key, receiver) {
            const v = Reflect.get(target, key, receiver);
            return typeof v === 'function'
                ? function (...args: unknown[]) {
                      if (String(key).startsWith('send')) guard();
                      return v.apply(receiver, args);
                  }
                : v;
        },
    });
    const s = Object.create(raw) as Session;
    const bot =
        raw.bot instanceof BotActions
            ? new BotActions(proxy)
            : new Proxy(raw.bot, {
                  get(target, key, receiver) {
                      const v: unknown = Reflect.get(target as object, key, receiver);
                      return typeof v === 'function'
                          ? function (...args: unknown[]) {
                                guard();
                                return v.apply(receiver, args);
                            }
                          : v;
                  },
              });
    Object.defineProperties(s, {
        sdk: { value: proxy },
        bot: { value: bot },
        direct: {
            value: (a: Parameters<Session['direct']>[0]) => {
                guard();
                return raw.direct(a);
            },
        },
    });
    return {
        session: s,
        own,
        stopped,
        cleanup: () => {
            if (!own()) return false;
            cleaning = true;
            return true;
        },
        release: () => {
            released = true;
        },
    };
}

export async function deriveNearestSmeltRoute(
    raw: Session,
    cap: number,
    stop: () => boolean = () => false,
    io?: { banks?: readonly SmeltTile[]; walker?: () => Promise<Pick<Awaited<ReturnType<typeof sessionWalker>>, 'plan'>> },
): Promise<SmeltLocalRoute> {
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('nearest furnace finite cap required');
    const owner = smeltOwnedSession(raw, stop);
    const s = owner.session;
    const start = s.tick();
    const p = s.sdk.getState()?.player;
    if (!p) throw Error('nearest furnace player unavailable');
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const hp = s.sdk.getSkill('Hitpoints')?.level;
    const fingerprint = () => JSON.stringify([s.sdk.getInventory(), s.sdk.getEquipment(), s.sdk.getState()?.skills]);
    const before = fingerprint();
    const check = () => {
        const now = s.sdk.getState()?.player;
        const age = s.sdk.getStateAge();
        if (
            owner.stopped() ||
            !now ||
            now.worldX !== from.x ||
            now.worldZ !== from.z ||
            now.level !== from.level ||
            !Number.isFinite(hp) ||
            hp! < 7 ||
            healthFell(s.sdk.getSkill('Hitpoints')?.level, hp) ||
            !Number.isFinite(age) ||
            age < 0 ||
            age > 5000 ||
            s.tick() - start >= cap ||
            fingerprint() !== before
        ) {
            throw Error('nearest furnace original observation changed');
        }
    };
    check();
    const walker = await (io?.walker ? io.walker() : sessionWalker(s));
    check();
    const distance = (a: SmeltTile, b: SmeltTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    const candidates = (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => l.level === from.level && distance(l, from) <= 20 && l.optionsWithIndex.some(o => o.opIndex === 2 && /^smelt$/i.test(o.text)))
        .map(l => ({ id: l.id, x: l.x, z: l.z, level: l.level }))
        .sort((a, b) => distance(a, from) - distance(b, from) || a.id - b.id || a.x - b.x || a.z - b.z);
    const complete = (a: SmeltTile, b: SmeltTile) => {
        check();
        try {
            const path = walker.plan(a.level, a, b);
            const end = path.at(-1) ?? a;
            check();
            return end.x === b.x && end.z === b.z && path.every(t => Number.isFinite(t.x) && Number.isFinite(t.z) && distance(t as SmeltTile, a) <= 160);
        } catch {
            check();
            return false;
        }
    };
    for (const f of candidates) {
        check();
        if (f.id === 2781 && f.x === 2856 && f.z === 2966) continue;
        let stands: SmeltTile[];
        try {
            const type = nativeSmeltFurnace(f.id);
            if (type.fremennik && ((s.client as { membersAccount?: number }).membersAccount !== 1 || !questFlags(s.client)?.some(q => /^(The )?Fremennik Trials$/.test(q.name) && q.state === 'complete'))) {
                continue;
            }
            stands = nativeSmeltStands(f);
        } catch {
            continue;
        }
        const banks = [...(io?.banks ?? knownBanks())]
            .filter(b => b.level === from.level && distance(b, f) <= 160)
            .sort((a, b) => distance(a, f) - distance(b, f) || a.x - b.x || a.z - b.z);
        stands.sort((a, b) => distance(a, from) - distance(b, from) || a.x - b.x || a.z - b.z);
        for (const bank of banks) {
            if (!complete(from, bank)) continue;
            for (const stand of stands) {
                if (complete(bank, stand) && complete(stand, bank)) {
                    check();
                    return structuredClone(validateSmeltRoute({ bank: { ...bank }, stand: { ...stand }, furnace: { ...f } }));
                }
            }
        }
    }
    throw Error('no observed ordinary furnace with complete indexed-bank route within20');
}

export async function runSmeltBatch(
    raw: Session,
    o: SmeltOrder,
    io?: { walk: (x: number, z: number) => Promise<boolean>; recover?: (x: number, z: number) => Promise<boolean>; nearest?: Parameters<typeof deriveNearestSmeltRoute>[3] },
) {
    let bonusInputGuard = () => {};
    const owner = smeltOwnedSession(raw, o.stop, () => bonusInputGuard());
    const s = owner.session;
    const nearestStart = o.nearest ? s.tick() : undefined;
    const r = validateSmeltOrder(o);
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => count(inv(), id);
    const xp = () => s.sdk.getSkillXp('Smithing') ?? 0;
    const cannon = o.bar === 'cannonballs';
    const productUnits = r.productUnits ?? 1;
    const cannonAdmission = () => {
        if (cannon && ((s.client as { membersAccount?: number }).membersAccount !== 1 || (s.sdk.getSkill('Smithing')?.level ?? 0) < 35)) {
            throw Error('cannonballs need observed member and current Smithing35');
        }
    };
    cannonAdmission();
    const route = o.nearest ? await deriveNearestSmeltRoute(raw, o.cap, o.stop, io?.nearest) : o.route ? structuredClone(o.route) : undefined;
    if (o.nearest && owner.stopped()) throw Error('nearest furnace original owner lost');
    const bankSite = route?.bank ?? { x: 3269, z: 3167, level: 0 };
    const furnaceStand = route?.stand ?? { x: 3274, z: 3186, level: 0 };
    const shilo = route?.access === 'shilo-furnace';
    const localAdmission = () => {
        if (
            route &&
            nativeSmeltFurnace(route.furnace.id).fremennik &&
            ((s.client as { membersAccount?: number }).membersAccount !== 1 || !questFlags(s.client)?.some(q => /^(The )?Fremennik Trials$/.test(q.name) && q.state === 'complete'))
        ) {
            throw Error('local furnace requires observed completed Fremennik Trials');
        }
        if (shilo && !shiloAccess(s.client)) {
            throw Error('Shilo furnace requires observed member and completed Shilo Village');
        }
    };
    const bonus = o.bonusGear ? { ...o.bonusGear } : undefined;
    const bonusId = bonus?.kind === 'goldsmith' ? 776 : 2568;
    const bonusSlot = bonus?.kind === 'goldsmith' ? 9 : 12;
    const wear = () =>
        s.sdk
            .getEquipment()
            .map(i => ({ id: i.id, count: i.count, slot: i.slot }))
            .sort((a, b) => a.slot - b.slot);
    // A run that stopped in the smelt comes back with a spare ring of forging on: with spendWorn the ring is stock, not
    // the account's own gear. Live FastHaggis smelted 54 bars at half success and mined 77 ores for them, with the ring on.
    const originalWear = (bonus || cannon ? wear() : []).filter(i => !(bonus?.kind === 'forging' && bonus.spendWorn && i.slot === bonusSlot && i.id === bonusId));
    const originalBonusSlot = originalWear.find(i => i.slot === bonusSlot);
    const sameWear = (a: ReturnType<typeof wear>, b: ReturnType<typeof wear>) => JSON.stringify(a) === JSON.stringify(b);
    if ((bonus || cannon) && ((s.client as { membersAccount?: number }).membersAccount !== 1 || !equipmentObserved(s.client as object))) {
        throw Error('smelt optional recipe needs observed member equipment');
    }
    const ready = await waitUntil(s, () => owner.stopped() || (!!state()?.player && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0 && (s.sdk.getSkill('Smithing')?.baseLevel ?? 0) >= r.level), {
        timeoutTicks: 15,
    });
    if (!ready || owner.stopped()) throw Error('smelt entry level/state unobserved');
    localAdmission();
    const at = state()!.player!;
    const atBank = (x: number, z: number) => at.level === 0 && Math.max(Math.abs(at.worldX - x), Math.abs(at.worldZ - z)) <= 5;
    if (
        route &&
        !o.nearest &&
        (at.level !== bankSite.level ||
            Math.min(Math.max(Math.abs(at.worldX - bankSite.x), Math.abs(at.worldZ - bankSite.z)), Math.max(Math.abs(at.worldX - furnaceStand.x), Math.abs(at.worldZ - furnaceStand.z))) > 3)
    ) {
        throw Error('local smelt starts at its declared bank or furnace stand');
    }
    if (shilo && Math.max(Math.abs(at.worldX - bankSite.x), Math.abs(at.worldZ - bankSite.z)) > 3) {
        throw Error('Shilo access starts at its declared village bank');
    }
    const bonusReadyForHeld = !bonus || (bonus.kind === 'goldsmith' && wear().some(i => i.slot === 9 && i.id === 776));
    const toolsReadyForHeld = (r.tools ?? []).every(id => held(id) > 0);
    const hasHeldBatch = r.ingredients.every(i => held(i.id) >= i.units);
    let smeltHeldFirst = Boolean(o.smeltHeldFirst) && !shilo && !cannon && !atBank(3253, 3420) && bonusReadyForHeld && toolsReadyForHeld && hasHeldBatch;
    const heldFirstStarted = smeltHeldFirst;
    if (!route && !io) {
        if (smeltHeldFirst) {
            const atFurnaceArea = at.level === furnaceStand.level && Math.max(Math.abs(at.worldX - furnaceStand.x), Math.abs(at.worldZ - furnaceStand.z)) <= 20;
            if (!atFurnaceArea) {
                const prevPhase = ledgerPhaseOf(s);
                setLedgerPhase(s, 'route-plan');
                try {
                    const there = await goTo(s, await getWorld(), { ...furnaceStand }, accountOf(s), { legTimeoutTicks: 160 });
                    if (!there.ok) throw Error(`smelt travel to Al Kharid furnace failed: ${there.detail}`);
                } finally {
                    setLedgerPhase(s, prevPhase);
                }
            }
        } else if (!atBank(3269, 3167) && !atBank(3253, 3420)) {
            const prevPhase = ledgerPhaseOf(s);
            setLedgerPhase(s, 'route-plan');
            try {
                const there = await goTo(s, await getWorld(), { x: 3269, z: 3167, level: 0 }, accountOf(s), { legTimeoutTicks: 160 });
                if (!there.ok) throw Error(`smelt travel to Al Kharid bank failed: ${there.detail}`);
            } finally {
                setLedgerPhase(s, prevPhase);
            }
        }
    }
    const p0 = { ...state()!.player! };
    const start = nearestStart ?? s.tick();
    const xp0 = xp();
    const entryBank = { x: p0.worldX, z: p0.worldZ };
    const entry = route
        ? { name: 'declared-local-furnace', fare: 0, points: [] }
        : heldFirstStarted
          ? { name: 'al-kharid-held', fare: 0, points: [] }
          : smeltEntryRoute(p0);
    if (r.iron && held(453) >= 2 && (s.sdk.getSkill('Smithing')?.baseLevel ?? 0) >= 30) {
        throw Error('iron entry requires coal banked before recipe dispatch');
    }
    const material = new Set([...r.ingredients.map(i => i.id), r.product]);
    const extraDeposit = new Set(o.depositExtraIds ?? []);
    const toDeposit = new Set([...material, ...extraDeposit]);
    const kit = new Map<number, number>();
    for (const i of inv()) if (!toDeposit.has(i.id)) kit.set(i.id, (kit.get(i.id) ?? 0) + i.count);
    const initialCarried = new Map<number, number>();
    for (const i of [...inv(), ...s.sdk.getEquipment()]) initialCarried.set(i.id, (initialCarried.get(i.id) ?? 0) + i.count);
    let ended = false;
    let died = false;
    let hpMin = s.sdk.getSkill('Hitpoints')!.level;
    let made = 0;
    let consumedOre = 0;
    let losses = 0;
    let attempts = 0;
    let misses = 0;
    let failure = '';
    let stop = 'cap';
    let ringBreaks = 0;
    let ringsUsed = 0;
    let bonusRawXp = 0;
    let uncertainBonus = false;
    let gearRestored = !bonus;
    let cannonRawXp = 0;
    const cannonReceipts: { tick: number; terminal: number; rawXp: number; products: number }[] = [];
    let localPaid = false;
    let bonusDeadline = start + o.cap;
    const declaredFurnace = () =>
        route
            ? state()?.nearbyLocs.find(
                  l =>
                      l.id === route.furnace.id &&
                      l.x === route.furnace.x &&
                      l.z === route.furnace.z &&
                      l.level === route.furnace.level &&
                      l.reachable !== false &&
                      l.optionsWithIndex.some(op => op.opIndex === 2 && /^smelt$/i.test(op.text)),
              )
            : undefined;
    if (bonus || route || cannon) {
        bonusInputGuard = () => {
            const age = s.sdk.getStateAge();
            if ((bonus || cannon) && !equipmentObserved(s.client as object)) throw Error('smelt optional input health/freshness/deadline');
            if (!Number.isFinite(age) || age < 0 || age > 5000 || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < 7 || s.tick() >= bonusDeadline) {
                throw Error('smelt optional input health/freshness/deadline');
            }
            if (localPaid) {
                localAdmission();
                cannonAdmission();
                if (cannon && (!held(4) || !sameWear(wear(), originalWear))) throw Error('cannonball mould/gear changed before input');
                const p = state()?.player;
                if (route && (!declaredFurnace() || p?.level !== furnaceStand.level || p.worldX !== furnaceStand.x || p.worldZ !== furnaceStand.z)) {
                    throw Error('local smelt changed at paid dispatch');
                }
            }
        };
    }
    void s.ended.then(() => { ended = true; });
    const off = s.onTick(() => {
        const p = state()?.player;
        hpMin = Math.min(hpMin, s.sdk.getSkill('Hitpoints')?.level ?? hpMin);
        died ||= !owner.own() || hpMin <= 0 || (!!p && (p.isDead || (p.respawnCount ?? 0) > (p0.respawnCount ?? 0) || (p0.lifeId !== undefined && p.lifeId !== p0.lifeId)));
    });
    const over = () => owner.stopped() || ended || died || hpMin < 7 || !!o.stop?.() || s.tick() - start >= o.cap;
    const near = (x: number, z: number, tol = 3) => {
        const p = state()?.player;
        return !!p && p.level === bankSite.level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };
    let cachedWalker: Promise<PathDeps> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    let travel = false;
    let travelTicks = 0;
    let coinsSpent = 0;
    let arrival = false;
    let crossed = false;
    let shiloInside = false;
    let shiloEntries = 0;
    const accessReceipts: { kind: 'entry' | 'exit'; tick: number; coins: number }[] = [];
    const passed: { x: number; z: number }[] = [];
    const recover = async (x: number, z: number, cleanup = false) => {
        if (!owner.own() || ended || died || hpMin < 7 || (!cleanup && over())) return false;
        if (io) return !!io.recover && (await io.recover(x, z)) && near(x, z);
        const ac = new AbortController();
        const began = s.tick();
        const budget = cleanup ? 160 : Math.min(160, Math.max(1, o.cap - (s.tick() - start)));
        const stopRec = s.onTick(() => {
            if (ended || died || hpMin < 7 || s.tick() - began >= budget || (!cleanup && over())) ac.abort('smelt recovery deadline/stop');
        });
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const res = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { maxRetriesPerLeg: 1, legTimeoutTicks: budget, signal: ac.signal });
            return res.ok && near(x, z);
        } finally {
            setLedgerPhase(s, prevPhase);
            stopRec();
        }
    };
    const walk = async (x: number, z: number, cleanup = false, earlyStop?: () => boolean) => {
        if (!owner.own() || (!cleanup && over())) return false;
        if (earlyStop?.()) return true;
        if (io) return (await io.walk(x, z)) && near(x, z, route ? 0 : 3);
        const walker = await getWalker();
        const plan = walker.plan;
        const tol = route ? 0 : 1;
        const inside = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - x), Math.abs(t.z - z)) <= tol;
        const checkedWalker = {
            ...walker,
            plan: (level: number, from: { x: number; z: number }, to: { x: number; z: number }, avoid?: readonly { x: number; z: number }[]) => {
                const path = plan(level, from, to, avoid);
                if (!inside(path.at(-1) ?? from)) throw Error('smelt incomplete corridor plan');
                return path;
            },
        };
        const result = await walkPath(checkedWalker, [{ x, z, tol }], {
            maxTicks: Math.min(160, cleanup ? 160 : Math.max(1, o.cap - (s.tick() - start))),
            stop: () => !owner.own() || ended || died || hpMin < 7 || (!cleanup && (over() || (travel && (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpStart))) || Boolean(earlyStop?.()),
        });
        return (result.ok && near(x, z)) || Boolean(earlyStop?.());
    };
    let lastBank: Stock | undefined;
    const bankRows = () => {
        const observed = s.bankObservation?.();
        if (observed) lastBank = observed.items.map(i => ({ id: i.id, count: i.count }));
        return lastBank ?? [];
    };
    const totals = () => {
        const rows = [...inv(), ...s.sdk.getEquipment(), ...bankRows()];
        const m = new Map<number, number>();
        for (const i of rows) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    let initial: Map<number, number> | undefined;
    const hpStart = hpMin;
    let superheatReadyTick = -1;
    let closingBankTick = -1;
    const observeBank = async (cleanup = false, targetBank: SmeltTile = bankSite) => {
        if (hasDirectChannel(s) && superheatReadyTick > s.tick()) {
            await waitTicks(s, superheatReadyTick - s.tick());
        }
        if (closingBankTick === s.tick()) {
            await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 });
        }
        if (!io && !shilo && await tryDirectBankOpen(s, targetBank, {
            boundsRadius: 2,
            rangeRadius: 24,
            stop: () => ended || died || (!cleanup && over()),
            timeoutTicks: 20,
        })) {
            return;
        }
        if (!io && shilo && await tryDirectBankOpen(s, targetBank, {
            boundsRadius: 3,
            rangeRadius: 6,
            stop: () => ended || died || (!cleanup && over()),
            timeoutTicks: 10,
        })) {
            return;
        }
        const generation = s.bankObservation?.()?.generation ?? -1;
        if (!(await s.bot.openBank()).success || !await waitUntil(s, () => !!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation, { timeoutTicks: 10 })) {
            throw Error('smelt bank observation unready');
        }
    };
    const reserved = Object.fromEntries(r.ingredients.map(i => [i.id, o.reserve]));
    const packSame = (a: Stock, b: Stock) => {
        const ids = new Set([...a, ...b].map(i => i.id));
        return [...ids].every(id => count(a, id) === count(b, id));
    };
    const accessGuard = () => {
        const age = s.sdk.getStateAge();
        if (!owner.own() || ended || died || hpMin < 7 || s.tick() >= bonusDeadline || !Number.isFinite(age) || age < 0 || age > 5000) {
            throw Error('Shilo access original owner/health/deadline lost');
        }
        localAdmission();
    };
    const accessState = () => ({
        pack: inv().map(i => ({ ...i })),
        gear: wear(),
        xp: JSON.stringify((state()?.skills ?? []).map(k => [k.name, k.experience])),
        hp: s.sdk.getSkill('Hitpoints')?.level,
    });
    const accessSame = (before: ReturnType<typeof accessState>, fee: number) => {
        const expected = before.pack.map(i => ({ ...i }));
        let left = fee;
        for (const row of expected) {
            if (row.id === 995) {
                const n = Math.min(left, row.count);
                row.count -= n;
                left -= n;
            }
        }
        return (
            left === 0 &&
            packSame(inv(), expected) &&
            sameWear(wear(), before.gear) &&
            JSON.stringify((state()?.skills ?? []).map(k => [k.name, k.experience])) === before.xp &&
            !healthFell(s.sdk.getSkill('Hitpoints')?.level, before.hp)
        );
    };
    const shiloDoor = () => state()?.nearbyLocs.find(l => l.id === 2266 && l.x === 2856 && l.z === 2963 && l.level === 0 && l.optionsWithIndex.some(o => o.opIndex === 1 && /^open$/i.test(o.text)));
    const leaveShilo = async (cleanup: boolean) => {
        if (!shiloInside) return;
        const fastAdjacentExit = !io && hasDirectChannel(s) && !!shiloDoor() && near(2856, 2965, 1);
        if (!fastAdjacentExit && !await walk(2856, 2964, cleanup)) throw Error('Shilo inside door approach incomplete');
        const until = Math.min(bonusDeadline, s.tick() + 8);
        while (!shiloDoor() && s.tick() < until) {
            accessGuard();
            await waitTicks(s, 1);
        }
        accessGuard();
        if (!shiloDoor() || (!near(2856, 2964, 0) && !(fastAdjacentExit && near(2856, 2965, 1)))) {
            throw Error('Shilo restored inside door unobserved');
        }
        const before = accessState();
        uncertainBonus = true;
        try {
            await s.direct({ type: 'interactLoc', locId: 2266, x: 2856, z: 2963, optionIndex: 1, reason: 'SDK' });
        } catch {}
        while (s.tick() < until) {
            accessGuard();
            if (!accessSame(before, 0)) throw Error('Shilo free exit assets changed');
            if (near(2856, 2963, 0)) {
                shiloInside = false;
                uncertainBonus = false;
                accessReceipts.push({ kind: 'exit', tick: s.tick(), coins: 0 });
                return;
            }
            await waitTicks(s, 1);
        }
        throw Error('Shilo free exit unknown');
    };
    const enterShilo = async () => {
        if (shiloEntries >= route!.maxEntries!) throw Error('Shilo entry budget exhausted');
        if (!await walk(2856, 2962)) throw Error('Shilo outer door approach incomplete');
        accessGuard();
        if (!shiloDoor() || !near(2856, 2962, 0) || held(995) < 20) throw Error('Shilo door or owned fare unavailable');
        const before = accessState();
        const cursor = Math.max(-1, ...(state()?.recentDialogs ?? []).map(d => d.observationId ?? d.tick));
        const pages = new Set<string>();
        const until = Math.min(bonusDeadline, s.tick() + 60);
        let selected = false;
        let terminal = false;
        uncertainBonus = true;
        await s.direct({ type: 'interactLoc', locId: 2266, x: 2856, z: 2963, optionIndex: 1, reason: 'SDK' });
        while (s.tick() < until) {
            accessGuard();
            const d = s.sdk.getDialog();
            const fresh = (state()?.recentDialogs ?? [])
                .filter(v => (v.observationId ?? v.tick) > cursor)
                .flatMap(v => v.text)
                .join(' ');
            if (selected) {
                if (!accessSame(before, 0) && !accessSame(before, 20)) throw Error('Shilo paid entry mixed assets');
                if (/Thanks Bwana! Enjoy the facilities!/i.test(fresh) && accessSame(before, 20)) terminal = true;
                if (terminal && near(2856, 2964, 0) && !d?.isOpen) {
                    shiloInside = true;
                    shiloEntries++;
                    coinsSpent += 20;
                    uncertainBonus = false;
                    accessReceipts.push({ kind: 'entry', tick: s.tick(), coins: 20 });
                    return;
                }
            } else if (over()) {
                uncertainBonus = false;
                throw Error('Shilo entry stopped before payment');
            }
            if (d?.isOpen && !d.isWaiting) {
                const key = d.pageId ?? JSON.stringify([d.text, d.options, fresh]);
                if (!pages.has(key)) {
                    const pay = d.options.find(o => o.text === 'Use Furnace - 20 Gold');
                    if (pay && !selected) {
                        if (!accessSame(before, 0)) throw Error('Shilo entry pack changed before fare');
                        pages.add(key);
                        selected = true;
                        try {
                            await s.direct({ type: 'clickDialogOption', optionIndex: pay.index, reason: 'SDK' });
                        } catch {}
                    } else if ((d.options.length === 0 || (d.options.length === 1 && /continue/i.test(d.options[0]!.text))) && (!selected || terminal)) {
                        pages.add(key);
                        accessGuard();
                        try {
                            await raw.direct({ type: 'clickDialogOption', optionIndex: d.options[0]?.index ?? 0, reason: 'SDK' });
                        } catch {
                            if (!selected) throw Error('Shilo prepayment page acknowledgement unknown');
                        }
                    } else if (!selected || terminal) {
                        throw Error('Shilo unexpected entry page');
                    }
                }
            }
            await waitTicks(s, 1);
        }
        throw Error('Shilo paid entry unknown');
    };
    const bonusGuard = () => {
        if (!owner.own() || (s.client as { membersAccount?: number }).membersAccount !== 1 || !equipmentObserved(s.client as object) || s.sdk.getStateAge() > 5000 || hpMin < 7) {
            throw Error('smelt bonus original equipment/health/state unavailable');
        }
    };
    const closeBank = async () => {
        if (!state()?.bank.isOpen) return;
        if (hasDirectChannel(s)) {
            closingBankTick = s.tick();
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (!await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 })) {
                throw Error('smelt bonus bank close unknown');
            }
            return;
        }
        if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 })) {
            throw Error('smelt bonus bank close unknown');
        }
    };
    const changeSlot = async (id: number | undefined) => {
        bonusGuard();
        const old = s.sdk.getEquipment().find(i => i.slot === bonusSlot);
        if (old?.id === id) return;
        if (old) {
            if (inv().length >= 28) throw Error('smelt bonus needs an unequip slot');
            await closeBank();
            const before = inv().map(i => ({ ...i }));
            const w = wear();
            uncertainBonus = true;
            await s.bot.unequipItem(old);
            if (!await waitUntil(s, () => sameWear(wear(), w.filter(i => i.slot !== bonusSlot)) && packSame(inv(), [...before, { id: old.id, count: old.count }]), { timeoutTicks: 8 })) {
                throw Error('smelt bonus unequip unknown');
            }
            uncertainBonus = false;
            bonusGuard();
            await observeBank();
        }
        if (id === undefined) return;
        if (!held(id)) {
            if (inv().length >= 28) throw Error('smelt bonus needs an equip slot');
            if (!state()?.bank.isOpen) await observeBank();
            const row = state()?.bank.items.find(i => i.id === id);
            const before = held(id);
            const stock = count(bankRows(), id);
            if (!row || stock < 1) throw Error('smelt original/bonus gear unavailable');
            uncertainBonus = true;
            if (hasDirectChannel(s)) {
                const wRes = await withdrawItemsBatchFast(s, [{ id, amount: 1, name: row.name }], { stop: over, timeoutTicks: 8 });
                if (!wRes.ok || held(id) !== before + 1 || count(bankRows(), id) !== stock - 1) {
                    throw Error('smelt bonus withdrawal unknown');
                }
            } else {
                await s.bot.withdrawItem(row, 1, { asNote: false });
                if (!await waitUntil(s, () => held(id) === before + 1 && count(bankRows(), id) === stock - 1, { timeoutTicks: 8 })) {
                    throw Error('smelt bonus withdrawal unknown');
                }
            }
            uncertainBonus = false;
        }
        await closeBank();
        bonusGuard();
        const item = inv().find(i => i.id === id)!;
        const before = inv().map(i => ({ ...i }));
        const w = wear();
        const expected = before.map(i => ({ ...i }));
        const atIdx = expected.findIndex(i => i.id === id);
        expected[atIdx]!.count--;
        uncertainBonus = true;
        await s.bot.equipItem(item);
        if (!await waitUntil(s, () => sameWear(wear(), [...w, { id, count: 1, slot: bonusSlot }].sort((a, b) => a.slot - b.slot)) && packSame(inv(), expected), { timeoutTicks: 8 })) {
            throw Error('smelt bonus equip unknown');
        }
        uncertainBonus = false;
        bonusGuard();
        await observeBank();
    };
    const stageBonus = async () => {
        if (!bonus) return true;
        bonusGuard();
        if (bonus.kind === 'forging') {
            const already = wear().some(i => i.slot === 12 && i.id === 2568);
            if (!(already && ringsUsed > 0)) {
                const protectedRings = bonus.ringReserve + (originalBonusSlot?.id === 2568 ? 1 : 0) + (kit.get(2568) ?? 0);
                if (ringsUsed >= bonus.maximumRings || (totals().get(2568) ?? 0) <= protectedRings) return false;
                await changeSlot(2568);
                ringsUsed++;
            }
        } else {
            await changeSlot(776);
        }
        const now = totals();
        const ids = new Set([...initial!.keys(), ...now.keys()]);
        if (
            [...ids].some(
                id =>
                    (now.get(id) ?? 0) !==
                    (initial!.get(id) ?? 0) +
                        (id === r.product ? made : 0) -
                        (r.ingredients.find(i => i.id === id)?.units ?? 0) * consumedOre -
                        (id === 995 ? coinsSpent : 0) -
                        (id === 2568 ? ringBreaks : 0),
            )
        ) {
            throw Error('smelt bonus bank whole assets changed');
        }
        return true;
    };
    const restoreBonus = async () => {
        if (!bonus) return;
        await changeSlot(originalBonusSlot?.id);
        for (const id of new Set([bonusId, originalBonusSlot?.id].filter((id): id is number => id !== undefined))) {
            const extra = held(id) - (kit.get(id) ?? 0);
            if (extra > 0) {
                const row = inv().find(i => i.id === id)!;
                const before = held(id);
                const stock = count(bankRows(), id);
                uncertainBonus = true;
                await s.bot.depositItem(row, extra);
                if (!await waitUntil(s, () => held(id) === before - extra && count(bankRows(), id) === stock + extra, { timeoutTicks: 8 })) {
                    throw Error('smelt bonus deposit unknown');
                }
                uncertainBonus = false;
            }
        }
        const missing = (kit.get(bonusId) ?? 0) - held(bonusId);
        if (missing > 0) {
            const row = state()?.bank.items.find(i => i.id === bonusId);
            const stock = count(bankRows(), bonusId);
            const before = held(bonusId);
            if (!row || stock < missing || 28 - inv().length < missing) throw Error('smelt original pack gear unavailable');
            uncertainBonus = true;
            await s.bot.withdrawItem(row, missing, { asNote: false });
            if (!await waitUntil(s, () => held(bonusId) === before + missing && count(bankRows(), bonusId) === stock - missing, { timeoutTicks: 8 })) {
                throw Error('smelt original pack gear withdrawal unknown');
            }
            uncertainBonus = false;
        }
        gearRestored = sameWear(wear(), originalWear);
        if (!gearRestored) throw Error('smelt original equipment restoration unproved');
    };
    const superheatMode = Boolean(o.superheat) && !cannon && !route && (s.sdk.getSkill('Magic')?.level ?? 0) >= 43 && typeof s.direct === 'function';
    const loadUnits = () => smeltLoadUnits(r.iron && bonus?.kind !== 'forging' && !superheatMode, o.maximum - made);
    let superheatCasts = 0;
    let superheatFire = 0;
    // Superheat Item costs 1 nature rune and 4 fire runes per cast (magic_spells.dbrow); a worn fire staff covers the fire runes,
    // a members-only staff only on a members account. The kit debit uses the fire runes each cast actually removed.
    const superheatMembers = superheatMode && (s.client as { membersAccount?: number } | undefined)?.membersAccount === 1;
    const canSuperheat = () => held(561) > 0 && held(554) >= elementalRuneCost(554, 4, s.sdk.getEquipment(), superheatMembers);
    const superheatSpent = (id: number) => (id === 561 ? superheatCasts : id === 554 ? superheatFire : 0);
    const bank = async (refill: boolean, cleanup = false) => {
        if (shilo) await leaveShilo(cleanup);
        if (!io && !route && !shilo && hasDirectChannel(s)) {
            if (!state()?.bank.isOpen || closingBankTick === s.tick()) {
                if (closingBankTick === s.tick()) await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 });
                if (!await tryDirectBankOpen(s, bankSite, { boundsRadius: 2, rangeRadius: 24, stop: () => ended || died || (!cleanup && over()), timeoutTicks: 20 })) {
                    if (!await walk(bankSite.x, bankSite.z, cleanup, () => !!pickDirectSmithBankLoc(state()?.nearbyLocs, bankSite, state()?.player))) {
                        throw Error('smelt bank route incomplete');
                    }
                    if (!await tryDirectBankOpen(s, bankSite, { boundsRadius: 2, rangeRadius: 24, stop: () => ended || died || (!cleanup && over()), timeoutTicks: 20 })) {
                        if (!near(bankSite.x, bankSite.z, 2) && !await walk(bankSite.x, bankSite.z, cleanup)) throw Error('smelt bank route incomplete');
                        await observeBank(cleanup);
                    }
                }
            }
        } else {
            if (!await walk(bankSite.x, bankSite.z, cleanup, !io && shilo && hasDirectChannel(s) ? () => near(bankSite.x, bankSite.z, 2) : undefined)) {
                throw Error('smelt bank route incomplete');
            }
            if (!state()?.bank.isOpen || closingBankTick === s.tick()) await observeBank(cleanup);
        }
        if (!await waitUntil(s, () => !!state()?.bank.isOpen && !!s.bankObservation?.(), { timeoutTicks: 10 })) throw Error('smelt bank observation unready');
        if (!initial) {
            if (heldFirstStarted) {
                const m = new Map(initialCarried);
                for (const i of bankRows()) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
                initial = m;
            } else {
                initial = totals();
            }
        }
        const toolsReadyForTurnaround = (r.tools ?? []).every(id => held(id) > 0);
        const bonusReadyForTurnaround = !bonus
            || (bonus.kind === 'goldsmith' && wear().some(i => i.slot === 9 && i.id === 776))
            || (bonus.kind === 'forging' && ringsUsed > 0 && wear().some(i => i.slot === 12 && i.id === 2568));
        const shiloCoinsReady = !shilo || (
            !io &&
            shiloEntries < route!.maxEntries! &&
            held(995) >= 20 &&
            (totals().get(995) ?? 0) >= 20 * (route!.maxEntries! - shiloEntries) + route!.coinReserve!
        );
        if (refill && hasDirectChannel(s) && shiloCoinsReady && !toDeposit.has(995) && toolsReadyForTurnaround && bonusReadyForTurnaround) {
            const freedSlots = inv().filter(i => toDeposit.has(i.id)).length;
            const freeAfterDeposit = Math.max(0, 28 - inv().length + freedSlots);
            const batchFast = planSmeltLoad(r, bankRows(), freeAfterDeposit, loadUnits(), reserved).planned;
            if (batchFast > 0) {
                const closeAfter = !(superheatMode && canSuperheat());
                let remFreeFast = freeAfterDeposit;
                const fastWithdraws = r.ingredients.map((ingredient, idx) => {
                    const amount = batchFast * ingredient.units;
                    const isLast = idx === r.ingredients.length - 1;
                    const fillAll = isLast && amount === remFreeFast && remFreeFast > 0;
                    remFreeFast = Math.max(0, remFreeFast - amount);
                    return { id: ingredient.id, amount, fillAllIfFreeSlotsMatch: fillAll };
                });
                const turn = await trySingleTickBankTurnaround(s, {
                    depositIds: [...toDeposit],
                    withdraws: fastWithdraws,
                    closeBank: closeAfter,
                    stop: over,
                    timeoutTicks: 8,
                });
                if (turn === 'ok') {
                    if (closeAfter) closingBankTick = s.tick();
                    return batchFast;
                }
                if (turn === 'failed') {
                    const bad = r.ingredients.find(ingredient => held(ingredient.id) !== batchFast * ingredient.units) ?? r.ingredients[0]!;
                    throw Error('smelt withdrawal unobserved ' + bad.id);
                }
            }
        }
        if (hasDirectChannel(s)) {
            const matIds = [...toDeposit].filter(id => held(id) > 0 && id !== 995);
            if (matIds.length) {
                const res = await depositItemsBatchFast(s, matIds.map(id => ({ id, amount: -1 })), { timeoutTicks: 8 });
                if (!res.ok) throw Error('smelt material deposit failed');
            }
            const coinRow = toDeposit.has(995) ? inv().find(i => i.id === 995) : undefined;
            if (coinRow) await depositObserved(s, coinRow);
        } else {
            for (const id of toDeposit) {
                const item = inv().find(i => i.id === id);
                if (item) await depositObserved(s, item);
            }
        }
        for (const id of r.tools ?? []) {
            if (refill && !held(id)) {
                const row = state()?.bank.items.find(i => i.id === id);
                const stock = count(bankRows(), id);
                if (!row || stock < 1) throw Error('smelt owned reusable tool missing ' + id);
                uncertainBonus = true;
                if (hasDirectChannel(s)) {
                    const wRes = await withdrawItemsBatchFast(s, [{ id, amount: 1, name: row.name }], { stop: over, timeoutTicks: 8 });
                    if (!wRes.ok || held(id) !== 1 || count(bankRows(), id) !== stock - 1) {
                        throw Error('smelt reusable tool withdrawal unknown');
                    }
                } else {
                    await s.bot.withdrawItem(row, 1, { asNote: false });
                    if (!await waitUntil(s, () => held(id) === 1 && count(bankRows(), id) === stock - 1, { timeoutTicks: 8 })) {
                        throw Error('smelt reusable tool withdrawal unknown');
                    }
                }
                uncertainBonus = false;
            }
            if (!refill && (kit.get(id) ?? 0) === 0 && held(id)) {
                uncertainBonus = true;
                await depositObserved(s, inv().find(i => i.id === id)!);
                if (held(id) !== 0) throw Error('smelt reusable tool return unknown');
                uncertainBonus = false;
            }
        }
        if (!refill) {
            if (shilo) {
                const extra = held(995) - (kit.get(995) ?? 0);
                if (extra > 0) {
                    const row = inv().find(i => i.id === 995)!;
                    const before = held(995);
                    const stock = count(bankRows(), 995);
                    uncertainBonus = true;
                    await s.bot.depositItem(row, extra);
                    if (!await waitUntil(s, () => held(995) === before - extra && count(bankRows(), 995) === stock + extra, { timeoutTicks: 8 })) {
                        throw Error('Shilo unused fare return unknown');
                    }
                    uncertainBonus = false;
                }
            }
            return 0;
        }
        if (shilo) {
            if (shiloEntries >= route!.maxEntries!) {
                stop = 'entry budget';
                return 0;
            }
            const remainingFees = 20 * (route!.maxEntries! - shiloEntries);
            if ((totals().get(995) ?? 0) < remainingFees + route!.coinReserve!) {
                throw Error('Shilo owned fare budget/reserve unavailable');
            }
            const wantCoins = !io && hasDirectChannel(s) ? remainingFees : 20;
            const amount = Math.max(0, wantCoins - held(995));
            if (amount) {
                const row = state()?.bank.items.find(i => i.id === 995);
                const before = held(995);
                const stock = count(bankRows(), 995);
                if (!row) throw Error('Shilo fare unavailable');
                uncertainBonus = true;
                if (hasDirectChannel(s)) {
                    const wRes = await withdrawItemsBatchFast(s, [{ id: 995, amount, name: row.name }], { stop: over, timeoutTicks: 8 });
                    if (!wRes.ok || held(995) !== before + amount || count(bankRows(), 995) !== stock - amount) {
                        throw Error('Shilo fare withdrawal unknown');
                    }
                } else {
                    await s.bot.withdrawItem(row, amount, { asNote: false });
                    if (!await waitUntil(s, () => held(995) === before + amount && count(bankRows(), 995) === stock - amount, { timeoutTicks: 8 })) {
                        throw Error('Shilo fare withdrawal unknown');
                    }
                }
                uncertainBonus = false;
            }
        }
        if (!await stageBonus()) {
            stop = 'bonus gear depleted';
            return 0;
        }
        const batch = planSmeltLoad(r, bankRows(), 28 - inv().length, loadUnits(), reserved).planned;
        if (!batch) return 0;
        if (hasDirectChannel(s)) {
            let remFree = 28 - inv().length;
            const reqs = r.ingredients.map((ingredient, idx) => {
                const item = state()?.bank.items.find(i => i.id === ingredient.id);
                if (!item) throw Error('smelt withdrawal unobserved ' + ingredient.id);
                const amount = batch * ingredient.units;
                const isLast = idx === r.ingredients.length - 1;
                const fillAll = isLast && amount === remFree && remFree > 0;
                remFree = Math.max(0, remFree - amount);
                return { id: ingredient.id, amount, name: item.name, fillAllIfFreeSlotsMatch: fillAll };
            });
            const res = await withdrawItemsBatchFast(s, reqs, { timeoutTicks: 8 });
            if (!res.ok || r.ingredients.some(ingredient => held(ingredient.id) !== batch * ingredient.units)) {
                const bad = r.ingredients.find(ingredient => held(ingredient.id) !== batch * ingredient.units) ?? r.ingredients[0]!;
                throw Error('smelt withdrawal unobserved ' + bad.id);
            }
        } else {
            for (const ingredient of r.ingredients) {
                const item = state()?.bank.items.find(i => i.id === ingredient.id);
                const amount = batch * ingredient.units;
                if (!item || !(await s.bot.withdrawItem(item, amount, { asNote: false })).success || !await waitUntil(s, () => held(ingredient.id) === amount, { timeoutTicks: 8 })) {
                    throw Error('smelt withdrawal unobserved ' + ingredient.id);
                }
            }
        }
        if (hasDirectChannel(s) && !(superheatMode && canSuperheat()) && (!shilo || !io)) {
            closingBankTick = s.tick();
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        } else if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 })) {
            throw Error('smelt bank close unobserved');
        }
        return batch;
    };
    try {
        if (entry.fare) {
            travel = true;
            await observeBank(false, { x: entryBank.x, z: entryBank.z, level: 0 });
            initial = totals();
            if (over() || hpMin < 7) throw Error('smelt entry stopped/low health');
            if ((initial.get(995) ?? 0) < entry.fare) throw Error('smelt entry needs 10 coins for toll');
            const needed = Math.max(0, entry.fare - held(995));
            if (needed) {
                const coins = state()?.bank.items.find(i => i.id === 995);
                const before = held(995);
                if (!coins || !(await s.bot.withdrawItem(coins, needed, { asNote: false })).success || !await waitUntil(s, () => held(995) === before + needed, { timeoutTicks: 8 })) {
                    throw Error('smelt fare withdrawal unobserved');
                }
            }
            if (!await waitUntil(s, () => count(bankRows(), 995) + held(995) === (initial!.get(995) ?? 0), { timeoutTicks: 8 })) {
                throw Error('smelt fare bank balance unobserved');
            }
            if (hasDirectChannel(s)) {
                closingBankTick = s.tick();
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            } else if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 })) {
                throw Error('smelt entry bank close unobserved');
            }
            for (const point of entry.points) {
                if (over()) throw Error('smelt entry stopped');
                let reached = false;
                let detail = '';
                try {
                    reached = await walk(point.x, point.z);
                } catch (error) {
                    detail = String(error);
                }
                if (!reached && !await recover(point.x, point.z)) {
                    throw Error(`smelt entry corridor incomplete at ${point.x},${point.z}${detail ? ': ' + detail : ''}`);
                }
                passed.push(point);
            }
            const guardNpc = s.sdk.getNearbyNpcs().filter(n => n.id === 925).sort((a, b) => a.distance - b.distance)[0];
            if (!guardNpc || !(await s.sdk.sendInteractNpc(guardNpc.index, 1)).success) throw Error('smelt west toll guard unavailable');
            const cash = held(995);
            const deadline = s.tick() + 45;
            let answered = false;
            try {
                while (!near(3268, 3227, 1) || (state()?.player?.worldX ?? 0) < 3268) {
                    if (over() || s.tick() >= deadline) throw Error('smelt toll crossing deadline');
                    const d = s.sdk.getDialog();
                    if (d?.isOpen && !d.isWaiting) {
                        if (d.options.some(v => /yes, ok/i.test(v.text))) {
                            if (!answered) {
                                if (!(await s.sdk.clickDialogByText(/yes, ok/i)).success) throw Error('smelt toll choice refused');
                                answered = true;
                            }
                        } else if (d.options.length === 0 || (d.options.length === 1 && /continue/i.test(d.options[0]!.text))) {
                            if (!(await s.sdk.sendClickDialog(d.options[0]?.index ?? 0)).success) throw Error('smelt toll continue refused');
                        } else {
                            throw Error('smelt unexpected toll dialog');
                        }
                    }
                    await waitTicks(s, 1);
                }
                crossed = true;
                if (!await waitUntil(s, () => cash - held(995) === (answered ? entry.fare : 0), { timeoutTicks: 5 })) {
                    throw Error('smelt toll debit unobserved');
                }
            } finally {
                coinsSpent = cash - held(995);
            }
            if (coinsSpent !== (answered ? entry.fare : 0)) throw Error('smelt toll debit mismatch');
            for (const [x, z] of [[3272, 3227], [3275, 3212], [3273, 3194], [3269, 3167]]) {
                if (over() || !await walk(x!, z!)) throw Error('smelt destination corridor incomplete');
            }
            travel = false;
            travelTicks = s.tick() - start;
        }
        arrival = true;
        while (made < o.maximum && !over()) {
            let batch: number;
            if (smeltHeldFirst) {
                smeltHeldFirst = false;
                batch = Math.min(o.maximum - made, ...r.ingredients.map(i => Math.floor(held(i.id) / i.units)));
                if (!batch) batch = await bank(true);
            } else {
                batch = await bank(true);
            }
            if (!batch) {
                if (stop !== 'bonus gear depleted') stop = 'depleted';
                break;
            }
            if (superheatMode && canSuperheat()) {
                const superheatComp = componentId('magic:superheat_item');
                while (r.ingredients.every(i => held(i.id) >= i.units) && canSuperheat() && made < o.maximum && !over()) {
                    const ore = inv().find(i => i.id === r.ingredients[0]!.id);
                    if (!ore) break;
                    const before = inv().map(i => ({ id: i.id, count: i.count }));
                    const beforeXp = xp();
                    attempts++;
                    await s.direct({ type: 'spellOnItem', slot: ore.slot, spellComponent: superheatComp, reason: 'SDK' });
                    await waitUntil(s, () => ended || died || held(r.ingredients[0]!.id) < count(before, r.ingredients[0]!.id) || held(r.product) > count(before, r.product), { timeoutTicks: 6 });
                    const effect = smeltEffect(r, before, inv(), beforeXp, xp());
                    if (effect.kind === 'none') break;
                    superheatCasts++;
                    superheatFire += Math.max(0, count(before, 554) - held(554));
                    consumedOre++;
                    made += effect.made;
                    superheatReadyTick = s.tick() + 2;
                    if (made < o.maximum && !over() && canSuperheat() && r.ingredients.every(i => held(i.id) >= i.units)) {
                        await waitTicks(s, 2);
                    }
                }
                continue;
            }
            if (shilo) {
                await enterShilo();
                if (over()) break;
            }
            const visibleAlKharidFurnace = () => (!route && !shilo && !cannon)
                ? state()?.nearbyLocs?.find(
                      l =>
                          l.id === 2781 &&
                          l.level === 0 &&
                          l.distance <= 14 &&
                          l.reachable !== false &&
                          l.optionsWithIndex.some(op => op.opIndex === 2 && /^smelt$/i.test(op.text)),
                  )
                : undefined;
            const allowDirectFurnace = !io && !route && !shilo && !cannon && hasDirectChannel(s) && typeof s.sdk.sendUseItemOnLoc === 'function';
            // Walk all the way to the furnace stand before OpLocU, then wait 1t if we just moved so p_arrivedelay
            // never fires on OpLocU #1 and stalls OpLocU #2 via start_smelt_ore (+2t/trip).
            const beforeStandPos = state()?.player ? { x: state()!.player!.worldX, z: state()!.player!.worldZ, level: state()!.player!.level } : null;
            if (!io && shilo && near(furnaceStand.x, furnaceStand.z, 1) && typeof s.sdk.sendWalk === 'function') {
                if (!near(furnaceStand.x, furnaceStand.z, 0)) {
                    await s.sdk.sendWalk(furnaceStand.x, furnaceStand.z);
                    if (!await waitUntil(s, () => ended || died || near(furnaceStand.x, furnaceStand.z, 0), { timeoutTicks: 4 })) {
                        if (!await walk(furnaceStand.x, furnaceStand.z, false)) throw Error('smelt furnace route incomplete');
                    }
                }
            } else if (!await walk(furnaceStand.x, furnaceStand.z, false)) {
                throw Error('smelt furnace route incomplete');
            }
            const afterStandPos = state()?.player;
            if (
                !io &&
                hasDirectChannel(s) &&
                (!beforeStandPos || !afterStandPos || afterStandPos.worldX !== beforeStandPos.x || afterStandPos.worldZ !== beforeStandPos.z || afterStandPos.level !== beforeStandPos.level)
            ) {
                await waitTicks(s, 1);
            }
            const smeltMenu = SMELT_MENU_COMPONENTS[o.bar];
            const forceMakeX = process.env.SMELT_MAKEX === '1';
            const hasMakeXApi =
                !cannon &&
                !bonus &&
                !route &&
                !!smeltMenu &&
                typeof s.sdk.sendInteractLoc === 'function' &&
                typeof s.sdk.sendClickComponent === 'function';
            while (r.ingredients.every(i => held(i.id) >= i.units) && made < o.maximum && !over()) {
                const canMakeBatch = Math.min(o.maximum - made, ...r.ingredients.map(i => Math.floor(held(i.id) / i.units)));
                const mustUseMenu = !smeltSingleOreMatchesBar(o.bar, held(453), s.sdk.getSkill('Smithing')?.level ?? 0);
                const canMakeX = hasMakeXApi && (forceMakeX || mustUseMenu);
                const dialog = s.sdk.getDialog();
                if (dialog?.isOpen) {
                    if (dialog.isWaiting) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    const option = dialog.options.find(v => /continue/i.test(v.text));
                    if (!option) throw Error('smelt unexpected dialog');
                    if (hasDirectChannel(s) && !state()?.modalOpen && !state()?.interface?.isOpen && dialog.options.length === 1 && !canMakeX) {
                        // OpLocUHandler clears level-up continue dialogs via player.clearPendingAction().
                    } else {
                        const reply = await s.sdk.sendClickDialog(option.index);
                        if (!reply.success) throw Error('smelt dialog click refused: ' + JSON.stringify(reply));
                        if (s.sdk.getDialog()?.isOpen) await waitUntil(s, () => ended || died || !s.sdk.getDialog()?.isOpen, { timeoutTicks: 2 });
                        continue;
                    }
                }
                localAdmission();
                cannonAdmission();
                const furnace = route
                    ? declaredFurnace()
                    : (allowDirectFurnace ? visibleAlKharidFurnace() : undefined) ?? s.sdk.findNearbyLoc(/^furnace$/i, { withOption: /smelt/i });
                const ore = inv().find(i => i.id === r.ingredients[0]!.id);
                if (!furnace || !ore || (route && !near(furnaceStand.x, furnaceStand.z, 0))) {
                    throw Error('smelt furnace/ore/declared stand missing');
                }
                if (
                    canMakeX &&
                    canMakeBatch >= (mustUseMenu ? 1 : 2) &&
                    furnace.optionsWithIndex?.some(op => op.opIndex === 2 && /^smelt$/i.test(op.text))
                ) {
                    const interactRes = await s.sdk.sendInteractLoc(furnace.x, furnace.z, furnace.id, 2);
                    if (interactRes.success) {
                        const openedSmelt = await waitUntil(
                            s,
                            () => ended || died || over() || Boolean(state()?.interface?.isOpen || state()?.dialog?.isOpen),
                            { timeoutTicks: 6 },
                        );
                        if (openedSmelt && !ended && !died && !over()) {
                            if (typeof s.sdk.sendCountDialog === 'function') {
                                await s.sdk.sendClickComponent(componentId(smeltMenu!.makex));
                                await waitUntil(
                                    s,
                                    () => ended || died || over() || Boolean((s.client as { isChatBackInputOpen?: () => boolean } | undefined)?.isChatBackInputOpen?.()),
                                    { timeoutTicks: 3 },
                                );
                                await s.sdk.sendCountDialog(canMakeBatch);
                            } else {
                                await s.sdk.sendClickComponent(componentId(canMakeBatch === 1 ? smeltMenu!.make1 : smeltMenu!.make10));
                            }
                            let batchMade = 0;
                            let batchIdle = 0;
                            let prevSnap = inv().map(i => ({ id: i.id, count: i.count }));
                            let prevXpSnap = xp();
                            const targetBatch = typeof s.sdk.sendCountDialog === 'function' ? canMakeBatch : Math.min(canMakeBatch === 1 ? 1 : 10, canMakeBatch);
                            for (let t = 0; t < targetBatch * 5 + 8 && batchMade < targetBatch && made < o.maximum && !over() && r.ingredients.every(i => held(i.id) >= i.units); t++) {
                                await waitTicks(s, 1);
                                const curSnap = inv().map(i => ({ id: i.id, count: i.count }));
                                const curXpSnap = xp();
                                const eff = smeltEffect(r, prevSnap, curSnap, prevXpSnap, curXpSnap);
                                if (eff.kind !== 'none') {
                                    attempts++;
                                    consumedOre++;
                                    made += eff.made;
                                    batchMade++;
                                    if (eff.kind === 'loss') losses++;
                                    batchIdle = 0;
                                } else {
                                    batchIdle++;
                                }
                                prevSnap = curSnap;
                                prevXpSnap = curXpSnap;
                                if (s.sdk.getDialog()?.isOpen && !state()?.interface?.isOpen) {
                                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                                    break;
                                }
                                if (batchIdle >= 10) break;
                            }
                            if (batchMade > 0) continue;
                        }
                    }
                }
                const before = inv().map(i => ({ id: i.id, count: i.count }));
                const beforeXp = xp();
                attempts++;
                const foreignXp = cannon ? JSON.stringify(state()?.skills.filter(k => k.name !== 'Smithing').map(k => [k.name, k.experience])) : '';
                if (cannon && (!held(4) || !sameWear(wear(), originalWear))) throw Error('cannonball mould/original gear missing');
                const beforeWear = bonus ? wear() : [];
                if (bonus) {
                    bonusGuard();
                    if (!sameWear(beforeWear, [...originalWear.filter(i => i.slot !== bonusSlot), { id: bonusId, count: 1, slot: bonusSlot }].sort((a, b) => a.slot - b.slot))) {
                        throw Error('smelt bonus gear absent/changed before Make1');
                    }
                }
                const cursor = Math.max(-1, ...(state()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
                const ironLoss = () => r.iron && (state()?.gameMessages ?? []).some(m => (m.observationId ?? m.tick) > cursor && /ore is too impure|fail to refine/i.test(m.text));
                const meltMessage = () => bonus?.kind === 'forging' && (state()?.gameMessages ?? []).some(m => m.type === 0 && (m.observationId ?? m.tick) > cursor && m.text === 'Your Ring of Forging has melted.');
                const cannonTerminal = () => state()?.gameMessages.find(m => m.type === 0 && !m.sender && !m.fromSelf && (m.observationId ?? m.tick) > cursor && m.text === 'You remove the cannonballs from the mould.');
                const wearReceipt = () => !bonus || (sameWear(wear(), beforeWear) && !meltMessage()) || (bonus.kind === 'forging' && meltMessage() && sameWear(wear(), beforeWear.filter(i => i.slot !== 12)));
                if (bonus || route || cannon) uncertainBonus = true;
                localPaid = !!route || cannon;
                let sent: Awaited<ReturnType<typeof s.sdk.sendUseItemOnLoc>>;
                try {
                    sent = await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
                } finally {
                    localPaid = false;
                }
                if (allowDirectFurnace && !directLocRouted(sent)) {
                    uncertainBonus = false;
                    attempts--;
                    if (!await walk(furnaceStand.x, furnaceStand.z)) throw Error('smelt furnace route incomplete');
                    continue;
                }
                const moveWait = !cannon && (furnace.distance ?? 1) > 2 ? Math.max(8, Math.ceil((furnace.distance ?? 1) / 2) + 8) : 8;
                await waitUntil(s, () => ended || died || held(r.ingredients[0]!.id) < count(before, r.ingredients[0]!.id), {
                    timeoutTicks: cannon ? Math.min(r.receiptTicks!, Math.max(1, bonusDeadline - s.tick())) : moveWait,
                });
                await waitUntil(
                    s,
                    () => ended || died || (held(r.product) > count(before, r.product) && xp() > beforeXp && wearReceipt() && (!cannon || !!cannonTerminal())) || ironLoss(),
                    { timeoutTicks: cannon ? 3 : 2 },
                );
                if (bonus) {
                    if (!wearReceipt()) await waitUntil(s, () => ended || died || wearReceipt(), { timeoutTicks: 2 });
                    bonusGuard();
                }
                const effect = smeltEffect(r, before, inv(), beforeXp, xp());
                if (cannon) {
                    const delta = r.rawXp! * o.xpRate!;
                    const expected = before.map(i => ({ ...i }));
                    let left = 1;
                    for (const row of expected) {
                        if (row.id === 2353 && left) {
                            row.count--;
                            left--;
                        }
                    }
                    expected.push({ id: r.product, count: productUnits });
                    const terminal = cannonTerminal();
                    if (
                        !owner.own() ||
                        ended ||
                        died ||
                        effect.kind !== 'made' ||
                        !terminal ||
                        !packSame(inv(), expected) ||
                        !sameWear(wear(), originalWear) ||
                        JSON.stringify(state()?.skills.filter(k => k.name !== 'Smithing').map(k => [k.name, k.experience])) !== foreignXp ||
                        xp() - beforeXp < Math.floor(delta / 10) ||
                        xp() - beforeXp > Math.ceil(delta / 10)
                    ) {
                        throw Error('cannonball terminal/whole-pack/XP effect unknown');
                    }
                    cannonRawXp += delta;
                    if (xp() - xp0 < Math.floor(cannonRawXp / 10) || xp() - xp0 > Math.ceil(cannonRawXp / 10)) {
                        throw Error('cannonball cumulative XP mismatch');
                    }
                    cannonReceipts.push({ tick: s.tick(), terminal: terminal.observationId ?? terminal.tick, rawXp: delta, products: productUnits });
                    uncertainBonus = false;
                }
                let melted = false;
                if (bonus) {
                    const delta = smeltBonusRawXp(bonus);
                    const expected = before.map(i => ({ ...i }));
                    for (const ingredient of r.ingredients) {
                        let left = ingredient.units;
                        for (const row of expected) {
                            if (row.id === ingredient.id) {
                                const n = Math.min(left, row.count);
                                row.count -= n;
                                left -= n;
                            }
                        }
                    }
                    expected.push({ id: r.product, count: 1 });
                    if (effect.kind !== 'made' || !packSame(inv(), expected) || xp() - beforeXp < Math.floor(delta / 10) || xp() - beforeXp > Math.ceil(delta / 10)) {
                        throw Error('smelt bonus paid output/whole-pack/XP unknown');
                    }
                    if (bonus.kind === 'forging' && !sameWear(wear(), beforeWear)) {
                        if (!await waitUntil(s, () => meltMessage(), { timeoutTicks: 2 }) || !sameWear(wear(), beforeWear.filter(i => i.slot !== 12))) {
                            throw Error('smelt ring debit without exact fresh melt receipt');
                        }
                        melted = true;
                    } else if (!sameWear(wear(), beforeWear) || meltMessage()) {
                        throw Error('smelt bonus equipment receipt mismatch');
                    }
                    bonusRawXp += delta;
                    if (xp() - xp0 < Math.floor(bonusRawXp / 10) || xp() - xp0 > Math.ceil(bonusRawXp / 10)) {
                        throw Error('smelt cumulative bonus XP mismatch');
                    }
                    if (melted) ringBreaks++;
                    uncertainBonus = false;
                }
                if (effect.kind === 'none') {
                    if (route || !sent.success || ++misses >= 3) throw Error('no smelt progress: unchanged recipe after bounded attempts');
                } else {
                    misses = 0;
                    consumedOre++;
                    made += effect.made;
                    if (effect.kind === 'loss') {
                        losses++;
                        if (!ironLoss()) throw Error('iron impurity loss message unobserved');
                    }
                }
                if (route) uncertainBonus = false;
                if (melted) break;
            }
        }
        if (made >= o.maximum) stop = 'target';
    } catch (error) {
        failure = 'no smelt progress: ' + String(error);
    } finally {
        try {
            if (!uncertainBonus && !ended && !died && owner.cleanup()) {
                if (bonus || route || cannon) bonusDeadline = s.tick() + 160;
                if (s.sdk.getDialog()?.isOpen) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    if (!await waitUntil(s, () => !s.sdk.getDialog()?.isOpen, { timeoutTicks: 5 })) {
                        throw Error('smelt final dialog close unobserved');
                    }
                }
                if (arrival || crossed) {
                    await bank(false, true);
                    await restoreBonus();
                } else if (entry.fare) {
                    if (!near(3253, 3420, 5)) {
                        for (const point of [...passed].reverse()) if (!await recover(point.x, point.z, true)) throw Error('smelt entry retreat incomplete');
                        if (!await recover(entryBank.x, entryBank.z, true)) throw Error('smelt entry bank retreat incomplete');
                    }
                    if (!state()?.bank.isOpen) await observeBank();
                }
            }
        } catch (error) {
            failure = failure ? failure + '; final bank: ' + String(error) : 'no smelt progress: final bank: ' + String(error);
        }
        off();
        bonusInputGuard = () => {};
        owner.release();
    }
    if (travel) travelTicks = s.tick() - start;
    const finalObservation = s.bankObservation?.();
    const final = initial ? totals() : new Map<number, number>();
    const banked = initial && finalObservation ? (final.get(r.product) ?? 0) - (initial.get(r.product) ?? 0) - held(r.product) : null;
    const preserved = [...kit].every(([id, n]) => id === 995 || held(id) === n - superheatSpent(id));
    const allIds = new Set([...(initial?.keys() ?? []), ...final.keys()]);
    const conserved =
        initial && lastBank
            ? [...allIds].every(id => {
                  const ingredient = r.ingredients.find(i => i.id === id);
                  const expected =
                      (initial!.get(id) ?? 0) +
                      (id === r.product ? made * productUnits : 0) -
                      (ingredient ? consumedOre * ingredient.units : 0) -
                      (id === 995 ? coinsSpent : 0) -
                      (id === 2568 ? ringBreaks : 0) -
                      superheatSpent(id);
                  return (final.get(id) ?? 0) === expected;
              })
            : null;
    const reserveMet = finalObservation
        ? r.ingredients.every(i => count(finalObservation.items, i.id) >= (reserved[i.id] ?? 0)) &&
          (!shilo || (final.get(995) ?? 0) >= route!.coinReserve!) &&
          (!bonus || bonus.kind !== 'forging' || count(finalObservation.items, 2568) >= bonus.ringReserve)
        : null;
    if (!failure && o.mode === 'exact' && made !== o.maximum) failure = `no smelt progress: exact target unmet ${made}/${o.maximum} (${stop})`;
    if (!failure && made === 0) failure = `no smelt progress: zero observed bars (${stop})`;
    if (cannon) gearRestored = sameWear(wear(), originalWear) && (r.tools ?? []).every(id => held(id) === (kit.get(id) ?? 0));
    if (!failure && (banked !== made * productUnits || !conserved || !preserved || !reserveMet || !gearRestored)) {
        failure = 'no smelt progress: final bank/asset/reserve acceptance unproved';
    }
    const ok =
        owner.own() &&
        !failure &&
        !ended &&
        !died &&
        !o.stop?.() &&
        hpMin >= 7 &&
        made > 0 &&
        xp() > xp0 &&
        near(bankSite.x, bankSite.z) &&
        banked === made * productUnits &&
        preserved &&
        conserved === true &&
        reserveMet === true &&
        [...toDeposit].every(id => held(id) === 0) &&
        (o.mode === 'best-effort' || made === o.maximum);
    return {
        ok: ok && gearRestored && !uncertainBonus,
        bar: o.bar,
        mode: o.mode,
        target: o.maximum,
        targetMet: made === o.maximum,
        ticks: s.tick() - start,
        entry: entry.name,
        travelTicks,
        coinsSpent,
        initialCoins: initial?.get(995) ?? 0,
        finalCoins: final.get(995) ?? 0,
        made,
        banked,
        consumedOre,
        losses,
        attempts,
        xpGain: xp() - xp0,
        preserved,
        conserved,
        reserveMet,
        hpMin,
        died,
        stop,
        failure,
        ...(cannon ? { products: made * productUnits, productUnits, cannonRawXp, cannonReceipts, gearRestored, deferred: uncertainBonus } : {}),
        ...(bonus ? { bonusGear: bonus, bonusRawXp, ringBreaks, ringsUsed, gearRestored, deferred: uncertainBonus } : {}),
        ...(route ? { route, deferred: uncertainBonus, ...(shilo ? { accessReceipts, shiloEntries } : {}) } : {}),
        nextConsumer: 'Smithing progression; measure iron-tip/ammo conversion before more surplus mining',
    };
}

// ---- Cannonballs (microbot-a-cannonballs.ts) ----

export const CANNON = { bar: 2353, ball: 2, mould: 4, level: 35, perBar: 4, bank: { x: 3269, z: 3167 }, furnace: { x: 3274, z: 3186 } } as const;

export function cannonballEffect(before: Stock, after: Stock, xp0: number, xp1: number) {
    const ids = new Set([...before, ...after].map(i => i.id));
    if ([...ids].every(id => count(before, id) === count(after, id)) && xp0 === xp1) return 'none';
    return xp1 > xp0 && [...ids].every(id => count(after, id) - count(before, id) === (id === CANNON.bar ? -1 : id === CANNON.ball ? 4 : 0))
        ? 'made'
        : 'invalid';
}

export type CannonballOrder = { bars: number; cap: number; stop?: () => boolean; xpRate?: number; reserve?: number; route?: SmeltLocalRoute; nearest?: boolean };

export async function runCannonballs(s: Session, o: CannonballOrder, io?: Parameters<typeof runSmeltBatch>[2]) {
    if (!Number.isSafeInteger(o.bars) || o.bars < 1 || o.bars > 100000 || !Number.isSafeInteger(o.cap) || o.cap < 1 || o.cap > 10000) {
        throw Error('invalid cannonball batch');
    }
    const p = s.sdk.getState()?.player;
    if (!p) throw Error('stage cannonballs with observed player');
    const r = await runSmeltBatch(
        s,
        { bar: 'cannonballs', maximum: o.bars, cap: o.cap, mode: 'exact', reserve: o.reserve ?? 0, xpRate: o.xpRate ?? 1, route: o.route, nearest: o.nearest, stop: o.stop },
        io,
    );
    return { ...r, bars: r.made, balls: r.made * CANNON.perBar, xp: r.xpGain };
}

// ---- Smelt Bars & Bronze (smelt-bars.ts) ----

const FURNACE_SPOT = { x: 3274, z: 3186 };
const BANK_SPOT = { x: 3269, z: 3167 };

export function smeltBonusFromEnv(env: Record<string, string | undefined>): SmeltBonusGear | undefined {
    const kind = env.SMELT_BONUS_GEAR;
    if (kind === undefined) return undefined;
    const xpRate = Number(env.SMELT_XP_RATE ?? 25);
    if (kind === 'goldsmith') return { kind, xpRate };
    if (kind === 'forging') return { kind, xpRate, maximumRings: Number(env.MAX_RINGS), ringReserve: Number(env.RING_RESERVE) };
    throw Error('SMELT_BONUS_GEAR must be goldsmith or forging');
}

export function smeltRouteFromEnv(env: Record<string, string | undefined>): SmeltLocalRoute | undefined {
    if (env.SMELT_NEAREST !== undefined && !['0', '1'].includes(env.SMELT_NEAREST)) throw Error('SMELT_NEAREST must be0or1');
    if (env.SMELT_NEAREST === '1' && env.SMELT_ROUTE_JSON !== undefined) throw Error('nearest and explicit smelt routes are mutually exclusive');
    const text = env.SMELT_ROUTE_JSON;
    if (text === undefined) return undefined;
    if (text.length > 4096) throw Error('local smelt route JSON too large');
    return validateSmeltRoute(JSON.parse(text));
}

type BronzeState = { copper: number; tin: number; bars: number; xp: number };

export function planBronze(copper: number, tin: number, freeSlots: number, maximum: number, reserve: number) {
    for (const n of [copper, tin, freeSlots, maximum, reserve]) if (!Number.isSafeInteger(n) || n < 0) throw new Error('invalid bronze bound');
    return productionBatch(
        [
            { id: 436, available: copper, reserved: reserve, units: 1, stackable: false },
            { id: 438, available: tin, reserved: reserve, units: 1, stackable: false },
        ],
        freeSlots,
        maximum,
        'best-effort',
    ).planned;
}

export function bronzeProgress(before: BronzeState, after: BronzeState) {
    const n = after.bars - before.bars;
    return n > 0 && before.copper - after.copper === n && before.tin - after.tin === n && after.xp > before.xp ? n : 0;
}

// runBronze serves only an account that starts at the Al Kharid bank, and it does not travel. An account anywhere else
// smelts bronze through runSmeltBatch, which walks to that bank first.
export async function bronzeStartsStaged(s: Session): Promise<boolean> {
    await waitUntil(s, () => !!s.sdk.getState()?.player, { timeoutTicks: 15 });
    const p = s.sdk.getState()?.player;
    return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - BANK_SPOT.x), Math.abs(p.worldZ - BANK_SPOT.z)) <= 5;
}

export async function runBronze(
    raw: Session,
    options: { maximum: number; reserve: number; cap: number; mode?: 'exact' | 'best-effort'; stop?: () => boolean; keepPattern?: string },
    io?: { walk: (x: number, z: number) => Promise<boolean> },
) {
    const owner = smeltOwnedSession(raw, options.stop);
    const s = owner.session;
    for (const n of [options.maximum, options.reserve, options.cap]) if (!Number.isSafeInteger(n) || n < 0) throw new Error('invalid bronze options');
    if (options.maximum < 1 || options.cap < 1) throw new Error('positive MAX_MAKE and CAP required');
    const ready = await waitUntil(
        s,
        () => owner.stopped() || ((s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0 && (s.sdk.getSkill('Smithing')?.baseLevel ?? 0) > 0),
        { timeoutTicks: 15 },
    );
    if (!ready || owner.stopped()) throw new Error('bronze initial skills not ready');
    const inv = () => s.sdk.getInventory();
    const bankItems = () => s.sdk.getState()?.bank?.items ?? [];
    const cnt = (items: { id: number; count: number }[], id: number) => countById(items, id);
    const state = (): BronzeState => ({ copper: cnt(inv(), 436), tin: cnt(inv(), 438), bars: cnt(inv(), 2349), xp: s.sdk.getSkillXp('Smithing') ?? 0 });
    const p0 = { ...s.sdk.getState()!.player! };
    const t0 = s.tick();
    const xp0 = state().xp;
    if (p0.level !== 0 || Math.max(Math.abs(p0.worldX - BANK_SPOT.x), Math.abs(p0.worldZ - BANK_SPOT.z)) > 5) {
        throw new Error('bronze requires staged Al Kharid bank entry');
    }
    let died = false;
    let ended = false;
    let hpMin = s.sdk.getSkill('Hitpoints')!.level;
    let made = 0;
    let attempts = 0;
    let failed = 0;
    let failure = '';
    void s.ended.then(() => { ended = true; });
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player;
        hpMin = Math.min(hpMin, s.sdk.getSkill('Hitpoints')?.level ?? hpMin);
        if (!owner.own() || p?.isDead || hpMin <= 0 || (p?.respawnCount ?? 0) > (p0.respawnCount ?? 0) || (p0.lifeId !== undefined && (p?.lifeId ?? p0.lifeId) !== p0.lifeId)) {
            died = true;
        }
    });
    const keep = new RegExp(options.keepPattern ?? process.env.KEEP ?? '^(knife|shrimps|bread|shears|.*pickaxe|coins)$', 'i');
    const protectedKit = new Map<number, number>();
    for (const i of inv()) if (keep.test(i.name)) protectedKit.set(i.id, (protectedKit.get(i.id) ?? 0) + i.count);
    const over = () => owner.stopped() || ended || died || hpMin < 7 || s.tick() - t0 >= options.cap;
    let cachedWalker: Promise<PathDeps> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    const walk = async (x: number, z: number, cleanup = false, earlyStop?: () => boolean) => {
        if (!owner.own() || (!cleanup && over())) throw Error('bronze original walk stopped');
        if (earlyStop?.()) return;
        if (io) {
            if (
                !(await io.walk(x, z)) ||
                !owner.own() ||
                s.sdk.getState()?.player?.level !== 0 ||
                Math.max(Math.abs((s.sdk.getState()?.player?.worldX ?? NaN) - x), Math.abs((s.sdk.getState()?.player?.worldZ ?? NaN) - z)) > 2
            ) {
                throw Error('bronze test/declared walk unconfirmed');
            }
            return;
        }
        const r = await walkPath(await getWalker(), [{ x, z, tol: 2 }], { maxTicks: 80, stop: () => !owner.own() || ended || died || (!cleanup && over()) || Boolean(earlyStop?.()) });
        if (!r.ok && !earlyStop?.()) throw new Error(`bronze walk ${r.detail}`);
    };
    const open = async (cleanup = false) => {
        if (!io && await tryDirectBankOpen(s, { ...BANK_SPOT, level: 0 }, {
            boundsRadius: 2,
            rangeRadius: 14,
            requireObservation: false,
            stop: () => ended || died || (!cleanup && over()),
            timeoutTicks: 20,
        })) {
            return;
        }
        if (hasDirectChannel(s)) {
            if (!(await ensureFreshBankOpen(s, { stop: () => ended || died || (!cleanup && over()), timeoutTicks: 6 })).ok) throw new Error('bronze bank open failed');
            return;
        }
        if (!(await s.bot.openBank()).success) throw new Error('bronze bank open failed');
        if (!s.sdk.getState()?.bank?.isOpen) await waitUntil(s, () => over() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 5 });
    };
    const deposit = async (ids: number[]) => {
        const unique = [...new Set(ids)];
        if (hasDirectChannel(s)) {
            if (unique.length) {
                const res = await depositItemsBatchFast(s, unique.map(id => ({ id, amount: -1 })), { stop: over, timeoutTicks: 6 });
                if (!res.ok) throw new Error(`bronze deposit failed id=${unique.find(id => cnt(inv(), id) > 0) ?? unique[0]}`);
            }
            return;
        }
        for (const id of unique) {
            const item = inv().find(i => i.id === id);
            if (item) {
                const r = await s.bot.depositItem(item, -1);
                if (!r.success) throw new Error(`bronze deposit failed id=${id}`);
            }
        }
        if (unique.some(id => cnt(inv(), id) > 0)) {
            await waitUntil(s, () => over() || unique.every(id => cnt(inv(), id) === 0), { timeoutTicks: 3 });
        }
    };
    let initialCopper = 0;
    let initialTin = 0;
    let initialBars = 0;
    let planned = 0;
    let finalCopper = 0;
    let finalTin = 0;
    let finalBars = 0;
    let banked = 0;
    const bronzeMode = options.mode ?? 'exact';
    try {
        await open();
        await deposit(inv().filter(i => !keep.test(i.name)).map(i => i.id));
        initialCopper = cnt(bankItems(), 436);
        initialTin = cnt(bankItems(), 438);
        initialBars = cnt(bankItems(), 2349);
        planned = planBronze(initialCopper, initialTin, 28 - inv().length, options.maximum, options.reserve);
        if (bronzeMode === 'best-effort' ? planned < 1 : planned < options.maximum) {
            throw new Error(`bronze input insufficient planned=${planned} target=${options.maximum}`);
        }
        const freeSlots = 28 - inv().length;
        if (hasDirectChannel(s)) {
            const wRes = await withdrawItemsBatchFast(
                s,
                [
                    { id: 436, amount: planned, name: /^Copper ore$/i },
                    { id: 438, amount: planned, name: /^Tin ore$/i, fillAllIfFreeSlotsMatch: planned === freeSlots - planned && planned > 0 },
                ],
                { stop: over, timeoutTicks: 6 },
            );
            if (!wRes.ok || cnt(inv(), 436) !== planned || cnt(inv(), 438) !== planned) {
                throw new Error(`bronze partial withdrawal id=${cnt(inv(), 436) !== planned ? 436 : 438}`);
            }
        } else {
            for (const [id, name] of [[436, 'Copper ore'], [438, 'Tin ore']] as const) {
                await s.bot.withdrawItem(new RegExp(`^${name}$`, 'i'), planned);
                if (cnt(inv(), id) !== planned) throw new Error(`bronze partial withdrawal id=${id}`);
            }
        }
        if (!hasDirectChannel(s)) {
            await s.bot.closeBank();
        }
        await walk(FURNACE_SPOT.x, FURNACE_SPOT.z);
        while (made < planned && !over()) {
            const d = s.sdk.getDialog();
            if (d?.isOpen) {
                if (d.options.length === 1 && /continue/i.test(d.options[0]!.text)) {
                    if (!hasDirectChannel(s) || s.sdk.getState()?.modalOpen || s.sdk.getState()?.interface?.isOpen) {
                        await s.sdk.sendClickDialog(d.options[0]!.index);
                        await waitUntil(s, () => !s.sdk.getDialog()?.isOpen || over(), { timeoutTicks: 2 });
                        continue;
                    }
                } else {
                    throw new Error('unexpected bronze dialog');
                }
            }
            const furnace = s.sdk.findNearbyLoc(/^furnace$/i);
            const ore = inv().find(i => i.id === 436);
            if (!furnace || !ore) throw new Error('bronze furnace/copper unavailable');
            const before = state();
            attempts++;
            await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
            await waitUntil(s, () => bronzeProgress(before, state()) > 0 || over(), { timeoutTicks: 8 });
            const gained = bronzeProgress(before, state());
            if (gained) {
                made += gained;
                failed = 0;
            } else {
                console.log(`WARN bronze no-progress attempt=${attempts} state=${JSON.stringify(state())}`);
                if (++failed >= 3) throw new Error('no smelting progress: three attempts');
                await waitTicks(s, 1);
            }
        }
        if (made !== planned) failure = 'bronze stopped before target';
    } catch (e) {
        failure = String(e);
    } finally {
        try {
            if (!ended && !died && owner.cleanup()) {
                const d = s.sdk.getDialog();
                if (d?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                if (!io && hasDirectChannel(s)) {
                    if (!await tryDirectBankOpen(s, { ...BANK_SPOT, level: 0 }, { boundsRadius: 2, rangeRadius: 14, requireObservation: false, stop: () => ended || died, timeoutTicks: 20 })) {
                        await walk(BANK_SPOT.x, BANK_SPOT.z, true, () => !!pickDirectSmithBankLoc(s.sdk.getState()?.nearbyLocs, { ...BANK_SPOT, level: 0 }, s.sdk.getState()?.player));
                        await open(true);
                    }
                } else {
                    await walk(BANK_SPOT.x, BANK_SPOT.z, true);
                    await open(true);
                }
                await deposit([436, 438, 2349]);
                finalCopper = cnt(bankItems(), 436);
                finalTin = cnt(bankItems(), 438);
                finalBars = cnt(bankItems(), 2349);
                banked = finalBars - initialBars;
                console.log('BRONZE_BANK ' + JSON.stringify({ bank: bankItems(), inventory: inv() }));
                await s.bot.closeBank();
            }
        } catch (e) {
            failure ||= `bronze final bank failed: ${String(e)}`;
        }
        off();
        owner.release();
    }
    const preserved = [...protectedKit].every(([id, n]) => cnt(inv(), id) === n);
    const xpGain = state().xp - xp0;
    const reserveMet = finalCopper >= options.reserve && finalTin >= options.reserve;
    const conserved = initialCopper - finalCopper === made && initialTin - finalTin === made;
    const ok =
        owner.own() &&
        !owner.stopped() &&
        !failure &&
        !died &&
        !ended &&
        hpMin >= 7 &&
        (bronzeMode === 'best-effort' ? planned >= 1 && made === planned : made === options.maximum) &&
        banked === made &&
        xpGain > 0 &&
        preserved &&
        reserveMet &&
        conserved &&
        [436, 438, 2349].every(id => cnt(inv(), id) === 0);
    const result = { ok, ticks: s.tick() - t0, made, banked, planned, attempts, xpGain, initialCopper, initialTin, initialBars, finalCopper, finalTin, finalBars, preserved, reserveMet, conserved, hpMin, died, failure };
    console.log('BRONZE_RESULT ' + JSON.stringify(result));
    return result;
}

// ---- Anvil Smithing (smith-batch.ts) ----

export const HAMMER = 2347;
export const SMITHING_INTERFACE = 994;
export const TOLL_GUARD_EAST = 926;
// smithing.rs2 [proc,smithing_anvil]: p_delay(1) (2t) before inv_del/inv_add, then p_delay(2) (3t) after.
export const SMITH_ITEM_CYCLE_TICKS = 5;
export const SMITH_POST_DELAY_TICKS = 3;

export function smithBatchTimeoutTicks(count: number, margin = 4): number {
    return Math.max(1, count) * SMITH_ITEM_CYCLE_TICKS + margin;
}

// Pinned content/pack/obj.pack IDs for PvP rune gear & arrowtips (verified via smithRecipe).
export const RUNE_PVP_SMITH_PRODUCTS = {
    rune_arrowtips: 44,
    rune_scimitar: 1333,
    rune_full_helm: 1163,
    rune_chainbody: 1113,
    rune_kiteshield: 1201,
    rune_platelegs: 1079,
} as const;

// Choose Make 10 (op 3), Make 5 (op 2), or Make 1 (op 1) from smithing.rs2 inv_button1/2/3 to avoid
// re-opening the anvil interface on every single item in large batches.
export function smithBatchClickOption(
    remaining: number,
    packCanMake: number,
    allowMulti = true,
): { option: 1 | 2 | 3; count: number } {
    const cap = Math.max(0, Math.min(remaining, packCanMake));
    if (allowMulti && cap >= 10) return { option: 3, count: 10 };
    if (allowMulti && cap >= 5) return { option: 2, count: 5 };
    return { option: 1, count: Math.min(1, cap) };
}

export function planSmithLoad(r: SmithRecipe, bank: Stock, freeSlots: number, maximum: number, reserve: number) {
    return productionBatch([{ id: r.bar, available: count(bank, r.bar), reserved: reserve, units: r.bars, stackable: false }], freeSlots, maximum, 'best-effort');
}

export function smithEffect(r: SmithRecipe, before: Stock, after: Stock, xpBefore: number, xpAfter: number) {
    const debit = count(before, r.bar) - count(after, r.bar);
    const made = count(after, r.product) - count(before, r.product);
    if (debit === 0 && made === 0 && xpAfter === xpBefore) return 0;
    if (debit === r.bars && made === r.amount && xpAfter > xpBefore) return 1;
    throw Error('smith bar/product/XP mismatch');
}

export function smithMultiEffect(r: SmithRecipe, before: Stock, after: Stock, xpBefore: number, xpAfter: number) {
    const debit = count(before, r.bar) - count(after, r.bar);
    const made = count(after, r.product) - count(before, r.product);
    if (debit === 0 && made === 0 && xpAfter === xpBefore) return 0;
    if (debit > 0 && debit % r.bars === 0) {
        const units = debit / r.bars;
        if (made === units * r.amount && xpAfter > xpBefore) return units;
    }
    throw Error('smith bar/product/XP mismatch');
}

export const VARROCK_WEST_NORTH_ANVIL = { x: 3188, z: 3426, level: 0 } as const;
export const VARROCK_WEST_NORTH_ANVIL_STAND = { x: 3187, z: 3426, level: 0 } as const;

/** An anvil other than Varrock West's, with the bank the batch uses (for example Doric's anvil from Falador). */
export interface SmithSite {
    name: string;
    bank: { x: number; z: number };
    anvil: { id: number; x: number; z: number };
    stand: { x: number; z: number };
}

export function validateSmithSite(site: SmithSite): SmithSite {
    const point = (p: { x: number; z: number } | undefined) => !!p && [p.x, p.z].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 16383);
    if (
        !site ||
        typeof site.name !== 'string' ||
        !/^[a-z0-9-]{1,32}$/.test(site.name) ||
        !point(site.bank) ||
        !point(site.anvil) ||
        !point(site.stand) ||
        !Number.isSafeInteger(site.anvil.id) ||
        Math.max(Math.abs(site.anvil.x - site.stand.x), Math.abs(site.anvil.z - site.stand.z)) > 1 ||
        Math.max(Math.abs(site.bank.x - site.stand.x), Math.abs(site.bank.z - site.stand.z)) > 160
    ) {
        throw Error('invalid finite smith site: name, bank, anvil {id,x,z} and a stand beside the anvil within 160 tiles of the bank');
    }
    return { name: site.name, bank: { x: site.bank.x, z: site.bank.z }, anvil: { id: site.anvil.id, x: site.anvil.x, z: site.anvil.z }, stand: { x: site.stand.x, z: site.stand.z } };
}

export function smithSiteFromEnv(env: Record<string, string | undefined>): SmithSite | undefined {
    const text = env.SMITH_SITE_JSON;
    if (text === undefined || text === '') return undefined;
    if (text.length > 1024) throw Error('smith site JSON too large');
    return validateSmithSite(JSON.parse(text));
}

export interface NearbyAnvilCandidate {
    id?: number;
    name: string;
    x: number;
    z: number;
    level?: number;
    distance: number;
    reachable?: boolean;
}

/** Pick the best reachable anvil near `from`, avoiding Varrock West's partitioned south anvil `(3188,3421)` when a north anvil is available. */
export function pickNearestAnvilLoc<T extends NearbyAnvilCandidate>(
    nearbyLocs: readonly T[] | undefined,
    from?: { worldX: number; worldZ: number; level?: number } | null,
): T | undefined {
    const level = from?.level ?? 0;
    const fx = from?.worldX;
    const fz = from?.worldZ;
    const candidates = (nearbyLocs ?? []).filter(
        l =>
            (l.id === 2783 || /^anvil$/i.test(l.name)) &&
            (l.level ?? level) === level &&
            l.reachable !== false &&
            l.distance <= 14,
    );
    if (!candidates.length) return undefined;
    const inVarrockWest = !!from && level === 0 && from.worldX >= 3180 && from.worldX <= 3192 && from.worldZ >= 3420 && from.worldZ <= 3448;
    candidates.sort((a, b) => {
        if (inVarrockWest) {
            const northA = a.z >= 3424 ? 0 : 1;
            const northB = b.z >= 3424 ? 0 : 1;
            if (northA !== northB) return northA - northB;
            const prefA = a.x === VARROCK_WEST_NORTH_ANVIL.x && a.z === VARROCK_WEST_NORTH_ANVIL.z ? 0 : 1;
            const prefB = b.x === VARROCK_WEST_NORTH_ANVIL.x && b.z === VARROCK_WEST_NORTH_ANVIL.z ? 0 : 1;
            if (prefA !== prefB) return prefA - prefB;
        }
        if (a.distance !== b.distance) return a.distance - b.distance;
        if (fx !== undefined && fz !== undefined) {
            const manhA = Math.abs(a.x - fx) + Math.abs(a.z - fz);
            const manhB = Math.abs(b.x - fx) + Math.abs(b.z - fz);
            if (manhA !== manhB) return manhA - manhB;
        }
        return b.z - a.z || a.x - b.x;
    });
    return candidates[0];
}

/** Pick the closest reachable bank booth/chest near `bankSite` keeping stand tiles within tolerance. */
export function pickDirectSmithBankLoc<
    T extends { name: string; x: number; z: number; level: number; distance: number; reachable?: boolean; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
>(
    nearbyLocs: readonly T[] | undefined,
    bankSite: { x: number; z: number; level?: number },
    from?: { worldX: number; worldZ: number; level?: number } | null,
): { loc: T; op: { text: string; opIndex: number } } | undefined {
    return pickNearestDirectBankLoc(
        nearbyLocs,
        { x: bankSite.x, z: bankSite.z, level: bankSite.level ?? 0 },
        from,
        { boundsRadius: 2, rangeRadius: 14 },
    );
}

export async function runSmithBatch(
    s: Session,
    o: { product: number; cap: number; maximum: number; reserve: number; stop?: () => boolean; allowNativeQuestProbe?: boolean; site?: SmithSite },
    io?: { walk: (x: number, z: number) => Promise<boolean>; recover?: (x: number, z: number) => Promise<boolean> },
) {
    if (![o.product, o.cap, o.maximum, o.reserve].every(Number.isSafeInteger) || o.cap < 1 || o.maximum < 1 || o.reserve < 0) {
        throw Error('invalid finite smith order');
    }
    const site = o.site ? validateSmithSite(o.site) : undefined;
    // The bank of the batch: the site's, or Varrock West (reached from Al Kharid or Varrock East by the staging corridor).
    const SMITH_BANK = site?.bank ?? CATALOG_SMITH_BANK;
    const r = smithRecipe(o.product);
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => count(inv(), id);
    const xp = () => s.sdk.getSkillXp('Smithing') ?? 0;
    if (o.allowNativeQuestProbe !== undefined && typeof o.allowNativeQuestProbe !== 'boolean') {
        throw Error('invalid native quest admission option');
    }
    const allowNativeQuestProbe = o.allowNativeQuestProbe ?? process.env.SMITH_NATIVE_QUEST_PROBE === '1';
    let nativeQuestAdmission = false;
    const ready = await waitUntil(s, () => !!state()?.player && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0 && (s.sdk.getSkill('Smithing')?.baseLevel ?? 0) > 0, {
        timeoutTicks: 15,
    });
    if (!ready) throw Error('smith entry state unobserved');
    const p0 = state()!.player!;
    const start = s.tick();
    const xp0 = xp();
    const level = s.sdk.getSkill('Smithing')!.baseLevel;
    const material = new Set([r.bar, r.product]);
    const kit = new Map<number, number>();
    for (const i of inv()) if (!material.has(i.id)) kit.set(i.id, (kit.get(i.id) ?? 0) + i.count);
    let ended = false;
    let died = false;
    let hpMin = s.sdk.getSkill('Hitpoints')!.level;
    let made = 0;
    let attempts = 0;
    let misses = 0;
    let failure = '';
    let stop = 'cap';
    let entry = '';
    const hpStart = hpMin;
    void s.ended.then(() => { ended = true; });
    const off = s.onTick(() => {
        const p = state()?.player;
        hpMin = Math.min(hpMin, s.sdk.getSkill('Hitpoints')?.level ?? hpMin);
        died ||= hpMin <= 0 || (!!p && (p.isDead || (p.respawnCount ?? 0) > (p0.respawnCount ?? 0) || (p0.lifeId !== undefined && p.lifeId !== p0.lifeId)));
    });
    const over = () => ended || died || hpMin < 7 || !!o.stop?.() || s.tick() - start >= o.cap;
    const near = (x: number, z: number, tol = 3) => {
        const p = state()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
    };
    let travel = false;
    let travelTicks = 0;
    let coinsSpent = 0;
    let arrival = false;
    let hammerWithdrawn = false;
    let smithDelayUntil = -1;
    let cachedWalker: Promise<PathDeps> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    const waitSmithDelay = async (cleanup = false) => {
        while (s.tick() < smithDelayUntil && !ended && !died && (cleanup || !over())) {
            const d = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting && (d.options.length === 0 || (d.options.length === 1 && /continue/i.test(d.options[0]!.text)))) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            await waitTicks(s, 1);
        }
    };
    const recover = async (x: number, z: number) => {
        if (over()) return false;
        if (io) return !!io.recover && (await io.recover(x, z)) && near(x, z);
        const ac = new AbortController();
        const began = s.tick();
        const budget = Math.min(160, Math.max(1, o.cap - (s.tick() - start)));
        const stopRecovery = s.onTick(() => {
            if (over() || s.tick() - began >= budget) ac.abort('smith recovery deadline/stop');
        });
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const result = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { maxRetriesPerLeg: 1, legTimeoutTicks: budget, signal: ac.signal });
            return result.ok && near(x, z);
        } finally {
            setLedgerPhase(s, prevPhase);
            stopRecovery();
        }
    };
    const walk = async (x: number, z: number, cleanup = false, earlyStop?: () => boolean) => {
        if (earlyStop?.()) return true;
        if (io) return (await io.walk(x, z)) && near(x, z);
        const walker = await getWalker();
        const plan = walker.plan;
        const tol = 1;
        const inside = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - x), Math.abs(t.z - z)) <= tol;
        const checkedWalker = {
            ...walker,
            plan: (lvl: number, from: { x: number; z: number }, to: { x: number; z: number }, avoid?: readonly { x: number; z: number }[]) => {
                const path = plan(lvl, from, to, avoid);
                if (!inside(path.at(-1) ?? from)) throw Error('smith incomplete corridor plan');
                return path;
            },
        };
        const result = await walkPath(checkedWalker, [{ x, z, tol }], {
            maxTicks: Math.min(160, cleanup ? 160 : Math.max(1, o.cap - (s.tick() - start))),
            stop: () => ended || died || hpMin < 7 || (!cleanup && over()) || (travel && (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpStart) || Boolean(earlyStop?.()),
        });
        return (result.ok && near(x, z)) || Boolean(earlyStop?.());
    };
    const leg = async (x: number, z: number) => {
        if (over()) throw Error('smith staging stopped');
        let reached = false;
        let detail = '';
        try {
            reached = await walk(x, z);
        } catch (error) {
            detail = String(error);
        }
        if (!reached && !await recover(x, z)) throw Error(`smith staging corridor incomplete at ${x},${z}${detail ? ': ' + detail : ''}`);
    };
    let lastBank: Stock | undefined;
    const bankRows = () => {
        const observed = s.bankObservation?.();
        if (observed) lastBank = observed.items.map(i => ({ id: i.id, count: i.count }));
        return lastBank ?? [];
    };
    const totals = () => {
        const m = new Map<number, number>();
        for (const i of [...inv(), ...s.sdk.getEquipment(), ...bankRows()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    let initial: Map<number, number> | undefined;
    let closingBankTick = -1;
    const openBank = async (cleanup = false, targetBank: { x: number; z: number; level?: number } = { ...SMITH_BANK, level: 0 }) => {
        if (closingBankTick === s.tick()) {
            await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 });
        }
        if (state()?.bank.isOpen && s.bankObservation?.()) return;
        if (!io && await tryDirectBankOpen(s, targetBank, {
            boundsRadius: 2,
            rangeRadius: 14,
            stop: () => ended || died || (!cleanup && over()),
            timeoutTicks: 20,
        })) {
            return;
        }
        const generation = s.bankObservation?.()?.generation ?? -1;
        if (!(await s.bot.openBank()).success || !await waitUntil(s, () => !!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation, { timeoutTicks: 10 })) {
            throw Error('smith bank observation unready');
        }
    };
    const reachAndOpenVarrockWestBank = async (cleanup = false) => {
        if (hasDirectChannel(s)) await waitSmithDelay(cleanup);
        if (closingBankTick === s.tick()) {
            await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 });
        }
        if (!io && hasDirectChannel(s)) {
            if (state()?.bank.isOpen && s.bankObservation?.()) return;
            const target = { ...SMITH_BANK, level: 0 };
            if (await tryDirectBankOpen(s, target, {
                boundsRadius: 2,
                rangeRadius: 14,
                stop: () => ended || died || (!cleanup && over()),
                timeoutTicks: 20,
            })) {
                return;
            }
            if (!near(SMITH_BANK.x, SMITH_BANK.z, 2)) {
                if (!await walk(SMITH_BANK.x, SMITH_BANK.z, cleanup, () => !!pickDirectSmithBankLoc(state()?.nearbyLocs, target, state()?.player))) {
                    throw Error(cleanup ? 'smith final bank route incomplete' : 'smith bank route incomplete');
                }
                if (await tryDirectBankOpen(s, target, {
                    boundsRadius: 2,
                    rangeRadius: 14,
                    stop: () => ended || died || (!cleanup && over()),
                    timeoutTicks: 20,
                })) {
                    return;
                }
            }
        }
        if (!near(SMITH_BANK.x, SMITH_BANK.z, 2) && !await walk(SMITH_BANK.x, SMITH_BANK.z, cleanup)) {
            throw Error(cleanup ? 'smith final bank route incomplete' : 'smith bank route incomplete');
        }
        await openBank(cleanup, { ...SMITH_BANK, level: 0 });
    };
    const withdraw = async (id: number, amount: number) => {
        const item = state()?.bank.items.find(i => i.id === id);
        const before = held(id);
        if (!item) throw Error('smith withdrawal unobserved ' + id);
        if (hasDirectChannel(s)) {
            const free = Math.max(0, 28 - inv().length);
            const res = await withdrawItemsBatchFast(
                s,
                [{ id, amount, name: item.name, fillAllIfFreeSlotsMatch: amount >= free && id !== 2347 }],
                { timeoutTicks: 8 },
            );
            if (!res.ok || held(id) !== before + amount) throw Error('smith withdrawal unobserved ' + id);
            return;
        }
        if (!(await s.bot.withdrawItem(item, amount, { asNote: false })).success || !await waitUntil(s, () => held(id) === before + amount, { timeoutTicks: 8 })) {
            throw Error('smith withdrawal unobserved ' + id);
        }
    };
    const closeBank = async (beforeWalk = false) => {
        if (beforeWalk && hasDirectChannel(s)) {
            closingBankTick = s.tick();
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            return;
        }
        if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => !state()?.bank.isOpen, { timeoutTicks: 5 })) {
            throw Error('smith bank close unobserved');
        }
    };
    const depositMaterial = async (extra: number[] = []) => {
        if (hasDirectChannel(s)) {
            const ids = [...new Set([...material, ...extra].filter(id => held(id) > 0 && id !== 995))];
            if (ids.length) {
                const res = await depositItemsBatchFast(s, ids.map(id => ({ id, amount: -1 })), { timeoutTicks: 8 });
                if (!res.ok) throw Error('smith material deposit failed');
            }
            if ([...material, ...extra].includes(995)) {
                const coinItem = inv().find(i => i.id === 995);
                if (coinItem) await depositObserved(s, coinItem);
            }
            return;
        }
        for (const id of [...material, ...extra]) {
            const item = inv().find(i => i.id === id);
            if (item) await depositObserved(s, item);
        }
    };
    const ifaceOpen = () => !!state()?.interface?.isOpen && state()!.interface.interfaceId === SMITHING_INTERFACE;
    try {
        if (level < r.level) throw Error(`smith refused: Smithing ${level} is below level ${r.level} for product ${r.product}`);
        if (r.quest && !questFlags(s.client)?.some(q => q.name === r.quest && q.state === 'complete')) {
            if (r.quest === 'The Tourist Trap' && allowNativeQuestProbe) nativeQuestAdmission = true;
            else throw Error(`smith refused: ${r.quest} quest completion unobserved`);
        }
        let route: ReturnType<typeof smithStageRoute>;
        const siteRoute = () => {
            if (!near(SMITH_BANK.x, SMITH_BANK.z)) throw Error(`smith staging requires the ${site!.name} bank`);
            return { name: site!.name, fare: 0, toll: [] as { x: number; z: number }[], points: [] as { x: number; z: number }[] };
        };
        const stageRoute = () => (site ? siteRoute() : smithStageRoute(state()!.player!));
        const staged = () => {
            try {
                return stageRoute();
            } catch {
                return null;
            }
        };
        // A start away from the three smith banks walks to Varrock West bank by the world route first, as the smelt
        // batch walks to Al Kharid bank.
        if (!io && !staged()) {
            const ac = new AbortController();
            const stopTravel = s.onTick(() => {
                if (over()) ac.abort(ended ? 'smith travel session end' : died ? 'smith travel death' : hpMin < 7 ? 'smith travel low hp' : o.stop?.() ? 'smith travel stop' : 'smith travel cap');
            });
            const prevPhase = ledgerPhaseOf(s);
            setLedgerPhase(s, 'route-plan');
            try {
                const there = await goTo(s, await getWorld(), { x: SMITH_BANK.x, z: SMITH_BANK.z, level: 0 }, accountOf(s), { legTimeoutTicks: 100, signal: ac.signal });
                if (!there.ok) throw Error(`smith refused: travel to ${site?.name ?? 'Varrock West'} bank failed: ${there.detail}`);
            } finally {
                setLedgerPhase(s, prevPhase);
                stopTravel();
            }
            travelTicks += s.tick() - start;
            // The world route can use a teleport's runes or a jewellery charge. The kit that the batch must keep is the
            // pack at the bank.
            kit.clear();
            for (const i of inv()) if (!material.has(i.id)) kit.set(i.id, (kit.get(i.id) ?? 0) + i.count);
        }
        try {
            route = stageRoute();
        } catch (error) {
            throw Error('smith refused: ' + (error as Error).message);
        }
        entry = route.name;
        const bankPos = state()?.player ?? p0;
        await openBank(false, { x: bankPos.worldX, z: bankPos.worldZ, level: bankPos.level });
        initial = totals();
        await depositMaterial();
        const bars = count(bankRows(), r.bar);
        const need = o.maximum * r.bars + o.reserve;
        if (bars < need) throw Error(`smith refused: ${bars} bars ${r.bar} cannot cover ${o.maximum}x${r.bars} plus reserve ${o.reserve}`);
        if (!(initial.get(HAMMER) ?? 0)) throw Error('smith refused: no hammer in pack, worn or bank');
        if (28 - inv().length - (held(HAMMER) ? 0 : 1) < r.bars) throw Error(`smith refused: pack needs ${r.bars} free slots plus a hammer slot`);
        if ((initial.get(995) ?? 0) < route.fare) throw Error(`smith refused: staging needs ${route.fare} coins for toll`);
        if (route.fare > held(995)) await withdraw(995, route.fare - held(995));
        if (route.points.length || route.toll.length) {
            travel = true;
            await closeBank();
            for (const point of route.toll) await leg(point.x, point.z);
            if (route.fare) {
                const guardNpc = s.sdk.getNearbyNpcs().filter(n => n.id === TOLL_GUARD_EAST).sort((a, b) => a.distance - b.distance)[0];
                if (!guardNpc || !(await s.sdk.sendInteractNpc(guardNpc.index, 1)).success) throw Error('smith east toll guard unavailable');
                const cash = held(995);
                const deadline = s.tick() + 45;
                let answered = false;
                try {
                    while (!near(3267, 3227, 1) || (state()?.player?.worldX ?? 9999) > 3267) {
                        if (over() || s.tick() >= deadline) throw Error('smith toll crossing deadline');
                        const d = s.sdk.getDialog();
                        if (d?.isOpen && !d.isWaiting) {
                            if (d.options.some(v => /yes, ok/i.test(v.text))) {
                                if (!answered) {
                                    if (!(await s.sdk.clickDialogByText(/yes, ok/i)).success) throw Error('smith toll choice refused');
                                    answered = true;
                                }
                            } else if (d.options.length === 0 || (d.options.length === 1 && /continue/i.test(d.options[0]!.text))) {
                                if (!(await s.sdk.sendClickDialog(d.options[0]?.index ?? 0)).success) throw Error('smith toll continue refused');
                            } else {
                                throw Error('smith unexpected toll dialog');
                            }
                        }
                        await waitTicks(s, 1);
                    }
                    if (!await waitUntil(s, () => cash - held(995) === (answered ? route.fare : 0), { timeoutTicks: 5 })) {
                        throw Error('smith toll debit unobserved');
                    }
                } finally {
                    coinsSpent = cash - held(995);
                }
                if (coinsSpent !== (answered ? route.fare : 0)) throw Error('smith toll debit mismatch');
            }
            for (const point of route.points) await leg(point.x, point.z);
            travel = false;
            travelTicks = s.tick() - start;
        }
        // The stage route takes a start up to 5 tiles from the bank as an arrival (catalog.ts nearCorridorBank).
        if (!near(SMITH_BANK.x, SMITH_BANK.z, 5)) throw Error('smith bank arrival unobserved');
        arrival = true;
        while (made < o.maximum && !over()) {
            await reachAndOpenVarrockWestBank(false);
            const needHammer = !held(HAMMER);
            const matSlots = inv().filter(i => material.has(i.id)).length;
            const freeAfterDeposit = Math.max(0, 28 - inv().length + matSlots - (needHammer ? 1 : 0));
            const batch = planSmithLoad(r, bankRows(), freeAfterDeposit, o.maximum - made, o.reserve).planned;
            if (!batch) {
                await depositMaterial();
                stop = 'depleted';
                break;
            }
            const barAmount = batch * r.bars;
            let closedInTurnaround = false;
            if (hasDirectChannel(s)) {
                const withdraws = [
                    ...(needHammer ? [{ id: HAMMER, amount: 1 }] : []),
                    { id: r.bar, amount: barAmount, fillAllIfFreeSlotsMatch: true },
                ];
                const turn = await trySingleTickBankTurnaround(s, {
                    depositIds: [...material],
                    withdraws,
                    closeBank: true,
                    stop: over,
                    timeoutTicks: 8,
                });
                if (turn === 'ok') {
                    if (needHammer) hammerWithdrawn = true;
                    closingBankTick = s.tick();
                    closedInTurnaround = true;
                } else if (turn === 'failed') {
                    throw Error('smith withdrawal unobserved ' + (!held(HAMMER) ? HAMMER : r.bar));
                }
            }
            if (!closedInTurnaround) {
                await depositMaterial();
                if (needHammer && hasDirectChannel(s)) {
                    const hammerItem = state()?.bank.items.find(i => i.id === HAMMER);
                    const barItem = state()?.bank.items.find(i => i.id === r.bar);
                    if (!hammerItem) throw Error('smith withdrawal unobserved ' + HAMMER);
                    if (!barItem) throw Error('smith withdrawal unobserved ' + r.bar);
                    const beforeBars = held(r.bar);
                    const freeAfterHammer = Math.max(0, 28 - inv().length - 1);
                    const res = await withdrawItemsBatchFast(
                        s,
                        [
                            { id: HAMMER, amount: 1, name: hammerItem.name },
                            { id: r.bar, amount: barAmount, name: barItem.name, fillAllIfFreeSlotsMatch: barAmount >= freeAfterHammer },
                        ],
                        { timeoutTicks: 8 },
                    );
                    if (!res.ok || !held(HAMMER) || held(r.bar) !== beforeBars + barAmount) {
                        throw Error('smith withdrawal unobserved ' + (!held(HAMMER) ? HAMMER : r.bar));
                    }
                    hammerWithdrawn = true;
                } else {
                    if (needHammer) {
                        await withdraw(HAMMER, 1);
                        hammerWithdrawn = true;
                    }
                    await withdraw(r.bar, barAmount);
                }
                await closeBank(true);
            }
            if (!io && hasDirectChannel(s) && typeof s.sdk.sendUseItemOnLoc === 'function') {
                if (state()?.bank.isOpen) {
                    await waitUntil(s, () => over() || !state()?.bank.isOpen, { timeoutTicks: 3 });
                }
                if (!over() && !ifaceOpen()) {
                    const anvilLoc = site ? undefined : pickNearestAnvilLoc(state()?.nearbyLocs, state()?.player) ?? s.sdk.findNearbyLoc(/^anvil$/i);
                    const targetAnvil = site
                        ? site.anvil
                        : anvilLoc ? { id: anvilLoc.id, x: anvilLoc.x, z: anvilLoc.z } : { id: 2783, x: VARROCK_WEST_NORTH_ANVIL.x, z: VARROCK_WEST_NORTH_ANVIL.z };
                    const bar = inv().find(i => i.id === r.bar);
                    if (bar) {
                        const hadDialogBeforeUse = Boolean(s.sdk.getDialog()?.isOpen);
                        const sent = await s.sdk.sendUseItemOnLoc(bar.slot, targetAnvil.x, targetAnvil.z, targetAnvil.id);
                        if (sent?.success && directLocRouted(sent)) {
                            await waitUntil(s, () => ended || died || ifaceOpen() || (!hadDialogBeforeUse && !!s.sdk.getDialog()?.isOpen) || over(), { timeoutTicks: 20 });
                        }
                    }
                }
            }
            const stand = site?.stand ?? (io ? SMITH_ANVIL : VARROCK_WEST_NORTH_ANVIL_STAND);
            if (!ifaceOpen() && !await walk(stand.x, stand.z)) {
                throw Error('smith anvil route incomplete');
            }
            while (held(r.bar) >= r.bars && made < o.maximum && !over()) {
                const dialog = s.sdk.getDialog();
                if (dialog?.isOpen) {
                    if (dialog.isWaiting) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    const option = dialog.options.find(v => /continue/i.test(v.text));
                    if (!option) throw Error('smith unexpected dialog: ' + (dialog.text ?? ''));
                    if (hasDirectChannel(s) && !state()?.modalOpen && !ifaceOpen() && dialog.options.length === 1) {
                        // OpLocUHandler clears level-up continue dialogs via player.clearPendingAction().
                    } else {
                        if (!(await s.sdk.sendClickDialog(option.index)).success) throw Error('smith dialog click refused');
                        await waitUntil(s, () => ended || died || !s.sdk.getDialog()?.isOpen, { timeoutTicks: 2 });
                        continue;
                    }
                }
                attempts++;
                if (!ifaceOpen()) {
                    if (hasDirectChannel(s)) await waitSmithDelay();
                    const anvil = pickNearestAnvilLoc(state()?.nearbyLocs, state()?.player) ?? s.sdk.findNearbyLoc(/^anvil$/i);
                    const bar = inv().find(i => i.id === r.bar);
                    if (!anvil || !bar) throw Error('smith anvil/bar missing');
                    const hadDialogBeforeUse = Boolean(s.sdk.getDialog()?.isOpen);
                    const sent = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
                    await waitUntil(s, () => ended || died || ifaceOpen() || (!hadDialogBeforeUse && !!s.sdk.getDialog()?.isOpen), { timeoutTicks: 12 });
                    if (!ifaceOpen()) {
                        if (!sent.success || ++misses >= 3) throw Error('no smith progress: anvil interface unopened after bounded attempts');
                        continue;
                    }
                }
                const before = inv().map(i => ({ id: i.id, count: i.count }));
                const beforeXp = xp();
                const click = smithBatchClickOption(
                    o.maximum - made,
                    Math.floor(held(r.bar) / r.bars),
                    !nativeQuestAdmission,
                );
                const sent = await s.sdk.sendClickComponentWithOption(r.component, click.option, r.slot);
                let stepBefore = before;
                let stepXp = beforeXp;
                let batchMade = 0;
                const wantSteps = Math.max(1, click.count);
                for (let step = 0; step < wantSteps && made + batchMade < o.maximum && (step === 0 || !over()); step++) {
                    await waitUntil(
                        s,
                        () => ended || died || held(r.bar) < count(stepBefore, r.bar) || !!s.sdk.getDialog()?.isOpen,
                        { timeoutTicks: 8 },
                    );
                    if (held(r.bar) < count(stepBefore, r.bar)) {
                        await waitUntil(
                            s,
                            () => ended || died || (held(r.product) > count(stepBefore, r.product) && xp() > stepXp),
                            { timeoutTicks: 3 },
                        );
                    }
                    const delta = smithMultiEffect(r, stepBefore, inv(), stepXp, xp());
                    if (delta > 0) {
                        batchMade += delta;
                        stepBefore = inv().map(i => ({ id: i.id, count: i.count }));
                        stepXp = xp();
                        if (batchMade >= wantSteps) break;
                    } else {
                        break;
                    }
                }
                if (batchMade > 0) {
                    made += batchMade;
                    misses = 0;
                    nativeQuestAdmission = false;
                    smithDelayUntil = s.tick() + SMITH_POST_DELAY_TICKS;
                } else if (nativeQuestAdmission) {
                    throw Error('native dart admission refused or unconfirmed; no input retry');
                } else if (!sent.success || ++misses >= 3) {
                    throw Error('no smith progress: unchanged anvil after bounded attempts');
                }
            }
        }
        if (made >= o.maximum) stop = 'target';
    } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        failure = text.startsWith('smith refused') ? text : 'no smith progress: ' + text;
        if (text.startsWith('smith refused')) stop = 'refused';
    } finally {
        try {
            if (!ended && !died) {
                if (s.sdk.getDialog()?.isOpen || ifaceOpen()) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    if (!await waitUntil(s, () => !s.sdk.getDialog()?.isOpen && !ifaceOpen(), { timeoutTicks: 5 })) {
                        throw Error('smith final modal close unobserved');
                    }
                }
                if (arrival) {
                    await reachAndOpenVarrockWestBank(true);
                    await depositMaterial(hammerWithdrawn && held(HAMMER) ? [HAMMER] : []);
                }
            }
        } catch (error) {
            failure = failure ? failure + '; final bank: ' + String(error) : 'no smith progress: final bank: ' + String(error);
        }
        off();
    }
    if (travel) travelTicks = s.tick() - start;
    const finalObservation = s.bankObservation?.();
    const final = initial ? totals() : new Map<number, number>();
    const banked = initial && finalObservation ? (final.get(r.product) ?? 0) - (initial.get(r.product) ?? 0) - held(r.product) : null;
    const preserved = [...kit].every(([id, n]) => (id === 995 ? true : held(id) === n)) && inv().every(i => i.id === 995 || kit.has(i.id));
    const allIds = new Set([...(initial?.keys() ?? []), ...final.keys()]);
    const conserved =
        initial && lastBank
            ? [...allIds].every(id => (final.get(id) ?? 0) === (initial!.get(id) ?? 0) + (id === r.product ? made * r.amount : 0) - (id === r.bar ? made * r.bars : 0) - (id === 995 ? coinsSpent : 0))
            : null;
    const hammerRetained = !!initial && (final.get(HAMMER) ?? 0) >= 1 && final.get(HAMMER) === initial.get(HAMMER);
    const reserveMet = finalObservation ? count(finalObservation.items, r.bar) >= o.reserve : null;
    if (!failure && made !== o.maximum) failure = `no smith progress: exact target unmet ${made}/${o.maximum} (${stop})`;
    if (!failure && (banked !== made * r.amount || !conserved || !preserved || !reserveMet || !hammerRetained)) {
        failure = 'no smith progress: final bank/asset/reserve acceptance unproved';
    }
    const ok =
        !failure &&
        !ended &&
        !died &&
        !o.stop?.() &&
        hpMin >= 7 &&
        made === o.maximum &&
        xp() > xp0 &&
        near(SMITH_BANK.x, SMITH_BANK.z) &&
        banked === made * r.amount &&
        preserved &&
        conserved === true &&
        reserveMet === true &&
        hammerRetained &&
        [...material].every(id => held(id) === 0);
    return {
        ok,
        action: 'smith',
        product: r.product,
        bar: r.bar,
        barsPerProduct: r.bars,
        level: r.level,
        target: o.maximum,
        reserve: o.reserve,
        targetMet: made === o.maximum,
        ticks: s.tick() - start,
        entry,
        travelTicks,
        coinsSpent,
        initialCoins: initial?.get(995) ?? 0,
        finalCoins: final.get(995) ?? 0,
        initialBars: initial?.get(r.bar) ?? 0,
        finalBars: final.get(r.bar) ?? 0,
        made,
        banked,
        attempts,
        xpGain: xp() - xp0,
        baseXpPerProduct: (r.bars * r.xpPerBar) / 10,
        levelBefore: level,
        levelAfter: s.sdk.getSkill('Smithing')?.baseLevel ?? level,
        preserved,
        conserved,
        hammerRetained,
        reserveMet,
        hpMin,
        died,
        stop,
        failure,
        nextConsumer: 'Smithing85: price rune dagger inputs (runite ore, coal) and the next Smithing band before more bars',
    };
}

// ---- CLI Entry Points ----

export type SmithOrderEnv = { product: number; maximum: number; reserve: number };
// The anvil order of ORDER_ACTION=smith. The CLI and the catalog launch contract test both read it here.
export function smithOrderFromEnv(cap: number, env: Record<string, string | undefined>): SmithOrderEnv {
    const readNum = (k: string) => (env[k] === undefined || env[k] === '' ? NaN : Number(env[k]));
    const smith = { product: readNum('PRODUCT_ID'), maximum: readNum('MAX_MAKE'), reserve: readNum('BAR_RESERVE') };
    if (![cap, smith.product, smith.maximum, smith.reserve].every(Number.isSafeInteger) || cap < 1 || smith.maximum < 1 || smith.reserve < 0) {
        throw Error('smith refused: integer CAP>=1, PRODUCT_ID, MAX_MAKE>=1 and BAR_RESERVE>=0 required');
    }
    smithRecipe(smith.product);
    return smith;
}

export async function runSmeltBarsCli(
    botName: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
) {
    const CAP = Number(restArgs[0] ?? env.CAP ?? 15000);
    const BAR_TYPE = (restArgs[1] ?? env.BAR_TYPE ?? 'iron').toLowerCase();
    const ACTION = (env.ORDER_ACTION ?? 'smelt').toLowerCase();
    if (!botName) {
        throw Error('Usage: bun scripts/aio-skiller.ts <botName> artisan smithing smelt [CAP] [BAR_TYPE]');
    }
    let smith: SmithOrderEnv | undefined;
    let smelt: SmeltOrder | undefined;
    if (ACTION === 'smith') {
        smith = smithOrderFromEnv(CAP, env);
    } else if (ACTION !== 'smelt') {
        throw Error('ORDER_ACTION must be smelt or smith');
    } else {
        smelt = {
            bar: BAR_TYPE,
            cap: CAP,
            maximum: Number(env.MAX_MAKE ?? (BAR_TYPE === 'bronze' ? 8 : 28)),
            reserve: Number(env.ORE_RESERVE ?? 1),
            mode: (env.ORDER_MODE ?? (BAR_TYPE === 'bronze' ? 'exact' : 'best-effort')) as SmeltOrder['mode'],
        };
        smelt.bonusGear = smeltBonusFromEnv(env);
        smelt.route = smeltRouteFromEnv(env);
        smelt.nearest = env.SMELT_NEAREST === '1';
        smelt.superheat = env.SMELT_SUPERHEAT === '1';
        validateSmeltOrder(smelt);
    }
    let stopped = false;
    const s = await openBot(botName, { onStop: async () => { stopped = true; } }).catch(e => finish([], false, `login: ${String(e)}`));
    const owner = actionSessionOwner(s, () => stopped);
    try {
        if (smith) {
            const result = await runSmithBatch(s, { ...smith, cap: CAP, stop: () => stopped, site: smithSiteFromEnv(env) });
            console.log('SMITH_RESULT ' + JSON.stringify(result));
            await finishActionSession(owner, result.ok, `mode=smith ${JSON.stringify(result)}`);
            return;
        }
        if (BAR_TYPE === 'bronze' && !smelt?.route && !smelt?.nearest && (await bronzeStartsStaged(s))) {
            const bronzeMode = smelt?.mode === 'best-effort' ? 'best-effort' : 'exact';
            const result = await runBronze(s, { maximum: Number(env.MAX_MAKE ?? 8), reserve: Number(env.ORE_RESERVE ?? 1), cap: CAP, mode: bronzeMode, stop: () => stopped });
            await finishActionSession(owner, result.ok, `mode=bronze ${JSON.stringify(result)}`);
            return;
        }
        if (!smelt) throw Error('smelt order missing');
        const result = await runSmeltBatch(s, { ...smelt, stop: () => stopped });
        console.log('SMELT_RESULT ' + JSON.stringify(result));
        await finishActionSession(owner, result.ok, `mode=${BAR_TYPE} ${JSON.stringify(result)}`);
    } catch (e) {
        await finishActionSession(owner, false, String(e));
    }
}

export async function runCannonballsCli(
    account: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
) {
    if (!account) throw Error('account required');
    const [bars, cap] = restArgs;
    const route = env.CANNON_ROUTE_JSON ? (JSON.parse(env.CANNON_ROUTE_JSON) as SmeltLocalRoute) : undefined;
    const nearest = env.CANNON_NEAREST === '1';
    if (env.CANNON_NEAREST !== undefined && !['0', '1'].includes(env.CANNON_NEAREST)) throw Error('invalid CANNON_NEAREST');
    const order: CannonballOrder = {
        bars: Number(bars ?? 1),
        cap: Number(cap ?? 1200),
        xpRate: Number(env.CANNON_XP_RATE ?? 1),
        reserve: Number(env.CANNON_RESERVE ?? 0),
        route,
        nearest,
    };
    validateSmeltOrder({ bar: 'cannonballs', maximum: order.bars, cap: order.cap, reserve: order.reserve!, xpRate: order.xpRate, mode: 'exact', route, nearest });
    let stopped = false;
    process.once('SIGINT', () => { stopped = true; });
    process.once('SIGTERM', () => { stopped = true; });
    const stop = () => stopped || isStopFilePresent(account, ['.practice/stop-microbot-cannonballs']);
    const s = await openBot(account, { onStop: async () => { stopped = true; } });
    const owner = actionSessionOwner(s, stop);
    try {
        const r = await runCannonballs(s, { ...order, stop });
        console.log('CANNONBALL_RESULT ' + JSON.stringify(r));
        await finishActionSession(owner, r.ok, JSON.stringify(r));
    } catch (e) {
        await finishActionSession(owner, false, String(e));
    }
}

export interface SmithFurnacePlanInput {
    ironArrowTarget?: number;
    ironTipsHave?: number;
    ironArrowsHave?: number;
    xpNow: number;
    targetLevel?: number;
    barsHave: number;
    ironBarsHave?: number;
    oresHave: number;
    coalHave?: number;
    reserveIronBars?: number;
    barType?: 'iron' | 'steel';
    /** Iron bars by Superheat Item on the walk from the rocks: one ore and one nature rune a bar, no furnace. */
    superheat?: boolean;
}

export interface SmithFurnacePlan {
    tipBars: number;
    barType: 'iron' | 'steel';
    targetLevel: number;
    xpTarget: number;
    xpLeft: number;
    reserveIronBars: number;
    ironBarsToSmelt: number;
    steelBarsToSmelt: number;
    platesToSmith: number;
    ironOresNeeded: number;
    coalNeeded: number;
}

const IRON_ORE = 440;
const COAL_ID = 453;
const IRON_BAR = 2351;
const STEEL_BAR = 2353;
const IRON_PLATEBODY = 1115;
const IRON_ARROWHEADS = 40, IRON_ARROWS = 884;
const STEEL_PLATEBODY = 1119;
const STEEL_NAILS = 1539, STEEL_WARHAMMER = 1339;
const RING_OF_FORGING = 2568;
const RUBY_RING = 1641;
const COSMIC_RUNE = 564;
const FIRE_RUNE = 554;
const DRAMEN_STAFF = 772;
const DIAMOND = 1601;
export const RING_OF_FORGING_CHARGES = 140;
export const IRKSOL_RUBY_RING_STOCK = 5;
const IRKSOL = { x: 2479, z: 4469, level: 0 } as const;
/** Irksol's ruby ring as the pinned shop data has it: an SDK sync that changes the multiplier changes the coins too. */
export function irksolRubyRing(rules: readonly ShopRule[] = shopRules(/^irksol$/i, IRKSOL)): { cost: number; rule: ShopRule } {
    const rule = rules.find(r => r.stock.has('ruby_ring'));
    const cost = (loadItems() as readonly { id: number; cost?: number }[]).find(i => i.id === RUBY_RING)?.cost;
    if (!rule || !cost) throw Error('no shop data for the ruby ring of Irksol');
    return { cost, rule };
}
/** The dearest ruby ring of Irksol: the last one on the shelf. */
export function irksolRubyRingBound(ring = irksolRubyRing()): number {
    return lastUnitPrice(ring.cost, ring.rule, IRKSOL_RUBY_RING_STOCK);
}
export const FORGING_MIN_BARS = 140;
export const FORGING_DIAMOND_RESERVE = 1;

export interface ForgingRingsInput {
    barType: 'iron' | 'steel';
    ironBarsToSmelt: number;
    members: boolean;
    lostCityDone: boolean;
    magicLevel: number;
    forgingHave: number;
    rubyRingsHave: number;
    cosmicsHave: number;
    fireRunesHave: number;
    hasFireStaff: boolean;
    dramenStaffHave: number;
    diamondsHave: number;
    coinsHave: number;
}

export interface ForgingRingsPlan {
    use: boolean;
    ringsNeeded: number;
    buyRubyRings: number;
    enchantRings: number;
    /** Actual Irksol shelf cost for `buyRubyRings`. */
    irksolCoins: number;
    /** Guarded shop-buy spend cap / float authorizing `buyRubyRings` at Irksol's content unit bound. */
    irksolSpendCap: number;
}

/** Price `count` Ruby rings from Irksol's full shelf (lostcity.inv cheapringshop stock1=ruby_ring,5,500). */
export function irksolRubyRingCost(count: number, ring = irksolRubyRing()): number {
    let total = 0;
    const n = Math.max(0, Math.min(IRKSOL_RUBY_RING_STOCK, Math.floor(count)));
    for (let k = 0; k < n; k++) total += shopUnitPrice(ring.cost, ring.rule.sell, ring.rule.delta, IRKSOL_RUBY_RING_STOCK - k, IRKSOL_RUBY_RING_STOCK);
    return total;
}

/** Plan Ring of Forging (2568) usage for iron furnace smelting (140 guaranteed iron bars/ring, ring_of_forging.rs2). */
export function forgingRingsPlan(input: ForgingRingsInput, ring?: ReturnType<typeof irksolRubyRing>): ForgingRingsPlan {
    const off: ForgingRingsPlan = { use: false, ringsNeeded: 0, buyRubyRings: 0, enchantRings: 0, irksolCoins: 0, irksolSpendCap: 0 };
    if (input.barType !== 'iron' || !input.members || input.ironBarsToSmelt < 1) return off;
    const ringsNeeded = Math.ceil(input.ironBarsToSmelt / RING_OF_FORGING_CHARGES);
    if (ringsNeeded > IRKSOL_RUBY_RING_STOCK) return off;
    const shortRings = Math.max(0, ringsNeeded - input.forgingHave);
    if (shortRings === 0) return { use: true, ringsNeeded, buyRubyRings: 0, enchantRings: 0, irksolCoins: 0, irksolSpendCap: 0 };
    // Rings in stock are free. A ring trip pays from FORGING_MIN_BARS.
    if (input.ironBarsToSmelt < FORGING_MIN_BARS) return off;
    if (input.magicLevel < 49) return off;
    if (input.cosmicsHave < shortRings) return off;
    if (!input.hasFireStaff && input.fireRunesHave < shortRings * 5) return off;
    const buyRubyRings = Math.max(0, shortRings - input.rubyRingsHave);
    const irksolCoins = buyRubyRings > 0 ? irksolRubyRingCost(buyRubyRings, ring) : 0;
    const irksolSpendCap = buyRubyRings > 0 ? buyRubyRings * irksolRubyRingBound(ring) + 200 : 0;
    if (buyRubyRings > 0) {
        if (!input.lostCityDone || input.dramenStaffHave < 1 || input.diamondsHave < FORGING_DIAMOND_RESERVE + 1) return off;
        if (input.coinsHave < irksolSpendCap) return off;
    }
    return { use: true, ringsNeeded, buyRubyRings, enchantRings: shortRings, irksolCoins, irksolSpendCap };
}
const ARDOUGNE_SOUTH_BANK = { x: 2655, z: 3283, level: 0 } as const;
const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 } as const;
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 } as const;
const SHILO_BANK = { x: 2852, z: 2955, level: 0 } as const;
const SHILO_FURNACE_LOC = { id: 2781, x: 2856, z: 2966, level: 0 } as const;
const SHILO_FURNACE_STAND = { x: 2856, z: 2965, level: 0 } as const;
const WOOD_AXE_IDS = [1359, 1357, 1355, 1353, 1361, 1349, 1351] as const;

function shiloAccess(client: unknown): boolean {
    return (client as { membersAccount?: number } | null)?.membersAccount === 1 &&
        questFlags(client)?.some(q => q.name === 'Shilo Village' && q.state === 'complete') === true;
}

export function smithFurnaceBank(
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
    client: unknown,
    fallback: SmeltTile,
): SmeltTile {
    if (!p) return fallback;
    const distance = (b: SmeltTile) => Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ));
    // knownBanks excludes gated banks. Preserve a prepared onward trip when resuming at Shilo's bank.
    if (p.level === SHILO_BANK.level && distance(SHILO_BANK) <= 3 && shiloAccess(client)) return SHILO_BANK;
    const nearest = knownBanks().filter(b => b.level === p.level).sort((a, b) => distance(a) - distance(b))[0];
    return nearest && distance(nearest) <= 80 ? nearest : fallback;
}

/** Resolve a usable fire staff across equipment, inventory, and bank (matching plan-stages FIRE_STAVES). */
export function selectSuperheatFireStaff(
    wornIds: readonly number[],
    inv: readonly { id: number; count: number }[],
    bank: readonly { id: number; count: number }[],
): { worn: boolean; id?: number } {
    const worn = FIRE_STAVES.find(id => wornIds.includes(id));
    if (worn !== undefined) return { worn: true, id: worn };
    const heldStaff = FIRE_STAVES.find(id => countById(inv, id) > 0);
    if (heldStaff !== undefined) return { worn: false, id: heldStaff };
    const bankedStaff = FIRE_STAVES.find(id => countById(bank, id) > 0);
    if (bankedStaff !== undefined) return { worn: false, id: bankedStaff };
    return { worn: false };
}

/** Bars the Superheat loop casts on: one nature rune a bar when a fire staff is owned and Magic >= 43, else 0 (furnace). */
export function superheatBarsFor(
    natures: number,
    bars: number,
    opts: { hasFireStaff?: boolean; magicLevel?: number } = {},
): number {
    if (opts.hasFireStaff === false) return 0;
    if (opts.magicLevel !== undefined && opts.magicLevel < 43) return 0;
    return Math.max(0, Math.min(bars, Math.floor(natures)));
}

export function planSmithFurnaceLoop(input: SmithFurnacePlanInput): SmithFurnacePlan {
    const barType = input.barType ?? 'iron';
    const targetLevel = input.targetLevel ?? 99;
    const xpTarget = xpForLevel(targetLevel);
    const xpLeft = Math.max(0, xpTarget - input.xpNow);
    const reserveIronBars = input.reserveIronBars ?? 119;
    const arrowTarget = input.ironArrowTarget ?? 0;
    if (!Number.isSafeInteger(arrowTarget) || arrowTarget < 0 || (arrowTarget && barType !== 'iron')) throw Error('invalid iron arrow target');
    if (barType === 'iron') {
        // One bar yields 15 tips and the same 625 XP per bar as a platebody.
        // Only unmade tips earn XP on resume.
        const missing = Math.max(0, arrowTarget - (input.ironTipsHave ?? 0) - (input.ironArrowsHave ?? 0));
        let tipBars = Math.ceil(missing / 15);
        let platesToSmith = 0;
        let ironBarsToSmelt = 0;
        for (;;) {
            ironBarsToSmelt = Math.max(0, reserveIronBars + tipBars + platesToSmith * 5 - input.barsHave);
            const xpGain = ironBarsToSmelt * 312.5 + tipBars * 625 + platesToSmith * 3125;
            if (xpGain >= xpLeft) break;
            platesToSmith++;
        }
        // At the bank a partial final plate can use single-bar arrowheads instead.
        // Only skip the furnace when observed bars cover XP, the order and the reserve.
        if (arrowTarget && ironBarsToSmelt > 0 && !input.superheat) {
            const usable = input.barsHave - reserveIronBars;
            const needed = Math.max(tipBars, Math.ceil(xpLeft / 625));
            if (needed <= usable) {
                platesToSmith = Math.floor((needed - tipBars) / 5);
                tipBars = needed - platesToSmith * 5;
                ironBarsToSmelt = 0;
            }
        }
        return {
            barType,
            targetLevel,
            xpTarget,
            xpLeft,
            reserveIronBars,
            tipBars,
            ironBarsToSmelt,
            steelBarsToSmelt: 0,
            platesToSmith,
            // Superheat never fails (superheat.rs2 has no success roll); a furnace iron smelt fails half the time
            // without a ring of forging (smelting.rs2). The Superheat loop casts on the ore of each trip, not on banked ore.
            ironOresNeeded: input.superheat ? ironBarsToSmelt : Math.max(0, ironBarsToSmelt * 2 - input.oresHave),
            coalNeeded: 0,
        };
    }
    const ironHave = input.ironBarsHave ?? input.barsHave;
    const ironBarsToSmelt = Math.max(0, reserveIronBars - ironHave);
    const remXp = Math.max(0, xpLeft - ironBarsToSmelt * 312.5);
    let platesToSmith = 0;
    let steelBarsToSmelt = 0;
    for (;;) {
        steelBarsToSmelt = Math.max(0, platesToSmith * 5 - input.barsHave);
        const xpGain = steelBarsToSmelt * 437.5 + platesToSmith * 4687.5;
        if (xpGain >= remXp) break;
        platesToSmith++;
    }
    return {
        barType,
        targetLevel,
        xpTarget,
        xpLeft,
        reserveIronBars,
        tipBars: 0,
        ironBarsToSmelt,
        steelBarsToSmelt,
        platesToSmith,
        ironOresNeeded: Math.max(0, ironBarsToSmelt * 2 + steelBarsToSmelt - input.oresHave),
        coalNeeded: Math.max(0, steelBarsToSmelt * 2 - (input.coalHave ?? 0)),
    };
}

/** Steel nails and warhammers that later rows need: Horror from the Deep (8 nails) and In Search of the Myreque (30 nails and
 *  a warhammer). Made here they replace two trips to Falador for iron, coal, furnace and anvil (383 to 546 and about 1,100
 *  ticks live). */
export interface SteelKitWant { nails: number; warhammers: number }
export interface SteelKitPlan { nailBars: number; hammerBars: number; barsToSmelt: number; coal: number; xp: number }

/** The steel of a kit that is still missing. `smeltMax` caps the bars to smelt when coal is short; the nails go first.
 *  A bar gives 437.5 XP at the furnace and 937.5 at the anvil, so the kit replaces iron bars of the same row. */
export function planSteelKit(want: SteelKitWant, have: { nails: number; warhammers: number; steelBars: number }, smeltMax = Infinity): SteelKitPlan {
    const perHammer = 3, bars = have.steelBars + smeltMax;
    const nailBars = Math.min(bars, Math.ceil(Math.max(0, want.nails - have.nails) / 2));
    const hammerBars = perHammer * Math.min(Math.floor((bars - nailBars) / perHammer), Math.max(0, want.warhammers - have.warhammers));
    const barsToSmelt = Math.max(0, nailBars + hammerBars - have.steelBars);
    return { nailBars, hammerBars, barsToSmelt, coal: barsToSmelt * 2, xp: barsToSmelt * 437.5 + (nailBars + hammerBars) * 937.5 };
}

/** STEEL_KIT=<nails>,<warhammers>. */
export function steelKitFromEnv(value: string | undefined): SteelKitWant | undefined {
    if (!value) return undefined;
    const m = /^(\d{1,3}),(\d)$/.exec(value);
    if (!m) throw Error(`invalid STEEL_KIT ${value}`);
    return { nails: Number(m[1]), warhammers: Number(m[2]) };
}

export interface SmithFurnaceLoopOptions {
    /** Iron runs that use the furnace also make this steel, with coal from the 4 rocks beside the zoo iron. A run that
     *  Superheats every bar visits no furnace and leaves it to the later rows. */
    steelKit?: SteelKitWant;
    ironArrowTarget?: number;
    targetLevel?: number;
    reserveIronBars?: number;
    barType?: 'iron' | 'steel';
    cap: number;
    stop?: () => boolean;
    /**
     * Iron only: Superheat Item each trip's zoo iron on the walk to the Ardougne south bank, then the Varrock west anvil.
     * Needs Magic 43, a staff of fire and one nature rune a bar, worn, held or banked.
     */
    superheat?: boolean;
}

// Iron succeeds half the time. Include a variance allowance only when a mining trip is needed.
export function ironOreTopUp(barsLeft: number, oreOwned: number): number {
    const short = 2 * barsLeft - oreOwned;
    return short <= 0 ? 0 : short + Math.max(12, Math.ceil(Math.sqrt(barsLeft) * 3));
}

/** One leg of the furnace loop in ticks (mine, walk, smelt, anvil), so a slow live run shows where the ticks went. */
export function smithFurnaceLegLine(leg: { leg: string; ticks: number; units: number }): string {
    return `SMITH_FURNACE_LEG ${JSON.stringify(leg)}`;
}

/**
 * The parts of a furnace loop run: walk (site to site, and each mining trip's walk to the rocks), bank (bank stops
 * outside the smelt and anvil batches, and each mining trip's walk back and deposit), mine (at the rocks), smelt (the
 * furnace batches with their bank and furnace legs) and smith (the anvil batch with its bank legs).
 */
export type SmithFurnacePart = 'walk' | 'bank' | 'mine' | 'smelt' | 'smith';
export const SMITH_FURNACE_PARTS: readonly SmithFurnacePart[] = ['walk', 'bank', 'mine', 'smelt', 'smith'];

/** The RESULT fields of the tick split: a tick count per part, the rest, and the run's idle ticks by ledger reason. */
export function smithFurnaceTickFields(ticks: number, split: Readonly<Record<SmithFurnacePart, number>>, idleBy: Readonly<Record<string, number>> = {}) {
    return {
        walkTicks: split.walk,
        bankTicks: split.bank,
        mineTicks: split.mine,
        smeltTicks: split.smelt,
        smithTicks: split.smith,
        otherTicks: otherTicks(ticks, split),
        idleBy,
    };
}

const NATURE_RUNE = 561;

/** A teleport with a bank near its landing. */
export type BankTownTeleport = 'lumbridge' | 'varrock' | 'falador' | 'camelot' | 'ardougne';

/**
 * Plan a banked standard-spellbook teleport using native magic_spells.dbrow rune costs,
 * honoring worn elemental staves and optional extra bank items (e.g. Dramen staff) withdrawn in the same tick.
 */
export function planBankedStandardTeleport(
    spellName: BankTownTeleport,
    opts: {
        magicLevel: number;
        members: boolean;
        worn: readonly { id: number; slot: number }[];
        inv: Stock;
        bank: Stock;
        extraWithdrawIds?: readonly number[];
        reserveRunes?: Readonly<Record<number, number>>;
    },
): { ok: true; spell: NativeTeleport; withdraw: { id: number; amount: number }[] } | { ok: false } {
    const spell = nativeTeleport(spellName);
    if (opts.magicLevel < spell.level) return { ok: false };
    if (spell.members && !opts.members) return { ok: false };
    const withdraw: { id: number; amount: number }[] = [];
    for (const [idStr, qty] of Object.entries(spell.runes)) {
        const id = Number(idStr);
        const eff = elementalRuneCost(id, qty, opts.worn, opts.members);
        if (eff <= 0) continue;
        const haveInv = count(opts.inv, id);
        const haveBank = count(opts.bank, id);
        const reserve = opts.reserveRunes?.[id] ?? 0;
        if (haveInv + haveBank - reserve < eff) return { ok: false };
        const short = Math.max(0, eff - haveInv);
        if (short === 0) continue;
        if (haveBank < short) return { ok: false };
        withdraw.push({ id, amount: short });
    }
    for (const extraId of opts.extraWithdrawIds ?? []) {
        if (opts.worn.some(e => e.id === extraId) || count(opts.inv, extraId) > 0) continue;
        if (count(opts.bank, extraId) > 0) withdraw.push({ id: extraId, amount: 1 });
    }
    return { ok: true, spell, withdraw };
}

/** Plan the first affordable standard-spellbook teleport from an ordered preference list without consuming reserved runes. */
export function planFirstBankedStandardTeleport(
    spells: readonly BankTownTeleport[],
    opts: Parameters<typeof planBankedStandardTeleport>[1],
): { ok: true; spell: NativeTeleport; withdraw: { id: number; amount: number }[] } | { ok: false } {
    for (const name of spells) {
        const res = planBankedStandardTeleport(name, opts);
        if (res.ok) return res;
    }
    return { ok: false };
}

/**
 * The withdrawals of a banked trip: the teleport runes of `teleport` (none when no teleport is affordable) and the kit.
 * A kit rune that the spell also burns comes on top of the spell's cost; any other kit item is topped up to its amount.
 * A kit item that the bank cannot cover stays out.
 */
export function bankedKitWithdrawals(
    teleport: { spell: Pick<NativeTeleport, 'runes'>; withdraw: readonly { id: number; amount: number }[] } | null,
    kit: readonly { id: number; amount: number }[],
    inventory: Stock,
    bank: Stock,
): { id: number; amount: number }[] {
    const merged = new Map<number, number>();
    for (const r of teleport?.withdraw ?? []) merged.set(r.id, (merged.get(r.id) ?? 0) + r.amount);
    for (const r of kit) {
        if (r.amount <= 0) continue;
        const planned = merged.get(r.id) ?? 0;
        const need = teleport?.spell.runes[r.id] !== undefined ? r.amount : Math.max(0, r.amount - count(inventory, r.id) - planned);
        if (need > 0 && count(bank, r.id) >= planned + need) merged.set(r.id, planned + need);
    }
    return [...merged.entries()].map(([id, amount]) => ({ id, amount }));
}

export async function runSmithFurnaceLoop(s: Session, opts: SmithFurnaceLoopOptions) {
    const start = s.tick();
    const targetLevel = opts.targetLevel ?? 99;
    const reserveIronBars = opts.reserveIronBars ?? 119;
    const barType = opts.barType ?? 'iron';
    let superheat = !!opts.superheat && barType === 'iron';
    const split = tickSplit(SMITH_FURNACE_PARTS, () => s.tick());
    const idle0 = ledgerIdleByOf(s) ?? {};
    const tickFields = () => smithFurnaceTickFields(s.tick() - start, split.ticks, idleByDelta(idle0, ledgerIdleByOf(s) ?? {}));
    const addMineLegs = (r: { legTicks?: { walk: number; mine: number; bank: number } }) => {
        split.add('walk', r.legTicks?.walk ?? 0);
        split.add('mine', r.legTicks?.mine ?? 0);
        split.add('bank', r.legTicks?.bank ?? 0);
    };
    let legStart = start;
    const leg = (name: string, units: number) => {
        console.log(smithFurnaceLegLine({ leg: name, ticks: s.tick() - legStart, units }));
        legStart = s.tick();
    };
    const left = () => Math.max(1, opts.cap - (s.tick() - start));
    const over = () => !!opts.stop?.() || s.tick() - start >= opts.cap;
    const inv = () => s.sdk.getInventory() ?? [];
    const held = (id: number) => countById(inv(), id);
    const near = (t: { x: number; z: number; level: number }, tol = 5) => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === t.level && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= tol;
    };
    const walkTo = async (to: { x: number; z: number; level: number }, label: string) => {
        if (near(to, 4)) return;
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const r = await split.time('walk', async () => goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: Math.min(200, left()) }));
            if (!r.ok && !near(to, 4)) throw Error(`smith-furnace ${label} walk failed: ${r.detail ?? r.reason}`);
        } finally {
            setLedgerPhase(s, prevPhase);
        }
    };
    const openNearestOrTargetBank = async (fallback: { x: number; z: number; level: number }) => {
        const target = smithFurnaceBank(s.sdk.getState()?.player, s.client, fallback);
        await walkTo(target, 'bank');
        const opened = await split.time('bank', () => ensureBankOpen(s as any, { targetBank: target, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over }));
        if (!opened.ok) throw Error(`smith-furnace bank ${target.x},${target.z} failed: ${opened.message ?? 'unknown'}`);
        return target;
    };
    const depositPackIds = async (ids: readonly number[], includeCoins = false) => {
        const toDep = [...new Set(ids.filter(id => held(id) > 0 && id !== 995))];
        if (toDep.length) {
            if (hasDirectChannel(s)) {
                await depositItemsBatchFast(s, toDep.map(id => ({ id, amount: -1 })), { stop: over, timeoutTicks: 8 });
            } else {
                for (const id of toDep) {
                    const row = inv().find(i => i.id === id);
                    if (row) await s.bot.depositItem(row, -1);
                }
            }
        }
        if (includeCoins) {
            const coinRow = inv().find(i => i.id === 995);
            if (coinRow) await depositObserved(s, coinRow);
        }
    };
    const inspectTotals = async (
        fallbackBank: { x: number; z: number; level: number },
        depositIds: readonly number[] = [],
        opts?: { includeCoins?: boolean; keepOpen?: boolean },
    ) => {
        await openNearestOrTargetBank(fallbackBank);
        if (depositIds.length || opts?.includeCoins) await split.time('bank', () => depositPackIds(depositIds, opts?.includeCoins ?? false));
        const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
        const wornItems = (s.sdk.getEquipment?.() ?? []).filter(Boolean);
        const total = (id: number) => held(id) + countById(bankItems, id) + countById(wornItems, id);
        const fireStaffId = selectSuperheatFireStaff(wornItems.map(e => e.id), inv(), bankItems).id;
        const snap = {
            ironTips: total(IRON_ARROWHEADS),
            ironArrows: total(IRON_ARROWS),
            ironBars: total(IRON_BAR),
            steelBars: total(STEEL_BAR),
            steelNails: total(STEEL_NAILS),
            steelWarhammers: total(STEEL_WARHAMMER),
            ironOres: total(IRON_ORE),
            coal: total(COAL_ID),
            hammer: total(HAMMER),
            coins: total(995),
            forgingRings: total(RING_OF_FORGING),
            rubyRings: total(RUBY_RING),
            cosmics: total(COSMIC_RUNE),
            fireRunes: total(FIRE_RUNE),
            dramenStaff: total(DRAMEN_STAFF),
            diamonds: total(DIAMOND),
            natures: total(NATURE_RUNE),
            fireStaffId,
            hasFireStaff: fireStaffId !== undefined,
        };
        if (!opts?.keepOpen) await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
        return snap;
    };

    const ready = await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Smithing')?.baseLevel ?? 0) > 0, { timeoutTicks: 15 });
    if (!ready) throw Error('smith-furnace state unobserved');

    const xp0 = s.sdk.getSkillXp('Smithing') ?? 0;
    // Bank any woodcutting axe before mining/smelting so every inventory slot carries ore without touching mining.ts.
    const snap0 = await inspectTotals(ARDOUGNE_SOUTH_BANK, WOOD_AXE_IDS);
    const steelWant = opts.steelKit ?? { nails: 0, warhammers: 0 };
    let steelMax = Infinity;
    const kitFrom = (snap: typeof snap0) => barType === 'iron' && !superheat
        ? planSteelKit(steelWant, { nails: snap.steelNails, warhammers: snap.steelWarhammers, steelBars: snap.steelBars }, steelMax)
        : planSteelKit({ nails: 0, warhammers: 0 }, { nails: 0, warhammers: 0, steelBars: 0 });
    let kit = kitFrom(snap0);
    const planFrom = (snap: typeof snap0, xpNow: number) => planSmithFurnaceLoop({
        ironArrowTarget: opts.ironArrowTarget,
        ironTipsHave: snap.ironTips,
        ironArrowsHave: snap.ironArrows,
        xpNow: xpNow + kitFrom(snap).xp,
        targetLevel,
        barsHave: barType === 'iron' ? snap.ironBars : snap.steelBars,
        ironBarsHave: snap.ironBars,
        oresHave: snap.ironOres,
        coalHave: snap.coal,
        reserveIronBars,
        barType,
        superheat,
    });
    let plan = planFrom(snap0, xp0);
    leg('start', 0);
    if (plan.xpLeft <= 0 && snap0.ironBars >= reserveIronBars && !plan.tipBars) {
        return {
            ok: true,
            barType,
            smithingLevel: s.sdk.getSkill('Smithing')?.baseLevel ?? 0,
            smithingXp: xp0,
            ironBarsBanked: snap0.ironBars,
            ironTipsBanked: snap0.ironTips,
            steelBarsBanked: snap0.steelBars,
            oresMined: 0,
            coalMined: 0,
            barsSmelted: 0,
            platesSmithed: 0,
            ticks: s.tick() - start,
            ...tickFields(),
        };
    }

    let oresMined = 0;
    let coalMined = 0;
    let barsSuperheated = 0;
    const princeAliDone = () => questFlags(s.client)?.some(q => q.name === 'Prince Ali Rescue' && q.state === 'complete') ?? false;
    const tollCoins = princeAliDone() ? 0 : 10;

    const mineKeep = superheat ? [NATURE_RUNE] : tollCoins > 0 ? [995] : [];
    // A furnace smelt fails half the time, so the furnace loop mines a margin; a Superheat or Ring of Forging bar takes one ore.
    const furnaceOres = (p: typeof plan) =>
        barType === 'iron' && p.ironOresNeeded > 0 && p.ironBarsToSmelt >= 50
            ? p.ironOresNeeded + Math.min(84, Math.ceil(Math.sqrt(p.ironBarsToSmelt) * 3))
            : p.ironOresNeeded;
    const isMembers = () => (s.client as { membersAccount?: number } | null)?.membersAccount === 1;
    const lostCityDone = () => questFlags(s.client)?.some(q => /^lost city$/i.test(q.name) && q.state === 'complete') ?? false;
    const evaluateForging = (snap: typeof snap0, p: typeof plan) => forgingRingsPlan({
        barType,
        ironBarsToSmelt: p.ironBarsToSmelt,
        members: isMembers() && equipmentObserved(s.client as object),
        lostCityDone: lostCityDone(),
        magicLevel: s.sdk.getSkill('Magic')?.level ?? 1,
        forgingHave: snap.forgingRings,
        rubyRingsHave: snap.rubyRings,
        cosmicsHave: snap.cosmics,
        fireRunesHave: snap.fireRunes,
        hasFireStaff: snap.hasFireStaff,
        dramenStaffHave: snap.dramenStaff,
        diamondsHave: snap.diamonds,
        coinsHave: snap.coins,
    });
    let forging = superheat ? forgingRingsPlan({ barType, ironBarsToSmelt: 0, members: false, lostCityDone: false, magicLevel: 1, forgingHave: 0, rubyRingsHave: 0, cosmicsHave: 0, fireRunesHave: 0, hasFireStaff: false, dramenStaffHave: 0, diamondsHave: 0, coinsHave: 0 }) : evaluateForging(snap0, plan);
    const ironMineTarget = superheat ? plan.ironOresNeeded : forging.use ? Math.max(0, plan.ironBarsToSmelt - snap0.ironOres) : furnaceOres(plan);
    // A short nature shelf, missing fire staff, or Magic < 43 does not stop the row: Superheat what is castable,
    // then smelt the rest at the furnace (plan-stages.ts: without a staff, smelt every bar at the furnace).
    let superheatBars = superheat ? ironMineTarget : 0;
    let superheatStaffId: number | undefined;
    const wornEquipmentIds = () => (s.sdk.getEquipment?.() ?? []).filter(Boolean).map(e => e.id);
    if (superheat && ironMineTarget > 0 && !over()) {
        // Reuse snap0 totals so a short nature shelf / missing fire staff avoids reopening the bank before mining.
        superheatStaffId = snap0.fireStaffId;
        const magicLevel = s.sdk.getSkill('Magic')?.level ?? 1;
        superheatBars = superheatBarsFor(snap0.natures, ironMineTarget, { hasFireStaff: snap0.hasFireStaff, magicLevel });
        if (superheatBars < ironMineTarget) {
            console.log(`SMITH_SUPERHEAT_SHORT ${JSON.stringify({ natures: snap0.natures, bars: ironMineTarget, furnaceBars: ironMineTarget - superheatBars, hasFireStaff: snap0.hasFireStaff, magicLevel })}`);
        }
    }
    if (superheat && superheatBars > 0 && !over()) {
        await openNearestOrTargetBank(ARDOUGNE_SOUTH_BANK);
        // The fire staff pays the 4 fire runes of a cast (magic_spells.dbrow); the pickaxe then rides in the pack.
        const bankRows = () => s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
        const staffWorn = () => selectSuperheatFireStaff(wornEquipmentIds(), [], []).worn;
        const staffId = superheatStaffId ?? selectSuperheatFireStaff(wornEquipmentIds(), inv(), bankRows()).id;
        if (!staffWorn() && staffId === undefined) throw Error('smith-superheat needs a staff of fire');
        const take: { id: number; amount: number }[] = [];
        if (countById(bankRows(), NATURE_RUNE) > 0) take.push({ id: NATURE_RUNE, amount: countById(bankRows(), NATURE_RUNE) });
        if (!staffWorn() && staffId !== undefined && held(staffId) === 0) take.push({ id: staffId, amount: 1 });
        if (take.length) {
            const got = await withdrawItemsBatchFast(s, take, { stop: over, timeoutTicks: 8 });
            if (!got.ok) throw Error(`smith-superheat withdraw failed: ${JSON.stringify(got.withdrawn)}`);
        }
        await s.bot.closeBank().catch(() => undefined);
        const staff = staffId !== undefined ? inv().find(i => i.id === staffId) : undefined;
        if (staff) await s.bot.equipItem(staff);
        if (!(await waitUntil(s, () => staffWorn(), { timeoutTicks: 5 }))) throw Error('smith-superheat could not wield the staff of fire');
        leg('superheat-kit', 0);
    }
    // superheat.rs2 ends in p_delay(1): a bank click inside the delay is lost and the bank open waits out its timeout.
    const superheatToBank = async (bank: { x: number; z: number; level: number }) => {
        const ores = held(IRON_ORE);
        if (ores < 1) return;
        const cast = await runWalkWeaveSuperheat(s, { mode: 'weave', destination: bank, tolerance: 2, count: ores, cap: Math.min(left(), 3000), stop: over });
        if (!cast.ok) throw Error(`smith-superheat cast failed: ${cast.stop} casts=${cast.casts}`);
        await waitTicks(s, 3);
    };
    const mineIron = async (target: number, heat: boolean, coal = 0) => {
        const mineRes = await runBankedRotationMining(s, {
            siteKey: 'ardougne-zoo-iron',
            targetOres: target,
            cap: left(),
            stop: over,
            keep: heat ? [NATURE_RUNE] : [],
            coinReserve: 0,
            ...(heat ? { toBank: superheatToBank, bankedId: IRON_BAR } : {}),
            ...(coal > 0 ? { side: { siteKey: 'ardougne-zoo-coal', targetOres: coal } } : {}),
        });
        addMineLegs(mineRes);
        if (!mineRes.ok) throw Error(`smith-furnace zoo iron failed: banked ${mineRes.banked}/${target}`);
        oresMined += heat ? mineRes.mined : mineRes.banked;
        coalMined += mineRes.sideBanked;
        if (heat) barsSuperheated += mineRes.banked;
        leg(heat ? 'mine-superheat' : 'mine', mineRes.banked);
    };
    const tryBankedStandardTeleport = async (
        spellName: 'lumbridge' | 'varrock' | readonly ('lumbridge' | 'varrock')[],
        fallbackBank: { x: number; z: number; level: number },
        extraWithdrawIds: readonly number[] = [],
        equipAfterId?: number,
        reserveRunes?: Readonly<Record<number, number>>,
        extraOpts?: { extraWithdrawAmounts?: readonly { id: number; amount: number }[]; alreadyOpen?: boolean },
    ): Promise<boolean> => {
        if (over()) {
            if (extraOpts?.alreadyOpen) await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
            return false;
        }
        if (!extraOpts?.alreadyOpen) await openNearestOrTargetBank(fallbackBank);
        const bankRows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
        const worn = (s.sdk.getEquipment?.() ?? []).filter(Boolean).map(e => ({ id: e.id, slot: e.slot }));
        const spells = Array.isArray(spellName) ? spellName : [spellName];
        const tp = planFirstBankedStandardTeleport(spells, {
            magicLevel: s.sdk.getSkill('Magic')?.level ?? 1,
            members: isMembers(),
            worn,
            inv: inv(),
            bank: bankRows,
            extraWithdrawIds,
            reserveRunes,
        });
        // The walk needs the kit as much as the teleport does: without it the shop trip stops at a second bank for its coins
        // and the enchant needs a bank trip of its own (408 ticks against 169 for the same 4 rings).
        // Bench: extra:smith-forging-walk (no teleport) and extra:smith-forging-teleport.
        const kit = extraOpts?.extraWithdrawAmounts ?? [];
        if (!tp.ok && kit.length === 0) {
            await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
            return false;
        }
        const staffKit = tp.ok ? [] : extraWithdrawIds.filter(id => !worn.some(e => e.id === id)).map(id => ({ id, amount: 1 }));
        const withdrawList = bankedKitWithdrawals(tp.ok ? tp : null, [...kit, ...staffKit], inv(), bankRows);
        const slotsNeeded = withdrawList.reduce((n, r) => n + (held(r.id) > 0 ? 0 : 1), 0);
        if (28 - inv().length < slotsNeeded) {
            const keep = new Set<number>([...(tp.ok ? Object.keys(tp.spell.runes).map(Number) : []), ...extraWithdrawIds, ...kit.map(r => r.id), ...withdrawList.map(r => r.id)]);
            const clutterIds = inv().filter(i => !keep.has(i.id)).map(i => i.id);
            if (clutterIds.length) await split.time('bank', () => depositPackIds(clutterIds));
        }
        if (withdrawList.length) {
            const got = await split.time('bank', () => withdrawItemsBatchFast(s, withdrawList, { stop: over, timeoutTicks: 8 }));
            if (!got.ok) {
                await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
                return false;
            }
        }
        await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
        if (!tp.ok) return false;
        const comp = componentId(tp.spell.component);
        if (hasDirectChannel(s)) {
            await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' });
        } else {
            await s.sdk.sendClickComponent(comp);
        }
        const landed = await waitUntil(
            s,
            () => {
                const pos = s.sdk.getState()?.player;
                return over() || (!!pos && pos.level === tp.spell.to.level && Math.max(Math.abs(pos.worldX - tp.spell.to.x), Math.abs(pos.worldZ - tp.spell.to.z)) <= 6);
            },
            { timeoutTicks: 10 },
        );
        if (landed && !over()) await waitTicks(s, 2);
        // Equip after landing so a worn elemental staff (e.g. Staff of Fire) remains active during the teleport cast.
        if (equipAfterId !== undefined && !over() && !wornEquipmentIds().includes(equipAfterId)) {
            const eqItem = inv().find(i => i.id === equipAfterId);
            if (eqItem) {
                await s.bot.equipItem(eqItem);
                await waitUntil(s, () => wornEquipmentIds().includes(equipAfterId) || over(), { timeoutTicks: 5 });
            }
        }
        return landed;
    };
    // The iron and coal of the furnace trips. Rivals can keep the coal rocks empty: then the kit shrinks to the coal at
    // hand and iron makes up its XP.
    const mineForFurnace = async (snap: typeof snap0, ironOres: number) => {
        const iron = ironOres + kit.barsToSmelt;
        if (iron < 1 || over()) return;
        const minedBefore = oresMined, coalBefore = coalMined;
        await mineIron(iron, false, Math.max(0, kit.coal - snap.coal));
        const coal = snap.coal + coalMined - coalBefore;
        if (coal >= kit.coal || over()) return;
        steelMax = Math.floor(coal / 2);
        kit = kitFrom(snap);
        plan = planFrom(snap, s.sdk.getSkillXp('Smithing') ?? xp0);
        const need = (forging.use ? Math.max(0, plan.ironBarsToSmelt - snap.ironOres) : furnaceOres(plan)) + kit.barsToSmelt - (oresMined - minedBefore);
        console.log(`SMITH_STEEL_KIT_SHORT ${JSON.stringify({ coal, bars: kit.barsToSmelt, moreIron: Math.max(0, need) })}`);
        if (need > 0) await mineIron(need, false);
    };
    if (superheat && superheatBars > 0 && !over()) await mineIron(superheatBars, true);
    else if (!superheat) await mineForFurnace(snap0, ironMineTarget);
    if (superheat && superheatBars < ironMineTarget && !over()) {
        superheat = false;
        const snapMid = superheatBars > 0 ? await inspectTotals(ARDOUGNE_SOUTH_BANK, WOOD_AXE_IDS) : snap0;
        kit = kitFrom(snapMid);
        plan = planFrom(snapMid, s.sdk.getSkillXp('Smithing') ?? xp0);
        forging = evaluateForging(snapMid, plan);
        const ores = forging.use ? Math.max(0, plan.ironBarsToSmelt - snapMid.ironOres) : furnaceOres(plan);
        if (forging.use) console.log(`SMITH_FORGING_PLAN ${JSON.stringify({ bars: plan.ironBarsToSmelt, ores, ...forging })}`);
        await mineForFurnace(snapMid, ores);
    }

    if (plan.coalNeeded > 0 && !over()) {
        const p = s.sdk.getState()?.player;
        if (p && p.worldX < 2900) {
            await walkTo(DRAYNOR_BANK, 'Draynor waypoint for Falador');
        }
        const coalRes = await runBankedRotationMining(s, {
            siteKey: 'mining-guild-coal',
            targetOres: plan.coalNeeded,
            cap: left(),
            stop: over,
            keep: mineKeep,
            coinReserve: tollCoins,
        });
        addMineLegs(coalRes);
        if (!coalRes.ok) throw Error(`smith-furnace guild coal failed: banked ${coalRes.banked}/${plan.coalNeeded}`);
        coalMined += coalRes.banked;
        leg('mine-coal', coalRes.banked);
    }

    const shiloUnlocked = shiloAccess(s.client);
    const shiloMaxEntries = Math.ceil((Math.max(1, plan.ironBarsToSmelt) * 2 + 120) / 27) + 8;
    const shiloCoinReserve = 200;
    const needFurnace = !superheat && (plan.ironBarsToSmelt > 0 || plan.steelBarsToSmelt > 0 || kit.barsToSmelt > 0);
    let forgingRingsReady = 0;
    if (needFurnace && forging.use && !over()) {
        const pStart = s.sdk.getState()?.player;
        const keepArdyOpen = !!pStart && pStart.worldX < 3100;
        let snapForging = await inspectTotals(ARDOUGNE_SOUTH_BANK, inv().map(i => i.id), { keepOpen: keepArdyOpen });
        const buyNeed = Math.max(0, forging.ringsNeeded - snapForging.forgingRings - snapForging.rubyRings);
        if (buyNeed > 0 && !over()) {
            const spendCap = buyNeed * irksolRubyRingBound() + 200;
            const plannedEnchant = Math.min(Math.max(0, forging.ringsNeeded - snapForging.forgingRings), buyNeed, snapForging.cosmics);
            const canPreFundIrksol = snapForging.coins >= spendCap && snapForging.diamonds >= 1 && buyNeed <= 20;
            const enchantFireNeed = snapForging.hasFireStaff ? 0 : plannedEnchant * 5;
            const canPreStageEnchant = canPreFundIrksol
                && plannedEnchant > 0
                && snapForging.rubyRings === 0
                && snapForging.cosmics >= plannedEnchant
                && (snapForging.hasFireStaff || snapForging.fireRunes >= enchantFireNeed);
            let teleported = false;
            let preStagedEnchant = false;
            if (keepArdyOpen) {
                const extraWithdrawAmounts: { id: number; amount: number }[] = [];
                if (canPreFundIrksol) {
                    extraWithdrawAmounts.push({ id: 995, amount: spendCap }, { id: DIAMOND, amount: 1 });
                }
                if (canPreStageEnchant) {
                    extraWithdrawAmounts.push({ id: COSMIC_RUNE, amount: plannedEnchant });
                    if (enchantFireNeed > 0) extraWithdrawAmounts.push({ id: FIRE_RUNE, amount: enchantFireNeed });
                    else if (snapForging.fireStaffId !== undefined && !wornEquipmentIds().includes(snapForging.fireStaffId)) {
                        extraWithdrawAmounts.push({ id: snapForging.fireStaffId, amount: 1 });
                    }
                }
                const enchantFiresReserve = snapForging.hasFireStaff ? 0 : Math.max(0, forging.ringsNeeded - snapForging.forgingRings) * 5;
                teleported = await split.time('walk', () => tryBankedStandardTeleport(
                    ['lumbridge', 'varrock'],
                    ARDOUGNE_SOUTH_BANK,
                    [DRAMEN_STAFF],
                    DRAMEN_STAFF,
                    { [FIRE_RUNE]: enchantFiresReserve },
                    { extraWithdrawAmounts, alreadyOpen: true },
                ));
                preStagedEnchant = canPreStageEnchant
                    && held(COSMIC_RUNE) >= plannedEnchant
                    && (snapForging.hasFireStaff || held(FIRE_RUNE) >= enchantFireNeed);
            }
            if (!teleported) {
                const pNow = s.sdk.getState()?.player;
                if (pNow && pNow.worldX < 2900 && !inZanarisRealm(pNow)) await walkTo(DRAYNOR_BANK, 'Draynor waypoint for Zanaris');
            }
            const { runShopBuy } = await import('../market/shop-buy');
            const shopRes = await split.time('walk', () => runShopBuy(s as any, {
                mode: 'shop-buy',
                profile: 'irksol',
                cap: Math.min(left(), 1200),
                items: '^Ruby ring$',
                stockTarget: snapForging.rubyRings + buyNeed,
                maxItems: buyNeed,
                maxSpend: spendCap,
                float: spendCap,
                coinReserve: 0,
                bankPack: !preStagedEnchant,
                stopAtTarget: true,
                noBuyTicks: 20,
            }, over));
            leg('forging-buy', shopRes.boughtTotal);
            if (preStagedEnchant && held(RUBY_RING) > 0 && held(COSMIC_RUNE) > 0 && !over()) {
                if (!near(AL_KHARID_BANK, 5)) {
                    const pNow = s.sdk.getState()?.player;
                    if (pNow && pNow.worldX < 2900 && !inZanarisRealm(pNow)) await walkTo(DRAYNOR_BANK, 'Draynor waypoint');
                    await walkTo(AL_KHARID_BANK, 'Al Kharid bank');
                }
                const inPackCount = Math.min(Math.max(0, forging.ringsNeeded - snapForging.forgingRings), held(RUBY_RING), held(COSMIC_RUNE));
                if (inPackCount > 0 && !over()) {
                    // Let any final walkTo movement tick finish so runItemMagic's stationary-tile safety check holds.
                    for (let settle = 0; settle < 4 && !over(); settle++) {
                        const p0 = s.sdk.getState()?.player;
                        await waitTicks(s, 1);
                        const p1 = s.sdk.getState()?.player;
                        if (p0 && p1 && p0.worldX === p1.worldX && p0.worldZ === p1.worldZ) break;
                    }
                    const ench = await split.time('bank', () => runItemMagic(s, itemMagicRecipe('enchant:ruby_ring'), {
                        count: inPackCount,
                        cap: Math.min(left(), 200),
                        members: true,
                        stop: over,
                    }));
                    leg('forging-enchant', ench.casts);
                }
                snapForging = await inspectTotals(AL_KHARID_BANK, inv().map(i => i.id), { includeCoins: true });
            } else {
                snapForging = await inspectTotals(AL_KHARID_BANK);
            }
        } else if (keepArdyOpen) {
            await split.time('bank', () => s.bot.closeBank().catch(() => undefined));
        }
        const toEnchant = Math.min(Math.max(0, forging.ringsNeeded - snapForging.forgingRings), snapForging.rubyRings, snapForging.cosmics);
        if (toEnchant > 0 && !over()) {
            if (!near(AL_KHARID_BANK, 5)) {
                const p = s.sdk.getState()?.player;
                if (p && p.worldX < 2900) await walkTo(DRAYNOR_BANK, 'Draynor waypoint');
                await walkTo(AL_KHARID_BANK, 'Al Kharid bank');
            }
            await openNearestOrTargetBank(AL_KHARID_BANK);
            await split.time('bank', () => depositPackIds(inv().map(i => i.id), true));
            const bankRows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            if (countById(bankRows, FIRE_RUNE) < toEnchant * 5) {
                const staff = selectSuperheatFireStaff(wornEquipmentIds(), inv(), bankRows);
                if (staff.id !== undefined && !staff.worn && held(staff.id) === 0) {
                    await withdrawItemsBatchFast(s, [{ id: staff.id, amount: 1 }], { stop: over, timeoutTicks: 8 });
                }
            }
            await s.bot.closeBank().catch(() => undefined);
            const ench = await split.time('bank', () => runItemMagicBanked(s, itemMagicRecipe('enchant:ruby_ring'), {
                count: toEnchant,
                cap: Math.min(left(), 200),
                members: true,
                stop: over,
            }));
            await waitTicks(s, 3);
            leg('forging-enchant', ench.casts);
            snapForging = await inspectTotals(AL_KHARID_BANK, inv().map(i => i.id));
        }
        forgingRingsReady = snapForging.forgingRings;
    }
    const useForgingSmelt = needFurnace && barType === 'iron' && forgingRingsReady > 0 && isMembers() && equipmentObserved(s.client as object);
    const useShiloSmelt =
        needFurnace &&
        !useForgingSmelt &&
        barType === 'iron' &&
        plan.ironBarsToSmelt >= 100 &&
        shiloUnlocked &&
        snap0.coins >= shiloMaxEntries * 20 + 600;

    // Walk to Shilo Village bank (4t from furnace, faster Ardougne->Brimhaven->Cart travel) when unlocked & funded, else Al Kharid bank.
    if (useShiloSmelt) {
        if (!near(SHILO_BANK, 2) && !over()) {
            await walkTo(SHILO_BANK, 'Shilo bank');
            if (!near(SHILO_BANK, 3) && !over()) {
                await openNearestOrTargetBank(SHILO_BANK);
                await s.bot.closeBank().catch(() => undefined);
            }
        }
    } else if (needFurnace && !near(AL_KHARID_BANK, 5) && !over()) {
        const p = s.sdk.getState()?.player;
        if (p && p.worldX < 2900) {
            await walkTo(DRAYNOR_BANK, 'Draynor waypoint');
        }
        await walkTo(AL_KHARID_BANK, 'Al Kharid bank');
    }
    if (needFurnace) leg('walk-furnace', 0);

    // Withdraw toll coins only for Al Kharid when needed and missing from pack.
    if (needFurnace && !useShiloSmelt && tollCoins > 0 && held(995) < tollCoins && !over()) {
        await openNearestOrTargetBank(AL_KHARID_BANK);
        const coinRow = s.sdk.getState()?.bank?.items.find(i => i.id === 995);
        if (coinRow && coinRow.count >= tollCoins - held(995)) {
            await s.bot.withdrawItem(coinRow, tollCoins - held(995));
            await waitUntil(s, () => held(995) >= tollCoins, { timeoutTicks: 5 });
        }
        await s.bot.closeBank().catch(() => undefined);
    }

    // Deposit mining tools, axes, and hammer before smelting/smithing so Al Kharid takes 28 ores and Varrock anvil makes 5 plates/trip.
    const smeltDepositClutter = [HAMMER, 946, 1511, 1265, 1267, 1269, 1271, 1273, 1275, ...WOOD_AXE_IDS];
    let barsSmelted = barsSuperheated;
    const shiloRoute = {
        bank: { ...SHILO_BANK },
        stand: { ...SHILO_FURNACE_STAND },
        furnace: { ...SHILO_FURNACE_LOC },
        access: 'shilo-furnace' as const,
        maxEntries: shiloMaxEntries,
        coinReserve: shiloCoinReserve,
    };
    // Steel first: an iron smelt that fails would eat the ore of the kit.
    if (kit.barsToSmelt > 0 && !over()) {
        const res = await split.time('smelt', () => runSmeltBatch(s, {
            bar: 'steel',
            cap: left(),
            maximum: kit.barsToSmelt,
            reserve: 0,
            mode: 'exact',
            depositExtraIds: smeltDepositClutter,
            ...(useShiloSmelt ? { route: shiloRoute } : {}),
            stop: over,
        }));
        if (!res.ok || res.made < kit.barsToSmelt) throw Error(`smith-furnace steel kit smelt failed: ${res.made}/${kit.barsToSmelt} (${res.failure})`);
        barsSmelted += res.made;
        leg('smelt-steel-kit', res.made);
    }
    if (!superheat && plan.ironBarsToSmelt > 0 && !over()) {
        let smeltGoal = plan.ironBarsToSmelt;
        for (let round = 0; round < 4 && smeltGoal > 0 && !over(); round++) {
            const forgingRound = useForgingSmelt && round === 0;
            const shiloRound = useShiloSmelt && round === 0;
            const smeltXpRate = Number(process.env.SMELT_XP_RATE ?? 25);
            const res = await split.time('smelt', () => runSmeltBatch(s, {
                bar: 'iron',
                cap: left(),
                maximum: smeltGoal,
                reserve: 0,
                mode: 'best-effort',
                depositExtraIds: smeltDepositClutter,
                ...(forgingRound
                    ? {
                          bonusGear: {
                              kind: 'forging' as const,
                              xpRate: Number.isSafeInteger(smeltXpRate) && smeltXpRate >= 1 && smeltXpRate <= 1000 ? smeltXpRate : 25,
                              maximumRings: forgingRingsReady,
                              ringReserve: 0,
                              spendWorn: true,
                          },
                      }
                    : {}),
                ...(shiloRound
                    ? { route: shiloRoute }
                    : {}),
                stop: over,
            }));
            barsSmelted += res.made;
            smeltGoal = Math.max(0, smeltGoal - res.made);
            leg('smelt', res.made);
            if (smeltGoal > 0 && round < 3 && !over()) {
                // An interrupted Shilo trip can leave nearly the whole supply untouched.
                const remaining = await inspectTotals(shiloRound ? SHILO_BANK : AL_KHARID_BANK);
                if (barType === 'iron' && opts.ironArrowTarget) {
                    const finish = planFrom(remaining, s.sdk.getSkillXp('Smithing') ?? xp0);
                    if (!finish.ironBarsToSmelt) {
                        plan = finish;
                        smeltGoal = 0;
                        break;
                    }
                }
                const topUpOres = ironOreTopUp(smeltGoal, remaining.ironOres);
                console.log(`SMITH_FURNACE_SHORT ${JSON.stringify({ smeltGoal, ore: remaining.ironOres, topUpOres, stop: res.stop, failure: res.failure })}`);
                if (!topUpOres) {
                    await walkTo(AL_KHARID_BANK, 'Al Kharid furnace bank');
                    leg('walk-furnace', 0);
                    continue;
                }
                const topUp = await runBankedRotationMining(s, {
                    siteKey: 'varrock-east-iron',
                    targetOres: topUpOres,
                    cap: left(),
                    stop: over,
                    keep: mineKeep,
                });
                addMineLegs(topUp);
                oresMined += topUp.banked;
                if (topUp.banked === 0) break;
                await walkTo(AL_KHARID_BANK, 'Al Kharid furnace bank');
                leg('mine-top-up', topUp.banked);
            }
        }
        if (smeltGoal > 0) throw Error(`smith-furnace iron smelt short by ${smeltGoal} bars`);
    }

    if (plan.steelBarsToSmelt > 0 && !over()) {
        const res = await split.time('smelt', () => runSmeltBatch(s, {
            bar: 'steel',
            cap: left(),
            maximum: plan.steelBarsToSmelt,
            reserve: 0,
            mode: 'exact',
            depositExtraIds: smeltDepositClutter,
            stop: over,
        }));
        if (!res.ok || res.made < plan.steelBarsToSmelt) {
            throw Error(`smith-furnace steel smelt failed: ${res.made}/${plan.steelBarsToSmelt} (${res.failure})`);
        }
        barsSmelted += res.made;
        leg('smelt-steel', res.made);
    }

    let platesSmithed = 0;
    if ((plan.platesToSmith > 0 || plan.tipBars > 0 || kit.nailBars + kit.hammerBars > 0) && !over()) {
        // Walk directly to Varrock West bank before calling runSmithBatch so Prince Ali free-toll accounts avoid the toll guard dialog.
        const smithBank = CATALOG_SMITH_BANK ? { ...CATALOG_SMITH_BANK, level: 0 } : { x: 3185, z: 3436, level: 0 };
        // One walk from Ardougne finds no route inside its search (research/smith-magic-strict.md), so teleport to Varrock when banked runes allow, else go by Draynor.
        if (!near(smithBank, 45)) {
            await split.time('walk', () => tryBankedStandardTeleport('varrock', useShiloSmelt ? SHILO_BANK : AL_KHARID_BANK));
        }
        const p = s.sdk.getState()?.player;
        if (p && p.worldX < 2900) await walkTo(DRAYNOR_BANK, 'Draynor waypoint for Varrock');
        await walkTo(smithBank, 'Varrock West bank');
        leg('walk-anvil', 0);
        const product = barType === 'iron' ? IRON_PLATEBODY : STEEL_PLATEBODY;
        const barId = barType === 'iron' ? IRON_BAR : STEEL_BAR;
        const clutter = inv().filter(i => i.id !== HAMMER && i.id !== barId && i.id !== product);
        if (clutter.length > 0 && !over()) {
            await openNearestOrTargetBank(smithBank);
            if (hasDirectChannel(s)) {
                const clutterIds = [...new Set(clutter.map(i => i.id).filter(id => id !== 995))];
                if (clutterIds.length) {
                    await depositItemsBatchFast(s, clutterIds.map(id => ({ id, amount: -1 })), { stop: over, timeoutTicks: 8 });
                }
                const coinItem = inv().find(i => i.id === 995);
                if (coinItem) await s.bot.depositItem(coinItem, -1);
            } else {
                for (const item of clutter) {
                    if (held(item.id) > 0) await s.bot.depositItem(item, -1);
                }
            }
        }
        for (const [id, maximum] of [[STEEL_NAILS, kit.nailBars], [STEEL_WARHAMMER, kit.hammerBars / 3]] as const) {
            if (!maximum || over()) continue;
            const res = await split.time('smith', () => runSmithBatch(s, { product: id, cap: left(), maximum, reserve: 0, stop: over }));
            if (!res.ok || res.made < maximum) throw Error(`smith-furnace steel kit ${id} failed: ${res.made}/${maximum} (${res.failure})`);
            leg(id === STEEL_NAILS ? 'steel-nails' : 'steel-warhammer', res.made);
        }
        const barReserve = barType === 'iron' ? reserveIronBars : 0;
        for (const [id, maximum] of [[IRON_ARROWHEADS, plan.tipBars], [product, plan.platesToSmith]] as const) {
            if (!maximum || over()) continue;
            const res = await split.time('smith', () => runSmithBatch(s, {
                product: id, cap: left(), maximum, reserve: barReserve, stop: over,
            }));
            if (!res.ok || res.made < maximum) {
                throw Error(`smith-furnace anvil ${id} failed: ${res.made}/${maximum} (${res.failure})`);
            }
            if (id === product) platesSmithed = res.made;
            leg(id === product ? 'anvil' : 'arrowtips', res.made);
        }
    }

    const cachedObs = platesSmithed > 0 && near({ ...CATALOG_SMITH_BANK, level: 0 }, 5) ? s.bankObservation?.() : null;
    const finalSnap = cachedObs
        ? {
              ironBars: held(IRON_BAR) + countById(cachedObs.items, IRON_BAR),
              ironTips: held(IRON_ARROWHEADS) + countById(cachedObs.items, IRON_ARROWHEADS),
              ironArrows: held(IRON_ARROWS) + countById(cachedObs.items, IRON_ARROWS),
              steelBars: held(STEEL_BAR) + countById(cachedObs.items, STEEL_BAR),
              ironOres: held(IRON_ORE) + countById(cachedObs.items, IRON_ORE),
              coal: held(COAL_ID) + countById(cachedObs.items, COAL_ID),
              hammer: held(HAMMER) + countById(cachedObs.items, HAMMER),
              coins: held(995) + countById(cachedObs.items, 995),
          }
        : await inspectTotals({ ...CATALOG_SMITH_BANK, level: 0 });
    const finalLevel = s.sdk.getSkill('Smithing')?.baseLevel ?? 0;
    if (finalSnap.ironTips + finalSnap.ironArrows < (opts.ironArrowTarget ?? 0)) {
        throw Error(`smith-furnace missing arrow stock: ${finalSnap.ironTips} tips and ${finalSnap.ironArrows} arrows`);
    }
    const finalXp = s.sdk.getSkillXp('Smithing') ?? 0;
    const ok = finalLevel >= targetLevel && finalSnap.ironBars >= reserveIronBars && !over();
    if (!ok) {
        throw Error(`smith-furnace incomplete: level=${finalLevel}/${targetLevel} xp=${finalXp}/${plan.xpTarget} ironBars=${finalSnap.ironBars}/${reserveIronBars} split=${JSON.stringify(tickFields())}`);
    }
    return {
        ok,
        barType,
        smithingLevel: finalLevel,
        smithingXp: finalXp,
        ironBarsBanked: finalSnap.ironBars,
        ironTipsBanked: finalSnap.ironTips,
        steelBarsBanked: finalSnap.steelBars,
        steelKit: { nailBars: kit.nailBars, hammerBars: kit.hammerBars },
        oresMined,
        coalMined,
        barsSmelted,
        barsSuperheated,
        platesSmithed,
        ticks: s.tick() - start,
        ...tickFields(),
    };
}

export async function runSmithingCli(
    method: string,
    botName: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
) {
    if (method === 'furnace-loop') {
        const targetLevel = Number(restArgs[0] ?? env.TARGET_LEVEL ?? 99);
        const reserveIronBars = Number(restArgs[1] ?? env.RESERVE_BARS ?? 119);
        const barType = ((restArgs[2] ?? env.BAR_TYPE ?? 'iron').toLowerCase() === 'steel' ? 'steel' : 'iron') as 'iron' | 'steel';
        const cap = Number(restArgs[3] ?? env.CAP ?? 40000);
        let stopped = false;
        const s = await openBot(botName, { onStop: async () => { stopped = true; } }).catch(e => finish([], false, `login: ${String(e)}`));
        const owner = actionSessionOwner(s, () => stopped);
        try {
            const result = await runSmithFurnaceLoop(s, { targetLevel, reserveIronBars, barType, cap, superheat: env.SUPERHEAT === '1', stop: () => stopped });
            console.log('SMITH_FURNACE_RESULT ' + JSON.stringify(result));
            await finishActionSession(owner, result.ok, `furnace-loop ${JSON.stringify(result)}`);
        } catch (e) {
            await finishActionSession(owner, false, String(e));
        }
        return;
    }
    if (method === 'cannonballs') return runCannonballsCli(botName, restArgs, env);
    if (method === 'smith' || method === 'anvil') return runSmeltBarsCli(botName, restArgs, { ...env, ORDER_ACTION: 'smith' });
    return runSmeltBarsCli(botName, restArgs, env);
}
