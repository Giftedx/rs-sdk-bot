import { describe, expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { statusReadDirs } from '../../core/src/practice-paths';
import { RECOVERY_SCRIPT } from '../../core/src/session-recovery-permit';
import { workerLaunchers } from '../../core/src/worker-release';
import { gitIn } from '../src/live-update/inspect';
import { LIVE_SERVER } from '../src/live-update/plan';
import { plannedVendorRelease, runLiveUpdateCli } from '../src/live-update/reload';
import { SDK, SDK_PATCH } from '../src/live-update/vendor';

const SESSION_REL = 'server/webclient/src/lite/session.ts';
const SESSION_PATCH = [
    `diff --git a/${SESSION_REL} b/${SESSION_REL}`,
    `--- a/${SESSION_REL}`,
    `+++ b/${SESSION_REL}`,
    '@@ -1 +1 @@',
    '-export const v = 1;',
    '+export const v = 2;',
    '',
].join('\n');

function readHead(repoDir: string): string {
    const head = readFileSync(join(repoDir, '.git', 'HEAD'), 'utf8').trim();
    return head.startsWith('ref: ') ? readFileSync(join(repoDir, '.git', head.slice(5)), 'utf8').trim() : head;
}

function configureTempRepo(repoDir: string, extra = ''): void {
    appendFileSync(
        join(repoDir, '.git', 'config'),
        `\n[user]\n\temail = t@t\n\tname = t\n[core]\n\tautocrlf = false\n\tfsmonitor = false\n[commit]\n\tgpgsign = false\n[gc]\n\tauto = 0\n${extra}`,
    );
}

describe('live-update vendor drain for gitlink bumps and patch resets', () => {
    test('plannedVendorRelease includes patched runtime-tree files stripped or reapplied by moveVendor and resetVendor', () => {
        const engineDiff = (n: number) => [
            'diff --git a/server/engine/src/World.ts b/server/engine/src/World.ts',
            '--- a/server/engine/src/World.ts',
            '+++ b/server/engine/src/World.ts',
            '@@ -1 +1 @@',
            `-export const w = ${n};`,
            `+export const w = ${n + 1};`,
        ].join('\n');
        const sessionPath = `${SDK}/${SESSION_REL}`;

        // Gitlink bump with 0 runtimeTrees diff but applied SDK patch: moveVendor strips and reapplies session.ts.
        expect(plannedVendorRelease({
            resets: false, oldPatch: '', nextPatch: '',
            link: { ok: true, release: [] }, linkPatch: SESSION_PATCH, linkNextPatch: SESSION_PATCH,
        })).toEqual([sessionPath]);

        // Gitlink bump from clean vendor with an existing SDK patch: moveVendor -> resetVendor applies session.ts.
        expect(plannedVendorRelease({
            resets: false, oldPatch: '', nextPatch: '',
            link: { ok: true, release: [] }, linkPatch: '', linkNextPatch: SESSION_PATCH,
        })).toEqual([sessionPath]);

        // Gitlink bump from clean vendor with no SDK patch and 0 runtimeTrees diff touches no release file.
        expect(plannedVendorRelease({
            resets: false, oldPatch: '', nextPatch: '',
            link: { ok: true, release: [] }, linkPatch: '', linkNextPatch: '',
        })).toEqual([]);

        // Deduplicates and sorts union of link.release + patched files.
        expect(plannedVendorRelease({
            resets: false, oldPatch: '', nextPatch: '',
            link: { ok: true, release: [`${SDK}/sdk/a.ts`, sessionPath] }, linkPatch: SESSION_PATCH, linkNextPatch: SESSION_PATCH,
        })).toEqual([`${SDK}/sdk/a.ts`, sessionPath]);

        // Patch reset whose session.ts hunk is unchanged still strips and reapplies session.ts on disk.
        expect(plannedVendorRelease({
            resets: true,
            oldPatch: `${SESSION_PATCH}${engineDiff(1)}\n`,
            nextPatch: `${SESSION_PATCH}${engineDiff(2)}\n`,
            link: null, linkPatch: '',
        })).toEqual([sessionPath]);

        // Non-vendor update touches no vendor release file.
        expect(plannedVendorRelease({
            resets: false, oldPatch: '', nextPatch: '', link: null, linkPatch: '',
        })).toEqual([]);
    });

    test('a gitlink bump with 0 runtimeTrees diff waits for active live runs before unpatching session.ts', async () => {
        const base = mkdtempSync(join(tmpdir(), 'live-update-vendor-drain-'));
        try {
            const remote = join(base, 'origin.git');
            const root = join(base, 'checkout');
            const sdk = join(root, SDK);
            mkdirSync(join(sdk, 'sdk'), { recursive: true });
            mkdirSync(join(sdk, 'server', 'webclient', 'src', 'lite'), { recursive: true });
            mkdirSync(join(sdk, 'server', 'vendor', 'rsmod-pathfinder'), { recursive: true });
            mkdirSync(join(sdk, 'server', 'engine', 'src'), { recursive: true });
            mkdirSync(join(root, 'patches'), { recursive: true });

            const runGit = (cwd: string, ...args: string[]) => {
                const r = gitIn(cwd)(...args);
                if (!r.ok) throw Error(`git ${args.join(' ')}: ${r.out}`);
                return r.out;
            };

            runGit(base, 'init', '--bare', '--template=', '-q', '-b', 'master', remote);
            runGit(root, 'init', '--template=', '-q', '-b', 'master');
            configureTempRepo(root, `[remote "origin"]\n\turl = ${remote.replaceAll('\\', '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);

            // SDK commit A: session.ts inside runtimeTrees, World.ts outside runtimeTrees.
            runGit(sdk, 'init', '--template=', '-q');
            configureTempRepo(sdk);
            writeFileSync(join(sdk, 'package.json'), '{}\n');
            writeFileSync(join(sdk, 'sdk', 'index.ts'), 'export {};\n');
            writeFileSync(join(sdk, 'server', 'vendor', 'rsmod-pathfinder', 'index.ts'), 'export {};\n');
            const sessionPath = join(sdk, SESSION_REL);
            const worldPath = join(sdk, 'server', 'engine', 'src', 'World.ts');
            writeFileSync(sessionPath, 'export const v = 1;\n');
            writeFileSync(worldPath, 'export const w = 1;\n');
            runGit(sdk, 'add', '.');
            runGit(sdk, 'commit', '-q', '-m', 'sdk A');
            const sdkA = readHead(sdk);

            // Seed patches/rs-sdk-working.patch + minimal launch-release files for real daemonFiles + moveVendor path.
            writeFileSync(join(root, SDK_PATCH), SESSION_PATCH);
            const launchFiles = [
                'scripts/swarm.ts',
                ...workerLaunchers,
                'packages/core/src/session-recovery.ts',
                'scripts/session-check.ts',
                RECOVERY_SCRIPT,
                'package.json',
                'bun.lock',
                'tsconfig.json',
            ];
            for (const rel of launchFiles) {
                const full = join(root, rel);
                mkdirSync(dirname(full), { recursive: true });
                writeFileSync(full, rel.endsWith('.ts') ? 'export {};\n' : '{}\n');
            }

            // Checkout commit 1: gitlink at sdkA + SDK patch + launch stubs.
            runGit(root, 'add', '.');
            runGit(root, 'commit', '-q', '-m', 'pin sdk A');
            const commit1 = readHead(root);

            // SDK commit B: touches ONLY server/engine/src/World.ts (0 files in runtimeTrees, like PR #3164).
            writeFileSync(worldPath, 'export const w = 2;\n');
            runGit(sdk, 'commit', '-q', '-am', 'sdk B (engine only)');
            const sdkB = readHead(sdk);

            // Checkout commit 2 on origin/master: bumps ONLY vendor/rs-sdk gitlink A -> B.
            runGit(root, 'add', SDK);
            runGit(root, 'commit', '-q', '-m', 'pin sdk B');
            const commit2 = readHead(root);
            runGit(root, 'push', '-q', 'origin', 'master');

            // Rewind local checkout to commit 1 with sdkA + applied SDK patch (matches live main checkout).
            runGit(root, 'reset', '--hard', '-q', commit1);
            runGit(sdk, 'checkout', '-q', sdkA);
            runGit(sdk, 'apply', join(root, SDK_PATCH));
            expect(readFileSync(sessionPath, 'utf8')).toBe('export const v = 2;\n');

            // Simulate an active live Ironman run (no workEntry, fresh heartbeat).
            const statusDir = statusReadDirs(root)[0]!;
            mkdirSync(statusDir, { recursive: true });
            const statusFile = join(statusDir, 'MoreHaggis.json');
            const now = Date.now();
            writeFileSync(statusFile, JSON.stringify({ name: 'MoreHaggis', server: LIVE_SERVER, at: now, started: now }));

            const cliEnv = { FLEET_DIR: join(root, 'no-fleet'), ROUTE_PREWARM: '0' };

            // While live run is online, live-update MUST wait instead of unpatching session.ts mid-row.
            const waitLines: string[] = [];
            const waitCode = await runLiveUpdateCli(root, [], cliEnv, line => waitLines.push(line));
            expect(waitLines[0]).toContain('RESULT ok live-update wait:');
            expect(waitCode).toBe(0);
            expect(waitLines[0]).toContain('MoreHaggis');
            expect(waitLines[0]).toContain(`${SDK}/${SESSION_REL}`);
            expect(readHead(root)).toBe(commit1);
            expect(readHead(sdk)).toBe(sdkA);
            expect(readFileSync(sessionPath, 'utf8')).toBe('export const v = 2;\n');

            // Once the live run finishes, live-update fast-forwards, moves vendor/rs-sdk to B, and reapplies the patch.
            writeFileSync(statusFile, JSON.stringify({ name: 'MoreHaggis', server: LIVE_SERVER, at: now, started: now, result: 'ok' }));
            const moveLines: string[] = [];
            const moveCode = await runLiveUpdateCli(root, [], cliEnv, line => moveLines.push(line));
            expect(moveLines[0]).toContain('RESULT ok live-update moved');
            expect(moveCode).toBe(0);
            expect(moveLines[0]).toContain(`vendor=moved to ${sdkB.slice(0, 9)}`);
            expect(readHead(root)).toBe(commit2);
            expect(readHead(sdk)).toBe(sdkB);
            expect(readFileSync(worldPath, 'utf8')).toBe('export const w = 2;\n');
            expect(readFileSync(sessionPath, 'utf8')).toBe('export const v = 2;\n');
        } finally { rmSync(base, { recursive: true, force: true }); }
    }, 30_000);
});
