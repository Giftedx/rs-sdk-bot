// Prints one line for each recent fast-fail loop recorded in the main checkout results file, then one line for each error
// that ended short runs of 3 or more accounts in 24 h (crossAccountFaults), then the accounts that the swarm holds after
// repeated ok runs with no change (packages/core/src/noop-runs.ts). It reads the files and changes nothing.
// Usage: bun tools/fail-loops.ts [hours]
//        bun tools/fail-loops.ts --fixes
// --fixes answers two questions: which faults have no check, and which fixes did a live run confirm? The faults and their
// checks come from the table of research/catch-ledger.md. The state of each fix comes from the live stage logs: each stage
// try names its release, and the reflog of the main checkout tells the commit at which that release first played.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crossAccountFaults, crossAccountLines, failLoops, loopLines, readRecentResults } from '../packages/core/src/fail-loops';
import { noOpLines, noOpRunsFile, readNoOpRuns } from '../packages/core/src/noop-runs';
import type { StageTry } from '../scripts/ironman-live-run/stage-clock';

export * from '../packages/core/src/fail-loops';

export interface LedgerRow { pr: string; fault: string; foundBy: string; failure: string | null; check: string | null }
/** The rows of the tables of research/catch-ledger.md. `pr` is `#<number>`, or the name of a branch with no pull request. A cell of `none` is null. `failure` is the text of the live failure, without its code marks. */
export const ledgerRows = (text: string): LedgerRow[] => [...text.matchAll(/^\| (#\d+|`[^`]+`) \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|\s*$/gm)]
    .map(([, pr, fault, foundBy, failure, check]) => ({ pr: pr!.replaceAll('`', ''), fault: fault!, foundBy: foundBy!, failure: failure === 'none' ? null : failure!.replaceAll('`', ''), check: check === 'none' ? null : check! }));

/** A merged change of worker code. `at` is its merge time, and `place` its place in the history of master, the newest first. */
export interface Fix { pr: string; title: string; at: number; place: number; files: string[] }
/** One stage try of a live run, with the place of the commit that its release first played at. */
export interface LiveTry extends StageTry { stage: string; place: number }
export type FixState = 'confirmed live' | 'pending' | 'not live yet' | 'back again';

/** The step of a try that finished a Slayer task: the training is one step of many hours, so each task of it counts. */
const TASK_STEP = 'scripts/route/slayer-training.ts 99';
/**
 * What the live tries, the oldest first, say of the fix of one fault. `failure` is the text of the live failure. `by` is
 * the stage that tells it.
 * - not live yet: no try played on a release that holds the fix.
 * - back again: on such a release, the failure came again.
 * - confirmed live: on such a release, the step that failed has finished.
 * - pending: none of these. A fault with no live failure stays pending, because its code can play live without its case.
 *   So does a failure outside a step: an outage or another player made it, and a later pass does not show the case again.
 */
export function fixState(fix: Pick<Fix, 'place'>, failure: string | null, tries: readonly LiveTry[]): { state: FixState; by: string | null } {
    const holds = tries.filter(t => t.place <= fix.place);
    const failed = (t: LiveTry) => failure !== null && t.reason?.includes(failure);
    if (!holds.length) return { state: 'not live yet', by: null };
    const again = holds.find(failed), before = tries.findLast(t => t.place > fix.place && failed(t));
    if (again) return { state: 'back again', by: again.stage };
    const step = before?.step, passed = step && holds.find(t => t.ok.includes(step) || step === TASK_STEP && t.tasks > 0);
    return passed ? { state: 'confirmed live', by: passed.stage } : { state: 'pending', by: null };
}

/** A live failure gets its fix within this time. */
const FAULT_MS = 12 * 3600_000;
/** The live stage tries of all accounts since `from`. The place of a release is that of the commit at its first try. */
async function liveTries(main: string, from: number, placeAt: (at: number) => number): Promise<LiveTry[]> {
    const { countText, stageLogNames } = await import('../scripts/ironman-live-run/stage-clock'), { stageLogsRoot } = await import('../scripts/ironman-live-run/stage-logs');
    const root = stageLogsRoot(join(main, '.practice', 'ironman-live-run')), out: (StageTry & { stage: string })[] = [];
    for (const account of existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) : []) for (const name of stageLogNames(readdirSync(join(root, account)))) {
        const file = join(root, account, name);
        if (statSync(file).mtimeMs >= from) out.push(...countText(readFileSync(file, 'utf8')).tries.map(t => ({ ...t, stage: `${account} ${name.slice(0, -'.log'.length)}` })));
    }
    const first = new Map<string, number>();
    for (const t of out) if (t.release) first.set(t.release, Math.min(first.get(t.release) ?? Infinity, t.at));
    return out.map(t => ({ ...t, place: placeAt(t.release ? first.get(t.release)! : t.at) })).sort((a, b) => a.at - b.at);
}

/** What a live worker runs: its code and the game data, with no test and no bench case. */
const LIVE_CODE = /^(?:packages\/(?:core|workers|knowledge)\/|scripts\/(?!measure\/)).*(?<!\.test|-cases)\.(?:ts|js)$|^knowledge\/.*\.json$/;

async function printFixes(here: string, main: string): Promise<void> {
    const { git } = await import('./ready-proof'), rows = Map.groupBy(ledgerRows(readFileSync(join(here, 'research', 'catch-ledger.md'), 'utf8')), r => r.pr);
    const log = git(here, 'log', 'origin/master', '--first-parent', '-m', '-n', '400', '--format=%x00%H%x1f%ct%x1f%s%x1f%b%x1f', '--name-only') ?? '';
    const merged = log.split('\0').slice(1).map((part, place) => {
        const [id, at, title, body, files] = part.split('\x1f') as [string, string, string, string, string];
        const merge = /^Merge pull request #(\d+)/.exec(title)?.[1], number = merge ?? /\(#(\d+)\)$/.exec(title)?.[1], pr = number ? `#${number}` : '';
        return { id, pr, title: merge ? body.trim().split('\n')[0]! : title.replace(/ \(#\d+\)$/, ''), at: Number(at) * 1000, place, files: files.trim().split('\n').filter(f => LIVE_CODE.test(f)) };
    });
    const oldest = merged.findLastIndex(m => rows.has(m.pr)), fixes = merged.slice(0, oldest + 1).filter(m => m.pr && (rows.has(m.pr) || m.files.length));
    if (!fixes.length) { console.log('no fix of the ledger is among the last 400 commits of master'); return; }
    // The main checkout only moves forward on master, so its reflog tells the commit that it held at a time.
    const places = new Map(merged.map(m => [m.id, m.place])), held = (git(main, 'log', '-g', '--format=%H %gd', '--date=unix', 'HEAD') ?? '').trim().split('\n')
        .flatMap(l => { const [id, when] = l.split(' '), at = Number(/\{(\d+)\}/.exec(when ?? '')?.[1]) * 1000; return id && at ? [{ at, place: places.get(id) ?? Infinity }] : []; });
    const tries = await liveTries(main, fixes.at(-1)!.at - FAULT_MS, at => held.find(h => h.at <= at)?.place ?? Infinity);
    const states: FixState[] = [], faults: LedgerRow[] = [], rest: Fix[] = [];
    for (const f of fixes) {
        const own = rows.get(f.pr) ?? [];
        if (!own.length) { rest.push(f); continue; }
        console.log(`${f.pr} ${f.title}`);
        for (const r of own) {
            const { state, by } = fixState(f, r.failure, tries);
            states.push(state); faults.push(r);
            console.log(`  ${state}${by ? ` (${by})` : ''}: ${r.fault} Found by: ${r.foundBy}. Check: ${r.check ?? 'NONE'}`);
        }
    }
    // A ledger row whose change is not on master: its repair is on an open pull request or a branch.
    const known = new Set(fixes.map(f => f.pr)), open = [...rows].filter(([pr]) => !known.has(pr));
    if (open.length) console.log('not merged:');
    for (const [pr, own] of open) for (const r of own) {
        states.push('pending'); faults.push(r);
        console.log(`  ${pr} pending: ${r.fault} Found by: ${r.foundBy}. Check: ${r.check ?? 'NONE'}`);
    }
    if (rest.length) console.log(`changes of worker code with no row in research/catch-ledger.md (add one when the change repairs a fault):`);
    for (const f of rest) console.log(`  ${f.pr} ${fixState(f, null, tries).state === 'not live yet' ? 'not live yet' : 'live'}: ${f.title}`);
    const bare = faults.filter(r => !r.check), demand = faults.filter(r => r.check?.startsWith('bench ')), of = (s: FixState) => states.filter(x => x === s).length;
    console.log(`faults ${faults.length}: ${of('confirmed live')} confirmed live, ${of('pending')} pending (${open.reduce((n, [, own]) => n + own.length, 0)} not merged), ${of('not live yet')} not live yet, ${of('back again')} back again; ${faults.filter(r => r.foundBy === 'live').length} found by a live run`);
    console.log(`checks: ${bare.length} fault${bare.length === 1 ? ' has' : 's have'} none${bare.length ? ` (${bare.map(r => r.pr).join(', ')})` : ''}, and only a bench case on demand holds ${demand.length}${demand.length ? ` (${demand.map(r => r.pr).join(', ')})` : ''}`);
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Prints the faults that repeat: runs that fail fast in a loop, and one error on three or more accounts.\nUsage: bun tools/fail-loops.ts [hours]   (default 2)\n       bun tools/fail-loops.ts --fixes   the state of each merged fix on the live runs, and the faults with no check');
        process.exit(0);
    }
    const hours = Number(argv[0] ?? 2);
    // The main checkout runs the fleet and holds the results: the first worktree of `git worktree list`, as in now.ts.
    const here = resolve(import.meta.dir, '..');
    const list = Bun.spawnSync(['git', '-C', here, 'worktree', 'list', '--porcelain'], { stdout: 'pipe', stderr: 'ignore', windowsHide: true }).stdout.toString();
    const main = resolve(/^worktree (.+)$/m.exec(list)?.[1] ?? here);
    if (argv.includes('--fixes')) { await printFixes(here, main); process.exit(0); }
    const file = process.env.RESULTS_FILE ?? join(main, '.practice', 'results.jsonl');
    console.log(`results ${file}`);
    const rows = readRecentResults(file, 40_000_000), now = Date.now();
    const loops = failLoops(rows, now, { windowMs: hours * 3600_000 });
    if (!loops.length) console.log(`no fast-fail loops in ${hours} h`);
    for (const line of loopLines(loops, 50)) console.log(line);
    const cross = crossAccountFaults(rows, now);
    console.log(cross.length ? `cross-account faults in 24 h (${cross.length}):` : 'no cross-account faults in 24 h');
    for (const line of crossAccountLines(cross, 20)) console.log(`  ${line}`);
    const noops = noOpLines(readNoOpRuns(noOpRunsFile(join(main, '.practice', 'live'))));
    console.log(noops.length ? `no-op holds (${noops.length}): ok runs with no XP, item, position or quest change` : 'no no-op holds');
    for (const line of noops) console.log(`  ${line}`);
}
