// What a row does after a death in one of its steps. The first death of a row entry logs the account out, and the row goes on:
// a quest step with a try left plays again (plan-stages.ts questsAgain), and for each other step the row starts again from its
// first step, as a new entry does. So the account, its bank, the coins and the kit are read again, and each step decides on them.
// The second death of the entry ends the row, and a repair mark starts it again (core/src/ironman-accounts.ts FAILED_STAGE_KINDS).
import type { DeathRecord } from '../../packages/core/src/bot';
import { inWilderness } from '../../packages/core/src/danger';
import { RESOURCE_SITES, type ResourceSite, type SiteBox } from '../../packages/core/src/site-census';
import { yardHunterError } from '../../packages/workers/src/gather/bone-yard';
import { wildHunterError } from '../../packages/workers/src/quest/legends-prep';

/** True for a result that names a death, and false for the reading `died=false`. */
export const isDeath = (result: string): boolean => /\bdied\b(?!=false)/.test(result);

/** The first death of a row entry, from its step to the report of the next try. */
export interface RowDeath {
    readonly step: string;
    readonly record: DeathRecord | undefined;
    /** What the death took, and what the account owned after it, by item id. */
    readonly lost: ReadonlyMap<number, number>;
    readonly owned: ReadonlyMap<number, number>;
    /** The login that died, and each later login of the row. */
    readonly logins: { tick(): number }[];
    reported: boolean;
}
/** The deaths of one row entry. `report` prints the line of the first one, once. */
export interface RowDeaths { first: RowDeath | null; report?: (end: 'passed' | 'failed' | 'died') => void }
/** The logged-in ticks since the death. */
const ticksSince = (d: RowDeath): number => d.logins.reduce((n, s) => n + s.tick(), 0) - (d.record?.tick ?? 0);

/** Sends the row back to its first step. The message starts with no PLAN_ROW_STEP_FAILED, so no optional step takes it for its own failure. */
export class RowDeathAgain extends Error {
    constructor(stage: string, step: string) { super(`PLAN_ROW_DEATH_AGAIN ${stage}: ${step}`); }
}

const WILD_SITES = (Object.keys(RESOURCE_SITES) as ResourceSite[]).filter(site => (RESOURCE_SITES[site] as SiteBox).wildLevel !== undefined);
/** The census that holds a login after a player killed the account at this tile, or null where no census counts players. */
export function hunterWait(record: DeathRecord): string | null {
    const { x, z } = record.at, killer = record.by.replace(/^player:/, '');
    // The bone yard first: its box is the nearer one where the two overlap.
    const site = [...WILD_SITES].sort((a, b) => Number(b === 'bone-yard') - Number(a === 'bone-yard')).find(key => {
        const b = RESOURCE_SITES[key];
        return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
    });
    return site === 'bone-yard' ? yardHunterError([killer], record.combat) : site === 'wild-course' ? wildHunterError([killer], record.combat) : null;
}

/** A player killed the account, or something without a name in the Wilderness. */
export const killedByPlayer = (record: DeathRecord | undefined): boolean =>
    !!record && (record.by.startsWith('player:') || (record.by === 'unknown' && inWilderness(record.at.x, record.at.z)));

/** `again` with the logged-out wait that comes first (null for none), or why the row ends. */
export type DeathVerdict = { again: true; wait: string | null } | { again: false; why: string };
export function afterDeath(o: { first: RowDeath | null; record: DeathRecord | undefined; partner: boolean }): DeathVerdict {
    if (o.first) return { again: false, why: `the second death of this entry, after ${o.first.step.slice(0, 60)}` };
    if (o.partner) return { again: false, why: 'the partner is staged for one meeting' };
    if (!killedByPlayer(o.record)) return { again: true, wait: null };
    const wait = hunterWait(o.record!);
    return wait ? { again: true, wait } : { again: false, why: `killed by ${o.record!.by}, and no census watches that place` };
}

/** Item counts of `had` that `now` does not hold any more. */
export function goodsLost(had: ReadonlyMap<number, number>, now: ReadonlyMap<number, number>): Map<number, number> {
    return new Map([...had].map(([id, n]) => [id, n - (now.get(id) ?? 0)] as const).filter(([, n]) => n > 0));
}

/** The one line of a death, when its next try ends: the step, the tile, the attacker, the goods lost and got again, the ticks. */
export function deathReport(stage: string, death: RowDeath, end: 'passed' | 'failed' | 'died', owned: ReadonlyMap<number, number>): string {
    const again = [...death.lost].map(([id, n]) => [id, Math.min(n, (owned.get(id) ?? 0) - (death.owned.get(id) ?? 0))] as const).filter(([, n]) => n > 0);
    const at = death.record?.at;
    return `PLAN_ROW_DEATH ${JSON.stringify({
        stage, step: death.step.slice(0, 120), at: at ? `${at.x},${at.z},${at.level}` : null, by: death.record?.by ?? null,
        lost: Object.fromEntries(death.lost), again: Object.fromEntries(again), ticks: ticksSince(death), end,
    })}`;
}
