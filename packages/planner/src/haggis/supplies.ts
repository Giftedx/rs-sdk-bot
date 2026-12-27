// Route supply and unlock requirement aggregation across chosen variants and Overall finish boundaries.
import { expandActivitySupplies, publicTarget } from './boards';
import { REHEARSAL_ROUTE, TRICKS, chooseVariants, type Activity, type Board, type ScheduleOptions, type ScheduleResult, type Supply } from './model';
import { chooseRoute } from './schedule';

// Public stock and clocks use the rehearsed methods. Older worlds retain their own variant search.
export function stagedOverallOptions<T extends ScheduleOptions['travel']>(boards: readonly Board[], travel: T, mode: ScheduleOptions['mode'] = 'realistic') {
    return { mode, travel, tricks: new Set(TRICKS), force: publicTarget(boards) ? REHEARSAL_ROUTE : undefined };
}

// Supplies a helper stages for the activities the scenario uses, summed by item. With `boards`, the route is the
// one schedule() uses (chooseRoute); without, the raw-tick choice. An item made by a row of the route is left out.
export function suppliesFor(activities: Activity[], opts: ScheduleOptions, boards?: Board[]): Supply[] {
    return goalRequirementsFor(activities, opts, boards).supplies.map(({ consumers, ...supply }) => supply);
}

type OverallPlan = Pick<ScheduleResult, 'overallFinish' | 'partialSkillFinish' | 'order' | 'route'>;

// Stage the rows that begin before the last 99, including a row that still runs at that tick,
// skipping 0-tick no-op rows (e.g. a train row already satisfied by quest/side XP).
export function overallInputs(activities: Activity[], opts: ScheduleOptions, plan: OverallPlan) {
    const finish = plan.overallFinish ?? plan.partialSkillFinish ?? null;
    if (finish === null || !Number.isFinite(finish) || finish < 0) throw Error('Overall has no modeled finish');
    const started = new Set(
        plan.order
            .filter(row => row.start < finish && (row.ticks > 0 || row.landsAt > row.start))
            .map(row => row.id),
    );
    // A zero-work prerequisite can still select the recipe of a later job. Resolve it before filtering.
    const selected = chooseVariants(activities, { ...opts, force: { ...opts.force, ...plan.route } }).filter(a => started.has(a.id));
    const unmeasured = selected.filter(a => activityEvidence(a) !== 'MEASURED');
    return { selected, unmeasured, requirements: requirementsOf(selected) };
}

/** Count a job once at the weakest evidence of any input, including the cost of its relogs. */
export function activityEvidence(a: Activity) {
    const labels = [a, a.ticks, a.train?.xpPerTick, a.background, a.deadTicks, a.relogs, a.relogs?.count]
        .map(input => input?.evidence);
    if (!a.evidence || labels.includes('ESTIMATE')) return 'ESTIMATE';
    return labels.includes('CODE-READ') ? 'CODE-READ' : 'MEASURED';
}

export function overallRequirementsFor(activities: Activity[], opts: ScheduleOptions, plan: OverallPlan) {
    return overallInputs(activities, opts, plan).requirements;
}

// Keep shared unlocks once, but add consumables across consumers. These are requirements,
// not completion claims: activity IDs must not be treated as observed quest flags.
export function goalRequirementsFor(activities: Activity[], opts: ScheduleOptions, boards?: Board[]) {
    const route = boards && opts.route !== 'ticks' ? chooseRoute(boards, activities, opts).route : {};
    const rows = boards && !publicTarget(boards) ? activities.filter(a => !a.publicOnly) : activities;
    return requirementsOf(chooseVariants(rows, { ...opts, force: { ...opts.force, ...route } }));
}

function requirementsOf(selected: Activity[]) {
    const acts = selected.map(expandActivitySupplies);
    const ids = new Set(acts.map(a => a.id));
    const out = new Map<string | number, { item: string; itemId?: number; count: number; consumers: string[] }>();
    const unlocks = new Map<string, { activity: string; consumers: string[]; selected: boolean }>();
    for (const a of acts) {
        for (const id of a.requires ?? []) {
            const row = unlocks.get(id) ?? { activity: id, consumers: [], selected: ids.has(id) };
            if (!row.consumers.includes(a.id)) row.consumers.push(a.id);
            unlocks.set(id, row);
        }
        for (const s of a.supplies ?? []) if (!s.from || !ids.has(s.from)) {
            const key = s.itemId ?? s.item;
            const row = out.get(key) ?? { item: s.item, ...(s.itemId === undefined ? {} : { itemId: s.itemId }), count: 0, consumers: [] };
            row.count += s.count;
            if (!row.consumers.includes(a.id)) row.consumers.push(a.id);
            out.set(key, row);
        }
    }
    return { supplies: [...out.values()], unlocks: [...unlocks.values()] };
}
