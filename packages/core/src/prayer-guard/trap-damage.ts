// Damage that a trap script of the server queues on the player. No prayer stops it, and its event names no source, so
// without this an NPC nearby gets it. A trap is known by its text, the size of each hit and the ticks from the text to
// the hits. Damage that differs in one of them stays the damage of an NPC.

interface Trap { readonly text: RegExp; readonly hits: readonly number[]; readonly after: number }

const TRAPS: readonly Trap[] = [
    // quest_regicide.rs2 regicide_tripwire_trigger queues 5 and 5, and the step over the wire holds the queue for 4 ticks.
    { text: /^You snag the trip wire as you step over it\.$/, hits: [5, 5], after: 4 },
];

export class TrapDamage {
    private due: { tick: number; hits: number[] }[] = [];

    /** A game text of tick `tick`. */
    text(tick: number, text: string): void {
        for (const trap of TRAPS) if (trap.text.test(text)) this.due.push({ tick: tick + trap.after, hits: [...trap.hits] });
    }

    /** True when a sprung trap explains this damage. Each hit of a trap explains one event. */
    explains(tick: number, damage: number): boolean {
        this.due = this.due.filter(d => d.tick >= tick);
        for (const d of this.due) {
            const i = d.tick === tick ? d.hits.indexOf(damage) : -1;
            if (i >= 0) { d.hits.splice(i, 1); return true; }
        }
        return false;
    }
}
