// Consolidated thieving module: native pickpockets, bank-staged pickpocket trips, stalls + sight check,
// Ardougne nature chest, Chaos Druid Tower blood chest, and Knights of Ardougne goldfarms.
import { PURCHASE_ARRIVE_TICKS, purchaseArrived } from '../../../core/src/shop-stock-wait';
import { XP_RATE } from '../../../core/src/content-facts';
import { LIVE_SERVER } from '../../../core/src/websocket-proxy';
import { hasIronmanLossGate } from '../../../core/src/ironman-loss-gate';
import { attachIronmanShopGuard } from '../market/ironman-shop-guard';
import { GAMES_NECKLACE_IDS } from '../shared/specialist-common';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { accountOf, canRelog, finish, getWorld, latestSession, openBot, randomEventsOf, relogSession, serverFromEnv, sessionDied, settle } from '../../../core/src/bot';
import {
    depositBatchFast,
    ensureBankOpen,
    fastBankWaitUntil,
    hasFastBankDirect,
    validateBankRouteJob,
    withdrawBatchFast,
    type BankProfile,
    type BankRouteJob,
} from '../../../core/src/bank-trip';
import { withdrawManyFast } from '../../../core/src/bank-fast';
import { certId } from '../../../core/src/obj-pack';
import { equipmentObserved } from '../../../core/src/container-observation';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { questFlags } from '../../../core/src/quest-status';
import { FLOOR_HITS, healthAt, healthFell, hpFloorOf } from '../../../core/src/hp-floor';
import { wildernessLevel } from '../../../core/src/danger';
import { FLEE_HP } from '../../../core/src/death-recovery';
import { clearWaits, nextWait, offlineClock, waitOfflineText } from '../../../core/src/wait-offline';
import { isStopFilePresent } from '../stop';
import { loadNpcs } from '../../../knowledge/src/runtime-catalog';
import { readStatusRow, resolveBotEnvPath } from '../../../core/src/practice-paths';
import { foodTotalHeal, objIdByDebugName, questFoodDefinitions } from '../../../core/src/sustain';
import { xpForLevel } from '../../../core/src/xp-curve';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { offlineRespawnAsk } from '../../../core/src/wait-offline';
import { STUN_RELOG_LOGIN_TICKS, relogBeatsWait } from '../../../core/src/relog-cost';
import { ownedAccounts } from '../../../core/src/tradeguard';
import { type PathDeps, goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import { Spells } from '../../../../vendor/rs-sdk/sdk/spells';
import type { BotWorldState } from '../../../../vendor/rs-sdk/sdk/types';
import { defaultWalkTargetPersist, productionStopRequested, watchProductionLife } from './runtime';
import { type GatherExternalDeps, type GatherOutcome, type NormalizedGatherConfig, resolveSetting } from './types';
import { countById, countWhere, sumCounts } from '../../../core/src/inventory-count';
import { BAKER_TUCK_TILE, stealAtBakerTuck } from './baker-tuck';
import {
    type BakerNpc,
    type StallRecipe,
    type StallSight,
    geometricStallSight,
    ownerSeesTile,
    stallRecipes,
    stallSight,
    stallWatched,
    tileWatchedNextTick,
    withStallSightBlocker,
    withStallSightBlockers,
} from './stall-sight';

export {
    type BakerNpc,
    type StallRecipe,
    type StallSight,
    geometricStallSight,
    ownerSeesTile,
    stallRecipes,
    stallSight,
    stallWatched,
    tileWatchedNextTick,
    withStallSightBlocker,
    withStallSightBlockers,
};

const ROOT = resolve(import.meta.dir, '../../../..');
const CONTENT = resolve(ROOT, 'vendor/rs-sdk/server/content');

// ---------------------------------------------------------------------------
// 1. Native At-Site Pickpocketing (`thieving:pickpocket-at-site`)
// ---------------------------------------------------------------------------
export interface PocketProfile {
    name: string;
    npcs: number[];
    level: number;
    xp: number;
    stunTicks: number;
    damage: number;
    pocket: string;
    loot: { id: number; min: number; max: number }[];
    source: string;
    line: number;
}

function parseWordPackNameToId(text: string): Map<string, number> {
    const map = new Map<string, number>();
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const eq = text.indexOf('=', pos);
        if (eq > pos && eq + 1 < lineEnd) {
            let valid = true;
            for (let i = pos; i < eq; i++) {
                const ch = text.charCodeAt(i);
                if (ch < 48 || ch > 57) { valid = false; break; }
            }
            if (valid) {
                for (let i = eq + 1; i < lineEnd; i++) {
                    const ch = text.charCodeAt(i);
                    const isWord = (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
                    if (!isWord) { valid = false; break; }
                }
                if (valid) map.set(text.slice(eq + 1, lineEnd), Number(text.slice(pos, eq)));
            }
        }
        pos = end + 1;
    }
    return map;
}

export function pickpocketProfiles(): PocketProfile[] {
    const path = resolve(CONTENT, 'scripts/skill_thieving/configs/pickpocking/pickpocket.dbrow');
    const text = readFileSync(path, 'utf8');
    const ids = parseWordPackNameToId(readFileSync(resolve(CONTENT, 'pack/npc.pack'), 'utf8'));
    const triggers = readFileSync(resolve(CONTENT, 'scripts/skill_thieving/scripts/pickpocketing/pickpocket.rs2'), 'utf8');
    return [...text.matchAll(/^\[pickpocket_([^\]]+)\]\r?\n([^\[]*)/gm)].map(m => {
        const body = m[2]!;
        const field = (key: string) => body.match(new RegExp('^data=' + key + ',(.+)$', 'm'))?.[1]?.trim();
        // The Pollnivneach rows have their triggers by category in blackjack.rs2, with a lure and a knock-out first: no target here.
        const npcs = [...body.matchAll(/^data=npc,(\w+)/gm)].filter(n => triggers.includes('[opnpc3,' + n[1] + ']')).map(n => {
            const id = ids.get(n[1]!);
            if (id === undefined) throw Error('native NPC ID missing');
            return id;
        });
        const loot = [...body.matchAll(/^data=loot,(\w+),(\d+),(\d+),(\d+)/gm)].map(n => {
            const id = objIdByDebugName(n[1]!);
            if (id === undefined) throw Error('native loot item missing ' + n[1]);
            return { id, min: Number(n[2]), max: Number(n[3]) };
        });
        return {
            name: m[1]!,
            npcs,
            level: Number(field('level')),
            xp: Number(field('experience')) / 10,
            stunTicks: Number(field('stun_ticks')),
            damage: Number(field('stun_damage')),
            pocket: field('pocket')!,
            loot,
            source: path,
            line: text.slice(0, m.index).split('\n').length,
        };
    }).filter(p => p.npcs.length > 0);
}

export interface PocketSnapshot {
    items: Record<number, number>;
    xp: number;
    hp: number;
}

export function pocketEffect(
    p: PocketProfile,
    b: PocketSnapshot,
    a: PocketSnapshot,
    event: 'success' | 'failure' | 'none',
    rate: number,
) {
    const ids = new Set([...Object.keys(b.items), ...Object.keys(a.items)].map(Number));
    const unchanged = [...ids].every(id => (b.items[id] ?? 0) === (a.items[id] ?? 0));
    if (event === 'failure') return unchanged && a.xp === b.xp && healthAt(a.hp, b.hp - p.damage) ? 'failure' : 'invalid';
    if (event === 'success') {
        // The client shows whole XP: a rogue's 36.5 at 25x (912.5) reads as a gain of 912 or 913.
        if (!healthAt(a.hp, b.hp) || Math.abs(a.xp - b.xp - p.xp * rate) >= 1) return 'invalid';
        return [...ids].every(id => {
            const n = (a.items[id] ?? 0) - (b.items[id] ?? 0);
            const loot = p.loot.find(i => i.id === id);
            return loot ? n === 0 || (Number.isSafeInteger(n) && n >= loot.min && n <= loot.max) : n === 0;
        })
            ? 'success'
            : 'invalid';
    }
    return unchanged && a.xp === b.xp && healthAt(a.hp, b.hp) ? 'none' : 'invalid';
}

/** A Hitpoint comes back each 100 ticks. */
const POCKET_REST_TICKS = 110;
/** A farm of a row follows its targets this far from the tile where it began. */
const POCKET_ROAM = 30;
/** The sites that one farm of a row walks to after its own has no target left. */
const POCKET_SITES = 5;

export interface PocketOptions {
    successes: number;
    attempts: number;
    cap: number;
    maxNoProgress: number;
    hpFloor: number;
    eatAt: number;
    food: number;
    foodReserve: number;
    xpRate: number;
    members: boolean;
    multiplex?: boolean;
    /** With no food, stand until one Hitpoint above the floor is back (100 ticks each) and go on. The default is to stop. */
    rest?: boolean;
    stop?: () => boolean;
}

export function validatePocketOptions(o: PocketOptions) {
    if (
        ![o.successes, o.attempts, o.cap, o.maxNoProgress, o.hpFloor, o.eatAt, o.food, o.foodReserve].every(Number.isSafeInteger) ||
        o.successes < 1 ||
        o.successes > 1000 ||
        o.attempts < o.successes ||
        o.attempts > 10000 ||
        o.cap < 1 ||
        o.cap > 100000 ||
        o.maxNoProgress < 1 ||
        o.maxNoProgress > 100 ||
        o.hpFloor < 1 ||
        o.eatAt < o.hpFloor ||
        o.food < 0 ||
        o.foodReserve < 0 ||
        !Number.isFinite(o.xpRate) ||
        o.xpRate <= 0 ||
        o.xpRate > 1000
    ) {
        throw Error('invalid finite pickpocket limits');
    }
    if (!o.members) throw Error('native pickpocketing requires member scope');
    if (o.food) {
        const f = questFoodDefinitions().get(o.food);
        if (!f || f.next !== undefined) throw Error('stage a native whole food with no returned item');
    }
    return o;
}

export function rankPickpocketSpawns(
    profile: Pick<PocketProfile, 'npcs'>,
    here: { x: number; z: number; level: number },
    npcs: readonly { id?: number; spawns?: readonly { x: number; z: number; level: number }[] }[],
    routeCost?: (to: { x: number; z: number; level: number }) => number | null,
): { x: number; z: number; level: number }[] {
    const npcIds = new Set(profile.npcs);
    const seen = new Set<string>();
    const candidates: { x: number; z: number; level: number; cheb: number }[] = [];
    for (const npc of npcs) {
        if (npc.id === undefined || !npcIds.has(npc.id)) continue;
        for (const sp of npc.spawns ?? []) {
            if (sp.level !== 0 || wildernessLevel(sp.x, sp.z) > 0) continue;
            const key = `${sp.x},${sp.z},${sp.level}`;
            if (seen.has(key)) continue;
            seen.add(key);
            candidates.push({
                x: sp.x,
                z: sp.z,
                level: sp.level,
                cheb: Math.max(Math.abs(sp.x - here.x), Math.abs(sp.z - here.z)),
            });
        }
    }
    candidates.sort((a, b) => a.cheb - b.cheb);
    const top = candidates.slice(0, 12);
    if (!routeCost) return top.map(({ x, z, level }) => ({ x, z, level }));
    const routed: { x: number; z: number; level: number; cost: number }[] = [];
    for (const c of top) {
        const cost = routeCost({ x: c.x, z: c.z, level: c.level });
        if (typeof cost === 'number' && Number.isFinite(cost)) {
            routed.push({ x: c.x, z: c.z, level: c.level, cost });
        }
    }
    if (!routed.length) return top.map(({ x, z, level }) => ({ x, z, level }));
    routed.sort((a, b) => a.cost - b.cost);
    return routed.map(({ x, z, level }) => ({ x, z, level }));
}

export async function waitPickpocketCombatClear(
    s: Session,
    stop: () => boolean,
    timeoutTicks = 18,
): Promise<boolean> {
    if (!s.sdk.getState()?.player?.combat?.inCombat) return true;
    await waitUntil(s, () => !s.sdk.getState()?.player?.combat?.inCombat || stop(), { timeoutTicks });
    return !s.sdk.getState()?.player?.combat?.inCombat;
}

export async function runPickpockets(s: Session, p: PocketProfile, o: PocketOptions) {
    validatePocketOptions(o);
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const read = (): PocketSnapshot => {
        const items: Record<number, number> = {};
        for (const i of inv()) items[i.id] = (items[i.id] ?? 0) + i.count;
        return { items, xp: s.sdk.getSkillXp('Thieving') ?? 0, hp: hp() };
    };
    const p0 = st()?.player;
    if (!p0 || (!o.rest && hp() <= o.hpFloor + p.damage) || (s.sdk.getSkill('Thieving')?.level ?? 0) < p.level) {
        throw Error('pickpocket entry state/level/health missing');
    }
    if (p.name === 'viking' && !questFlags(s.client)?.some(q => /fremennik/i.test(q.name) && q.state === 'complete')) {
        throw Error('Fremennik Trials completion unobserved');
    }
    const start = s.tick();
    const initial = read();
    const multiplexActive = !!(o.multiplex || process.env.THIEVING_MULTIPLEX === '1');
    const initialBuryIds = new Set(inv().filter(i => i.optionsWithIndex?.some(op => /^bury$/i.test(op.text))).map(i => i.id));
    let ended = false;
    let successes = 0;
    let failures = 0;
    let attempts = 0;
    let eaten = 0;
    let noProgress = 0;
    let ownStunTick = -1;
    // The NPC of the last pick, and the last damage before that pick.
    let ownTarget = -1;
    let damageBeforePick = -1;
    let missed = -1;
    let stop = 'target';
    let failure = '';
    void s.ended.then(() => {
        ended = true;
    });
    const dead = () => {
        const q = st()?.player;
        return !q || q.isDead || q.lifeId !== p0.lifeId || (q.respawnCount ?? 0) > (p0.respawnCount ?? 0) || hp() <= 0;
    };
    const over = () =>
        ended || dead() || !!o.stop?.() || (!!process.env.STOP_FILE && existsSync(process.env.STOP_FILE)) || s.tick() - start >= o.cap;
    const wait = async (predicate: () => boolean, n: number) =>
        (await waitUntil(s, () => over() || predicate(), { timeoutTicks: Math.min(n, Math.max(1, o.cap - (s.tick() - start))) })) &&
        !over() &&
        predicate();
    const waitExactTick = async (targetTick: number) => {
        const rem = targetTick - s.tick();
        if (rem > 0) await wait(() => over() || s.tick() >= targetTick, rem);
    };
    let lastEatTick = -100;
    const floor = hpFloorOf(s);
    let pickpocketActive = true;
    let lastCombatHitTick = -100;
    let lastStunTick = -1;
    let prevHp = hp();
    let offHp: (() => void) | undefined;
    if (floor) {
        const targetNpcRe = /^(man|woman)$/i.test(p.name) ? /^(man|woman)$/i : new RegExp(p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        offHp = s.onTick(() => {
            const msgs = st()?.gameMessages ?? [];
            const tickNow = s.tick();
            const stunned = msgs.some((m: any) => m.tick === tickNow && /been stunned/i.test(m.text));
            if (stunned) lastStunTick = tickNow;
            const curHp = hp();
            if (curHp < prevHp && (prevHp - curHp > p.damage || (!stunned && tickNow - lastStunTick > 1))) {
                lastCombatHitTick = tickNow;
            }
            prevHp = curHp;
        });
        floor.configure({
            plannedLowHp: () =>
                isSafePickpocketLowHp(st(), {
                    hp: hp(),
                    maxStunDamage: p.damage,
                    targetNpcRe,
                    active: pickpocketActive,
                    recentCombatHit: s.tick() - lastCombatHitTick <= 16,
                }),
        });
    }
    const cursor = () => Math.max(-1, ...(st()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
    try {
        while (successes < o.successes && attempts < o.attempts && !over()) {
            const q = st()?.player;
            // The damage of a failed pick shows as combat for longer than its stun, and so does a pick that still follows an
            // NPC behind a wall. Only a later hit or another target is a fight.
            const c0 = q?.combat;
            const ownPick = c0?.targetType === 'npc' && c0.targetIndex === ownTarget && c0.lastDamageTick <= Math.max(ownStunTick, damageBeforePick);
            const ownStun = ownStunTick >= 0 && c0?.targetType === 'none' && c0.lastDamageTick <= ownStunTick;
            const fight = !!c0?.inCombat && !ownPick && !ownStun;
            const away = q ? Math.max(Math.abs(q.worldX - p0.worldX), Math.abs(q.worldZ - p0.worldZ)) : Infinity;
            if (!q || q.level !== p0.level || fight || (away > 8 && !o.rest)) throw Error('pickpocket site/combat changed');
            damageBeforePick = c0?.lastDamageTick ?? -1;
            if (hp() <= o.eatAt && o.food && (read().items[o.food] ?? 0) > o.foodReserve) {
                const eatReady = s.tick() >= lastEatTick + 3;
                if (!eatReady && hp() <= o.hpFloor + p.damage) {
                    await waitExactTick(lastEatTick + 3);
                    if (over()) break;
                }
                if (s.tick() >= lastEatTick + 3) {
                    await s.bot.dismissBlockingUI();
                    if (over()) break;
                    const item = inv().find(i => i.id === o.food);
                    const b = read();
                    const option = item?.optionsWithIndex.find(v => /^(eat|drink)$/i.test(v.text));
                    if (!item || !option) throw Error('whole food Eat option absent');
                    if (
                        !(await s.sdk.sendUseItem(item.slot, option.opIndex)).success ||
                        !(await wait(() => hp() > b.hp && (read().items[o.food] ?? 0) === (b.items[o.food] ?? 0) - 1, 8))
                    ) {
                        throw Error('food debit/heal missing');
                    }
                    const a = read();
                    const keys = new Set([...Object.keys(b.items), ...Object.keys(a.items)].map(Number));
                    if ([...keys].some(id => (a.items[id] ?? 0) - (b.items[id] ?? 0) !== (id === o.food ? -1 : 0)) || a.xp !== b.xp) {
                        throw Error('food changed unrelated assets');
                    }
                    eaten++;
                    lastEatTick = s.tick();
                    // Rev 289 eating sets %eat_delay (3t) and combat %action_delay (+3t) but does not block OpNpc pickpocketing.
                    if (hp() <= o.hpFloor + p.damage) continue;
                }
            }
            if (hp() <= o.hpFloor + p.damage) {
                if (o.rest && (await wait(() => hp() > o.hpFloor + p.damage, POCKET_REST_TICKS))) continue;
                stop = 'health/food';
                break;
            }
            const freeNeeded = p.loot.filter(l => !(l.id === THIEVING_COINS_ID && inv().some(i => i.id === l.id))).length;
            if (inv().length > 28 - freeNeeded) {
                stop = 'inventory space';
                break;
            }
            await s.bot.dismissBlockingUI();
            if (over()) break;
            // The NPC that the last pick did not reach comes last.
            const target = (reach = 5) =>
                st()
                    ?.nearbyNpcs.filter(
                        n =>
                            p.npcs.includes(n.id) &&
                            n.reachable !== false &&
                            !n.inCombat &&
                            n.distance <= reach &&
                            n.optionsWithIndex.some(v => v.opIndex === 3 && /^pick.?pocket$/i.test(v.text)),
                    )
                    .sort((a, b) => Number(a.index === missed) - Number(b.index === missed) || a.distance - b.distance)[0];
            const npc = target();
            if (!npc) {
                // A row follows a target that walked off while the thief rested, or waits for one to come.
                const far = o.rest && away <= POCKET_ROAM ? target(15) : undefined;
                if (far && (await s.bot.walkTo(far.x, far.z, 2)).success && target()) continue;
                if (o.rest && (await wait(() => !!target(), POCKET_REST_TICKS))) continue;
                stop = 'target missing';
                break;
            }
            const b = read();
            const c = cursor();
            const sendTick = s.tick();
            attempts++;
            ownTarget = npc.index;
            missed = -1;
            if (!(await s.sdk.sendInteractNpc(npc.index, 3)).success) throw Error('pickpocket dispatch refused');
            const event = () => {
                const messages = (st()?.gameMessages ?? []).filter(m => (m.observationId ?? m.tick) > c).map(m => m.text);
                const good = messages.includes('You pick the ' + p.pocket + '.');
                const bad = messages.includes('You fail to pick the ' + p.pocket + '.');
                return good && !bad ? 'success' : bad && !good ? 'failure' : 'none';
            };
            await wait(() => event() !== 'none', 12);
            const e = event();
            let stunDamageTick = sendTick;
            if (e === 'failure') {
                await wait(() => healthFell(hp(), b.hp), 5);
                stunDamageTick = ownStunTick = s.tick();
            } else if (e === 'success') {
                await wait(() => pocketEffect(p, b, read(), e, o.xpRate) === 'success', 4);
            }
            const effect = pocketEffect(p, b, read(), e, o.xpRate);
            if (effect === 'success') {
                successes++;
                noProgress = 0;
                await waitExactTick(sendTick + 2);
            } else if (effect === 'failure') {
                failures++;
                if (++noProgress >= o.maxNoProgress) {
                    stop = 'no useful progress';
                    break;
                }
                // Stun clears on server tick D + stunTicks, so client wake tick D + stunTicks - 1 dispatches OpNpc on D + stunTicks.
                const readyTick = stunDamageTick + p.stunTicks - 1;
                if (multiplexActive) {
                    while (!over() && s.tick() < readyTick) {
                        const act = await runStunMultiplexAction(s, {
                            stunUntil: readyTick,
                            hp,
                            eatAt: () => o.eatAt,
                            hasFood: () => (read().items[o.food] ?? 0) > o.foodReserve,
                            eat: async () => {
                                const item = inv().find(i => i.id === o.food);
                                const option = item?.optionsWithIndex.find(v => /^(eat|drink)$/i.test(v.text));
                                if (item && option && (await s.sdk.sendUseItem(item.slot, option.opIndex)).success) {
                                    eaten++;
                                    lastEatTick = s.tick();
                                    await waitTicks(s, 1);
                                }
                            },
                            extraAlchIds: new Set<number>(),
                            stop: over,
                        });
                        if (act === 'none') break;
                    }
                }
                await waitExactTick(readyTick);
            } else if (effect === 'none') {
                missed = npc.index;
                if (++noProgress >= (o.rest ? o.maxNoProgress : Math.min(3, o.maxNoProgress))) {
                    stop = 'no effect';
                    break;
                }
                await waitExactTick(sendTick + 2);
            } else {
                throw Error('pickpocket XP/loot/stun/health receipt mismatch');
            }
            console.log(
                'PICKPOCKET_RECEIPT ' +
                    JSON.stringify({ profile: p.name, npc: npc.id, effect, successes, failures, attempts, hp: hp(), tick: s.tick() }),
            );
        }
        if (successes !== o.successes && stop === 'target') stop = over() ? 'stopped/cap' : 'attempt budget';
    } catch (e) {
        failure = String(e);
        stop = 'failure';
    } finally {
        pickpocketActive = false;
        floor?.configure({ plannedLowHp: undefined });
        offHp?.();
    }
    const final = read();
    const allowed = new Set([...p.loot.map(i => i.id), o.food]);
    const all = new Set([...Object.keys(initial.items), ...Object.keys(final.items)].map(Number));
    const kitPreserved = [...all].every(
        id =>
            allowed.has(id) ||
            (multiplexActive && (isStunMultiplexSupply({ id }) || initialBuryIds.has(id))) ||
            (final.items[id] ?? 0) === (initial.items[id] ?? 0),
    );
    const loot = Object.fromEntries(p.loot.map(i => [i.id, (final.items[i.id] ?? 0) - (initial.items[i.id] ?? 0) + (i.id === o.food ? eaten : 0)]));
    return {
        ok: !failure && !over() && successes === o.successes && kitPreserved,
        profile: p.name,
        stop,
        failure,
        successes,
        failures,
        attempts,
        eaten,
        hp: hp(),
        xp: final.xp - initial.xp,
        loot,
        kitPreserved,
        ticks: s.tick() - start,
    };
}

type PocketResult = Awaited<ReturnType<typeof runPickpockets>>;
/** One result for a farm that went on at another site: `b` ends it. */
export const joinPockets = (a: PocketResult, b: PocketResult, ticks: number): PocketResult => ({
    ...b,
    ok: b.ok && a.kitPreserved,
    successes: a.successes + b.successes,
    failures: a.failures + b.failures,
    attempts: a.attempts + b.attempts,
    eaten: a.eaten + b.eaten,
    xp: a.xp + b.xp,
    loot: Object.fromEntries([...new Set([...Object.keys(a.loot), ...Object.keys(b.loot)])].map(id => [id, (a.loot[id] ?? 0) + (b.loot[id] ?? 0)])),
    kitPreserved: a.kitPreserved && b.kitPreserved,
    ticks,
});

// ---------------------------------------------------------------------------
// 2. Bank-Staged Native Pickpocket Trip (`thieving:pickpocket`)
// ---------------------------------------------------------------------------
export type PickpocketTrip = Omit<BankRouteJob, 'family' | 'recipe'> & {
    profile: string;
    food: number;
    foodPerSuccess: number;
    attemptsPerSuccess: number;
    hpFloor: number;
    eatAt: number;
    xpRate: number;
};

export function validatePickpocketTrip(j: PickpocketTrip) {
    validateBankRouteJob({ ...j, family: 'pickpocket', recipe: j.profile });
    const p = pickpocketProfiles().find(x => x.name === j.profile);
    const food = questFoodDefinitions().get(j.food);
    if (
        !p ||
        !j.bank ||
        !j.site ||
        !j.members ||
        j.target > 1000 ||
        j.batch > 16 ||
        j.returnTicks < 120 ||
        ![j.food, j.foodPerSuccess, j.attemptsPerSuccess, j.hpFloor, j.eatAt].every(Number.isSafeInteger) ||
        j.foodPerSuccess < 1 ||
        j.foodPerSuccess > 28 ||
        j.attemptsPerSuccess < 1 ||
        j.attemptsPerSuccess > 20 ||
        j.hpFloor < 1 ||
        j.eatAt < j.hpFloor + p.damage ||
        !Number.isFinite(j.xpRate) ||
        j.xpRate <= 0 ||
        j.xpRate > 1000 ||
        !food ||
        food.next !== undefined
    ) {
        throw Error('invalid finite native pickpocket trip/food budget');
    }
    const spawns = loadNpcs();
    if (!spawns.some(n => n.id !== undefined && p.npcs.includes(n.id) && (n.spawns ?? []).some(s => s.level === j.site!.level && Math.max(Math.abs(s.x - j.site!.x), Math.abs(s.z - j.site!.z)) <= 8))) {
        throw Error('pickpocket site lacks declared native profile spawn');
    }
    return { profile: p, food };
}

export function pocketTripStop(
    actor: string,
    stop: () => boolean = () => false,
    exists: (p: string) => boolean = existsSync,
) {
    return stop() || isStopFilePresent(actor, ['.practice/stop-microbot-pickpocket-trip'], exists);
}

export function pocketOwnedActions(s: Session, allowed: () => boolean) {
    const requireOwner = () => {
        if (!allowed()) throw Error('pickpocket dispatch original client/life/input owner absent');
    };
    const sdk = new Proxy(s.sdk, {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (typeof key === 'string' && key.startsWith('send')) requireOwner();
                      return value.apply(receiver, args);
                  }
                : value;
        },
    });
    const bot = new BotActions(sdk);
    const view = Object.create(s) as Session;
    Object.defineProperties(view, {
        sdk: { value: sdk },
        bot: { value: bot },
        direct: {
            value: (...args: unknown[]) => {
                requireOwner();
                return (s.direct as any)(...args);
            },
        },
    });
    return view;
}

type PickpocketTripDeps = {
    bank?: GatherExternalDeps['runBankProfile'];
    pocket?: typeof runPickpockets;
};

export async function runPickpocketTrips(
    s: Session,
    j: PickpocketTrip,
    requestStop: () => boolean = () => false,
    deps: PickpocketTripDeps = {},
) {
    const { profile: p, food } = validatePickpocketTrip(j);
    const start = s.tick();
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const gear = () => s.sdk.getEquipment();
    const initial = state()?.player;
    const life = initial?.lifeId;
    const respawns = initial?.respawnCount ?? 0;
    const hp0 = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const baseHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0;
    const client = s.client as any;
    const owner = client.executeBotAction;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const stock = (rows: readonly { id: number; count: number }[]) => {
        const out: Record<number, number> = {};
        for (const i of rows) {
            const t = client.objType?.(i.id);
            const id = t?.certtemplate >= 0 ? t.certlink : i.id;
            out[id] = (out[id] ?? 0) + i.count;
        }
        return out;
    };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const pack = () => stock(inv());
    const xp = () => s.sdk.getSkillXp('Thieving') ?? 0;
    const controls = () => ({
        retaliate: state()?.autoRetaliateEnabled,
        style: state()?.combatStyle?.currentStyle,
        prayers: state()?.prayers?.activePrayers,
    });
    const controls0 = JSON.parse(JSON.stringify(controls()));
    const loot: Record<number, number> = {};
    const gear0 = gear().map(i => ({ id: i.id, count: i.count, slot: i.slot }));
    const xp0 = xp();
    const otherXp = () => JSON.stringify(state()?.skills.filter(i => i.name !== 'Thieving').map(i => ({ name: i.name, experience: i.experience })));
    const other0 = otherXp();
    let ended = false;
    let uncertain = false;
    let eaten = 0;
    let verifiedSuccesses = 0;
    let verifiedFailures = 0;
    let bankGeneration = -1;
    const receipts: Awaited<ReturnType<typeof runPickpockets>>[] = [];
    void s.ended?.then(() => {
        ended = true;
    });
    const alive = () => {
        const at = state()?.player;
        return (
            s.client === client &&
            !ended &&
            !!initial &&
            !!at &&
            !at.isDead &&
            at.lifeId === life &&
            (at.respawnCount ?? 0) === respawns &&
            hp() > 0 &&
            client.executeBotAction === owner &&
            s.sdk.getStateAge() <= 5000 &&
            otherXp() === other0
        );
    };
    s = pocketOwnedActions(s, alive);
    const stop = () => !alive() || pocketTripStop(s.name ?? '', requestStop) || s.tick() - start >= j.cap - j.returnTicks;
    const cleanupStop = () => !alive() || s.tick() - start >= j.cap - 25;
    const atBank = () => {
        const at = state()?.player;
        return alive() && !!at && at.level === j.bank!.level && Math.max(Math.abs(at.worldX - j.bank!.x), Math.abs(at.worldZ - j.bank!.z)) <= 3;
    };
    const open = async () => {
        if (cleanupStop() || !atBank()) throw Error('pickpocket bank original life/site unavailable');
        bankGeneration = Math.max(bankGeneration, s.bankObservation?.()?.generation ?? -1);
        await s.sdk.sendCloseModal();
        if (!(await waitUntil(s, () => state()?.bank.isOpen === false && state()?.interface.isOpen === false && state()?.dialog.isOpen === false, { timeoutTicks: 8 }))) {
            throw Error('pickpocket bank closure unobserved');
        }
        if (cleanupStop() || !atBank()) throw Error('pickpocket bank owner lost during closure');
        if (hasFastBankDirect(s)) {
            const opened = await ensureBankOpen(s as any, {
                targetBank: j.bank,
                boundsRadius: 4,
                requireObservation: true,
                timeoutTicks: 12,
                stop: cleanupStop,
            });
            if (!opened.ok || cleanupStop() || !state()?.bank.isOpen || !s.bankObservation?.()) {
                throw Error('pickpocket fresh bank unobserved');
            }
        } else {
            await s.bot.openBank();
            if (
                !(await waitUntil(s, () => cleanupStop() || (!!state()?.bank.isOpen && (s.bankObservation?.()?.generation ?? -1) > bankGeneration), { timeoutTicks: 12 })) ||
                cleanupStop() ||
                !state()?.bank.isOpen ||
                !s.bankObservation?.()
            ) {
                throw Error('pickpocket fresh bank unobserved');
            }
        }
        bankGeneration = s.bankObservation!()!.generation;
    };
    const all = () => {
        const b = s.bankObservation?.();
        if (!state()?.bank.isOpen || !b) throw Error('pickpocket fresh bank ledger unavailable');
        return stock([...inv(), ...gear(), ...b.items]);
    };
    if (
        !initial ||
        !Number.isSafeInteger(life) ||
        !equipmentObserved(client) ||
        state()?.combatStyle?.known !== true ||
        controls0.retaliate === undefined ||
        !Array.isArray(controls0.prayers) ||
        client.membersAccount !== 1 ||
        (s.sdk.getSkill('Thieving')?.level ?? 0) < p.level ||
        hp0 <= j.hpFloor + p.damage ||
        baseHp < hp0 ||
        j.eatAt >= baseHp
    ) {
        throw Error('pickpocket observed member/level/original HP/kit controls missing');
    }
    if (p.name === 'viking' && !questFlags(client)?.some(q => /fremennik/i.test(q.name) && q.state === 'complete')) {
        throw Error('Fremennik Trials completion unobserved before owned withdrawal');
    }
    const minimumHeal = Math.min(food.heal, baseHp - j.eatAt);
    const requiredPerSuccess = Math.ceil((p.damage * j.attemptsPerSuccess) / minimumHeal) + 1;
    if (j.foodPerSuccess < requiredPerSuccess) throw Error('declared food budget cannot fund native failure damage and return healing');
    const heal = async (goal: number, continuity: () => boolean = () => true) => {
        const guarded = () => {
            if (!continuity()) {
                uncertain = true;
                return false;
            }
            return alive();
        };
        const foodSession = pocketOwnedActions(s, guarded);
        while (hp() < goal) {
            if (!guarded()) throw Error('pickpocket healing damage/ownership continuity changed');
            if (cleanupStop() || hp() <= j.hpFloor || uncertain) throw Error('pickpocket healing life/budget/unknown input');
            const row = inv().find(i => i.id === j.food);
            const before = pack();
            const old = hp();
            const beforeXp = xp();
            if (!row) throw Error('pickpocket owned return food exhausted');
            uncertain = true;
            let reply: unknown;
            try {
                reply = await foodSession.bot.eatFood(row);
            } catch (e) {
                reply = e;
            }
            if (!guarded()) throw Error('pickpocket healing damage/ownership continuity changed');
            const expected = Math.min(baseHp, old + food.heal);
            const effect = () => {
                const after = pack();
                const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
                return healthAt(hp(), expected) && xp() === beforeXp && [...ids].every(id => (after[Number(id)] ?? 0) - (before[Number(id)] ?? 0) === (Number(id) === j.food ? -1 : 0));
            };
            if (!(await waitUntil(s, () => !guarded() || effect(), { timeoutTicks: 8 })) || !guarded() || !effect()) {
                throw Error('pickpocket return food unknown; no retry ' + String(reply));
            }
            uncertain = false;
            eaten++;
            for (let settled = 0; settled < 3; settled++) {
                await waitTicks(s, 1);
                if (!guarded() || !effect()) {
                    uncertain = true;
                    throw Error('pickpocket food settlement life/stock/HP/XP changed');
                }
            }
        }
    };
    if (stop()) return { ok: false, failure: 'pickpocket stopped before bank input', verifiedSuccesses: 0, verifiedFailures: 0, eaten: 0, balanced: false, recoveryDeferred: false };
    await open();
    const baseline = all();
    if ((baseline[j.food] ?? 0) < j.target * j.foodPerSuccess + (j.reserve ?? 0)) {
        await s.bot.closeBank();
        return { ok: false, failure: 'pickpocket owned food stock short before withdrawals', verifiedSuccesses: 0, verifiedFailures: 0, eaten: 0, balanced: true, recoveryDeferred: false };
    }
    const profile: BankProfile = {
        bank: j.bank!,
        site: j.site!,
        inputs: { [j.food]: j.foodPerSuccess },
        tools: [],
        outputs: p.loot.map(i => i.id),
        capacityOutputs: Object.fromEntries(p.loot.map(i => [i.id, i.max])),
        deferBankRecovery: () => uncertain,
        run: async (n, cap) => {
            let made = 0;
            try {
                for (let attempts = 0; made < n && attempts < n * j.attemptsPerSuccess; attempts++) {
                    if (stop()) throw Error('pickpocket stopped before next owned attempt');
                    if (hp() <= j.hpFloor + p.damage) await heal(Math.min(hp0, j.eatAt + 1));
                    const cursor = Math.max(-1, ...(state()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
                    const at = s.tick();
                    const packBefore = pack();
                    const xpBefore = xp();
                    const hpBefore = hp();
                    uncertain = true;
                    let r = await (deps.pocket ?? runPickpockets)(s, p, {
                        successes: 1,
                        attempts: 1,
                        maxNoProgress: 2,
                        cap: Math.max(1, Math.min(cap, j.cap - j.returnTicks - (s.tick() - start))),
                        hpFloor: j.hpFloor,
                        eatAt: j.eatAt,
                        food: j.food,
                        foodReserve: 0,
                        xpRate: j.xpRate,
                        members: true,
                        stop,
                    });
                    const freshMessages = (state()?.gameMessages ?? []).filter(
                        m => m.type === 0 && m.sender === '' && m.fromSelf === false && Number.isSafeInteger(m.observationId) && m.observationId! > cursor && m.tick >= at && m.tick <= s.tick(),
                    );
                    const success = freshMessages.some(m => m.text === 'You pick the ' + p.pocket + '.');
                    const failed = freshMessages.some(m => m.text === 'You fail to pick the ' + p.pocket + '.');
                    if (r.attempts === 1 && r.eaten === 0 && success !== failed) {
                        const event = success ? 'success' : 'failure';
                        const effect = pocketEffect(p, { items: packBefore, xp: xpBefore, hp: hpBefore }, { items: pack(), xp: xp(), hp: hp() }, event, j.xpRate);
                        if (effect === event) r = { ...r, successes: success ? 1 : 0, failures: failed ? 1 : 0, xp: xp() - xpBefore, kitPreserved: true, failure: '' };
                    }
                    receipts.push(r);
                    if (r.attempts === 0 && r.eaten === 0 && !r.failure && r.kitPreserved && same(pack(), packBefore) && xp() === xpBefore && healthAt(hp(), hpBefore)) {
                        uncertain = false;
                        throw Error('pickpocket no submitted attempt: ' + r.stop);
                    }
                    const known =
                        r.attempts === 1 &&
                        r.kitPreserved &&
                        !r.failure &&
                        ((r.successes === 1 && r.failures === 0 && r.xp === p.xp * j.xpRate) || (r.failures === 1 && r.successes === 0 && r.xp === 0));
                    const text = r.successes === 1 ? 'You pick the ' + p.pocket + '.' : 'You fail to pick the ' + p.pocket + '.';
                    const native = freshMessages.some(m => m.text === text);
                    if (!known || !native) throw Error('pickpocket attempted outcome unknown; no repeat or bank mutation');
                    uncertain = false;
                    for (const [id, num] of Object.entries(r.loot)) loot[Number(id)] = (loot[Number(id)] ?? 0) + num;
                    eaten += r.eaten;
                    verifiedSuccesses += r.successes;
                    verifiedFailures += r.failures;
                    made += r.successes;
                    const damageTick = state()?.player?.combat.lastDamageTick;
                    const failSettleAt = damageTick !== undefined && damageTick >= at ? damageTick + p.stunTicks : at + 3 + p.stunTicks;
                    const settleAt = r.failures ? failSettleAt : at + 2;
                    if (s.tick() < settleAt) {
                        await waitUntil(s, () => cleanupStop() || s.tick() >= settleAt, {
                            timeoutTicks: Math.max(1, settleAt - s.tick()),
                        });
                        if (cleanupStop() && s.tick() < settleAt) throw Error('pickpocket native stun/action settlement stopped');
                    }
                    if (r.failures) {
                        if (state()?.player?.combat.targetType !== 'none' || state()?.nearbyPlayers.length !== 0) {
                            uncertain = true;
                            throw Error('pickpocket known failure healing target/peer changed');
                        }
                        const knownDamage = state()?.player?.combat.lastDamageTick;
                        const knownCombatCycle = (client.localPlayer as any)?.combatCycle;
                        const knownContinuity = () =>
                            state()?.player?.combat.lastDamageTick === knownDamage &&
                            (client.localPlayer as any)?.combatCycle === knownCombatCycle &&
                            state()?.nearbyPlayers.length === 0 &&
                            state()?.player?.combat.targetType === 'none' &&
                            same(controls(), controls0) &&
                            same(gear().map(i => ({ id: i.id, count: i.count, slot: i.slot })), gear0);
                        await heal(hp0, knownContinuity);
                        if (!knownContinuity()) {
                            uncertain = true;
                            throw Error('pickpocket known failure damage changed during healing');
                        }
                        const after = pack();
                        const afterHp = hp();
                        const afterXp = xp();
                        const damage = state()?.player?.combat.lastDamageTick;
                        const combatCycle = (client.localPlayer as any)?.combatCycle;
                        const quietChecks = () => ({
                            alive: alive(),
                            budget: !cleanupStop(),
                            pack: same(pack(), after),
                            hp: !healthFell(hp(), afterHp),
                            xp: xp() === afterXp,
                            controls: same(controls(), controls0),
                            gear: same(gear().map(i => ({ id: i.id, count: i.count, slot: i.slot })), gear0),
                            peers: state()?.nearbyPlayers.length === 0,
                            target: state()?.player?.combat.targetType === 'none',
                            damage: state()?.player?.combat.lastDamageTick === damage,
                            combatCycle: (client.localPlayer as any)?.combatCycle === combatCycle,
                        });
                        const quietValid = () => Object.values(quietChecks()).every(Boolean);
                        const cycle = client.getClientCycle?.();
                        if (!Number.isSafeInteger(cycle) || !Number.isSafeInteger(combatCycle) || combatCycle - cycle > 400) {
                            uncertain = true;
                            throw Error('pickpocket known damage native combat clock unavailable');
                        }
                        const quietTicks = Math.max(2, Math.min(402, combatCycle - cycle + 2, j.cap - 25 - (s.tick() - start)));
                        if (
                            !(await waitUntil(
                                s,
                                () => {
                                    if (!quietValid()) {
                                        uncertain = true;
                                        throw Error('pickpocket known failure quiet settlement changed ' + JSON.stringify({ checks: quietChecks(), tick: s.tick() }));
                                    }
                                    return state()?.player?.combat.inCombat === false;
                                },
                                { timeoutTicks: quietTicks },
                            )) ||
                            !quietValid() ||
                            state()?.player?.combat.inCombat !== false
                        ) {
                            uncertain = true;
                            throw Error('pickpocket known failure combat grace unconfirmed; no next attempt');
                        }
                    }
                }
                if (made !== n) throw Error('pickpocket finite success/attempt budget unmet');
                await heal(hp0);
                console.log('PICKPOCKET_TRIP_BANK_HANDOFF ' + JSON.stringify({ made, verifiedSuccesses, verifiedFailures, eaten, hp: hp(), tick: s.tick() }));
                return made;
            } catch (error) {
                if (!uncertain && alive()) {
                    try {
                        await heal(hp0);
                    } catch (recovery) {
                        throw Error(String(error) + '; healing ' + String(recovery));
                    }
                }
                throw error;
            }
        },
    };
    const bankRunner = deps.bank;
    if (!bankRunner) throw Error('pickpocket trip requires deps.bank or deps.runBankProfile');
    const result = await bankRunner(
        s,
        { ...j, family: 'pickpocket', recipe: j.profile, cap: j.cap - 20, returnTicks: j.returnTicks - 20 },
        profile,
        () => pocketTripStop(s.name ?? '', requestStop) || !alive(),
    );
    let balanced = false;
    let bankAudit: Record<number, number> | undefined;
    if (!result.recoveryDeferred && !uncertain && result.atBank && atBank()) {
        await open();
        const actual = all();
        const ids = new Set([...Object.keys(baseline), ...Object.keys(actual), ...Object.keys(loot)]);
        balanced = [...ids].every(id => (actual[Number(id)] ?? 0) - (baseline[Number(id)] ?? 0) === (loot[Number(id)] ?? 0) - (Number(id) === j.food ? eaten : 0));
        bankAudit = stock(s.bankObservation!()!.items);
        await s.bot.closeBank();
    }
    const preserved = same(gear().map(i => ({ id: i.id, count: i.count, slot: i.slot })), gear0) && same(controls(), controls0) && alive();
    const paidXp = xp() - xp0;
    const exactXp = paidXp === verifiedSuccesses * p.xp * j.xpRate;
    return {
        ...result,
        ok: result.ok && balanced && preserved && exactXp && hp() >= hp0,
        verifiedSuccesses,
        verifiedFailures,
        eaten,
        loot,
        balanced,
        preserved,
        exactXp,
        paidXp,
        bankAudit,
        receipts,
        recoveryDeferred: result.recoveryDeferred || uncertain,
        scope: 'finite declared native pickpocket profile, owned bank food/refills, single-attempt known receipts and final fresh bank audit',
    };
}

// ---------------------------------------------------------------------------
// 3. Thieving Stalls + Line of Sight (`thieving:stalls`)
// ---------------------------------------------------------------------------
type Stock = readonly { id: number; count: number }[];
const stockCount = (items: Stock, id: number) => countById(items, id);

export function stallEffect(recipe: StallRecipe, before: Stock, after: Stock, xpBefore: number, xpAfter: number) {
    const gains = recipe.loot.map(id => ({ id, amount: stockCount(after, id) - stockCount(before, id) }));
    return gains.filter(x => x.amount === 1).length === 1 && gains.every(x => x.amount === 0 || x.amount === 1) && xpAfter > xpBefore;
}

export async function stealStall(s: Session, name: string, maximum: number, cap: number, stop: () => boolean = () => false) {
    if (!Number.isSafeInteger(maximum) || maximum < 1 || !Number.isSafeInteger(cap) || cap < 1) throw Error('invalid stall order');
    const r = stallRecipes().find(x => x.name === name);
    if (!r) throw Error('unknown native stall');
    if (r.name === BAKERY_STALL) return stealBakeryStall(s, r, maximum, cap, stop);
    const life = watchProductionLife(s, stop);
    const start = s.tick();
    const over = () => life.stopped() || s.tick() - start >= cap;
    const inv = () => s.sdk.getInventory().map(i => ({ id: i.id, count: i.count }));
    const xp = () => s.sdk.getSkillXp('Thieving') ?? 0;
    const initial = inv();
    const xp0 = xp();
    let made = 0;
    let detail = '';
    let attempts = 0;
    const loot: Record<number, number> = {};
    const sight = (await stallSight(s, r)) ?? (() => true);
    const watched = () => {
        const st = s.sdk.getState();
        return !!st?.player && stallWatched(r, st.player, st.nearbyNpcs ?? [], sight);
    };
    try {
        if ((s.sdk.getSkill('Thieving')?.level ?? 0) < r.level) throw Error('stall thieving level short');
        while (made < maximum && !over()) {
            if (s.sdk.getInventory().length >= 28) throw Error('stall inventory full; bank retained outputs');
            const loc = () => s.sdk.getState()?.nearbyLocs.find(l => l.id === r.loc);
            if (!loc()) await waitUntil(s, () => !!loc() || over(), { timeoutTicks: Math.min(r.respawn + 10, Math.max(1, cap - (s.tick() - start))) });
            if (over()) break;
            const target = loc();
            if (!target) throw Error('native stall absent after respawn budget');
            if (watched()) {
                await waitUntil(s, () => !watched() || over(), { timeoutTicks: Math.min(32, Math.max(1, cap - (s.tick() - start))) });
                if (over()) break;
                if (watched()) continue;
            }
            const before = inv();
            const beforeXp = xp();
            attempts++;
            const sent = await s.sdk.sendInteractLoc(target.x, target.z, target.id, 2);
            if (!sent.success) throw Error('native stall interaction rejected');
            await waitUntil(s, () => stallEffect(r, before, inv(), beforeXp, xp()) || over(), {
                timeoutTicks: Math.min(12, Math.max(1, cap - (s.tick() - start))),
            });
            if (!stallEffect(r, before, inv(), beforeXp, xp())) {
                if (!r.questGate && !over() && attempts < maximum * 4 + 8) {
                    await waitTicks(s, 1);
                    continue;
                }
                throw Error(r.questGate ? 'stall no progress; check Fremennik Trials gate/owner/guard visibility' : 'stall no progress; owner/guard state did not settle');
            }
            for (const id of r.loot) {
                const n = stockCount(inv(), id) - stockCount(before, id);
                if (n) loot[id] = (loot[id] ?? 0) + n;
            }
            made++;
        }
        if (made !== maximum) throw Error(life.reason() || 'stall tick budget');
    } catch (error) {
        detail = String(error);
    }
    const final = inv();
    const preserved = initial.every(i => stockCount(final, i.id) === stockCount(initial, i.id) + (loot[i.id] ?? 0));
    detail ||= life.reason();
    const offlineAsk = made < maximum && /absent after respawn budget/i.test(detail)
        ? offlineRespawnAsk({ waitTicks: Math.max(r.respawn, 20), rerunCostTicks: 15, targetMet: made === maximum })
        : null;
    if (offlineAsk) detail = `${detail} ${offlineAsk}`;
    return { ok: !detail && made === maximum && preserved, made, attempts, loot, preserved, xpGain: xp() - xp0, ticks: s.tick() - start, detail };
}

export const BAKERY_STALL = 'stealing_bakery_stall';

/** The baker's stall steals from the tucked tile east of the east stall (stealAtBakerTuck), with the stealStall receipt. */
async function stealBakeryStall(s: Session, r: StallRecipe, maximum: number, cap: number, stop: () => boolean) {
    const life = watchProductionLife(s, stop);
    const start = s.tick();
    const inv = () => s.sdk.getInventory().map(i => ({ id: i.id, count: i.count }));
    const xp = () => s.sdk.getSkillXp('Thieving') ?? 0;
    const initial = inv();
    const xp0 = xp();
    const made = () => r.loot.reduce((n, id) => n + stockCount(inv(), id) - stockCount(initial, id), 0);
    let detail = '';
    let attempts = 0;
    try {
        if ((s.sdk.getSkill('Thieving')?.level ?? 0) < r.level) throw Error('stall thieving level short');
        const t = await stealAtBakerTuck(s, { done: () => life.stopped() || made() >= maximum, deadline: start + cap });
        attempts = t.stolen + t.refused;
        if (made() < maximum) throw Error(life.reason() || `stall tick budget (${t.why})`);
    } catch (error) {
        detail = String(error);
    }
    const final = inv();
    const loot: Record<number, number> = {};
    for (const id of r.loot) {
        const n = stockCount(final, id) - stockCount(initial, id);
        if (n) loot[id] = n;
    }
    const preserved = initial.every(i => stockCount(final, i.id) === stockCount(initial, i.id) + (loot[i.id] ?? 0));
    detail ||= life.reason();
    return { ok: !detail && made() === maximum && preserved, made: made(), attempts, loot, preserved, xpGain: xp() - xp0, ticks: s.tick() - start, detail };
}

// ---------------------------------------------------------------------------
// 4. Nature Chest (`thieving:nature-chest`)
// ---------------------------------------------------------------------------
export const NATURE_CHEST = 2567;
export const NATURE_RUNE = 561;
export const THIEVING_COINS_ID = 995;

export interface ChestOptions {
    x: number;
    z: number;
    level: number;
    maxLoots: number;
    cap: number;
    idleTicks: number;
}

export function chestOptions(env: Record<string, string | undefined> = process.env): ChestOptions {
    const read = (k: string, fallback: number | undefined, min: number, max: number) => {
        const n = env[k] === undefined ? fallback : Number(env[k]);
        if (n === undefined || !Number.isSafeInteger(n) || n < min || n > max) throw Error(`invalid ${k}`);
        return n;
    };
    return {
        x: read('CHEST_X', undefined, 1, 16383),
        z: read('CHEST_Z', undefined, 1, 16383),
        level: read('CHEST_LEVEL', undefined, 0, 3),
        maxLoots: read('MAX_LOOTS', 10, 1, 10000),
        cap: read('CAP', 1000, 1, 100000),
        idleTicks: read('IDLE_TICKS', 100, 1, 1000),
    };
}

const totalStateId = (s: BotWorldState, id: number) => countById(s.inventory, id);
const stateThievingXp = (s: BotWorldState) => s.skills.find(k => k.name === 'Thieving')?.experience ?? 0;
const stateHpLevel = (s: BotWorldState) => s.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;
const natureKit = (s: BotWorldState) =>
    JSON.stringify(
        [...s.inventory.filter(i => i.id !== NATURE_RUNE && i.id !== THIEVING_COINS_ID).reduce((m, i) => m.set(i.id, (m.get(i.id) ?? 0) + i.count), new Map<number, number>())].sort(
            (a, b) => a[0] - b[0],
        ),
    );

export function natureChestEffect(before: BotWorldState, after: BotWorldState) {
    const nature = totalStateId(after, NATURE_RUNE) - totalStateId(before, NATURE_RUNE);
    const coins = totalStateId(after, THIEVING_COINS_ID) - totalStateId(before, THIEVING_COINS_ID);
    if (natureKit(before) !== natureKit(after) || stateHpLevel(after) !== stateHpLevel(before)) throw Error('chest assets or health changed');
    if (nature === 0 && coins === 0 && stateThievingXp(after) === stateThievingXp(before)) return false;
    if (nature !== 1 || coins !== 3 || stateThievingXp(after) <= stateThievingXp(before)) throw Error('nature chest effect does not reconcile');
    return true;
}

export async function runNatureChest(
    d: {
        state: () => BotWorldState | null;
        tick: () => number;
        stopped: () => boolean;
        act: (x: number, z: number, id: number, option: number) => Promise<{ success: boolean }>;
        wait: (test: () => boolean, ticks: number) => Promise<boolean>;
        step: () => Promise<void>;
    },
    o: ChestOptions,
) {
    if (!Number.isSafeInteger(o.maxLoots) || o.maxLoots < 1 || !Number.isSafeInteger(o.cap) || o.cap < 1 || !Number.isSafeInteger(o.idleTicks) || o.idleTicks < 1) {
        throw Error('invalid chest bounds');
    }
    const initial = d.state();
    if (!initial?.player || stateHpLevel(initial) < 1) throw Error('chest state unknown');
    if ((initial.skills.find(k => k.name === 'Thieving')?.level ?? 0) < 28) throw Error('nature chest requires Thieving28');
    if (initial.inventory.length + Number(totalStateId(initial, NATURE_RUNE) === 0) + Number(totalStateId(initial, THIEVING_COINS_ID) === 0) > 28) {
        throw Error('nature chest needs reward space');
    }
    const start = d.tick();
    let progress = start;
    let loots = 0;
    const state = () => {
        const s = d.state();
        if (!s?.player) throw Error('chest session ended');
        if (d.stopped()) throw Error('chest stopped');
        if (d.tick() - start >= o.cap) throw Error('chest tick cap');
        if (s.player.level !== o.level || Math.max(Math.abs(s.player.worldX - o.x), Math.abs(s.player.worldZ - o.z)) > 2) {
            throw Error('start beside chest on its floor');
        }
        if (s.player.isDead || s.player.lifeId !== initial.player!.lifeId || stateHpLevel(s) !== stateHpLevel(initial)) {
            throw Error('chest health or life changed');
        }
        return s;
    };
    while (loots < o.maxLoots) {
        const s = state();
        if (d.tick() - progress >= o.idleTicks) throw Error('nature chest no progress');
        const chest = s.nearbyLocs.find(l => l.id === NATURE_CHEST && l.x === o.x && l.z === o.z && l.level === o.level && l.reachable !== false);
        const option = chest?.optionsWithIndex.find(v => /^Search for traps$/i.test(v.text));
        if (!chest || !option) {
            await d.step();
            continue;
        }
        if (!(await d.act(chest.x, chest.z, chest.id, option.opIndex)).success) throw Error('nature chest action refused');
        const hit = await d.wait(() => natureChestEffect(s, state()), Math.min(20, o.cap - (d.tick() - start)));
        if (!hit) throw Error('nature chest reward unobserved');
        loots++;
        progress = d.tick();
        if (loots < o.maxLoots) await d.step();
    }
    const final = state();
    if (
        totalStateId(final, NATURE_RUNE) - totalStateId(initial, NATURE_RUNE) !== loots ||
        totalStateId(final, THIEVING_COINS_ID) - totalStateId(initial, THIEVING_COINS_ID) !== loots * 3 ||
        natureKit(final) !== natureKit(initial)
    ) {
        throw Error('nature chest total does not reconcile');
    }
    return { loots, natureRunes: loots, coins: loots * 3, ticks: d.tick() - start };
}

// ---------------------------------------------------------------------------
// 5. Blood Chest (`thieving:blood-chest`)
// ---------------------------------------------------------------------------
export const CHEST = 2569;
export const BLOOD_RUNE = 565;
export const THIEVING_LEVEL = 59;
export const RUNES_PER_LOOT = 2;
export const COINS_PER_LOOT = 500;
export const CHESTS = [
    { x: 2586, z: 9734 },
    { x: 2586, z: 9737 },
];
export const ARRIVAL = { x: 2584, z: 3337 };
export const BLOOD_BANK = { x: 2615, z: 3332 };
export const BLOOD_STAGE = { x: 2585, z: 9736 };
export const DOOR = { id: 2554, x: 2565, z: 3356 };
export const LADDER_DOWN = { id: 1754, x: 2562, z: 3356 };
// The chaos druid room of the Ardougne tower, west of DOOR. LADDER_DOWN fills 2562,3356: a walk there never moves the
// player (live HaggisIron herb-druids t1654-1723 sent 23 such walks), so the bot stands on ARDY_DRUID_STAND.
export const ARDY_DRUID_ROOM = { x0: 2560, x1: 2564, z0: 3354, z1: 3359 };
export const ARDY_DRUID_STAND = { x: 2563, z: 3356 };
/** The walk that brings a player into the druid room, or null when it stands in it already. */
export function ardyDruidRoomWalk(p: { worldX?: number; worldZ?: number; level?: number } | null | undefined): { x: number; z: number } | null {
    const r = ARDY_DRUID_ROOM;
    const inside = !!p && (p.level ?? 0) === 0 && (p.worldX ?? -1) >= r.x0 && (p.worldX ?? -1) <= r.x1 && (p.worldZ ?? -1) >= r.z0 && (p.worldZ ?? -1) <= r.z1;
    return inside ? null : ARDY_DRUID_STAND;
}
export const LADDER_UP = { id: 1755, x: 2562, z: 9756 };
export const LADDER_FOOT = { x: 2563, z: 9756 };
export const RESPAWN_TICKS = 406;
export const EXIT_TICKS = 400;
export const PICK_LIMIT = 80;
const WALK_FAILS = 6;
export const FAR_RADIUS = 100;
export const TRAVEL_TICKS = 3000;
export const BANK_FOOD = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout', 'Cake'];
export const FED_SHARE = 0.75;
export const LEAVE_SHARE = 0.6;
export const MEAL_LIMIT = 40;
export const REGEN_TICKS = 100;
const EAT_DELAY_TICKS = 3;
const PACK_SLOTS = 28;

export interface BloodOptions {
    maxLoots: number;
    cap: number;
    idleTicks: number;
    bankEvery: number;
}
export type BloodStop = 'target' | 'cap' | 'hp' | 'idle';
export interface BloodResult {
    ok: boolean;
    stop: BloodStop;
    targetMet: boolean;
    conserved: boolean;
    loots: number;
    runes: number;
    coins: number;
    bankedRunes: number;
    bankedCoins: number;
    startRunes: number;
    startCoins: number;
    bankTrips: number;
    picks: number;
    entries: number;
    meals: number;
    ticks: number;
    hpMin: number;
    died: false;
}
export interface BloodDeps {
    state(): BotWorldState | null;
    tick(): number;
    stopped(): boolean;
    walkSurface(x: number, z: number): Promise<boolean>;
    travel(x: number, z: number, ticks: number): Promise<boolean>;
    walkDungeon(x: number, z: number, tolerance: number): Promise<boolean>;
    act(x: number, z: number, id: number, option: number): Promise<{ success: boolean }>;
    wait(test: () => boolean, ticks: number): Promise<boolean>;
    step(): Promise<void>;
    bank(food: boolean): Promise<{ runes: number; coins: number; food: number }>;
    eat(item: BotWorldState['inventory'][number]): Promise<{ success: boolean }>;
    log(line: string): void;
}

export function bloodOptions(tickCap: string | undefined, env: Record<string, string | undefined> = process.env): BloodOptions {
    const read = (k: string, raw: string | undefined, fallback: number | undefined, min: number, max: number) => {
        const n = raw === undefined ? fallback : Number(raw);
        if (n === undefined || !Number.isSafeInteger(n) || n < min || n > max) throw Error(`invalid ${k}`);
        return n;
    };
    const argument = read('tickCap', tickCap, undefined, EXIT_TICKS, 1000000);
    const cap = Math.min(argument, read('CAP', env.CAP, argument, EXIT_TICKS, 1000000));
    return {
        maxLoots: read('MAX_LOOTS', env.MAX_LOOTS, 2, 1, 10000),
        cap,
        idleTicks: read('IDLE_TICKS', env.IDLE_TICKS, 700, 1, 850),
        bankEvery: read('BANK_EVERY', env.BANK_EVERY, 50, 1, 10000),
    };
}

const bloodSkill = (s: BotWorldState, name: string) => s.skills.find(k => k.name === name);
const bloodHp = (s: BotWorldState) => bloodSkill(s, 'Hitpoints')?.level ?? 0;
const bloodBaseHp = (s: BotWorldState) => bloodSkill(s, 'Hitpoints')?.baseLevel ?? 0;
const bloodFed = (s: BotWorldState) => bloodHp(s) >= Math.ceil(bloodBaseHp(s) * FED_SHARE);
const bloodEdible = (s: BotWorldState) => s.inventory.find(i => i.optionsWithIndex.some(v => /^Eat$/i.test(v.text)));
const bloodCheb = (s: BotWorldState, t: { x: number; z: number }) => Math.max(Math.abs(s.player!.worldX - t.x), Math.abs(s.player!.worldZ - t.z));
const bloodKit = (s: BotWorldState) =>
    s.inventory.filter(i => i.id !== BLOOD_RUNE && i.id !== THIEVING_COINS_ID).reduce((m, i) => m.set(i.id, (m.get(i.id) ?? 0) + i.count), new Map<number, number>());
const bloodKitKept = (before: BotWorldState, after: BotWorldState) => {
    const now = bloodKit(after);
    return [...bloodKit(before)].every(([id, count]) => (now.get(id) ?? 0) >= count);
};

export type BloodZone = 'dungeon' | 'tower' | 'surface' | 'other';
export function bloodZone(s: BotWorldState): BloodZone {
    const p = s.player;
    if (!p || p.level !== 0) return 'other';
    if (p.worldZ >= 9700 && p.worldZ <= 9770 && p.worldX >= 2550 && p.worldX <= 2600) return 'dungeon';
    if (p.worldX >= 2555 && p.worldX < DOOR.x && p.worldZ >= 3352 && p.worldZ <= 3360) return 'tower';
    return p.worldZ < 6400 ? 'surface' : 'other';
}

export function bloodChestEffect(before: BotWorldState, after: BotWorldState) {
    const runes = totalStateId(after, BLOOD_RUNE) - totalStateId(before, BLOOD_RUNE);
    const coins = totalStateId(after, THIEVING_COINS_ID) - totalStateId(before, THIEVING_COINS_ID);
    const gained = (bloodSkill(after, 'Thieving')?.experience ?? 0) > (bloodSkill(before, 'Thieving')?.experience ?? 0);
    if (runes === 0 && coins === 0 && !gained) return false;
    if (runes !== RUNES_PER_LOOT || coins !== COINS_PER_LOOT || !gained) throw Error('blood chest effect does not reconcile');
    if (!bloodKitKept(before, after)) throw Error('blood chest assets changed');
    return bloodZone(after) === 'surface';
}

export function bloodRefusal(s: BotWorldState, o: BloodOptions) {
    const thieving = bloodSkill(s, 'Thieving')?.level ?? 0;
    if (thieving < THIEVING_LEVEL) return `blood chest refused: Thieving ${thieving} is below level ${THIEVING_LEVEL}`;
    const zone = bloodZone(s);
    if (zone === 'other') return 'blood chest refused: start on the ground floor, or in the chest dungeon';
    if (zone !== 'surface' && bloodHp(s) * 2 < bloodBaseHp(s) && !bloodEdible(s)) return 'blood chest refused: Hitpoints are below half';
    if (s.inventory.length + Number(totalStateId(s, BLOOD_RUNE) === 0) + Number(totalStateId(s, THIEVING_COINS_ID) === 0) > 28) {
        return 'blood chest refused: the pack has no room for the reward';
    }
    if (o.maxLoots * COINS_PER_LOOT + totalStateId(s, THIEVING_COINS_ID) > 2147483647) return 'blood chest refused: the coin stack would overflow';
    return null;
}

class BloodHalt extends Error {
    constructor(readonly stop: Exclude<BloodStop, 'target'>) {
        super(stop);
    }
}

export async function runBloodChest(d: BloodDeps, o: BloodOptions): Promise<BloodResult> {
    const initial = d.state();
    if (!initial?.player || bloodHp(initial) < 1) throw Error('blood chest state unknown');
    const refused = bloodRefusal(initial, o);
    if (refused) throw Error(refused);
    const start = d.tick();
    const startRunes = totalStateId(initial, BLOOD_RUNE);
    const startCoins = totalStateId(initial, THIEVING_COINS_ID);
    const ready = CHESTS.map(() => 0);
    let progress = start;
    let loots = 0;
    let sinceBank = 0;
    let picks = 0;
    let entries = 0;
    let seen = bloodZone(initial);
    let entryPicks = 0;
    let hpMin = bloodHp(initial);
    let trip = 0;
    let tripStart: number | null = null;
    let walkFails = 0;
    let bankedRunes = 0;
    let bankedCoins = 0;
    let bankTrips = 0;
    let meals = 0;
    let stop: BloodStop = 'target';
    const eaten = new Map<number, number>();
    const observe = () => {
        const s = d.state();
        if (!s?.player) throw Error('blood chest session ended');
        if (d.stopped()) throw Error('blood chest stopped');
        if (s.player.isDead || s.player.lifeId !== initial.player!.lifeId) throw Error('blood chest died');
        if (d.tick() - start >= o.cap) throw Error('blood chest tick cap');
        const zone = bloodZone(s);
        if (zone === 'tower') {
            entryPicks = 0;
            if (seen === 'surface') entries++;
        }
        seen = zone;
        hpMin = Math.min(hpMin, bloodHp(s));
        return s;
    };
    const checkpoint = () => {
        const s = observe();
        if (bloodHp(s) < Math.ceil(bloodBaseHp(s) * LEAVE_SHARE)) throw new BloodHalt('hp');
        if (d.tick() - start >= o.cap - EXIT_TICKS) throw new BloodHalt('cap');
        if (d.tick() - progress >= o.idleTicks) throw new BloodHalt('idle');
        return s;
    };
    const moved = async (ok: boolean, what: string) => {
        if (ok) {
            walkFails = 0;
            return;
        }
        if (++walkFails >= WALK_FAILS) throw Error(`blood chest walk failed: ${what}`);
        await d.step();
    };
    const bank = async (food = false) => {
        const s = observe();
        if (!food && totalStateId(s, BLOOD_RUNE) === 0 && totalStateId(s, THIEVING_COINS_ID) === 0) return;
        for (let i = 0; bloodCheb(observe(), BLOOD_BANK) > 2; i++) {
            if (i >= WALK_FAILS) throw Error('blood chest walk failed: bank');
            await d.walkSurface(BLOOD_BANK.x, BLOOD_BANK.z);
        }
        const r = await d.bank(food);
        const after = observe();
        if (totalStateId(after, BLOOD_RUNE) !== 0 || totalStateId(after, THIEVING_COINS_ID) !== 0) throw Error('blood chest bank left loot in the pack');
        bankedRunes += r.runes;
        bankedCoins += r.coins;
        bankTrips++;
        sinceBank = 0;
        d.log(`BLOOD_BANK ${JSON.stringify({ trip: bankTrips, runes: r.runes, coins: r.coins, food: r.food, tick: d.tick() - start })}`);
    };
    const enter = async (s: BotWorldState) => {
        if (bloodCheb(s, DOOR) > 1) {
            await moved(await d.walkSurface(DOOR.x, DOOR.z), 'door');
            return;
        }
        if (!s.nearbyLocs.some(l => l.id === DOOR.id && l.x === DOOR.x && l.z === DOOR.z)) {
            await d.step();
            return;
        }
        if (entryPicks >= PICK_LIMIT) throw Error('blood chest door not picked');
        entryPicks++;
        picks++;
        const sent = d.tick();
        if (!(await d.act(DOOR.x, DOOR.z, DOOR.id, 2)).success) {
            await d.step();
            return;
        }
        await d.wait(
            () => {
                const n = observe();
                return bloodZone(n) === 'tower' || n.gameMessages.some(m => m.tick >= sent && /fail to pick|activated a trap/i.test(m.text));
            },
            6,
        );
        await d.step();
    };
    const climb = async (at: { id: number; x: number; z: number }, to: BloodZone) => {
        if (!(await d.act(at.x, at.z, at.id, 1)).success) {
            await moved(false, `ladder ${at.id}`);
            return;
        }
        await moved(await d.wait(() => bloodZone(observe()) === to, 30), `ladder ${at.id}`);
    };
    const loot = async (s: BotWorldState) => {
        if (bloodCheb(s, BLOOD_STAGE) > 2) {
            await moved(await d.walkDungeon(BLOOD_STAGE.x, BLOOD_STAGE.z, 1), 'chest stage');
            return;
        }
        if (tripStart !== null) {
            trip = d.tick() - tripStart;
            tripStart = null;
            d.log(`BLOOD_TRIP ${JSON.stringify({ ticks: trip, picks, hp: bloodHp(s), npcs: s.nearbyNpcs.filter(n => n.name !== '').map(n => n.name) })}`);
        }
        const index = CHESTS.findIndex(c => s.nearbyLocs.some(l => l.id === CHEST && l.x === c.x && l.z === c.z && l.level === 0 && l.reachable !== false));
        if (index < 0) {
            await d.step();
            return;
        }
        const chest = CHESTS[index]!;
        const option = s.nearbyLocs.find(l => l.id === CHEST && l.x === chest.x && l.z === chest.z)?.optionsWithIndex.find(v => /^Search for traps$/i.test(v.text));
        if (!option) {
            await d.step();
            return;
        }
        if (!(await d.act(chest.x, chest.z, CHEST, option.opIndex)).success) {
            await d.step();
            return;
        }
        if (!(await d.wait(() => bloodChestEffect(s, observe()), 30))) return;
        loots++;
        sinceBank++;
        progress = d.tick();
        ready[index] = progress + RESPAWN_TICKS;
        d.log(`BLOOD_LOOT ${JSON.stringify({ loot: loots, chest, tick: d.tick() - start, hp: bloodHp(observe()) })}`);
    };
    const heal = async () => {
        let stocked = false;
        for (let i = 0; i < MEAL_LIMIT; i++) {
            const s = observe();
            const food = bloodEdible(s);
            if (bloodFed(s)) return true;
            if (!food && !stocked) {
                stocked = true;
                await bank(true);
                continue;
            }
            if (!food) {
                const need = Math.ceil(bloodBaseHp(s) * FED_SHARE) - bloodHp(s);
                const ticks = (need + 1) * REGEN_TICKS;
                if (d.tick() - start + ticks > o.cap - EXIT_TICKS) break;
                d.log(`BLOOD_REGEN ${JSON.stringify({ hp: bloodHp(s), need, ticks, tick: d.tick() - start })}`);
                const healed = await d.wait(() => bloodFed(observe()), ticks);
                progress = d.tick();
                return healed;
            }
            const before = bloodHp(s);
            const held = totalStateId(s, food.id);
            if (!(await d.eat(food)).success) throw Error('blood chest food refused');
            if (!(await d.wait(() => { const n = observe(); return bloodHp(n) > before && totalStateId(n, food.id) < held; }, 8))) {
                throw Error('blood chest food effect unobserved');
            }
            meals++;
            eaten.set(food.id, (eaten.get(food.id) ?? 0) + 1);
            d.log(`BLOOD_MEAL ${JSON.stringify({ meal: meals, id: food.id, before, hp: bloodHp(observe()), tick: d.tick() - start })}`);
            const next = d.tick() + EAT_DELAY_TICKS;
            await d.wait(() => d.tick() >= next, EAT_DELAY_TICKS + 1);
        }
        return bloodFed(observe());
    };
    const from = initial.player!;
    const where = `${from.worldX},${from.worldZ},${from.level}`;
    if (bloodZone(initial) === 'surface' && bloodCheb(initial, BLOOD_BANK) > FAR_RADIUS && bloodCheb(initial, DOOR) > FAR_RADIUS) {
        const budget = Math.min(TRAVEL_TICKS, o.cap - EXIT_TICKS);
        d.log(`BLOOD_TRAVEL ${JSON.stringify({ from: where, to: BLOOD_BANK, budget })}`);
        const ok = await d.travel(BLOOD_BANK.x, BLOOD_BANK.z, budget);
        const s = observe();
        if (!ok || bloodCheb(s, BLOOD_BANK) > FAR_RADIUS) {
            throw Error(`blood chest travel failed: start ${where} did not reach the Ardougne bank, stopped at ${s.player!.worldX},${s.player!.worldZ},${s.player!.level}`);
        }
        d.log(`BLOOD_TRAVEL_ARRIVED ${JSON.stringify({ at: `${s.player!.worldX},${s.player!.worldZ}`, tick: d.tick() - start })}`);
        progress = d.tick();
    }
    for (let again = true; again; ) {
        stop = 'target';
        try {
            while (loots < o.maxLoots) {
                const s = checkpoint();
                const zone = bloodZone(s);
                if (zone === 'surface') {
                    if (sinceBank >= o.bankEvery) {
                        await bank();
                        continue;
                    }
                    if (!bloodFed(s)) {
                        if (!(await heal())) throw new BloodHalt('hp');
                        tripStart = null;
                        continue;
                    }
                    if (d.tick() < Math.min(...ready) - trip) {
                        await d.step();
                        continue;
                    }
                    tripStart ??= d.tick();
                    await enter(s);
                } else if (zone === 'tower') {
                    tripStart ??= d.tick();
                    await climb(LADDER_DOWN, 'dungeon');
                } else if (zone === 'dungeon') await loot(s);
                else throw Error('blood chest left its route');
            }
        } catch (e) {
            if (!(e instanceof BloodHalt)) throw e;
            stop = e.stop;
        }
        for (let i = 0; i < WALK_FAILS * 2 && bloodZone(observe()) === 'dungeon'; i++) {
            if (bloodCheb(observe(), LADDER_FOOT) > 2) await d.walkDungeon(LADDER_FOOT.x, LADDER_FOOT.z, 1);
            else await climb(LADDER_UP, 'tower');
        }
        for (let i = 0; i < WALK_FAILS && bloodZone(observe()) === 'tower'; i++) {
            if ((await d.act(DOOR.x, DOOR.z, DOOR.id, 1)).success) await d.wait(() => bloodZone(observe()) === 'surface', 12);
            else await d.step();
        }
        if (bloodZone(observe()) !== 'surface') throw Error('blood chest exit failed');
        again = stop === 'hp' && (await heal());
    }
    await bank();
    const final = observe();
    const runes = loots * RUNES_PER_LOOT;
    const coins = loots * COINS_PER_LOOT;
    const kept = bloodKit(final);
    const conserved =
        bankedRunes === startRunes + runes &&
        bankedCoins === startCoins + coins &&
        [...bloodKit(initial)].every(([id, count]) => (kept.get(id) ?? 0) + (eaten.get(id) ?? 0) >= count);
    if (!conserved) throw Error('blood chest total does not reconcile');
    const targetMet = stop === 'target' && loots === o.maxLoots;
    return {
        ok: targetMet,
        stop,
        targetMet,
        conserved,
        loots,
        runes,
        coins,
        bankedRunes,
        bankedCoins,
        startRunes,
        startCoins,
        bankTrips,
        picks,
        entries,
        meals,
        ticks: d.tick() - start,
        hpMin,
        died: false,
    };
}

export function failureResult(error: unknown) {
    const failure = String(error);
    return { ok: false, stop: /refused/.test(failure) ? 'refused' : 'failed', failure };
}

export async function walkBloodDungeon(d: PathDeps, x: number, z: number, tolerance: number, stopped: () => boolean) {
    return (await walkPath(d, [{ x, z, tol: tolerance }], { maxTicks: 150, stop: stopped })).ok;
}

export async function runBloodChestSession(
    s: Session,
    o: BloodOptions,
    stop: () => boolean,
    log: (line: string) => void = console.log,
    deps?: GatherExternalDeps,
) {
    let ended = false;
    void s.ended.then(() => {
        ended = true;
    });
    const held = (id: number) => s.sdk.getState()?.inventory.find(i => i.id === id);
    const deposit = async (id: number) => {
        const item = held(id);
        return item ? depositObserved(s, { id, name: item.name }) : 0;
    };
    const pack = (id: number) => countById((s.sdk.getState()?.inventory ?? []), id);
    const restock = async () => {
        await waitUntil(s, () => (s.sdk.getState()?.bank?.items.length ?? 0) > 0, { timeoutTicks: 10 });
        let remRoom = Math.max(0, PACK_SLOTS - 2 - (s.sdk.getState()?.inventory.length ?? PACK_SLOTS));
        const items = s.sdk.getState()?.bank?.items ?? [];
        const plan: { id: number; name: string; amount: number; before: number }[] = [];
        for (const name of BANK_FOOD) {
            const row = items.find(i => i.name === name);
            const n = Math.min(remRoom, row?.count ?? 0);
            if (!row || n <= 0) continue;
            plan.push({ id: row.id, name, amount: n, before: pack(row.id) });
            remRoom -= n;
        }
        if (!plan.length) return 0;
        if (hasFastBankDirect(s)) {
            const wRes = await withdrawBatchFast(s as any, plan.map(p => ({ id: p.id, amount: p.amount })), fastBankWaitUntil(s as any), { timeoutTicks: 8, asNote: false });
            if (!wRes.ok) {
                const missing = plan.find(p => pack(p.id) < p.before + p.amount);
                if (missing) throw Error(`blood chest food withdraw unobserved: ${missing.name}`);
            }
            return plan.reduce((sum, p) => sum + Math.max(0, pack(p.id) - p.before), 0);
        }
        let taken = 0;
        for (const req of plan) {
            const row = s.sdk.getState()?.bank?.items.find(i => i.id === req.id);
            if (!row) continue;
            await s.bot.withdrawItem(row, req.amount);
            if (!(await waitUntil(s, () => pack(req.id) >= req.before + req.amount, { timeoutTicks: 8 }))) throw Error(`blood chest food withdraw unobserved: ${req.name}`);
            taken += req.amount;
        }
        return taken;
    };
    return runBloodChest(
        {
            state: () => s.sdk.getState(),
            tick: () => s.tick(),
            stopped: () => ended || stop(),
            walkSurface: async (x, z) => (await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { legTimeoutTicks: 150 })).ok,
            travel: async (x, z, ticks) => {
                if (!deps?.walkFar) throw Error('blood chest far travel requires deps.walkFar');
                const ac = new AbortController();
                const end = s.tick() + ticks;
                const off = s.onTick(() => {
                    if (s.tick() >= end || ended || stop()) ac.abort('blood chest travel budget');
                });
                try {
                    return (await deps.walkFar(s, await getWorld(), { x, z, level: 0 }, 150, { signal: ac.signal })).ok && !ac.signal.aborted;
                } finally {
                    off();
                }
            },
            walkDungeon: async (x, z, tolerance) => {
                const life = s.sdk.getState()?.player?.lifeId;
                return walkBloodDungeon(await sessionWalker(s), x, z, tolerance, () => {
                    const p = s.sdk.getState()?.player;
                    return ended || !p || p.isDead || p.lifeId !== life || stop();
                });
            },
            act: (x, z, id, option) => s.sdk.sendInteractLoc(x, z, id, option),
            wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
            step: () => waitTicks(s, 1),
            bank: async food => {
                const opened = hasFastBankDirect(s)
                    ? await ensureBankOpen(s as any, { timeoutTicks: 12, stop: () => ended || stop() })
                    : await s.bot.openBank().then(r => ({ ok: r.success, message: r.message }));
                if (!opened.ok) throw Error(`blood chest bank: ${opened.message ?? 'open failed'}`);
                const runes = await deposit(BLOOD_RUNE);
                const coins = await deposit(THIEVING_COINS_ID);
                const taken = food ? await restock() : 0;
                await s.bot.closeBank();
                return { runes, coins, food: taken };
            },
            eat: item => s.bot.eatFood(item),
            log,
        },
        o,
    );
}

// ---------------------------------------------------------------------------
// 6. Goldfarm Helpers & Knights (`thieving:knights`, `thieving:knights-stable`)
// ---------------------------------------------------------------------------
export type Tile = { x: number; z: number };
export const KNIGHT_SPOT: Tile = { x: 2653, z: 3302 };
export const KNIGHT_PATROL_WAYPOINTS: readonly Tile[] = [
    KNIGHT_SPOT,
    { x: 2662, z: 3305 },
    { x: 2662, z: 3294 },
    { x: 2652, z: 3292 },
    { x: 2647, z: 3306 },
];
/** Coins from the knights at the market of Ardougne until the pack holds `goal`. The account stands near KNIGHT_SPOT. */
export async function pickKnightCoins(s: Session, goal: number, walk: (to: Tile, ticks: number) => Promise<unknown>, stop: () => boolean): Promise<void> {
    const knight = pickpocketProfiles().find(p => p.name === 'knight_of_ardougne')!, from = s.tick();
    const held = () => countById(s.sdk.getInventory(), 995);
    for (let round = 0; round < 40 && s.tick() - from < 600 && !stop() && held() < goal && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 30; round++) {
        const target = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n => knight.npcs.includes(n.id) && n.reachable !== false && !n.inCombat)
            .sort((a, b) => a.distance - b.distance)[0];
        if (!target || target.distance > 3) {
            const to = target ? { x: target.tileX ?? target.x, z: target.tileZ ?? target.z } : KNIGHT_PATROL_WAYPOINTS[round % KNIGHT_PATROL_WAYPOINTS.length]!;
            await walk(to, 40).catch(() => undefined);
        }
        // A failed pick leaves the account in combat, and a pick then throws at once: without this wait the 40 rounds end in one
        // tick.
        await waitPickpocketCombatClear(s, stop);
        const picks = Math.min(200, Math.max(1, Math.ceil((goal - held()) / 50)));
        await runPickpockets(s, knight, {
            successes: picks, attempts: Math.max(picks * 3, 25), cap: 350, maxNoProgress: 12, hpFloor: 25, eatAt: 25, food: 0, foodReserve: 0,
            xpRate: XP_RATE, members: true, stop,
        }).catch(() => undefined);
    }
}
export const KNIGHT_PATROL_IDLE_TICKS = 6;
export const BANK_SPOT: Tile = { x: 2654, z: 3283 };
export const KNIGHT = /^knight of ardougne$/i;
export const COINS_RE = /^coins$/i;
export const RANGE = 16;
/** The first ticks of a coin farm, on which MIN_PACE judges it. */
export const KNIGHT_PACE_TICKS = 1_000;
/** True when a coin farm made fewer than `minPace` coins a tick by the end of its first KNIGHT_PACE_TICKS: a crowded market. */
export const knightPaceSlow = (ticks: number, coins: number, minPace: number): boolean => ticks >= KNIGHT_PACE_TICKS && coins < minPace * ticks;

export const KEEP_FREE = 2;
/** A cut diamond: the Ardougne Gem Merchant pays 80 % of 2,000 coins, 3 % of the cost less a unit held (ardougne_east.npc). */
export const DIAMOND_ID = 1601;
export const ARDOUGNE_GEM_STALL = { x: 2669, z: 3303, level: 0 } as const;
export const SAPPHIRE_ID = 1607;
/**
 * The sapphires to buy while the gem stall is open: one for Legends' Quest and one for the games necklace of the Slayer row.
 * Case extra:knight-coins-sapphires. The necklace row finds Herquin's shelf empty in two of three visits, and this stall held a sapphire each time before.
 */
export const stallSapphires = (o: { slayer: number; owned: number; shelf: number; free: number }): number =>
    o.slayer >= 99 ? 0 : Math.max(0, Math.min(2 - o.owned, o.shelf, o.free - KEEP_FREE));
/** The slots for food of a bank trip of the knight farm: KEEP_FREE stay free for the next step, also after the stall sold its `sapphires`. */
export const knightFoodRoom = (o: { pack: number; coins: number; diamonds: number; sapphires: number }): number =>
    28 - o.pack - KEEP_FREE - (o.diamonds > 0 ? Number(o.coins === 0) + o.sapphires : 0);
export const diamondSaleCoins = (sold: number): number => Array.from({ length: sold }, (_, i) => 2000 * Math.max(0.1, 0.8 - 0.03 * i)).reduce((a, b) => a + Math.floor(b), 0);
// The knight farm keeps coins and food in the pack. Quest items that earlier rows leave there take the food slots: with
// 26 items held, the baker's shop sells one loaf a trip, and the farm then waits offline for a "bakery depleted" while
// the shop has 9 loaves (route chain 50239380440 seed 8, six waits, row failed). The bank trip therefore banks what
// the farm does not use when fewer than KNIGHT_FOOD_ROOM slots are free. The quest rows take their items from the bank.
export const KNIGHT_FOOD_ROOM = 10;
export const knightPackDepositDue = (packLength: number) => 28 - packLength - KEEP_FREE < KNIGHT_FOOD_ROOM;
/** The coins that pay for a full bakery shelf: 10 breads, 3 cakes and 8 slices. */
export const KNIGHT_FOOD_COINS = 600;
/**
 * Whether the farm starts at the knights with no bank trip (KNIGHT_BANK_FIRST=0, for a row that follows a knight row). The
 * first trip banks the coins, makes room in the pack, takes food and coins for food, and fetches diamonds and stun iron.
 * It has no use when the thief stands at the market with room for food and the coins to buy it. The coins stay in the
 * pack, as the coins of the picks do.
 */
export const knightStartsWithoutBank = (v: { bankFirst: string | undefined; atMarket: boolean; packLength: number; coins: number; bankAt: number; errand: boolean }): boolean =>
    v.bankFirst === '0' && v.atMarket && !v.errand && !knightPackDepositDue(v.packLength) && v.coins >= KNIGHT_FOOD_COINS && v.coins < v.bankAt;
export const DMG = 3;

const COOKED_IDS = new Set([329, 333, 379, 330, 334, 380, 385, 386]);
const NOTED_COOKED_IDS = new Set([330, 334, 380, 386]);

export function incomingCookedFood(
    before: readonly { id: number; count: number }[],
    after: readonly { id: number; count: number }[],
) {
    const count = (rows: typeof before, id: number) => countById(rows, id);
    return [...COOKED_IDS].reduce((n, id) => n + Math.max(0, count(after, id) - count(before, id)), 0);
}

export function courierFoodReady(
    status: any,
    from: string,
    server: string,
    owned: ReadonlySet<string>,
    now = Date.now(),
    tick = 0,
    lastAttempt = -120,
) {
    return (
        /^[A-Za-z0-9_ -]{1,12}$/.test(from) &&
        owned.has(from.toLowerCase()) &&
        typeof status?.name === 'string' &&
        status.name.toLowerCase() === from.toLowerCase() &&
        status.server === server &&
        !status.result &&
        Number.isFinite(status.at) &&
        now - status.at >= 0 &&
        now - status.at < 30000 &&
        tick - lastAttempt >= 120 &&
        status.pos?.level === 0 &&
        Math.max(Math.abs(status.pos.x - 2654), Math.abs(status.pos.z - 3283)) <= 8 &&
        Array.isArray(status.inventory) &&
        status.inventory.some((i: any) => NOTED_COOKED_IDS.has(i.id) && Number.isSafeInteger(i.count) && i.count > 0)
    );
}

export async function receiveFoodAtBank(
    s: Session,
    from: string,
    timeout: number,
    refill: () => Promise<void>,
    available: () => boolean,
    until?: () => boolean,
    server?: string,
    receiveHandoffFn?: GatherExternalDeps['receiveHandoff'],
) {
    if (!/^[A-Za-z0-9_ -]{1,12}$/.test(from)) throw Error('invalid configured food supplier');
    await refill();
    const before = s.sdk.getInventory().map(i => ({ ...i }));
    const start = s.tick();
    const serve = () => s.bot.serveTrades({ from: new RegExp(`^${from}$`, 'i'), maxTrades: 1, timeout, until });
    const result = server
        ? receiveHandoffFn
            ? await receiveHandoffFn(s, from, server, serve)
            : (() => {
                  throw Error('receiveFoodAtBank with server requires deps.receiveHandoff');
              })()
        : await serve();
    const ticks = s.tick() - start;
    const incoming = incomingCookedFood(before, s.sdk.getInventory());
    if (s.tick() === start) await waitTicks(s, 1);
    await refill();
    return { incoming, available: available(), ticks, reason: result.reason, message: result.message };
}

export const REFUGE_WINDOW = 500;
export const REFUGE_NONE = 0.06;
export const refugeDue = (v: { ticks: number; none: number; moved: boolean; atRefuge: boolean }) =>
    !v.moved && !v.atRefuge && v.ticks >= REFUGE_WINDOW && v.none >= REFUGE_NONE * v.ticks;

const LOBSTER_RE = /^lobster$/i;
const BANK_FOOD_PATTERNS = [/^trout$/i, /^salmon$/i, LOBSTER_RE, /^shark$/i, /^cake$/i, /^2\/3 cake$/i, /^slice of cake$/i, /^bread$/i, /^chocolate slice$/i];
const BIG_FOOD = /^(trout|salmon|lobster|shark)$/i;
// The Baker of the west baker's stall (2654,3311) keeps the bakery shop.
const BAKER_SHOP_SPOT: Tile = { x: 2655, z: 3310 };
const BAKER = /^baker$/i;
export const FOOD_ORDER = [/^slice of cake$/i, /^2\/3 cake$/i, /^cake$/i, /^chocolate slice$/i, /^bread$/i, /^trout$/i, /^salmon$/i, LOBSTER_RE, /^shark$/i];
/** Tenzing of Death Plateau takes 10 cooked trout, and the farm eats trout first. */
const TENZING_TROUT: ReadonlyMap<number, number> = new Map([[333, 10]]);
/**
 * The food that a bank trip of the farm takes, in the order of BANK_FOOD_PATTERNS, until `room` slots are full. `keep`
 * is the count of an item that stays in the bank for a quest.
 */
export function farmFood<T extends { id: number; count: number }>(
    find: (re: RegExp) => T | null | undefined, room: number, keep: ReadonlyMap<number, number>,
): { item: T; amount: number }[] {
    const take: { item: T; amount: number }[] = [];
    for (const re of BANK_FOOD_PATTERNS) {
        const item = find(re);
        const amount = item ? Math.min(room, item.count - (keep.get(item.id) ?? 0)) : 0;
        if (!item || amount <= 0) continue;
        take.push({ item, amount });
        room -= amount;
    }
    return take;
}
/** The cooked fish that a coin farm of a plan row leaves in the bank at Thieving 99. */
export const FARM_FISH_LEFT = 6;
/**
 * `keep` with the best cooked fish of the bank added, `count` pieces in all. The step after the farm can need fish: the
 * eat guard eats no cake, and the Slayer row does not start without fish. Cakes from the stall feed the farm.
 */
export function keepFish<T extends { id: number; count: number }>(
    find: (re: RegExp) => T | null | undefined, keep: ReadonlyMap<number, number>, count = FARM_FISH_LEFT,
): Map<number, number> {
    const kept = new Map(keep);
    for (const re of [/^shark$/i, LOBSTER_RE, /^salmon$/i, /^trout$/i]) {
        const item = find(re);
        const n = item ? Math.min(count, item.count) : 0;
        if (!item || n <= 0) continue;
        kept.set(item.id, Math.max(kept.get(item.id) ?? 0, n));
        count -= n;
    }
    return kept;
}
const foodRank = (i: { name: string }) => FOOD_ORDER.findIndex(re => re.test(i.name));
export const foodBiteHeal = (i: { id: number }): number | undefined => questFoodDefinitions().get(i.id)?.heal;

export function pickFoodForLoss<T extends { id: number; name: string }>(foods: readonly T[], loss: number): T | undefined {
    const sorted = [...foods].sort((a, b) => (foodBiteHeal(a) ?? Infinity) - (foodBiteHeal(b) ?? Infinity) || foodRank(a) - foodRank(b));
    return [...sorted].reverse().find(i => (foodBiteHeal(i) ?? Infinity) <= loss) ?? sorted[0];
}

export const FRAIL_HP = 20;
export const FRAIL_RESERVE = 6;
export const FRAIL_FLOOR = 2;
export const foodReserve = (maxHp: number) => (maxHp < FRAIL_HP ? FRAIL_RESERVE : FRAIL_FLOOR);
export const foodTripDue = (v: { low: boolean; bankEmpty: boolean; tradeOnly: boolean; rested: boolean; shopOk: boolean; emptyTrips: number }) =>
    !v.tradeOnly && v.low && v.bankEmpty && v.rested && (v.shopOk || v.emptyTrips < 3);
/**
 * True when a thief with less than FRAIL_FLOOR food ends the farm. A frail one does so only when the baker sells it nothing and
 * three stall trips gave nothing. Before that it goes for food, or it waits out the rest after a guard fight.
 */
export const thiefStarves = (v: { tradeOnly: boolean; frail: boolean; shopOk: boolean; emptyTrips: number }) =>
    v.tradeOnly || (v.frail && !v.shopOk && v.emptyTrips >= 3);
export const guardHit = (before: number, after: number, picked: boolean) => after < before && !picked;

// The knight farm keeps Hitpoints above KNIGHT_HP_FLOOR. It eats one stun of damage above the floor, so each bite
// heals Hitpoints that the farm lost, and the food lasts for more picks.
export const KNIGHT_HP_FLOOR = 2 * DMG;
// Knight #23 hits up to six in combat. A failed pick costs three regardless of melee prayer.
export const knightGuardFloor = (maxHp: number) => Math.max(FLOOR_HITS * 6, Math.floor(maxHp * FLEE_HP));
// A stall-side pick pays the same stun damage as the main loop, including after a relog.
export const knightPickSafe = (hp: number, floor: number | undefined) => hp > (floor === undefined ? KNIGHT_HP_FLOOR : floor + DMG);
export const knightEatAt = (maxHp: number) => Math.min(Math.max(2 * DMG, maxHp - 12), KNIGHT_HP_FLOOR + DMG);
// Attempts per tick before the farm has 10 attempts of its own.
export const KNIGHT_ATTEMPTS_PER_TICK_PRIOR = 0.25;
/**
 * The Hitpoints of food that the knight farm still needs to reach its target over the floor: the expected stun
 * damage of the remaining picks, plus a margin of 2 stuns, less the Hitpoints above the floor and the food held.
 * The remaining fails are the smaller of two bounds: the tick cap at the observed attempt rate, and the remaining
 * successes (coins or XP target) at the observed fail share. The fail share starts at 1/2 and follows the counts.
 */
export function knightFoodNeed(v: {
    floor?: number;
    hp: number;
    heldHeal: number;
    attempts: number;
    fails: number;
    activeTicks: number;
    remainingTicks: number;
    remainingSuccesses: number;
}): number {
    const failShare = (v.fails + 1) / (v.attempts + 2);
    const perTick = v.attempts >= 10 ? v.attempts / Math.max(1, v.activeTicks) : KNIGHT_ATTEMPTS_PER_TICK_PRIOR;
    const byTicks = Math.max(0, v.remainingTicks) * perTick * failShare;
    const bySuccesses = Number.isFinite(v.remainingSuccesses) ? (Math.max(0, v.remainingSuccesses) * failShare) / (1 - failShare) : Infinity;
    const fails = Math.min(byTicks, bySuccesses);
    return Math.max(0, Math.ceil(fails * DMG) + 2 * DMG - (v.hp - (v.floor ?? KNIGHT_HP_FLOOR)) - v.heldHeal);
}
/** The knight successes left to a target: the amount left at the observed gain per success; Infinity before a gain. */
export const knightSuccessesLeft = (successes: number, gained: number, left: number) =>
    successes > 0 && gained > 0 ? left / (gained / successes) : Infinity;
/** The Thieving XP of the stall steals of one trip: the XP of the trip less the XP of its knight picks. */
export const stallStealXp = (tripXp: number, knightPickXp: number) => Math.max(0, tripXp - knightPickXp);
/**
 * Whether a live knight farm with an empty bakery shop waits offline for the restock before it steals at the stall.
 * The wait costs one relog, and a steal locks the shop for 1,520 logged-in ticks. But the wait gives food only when the
 * shelf refills for this thief: when the run bought food there (`bought` > 0), the thief emptied the shelf itself, and
 * the restock is its own (route chain 50277628255 seed 7: 38 bought, "bakery depleted wait_offline=2400", 13 bought
 * after the wait). When the run bought nothing, another account empties the shelf: live MoreHaggis plan-09 read Bread
 * 0, Cake 0, Chocolate slice 0 on its first trip, and the wait would find the same empty shelf. The thief steals. A few
 * loaves are no proof either: the shelf holds 10 breads, 3 cakes and 8 slices, and half of the live looks show 0 breads.
 * Route chain 52093861783 seed 8 bought 1 loaf, waited, and did so six times until the row failed.
 */
export const knightBakeryWaitBeforeStall = (bought: number) => bought >= 10;
/**
 * The logged-out ticks before a look at a thin bakery shelf (KNIGHT_SHOP_WAITS=n: n thin looks in a row, then the stall).
 * The shelf gains a bread each 100 ticks, a slice each 200 and a cake each 800 (ardougne_east.inv), so the 10 breads are back
 * after 1,000. A look costs a relog, about 9 board ticks. A stall trip took 90 to 400 ticks and shuts the shop for 1,500
 * (whole routes 52682246344, seeds 15 and 17).
 */
export const BAKERY_WAIT_TICKS = 1_000;
/** The rest after a guard fight at the stall when the thief has no food and too few Hitpoints for a pick. */
export const STALL_RETRY_REST = 20;
/**
 * The end of the rest before the next stall trip of a thief with no food and no safe pick, or null when the farm must end.
 * The long rest is for a thief that can still pick: its picks took the last safe Hitpoints, and the farm ended with the
 * stall 15 tiles away (route chain 52095431766, seeds 7 and 8). Three trips without food end the farm.
 */
export const knightRetryRest = (v: { clock: number; restUntil: number; fledAt: number; emptyTrips: number }): number | null =>
    v.emptyTrips < 3 && v.clock < v.restUntil ? Math.min(v.restUntil, v.fledAt + STALL_RETRY_REST) : null;
/** A stall trip is due when food is still needed and the Hitpoints and food held are one stun above the eat line. */
export const knightStallDue = (v: { hp: number; heldHeal: number; maxHp: number; need: number; floor?: number }) =>
    v.need > 0 && v.hp + v.heldHeal <= (v.floor === undefined ? knightEatAt(v.maxHp) : v.floor + DMG) + DMG;

export { PURCHASE_ARRIVE_TICKS, purchaseArrived };

// A short order can be filled by a single loaf. Treating it as an empty shelf sends the next
// refill to the stall and locks the thief out of the bakery for the following 1,520 ticks.
export const knightShopBackoff = (bought: number, heldHeal: number, fillTo?: number) =>
    bought <= 0 || (bought === 1 && (fillTo === undefined || heldHeal < fillTo));
// A steal from the baker's stall sets %marketthief_cake. Each login starts its 1,500-tick queue again, and a logout
// discards the queue (thieving_stall_timers_login in stealing.rs2). So the lock clears only after 1,500 logged-in
// ticks of one session, never in an offline wait. While it runs, a trade with the baker calls the market guards.
export const BAKER_LOCK_TICKS = 1500 + 20;
export const bakerLocked = (v: { stole: boolean; sessionStart: number; lastSteal: number; clock: number }) =>
    v.stole && v.clock - Math.max(v.sessionStart, v.lastSteal) < BAKER_LOCK_TICKS;
// A baker who does not open his shop is the server's lock, which the steal record can miss: the record is kept for each
// account name, and the steal can be on an earlier session (route chain 50231091788 seed 9: knight-coins stole 3 cakes,
// and thieve-knights read "bakery depleted" and waited offline 5 times while the shop stayed shut).
export const bakerRefusedTrade = (message: string | undefined) => /timed out waiting for shop to open/i.test(message ?? '');
// A meal stolen and eaten during the same trip still replenished the thief.
export const knightEmptyTrips = (prior: number, stolenOnTrip: number, foodGain: number) =>
    stolenOnTrip > 0 || foodGain > 0 ? 0 : prior + 1;
const STALL_REST = 200;

export type KnightView = { inRange: boolean; reachable: boolean; banned: boolean; avoided: boolean };
export type NoKnight = 'none' | 'far' | 'unreachable' | 'banned' | 'avoided';
export function noKnightReason(knights: readonly KnightView[]): NoKnight {
    if (!knights.length) return 'none';
    const near = knights.filter(k => k.inRange);
    if (!near.length) return 'far';
    const open = near.filter(k => k.reachable);
    if (!open.length) return 'unreachable';
    return open.some(k => !k.banned) ? 'avoided' : 'banned';
}

/** True only when low HP is caused by non-combat pickpocket stuns with no combat attacker in reach. */
export function isSafePickpocketLowHp(
    state: Pick<BotWorldState, 'player' | 'nearbyNpcs' | 'nearbyPlayers'> | null | undefined,
    opts: {
        hp: number;
        maxStunDamage: number;
        targetNpcRe: RegExp;
        active: boolean;
        recentCombatHit: boolean;
    },
): boolean {
    if (!opts.active || opts.recentCombatHit || opts.hp <= opts.maxStunDamage) return false;
    const player = state?.player;
    if (!player || player.isDead) return false;
    const targetType = player.combat?.targetType;
    if (targetType !== undefined && targetType !== 'none') return false;
    const otherPlayerSlots = new Set((state?.nearbyPlayers ?? []).map(p => p.index));
    if (
        (state?.nearbyPlayers ?? []).some(
            q => q && q.combatTargetType === 'player' && typeof q.combatTargetIndex === 'number' && q.combatTargetIndex >= 0 && !otherPlayerSlots.has(q.combatTargetIndex),
        )
    ) {
        return false;
    }
    const targetingNpcs = (state?.nearbyNpcs ?? []).filter(
        n => n && typeof n.targetIndex === 'number' && n.targetIndex >= 32768 && !otherPlayerSlots.has(n.targetIndex - 32768),
    );
    return targetingNpcs.every(n => opts.targetNpcRe.test(n.name ?? ''));
}

/** Classify fresh pickpocket progress so fail messages at T+2 never look like stalled noops. */
export function classifyPickpocketTick(params: {
    coinsBefore: number;
    coinsAfter: number;
    hpBefore: number;
    hpAfter: number;
    messages: readonly { tick?: number; observationId?: number; text?: string }[];
    afterCursor: number;
}): 'success' | 'stunned' | 'failed' | 'none' {
    if (params.coinsAfter > params.coinsBefore) return 'success';
    let sawFail = false;
    for (const m of params.messages) {
        const cursor = m.observationId ?? m.tick ?? -1;
        if (cursor <= params.afterCursor || typeof m.text !== 'string') continue;
        if (/^you pick the /i.test(m.text)) return 'success';
        if (/you've been stunned/i.test(m.text)) return 'stunned';
        if (/^you fail to pick /i.test(m.text)) sawFail = true;
    }
    if (params.hpAfter < params.hpBefore) return 'stunned';
    return sawFail ? 'failed' : 'none';
}

/** True when a pickpocket attempt message arrived at least 2 ticks after dispatch (fail may follow at sentTick + 3). */
export function hasLatePickAttempt(
    messages: readonly { tick?: number; observationId?: number; text?: string }[],
    afterCursor: number,
    sentTick: number,
): boolean {
    for (const m of messages) {
        const cursor = m.observationId ?? m.tick ?? -1;
        if (cursor <= afterCursor || typeof m.text !== 'string') continue;
        if ((m.tick ?? 0) >= sentTick + 2 && /^you attempt to pick /i.test(m.text)) return true;
    }
    return false;
}

/** True when same-tick OpHeld eat before OpNpc executes with zero %action_delay penalty. */
export function canFreeEatBeforePick(params: {
    hp: number;
    maxHp: number;
    healAmount: number;
    minSafetyHp: number;
    tick: number;
    actionDelayEnd: number;
    lastEatTick: number;
    maxOverheal?: number;
}): boolean {
    if (!Number.isFinite(params.healAmount) || params.healAmount <= 0) return false;
    const effectiveHeal = Math.max(1, params.healAmount - Math.max(0, params.maxOverheal ?? 0));
    const freeThreshold =
        params.maxHp > effectiveHeal + params.minSafetyHp
            ? params.maxHp - effectiveHeal
            : Math.max(params.minSafetyHp, params.maxHp - DMG);
    return params.hp <= freeThreshold && params.actionDelayEnd + 2 <= params.tick && params.tick >= params.lastEatTick + 3;
}

function pickDirectBankBoothOption(
    loc: { name: string; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
): { text: string; opIndex: number } | undefined {
    const opts = loc.optionsWithIndex ?? [];
    return (
        opts.find(o => /^bank$/i.test(o.text)) ??
        opts.find(o => /use.quickly/i.test(o.text)) ??
        (/^bank chest$/i.test(loc.name) ? opts.find(o => /^use$/i.test(o.text)) : undefined)
    );
}

async function openBankBoothOrFallback(
    s: Session,
    targetBank: Tile,
    walkToBank: () => Promise<void>,
    fallbackOpen: () => Promise<{ ok: boolean; message?: string }>,
    waitFn: (pred: () => boolean, timeoutTicks: number) => Promise<boolean>,
    stopFn: () => boolean,
): Promise<{ ok: boolean; message?: string }> {
    const st = () => s.sdk.getState();
    if (st()?.bank?.isOpen) return { ok: true };
    const me = st()?.player;
    const nearBank =
        !!me &&
        me.level === 0 &&
        Math.max(Math.abs(me.worldX - targetBank.x), Math.abs(me.worldZ - targetBank.z)) <= 6;
    if (!nearBank) {
        await walkToBank();
        if (stopFn()) return { ok: false, message: 'stopped' };
        if (st()?.bank?.isOpen) return { ok: true };
    }
    const locs = st()?.nearbyLocs ?? [];
    const bankPick = locs
        .map(l => ({ loc: l, op: pickDirectBankBoothOption(l) }))
        .filter(
            x =>
                x.op !== undefined &&
                x.loc.level === 0 &&
                x.loc.reachable !== false &&
                x.loc.distance <= 6 &&
                Math.max(Math.abs(x.loc.x - targetBank.x), Math.abs(x.loc.z - targetBank.z)) <= 4,
        )
        .sort((a, b) => a.loc.distance - b.loc.distance)[0];
    const bankLoc = bankPick?.loc;
    const op = bankPick?.op;
    if (bankLoc && op && typeof s.sdk.sendInteractLoc === 'function') {
        if ((st()?.dialog?.isOpen || st()?.interface?.isOpen || st()?.modalOpen) && typeof s.bot?.dismissBlockingUI === 'function') {
            await s.bot.dismissBlockingUI();
        }
        const reply = await s.sdk.sendInteractLoc(bankLoc.x, bankLoc.z, bankLoc.id, op.opIndex);
        if (reply.success) {
            await waitFn(() => stopFn() || !!st()?.dialog?.isOpen || !!st()?.bank?.isOpen, 8);
            if (st()?.bank?.isOpen) return { ok: true };
        }
    }
    if (nearBank) {
        await walkToBank();
    }
    if (stopFn()) return { ok: false, message: 'stopped' };
    return fallbackOpen();
}

async function closeBankFast(s: Session): Promise<void> {
    if (!s.sdk.getState()?.bank?.isOpen) return;
    if (typeof s.direct === 'function') {
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        if (await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 2 })) return;
    }
    if (s.sdk.getState()?.bank?.isOpen && typeof s.bot?.closeBank === 'function') {
        await s.bot.closeBank();
    }
}

const CONSUME_MSG_RE = /^(?:you eat |you drink the (?:jug of )?wine\b)/i;

export function createPickpocketTickTracker(
    s: Pick<Session, 'tick' | 'sdk'>,
    opts: {
        dmg: number;
        hp: () => number;
        foodCount: () => number;
        maxMsgCursor: () => number;
        active: () => boolean;
        targetNpcRe: RegExp;
    },
) {
    let cursor = opts.maxMsgCursor();
    let stunUntil = 0;
    let actionDelay = 0;
    let lastEatTick = -100;
    let lastStunMsgTick = -100;
    let lastCombatHitTick = -100;
    let eatGeneration = 0;
    let prevHp = opts.hp();
    let prevFood = opts.foodCount();

    const stepTick = () => {
        const tick = s.tick();
        const messages = s.sdk.getState()?.gameMessages ?? [];
        let sawStunMsg = false;
        let consumeMsgCount = 0;
        for (const m of messages) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c <= cursor) continue;
            cursor = Math.max(cursor, c);
            if (/you've been stunned/i.test(m.text)) {
                sawStunMsg = true;
            } else if (CONSUME_MSG_RE.test(m.text)) {
                consumeMsgCount++;
            }
        }
        const curFood = opts.foodCount();
        const foodDrop = opts.active() && curFood < prevFood ? prevFood - curFood : 0;
        const eatEvents = Math.max(consumeMsgCount, foodDrop);
        if (eatEvents > 0) {
            actionDelay += 3 * eatEvents;
            lastEatTick = tick;
            eatGeneration++;
        }
        prevFood = curFood;
        if (sawStunMsg) {
            lastStunMsgTick = tick;
            stunUntil = Math.max(stunUntil, tick + 8);
            actionDelay = Math.max(actionDelay, tick + 8);
        }
        const curHp = opts.hp();
        if (curHp < prevHp) {
            const drop = prevHp - curHp;
            if (drop > opts.dmg || (!sawStunMsg && tick - lastStunMsgTick > 1)) {
                lastCombatHitTick = tick;
            }
        }
        prevHp = curHp;
    };

    return {
        stepTick,
        cursor: () => cursor,
        stunUntil: () => stunUntil,
        actionDelay: () => actionDelay,
        lastEatTick: () => lastEatTick,
        eatGeneration: () => eatGeneration,
        readyTick: () => Math.max(stunUntil, actionDelay) - 1,
        recordFallbackStun: (tick: number) => {
            stunUntil = Math.max(stunUntil, tick + 8);
            actionDelay = Math.max(actionDelay, tick + 8);
        },
        noteDirectEatConsumed: (sentTick: number, preEatGeneration?: number) => {
            const curFood = opts.foodCount();
            if (preEatGeneration !== undefined ? eatGeneration === preEatGeneration : curFood < prevFood) {
                if (lastStunMsgTick < sentTick) actionDelay += 3;
                lastEatTick = Math.max(lastEatTick, sentTick);
                eatGeneration++;
            }
            prevFood = curFood;
        },
        isPlannedLowHp: () =>
            isSafePickpocketLowHp(s.sdk.getState(), {
                hp: opts.hp(),
                maxStunDamage: opts.dmg,
                targetNpcRe: opts.targetNpcRe,
                active: opts.active(),
                recentCombatHit: s.tick() - lastCombatHitTick <= 16,
            }),
    };
}

function canSkipKnightReturnWalk(
    s: Session,
    avoid: ReadonlySet<number> | undefined,
    banned: ReadonlyMap<number, number> | undefined,
    spot: Tile,
): boolean {
    const p = s.sdk.getState()?.player;
    if (!p || p.level !== 0 || Math.max(Math.abs(spot.x - p.worldX), Math.abs(spot.z - p.worldZ)) > RANGE) return false;
    const { npc } = farmPickTarget(s.sdk.getState()?.nearbyNpcs ?? [], p, avoid, KNIGHT);
    return !!npc && (!banned || (banned.get(npc.index) ?? 0) <= s.tick());
}

type FarmNpc = { index: number; name: string; x: number; z: number; distance: number; reachable?: boolean; optionsWithIndex: readonly { text: string; opIndex: number }[] };
export function farmPickTarget<T extends FarmNpc>(
    npcs: readonly T[],
    p: { worldX: number; worldZ: number } | null | undefined,
    avoid?: ReadonlySet<number>,
    pattern = KNIGHT,
): { npc: T | undefined; recenter: boolean; tol: number } {
    const candidates = npcs.filter(
        n =>
            pattern.test(n.name) &&
            !avoid?.has(n.index) &&
            Math.max(Math.abs(n.x - KNIGHT_SPOT.x), Math.abs(n.z - KNIGHT_SPOT.z)) <= RANGE &&
            n.optionsWithIndex.some(o => /^pickpocket$/i.test(o.text)) &&
            (!p || Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) <= RANGE),
    );
    const npc = candidates.filter(n => n.reachable !== false).sort((a, b) => a.distance - b.distance)[0];
    const away = p ? Math.max(Math.abs(KNIGHT_SPOT.x - p.worldX), Math.abs(KNIGHT_SPOT.z - p.worldZ)) : 0;
    if (!npc && away > 0 && away <= 3 && candidates.length > 0) return { npc, recenter: true, tol: 0 };
    return { npc, recenter: !npc && away > 3, tol: 3 };
}

export async function farmWalk(s: Session, t: Tile, tol: number, stop: () => boolean = () => false) {
    if (stop()) throw Error('no farm route progress: stopped');
    const p = s.sdk.getState()?.player;
    if (p?.level === 0 && p.worldX >= 2662 && p.worldX <= 2672 && p.worldZ >= 3315 && p.worldZ <= 3325) {
        const exit = s.sdk.getState()?.nearbyLocs.find(l => l.x === 2669 && l.z === 3316 && l.name === 'Door' && l.optionsWithIndex.some(o => o.text === 'Open'));
        if (exit) {
            if (!(await s.bot.interactLoc(exit, 'Open')).success) throw Error('no farm route progress: room exit refused');
            if (!(await waitUntil(s, () => !s.sdk.getState()?.nearbyLocs.some(l => l.x === exit.x && l.z === exit.z && l.id === exit.id && l.optionsWithIndex.some(o => o.text === 'Open')), { timeoutTicks: 8 }))) {
                throw Error('no farm route progress: room exit unconfirmed');
            }
        }
    }
    const result = await walkPath(await sessionWalker(s), [{ ...t, tol }], { maxTicks: 180, stop });
    if (!result.ok) throw Error(`no farm route progress: ${result.detail}`);
    return result;
}

export async function farmEatReceipt(d: {
    itemId: number;
    count: () => number;
    hp: () => number;
    tick: () => number;
    eat: () => Promise<{ success: boolean }>;
    wait: () => Promise<unknown>;
    log: (line: string) => void;
}): Promise<boolean> {
    const before = d.count();
    const hpBefore = d.hp();
    const tickBefore = d.tick();
    let sdkSuccess = false;
    let error: string | undefined;
    try {
        sdkSuccess = (await d.eat()).success;
    } catch {
        error = 'dispatch-or-observation-failed';
    }
    if (d.count() === before) {
        try {
            await d.wait();
        } catch {
            error ??= 'observation-timeout';
        }
    }
    const after = d.count();
    const consumed = before - after;
    const confirmed = before > 0 && consumed === 1;
    d.log(
        'EAT_RECEIPT ' +
            JSON.stringify({
                itemId: d.itemId,
                before,
                after,
                consumed,
                confirmed,
                sdkSuccess,
                hpBefore,
                hpAfter: d.hp(),
                tickBefore,
                tickAfter: d.tick(),
                ...(error ? { error } : {}),
            }),
    );
    return confirmed;
}

export async function farmFinishCheckpoint(d: { ok: boolean; died: () => boolean; coins: () => number; bank: () => Promise<void> }): Promise<void> {
    if (!d.ok || d.died()) return;
    await d.bank();
    if (d.died() || d.coins() !== 0) throw Error(`no goldfarm progress: final coin deposit unobserved died=${d.died()}`);
}

export async function farmErrorCheckpoint(error: unknown, supported: () => boolean, bank: () => Promise<void>) {
    const reason = String(error);
    if (!supported()) return { reason, recovery: 'unsupported' };
    try {
        await bank();
        return { reason, recovery: 'banked' };
    } catch (recoveryError) {
        return { reason, recovery: `failed: ${String(recoveryError)}` };
    }
}

type FarmSettlement = { tick: number; coins: number; xp: number; busy: boolean; inFlight: boolean; available: boolean };

export function farmPickCancellation(
    s: Pick<Session, 'sdk' | 'direct'>,
    planner: () => Promise<{ plan: (level: number, from: Tile, to: Tile) => Tile[] }>,
) {
    let target: Tile | undefined;
    let sent = false;
    let confirmed = false;
    return async (): Promise<boolean> => {
        const p = s.sdk.getState()?.player;
        if (!p || p.level !== 0) return false;
        if (confirmed) return true;
        if (sent && target && p.worldX === target.x && p.worldZ === target.z) {
            confirmed = true;
            return true;
        }
        if (!target) {
            const from = { x: p.worldX, z: p.worldZ };
            const route = await planner();
            for (const [dx, dz] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
            ]) {
                const to = { x: from.x + dx!, z: from.z + dz! };
                if (Math.max(Math.abs(to.x - KNIGHT_SPOT.x), Math.abs(to.z - KNIGHT_SPOT.z)) > ARDOUGNE_RADIUS) continue;
                const path = route.plan(p.level, from, to);
                if (path.length === 1 && path[0]!.x === to.x && path[0]!.z === to.z) {
                    target = to;
                    break;
                }
            }
        }
        if (!target) return false;
        const reply = (await s.direct({ type: 'walkTo', x: target.x, z: target.z, running: false, reason: 'SDK' })) as { success?: boolean };
        sent ||= reply?.success === true;
        return false;
    };
}

export async function farmSettlePicks(d: {
    read: () => FarmSettlement;
    cancel: () => Promise<boolean>;
    wait: () => Promise<boolean>;
}): Promise<FarmSettlement & { exact: boolean }> {
    let previous = d.read();
    let quiet = 0;
    const started = previous.tick;
    try {
        for (let elapsed = 0; elapsed < 32; elapsed++) {
            if (!previous.available) break;
            const cancelled = await d.cancel();
            if (!(await d.wait())) break;
            const current = d.read();
            if (current.tick <= previous.tick || current.tick - started > 32 || !current.available) {
                previous = current;
                break;
            }
            quiet =
                current.tick === previous.tick + 1 &&
                cancelled &&
                !previous.busy &&
                !previous.inFlight &&
                !current.busy &&
                !current.inFlight &&
                Number.isSafeInteger(current.coins) &&
                Number.isFinite(current.xp) &&
                current.coins === previous.coins &&
                current.xp === previous.xp
                    ? quiet + 1
                    : 0;
            previous = current;
            if (quiet >= 10) return { ...current, exact: true };
        }
    } catch {}
    return { ...previous, exact: false };
}

export const FOOD_NAMES: readonly RegExp[] = [
    /^chocolate slice$/i,
    /^cooked (meat|chicken)$/i,
    /^(slice of cake|2\/3 cake|cake)$/i,
    /^bread$/i,
    /^trout$/i,
    /^salmon$/i,
    /^lobster$/i,
    /^shark$/i,
];
export const WITHDRAW_FOOD = [/^trout$/i, /^salmon$/i, /^lobster$/i, /^bread$/i, /^(slice of cake|2\/3 cake|cake)$/i, /^shark$/i];
export const isFoodItem = (i: any) => FOOD_NAMES.some(re => re.test(i.name)) && (i.optionsWithIndex ?? []).some((o: any) => /^eat$/i.test(o.text));
export const healOf = (item: any): number => questFoodDefinitions().get(item.id)?.heal ?? Infinity;

export function selectFoodToEat(items: readonly any[], loss: number): any | undefined {
    const foodList = items.filter(isFoodItem);
    if (foodList.length === 0) return undefined;
    foodList.sort((a, b) => healOf(a) - healOf(b));
    const exactOrUnder = [...foodList].reverse().find(i => healOf(i) <= loss);
    return exactOrUnder ?? foodList[0];
}

export const calcEatAt = (maxHp: number): number => (maxHp <= 10 ? 4 : Math.max(4, Math.min(maxHp - 6, Math.floor(maxHp * 0.4))));
export const ARDOUGNE_RADIUS = 40;

export function farmStartProblem(p: { worldX: number; worldZ: number; level: number } | null | undefined, thieving: number): string | null {
    if (!p) return 'no goldfarm progress: position unknown';
    if (p.level !== 0 || [BANK_SPOT, KNIGHT_SPOT].every(spot => Math.max(Math.abs(p.worldX - spot.x), Math.abs(p.worldZ - spot.z)) > ARDOUGNE_RADIUS)) {
        return `no goldfarm progress: start in Ardougne market, not ${p.worldX},${p.worldZ},${p.level}`;
    }
    if (thieving < 55) return `no goldfarm progress: Thieving ${thieving} is below 55 for the knights`;
    return null;
}

export async function replenishFarmFood(refill: () => Promise<void>, food: () => number, receive: () => Promise<void>): Promise<void> {
    await refill();
    if (food() < 2) await receive();
}

export const IDLE_LIMIT = 300;
export function foodWaitLimit(courier: string, status: any, now: number, service?: any): number {
    if (!courier) return 0;
    const active =
        courier &&
        typeof status?.name === 'string' &&
        status.name.toLowerCase() === courier.toLowerCase() &&
        status.server === LIVE_SERVER &&
        status.role === 'courier' &&
        !status.result &&
        Number.isFinite(status.at) &&
        now - status.at >= 0 &&
        now - status.at < 30_000;
    const scheduled =
        courier &&
        Number.isFinite(service?.at) &&
        now - service.at >= 0 &&
        now - service.at < 30_000 &&
        Array.isArray(service.jobs) &&
        service.jobs.some(
            (j: any) =>
                typeof j?.account === 'string' &&
                j.account.toLowerCase() === courier.toLowerCase() &&
                j.script === 'scripts/aio-logistics.ts' && j.args?.[0] === 'food-courier' &&
                j.enabled === true &&
                typeof j.state === 'string' &&
                /^(running|starting|waiting[: ])/.test(j.state),
        );
    return active || scheduled ? 1500 : IDLE_LIMIT;
}

type FarmProgress = { picks: number; fails: number; food: number };
export function farmProgressTick(last: number, tick: number, before: FarmProgress, after: FarmProgress): number {
    const successes = (p: FarmProgress) => p.picks - p.fails;
    return successes(after) > successes(before) || after.food > before.food ? tick : last;
}

export const COURIER_COOLDOWN = 60;
export const COURIER_WANT_BELOW = 8;
export function courierCheckDue(tick: number, lastCheck: number, courier: string, players: readonly { name?: string }[]): boolean {
    if (!courier || tick - lastCheck < COURIER_COOLDOWN) return false;
    return players.some(p => typeof p?.name === 'string' && p.name.toLowerCase() === courier.toLowerCase());
}

class GoldfarmEnd extends Error {
    constructor(readonly ok: boolean, readonly detail: string, readonly summary?: Record<string, unknown>) {
        super(detail);
    }
}

const STUN_BONE_IDS = new Set([526, 528, 530, 532, 534, 536]);
const IRON_ORE = 440, IRON_BAR = 2351, COAL = 453;
const STUN_RUNE_IDS = new Set([554, 555, 556, 557, 561, 564]);
const STUN_STAFF_RUNE: Readonly<Record<number, readonly number[]>> = {
    554: [1387, 1393, 1401],
    555: [1383, 1395, 1403],
    556: [1381, 1397, 1405],
    557: [1385, 1399, 1407],
};
const STUN_ENCHANT_OUTPUT_IDS = new Set([1704, 1712, 1725, 1727, 1729, 1731, 2550, 2552, 2568, 2570, 2572]);
const STUN_ARROWTIP_LEVELS: readonly { id: number; level: number }[] = [
    { id: 39, level: 1 },
    { id: 40, level: 15 },
    { id: 41, level: 30 },
    { id: 42, level: 45 },
    { id: 43, level: 60 },
    { id: 44, level: 75 },
];
const STUN_DARTTIP_LEVELS: readonly { id: number; level: number }[] = [
    { id: 819, level: 1 },
    { id: 820, level: 22 },
    { id: 821, level: 37 },
    { id: 822, level: 52 },
    { id: 823, level: 67 },
    { id: 824, level: 81 },
];
const STUN_FLETCH_OUTPUT_IDS = new Set([806, 807, 808, 809, 810, 811, 882, 884, 886, 888, 890, 892]);

export const STUN_ENCHANT_SPECS: Readonly<
    Record<number, { level: number; spell: number; runes: readonly { id: number; count: number }[] }>
> = {
    1637: { level: 7, spell: Spells.ENCHANT_LVL1, runes: [{ id: 564, count: 1 }, { id: 555, count: 1 }] },
    1656: { level: 7, spell: Spells.ENCHANT_LVL1, runes: [{ id: 564, count: 1 }, { id: 555, count: 1 }] },
    1694: { level: 7, spell: Spells.ENCHANT_LVL1, runes: [{ id: 564, count: 1 }, { id: 555, count: 1 }] },
    1639: { level: 27, spell: Spells.ENCHANT_LVL2, runes: [{ id: 564, count: 1 }, { id: 556, count: 3 }] },
    1696: { level: 27, spell: Spells.ENCHANT_LVL2, runes: [{ id: 564, count: 1 }, { id: 556, count: 3 }] },
    1641: { level: 49, spell: Spells.ENCHANT_LVL3, runes: [{ id: 564, count: 1 }, { id: 554, count: 5 }] },
    1698: { level: 49, spell: Spells.ENCHANT_LVL3, runes: [{ id: 564, count: 1 }, { id: 554, count: 5 }] },
    1643: { level: 57, spell: Spells.ENCHANT_LVL4, runes: [{ id: 564, count: 1 }, { id: 557, count: 10 }] },
    1700: { level: 57, spell: Spells.ENCHANT_LVL4, runes: [{ id: 564, count: 1 }, { id: 557, count: 10 }] },
    1645: { level: 68, spell: Spells.ENCHANT_LVL5, runes: [{ id: 564, count: 1 }, { id: 557, count: 15 }, { id: 555, count: 15 }] },
    1702: { level: 68, spell: Spells.ENCHANT_LVL5, runes: [{ id: 564, count: 1 }, { id: 557, count: 15 }, { id: 555, count: 15 }] },
};

export function parseThievingAlchIds(cfg: NormalizedGatherConfig): ReadonlySet<number> {
    const out = new Set<number>();
    const rawIds = resolveSetting(cfg, 'THIEVING_ALCH_IDS');
    if (rawIds) {
        for (const tok of rawIds.split(',')) {
            const n = Number(tok.trim());
            if (Number.isSafeInteger(n) && n > 0) out.add(n);
        }
    }
    const rawItem = resolveSetting(cfg, 'THIEVING_ALCH_ITEM') ?? resolveSetting(cfg, 'ALCH_ITEM');
    if (rawItem) {
        for (const tok of rawItem.split(',')) {
            const s = tok.trim();
            if (!s) continue;
            if (/^\d+$/.test(s)) {
                out.add(Number(s));
            } else {
                const id = objIdByDebugName(s);
                if (id !== undefined) out.add(id);
            }
        }
    }
    return out;
}

export function isStunMultiplexSupply(
    item: { id: number; name?: string; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
    extraAlchIds: ReadonlySet<number> = new Set(),
): boolean {
    if (STUN_BONE_IDS.has(item.id) || item.optionsWithIndex?.some(op => /^bury$/i.test(op.text))) return true;
    if (STUN_RUNE_IDS.has(item.id)) return true;
    if (item.id === 52 || item.id === 53 || item.id === 314) return true;
    if (STUN_ARROWTIP_LEVELS.some(t => t.id === item.id) || STUN_DARTTIP_LEVELS.some(t => t.id === item.id)) return true;
    if (STUN_FLETCH_OUTPUT_IDS.has(item.id)) return true;
    if (item.id in STUN_ENCHANT_SPECS || STUN_ENCHANT_OUTPUT_IDS.has(item.id)) return true;
    if (extraAlchIds.has(item.id)) return true;
    return false;
}

function hasRunesOrStaff(
    inv: readonly { id: number; count: number }[],
    eq: readonly { id: number }[],
    reqs: readonly { id: number; count: number }[],
): boolean {
    for (const r of reqs) {
        const staves = STUN_STAFF_RUNE[r.id];
        if (staves && eq.some(e => staves.includes(e.id))) continue;
        const held = countById(inv, r.id);
        if (held < r.count) return false;
    }
    return true;
}

export function toInstantBankWithdrawRequests(id: number, want: number, bankCount: number): { id: number; amount: number }[] {
    let rem = Math.min(want, bankCount);
    if (rem <= 0) return [];
    if (rem >= bankCount) return [{ id, amount: -1 }];
    const reqs: { id: number; amount: number }[] = [];
    while (rem >= 10) {
        reqs.push({ id, amount: 10 });
        rem -= 10;
    }
    while (rem >= 5) {
        reqs.push({ id, amount: 5 });
        rem -= 5;
    }
    while (rem >= 1) {
        reqs.push({ id, amount: 1 });
        rem -= 1;
    }
    return reqs;
}

export async function runStunMultiplexAction(
    s: Session,
    opts: {
        stunUntil: number;
        hp: () => number;
        eatAt: () => number;
        hasFood: () => boolean;
        eat: () => Promise<unknown>;
        extraAlchIds: ReadonlySet<number>;
        superheatIron?: boolean;
        stop: () => boolean;
    },
): Promise<'eat' | 'alch' | 'enchant' | 'superheat' | 'bury' | 'fletch' | 'modal' | 'none'> {
    const remaining = opts.stunUntil - s.tick();
    if (remaining <= 0 || opts.stop()) return 'none';
    const st = s.sdk.getState();
    if (st?.dialog?.isOpen || st?.modalOpen) {
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        await waitUntil(s, () => opts.stop() || s.tick() >= opts.stunUntil || (!s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.modalOpen), {
            timeoutTicks: 1,
        });
        return 'modal';
    }
    if (opts.hasFood() && opts.hp() <= opts.eatAt()) {
        await opts.eat();
        return 'eat';
    }
    if (typeof s.direct !== 'function') return 'none';
    const magic = s.sdk.getSkill('Magic')?.level ?? s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const fletch = s.sdk.getSkill('Fletching')?.level ?? s.sdk.getSkill('Fletching')?.baseLevel ?? 1;
    const plan = planStunGuest({ inv: s.sdk.getInventory() ?? [], eq: s.sdk.getEquipment?.() ?? [], magic, fletch, alchIds: opts.extraAlchIds, remaining,
        superheatIron: opts.superheatIron, smithing: opts.superheatIron ? s.sdk.getSkill('Smithing')?.level : undefined });
    if (!plan) return 'none';
    switch (plan.kind) {
        case 'alch':
            await s.direct({ type: 'spellOnItem', slot: plan.slot, spellComponent: Spells.HIGH_ALCHEMY, reason: 'SDK' });
            await waitTicks(s, Math.min(5, Math.max(1, opts.stunUntil - s.tick())));
            return 'alch';
        case 'superheat':
        case 'enchant':
            await s.direct({ type: 'spellOnItem', slot: plan.slot, spellComponent: plan.kind === 'superheat' ? Spells.SUPERHEAT : plan.spell, reason: 'SDK' });
            await waitTicks(s, Math.min(3, Math.max(1, opts.stunUntil - s.tick())));
            return plan.kind;
        case 'bury':
            await s.direct({ type: 'useInventoryItem', slot: plan.slot, optionIndex: plan.opIndex, reason: 'SDK' });
            await waitTicks(s, Math.min(2, Math.max(1, opts.stunUntil - s.tick())));
            return 'bury';
        case 'fletch':
            for (let k = 0; k < plan.count; k++) {
                await s.direct({ type: 'useItemOnItem', sourceSlot: plan.source, targetSlot: plan.target, reason: 'SDK' });
            }
            await waitTicks(s, 1);
            return 'fletch';
    }
}

type StunGuestItem = { id: number; slot: number; count: number; optionsWithIndex?: readonly { text: string; opIndex: number }[] };
export type StunGuestPlan =
    | { kind: 'alch'; slot: number }
    | { kind: 'superheat'; slot: number }
    | { kind: 'enchant'; slot: number; spell: number }
    | { kind: 'bury'; slot: number; opIndex: number }
    | { kind: 'fletch'; source: number; target: number; count: number };

/**
 * The XP action that fits inside the rest of a pickpocket stun (`remaining` ticks), or undefined when the pack holds
 * none. runStunMultiplexAction runs it; the knight farm relogs instead (STUN_RELOG) when there is none.
 */
export function planStunGuest(o: {
    inv: readonly StunGuestItem[];
    eq: readonly { id: number }[];
    magic: number;
    smithing?: number;
    superheatIron?: boolean;
    fletch: number;
    alchIds: ReadonlySet<number>;
    remaining: number;
}): StunGuestPlan | undefined {
    const { inv, eq, magic, fletch, remaining } = o;
    // highlvl_alchemy sets p_delay(3), blocking OpNpc until World.processPlayers clears delayed at W+5.
    if (remaining >= 5 && o.alchIds.size > 0 && magic >= 55 && hasRunesOrStaff(inv, eq, [{ id: 561, count: 1 }, { id: 554, count: 5 }])) {
        const target = inv.find(i => o.alchIds.has(i.id));
        if (target) return { kind: 'alch', slot: target.slot };
    }
    // Superheat and enchant both set p_delay(1). Two coal can turn the iron into steel (superheat.rs2).
    if (remaining >= 3) {
        if (o.superheatIron && magic >= 43 && (o.smithing ?? 0) >= 15 && countById(inv, COAL) < 2
            && hasRunesOrStaff(inv, eq, [{ id: NATURE_RUNE, count: 1 }, { id: 554, count: 4 }])) {
            const ore = inv.find(i => i.id === IRON_ORE);
            if (ore) return { kind: 'superheat', slot: ore.slot };
        }
        for (const item of inv) {
            const spec = STUN_ENCHANT_SPECS[item.id];
            if (spec && magic >= spec.level && hasRunesOrStaff(inv, eq, spec.runes)) return { kind: 'enchant', slot: item.slot, spell: spec.spell };
        }
    }
    // Bury uses 2 ticks (p_delay(0)); guard with remaining >= 2 so pickpocketing never misses a tick.
    if (remaining >= 2) {
        const bone = inv.find(i => STUN_BONE_IDS.has(i.id) || i.optionsWithIndex?.some(op => /^bury$/i.test(op.text)));
        if (bone) return { kind: 'bury', slot: bone.slot, opIndex: bone.optionsWithIndex?.find(op => /^bury$/i.test(op.text))?.opIndex ?? 1 };
    }
    // Zero-delay arrows, headless arrows, and darts execute up to 5 per tick (USER_EVENT_CAP) with no p_delay.
    const headless = inv.find(i => i.id === 53);
    if (headless) {
        const tip = inv.find(i => {
            const spec = STUN_ARROWTIP_LEVELS.find(t => t.id === i.id);
            return spec && fletch >= spec.level;
        });
        if (tip) return { kind: 'fletch', source: headless.slot, target: tip.slot, count: Math.max(1, Math.min(5, Math.floor(headless.count / 15), Math.floor(tip.count / 15))) };
    }
    const feather = inv.find(i => i.id === 314);
    if (feather) {
        const shaft = inv.find(i => i.id === 52);
        if (shaft) return { kind: 'fletch', source: feather.slot, target: shaft.slot, count: Math.max(1, Math.min(5, Math.floor(feather.count / 15), Math.floor(shaft.count / 15))) };
        const dartTip = inv.find(i => {
            const spec = STUN_DARTTIP_LEVELS.find(t => t.id === i.id);
            return spec && fletch >= spec.level;
        });
        if (dartTip) return { kind: 'fletch', source: feather.slot, target: dartTip.slot, count: Math.max(1, Math.min(5, Math.floor(feather.count / 10), Math.floor(dartTip.count / 10))) };
    }
    return undefined;
}

export type StunRelogMode = 'auto' | 'always' | 'off';

/** STUN_RELOG: 0 never relogs, 1 always relogs, unset or auto relogs only when the stun has no XP action. */
export function stunRelogMode(raw: string | undefined): StunRelogMode {
    const v = (raw ?? '').trim().toLowerCase();
    if (v === '0' || v === 'off' || v === 'false') return 'off';
    if (v === '1' || v === 'always' || v === 'true') return 'always';
    if (v === '' || v === 'auto') return 'auto';
    throw Error(`STUN_RELOG must be 0, 1 or auto, not ${raw}`);
}

/** The stand a relog skips when it starts at "You fail to pick": 2 ticks to the hit, then the 8-tick stun. */
export const STUN_FAIL_SKIP_TICKS = 10;
/** The stand a relog skips when it starts at the hit: the 8-tick stun at most. */
export const STUN_HIT_SKIP_TICKS = 8;

/**
 * Whether a pickpocket fail ends in a relog. A relog costs each open board the 6-tick relog penalty plus the login's
 * logged-in ticks (relog-cost.ts relogTicksPerBoard), so auto relogs only when the stand it skips (`skipTicks`) is
 * longer. An XP action inside the stun (planStunGuest) moves another board in those ticks, so auto keeps the stun for
 * it. `always` relogs at any price.
 */
export function shouldStunRelog(o: { mode: StunRelogMode; canRelog: boolean; guestWork: boolean; skipTicks?: number }): boolean {
    if (!o.canRelog || o.mode === 'off') return false;
    if (o.mode === 'always') return true;
    return !o.guestWork && relogBeatsWait(o.skipTicks ?? STUN_FAIL_SKIP_TICKS, STUN_RELOG_LOGIN_TICKS);
}

export function parseGoldfarmTargetLevel(cfg: NormalizedGatherConfig): number | undefined {
    if (cfg.target?.level !== undefined) {
        if (!Number.isSafeInteger(cfg.target.level) || cfg.target.level < 1 || cfg.target.level > 99) {
            throw Error('TARGET_LEVEL must be 1..99');
        }
        return cfg.target.level;
    }
    const raw = resolveSetting(cfg, 'TARGET_LEVEL')?.trim();
    if (!raw) return undefined;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 1 || n > 99) {
        throw Error('TARGET_LEVEL must be 1..99');
    }
    return n;
}

/** A fixed order, or only the casts still needed after the quest fights. Superheat gives 53 XP at 1x. */
export function stunIronCasts(order: string | undefined, magicXp: number, xpRate = 25): number {
    if (order === undefined) return 0;
    if (/^to[1-9]\d?$/.test(order)) {
        if (!Number.isFinite(magicXp) || magicXp < 0) throw Error('Stun iron needs a current Magic XP reading');
        if (!Number.isSafeInteger(xpRate) || xpRate < 1) throw Error('Stun iron needs a positive integer XP_RATE');
        return Math.max(0, Math.ceil((xpForLevel(Number(order.slice(2))) - magicXp) / (53 * xpRate)));
    }
    if (!/^\d+$/.test(order) || !Number.isSafeInteger(Number(order))) throw Error('STUN_SUPERHEAT_IRON expects a cast count or to<level>');
    return Number(order);
}

export async function runGoldfarmKnights(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const spotArg = cfg.spot ?? resolveSetting(cfg, 'KNIGHT_SPOT') ?? '';
    const spotMatch = spotArg.match(/^(\d+),(\d+)$/);
    const knightSpot: Tile = spotMatch ? { x: Number(spotMatch[1]), z: Number(spotMatch[2]) } : { x: 2653, z: 3302 };
    const refugeArg = resolveSetting(cfg, 'KNIGHT_REFUGE') ?? '2582,3297';
    const refugeMatch = refugeArg.match(/^(\d+),(\d+)$/);
    const knightRefuge: Tile | null = refugeMatch ? { x: Number(refugeMatch[1]), z: Number(refugeMatch[2]) } : null;
    const FOOD_ONLY_TRADE = resolveSetting(cfg, 'FOOD_ONLY_TRADE') === '1';
    const TICKS = cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'TICKS') ?? resolveSetting(cfg, 'CAP') ?? 9000);
    const explicitBankAt = resolveSetting(cfg, 'BANK_AT');
    const TARGET_LEVEL = parseGoldfarmTargetLevel(cfg);
    const heatOrder = resolveSetting(cfg, 'STUN_SUPERHEAT_IRON');
    const FOOD_FROM = resolveSetting(cfg, 'FOOD_FROM')?.trim() || '';
    const plateauDone = () => questFlags(s.client)?.some(f => f.name === 'Death Plateau' && f.state === 'complete') === true;
    // MAX_FOOD caps the food of one bank trip, for a pack that must stay free for the step after the farm.
    const MAX_FOOD = Number(resolveSetting(cfg, 'MAX_FOOD') ?? 28);
    if (!Number.isSafeInteger(MAX_FOOD) || MAX_FOOD < 1) throw Error('MAX_FOOD must be a whole number of meals');
    const bankFood = (room: number) => {
        const find = (re: RegExp) => s.sdk.findBankItem(re);
        const keep = plateauDone() ? new Map<number, number>() : TENZING_TROUT;
        return farmFood(find, Math.min(room, MAX_FOOD), TARGET_COINS > 0 && thievingBaseLevel() >= 99 ? keepFish(find, keep) : keep);
    };
    const STALL_FILL = Number(resolveSetting(cfg, 'STALL_FILL') ?? 10);
    const STALL_SIGHT = resolveSetting(cfg, 'STALL_SIGHT') !== '0';
    const PICK_TICKS = Number(resolveSetting(cfg, 'PICK_TICKS') ?? 2);
    const foodWake = resolveSetting(cfg, 'CURIER_FOOD_WAKE') === '1';
    const farmServer = FOOD_FROM ? serverFromEnv(readFileSync(resolveBotEnvPath(s.name, ROOT), 'utf8')) : '';
    const thievingBaseLevel = () => s.sdk.getSkill('Thieving')?.baseLevel ?? s.sdk.getSkill('Thieving')?.level ?? 0;
    // TARGET_COINS stops the run once the picks have added that many coins (the Ironman knight-coins row: the coins of
    // Monkey Madness before Thieving 99). The count is the run's net coins: the pack, plus the coins it banked, less the
    // pack at the start (coins0, read once the player state arrives). A pack read before the login inventory arrives
    // counted the start coins as picks (route chain 50044053458 seed 9: 5,050 coins for TARGET_COINS=5067).
    const TARGET_COINS = Number(resolveSetting(cfg, 'TARGET_COINS') ?? 0);
    if (!Number.isSafeInteger(TARGET_COINS) || TARGET_COINS < 0) throw Error('TARGET_COINS must be a whole number of coins');
    // SELL_DIAMONDS sells that many spare cut diamonds at the gem stall before the first pick. The coins count for the target.
    let diamondsToSell = Number(resolveSetting(cfg, 'SELL_DIAMONDS') ?? 0);
    if (!Number.isSafeInteger(diamondsToSell) || diamondsToSell < 0) throw Error('SELL_DIAMONDS must be a whole number of diamonds');
    const packCoins = () => countById(s.sdk.getInventory(), THIEVING_COINS_ID);
    const BANK_AT = Number(explicitBankAt ?? (TARGET_COINS > 0 ? Math.max(25000, TARGET_COINS + packCoins() + 1000) : 25000));
    let pickedCoins = 0;
    const coinTargetReached = () => {
        pickedCoins = Math.max(pickedCoins, banked + packCoins() - coins0);
        return TARGET_COINS > 0 && pickedCoins >= TARGET_COINS;
    };
    // MIN_PACE ends a farm that a crowd keeps slow, once and at the end of its first KNIGHT_PACE_TICKS.
    const MIN_PACE = Number(resolveSetting(cfg, 'MIN_PACE') ?? 0);
    if (!Number.isFinite(MIN_PACE) || MIN_PACE < 0) throw Error('MIN_PACE must be coins a tick');
    let slowPace: boolean | undefined;
    const paceTooSlow = () => {
        if (MIN_PACE > 0 && slowPace === undefined && now() >= KNIGHT_PACE_TICKS) slowPace = knightPaceSlow(now(), pickedCoins, MIN_PACE);
        return !!slowPace;
    };
    const targetReached = () => (TARGET_LEVEL !== undefined && thievingBaseLevel() >= TARGET_LEVEL) || coinTargetReached() || paceTooSlow();

    console.log(`KNIGHT_SPOT ${knightSpot.x},${knightSpot.z}`);
    await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) > 0, { timeoutTicks: 5 });
    const p0 = s.sdk.getState()?.player;
    if (!p0 || p0.level !== 0 || Math.max(Math.abs(p0.worldX - 2655), Math.abs(p0.worldZ - 3300)) > 60) {
        if (p0 && p0.level === 0) {
            const st0 = s.sdk.getState();
            const pack0 = s.sdk.getInventory();
            const cnt0 = (id: number) => countById(pack0, id);
            const nearBank = (st0?.nearbyLocs ?? []).some((l: any) => /bank/i.test(l.name) && (l.distance ?? 99) <= 8)
                || (st0?.nearbyNpcs ?? []).some((n: any) => /banker/i.test(n.name) && (n.distance ?? 99) <= 8);
            if (
                nearBank
                && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 51
                && pack0.length < 28
                && (cnt0(563) < 2 || cnt0(555) < 2)
            ) {
                const openStart = typeof s.direct === 'function'
                    ? await ensureBankOpen(s as any, { boundsRadius: 8, requireObservation: true, timeoutTicks: 8, stop })
                    : await s.bot.openBank().then(r => ({ ok: r.success }));
                if (openStart.ok) {
                    const bankItems = s.sdk.getState()?.bank?.items ?? [];
                    const needLaw = Math.max(0, 2 - cnt0(563));
                    const needWater = Math.max(0, 2 - cnt0(555));
                    const hasLaw = countById(bankItems, 563);
                    const hasWater = countById(bankItems, 555);
                    if (hasLaw >= needLaw && hasWater >= needWater) {
                        const reqs: { id: number; amount: number }[] = [];
                        if (needLaw > 0) reqs.push({ id: 563, amount: needLaw });
                        if (needWater > 0) reqs.push({ id: 555, amount: needWater });
                        if (reqs.length > 0) {
                            const waitBank = (pred: () => boolean, timeoutTicks: number) => waitUntil(s, pred, { timeoutTicks });
                            if (typeof s.direct === 'function') {
                                await withdrawBatchFast(s as any, reqs, waitBank);
                            } else {
                                for (const r of reqs) {
                                    const row = bankItems.find(i => i.id === r.id);
                                    if (row) await s.bot.withdrawItem(row, r.amount);
                                }
                            }
                        }
                    }
                    await s.bot.closeBank().catch(() => undefined);
                }
            }
        }
        const there = await defaultWalkTargetPersist(s, { x: 2654, z: 3283, level: 0 }, 4, cfg.deps);
        if (!there.ok) throw Error(`travel to Ardougne from ${p0?.worldX},${p0?.worldZ},${p0?.level ?? 0} failed: ${there.reason} ${there.detail}`);
    }
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const maxHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const inv = () => st()?.inventory ?? [];
    const edible = (i: any) => BIG_FOOD.test(i.name) && (i.optionsWithIndex ?? []).some((o: any) => /^eat$/i.test(o.text));
    const bigFood = () => sumCounts(inv().filter(edible));
    const isFood = (i: any) => FOOD_ORDER.some(re => re.test(i.name)) && (i.optionsWithIndex ?? []).some((o: any) => /^eat$/i.test(o.text));
    const food = () => sumCounts(inv().filter(isFood));
    const notes = () => inv().filter(i => BIG_FOOD.test(i.name) && !edible(i));
    const coins = () => countWhere(inv(), i => COINS_RE.test(i.name));
    const cheb = (a: Tile, p: { worldX: number; worldZ: number }) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));
    const heldHeal = () => inv().filter(isFood).reduce((n, i) => n + (foodTotalHeal(i.id) ?? foodBiteHeal(i) ?? 0) * (i.count ?? 1), 0);
    // The live Ironman stage, from the environment or the job's own IRONMAN_LIVE_STAGE=1 argument (a bench case).
    const liveStage = resolveSetting(cfg, 'IRONMAN_LIVE_STAGE') === '1' || process.env.IRONMAN_LIVE_STAGE === '1';
    const guarded = resolveSetting(cfg, 'FLEE_GUARD') === '1' || liveStage;
    const guardFloor = () => guarded && maxHp() >= FRAIL_HP ? knightGuardFloor(maxHp()) : undefined;
    // KNIGHT_SHOP_WAITS: the thin looks in a row at the bakery shelf that end in a logged-out wait, before the thief steals.
    const shopWaits = Number(resolveSetting(cfg, 'KNIGHT_SHOP_WAITS') ?? 0);
    if (!Number.isSafeInteger(shopWaits) || shopWaits < 0) throw Error('KNIGHT_SHOP_WAITS must be a whole number of waits');
    const shopWaitKey = `${s.name}:bakery`;
    clearWaits(shopWaitKey);
    const shelfClock = () => offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => s.tick() });
    // A wait for the bakery to restock helps only while the baker trades: a locked baker stays locked offline.
    const canWaitForShelf = () => shopWaits > 0 && canRelog(s) && coins() >= 12 && !bakerLock() && shelfClock() !== null;
    const waitForBakery = () => liveStage && TARGET_LEVEL !== undefined && coins() >= 12 && !bakerLock();
    // Three cakes at 800 ticks each replenish the slowest bakery stock (knowledge/shops.json).
    const noSupply = () => end(false, waitForBakery() ? `bakery depleted ${waitOfflineText(2400)}` : 'insufficient food for next knight stun');
    const eatAt = () => guardFloor() === undefined ? knightEatAt(maxHp()) : guardFloor()! + DMG;
    const emergencyEatAt = () => Math.min(eatAt(), maxHp() <= 12 ? DMG + 1 : eatAt());
    const frail = () => maxHp() < FRAIL_HP;
    const reserve = () => foodReserve(maxHp());
    let stallRestUntil = 0;
    let stallFledAt = -1_000_000;
    let stallFled = false;
    // A stun relog (STUN_RELOG) replaces `s`, and the tick count of a new session starts again at 0. clock() adds the
    // ticks of the sessions before, so it counts logged-in ticks only: the board time of the run.
    let tickBase = 0;
    const clock = () => tickBase + s.tick();
    const t0 = clock();
    const now = () => clock() - t0;
    const coins0 = coins();
    const stopFilePresent = () => isStopFilePresent(s.name);

    let picks = 0;
    let noops = 0;
    let fails = 0;
    let eaten = 0;
    let bankTrips = 0;
    let bankTicks = 0;
    let walkTicks = 0;
    let idleTicks = 0;
    let eatTicks = 0;
    let banked = 0;
    let bankFails = 0;
    let emptyTrips = 0;
    let stallTrips = 0;
    let stallTicks = 0;
    let stolen = 0;
    let refused = 0;
    let stallEmptyTrips = 0;
    // No knight pick runs during a stall trip: the log keeps the key at 0.
    const stallPickTicks = 0;
    // The ticks a guard in sight of the tucked tile held the stall steal.
    let stallOwnerWaits = 0;
    const banned = new Map<number, number>();
    let noopRun = 0;
    let noopTarget = -1;
    let bans = 0;
    let pickpocketActive = false;
    // The tracker reads the current session and clock(), so it follows a relog; a relog makes a new one (its stun
    // and message cursor belong to the old session).
    const trackerSession = { tick: clock, get sdk() { return s.sdk; } };
    const newTracker = () => createPickpocketTickTracker(trackerSession, {
        dmg: DMG,
        hp,
        foodCount: food,
        maxMsgCursor: () => Math.max(-1, ...(st()?.gameMessages ?? []).map((m: any) => m.observationId ?? m.tick ?? -1)),
        active: () => pickpocketActive,
        targetNpcRe: KNIGHT,
    });
    let tracker = newTracker();
    const idleWhy = { none: 0, far: 0, unreachable: 0, banned: 0, avoided: 0, option: 0, hp: 0, stall: 0 };
    let noopStun = 0;
    let noopFar = 0;
    let noopNear = 0;
    let knightPasses = 0;
    let knightsSeen = 0;
    let spot = knightSpot;
    let patrolIdx = 0;
    let idleNoneStreak = 0;
    let refugeAt = -1;
    const refugeWindow = { ticks: 0, none: 0 };
    let shopTrips = 0;
    let shopTicks = 0;
    let bought = 0;
    let shopRetryAt = 0;
    let lastSteal = -1_000_000;
    const stealFile = join(ROOT, '.practice', 'goldfarm', `steal-${s.name}.json`);
    let lastStealAt = 0;
    // A record without `locked` is a steal with no session after it long enough to clear the lock (bakerLocked).
    let stole = false;
    try {
        const rec = JSON.parse(readFileSync(stealFile, 'utf8'));
        lastStealAt = rec.at ?? 0;
        stole = rec.locked ?? lastStealAt > 0;
    } catch {}
    const writeSteal = () => {
        try {
            mkdirSync(dirname(stealFile), { recursive: true });
            writeFileSync(stealFile, JSON.stringify({ at: lastStealAt, locked: stole }));
        } catch {}
    };
    const saveSteal = () => {
        lastStealAt = Date.now();
        stole = true;
        writeSteal();
    };
    // tickBase is the clock at this session's login: a stun relog moves it.
    const bakerLock = () => {
        if (stole && !bakerLocked({ stole, sessionStart: tickBase, lastSteal, clock: clock() })) {
            stole = false;
            writeSteal();
        }
        return stole;
    };
    let hpMin = hp();
    let died = false;
    let bankEmpty = false;
    let warned = false;
    let lastFail = '';
    let ended = '';
    let relogging = false;
    let relogs = 0;
    let relogFails = 0;
    const xpOf = () => s.sdk.getSkillXp?.('Thieving') ?? 0;
    const xp0 = xpOf();
    const magicXp0 = heatOrder ? s.sdk.getSkillXp('Magic') ?? NaN : 0;
    const heatTarget = stunIronCasts(heatOrder, magicXp0, Number(resolveSetting(cfg, 'XP_RATE') ?? 25));
    let bars = 0, heatTicks = 0;
    const heatLeft = () => heatTarget - bars;
    const needsOre = () => heatLeft() > 0 && countById(inv(), IRON_ORE) === 0;
    // The watches of one session: its end, its death and the tick tracker. A relog unbinds them before the planned
    // logout, so that logout is not read as the end of the run.
    const bindSession = (cur: Session) => {
        // retry-safe-stop opens its own client outside the stage host, including after a stun relog.
        const offShop = hasIronmanLossGate(cur.client) ? attachIronmanShopGuard(cur, { account: cur.name }) : undefined;
        void cur.ended.then(e => {
            if (cur === s && !relogging) ended = e.reason || 'ended';
        });
        const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(cur.sdk.getState()?.player);
        hpFloorOf(cur)?.configure({ plannedLowHp: () => tracker.isPlannedLowHp() });
        const offTick = cur.onTick(() => {
            tracker.stepTick();
            hpMin = Math.min(hpMin, hp());
            if (sessionDied(life0, cur.sdk.getState()?.player)) died = true;
        });
        return () => {
            offTick();
            offShop?.();
            hpFloorOf(cur)?.configure({ plannedLowHp: undefined });
        };
    };
    let off = bindSession(s);
    const relogMode = stunRelogMode(resolveSetting(cfg, 'STUN_RELOG'));
    // Logs out and in again inside a stun: the new session has no stun (research/thieving-ladder.md). The ticks of
    // the old session go to tickBase; the new session's own login ticks count from its tick 0.
    // `offlineTicks` passes logged out before the login, for a shelf that restocks.
    const relogNow = async (offlineTicks = 0): Promise<boolean> => {
        const before = s;
        const offline = offlineTicks > 0 ? shelfClock() : null;
        relogging = true;
        pickpocketActive = false;
        off();
        try {
            const next = await relogSession(before, offline ? { beforeLogin: () => offline.wait(Math.max(0, offlineTicks - offline.elapsed())) } : {});
            tickBase += before.tick();
            s = next;
            relogs++;
            tracker = newTracker();
            cachedWalker = null;
            banned.clear();
            return true;
        } catch (error) {
            relogFails++;
            lastFail = `relog: ${String(error).slice(0, 120)}`;
            console.log(`WARN stun relog failed: ${String(error).slice(0, 200)}`);
            return false;
        } finally {
            relogging = false;
            off = bindSession(s);
        }
    };

    let lastTradeOk = true;
    let tradeTicks = 0;
    let tradesIn = 0;
    let lastCourierAttempt = -120;

    const end = (ok: boolean, why: string): never => {
        const ticks = now();
        const gained = banked + coins() - coins0;
        const p = pos();
        const detail =
            `ticks=${ticks} picks=${picks} fails=${fails} noops=${noops} bans=${bans} coinsGained=${gained} coinsPerTick=${(gained / Math.max(1, ticks)).toFixed(2)} ` +
            `eaten=${eaten} bankTrips=${bankTrips} bankTicks=${bankTicks} walkTicks=${walkTicks} idleTicks=${idleTicks} eatTicks=${eatTicks} stallTrips=${stallTrips} stallTicks=${stallTicks} stallPickTicks=${stallPickTicks} stolen=${stolen} refused=${refused} stallOwnerWaits=${stallOwnerWaits} shopTrips=${shopTrips} shopTicks=${shopTicks} bought=${bought} ` +
            `foodTicksPct=${((100 * (bankTicks + stallTicks + shopTicks + eatTicks)) / Math.max(1, ticks)).toFixed(1)} ` +
            `hpMin=${hpMin} died=${died} banked=${banked} packCoins=${coins()} bigFood=${bigFood()} food=${food()} tradesIn=${tradesIn} tradeTicks=${tradeTicks} hp=${hp()} at=${p?.worldX},${p?.worldZ},${p?.level} ` +
            `idleNone=${idleWhy.none} idleFar=${idleWhy.far} idleUnreach=${idleWhy.unreachable} idleBanned=${idleWhy.banned} idleAvoid=${idleWhy.avoided} idleOption=${idleWhy.option} idleHp=${idleWhy.hp} idleStall=${idleWhy.stall} ` +
            `noopStun=${noopStun} noopFar=${noopFar} noopNear=${noopNear} knightsInView=${(knightsSeen / Math.max(1, knightPasses)).toFixed(2)} spot=${spot.x},${spot.z} refugeAt=${refugeAt} ` +
            `relogs=${relogs} relogFails=${relogFails} relogMode=${relogMode} thievingLevel=${thievingBaseLevel()} xpGained=${xpOf() - xp0} xpPerTick=${((xpOf() - xp0) / Math.max(1, ticks)).toFixed(1)}` +
            (heatOrder ? ` ironBars=${bars} heatTicks=${heatTicks} magicGained=${(s.sdk.getSkillXp('Magic') ?? 0) - magicXp0} magicLevel=${s.sdk.getSkill('Magic')?.baseLevel} magicStart=${magicXp0}` : '');
        if (ok && (heatLeft() || (heatOrder?.startsWith('to') && (s.sdk.getSkill('Magic')?.baseLevel ?? 0) < Number(heatOrder.slice(2))))) {
            ok = false;
            why = 'stun iron target unmet';
        }
        const finalLine = ok ? detail : `${why} ${detail} last=${lastFail}`;
        throw new GoldfarmEnd(ok, finalLine, { ticks, picks, fails, coinsGained: gained, banked, died, hpMin });
    };

    const eat = async (): Promise<boolean> => {
        const e0 = clock();
        const pick = pickFoodForLoss(inv().filter(isFood), maxHp() - hp());
        if (!pick) {
            lastFail = 'eat: no edible item';
            await waitTicks(s, 1);
            return false;
        }
        const r = await s.bot.eatFood(pick);
        eatTicks += clock() - e0;
        if (r.success) eaten++;
        else {
            lastFail = `eat:${r.message}`;
            if (clock() === e0) await waitTicks(s, 1);
        }
        return r.success;
    };

    let cachedWalker: Promise<PathDeps> | null = null;
    const walk = async (t: Tile, tol: number) => {
        const w0 = clock();
        const directWalk = typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client);
        for (let i = 0; i < 3 && !died && !ended && !stop(); i++) {
            if (randomEventsOf(s)?.busy()) break;
            const p = pos();
            if (p && p.level === 0 && cheb(t, p) <= tol + 1) break;
            if (p && p.level !== 0) {
                const routeRes = await defaultWalkTargetPersist(s, { x: t.x, z: t.z, level: 0 }, 4, cfg.deps);
                if (!routeRes.ok) {
                    lastFail = `walkRoute:${routeRes.reason ?? ''} ${routeRes.detail ?? ''}`.trim();
                    if (routeRes.reason === 'random_event' || /random[_ ]event/i.test(routeRes.detail ?? '')) break;
                }
                continue;
            }
            if (directWalk) {
                const walker = await (cachedWalker ??= sessionWalker(s, { noFareFloat: true }));
                const r = await walkPath(walker, [{ x: t.x, z: t.z, tol }], {
                    stop: () => died || ended !== '' || stop() || !!randomEventsOf(s)?.busy(),
                });
                if (!r.ok) {
                    lastFail = `walk:${r.detail ?? ''}`;
                    if (/random[_ ]event/i.test(r.detail ?? '')) break;
                    // The straight walk opens no gate: from the wheat field north of the market it never moved
                    // (hosted run 51346078995, 606 ticks). The route walker opens it.
                    const q = pos();
                    if (p && q && p.worldX === q.worldX && p.worldZ === q.worldZ && !died && !ended && !stop()) {
                        const routed = await defaultWalkTargetPersist(s, { x: t.x, z: t.z, level: 0 }, tol, cfg.deps);
                        if (!routed.ok) lastFail = `walkRoute:${routed.reason ?? ''} ${routed.detail ?? ''}`.trim();
                    }
                }
                continue;
            }
            const r = await s.bot.walkTo(t.x, t.z, tol);
            if (!r.success) {
                lastFail = `walk:${r.message}`;
                if ((r as { reason?: string }).reason === 'random_event' || /random event/i.test(r.message ?? '')) break;
            }
        }
        walkTicks += clock() - w0;
    };

    const stunMuxEnabled = resolveSetting(cfg, 'THIEVING_STUN_MUX') !== '0';
    const stunAlchIds = parseThievingAlchIds(cfg);
    const refill = async () => {
        pickpocketActive = false;
        bankTrips++;
        coinTargetReached();
        await walk(BANK_SPOT, 2);
        const b0 = clock();
        try {
            const waitBank = (pred: () => boolean, timeoutTicks: number) => waitUntil(s, pred, { timeoutTicks });
            const fastBank = typeof s.direct === 'function';
            const openRes = await openBankBoothOrFallback(
                s,
                BANK_SPOT,
                () => walk(BANK_SPOT, 2),
                async () => {
                    if (fastBank) return ensureBankOpen(s as any);
                    const o = await s.bot.openBank();
                    return { ok: o.success, message: o.message };
                },
                waitBank,
                () => died || stop() || ended !== '',
            );
            const opened = openRes.ok;
            if (!opened) lastFail = `bank:${openRes.message ?? 'open failed'}`;
            if (!opened) {
                if (++bankFails >= 3) bankEmpty = true;
                if (bankEmpty && needsOre()) end(false, 'stun iron bank unavailable');
                return;
            }
            const c = coins();
            const noteItems = notes();
            if (fastBank) {
                const depReqs: { id: number; amount?: number }[] = [];
                const coinItem = c > 0 ? inv().find(i => COINS_RE.test(i.name)) : undefined;
                if (heatTarget && countById(inv(), IRON_BAR)) depReqs.push({ id: IRON_BAR, amount: -1 });
                if (coinItem) depReqs.push({ id: coinItem.id, amount: -1 });
                for (const id of new Set(noteItems.map(n => n.id as number))) depReqs.push({ id, amount: -1 });
                if (depReqs.length > 0) {
                    const beforeCoins = coins();
                    await depositBatchFast(s as any, depReqs, waitBank);
                    banked += Math.max(0, beforeCoins - coins());
                }
            } else {
                if (c > 0) {
                    const d = await s.bot.depositItem(COINS_RE, -1);
                    if (d.success) banked += d.amountDeposited ?? c;
                    else lastFail = `deposit coins:${d.message}`;
                }
                for (const n of noteItems) {
                    const d = await s.bot.depositItem(n, -1);
                    if (!d.success) lastFail = `deposit notes:${d.message}`;
                }
            }
            if (knightPackDepositDue(inv().length)) {
                await depositPack(
                    s,
                    i => /^coins$/i.test(i.name) || FOOD_ORDER.some(re => re.test(i.name)) || (heatLeft() > 0 && i.id === IRON_ORE) || (stunMuxEnabled && isStunMultiplexSupply(i, stunAlchIds)),
                );
            }
            const food0 = inv().length;
            // The coins of the first diamond and each sapphire take a slot of their own.
            const sapphires = sapphiresWanted(2), room = () => knightFoodRoom({ pack: inv().length, coins: coins(), diamonds: diamondsToSell, sapphires });
            const spare = diamondsToSell > 0 && room() < 0 ? inv().find(isFood) : undefined;
            if (spare) await depositBatchFast(s as any, [{ id: spare.id, amount: -room() }], waitBank);
            if (needsOre()) {
                const batch = Math.min(heatLeft(), room() - Math.max(0, KNIGHT_FOOD_ROOM - food()));
                if (batch <= 0) end(false, 'no room for stun iron beside food');
                const result = await withdrawManyFast(s, [{ id: IRON_ORE, amount: batch }], { asNote: false });
                if (!result.ok || needsOre()) end(false, 'stun iron withdrawal failed');
            }
            const takeFood = bankFood(room());
            if (fastBank) {
                const wReqs = takeFood.flatMap(f => toInstantBankWithdrawRequests(f.item.id, f.amount, f.item.count));
                if (wReqs.length > 0) await withdrawBatchFast(s as any, wReqs, waitBank);
            } else {
                for (const f of takeFood) {
                    const w = await s.bot.withdrawItem(f.item, Math.min(room(), f.amount));
                    if (!w.success) lastFail = `withdraw:${w.message}`;
                }
            }
            if (diamondsToSell > 0) await withdrawManyFast(s, [{ id: DIAMOND_ID, amount: diamondsToSell }], { asNote: true });
            const left = bankFood(Infinity).reduce((n, f) => n + f.amount, 0);
            bankEmpty = left === 0;
            const bankCoins = s.sdk.findBankItem(COINS_RE);
            if (bankEmpty && !FOOD_ONLY_TRADE && coins() < 300 && bankCoins && bankCoins.count > 0) {
                const n = Math.min(300 - coins(), bankCoins.count);
                if (fastBank) {
                    const beforeCoins = coins();
                    await withdrawBatchFast(s as any, [{ id: bankCoins.id, amount: n }], waitBank);
                    banked -= Math.max(0, coins() - beforeCoins);
                } else {
                    const w = await s.bot.withdrawItem(bankCoins, n);
                    if (w.success) banked -= w.amountWithdrawn ?? n;
                }
            }
            console.log(`BANK trip=${bankTrips} banked=${banked} bigFood=${bigFood()} bankFood=${left} t=${now()}`);
            emptyTrips = c > 0 || inv().length > food0 ? 0 : emptyTrips + 1;
            if (emptyTrips >= 3) {
                end(
                    banked > 0,
                    `goldfarm no progress: ${emptyTrips} bank trips gained no coins or food; pack=${inv().length} bankFood=${left} ${lastFail}`,
                );
            }
            if (fastBank) await closeBankFast(s);
            else await s.bot.closeBank();
        } finally {
            bankTicks += clock() - b0;
        }
    };

    const sapphiresWanted = (shelf: number, free = 28) => stallSapphires({
        slayer: s.sdk.getSkill('Slayer')?.baseLevel ?? 99, shelf, free,
        owned: [SAPPHIRE_ID, ...GAMES_NECKLACE_IDS].reduce((n, id) => n + countById(inv(), id) + countById(s.bankView?.() ?? [], id), 0),
    });

    /** Sells the diamond notes of the first bank trip at the gem stall, on the way to the knights, and buys the sapphires that a later row needs. */
    const sellDiamonds = async () => {
        const note = certId(DIAMOND_ID), before = countById(inv(), note), c0 = coins(), t0 = clock();
        diamondsToSell = 0;
        if (before < 1) return;
        await walk(ARDOUGNE_GEM_STALL, 1);
        let earned = 0;
        if ((await s.bot.openShop(/^gem merchant$/i).catch(() => ({ success: false }))).success) {
            try {
                for (let i = 0; i < 4 && !died && !stop() && countById(inv(), note) > 0; i++) {
                    const row = inv().find(x => x.id === note)!;
                    await s.direct({ type: 'shopSell', slot: row.slot, amount: row.count > 1 ? 5 : 1, reason: 'SDK' });
                    await waitUntil(s, () => countById(inv(), note) < row.count, { timeoutTicks: 3 });
                }
                earned = coins() - c0;
                const gem = (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === SAPPHIRE_ID);
                const want = sapphiresWanted(gem?.count ?? 0, 28 - inv().length);
                if (gem && want > 0 && !died && !stop()) {
                    const had = countById(inv(), SAPPHIRE_ID);
                    await s.bot.buyFromShop(gem, want);
                    await waitUntil(s, () => countById(inv(), SAPPHIRE_ID) >= had + want, { timeoutTicks: 3 });
                    console.log(`KNIGHT_SAPPHIRES ${JSON.stringify({ want, got: countById(inv(), SAPPHIRE_ID) - had, coins: coins() - c0 - earned })}`);
                }
            } finally {
                await s.bot.closeShop();
            }
        }
        console.log(`KNIGHT_DIAMONDS_SOLD ${JSON.stringify({ sold: before - countById(inv(), note), coins: earned, ticks: clock() - t0 })}`);
    };

    const foodByTrade = async (timeout = 180_000): Promise<boolean> => {
        console.log(`MILESTONE waiting for food trade from ${FOOD_FROM} t=${now()}`);
        await walk(BANK_SPOT, 2);
        const r = await receiveFoodAtBank(s, FOOD_FROM, timeout, refill, () => food() >= 2 || !bankEmpty, undefined, farmServer, cfg.deps?.receiveHandoff);
        tradeTicks += r.ticks;
        console.log(
            `TRADE ${r.reason} ${r.message} incomingFood=${r.incoming} notes=${sumCounts(notes())} bigFood=${bigFood()} t=${now()}`,
        );
        if (r.incoming > 0) tradesIn++;
        lastTradeOk = r.available;
        return lastTradeOk;
    };

    const stunMuxStop = () => died || stop() || now() >= TICKS || stopFilePresent() || targetReached();
    const stepStun = async (): Promise<boolean> => {
        // The tracker counts all sessions. The guest compares its deadline with this session's tick.
        const stunUntilTick = tracker.readyTick() - tickBase;
        if (stunMuxEnabled) {
            const started = s.tick();
            const before = heatLeft() ? countById(inv(), IRON_BAR) : 0;
            const act = await runStunMultiplexAction(s, {
                stunUntil: stunUntilTick,
                hp,
                eatAt: emergencyEatAt,
                hasFood: () => food() > 0,
                eat,
                extraAlchIds: stunAlchIds,
                superheatIron: heatLeft() > 0,
                stop: stunMuxStop,
            });
            if (act === 'superheat') {
                if (countById(inv(), IRON_BAR) !== before + 1) end(false, 'stun iron bar unobserved');
                bars++;
                heatTicks += s.tick() - started;
            }
            if (act !== 'none') return true;
        } else if (food() > 0 && hp() <= emergencyEatAt()) {
            await eat();
            return true;
        }
        return false;
    };

    // An XP action for a full 8-tick stun is in the pack (the stun multiplexer would run it).
    const stunGuestWork = () => stunMuxEnabled && planStunGuest({
        inv: inv(),
        eq: s.sdk.getEquipment?.() ?? [],
        magic: s.sdk.getSkill('Magic')?.level ?? 1,
        fletch: s.sdk.getSkill('Fletching')?.level ?? 1,
        alchIds: stunAlchIds,
        superheatIron: heatLeft() > 0,
        smithing: heatLeft() ? s.sdk.getSkill('Smithing')?.level : undefined,
        remaining: 8,
    }) !== undefined;

    const onStun = async () => {
        if (await stepStun()) return;
        await waitTicks(s, 1);
    };

    const steal = async (range = RANGE) => {
        pickpocketActive = true;
        if (st()?.dialog?.isOpen || st()?.modalOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        const readyAt = tracker.readyTick();
        if (clock() < readyAt) {
            if (await stepStun()) return;
            await waitUntil(
                s,
                () => stunMuxStop() || clock() >= tracker.readyTick() || (food() > 0 && hp() <= emergencyEatAt()),
                { timeoutTicks: Math.max(1, readyAt - clock()) },
            );
            if (clock() < tracker.readyTick()) return;
        }
        const p = pos();
        const avoid = randomEventsOf(s)?.avoid().npcs;
        const away = (n: any) => (p ? Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) : 0);
        const knights = ((st()?.nearbyNpcs ?? []) as any[]).filter(n => KNIGHT.test(n.name));
        knightPasses++;
        knightsSeen += knights.length;
        const view = (n: any): KnightView => ({
            inRange: away(n) <= range,
            reachable: n.reachable !== false,
            banned: (banned.get(n.index) ?? 0) > clock(),
            avoided: !!avoid?.has(n.index),
        });
        const npc = knights
            .filter(n => {
                const v = view(n);
                return v.inRange && v.reachable && !v.banned && !v.avoided;
            })
            .sort((a, b) => a.distance - b.distance)[0];
        if (!npc) {
            if (range === RANGE && p && cheb(spot, p) > RANGE) await walk(spot, 3);
            else {
                const why = noKnightReason(knights.map(view));
                idleTicks++;
                idleWhy[why]++;
                // A knight can remain visible through a wall for hundreds of ticks. Search the other
                // market tiles as for an empty view. Leave banned and event targets alone.
                if (range === RANGE && (why === 'none' || why === 'unreachable' || why === 'far')) {
                    refugeWindow.none++;
                    idleNoneStreak++;
                    if (idleNoneStreak >= KNIGHT_PATROL_IDLE_TICKS && !died && !ended && !stop()) {
                        idleNoneStreak = 0;
                        patrolIdx = (patrolIdx + 1) % KNIGHT_PATROL_WAYPOINTS.length;
                        spot = KNIGHT_PATROL_WAYPOINTS[patrolIdx]!;
                        await walk(spot, 3);
                        return;
                    }
                } else {
                    idleNoneStreak = 0;
                }
                await waitTicks(s, 1);
            }
            return;
        }
        idleNoneStreak = 0;
        const op = npc.optionsWithIndex.find((o: any) => /pickpocket/i.test(o.text))?.opIndex;
        if (op === undefined) {
            idleTicks++;
            idleWhy.option++;
            await waitTicks(s, 1);
            return;
        }
        // A free bite only when the Hitpoints above the floor do not cover the rest of the target: food eaten while
        // they do is food that the end of the run leaves unused, and a stall trip to replace it.
        const freeCandidate =
            typeof s.direct === 'function' && foodNeed(0) > 0 ? pickFoodForLoss(inv().filter(isFood), maxHp() - hp()) : undefined;
        let freeEatId = -1;
        let freeEatBefore = 0;
        let freeEatGen = 0;
        let freeEatSentTick = 0;
        const freeBiteHeal = freeCandidate ? (foodBiteHeal(freeCandidate) ?? Infinity) : Infinity;
        if (
            freeCandidate &&
            // OpHeld is refused while the bank interface (ModalState.SIDE) is still open before MoveClick closes it.
            !st()?.bank?.isOpen &&
            !st()?.modalOpen &&
            canFreeEatBeforePick({
                hp: hp(),
                maxHp: maxHp(),
                healAmount: freeBiteHeal,
                minSafetyHp: DMG + 1,
                tick: clock(),
                actionDelayEnd: tracker.actionDelay(),
                lastEatTick: tracker.lastEatTick(),
                maxOverheal: Number.isFinite(freeBiteHeal) && freeBiteHeal >= 12 ? 3 : 0,
            })
        ) {
            const eatOp = freeCandidate.optionsWithIndex?.find((o: any) => /^(eat|drink)$/i.test(o.text))?.opIndex;
            if (eatOp !== undefined) {
                freeEatId = freeCandidate.id;
                freeEatBefore = countById(inv(), freeEatId);
                freeEatGen = tracker.eatGeneration();
                freeEatSentTick = clock();
                await s.direct({ type: 'useInventoryItem', slot: freeCandidate.slot, optionIndex: eatOp, reason: 'SDK' });
            }
        }
        const hp0 = hp();
        const c0 = coins();
        const preCursor = tracker.cursor();
        const gap = away(npc);
        const manhattan = p ? Math.abs(npc.x - p.worldX) + Math.abs(npc.z - p.worldZ) : 0;
        const startX = p?.worldX;
        const startZ = p?.worldZ;
        // gameMessages[].tick is the current session's s.tick() (resets on relog), not cumulative clock().
        const sentSessionTick = s.tick();
        if (guardFloor() !== undefined && !knightPickSafe(hp0, guardFloor())) noSupply();
        await s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK' } as any);
        const readOutcome = () =>
            classifyPickpocketTick({
                coinsBefore: c0,
                coinsAfter: coins(),
                hpBefore: hp0,
                hpAfter: hp(),
                messages: st()?.gameMessages ?? [],
                afterCursor: preCursor,
            });
        if (gap > 1 || manhattan > 1) {
            await waitUntil(s, () => died || stop() || readOutcome() !== 'none', {
                timeoutTicks: Math.min(7, gap === 1 ? PICK_TICKS + 2 : gap + PICK_TICKS + 1),
            });
        } else {
            await waitTicks(s, PICK_TICKS);
        }
        if (!died && !stop() && readOutcome() === 'none') {
            const cur = pos();
            const lateAttempt = hasLatePickAttempt(st()?.gameMessages ?? [], preCursor, sentSessionTick);
            const moved = startX !== undefined && startZ !== undefined && !!cur && (cur.worldX !== startX || cur.worldZ !== startZ);
            if (lateAttempt || (cur?.spotanimId ?? -1) > 0 || (cur?.animId ?? -1) > 0 || (manhattan <= 1 && moved)) {
                await waitUntil(s, () => died || stop() || readOutcome() !== 'none', { timeoutTicks: lateAttempt ? 2 : 1 });
            }
        }
        let outcome = readOutcome();
        if (freeEatId >= 0) {
            const afterFree = countById(inv(), freeEatId);
            if (afterFree < freeEatBefore) {
                eaten++;
                tracker.noteDirectEatConsumed(freeEatSentTick, freeEatGen);
            }
        }
        // "You fail to pick" comes 2 ticks before the hit and the 8-tick stun (thieving.rs2 pickpocket fail): a relog
        // now skips both.
        if ((outcome === 'failed' || outcome === 'stunned') && shouldStunRelog({
            mode: relogMode, canRelog: canRelog(s), guestWork: stunGuestWork(),
            skipTicks: outcome === 'failed' ? STUN_FAIL_SKIP_TICKS : STUN_HIT_SKIP_TICKS,
        })) {
            picks++;
            fails++;
            noopRun = 0;
            // The relog comes in any case, so the shelf restocks at no extra board tick when the next step is a food trip.
            const hpAfter = hp() - (outcome === 'failed' ? DMG : 0);
            const shelfWait = canWaitForShelf() && knightStallDue({ hp: hpAfter, heldHeal: heldHeal(), maxHp: maxHp(), need: foodNeed(), floor: guardFloor() });
            if (await relogNow(shelfWait ? BAKERY_WAIT_TICKS : 0)) {
                if (shelfWait) {
                    shopRetryAt = clock();
                    console.log(`BAKERY_WAIT ticks=${BAKERY_WAIT_TICKS} by=stun t=${now()}`);
                }
                return;
            }
            tracker.recordFallbackStun(clock());
            await onStun();
            return;
        }
        if (outcome === 'failed') {
            await waitUntil(
                s,
                () => {
                    const r = readOutcome();
                    return died || stop() || r === 'stunned' || r === 'success';
                },
                { timeoutTicks: 3 },
            );
            outcome = readOutcome();
        }
        if (outcome === 'stunned') {
            picks++;
            fails++;
            noopRun = 0;
            tracker.recordFallbackStun(clock());
            await onStun();
        } else if (outcome === 'success') {
            picks++;
            noopRun = 0;
        } else if (outcome === 'failed' || clock() <= tracker.stunUntil()) {
            noops++;
            noopStun++;
        } else {
            noops++;
            if (gap > 1) noopFar++;
            else noopNear++;
            noopRun = noopTarget === npc.index ? noopRun + 1 : 1;
            noopTarget = npc.index;
            if (noopRun >= 3) {
                banned.set(npc.index, clock() + 15);
                noopRun = 0;
                bans++;
            }
        }
    };

    // Thieving XP of the stall steals only: the knight picks of a stall trip (steal(6)) stay knight XP.
    let stallXp = 0;
    const foodNeed = (held = heldHeal()) => {
        const successes = picks - fails;
        const xpLeft =
            TARGET_LEVEL !== undefined ? knightSuccessesLeft(successes, xpOf() - xp0 - stallXp, xpForLevel(TARGET_LEVEL) - xpOf()) : Infinity;
        const coinsLeft = TARGET_COINS > 0 ? knightSuccessesLeft(successes, pickedCoins, TARGET_COINS - pickedCoins) : Infinity;
        return knightFoodNeed({
            floor: guardFloor(),
            hp: hp(),
            heldHeal: held,
            attempts: picks,
            fails,
            activeTicks: now() - stallTicks - bankTicks - walkTicks - shopTicks - tradeTicks,
            remainingTicks: TICKS - now(),
            remainingSuccesses: Math.min(xpLeft, coinsLeft),
        });
    };

    // fillTo: the Hitpoints of held food at which the trip ends; without it the trip fills STALL_FILL items.
    // The thief steals from the tucked tile east of the east baker's stall (stealAtBakerTuck).
    const stallTrip = async (fillTo?: number) => {
        stallTrips++;
        const f0 = food();
        const stolenAtStart = stolen;
        const xpAt = xpOf();
        await walk(BAKER_TUCK_TILE, 2);
        const s0 = clock();
        // No knight pick runs at the stall, so a Hitpoints loss there is a guard hit. A frail thief leaves on one.
        let seen = hp();
        let hit = false;
        const guardHitSeen = () => {
            if (guardHit(seen, hp(), false)) hit = true;
            seen = hp();
            return hit;
        };
        try {
            const r = await stealAtBakerTuck(s, {
                done: () =>
                    food() >= STALL_FILL ||
                    (fillTo !== undefined && heldHeal() >= fillTo) ||
                    died ||
                    ended !== '' ||
                    stopFilePresent() ||
                    stop() ||
                    targetReached() ||
                    now() >= TICKS ||
                    (frail() && guardHitSeen()),
                deadline: s.tick() + Math.max(1, Math.min(400, TICKS - now())),
                // With no food the thief steals at any Hitpoints; the first steal feeds it.
                hpLow: () => hp() <= eatAt() && food() > 0,
                eat: () => eat(),
                // Without stall sight, each guard in range sees the tile.
                sight: STALL_SIGHT ? undefined : () => true,
                onSteal: () => {
                    stolen++;
                    lastSteal = clock();
                    saveSteal();
                },
            });
            refused += r.refused;
            stallOwnerWaits += r.guardTicks;
            if (hit || r.why === 'combat') {
                console.log(`STALL left: ${hit ? 'a guard hit' : 'guard combat'}, hp=${hp()} food=${food()} t=${now()}`);
                if (hp() <= eatAt() && food() > 0) await eat();
                stallFledAt = clock();
                stallRestUntil = stallFledAt + (hit || knightPickSafe(hp(), guardFloor()) ? STALL_REST : STALL_RETRY_REST);
                stallFled = true;
            }
        } catch (e) {
            lastFail = `stall: ${String((e as Error)?.message ?? e).slice(0, 120)}`;
            console.log(`WARN ${lastFail}`);
        } finally {
            stallTicks += clock() - s0;
            stallXp += stallStealXp(xpOf() - xpAt, 0);
            stallEmptyTrips = knightEmptyTrips(stallEmptyTrips, stolen - stolenAtStart, food() - f0);
            console.log(`STALL trip=${stallTrips} food=${food()} heal=${heldHeal()} fillTo=${fillTo ?? '-'} stolen=${stolen} refused=${refused} t=${now()}`);
        }
    };

    const SHOP_FOOD = /^(bread|cake|chocolate slice)$/i;
    const shopOk = () =>
        (resolveSetting(cfg, 'SHOP') === '1' || resolveSetting(cfg, 'DEMO_OK') !== '1') &&
        !bakerLock() &&
        clock() >= shopRetryAt &&
        coins() >= 12;

    // fillTo: the Hitpoints of held food at which the buying ends; without it the trip buys what the coins and pack allow.
    const shopTrip = async (fillTo?: number) => {
        shopTrips++;
        const before = food();
        let healLeft = fillTo === undefined ? Infinity : fillTo - heldHeal();
        await walk(BAKER_SHOP_SPOT, 3);
        const q0 = clock();
        try {
            const o = await s.bot.openShop(BAKER);
            if (!o.success) {
                lastFail = `shop:${o.message}`;
                shopRetryAt = clock() + 100;
                // The lock runs from this login (bakerLocked), so the stall feeds the thief, not an offline wait.
                if (bakerRefusedTrade(o.message) && !stole) {
                    stole = true;
                    writeSteal();
                    console.log(`BAKER_REFUSED lock from login t=${now()}`);
                }
                return;
            }
            let free = 28 - inv().length - 1;
            let money = coins();
            let sent = 0;
            let ordered = 0;
            for (const item of st()?.shop?.shopItems ?? []) {
                if (!SHOP_FOOD.test(item.name) || item.count <= 0) continue;
                const price = Math.max(1, item.buyPrice || 12);
                const heal = Math.max(1, foodTotalHeal(item.id) ?? 1);
                let n = Math.min(item.count, free, Math.floor(money / price), Math.max(0, Math.ceil(healLeft / heal)));
                free -= n;
                money -= n * price;
                healLeft -= n * heal;
                ordered += n;
                for (const chunk of [10, 5, 1]) {
                    while (n >= chunk) {
                        await s.direct({ type: 'shopBuy', slot: item.slot, amount: chunk, reason: 'SDK' } as any);
                        n -= chunk;
                        if (++sent % 5 === 0) await waitTicks(s, 1);
                    }
                }
                if (free <= 0 || healLeft <= 0) break;
            }
            await waitTicks(s, 1);
            await s.direct({ type: 'closeShop', reason: 'SDK' } as any);
            const got = await purchaseArrived(s, () => food() - before, ordered);
            bought += Math.max(0, got);
            if (knightShopBackoff(got, heldHeal(), fillTo)) shopRetryAt = clock() + 100;
            else clearWaits(shopWaitKey);
        } finally {
            shopTicks += clock() - q0;
            console.log(`SHOP trip=${shopTrips} food=${food()} bought=${bought} t=${now()}`);
        }
    };

    try {
        console.log(
            `GOLDFARM ticks=${TICKS} pickTicks=${PICK_TICKS} eatAt=${eatAt()} maxHp=${maxHp()} bigFood=${bigFood()} notes=${notes().length} coins=${coins0} foodFrom=${FOOD_FROM || '-'}`,
        );
        if (heatTarget && (!stunMuxEnabled || relogMode === 'always' || (s.sdk.getSkill('Magic')?.level ?? 0) < 43
            || (s.sdk.getSkill('Smithing')?.level ?? 0) < 15 || countById(inv(), COAL) >= 2
            || !hasRunesOrStaff(inv(), s.sdk.getEquipment(), [{ id: NATURE_RUNE, count: heatTarget }, { id: 554, count: 4 * heatTarget }]))) {
            end(false, 'stun iron needs Magic 43, Smithing 15, runes, no coal and available stuns');
        }
        const start = pos();
        if (knightStartsWithoutBank({
            bankFirst: resolveSetting(cfg, 'KNIGHT_BANK_FIRST'), atMarket: !!start && start.level === 0 && cheb(knightSpot, start) <= RANGE,
            packLength: inv().length, coins: coins(), bankAt: BANK_AT, errand: notes().length > 0 || diamondsToSell > 0 || needsOre(),
        })) {
            // The knight row before this one found no food in the bank.
            bankEmpty = true;
            console.log(`KNIGHT_BANK_SKIPPED ${JSON.stringify({ coins: coins(), pack: inv().length })}`);
        } else if (!targetReached() && (bigFood() < 2 || notes().length > 0 || diamondsToSell > 0 || needsOre())) {
            await refill();
            if (diamondsToSell > 0) await sellDiamonds();
            if (bigFood() === 0 && bankEmpty && FOOD_FROM) await foodByTrade();
        }
        let nextMark = 1000;
        while (now() < TICKS && !died && !ended && !stop() && !targetReached()) {
            if (stopFilePresent()) end(false, 'stop file');
            if (now() >= nextMark) {
                console.log(
                    `MILESTONE t=${now()} banked=${banked} packCoins=${coins()} bigFood=${bigFood()} food=${food()} picks=${picks} fails=${fails} eaten=${eaten}`,
                );
                nextMark += 1000;
            }
            if (randomEventsOf(s)?.busy()) {
                idleTicks++;
                await waitTicks(s, 1);
                continue;
            }
            const l = food();
            const low = l < reserve();
            if (hp() <= emergencyEatAt() && l > 0) {
                if (!(await eat())) await waitTicks(s, 1);
                continue;
            }
            if (foodWake && /^[A-Za-z0-9_ -]{1,12}$/.test(FOOD_FROM) && (l >= 2 || !bankEmpty)) {
                let courier: any;
                courier = readStatusRow(FOOD_FROM, ROOT);
                if (courierFoodReady(courier, FOOD_FROM, farmServer, ownedAccounts(farmServer), Date.now(), clock(), lastCourierAttempt)) {
                    lastCourierAttempt = clock();
                    pickpocketActive = false;
                    await foodByTrade(20_000);
                    if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, banned, spot)) await walk(spot, 3);
                    continue;
                }
            }
            if ((bigFood() < 2 && low && !bankEmpty) || coins() >= BANK_AT || notes().length > 0 || needsOre()) {
                await refill();
                if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, banned, spot)) await walk(spot, 3);
                continue;
            }
            if (l < FRAIL_FLOOR && bankEmpty && thiefStarves({ tradeOnly: FOOD_ONLY_TRADE, frail: frail(), shopOk: shopOk(), emptyTrips: stallEmptyTrips })) {
                if (FOOD_FROM && lastTradeOk && (await foodByTrade())) {
                    if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, banned, spot)) await walk(spot, 3);
                    continue;
                }
                end(false, FOOD_ONLY_TRADE ? 'no food (FOOD_ONLY_TRADE)' : `no food (frail: ${maxHp()} Hitpoints)`);
            }
            // A frail thief restocks at its reserve. Any other thief goes for food only when the expected damage of the
            // rest of its target needs it, and then only for that need.
            const tripLow = frail() ? low : knightStallDue({ hp: hp(), heldHeal: heldHeal(), maxHp: maxHp(), need: foodNeed(), floor: guardFloor() });
            if (foodTripDue({ low: tripLow, bankEmpty, tradeOnly: FOOD_ONLY_TRADE, rested: clock() >= stallRestUntil, shopOk: shopOk(), emptyTrips: stallEmptyTrips })) {
                pickpocketActive = false;
                if (shopOk()) await shopTrip(frail() ? undefined : heldHeal() + foodNeed());
                if (stallEmptyTrips < 3) {
                    if (frail()) {
                        if (food() < reserve()) await stallTrip();
                    } else {
                        const need = foodNeed();
                        // Stealing locks out the baker for 1,520 ticks. Use the shop supply while it lasts.
                        if (knightStallDue({ hp: hp(), heldHeal: heldHeal(), maxHp: maxHp(), need, floor: guardFloor() })) {
                            const wait = canWaitForShelf() ? nextWait(shopWaitKey, shopWaits) : 0;
                            if (wait > 0 && (await relogNow(BAKERY_WAIT_TICKS))) {
                                shopRetryAt = clock();
                                console.log(`BAKERY_WAIT ticks=${BAKERY_WAIT_TICKS} by=shelf look=${wait} t=${now()}`);
                                continue;
                            }
                            if (!shopWaits && waitForBakery() && knightBakeryWaitBeforeStall(bought)) noSupply();
                            await stallTrip(heldHeal() + need);
                        }
                    }
                }
                if (targetReached() && !stallFled) break;
                if (stallFled || !canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, banned, spot)) {
                    await walk(stallFled ? BANK_SPOT : spot, 3);
                }
                stallFled = false;
                continue;
            }
            if (l === 0) {
                if (!warned) {
                    console.log(`KNIGHT_RESERVE no packed food, next pick requires HP > ${guardFloor() === undefined ? KNIGHT_HP_FLOOR : eatAt()}`);
                    warned = true;
                }
                if (!knightPickSafe(hp(), guardFloor())) {
                    const rest = knightRetryRest({ clock: clock(), restUntil: stallRestUntil, fledAt: stallFledAt, emptyTrips: stallEmptyTrips });
                    if (rest === null) noSupply();
                    else {
                        stallRestUntil = rest;
                        if (clock() < rest) {
                            idleTicks++;
                            idleWhy.stall++;
                            await waitTicks(s, 1);
                        }
                    }
                    continue;
                }
            }
            if (hp() <= DMG) {
                idleTicks++;
                idleWhy.hp++;
                await waitTicks(s, 1);
                continue;
            }
            const k0 = clock();
            await steal();
            refugeWindow.ticks += clock() - k0;
            if (knightRefuge && refugeDue({ ...refugeWindow, moved: refugeAt >= 0, atRefuge: cheb(knightRefuge, { worldX: spot.x, worldZ: spot.z }) <= RANGE })) {
                console.log(
                    `REFUGE no knight in view on ${refugeWindow.none} of ${refugeWindow.ticks} ticks at ${spot.x},${spot.z}: moving to ${knightRefuge.x},${knightRefuge.z} t=${now()}`,
                );
                spot = knightRefuge;
                refugeAt = now();
                await walk(spot, 3);
            }
            if (refugeWindow.ticks >= REFUGE_WINDOW) {
                refugeWindow.ticks = 0;
                refugeWindow.none = 0;
            }
        }
        return end(
            !died && !ended && !stop(),
            died ? 'died' : ended ? `session ended: ${ended}` : stop() ? 'stopped' : coinTargetReached() ? `target-coins picked=${pickedCoins}` : slowPace ? `slow-pace picked=${pickedCoins}` : targetReached() ? 'target-level' : 'ticks',
        );
    } catch (e) {
        if (e instanceof GoldfarmEnd) {
            return {
                ok: e.ok,
                kind: e.ok ? 'completed' : 'failed',
                detail: e.detail,
                delta: { coins: banked + coins() - coins0, elapsedTicks: now() },
                recoverable: !e.ok,
                summary: e.summary,
                resultLine: e.detail,
            };
        }
        throw e;
    } finally {
        pickpocketActive = false;
        hpFloorOf(s)?.configure({ plannedLowHp: undefined });
        off();
    }
}

// The entry walk of the stable knights farm: nothing when the start is in the market, else the world route to the
// market bank. Thieving below 55 does not walk: the farm refuses it anyway.
export async function goldfarmEntryTravel(
    s: Session,
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<{ ok: boolean; stopped: boolean; detail: string }> {
    const p = s.sdk.getState()?.player;
    const thieving = s.sdk.getSkill('Thieving')?.baseLevel ?? 0;
    if (!p || thieving < 55 || !/start in Ardougne market/.test(farmStartProblem(p, thieving) ?? '')) return { ok: true, stopped: false, detail: '' };
    const to = { x: BANK_SPOT.x, z: BANK_SPOT.z, level: 0 };
    const walk = cfg.deps?.walkTargetPersist
        ? undefined
        : async (tile: Tile & { level: number }) => {
              const cancel = new AbortController();
              const off = s.onTick(() => {
                  if (stop()) cancel.abort('stop requested');
              });
              try {
                  return await goTo(s, await getWorld(), tile, accountOf(s), { maxRetriesPerLeg: 2, legTimeoutTicks: 150, signal: cancel.signal });
              } finally {
                  off();
              }
          };
    const r: { ok: boolean; reason?: string; detail?: string } = stop() ? { ok: false, detail: 'stop requested' } : await defaultWalkTargetPersist(s, to, 4, cfg.deps, walk);
    if (stop()) return { ok: false, stopped: true, detail: 'stop requested' };
    return { ok: r.ok, stopped: false, detail: `${r.reason ?? '-'} ${r.detail ?? '-'}` };
}

export async function runGoldfarmStableSession(
    s: Session,
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<GatherOutcome & { formatFinish?: (finalOk: boolean) => string }> {
    const TICKS = cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'TICKS') ?? resolveSetting(cfg, 'CAP') ?? 9000);
    const TARGET_LEVEL = parseGoldfarmTargetLevel(cfg);
    const BANK_AT = Number(resolveSetting(cfg, 'BANK_AT') ?? 25000);
    const FOOD_FROM = resolveSetting(cfg, 'FOOD_FROM')?.trim() || '';
    const FUND_COURIER = resolveSetting(cfg, 'FUND_COURIER')?.trim() || '';
    const farmServer = FOOD_FROM || FUND_COURIER ? serverFromEnv(readFileSync(resolveBotEnvPath(s.name, ROOT), 'utf8')) : '';
    const thievingBaseLevel = () => s.sdk.getSkill('Thieving')?.baseLevel ?? s.sdk.getSkill('Thieving')?.level ?? 0;
    const targetReached = () => TARGET_LEVEL !== undefined && thievingBaseLevel() >= TARGET_LEVEL;

    if (!(await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) > 0, { timeoutTicks: 40 }))) {
        throw Error('no goldfarm progress: entry state deadline');
    }
    // A start outside the Ardougne market (for example the north trade hub or Varrock) walks the world route to the
    // market bank first, as the knights farm does. A stop during that walk ends the run as stopped.
    const travelled = await goldfarmEntryTravel(s, cfg, stop);
    if (travelled.stopped) throw Error('goldfarm stopped during the walk to the Ardougne market');
    if (!travelled.ok) throw Error(`no goldfarm progress: travel to the Ardougne market failed: ${travelled.detail}`);
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const maxHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const inv = () => st()?.inventory ?? [];
    const foodItems = () => inv().filter(isFoodItem);
    const foodCount = () => sumCounts(foodItems());
    const notes = () => inv().filter(i => FOOD_NAMES.some(re => re.test(i.name)) && !isFoodItem(i));
    const coins = () => countWhere(inv(), i => COINS_RE.test(i.name));
    const cheb = (a: Tile, p: { worldX: number; worldZ: number }) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));
    const eatAt = () => calcEatAt(maxHp());
    const emergencyEatAt = () => Math.min(eatAt(), maxHp() <= 12 ? DMG + 1 : eatAt());
    const t0 = s.tick();
    const now = () => s.tick() - t0;
    const coins0 = coins();
    const stopFilePresent = () => isStopFilePresent(s.name);

    const eatenById: Record<number, number> = {};
    let picks = 0;
    let unsettledChecks = 0;
    let fails = 0;
    let eaten = 0;
    let bankTrips = 0;
    let bankTicks = 0;
    let walkTicks = 0;
    let idleTicks = 0;
    let eatTicks = 0;
    let banked = 0;
    let bankFails = 0;
    let knownBankFood: number | undefined;
    let lastProactiveTrade = -120;
    let hpMin = hp();
    let died = false;
    let bankEmpty = false;
    let lastFail = '';
    let lastPickTick = s.tick();
    let lastCourierCheck = -100_000;
    let progress = { picks, fails, food: foodCount() };
    let pickpocketActive = false;
    const tracker = createPickpocketTickTracker(s, {
        dmg: DMG,
        hp,
        foodCount,
        maxMsgCursor: () => Math.max(-1, ...(st()?.gameMessages ?? []).map((m: any) => m.observationId ?? m.tick ?? -1)),
        active: () => pickpocketActive,
        targetNpcRe: /^(knight of ardougne|man|woman)$/i,
    });
    hpFloorOf(s)?.configure({ plannedLowHp: () => tracker.isPlannedLowHp() });
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    const off = s.onTick(() => {
        tracker.stepTick();
        const next = { picks, fails, food: foodCount() };
        lastPickTick = farmProgressTick(lastPickTick, s.tick(), progress, next);
        progress = next;
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(life0, s.sdk.getState()?.player)) died = true;
    });

    let stoppingPicks = false;
    let pickInFlight = false;
    const tail: unknown[] = [];
    const trace = (event: string) => {
        const p = pos();
        const row = {
            event,
            tick: s.tick(),
            coins: coins(),
            xp: s.sdk.getSkill('Thieving')?.experience,
            hp: hp(),
            anim: p?.animId,
            spotanim: p?.spotanimId,
            x: p?.worldX,
            z: p?.worldZ,
            pickInFlight,
        };
        tail.push(row);
        if (tail.length > 24) tail.shift();
        return row;
    };

    const eat = async (): Promise<boolean> => {
        const e0 = s.tick();
        const loss = maxHp() - hp();
        const pick = selectFoodToEat(inv(), loss);
        if (!pick) {
            lastFail = 'eat: no food in inventory';
            await waitTicks(s, 1);
            return false;
        }
        const count = () => countById(inv(), pick.id);
        const before = count();
        const consumed = await farmEatReceipt({
            itemId: pick.id,
            count,
            hp,
            tick: () => s.tick(),
            eat: () => s.bot.eatFood(pick),
            wait: () => s.sdk.waitForCondition(st => countById(st.inventory, pick.id) < before, 2000),
            log: line => console.log(line),
        });
        eatTicks += s.tick() - e0;
        if (consumed) {
            eaten++;
            eatenById[pick.id] = (eatenById[pick.id] ?? 0) + 1;
        } else {
            lastFail = 'eat: consumption unconfirmed';
            if (s.tick() === e0) await waitTicks(s, 1);
        }
        return consumed;
    };

    const walk = async (t: Tile, tol: number) => {
        trace(`walk:${t.x},${t.z}`);
        const w0 = s.tick();
        try {
            await farmWalk(s, t, tol, () => died);
        } finally {
            walkTicks += s.tick() - w0;
        }
    };

    const stunMuxEnabled = resolveSetting(cfg, 'THIEVING_STUN_MUX') !== '0';
    const stunAlchIds = parseThievingAlchIds(cfg);
    const isJunkItem = (i: any) =>
        !COINS_RE.test(i.name) &&
        !isFoodItem(i) &&
        !notes().some(n => n.slot === i.slot) &&
        !(stunMuxEnabled && isStunMultiplexSupply(i, stunAlchIds));
    const refill = async (bankOnly = false) => {
        pickpocketActive = false;
        bankTrips++;
        await walk(BANK_SPOT, 2);
        const b0 = s.tick();
        try {
            const waitBank = (pred: () => boolean, timeoutTicks: number) => waitUntil(s, pred, { timeoutTicks });
            const fastBank = typeof s.direct === 'function';
            const openRes = await openBankBoothOrFallback(
                s,
                BANK_SPOT,
                () => walk(BANK_SPOT, 2),
                async () => {
                    if (fastBank) return ensureBankOpen(s as any);
                    const o = await s.bot.openBank();
                    return { ok: o.success, message: o.message };
                },
                waitBank,
                () => died,
            );
            const opened = openRes.ok;
            const openMsg = openRes.message ?? '';
            if (!opened) {
                lastFail = `bank:${openMsg}`;
                if (bankOnly) throw Error(`no recovery bank progress: ${openMsg}`);
                if (++bankFails >= 3) bankEmpty = true;
                return;
            }
            bankFails = 0;
            const c = coins();
            if (c > 0) {
                const item = inv().find(i => COINS_RE.test(i.name));
                if (!item) throw Error('no deposit progress: coins missing');
                banked += await depositObserved(s, item);
            }
            if (bankOnly) {
                await s.bot.closeBank();
                return;
            }
            const noteItems = notes();
            const junk = inv().filter(isJunkItem);
            if (fastBank) {
                const depReqs: { id: number; amount?: number }[] = [];
                for (const id of new Set([...noteItems.map(n => n.id as number), ...junk.map(j => j.id as number)])) {
                    depReqs.push({ id, amount: -1 });
                }
                if (depReqs.length > 0) {
                    const beforeIds = new Set(junk.map(j => j.id as number));
                    const d = await depositBatchFast(s as any, depReqs, waitBank);
                    for (const id of beforeIds) {
                        if ((d.deposited[id] ?? 0) > 0) console.log(`BANKED unneeded item: id=${id}`);
                    }
                }
                let remRoom = Math.max(0, 28 - inv().length - KEEP_FREE);
                const wReqs: { id: number; amount: number }[] = [];
                for (const re of WITHDRAW_FOOD) {
                    const inBank = s.sdk.findBankItem(re);
                    if (!inBank || inBank.count <= 0 || remRoom <= 0) continue;
                    const want = Math.min(remRoom, inBank.count);
                    wReqs.push(...toInstantBankWithdrawRequests(inBank.id, want, inBank.count));
                    remRoom -= want;
                }
                if (wReqs.length > 0) await withdrawBatchFast(s as any, wReqs, waitBank);
            } else {
                for (const n of noteItems) await depositObserved(s, n);
                for (const item of [...new Set(junk.map(i => i.name as string))]) {
                    const d = await s.bot.depositItem(new RegExp(`^${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), -1);
                    if (d.success) console.log(`BANKED unneeded item: ${item}`);
                }
                for (const re of WITHDRAW_FOOD) {
                    const inBank = s.sdk.findBankItem(re);
                    const room = 28 - inv().length - KEEP_FREE;
                    if (!inBank || inBank.count <= 0 || room <= 0) continue;
                    const w = await s.bot.withdrawItem(inBank, Math.min(room, inBank.count));
                    if (!w.success) lastFail = `withdraw:${w.message}`;
                }
            }
            const totalBankFood = WITHDRAW_FOOD.reduce((n, re) => n + (s.sdk.findBankItem(re)?.count ?? 0), 0);
            knownBankFood = totalBankFood;
            bankEmpty = totalBankFood === 0;
            console.log(`BANK trip=${bankTrips} banked=${banked} food=${foodCount()} bankFood=${totalBankFood} coins=${coins()} t=${now()}`);
            if (fastBank) await closeBankFast(s);
            else await s.bot.closeBank();
        } finally {
            bankTicks += s.tick() - b0;
        }
    };

    const quickCourierCheck = async () => {
        if (!FOOD_FROM) return;
        const courierNpc = (st()?.nearbyPlayers ?? []).find((p: any) => new RegExp(`^${FOOD_FROM}$`, 'i').test(p.name));
        if (!courierNpc) return;
        console.log(`COURIER trade check from ${FOOD_FROM} t=${now()}`);
        const re = new RegExp(`^${FOOD_FROM}$`, 'i');
        const inView = () => (st()?.nearbyPlayers ?? []).some((p: any) => re.test(p.name));
        await refill();
        if (!cfg.deps?.receiveHandoff) throw Error('goldfarm courier check requires deps.receiveHandoff');
        const r = await cfg.deps.receiveHandoff(s, FOOD_FROM, farmServer, () =>
            s.bot.serveTrades({ from: re, maxTrades: 1, timeout: 45_000, until: () => !inView() || stopFilePresent() || stop() }),
        );
        lastProactiveTrade = s.tick();
        lastCourierCheck = s.tick();
        const got = r.trades.some(t => t.success);
        console.log(`COURIER ${got ? 'received' : 'no trade'} food=${foodCount()} notes=${notes().length} t=${now()}`);
        if (got) await refill();
    };

    const replenishFood = () => replenishFarmFood(refill, foodCount, quickCourierCheck);
    const stunMuxStop = () => stoppingPicks || died || stop() || stopFilePresent() || targetReached();
    const stepStun = async (): Promise<boolean> => {
        const stunUntilTick = tracker.readyTick();
        if (stunMuxEnabled) {
            const act = await runStunMultiplexAction(s, {
                stunUntil: stunUntilTick,
                hp,
                eatAt: emergencyEatAt,
                hasFood: () => foodCount() > 0,
                eat,
                extraAlchIds: stunAlchIds,
                stop: stunMuxStop,
            });
            if (act !== 'none') return true;
        } else if (foodCount() > 0 && hp() <= emergencyEatAt()) {
            await eat();
            return true;
        }
        return false;
    };

    const onStun = async () => {
        if (await stepStun()) return;
        await waitTicks(s, 1);
    };

    const steal = async () => {
        if (stoppingPicks) return;
        pickpocketActive = true;
        if (st()?.dialog?.isOpen || st()?.modalOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        if (hp() <= DMG) {
            if (foodCount() > 0) {
                await eat();
                return;
            }
            await replenishFood();
            if (foodCount() === 0) await walk(BANK_SPOT, 2);
            return;
        }
        const readyAt = tracker.readyTick();
        if (s.tick() < readyAt) {
            if (await stepStun()) return;
            await waitUntil(
                s,
                () => stunMuxStop() || s.tick() >= tracker.readyTick() || (foodCount() > 0 && hp() <= emergencyEatAt()),
                { timeoutTicks: Math.max(1, readyAt - s.tick()) },
            );
            if (s.tick() < tracker.readyTick()) return;
        }
        const p = pos();
        const avoid = randomEventsOf(s)?.avoid().npcs;
        const thiev = s.sdk.getSkill('Thieving')?.level ?? 1;
        const targetPattern = thiev >= 55 ? KNIGHT : /^(man|woman)$/i;
        const { npc, recenter, tol } = farmPickTarget(st()?.nearbyNpcs ?? [], p, avoid, targetPattern);
        if (!npc) {
            if (recenter) await walk(KNIGHT_SPOT, tol);
            else {
                idleTicks++;
                await waitTicks(s, 1);
            }
            return;
        }
        const op = npc.optionsWithIndex.find((o: any) => /pickpocket/i.test(o.text))?.opIndex;
        if (op === undefined) {
            idleTicks++;
            await waitTicks(s, 1);
            return;
        }
        const freeCandidate = typeof s.direct === 'function' ? selectFoodToEat(inv(), maxHp() - hp()) : undefined;
        let freeEatId = -1;
        let freeEatBefore = 0;
        let freeEatGen = 0;
        let freeEatSentTick = 0;
        const freeBiteHeal = freeCandidate ? (foodBiteHeal(freeCandidate) ?? Infinity) : Infinity;
        if (
            freeCandidate &&
            // OpHeld is refused while the bank interface (ModalState.SIDE) is still open before MoveClick closes it.
            !st()?.bank?.isOpen &&
            !st()?.modalOpen &&
            canFreeEatBeforePick({
                hp: hp(),
                maxHp: maxHp(),
                healAmount: freeBiteHeal,
                minSafetyHp: DMG + 1,
                tick: s.tick(),
                actionDelayEnd: tracker.actionDelay(),
                lastEatTick: tracker.lastEatTick(),
                maxOverheal: Number.isFinite(freeBiteHeal) && freeBiteHeal >= 12 ? 3 : 0,
            })
        ) {
            const eatOp = freeCandidate.optionsWithIndex?.find((o: any) => /^(eat|drink)$/i.test(o.text))?.opIndex;
            if (eatOp !== undefined) {
                freeEatId = freeCandidate.id;
                freeEatBefore = countById(inv(), freeEatId);
                freeEatGen = tracker.eatGeneration();
                freeEatSentTick = s.tick();
                await s.direct({ type: 'useInventoryItem', slot: freeCandidate.slot, optionIndex: eatOp, reason: 'SDK' });
            }
        }
        const hp0 = hp();
        const c0 = coins();
        const preCursor = tracker.cursor();
        const gap = p ? Math.max(Math.abs(npc.x - p.worldX), Math.abs(npc.z - p.worldZ)) : 0;
        const manhattan = p ? Math.abs(npc.x - p.worldX) + Math.abs(npc.z - p.worldZ) : 0;
        const startX = p?.worldX;
        const startZ = p?.worldZ;
        if (stoppingPicks) return;
        pickInFlight = true;
        trace('pick-dispatch');
        let stunnedTrace = false;
        try {
            const sentTick = s.tick();
            await s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK' } as any);
            const readOutcome = () =>
                classifyPickpocketTick({
                    coinsBefore: c0,
                    coinsAfter: coins(),
                    hpBefore: hp0,
                    hpAfter: hp(),
                    messages: st()?.gameMessages ?? [],
                    afterCursor: preCursor,
                });
            if (gap > 1 || manhattan > 1) {
                await waitUntil(s, () => stoppingPicks || died || stop() || readOutcome() !== 'none', {
                    timeoutTicks: Math.min(7, gap === 1 ? 4 : gap + 3),
                });
            } else {
                await waitTicks(s, 2);
            }
            if (!stoppingPicks && !died && !stop() && readOutcome() === 'none') {
                const cur = pos();
                const lateAttempt = hasLatePickAttempt(st()?.gameMessages ?? [], preCursor, sentTick);
                const moved = startX !== undefined && startZ !== undefined && !!cur && (cur.worldX !== startX || cur.worldZ !== startZ);
                if (lateAttempt || (cur?.spotanimId ?? -1) > 0 || (cur?.animId ?? -1) > 0 || (manhattan <= 1 && moved)) {
                    await waitUntil(s, () => stoppingPicks || died || stop() || readOutcome() !== 'none', { timeoutTicks: lateAttempt ? 2 : 1 });
                }
            }
            let outcome = readOutcome();
            if (outcome === 'failed') {
                await waitUntil(
                    s,
                    () => {
                        const r = readOutcome();
                        return stoppingPicks || died || stop() || r === 'stunned' || r === 'success';
                    },
                    { timeoutTicks: 3 },
                );
                outcome = readOutcome();
            }
            if (freeEatId >= 0) {
                const afterFree = countById(inv(), freeEatId);
                if (afterFree < freeEatBefore) {
                    eaten++;
                    eatenById[freeEatId] = (eatenById[freeEatId] ?? 0) + 1;
                    tracker.noteDirectEatConsumed(freeEatSentTick, freeEatGen);
                }
            }
            if (outcome === 'stunned') {
                stunnedTrace = true;
                picks++;
                fails++;
                tracker.recordFallbackStun(s.tick());
                await onStun();
            } else if (outcome === 'success') {
                picks++;
                lastPickTick = s.tick();
            } else if (outcome !== 'failed') {
                unsettledChecks++;
            }
        } finally {
            pickInFlight = false;
            trace(stunnedTrace || hp() < hp0 ? 'pick-stun' : 'pick-observed');
        }
    };

    const finalize = async (ok: boolean, why: string, thrown = false) => {
        pickpocketActive = false;
        stoppingPicks = true;
        trace('end');
        let recovery = 'not-needed';
        try {
            await farmFinishCheckpoint({ ok, died: () => died, coins, bank: () => refill() });
        } catch (error) {
            ok = false;
            why = String(error);
            thrown = true;
        }
        if (thrown) {
            ok = false;
            const outcome = await farmErrorCheckpoint(
                why,
                () => !died && hp() > 0 && !stopFilePresent() && farmStartProblem(pos(), s.sdk.getSkill('Thieving')?.baseLevel ?? 0) === null,
                async () => {
                    const p = pos();
                    if (p && cheb(BANK_SPOT, p) > 4) await walk(KNIGHT_SPOT, 0);
                    await refill(true);
                    if (coins() !== 0) throw Error('recovery coin deposit unobserved');
                },
            );
            recovery = outcome.recovery;
        }
        trace('recovery-complete');
        console.log('GOLDFARM_TAIL ' + JSON.stringify(tail));
        const cancelPick = farmPickCancellation(s, () => sessionWalker(s));
        const settlement = await farmSettlePicks({
            read: () => {
                const p = pos();
                const xp = s.sdk.getSkill('Thieving')?.experience;
                return {
                    tick: s.tick(),
                    coins: coins(),
                    xp: xp ?? NaN,
                    inFlight: pickInFlight,
                    busy: !p || p.animId !== -1 || p.spotanimId !== -1,
                    available: st()?.inGame === true && !!p && !died && hp() > 0,
                };
            },
            cancel: cancelPick,
            wait: async () => {
                const before = s.tick();
                const fresh = await waitUntil(s, () => s.tick() > before, { timeoutTicks: 1 });
                console.log('GOLDFARM_SETTLE ' + JSON.stringify(trace('settle')));
                return fresh;
            },
        });
        if (!settlement.exact && ok) {
            ok = false;
            why = 'pick settlement unconfirmed';
        }
        if (ok && coins() !== 0) {
            ok = false;
            why = 'final coin deposit unobserved after settlement';
        }
        const packCoins = coins();
        const gained = banked + packCoins - coins0;
        const formatFinish = (finalOk: boolean) => {
            off();
            const ticks = now();
            const p = pos();
            const detail =
                `ticks=${ticks} picks=${picks} fails=${fails} unsettledChecks=${unsettledChecks} coinsGained=${settlement.exact ? gained : 'unknown'} coinsPerTick=${
                    settlement.exact ? (gained / Math.max(1, ticks)).toFixed(2) : 'unknown'
                } ` +
                `eaten=${eaten} bankTrips=${bankTrips} bankTicks=${bankTicks} walkTicks=${walkTicks} idleTicks=${idleTicks} eatTicks=${eatTicks} ` +
                `stallTrips=0 stallTicks=0 stolen=0 refused=0 shopTrips=0 shopTicks=0 bought=0 ` +
                `hpMin=${hpMin} died=${died} banked=${banked} packCoins=${packCoins} coinsExact=${settlement.exact} food=${foodCount()} hp=${hp()} at=${p?.worldX},${p?.worldZ},${p?.level} recovery=${recovery}`;
            console.log(
                'GOLDFARM_RESULT ' +
                    JSON.stringify({
                        ok: finalOk,
                        reason: ok && !finalOk ? 'logout or session close failed' : ok ? '' : why,
                        ticks,
                        picks,
                        fails,
                        coinsGained: settlement.exact ? gained : null,
                        banked,
                        packCoins,
                        coinsExact: settlement.exact,
                        coinsGainedObserved: gained,
                        coins0,
                        newBankedCoins: Math.max(0, banked - coins0),
                        recovery,
                        unbankedCoins: packCoins,
                        eaten,
                        eatenById,
                        food: foodCount(),
                        idleTicks,
                        bankTrips,
                        hpMin,
                        hp: hp(),
                        died,
                        randomEvents: resolveSetting(cfg, 'RANDOM_EVENTS') !== '0',
                        at: p ? { x: p.worldX, z: p.worldZ, level: p.level } : null,
                    }),
            );
            return ok ? detail : `${why} ${detail} last=${lastFail}`;
        };
        const resultDetail = `${ok ? '' : why + ' '}ticks=${now()} picks=${picks} fails=${fails} coinsGained=${settlement.exact ? gained : 'unknown'} recovery=${recovery}`.trim();
        return {
            ok,
            kind: (ok ? 'completed' : died ? 'died' : 'failed') as GatherOutcome['kind'],
            detail: resultDetail,
            delta: { coins: gained, elapsedTicks: now() },
            recoverable: !ok,
            summary: { ticks: now(), picks, fails, coinsGained: gained, banked, recovery, died, hpMin },
            resultLine: resultDetail,
            formatFinish,
        };
    };

    try {
        console.log(`GOLDFARM ticks=${TICKS} eatAt=${eatAt()} maxHp=${maxHp()} food=${foodCount()} notes=${notes().length} coins=${coins0}`);
        const startProblem = farmStartProblem(pos(), s.sdk.getSkill('Thieving')?.baseLevel ?? 0);
        if (startProblem) return await finalize(false, startProblem);
        lastPickTick = s.tick();
        const hasJunk = () => inv().some(isJunkItem);
        if (!targetReached() && (hasJunk() || foodCount() < 2 || notes().length > 0)) {
            await refill();
            if (foodCount() < 2) await replenishFood();
        }
        let nextMark = 1000;
        let foodWaitingSince: number | undefined;
        while (now() < TICKS && !died && !stoppingPicks && !stop() && !targetReached()) {
            if (stopFilePresent()) return await finalize(false, 'stop file');
            if (now() >= nextMark) {
                console.log(
                    `MILESTONE t=${now()} banked=${banked} packCoins=${coins()} food=${foodCount()} picks=${picks} fails=${fails} eaten=${eaten}`,
                );
                nextMark += 1000;
            }
            if (randomEventsOf(s)?.busy()) {
                idleTicks++;
                await waitTicks(s, 1);
                continue;
            }
            if (FUND_COURIER && cfg.deps?.pendingCourierFunding?.(s.name, FUND_COURIER, farmServer)) {
                await walk(BANK_SPOT, 2);
                const funded = await cfg.deps.serviceCourierFunding?.(s, FUND_COURIER, farmServer);
                if (funded?.state === 'unknown') throw Error('no courier progress: funding settlement uncertain');
                await refill();
            }
            if (FOOD_FROM && (knownBankFood === undefined || knownBankFood + foodCount() < 80)) {
                let courier: any;
                if (/^[A-Za-z0-9_ -]{1,12}$/.test(FOOD_FROM)) {
                    courier = readStatusRow(FOOD_FROM, ROOT);
                }
                if (courierFoodReady(courier, FOOD_FROM, farmServer, ownedAccounts(farmServer), Date.now(), s.tick(), lastProactiveTrade)) {
                    await walk(BANK_SPOT, 2);
                    const fundingPending = () => !!FUND_COURIER && !!cfg.deps?.pendingCourierFunding?.(s.name, FUND_COURIER, farmServer);
                    const receipt = await receiveFoodAtBank(
                        s,
                        FOOD_FROM,
                        45_000,
                        refill,
                        () => foodCount() >= 2,
                        fundingPending,
                        farmServer,
                        cfg.deps?.receiveHandoff,
                    );
                    if (fundingPending()) continue;
                    lastProactiveTrade = s.tick();
                    lastCourierCheck = s.tick();
                    console.log(`COURIER proactive incoming=${receipt.incoming} food=${foodCount()} t=${now()}`);
                    if (receipt.available) await walk(KNIGHT_SPOT, 3);
                }
            }
            if (foodCount() < COURIER_WANT_BELOW && courierCheckDue(s.tick(), lastCourierCheck, FOOD_FROM, st()?.nearbyPlayers ?? [])) {
                await quickCourierCheck();
                lastCourierCheck = s.tick();
            }
            if (foodCount() < 2 && bankEmpty) {
                if (foodWaitingSince === undefined) {
                    foodWaitingSince = s.tick();
                    console.log(`MILESTONE waiting-for-food food=${foodCount()} t=${now()}`);
                }
                if (hp() <= eatAt() && foodCount() > 0) await eat();
                await walk(BANK_SPOT, 2);
                let courierStatus: any;
                let courierService: any;
                if (/^[A-Za-z0-9_ -]{1,12}$/.test(FOOD_FROM)) {
                    courierStatus = readStatusRow(FOOD_FROM, ROOT);
                    try {
                        courierService = JSON.parse(readFileSync(join(ROOT, '.practice', 'swarm-state.json'), 'utf8'));
                    } catch {}
                }
                const limit = foodWaitLimit(FOOD_FROM, courierStatus, Date.now(), courierService);
                if (s.tick() - foodWaitingSince >= limit) {
                    if (coins() > 0) await refill();
                    return await finalize(false, `no food supply: waited ${limit} ticks at bank`);
                }
                await waitTicks(s, 2);
                continue;
            }
            foodWaitingSince = undefined;
            if (s.tick() - lastPickTick >= IDLE_LIMIT) {
                return await finalize(
                    false,
                    foodCount() === 0
                        ? `no food: waited ${IDLE_LIMIT} ticks with no useful work and no food`
                        : `no goldfarm progress: idle ${IDLE_LIMIT} ticks with no pickpocket or food gained`,
                );
            }
            const f = foodCount();
            if (hp() <= emergencyEatAt() && f > 0) {
                if (!(await eat())) await waitTicks(s, 1);
                continue;
            }
            if (hp() <= DMG) {
                if (f > 0) {
                    await eat();
                    continue;
                }
                await replenishFood();
                if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, undefined, KNIGHT_SPOT)) await walk(KNIGHT_SPOT, 3);
                continue;
            }
            if (hasJunk() || (f < 2 && !bankEmpty) || coins() >= BANK_AT || notes().length > 0) {
                await refill();
                if (foodCount() === 0 && hp() <= 6) {
                    await walk(BANK_SPOT, 2);
                    await waitTicks(s, 2);
                    continue;
                }
                if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, undefined, KNIGHT_SPOT)) await walk(KNIGHT_SPOT, 3);
                continue;
            }
            if (f < 2 && bankEmpty) {
                await replenishFood();
                if (foodCount() === 0) {
                    await walk(BANK_SPOT, 2);
                    await waitTicks(s, 2);
                    continue;
                }
                if (!canSkipKnightReturnWalk(s, randomEventsOf(s)?.avoid().npcs, undefined, KNIGHT_SPOT)) await walk(KNIGHT_SPOT, 3);
                continue;
            }
            await steal();
        }
        return await finalize(!died && !stop(), died ? 'died' : stop() ? 'stopped' : targetReached() ? 'target-level' : 'ticks');
    } catch (e) {
        return await finalize(false, String(e), true);
    } finally {
        pickpocketActive = false;
        hpFloorOf(s)?.configure({ plannedLowHp: undefined });
        off();
    }
}

// ---------------------------------------------------------------------------
// 7. Unified Thieving Session & CLI
// ---------------------------------------------------------------------------
export async function runThievingSession(
    s: Session,
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<GatherOutcome> {
    switch (cfg.method) {
        case 'knights':
            return runGoldfarmKnights(s, cfg, stop);
        case 'knights-stable':
            return runGoldfarmStableSession(s, cfg, stop);
        case 'pickpocket': {
            const rawPath = cfg.args[0];
            if (!rawPath) throw Error('usage: thieving pickpocket job.json');
            const raw = rawPath.startsWith('{') ? rawPath : readFileSync(rawPath, 'utf8');
            if (raw.length > 32768) throw Error('pickpocket trip file too large');
            const j = JSON.parse(raw) as PickpocketTrip;
            const r = await runPickpocketTrips(s, j, stop, { bank: cfg.deps?.runBankProfile });
            const line = 'PICKPOCKET_TRIP ' + JSON.stringify(r);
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
        case 'pickpocket-at-site': {
            const name = cfg.spot ?? cfg.args[0] ?? resolveSetting(cfg, 'PROFILE') ?? '';
            const p = pickpocketProfiles().find(x => x.name === name);
            if (!p) throw Error('account and native pickpocket profile required');
            const o = validatePocketOptions({
                successes: cfg.target?.count ?? Number(cfg.args[1] ?? resolveSetting(cfg, 'SUCCESSES') ?? 10),
                attempts: Number(cfg.args[2] ?? resolveSetting(cfg, 'ATTEMPTS') ?? 40),
                cap: cfg.target?.capTicks ?? Number(cfg.args[3] ?? resolveSetting(cfg, 'CAP') ?? 2000),
                maxNoProgress: Number(resolveSetting(cfg, 'NO_PROGRESS') ?? 10),
                hpFloor: Number(resolveSetting(cfg, 'HP_FLOOR') ?? 10),
                eatAt: Number(resolveSetting(cfg, 'EAT_AT') ?? 20),
                food: cfg.tool?.baitId ?? Number(resolveSetting(cfg, 'FOOD_ID') ?? 0),
                foodReserve: Number(resolveSetting(cfg, 'FOOD_RESERVE') ?? 0),
                xpRate: Number(resolveSetting(cfg, 'XP_RATE') ?? 25),
                members: resolveSetting(cfg, 'MEMBERS') === '1',
                rest: resolveSetting(cfg, 'REST') === '1',
                stop: () => stop() || productionStopRequested(s.name),
            });
            const goToTargets = async () => {
                await waitUntil(s, () => !!s.sdk.getState()?.player && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) > 0, { timeoutTicks: 5 });
                const hasTarget = (dist: number) =>
                    (s.sdk.getState()?.nearbyNpcs ?? []).find(
                        n =>
                            p.npcs.includes(n.id) &&
                            n.reachable !== false &&
                            !n.inCombat &&
                            n.distance <= dist &&
                            n.optionsWithIndex.some(v => v.opIndex === 3 && /^pick.?pocket$/i.test(v.text)),
                    );
                const stopWalk = () => stop() || productionStopRequested(s.name);
                let ready = !!hasTarget(5) && (await waitPickpocketCombatClear(s, stopWalk));
                if (!ready) {
                    const p0 = s.sdk.getState()?.player;
                    if (p0) {
                        const here = { x: p0.worldX, z: p0.worldZ, level: p0.level };
                        const ranked = rankPickpocketSpawns(p, here, loadNpcs());
                        for (const target of ranked.slice(0, 3)) {
                            if (stopWalk()) break;
                            await defaultWalkTargetPersist(s, target, 4, cfg.deps);
                            if (!hasTarget(5)) {
                                const closeNpc = hasTarget(15);
                                if (closeNpc) {
                                    await s.bot.walkTo(closeNpc.x, closeNpc.z, 2);
                                } else {
                                    await waitUntil(s, () => !!hasTarget(5) || stopWalk(), { timeoutTicks: 5 });
                                }
                            }
                            if (hasTarget(5) && (await waitPickpocketCombatClear(s, stopWalk))) {
                                ready = true;
                                break;
                            }
                        }
                    }
                }
            };
            const walks = resolveSetting(cfg, 'WALK') === '1';
            if (walks) await goToTargets();
            const start = s.tick();
            let r = await runPickpockets(s, p, o);
            // The targets of a site can walk away from it. A row goes on at the next site for the rest of its picks.
            for (let site = 1; walks && o.rest && r.stop === 'target missing' && site < POCKET_SITES && r.attempts < o.attempts && s.tick() - start < o.cap; site++) {
                await goToTargets();
                const next = await runPickpockets(s, p, { ...o, successes: o.successes - r.successes, attempts: o.attempts - r.attempts, cap: o.cap - (s.tick() - start) });
                r = joinPockets(r, next, s.tick() - start);
            }
            const line = 'PICKPOCKET_RESULT ' + JSON.stringify(r);
            console.log(line);
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { xp: { Thieving: r.xp }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'stalls': {
            const stall = cfg.spot ?? cfg.args[0] ?? resolveSetting(cfg, 'STALL') ?? '';
            const quantity = cfg.target?.count ?? Number(cfg.args[1] ?? resolveSetting(cfg, 'QUANTITY') ?? 1);
            const cap = cfg.target?.capTicks ?? Number(cfg.args[2] ?? resolveSetting(cfg, 'CAP') ?? 120);
            if (!stallRecipes().some(r => r.name === stall) || !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(cap) || cap < 1) {
                throw Error('Usage: stalls <native stealing dbrow name> [quantity] [ticks]');
            }
            const r = await stealStall(s, stall, quantity, cap, stop);
            const line = 'STALL_RESULT ' + JSON.stringify(r);
            console.log(line);
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { xp: { Thieving: r.xpGain }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'blood-chest': {
            const o = bloodOptions(cfg.args[0] ?? (cfg.target?.capTicks ? String(cfg.target.capTicks) : undefined), cfg.env);
            const r = await runBloodChestSession(s, o, stop, console.log, cfg.deps);
            const line = 'BLOOD_CHEST_RESULT ' + JSON.stringify(r);
            console.log(line);
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: line,
                delta: { coins: r.coins, items: { [BLOOD_RUNE]: r.runes }, elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'nature-chest': {
            const o = chestOptions(cfg.env);
            const r = await runNatureChest(
                {
                    state: () => s.sdk.getState(),
                    tick: () => s.tick(),
                    stopped: stop,
                    act: (x, z, id, option) => s.sdk.sendInteractLoc(x, z, id, option),
                    wait: (test, ticks) => waitUntil(s, test, { timeoutTicks: ticks }),
                    step: () => waitTicks(s, 1),
                },
                o,
            );
            const line = JSON.stringify(r);
            return {
                ok: true,
                kind: 'completed',
                detail: line,
                delta: { coins: r.coins, items: { [NATURE_RUNE]: r.natureRunes }, elapsedTicks: r.ticks },
                recoverable: false,
                summary: r,
                resultLine: line,
            };
        }
        default:
            return {
                ok: false,
                kind: 'refused',
                detail: `unknown thieving method: ${cfg.method}`,
                delta: { elapsedTicks: 0 },
                recoverable: false,
            };
    }
}

export async function runThievingCli(account: string, cfg: NormalizedGatherConfig): Promise<number> {
    if (cfg.method === 'knights-stable') {
        console.log(`ERR-TRACE opening ${account}`);
        let errorEnd: ((error: unknown) => Promise<void>) | undefined;
        let stopRequested = false;
        const s = await openBot(account, {
            onStop: (_session, detail) => {
                stopRequested = true;
                return errorEnd ? errorEnd(detail) : finish([_session], false, detail);
            },
            onSessionEnd: (_session, detail) => {
                stopRequested = true;
                return errorEnd ? errorEnd(detail) : finish([_session], false, detail);
            },
        }).catch(e => finish([], false, `login: ${String(e)}`));
        let settled = false;
        errorEnd = async () => {
            stopRequested = true;
        };
        try {
            const outcome = await runGoldfarmStableSession(s, cfg, () => stopRequested);
            settled = true;
            await finish([s], outcome.ok, outcome.formatFinish ?? outcome.detail ?? '');
            return outcome.ok ? 0 : 1;
        } catch (e) {
            if (!settled) await finish([s], false, String(e));
            return 1;
        }
    }

    if (cfg.method === 'pickpocket' || cfg.method === 'stalls') {
        if (cfg.method === 'pickpocket') {
            const rawPath = cfg.args[0];
            if (!rawPath) throw Error('usage: thieving pickpocket job.json');
            const raw = rawPath.startsWith('{') ? Buffer.from(rawPath, 'utf8') : readFileSync(rawPath);
            if (raw.length > 32768) throw Error('pickpocket trip file too large');
            validatePickpocketTrip(JSON.parse(raw.toString('utf8')) as PickpocketTrip);
        } else {
            const stall = cfg.spot ?? cfg.args[0] ?? '';
            const quantity = Number(cfg.args[1] ?? 1);
            const cap = Number(cfg.args[2] ?? 120);
            if (!stallRecipes().some(r => r.name === stall) || !Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(cap) || cap < 1) {
                throw Error('Usage: stalls <account> <native stealing dbrow name> [quantity] [ticks]');
            }
        }
        let stopped = false;
        process.once('SIGINT', () => { stopped = true; });
        process.once('SIGTERM', () => { stopped = true; });
        const s = await openBot(account);
        let ok = false;
        try {
            const outcome = await runThievingSession(s, cfg, () => stopped);
            ok = outcome.ok;
        } finally {
            ok = await settle([s], ok, cfg.method === 'pickpocket' ? 'finite owned pickpocket bank trips' : 'finite native stall order');
        }
        process.exitCode = ok ? 0 : 1;
        return ok ? 0 : 1;
    }

    if (cfg.method === 'blood-chest') {
        const o = bloodOptions(cfg.args[0], cfg.env);
        const s = await openBot(account).catch(e => finish([], false, `login: ${String(e)}`));
        const stop = () => isStopFilePresent(account);
        try {
            const outcome = await runThievingSession(s, { ...cfg, target: { ...cfg.target, capTicks: o.cap } }, stop);
            await finish([s], outcome.ok, outcome.summary ? JSON.stringify(outcome.summary) : (outcome.detail ?? ''));
            return outcome.ok ? 0 : 1;
        } catch (e) {
            console.log('BLOOD_CHEST_RESULT ' + JSON.stringify(failureResult(e)));
            await finish([s], false, String(e));
            return 1;
        }
    }

    let stopped = false;
    const s = await openBot(account, {
        onStop: async () => {
            stopped = true;
        },
    }).catch(e => finish([], false, `login: ${String(e)}`));
    // A stun relog (runGoldfarmKnights) ends `s` on purpose and goes on in a new session: watch and settle the latest.
    const ended = new WeakSet<Session>();
    const watched = new WeakSet<Session>();
    const current = () => {
        const cur = latestSession(s);
        if (!watched.has(cur)) {
            watched.add(cur);
            void cur.ended.then(() => { ended.add(cur); }, () => { ended.add(cur); });
        }
        return cur;
    };
    current();
    const stop = () => ended.has(current()) || stopped || isStopFilePresent(account);
    try {
        const outcome = await runThievingSession(s, cfg, stop);
        await finish([current()], outcome.ok, outcome.resultLine ?? outcome.detail ?? '');
        return outcome.ok ? 0 : 1;
    } catch (e) {
        await finish([current()], false, String(e));
        return 1;
    }
}
