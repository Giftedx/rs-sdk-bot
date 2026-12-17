// The items that the rows of the account's plan order name, from the same sources that the live runner reads for
// STAGE_SUPPLY (plan-row-live.ts price, stage-supply.ts): each quest sweep's needs (packages/workers/src/quest/bank-needs.ts
// questSweepNeeds: bank, shop and gather rows, and the item each one is for), and each row's own item fields (plan-stages.ts
// RowSpec items, RowStep skipIfOwnedIds and needsOwnedId). The quest overflow step (packages/workers/src/quest/overflow-pickup.ts)
// drops no item that these name. The whole order counts, because a stage process does not know which rows are behind it.
import { questSweepNeeds } from '../../packages/workers/src/quest/bank-needs';
import { PLAN_ROWS, planOrder } from './plan-stages';

export interface PlanNeeds {
    ids: ReadonlySet<number>;
    /** Lowercase item names: RowSpec items are names (plan-row-live.ts rowItemsSatisfied reads them the same way). */
    names: ReadonlySet<string>;
}

/** The quest sweep key of a step (plan-row-live.ts sweepQuestName; plan-stages.ts strictSweep writes this text). */
export const sweepKey = (text: string): string | undefined => text.trim().match(/^scripts\/aio-quester\.ts\s+sweep\s+(\S+)/)?.[1];

/** The items that the rows of `order` name. `level` gives the account's level in a skill (sweep tool choice). */
export function planNeeds(order: readonly string[], level: (skill: string) => number): PlanNeeds {
    const ids = new Set<number>(), names = new Set<string>();
    for (const row of order) {
        const spec = PLAN_ROWS[row];
        if (!spec || 'gap' in spec) continue;
        for (const name of spec.items ?? []) names.add(name.toLowerCase());
        for (const step of spec.steps) {
            for (const id of step.skipIfOwnedIds ?? []) ids.add(id);
            if (step.needsOwnedId !== undefined) ids.add(step.needsOwnedId);
            const key = sweepKey(step.text);
            if (!key) continue;
            const n = questSweepNeeds(key, level);
            for (const r of [...n.bank, ...n.shop, ...n.ground]) { ids.add(r.id); ids.add(r.for); }
        }
    }
    return { ids, names };
}

/** planNeeds of this process's plan order (IRONMAN_PLAN_ACCOUNT, else the shared order). */
export const accountPlanNeeds = (level: (skill: string) => number): PlanNeeds => planNeeds(planOrder(), level);
