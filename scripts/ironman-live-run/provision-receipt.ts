// The provisioning receipt of a plan stage: for each provisioning step that passed (a step with no quest, trained level,
// bone count or consumed item to decide it, such as scripts/route/morytania-prep.ts), the items that the step added,
// with the count held after it. A restart of the stage skips such a step while the account still holds those counts:
// the step's other effects (XP, unlocks) stay with the account. A step that added no observed item is run again.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

/** A step that the row decides by nothing but its own run: no quest, trained level, bone count or consumed item. */
export const isProvisionStep = (s: RowStep): boolean =>
    !s.quest && !s.trains && !s.prayerBones && s.needsOwnedId === undefined && !s.skipIfOwnedIds?.length;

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

export function saveProvision(file: string, r: ProvisionReceipt): void {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(r, null, 1));
    renameSync(tmp, file);
}

/** The items whose count rose from `before` to `after`, with the count after. Unknown counts give no gain. */
export function provisionGain(before: ReadonlyMap<number, number> | undefined, after: ReadonlyMap<number, number> | undefined): Record<string, number> {
    const out: Record<string, number> = {};
    if (!before || !after) return out;
    for (const [id, n] of after) if (n > (before.get(id) ?? 0)) out[String(id)] = n;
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
