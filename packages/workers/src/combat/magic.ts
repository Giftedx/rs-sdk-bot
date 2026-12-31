import { isFleetAccountName } from '../../../core/src/account-name';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isStopFilePresent } from '../stop';
import type { NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';

const require = createRequire(import.meta.url);
let cachedPathfinding: typeof import('../../../../vendor/rs-sdk/sdk/pathfinding') | undefined;
let cachedRsmod: typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') | undefined;
const loadPathfinding = () => (cachedPathfinding ??= require('../../../../vendor/rs-sdk/sdk/pathfinding') as typeof import('../../../../vendor/rs-sdk/sdk/pathfinding'));
const loadRsmod = () => (cachedRsmod ??= require('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder'));
import { bankShut, depositBatchFast, ensureBankOpen, fastBankWaitUntil, leaveBank, withdrawBatchFast, type FastBankSession } from '../../../core/src/bank-trip';
import { isGameText } from '../../../core/src/game-messages';
import { accountOf, finish, getWorld, openBot, randomEventsOf } from '../../../core/src/bot';
import { awaitLogoutQuiet, LOGOUT_QUIET_TICKS, logoutQuiet } from '../../../core/src/combat-end';
import { equipmentObserved } from '../../../core/src/container-observation';
import { objId } from '../../../core/src/content-facts';
import { depositObserved } from '../../../core/src/deposit';
import { componentId } from '../../../core/src/logout';
import { nativeNpcSpell, npcCastEffect, selectMagicTarget, type NpcSpell } from '../../../core/src/magic-data';
import { questFoodDefinitions, startQuestSustain } from '../../../core/src/sustain';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { loadTravel } from '../../../core/src/travel';
import { knownBanks } from '../../../core/src/trip';
import { depositAllFast, openBankFast, withdrawManyFast } from '../../../core/src/bank-fast';
import { goTo, sessionWalker, walkPath, type PathPoint } from '../../../core/src/walk';
import { executeShopToolPurchase, reconcileBankTool, sessionToolHooks } from '../gather/tools';
import {
    approach,
    leaveTutorial,
    onTutorialIsland,
    walkTargetPersist,
} from '../logistics/walk';
import { LUMBRIDGE_TO_DRAYNOR, NORTH_BANK } from '../logistics/trade-helpers';
import { buyWithBudget, maximumUnitCost, PROFILES } from '../market/shop-buy';
import { chickenTrainingProfile } from './chickens';
import { canUseFastBankDirect } from './tick-combat';
import {
    bestElementalStaffForRunes,
    ELEMENTAL_STAFF_RUNES,
    planMagicStaffShopUpgrade,
    readSkillLevels,
    reconcileCombatLoadout,
} from './gear';
import {
    combatMagicRecipe,
    combatSpellCosts,
    eatBetweenCasts,
    elementalRuneCost,
    runHighAlch,
    type MagicRecipe,
} from './survivability';
import type { CombatSession } from './types';
import { xpForLevel } from './xp';
import { countById } from '../../../core/src/inventory-count';

export { awaitLogoutQuiet, LOGOUT_QUIET_TICKS, logoutQuiet, nativeNpcSpell, npcCastEffect, selectMagicTarget, type NpcSpell };

export const AIR = 556;
export const MIND = 558;
export const EARTH = 557;
export const WATER = 555;
export const BODY = 559;
export const COINS = 995;

const CONTENT_ROOT = resolve(import.meta.dir, '../../../../vendor/rs-sdk/server/content/scripts');

export interface NativeCombatTeleport {
    name: string;
    component: string;
    level: number;
    members: boolean;
    runes: Record<number, number>;
    to: { x: number; z: number; level: number };
}

let combatMagicSpellsText: string | undefined;
const combatTeleportCache = new Map<string, NativeCombatTeleport>();

export function nativeCombatTeleport(name: string): NativeCombatTeleport {
    if (!/^(varrock|lumbridge|falador|camelot|ardougne|watchtower|trollheim)$/.test(name)) {
        throw Error('unsupported native teleport');
    }
    let cached = combatTeleportCache.get(name);
    if (!cached) {
        const text = (combatMagicSpellsText ??= readFileSync(resolve(CONTENT_ROOT, 'skill_magic/configs/magic_spells.dbrow'), 'utf8'));
        const body = text.split('[magic_spell_teleport_' + name + ']')[1]?.split('\n[')[0];
        if (!body) throw Error('native teleport missing');
        const field = (key: string) => body.match(new RegExp('^data=' + key + ',(.+)$', 'm'))?.[1]?.trim();
        const parts = field('runesrequired')!.split(',');
        const runes: Record<number, number> = {};
        for (let i = 0; i < parts.length; i += 2) {
            if (parts[i] !== 'null') runes[objId(parts[i]!)] = Number(parts[i + 1]);
        }
        const [level, mx, mz, lx, lz] = field('tele_coord')!.split('_').map(Number);
        cached = {
            name,
            component: 'magic:' + name + '_teleport',
            level: Number(field('levelrequired')),
            members: field('members') === 'true',
            runes,
            to: { x: mx! * 64 + lx!, z: mz! * 64 + lz!, level: level! },
        };
        combatTeleportCache.set(name, cached);
    }
    return { ...cached, runes: { ...cached.runes }, to: { ...cached.to } };
}

function teleportLanded(
    t: NativeCombatTeleport,
    costs: Record<number, number>,
    before: Record<number, number>,
    after: Record<number, number>,
    xp0: number,
    xp1: number,
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(costs)]);
    return (
        xp1 > xp0 &&
        [...keys].every(k => (before[Number(k)] ?? 0) - (after[Number(k)] ?? 0) === (costs[Number(k)] ?? 0)) &&
        !!p &&
        p.level === t.to.level &&
        Math.max(Math.abs(p.worldX - t.to.x), Math.abs(p.worldZ - t.to.z)) <= 2
    );
}

export async function runCombatTeleport(
    s: CombatSession,
    t: NativeCombatTeleport,
    o: { casts: number; cap: number; members?: boolean; stop?: () => boolean },
) {
    if (!Number.isSafeInteger(o.casts) || o.casts < 1 || o.casts > 1000 || !Number.isSafeInteger(o.cap) || o.cap < 1 || o.cap > 100000) {
        throw Error('invalid finite teleport limits');
    }
    if (t.members && !o.members) throw Error('member teleport requires explicit member batch scope');
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const xp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const counts = () => {
        const r: Record<number, number> = {};
        for (const i of inv()) r[i.id] = (r[i.id] ?? 0) + i.count;
        return r;
    };
    const p0 = st()?.player;
    const hp0 = hp();
    if (!p0 || hp0 < 10 || (s.sdk.getSkill('Magic')?.level ?? 0) < t.level) throw Error('teleport entry player/level unknown');
    let ended = false;
    let casts = 0;
    let failure = '';
    let stop = 'target';
    void s.ended.then(() => {
        ended = true;
    });
    const start = s.tick();
    const xp0 = xp();
    const over = () =>
        ended ||
        !!o.stop?.() ||
        s.tick() - start >= o.cap ||
        !st()?.player ||
        st()?.player?.lifeId !== p0.lifeId ||
        hp() < hp0;
    try {
        while (casts < o.casts && !over()) {
            await s.bot.dismissBlockingUI();
            if (over()) break;
            const costs = Object.fromEntries(
                Object.entries(t.runes).map(([id, n]) => [id, elementalRuneCost(Number(id), n, s.sdk.getEquipment(), o.members ?? false)]),
            ) as Record<number, number>;
            const b = counts();
            const x0 = xp();
            if (Object.entries(costs).some(([id, n]) => (b[Number(id)] ?? 0) < n)) {
                stop = 'runes';
                break;
            }
            const reply = (await s.direct({ type: 'clickComponent', componentId: componentId(t.component), reason: 'SDK' })) as {
                success?: boolean;
            };
            if (reply?.success === false) throw Error('teleport dispatch refused');
            await waitUntil(s, () => over() || teleportLanded(t, costs, b, counts(), x0, xp(), st()?.player), {
                timeoutTicks: Math.min(15, Math.max(1, o.cap - (s.tick() - start))),
            });
            if (!teleportLanded(t, costs, b, counts(), x0, xp(), st()?.player)) {
                throw Error('teleport rune/XP/destination effect missing; check native quest, scroll and member requirements');
            }
            casts++;
        }
        if (casts !== o.casts && stop === 'target') stop = 'stopped/cap';
    } catch (e) {
        failure = String(e);
        stop = 'failure';
    }
    return {
        ok: !failure && !over() && casts === o.casts,
        stop,
        failure,
        casts,
        combos: 0,
        magicXp: xp() - xp0,
        ticks: s.tick() - start,
    };
}

export function magicStopRequested(
    actor: string,
    stopped = false,
    exists: (path: string) => boolean = existsSync,
    stopFile = process.env.STOP_FILE,
) {
    return stopped || isStopFilePresent(actor, ['.practice/stop-microbot-magic'], exists, stopFile);
}

export interface NpcMagicOptions {
    npc: number;
    casts: number;
    cap: number;
    splashOnly?: boolean;
    combo?: MagicRecipe;
    teleport?: string;
    members?: boolean;
    hpFloor?: number;
    /** Ticks to wait for a respawn when no target stands (default 0: stop at once). */
    targetWait?: number;
    stop?: () => boolean;
    environmentDelta?: () => Readonly<Record<number, number>>;
    ownedPassiveTarget?: (target: NearbyNpc) => boolean;
    runComboItem?: (s: CombatSession, recipe: MagicRecipe, o: { count: number; cap: number; members?: boolean; stop?: () => boolean }) => Promise<{ ok: boolean; stop: string }>;
    runComboTeleport?: (s: CombatSession, tele: NativeCombatTeleport, o: { casts: number; cap: number; members?: boolean; stop?: () => boolean }) => Promise<{ ok: boolean; stop: string }>;
}

export async function runNpcMagic(s: CombatSession, spell: NpcSpell, o: NpcMagicOptions) {
    if (![o.npc, o.casts, o.cap].every(Number.isSafeInteger) || o.npc < 0 || o.casts < 1 || o.casts > 1000 || o.cap < 1 || o.cap > 100000) {
        throw Error('invalid finite NPC magic limits');
    }
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const xp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const hpxp = () => s.sdk.getSkillXp('Hitpoints') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const counts = () => {
        const r: Record<number, number> = {};
        for (const i of inv()) r[i.id] = (r[i.id] ?? 0) + i.count;
        return r;
    };
    if (spell.members && !o.members) throw Error('member NPC spell requires explicit member batch scope');
    const checkWorn = () => {
        if (spell.requiredWorn !== undefined && !s.sdk.getEquipment().some(i => i.slot === 3 && i.id === spell.requiredWorn)) {
            throw Error('NPC spell requires worn staff ' + spell.requiredWorn);
        }
    };
    checkWorn();
    const p0 = st()?.player;
    const hp0 = hp();
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    if (!p0 || hp0 < 10 || !Number.isInteger(own) || (s.sdk.getSkill('Magic')?.level ?? 0) < spell.level) {
        throw Error('NPC magic player/skill/owner state unknown');
    }
    const hpFloor = o.hpFloor ?? hp0;
    if (!Number.isSafeInteger(hpFloor) || hpFloor < 10 || hpFloor > hp0) {
        throw Error('NPC magic HP floor must be integer10..initialHP');
    }
    const life0 = p0.lifeId;
    const respawns0 = p0.respawnCount ?? 0;
    const level0 = p0.level;
    const x0 = p0.worldX;
    const z0 = p0.worldZ;
    const autocastMode = (s.client as { var?: number[] } | undefined)?.var?.[108];
    if (!Number.isSafeInteger(autocastMode)) throw Error('NPC magic autocast mode unknown');
    if (autocastMode === 3) throw Error('disable native autocast before finite NPC magic');
    const teleport = o.teleport ? nativeCombatTeleport(o.teleport) : undefined;
    if (teleport?.members && !o.members) throw Error('member combo teleport requires member scope');
    const start = s.tick();
    const xp0 = xp();
    const hpxp0 = hpxp();
    const avoid = new Set<number>();
    let ended = false;
    let casts = 0;
    let combos = 0;
    let attempts = 0;
    let failure = '';
    let stop = 'target';
    const environmentReceipts: { before: Record<number, number>; after: Record<number, number>; delta: Record<number, number> }[] = [];
    void s.ended.then(() => {
        ended = true;
    });
    const unsafe = () => {
        const p = st()?.player;
        return (
            !p ||
            p.isDead ||
            p.lifeId !== life0 ||
            (p.respawnCount ?? 0) > respawns0 ||
            hp() < hpFloor ||
            !(
                (p.level === level0 && Math.max(Math.abs(p.worldX - x0), Math.abs(p.worldZ - z0)) <= 10) ||
                (teleport && p.level === teleport.to.level && Math.max(Math.abs(p.worldX - teleport.to.x), Math.abs(p.worldZ - teleport.to.z)) <= 10)
            )
        );
    };
    const over = () => ended || unsafe() || !!o.stop?.() || s.tick() - start >= o.cap;
    const castItemCombo = async (recipe: MagicRecipe) => {
        if (o.runComboItem) return o.runComboItem(s, recipe, { count: 1, cap: Math.max(1, o.cap - (s.tick() - start)), members: o.members, stop: over });
        return runHighAlch(s, recipe, { count: 1, cap: Math.max(1, o.cap - (s.tick() - start)), members: o.members, stop: over });
    };
    try {
        while (casts < o.casts && attempts < o.casts * 3 && !over()) {
            checkWorn();
            await s.bot.dismissBlockingUI();
            if (over()) break;
            let target = selectMagicTarget(st()?.nearbyNpcs ?? [], o.npc, avoid, own!, o.ownedPassiveTarget);
            if (!target && (o.targetWait ?? 0) > 0) {
                await waitUntil(s, () => over() || !!selectMagicTarget(st()?.nearbyNpcs ?? [], o.npc, avoid, own!, o.ownedPassiveTarget), {
                    timeoutTicks: o.targetWait!,
                });
                if (over()) break;
                target = selectMagicTarget(st()?.nearbyNpcs ?? [], o.npc, avoid, own!, o.ownedPassiveTarget);
            }
            if (!target) {
                stop = 'no eligible target';
                break;
            }
            const costs = Object.fromEntries(
                Object.entries(spell.runes).map(([id, n]) => [id, elementalRuneCost(Number(id), n, s.sdk.getEquipment(), o.members ?? false)]),
            ) as Record<number, number>;
            const environmentBefore = { ...o.environmentDelta?.() };
            const envDeltaNow = () => {
                const environmentAfter = o.environmentDelta?.() ?? {};
                return Object.fromEntries(
                    [...new Set([...Object.keys(environmentBefore), ...Object.keys(environmentAfter)])].map(k => [
                        k,
                        (environmentAfter[+k] ?? 0) - (environmentBefore[+k] ?? 0),
                    ]),
                );
            };
            const before = counts();
            const castXp0 = xp();
            const hpXp0 = hpxp();
            if (Object.entries(costs).some(([id, n]) => (before[Number(id)] ?? 0) < n)) {
                stop = 'runes';
                break;
            }
            if (target.inCombat && target.targetIndex === -1) {
                const current = st()?.nearbyNpcs.find(n => n.index === target.index);
                if (!current || current.id !== target.id || current.targetIndex !== -1 || !o.ownedPassiveTarget?.(current)) {
                    throw Error('NPC passive target ownership changed before cast');
                }
            }
            attempts++;
            const dispatchTick = s.tick();
            const result = (await s.direct({ type: 'spellOnNpc', npcIndex: target.index, spellComponent: componentId(spell.component), reason: 'SDK' })) as {
                success?: boolean;
            };
            if (result?.success === false) throw Error('NPC spell dispatch refused');
            // player_magic.rs2 applies rune debit, spell XP, and combat HP XP synchronously on cast tick (>= dispatchTick + 1).
            await waitUntil(
                s,
                () => over() || (s.tick() > dispatchTick && npcCastEffect(costs, before, counts(), castXp0, xp(), envDeltaNow()) !== 'none'),
                { timeoutTicks: Math.min(12, Math.max(1, o.cap - (s.tick() - start))) },
            );
            const castTick = s.tick();
            const environment = envDeltaNow();
            const after = counts();
            const effect = npcCastEffect(costs, before, after, castXp0, xp(), environment);
            if (o.environmentDelta) environmentReceipts.push({ before, after, delta: environment });
            if (effect === 'none') {
                if (Object.values(environment).some(Boolean)) throw Error('known environment settled without cast receipt; no repeated input');
                avoid.add(target.index);
                continue;
            }
            if (effect !== 'cast') throw Error('NPC spell debit/XP mismatch');
            casts++;
            if (o.splashOnly && hpxp() !== hpXp0) throw Error('splash-only cast dealt damage');
            if (o.combo && !over()) {
                const r = await castItemCombo(o.combo);
                if (!r.ok) throw Error('combo item cast ' + r.stop);
                combos++;
            }
            if (teleport && !over()) {
                const runTele = o.runComboTeleport ?? runCombatTeleport;
                const r = await runTele(s, teleport, { casts: 1, cap: Math.max(1, o.cap - (s.tick() - start)), members: o.members, stop: over });
                if (!r.ok) throw Error('NPC teleport combo ' + r.stop);
            }
            console.log('NPC_MAGIC_CAST ' + JSON.stringify({ casts, combos, target: target.index, spell: spell.name, tick: s.tick() }));
            // player_magic.rs2:188 sets %action_delay = map_clock + 5 and queues projectile impact/retaliate
            // via npc_queue(..., duration / 30 + 1); settling to castTick + 4 honors stop/hit settlement on
            // single-cast callers (e.g. TBWT Monkey) and exact 5t/cast dispatch cadence on multi-cast runs.
            if (!over() && s.tick() < castTick + 4) {
                const remainingWait = Math.min(castTick + 4 - s.tick(), Math.max(1, o.cap - (s.tick() - start)));
                await waitUntil(s, () => over() || s.tick() >= castTick + 4, { timeoutTicks: remainingWait });
            }
        }
        if (casts !== o.casts && stop === 'target') stop = over() ? 'stopped/cap' : 'attempt budget';
    } catch (e) {
        failure = String(e);
        stop = 'failure';
    }
    return {
        ok: !failure && !over() && casts === o.casts && (!o.combo || combos === casts),
        stop,
        failure,
        casts,
        combos,
        attempts,
        magicXp: xp() - xp0,
        hitpointsXp: hpxp() - hpxp0,
        ticks: s.tick() - start,
        environmentReceipts,
    };
}

/**
 * Cast sites of the banked NPC magic run. The Ardougne cow field tile is inside the fence: from the fence tile the
 * magic-npc worker finds no cow in reach (skiller-bench-cases.ts extra:magic-bolt-cows-fire).
 */
export const NPC_MAGIC_SITES: Readonly<Record<string, { x: number; z: number; level: number }>> = {
    'ardougne-cows': { x: 2663, z: 3347, level: 0 },
};

/** Casts to reach `level` at a mean XP a cast, rounded up; 0 at or above the level. */
export function castsToLevel(xp: number, level: number, xpPerCast: number): number {
    if (!(xpPerCast > 0)) throw Error('XP a cast must be positive');
    return Math.max(0, Math.ceil((xpForLevel(level) - xp) / xpPerCast));
}

/**
 * The casts the held runes pay for (pack and bank, at the spell's cost after the worn staff), at most `maxCasts`,
 * and the bank withdrawals that put those runes in the pack.
 */
export function npcMagicRuneTake(
    costs: Readonly<Record<number, number>>,
    pack: Readonly<Record<number, number>>,
    bank: Readonly<Record<number, number>>,
    maxCasts: number,
): { casts: number; take: { id: number; amount: number }[] } {
    const paid = Object.entries(costs)
        .map(([id, n]) => [Number(id), n] as const)
        .filter(([, n]) => n > 0);
    const casts = Math.max(0, Math.min(maxCasts, ...paid.map(([id, n]) => Math.floor(((pack[id] ?? 0) + (bank[id] ?? 0)) / n))));
    const take = paid
        .map(([id, n]) => ({ id, amount: Math.min(bank[id] ?? 0, Math.max(0, casts * n - (pack[id] ?? 0))) }))
        .filter(t => t.amount > 0);
    return { casts, take };
}

/**
 * NPC magic from the bank to a Magic level: at the nearest bank, wield the best owned elemental staff for the spell's
 * runes, take the spell's runes, walk to the site, and cast until the level, until the runes run out, or until
 * maxCasts. A run that ends on spent runes is ok, so a later step can train the rest with another method.
 */
export async function runNpcMagicBanked(
    s: CombatSession,
    spell: NpcSpell,
    o: {
        npc: number;
        untilLevel: number;
        maxCasts: number;
        cap: number;
        site: { x: number; z: number; level: number };
        members?: boolean;
        hpFloor?: number;
        targetWait?: number;
        stop?: () => boolean;
        castNpc?: typeof runNpcMagic;
    },
) {
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const level = () => s.sdk.getSkill('Magic')?.baseLevel ?? 0;
    const xp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const members = o.members ?? false;
    const castNpc = o.castNpc ?? runNpcMagic;
    const start = s.tick();
    const xp0 = xp();
    let casts = 0;
    let stop = '';
    const result = () => ({ ok: level() >= o.untilLevel || stop === 'runes', level: level(), xp: xp() - xp0, casts, stop, ticks: s.tick() - start });
    if (level() >= o.untilLevel) {
        stop = 'already at target';
        return result();
    }
    const over = () => !!o.stop?.() || s.tick() - start >= o.cap;
    const tally = (items: readonly ItemCount[]) => {
        const r: Record<number, number> = {};
        for (const i of items) r[i.id] = (r[i.id] ?? 0) + i.count;
        return r;
    };
    const costs = () =>
        Object.fromEntries(Object.entries(spell.runes).map(([id, n]) => [id, elementalRuneCost(Number(id), n, s.sdk.getEquipment(), members)])) as Record<number, number>;
    const castsHeld = () => npcMagicRuneTake(costs(), tally(inv()), {}, o.maxCasts - casts).casts;
    const p0 = st()?.player;
    if (!p0) throw Error('npc magic bank: position unknown');
    const d = (a: { worldX: number; worldZ: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.worldX - b.x), Math.abs(a.worldZ - b.z));
    const bank = knownBanks()
        .filter(b => b.level === 0)
        .sort((a, b) => d(p0, a) - d(p0, b))[0];
    if (!bank) throw Error('npc magic bank: no known bank');
    const toBank = await walkTargetPersist(s as never, bank);
    if (!toBank.ok) throw Error(`npc magic bank: walk to ${bank.x},${bank.z} failed: ${toBank.reason ?? ''} ${toBank.detail ?? ''}`);
    const runeIds = Object.entries(spell.runes).flatMap(([id, n]) => Array.from({ length: n }, () => Number(id)));
    await prepareSplashStaffAtBank(s, { xp: xp(), target: o.untilLevel, runeIds, members, stop: over });
    if (!st()?.bank?.isOpen) throw Error('npc magic bank: bank did not open');
    const bankItems = () => s.bankObservation?.()?.items ?? st()?.bank?.items ?? [];
    const spellRunes = new Set(Object.keys(spell.runes).map(Number));
    const clutter = [...new Set(inv().map(i => i.id))].filter(id => !spellRunes.has(id));
    if (clutter.length && !(await depositAllFast(s as never, clutter)).success) throw Error('npc magic bank: deposit failed');
    const plan = npcMagicRuneTake(costs(), tally(inv()), tally(bankItems()), o.maxCasts);
    if (plan.take.length) {
        const before = tally(inv());
        await withdrawManyFast(s as never, plan.take, { timeoutTicks: 10 });
        const short = plan.take.find(t => countItems(inv(), t.id) < (before[t.id] ?? 0) + t.amount);
        if (short && !(await waitUntil(s, () => plan.take.every(t => countItems(inv(), t.id) >= (before[t.id] ?? 0) + t.amount), { timeoutTicks: 10 }))) {
            throw Error(`npc magic bank: withdraw ${short.amount}x${short.id} failed`);
        }
    }
    await s.bot.closeBank();
    await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 10 });
    console.log('NPC_MAGIC_BANK ' + JSON.stringify({ bank, casts: plan.casts, take: plan.take, weapon: s.sdk.getEquipment().find(i => i.slot === 3)?.id ?? null }));
    const toSite = async () => {
        const there = await walkTargetPersist(s as never, o.site);
        if (!there.ok) throw Error(`npc magic bank: walk to ${o.site.x},${o.site.z} failed: ${there.reason ?? ''} ${there.detail ?? ''}`);
    };
    const hpFloor = o.hpFloor ?? Math.max(10, Math.ceil(hp() / 2));
    let idle = 0;
    while (level() < o.untilLevel) {
        if (over()) {
            stop = o.stop?.() ? 'stopped' : 'cap';
            break;
        }
        const n = Math.min(1000, castsHeld());
        if (n < 1) {
            stop = casts >= o.maxCasts ? 'max casts' : 'runes';
            break;
        }
        if (hp() <= hpFloor) {
            stop = `hitpoints ${hp()} at the floor ${hpFloor}`;
            break;
        }
        const p = st()?.player;
        if (!p || p.level !== o.site.level || d(p, o.site) > 5) await toSite();
        const r = await castNpc(s, spell, {
            npc: o.npc,
            casts: n,
            cap: Math.min(100000, Math.max(1, o.cap - (s.tick() - start))),
            members,
            hpFloor: Math.min(hpFloor, hp()),
            targetWait: o.targetWait,
            stop: () => over() || level() >= o.untilLevel,
        });
        casts += r.casts;
        console.log('NPC_MAGIC_BATCH ' + JSON.stringify({ casts: r.casts, stop: r.stop, failure: r.failure, level: level(), tick: s.tick() - start }));
        if (r.failure) {
            stop = r.failure;
            break;
        }
        if (r.stop === 'runes') continue;
        idle = r.casts > 0 ? 0 : idle + 1;
        if (idle >= 3) {
            stop = r.stop;
            break;
        }
    }
    return result();
}

export async function runNpcMagicCli(
    args: readonly string[],
    env: Record<string, string | undefined>,
    hooks: {
        comboRecipe?: (mode: string, item?: string) => MagicRecipe;
        runComboItem?: NpcMagicOptions['runComboItem'];
        runComboTeleport?: NpcMagicOptions['runComboTeleport'];
    } = {},
) {
    let s: CombatSession | undefined;
    let stopped = false;
    try {
        const [account, name, npc, casts, cap] = args;
        if (!account || !name || npc === undefined) throw Error('account, native spell and NPC ID required');
        const spell = nativeNpcSpell(name);
        const combo = env.COMBO_ALCH
            ? hooks.comboRecipe
                ? hooks.comboRecipe(env.COMBO_ALCH, env.ALCH_ITEM)
                : combatMagicRecipe(env.COMBO_ALCH as 'low-alch' | 'high-alch', env.ALCH_ITEM!)
            : undefined;
        // NPC_SITE runs the banked form: <casts> is then the most casts, and UNTIL_LEVEL (default 99) ends the run.
        const site = env.NPC_SITE ? NPC_MAGIC_SITES[env.NPC_SITE] : undefined;
        if (env.NPC_SITE && !site) throw Error(`NPC_SITE must be ${Object.keys(NPC_MAGIC_SITES).join(' or ')}, not ${env.NPC_SITE}`);
        s = await openBot(account, {
            onStop: async () => {
                stopped = true;
            },
        });
        if (site) {
            const r = await runNpcMagicBanked(s, spell, {
                npc: Number(npc),
                untilLevel: Number(env.UNTIL_LEVEL ?? 99),
                maxCasts: Number(casts ?? 1000),
                cap: Number(cap ?? 20000),
                site,
                members: env.MEMBERS === '1',
                ...(env.HP_FLOOR ? { hpFloor: Number(env.HP_FLOOR) } : {}),
                ...(env.TARGET_WAIT ? { targetWait: Number(env.TARGET_WAIT) } : {}),
                stop: () => magicStopRequested(account, stopped),
            });
            console.log('NPC_MAGIC_BANKED_RESULT ' + JSON.stringify(r));
            await finish([s], r.ok, `mode=magic-npc-banked level=${r.level} xp=${r.xp} casts=${r.casts} ticks=${r.ticks} stop=${r.stop}`);
            return;
        }
        const r = await runNpcMagic(s, spell, {
            npc: Number(npc),
            casts: Number(casts ?? 1),
            cap: Number(cap ?? 1200),
            splashOnly: env.SPLASH_ONLY === '1',
            combo,
            teleport: env.COMBO_TELEPORT,
            members: env.MEMBERS === '1',
            ...(env.HP_FLOOR ? { hpFloor: Number(env.HP_FLOOR) } : {}),
            ...(env.TARGET_WAIT ? { targetWait: Number(env.TARGET_WAIT) } : {}),
            stop: () => magicStopRequested(account, stopped),
            runComboItem: hooks.runComboItem,
            runComboTeleport: hooks.runComboTeleport,
        });
        console.log('NPC_MAGIC_RESULT ' + JSON.stringify(r));
        await finish([s], r.ok, JSON.stringify(r));
    } catch (e) {
        await finish(s ? [s] : [], false, String(e));
    }
}

// --- Splash training (Ardougne cow fence & Lumbridge chicken coop) ---

type ItemCount = { id: number; count: number };
export const ALL_ELEMENTAL_STAFF_IDS = Object.keys(ELEMENTAL_STAFF_RUNES).map(Number);

export function freeRunesFromEquipment(equipment: readonly { id: number; slot: number }[] = []): Set<number> {
    const out = new Set<number>();
    const weapon = equipment.find(e => e.slot === 3);
    if (!weapon) return out;
    for (const r of ELEMENTAL_STAFF_RUNES[weapon.id] ?? []) out.add(r);
    return out;
}

export const SPLASH_SPELLS = [
    { level: 19, component: 'magic:curse', xp: 725, runes: { [BODY]: 1, [WATER]: 2, [EARTH]: 3 } },
    { level: 11, component: 'magic:weaken', xp: 525, runes: { [BODY]: 1, [WATER]: 3, [EARTH]: 2 } },
    { level: 3, component: 'magic:confuse', xp: 325, runes: { [BODY]: 1, [WATER]: 3, [EARTH]: 2 } },
    { level: 1, component: 'magic:wind_strike', xp: 137, runes: { [MIND]: 1, [AIR]: 1 } },
] as const;

export const SPLASH_RUNES = [BODY, WATER, EARTH, MIND, AIR] as const;
export const SPLASH_TILE = { x: 2664, z: 3339 };
export const COWS = [81, 397] as const;
export const COW_SIZE = 2;
export const CAST_RANGE = 9;

/** The caged animals of the Ardougne zoo with an attack option: monkey, snake, scorpion, pit scorpion and wolf (all.npc). */
const ZOO_CAGED: readonly number[] = [132, 128, 107, 109, 95];

export interface SplashSite {
    tile: { x: number; z: number };
    target: (n: { id: number; name: string }) => boolean;
    size: number;
    bank: boolean;
    hpFloor?: number;
    /** Takes the second-best debuff on a target that the best one still holds. A site with a bank always does. */
    debuffs?: boolean;
}

export const SPLASH_SITES: Readonly<Record<string, SplashSite>> = {
    ardougne: { tile: SPLASH_TILE, target: n => (COWS as readonly number[]).includes(n.id), size: COW_SIZE, bank: true },
    coop: { tile: { x: 3229, z: 3292 }, target: n => /^chicken$/i.test(n.name), size: 1, bank: false, hpFloor: 5 },
    // Between the cages of the Ardougne zoo. Most of its monkeys only talk.
    zoo: { tile: { x: 2607, z: 3275 }, target: n => ZOO_CAGED.includes(n.id), size: 1, bank: false, hpFloor: 5, debuffs: true },
};

export function splashSite(name = 'ardougne'): SplashSite {
    const site = SPLASH_SITES[name];
    if (!site) throw Error(`SPLASH_SITE must be ${Object.keys(SPLASH_SITES).join(' or ')}, not ${name}`);
    return site;
}

/** Ticks between two points of a lowered stat (npc config regenrate, 100 when none is set). */
export const REGEN_TICKS = 100;
/** The ticks that a refused cast costs. */
const REFUSED_TICKS = 3;
/** A target farther off often walks out of range before the cast lands. */
const SURE_RANGE = 7;
// spotanim.pack 85=failedspell_impact: the graphic a splashed spell puts on its target.
export const FAILED_SPELL_SPOTANIM = 85;
export const MISS_TICKS = 10;
export const CAST_GAP = 5;
export const CAST_WAIT = 4;
const countItems = (items: readonly ItemCount[], id: number) => countById(items, id);

export const splashSpell = (level: number) => SPLASH_SPELLS.find(s => level >= s.level) ?? SPLASH_SPELLS[SPLASH_SPELLS.length - 1]!;
export const hasSpellRunes = (spell: (typeof SPLASH_SPELLS)[number], pack: readonly ItemCount[], freeRunes?: ReadonlySet<number>) =>
    Object.entries(spell.runes).every(([id, each]) => freeRunes?.has(Number(id)) || countItems(pack, Number(id)) >= each);
export const packSpell = (level: number, pack: readonly ItemCount[], freeRunes?: ReadonlySet<number>) =>
    SPLASH_SPELLS.find(s => level >= s.level && hasSpellRunes(s, pack, freeRunes)) ?? splashSpell(level);
export const splashDebuffSpells = (level: number, pack: readonly ItemCount[], freeRunes?: ReadonlySet<number>) =>
    SPLASH_SPELLS.filter(s => s.component !== 'magic:wind_strike' && level >= s.level && hasSpellRunes(s, pack, freeRunes));
export const bankedSplashSpells = (level: number, pack: readonly ItemCount[], freeRunes?: ReadonlySet<number>) => {
    const debuffs = splashDebuffSpells(level, pack, freeRunes);
    const strike = splashSpell(level);
    return debuffs.length || !hasSpellRunes(strike, pack, freeRunes) ? debuffs : [strike];
};

/** The spells of the next cast at a site, best first. None when the pack pays for no spell. */
export const siteSpells = (site: SplashSite, level: number, pack: readonly ItemCount[], freeRunes?: ReadonlySet<number>): readonly (typeof SPLASH_SPELLS)[number][] => {
    if (site.bank || site.debuffs) return bankedSplashSpells(level, pack, freeRunes);
    const spell = packSpell(level, pack, freeRunes);
    return hasSpellRunes(spell, pack, freeRunes) ? [spell] : [];
};

/**
 * Which targets a lowering spell still holds. The server refuses a spell while its stat is lowered, and an NPC gets a
 * point of all its stats back at one tick in each REGEN_TICKS (engine Npc.ts regenClock), a tick that no view shows. So the
 * chance that a stat is back grows with the ticks since it was last known to be lowered. A spell takes 1 point and 5% of
 * the stat, so a strong NPC needs two or more such ticks. A refusal after a full period shows that, and the target keeps it.
 */
export class LoweredTargets {
    /** By target and spell: the cast that lowered the stat, and the last tick at which it was still lowered. */
    private readonly held = new Map<number, Map<string, { cast: number; seen: number }>>();
    private readonly missedUntil = new Map<number, number>();
    private readonly misses = new Map<number, number>();
    /** By target and spell: the points that one cast takes, as far as refusals have shown. */
    private readonly points = new Map<string, number>();

    /** The spell worked. A stat that it lowered before is back, and so is each stat that was lowered before that moment. */
    lowered(index: number, spell: string, tick: number): void {
        const own = this.held.get(index) ?? new Map<string, { cast: number; seen: number }>();
        const before = own.get(spell);
        if (before) for (const [k, h] of own) if (h.cast <= before.seen) own.delete(k);
        const wait = ((this.points.get(`${index} ${spell}`) ?? 1) - 1) * REGEN_TICKS;
        own.set(spell, { cast: tick + wait, seen: tick + wait });
        this.held.set(index, own);
        this.misses.delete(index);
    }

    /** The server refused the spell: no stat lowered since that cast is back. */
    refused(index: number, spell: string, tick: number): void {
        const own = this.held.get(index) ?? new Map<string, { cast: number; seen: number }>();
        let first = own.get(spell)?.cast ?? tick;
        while (tick >= first + REGEN_TICKS) {
            first += REGEN_TICKS;
            const key = `${index} ${spell}`;
            this.points.set(key, (this.points.get(key) ?? 1) + 1);
        }
        own.set(spell, { cast: first, seen: Math.max(first, tick) });
        for (const h of own.values()) if (h.cast >= first) h.seen = Math.max(h.seen, tick);
        this.held.set(index, own);
    }

    /** The server gave no answer. A target that misses again and again rests twice as long each time. */
    missed(index: number, tick: number): void {
        const n = this.misses.get(index) ?? 0;
        this.misses.set(index, n + 1);
        this.missedUntil.set(index, tick + MISS_TICKS * 2 ** Math.min(n, 6));
    }

    /** The server took a cast that lowered nothing. */
    splashed(index: number): void { this.misses.delete(index); }

    /** The chance, 0 to 1, that the server takes the spell on this target. */
    ready(index: number, spell: string, tick: number): number {
        if ((this.missedUntil.get(index) ?? 0) > tick) return 0;
        const h = this.held.get(index)?.get(spell);
        if (!h) return 1;
        const back = h.cast + REGEN_TICKS;
        return tick >= back ? 1 : Math.max(0, (tick - h.seen) / (back - h.seen));
    }
}

/** The cast with the most XP a tick, from the chance that the server takes it and the ticks of a refusal. */
export function pickSplashTarget<T extends { index: number; distance: number }>(
    targets: readonly T[],
    spells: readonly (typeof SPLASH_SPELLS)[number][],
    held: LoweredTargets,
    tick: number,
): { target: T; spell: (typeof SPLASH_SPELLS)[number] } | null {
    let best: { target: T; spell: (typeof SPLASH_SPELLS)[number]; rate: number } | null = null;
    for (const spell of spells) {
        for (const target of targets) {
            const p = held.ready(target.index, spell.component, tick) * (target.distance > SURE_RANGE ? 0.6 : 1);
            const rate = (p * spell.xp) / (p * CAST_GAP + (1 - p) * REFUSED_TICKS);
            if (p > 0 && (!best || rate > best.rate || (rate === best.rate && target.distance < best.target.distance))) best = { target, spell, rate };
        }
    }
    return best && { target: best.target, spell: best.spell };
}

export function splashPlan(xp: number, target: number, freeRunes?: ReadonlySet<number>): { casts: number; runes: Record<number, number> } {
    const runes: Record<number, number> = Object.fromEntries(SPLASH_RUNES.map(id => [id, 0]));
    const goal = xpForLevel(target);
    let casts = 0;
    let at = xp;
    for (const spell of [...SPLASH_SPELLS].reverse()) {
        if (at < xpForLevel(spell.level)) continue;
        const better = SPLASH_SPELLS[SPLASH_SPELLS.indexOf(spell) - 1];
        const until = Math.min(goal, better ? xpForLevel(better.level) : goal);
        const n = Math.max(0, Math.ceil((until - at) / spell.xp));
        casts += n;
        at += n * spell.xp;
        for (const [id, each] of Object.entries(spell.runes)) {
            const runeId = Number(id);
            if (!freeRunes?.has(runeId)) runes[runeId]! += n * each;
        }
    }
    return { casts, runes };
}

export function selectSplashPriorityRunes(xp: number, target: number): number[] {
    const { runes } = splashPlan(xp, target);
    const ordered: number[] = [];
    const pairs = Object.entries(runes)
        .map(([id, n]) => [Number(id), n] as const)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]);
    for (const [id, n] of pairs) {
        const cap = Math.min(20, n);
        for (let k = 0; k < cap; k++) ordered.push(id);
    }
    return ordered;
}

const atNorthBank = (p: { worldX: number; worldZ: number; level: number } | null | undefined) =>
    !!p && p.level === 0 && Math.max(Math.abs(p.worldX - NORTH_BANK.x), Math.abs(p.worldZ - NORTH_BANK.z)) <= 3;

export async function prepareSplashStaffAtBank(
    s: CombatSession,
    options: {
        xp: number;
        target: number;
        bankSpot?: { x: number; z: number; level?: number };
        allowZaffShop?: boolean;
        members?: boolean;
        /** Runes the staff should pay, one entry a rune a cast (default: the splash plan from xp to target). */
        runeIds?: readonly number[];
        stop: () => boolean;
        walkTo?: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
    },
): Promise<{ activeId: number | null; bought?: number; freeRunes: Set<number> }> {
    const openBank = async () => {
        if (!s.sdk.getState()?.bank?.isOpen) await s.bot.openBank();
    };
    const hooks = sessionToolHooks(s as never, {
        openBank,
        walkTo: options.walkTo ?? (async spot => (await walkTargetPersist(s as never, { x: spot.x, z: spot.z, level: spot.level ?? 0 }, 4, t => approach(s as never, t, options.stop))).ok),
        waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
        stop: options.stop,
    });
    const runeIds = options.runeIds ?? selectSplashPriorityRunes(options.xp, options.target);
    const levels = readSkillLevels(n => s.sdk.getSkill(n));
    const members = options.members ?? true;
    const eq = () => s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
    const bankItems = () => s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];

    await openBank();
    if (!(await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 })) || options.stop()) {
        return { activeId: eq().find(e => e.slot === 3)?.id ?? null, freeRunes: freeRunesFromEquipment(eq()) };
    }

    let bought: number | undefined;
    if (options.allowZaffShop) {
        const stock = [...s.sdk.getInventory(), ...eq().filter(e => e.slot === 3), ...bankItems()];
        const totalCoins = countById(stock, COINS);
        const shopPlan = planMagicStaffShopUpgrade(stock, totalCoins, levels, {
            allowedShops: ['staffshop'],
            runeIds,
            members,
        });
        if (shopPlan && !options.stop()) {
            const res = await executeShopToolPurchase(hooks, {
                targetId: shopPlan.target.id,
                shop: 'staffshop',
                maxBudget: shopPlan.coinBudgetNeeded,
                returnBankSpot: options.bankSpot ?? NORTH_BANK,
            });
            if (res.bought) {
                bought = res.id;
                console.log(`SPLASH_SHOP_STAFF ${JSON.stringify(res)}`);
                await openBank();
                await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 });
                const spareCoins = s.sdk.getInventory().find(i => i.id === COINS);
                if (spareCoins && !options.stop()) await depositObserved(s, spareCoins);
            }
        }
    }

    const rec = bestElementalStaffForRunes([...s.sdk.getInventory(), ...eq().filter(e => e.slot === 3), ...bankItems()], levels, [], runeIds, members);
    if (!rec) {
        return { activeId: eq().find(e => e.slot === 3)?.id ?? null, bought, freeRunes: freeRunesFromEquipment(eq()) };
    }
    const swapped = await reconcileBankTool(hooks, {
        targetId: rec.id,
        canWield: true,
        allowReplaceWeapon: true,
        toolGroupIds: ALL_ELEMENTAL_STAFF_IDS,
    });
    return { activeId: swapped.activeId, bought, freeRunes: freeRunesFromEquipment(eq()) };
}

export function castReaches(from: { x: number; z: number }, sw: { x: number; z: number }, range: number = CAST_RANGE, size: number = COW_SIZE): boolean {
    loadPathfinding().initPathfinding();
    return Math.max(Math.abs(sw.x - from.x), Math.abs(sw.z - from.z)) <= range && loadRsmod().hasLineOfSight(0, from.x, from.z, sw.x, sw.z, 1, 1, size, size, 0);
}

/**
 * True when a creature of size 1 stays in reach after each step that it can take. The creature moves before the server
 * handles the click, so a target at the edge can step out of reach, and the player then walks after it.
 */
export function castHolds(from: { x: number; z: number }, sw: { x: number; z: number }, range: number = CAST_RANGE): boolean {
    if (!castReaches(from, sw, range, 1)) return false;
    const grid = loadRsmod();
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        if ((dx || dz) && grid.canTravel(0, sw.x, sw.z, dx, dz, 1, 0, grid.CollisionType.NORMAL) && !castReaches(from, { x: sw.x + dx, z: sw.z + dz }, range, 1)) return false;
    }
    return true;
}

/** True when a creature on one of `others` stands in the line of the spell. The target's own tile does not count. */
export function castBlocked(from: { x: number; z: number }, sw: { x: number; z: number }, others: readonly { x: number; z: number }[]): boolean {
    loadPathfinding().initPathfinding();
    const grid = loadRsmod(), CREATURE = 0x100000;
    const put = others.filter(o => !(o.x === sw.x && o.z === sw.z) && !grid.isFlagged(o.x, o.z, 0, CREATURE));
    const tiles = [...new Map(put.map(o => [`${o.x},${o.z}`, o])).values()];
    for (const o of tiles) grid.changePlayer(o.x, o.z, 0, 1, true);
    try {
        return !grid.hasLineOfSight(0, from.x, from.z, sw.x, sw.z, 1, 1, 1, 1, CREATURE);
    } finally {
        for (const o of tiles) grid.changePlayer(o.x, o.z, 0, 1, false);
    }
}

export const QUIET_TICKS = 300;
export const QUIET_STOP = `no cast in ${QUIET_TICKS} ticks`;
export const splashBatchDone = (stop: string, gained: number) => gained > 0 && (stop === 'supplies' || stop === 'cap' || stop === QUIET_STOP);

export async function runSplash(
    s: CombatSession,
    o: {
        target: number;
        cap: number;
        stop?: () => boolean;
        site?: SplashSite;
        allowZaffShop?: boolean;
        walkTo?: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
        leaveStarter?: (s: CombatSession, stop: () => boolean) => Promise<void>;
    },
) {
    const site = o.site ?? SPLASH_SITES.ardougne!;
    const TILE = site.tile;
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const level = () => s.sdk.getSkill('Magic')?.baseLevel ?? 0;
    const xp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    if (!(await waitUntil(s, () => !!st()?.player && s.sdk.getSkillXp('Magic') !== null, { timeoutTicks: 15 }))) {
        throw Error('splash: position unknown');
    }
    const start = s.tick();
    const level0 = level();
    const xp0 = xp();
    const hp0 = hp();
    const startX = st()?.player?.worldX ?? 0;
    const allowZaffFromStart = o.allowZaffShop ?? startX >= 3040;
    const VARROCK_WEST_BANK = { x: 3185, z: 3436, level: 0 };
    const walkToSpot =
        o.walkTo ??
        (async (spot: { x: number; z: number; level?: number }) =>
            (await walkTargetPersist(s as never, { x: spot.x, z: spot.z, level: spot.level ?? 0 })).ok);
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    let casts = 0;
    let refused = 0;
    let missed = 0;
    let waited = 0;
    let stop = '';
    let hpMin = hp0;
    let quietNote = '';
    const result = () => ({
        ok: level() >= o.target || splashBatchDone(stop, level() - level0),
        level: level(),
        gained: level() - level0,
        xp: xp() - xp0,
        casts,
        refused,
        missed,
        waited,
        stop,
        quiet: quietNote,
        hpMin,
        ticks: s.tick() - start,
    });
    if (level() >= o.target) return result();
    const walker = await sessionWalker(s);
    const toBank = async () => {
        if (!site.bank) return;
        if (atNorthBank(st()?.player)) return;
        if (o.walkTo) {
            const ok = await o.walkTo({ ...NORTH_BANK, level: 0 });
            if (!ok || !atNorthBank(st()?.player)) throw Error('splash: walk to the Ardougne north bank failed');
            return;
        }
        const there = await walkTargetPersist(s as never, { ...NORTH_BANK, level: 0 });
        if (!there.ok || !atNorthBank(st()?.player)) throw Error(`splash: walk to the Ardougne north bank failed: ${there.reason ?? ''} ${there.detail ?? ''}`);
    };
    const observe = s.bankObservation?.bind(s);
    if (!observe) throw Error('splash: fresh bank observation unavailable');
    const openBank = async () => {
        if (canUseFastBankDirect(s)) {
            const res = await ensureBankOpen(s as FastBankSession, {
                requireObservation: true,
                timeoutTicks: 20,
                stop: () => ended,
                targetBank: site.bank ? NORTH_BANK : null,
            });
            if (res.ok) return;
        }
        const generation = observe()?.generation ?? 0;
        if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen && (observe()?.generation ?? 0) > generation, { timeoutTicks: 20 }))) {
            throw Error('splash: bank did not open');
        }
    };
    const closeBank = async () => {
        await s.bot.closeBank();
        if (!(await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 10 }))) throw Error('splash: bank did not close');
    };
    const depositAll = async (keep: ReadonlySet<number>) => {
        const ids = [...new Set(inv().map(i => i.id))].filter(id => !keep.has(id));
        if (!ids.length) return;
        if (canUseFastBankDirect(s)) {
            const res = await depositBatchFast(
                s as FastBankSession,
                ids.map(id => ({ id, amount: -1 })),
                fastBankWaitUntil(s as FastBankSession),
                { timeoutTicks: 10, requireObservation: true },
            );
            if (res.ok) return;
        }
        for (const id of ids) {
            const row = inv().find(i => i.id === id);
            if (!row) continue;
            if (!(await s.bot.depositItem(row, countItems(inv(), id))).success || !(await waitUntil(s, () => countItems(inv(), id) === 0, { timeoutTicks: 10 }))) {
                throw Error(`splash: deposit ${id} failed`);
            }
        }
    };
    const withdrawRunes = async (reqs: readonly { id: number; amount: number }[]) => {
        if (!reqs.length) return;
        if (canUseFastBankDirect(s)) {
            const bankItems = observe()?.items ?? st()?.bank?.items ?? [];
            const normalized = reqs.map(r => {
                const bankTotal = countItems(bankItems, r.id);
                return r.amount >= bankTotal ? { id: r.id, amount: -1 } : r;
            });
            const res = await withdrawBatchFast(
                s as FastBankSession,
                normalized,
                fastBankWaitUntil(s as FastBankSession),
                { timeoutTicks: 10, requireObservation: true, asNote: false },
            );
            if (res.ok) return;
        }
        for (const { id, amount } of reqs) {
            const before = countItems(inv(), id);
            const row = (st()?.bank?.items ?? []).find(i => i.id === id);
            if (!row || !(await s.bot.withdrawItem(row, amount, { asNote: false })).success || !(await waitUntil(s, () => countItems(inv(), id) >= before + amount, { timeoutTicks: 10 }))) {
                throw Error(`splash: withdraw ${amount}x${id} failed`);
            }
        }
    };
    const runeIds = new Set<number>(SPLASH_RUNES);
    const eq = () => s.sdk.getEquipment?.() ?? st()?.equipment ?? [];
    const activeFreeRunes = () => freeRunesFromEquipment(eq());
    const spellsNow = () => siteSpells(site, level(), inv(), activeFreeRunes());
    const affordable = () => spellsNow().length > 0;
    const runesHeld = () => SPLASH_RUNES.reduce((n, id) => n + countItems(inv(), id), 0);
    const onTile = () => {
        const p = st()?.player;
        return !!p && p.worldX === TILE.x && p.worldZ === TILE.z;
    };
    const reach = (n: { tileX?: number; tileZ?: number; x: number; z: number }) =>
        castReaches(TILE, { x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, CAST_RANGE, site.size);
    const refusals = () => Math.max(-1, ...(st()?.gameMessages ?? []).filter(m => isGameText(m) && /already been (weakened|lowered)/i.test(m.text)).map(m => m.tick));
    let skippedBank = false;
    if (site.bank) {
        const initEq = eq();
        const initWeapon = initEq.find(e => e.slot === 3);
        const initPlan = splashPlan(xp(), o.target, activeFreeRunes());
        const initHasStaff = !!bestElementalStaffForRunes(
            initWeapon ? [initWeapon] : [],
            readSkillLevels(n => s.sdk.getSkill(n)),
            [],
            selectSplashPriorityRunes(xp(), o.target),
        );
        const alreadyArmedAndRuned = initHasStaff
            && inv().every(i => runeIds.has(i.id))
            && Object.entries(initPlan.runes).every(([id, need]) => countItems(inv(), Number(id)) >= need);
        skippedBank = alreadyArmedAndRuned;
        if (!alreadyArmedAndRuned) {
            if (allowZaffFromStart && startX >= 3040) {
                const nearVarrock = () => {
                    const p = st()?.player;
                    return !!p && Math.max(Math.abs(p.worldX - VARROCK_WEST_BANK.x), Math.abs(p.worldZ - VARROCK_WEST_BANK.z)) <= 4;
                };
                const covering = (items: readonly { id: number; count: number }[]) => bestElementalStaffForRunes(
                    items,
                    readSkillLevels(n => s.sdk.getSkill(n)),
                    [],
                    selectSplashPriorityRunes(xp(), o.target),
                );
                const alreadyCovered = covering([...inv(), ...eq().filter(e => e.slot === 3)]);
                // A covering staff in the bank comes out at the Ardougne north bank, so it sends no walk to Zaff. An
                // unobserved bank is read first at the nearest bank when that bank is nearer than Varrock West.
                let bankItems = observe()?.items;
                const p = st()?.player;
                if (!alreadyCovered && !bankItems && p && p.level === 0) {
                    const d = (b: { x: number; z: number }) => Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z));
                    const near = knownBanks()
                        .filter(b => b.level === 0)
                        .sort((a, b) => d(a) - d(b))[0];
                    if (near && d(near) < d(VARROCK_WEST_BANK) && (await walkToSpot({ x: near.x, z: near.z, level: 0 }))) {
                        const generation = observe()?.generation ?? 0;
                        if ((await openBankFast(s as never, { targetBank: near, requireObservation: true, timeoutTicks: 20, stop: () => ended })).ok
                            && (await waitUntil(s, () => !!st()?.bank?.isOpen && (observe()?.generation ?? 0) > generation, { timeoutTicks: 20 }))) {
                            bankItems = observe()?.items ?? st()?.bank?.items;
                            await closeBank();
                        }
                    }
                }
                const bankCovered = !!bankItems && !!covering(bankItems);
                if (!alreadyCovered && !bankCovered && (nearVarrock() || (await walkToSpot(VARROCK_WEST_BANK)))) {
                    await openBank();
                    await depositAll(runeIds);
                    await prepareSplashStaffAtBank(s, {
                        xp: xp(),
                        target: o.target,
                        bankSpot: VARROCK_WEST_BANK,
                        allowZaffShop: true,
                        walkTo: o.walkTo,
                        stop: () => ended || !!o.stop?.() || s.tick() - start >= o.cap,
                    });
                    await leaveBank(s);
                }
            }
            await toBank();
            await bankShut(s);
            await openBank();
            await depositAll(runeIds);
            const staffRes = await prepareSplashStaffAtBank(s, {
                xp: xp(),
                target: o.target,
                bankSpot: NORTH_BANK,
                allowZaffShop: allowZaffFromStart && startX < 3040,
                walkTo: o.walkTo,
                stop: () => ended || !!o.stop?.() || s.tick() - start >= o.cap,
            });
            const plan = splashPlan(xp(), o.target, staffRes.freeRunes);
            const reqs: { id: number; amount: number }[] = [];
            for (const id of runeIds) {
                const want = Math.min(Math.max(0, plan.runes[id]! - countItems(inv(), id)), countItems(observe()?.items ?? [], id));
                if (want >= 1) reqs.push({ id, amount: want });
            }
            await withdrawRunes(reqs);
            await closeBank();
        }
    } else if (typeof s.bot?.equipItem === 'function') {
        await reconcileCombatLoadout(s, {
            style: 'magic',
            trainSkill: 'magic',
            only: ['weapon'],
            runeIds: selectSplashPriorityRunes(xp(), o.target),
            label: 'splash staff',
        });
    }
    // A site without a bank takes its runes from a bank in reach of the start, so runes that the
    // planner staged into the bank do not end the run on an empty pack. Wind Strike covers every
    // planned cast when the bank holds no runes for the debuff spells.
    if (!site.bank && !affordable() && !onTutorialIsland(st()?.player) && typeof s.bot?.openBank === 'function') {
        const generation = observe()?.generation ?? 0;
        const opened = await s.bot.openBank().catch(() => undefined);
        if (opened?.success && (await waitUntil(s, () => !!st()?.bank?.isOpen && (observe()?.generation ?? 0) > generation, { timeoutTicks: 20 }))) {
            try {
                const free = activeFreeRunes();
                const plan = splashPlan(xp(), o.target, free);
                const strike = SPLASH_SPELLS[SPLASH_SPELLS.length - 1]!.runes as Readonly<Record<number, number>>;
                const reqs: { id: number; amount: number }[] = [];
                for (const id of runeIds) {
                    const wanted = free.has(id) ? 0 : Math.max(plan.runes[id] ?? 0, plan.casts * (strike[id] ?? 0));
                    const want = Math.min(Math.max(0, wanted - countItems(inv(), id)), countItems(observe()?.items ?? [], id));
                    if (want >= 1) reqs.push({ id, amount: want });
                }
                await withdrawRunes(reqs);
            } finally {
                await closeBank();
            }
        }
    }
    if (!site.bank && onTutorialIsland(st()?.player)) {
        const exitStop = () => ended || !!o.stop?.() || s.tick() - start >= o.cap;
        if (o.leaveStarter) {
            await o.leaveStarter(s, exitStop);
        } else {
            const out = await leaveTutorial(s as never, undefined, undefined, exitStop);
            if (out && !out.ok) throw Error(out.detail ?? 'splash: tutorial exit failed');
        }
        await waitTicks(s, 3);
        await s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    if (!affordable()) {
        stop = 'supplies';
        return result();
    }
    const p0 = st()?.player;
    if (p0 && Math.max(Math.abs(p0.worldX - TILE.x), Math.abs(p0.worldZ - TILE.z)) > 10) {
        if (skippedBank && o.walkTo) {
            const okWalk = await o.walkTo({ ...TILE, level: 0 });
            if (!okWalk) throw Error(`splash: walk to ${TILE.x},${TILE.z} failed`);
        } else if (!site.bank || skippedBank) {
            const there = await walkTargetPersist(s as never, { ...TILE, level: 0 });
            if (!there.ok) throw Error(`splash: walk to ${TILE.x},${TILE.z} failed: ${there.reason ?? ''} ${there.detail ?? ''}`);
        }
    }
    try {
        const held = new LoweredTargets();
        let quiet = s.tick();
        while (level() < o.target) {
            if (ended) {
                stop = 'session ended';
                break;
            }
            if (o.stop?.()) {
                stop = 'stopped';
                break;
            }
            if (s.tick() - start >= o.cap) {
                stop = 'cap';
                break;
            }
            hpMin = Math.min(hpMin, hp());
            if (site.hpFloor === undefined ? hp() < hp0 : hp() <= site.hpFloor) {
                stop = `lost hitpoints at the fence (${hp()} of ${hp0})`;
                break;
            }
            if (!affordable()) {
                stop = 'supplies';
                break;
            }
            if (s.tick() - quiet > QUIET_TICKS) {
                const cows = (st()?.nearbyNpcs ?? []).filter(n => site.target(n) && n.hp !== 0);
                const said = (st()?.gameMessages ?? []).slice(-1)[0]?.text ?? '';
                quietNote = `cows=${cows.length} reach=${cows.filter(reach).length} players=${(st()?.nearbyPlayers ?? []).length} said=${JSON.stringify(said.slice(0, 60))}`;
                stop = QUIET_STOP;
                break;
            }
            if (!onTile() && (!(await walkPath(walker, [{ ...TILE, tol: 0 }], { maxTicks: 200, stop: () => ended })).ok || !onTile())) {
                throw Error(`splash: fence tile ${TILE.x},${TILE.z} not reached`);
            }
            const inReach = (st()?.nearbyNpcs ?? []).filter(n => site.target(n) && n.hp !== 0 && reach(n));
            const steady = site.size === 1 ? inReach.filter(n => castHolds(TILE, { x: n.tileX ?? n.x, z: n.tileZ ?? n.z })) : [];
            const sure = pickSplashTarget(steady, spellsNow(), held, s.tick());
            const pick = sure ?? pickSplashTarget(inReach, spellsNow(), held, s.tick());
            if (!pick) {
                waited++;
                await waitTicks(s, 1);
                continue;
            }
            const { target: cow, spell } = pick;
            const castTick = s.tick();
            const before = xp();
            const runes = runesHeld();
            const said = refusals();
            const spot = (n: { tileX?: number; tileZ?: number; x: number; z: number }) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
            const near = (st()?.nearbyNpcs ?? []).filter(n => n.index !== cow.index);
            const blocked = castBlocked(TILE, spot(cow), near.map(spot)), who = near.filter(n => castBlocked(TILE, spot(cow), [spot(n)])).map(n => `${n.id}:${n.name}`);
            const reply = await s.direct({ type: 'spellOnNpc', npcIndex: cow.index, spellComponent: componentId(spell.component), reason: 'SDK' });
            await waitUntil(s, () => xp() > before || runesHeld() < runes || refusals() > said || ended, { timeoutTicks: CAST_WAIT });
            if (xp() > before || runesHeld() < runes) {
                casts++;
                quiet = s.tick();
                console.log(`SPLASH_LOOK cast ${cow.id} ${spot(cow).x},${spot(cow).z}`);
                // A splash shows failedspell_impact on the cow (player_magic.rs2 pvm_spell_fail) and leaves it open to
                // the spell, so only a cast with no splash seen rests the cow. A rest after every splash made the worker
                // pick a far cow that another cow blocks (extra:magic-curse-splash-iron-staff-vambs: 11 missed sends in 53).
                let splashed = false;
                const look = () => {
                    splashed ||= (st()?.nearbyNpcs ?? []).some(n => n.index === cow.index && n.spotanimId === FAILED_SPELL_SPOTANIM);
                };
                look();
                // %action_delay = map_clock + 5 (player_magic.rs2:188); count ticks already elapsed during cast confirmation.
                for (let rem = CAST_GAP - (s.tick() - castTick); rem > 0 && !ended; rem--) {
                    await waitTicks(s, 1);
                    look();
                }
                if (splashed) held.splashed(cow.index);
                else if (spell.component !== 'magic:wind_strike') held.lowered(cow.index, spell.component, castTick);
            } else if (refusals() > said) {
                refused++;
                held.refused(cow.index, spell.component, s.tick());
            } else {
                missed++;
                held.missed(cow.index, s.tick());
                console.log(`SPLASH_LOOK miss ${cow.id} ${spot(cow).x},${spot(cow).z}`);
                if (missed <= 40) {
                    const now = (st()?.nearbyNpcs ?? []).find(n => n.index === cow.index), me = st()?.player, said = (st()?.gameMessages ?? []).at(-1);
                    console.log(`SPLASH_MISS ${JSON.stringify({ reply, tick: s.tick(), sent: castTick, npc: cow.name, id: cow.id, spell: spell.component, from: `${cow.tileX ?? cow.x},${cow.tileZ ?? cow.z}`, to: now ? `${now.tileX ?? now.x},${now.tileZ ?? now.z}` : null, me: `${me?.worldX},${me?.worldZ}`, said: said && said.tick >= castTick ? said.text.slice(0, 60) : '' })}`);
                }
            }
        }
    } finally {
        if (!ended && site.bank) {
            try {
                await toBank();
                await openBank();
                await depositAll(new Set());
                await closeBank();
            } catch (e) {
                stop = stop ? `${stop}; cleanup ${String(e)}` : `cleanup ${String(e)}`;
            }
        }
    }
    return result();
}

export async function runSplashCli(
    args: readonly string[],
    env: Record<string, string | undefined>,
    defaultSite?: string,
    leaveStarter?: (s: CombatSession, stop: () => boolean) => Promise<void>,
) {
    let s: CombatSession | undefined;
    let stopped = false;
    try {
        const [account, targetArg, capArg] = args;
        const target = targetArg ?? env.TARGET_LEVEL;
        const cap = capArg ?? env.CAP;
        if (!account || !Number.isSafeInteger(Number(target)) || Number(target) < 2 || Number(target) > 99) {
            throw Error('usage: splash <account> <TARGET_LEVEL> [CAP ticks]');
        }
        s = await openBot(account, {
            onStop: async () => {
                stopped = true;
            },
        });
        const stop = () => stopped || isStopFilePresent(account);
        const r = await runSplash(s, {
            target: Number(target),
            cap: Number(cap ?? 6000),
            stop,
            site: splashSite(env.SPLASH_SITE || defaultSite || undefined),
            leaveStarter,
        });
        console.log('SPLASH_RESULT ' + JSON.stringify(r));
        await finish(
            [s],
            r.ok,
            `mode=splash level=${r.level} gained=${r.gained} xp=${r.xp} casts=${r.casts} refused=${r.refused} missed=${r.missed} waited=${r.waited} hpMin=${r.hpMin} ticks=${r.ticks}${r.stop ? ` stop=${r.stop}` : ''}${r.quiet ? ` ${r.quiet}` : ''}`,
        );
    } catch (e) {
        await finish(s ? [s] : [], false, String(e));
    }
}

// --- Magic order (teleports + Wind Strike NPC + authorized alchemy) ---

export const TELE_RUNE_IDS = { air: AIR, mind: MIND, earth: EARTH, water: WATER, fire: 554, law: 563 } as const;
export type Rune = keyof typeof TELE_RUNE_IDS;
export type RuneCounts = Record<Rune, number>;

export const TELEPORTS = [
    // Server XP: the game base XP times the 25x server rate, the same units as SPLASH_SPELLS.
    { name: 'camelot', level: 45, xp: 1387.5, members: true },
    { name: 'falador', level: 37, xp: 1200, members: false },
    { name: 'lumbridge', level: 31, xp: 1025, members: false },
    { name: 'varrock', level: 25, xp: 875, members: false },
].map(t => {
    const component = `magic:${t.name}_teleport`;
    const edge = loadTravel().find(e => e.run.how === 'spell' && e.run.component === component);
    if (!edge) throw Error(`missing teleport travel ${component}`);
    const costs = Object.fromEntries(Object.keys(TELE_RUNE_IDS).map(k => [k, edge.runes.find(r => r.item === `${k}rune`)?.count ?? 0])) as RuneCounts;
    return { ...t, component, to: edge.to, costs };
});
export type Teleport = (typeof TELEPORTS)[number];

export function teleportCosts(t: Teleport, worn: readonly { slot: number; id: number }[], members = false): RuneCounts {
    const costs = { ...t.costs };
    const staff = worn.find(i => i.slot === 3)?.id;
    const substitutes: Record<number, Rune> = {
        1381: 'air',
        1383: 'water',
        1385: 'earth',
        1387: 'fire',
        1397: 'air',
        1395: 'water',
        1399: 'earth',
        1393: 'fire',
        1405: 'air',
        1403: 'water',
        1407: 'earth',
        1401: 'fire',
    };
    if (staff !== undefined && (staff <= 1387 || members) && substitutes[staff]) costs[substitutes[staff]!] = 0;
    return costs;
}

export function selectTeleport(level: number, target: number, owned: RuneCounts, worn: readonly { slot: number; id: number }[] = [], members = false) {
    if (level >= target) return undefined;
    return TELEPORTS.find(
        t => level >= t.level && (!t.members || members) && Object.entries(teleportCosts(t, worn, members)).every(([k, n]) => owned[k as Rune] >= n),
    );
}

const SHOP_RUNES = ['air', 'mind', 'earth', 'water', 'fire'] as const;

export function teleportShortfall(xp: number, target: number, maxCasts: number, t: Teleport, costs: RuneCounts, owned: RuneCounts): RuneCounts {
    const casts = Math.min(castsNeeded(xp, target, t.xp, maxCasts), costs.law ? Math.floor(owned.law / costs.law) : maxCasts);
    return Object.fromEntries(Object.keys(TELE_RUNE_IDS).map(k => [k, Math.max(0, casts * costs[k as Rune] - owned[k as Rune])])) as RuneCounts;
}

export function teleportPurchaseCost(
    missing: RuneCounts,
    stock: readonly { id: number; count: number; baseCost: number }[],
    config: { sellMultiplier: number } | undefined,
    allowance: number,
) {
    if (missing.law > 0) return null;
    let total = 0;
    for (const k of SHOP_RUNES) {
        if (!missing[k]) continue;
        const item = stock.find(i => i.id === TELE_RUNE_IDS[k]);
        if (!item || item.count < missing[k] || missing[k] > 1000) return null;
        total += missing[k] * maximumUnitCost(item, config);
    }
    return total <= allowance ? total : null;
}

export function purchaseEffect(
    rune: Rune,
    requested: number,
    before: RuneCounts & { coins: number },
    after: RuneCounts & { coins: number },
    got: { bought: number; spent: number },
    allowance: number,
) {
    return (
        got.bought === requested &&
        requested > 0 &&
        got.spent > 0 &&
        got.spent <= allowance &&
        before.coins - after.coins === got.spent &&
        (Object.keys(TELE_RUNE_IDS) as Rune[]).every(k => after[k] - before[k] === (k === rune ? requested : 0))
    );
}

export type CastEffect = 'cast' | 'none' | 'partial' | 'invalid';

export function teleportEffect(
    t: Teleport,
    costs: RuneCounts,
    before: RuneCounts & { xp: number },
    after: RuneCounts & { xp: number },
    position: { x: number; z: number; level: number },
): CastEffect {
    const deltas = Object.keys(TELE_RUNE_IDS).map(k => before[k as Rune] - after[k as Rune]);
    if (deltas.every(n => n === 0) && after.xp === before.xp) return 'none';
    if (deltas.some((n, i) => n < 0 || n > costs[Object.keys(TELE_RUNE_IDS)[i] as Rune])) return 'invalid';
    return deltas.every((n, i) => n === costs[Object.keys(TELE_RUNE_IDS)[i] as Rune]) &&
        after.xp > before.xp &&
        position.level === t.to.level &&
        Math.max(Math.abs(position.x - t.to.x), Math.abs(position.z - t.to.z)) <= 2
        ? 'cast'
        : 'partial';
}

export const WIND_STRIKE = { level: 1, air: 1, mind: 1, xp: 5.5, component: 'magic:wind_strike' } as const;
type Tile2d = { x: number; z: number };
export const BANKS = { draynor: { x: 3092, z: 3243 }, varrockWest: { x: 3185, z: 3436 }, varrockEast: { x: 3253, z: 3420 } } as const;
export const CLEANUP_BANKS = { falador: { x: 2946, z: 3370 }, seers: { x: 2725, z: 3491 } } as const;
export const CAST_SITE = { x: 3223, z: 3400, tol: 2 };
export const TARGET_AREA = { x0: 3216, x1: 3230, z0: 3391, z1: 3404 };
export const TARGET_NAMES = /^(man|woman|mugger)$/i;
export const PREFERRED_TARGETS = /^(man|woman)$/i;
export const AUBURY = { npc: PROFILES.aubury!.npc, outside: { x: 3253, z: 3398, tol: 1 }, inside: { x: PROFILES.aubury!.npcSpot.x, z: PROFILES.aubury!.npcSpot.z, tol: 1 } };
export const HEALTH = { eatAt: 6, hurtNoFood: 5, critical: 3 };
export const CAST = {
    effectTicks: 12,
    missLimit: 4,
    avoidTicks: 25,
    targetWaitTicks: 50,
    progressTicks: 120,
    bankTicks: 600,
    walkTicks: 900,
    eatTicks: 6,
    eatAttempts: 3,
    quietTicks: 200,
};

export function magicXpForLevel(level: number) {
    if (!Number.isSafeInteger(level) || level < 1 || level > 99) throw Error('invalid Magic level');
    return xpForLevel(level);
}

export interface MagicOptions {
    target: number;
    maxCasts: number;
    cap: number;
    budget: number;
    reserve: number;
    alchItemId?: number;
}

export function magicOptions(env: Record<string, string | undefined> = process.env): MagicOptions {
    const int = (key: string, fallback: number | undefined, min: number, max: number) => {
        const raw = env[key];
        const n = raw === undefined || raw === '' ? fallback : Number(raw);
        if (n === undefined || !Number.isSafeInteger(n) || n < min || n > max) throw Error(`invalid ${key}`);
        return n;
    };
    return {
        target: int('TARGET_LEVEL', undefined, 2, 99),
        maxCasts: int('MAX_CASTS', 1000, 1, 100000),
        cap: int('CAP', 6000, 1, 1000000),
        budget: int('RUNE_BUDGET', 0, 0, 1_000_000_000),
        reserve: int('CASH_RESERVE', 0, 0, 2_000_000_000),
        ...(env.ALCH_ITEM_ID === undefined ? {} : { alchItemId: int('ALCH_ITEM_ID', undefined, 1, 65535) }),
    };
}

export const ALCH_VALUES: Readonly<Record<number, number>> = { 845: 96 };
export type AlchemyState = { item: number; nature: number; fire: number; coins: number; xp: number };

export function alchemyRefusal(level: number, itemId: number, items: number, nature: number, fire: number, fireCost = 5) {
    if (level < 55) return 'high alchemy requires Magic 55';
    if (!ALCH_VALUES[itemId]) return 'unpriced alchemy item';
    return items < 1 || nature < 1 || fire < fireCost ? 'short alchemy supplies' : null;
}

export function alchemyEffect(itemId: number, b: AlchemyState, a: AlchemyState, fireCost = 5): CastEffect {
    if (Object.keys(b).every(k => b[k as keyof AlchemyState] === a[k as keyof AlchemyState])) return 'none';
    return !!ALCH_VALUES[itemId] &&
        b.item - a.item === 1 &&
        b.nature - a.nature === 1 &&
        b.fire - a.fire === fireCost &&
        a.coins - b.coins === ALCH_VALUES[itemId] &&
        Number.isFinite(a.xp) &&
        a.xp > b.xp
        ? 'cast'
        : 'partial';
}

export function magicPreflight(o: Pick<MagicOptions, 'target'>, level: number, plane: number) {
    if (!Number.isSafeInteger(level) || level < 1) return 'Magic state unknown';
    if (level >= o.target) return 'already at target';
    if (plane !== 0) return 'off plane 0';
    return null;
}

const d8 = (a: Tile2d, b: Tile2d) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
export type Region = 'draynor' | 'varrock-west' | 'varrock-east' | 'varrock' | 'falador' | 'seers';

export function startRegion(p: { x: number; z: number; level: number }): Region | null {
    if (p.level !== 0) return null;
    if (d8(p, BANKS.draynor) <= 8) return 'draynor';
    if (d8(p, BANKS.varrockWest) <= 6) return 'varrock-west';
    if (d8(p, BANKS.varrockEast) <= 6) return 'varrock-east';
    if (d8(p, CLEANUP_BANKS.falador) <= 6) return 'falador';
    if (d8(p, CLEANUP_BANKS.seers) <= 6) return 'seers';
    return p.x >= 3170 && p.x <= 3270 && p.z >= 3380 && p.z <= 3450 ? 'varrock' : null;
}

export function draynorToVarrock(): PathPoint[] {
    const draynor = chickenTrainingProfile('draynor').route.map(p => (p.x === 3088 && p.z === 3320 ? { x: 3089, z: 3320, tol: 1 } : p));
    const east = chickenTrainingProfile('varrock').route;
    return [...draynor.slice(1, -1), ...east.slice(0, -2).reverse()];
}

export function spendAllowance(budget: number, spent: number, coins: number, reserve: number) {
    return Math.max(0, Math.min(budget - spent, coins - reserve));
}

export interface CastObservation {
    magic: number;
    hp: number;
}

export function baseXpEstimate(casts: readonly CastObservation[]): number | null {
    const clean = casts.filter(c => c.hp === 0).map(c => c.magic);
    const all = casts.map(c => c.magic);
    const pick = clean.length ? clean : all;
    return pick.length ? Math.min(...pick) : null;
}

export function castsNeeded(xp: number, target: number, base: number | null, castsLeft: number) {
    const missing = magicXpForLevel(target) - xp;
    if (missing <= 0 || castsLeft <= 0) return 0;
    if (base === null || !(base > 0)) return 1;
    return Math.min(castsLeft, Math.ceil(Math.round(missing * 10) / Math.round(base * 10)));
}

export function runeShortfall(casts: number, air: number, mind: number, airCost: number = WIND_STRIKE.air) {
    return { air: Math.max(0, casts * airCost - air), mind: Math.max(0, casts * WIND_STRIKE.mind - mind) };
}

export function affordablePurchase(
    casts: number,
    air: number,
    mind: number,
    unit: { air: number; mind: number },
    allowance: number,
    airCost: number = WIND_STRIKE.air,
) {
    for (let n = casts; n > 0; n--) {
        const s = runeShortfall(n, air, mind, airCost);
        if ((s.air && s.air * unit.air) + (s.mind && s.mind * unit.mind) <= allowance) return { casts: n, ...s };
    }
    return { casts: 0, air: 0, mind: 0 };
}

export function classifyCast(before: { air: number; mind: number; xp: number }, after: { air: number; mind: number; xp: number }, airCost: number = WIND_STRIKE.air): CastEffect {
    const air = before.air - after.air;
    const mind = before.mind - after.mind;
    const xp = after.xp > before.xp;
    if (air === 0 && mind === 0 && !xp) return 'none';
    if (air === airCost && mind === WIND_STRIKE.mind && xp) return 'cast';
    if (air < 0 || mind < 0 || air > airCost || mind > WIND_STRIKE.mind) return 'invalid';
    return 'partial';
}

type MagicNpc = {
    index: number;
    name: string;
    x: number;
    z: number;
    distance: number;
    hp: number | null;
    inCombat: boolean;
    targetIndex?: number;
    reachable?: boolean;
    optionsWithIndex?: { text: string; opIndex: number }[];
};

export function pickMagicTarget(npcs: readonly MagicNpc[], engaged: number, avoid: ReadonlySet<number>, ownPlayer?: number) {
    const A = TARGET_AREA;
    const fit = (n: MagicNpc) =>
        TARGET_NAMES.test(n.name) &&
        (n.hp === null || n.hp > 0) &&
        n.reachable !== false &&
        n.x >= A.x0 &&
        n.x <= A.x1 &&
        n.z >= A.z0 &&
        n.z <= A.z1 &&
        (n.optionsWithIndex ?? []).some(o => /^attack$/i.test(o.text));
    const own = npcs.find(n => (n.index === engaged || (Number.isSafeInteger(ownPlayer) && n.inCombat && n.targetIndex === 32768 + ownPlayer!)) && fit(n));
    if (own) return own;
    const free = npcs.filter(n => fit(n) && !n.inCombat && !avoid.has(n.index)).sort((a, b) => a.distance - b.distance);
    return free.find(n => PREFERRED_TARGETS.test(n.name)) ?? free[0];
}

const AIR_STAFF = /^(staff of air|air battlestaff|mystic air staff)$/i;

export interface MagicResult {
    ok: boolean;
    stop: string;
    target: number;
    level: number;
    casts: number;
    runesUsed: { air: number; mind: number };
    bought: { air: number; mind: number };
    coinsSpent: number;
    magicXpGained: number;
    hpXpGained: number;
    hpMin: number;
    eats: number;
    missing?: { air: number; mind: number };
    banked?: { air: number; mind: number; coins: number };
    failure?: string;
    ticks: number;
    teleportRunesUsed?: RuneCounts;
    teleportRunesBought?: RuneCounts;
    alchemy?: { itemId: number; itemsUsed: number; natureUsed: number; fireUsed: number; coinsGained: number };
}

export async function runMagicOrder(
    s: CombatSession,
    o: MagicOptions,
    stopRequested: () => boolean = () => false,
    io?: { travel?: (to: { x: number; z: number; level: number }) => Promise<{ ok: boolean; detail?: string }> },
): Promise<MagicResult> {
    const start = s.tick();
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    const state = () => s.sdk.getState();
    const pos = () => state()?.player;
    const pack = (id: number) => countById(s.sdk.getInventory(), id);
    const runeCounts = (countFn: (id: number) => number) => Object.fromEntries(Object.entries(TELE_RUNE_IDS).map(([k, id]) => [k, countFn(id)])) as RuneCounts;
    const banked = (id: number) => countById((s.bankObservation?.()?.items ?? []), id);
    const magicXp = () => s.sdk.getSkillXp('Magic') ?? NaN;
    const hpXp = () => s.sdk.getSkillXp('Hitpoints') ?? NaN;
    const level = () => s.sdk.getSkill('Magic')?.baseLevel ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const at = () => {
        const p = pos();
        return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null;
    };
    const food = [...questFoodDefinitions().keys()];
    const foodHeld = () => s.sdk.getInventory().some(i => food.includes(i.id));
    const r: MagicResult = {
        ok: false,
        stop: 'entry',
        target: o.target,
        level: 0,
        casts: 0,
        runesUsed: { air: 0, mind: 0 },
        bought: { air: 0, mind: 0 },
        coinsSpent: 0,
        magicXpGained: 0,
        hpXpGained: 0,
        hpMin: 0,
        eats: 0,
        ticks: 0,
    };
    const ready = () => {
        const p = pos();
        const m = s.sdk.getSkill('Magic');
        const h = s.sdk.getSkill('Hitpoints');
        return (
            !!p &&
            p.worldX > 0 &&
            !!m &&
            m.baseLevel > 0 &&
            !!h &&
            h.baseLevel > 0 &&
            Number.isFinite(magicXp()) &&
            Number.isFinite(hpXp()) &&
            Array.isArray(state()?.inventory) &&
            !!s.client &&
            typeof s.client === 'object' &&
            equipmentObserved(s.client)
        );
    };
    if (!(await waitUntil(s, ready, { timeoutTicks: 30 }))) {
        r.stop = 'entry';
        r.failure = 'entry state unobserved';
        return r;
    }
    const xp0 = magicXp();
    const hpXp0 = hpXp();
    r.level = level();
    r.hpMin = hp();
    const project = (list: readonly { slot: number; id: number; count: number }[]) => list.map(({ slot, id, count }) => ({ slot, id, count }));
    console.log(
        'MAGIC_ORDER_INITIAL ' +
            JSON.stringify({
                name: s.name,
                options: o,
                tick: s.tick(),
                position: at(),
                hp: hp(),
                hpBase: s.sdk.getSkill('Hitpoints')?.baseLevel,
                magic: { level: level(), xp: xp0 },
                pack: { air: pack(AIR), mind: pack(MIND), coins: pack(COINS) },
                inventory: project(s.sdk.getInventory()),
                equipment: project(s.sdk.getEquipment()),
            }),
    );
    const refusal = magicPreflight(o, level(), pos()!.level);
    if (refusal) {
        r.stop = refusal;
        r.ticks = s.tick() - start;
        return r;
    }
    let region = startRegion(at()!);
    // A training order from a tile outside the named regions walks the world route to Varrock East bank at entry, as
    // from the Falador and Seers cleanup banks. An alch order banks where it stands, so it needs a named region.
    const far = !region && o.alchItemId === undefined;
    if (!region && !far) {
        r.stop = 'unsupported start region';
        r.failure = `no checked route from ${JSON.stringify(at())}`;
        return r;
    }
    const airCost = s.sdk.getEquipment().some(i => AIR_STAFF.test(i.name)) ? 0 : WIND_STRIKE.air;
    let stop: string | undefined;
    let eats = 0;
    let coinsWithdrawn = 0;
    let entryCoins = 0;
    let spent = 0;
    let bankOpen = false;
    let moved = false;
    const sustain = startQuestSustain(
        {
            sdk: s.sdk,
            tick: () => s.tick(),
            onTick: cb => s.onTick(cb),
            ended: s.ended,
            direct: async action => (await s.direct(action)) as { success: boolean; message?: string },
        },
        { food, eatAt: 0 },
    );
    const fed = async () => {
        if (ended) return null;
        const e = await eatBetweenCasts(s, { food, eatAt: HEALTH.eatAt, timeoutTicks: CAST.eatTicks, attempts: CAST.eatAttempts });
        if (e) {
            eats++;
            console.log('MAGIC_ORDER_EAT ' + JSON.stringify({ tick: s.tick(), ...e }));
        }
        return e;
    };
    let lastHit = -Infinity;
    let hpPrev = hp();
    const offHp = s.onTick(() => {
        const h = hp();
        const d = pos()?.combat?.lastDamageTick ?? -1;
        r.hpMin = Math.min(r.hpMin, h);
        if (d >= 0 && d > lastHit) lastHit = d;
        if (h < hpPrev) lastHit = Math.max(lastHit, s.tick());
        hpPrev = h;
    });
    const over = () => ended || stopRequested() || s.tick() - start >= o.cap;
    const reason = () => (ended ? 'session ended' : stopRequested() ? 'stop requested' : s.tick() - start >= o.cap ? 'cap' : undefined);
    const hurt = () => {
        const h = hp();
        return h <= HEALTH.critical || (h <= HEALTH.hurtNoFood && !foodHeld());
    };
    let cleanup = false;
    const unsafe = () => (cleanup ? hp() <= HEALTH.critical : hurt());
    const check = () => {
        if (ended) throw Error('session ended');
        if (sustain.failure()) throw Error(sustain.failure()!);
        if (unsafe()) throw Object.assign(Error(`hurt: HP ${hp()} at floor (food ${foodHeld() ? 'held' : 'none'})`), { stop: 'hurt' });
    };
    const walk = async (points: PathPoint[], label: string, budget = CAST.walkTicks, stopOn = over) => {
        check();
        const res = await walkPath(await sessionWalker(s), points, { maxTicks: budget, stop: () => stopOn() || unsafe() || !!sustain.failure() });
        check();
        if (!res.ok) {
            const why = stopOn() ? reason() ?? 'cleanup deadline' : undefined;
            throw Object.assign(Error(`route refusal ${label}: ${res.detail ?? 'walk failed'} at ${JSON.stringify(at())}`), why ? { stop: why } : {});
        }
    };
    let lastBankGeneration = 0;
    let alchemyBankRequested = false;
    let alchemyBankRequestedAt = -Infinity;
    const pendingAlchemyBank = () => state()?.modalInterface === 5292 || !!state()?.bank?.isOpen;
    const alchemyBlocked = () => !pendingAlchemyBank() && (!!state()?.dialog?.isOpen || !!state()?.modalOpen);
    const alchemyInterrupted = () => ended || (!cleanup && over());
    const checkAlchemy = () => {
        check();
        if (alchemyInterrupted()) throw Object.assign(Error(reason() ?? 'stopped'), { stop: reason() });
    };
    const clearAlchemyModal = async (deadline = s.tick() + CAST.effectTicks) => {
        checkAlchemy();
        if (alchemyBlocked()) {
            if (alchemyBankRequested) throw Error('alchemy bank request still pending');
            const sentAt = s.tick();
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            const cleared = await waitUntil(s, () => (s.tick() > sentAt && !alchemyBlocked()) || alchemyInterrupted(), {
                timeoutTicks: Math.max(1, deadline - s.tick()),
            });
            checkAlchemy();
            if (!cleared) throw Error('alchemy modal remained open');
        }
    };
    const openBank = async () => {
        if (r.alchemy && r.casts > 0) {
            const generation = lastBankGeneration;
            const deadline = s.tick() + CAST.effectTicks;
            const fresh = () => !!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation;
            while (s.tick() < deadline) {
                checkAlchemy();
                bankOpen = fresh();
                if (bankOpen) {
                    const observedAt = s.tick();
                    await waitUntil(s, () => s.tick() > observedAt || alchemyInterrupted(), { timeoutTicks: Math.max(1, deadline - s.tick()) });
                    checkAlchemy();
                    if (fresh()) {
                        alchemyBankRequested = false;
                        return;
                    }
                    bankOpen = false;
                    alchemyBankRequested = false;
                    continue;
                }
                if (pendingAlchemyBank()) {
                    await waitUntil(s, () => fresh() || !pendingAlchemyBank() || alchemyInterrupted(), {
                        timeoutTicks: Math.max(1, deadline - s.tick()),
                    });
                    checkAlchemy();
                    continue;
                }
                if (alchemyBankRequested && s.tick() < alchemyBankRequestedAt + 3) {
                    await waitUntil(s, () => fresh() || pendingAlchemyBank() || alchemyInterrupted() || s.tick() >= alchemyBankRequestedAt + 3, {
                        timeoutTicks: Math.max(1, deadline - s.tick()),
                    });
                    continue;
                }
                if (!alchemyBankRequested) await clearAlchemyModal(deadline);
                if (!(await waitUntil(s, () => pendingAlchemyBank() || alchemyBankRequested || !alchemyBlocked() || alchemyInterrupted(), { timeoutTicks: Math.max(1, deadline - s.tick()) }))) {
                    break;
                }
                checkAlchemy();
                if (s.tick() >= deadline) break;
                if (pendingAlchemyBank()) continue;
                const banker = state()?.nearbyNpcs.find(n => n.distance <= 2 && /banker/i.test(n.name) && n.optionsWithIndex.some(opt => /^bank$/i.test(opt.text)));
                const bankOption = banker?.optionsWithIndex.find(opt => /^bank$/i.test(opt.text));
                const booth = state()
                    ?.nearbyLocs.filter(l => l.distance <= 2 && /bank booth|bank chest/i.test(l.name) && !/^closed/i.test(l.name))
                    .sort((a, b) => a.distance - b.distance)
                    .find(l => l.optionsWithIndex.some(opt => /^(bank|use-quickly)$/i.test(opt.text)));
                const option = booth?.optionsWithIndex.find(opt => /^(bank|use-quickly)$/i.test(opt.text));
                let reply: { success?: boolean } | undefined;
                if (banker && bankOption) {
                    reply = (await s.direct({ type: 'interactNpc', npcIndex: banker.index, optionIndex: bankOption.opIndex, reason: 'SDK' })) as typeof reply;
                } else if (booth && option) {
                    reply = (await s.direct({ type: 'interactLoc', x: booth.x, z: booth.z, locId: booth.id, optionIndex: option.opIndex, reason: 'SDK' })) as typeof reply;
                } else {
                    throw Error('alchemy bank interaction unavailable');
                }
                alchemyBankRequested = reply?.success !== false;
                alchemyBankRequestedAt = s.tick();
                await waitUntil(s, () => fresh() || pendingAlchemyBank() || alchemyInterrupted() || s.tick() >= alchemyBankRequestedAt + 3, {
                    timeoutTicks: Math.max(1, deadline - s.tick()),
                });
                checkAlchemy();
            }
            throw Error('alchemy bank readiness unobserved within bounded interactions');
        }
        check();
        const generation = s.bankObservation?.()?.generation ?? 0;
        const reply = await s.bot.openBank();
        if (!reply.success || !(await waitUntil(s, () => !!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 15 }))) {
            throw Error(`bank observation unavailable: ${reply.message ?? 'open unobserved'}`);
        }
        bankOpen = true;
    };
    const closeBank = async () => {
        if (bankOpen) {
            lastBankGeneration = s.bankObservation?.()?.generation ?? lastBankGeneration;
            await s.bot.closeBank();
            bankOpen = false;
        }
    };
    const withdraw = async (id: number, n: number) => {
        if (n <= 0) return;
        if (r.alchemy && (!state()?.bank?.isOpen || !s.bankObservation?.())) {
            bankOpen = false;
            await openBank();
        }
        const item = state()?.bank?.items.find(i => i.id === id);
        const stored = banked(id);
        const held = pack(id);
        const generation = s.bankObservation?.()?.generation ?? 0;
        if (!item || stored < n) throw Error(`withdraw item${id}: needs ${n}, bank has ${stored}`);
        await s.bot.withdrawItem(item, n);
        if (!(await waitUntil(s, () => pack(id) === held + n && banked(id) === stored - n && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 10 }))) {
            throw Error(`withdraw debit/credit unobserved item${id}`);
        }
    };
    const deposit = async (id: number) => {
        const item = s.sdk.getInventory().find(i => i.id === id);
        return item ? await depositObserved(s, item) : 0;
    };
    const casts: CastObservation[] = [];
    const remaining = () => castsNeeded(magicXp(), o.target, baseXpEstimate(casts), o.maxCasts - r.casts);
    const secure = async () => {
        if (r.alchemy) {
            if (!moved || ended || hp() <= HEALTH.critical) return;
            cleanup = true;
            bankOpen = !!state()?.bank?.isOpen && !!s.bankObservation?.();
            if (!bankOpen || r.casts > 0) await openBank();
            for (const id of [r.alchemy.itemId, 561, 554, COINS]) await deposit(id);
            await closeBank();
            return;
        }
        const carried = (r.teleportRunesUsed ? Object.values(TELE_RUNE_IDS) : [AIR, MIND]).reduce((n, id) => n + pack(id), 0) + (coinsWithdrawn > 0 ? pack(COINS) : 0);
        if (!moved || !carried || ended || hp() <= HEALTH.critical) return;
        cleanup = true;
        const deadline = s.tick() + CAST.bankTicks;
        const late = () => ended || s.tick() >= deadline;
        if (!bankOpen) {
            if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
            let p = at()!;
            if (r.teleportRunesUsed) {
                const landing = TELEPORTS.find(t => p.level === t.to.level && d8(p, t.to) <= 2);
                if (landing?.name === 'lumbridge') {
                    await walk(LUMBRIDGE_TO_DRAYNOR.map(([x, z, tol]) => ({ x, z, tol })), 'Lumbridge to Draynor bank', CAST.bankTicks, late);
                    p = at()!;
                } else if (landing?.name === 'falador') {
                    await walk([{ x: 2946, z: 3368, tol: 2 }, { x: 2946, z: 3370, tol: 2 }], 'Falador bank', CAST.bankTicks, late);
                    await openBank();
                } else if (landing?.name === 'camelot') {
                    await walk([{ x: 2726, z: 3485, tol: 2 }, { x: 2725, z: 3491, tol: 2 }], 'Seers bank', CAST.bankTicks, late);
                    await openBank();
                }
            }
            const home = d8(p, BANKS.draynor) <= 30 ? BANKS.draynor : !startRegion(p) ? undefined : d8(p, BANKS.varrockWest) <= 6 ? BANKS.varrockWest : BANKS.varrockEast;
            if (!bankOpen) {
                if (!home) {
                    r.failure = (r.failure ? r.failure + '; ' : '') + 'leftover runes carried: no checked route to a bank';
                    return;
                }
                if (d8(p, home) > 2) await walk([{ ...home, tol: 2 }], 'bank leftovers', CAST.bankTicks, late);
                await openBank();
            }
        }
        const b = { air: await deposit(AIR), mind: await deposit(MIND), coins: coinsWithdrawn > 0 ? await deposit(COINS) : 0 };
        if (r.teleportRunesUsed) for (const id of [EARTH, WATER, 554, 563]) await deposit(id);
        r.banked = b;
        console.log('MAGIC_ORDER_BANKED ' + JSON.stringify({ tick: s.tick(), ...b, bank: { air: banked(AIR), mind: banked(MIND), coins: banked(COINS) } }));
        await closeBank();
    };
    const disengage = async () => {
        if (ended) return;
        const q = await awaitLogoutQuiet(s, {
            lastHit: () => lastHit,
            timeoutTicks: CAST.quietTicks,
            between: async () => {
                if (!ended && foodHeld()) await fed();
            },
            retreat: async () => {
                if (state()?.shop?.isOpen) await s.bot.closeShop();
                await closeBank();
                const p = at();
                if (!p || !startRegion(p) || startRegion(p) === 'draynor' || d8(p, BANKS.varrockEast) <= 2) return;
                const deadline = s.tick() + CAST.walkTicks;
                await walkPath(await sessionWalker(s), [{ ...BANKS.varrockEast, tol: 2 }], { maxTicks: CAST.walkTicks, stop: () => ended || s.tick() >= deadline });
            },
        });
        console.log('MAGIC_ORDER_DISENGAGE ' + JSON.stringify({ tick: s.tick(), ...q, lastHit: Number.isFinite(lastHit) ? lastHit : null, position: at(), hp: hp() }));
        if (!q.quiet && !ended) throw Error(`combat continued ${q.ticks} ticks: last hit at tick ${lastHit}, logout window not reached`);
    };
    try {
        r.stop = 'entry-bank';
        if (o.alchItemId === undefined && (far || region === 'falador' || region === 'seers')) {
            const to = { ...BANKS.varrockEast, level: 0 };
            const movedWorld = io?.travel ? await io.travel(to) : await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: 100 });
            if (!movedWorld.ok) throw Error(`no route from ${far ? 'the far start' : `the ${region} cleanup bank`} to Varrock East bank: ${JSON.stringify(movedWorld)}`);
            region = 'varrock-east';
        }
        if (region === 'varrock') await walk([{ ...BANKS.varrockEast, tol: 2 }], 'entry bank');
        await openBank();
        const owned = { air: pack(AIR) + banked(AIR), mind: pack(MIND) + banked(MIND), coins: pack(COINS) + banked(COINS) };
        entryCoins = owned.coins;
        const allowance0 = spendAllowance(o.budget, 0, owned.coins, o.reserve);
        console.log(
            'MAGIC_ORDER_ENTRY ' +
                JSON.stringify({
                    tick: s.tick(),
                    region,
                    position: at(),
                    hp: hp(),
                    magic: { level: level(), xp: xp0 },
                    owned,
                    pack: { air: pack(AIR), mind: pack(MIND), coins: pack(COINS) },
                    bank: { air: banked(AIR), mind: banked(MIND), coins: banked(COINS) },
                    allowance: allowance0,
                    airCost,
                }),
        );
        if (o.alchItemId !== undefined) {
            const itemId = o.alchItemId;
            const members = (s.client as { membersAccount?: number } | undefined)?.membersAccount === 1;
            const fireCost = teleportCosts({ ...TELEPORTS[0]!, costs: { air: 0, mind: 0, earth: 0, water: 0, fire: 5, law: 0 } }, s.sdk.getEquipment(), members).fire;
            const why = alchemyRefusal(Math.min(level(), s.sdk.getSkill('Magic')?.level ?? 0), itemId, pack(itemId) + banked(itemId), pack(561) + banked(561), pack(554) + banked(554), fireCost);
            if (why) {
                r.stop = why;
                await closeBank();
                return r;
            }
            r.alchemy = { itemId, itemsUsed: 0, natureUsed: 0, fireUsed: 0, coinsGained: 0 };
            const assetTotals = () => {
                const m = new Map<number, number>();
                for (const i of [...s.sdk.getInventory(), ...(s.bankObservation?.()?.items ?? []), ...s.sdk.getEquipment()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
                return m;
            };
            const assets = assetTotals();
            const equipment = JSON.stringify(project(s.sdk.getEquipment()));
            moved = true;
            for (const id of new Set(s.sdk.getInventory().map(i => i.id))) await deposit(id);
            const limit = Math.min(o.maxCasts, castsNeeded(magicXp(), o.target, 1625, o.maxCasts), banked(itemId), banked(561), fireCost ? Math.floor(banked(554) / fireCost) : o.maxCasts);
            await withdraw(561, limit);
            if (fireCost) await withdraw(554, limit * fireCost);
            await closeBank();
            const snapshot = (): AlchemyState => ({ item: pack(itemId), nature: pack(561), fire: pack(554), coins: pack(COINS), xp: magicXp() });
            while (level() < o.target) {
                if (over()) {
                    stop = reason();
                    break;
                }
                check();
                if (r.casts >= o.maxCasts) {
                    stop = 'max casts';
                    break;
                }
                if (randomEventsOf(s)?.busy()) {
                    await waitTicks(s, 1);
                    continue;
                }
                if (pack(561) < 1 || pack(554) < fireCost) {
                    stop = 'alchemy supply exhaustion';
                    break;
                }
                if (!pack(itemId)) {
                    await openBank();
                    if (banked(itemId) < 1) {
                        stop = 'alchemy supply exhaustion';
                        await closeBank();
                        break;
                    }
                    await withdraw(itemId, 1);
                    await closeBank();
                }
                await clearAlchemyModal();
                if (over()) {
                    stop = reason();
                    break;
                }
                check();
                const item = s.sdk.getInventory().find(i => i.id === itemId);
                if (!item) throw Error('selected alchemy item unobserved');
                const before = snapshot();
                const reply = (await s.direct({ type: 'spellOnItem', slot: item.slot, spellComponent: componentId('magic:highlvl_alchemy'), reason: 'SDK' })) as { success?: boolean } | undefined;
                if (reply?.success === false) throw Error('alchemy dispatch refused');
                await waitUntil(s, () => ended || over() || (alchemyEffect(itemId, before, snapshot(), fireCost) !== 'none' && pos()?.animId === -1), { timeoutTicks: CAST.effectTicks });
                check();
                const after = snapshot();
                const effect = alchemyEffect(itemId, before, after, fireCost);
                if (effect !== 'cast' || pos()?.animId !== -1) throw Error(`alchemy effect ${effect}: ${JSON.stringify({ before, after, animation: pos()?.animId })}`);
                r.casts++;
                r.alchemy.itemsUsed++;
                r.alchemy.natureUsed++;
                r.alchemy.fireUsed += fireCost;
                r.alchemy.coinsGained += ALCH_VALUES[itemId]!;
                console.log('MAGIC_ORDER_CAST ' + JSON.stringify({ tick: s.tick(), cast: r.casts, spell: 'highlvl_alchemy', itemId, fireCost, before, after, position: at(), magic: { level: level(), xp: after.xp } }));
            }
            r.stop = level() >= o.target ? 'target' : stop ?? 'stopped';
            await openBank();
            for (const id of [itemId, 561, 554, COINS]) await deposit(id);
            const final = assetTotals();
            const debits = new Map([[itemId, r.casts], [561, r.casts], [554, r.alchemy.fireUsed], [COINS, -r.alchemy.coinsGained]]);
            if ([...new Set([...assets.keys(), ...final.keys()])].some(id => (assets.get(id) ?? 0) - (final.get(id) ?? 0) !== (debits.get(id) ?? 0)) || equipment !== JSON.stringify(project(s.sdk.getEquipment()))) {
                throw Error('alchemy asset reconciliation failed');
            }
            await closeBank();
            moved = false;
        } else {
            let members = (s.client as { membersAccount?: number } | undefined)?.membersAccount === 1;
            const worn = () => s.sdk.getEquipment();
            const totalRunes = runeCounts(id => pack(id) + banked(id));
            const availableLevel = Math.min(level(), s.sdk.getSkill('Magic')?.level ?? 0);
            const first =
                selectTeleport(availableLevel, o.target, totalRunes, worn(), members) ??
                (allowance0 > 0 ? TELEPORTS.find(t => availableLevel >= t.level && (!t.members || members) && totalRunes.law >= teleportCosts(t, worn(), members).law) : undefined);
            if (first) {
                const missing = teleportShortfall(magicXp(), o.target, o.maxCasts, first, teleportCosts(first, worn(), members), totalRunes);
                const shopNeeded = allowance0 > 0 && SHOP_RUNES.some(k => missing[k] > 0);
                r.teleportRunesUsed = runeCounts(() => 0);
                r.teleportRunesBought = runeCounts(() => 0);
                moved = true;
                for (const id of new Set(s.sdk.getInventory().map(i => i.id))) {
                    if (!(Object.values(TELE_RUNE_IDS) as number[]).includes(id)) {
                        if (over()) throw Object.assign(Error(reason() ?? 'stopped'), { stop: reason() });
                        const item = s.sdk.getInventory().find(i => i.id === id);
                        if (item) await depositObserved(s, item);
                    }
                }
                for (const id of Object.values(TELE_RUNE_IDS)) await withdraw(id, banked(id));
                if (shopNeeded) {
                    coinsWithdrawn = Math.min(banked(COINS), Math.max(0, allowance0 - pack(COINS)));
                    await withdraw(COINS, coinsWithdrawn);
                }
                await closeBank();
                r.stop = 'casting';
                if (shopNeeded) {
                    r.stop = 'teleport supplies';
                    if (region === 'draynor') await walk(draynorToVarrock(), 'Draynor to Varrock East bank');
                    await walk([AUBURY.outside, AUBURY.inside], 'Aubury shop');
                    check();
                    const npc = state()?.nearbyNpcs.find(n => AUBURY.npc.test(n.name));
                    const opened = npc ? await s.bot.openShop(npc) : undefined;
                    if (!opened?.success) throw Error('Aubury shop unavailable');
                    try {
                        await waitUntil(
                            s,
                            stCur => {
                                check();
                                return (
                                    over() ||
                                    (!!stCur.shop?.isOpen &&
                                        teleportPurchaseCost(missing, stCur.shop.shopItems, stCur.shop.shopConfig, spendAllowance(o.budget, spent, entryCoins - spent, o.reserve)) !== null)
                                );
                            },
                            { timeoutTicks: 10 },
                        );
                        check();
                        const shop = state()?.shop;
                        const allowance = spendAllowance(o.budget, spent, entryCoins - spent, o.reserve);
                        const cost = shop?.isOpen ? teleportPurchaseCost(missing, shop.shopItems, shop.shopConfig, allowance) : null;
                        console.log('MAGIC_ORDER_QUOTE ' + JSON.stringify({ tick: s.tick(), missing, allowance, cost, isOpen: !!shop?.isOpen, shelf: shop?.shopItems ?? [], shopConfig: shop?.shopConfig }));
                        if (over()) throw Object.assign(Error(reason() ?? 'stopped'), { stop: reason() });
                        if (cost === null) throw Error('Aubury teleport stock or budget shortfall');
                        for (const k of SHOP_RUNES) {
                            const amount = missing[k];
                            if (amount <= 0) continue;
                            check();
                            const before = { ...runeCounts(pack), coins: pack(COINS) };
                            const left = spendAllowance(o.budget, spent, entryCoins - spent, o.reserve);
                            const name = k[0]!.toUpperCase() + k.slice(1) + ' rune';
                            const got = await buyWithBudget(s.bot, s.sdk, name, amount, Math.max(0, pack(COINS) - left), left);
                            const after = { ...runeCounts(pack), coins: pack(COINS) };
                            spent += got.spent;
                            r.coinsSpent = spent;
                            r.teleportRunesBought[k] += got.bought;
                            if (k === 'air' || k === 'mind') r.bought[k] += got.bought;
                            console.log(
                                'MAGIC_ORDER_PURCHASE ' +
                                    JSON.stringify({
                                        tick: s.tick(),
                                        rune: name,
                                        requested: amount,
                                        ...got,
                                        packBefore: before,
                                        packAfter: after,
                                        coinsAfter: after.coins,
                                        missing,
                                        allowance: left,
                                        totalSpent: spent,
                                    }),
                            );
                            if (!purchaseEffect(k, amount, before, after, got, left)) throw Error(`${name} exact purchase accounting failed`);
                        }
                    } finally {
                        await s.bot.closeShop();
                    }
                    await walk([AUBURY.outside], 'Aubury exit');
                    r.stop = 'casting';
                }
                let misses = 0;
                while (level() < o.target) {
                    if (over()) {
                        stop = reason();
                        break;
                    }
                    check();
                    if (r.casts >= o.maxCasts) {
                        stop = 'max casts';
                        break;
                    }
                    if (randomEventsOf(s)?.busy()) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    if (await fed()) continue;
                    const spell = selectTeleport(Math.min(level(), s.sdk.getSkill('Magic')?.level ?? 0), o.target, runeCounts(pack), worn(), members);
                    if (!spell) {
                        stop = 'teleport rune exhaustion';
                        break;
                    }
                    let costs = teleportCosts(spell, worn(), members);
                    if (state()?.dialog?.isOpen || state()?.modalOpen) {
                        await s.direct({ type: 'closeModal', reason: 'SDK' });
                    }
                    if (over()) {
                        stop = reason();
                        break;
                    }
                    check();
                    const before = { ...runeCounts(pack), xp: magicXp() };
                    const reply = (await s.direct({ type: 'clickComponent', componentId: componentId(spell.component), reason: 'SDK' })) as { success?: boolean } | undefined;
                    if (reply?.success === false) throw Error('teleport dispatch refused');
                    // teleport.rs2 completes p_delay before telejump; destination arrival confirms teleport completion.
                    await waitUntil(s, () => ended || over() || teleportEffect(spell, costs, before, { ...runeCounts(pack), xp: magicXp() }, at()!) === 'cast', {
                        timeoutTicks: CAST.effectTicks,
                    });
                    check();
                    const after = { ...runeCounts(pack), xp: magicXp() };
                    let effect = teleportEffect(spell, costs, before, after, at()!);
                    if (effect !== 'cast' && members && !spell.members) {
                        const freeCosts = teleportCosts(spell, worn(), false);
                        if (teleportEffect(spell, freeCosts, before, after, at()!) === 'cast') {
                            costs = freeCosts;
                            members = false;
                            effect = 'cast';
                        }
                    }
                    if (effect === 'none' && members && !over()) {
                        members = false;
                        continue;
                    }
                    if (effect === 'none' && !over() && ++misses < CAST.missLimit) continue;
                    if (effect !== 'cast') throw Error(`teleport effect ${effect}: ${JSON.stringify({ spell: spell.name, before, after, position: at() })}`);
                    misses = 0;
                    r.casts++;
                    for (const k of Object.keys(TELE_RUNE_IDS) as Rune[]) r.teleportRunesUsed[k] += costs[k];
                    r.runesUsed.air += costs.air;
                    r.runesUsed.mind += costs.mind;
                    console.log(
                        'MAGIC_ORDER_CAST ' +
                            JSON.stringify({ tick: s.tick(), cast: r.casts, spell: spell.name, costs, before, after, position: at(), gain: { magic: after.xp - before.xp, hp: 0 }, magic: { level: level(), xp: after.xp } }),
                    );
                }
                r.stop = level() >= o.target ? 'target' : stop ?? 'stopped';
            } else {
                const short = runeShortfall(1, owned.air, owned.mind, airCost);
                if ((short.air || short.mind) && (o.budget === 0 || allowance0 <= 0)) {
                    r.stop = 'short runes';
                    r.missing = short;
                    await closeBank();
                    return r;
                }
                r.stop = 'withdraw';
                moved = true;
                await withdraw(AIR, banked(AIR));
                await withdraw(MIND, banked(MIND));
                coinsWithdrawn = Math.min(banked(COINS), Math.max(0, allowance0 - pack(COINS)));
                await withdraw(COINS, coinsWithdrawn);
                if (bankOpen) {
                    lastBankGeneration = s.bankObservation?.()?.generation ?? lastBankGeneration;
                    await leaveBank(s);
                    bankOpen = false;
                }
                r.stop = 'travel';
                if (region === 'draynor') await walk(draynorToVarrock(), 'Draynor to Varrock East bank');
                await walk([CAST_SITE], 'cast site');
                await bankShut(s);
                const buy = async () => {
                    const need = remaining();
                    const air = pack(AIR);
                    const mind = pack(MIND);
                    const allowance = spendAllowance(o.budget, spent, entryCoins - spent, o.reserve);
                    const missing = runeShortfall(need, air, mind, airCost);
                    if (allowance <= 0) {
                        r.missing = missing;
                        return false;
                    }
                    await walk([AUBURY.outside, AUBURY.inside], 'Aubury shop');
                    const npc = state()?.nearbyNpcs.find(n => AUBURY.npc.test(n.name));
                    const opened = npc ? await s.bot.openShop(npc) : undefined;
                    if (!opened?.success || !(await waitUntil(s, () => !!state()?.shop?.isOpen, { timeoutTicks: 10 }))) {
                        throw Error(`Aubury shop unavailable: ${opened?.message ?? 'Aubury unobserved'}`);
                    }
                    try {
                        const shop = state()!.shop!;
                        const line = (name: string) => shop.shopItems.find(i => i.name.toLowerCase() === name);
                        const unitOf = (name: string) => {
                            const l = line(name);
                            return l && l.count > 0 ? maximumUnitCost(l, shop.shopConfig) : Infinity;
                        };
                        const plan = affordablePurchase(need, air, mind, { air: unitOf('air rune'), mind: unitOf('mind rune') }, allowance, airCost);
                        if (plan.casts <= Math.min(airCost ? air / airCost : Infinity, mind)) {
                            r.missing = missing;
                            return false;
                        }
                        for (const [id, name, amount] of [[MIND, 'Mind rune', plan.mind], [AIR, 'Air rune', plan.air]] as const) {
                            if (amount <= 0) continue;
                            check();
                            const before = { air: pack(AIR), mind: pack(MIND), coins: pack(COINS) };
                            const left = spendAllowance(o.budget, spent, entryCoins - spent, o.reserve);
                            const got = await buyWithBudget(s.bot, s.sdk, name, amount, pack(COINS) - Math.min(pack(COINS), left), left);
                            spent += got.spent;
                            r.coinsSpent = spent;
                            if (id === AIR) r.bought.air += got.bought;
                            else r.bought.mind += got.bought;
                            console.log(
                                'MAGIC_ORDER_PURCHASE ' +
                                    JSON.stringify({ tick: s.tick(), rune: name, requested: amount, bought: got.bought, spent: got.spent, packBefore: before, coinsAfter: pack(COINS), need, estimate: baseXpEstimate(casts), allowance: left, totalSpent: spent }),
                            );
                            if (got.bought <= 0) throw Error(`${name} purchase effect unobserved`);
                        }
                    } finally {
                        await s.bot.closeShop();
                    }
                    await walk([AUBURY.outside, CAST_SITE], 'cast site after shop');
                    return true;
                };
                const avoid = new Map<number, number>();
                let misses = 0;
                let idle = 0;
                let lastCast = s.tick();
                const castOnce = async () => {
                    check();
                    for (const [index, until] of avoid) if (s.tick() >= until) avoid.delete(index);
                    const p = at()!;
                    if (d8(p, CAST_SITE) > 8) await walk([CAST_SITE], 'return to cast site');
                    if (state()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                    const combat = pos()?.combat;
                    const engaged = combat?.targetType === 'npc' ? combat.targetIndex : -1;
                    const target = pickMagicTarget((state()?.nearbyNpcs ?? []) as MagicNpc[], engaged, new Set(avoid.keys()), (s.client as { selfSlot?: number })?.selfSlot);
                    if (!target) {
                        if (++idle >= CAST.targetWaitTicks) {
                            console.log(
                                'MAGIC_ORDER_TARGET_STALL ' +
                                    JSON.stringify({
                                        tick: s.tick(),
                                        position: at(),
                                        idle,
                                        engaged,
                                        ownPlayer: (s.client as { selfSlot?: number })?.selfSlot ?? null,
                                        avoid: [...avoid.keys()],
                                        area: TARGET_AREA,
                                        nearbyNpcs: (state()?.nearbyNpcs ?? []).map(n => ({
                                            index: n.index,
                                            name: n.name,
                                            x: n.x,
                                            z: n.z,
                                            hp: n.hp,
                                            inCombat: n.inCombat,
                                            reachable: n.reachable ?? null,
                                            optionsWithIndex: n.optionsWithIndex ?? null,
                                        })),
                                    }),
                            );
                            throw Object.assign(Error('combat stall: no safe target near the cast site'), { stop: 'combat stall' });
                        }
                        await waitTicks(s, 1);
                        return;
                    }
                    idle = 0;
                    if (await fed()) return;
                    const before = { air: pack(AIR), mind: pack(MIND), xp: magicXp() };
                    const hp0 = hpXp();
                    const reply = (await s.direct({ type: 'spellOnNpc', npcIndex: target.index, spellComponent: componentId(WIND_STRIKE.component), reason: 'SDK' })) as { success?: boolean } | undefined;
                    if (reply && reply.success === false) throw Error(`cast dispatch refused ${JSON.stringify(reply)}`);
                    await waitUntil(s, () => ended || classifyCast(before, { air: pack(AIR), mind: pack(MIND), xp: magicXp() }, airCost) !== 'none', { timeoutTicks: CAST.effectTicks });
                    check();
                    const after = { air: pack(AIR), mind: pack(MIND), xp: magicXp() };
                    const effect = classifyCast(before, after, airCost);
                    if (effect === 'cast') {
                        const gain = { magic: Math.round((after.xp - before.xp) * 10) / 10, hp: Math.round((hpXp() - hp0) * 10) / 10 };
                        casts.push(gain);
                        r.casts++;
                        r.runesUsed.air += airCost;
                        r.runesUsed.mind++;
                        misses = 0;
                        lastCast = s.tick();
                        console.log(
                            'MAGIC_ORDER_CAST ' +
                                JSON.stringify({ tick: s.tick(), cast: r.casts, position: at(), target: { index: target.index, name: target.name }, gain, magic: { level: level(), xp: after.xp }, pack: { air: after.air, mind: after.mind }, hp: hp(), purchased: r.bought.air + r.bought.mind > 0 }),
                        );
                        return;
                    }
                    if (effect !== 'none') throw Error(`cast effect ${effect}: ${JSON.stringify({ before, after })}`);
                    avoid.set(target.index, s.tick() + CAST.avoidTicks);
                    if (++misses >= CAST.missLimit || s.tick() - lastCast >= CAST.progressTicks) {
                        throw Object.assign(Error(`combat stall: ${misses} casts without effect, last target ${target.name}`), { stop: 'combat stall' });
                    }
                };
                r.stop = 'casting';
                while (level() < o.target) {
                    if (over()) {
                        stop = reason();
                        break;
                    }
                    check();
                    if (r.casts >= o.maxCasts) {
                        stop = 'max casts';
                        break;
                    }
                    if (randomEventsOf(s)?.busy()) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    if (await fed()) continue;
                    if (pack(MIND) < WIND_STRIKE.mind || pack(AIR) < airCost) {
                        if (!(await buy())) {
                            stop = 'rune exhaustion';
                            break;
                        }
                        continue;
                    }
                    await castOnce();
                }
                r.stop = level() >= o.target ? 'target' : stop ?? 'stopped';
                if (r.stop === 'rune exhaustion') r.missing = runeShortfall(remaining(), pack(AIR), pack(MIND), airCost);
            }
        }
    } catch (error) {
        r.failure = String(error);
        r.stop = (error as { stop?: string }).stop ?? (ended ? 'session ended' : 'failure');
    } finally {
        try {
            await secure();
        } catch (error) {
            r.failure = (r.failure ? r.failure + '; ' : '') + 'secure: ' + String(error);
        }
        try {
            await disengage();
        } catch (error) {
            r.failure = (r.failure ? r.failure + '; ' : '') + 'disengage: ' + String(error);
        }
        try {
            await sustain.settle();
        } catch {}
        offHp();
    }
    r.eats = eats;
    r.level = level();
    r.magicXpGained = Math.round((magicXp() - xp0) * 10) / 10;
    r.hpXpGained = Math.round((hpXp() - hpXp0) * 10) / 10;
    r.ticks = s.tick() - start;
    r.ok =
        r.stop === 'target' &&
        r.level >= o.target &&
        r.casts > 0 &&
        !r.failure &&
        (r.alchemy ? [r.alchemy.itemId, 561, 554, COINS] : r.teleportRunesUsed ? Object.values(TELE_RUNE_IDS) : [AIR, MIND]).every(id => pack(id) === 0);
    return r;
}

export async function runMagicOrderCli(account: string, env: Record<string, string | undefined>) {
    let s: CombatSession | undefined;
    let stopped = false;
    try {
        if (!account || !isFleetAccountName(account)) throw Error('usage: magic-order <account>');
        const o = magicOptions(env);
        s = await openBot(account, {
            onStop: async () => {
                stopped = true;
            },
        });
        const r = await runMagicOrder(s, o, () => stopped || isStopFilePresent(account));
        console.log('MAGIC_ORDER_RESULT ' + JSON.stringify(r));
        await finish(
            [s],
            r.ok,
            `magic-order ${r.stop} level=${r.level} target=${r.target} casts=${r.casts} spent=${r.coinsSpent}${r.missing ? ` missing air=${r.missing.air} mind=${r.missing.mind}` : ''}${r.failure ? ` failure=${r.failure}` : ''}`,
        );
    } catch (error) {
        await finish(s ? [s] : [], false, String(error));
    }
}
