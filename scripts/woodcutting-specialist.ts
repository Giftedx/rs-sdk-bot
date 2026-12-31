import { existsSync } from 'node:fs';
import { xpForLevel } from '../packages/planner/src/curve';
import { componentId } from '../packages/core/src/logout';
import { finish } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { runOakRoute } from './woodcutting-oak-beat';
import { dropSlotsBurst } from '../packages/workers/src/gather/knife-reset';
import {
    openHelperAndMain,
    skipTutorialFast,
    startHelperTradeArm,
    receiveTradeFast,
    settleHelper,
    rubTeleport,
    walkWaypointsSafe,
    slotOfId,
    itemQty,
    OBJ_DUELING_8,
    RING_OF_DUELING_IDS,
    OBJ_KNIFE,
    OBJ_LOGS,
    SKILL_MULTI3_MAKE1_A,
} from './gathering-specialist-lib';

export { OBJ_KNIFE, OBJ_LOGS };
export const OBJ_RUNE_AXE = 1359;
export const OBJ_OAK_LOGS = 1521;
export const OBJ_WILLOW_LOGS = 1519;
export const KHAZARD_WILLOW_MIN_LVL = 30;
export const OBJ_SHORTBOW = 841;
export const OBJ_MONK_ROBE_BOTTOM = 542;
export const OBJ_MONK_ROBE_TOP = 544;
export const OBJ_HOLY_SYMBOL = 1718;
export const OBJ_DRAGON_BONES = 536;
export const OBJ_PRAYER_POTION_4 = 2434;
export const PRAYER_POTION_IDS = [2434, 139, 141, 143] as const;
export const OBJ_AIR_RUNE = 556;
export const OBJ_MIND_RUNE = 558;
export const PROTECT_FROM_MELEE_PRAYER = 14;

// 25 items fit after 4-tick tutorial junk drop (keeping Shortbow + 25 supply slots = 26 occupied slots).
// 11 Dragon bones (22t -> Prayer 43) + Monk's robes (+11) + Holy symbol (+8 = +19 Prayer bonus) + Ring of duelling(8) (Castle Wars -> Khazard Willows).
export const WOODCUTTING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_RUNE_AXE]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_LOGS]: 1,
    [OBJ_DUELING_8]: 1,
    [OBJ_MONK_ROBE_BOTTOM]: 1,
    [OBJ_MONK_ROBE_TOP]: 1,
    [OBJ_HOLY_SYMBOL]: 1,
    [OBJ_AIR_RUNE]: 150,
    [OBJ_MIND_RUNE]: 150,
    [OBJ_DRAGON_BONES]: 11,
    [OBJ_PRAYER_POTION_4]: 5,
};

// Keep Rune axe, Knife, Logs (normal for 3t knife-reset), Ring of duelling, Shortbow, Monk robes, Holy symbol, runes, bones, prayer pots.
const WC_KEEP_IDS = new Set<number>([
    OBJ_RUNE_AXE,
    OBJ_KNIFE,
    OBJ_LOGS,
    OBJ_OAK_LOGS,
    OBJ_WILLOW_LOGS,
    ...RING_OF_DUELING_IDS,
    OBJ_SHORTBOW,
    OBJ_MONK_ROBE_BOTTOM,
    OBJ_MONK_ROBE_TOP,
    OBJ_HOLY_SYMBOL,
    OBJ_DRAGON_BONES,
    ...PRAYER_POTION_IDS,
    OBJ_AIR_RUNE,
    OBJ_MIND_RUNE,
]);

// trees.dbrow + 25x curve: normal = 625 XP (3 logs -> lv15 = 1,860 XP), oak = 937.5 XP (1,064 logs -> lv99 = 998,458 XP).
export const WC_NORMAL_XP_25X = 625;
export const WC_OAK_XP_25X = 937.5;

// Draynor Jail West multiway hub (multiway.csv 0_48_50): 3 twin Oaks on x=3117 corridor beside Jail guard nw(3121,3249).
export const DRAYNOR_JAIL_SPOT = { x: 3115, z: 3244 } as const;
export const KHAZARD_WILLOW_SPOT = { x: 2606, z: 3058 } as const;

export const BARB_NORMAL_CENTERS: readonly [number, number][] = [
    [3121, 3433],
    [3121, 3438],
    [3128, 3429],
    [3132, 3437],
];
export const BARB_OAK_CENTERS: readonly [number, number][] = [
    [3126, 3437],
    [3131, 3432],
    [3120, 3428],
];

export function planWoodcuttingTotals(goalXp = xpForLevel(99)): {
    normalLogs: number;
    oakLogs: number;
    totalXp: number;
} {
    const lv15 = xpForLevel(15);
    const normalLogs = Math.ceil(lv15 / WC_NORMAL_XP_25X);
    const afterNormal = normalLogs * WC_NORMAL_XP_25X;
    const oakLogs = Math.ceil(Math.max(0, goalXp - afterNormal) / WC_OAK_XP_25X);
    return {
        normalLogs,
        oakLogs,
        totalXp: afterNormal + oakLogs * WC_OAK_XP_25X,
    };
}

const WIND_STRIKE = componentId('magic:wind_strike');
const AUTO_RETALIATE_ON_COMP = 150;

type NearbyLoc = NonNullable<NonNullable<ReturnType<Session['sdk']['getState']>>['nearbyLocs']>[number];

function treeSizeForLoc(locName: string): number {
    return /^oak$/i.test(locName) ? 3 : 2;
}

function isBesideTree(px: number, pz: number, tx: number, tz: number, size: number): boolean {
    return (
        ((px === tx - 1 || px === tx + size) && pz >= tz && pz <= tz + size - 1)
        || ((pz === tz - 1 || pz === tz + size) && px >= tx && px <= tx + size - 1)
    );
}

function treeFootprintDist(px: number, pz: number, tx: number, tz: number, size: number): number {
    const dx = px < tx ? tx - px : px > tx + size - 1 ? px - (tx + size - 1) : 0;
    const dz = pz < tz ? tz - pz : pz > tz + size - 1 ? pz - (tz + size - 1) : 0;
    return Math.max(dx, dz);
}

function findBestTree(
    s: Session,
    wantOak: boolean,
    activeTree: { x: number; z: number } | null,
    inKhazard = false,
): NearbyLoc | undefined {
    const st = s.sdk.getState();
    const px = st?.player?.worldX ?? (inKhazard ? KHAZARD_WILLOW_SPOT.x : DRAYNOR_JAIL_SPOT.x);
    const pz = st?.player?.worldZ ?? (inKhazard ? KHAZARD_WILLOW_SPOT.z : DRAYNOR_JAIL_SPOT.z);
    const locs = st?.nearbyLocs ?? [];
    const nameRe = inKhazard ? /^willow$/i : (wantOak ? /^oak$/i : /^tree$/i);
    const cands = locs
        .filter(l => {
            if (!nameRe.test(l.name)) return false;
            if (!l.optionsWithIndex?.some(o => /chop/i.test(o.text))) return false;
            if (inKhazard) {
                return (
                    (l.x === 2606 && l.z === 3059)
                    || (l.x === 2607 && l.z === 3057)
                    || (l.x === 2604 && l.z === 3054)
                    || (l.x === 2612 && l.z === 3064)
                    || (l.x === 2615 && l.z === 3067)
                ) && l.reachable !== false;
            }
            if (!wantOak) {
                return l.x >= 3194 && l.x <= 3206 && l.z >= 3236 && l.z <= 3250 && l.reachable !== false;
            }
            // Two adjacent Oaks west of Lumbridge (3203,3240 & 3203,3246) for fast 15->30 before teleporting to Khazard.
            return (
                (l.x === 3203 && l.z === 3240)
                || (l.x === 3203 && l.z === 3246)
                || (l.x === 3192 && l.z === 3213)
            ) && l.reachable !== false;
        });
    if (activeTree) {
        const cur = cands.find(l => l.x === activeTree.x && l.z === activeTree.z);
        if (cur && isBesideTree(px, pz, cur.x, cur.z, treeSizeForLoc(cur.name))) return cur;
    }
    const oakTier = (l: NearbyLoc): number => {
        if (inKhazard) {
            if ((l.x === 2606 && l.z === 3059) || (l.x === 2607 && l.z === 3057)) return 0;
            if (l.x === 2604 && l.z === 3054) return 1;
            return 2;
        }
        if ((l.x === 3203 && l.z === 3240) || (l.x === 3203 && l.z === 3246)) return 0;
        return 1;
    };
    return cands.sort((a, b) => {
        const sizeA = treeSizeForLoc(a.name);
        const sizeB = treeSizeForLoc(b.name);
        const adjDiff = (isBesideTree(px, pz, a.x, a.z, sizeA) ? 0 : 1) - (isBesideTree(px, pz, b.x, b.z, sizeB) ? 0 : 1);
        if (adjDiff !== 0) return adjDiff;
        if (wantOak || inKhazard) {
            const tierDiff = oakTier(a) - oakTier(b);
            if (tierDiff !== 0) return tierDiff;
        }
        const distDiff = treeFootprintDist(px, pz, a.x, a.z, sizeA) - treeFootprintDist(px, pz, b.x, b.z, sizeB);
        if (distDiff !== 0) return distDiff;
        return a.distance - b.distance;
    })[0];
}

function findReachableTreeStandTile(
    s: Session,
    tree: NearbyLoc,
    size: number,
    inKhazard = false,
): { x: number; z: number } | undefined {
    const p = s.sdk.getState()?.player;
    const px = p?.worldX ?? (inKhazard ? KHAZARD_WILLOW_SPOT.x : 3201);
    const pz = p?.worldZ ?? (inKhazard ? KHAZARD_WILLOW_SPOT.z : 3243);
    const perimeter: { x: number; z: number }[] = [];
    for (let i = 0; i < size; i++) {
        perimeter.push(
            { x: tree.x + i, z: tree.z - 1 },
            { x: tree.x + i, z: tree.z + size },
            { x: tree.x - 1, z: tree.z + i },
            { x: tree.x + size, z: tree.z + i },
        );
    }
    const filtered = inKhazard ? perimeter.filter(t => t.x === 2606 && t.z === 3058) : perimeter;
    const pool = filtered.length > 0 ? filtered : perimeter;
    const hx = inKhazard ? KHAZARD_WILLOW_SPOT.x : px;
    const hz = inKhazard ? KHAZARD_WILLOW_SPOT.z : pz;
    const reachable: { x: number; z: number; wp: number; cheb: number; hub: number }[] = [];
    for (const t of pool) {
        const path = s.sdk.findPath(t.x, t.z);
        if (!path.success || path.reachedDestination !== true) continue;
        const hub = (t.x === hx && t.z === hz)
            ? 0
            : 1 + Math.max(Math.abs(t.x - hx), Math.abs(t.z - hz));
        reachable.push({
            x: t.x,
            z: t.z,
            wp: path.waypoints.length,
            cheb: Math.max(Math.abs(t.x - px), Math.abs(t.z - pz)),
            hub,
        });
    }
    reachable.sort((a, b) => (a.hub - b.hub) || (a.cheb - b.cheb) || (a.wp - b.wp));
    return reachable[0] ? { x: reachable[0].x, z: reachable[0].z } : undefined;
}

function targetsPlayer(s: Session, targetIndex: number): boolean {
    if (targetIndex < 32768) return false;
    const otherPlayers = new Set((s.sdk.getState()?.nearbyPlayers ?? []).map(p => p.index));
    return !otherPlayers.has(targetIndex - 32768);
}

function countAttackingGoblins(s: Session, inKhazard = false): number {
    const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
    const nameRe = inKhazard ? /^dwarf$/i : /^(jail guard|goblin)$/i;
    let count = 0;
    for (const n of npcs) {
        if (!nameRe.test(n.name) || n.hp === 0) continue;
        if (targetsPlayer(s, n.targetIndex) || (n.inCombat && n.distance <= 2)) count++;
    }
    return count;
}

function findUntaggedGoblin(s: Session, taggedAt: ReadonlyMap<number, number>, now: number, inKhazard = false) {
    const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
    const nameRe = inKhazard ? /^dwarf$/i : /^(jail guard|goblin)$/i;
    const candidates = npcs.filter(n => {
        if (!nameRe.test(n.name) || n.hp === 0 || n.distance > 8) return false;
        if (inKhazard) {
            if (n.x < 2594 || n.x > 2616 || n.z < 3048 || n.z > 3068) return false;
        } else {
            if (n.x < 3112 || n.x > 3123 || n.z < 3238 || n.z > 3251) return false;
        }
        if ((n as { reachable?: boolean }).reachable === false) return false;
        if ((taggedAt.get(n.index) ?? -999) >= now - 40) return false;
        if (targetsPlayer(s, n.targetIndex)) return false;
        return n.targetIndex < 0;
    });
    if (inKhazard) {
        candidates.sort((a, b) => a.distance - b.distance);
    } else {
        candidates.sort((a, b) => (b.combatLevel - a.combatLevel) || (a.distance - b.distance));
    }
    return candidates[0];
}

async function equipWcGear(s: Session, ids: readonly number[]): Promise<void> {
    const pending = ids
        .map(id => s.sdk.getInventory().find(i => i.id === id))
        .filter((it): it is NonNullable<typeof it> => !!it);
    for (let i = 0; i < pending.length; i += 4) {
        const batch = pending.slice(i, i + 4).map(item => {
            const op = item.optionsWithIndex?.find(o => /^(wield|wear|equip)$/i.test(o.text))?.opIndex ?? 2;
            return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
        });
        await Promise.all(batch);
        await waitTicks(s, 1);
    }
    const st = s.sdk.getState();
    const acts: Promise<unknown>[] = [];
    const curStyle = typeof st?.combatStyle === 'object' && st.combatStyle !== null ? st.combatStyle.currentStyle : 0;
    if (curStyle !== 1) {
        acts.push(s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' }));
    }
    if (st?.autoRetaliateEnabled === false) {
        acts.push(s.direct({ type: 'clickComponent', componentId: AUTO_RETALIATE_ON_COMP, reason: 'SDK' }));
    }
    if (acts.length > 0) await Promise.all(acts);
}

async function clearInteraction(s: Session): Promise<void> {
    const axeSlot = slotOfId(s, OBJ_RUNE_AXE);
    const airSlot = slotOfId(s, OBJ_AIR_RUNE);
    if (axeSlot !== undefined && airSlot !== undefined) {
        // Neither rune_axe nor airrune has an [opheldu] script; OpHeldUHandler calls clearPendingAction() cleanly.
        await s.direct({ type: 'useItemOnItem', sourceSlot: axeSlot, targetSlot: airSlot, reason: 'SDK' });
        return;
    }
    const p = s.sdk.getState()?.player;
    if (p) {
        await s.direct({ type: 'walkTo', x: p.worldX, z: p.worldZ, running: true, reason: 'SDK' });
    }
}

function isProtectMeleeOn(st: ReturnType<Session['sdk']['getState']>): boolean {
    return Boolean((st as { prayers?: { activePrayers?: boolean[] } } | undefined)?.prayers?.activePrayers?.[PROTECT_FROM_MELEE_PRAYER]);
}

function findPrayerPotionSlot(s: Session): number | undefined {
    const inv = s.sdk.getInventory();
    for (const id of PRAYER_POTION_IDS) {
        const hit = inv.find(i => i.id === id);
        if (hit) return hit.slot;
    }
    return undefined;
}

function tryDrinkPrayerPotion(s: Session, minPts = 15): Promise<unknown> | null {
    const pts = s.sdk.getSkill('Prayer')?.level ?? 0;
    if (pts > minPts) return null;
    const slot = findPrayerPotionSlot(s);
    if (slot === undefined) return null;
    const item = s.sdk.getInventory().find(i => i.slot === slot);
    const op = item?.optionsWithIndex?.find(o => /^drink$/i.test(o.text))?.opIndex ?? 1;
    return s.direct({ type: 'useInventoryItem', slot, optionIndex: op, reason: 'SDK' });
}

async function buryPrayerBones(s: Session, stop: () => boolean, targetLevel = 43): Promise<void> {
    for (let i = 0; i < 24 && !stop(); i++) {
        if ((s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= targetLevel) break;
        const slot = slotOfId(s, OBJ_DRAGON_BONES);
        if (slot === undefined) break;
        const item = s.sdk.getInventory().find(it => it.slot === slot);
        const op = item?.optionsWithIndex?.find(o => /^bury$/i.test(o.text))?.opIndex ?? 1;
        const beforeXp = s.sdk.getSkill('Prayer')?.experience ?? 0;
        await s.direct({ type: 'useInventoryItem', slot, optionIndex: op, reason: 'SDK' });
        for (let t = 0; t < 3 && !stop(); t++) {
            await waitTicks(s, 1);
            if ((s.sdk.getSkill('Prayer')?.experience ?? 0) > beforeXp) break;
        }
    }
    const lvl = s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    if (lvl < targetLevel) {
        throw new Error(`buryPrayerBones: reached Prayer ${lvl} < ${targetLevel}`);
    }
}

function droppableWcSlots(s: Session): number[] {
    let keptNormalLog = false;
    const slots: number[] = [];
    for (const i of s.sdk.getInventory()) {
        if (i.id === OBJ_OAK_LOGS || i.id === OBJ_WILLOW_LOGS) {
            slots.push(i.slot);
        } else if (i.id === OBJ_LOGS) {
            if (!keptNormalLog) keptNormalLog = true;
            else slots.push(i.slot);
        }
    }
    return slots;
}

export function selectInlineOakDropSlot(s: Session): number | undefined {
    return droppableWcSlots(s)[0];
}

async function dropExcessOaks(s: Session, maxKeep = 22): Promise<boolean> {
    const inv = s.sdk.getInventory();
    if (inv.length < maxKeep) return false;
    const dropSlots = droppableWcSlots(s);
    if (dropSlots.length === 0) return false;
    await dropSlotsBurst(a => s.direct(a), dropSlots, { perTick: 5 });
    return true;
}

// OAK_BEAT=1: the oaks of the low Wilderness with a helper that throws knives.
if (import.meta.main) for (const a of process.argv.slice(3)) if (/^[A-Z_]+=/.test(a)) process.env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
if (import.meta.main && process.env.OAK_BEAT === '1') {
    const account = process.argv[2];
    if (!account) throw Error('usage: bun scripts/woodcutting-specialist.ts <account> [helperAccount] OAK_BEAT=1');
    await runOakRoute(account, process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`, Number(process.env.CAP ?? 3200));
} else if (import.meta.main) {
    const account = process.argv[2];
    const helperName = process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`;
    const cap = Number(process.env.CAP ?? 3600);
    const traceMode = process.env.WC_TRACE === '1';
    if (!account) throw Error('usage: bun scripts/woodcutting-specialist.ts <account> [helperAccount]');

    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let ok = false;
    let detail = '';
    let helperSettled = false;

    const arm = startHelperTradeArm(helper, main.name, isStopped);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        // Drop all non-essential starter items (keeping Shortbow) in <= 4 ticks so 24 supplies fit cleanly.
        for (let b = 0; b < 4 && !isStopped(); b++) {
            const junk = main.sdk.getInventory().filter(i => !WC_KEEP_IDS.has(i.id)).slice(0, 5);
            if (junk.length === 0) break;
            await Promise.all(junk.map(it => main.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' })));
            await waitTicks(main, 1);
        }
        const tradeTicks = await receiveTradeFast(
            main,
            helper,
            WOODCUTTING_SPECIALIST_SUPPLIES,
            isStopped,
            arm,
        );
        const helperDone = settleHelper(helper).then(() => { helperSettled = true; }).catch(() => {});

        await buryPrayerBones(main, isStopped, 43);
        await equipWcGear(main, [
            OBJ_MONK_ROBE_TOP,
            OBJ_MONK_ROBE_BOTTOM,
            OBJ_SHORTBOW,
            OBJ_HOLY_SYMBOL,
        ]);
        await walkWaypointsSafe(main, [[3201, 3243, 2]], isStopped);
        const arriveTick = main.tick() - t0;

        let rolls = 0;
        let flinchRolls = 0;
        let knifeRolls = 0;
        let missNoTree = 0;
        let missMove = 0;
        let missDelayWait = 0;
        let missEtaWait = 0;
        let missKeepClear = 0;
        let hitNoClear = 0;
        let hitDelayBlock = 0;
        let lastHitTick = -99;
        let lastTagTick = -99;
        let lastFlickTick = -99;
        let tagCount = 0;
        let actionDelayApprox = 0;
        let lastRollServerTick = -99;
        let clearSentForTick = -99;
        let activeTree: { x: number; z: number } | null = null;
        let inKhazard = false;
        let khazardArriveTick = -1;
        const taggedAt = new Map<number, number>();
        const seenHitKeys = new Set<string>();
        const recentHitTicks: number[] = [];
        const npcLastHit = new Map<number, { tick: number; period: number }>();
        let hitEventsTotal = 0;
        const prayerFlickActs = (
            stNow: ReturnType<Session['sdk']['getState']>,
            nowTick: number,
            minGap = 2,
        ): Promise<unknown>[] => {
            if (!inKhazard || (main.sdk.getSkill('Prayer')?.level ?? 0) < 1 || (main.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43) {
                return [];
            }
            if (!isProtectMeleeOn(stNow)) {
                lastFlickTick = nowTick;
                return [main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' })];
            }
            if (nowTick - lastFlickTick >= minGap) {
                lastFlickTick = nowTick;
                return [
                    main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                    main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                ];
            }
            return [];
        };

        const drainHitEvents = (st: ReturnType<Session['sdk']['getState']>): number => {
            let maxHitTick = -1;
            const events = (st as {
                combatEvents?: Array<{ observationId?: number; tick?: number; type?: string; sourceType?: string; targetType?: string; sourceIndex?: number; damage?: number }>;
            } | undefined)?.combatEvents ?? [];
            const npcs = st?.nearbyNpcs ?? [];
            for (const e of events) {
                if (e.type !== 'damage_taken' || e.sourceType !== 'npc') continue;
                if (e.targetType && e.targetType !== 'player') continue;
                const k = `${e.observationId ?? ''}:${e.tick ?? ''}:${e.sourceIndex ?? ''}:${e.damage ?? ''}`;
                if (seenHitKeys.has(k)) continue;
                seenHitKeys.add(k);
                hitEventsTotal++;
                if (typeof e.tick === 'number') {
                    if (!recentHitTicks.includes(e.tick)) {
                        recentHitTicks.push(e.tick);
                    }
                    if (typeof e.sourceIndex === 'number') {
                        const prev = npcLastHit.get(e.sourceIndex);
                        const npc = npcs.find(n => n.index === e.sourceIndex);
                        const defaultPeriod = npc && !/^dwarf$/i.test(npc.name) && npc.combatLevel < 20 ? 6 : 5;
                        let period = prev?.period ?? defaultPeriod;
                        if (prev) {
                            const diff = e.tick - prev.tick;
                            if (diff >= defaultPeriod && diff <= 6) period = diff;
                        }
                        if (!prev || e.tick > prev.tick) {
                            npcLastHit.set(e.sourceIndex, { tick: e.tick, period });
                        }
                    }
                    if (e.tick > maxHitTick) maxHitTick = e.tick;
                }
            }
            return maxHitTick;
        };
        drainHitEvents(main.sdk.getState());

        while (!isStopped()) {
            const wcLvl = main.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
            const wcXp = main.sdk.getSkillXp('Woodcutting') ?? 0;
            if (wcLvl >= 99 || wcXp >= xpForLevel(99)) {
                ok = true;
                break;
            }

            if (main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen) {
                await main.direct({ type: 'closeModal', reason: 'SDK' });
            }

            // Transition at WC >= KHAZARD_WILLOW_MIN_LVL (30): Ring of duelling Castle Wars -> Khazard Shipyard 0-move Willows.
            if (!inKhazard && wcLvl >= KHAZARD_WILLOW_MIN_LVL && slotOfId(main, OBJ_LOGS) !== undefined) {
                await rubTeleport(
                    main,
                    RING_OF_DUELING_IDS,
                    /castle wars/i,
                    p => p.level === 0 && p.worldX >= 2430 && p.worldX <= 2455 && p.worldZ >= 3075 && p.worldZ <= 3105,
                    isStopped,
                );
                let guardYielded = false;
                let potDrunk = false;
                const offPrayWatch = main.onTick(() => {
                    const stWalk = main.sdk.getState();
                    const p = stWalk?.player;
                    if (!p || p.worldX < 2565) return;
                    if (!potDrunk && (main.sdk.getSkill('Prayer')?.level ?? 0) <= 20) {
                        potDrunk = true;
                        const potAct = tryDrinkPrayerPotion(main, 99);
                        if (potAct) void potAct;
                    }
                    if (!guardYielded && (main.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43) {
                        guardYielded = true;
                        const wasOn = isProtectMeleeOn(stWalk);
                        void Promise.all([
                            main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                            main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                            ...(!wasOn ? [main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' })] : []),
                        ]);
                    }
                });
                try {
                    await walkWaypointsSafe(main, [[2606, 3058, 1]], isStopped);
                } finally {
                    offPrayWatch();
                }
                if (!isProtectMeleeOn(main.sdk.getState()) && (main.sdk.getSkill('Prayer')?.level ?? 0) >= 1) {
                    const wasOn = isProtectMeleeOn(main.sdk.getState());
                    await Promise.all([
                        ...(!guardYielded ? [
                            main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                            main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' }),
                        ] : []),
                        ...(!wasOn ? [main.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' })] : []),
                    ]);
                    await waitTicks(main, 1);
                }
                lastFlickTick = main.tick();
                npcLastHit.clear();
                recentHitTicks.length = 0;
                taggedAt.clear();
                clearSentForTick = -99;
                actionDelayApprox = 0;
                activeTree = null;
                inKhazard = true;
                khazardArriveTick = main.tick() - t0;
                drainHitEvents(main.sdk.getState());
                continue;
            }

            const now = main.tick();
            const st = main.sdk.getState();
            const hitTick = drainHitEvents(st);
            if (hitTick >= 0) lastHitTick = Math.max(lastHitTick, hitTick);
            if (traceMode && (now - t0) % 20 === 0 && now - t0 <= 260) {
                const guardsLog = (st?.nearbyNpcs ?? [])
                    .filter(n => /^jail guard$/i.test(n.name))
                    .map(n => `${n.index}@${n.x},${n.z}(d${n.distance},tgt${n.targetIndex},ic${n.inCombat ? 1 : 0})`)
                    .join(' ');
                console.log(`WC_TRACE state t=${now - t0} pos=${st?.player?.worldX},${st?.player?.worldZ} lvl=${main.sdk.getSkill('Woodcutting')?.baseLevel} rolls=${rolls}(f${flinchRolls}/k${knifeRolls}) hits=${hitEventsTotal} gobs=${countAttackingGoblins(main, inKhazard)} guards=[${guardsLog}]`);
            }

            const wantOak = wcLvl >= 15 && !inKhazard;
            const prayPts = main.sdk.getSkill('Prayer')?.level ?? 0;
            const outOfPrayer = !inKhazard || (prayPts === 0 && findPrayerPotionSlot(main) === undefined);
            if (inKhazard && !outOfPrayer && !isProtectMeleeOn(st) && prayPts === 0 && (main.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43) {
                const potAct = tryDrinkPrayerPotion(main, 99);
                if (potAct) {
                    await potAct;
                    clearSentForTick = -99;
                    await waitTicks(main, 1);
                    continue;
                }
            }

            // playerhit_n_retaliate sets %action_delay = map_clock + 1 when busy2 = false and %action_delay < map_clock.
            const validFlinchHit = inKhazard && !outOfPrayer && hitTick === now && clearSentForTick === now && now >= actionDelayApprox;
            if (inKhazard && !outOfPrayer && hitTick === now && !validFlinchHit) {
                if (now < actionDelayApprox) hitDelayBlock++;
                else if (clearSentForTick !== now) hitNoClear++;
            }
            const gobs = inKhazard && !outOfPrayer ? countAttackingGoblins(main, true) : 0;
            const needNormalLog = slotOfId(main, OBJ_LOGS) === undefined;
            const tree: NearbyLoc | undefined = (needNormalLog ? findBestTree(main, false, null, false) : undefined)
                ?? findBestTree(main, wantOak, activeTree, inKhazard)
                ?? (wantOak && !inKhazard ? findBestTree(main, false, activeTree, false) : undefined);
            activeTree = tree ? { x: tree.x, z: tree.z } : null;

            if (!tree) {
                missNoTree++;
                const acts: Promise<unknown>[] = [];
                const potAct = outOfPrayer ? null : tryDrinkPrayerPotion(main, 15);
                if (potAct) acts.push(potAct);
                if (now >= actionDelayApprox) {
                    acts.push(clearInteraction(main));
                    clearSentForTick = now + 1;
                }
                if (acts.length > 0) await Promise.all(acts);
                await waitTicks(main, 1);
                continue;
            }
            const chopOp = tree.optionsWithIndex.find(o => /chop/i.test(o.text))?.opIndex ?? 1;
            const treeSize = treeSizeForLoc(tree.name);
            const meNow = st?.player;
            const besideTree = !!meNow && isBesideTree(meNow.worldX, meNow.worldZ, tree.x, tree.z, treeSize);

            if (!besideTree) {
                missMove++;
                const standTile = findReachableTreeStandTile(main, tree, treeSize, inKhazard);
                const destX = standTile?.x ?? tree.x;
                const destZ = standTile?.z ?? tree.z;
                const moveDist = meNow ? Math.max(Math.abs(destX - meNow.worldX), Math.abs(destZ - meNow.worldZ)) : 99;
                const acts: Promise<unknown>[] = [
                    main.direct({ type: 'walkTo', x: destX, z: destZ, running: true, reason: 'SDK' }),
                ];
                const potAct = outOfPrayer ? null : tryDrinkPrayerPotion(main, 15);
                if (potAct) acts.push(potAct);
                await Promise.all(acts);
                // MoveClick clears busy2 when arriving in 1 running tick (dist <= 2), preserving an immediate flinch.
                clearSentForTick = !potAct && moveDist <= 2 && now >= actionDelayApprox ? now + 1 : -99;
                await waitTicks(main, 1);
                continue;
            }

            if (validFlinchHit && !needNormalLog) {
                // playerhit_n_retaliate set %action_delay = now + 1; interactLoc runs in processClientsIn of now + 1 and rolls immediately!
                const acts: Promise<unknown>[] = [...prayerFlickActs(st, now, 2)];
                const potAct = outOfPrayer ? null : tryDrinkPrayerPotion(main, 15);
                if (potAct) acts.push(potAct);
                if (!potAct && main.sdk.getInventory().length >= 26) {
                    const dropSlot = droppableWcSlots(main)[0];
                    if (dropSlot !== undefined) acts.push(main.direct({ type: 'dropItem', slot: dropSlot, reason: 'SDK' }));
                }
                acts.push(main.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp, reason: 'SDK' }));
                await Promise.all(acts);
                flinchRolls++;
                rolls++;
                lastRollServerTick = now + 1;
                actionDelayApprox = now + 1;
                clearSentForTick = -99;
                if (traceMode && rolls <= 35) {
                    console.log(`WC_TRACE flinch roll=${rolls} t=${now + 1 - t0} xp=${wcXp} gobs=${gobs} pray=${prayPts}`);
                }
                await waitTicks(main, 1);
                continue;
            }

            if (now < actionDelayApprox) {
                missDelayWait++;
                // Pending 3-tick knife roll: never send togglePrayer/dropItem/drink (if_close / clearPendingAction cancels active knife3).
                await waitTicks(main, 1);
                continue;
            }

            // Predict earliest next hit ETA across active attacking NPCs so 3t knife never clobbers a 2t flinch window.
            while (recentHitTicks.length > 0 && recentHitTicks[0]! <= now - 11) recentHitTicks.shift();
            const nearbyNpcs = st?.nearbyNpcs ?? [];
            let nextHitEta = Infinity;
            let activeHitters = 0;
            for (const [npcIdx, info] of npcLastHit) {
                if (now - info.tick > 10) {
                    npcLastHit.delete(npcIdx);
                    continue;
                }
                const npc = nearbyNpcs.find(n => n.index === npcIdx);
                if (!npc || npc.hp === 0 || npc.distance > 5 || !targetsPlayer(main, npc.targetIndex)) continue;
                activeHitters++;
                for (let k = 1; k <= 2; k++) {
                    const rawEta = info.tick + k * info.period - now;
                    // Hits that slip 1 tick (rawEta === 0) must still hold knife3 for now+1 instead of wrapping to k=2.
                    const eta = rawEta === 0 && npc.distance <= 2 ? 1 : rawEta;
                    if (eta >= 1 && eta < nextHitEta) {
                        nextHitEta = eta;
                        break;
                    }
                }
            }
            const activeHitIn1t = nextHitEta === 1;

            const canTag = !outOfPrayer
                && (wantOak || inKhazard)
                && !needNormalLog
                && !activeHitIn1t
                && tagCount < 24
                && activeHitters === 0
                && gobs < 1
                && nextHitEta === Infinity
                && now - lastTagTick >= 15
                && now >= actionDelayApprox
                && itemQty(main, OBJ_AIR_RUNE) > 1
                && itemQty(main, OBJ_MIND_RUNE) > 0;
            if (canTag) {
                const target = findUntaggedGoblin(main, taggedAt, now, inKhazard);
                if (target) {
                    lastTagTick = now;
                    tagCount++;
                    taggedAt.set(target.index, now);
                    actionDelayApprox = now + 3;
                    const acts: Promise<unknown>[] = [
                        ...prayerFlickActs(st, now, 2),
                        main.direct({ type: 'spellOnNpc', npcIndex: target.index, spellComponent: WIND_STRIKE, reason: 'SDK' }),
                    ];
                    const potAct = tryDrinkPrayerPotion(main, 15);
                    if (potAct) acts.push(potAct);
                    await Promise.all(acts);
                    clearSentForTick = -99;
                    await waitTicks(main, 1);
                    continue;
                }
            }

            // Clear busy2 when hit arrives on now+1; wait if hit arrives on now+2..now+3 (because knife3 rolls at now+3 and p_opnpc(2) cancels it).
            const keepFlinchWindow = !outOfPrayer && (wantOak || inKhazard) && !needNormalLog && activeHitIn1t;
            if (!keepFlinchWindow) {
                if (!outOfPrayer && (wantOak || inKhazard) && !needNormalLog && nextHitEta <= 3) {
                    missEtaWait++;
                    const acts: Promise<unknown>[] = [...prayerFlickActs(st, now, 2)];
                    if (main.sdk.getInventory().length >= 25) {
                        for (const slot of droppableWcSlots(main).slice(0, 3)) {
                            acts.push(main.direct({ type: 'dropItem', slot, reason: 'SDK' }));
                        }
                    }
                    if (acts.length > 0) await Promise.all(acts);
                    await waitTicks(main, 1);
                    continue;
                }
                const knifeSlot = slotOfId(main, OBJ_KNIFE);
                const logSlot = slotOfId(main, OBJ_LOGS);
                if (knifeSlot !== undefined && logSlot !== undefined && !needNormalLog) {
                    // Flick prayers BEFORE useItemOnItem so if_close never closes skill_multi3; total <= 5 inputs.
                    let inlineDropSlot: number | undefined;
                    if (main.sdk.getInventory().length >= 28) {
                        inlineDropSlot = selectInlineOakDropSlot(main);
                        if (inlineDropSlot === undefined) {
                            const dropped = await dropExcessOaks(main, 24);
                            if (dropped) {
                                await waitTicks(main, 1);
                                continue;
                            }
                        }
                    }
                    await Promise.all([
                        ...(inlineDropSlot !== undefined ? [main.direct({ type: 'dropItem', slot: inlineDropSlot, reason: 'SDK' })] : []),
                        main.direct({ type: 'useItemOnItem', sourceSlot: knifeSlot, targetSlot: logSlot, reason: 'SDK' }),
                        main.direct({ type: 'clickComponent', componentId: SKILL_MULTI3_MAKE1_A, reason: 'SDK' }),
                        main.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp, reason: 'SDK' }),
                    ]);
                    knifeRolls++;
                    rolls++;
                    lastRollServerTick = now + 3;
                    actionDelayApprox = now + 3;
                    clearSentForTick = -99;
                    if (traceMode && rolls <= 35) {
                        console.log(`WC_TRACE knife3 roll=${rolls} t=${now + 3 - t0} xp=${wcXp} gobs=${gobs} pray=${prayPts}`);
                    }
                    await waitTicks(main, 1);
                    continue;
                }
                // Plain chop (1-log normal tree replenishment or missing knife) without cancelling pending woodcut action.
                if (main.sdk.getInventory().length >= 27) {
                    const dropSlot = droppableWcSlots(main)[0];
                    if (dropSlot !== undefined) await main.direct({ type: 'dropItem', slot: dropSlot, reason: 'SDK' });
                }
                await main.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp, reason: 'SDK' });
                rolls++;
                lastRollServerTick = now + 3;
                actionDelayApprox = now + 3;
                clearSentForTick = -99;
                await waitTicks(main, 1);
                continue;
            }

            missKeepClear++;
            const oakDropSlot = main.sdk.getInventory().length >= 10 ? droppableWcSlots(main)[0] : undefined;
            const potAct = tryDrinkPrayerPotion(main, 15);
            if (oakDropSlot !== undefined) {
                // OpHeldHandler calls clearPendingAction(), clearing busy2 while dropping a log in 1 input.
                await Promise.all([
                    ...prayerFlickActs(st, now, 2),
                    ...(potAct ? [potAct] : []),
                    main.direct({ type: 'dropItem', slot: oakDropSlot, reason: 'SDK' }),
                ]);
            } else {
                await Promise.all([
                    ...prayerFlickActs(st, now, 2),
                    ...(potAct ? [potAct] : []),
                    clearInteraction(main),
                ]);
            }
            clearSentForTick = now + 1;
            await waitTicks(main, 1);
        }

        if ((main.sdk.getSkill('Woodcutting')?.baseLevel ?? 1) >= 99) ok = true;
        if (main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen) {
            await main.direct({ type: 'closeModal', reason: 'SDK' });
        }
        // Step out of aggressive Guard / tagged Dwarf range and clear combat_preventlogout before finish() logs out.
        const endPos = main.sdk.getState()?.player;
        if (endPos && endPos.worldX >= 3112 && endPos.worldX <= 3130 && endPos.worldZ >= 3236 && endPos.worldZ <= 3258) {
            const safePot = tryDrinkPrayerPotion(main, 15);
            if (safePot) await safePot;
            await main.bot.walkTo(3105, 3250, 2);
            await waitTicks(main, 16);
        } else if (endPos && inKhazard) {
            const safePot = tryDrinkPrayerPotion(main, 15);
            if (safePot) await safePot;
            await main.bot.walkTo(2592, 3058, 2);
            const waitLogout = Math.max(1, 10 - (main.tick() - lastHitTick));
            await waitTicks(main, waitLogout);
        }
        if (!helperSettled) await Promise.race([helperDone, waitTicks(main, 4)]);
        const totalTicks = main.tick() - t0;
        const finalLvl = main.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
        const finalXp = main.sdk.getSkillXp('Woodcutting') ?? 0;
        ok = ok && finalLvl >= 99;
        detail = `level=${finalLvl} xp=${finalXp} ticks=${totalTicks} tut=${tutTicks} trade=${tradeTicks} arrive=${arriveTick} khazard=${khazardArriveTick} rolls=${rolls} flinch=${flinchRolls} knife=${knifeRolls} hits=${hitEventsTotal} tags=${tagCount} hp=${main.sdk.getState()?.player?.hp ?? '?'} miss=[tree:${missNoTree},move:${missMove},delay:${missDelayWait},eta:${missEtaWait},clear:${missKeepClear},hNoClr:${hitNoClear},hDly:${hitDelayBlock}]`;
    } catch (error) {
        detail = String(error);
    } finally {
        arm.close();
    }

    await finish(helper ? [main, helper] : [main], ok, detail);
}
