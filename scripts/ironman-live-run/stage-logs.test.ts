import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasAnyLogFile } from './live-runner';
import { legacyStageLogPath, listStageLogFiles, stageLogPath, stageLogsFor, stageLogsRoot } from './stage-logs';
import { fileStage, readStageFiles, stageTable } from './stage-table';

const header = (stage: string, account: string, at: string) => `=== [${at}] START ${stage} account=${account} release=aaaaaaaaaaaa freeGB=9 ===`;
const ledger = (ticks: number, bot: string) => `LEDGER ticks=${ticks} xp=0 inventory=0 move=0 anim=0 dialog=0 stun=0 idle=0 idlePct=0.0 xpGain=0 bot=${bot}`;

function fixture(): string {
    const live = mkdtempSync(join(tmpdir(), 'stage-logs-'));
    const s = 'plan-04-waterfall';
    mkdirSync(stageLogsRoot(live), { recursive: true });
    // The shared log of earlier runs: both accounts appended their attempts to one file.
    writeFileSync(legacyStageLogPath(live, s), [
        header(s, 'IronKilt', '2026-12-16T00:00:00.000Z'), 'START 1 1 0', ledger(100, 'IronKilt'),
        header(s, 'HaggisIron', '2026-12-16T01:00:00.000Z'), 'START 1 1 0', ledger(70, 'HaggisIron'),
    ].join('\n'));
    for (const [account, ticks, at] of [['IronKilt', 40, '2026-12-17T00:00:00.000Z'], ['HaggisIron', 30, '2026-12-17T01:00:00.000Z']] as const) {
        mkdirSync(join(stageLogsRoot(live), account), { recursive: true });
        writeFileSync(stageLogPath(live, account, s), [header(s, account, at), 'START 1 1 0', ledger(ticks, account)].join('\n'));
    }
    return live;
}

describe('per-account stage logs', () => {
    test('each account writes its own log; the shared log of earlier runs stays readable', () => {
        const live = fixture();
        try {
            expect(stageLogPath(live, 'HaggisIron', 'plan-04-waterfall')).toBe(join(live, 'logs', 'HaggisIron', 'plan-04-waterfall.log'));
            expect(stageLogPath(live, 'HaggisIron', 'plan-04-waterfall', '.partner-prestage.log')).toBe(join(live, 'logs', 'HaggisIron', 'plan-04-waterfall.partner-prestage.log'));
            expect(stageLogsFor(live, 'IronKilt', 'plan-04-waterfall')).toEqual([legacyStageLogPath(live, 'plan-04-waterfall'), stageLogPath(live, 'IronKilt', 'plan-04-waterfall')]);
            expect(stageLogsFor(live, 'IronCaber', 'plan-04-waterfall')).toEqual([legacyStageLogPath(live, 'plan-04-waterfall')]);
            expect(() => stageLogPath(live, '../x', 's')).toThrow(/folder/);
            expect(listStageLogFiles(stageLogsRoot(live)).map(f => f.name)).toEqual(['HaggisIron/plan-04-waterfall.log', 'IronKilt/plan-04-waterfall.log', 'plan-04-waterfall.log']);
            expect(listStageLogFiles(stageLogsRoot(live), { accounts: ['ironkilt'] }).map(f => f.name)).toEqual(['IronKilt/plan-04-waterfall.log', 'plan-04-waterfall.log']);
            expect(hasAnyLogFile(stageLogsRoot(live))).toBe(true);
            expect(hasAnyLogFile(join(live, 'none'))).toBe(false);
        } finally {
            rmSync(live, { recursive: true, force: true });
        }
    });

    test('an account folder with no shared log still counts as logs for the prewarm', () => {
        const live = mkdtempSync(join(tmpdir(), 'stage-logs-'));
        try {
            mkdirSync(join(stageLogsRoot(live), 'IronCaber'), { recursive: true });
            expect(hasAnyLogFile(stageLogsRoot(live))).toBe(false);
            writeFileSync(stageLogPath(live, 'IronCaber', 'plan-00-start'), 'x\n');
            expect(hasAnyLogFile(stageLogsRoot(live))).toBe(true);
        } finally {
            rmSync(live, { recursive: true, force: true });
        }
    });

    test('the stage table counts one account across its folder and the shared log', () => {
        const live = fixture();
        try {
            expect(fileStage('HaggisIron/plan-04-waterfall.log')).toBe('plan-04-waterfall');
            const files = readStageFiles(stageLogsRoot(live), ['HaggisIron']);
            expect(files.map(f => f.file)).toEqual(['HaggisIron/plan-04-waterfall.log', 'plan-04-waterfall.log']);
            const [row] = stageTable(files, { account: 'HaggisIron' });
            expect(row).toMatchObject({ stage: 'plan-04-waterfall', ticks: 100, sessions: 2, files: ['plan-04-waterfall.log', 'HaggisIron/plan-04-waterfall.log'] });
            const [kilt] = stageTable(readStageFiles(stageLogsRoot(live)), { account: 'IronKilt' });
            expect(kilt).toMatchObject({ ticks: 140 });
        } finally {
            rmSync(live, { recursive: true, force: true });
        }
    });
});
