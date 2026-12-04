import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    EXIT_TRANSIENT, STAGES, XP_99, buildReceipt, evaluateStage, isTransientStageFailure, loadKeyedState, parseStageState, passedFor, resumeIndex, sourceRevision,
    stageForScript, stateFileFor, type KeyedState, type StageDef,
} from './stage-receipt';
import { XP_99 as LOOP_XP_99 } from './loop-a-live';

const stage = (id: string): StageDef => STAGES.find(s => s.id === id)!;
const source = { sha: 'a'.repeat(40), dirty: [] };
const at99 = (...skills: string[]) => Object.fromEntries(skills.map(s => [s, XP_99]));

describe('stage receipts', () => {
    test('XP_99 matches the loops and every stage declares an output', () => {
        expect(XP_99).toBe(LOOP_XP_99);
        expect(STAGES.map(s => s.id)).toEqual([
            'sweep1', 'sweep2', 'sweep3', 'sweep4', 'sweep5', 'sweep6', 'sweep7', 'sweep8', 'sweep9', 'sweep10', 'sweep11', 'sweep12',
            'sweep13', 'sweep14', 'sweep15', 'loop-a', 'loop-c1', 'loop-c2', 'loop-b', 'loop-d',
        ]);
        for (const s of STAGES) expect(s.outputs.qpAtLeast !== undefined || (s.outputs.skillsAt99?.length ?? 0) > 0).toBe(true);
        expect(stage('sweep15').outputs.qpAtLeast).toBe(145);
    });

    test('a module script maps to its stage; loop-c-live.ts splits by LOOP_C_PART', () => {
        expect(stageForScript('/r', 'scripts/ironman-live-run/loop-d-live.ts', {})?.id).toBe('loop-d');
        expect(stageForScript('/r', 'scripts/ironman-live-run/loop-c-live.ts', { LOOP_C_PART: '1' })?.id).toBe('loop-c1');
        expect(stageForScript('/r', 'scripts/ironman-live-run/loop-c-live.ts', { LOOP_C_PART: '2' })?.id).toBe('loop-c2');
        expect(stageForScript('/r', 'scripts/ironman-live-run/loop-c-live.ts', {})).toBeUndefined();
        expect(stageForScript('/r', 'scripts/other.ts', {})).toBeUndefined();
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
        const noState = buildReceipt({ stage: stage('loop-d'), account: 'A', source, exitCode: 0, state: undefined });
        expect(noState.pass).toBe(false);
        expect(noState.evaluation.missing).toEqual(['no STAGE_STATE or CHECKPOINT line']);

        const short = buildReceipt({
            stage: stage('loop-d'), account: 'A', source, exitCode: 0,
            state: { qp: 145, completedQuests: 68, skills: { Runecraft: XP_99 - 1 }, source: 'STAGE_STATE' },
        });
        expect(short.pass).toBe(false);
        expect(short.evaluation.missing).toEqual([`Runecraft ${XP_99 - 1} < ${XP_99}`]);

        const done = buildReceipt({
            stage: stage('loop-d'), account: 'A', source, exitCode: 0,
            state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' },
        });
        expect(done.pass).toBe(true);

        const crashed = buildReceipt({
            stage: stage('loop-d'), account: 'A', source, exitCode: 1,
            state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' },
        });
        expect(crashed.pass).toBe(false);
        expect(evaluateStage(stage('sweep8'), { qp: 105, completedQuests: 0, skills: {}, source: 'CHECKPOINT' }).missing).toEqual(['qp 105 < 106']);
    });

    test('resume skips only stages with a passing receipt for this account and partner', () => {
        const pass = (id: string, account: string, alt: string | null) => ({
            status: 'passed' as const,
            receipt: buildReceipt({
                stage: stage(id), account, alt, source, exitCode: 0,
                state: { qp: 145, completedQuests: 68, skills: at99('Runecraft'), source: 'STAGE_STATE' as const },
            }),
        });
        const state: KeyedState = { account: 'A', alt: 'P', stages: { sweep1: pass('sweep1', 'A', null), sweep2: pass('sweep2', 'A', 'P') } };
        expect(resumeIndex(STAGES, state, 'A', 'P')).toBe(2);
        // Another partner: the co-op stage reruns.
        expect(resumeIndex(STAGES, state, 'A', 'Q')).toBe(1);
        // Another account: nothing carries over.
        expect(resumeIndex(STAGES, state, 'B', 'P')).toBe(0);
        // A passed flag without a receipt is not a pass.
        expect(passedFor({ status: 'passed' }, stage('sweep1'), 'A', 'P')).toBe(false);
        // A failing receipt is not a pass, whatever the status says.
        const failing = { status: 'passed' as const, receipt: { ...pass('sweep1', 'A', null).receipt, pass: false } };
        expect(passedFor(failing, stage('sweep1'), 'A', 'P')).toBe(false);
    });

    test('state files are keyed by account and partner; the legacy file needs explicit acceptance', () => {
        const dir = mkdtempSync(join(tmpdir(), 'stage-receipt-'));
        expect(stateFileFor(dir, 'IrnBru', 'Mightyrod')).toBe(join(dir, 'state-IrnBru-Mightyrod.json'));
        writeFileSync(join(dir, 'state.json'), JSON.stringify({ account: 'IrnBru', alt: 'Mightyrod', stages: { sweep1: { status: 'passed' }, sweep2: { status: 'failed' } } }));

        expect(loadKeyedState(dir, 'IrnBru', 'Mightyrod', false)).toEqual({ state: { account: 'IrnBru', alt: 'Mightyrod', stages: {} }, legacy: [] });
        expect(loadKeyedState(dir, 'Other', 'Mightyrod', true).legacy).toEqual([]);

        const accepted = loadKeyedState(dir, 'IrnBru', 'Mightyrod', true);
        expect(accepted.legacy).toEqual(['sweep1']);
        expect(resumeIndex(STAGES, accepted.state, 'IrnBru', 'Mightyrod')).toBe(1);
        expect(accepted.state.stages.sweep1!.receipt!.source.sha).toBe('legacy');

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
        expect(isTransientStageFailure(1, 'LOOP_D_BODY_FALADOR_TRIP {}\nECONNRESET')).toBe(false);
        expect(isTransientStageFailure(1, 'LIVE_ANOMALY_ABORT: ZERO_PROGRESS_LOOP')).toBe(false);
        expect(isTransientStageFailure(1, 'Error: no path to the bank')).toBe(false);
    });

    test('the source revision is the full commit plus the changed tracked files', () => {
        const calls: string[][] = [];
        const fake = (args: string[]) => {
            calls.push(args);
            const out = args[0] === 'rev-parse' ? `${'b'.repeat(40)}\n` : ' M scripts/ironman-live-run/loop-d-live.ts\n';
            return { exitCode: 0, stdout: Buffer.from(out) } as ReturnType<typeof Bun.spawnSync>;
        };
        expect(sourceRevision('/r', fake)).toEqual({ sha: 'b'.repeat(40), dirty: ['scripts/ironman-live-run/loop-d-live.ts'] });
        expect(calls[1]).toEqual(['status', '--porcelain', '--untracked-files=no', '--', 'scripts', 'packages', 'knowledge', 'vendor']);
    });
});
