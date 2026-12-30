// Prints one line for each recent fast-fail loop recorded in the main checkout results file, then one line for each error
// that ended short runs of 3 or more accounts in 24 h (crossAccountFaults), then the accounts that the swarm holds after
// repeated ok runs with no change (packages/core/src/noop-runs.ts). It reads the files and changes nothing.
// Usage: bun tools/fail-loops.ts [hours]
//        bun tools/fail-loops.ts --fixes
//        bun tools/fail-loops.ts --close <run id | account | log file ...>
// --fixes answers two questions: which faults have no check, and which fixes did a live run confirm? The faults and their
// checks come from the table of research/catch-ledger.md. The state of each fix comes from the live stage logs: each stage
// try names its release, and the reflog of the main checkout tells the commit at which that release first played.
// --close lists the finished rows that came close to a failure, the closest first (closeCalls). It reads the stage logs of
// one hosted run (run-files.ts takes them in about 10 s), of one live account, or the given files.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { crossAccountFaults, crossAccountLines, failLoops, loopLines, readRecentResults } from '../packages/core/src/fail-loops';
import { levelForXp } from '../packages/core/src/xp-curve';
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

/** One finished row that came close to a failure. `left` is the lowest share of the Hitpoints level that its signs give, or null. */
export interface CloseCall { row: string; left: number | null; signs: string[]; line: string }
/** Low Hitpoints that the content makes by design: the step and the reason. */
const BY_DESIGN: { step: RegExp; why: string }[] = [
    { step: /quester\.ts sweep viking\b/, why: 'the last form of Koschei ends The Fremennik Trials at 1 Hitpoint' },
];
/** Hitpoints under this share of the level are a close call. */
const LOW_HP = 0.25;
/** Most steps of a quest have 3 to 5 tries, so the third repeat is a close call. */
const LATE_ATTEMPT = 3;
/** A pause that reaches this share of the stall limit is a close call. */
const LONG_IDLE = 0.5, STALL_TICKS = 1_200;
/**
 * The close calls of one stage log, one for each finished row. `level` is the Hitpoints level at the start of the log, and
 * the answer holds the level at its end. A log with no plan rows is one row, `name`, which is green when its last result is.
 *
 * The signs: Hitpoints under a quarter of the level, a flight at low Hitpoints, hits of a quarter of the level that a
 * prayer could stop while no point was left, the last food of the pack eaten in danger, no law rune or coin left after a
 * row that had some, a third repeat of one step, a try of the row that failed before the one that passed, and an idle
 * time of half the stall limit. The level is that of the row start, so a row that trains Hitpoints can hide a close call.
 */
export function closeCalls(text: string, name: string, level = 10): { calls: CloseCall[]; level: number } {
    interface Sign { left: number | null; text: string; line: string }
    const calls: CloseCall[] = [], failed = new Map<string, Sign>(), whole = !/^PLAN_ROW_START /m.test(text);
    let row = whole ? name : '', signs: Sign[] = [], step: Sign[] = [], hits: { damage: number; count: number; by: Set<string>; line: string } | null = null, held: Record<string, number> = {}, steps = 0, ok = false, low: number | null = null, tries = new Map<string, Sign>();
    const json = (line: string): any => { try { return JSON.parse(/\{.*\}/.exec(line)?.[0] ?? '{}'); } catch { return {}; } };
    const add = (left: number | null, sign: string, line: string) => { step.push({ left, text: sign, line }); };
    const hp = (now: number, line: string) => {
        if (now <= 0) return;
        low = Math.min(low ?? 1, now / level);
        if (now < level * LOW_HP) add(now / level, `${now} of ${level} Hitpoints`, line);
    };
    /** The step of the pending signs is known at its end. */
    const endStep = (command: string) => {
        if (hits && hits.damage >= level * LOW_HP) add(null, `0 prayer points at ${hits.count} hits for ${hits.damage} by ${[...hits.by].join(', ')}`, hits.line);
        hits = null;
        step.push(...tries.values()); tries = new Map();
        const design = BY_DESIGN.some(d => d.step.test(command));
        // A sign with no Hitpoints of its own takes the lowest ones of its step.
        signs.push(...step.filter(x => !(design && x.left !== null)).map(x => x.left === null && low !== null && !design ? { ...x, left: low, text: `${x.text} (lowest Hitpoints ${Math.round(low * 100)}%)` } : x));
        step = []; low = null;
    };
    const endRow = (green: boolean) => {
        endStep('');
        const before = failed.get(row);
        if (green && before) signs.push(before);
        if (green && signs.length) {
            const worst = signs.reduce((a, b) => (b.left ?? 1) < (a.left ?? 1) ? b : a);
            calls.push({ row, left: worst.left, signs: [...new Set([worst, ...signs].map(x => x.text))], line: worst.line });
        }
        signs = [];
    };
    for (const raw of text.split('\n')) {
        const line = raw.replace(/^(?:\[[^\]]*\])+ /, '');
        const kind = /^[A-Z][A-Z_]+/.exec(line)?.[0];
        if (kind === 'PLAN_ROW_START') { signs = []; step = []; hits = null; low = null; tries = new Map(); row = json(line).row ?? ''; }
        else if (kind === 'PLAN_ROW_STEP') { endStep(json(line).step ?? ''); steps++; }
        else if (kind === 'PLAN_ROW_DONE') endRow(true);
        else if (kind === 'START') steps = 0;
        else if (kind === 'STAGE_STATE') {
            const state = json(line), items = state.items ?? {};
            // The state comes after the end of its row, so a count that ran out belongs to the row before it.
            for (const item of ['Law rune', 'Coins']) if (held[item] && !items[item] && row) calls.push({ row, left: null, signs: [`${held[item]} ${item === 'Coins' ? 'coins' : 'law runes'} at the start, 0 at the end`], line: line.slice(0, 120) });
            held = items;
            level = Math.max(10, levelForXp(Number(state.skills?.Hitpoints ?? 0)));
        } else if (kind === 'RESULT') {
            ok = /^RESULT ok/.test(line);
            const min = /\bhpMin=(\d+)/.exec(line);
            if (min) hp(Number(min[1]), line);
            // An offline wait for another player or for a shop is planned.
            if (!ok && row && !/wait_offline=/.test(line)) failed.set(row, { left: null, text: `an earlier try failed: ${line.split('RESULT fail ').at(-1)!.replace(/  xp=.*/, '').slice(0, 90)}`, line });
        } else if (kind === 'EAT_GUARD') {
            // One session can play several steps. Its lowest Hitpoints belong to a step only when it played no more than one.
            const now = json(line).hp?.[1];
            if (steps === 0 && typeof now === 'number') hp(now, line);
            steps = 0;
        } else if (kind === 'HP_FLOOR') {
            const [, now, max] = /\bhp=(\d+)\/(\d+)/.exec(line) ?? [];
            // The level can rise in a row, and this line gives the present one.
            if (max) level = Number(max);
            if (/^HP_FLOOR escape/.test(line)) add(Number(now) / Number(max), `a flight at ${now} of ${max} Hitpoints`, line);
            else if (/^HP_FLOOR eat .*\bleft=0\b/.test(line)) add(null, `the last food eaten at ${now} of ${max} Hitpoints`, line);
        } else if (kind === 'PRAYER_DAMAGE') {
            const hit = json(line);
            if (hit.points !== 0 || hit.reason !== 'protectable') continue;
            hits ??= { damage: 0, count: 0, by: new Set(), line };
            hits.damage += hit.damage; hits.count++;
            if (hit.candidate?.name) hits.by.add(hit.candidate.name);
        } else if (kind === 'QUEST_RETRY') {
            const retry = json(line);
            if (retry.attempt >= LATE_ATTEMPT) tries.set(retry.label, { left: null, text: `repeat ${retry.attempt} of ${retry.label}`, line });
        } else if (kind === 'LEDGER') {
            const idle = Number(/longestIdle=(\d+)/.exec(line)?.[1] ?? 0);
            if (idle >= STALL_TICKS * LONG_IDLE) add(null, `${idle} idle ticks of the ${STALL_TICKS} that stop a stage`, line);
        }
    }
    if (whole) endRow(ok);
    return { calls, level };
}

/**
 * The worker logs of a hosted run by seed, from the paths below the folder of the run. A route and a row probe also keep a
 * copy of each log in `output`, so those copies count only for a bench case, which has no other log.
 */
export function seedLogs(paths: readonly string[]): { where: string; files: string[] }[] {
    const seeds = new Map<string, string[]>();
    for (const path of paths) {
        if (!path.endsWith('.log') || path.endsWith('.bench.log')) continue;
        const parts = path.split(/[\\/]/), seed = parts.find(p => /^seed-\d+$/.test(p)) ?? /-s(\d+)(?:-|$)/.exec(parts[0]!)?.[0].replace(/^-s(\d+)-?$/, 'seed-$1') ?? parts[0]!;
        seeds.set(seed, [...seeds.get(seed) ?? [], path]);
    }
    const nameOf = (path: string) => path.split(/[\\/]/).at(-1)!, copy = (path: string) => /[\\/]output[\\/]/.test(path);
    return [...seeds].map(([where, all]) => {
        const own = all.some(f => !copy(f)) ? all.filter(f => !copy(f)) : all;
        return { where, files: [...new Map(own.map(f => [nameOf(f), f])).values()].sort((a, b) => nameOf(a) < nameOf(b) ? -1 : 1) };
    });
}

/** The logs of `target`: a hosted run, a live account or files. `where` names the seed, the account or the file. */
async function closeLogs(here: string, main: string, target: readonly string[]): Promise<{ where: string; files: string[] }[]> {
    const [first = ''] = target;
    if (/^\d+$/.test(first)) {
        const root = join(here, '.practice', 'run-files', first);
        const get = (...only: string[]) => Bun.spawnSync(['bun', join(here, 'tools', 'run-files.ts'), first, '.log', ...only, '--get'], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        // The small artifact of a route holds its logs without the trace. A bench of single cases has no such artifact.
        let got = get('--artifact', 'probe-inputs');
        if (got.exitCode === 2) got = get();
        if (got.exitCode) throw Error(`run ${first}: ${got.stderr.toString().trim()}`);
        return seedLogs(got.stdout.toString().split('\n').map(l => l.trim()).filter(l => l.startsWith(root)).map(l => l.slice(root.length + 1)))
            .map(({ where, files }) => ({ where, files: files.map(f => join(root, f)) }));
    }
    if (target.every(existsSync)) return target.map(f => ({ where: f, files: [f] }));
    const { stageLogNames } = await import('../scripts/ironman-live-run/stage-clock'), { stageLogsRoot } = await import('../scripts/ironman-live-run/stage-logs');
    const dir = join(stageLogsRoot(join(main, '.practice', 'ironman-live-run')), first);
    if (!existsSync(dir)) throw Error(`${first} is no run id, no live account and no file`);
    return [{ where: first, files: stageLogNames(readdirSync(dir)).map(f => join(dir, f)) }];
}

async function printClose(here: string, main: string, target: readonly string[]): Promise<void> {
    const all: (CloseCall & { where: string })[] = [], logs = await closeLogs(here, main, target);
    for (const { where, files } of logs) {
        let level = 10;
        for (const file of files) {
            const found = closeCalls(readFileSync(file, 'utf8'), file.split(/[\\/]/).at(-1)!.replace(/\.log$/, ''), level);
            level = found.level;
            all.push(...found.calls.map(c => ({ ...c, where })));
        }
    }
    all.sort((a, b) => (a.left ?? 1) - (b.left ?? 1) || b.signs.length - a.signs.length);
    for (const c of all) console.log(`${c.row} (${c.where}): ${c.signs.join('; ')}\n    ${c.line.slice(0, 260)}`);
    console.log(`close calls ${all.length} of finished rows in ${logs.length} seed${logs.length === 1 ? '' : 's'}, account or file. By design and not listed: ${BY_DESIGN.map(d => d.why).join('; ')}.`);
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Prints the faults that repeat: runs that fail fast in a loop, and one error on three or more accounts.\nUsage: bun tools/fail-loops.ts [hours]   (default 2)\n       bun tools/fail-loops.ts --close <run id | account | log file ...>   the finished rows that came close to a failure\n       bun tools/fail-loops.ts --fixes   the state of each merged fix on the live runs, and the faults with no check');
        process.exit(0);
    }
    const hours = Number(argv[0] ?? 2);
    // The main checkout runs the fleet and holds the results: the first worktree of `git worktree list`, as in now.ts.
    const here = resolve(import.meta.dir, '..');
    const list = Bun.spawnSync(['git', '-C', here, 'worktree', 'list', '--porcelain'], { stdout: 'pipe', stderr: 'ignore', windowsHide: true }).stdout.toString();
    const main = resolve(/^worktree (.+)$/m.exec(list)?.[1] ?? here);
    if (argv[0] === '--close') { await printClose(here, main, argv.slice(1)); process.exit(0); }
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
