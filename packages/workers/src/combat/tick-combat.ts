import { PRAYER_LEVELS, type GroundItem, type NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import {
    BANK_BATCH_MAX,
    depositBatchFast,
    ensureBankOpen,
    withdrawBatchFast,
    type FastBankSession,
} from '../../../core/src/bank-trip';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import { isGameText } from '../../../core/src/game-messages';
import { rechargePrayerNearest, type RechargePrayerOptions } from '../../../core/src/altar';
import { getWorld, randomEventsOf } from '../../../core/src/bot';
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult, sharedLootTables, unitValue, pileValue, type LootTables } from '../../../core/src/loot';
import { potionCareRecipe } from '../../../core/src/native-potion';
import { guardAttackSentAt, hasSessionPrayerGuard, holdSessionPrayer } from '../../../core/src/prayer-guard';
import {
    BONE_BURY_INPUT_DELAY,
    COOKED_KARAMBWAN_ID,
    KARAMBWAN_INPUT_DELAY,
    POTION_INPUT_DELAY,
    clearPendingPostDelayAction,
    comboEat,
    getDelayedUntilInputTick,
    isInputDelayed,
    postDelayActionInTick,
    postDelayActionPending,
    recordOpHeldInputDelay,
    schedulePostDelayAction,
    selectQuestFood,
    type ComboFoodPolicy,
} from '../../../core/src/sustain';
import { waitUntil, type TickSource } from '../../../core/src/ticks';
import { unwrapGuarded } from '../../../core/src/worker-execution';
import { isPrayerWrappedAttack, type CombatSession } from './types';
import { carriedItemId, countById, countWhere } from '../../../core/src/inventory-count';
import { inferWeaponSpeedTicks } from '../../../core/src/weapon-speed';

export { inferWeaponSpeedTicks };

export {
    BONE_BURY_INPUT_DELAY,
    COOKED_KARAMBWAN_ID,
    KARAMBWAN_INPUT_DELAY,
    POTION_INPUT_DELAY,
    clearPendingPostDelayAction,
    getDelayedUntilInputTick,
    isInputDelayed,
    recordOpHeldInputDelay,
    schedulePostDelayAction,
};

export const USER_EVENT_CAP = 5;
export const ELEMENTAL_SHIELD_ID = 2890;
export const BURY_BONES_IDS: readonly number[] = [526, 532, 536];
const REFUSAL_RE = /already under attack|can't reach|cannot reach|someone else is fighting|cannot attack|you can't attack/i;
const ATTACK_OP_RE = /^attack$/i;
const BURY_OP_RE = /^bury$/i;
const DRINK_OP_RE = /^drink$/i;
const EQUIP_OP_RE = /wield|wear|equip/i;

export class TickInputBudget {
    private tick = -1;
    private used = 0;

    constructor(
        private readonly getTick: () => number,
        readonly max = USER_EVENT_CAP,
    ) {}

    private sync(): void {
        const now = this.getTick();
        if (now !== this.tick) {
            this.tick = now;
            this.used = 0;
        }
    }

    remaining(): number {
        this.sync();
        return Math.max(0, this.max - this.used);
    }

    canFit(count: number): boolean {
        return count <= this.remaining();
    }

    consume(count = 1): boolean {
        this.sync();
        if (this.used + count > this.max) return false;
        this.used += count;
        return true;
    }

    refund(count = 1): void {
        this.sync();
        if (count > 0) this.used = Math.max(0, this.used - count);
    }
}

export async function pollPotionsWithinBudget(
    potions: { doses?: number; vials?: number; resumes?: number; poll: (target?: any) => Promise<unknown> },
    budget: TickInputBudget,
    target?: any,
): Promise<void> {
    if (!budget.canFit(2)) return;
    const d0 = potions.doses ?? 0;
    const v0 = potions.vials ?? 0;
    const r0 = potions.resumes ?? 0;
    await potions.poll(target);
    const spent =
        Math.max(0, (potions.doses ?? 0) - d0) +
        Math.max(0, (potions.vials ?? 0) - v0) +
        Math.max(0, (potions.resumes ?? 0) - r0);
    if (spent > 0) budget.consume(spent);
}

export function findAttackOp(npc: Pick<NearbyNpc, 'optionsWithIndex'> | { optionsWithIndex?: readonly { text: string; opIndex: number }[] } | undefined): number | undefined {
    const opts = npc?.optionsWithIndex;
    if (!Array.isArray(opts)) return undefined;
    return (opts.find(o => ATTACK_OP_RE.test(o.text)) ?? opts.find(o => /attack/i.test(o.text)))?.opIndex;
}

export interface NonBlockingAttackResult {
    success: boolean;
    engaged: boolean;
    reason?: string;
    message?: string;
}

/**
 * Dispatches a non-blocking NPC attack via `s.direct({ type: 'interactNpc', ... })`.
 * OpNpcHandler calls `clearPendingAction()` -> `closeModal()` synchronously, so no prior `closeModal` is needed.
 * Defaults `timeoutTicks` to 0 (fire-and-observe without 1-2t stall); callers may pass a positive `timeoutTicks`
 * for bounded reactive engagement checks.
 * Delegates to `s.bot.attack` when `prayer-flick.ts` attack wrapping is active or on legacy test mocks.
 */
export async function attackNpcNonBlocking(
    s: CombatSession,
    target: {
        index: number;
        id?: number;
        name?: string;
        hp?: number | null;
        inCombat?: boolean;
        targetIndex?: number;
        optionsWithIndex?: readonly { text: string; opIndex: number }[];
    },
    opts: {
        timeoutTicks?: number;
        stop?: () => boolean;
        xp?: () => number;
        budget?: TickInputBudget;
    } = {},
): Promise<NonBlockingAttackResult> {
    if (isPrayerWrappedAttack(s.bot?.attack)) {
        const r = await s.bot.attack(target as NearbyNpc);
        return { success: !!r?.success, engaged: !!r?.success, message: r?.message };
    }
    if (
        typeof s.direct !== 'function'
        || !Array.isArray(target?.optionsWithIndex)
        || (s.sdk && Object.prototype.hasOwnProperty.call(s.sdk, 'sendInteractNpc'))
    ) {
        if (typeof s.bot?.attack === 'function') {
            const r = await s.bot.attack(target as NearbyNpc);
            return { success: !!r?.success, engaged: !!r?.success, message: r?.message };
        }
        return { success: false, engaged: false, reason: 'unavailable' };
    }

    const opIndex = findAttackOp(target);
    if (opIndex === undefined) {
        return { success: false, engaged: false, reason: 'no_attack_option' };
    }
    if (typeof s.tick === 'function' && typeof s.onTick === 'function' && isInputDelayed(s)) {
        const unlock = getDelayedUntilInputTick(s);
        await waitUntil(s as TickSource, () => !!opts.stop?.() || s.tick() >= unlock, {
            timeoutTicks: Math.max(1, unlock - s.tick()),
        });
        if (opts.stop?.()) {
            return { success: false, engaged: false, reason: 'stopped' };
        }
    }
    if (opts.budget && !opts.budget.consume(1)) {
        return { success: false, engaged: false, reason: 'input_cap' };
    }

    const st0 = s.sdk.getState();
    const startTick = s.tick();
    const xpBefore = opts.xp?.() ?? 0;
    const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    let msgBaseline = -1;
    for (const m of st0?.gameMessages ?? []) {
        const cursor = m.observationId ?? m.tick ?? -1;
        if (cursor > msgBaseline) msgBaseline = cursor;
    }

    const reply = (await s.direct({
        type: 'interactNpc',
        npcIndex: target.index,
        optionIndex: opIndex,
        reason: 'SDK',
    })) as { success?: boolean; message?: string } | undefined;

    if (reply && reply.success === false) {
        return { success: false, engaged: false, reason: 'rejected', message: reply.message };
    }

    const inspect = (): { done: boolean; success: boolean; engaged: boolean; reason?: string; message?: string } => {
        if (opts.stop?.()) {
            return { done: true, success: false, engaged: false, reason: 'stopped' };
        }
        const st = s.sdk.getState();
        for (const m of st?.gameMessages ?? []) {
            const cursor = m.observationId ?? m.tick ?? -1;
            if (cursor > msgBaseline && isGameText(m) && REFUSAL_RE.test(m.text ?? '')) {
                return { done: true, success: false, engaged: false, reason: 'refused', message: m.text };
            }
        }
        const npc = st?.nearbyNpcs?.find((n: any) => n.index === target.index);
        if (!npc || (npc.hp !== null && npc.hp !== undefined && npc.hp <= 0)) {
            if (opts.xp && opts.xp() > xpBefore) {
                return { done: true, success: true, engaged: true, reason: 'killed' };
            }
            return { done: true, success: false, engaged: false, reason: 'target_gone' };
        }
        if (
            selfSlot !== undefined &&
            Number.isSafeInteger(selfSlot) &&
            npc.inCombat &&
            npc.targetIndex !== undefined &&
            npc.targetIndex >= 0 &&
            npc.targetIndex !== 32768 + selfSlot
        ) {
            return { done: true, success: false, engaged: false, reason: 'stolen' };
        }
        if (s.tick() > startTick) {
            const targeting = st?.player?.combat?.targetType === 'npc' && st.player.combat.targetIndex === target.index;
            const npcTargetsUs = selfSlot !== undefined && Number.isSafeInteger(selfSlot) && npc.targetIndex === 32768 + selfSlot;
            const gainedXp = !!opts.xp && opts.xp() > xpBefore;
            if (targeting || npcTargetsUs || gainedXp) {
                return { done: true, success: true, engaged: true };
            }
        }
        return { done: false, success: true, engaged: false };
    };

    const timeoutTicks = opts.timeoutTicks ?? 0;
    if (timeoutTicks > 0 && typeof s.onTick === 'function') {
        await waitUntil(s as TickSource, () => inspect().done, { timeoutTicks });
    }
    const final = inspect();
    if (final.done) {
        return { success: final.success, engaged: final.engaged, reason: final.reason, message: final.message };
    }
    return { success: true, engaged: false, reason: 'pending_approach' };
}

export interface SwingTracker {
    observe(now?: number): void;
    markSwing(tick?: number): void;
    lastSwingTick(): number;
    weaponSpeed(): number;
    cooldownRemaining(now?: number): number;
    isCooldownWindow(minRemaining?: number, now?: number): boolean;
    dispose(): void;
}

export function createCombatSwingTracker(s: Pick<CombatSession, 'tick' | 'sdk' | 'onTick'>): SwingTracker {
    let lastSwing = -1;
    let lastEventCursor = -1;

    const observe = (now = s.tick()) => {
        const st = s.sdk.getState();
        if (!st) return;
        for (const e of st.combatEvents ?? []) {
            const cursor = e.observationId ?? e.tick ?? -1;
            if (e.type === 'damage_dealt' && e.sourceType === 'player' && (e.tick > lastSwing || cursor > lastEventCursor)) {
                lastSwing = Math.max(lastSwing, e.tick ?? now);
            }
            if (cursor > lastEventCursor) lastEventCursor = cursor;
        }
    };

    const off = typeof s.onTick === 'function' ? s.onTick(() => observe()) : () => {};

    const weaponSpeed = () => {
        const st = s.sdk.getState();
        const weapon = (st?.equipment ?? s.sdk.getEquipment?.() ?? []).find((i: any) => i.slot === 3);
        const style = st?.combatStyle?.currentStyle;
        return inferWeaponSpeedTicks(weapon?.id, weapon?.name, style);
    };

    const cooldownRemaining = (now = s.tick()) => {
        observe(now);
        if (lastSwing < 0) return 0;
        return Math.max(0, lastSwing + weaponSpeed() - now);
    };

    return {
        observe,
        markSwing(tick = s.tick()) {
            if (tick > lastSwing) lastSwing = tick;
        },
        lastSwingTick: () => lastSwing,
        weaponSpeed,
        cooldownRemaining,
        isCooldownWindow(minRemaining = 2, now = s.tick()) {
            return lastSwing >= 0 && cooldownRemaining(now) >= minRemaining;
        },
        dispose: off,
    };
}

export function hasComboKarambwan(inventory: readonly { id: number; count: number }[] | undefined): boolean {
    if (!Array.isArray(inventory)) return false;
    return inventory.some(i => i.id === COOKED_KARAMBWAN_ID && i.count > 0);
}

function isDeferredNpcAttackValid(s: CombatSession, npcIndex: number, canReAttack?: () => boolean): boolean {
    if (canReAttack && !canReAttack()) return false;
    const st = s.sdk?.getState?.();
    if (st?.player?.isDead) return false;
    if (st?.nearbyNpcs?.length) {
        const npc = st.nearbyNpcs.find((n: any) => n.index === npcIndex);
        if (!npc || (npc.hp !== null && npc.hp !== undefined && npc.hp <= 0)) return false;
    }
    return true;
}

/**
 * Eats on cooldown ticks where safe (deferring 1 tick when a swing is imminent and HP is non-urgent),
 * using karambwan or `comboEat` when karambwans are carried. Normal fish/cakes have 0 `p_delay` so
 * same-tick `reAttack` succeeds; karambwan (`p_delay(2)`) schedules `reAttack` on unlock tick `T + 4`.
 */
export async function sustainCombatTick(
    s: CombatSession,
    opts: {
        foodIds: readonly number[];
        eatAt: number;
        urgentAt?: number;
        reserved?: Readonly<Record<number, number>>;
        reAttack?: { npcIndex: number; optionIndex: number };
        canReAttack?: () => boolean;
        tracker?: SwingTracker;
        budget?: TickInputBudget;
        allowNormalFood?: boolean;
    },
): Promise<{ ate: boolean; combo: boolean; items: number[]; totalHeal: number; deferred: boolean }> {
    const state = s.sdk.getState();
    const hpSkill = state?.skills?.find((k: any) => k.name === 'Hitpoints');
    const hp = hpSkill?.level ?? s.sdk.getSkill?.('Hitpoints')?.level ?? 0;
    const maxHp = hpSkill?.baseLevel ?? s.sdk.getSkill?.('Hitpoints')?.baseLevel ?? hp;
    if (hp <= 0 || hp >= maxHp || hp > opts.eatAt || typeof s.direct !== 'function') {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: false };
    }
    const now = s.tick();
    if (isInputDelayed(s, now)) {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: true };
    }

    const inv = state?.inventory ?? s.sdk.getInventory?.() ?? [];
    const karambwan = hasComboKarambwan(inv);
    const urgentAt = opts.urgentAt ?? Math.max(8, Math.floor(opts.eatAt * 0.6));
    const inCombat = state?.player?.combat?.targetType === 'npc' || !!opts.reAttack;

    // If only normal food (+3 tick attack delay) is carried and a swing is about to fire, defer 1 tick so
    // the swing lands first and the eat delay runs inside the weapon's swing cooldown.
    if (!karambwan && hp > urgentAt && inCombat && opts.tracker && opts.tracker.lastSwingTick() >= 0 && opts.tracker.cooldownRemaining() <= 1) {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: true };
    }

    const attackAction = opts.reAttack
        ? { type: 'interactNpc', npcIndex: opts.reAttack.npcIndex, optionIndex: opts.reAttack.optionIndex, reason: 'SDK' }
        : undefined;
    const reAttackGuard = opts.reAttack
        ? () => isDeferredNpcAttackValid(s, opts.reAttack!.npcIndex, opts.canReAttack)
        : undefined;

    if (karambwan) {
        const missing = maxHp - hp;
        // Combo-eat (primary + karambwan) for heavy damage or urgent HP; karambwan runs p_delay(2) so
        // attackAction is scheduled on unlock tick T+4 rather than co-dispatched on tick T.
        if (hp <= urgentAt || missing >= 22) {
            const needInputs = 2;
            if (!opts.budget || opts.budget.consume(needInputs)) {
                const policy: ComboFoodPolicy = {
                    food: [...opts.foodIds, COOKED_KARAMBWAN_ID],
                    eatAt: opts.eatAt,
                    comboFood: [COOKED_KARAMBWAN_ID],
                    comboAt: opts.eatAt,
                    reserved: opts.reserved,
                };
                const res = await comboEat(s as any, state, policy, attackAction, reAttackGuard);
                const actualSpent = res.dispatched ? res.items.length : 0;
                if (opts.budget && actualSpent < needInputs) {
                    opts.budget.refund(needInputs - actualSpent);
                }
                if (res.dispatched) {
                    return { ate: true, combo: res.combo, items: res.items, totalHeal: res.totalHeal, deferred: false };
                }
            }
        }
        const soloKaram = selectQuestFood(state, { food: [COOKED_KARAMBWAN_ID], eatAt: opts.eatAt, reserved: opts.reserved });
        if (soloKaram) {
            if (!opts.budget || opts.budget.consume(1)) {
                const unlockTick = recordOpHeldInputDelay(s, now, KARAMBWAN_INPUT_DELAY);
                if (attackAction) schedulePostDelayAction(s, unlockTick, attackAction, reAttackGuard);
                await s.direct({ type: 'useInventoryItem', slot: soloKaram.item.slot, optionIndex: soloKaram.opIndex, reason: 'SDK' });
                return { ate: true, combo: false, items: [soloKaram.item.id], totalHeal: soloKaram.definition.heal, deferred: false };
            }
        }
    }

    if (opts.allowNormalFood === false) {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: false };
    }
    const single = selectQuestFood(state, { food: opts.foodIds, eatAt: opts.eatAt, reserved: opts.reserved });
    if (!single) {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: false };
    }
    const needInputs = 1 + (attackAction ? 1 : 0);
    if (opts.budget && !opts.budget.consume(needInputs)) {
        return { ate: false, combo: false, items: [], totalHeal: 0, deferred: false };
    }
    const actions: any[] = [
        { type: 'useInventoryItem', slot: single.item.slot, optionIndex: single.opIndex, reason: 'SDK' },
        ...(attackAction ? [attackAction] : []),
    ];
    await Promise.all(actions.map(a => s.direct(a)));
    return { ate: true, combo: false, items: [single.item.id], totalHeal: single.definition.heal, deferred: false };
}

/**
 * Checks whether `openBot`'s `startPrayerGuard` is active on this session (walking prototypes and proxies).
 */
export function hasOpenBotPrayerGuard(s: unknown): boolean {
    if (process.env.PRAYER_GUARD === '0') return false;
    let cur: unknown = s;
    const seen = new Set<unknown>();
    while (cur && typeof cur === 'object' && !seen.has(cur)) {
        seen.add(cur);
        const unwrapped = unwrapGuarded(cur);
        for (const candidate of [cur, unwrapped]) {
            if (randomEventsOf(candidate as Session)) return true;
            if (hasSessionPrayerGuard((candidate as { sdk?: object } | null | undefined)?.sdk)) return true;
            const exec = (candidate as { client?: { executeBotAction?: { name?: string } } } | null | undefined)?.client
                ?.executeBotAction;
            if (typeof exec === 'function' && exec.name !== 'executeBotAction' && !exec.name) {
                return true;
            }
        }
        cur = Object.getPrototypeOf(cur);
    }
    return false;
}

const MELEE_STRENGTH_PRAYERS = [10, 4, 1] as const;
const MELEE_ATTACK_PRAYERS = [11, 5, 2] as const;
const DEFENCE_PRAYERS = [9, 3, 0] as const;

export function selectEligiblePvmPrayers(
    prayers: { prayerPoints?: number; prayerLevel?: number } | undefined,
    opts: { protectIndex?: number; style?: 'melee' | 'ranged' | 'magic'; maxPrayers?: number; includeDefence?: boolean } = {},
): number[] {
    if (!prayers || (prayers.prayerPoints ?? 0) <= 0) return [];
    const level = prayers.prayerLevel ?? 1;
    const out: number[] = [];
    if (opts.protectIndex !== undefined && opts.protectIndex >= 0 && level >= (PRAYER_LEVELS[opts.protectIndex] ?? 99)) {
        out.push(opts.protectIndex);
    }
    if (opts.style === 'melee') {
        const str = MELEE_STRENGTH_PRAYERS.find(i => level >= PRAYER_LEVELS[i]!);
        const atk = MELEE_ATTACK_PRAYERS.find(i => level >= PRAYER_LEVELS[i]!);
        if (str !== undefined) out.push(str);
        if (atk !== undefined) out.push(atk);
        if (opts.includeDefence) {
            const def = DEFENCE_PRAYERS.find(i => level >= PRAYER_LEVELS[i]!);
            if (def !== undefined) out.push(def);
        }
    } else if (opts.includeDefence === true || (opts.includeDefence !== false && opts.protectIndex === undefined && opts.style !== 'ranged')) {
        const def = DEFENCE_PRAYERS.find(i => level >= PRAYER_LEVELS[i]!);
        if (def !== undefined) out.push(def);
    }
    const limit = opts.maxPrayers ?? 2;
    return out.slice(0, limit);
}

export interface PvmPrayerFlicker {
    isManagedExternally(): boolean;
    tick(combatActive: boolean, reAttack?: { npcIndex: number; optionIndex: number }, budget?: TickInputBudget): Promise<void>;
    stop(): Promise<void>;
    flickCount(): number;
}

/**
 * Zero-drain 1-tick / 4-tick PvM prayer flicker that respects the 5 USER_EVENT/tick cap
 * (<= 2 flicked prayers so `2*2 + 1 = 5`), turns prayers off outside combat, avoids pointless
 * offensive-only cooldown drops when continuous protection remains active (`prayer.rs2` clears
 * `prayer_drain` only when all prayers are off), and holds `openBot`'s external prayer guard cleanly.
 */
export function createPvmPrayerFlicker(
    s: CombatSession,
    opts: {
        protectIndex?: number;
        style?: 'melee' | 'ranged' | 'magic';
        mode?: '1t' | '4t';
        allowWhenGuardDisabled?: boolean;
        holdExternalGuard?: boolean;
        includeDefence?: boolean;
        maxPrayers?: number;
        tracker?: SwingTracker;
        paused?: () => boolean;
    } = {},
): PvmPrayerFlicker {
    const interval = opts.mode === '1t' ? 1 : (process.env.SIM_LOCKSTEP === '1' ? 4 : 3);
    const owned = new Set<number>();
    let lastFlickTick = -Infinity;
    let flicks = 0;
    let guardHold: { release(): void } | null = null;

    const ensureHold = () => {
        if (opts.holdExternalGuard && !guardHold) {
            guardHold = holdSessionPrayer(s.sdk);
        }
    };
    const releaseHold = () => {
        if (guardHold) {
            guardHold.release();
            guardHold = null;
        }
    };

    const managedExternally = (): boolean =>
        (!opts.holdExternalGuard && hasOpenBotPrayerGuard(s)) ||
        isPrayerWrappedAttack(s.bot?.attack) ||
        typeof s.direct !== 'function' ||
        (process.env.PRAYER_GUARD === '0' && !opts.allowWhenGuardDisabled);

    const togglePrayers = async (indices: number[], reAttack?: { npcIndex: number; optionIndex: number }) => {
        const actions: any[] = indices.map(prayerIndex => ({ type: 'togglePrayer', prayerIndex, reason: 'SDK' }));
        if (reAttack) {
            actions.push({ type: 'interactNpc', npcIndex: reAttack.npcIndex, optionIndex: reAttack.optionIndex, reason: 'SDK' });
        }
        await Promise.all(actions.map(a => s.direct(a)));
    };

    const tick = async (
        combatActive: boolean,
        reAttack?: { npcIndex: number; optionIndex: number },
        budget = new TickInputBudget(() => s.tick()),
    ): Promise<void> => {
        if (!combatActive) clearPendingPostDelayAction(s);
        if (managedExternally() || opts.paused?.()) return;
        const st = s.sdk.getState();
        if (!st || st.dialog?.isOpen || st.modalOpen) return;
        const prayers = s.sdk.getPrayerState?.() ?? st.prayers;
        if (!prayers || !Array.isArray(prayers.activePrayers)) return;

        if (!combatActive || (prayers.prayerPoints ?? 0) <= 0) {
            const toDisable = [...owned].filter(i => prayers.activePrayers[i]);
            if (!toDisable.length) {
                owned.clear();
                releaseHold();
                return;
            }
            const chunk = toDisable.slice(0, budget.remaining());
            if (!chunk.length) return;
            budget.consume(chunk.length);
            await togglePrayers(chunk);
            for (const i of chunk) owned.delete(i);
            if (!owned.size) releaseHold();
            return;
        }

        ensureHold();
        const now = s.tick();
        // Prayer buttons (overlay, protect=false) still work during p_delay, but OpNpc reAttack is dropped.
        const tickReAttack = isInputDelayed(s, now) ? undefined : reAttack;
        const swingSyncMelee = !!opts.tracker && opts.style === 'melee';
        const swingImminent = !swingSyncMelee || opts.tracker!.lastSwingTick() < 0 || opts.tracker!.cooldownRemaining(now) <= 1;
        // Same-tick zero-drain flick sends 2 toggles per prayer (+ optional 1 reAttack) within 5 USER_EVENT/tick,
        // so at most 2 prayers can ever be flicked together without overflowing USER_EVENT_CAP.
        const maxFlickable = Math.min(opts.maxPrayers ?? 2, 2);
        let wanted = selectEligiblePvmPrayers(prayers, {
            protectIndex: opts.protectIndex,
            style: opts.style,
            includeDefence: opts.includeDefence,
            maxPrayers: maxFlickable,
        });
        const hasContinuousOverhead = opts.protectIndex !== undefined && opts.protectIndex >= 0 && wanted.includes(opts.protectIndex);
        if (swingSyncMelee && !swingImminent && !hasContinuousOverhead && !opts.includeDefence) {
            // Only drop offensive prayers on cooldown when doing so clears all active prayers (clears prayer_drain timer).
            wanted = [];
        }

        const wantedSet = new Set(wanted);
        const staleOwned = [...owned].filter(i => prayers.activePrayers[i] && !wantedSet.has(i));
        if (staleOwned.length > 0 && budget.canFit(staleOwned.length + (tickReAttack && !wanted.length ? 1 : 0))) {
            const sendReAttack = tickReAttack && !wanted.length ? tickReAttack : undefined;
            budget.consume(staleOwned.length + (sendReAttack ? 1 : 0));
            for (const i of staleOwned) owned.delete(i);
            await togglePrayers(staleOwned, sendReAttack);
            if (!wanted.length) return;
        }
        if (!wanted.length) return;

        const activeOwned = wanted.filter(i => prayers.activePrayers[i]);
        const missing = wanted.filter(i => !prayers.activePrayers[i]);

        // If any wanted prayer is currently off, turn missing ones on (no drain reset needed yet).
        if (missing.length > 0) {
            const need = missing.length + (tickReAttack ? 1 : 0);
            if (!budget.canFit(need)) {
                const room = Math.max(0, budget.remaining() - (tickReAttack ? 1 : 0));
                if (room <= 0) return;
                const partial = missing.slice(0, room);
                budget.consume(partial.length + (tickReAttack ? 1 : 0));
                for (const i of partial) owned.add(i);
                await togglePrayers(partial, tickReAttack);
                lastFlickTick = now;
                return;
            }
            budget.consume(need);
            for (const i of missing) owned.add(i);
            await togglePrayers(missing, tickReAttack);
            lastFlickTick = now;
            return;
        }

        if (now - lastFlickTick < interval) return;
        // Same-tick zero-drain flick: off then back on (+ optional re-attack), bounded by 5 inputs/tick.
        const flickCost = activeOwned.length * 2 + (tickReAttack ? 1 : 0);
        if (!budget.canFit(flickCost)) return;
        budget.consume(flickCost);
        lastFlickTick = now;
        flicks++;
        await togglePrayers([...activeOwned, ...activeOwned], tickReAttack);
    };

    const stop = async (): Promise<void> => {
        clearPendingPostDelayAction(s);
        if (managedExternally() || !owned.size) {
            releaseHold();
            return;
        }
        const prayers = s.sdk.getPrayerState?.() ?? s.sdk.getState()?.prayers;
        if (!prayers?.activePrayers) {
            releaseHold();
            return;
        }
        const toDisable = [...owned].filter(i => prayers.activePrayers[i]).slice(0, USER_EVENT_CAP);
        if (toDisable.length) {
            await togglePrayers(toDisable).catch(() => undefined);
        }
        owned.clear();
        releaseHold();
    };

    return {
        isManagedExternally: managedExternally,
        tick,
        stop,
        flickCount: () => flicks,
    };
}

export interface CooldownWeaveResult {
    acted: boolean;
    kind?: 'boost' | 'bury' | 'loot';
    reattacked: boolean;
}

/** The tick for the re-attack after a pickup sent in tick `now`: one tick after the player reaches the pile. */
export function lootReAttackTick(
    now: number,
    player: { worldX: number; worldZ: number } | null | undefined,
    item: { x: number; z: number; distance?: number },
): number {
    const dist = player ? Math.max(Math.abs(item.x - player.worldX), Math.abs(item.z - player.worldZ)) : (item.distance ?? 0);
    return now + 1 + Math.max(0, dist);
}

/**
 * Weaves a single zero-DPS-loss action (boost potion sip, bone bury, or adjacent ground-item pickup)
 * during the player's weapon swing cooldown without triggering Rev 289 same-tick `p_delay` drops or
 * `OpObj`/`OpNpc` target overwrites:
 * - Potions (`p_delay(1)`) unlock input on `T + 3` and schedule `reAttack` for `T + 3`.
 * - Bone bury (`p_delay(0)`) unlocks input on `T + 2` and schedules `reAttack` for `T + 2`.
 * - Ground pickup (`OpObj`) dispatches alone on `T` and schedules `reAttack` on `T + 1` so `OpNpc`
 *   does not overwrite `player.target` and drop the loot.
 */
export async function weaveCooldownTick(
    s: CombatSession,
    opts: {
        target?: { index?: number; npcIndex?: number; optionIndex: number };
        canReAttack?: () => boolean;
        tracker?: SwingTracker;
        budget?: TickInputBudget;
        allowBury?: boolean;
        buryBoneIds?: readonly number[];
        allowBoostPotions?: boolean;
        boostMargin?: number;
        allowLoot?: boolean;
        lootFilter?: (g: GroundItem) => boolean;
        maxLootDistance?: number;
        minCooldownTicks?: number;
        cooldownState?: { lastPotTick: number; lastBuryTick: number };
        onBoosted?: () => void;
        onBuried?: () => void;
        onLooted?: (item: GroundItem) => void;
    } = {},
): Promise<CooldownWeaveResult> {
    if (typeof s.direct !== 'function') return { acted: false, reattacked: false };
    const st = s.sdk.getState();
    if (!st || st.dialog?.isOpen || st.modalOpen) return { acted: false, reattacked: false };
    const now = s.tick();
    if (isInputDelayed(s, now)) return { acted: false, reattacked: false };
    const minCd = opts.minCooldownTicks ?? 2;
    if (opts.tracker && !opts.tracker.isCooldownWindow(minCd)) {
        return { acted: false, reattacked: false };
    }
    const targetNpcIndex = opts.target?.index ?? opts.target?.npcIndex;
    const budget = opts.budget ?? new TickInputBudget(() => s.tick());
    if (!budget.canFit(1)) return { acted: false, reattacked: false };

    const inv: any[] = st.inventory ?? s.sdk.getInventory?.() ?? [];
    const reAttackAction = opts.target && targetNpcIndex !== undefined
        ? { type: 'interactNpc', npcIndex: targetNpcIndex, optionIndex: opts.target.optionIndex, reason: 'SDK' }
        : undefined;
    const reAttackGuard = targetNpcIndex !== undefined
        ? () => isDeferredNpcAttackValid(s, targetNpcIndex, opts.canReAttack)
        : undefined;

    // 1. Boost potions: consume_effects.rs2:125 runs p_delay(1) (blocks T..T+2, unlocks T+3).
    // Never co-dispatch OpNpc on tick T; schedule reAttack automatically for T+3.
    if (opts.allowBoostPotions && (!opts.cooldownState || now - opts.cooldownState.lastPotTick >= 3)) {
        const margin = opts.boostMargin ?? 2;
        for (const item of inv) {
            const drinkOp = item.optionsWithIndex?.find((o: any) => DRINK_OP_RE.test(o.text));
            if (!drinkOp) continue;
            let recipe: ReturnType<typeof potionCareRecipe> | undefined;
            try {
                recipe = potionCareRecipe(item.id);
            } catch {
                recipe = undefined;
            }
            if (!recipe || !recipe.skill || !['Attack', 'Strength', 'Defence', 'Ranged'].includes(recipe.skill)) continue;
            const sk = st.skills?.find((k: any) => k.name === recipe!.skill) ?? s.sdk.getSkill?.(recipe.skill);
            if (!sk || !Number.isFinite(sk.level) || !Number.isFinite(sk.baseLevel)) continue;
            if (sk.level > sk.baseLevel + margin) continue;
            if (!budget.consume(1)) return { acted: false, reattacked: false };
            if (opts.cooldownState) opts.cooldownState.lastPotTick = now;
            const unlockTick = recordOpHeldInputDelay(s, now, POTION_INPUT_DELAY);
            if (reAttackAction) schedulePostDelayAction(s, unlockTick, reAttackAction, reAttackGuard);
            await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: drinkOp.opIndex, reason: 'SDK' });
            opts.onBoosted?.();
            return { acted: true, kind: 'boost', reattacked: false };
        }
    }

    // 2. Bury bones held in inventory during cooldown.
    // bury_bone.rs2:10 runs `p_stopaction; p_delay(0);` (blocks T..T+1, unlocks T+2).
    // Four prayer buttons and a re-attack fill all five inputs. A sixth input buries a tick late,
    // so its scheduled T+2 OpNpc would arrive during the delay. Never interrupt a pending pickup either.
    const attackInTick = postDelayActionInTick(s, now) || postDelayActionPending(s) || guardAttackSentAt(s.sdk) === now;
    if (opts.allowBury && !attackInTick && (!opts.cooldownState || now - opts.cooldownState.lastBuryTick >= 3)) {
        const boneIds = opts.buryBoneIds ?? BURY_BONES_IDS;
        const bone = inv.find(i => boneIds.includes(i.id));
        const buryOp = bone?.optionsWithIndex?.find((o: any) => BURY_OP_RE.test(o.text));
        if (bone && buryOp && Number.isSafeInteger(bone.slot)) {
            if (!budget.consume(1)) return { acted: false, reattacked: false };
            if (opts.cooldownState) opts.cooldownState.lastBuryTick = now;
            const unlockTick = recordOpHeldInputDelay(s, now, BONE_BURY_INPUT_DELAY);
            if (reAttackAction) schedulePostDelayAction(s, unlockTick, reAttackAction, reAttackGuard);
            await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: buryOp.opIndex, reason: 'SDK' });
            opts.onBuried?.();
            return { acted: true, kind: 'bury', reattacked: false };
        }
    }

    // 3. Loot on-tile/adjacent ground items: OpObj + OpNpc in the same tick overwrites player.target with the NPC,
    // dropping the loot. Dispatch ONLY pickupItem on tick T, then schedule interactNpc on tick T+1.
    // A re-attack that goes out in this tick (the one scheduled after an earlier pickup, or the prayer guard's after a
    // flick) is also a target input: a pickup next to it makes a same-tick OpNpc + OpObj pair, and the server keeps one.
    // A scheduled re-attack still waiting means an earlier pickup is under way: a second pickup would only move it.
    if (opts.allowLoot && opts.lootFilter && !attackInTick) {
        const maxDist = opts.maxLootDistance ?? 0;
        const p = st.player;
        const item = (st.groundItems ?? []).find((g: GroundItem) => {
            const dist = p ? Math.max(Math.abs(g.x - p.worldX), Math.abs(g.z - p.worldZ)) : g.distance;
            if (dist > maxDist) return false;
            if (!opts.lootFilter!(g)) return false;
            // A pile the own-kill loot guard refuses costs a tick and an attack resend each time it is tried.
            if (!canSessionLootGroundItem(s, g)) return false;
            return inv.length < 28 || inv.some(i => i.id === g.id && i.count > 0);
        });
        if (item) {
            if (!budget.consume(1)) return { acted: false, reattacked: false };
            // The player walks one tile a tick to a pile off its tile; a re-attack before it stands there cancels the pickup.
            if (reAttackAction) schedulePostDelayAction(s, lootReAttackTick(now, p, item), reAttackAction, reAttackGuard);
            await s.direct({ type: 'pickupItem', x: item.x, z: item.z, itemId: item.id, reason: 'SDK' });
            opts.onLooted?.(item);
            return { acted: true, kind: 'loot', reattacked: false };
        }
    }

    return { acted: false, reattacked: false };
}

/**
 * True when `s` exposes `direct()` + `onTick()` and `s.bot` does not carry custom mock overrides
 * for `withdrawItem`/`depositItem`, allowing 5-per-tick `withdrawBatchFast`/`depositBatchFast`.
 */
export function canUseFastBankDirect(s: unknown): boolean {
    if (!s || typeof s !== 'object') return false;
    const sess = s as { direct?: unknown; onTick?: unknown; bot?: Record<string, unknown>; sdk?: Record<string, unknown> };
    if (typeof sess.direct !== 'function' || typeof sess.onTick !== 'function') return false;
    if (sess.bot) {
        if (Object.prototype.hasOwnProperty.call(sess.bot, 'withdrawItem')) return false;
        if (Object.prototype.hasOwnProperty.call(sess.bot, 'depositItem')) return false;
    }
    if (sess.sdk) {
        if (Object.prototype.hasOwnProperty.call(sess.sdk, 'sendBankDeposit')) return false;
        if (Object.prototype.hasOwnProperty.call(sess.sdk, 'sendBankWithdraw')) return false;
    }
    return true;
}

export function canUseFastEquipDirect(s: unknown): boolean {
    if (!s || typeof s !== 'object') return false;
    const sess = s as { direct?: unknown; onTick?: unknown; bot?: Record<string, unknown>; sdk?: Record<string, unknown> };
    if (typeof sess.direct !== 'function' || typeof sess.onTick !== 'function') return false;
    if (sess.bot && Object.prototype.hasOwnProperty.call(sess.bot, 'equipItem')) return false;
    if (sess.sdk && Object.prototype.hasOwnProperty.call(sess.sdk, 'sendUseItem')) return false;
    return true;
}

export function canUseFastUnequipDirect(s: unknown): boolean {
    if (!s || typeof s !== 'object') return false;
    const sess = s as { direct?: unknown; onTick?: unknown; bot?: Record<string, unknown>; sdk?: Record<string, unknown> };
    if (typeof sess.direct !== 'function' || typeof sess.onTick !== 'function') return false;
    if (sess.bot && Object.prototype.hasOwnProperty.call(sess.bot, 'unequipItem')) return false;
    if (sess.sdk && Object.prototype.hasOwnProperty.call(sess.sdk, 'sendUseEquipmentItem')) return false;
    return true;
}

export function canUseFastPickupDirect(s: unknown): boolean {
    if (!s || typeof s !== 'object') return false;
    const sess = s as { direct?: unknown; onTick?: unknown; bot?: Record<string, unknown>; sdk?: Record<string, unknown> };
    if (typeof sess.direct !== 'function' || typeof sess.onTick !== 'function') return false;
    if (sess.bot && Object.prototype.hasOwnProperty.call(sess.bot, 'pickupItem')) return false;
    if (sess.sdk && Object.prototype.hasOwnProperty.call(sess.sdk, 'sendPickup')) return false;
    return true;
}

/**
 * Batch-equips inventory items up to 5 per tick (`equip.rs2:1-67`, 0 p_delay except `elemental_shield` 2890
 * which calls `p_delay(0)` and closes the batch tick). Falls back to `s.bot.equipItem` on legacy mocks.
 */
export async function equipBatchFastOrBot(
    s: CombatSession,
    itemIds: readonly number[],
    opts: { timeoutTicks?: number; stop?: () => boolean; stackIds?: ReadonlySet<number> } = {},
): Promise<{ ok: boolean; equipped: number[]; missing: number[] }> {
    const equipped: number[] = [];
    const missing: number[] = [];
    const timeoutTicks = opts.timeoutTicks ?? 8;
    // Boots of lightness take another id when they go on (carriedItemId).
    const eqCount = (id: number) => countWhere(s.sdk.getEquipment(), row => carriedItemId(row.id) === carriedItemId(id));
    const invRows = () => s.sdk.getInventory();

    if (!canUseFastEquipDirect(s)) {
        for (const id of itemIds) {
            if (opts.stop?.()) break;
            const isStack = !!opts.stackIds?.has(id);
            const item = invRows().find(i => i.id === id);
            if (!item) {
                if (eqCount(id) < 1) missing.push(id);
                continue;
            }
            if (!isStack && eqCount(id) > 0) continue;
            const before = eqCount(id);
            const r = await s.bot.equipItem(item);
            if (r?.success === false) {
                missing.push(id);
                continue;
            }
            const ok = await waitUntil(s as TickSource, () => eqCount(id) > before || !!opts.stop?.(), { timeoutTicks });
            if (ok && eqCount(id) > before) equipped.push(id);
            else missing.push(id);
        }
        return { ok: missing.length === 0, equipped, missing };
    }

    const queue = [...itemIds];
    while (queue.length > 0 && !opts.stop?.()) {
        const curInv = invRows();
        const chunk: { id: number; slot: number; opIndex: number; beforeEq: number; isElemental: boolean }[] = [];
        const usedSlots = new Set<number>();
        while (queue.length > 0 && chunk.length < USER_EVENT_CAP) {
            const id = queue.shift()!;
            const isStack = !!opts.stackIds?.has(id);
            if (!isStack && eqCount(id) > 0) continue;
            const row = curInv.find(i => i.id === id && !usedSlots.has(i.slot));
            if (!row) {
                if (eqCount(id) < 1) missing.push(id);
                continue;
            }
            const op = row.optionsWithIndex?.find(o => EQUIP_OP_RE.test(o.text))?.opIndex ?? 2;
            usedSlots.add(row.slot);
            const isElemental = id === ELEMENTAL_SHIELD_ID;
            chunk.push({ id, slot: row.slot, opIndex: op, beforeEq: eqCount(id), isElemental });
            // equip.rs2:55 runs p_delay(0) for elemental_shield: close this tick batch after it.
            if (isElemental) break;
        }
        if (!chunk.length) break;
        const sentTick = s.tick();
        await Promise.all(
            chunk.map(c =>
                s.direct({ type: 'useInventoryItem', slot: c.slot, optionIndex: c.opIndex, reason: 'SDK' }).catch(() => undefined),
            ),
        );
        const hasElemental = chunk.some(c => c.isElemental);
        if (hasElemental) recordOpHeldInputDelay(s, sentTick, BONE_BURY_INPUT_DELAY);
        await waitUntil(
            s as TickSource,
            () => !!opts.stop?.() || chunk.every(c => eqCount(c.id) > c.beforeEq),
            { timeoutTicks },
        );
        for (const c of chunk) {
            if (eqCount(c.id) > c.beforeEq) equipped.push(c.id);
            else missing.push(c.id);
        }
        if (hasElemental && queue.length > 0 && !opts.stop?.()) {
            await waitUntil(s as TickSource, () => !!opts.stop?.() || s.tick() >= sentTick + BONE_BURY_INPUT_DELAY, { timeoutTicks: 4 });
        }
    }
    return { ok: missing.length === 0, equipped, missing };
}

/**
 * Batch-unequips worn slots up to 5 per tick (`equip.rs2:3-8`, 0 delay).
 * Falls back to `s.bot.unequipItem` on legacy mocks.
 */
export async function unequipBatchFastOrBot(
    s: CombatSession,
    slots: readonly { slot: number; id: number; name?: string; count?: number }[],
    opts: { timeoutTicks?: number; stop?: () => boolean } = {},
): Promise<boolean> {
    if (!slots.length) return true;
    const timeoutTicks = opts.timeoutTicks ?? 8;
    const eqHasSlot = (slot: number) => s.sdk.getEquipment().some(e => e.slot === slot);

    if (!canUseFastUnequipDirect(s)) {
        for (const row of slots) {
            if (opts.stop?.()) return false;
            if (!eqHasSlot(row.slot)) continue;
            await s.bot.unequipItem(row as any);
            const ok = await waitUntil(s as TickSource, () => !eqHasSlot(row.slot) || !!opts.stop?.(), { timeoutTicks });
            if (!ok || eqHasSlot(row.slot)) return false;
        }
        return true;
    }

    for (let i = 0; i < slots.length && !opts.stop?.(); i += USER_EVENT_CAP) {
        const chunk = slots.slice(i, i + USER_EVENT_CAP).filter(r => eqHasSlot(r.slot));
        if (!chunk.length) continue;
        await Promise.all(
            chunk.map(r => s.direct({ type: 'useEquipmentItem', slot: r.slot, optionIndex: 1, reason: 'SDK' }).catch(() => undefined)),
        );
        const ok = await waitUntil(
            s as TickSource,
            () => !!opts.stop?.() || chunk.every(r => !eqHasSlot(r.slot)),
            { timeoutTicks },
        );
        if (!ok || chunk.some(r => eqHasSlot(r.slot))) return false;
    }
    return true;
}

/** Ground items are listed to this distance (StateCollector.collectGroundItems). */
const GROUND_ITEM_VIEW = 15;
const PICKUP_RESEND_TICKS = 3;

/**
 * Picks up a ground item at `(x, z)` via direct `pickupItem` (0-delay floor pickup, 1t/item pipelined
 * without `s.bot.pickupItem`'s unconditional `waitForTicks(1)` stall). Falls back to `s.bot.pickupItem`
 * on legacy mock sessions. `walkTicks` is for an item behind a wall, 14 ticks away at a distance of 13 tiles:
 * - `timeoutTicks` counts from the player's last step, and the wait goes on for up to `walkTicks` while the player walks.
 * - The way round can pass out of the item's view. The item counts as gone only when its tile is in view.
 * - A player that stands for 3 ticks gets the click again. The engine takes 5 clicks a tick, so a prayer flick and an
 *   attack in the same tick part the walk from its pickup, and the server answers "I can't reach that!". The flick
 *   comes each second tick, so a second click after 2 ticks meets it again.
 */
export async function pickupFastOrBot(
    s: CombatSession,
    item: Pick<GroundItem, 'id' | 'x' | 'z'> & Partial<GroundItem>,
    opts: { timeoutTicks?: number; walkTicks?: number; stop?: () => boolean } = {},
): Promise<{ success: boolean; gained: number; blockedOwn?: boolean }> {
    if (typeof s.tick === 'function' && typeof s.onTick === 'function' && isInputDelayed(s)) {
        const unlock = getDelayedUntilInputTick(s);
        await waitUntil(s as TickSource, () => !!opts.stop?.() || s.tick() >= unlock, {
            timeoutTicks: Math.max(1, unlock - s.tick()),
        });
        if (opts.stop?.()) return { success: false, gained: 0 };
    }
    const countInv = (id: number) => countById(s.sdk.getInventory(), id);
    const before = countInv(item.id);
    if (!canUseFastPickupDirect(s)) {
        const r = await s.bot.pickupItem(item as GroundItem);
        const gained = Math.max(0, countInv(item.id) - before);
        const success = r?.success !== false && (gained > 0 || r?.success === true);
        return { success, gained, ...(!success && isOwnKillLootBlockedResult(r) ? { blockedOwn: true } : {}) };
    }
    const click = async () => (await s.direct!({
        type: 'pickupItem',
        x: item.x,
        z: item.z,
        itemId: item.id,
        reason: 'SDK',
    })) as { success?: boolean; reason?: string; message?: string } | undefined;
    const reply = await click();
    if (reply?.success === false) {
        return { success: false, gained: 0, ...(isOwnKillLootBlockedResult(reply) ? { blockedOwn: true } : {}) };
    }
    const timeoutTicks = opts.timeoutTicks ?? 12;
    const tile = () => {
        const p = s.sdk.getState()?.player;
        return p ? `${p.worldX},${p.worldZ}` : '';
    };
    let at = tile(), lastStep = opts.walkTicks === undefined ? 0 : s.tick(), lastClick = lastStep;
    const stoodStill = () => {
        if (opts.walkTicks === undefined) return false;
        const here = tile(), now = s.tick();
        if (here !== at) {
            at = here;
            lastStep = now;
        }
        if (now - lastStep >= timeoutTicks) return true;
        if (now - Math.max(lastStep, lastClick) >= PICKUP_RESEND_TICKS) {
            lastClick = now;
            void click();
        }
        return false;
    };
    const inView = () => {
        const p = s.sdk.getState()?.player;
        return opts.walkTicks === undefined || !p
            || Math.max(Math.abs(p.worldX - item.x), Math.abs(p.worldZ - item.z)) <= GROUND_ITEM_VIEW;
    };
    await waitUntil(
        s as TickSource,
        () =>
            countInv(item.id) > before
            || !!opts.stop?.()
            || (inView() && !(s.sdk.getState()?.groundItems ?? []).some(g => g.id === item.id && g.x === item.x && g.z === item.z))
            || stoodStill(),
        { timeoutTicks: Math.max(timeoutTicks, opts.walkTicks ?? 0) },
    );
    const gained = Math.max(0, countInv(item.id) - before);
    return { success: gained > 0, gained };
}

/** The rune workers price each next leg from a bank snapshot. Never accept an open interface alone. */
export async function openObservedRuneBank(s: CombatSession, stage: string, stop: () => boolean): Promise<void> {
    if (stop()) throw Error(`stopped at ${stage}`);
    const result = await ensureBankOpen(s as FastBankSession, { requireObservation: true, timeoutTicks: 15, stop });
    if (!result.ok || !s.bankObservation?.() || !s.sdk.getState()?.bank?.isOpen) {
        throw Error(`bank observation unavailable at ${stage}`);
    }
}

/** Deposit a rune kit in verified batches. Keep the stop check between batches and the debit/credit checks. */
export async function depositRunePack(s: CombatSession, stop: () => boolean): Promise<void> {
    if (canUseFastBankDirect(s)) {
        const ids = [...new Set(s.sdk.getInventory().map(item => item.id))];
        for (let i = 0; i < ids.length && !stop(); i += BANK_BATCH_MAX) {
            const group = ids.slice(i, i + BANK_BATCH_MAX);
            await depositPack(s as Session, item => !group.includes(item.id));
        }
        return;
    }
    for (const item of [...s.sdk.getInventory()]) {
        if (stop()) return;
        if (s.sdk.getInventory().some(i => i.id === item.id)) await depositObserved(s as Session, item);
    }
}

export async function ensureBankOpenFast(s: CombatSession): Promise<{ ok: boolean; opened: boolean; message?: string }> {
    if (canUseFastBankDirect(s)) {
        return ensureBankOpen(s as unknown as FastBankSession);
    }
    if (s.sdk?.getState?.()?.bank?.isOpen) return { ok: true, opened: false };
    const r = await s.bot.openBank();
    return { ok: r?.success !== false, opened: r?.success !== false, message: r?.message };
}

/**
 * Withdraws `requests` using 5/tick `withdrawBatchFast` when direct bank actions are available,
 * falling back to `s.bot.withdrawItem` on legacy mock sessions.
 */
export async function withdrawFastOrBot(
    s: CombatSession,
    requests: readonly { id: number; amount: number }[],
    options: { timeoutTicks?: number } = {},
): Promise<{ ok: boolean; withdrawn: Record<number, number>; ticks: number; missing?: number }> {
    const valid = requests.filter(r => r.amount === -1 || r.amount > 0);
    if (!valid.length) return { ok: true, withdrawn: {}, ticks: 0 };

    if (canUseFastBankDirect(s)) {
        const bankRows: { id: number; count: number }[] = s.sdk?.getState?.()?.bank?.items ?? [];
        const normalized = valid.map(req => {
            const row = bankRows.find(b => b.id === req.id && b.count > 0);
            return row && (req.amount === -1 || req.amount >= row.count) ? { id: req.id, amount: -1 } : req;
        });
        return withdrawBatchFast(
            s as unknown as FastBankSession,
            normalized,
            (pred, ticks) => waitUntil(s as TickSource, pred, { timeoutTicks: ticks }),
            options,
        );
    }

    const nowTick = () => (typeof s.tick === 'function' ? s.tick() : 0);
    const start = nowTick();
    const withdrawn: Record<number, number> = {};
    const countInv = (id: number) => countById(s.sdk.getInventory(), id);
    const hasTick = typeof s.onTick === 'function' && typeof s.tick === 'function';
    for (const req of valid) {
        const rows = s.sdk?.getState?.()?.bank?.items ?? (s.sdk as any)?.getBankItems?.() ?? s.bankObservation?.()?.items ?? [];
        const row = rows.find((i: any) => i.id === req.id && i.count > 0);
        if (!row) return { ok: false, withdrawn, ticks: nowTick() - start, missing: req.id };
        const before = countInv(req.id);
        const take = req.amount === -1 ? row.count : Math.min(req.amount, row.count);
        const r = await s.bot.withdrawItem(row as any, take, { asNote: false });
        if (r && r.success === false) return { ok: false, withdrawn, ticks: nowTick() - start };
        if (hasTick && countInv(req.id) < before + take) {
            await waitUntil(s as TickSource, () => countInv(req.id) >= before + take, { timeoutTicks: options.timeoutTicks ?? 8 });
        }
        withdrawn[req.id] = (withdrawn[req.id] ?? 0) + Math.max(0, countInv(req.id) - before);
    }
    return { ok: true, withdrawn, ticks: nowTick() - start };
}

/**
 * Deposits `requests` using 5/tick `depositBatchFast` when direct bank actions are available,
 * falling back to `s.bot.depositItem` on legacy mock sessions.
 */
export async function depositFastOrBot(
    s: CombatSession,
    requests: readonly { id: number; amount?: number }[],
    options: { timeoutTicks?: number } = {},
): Promise<{ ok: boolean; deposited: Record<number, number>; ticks: number }> {
    const valid = requests.filter(r => r.amount === undefined || r.amount === -1 || r.amount > 0);
    if (!valid.length) return { ok: true, deposited: {}, ticks: 0 };

    if (canUseFastBankDirect(s)) {
        return depositBatchFast(
            s as unknown as FastBankSession,
            valid,
            (pred, ticks) => waitUntil(s as TickSource, pred, { timeoutTicks: ticks }),
            options,
        );
    }

    const nowTick = () => (typeof s.tick === 'function' ? s.tick() : 0);
    const start = nowTick();
    const deposited: Record<number, number> = {};
    const countInv = (id: number) => countById(s.sdk.getInventory(), id);
    const hasTick = typeof s.onTick === 'function' && typeof s.tick === 'function';
    for (const req of valid) {
        const row = s.sdk.getInventory().find(i => i.id === req.id);
        if (!row) continue;
        const before = countInv(req.id);
        const amount = req.amount ?? -1;
        const r = await s.bot.depositItem(row, amount);
        if (r && r.success === false) return { ok: false, deposited, ticks: nowTick() - start };
        const expectedAfter = amount === -1 ? 0 : Math.max(0, before - amount);
        if (hasTick && countInv(req.id) > expectedAfter) {
            await waitUntil(s as TickSource, () => countInv(req.id) <= expectedAfter, { timeoutTicks: options.timeoutTicks ?? 8 });
        }
        deposited[req.id] = (deposited[req.id] ?? 0) + Math.max(0, before - countInv(req.id));
    }
    return { ok: true, deposited, ticks: nowTick() - start };
}

export function resolveSelfSlot(st: any, client?: any): number | undefined {
    if (Number.isInteger(client?.selfSlot)) return client.selfSlot;
    if (typeof st?.player?.index === 'number' && st.player.index >= 0) return st.player.index;
    return undefined;
}

export function isNpcTargetingMe(st: any, npc: any, selfSlot?: number): boolean {
    if (!npc) return false;
    const resolvedSelf = selfSlot ?? resolveSelfSlot(st);
    if (npc.targetType === 'player') {
        return Number.isInteger(resolvedSelf) && npc.targetIndex === resolvedSelf;
    }
    if (npc.combatTargetType === 'player') {
        return Number.isInteger(resolvedSelf) && npc.combatTargetIndex === resolvedSelf;
    }
    return Number.isInteger(resolvedSelf) && npc.targetIndex === 32768 + (resolvedSelf as number);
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
    if (!Array.isArray(st?.nearbyPlayers) || !st.nearbyPlayers.length) return false;
    return st.nearbyPlayers.some(
        (p: any) =>
            (!Number.isInteger(resolvedSelf) || p?.index !== resolvedSelf)
            && p?.combat?.targetType === 'npc'
            && p.combat.targetIndex === npc.index,
    );
}

export type NoTargetReason = 'none-in-view' | 'other-player' | 'dying' | 'retry-later' | 'out-of-reach';
/** Why a tick has no target: the reason of the target NPC that came closest to a pick. */
export function noTargetReason(npcs: readonly { hp?: number | null; reachable?: boolean; distance: number; taken: boolean; failed: boolean }[]): NoTargetReason {
    const live = npcs.filter(n => n.hp !== 0);
    if (!live.length) return npcs.length ? 'dying' : 'none-in-view';
    const free = live.filter(n => !n.taken);
    if (!free.length) return 'other-player';
    return free.some(n => n.failed) ? 'retry-later' : 'out-of-reach';
}

export const GLOBAL_COMBAT_STACKABLE_IDS: readonly number[] = [
    563, 561, 564, 560, 565, 562, 556, 555, 554, 557, // Law, Nature, Cosmic, Death, Blood, Chaos, Air, Water, Fire, Earth
    995, 314, // Coins, Feather
    892, 890, 888, 886, 884, 882, // Rune..Bronze arrows
    830, 829, 443, // RDT Rune javelin, Adamant javelin, noted Silver ore
];
export const GLOBAL_COMBAT_STACKABLE_SET: ReadonlySet<number> = new Set(GLOBAL_COMBAT_STACKABLE_IDS);

export const RDT_LOOT_IDS: readonly number[] = [
    2366, 1149, 1249, 1247, 1201, 1319, 1373, 1185, 2363, 1615, // Shield left half, D med, D spear, Rune spear/kite/2h/baxe/sq, Runite bar, Dragonstone
    985, 987, 1617, 1619, 1621, 1623, 1452, 1462, 830, 829, 443, // Half keys, Uncut gems, Chaos/Nature talisman, RDT javelins/ore
];
export const RDT_LOOT_SET: ReadonlySet<number> = new Set(RDT_LOOT_IDS);

export const GLOBAL_COMBAT_NONSTACKABLE_IDS: readonly number[] = [
    ...RDT_LOOT_IDS.filter(id => !GLOBAL_COMBAT_STACKABLE_SET.has(id)),
    207, 257, 209, 211, 213, 215, 217, 219, 2485, // Ranarr..Torstol herbs
    225, 231, 1444, 536, // Limpwurt root, Snape grass, Water talisman, Dragon bones
];
export const GLOBAL_COMBAT_NONSTACKABLE_SET: ReadonlySet<number> = new Set(GLOBAL_COMBAT_NONSTACKABLE_IDS);
export const GLOBAL_COMBAT_LOOT_IDS: ReadonlySet<number> = new Set([
    ...GLOBAL_COMBAT_STACKABLE_IDS,
    ...GLOBAL_COMBAT_NONSTACKABLE_IDS,
]);

export function combatLootPriority(
    item: { id: number; count?: number; distance?: number },
    inv: readonly { id: number; count: number }[] | undefined,
    tables?: LootTables,
    maxNewNonStackableInv = 26,
): number {
    const rows = Array.isArray(inv) ? inv : [];
    const invLen = rows.length;
    const heldStack = rows.some(i => i.id === item.id && i.count > 0);
    const count = Math.max(1, item.count ?? 1);
    const val = tables ? pileValue({ id: item.id, count }, tables) : 0;
    const wanted = tables?.wanted(item.id) ?? false;

    if (RDT_LOOT_SET.has(item.id) || val >= 2000) {
        if (GLOBAL_COMBAT_STACKABLE_SET.has(item.id)) {
            if (heldStack || invLen < 28) return 3;
            return 0;
        }
        if (invLen < 28) return 3;
        return 0;
    }
    if (GLOBAL_COMBAT_STACKABLE_SET.has(item.id)) {
        if (!heldStack && invLen >= 27) return 0;
        if ((item.id === 995 || item.id === 314) && count < 5 && !wanted && val < 25) return 0;
        return 1;
    }
    if (GLOBAL_COMBAT_NONSTACKABLE_SET.has(item.id) || wanted || (tables && unitValue(item.id, tables) >= 500)) {
        if (invLen < maxNewNonStackableInv) return 1;
    }
    return 0;
}

export function safeSharedLootTables(): LootTables | undefined {
    try {
        return sharedLootTables();
    } catch {
        return undefined;
    }
}

export async function rechargeCombatAltarIfLow(
    s: CombatSession,
    opts: {
        threshold?: number;
        maxCost?: number;
        /** The altars to choose from. Default: all of them, with a route search for each near one. */
        altars?: RechargePrayerOptions['altars'];
        destination?: RechargePrayerOptions['destination'];
        noSpells?: boolean;
        legTimeoutTicks?: number;
        deadlineMs?: number;
        stop?: () => boolean;
        skip?: boolean;
        label?: string;
    } = {},
    deps: { recharge?: typeof rechargePrayerNearest; world?: typeof getWorld } = {},
): Promise<boolean> {
    if (opts.skip || opts.stop?.() || typeof s.direct !== 'function' || typeof s.onTick !== 'function') return false;
    const st = s.sdk.getState();
    const p = st?.player;
    if (!p || p.level !== 0 || p.worldZ >= 6400) return false;
    const praySk = s.sdk.getSkill?.('Prayer');
    const base = praySk?.baseLevel ?? st?.prayers?.prayerLevel ?? 1;
    const points = st?.prayers?.prayerPoints ?? praySk?.level ?? 0;
    if (!Number.isFinite(base) || base <= 1) return false;
    const threshold = opts.threshold ?? 0.7;
    if (points >= Math.floor(base * threshold)) return false;
    if (opts.stop?.()) return false;
    const maxCost = opts.maxCost ?? 60;
    const longWalk = !Number.isFinite(maxCost) || maxCost > 80;
    const legTimeoutTicks = opts.legTimeoutTicks ?? (longWalk ? undefined : 80);
    const deadlineMs = opts.deadlineMs ?? (longWalk ? 12_000 : 8_000);
    // The altar trip can bank, walk and pray for tens of ticks; a stop seen on any tick aborts it.
    const ac = opts.stop ? new AbortController() : undefined;
    const off = ac ? s.onTick(() => { if (!ac.signal.aborted && opts.stop?.()) ac.abort('stopped'); }) : undefined;
    try {
        const world = await (deps.world ?? getWorld)();
        if (ac?.signal.aborted) return false;
        const res = await (deps.recharge ?? rechargePrayerNearest)(s as any, world, {
            minMissing: Math.max(1, base - points),
            ...(Number.isFinite(maxCost) ? { maxCost } : {}),
            ...(opts.altars ? { altars: opts.altars } : {}),
            ...(opts.destination ? { destination: opts.destination } : {}),
            ...(opts.noSpells ? { noSpells: true } : {}),
            ...(legTimeoutTicks !== undefined ? { legTimeoutTicks } : {}),
            signal: ac?.signal,
            routeOpts: { deadline: performance.now() + deadlineMs },
            endLevel: 0,
        });
        if (res.ok && res.after > res.before) {
            console.log(`PRAYER_ALTAR_RECHARGE ${JSON.stringify({ label: opts.label ?? 'combat', altar: res.altar?.name ?? 'altar', before: res.before, after: res.after, base })}`);
            return true;
        }
    } catch {
        // Non-fatal: combat banking continues normally if no altar route is available.
    } finally {
        off?.();
    }
    return false;
}
