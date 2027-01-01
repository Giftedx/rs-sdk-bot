// The army roster rule: which accounts take the planner's army goal bands (the PK army of maxed tribrids).
// An account is on the roster when the plan's `army` array names it, or when its Attack, Strength and Defence are all
// ARMY_MELEE_MIN or more. The rule reads only the account's own observed levels, so the side that owns an account
// and a side that adopted it (packages/core/src/fleet-assign.ts) reach the same answer with no carried list.
// Never on the roster by rule: the main account and the specialist accounts (`exempt`, which names them by the
// SPECIALIST_BOARDS mark of packages/core/src/specialist-launch.ts).
import { exempt } from './fleet-assign';

export const ARMY_MELEE_MIN = 90;
export const ARMY_MELEE = ['Attack', 'Strength', 'Defence'] as const;

// Whether the rule admits an account from its levels alone.
// Accounts that stay out of the rule beside `exempt`: the accounts that the swarm and the cloud recovery never recover
// (PROTECTED_ACCOUNTS in scripts/swarm.ts, NEVER_RECOVERED in scripts/cloud-recover.ts) that `exempt` does not name.
export const RULE_PROTECTED: ReadonlySet<string> = new Set(['afknight']);
export const admittedByLevels = (name: string, skills: Readonly<Record<string, number>>): boolean =>
    !exempt(name) && !RULE_PROTECTED.has(name.toLowerCase()) && ARMY_MELEE.every(s => (skills[s] ?? 1) >= ARMY_MELEE_MIN);

// The accounts of `rows` (statuses or snapshot rows with a `skills` array) that the rule admits: owned by the side that
// asks (`owned`), not held by a hand job (`held`, lower case), and Attack, Strength and Defence at ARMY_MELEE_MIN or more.
// A side publishes these with its plan (scripts/fleet-sync.ts planView), and the scoreboard counts its own side's the same way.
export function ruleRoster(rows: readonly any[], owned: (name: string) => boolean, held: ReadonlySet<string> = new Set()): string[] {
    const out = new Set<string>();
    for (const r of rows) {
        const name = typeof r?.name === 'string' ? r.name : '';
        if (!name || !owned(name) || held.has(name.toLowerCase())) continue;
        const levels = Object.fromEntries((Array.isArray(r.skills) ? r.skills : []).filter((k: any) => typeof k?.name === 'string' && Number.isFinite(k.level)).map((k: any) => [k.name, k.level]));
        if (admittedByLevels(name, levels)) out.add(name.toLowerCase());
    }
    return [...out].sort();
}
// The accounts that a hand job holds: a job of the plan that is enabled, or has no script (a
// reservation: `enabled: false` and no script, as the squad accounts and the main and specialist accounts are held). Such an
// account is not plannable, so it is not on the roster by rule.
export function handNamed(jobs: readonly any[]): Set<string> {
    return new Set(jobs.filter(j => j?.enabled !== false || !j?.script).flatMap(j => [j?.account, ...(j?.accounts ?? [])]).filter((n): n is string => typeof n === 'string').map(n => n.toLowerCase()));
}

/** The variables of a specialist job that name its helpers: the live launch writes SUPPLIER and TANKS (tools/specialist-launch.ts). */
const HELPER_KEYS = ['SUPPLIER', 'TANKS', 'GUARDS', 'CREW'] as const;
/**
 * The helpers, in lower case, that the enabled specialist jobs in play name. The worker of the specialist logs them in and out by itself, so
 * between two parts of the run they are offline and look free. A job that stays enabled after its run holds nobody: `running` decides.
 */
export function specialistHelpers(jobs: readonly any[], running: (account: string) => boolean): Set<string> {
    const out = new Set<string>();
    for (const j of jobs) {
        if (j?.role !== 'specialist' || j.enabled === false || !j.script) continue;
        if (![j.account, ...(Array.isArray(j.accounts) ? j.accounts : [])].some(n => typeof n === 'string' && running(n.toLowerCase()))) continue;
        for (const key of HELPER_KEYS) {
            const names = j.env?.[key];
            if (typeof names === 'string') for (const n of names.split(',')) if (n.trim()) out.add(n.trim().toLowerCase());
        }
    }
    return out;
}
