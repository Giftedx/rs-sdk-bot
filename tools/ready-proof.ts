// How old the practice proof of a ready row is: the game version (SDK pin) that it played on, and the commits since then
// that changed the code of the row. The ready gate (scripts/ironman-live-run/ready-gate.ts) asks only for the name of the
// row, so a run enters a row whose code or game has changed since its proof. This is a warning: it stops nothing.
//
// Usage: bun tools/ready-proof.ts [--account <name>] [--rows <row,row>] [--all]
//   With no argument: the next 3 rows of each run in play. --all: every row that is left. --rows: these rows.
//
// The code of a row is what the scripts of its steps import, without the lazy imports: those reach every worker from
// every dispatcher. A step that names a mode of a dispatcher adds the files that hold the name of the mode. A file that
// at most OWN_SHARE of the rows use is the row's own, and only own files are named. Each row uses the walk and login
// code, and most changes there are no reason to play the row again.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { writeAtomicFile } from '../packages/core/src/atomic-file';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { readyOrderKey, type ReadyOrder, type ReadyRow } from '../packages/core/src/ironman-ready-rows';
import { ironmanOrderName, loadIronmanAccountCuts } from '../packages/planner/src/ironman-schedule';
import { accountPlanSchedule, planRowSpec } from '../scripts/ironman-live-run/plan-stages';
import { loadReadyRows } from '../scripts/ironman-live-run/ready-gate';

const ROOT = resolve(import.meta.dir, '..');
/** The ready list of a checkout. A live run plays the main checkout, so its proofs come from there. */
export const READY_LIST = 'scripts/ironman-live-run/ready-rows.json';
/** The rows that now.ts names for each run. */
export const NEXT_ROWS = 3;
/** A file that a larger share of the rows use is shared code. */
export const OWN_SHARE = 1 / 8;

/** The commit that a proof text names last: a later text part is a later proof. */
export const proofCommit = (practice: string): string | null => [...practice.matchAll(/\b(?:master|commit) ([0-9a-f]{7,40})\b/g)].at(-1)?.[1] ?? null;

export interface Commit { id: string; files: readonly string[] }
export interface RowProof {
    row: string;
    /** The commit of the newest proof; null when the row has none, or when its text names no commit that git knows. */
    commit: string | null;
    /** The commits of the SDK between the pin of the proof and the pin of now. 0 is the same pin, null is not known. */
    sdkBehind: number | null;
    /** The commits since the proof that changed a file which the row shares with few others, and these files, the most changed first. */
    own: number;
    ownFiles: string[];
    /** The commits since the proof that changed only shared code of the row. */
    shared: number;
}

/** What the commits since a proof changed of the files of one row. `uses` tells how many rows use a file. */
export function rowChanges(files: ReadonlySet<string>, commits: readonly Commit[], uses: ReadonlyMap<string, number>, rows: number): Pick<RowProof, 'own' | 'ownFiles' | 'shared'> {
    const isOwn = (f: string) => files.has(f) && (uses.get(f) ?? 1) <= Math.max(1, rows * OWN_SHARE), changes = new Map<string, number>();
    let own = 0, shared = 0;
    for (const c of commits) {
        const mine = c.files.filter(isOwn);
        if (mine.length) own++;
        else if (c.files.some(f => files.has(f))) shared++;
        for (const f of mine) changes.set(f, (changes.get(f) ?? 0) + 1);
    }
    return { own, ownFiles: [...changes].sort((a, b) => b[1] - a[1]).map(([f]) => f), shared };
}

const transpiler = new Bun.Transpiler({ loader: 'ts' });
interface Source { text: string; static: string[]; lazy: string[] }
/** Reads a file of the checkout once: its text, and the files of the checkout that it imports. */
export function sourceReader(root: string): (file: string) => Source {
    const memo = new Map<string, Source>();
    return file => {
        let source = memo.get(file);
        if (source) return source;
        memo.set(file, source = { text: '', static: [], lazy: [] });
        if (!/\.(?:ts|js)$/.test(file) || !existsSync(join(root, file))) return source;
        source.text = readFileSync(join(root, file), 'utf8');
        for (const i of transpiler.scanImports(source.text)) {
            const path = i.path.startsWith('.') ? posix.join(posix.dirname(file), i.path) : '';
            // The SDK has its own line: its pin.
            const found = !path || path.startsWith('vendor/') ? undefined : [path, `${path}.ts`, `${path}.js`, `${path}/index.ts`].find(p => /\.\w+$/.test(p) && existsSync(join(root, p)));
            if (found) (i.kind === 'import-statement' ? source.static : source.lazy).push(found);
        }
        return source;
    };
}

/** The files that some scripts import, with the scripts. */
function reach(entries: readonly string[], read: (file: string) => Source, lazy: boolean): Set<string> {
    const seen = new Set(entries), queue = [...entries];
    for (let file = queue.pop(); file; file = queue.pop()) {
        const source = read(file);
        for (const next of lazy ? [...source.static, ...source.lazy] : source.static) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
    return seen;
}

type EntriesOf = (c: { script: string; scriptArgs: string[] }) => string[];
const DISPATCHER = /^scripts\/aio(?:-\w+)?\.ts$/;
/** Gives the code that some steps run. It keeps what it read, because the rows of a plan share most of their files. */
export function stepReader(entriesOf: EntriesOf, read: (file: string) => Source = sourceReader(ROOT)): (steps: readonly string[]) => Set<string> {
    const memo = <T>(make: (key: string) => T) => { const kept = new Map<string, T>(); return (key: string): T => { if (!kept.has(key)) kept.set(key, make(key)); return kept.get(key)!; }; };
    const imports = memo(entry => reach([entry], read, false)), all = memo(entry => [...reach([entry], read, true)].filter(f => !DISPATCHER.test(f)));
    /** `key` is a dispatcher and the name of a mode. */
    const withMode = memo(key => { const [entry, mode] = key.split(' ') as [string, string]; return all(entry).filter(f => read(f).text.includes(`'${mode}'`)); });
    const ofStep = memo(step => {
        const entries = entriesOf({ script: 'scripts/chain.ts', scriptArgs: [step] }).filter(e => e !== 'scripts/chain.ts'), out = new Set(entries.flatMap(e => [...imports(e)]));
        if (entries.every(e => DISPATCHER.test(e))) for (const mode of step.split(/\s+/).slice(1).filter(w => /^[a-z][a-z_-]{4,}$/.test(w))) for (const e of entries) for (const f of withMode(`${e} ${mode}`)) out.add(f);
        return out;
    });
    return steps => new Set(steps.flatMap(step => [...ofStep(step)]));
}

export function git(cwd: string, ...args: string[]): string | null {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
    return r.status === 0 ? r.stdout : null;
}

/** The age of the proof of each of some rows of an account, for the code of commit `head`, which the checkout `root` holds. */
export async function rowProofs(account: string, rows: readonly string[], head: string, root = ROOT, ready: ReadonlyMap<string, ReadyRow | ReadyOrder> = loadReadyRows(join(root, READY_LIST))): Promise<RowProof[]> {
    // Only this work needs the bench, and it takes 0.3 s to load.
    const { resolveCaseEntries } = await import('../scripts/measure/bench-exec');
    const order = accountPlanSchedule(account).order.map(r => r.id), cuts = loadIronmanAccountCuts(account), filesOf = stepReader(resolveCaseEntries, sourceReader(root));
    const files = new Map(order.map(row => {
        const spec = planRowSpec(row, order, cuts);
        return [row, spec && 'steps' in spec ? filesOf(spec.steps.map(s => s.text)) : new Set<string>()] as const;
    }));
    const uses = new Map<string, number>();
    for (const set of files.values()) for (const f of set) uses.set(f, (uses.get(f) ?? 0) + 1);
    // The number of commits since a proof. Null when git does not know the commit.
    const ages = new Map<string, number | null>();
    const ageOf = (commit: string) => { if (!ages.has(commit)) { const n = git(root, 'rev-list', '--count', `${commit}..${head}`); ages.set(commit, n === null ? null : Number(n)); } return ages.get(commit)!; };
    const memo = new Map<string, { commits: Commit[]; sdkBehind: number | null }>();
    const since = (commit: string) => {
        let found = memo.get(commit);
        if (!found) {
            const log = git(root, 'log', '--no-renames', '--format=%x00%H', '--name-only', `${commit}..${head}`) ?? '';
            const pin = (at: string) => git(root, 'rev-parse', `${at}:vendor/rs-sdk`)?.trim() ?? null, from = pin(commit), to = pin(head);
            const count = !from || !to ? null : from === to ? '0' : git(join(root, 'vendor', 'rs-sdk'), 'rev-list', '--count', `${from}..${to}`);
            found = {
                commits: log.split('\0').slice(1).map(part => { const [id, ...names] = part.split('\n').filter(Boolean); return { id: id!, files: names }; }),
                sdkBehind: count === null ? null : Number(count),
            };
            memo.set(commit, found);
        }
        return found;
    };
    // A whole practice route of the account's own order proves each of its rows too.
    const route = cuts.length ? ready.get(readyOrderKey(ironmanOrderName(account), cuts)) : undefined;
    return rows.map(row => {
        const newest = [ready.get(row), route].flatMap(proof => {
            const commit = proof && proofCommit(proof.practice), commits = commit ? ageOf(commit) : null;
            return commit && commits !== null ? [{ commit, commits }] : [];
        }).sort((a, b) => a.commits - b.commits)[0];
        if (!newest) return { row, commit: null, sdkBehind: null, own: 0, ownFiles: [], shared: 0 };
        const { commits, sdkBehind } = since(newest.commit);
        return { row, commit: newest.commit, sdkBehind, ...rowChanges(files.get(row) ?? new Set(), commits, uses, order.length) };
    });
}

/** The proofs of the next rows of a run, from the file of the last call while the code, the ready list and the rows stay the same. To work them out takes 2 s. */
export async function nextRowProofs(main: string, account: string, rows: readonly string[]): Promise<RowProof[]> {
    const head = git(main, 'rev-parse', 'HEAD')?.trim();
    if (!head) throw Error(`git cannot read the commit of ${main}`);
    const file = join(main, '.practice', 'ready-proof', `${account}.json`), key = [head, rows.join(), ...[join(main, READY_LIST), import.meta.path].map(f => Bun.hash(readFileSync(f)).toString(36))].join(' ');
    try {
        const kept = JSON.parse(readFileSync(file, 'utf8')) as { key: string; proofs: RowProof[] };
        if (kept.key === key) return kept.proofs;
    } catch { /* the first call, or a damaged file */ }
    const proofs = await rowProofs(account, rows, head, main);
    try { writeAtomicFile(file, JSON.stringify({ key, proofs }), { ensureDir: true, maxRetries: 0 }); } catch { /* the next call works them out again */ }
    return proofs;
}

const many = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const baseName = (file: string) => posix.basename(file);
/** The rows of one run whose proof is old, in one line. Null when no proof is old. */
export function proofLine(account: string, proofs: readonly RowProof[]): string | null {
    const old = proofs.filter(p => p.commit === null || p.sdkBehind !== 0 || p.own > 0);
    if (!old.length) return null;
    const pins = Math.max(0, ...old.map(p => p.sdkBehind ?? 0)), behind = old.filter(p => p.sdkBehind !== 0 && p.commit !== null).length;
    const words = old.map(p => p.commit === null ? `${p.row} has no proof with a commit`
        : `${p.row} ${p.own ? `${many(p.own, 'commit')} since (${p.ownFiles.slice(0, 2).map(baseName).join(', ')}${p.ownFiles.length > 2 ? `, +${p.ownFiles.length - 2}` : ''})` : 'own code not changed'}`);
    return `proof   ${account} next rows: ${behind ? `${behind === proofs.length ? 'each' : behind} proof older than the SDK pin${pins ? ` (${many(pins, 'commit')})` : ''}; ` : ''}${words.join('; ')}. Details: bun tools/ready-proof.ts`;
}

/** One row in full. */
export function proofWords(p: RowProof): string {
    if (p.commit === null) return `${p.row}: no proof with a commit that git knows`;
    const sdk = p.sdkBehind === 0 ? 'the SDK pin of now' : p.sdkBehind === null ? 'an SDK pin that is not in this checkout' : `proof older than the SDK pin by ${many(p.sdkBehind, 'commit')}`;
    return `${p.row}: proof at ${p.commit}, ${sdk}; ${many(p.own, 'commit')} since changed its own code${p.ownFiles.length ? ` (${p.ownFiles.join(', ')})` : ''}, ${p.shared} more changed only shared code`;
}

if (import.meta.main) {
    const args = process.argv.slice(2), value = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
    const known = new Set(['--account', '--rows', '--all']), bad = args.find((a, i) => a.startsWith('--') ? !known.has(a) : !['--account', '--rows'].includes(args[i - 1] ?? ''));
    if (bad) { console.error(`ready-proof: unknown argument ${bad}\nusage: bun tools/ready-proof.ts [--account <name>] [--rows <row,row>] [--all]`); process.exit(2); }
    const main = resolve(mainCheckout(ROOT)), { readRace } = await import('./race-read');
    const race = readRace(main, Date.now()), account = value('--account'), rows = value('--rows')?.split(',');
    const runs = race.runs.filter(r => r.state !== 'done' && (!account || r.account.toLowerCase() === account.toLowerCase()));
    const jobs = runs.length || !account ? runs.map(r => ({ account: r.account, left: r.nextRows })) : [{ account, left: accountPlanSchedule(account).order.map(r => r.id) }];
    if (!jobs.length) console.log('No run is in play. Name one with --account.');
    for (const { account, left } of jobs) {
        console.log(`${account}, against the code of the main checkout:`);
        const proofs = rows || args.includes('--all') ? await rowProofs(account, rows ?? left, 'HEAD', main) : await nextRowProofs(main, account, left.slice(0, NEXT_ROWS));
        for (const p of proofs) console.log(`  ${proofWords(p)}`);
    }
    process.exit(0);
}
