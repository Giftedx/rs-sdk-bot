// What needs the owner now, for the Command centre, its icon and the title bar. The rules, the limits and the words are
// those of packages/core/src/needs.ts, so the page and `bun tools/now.ts` give one list. This file turns the state of
// the page into the facts of that function. A fact that the page does not know is null, and its rule says nothing.
import { agentWords, idleNow, ownerHold } from '../core/src/need-facts';
import { needs, needsTitle, RUN_MARGIN_GB, type Need, type NeedFacts, type NeedRun } from '../core/src/needs';
import { isAutoStopText } from '../core/src/stop-text';
import type { Race } from '../planner/src/race-splits';

/** `unread`: the subjects that the server has not read, so a short list does not pass for a full one. `stopGB`: a run in
 *  play logs out at its next stage when less memory than this is free. */
export interface NeedsView { title: string; list: Need[]; unread: string[]; stopGB: number | null }

/** The parts of the page's state that hold a fact for the list. */
export interface NeedState {
    bots: readonly any[];
    race: Race | null;
    /** The bun processes of the PC. Empty before the first scan, because the server is one of them. */
    procs: readonly { script: string; accounts: readonly string[] }[];
    host: { cpu: number; cores: number; freeGB: number; floorGB: number | null; drive?: { name: string; freeGB: number } | null };
    brain: { available: boolean; defects?: number; infraOpen?: boolean; tasks?: readonly any[] };
    loops: NonNullable<NeedFacts['loops']>;
    /** Null when the last good answer of GitHub is old. */
    prs: readonly { number: number; title: string; state: string; draft: boolean; updatedAt: string; author: string; url: string }[] | null;
}

/** What the server reads for the list alone. */
export interface NeedReads {
    controllers: readonly { name: string; state: string }[];
    /** The end of .practice/fleet-agent.log. */
    agentLog: string;
    /** The text of the stop file of the swarm, undefined when there is none. */
    swarmStop: string | undefined;
    /** The log of a stage, from the root of the main checkout. */
    stageLog: (account: string, row: string) => string | null;
}

const lower = (name: unknown) => String(name ?? '').toLowerCase();

export function needFacts(s: NeedState, reads: NeedReads, now: number): NeedFacts {
    const bots = new Map(s.bots.map(b => [lower(b.name), b]));
    const run = (r: Race['runs'][number]): NeedRun => {
        const me = lower(r.account), b = bots.get(me);
        return {
            account: r.account, state: r.state, note: r.note, open: r.open, stage: r.stage,
            ownerHold: ownerHold(r.note),
            awayMs: b?.lastSeen ? Math.max(0, now - b.lastSeen) : null,
            runner: s.procs.length ? s.procs.some(p => p.script === 'live-runner.ts' && p.accounts.some(a => lower(a) === me)) : null,
            job: b?.planJob?.state ?? null,
            log: r.stage ? reads.stageLog(r.account, r.stage.row) : null,
            idle: b ? idleNow(b, now) : null,
        };
    };
    const { saves } = agentWords(reads.agentLog), stop = reads.swarmStop;
    const defect = (s.brain.tasks ?? []).filter(t => t.goal === 'defect' && t.status === 'failed').sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0];
    return {
        runs: s.race?.runs.map(run) ?? null,
        // A controller that the owner stopped, or that this PC never ran, is no fault.
        controllers: reads.controllers.filter(c => c.state === 'running' || c.state === 'down').map(c => ({ name: `${c.name}.ts`, up: c.state === 'running' })),
        saves: saves.goodAt === null ? null : saves,
        stops: stop === undefined ? [] : [{ file: 'stop-swarm', text: (stop.split(/\r?\n/)[0] ?? '').trim(), owner: !isAutoStopText(stop) }],
        host: s.host,
        brain: s.brain.available ? { defects: s.brain.defects ?? 0, first: defect ? `${defect.capability ?? defect.id}: ${defect.why ?? ''}` : null, infraOpen: s.brain.infraOpen } : null,
        loops: s.loops,
        prs: s.prs?.filter(p => p.state === 'OPEN').map(p => ({
            number: p.number, title: p.title, draft: p.draft, updatedAt: Date.parse(p.updatedAt),
            own: !!p.author && p.author === /github\.com\/([^/]+)\//.exec(p.url)?.[1],
        })) ?? null,
    };
}

export function needsView(s: NeedState, reads: NeedReads, now: number): NeedsView {
    const facts = needFacts(s, reads, now), list = needs(facts, now), unread: string[] = [];
    if (!facts.runs) unread.push('the race');
    if (!s.procs.length) unread.push('the programs of the PC');
    if (!facts.saves) unread.push('the saves of the fleet data');
    if (!facts.brain) unread.push('Fleet Brain');
    if (!facts.prs) unread.push('the pull requests');
    return { title: needsTitle(list.length), list, unread, stopGB: s.host.floorGB === null ? null : s.host.floorGB + RUN_MARGIN_GB };
}
