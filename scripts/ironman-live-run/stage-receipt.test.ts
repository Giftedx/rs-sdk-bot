import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { classifyLiveEnd } from '../../packages/fleet/src/live-repair';
import {
    EXIT_TRANSIENT, STALL_RERUNS, XP_99, buildReceipt, evaluateStage, isDroppedSession, isReleaseHoldStageEnd, isServerLogout, isServerStall, isSessionStand, isTransientStageFailure, stallRerunsOf, loadKeyedState, parseStageState, passedFor, resumeIndex, resumeStages, sourceRevision, sourceRevisionAsync,
    stageForScript, stateFileFor, type KeyedState, type StageDef, type StageState,
} from './stage-receipt';
import { borrowSession, stalledRow } from './plan-row-live';
import { planStages } from './plan-stages';

const TEST_STAGES: readonly StageDef[] = [
    { id: 'plan-00-start', kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', args: ['--row', 'start'], outputs: { qpAtLeast: 0 } },
    { id: 'plan-01-coop', kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', args: ['--row', 'coop'], needsAlt: true, outputs: { qpAtLeast: 14 } },
    { id: 'plan-02-rc', kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', args: ['--row', 'rc'], outputs: { qpAtLeast: 145, skillsAt99: ['Runecraft'] } },
    { id: 'alt-part-1', kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', extraEnv: { PART: '1' }, outputs: { skillsAt99: ['Woodcutting'] } },
    { id: 'alt-part-2', kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', extraEnv: { PART: '2' }, outputs: { skillsAt99: ['Firemaking'] } },
];

const stage = (id: string): StageDef => TEST_STAGES.find(s => s.id === id)!;
const source = { sha: 'a'.repeat(40), dirty: [] };
const at99 = (...skills: string[]) => Object.fromEntries(skills.map(s => [s, XP_99]));

describe('stage receipts', () => {
    test('XP_99 matches xpForLevel(99) and every stage declares an output', () => {
        expect(XP_99).toBe(xpForLevel(99));
        for (const s of TEST_STAGES) expect(s.outputs.qpAtLeast !== undefined || (s.outputs.skillsAt99?.length ?? 0) > 0).toBe(true);
    });

    test('a module script maps to its stage by args and extraEnv', () => {
        const tables = [TEST_STAGES];
        expect(stageForScript('/r', 'scripts/ironman-live-run/plan-row-live.ts', {}, ['--row', 'start'], tables)?.id).toBe('plan-00-start');
        expect(stageForScript('/r', 'scripts/ironman-live-run/plan-row-live.ts', { PART: '1' }, [], tables)?.id).toBe('alt-part-1');
        expect(stageForScript('/r', 'scripts/ironman-live-run/plan-row-live.ts', { PART: '2' }, [], tables)?.id).toBe('alt-part-2');
        expect(stageForScript('/r', 'scripts/ironman-live-run/plan-row-live.ts', {}, ['--row', 'missing'], tables)).toBeUndefined();
        expect(stageForScript('/r', 'scripts/other.ts', {}, [], tables)).toBeUndefined();
    });

    test('the state comes from the last STAGE_STATE or CHECKPOINT line', () => {
        const log = [
            'CHECKPOINT_S6 {"tick":10,"qp":70,"completedCount":40,"skills":{"Attack":{"level":99,"xp":998458}}}',
            'noise',
            'CHECKPOINT_S6 {"tick":20,"qp":73,"completedCount":41,"skills":{"Attack":{"level":99,"xp":998500}}}',
        ].join('\n');
        expect(parseStageState(log)).toEqual({ qp: 73, completedQuests: 41, skills: { Attack: 998500 }, source: 'CHECKPOINT' });
        const st = parseStageState('STAGE_STATE {"qp":145,"completedQuests":68,"skills":{"Runecraft":998600}}\nSTAGE_STATE {"qp":145');
        expect(st).toEqual({ qp: 145, completedQuests: 68, skills: { Runecraft: 998600 }, source: 'STAGE_STATE' });
        expect(parseStageState('RESULT ok')).toBeUndefined();
    });

    test('a zero exit code without the outputs does not pass', () => {
        const noState = buildReceipt({ stage: stage('plan-02-rc'), account: 'A', source, exitCode: 0, state: undefined });
        expect(noState.pass).toBe(false);
        expect(noState.evaluation.missing).toEqual(['no STAGE_STATE or CHECKPOINT line']);

        const short = buildReceipt({
            stage: stage('plan-02-rc'), account: 'A', source, exitCode: 0,
            state: { qp: 145, completedQuests: 68, skills: { Runecraft: XP_99 - 1 }, source: 'STAGE_STATE' },
        });
        expect(short.pass).toBe(false);
        expect(short.evaluation.missing).toEqual([`Runecraft ${XP_99 - 1} < ${XP_99}`]);

        const done = buildReceipt({
            stage: stage('plan-02-rc'), account: 'A', source, exitCode: 0,
            state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' },
        });
        expect(done.pass).toBe(true);

        const crashed = buildReceipt({
            stage: stage('plan-02-rc'), account: 'A', source, exitCode: 1,
            state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' },
        });
        expect(crashed.pass).toBe(false);
        expect(evaluateStage(stage('plan-01-coop'), { qp: 13, completedQuests: 0, skills: {}, source: 'CHECKPOINT' }).missing).toEqual(['qp 13 < 14']);
    });

    // HaggisIron passed rows 1-31 of master's order (plan-31-flax-bowstrings, plan-32-qp-free-early). The new order puts
    // lundail-runes at 31 and renumbers the rows after it: resume runs lundail-runes and none of the passed rows.
    test('resume maps passed rows to a renumbered plan by row id', () => {
        const row = (id: string): StageDef => ({ id, kind: 'module', script: 'scripts/ironman-live-run/plan-row-live.ts', args: ['--row', id.replace(/^plan-\d+-/, '')], outputs: { qpAtLeast: 0 } });
        const pass = (id: string, account = 'A') => ({
            status: 'passed' as const,
            receipt: buildReceipt({ stage: row(id), account, alt: null, source, exitCode: 0, state: { qp: 0, completedQuests: 0, skills: {}, source: 'STAGE_STATE' as const } }),
        });
        const masterDone = ['plan-30-cook-catherby', 'plan-31-flax-bowstrings', 'plan-32-qp-free-early'];
        const state: KeyedState = { account: 'A', alt: 'P', stages: Object.fromEntries(masterDone.map(id => [id, pass(id)])) };
        const next = ['plan-30-cook-catherby', 'plan-31-lundail-runes', 'plan-32-flax-bowstrings', 'plan-33-qp-free-early', 'plan-34-qp-early-xp'].map(row);
        expect(resumeIndex(next, state, 'A', 'P')).toBe(1);
        expect(resumeStages(next, state, 'A', 'P').map(s => s.id)).toEqual(['plan-31-lundail-runes', 'plan-34-qp-early-xp']);
        // lundail-runes passed too: resume starts at the first row that never passed.
        const lundail = { ...state, stages: { ...state.stages, 'plan-31-lundail-runes': pass('plan-31-lundail-runes') } };
        expect(resumeStages(next, lundail, 'A', 'P').map(s => s.id)).toEqual(['plan-34-qp-early-xp']);
        // The same plan as the receipts: unchanged.
        const same = ['plan-30-cook-catherby', 'plan-31-flax-bowstrings', 'plan-32-qp-free-early', 'plan-33-qp-early-xp'].map(row);
        expect(resumeStages(same, state, 'A', 'P').map(s => s.id)).toEqual(['plan-33-qp-early-xp']);
        // Another account's pass of the row does not count, and a failed record of the row does not count.
        const other: KeyedState = { account: 'A', alt: 'P', stages: { 'plan-31-flax-bowstrings': pass('plan-31-flax-bowstrings', 'B'), 'plan-29-qp-free-early': { status: 'failed' } } };
        expect(resumeStages(next.slice(2, 4), other, 'A', 'P').map(s => s.id)).toEqual(['plan-32-flax-bowstrings', 'plan-33-qp-free-early']);
    });

    test('resume skips only stages with a passing receipt for this account and partner', () => {
        const pass = (id: string, account: string, alt: string | null) => ({
            status: 'passed' as const,
            receipt: buildReceipt({
                stage: stage(id), account, alt, source, exitCode: 0,
                state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' as const },
            }),
        });
        const state: KeyedState = { account: 'A', alt: 'P', stages: { 'plan-00-start': pass('plan-00-start', 'A', null), 'plan-01-coop': pass('plan-01-coop', 'A', 'P') } };
        expect(resumeIndex(TEST_STAGES, state, 'A', 'P')).toBe(2);
        // Another partner: the co-op stage reruns.
        expect(resumeIndex(TEST_STAGES, state, 'A', 'Q')).toBe(1);
        // Another account: nothing carries over.
        expect(resumeIndex(TEST_STAGES, state, 'B', 'P')).toBe(0);
        // Live IronKilt: the Arrav stage passed with its own partner (--arrav-alt) and resume must not rerun it.
        const arrav: StageDef = { ...TEST_STAGES[1]!, altRole: 'arrav' };
        const arravState: KeyedState = { account: 'A', alt: 'P', stages: { 'plan-00-start': pass('plan-00-start', 'A', null), 'plan-01-coop': pass('plan-01-coop', 'A', 'K') } };
        expect(resumeIndex([TEST_STAGES[0]!, arrav, TEST_STAGES[2]!], arravState, 'A', 'P', 'K')).toBe(2);
        expect(resumeIndex([TEST_STAGES[0]!, arrav, TEST_STAGES[2]!], arravState, 'A', 'P')).toBe(1);
        expect(resumeIndex(TEST_STAGES, arravState, 'A', 'P', 'K')).toBe(1);
        // A passed flag without a receipt is not a pass.
        expect(passedFor({ status: 'passed' }, stage('plan-00-start'), 'A', 'P')).toBe(false);
        // A failing receipt is not a pass, whatever the status says.
        const failing = { status: 'passed' as const, receipt: { ...pass('plan-00-start', 'A', null).receipt, pass: false } };
        expect(passedFor(failing, stage('plan-00-start'), 'A', 'P')).toBe(false);
    });

    test('state files are keyed by account and partner; the legacy file needs explicit acceptance', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-receipt-'));
        expect(stateFileFor(dir, 'IrnBru', 'Mightyrod')).toBe(join(dir, 'state-IrnBru-Mightyrod.json'));
        writeFileSync(join(dir, 'state.json'), JSON.stringify({ account: 'IrnBru', alt: 'Mightyrod', stages: { 'plan-00-start': { status: 'passed' }, 'plan-01-coop': { status: 'failed' } } }));

        expect(loadKeyedState(dir, 'IrnBru', 'Mightyrod', false)).toEqual({ state: { account: 'IrnBru', alt: 'Mightyrod', stages: {} }, legacy: [] });
        expect(loadKeyedState(dir, 'Other', 'Mightyrod', true).legacy).toEqual([]);

        const accepted = loadKeyedState(dir, 'IrnBru', 'Mightyrod', true);
        expect(accepted.legacy).toEqual(['plan-00-start']);
        expect(resumeIndex(TEST_STAGES, accepted.state, 'IrnBru', 'Mightyrod')).toBe(1);
        expect(accepted.state.stages['plan-00-start']!.receipt!.source.sha).toBe('legacy');

        writeFileSync(stateFileFor(dir, 'IrnBru', 'Mightyrod'), JSON.stringify({ account: 'IrnBru', alt: 'Mightyrod', stages: {} }));
        expect(loadKeyedState(dir, 'IrnBru', 'Mightyrod', true).legacy).toEqual([]);
    });

    test('only a failure before play is transient', () => {
        expect(EXIT_TRANSIENT).toBe(75);
        expect(isTransientStageFailure(1, 'Error: fleet swarm claim authority unavailable')).toBe(true);
        expect(isTransientStageFailure(1, 'connect ETIMEDOUT 1.2.3.4:443')).toBe(true);
        expect(isTransientStageFailure(0, 'ETIMEDOUT')).toBe(false);
        // The stage played: a checkpoint, a loop marker or an anomaly abort makes it a gameplay failure.
        expect(isTransientStageFailure(1, 'CHECKPOINT_S6 {}\nETIMEDOUT')).toBe(false);
        expect(isTransientStageFailure(1, 'connect ETIMEDOUT 1.2.3.4:443\nRESULT fail stop overdue: forced logout=timeout')).toBe(false);
        expect(isTransientStageFailure(1, 'LOOP_D_BODY_FALADOR_TRIP {}\nECONNRESET')).toBe(false);
        expect(isTransientStageFailure(1, 'LIVE_ANOMALY_ABORT: ZERO_PROGRESS_LOOP')).toBe(false);
        expect(isTransientStageFailure(1, 'Error: no path to the bank')).toBe(false);
    });

    test('a step hold for a moved release is safe to retry, and the swarm restarts the run', () => {
        // Live IronKilt plan-60: a deploy landed during an offline wait, the next step logged out and held, and the
        // runner called the stage a gameplay failure, so the swarm held the run (live-repair.ts stage-failure).
        const text = [
            'LOOP_LAG {"ms":2600}',
            'LEDGER ticks=3533 xp=45',
            'RESULT ok wait-offline logout (plan-60-qp-troll-chain)',
            'PLAN_ROW_RELEASE_MOVED {"stage":"plan-60-qp-troll-chain","from":"f41b5174c43d","to":"e6d071b065ab","online":false}',
            '[run-module] Stage failed: no worker progress: release source changed; live starts paused',
        ].join('\n');
        expect(isReleaseHoldStageEnd(1, text)).toBe(true);
        expect(isTransientStageFailure(1, text)).toBe(true);
        expect(isTransientStageFailure(0, text)).toBe(false);
        // The hold text alone, or a move marker that a later failure followed, is not a release hold.
        expect(isTransientStageFailure(1, 'LOOP_LAG {}\n[run-module] Stage failed: no worker progress: release source changed; live starts paused')).toBe(false);
        expect(isTransientStageFailure(1, 'LOOP_LAG {}\nPLAN_ROW_RELEASE_MOVED {}\n[run-module] Stage failed: logout not confirmed')).toBe(false);
        // The runner's StageFailure message for a transient stage is the one the swarm retries.
        const end = classifyLiveEnd({
            reason: 'gave-up after 1 runs',
            result: 'RESULT ok wait-offline logout (plan-60-qp-troll-chain)',
            runnerLine: '[live-runner] Stage plan-60-qp-troll-chain failed (exited with code 1); transient launch failure, safe to retry.',
        });
        expect(end).toMatchObject({ kind: 'transient-stage', retry: true });
    });

    test('the source revision is the full commit plus the changed tracked files', () => {
        const calls: string[][] = [];
        const fake = (args: string[]) => {
            calls.push(args);
            const out = args[0] === 'rev-parse' ? `${'b'.repeat(40)}\n` : ' M scripts/ironman-live-run/plan-row-live.ts\n';
            return { exitCode: 0, stdout: Buffer.from(out) } as ReturnType<typeof Bun.spawnSync>;
        };
        expect(sourceRevision('/r', fake)).toEqual({ sha: 'b'.repeat(40), dirty: ['scripts/ironman-live-run/plan-row-live.ts'] });
        expect(calls[1]).toEqual(['status', '--porcelain', '--untracked-files=no', '--', 'scripts', 'packages', 'knowledge', 'vendor']);
    });

    test('the async source revision reads the same revision without blocking the event loop', async () => {
        const calls: string[][] = [];
        const fake = async (args: string[]) => {
            calls.push(args);
            return { exitCode: 0, stdout: args[0] === 'rev-parse' ? `${'c'.repeat(40)}\n` : ' M packages/core/src/route-query.ts\n' };
        };
        expect(await sourceRevisionAsync('/r', fake)).toEqual({ sha: 'c'.repeat(40), dirty: ['packages/core/src/route-query.ts'] });
        expect(calls).toEqual([['rev-parse', 'HEAD'], ['status', '--porcelain', '--untracked-files=no', '--', 'scripts', 'packages', 'knowledge', 'vendor']]);
        // A failed read gives 'unknown', as the synchronous read does, and never rejects.
        expect(await sourceRevisionAsync('/r', async () => { throw new Error('no git'); })).toEqual({ sha: 'unknown', dirty: ['unknown'] });
        expect(await sourceRevisionAsync('/r', async () => ({ exitCode: 128, stdout: '' }))).toEqual({ sha: 'unknown', dirty: ['unknown'] });
        // Real git: the call returns before git ends, and gives the synchronous answer.
        const root = join(import.meta.dir, '..', '..');
        const started = performance.now();
        const pending = sourceRevisionAsync(root);
        expect(performance.now() - started).toBeLessThan(100);
        const got = await pending;
        expect(got.sha).toMatch(/^[0-9a-f]{40}$/);
        expect(got).toEqual(sourceRevision(root));
    });

    test('borrowSession wrapped sdk.getState preserves lazy getters and filters stale history without evaluating nearbyLocs', () => {
        let locGets = 0;
        const makeState = (tick: number, msgs: { tick: number; text: string }[]) => {
            const st: Record<string, unknown> = { tick, gameMessages: msgs, recentDialogs: [] };
            Object.defineProperty(st, 'nearbyLocs', {
                enumerable: true,
                configurable: true,
                get() {
                    locGets++;
                    return [{ id: 1, x: 3200, z: 3200 }];
                },
            });
            return st;
        };
        let current = makeState(10, [{ tick: 9, text: 'stale' }]);
        const real = {
            tick: () => 10,
            onTick: () => () => {},
            ended: new Promise(() => {}),
            sdk: { getState: () => current },
        } as unknown as Parameters<typeof borrowSession>[0];
        const borrowed = borrowSession(real, { logoutComponentId: 182 });
        try {
            current = makeState(11, [{ tick: 9, text: 'stale' }, { tick: 11, text: 'fresh' }]);
            const wrappedSdk = borrowed.session.sdk as unknown as { getState(): Record<string, unknown> };
            const st1 = wrappedSdk.getState();
            const st2 = wrappedSdk.getState();
            expect(st1).toBe(st2);
            expect(st1.tick).toBe(11);
            expect(st1.gameMessages).toEqual([{ tick: 11, text: 'fresh' }]);
            expect(locGets).toBe(0);
            expect(st1.nearbyLocs).toEqual([{ id: 1, x: 3200, z: 3200 }]);
            expect(locGets).toBe(1);
            // Once all pre-borrow entries have scrolled out, wrapped getState returns raw state directly without re-defining properties.
            current = makeState(12, [{ tick: 11, text: 'fresh' }, { tick: 12, text: 'newer' }]);
            const st3 = wrappedSdk.getState();
            expect(st3).toBe(current);
            expect(locGets).toBe(1);
        } finally {
            borrowed.cleanup();
        }
    });
});

test('a server tick stall in play is a rerun, not a stage fault', () => {
    expect(isServerStall(1, 'RESULT fail TickStallError: tick stream stalled: no new game tick for 15000ms')).toBe(true);
    expect(isServerStall(1, 'RESULT fail Error: Seers bank walk: route-service timeout (2001 ms)')).toBe(false);
    expect(isServerStall(1, 'RESULT fail session ended: disconnected')).toBe(false);
    expect(isServerStall(0, 'tick stream stalled')).toBe(false);
});

test('a step that ends on a quiet connection ends its row, and the runner plays the row again', () => {
    const step = 'scripts/aio-quester.ts sweep arena';
    for (const result of ['RESULT fail TickStallError: tick stream stalled: no new game tick for 12000ms  xp= at=2567,3199,0 died=false',
        'RESULT fail walk to chest: tick stream stalled: no new game tick for 12000ms', 'RESULT fail tick stream stalled: 24 s without a game tick']) {
        const { message } = stalledRow('plan-05-fight-arena', step, result)!;
        // The rules for an optional step catch a message that starts with PLAN_ROW_STEP_FAILED, and play on in the quiet login.
        expect(message.startsWith('PLAN_ROW_STEP_FAILED')).toBe(false);
        expect(stallRerunsOf(1, `[run-module] Stage failed: ${message}`)).toBe(STALL_RERUNS);
    }
    expect(stalledRow('plan-05-fight-arena', step, 'RESULT fail walk to chest: no route')).toBeNull();
});

// Live HaggisIron, plan-32 (.practice/swarm-logs/HaggisIron.log): the server dropped the session in play, the runner held
// the stage for a practice repair, and the player stood in the world.
test('a session that the server dropped in play is a rerun at once, not a stage fault', () => {
    const dropped = '[lite] HaggisIron: session ended (disconnected) \nLOGOUT disconnected\nWARN logout did not complete: disconnected\n'
        + 'RESULT fail session ended: disconnected\nPLAN_ROW_STEP {"stage":"plan-32-qp-free-early","step":"scripts/aio-quester.ts sweep cog"}\n'
        + 'RESULT fail step water on cog  xp= at=2612,9639,0 ticks=107';
    expect(isDroppedSession(1, dropped)).toBe(true);
    expect(isDroppedSession(0, dropped)).toBe(false);
    expect(isDroppedSession(1, 'RESULT fail session ended: logged-out')).toBe(false);
    expect(isDroppedSession(1, 'RESULT fail session ended: fled at low hitpoints: hp=3 max=40')).toBe(false);
    expect(isDroppedSession(1, 'RESULT fail script threw: Error: fleet account claim held by swarm (haggisiron by pid 824; logout held)')).toBe(false);
});

// Live DeadHaggis plan-73 and NotHaggis plan-34 (.practice/swarm-logs): a restart of the live server logged out both runs
// in one second, and the swarm held each as a stage fault until an operator marked it.
test('a logout by the server in play is safe to retry; an own logout and a later fault are not', () => {
    const restart = 'LOOP_LAG {"ms":120}\n[lite] DeadHaggis: session ended (logged-out) \nLOGOUT logged-out\n'
        + 'RESULT fail session ended: logged-out\nPLAN_ROW_STEP {"stage":"plan-73-rc-fire-yanille","result":"RESULT fail session ended: logged-out"}\n'
        + '[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-73-rc-fire-yanille: RESULT fail session ended: logged-out';
    expect(isServerLogout(1, restart)).toBe(true);
    expect(isTransientStageFailure(1, restart)).toBe(true);
    expect(isServerLogout(0, restart)).toBe(false);
    expect(isServerLogout(1, `${restart}\nRESULT fail step water on cog`)).toBe(false);
    expect(isServerLogout(1, `${restart}\nLIVE_ANOMALY_ABORT: STALL_HIGH_IDLE`)).toBe(false);
    for (const own of ['stop file', 'died', 'session ended: disconnected']) expect(isServerLogout(1, `RESULT fail ${own}`)).toBe(false);
});

// Live HaggisBTW plan-13 (.practice/swarm-logs/HaggisBTW.log) played 5,233 ticks before the lease of the controller ended.
test('a lost lease of the fleet controller in play is no fault of the stage', () => {
    const lost = 'LOOP_LAG {"ms":120}\nLOGOUT logged-out\nRESULT fail fleet controller lease unavailable\n'
        + 'PLAN_ROW_STEP {"stage":"plan-13-wc-3t-draynor","result":"RESULT fail fleet controller lease unavailable"}\n'
        + '[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-13-wc-3t-draynor: RESULT fail fleet controller lease unavailable';
    expect(isTransientStageFailure(1, lost)).toBe(true);
    expect(isTransientStageFailure(0, lost)).toBe(false);
    expect(isTransientStageFailure(1, `${lost}\nRESULT fail step water on cog`)).toBe(false);
});

// Live IronKilt, plan-61 (.practice/swarm-logs/IronKilt.log): `ERROR script threw: WebSocket {}` and
// `RESULT fail script threw: [object WebSocket]` before any session; the swarm held it as a stage failure.
test('a game socket that failed before the session opened is a transient launch failure', () => {
    const text = 'PLAN_ROW_SKIP {"stage":"plan-61-legends-quest"}\n'
        + 'RESULT fail script threw: Error: login: the game socket failed before the session opened ([object WebSocket])';
    expect(isTransientStageFailure(1, text)).toBe(true);
    expect(isTransientStageFailure(1, `STAGE_STATE {}\n${text}`)).toBe(false);
    expect(classifyLiveEnd({ reason: 'gave-up after 1 runs', result: 'RESULT fail script threw: Error: login: the game socket failed before the session opened ([object WebSocket])' }))
        .toMatchObject({ retry: true });
});

test('a login that the release check refused is no stage fault: the swarm starts the run again', () => {
    // Live Haggisnt plan-44: the internet went away, the rerun after the drop could not read its peers, and the swarm held
    // the run for a hand. A marker such as LOOP_LAG says nothing about a login that was refused.
    const refused = [
        'LOOP_LAG {"lagMs":1496}',
        'PLAN_ROW_UNCLEAN_END {"stage":"plan-44-magic-alch-lundail","login":true}',
        '[run-module] Stage failed: no worker progress: release peer state unknown; verify offline before rollout',
        'STAGE_LEDGER {"stage":"plan-44-magic-alch-lundail"}',
    ].join('\n');
    expect(isTransientStageFailure(1, refused)).toBe(true);
    expect(isTransientStageFailure(0, refused)).toBe(false);
    expect(isTransientStageFailure(1, `LIVE_ANOMALY_ABORT: ZERO_PROGRESS_LOOP\n${refused}`)).toBe(false);
    // A peer line that a step printed on the way is not the end of the stage.
    expect(isTransientStageFailure(1, 'LOOP_LAG {}\nWARN no worker progress: release peer state unknown\n[run-module] Stage failed: no path to the bank')).toBe(false);
});

test('currentRowOf reads the running row of the newest state file of the account', async () => {
    const { currentRowOf } = await import('./stage-receipt');
    const dir = mkdtempSync(join(tmpdir(), 'state-row-'));
    expect(currentRowOf(dir, 'HaggisIron')).toBeNull();
    writeFileSync(join(dir, 'state-HaggisIron-Mightyrod.json'), JSON.stringify({ stages: {
        'plan-53-underground-pass': { status: 'passed', startedAt: '2026-12-18T04:09:00Z' },
        'plan-54-regicide': { status: 'running', startedAt: '2026-12-18T04:30:00Z' },
    } }));
    writeFileSync(join(dir, 'state-IronKilt-Mightyrod.json'), JSON.stringify({ stages: { 'plan-70-qp-morytania-chain': { status: 'running' } } }));
    expect(currentRowOf(dir, 'HaggisIron')).toBe('regicide');
    expect(currentRowOf(dir, 'IronKilt')).toBe('qp-morytania-chain');
    writeFileSync(join(dir, 'state-Bad-x.json'), '{');
    expect(currentRowOf(dir, 'Bad')).toBeNull();
});

describe('row items after the supply level', () => {
    const maxedMagic = (items: Record<string, number>): StageState => ({ qp: 145, completedQuests: 0, skills: { Magic: XP_99 }, source: 'STAGE_STATE', items });
    test('a curse supply row that skips at Magic 99 needs none of its items there', () => {
        // Bench extra:curse-kit-row (run 50322741171): both steps skipped at Magic 99, then the receipt failed with
        // "item Staff of earth not held; item Thread not held".
        for (const id of ['curse-kit', 'water-talisman']) {
            const stage = planStages().find(st => st.id.endsWith(`-${id}`))!;
            expect(stage.outputs.itemsUnlessLevel).toEqual({ skill: 'Magic', level: 99 });
            expect(evaluateStage(stage, maxedMagic({})).missing.filter(m => m.startsWith('item '))).toEqual([]);
            expect(evaluateStage(stage, { ...maxedMagic({}), skills: { Magic: xpForLevel(60) } }).missing.some(m => m.startsWith('item '))).toBe(true);
        }
    });
    test('a row with a step that always runs still needs its items', () => {
        const stage = planStages().find(st => st.id.endsWith('-rune-pickaxe'))!;
        expect(stage.outputs.itemsUnlessLevel).toBeUndefined();
        expect(evaluateStage(stage, maxedMagic({})).missing).toContain('item Rune pickaxe not held');
    });
});

// Practice: bun tools/hosted-bench.ts 'extra:stall-rerun' --seeds 7.
describe('a stand of the script gets one more play', () => {
    const stall = 'RESULT fail no progress: 450 ticks without xp, items, a new dialog or a journey';
    const abort = (codes: string) => `RESULT fail LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] ${codes} :: tick=5473 pos=2782,4456,0 hp=99/99`;
    test('the stall limit of the session, bare or in the line of a failed step', () => {
        expect(stallRerunsOf(1, `LOGOUT logged-out\n${stall}`)).toBe(1);
        expect(stallRerunsOf(1, `${stall}\nRESULT fail Error: PLAN_ROW_STEP_FAILED plan-73-x: sweep hauntedmine: ${stall}`)).toBe(1);
        expect(stallRerunsOf(0, stall)).toBe(0);
    });
    test('a stand that the live watch saw, and nothing worse', () => {
        expect(stallRerunsOf(1, abort('STALL_HIGH_IDLE(idle=60/60t xp=0)'))).toBe(1);
        expect(stallRerunsOf(1, abort('STALL_HIGH_IDLE(idle=60/60t xp=0) | ZERO_PROGRESS_LOOP(no_xp_inv_quest_for=480t box=4)'))).toBe(1);
        expect(stallRerunsOf(1, abort('STALL_HIGH_IDLE(idle=60/60t xp=0) | HP_EMERGENCY(hp=3/99)'))).toBe(0);
        expect(stallRerunsOf(1, 'RESULT fail LIVE_ANOMALY_ABORT: planned stop: owner')).toBe(0);
    });
    test('a fault of the server keeps its two plays, and each other failure gets none', () => {
        expect(stallRerunsOf(1, 'RESULT fail session ended: disconnected')).toBe(2);
        expect(stallRerunsOf(1, 'RESULT fail died')).toBe(0);
        expect(stallRerunsOf(1, `${stall}\nRESULT fail died`)).toBe(0);
        // The second death of a row holds the run, also when the line went quiet in the same step.
        expect(stallRerunsOf(1, '[run-module] Stage failed: died in plan-73-x, the second death: PLAN_ROW_STEP_FAILED plan-73-x: sweep: RESULT fail TickStallError: tick stream stalled: no new game tick for 12000ms')).toBe(0);
        expect(stallRerunsOf(1, 'RESULT fail no progress: walk rejected 3 times')).toBe(0);
    });
});

// Live HaggisIron, plan-69-herb-druids: the stand watch ended the session in the Ardougne druid tower, and the runner
// held the whole Herblore grind as a stage fault.
test('a session that the stand watch ended is a rerun at once, not a stage fault', () => {
    const stand = 'STAND stand: 25 ticks at 2561,3356,0 with 3 accepted commands and no move (first interactNpc at t1700) bot=HaggisIron\n'
        + 'LOGOUT logged-out\nRESULT fail stand: 25 ticks at 2561,3356,0 with 3 accepted commands and no move (first interactNpc at t1700)\n'
        + 'PLAN_ROW_STEP {"stage":"plan-69-herb-druids","step":"scripts/route/herb-druids.ts 99"}';
    expect(isSessionStand(1, stand)).toBe(true);
    expect(isSessionStand(0, stand)).toBe(false);
    expect(isSessionStand(1, 'RESULT fail session ended: disconnected')).toBe(false);
    expect(isSessionStand(1, 'RESULT fail Error: worker finished: stand still at the bank')).toBe(false);
});

// A row logs in again after each logged-out wait, so a login can be refused after steps that played.
test('a login that is refused inside a row is transient, as one before the first step is', () => {
    const played = 'STAGE_STATE {"qp":10}\nPLAN_ROW_STEP {"stage":"plan-20-x","step":"a","result":"RESULT ok a"}';
    const step = 'PLAN_ROW_STEP_FAILED plan-20-x: scripts/aio-quester.ts sweep cog: RESULT fail script threw: Error: ';
    for (const refusal of [
        'no worker progress: release peer state unknown; verify offline before rollout',
        'no worker progress: release build in progress; live starts paused',
        'fleet controller lease unavailable',
        'fleet swarm claim authority timed out',
        'fleet swarm claim authority unavailable or changed',
        'LIVE_ACCOUNT_CAP: 11 fleet accounts are online or on their way in, and the cap is 11. Log one out before X logs in',
    ]) for (const prefix of ['', step]) {
        const text = `${played}\nRESULT fail script threw: Error: ${refusal}\n[run-module] Stage failed: ${prefix}${refusal}`;
        expect([refusal, prefix, isTransientStageFailure(1, text)]).toEqual([refusal, prefix, true]);
        expect(isTransientStageFailure(1, `${text}\nLIVE_ANOMALY_ABORT: STALL_HIGH_IDLE`)).toBe(false);
        // Only the failure that ended the stage counts, not a refusal that the row played past.
        expect(isTransientStageFailure(1, `${played}\nRESULT fail script threw: Error: ${refusal}\n[run-module] Stage failed: no path to the bank`)).toBe(false);
    }
    // These need a person or a session recovery, and a text that nobody knows is a fault of the stage.
    for (const held of ['fleet account claim held by swarm (x by pid 1; logout held)', 'live admission paused by stop file', 'the door did not open']) {
        expect(isTransientStageFailure(1, `${played}\n[run-module] Stage failed: ${step}${held}`)).toBe(false);
    }
});

// The server can log the account out in the same step that took its second life.
test('the death that ends a row is no transient end, also when its step ended on a logout by the server', () => {
    const logout = 'RESULT fail session ended: logged-out', step = `PLAN_ROW_STEP_FAILED plan-05-fight-arena: scripts/aio-quester.ts sweep arena: ${logout}`;
    expect(isTransientStageFailure(1, `${logout}\n[run-module] Stage failed: ${step}`)).toBe(true);
    expect(isTransientStageFailure(1, `${logout}\n[run-module] Stage failed: died in plan-05-fight-arena, the second death of this entry, after x: ${step}`)).toBe(false);
});
