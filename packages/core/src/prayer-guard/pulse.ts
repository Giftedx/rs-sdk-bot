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
import { PROTECT } from './choice';

/** An NPC that does not attack for this many ticks after its next attack is due has given up or cannot reach the player. */
export const PULSE_OVERDUE_TICKS = 12;
/** The most ticks that the prayer goes on before the attack, for a client whose inputs arrive late. */
export const PULSE_MAX_LEAD = 2;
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
    protectOn: boolean;
    points: number;
    dialogOpen: boolean;
}
export interface PulseOptions {
    /** Ticks between two attacks of an NPC type (param attackrate). */
    rate(npcId: number): number;
    /** The prayer stays on for the whole hunt: the NPC shoots or casts, and the server reads the prayer at another tick. */
    steady?: boolean;
}

export interface PulseStats { attacks: number; missed: number; damage: number; toggles: number; onTicks: number; ticks: number; lead: number }

/** Decides for each tick whether the protection prayer has to be on in the next tick. */
export function protectPulse(o: PulseOptions) {
    // The tick of the next attack for each attacker, and the tick from which an attacker without one is expected.
    const next = new Map<number, number>(), since = new Map<number, number>(), last = new Map<number, number>();
    const rates = new Map<number, number>();
    const stats: PulseStats = { attacks: 0, missed: 0, damage: 0, toggles: 0, onTicks: 0, ticks: 0, lead: 0 };
    let seen = -Infinity, misses = 0, asked = false;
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
        const { victim } = v;
        const attackers = victim && !v.attackers.some(a => a.index === victim.index) ? [...v.attackers, victim] : v.attackers;
        const gone = [...since.keys()].filter(index => !attackers.some(a => a.index === index));
        // The phases of several attackers can be swapped, so the ones that stay start again without a phase.
        if (gone.length && since.size > 1) { since.clear(); next.clear(); last.clear(); }
        for (const index of gone) { since.delete(index); next.delete(index); last.delete(index); }
        for (const a of attackers) if (!since.has(a.index)) since.set(a.index, now);
        const single = attackers.length === 1;
        for (const h of v.hits) {
            if (h.tick <= seen) continue;
            stats.attacks++;
            stats.damage += h.damage;
            const by = owner(h.tick, attackers);
            if (!by) continue;
            const before = last.get(by.index);
            // The script of an NPC can attack sooner than its param.
            if (single && before !== undefined && h.tick - before >= 2 && h.tick - before < rateOf(by.id)) rates.set(by.id, h.tick - before);
            if (h.tick === now && !v.protectOn && next.has(by.index)) {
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
        return o.steady || attackers.some(a => needs(now, a));
    };
    return {
        stats: (): PulseStats => ({ ...stats }),
        // `decide` reads what the last tick asked for before this tick replaces it.
        want: (now: number, v: PulseView): boolean => (asked = decide(now, v)),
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
}

/**
 * The pulse of a fight loop. `tick` returns true when it sent a button: the button ends the attack, so the loop sends the
 * attack again. `release` turns the prayer off and gives the prayers back to the guard, before a walk or a trip.
 */
export function createProtectPulse(io: ProtectPulseIO) {
    const prayer = io.prayer ?? PROTECT.melee, pulse = protectPulse(io);
    let hold: { release(): void } | undefined, sent: { on: boolean; at: number } | undefined;
    const send = (on: boolean) => { sent = { on, at: io.tick() }; pulse.toggled(); void io.toggle(prayer); };
    // The view shows a button one or two ticks after it goes out. A second button in between would undo the first.
    const isOn = (v: PulseView) => {
        if (sent && (v.protectOn === sent.on || io.tick() - sent.at >= PULSE_ECHO_TICKS)) sent = undefined;
        return sent ? sent.on : v.protectOn;
    };
    return {
        stats: pulse.stats,
        tick(): boolean {
            const v = io.view();
            if (!v) return false;
            hold ??= io.hold();
            const on = isOn(v), want = pulse.want(io.tick(), v);
            // A button closes an open window. Protection is worth that, and the end of it can wait.
            if (on === want || (v.dialogOpen && !want)) return false;
            if (want && v.points <= 0) return false;
            send(want);
            return true;
        },
        /** `keepOn`: the guard has the same prayer to hold (protectSessionPrayer), so it stays on. */
        release(keepOn = false): boolean {
            if (!hold) return false;
            const v = io.view(), off = !keepOn && !!v && isOn(v);
            if (off) send(false);
            hold.release();
            hold = undefined;
            return off;
        },
    };
}
