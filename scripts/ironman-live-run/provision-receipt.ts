// The provisioning receipt of a plan stage: for each provisioning step that passed (a step with no quest, trained level,
// bone count or consumed item to decide it, such as scripts/route/morytania-prep.ts), every item the account held after
// the step (coins excepted), with its count. A restart of the stage skips such a step while the account still holds
// those counts: the step's other effects (XP, unlocks) stay with the account. The receipt holds the inputs that were
// already stocked as well as the items the step added, so a later quest that spent any of them makes the step run
// again. A step that added no observed item is run again.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicFile } from '../../packages/core/src/atomic-file';
import { optionalWrite } from '../../packages/core/src/log-rotate';
import type { RowStep } from './plan-stages';

export interface ProvisionEntry {
    /** Item id -> the count held after the step, for each item whose count the step raised. */
    held: Record<string, number>;
    at: string;
}

export interface ProvisionReceipt {
    account: string;
    stage: string;
    steps: Record<string, ProvisionEntry>;
}

/** A step that the row decides by nothing but its own run: no quest, trained level, bone count, consumed item or pack room. */
export const isProvisionStep = (s: RowStep): boolean =>
    !s.quest && !s.skipIfQuest && !s.trains && !s.prayerBones && s.needsOwnedId === undefined && !s.skipIfOwnedIds?.length && s.needsFreeSlots === undefined;

export function provisionFileFor(dir: string, account: string, stage: string): string {
    const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
    return join(dir, `${safe(account)}-${safe(stage)}.json`);
}

export function loadProvision(file: string, account: string, stage: string): ProvisionReceipt {
    const empty: ProvisionReceipt = { account, stage, steps: {} };
    if (!existsSync(file)) return empty;
    try {
        const r = JSON.parse(readFileSync(file, 'utf8')) as ProvisionReceipt;
        return r && r.account === account && r.stage === stage && r.steps && typeof r.steps === 'object' ? r : empty;
    } catch {
        return empty;
    }
}

/** The row holds the whole receipt, so a lost write costs a step again only after a restart, and the next save repairs it. */
export function saveProvision(file: string, r: ProvisionReceipt): void {
    optionalWrite(file, () => writeAtomicFile(file, JSON.stringify(r, null, 1), { ensureDir: true }));
}

const COINS = 995;

/**
 * The receipt of a step: when the step raised the count of any item, every item held after it (coins excepted) with
 * its count after; otherwise nothing. Unknown counts give nothing.
 */
export function provisionGain(before: ReadonlyMap<number, number> | undefined, after: ReadonlyMap<number, number> | undefined): Record<string, number> {
    const out: Record<string, number> = {};
    if (!before || !after) return out;
    if (![...after].some(([id, n]) => id !== COINS && n > (before.get(id) ?? 0))) return out;
    for (const [id, n] of after) if (id !== COINS && n > 0) out[String(id)] = n;
    return out;
}

/** Whether a restart skips the step: it passed before and the account still holds every count it left. */
export function provisionHeld(entry: ProvisionEntry | undefined, owned: (id: number) => number): { held: boolean; why: string } {
    if (!entry) return { held: false, why: 'no receipt' };
    const ids = Object.keys(entry.held);
    if (ids.length === 0) return { held: false, why: 'receipt holds no item' };
    const short = ids.filter(id => owned(Number(id)) < entry.held[id]!);
    if (short.length) return { held: false, why: `spent since the receipt: ${short.map(id => `${id}:${owned(Number(id))}<${entry.held[id]}`).join(',')}` };
    return { held: true, why: `provisioned at ${entry.at}: ${ids.map(id => `${id}x${entry.held[id]}`).join(',')} still held` };
}
