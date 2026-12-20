// A quest loc is a walker edge when the walker can test every check it has. The shortcut parser (shortcuts/build.ts)
// found no item, fee, dialog choice, world condition or failure roll, an exact landing, and needs only quest stages
// (compared with >=, >, =, <, <=) and skill levels, which travel.ts travelAllowed tests. Quest scripts move the player
// into rooms, caves and dungeons that only such a loc leaves: The Fremennik Trials ends on Thorvald's balcony
// (viking_thorvald.rs2:419) and its ladder down (:441-442) is the one way out. A stop or a restart there gave the next
// row no route (live HaggisIron: `travel to Ardougne from 2667,3692,1 failed: precondition no route to 2654,3283,0`).
// The knowledge build keeps these edges in shortcuts.json, and the walker uses them.
type Need = readonly unknown[] | undefined;
type At = { x: number; z: number; level: number };
export interface QuestEdgeFields {
    kind: string;
    locName: string;
    option: string;
    from: At;
    starts?: At[];
    to: At;
    exact: boolean;
    failure?: unknown;
    via?: unknown;
    fee?: number;
    choices?: string[];
    conditions?: string[];
    consumes?: string[];
    damage?: readonly string[];
    requires?: { skill?: unknown; skills?: Need; varps?: readonly { varp: string; op: string; value: unknown; quest?: boolean }[]; items?: Need; worn?: Need; useItem?: unknown; coins?: number | null };
}
const VARP_OPS = new Set(['>=', '>', '=', '<', '<=']);

/** True for a quest edge with an exact landing whose only checks are quest stages and skill levels. */
export function isFreeQuestEdge(e: QuestEdgeFields): boolean {
    const r = e.requires;
    return e.kind === 'quest' && /^op[1-5]$/.test(e.option) && e.exact === true && !e.failure && !e.via && !e.fee
        && !e.choices?.length && !e.conditions?.length && !e.consumes?.length && !e.damage?.length
        && !r?.items?.length && !r?.worn?.length && !r?.useItem && !r?.coins
        && (r?.varps ?? []).every(v => v.quest !== false && VARP_OPS.has(v.op) && typeof v.value === 'number');
}

const needKey = (e: QuestEdgeFields) => JSON.stringify([
    (e.requires?.varps ?? []).map(v => `${v.varp}${v.op}${v.value}`).sort(),
    ((e.requires?.skills ?? []) as { name?: string; level?: number }[]).map(k => `${k.name}${k.level}`).sort(),
]);

/**
 * The free quest edges of `edges`. Each start tile of a free edge lands on one tile for each set of needs, by every
 * parse of that loc and option, and the parser read the whole script of the loc and option (no `gaps` row).
 */
export function freeQuestEdges<E extends QuestEdgeFields>(edges: readonly E[], gaps: readonly { locName: string; option: string }[] = []): E[] {
    const gapped = new Set(gaps.map(g => `${g.locName}:${g.option}`));
    const keys = (e: QuestEdgeFields) => (e.starts?.length ? e.starts : [e.from]).map(s => `${e.locName}:${e.option}@${s.x},${s.z},${s.level}|${needKey(e)}`);
    const lands = new Map<string, Set<string>>();
    for (const e of edges) for (const k of keys(e)) (lands.get(k) ?? lands.set(k, new Set()).get(k)!).add(`${e.to.x},${e.to.z},${e.to.level}`);
    return edges.filter(e => isFreeQuestEdge(e) && !gapped.has(`${e.locName}:${e.option}`) && keys(e).every(k => lands.get(k)!.size === 1));
}
