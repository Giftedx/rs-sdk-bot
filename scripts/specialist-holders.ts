// The holders of a specialist launch whose rehearsal had several suppliers: what each one must own, and its live job.
// The rehearsed segment (.practice/hosted-rehearse/<account>.segment.json) names the suppliers in order, each with its save, script, arguments and environment.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SupplyRequirement } from '../packages/core/src/launch-evidence';
import { practiceRoot } from '../packages/core/src/practice-paths';
import { isMaxed, stallTicksOf, findHolderStatusFile, isPlainRecord, loadHolderBankSnapshot, normalizeItemRows, sumItemId, type CompanionJob } from './specialist-companions';

export interface HolderPlan {
    readonly name: string;
    /** The supply lines of the rehearsal that this holder brings. */
    readonly lines: readonly SupplyRequirement[];
    /** Items of the rehearsed save that are not supply lines, such as the runes of a caster. */
    readonly extras: readonly { readonly id: number; readonly count: number }[];
    readonly skills: Readonly<Record<string, number>>;
    /** Items that must be in the pack at the launch, because the job of this holder does not take them from the bank. */
    readonly pack?: readonly { readonly id: number; readonly count: number }[];
    readonly reload?: readonly { readonly id: number; readonly count: number }[];
    /** Undefined when the worker of the specialist opens this account itself (packages/practice/src/rehearse/types.ts). */
    readonly job?: CompanionJob;
}

const strings = (raw: unknown): Record<string, string> =>
    isPlainRecord(raw) ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};

/** The rehearsed segment of an account, unless a caller names another file. */
export const segmentPath = (root: string, account: string) => join(practiceRoot(root), 'hosted-rehearse', `${account}.segment.json`);

function rehearsedSuppliers(path: string): Record<string, unknown>[] {
    const raw = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as unknown) : undefined;
    return isPlainRecord(raw) && Array.isArray(raw.suppliers) ? raw.suppliers.filter(isPlainRecord) : [];
}

/** A rehearsal lists its duel tanks as suppliers. The live launch names them with --tanks. */
const isTank = (s: Record<string, unknown>): boolean => Array.isArray(s.args) && s.args[0] === '--companion' && s.args[2] === 'tank';

const skillsOf = (save: Record<string, unknown>): Record<string, number> =>
    isPlainRecord(save.skills) ? Object.fromEntries(Object.entries(save.skills).filter((e): e is [string, number] => typeof e[1] === 'number')) : {};

/** All items that a rehearsed supplier owned at its start, in its pack and its bank. */
function partOf(supplier: Record<string, unknown>): Map<number, number> {
    const save = isPlainRecord(supplier.save) ? supplier.save : {};
    return countsOf(save.inventory, save.bank);
}

function countsOf(...rows: unknown[]): Map<number, number> {
    const counts = new Map<number, number>();
    for (const row of rows.flatMap(normalizeItemRows)) counts.set(row.id, (counts.get(row.id) ?? 0) + row.count);
    return counts;
}

/** The items of supplier `index` of `count`, for the staging of one holder (tools/stage-holder.ts). */
export function rehearsedPart(path: string, index: number, count: number): { id: number; count: number }[] {
    const suppliers = rehearsedSuppliers(path);
    if (suppliers.length !== count) throw Error(`${path} has ${suppliers.length} suppliers, not ${count}`);
    const part = [...partOf(suppliers[index] ?? {})].map(([id, n]) => ({ id, count: n }));
    if (part.length === 0) throw Error(`supplier ${index} of ${path} owns nothing`);
    return part;
}

/**
 * Refuses a launch without helpers when the rehearsal had several suppliers. The receipt counts only traded items as
 * supplies. Suppliers that lay their items on the ground leave that list empty, so it does not show what is missing.
 */
export function assertHoldersNamed(root: string, account: string): void {
    const n = rehearsedSuppliers(segmentPath(root, account)).length;
    if (n > 1) throw Error(`the rehearsal of ${account} had ${n} suppliers: name one holder for each with --holder <a,b,...>`);
}

/** The worker of the specialist opened the one rehearsed supplier itself, so a live launch starts no job for its holder. */
export function workerOpensHolder(root: string, account: string): boolean {
    const suppliers = rehearsedSuppliers(segmentPath(root, account)).filter((s) => !isTank(s));
    return suppliers.length === 1 && suppliers[0]!.openedBy === 'worker';
}
/** The Firemaking helpers start with their first load in the pack (scripts/firemaking-jogre.ts serveJogreLoad). */
const needsPack = (board: string): boolean => board.toLowerCase() === 'firemaking';

/** One plan for each named holder. The first name takes the first rehearsed supplier, the second name the second one. */
export function holderPlans(o: {
    readonly root: string;
    readonly account: string;
    readonly board: string;
    readonly holders: readonly string[];
    readonly requirements: readonly SupplyRequirement[];
    readonly runId: string;
}): HolderPlan[] {
    const suppliers = rehearsedSuppliers(segmentPath(o.root, o.account)).filter((s) => !isTank(s));
    if (suppliers.length !== o.holders.length) {
        throw Error(`the rehearsal of ${o.account} had ${suppliers.length} suppliers, and --holder names ${o.holders.length}`);
    }
    const lineOf = new Map(o.requirements.map((r) => [r.itemId, r.item]));
    // Suppliers can bring spare items. The first ones bring the supply lines, and what is left is an extra.
    const left = new Map(o.requirements.map((r) => [r.itemId, r.count]));
    const plans = suppliers.map((s, i): HolderPlan => {
        const name = o.holders[i]!, save = isPlainRecord(s.save) ? s.save : {};
        const owned = partOf(s);
        // The Maxed runners bring spare essence, and the Firemaking helpers lay most of their load on the ground, where no
        // receipt counts it. A script supplier of another board brings the exact count.
        const spare = s.openedBy === 'worker' || isMaxed(o.board) || needsPack(o.board);
        const lines: SupplyRequirement[] = [];
        for (const [itemId, count] of owned) {
            const take = spare ? Math.min(count, left.get(itemId) ?? 0) : lineOf.has(itemId) ? count : 0;
            if (take === 0) continue;
            left.set(itemId, left.get(itemId)! - take);
            lines.push({ item: lineOf.get(itemId)!, itemId, count: take });
        }
        const part = {
            name, lines,
            // The whole count of an item with a spare part: the lines alone would hide a missing spare.
            // A line of a holder with a pack can stand on an older bank observation, so its count of now is checked here too.
            extras: [...owned].filter(([id, count]) => needsPack(o.board) || lines.find((l) => l.itemId === id)?.count !== count).map(([id, count]) => ({ id, count })),
            skills: skillsOf(save),
            ...(needsPack(o.board) ? {
                pack: [...countsOf(save.inventory)].map(([id, count]) => ({ id, count })),
                reload: [...countsOf(save.bank)].map(([id, count]) => ({ id, count })),
            } : {}),
        };
        if (s.openedBy === 'worker') return part;
        if (typeof s.script !== 'string' || !Array.isArray(s.args)) throw Error(`the rehearsed supplier ${i} of ${o.account} has no script or arguments`);
        return {
            ...part,
            job: {
                account: name,
                script: s.script,
                args: s.args.map((a) => String(a).replaceAll('{ACTOR}', o.account)),
                role: 'specialist-supplier',
                goal: `${o.board} specialist ${o.account}: supplier ${i + 1} of ${suppliers.length}`,
                enabled: true,
                repeat: false,
                // The rehearsal turns the stall limit off. A live holder keeps one that is long enough for its waits.
                env: { ...strings(s.env), FLEET_RUN_ID: o.runId, STALL_TICKS: stallTicksOf(o.board) },
            },
        };
    });
    for (const r of o.requirements) {
        const sum = plans.reduce((n, p) => n + (p.lines.find((l) => l.itemId === r.itemId)?.count ?? 0), 0);
        if (sum !== r.count) throw Error(`the rehearsed suppliers of ${o.account} hold ${sum} ${r.item}, and the rehearsal used ${r.count}`);
    }
    return plans;
}

/** Refuses a holder without the levels or the extra items of its rehearsed save. The staging manifest proves the supply lines. */
export function assertHolders(root: string, account: string, plans: readonly HolderPlan[], now: number): void {
    for (const p of plans) {
        const stock = loadHolderBankSnapshot(root, account, p.name, now, undefined, p.pack ? [] : undefined);
        for (const x of p.extras) {
            const has = sumItemId(stock.bank, x.id) + sumItemId(stock.inventory, x.id);
            if (has < x.count) throw Error(`holder ${p.name} has ${has} of ${x.count} of item ${x.id}`);
        }
        const pack = countsOf(stock.inventory);
        for (const x of p.pack ?? []) {
            const has = pack.get(x.id) ?? 0;
            if (has < x.count) throw Error(`holder ${p.name} has ${has} of ${x.count} of item ${x.id} in its pack: its job does not take them from the bank`);
        }
        const bank = countsOf(stock.bank);
        for (const x of p.reload ?? []) {
            const has = bank.get(x.id) ?? 0;
            if (has < x.count) throw Error(`holder ${p.name} has ${has} of ${x.count} of item ${x.id} in the bank for the second load`);
        }
        const file = findHolderStatusFile(root, p.name);
        const status = file ? (JSON.parse(readFileSync(file, 'utf8')) as { skills?: Array<{ name: string; level: number }> }) : {};
        for (const [skill, need] of Object.entries(p.skills)) {
            const level = status.skills?.find((k) => k.name === skill)?.level ?? 0;
            if (level < need) throw Error(`holder ${p.name} has ${skill} ${level}, and the rehearsal needs ${need}`);
        }
    }
}

const logOf = (root: string, name: string) => join(practiceRoot(root), 'swarm-logs', `${name}.log`);
const sizeOf = (path: string) => (existsSync(path) ? statSync(path).size : 0);

/** The end of each holder's log. Read it before the jobs start, so that a line of an older run does not count. */
export const logMarks = (root: string, names: readonly string[]) => new Map(names.map((n) => [n, sizeOf(logOf(root, n))]));

/** The holders that printed no SUPPLIER_READY after their mark. */
export function unreadyHolders(root: string, marks: ReadonlyMap<string, number>): string[] {
    return [...marks].filter(([name, mark]) => {
        const path = logOf(root, name);
        // A log that is shorter than its mark was replaced, so all of it is new.
        return !existsSync(path) || !readFileSync(path).subarray(sizeOf(path) < mark ? 0 : mark).includes('SUPPLIER_READY ');
    }).map(([name]) => name);
}

/** A supplier ends 2,000 ticks (800 s) after its start. This wait and the longest route with several holders fit in that time. */
export const READY_WAIT_MS = 300_000;
const READY_POLL_MS = 500;

/** Waits until each holder is ready, as the rehearsal does before the specialist logs in. Returns the holders that are not. */
export function waitForHolders(root: string, account: string, marks: ReadonlyMap<string, number>, sleep: (ms: number) => void): string[] {
    const stops = ['stop-swarm', 'stop-all', ...[account, ...marks.keys()].map((n) => `stop-${n}`)].map((f) => join(practiceRoot(root), f));
    for (let waited = 0; ; waited += READY_POLL_MS) {
        const missing = unreadyHolders(root, marks);
        if (missing.length === 0 || waited >= READY_WAIT_MS || stops.some((f) => existsSync(f))) return missing;
        sleep(READY_POLL_MS);
    }
}
