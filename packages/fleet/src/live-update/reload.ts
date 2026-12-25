import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { workspaceRoot } from '../../../core/src/build-workspace-root';
import { readLease, releaseLease, takeLease } from '../../../core/src/controllers';
import { writeLiveUpdate, type LiveUpdateMark } from '../../../core/src/live-reload';
import { hasStopFile } from '../../../core/src/practice-paths';
import { spawnSyncTimed } from '../../../core/src/proc';
import { RECOVERY_SCRIPT } from '../../../core/src/session-recovery-permit';
import { cachedReleaseFiles } from '../../../core/src/worker-release';
import { fetchMaster, GIT_TIMEOUT_MS, gitIn, LS_MASTER, masterCommit, nonInteractiveGitEnv, ORIGIN_MASTER, type Git } from '../git';
import { applyUpdate } from './adopt';
import { gitHash, importClosure, mergedDeliveryCopies, mergeText, readCheckout, readRebased, rebasableDeliveryEdits, REBASED_FILE } from './inspect';
import { coordinatorHolds, LIVE_SERVER, liveRuns, planUpdate, releaseClosure, type LiveRunsOptions } from './plan';
import { few } from './inspect';
import { clearPendingUpdate, readPendingUpdate, renewedPendingUpdate, writePendingUpdate } from './pending';
import { routeCodeChanged, startRoutePrewarm } from './prewarm';
import { gitlinkAt, moveVendor, patchCollisions, planGitlinkMove, resetVendor, SDK, SDK_PATCH, vendorExact, vendorReleaseFiles, vendorState } from './vendor';

export const DAEMONS: Record<string, string[]> = {
    swarm: ['scripts/swarm.ts'],
    'fleet-agent': ['scripts/fleet-agent.ts'],
    dashboard: ['packages/dashboard/server.ts'],
    'dashboard-publish': ['packages/dashboard/publish.ts'],
};

// The files that make a daemon stale: its import closure. The swarm records the launch release as its source and pins
// it (swarm.ts pinControllerRelease), and controlled recovery runs only while that is the current launch release
// (session-recovery.ts executeControlledLiveRecovery). The launch release also holds files that the swarm does not
// import (the Ironman live runner, the recovery runner, the files that its sources name), so the swarm also reloads
// when one of them changes.
export function launchReleaseFiles(root: string): string[] {
    // cachedLaunchRevision hashes the release of no entries: every file in it moves the swarm's source.
    return [...new Set([...cachedReleaseFiles([], root), ...cachedReleaseFiles(['scripts/session-check.ts', RECOVERY_SCRIPT], root)])];
}

export function daemonFiles(name: string, starts: readonly string[], root: string,
    imports: (starts: readonly string[], root: string) => readonly string[] = importClosure,
    launch: (root: string) => readonly string[] = launchReleaseFiles): string[] {
    return name === 'swarm' ? [...imports(starts, root), ...launch(root)] : [...imports(starts, root)];
}

// The daemons whose files hold a changed file.
export function reloadsFor(incoming: readonly string[], closures: Readonly<Record<string, readonly string[]>>): string[] {
    const changed = new Set(incoming);
    return Object.keys(closures).filter(name => closures[name]!.some(f => changed.has(f))).sort();
}

// Worker release files that moveVendor/resetVendor will touch on disk, including patched files stripped and reapplied
// across a gitlink checkout or patch reset even when their patch hunk itself is unchanged.
export function plannedVendorRelease(input: {
    resets: boolean;
    oldPatch: string;
    nextPatch: string;
    link?: { ok: true; release: readonly string[] } | null;
    linkPatch: string;
    linkNextPatch?: string;
    trees?: readonly string[];
}): string[] {
    const out = new Set<string>();
    const addPatch = (patch: string) => {
        if (!patch) return;
        for (const f of vendorReleaseFiles('', patch, input.trees)) out.add(f);
    };
    if (input.resets) {
        addPatch(input.oldPatch);
        addPatch(input.nextPatch);
    }
    if (input.link?.ok) {
        for (const f of input.link.release) out.add(f);
        addPatch(input.linkPatch);
        addPatch(input.linkNextPatch ?? '');
    }
    return [...out].sort();
}

// One update of a checkout at a time: the fleet agent answers each merge, and a person or an agent often starts an
// update by hand for the same merge. Two at once collide at the index, or write two reload marks, and each daemon then
// restarts twice. The second one waits, and finds the checkout current. A pass is shorter than LOCK_STALE_MS.
export const LIVE_UPDATE_LOCK = join('.practice', 'live-update.lock');
export const LOCK_WAIT_MS = 90_000;
const LOCK_STALE_MS = 5 * 60_000;

type Fetched = { ok: true; seconds: number | null } | { ok: false; line: string };
// Brings origin/master to the head of master on GitHub. It fetches only when that head is new here. `told` is the head
// that the caller has just read from GitHub (the fleet agent), so this pass does not ask again.
export function bringMaster(git: Git, told: string | null): Fetched {
    const here = () => { const r = git('rev-parse', '--verify', '--quiet', ORIGIN_MASTER); return r.ok ? r.out : null; };
    let head = told;
    if (!head) {
        const asked = git(...LS_MASTER);
        head = asked.ok ? masterCommit(asked.out) : null;
        if (!head) return { ok: false, line: `RESULT fail live-update ls-remote: ${asked.ok ? 'origin has no master branch' : asked.out.slice(0, 200)}` };
    }
    const known = here();
    if (known === head) return { ok: true, seconds: null };
    const started = performance.now(), fetch = git(...fetchMaster(known !== null));
    // Each worktree of this repository shares origin/master. When a different fetch moves it first, this fetch cannot
    // lock the name, but the commit is here.
    if (!fetch.ok && here() !== head) return { ok: false, line: `RESULT fail live-update fetch: ${fetch.out.slice(0, 200)}` };
    return { ok: true, seconds: (performance.now() - started) / 1000 };
}

// Usage: [--dry] [--head=<commit>]
export async function runLiveUpdateCli(
    root = resolve(import.meta.dir, '../../../..'),
    argv: readonly string[] = process.argv,
    env: Record<string, string | undefined> = process.env,
    log: (line: string) => void = console.log,
    deps: { spawnSync?: typeof spawnSyncTimed; lockWaitMs?: number } = {},
): Promise<number> {
    const spawnSync = deps.spawnSync ?? spawnSyncTimed;
    const dry = argv.includes('--dry');
    const finish = (line: string, code = 0): number => { log(line); return code; };
    // An update that this pass cannot land has no use for a drain: its mark would hold new starts and trades, and ask
    // runs to log out (swarm.ts drainStopAccounts), until it ages out. So the pass removes the mark. A failed git call
    // keeps it, because the next pass can land the update and renews the mark.
    const cannotLand = (line: string): number => { if (!dry) clearPendingUpdate(root); return finish(line); };
    if (env.LIVE_UPDATE === '0') return cannotLand('RESULT ok live-update off (LIVE_UPDATE=0)');
    for (const flag of ['live-update', 'coordinator', 'swarm'] as const) {
        if (hasStopFile(flag, root)) {
            return cannotLand(flag === 'live-update' ? 'RESULT ok live-update paused by stop file' : `RESULT ok live-update paused by stop-${flag}`);
        }
    }
    const told = /^--head=([0-9a-f]{40}|[0-9a-f]{64})$/.exec(argv.find(a => a.startsWith('--head=')) ?? '')?.[1] ?? null;
    const land = () => landMaster({ root, env, log, finish, cannotLand, spawnSync, dry, told });
    if (dry) return land();
    const lock = join(root, LIVE_UPDATE_LOCK), until = Date.now() + (deps.lockWaitMs ?? LOCK_WAIT_MS);
    mkdirSync(join(root, '.practice'), { recursive: true });
    while (!takeLease(lock, process.pid, { staleMs: LOCK_STALE_MS })) {
        if (Date.now() >= until) return finish(`RESULT fail live-update lock: process ${readLease(lock)?.pid ?? '(ended)'} updates this checkout`, 1);
        await Bun.sleep(500);
    }
    try { return land(); } finally { releaseLease(lock); }
}

function landMaster({ root, env, log, finish, cannotLand, spawnSync, dry, told }: {
    root: string;
    env: Record<string, string | undefined>;
    log: (line: string) => void;
    finish: (line: string, code?: number) => number;
    cannotLand: (line: string) => number;
    spawnSync: typeof spawnSyncTimed;
    dry: boolean;
    told: string | null;
}): number {
    const target = 'origin/master', git = gitIn(root, GIT_TIMEOUT_MS, spawnSync);
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    if (!branch.ok) return finish(`RESULT fail live-update branch: ${branch.out.slice(0, 200)}`, 1);
    if (branch.out !== 'master') return cannotLand(`RESULT ok live-update none: checkout is on ${branch.out}`);
    const fetched = bringMaster(git, told);
    if (!fetched.ok) return finish(fetched.line, 1);
    try {
        const read = readCheckout(git, root, target);
        const mergedCache = join(root, '.practice', 'live-update-merged.json');
        let cache: Record<string, true> = {};
        try { cache = JSON.parse(readFileSync(mergedCache, 'utf8')); } catch { /* none yet */ }
        const merged = (url: string) => {
            if (Object.hasOwn(cache, url) && cache[url]) return true;
            const p = spawnSync(['gh', 'pr', 'view', url, '--json', 'state', '--jq', '.state'], {
                cwd: root,
                env: { ...process.env, GH_PROMPT_DISABLED: '1' },
                stdout: 'pipe',
                stderr: 'pipe',
                windowsHide: true,
                timeout: GIT_TIMEOUT_MS,
            });
            const yes = p.exitCode === 0 && p.stdout.toString().trim() === 'MERGED';
            if (yes) { cache[url] = true; try { writeFileSync(mergedCache, JSON.stringify(cache)); } catch { /* the cache is a speed-up only */ } }
            return yes;
        };
        const copies = read.behind ? mergedDeliveryCopies(root, read.dirty.filter(d => read.incoming.includes(d.path)), merged) : new Set<string>();
        const marked = read.dirty.map(d => copies.has(d.path) ? { ...d, mergedDelivery: true } : d);
        const show = (rev: string) => (path: string) => {
            const p = spawnSync(['git', 'show', `${rev}:${path}`], {
                cwd: root,
                env: nonInteractiveGitEnv(),
                stdout: 'pipe',
                stderr: 'pipe',
                windowsHide: true,
                timeout: GIT_TIMEOUT_MS,
            });
            return p.exitCode === 0 ? p.stdout.toString() : null;
        };
        const rebases = read.behind ? rebasableDeliveryEdits(root, marked, read.incoming,
            { head: show('HEAD'), target: show(target), local: path => { try { return readFileSync(join(root, path), 'utf8'); } catch { return null; } } }, mergeText) : new Map();
        const checkout = { ...read, dirty: marked.map(d => rebases.has(d.path) ? { ...d, rebase: rebases.get(d.path)!.text } : d) };
        const holds = () => coordinatorHolds(root, c => workspaceRoot(root, c));
        const patchMoves = checkout.incoming.includes(SDK_PATCH);
        const sdk = patchMoves ? vendorExact(root) : null;
        const oldPatch = sdk === 'applied' ? readFileSync(join(root, SDK_PATCH), 'utf8') : '';
        const shown = sdk === 'applied' || sdk === 'clean' ? git('show', `${target}:${SDK_PATCH}`) : null, nextPatch = shown?.ok ? shown.out + '\n' : '';
        const inTheWay = shown ? patchCollisions(root, oldPatch, nextPatch) : [];
        const resets = shown !== null && !inTheWay.length;
        // A pin change moves vendor/rs-sdk itself after the pull (moveVendor), so its gitlink is no local edit.
        const linkMoves = checkout.incoming.includes(SDK);
        const linkState = linkMoves ? (sdk ?? vendorExact(root)) : null;
        const link = linkMoves ? planGitlinkMove(gitIn(join(root, SDK)), gitlinkAt(git, 'HEAD'), gitlinkAt(git, target), linkState) : null;
        if (link && !link.ok) return finish(`RESULT ok live-update wait: ${link.reason} (behind ${checkout.behind})`);
        const linkPatch = link?.ok && linkState === 'applied' ? readFileSync(join(root, SDK_PATCH), 'utf8') : '';
        const linkNextPatch = link?.ok
            ? (patchMoves ? nextPatch : existsSync(join(root, SDK_PATCH)) ? readFileSync(join(root, SDK_PATCH), 'utf8') : '')
            : '';
        if (link?.ok) checkout.dirty = checkout.dirty.filter(d => d.path !== SDK);
        const vendorRelease = plannedVendorRelease({ resets, oldPatch, nextPatch, link, linkPatch, linkNextPatch });
        const liveOpts: LiveRunsOptions | undefined = env.FLEET_DIR ? { fleetDir: resolve(env.FLEET_DIR) } : undefined;
        const runs = () => liveRuns(root, LIVE_SERVER, releaseClosure(root), Date.now(), liveOpts);
        const plan = planUpdate({ ...checkout, branch: branch.out, vendorRelease, ...(checkout.behind ? { ...holds(), liveRuns: runs() } : { holds: [], heldFiles: [] }) });
        if (!dry) {
            if (plan.action === 'wait' && plan.drain?.length) {
                const head = git('rev-parse', target);
                const now = Date.now();
                writePendingUpdate(root, renewedPendingUpdate(readPendingUpdate(root, now), { at: now, target: head.ok ? head.out : target, files: plan.drain, others: plan.others ?? [] }));
            } else clearPendingUpdate(root);
        }
        if (plan.action === 'none' && plan.reason === 'current') {
            const state = vendorState(root), held = holds();
            if (state === 'clean' && !dry && !held.holds.length && !held.qualifications.length) {
                const live = vendorReleaseFiles('', readFileSync(join(root, SDK_PATCH), 'utf8')).length ? runs() : [];
                if (live.length) return finish(`RESULT ok live-update vendor: the SDK patch waits for the live run of ${live[0]!.name}`);
                const apply = gitIn(join(root, SDK))('apply', join(root, SDK_PATCH));
                return finish(apply.ok ? `RESULT ok live-update vendor: applied the SDK patch to ${SDK}` : `RESULT fail live-update vendor: ${apply.out.slice(0, 200)}`, apply.ok ? 0 : 1);
            }
            if (state === 'other') return finish(`RESULT ok live-update vendor: ${SDK} does not hold the SDK patch of this commit; bun tools/worktree-setup.ts --reset-vendor restores it`);
        }
        if (plan.action !== 'update') return finish(`RESULT ok live-update ${plan.action}: ${plan.reason}${plan.action === 'wait' ? ` (behind ${checkout.behind})` : ''}`);
        if (dry) return finish(`RESULT ok live-update dry: would move ${checkout.behind} commits, ${checkout.incoming.length} files, adopt ${plan.adopt.length}${patchMoves ? (resets ? `, apply the SDK patch to ${SDK}` : `, keep ${SDK} as it is`) : ''}`);
        const from = git('rev-parse', '--short', 'HEAD').out;
        // The merge that waited longest: `lag` in the result line is the time from it to the end of this update.
        const merges = git('log', '--format=%ct', `HEAD..${target}`), oldest = merges.ok ? Math.min(...merges.out.split('\n').map(Number)) : NaN;
        const before = Object.fromEntries(Object.entries(DAEMONS).map(([name, starts]) => [name, daemonFiles(name, starts, root)]));
        const applied = applyUpdate(git, root, target, plan.adopt);
        if (!applied.ok) return finish(`RESULT fail live-update ${applied.detail}`, 1);
        const rebased = plan.adopt.filter(d => d.rebase !== undefined);
        if (rebased.length) {
            const marks = readRebased(root);
            for (const d of rebased) {
                writeFileSync(join(root, d.path), d.rebase!);
                const h = gitHash(join(root, d.path));
                if (h) marks[d.path] = { hash: h, taskId: rebases.get(d.path)!.taskId };
            }
            try { writeFileSync(join(root, REBASED_FILE), JSON.stringify(marks, null, 1)); } catch { /* the next update then waits on these files */ }
        }
        const closures = Object.fromEntries(Object.entries(DAEMONS).map(([name, starts]) => [name, [...before[name]!, ...daemonFiles(name, starts, root)]]));
        const reload = reloadsFor(checkout.incoming, closures), to = git('rev-parse', '--short', 'HEAD').out;
        const mark: LiveUpdateMark = { at: Date.now(), from, to, files: checkout.incoming.length, reload };
        writeLiveUpdate(root, mark);
        // New route code or data: the slow walks of the last day are planned again in the background (prewarm.ts).
        if (routeCodeChanged(checkout.incoming, root) && startRoutePrewarm(root, env)) log('LIVE_UPDATE route prewarm started (.practice/route-prewarm/run.log)');
        const vendor = link?.ok ? moveVendor(root, linkPatch, link.to) : !patchMoves || sdk === null ? null : resets ? resetVendor(root, oldPatch)
            : { ok: true, detail: inTheWay.length ? `kept: ${few(inTheWay)} in ${SDK} is in the way of the new SDK patch` : `kept: ${SDK} has edits that are not the SDK patch` };
        const note = !vendor ? '' : !vendor.ok ? ` vendor=FAILED ${vendor.detail}` : ` vendor=${vendor.detail || 'patched'}`;
        const times = `${Number.isFinite(oldest) ? ` lag=${Math.round(Date.now() / 1000 - oldest)}s` : ''} fetch=${fetched.seconds === null ? 'none' : `${fetched.seconds.toFixed(1)}s`}`;
        return finish(`RESULT ${vendor && !vendor.ok ? 'fail' : 'ok'} live-update moved ${from}..${to} files=${checkout.incoming.length} adopted=${plan.adopt.length} reload=${reload.join(',') || 'none'}${times}${note}`, vendor && !vendor.ok ? 1 : 0);
    } catch (error) { return finish(`RESULT fail live-update ${String(error).slice(0, 300)}`, 1); }
}
