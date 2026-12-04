// Shared live-safety helpers for the strict Ironman stages: combat escape, confirmed logout, HP floor, process hooks
// and the shared supply and travel steps.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import { confirmedLogout, leaveCombat } from '../../packages/core/src/combat-end';
import { getWorld, settle } from '../../packages/core/src/bot';
import { hpFloorOf, startHpFloor, type HpFloor, type HpFloorConfig, type HpFloorSession } from '../../packages/core/src/hp-floor';
import { componentId } from '../../packages/core/src/logout';
import { protectByStyle } from '../../packages/core/src/prayer-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { levelForXp, xpForLevel } from '../../packages/core/src/xp-curve';
import { npcAttackStyles, type AttackStyle } from '../../packages/knowledge/src/npc-attack-styles';
import { TickInputBudget, findAttackOp, USER_EVENT_CAP } from '../../packages/workers/src/combat/tick-combat';
import { walkFar } from '../../packages/workers/src/quest/sweep-travel';
import { KNIFE, NORMAL_LOGS } from '../../packages/workers/src/gather/knife-reset';
import { catchSharks } from '../../packages/workers/src/gather/fishing';

export const PLAIN_FOOD_IDS: readonly number[] = [
    385,  // Shark
    373,  // Swordfish
    379,  // Lobster
    361,  // Tuna
    333,  // Trout
    329,  // Salmon
    1891, // Cake
    1893, // 2/3 cake
    1895, // Slice of cake
    1901, // Chocolate slice
    2309, // Bread
    315,  // Shrimps
    1963, // Banana
];

export const DUELING_IDS = [2566, 2564, 2562, 2560, 2558, 2556, 2554, 2552] as const;
export const GAMES_IDS = [3867, 3865, 3863, 3861, 3859, 3857, 3855, 3853] as const;
export const GLORY_IDS = [1706, 1708, 1710, 1712] as const;
export const GLORY_UNCHARGED = 1704;
export const PRAYER_POT_IDS = [143, 141, 139, 2434] as const;
export const ANTI_POT_IDS = [179, 177, 175, 2446] as const;
export const SUPERANTI_POT_IDS = [185, 183, 181, 2448] as const;
export const TRAVEL_COIN_FLOAT = 2000;

const STAFF_AIR_IDS: readonly number[] = [1381, 1397, 1405];
const STAFF_WATER_IDS: readonly number[] = [1383, 1395, 1403];
const STAFF_EARTH_IDS: readonly number[] = [1385, 1399, 1407, 3053, 3054];
const STAFF_FIRE_IDS: readonly number[] = [1387, 1393, 1401, 3053, 3054];

const ELEM_STAVES: Record<'air' | 'water' | 'earth' | 'fire', readonly number[]> = {
    air: STAFF_AIR_IDS,
    water: STAFF_WATER_IDS,
    earth: STAFF_EARTH_IDS,
    fire: STAFF_FIRE_IDS,
};

const RUNE_ID = {
    fire: 554,
    water: 555,
    air: 556,
    earth: 557,
    law: 563,
} as const;

type ElemRuneKey = keyof typeof ELEM_STAVES;

const TELEPORT_SPECS: Record<string, { magic: number; law: number; elems: readonly [ElemRuneKey, number][] }> = {
    'magic:varrock_teleport': { magic: 25, law: 1, elems: [['fire', 1], ['air', 3]] },
    'magic:lumbridge_teleport': { magic: 31, law: 1, elems: [['earth', 1], ['air', 3]] },
    'magic:falador_teleport': { magic: 37, law: 1, elems: [['water', 1], ['air', 3]] },
    'magic:camelot_teleport': { magic: 45, law: 1, elems: [['air', 5]] },
    'magic:ardougne_teleport': { magic: 51, law: 2, elems: [['water', 2]] },
    'magic:watchtower_teleport': { magic: 58, law: 2, elems: [['earth', 2]] },
    'magic:trollheim_teleport': { magic: 61, law: 2, elems: [['fire', 2]] },
};

const EMERGENCY_TELES: readonly {
    comp: string;
    magic: number;
    runes: readonly (readonly [keyof typeof RUNE_ID, number])[];
}[] = [
    { comp: 'magic:varrock_teleport', magic: 25, runes: [['law', 1], ['fire', 1], ['air', 3]] },
    { comp: 'magic:falador_teleport', magic: 37, runes: [['law', 1], ['water', 1], ['air', 3]] },
    { comp: 'magic:camelot_teleport', magic: 45, runes: [['law', 1], ['air', 5]] },
    { comp: 'magic:ardougne_teleport', magic: 51, runes: [['law', 2], ['water', 2]] },
    { comp: 'magic:lumbridge_teleport', magic: 31, runes: [['law', 1], ['earth', 1], ['air', 3]] },
    { comp: 'magic:watchtower_teleport', magic: 58, runes: [['law', 2], ['earth', 2]] },
    { comp: 'magic:trollheim_teleport', magic: 61, runes: [['law', 2], ['fire', 2]] },
];

export interface SafeEscapeOptions {
    food?: readonly number[];
    eatAt?: number;
    reserved?: Readonly<Record<number, number>>;
    leaveFn?: typeof leaveCombat;
}

const PROTECT_MAGIC = 12;
const PROTECT_MISSILES = 13;
const PROTECT_MELEE = 14;
const PROTECT_OVERHEADS = [PROTECT_MAGIC, PROTECT_MISSILES, PROTECT_MELEE] as const;
const PROTECT_TO_STYLE: Record<number, AttackStyle> = {
    [PROTECT_MAGIC]: 'magic',
    [PROTECT_MISSILES]: 'ranged',
    [PROTECT_MELEE]: 'melee',
};
const PROTECT_REQ_LEVEL: Record<number, number> = {
    [PROTECT_MAGIC]: 37,
    [PROTECT_MISSILES]: 40,
    [PROTECT_MELEE]: 43,
};

function isInDeepWildy(p: { worldX?: number; worldZ?: number } | null | undefined): boolean {
    if (!p || typeof p.worldX !== 'number' || typeof p.worldZ !== 'number') return false;
    if (p.worldX < 2944 || p.worldX >= 3392) return false;
    return (p.worldZ >= 3680 && p.worldZ < 6400) || (p.worldZ >= 10080 && p.worldZ < 12800);
}

function isOnEntrana(p: { worldX?: number; worldZ?: number; level?: number } | null | undefined): boolean {
    if (!p || typeof p.worldX !== 'number' || typeof p.worldZ !== 'number') return false;
    return (p.level ?? 0) === 0 && p.worldX >= 2795 && p.worldX <= 2878 && p.worldZ >= 3325 && p.worldZ <= 3395;
}

function skillBaseLevel(st: any, name: string): number {
    const sk = (st?.skills ?? []).find((k: any) => k?.name === name);
    return sk?.baseLevel ?? sk?.level ?? 1;
}

function itemCountInState(st: any, id: number): number {
    return (st?.inventory ?? [])
        .filter((i: any) => i?.id === id)
        .reduce((sum: number, i: any) => sum + (i.count ?? 1), 0);
}

function wornItemIds(st: any): Set<number> {
    return new Set((st?.equipment ?? []).map((e: any) => e?.id).filter((id: any) => typeof id === 'number'));
}

function staffCoversRune(staffId: number, rune: keyof typeof RUNE_ID): boolean {
    if (rune === 'law') return false;
    return ELEM_STAVES[rune].includes(staffId);
}

function isAnyElementalStaff(id: number): boolean {
    return STAFF_AIR_IDS.includes(id)
        || STAFF_WATER_IDS.includes(id)
        || STAFF_EARTH_IDS.includes(id)
        || STAFF_FIRE_IDS.includes(id);
}

function resolveEmergencyTeleCast(
    st: any,
    spec: (typeof EMERGENCY_TELES)[number],
): { canCast: boolean; staffToEquip?: any } {
    if (!st?.player || isInDeepWildy(st.player)) return { canCast: false };
    if (skillBaseLevel(st, 'Magic') < spec.magic) return { canCast: false };
    const worn = wornItemIds(st);
    const hasRunesWithWorn = spec.runes.every(([r, amt]) =>
        (r !== 'law' && ELEM_STAVES[r].some(id => worn.has(id))) || itemCountInState(st, RUNE_ID[r]) >= amt,
    );
    if (hasRunesWithWorn) return { canCast: true };
    if (isOnEntrana(st.player)) return { canCast: false };

    for (const item of st.inventory ?? []) {
        if (!item || typeof item.id !== 'number' || !isAnyElementalStaff(item.id)) continue;
        // Equipping an inventory staff replaces any currently worn weapon/staff.
        const okWithStaff = spec.runes.every(([r, amt]) =>
            staffCoversRune(item.id, r) || itemCountInState(st, RUNE_ID[r]) >= amt,
        );
        if (okWithStaff) return { canCast: true, staffToEquip: item };
    }
    return { canCast: false };
}

export function canCastEmergencyTele(st: any, spec: (typeof EMERGENCY_TELES)[number]): boolean {
    return resolveEmergencyTeleCast(st, spec).canCast;
}

function chooseEmergencyProtectionPrayer(st: any, selfSlot?: number): number | null {
    const activePrayers: readonly boolean[] = st?.prayers?.activePrayers ?? [];
    const activeOverhead = PROTECT_OVERHEADS.find(idx => !!activePrayers[idx]);

    const npcs: any[] = st?.nearbyNpcs ?? [];
    const directAttackers = npcs.filter((n: any) => {
        if (!n || n.hp === 0 || (n.distance ?? 99) > 15) return false;
        if (isNpcTargetingMe(st, n, selfSlot)) return true;
        if (n.combatTargetType === 'player') {
            if (typeof n.combatTargetIndex === 'number') {
                if (Number.isInteger(selfSlot)) return n.combatTargetIndex === selfSlot;
                return !(st?.nearbyPlayers ?? []).some((pl: any) => pl?.index === n.combatTargetIndex);
            }
            return true;
        }
        return st?.player?.combat?.targetType === 'npc' && st?.player?.combat?.targetIndex === n.index;
    });
    const attackers = directAttackers.length > 0
        ? directAttackers
        : npcs.filter((n: any) =>
            n && n.hp !== 0 && (n.distance ?? 99) <= 12 && n.inCombat
            && !(typeof n.targetIndex === 'number' && n.targetIndex >= 32768
                && typeof selfSlot === 'number' && Number.isInteger(selfSlot) && n.targetIndex !== 32768 + selfSlot)
            && !(n.targetType === 'player' && typeof selfSlot === 'number' && Number.isInteger(selfSlot) && n.targetIndex !== selfSlot),
        );

    const styleTable = npcAttackStyles();
    const attackerStyles = new Set<AttackStyle>();
    let anyUnknown = attackers.length === 0;
    for (const n of attackers) {
        if (typeof n.id !== 'number') {
            anyUnknown = true;
            continue;
        }
        const styles = styleTable.get(n.id);
        if (styles && styles.length > 0) {
            for (const sty of styles) attackerStyles.add(sty);
        } else {
            attackerStyles.add('melee');
        }
    }

    if (activeOverhead !== undefined) {
        const activeStyle = PROTECT_TO_STYLE[activeOverhead]!;
        if (anyUnknown || attackerStyles.has(activeStyle)) {
            return null;
        }
    }

    let desired = PROTECT_MELEE;
    if (attackerStyles.size === 1) {
        const only = [...attackerStyles][0]!;
        desired = only === 'magic' ? PROTECT_MAGIC : only === 'ranged' ? PROTECT_MISSILES : PROTECT_MELEE;
    } else if (attackerStyles.size > 1) {
        const nearest = [...attackers].sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        desired = nearest && typeof nearest.id === 'number'
            ? protectByStyle(styleTable)(nearest)
            : (attackerStyles.has('magic') ? PROTECT_MAGIC : attackerStyles.has('ranged') ? PROTECT_MISSILES : PROTECT_MELEE);
    }

    if (desired === activeOverhead) return null;
    const prayerSk = (st?.skills ?? []).find((k: any) => k?.name === 'Prayer');
    if (prayerSk && (prayerSk.baseLevel ?? prayerSk.level ?? 1) < PROTECT_REQ_LEVEL[desired]!) {
        return null;
    }
    return desired;
}

/**
 * Escapes active combat safely before session teardown or failure logout:
 * activates style-appropriate protection prayer if points remain (never
 * overwriting a matching or unknown active protection overhead), tries an
 * emergency teleport (equipping inventory staves when legal), and falls back to
 * `leaveCombat` (opening an adjacent closed door if trapped).
 */
export async function safeEscapeCombat(s: Session | null | undefined, opts: SafeEscapeOptions = {}): Promise<void> {
    if (!s || !s.sdk) return;
    let st: any;
    try {
        st = s.sdk.getState();
    } catch {
        return;
    }
    const p = st?.player;
    if (!st || !p || p.isDead) return;

    const now = typeof s.tick === 'function' ? s.tick() : 0;
    const lastDmg = p.combat?.lastDamageTick;
    const recentHit = typeof lastDmg === 'number' && now - lastDmg <= 18;
    // An NPC is a threat when it targets this player, or, in the Wilderness, when it can be attacked within 8 tiles
    // (aggressive NPCs there strike before a logout). Outside the Wilderness an attackable town NPC is not a threat:
    // live, a Falador guard nearby made a graceful logout cast an escape teleport to Camelot (2759,3476).
    const selfSlot = (s as any).client?.selfSlot;
    const inWildy = typeof p.worldX === 'number' && typeof p.worldZ === 'number' && p.worldX >= 2944 && p.worldX < 3392
        && ((p.worldZ >= 3520 && p.worldZ < 6400) || (p.worldZ >= 9920 && p.worldZ < 12800));
    const hostileNear = (st.nearbyNpcs ?? []).some(
        (n: any) =>
            n
            && n.hp !== 0
            && (n.distance ?? 99) <= 12
            && (isNpcTargetingMe(st, n, selfSlot)
                || (inWildy && (n.distance ?? 99) <= 8 && (n.optionsWithIndex ?? []).some((o: any) => /attack/i.test(o.text ?? '')))),
    );
    const inDanger = !!p.combat?.inCombat || recentHit || hostileNear;
    if (!inDanger) return;

    await s.direct({ type: 'closeModal', reason: 'SDK safeEscapeCombat clear ui' }).catch(() => {});

    try {
        const pts = st.prayers?.prayerPoints ?? 0;
        if (pts > 0) {
            const selfSlot = (s as any).client?.selfSlot;
            const desiredPrayer = chooseEmergencyProtectionPrayer(st, selfSlot);
            if (desiredPrayer !== null) {
                await s.direct({ type: 'togglePrayer', prayerIndex: desiredPrayer, reason: 'SDK safeEscapeCombat protect' }).catch(() => {});
            }
        }
    } catch {
        // Ignore prayer toggle errors during emergency escape
    }

    // Wildy > 20 blocks standard spellbook teleports: try Mage Arena exit portal/lever first if in deep Wildy
    const stWild = s.sdk.getState();
    const wp = stWild?.player;
    const inDeepWildy = isInDeepWildy(wp);
    if (inDeepWildy && stWild && wp) {
        try {
            const exitLoc = (stWild.nearbyLocs ?? []).find((l: any) =>
                l && (l.id === 2880 || /sparkling pool|lever/i.test(l.name ?? '')) && l.reachable !== false);
            if (exitLoc) {
                const op = (exitLoc.optionsWithIndex ?? []).find((o: any) => /step|pull|enter|exit|use/i.test(o.text ?? ''))?.opIndex ?? 1;
                await s.direct({ type: 'interactLoc', x: exitLoc.x, z: exitLoc.z, locId: exitLoc.id, optionIndex: op, reason: 'SDK safeEscapeCombat wildy exit' });
                const escaped = await waitUntil(
                    s,
                    () => {
                        const np = s.sdk.getState()?.player;
                        return !np || np.isDead || !isInDeepWildy(np) || Math.max(Math.abs(np.worldX - wp.worldX), Math.abs(np.worldZ - wp.worldZ)) > 20;
                    },
                    { timeoutTicks: 8 },
                );
                if (escaped) return;
            }
        } catch {
            // Fall through to spell/jewel/retreat
        }
    }

    // Attempt emergency spell teleport away from attackers (equipping inventory staff if needed)
    if (!inDeepWildy) {
        for (const tele of EMERGENCY_TELES) {
            const curSt = s.sdk.getState();
            const pos0 = curSt?.player;
            if (!curSt || !pos0 || pos0.isDead) return;
            const plan = resolveEmergencyTeleCast(curSt, tele);
            if (!plan.canCast) continue;
            try {
                if (plan.staffToEquip) {
                    const op = (plan.staffToEquip.optionsWithIndex ?? []).find((o: any) => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
                    await s.direct({
                        type: 'useInventoryItem',
                        slot: plan.staffToEquip.slot,
                        optionIndex: op,
                        reason: 'SDK safeEscapeCombat equip staff',
                    });
                    const equipped = await waitUntil(
                        s,
                        (stNow) => wornItemIds(stNow).has(plan.staffToEquip.id),
                        { timeoutTicks: 3 },
                    );
                    if (!equipped) continue;
                }
                await s.direct({ type: 'clickComponent', componentId: componentId(tele.comp), reason: 'SDK safeEscapeCombat tele' });
                const jumped = await waitUntil(
                    s,
                    () => {
                        const stNow = s.sdk.getState();
                        const np = stNow?.player;
                        if (!np || np.isDead) return true;
                        return np.level !== pos0.level || Math.max(Math.abs(np.worldX - pos0.worldX), Math.abs(np.worldZ - pos0.worldZ)) > 20;
                    },
                    { timeoutTicks: 6 },
                );
                if (jumped) return;
            } catch {
                // Try next castable teleport
            }
        }
    }

    // Fallback: rub Ring of dueling or Games necklace if present
    const stRing = s.sdk.getState();
    const posRing0 = stRing?.player;
    const escapeJewel = (stRing?.inventory ?? []).find((i: any) =>
        (DUELING_IDS as readonly number[]).includes(i?.id) || (GAMES_IDS as readonly number[]).includes(i?.id));
    if (escapeJewel && posRing0) {
        try {
            const rubOp = escapeJewel.optionsWithIndex?.find((o: any) => /rub/i.test(o.text))?.opIndex ?? 2;
            await s.direct({ type: 'useInventoryItem', slot: escapeJewel.slot, optionIndex: rubOp, reason: 'SDK safeEscapeCombat jewel' });
            await waitTicks(s, 1);
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opt = (d.options ?? []).find((o: any) => /castle wars|duel arena|burthorpe/i.test(o.text)) ?? d.options?.[0];
                if (opt) await s.sdk.sendClickDialog(opt.index).catch(() => {});
            }
            const jumped = await waitUntil(
                s,
                () => {
                    const np = s.sdk.getState()?.player;
                    return !np || np.isDead || Math.max(Math.abs(np.worldX - posRing0.worldX), Math.abs(np.worldZ - posRing0.worldZ)) > 20;
                },
                { timeoutTicks: 6 },
            );
            if (jumped) return;
        } catch {
            // Fall through to walk retreat
        }
    }

    const maxHp = skillBaseLevel(s.sdk.getState(), 'Hitpoints');
    const eatAt = opts.eatAt ?? Math.max(15, Math.ceil(maxHp * 0.45));
    const leaveFn = opts.leaveFn ?? leaveCombat;
    const runLeave = async () => {
        const foodPool = (opts.food ?? [...PLAIN_FOOD_IDS]).filter(id => !(opts.reserved && (opts.reserved[id] ?? 0) > 0));
        return await leaveFn(s, {
            food: foodPool.length > 0 ? foodPool : [...PLAIN_FOOD_IDS],
            eatAt,
            moves: 3,
            walkTicks: 120,
            quietTicks: 30,
        });
    };
    let leaveRes: Awaited<ReturnType<typeof leaveCombat>> | undefined;
    let leaveFailed = false;
    try {
        leaveRes = await runLeave();
    } catch {
        leaveFailed = true;
    }

    if (leaveFailed || (!leaveRes?.left && !leaveRes?.quiet)) {
        const doorSt = s.sdk.getState();
        const dp = doorSt?.player;
        if (dp && !dp.isDead) {
            const closedDoor = (doorSt?.nearbyLocs ?? [])
                .filter((l: any) => {
                    if (!l || l.reachable === false) return false;
                    const dist = typeof l.distance === 'number'
                        ? l.distance
                        : (typeof l.x === 'number' && typeof l.z === 'number'
                            ? Math.max(Math.abs(l.x - dp.worldX), Math.abs(l.z - dp.worldZ))
                            : 99);
                    if (dist > 3) return false;
                    const ops: any[] = l.optionsWithIndex ?? [];
                    const hasOpenOp = ops.some((o: any) => /^(open|walk-?through)$/i.test((o?.text ?? '').trim()));
                    if (!hasOpenOp) return false;
                    const isDoorName = /door|gate|barrier|portal|entrance|exit/i.test(l.name ?? '');
                    const isWalkThrough = ops.some((o: any) => /^walk-?through$/i.test((o?.text ?? '').trim()));
                    return isDoorName || isWalkThrough;
                })
                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
            if (closedDoor) {
                const openOp = (closedDoor.optionsWithIndex ?? []).find((o: any) => /^(open|walk-?through)$/i.test((o?.text ?? '').trim()))?.opIndex ?? 1;
                await s.direct({
                    type: 'interactLoc',
                    x: closedDoor.x,
                    z: closedDoor.z,
                    locId: closedDoor.id,
                    optionIndex: openOp,
                    reason: 'SDK safeEscapeCombat open door',
                }).catch(() => {});
                await waitTicks(s, 2).catch(() => {});
                await runLeave().catch(() => {});
            }
        }
    }
}

export interface SafeSettleDeps {
    escape?: typeof safeEscapeCombat;
    confirmLogout?: typeof confirmedLogout;
    settleFn?: typeof settle;
}

const settledSessions = new WeakSet<Session>();
const settlingSessions = new WeakMap<Session, Promise<boolean>>();

/**
 * Escapes combat on all active sessions first, then settles using multi-window
 * `confirmedLogout` so scripts never abandon an account logged in or in combat.
 * Idempotent across repeated and concurrent calls for the same session.
 */
export async function safeSettleSessions(
    sessions: Session[],
    ok: boolean,
    detail: string | ((ok: boolean) => string),
    opts: SafeEscapeOptions & SafeSettleDeps = {},
): Promise<boolean> {
    const unique = [...new Set(sessions)].filter(Boolean);
    const pending = unique.map(s => settlingSessions.get(s)).filter((p): p is Promise<boolean> => Boolean(p));
    if (pending.length > 0) {
        await Promise.all(pending).catch(() => {});
    }
    const active = unique.filter(s => !settledSessions.has(s));
    if (active.length === 0) return true;
    const escape = opts.escape ?? safeEscapeCombat;
    const confirmLogout = opts.confirmLogout ?? confirmedLogout;
    const settleFn = opts.settleFn ?? settle;

    const runPromise = (async () => {
        await Promise.all(active.map(s => escape(s, opts).catch(() => {})));
        const res = await settleFn(active, ok, detail, {
            logout: async (sess: Session) => {
                const outRes = await confirmLogout(sess, { tries: 4, windowMs: 15_000, quietTicks: 20 });
                return outRes.out;
            },
        });
        for (const s of active) settledSessions.add(s);
        return res;
    })();
    for (const s of active) settlingSessions.set(s, runPromise);
    try {
        return await runPromise;
    } finally {
        for (const s of active) {
            if (settlingSessions.get(s) === runPromise) settlingSessions.delete(s);
        }
    }
}

export async function safeEndQuest(
    q: { s: Session; dispose?: () => Promise<void>; end?: (ok: boolean, extra?: string) => Promise<void>; stats?: { died?: boolean } },
    ok: boolean,
    extra = '',
    extraSessions: Session[] = [],
    deps: SafeSettleDeps & { exit?: (code: number) => void } = {},
): Promise<void> {
    const passed = ok && !q.stats?.died;
    if (q.dispose) await q.dispose().catch(() => {});
    const settled = await safeSettleSessions(
        [q.s, ...extraSessions],
        passed,
        extra || (passed ? 'quest complete' : 'quest failed'),
        deps,
    );
    const exit = deps.exit ?? ((code: number) => process.exit(code));
    exit(passed && settled ? 0 : 1);
}

export async function safeFailQuest(
    q: { s: Session; dispose?: () => Promise<void>; fail?: (why: string) => Promise<never> },
    why: string,
    extraSessions: Session[] = [],
    deps: SafeSettleDeps & { exit?: (code: number) => void } = {},
): Promise<never> {
    if (q.dispose) await q.dispose().catch(() => {});
    await safeSettleSessions([q.s, ...extraSessions], false, why, deps).catch(err => {
        console.error('[live-safety] safeFailQuest settle error:', err);
    });
    console.error('[live-safety] Quest failed cleanly:', why);
    const exit = deps.exit ?? ((code: number) => process.exit(code));
    exit(1);
    throw new Error(why);
}

let processHooksInstalled = false;
let shutdownInFlight: Promise<void> | null = null;

const LIVE_RUN_DIR = resolve(import.meta.dir, '..', '..', '.practice', 'ironman-live-run');
/** live-runner.ts writes this file when its watcher finds an anomaly. The stage must settle and stop. */
export const GRACEFUL_ABORT_FLAG = join(LIVE_RUN_DIR, 'graceful-abort.flag');
/** run-module.ts holds this file while the stage plans low HP (q.planLowHp), so the watcher skips HP_EMERGENCY. */
export const PLANNED_LOW_HP_FLAG = join(LIVE_RUN_DIR, 'planned-low-hp.flag');

/**
 * Installs signal and unhandled-error hooks once per process so abnormal script exits
 * still escape combat and confirm logout cleanly. With `watchAbortFlag`, a standalone stage also settles and exits
 * when live-runner.ts writes GRACEFUL_ABORT_FLAG (run-module.ts reads the flag itself).
 */
export function installSafeProcessHooks(getSessions: () => Session[], opts: { watchAbortFlag?: boolean } = {}): void {
    if (processHooksInstalled) return;
    processHooksInstalled = true;

    const cleanupAndExit = (label: string, err?: unknown) => {
        if (err !== undefined) console.error(`[live-safety] ${label}:`, err);
        else console.error(`[live-safety] Caught ${label}; escaping combat & logging out cleanly`);
        if (!shutdownInFlight) {
            shutdownInFlight = (async () => {
                try {
                    const active = getSessions().filter(Boolean);
                    if (active.length > 0) {
                        await Promise.race([
                            safeSettleSessions(active, false, `process shutdown: ${label}`),
                            Bun.sleep(45_000),
                        ]);
                    }
                } catch (e) {
                    console.error('[live-safety] Shutdown cleanup error:', e);
                } finally {
                    process.exit(1);
                }
            })();
        }
    };

    process.on('SIGINT', () => cleanupAndExit('SIGINT'));
    process.on('SIGTERM', () => cleanupAndExit('SIGTERM'));
    process.on('uncaughtException', (err) => cleanupAndExit('uncaughtException', err));
    process.on('unhandledRejection', (err) => cleanupAndExit('unhandledRejection', err));
    if (opts.watchAbortFlag) {
        const timer = setInterval(() => {
            if (!existsSync(GRACEFUL_ABORT_FLAG)) return;
            clearInterval(timer);
            let reason = 'graceful abort flag present';
            try { reason = readFileSync(GRACEFUL_ABORT_FLAG, 'utf8').trim() || reason; } catch { /* the flag text is optional */ }
            cleanupAndExit(`LIVE_ANOMALY_ABORT: ${reason}`);
        }, 2_000);
        timer.unref();
    }
}

export interface ShopBuyTarget {
    id: number;
    nameOrRe?: string | RegExp;
    wantTotal: number;
    stackable?: boolean;
}

export const DEFAULT_SHOP_DRAINED_COOLDOWN_MS = 600_000;
const drainedShopItems = new Map<string, number>();

function normalizeShopKey(shop: string | RegExp): string {
    const raw = typeof shop === 'string' ? shop : shop.source;
    return raw
        .replace(/^\^|\$$/g, '')
        .replace(/\\s\*/g, ' ')
        .replace(/[^a-z0-9]+/gi, '_')
        .replace(/^_+|_+$/g, '')
        .toLowerCase();
}

function drainedShopEntryKey(shop: string | RegExp, itemId: number): string {
    return `${normalizeShopKey(shop)}:${itemId}`;
}

export function markShopItemDrained(shop: string | RegExp, itemId: number, nowMs = Date.now()): void {
    drainedShopItems.set(drainedShopEntryKey(shop, itemId), nowMs);
}

export function clearShopItemDrained(shop: string | RegExp, itemId: number): void {
    drainedShopItems.delete(drainedShopEntryKey(shop, itemId));
}

export function isShopItemDrained(
    shop: string | RegExp,
    itemId: number,
    nowMs = Date.now(),
    cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
): boolean {
    const key = drainedShopEntryKey(shop, itemId);
    const markedAt = drainedShopItems.get(key);
    if (markedAt === undefined) return false;
    if (nowMs - markedAt >= cooldownMs) {
        drainedShopItems.delete(key);
        return false;
    }
    return true;
}

export function resetDrainedShopsForTest(): void {
    drainedShopItems.clear();
}

/**
 * Non-throwing shop buyer for shared live worlds: buys up to stock/coins with
 * automatic batch halving and logs warnings rather than crashing on `stock=0`.
 * Records per-session `(shop, itemId)` drained cooldowns on `stock=0` so later
 * calls skip known-drained shop items without opening or walking to the shop.
 */
export async function buyShopResilient(
    q: any,
    npcPattern: RegExp,
    targets: readonly ShopBuyTarget[],
    opts: { doorCoord?: { x: number; z: number }; fallbackShops?: readonly FallbackShopStop[] } = {},
): Promise<Record<number, number>> {
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const ensureOpen = async () => {
        if (!q.st()?.shop?.isOpen) {
            const ok = await openShopResilient(q, npcPattern, opts.doorCoord);
            if (!ok && !q.st()?.shop?.isOpen) {
                console.log(`WARN buyShopResilient could not open ${npcPattern}`);
                return;
            }
        }
        await q.waitUntil(() => !!q.st()?.shop?.isOpen && (q.st()?.shop?.shopItems?.length ?? 0) > 0, 15);
    };

    const acquired: Record<number, number> = {};
    let outOfCoins = false;
    const coinErrRe = /not enough (coins|money)|don't have enough (coins|money)|cannot afford|enough money/i;
    const hasCoinErrorMsg = (sinceObs: number) =>
        (q.st?.()?.gameMessages ?? []).some((m: any) =>
            (typeof m?.observationId === 'number' ? m.observationId > sinceObs : true) && coinErrRe.test(String(m?.text ?? '')),
        );
    const maxMsgObs = () => (q.st?.()?.gameMessages ?? []).reduce(
        (mx: number, m: any) => (typeof m?.observationId === 'number' && m.observationId > mx ? m.observationId : mx),
        -1,
    );

    for (const t of targets) {
        if (outOfCoins) break;
        const stackable = t.stackable ?? true;
        const heldNow = stackable ? q.cnt(t.id) : (q.cnt(t.id) + (worn(t.id) ? 1 : 0));
        let remaining = Math.max(0, t.wantTotal - heldNow);
        acquired[t.id] = 0;
        if (remaining === 0) continue;
        if (isShopItemDrained(npcPattern, t.id)) continue;

        await ensureOpen();
        if (!q.st()?.shop?.isOpen) break;

        const shopItems: any[] = q.st()?.shop?.shopItems ?? [];
        const found = shopItems.find(i => i.id === t.id && (i.count ?? 0) > 0)
            ?? (t.nameOrRe
                ? shopItems.find(i => (i.count ?? 0) > 0 && (typeof t.nameOrRe === 'string' ? i.name?.toLowerCase() === t.nameOrRe.toLowerCase() : t.nameOrRe!.test(i.name ?? '')))
                : undefined);
        if (!found) {
            markShopItemDrained(npcPattern, t.id);
            const sample = shopItems.slice(0, 8).map((i: any) => `${i.id}:${i.name}x${i.count}`).join(',');
            console.log(`WARN ${npcPattern} stock=0 for id=${t.id}; continuing without throwing title="${q.st()?.shop?.title ?? ''}" items=${shopItems.length} sample=${sample}`);
            continue;
        }
        clearShopItemDrained(npcPattern, t.id);

        const initialPrice = Number(found.buyPrice ?? found.cost ?? 0);
        if (initialPrice > 0 && q.cnt(995) < initialPrice) {
            console.log(`WARN ${npcPattern} insufficient coins (${q.cnt(995)} < ${initialPrice}) for id=${t.id}; stopping shop buys`);
            outOfCoins = true;
            break;
        }

        let batch = Math.min(remaining, found.count);
        if (initialPrice > 0) {
            batch = Math.min(batch, Math.max(1, Math.floor(q.cnt(995) / initialPrice)));
        }
        let stepDowns = 0;
        while (batch > 0 && remaining > 0) {
            await ensureOpen();
            const cur = (q.st()?.shop?.shopItems ?? []).find((i: any) => i.id === found.id);
            if (!cur || (cur.count ?? 0) <= 0) {
                markShopItemDrained(npcPattern, t.id);
                break;
            }
            const unitPrice = Number(cur.buyPrice ?? cur.cost ?? 0);
            if (unitPrice > 0 && q.cnt(995) < unitPrice) {
                outOfCoins = true;
                break;
            }
            batch = Math.min(batch, remaining, cur.count);
            if (unitPrice > 0) {
                batch = Math.min(batch, Math.floor(q.cnt(995) / unitPrice));
            }
            if (batch <= 0) {
                outOfCoins = true;
                break;
            }
            const c0 = q.cnt(found.id);
            const msgObs0 = maxMsgObs();
            const res = await q.s.bot.buyFromShop(cur, batch);
            if (res.success || (Number(res.amountBought ?? 0) > 0)) {
                if (q.cnt(found.id) <= c0 && Number(res.amountBought ?? 0) <= 0) {
                    await q.waitUntil(() => q.cnt(found.id) > c0, 4);
                }
                const got = Math.max(Number(res.amountBought ?? 0), q.cnt(found.id) - c0);
                acquired[t.id] = (acquired[t.id] ?? 0) + got;
                remaining -= got;
                if (remaining > 0) {
                    const postCur = (q.st()?.shop?.shopItems ?? []).find((i: any) => i.id === found.id);
                    if (postCur && (postCur.count ?? 0) <= 0) markShopItemDrained(npcPattern, t.id);
                }
                if (got === 0 || (!res.success && unitPrice > 0 && q.cnt(995) < unitPrice)) {
                    if (unitPrice > 0 && q.cnt(995) < unitPrice) outOfCoins = true;
                    break;
                }
                if (!res.success) {
                    if (++stepDowns >= 3 || batch <= 1) break;
                    batch = batch > 50 ? 50 : batch > 10 ? 10 : Math.max(1, Math.floor(batch / 2));
                }
            } else {
                if (coinErrRe.test(String(res.message ?? '')) || hasCoinErrorMsg(msgObs0)) {
                    outOfCoins = true;
                    break;
                }
                if (batch <= 1 || ++stepDowns >= 3) {
                    if (unitPrice > 0 && q.cnt(995) < unitPrice) outOfCoins = true;
                    break;
                }
                batch = batch > 100 ? 50 : batch > 20 ? 10 : Math.max(1, Math.floor(batch / 2));
            }
        }
    }

    if (q.st()?.shop?.isOpen) {
        await q.s.bot.closeShop(5000).catch(() => {});
        await q.waitUntil(() => !q.st()?.shop?.isOpen, 10);
    }

    if (opts.fallbackShops && opts.fallbackShops.length > 0) {
        const remTargets = targets.filter(t => {
            const stackable = t.stackable ?? true;
            const heldNow = stackable ? q.cnt(t.id) : (q.cnt(t.id) + (worn(t.id) ? 1 : 0));
            return heldNow < t.wantTotal;
        });
        if (remTargets.length > 0) {
            const fbGot = await buyAcrossShopsFallback(q, opts.fallbackShops, remTargets);
            for (const [idStr, count] of Object.entries(fbGot)) {
                const id = Number(idStr);
                acquired[id] = (acquired[id] ?? 0) + count;
            }
        }
    }
    return acquired;
}

export interface CombatFallbackOptions {
    spellComp?: number;
    hasRunes: () => boolean;
    meleeWeapons: readonly number[];
    rangedBows?: readonly number[];
    rangedArrows?: readonly number[];
    lastCastAt?: number;
    lastAttackTick?: number;
    attackCooldownTicks?: number;
    nowTick: number;
    eatAt?: number;
    foodIds?: readonly number[];
    prayerIndex?: number;
}

/**
 * Equips the strongest owned ranged/melee weapon and switches from spellcasting
 * when a script hits out-of-runes or low rune stock, keeping food & prayer active.
 */
export async function combatCastOrMelee(
    q: any,
    npc: any,
    opts: CombatFallbackOptions,
): Promise<'cast' | 'ranged' | 'melee' | 'wait'> {
    if (!npc) return 'wait';
    const st = q.st?.();
    const worn = (id: number) => (st?.equipment ?? []).some((e: any) => e?.id === id);

    if (opts.eatAt !== undefined && st?.player?.hp !== undefined && st.player.hp < opts.eatAt) {
        const foodPool = opts.foodIds ?? PLAIN_FOOD_IDS;
        const food = (q.inv?.() ?? []).find((i: any) => foodPool.includes(i.id));
        if (food) {
            await q.s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK combat eat' });
        }
    }

    if (opts.prayerIndex !== undefined) {
        const pts = st?.prayers?.prayerPoints ?? 0;
        const active = !!st?.prayers?.activePrayers?.[opts.prayerIndex];
        if (!active && pts > 0) {
            await q.s.direct({ type: 'togglePrayer', prayerIndex: opts.prayerIndex, reason: 'SDK combat prayer' }).catch(() => {});
        }
    }

    if (opts.spellComp && opts.hasRunes()) {
        if (opts.lastCastAt === undefined || opts.nowTick - opts.lastCastAt >= 5) {
            await q.s.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: opts.spellComp, reason: 'SDK' });
            return 'cast';
        }
        return 'wait';
    }

    const ownedBow = opts.rangedBows?.find(id => worn(id) || q.has(id));
    const ownedArrow = opts.rangedArrows?.find(id => worn(id) || q.has(id));
    if (ownedBow && ownedArrow) {
        if (!worn(ownedBow)) {
            const it = q.inv().find((i: any) => i.id === ownedBow);
            if (it) {
                const op = it.optionsWithIndex?.find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
                await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: op, reason: 'SDK ranged fallback equip bow' });
                await waitTicks(q.s, 1);
            }
        }
        if (!worn(ownedArrow)) {
            const it = q.inv().find((i: any) => i.id === ownedArrow);
            if (it) {
                const op = it.optionsWithIndex?.find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
                await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: op, reason: 'SDK ranged fallback equip arrow' });
                await waitTicks(q.s, 1);
            }
        }
        const alreadyTargeting = isPlayerTargetingNpc(st, npc.index);
        const readyByCooldown = opts.lastAttackTick === undefined || opts.nowTick - opts.lastAttackTick >= (opts.attackCooldownTicks ?? 4);
        if (!alreadyTargeting || readyByCooldown) {
            const op = npc.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
            await q.s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK ranged fallback' });
            return 'ranged';
        }
        return 'wait';
    }

    const ownedWep = opts.meleeWeapons.find(id => worn(id) || q.has(id));
    if (ownedWep && !worn(ownedWep)) {
        const it = q.inv().find((i: any) => i.id === ownedWep);
        if (it) {
            const op = it.optionsWithIndex?.find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
            await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: op, reason: 'SDK melee fallback equip' });
            await waitTicks(q.s, 1);
        }
    }
    const alreadyTargetingMelee = isPlayerTargetingNpc(st, npc.index);
    const readyByCooldownMelee = opts.lastAttackTick === undefined || opts.nowTick - opts.lastAttackTick >= (opts.attackCooldownTicks ?? 4);
    if (!alreadyTargetingMelee || readyByCooldownMelee) {
        const op = npc.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
        await q.s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK melee fallback' });
        return 'melee';
    }
    return 'wait';
}

// ============================================================================
// 1. Strict Own-Kill-Only Loot Guard & Explicit Fixed Ground Spawn Allowlist
// ============================================================================

export interface FixedGroundSpawn {
    id: number;
    x?: number;
    z?: number;
    level?: number;
    radius?: number;
    /** Player-private `obj_add` or required co-op `obj_addall` (e.g. Grips' keyring). */
    playerPrivate?: boolean;
    label?: string;
}

/**
 * Verified fixed non-monster ground spawns & player-private quest items from
 * `.jm2` / `.rs2` server content (never NPC drops from other players).
 */
export const EXPLICIT_GROUND_SPAWNS: readonly FixedGroundSpawn[] = [
    // Verified .jm2 static ground spawns (also backed by maps/*.jm2 lazy loader)
    { id: 1734, x: 3286, z: 3491, level: 0, radius: 1, label: 'varrock_thread_spawn' },
    { id: 1005, x: 3010, z: 3208, level: 0, radius: 1, label: 'port_sarim_white_apron' },
    { id: 2347, x: 2975, z: 3368, level: 1, radius: 1, label: 'falador_hammer' },
    { id: 231, x: 2906, z: 3297, level: 0, radius: 2, label: 'rimmington_snape_grass_1' },
    { id: 231, x: 2907, z: 3295, level: 0, radius: 2, label: 'rimmington_snape_grass_2' },
    { id: 231, x: 2917, z: 3274, level: 0, radius: 2, label: 'rimmington_snape_grass_3' },
    { id: 179, x: 2437, z: 3164, level: 0, radius: 1, label: 'castle_wars_antipoison_1' },
    { id: 179, x: 2467, z: 3177, level: 0, radius: 1, label: 'observatory_antipoison_1' },
    { id: 544, x: 3059, z: 3487, level: 1, radius: 1, label: 'monastery_monk_top' },
    { id: 542, x: 3059, z: 3488, level: 1, radius: 1, label: 'monastery_monk_bottom' },
    { id: 1785, x: 2652, z: 3454, level: 0, radius: 1, label: 'mcgrubors_glass_pipe' },
    { id: 1785, x: 2822, z: 3355, level: 0, radius: 1, label: 'entrana_glass_pipe' },
    { id: 1523, x: 2615, z: 9571, level: 0, radius: 1, label: 'yanille_dungeon_lockpick' },
    { id: 1482, x: 2386, z: 9677, level: 0, radius: 1, label: 'upass_orb_2' },
    { id: 1483, x: 2385, z: 9685, level: 0, radius: 1, label: 'upass_orb_3' },
    { id: 1484, x: 2416, z: 9698, level: 0, radius: 1, label: 'upass_orb_4' },
    { id: 19, x: 2649, z: 4684, level: 2, radius: 1, label: 'holy_grail' },
    // Player-private `obj_add` quest spawns & co-op Hero's Quest `obj_addall` key
    { id: 16, x: 3107, z: 3359, level: 2, radius: 3, playerPrivate: true, label: 'magic_whistle_obj_add' },
    { id: 17, x: 2762, z: 4694, level: 0, radius: 3, playerPrivate: true, label: 'grail_bell_obj_add' },
    { id: 730, x: 2765, z: 9297, level: 0, radius: 3, playerPrivate: true, label: 'legends_book_of_binding' },
    { id: 740, playerPrivate: true, label: 'legends_viyeldi_hatchet' },
    { id: 2412, playerPrivate: true, label: 'mage_arena_saradomin_cape' },
    { id: 2413, playerPrivate: true, label: 'mage_arena_guthix_cape' },
    { id: 2414, playerPrivate: true, label: 'mage_arena_zamorak_cape' },
    { id: 1588, playerPrivate: true, label: 'heros_quest_grips_keyring_coop' },
    { id: 1438, x: 3105, z: 3162, level: 0, radius: 2, playerPrivate: true, label: 'duke_air_talisman' },
];

let cachedJm2Spawns: Map<number, Array<{ x: number; z: number; level: number }>> | null = null;

function loadJm2GroundSpawns(): Map<number, Array<{ x: number; z: number; level: number }>> {
    if (cachedJm2Spawns) return cachedJm2Spawns;
    const map = new Map<number, Array<{ x: number; z: number; level: number }>>();
    const mapsDir = resolve(import.meta.dir, '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'maps');
    if (existsSync(mapsDir)) {
        try {
            for (const file of readdirSync(mapsDir)) {
                const m = /^m(\d+)_(\d+)\.jm2$/.exec(file);
                if (!m) continue;
                const mx = Number(m[1]) * 64;
                const mz = Number(m[2]) * 64;
                const txt = readFileSync(join(mapsDir, file), 'utf8');
                const idx = txt.indexOf('==== OBJ ====');
                if (idx < 0) continue;
                for (const raw of txt.slice(idx + 13).split(/\r?\n/)) {
                    const line = raw.trim();
                    if (!line) continue;
                    if (line.startsWith('====')) break;
                    const colon = line.indexOf(':');
                    if (colon < 0) continue;
                    const [lvlStr, lxStr, lzStr] = line.slice(0, colon).trim().split(/\s+/);
                    const [idStr] = line.slice(colon + 1).trim().split(/\s+/);
                    const id = Number(idStr);
                    const level = Number(lvlStr);
                    const lx = Number(lxStr);
                    const lz = Number(lzStr);
                    if (!Number.isFinite(id) || !Number.isFinite(level) || !Number.isFinite(lx) || !Number.isFinite(lz)) continue;
                    let list = map.get(id);
                    if (!list) {
                        list = [];
                        map.set(id, list);
                    }
                    list.push({ x: mx + lx, z: mz + lz, level });
                }
            }
        } catch {
            // Fall back cleanly to EXPLICIT_GROUND_SPAWNS if maps directory is unreadable
        }
    }
    cachedJm2Spawns = map;
    return map;
}

export function isAllowlistedGroundSpawn(
    item: { id: number; x: number; z: number },
    level = 0,
    extraAllowlist: readonly FixedGroundSpawn[] = [],
): boolean {
    const checkList = (entries: readonly FixedGroundSpawn[]) => entries.some(entry => {
        if (entry.id !== item.id) return false;
        if (entry.playerPrivate && entry.x === undefined && entry.z === undefined) return true;
        if (entry.level !== undefined && entry.level !== level) return false;
        if (entry.x === undefined || entry.z === undefined) return false;
        const r = entry.radius ?? 1;
        return Math.max(Math.abs(item.x - entry.x), Math.abs(item.z - entry.z)) <= r;
    });
    if (checkList(extraAllowlist) || checkList(EXPLICIT_GROUND_SPAWNS)) return true;

    const jm2 = loadJm2GroundSpawns().get(item.id);
    if (!jm2) return false;
    return jm2.some(sp => sp.level === level && sp.x === item.x && sp.z === item.z);
}

export function canFitGroundItem(
    st: any,
    item: { id: number; count?: number },
    stackableHint?: boolean,
): boolean {
    const inv: any[] = st?.inventory ?? [];
    if (inv.length < 28) return true;
    const isStackable = stackableHint ?? inv.some(i => i.id === item.id && (i.count ?? 1) > 1);
    return isStackable && inv.some(i => i.id === item.id);
}

export interface TrackedNpcEngagement {
    index: number;
    id: number;
    x: number;
    z: number;
    size: number;
    level: number;
    lastSeenTick: number;
    contestedByOther: boolean;
    seenGroundCountsBefore: Map<string, number>;
}

export interface OwnKillSpot {
    npcIndex: number;
    npcId: number;
    x: number;
    z: number;
    size: number;
    level: number;
    killedAtTick: number;
    seenGroundCountsBefore: Map<string, number>;
}

export interface SelfCreatedTile {
    x: number;
    z: number;
    level: number;
    createdAtTick: number;
    itemId?: number;
}

export interface FiredAmmoSpot {
    npcIndex: number;
    ammoId: number;
    x: number;
    z: number;
    size: number;
    level: number;
    firedAtTick: number;
    seenBeforeCount: number;
    seenGroundCountsBefore: Map<string, number>;
}

export interface OwnKillLootGuard {
    observe(st: any, nowTick: number): void;
    noteAttacked(st: any, npc: any, nowTick: number): void;
    noteFiredAmmo(st: any, npc: any, ammoId: number, nowTick: number): void;
    recordSelfTile(x: number, z: number, level: number, tick: number, itemId?: number): void;
    recordKillAt(x: number, z: number, size: number, level: number, tick: number, npcIndex?: number, npcId?: number, seenKeysBefore?: Map<string, number> | Set<string>): void;
    canLoot(
        st: any,
        item: { id: number; x: number; z: number; reachable?: boolean },
        nowTick: number,
        opts?: { extraAllowlist?: readonly FixedGroundSpawn[]; maxAgeTicks?: number; allowUnreachable?: boolean },
    ): boolean;
    lootAgeTicks?(
        st: any,
        item: { id: number; x: number; z: number },
        nowTick: number,
    ): number;
    findSafeLoot(
        st: any,
        ids: number | readonly number[],
        nowTick: number,
        opts?: { extraAllowlist?: readonly FixedGroundSpawn[]; maxAgeTicks?: number; maxDistance?: number; stackableIds?: ReadonlySet<number>; allowUnreachable?: boolean; excludeKeys?: ReadonlySet<string> },
    ): any | undefined;
    reset(): void;
}

function groundPileKey(g: { id: number; x: number; z: number }, level: number): string {
    return `${g.id}:${g.x}:${g.z}:${level}`;
}

function equippedAmmoIds(st: any): number[] {
    const ids: number[] = [];
    for (const eq of st?.equipment ?? []) {
        if (!eq || typeof eq.id !== 'number') continue;
        if (eq.slot === 13) {
            ids.push(eq.id);
        } else if (eq.slot === 3) {
            const isThrownName = typeof eq.name === 'string' && /dart|knife|knives|javelin|thrown|throwing|toktz-xil-ul/i.test(eq.name);
            const isStackNoName = !eq.name && (eq.count ?? 1) > 1;
            if (isThrownName || isStackNoName) ids.push(eq.id);
        }
    }
    return ids;
}

function otherTargetedNpcIndices(st: any): Set<number> {
    const otherTargets = new Set<number>();
    const selfName = st?.player?.name;
    for (const op of st?.nearbyPlayers ?? []) {
        if (!op || (selfName !== undefined && op.name === selfName)) continue;
        if (op.combatTargetType === 'npc' && typeof op.combatTargetIndex === 'number' && op.combatTargetIndex >= 0) {
            otherTargets.add(op.combatTargetIndex);
        }
    }
    return otherTargets;
}

/**
 * Strict Ironman ground-loot guard: permits picking up ONLY
 * (1) verified fixed `.jm2` / player-private quest spawns,
 * (2) items on tiles where this bot lit a fire / dropped an item,
 * (3) drops on the tile/footprint of an NPC this bot engaged uncontested and killed, or
 * (4) own fired ammunition on an uncontested target's footprint where `nowCount > beforeCount`.
 * Never loots drops from monsters killed by other players.
 */
export function createOwnKillLootGuard(opts: { maxKillAgeTicks?: number; maxSelfTileAgeTicks?: number; maxFiredAmmoAgeTicks?: number } = {}): OwnKillLootGuard {
    const defaultMaxKillAge = opts.maxKillAgeTicks ?? 90;
    const defaultMaxSelfAge = opts.maxSelfTileAgeTicks ?? 120;
    const defaultMaxAmmoAge = opts.maxFiredAmmoAgeTicks ?? 220;
    const engaged = new Map<number, TrackedNpcEngagement>();
    const killSpots: OwnKillSpot[] = [];
    const selfTiles: SelfCreatedTile[] = [];
    const firedAmmoSpots: FiredAmmoSpot[] = [];
    let lastLevel = 0;

    const prune = (nowTick: number, maxKillAge = defaultMaxKillAge) => {
        for (let i = killSpots.length - 1; i >= 0; i--) {
            if (nowTick - killSpots[i]!.killedAtTick > maxKillAge) killSpots.splice(i, 1);
        }
        for (let i = selfTiles.length - 1; i >= 0; i--) {
            if (nowTick - selfTiles[i]!.createdAtTick > defaultMaxSelfAge) selfTiles.splice(i, 1);
        }
        for (let i = firedAmmoSpots.length - 1; i >= 0; i--) {
            if (nowTick - firedAmmoSpots[i]!.firedAtTick > defaultMaxAmmoAge) firedAmmoSpots.splice(i, 1);
        }
    };

    const clearContestedAmmo = (npcIndex: number) => {
        for (let i = firedAmmoSpots.length - 1; i >= 0; i--) {
            if (firedAmmoSpots[i]!.npcIndex === npcIndex) firedAmmoSpots.splice(i, 1);
        }
    };

    const snapshotGroundCounts = (st: any, level: number): Map<string, number> => {
        const map = new Map<string, number>();
        for (const g of st?.groundItems ?? []) {
            if (g && typeof g.id === 'number') {
                const key = groundPileKey(g, level);
                map.set(key, (map.get(key) ?? 0) + (g.count ?? 1));
            }
        }
        return map;
    };

    const recordFiredAmmoSpot = (st: any, npc: any, ammoId: number, nowTick: number, preSnapshot?: Map<string, number>) => {
        if (!st?.player || !npc || typeof ammoId !== 'number' || ammoId <= 0) return;
        const npcIndex = typeof npc.index === 'number' ? npc.index : -1;
        const otherTargets = otherTargetedNpcIndices(st);
        if (npcIndex >= 0 && (otherTargets.has(npcIndex) || engaged.get(npcIndex)?.contestedByOther)) {
            clearContestedAmmo(npcIndex);
            return;
        }
        const level = st.player.level ?? 0;
        const gx = npc.tileX ?? npc.x;
        const gz = npc.tileZ ?? npc.z;
        if (typeof gx !== 'number' || typeof gz !== 'number') return;
        const size = Math.max(1, npc.size ?? 1);
        const existing = firedAmmoSpots.find(
            s => s.npcIndex === npcIndex && s.ammoId === ammoId && s.x === gx && s.z === gz && s.level === level,
        );
        if (existing) {
            existing.firedAtTick = nowTick;
            existing.size = size;
            return;
        }
        const beforeMap = preSnapshot
            ?? (npcIndex >= 0 ? engaged.get(npcIndex)?.seenGroundCountsBefore : undefined)
            ?? snapshotGroundCounts(st, level);
        const seenBeforeCount = beforeMap.get(groundPileKey({ id: ammoId, x: gx, z: gz }, level)) ?? 0;
        firedAmmoSpots.push({
            npcIndex,
            ammoId,
            x: gx,
            z: gz,
            size,
            level,
            firedAtTick: nowTick,
            seenBeforeCount,
            seenGroundCountsBefore: beforeMap,
        });
    };

    return {
        observe(st: any, nowTick: number): void {
            if (!st?.player) return;
            const level = st.player.level ?? 0;
            if (level !== lastLevel) {
                engaged.clear();
                lastLevel = level;
            }
            prune(nowTick);

            const npcs: any[] = st.nearbyNpcs ?? [];
            const npcByIndex = new Map<number, any>();
            for (const n of npcs) {
                if (n && typeof n.index === 'number') npcByIndex.set(n.index, n);
            }

            const otherTargets = otherTargetedNpcIndices(st);
            for (const idx of otherTargets) {
                clearContestedAmmo(idx);
            }

            // Record/refresh NPC currently targeted by our player
            const combat = st.player.combat;
            if (combat?.targetType === 'npc' && typeof combat.targetIndex === 'number' && combat.targetIndex >= 0) {
                const n = npcByIndex.get(combat.targetIndex);
                if (n) {
                    const prev = engaged.get(n.index);
                    const gx = n.tileX ?? n.x;
                    const gz = n.tileZ ?? n.z;
                    const size = n.size ?? 1;
                    const contested = (prev?.contestedByOther ?? false) || otherTargets.has(n.index);
                    let rec: TrackedNpcEngagement;
                    if (prev) {
                        prev.x = gx;
                        prev.z = gz;
                        prev.size = size;
                        prev.level = level;
                        prev.lastSeenTick = nowTick;
                        prev.contestedByOther = contested;
                        rec = prev;
                    } else {
                        rec = {
                            index: n.index,
                            id: n.id,
                            x: gx,
                            z: gz,
                            size,
                            level,
                            lastSeenTick: nowTick,
                            contestedByOther: contested,
                            seenGroundCountsBefore: snapshotGroundCounts(st, level),
                        };
                        engaged.set(n.index, rec);
                    }
                    if (contested) {
                        clearContestedAmmo(n.index);
                    } else {
                        for (const ammoId of equippedAmmoIds(st)) {
                            recordFiredAmmoSpot(st, n, ammoId, nowTick, rec.seenGroundCountsBefore);
                        }
                    }
                }
            }

            // Check engaged NPCs for death (hp === 0 or disappeared immediately after engagement)
            for (const [idx, rec] of engaged.entries()) {
                if (otherTargets.has(idx)) {
                    rec.contestedByOther = true;
                    clearContestedAmmo(idx);
                }
                const cur = npcByIndex.get(idx);
                if (cur) {
                    rec.x = cur.tileX ?? cur.x;
                    rec.z = cur.tileZ ?? cur.z;
                    rec.size = cur.size ?? rec.size;
                    if (cur.hp === 0) {
                        if (!rec.contestedByOther) {
                            killSpots.push({
                                npcIndex: rec.index,
                                npcId: rec.id,
                                x: rec.x,
                                z: rec.z,
                                size: rec.size,
                                level: rec.level,
                                killedAtTick: nowTick,
                                seenGroundCountsBefore: rec.seenGroundCountsBefore,
                            });
                        }
                        engaged.delete(idx);
                    } else if (nowTick - rec.lastSeenTick > 40) {
                        engaged.delete(idx);
                    }
                } else {
                    const age = nowTick - rec.lastSeenTick;
                    const playerDist = Math.max(Math.abs((st.player.worldX ?? st.player.x) - rec.x), Math.abs((st.player.worldZ ?? st.player.z) - rec.z));
                    if (age <= 14 && playerDist <= 18 && !rec.contestedByOther) {
                        killSpots.push({
                            npcIndex: rec.index,
                            npcId: rec.id,
                            x: rec.x,
                            z: rec.z,
                            size: rec.size,
                            level: rec.level,
                            killedAtTick: nowTick,
                            seenGroundCountsBefore: rec.seenGroundCountsBefore,
                        });
                    }
                    engaged.delete(idx);
                }
            }
        },

        noteAttacked(st: any, npc: any, nowTick: number): void {
            if (!st?.player || !npc || typeof npc.index !== 'number' || npc.hp === 0) return;
            const level = st.player.level ?? 0;
            const gx = npc.tileX ?? npc.x;
            const gz = npc.tileZ ?? npc.z;
            const size = npc.size ?? 1;
            const prev = engaged.get(npc.index);
            if (prev) {
                prev.x = gx;
                prev.z = gz;
                prev.size = size;
                prev.level = level;
                prev.lastSeenTick = nowTick;
            } else {
                engaged.set(npc.index, {
                    index: npc.index,
                    id: npc.id ?? -1,
                    x: gx,
                    z: gz,
                    size,
                    level,
                    lastSeenTick: nowTick,
                    contestedByOther: false,
                    seenGroundCountsBefore: snapshotGroundCounts(st, level),
                });
            }
        },

        noteFiredAmmo(st: any, npc: any, ammoId: number, nowTick: number): void {
            prune(nowTick);
            recordFiredAmmoSpot(st, npc, ammoId, nowTick);
        },

        recordSelfTile(x: number, z: number, level: number, tick: number, itemId?: number): void {
            selfTiles.push({ x, z, level, createdAtTick: tick, itemId });
        },

        recordKillAt(x: number, z: number, size: number, level: number, tick: number, npcIndex = -1, npcId = -1, seenKeysBefore: Map<string, number> | Set<string> = new Map()): void {
            const seenGroundCountsBefore = seenKeysBefore instanceof Map
                ? new Map(seenKeysBefore)
                : new Map(Array.from(seenKeysBefore, k => [k, 1]));
            killSpots.push({ npcIndex, npcId, x, z, size: Math.max(1, size), level, killedAtTick: tick, seenGroundCountsBefore });
        },

        canLoot(st, item, nowTick, canOpts = {}): boolean {
            if (!item || (!canOpts.allowUnreachable && item.reachable === false)) return false;
            const level = st?.player?.level ?? 0;
            if (isAllowlistedGroundSpawn(item, level, canOpts.extraAllowlist)) return true;

            const maxAge = canOpts.maxAgeTicks ?? defaultMaxKillAge;
            prune(nowTick, maxAge);

            for (const stTile of selfTiles) {
                if (stTile.level !== level) continue;
                if (stTile.itemId !== undefined && stTile.itemId !== item.id) continue;
                if (stTile.x === item.x && stTile.z === item.z) return true;
            }

            const key = groundPileKey(item, level);
            const nowCount = snapshotGroundCounts(st, level).get(key) ?? 1;
            for (const k of killSpots) {
                if (k.level !== level) continue;
                if (nowTick - k.killedAtTick > maxAge) continue;
                const beforeCount = k.seenGroundCountsBefore.get(key) ?? 0;
                if (nowCount <= beforeCount) continue;
                // Drops spawn on SW tile (tileX, tileZ), or within 1-tile tolerance if render coords were used
                const inFootprint = item.x >= k.x - 1 && item.x <= k.x + k.size && item.z >= k.z - 1 && item.z <= k.z + k.size;
                if (inFootprint) return true;
            }
            for (const spot of firedAmmoSpots) {
                if (spot.level !== level) continue;
                if (spot.ammoId !== item.id) continue;
                if (nowTick - spot.firedAtTick > defaultMaxAmmoAge) continue;
                const beforeCount = spot.seenGroundCountsBefore.get(key) ?? spot.seenBeforeCount;
                if (nowCount <= beforeCount) continue;
                const inFootprint = item.x >= spot.x - 1 && item.x <= spot.x + spot.size && item.z >= spot.z - 1 && item.z <= spot.z + spot.size;
                if (inFootprint) return true;
            }
            return false;
        },

        lootAgeTicks(st, item, nowTick): number {
            if (!item) return 0;
            const level = st?.player?.level ?? 0;
            const key = groundPileKey(item, level);
            const nowCount = snapshotGroundCounts(st, level).get(key) ?? 1;
            let oldest = 0;
            for (const k of killSpots) {
                if (k.level !== level) continue;
                const age = nowTick - k.killedAtTick;
                if (age < 0 || age > defaultMaxKillAge) continue;
                const beforeCount = k.seenGroundCountsBefore.get(key) ?? 0;
                if (nowCount <= beforeCount) continue;
                const inFootprint = item.x >= k.x - 1 && item.x <= k.x + k.size && item.z >= k.z - 1 && item.z <= k.z + k.size;
                if (inFootprint && age > oldest) oldest = age;
            }
            return oldest;
        },

        findSafeLoot(st, ids, nowTick, findOpts = {}): any | undefined {
            const want = Array.isArray(ids) ? ids : [ids];
            const maxDist = findOpts.maxDistance ?? 16;
            const exclude = findOpts.excludeKeys;
            const ground: any[] = st?.groundItems ?? [];
            return ground
                .filter((g: any) =>
                    g
                    && want.includes(g.id)
                    && (g.distance ?? 0) <= maxDist
                    && !(exclude && exclude.has(`${g.id}:${g.x}:${g.z}`))
                    && canFitGroundItem(st, g, findOpts.stackableIds?.has(g.id))
                    && this.canLoot(st, g, nowTick, findOpts))
                .sort((a: any, b: any) => (a.distance ?? 0) - (b.distance ?? 0))[0];
        },

        reset(): void {
            engaged.clear();
            killSpots.length = 0;
            selfTiles.length = 0;
            firedAmmoSpots.length = 0;
        },
    };
}

export async function pickupSafeGroundItem(
    q: any,
    guard: OwnKillLootGuard,
    ids: number | readonly number[],
    opts: {
        extraAllowlist?: readonly FixedGroundSpawn[];
        maxAgeTicks?: number;
        maxDistance?: number;
        stackableIds?: ReadonlySet<number>;
        timeoutTicks?: number;
        allowUnreachable?: boolean;
    } = {},
): Promise<boolean> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const st0 = q.st?.();
    const now0 = tickNow();
    guard.observe(st0, now0);
    const g0 = guard.findSafeLoot(st0, ids, now0, opts);
    if (!g0) return false;
    const before = q.cnt(g0.id);
    const targetId = g0.id;
    const targetX = g0.x;
    const targetZ = g0.z;
    const maxTicks = Math.max(1, opts.timeoutTicks ?? 8);
    const distToTarget = (st: any): number => {
        const px = st?.player?.worldX ?? st?.player?.x;
        const pz = st?.player?.worldZ ?? st?.player?.z;
        if (typeof px === 'number' && typeof pz === 'number') {
            return Math.max(Math.abs(px - targetX), Math.abs(pz - targetZ));
        }
        const matched = (st?.groundItems ?? []).find((it: any) => it?.id === targetId && it.x === targetX && it.z === targetZ);
        return matched?.distance ?? 0;
    };

    let lastDist = distToTarget(st0);
    let lastSentTick = now0;
    await q.s.direct({ type: 'pickupItem', x: targetX, z: targetZ, itemId: targetId, reason: 'SDK own-kill/allowlist loot' });
    if (q.cnt(targetId) > before) return true;

    for (let t = 0; t < maxTicks; t++) {
        await waitTicks(q.s, 1);
        if (q.cnt(targetId) > before) return true;
        const st = q.st?.();
        const now = tickNow();
        guard.observe(st, now);
        if (!st) continue;
        const stillThere = !Array.isArray(st.groundItems)
            || st.groundItems.some((it: any) => it?.id === targetId && it.x === targetX && it.z === targetZ);
        if (!stillThere) return q.cnt(targetId) > before;
        const distNow = distToTarget(st);
        const targetingAnyNpc = st.player?.combat?.targetType === 'npc' && (st.player.combat.targetIndex ?? -1) >= 0;
        const stalled = distNow >= lastDist && now - lastSentTick >= 1;
        if (targetingAnyNpc || stalled) {
            await q.s.direct({ type: 'pickupItem', x: targetX, z: targetZ, itemId: targetId, reason: 'SDK own-kill/allowlist loot retry' });
            lastSentTick = now;
        }
        lastDist = distNow;
    }
    return q.cnt(targetId) > before;
}

// ============================================================================
// 2. Verified Rev-289 Tick-Manipulation & Multi-Skilling Helpers
// ============================================================================

export const MAX_USER_EVENTS_PER_TICK = 5;

/**
 * Returns true if it is safe to send a walkable `p_delay` spell or zero-delay
 * craft on `nowTick` without `World.ts:803-806` `unsetMapFlag()` clearing a
 * `walkTo` / `MoveClick` sent on the same tick.
 */
export function shouldWeaveOnTick(moveSentTick: number, nowTick: number): boolean {
    return nowTick > moveSentTick;
}

/**
 * Runs a walk action while weaving a callback on `T+1+` ticks (strictly skipping
 * any tick on which a `walkTo` packet was sent so `World.ts:803-806` never clears
 * the player's waypoint queue).
 */
export async function walkWithWeave(
    q: any,
    walkFn: () => Promise<unknown>,
    weaveFn: () => unknown,
): Promise<void> {
    let moveSentTick = q.s.tick();
    let weaving = false;
    const origDirect = q.s.direct.bind(q.s);
    q.s.direct = async (action: any) => {
        if (action?.type === 'walkTo') moveSentTick = q.s.tick();
        return origDirect(action);
    };
    const off = q.s.onTick(() => {
        const now = q.s.tick();
        if (weaving || !shouldWeaveOnTick(moveSentTick, now)) return;
        weaving = true;
        void Promise.resolve(weaveFn()).catch(() => {}).finally(() => { weaving = false; });
    });
    try {
        await walkFn();
    } finally {
        off();
        q.s.direct = origDirect;
    }
}

/**
 * Batches instant zero-delay actions (`identify`, `arrows`, `darts`, `bolts`,
 * `uncut_gem`, `herblore`) up to the engine's `5` `USER_EVENT`s per tick cap.
 */
export async function batchProcess5PerTick<T>(
    q: any,
    items: readonly T[],
    actFn: (item: T) => Promise<unknown>,
    maxPerTick = MAX_USER_EVENTS_PER_TICK,
): Promise<number> {
    const cap = Math.max(1, Math.min(MAX_USER_EVENTS_PER_TICK, maxPerTick));
    let done = 0;
    for (let i = 0; i < items.length; i += cap) {
        const chunk = items.slice(i, i + cap);
        await Promise.all(chunk.map(item => actFn(item)));
        done += chunk.length;
        await waitTicks(q.s, 1);
    }
    return done;
}

/**
 * Tracks 1t/4t prayer flicking (`prayer.rs2:30-43,163`: `prayer_drain` 5t timer
 * clears whenever all prayers are off for >= 1 tick).
 * Never pass Rapid Restore (8) or Rapid Heal (9) as those reset 100t/50t timers.
 */
export function createPrayerFlicker(prayerIndex = 14) {
    if (prayerIndex === 8 || prayerIndex === 9) {
        throw new Error(`Do not flick Rapid Restore/Heal (prayerIndex=${prayerIndex})`);
    }
    let cycleTick = 0;

    return {
        reset(): void {
            cycleTick = 0;
        },
        async tick(q: any, wantProtection: boolean): Promise<void> {
            const st = q.st?.();
            const pts = st?.prayers?.prayerPoints ?? 0;
            const active = !!st?.prayers?.activePrayers?.[prayerIndex];
            if (!wantProtection || pts <= 0) {
                if (active) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex, reason: 'SDK prayer flick off' }).catch(() => {});
                }
                cycleTick = 0;
                return;
            }
            // Off on tick 3 of every 4-tick window resets 5t prayer_drain timer to 0 drain
            const shouldBeOn = cycleTick % 4 !== 3;
            cycleTick++;
            if (active !== shouldBeOn) {
                await q.s.direct({ type: 'togglePrayer', prayerIndex, reason: 'SDK prayer flick' }).catch(() => {});
            }
        },
    };
}

/**
 * Guard for Knight stun-weaving (`consume.rs2:130`): normal food/Cake adds
 * `%action_delay += 3`. Only eat normal food during Knight thieving if not
 * overlapping stun/action delay windows or if HP is critically low.
 */
export function shouldEatWithoutStunExtend(
    hp: number,
    eatAt: number,
    nowTick: number,
    lastActionDelayTick: number,
    criticalHp = 18,
): boolean {
    if (hp <= criticalHp) return true;
    if (hp >= eatAt) return false;
    return nowTick - lastActionDelayTick >= 3;
}

/**
 * Executes one verified Rev-289 3-tick knife-on-log cycle:
 * - `same` family (Fly/Bait fishing): `T`: drop + knife+log + interact; `T+1`: closeModal
 * - `delayed` family (WC / rare fishing): `T`: knife+log; `T+1`: drop/closeModal; `T+2`: interact
 */
export async function threeTickCutCycle(
    q: any,
    opts: {
        family: 'same' | 'delayed';
        knifeId?: number;
        logId?: number;
        dropId?: number;
        interact: () => Promise<unknown>;
    },
): Promise<void> {
    const knifeId = opts.knifeId ?? 946;
    const logId = opts.logId ?? 1511;
    const inv = () => q.inv?.() ?? [];
    const knife = inv().find((i: any) => i.id === knifeId);
    const log = inv().find((i: any) => i.id === logId);
    const dropItem = opts.dropId !== undefined ? inv().find((i: any) => i.id === opts.dropId) : undefined;

const MAKE1_A_COMP = componentId('skill_multi3:make1_a');

    if (opts.family === 'same') {
        const sameTickActs: Promise<unknown>[] = [];
        if (dropItem) {
            sameTickActs.push(q.s.direct({ type: 'dropItem', slot: dropItem.slot, reason: 'SDK 3t same drop' }));
        }
        if (knife && log) {
            sameTickActs.push(q.s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK 3t same knife+log' }));
            sameTickActs.push(q.s.direct({ type: 'clickComponent', componentId: MAKE1_A_COMP, reason: 'SDK 3t same make1_a' }));
        }
        sameTickActs.push(opts.interact());
        await Promise.all(sameTickActs);
        await waitTicks(q.s, 1);
        await q.s.direct({ type: 'closeModal', reason: 'SDK 3t closeModal' }).catch(() => {});
        await waitTicks(q.s, 2);
        return;
    }

    if (knife && log) {
        await Promise.all([
            q.s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK 3t delayed knife+log' }),
            q.s.direct({ type: 'clickComponent', componentId: MAKE1_A_COMP, reason: 'SDK 3t delayed make1_a' }),
        ]);
    }
    await waitTicks(q.s, 1);
    await Promise.all([
        ...(dropItem ? [q.s.direct({ type: 'dropItem', slot: dropItem.slot, reason: 'SDK 3t delayed drop' })] : []),
        q.s.direct({ type: 'closeModal', reason: 'SDK 3t closeModal' }).catch(() => {}),
    ]);
    await waitTicks(q.s, 1);
    await opts.interact();
    await waitTicks(q.s, 1);
}

export const GLOBAL_IRONMAN_STACKABLE_LOOT: readonly number[] = [
    563,  // Law rune
    561,  // Nature rune
    564,  // Cosmic rune
    560,  // Death rune
    565,  // Blood rune
    562,  // Chaos rune
    556,  // Air rune
    555,  // Water rune
    554,  // Fire rune
    557,  // Earth rune
    995,  // Coins
    314,  // Feather
    892,  // Rune arrow
    890,  // Adamant arrow
    888,  // Mithril arrow
    886,  // Steel arrow
    884,  // Iron arrow
    882,  // Bronze arrow
];

export const GLOBAL_IRONMAN_STACKABLE_SET: ReadonlySet<number> = new Set(GLOBAL_IRONMAN_STACKABLE_LOOT);

export const GLOBAL_IRONMAN_TALISMAN_IDS: ReadonlySet<number> = new Set([
    1438, // Air talisman
    1446, // Body talisman
    1442, // Fire talisman
    1444, // Water talisman
    1440, // Earth talisman
    1454, // Cosmic talisman
    1452, // Chaos talisman
    1462, // Nature talisman
    1458, // Law talisman
]);

export const GLOBAL_IRONMAN_NONSTACKABLE_LOOT: readonly number[] = [
    1438, // Air talisman
    1446, // Body talisman
    1442, // Fire talisman
    1444, // Water talisman
    1440, // Earth talisman
    1454, // Cosmic talisman
    1452, // Chaos talisman
    1462, // Nature talisman
    1458, // Law talisman
    225,  // Limpwurt root
    199,  // Unidentified guam
    201,  // Unidentified marrentill
    203,  // Unidentified tarromin
    205,  // Unidentified harralander
    207,  // Unidentified ranarr
    257,  // Ranarr weed
    209,  // Unidentified irit
    211,  // Unidentified avantoe
    213,  // Unidentified kwuarm
    215,  // Unidentified cadantine
    217,  // Unidentified dwarf weed
    219,  // Unidentified torstol
    231,  // Snape grass
    1617, // Uncut diamond
    1619, // Uncut ruby
    1621, // Uncut emerald
    1623, // Uncut sapphire
    985,  // Tooth half of a key
    987,  // Loop half of a key
    526,  // Bones
    530,  // Bat bones
    532,  // Big bones
    536,  // Dragon bones
];

export interface GlobalLootPlanOptions {
    includeGlobalLoot?: boolean;
    includeGlobalNonStackable?: boolean;
    globalStackableMaxInv?: number;
    globalNonStackableMaxInv?: number;
}

/**
 * Merges caller-requested primary loot IDs with globally valuable ironman progression drops
 * (runes, coins, ammo, unique RC talismans, Limpwurt roots, Ranarr/high herbs, gems, half-keys),
 * guarding inventory space and skipping duplicate non-stackable talismans already held.
 */
export function buildEffectiveLootPlan(
    inv: readonly any[] | undefined,
    primaryLootIds: readonly number[],
    primaryStackableIds?: ReadonlySet<number>,
    opts: GlobalLootPlanOptions = {},
): { primaryIds: number[]; bonusIds: number[]; stackableIds: Set<number> } {
    const includeGlobal = opts.includeGlobalLoot !== false;
    const includeNonStack = opts.includeGlobalNonStackable !== false;
    const stackableMaxInv = opts.globalStackableMaxInv ?? 24;
    const nonStackableMaxInv = opts.globalNonStackableMaxInv ?? 22;
    const rows = Array.isArray(inv) ? inv : [];
    const heldIds = new Set<number>();
    for (const it of rows) {
        if (it && typeof it.id === 'number') heldIds.add(it.id);
    }
    const invLen = rows.length;
    const primarySet = new Set<number>(primaryLootIds);
    const stackableIds = new Set<number>(primaryStackableIds ?? []);
    if (includeGlobal) {
        for (const id of GLOBAL_IRONMAN_STACKABLE_LOOT) stackableIds.add(id);
    }
    const bonusIds: number[] = [];
    if (includeGlobal) {
        for (const id of GLOBAL_IRONMAN_STACKABLE_LOOT) {
            if (primarySet.has(id)) continue;
            if (heldIds.has(id) || invLen < stackableMaxInv) {
                bonusIds.push(id);
            }
        }
        if (includeNonStack && invLen < nonStackableMaxInv) {
            for (const id of GLOBAL_IRONMAN_NONSTACKABLE_LOOT) {
                if (primarySet.has(id)) continue;
                if (GLOBAL_IRONMAN_TALISMAN_IDS.has(id) && heldIds.has(id)) continue;
                bonusIds.push(id);
            }
        }
    }
    return { primaryIds: [...primaryLootIds], bonusIds, stackableIds };
}

export interface FastKillAndLootOptions {
    label: string;
    guard: OwnKillLootGuard;
    npcFilter: (npc: any) => boolean;
    lootIds: readonly number[];
    done: () => boolean;
    stackableIds?: ReadonlySet<number>;
    maxTicks?: number;
    maxLootDist?: number;
    recenter?: { x: number; z: number; radius?: number };
    prayerIndex?: number;
    prayerMode?: 'flick' | 'solid';
    onBeforeTick?: (budget: TickInputBudget) => Promise<void> | void;
    includeGlobalLoot?: boolean;
    includeGlobalNonStackable?: boolean;
    globalStackableMaxInv?: number;
    globalNonStackableMaxInv?: number;
}

/**
 * Zero-dead-tick combat & own-kill looting loop: attaches per-tick `OwnKillLootGuard`
 * observation, batches optional herb/drop maintenance within the 5 USER_EVENT/tick
 * cap, loots verified own-kill drops non-blockingly, and chains onto the next target
 * on the exact tick the current NPC reaches `hp === 0`.
 */
interface ActiveLootState {
    key: string;
    id: number;
    x: number;
    z: number;
    lastDist: number;
    lastSentTick: number;
    attempts: number;
}

export async function fastKillAndLoot(q: any, opts: FastKillAndLootOptions): Promise<void> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const deadline = tickNow() + (opts.maxTicks ?? 3000);
    const drainDeadline = deadline + 30;
    const prayerMode = opts.prayerMode ?? 'flick';
    const flicker = opts.prayerIndex !== undefined && prayerMode === 'flick'
        ? createPrayerFlicker(opts.prayerIndex)
        : null;
    const solidPrayerIndex = opts.prayerIndex !== undefined && prayerMode === 'solid'
        ? opts.prayerIndex
        : undefined;
    const off = typeof q.s?.onTick === 'function'
        ? q.s.onTick(() => opts.guard.observe(q.st?.(), tickNow()))
        : () => {};
    let currentTargetIndex = -1;
    let lastAttackTick = -100;
    let targetAssignedTick = -100;
    let lastCombatProgressTick = -100;
    let targetLastHp = Infinity;
    let targetLastCombatXp = -1;
    let targetDamagedByMe = false;
    let lastTargetDist = 99;
    let untargetedTicks = 0;
    const activeLootRef: { cur: ActiveLootState | null } = { cur: null };
    const badLootUntil = new Map<string, number>();
    const busyNpcUntil = new Map<number, number>();
    const damagedTargetIndices = new Set<number>();
    const msgCursor = (m: any): number =>
        typeof m?.observationId === 'number'
            ? m.observationId
            : (typeof m?.tick === 'number' ? m.tick : -1);
    const maxMsgCursor = (st: any): number => {
        let max = -1;
        for (const m of st?.gameMessages ?? []) {
            const c = msgCursor(m);
            if (c > max) max = c;
        }
        return max;
    };
    const evtCursor = (e: any): number =>
        typeof e?.observationId === 'number'
            ? e.observationId
            : (typeof e?.tick === 'number' ? e.tick : -1);
    const maxCombatEventCursor = (st: any): number => {
        let max = -1;
        for (const e of st?.combatEvents ?? []) {
            const c = evtCursor(e);
            if (c > max) max = c;
        }
        return max;
    };
    let lastAttackMsgCursor = maxMsgCursor(q.st?.());
    let lastContestedMsgCursor = lastAttackMsgCursor;
    let lastCombatEventCursor = maxCombatEventCursor(q.st?.());
    const totalCombatXp = (st: any): number => {
        const skills: any[] = Array.isArray(st?.skills) ? st.skills : [];
        let sum = 0;
        for (const s of skills) {
            if (s && /^(attack|strength|defence|hitpoints|ranged|magic)$/i.test(s.name ?? '')) {
                sum += Number(s.experience ?? s.rawExperience ?? s.xp ?? 0);
            }
        }
        return sum;
    };

    try {
        while (!opts.done() && tickNow() < drainDeadline) {
            if (typeof q.guard === 'function') await q.guard(opts.label);
            if (opts.done()) break;

            const now = tickNow();
            const inDrainPhase = now >= deadline;
            const budget = new TickInputBudget(() => tickNow(), USER_EVENT_CAP);
            const st0 = q.st?.();
            if (((st0?.dialog?.isOpen && !st0?.trade?.isOpen) || st0?.modalOpen) && budget.consume(1)) {
                await q.s.direct({ type: 'closeModal', reason: `SDK ${opts.label} closeModal` }).catch(() => {});
            }

            opts.guard.observe(q.st?.(), now);
            if (opts.onBeforeTick && !inDrainPhase) {
                await opts.onBeforeTick(budget);
                if (opts.done()) break;
            }

            const excludeKeys = new Set<string>();
            for (const [k, until] of badLootUntil.entries()) {
                if (until > now) excludeKeys.add(k);
                else badLootUntil.delete(k);
            }

            const stLoot = q.st?.();
            const lootPlan = buildEffectiveLootPlan(stLoot?.inventory, opts.lootIds, opts.stackableIds, opts);
            const primaryLoot = opts.guard.findSafeLoot(stLoot, lootPlan.primaryIds, now, {
                maxDistance: opts.maxLootDist ?? 12,
                stackableIds: lootPlan.stackableIds,
                excludeKeys,
            });
            const bonusLoot =
                !primaryLoot && lootPlan.bonusIds.length > 0
                    ? opts.guard.findSafeLoot(stLoot, lootPlan.bonusIds, now, {
                          maxDistance: Math.min(opts.maxLootDist ?? 12, 10),
                          stackableIds: lootPlan.stackableIds,
                          excludeKeys,
                      })
                    : undefined;
            const loot = primaryLoot ?? bonusLoot;

            // Finish an already-engaged living target before running off for loot unless
            // we are in drain/done or the prior kill drop is nearing public/despawn expiry.
            const selfSlotPre = resolveSelfSlot(stLoot, q.s?.client);
            const curPre = currentTargetIndex >= 0
                ? (stLoot?.nearbyNpcs ?? []).find((n: any) => n.index === currentTargetIndex)
                : undefined;
            const activelyKillingCur =
                !!curPre &&
                curPre.hp !== 0 &&
                !isNpcTargetingOtherPlayer(stLoot, curPre, selfSlotPre) &&
                (targetDamagedByMe || isNpcTargetingMe(stLoot, curPre, selfSlotPre));
            const lootAge = loot && typeof opts.guard.lootAgeTicks === 'function'
                ? opts.guard.lootAgeTicks(stLoot, loot, now)
                : 0;
            const allowLootNow = !activelyKillingCur || inDrainPhase || opts.done() || lootAge >= 60;
            if (inDrainPhase && !loot && !activelyKillingCur) break;

            let skipCombatForLoot = false;
            if (loot && allowLootNow && canFitGroundItem(stLoot, loot, lootPlan.stackableIds.has(loot.id))) {
                const lootKey = `${loot.id}:${loot.x}:${loot.z}`;
                const px = stLoot?.player?.worldX ?? stLoot?.player?.x;
                const pz = stLoot?.player?.worldZ ?? stLoot?.player?.z;
                const distNow =
                    typeof px === 'number' && typeof pz === 'number'
                        ? Math.max(Math.abs(px - loot.x), Math.abs(pz - loot.z))
                        : (loot.distance ?? 1);
                const targetingAnyNpc =
                    stLoot?.player?.combat?.targetType === 'npc' && (stLoot.player.combat.targetIndex ?? -1) >= 0;

                // OpObjHandler and OpNpcHandler overwrite the same player engine interaction slot;
                // never emit interactNpc or walkTo on a loot tick or while approaching active loot.
                skipCombatForLoot = true;
                currentTargetIndex = -1;

                const curLoot = activeLootRef.cur;
                if (curLoot && curLoot.key === lootKey) {
                    const maxTransitTicks = Math.min(8, Math.max(2, distNow + 2));
                    const movingCloser =
                        distNow > 0 &&
                        distNow < curLoot.lastDist &&
                        !targetingAnyNpc &&
                        now - curLoot.lastSentTick < maxTransitTicks;
                    if (movingCloser) {
                        curLoot.lastDist = distNow;
                    } else if (curLoot.attempts >= 8) {
                        badLootUntil.set(lootKey, now + 60);
                        activeLootRef.cur = null;
                        skipCombatForLoot = false;
                    } else if (budget.consume(1)) {
                        await q.s.direct({
                            type: 'pickupItem',
                            x: loot.x,
                            z: loot.z,
                            itemId: loot.id,
                            reason: `SDK ${opts.label} own-kill loot`,
                        }).catch(() => {});
                        curLoot.attempts += 1;
                        curLoot.lastDist = distNow;
                        curLoot.lastSentTick = now;
                    }
                } else if (budget.consume(1)) {
                    await q.s.direct({
                        type: 'pickupItem',
                        x: loot.x,
                        z: loot.z,
                        itemId: loot.id,
                        reason: `SDK ${opts.label} own-kill loot`,
                    }).catch(() => {});
                    activeLootRef.cur = {
                        key: lootKey,
                        id: loot.id,
                        x: loot.x,
                        z: loot.z,
                        lastDist: distNow,
                        lastSentTick: now,
                        attempts: 1,
                    };
                }
            } else {
                activeLootRef.cur = null;
            }

            let target: any;
            let hasThreat = false;
            if (!skipCombatForLoot && !opts.done() && (!inDrainPhase || activelyKillingCur)) {
                const st = q.st?.();
                const npcs: any[] = st?.nearbyNpcs ?? [];
                const selfSlot = resolveSelfSlot(st, q.s?.client);
                const combatXpNow = totalCombatXp(st);
                let cur = currentTargetIndex >= 0 ? npcs.find((n: any) => n.index === currentTargetIndex) : undefined;
                let hitEventOnCur = false;
                let maxEvtSeen = lastCombatEventCursor;
                for (const e of st?.combatEvents ?? []) {
                    const ec = evtCursor(e);
                    if (ec > maxEvtSeen) maxEvtSeen = ec;
                    if (cur && ec > lastCombatEventCursor && e?.targetType === 'npc' && e?.targetIndex === cur.index && (e?.type === 'damage_dealt' || e?.type === 'damage_taken')) {
                        hitEventOnCur = true;
                    }
                }
                lastCombatEventCursor = maxEvtSeen;

                let curTargetingMe = false;
                let meTargetingCur = false;
                if (cur && cur.hp !== 0) {
                    const curHp = typeof cur.hp === 'number' ? cur.hp : targetLastHp;
                    meTargetingCur = isPlayerTargetingNpc(st, cur.index);
                    curTargetingMe = isNpcTargetingMe(st, cur, selfSlot);
                    const hpDropped = curHp < targetLastHp;
                    const xpRose = combatXpNow > targetLastCombatXp;
                    const curDist = cur.distance ?? lastTargetDist;
                    const swingAnim = (st?.player?.animId ?? -1) > 0 && curDist <= 2;
                    const approaching = !targetDamagedByMe && curDist < lastTargetDist;
                    if (hpDropped || xpRose || curTargetingMe || hitEventOnCur) {
                        targetDamagedByMe = true;
                        damagedTargetIndices.add(cur.index);
                        lastCombatProgressTick = now;
                        targetAssignedTick = now;
                    } else if (swingAnim || approaching) {
                        lastCombatProgressTick = now;
                    }
                    targetLastHp = Math.min(targetLastHp, curHp);
                    targetLastCombatXp = Math.max(targetLastCombatXp, combatXpNow);
                    lastTargetDist = curDist;
                    untargetedTicks = meTargetingCur ? 0 : untargetedTicks + 1;
                } else {
                    untargetedTicks = 0;
                }

                for (const m of st?.gameMessages ?? []) {
                    const cursor = msgCursor(m);
                    if (cursor < 0 || cursor <= lastAttackMsgCursor || cursor <= lastContestedMsgCursor) continue;
                    const text = String(m?.text ?? '');
                    if (/someone else is fighting that/i.test(text)) {
                        lastContestedMsgCursor = cursor;
                        if (cur && cur.hp !== 0 && !curTargetingMe) {
                            busyNpcUntil.set(cur.index, now + 20);
                            damagedTargetIndices.delete(cur.index);
                            currentTargetIndex = -1;
                            targetAssignedTick = -100;
                            lastCombatProgressTick = -100;
                            targetDamagedByMe = false;
                            untargetedTicks = 0;
                            cur = undefined;
                        }
                    } else if (/i'?m already under attack/i.test(text)) {
                        lastContestedMsgCursor = cursor;
                        if (cur && !curTargetingMe) {
                            currentTargetIndex = -1;
                            targetAssignedTick = -100;
                            lastCombatProgressTick = -100;
                            targetDamagedByMe = false;
                            untargetedTicks = 0;
                            cur = undefined;
                        }
                    }
                }
                if (cur && cur.hp !== 0 && !targetDamagedByMe && !meTargetingCur && now - lastAttackTick >= 2 && isNpcTargetingOtherPlayer(st, cur, selfSlot)) {
                    busyNpcUntil.set(cur.index, now + 12);
                    damagedTargetIndices.delete(cur.index);
                    currentTargetIndex = -1;
                    targetAssignedTick = -100;
                    lastCombatProgressTick = -100;
                    targetDamagedByMe = false;
                    untargetedTicks = 0;
                    cur = undefined;
                }
                const stallLimit = (targetDamagedByMe || curTargetingMe) ? 28 : 10;
                if (cur && cur.hp !== 0 && targetAssignedTick >= 0 && now - lastCombatProgressTick >= stallLimit) {
                    busyNpcUntil.set(cur.index, now + 35);
                    damagedTargetIndices.delete(cur.index);
                    currentTargetIndex = -1;
                    targetAssignedTick = -100;
                    lastCombatProgressTick = -100;
                    targetDamagedByMe = false;
                    untargetedTicks = 0;
                    cur = undefined;
                }
                if (cur && cur.hp !== 0) {
                    opts.guard.noteAttacked(st, cur, now);
                    hasThreat = true;
                }
                const curDeadOrGone = !cur || cur.hp === 0;
                if (curDeadOrGone && currentTargetIndex >= 0) {
                    damagedTargetIndices.delete(currentTargetIndex);
                    currentTargetIndex = -1;
                    targetDamagedByMe = false;
                    untargetedTicks = 0;
                }
                const needReattack =
                    !curDeadOrGone &&
                    !isPlayerTargetingNpc(st, cur.index) &&
                    now - lastAttackTick >= 2 &&
                    (untargetedTicks >= 2 || now - lastAttackTick >= 3);
                if ((curDeadOrGone && !inDrainPhase) || needReattack) {
                    for (const [idx, until] of busyNpcUntil.entries()) {
                        if (until <= now) busyNpcUntil.delete(idx);
                    }
                    const candidates = npcs
                        .filter((n: any) =>
                            n.hp !== 0 &&
                            n.reachable !== false &&
                            (busyNpcUntil.get(n.index) ?? 0) <= now &&
                            !isNpcTargetingOtherPlayer(st, n, selfSlot) &&
                            opts.npcFilter(n),
                        )
                        .sort((a: any, b: any) => {
                            const rank = (n: any) =>
                                isNpcTargetingMe(st, n, selfSlot)
                                    ? 0
                                    : damagedTargetIndices.has(n.index)
                                        ? 1
                                        : !n.inCombat
                                            ? 2
                                            : 3;
                            const aRank = rank(a);
                            const bRank = rank(b);
                            if (aRank !== bRank) return aRank - bRank;
                            return (a.distance ?? 99) - (b.distance ?? 99);
                        });
                    target = curDeadOrGone ? candidates[0] : cur;
                    if (target && budget.consume(1)) {
                        if (currentTargetIndex !== target.index) {
                            targetAssignedTick = now;
                            lastCombatProgressTick = now;
                            targetLastHp = typeof target.hp === 'number' ? target.hp : Infinity;
                            targetLastCombatXp = combatXpNow;
                            targetDamagedByMe = damagedTargetIndices.has(target.index);
                            lastTargetDist = target.distance ?? 99;
                            untargetedTicks = 0;
                        }
                        currentTargetIndex = target.index;
                        lastAttackTick = now;
                        lastAttackMsgCursor = Math.max(lastAttackMsgCursor, maxMsgCursor(st));
                        hasThreat = true;
                        opts.guard.noteAttacked(st, target, now);
                        const op = findAttackOp(target) ?? 2;
                        await q.s.direct({
                            type: 'interactNpc',
                            npcIndex: target.index,
                            optionIndex: op,
                            reason: `SDK ${opts.label} chain attack`,
                        }).catch(() => {});
                    } else if (!target && curDeadOrGone && opts.recenter && !q.near?.(opts.recenter.x, opts.recenter.z, opts.recenter.radius ?? 6)) {
                        if (flicker) await flicker.tick(q, false);
                        if (typeof q.walk === 'function') {
                            await q.walk(`${opts.label} recenter`, [{ x: opts.recenter.x, z: opts.recenter.z, tol: 2 }]);
                        }
                    }
                }
            }

            if (flicker) {
                await flicker.tick(q, hasThreat || skipCombatForLoot);
            } else if (solidPrayerIndex !== undefined) {
                const stP = q.st?.();
                const pts = stP?.prayers?.prayerPoints ?? 0;
                const active = !!stP?.prayers?.activePrayers?.[solidPrayerIndex];
                if (pts > 0 && !active && !opts.done() && budget.consume(1)) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex: solidPrayerIndex, reason: 'SDK solid prayer on' }).catch(() => {});
                }
            }
            if (opts.done()) break;
            await waitTicks(q.s, 1);
        }
    } finally {
        if (flicker) {
            await flicker.tick(q, false).catch(() => {});
        } else if (solidPrayerIndex !== undefined) {
            const activeEnd = !!q.st?.()?.prayers?.activePrayers?.[solidPrayerIndex];
            if (activeEnd) {
                await q.s.direct({ type: 'togglePrayer', prayerIndex: solidPrayerIndex, reason: 'SDK solid prayer off' }).catch(() => {});
            }
        }
        off();
    }
}

export interface FastThreeTickFishOptions {
    rawId: number;
    targetCount: number;
    spotOpRe: RegExp;
    family: 'same' | 'delayed';
    dropId?: number;
    spotWalkPoints?: readonly { x: number; z: number }[];
    stop?: () => boolean;
    maxTicks?: number;
    fallbackCatchSharks?: boolean;
}

/**
 * 3-tick fishing using `threeTickCutCycle` (matching `FISH_KNIFE_RESET` cadence)
 * whenever `Knife (946)` and normal `Logs (1511)` are in inventory; falls back cleanly
 * to `catchSharks` (`rawId === 383`) or direct spot clicks if knife/logs are absent.
 */
export async function fastThreeTickFish(q: any, opts: FastThreeTickFishOptions): Promise<void> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const deadline = tickNow() + (opts.maxTicks ?? 1800);
    const anchors = opts.spotWalkPoints?.length ? opts.spotWalkPoints : [];
    let anchorIdx = 0;

    while (q.cnt(opts.rawId) < opts.targetCount && (q.inv?.()?.length ?? 0) < 28 && tickNow() < deadline && !(opts.stop?.())) {
        if (typeof q.guard === 'function') await q.guard('fastThreeTickFish');
        if (opts.fallbackCatchSharks && opts.rawId === 383 && (!q.has?.(KNIFE) || !q.has?.(NORMAL_LOGS))) {
            const rem = Math.min(27, opts.targetCount - q.cnt(opts.rawId));
            if (rem > 0) {
                if (anchors.length > 0 && typeof q.walk === 'function') {
                    const pt = anchors[anchorIdx % anchors.length]!;
                    anchorIdx++;
                    await q.walk('fast fish anchor', [{ x: pt.x, z: pt.z, tol: 2 }]);
                }
                await catchSharks(
                    q.s,
                    rem,
                    () => Boolean(opts.stop?.()) || (q.hp?.() ?? 1) <= 0 || tickNow() >= deadline,
                    400,
                ).catch(() => {});
            }
            continue;
        }

        const spot = (q.st?.()?.nearbyNpcs ?? [])
            .filter((n: any) => /^fishing spot$/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some((o: any) => opts.spotOpRe.test(o.text ?? '')))
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (!spot) {
            if (anchors.length > 0 && typeof q.walk === 'function') {
                const pt = anchors[anchorIdx % anchors.length]!;
                anchorIdx++;
                await q.walk('find fish spot', [{ x: pt.x, z: pt.z, tol: 2 }]);
            } else {
                await waitTicks(q.s, 1);
            }
            continue;
        }
        const px = q.pos?.()?.worldX ?? q.st?.()?.player?.worldX ?? 0;
        const pz = q.pos?.()?.worldZ ?? q.st?.()?.player?.worldZ ?? 0;
        const cheb = Math.max(Math.abs(px - spot.x), Math.abs(pz - spot.z));
        if (cheb > 1) {
            if (typeof q.walk === 'function') {
                await q.walk('approach fish spot', [{ x: spot.x, z: spot.z, tol: 1 }]);
            } else {
                await q.s.direct({ type: 'walkTo', x: spot.x, z: spot.z, running: true, reason: 'SDK fish walk' });
                await waitTicks(q.s, 1);
            }
            continue;
        }
        const op = spot.optionsWithIndex.find((o: any) => opts.spotOpRe.test(o.text ?? ''))?.opIndex ?? 1;
        if (q.has?.(KNIFE) && q.has?.(NORMAL_LOGS)) {
            await threeTickCutCycle(q, {
                family: opts.family,
                knifeId: KNIFE,
                logId: NORMAL_LOGS,
                dropId: opts.dropId,
                interact: () => {
                    const liveSpot = (q.st?.()?.nearbyNpcs ?? []).find((n: any) => n.index === spot.index);
                    const curPx = q.pos?.()?.worldX ?? q.st?.()?.player?.worldX ?? 0;
                    const curPz = q.pos?.()?.worldZ ?? q.st?.()?.player?.worldZ ?? 0;
                    if (!liveSpot || Math.max(Math.abs(curPx - liveSpot.x), Math.abs(curPz - liveSpot.z)) > 1) {
                        return Promise.resolve();
                    }
                    return q.s.direct({ type: 'interactNpc', npcIndex: liveSpot.index, optionIndex: op, reason: 'SDK 3t fish' });
                },
            });
        } else {
            const before = q.cnt(opts.rawId);
            const sx = spot.x;
            const sz = spot.z;
            await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: 'SDK fish' });
            await q.waitUntil(() => {
                if (q.cnt(opts.rawId) > before || tickNow() >= deadline || opts.stop?.()) return true;
                const liveSpot = (q.st?.()?.nearbyNpcs ?? []).find((n: any) => n.index === spot.index);
                if (!liveSpot || liveSpot.x !== sx || liveSpot.z !== sz) return true;
                const curPx = q.pos?.()?.worldX ?? q.st?.()?.player?.worldX ?? 0;
                const curPz = q.pos?.()?.worldZ ?? q.st?.()?.player?.worldZ ?? 0;
                return Math.max(Math.abs(curPx - liveSpot.x), Math.abs(curPz - liveSpot.z)) > 1;
            }, 24);
        }
    }
}

export interface FastCookRangeOptions {
    leaveRaw?: number;
    stop?: () => boolean;
    maxTicks?: number;
    label?: string;
}

/**
 * Rapid single-item range cooking that clears level-up modals in the same tick as
 * `useItemOnLoc` and resumes immediately on the exact tick a fish cooks or burns.
 */
export async function fastCookRange(
    q: any,
    rawId: number,
    rangePos: { x: number; z: number },
    opts: FastCookRangeOptions = {},
): Promise<void> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const leaveRaw = opts.leaveRaw ?? 0;
    const deadline = tickNow() + (opts.maxTicks ?? 1200);

    while (q.cnt(rawId) > leaveRaw && tickNow() < deadline && !(opts.stop?.())) {
        if (typeof q.guard === 'function') await q.guard(opts.label ?? 'fastCookRange');
        if (opts.stop?.()) break;
        const range = q.findLoc?.((l: any) =>
            /range/i.test(l.name ?? '')
            && Math.abs(l.x - rangePos.x) <= 2
            && Math.abs(l.z - rangePos.z) <= 2,
        );
        const item = (q.inv?.() ?? []).find((i: any) => i.id === rawId);
        if (!range || !item) {
            await waitTicks(q.s, 1);
            continue;
        }
        const before = q.cnt(rawId);
        const st = q.st?.();
        if (st?.dialog?.isOpen || st?.modalOpen || q.dialogOpen?.()) {
            await q.s.direct({ type: 'closeModal', reason: 'SDK fastCook modal' }).catch(() => {});
        }
        const t0 = tickNow();
        await q.s.direct({
            type: 'useItemOnLoc',
            itemSlot: item.slot,
            x: range.x,
            z: range.z,
            locId: range.id,
            reason: `SDK ${opts.label ?? 'fastCookRange'}`,
        });
        await q.waitUntil(
            () => tickNow() > t0 && (q.cnt(rawId) < before || Boolean(q.dialogOpen?.()) || Boolean(opts.stop?.()) || tickNow() >= deadline),
            6,
        );
    }
}

export interface FastThieveKnightOptions {
    targetGp?: number;
    done?: () => boolean;
    knightArea: { x: number; z: number };
    foodIds: readonly number[];
    npcRe?: RegExp;
    eatAt?: number;
    criticalHp?: number;
    onNeedFood?: () => Promise<boolean | void> | void;
    maxTicks?: number;
}

const ZERO_DELAY_FOOD_IDS = new Set([3144]); // Cooked karambwan ($skill_delay = null in consume.rs2)

/**
 * 2-tick pickpocket loop on Ardougne Knights (or matching NPC) using non-blocking
 * `interactNpc`, 8t stun tracking (`thieving.rs2:48-51`), `+3t` stun-extend eat guard
 * (`consume.rs2:130`), and `stunnedUntil-1` queued pickpocket (`pickpocket.rs2:134`).
 */
export async function fastThieveKnight(q: any, opts: FastThieveKnightOptions): Promise<void> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const deadline = tickNow() + (opts.maxTicks ?? 3000);
    const eatAt = opts.eatAt ?? 35;
    const criticalHp = opts.criticalHp ?? 18;
    const npcRe = opts.npcRe ?? /^knight of ardougne$/i;
    const isDone = opts.done ?? (() => q.cnt(995) >= (opts.targetGp ?? 0));
    let lastEatTick = -10;
    let stunnedUntilTick = -10;
    let lastStunObsId = -1;
    let seenStunNoObs = 0;
    const unreachableUntilByIndex = new Map<number, number>();
    const openBlockingDoor = async (st: any): Promise<boolean> => {
        const dp = st?.player;
        const closedDoor = (st?.nearbyLocs ?? [])
            .filter((l: any) => {
                if (!l || l.reachable === false) return false;
                const dist = typeof l.distance === 'number'
                    ? l.distance
                    : (dp && typeof l.x === 'number' && typeof l.z === 'number'
                        ? Math.max(Math.abs(l.x - dp.worldX), Math.abs(l.z - dp.worldZ))
                        : 99);
                if (dist > 3) return false;
                const ops: any[] = l.optionsWithIndex ?? [];
                const hasOpenOp = ops.some((o: any) => /^(open|walk-?through)$/i.test((o?.text ?? '').trim()));
                if (!hasOpenOp) return false;
                const isDoorName = /door|gate|barrier|portal|entrance|exit/i.test(l.name ?? '');
                const isWalkThrough = ops.some((o: any) => /^walk-?through$/i.test((o?.text ?? '').trim()));
                return isDoorName || isWalkThrough;
            })
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (!closedDoor) return false;
        const openOp = (closedDoor.optionsWithIndex ?? [])
            .find((o: any) => /^(open|walk-?through)$/i.test((o?.text ?? '').trim()))?.opIndex ?? 1;
        await q.s.direct({ type: 'interactLoc', x: closedDoor.x, z: closedDoor.z, locId: closedDoor.id, optionIndex: openOp, reason: 'SDK thieve open door' }).catch(() => {});
        await waitTicks(q.s, 1);
        return true;
    };

    const observeStunMessages = (st: any, now: number) => {
        const msgs: any[] = st?.gameMessages ?? [];
        if (msgs.length < seenStunNoObs) seenStunNoObs = 0;
        let noObsIdx = 0;
        for (const m of msgs) {
            const text = String(m?.text ?? '');
            if (typeof m?.observationId === 'number') {
                if (m.observationId <= lastStunObsId) continue;
                lastStunObsId = m.observationId;
            } else {
                const idx = noObsIdx++;
                if (idx < seenStunNoObs) continue;
                seenStunNoObs = idx + 1;
            }
            if (/you've been stunned/i.test(text)) {
                const msgTick = typeof m?.tick === 'number' ? m.tick : now;
                stunnedUntilTick = Math.max(stunnedUntilTick, msgTick + 8);
            }
        }
    };

    while (!isDone() && tickNow() < deadline) {
        if (typeof q.guard === 'function') await q.guard('fastThieveKnight');
        const st = q.st?.();
        const now = tickNow();
        observeStunMessages(st, now);

        if ((st?.dialog?.isOpen && !st?.trade?.isOpen) || st?.modalOpen) {
            await q.s.direct({ type: 'closeModal', reason: 'SDK thieve modal' }).catch(() => {});
        }
        const hasFood = opts.foodIds.some(id => q.has?.(id));
        const hpNow = q.hp?.() ?? 99;
        if (hpNow <= eatAt) {
            if (!hasFood) {
                if (opts.onNeedFood) {
                    await opts.onNeedFood();
                    continue;
                }
                break;
            }
            const invRows: any[] = q.inv?.() ?? [];
            const zeroDelayFood = opts.foodIds
                .filter(id => ZERO_DELAY_FOOD_IDS.has(id))
                .map(id => invRows.find((i: any) => i.id === id))
                .find(Boolean);
            const canNormalEat = shouldEatWithoutStunExtend(hpNow, eatAt, now, Math.max(lastEatTick, stunnedUntilTick), criticalHp);
            const food = zeroDelayFood ?? (canNormalEat ? opts.foodIds.map(id => invRows.find((i: any) => i.id === id)).find(Boolean) : undefined);
            if (food) {
                const op = (food.optionsWithIndex ?? []).find((o: any) => /^eat$/i.test(o.text ?? ''))?.opIndex ?? 1;
                await q.s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: op, reason: 'SDK thieve eat' });
                if (!ZERO_DELAY_FOOD_IDS.has(food.id)) {
                    lastEatTick = now;
                }
                await waitTicks(q.s, 1);
                continue;
            }
        }

        if (now < stunnedUntilTick - 1) {
            await waitTicks(q.s, 1);
            continue;
        }

        const qNpc = q.npc?.(npcRe);
        const k = (qNpc && qNpc.hp !== 0 && qNpc.reachable !== false && (unreachableUntilByIndex.get(qNpc.index) ?? 0) <= now)
            ? qNpc
            : (st?.nearbyNpcs ?? [])
                .filter((n: any) =>
                    npcRe.test(n.name ?? '') &&
                    n.hp !== 0 &&
                    n.reachable !== false &&
                    (unreachableUntilByIndex.get(n.index) ?? 0) <= now)
                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (!k) {
            if (await openBlockingDoor(st)) continue;
            if (typeof q.walk === 'function') {
                await q.walk('find knight', [{ x: opts.knightArea.x, z: opts.knightArea.z, tol: 2 }]);
            } else {
                await waitTicks(q.s, 1);
            }
            continue;
        }
        const pickOp = (k.optionsWithIndex ?? []).find((o: any) => /pickpocket/i.test(o.text ?? ''))?.opIndex ?? 3;
        const pickRes: any = await q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: pickOp, reason: 'SDK fast 2t pickpocket' }).catch((e: any) => ({ success: false, message: String(e) }));
        const pickMsg = String(pickRes?.reason ?? pickRes?.message ?? '');
        if (pickRes?.success === false || /cant_reach|no route|can't reach/i.test(pickMsg)) {
            unreachableUntilByIndex.set(k.index, now + 10);
            if (await openBlockingDoor(st)) continue;
            await waitTicks(q.s, 1);
            continue;
        }
        await waitTicks(q.s, 2);
    }
}

export interface FastMineRockOptions {
    label: string;
    rockFilter: (loc: any) => boolean;
    done: () => boolean;
    oreId?: number;
    dropOre?: boolean;
    maxTicks?: number;
    waitTicksPerSwing?: number;
}

/**
 * Tick-optimal mining helper: skips Knife-reset when `Rune pickaxe (1275)` is owned
 * (`pickaxes.obj:198` `mining_rate=2` is already native 3t), runs 3-tick delayed knife
 * reset for slower pickaxes when `Knife (946)` + `Logs (1511)` are carried at `cheb <= 1`,
 * otherwise dispatches non-blocking `interactLoc` and reacts on ore gain or depletion.
 */
export async function fastMineRock(q: any, opts: FastMineRockOptions): Promise<void> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const deadline = tickNow() + (opts.maxTicks ?? 1200);
    const swingWait = opts.waitTicksPerSwing ?? 12;

    while (!opts.done() && tickNow() < deadline) {
        if (typeof q.guard === 'function') await q.guard(opts.label);
        const st = q.st?.();
        if ((st?.dialog?.isOpen && !st?.trade?.isOpen) || st?.modalOpen || q.dialogOpen?.()) {
            await q.s.direct({ type: 'closeModal', reason: `SDK ${opts.label} modal` }).catch(() => {});
        }
        const rock = (st?.nearbyLocs ?? [])
            .filter((l: any) => l.reachable !== false && opts.rockFilter(l))
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (!rock) {
            await waitTicks(q.s, 1);
            continue;
        }
        const mineOp = (rock.optionsWithIndex ?? []).find((o: any) => /^mine$/i.test(o.text ?? ''))?.opIndex ?? 1;
        const px = q.pos?.()?.worldX ?? st?.player?.worldX ?? 0;
        const pz = q.pos?.()?.worldZ ?? st?.player?.worldZ ?? 0;
        const cheb = Math.max(Math.abs(px - rock.x), Math.abs(pz - rock.z));
        const hasRunePick = (st?.equipment ?? []).some((e: any) => e?.id === 1275)
            || !!q.has?.(1275)
            || (q.inv?.() ?? []).some((i: any) => i?.id === 1275);
        if (!hasRunePick && cheb <= 1 && q.has?.(KNIFE) && q.has?.(NORMAL_LOGS)) {
            await threeTickCutCycle(q, {
                family: 'delayed',
                dropId: opts.dropOre && opts.oreId !== undefined && q.cnt(opts.oreId) > 0 ? opts.oreId : undefined,
                interact: () => q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: mineOp, reason: `SDK 3t ${opts.label}` }),
            });
            continue;
        }
        const xpBefore = typeof q.xp === 'function' ? q.xp('Mining') : 0;
        const oreBefore = opts.oreId !== undefined ? q.cnt(opts.oreId) : 0;
        await q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: mineOp, reason: `SDK ${opts.label}` });
        await q.waitUntil(() => {
            if (opts.done()) return true;
            if (typeof q.xp === 'function' && q.xp('Mining') > xpBefore) return true;
            if (opts.oreId !== undefined && q.cnt(opts.oreId) > oreBefore) return true;
            return !(q.st?.()?.nearbyLocs ?? []).some((l: any) => l.x === rock.x && l.z === rock.z && l.id === rock.id);
        }, swingWait);
    }
}

// ============================================================================
// 3. Zero-Backtrack Shop/Door Fallbacks & 4. BiS Gear Selection
// ============================================================================

/**
 * Opens an NPC shop cleanly, opening any closed nearby door first so closed
 * shop doors (e.g. Rommik at 2946,3205) never cause `Shopkeeper not found`.
 */
export async function openShopResilient(
    q: any,
    npcPattern: RegExp,
    doorCoord?: { x: number; z: number },
): Promise<boolean> {
    if (q.st?.()?.shop?.isOpen) return true;
    const tryOpen = async () => {
        const res = await q.s.bot.openShop(npcPattern).catch(() => ({ success: false }));
        if (res?.success || q.st?.()?.shop?.isOpen) {
            await q.waitUntil(() => !!q.st?.()?.shop?.isOpen, 15);
            return !!q.st?.()?.shop?.isOpen;
        }
        return false;
    };

    if (await tryOpen()) return true;

    const locs: any[] = q.st?.()?.nearbyLocs ?? [];
    const door = locs.find((l: any) =>
        l
        && /door|gate/i.test(l.name ?? '')
        && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text ?? ''))
        && (!doorCoord || Math.max(Math.abs(l.x - doorCoord.x), Math.abs(l.z - doorCoord.z)) <= 3));
    if (door) {
        const op = door.optionsWithIndex.find((o: any) => /^open$/i.test(o.text)).opIndex;
        await q.s.direct({ type: 'interactLoc', x: door.x, z: door.z, locId: door.id, optionIndex: op, reason: 'SDK open shop door' }).catch(() => {});
        await waitTicks(q.s, 2);
        if (await tryOpen()) return true;
    }
    return false;
}

export interface FallbackShopStop {
    npc: RegExp;
    door?: { x: number; z: number };
    walkTo?: () => Promise<void>;
}

/**
 * Buys target items across an ordered fallback chain of shops until every
 * target meets `wantTotal` or all shops are exhausted, never throwing on `stock=0`.
 */
export async function buyAcrossShopsFallback(
    q: any,
    shops: readonly FallbackShopStop[],
    targets: readonly ShopBuyTarget[],
): Promise<Record<number, number>> {
    const totals: Record<number, number> = {};
    for (const t of targets) totals[t.id] = 0;

    const remainingTargets = () => targets.filter(t => {
        const stackable = t.stackable ?? true;
        const worn = (q.st?.()?.equipment ?? []).some((e: any) => e?.id === t.id);
        const held = stackable ? q.cnt(t.id) : ((worn || q.has(t.id)) ? 1 : 0);
        return held < t.wantTotal;
    });

    for (const shop of shops) {
        const rem = remainingTargets();
        if (rem.length === 0) break;
        if (rem.every(t => isShopItemDrained(shop.npc, t.id))) continue;
        if (shop.walkTo) await shop.walkTo();
        const opened = await openShopResilient(q, shop.npc, shop.door);
        if (!opened) continue;
        const got = await buyShopResilient(q, shop.npc, rem, { doorCoord: shop.door });
        for (const [idStr, count] of Object.entries(got)) {
            const id = Number(idStr);
            totals[id] = (totals[id] ?? 0) + count;
        }
    }
    return totals;
}

/**
 * Equips the highest-priority owned item from `priorityIds` (whether already
 * worn or sitting in inventory). Returns the equipped item ID or null.
 */
export async function equipBestOwned(q: any, priorityIds: readonly number[]): Promise<number | null> {
    const isWorn = (targetId: number): boolean =>
        (q.s?.sdk?.getEquipment?.() ?? q.st?.()?.equipment ?? []).some((e: any) => e?.id === targetId);
    for (const id of priorityIds) {
        if (isWorn(id)) return id;
        if (!(q.inv?.() ?? []).some((i: any) => i.id === id)) continue;
        for (let attempt = 0; attempt < 4; attempt++) {
            if (q.dialogOpen?.()) {
                await q.s.direct({ type: 'closeModal', reason: 'SDK equip close dialog' }).catch(() => {});
            }
            const item = (q.inv?.() ?? []).find((i: any) => i.id === id);
            if (!item) return isWorn(id) ? id : null;
            const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text ?? ''))?.opIndex ?? 2;
            await q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: `SDK equip BiS ${id}` });
            await waitTicks(q.s, 1);
            if (isWorn(id)) return id;
        }
    }
    return null;
}

/**
 * Checks whether the local player is currently targeting the given NPC index
 * via decoded `st.player.combat` (`targetType === 'npc'`, `targetIndex`).
 */
export function isPlayerTargetingNpc(st: any, npcIndex: number): boolean {
    const c = st?.player?.combat;
    return !!(c && c.targetType === 'npc' && c.targetIndex === npcIndex);
}

/**
 * Resolves the local player's server slot index from `client.selfSlot` or `st.player.index`.
 */
export function resolveSelfSlot(st: any, client?: any): number | undefined {
    if (Number.isInteger(client?.selfSlot)) return client.selfSlot;
    if (typeof st?.player?.index === 'number' && st.player.index >= 0) return st.player.index;
    return undefined;
}

/**
 * Checks whether an NPC is targeting another player (never confusing an NPC
 * with `targetIndex === -1` and `inCombat === true` as taken by another player).
 */
export function isNpcTargetingOtherPlayer(st: any, npc: any, selfSlot?: number): boolean {
    if (!npc || isNpcTargetingMe(st, npc, selfSlot)) return false;
    const resolvedSelf = selfSlot ?? resolveSelfSlot(st);
    const isOtherSlot = (slot: number) =>
        Number.isInteger(resolvedSelf)
            ? slot !== resolvedSelf
            : (st?.nearbyPlayers ?? []).some((p: any) => p?.index === slot);
    if (npc.targetType === 'player' && typeof npc.targetIndex === 'number' && npc.targetIndex >= 0) {
        return isOtherSlot(npc.targetIndex);
    }
    if (npc.combatTargetType === 'player' && typeof npc.combatTargetIndex === 'number' && npc.combatTargetIndex >= 0) {
        return Number.isInteger(resolvedSelf) ? npc.combatTargetIndex !== resolvedSelf : true;
    }
    const rawTarget = npc.targetIndex;
    if (typeof rawTarget === 'number' && rawTarget >= 32768) {
        return isOtherSlot(rawTarget - 32768);
    }
    const selfName = st?.player?.name;
    if (typeof npc.index === 'number' && npc.index >= 0) {
        return (st?.nearbyPlayers ?? []).some((p: any) => {
            if (!p || p.combatTargetType !== 'npc' || p.combatTargetIndex !== npc.index) return false;
            if (Number.isInteger(resolvedSelf) && typeof p.index === 'number') {
                return p.index !== resolvedSelf;
            }
            return selfName === undefined || p.name !== selfName;
        });
    }
    return otherTargetedNpcIndices(st).has(npc.index);
}

/**
 * Checks whether an NPC is targeting the local player, supporting both
 * `NearbyNpc.targetIndex` (`faceEntity` packed as `32768 + playerSlot` in Rev-289
 * StateCollector) and any future decoded `targetType === 'player'` shape, while
 * excluding targets held by other visible nearby players.
 */
export function isNpcTargetingMe(st: any, npc: any, selfSlot?: number): boolean {
    if (!npc) return false;
    if (npc.targetType === 'player') {
        if (Number.isInteger(selfSlot)) return npc.targetIndex === selfSlot;
        return !(st?.nearbyPlayers ?? []).some((p: any) => p.index === npc.targetIndex);
    }
    const rawTarget = npc.targetIndex;
    if (typeof rawTarget === 'number' && rawTarget >= 32768) {
        const slot = rawTarget - 32768;
        if (Number.isInteger(selfSlot) && slot !== selfSlot) return false;
        return !(st?.nearbyPlayers ?? []).some((p: any) => p.index === slot);
    }
    return false;
}

const stoppedBuiltInFloors = new WeakSet<object>();
const reattachedHpFloors = new WeakMap<object, HpFloor>();

export function hasActiveSessionHpFloor(s: object): boolean {
    return reattachedHpFloors.has(s) || (!!hpFloorOf(s) && !stoppedBuiltInFloors.has(s));
}

/**
 * Stops or restores HP-floor protection across `sessions` without mutating
 * tracked `packages/core/src/hp-floor.ts`. Calling `toggleSessionHpFloor(true, ...)`
 * after `false` attaches a fresh `startHpFloor` listener when the built-in one
 * was previously stopped.
 */
export function toggleSessionHpFloor<S extends HpFloorSession>(
    enabled: boolean,
    sessions: readonly S[],
    cfgFactory?: (s: S) => HpFloorConfig,
): void {
    process.env.SESSION_HP_FLOOR = enabled ? '1' : '0';
    for (const s of sessions) {
        if (!s) continue;
        if (!enabled) {
            const builtIn = hpFloorOf(s);
            if (builtIn) {
                builtIn.stop();
                stoppedBuiltInFloors.add(s);
            }
            const extra = reattachedHpFloors.get(s);
            if (extra) {
                extra.stop();
                reattachedHpFloors.delete(s);
            }
        } else {
            if (reattachedHpFloors.has(s)) continue;
            const builtIn = hpFloorOf(s);
            if (builtIn && !stoppedBuiltInFloors.has(s)) continue;
            const cfg: HpFloorConfig = cfgFactory
                ? cfgFactory(s)
                : { reserved: () => (s as { questReserved?: Record<number, number> }).questReserved ?? {} };
            const floor = startHpFloor(s, cfg);
            reattachedHpFloors.set(s, floor);
        }
    }
}

export interface SafeTeleOptions {
    tol?: number;
    level?: number;
    allowStaff?: boolean;
    restoreWeapon?: boolean;
    walkFallback?: boolean;
    onFallbackWalk?: () => Promise<boolean | void>;
    required?: boolean;
    legTimeoutTicks?: number;
    maxWalkTicks?: number;
    walkFn?: (to: { x: number; z: number; level: number }, maxTicks: number) => Promise<boolean>;
}

export interface SafeTeleResult {
    ok: boolean;
    mode: 'already_near' | 'teleported' | 'walked' | 'skipped' | 'failed';
    swappedStaffId?: number;
    restoredWeaponId?: number;
    reason?: string;
}

/**
 * Safely casts a standard-spellbook teleport using an elemental staff swap when
 * needed, verifies deep-Wildy / Magic level / Law runes BEFORE swapping,
 * restores any displaced weapon in `finally`, and falls back to a bounded
 * overland walk (or `onFallbackWalk`) without ever calling `q.teleport` when
 * `!q.canCast(comp)`.
 */
export const NO_TELEPORT_CARGO_IDS = [4033, 1842] as const;

export function hasNoTeleportCargo(q: any): boolean {
    const inv: any[] = q?.inv?.() ?? q?.st?.()?.inventory ?? q?.s?.sdk?.getState?.()?.inventory ?? [];
    for (const id of NO_TELEPORT_CARGO_IDS) {
        if (q?.has?.(id)) return true;
        if (inv.some((r: any) => r?.id === id)) return true;
    }
    return false;
}

export async function safeTeleWithStaff(
    q: any,
    label: string,
    comp: string,
    tx: number,
    tz: number,
    opts: SafeTeleOptions = {},
): Promise<SafeTeleResult> {
    const tol = opts.tol ?? 6;
    const targetLevel = opts.level ?? 0;
    const required = opts.required !== false;
    const getState = (): any => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const getInv = (): any[] => q?.inv?.() ?? getState()?.inventory ?? [];
    const getEq = (): any[] => q?.s?.sdk?.getEquipment?.() ?? getState()?.equipment ?? [];
    const cntItem = (id: number): number =>
        typeof q?.cnt === 'function' ? q.cnt(id) : itemCountInState(getState(), id);
    const getPos = (): { worldX: number; worldZ: number; level: number } | undefined => {
        const p = q?.pos?.() ?? getState()?.player;
        if (!p || typeof p.worldX !== 'number' || typeof p.worldZ !== 'number') return undefined;
        return { worldX: p.worldX, worldZ: p.worldZ, level: p.level ?? 0 };
    };
    const getLvl = (): number => (typeof q?.lvl === 'function' ? q.lvl() : (getPos()?.level ?? 0));
    const chebTo = (x: number, z: number): number => {
        const p = getPos();
        if (!p) return Infinity;
        return Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z));
    };
    const nearDest = (t: number): boolean => getLvl() === targetLevel && chebTo(tx, tz) <= t;

    if (nearDest(tol)) {
        return { ok: true, mode: 'already_near' };
    }

    const st0 = getState();
    const p0 = getPos();
    const inDeepWildy = !!p0 && p0.worldX >= 2944 && p0.worldX <= 3392 && p0.worldZ >= 3680;
    const spec = TELEPORT_SPECS[comp];

    let canAttemptTele = false;
    let staffItem: any = undefined;
    let skipReason: string | undefined;

    if (inDeepWildy) {
        skipReason = 'in_deep_wildy';
    } else if (hasNoTeleportCargo(q)) {
        skipReason = 'no_teleport_cargo';
    } else if (spec) {
        const magicSk = (st0?.skills ?? []).find((k: any) => k?.name === 'Magic');
        const magicLvl = magicSk?.level ?? magicSk?.baseLevel ?? 1;
        if (magicLvl < spec.magic) {
            skipReason = `magic_level_${magicLvl}_lt_${spec.magic}`;
        } else if (cntItem(RUNE_ID.law) < spec.law) {
            skipReason = `missing_law_runes_${cntItem(RUNE_ID.law)}_lt_${spec.law}`;
        } else {
            const worn = new Set<number>(
                getEq().map((e: any) => e?.id).filter((id: any) => typeof id === 'number'),
            );
            const missingElems = spec.elems
                .filter(([elem, amt]) => !ELEM_STAVES[elem].some(sid => worn.has(sid)) && cntItem(RUNE_ID[elem]) < amt)
                .map(([elem]) => elem);
            if (missingElems.length === 0) {
                canAttemptTele = true;
            } else if (opts.allowStaff === false) {
                skipReason = `staff_disallowed_missing_${missingElems.join('_')}`;
            } else {
                const invItems = getInv();
                staffItem = invItems.find(
                    (it: any) => it && missingElems.every(elem => ELEM_STAVES[elem].includes(it.id)),
                );
                if (staffItem) {
                    canAttemptTele = true;
                } else {
                    skipReason = `missing_runes_or_staff_${missingElems.join('_')}`;
                }
            }
        }
    } else {
        canAttemptTele = typeof q?.canCast === 'function' ? !!q.canCast(comp) : false;
        if (!canAttemptTele) skipReason = `cannot_cast_${comp}`;
    }

    if (canAttemptTele) {
        const eqBefore = getEq();
        const prevRhand = eqBefore.find((e: any) => e?.slot === 3);
        const prevEqIds = new Set<number>(
            eqBefore.map((e: any) => e?.id).filter((id: any) => typeof id === 'number'),
        );
        let swappedStaffId: number | undefined;
        let restoredWeaponId: number | undefined;
        let teleOk = false;
        let teleErr: unknown;

        try {
            if (staffItem) {
                const op = (staffItem.optionsWithIndex ?? []).find((o: any) => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
                await q.s.direct({
                    type: 'useInventoryItem',
                    slot: staffItem.slot,
                    optionIndex: op,
                    reason: `SDK safeTeleWithStaff equip ${staffItem.id}`,
                });
                swappedStaffId = staffItem.id;
                if (!getEq().some((e: any) => e?.id === staffItem.id) && typeof q?.s?.onTick === 'function') {
                    await waitUntil(q.s, () => getEq().some((e: any) => e?.id === staffItem.id), { timeoutTicks: 3 });
                }
            }
            const castReady = typeof q?.canCast === 'function' ? !!q.canCast(comp) : true;
            if (castReady) {
                await q.teleport(label, comp, tx, tz);
                teleOk = true;
            } else {
                skipReason = 'canCast_false_after_swap';
            }
        } catch (err) {
            teleErr = err;
        } finally {
            if (opts.restoreWeapon !== false && swappedStaffId !== undefined) {
                try {
                    const eqNow = getEq();
                    const invNow = getInv();
                    const displacedId =
                        prevRhand?.id !== undefined &&
                        prevRhand.id !== swappedStaffId &&
                        !eqNow.some((e: any) => e?.id === prevRhand.id) &&
                        invNow.some((i: any) => i?.id === prevRhand.id)
                            ? prevRhand.id
                            : [...prevEqIds].find(
                                  id =>
                                      id !== swappedStaffId &&
                                      !eqNow.some((e: any) => e?.id === id) &&
                                      invNow.some((i: any) => i?.id === id),
                              );
                    if (displacedId !== undefined) {
                        const restoreItem = invNow.find((i: any) => i?.id === displacedId);
                        if (restoreItem) {
                            const op =
                                (restoreItem.optionsWithIndex ?? []).find((o: any) => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
                            await q.s.direct({
                                type: 'useInventoryItem',
                                slot: restoreItem.slot,
                                optionIndex: op,
                                reason: `SDK safeTeleWithStaff restore ${displacedId}`,
                            });
                            restoredWeaponId = displacedId;
                        }
                    } else if (!prevRhand && invNow.length < 28 && typeof q?.s?.bot?.unequipItem === 'function') {
                        const wornStaff = eqNow.find((e: any) => e?.id === swappedStaffId);
                        if (wornStaff) {
                            await q.s.bot.unequipItem(wornStaff).catch(() => {});
                        }
                    }
                } catch {
                    // Preserve original teleport exception or fallback result if restore fails
                }
            }
        }

        if (teleOk) {
            return { ok: true, mode: 'teleported', swappedStaffId, restoredWeaponId };
        }
        if (teleErr !== undefined) {
            if (!required) {
                return { ok: false, mode: 'failed', swappedStaffId, restoredWeaponId, reason: String(teleErr) };
            }
            throw teleErr;
        }
    }

    if (opts.onFallbackWalk) {
        try {
            const fbRes = await opts.onFallbackWalk();
            if (fbRes === false) {
                const reason = skipReason ?? 'onFallbackWalk_returned_false';
                if (!required) return { ok: false, mode: 'failed', reason };
                throw new Error(`safeTeleWithStaff(${label}): onFallbackWalk failed (${reason})`);
            }
            return { ok: true, mode: 'walked', reason: skipReason };
        } catch (err) {
            if (!required) return { ok: false, mode: 'failed', reason: String(err) };
            throw err;
        }
    }

    if (opts.walkFallback === false) {
        const reason = skipReason ?? 'walkFallback_disabled';
        if (!required) return { ok: false, mode: 'skipped', reason };
        throw new Error(`safeTeleWithStaff(${label}): cannot teleport (${reason}) with walkFallback=false`);
    }

    if (typeof opts.walkFn === 'function') {
        const maxWalkTicks = opts.maxWalkTicks ?? 700;
        const ok = await opts.walkFn({ x: tx, z: tz, level: targetLevel }, maxWalkTicks);
        if (ok) return { ok: true, mode: 'walked', reason: skipReason };
        const reason = skipReason ?? 'walkFn_failed';
        if (!required) return { ok: false, mode: 'failed', reason };
        throw new Error(`safeTeleWithStaff(${label}): walkFn failed (${reason})`);
    }

    // Live bounded overland walk fallback
    const legTimeoutTicks = opts.legTimeoutTicks ?? 150;
    const maxWalkTicks = opts.maxWalkTicks ?? 700;
    try {
        if (typeof q?.guard === 'function') await q.guard(label);
        if (targetLevel === 0) {
            for (let i = 0; i < 3 && getLvl() > 0; i++) {
                const fromLvl = getLvl();
                const locs = getState()?.nearbyLocs ?? [];
                const down =
                    (typeof q?.findLoc === 'function'
                        ? q.findLoc((l: any) => l.distance <= 20 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)))
                        : undefined)
                    ?? locs.find((l: any) => l.distance <= 20 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
                if (!down) break;
                const op = down.optionsWithIndex.find((o: any) => /climb-down/i.test(o.text)).opIndex;
                if (typeof q?.s?.bot?.interactLoc === 'function') {
                    await q.s.bot.interactLoc(down, op);
                } else if (typeof q?.opLoc === 'function') {
                    await q.opLoc(down, op);
                }
                await waitUntil(q.s, () => getLvl() < fromLvl, { timeoutTicks: 30 });
            }
        }

        const ac = new AbortController();
        const startTick = typeof q?.s?.tick === 'function' ? q.s.tick() : 0;
        const stopTick =
            typeof q?.s?.onTick === 'function'
                ? q.s.onTick(() => {
                      const t = typeof q.s.tick === 'function' ? q.s.tick() : startTick;
                      const dead = !!getState()?.player?.isDead;
                      if (dead || t - startTick >= maxWalkTicks) ac.abort('safeTeleWithStaff maxWalkTicks');
                  })
                : () => {};
        let routed: { ok: boolean; reason?: string } = { ok: false, reason: 'not_started' };
        try {
            routed = await walkFar(q.s, await getWorld(), { x: tx, z: tz, level: targetLevel }, legTimeoutTicks, { signal: ac.signal });
        } finally {
            stopTick();
        }
        if ((!routed.ok || !nearDest(Math.max(tol, 8))) && getLvl() === targetLevel && chebTo(tx, tz) <= 120 && typeof q?.walk === 'function') {
            await q.walk(`${label} fallback walk`, [{ x: tx, z: tz, tol: 4 }]);
        }
        if (nearDest(Math.max(tol, 8))) {
            return { ok: true, mode: 'walked', reason: skipReason };
        }
        const reason = skipReason ?? routed.reason ?? 'overland_walk_failed';
        if (!required) return { ok: false, mode: 'failed', reason };
        throw new Error(`safeTeleWithStaff(${label}): overland fallback failed (${reason})`);
    } catch (err) {
        if (!required) return { ok: false, mode: 'failed', reason: String(err) };
        throw err;
    }
}

// ============================================================================
// 5. Charge-Aware Jewellery/Potion Helpers, Transport Warchest & Optimal Prayer
// ============================================================================

const WARCHEST_ID = {
    coins: 995,
    fire: 554,
    water: 555,
    air: 556,
    earth: 557,
    nature: 561,
    law: 563,
    cosmic: 564,
    staffAir: 1381,
    staffWater: 1383,
    staffEarth: 1385,
    staffFire: 1387,
    goldBar: 2357,
    sapphire: 1607,
    emerald: 1605,
    ringMould: 1592,
    necklaceMould: 1597,
} as const;

export interface OverworldBankSite {
    name: string;
    x: number;
    z: number;
    level?: number;
}

export const OVERWORLD_BANKS: readonly OverworldBankSite[] = [
    { name: 'Ardougne South Bank', x: 2655, z: 3283, level: 0 },
    { name: 'Ardougne North Bank', x: 2615, z: 3332, level: 0 },
    { name: 'Seers Bank', x: 2724, z: 3493, level: 0 },
    { name: 'Catherby Bank', x: 2809, z: 3441, level: 0 },
    { name: 'Falador West Bank', x: 2946, z: 3368, level: 0 },
    { name: 'Falador East Bank', x: 3013, z: 3355, level: 0 },
    { name: 'Draynor Bank', x: 3092, z: 3245, level: 0 },
    { name: 'Edgeville Bank', x: 3094, z: 3491, level: 0 },
    { name: 'Varrock West Bank', x: 3185, z: 3436, level: 0 },
    { name: 'Varrock East Bank', x: 3253, z: 3420, level: 0 },
    { name: 'Al Kharid Bank', x: 3269, z: 3167, level: 0 },
    { name: 'Yanille Bank', x: 2612, z: 3093, level: 0 },
    { name: 'Castle Wars Bank', x: 2443, z: 3083, level: 0 },
] as const;

const SHILO_BANK_SITE: OverworldBankSite = { name: 'Shilo Bank', x: 2852, z: 2955, level: 0 };
const GNOME_STRONGHOLD_BANK_SITE: OverworldBankSite = { name: 'Gnome Stronghold Bank', x: 2445, z: 3425, level: 1 };
const WARCHEST_BANK_SITES = OVERWORLD_BANKS;

/**
 * Selects the nearest accessible overworld bank from current position, transforming
 * underground `z >= 6400` coords to surface `z - 6400`, including Shilo Bank only
 * when already in southern Karamja (`z < 3050`, `2760 <= x <= 2920`), and including
 * Gnome Stronghold Bank only when already on level 1 inside Gnome Stronghold.
 */
export function findNearestBank(
    q: any,
    opts: { exclude?: string[] } = {},
): OverworldBankSite {
    const st = q?.st?.() ?? q?.s?.sdk?.getState?.();
    const rawPos = q?.pos?.() ?? st?.player ?? { worldX: 2946, worldZ: 3368, level: 0 };
    const wx = Number(rawPos?.worldX ?? 2946);
    const rawZ = Number(rawPos?.worldZ ?? 3368);
    const wz = rawZ >= 6400 ? rawZ - 6400 : rawZ;
    const lvl = Number(rawPos?.level ?? 0);
    const excluded = new Set(opts.exclude ?? []);
    const candidates: OverworldBankSite[] = [...OVERWORLD_BANKS];
    if (wz < 3050 && wx >= 2760 && wx <= 2920) {
        candidates.push(SHILO_BANK_SITE);
    }
    if (wx < 2500 && wz >= 3420 && lvl === 1) {
        candidates.push(GNOME_STRONGHOLD_BANK_SITE);
    }
    const filtered = candidates.filter(b => !excluded.has(b.name));
    const pool = filtered.length > 0 ? filtered : candidates;
    return pool.sort(
        (a, b) =>
            Math.max(Math.abs(a.x - wx), Math.abs(a.z - wz)) -
            Math.max(Math.abs(b.x - wx), Math.abs(b.z - wz)),
    )[0]!;
}

/**
 * Ensures a bank interface is open at the nearest bank without unnecessary city hopping.
 * No-ops travel if a bank is already open; optionally deposits everything except `keepIds`.
 */
export async function openNearestBank(
    q: any,
    label = 'to nearest bank',
    opts: { depositAll?: boolean; keepIds?: Set<number>; exclude?: string[] } = {},
): Promise<OverworldBankSite> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const bank = findNearestBank(q, { exclude: opts.exclude });
    if (!st()?.bank?.isOpen) {
        await smartTravel(q, `${label} (${bank.name})`, {
            x: bank.x,
            z: bank.z,
            level: bank.level ?? 0,
            tol: 2,
        });
        await helpers.openBankChecked(q);
    }
    if (opts.depositAll || opts.keepIds) {
        await helpers.depositAllExceptIds(q, opts.keepIds ?? new Set([]));
    }
    return findNearestBank(q, { exclude: opts.exclude });
}

/**
 * Routes cleanly into Gnome Stronghold using whichever Spirit Tree hub (`Village`, `Varrock NE`,
 * `Khazard`, `Varrock Tele -> Varrock Tree`, or `Ardougne Tele -> Khazard Tree`) minimizes
 * runes and walking distance from the current position, with Stronghold Gate fallback.
 */
export async function travelToGnomeStronghold(
    q: any,
    label = 'to gnome stronghold',
): Promise<boolean> {
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const getPos = () => q?.pos?.() ?? st()?.player;
    const inStronghold = (): boolean => {
        const p = getPos();
        return !!p && Number(p.level ?? 0) === 0 && Number(p.worldX ?? 9999) < 2500 && Number(p.worldZ ?? 0) >= 3420;
    };
    if (inStronghold()) return true;
    const initPos = getPos();
    if (initPos && Number(initPos.level ?? 0) > 0 && Number(initPos.worldX ?? 9999) < 2500 && Number(initPos.worldZ ?? 0) >= 3420) {
        await smartTravel(q, `${label} descend stronghold`, { x: 2461, z: 3444, level: 0, tol: 4 });
        if (inStronghold()) return true;
    }

    const closeDlg = async () => {
        if (q?.dialogOpen?.()) await q.converse([], () => !q.dialogOpen(), 12);
    };
    const rideTree = async (
        treeTag: string,
        approach: { x: number; z: number },
        treeAt: { x: number; z: number },
        choices: RegExp[],
        arrived: () => boolean,
    ): Promise<boolean> => {
        if (arrived()) return true;
        try {
            await smartTravel(q, `${label} (${treeTag})`, { x: approach.x, z: approach.z, level: 0, tol: 2 });
            const tree = q.findLoc((l: any) =>
                (/spirit tree|young tree|tree/i.test(l.name ?? '') || l.id === 1317) &&
                Math.abs(l.x - treeAt.x) <= 3 &&
                Math.abs(l.z - treeAt.z) <= 3 &&
                (l.optionsWithIndex ?? []).length > 0,
            );
            if (!tree) return false;
            await q.opLoc(tree, q.opIndex(tree, /teleport|talk/i) || 1);
            await q.waitUntil(() => !!q.dialogOpen?.() || arrived(), 10);
            if (q.dialogOpen?.()) {
                await q.converse(choices, arrived, 20);
            }
            await closeDlg();
        } catch {
            // Fall through to alternative hub or gate walk
        }
        return arrived();
    };
    const viaVillageToStronghold = async (maxDist = 12): Promise<boolean> => {
        if (!q.near(2542, 3169, maxDist)) return false;
        return rideTree(
            'village tree',
            { x: 2543, z: 3166 },
            { x: 2543, z: 3168 },
            [/where can i go/i, /gnome stronghold/i],
            inStronghold,
        );
    };

    const p0 = getPos();
    const wx = Number(p0?.worldX ?? 9999);
    const wz = Number(p0?.worldZ ?? 0);
    const cheb = (tx: number, tz: number) => Math.max(Math.abs(wx - tx), Math.abs(wz - tz));
    const noTeleCargo = hasNoTeleportCargo(q);

    if (!noTeleCargo) {
        try {
            if (q.near(2542, 3169, 95) && (await viaVillageToStronghold(95))) return true;

            const varrockTreeDist = cheb(3177, 3506);
            const khazardTreeDist = cheb(2555, 3260);
            if (varrockTreeDist <= 105 && varrockTreeDist <= khazardTreeDist) {
                if (await rideTree('varrock tree local', { x: 3177, z: 3504 }, { x: 3177, z: 3506 }, [/^yes please/i], () => q.near(2542, 3169, 12))) {
                    if (await viaVillageToStronghold()) return true;
                }
            }
            if (khazardTreeDist <= 115) {
                if (await rideTree('khazard tree local', { x: 2557, z: 3259 }, { x: 2555, z: 3260 }, [/^yes please/i], () => q.near(2542, 3169, 12))) {
                    if (await viaVillageToStronghold()) return true;
                }
            }

            // Far away: prefer cheaper 1-Law Varrock Tele -> Varrock Spirit Tree over 2-Law Ardy Tele -> Khazard Spirit Tree
            const vTele = await safeTeleWithStaff(q, `${label} varrock tele tree`, 'magic:varrock_teleport', 3213, 3424, {
                walkFallback: false,
                required: false,
            });
            if (vTele.ok) {
                if (await rideTree('varrock tree', { x: 3177, z: 3504 }, { x: 3177, z: 3506 }, [/^yes please/i], () => q.near(2542, 3169, 12))) {
                    if (await viaVillageToStronghold()) return true;
                }
            }

            const aTele = await safeTeleWithStaff(q, `${label} ardy tele tree`, 'magic:ardougne_teleport', 2662, 3305, {
                walkFallback: false,
                required: false,
            });
            if (aTele.ok) {
                if (await rideTree('khazard tree', { x: 2557, z: 3259 }, { x: 2555, z: 3260 }, [/^yes please/i], () => q.near(2542, 3169, 12))) {
                    if (await viaVillageToStronghold()) return true;
                }
            }
        } catch {
            // Fall back overland via Stronghold South Gate
        }
    }

    if (inStronghold()) return true;
    const pGate = getPos();
    const gWx = Number(pGate?.worldX ?? 9999);
    const gWz = Number(pGate?.worldZ ?? 0);
    if (noTeleCargo && gWx >= 2530 && gWx <= 2680 && gWz >= 3240 && gWz <= 3345 && typeof q?.walk === 'function') {
        const gateCorridor = [
            { x: 2604, z: 3294, tol: 2 },
            { x: 2593, z: 3306, tol: 2 },
            { x: 2571, z: 3322, tol: 2 },
            { x: 2559, z: 3337, tol: 2 },
            { x: 2512, z: 3340, tol: 2 },
            { x: 2482, z: 3358, tol: 2 },
            { x: 2463, z: 3369, tol: 2 },
            { x: 2461, z: 3381, tol: 1 },
        ];
        const pts = gateCorridor.filter(pt => pt.x <= gWx + 15);
        if (pts.length < 2) {
            pts.unshift({
                x: Math.round((gWx + 2461) / 2),
                z: Math.round((gWz + 3381) / 2),
                tol: 2,
            });
        }
        await q.walk(`${label} overland gate`, pts);
    } else {
        await smartTravel(q, `${label} stronghold gate`, { x: 2461, z: 3381, level: 0, tol: 1 }, { noTeleport: noTeleCargo });
    }
    for (let i = 0; i < 8 && Number(q.pos()?.worldZ ?? 0) < 3385; i++) {
        await q.guard?.(`${label} stronghold gate`);
        if (q.dialogOpen?.()) {
            await q.converse?.([/bit busy/i], () => !q.dialogOpen?.(), 20);
            continue;
        }
        const sg = q.findLoc?.((l: any) => /gate/i.test(l.name ?? '') && Math.abs(l.x - 2460) <= 2 && Math.abs(l.z - 3383) <= 2) ?? { id: 190, x: 2459, z: 3383 };
        await q.opLoc?.(sg, 1);
        await q.waitUntil?.(() => Number(q.pos()?.worldZ ?? 0) >= 3385 || q.dialogOpen?.(), 8);
    }
    if (Number(q.pos()?.worldZ ?? 0) >= 3385 && Number(q.pos()?.worldZ ?? 0) < 3420 && typeof q?.walk === 'function') {
        await q.walk(`${label} inside stronghold`, [
            { x: 2460, z: 3410, tol: 2 },
            { x: 2460, z: 3443, tol: 2 },
        ]);
    }
    return inStronghold() || Number(q.pos()?.worldZ ?? 0) >= 3385;
}

function itemCountInRows(rows: readonly any[] | undefined, id: number): number {
    if (!Array.isArray(rows)) return 0;
    let sum = 0;
    for (const row of rows) {
        if (row && row.id === id) sum += Number(row.count ?? 1);
    }
    return sum;
}

function getSkillLevelLive(q: any, name: string): number {
    const sks: any[] = q?.st?.()?.skills ?? [];
    const found = sks.find((s: any) => s?.name?.toLowerCase() === name.toLowerCase());
    return Number(found?.baseLevel ?? found?.level ?? 1);
}

/**
 * Counts total charges held across an ordered lowest-to-highest charge ID list (`[1-charge, ..., N-charge]`).
 */
export function countFamilyCharges(inv: readonly any[] | undefined, bank: readonly any[] | undefined, ids: readonly number[]): number {
    let total = 0;
    for (let idx = 0; idx < ids.length; idx++) {
        const id = ids[idx]!;
        const chargeWeight = idx + 1;
        total += (itemCountInRows(inv, id) + itemCountInRows(bank, id)) * chargeWeight;
    }
    return total;
}

/**
 * Withdraws lowest-charge items first from an already-open bank until inventory holds at least
 * `minCharges` total charges across `ids` (respecting `maxSlots`). Returns total charges held after.
 */
export async function withdrawFamilyCharges(
    q: any,
    ids: readonly number[],
    minCharges: number,
    opts: { maxSlots?: number } = {},
): Promise<number> {
    const maxSlots = opts.maxSlots ?? 10;
    const invNow = (): any[] => q?.st?.()?.inventory ?? q?.inv?.() ?? [];
    const bankItems = (): any[] => q?.st?.()?.bank?.items ?? [];
    let heldCharges = countFamilyCharges(invNow(), undefined, ids);
    if (heldCharges >= minCharges) return heldCharges;

    let slotsTaken = 0;
    const helpers = await import('../ironman-live-test/audit-helpers');
    for (let idx = 0; idx < ids.length && heldCharges < minCharges && slotsTaken < maxSlots; idx++) {
        const id = ids[idx]!;
        const weight = idx + 1;
        const avail = itemCountInRows(bankItems(), id);
        if (avail <= 0) continue;
        const freeSlots = Math.max(0, 28 - invNow().length);
        const capSlots = Math.min(freeSlots, maxSlots - slotsTaken);
        if (capSlots <= 0) break;
        const needItems = Math.ceil((minCharges - heldCharges) / weight);
        const amount = Math.min(avail, needItems, capSlots);
        if (amount <= 0) continue;
        await helpers.withdrawIds(q, [{ id, amount }]);
        heldCharges += amount * weight;
        slotsTaken += amount;
    }
    return heldCharges;
}

/**
 * Rubs the lowest-charge matching item in `ids` (unequipping from worn equipment first if necessary)
 * and selects the dialog option matching `optionRe`, landing near `dest`.
 */
export async function rubTeleportJewellery(
    q: any,
    ids: readonly number[],
    optionRe: RegExp,
    dest: { x: number; z: number; level?: number; tol?: number },
): Promise<boolean> {
    const getState = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const pick = (rows: readonly any[] | undefined) => {
        for (const id of ids) {
            const hit = (rows ?? []).find((r: any) => r?.id === id);
            if (hit) return hit;
        }
        return undefined;
    };
    let item = pick(getState()?.inventory);
    let wasWorn = false;
    if (!item) {
        const worn = pick(getState()?.equipment);
        if (!worn || (getState()?.inventory?.length ?? 28) >= 28) return false;
        wasWorn = true;
        await q.s.direct({ type: 'useEquipmentItem', slot: worn.slot, optionIndex: 1, reason: 'SDK rub jewel unequip' });
        await waitUntil(q.s, () => !!pick(getState()?.inventory), { timeoutTicks: 3 });
        item = pick(getState()?.inventory);
    }
    if (!item) return false;

    const rubOp = (item.optionsWithIndex ?? []).find((o: any) => /^rub$/i.test(o.text ?? ''))?.opIndex ?? 4;
    await q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: rubOp, reason: 'SDK rub teleport jewellery' });
    const tol = dest.tol ?? 12;
    const lvl = dest.level ?? 0;
    const arrived = () => {
        const p = getState()?.player;
        return !!p && p.level === lvl && Math.max(Math.abs(p.worldX - dest.x), Math.abs(p.worldZ - dest.z)) <= tol;
    };

    for (let t = 0; t < 16 && !arrived(); t++) {
        const d = q.s?.sdk?.getDialog?.() ?? getState()?.dialog;
        if (d?.isOpen && !d.isWaiting) {
            const opts: any[] = d.options ?? [];
            const hit = opts.find((o: any) => optionRe.test(o.text ?? ''));
            if (hit) {
                await q.s.direct({ type: 'clickDialogOption', optionIndex: hit.index ?? 0, reason: 'SDK rub jewel dest' });
            } else if (opts.length === 1 && /continue/i.test(opts[0]?.text ?? '')) {
                await q.s.direct({ type: 'clickDialogOption', optionIndex: opts[0]?.index ?? 0, reason: 'SDK rub continue' });
            }
        }
        await waitTicks(q.s, 1);
    }
    if (wasWorn && arrived()) {
        const rem = pick(getState()?.inventory);
        if (rem) {
            const wearOp = (rem.optionsWithIndex ?? []).find((o: any) => /wield|wear|equip/i.test(o.text ?? ''))?.opIndex ?? 2;
            await q.s.direct({ type: 'useInventoryItem', slot: rem.slot, optionIndex: wearOp, reason: 'SDK re-equip jewel' }).catch(() => {});
        }
    }
    return arrived();
}

interface PoisonTracker {
    poisoned: boolean;
    curing: boolean;
    lastObsId: number;
    seenNoObsCount: number;
    lastVarp: number;
}

const POISON_TRACKERS = new WeakMap<object, PoisonTracker>();

/**
 * Checks real Rev-289 poison signals (`client.var[102] > 0` and session
 * `gameMessages` `'You have been poisoned'` cleared on `'The poison has worn off'` /
 * `'You are not poisoned'`) and drinks the lowest-dose carried Antipoison or
 * Superantipoison when poisoned.
 */
export async function checkAndCurePoison(q: any): Promise<boolean> {
    if (!q || typeof q !== 'object') return false;
    const key = (q.s ?? q) as object;
    let tracker = POISON_TRACKERS.get(key);
    if (!tracker) {
        tracker = { poisoned: false, curing: false, lastObsId: -1, seenNoObsCount: 0, lastVarp: 0 };
        POISON_TRACKERS.set(key, tracker);
    }

    const st = q?.st?.() ?? q?.s?.sdk?.getState?.();
    const msgs: any[] = st?.gameMessages ?? [];
    let noObsIdx = 0;
    if (msgs.length < tracker.seenNoObsCount) tracker.seenNoObsCount = 0;
    for (const m of msgs) {
        const text = String(m?.text ?? '');
        if (typeof m?.observationId === 'number') {
            if (m.observationId <= tracker.lastObsId) continue;
            tracker.lastObsId = m.observationId;
        } else {
            const curIdx = noObsIdx++;
            if (curIdx < tracker.seenNoObsCount) continue;
            tracker.seenNoObsCount = curIdx + 1;
        }
        if (/you have been poisoned/i.test(text)) {
            tracker.poisoned = true;
        } else if (/the poison has worn off|you are not poisoned/i.test(text)) {
            tracker.poisoned = false;
        }
    }

    const poisonVarp = (q?.s?.client as any)?.var?.[102];
    if (typeof poisonVarp === 'number') {
        if (poisonVarp > 0) {
            tracker.poisoned = true;
        } else if (poisonVarp < 0 || (tracker.lastVarp > 0 && poisonVarp === 0)) {
            tracker.poisoned = false;
        }
        tracker.lastVarp = poisonVarp;
    }

    if (!tracker.poisoned || tracker.curing) return false;
    const inv: any[] = st?.inventory ?? [];
    for (const id of [...ANTI_POT_IDS, ...SUPERANTI_POT_IDS]) {
        const pot = inv.find((i: any) => i?.id === id);
        if (!pot) continue;
        tracker.curing = true;
        try {
            const op = (pot.optionsWithIndex ?? []).find((o: any) => /^drink$/i.test(o.text ?? ''))?.opIndex ?? 1;
            const res = await q.s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: op, reason: 'SDK cure poison' }).catch(() => ({ success: false }));
            await waitTicks(q.s, 2);
            if (res?.success !== false) {
                tracker.poisoned = false;
            }
            return true;
        } finally {
            tracker.curing = false;
        }
    }
    return false;
}

async function setPfMagicLive(q: any, wantOn: boolean): Promise<void> {
    if (getSkillLevelLive(q, 'Prayer') < 37) return;
    const curSt = q?.st?.() ?? q?.s?.sdk?.getState?.();
    const pts = curSt?.prayers?.prayerPoints ?? 0;
    const active = !!curSt?.prayers?.activePrayers?.[PROTECT_MAGIC];
    if (wantOn && !active && pts > 0) {
        await q?.s?.direct?.({ type: 'togglePrayer', prayerIndex: PROTECT_MAGIC, reason: 'SDK wildy PFMAGIC on' }).catch(() => {});
    } else if (!wantOn && active) {
        await q?.s?.direct?.({ type: 'togglePrayer', prayerIndex: PROTECT_MAGIC, reason: 'SDK wildy PFMAGIC off' }).catch(() => {});
    }
}

async function slashWebLive(
    q: any,
    label: string,
    weaponId: number | undefined,
    wx: number,
    wz: number,
    tx: number,
    tz: number,
    arriveCheck: () => boolean,
): Promise<void> {
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    for (let i = 0; i < 24 && !arriveCheck(); i++) {
        if (typeof q.guard === 'function') await q.guard(label);
        const w = q.findLoc?.(
            (l: any) =>
                /web/i.test(l.name ?? '')
                && Math.abs(l.x - wx) <= 1
                && Math.abs(l.z - wz) <= 1
                && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text ?? '')),
        );
        if (w) {
            const slashOp = (w.optionsWithIndex ?? []).find((o: any) => /slash/i.test(o.text ?? ''))?.opIndex ?? 1;
            const eqRows: any[] = q?.s?.sdk?.getEquipment?.() ?? st()?.equipment ?? [];
            const isWorn = weaponId !== undefined && eqRows.some((e: any) => e?.id === weaponId);
            if ((weaponId === undefined || (weaponId !== KNIFE && isWorn)) && typeof q.opLoc === 'function') {
                await q.opLoc(w, slashOp);
            } else {
                const itemId = weaponId ?? KNIFE;
                if (typeof q.useOnLoc === 'function') {
                    await q.useOnLoc(itemId, w);
                } else if (typeof q?.s?.bot?.useItemOnLoc === 'function') {
                    await q.s.bot.useItemOnLoc(itemId, w.id, w.x, w.z);
                } else if (typeof q.opLoc === 'function') {
                    await q.opLoc(w, slashOp);
                }
            }
            await q.waitUntil?.(() => !q.findLoc?.((l: any) => l.id === w.id && l.x === w.x && l.z === w.z), 6);
        } else if (typeof q?.s?.direct === 'function') {
            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: `SDK ${label}` }).catch(() => {});
            await q.waitUntil?.(arriveCheck, 8);
        } else if (typeof q?.walk === 'function') {
            await q.walk(label, [{ x: tx, z: tz, tol: 0 }]);
        }
    }
    if (!arriveCheck()) throw new Error(`${label} failed`);
}

/**
 * Escapes Mage Bank cellar (`2520..2560, >=4700`) or the Mage Arena / Wildy web pocket
 * (`3090..3175, 3945..3970`) via ladder `2872`, slash webs (`3093,3957`, `3095,3957`, `3158,3951`),
 * and Wildy exit lever `1815` (`3153,3923`) back to Ardougne, toggling `PFMAGIC` across the Wildy leg.
 * Returns `false` immediately if outside Mage Bank.
 */
export async function exitMageBankIfInside(q: any, preferredSlashWeaponId?: number): Promise<boolean> {
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const getPos = () => q?.pos?.() ?? st()?.player;
    const p = getPos();
    const wx = p?.worldX ?? 0;
    const wz = p?.worldZ ?? 0;
    const inCellar = wz >= 4700 && wx >= 2520 && wx <= 2560;
    const inWildyWebPocket = wz >= 3945 && wz <= 3970 && wx >= 3090 && wx <= 3175;
    if (!inCellar && !inWildyWebPocket) return false;

    if (st()?.bank?.isOpen) await q?.s?.bot?.closeBank?.().catch(() => {});
    if (st()?.shop?.isOpen) await q?.s?.bot?.closeShop?.().catch(() => {});

    if (inCellar) {
        if (typeof q.walk === 'function' && Math.max(Math.abs(wx - 2542), Math.abs(wz - 4713)) > 6) {
            await q.walk('to mage bank ladder up', [{ x: 2542, z: 4714, tol: 2 }]);
        }
        for (let t = 0; t < 16 && (getPos()?.worldZ ?? 0) > 4500; t++) {
            if (typeof q.guard === 'function') await q.guard('mage bank ladder up');
            const lad = q.locAt?.(2542, 4713) ?? q.findLoc?.((l: any) => l.id === 2872 && l.distance <= 12) ?? { id: 2872, x: 2542, z: 4713 };
            await q.opLoc?.(lad, q.opIndex?.(lad, /climb-up/i) || 1);
            await q.waitUntil?.(() => (getPos()?.worldZ ?? 0) <= 4500, 6);
        }
        if ((getPos()?.worldZ ?? 0) > 4500) {
            throw new Error(`exitMageBankIfInside failed climbing ladder 2872 from ${getPos()?.worldX},${getPos()?.worldZ}`);
        }
    }

    const curSt = st();
    const invRows: any[] = q?.inv?.() ?? curSt?.inventory ?? [];
    const eqRows: any[] = q?.s?.sdk?.getEquipment?.() ?? curSt?.equipment ?? [];
    const wornSharp = SHARP_SLASH_WEAPONS.find(id => id !== KNIFE && eqRows.some((e: any) => e?.id === id));
    const invSharp = SHARP_SLASH_WEAPONS.find(id => id !== KNIFE && (q?.has?.(id) || invRows.some((r: any) => r?.id === id)));
    const hasKnife = !!(q?.has?.(KNIFE) || invRows.some((r: any) => r?.id === KNIFE));
    const slashWeaponId = preferredSlashWeaponId ?? wornSharp ?? invSharp ?? (hasKnife ? KNIFE : undefined);

    await setPfMagicLive(q, true);
    try {
        const curSurface = getPos();
        const needNorthWebs = (curSurface?.worldZ ?? 0) >= 3952 || (curSurface?.worldX ?? 0) < 3145;
        if (needNorthWebs) {
            await slashWebLive(q, 'mage bank web 3 out', slashWeaponId, 3093, 3957, 3094, 3957, () => (getPos()?.worldX ?? 0) >= 3094);
            await slashWebLive(q, 'mage bank web 2 out', slashWeaponId, 3095, 3957, 3096, 3957, () => (getPos()?.worldX ?? 0) >= 3096);
            const pathToWeb1: Array<{ x: number; z: number; tol: number }> = [];
            if ((getPos()?.worldX ?? 0) < 3111) pathToWeb1.push({ x: 3111, z: 3955, tol: 2 });
            if ((getPos()?.worldX ?? 0) < 3129) pathToWeb1.push({ x: 3129, z: 3957, tol: 2 });
            pathToWeb1.push({ x: 3158, z: 3952, tol: 1 });
            if (typeof q.walk === 'function') {
                await q.walk('to wildy web 1 out mage bank', pathToWeb1);
            }
            await slashWebLive(q, 'mage bank web 1 out', slashWeaponId, 3158, 3951, 3158, 3950, () => (getPos()?.worldZ ?? 9999) <= 3950);
        }
        if ((getPos()?.worldZ ?? 0) >= 3500) {
            if (typeof q.walk === 'function') {
                await q.walk('to wildoutlever mage bank', [{ x: 3154, z: 3924, tol: 1 }]);
            }
            for (let t = 0; t < 20 && (getPos()?.worldZ ?? 0) >= 3500; t++) {
                if (typeof q.guard === 'function') await q.guard('pull wildoutlever mage bank');
                const lev = q.locAt?.(3153, 3923) ?? q.findLoc?.((l: any) => l.id === 1815 && l.x === 3153 && l.z === 3923) ?? { id: 1815, x: 3153, z: 3923 };
                await q.opLoc?.(lev, 1);
                await q.waitUntil?.(() => (getPos()?.worldZ ?? 0) < 3500, 8);
            }
            if ((getPos()?.worldZ ?? 0) >= 3500) {
                throw new Error(`exitMageBankIfInside failed pulling lever 1815 at ${getPos()?.worldX},${getPos()?.worldZ}`);
            }
        }
    } finally {
        await setPfMagicLive(q, false).catch(() => {});
    }
    return true;
}

/**
 * Smart multi-modal overworld/cross-plane travel: uses `q.travel` when provided on `QuestCtx`,
 * otherwise `walkFar` with automatic fallback to `climb-down` + `q.walk`.
 */
export async function smartTravel(
    q: any,
    label: string,
    to: { x: number; z: number; level?: number; tol?: number },
    opts: { maxTicks?: number; required?: boolean; noTeleport?: boolean } = {},
): Promise<boolean> {
    const lvl = to.level ?? 0;
    const tol = to.tol ?? 3;
    const getPos = () => q?.pos?.() ?? q?.st?.()?.player;
    const getLvl = () => q?.lvl?.() ?? getPos()?.level ?? 0;
    const p = getPos();
    if (p && p.level === lvl && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol) {
        return true;
    }

    await exitMageBankIfInside(q);
    const curP = getPos();
    if (curP && curP.level === lvl && Math.max(Math.abs(curP.worldX - to.x), Math.abs(curP.worldZ - to.z)) <= tol) {
        return true;
    }

    const blockTele = Boolean(opts.noTeleport || hasNoTeleportCargo(q));
    if (!blockTele && lvl === 0 && !isInDeepWildy(curP) && typeof q?.s?.direct === 'function') {
        const stNow = q?.st?.() ?? q?.s?.sdk?.getState?.();
        const hasJewellery = (ids: readonly number[]) =>
            (stNow?.inventory ?? []).some((r: any) => (ids as readonly number[]).includes(r?.id))
            || (stNow?.equipment ?? []).some((r: any) => (ids as readonly number[]).includes(r?.id));
        const curDist = curP ? Math.max(Math.abs(curP.worldX - to.x), Math.abs(curP.worldZ - to.z)) : 999;
        if (curDist > 60) {
            const cwDist = Math.max(Math.abs(2442 - to.x), Math.abs(3089 - to.z));
            const daDist = Math.max(Math.abs(3315 - to.x), Math.abs(3235 - to.z));
            const buDist = Math.max(Math.abs(2899 - to.x), Math.abs(3565 - to.z));
            if (cwDist <= 180 && curDist > cwDist + 70 && hasJewellery(DUELING_IDS)) {
                await rubTeleportJewellery(q, DUELING_IDS, /castle wars/i, { x: 2442, z: 3089, tol: 20 }).catch(() => false);
            } else if (daDist <= 120 && curDist > daDist + 60 && hasJewellery(DUELING_IDS)) {
                await rubTeleportJewellery(q, DUELING_IDS, /duel arena/i, { x: 3315, z: 3235, tol: 20 }).catch(() => false);
            } else if (buDist <= 120 && curDist > buDist + 70 && hasJewellery(GAMES_IDS)) {
                await rubTeleportJewellery(q, GAMES_IDS, /burthorpe/i, { x: 2899, z: 3565, tol: 25 }).catch(() => false);
            }
            const pAfter = getPos();
            if (pAfter && pAfter.level === lvl && Math.max(Math.abs(pAfter.worldX - to.x), Math.abs(pAfter.worldZ - to.z)) <= tol) {
                return true;
            }
        }
    }
    if (!blockTele && typeof q?.travel === 'function') {
        try {
            await q.travel(label, { x: to.x, z: to.z, level: lvl, tol });
            return true;
        } catch (err) {
            if (opts.required !== false && lvl !== 0 && getLvl() !== lvl) throw err;
        }
    }
    const climbDownIfUpstairs = async () => {
        if (lvl !== 0) return;
        for (let i = 0; i < 3 && getLvl() > 0; i++) {
            const fromLvl = getLvl();
            const locs = q?.st?.()?.nearbyLocs ?? q?.s?.sdk?.getState?.()?.nearbyLocs ?? [];
            const down =
                (typeof q?.findLoc === 'function'
                    ? q.findLoc((l: any) => l.distance <= 20 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text ?? '')))
                    : undefined)
                ?? locs.find((l: any) => l.distance <= 20 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text ?? '')));
            if (!down) break;
            const op = down.optionsWithIndex.find((o: any) => /climb-down/i.test(o.text ?? '')).opIndex;
            if (typeof q?.s?.bot?.interactLoc === 'function') {
                await q.s.bot.interactLoc(down, op);
            } else if (typeof q?.opLoc === 'function') {
                await q.opLoc(down, op);
            }
            await waitUntil(q.s, () => getLvl() < fromLvl, { timeoutTicks: 30 });
        }
    };
    const runWalkFar = async (): Promise<boolean> => {
        const maxTicks = opts.maxTicks ?? 600;
        const ac = new AbortController();
        const startT = q?.T?.() ?? q?.s?.tick?.() ?? 0;
        const off = typeof q?.s?.onTick === 'function'
            ? q.s.onTick(() => {
                  const t = q?.T?.() ?? q?.s?.tick?.() ?? startT;
                  if (t - startT >= maxTicks) ac.abort('smartTravel maxTicks');
              })
            : () => {};
        try {
            const res = await walkFar(q.s, await getWorld(), { x: to.x, z: to.z, level: lvl }, 150, { signal: ac.signal });
            const cur = getPos();
            if (res.ok && cur && cur.level === lvl && Math.max(Math.abs(cur.worldX - to.x), Math.abs(cur.worldZ - to.z)) <= Math.max(4, tol)) {
                return true;
            }
        } catch {
            // Fall through to climb-down retry / q.walk
        } finally {
            off();
        }
        return false;
    };
    if (!blockTele && (await runWalkFar())) return true;
    if (lvl === 0 && getLvl() > 0) {
        await climbDownIfUpstairs();
        if (!blockTele && (await runWalkFar())) return true;
    }
    if (getLvl() === lvl) {
        if (typeof q?.walk === 'function') {
            if (blockTele) {
                const nowP = getPos();
                const distNow = nowP ? Math.max(Math.abs(nowP.worldX - to.x), Math.abs(nowP.worldZ - to.z)) : 0;
                const pts = nowP && distNow >= 50
                    ? [
                          { x: Math.round((nowP.worldX + to.x) / 2), z: Math.round((nowP.worldZ + to.z) / 2), tol: Math.max(4, tol) },
                          { x: to.x, z: to.z, tol },
                      ]
                    : [
                          { x: to.x, z: to.z, tol: tol + 2 },
                          { x: to.x, z: to.z, tol },
                      ];
                await q.walk(label, pts);
            } else {
                await q.walk(label, [{ x: to.x, z: to.z, tol }]);
            }
            return true;
        }
        if (typeof q?.s?.bot?.walkTo === 'function') {
            await q.s.bot.walkTo(to.x, to.z, tol);
            const afterWalk = getPos();
            if (afterWalk && afterWalk.level === lvl && Math.max(Math.abs(afterWalk.worldX - to.x), Math.abs(afterWalk.worldZ - to.z)) <= tol) {
                return true;
            }
        }
    }
    if (opts.required !== false) throw new Error(`smartTravel(${label}) failed to reach ${to.x},${to.z},${lvl}`);
    return false;
}

/**
 * Recharges prayer points at the lowest-tick-cost reachable altar using `rechargePrayerNearest`
 * (direct walk or teleport/jewellery/glider/spirit-tree + altar), with a safe local fallback.
 */
export async function rechargePrayerOptimal(
    q: any,
    opts: { minMissing?: number; fallbackAltar?: { id: number; x: number; z: number; level?: number; standX?: number; standZ?: number } } = {},
): Promise<boolean> {
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const sk = st()?.skills?.find((k: any) => k?.name === 'Prayer');
    const base = Number(sk?.baseLevel ?? sk?.level ?? 1);
    const pts = () => Number(st()?.prayers?.prayerPoints ?? 0);
    const minMissing = opts.minMissing ?? 1;
    if (base <= 1 || base - pts() < minMissing) return true;

    try {
        const altarMod = await import('../../packages/core/src/altar');
        const res = await altarMod.rechargePrayerNearest(q.s, await getWorld(), { minMissing, legTimeoutTicks: 150 });
        if (res.ok && pts() >= base) return true;
    } catch {
        // Fallback below if altar module is not yet merged on current checkout
    }

    const fb = opts.fallbackAltar ?? { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 };
    await smartTravel(q, 'fallback optimal altar', { x: fb.standX ?? fb.x, z: fb.standZ ?? fb.z - 1, level: fb.level ?? 0, tol: 2 }, { required: false });
    const loc = (st()?.nearbyLocs ?? []).find((l: any) => l.id === fb.id && Math.abs(l.x - fb.x) <= 2 && Math.abs(l.z - fb.z) <= 2) ?? fb;
    for (let i = 0; i < 3 && pts() < base; i++) {
        await q.s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: 1, reason: 'SDK rechargePrayerOptimal' });
        await waitUntil(q.s, () => pts() >= base, { timeoutTicks: 8 });
    }
    return pts() >= base;
}

/**
 * Recharges any carried/banked `Amulet of glory` (0..3 charges) at the Fountain of Heroes (`2919, 9894`).
 */
export async function rechargeGloriesAtHeroes(q: any, opts: { maxToRecharge?: number } = {}): Promise<number> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const needIds = [GLORY_UNCHARGED, 1706, 1708, 1710];
    const bankItems = (): any[] => q?.st?.()?.bank?.items ?? [];
    const maxN = opts.maxToRecharge ?? 12;
    let totalToRecharge = needIds.reduce((n, id) => n + itemCountInRows(q.inv(), id), 0);
    if (q?.st?.()?.bank?.isOpen) {
        const toTake = needIds
            .map(id => ({ id, amount: Math.min(maxN, itemCountInRows(bankItems(), id)) }))
            .filter(x => x.amount > 0);
        if (toTake.length > 0) {
            await helpers.withdrawIds(q, toTake);
            totalToRecharge = needIds.reduce((n, id) => n + itemCountInRows(q.inv(), id), 0);
        }
        if (totalToRecharge === 0) return 0;
        await helpers.withdrawIds(q, [
            ...(itemCountInRows(bankItems(), WARCHEST_ID.law) > 0 && q.cnt(WARCHEST_ID.law) < 4 ? [{ id: WARCHEST_ID.law, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.law)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.water) > 0 && q.cnt(WARCHEST_ID.water) < 4 ? [{ id: WARCHEST_ID.water, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.water)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.air) > 0 && q.cnt(WARCHEST_ID.air) < 12 ? [{ id: WARCHEST_ID.air, amount: Math.min(12, itemCountInRows(bankItems(), WARCHEST_ID.air)) }] : []),
        ]);
        await helpers.closeBankChecked(q);
    }
    if (totalToRecharge === 0) return 0;

    await smartTravel(q, 'to heroes guild door', { x: 2903, z: 3510, tol: 1 });
    await q.walk('to heroes ladder', [{ x: 2893, z: 3507, tol: 1 }]);
    for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
        const lad = q.findLoc((l: any) => l.id === 17384 || (/ladder/i.test(l.name ?? '') && l.distance <= 6));
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
    }
    await q.walk('to heroes fountain', [{ x: 2918, z: 9894, tol: 2 }]);
    let recharged = 0;
    const fountain = () => q.findLoc((l: any) => /fountain/i.test(l.name ?? '') && l.distance <= 8);
    for (const id of needIds) {
        while (q.has(id) && fountain()) {
            const before = q.cnt(1712);
            await q.useOnLoc(id, fountain());
            await q.waitUntil(() => q.cnt(1712) > before || q.dialogOpen(), 8);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8);
            if (q.cnt(1712) > before) recharged++;
            else break;
        }
    }
    await q.walk('to heroes exit ladder', [{ x: 2892, z: 9907, tol: 1 }]);
    for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) > 9000; i++) {
        const lad = q.findLoc((l: any) => /ladder/i.test(l.name ?? '') && l.distance <= 6);
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 9000, 8);
    }
    return recharged;
}

/**
 * Crafts and enchants spare `Ring of duelling (8)` and/or `Games necklace (8)` from banked Gold bars,
 * cut/uncut Emeralds/Sapphires, and Cosmic runes via Al Kharid furnace (`3274, 3186`).
 */
export async function craftSpareTeleportJewellery(
    q: any,
    opts: { targetDuelRings?: number; targetGamesNecks?: number; reserveGoldBars?: number } = {},
): Promise<{ rings: number; necks: number }> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const craftingLv = getSkillLevelLive(q, 'Crafting');
    const magicLv = getSkillLevelLive(q, 'Magic');
    if (craftingLv < 27 || magicLv < 27) return { rings: 0, necks: 0 };

    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const bankItems = (): any[] => st()?.bank?.items ?? [];
    const total = (id: number) => q.cnt(id) + itemCountInRows(bankItems(), id);
    const wornIds = () => wornItemIds(st());
    const hasAirStaff = () => STAFF_AIR_IDS.some(id => total(id) > 0 || wornIds().has(id));
    const hasWaterStaff = () => STAFF_WATER_IDS.some(id => total(id) > 0 || wornIds().has(id));

    const haveDuelRings = Math.floor(countFamilyCharges(q.inv(), bankItems(), DUELING_IDS) / 8);
    const haveGamesNecks = Math.floor(countFamilyCharges(q.inv(), bankItems(), GAMES_IDS) / 8);
    const wantRings = Math.max(0, (opts.targetDuelRings ?? 4) - haveDuelRings);
    const wantNecks = Math.max(0, (opts.targetGamesNecks ?? 3) - haveGamesNecks);
    const makeRingsRaw = Math.min(wantRings, total(WARCHEST_ID.emerald), total(WARCHEST_ID.ringMould) > 0 ? wantRings : 0);
    const makeNecksRaw = Math.min(wantNecks, total(WARCHEST_ID.sapphire), total(WARCHEST_ID.necklaceMould) > 0 ? wantNecks : 0);
    const makeRings = hasAirStaff() ? makeRingsRaw : Math.min(makeRingsRaw, Math.floor(total(WARCHEST_ID.air) / 3));
    const makeNecks = hasWaterStaff() ? makeNecksRaw : Math.min(makeNecksRaw, total(WARCHEST_ID.water));

    const cosmicsAvail = total(WARCHEST_ID.cosmic);
    const reserveBars = Math.max(0, opts.reserveGoldBars ?? 0);
    const barsAvail = Math.max(0, total(WARCHEST_ID.goldBar) - reserveBars);
    let ringsLeft = Math.min(makeRings, barsAvail, cosmicsAvail);
    let necksLeft = Math.min(makeNecks, Math.max(0, barsAvail - ringsLeft), Math.max(0, cosmicsAvail - ringsLeft));
    if (ringsLeft + necksLeft <= 0) return { rings: 0, necks: 0 };

    let totalRingsCrafted = 0;
    let totalNecksCrafted = 0;

    while (ringsLeft + necksLeft > 0) {
        if (!st()?.bank?.isOpen) await helpers.openBankChecked(q);
        // Reserve up to 5 slots for moulds + cosmic + air/water runes/staves; craft <= 11 items (22 slots) per trip
        const chunkRings = Math.min(ringsLeft, 11);
        const chunkNecks = Math.min(necksLeft, 11 - chunkRings);
        if (chunkRings + chunkNecks <= 0) break;

        const useAirStaff = chunkRings > 0 && total(WARCHEST_ID.air) < chunkRings * 3 && STAFF_AIR_IDS.some(id => total(id) > 0);
        const useWaterStaff = chunkNecks > 0 && total(WARCHEST_ID.water) < chunkNecks && STAFF_WATER_IDS.some(id => total(id) > 0);
        const airStaffId = useAirStaff ? STAFF_AIR_IDS.find(id => total(id) > 0) : undefined;
        const waterStaffId = useWaterStaff ? STAFF_WATER_IDS.find(id => total(id) > 0) : undefined;

        await helpers.withdrawIds(q, [
            ...(chunkRings > 0 ? [{ id: WARCHEST_ID.ringMould, amount: 1 }, { id: WARCHEST_ID.emerald, amount: chunkRings }] : []),
            ...(chunkNecks > 0 ? [{ id: WARCHEST_ID.necklaceMould, amount: 1 }, { id: WARCHEST_ID.sapphire, amount: chunkNecks }] : []),
            { id: WARCHEST_ID.goldBar, amount: chunkRings + chunkNecks },
            { id: WARCHEST_ID.cosmic, amount: chunkRings + chunkNecks },
            ...(chunkRings > 0 && !useAirStaff && total(WARCHEST_ID.air) >= chunkRings * 3 ? [{ id: WARCHEST_ID.air, amount: chunkRings * 3 }] : []),
            ...(airStaffId && !wornIds().has(airStaffId) ? [{ id: airStaffId, amount: 1 }] : []),
            ...(chunkNecks > 0 && !useWaterStaff && total(WARCHEST_ID.water) >= chunkNecks ? [{ id: WARCHEST_ID.water, amount: chunkNecks }] : []),
            ...(waterStaffId && !wornIds().has(waterStaffId) ? [{ id: waterStaffId, amount: 1 }] : []),
        ]);
        await helpers.closeBankChecked(q);

        await smartTravel(q, 'to al kharid furnace jewellery', { x: 3274, z: 3186, tol: 2 });
        const furnace = () => q.findLoc((l: any) => /furnace/i.test(l.name ?? '') && l.distance <= 8);

        const craftBatchAtFurnace = async (gemId: number, productId: number, compId: number, slot: number, targetBatch: number) => {
            let made = 0;
            while (made < targetBatch && q.has(gemId) && q.has(WARCHEST_ID.goldBar)) {
                const f = furnace();
                if (!f) break;
                const rem = targetBatch - made;
                const opIdx = rem > 5 ? 3 : rem > 1 ? 2 : 1; // crafting_jewelry: inv_button1=1, inv_button2=5, inv_button3=10
                const before = q.cnt(productId);
                await q.useOnLoc(WARCHEST_ID.goldBar, f);
                await q.waitUntil(() => !!st()?.modalOpen || q.cnt(productId) > before, 10);
                await q.s.direct({ type: 'clickComponentWithOption', componentId: compId, optionIndex: opIdx, slot, reason: `SDK craft jewel ${productId}` });
                const expectedAfter = before + Math.min(rem, opIdx === 3 ? 10 : opIdx === 2 ? 5 : 1);
                let lastProg = q.cnt(productId);
                let stall = 0;
                while (q.cnt(productId) < expectedAfter && q.has(gemId) && q.has(WARCHEST_ID.goldBar) && stall < 6) {
                    await waitTicks(q.s, 1);
                    const nowCnt = q.cnt(productId);
                    if (nowCnt > lastProg) {
                        lastProg = nowCnt;
                        stall = 0;
                    } else {
                        stall++;
                    }
                }
                const delta = Math.max(0, q.cnt(productId) - before);
                made += delta;
                if (delta === 0) break;
            }
            return made;
        };

        const ringsMade = chunkRings > 0 ? await craftBatchAtFurnace(WARCHEST_ID.emerald, 1639, 4233, 2, chunkRings) : 0;
        const necksMade = chunkNecks > 0 ? await craftBatchAtFurnace(WARCHEST_ID.sapphire, 1656, 4239, 1, chunkNecks) : 0;
        if (st()?.modalOpen || st()?.dialog?.isOpen) {
            await q.s.direct({ type: 'closeModal', reason: 'SDK close jewellery modal' }).catch(() => {});
        }

        const enchantOne = async (unenchId: number, comp: string, outId: number, needAirStaff: boolean, needWaterStaff: boolean): Promise<boolean> => {
            if (!q.has(unenchId) || !q.has(WARCHEST_ID.cosmic)) return false;
            if (needAirStaff && !STAFF_AIR_IDS.some(id => wornIds().has(id))) {
                const stf = (q.inv() ?? []).find((x: any) => STAFF_AIR_IDS.includes(x?.id));
                if (!stf) return false;
                const op = (stf.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text ?? ''))?.opIndex ?? 2;
                await q.s.direct({ type: 'useInventoryItem', slot: stf.slot, optionIndex: op, reason: 'SDK equip air staff enchant' });
                return false;
            }
            if (needWaterStaff && !STAFF_WATER_IDS.some(id => wornIds().has(id))) {
                const stf = (q.inv() ?? []).find((x: any) => STAFF_WATER_IDS.includes(x?.id));
                if (!stf) return false;
                const op = (stf.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text ?? ''))?.opIndex ?? 2;
                await q.s.direct({ type: 'useInventoryItem', slot: stf.slot, optionIndex: op, reason: 'SDK equip water staff enchant' });
                return false;
            }
            const item = (q.inv() ?? []).find((x: any) => x.id === unenchId);
            if (!item) return false;
            const before = q.cnt(outId);
            await q.s.direct({ type: 'spellOnItem', itemId: item.id, slot: item.slot, spellComponent: componentId(comp), reason: 'SDK enchant jewel' });
            await q.waitUntil(() => q.cnt(outId) > before, 4);
            return q.cnt(outId) > before;
        };

        let lastWeaveTick = -10;
        const canWeaveRings = () => q.has(1639) && q.has(WARCHEST_ID.cosmic) && (q.cnt(WARCHEST_ID.air) >= 3 || STAFF_AIR_IDS.some(id => wornIds().has(id) || q.has(id)));
        const canWeaveNecks = () => q.has(1656) && q.has(WARCHEST_ID.cosmic) && (q.cnt(WARCHEST_ID.water) >= 1 || STAFF_WATER_IDS.some(id => wornIds().has(id) || q.has(id)));
        const weaveEnchantStep = async () => {
            const now = typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0);
            if (now - lastWeaveTick < 3) return;
            if (canWeaveRings()) {
                lastWeaveTick = now;
                const needAir = q.cnt(WARCHEST_ID.air) < 3;
                await enchantOne(1639, 'magic:enchant_lvl2', 2552, needAir, false);
            } else if (canWeaveNecks()) {
                lastWeaveTick = now;
                const needWater = q.cnt(WARCHEST_ID.water) < 1;
                await enchantOne(1656, 'magic:enchant_lvl1', 3853, false, needWater);
            }
        };

        if (typeof q.s?.direct === 'function' && typeof q.s?.tick === 'function' && typeof q.s?.onTick === 'function') {
            await walkWithWeave(
                q,
                () => smartTravel(q, 'to al kharid bank post jewel', { x: 3269, z: 3167, tol: 2 }),
                weaveEnchantStep,
            );
        } else {
            await smartTravel(q, 'to al kharid bank post jewel', { x: 3269, z: 3167, tol: 2 });
        }

        // Finish any remaining unenchanted rings/necklaces on arrival
        for (let guard = 0; guard < 24 && canWeaveRings(); guard++) {
            const ok = await enchantOne(1639, 'magic:enchant_lvl2', 2552, q.cnt(WARCHEST_ID.air) < 3, false);
            if (!ok && q.cnt(WARCHEST_ID.air) < 3 && !STAFF_AIR_IDS.some(id => wornIds().has(id))) break;
            if (!ok && STAFF_AIR_IDS.some(id => wornIds().has(id)) && q.cnt(1639) > 0) {
                // Retry once after equipping staff; otherwise avoid infinite loop if mock fails
                const retry = await enchantOne(1639, 'magic:enchant_lvl2', 2552, false, false);
                if (!retry) break;
            }
        }
        for (let guard = 0; guard < 24 && canWeaveNecks(); guard++) {
            const ok = await enchantOne(1656, 'magic:enchant_lvl1', 3853, false, q.cnt(WARCHEST_ID.water) < 1);
            if (!ok && q.cnt(WARCHEST_ID.water) < 1 && !STAFF_WATER_IDS.some(id => wornIds().has(id))) break;
            if (!ok && STAFF_WATER_IDS.some(id => wornIds().has(id)) && q.cnt(1656) > 0) {
                const retry = await enchantOne(1656, 'magic:enchant_lvl1', 3853, false, false);
                if (!retry) break;
            }
        }

        const wornNow: any[] = st()?.equipment ?? [];
        if (wornNow.length > 0 && typeof q.s?.bot?.unequipItem === 'function') {
            await batchProcess5PerTick(q, [...wornNow], (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}));
        }

        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set([]));
        totalRingsCrafted += ringsMade;
        totalNecksCrafted += necksMade;
        ringsLeft -= chunkRings;
        necksLeft -= chunkNecks;
        if (ringsMade === 0 && necksMade === 0) break;
    }
    return { rings: totalRingsCrafted, necks: totalNecksCrafted };
}

export type CraftableRuneKey = 'air' | 'mind' | 'water' | 'earth' | 'fire' | 'body' | 'cosmic' | 'chaos' | 'nature' | 'law';

export interface CraftableRuneAltarMeta {
    key: CraftableRuneKey;
    runeId: number;
    talismanId: number;
    level: number;
    xpPerEss: number;
    multiplier: number | null;
    ruinsId: number;
    ruins: { x: number; z: number };
    outside: { x: number; z: number };
    altarId: number;
    portalId: number;
    nearestBank: { name: string; x: number; z: number };
}

// Ground-truth Rev-289 runecraft.dbrow + obj.pack + loc.pack + 25x server XP rate.
export const CRAFTABLE_RUNE_ALTARS: Readonly<Record<CraftableRuneKey, CraftableRuneAltarMeta>> = {
    air: {
        key: 'air', runeId: 556, talismanId: 1438, level: 1, xpPerEss: 125, multiplier: 11,
        ruinsId: 2452, ruins: { x: 2985, z: 3292 }, outside: { x: 2983, z: 3288 },
        altarId: 2478, portalId: 2465, nearestBank: { name: 'Falador East Bank', x: 3013, z: 3355 },
    },
    mind: {
        key: 'mind', runeId: 558, talismanId: 1448, level: 2, xpPerEss: 137.5, multiplier: 14,
        ruinsId: 2453, ruins: { x: 2982, z: 3514 }, outside: { x: 2980, z: 3511 },
        altarId: 2479, portalId: 2466, nearestBank: { name: 'Edgeville Bank', x: 3094, z: 3491 },
    },
    water: {
        key: 'water', runeId: 555, talismanId: 1444, level: 5, xpPerEss: 150, multiplier: 19,
        ruinsId: 2454, ruins: { x: 3185, z: 3165 }, outside: { x: 3182, z: 3162 },
        altarId: 2480, portalId: 2467, nearestBank: { name: 'Draynor Bank', x: 3092, z: 3245 },
    },
    earth: {
        key: 'earth', runeId: 557, talismanId: 1440, level: 9, xpPerEss: 162.5, multiplier: 26,
        ruinsId: 2455, ruins: { x: 3306, z: 3474 }, outside: { x: 3303, z: 3477 },
        altarId: 2481, portalId: 2468, nearestBank: { name: 'Varrock East Bank', x: 3253, z: 3420 },
    },
    fire: {
        key: 'fire', runeId: 554, talismanId: 1442, level: 14, xpPerEss: 175, multiplier: 35,
        ruinsId: 2456, ruins: { x: 3313, z: 3255 }, outside: { x: 3310, z: 3252 },
        altarId: 2482, portalId: 2469, nearestBank: { name: 'Al Kharid Bank', x: 3269, z: 3167 },
    },
    body: {
        key: 'body', runeId: 559, talismanId: 1446, level: 20, xpPerEss: 187.5, multiplier: 46,
        ruinsId: 2457, ruins: { x: 3053, z: 3445 }, outside: { x: 3050, z: 3442 },
        altarId: 2483, portalId: 2470, nearestBank: { name: 'Edgeville Bank', x: 3094, z: 3491 },
    },
    cosmic: {
        key: 'cosmic', runeId: 564, talismanId: 1454, level: 27, xpPerEss: 200, multiplier: 59,
        ruinsId: 2458, ruins: { x: 3176, z: 9497 }, outside: { x: 3173, z: 9501 },
        altarId: 2484, portalId: 2471, nearestBank: { name: 'Zanaris Bank', x: 3152, z: 9578 },
    },
    chaos: {
        key: 'chaos', runeId: 562, talismanId: 1452, level: 35, xpPerEss: 212.5, multiplier: 74,
        ruinsId: 2461, ruins: { x: 3060, z: 3591 }, outside: { x: 3060, z: 3585 },
        altarId: 2487, portalId: 2474, nearestBank: { name: 'Edgeville Bank', x: 3094, z: 3491 },
    },
    nature: {
        key: 'nature', runeId: 561, talismanId: 1462, level: 44, xpPerEss: 225, multiplier: 91,
        ruinsId: 2460, ruins: { x: 2869, z: 3019 }, outside: { x: 2865, z: 3022 },
        altarId: 2486, portalId: 2473, nearestBank: { name: 'Shilo Bank', x: 2852, z: 2955 },
    },
    law: {
        key: 'law', runeId: 563, talismanId: 1458, level: 54, xpPerEss: 237.5, multiplier: null,
        ruinsId: 2459, ruins: { x: 2858, z: 3381 }, outside: { x: 2858, z: 3378 },
        altarId: 2485, portalId: 2472, nearestBank: { name: 'Falador West Bank', x: 2946, z: 3368 },
    },
};

export interface PickaxeTier {
    id: number;
    name: string;
    shopRe: RegExp;
    cost: number;
    minMining: number;
    minAttack: number;
    miningRate: number;
}

/**
 * Rev-289 pickaxe tiers ordered best-to-worst (`pickaxes.obj`, `tier*.rs2`, `dwarven_mine.inv:42-47`).
 */
export const PICKAXE_TIERS: readonly PickaxeTier[] = [
    { id: 1275, name: 'Rune pickaxe', shopRe: /^rune pickaxe$/i, cost: 32_000, minMining: 41, minAttack: 40, miningRate: 2 },
    { id: 1271, name: 'Adamant pickaxe', shopRe: /^adamant pickaxe$/i, cost: 3_200, minMining: 31, minAttack: 30, miningRate: 3 },
    { id: 1273, name: 'Mithril pickaxe', shopRe: /^mithril pickaxe$/i, cost: 1_300, minMining: 21, minAttack: 20, miningRate: 4 },
    { id: 1269, name: 'Steel pickaxe', shopRe: /^steel pickaxe$/i, cost: 500, minMining: 6, minAttack: 5, miningRate: 5 },
    { id: 1267, name: 'Iron pickaxe', shopRe: /^iron pickaxe$/i, cost: 140, minMining: 1, minAttack: 1, miningRate: 6 },
    { id: 1265, name: 'Bronze pickaxe', shopRe: /^bronze pickaxe$/i, cost: 1, minMining: 1, minAttack: 1, miningRate: 7 },
];

export const PICKAXE_IDS: readonly number[] = PICKAXE_TIERS.map(t => t.id);
export const PICKAXE_ID_SET: ReadonlySet<number> = new Set(PICKAXE_IDS);

export const RUNECRAFT_PICKAXE_PRIORITY: readonly { id: number; minMining: number; minAttack: number }[] = PICKAXE_TIERS.map(
    ({ id, minMining, minAttack }) => ({ id, minMining, minAttack }),
);

export function pickaxeTierById(id: number | null | undefined): PickaxeTier | undefined {
    if (typeof id !== 'number') return undefined;
    return PICKAXE_TIERS.find(t => t.id === id);
}

function collectOwnedPickaxeIds(q: any, includeBank = true): Set<number> {
    const owned = new Set<number>();
    const st = q?.st?.() ?? q?.s?.sdk?.getState?.();
    for (const eq of st?.equipment ?? []) {
        if (eq && PICKAXE_ID_SET.has(eq.id)) owned.add(eq.id);
    }
    for (const inv of (q?.inv?.() ?? st?.inventory ?? [])) {
        if (inv && PICKAXE_ID_SET.has(inv.id)) owned.add(inv.id);
    }
    if (includeBank) {
        for (const bk of st?.bank?.items ?? []) {
            if (bk && (bk.count ?? 0) > 0 && PICKAXE_ID_SET.has(bk.id)) owned.add(bk.id);
        }
    }
    return owned;
}

/**
 * Returns the highest-tier pickaxe ID owned (equipment + inventory, plus bank when `includeBank !== false`)
 * that meets `miningLevel`, falling back to any owned pickaxe if none meets the level.
 */
export function bestOwnedPickaxeId(
    q: any,
    opts: { includeBank?: boolean; miningLevel?: number } = {},
): number | null {
    const owned = collectOwnedPickaxeIds(q, opts.includeBank !== false);
    if (owned.size === 0) return null;
    const miningLv = opts.miningLevel ?? getSkillLevelLive(q, 'Mining');
    const usable = PICKAXE_TIERS.find(t => owned.has(t.id) && miningLv >= t.minMining);
    if (usable) return usable.id;
    return PICKAXE_TIERS.find(t => owned.has(t.id))?.id ?? null;
}

/**
 * Returns true if any pickaxe tier (`1265`–`1275`) is owned in equipment, inventory, or (optionally) bank.
 */
export function hasAnyOwnedPickaxe(q: any, opts: { includeBank?: boolean } = {}): boolean {
    return collectOwnedPickaxeIds(q, opts.includeBank !== false).size > 0;
}

/**
 * Returns the best Rev-289 pickaxe tier usable at `miningLevel` and affordable with `coins` at Nurmof.
 */
export function bestAffordablePickaxeTier(
    miningLevel: number,
    coins: number,
    opts: { maxTierId?: number } = {},
): PickaxeTier | null {
    const maxIdx = opts.maxTierId !== undefined ? PICKAXE_TIERS.findIndex(t => t.id === opts.maxTierId) : -1;
    const minIdx = maxIdx >= 0 ? maxIdx : 0;
    for (let i = minIdx; i < PICKAXE_TIERS.length; i++) {
        const tier = PICKAXE_TIERS[i]!;
        if (miningLevel >= tier.minMining && coins >= tier.cost) return tier;
    }
    return null;
}

/**
 * Returns all pickaxe IDs in `ownedIds` strictly weaker than the best owned pickaxe usable at `miningLevel`.
 * Never drops the active usable best pickaxe or any higher tier awaiting a Mining level unlock.
 */
export function findObsoletePickaxeIds(ownedIds: Iterable<number>, miningLevel: number): number[] {
    const owned = new Set<number>();
    for (const id of ownedIds) {
        if (PICKAXE_ID_SET.has(id)) owned.add(id);
    }
    const bestUsableIdx = PICKAXE_TIERS.findIndex(t => owned.has(t.id) && miningLevel >= t.minMining);
    if (bestUsableIdx < 0) return [];
    const obsolete: number[] = [];
    for (let i = bestUsableIdx + 1; i < PICKAXE_TIERS.length; i++) {
        const id = PICKAXE_TIERS[i]!.id;
        if (owned.has(id)) obsolete.push(id);
    }
    return obsolete;
}

/**
 * Drops obsolete lower-tier pickaxes currently in inventory when a strictly better usable tier is owned.
 */
export async function dropObsoletePickaxes(
    q: any,
    opts: { miningLevel?: number; includeBank?: boolean; knownOwnedIds?: Iterable<number> } = {},
): Promise<number[]> {
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const miningLv = opts.miningLevel ?? getSkillLevelLive(q, 'Mining');
    const owned = collectOwnedPickaxeIds(q, opts.includeBank !== false);
    if (opts.knownOwnedIds) {
        for (const id of opts.knownOwnedIds) {
            if (PICKAXE_ID_SET.has(id)) owned.add(id);
        }
    }
    const obsoleteSet = new Set(findObsoletePickaxeIds(owned, miningLv));
    if (obsoleteSet.size === 0) return [];
    const dropped: number[] = [];
    for (const item of [...(q?.inv?.() ?? st()?.inventory ?? [])]) {
        if (!item || !obsoleteSet.has(item.id)) continue;
        if (typeof q?.s?.bot?.dropItem === 'function') {
            await q.s.bot.dropItem(item).catch(() => {});
        } else if (typeof q?.s?.direct === 'function') {
            await q.s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK drop obsolete pickaxe' }).catch(() => {});
        }
        dropped.push(item.id);
    }
    if (dropped.length > 0) await waitTicks(q.s, 1);
    return dropped;
}

export interface EnsureBestPickaxeOptions {
    alreadyInDwarvenMine?: boolean;
    preferNorthLadder?: boolean;
    useBank?: boolean;
    reopenBank?: boolean;
    returnToOriginBank?: boolean;
    minDesiredTierId?: number;
    maxTierId?: number;
    dropObsolete?: boolean;
    equip?: boolean;
    returnBank?: OverworldBankSite;
}

export interface EnsureBestPickaxeResult {
    upgraded: boolean;
    bestId: number | null;
    boughtId: number | null;
    droppedIds: number[];
}

/**
 * Upgrades to the best affordable usable pickaxe from Nurmof (Dwarven Mine `(2998, 9844)` via
 * North Ladder `(3019, 3451)`), using shared-world `buyShopResilient` and cleaning up obsolete
 * lower tiers so slot budgets stay constant.
 */
export async function ensureBestPickaxe(
    q: any,
    opts: EnsureBestPickaxeOptions = {},
): Promise<EnsureBestPickaxeResult> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const pos = () => q?.pos?.() ?? st()?.player;
    const invItems = (): any[] => q?.inv?.() ?? st()?.inventory ?? [];
    const bankItems = (): any[] => st()?.bank?.items ?? [];
    const worldZ = () => Number(pos()?.worldZ ?? 0);
    const miningLv = getSkillLevelLive(q, 'Mining');
    const attackLv = getSkillLevelLive(q, 'Attack');
    const inFieldMode = !!opts.alreadyInDwarvenMine || !!opts.preferNorthLadder || opts.useBank === false;
    const startedBankOpen = !!st()?.bank?.isOpen;
    const dropObsolete = opts.dropObsolete !== false;

    const resolveBank = (): OverworldBankSite => opts.returnBank ?? findNearestBank(q);

    const rankOf = (id: number | null | undefined) => {
        if (typeof id !== 'number') return Number.MAX_SAFE_INTEGER;
        const idx = PICKAXE_TIERS.findIndex(t => t.id === id);
        return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
    };

    const isDesiredSatisfied = (bestId: number | null): boolean => {
        if (!opts.minDesiredTierId) return false;
        const desiredRank = rankOf(opts.minDesiredTierId);
        return rankOf(bestId) <= desiredRank;
    };

    let returnBank = resolveBank();
    let capturedBankBest: number | null = null;

    if (!inFieldMode) {
        if (!startedBankOpen || Number(pos()?.level ?? 0) !== 0) {
            await smartTravel(q, `to ${returnBank.name} pickaxe`, { x: returnBank.x, z: returnBank.z, level: returnBank.level ?? 0, tol: 2 });
            await helpers.openBankChecked(q);
        }
        returnBank = resolveBank();
        const totalCoins = q.cnt(WARCHEST_ID.coins) + itemCountInRows(bankItems(), WARCHEST_ID.coins);
        const currentBest = bestOwnedPickaxeId(q, { includeBank: true, miningLevel: miningLv });
        capturedBankBest = currentBest;
        const targetTier = bestAffordablePickaxeTier(miningLv, totalCoins, { maxTierId: opts.maxTierId });
        if (!targetTier || rankOf(currentBest) <= rankOf(targetTier.id) || isDesiredSatisfied(currentBest)) {
            if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
                await helpers.closeBankChecked(q);
            }
            return { upgraded: false, bestId: currentBest, boughtId: null, droppedIds: [] };
        }

        // Prepare clean pack: coins + Falador Tele runes (never holding conflicting items)
        await helpers.depositAllExceptIds(q, new Set([WARCHEST_ID.coins]));
        const bCoins = itemCountInRows(bankItems(), WARCHEST_ID.coins);
        const wantCoins = Math.min(totalCoins, Math.max(targetTier.cost + 2_000, 35_000));
        const needCoinsWithdraw = Math.max(0, Math.min(bCoins, wantCoins - q.cnt(WARCHEST_ID.coins)));
        await helpers.withdrawIds(q, [
            ...(needCoinsWithdraw > 0 ? [{ id: WARCHEST_ID.coins, amount: needCoinsWithdraw }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.law) > 0 ? [{ id: WARCHEST_ID.law, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.law)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.water) > 0 ? [{ id: WARCHEST_ID.water, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.water)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.air) > 0 ? [{ id: WARCHEST_ID.air, amount: Math.min(12, itemCountInRows(bankItems(), WARCHEST_ID.air)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.fire) > 0 ? [{ id: WARCHEST_ID.fire, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.fire)) }] : []),
            ...(STAFF_AIR_IDS.some(id => itemCountInRows(bankItems(), id) > 0) ? [{ id: STAFF_AIR_IDS.find(id => itemCountInRows(bankItems(), id) > 0)!, amount: 1 }] : []),
            ...(STAFF_WATER_IDS.some(id => itemCountInRows(bankItems(), id) > 0) ? [{ id: STAFF_WATER_IDS.find(id => itemCountInRows(bankItems(), id) > 0)!, amount: 1 }] : []),
        ]);
        await helpers.closeBankChecked(q);
    }

    const currentBestNow = capturedBankBest ?? bestOwnedPickaxeId(q, { includeBank: !inFieldMode, miningLevel: miningLv });
    const invCoins = q.cnt(WARCHEST_ID.coins);
    const targetFieldTier = bestAffordablePickaxeTier(miningLv, invCoins, { maxTierId: opts.maxTierId });
    if (!targetFieldTier || rankOf(currentBestNow) <= rankOf(targetFieldTier.id) || isDesiredSatisfied(currentBestNow)) {
        return { upgraded: false, bestId: currentBestNow, boughtId: null, droppedIds: [] };
    }

    const targetRank = rankOf(targetFieldTier.id);
    const curRank = rankOf(currentBestNow);
    const candidates = PICKAXE_TIERS.filter((t, idx) =>
        idx >= targetRank
        && idx < curRank
        && miningLv >= t.minMining
        && invCoins >= t.cost,
    );
    if (candidates.length === 0) {
        return { upgraded: false, bestId: currentBestNow, boughtId: null, droppedIds: [] };
    }

    // Travel to Dwarven Mine North Ladder `(3019, 3451)` and climb down if not already underground
    if (!opts.alreadyInDwarvenMine && worldZ() < 9000) {
        await smartTravel(q, 'to dwarven mine north ladder pickaxe', { x: 3019, z: 3451, level: 0, tol: 1 });
        for (let i = 0; i < 6 && worldZ() < 9000; i++) {
            const ladder = (q.findLoc?.((l: any) =>
                /stair|ladder|trapdoor/i.test(l.name ?? '')
                && (l.distance ?? 99) <= 6
                && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text ?? '')),
            ) ?? (st()?.nearbyLocs ?? []).find((l: any) =>
                /stair|ladder|trapdoor/i.test(l.name ?? '')
                && (l.distance ?? 99) <= 6
                && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text ?? '')),
            ));
            if (ladder) {
                const op = (ladder.optionsWithIndex ?? []).find((o: any) => /climb-down/i.test(o.text ?? ''))?.opIndex ?? 1;
                await q.opLoc?.(ladder, op);
                if (await q.waitUntil?.(() => Number(pos()?.worldZ ?? 0) > 9000, 10)) break;
            } else {
                await waitTicks(q.s, 1);
            }
        }
    }

    let boughtId: number | null = null;
    let droppedIds: number[] = [];

    if (worldZ() > 9000) {
        const findNurmof = () => (q.npc?.(/^nurmof$/i)
            ?? (st()?.nearbyNpcs ?? []).find((n: any) => /^nurmof$/i.test(n.name ?? '')));
        await q.walk?.('to nurmof pickaxe shop', [{ x: 2998, z: 9844, tol: 3 }]);
        if (!findNurmof()) {
            for (const wp of [{ x: 3000, z: 9835, tol: 3 }, { x: 2996, z: 9848, tol: 3 }]) {
                if (findNurmof()) break;
                await q.walk?.('search nurmof wander', [wp]).catch(() => {});
            }
        }

        // Guarantee at least 1 free inventory slot before opening Nurmof shop
        if (invItems().length >= 28) {
            const bronze = invItems().find((i: any) => i.id === 1265);
            if (bronze && q.cnt(WARCHEST_ID.coins) >= 500 && typeof q?.s?.bot?.dropItem === 'function') {
                await q.s.bot.dropItem(bronze).catch(() => {});
                await waitTicks(q.s, 1);
                droppedIds.push(1265);
            } else {
                const eatFood = invItems().find((i: any) => PLAIN_FOOD_IDS.includes(i.id));
                if (eatFood && typeof q?.s?.direct === 'function') {
                    await q.s.direct({ type: 'useInventoryItem', slot: eatFood.slot, optionIndex: 1, reason: 'SDK make pickaxe slot' }).catch(() => {});
                    await waitTicks(q.s, 2);
                } else {
                    const obDropped = await dropObsoletePickaxes(q, { miningLevel: miningLv, includeBank: false });
                    droppedIds.push(...obDropped);
                }
            }
        }

        for (const tier of candidates) {
            clearShopItemDrained(/^nurmof$/i, tier.id);
            await buyShopResilient(q, /^nurmof$/i, [
                { nameOrRe: tier.shopRe, id: tier.id, wantTotal: 1, stackable: false },
            ]);
            const nowOwned = q.has?.(tier.id) || (st()?.equipment ?? []).some((e: any) => e?.id === tier.id);
            if (nowOwned) {
                boughtId = tier.id;
                console.log(`PICKAXE_UPGRADE bought=${tier.name}(${tier.id}) prev=${currentBestNow ?? 'none'} mining=${miningLv} coinsLeft=${q.cnt(WARCHEST_ID.coins)}`);
                break;
            }
        }

        if (boughtId && dropObsolete) {
            const obInv = await dropObsoletePickaxes(q, { miningLevel: miningLv, includeBank: !inFieldMode });
            droppedIds.push(...obInv);
        }

        const boughtTier = pickaxeTierById(boughtId);
        if (opts.equip && boughtId && boughtTier && miningLv >= boughtTier.minMining && attackLv >= boughtTier.minAttack && q.has?.(boughtId)) {
            await helpers.equipById(q, boughtId).catch(() => {});
        }
    }

    const exitDwarvenMineNorth = async () => {
        if (worldZ() <= 9000) return;
        await q.walk?.('to dwarven mine north ladder up', [{ x: 3019, z: 9850, tol: 2 }]);
        for (let i = 0; i < 6 && worldZ() > 9000; i++) {
            const ladder = (q.findLoc?.((l: any) =>
                /stair|ladder|trapdoor/i.test(l.name ?? '')
                && (l.distance ?? 99) <= 6
                && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text ?? '')),
            ) ?? (st()?.nearbyLocs ?? []).find((l: any) =>
                /stair|ladder|trapdoor/i.test(l.name ?? '')
                && (l.distance ?? 99) <= 6
                && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text ?? '')),
            ));
            if (ladder) {
                const op = (ladder.optionsWithIndex ?? []).find((o: any) => /climb-up/i.test(o.text ?? ''))?.opIndex ?? 1;
                await q.opLoc?.(ladder, op);
                if (await q.waitUntil?.(() => Number(pos()?.worldZ ?? 9999) < 9000, 10)) break;
            } else {
                await waitTicks(q.s, 1);
            }
        }
    };

    if (opts.alreadyInDwarvenMine) {
        const finalBest = bestOwnedPickaxeId(q, { includeBank: false, miningLevel: miningLv });
        return { upgraded: boughtId !== null, bestId: finalBest, boughtId, droppedIds };
    }

    if (inFieldMode) {
        await exitDwarvenMineNorth();
        const finalBest = bestOwnedPickaxeId(q, { includeBank: !inFieldMode, miningLevel: miningLv });
        return { upgraded: boughtId !== null, bestId: finalBest, boughtId, droppedIds };
    }

    // Bank-backed return path: Falador tele if available, else north ladder -> returnBank -> clean up bank
    if (worldZ() > 9000) {
        const teleRes = await safeTeleWithStaff(q, 'fally tele post nurmof', 'magic:falador_teleport', 2965, 3380, {
            required: false,
            walkFallback: false,
        });
        if (!teleRes.ok && worldZ() > 9000) {
            await exitDwarvenMineNorth();
        }
    }
    const exitBank = opts.returnToOriginBank || opts.returnBank ? returnBank : findNearestBank(q);
    await smartTravel(q, `back to ${exitBank.name} pickaxe`, { x: exitBank.x, z: exitBank.z, level: exitBank.level ?? 0, tol: 2 });
    await helpers.openBankChecked(q);
    await helpers.depositAllExceptIds(q, new Set([]));

    // Retire obsolete lower-tier pickaxes stored in bank only after confirming the upgrade is safely owned
    if (boughtId && dropObsolete) {
        const snapshotOwned = collectOwnedPickaxeIds(q, true);
        const bankObs = findObsoletePickaxeIds(snapshotOwned, miningLv)
            .filter(id => itemCountInRows(bankItems(), id) > 0);
        if (bankObs.length > 0) {
            await helpers.withdrawIds(q, bankObs.map(id => ({ id, amount: itemCountInRows(bankItems(), id) })));
            await helpers.closeBankChecked(q);
            const bankDropped = await dropObsoletePickaxes(q, { miningLevel: miningLv, includeBank: true, knownOwnedIds: snapshotOwned });
            droppedIds.push(...bankDropped);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([]));
        }
    }

    if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
        await helpers.closeBankChecked(q);
    }
    const finalBest = bestOwnedPickaxeId(q, { includeBank: true, miningLevel: miningLv });
    return { upgraded: boughtId !== null, bestId: finalBest, boughtId, droppedIds };
}

const RC_ESSENCE_ID = 1436;
const RC_ESSENCE_ROCKS = [
    { x: 2891, z: 4847 },
    { x: 2893, z: 4812 },
    { x: 2925, z: 4848 },
    { x: 2927, z: 4814 },
] as const;
const RC_ESSENCE_PORTALS = [
    { x: 2885, z: 4850 },
    { x: 2889, z: 4813 },
    { x: 2932, z: 4854 },
    { x: 2933, z: 4815 },
] as const;

let airTalismanFarmAttemptedThisRun = false;
let zaffStavesVisitedThisRun = false;

export function resetRunecraftStateForTest(): void {
    airTalismanFarmAttemptedThisRun = false;
    zaffStavesVisitedThisRun = false;
}

export interface RunecraftPlanInput {
    rcXp: number;
    deficits: Partial<Record<CraftableRuneKey, number>>;
    ownedTalismans: ReadonlySet<number>;
    hasDuelingRing?: boolean;
    hasDramenStaff?: boolean;
    lostCityComplete?: boolean;
    allowAirTalismanFarm?: boolean;
}

export interface RunecraftPlanStep {
    rune: CraftableRuneKey;
    essCount: number;
    reason: 'train' | 'deficit';
    expectedRunes: number;
    expectedXp: number;
}

export interface RunecraftPlanResult {
    startRcLevel: number;
    endRcLevel: number;
    totalEssRequired: number;
    steps: RunecraftPlanStep[];
    skipped: Partial<Record<CraftableRuneKey, string>>;
    needAirTalismanFarm: boolean;
}

/**
 * Computes exact Rune Essence (`1436`) and ordered altar craft steps to satisfy all
 * craftable rune deficits plus any intermediate RC leveling (`Air 125 -> Fire 175 / Body 187.5`).
 */
export function planRunecraftRunePack(input: RunecraftPlanInput): RunecraftPlanResult {
    const startXp = Math.max(0, Number(input.rcXp) || 0);
    const startRcLevel = levelForXp(startXp);
    const skipped: Partial<Record<CraftableRuneKey, string>> = {};
    const remDeficits: Partial<Record<CraftableRuneKey, number>> = {};

    const requestedEntries = (Object.entries(input.deficits) as Array<[CraftableRuneKey, number | undefined]>)
        .filter(([, amt]) => (amt ?? 0) > 0);

    if (requestedEntries.length === 0) {
        return {
            startRcLevel,
            endRcLevel: startRcLevel,
            totalEssRequired: 0,
            steps: [],
            skipped,
            needAirTalismanFarm: false,
        };
    }

    const effectiveTalismans = new Set<number>(input.ownedTalismans);
    const hasLowerTrainingTalisman = [1438, 1448, 1444, 1440].some(id => effectiveTalismans.has(id));
    const hasAnyCraftableOwnedOtherThanAir = requestedEntries.some(([k]) => {
        if (k === 'air') return false;
        const meta = CRAFTABLE_RUNE_ALTARS[k];
        if (!meta || !effectiveTalismans.has(meta.talismanId)) return false;
        if (k === 'cosmic' && (!input.hasDramenStaff || input.lostCityComplete === false)) return false;
        return true;
    });
    const wantAirDirectly = (input.deficits.air ?? 0) > 0;
    const needAirTalismanFarm = Boolean(
        input.allowAirTalismanFarm !== false
        && !effectiveTalismans.has(1438)
        && ((startRcLevel < 14 && !hasLowerTrainingTalisman && hasAnyCraftableOwnedOtherThanAir) || wantAirDirectly),
    );
    if (needAirTalismanFarm) {
        effectiveTalismans.add(1438);
    }

    const craftableKeys: CraftableRuneKey[] = [];
    for (const [k, rawAmt] of requestedEntries) {
        const amt = Math.ceil(Number(rawAmt) || 0);
        if (amt <= 0) continue;
        const meta = CRAFTABLE_RUNE_ALTARS[k];
        if (!meta) continue;
        if (!effectiveTalismans.has(meta.talismanId)) {
            skipped[k] = 'missing_talisman';
            continue;
        }
        if (k === 'cosmic' && (!input.hasDramenStaff || input.lostCityComplete === false)) {
            skipped[k] = 'missing_zanaris_access';
            continue;
        }
        remDeficits[k] = amt;
        craftableKeys.push(k);
    }

    if (craftableKeys.length === 0) {
        return {
            startRcLevel,
            endRcLevel: startRcLevel,
            totalEssRequired: 0,
            steps: [],
            skipped,
            needAirTalismanFarm: false,
        };
    }

    const highestTargetLevel = Math.max(...craftableKeys.map(k => CRAFTABLE_RUNE_ALTARS[k].level));
    const targetXp = xpForLevel(highestTargetLevel);
    const trainingPriority: readonly CraftableRuneKey[] = ['body', 'fire', 'earth', 'water', 'mind', 'air'];
    const steps: RunecraftPlanStep[] = [];

    let simXp = startXp;
    let simLevel = levelForXp(simXp);
    const pendingTotal = () => craftableKeys.reduce((sum, k) => sum + (remDeficits[k] ?? 0), 0);

    const pushStep = (step: RunecraftPlanStep) => {
        const prev = steps[steps.length - 1];
        if (prev && prev.rune === step.rune && prev.reason === step.reason) {
            prev.essCount += step.essCount;
            prev.expectedRunes += step.expectedRunes;
            prev.expectedXp += step.expectedXp;
        } else {
            steps.push(step);
        }
    };

    for (let guard = 0; guard < 32 && (simXp < targetXp || pendingTotal() > 0); guard++) {
        const readyDeficitKey = craftableKeys
            .filter(k => (remDeficits[k] ?? 0) > 0 && simLevel >= CRAFTABLE_RUNE_ALTARS[k].level)
            .sort((a, b) => CRAFTABLE_RUNE_ALTARS[a].level - CRAFTABLE_RUNE_ALTARS[b].level)[0];

        if (readyDeficitKey) {
            const meta = CRAFTABLE_RUNE_ALTARS[readyDeficitKey];
            const perEss = meta.multiplier ? Math.floor(simLevel / meta.multiplier) + 1 : 1;
            const essCount = Math.ceil((remDeficits[readyDeficitKey] ?? 0) / perEss);
            const expectedRunes = essCount * perEss;
            const expectedXp = essCount * meta.xpPerEss;
            pushStep({
                rune: readyDeficitKey,
                essCount,
                reason: 'deficit',
                expectedRunes,
                expectedXp,
            });
            remDeficits[readyDeficitKey] = 0;
            simXp += expectedXp;
            simLevel = levelForXp(simXp);
            continue;
        }

        const trainKey = trainingPriority.find(k => {
            const meta = CRAFTABLE_RUNE_ALTARS[k];
            return simLevel >= meta.level && effectiveTalismans.has(meta.talismanId);
        });
        if (!trainKey) {
            for (const k of craftableKeys) {
                if ((remDeficits[k] ?? 0) > 0) {
                    skipped[k] = 'missing_training_talisman';
                    remDeficits[k] = 0;
                }
            }
            break;
        }

        const trainMeta = CRAFTABLE_RUNE_ALTARS[trainKey];
        const nextMilestones = [
            highestTargetLevel,
            ...trainingPriority
                .filter(k => effectiveTalismans.has(CRAFTABLE_RUNE_ALTARS[k].talismanId) && CRAFTABLE_RUNE_ALTARS[k].level > simLevel)
                .map(k => CRAFTABLE_RUNE_ALTARS[k].level),
            ...craftableKeys
                .filter(k => (remDeficits[k] ?? 0) > 0 && CRAFTABLE_RUNE_ALTARS[k].level > simLevel)
                .map(k => CRAFTABLE_RUNE_ALTARS[k].level),
        ].filter(lv => lv > simLevel);
        const nextLevel = nextMilestones.length > 0 ? Math.min(...nextMilestones) : highestTargetLevel;
        const nextMilestoneXp = Math.min(targetXp, xpForLevel(nextLevel));
        const xpNeeded = Math.max(0, nextMilestoneXp - simXp);
        if (xpNeeded <= 0) break;

        const essCount = Math.max(1, Math.ceil(xpNeeded / trainMeta.xpPerEss));
        const perEss = trainMeta.multiplier ? Math.floor(simLevel / trainMeta.multiplier) + 1 : 1;
        const expectedRunes = essCount * perEss;
        const expectedXp = essCount * trainMeta.xpPerEss;
        pushStep({
            rune: trainKey,
            essCount,
            reason: 'train',
            expectedRunes,
            expectedXp,
        });
        simXp += expectedXp;
        simLevel = levelForXp(simXp);
    }

    const totalEssRequired = steps.reduce((sum, s) => sum + s.essCount, 0);
    return {
        startRcLevel,
        endRcLevel: simLevel,
        totalEssRequired,
        steps,
        skipped,
        needAirTalismanFarm: needAirTalismanFarm && steps.some(s => s.rune === 'air'),
    };
}

export interface RunecraftPackOptions {
    allowDarkWizardsAirTalisman?: boolean;
    reopenBank?: boolean;
    extraEssenceMargin?: number;
}

export interface RunecraftPackResult {
    crafted: Partial<Record<CraftableRuneKey, number>>;
    essenceMined: number;
    essenceUsed: number;
    startRcLevel: number;
    endRcLevel: number;
    trips: number;
    skipped: Partial<Record<CraftableRuneKey, string>>;
}

/**
 * Crafts all requested Rev-289 runes (`air..law`) in one Runecraft-first pass:
 * checks owned talismans (farming 1 Air talisman at Varrock Dark Wizards once per run if needed),
 * mines exact Rune Essence (`1436`) at Aubury <-> Varrock East Bank (using best owned pickaxe),
 * auto-levels Runecraft (`Air -> Fire/Body`) up to the highest needed altar, and banks all runes.
 */
export async function runecraftRunePack(
    q: any,
    deficits: Partial<Record<CraftableRuneKey, number>>,
    opts: RunecraftPackOptions = {},
): Promise<RunecraftPackResult> {
    const startLv = getSkillLevelLive(q, 'Runecraft');
    const positiveEntries = (Object.entries(deficits) as Array<[CraftableRuneKey, number | undefined]>)
        .filter(([, v]) => (v ?? 0) > 0);
    if (positiveEntries.length === 0) {
        return {
            crafted: {},
            essenceMined: 0,
            essenceUsed: 0,
            startRcLevel: startLv,
            endRcLevel: startLv,
            trips: 0,
            skipped: {},
        };
    }

    const helpers = await import('../ironman-live-test/audit-helpers');
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const startedBankOpen = !!st()?.bank?.isOpen;
    const nearestBank = () => findNearestBank(q);

    if (!startedBankOpen || (q?.lvl?.() ?? st()?.player?.level ?? 0) !== 0) {
        const b = nearestBank();
        await smartTravel(q, `to ${b.name} rcpack`, { x: b.x, z: b.z, level: b.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
    }

    const bankItems = (): any[] => st()?.bank?.items ?? [];
    const bankCount = (id: number) => itemCountInRows(bankItems(), id);
    const totalOf = (id: number) => q.cnt(id) + bankCount(id);
    const wornHas = (id: number) => (st()?.equipment ?? []).some((e: any) => e?.id === id);

    const ownedTalismansSet = () => {
        const s = new Set<number>();
        for (const meta of Object.values(CRAFTABLE_RUNE_ALTARS)) {
            if (totalOf(meta.talismanId) > 0) s.add(meta.talismanId);
        }
        return s;
    };

    const getRcXp = (): number => {
        if (typeof q?.xp === 'function') return Number(q.xp('Runecraft')) || 0;
        const sk = (st()?.skills ?? []).find((k: any) => k?.name?.toLowerCase() === 'runecraft');
        if (typeof sk?.xp === 'number') return sk.xp;
        return xpForLevel(getSkillLevelLive(q, 'Runecraft'));
    };

    const lostCityComplete = (() => {
        try {
            if (typeof helpers?.questStateOf === 'function' && st()?.quests) {
                return helpers.questStateOf(q, 'Lost City') === 'complete';
            }
        } catch {
            // Fall through when mock omits quest list
        }
        return true;
    })();
    const shiloComplete = (() => {
        try {
            if (typeof helpers?.questStateOf === 'function' && st()?.quests) {
                return helpers.questStateOf(q, 'Shilo Village') === 'complete';
            }
        } catch {
            // Fall through when mock omits quest list
        }
        return false;
    })();

    const hasDuelingRing = () => DUELING_IDS.some(id => totalOf(id) > 0 || wornHas(id));
    const hasDramenStaff = totalOf(772) > 0 || wornHas(772);

    const prePlan = planRunecraftRunePack({
        rcXp: getRcXp(),
        deficits,
        ownedTalismans: ownedTalismansSet(),
        hasDuelingRing: hasDuelingRing(),
        hasDramenStaff,
        lostCityComplete,
        allowAirTalismanFarm: opts.allowDarkWizardsAirTalisman !== false && !airTalismanFarmAttemptedThisRun,
    });

    if (prePlan.needAirTalismanFarm && !airTalismanFarmAttemptedThisRun) {
        airTalismanFarmAttemptedThisRun = true;
        try {
            await helpers.depositAllExceptIds(q, new Set([]));
            const gearPick = [
                [4587, 1305, 1434, 1333, 35, 1325].find(id => bankCount(id) > 0),
                [1127, 1125].find(id => bankCount(id) > 0),
                [1079, 1077].find(id => bankCount(id) > 0),
            ].filter((x): x is number => typeof x === 'number');
            if (gearPick.length > 0) {
                await helpers.withdrawIds(q, gearPick.map(id => ({ id, amount: 1 })));
            }
            await helpers.closeBankChecked(q);
            for (const gid of gearPick) {
                if (q.has?.(gid)) await helpers.equipById(q, gid).catch(() => {});
            }
            await smartTravel(q, 'to varrock dark wizards air talisman', { x: 3230, z: 3370, level: 0, tol: 3 });
            const guard = createOwnKillLootGuard();
            await fastKillAndLoot(q, {
                label: 'farm-air-talisman-rcpack',
                guard,
                npcFilter: n => /dark wizard|man/i.test(n.name ?? ''),
                lootIds: [1438],
                done: () => q.has(1438),
                recenter: { x: 3230, z: 3370, radius: 6 },
                maxLootDist: 12,
                maxTicks: 400,
            });
            await smartTravel(q, 'to varrock east bank post air talisman', { x: 3253, z: 3420, level: 0, tol: 2 });
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([]));
        } catch (err) {
            console.log(`WARN runecraftRunePack(air_talisman): ${(err as Error)?.message ?? String(err)}`);
            const b = nearestBank();
            await smartTravel(q, 'to bank post air tal err', { x: b.x, z: b.z, level: 0, tol: 2 }).catch(() => {});
            await helpers.openBankChecked(q).catch(() => {});
            await helpers.depositAllExceptIds(q, new Set([])).catch(() => {});
        }
    }

    const plan = planRunecraftRunePack({
        rcXp: getRcXp(),
        deficits,
        ownedTalismans: ownedTalismansSet(),
        hasDuelingRing: hasDuelingRing(),
        hasDramenStaff,
        lostCityComplete,
        allowAirTalismanFarm: false,
    });

    if (plan.totalEssRequired <= 0) {
        if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
            await helpers.closeBankChecked(q);
        }
        return {
            crafted: {},
            essenceMined: 0,
            essenceUsed: 0,
            startRcLevel: plan.startRcLevel,
            endRcLevel: levelForXp(getRcXp()),
            trips: 0,
            skipped: plan.skipped,
        };
    }

    const unequipAllInBank = async () => {
        const eq = q?.s?.sdk?.getEquipment?.() ?? st()?.equipment ?? [];
        if (eq.length > 0 && typeof q?.s?.bot?.unequipItem === 'function') {
            if (st()?.bank?.isOpen) await helpers.closeBankChecked(q);
            await batchProcess5PerTick(
                q,
                [...eq],
                (e: any) => q.s.bot.unequipItem(e).catch(() => {}),
            );
            await helpers.openBankChecked(q);
        }
        await helpers.depositAllExceptIds(q, new Set([]));
    };

    const clearModals = async () => {
        for (let i = 0; i < 6; i++) {
            const cur = st();
            if (!cur?.dialog?.isOpen && !cur?.modalOpen && !cur?.interface?.isOpen) return;
            await q.s.direct({ type: 'closeModal', reason: 'SDK rcpack modal' }).catch(() => {});
            await waitTicks(q.s, 1);
        }
    };

    const essTarget = plan.totalEssRequired + Math.max(0, opts.extraEssenceMargin ?? 0);
    let essenceMined = 0;

    if (totalOf(RC_ESSENCE_ID) < essTarget) {
        let miningLv = getSkillLevelLive(q, 'Mining');
        const attackLv = getSkillLevelLive(q, 'Attack');
        const essDeficit = essTarget - totalOf(RC_ESSENCE_ID);
        if (essDeficit >= 56 && miningLv >= 6) {
            const bestOwned = bestOwnedPickaxeId(q, { includeBank: true, miningLevel: miningLv });
            const targetUpgrade = bestAffordablePickaxeTier(miningLv, totalOf(WARCHEST_ID.coins));
            const rankIdx = (id: number | null) => {
                if (typeof id !== 'number') return Number.MAX_SAFE_INTEGER;
                const idx = PICKAXE_TIERS.findIndex(t => t.id === id);
                return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
            };
            if (targetUpgrade && targetUpgrade.cost >= 500 && rankIdx(targetUpgrade.id) < rankIdx(bestOwned)) {
                await ensureBestPickaxe(q, {
                    reopenBank: true,
                    dropObsolete: true,
                    returnBank: { name: 'Varrock East Bank', x: 3253, z: 3420 },
                });
                miningLv = getSkillLevelLive(q, 'Mining');
            }
        }
        const pickEntry = RUNECRAFT_PICKAXE_PRIORITY.find(p => totalOf(p.id) > 0 && miningLv >= p.minMining)
            ?? RUNECRAFT_PICKAXE_PRIORITY.find(p => totalOf(p.id) > 0);
        if (pickEntry) {
            await smartTravel(q, 'to varrock east bank ess mine', { x: 3253, z: 3420, level: 0, tol: 2 });
            await helpers.openBankChecked(q);
            await unequipAllInBank();
            await helpers.withdrawIds(q, [{ id: pickEntry.id, amount: 1 }]);
            await helpers.closeBankChecked(q);
            const canEquipPick = miningLv >= pickEntry.minMining && attackLv >= pickEntry.minAttack;
            if (canEquipPick && q.has?.(pickEntry.id)) {
                await helpers.equipById(q, pickEntry.id).catch(() => {});
            }

            let mineStallGuard = 0;
            while (totalOf(RC_ESSENCE_ID) < essTarget && mineStallGuard < 3) {
                await smartTravel(q, 'to aubury ess mine rcpack', { x: 3253, z: 3402, level: 0, tol: 2 });
                const door = q.findLoc?.((l: any) => /door/i.test(l.name ?? '') && l.distance <= 4 && l.optionsWithIndex?.some((o: any) => /^open$/i.test(o.text)));
                if (door) {
                    await q.opLoc?.(door, 1);
                    await waitTicks(q.s, 2);
                }
                const aub = q.npc?.(/aubury/i);
                if (aub) {
                    const teleOp = (aub.optionsWithIndex ?? []).find((o: any) => /teleport/i.test(o.text ?? ''))?.opIndex ?? 4;
                    await q.s.direct({ type: 'interactNpc', npcIndex: aub.index, optionIndex: teleOp, reason: 'SDK aubury ess' });
                    await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 4500, 15);
                }
                if ((q.pos()?.worldZ ?? 0) <= 4500) {
                    await q.talk?.('aubury ess rcpack', /aubury/i, [/teleport me to the rune essence/i], () => (q.pos()?.worldZ ?? 0) > 4500, { x: 3253, z: 3402 }, 20);
                }
                if ((q.pos()?.worldZ ?? 0) <= 4500) {
                    mineStallGuard++;
                    break;
                }

                const targetRock = [...RC_ESSENCE_ROCKS].sort((a, b) =>
                    Math.max(Math.abs((q.pos()?.worldX ?? 0) - a.x), Math.abs((q.pos()?.worldZ ?? 0) - a.z)) -
                    Math.max(Math.abs((q.pos()?.worldX ?? 0) - b.x), Math.abs((q.pos()?.worldZ ?? 0) - b.z)),
                )[0]!;
                await q.walk?.('to ess rock rcpack', [{ x: targetRock.x, z: targetRock.z, tol: 3 }]);

                const pickWorn = wornHas(pickEntry.id);
                const wantLoad = Math.min(pickWorn ? 28 : 27, essTarget - bankCount(RC_ESSENCE_ID));
                let stall = 0;
                let clickedMine = false;
                let lastGainTick = q.T?.() ?? q.s?.tick?.() ?? 0;
                const invLen = () => (st()?.inventory ?? []).length;

                while (q.cnt(RC_ESSENCE_ID) < wantLoad && invLen() < 28 && stall < 24) {
                    const before = q.cnt(RC_ESSENCE_ID);
                    const now = q.T?.() ?? q.s?.tick?.() ?? lastGainTick;
                    if (!clickedMine || now - lastGainTick >= 8) {
                        const rock = (st()?.nearbyLocs ?? [])
                            .filter((l: any) => (l.id === 2491 || /blankrunestone|rune essence/i.test(l.name ?? '')) && l.optionsWithIndex?.some((o: any) => /mine/i.test(o.text)))
                            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                        if (!rock) {
                            await waitTicks(q.s, 2);
                            stall++;
                            continue;
                        }
                        await q.opLoc?.(rock, 1);
                        clickedMine = true;
                        lastGainTick = now;
                    }
                    await q.waitUntil(() => q.cnt(RC_ESSENCE_ID) > before || invLen() >= 28, 6);
                    if (q.cnt(RC_ESSENCE_ID) > before) {
                        essenceMined += q.cnt(RC_ESSENCE_ID) - before;
                        lastGainTick = q.T?.() ?? q.s?.tick?.() ?? lastGainTick;
                        stall = 0;
                    } else {
                        stall++;
                        if (stall % 2 === 0) clickedMine = false;
                    }
                }

                const targetPortal = [...RC_ESSENCE_PORTALS].sort((a, b) =>
                    Math.max(Math.abs((q.pos()?.worldX ?? 0) - a.x), Math.abs((q.pos()?.worldZ ?? 0) - a.z)) -
                    Math.max(Math.abs((q.pos()?.worldX ?? 0) - b.x), Math.abs((q.pos()?.worldZ ?? 0) - b.z)),
                )[0]!;
                await q.walk?.('to ess portal rcpack', [{ x: targetPortal.x, z: targetPortal.z, tol: 3 }]);
                const portal = (st()?.nearbyLocs ?? [])
                    .filter((l: any) => l.id === 2492 || /blankrunestone_exit_portal|portal/i.test(l.name ?? ''))
                    .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                if (portal) {
                    await q.opLoc?.(portal, 1);
                    await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
                }

                await smartTravel(q, 'to varrock east bank ess deposit', { x: 3253, z: 3420, level: 0, tol: 2 });
                await helpers.openBankChecked(q);
                const essItem = (st()?.inventory ?? []).find((i: any) => i.id === RC_ESSENCE_ID);
                const gotThisTrip = q.cnt(RC_ESSENCE_ID);
                if (essItem && typeof q.s?.bot?.depositItem === 'function') {
                    await q.s.bot.depositItem(essItem, -1);
                    await q.waitUntil(() => q.cnt(RC_ESSENCE_ID) === 0, 10);
                } else {
                    await helpers.depositAllExceptIds(q, new Set([pickEntry.id]));
                }
                if (gotThisTrip === 0) mineStallGuard++;
                else mineStallGuard = 0;
                if (totalOf(RC_ESSENCE_ID) < essTarget) await helpers.closeBankChecked(q);
            }

            if (!st()?.bank?.isOpen) await helpers.openBankChecked(q);
            await unequipAllInBank();
        }
    }

    const enterAltar = async (meta: CraftableRuneAltarMeta) => {
        for (let i = 0; i < 15; i++) {
            if ((q.pos()?.worldZ ?? 0) > 4500) return;
            await clearModals();
            const ruins = q.findLoc?.((l: any) => l.id === meta.ruinsId || /mysterious ruins/i.test(l.name ?? ''));
            if (ruins) {
                if (typeof q.useOnLoc === 'function') {
                    await q.useOnLoc(meta.talismanId, ruins);
                } else if (typeof q.s?.bot?.useItemOnLoc === 'function') {
                    await q.s.bot.useItemOnLoc(meta.talismanId, ruins.id, ruins.x, ruins.z);
                } else {
                    const tal = (st()?.inventory ?? []).find((x: any) => x.id === meta.talismanId);
                    if (tal) await q.s.direct({ type: 'useItemOnLoc', itemSlot: tal.slot, x: ruins.x, z: ruins.z, locId: ruins.id, reason: 'SDK enter altar' });
                }
                if (await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 4500 || !!st()?.modalOpen, 10)) {
                    if (st()?.modalOpen) await clearModals();
                    if ((q.pos()?.worldZ ?? 0) > 4500) return;
                }
            } else {
                await waitTicks(q.s, 1);
            }
        }
        throw new Error(`runecraftRunePack: failed entering ${meta.key} altar`);
    };

    const craftAndExit = async (meta: CraftableRuneAltarMeta, skipPortal = false) => {
        const altar = q.findLoc?.((l: any) => l.id === meta.altarId || (/altar/i.test(l.name ?? '') && (l.distance ?? 0) <= 30));
        if (!altar) throw new Error(`runecraftRunePack: ${meta.key} altar not found`);
        await q.opLoc?.(altar, 1);
        await q.waitUntil(() => q.cnt(RC_ESSENCE_ID) === 0, 20);
        await waitTicks(q.s, 4);
        await clearModals();
        if (skipPortal) return;
        const portal = q.findLoc?.((l: any) => l.id === meta.portalId || (/portal/i.test(l.name ?? '') && (l.distance ?? 0) <= 30));
        if (portal) {
            await q.opLoc?.(portal, 1);
            await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
        }
    };

    const rubDueling = async (destRe: RegExp, arrived: () => boolean): Promise<boolean> => {
        const ring = (st()?.inventory ?? []).find((i: any) => (DUELING_IDS as readonly number[]).includes(i?.id));
        if (!ring) return false;
        await clearModals();
        const rubOp = ring.optionsWithIndex?.find((o: any) => /rub/i.test(o.text ?? ''))?.opIndex ?? 4;
        await q.s.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: rubOp, reason: 'SDK rub dueling rcpack' });
        await q.waitUntil(() => !!q.dialogOpen?.() || !!st()?.dialog?.isOpen, 8);
        if (!q.dialogOpen?.() && !st()?.dialog?.isOpen) return false;
        await q.converse?.([destRe], arrived, 12);
        return arrived();
    };

    const inZanaris = (p: any) => !!p && p.level === 0 && p.worldX >= 3130 && p.worldX <= 3270 && p.worldZ >= 9472 && p.worldZ <= 9600;
    const crafted: Partial<Record<CraftableRuneKey, number>> = {};
    let essenceUsed = 0;
    let trips = 0;

    for (const step of plan.steps) {
        const meta = CRAFTABLE_RUNE_ALTARS[step.rune];
        let essRem = step.essCount;
        if (essRem <= 0) continue;

        if (!st()?.bank?.isOpen) await helpers.openBankChecked(q);
        if (step.rune === 'law') {
            await unequipAllInBank();
        } else {
            await helpers.depositAllExceptIds(q, new Set([]));
        }

        if (step.rune === 'cosmic' && !inZanaris(q.pos?.() ?? st()?.player)) {
            if (totalOf(772) > 0 && !wornHas(772)) {
                await helpers.withdrawIds(q, [{ id: 772, amount: 1 }]);
                await helpers.closeBankChecked(q);
                await helpers.equipById(q, 772).catch(() => {});
            } else {
                await helpers.closeBankChecked(q);
            }
            await smartTravel(q, 'to zanaris shed rcpack', { x: 3201, z: 3169, level: 0, tol: 2 });
            for (let i = 0; i < 4 && !inZanaris(q.pos?.() ?? st()?.player); i++) {
                const shed = q.findLoc?.((l: any) => l.id === 2406) ?? { id: 2406, x: 3202, z: 3169 };
                await q.opLoc?.(shed, 1);
                await q.waitUntil(() => inZanaris(q.pos?.() ?? st()?.player), 10);
            }
        }

        while (essRem > 0) {
            const useFireDueling = step.rune === 'fire' && hasDuelingRing();
            const bankTarget = useFireDueling
                ? { name: 'Castle Wars Bank', x: 2443, z: 3083 }
                : step.rune === 'nature' && !shiloComplete
                    ? { name: 'Ardougne South Bank', x: 2655, z: 3283 }
                    : meta.nearestBank;

            if (!st()?.bank?.isOpen) {
                await smartTravel(q, `to ${bankTarget.name} rcpack ${step.rune}`, { x: bankTarget.x, z: bankTarget.z, level: 0, tol: 2 });
                await helpers.openBankChecked(q);
            }
            if (step.rune === 'law') {
                await unequipAllInBank();
            }
            await helpers.depositAllExceptIds(q, new Set([meta.talismanId, ...(useFireDueling ? DUELING_IDS : [])]));

            const bankEss = bankCount(RC_ESSENCE_ID);
            if (bankEss <= 0 && q.cnt(RC_ESSENCE_ID) <= 0) break;

            const ringNeeded = useFireDueling && !DUELING_IDS.some(id => q.has?.(id)) ? DUELING_IDS.find(id => bankCount(id) > 0) : undefined;
            const talNeeded = q.has?.(meta.talismanId) ? 0 : 1;
            const cap = useFireDueling ? 26 : 27;
            const load = Math.min(cap, essRem, bankEss);
            if (load <= 0) break;

            await helpers.withdrawIds(q, [
                ...(talNeeded > 0 ? [{ id: meta.talismanId, amount: 1 }] : []),
                ...(ringNeeded !== undefined ? [{ id: ringNeeded, amount: 1 }] : []),
                { id: RC_ESSENCE_ID, amount: load },
            ]);
            const runesBefore = q.cnt(meta.runeId);
            await helpers.closeBankChecked(q);

            if (step.rune === 'law') {
                await smartTravel(q, 'to port sarim entrana rcpack', { x: 3047, z: 3235, level: 0, tol: 2 });
                await q.talk?.('sail entrana rcpack', /monk of entrana/i, [/yes, okay, i'm ready to go/i], () => (q.pos()?.worldX ?? 9999) < 2900 && (q.pos()?.worldZ ?? 0) >= 3325, { x: 3047, z: 3235 }, 45);
                if ((q.lvl?.() ?? 0) === 1) {
                    const plank = q.findLoc?.((l: any) => /gangplank/i.test(l.name ?? ''));
                    if (plank) {
                        await q.opLoc?.(plank, 1);
                        await q.waitUntil(() => (q.lvl?.() ?? 0) === 0, 15);
                    }
                }
                await q.walk?.('to law ruins rcpack', [{ x: meta.outside.x, z: meta.outside.z, tol: 2 }]);
            } else if (step.rune === 'nature' && !shiloComplete) {
                await smartTravel(q, 'to ardy port nature rcpack', { x: 2679, z: 3275, level: 0, tol: 2 });
                await q.talk?.('barnaby nature rcpack', /^captain barnaby$/i, [/^yes please/i], () => (q.pos()?.worldX ?? 0) >= 2730, { x: 2679, z: 3275 }, 30);
                if ((q.lvl?.() ?? 0) === 1) {
                    const plank = q.findLoc?.((l: any) => /^gangplank$/i.test(l.name ?? ''));
                    if (plank) {
                        await q.opLoc?.(plank, 1);
                        await q.waitUntil(() => (q.lvl?.() ?? 0) === 0, 10);
                    }
                }
                await smartTravel(q, 'to nature ruins rcpack', { x: meta.outside.x, z: meta.outside.z, level: 0, tol: 2 });
            } else if (useFireDueling) {
                const tpOk = await rubDueling(/duel arena/i, () => (q.pos()?.worldX ?? 0) >= 3290 && (q.pos()?.worldZ ?? 0) >= 3210);
                if (!tpOk) {
                    await smartTravel(q, 'to fire ruins rcpack walk', { x: meta.outside.x, z: meta.outside.z, level: 0, tol: 2 });
                } else {
                    await q.walk?.('to fire ruins rcpack', [{ x: meta.outside.x, z: meta.outside.z, tol: 2 }]);
                }
            } else {
                await smartTravel(q, `to ${step.rune} ruins rcpack`, { x: meta.outside.x, z: meta.outside.z, level: 0, tol: 2 });
            }

            await enterAltar(meta);
            const canCwReturn = useFireDueling && DUELING_IDS.some(id => q.has?.(id));
            await craftAndExit(meta, canCwReturn);

            const gainedRunes = Math.max(0, q.cnt(meta.runeId) - runesBefore);
            crafted[step.rune] = (crafted[step.rune] ?? 0) + gainedRunes;
            essenceUsed += load;
            essRem -= load;
            trips++;

            if (canCwReturn) {
                const cwOk = await rubDueling(/castle wars/i, () => (q.pos()?.worldX ?? 9999) < 2500 && (q.pos()?.worldZ ?? 9999) < 3120);
                if (!cwOk && (q.pos()?.worldZ ?? 0) > 4500) {
                    const exitP = q.findLoc?.((l: any) => l.id === meta.portalId || (/portal/i.test(l.name ?? '') && (l.distance ?? 0) <= 30));
                    if (exitP) {
                        await q.opLoc?.(exitP, 1);
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
                    }
                }
            } else if (step.rune === 'law') {
                await q.walk?.('to entrana monk out rcpack', [{ x: 2834, z: 3335, tol: 2 }]);
                await q.talk?.('sail back port sarim rcpack', /monk of entrana/i, [/yes/i], () => (q.pos()?.worldX ?? 0) >= 2950, { x: 2834, z: 3335 }, 45);
            } else if (step.rune === 'nature' && !shiloComplete) {
                await smartTravel(q, 'to brimhaven port return rcpack', { x: 2772, z: 3229, level: 0, tol: 3 });
                await q.talk?.('sail brimhaven->ardy rcpack', /^customs officer$/i, [/can i journey/i, /search away/i, /^ok\.?$/i], () => (q.pos()?.worldX ?? 9999) < 2730, { x: 2772, z: 3229 }, 30);
                if ((q.lvl?.() ?? 0) === 1) {
                    const plank = q.findLoc?.((l: any) => /^gangplank$/i.test(l.name ?? ''));
                    if (plank) {
                        await q.opLoc?.(plank, 1);
                        await q.waitUntil(() => (q.lvl?.() ?? 0) === 0, 10);
                    }
                }
            }

            if (essRem <= 0) {
                const endBank = nearestBank();
                await smartTravel(q, `to ${endBank.name} deposit rcpack`, { x: endBank.x, z: endBank.z, level: 0, tol: 2 });
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set([]));
            }
        }
    }

    if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
        if (st()?.bank?.isOpen) await helpers.closeBankChecked(q);
    } else if (!st()?.bank?.isOpen) {
        const b = nearestBank();
        await smartTravel(q, `to ${b.name} reopen rcpack`, { x: b.x, z: b.z, level: 0, tol: 2 });
        await helpers.openBankChecked(q);
    }

    return {
        crafted,
        essenceMined,
        essenceUsed,
        startRcLevel: plan.startRcLevel,
        endRcLevel: levelForXp(getRcXp()),
        trips,
        skipped: plan.skipped,
    };
}

export interface EnsureWarchestOptions {
    minCoins?: number;
    targetCoins?: number;
    minLaw?: number;
    targetLaw?: number;
    minAir?: number;
    targetAir?: number;
    minWater?: number;
    targetWater?: number;
    minFire?: number;
    targetFire?: number;
    minEarth?: number;
    targetEarth?: number;
    minNature?: number;
    targetNature?: number;
    minCosmic?: number;
    targetCosmic?: number;
    ensureStaves?: boolean;
    reopenBank?: boolean;
    returnToOriginBank?: boolean;
    craftJewellery?: boolean;
    reserveGoldBars?: number;
    minDuelCharges?: number;
    minGamesCharges?: number;
}

/**
 * Computes the exact Rev-289 `shop.rs2` `calc_shop_value` sum (`sell=1000`, `delta=10`,
 * `max(-5000, -i * delta)` cap -> up to `6x` base cost) for buying `qty` units from full stock.
 */
export function estimateRev289ShopSpend(baseCost: number, qty: number, sell = 1000, delta = 10): number {
    let sum = 0;
    for (let i = 0; i < qty; i++) {
        const mod = Math.min(1000, Math.max(-5000, -i * delta));
        sum += Math.max(1, Math.floor((Math.max(100, sell - mod) * baseCost) / 1000));
    }
    return sum;
}

/**
 * Estimates total gp spend at Yanille Magic Guild (`sell=1000`, `delta=10`) for a warchest deficit.
 */
export function estimateWarchestSpend(deficits: {
    law?: number;
    air?: number;
    water?: number;
    fire?: number;
    earth?: number;
    nature?: number;
    staves?: number;
}): number {
    return (
        estimateRev289ShopSpend(40, deficits.law ?? 0) +
        estimateRev289ShopSpend(4, deficits.air ?? 0) +
        estimateRev289ShopSpend(4, deficits.water ?? 0) +
        estimateRev289ShopSpend(4, deficits.fire ?? 0) +
        estimateRev289ShopSpend(4, deficits.earth ?? 0) +
        estimateRev289ShopSpend(20, deficits.nature ?? 0) +
        (deficits.staves ?? 0) * 1500
    );
}

/**
 * Computes staff-aware rune deficits for `ensureTransportWarchest`.
 * Owning any matching elemental staff zeros both `min*` and `target*` defaults
 * so carried staves never trigger needless Runecrafting detours.
 */
export function computeWarchestDeficits(
    counts: {
        hasAirStaff: boolean;
        hasWaterStaff: boolean;
        hasFireStaff: boolean;
        hasEarthStaff: boolean;
        law: number;
        air: number;
        water: number;
        fire: number;
        earth: number;
        nature: number;
        cosmic: number;
    },
    magicLv: number,
    opts: EnsureWarchestOptions = {},
) {
    const minLaw = opts.minLaw ?? (magicLv >= 66 ? 100 : 0);
    const targetLaw = opts.targetLaw ?? (magicLv >= 66 ? 300 : minLaw);
    const minAir = opts.minAir ?? (counts.hasAirStaff ? 0 : (magicLv >= 66 ? 500 : 250));
    const targetAir = opts.targetAir ?? (counts.hasAirStaff ? 0 : (magicLv >= 66 ? 1500 : 500));
    const minWater = opts.minWater ?? (counts.hasWaterStaff ? 0 : (magicLv >= 66 ? 200 : 100));
    const targetWater = opts.targetWater ?? (counts.hasWaterStaff ? 0 : (magicLv >= 66 ? 600 : 250));
    const minFire = opts.minFire ?? (counts.hasFireStaff ? 0 : (magicLv >= 66 ? 200 : 100));
    const targetFire = opts.targetFire ?? (counts.hasFireStaff ? 0 : (magicLv >= 66 ? 600 : 250));
    const minEarth = opts.minEarth ?? (counts.hasEarthStaff ? 0 : (magicLv >= 66 ? 200 : 100));
    const targetEarth = opts.targetEarth ?? (counts.hasEarthStaff ? 0 : (magicLv >= 66 ? 600 : 250));
    const minNature = opts.minNature ?? 0;
    const targetNature = opts.targetNature ?? Math.max(minNature, 150);
    const minCosmic = opts.minCosmic ?? 0;
    const targetCosmic = opts.targetCosmic ?? Math.max(minCosmic, 80);

    return {
        minLaw, targetLaw,
        minAir, targetAir,
        minWater, targetWater,
        minFire, targetFire,
        minEarth, targetEarth,
        minNature, targetNature,
        minCosmic, targetCosmic,
        lawDef: minLaw > 0 && counts.law < minLaw ? Math.max(0, targetLaw - counts.law) : 0,
        airDef: minAir > 0 && counts.air < minAir ? Math.max(0, targetAir - counts.air) : 0,
        waterDef: minWater > 0 && counts.water < minWater ? Math.max(0, targetWater - counts.water) : 0,
        fireDef: minFire > 0 && counts.fire < minFire ? Math.max(0, targetFire - counts.fire) : 0,
        earthDef: minEarth > 0 && counts.earth < minEarth ? Math.max(0, targetEarth - counts.earth) : 0,
        natDef: minNature > 0 && counts.nature < minNature ? Math.max(0, targetNature - counts.nature) : 0,
        cosDef: minCosmic > 0 && counts.cosmic < minCosmic ? Math.max(0, targetCosmic - counts.cosmic) : 0,
    };
}

/**
 * Ensures spare teleport/utility runes via Runecraft-first `runecraftRunePack` (zero Magic Guild
 * or Aubury shop-buying detours; visits `Zaff` ONCE only if `ensureStaves` is set and a primary
 * elemental staff is still missing) plus gp reserve via East Ardougne Knights.
 * Staff-aware defaults: owning an Air/Water/Fire/Earth staff sets that rune's default reserve to `0`.
 * Returns immediately in 0 ticks when thresholds are met.
 */
export async function ensureTransportWarchest(
    q: any,
    opts: EnsureWarchestOptions = {},
): Promise<{ toppedUpCoins: boolean; toppedUpRunes: boolean }> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const magicLv = getSkillLevelLive(q, 'Magic');
    const thievLv = getSkillLevelLive(q, 'Thieving');
    const startedBankOpen = !!st()?.bank?.isOpen;

    const nearestBank = () => findNearestBank(q);
    const returnBank = nearestBank();

    if (!startedBankOpen || (q?.lvl?.() ?? st()?.player?.level ?? 0) !== 0) {
        await smartTravel(q, `to ${returnBank.name} warchest`, { x: returnBank.x, z: returnBank.z, level: returnBank.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
    }

    const bankItems = (): any[] => st()?.bank?.items ?? [];
    const wornHas = (id: number) => (st()?.equipment ?? []).some((e: any) => e?.id === id);
    const totalOf = (id: number) => q.cnt(id) + itemCountInRows(bankItems(), id) + (wornHas(id) ? 1 : 0);

    const computeThresholds = () =>
        computeWarchestDeficits(
            {
                hasAirStaff: STAFF_AIR_IDS.some(id => totalOf(id) > 0),
                hasWaterStaff: STAFF_WATER_IDS.some(id => totalOf(id) > 0),
                hasFireStaff: STAFF_FIRE_IDS.some(id => totalOf(id) > 0),
                hasEarthStaff: STAFF_EARTH_IDS.some(id => totalOf(id) > 0),
                law: totalOf(WARCHEST_ID.law),
                air: totalOf(WARCHEST_ID.air),
                water: totalOf(WARCHEST_ID.water),
                fire: totalOf(WARCHEST_ID.fire),
                earth: totalOf(WARCHEST_ID.earth),
                nature: totalOf(WARCHEST_ID.nature),
                cosmic: totalOf(WARCHEST_ID.cosmic),
            },
            magicLv,
            opts,
        );

    const initialT = computeThresholds();
    const lawBeforeTotal = totalOf(WARCHEST_ID.law);
    const natBeforeTotal = totalOf(WARCHEST_ID.nature);
    const runeTotalsBefore = {
        law: lawBeforeTotal,
        air: totalOf(WARCHEST_ID.air),
        water: totalOf(WARCHEST_ID.water),
        fire: totalOf(WARCHEST_ID.fire),
        earth: totalOf(WARCHEST_ID.earth),
        nature: natBeforeTotal,
        cosmic: totalOf(WARCHEST_ID.cosmic),
    };

    const missingStavesInitial = opts.ensureStaves && !zaffStavesVisitedThisRun
        ? [WARCHEST_ID.staffAir, WARCHEST_ID.staffWater, WARCHEST_ID.staffFire, WARCHEST_ID.staffEarth]
            .filter(id => totalOf(id) === 0 && !isShopItemDrained(/^zaff$/i, id))
        : [];
    const stavesBeforeCount = [WARCHEST_ID.staffAir, WARCHEST_ID.staffWater, WARCHEST_ID.staffFire, WARCHEST_ID.staffEarth]
        .filter(id => totalOf(id) > 0).length;

    const duelCharges = countFamilyCharges(q.inv?.() ?? st()?.inventory ?? [], bankItems(), DUELING_IDS);
    const gamesCharges = countFamilyCharges(q.inv?.() ?? st()?.inventory ?? [], bankItems(), GAMES_IDS);
    const reserveGoldBars = Math.max(0, opts.reserveGoldBars ?? 0);
    const needJewelCraft = !!opts.craftJewellery
        && getSkillLevelLive(q, 'Crafting') >= 27
        && magicLv >= 27
        && totalOf(WARCHEST_ID.goldBar) > reserveGoldBars
        && totalOf(WARCHEST_ID.cosmic) > 0
        && (
            (duelCharges < (opts.minDuelCharges ?? 8) && totalOf(WARCHEST_ID.emerald) > 0 && totalOf(WARCHEST_ID.ringMould) > 0)
            || (gamesCharges < (opts.minGamesCharges ?? 8) && totalOf(WARCHEST_ID.sapphire) > 0 && totalOf(WARCHEST_ID.necklaceMould) > 0)
        );

    const anyInitialWork = initialT.lawDef + initialT.airDef + initialT.waterDef + initialT.fireDef + initialT.earthDef + initialT.natDef + initialT.cosDef > 0
        || missingStavesInitial.length > 0;
    const baseMinCoins = opts.minCoins ?? (thievLv >= 55 ? 40_000 : 15_000);
    const staffSpend = missingStavesInitial.length * 1500;
    const needMinCoins = baseMinCoins <= 0 && missingStavesInitial.length === 0
        ? 0
        : Math.max(baseMinCoins, staffSpend + (missingStavesInitial.length > 0 ? 5_000 : 0));
    const needCoinsTopup = needMinCoins > 0 && thievLv >= 55 && totalOf(WARCHEST_ID.coins) < needMinCoins;
    const targetCoins = needMinCoins <= 0
        ? Math.max(0, opts.targetCoins ?? 0)
        : Math.max(opts.targetCoins ?? 85_000, needMinCoins + 25_000);

    if (!anyInitialWork && !needCoinsTopup && !needJewelCraft) {
        if (!startedBankOpen) await helpers.closeBankChecked(q);
        return { toppedUpCoins: false, toppedUpRunes: false };
    }

    const eqBefore: any[] = q.s?.sdk?.getEquipment?.() ?? [];
    if (eqBefore.length > 0 && typeof q.s?.bot?.unequipItem === 'function') {
        await helpers.closeBankChecked(q);
        await batchProcess5PerTick(
            q,
            [...eqBefore],
            (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}),
        );
        await helpers.openBankChecked(q);
    }
    await helpers.depositAllExceptIds(q, new Set([]));

    const foodPack = (): Array<{ id: number; amount: number }> => {
        const list: Array<{ id: number; amount: number }> = [];
        let left = 14;
        for (const fid of [385, 373, 379, 361, 329, 333, 1891, 2309, 1901]) {
            const avail = itemCountInRows(bankItems(), fid);
            if (avail > 0 && left > 0) {
                const amt = Math.min(avail, left);
                list.push({ id: fid, amount: amt });
                left -= amt;
            }
        }
        return list;
    };

    let toppedUpCoins = false;

    if (needCoinsTopup && totalOf(WARCHEST_ID.coins) < needMinCoins) {
        await helpers.withdrawIds(q, [
            ...(itemCountInRows(bankItems(), WARCHEST_ID.coins) > 0 ? [{ id: WARCHEST_ID.coins, amount: Math.min(targetCoins, itemCountInRows(bankItems(), WARCHEST_ID.coins)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.law) > 0 ? [{ id: WARCHEST_ID.law, amount: Math.min(10, itemCountInRows(bankItems(), WARCHEST_ID.law)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.air) > 0 ? [{ id: WARCHEST_ID.air, amount: Math.min(30, itemCountInRows(bankItems(), WARCHEST_ID.air)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.water) > 0 ? [{ id: WARCHEST_ID.water, amount: Math.min(10, itemCountInRows(bankItems(), WARCHEST_ID.water)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.staffAir) > 0 ? [{ id: WARCHEST_ID.staffAir, amount: 1 }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.staffWater) > 0 ? [{ id: WARCHEST_ID.staffWater, amount: 1 }] : []),
            ...foodPack(),
        ]);
        await helpers.closeBankChecked(q);

        const buyArdyBakerFood = async () => {
            if (q.cnt(WARCHEST_ID.coins) < 50) return;
            await smartTravel(q, 'to ardy baker warchest food', { x: 2654, z: 3311, level: 0, tol: 2 });
            await buyShopResilient(q, /^baker$/i, [
                { nameOrRe: 'Cake', id: 1891, wantTotal: Math.min(3, q.cnt(1891) + 3), stackable: false },
                { nameOrRe: 'Bread', id: 2309, wantTotal: Math.min(8, q.cnt(2309) + 6), stackable: false },
                { nameOrRe: 'Chocolate slice', id: 1901, wantTotal: Math.min(6, q.cnt(1901) + 6), stackable: false },
            ]);
        };

        if (q.cheb(2653, 3300) > 80) {
            await safeTeleWithStaff(q, 'ardy tele warchest gp', 'magic:ardougne_teleport', 2661, 3301, { required: false });
        }
        if (!PLAIN_FOOD_IDS.some(id => q.has(id))) {
            await buyArdyBakerFood();
        }
        if (!PLAIN_FOOD_IDS.some(id => q.has(id)) && (q.hp?.() ?? 99) <= 35) {
            throw new Error('ensureTransportWarchest: no food available for Ardougne Knight thieving');
        }
        await smartTravel(q, 'to ardy knights warchest', { x: 2582, z: 3297, level: 0, tol: 2 });
        await fastThieveKnight(q, {
            targetGp: targetCoins,
            knightArea: { x: 2582, z: 3297 },
            foodIds: PLAIN_FOOD_IDS,
            eatAt: 35,
            maxTicks: 4000,
            onNeedFood: async () => {
                await buyArdyBakerFood();
                if (PLAIN_FOOD_IDS.some(id => q.has(id))) {
                    await smartTravel(q, 'back to ardy knights warchest', { x: 2582, z: 3297, level: 0, tol: 2 });
                }
            },
        });
        toppedUpCoins = true;
        const postCoinsBank = opts.returnToOriginBank ? returnBank : findNearestBank(q);
        await smartTravel(q, `back to ${postCoinsBank.name} warchest coins`, { x: postCoinsBank.x, z: postCoinsBank.z, level: postCoinsBank.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set([]));
    }

    // Visit Zaff ONCE if primary elemental staves are still missing
    if (missingStavesInitial.length > 0 && !zaffStavesVisitedThisRun && totalOf(WARCHEST_ID.coins) >= 1500) {
        zaffStavesVisitedThisRun = true;
        await helpers.withdrawIds(q, [
            { id: WARCHEST_ID.coins, amount: Math.min(missingStavesInitial.length * 1600, itemCountInRows(bankItems(), WARCHEST_ID.coins)) },
            ...(itemCountInRows(bankItems(), WARCHEST_ID.law) > 0 ? [{ id: WARCHEST_ID.law, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.law)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.air) > 0 ? [{ id: WARCHEST_ID.air, amount: Math.min(12, itemCountInRows(bankItems(), WARCHEST_ID.air)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.fire) > 0 ? [{ id: WARCHEST_ID.fire, amount: Math.min(4, itemCountInRows(bankItems(), WARCHEST_ID.fire)) }] : []),
            ...(itemCountInRows(bankItems(), WARCHEST_ID.staffAir) > 0 ? [{ id: WARCHEST_ID.staffAir, amount: 1 }] : []),
        ]);
        await helpers.closeBankChecked(q);
        await smartTravel(q, 'to zaff staves warchest', { x: 3202, z: 3434, level: 0, tol: 2 });
        await buyShopResilient(q, /^zaff$/i, missingStavesInitial.map(id => ({ id, wantTotal: 1, stackable: false })));
        await smartTravel(q, 'to varrock west bank post zaff', { x: 3185, z: 3436, level: 0, tol: 2 });
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set([]));
    }

    // Recompute staff-aware rune deficits and fulfill via Runecraft-first pass
    const tAfterStaves = computeThresholds();
    const rcDeficits: Partial<Record<CraftableRuneKey, number>> = {
        ...(tAfterStaves.airDef > 0 ? { air: tAfterStaves.airDef } : {}),
        ...(tAfterStaves.waterDef > 0 ? { water: tAfterStaves.waterDef } : {}),
        ...(tAfterStaves.fireDef > 0 ? { fire: tAfterStaves.fireDef } : {}),
        ...(tAfterStaves.earthDef > 0 ? { earth: tAfterStaves.earthDef } : {}),
        ...(tAfterStaves.cosDef > 0 ? { cosmic: tAfterStaves.cosDef } : {}),
        ...(tAfterStaves.natDef > 0 ? { nature: tAfterStaves.natDef } : {}),
        ...(tAfterStaves.lawDef > 0 ? { law: tAfterStaves.lawDef } : {}),
    };

    if (Object.keys(rcDeficits).length > 0) {
        await runecraftRunePack(q, rcDeficits, { reopenBank: true });
    }

    // Fallback to Chaos Druids (no shop-hopping) only if Law threshold is still short (e.g. missing Law talisman)
    if (tAfterStaves.minLaw > 0 && totalOf(WARCHEST_ID.law) < tAfterStaves.minLaw) {
        await acquireLawRunes(q, {
            minLaw: tAfterStaves.minLaw,
            targetLaw: tAfterStaves.targetLaw,
            minNature: 0,
            useShops: false,
            reopenBank: true,
        });
    }

    const reopenTarget = opts.returnToOriginBank ? returnBank : findNearestBank(q);
    if (
        !st()?.bank?.isOpen ||
        (opts.returnToOriginBank &&
            Math.max(Math.abs((q.pos()?.worldX ?? 0) - reopenTarget.x), Math.abs((q.pos()?.worldZ ?? 0) - reopenTarget.z)) > 15)
    ) {
        await smartTravel(q, `back to ${reopenTarget.name} warchest`, { x: reopenTarget.x, z: reopenTarget.z, level: reopenTarget.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
    }
    await helpers.depositAllExceptIds(q, new Set([]));

    const stavesAfterCount = [WARCHEST_ID.staffAir, WARCHEST_ID.staffWater, WARCHEST_ID.staffFire, WARCHEST_ID.staffEarth]
        .filter(id => totalOf(id) > 0).length;
    const toppedUpRunes =
        stavesAfterCount > stavesBeforeCount
        || totalOf(WARCHEST_ID.law) > runeTotalsBefore.law
        || totalOf(WARCHEST_ID.air) > runeTotalsBefore.air
        || totalOf(WARCHEST_ID.water) > runeTotalsBefore.water
        || totalOf(WARCHEST_ID.fire) > runeTotalsBefore.fire
        || totalOf(WARCHEST_ID.earth) > runeTotalsBefore.earth
        || totalOf(WARCHEST_ID.nature) > runeTotalsBefore.nature
        || totalOf(WARCHEST_ID.cosmic) > runeTotalsBefore.cosmic;

    if (tAfterStaves.lawDef > 0 && totalOf(WARCHEST_ID.law) < tAfterStaves.minLaw) {
        console.log(
            `WARN ensureTransportWarchest: Runecraft/Druids short for Law runes (gained=${Math.max(0, totalOf(WARCHEST_ID.law) - lawBeforeTotal)}, total=${totalOf(WARCHEST_ID.law)}/${tAfterStaves.minLaw}); toppedUpRunes=${toppedUpRunes}`,
        );
    }
    if (tAfterStaves.natDef > 0 && totalOf(WARCHEST_ID.nature) < tAfterStaves.minNature) {
        console.log(
            `WARN ensureTransportWarchest: Runecraft short for Nature runes (gained=${Math.max(0, totalOf(WARCHEST_ID.nature) - natBeforeTotal)}, total=${totalOf(WARCHEST_ID.nature)}/${tAfterStaves.minNature}); toppedUpRunes=${toppedUpRunes}`,
        );
    }

    if (needJewelCraft) {
        await craftSpareTeleportJewellery(q, { reserveGoldBars });
    }

    if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
        await helpers.closeBankChecked(q);
    }
    return { toppedUpCoins, toppedUpRunes };
}

export type LawAcquisitionTier = 'magic_guild' | 'mage_bank_lundail' | 'entrana_law_rc' | 'chaos_druids';

export const WILDY_LUNDAIL_COIN_CAP = 4_000;

export const SHARP_SLASH_WEAPONS: readonly number[] = [
    KNIFE,
    1277, 1279, 1281, 1283, 1285, 1287, 1289, // Swords
    1291, 1293, 1295, 1297, 1299, 1301, 1303, 1305, // Longswords
    1321, 1323, 1325, 1327, 1329, 1331, 1333, 4587, // Scimitars
    1307, 1309, 1311, 1313, 1315, 1317, 1319, // 2h swords
    1205, 1203, 1207, 1209, 1211, 1213, 1215, 5698, // Daggers
    1351, 1349, 1353, 1355, 1357, 1359, 6739, // Axes
    1335, 1337, 1339, 1341, 1343, 1345, 1347, // Battleaxes (not unarmed)
];

export interface LawPlanContext {
    magicLv: number;
    rcLv: number;
    coins: number;
    hasKnife: boolean;
    hasSlashWeapon?: boolean;
    hasLawTalisman: boolean;
    skipMagicGuild?: boolean;
    allowMageBank?: boolean;
    useShops?: boolean;
}

/**
 * Orders Law rune acquisition Runecraft-first:
 * (1) Entrana Law Altar RC FIRST whenever `Law talisman (1458)` is owned (`ctx.hasLawTalisman`),
 *     regardless of `rcLv` (`runecraftRunePack` auto-levels `1->54` via Air/Fire/Body altars);
 * (2) Taverley Chaos Druids (placed first when `Law talisman` is not owned);
 * (3) Optional opt-in shop tiers (`useShops: true`): Yanille Magic Guild / Mage Bank Lundail.
 */
export function planLawRuneAcquisition(ctx: LawPlanContext): LawAcquisitionTier[] {
    const tiers: LawAcquisitionTier[] = [];
    if (ctx.hasLawTalisman) {
        tiers.push('entrana_law_rc');
    }
    tiers.push('chaos_druids');
    if (ctx.useShops === true) {
        if (ctx.magicLv >= 66 && !ctx.skipMagicGuild && ctx.coins >= 1000) {
            tiers.push('magic_guild');
        }
        const canSlashWeb = Boolean(ctx.hasKnife || ctx.hasSlashWeapon);
        if (ctx.allowMageBank !== false && canSlashWeb && ctx.coins >= 1000) {
            tiers.push('mage_bank_lundail');
        }
    }
    return tiers;
}

/**
 * Executes the ordered `planLawRuneAcquisition` tiers until total Law runes (inv + bank)
 * meets `minLaw` (and optional `minNature`), depositing all gained runes safely back into bank.
 */
export async function acquireLawRunes(
    q: any,
    opts: {
        minLaw?: number;
        targetLaw?: number;
        minNature?: number;
        skipMagicGuild?: boolean;
        allowMageBank?: boolean;
        useShops?: boolean;
        reopenBank?: boolean;
    } = {},
): Promise<{ acquired: number; totalLaw: number; source: LawAcquisitionTier | 'already_met' }> {
    const helpers = await import('../ironman-live-test/audit-helpers');
    const st = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const minLaw = opts.minLaw ?? 10;
    const minNature = opts.minNature ?? 0;
    const targetLaw = Math.max(minLaw, opts.targetLaw ?? 150);
    const startedBankOpen = !!st()?.bank?.isOpen;

    const nearestBank = () => findNearestBank(q);

    if (!startedBankOpen || (q?.lvl?.() ?? st()?.player?.level ?? 0) !== 0) {
        const b = nearestBank();
        await smartTravel(q, `to ${b.name} acquireLaw`, { x: b.x, z: b.z, level: b.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
    }

    const bankItems = (): any[] => st()?.bank?.items ?? [];
    const bankCount = (id: number) => itemCountInRows(bankItems(), id);
    const totalOf = (id: number) => q.cnt(id) + bankCount(id);
    const startLaw = totalOf(WARCHEST_ID.law);
    if (startLaw >= minLaw && totalOf(WARCHEST_ID.nature) >= minNature) {
        if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
            await helpers.closeBankChecked(q);
        }
        return { acquired: 0, totalLaw: startLaw, source: 'already_met' };
    }

    const ownedSharpWeapon = SHARP_SLASH_WEAPONS.find(id => totalOf(id) > 0 || (st()?.equipment ?? []).some((e: any) => e?.id === id));
    const tiers = planLawRuneAcquisition({
        magicLv: getSkillLevelLive(q, 'Magic'),
        rcLv: getSkillLevelLive(q, 'Runecraft'),
        coins: totalOf(WARCHEST_ID.coins),
        hasKnife: totalOf(KNIFE) > 0,
        hasSlashWeapon: ownedSharpWeapon !== undefined,
        hasLawTalisman: totalOf(1458) > 0,
        skipMagicGuild: opts.skipMagicGuild,
        allowMageBank: opts.allowMageBank,
        useShops: opts.useShops,
    });

    const unequipAllInBank = async () => {
        const eq = q?.s?.sdk?.getEquipment?.() ?? st()?.equipment ?? [];
        if (eq.length > 0 && typeof q?.s?.bot?.unequipItem === 'function') {
            await helpers.closeBankChecked(q);
            await batchProcess5PerTick(
                q,
                [...eq],
                (e: any) => q.s.bot.unequipItem(e).catch(() => {}),
            );
            await helpers.openBankChecked(q);
        }
        await helpers.depositAllExceptIds(q, new Set([]));
    };

    const slashWeb = (label: string, weaponId: number, wx: number, wz: number, tx: number, tz: number, arriveCheck: () => boolean) =>
        slashWebLive(q, label, weaponId, wx, wz, tx, tz, arriveCheck);

    let usedSource: LawAcquisitionTier = tiers[tiers.length - 1] ?? 'chaos_druids';

    for (const tier of tiers) {
        if (totalOf(WARCHEST_ID.law) >= minLaw && totalOf(WARCHEST_ID.nature) >= minNature) break;

        if (tier === 'magic_guild') {
            try {
                if (isShopItemDrained(/magic store owner/i, WARCHEST_ID.law)) continue;
                const lawNeed = Math.max(0, targetLaw - totalOf(WARCHEST_ID.law));
                const natNeed = minNature > 0 ? Math.max(0, minNature - totalOf(WARCHEST_ID.nature)) : 0;
                await helpers.depositAllExceptIds(q, new Set([]));
                await helpers.withdrawIds(q, [
                    { id: WARCHEST_ID.coins, amount: Math.min(bankCount(WARCHEST_ID.coins), Math.max(5_000, lawNeed * 300 + natNeed * 200)) },
                ]);
                await helpers.closeBankChecked(q);
                await smartTravel(q, 'to yanille magic guild law', { x: 2599, z: 3088, level: 0, tol: 2 });
                for (let i = 0; i < 6 && (q.pos()?.worldX ?? 9999) >= 2597; i++) {
                    const door = q.findLoc?.((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                    if (door) await q.opLoc?.(door, 1);
                    await q.waitUntil(() => (q.pos()?.worldX ?? 9999) < 2597 || q.dialogOpen?.(), 8);
                    if (q.dialogOpen?.()) await q.converse?.([], () => !q.dialogOpen(), 8);
                }
                await q.walk?.('to guild stairs up law', [{ x: 2591, z: 3089, tol: 1 }]);
                for (let i = 0; i < 6 && (q.lvl?.() ?? 0) === 0; i++) {
                    const stair = q.findLoc?.((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
                    if (stair) await q.opLoc?.(stair, 1);
                    await q.waitUntil(() => (q.lvl?.() ?? 0) === 1, 8);
                }
                await q.walk?.('to magic store owner law', [{ x: 2595, z: 3087, tol: 2 }]);
                await buyShopResilient(q, /magic store owner/i, [
                    ...(lawNeed > 0 ? [{ id: WARCHEST_ID.law, wantTotal: q.cnt(WARCHEST_ID.law) + lawNeed, stackable: true }] : []),
                    ...(natNeed > 0 ? [{ id: WARCHEST_ID.nature, wantTotal: q.cnt(WARCHEST_ID.nature) + natNeed, stackable: true }] : []),
                ]);
                await q.walk?.('to guild stairs down law', [{ x: 2592, z: 3092, tol: 2 }]);
                for (let i = 0; i < 6 && (q.lvl?.() ?? 0) > 0; i++) {
                    const stair = q.findLoc?.((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
                    if (stair) await q.opLoc?.(stair, q.opIndex?.(stair, /down/i) || 1);
                    await q.waitUntil(() => (q.lvl?.() ?? 0) === 0, 8);
                }
                for (let i = 0; i < 6 && (q.pos()?.worldX ?? 0) < 2597; i++) {
                    const door = q.findLoc?.((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                    if (door) await q.opLoc?.(door, 1);
                    await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2597, 8);
                }
                const b = nearestBank();
                await smartTravel(q, `to ${b.name} post mg law`, { x: b.x, z: b.z, level: 0, tol: 2 });
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set([]));
                if (totalOf(WARCHEST_ID.law) > startLaw) usedSource = 'magic_guild';
            } catch (err) {
                console.log(`WARN acquireLawRunes(magic_guild): ${(err as Error)?.message ?? String(err)}`);
            }
            continue;
        }

        if (tier === 'mage_bank_lundail') {
            const setPfMagic = (wantOn: boolean) => setPfMagicLive(q, wantOn);

            try {
                await unequipAllInBank();
                const slashWeaponId = SHARP_SLASH_WEAPONS.find(id => bankCount(id) > 0 || q.has?.(id)) ?? KNIFE;
                // Carry 0 gp across Wildy lever; withdraw full needed GP from Gundai safely inside Mage Bank cellar
                const withdrawList: Array<{ id: number; amount: number }> = [
                    { id: slashWeaponId, amount: 1 },
                ];
                let foodLeft = 3;
                for (const fid of [385, 373, 379, 361, 329, 333]) {
                    const take = Math.min(foodLeft, bankCount(fid));
                    if (take > 0) {
                        withdrawList.push({ id: fid, amount: take });
                        foodLeft -= take;
                    }
                    if (foodLeft <= 0) break;
                }
                await helpers.withdrawIds(q, withdrawList);
                await helpers.closeBankChecked(q);
                if (slashWeaponId !== KNIFE && q.has?.(slashWeaponId)) {
                    await helpers.equipById(q, slashWeaponId).catch(() => {});
                }

                await smartTravel(q, 'to ardy lever lundail', { x: 2561, z: 3311, level: 0, tol: 1 });
                for (let t = 0; t < 45 && (q.pos()?.worldZ ?? 0) <= 3800; t++) {
                    if (typeof q.guard === 'function') await q.guard('pull ardy lever lundail');
                    if (q.dialogOpen?.()) {
                        const d: any = q.s.sdk.getDialog?.();
                        if (!d?.isWaiting) {
                            const yes = (d?.options ?? []).find((o: any) => /yes please|yes i'm brave/i.test(o.text ?? ''));
                            await q.s.sdk.sendClickDialog?.(yes?.index ?? 0);
                        } else {
                            await q.s.sdk.sendClickDialog?.(0);
                        }
                    } else if (t % 3 === 0) {
                        const lev = q.locAt?.(2561, 3311) ?? q.findLoc?.((l: any) => l.id === 1814 && l.x === 2561 && l.z === 3311) ?? { id: 1814, x: 2561, z: 3311 };
                        await q.opLoc?.(lev, 1);
                    }
                    await waitTicks(q.s, 1);
                }
                if ((q.pos()?.worldZ ?? 0) <= 3800) throw new Error('Ardy lever did not enter Wilderness');
                await setPfMagic(true);

                await q.walk('to wildy web 1 lundail', [{ x: 3158, z: 3950, tol: 1 }]);
                await slashWeb('lundail web 1 in', slashWeaponId, 3158, 3951, 3158, 3952, () => (q.pos()?.worldZ ?? 0) >= 3952);
                await q.walk('to mage bank hut lundail', [
                    { x: 3129, z: 3957, tol: 2 },
                    { x: 3111, z: 3955, tol: 2 },
                    { x: 3096, z: 3957, tol: 1 },
                ]);
                await slashWeb('lundail web 2 in', slashWeaponId, 3095, 3957, 3094, 3957, () => (q.pos()?.worldX ?? 9999) <= 3094);
                await slashWeb('lundail web 3 in', slashWeaponId, 3093, 3957, 3092, 3957, () => (q.pos()?.worldX ?? 9999) <= 3092);

                for (let t = 0; t < 16 && (q.pos()?.worldZ ?? 0) <= 4600; t++) {
                    const lad = q.locAt?.(3091, 3957) ?? q.findLoc?.((l: any) => l.id === 2871 && l.distance <= 8) ?? { id: 2871, x: 3091, z: 3957 };
                    await q.opLoc?.(lad, q.opIndex?.(lad, /climb-down/i) || 1);
                    await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 4600, 6);
                }
                if ((q.pos()?.worldZ ?? 0) <= 4600) throw new Error('Failed climbing down Mage Bank ladder');
                await setPfMagic(false);

                // Talk to Gundai FIRST inside safe Mage Bank cave to withdraw needed GP + track pre-Lundail Law stock
                await q.walk('to gundai withdraw lundail', [{ x: 2536, z: 4714, tol: 2 }]);
                await q.talk('gundai bank withdraw lundail', /^gundai$/i, [/access my bank account/i], () => !!st()?.bank?.isOpen, { x: 2536, z: 4714 }, 25);
                const lawWant = Math.min(250, Math.max(0, targetLaw - totalOf(WARCHEST_ID.law)));
                const natWant = Math.min(150, Math.max(0, Math.max(150, minNature) - totalOf(WARCHEST_ID.nature)));
                const cosWant = Math.min(20, Math.max(0, 20 - totalOf(WARCHEST_ID.cosmic)));
                const preGundaiBankLaw = bankCount(WARCHEST_ID.law);
                const bankCoins = bankCount(WARCHEST_ID.coins);
                const gpNeeded = Math.min(bankCoins, Math.max(4_000, lawWant * 450 + natWant * 400 + cosWant * 150 + 15_000));
                if (gpNeeded > 0) {
                    await helpers.withdrawIds(q, [{ id: WARCHEST_ID.coins, amount: gpNeeded }]);
                }
                await helpers.closeBankChecked(q);

                await q.walk('to lundail shop', [{ x: 2536, z: 4719, tol: 2 }]);
                const beforeLundailInvLaw = q.cnt(WARCHEST_ID.law);
                await buyShopResilient(q, /^lundail$/i, [
                    ...(lawWant > 0 ? [{ id: WARCHEST_ID.law, wantTotal: q.cnt(WARCHEST_ID.law) + lawWant, stackable: true }] : []),
                    ...(natWant > 0 ? [{ id: WARCHEST_ID.nature, wantTotal: q.cnt(WARCHEST_ID.nature) + natWant, stackable: true }] : []),
                    ...(cosWant > 0 ? [{ id: WARCHEST_ID.cosmic, wantTotal: q.cnt(WARCHEST_ID.cosmic) + cosWant, stackable: true }] : []),
                    ...(totalOf(WARCHEST_ID.air) < 500 && q.cnt(WARCHEST_ID.coins) >= 3_000 ? [{ id: WARCHEST_ID.air, wantTotal: q.cnt(WARCHEST_ID.air) + 200, stackable: true }] : []),
                    ...(totalOf(WARCHEST_ID.fire) < 200 && q.cnt(WARCHEST_ID.coins) >= 3_000 ? [{ id: WARCHEST_ID.fire, wantTotal: q.cnt(WARCHEST_ID.fire) + 200, stackable: true }] : []),
                    ...(totalOf(WARCHEST_ID.water) < 200 && q.cnt(WARCHEST_ID.coins) >= 3_000 ? [{ id: WARCHEST_ID.water, wantTotal: q.cnt(WARCHEST_ID.water) + 200, stackable: true }] : []),
                    ...(totalOf(WARCHEST_ID.earth) < 200 && q.cnt(WARCHEST_ID.coins) >= 3_000 ? [{ id: WARCHEST_ID.earth, wantTotal: q.cnt(WARCHEST_ID.earth) + 200, stackable: true }] : []),
                ]);
                await q.walk('to gundai deposit lundail', [{ x: 2536, z: 4714, tol: 2 }]);
                const gundaiShopOpen = await q.talk('gundai bank lundail', /^gundai$/i, [/access my bank account/i], () => !!st()?.bank?.isOpen, { x: 2536, z: 4714 }, 25);
                if (gundaiShopOpen || st()?.bank?.isOpen) {
                    await helpers.depositAllExceptIds(q, new Set([slashWeaponId, ...PLAIN_FOOD_IDS]));
                    await helpers.closeBankChecked(q);
                }
                if (q.cnt(WARCHEST_ID.law) + bankCount(WARCHEST_ID.law) > beforeLundailInvLaw + preGundaiBankLaw) {
                    usedSource = 'mage_bank_lundail';
                }

                await exitMageBankIfInside(q, slashWeaponId);
                const postLundailBank = findNearestBank(q);
                await smartTravel(q, `to ${postLundailBank.name} post lundail`, {
                    x: postLundailBank.x,
                    z: postLundailBank.z,
                    level: postLundailBank.level ?? 0,
                    tol: 2,
                });
                await unequipAllInBank();
                if (totalOf(WARCHEST_ID.law) > startLaw) usedSource = 'mage_bank_lundail';
            } catch (err) {
                console.log(`WARN acquireLawRunes(mage_bank_lundail): ${(err as Error)?.message ?? String(err)}`);
                await setPfMagic(false).catch(() => {});
                if ((q.pos()?.worldZ ?? 0) >= 3500) {
                    await safeEscapeCombat(q.s, { food: PLAIN_FOOD_IDS }).catch(() => {});
                }
                const b = nearestBank();
                await smartTravel(q, 'to bank post lundail err', { x: b.x, z: b.z, level: 0, tol: 2 }).catch(() => {});
                await helpers.openBankChecked(q).catch(() => {});
                await helpers.depositAllExceptIds(q, new Set([])).catch(() => {});
            }
            continue;
        }

        if (tier === 'entrana_law_rc') {
            try {
                const lawWant = Math.max(0, targetLaw - totalOf(WARCHEST_ID.law));
                const natWant = minNature > 0 ? Math.max(0, minNature - totalOf(WARCHEST_ID.nature)) : 0;
                await runecraftRunePack(
                    q,
                    {
                        ...(lawWant > 0 ? { law: lawWant } : {}),
                        ...(natWant > 0 ? { nature: natWant } : {}),
                    },
                    { reopenBank: true },
                );
                if (totalOf(WARCHEST_ID.law) > startLaw) {
                    usedSource = 'entrana_law_rc';
                }
            } catch (err) {
                console.log(`WARN acquireLawRunes(entrana_law_rc): ${(err as Error)?.message ?? String(err)}`);
                const b = nearestBank();
                await smartTravel(q, 'to bank post lawrc err', { x: b.x, z: b.z, level: 0, tol: 2 }).catch(() => {});
                await helpers.openBankChecked(q).catch(() => {});
                await helpers.depositAllExceptIds(q, new Set([])).catch(() => {});
            }
            continue;
        }

        if (tier === 'chaos_druids') {
            await helpers.depositAllExceptIds(q, new Set([]));
            const gearPick = [
                [3751, 1163, 1147, 1155].find(id => bankCount(id) > 0),
                [1127, 1125].find(id => bankCount(id) > 0),
                [1079, 1077].find(id => bankCount(id) > 0),
                bankCount(1540) > 0 ? 1540 : undefined,
                [1712, 1710, 1708, 1706, 1704, 1731, 1725, 1478].find(id => bankCount(id) > 0),
                [4587, 1305, 1434, 1333].find(id => bankCount(id) > 0),
            ].filter((x): x is number => typeof x === 'number');
            const foodTake: Array<{ id: number; amount: number }> = [];
            let foodLeft = 2;
            for (const fid of [385, 373, 379, 361, 329, 333]) {
                const take = Math.min(foodLeft, bankCount(fid));
                if (take > 0) {
                    foodTake.push({ id: fid, amount: take });
                    foodLeft -= take;
                }
                if (foodLeft <= 0) break;
            }
            await helpers.withdrawIds(q, [
                ...gearPick.map(id => ({ id, amount: 1 })),
                ...(bankCount(WARCHEST_ID.coins) > 0 ? [{ id: WARCHEST_ID.coins, amount: Math.min(TRAVEL_COIN_FLOAT, bankCount(WARCHEST_ID.coins)) }] : []),
                ...foodTake,
            ]);
            const bankedLaws = bankCount(WARCHEST_ID.law);
            await helpers.closeBankChecked(q);
            for (const gid of gearPick) {
                if (q.has?.(gid)) await helpers.equipById(q, gid).catch(() => {});
            }
            await smartTravel(q, 'to taverley ladder law druids', { x: 2885, z: 3398, level: 0, tol: 2 }, { maxTicks: 1200 });
            for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
                const lad = q.findLoc?.((l: any) => l.id === 1759 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 3397) <= 2));
                if (lad) await q.opLoc?.(lad, 1);
                await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
            }
            if ((q.pos()?.worldZ ?? 0) <= 9000) {
                console.log('WARN acquireLawRunes(chaos_druids): failed entering Taverley Dungeon');
                continue;
            }
            await q.walk('to taverley chaos druids law', [
                { x: 2886, z: 9817, tol: 2 },
                { x: 2889, z: 9831, tol: 2 },
                { x: 2910, z: 9830, tol: 2 },
                { x: 2933, z: 9849, tol: 2 },
            ]);
            const druidGuard = createOwnKillLootGuard();
            await fastKillAndLoot(q, {
                label: 'acquire-law-chaos-druids',
                guard: druidGuard,
                npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.x >= 2925 && n.z >= 9840 && !isNpcTargetingOtherPlayer(st(), n, resolveSelfSlot(st(), q.s?.client)),
                lootIds: [WARCHEST_ID.law],
                stackableIds: new Set([WARCHEST_ID.law]),
                done: () => q.cnt(WARCHEST_ID.law) + bankedLaws >= minLaw,
                recenter: { x: 2933, z: 9849, radius: 5 },
                maxLootDist: 10,
                maxTicks: 2400,
            });
            if ((q.pos()?.worldZ ?? 0) > 9000) {
                await q.walk('to taverley ladder exit law druids', [
                    { x: 2910, z: 9830, tol: 2 },
                    { x: 2889, z: 9831, tol: 2 },
                    { x: 2884, z: 9798, tol: 1 },
                ]);
                for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) > 9000; i++) {
                    const lad = q.findLoc?.((l: any) => l.id === 1755 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 9797) <= 2));
                    if (lad) await q.opLoc?.(lad, 1);
                    await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 9000, 8);
                }
            }
            const exitBank = nearestBank();
            await smartTravel(q, `to ${exitBank.name} post druids law`, { x: exitBank.x, z: exitBank.z, level: 0, tol: 2 });
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([]));
            usedSource = 'chaos_druids';
        }
    }

    const totalLaw = totalOf(WARCHEST_ID.law);
    if (opts.reopenBank === false || (!startedBankOpen && opts.reopenBank !== true)) {
        await helpers.closeBankChecked(q);
    }
    return { acquired: Math.max(0, totalLaw - startLaw), totalLaw, source: usedSource };
}

const WEAPON_SPECIAL_BARS: Record<number, { bar: string; cost: number }> = {
    1215: { bar: 'combat_stabsword:specbar', cost: 250 }, // Dragon dagger
    1231: { bar: 'combat_stabsword:specbar', cost: 250 }, // Dragon dagger(p)
    5680: { bar: 'combat_stabsword:specbar', cost: 250 }, // Dragon dagger(p+)
    5698: { bar: 'combat_stabsword:specbar', cost: 250 }, // Dragon dagger(s)
    1305: { bar: 'combat_hacksword:specbar', cost: 250 }, // Dragon longsword
    1434: { bar: 'combat_spiked:specbar', cost: 250 }, // Dragon mace
    861: { bar: 'combat_bow:specbar', cost: 550 }, // Magic shortbow
};

/**
 * Enables the equipped weapon's special attack when energy meets threshold and
 * spec is not already armed (`varp 300` energy, `varp 301` enabled bit).
 */
export async function maybeTriggerWeaponSpecial(
    q: any,
    opts: { minEnergy?: number; allowedWeaponIds?: readonly number[] } = {},
): Promise<boolean> {
    const eq: any[] = q.st?.()?.equipment ?? [];
    const weapon = eq.find((e: any) => e && (e.slot === 3 || WEAPON_SPECIAL_BARS[e.id] !== undefined));
    if (!weapon) return false;
    if (opts.allowedWeaponIds && !opts.allowedWeaponIds.includes(weapon.id)) return false;
    const spec = WEAPON_SPECIAL_BARS[weapon.id];
    if (!spec) return false;
    const varServ = q.s?.client?.varServ;
    const energy = Number(varServ?.[300] ?? 0);
    const enabled = Number(varServ?.[301] ?? 0);
    const threshold = Math.max(spec.cost, opts.minEnergy ?? 0);
    if (enabled !== 0 || energy < threshold) return false;
    await q.s.direct({ type: 'clickComponent', componentId: componentId(spec.bar), reason: `SDK special ${weapon.id}` }).catch(() => {});
    return true;
}

export const FOOD_HEAL_TIERS: readonly { id: number; heal: number; name: string }[] = [
    { id: 385, heal: 20, name: 'Shark' },
    { id: 3144, heal: 18, name: 'Cooked karambwan' },
    { id: 1897, heal: 15, name: 'Chocolate cake' },
    { id: 373, heal: 14, name: 'Swordfish' },
    { id: 365, heal: 13, name: 'Bass' },
    { id: 379, heal: 12, name: 'Lobster' },
    { id: 1891, heal: 12, name: 'Cake' },
    { id: 361, heal: 10, name: 'Tuna' },
    { id: 329, heal: 9, name: 'Salmon' },
    { id: 1893, heal: 8, name: '2/3 cake' },
    { id: 333, heal: 7, name: 'Trout' },
    { id: 2309, heal: 5, name: 'Bread' },
    { id: 1901, heal: 5, name: 'Chocolate slice' },
    { id: 1895, heal: 4, name: 'Slice of cake' },
];

export function countBankFoodItems(
    bankItems: readonly any[],
    invItems: readonly any[] = [],
): { totalItems: number; totalHeal: number; byId: Record<number, number> } {
    const byId: Record<number, number> = {};
    let totalItems = 0;
    let totalHeal = 0;
    for (const tier of FOOD_HEAL_TIERS) {
        const cnt = itemCountInRows(bankItems, tier.id) + itemCountInRows(invItems, tier.id);
        if (cnt > 0) {
            byId[tier.id] = cnt;
            totalItems += cnt;
            totalHeal += cnt * tier.heal;
        }
    }
    return { totalItems, totalHeal, byId };
}

export async function withdrawMixedBankFood(
    q: any,
    helpers: any,
    targetCount: number,
): Promise<number> {
    const st = q?.st?.() ?? q?.s?.sdk?.getState?.();
    const bankItems: any[] = st?.bank?.items ?? [];
    const reqs: Array<{ id: number; amount: number }> = [];
    let left = Math.max(0, targetCount);
    for (const tier of FOOD_HEAL_TIERS) {
        if (left <= 0) break;
        const avail = itemCountInRows(bankItems, tier.id);
        if (avail <= 0) continue;
        const amt = Math.min(avail, left);
        reqs.push({ id: tier.id, amount: amt });
        left -= amt;
    }
    if (reqs.length === 0) return 0;
    await helpers.withdrawIds(q, reqs);
    return reqs.reduce((s, r) => s + r.amount, 0);
}

const VERIFIED_FOOD_SHOPS: readonly {
    key: string;
    label: string;
    npc: RegExp;
    coord: { x: number; z: number };
    targets: ReadonlyArray<{ id: number; wantCount: number; nameOrRe: RegExp }>;
}[] = [
    {
        key: 'ardy_baker',
        label: 'ardy baker food',
        npc: /^baker$/i,
        coord: { x: 2654, z: 3311 },
        targets: [
            { id: 1891, wantCount: 3, nameOrRe: /^cake$/i },
            { id: 1901, wantCount: 8, nameOrRe: /chocolate slice/i },
            { id: 2309, wantCount: 8, nameOrRe: /^bread$/i },
        ],
    },
    {
        key: 'port_sarim_wydin',
        label: 'port sarim wydin food',
        npc: /^wydin$/i,
        coord: { x: 3014, z: 3204 },
        targets: [
            { id: 1985, wantCount: 3, nameOrRe: /^cheese$/i },
            { id: 1963, wantCount: 3, nameOrRe: /^banana$/i },
            { id: 1973, wantCount: 1, nameOrRe: /chocolate bar/i },
        ],
    },
];

/**
 * Aggregates all cooked food tiers across bank + inventory and only performs at most
 * ONE bounded verified ground-floor shop attempt per caller `triedShops` set, preventing
 * infinite shop-teleport loops when a store is out of stock.
 */
export async function ensureFoodStock(
    q: any,
    helpers: any,
    opts: { minCount?: number; minHeal?: number; triedShops?: Set<string> } = {},
): Promise<{ ok: boolean; bought: number; totalItems: number; totalHeal: number }> {
    const stNow = () => q?.st?.() ?? q?.s?.sdk?.getState?.();
    const cur = countBankFoodItems(stNow()?.bank?.items ?? [], q?.inv?.() ?? stNow()?.inventory ?? []);
    const minCount = opts.minCount ?? 6;
    const minHeal = opts.minHeal ?? 70;
    if (cur.totalItems >= minCount || cur.totalHeal >= minHeal) {
        return { ok: true, bought: 0, totalItems: cur.totalItems, totalHeal: cur.totalHeal };
    }

    const tried = opts.triedShops ?? new Set<string>();
    const px = q?.pos?.()?.worldX ?? stNow()?.player?.worldX ?? 3000;
    const pz = q?.pos?.()?.worldZ ?? stNow()?.player?.worldZ ?? 3200;
    const candidate = [...VERIFIED_FOOD_SHOPS]
        .filter(s => !tried.has(s.key))
        .sort((a, b) => Math.max(Math.abs(px - a.coord.x), Math.abs(pz - a.coord.z)) - Math.max(Math.abs(px - b.coord.x), Math.abs(pz - b.coord.z)))[0];
    if (!candidate) {
        return { ok: false, bought: 0, totalItems: cur.totalItems, totalHeal: cur.totalHeal };
    }

    tried.add(candidate.key);
    if (stNow()?.bank?.isOpen) {
        const coins = itemCountInRows(stNow()?.bank?.items ?? [], 995);
        if (coins > 0) await helpers.withdrawIds(q, [{ id: 995, amount: Math.min(coins, 2000) }]);
        await helpers.closeBankChecked(q);
    }
    if (q.cnt(995) < 50) {
        return { ok: false, bought: 0, totalItems: cur.totalItems, totalHeal: cur.totalHeal };
    }
    await smartTravel(q, candidate.label, { x: candidate.coord.x, z: candidate.coord.z, level: 0, tol: 3 });
    const res = await buyShopResilient(
        q,
        candidate.npc,
        candidate.targets.map(t => ({
            id: t.id,
            nameOrRe: t.nameOrRe,
            wantTotal: q.cnt(t.id) + t.wantCount,
            stackable: false,
        })),
    );
    const bought = Object.values(res).reduce((sum, n) => sum + (Number(n) || 0), 0);
    const after = countBankFoodItems(stNow()?.bank?.items ?? [], q?.inv?.() ?? stNow()?.inventory ?? []);
    return {
        ok: bought > 0 || after.totalItems >= minCount || after.totalHeal >= minHeal,
        bought,
        totalItems: after.totalItems,
        totalHeal: after.totalHeal,
    };
}

/** Switches combat style to Rapid (`style = 1`) for bows when not already set. */
export async function ensureRangedRapidStyle(q: any): Promise<boolean> {
    const st = q?.st?.() ?? q?.s?.sdk?.getState?.();
    if (st?.combatStyle === 1) return true;
    await q?.s?.direct?.({ type: 'setCombatStyle', style: 1, reason: 'SDK rapid ranged' }).catch(() => {});
    if (typeof q?.waitUntil === 'function') {
        await q.waitUntil(() => (q?.st?.()?.combatStyle ?? q?.s?.sdk?.getState?.()?.combatStyle) === 1, 3);
    }
    return (q?.st?.()?.combatStyle ?? q?.s?.sdk?.getState?.()?.combatStyle) === 1;
}
