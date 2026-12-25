// Reads the facts that the list of needs takes beside the state of the page (needs-view.ts).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { controllerStates } from '../../../core/src/controllers';
import { driveFact, liveFolders } from '../../../core/src/need-facts';
import { readStopFile } from '../../../core/src/practice-paths';
import { capacityState } from '../../collection';
import { tailLines } from '../../jsonl-tail';
import { needsView, type NeedReads, type NeedState, type NeedsView } from '../../needs-view';
import { every, practice, root } from '../config';
import { getPrRows, getPrsAt, procs } from './host';
import { raceSplits } from './plans';
import { fleetDiagnostics } from './results';

const AGENT_LOG = join(practice, 'fleet-agent.log'), AGENT_LINES = 400;
const STAGE_LOGS = join(practice, 'ironman-live-run', 'logs');
/** Three rounds of refreshPrs with no answer: the list of pull requests is then not known. */
const PRS_OLD_MS = 15 * 60_000;

// One sample of the load jumps over a limit and back, and the list must not flicker: it takes the mean of a minute.
const LOAD_MS = 60_000;
const load: { at: number; cpu: number; freeGB: number }[] = [];
function meanLoad(cpu: number, freeGB: number, now: number): { cpu: number; freeGB: number } {
    load.push({ at: now, cpu, freeGB });
    while (now - load[0]!.at > LOAD_MS) load.shift();
    const mean = (key: 'cpu' | 'freeGB') => load.reduce((sum, l) => sum + l[key], 0) / load.length;
    return { cpu: mean('cpu'), freeGB: mean('freeGB') };
}

/** The newest log of the row in the account's own folder (scripts/ironman-live-run/stage-logs.ts: `plan-<place>-<row>.log`). */
function stageLog(account: string, row: string): string | null {
    try {
        const folder = join(STAGE_LOGS, account);
        const newest = readdirSync(folder).filter(f => f.replace(/^plan-\d+-/, '') === `${row}.log`)
            .map(f => ({ f, at: statSync(join(folder, f)).mtimeMs })).sort((a, b) => b.at - a.at)[0];
        return newest ? `.practice/ironman-live-run/logs/${account}/${newest.f}` : null;
    } catch { return null; }
}

const reads = (): NeedReads => ({
    controllers: every(5_000, 'needs:controllers', () => controllerStates(root)),
    agentLog: every(10_000, 'needs:agent-log', () => tailLines(AGENT_LOG, AGENT_LINES).join('\n')),
    swarmStop: every(5_000, 'needs:swarm-stop', () => readStopFile('swarm', root)),
    stageLog: (account, row) => every(30_000, `needs:stage-log:${account}:${row}`, () => stageLog(account, row)),
});

export function pageNeeds(s: { bots: readonly any[]; sys: { cpu: number; cores: number; freeGB: number }; swarm: any; brain: NeedState['brain'] }, now: number): NeedsView {
    return needsView({
        bots: s.bots, race: raceSplits(now), procs, brain: s.brain,
        host: { ...meanLoad(s.sys.cpu, s.sys.freeGB, now), cores: s.sys.cores, floorGB: capacityState(s.swarm, s.sys.freeGB, now).floorGB, drive: every(60_000, 'needs:drive', () => driveFact(...liveFolders(root))) },
        loops: fleetDiagnostics(now).failLoops,
        prs: now - getPrsAt() < PRS_OLD_MS ? getPrRows() : null,
    }, reads(), now);
}
