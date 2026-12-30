// Eat guard: eats plain food when Hitpoints are low and damage arrives, in each session.
//
// The guard must never eat an item that a script needs for another purpose. Four rules give that:
// - It eats only the cooked fish of PLAIN_FOOD, and only by the Eat option. It never eats a pie, a cake, bread, cheese,
//   a fruit, a stew or a drink: those are ingredients and quest items.
// - A quest session has no guard. Family Crest and Death Plateau take cooked fish from the inventory
//   (quest_crest/scripts/crest_caleb.rs2, quest_death/scripts/death_sherpa.rs2), so a fish is a quest item there.
//   The quest library, the quest sweep and each other quest script hold the guard for the whole session
//   (scripts/generated/quest-lib.ts, scripts/quest-sweep.ts), and bot.ts starts no guard for a script with `quest`
//   in its file name (noGuardScript). The quest sustain eats there, with the reserve rules of the quest.
// - It sends an eat only while damage arrives: Hitpoints fell in the last `calmTicks` ticks. An account that stands
//   with low Hitpoints and takes no damage keeps its food, which can be cargo, and no window closes.
// - It eats only in a session whose script has sent an attack. A cook, a courier and a trader carry cooked fish as
//   product or cargo and send no attack (scripts/cook-food.ts counts each cooked fish), so the guard eats nothing there.
//   The microbot scripts fight and count each piece of their food (scripts/microbot-c-clue-guardian.ts knownRotDelta):
//   bot.ts starts no guard for a script with `microbot` in its file name.
//
// An item click is refused while the player is delayed (engine OpHeldHandler.ts, player.delayed). An accepted click
// clears the pending interaction, closes every open window and clears the weak queue, which holds a skill batch
// (OpHeldHandler.ts clearPendingAction; Player.ts clearPendingAction, closeModal). At the eat level the guard
// therefore eats only while no window is open and no interaction that is not an attack is pending. At the urgent
// level a window or an interaction does not stop the eat. After an eat during an attack, the guard sends the same
// attack again in the same tick.
//
// Normal food cannot be eaten again for 3 ticks (consume.rs2 player_consume_item, %eat_delay). The guard sends at
// most one eat in 3 ticks. The server gives no reply to a refused eat: an eat that removed no item after 3 ticks
// counts as refused, and the guard sends the next one.
//
// The server reads 5 inputs of one player in a tick (engine ClientGameProtCategory.USER_EVENT). The guard counts the
// inputs of the tick, and waits one tick when its eat and its attack do not fit.
//
// A script that sends its own eat input chooses when to eat: from then on the guard sends nothing in that session.
// The server would refuse a script eat in the 2 ticks after an eat of the guard, and a script that checks its eat
// then reads a failure. The guard holds such an input and sends it when the food delay ends.
// A quest sustain (sustain.ts startQuestSustain) and the PK fight loop (scripts/pk.ts) hold the guard from start to
// stop.

import { basename } from 'node:path';
import { hasLazyOwnGetter } from './own-hitsplats';
import { attackTarget, IDLE_TICKS, NEUTRAL } from './prayer-guard';
import { allFoodIds, defaultEatAt, registerSessionEater, selectComboFood, selectQuestFood } from './sustain';
import { isAnyWindowOpen } from './windows';

export interface EatGuardSession {
    sdk: { getState(): any };
    tick(): number;
    onTick(cb: () => void): () => void;
    direct(action: { type: string; [k: string]: unknown }): Promise<unknown>;
    client?: unknown;
    ended?: Promise<unknown>;
}

type Level = number | ((maxHp: number) => number);

// The food the guard eats by default: cooked fish that heal and do nothing more (consume_normal.dbrow), in one bite.
// packages/core/test/eat-guard-content.test.ts checks each id against the pinned content.
export const PLAIN_FOOD: readonly number[] = [
    315, // shrimp
    319, // anchovies
    325, // sardine
    329, // salmon
    333, // trout
    339, // cod
    347, // herring
    351, // pike
    355, // mackerel
    361, // tuna
    365, // bass
    373, // swordfish
    379, // lobster
    385, // shark
];

/** Food that the default eat guard eats. A session with a Hitpoints floor asks sessionFeeds (hp-floor.ts). */
export function hasPlainFood(inventory: readonly ({ id: number } | null | undefined)[]): boolean {
    return inventory.some(item => item && PLAIN_FOOD.includes(item.id));
}

// True for a script that gets no eat guard, by its file name: a quest script, where a fish can be a quest item, and
// a microbot script, which counts each piece of its food.
export const noGuardScript = (script: string): boolean => /quest|microbot/i.test(basename(script));

export interface EatGuardOptions {
    // Item ids the guard can eat. Default: PLAIN_FOOD.
    food?: readonly number[];
    // Optional zero-delay combo foods (e.g. cooked karambwan 3144) stacked in the same tick at or below comboAt.
    comboFood?: readonly number[];
    // Combo-eat threshold (default: urgentAt when comboFood is configured).
    comboAt?: Level;
    // Eat at this Hitpoints level or below. Default: sustain.ts defaultEatAt.
    eatAt?: Level;
    // At this level or below, an open window or a pending interaction does not stop the eat. Default: half of the
    // eat level.
    urgentAt?: Level;
    // For each item id, the count the guard never eats: a quest ingredient or cargo.
    reserved?: () => Readonly<Record<number, number>>;
    // Ticks after the last fall of Hitpoints in which the guard eats.
    calmTicks?: number;
    // false: eat also in a session whose script has sent no attack. Default true.
    fightOnly?: boolean;
    // Receives one EAT_GUARD line with the counts when the guard stops. `fought` is true when the script sent an
    // attack. `held` is true when an eater of the script held the guard at that time.
    log?: (line: string) => void;
}

// eats: eats the server took. urgent: eats at the urgent level. holds: ticks at the eat level with a window or an
// interaction in the way. waits: ticks with no room for the inputs. refused: eats the server did not take.
// resends: attacks sent again. late: script eats sent late, after the food delay. healed: Hitpoints the eats gave.
export interface EatGuardStats { eats: number; urgent: number; holds: number; waits: number; refused: number; resends: number; late: number; healed: number; yielded: boolean }

const EAT_TICKS = 3;
const MAX_INPUTS = 5;

type Action = { type: string; [k: string]: unknown };
type Pending = { kind: 'none' } | { kind: 'attack'; action: Action } | { kind: 'other'; still: number };

export function startEatGuard(s: EatGuardSession, o: EatGuardOptions = {}) {
    const calm = o.calmTicks ?? 100;
    if (!Number.isSafeInteger(calm) || calm < 1) throw new Error('eat guard: calmTicks must be 1 or more');
    // The food table is read here, at login: the read must not run inside a tick.
    const food = o.food ?? PLAIN_FOOD;
    // A script eats what it chooses: each item that heals counts as the food of a script's own eat input.
    const edible = allFoodIds();
    const stats: EatGuardStats = { eats: 0, urgent: 0, holds: 0, waits: 0, refused: 0, resends: 0, late: 0, healed: 0, yielded: false };
    const own = new WeakSet<object>();
    const fightOnly = o.fightOnly ?? true;
    let stopped = false, fought = false, holders = 0, holdGeneration = 0, ateAt = -Infinity, damageAt = -Infinity, inputsAt = -Infinity, inputs = 0;
    let pending: Pending = { kind: 'none' };
    let lastHp: number | undefined, hpFirst: number | undefined, hpMin: number | undefined;
    let lastX = NaN, lastZ = NaN, lastLevel = NaN, hpIdx = -1;
        let sent: { id: number; before: number; comboId?: number; comboBefore?: number; hp: number; at: number } | null = null;
    let lateEat: { action: Action; id: number } | null = null;

    const count = (st: any, id: number): number => {
        const inv = st?.inventory;
        if (!inv) return 0;
        let n = 0;
        for (let i = 0; i < inv.length; i++) if (inv[i].id === id) n += inv[i].count;
        return n;
    };
    const level = (v: Level, max: number): number => typeof v === 'function' ? v(max) : v;

    const slotItem = (slot: unknown): any => (s.sdk.getState()?.inventory ?? []).find((i: any) => i.slot === slot);
    // The food of a script's eat input, null for every other input. The eat inputs of a holder are not a script's own
    // eater, and neither are the eats of the session's HP floor (hp-floor.ts, reason 'hp-floor').
    const scriptEat = (a: Action): { id: number } | null => {
        if (a.type !== 'useInventoryItem' || own.has(a) || holders > 0 || a.reason === 'hp-floor') return null;
        const item = slotItem(a.slot);
        const op = item?.optionsWithIndex?.find((v: any) => v.opIndex === a.optionIndex);
        return item && edible.has(item.id) && op && /^(eat|drink)$/i.test(op.text) ? item : null;
    };

    // Every input of the session passes here before the client sends it.
    const note = (action: unknown) => {
        const a = action as Action | null;
        if (stopped || !a || typeof a !== 'object') return;
        const now = s.tick();
        if (inputsAt !== now) { inputsAt = now; inputs = 0; }
        inputs++;
        if (own.has(a)) return;
        if (a.type === 'useInventoryItem') { if (scriptEat(a)) stats.yielded = true; return; }
        if (NEUTRAL.has(a.type) || a.type === 'togglePrayer') return;
        if (a.type === 'walkTo') { pending = { kind: 'none' }; return; }
        if ((a.type === 'interactNpc' || a.type === 'interactPlayer') && attackTarget(a, s.sdk.getState())) { fought = true; pending = { kind: 'attack', action: { ...a } }; return; }
        // A combat spell on a target is an attack of the script too.
        if (a.type === 'spellOnNpc' || a.type === 'spellOnPlayer') fought = true;
        pending = { kind: 'other', still: 0 };
    };

    const client = s.client as { executeBotAction?: (action: unknown) => unknown } | undefined;
    const original = client?.executeBotAction;
    const observer = typeof original === 'function' ? function (this: unknown, action: unknown) {
        const a = action as Action | null, since = s.tick() - ateAt;
        const eaten = !stopped && a && typeof a === 'object' && since > 0 && since < EAT_TICKS ? scriptEat(a) : null;
        if (a && eaten) {
            stats.yielded = true; stats.late++; lateEat = { action: { ...a }, id: eaten.id };
            return { success: true, message: 'Eat held for the food delay' };
        }
        note(action);
        return original.call(this, action);
    } : undefined;
    if (client && observer) client.executeBotAction = observer;

    // Sent in the tick callback, in order: the server reads the inputs of one tick in the order they arrive.
    const send = (a: Action) => { own.add(a); try { void Promise.resolve(s.direct(a)).catch(() => {}); } catch { /* session ended */ } };

    const off = s.onTick(() => {
        if (stopped) return;
        const now = s.tick();
        if (inputsAt !== now) { inputsAt = now; inputs = 0; }
        // A late eat is sent only while its slot still holds the same food.
        if (lateEat && now - ateAt >= EAT_TICKS) { if (slotItem(lateEat.action.slot)?.id === lateEat.id) send(lateEat.action); lateEat = null; }
        const st = s.sdk.getState(), p = st?.player;
        if (!p || p.isDead) return;
        let hp: number | undefined;
        let max: number | undefined;
        if (hasLazyOwnGetter(st, 'skills') && Number.isFinite(p.hp) && Number.isFinite(p.maxHp) && p.hp > 0 && p.maxHp > 0) {
            hp = p.hp;
            max = p.maxHp;
        } else {
            const skills = st.skills;
            let skill = hpIdx >= 0 && skills?.[hpIdx]?.name === 'Hitpoints' ? skills[hpIdx] : undefined;
            if (!skill && skills) {
                for (let i = 0; i < skills.length; i++) if (skills[i]?.name === 'Hitpoints') { hpIdx = i; skill = skills[i]; break; }
            }
            hp = skill?.level;
            max = skill?.baseLevel;
        }
        if (typeof hp !== 'number' || typeof max !== 'number' || !Number.isFinite(hp) || !Number.isFinite(max) || hp <= 0 || max <= 0) return;

        // An interaction that is not an attack ends when the player has stood idle for IDLE_TICKS ticks.
        if (pending.kind === 'other') {
            pending.still = p.worldX === lastX && p.worldZ === lastZ && p.level === lastLevel && (p.animId ?? -1) === -1 ? pending.still + 1 : 0;
            if (pending.still >= IDLE_TICKS) pending = { kind: 'none' };
        }
        lastX = p.worldX; lastZ = p.worldZ; lastLevel = p.level;

        if (lastHp !== undefined && hp < lastHp) damageAt = now;
        lastHp = hp; hpFirst ??= hp; hpMin = Math.min(hpMin ?? hp, hp);

        if (sent) {
            const primaryDone = count(st, sent.id) < sent.before;
            const comboDone = sent.comboId === undefined || count(st, sent.comboId) < sent.comboBefore!;
            if (primaryDone && comboDone) { stats.eats += sent.comboId !== undefined ? 2 : 1; stats.healed += Math.max(0, hp - sent.hp); sent = null; }
            else if (now - sent.at >= EAT_TICKS) {
                if (primaryDone) { stats.eats++; stats.healed += Math.max(0, hp - sent.hp); stats.refused++; }
                else stats.refused++;
                sent = null;
            }
        }
        if (stats.yielded || holders > 0 || sent || now - ateAt < EAT_TICKS) return;

        // A worker raises the level of its session for a camp with several attackers (eatAtHp).
        const eatLevel = Math.max(level(o.eatAt ?? defaultEatAt, max), (s as { eatAtHp?: number }).eatAtHp ?? 0);
        if (hp > eatLevel) return;
        const urgentLevel = o.urgentAt === undefined ? Math.floor(eatLevel / 2) : level(o.urgentAt, max);
        const urgent = hp <= urgentLevel;
        if (fightOnly && !fought) return;
        if (now - damageAt > calm) return;
        const reserved = o.reserved?.();
        const comboLevel = o.comboAt === undefined ? urgentLevel : level(o.comboAt, max);
        const comboChoice = o.comboFood?.length && hp <= comboLevel
            ? selectComboFood(st, { food, comboFood: o.comboFood, eatAt: eatLevel, comboAt: comboLevel, reserved })
            : null;
        const choice = comboChoice?.primary ?? selectQuestFood(st, { food, eatAt: eatLevel, reserved });
        if (!choice || !/^eat$/i.test(choice.item.optionsWithIndex?.find(v => v.opIndex === choice.opIndex)?.text ?? '')) return;
        const validCombo = comboChoice && /^eat$/i.test(comboChoice.combo.item.optionsWithIndex?.find(v => v.opIndex === comboChoice.combo.opIndex)?.text ?? '')
            ? comboChoice.combo : null;
        const windows = isAnyWindowOpen(st);
        if (!urgent && (windows || pending.kind === 'other')) { stats.holds++; return; }
        if (pending.kind === 'attack' && !attackTarget(pending.action, st)) pending = { kind: 'none' };
        const attack = pending.kind === 'attack' ? pending.action : null;
        const useCombo = !!validCombo && inputs + (attack ? 3 : 2) <= MAX_INPUTS;
        if (inputs + (useCombo ? 2 : 1) + (attack ? 1 : 0) > MAX_INPUTS) { stats.waits++; return; }

        send({ type: 'useInventoryItem', slot: choice.item.slot, optionIndex: choice.opIndex, reason: 'SDK' });
        if (useCombo) send({ type: 'useInventoryItem', slot: validCombo!.item.slot, optionIndex: validCombo!.opIndex, reason: 'SDK' });
        sent = {
            id: choice.item.id, before: count(st, choice.item.id),
            ...(useCombo ? { comboId: validCombo!.item.id, comboBefore: count(st, validCombo!.item.id) } : {}),
            hp, at: now,
        };
        ateAt = now;
        if (urgent) stats.urgent++;
        // The eat cleared every interaction: one that is not an attack is the script's to send again.
        if (attack) { send({ ...attack }); stats.resends++; } else pending = { kind: 'none' };
    });

    const stop = () => {
        if (stopped) return;
        stopped = true;
        off();
        o.log?.(`EAT_GUARD ${JSON.stringify({ ...stats, fought, held: holders > 0, hp: [hpFirst, hpMin, lastHp] })}`);
        if (client && observer && client.executeBotAction === observer) client.executeBotAction = original;
    };
    // For an eater with checks of its own (sustain.ts startQuestSustain): the guard sends nothing until the release.
    // `ateAt` is the tick of the guard's last eat, so the holder can wait for the food delay.
    const hold = () => {
        holders++;
        let held = true;
        const generation = holdGeneration;
        return { ateAt, release: () => { if (held) { held = false; if (generation === holdGeneration) holders--; } } };
    };
    // Ends every hold at once, as a fresh login would: a quest worker holds the guard with no release (quest/sweep.ts),
    // and a session that goes on into a stage with no quest needs its guard back. A release of an older hold after
    // this changes nothing. The guard also yields no more: the script that ate on its own ended with its stage. Without
    // this a route run left its Slayer stage to the HP floor, and the player fled from two blue dragons at 26 of 99 HP.
    const restore = () => { holders = 0; holdGeneration++; stats.yielded = false; };
    registerSessionEater(s.sdk, hold, restore);
    void s.ended?.then(stop);
    return { stop, hold, restore, stats: () => ({ ...stats }), note };
}
