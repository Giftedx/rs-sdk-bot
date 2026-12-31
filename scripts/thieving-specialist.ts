import { existsSync } from 'node:fs';
import { FLEE_HP } from '../packages/core/src/hp-floor';
import {
    openBot,
    finish,
    logoutSession,
    closeWithin,
    waitTicks,
    skipTutorialFast,
    dropTutorialJunk,
    startHelperTradeArm,
    externalSupplierName,
    receiveTradeFast,
    settleHelper,
    rubTeleport,
    walkWaypointsSafe,
    sailBrimhavenToArdougne,
    eatAnyFood,
    hasAnyFood,
    foodBitesCount,
    isLiveSupplyVariant,
    itemQty,
    chebDist,
    OBJ_COINS,
    OBJ_CHOCOLATE_CAKE,
    OBJ_GLORY_4,
    OBJ_DUELING_8,
    RING_OF_DUELING_IDS,
    OBJ_PINEAPPLE_PIZZA,
} from './gathering-specialist-lib';
import { ClientProt } from '../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import type { Session } from '../packages/core/src/inprocess';

export const THIEVING_GLORY_IDS = [1712, 1710, 1708, 1706] as const;

export const THIEVING_PIZZAS = 26;
export const THIEVING_CAKES = 27;

export const THIEVING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_GLORY_4]: 1,
    [OBJ_COINS]: 200,
    [OBJ_PINEAPPLE_PIZZA]: THIEVING_PIZZAS,
};

// Live-stockable variant: Ring of dueling(8) + 27 Chocolate cakes (local stockable, 0 Glory / 0 Pineapple pizza / no 3016 under infinite run).
export const THIEVING_SPECIALIST_LIVE_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_DUELING_8]: 1,
    [OBJ_CHOCOLATE_CAKE]: THIEVING_CAKES,
};

export const THIEVING_DIRECT_CWARS_WAYPOINTS: readonly [number, number, number][] = [
    [2445, 3120, 3],
    [2455, 3156, 3],
    [2476, 3194, 3],
    [2486, 3214, 3],
    [2506, 3233, 3],
    [2541, 3244, 3],
    [2592, 3293, 3],
    [2621, 3293, 2],
];

/** The emergency stall steal ends at a stop, the steal limit, or the bites wanted. */
export const emergencyStallDone = (v: { stopped: boolean; steals: number; maxSteals: number; bites: number; targetBites: number }) =>
    v.stopped || v.steals >= v.maxSteals || v.bites >= v.targetBites;

/** Steal an emergency food buffer from the tucked tile east of the Ardougne east baker's stall (stealAtBakerTuck). */
async function stealEmergencyStallFood(main: Session, stop: () => boolean, targetBites = 6, maxSteals = 4): Promise<boolean> {
    const startBites = foodBitesCount(main);
    const { BAKER_TUCK_TILE, stealAtBakerTuck } = await import('../packages/workers/src/gather/baker-tuck');
    const curPos = main.sdk.getState()?.player;
    if (curPos && chebDist({ x: curPos.worldX, z: curPos.worldZ }, BAKER_TUCK_TILE) > 8) {
        await walkWaypointsSafe(main, [[2662, 3305, 2], [BAKER_TUCK_TILE.x, BAKER_TUCK_TILE.z, 1]], stop);
    }
    let steals = 0;
    try {
        // The caller restocks at low Hitpoints with no food, and eats after the restock. Only a guard in sight of the
        // tucked tile holds a steal.
        await stealAtBakerTuck(main, {
            done: () => emergencyStallDone({ stopped: stop(), steals, maxSteals, bites: foodBitesCount(main), targetBites }),
            deadline: main.tick() + 36,
            onSteal: () => steals++,
        });
    } catch (error) {
        console.log(`WARN emergency stall food: ${String((error as Error)?.message ?? error).slice(0, 120)}`);
    }
    return foodBitesCount(main) > startBites || foodBitesCount(main) >= targetBites;
}

export interface PickpocketTier {
    readonly name: string;
    readonly minLevel: number;
    readonly stunDamage: number;
    readonly pattern: RegExp;
    readonly anchor: { readonly x: number; readonly z: number };
}

export const ARDOUGNE_PICKPOCKET_TIERS: readonly PickpocketTier[] = [
    { name: 'man', minLevel: 1, stunDamage: 1, pattern: /^(man|woman)$/i, anchor: { x: 2621, z: 3293 } },
    { name: 'warrior', minLevel: 25, stunDamage: 2, pattern: /^warrior woman$/i, anchor: { x: 2629, z: 3295 } },
    { name: 'guard', minLevel: 40, stunDamage: 2, pattern: /^guard$/i, anchor: { x: 2661, z: 3306 } },
    { name: 'knight', minLevel: 55, stunDamage: 3, pattern: /^knight of ardougne$/i, anchor: { x: 2661, z: 3306 } },
];

interface MarketStallSpec {
    readonly recipeName: string;
    readonly minLevel: number;
    readonly locPattern: RegExp;
    readonly maxX: number;
    readonly lootIds: readonly number[];
    readonly anchor: { readonly x: number; readonly z: number };
    readonly offsets: readonly [number, number][];
}

// Ardougne Market stalls unlocked across Lv 5..54 (0 stun, 0 relog, 3t cycle).
const MARKET_STALLS: readonly MarketStallSpec[] = [
    {
        recipeName: 'stealing_silver_stall',
        minLevel: 50,
        locPattern: /^silver stall$/i,
        maxX: 2675,
        lootIds: [442], // silver ore
        anchor: { x: 2657, z: 3314 },
        offsets: [[1, 2], [0, 2], [2, 1], [2, 0], [-1, 1], [-1, 0], [0, -1], [1, -1]],
    },
    {
        recipeName: 'stealing_fur_stall',
        minLevel: 35,
        locPattern: /^fur stall$/i,
        maxX: 2675,
        lootIds: [958], // grey wolf fur
        anchor: { x: 2663, z: 3296 },
        offsets: [[2, 0], [2, 1], [0, 2], [1, 2], [-1, 0], [-1, 1], [0, -1], [1, -1]],
    },
    {
        recipeName: 'stealing_silk_stall',
        minLevel: 20,
        locPattern: /^silk stall$/i,
        maxX: 2675,
        lootIds: [950], // silk
        anchor: { x: 2662, z: 3314 },
        offsets: [[2, 0], [2, 1], [0, -1], [1, -1], [-1, 0], [-1, 1], [0, 2], [1, 2]],
    },
    {
        recipeName: 'stealing_bakery_stall',
        minLevel: 5,
        locPattern: /^baker'?s stall$/i,
        maxX: 2675,
        lootIds: [1891, 2309, 1901], // cake, bread, chocolate slice
        // The steals go through stealAtBakerTuck: the tucked tile, 2 east of the east stall at 2667,3310.
        anchor: { x: 2669, z: 3310 },
        offsets: [[2, 0]],
    },
];

// Stall goods need a free slot. Keep room for the first coin from a pick when the pack has no coins yet.
export const canTakeStallLoot = (pack: readonly { id: number }[]) =>
    pack.length < 27 || (pack.length === 27 && pack.some(i => i.id === 995));

export function selectPickpocketTier(level: number): PickpocketTier {
    for (let i = ARDOUGNE_PICKPOCKET_TIERS.length - 1; i >= 0; i--) {
        if (level >= ARDOUGNE_PICKPOCKET_TIERS[i]!.minLevel) return ARDOUGNE_PICKPOCKET_TIERS[i]!;
    }
    return ARDOUGNE_PICKPOCKET_TIERS[0]!;
}

export function selectPickpocketTarget<T extends {
    readonly index?: number;
    readonly name: string;
    readonly distance: number;
    readonly x: number;
    readonly z: number;
    readonly reachable?: boolean;
    readonly optionsWithIndex: readonly { readonly text: string; readonly opIndex: number }[];
}>(
    npcs: readonly T[],
    tier: PickpocketTier,
    stickyIndex = -1,
): { target: T | undefined; blocked: T | undefined } {
    const matching = npcs
        .filter(n => tier.pattern.test(n.name) && n.optionsWithIndex.some(o => /^pickpocket$/i.test(o.text)));
    const nearAnchor = matching.filter(
        n => Math.max(Math.abs(n.x - tier.anchor.x), Math.abs(n.z - tier.anchor.z)) <= 7,
    );
    const sticky = stickyIndex >= 0
        ? nearAnchor.find(n => n.index === stickyIndex && n.distance <= 2 && n.reachable !== false)
        : undefined;
    if (sticky) return { target: sticky, blocked: undefined };
    const pool = (nearAnchor.length > 0 ? nearAnchor : matching).sort((a, b) => a.distance - b.distance);
    return {
        target: pool.find(n => n.reachable !== false),
        blocked: pool.find(n => n.reachable === false),
    };
}

export function pickNearestStallTile<T extends { readonly x: number; readonly z: number }>(
    choices: readonly T[],
    px: number,
    pz: number,
): T | undefined {
    if (choices.length === 0) return undefined;
    const sorted = [...choices].sort((a, b) => chebDist(a, { x: px, z: pz }) - chebDist(b, { x: px, z: pz }));
    return sorted.find(c => c.x === px && c.z === pz) ?? sorted[0];
}

export function isArdougneResumeState(
    pos: { worldX: number; worldZ: number; level: number } | null | undefined,
    hasFood: boolean,
): boolean {
    return !!pos
        && pos.level === 0
        && pos.worldX >= 2590 && pos.worldX <= 2700
        && pos.worldZ >= 3260 && pos.worldZ <= 3340
        && hasFood;
}

export function parseThievingCliArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): {
    account: string;
    helperName: string;
    cap: number;
    resume: boolean;
} {
    const pos: string[] = [];
    const kv = new Map<string, string>();
    for (const raw of argv) {
        const eq = raw.indexOf('=');
        if (eq > 0 && !raw.startsWith('-')) kv.set(raw.slice(0, eq).toUpperCase(), raw.slice(eq + 1));
        else if (!raw.startsWith('-')) pos.push(raw);
    }
    const account = pos[0];
    if (!account) throw Error('usage: bun scripts/thieving-specialist.ts <account> [helperAccount]');
    const helperName = pos[1] ?? kv.get('HELPER') ?? env.HELPER ?? `${account}b`;
    const cap = Number(kv.get('CAP') ?? env.CAP ?? 3200);
    const resume = (kv.get('RESUME') ?? env.RESUME) === '1';
    return { account, helperName, cap, resume };
}

export interface StunRelogThievingResult {
    session: Session;
    readonly totalTicks: number;
    readonly relogs: number;
    readonly stuns: number;
    readonly attempts: number;
    readonly ok: boolean;
    readonly finalLevel: number;
    readonly finalXp: number;
}

const msgMark = (m: { observationId?: number; tick: number }) => m.observationId ?? m.tick;
const latestMark = (msgs: readonly { observationId?: number; tick: number }[], fallback: number) =>
    msgs.reduce((max, m) => Math.max(max, msgMark(m)), fallback);

/** The stun of each pocket of the tiers above (pickpocket.dbrow stun_ticks). */
const STUN_TICKS = 8;

/** Runs Ardougne stun-relog pickpocketing from current Thieving level until goalLevel or stop/cap. */
export async function runArdougneStunRelogThieving(opts: {
    main: Session;
    cap: number;
    initialTicks?: number;
    goalLevel?: number;
    refill?: (session: Session, stop: () => boolean) => Promise<boolean>;
    /** Clears a stun with a relog. Without it the thief waits for the end of the stun: the board adds 6 ticks to each relog (relog-cost.ts). */
    relogSession?: (current: Session) => Promise<Session>;
    isStopped: () => boolean;
    /** Ends the run with success before the goal level, for example at a coin target. */
    enough?: (s: Session) => boolean;
    /** No emergency theft at the Baker's stall: it closes his shop, where `refill` buys. A hurt thief refills too. */
    noStallFood?: boolean;
}): Promise<StunRelogThievingResult> {
    let main = opts.main;
    const goalLevel = opts.goalLevel ?? 99;
    let totalTicks = opts.initialTicks ?? 0;
    let sessStart = main.tick();
    let relogs = 0;
    let stuns = 0;
    let attempts = 0;
    let ok = false;
    let lastMsgMark = latestMark(main.sdk.getState()?.gameMessages ?? [], -1);
    let lastPickTick = -99;
    let lastPickDist = 99;
    let lastPickTarget = -1;
    let pickPending = false;
    let pickXpBefore = -1;
    let stunUntil = 0;
    let stallCooldownUntil = 0;
    let prevHp = main.sdk.getState()?.player?.hp ?? 10;
    const loggedLevels = new Set<number>();
    const elapsedNow = () => totalTicks + Math.max(0, main.tick() - sessStart);

    // Lazy-init stall LoS + pathfinding cache for Lv 5..54 Market stall stealing (0 stun, 0 relog).
    let stallCtxPromise: Promise<{
        pf: { isTileWalkable(level: number, x: number, z: number): boolean } | undefined;
        recipes: Map<string, any>;
        sightMap: Map<string, any>;
        stallWatched: (r: any, tile: { worldX: number; worldZ: number; level: number }, npcs: any[], sight: any) => boolean;
    }> | undefined;
    const getStallCtx = () => {
        if (!stallCtxPromise) {
            stallCtxPromise = (async () => {
                const pf = await import('../vendor/rs-sdk/sdk/pathfinding').catch(() => undefined);
                if (pf) {
                    const { loadPathfinding } = await import('../packages/core/src/pathcache');
                    await loadPathfinding();
                }
                const { stallRecipes, stallSight, stallWatched } = await import('../packages/workers/src/gather');
                const recipes = new Map<string, any>();
                const sightMap = new Map<string, any>();
                for (const spec of MARKET_STALLS) {
                    const r = stallRecipes().find(x => x.name === spec.recipeName);
                    if (r) {
                        recipes.set(spec.recipeName, r);
                        const sg = await stallSight(main, r).catch(() => undefined);
                        if (sg) sightMap.set(spec.recipeName, sg);
                    }
                }
                return { pf, recipes, sightMap, stallWatched };
            })();
        }
        return stallCtxPromise;
    };

    while (!opts.isStopped() && elapsedNow() < opts.cap) {
        const st = main.sdk.getState();
        const lvl = main.sdk.getSkill('Thieving')?.baseLevel ?? 1;
        for (const milestone of [5, 25, 40, 55, 70, 80, 99]) {
            if (lvl >= milestone && !loggedLevels.has(milestone)) {
                loggedLevels.add(milestone);
                console.log(`PHASE thieve_lvl_${milestone} tick=${elapsedNow()} relogs=${relogs} stuns=${stuns} attempts=${attempts}`);
            }
        }
        if (lvl >= goalLevel || opts.enough?.(main)) {
            ok = true;
            break;
        }
        if (!st?.player) {
            await waitTicks(main, 1);
            continue;
        }

        const tier = st.player.worldX >= 3000
            ? { ...selectPickpocketTier(1), anchor: { x: 3222, z: 3222 } }
            : selectPickpocketTier(lvl);

        // Detect new stun/guard-alert messages or unexpected HP loss during Market stalls via monotonic watermark.
        const msgs = st.gameMessages ?? [];
        const newMsgs = msgs.filter(m => msgMark(m) > lastMsgMark);
        lastMsgMark = latestMark(msgs, lastMsgMark);
        const stalls = lvl >= 5 && lvl < 55 && process.env.THIEVING_STALLS !== '0';
        const stallHit = stalls && st.player.hp < prevHp;
        prevHp = st.player.hp;
        const stallAlert = stalls && (stallHit || newMsgs.some(m => /hands off there|you're the one who stole|guards guards|during combat/i.test(m.text)));
        if (stallAlert) {
            // Guards in Ardougne Market put the player in combat (blocking logout for 16t); eat and step out of guard range instead of logout.
            if (foodBitesCount(main) >= 1 && st.player.hp <= 5) {
                await eatAnyFood(main);
            }
            await walkWaypointsSafe(main, [[2653, 3284, 1]], () => opts.isStopped() || elapsedNow() >= opts.cap);
            for (let w = 0; w < 6 && !opts.isStopped() && elapsedNow() < opts.cap; w++) {
                if ((main.sdk.getState()?.player?.hp ?? 10) <= 4 && foodBitesCount(main) >= 1) await eatAnyFood(main);
                await waitTicks(main, 1);
            }
            lastMsgMark = latestMark(main.sdk.getState()?.gameMessages ?? [], -1);
            prevHp = main.sdk.getState()?.player?.hp ?? 10;
            lastPickTick = -99;
            continue;
        }
        if (!opts.relogSession) {
            // The script of the failed pick runs 2 more ticks, then the stun starts (thieving.rs2 fail_pick_pocket).
            const failed = newMsgs.some(m => /you fail to pick/i.test(m.text)), stunned = newMsgs.some(m => /you've been stunned/i.test(m.text));
            if (failed) stuns++;
            // A click goes out one tick before the server reads it.
            if (stunned) stunUntil = main.tick() + STUN_TICKS - 1;
            else if (failed) stunUntil = main.tick() + 2;
            if (main.tick() < stunUntil) {
                pickPending = false;
                lastPickTick = -99;
                await waitTicks(main, 1);
                continue;
            }
        } else if (newMsgs.some(m => /you fail to pick|you've been stunned/i.test(m.text))) {
            stuns++;
            pickPending = false;
            const bites = foodBitesCount(main);
            if (st.player.hp <= tier.stunDamage && bites === 0) {
                await waitTicks(main, 2);
                lastPickTick = -99;
                continue;
            }
            // Pre-pick food guard ensures hp > stunDamage, and logging out on "You fail to pick" aborts before ~damage_self runs.
            totalTicks += Math.max(1, main.tick() - sessStart) + 1;
            relogs++;
            main = await opts.relogSession(main);
            sessStart = main.tick();
            lastMsgMark = latestMark(main.sdk.getState()?.gameMessages ?? [], -1);
            prevHp = main.sdk.getState()?.player?.hp ?? 10;
            lastPickTick = -99;
            lastPickDist = 99;
            lastPickTarget = -1;
            continue;
        }

        // A failed pick at 4/10 HP can put the player on the flee line before the relog.
        const minSafeHp = Math.floor(st.player.maxHp * FLEE_HP) + tier.stunDamage;
        const bites = foodBitesCount(main);
        if (opts.refill && bites <= 2 && (opts.noStallFood || st.player.hp > minSafeHp) && !st.player.combat?.inCombat &&
            await opts.refill(main, () => opts.isStopped() || elapsedNow() >= opts.cap)) {
            lastPickTick = -99;
            pickPending = false;
            continue;
        }
        const needRestock = !opts.noStallFood && bites === 0 && st.player.hp <= minSafeHp;
        if (needRestock && elapsedNow() >= stallCooldownUntil) {
            const restocked = await stealEmergencyStallFood(main, () => opts.isStopped() || elapsedNow() >= opts.cap, 6, 4);
            if (!restocked) {
                stallCooldownUntil = elapsedNow() + 6;
            }
            lastPickTick = -99;
            if (restocked) continue;
        }

        // OpHeld1 heals synchronously in processClientsIn() before OpNpc/OpLoc runs in processPlayers(), so proceed on the same tick.
        if (st.player.hp <= minSafeHp) {
            const ate = await eatAnyFood(main);
            if (!ate) {
                stallCooldownUntil = 0;
                await waitTicks(main, 1);
                continue;
            }
        }

        // Lv 5..54: steal from Ardougne Market stalls (0 stun, 0 relog, 3t cycle) before Knights at 55.
        if (lvl >= 5 && lvl < 55 && canTakeStallLoot(main.sdk.getInventory()) &&
            process.env.THIEVING_STALLS !== '0' && st.nearbyLocs.some(l => /stall$/i.test(l.name))) {
            const spec = MARKET_STALLS.find(m => lvl >= m.minLevel);
            if (spec?.recipeName === 'stealing_bakery_stall') {
                // The baker's stall: steal from the tucked tile in slices of up to 100 ticks, so the checks above run
                // between them. A slice ends at a level up, low Hitpoints, a stop or the cap.
                const { stealAtBakerTuck } = await import('../packages/workers/src/gather/baker-tuck');
                const stopped = () => opts.isStopped() || elapsedNow() >= opts.cap;
                const t0 = main.tick();
                try {
                    const r = await stealAtBakerTuck(main, {
                        done: () => stopped() || !canTakeStallLoot(main.sdk.getInventory()) || (main.sdk.getSkill('Thieving')?.baseLevel ?? 0) !== lvl,
                        deadline: main.tick() + 100,
                        hpLow: () => (main.sdk.getState()?.player?.hp ?? 0) <= minSafeHp,
                        walkTo: t => walkWaypointsSafe(main, [[2662, 3305, 2], [t.x, t.z, 1]], stopped),
                    });
                    attempts += r.stolen + r.refused;
                } catch (error) {
                    console.log(`WARN bakery stall: ${String((error as Error)?.message ?? error).slice(0, 120)}`);
                }
                // The Baker's refusals are no guard alert. A Hitpoints loss still shows on the next pass (prevHp).
                lastMsgMark = latestMark(main.sdk.getState()?.gameMessages ?? [], lastMsgMark);
                if (main.tick() === t0) await waitTicks(main, 1);
                continue;
            }
            const ctx = await getStallCtx();
            const recipe = spec ? ctx.recipes.get(spec.recipeName) : undefined;
            const sight = spec ? ctx.sightMap.get(spec.recipeName) : undefined;
            if (spec && recipe && sight) {
                const locs = st.nearbyLocs
                    .filter(l => spec.locPattern.test(l.name) && l.x <= spec.maxX && l.optionsWithIndex.some((o: { text: string }) => /^steal/i.test(o.text)))
                    .sort((a, b) => a.distance - b.distance);
                const px = st.player.worldX;
                const pz = st.player.worldZ;
                const plane = st.player.level ?? 0;
                const choices = locs.flatMap(loc =>
                    spec.offsets
                        .map(([dx, dz]: readonly [number, number]) => ({ loc, x: loc.x + dx, z: loc.z + dz }))
                        .filter(c => (!ctx.pf || ctx.pf.isTileWalkable(plane, c.x, c.z)) && !ctx.stallWatched(recipe, { worldX: c.x, worldZ: c.z, level: plane }, st.nearbyNpcs, sight)),
                );
                const pickTile = pickNearestStallTile(choices, px, pz);
                if (pickTile) {
                    if (pickTile.x !== px || pickTile.z !== pz) {
                        const beforeWalkTick = main.tick();
                        await walkWaypointsSafe(main, [[pickTile.x, pickTile.z, 0]], () => opts.isStopped() || elapsedNow() >= opts.cap);
                        if (main.tick() === beforeWalkTick) await waitTicks(main, 1);
                        continue;
                    }
                    if (main.tick() - lastPickTick >= 3) {
                        const op = pickTile.loc.optionsWithIndex.find((o: { text: string; opIndex: number }) => /^steal/i.test(o.text));
                        if (op) {
                            lastPickTick = main.tick();
                            attempts++;
                            await main.direct({ type: 'interactLoc', x: pickTile.loc.x, z: pickTile.loc.z, locId: pickTile.loc.id, optionIndex: op.opIndex, reason: 'SDK' });
                        }
                    }
                    await waitTicks(main, 1);
                    continue;
                }
            }
        }

        const { target: npc, blocked } = selectPickpocketTarget(st.nearbyNpcs, tier, lastPickTarget);

        if (!npc) {
            pickPending = false;
            if (chebDist({ x: st.player.worldX, z: st.player.worldZ }, tier.anchor) > 6) {
                await main.bot.walkTo(tier.anchor.x, tier.anchor.z, 2);
            } else if (blocked) {
                await main.bot.walkTo(blocked.x, blocked.z, 1);
            } else {
                await waitTicks(main, 1);
            }
            continue;
        }

        const curXp = main.sdk.getSkillXp('Thieving') ?? 0;
        if (pickPending && curXp > pickXpBefore) {
            pickPending = false;
        }
        const sincePick = main.tick() - lastPickTick;
        // Leader 2t cadence when adjacent; re-dispatch by distance while chasing.
        const staleTimeout = npc.distance <= 1 ? 2 : Math.max(4, Math.ceil(lastPickDist / 2) + 2);
        if (!pickPending || sincePick >= staleTimeout) {
            const op = npc.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text));
            if (op) {
                lastPickTick = main.tick();
                lastPickDist = npc.distance;
                lastPickTarget = npc.index;
                pickPending = true;
                pickXpBefore = curXp;
                attempts++;
                await main.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op.opIndex, reason: 'SDK' });
            }
        }
        await waitTicks(main, 1);
    }

    totalTicks = elapsedNow();
    const finalLevel = main.sdk.getSkill('Thieving')?.baseLevel ?? 0;
    const finalXp = main.sdk.getSkillXp('Thieving') ?? 0;
    return {
        session: main,
        totalTicks,
        relogs,
        stuns,
        attempts,
        ok: ok && finalLevel >= goalLevel,
        finalLevel,
        finalXp,
    };
}

async function walkDirectNoDetour(
    main: Session,
    points: readonly [number, number, number][],
    stop: () => boolean,
    earlyStop?: () => boolean,
): Promise<void> {
    const base = await sessionWalker(main);
    const runEnabled = () => ((main.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
    let lastRunClickTick = -10;
    const deps = {
        ...base,
        hunters: () => [],
        runOn: async () => {
            const t = main.tick();
            if (!runEnabled() && t - lastRunClickTick >= 2) {
                lastRunClickTick = t;
                await main.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
            }
        },
    };
    const pathPts = points.map(([x, z, tol]) => ({ x, z, tol }));
    const res = await walkPath(deps, pathPts, {
        maxTicks: Math.max(220, points.length * 140),
        reclickAt: 10,
        look: 22,
        stop: () => stop() || !!earlyStop?.(),
    });
    if (!res.ok && !earlyStop?.() && !stop()) {
        await walkWaypointsSafe(main, points, stop);
    }
}

async function sailBrimhavenFast(main: Session, stop: () => boolean): Promise<void> {
    const ardyDeck = { x: 2683, z: 3268 };
    const landed = () => {
        const p = main.sdk.getState()?.player;
        return !!p && p.level === 1 && chebDist(ardyDeck, { x: p.worldX, z: p.worldZ }) <= 8;
    };
    const sendBurst = (tokens: readonly ('R' | number)[]): boolean => {
        const c = main.client as {
            chatModalId?: number;
            resumedPauseButton?: boolean;
            dialogInputOpen?: boolean;
            writeOpcode?: (op: number) => void;
            out?: { p2(v: number): void };
            flush?: () => void;
        } | undefined;
        if (!c?.writeOpcode || !c.out || typeof c.chatModalId !== 'number' || c.chatModalId === -1 || c.dialogInputOpen) {
            return false;
        }
        const modalId = c.chatModalId;
        for (const tok of tokens.slice(0, 5)) {
            if (tok === 'R') {
                c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
                c.out.p2(modalId);
            } else {
                c.writeOpcode(ClientProt.IF_BUTTON);
                c.out.p2(tok);
            }
        }
        c.flush?.();
        c.resumedPauseButton = tokens[tokens.length - 1] === 'R';
        return true;
    };
    const bursts: readonly (readonly ('R' | number)[])[] = [
        ['R', 2461, 'R', 'R', 2472],
        ['R', 'R', 2461, 'R'],
    ];
    let burstIdx = 0;
    let talked = false;
    for (let i = 0; i < 40 && !stop() && !landed(); i++) {
        const d = main.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            if (burstIdx < bursts.length && sendBurst(bursts[burstIdx]!)) {
                burstIdx++;
            } else {
                const pats = [/journey on this ship/i, /search away/i, /^ok\.?$/i];
                const opt = d.options.find(o => pats.some(re => re.test(o.text)));
                await main.direct({ type: 'clickDialogOption', optionIndex: opt ? opt.index : 0, reason: 'SDK' });
            }
        } else if (!talked || i % 6 === 0) {
            const npc = main.sdk.getState()?.nearbyNpcs.find(n => /^customs officer$/i.test(n.name));
            const op = npc?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text))?.opIndex ?? 1;
            if (npc) {
                talked = true;
                await main.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK' });
            } else {
                await sailBrimhavenToArdougne(main, stop);
                return;
            }
        }
        await waitTicks(main, 1);
    }
    if (!landed()) {
        await sailBrimhavenToArdougne(main, stop);
        return;
    }
    for (let i = 0; i < 8 && !stop(); i++) {
        if (main.sdk.getState()?.player?.level === 0) return;
        const d = main.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            await main.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
            await waitTicks(main, 1);
            continue;
        }
        const plank = main.sdk.findNearbyLoc(/^gangplank$/i);
        const op = plank?.optionsWithIndex.find(o => /cross/i.test(o.text))?.opIndex ?? 1;
        if (plank) {
            await main.direct({ type: 'interactLoc', x: plank.x, z: plank.z, locId: plank.id, optionIndex: op, reason: 'SDK' });
        }
        await waitTicks(main, 1);
    }
    if (main.sdk.getState()?.player?.level !== 0) {
        await sailBrimhavenToArdougne(main, stop);
    }
}

if (import.meta.main) {
    // Explicit food and stunned-relog management replaces ambient EAT_GUARD/FLEE_GUARD/PRAYER_GUARD overhead.
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, helperName, cap, resume } = parseThievingCliArgs(process.argv.slice(2), process.env);

    let stopFlag = false;
    let stopReason = '';
    let activeMainToken = 1;
    let intentionalRelog = false;
    let helperSettled = resume;
    let totalTicks = 0;
    const isStopped = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || totalTicks >= cap;

    const helper = resume || externalSupplierName() ? undefined : await openBot(helperName, { onStop: async (_s, why) => { stopReason ||= `helper: ${why}`; stopFlag = true; } });
    const onUnexpectedEnd = async (sess: Session, detail: string) => {
        if (intentionalRelog) return;
        await finish(helperSettled || !helper ? [sess] : [helper, sess], false, `unexpected end: ${detail}`);
    };

    const initialToken = activeMainToken;
    let main = await openBot(account, {
        onStop: async (_s, why) => { if (initialToken === activeMainToken) { stopReason ||= why; stopFlag = true; } },
        onSessionEnd: onUnexpectedEnd,
    });

    let helperDone: Promise<void> | undefined;
    let sessStart = main.tick();
    let relogs = 0;
    let tutTicks = 0;
    let tradeTicks = 0;
    let travelTicks = 0;
    let ok = false;
    let detail = '';

    const elapsedNow = () => totalTicks + Math.max(0, main.tick() - sessStart);

    const supplies = isLiveSupplyVariant() ? THIEVING_SPECIALIST_LIVE_SUPPLIES : THIEVING_SPECIALIST_SUPPLIES;
    let readyForTrade = false;
    const arm = startHelperTradeArm(helper, main.name, isStopped, () => readyForTrade);
    const relogMainSession = async (current: Session) => {
        intentionalRelog = true;
        try {
            const out = await logoutSession(current);
            if (out !== 'logged-out' && out !== 'disconnected') throw Error(`relog logout failed: ${out}`);
            await closeWithin([current], 5000);
            const nextToken = ++activeMainToken;
            for (let attempt = 0; ; attempt++) {
                try {
                    return await openBot(account, {
                        onStop: async (_s, why) => { if (nextToken === activeMainToken) { stopReason ||= why; stopFlag = true; } },
                        onSessionEnd: onUnexpectedEnd,
                    });
                } catch (err) {
                    if (attempt >= 3 || !/already logged in|try again|econnreset|timeout/i.test(String(err))) throw err;
                    await Bun.sleep(100);
                }
            }
        } finally {
            intentionalRelog = false;
        }
    };

    try {
        if (resume) {
            for (let w = 0; w < 20 && !isStopped() && !main.sdk.getState()?.player; w++) {
                await waitTicks(main, 1);
            }
            const p = main.sdk.getState()?.player;
            if (!isArdougneResumeState(p, hasAnyFood(main))) {
                throw Error(`resume blocked: pos=${p?.worldX},${p?.worldZ},${p?.level} hasFood=${hasAnyFood(main)}`);
            }
        } else {
            tutTicks = await skipTutorialFast(main, isStopped);
            await dropTutorialJunk(main, isStopped, 18);
            readyForTrade = true;
            tradeTicks = await receiveTradeFast(main, helper, supplies, isStopped, arm);
            helperDone = settleHelper(helper)
                .then(() => { helperSettled = true; })
                .catch(err => {
                    console.log(`WARN helper settle: ${String(err)}`);
                });

            // Reach Lv 5 on Lumbridge Man/Woman (Ardougne Market has no Man/Woman NPCs) before teleporting to Market stalls.
            if ((main.sdk.getSkill('Thieving')?.baseLevel ?? 1) < 5) {
                const starterRes = await runArdougneStunRelogThieving({
                    main,
                    cap,
                    initialTicks: elapsedNow(),
                    goalLevel: 5,
                    isStopped: () => stopFlag,
                    relogSession: relogMainSession,
                });
                main = starterRes.session;
                totalTicks = starterRes.totalTicks;
                relogs += starterRes.relogs;
                sessStart = main.tick();
            }

            if (THIEVING_GLORY_IDS.some(id => itemQty(main, id) > 0)) {
                // Travel via Karamja Glory -> Brimhaven dock (direct path, no spider/scorpion detours) -> Ardougne dock -> Market.
                await rubTeleport(
                    main,
                    THIEVING_GLORY_IDS,
                    2,
                    p => p.worldX >= 2900 && p.worldX <= 2960 && p.worldZ >= 3140 && p.worldZ <= 3200,
                    isStopped,
                );
                // Drop spent Glory after Karamja teleport to free a slot for coins & loot.
                const glorySlot = main.sdk.getInventory().find(i => (THIEVING_GLORY_IDS as readonly number[]).includes(i.id))?.slot;
                if (glorySlot !== undefined) {
                    void main.direct({ type: 'dropItem', slot: glorySlot, reason: 'SDK' });
                }
                await walkDirectNoDetour(
                    main,
                    [[2772, 3234, 2]],
                    isStopped,
                    () => !!main.sdk.getState()?.nearbyNpcs.find(n => /^customs officer$/i.test(n.name) && n.distance <= 4),
                );
                await sailBrimhavenFast(main, isStopped);
                await walkDirectNoDetour(
                    main,
                    [[2654, 3296, 3]],
                    isStopped,
                    () => !!main.sdk.getState()?.nearbyNpcs.find(n => /^(man|woman)$/i.test(n.name) && n.reachable !== false && n.distance <= 3),
                );
            } else {
                await rubTeleport(
                    main,
                    RING_OF_DUELING_IDS,
                    /castle wars/i,
                    p => p.level === 0 && p.worldX >= 2430 && p.worldX <= 2455 && p.worldZ >= 3075 && p.worldZ <= 3105,
                    isStopped,
                );
                // Drop the spent Ring of dueling to free slot 28 for coins before pickpocketing.
                const ringSlot = main.sdk.getInventory().find(i => (RING_OF_DUELING_IDS as readonly number[]).includes(i.id))?.slot;
                if (ringSlot !== undefined) {
                    await main.direct({ type: 'dropItem', slot: ringSlot, reason: 'SDK' });
                }
                await walkDirectNoDetour(main, THIEVING_DIRECT_CWARS_WAYPOINTS, isStopped);
            }
            travelTicks = elapsedNow();
        }
        const res = await runArdougneStunRelogThieving({
            main,
            cap,
            initialTicks: elapsedNow(),
            isStopped: () => stopFlag,
            relogSession: relogMainSession,
        });
        main = res.session;
        totalTicks = res.totalTicks;
        relogs += res.relogs;
        ok = res.ok;
        detail = `level=${res.finalLevel} xp=${res.finalXp} totalTicks=${totalTicks} relogs=${relogs} stuns=${res.stuns} attempts=${res.attempts} tut=${tutTicks} trade=${tradeTicks} travel=${travelTicks}${stopReason ? ` stop=${stopReason}` : ''}`;
    } catch (error) {
        totalTicks = elapsedNow();
        detail = `${String(error)} totalTicks=${totalTicks} relogs=${relogs}`;
    } finally {
        arm.close();
    }

    await helperDone;
    await finish(helperSettled || !helper ? [main] : [helper, main], ok, detail);
}
