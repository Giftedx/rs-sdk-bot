// Live and stage-module session safety helpers: combat escape, confirmed logout settlement, HP floor toggling,
// and process shutdown hooks.

import { existsSync, readFileSync } from 'node:fs';
import { mealIds } from '../../packages/core/src/meals';
import { resolveQuestFood } from '../../packages/core/src/sustain';
import { join, resolve } from 'node:path';
import { isRelogEnded, settle, withinStopLimit, type OpenBotOptions } from '../../packages/core/src/bot';
import { confirmedLogout, leaveCombat } from '../../packages/core/src/combat-end';
import { awaitStopHold, stopStays, stopWaits } from '../../packages/core/src/stop-hold';
import { hpFloorOf, startHpFloor, type HpFloor, type HpFloorConfig, type HpFloorSession } from '../../packages/core/src/hp-floor';
import type { Session } from '../../packages/core/src/inprocess';
import { otherTargetedNpcIndices } from '../../packages/core/src/loot';
import { componentId } from '../../packages/core/src/logout';
import { isDiskFull, noteWrite } from '../../packages/core/src/log-rotate';
import { hasSessionPrayerGuard, protectByStyle } from '../../packages/core/src/prayer-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { stopBorrower } from '../../packages/core/src/worker-execution';
import { leaveSkeletons } from '../../packages/workers/src/agility/course-exit';
import { npcAttackStyles, type AttackStyle } from '../../packages/knowledge/src/npc-attack-styles';
import { countWhere } from '../../packages/core/src/inventory-count';
import { abortFlagPath } from './live-flags';

export type OpenQuestFn = typeof import('../../scripts/generated/quest-lib')['openQuest'];
export type OpenQuestOpts = Parameters<OpenQuestFn>[0];
export type QuestCtx = Awaited<ReturnType<OpenQuestFn>>;

export interface RunnerContext {
    account: string;
    alt?: string;
    portBase: number;
    enginePort: number;
    gatewayPort: number;
    instance: string;
    discrepanciesFile: string;
    root: string;
    stack: unknown;
    startStack: (...args: never[]) => Promise<unknown>;
    stopStack: (...args: never[]) => Promise<void>;
    openBot: (name?: string, opts?: OpenBotOptions) => Promise<Session>;
    openQuest: (opts?: OpenQuestOpts) => Promise<QuestCtx>;
    settle: (sessions?: Session[], ok?: boolean, detail?: string) => Promise<boolean>;
    setHpFloor: (enabled: boolean, session?: Session) => void;
    helpers: unknown;
    presetUtil: unknown;
}


const DUELING_IDS: readonly number[] = [2566, 2564, 2562, 2560, 2558, 2556, 2554, 2552];
const GAMES_IDS: readonly number[] = [3867, 3865, 3863, 3861, 3859, 3857, 3855, 3853];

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
    return countWhere((st?.inventory ?? []), (i: any) => i?.id === id);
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
        const okWithStaff = spec.runes.every(([r, amt]) =>
            staffCoversRune(item.id, r) || itemCountInState(st, RUNE_ID[r]) >= amt,
        );
        if (okWithStaff) return { canCast: true, staffToEquip: item };
    }
    return { canCast: false };
}

function isNpcTargetingMe(st: any, npc: any, selfSlot?: number): boolean {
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
    if (typeof npc.index === 'number') {
        return !otherTargetedNpcIndices(st).has(npc.index) && npc.combatTargetType === 'player';
    }
    return false;
}

// A banker or a shopkeeper who served the player also faces the player. Only an NPC with an Attack option is an attacker.
const hasAttackOption = (npc: any): boolean => (npc?.optionsWithIndex ?? []).some((op: any) => /^attack$/i.test(op?.text ?? ''));

function targetedByAttacker(s: Session): boolean {
    const st = s.sdk.getState();
    const slot = (s as any).client?.selfSlot;
    return !!st?.player && !st.player.isDead && (st.nearbyNpcs ?? []).some(n =>
        n.hp !== 0 && n.distance <= 12 && isNpcTargetingMe(st, n, slot) && hasAttackOption(n));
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

/** Casts the first town teleport that the account has the level and the runes for. True when nothing is left to escape from. */
export async function castAway(s: Session): Promise<boolean> {
    for (const tele of EMERGENCY_TELES) {
        const curSt = s.sdk.getState();
        const pos0 = curSt?.player;
        if (!curSt || !pos0 || pos0.isDead) return true;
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
                    stNow => wornItemIds(stNow).has(plan.staffToEquip.id),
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
            if (jumped) return true;
        } catch {
            // Try next castable teleport
        }
    }
    return false;
}

/**
 * Escapes active combat safely before session teardown or failure logout. An account that was hit and has no attacker near
 * any more stays where it is: the logout presses until the 16 ticks after the hit are over (logout.rs2), and a new attacker
 * interrupts it (confirmedLogout). A teleport there would send the next row off from another town.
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
    const recentHit = typeof lastDmg === 'number' && lastDmg >= 0 && now - lastDmg <= 18;
    const selfSlot = (s as any).client?.selfSlot;
    const inWildy = typeof p.worldX === 'number' && typeof p.worldZ === 'number' && p.worldX >= 2944 && p.worldX < 3392
        && ((p.worldZ >= 3520 && p.worldZ < 6400) || (p.worldZ >= 9920 && p.worldZ < 12800));
    const near = (st.nearbyNpcs ?? []).filter((n: any) => n && n.hp !== 0 && (n.distance ?? 99) <= 12 && hasAttackOption(n));
    const attacker = near.find((n: any) => isNpcTargetingMe(st, n, selfSlot) || (p.combat?.targetType === 'npc' && p.combat.targetIndex === n.index)
        || (inWildy && (n.distance ?? 99) <= 8));
    const fought = !!p.combat?.inCombat || recentHit;
    // Poison and a trap take Hitpoints too, and no teleport helps against them. So low Hitpoints count as a danger only
    // with an NPC near that fights, and not after a poison hit.
    const lowFight = p.hp * 2 < p.maxHp && near.some((n: any) => n.inCombat) && !hpFloorOf(s)?.poisonHit();
    const why = attacker ? 'attacker near'
        : !fought ? null
        : inWildy || p.combat?.targetType === 'player' ? 'fight with players near'
        : lowFight ? 'hit with low Hitpoints'
        : null;
    if (!why) return;
    console.log('ESCAPE_COMBAT ' + JSON.stringify({
        account: s.name, why, npc: attacker ? { id: attacker.id, name: attacker.name, distance: attacker.distance } : null,
        at: [p.worldX, p.worldZ, p.level], sinceHit: recentHit ? now - lastDmg : null,
    }));

    await s.direct({ type: 'closeModal', reason: 'SDK safeEscapeCombat clear ui' }).catch(() => {});

    try {
        const pts = st.prayers?.prayerPoints ?? 0;
        if (pts > 0) {
            const desiredPrayer = chooseEmergencyProtectionPrayer(st, selfSlot);
            if (desiredPrayer !== null && !hasSessionPrayerGuard(s.sdk)) {
                await s.direct({ type: 'togglePrayer', prayerIndex: desiredPrayer, reason: 'SDK safeEscapeCombat protect' }).catch(() => {});
            }
        }
    } catch {
        // Ignore prayer toggle errors during emergency escape
    }

    const stWild = s.sdk.getState();
    const wp = stWild?.player;
    const inDeepWildy = isInDeepWildy(wp);
    // On the Wilderness course the obstacles stop each monster, so there the logout only waits for the last hit. A player
    // follows, and that fight goes on below.
    const outOfReach = inDeepWildy && await leaveSkeletons(s).catch(() => false);
    if (outOfReach && attacker && p.combat?.targetType !== 'player') return;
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

    if (!inDeepWildy) {
        if (await castAway(s)) return;
    }

    const stRing = s.sdk.getState();
    const posRing0 = stRing?.player;
    const escapeJewel = (stRing?.inventory ?? []).find((i: any) =>
        DUELING_IDS.includes(i?.id) || GAMES_IDS.includes(i?.id));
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
        const foodPool = (opts.food ?? resolveQuestFood(mealIds())).filter(id => !(opts.reserved && (opts.reserved[id] ?? 0) > 0));
        return await leaveFn(s, {
            food: foodPool.length > 0 ? foodPool : resolveQuestFood(mealIds()),
            eatAt,
            moves: 3,
            targeted: () => targetedByAttacker(s),
            walkTicks: 120,
            quietTicks: 30,
        });
    };
    let leaveRes: Awaited<ReturnType<typeof leaveCombat>> | undefined;
    let leaveFailed = false;
    try {
        leaveRes = await runLeave();
    } catch (error) {
        console.warn('COMBAT_END retreat failed', error instanceof Error ? error.name : 'unknown');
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

const settlingSessions = new WeakMap<Session, Promise<boolean>>();

/**
 * Escapes combat on all active sessions first, then settles using multi-window `confirmedLogout`. A planned stop waits
 * first for a script that holds it for a fight (packages/core/src/stop-hold.ts). `detail` is its reason: only a named
 * one waits, and a call with another one ends the wait of an earlier call.
 * Idempotent across repeated and concurrent calls for the same session.
 */
export async function safeSettleSessions(
    sessions: Session[],
    ok: boolean,
    detail: string | ((ok: boolean) => string),
    opts: SafeEscapeOptions & SafeSettleDeps = {},
): Promise<boolean> {
    const unique = [...new Set(sessions)].filter(s => s && !isRelogEnded(s));
    // A logout with `ok` comes between two steps. Any other one comes while a step plays: the step ends before the escape,
    // and only a step that holds the stop for its fight ends the fight first.
    const reason = typeof detail === 'string' ? detail : 'the owner logs the session out';
    const held = new Set<Session>();
    if (!ok) for (const s of unique) {
        if (stopWaits(s, reason)) held.add(s);
        else stopBorrower(s, new Error(reason));
    }
    // A stage boundary must see the same result as the abort or stop that owns the logout.
    const pending = new Set(unique.map(s => settlingSessions.get(s)).filter((p): p is Promise<boolean> => !!p));
    const active = unique.filter(s => !settlingSessions.has(s));
    if (!active.length) return (await Promise.all(pending)).every(Boolean);
    const escape = opts.escape ?? safeEscapeCombat;
    const confirmLogout = opts.confirmLogout ?? confirmedLogout;
    const settleFn = opts.settleFn ?? settle;

    const attemptEscape = (s: Session) => escape(s, opts).catch(error => {
        console.warn('COMBAT_END escape failed', error instanceof Error ? error.name : 'unknown');
    });
    // The escape and the hold come before the settle, so they need the limit of a stop as well.
    const runPromise = withinStopLimit(active, reason, (async () => {
        await Promise.all(active.map(async s => {
            if (held.has(s)) {
                await awaitStopHold(s, reason).catch(() => undefined);
                stopBorrower(s, new Error(reason));
            }
            if (!stopStays(s.sdk)) await attemptEscape(s);
        }));
        return settleFn(active, ok, detail, {
            logout: async (sess: Session) => {
                const outRes = await confirmLogout(sess, {
                    tries: 4, windowMs: 15_000, quietTicks: 20,
                    onAttack: { targeted: () => targetedByAttacker(sess), escape: () => attemptEscape(sess) },
                });
                return outRes.out;
            },
        });
    })(), late => { console.log(`RESULT fail ${late}`); return false; });
    for (const s of active) settlingSessions.set(s, runPromise);
    return (await Promise.all([...pending, runPromise])).every(Boolean);
}

let processHooksInstalled = false;
let shutdownInFlight: Promise<void> | null = null;

/**
 * Installs signal and unhandled-error hooks once per process so abnormal exits still escape combat and confirm logout.
 * `watchAbortFor` names the account whose anomaly abort flag (live-flags.ts) ends the process.
 * An error that nothing caught ends the process, with one exception: a write that a full disk refused is a lost line of
 * a log, a status or a trace (log-rotate.ts), and the run goes on.
 */
export function installSafeProcessHooks(getSessions: () => Session[], opts: { watchAbortFor?: string } = {}): void {
    if (processHooksInstalled) return;
    processHooksInstalled = true;

    const cleanupAndExit = (label: string, err?: unknown) => {
        if (err !== undefined) console.error(`[session-safety] ${label}:`, err);
        else console.error(`[session-safety] Caught ${label}; escaping combat & logging out cleanly`);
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
                    console.error('[session-safety] Shutdown cleanup error:', e);
                } finally {
                    process.exit(1);
                }
            })();
        }
    };

    process.on('SIGINT', () => cleanupAndExit('SIGINT'));
    process.on('SIGTERM', () => cleanupAndExit('SIGTERM'));
    for (const label of ['uncaughtException', 'unhandledRejection'] as const) process.on(label, (err: unknown) => {
        if (isDiskFull(err)) noteWrite((err as NodeJS.ErrnoException).path ?? 'an open stream', err);
        else cleanupAndExit(label, err);
    });
    if (opts.watchAbortFor) {
        const flag = abortFlagPath(opts.watchAbortFor);
        const timer = setInterval(() => {
            if (!existsSync(flag)) return;
            clearInterval(timer);
            let reason = 'graceful abort flag present';
            try { reason = readFileSync(flag, 'utf8').trim() || reason; } catch { /* flag text optional */ }
            cleanupAndExit(`LIVE_ANOMALY_ABORT: ${reason}`);
        }, 2_000);
        timer.unref();
    }
}

const stoppedBuiltInFloors = new WeakSet<object>();
const reattachedHpFloors = new WeakMap<object, HpFloor>();

/**
 * Stops or restores HP-floor protection across `sessions` without mutating `packages/core/src/hp-floor.ts`.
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
