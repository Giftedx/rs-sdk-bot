// Consolidated mining module: native at-site rocks + rotation/knife, drop mining, progressive tiers,
// Varrock/Lumbridge ore & clay, Aubury Rune Essence, Lava Maze escorted Runite, and ground-loot pickup.
import { healthFell } from '../../../core/src/hp-floor';
import { existsSync, readFileSync } from 'node:fs';
import { isStopFilePresent } from '../stop';
import { resolve } from 'node:path';
import { accountOf, countItems, finish, getWorld, openBot, randomEventsOf, serverFromEnv, sessionDied, settle } from '../../../core/src/bot';
import { isOwnDamage } from '../../../core/src/combat-event-cursor';
import { bankShut, depositBatchFast, directLocRouted, ensureBankOpen, fastBankWaitUntil, hasFastBankDirect, leaveBank, pickNearestDirectBankerNpc, pickNearestDirectBankLoc, tryOpenBankerNpc, validateBankRouteJob } from '../../../core/src/bank-trip';
import { bankCargo } from '../../../core/src/cargo';
import { depositAllFast, depositFast, withdrawFast, withdrawManyFast } from '../../../core/src/bank-fast';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../../core/src/ledger';
import { type LootPolicy } from '../../../core/src/loot-policy';
import { componentId } from '../../../core/src/logout';
import { RosterFeed } from '../../../core/src/roster-feed';
import { resolveBotEnvPath } from '../../../core/src/practice-paths';
import { questFlags } from '../../../core/src/quest-status';
import { readLogoutProof } from '../../../core/src/session-lifecycle';
import { type TickSource, waitTicks, waitUntil } from '../../../core/src/ticks';
import { type RespawnWatch, offlineRespawnAsk, respawnWatch } from '../../../core/src/wait-offline';
import { splatReader } from '../../../core/src/own-hitsplats';
import { type PathDeps, goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { gameDialAddress } from '../../../core/src/websocket-proxy';
import { parseConfigs } from '../../../knowledge/src/config';
import type { BotWorldState, NearbyLoc } from '../../../../vendor/rs-sdk/sdk/types';
import { KNIFE, NORMAL_LOGS, USER_EVENT_CAP, findKnifeResetLog, hasKnifeAndLogs, knifeCut, protectedLogSlot, type KnifeAction } from './knife-reset';
import { runVisibleGroundLoot } from './loot';
import { MINING_SITES, oreLag, runRotationMining, siteRocks, siteTiles } from './mining-rotation';
import { defaultApproach, defaultWalkTargetPersist } from './runtime';
import {
    MINING_PICKAXES_DESC,
    WOODCUTTING_AXES_DESC,
    type ShopRetryGate,
    bestMiningPickaxe,
    bestWoodcuttingAxe,
    crossedTierBoundary,
    executeShopToolPurchase,
    gearById,
    planToolShopUpgrade,
    readSkillLevels,
    reconcileBankTool,
    recordShopAttempt,
    sessionShopGate,
    sessionToolHooks,
    shouldAttemptShopUpgrade,
    tierBoundaryOf,
} from './tools';
import {
    type GatherExternalDeps,
    type GatherOutcome,
    type MiningDriver,
    type MiningProfile,
    type NormalizedGatherConfig,
    resolveSetting,
} from './types';
import { countById, countWhere } from '../../../core/src/inventory-count';

export type { MiningDriver, MiningProfile };
export {
    MINING_SITES,
    contentSites,
    firstRoll,
    oreLag,
    pathSteps,
    respawnTicks,
    runRotationMining,
    siteRocks,
    siteTiles,
    standTiles,
    type MiningAction,
    type RotationOptions,
    type RotationResult,
} from './mining-rotation';

const ROOT = resolve(import.meta.dir, '../../../..');
const CONTENT = resolve(ROOT, 'vendor/rs-sdk/server/content');

// ---------------------------------------------------------------------------
// 1. Native At-Site Mining (`mining:at-site`)
// ---------------------------------------------------------------------------
function contentPack(kind: string) {
    const text = readFileSync(resolve(CONTENT, 'pack', kind + '.pack'), 'utf8');
    const map = new Map<string, number>();
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const eq = text.indexOf('=', pos);
        if (eq > pos && eq + 1 < lineEnd) {
            let digits = true;
            for (let i = pos; i < eq; i++) {
                const ch = text.charCodeAt(i);
                if (ch < 48 || ch > 57) { digits = false; break; }
            }
            if (digits) map.set(text.slice(eq + 1, lineEnd), Number(text.slice(pos, eq)));
        }
        pos = end + 1;
    }
    return map;
}

let cachedObjPack: Map<string, number> | undefined;
let cachedLocPack: Map<string, number> | undefined;
function objId(name: string) {
    cachedObjPack ??= contentPack('obj');
    const n = cachedObjPack.get(name);
    if (n === undefined) throw Error('native mining item missing ' + name);
    return n;
}
function locPack() {
    return (cachedLocPack ??= contentPack('loc'));
}
function parseMiningConfigs(file: string) {
    return parseConfigs(readFileSync(resolve(CONTENT, file), 'utf8'), file);
}

let cachedMiningProfiles: MiningProfile[] | undefined;
export function miningProfiles(): MiningProfile[] {
    if (cachedMiningProfiles) return cachedMiningProfiles;
    const loc = locPack();
    const gems = parseMiningConfigs('scripts/skill_mining/configs/gem_rock_table.dbrow').flatMap(b =>
        (b.props.data ?? []).filter(v => v.startsWith('drop,')).map(v => objId(v.split(',')[1]!)),
    );
    const profiles = parseMiningConfigs('scripts/skill_mining/configs/mine.dbrow').map(b => {
        const rows = b.props.data ?? [];
        const one = (key: string) => rows.find(v => v.startsWith(key + ','))?.slice(key.length + 1);
        const names = rows.filter(v => v.startsWith('rock,')).map(v => v.slice(5));
        const gemRock = b.name === 'gem_rock';
        const excludedRocks = names.filter(n => n.startsWith('macro_') || n === 'misc_dummy_coalrock1');
        const rocks = names
            .filter(n => !excludedRocks.includes(n))
            .map(n => {
                const value = loc.get(n);
                if (value === undefined) throw Error('native mining rock missing ' + n);
                return value;
            });
        return {
            name: b.name,
            rocks,
            products: gemRock ? gems : [objId(one('rock_output')!)],
            level: Number(one('rock_level')),
            respawn: Number(one('rock_respawnrate') ?? 0),
            gemRock,
            perfect: false,
            essence: b.name === 'rune_essence_table',
            excludedRocks,
        };
    });
    const gold = profiles.find(p => p.name === 'gold_rock_table')!;
    profiles.push({ ...gold, name: 'perfect_gold_rock_table', products: [objId('perfect_gold_ore')], perfect: true });
    cachedMiningProfiles = profiles;
    return cachedMiningProfiles;
}

export const incidentalMiningGems = ['uncut_diamond', 'uncut_ruby', 'uncut_emerald', 'uncut_sapphire'].map(objId);

let cachedPickaxeRateById: Map<number, { id: number; level: number; rate: number }> | undefined;
function pickaxeRateById() {
    if (cachedPickaxeRateById) return cachedPickaxeRateById;
    const list = parseMiningConfigs('scripts/skill_mining/configs/pickaxes.obj')
        .filter(b => /^(bronze|iron|steel|mithril|adamant|rune)_pickaxe$/.test(b.name))
        .map(b => ({
            id: objId(b.name),
            level: Number((b.props.param ?? []).find(v => v.startsWith('levelrequire,'))?.split(',')[1]),
            rate: Number((b.props.param ?? []).find(v => v.startsWith('mining_rate,'))?.split(',')[1]),
        }));
    cachedPickaxeRateById = new Map(list.map(p => [p.id, p]));
    return cachedPickaxeRateById;
}

export function eligiblePickaxe(s: {
    skills: readonly { name: string; level: number }[];
    inventory: readonly { id: number }[];
    equipment: readonly { id: number; slot: number }[];
}) {
    const level = s.skills.find(k => k.name === 'Mining')?.level ?? 0;
    const stock = [...s.inventory, ...s.equipment.filter(e => e.slot === 3)].map(i => ({ id: i.id, count: 1 }));
    const rec = bestMiningPickaxe(stock, { mining: level, attack: 1 });
    return rec.current ? pickaxeRateById().get(rec.current.item.id) : undefined;
}

export async function equipUsablePickaxeInPack(s: {
    sdk: {
        getSkill: (name: string) => { level: number; baseLevel?: number } | null | undefined;
        getInventory: () => readonly { id: number; name: string; count: number; slot?: number }[];
        getEquipment: () => readonly { id: number; slot: number }[];
    };
    bot: { equipItem: (item: any) => Promise<unknown> };
}) {
    const mining = s.sdk.getSkill('Mining')?.level ?? 1;
    const attack = s.sdk.getSkill('Attack')?.baseLevel ?? s.sdk.getSkill('Attack')?.level ?? 1;
    const inv = s.sdk.getInventory();
    const eq = s.sdk.getEquipment();
    const rec = bestMiningPickaxe([...inv, ...eq.filter(e => e.slot === 3).map(e => ({ id: e.id, count: 1 }))], {
        mining,
        attack,
    }).current;
    if (!rec || !rec.canWield || eq.some(e => e.slot === 3 && e.id === rec.item.id)) return false;
    const weapon = eq.find(e => e.slot === 3);
    if (weapon && !(MINING_PICKAXES_DESC as readonly number[]).includes(weapon.id)) return false;
    const item = inv.find(i => i.id === rec.item.id);
    if (!item) return false;
    await s.bot.equipItem(item);
    return s.sdk.getEquipment().some(e => e.slot === 3 && e.id === rec.item.id);
}

export function inPerfectMine(s: BotWorldState) {
    const p = s.player;
    return !!p && p.level === 0 && p.worldX >= 2736 && p.worldX <= 2740 && p.worldZ >= 9684 && p.worldZ <= 9693;
}

export function selectMiningRock(s: BotWorldState, p: MiningProfile): NearbyLoc | undefined {
    return s.nearbyLocs
        .filter(
            l =>
                p.rocks.includes(l.id) &&
                l.level === s.player?.level &&
                l.distance <= 2 &&
                l.reachable !== false &&
                l.optionsWithIndex.some(o => o.opIndex === 1 && /^mine$/i.test(o.text)) &&
                !s.nearbyPlayers.some(other => Math.max(Math.abs(other.x - l.x), Math.abs(other.z - l.z)) <= 2),
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

const miningXp = (s: BotWorldState) => s.skills.find(k => k.name === 'Mining')?.experience ?? 0;
const miningLevel = (s: BotWorldState) => {
    const k = s.skills.find(sk => sk.name === 'Mining');
    return k?.baseLevel ?? k?.level ?? 0;
};
const miningHp = (s: BotWorldState) => s.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;
const miningStock = (s: BotWorldState) => {
    const result: Record<number, number> = {};
    for (const i of s.inventory) result[i.id] = (result[i.id] ?? 0) + i.count;
    return result;
};

export function miningEffect(
    p: MiningProfile,
    b: BotWorldState,
    a: BotWorldState,
): { kind: 'ore' | 'incidental'; id: number } | null {
    const before = miningStock(b);
    const after = miningStock(a);
    const keys = new Set([...Object.keys(before), ...Object.keys(after)].map(Number));
    const deltas = [...keys].map(id => ({ id, n: (after[id] ?? 0) - (before[id] ?? 0) })).filter(v => v.n !== 0);
    if (!deltas.length) return null;
    if (deltas.length !== 1 || deltas[0]!.n !== 1) throw Error('mining inventory effect does not reconcile');
    const id = deltas[0]!.id;
    if (p.products.includes(id) && miningXp(a) > miningXp(b)) return { kind: 'ore', id };
    if (p.products.includes(id) && miningXp(a) === miningXp(b)) return null;
    if (!p.gemRock && !p.essence && incidentalMiningGems.includes(id) && miningXp(a) === miningXp(b)) {
        return { kind: 'incidental', id };
    }
    throw Error('mining ore/gem and XP do not reconcile');
}

export async function runAtSiteMining(
    d: MiningDriver,
    p: MiningProfile,
    o: {
        maximum: number;
        cap: number;
        idleTicks: number;
        rotation?: Omit<import('./mining-rotation').RotationOptions, 'maximum' | 'cap' | 'idleTicks'>;
    },
) {
    if (![o.maximum, o.cap, o.idleTicks].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('invalid mining bounds');
    if (p.essence) throw Error('reuse gather-essence (mining:essence) for continuous essence mining');
    const initial = d.state();
    if (!initial?.player || miningHp(initial) < 1) throw Error('mining state unknown');
    if ((initial.skills.find(k => k.name === 'Mining')?.level ?? 0) < p.level) throw Error('native mining level short');
    if (!eligiblePickaxe(initial)) throw Error('native eligible owned pickaxe required');
    if (p.perfect !== inPerfectMine(initial) && p.rocks.some(id => miningProfiles().find(r => r.name === 'gold_rock_table')!.rocks.includes(id))) {
        throw Error('gold output differs inside Family Crest perfect mine; select exact profile');
    }
    if (o.rotation) {
        return runRotationMining(
            d,
            p,
            { ...o.rotation, maximum: o.maximum, cap: o.cap, idleTicks: o.idleTicks },
            eligiblePickaxe(initial)!.rate,
            incidentalMiningGems,
        );
    }
    const start = d.tick();
    let progress = start;
    let made = 0;
    let attempts = 0;
    let sideGems = 0;
    let active: string | undefined;
    const outputs: Record<number, number> = {};
    const equipment = JSON.stringify(
        initial.equipment.map(i => ({ id: i.id, slot: i.slot, count: i.count })).sort((a, b) => a.slot - b.slot),
    );
    const state = () => {
        const s = d.state();
        if (!s?.player) throw Error('mining session ended');
        if (d.stop()) throw Error('mining stopped');
        if (d.tick() - start >= o.cap) throw Error('mining tick cap');
        if (s.player.isDead || s.player.lifeId !== initial.player!.lifeId || s.player.level !== initial.player!.level || miningHp(s) < miningHp(initial)) {
            throw Error('mining health or life changed');
        }
        if (
            JSON.stringify(s.equipment.map(i => ({ id: i.id, slot: i.slot, count: i.count })).sort((a, b) => a.slot - b.slot)) !== equipment ||
            !eligiblePickaxe(s)
        ) {
            throw Error('mining owned pickaxe/equipment changed');
        }
        return s;
    };
    while (made < o.maximum) {
        let before = state();
        if (d.tick() - progress >= o.idleTicks) throw Error('mining no useful ore progress');
        if (before.inventory.length >= 28) throw Error('mining pack full; retain ore for owned bank route');
        if (before.dialog?.isOpen || before.interface?.isOpen) {
            if (!d.clearModal) throw Error('mining modal blocks action');
            await d.clearModal();
            active = undefined;
            before = state();
        }
        const target = selectMiningRock(before, p);
        if (!target) {
            active = undefined;
            await d.step();
            continue;
        }
        const key = `${target.id}:${target.x}:${target.z}:${target.level}`;
        if (active !== key) {
            if (!(await d.mine(target))) throw Error('native Mine option refused');
            attempts++;
            active = key;
        }
        const beforeTick = d.tick();
        let effect: ReturnType<typeof miningEffect> = null;
        await d.wait(
            () => {
                const s = state();
                effect = miningEffect(p, before, s);
                return (
                    !!effect ||
                    (d.tick() > beforeTick && (!!s.dialog?.isOpen || !!s.interface?.isOpen)) ||
                    !s.nearbyLocs.some(l => l.id === target.id && l.x === target.x && l.z === target.z && l.level === target.level)
                );
            },
            Math.min(40, o.idleTicks - (d.tick() - progress), o.cap - (d.tick() - start)),
        );
        let after = state();
        effect = miningEffect(p, before, after);
        if (!effect && !after.nearbyLocs.some(l => l.id === target.id && l.x === target.x && l.z === target.z && l.level === target.level)) {
            await d.step();
            after = state();
            effect = miningEffect(p, before, after);
        }
        if (!effect && (JSON.stringify(miningStock(before)) !== JSON.stringify(miningStock(after)) || miningXp(after) !== miningXp(before))) {
            throw Error('mining item/XP publication did not settle');
        }
        if (effect) {
            outputs[effect.id] = (outputs[effect.id] ?? 0) + 1;
            if (effect.kind === 'ore') {
                made++;
                progress = d.tick();
                active = undefined;
            } else {
                sideGems++;
            }
        }
        if (!after.nearbyLocs.some(l => l.id === target.id && l.x === target.x && l.z === target.z && l.level === target.level)) {
            active = undefined;
        }
        if (after.dialog?.isOpen || after.interface?.isOpen) {
            active = undefined;
        }
        if (made < o.maximum) {
            if (!(after.dialog?.isOpen || after.interface?.isOpen) && effect?.kind === 'ore' && miningLevel(after) > miningLevel(before)) {
                // stat_advance queues [advancestat,mining] for the next tick's processQueues, which opens a modal that
                // blocks an OPLOC1 sent on the same tick. Yield 1 tick so the top-of-loop clearModal + mine clears it.
                await d.step();
            } else if (!effect && active !== undefined && d.tick() === beforeTick) {
                await d.step();
            }
        }
    }
    return { made, sideGems, attempts, outputs, xp: miningXp(state()) - miningXp(initial), ticks: d.tick() - start, banked: 0 };
}

// ---------------------------------------------------------------------------
// 2. Drop Mining & Progressive Mining (`mining:drop`, `mining:progressive`)
// ---------------------------------------------------------------------------
export interface MiningDropJob {
    maximum: number;
    cap: number;
    idleTicks: number;
    keep: readonly number[];
}
export interface MiningDropDriver extends MiningDriver {
    drop: (slot: number) => Promise<boolean>;
    send?: (actions: readonly { type: 'dropItem'; slot: number }[]) => Promise<void>;
}

/** Take up to one pack at a route's rocks. The route owns travel, spare ore and any gems that fill the pack. */
export async function mineVisiblePack(s: Session, ore: number, rocks: readonly import('./mining-rotation').Tile[], maximum: number, cap: number): Promise<boolean> {
    const state = s.sdk.getState();
    if (!state?.player || !s.direct || state.inventory.length >= 28) return false;
    const profile = miningProfiles().find(p => !p.essence && !p.perfect && !p.gemRock && p.products.includes(ore));
    const site = rocks.filter(t => t.level === state.player!.level);
    if (!profile || !state.nearbyLocs.some(l => l.level === state.player!.level && l.reachable !== false && profile.rocks.includes(l.id)
        && l.optionsWithIndex.some(o => o.opIndex === 1 && /^mine$/i.test(o.text))
        && site.some(t => t.x === l.x && t.z === l.z))) return false;
    const reset = findKnifeResetLog(state.inventory, state.skills.find(k => k.name === 'Fletching')?.baseLevel);
    const driver = createMiningSessionDriver(s, () => isStopFilePresent(s.name));
    const result = await runAtSiteMining(driver, profile, {
        maximum, cap, idleTicks: 60,
        rotation: {
            rocks: site, drop: false, bankWhenFull: true, returnAtLimit: true, knife: !!reset,
            make1: componentId(reset?.menu ?? 'skill_multi3:make1_a'), logId: reset?.id,
        },
    });
    console.log(`MINING_PACK ${JSON.stringify({ ore, maximum, made: result.made, ticks: result.ticks })}`);
    return true;
}

function createMiningSessionDriver(s: Session, stop: () => boolean): MiningDropDriver {
    return {
        state: () => s.sdk.getState(),
        tick: () => s.tick(),
        stop,
        mine: async l => (await s.sdk.sendInteractLoc(l.x, l.z, l.id, 1)).success,
        drop: async slot => (await s.sdk.sendDropItem(slot)).success,
        send: typeof s.direct === 'function'
            ? async acts => {
                  await Promise.all(acts.map(a => s.direct({ ...a, reason: 'SDK' })));
              }
            : undefined,
        wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
        step: () => waitTicks(s, 1),
        clearModal: async () => {
            await s.sdk.sendCloseModal();
        },
    };
}

export async function runDropMining(d: MiningDropDriver, p: MiningProfile, o: MiningDropJob) {
    if (
        ![o.maximum, o.cap, o.idleTicks].every(n => Number.isSafeInteger(n) && n > 0) ||
        o.maximum > 100000 ||
        o.cap > 100000 ||
        o.keep.some(n => !Number.isSafeInteger(n) || n < 0) ||
        new Set(o.keep).size !== o.keep.length
    ) {
        throw Error('invalid finite mining drop order');
    }
    const initial = d.state();
    if (!initial?.player) throw Error('mining drop state unknown');
    const pick = eligiblePickaxe(initial);
    if (!pick || (initial.inventory.some(i => i.id === pick.id) && !o.keep.includes(pick.id))) {
        throw Error('keep the owned inventory pickaxe');
    }
    const life = initial.player.lifeId;
    const level = initial.player.level;
    const hp = initial.skills.find(k => k.name === 'Hitpoints')?.level;
    const kit = JSON.stringify(initial.equipment);
    const start = d.tick();
    const before = miningStock(initial);
    const dropped: Record<number, number> = {};
    const outputs: Record<number, number> = {};
    let made = 0;
    let xp = 0;
    let sideGems = 0;
    let attempts = 0;
    let progress = start;
    const state = () => {
        const s = d.state();
        if (
            d.stop() ||
            !s?.player ||
            s.player.isDead ||
            s.player.lifeId !== life ||
            s.player.level !== level ||
            (s.skills.find(k => k.name === 'Hitpoints')?.level ?? 0) < (hp ?? 0) ||
            JSON.stringify(s.equipment) !== kit
        ) {
            throw Error('mining drop stopped or life/kit changed');
        }
        if (d.tick() - start >= o.cap) throw Error('mining drop cap');
        return s;
    };
    while (made < o.maximum) {
        let s = state();
        if (d.tick() - progress >= o.idleTicks) throw Error('mining drop no useful ore progress');
        if (s.inventory.length >= 27) {
            const keepLogSlot = protectedLogSlot(s.inventory, true);
            const discard = s.inventory
                .filter(i => !o.keep.includes(i.id) && (keepLogSlot === undefined || (i.id !== KNIFE && i.slot !== keepLogSlot)))
                .map(i => ({ id: i.id, slot: i.slot, count: i.count }));
            if (!discard.length) throw Error('mining drop pack contains only retained items');
            if (d.send) {
                for (let idx = 0; idx < discard.length; idx += USER_EVENT_CAP) {
                    s = state();
                    const chunk = discard.slice(idx, idx + USER_EVENT_CAP).map(row => {
                        const item = s.inventory.find(i => i.slot === row.slot && i.id === row.id && i.count === row.count);
                        const custom = item?.optionsWithIndex?.filter(v => v.opIndex === 5) ?? [];
                        if (!item || custom.length > 1 || custom.some(v => !/^drop$/i.test(v.text))) {
                            throw Error('fresh native Drop slot required; custom fifth action refused');
                        }
                        return row;
                    });
                    const b = miningStock(s);
                    const delta: Record<number, number> = {};
                    for (const row of chunk) delta[row.id] = (delta[row.id] ?? 0) - row.count;
                    await d.send(chunk.map(row => ({ type: 'dropItem', slot: row.slot })));
                    const exact = () => {
                        const a = miningStock(state());
                        return [...new Set([...Object.keys(a), ...Object.keys(b)].map(Number))].every(
                            id => (a[id] ?? 0) - (b[id] ?? 0) === (delta[id] ?? 0),
                        );
                    };
                    await d.wait(exact, Math.min(8, o.cap - (d.tick() - start)));
                    if (!exact()) throw Error('native drop outcome unconfirmed');
                    for (const row of chunk) dropped[row.id] = (dropped[row.id] ?? 0) + row.count;
                }
            } else {
                for (const row of discard) {
                    s = state();
                    const item = s.inventory.find(i => i.slot === row.slot && i.id === row.id && i.count === row.count);
                    const custom = item?.optionsWithIndex?.filter(v => v.opIndex === 5) ?? [];
                    if (!item || custom.length > 1 || custom.some(v => !/^drop$/i.test(v.text))) {
                        throw Error('fresh native Drop slot required; custom fifth action refused');
                    }
                    const b = miningStock(s);
                    let accepted = false;
                    try {
                        accepted = await d.drop(item.slot);
                    } catch {}
                    const exact = () => {
                        const a = miningStock(state());
                        return [...new Set([...Object.keys(a), ...Object.keys(b)].map(Number))].every(
                            id => (a[id] ?? 0) - (b[id] ?? 0) === (id === row.id ? -row.count : 0),
                        );
                    };
                    await d.wait(exact, Math.min(8, o.cap - (d.tick() - start)));
                    if (!exact()) throw Error('native drop outcome unconfirmed' + (accepted ? '' : ' after refused/lost reply'));
                    dropped[row.id] = (dropped[row.id] ?? 0) + row.count;
                }
            }
        }
        const remaining = o.cap - (d.tick() - start);
        if (remaining < 1) throw Error('mining drop cap');
        const result = await runAtSiteMining(
            { ...d, stop: () => d.stop() || d.tick() - start >= o.cap },
            p,
            { maximum: 1, cap: remaining, idleTicks: Math.min(o.idleTicks - (d.tick() - progress), remaining) },
        );
        made += result.made;
        xp += result.xp;
        sideGems += result.sideGems;
        attempts += result.attempts;
        for (const [id, n] of Object.entries(result.outputs)) outputs[Number(id)] = (outputs[Number(id)] ?? 0) + n;
        progress = d.tick();
    }
    const after = miningStock(state());
    for (const id of new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(outputs), ...Object.keys(dropped)].map(Number))) {
        if ((after[id] ?? 0) - (before[id] ?? 0) !== (outputs[id] ?? 0) - (dropped[id] ?? 0)) {
            throw Error('mining drop final asset audit');
        }
    }
    return { made, xp, sideGems, attempts, outputs, dropped, banked: 0, ticks: d.tick() - start };
}

const PROGRESSIVE_TIERS = [
    'tin_rock_table',
    'iron_rock_table',
    'coal_rock_table',
    'gold_rock_table',
    'mithril_rock_table',
    'adamantite_rock_table',
    'runite_rock_table',
] as const;

type ProgTile = { x: number; z: number; level: number };
export interface ProgressiveMiningJob {
    maximum: number;
    batch: number;
    cap: number;
    returnTicks: number;
    travelTicks: number;
    members: boolean;
    mode: 'bank' | 'drop';
    keep?: number[];
    routes: { profile: string; bank: ProgTile; site: ProgTile; tool: number }[];
}

export function progressiveMiningProfile(level: number) {
    if (!Number.isSafeInteger(level) || level < 1 || level > 99) throw Error('observed native Mining level required');
    const profiles = miningProfiles();
    return PROGRESSIVE_TIERS.map(n => profiles.find(p => p.name === n)!)
        .filter(p => p.level <= level)
        .sort((a, b) => b.level - a.level)[0]!;
}

export async function runProgressiveMining(
    s: Session,
    j: ProgressiveMiningJob,
    stop: () => boolean = () => false,
    deps?: { runBankJob?: GatherExternalDeps['runBankJob'] },
) {
    if (
        !['bank', 'drop'].includes(j.mode) ||
        ![j.maximum, j.batch, j.cap, j.returnTicks, j.travelTicks].every(n => Number.isSafeInteger(n) && n > 0) ||
        j.maximum > 100000 ||
        j.cap > 100000 ||
        j.travelTicks > j.cap ||
        j.cap <= j.returnTicks ||
        typeof j.members !== 'boolean' ||
        !j.routes.length ||
        new Set(j.routes.map(r => r.profile)).size !== j.routes.length
    ) {
        throw Error('invalid finite progressive mining plan');
    }
    for (const r of j.routes) {
        if (!PROGRESSIVE_TIERS.includes(r.profile as any) || !Number.isSafeInteger(r.tool) || r.tool < 0) {
            throw Error('invalid progressive native profile/tool');
        }
        validateBankRouteJob({
            family: 'mining',
            recipe: r.profile,
            target: 1,
            batch: 1,
            cap: j.cap,
            returnTicks: j.returnTicks,
            members: j.members,
            bank: r.bank,
            site: r.site,
        });
    }
    const first = s.sdk.getState()?.player;
    const hp = s.sdk.getSkill('Hitpoints')?.level;
    const start = s.tick();
    if (!first || !hp) throw Error('progressive mining life unknown');
    const life = first.lifeId;
    const respawns = first.respawnCount;
    const halt = () => {
        const p = s.sdk.getState()?.player;
        return (
            stop() ||
            isStopFilePresent(s.name) ||
            !p ||
            p.isDead ||
            p.lifeId !== life ||
            p.respawnCount !== respawns ||
            healthFell(s.sdk.getSkill('Hitpoints')?.level, hp) ||
            s.tick() - start >= j.cap
        );
    };
    const receipts: any[] = [];
    let made = 0;
    while (made < j.maximum) {
        if (halt()) throw Error('progressive mining stopped or life/HP/budget changed');
        const profile = progressiveMiningProfile(s.sdk.getSkill('Mining')?.level ?? 0);
        const route = j.routes.find(r => r.profile === profile.name);
        if (!route) throw Error('declare a native route for unlocked ' + profile.name);
        const travelRoom = j.cap - (s.tick() - start) - j.returnTicks;
        if (travelRoom < 1) throw Error('progressive mining return budget');
        const destination = j.mode === 'bank' ? route.bank : route.site;
        const travel = await walkPath(await sessionWalker(s), [{ ...destination, tol: j.mode === 'bank' ? 2 : 0 }], {
            maxTicks: Math.min(j.travelTicks, travelRoom),
            stop: halt,
        });
        if (!travel.ok || halt()) throw Error('progressive native route unavailable ' + travel.detail);
        const n = Math.min(j.batch, j.maximum - made);
        const cap = j.cap - (s.tick() - start);
        if (cap <= j.returnTicks) throw Error('progressive mining return budget');
        if (j.mode === 'bank') {
            if (!deps?.runBankJob) throw Error('progressive bank mining requires deps.runBankJob');
            const r = await deps.runBankJob(
                s,
                {
                    family: 'mining',
                    recipe: profile.name,
                    target: n,
                    batch: n,
                    cap,
                    returnTicks: j.returnTicks,
                    members: j.members,
                    bank: route.bank,
                    site: route.site,
                    tool: route.tool,
                },
                halt,
            );
            receipts.push({ profile: profile.name, ...r });
            if (!r.ok) throw Error('progressive bank mining ' + r.failure);
            made += r.completed;
        } else {
            const pNow = s.sdk.getState()?.player;
            const invNow = s.sdk.getInventory() ?? [];
            const eqNow = typeof s.sdk.getEquipment === 'function' ? (s.sdk.getEquipment() ?? []) : [];
            const miningLv = s.sdk.getSkill('Mining')?.baseLevel ?? s.sdk.getSkill('Mining')?.level ?? 1;
            const activePickId = bestMiningPickaxe([...invNow, ...eqNow.filter(e => e.slot === 3)], { mining: miningLv, attack: 1 }).current?.item.id;
            const runePickFast = activePickId === 1275 && oreLag(profile) === 0;
            const autoKnife = process.env.MINING_KNIFE !== '0' && process.env.MINING_ROTATE !== '0' && typeof s.direct === 'function' && hasKnifeAndLogs(invNow) && (!runePickFast || process.env.MINING_KNIFE === '1');
            const multiRocks = process.env.MINING_ROTATE !== '0' && pNow ? siteRocks(profile, { x: pNow.worldX, z: pNow.worldZ, level: pNow.level ?? 0 }, 8) : [];
            const canRotateDrop = typeof s.direct === 'function' && (autoKnife || runePickFast) && multiRocks.length >= 2;
            const r = canRotateDrop
                ? await runAtSiteMining(
                      createMiningSessionDriver(s, halt),
                      profile,
                      {
                          maximum: n,
                          cap: cap - j.returnTicks,
                          idleTicks: Math.min(300, cap - j.returnTicks),
                          rotation: {
                              knife: autoKnife,
                              drop: true,
                              make1: componentId('skill_multi3:make1_a'),
                              players: 1,
                              rocks: multiRocks,
                              keep: j.keep ?? [],
                              pick: 'roll',
                          },
                      },
                  )
                : await runDropMining(
                      createMiningSessionDriver(s, halt),
                      profile,
                      { maximum: n, cap: cap - j.returnTicks, idleTicks: Math.min(300, cap - j.returnTicks), keep: j.keep ?? [] },
                  );
            receipts.push({ profile: profile.name, ...r });
            made += r.made;
        }
    }
    return {
        ok: !halt() && made === j.maximum,
        made,
        mode: j.mode,
        receipts,
        ticks: s.tick() - start,
        selection: 'highest unlocked native donor tier; explicit native routes; reselect after each finite batch',
    };
}

// ---------------------------------------------------------------------------
// 3. Banked Ore, Clay, Coal, Gold & Heroes' Runite Mining (`mining:ore`)
// ---------------------------------------------------------------------------
export const ORE_PROFILES = ['mixed', 'clay', 'coal', 'gold', 'heroes-runite'] as const;
export type OreProfile = (typeof ORE_PROFILES)[number];

const ROCK_IDS = {
    copper: [2090, 2091],
    tin: [2094, 2095],
    iron: [2092, 2093],
    clay: [2108, 2109],
    coal: [2096, 2097, 4985, 4986],
    gold: [2098, 2099],
    runite: [2106, 2107],
};
export const ORE_AREAS = {
    mixed: { mine: { x: 3286, z: 3368, level: 0 }, bank: { x: 3253, z: 3420, level: 0 } },
    clay: { mine: { x: 3180, z: 3372, level: 0 }, bank: { x: 3185, z: 3436, level: 0 } },
    coal: { mine: { x: 3088, z: 3432, level: 0 }, bank: { x: 3094, z: 3491, level: 0 } },
    'coal-guild': { mine: { x: 3032, z: 9737, level: 0 }, bank: { x: 3013, z: 3355, level: 0 } },
    gold: { mine: { x: 2976, z: 3234, level: 0 }, bank: { x: 2946, z: 3368, level: 0 } },
    'gold-crafting': { mine: { x: 2940, z: 3278, level: 0 }, bank: { x: 2946, z: 3368, level: 0 } },
    'gold-alkharid': { mine: { x: 3294, z: 3288, level: 0 }, bank: { x: 3269, z: 3167, level: 0 } },
    'heroes-runite': { mine: { x: 2939, z: 9883, level: 0 }, bank: { x: 2946, z: 3368, level: 0 } },
} as const;

export function oreProductRegex(profile: string): RegExp {
    if (profile === 'clay') return /^clay$/i;
    if (profile === 'coal') return /^coal$/i;
    if (profile === 'gold') return /^gold ore$/i;
    if (profile === 'heroes-runite') return /^runite ore$/i;
    return /ore$/i;
}

export function oreProfileMinLevel(profile: OreProfile): number {
    if (profile === 'coal') return 30;
    if (profile === 'gold') return 40;
    if (profile === 'heroes-runite') return 85;
    return 1;
}

const ORE_PROFILE_TABLES: Record<OreProfile, readonly string[]> = {
    mixed: ['copper_rock_table', 'tin_rock_table', 'iron_rock_table'],
    clay: ['clay_rock_table'],
    coal: ['coal_rock_table'],
    gold: ['gold_rock_table'],
    'heroes-runite': ['runite_rock_table'],
};

/** The longest server respawn delay of a profile's rocks (mine.dbrow rock_respawnrate): a logged-out wait that long
 * finds every rock back when the depletion tick is unknown. */
export function oreProfileRespawnTicks(profile: OreProfile): number {
    const tables = ORE_PROFILE_TABLES[profile];
    return Math.max(...miningProfiles().filter(p => tables.includes(p.name)).map(p => p.respawn));
}

// A mining:ore rerun after a respawn wait logs in at the rocks with an empty pack (the worker banks held ore before it
// waits), so it costs the login and a short scan.
export const ORE_RERUN_COST_TICKS = 35;
// Ticks to wait for both rock tiles to load before the pair counts as seen.
export const HEROES_RUNITE_SCAN_TICKS = 5;

export function oreProfileItemId(profile: OreProfile): number | undefined {
    if (profile === 'clay') return 434;
    if (profile === 'coal') return 453;
    if (profile === 'gold') return 444;
    if (profile === 'heroes-runite') return 451;
    return undefined;
}

/** The names that ORE_SITE takes, by profile. */
const ORE_SITES: Partial<Record<OreProfile, readonly string[]>> = { coal: ['barbarian', 'mining-guild', 'falador'], gold: ['alkharid', 'al-kharid', 'rimmington', 'crafting-guild'] };

/** The mine and the bank of a profile. Throws on a site that the profile does not have. */
export function resolveOreArea(
    profile: OreProfile,
    opts: { miningLevel?: number; craftingLevel?: number; hasBrownApron?: boolean; siteOverride?: string } = {},
): { mine: { x: number; z: number; level: number }; bank: { x: number; z: number; level: number } } {
    const site = opts.siteOverride?.trim().toLowerCase();
    const sites = ORE_SITES[profile] ?? [];
    if (site && !sites.includes(site)) throw new Error(`ORE_SITE=${site} is no ${profile} site: ${sites.join(', ') || 'none'}`);
    if (profile === 'mixed') return ORE_AREAS.mixed;
    if (profile === 'clay') return ORE_AREAS.clay;
    if (profile === 'coal') {
        if (site === 'barbarian') return ORE_AREAS.coal;
        if (site === 'mining-guild' || site === 'falador' || (opts.miningLevel ?? 0) >= 60) return ORE_AREAS['coal-guild'];
        return ORE_AREAS.coal;
    }
    if (profile === 'gold') {
        if (site === 'alkharid' || site === 'al-kharid') return ORE_AREAS['gold-alkharid'];
        if (site === 'rimmington') return ORE_AREAS.gold;
        if (site === 'crafting-guild' || ((opts.craftingLevel ?? 0) >= 40 && opts.hasBrownApron)) return ORE_AREAS['gold-crafting'];
        return ORE_AREAS.gold;
    }
    return ORE_AREAS['heroes-runite'];
}

export function mixedOreCombatProblem(combat: unknown): string | null {
    return Number.isSafeInteger(combat) && (combat as number) >= 13
        ? null
        : 'no ore progress: mixed mine requires combat13 above the level6 rat aggression threshold';
}

export function selectRock(
    rocks: readonly NearbyLoc[],
    level: number,
    attempt: number,
    floor: number,
    profile = 'mixed',
    players: readonly { x: number; z: number; name?: string }[] = [],
): NearbyLoc | undefined {
    if (profile === 'clay') {
        return rocks
            .filter(
                l =>
                    l.level === floor &&
                    l.reachable !== false &&
                    ROCK_IDS.clay.includes(l.id) &&
                    l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
            )
            .sort((a, b) => a.distance - b.distance)[0];
    }
    if (profile === 'coal' || profile === 'gold') {
        const minLevel = profile === 'coal' ? 30 : 40;
        if (level < minLevel) return undefined;
        const ids = ROCK_IDS[profile];
        return rocks
            .filter(
                l =>
                    l.level === floor &&
                    l.reachable !== false &&
                    ids.includes(l.id) &&
                    l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
            )
            .map(rock => ({
                rock,
                pressure: players.filter(p => Math.max(Math.abs(p.x - rock.x), Math.abs(p.z - rock.z)) <= 1).length,
            }))
            .sort((a, b) => a.pressure - b.pressure || a.rock.distance - b.rock.distance)[0]?.rock;
    }
    if (profile === 'heroes-runite') {
        if (level < 85) return undefined;
        return selectAvailableRuniteRock(
            rocks,
            HEROES_RUNITE_ROCKS,
            players.map(p => ({ name: p.name ?? '', x: p.x, z: p.z })),
        );
    }
    const kinds = level >= 15 ? (['copper', 'tin', 'iron'] as const) : (['copper', 'tin'] as const);
    const candidates: { rock: NearbyLoc; pressure: number; priority: number }[] = [];
    for (let n = 0; n < kinds.length; n++) {
        const ids: readonly number[] = ROCK_IDS[kinds[(attempt + n) % kinds.length]!];
        for (const rock of rocks.filter(
            l => l.level === floor && l.reachable !== false && ids.includes(l.id) && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
        )) {
            candidates.push({
                rock,
                priority: n,
                pressure: players.filter(p => Math.max(Math.abs(p.x - rock.x), Math.abs(p.z - rock.z)) <= 1).length,
            });
        }
    }
    return candidates.sort((a, b) => a.pressure - b.pressure || a.priority - b.priority || a.rock.distance - b.rock.distance)[0]?.rock;
}

const mineRockWalkers = new WeakMap<object, Promise<PathDeps>>();

export async function mineRock(s: Session, rock: NearbyLoc, over: () => boolean, timeoutTicks = 60, product = /ore$/i) {
    const ores = () => countWhere(s.sdk.getInventory(), i => product.test(i.name));
    const before = ores();
    const xp0 = s.sdk.getSkillXp('mining') ?? 0;
    const start = s.tick();
    const cursor = Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
    const refusal = () =>
        s.sdk.getState()?.gameMessages.find(
            m =>
                (m.observationId ?? m.tick) > cursor &&
                /need a mining level|need a pickaxe|do not have a pickaxe|can't reach|cannot reach|no ore currently/i.test(m.text),
        )?.text;
    const active = () =>
        s.sdk
            .getState()
            ?.nearbyLocs.some(
                l =>
                    l.x === rock.x &&
                    l.z === rock.z &&
                    l.level === rock.level &&
                    l.id === rock.id &&
                    l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
            );
    const progress = () => ores() > before && (s.sdk.getSkillXp('mining') ?? 0) > xp0;
    if (over() || !active()) return { ore: 0, xp: 0, ticks: 0, reason: 'rock-gone' };
    const option = rock.optionsWithIndex.find(o => /^mine$/i.test(o.text))!;
    const windowOpen = () => !!(s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen);
    const invNow = () => s.sdk.getInventory() ?? [];
    const useKnifeReset =
        process.env.MINING_KNIFE !== '0'
        && typeof s.direct === 'function'
        && ![2106, 2107].includes(rock.id)
        && hasKnifeAndLogs(invNow());
    let sent: { success: boolean; reason?: string; message?: string } = { success: true };
    if (useKnifeReset) {
        let targetRock = rock;
        if (targetRock.distance > 2) {
            if (typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client)) {
                let wp = mineRockWalkers.get(s);
                if (!wp) {
                    wp = sessionWalker(s, { noFareFloat: true });
                    mineRockWalkers.set(s, wp);
                }
                await walkPath(await wp, [{ x: targetRock.x, z: targetRock.z, tol: 2 }], { stop: over });
            } else if (typeof s.bot?.walkTo === 'function') {
                await s.bot.walkTo(targetRock.x, targetRock.z, 2);
            }
            // Keep the chosen tile. The nearest rock after walking can be the one that just timed out.
            const refreshed = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === rock.id && l.level === rock.level
                && l.x === rock.x && l.z === rock.z && l.reachable !== false && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)));
            if (!refreshed) return { ore: 0, xp: 0, ticks: s.tick() - start, reason: 'rock-gone' };
            targetRock = refreshed;
        }
        const opt = targetRock.optionsWithIndex.find(o => /^mine$/i.test(o.text)) ?? option;
        const make1 = componentId('skill_multi3:make1_a');
        let nextCutTick = s.tick();
        const activeTarget = () =>
            s.sdk.getState()?.nearbyLocs.some(
                l => l.x === targetRock.x && l.z === targetRock.z && l.level === targetRock.level && l.id === targetRock.id && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
            );
        for (let closes = 0; !over() && !progress() && !refusal() && activeTarget() && s.tick() - start < timeoutTicks; closes++) {
            const cur = invNow();
            const knife = cur.find(i => i.id === KNIFE);
            const log = cur.find(i => i.id === NORMAL_LOGS);
            if (!knife || !log) break;
            const sentTick = s.tick();
            const batch: { type: string; [k: string]: unknown }[] = [];
            if (windowOpen()) {
                if (closes >= 3) break;
                batch.push({ type: 'closeModal', reason: 'SDK' });
            }
            if (sentTick >= nextCutTick) {
                batch.push(
                    { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' },
                    { type: 'clickComponent', componentId: make1, reason: 'SDK' },
                );
                nextCutTick = sentTick + 3;
            }
            batch.push({ type: 'interactLoc', x: targetRock.x, z: targetRock.z, locId: targetRock.id, optionIndex: opt.opIndex, reason: 'SDK' });
            const replies = await Promise.all(batch.map(a => s.direct!(a as any)));
            const reply = replies.at(-1) as { success?: boolean; reason?: string; message?: string } | undefined;
            if (reply && reply.success === false) {
                sent = { success: false, reason: reply.reason, message: reply.message };
                break;
            }
            const waitLeft = Math.min(3, Math.max(1, timeoutTicks - (s.tick() - start)));
            await waitUntil(
                s,
                () => over() || progress() || !!refusal() || !activeTarget() || (s.tick() > sentTick && windowOpen()),
                { timeoutTicks: waitLeft },
            );
        }
    } else {
        if (windowOpen() && typeof s.direct === 'function') {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        sent = await s.sdk.sendInteractLoc(rock.x, rock.z, rock.id, option.opIndex);
        // Eating clears the pending rock interaction (OpHeldHandler). Resume once per new meal within the same deadline.
        let mealCursor = cursor;
        const ate = () => s.sdk.getState()?.gameMessages.some(m => (m.observationId ?? m.tick) > mealCursor && /^You eat /i.test(m.text));
        for (let closes = 0; sent.success;) {
            const sentTick = s.tick();
            await waitUntil(s, () => over() || progress() || !!refusal() || !active() || (s.tick() > sentTick && (windowOpen() || !!ate())), {
                timeoutTicks: Math.max(1, timeoutTicks - (s.tick() - start)),
            });
            if (over() || progress() || refusal() || !active() || s.tick() - start >= timeoutTicks) break;
            if (windowOpen()) {
                if (closes++ >= 3) break;
                if (typeof s.direct === 'function') await s.direct({ type: 'closeModal', reason: 'SDK' });
            } else if (!ate()) break;
            mealCursor = Math.max(mealCursor, ...(s.sdk.getState()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
            if (over() || !active()) break;
            sent = await s.sdk.sendInteractLoc(rock.x, rock.z, rock.id, option.opIndex);
        }
    }
    if (sent.success && !progress() && !over() && !active()) await waitTicks(s, 1);
    const ore = ores() - before;
    const xp = (s.sdk.getSkillXp('mining') ?? 0) - xp0;
    return {
        ore,
        xp,
        ticks: s.tick() - start,
        reason: progress()
            ? 'mined'
            : !sent.success
              ? `rejected:${sent.reason ?? sent.message}`
              : refusal() ?? (!active() ? 'rock-gone' : over() ? 'stopped' : 'timeout'),
    };
}

/**
 * Mines until the pack holds `want` of `item`, from the nearest open rock of `rocks`. It stays at a rock until the rock
 * gives the item or runs out: a hard rock fails most swings (coal 39% at Mining 99), and a bronze pickaxe swings every
 * 7 ticks, so a rock left early gives a walk and about one swing. A knife and normal logs in the pack swing every 3
 * ticks (mineRock). False when `stop` is true first.
 */
export async function mineItem(s: Session, o: {
    rocks: readonly number[]; item: number; product: RegExp; want: number; stop: () => boolean;
    within?: { x0: number; x1: number; z0: number; z1: number }; guard?: () => Promise<unknown>;
}): Promise<boolean> {
    const have = () => countById(s.sdk.getInventory(), o.item);
    const refused = new Set<string>();
    while (have() < o.want && !o.stop()) {
        await o.guard?.();
        const b = o.within;
        const rock = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => o.rocks.includes(l.id) && l.reachable !== false && !refused.has(`${l.x},${l.z}`)
                && (!b || (l.x >= b.x0 && l.x <= b.x1 && l.z >= b.z0 && l.z <= b.z1))
                && l.optionsWithIndex.some(x => /^mine$/i.test(x.text)))
            .sort((x, y) => x.distance - y.distance)[0];
        if (!rock) {
            refused.clear();
            await waitTicks(s, 1);
            continue;
        }
        const r = await mineRock(s, rock, o.stop, 60, o.product);
        if (r.ore <= 0 && !/^(rock-gone|stopped)$/.test(r.reason)) {
            if (r.reason === 'timeout') console.log('MINE_STALL ' + JSON.stringify({ x: rock.x, z: rock.z, ticks: r.ticks, item: o.item, have: have() }));
            refused.add(`${rock.x},${rock.z}`);
            await waitTicks(s, 1);
        }
    }
    return have() >= o.want;
}

export function oreStalled(ticksWaited: number, limit: number): boolean {
    return ticksWaited >= limit;
}

export function selectActiveOrePickaxe(s: Session, extra: readonly { id: number; count: number }[] = []) {
    const mining = s.sdk.getSkill('Mining')?.level ?? 1;
    const attack = s.sdk.getSkill('Attack')?.baseLevel ?? s.sdk.getSkill('Attack')?.level ?? 1;
    const eq = (s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? []).filter(e => e.slot === 3);
    return bestMiningPickaxe([...s.sdk.getInventory(), ...eq, ...extra], { mining, attack });
}

const oreShopGates = new WeakMap<object, ShopRetryGate>();

/**
 * The essence worker's pickaxe buy, from the pack or from the bank: the exact shop price, no buffer. The plan row
 * rune-pickaxe funds 32,000 coins (plan-row-live.ts coinFarmStep, the rune price); a 1.25 buffer would buy mithril
 * with 32,000-39,999 coins, and onlyWhenStarterOrMissing then refuses every later upgrade.
 */
export function planEssenceShopPickaxe(
    stock: Parameters<typeof planToolShopUpgrade>[1],
    coins: number,
    levels: Parameters<typeof planToolShopUpgrade>[3],
) {
    return planToolShopUpgrade('mining-pickaxe', stock, coins, levels, { allowedShops: ['pickaxeshop'], onlyWhenStarterOrMissing: true, priceBufferRatio: 1 });
}

export async function reconcileOrePickaxeAtBank(
    s: Session,
    options: {
        bankSpot: { x: number; z: number; level?: number };
        stop: () => boolean;
        allowShop?: boolean;
        refusedWields?: Set<number>;
        walkTo?: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
        shopGate?: ShopRetryGate;
        deps?: GatherExternalDeps;
    },
): Promise<{ activeId: number | null; worn: boolean; bought?: number }> {
    const openBank = async () => {
        if (!s.sdk.getState()?.bank?.isOpen) await ensureBankOpen(s as any, { targetBank: options.bankSpot, boundsRadius: 4, stop: options.stop });
    };
    const hooks = sessionToolHooks(s, {
        openBank,
        walkTo:
            options.walkTo ??
            (async spot =>
                (
                    await defaultWalkTargetPersist(
                        s,
                        { x: spot.x, z: spot.z, level: spot.level ?? 0 },
                        4,
                        options.deps,
                        t => defaultApproach(s, t, options.stop, options.deps),
                    )
                ).ok),
        waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
        stop: options.stop,
    });
    await openBank();
    if (!(await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 })) || options.stop()) {
        return { activeId: selectActiveOrePickaxe(s).current?.item.id ?? null, worn: false };
    }

    const wornItems = () => s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
    const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const levels = {
        mining: s.sdk.getSkill('Mining')?.level ?? 1,
        attack: s.sdk.getSkill('Attack')?.baseLevel ?? s.sdk.getSkill('Attack')?.level ?? 1,
    };
    let bought: number | undefined;
    const miningTier = tierBoundaryOf(levels.mining, [1, 6, 21, 31, 41]);
    const shopGate = sessionShopGate(oreShopGates, s, options.shopGate);

    if (options.allowShop !== false && shouldAttemptShopUpgrade(shopGate, miningTier, s.tick?.() ?? 0)) {
        const stock = [...s.sdk.getInventory(), ...wornItems().filter(e => e.slot === 3), ...bankItems];
        const totalCoins = countById(stock, 995);
        const shopPlan = planToolShopUpgrade('mining-pickaxe', stock, totalCoins, levels, {
            allowedShops: ['pickaxeshop'],
            onlyWhenStarterOrMissing: false,
        });
        if (
            shopPlan
            && !options.stop()
            && shouldAttemptShopUpgrade(shopGate, miningTier, s.tick?.() ?? 0, undefined, {
                account: s.name,
                shop: 'pickaxeshop',
                itemId: shopPlan.target.id,
                ticksSaved: 250,
                detourTicks: 150,
            })
        ) {
            const res = await executeShopToolPurchase(hooks, {
                targetId: shopPlan.target.id,
                shop: 'pickaxeshop',
                maxBudget: shopPlan.coinBudgetNeeded,
                returnBankSpot: options.bankSpot,
            });
            recordShopAttempt(shopGate, miningTier, s.tick?.() ?? 0, res.bought);
            if (res.bought) {
                bought = res.id;
                console.log(`ORE_SHOP_PICKAXE ${JSON.stringify(res)}`);
                await openBank();
                await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 });
                const spareCoins = s.sdk.getInventory().find(i => i.id === 995);
                if (spareCoins && !options.stop()) await depositObserved(s, spareCoins);
            }
        }
    }

    const latestBank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const rec = bestMiningPickaxe([...s.sdk.getInventory(), ...wornItems().filter(e => e.slot === 3), ...latestBank], levels);
    if (!rec.current) return { activeId: null, worn: false, bought };

    const res = await reconcileBankTool(hooks, {
        targetId: rec.current.item.id,
        canWield: rec.current.canWield,
        toolGroupIds: MINING_PICKAXES_DESC,
        refusedWields: options.refusedWields,
    });
    return { activeId: res.activeId, worn: res.worn, bought };
}

export function oreDamageEvidence(st: any, before: number, after: number, tick: number) {
    if (before <= 0 || after <= 0 || after >= before) return;
    const p = st?.player;
    return {
        tick,
        hpBefore: before,
        hpAfter: after,
        pos: p ? [p.worldX, p.worldZ, p.level] : null,
        attacker: 'unknown',
        eventAttribution: 'SDK source indices are facing-entity heuristics, not attacker proof',
        combat: p?.combat ?? null,
        npcs: (st?.nearbyNpcs ?? [])
            .filter((n: any) => n.distance <= 12)
            .slice(0, 16)
            .map((n: any) => ({
                id: n.id,
                index: n.index,
                name: n.name,
                x: n.tileX ?? n.x,
                z: n.tileZ ?? n.z,
                distance: n.distance,
                targetIndex: n.targetIndex,
                inCombat: n.inCombat,
            })),
        players: (st?.nearbyPlayers ?? [])
            .filter((n: any) => n.distance <= 12)
            .slice(0, 16)
            .map((n: any) => ({
                index: n.index,
                name: n.name,
                x: n.x,
                z: n.z,
                distance: n.distance,
                targetType: n.combatTargetType ?? null,
                targetIndex: n.combatTargetIndex ?? null,
                inCombat: n.inCombat ?? null,
            })),
        events: (st?.combatEvents ?? [])
            .filter((e: any) => isOwnDamage(e) && e.tick >= tick - 2)
            .map((e: any) => ({
                tick: e.tick,
                observationId: e.observationId,
                damage: e.damage,
                sourceType: e.sourceType,
                sourceIndex: e.sourceIndex,
            })),
    };
}

/** The Hitpoints that HURT_START=1 asks for: a third, because Zooknock's tunnel can leave an account below half. */
const hurtEnough = (hp: number, maxHp: number) => hp * 3 >= maxHp;

/** Reports the first damage. With `poisonOk` (HURT_START=1) a poison hit is none while hurtEnough holds: no walk ends it. */
export function watchOreDamage(s: Session, onDamage: (e: NonNullable<ReturnType<typeof oreDamageEvidence>>) => void, poisonOk = false) {
    const splats = poisonOk ? splatReader() : undefined;
    let previous = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    let seen = false;
    return s.onTick(() => {
        const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
        const e = oreDamageEvidence(s.sdk.getState(), previous, hp, s.tick());
        if (hp > 0) previous = hp;
        const poison = splats?.fresh(s.client)?.poisonOnly && hurtEnough(hp, s.sdk.getSkill('Hitpoints')?.baseLevel ?? hp);
        if (e && poison) {
            console.log(`ORE_POISON ${e.hpBefore}->${e.hpAfter} at tick ${e.tick}`);
            return;
        }
        if (e && !seen) {
            seen = true;
            onDamage(e);
        }
    });
}

export async function retreatOre(
    s: Session,
    bank: { x: number; z: number },
    product: RegExp,
    aborted: () => boolean,
    walk?: (stop: () => boolean) => Promise<boolean>,
) {
    const start = s.tick();
    const expired = () => aborted() || s.tick() - start >= 200;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const inv = () => s.sdk.getInventory();
    const first = s.sdk.getState()?.player;
    const dead = () => {
        const p = s.sdk.getState()?.player;
        return (
            hp() <= 0 ||
            (!!p &&
                (p.isDead ||
                    (p.respawnCount ?? 0) > (first?.respawnCount ?? 0) ||
                    (first?.lifeId !== undefined && p.lifeId !== first.lifeId)))
        );
    };
    const failure = (why: string) => new Error(`${dead() ? 'died=true ' : ''}no ore progress: ${why}`);
    const count = (id: number) => countById(inv(), id);
    const foods: { id: number; count: number; hpBefore: number; hpAfter: number }[] = [];
    if (expired() || dead()) throw failure('safety cleanup unavailable after death/session end');
    if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    for (let attempt = 0; attempt < 2 && !expired() && hp() < (s.sdk.getSkill('Hitpoints')?.baseLevel ?? hp()); attempt++) {
        const food = inv().find(i => [315, 2309, 333, 329].includes(i.id) && i.optionsWithIndex?.some(o => /^eat$/i.test(o.text)));
        if (!food) break;
        const before = count(food.id);
        const hpBefore = hp();
        const option = food.optionsWithIndex.find(o => /^eat$/i.test(o.text))!;
        await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: option.opIndex, reason: 'SDK' });
        await waitUntil(s, () => count(food.id) < before || expired(), { timeoutTicks: 3 });
        const used = before - count(food.id);
        if (used > 0) {
            foods.push({ id: food.id, count: used, hpBefore, hpAfter: hp() });
            break;
        }
    }
    if (expired() || dead()) throw failure('safety cleanup ended before retreat');
    const arrived = walk ? await walk(expired) : (await walkPath(await sessionWalker(s), [{ ...bank, tol: 2 }], { maxTicks: 180, stop: expired })).ok;
    if (!arrived || expired() || dead()) throw failure('bounded safety retreat failed');
    if (!(await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, stop: () => expired() || dead() })).ok) throw failure('safety bank unavailable');
    try {
        await waitTicks(s, 1);
        const held = () => countWhere(inv(), i => product.test(i.name));
        const banked = () => countWhere(s.sdk.getState()?.bank?.items, i => product.test(i.name));
        const before = held();
        const stock = banked();
        if (expired() || dead()) throw failure('safety bank deadline');
        await depositAllFast(s, [product]);
        await waitTicks(s, 1);
        if (held() !== 0 || banked() - stock !== before || dead()) throw failure('safety deposit not conserved');
        const p = s.sdk.getState()?.player;
        return { ok: true, banked: before, held: held(), foods, hp: hp(), ticks: s.tick() - start, pos: p ? [p.worldX, p.worldZ, p.level] : null };
    } finally {
        await s.bot.closeBank();
    }
}

/** Whether a hurt account banks its load and stops before the first rock. With `allowed` (HURT_START=1) hurtEnough and no ore in the pack let it start. */
export function hurtStartStops(o: { hp: number; maxHp: number; ore: number; allowed: boolean }): boolean {
    return o.hp < o.maxHp && !(o.allowed && o.ore === 0 && hurtEnough(o.hp, o.maxHp));
}

async function runOreGathererSession(
    s: Session,
    cfg: NormalizedGatherConfig,
    stopState: () => string,
): Promise<GatherOutcome> {
    const rawProfile = (cfg.spot ?? resolveSetting(cfg, 'ORE_PROFILE') ?? 'mixed').trim().toLowerCase();
    if (!(ORE_PROFILES as readonly string[]).includes(rawProfile)) throw new Error('invalid ORE_PROFILE');
    const PROFILE = rawProfile as OreProfile;
    const ORE = oreProductRegex(PROFILE);
    const isExtendedProfile = PROFILE !== 'mixed' && PROFILE !== 'clay';
    const CAP = cfg.target?.capTicks ?? Number(cfg.args[0] ?? resolveSetting(cfg, 'CAP') ?? 15000);
    const rawTarget = cfg.target?.count ?? (resolveSetting(cfg, 'MAX_ORE') ?? resolveSetting(cfg, 'TARGET_COUNT') ?? resolveSetting(cfg, 'BATCH_UNITS'));
    const TARGET_ORE = rawTarget !== undefined && rawTarget !== '' ? Number(rawTarget) : Infinity;
    if (TARGET_ORE !== Infinity && (!Number.isSafeInteger(TARGET_ORE) || TARGET_ORE < 1)) throw new Error('invalid MAX_ORE');
    const rawBankAt = Number(cfg.args[1] ?? resolveSetting(cfg, 'BANK_AT') ?? 27);
    const BANK_AT = Math.max(1, Math.min(27, rawBankAt, Number.isFinite(TARGET_ORE) ? TARGET_ORE : 27));
    const defaultNoOreTicks = PROFILE === 'heroes-runite' ? 300 : 120;
    const NO_ORE_TICKS = Number(resolveSetting(cfg, 'NO_ORE_TICKS') ?? defaultNoOreTicks);
    if (!Number.isSafeInteger(NO_ORE_TICKS) || NO_ORE_TICKS < 1) throw new Error('invalid NO_ORE_TICKS');

    let damage: ReturnType<typeof oreDamageEvidence>;
    const offDamage = watchOreDamage(s, e => {
        damage = e;
        console.log('ORE_DAMAGE ' + JSON.stringify(e));
    }, resolveSetting(cfg, 'HURT_START') === '1');
    let safetyStarted = false;
    let cleanup: ((reason: string) => Promise<GatherOutcome>) | undefined;
    let off = () => {};
    try {
        if (cfg.deps?.leaveRuneStarter) {
            await cfg.deps.leaveRuneStarter(s, () => !!stopState() || !!damage);
        }
        await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Mining')?.level ?? 0) > 0, { timeoutTicks: 3 });
        const pos = () => s.sdk.getState()?.player;
        const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
        const miningLevel = s.sdk.getSkill('Mining')?.level ?? 1;
        const minLevel = oreProfileMinLevel(PROFILE);
        if (miningLevel < minLevel) {
            throw Error(`no ore progress: ${PROFILE} requires Mining ${minLevel}, observed ${miningLevel}`);
        }
        const craftingLevel = s.sdk.getSkill('Crafting')?.level ?? 1;
        const wornEq = s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
        const hasBrownApron = wornEq.some(e => e.id === 1757) || s.sdk.getInventory().some(i => i.id === 1757);
        const { mine: MINE_SPOT, bank: BANK_SPOT } = resolveOreArea(PROFILE, {
            miningLevel,
            craftingLevel,
            hasBrownApron,
            siteOverride: resolveSetting(cfg, 'ORE_SITE'),
        });
        const oreCount = () => countItems(s, ORE);
        const freeSpace = () => 28 - s.sdk.getInventory().length;
        const t0 = s.tick();
        const used = () => s.tick() - t0;
        let ended = false;
        let died = false;
        const life = pos()?.lifeId;
        const respawns = pos()?.respawnCount ?? 0;
        void s.ended.then(() => {
            ended = true;
        });
        const over = () => used() >= CAP || ended || died || !!damage || !!stopState();
        const hp0 = hp();
        let hpMin = hp0;
        off = s.onTick(() => {
            if (hp0 > 0) hpMin = Math.min(hpMin, hp());
            const p = pos();
            if (p?.isDead || (p?.respawnCount ?? 0) > respawns || (life !== undefined && (p?.lifeId ?? life) !== life)) died = true;
        });

        let oreWaitTicks = 0;
        let stopReason = 'cap';
        const initialOre = oreCount();
        const xp0 = s.sdk.getSkillXp('mining') ?? 0;
        let mined = 0;
        let banked = 0;
        let bankTrips = 0;
        let walkTicks = 0;
        let tries = 0;
        let lastDepletedRunite: { x: number; z: number } | undefined;
        const runiteWatch = respawnWatch();
        let respawnLeft: number | undefined;
        const counters = () => `mined=${mined} banked=${banked} held=${oreCount()} bankTrips=${bankTrips} walkTicks=${walkTicks} hpMin=${hpMin}`;
        const walk = async (x: number, z: number, tol = 2): Promise<boolean> => {
            const a = s.tick();
            for (let i = 0; i < 3 && !over(); i++) {
                const p = pos();
                if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
                const r = await walkPath(await sessionWalker(s), [{ x, z, tol }], { stop: over });
                if (!r.ok) {
                    console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                    await waitTicks(s, 1);
                }
            }
            walkTicks += s.tick() - a;
            const p = pos();
            return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
        };
        const refusedPickWields = new Set<number>();
        let toolLevels = readSkillLevels(s.sdk);
        const travel = async (destination: 'bank' | 'mine', stopFn: () => boolean = over) => {
            const p = destination === 'bank' ? BANK_SPOT : MINE_SPOT;
            const tol = destination === 'bank' ? 2 : 3;
            const cur = pos();
            if (cur && cur.level === p.level && Math.max(Math.abs(cur.worldX - p.x), Math.abs(cur.worldZ - p.z)) <= tol) {
                return true;
            }
            if (!isExtendedProfile) {
                return walk(p.x, p.z, tol);
            }
            const a = s.tick();
            if (cfg.deps?.walkTargetPersist) {
                const res = await cfg.deps.walkTargetPersist(s, p);
                walkTicks += s.tick() - a;
                return res.ok;
            }
            const samePlaneNear = !!cur && cur.level === p.level && Math.max(Math.abs(cur.worldX - p.x), Math.abs(cur.worldZ - p.z)) <= 24;
            if (samePlaneNear) {
                const res = await walkPath(await sessionWalker(s), [{ x: p.x, z: p.z, tol }], { stop: stopFn });
                walkTicks += s.tick() - a;
                const after = pos();
                return res.ok || (!!after && after.level === p.level && Math.max(Math.abs(after.worldX - p.x), Math.abs(after.worldZ - p.z)) <= tol);
            }
            const world = await getWorld();
            const res = await goTo(s, world, p, accountOf(s));
            walkTicks += s.tick() - a;
            if (res.ok) return true;
            const after = pos();
            return !!after && after.level === p.level && Math.max(Math.abs(after.worldX - p.x), Math.abs(after.worldZ - p.z)) <= Math.max(tol, 4);
        };
        const bank = async (forceToolCheck = false) => {
            const n = oreCount();
            const hasGem = isExtendedProfile && s.sdk.getInventory().some(i => incidentalMiningGems.includes(i.id));
            if (n === 0 && !hasGem && !forceToolCheck) return;
            if (!(await travel('bank'))) return;
            if (damage || stopState() || ended || died) return;
            const b = await ensureBankOpen(s as any, { targetBank: BANK_SPOT, boundsRadius: 4, stop: over });
            if (!b.ok) {
                console.log(`WARN openBank failed: ${b.message}`);
                await waitTicks(s, 1);
                return;
            }
            if (n > 0 || hasGem) {
                const depositIds = [
                    ...new Set(
                        s.sdk
                            .getInventory()
                            .filter(i => ORE.test(i.name) || (isExtendedProfile && incidentalMiningGems.includes(i.id)))
                            .map(i => i.id),
                    ),
                ];
                if (depositIds.length > 0 && hasFastBankDirect(s)) {
                    await depositBatchFast(
                        s as any,
                        depositIds.map(id => ({ id, amount: -1 })),
                        fastBankWaitUntil(s as any),
                        { timeoutTicks: 8 },
                    );
                }
                await depositAllFast(s, depositIds);
                if (oreCount() > 0) await waitUntil(s, () => over() || oreCount() === 0, { timeoutTicks: 2 });
                const after = oreCount();
                banked += Math.max(0, n - after);
                bankTrips++;
                if (!over()) await bankCargo(s, [ORE], 0, { stopped: over });
            }
            if (!over()) {
                await reconcileOrePickaxeAtBank(s, {
                    bankSpot: BANK_SPOT,
                    stop: over,
                    refusedWields: refusedPickWields,
                    deps: cfg.deps,
                });
            }
            await s.bot.closeInterface();
            console.log(`MILESTONE bank t=${used()} banked=${banked} totalMined=${mined}`);
        };
        const safetyExit = async (reason: string): Promise<GatherOutcome> => {
            safetyStarted = true;
            offDamage();
            if (died || stopState() === 'died') {
                off();
                const line = `died=true ${counters()} stop=safety`;
                return { ok: false, kind: 'died', detail: line, delta: { elapsedTicks: used() }, recoverable: true, resultLine: line };
            }
            const recovered = await retreatOre(
                s,
                BANK_SPOT,
                ORE,
                () => ended || died,
                isExtendedProfile ? stopFn => travel('bank', stopFn) : undefined,
            );
            banked += recovered.banked;
            console.log('ORE_RECOVERY ' + JSON.stringify({ ...recovered, reason, damage: damage ?? null, initialOre, mined, hpMin }));
            off();
            const line = `no ore progress: ${reason}; mining blocked after safety cleanup ${counters()} recovered=${recovered.banked} stop=safety`;
            return { ok: false, kind: 'failed', detail: line, delta: { elapsedTicks: used() }, recoverable: true, resultLine: line };
        };
        cleanup = safetyExit;

        console.log(`START ore gatherer ${s.name} at=${pos()?.worldX},${pos()?.worldZ} profile=${PROFILE}`);
        const pickLine = () => {
            const worn = (s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? []).find(
                e => e.slot === 3 && (MINING_PICKAXES_DESC as readonly number[]).includes(e.id),
            );
            return `pick=${worn?.id ?? selectActiveOrePickaxe(s).current?.item.id ?? 0} pickWorn=${!!worn}`;
        };
        const maxTrips = cfg.target?.trips ?? Number(resolveSetting(cfg, 'MAX_TRIPS') ?? Infinity);
        const hurt = hurtStartStops({ hp: hp(), maxHp: s.sdk.getSkill('Hitpoints')?.baseLevel ?? hp(), ore: initialOre, allowed: resolveSetting(cfg, 'HURT_START') === '1' });
        if (damage || stopState() || hurt || maxTrips === 0) {
            return safetyExit(damage ? 'damage' : stopState() || 'owned-load recovery');
        }
        if (PROFILE === 'mixed') {
            const problem = mixedOreCombatProblem(pos()?.combatLevel);
            if (problem) throw Error(problem);
        }
        if (!isExtendedProfile && (pos()?.worldZ ?? 0) < 3330 && !selectActiveOrePickaxe(s).current) {
            await walk(3222, 3218, 3);
            for (let i = 0; i < 8 && countItems(s, /^coins$/i) < 2; i++) {
                if (hp() < 5) throw new Error('low HP during pickaxe bootstrap');
                await s.bot.pickpocketNpc(/^man$/i);
            }
            await walk(3231, 3203, 2);
            const shop = await s.bot.openShop(/^bob$/i);
            if (!shop.success) throw new Error(`Bob bootstrap: ${shop.message}`);
            const buy = await s.bot.buyFromShop(/^bronze pickaxe$/i, 1);
            await s.bot.closeShop();
            if (!buy.success) throw new Error(`bronze pickaxe bootstrap: ${buy.message}`);
            console.log(`MILESTONE pickaxe bootstrap t=${used()} hp=${hp()}`);
        }
        if (!isExtendedProfile && (pos()?.worldZ ?? 0) < 3330) {
            for (const [x, z] of [
                [3242, 3248],
                [3255, 3295],
                [3255, 3330],
                [3285, 3348],
            ]) {
                if (!(await walk(x!, z!, 3))) throw new Error(`cannot reach safe mine approach ${x},${z}`);
            }
        }
        const knifeCapable = PROFILE !== 'heroes-runite' && resolveSetting(cfg, 'MINING_KNIFE') !== '0';
        const initialPick = selectActiveOrePickaxe(s).current;
        const atMineNow = !!pos() && pos()!.level === MINE_SPOT.level && Math.max(Math.abs(pos()!.worldX - MINE_SPOT.x), Math.abs(pos()!.worldZ - MINE_SPOT.z)) <= 15;
        const keepPackRe = PROFILE === 'gold'
            ? /pickaxe$|^(shrimps|bread|trout|salmon|shark|lobster|brown apron)$/i
            : /pickaxe$|^(shrimps|bread|trout|salmon|shark|lobster)$/i;
        const keepForRun = (item: { id: number; name: string }, logKept: { v: boolean }) => {
            if (keepPackRe.test(item.name)) return true;
            if (knifeCapable && item.id === KNIFE) return true;
            if (knifeCapable && item.id === NORMAL_LOGS && !logKept.v) {
                logKept.v = true;
                return true;
            }
            return false;
        };
        const hasUnexpectedItems = (() => {
            const seenLog = { v: false };
            return s.sdk.getInventory().some(i => !keepForRun(i, seenLog));
        })();
        if (
            hasUnexpectedItems ||
            !initialPick ||
            !atMineNow ||
            (initialPick.item.id === 1265 && (s.sdk.getSkill('Mining')?.level ?? 1) >= 6)
        ) {
            if (!(await travel('bank'))) throw Error('no ore progress: cannot reach bank route');
            const opened = await ensureBankOpen(s as any, { targetBank: BANK_SPOT, boundsRadius: 4, stop: over });
            if (!opened.ok) throw new Error(`initial bank: ${opened.message}`);
            const seenLog = { v: false };
            const depositSlots = s.sdk.getInventory().filter(i => !keepForRun(i, seenLog));
            const oreBeforeInitialBank = oreCount();
            await depositAllFast(s, depositSlots.filter(i => i.id !== NORMAL_LOGS).map(i => i.id));
            const extraLogs = depositSlots.filter(i => i.id === NORMAL_LOGS).length;
            if (extraLogs > 0) await depositFast(s, NORMAL_LOGS, extraLogs);
            banked += Math.max(0, oreBeforeInitialBank - oreCount());
            const pickRes = await reconcileOrePickaxeAtBank(s, {
                bankSpot: BANK_SPOT,
                stop: over,
                refusedWields: refusedPickWields,
                deps: cfg.deps,
            });
            const setup: { id: number; amount: number }[] = [];
            if (!pickRes.activeId) setup.push({ id: 995, amount: 25 });
            if (knifeCapable) {
                const bankItems = s.sdk.getState()?.bank?.items ?? [];
                const knifeHeld = s.sdk.getInventory().some(i => i.id === KNIFE);
                const knifeBanked = !knifeHeld && bankItems.some(i => i.id === KNIFE && i.count > 0);
                if (knifeBanked) setup.push({ id: KNIFE, amount: 1 });
                if ((knifeHeld || knifeBanked) && !s.sdk.getInventory().some(i => i.id === NORMAL_LOGS) && bankItems.some(i => i.id === NORMAL_LOGS && i.count > 0)) {
                    setup.push({ id: NORMAL_LOGS, amount: 1 });
                }
            }
            if (setup.length) await withdrawManyFast(s, setup);
            await s.bot.closeBank();
        }
        if (!selectActiveOrePickaxe(s).current) {
            console.log('MILESTONE recover pickaxe from Bob');
            const world = await getWorld();
            const there = await goTo(s, world, { x: 3231, z: 3203, level: 0 }, accountOf(s));
            if (!there.ok) throw new Error(`Bob route: ${there.detail}`);
            const shop = await s.bot.openShop(/^bob$/i);
            if (!shop.success) throw new Error(`Bob shop: ${shop.message}`);
            const buy = await s.bot.buyFromShop(/^bronze pickaxe$/i, 1);
            await s.bot.closeShop();
            if (!buy.success) throw new Error(`bronze pickaxe: ${buy.message}`);
            const back = await goTo(s, world, { x: BANK_SPOT.x, z: BANK_SPOT.z, level: 0 }, accountOf(s));
            if (!back.ok) throw new Error(`return from Bob: ${back.detail}`);
        }
        if (damage || stopState()) return safetyExit(damage ? 'damage' : stopState());
        const ownNames = new Set([s.name.toLowerCase()]);
        while (!over() && bankTrips < maxTrips) {
            if (Number.isFinite(TARGET_ORE) && banked + oreCount() >= TARGET_ORE) {
                stopReason = 'target';
                break;
            }
            if (oreStalled(oreWaitTicks, NO_ORE_TICKS)) {
                stopReason = 'no-progress';
                break;
            }
            const tripGoal = Number.isFinite(TARGET_ORE) ? Math.min(BANK_AT, Math.max(1, TARGET_ORE - banked)) : BANK_AT;
            if (oreCount() >= tripGoal || (oreCount() > 0 && freeSpace() === 0)) {
                await bank();
                continue;
            }
            const p = pos();
            if (!p) {
                await waitTicks(s, 1);
                continue;
            }
            if (hp() < 7) {
                const food = s.sdk.getInventory().find(i => /^(shrimps|bread|trout|salmon|lobster|shark)$/i.test(i.name));
                if (food) await s.bot.eatFood(food.name);
                else if (hp() < 4) throw new Error('low HP: no food');
            }
            if (p.level !== MINE_SPOT.level || Math.max(Math.abs(p.worldX - MINE_SPOT.x), Math.abs(p.worldZ - MINE_SPOT.z)) > 15) {
                if (!(await travel('mine'))) throw Error('no ore progress: cannot reach mine route');
                continue;
            }
            const attempt = tries++;
            const frame = s.sdk.getState();
            const peers = frame?.nearbyPlayers ?? [];
            let rock: NearbyLoc | undefined;
            if (PROFILE === 'heroes-runite') {
                const peerViews = peers.map(peer => ({ name: peer.name, x: peer.x, z: peer.z }));
                const activeRock = selectAvailableRuniteRock(frame?.nearbyLocs ?? [], HEROES_RUNITE_ROCKS, peerViews, ownNames, lastDepletedRunite);
                const fallbackRock = activeRock
                    ? undefined
                    : selectAvailableRuniteRock(frame?.nearbyLocs ?? [], HEROES_RUNITE_ROCKS, peerViews, ownNames);
                const decision = runiteDepletionAction({
                    activeRock,
                    fallbackRock,
                    heldOre: oreCount(),
                    targetOre: tripGoal,
                    wilderness: false,
                });
                if (decision.action === 'bank') {
                    await bank();
                    continue;
                }
                if (decision.action === 'rotate-or-hop') {
                    if (oreCount() > 0) {
                        await bank();
                        continue;
                    }
                    // Both rocks are down: leave at once when the first is due back later than a rerun costs.
                    const seen = observeHeroesRunite(frame?.nearbyLocs ?? [], runiteWatch, s.tick());
                    if (seen === HEROES_RUNITE_ROCKS.length || oreWaitTicks >= HEROES_RUNITE_SCAN_TICKS) {
                        const left = runiteWatch.remaining(oreProfileRespawnTicks(PROFILE), s.tick());
                        if (left > ORE_RERUN_COST_TICKS) {
                            respawnLeft = left;
                            stopReason = 'no-progress';
                            break;
                        }
                    }
                    const a = s.tick();
                    await waitTicks(s, 1);
                    oreWaitTicks += Math.max(1, s.tick() - a);
                    continue;
                }
                rock = decision.rock;
                observeHeroesRunite(frame?.nearbyLocs ?? [], runiteWatch, s.tick());
            } else {
                rock = selectRock(frame?.nearbyLocs ?? [], s.sdk.getSkill('Mining')?.level ?? 1, attempt, p.level, PROFILE, peers);
            }
            if (!rock) {
                const a = s.tick();
                await waitUntil(
                    s,
                    st =>
                        over()
                        || !!selectRock(
                            st?.nearbyLocs ?? [],
                            s.sdk.getSkill('Mining')?.level ?? 1,
                            attempt,
                            p.level,
                            PROFILE,
                            st?.nearbyPlayers ?? [],
                        ),
                    { timeoutTicks: PROFILE === 'heroes-runite' ? 1 : 2 },
                );
                oreWaitTicks += Math.max(1, s.tick() - a);
                continue;
            }
            if ((s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) && typeof s.direct === 'function') {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            const r = await mineRock(s, rock, over, Math.min(60, NO_ORE_TICKS - oreWaitTicks), ORE);
            if (r.reason === 'mined') {
                mined += r.ore;
                oreWaitTicks = 0;
                if (PROFILE === 'heroes-runite') lastDepletedRunite = { x: rock.x, z: rock.z };
                const curToolLevels = readSkillLevels(s.sdk);
                if (crossedTierBoundary(toolLevels, curToolLevels, ['mining', 'attack'], 'mining-pickaxe')) {
                    toolLevels = curToolLevels;
                    await bank(true);
                }
            } else {
                if (r.reason === 'rock-gone') {
                    if (PROFILE === 'heroes-runite') lastDepletedRunite = { x: rock.x, z: rock.z };
                    oreWaitTicks += r.ticks;
                    continue;
                }
                const adjacent = peers.filter(peer => Math.max(Math.abs(peer.x - rock.x), Math.abs(peer.z - rock.z)) <= 1).length;
                console.log(
                    `WARN mine attempt=${attempt} rock=${rock.id}@${rock.x},${rock.z} players=${peers.length} adjacent=${adjacent} reason=${r.reason} ticks=${r.ticks} observedOre=${r.ore} observedXp=${r.xp}`,
                );
                oreWaitTicks += r.ticks;
                const a = s.tick();
                await waitTicks(s, 1);
                oreWaitTicks += s.tick() - a;
            }
        }
        if (damage || stopState()) return safetyExit(damage ? 'damage' : stopState());
        if (!ended && !died) await bank();
        if (damage || stopState()) return safetyExit(damage ? 'damage' : stopState());
        if (bankTrips >= maxTrips && stopReason !== 'no-progress') stopReason = 'max-trips';
        off();
        offDamage();
        let softClay: { ok: boolean; made?: number; banked?: number; preserved?: boolean; failure?: string } | undefined;
        if (PROFILE === 'clay' && resolveSetting(cfg, 'SOFTEN_CLAY') === '1' && !ended && !died && stopReason !== 'no-progress') {
            if (!cfg.deps?.runSoftenClay) throw Error('clay softening requires deps.runSoftenClay');
            softClay = await cfg.deps.runSoftenClay(s, {
                cap: Math.max(1, CAP - used()),
                maximum: Number(resolveSetting(cfg, 'MAX_MAKE') ?? 20),
                reserve: Number(resolveSetting(cfg, 'RAW_RESERVE') ?? 0),
            });
        }
        const total = banked + oreCount();
        const perK = ((mined * 1000) / Math.max(1, used())).toFixed(2);
        const xpGain = (s.sdk.getSkillXp('mining') ?? 0) - xp0;
        const ok = total > 0 && oreCount() === 0 && !died && !ended && !stopState() && !damage && stopReason !== 'no-progress' && (softClay?.ok ?? true);
        const itemId = oreProfileItemId(PROFILE);
        const offlineAsk = stopReason === 'no-progress'
            ? offlineRespawnAsk({ waitTicks: respawnLeft ?? oreProfileRespawnTicks(PROFILE), rerunCostTicks: ORE_RERUN_COST_TICKS, targetMet: ok })
            : null;
        const line = `ticks=${used()} died=${died} ${counters()} ${pickLine()} profile=${PROFILE} softMade=${softClay?.made ?? 0} softBanked=${softClay?.banked ?? 0} softPreserved=${softClay?.preserved ?? true} initialOre=${initialOre} recovered=${total} xpGain=${xpGain} stop=${stopReason} ${stopState()} oreWaitTicks=${oreWaitTicks} ${
            stopReason === 'no-progress' ? 'no ore progress: bounded mining wait exhausted' : ''
        } ${softClay && !softClay.ok ? `no soft clay progress: ${softClay.failure}` : ''} orePer1kTicks=${perK}${offlineAsk ? ` ${offlineAsk}` : ''}`;
        return {
            ok,
            kind: ok ? 'completed' : died ? 'died' : 'failed',
            detail: line,
            delta: { ...(itemId !== undefined ? { items: { [itemId]: banked } } : {}), xp: { Mining: xpGain }, elapsedTicks: used() },
            recoverable: !ok,
            summary: { mined, banked, total, xpGain, profile: PROFILE, ticks: used() },
            resultLine: line,
        };
    } catch (e) {
        offDamage();
        if (cleanup && !safetyStarted && (damage || stopState())) return cleanup(damage ? 'damage' : stopState());
        throw e;
    } finally {
        off();
        offDamage();
    }
}

// ---------------------------------------------------------------------------
// 4. Rune Essence Gatherer (`mining:essence`): Aubury at Varrock, or Distentor in the Yanille Wizards' Guild
// ---------------------------------------------------------------------------
const ESSENCE_BANK_SPOT = { x: 3253, z: 3420 };
const AUBURY_DOOR_ENTRY = { x: 3253, z: 3400 };
const AUBURY_INSIDE = { x: 3253, z: 3402 };
// The mine's exit portal returns a player to the wizard that sent them (%exit_essence_mine_coord, essence_mine.rs2).
// Distentor (guild_wizard, opnpc3 teleports) is behind the guild door, which needs Magic 66 (magic_guild.rs2).
export type EssenceSite = 'aubury' | 'distentor';
export const ESSENCE_SITES: Readonly<Record<EssenceSite, { bank: { x: number; z: number }; wizard: RegExp; wizardId: number; wizardTile: { x: number; z: number }; minMagic: number }>> = {
    aubury: { bank: ESSENCE_BANK_SPOT, wizard: /aubury/i, wizardId: 553, wizardTile: AUBURY_INSIDE, minMagic: 1 },
    distentor: { bank: { x: 2613, z: 3092 }, wizard: /distentor/i, wizardId: 462, wizardTile: { x: 2594, z: 3089 }, minMagic: 66 },
};
export function parseEssenceSite(v: string | undefined): EssenceSite {
    if (v === undefined || v === '' || v === 'aubury') return 'aubury';
    if (v === 'distentor') return 'distentor';
    throw Error(`invalid ESSENCE_SITE ${v}: expected aubury or distentor`);
}
const SHOP_DOOR = { x: 3253, z: 3399 };
export const ESSENCE_ROCKS = [
    { x: 2891, z: 4847 },
    { x: 2893, z: 4812 },
    { x: 2925, z: 4848 },
    { x: 2927, z: 4814 },
];
const EXIT_PORTALS = [
    { x: 2885, z: 4850 },
    { x: 2889, z: 4813 },
    { x: 2932, z: 4854 },
    { x: 2933, z: 4815 },
];
const RUNE_ESSENCE = 1436;
const PICKAXES: readonly number[] = MINING_PICKAXES_DESC;
// The collision data that s.sdk.findPath reads, loaded on first use.
let sdkTileWalkable: ((level: number, x: number, z: number) => boolean) | undefined;
export function essenceMineWalkable(x: number, z: number): boolean {
    sdkTileWalkable ??= (require('../../../../vendor/rs-sdk/sdk/pathfinding') as {
        isTileWalkable: (level: number, x: number, z: number) => boolean;
    }).isTileWalkable;
    return sdkTileWalkable(0, x, z);
}

const refusedPickWields = new WeakMap<Session, Set<number>>();
export function essencePickWieldLevel(id: number): number | undefined {
    if (!PICKAXES.includes(id)) return undefined;
    return gearById(id)?.requires.skills.attack ?? 1;
}

/** Trips below this many essence keep the worn weapon: a swap costs about 15 ticks and saves about 0.45 ticks an essence. */
const WEAPON_SWAP_MIN_ESSENCE = 112;
/** A long essence run wears the pickaxe in place of a weapon. A pickaxe in the pack costs its own slot, and the knife reset takes two more (extra:essence-worn-sword). */
export const essenceRunSwapsWeapon = (o: { maxTrips?: number; bankTarget?: number }, bankEssence = 0): boolean =>
    (o.maxTrips === undefined || o.maxTrips * 28 >= WEAPON_SWAP_MIN_ESSENCE)
    && (o.bankTarget === undefined || o.bankTarget - bankEssence >= WEAPON_SWAP_MIN_ESSENCE);

export async function upgradeOwnedEssencePick(s: Session, o: { openBank: () => Promise<void>; stop: () => boolean; swapWeapon?: () => boolean }) {
    const p = s.sdk.getState()?.player;
    const life = p?.lifeId;
    const respawns = p?.respawnCount ?? 0;
    const hp0 = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const stop = () => {
        const at = s.sdk.getState()?.player;
        return o.stop() || !at || at.isDead || at.lifeId !== life || (at.respawnCount ?? 0) !== respawns || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hp0 || hp0 < 1;
    };
    if (stop()) throw Error('essence pick upgrade stopped');
    await o.openBank();
    if (!(await waitUntil(s, () => stop() || !!s.bankObservation?.(), { timeoutTicks: 10 })) || stop() || !s.sdk.getState()?.bank.isOpen) {
        throw Error('essence pick bank observation absent');
    }
    const state = s.sdk.getState()!;
    const bank = s.bankObservation!()!;
    const miningStat = s.sdk.getSkill('Mining')?.level ?? state.skills?.find(k => k.name === 'Mining')?.level ?? 1;
    const attackStat = s.sdk.getSkill('Attack')?.baseLevel ?? 1;
    const rec = bestMiningPickaxe([...s.sdk.getInventory(), ...s.sdk.getEquipment().filter(e => e.slot === 3), ...bank.items.filter(i => i.count > 0)], {
        mining: miningStat,
        attack: attackStat,
    });
    const candidate = rec.current?.item;
    if (!candidate) throw Error('no eligible owned native pickaxe');
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const count = (id: number, rows: readonly { id: number; count: number }[]) => countById(rows, id);
    const totals = () => {
        const b = s.bankObservation?.();
        if (!b || !s.sdk.getState()?.bank.isOpen) throw Error('essence pick current bank receipt missing');
        const m = new Map<number, number>();
        for (const i of [...inv(), ...eq(), ...b.items]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    const before = totals();
    const weapon = eq().find(i => i.slot === 3);
    if (!inv().some(i => i.id === candidate.id) && !eq().some(i => i.slot === 3 && i.id === candidate.id)) {
        if (inv().length >= 28 || stop()) throw Error('essence pick upgrade needs one free slot');
        const item = state.bank.items.find(i => i.id === candidate.id);
        const old = s.bankObservation!()!;
        const held = count(candidate.id, inv());
        const stored = count(candidate.id, old.items);
        if (!item) throw Error('owned upgrade pick missing from observed bank');
        await withdrawFast(s, item, 1, { asNote: false });
        const matched = () => {
            const b = s.bankObservation?.();
            return !!b && b.generation > old.generation && count(candidate.id, inv()) === held + 1 && count(candidate.id, b.items) === stored - 1;
        };
        if (!(await waitUntil(s, () => stop() || matched(), { timeoutTicks: 10 })) || stop() || !matched()) {
            throw Error('essence upgrade withdrawal does not reconcile');
        }
    }
    const requiredAttack = essencePickWieldLevel(candidate.id);
    const refused = refusedPickWields.get(s) ?? new Set<number>();
    refusedPickWields.set(s, refused);
    if (!eq().some(i => i.slot === 3 && i.id === candidate.id) && (!weapon || PICKAXES.includes(weapon.id) || o.swapWeapon?.()) && requiredAttack !== undefined && attackStat >= requiredAttack && !refused.has(candidate.id)) {
        if (stop()) throw Error('essence stopped before pick equip');
        const item = inv().find(i => i.id === candidate.id);
        if (!item) throw Error('owned pick vanished');
        const generation = s.bankObservation!()!.generation;
        await s.bot.closeBank();
        if (!(await waitUntil(s, () => stop() || (!s.sdk.getState()?.bank.isOpen && !s.bankObservation?.()), { timeoutTicks: 8 })) || stop() || s.sdk.getState()?.bank.isOpen) {
            throw Error('essence upgrade bank close unobserved');
        }
        try {
            await s.bot.equipItem(item);
        } catch {}
        if (!eq().some(i => i.slot === 3 && i.id === candidate.id)) refused.add(candidate.id);
        if (stop()) throw Error('essence stopped after wield');
        await o.openBank();
        if (
            !(await waitUntil(s, () => stop() || (!!s.sdk.getState()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > generation), {
                timeoutTicks: 12,
            })) ||
            stop() ||
            !s.sdk.getState()?.bank.isOpen ||
            !s.bankObservation?.() ||
            (s.bankObservation?.()?.generation ?? -1) <= generation
        ) {
            throw Error('essence post-wield fresh bank absent');
        }
    }
    if (stop()) throw Error('essence pick upgrade stopped after dispatch');
    const worn = eq().some(i => i.slot === 3 && i.id === candidate.id);
    if (worn) {
        for (const item of [...inv()].filter(i => (PICKAXES.includes(i.id) || i.id === weapon?.id) && i.id !== candidate.id)) {
            if (stop()) throw Error('essence stopped before the replaced weapon bank');
            await depositObserved(s, item);
        }
    }
    const after = totals();
    if ([...new Set([...before.keys(), ...after.keys()])].some(id => (before.get(id) ?? 0) !== (after.get(id) ?? 0))) {
        throw Error('essence pick upgrade changed owned assets');
    }
    const active = bestMiningPickaxe([...inv(), ...eq().filter(e => e.slot === 3)], { mining: miningStat, attack: attackStat }).current?.item;
    if (active?.id !== candidate.id) throw Error('best owned eligible pick not active');
    console.log('ESSENCE_PICK ' + JSON.stringify({ id: candidate.id, worn, preserved: true }));
    return { id: candidate.id, worn, preserved: true };
}

export function essenceRockFootprintDist(
    rock: { x: number; z: number },
    p: { worldX: number; worldZ: number } | { x: number; z: number },
): number {
    const px = 'worldX' in p ? p.worldX : p.x;
    const pz = 'worldZ' in p ? p.worldZ : p.z;
    return Math.max(0, rock.x - px, px - (rock.x + 4), rock.z - pz, pz - (rock.z + 4));
}

export function essenceKnifeStand(
    rock: { x: number; z: number },
    p: { worldX: number; worldZ: number } | { x: number; z: number },
    walkable?: (x: number, z: number) => boolean,
): { x: number; z: number } {
    const px = 'worldX' in p ? p.worldX : p.x;
    const pz = 'worldZ' in p ? p.worldZ : p.z;
    const clamp = (v: number, lo: number) => Math.min(lo + 4, Math.max(lo, v));
    const dx = px < rock.x ? rock.x - px : px > rock.x + 4 ? px - rock.x - 4 : 0;
    const dz = pz < rock.z ? rock.z - pz : pz > rock.z + 4 ? pz - rock.z - 4 : 0;
    const preferred =
        dx >= dz && dx > 0 ? { x: px < rock.x ? rock.x - 1 : rock.x + 5, z: clamp(pz, rock.z) }
        : dz > 0 ? { x: clamp(px, rock.x), z: pz < rock.z ? rock.z - 1 : rock.z + 5 }
        : { x: rock.x - 1, z: clamp(pz, rock.z) };
    if (!walkable || walkable(preferred.x, preferred.z)) return preferred;
    let best: { x: number; z: number } | undefined;
    let bestCheb = Infinity;
    let bestManh = Infinity;
    for (let i = 0; i < 5; i++) {
        for (const cand of [
            { x: rock.x + i, z: rock.z - 1 },
            { x: rock.x + i, z: rock.z + 5 },
            { x: rock.x - 1, z: rock.z + i },
            { x: rock.x + 5, z: rock.z + i },
        ]) {
            if (!walkable(cand.x, cand.z)) continue;
            const cheb = Math.max(Math.abs(cand.x - px), Math.abs(cand.z - pz));
            const manh = Math.abs(cand.x - px) + Math.abs(cand.z - pz);
            if (cheb < bestCheb || (cheb === bestCheb && manh < bestManh)) {
                best = cand;
                bestCheb = cheb;
                bestManh = manh;
            }
        }
    }
    return best ?? preferred;
}

export function isEssenceKnifeSideTile(
    rock: { x: number; z: number },
    p: { worldX: number; worldZ: number } | { x: number; z: number },
): boolean {
    const px = 'worldX' in p ? p.worldX : p.x;
    const pz = 'worldZ' in p ? p.worldZ : p.z;
    const dx = Math.max(0, rock.x - px, px - (rock.x + 4));
    const dz = Math.max(0, rock.z - pz, pz - (rock.z + 4));
    return (dx === 1 && dz === 0) || (dx === 0 && dz === 1);
}

const VARROCK_BANK_CENTER = { x: 3254, z: 3419, level: 0 };

/** Pick the best direct-open Varrock East bank booth within interaction range. */
export function findVarrockBankBooth(
    nearbyLocs: readonly NearbyLoc[] | undefined,
    p?: { worldX: number; worldZ: number; level?: number } | null,
): { loc: NearbyLoc; opIndex: number } | undefined {
    const insideBank = !!p && (p.level ?? 0) === 0 && p.worldX >= 3250 && p.worldX <= 3257 && p.worldZ >= 3420 && p.worldZ <= 3422;
    const picked = pickNearestDirectBankLoc(
        nearbyLocs,
        VARROCK_BANK_CENTER,
        p ? { worldX: p.worldX, worldZ: p.worldZ, level: p.level } : null,
        {
            nameRe: /^bank booth$/i,
            boundsRadius: 3,
            rangeRadius: 14,
            compare: insideBank
                ? undefined
                : (a, b) => {
                      const doorAlignA = Math.min(Math.abs(a.loc.x - 3253), Math.abs(a.loc.x - 3254));
                      const doorAlignB = Math.min(Math.abs(b.loc.x - 3253), Math.abs(b.loc.x - 3254));
                      if (doorAlignA !== doorAlignB) return doorAlignA - doorAlignB;
                      return a.loc.distance - b.loc.distance;
                  },
        },
    );
    if (!picked) return undefined;
    if (picked.loc.x < 3250 || picked.loc.x > 3257 || picked.loc.z < 3418 || picked.loc.z > 3420) return undefined;
    return { loc: picked.loc, opIndex: picked.op.opIndex };
}

// Follow the 5x5 rock perimeter toward its exit. Corners cost a step but cannot be mined from.
// Each rock has blocked tiles on its perimeter (NE: 2927,4847 and 2928,4847 in the SDK collision data), so the
// shorter way round can be shut. With `walkable`, take the shorter way whose tiles are all open, else the other way.
export function essenceExitStep(
    rock: { x: number; z: number },
    p: { worldX: number; worldZ: number },
    walkable?: (x: number, z: number) => boolean,
) {
    const i = ESSENCE_ROCKS.findIndex(r => r.x === rock.x && r.z === rock.z);
    const portal = EXIT_PORTALS[i];
    if (!portal || !isEssenceKnifeSideTile(rock, p)) return;
    const aim = essenceKnifeStand(rock, portal, walkable);
    // The portal activates from an adjacent tile. Stop once moving farther
    // cannot reduce the number of two-tile runs remaining.
    const runs = (dx: number, dz: number) => Math.ceil(Math.min(
        Math.max(dx - 1, dz), Math.max(dx, dz - 1),
    ) / 2);
    if (runs(Math.abs(p.worldX - portal.x), Math.abs(p.worldZ - portal.z))
        <= runs(Math.abs(aim.x - portal.x), Math.abs(aim.z - portal.z))) return;
    const ring = Array.from({ length: 24 }, (_, n) => {
        const k = n % 6;
        if (n < 6) return { x: rock.x - 1 + k, z: rock.z - 1 };
        if (n < 12) return { x: rock.x + 5, z: rock.z - 1 + k };
        if (n < 18) return { x: rock.x + 5 - k, z: rock.z + 5 };
        return { x: rock.x - 1, z: rock.z + 5 - k };
    });
    const start = ring.findIndex(t => t.x === p.worldX && t.z === p.worldZ);
    const end = ring.findIndex(t => t.x === aim.x && t.z === aim.z);
    if (start < 0 || end < 0) return;
    const delta = (end - start + 36) % 24 - 12;
    if (!delta) return;
    const routes = [
        { sign: Math.sign(delta), length: Math.abs(delta) },
        { sign: -Math.sign(delta), length: 24 - Math.abs(delta) },
    ];
    const open = (r: { sign: number; length: number }) => {
        if (!walkable) return true;
        for (let k = 1; k <= r.length; k++) {
            const t = ring[(start + r.sign * k + 24) % 24]!;
            if (!walkable(t.x, t.z)) return false;
        }
        return true;
    };
    const route = walkable ? routes.find(open) : routes[0];
    if (!route) return;
    for (let n = Math.min(2, route.length); n > 0; n--) {
        const dest = ring[(start + route.sign * n + 24) % 24]!;
        if (isEssenceKnifeSideTile(rock, dest)) return dest;
    }
}

export async function mineEssenceBatch(
    s: Session,
    o: {
        count: () => number;
        full: () => boolean;
        stop: () => boolean;
        busy: () => boolean;
        click: () => Promise<unknown>;
        gain: (n: number) => void;
        skipInitialClick?: boolean;
        runeRock?: { x: number; z: number };
        walkable?: (x: number, z: number) => boolean;
        knife?: {
            cut: () => KnifeAction[] | undefined;
            loc: { x: number; z: number; id: number; opIndex: number };
            direct: (action: KnifeAction) => Promise<unknown>;
            ready?: () => boolean;
        };
    },
) {
    let held = o.count();
    let lastOutput = s.tick();
    let lastClick = s.tick();
    let knifePrimed = false;
    let resumeMine: { x: number; z: number } | undefined;
    let allowStep = !!o.runeRock && !o.knife;
    let stride = false;
    let lastGain: number | undefined;
    let prevX = s.sdk?.getState?.()?.player?.worldX;
    let prevZ = s.sdk?.getState?.()?.player?.worldZ;
    const sendKnifeCycle = async (): Promise<boolean> => {
        if (!o.knife) return false;
        const cut = o.knife.cut();
        if (!cut) return false;
        const actions: KnifeAction[] = [
            ...cut,
            { type: 'interactLoc', x: o.knife.loc.x, z: o.knife.loc.z, locId: o.knife.loc.id, optionIndex: o.knife.loc.opIndex, reason: 'SDK' },
        ];
        await Promise.all(actions.map(a => o.knife!.direct(a)));
        lastClick = s.tick();
        knifePrimed = true;
        return true;
    };
    if (!o.skipInitialClick) {
        if (!o.knife?.ready || o.knife.ready()) {
            if (!(await sendKnifeCycle())) await o.click();
        } else {
            await o.click();
        }
    }
    while (!o.stop() && !o.full()) {
        await waitTicks(s, 1);
        const curPlayer = s.sdk?.getState?.()?.player;
        if (curPlayer && (curPlayer.worldX !== prevX || curPlayer.worldZ !== prevZ)) {
            prevX = curPlayer.worldX;
            prevZ = curPlayer.worldZ;
            lastClick = s.tick();
        }
        const current = o.count();
        const gained = current > held;
        if (gained) {
            stride = allowStep && lastGain !== undefined && s.tick() - lastGain === 3 && current === held + 1;
            lastGain = s.tick();
            o.gain(current - held);
            lastOutput = s.tick();
        }
        held = current;
        if (o.stop() || o.full()) break;
        if (s.tick() - lastOutput >= 60) throw Error('no essence progress: no observed output for60 ticks');
        if (o.busy()) continue;
        const st = s.sdk?.getState?.();
        if (st?.dialog?.isOpen || st?.modalOpen) {
            resumeMine = undefined;
            stride = false;
            lastGain = undefined;
            await s.direct?.({ type: 'closeModal', reason: 'SDK' });
            if (!o.knife?.ready || o.knife.ready()) {
                if (!(await sendKnifeCycle())) await o.click();
            } else {
                await o.click();
            }
            lastClick = s.tick();
            continue;
        }
        if (o.knife) {
            const knifeReady = !o.knife.ready || o.knife.ready();
            if (!knifePrimed) {
                if (knifeReady) {
                    if (!(await sendKnifeCycle())) await o.click();
                } else if (s.tick() - Math.max(lastOutput, lastClick) > 10) {
                    await o.click();
                    lastClick = s.tick();
                }
            } else if (gained || s.tick() - Math.max(lastOutput, lastClick) >= 7) {
                if (!(await sendKnifeCycle())) await o.click();
                lastClick = s.tick();
            }
            continue;
        }
        // mining.rs2 sets the rune pickaxe delay on the tick after a reward.
        // Move on the second tick, then resume on the third, when the next reward is due.
        if (resumeMine) {
            if (!curPlayer || dist(resumeMine, curPlayer) !== 0 || s.tick() !== lastOutput + 2) allowStep = false;
            resumeMine = undefined;
            if (!gained) {
                await o.click();
                lastClick = s.tick();
            }
            continue;
        }
        if (stride && o.runeRock && curPlayer && s.tick() === lastOutput + 1 && s.direct) {
            stride = false;
            const dest = essenceExitStep(o.runeRock, curPlayer, o.walkable);
            if (!dest || !(curPlayer.runEnergy >= 2)) {
                allowStep = false;
                continue;
            }
            const path = s.sdk.findPath(dest.x, dest.z);
            if (!path.success || !path.reachedDestination) {
                allowStep = false;
                continue;
            }
            let steps = 0;
            let from = { x: curPlayer.worldX, z: curPlayer.worldZ };
            for (const to of path.waypoints) {
                steps += dist(from, to);
                from = to;
            }
            if (steps < 1 || steps > 2 || dist(dest, from) !== 0) {
                allowStep = false;
                continue;
            }
            await s.direct({ type: 'walkTo', ...dest, running: true, reason: 'SDK essence exit' });
            resumeMine = dest;
            continue;
        }
        if (s.tick() - Math.max(lastOutput, lastClick) > 10) {
            await o.click();
            lastClick = s.tick();
        }
    }
}

export function isEssence(id: number): boolean {
    return id === RUNE_ESSENCE;
}

/** True when the observed bank essence reaches the bank target. An unset target or an unseen bank is never met. */
export function essenceBankTargetMet(bankTarget: number | undefined, bankHeld: number | undefined): boolean {
    return bankTarget !== undefined && bankHeld !== undefined && bankHeld >= bankTarget;
}

/** Essence to carry before the next deposit: BANK_AT, cut on the last trip to what the bank target still needs. */
export function essenceTripGoal(bankAt: number, bankTarget: number | undefined, bankHeld: number | undefined): number {
    if (bankTarget === undefined || bankHeld === undefined) return bankAt;
    return Math.min(bankAt, Math.max(1, bankTarget - bankHeld));
}

type EssenceMessage = { text: string; tick: number; observationId?: number };
export function essenceTeleportProblem(inMine: boolean, messages: readonly EssenceMessage[], cursor: number): string | null {
    if (inMine) return null;
    const refused = messages.some(
        m => (m.observationId ?? m.tick) > cursor && /\bneed to have completed the rune mysteries quest to use this feature\b/i.test(m.text),
    );
    return refused ? 'Rune Mysteries quest required: Aubury refused teleport' : 'Teleport to essence mine timed out';
}

export function dist(a: { x: number; z: number }, b: { worldX: number; worldZ: number } | { x: number; z: number }): number {
    const bx = 'worldX' in b ? b.worldX : b.x;
    const bz = 'worldZ' in b ? b.worldZ : b.z;
    return Math.max(Math.abs(a.x - bx), Math.abs(a.z - bz));
}

export async function runEssenceGatherer(
    s: Session,
    o: {
        cap: number;
        bankAt: number;
        maxTrips?: number;
        /** Stop once the bank holds this much essence; the last trip carries only what is missing. */
        bankTarget?: number;
        allowShopUpgrade?: boolean;
        site?: EssenceSite;
        stop?: () => boolean;
        deps?: GatherExternalDeps;
    },
) {
    if (
        !Number.isSafeInteger(o.cap) ||
        o.cap < 1 ||
        !Number.isSafeInteger(o.bankAt) ||
        o.bankAt < 1 ||
        o.bankAt > 28 ||
        (o.maxTrips !== undefined && (!Number.isSafeInteger(o.maxTrips) || o.maxTrips < 1)) ||
        (o.bankTarget !== undefined && (!Number.isSafeInteger(o.bankTarget) || o.bankTarget < 1))
    ) {
        throw Error('invalid essence limits');
    }
    const start = s.tick();
    const site = ESSENCE_SITES[o.site ?? 'aubury'];
    const yanille = o.site === 'distentor';
    // The pickaxe shop upgrade returns to the Varrock bank, so it runs only from Aubury.
    const allowShop = !!o.allowShopUpgrade && !yanille;
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const miningLevel = () => s.sdk.getSkill('Mining')?.level ?? 1;
    const miningXpNow = () => s.sdk.getSkillXp('Mining') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const count = (id: number) => countById(inv(), id);
    const essenceCount = () => countWhere(inv(), i => isEssence(i.id));
    const freeSlots = () => 28 - inv().length;

    const clientQuests = questFlags(s.client);
    const mockQuests = (st() as { quests?: readonly { name?: string; state?: string }[] } | undefined)?.quests;
    const rawQuests = clientQuests && clientQuests.some(q => q.state !== 'unknown')
        ? clientQuests
        : (mockQuests ?? clientQuests ?? []);
    const runeMysteries = rawQuests.find(q => /rune\s*mysteries/i.test(q.name ?? ''));
    if (runeMysteries && runeMysteries.state !== 'complete' && runeMysteries.state !== 'unknown') {
        const msg = 'Rune Mysteries quest required: incomplete before essence mine';
        return { ok: false, totalMined: 0, totalBanked: 0, held: essenceCount(), trips: 0, died: false, failure: msg };
    }
    if ((s.sdk.getSkill('Magic')?.baseLevel ?? 1) < site.minMagic) {
        const msg = `Magic ${site.minMagic} required: the guild door before ${o.site}`;
        return { ok: false, totalMined: 0, totalBanked: 0, held: essenceCount(), trips: 0, died: false, failure: msg };
    }

    let ended = false;
    let died = false;
    let totalMined = 0;
    let totalBanked = 0;
    let trips = 0;
    let failure = '';
    const initialEssence = essenceCount();
    let cleanupDeadline: number | undefined;
    void s.ended.then(() => {
        ended = true;
    });
    const over = () => ended || died || !!o.stop?.() || (cleanupDeadline === undefined ? s.tick() - start >= o.cap : s.tick() >= cleanupDeadline);
    const observe = (action: string, phase: string) =>
        console.log(
            'ESSENCE_ACTION ' +
                JSON.stringify({
                    at: Date.now(),
                    tick: s.tick(),
                    action,
                    phase,
                    position: pos() ? { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } : null,
                    hp: hp(),
                    held: essenceCount(),
                    trips,
                    totalBanked,
                    miningXp: miningXpNow(),
                    bankOpen: st()?.bank?.isOpen,
                    generation: s.bankObservation?.()?.generation,
                    pickaxes: [...inv(), ...eq()].filter(i => PICKAXES.includes(i.id)),
                }),
        );
    const action = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
        observe(name, 'start');
        try {
            const result = await work();
            observe(name, 'end');
            return result;
        } catch (error) {
            observe(name, 'error');
            throw error;
        }
    };
    const active = () => {
        if (over()) throw Error('essence stopped; preserve observed load');
    };
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    const off = s.onTick(() => {
        if (sessionDied(life0, s.sdk.getState()?.player)) died = true;
    });
    const isInMine = (): boolean => {
        const p = pos();
        return !!p && p.worldX >= 2880 && p.worldX <= 2945 && p.worldZ >= 4800 && p.worldZ <= 4865;
    };
    const hasFastBank = hasFastBankDirect(s);
    let cachedWalker: Promise<PathDeps> | undefined;
    const getWalker = () => (cachedWalker ??= sessionWalker(s));
    const failedRouteKeys = new Set<string>();
    const walk = async (x: number, z: number, tol = 1, earlyStop?: () => boolean, forceRoute = false): Promise<boolean> => {
        if (earlyStop?.()) return true;
        const p = pos();
        if (p && dist({ x, z }, p) <= tol) return true;
        if (p && !isInMine() && (forceRoute || p.level !== 0 || dist({ x, z }, p) > 60)) {
            const routeKey = `${p.worldX},${p.worldZ},${p.level}->${x},${z}`;
            if (failedRouteKeys.has(routeKey)) return false;
            const prevPhase = ledgerPhaseOf(s);
            setLedgerPhase(s, 'route-plan');
            let routed: { ok: boolean; detail?: string };
            try {
                routed = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { legTimeoutTicks: 120 });
            } finally {
                setLedgerPhase(s, prevPhase);
            }
            if (routed.ok) return true;
            // Preserve the exact origin for offline planning. A local walk after a timed-out
            // cross-map search can strand the worker hundreds of tiles short of the booth.
            if (/route-service timeout/.test(routed.detail ?? '')) throw Error(routed.detail);
            if (/walk danger|no route|no path/i.test(routed.detail ?? '')) {
                failedRouteKeys.add(routeKey);
                return false;
            }
        }
        const walker = await getWalker();
        const r = await walkPath(walker, [{ x, z, tol }], { stop: earlyStop ? () => over() || earlyStop() : over, maxTicks: 120 });
        return r.ok;
    };
    const shopGate: ShopRetryGate = {};
    const BEST_PICKAXE = PICKAXES[0]!;
    const hasBestPick = () => eq().some(i => i.slot === 3 && i.id === BEST_PICKAXE);
    const hasKnife = () => inv().some(i => i.id === KNIFE);
    const hasNormalLog = () => inv().some(i => i.id === NORMAL_LOGS);
    const currentPickSignature = () => {
        const wornId = eq().find(i => i.slot === 3)?.id ?? 0;
        const tier = tierBoundaryOf(miningLevel(), [1, 6, 21, 31, 41]);
        return `${tier}:${wornId}`;
    };
    let pickCheckedSignature = '';
    let knifeEligible = true;
    let lastBankItems: readonly { id: number; count: number }[] | undefined;
    // Bank essence from the last bank observation of this run; unknown until the bank is seen.
    let bankEssence: number | undefined;
    const targetMet = () => essenceBankTargetMet(o.bankTarget, bankEssence);
    const tripGoal = () => essenceTripGoal(o.bankAt, o.bankTarget, bankEssence);
    const needTargetObservation = () => o.bankTarget !== undefined && bankEssence === undefined;
    const moreTrips = () => s.tick() - start < o.cap && (o.maxTrips === undefined || trips < o.maxTrips) && !targetMet();
    const captureBankItems = () => {
        const items = s.bankObservation?.()?.items;
        if (items) {
            lastBankItems = items;
            bankEssence = countWhere(items, i => isEssence(i.id));
        }
        return items;
    };
    const needsPickCheck = () =>
        inv().some(i => PICKAXES.includes(i.id)) ||
        (pickCheckedSignature !== currentPickSignature() &&
            (miningLevel() < 41 || !hasBestPick()));
    let closingBankTick = -1;
    const openDoorIfNeeded = async () => {
        const door = (st()?.nearbyLocs ?? []).find(
            l => Math.max(Math.abs(l.x - SHOP_DOOR.x), Math.abs(l.z - SHOP_DOOR.z)) <= 1 && l.optionsWithIndex.some(o => /open/i.test(o.text)),
        );
        if (door) {
            const op = door.optionsWithIndex.find(o => /open/i.test(o.text))!;
            await s.sdk.sendInteractLoc(door.x, door.z, door.id, op.opIndex);
            await waitUntil(
                s,
                () =>
                    over()
                    || !(st()?.nearbyLocs ?? []).some(
                        l => l.id === door.id && l.x === door.x && l.z === door.z && l.optionsWithIndex.some(o => /open/i.test(o.text)),
                    ),
                { timeoutTicks: 5 },
            );
        }
    };
    const dismissModalIfOpen = async () => {
        if (!hasFastBank || st()?.dialog?.isOpen || st()?.interface?.isOpen || st()?.modalOpen) {
            await action('dismiss-bank-ui', () => s.bot.dismissBlockingUI());
            active();
        }
    };
    const readyForDirectVarrockBank = () => {
        const p = pos();
        return (
            !!p &&
            (p.level ?? 0) === 0 &&
            (p.worldZ >= 3420 || (p.worldZ >= 3418 && dist(ESSENCE_BANK_SPOT, p) <= 8)) &&
            !!findVarrockBankBooth(st()?.nearbyLocs, p)
        );
    };
    const tryDirectVarrockBankOpen = async (): Promise<boolean> => {
        if (await tryOpenBankerNpc(s as any, { targetBank: ESSENCE_BANK_SPOT, boundsRadius: 4, maxDistance: 2, requireObservation: true, timeoutTicks: 4, stop: over })) {
            active();
            return true;
        }
        const directBooth = findVarrockBankBooth(st()?.nearbyLocs, pos());
        if (!directBooth) return false;
        await dismissModalIfOpen();
        const gen0 = s.bankObservation?.()?.generation ?? 0;
        const opened = await action('open-bank', async () => {
            const reply = await s.sdk.sendInteractLoc(directBooth.loc.x, directBooth.loc.z, directBooth.loc.id, directBooth.opIndex);
            if (!reply.success || !directLocRouted(reply)) return false;
            await waitUntil(
                s,
                () => over() || !!st()?.dialog?.isOpen || (!!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen0),
                { timeoutTicks: 20 },
            );
            return !!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen0;
        });
        active();
        return opened;
    };
    const GUILD_DOOR_IDS = [1600, 1601];
    const findEastGuildDoor = () => (st()?.nearbyLocs ?? []).find(
        l => l.x === 2597 && (l.z === 3087 || l.z === 3088) && GUILD_DOOR_IDS.includes(l.id) && l.optionsWithIndex.some(o => /^open$/i.test(o.text)),
    );
    const inWizardsGuild = (p = pos()) => !!p && (p.level ?? 0) === 0 && p.worldX >= 2585 && p.worldX <= 2596 && p.worldZ >= 3085 && p.worldZ <= 3094;
    const openBank = async () => {
        active();
        if (closingBankTick === s.tick()) {
            await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 });
        }
        if (st()?.bank.isOpen) {
            active();
            return;
        }
        if (yanille) {
            const booth = () =>
                typeof s.sdk.sendInteractLoc === 'function'
                    ? pickNearestDirectBankLoc(st()?.nearbyLocs, { x: site.bank.x, z: site.bank.z, level: 0 }, pos(), { boundsRadius: 6 })
                    : undefined;
            const tryDirectYanilleBooth = async (): Promise<boolean> => {
                const b = booth();
                if (!hasFastBank || !b || typeof s.sdk.sendInteractLoc !== 'function') return false;
                await dismissModalIfOpen();
                const gen0 = s.bankObservation?.()?.generation ?? 0;
                const opened = await action('open-bank', async () => {
                    const reply = await s.sdk.sendInteractLoc(b.loc.x, b.loc.z, b.loc.id, b.op.opIndex);
                    if (!reply.success || !directLocRouted(reply)) return false;
                    await waitUntil(
                        s,
                        () => over() || !!st()?.dialog?.isOpen || (!!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen0),
                        { timeoutTicks: 20 },
                    );
                    return !!st()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen0;
                });
                active();
                return opened;
            };
            if (await tryDirectYanilleBooth()) return;
            const bankerReady = () => !!pickNearestDirectBankerNpc(st()?.nearbyNpcs, { x: site.bank.x, z: site.bank.z, level: 0 }, pos(), { boundsRadius: 6, maxDistance: 2 });
            if (await tryOpenBankerNpc(s as any, { targetBank: { x: site.bank.x, z: site.bank.z, level: 0 }, boundsRadius: 6, maxDistance: 2, requireObservation: true, timeoutTicks: 4, stop: over })) {
                active();
                return;
            }
            if (inWizardsGuild() && !over()) {
                if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
                    const door = findEastGuildDoor();
                    const openOp = door?.optionsWithIndex.find(o => /^open$/i.test(o.text));
                    if (door && openOp) {
                        const reply = await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOp.opIndex);
                        if (reply.success && directLocRouted(reply)) {
                            await waitUntil(s, () => over() || !findEastGuildDoor() || !inWizardsGuild(), { timeoutTicks: 20 });
                        }
                    }
                }
                if (inWizardsGuild() && !over()) {
                    await walk(2598, 3088, 1, () => !!booth() || !inWizardsGuild(), false);
                }
            }
            if (!booth() && !bankerReady() && !over()) {
                const p = pos();
                if (p && (p.level ?? 0) === 0 && dist({ x: site.bank.x, z: site.bank.z }, p) <= 30) {
                    await walk(site.bank.x, site.bank.z, 2, () => !!booth() || bankerReady(), false);
                }
                if (!bankerReady() && !booth() && !over()) await walk(site.bank.x, site.bank.z, 2, () => bankerReady() || !!booth(), true);
            }
            active();
            if (await tryDirectYanilleBooth()) return;
            if (await tryOpenBankerNpc(s as any, { targetBank: { x: site.bank.x, z: site.bank.z, level: 0 }, boundsRadius: 6, maxDistance: 2, requireObservation: true, timeoutTicks: 4, stop: over })) {
                active();
                return;
            }
        } else if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
            if (readyForDirectVarrockBank() && (await tryDirectVarrockBankOpen())) return;
            if (dist(ESSENCE_BANK_SPOT, pos() ?? ESSENCE_BANK_SPOT) > 2) {
                await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2, readyForDirectVarrockBank);
                active();
                if (await tryDirectVarrockBankOpen()) return;
                const at = pos();
                if (!at || (dist(ESSENCE_BANK_SPOT, at) > 2 && !readyForDirectVarrockBank())) {
                    throw Error('essence bank approach unobserved');
                }
            }
        }
        await dismissModalIfOpen();
        if (!st()?.bank.isOpen) {
            const res = await action('open-bank', async () => {
                const r = await ensureBankOpen(s as any, { targetBank: { x: site.bank.x, z: site.bank.z, level: 0 }, boundsRadius: 6, stop: over });
                return { success: r.ok, message: r.message };
            });
            if (!res.success) throw new Error(`openBank failed: ${res.message}`);
            if (!(await waitUntil(s, () => over() || !!st()?.bank.isOpen, { timeoutTicks: 15 })) || !st()?.bank.isOpen) {
                throw Error('essence bank open unobserved');
            }
        }
        active();
    };
    const canNonBlockingBankClose = () => hasFastBank && !over() && moreTrips();
    const depositEssence = async () => {
        await openBank();
        if (!(await waitUntil(s, () => over() || !!s.bankObservation?.(), { timeoutTicks: 10 }))) {
            throw new Error('no essence progress: deposit bank observation unavailable');
        }
        captureBankItems();
        active();
        const beforeBank = countWhere(s.bankObservation!()!.items, i => isEssence(i.id));
        const held = essenceCount();
        const targetMetAfter = essenceBankTargetMet(o.bankTarget, beforeBank + held);
        const keepKnifeForMoreTrips =
            hasFastBank &&
            knifeEligible &&
            !hasBestPick() &&
            hasKnife() &&
            hasNormalLog() &&
            !over() &&
            !targetMetAfter &&
            s.tick() - start < o.cap &&
            (o.maxTrips === undefined || trips + (held > 0 ? 1 : 0) < o.maxTrips);
        const keepSet = keepKnifeForMoreTrips ? new Set<number>([...PICKAXES, KNIFE, NORMAL_LOGS]) : new Set<number>(PICKAXES);
        const ids = new Set(inv().filter(i => !keepSet.has(i.id)).map(i => i.id));
        const willWalkToAuburyNext =
            hasFastBank &&
            !over() &&
            !targetMetAfter &&
            s.tick() - start < o.cap &&
            (o.maxTrips === undefined || trips + (held > 0 ? 1 : 0) < o.maxTrips) &&
            !needsPickCheck() &&
            (!allowShop || !shouldAttemptShopUpgrade(shopGate, tierBoundaryOf(miningLevel(), [1, 6, 21, 31, 41]), s.tick()));
        if (
            willWalkToAuburyNext &&
            ids.size === 1 &&
            ids.has(RUNE_ESSENCE) &&
            typeof s.direct === 'function' &&
            typeof s.sdk.findPath === 'function'
        ) {
            const essRow = inv().find(i => i.id === RUNE_ESSENCE);
            if (essRow && typeof essRow.slot === 'number') {
                const depTile = yanille ? { x: 2598, z: 3088 } : AUBURY_DOOR_ENTRY;
                const depPath = s.sdk.findPath(depTile.x, depTile.z);
                const acts: Promise<unknown>[] = [
                    s.direct({ type: 'bankDeposit', slot: essRow.slot, amount: -1, reason: 'SDK' }),
                ];
                if (depPath?.success && depPath.reachedDestination === true) {
                    acts.push(s.direct({ type: 'walkTo', x: depTile.x, z: depTile.z, running: true, reason: 'SDK essence turnaround' }));
                } else {
                    acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }));
                }
                closingBankTick = s.tick();
                await action(`deposit-${RUNE_ESSENCE}-close`, async () => {
                    await Promise.all(acts);
                    return waitUntil(s, () => over() || (count(RUNE_ESSENCE) === 0 && !st()?.bank?.isOpen), { timeoutTicks: 10 });
                });
                if (!over() && count(RUNE_ESSENCE) === 0 && !st()?.bank?.isOpen) {
                    totalBanked += held;
                    bankEssence = beforeBank + held;
                    if (held > 0) trips++;
                    console.log(`ESSENCE_BANK trip=${trips} bankedDelta=${held} totalBanked=${totalBanked} miningXp=${miningXpNow()}`);
                    active();
                    return;
                }
                if (!over()) await openBank();
                ids.clear();
                for (const it of inv()) if (!keepSet.has(it.id)) ids.add(it.id);
            }
        }
        for (const id of ids) {
            active();
            const item = inv().find(i => i.id === id);
            const before = s.bankObservation?.();
            if (!item || !before) throw new Error(`no essence progress: deposit inputs unknown ${id}`);
            const amount = count(id);
            const stored = countById(before.items, id);
            const matched = () => {
                const receipt = s.bankObservation?.();
                return (
                    !!receipt &&
                    receipt.generation > before.generation &&
                    count(id) === 0 &&
                    countById(receipt.items, id) === stored + amount
                );
            };
            await action('deposit-' + id, () => s.bot.depositItem(item, -1)).catch(() => undefined);
            let deposited = await waitUntil(s, () => over() || matched(), { timeoutTicks: 10 }) && matched();
            if (!deposited && !over() && st()?.bank?.isOpen && count(id) === amount) {
                const retryItem = inv().find(i => i.id === id);
                if (retryItem) {
                    await action('deposit-retry-' + id, () => s.bot.depositItem(retryItem, -1)).catch(() => undefined);
                    deposited = await waitUntil(s, () => over() || matched(), { timeoutTicks: 10 }) && matched();
                }
            }
            if (!deposited) {
                throw new Error(`no essence progress: deposit debit/credit unobserved ${id}`);
            }
        }
        const afterBank = countWhere(s.bankObservation!()!.items, i => isEssence(i.id));
        const bankedDelta = afterBank - beforeBank;
        if (bankedDelta !== held) throw new Error('no essence progress: deposit total mismatch');
        totalBanked += bankedDelta;
        bankEssence = afterBank;
        if (bankedDelta > 0) trips++;
        console.log(`ESSENCE_BANK trip=${trips} bankedDelta=${bankedDelta} totalBanked=${totalBanked} miningXp=${miningXpNow()}`);
        active();
        if (willWalkToAuburyNext) {
            closingBankTick = s.tick();
            await action('close-bank', () => s.direct!({ type: 'closeModal', reason: 'SDK' }));
        } else {
            await action('close-bank', () => s.bot.closeBank());
            if (!(await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 })) || st()?.bank.isOpen) {
                throw Error('essence bank close unobserved');
            }
        }
        active();
    };
    const maybeBuyShopPickaxe = async (keepOpenForPickCheck = false) => {
        if (!allowShop || over()) return;
        const tierNow = tierBoundaryOf(miningLevel(), [1, 6, 21, 31, 41]);
        if (!shouldAttemptShopUpgrade(shopGate, tierNow, s.tick())) return;
        const hasBestPick = [...inv(), ...eq()].some(i => i.id === BEST_PICKAXE);
        if (hasBestPick) {
            recordShopAttempt(shopGate, tierNow, s.tick(), true);
            return;
        }
        const curPos = pos();
        const directShopWithPackCoins = !hasBestPick
            && miningLevel() >= 41
            && count(995) >= 32000
            && inv().length < 28
            && !!curPos
            && dist(ESSENCE_BANK_SPOT, curPos) > 60;
        let bankItems: readonly { id: number; name: string; count: number; slot?: number }[] = [];
        let plan: ReturnType<typeof planToolShopUpgrade> | undefined;
        if (directShopWithPackCoins) {
            plan = planEssenceShopPickaxe(
                [...inv(), ...eq().filter(e => e.slot === 3)],
                count(995),
                { mining: miningLevel(), attack: s.sdk.getSkill('Attack')?.baseLevel ?? 1 },
            );
        } else {
            if (hasFastBank && !st()?.bank?.isOpen && !readyForDirectVarrockBank()) {
                await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2, readyForDirectVarrockBank);
            } else if (!hasFastBank && !(await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2))) {
                return;
            }
            if (over()) return;
            await openBank();
            if (!(await waitUntil(s, () => over() || !!s.bankObservation?.(), { timeoutTicks: 10 })) || over()) {
                throw Error('essence shop check bank observation absent');
            }
            bankItems = s.bankObservation!()!.items;
            const stock = [...inv(), ...eq().filter(e => e.slot === 3), ...bankItems];
            const totalCoins = countById(stock, 995);
            plan = planEssenceShopPickaxe(stock, totalCoins, { mining: miningLevel(), attack: s.sdk.getSkill('Attack')?.baseLevel ?? 1 });
        }
        if (plan) {
            const res = await executeShopToolPurchase(
                sessionToolHooks(s, {
                    openBank,
                    walkTo: async spot =>
                        (
                            await defaultWalkTargetPersist(
                                s,
                                { x: spot.x, z: spot.z, level: spot.level ?? 0 },
                                4,
                                o.deps,
                                t => defaultApproach(s, t, over, o.deps),
                            )
                        ).ok,
                    waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
                    stop: over,
                }),
                {
                    targetId: plan.target.id,
                    shop: 'pickaxeshop',
                    maxBudget: plan.coinBudgetNeeded,
                    returnBankSpot: directShopWithPackCoins ? undefined : ESSENCE_BANK_SPOT,
                },
            );
            recordShopAttempt(shopGate, tierNow, s.tick(), res.bought);
            if (res.bought) {
                console.log(`ESSENCE_SHOP_PICKAXE ${JSON.stringify(res)}`);
                if (hasFastBank && !st()?.bank?.isOpen && !readyForDirectVarrockBank()) {
                    await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2, readyForDirectVarrockBank);
                }
                await openBank();
                const spareCoins = inv().find(i => i.id === 995);
                if (spareCoins && !over()) await depositObserved(s, spareCoins);
                await upgradeOwnedEssencePick(s, { openBank, stop: over, swapWeapon: () => essenceRunSwapsWeapon(o, bankEssence) });
            }
        } else {
            recordShopAttempt(shopGate, tierNow, s.tick(), true);
        }
        if (hasFastBank && keepOpenForPickCheck && !over() && st()?.bank?.isOpen) return;
        if (st()?.bank?.isOpen) {
            await action('close-shop-bank', () => s.bot.closeBank());
            await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 });
        }
    };

    const checkPickaxe = async () => {
        active();
        await upgradeOwnedEssencePick(s, { openBank, stop: over, swapWeapon: () => essenceRunSwapsWeapon(o, bankEssence) });
        captureBankItems();
        pickCheckedSignature = currentPickSignature();
        active();
        if (moreTrips()) {
            await ensureKnifeAndLogs();
            if (!st()?.bank?.isOpen) return;
        }
        if (canNonBlockingBankClose()) {
            closingBankTick = s.tick();
            await action('close-upgrade-bank', () => s.direct!({ type: 'closeModal', reason: 'SDK' }));
            return;
        }
        await action('close-upgrade-bank', () => s.bot.closeBank());
        if (!(await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 })) || over() || st()?.bank.isOpen) {
            throw Error('essence pick bank close unobserved');
        }
    };
    const ensureKnifeAndLogs = async () => {
        if (!hasFastBank || !knifeEligible || hasBestPick() || (hasKnife() && hasNormalLog())) return;
        const singleTinyTrip = o.maxTrips !== undefined && o.maxTrips <= 1 && o.bankAt <= 5;
        const canPrepareFrom = (items: readonly { id: number; count: number }[]) => {
            const knifeOk = hasKnife() || items.some(i => i.id === KNIFE && i.count > 0);
            const logOk = hasNormalLog() || items.some(i => i.id === NORMAL_LOGS && i.count > 0);
            const wcLevel = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
            const axeOk = !!bestWoodcuttingAxe([...inv(), ...eq(), ...items], { woodcutting: wcLevel }, { enforceAxeLevel: true }).bestUsable;
            return knifeOk && (logOk || (!singleTinyTrip && axeOk));
        };
        if (lastBankItems && !canPrepareFrom(lastBankItems)) {
            knifeEligible = false;
            return;
        }
        await openBank();
        if (!(await waitUntil(s, () => over() || !!s.bankObservation?.(), { timeoutTicks: 10 })) || over()) return;
        const bankItems = captureBankItems() ?? s.bankObservation!()!.items;
        const knifeAvailable = hasKnife() || bankItems.some(i => i.id === KNIFE && i.count > 0);
        const logInBank = bankItems.some(i => i.id === NORMAL_LOGS && i.count > 0);
        const wcLevel = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        const axePlan = bestWoodcuttingAxe([...inv(), ...eq(), ...bankItems], { woodcutting: wcLevel }, { enforceAxeLevel: true });
        if (!knifeAvailable || (!hasNormalLog() && !logInBank && (singleTinyTrip || !axePlan.bestUsable))) {
            knifeEligible = false;
            return;
        }
        const findBankRow = (id: number) => (st()?.bank?.items ?? []).find(i => i.id === id) ?? id;
        if (!hasKnife()) {
            if (bankItems.some(i => i.id === KNIFE && i.count > 0)) {
                await withdrawFast(s, findBankRow(KNIFE), 1);
                await waitUntil(s, () => over() || hasKnife(), { timeoutTicks: 8 });
            }
        }
        if (!hasNormalLog() && logInBank) {
            if ((s.bankObservation?.()?.items ?? bankItems).some(i => i.id === NORMAL_LOGS && i.count > 0)) {
                await withdrawFast(s, findBankRow(NORMAL_LOGS), 1);
                await waitUntil(s, () => over() || hasNormalLog(), { timeoutTicks: 8 });
            }
        }
        if (!hasNormalLog() && axePlan.bestUsable && !singleTinyTrip) {
            const axeId = axePlan.bestUsable.item.id;
            const hasAxeReady = inv().some(i => i.id === axeId) || eq().some(i => i.id === axeId);
            if (!hasAxeReady) {
                if ((s.bankObservation?.()?.items ?? bankItems).some(i => i.id === axeId && i.count > 0)) {
                    await withdrawFast(s, findBankRow(axeId), 1);
                    await waitUntil(s, () => over() || inv().some(i => i.id === axeId), { timeoutTicks: 8 });
                }
            }
            if (st()?.bank?.isOpen) {
                await action('close-knife-bank', () => s.bot.closeBank());
                await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 });
            }
            const findNormalTree = () =>
                (st()?.nearbyLocs ?? [])
                    .filter(l => /^tree$/i.test(l.name) && l.reachable !== false && l.optionsWithIndex.some(op => /^chop down$/i.test(op.text)))
                    .sort((a, b) => dist(a, pos() ?? a) - dist(b, pos() ?? b))[0];
            let tree = findNormalTree();
            if (!tree) {
                const fallbackTreeTile = yanille ? { x: 2620, z: 3101 } : { x: 3261, z: 3430 };
                await walk(fallbackTreeTile.x, fallbackTreeTile.z, 4, () => !!findNormalTree(), true);
                tree = findNormalTree();
            }
            if (tree) {
                const op = tree.optionsWithIndex.find(x => /^chop down$/i.test(x.text))!;
                await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op.opIndex);
                await waitUntil(s, () => over() || hasNormalLog(), { timeoutTicks: 30 });
            }
            await openBank();
            if (await waitUntil(s, () => over() || !!s.bankObservation?.(), { timeoutTicks: 10 })) {
                for (const id of new Set(inv().filter(i => !PICKAXES.includes(i.id) && i.id !== KNIFE && i.id !== NORMAL_LOGS).map(i => i.id))) {
                    const row = inv().find(i => i.id === id);
                    if (row) await depositObserved(s, row).catch(() => undefined);
                }
            }
        }
        if (!hasKnife() || !hasNormalLog()) knifeEligible = false;
        if (st()?.bank?.isOpen) {
            if (canNonBlockingBankClose()) {
                closingBankTick = s.tick();
                await action('close-knife-bank', () => s.direct!({ type: 'closeModal', reason: 'SDK' }));
            } else {
                await action('close-knife-bank', () => s.bot.closeBank());
                await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 });
            }
        }
    };
    const teleportToMine = async () => {
        const findAubury = () => (st()?.nearbyNpcs ?? []).find(n => site.wizard.test(n.name) || n.id === site.wizardId);
        const reachableAubury = () => {
            const p = pos();
            const n = findAubury();
            if (!n || n.reachable === false) return undefined;
            const d = n.distance ?? (p ? dist({ x: n.x, z: n.z }, p) : Infinity);
            return d <= 15 ? n : undefined;
        };
        const waitForTeleport = async (aubury: NonNullable<ReturnType<typeof findAubury>>): Promise<'teleported' | 'unrouted' | 'timeout'> => {
            const opt = aubury.optionsWithIndex.find(o => /teleport/i.test(o.text));
            const opIndex = opt?.opIndex ?? 3;
            const cursor = Math.max(-1, ...(st()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
            const reply = await s.sdk.sendInteractNpc(aubury.index, opIndex);
            if (reply?.success === false || !directLocRouted(reply)) return 'unrouted';
            await waitUntil(
                s,
                () => {
                    if (isInMine()) return true;
                    const d = s.sdk.getDialog();
                    if (d?.isOpen) {
                        const optEss = d.options.find(o => /teleport me to the rune essence/i.test(o.text));
                        void s.sdk.sendClickDialog(optEss ? optEss.index : 0);
                    }
                    return isInMine() || over();
                },
                { timeoutTicks: 25 },
            );
            if (isInMine()) return 'teleported';
            const problem = essenceTeleportProblem(false, st()?.gameMessages ?? [], cursor);
            if (/Rune Mysteries quest required/i.test(problem ?? '')) throw new Error(problem!);
            return 'timeout';
        };
        if (yanille) {
            if (!reachableAubury() && !over()) {
                if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
                    const p = pos();
                    if (p && (p.level ?? 0) === 0 && !inWizardsGuild(p) && dist({ x: 2598, z: 3088 }, p) <= 30 && !findEastGuildDoor()) {
                        await walk(2598, 3088, 1, () => !!reachableAubury() || inWizardsGuild() || !!findEastGuildDoor(), false);
                    }
                    const door = findEastGuildDoor();
                    const openOp = door?.optionsWithIndex.find(o => /^open$/i.test(o.text));
                    if (!reachableAubury() && !inWizardsGuild() && door && openOp && !over()) {
                        const reply = await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOp.opIndex);
                        if (reply.success && directLocRouted(reply)) {
                            await waitUntil(s, () => over() || !findEastGuildDoor() || !!reachableAubury() || inWizardsGuild(), { timeoutTicks: 22 });
                        }
                    }
                }
                if (!reachableAubury() && !inWizardsGuild() && !over()) {
                    await walk(site.wizardTile.x, site.wizardTile.z, 2, () => !!reachableAubury(), true);
                }
                if (!reachableAubury() && !over()) {
                    await waitUntil(s, () => over() || !!reachableAubury() || !!findAubury(), { timeoutTicks: 6 });
                }
            }
            if (over()) return;
            const wizard = reachableAubury() ?? findAubury();
            if (!wizard) throw new Error('Distentor not found in the guild');
            const outcome = await waitForTeleport(wizard);
            if (outcome === 'teleported' || over()) return;
            throw new Error('Teleport to essence mine timed out');
        }
        if (hasFastBank) {
            if (!reachableAubury()) {
                await walk(AUBURY_DOOR_ENTRY.x, AUBURY_DOOR_ENTRY.z, 2, () => !!reachableAubury());
            }
            if (!reachableAubury()) await openDoorIfNeeded();
            const fastAubury = reachableAubury();
            if (fastAubury) {
                const outcome = await waitForTeleport(fastAubury);
                if (outcome === 'teleported' || over()) return;
            }
            await walk(AUBURY_INSIDE.x, AUBURY_INSIDE.z, 2);
            await openDoorIfNeeded();
        } else {
            await walk(AUBURY_DOOR_ENTRY.x, AUBURY_DOOR_ENTRY.z, 2);
            await openDoorIfNeeded();
        }
        let aubury = findAubury();
        if (!aubury && !hasFastBank) {
            await walk(AUBURY_INSIDE.x, AUBURY_INSIDE.z, 2);
            await openDoorIfNeeded();
            aubury = findAubury();
        }
        if (!aubury) {
            await waitUntil(s, () => over() || !!findAubury(), { timeoutTicks: 10 });
            aubury = findAubury();
        }
        if (over()) return;
        if (!aubury) throw new Error('Aubury not found in shop');
        const outcome = await waitForTeleport(aubury);
        if (outcome === 'teleported' || over()) return;
        throw new Error('Teleport to essence mine timed out');
    };
    const getClosestRock = () => {
        const p = pos();
        if (!p) return ESSENCE_ROCKS[0]!;
        let best = ESSENCE_ROCKS[0]!;
        let bestFootD = Infinity;
        let bestCornerD = Infinity;
        for (const rock of ESSENCE_ROCKS) {
            const fd = essenceRockFootprintDist(rock, p);
            const cd = dist(rock, p);
            if (fd < bestFootD || (fd === bestFootD && cd < bestCornerD)) {
                bestFootD = fd;
                bestCornerD = cd;
                best = rock;
            }
        }
        return best;
    };
    const getClosestPortal = () => {
        const p = pos();
        if (!p) return EXIT_PORTALS[0]!;
        let best = EXIT_PORTALS[0]!;
        let bestD = Infinity;
        for (const portal of EXIT_PORTALS) {
            const d = dist(portal, p);
            if (d < bestD) {
                bestD = d;
                best = portal;
            }
        }
        return best;
    };
    const isExitPortalLoc = (l: NearbyLoc) => l.id === 2492 || /blankrunestone_exit_portal|portal/i.test(l.name);
    const exitMine = async () => {
        if (!isInMine()) return;
        const first = getClosestPortal();
        if (hasFastBank && typeof s.sdk.sendInteractLoc === 'function') {
            const nearbyPortal = (st()?.nearbyLocs ?? [])
                .filter(l => isExitPortalLoc(l) && l.reachable !== false)
                .sort((a, b) => a.distance - b.distance)[0];
            const targetX = nearbyPortal?.x ?? first.x;
            const targetZ = nearbyPortal?.z ?? first.z;
            const targetId = nearbyPortal?.id ?? 2492;
            const opIndex = nearbyPortal?.optionsWithIndex?.find(o => /use|enter|exit|step/i.test(o.text))?.opIndex ?? 1;
            const reply = await s.sdk.sendInteractLoc(targetX, targetZ, targetId, opIndex);
            if (reply?.success && directLocRouted(reply)) {
                const exited = await waitUntil(s, () => !isInMine() || over(), { timeoutTicks: 25 });
                if (exited && !isInMine()) return;
                if (over()) return;
            }
        }
        const rest = EXIT_PORTALS.filter(p => p !== first).sort((a, b) => dist(a, pos() ?? a) - dist(b, pos() ?? b));
        const portals = [first, ...rest];
        for (const targetPortal of portals.slice(0, 2)) {
            if (!isInMine()) return;
            const walked = await walk(targetPortal.x, targetPortal.z, 5);
            if (!isInMine()) return;
            if (!walked) continue;
            let portalLoc = (st()?.nearbyLocs ?? []).find(l => isExitPortalLoc(l) && dist(targetPortal, l) <= 10);
            if (!portalLoc) {
                await walk(targetPortal.x, targetPortal.z, 2);
                if (!isInMine()) return;
                portalLoc = (st()?.nearbyLocs ?? []).find(l => isExitPortalLoc(l) && dist(targetPortal, l) <= 10);
            }
            if (!portalLoc) {
                await waitUntil(
                    s,
                    () => !isInMine() || !!(st()?.nearbyLocs ?? []).find(l => isExitPortalLoc(l) && dist(targetPortal, l) <= 10),
                    { timeoutTicks: 15 },
                );
                if (!isInMine()) return;
                portalLoc = (st()?.nearbyLocs ?? []).find(l => isExitPortalLoc(l) && dist(targetPortal, l) <= 10);
            }
            if (!portalLoc) continue;
            const opt = portalLoc.optionsWithIndex.find(o => /use|enter|exit|step/i.test(o.text));
            const opIndex = opt?.opIndex ?? (hasFastBank ? 1 : 0);
            await s.sdk.sendInteractLoc(portalLoc.x, portalLoc.z, portalLoc.id, opIndex);
            const exited = await waitUntil(s, () => !isInMine() || over(), { timeoutTicks: 25 });
            if (exited && !isInMine()) return;
            if (over()) break;
        }
        if (!isInMine()) return;
        const locs = (st()?.nearbyLocs ?? []).map(l => `${l.name}#${l.id}@${l.x},${l.z}`).join(';');
        throw new Error(`no essence progress: mine exit incomplete; nearby: ${locs}`);
    };
    const mineEssence = async () => {
        const targetRock = getClosestRock();
        const findRock = () =>
            (st()?.nearbyLocs ?? []).find(
                l => (l.id === 2491 || /blankrunestone|rune essence/i.test(l.name)) && dist(targetRock, l) <= 6 && l.reachable !== false,
            );
        const useKnife = hasFastBank && !hasBestPick() && hasKnifeAndLogs(inv());
        let rockLoc = findRock();
        let preClicked = false;
        if (hasFastBank && !rockLoc && typeof s.sdk.sendInteractLoc === 'function') {
            const directReply = await s.sdk.sendInteractLoc(targetRock.x, targetRock.z, 2491, 1);
            if (directReply?.success && directLocRouted(directReply)) {
                preClicked = true;
            }
        }
        if (!preClicked && !rockLoc) {
            await walk(targetRock.x, targetRock.z, 8, hasFastBank ? () => !!findRock() : undefined);
            rockLoc = findRock();
        } else if (!hasFastBank && dist(targetRock, pos() ?? targetRock) > 10) {
            await walk(targetRock.x, targetRock.z, 8);
            rockLoc = findRock();
        }
        if (useKnife && !preClicked) {
            const pNow = pos();
            if (pNow && !isEssenceKnifeSideTile(targetRock, pNow)) {
                const stand = essenceKnifeStand(targetRock, pNow, essenceMineWalkable);
                await walk(stand.x, stand.z, 0);
                rockLoc ??= findRock();
            }
        }
        if (!preClicked && !rockLoc) {
            await walk(targetRock.x, targetRock.z, 2);
            rockLoc = (st()?.nearbyLocs ?? []).find(
                l => (l.id === 2491 || /blankrunestone|rune essence/i.test(l.name)) && dist(targetRock, l) <= 6,
            );
        }
        if (!preClicked && !rockLoc) throw new Error('Rune essence rock not found in range');
        const clickLoc = preClicked
            ? { x: targetRock.x, z: targetRock.z, id: 2491, opIndex: 1 }
            : {
                x: rockLoc!.x,
                z: rockLoc!.z,
                id: rockLoc!.id,
                opIndex: rockLoc!.optionsWithIndex.find(o => /mine/i.test(o.text))?.opIndex ?? (hasFastBank ? 1 : 0),
            };
        await mineEssenceBatch(s, {
            count: essenceCount,
            full: () => freeSlots() === 0 || essenceCount() >= tripGoal(),
            stop: over,
            busy: () => !!randomEventsOf(s)?.busy(),
            click: () => s.sdk.sendInteractLoc(clickLoc.x, clickLoc.z, clickLoc.id, clickLoc.opIndex),
            gain: n => {
                totalMined += n;
            },
            skipInitialClick: preClicked,
            runeRock: hasFastBank && hasBestPick() && typeof s.sdk.findPath === 'function' ? targetRock : undefined,
            walkable: essenceMineWalkable,
            ...(useKnife && typeof s.direct === 'function'
                ? {
                    knife: {
                        cut: () => knifeCut(inv(), componentId('skill_multi3:make1_a')),
                        loc: clickLoc,
                        direct: (act: KnifeAction) => s.direct!({ ...act, reason: act.reason ?? 'SDK' }),
                        ready: () => !!pos() && isEssenceKnifeSideTile(targetRock, pos()!),
                    },
                }
                : {}),
        });
    };
    const bankLoad = async () => {
        cleanupDeadline = s.tick() + 300;
        try {
            if (isInMine()) await exitMine();
            const needsDeposit = inv().some(i => !PICKAXES.includes(i.id));
            const needsBank = needsDeposit || needTargetObservation() || (moreTrips() && needsPickCheck());
            const p = pos();
            if (!yanille && hasFastBank && needsBank && p && (p.level ?? 0) === 0 && p.worldX >= 3250 && p.worldX <= 3255 && p.worldZ >= 3399 && p.worldZ <= 3404) {
                await openDoorIfNeeded();
            }
            // From Distentor, openBank routes through the guild door to the Yanille booth itself.
            if (yanille) {
                if (over()) throw Error('no essence progress: final bank route incomplete');
            } else if (hasFastBank) {
                if (needsBank && !st()?.bank?.isOpen && !readyForDirectVarrockBank()) {
                    await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2, readyForDirectVarrockBank);
                }
                if (over() || (needsBank && !st()?.bank?.isOpen && !readyForDirectVarrockBank() && dist(ESSENCE_BANK_SPOT, pos() ?? ESSENCE_BANK_SPOT) > 2)) {
                    throw Error('no essence progress: final bank route incomplete');
                }
            } else if (over() || !(await walk(ESSENCE_BANK_SPOT.x, ESSENCE_BANK_SPOT.z, 2))) {
                throw Error('no essence progress: final bank route incomplete');
            }
            if (needsDeposit) {
                await depositEssence();
            } else if (needTargetObservation()) {
                // The bank target needs the bank count before the first trip; a full bank mines nothing.
                await openBank();
                if (!(await waitUntil(s, () => over() || !!s.bankObservation?.(), { timeoutTicks: 10 })) || over()) {
                    throw Error('no essence progress: target bank observation unavailable');
                }
                captureBankItems();
                console.log(`ESSENCE_BANK_TARGET bank=${bankEssence} target=${o.bankTarget}`);
                if (!(moreTrips() && needsPickCheck())) {
                    await action('close-bank', () => s.bot.closeBank());
                    if (!(await waitUntil(s, () => over() || !st()?.bank.isOpen, { timeoutTicks: 5 })) || st()?.bank.isOpen) {
                        throw Error('essence bank close unobserved');
                    }
                }
            }
            if (over() || essenceCount() > 0) throw Error('no essence progress: final load not banked');
            if (moreTrips() && needsPickCheck()) {
                await action('check-pickaxe', checkPickaxe);
            }
            if (moreTrips()) {
                await ensureKnifeAndLogs();
            }
            active();
        } finally {
            cleanupDeadline = undefined;
        }
    };

    try {
        console.log(`ESSENCE_START level=${miningLevel()} xp=${miningXpNow()} cap=${o.cap}`);
        const initialTrips = trips;
        if (!isInMine() && essenceCount() === 0) await maybeBuyShopPickaxe(needsPickCheck());
        if (!isInMine() || freeSlots() === 0) await action('initial-bank-load', bankLoad);
        while (!over() && !targetMet() && (o.maxTrips === undefined || trips - initialTrips < o.maxTrips)) {
            if (freeSlots() === 0 || essenceCount() >= tripGoal()) {
                await action('bank-load', bankLoad);
            } else {
                if (!isInMine()) {
                    await maybeBuyShopPickaxe();
                    await action('teleport', teleportToMine);
                }
                await action('mine', mineEssence);
            }
        }
        if (!ended && !died && !o.stop?.() && (isInMine() || essenceCount() > 0)) {
            console.log('ESSENCE_CLEANUP cap');
            await action('cleanup-bank-load', bankLoad);
        }
    } catch (e) {
        failure = String(e);
        console.error(`ESSENCE_ERROR: ${failure}`);
    } finally {
        off();
    }
    totalMined = totalBanked + essenceCount() - initialEssence;
    observe('return', 'end');
    const targetShort = o.bankTarget !== undefined && !targetMet();
    if (targetShort && !failure) failure = `essence bank target unmet: bank ${bankEssence ?? 'unseen'} of ${o.bankTarget}`;
    return {
        ok: !failure && !died && !ended && !o.stop?.(),
        totalMined,
        totalBanked,
        held: essenceCount(),
        trips,
        died,
        failure: failure || '-',
        ...(o.bankTarget !== undefined ? { bankEssence, bankTarget: o.bankTarget } : {}),
    };
}

// ---------------------------------------------------------------------------
// 5. Lava Maze Escorted Runite Mining (`mining:lava-maze`)
// ---------------------------------------------------------------------------
export type Tile = readonly [number, number];
export type RosterPlayer = [number, string, number, number, number, number];
type EscortFrame = { tick: number; roster: RosterPlayer[]; at: number };
type MeasuredRoute = { p: Tile[]; route: Tile[]; multi: number };

export const BANK: Tile = [3094, 3492];
export const STAGE: Tile = [3060, 3883];
export const CAMP: Tile = [3060, 3885];
export const LAVA_MAZE_RUNITE_ROCKS: readonly { id: number; x: number; z: number; level: number }[] = [
    { id: 2106, x: 3059, z: 3885, level: 0 },
    { id: 2107, x: 3060, z: 3884, level: 0 },
];
export const HEROES_RUNITE_ROCKS: readonly { id: number; x: number; z: number; level: number }[] = [
    { id: 2107, x: 2937, z: 9882, level: 0 },
    { id: 2106, x: 2941, z: 9884, level: 0 },
];
export const RUNITE_ROCK_IDS: readonly number[] = [2106, 2107];

export function selectAvailableRuniteRock(
    nearbyLocs: readonly NearbyLoc[],
    expectedRocks: readonly { id: number; x: number; z: number; level: number }[],
    nearbyPlayers: readonly { name: string; x: number; z: number }[] = [],
    ownNames: ReadonlySet<string> = new Set(),
    exclude?: { x: number; z: number },
): NearbyLoc | undefined {
    const matches = nearbyLocs.filter(
        l =>
            RUNITE_ROCK_IDS.includes(l.id) &&
            l.reachable !== false &&
            expectedRocks.some(r => r.id === l.id && r.x === l.x && r.z === l.z && r.level === l.level) &&
            l.optionsWithIndex.some(o => /^mine$/i.test(o.text)) &&
            !nearbyPlayers.some(p => !ownNames.has(p.name.toLowerCase()) && Math.max(Math.abs(p.x - l.x), Math.abs(p.z - l.z)) <= 1),
    );
    if (!matches.length) return undefined;
    const preferred = exclude ? matches.filter(l => l.x !== exclude.x || l.z !== exclude.z) : matches;
    const pool = preferred.length ? preferred : matches;
    return pool.sort((a, b) => a.distance - b.distance)[0];
}

export type RuniteRockLoc = { id: number; x: number; z: number; level: number; optionsWithIndex: readonly { text: string }[] };

/** Records each Heroes' Guild runite rock as up or depleted; returns how many rock tiles are loaded. */
export function observeHeroesRunite(locs: readonly RuniteRockLoc[], watch: RespawnWatch, tick: number): number {
    let seen = 0;
    for (const r of HEROES_RUNITE_ROCKS) {
        const here = locs.filter(l => l.x === r.x && l.z === r.z && l.level === r.level);
        if (here.length === 0) continue;
        seen++;
        const up = here.some(l => RUNITE_ROCK_IDS.includes(l.id) && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)));
        watch.observe(`${r.x},${r.z}`, up, tick);
    }
    return seen;
}

export function runiteDepletionAction(opts: {
    activeRock?: NearbyLoc;
    fallbackRock?: NearbyLoc;
    heldOre: number;
    targetOre: number;
    wilderness: boolean;
    hasAlternateSite?: boolean;
}): { action: 'mine' | 'switch-rock' | 'bank' | 'rotate-or-hop'; rock?: NearbyLoc } {
    if (opts.heldOre >= opts.targetOre) return { action: 'bank' };
    if (opts.activeRock) return { action: 'mine', rock: opts.activeRock };
    if (opts.fallbackRock) return { action: 'switch-rock', rock: opts.fallbackRock };
    if (opts.heldOre > 0 && opts.wilderness) return { action: 'bank' };
    return { action: 'rotate-or-hop' };
}
const ESCORT_ORE = 451;
const ESCORT_FOOD = 385;
const ESCORT_PICK = 1275;
const MINING_GEMS_SET = new Set([1617, 1619, 1621, 1623]);

const escortDistance = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
function requireEscort(ok: unknown, why: string): asserts ok {
    if (!ok) throw Error(why);
}
const wildernessDepth = (x: number, z: number) => (x >= 2944 && x <= 3391 && z >= 3520 && z <= 6399 ? Math.floor((z - 3520) / 8) + 1 : 0);
const defaultWildernessLevel = (z: number) => (z >= 9920 ? Math.floor((z - 9920) / 8) + 1 : z >= 3520 ? Math.floor((z - 3520) / 8) + 1 : 0);
const defaultAttackable = (me: { z: number; combatLevel: number }, other: { z: number; combatLevel: number }) => {
    const level = Math.min(defaultWildernessLevel(me.z), defaultWildernessLevel(other.z));
    return level > 0 && Math.abs(me.combatLevel - other.combatLevel) <= level;
};
const defaultEscapeStep = (level: number, has: { glory: boolean; teleport: boolean }): 'glory' | 'teleport' | 'run' | 'out' => {
    if (level === 0) return 'out';
    if (has.glory && level <= 30) return 'glory';
    if (has.teleport && level <= 20) return 'teleport';
    return 'run';
};
const defaultHasVarrockTeleport = (
    magic: number,
    inventory: readonly { name: string; count?: number }[],
    equipment: readonly { name: string }[],
): boolean => {
    if (magic < 25) return false;
    const held = (re: RegExp) => countWhere(inventory, i => re.test(i.name));
    const worn = (re: RegExp) => equipment.some(i => re.test(i.name));
    return (
        held(/^law rune$/i) >= 1 &&
        (held(/^air rune$/i) >= 3 || worn(/staff of air|air battlestaff|mystic air staff/i)) &&
        (held(/^fire rune$/i) >= 1 || worn(/staff of fire|fire battlestaff|mystic fire staff/i))
    );
};

export function corridorThreat(roster: RosterPlayer[], own: Set<string>, corridor: readonly Tile[], combat: number) {
    return roster.find(
        ([, name, x, z, plane, level]) =>
            !own.has(name.toLowerCase()) &&
            plane === 0 &&
            corridor.some(t => {
                const limit = Math.min(wildernessDepth(x, z), wildernessDepth(...t));
                return limit > 0 && escortDistance([x, z], t) <= 30 && Math.abs(level - combat) <= limit;
            }),
    );
}

export class RosterEvidence {
    private frame?: EscortFrame;
    failure?: string;
    accept(value: unknown, at = Date.now()) {
        const v = value as { t?: string; k?: number; p?: RosterPlayer[] };
        if (v?.t !== 'roster') return;
        const valid =
            Number.isSafeInteger(v.k) &&
            Array.isArray(v.p) &&
            v.p.every(
                p =>
                    Array.isArray(p) &&
                    p.length === 6 &&
                    Number.isSafeInteger(p[0]) &&
                    typeof p[1] === 'string' &&
                    p[1].length > 0 &&
                    p.slice(2).every(Number.isSafeInteger) &&
                    p[4] >= 0 &&
                    p[4] <= 3 &&
                    p[5] >= 3 &&
                    p[5] <= 126,
            ) &&
            new Set(v.p.map(p => p[1].toLowerCase())).size === v.p.length;
        if (!valid) {
            this.failure ??= 'Malformed roster';
            return;
        }
        if (this.frame && (v.k !== this.frame.tick + 10 || at - this.frame.at >= 10000)) {
            this.failure ??= 'Roster frame gap';
        }
        this.frame = { tick: v.k!, roster: v.p!, at };
    }
    fresh(now = Date.now()): EscortFrame | undefined {
        if (this.frame && now - this.frame.at >= 10000) this.failure ??= 'Stale roster';
        return this.failure ? undefined : this.frame;
    }
}

type EntryParticipant = { name: string; player: { worldX: number; worldZ: number; level: number; combatLevel?: number } | undefined | null };

export function entryRosterReady(frame: EscortFrame | undefined, participants: readonly EntryParticipant[]) {
    return (
        !!frame &&
        participants.length === 2 &&
        participants.every(
            ({ name, player: p }) =>
                p?.level === 0 &&
                escortDistance([p.worldX, p.worldZ], BANK) === 0 &&
                frame.roster.some(
                    row =>
                        row[1].toLowerCase() === name.toLowerCase() &&
                        row[2] === p.worldX &&
                        row[3] === p.worldZ &&
                        row[4] === p.level &&
                        row[5] === p.combatLevel,
                ),
        )
    );
}

export async function waitForRosterEntry(
    s: TickSource,
    read: () => EscortFrame | undefined,
    participants: () => readonly EntryParticipant[],
    refused: () => boolean,
) {
    const ready = () => entryRosterReady(read(), participants());
    return (await waitUntil(s, () => refused() || ready(), { timeoutTicks: 40 })) && !refused() && ready();
}

export function stageRelease(escort: string, miner: string, escortCombat = 75, minerCombat = 29) {
    let previous: number | undefined;
    let frames = 0;
    return (frame: EscortFrame | undefined, localReady: boolean) => {
        const at = (name: string, t: Tile, combat: number) =>
            frame?.roster.some(
                p => p[1].toLowerCase() === name.toLowerCase() && p[4] === 0 && p[5] === combat && escortDistance([p[2], p[3]], t) === 0,
            );
        if (!frame || !localReady || !at(escort, STAGE, escortCombat) || !at(miner, BANK, minerCombat)) {
            frames = 0;
            previous = undefined;
            return false;
        }
        if (frame.tick !== previous) {
            frames = previous === undefined || frame.tick === previous + 10 ? frames + 1 : 1;
            previous = frame.tick;
        }
        return frames >= 3;
    };
}

export function selectInboundRecovery(from: Tile, inbound: readonly Tile[]): number {
    let bestSouth = -1;
    let bestSouthDist = Infinity;
    let bestAny = 0;
    let bestAnyDist = Infinity;
    for (let i = 0; i < inbound.length; i++) {
        const t = inbound[i]!;
        const d = escortDistance(from, t);
        if (t[1] <= from[1] + 2 && d < bestSouthDist) {
            bestSouth = i;
            bestSouthDist = d;
        }
        if (d < bestAnyDist) {
            bestAny = i;
            bestAnyDist = d;
        }
    }
    return bestSouth >= 0 ? bestSouth : bestAny;
}

export function retreatOrTeleportPlan(
    opts: {
        tile: Tile;
        magic: number;
        inventory: readonly { name: string; count?: number }[];
        equipment: readonly { name: string }[];
    },
    deps?: Pick<GatherExternalDeps, 'hasVarrockTeleport' | 'escapeStep'>,
): 'out' | 'glory' | 'teleport' | 'run' {
    const level = wildernessDepth(opts.tile[0], opts.tile[1]);
    if (level === 0) return 'out';
    const gloryRe = /^amulet of glory\([1-4]\)$/i;
    const hasGlory = opts.inventory.some(i => gloryRe.test(i.name)) || opts.equipment.some(e => gloryRe.test(e.name));
    const hasTele = (deps?.hasVarrockTeleport ?? defaultHasVarrockTeleport)(opts.magic, opts.inventory, opts.equipment);
    return (deps?.escapeStep ?? defaultEscapeStep)(level, { glory: hasGlory, teleport: hasTele });
}

// Confirm real PvP provocation before retaliating: facing alone fires on Follow/Trade/walk-up before ~set_pk_vars.
export function escortProvokedByThreat(
    escortSlot: number | undefined,
    escortTick: number,
    foe: { index: number; combatTargetType?: string; combatTargetIndex?: number; faceEntity?: number },
    combatEvents: readonly { type: string; sourceType?: string; sourceIndex?: number; targetType?: string; tick: number }[] = [],
): boolean {
    if (escortSlot === undefined) return false;
    const targetingEscort =
        (foe.combatTargetType === 'player' && foe.combatTargetIndex === escortSlot) ||
        foe.faceEntity === 32768 + escortSlot;
    if (!targetingEscort) return false;
    return combatEvents.some(
        e =>
            e.type === 'damage_taken' &&
            e.sourceType === 'other_player' &&
            e.sourceIndex === foe.index &&
            (e.targetType === undefined || e.targetType === 'player') &&
            e.tick >= escortTick - 8,
    );
}

export function escortInterceptDecision(
    opts: {
        escortTile: Tile;
        escortCombat: number;
        threat: { name: string; x: number; z: number; combatLevel: number; attackingSelf?: boolean };
        hasWeapon: boolean;
        hasFood: boolean;
        prayerPoints: number;
        neverSkull?: boolean;
    },
    deps?: Pick<GatherExternalDeps, 'attackable'>,
): { action: 'intercept' | 'screen-retreat'; reason: string } {
    if (opts.neverSkull && opts.threat.attackingSelf !== true) {
        return {
            action: 'screen-retreat',
            reason: `never-skull guard refuses to initiate on non-aggressor ${opts.threat.name} (combat ${opts.threat.combatLevel})`,
        };
    }
    const canHit = (deps?.attackable ?? defaultAttackable)(
        { z: opts.escortTile[1], combatLevel: opts.escortCombat },
        { z: opts.threat.z, combatLevel: opts.threat.combatLevel },
    );
    const d = escortDistance(opts.escortTile, [opts.threat.x, opts.threat.z]);
    if (canHit && d <= 12 && opts.hasWeapon && opts.hasFood && opts.prayerPoints >= 10 && opts.threat.combatLevel <= opts.escortCombat + 5) {
        return { action: 'intercept', reason: `escort intercepts ${opts.threat.name} (combat ${opts.threat.combatLevel}) at ${d} tiles` };
    }
    return { action: 'screen-retreat', reason: `retreat from ${opts.threat.name} (combat ${opts.threat.combatLevel}) at ${d} tiles` };
}

export function readEscortRoute() {
    const r = JSON.parse(readFileSync(resolve(ROOT, 'scripts/lava-maze-escort-route.json'), 'utf8')) as {
        out: MeasuredRoute;
        back: MeasuredRoute;
    };
    const zones = new Set(readFileSync(resolve(CONTENT, 'maps/multiway.csv'), 'utf8').split(/\r?\n/));
    const multi = (t: Tile) => zones.has([0, t[0] >> 6, t[1] >> 6, t[0] & 56, t[1] & 56].join('_'));
    for (const [path, start, end] of [
        [r.out, BANK, STAGE],
        [r.back, STAGE, BANK],
    ] as const) {
        requireEscort(
            path?.p?.length === 453 && escortDistance(path.p[0]!, start) === 0 && escortDistance(path.p.at(-1)!, end) === 0,
            'Measured route endpoints differ',
        );
        requireEscort(
            path.p.every((t, i) => t.length === 2 && t.every(Number.isSafeInteger) && (i === 0 || escortDistance(path.p[i - 1]!, t) === 1)),
            'Measured route has a gap',
        );
        requireEscort(path.p.filter(multi).length === 40 && path.multi === 40, 'Measured multi transit differs');
    }
    requireEscort([STAGE, CAMP, [3059, 3885] as Tile, [3060, 3884] as Tile].every(t => !multi(t)), 'Stage and rocks must be singles');
    const points = (rt: MeasuredRoute) => {
        const turns = new Set(rt.route.filter(t => t[1] >= 3860).map(t => t.join(',')));
        return rt.p.filter((t, i) => i % 8 === 0 || i === rt.p.length - 1 || turns.has(t.join(',')));
    };
    return {
        ...r,
        multiTiles: 40,
        outbound: points(r.out),
        inbound: points(r.back),
        corridor: [...r.out.p, ...r.back.p, CAMP, [3060, 3884], [3059, 3885]] as Tile[],
    };
}

function radar(url: string) {
    const evidence = new RosterEvidence();
    const socket = new WebSocket(url);
    const feed = new RosterFeed();
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    socket.addEventListener('open', () => {
        socket.send(JSON.stringify({ t: 'roster', on: true }));
        heartbeat = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: 'ping' }));
        }, 30000);
    });
    socket.addEventListener('message', ({ data }) => {
        try {
            evidence.accept(feed.expand(JSON.parse(String(data))));
        } catch {
            evidence.failure ??= 'Invalid roster JSON';
        }
    });
    socket.addEventListener('close', () => {
        evidence.failure ??= 'Roster socket closed';
        if (heartbeat) clearInterval(heartbeat);
    });
    socket.addEventListener('error', () => {
        evidence.failure ??= 'Roster socket failed';
    });
    return {
        evidence,
        fresh: () => (socket.readyState === WebSocket.OPEN ? evidence.fresh() : undefined),
        close: () => {
            if (heartbeat) clearInterval(heartbeat);
            socket.close();
        },
    };
}

export async function alignAtBank(walker: PathDeps, refused: () => boolean) {
    let stopped = false;
    const stop = () => {
        const p = walker.pos();
        stopped = stopped || refused() || !p || p.level !== 0 || escortDistance([p.x, p.z], BANK) > 3;
        return stopped;
    };
    if (stop()) return false;
    const result = await walkPath(walker, [{ x: BANK[0], z: BANK[1], tol: 0 }], { maxTicks: 12, idleMs: 8000, stop });
    const p = walker.pos();
    return !stop() && result.ok && !!p && p.level === 0 && p.x === BANK[0] && p.z === BANK[1];
}

export async function runEscortedOre(
    names: readonly string[],
    cap = Number(process.env.CAP ?? 1800),
    deps?: GatherExternalDeps,
) {
    requireEscort(
        names.length === 2 && names.every(n => /^[a-z0-9]{1,12}$/i.test(n)) && names[0]!.toLowerCase() !== names[1]!.toLowerCase(),
        'Two distinct owned accounts required',
    );
    requireEscort(Number.isSafeInteger(cap) && cap >= 1 && cap <= 6000 && Number(process.env.MAX_ORE ?? 1) === 1, 'One ore and a finite tick cap required');
    const servers = names.map(n => serverFromEnv(readFileSync(resolveBotEnvPath(n, ROOT), 'utf8')));
    requireEscort(servers[0] === servers[1], 'Participant servers differ');
    const local = /^127\.0\.0\.1:\d+$/.test(servers[0]!);
    if (!local) {
        const controllerRunId = process.env.FLEET_RUN_ID || process.env.COORDINATOR_RUN_ID;
        const participants = JSON.parse(process.env.COORDINATOR_PARTICIPANTS ?? 'null');
        requireEscort(
            controllerRunId &&
                Array.isArray(participants) &&
                participants.length === 2 &&
                names.every(n => participants.some((p: string) => p.toLowerCase() === n.toLowerCase())),
            'Composed controller ownership required',
        );
        requireEscort(process.env.STANDING !== '1', 'Standing repeat is not this pilot');
    }
    const fixtureFeed = process.env.LAVA_ESCORT_ROSTER_URL;
    if (fixtureFeed) {
        requireEscort(
            local && /^ws:\/\/127\.0\.0\.1:\d+\/worldfeed$/.test(fixtureFeed) && process.env.DEMO_OK !== '1',
            'Fixture roster requires loopback accounts',
        );
    }
    const holdPaths = ['all', 'swarm', 'coordinator'].map(n => resolve(ROOT, '.practice/stop-' + n));
    const holdState = () => JSON.stringify(holdPaths.map(p => (existsSync(p) ? readFileSync(p, 'utf8') : null)));
    const fixtureHolds = process.env.LAVA_ESCORT_HOLDS;
    if (fixtureHolds !== undefined) requireEscort(local && fixtureFeed && fixtureHolds === holdState(), 'Loopback hold snapshot differs');
    const stop = () =>
        (local && fixtureHolds !== undefined
            ? fixtureHolds !== holdState()
            : holdPaths.some(p => existsSync(p)) || names.some(n => isStopFilePresent(n, [resolve(ROOT, '.practice/stop-lava-maze-escorted-ore')])));
    const route = readEscortRoute();
    const own = new Set(names.map(n => n.toLowerCase()));
    const sessions: Session[] = [];
    const offs: (() => void)[] = [];
    const faults = new Map<Session, string>();
    const report = {
        mined: 0,
        banked: 0,
        released: false,
        stage: undefined as undefined | { tick: number; hp: number; prayer: number; frames: number },
        rocks: [] as { tick: number; x: number; z: number; id: number }[],
        attempts: [] as Awaited<ReturnType<typeof mineRock>>[],
        actors: [] as {
            name: string;
            ticks: number;
            wallMs: number;
            foodUsed: number;
            hpStart: number;
            hpMin: number;
            hpEnd: number;
            prayerStart: number;
            prayerEnd: number;
            position: Tile | undefined;
        }[],
    };
    let feed: ReturnType<typeof radar> | undefined;
    let failure: string | undefined;
    let abort: string | undefined;
    let holding = false;
    let escort: Session | undefined;
    let miner: Session | undefined;
    let previousEscortHp = 0;
    let meleeProtectAt = -10;
    const starts = new Map<
        Session,
        { tick: number; wall: number; hp: number; min: number; prayer: number; food: number; inventory: Record<number, number>; equipment: string }
    >();
    const walkers = new Map<Session, Awaited<ReturnType<typeof sessionWalker>>>();
    const lastTicks = new Map<Session, number>();
    const player = (s: Session) => s.sdk.getState()?.player;
    const tile = (s: Session): Tile | undefined => {
        const p = player(s);
        return p?.level === 0 ? [p.worldX, p.worldZ] : undefined;
    };
    const at = (s: Session, t: Tile) => {
        const p = tile(s);
        return !!p && escortDistance(p, t) === 0;
    };
    const atEdgeville = (s: Session) => {
        const p = tile(s);
        return !!p && escortDistance(p, BANK) <= 3;
    };
    const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
    const hp = (s: Session) => player(s)?.hp ?? 0;
    const prayer = (s: Session) => s.sdk.getPrayerState()?.prayerPoints ?? 0;
    const alive = (s: Session) => !!tile(s) && hp(s) > 0 && !player(s)?.isDead;
    const totals = (items: readonly { id: number; count: number }[]) =>
        items.reduce<Record<number, number>>((a, i) => {
            a[i.id] = (a[i.id] ?? 0) + i.count;
            return a;
        }, {});
    const began = Date.now();
    const limits = () =>
        stop() ||
        sessions.some(s => faults.has(s) || !alive(s) || Date.now() - (lastTicks.get(s) ?? 0) > 10000 || s.tick() - starts.get(s)!.tick >= cap) ||
        Date.now() - began > 12 * 60 * 1000;
    const protectedEscort = () => !!escort && escort.sdk.isPrayerActive('protect_items') && prayer(escort) >= 10;
    const checkOutbound = (entering = false) => {
        if (abort) return true;
        const frame = feed?.fresh();
        if (limits()) abort = 'Account, stop or budget gate failed';
        else if (feed?.evidence.failure) abort = feed.evidence.failure;
        else if (!frame && !entering) abort = 'Fresh roster unavailable';
        else if (
            !entering &&
            frame &&
            !sessions.every(s => frame.roster.some(p => p[1].toLowerCase() === s.name.toLowerCase() && p[4] === 0 && p[5] === player(s)?.combatLevel))
        ) {
            abort = 'Participant roster evidence missing';
        } else if (!protectedEscort()) abort = 'Escort prayer reserve lost';
        else if (frame && sessions.some(s => corridorThreat(frame.roster, own, route.corridor, player(s)!.combatLevel!))) {
            abort = 'Full corridor threat';
        } else if (
            sessions.some(s =>
                (s.sdk.getState()?.nearbyPlayers ?? []).some(
                    p =>
                        !own.has(p.name.toLowerCase()) &&
                        (!Number.isSafeInteger(p.combatLevel) || !!corridorThreat([[p.index, p.name, p.x, p.z, 0, p.combatLevel]], own, route.corridor, player(s)!.combatLevel!)),
                ),
            )
        ) {
            abort = 'Local player threat';
        } else if (
            holding &&
            (!escort ||
                !at(escort, STAGE) ||
                hp(escort) < previousEscortHp ||
                (report.released &&
                    !frame?.roster.some(
                        p => p[1].toLowerCase() === escort!.name.toLowerCase() && p[4] === 0 && p[2] === STAGE[0] && p[3] === STAGE[1],
                    )))
        ) {
            abort = 'Escort stage or HP changed';
        }
        if (holding && escort) previousEscortHp = hp(escort);
        return !!abort;
    };
    const heal = async (s: Session) => {
        if (hp(s) > (s === escort ? 46 : 24) || hp(s) >= (player(s)?.maxHp ?? hp(s))) return;
        const food = held(s, ESCORT_FOOD);
        const before = hp(s);
        requireEscort(food > 0, 'Retreat food exhausted ' + s.name);
        await s.bot.eatFood(/^shark$/i);
        requireEscort(await waitUntil(s, () => held(s, ESCORT_FOOD) === food - 1 && hp(s) > before, { timeoutTicks: 8 }), 'Food effect unconfirmed ' + s.name);
    };
    const move = async (s: Session, points: readonly Tile[], retreat = false, expired = () => false) => {
        for (const t of points) {
            requireEscort(alive(s) && !expired(), 'Account or retreat budget failed ' + s.name);
            if (at(s, t)) continue;
            if (retreat) await heal(s);
            else {
                requireEscort(!checkOutbound(), abort ?? 'Outbound refused');
                await heal(s);
                requireEscort(!checkOutbound(), abort ?? 'Outbound refused');
            }
            const result = await walkPath(walkers.get(s)!, [{ x: t[0], z: t[1], tol: 0 }], {
                maxTicks: 40,
                idleMs: 8000,
                stop: () => !alive(s) || expired() || (!retreat && checkOutbound()),
            });
            requireEscort(result.ok && at(s, t), 'Waypoint unconfirmed ' + s.name + ' ' + t.join(',') + ' ' + result.detail);
        }
    };
    const home = async (s: Session) => {
        if (at(s, BANK)) return;
        const from = tile(s);
        requireEscort(from, 'Retreat position unknown ' + s.name);
        if (process.env.LAVA_ESCORT_TELE_RETREAT === '1') {
            for (let tryTele = 0; tryTele < 6; tryTele++) {
                const cur = tile(s);
                if (!cur || wildernessDepth(cur[0], cur[1]) === 0) break;
                const magic = s.sdk.getSkill('Magic')?.level ?? 1;
                const step = retreatOrTeleportPlan(
                    { tile: cur, magic, inventory: s.sdk.getInventory(), equipment: s.sdk.getEquipment() },
                    deps,
                );
                if (step === 'run' || step === 'out') break;
                if (step === 'glory') {
                    const gloryRe = /^amulet of glory\([1-4]\)$/i;
                    const packed = s.sdk.getInventory().find(i => gloryRe.test(i.name));
                    const worn = s.sdk.getEquipment().find(e => gloryRe.test(e.name));
                    if (!packed && worn) {
                        if (s.sdk.getInventory().length >= 28) await heal(s);
                        await s.sdk.sendUseEquipmentItem?.(worn.slot, 1);
                        await waitUntil(s, () => false, { timeoutTicks: 1 });
                        continue;
                    }
                    if (packed) {
                        const op = packed.optionsWithIndex?.find(o => /^rub$/i.test(o.text));
                        await s.sdk.sendUseItem(packed.slot, op?.opIndex ?? 4);
                        await waitUntil(s, () => !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 5 });
                        await s.sdk.clickDialogByText(/^Edgeville/i);
                        await waitUntil(s, () => !tile(s) || wildernessDepth(tile(s)![0], tile(s)![1]) === 0, { timeoutTicks: 6 });
                    }
                } else if (step === 'teleport') {
                    await s.sdk.sendClickComponent(componentId('magic:varrock_teleport'));
                    await waitUntil(s, () => !tile(s) || wildernessDepth(tile(s)![0], tile(s)![1]) === 0, { timeoutTicks: 6 });
                }
            }
            const postTele = tile(s);
            if (postTele && wildernessDepth(postTele[0], postTele[1]) === 0) {
                await walkPath(walkers.get(s)!, [{ x: BANK[0], z: BANK[1], tol: 0 }], { maxTicks: 180, idleMs: 8000 });
                if (at(s, BANK) && alive(s)) return;
            }
        }
        const near = selectInboundRecovery(from, route.inbound);
        const start = s.tick();
        const wall = Date.now();
        await move(s, route.inbound.slice(near), true, () => s.tick() - start >= 650 || Date.now() - wall >= 300000);
        requireEscort(at(s, BANK) && alive(s), 'Safe bank return unconfirmed ' + s.name);
    };

    try {
        requireEscort(!stop(), 'Owner hold present');
        const viaCli = process.argv[2]?.toLowerCase() === names[0]!.toLowerCase();
        const workScript = viaCli && process.argv[1] ? process.argv[1] : deps?.workScript;
        const workRecord = workScript
            ? {
                  script: workScript,
                  argv: viaCli ? process.argv.slice(2) : [names[0]!, 'gather', 'mining', 'lava-maze', ...names.slice(1), `CAP=${cap}`],
                  workArgs: viaCli ? process.argv.slice(3) : ['gather', 'mining', 'lava-maze', ...names.slice(1), `CAP=${cap}`],
                  env: { ...process.env },
              }
            : undefined;
        for (const name of names) {
            requireEscort(!stop(), 'Owner hold before login');
            const fault = async (s: Session, d: string) => {
                faults.set(s, d);
                abort ??= name + ': ' + d;
            };
            const s = await openBot(name, { onStop: fault, onSessionEnd: fault, ...(workRecord ? { record: workRecord } : {}) });
            sessions.push(s);
            starts.set(s, { tick: s.tick(), wall: Date.now(), hp: hp(s), min: hp(s), prayer: prayer(s), food: held(s, ESCORT_FOOD), inventory: {}, equipment: '' });
            lastTicks.set(s, Date.now());
            offs.push(
                s.onTick(() => {
                    lastTicks.set(s, Date.now());
                    const initial = starts.get(s)!;
                    initial.min = Math.min(initial.min, hp(s));
                    if (
                        holding &&
                        s === escort &&
                        !s.sdk.isPrayerActive('protect_from_melee') &&
                        prayer(s) >= 10 &&
                        s.tick() - meleeProtectAt >= 2 &&
                        (s.sdk.getState()?.nearbyNpcs ?? []).some(n => n.distance <= 3 && n.targetIndex >= 32768)
                    ) {
                        meleeProtectAt = s.tick();
                        void s.sdk.sendTogglePrayer('protect_from_melee');
                    }
                    if (holding && s === escort && hp(s) < previousEscortHp) abort ??= 'Escort HP dropped';
                    if (holding && s === escort) previousEscortHp = hp(s);
                    if (holding) checkOutbound();
                }),
            );
            requireEscort(await waitUntil(s, () => alive(s), { timeoutTicks: 20 }), 'Alive session required ' + name);
            if (process.env.WALK_TO_EDGEVILLE === '1' && !atEdgeville(s)) {
                const world = await getWorld();
                const ac = new AbortController();
                const timer = setInterval(() => { if (limits()) ac.abort('limits'); }, 500);
                let moved;
                try {
                    moved = await goTo(s, world, { x: BANK[0], z: BANK[1], level: 0 }, accountOf(s), { signal: ac.signal });
                } finally {
                    clearInterval(timer);
                }
                requireEscort(moved.ok, 'Edgeville walk failed ' + name + (moved.ok ? '' : ': ' + moved.detail));
            }
            requireEscort(await waitUntil(s, () => atEdgeville(s) && alive(s), { timeoutTicks: 20 }), 'Observed Edgeville entry required ' + name);
            if (s.sdk.getState()?.autoRetaliateEnabled === true) await s.sdk.sendClickComponent(151);
            requireEscort(await waitUntil(s, () => s.sdk.getState()?.autoRetaliateEnabled === false, { timeoutTicks: 8 }), 'Auto retaliation remains active ' + name);
            walkers.set(s, await sessionWalker(s));
            if (!at(s, BANK)) {
                requireEscort((await alignAtBank(walkers.get(s)!, limits)) && at(s, BANK), 'Edgeville route start unconfirmed ' + name);
            }
        }
        [escort, miner] = sessions;
        const wantEscortCombat = process.env.ESCORT_COMBAT === 'any' ? null : Number(process.env.ESCORT_COMBAT ?? 75);
        const wantMinerCombat = process.env.MINER_COMBAT === 'any' ? null : Number(process.env.MINER_COMBAT ?? 29);
        const escortCombat = player(escort!)?.combatLevel ?? 0;
        const minerCombat = player(miner!)?.combatLevel ?? 0;
        requireEscort(
            (wantEscortCombat === null || escortCombat === wantEscortCombat) && (wantMinerCombat === null || minerCombat === wantMinerCombat),
            `Expected combat${wantEscortCombat ?? 'any'} escort and combat${wantMinerCombat ?? 'any'} miner`,
        );
        requireEscort((miner!.sdk.getSkill('Mining')?.baseLevel ?? 0) >= 85 && hp(miner!) >= 30 && hp(escort!) >= 47, 'Mining or HP prerequisite missing');
        requireEscort(held(miner!, ESCORT_ORE) === 0, 'Miner must start without carried Runite');
        let bankBaseline = 0;
        for (const s of sessions) {
            requireEscort(!limits(), 'Entry stopped');
            await ensureBankOpen(s as any, { targetBank: { x: BANK[0], z: BANK[1], level: 0 }, boundsRadius: 4, requireObservation: true, stop: limits });
            requireEscort(await waitUntil(s, () => !!s.bankObservation?.(), { timeoutTicks: 14 }), 'Fresh bank observation missing ' + s.name);
            if (s === miner) {
                bankBaseline = countById(s.bankObservation!()!.items, ESCORT_ORE);
                requireEscort(bankBaseline === Number(process.env.EXPECTED_BANK_ORE ?? 57), 'Miner bank baseline differs');
            }
            for (const [id, re, want] of [[ESCORT_FOOD, /^shark$/i, 4], ...(s === miner ? ([[ESCORT_PICK, /^rune pickaxe$/i, 1]] as const) : [])] as const) {
                const missing = want - held(s, id);
                if (missing <= 0) continue;
                requireEscort(s.bankObservation!()!.items.some(i => i.id === id && i.count >= missing), 'Missing owned supply ' + id + ' ' + s.name);
                await withdrawFast(s, re, missing, { asNote: false });
                requireEscort(await waitUntil(s, () => held(s, id) >= want, { timeoutTicks: 10 }), 'Supply withdrawal unconfirmed ' + s.name);
            }
            await s.bot.closeBank();
            const initial = starts.get(s)!;
            initial.food = held(s, ESCORT_FOOD);
            initial.inventory = totals(s.sdk.getInventory());
            initial.equipment = JSON.stringify(s.sdk.getEquipment());
        }
        requireEscort(held(miner!, ESCORT_PICK) === 1 && held(miner!, ESCORT_FOOD) >= 4 && held(escort!, ESCORT_FOOD) >= 4, 'Observed kit missing');
        if (!escort!.sdk.isPrayerActive('protect_items')) await escort!.bot.activatePrayer('protect_items');
        requireEscort(await waitUntil(escort!, protectedEscort, { timeoutTicks: 8 }), 'Protect Item or ten-Prayer reserve missing');
        for (const s of sessions) {
            requireEscort((await alignAtBank(walkers.get(s)!, () => !!abort || limits())) && at(s, BANK), 'Post-bank stage unconfirmed ' + s.name);
        }
        requireEscort(sessions.every(s => at(s, BANK) && alive(s)), 'Exact participant bank staging unconfirmed');
        feed = radar(fixtureFeed ?? gameDialAddress(`${local ? 'ws' : 'wss'}://${servers[0]}/worldfeed`));
        requireEscort(
            await waitForRosterEntry(miner!, () => feed!.fresh(), () => sessions.map(s => ({ name: s.name, player: player(s) })), () => checkOutbound(true)),
            abort ?? 'Participant roster unavailable before departure',
        );
        requireEscort(!checkOutbound(), abort ?? 'Departure refused');
        await move(escort!, route.outbound);
        requireEscort(at(escort!, STAGE), 'Exact escort stage unconfirmed');
        holding = true;
        previousEscortHp = hp(escort!);
        const release = stageRelease(escort!.name, miner!.name, escortCombat, minerCombat);
        requireEscort(
            (await waitUntil(miner!, () => checkOutbound() || release(feed!.fresh(), at(miner!, BANK) && at(escort!, STAGE)), { timeoutTicks: 45 })) &&
                !checkOutbound() &&
                release(feed.fresh(), at(miner!, BANK) && at(escort!, STAGE)),
            'Three fresh stage frames unconfirmed',
        );
        report.stage = { tick: feed.fresh()!.tick, hp: hp(escort!), prayer: prayer(escort!), frames: 3 };
        report.released = true;
        await move(miner!, [...route.outbound, CAMP]);
        const rock = () =>
            miner!.sdk
                .getState()
                ?.nearbyLocs.find(
                    l =>
                        l.level === 0 &&
                        [2106, 2107].includes(l.id) &&
                        ((l.x === 3059 && l.z === 3885) || (l.x === 3060 && l.z === 3884)) &&
                        l.reachable !== false &&
                        l.optionsWithIndex.some(o => /^mine$/i.test(o.text)),
                );
        requireEscort(
            (await waitUntil(miner!, () => checkOutbound() || !!rock(), { timeoutTicks: 120 })) && !checkOutbound() && rock(),
            'Counted Runite rock unavailable',
        );
        const startXp = miner!.sdk.getSkillXp('mining') ?? 0;
        const start = miner!.tick();
        const mineTicks = Math.max(25, Math.min(600, Number(process.env.MINE_TICKS ?? 210)));
        for (let i = 0; i < Math.ceil(mineTicks / 25) + 1 && miner!.tick() - start < mineTicks && held(miner!, ESCORT_ORE) === 0; i++) {
            requireEscort(!checkOutbound(), abort ?? 'Mining stopped');
            await heal(miner!);
            const loc = rock();
            if (!loc) break;
            report.rocks.push({ tick: miner!.tick(), x: loc.x, z: loc.z, id: loc.id });
            report.attempts.push(await mineRock(miner!, loc, () => checkOutbound() || held(miner!, ESCORT_ORE) >= 1, Math.min(25, mineTicks - (miner!.tick() - start)), /^runite ore$/i));
        }
        requireEscort(
            await waitUntil(miner!, () => held(miner!, ESCORT_ORE) === 1 && (miner!.sdk.getSkillXp('mining') ?? 0) > startXp, { timeoutTicks: 2 }),
            'Exactly one new ore and Mining XP required',
        );
        report.mined = 1;
        await home(miner!);
        holding = false;
        await home(escort!);
        requireEscort(!abort && !stop(), 'Pilot interrupted ' + abort);
        await ensureBankOpen(miner! as any, { targetBank: { x: BANK[0], z: BANK[1], level: 0 }, boundsRadius: 4, requireObservation: true, stop });
        requireEscort(await waitUntil(miner!, () => !!miner!.bankObservation?.(), { timeoutTicks: 14 }), 'Return bank unavailable');
        requireEscort(held(miner!, ESCORT_ORE) === 1, 'New carried ore differs before deposit');
        report.banked = await depositObserved(miner!, { id: ESCORT_ORE, name: 'Runite ore' });
        requireEscort(
            report.banked === 1 && held(miner!, ESCORT_ORE) === 0 && countById(miner!.bankObservation!()!.items, ESCORT_ORE) === bankBaseline + 1,
            'Exact bank credit unconfirmed',
        );
        await miner!.bot.closeBank();
        requireEscort((await alignAtBank(walkers.get(miner!)!, () => !!abort || limits())) && at(miner!, BANK), 'Post-deposit bank position unconfirmed');
        for (const s of sessions) {
            const initial = starts.get(s)!;
            const after = totals(s.sdk.getInventory());
            requireEscort(at(s, BANK) && alive(s), 'Safe return unconfirmed ' + s.name);
            requireEscort(
                JSON.stringify(s.sdk.getEquipment()) === initial.equipment &&
                    Object.keys({ ...initial.inventory, ...after }).every(
                        id =>
                            Number(id) === ESCORT_FOOD ||
                            Number(id) === ESCORT_ORE ||
                            (s === miner && MINING_GEMS_SET.has(Number(id))
                                ? (after[Number(id)] ?? 0) >= (initial.inventory[Number(id)] ?? 0)
                                : (initial.inventory[Number(id)] ?? 0) === (after[Number(id)] ?? 0)),
                    ),
                'Unrelated carried assets differ ' + s.name,
            );
        }
    } catch (error) {
        failure = String(error);
        holding = false;
        const escortWork = async () => {
            if (process.env.LAVA_ESCORT_DEFEND === '1' && escort && walkers.has(escort) && alive(escort) && miner) {
                const et = tile(escort);
                const localFoe = (escort.sdk.getState()?.nearbyPlayers ?? []).find(p => !own.has(p.name.toLowerCase()));
                if (et && localFoe) {
                    if (!deps?.kitFrom || !deps?.fightPlayer || !deps?.defaultSpec) {
                        throw Error('LAVA_ESCORT_DEFEND requires deps.kitFrom, deps.defaultSpec, deps.fightPlayer');
                    }
                    const kit = deps.kitFrom(escort.sdk.getEquipment(), escort.sdk.getInventory());
                    const escortState = escort.sdk.getState();
                    const escortSlot = (escort.client as { selfSlot?: number } | undefined)?.selfSlot;
                    const rawFace = (escort.client as { players?: Record<number, { faceEntity?: number }> } | undefined)?.players?.[localFoe.index]?.faceEntity;
                    const attackingSelf = escortProvokedByThreat(
                        escortSlot,
                        escort.tick(),
                        {
                            index: localFoe.index,
                            combatTargetType: localFoe.combatTargetType,
                            combatTargetIndex: localFoe.combatTargetIndex,
                            faceEntity: rawFace,
                        },
                        escortState?.combatEvents ?? [],
                    );
                    const decision = escortInterceptDecision(
                        {
                            escortTile: et,
                            escortCombat: player(escort)?.combatLevel ?? 75,
                            threat: { name: localFoe.name, x: localFoe.x, z: localFoe.z, combatLevel: localFoe.combatLevel, attackingSelf },
                            hasWeapon: Boolean(kit.melee?.length || kit.ranged?.length || kit.magic?.length),
                            hasFood: held(escort, ESCORT_FOOD) > 0,
                            prayerPoints: prayer(escort),
                            neverSkull: process.env.LAVA_ESCORT_ALLOW_SKULL !== '1',
                        },
                        deps,
                    );
                    if (decision.action === 'intercept') {
                        await deps
                            .fightPlayer(escort, localFoe.name, {
                                kit,
                                spec: deps.defaultSpec(kit),
                                freeze: 'flee',
                                cap: 30,
                                exitOnDanger: true,
                                eatAt: 45,
                                escapeAt: 35,
                                maxWild: 56,
                                allies: [miner.name.toLowerCase()],
                                stop: () => !alive(escort!) || wildernessDepth(tile(miner!)?.[0] ?? 0, tile(miner!)?.[1] ?? 0) === 0,
                            })
                            .catch(() => {});
                    }
                }
            }
            if (escort && walkers.has(escort) && alive(escort)) await home(escort);
        };
        const minerWork = async () => {
            if (miner && walkers.has(miner) && alive(miner)) await home(miner);
        };
        const returned = await Promise.allSettled([minerWork(), escortWork()]);
        returned.forEach((r, i) => {
            if (r.status === 'rejected') failure += ' | retreat ' + (i === 0 ? miner?.name : escort?.name) + ': ' + String(r.reason);
        });
    } finally {
        holding = false;
        offs.forEach(off => off());
        feed?.close();
    }
    for (const s of sessions) {
        const b = starts.get(s)!;
        report.actors.push({
            name: s.name,
            ticks: s.tick() - b.tick,
            wallMs: Date.now() - b.wall,
            foodUsed: b.food - held(s, ESCORT_FOOD),
            hpStart: b.hp,
            hpMin: b.min,
            hpEnd: hp(s),
            prayerStart: b.prayer,
            prayerEnd: prayer(s),
            position: tile(s),
        });
    }
    const attempts = sessions.map(s => s.lifecycle?.attemptId);
    const logout = await settle(sessions, !failure && report.banked === 1, failure ?? 'One new Lava Maze Runite banked');
    const loggedOut =
        sessions.length === 2 &&
        sessions.every((s, i) => {
            const p = readLogoutProof(s.name, servers[0]!);
            return p.state === 'confirmed' && p.attemptId === attempts[i];
        });
    return { ...report, ok: !failure && logout && loggedOut, logout: loggedOut, failure, wallMs: Date.now() - began };
}

// ---------------------------------------------------------------------------
// 6. Unified Mining Session & CLI
// ---------------------------------------------------------------------------
function lootPolicyFromConfig(cfg: NormalizedGatherConfig): LootPolicy {
    const csv = (k: string) => (resolveSetting(cfg, k) ?? '').split(',').map(v => v.trim()).filter(Boolean);
    const numCsv = (k: string) => csv(k).map(Number);
    return {
        mode: (resolveSetting(cfg, 'LOOT_MODE') ?? 'list') as LootPolicy['mode'],
        ids: numCsv('LOOT_IDS'),
        names: csv('LOOT_NAMES'),
        minimumValue: Number(resolveSetting(cfg, 'MIN_VALUE') ?? 1),
        maximumValue: Number(resolveSetting(cfg, 'MAX_VALUE') ?? 2147483647),
        radius: Number(resolveSetting(cfg, 'RADIUS') ?? 2),
        maximumUnits: cfg.target?.count ?? Number(resolveSetting(cfg, 'MAX_UNITS') ?? 1),
        cap: cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'CAP') ?? 200),
        idleTicks: Number(resolveSetting(cfg, 'IDLE_TICKS') ?? 80),
        nameGlobs: csv('LOOT_NAME_GLOBS'),
        ignoredIds: numCsv('LOOT_IGNORE_IDS'),
        ignoredNames: csv('LOOT_IGNORE_NAMES'),
        ignoredNameGlobs: csv('LOOT_IGNORE_NAME_GLOBS'),
    };
}

export async function runMiningSession(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    switch (cfg.method) {
        case 'ore': {
            const stopState = () => (stop() ? 'stop-requested' : '');
            return runOreGathererSession(s, cfg, stopState);
        }
        case 'essence': {
            const cap = cfg.target?.capTicks ?? Number(cfg.args[0] ?? resolveSetting(cfg, 'CAP') ?? 15000);
            const bankAt = Number(cfg.args[1] ?? resolveSetting(cfg, 'BANK_AT') ?? 28);
            const maxTrips = resolveSetting(cfg, 'MAX_TRIPS');
            const bankTarget = resolveSetting(cfg, 'ESSENCE_BANK_TARGET');
            const r = await runEssenceGatherer(s, {
                cap,
                bankAt,
                maxTrips: cfg.target?.trips ?? (maxTrips === undefined ? undefined : Number(maxTrips)),
                bankTarget: bankTarget === undefined ? undefined : Number(bankTarget),
                allowShopUpgrade: resolveSetting(cfg, 'ALLOW_SHOP_UPGRADE') !== '0',
                site: parseEssenceSite(resolveSetting(cfg, 'ESSENCE_SITE')),
                stop,
                deps: cfg.deps,
            });
            const line = `essence ${JSON.stringify(r)}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : r.died ? 'died' : 'failed',
                detail: line,
                delta: { items: { [RUNE_ESSENCE]: r.totalBanked } },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'at-site': {
            const profileName = cfg.spot ?? cfg.args[0] ?? resolveSetting(cfg, 'PROFILE') ?? 'iron_rock_table';
            const profile = miningProfiles().find(p => p.name === profileName);
            if (!profile) throw Error('account and native mining table profile required');
            const maximum = cfg.target?.count ?? Number(cfg.args[1] ?? resolveSetting(cfg, 'MAX_MAKE') ?? 1);
            const cap = cfg.target?.capTicks ?? Number(cfg.args[2] ?? resolveSetting(cfg, 'CAP') ?? 2000);
            await equipUsablePickaxeInPack(s);
            const siteKey = resolveSetting(cfg, 'MINING_SITE');
            const site = MINING_SITES.find(t => t.key === siteKey);
            if (siteKey && !site) throw Error('unknown MINING_SITE ' + siteKey);
            const keepRaw = resolveSetting(cfg, 'MINING_KEEP');
            const keepIds = keepRaw ? keepRaw.split(',').filter(Boolean).map(Number) : [...MINING_PICKAXES_DESC];
            const knifeSetting = resolveSetting(cfg, 'MINING_KNIFE');
            const rotateSetting = resolveSetting(cfg, 'MINING_ROTATE');
            const invNow = s.sdk.getInventory() ?? [];
            const eqNow = typeof s.sdk.getEquipment === 'function' ? (s.sdk.getEquipment() ?? []) : [];
            const miningLv = s.sdk.getSkill('Mining')?.baseLevel ?? s.sdk.getSkill('Mining')?.level ?? 1;
            const activePickId = bestMiningPickaxe([...invNow, ...eqNow.filter(e => e.slot === 3)], { mining: miningLv, attack: 1 }).current?.item.id;
            const fletchLv = s.sdk.getSkill('Fletching')?.baseLevel ?? s.sdk.getSkill('Fletching')?.level ?? 1;
            const resetSpec = findKnifeResetLog(invNow, fletchLv);
            const runePickFast = activePickId === 1275 && oreLag(profile) === 0;
            const hasKit = !!resetSpec;
            const useKnife = knifeSetting === '1' || (knifeSetting !== '0' && hasKit && !runePickFast);
            const rotate = rotateSetting === '1' || knifeSetting === '1' || (rotateSetting !== '0' && (useKnife || runePickFast));
            const pickRaw = resolveSetting(cfg, 'MINING_PICK');
            const posNow = s.sdk.getState()?.player;
            const rocks = site
                ? siteTiles(profile, site)
                : rotate && posNow
                  ? (() => {
                        const near = siteRocks(profile, { x: posNow.worldX, z: posNow.worldZ, level: posNow.level ?? 0 }, 8);
                        return near.length >= 2 ? near : undefined;
                    })()
                  : undefined;
            const rotation = rotate
                ? {
                      knife: useKnife,
                      drop: resolveSetting(cfg, 'MINING_DROP') === '1' || (knifeSetting !== '1' && resolveSetting(cfg, 'MINING_DROP') !== '0' && (useKnife || runePickFast)),
                      keepLastLoad: resolveSetting(cfg, 'MINING_KEEP_LAST_LOAD') === '1',
                      endWithoutLog: resolveSetting(cfg, 'MINING_END_WITHOUT_LOG') === '1',
                      make1: componentId(resetSpec?.menu ?? 'skill_multi3:make1_a'),
                      logId: resetSpec?.id,
                      players: Number(resolveSetting(cfg, 'MINING_PLAYERS') ?? 1),
                      rocks,
                      keep: keepIds,
                      pick: pickRaw === 'nearest' || pickRaw === 'roll' ? (pickRaw as 'nearest' | 'roll') : undefined,
                      contest: resolveSetting(cfg, 'MINING_CONTEST') !== '0',
                  }
                : undefined;
            const r = await runAtSiteMining(
                createMiningSessionDriver(s, stop),
                profile,
                { maximum, cap, idleTicks: Number(resolveSetting(cfg, 'IDLE_TICKS') ?? 1200), rotation },
            );
            const rolls = (r as { rolls?: number[] }).rolls;
            if (rolls && rolls.length > 1) {
                const per = (rolls.at(-1)! - rolls[0]!) / (rolls.length - 1);
                console.log(
                    `MINING_RATE ores=${r.made} ticksPerOre=${per.toFixed(2)} xpPerTick=${(r.xp / r.made / per).toFixed(1)} runTicks=${r.ticks} runXpPerTick=${(r.xp / r.ticks).toFixed(1)}`,
                );
            }
            const line = JSON.stringify(r);
            return { ok: true, kind: 'completed', detail: line, delta: { xp: { Mining: r.xp }, elapsedTicks: r.ticks }, recoverable: false, summary: r, resultLine: line };
        }
        case 'drop': {
            const profileName = cfg.spot ?? cfg.args[0] ?? resolveSetting(cfg, 'PROFILE') ?? 'iron_rock_table';
            const profile = miningProfiles().find(p => p.name === profileName);
            if (!profile) throw Error('native-profile required for drop mining');
            const maximum = cfg.target?.count ?? Number(cfg.args[1] ?? resolveSetting(cfg, 'MAX_MAKE') ?? 1);
            const cap = cfg.target?.capTicks ?? Number(cfg.args[2] ?? resolveSetting(cfg, 'CAP') ?? 2000);
            const keepArg = cfg.args[3] ?? resolveSetting(cfg, 'MINING_KEEP');
            const keepIds = keepArg ? keepArg.split(',').filter(Boolean).map(Number) : [...MINING_PICKAXES_DESC];
            await equipUsablePickaxeInPack(s);
            const knifeSetting = resolveSetting(cfg, 'MINING_KNIFE');
            const rotateSetting = resolveSetting(cfg, 'MINING_ROTATE');
            const siteKey = resolveSetting(cfg, 'MINING_SITE');
            const explicitSite = MINING_SITES.find(t => t.key === siteKey);
            const posNow = s.sdk.getState()?.player;
            const invDrop = s.sdk.getInventory() ?? [];
            const eqDrop = typeof s.sdk.getEquipment === 'function' ? (s.sdk.getEquipment() ?? []) : [];
            const miningLvDrop = s.sdk.getSkill('Mining')?.baseLevel ?? s.sdk.getSkill('Mining')?.level ?? 1;
            const activePickDrop = bestMiningPickaxe([...invDrop, ...eqDrop.filter(e => e.slot === 3)], { mining: miningLvDrop, attack: 1 }).current?.item.id;
            const runePickFastDrop = activePickDrop === 1275 && oreLag(profile) === 0;
            const useKnifeDrop =
                knifeSetting === '1' ||
                (knifeSetting !== '0' && hasKnifeAndLogs(invDrop) && !runePickFastDrop);
            const canAutoRotate =
                rotateSetting !== '0' &&
                typeof s.direct === 'function' &&
                (useKnifeDrop || runePickFastDrop);
            const multiRocks = canAutoRotate
                ? explicitSite
                    ? siteTiles(profile, explicitSite)
                    : posNow
                      ? siteRocks(profile, { x: posNow.worldX, z: posNow.worldZ, level: posNow.level ?? 0 }, 8)
                      : []
                : [];
            const driverBase = createMiningSessionDriver(s, stop);
            const r = canAutoRotate && multiRocks.length >= 2
                ? await runAtSiteMining(driverBase, profile, {
                      maximum,
                      cap,
                      idleTicks: Number(resolveSetting(cfg, 'IDLE_TICKS') ?? 300),
                      rotation: {
                          knife: useKnifeDrop,
                          drop: resolveSetting(cfg, 'MINING_DROP') !== '0',
                          make1: componentId('skill_multi3:make1_a'),
                          players: Number(resolveSetting(cfg, 'MINING_PLAYERS') ?? 1),
                          rocks: multiRocks,
                          keep: keepIds,
                          pick: 'roll',
                      },
                  })
                : await runDropMining(driverBase, profile, {
                      maximum,
                      cap,
                      idleTicks: Number(resolveSetting(cfg, 'IDLE_TICKS') ?? 300),
                      keep: keepIds,
                  });
            const line = JSON.stringify(r);
            return { ok: true, kind: 'completed', detail: line, delta: { xp: { Mining: r.xp }, elapsedTicks: r.ticks }, recoverable: false, summary: r, resultLine: line };
        }
        case 'progressive': {
            const rawPath = cfg.args[0];
            if (!rawPath) throw Error('usage: mining progressive job.json');
            const j = (rawPath.startsWith('{') ? JSON.parse(rawPath) : JSON.parse(readFileSync(rawPath, 'utf8'))) as ProgressiveMiningJob;
            const r = await runProgressiveMining(s, j, stop, { runBankJob: cfg.deps?.runBankJob });
            const line = JSON.stringify(r);
            console.log('PROGRESSIVE_MINING ' + line);
            return { ok: r.ok, kind: r.ok ? 'completed' : 'failed', detail: line, delta: { elapsedTicks: r.ticks }, recoverable: !r.ok, summary: r, resultLine: line };
        }
        case 'loot': {
            const p = lootPolicyFromConfig(cfg);
            const client = s.client as { objType?: (id: number) => { cost: number; stackable: boolean } };
            const r = await runVisibleGroundLoot(
                {
                    state: () => s.sdk.getState(),
                    tick: () => s.tick(),
                    stop,
                    definition: id => {
                        const d = client.objType?.(id);
                        return d && typeof d.stackable === 'boolean' ? { cost: d.cost, stackable: d.stackable } : undefined;
                    },
                    pickup: async i => (await s.sdk.sendPickup(i.x, i.z, i.id)).success,
                    wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
                    step: () => waitTicks(s, 1),
                    clearModal: async () => {
                        await s.sdk.sendCloseModal();
                    },
                },
                p,
            );
            const line = JSON.stringify(r);
            return { ok: true, kind: 'completed', detail: line, delta: { elapsedTicks: r.ticks }, recoverable: false, summary: r, resultLine: line };
        }
        case 'lava-maze':
            return {
                ok: false,
                kind: 'refused',
                detail: 'lava-maze requires dual-account CLI/orchestrator invocation (runEscortedOre)',
                delta: { elapsedTicks: 0 },
                recoverable: false,
            };
        default:
            return { ok: false, kind: 'refused', detail: `unknown mining method: ${cfg.method}`, delta: { elapsedTicks: 0 }, recoverable: false };
    }
}

export interface BankedRotationMiningOptions {
    siteKey: string;
    targetOres: number;
    cap: number;
    stop?: () => boolean;
    keep?: readonly number[];
    idleTicks?: number;
    coinReserve?: number;
    /** Moves the full pack to the site bank in place of the walk (Superheat on the walk). The loop then opens the bank. */
    toBank?: (bank: { x: number; z: number; level: number }) => Promise<void>;
    /** The item each trip banks and targetOres counts, when toBank turns the ore into it (an iron bar). Default: the ore.
     * Items of this id held at the start were made before this loop: the first deposit banks them but does not count them. */
    bankedId?: number;
    /** A second site on the way: each trip first mines the rocks that stand there, until `targetOres` of its ore are banked. */
    side?: { siteKey: string; targetOres: number };
}

/** The ores a trip takes at its side site: one a standing rock, no more than are still missing, and one pack slot stays
 *  free for the main ore. */
export const sideOreGoal = (standing: number, missing: number, freeSlots: number): number =>
    Math.max(0, Math.min(standing, missing, freeSlots - 1));

/** The count the first deposit adds to the banked total. A bankedId item held at the start (an iron bar from an
 * interrupted trip) was made before the loop, so it is banked but not counted. */
export const initialBankedCount = (heldAtStart: number, bankedId?: number): number => (bankedId === undefined ? heldAtStart : 0);

/** One trip of the banked mining loop in ticks: walk to the rocks, mine, then carry to the bank and deposit. */
export interface MineTripLeg {
    site: string;
    trip: number;
    walk: number;
    mine: number;
    bank: number;
    mined: number;
    banked: number;
}

/** The per-trip log line, so a slow live loop shows which leg costs the ticks. */
export function mineTripLine(leg: MineTripLeg): string {
    return `MINE_TRIP ${JSON.stringify(leg)}`;
}

export function computeMineTripGoal(freeSlots: number, remainingOres: number, bankWhenFull = true): number {
    if (freeSlots < 1 || remainingOres < 1) return 0;
    // mining.rs2:199-218 rolls gem and ore in mutually exclusive if/else-if branches (at most 1 item per swing),
    // and mining-rotation.ts:533 breaks cleanly to bank whenever bankWhenFull && inv.length >= 28.
    // Distribute remainingOres evenly across the minimum trip count so exact multiples of 25 (e.g. 450 = 18x25)
    // stop on the north rock before rock #2's 19t respawn boundary, while 451..455 run only the needed 26-ore trips first.
    const gemBuffer = !bankWhenFull && freeSlots > 1 && remainingOres > 1 ? 1 : 0;
    const cap = Math.max(1, freeSlots - gemBuffer);
    if (remainingOres <= cap) return remainingOres;
    if (!bankWhenFull) return cap;
    const trips = Math.ceil(remainingOres / cap);
    return Math.ceil(remainingOres / trips);
}

const WOOD_AXES_DESC = [1359, 1357, 1355, 1353, 1361, 1349, 1351] as const;

/** Add only an actual upgrade to the same withdrawal as the knife, log and fare. */
export function rotationPickaxeRequest(s: Session, bank: readonly { id: number; count: number }[]) {
    const active = selectActiveOrePickaxe(s).current;
    const best = selectActiveOrePickaxe(s, bank).current;
    if (!best) throw Error('banked rotation mining: no usable pickaxe in pack, worn, or bank');
    return active?.item.id === best.item.id ? [] : [{ id: best.item.id, amount: 1 }];
}

export async function runBankedRotationMining(s: Session, opts: BankedRotationMiningOptions) {
    const site = MINING_SITES.find(t => t.key === opts.siteKey);
    if (!site) throw Error(`unknown MINING_SITE ${opts.siteKey}`);
    const profile = miningProfiles().find(p => p.name === site.profile);
    if (!profile) throw Error(`unknown mining profile ${site.profile}`);
    if (!Number.isSafeInteger(opts.targetOres) || opts.targetOres < 0 || !Number.isSafeInteger(opts.cap) || opts.cap < 1) {
        throw Error('invalid banked rotation mining bounds');
    }
    const productId = profile.products[0]!;
    const countedId = opts.bankedId ?? productId;
    const sideSite = opts.side && opts.side.targetOres > 0 ? MINING_SITES.find(t => t.key === opts.side!.siteKey) : undefined;
    const sideProfile = sideSite && miningProfiles().find(p => p.name === sideSite.profile);
    if (opts.side && opts.side.targetOres > 0 && !sideProfile) throw Error(`unknown side MINING_SITE ${opts.side.siteKey}`);
    const sideId = sideProfile?.products[0];
    let sideBanked = 0;
    const start = s.tick();
    const inv = () => s.sdk.getInventory() ?? [];
    const held = (id: number) => countById(inv(), id);
    const left = () => Math.max(0, opts.cap - (s.tick() - start));
    const over = () => !!opts.stop?.() || left() < 1;
    const near = (t: { x: number; z: number; level: number }, tol = 4) => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === t.level && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= tol;
    };
    const isSurfaceWalk = site.key.startsWith('ardougne-zoo-iron');
    // Ticks inside walkToTile: the setup bank stop's walk (from where the loop starts to the site bank) counts as walk.
    let walkedTicks = 0;
    const walkToTile = async (to: { x: number; z: number; level: number }, tol = 2) => {
        const from = s.tick();
        try {
            await walkToTileUntimed(to, tol);
        } finally {
            walkedTicks += s.tick() - from;
        }
    };
    const walkToTileUntimed = async (to: { x: number; z: number; level: number }, tol: number) => {
        if (isSurfaceWalk) {
            const p = s.sdk.getState()?.player;
            if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) < 90) {
                const fast = await walkPath(await sessionWalker(s), [{ ...to, tol }], { maxTicks: Math.max(1, left()), stop: over });
                if (fast.ok || near(to, tol + 1)) return;
            }
        }
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: Math.min(180, Math.max(20, left())) });
            if (!r.ok && !near(to, tol + 1)) throw Error(`mining travel ${to.x},${to.z} failed: ${r.detail ?? r.reason}`);
        } finally {
            setLedgerPhase(s, prevPhase);
        }
    };
    const keepExtra = new Set<number>(opts.keep ?? []);
    const closeBlockingUi = async () => {
        const st = s.sdk.getState();
        if ((st?.dialog?.isOpen || st?.interface?.isOpen || (st as any)?.modalOpen) && typeof s.direct === 'function') {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitUntil(s, () => !s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 3 });
        }
    };
    const openSiteBank = async () => {
        await closeBlockingUi();
        if (!s.sdk.getState()?.bank?.isOpen) {
            if (!near(site.bank, 4)) await walkToTile(site.bank, 2);
            const opened = await ensureBankOpen(s as any, { targetBank: site.bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over });
            if (!opened.ok) throw Error(`mining bank ${site.bank.x},${site.bank.z} did not open: ${opened.message ?? 'unknown'}`);
        }
    };
    const keepForMining = (item: { id: number }, seenLog: { v: boolean }) => {
        if ((MINING_PICKAXES_DESC as readonly number[]).includes(item.id) || keepExtra.has(item.id)) return true;
        if (item.id === KNIFE) return true;
        if (item.id === NORMAL_LOGS && !seenLog.v) {
            seenLog.v = true;
            return true;
        }
        return false;
    };
    const depositMined = async (keepLog = true) => {
        const seenLog = { v: !keepLog };
        const toDeposit = [...new Set(inv().filter(i => !keepForMining(i, seenLog)).map(i => i.id))];
        const oresHere = held(countedId);
        const sideHere = sideId === undefined ? 0 : held(sideId);
        if (toDeposit.length > 0) {
            if (hasFastBankDirect(s)) {
                await depositBatchFast(s as any, toDeposit.map(id => ({ id })), fastBankWaitUntil(s as any));
            } else {
                await depositPack(s, i => keepForMining(i, { v: !keepLog }));
            }
            // Deposit any excess normal logs if more than 1 was carried.
            if (keepLog && held(NORMAL_LOGS) > 1) {
                const extraLog = inv().find(i => i.id === NORMAL_LOGS);
                if (extraLog) await depositFast(s, extraLog, held(NORMAL_LOGS) - 1);
            }
        }
        if (sideId !== undefined) sideBanked += Math.max(0, sideHere - held(sideId));
        return Math.max(0, oresHere - held(countedId));
    };

    const xp0 = s.sdk.getSkillXp('Mining') ?? 0;
    if (opts.targetOres === 0) {
        return { ok: true, banked: 0, sideBanked: 0, mined: 0, trips: 0, xpGain: 0, ticks: 0, legTicks: { walk: 0, mine: 0, bank: 0 } };
    }
    await equipUsablePickaxeInPack(s);
    await openSiteBank();
    const heldAtStart = await depositMined(true);
    let banked = initialBankedCount(heldAtStart, opts.bankedId);
    const bankItems = () => s.sdk.getState()?.bank?.items ?? [];
    const eqNow = s.sdk.getEquipment?.() ?? [];
    // Ensure knife + 1 normal log for 3-tick knife reset (or an axe if we need to chop 1 normal log beside the zoo rocks).
    const setup = rotationPickaxeRequest(s, bankItems());
    const knifeBanked = held(KNIFE) === 0 && bankItems().some(i => i.id === KNIFE && i.count > 0);
    if (knifeBanked) setup.push({ id: KNIFE, amount: 1 });
    let axeForLog: number | undefined;
    if ((held(KNIFE) > 0 || knifeBanked) && held(NORMAL_LOGS) === 0) {
        if (bankItems().some(i => i.id === NORMAL_LOGS && i.count > 0)) {
            setup.push({ id: NORMAL_LOGS, amount: 1 });
        } else if (isSurfaceWalk && !WOOD_AXES_DESC.some(id => held(id) > 0 || eqNow.some(e => e.id === id))) {
            axeForLog = WOOD_AXES_DESC.find(id => bankItems().some(i => i.id === id && i.count > 0));
            if (axeForLog !== undefined) setup.push({ id: axeForLog, amount: 1 });
        }
    }
    if (opts.coinReserve && opts.coinReserve > 0 && held(995) < opts.coinReserve) {
        const coinRow = bankItems().find(i => i.id === 995);
        if (coinRow && coinRow.count >= opts.coinReserve - held(995)) setup.push({ id: 995, amount: opts.coinReserve - held(995) });
    }
    if (setup.length) await withdrawManyFast(s, setup);
    if (!selectActiveOrePickaxe(s).current) throw Error('banked rotation mining: pickaxe withdrawal unobserved');
    let withdrewAxeForLog = axeForLog !== undefined && held(axeForLog) > 0;
    await leaveBank(s);
    await bankShut(s);
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    await equipUsablePickaxeInPack(s);

    const rocks = siteTiles(profile, site);
    let mined = 0;
    let trips = 0;
    const sideRocks = sideSite && sideProfile ? siteTiles(sideProfile, sideSite) : [];
    const mineSide = async () => {
        if (!sideSite || !sideProfile || sideId === undefined || sideBanked + held(sideId) >= opts.side!.targetOres || over()) return;
        const from = s.tick();
        if (!near(sideSite.center, 3)) await walkToTile(sideSite.center, 2);
        await bankShut(s);
        const ids = new Set(sideProfile.rocks);
        const standing = (s.sdk.getState()?.nearbyLocs ?? []).filter(l => ids.has(l.id) && sideRocks.some(r => r.x === l.x && r.z === l.z)).length;
        const goal = sideOreGoal(standing, opts.side!.targetOres - sideBanked - held(sideId), 28 - inv().length);
        const before = held(sideId);
        const at = s.tick();
        let stop = 'done';
        if (goal > 0) {
            try {
                await runAtSiteMining(createMiningSessionDriver(s, over), sideProfile, {
                    maximum: goal,
                    cap: Math.max(1, left()),
                    // Another player can take a counted rock: leave for the main ore, not for its respawn.
                    idleTicks: 45,
                    rotation: {
                        knife: hasKnifeAndLogs(inv()),
                        drop: false,
                        bankWhenFull: false,
                        make1: componentId('skill_multi3:make1_a'),
                        keep: [...MINING_PICKAXES_DESC, KNIFE, NORMAL_LOGS, ...keepExtra],
                        rocks: sideRocks,
                    },
                });
            } catch (e) {
                if (over() || !/no useful ore progress/.test(String(e))) throw e;
                stop = 'taken';
            }
        }
        console.log(`MINE_SIDE ${JSON.stringify({ site: sideSite.key, standing, goal, got: held(sideId) - before, banked: sideBanked, walk: at - from, mine: s.tick() - at, stop })}`);
    };
    // The walk, mine and bank ticks of every trip (the MINE_TRIP lines added up), plus the setup bank stop: its walk to
    // the site bank as walk, the rest (deposit, kit withdraw, pickaxe) as bank.
    const setupTicks = s.tick() - start;
    const legTicks = { walk: walkedTicks, mine: 0, bank: Math.max(0, setupTicks - walkedTicks) };
    while (banked < opts.targetOres && !over()) {
        const tripStart = s.tick();
        await mineSide();
        if (!near(site.center, 6)) await walkToTile(site.center, 2);
        // A trip's bank leaves with no wait (leaveBank): the walk above closes it. With no walk the bank still reads
        // open, and the knife, the pickaxe and the rocks below need it closed.
        await bankShut(s);
        if (held(KNIFE) > 0 && held(NORMAL_LOGS) === 0 && isSurfaceWalk) {
            for (let tries = 0; tries < 8 && held(NORMAL_LOGS) === 0 && !over(); tries++) {
                await closeBlockingUi();
                const tree = (s.sdk.getState()?.nearbyLocs ?? [])
                    .filter(l => /^tree$/i.test(l.name) && l.distance <= 12 && (l as any).reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)))
                    .sort((a, b) => a.distance - b.distance)[0];
                if (!tree) break;
                const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
                const sentTick = s.tick();
                const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
                await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
                await waitUntil(s, st => held(NORMAL_LOGS) > 0 || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sentTick)), { timeoutTicks: 30 });
            }
            await closeBlockingUi();
        }
        const freeSlots = Math.max(0, 28 - inv().length);
        const goal = computeMineTripGoal(freeSlots, opts.targetOres - banked);
        if (goal < 1) {
            await openSiteBank();
            banked += await depositMined(true);
            await leaveBank(s);
            continue;
        }
        const mineStart = s.tick();
        const res = await runAtSiteMining(createMiningSessionDriver(s, over), profile, {
            maximum: goal,
            cap: Math.max(1, left()),
            idleTicks: opts.idleTicks ?? 600,
            rotation: {
                knife: hasKnifeAndLogs(inv()),
                drop: false,
                bankWhenFull: true,
                make1: componentId('skill_multi3:make1_a'),
                keep: [...MINING_PICKAXES_DESC, KNIFE, NORMAL_LOGS, ...keepExtra],
                rocks,
            },
        });
        mined += res.made;
        trips++;
        const bankStart = s.tick();
        if (opts.toBank && !over()) await opts.toBank(site.bank);
        await openSiteBank();
        if (withdrewAxeForLog) {
            await depositAllFast(s, WOOD_AXES_DESC.filter(id => !keepExtra.has(id) && held(id) > 0));
            withdrewAxeForLog = false;
        }
        const tripBanked = await depositMined(true);
        banked += tripBanked;
        const leg = { site: site.key, trip: trips, walk: mineStart - tripStart, mine: bankStart - mineStart, bank: s.tick() - bankStart, mined: res.made, banked: tripBanked };
        legTicks.walk += leg.walk;
        legTicks.mine += leg.mine;
        legTicks.bank += leg.bank;
        console.log(mineTripLine(leg));
        if (banked < opts.targetOres && !over()) {
            // The next trip walks to the rocks first (smith-iron-furnace seed 7: 65 trips sent the walk a tick after the close).
            await leaveBank(s);
        }
    }
    await s.bot.closeBank().catch(() => undefined);
    return {
        ok: banked >= opts.targetOres && !over(),
        banked,
        sideBanked,
        mined,
        trips,
        xpGain: (s.sdk.getSkillXp('Mining') ?? 0) - xp0,
        ticks: s.tick() - start,
        legTicks,
    };
}

export async function runMiningCli(account: string, cfg: NormalizedGatherConfig): Promise<number> {
    if (cfg.method === 'lava-maze') {
        const partner = cfg.escort ?? resolveSetting(cfg, 'ESCORT') ?? cfg.args[0] ?? '';
        const cap = cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'CAP') ?? 1800);
        const names = [account, partner].filter(Boolean);
        try {
            const result = await runEscortedOre(names, cap, cfg.deps);
            console.log('LAVA_ESCORT_RESULT ' + JSON.stringify(result));
            process.exitCode = result.ok ? 0 : 1;
            return result.ok ? 0 : 1;
        } catch (error) {
            console.log('LAVA_ESCORT_RESULT ' + JSON.stringify({ ok: false, logout: false, failure: String(error) }));
            process.exitCode = 1;
            return 1;
        }
    }

    let requestedStop = '';
    const s = await openBot(account, {
        onStop: async (_session, reason) => {
            requestedStop = reason;
        },
    }).catch(e => finish([], false, `login: ${String(e)}`));
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    const stop = () => ended || !!requestedStop || isStopFilePresent(account);
    try {
        const outcome = await runMiningSession(s, cfg, stop);
        await finish([s], outcome.ok, outcome.resultLine ?? outcome.detail ?? '');
        return outcome.ok ? 0 : 1;
    } catch (e) {
        await finish([s], false, String(e));
        return 1;
    }
}
