// Which other open pull requests change the files of a row, or the files of this branch? A hosted run or a merge can
// prove code that another branch replaces the same hour, and two branches can repair one worker in two ways.
// tools/hosted-route.ts and tools/hosted-bench.ts print these lines when they start a run. They never stop it.
//
// Usage: bun tools/branch-overlap.ts [--row <plan row>] [--ref <branch>]
//   --row  the row whose files count; without it, the row that plays live now
//   --ref  the branch that starts or merges; without it, the branch of this checkout
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { releaseFiles } from '../packages/core/src/worker-release';
import { stageLogNames } from '../scripts/ironman-live-run/stage-clock';

const root = resolve(import.meta.dir, '..');
export interface OpenPr { number: number; branch: string; title: string; files: readonly string[] }

export const OVERLAP_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:60,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number title headRefName files(first:100){nodes{path}}}}}}`;
export function openPrs(answer: unknown): OpenPr[] {
    const nodes = (answer as { data?: { repository?: { pullRequests?: { nodes?: { number: number; title: string; headRefName: string; files: { nodes: { path: string }[] } | null }[] } } } })?.data?.repository?.pullRequests?.nodes ?? [];
    return nodes.map(n => ({ number: n.number, branch: n.headRefName, title: n.title, files: (n.files?.nodes ?? []).map(f => f.path) }));
}

/** Documents, tests and generated lists change in most branches and play no row. */
const QUIET = /\.md$|\.test\.ts$|(?:^|\/)(?:practice-ticks|ready-rows|capability-owner-ideas)\.(?:json|ts)$/;
const MOST = 8;
const short = (files: readonly string[], most: number): string => files.slice(0, most).join(', ') + (files.length > most ? ` and ${files.length - most} more` : '');

/**
 * A line for each pull request that conflicts with this branch, one line for those that change the same files and still
 * merge, and one line for those that change other files of the row. The row line leaves out packages/core, because
 * almost every row loads it.
 */
export function overlapLines(o: { prs: readonly OpenPr[]; branch: string; own: readonly string[]; conflicts?: (pr: OpenPr) => readonly string[]; row?: string; rowFiles?: readonly string[] }): string[] {
    const own = new Set(o.own.filter(f => !QUIET.test(f))), row = new Set((o.rowFiles ?? []).filter(f => !QUIET.test(f) && !f.startsWith('packages/core/')));
    const others = o.prs.filter(p => p.branch !== o.branch).map(p => ({ p, same: p.files.filter(f => own.has(f)), row: p.files.filter(f => row.has(f)), both: p.files.filter(f => o.own.includes(f)) }));
    const clash = others.flatMap(f => { const files = f.both.length ? o.conflicts?.(f.p) ?? [] : []; return files.length ? [{ p: f.p, files }] : []; });
    const hit = new Set(clash.map(c => c.p.number)), same = others.filter(f => f.same.length && !hit.has(f.p.number)), touched = others.filter(f => f.row.length && !f.same.length && !hit.has(f.p.number));
    const list = (found: typeof others, files: (f: typeof others[number]) => string[]) => short(found.map(f => `#${f.p.number} (${files(f)[0]!.split('/').at(-1)})`), MOST);
    return [
        ...clash.map(c => `OVERLAP #${c.p.number} ${c.p.branch} conflicts with this branch in ${short(c.files, 3)}`),
        ...(same.length ? [`OVERLAP the same files, no conflict: ${list(same, f => f.same)}`] : []),
        ...(touched.length ? [`OVERLAP files of ${o.row}: ${list(touched, f => f.row)}`] : []),
    ];
}

/** The files that the steps of a plan row load. */
export async function rowFilesOf(row: string): Promise<string[]> {
    const { PLAN_ROWS } = await import('../scripts/ironman-live-run/plan-stages');
    const spec = PLAN_ROWS[row];
    const scripts = [...new Set((spec && 'steps' in spec ? spec.steps : []).map(s => s.text.split(' ')[0]!).filter(s => existsSync(join(root, s))))];
    return scripts.length ? [...releaseFiles(scripts, root)] : [];
}

/** The row that plays live now: the newest row log of a live run, when it grew in the last 15 minutes. */
export function liveRow(main: string, now = Date.now()): string | undefined {
    const logs = join(main, '.practice', 'ironman-live-run', 'logs');
    if (!existsSync(logs)) return undefined;
    const rows = readdirSync(logs).flatMap(account => {
        const dir = join(logs, account);
        return statSync(dir).isDirectory() ? stageLogNames(readdirSync(dir)).flatMap(f => { const m = /^plan-\d+-(.+)\.log$/.exec(f); return m ? [{ row: m[1]!, at: statSync(join(dir, f)).mtimeMs }] : []; }) : [];
    });
    const last = rows.sort((a, b) => b.at - a.at)[0];
    return last && now - last.at < 15 * 60_000 ? last.row : undefined;
}

/** The lines for a branch that starts a hosted run or merges. A failure of git or GitHub gives no lines and stops nothing. */
export async function branchOverlap(o: { ref: string; branch?: string; row?: string; main?: string }): Promise<string[]> {
    try {
        const run = (cmd: string, args: string[]) => {
            const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 20_000 });
            if (r.status !== 0) throw Error(`${cmd} ${args[0]}: ${(r.stderr || 'no answer').trim().slice(0, 160)}`);
            return r.stdout;
        };
        const branch = (o.branch ?? o.ref).replace(/^origin\//, ''), row = o.row ?? liveRow(o.main ?? mainCheckout(root));
        const own = run('git', ['diff', '--name-only', `origin/master...${o.ref}`]).split('\n').filter(Boolean);
        run('git', ['fetch', '--quiet', 'origin']);
        const conflicts = (pr: OpenPr) => {
            const r = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', o.ref, `origin/${pr.branch}`], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 20_000 });
            return r.status === 1 ? r.stdout.split('\n').slice(1).filter(Boolean) : [];
        };
        const prs = openPrs(JSON.parse(run('gh', ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${OVERLAP_QUERY}`])));
        return overlapLines({ prs, branch, own, conflicts, ...(row ? { row, rowFiles: await rowFilesOf(row) } : {}) });
    } catch (e) { return [`OVERLAP not checked: ${e instanceof Error ? e.message : e}`]; }
}

if (import.meta.main) {
    const { values } = parseArgs({ options: { row: { type: 'string' }, ref: { type: 'string' } } });
    const ref = values.ref ?? spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim();
    const lines = await branchOverlap({ ref, ...(values.row ? { row: values.row } : {}) });
    console.log(lines.length ? lines.join('\n') : 'No other open pull request changes these files.');
}
