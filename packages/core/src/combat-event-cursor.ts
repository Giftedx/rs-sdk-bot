// Reads the combat events that are new since the last read. The client gives each event the revision of the state
// publication that first showed it (observationId, vendor/rs-sdk/server/webclient/src/bot/StateCollector.ts
// collectState). One publication can hold several events: up to four hit splats per entity in a tick, hits from
// several attackers, and the events of each tick between two publications. Thus an observationId names a group of
// events, not one event, and a key of observationId alone drops each hit after the first of its publication.
//
// Events group by observationId, else by tick. The k-th event of a group is new when the group never held k events
// before. The client appends events and drops them only from the front of its list (age and MAX_EVENTS), so only the
// oldest group can lose events, and that lowers its count, never raises it. A repeat publication of the same list
// gives no new event. Give `next` the whole list, not a filtered part: a filter changes the counts of a group. Read
// at least once per tick, so that no event passes through the client's window between two reads.
export type CombatEventLike = { tick?: number; observationId?: number };

const groupOf = (e: CombatEventLike): string => typeof e.observationId === 'number' ? `o${e.observationId}` : `t${e.tick ?? ''}`;

/** True for a hit on the player. The hit of another player on an NPC is `damage_taken` too, with the NPC as its target. */
export const isOwnDamage = (e: { type?: string; targetType?: string }): boolean =>
    e.type === 'damage_taken' && (e.targetType === undefined || e.targetType === 'player');

export function combatEventCursor() {
    let perGroup = new Map<string, number>();
    const next = <T extends CombatEventLike>(events: readonly T[] | null | undefined): T[] => {
        // An empty list (no state, or every event expired) keeps the marks.
        if (!events?.length) return [];
        const nth = new Map<string, number>();
        const fresh: T[] = [];
        for (let i = 0; i < events.length; i++) {
            const e = events[i]!, g = groupOf(e), k = (nth.get(g) ?? 0) + 1;
            nth.set(g, k);
            if (k > (perGroup.get(g) ?? 0)) fresh.push(e);
        }
        // A group that left the window never comes back, and a group never gets an event after its publication: keep
        // the counts of this read only.
        perGroup = nth;
        return fresh;
    };
    return { next };
}
