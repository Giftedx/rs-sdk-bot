// Protection for a long melee hunt at the lowest point cost.
//
// The server adds the drain of each active prayer on every tick, from the tick that turns it on (skill_prayer/scripts/
// prayer.rs2 prayer_drain), so a prayer that is off costs nothing and one that is on costs the same with and without a
// flick. A melee NPC reads the protection prayer only on the tick of its attack (skill_combat/scripts/npc/
// npc_combat_melee.rs2 playerhit_n_melee), and attacks each `attackrate` ticks. The pulse has the prayer on for that tick
// and off for the others: 99 points last about 2,000 ticks against 495 with the prayer always on.
//
// The engine reads the client's inputs, then moves the NPCs, then runs the player's timers. A button that goes out in the
// view of tick T works in tick T + 1.
//
// The boost is a Strength prayer for the account's own swings: the server rolls the damage on the tick of the swing, so one
// tick in four is enough (12 of the 60 drain a point, 5 swings). The splat comes with the NPC's turn of the next tick
// (player_melee.rs2 npc_queue, World.ts processNpcs before processPlayers), so a swing is one tick older than its splat.
// The caller gives the boost the points that the protection leaves over.
import { PROTECT } from './choice';

/** An NPC that does not attack for this many ticks after its next attack is due has given up or cannot reach the player. */
export const PULSE_OVERDUE_TICKS = 12;
/** An NPC with this max hit keeps the prayer on: an attack one tick early (Arrg hits after 3, 4 or 5 ticks) costs 4 fish or
 *  more, and the prayer between two attacks costs less than a point. */
export const HARD_HIT = 25;
/** After a lost button, no reader counts on the pulse for the time of two attacks. */
export const LOST_COVER_TICKS = 8;
/** The most ticks that the prayer goes on before the attack, for a client whose inputs arrive late. */
export const PULSE_MAX_LEAD = 2;
/** After this many buttons in a row that work in the next tick, the prayer goes on one tick later again. The server also drops
 *  the buttons of a delayed player (a summon, a door), which looks like a late button until the delay ends. */
const PULSE_PROMPT_BUTTONS = 4;
/** This many attacks at a longer time than the learned one, and not longer than the param, correct a learned attack rate. */
const PULSE_SLOWER_ATTACKS = 3;
/** A button that the view does not show after this many ticks did not arrive. */
const PULSE_ECHO_TICKS = 2;

export interface PulseAttacker { index: number; id: number }
export interface PulseView {
    /** The live NPCs that have the player as their target. */
    attackers: readonly PulseAttacker[];
    /** The NPC in reach that the player attacks. It can hit back in the tick in which it takes the player as its target. */
    victim?: PulseAttacker;
    /** An attack on the player landed in this tick, with its damage (0 for a block). Poison is no attack. */
    hits: readonly { tick: number; damage: number }[];
    /** The NPCs in view that swing at the player in this tick (threats.ts swungNpcs), in reach or not. Without one, the hit
     *  goes by the attackers of this tick and the last one. */
    swung?: readonly number[];
    protectOn: boolean;
    points: number;
    dialogOpen: boolean;
    /** The server takes no button now, in the delay of a meal or a door. A prayer that stays off then is no late button. */
    held?: boolean;
}
export interface PulseOptions {
    /** Ticks between two attacks of an NPC type (param attackrate). */
    rate(npcId: number): number;
    /** The prayer stays on for the whole hunt: the NPC shoots or casts, and the server reads the prayer at another tick. */
    steady?: boolean;
    /** The prayer stays on for as long as this holds: the account has no Hitpoints left for a hit between two pulses. */
    careful?(): boolean;
    /** Keeps the protection prayer off while true unless `careful` holds. Boost prayers and hit tracking continue. */
    skipProtect?(): boolean;
}

export interface PulseStats { attacks: number; missed: number; damage: number; toggles: number; onTicks: number; ticks: number; lead: number }

/** Ticks that the boost waits for a swing that is due: the account walks to its target. */
export const BOOST_OVERDUE_TICKS = 2;

export interface PulseBoost {
    prayer: number;
    /** Ticks between two swings of the weapon. */
    speed(): number;
    /** The boost as the view shows it, a live target in reach, and an own hit or miss that landed in this tick. */
    view(): { on: boolean; engaged: boolean; swung: boolean };
    /** Whether the points allow it. */
    spare(points: number): boolean;
    /** A second prayer for the same swings, as Incredible Reflexes beside Ultimate Strength, with its own rule for the points. */
    second?: { prayer: number; on(): boolean; spare(points: number): boolean };
    /** Boost the first swing against a newly engaged target once the weapon cooldown has elapsed. Opt-in. */
    firstSwing?: boolean;
    /** Lower-drain prayer (e.g. Superhuman Strength) used on the same swings when `spare` is false. Opt-in. */
    fallback?: { prayer: number; on(): boolean; spare(points: number): boolean };
}

/** Decides for each tick whether the boost has to be on in the next tick. */
export function swingPulse(opts?: { firstSwing?: boolean }) {
    let last: number | undefined;
    let wasEngaged = false, firstDue: number | undefined;
    return {
        want(now: number, v: { engaged: boolean; swung: boolean; speed: number }): boolean {
            // A splat sooner than the weapon allows is the poison of the weapon.
            if (v.swung && (last === undefined || now - last >= v.speed)) {
                last = now;
                firstDue = undefined;
            }
            if (!v.engaged) {
                wasEngaged = false;
                firstDue = undefined;
                return false;
            }
            if (opts?.firstSwing && !wasEngaged && (last === undefined || now > last + v.speed - 1)) {
                firstDue = now + 1;
            }
            wasEngaged = true;
            const due = firstDue ?? (last === undefined ? undefined : last + v.speed - 1);
            if (due === undefined) return false;
            // The splat of a swing on the due tick is in the view of the tick after it. Without it the swing is still to come.
            return now + 1 === due || now > due && now + 1 - due <= BOOST_OVERDUE_TICKS;
        },
    };
}

/** Decides for each tick whether the protection prayer has to be on in the next tick. */
export function protectPulse(o: PulseOptions) {
    // The tick of the next attack for each attacker, and the tick from which an attacker without one is expected.
    const next = new Map<number, number>(), since = new Map<number, number>(), last = new Map<number, number>();
    const rates = new Map<number, number>();
    const stats: PulseStats = { attacks: 0, missed: 0, damage: 0, toggles: 0, onTicks: 0, ticks: 0, lead: 0 };
    let seen = -Infinity, misses = 0, asked = false, prompt = 0, slower = 0, askedAt: number | undefined;
    const rateOf = (id: number) => rates.get(id) ?? Math.max(1, o.rate(id));
    // A hit does not name its NPC. With more than one attacker it belongs to the one that is due, then to one without a
    // phase, then to the one that is overdue the longest. A wrong choice swaps two phases, and the prayer is on for both.
    const owner = (tick: number, attackers: readonly PulseAttacker[]): PulseAttacker | undefined =>
        attackers.find(a => next.get(a.index) === tick) ?? attackers.find(a => !next.has(a.index))
            ?? [...attackers].sort((a, b) => next.get(a.index)! - next.get(b.index)!)[0];
    const needs = (now: number, a: PulseAttacker): boolean => {
        const due = next.get(a.index);
        if (due === undefined) return now - since.get(a.index)! <= PULSE_OVERDUE_TICKS;
        return now + 1 >= due - stats.lead && now - due <= PULSE_OVERDUE_TICKS;
    };
    const decide = (now: number, v: PulseView): boolean => {
        stats.ticks++;
        if (v.protectOn) stats.onTicks++;
        if (v.protectOn && askedAt !== undefined) {
            prompt = now - askedAt <= 1 ? prompt + 1 : 0;
            askedAt = undefined;
            if (prompt >= PULSE_PROMPT_BUTTONS) { prompt = misses = 0; if (stats.lead > 0) stats.lead--; }
        }
        const { victim } = v;
        const attackers = victim && !v.attackers.some(a => a.index === victim.index) ? [...v.attackers, victim] : v.attackers;
        const gone = [...since.keys()].filter(index => !attackers.some(a => a.index === index));
        // Without swing data: the player can outrun an NPC in the tick of its attack, so its hit is not that of a new one.
        let parting = v.swung?.length ? 0 : gone.filter(index => !next.has(index) || next.get(index) === now).length;
        // The phases of several attackers can be swapped, so the ones that stay start again without a phase.
        if (gone.length && since.size > 1) { since.clear(); next.clear(); last.clear(); }
        for (const index of gone) { since.delete(index); next.delete(index); last.delete(index); }
        for (const a of attackers) if (!since.has(a.index)) since.set(a.index, now);
        const single = attackers.length === 1;
        for (const h of v.hits) {
            if (h.tick <= seen) continue;
            stats.attacks++;
            stats.damage += h.damage;
            // The player can outrun an NPC in the tick of its attack. That hit names no time for the NPCs that are in reach.
            const by = owner(h.tick, h.tick === now && v.swung?.length ? attackers.filter(a => v.swung!.includes(a.index)) : attackers);
            if (!by) continue;
            if (parting > 0 && since.get(by.index) === now) { parting--; continue; }
            const before = last.get(by.index);
            // The script of an NPC can attack sooner than its param. A hit of another NPC looks the same, but then the next
            // attacks come at the longer time again.
            const gap = before === undefined ? 0 : h.tick - before, rate = rateOf(by.id);
            if (single && gap >= 2 && gap < rate) { rates.set(by.id, gap); slower = 0; }
            else if (single && gap > rate && gap <= o.rate(by.id)) { if (++slower >= PULSE_SLOWER_ATTACKS) { rates.set(by.id, gap); slower = 0; } }
            else if (gap === rate) slower = 0;
            if (h.tick === now && !v.protectOn && next.has(by.index) && !o.skipProtect?.()) {
                stats.missed++;
                // Late only when the last tick asked for the prayer. An attack at another tick than expected has a new
                // phase, and an earlier button does not help it.
                if (asked && ++misses >= 2 && stats.lead < PULSE_MAX_LEAD) { stats.lead++; misses = 0; }
            }
            last.set(by.index, h.tick);
            next.set(by.index, h.tick + rateOf(by.id));
        }
        seen = Math.max(seen, ...v.hits.map(h => h.tick));
        if (v.points <= 0) return false;
        if (o.careful?.()) return true;
        if (o.skipProtect?.()) return false;
        return o.steady || attackers.some(a => needs(now, a));
    };
    return {
        stats: (): PulseStats => ({ ...stats }),
        want: (now: number, v: PulseView): boolean => {
            // `decide` reads what the last tick asked for before this tick replaces it.
            const on = decide(now, v);
            if (!on) askedAt = undefined;
            else if (v.held) askedAt = undefined;
            else if (!asked && !v.protectOn) askedAt = now;
            asked = on && !v.held;
            return on;
        },
        toggled(): void { stats.toggles++; },
    };
}

export interface ProtectPulseIO extends PulseOptions {
    tick(): number;
    view(): PulseView | null;
    toggle(prayer: number): unknown;
    /** Takes the prayers from the session's guard until its release (hold.ts). */
    hold(): { release(): void };
    prayer?: number;
    boost?: PulseBoost;
}

/**
 * The pulse of a fight loop. `tick` returns true when it sent a button: the button ends the attack, so the loop sends the
 * attack again. `release` turns the prayer off and gives the prayers back to the guard, before a walk or a trip.
 */
export function createProtectPulse(io: ProtectPulseIO) {
    const prayer = io.prayer ?? PROTECT.melee, pulse = protectPulse(io), swings = swingPulse({ firstSwing: io.boost?.firstSwing }), boost = io.boost;
    let hold: { release(): void } | undefined, boostTicks = 0;
    const sent = new Map<number, { on: boolean; at: number }>();
    const send = (index: number, on: boolean) => { sent.set(index, { on, at: io.tick() }); pulse.toggled(); void io.toggle(index); };
    // The view shows a button one or two ticks after it goes out. A second button in between would undo the first.
    const isOn = (index: number, shown: boolean) => {
        const s = sent.get(index);
        if (s && (shown === s.on || io.tick() - s.at >= PULSE_ECHO_TICKS)) sent.delete(index);
        return sent.get(index)?.on ?? shown;
    };
    return {
        stats: () => ({ ...pulse.stats(), boostTicks }),
        tick(): boolean {
            const v = io.view();
            if (!v) return false;
            hold ??= io.hold();
            let toggled = false;
            const on = isOn(prayer, v.protectOn), want = pulse.want(io.tick(), v);
            // A button closes an open window. Protection is worth that, and the end of it can wait.
            if (on !== want && !(v.dialogOpen && !want) && !(want && v.points <= 0)) {
                send(prayer, want);
                toggled = true;
            }
            if (boost) {
                const b = boost.view(), boosted = isOn(boost.prayer, b.on);
                const fb = boost.fallback, fbOn = fb ? isOn(fb.prayer, fb.on()) : false;
                if (b.on || fb?.on()) boostTicks++;
                const swingDue = swings.want(io.tick(), { ...b, speed: Math.max(1, boost.speed()) }) && v.points > 0;
                const due = swingDue && boost.spare(v.points);
                const fbDue = !due && swingDue && !!fb?.spare(v.points);
                if (boosted !== due && !v.dialogOpen) {
                    send(boost.prayer, due);
                    toggled = true;
                }
                if (fb && fbOn !== fbDue && !v.dialogOpen) {
                    send(fb.prayer, fbDue);
                    toggled = true;
                }
                const second = boost.second, also = due && !!second?.spare(v.points);
                if (second && isOn(second.prayer, second.on()) !== also && !v.dialogOpen) {
                    send(second.prayer, also);
                    toggled = true;
                }
            }
            return toggled;
        },
        /** `keepOn`: the guard has the same prayer to hold (protectSessionPrayer), so it stays on. */
        release(keepOn = false): boolean {
            if (!hold) return false;
            const v = io.view(), off = !keepOn && !!v && isOn(prayer, v.protectOn);
            if (off) send(prayer, false);
            const boosted = !!v && !!boost && isOn(boost.prayer, boost.view().on);
            if (boosted) send(boost.prayer, false);
            const fb = v && boost?.fallback && isOn(boost.fallback.prayer, boost.fallback.on()) ? boost.fallback : undefined;
            if (fb) send(fb.prayer, false);
            const second = v && boost?.second && isOn(boost.second.prayer, boost.second.on()) ? boost.second : undefined;
            if (second) send(second.prayer, false);
            hold.release();
            hold = undefined;
            return off || boosted || !!fb || !!second;
        },
    };
}
