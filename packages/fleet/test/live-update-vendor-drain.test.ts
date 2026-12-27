import { expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { statusReadDirs } from '../../core/src/practice-paths';
import { RECOVERY_SCRIPT } from '../../core/src/session-recovery-permit';
import { workerLaunchers } from '../../core/src/worker-release';
import { gitIn } from '../src/git';
import { LIVE_SERVER } from '../src/live-update/plan';
import { runLiveUpdateCli } from '../src/live-update/reload';
import { SDK } from '../src/live-update/vendor';

const SESSION = 'server/webclient/src/lite/session.ts', WORLD = 'server/engine/src/World.ts', NEW = 'server/engine/src/New.ts';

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

function write(dir: string, files: Record<string, string>): void {
    for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
    }
}

const runGit = (cwd: string, ...args: string[]): string => {
    const r = gitIn(cwd)(...args);
    if (!r.ok) throw Error(`git ${args.join(' ')}: ${r.out}`);
    return r.out;
};

test('vendor/rs-sdk follows its pin: a live run holds a change of its files, and a later pass repairs a failed move', async () => {
    const base = mkdtempSync(join(tmpdir(), 'live-update-vendor-drain-'));
    try {
        const remote = join(base, 'origin.git'), root = join(base, 'checkout'), sdk = join(root, SDK);
        const text = (file: string) => readFileSync(join(sdk, file), 'utf8');

        // Three SDK commits. B and C change session.ts, which each worker release holds. C adds a file.
        write(sdk, { 'package.json': '{}\n', 'sdk/index.ts': 'export {};\n', 'server/vendor/rsmod-pathfinder/index.ts': 'export {};\n', [SESSION]: 'one\n', [WORLD]: 'one\n' });
        runGit(sdk, 'init', '--template=', '-q');
        configureTempRepo(sdk);
        const commitSdk = (files: Record<string, string>) => { write(sdk, files); runGit(sdk, 'add', '.'); runGit(sdk, 'commit', '-q', '-m', 'sdk'); return readHead(sdk); };
        const pins = [commitSdk({}), commitSdk({ [SESSION]: 'two\n', [WORLD]: 'two\n' }), commitSdk({ [SESSION]: 'three\n', [NEW]: 'three\n' })] as const;

        // One commit of this repository for each pin, with the least files of a launch release.
        runGit(base, 'init', '--bare', '--template=', '-q', '-b', 'master', remote);
        runGit(root, 'init', '--template=', '-q', '-b', 'master');
        configureTempRepo(root, `[remote "origin"]\n\turl = ${remote.replaceAll('\\', '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
        const launch = ['scripts/swarm.ts', ...workerLaunchers, 'packages/core/src/session-recovery.ts', 'scripts/session-check.ts', RECOVERY_SCRIPT, 'package.json', 'bun.lock', 'tsconfig.json'];
        write(root, Object.fromEntries(launch.map(file => [file, file.endsWith('.ts') ? 'export {};\n' : '{}\n'])));
        runGit(root, 'add', 'scripts', 'packages', 'package.json', 'bun.lock', 'tsconfig.json');
        const commits = pins.map(pin => { runGit(root, 'update-index', '--add', '--cacheinfo', `160000,${pin},${SDK}`); runGit(root, 'commit', '-q', '-m', 'pin'); return readHead(root); });
        runGit(root, 'push', '-q', 'origin', 'master:next');
        let head = '';
        const master = (n: number) => { head = commits[n]!; writeFileSync(join(remote, 'refs', 'heads', 'master'), head + '\n'); };
        runGit(root, 'reset', '-q', '--hard', commits[0]!);
        runGit(sdk, 'checkout', '-q', '--detach', pins[0]);

        const status = join(statusReadDirs(root)[0]!, 'MoreHaggis.json'), now = Date.now();
        const live = (on: boolean) => { mkdirSync(dirname(status), { recursive: true }); writeFileSync(status, JSON.stringify({ name: 'MoreHaggis', server: LIVE_SERVER, at: now, started: now, ...(on ? {} : { result: 'ok' }) })); };
        const pass = async () => {
            const lines: string[] = [];
            const code = await runLiveUpdateCli(root, [`--head=${head}`], { FLEET_DIR: join(root, 'no-fleet'), ROUTE_PREWARM: '0' }, line => lines.push(line));
            return `${code} ${lines.join(' | ')}`;
        };
        const at = () => [commits.indexOf(readHead(root)), pins.indexOf(readHead(sdk))];

        // session.ts already has the text of the new commit, so no file of the live run changes.
        live(true);
        master(1);
        write(sdk, { [SESSION]: 'two\n' });
        expect(await pass()).toMatch(new RegExp(`^0 RESULT ok live-update moved .* vendor=moved to ${pins[1].slice(0, 9)}$`));
        expect([at(), text(SESSION), text(WORLD)]).toEqual([[1, 1], 'two\n', 'two\n']);

        master(2);
        expect(await pass()).toBe(`0 RESULT ok live-update wait: the live run of MoreHaggis loads ${SDK}/${SESSION} (behind 1)`);
        expect([at(), text(SESSION)]).toEqual([[1, 1], 'two\n']);

        // A local file is in the way of a new file: git moves nothing.
        live(false);
        write(sdk, { [NEW]: 'local\n' });
        expect(await pass()).toMatch(new RegExp(`^1 RESULT fail live-update moved .* vendor=FAILED git does not move ${SDK} to ${pins[2].slice(0, 9)}: .*${NEW}`));
        expect([at(), text(SESSION), text(NEW)]).toEqual([[2, 1], 'two\n', 'local\n']);

        live(true);
        expect(await pass()).toBe(`0 RESULT ok live-update wait: the live run of MoreHaggis loads ${SDK}/${SESSION}`);
        live(false);
        rmSync(join(sdk, NEW));
        expect(await pass()).toBe(`0 RESULT ok live-update vendor: moved to ${pins[2].slice(0, 9)}`);
        expect([at(), text(SESSION), text(NEW)]).toEqual([[2, 2], 'three\n', 'three\n']);

        write(sdk, { [WORLD]: 'edit\n' });
        expect(await pass()).toStartWith(`0 RESULT ok live-update vendor: ${SDK} differs from commit ${pins[2].slice(0, 9)} in ${WORLD}. `);
        expect(text(WORLD)).toBe('edit\n');
    } finally { rmSync(base, { recursive: true, force: true }); }
}, 30_000);
