// The default text of `bun tools/now.ts`: what needs a hand (packages/core/src/needs.ts), then one line for each subject.
// Pure: tools/now.ts reads the files, the processes and GitHub, and these functions turn them into facts and lines.
// The first word of each line is fixed, because agents filter on it: ironman <name>, proof, control, host, logins, heavy, stop, swarm, jobs.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { age, needs, needsTitle, runsInPlay, type NeedFacts, type NeedRun } from '../packages/core/src/needs';
import { overallWords, type FailedTries, type Race, type RaceRun, type RightNow } from '../packages/planner/src/race-splits';
import { runWords } from './progress';

/** The whole text stays under this many characters in every state: each agent pays for it on each call. */
export const SHORT_MAX = 3_500;
/** The needs take at most so much of it. `--all` prints the others. */
const NEEDS_MAX = 2_000;

export interface Tree { branch: string; head: string; dirty: number; behind: number | null; ahead: number | null; sdk: string }
export interface ShortInput {
    facts: NeedFacts;
    /** Null when it could not be read. Its runs carry the extra facts of `facts.runs`. */
    race: (Omit<Race, 'runs'> & { runs: (RaceRun & NeedRun)[] }) | null;
    /** For each run in play whose next rows have an old practice proof, one line (proofLine of tools/ready-proof.ts). It is a warning and no need. */
    proofs?: readonly string[];
    /** The Iron Man boards that one of our accounts leads. */
    firsts: { board: string; name: string }[];
    /** The controllers with the age of their process, null when it does not run. The list is null when the process scan failed. */
    control: { name: string; up: number | null }[] | null;
    heavy: [name: string, count: number][] | null;
    /** The live accounts of this PC with no copy of their login in the vault, null when not known (unsavedLogins of need-facts.ts). */
    unsaved: readonly string[] | null;
    /** How long the PC runs, in ms. */
    up: number;
    swarm: { at: number; running: number; maxBots: number; starting: number; jobs: { account: string; state: string }[] } | null;
    brain: { goals: number; chains: { account: string; step: string }[]; idle: [reason: string, accounts: number][] } | null;
    /** The last 24 h. */
    progress: { ok: number; stopped: number; failed: number; xp: number; levels: number; quests: number } | null;
    prs: { number: number; branch: string; own: boolean; draft: boolean }[] | null;
    /** The main checkout. `github` is true when `behind` counts against GitHub, false when it counts against the last fetch. */
    main: Tree & { github: boolean };
    /** This checkout, when it is not the main one. */
    here: Tree | null;
    /** What only `--all` shows. */
    more: string[];
}

const n = (v: number) => Math.round(v).toLocaleString('en-US');
const some = (list: readonly string[], max: number) => `${list.slice(0, max).join(', ')}${list.length > max ? `, +${list.length - max}` : ''}`;
const cut = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 3)}...` : text;

/** The line on the accounts that a failed disk takes away. It is no need: the owner decides what goes into the public vault. */
export const unsavedLine = (names: readonly string[] | null | undefined): string | null => names?.length
    ? `logins  ${names.length} live account${names.length === 1 ? ' has' : 's have'} no copy of the login in the vault (${some(names, 3)}): bun scripts/fleet-vault.ts status` : null;

/** The commits of master, newest first, and the open pull requests, in one request. gh fills in the owner and the name. */
export const GITHUB_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){owner{login}
ref(qualifiedName:"refs/heads/master"){target{... on Commit{history(first:50){nodes{oid committedDate messageHeadline}}}}}
pullRequests(states:OPEN,first:30,orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number title isDraft updatedAt headRefName author{login}}}}}`;
interface GithubAnswer { data?: { repository?: { owner: { login: string }; ref: { target: { history: { nodes: { oid: string; committedDate: string; messageHeadline: string }[] } } }; pullRequests: { nodes: { number: number; title: string; isDraft: boolean; updatedAt: string; headRefName: string; author: { login: string } | null }[] } } } }
/** What GitHub says. `waiting` is null when `head` is not among the last commits of master. Null when the answer has another shape. */
export function githubFacts(answer: unknown, head: string): { waiting: { commits: number; oldestAt: number | null; oldest: string | null } | null; prs: { number: number; title: string; branch: string; own: boolean; draft: boolean; updatedAt: number }[] } | null {
    const repo = (answer as GithubAnswer | null)?.data?.repository;
    if (!repo?.ref?.target?.history || !repo.pullRequests) return null;
    const commits = repo.ref.target.history.nodes, at = commits.findIndex(c => c.oid.startsWith(head)), oldest = commits[at - 1];
    return {
        waiting: at < 0 ? null : { commits: at, oldestAt: oldest ? Date.parse(oldest.committedDate) : null, oldest: oldest?.messageHeadline ?? null },
        prs: repo.pullRequests.nodes.map(p => ({ number: p.number, title: p.title, branch: p.headRefName, own: p.author?.login === repo.owner.login, draft: p.isDraft, updatedAt: Date.parse(p.updatedAt) })),
    };
}

const triesWords = (t: FailedTries) => `${t.tries} failed tr${t.tries === 1 ? 'y' : 'ies'}, ${n(t.ticks)} ticks lost${t.reason ? `, last "${cut(t.reason.replaceAll('"', "'"), 80)}"` : ''}`;
function nowWords({ task: t, others, food }: RightNow): string {
    const task = t ? [`${t.name}, ${t.left === null ? `${t.of} kills` : `${t.left} of ${t.of} kills left`}, ${n(t.ticks)}${t.usual === null ? '' : ` of ${n(t.usual)}`} ticks`] : [];
    return [...task, `${others || 'no'} other player${others === 1 ? '' : 's'}`, `${food || 'no'} food`].join(', ');
}

/** The same numbers as `bun tools/race.ts`, in one line. */
function runLine(r: RaceRun & NeedRun, race: Race): string {
    const s = r.stage, overall = r.splits.find(x => x.id === 'overall');
    const hold = r.note ? ` (${cut(r.note, 200)})` : '', away = r.awayMs == null ? '' : ` ${age(r.awayMs)}`;
    const state = r.state === 'playing' ? `online${hold && `, stops before its next stage${hold}`}` : r.state === 'held' ? `HELD${away}${hold}` : `OFFLINE${away}`;
    const parts = [`ironman ${r.account} ${state}, ${r.runner == null ? 'runner not known' : r.runner ? 'runner up' : 'no runner'}`, `clock ${n(r.clock)}, boards ${r.done}/${r.splits.length}`];
    if (overall?.ticks != null) {
        const against = overallWords(race, r.account, overall.ticks, r.miss ?? 0);
        parts.push(`Overall ${overall.state === 'done' ? 'at' : 'forecast at'} ${n(overall.ticks)}${r.miss === null ? '' : `, give or take ${n(r.miss)}`}${against && `: ${against}`}`);
    }
    parts.push(s ? `stage ${s.place}/${s.of} ${s.title} (${s.row}), ${n(s.ticks)}${s.planned ? ` of ${n(s.planned)}` : ''} ticks${s.idlePct === null ? '' : `, idle ${s.idlePct}%`}` : 'between two stages');
    if (s?.tries) parts.push(triesWords(s.tries));
    if (s?.now) parts.push(`now ${nowWords(s.now)}`);
    if (r.next.length) parts.push(`then ${r.next.join(', ')}`);
    return [...parts, ...r.waiting.map(w => w.replace(/\.$/, ''))].join('; ');
}

function raceLines({ race, firsts }: ShortInput): string[] {
    if (!race) return ['ironman not known: the runs could not be read. Run bun tools/race.ts.'];
    const out = race.faults.slice(0, 2).map(f => `ironman WARN ${cut(f, 200)}`), runs = runsInPlay(race.runs);
    out.push(...runs.length ? runs.map(r => runLine(r, race)) : ['ironman no run is in play']);
    // A run that has just closed its last board stays in the live list until its job ends.
    const over = [...race.finished, ...race.runs.flatMap(r => r.state === 'done' && r.score !== null ? [{ account: r.account, score: r.score }] : [])].sort((a, b) => a.score - b.score);
    if (over.length) out.push(`ironman finished: ${over.length} runs, best score ${over.slice(0, 3).map(f => `${f.account} ${n(f.score)}`).join(', ')}; we lead ${firsts.length ? some(firsts.map(f => `${f.board} (${f.name})`), 6) : 'no Iron Man board'}`);
    return out;
}

const IDLE_REASONS: Readonly<Record<string, string>> = { paused_owner: 'on hold by the owner', campaign_state_staging: 'wait for their launch', protected_clock_no_campaign: 'keep a fresh clock' };

function fleetLines({ swarm: sw, brain: b, facts, race }: ShortInput, now: number): string[] {
    const out: string[] = [];
    if (sw) {
        out.push(`swarm   ${sw.running} of ${sw.maxBots} bots, ${sw.starting} starting; state ${age(now - sw.at)} old`);
        const done = new Set(race?.finished.map(f => f.account)), groups = [...Map.groupBy(sw.jobs, j => cut(j.state, 60))].sort((x, y) => y[1].length - x[1].length);
        const words = groups.map(([state, jobs]) => { const open = jobs.filter(j => !done.has(j.account)).map(j => j.account); return `${jobs.length} ${state} (${open.length ? some(open, 5) : 'finished runs'})`; });
        out.push(`jobs    ${words.length ? some(words, 5) : 'none'}`);
    } else out.push('swarm   not known: .practice/swarm-state.json could not be read');
    if (b) {
        out.push(`brain   ${b.goals} goals, ${facts.brain?.defects ?? 0} defects, ${b.chains.length} chain${b.chains.length === 1 ? '' : 's'}${b.chains.length ? ` (${some(b.chains.map(c => cut(`${c.account}: ${c.step}`, 60)), 3)})` : ''}`);
        if (b.idle.length) out.push(`idle    ${some(b.idle.map(([why, count]) => `${count} ${cut(IDLE_REASONS[why] ?? why.replaceAll('_', ' '), 60)}`), 4)}`);
    }
    return out;
}

const treeText = (t: Tree, against: string) => `${t.branch} @ ${t.head}, ${t.behind === null ? 'not compared with' : `${t.behind} behind`} ${against}${t.ahead ? `, ${t.ahead} ahead` : ''}, ${t.dirty} changed files, SDK ${t.sdk}`;

function subjectLines(i: ShortInput, now: number): string[] {
    const { facts, control, heavy, prs, progress: p } = i, { host, page } = facts, out = [...raceLines(i), ...i.proofs ?? []], saved = facts.saves?.goodAt;
    out.push(control ? `control ${[...control.map(c => c.up === null ? `${c.name} DOWN` : `${c.name} up ${age(c.up)}`), page ? `dashboard ${page === 'up' ? 'answers' : page === 'slow' ? 'SLOW' : 'DOWN'}` : ''].filter(Boolean).join(', ')}${saved ? `; fleet data saved ${age(now - saved)} ago` : ''}`
        : 'control not known: the process scan failed');
    if (host?.freeGB != null && host.floorGB != null) out.push(`host    free ${host.freeGB.toFixed(1)} GiB, ${Math.max(0, host.freeGB - host.floorGB).toFixed(1)} above the floor${host.commitGB == null ? '' : `, commit ${host.commitGB.toFixed(1)} GiB free`}; cpu ${Math.round(host.cpu ?? 0)}%; ${host.drive ? `drive ${host.drive.name} ${Math.round(host.drive.freeGB)} GiB free; ` : ''}up ${age(i.up)}`);
    const unsaved = unsavedLine(i.unsaved);
    if (unsaved) out.push(unsaved);
    out.push(heavy ? `heavy   ${heavy.map(([name, count]) => `${name} ${count}`).join(', ') || 'none'}` : 'heavy   not known: the process scan failed. Do not start a heavy job.');
    out.push(`stop    ${facts.stops?.map(s => `${s.file}: "${cut(s.text, 120)}"`).join('; ') || 'no stop-swarm'}`);
    out.push(...fleetLines(i, now));
    if (p) out.push(`progress 24 h: runs ${runWords(p)}, XP +${n(p.xp)}, levels +${n(p.levels)}, quests +${n(p.quests)}`);
    out.push(prs ? `prs     ${prs.length} open${prs.length ? `: ${some(prs.map(x => `#${x.number} ${x.own ? cut(x.branch, 40) : 'of another person'}${x.draft ? ' (draft)' : ''}`), 6)}` : ''}` : 'prs     not known: GitHub did not answer');
    out.push(`main    ${treeText(i.main, i.main.github ? 'GitHub' : 'the last fetch')}`);
    if (i.here) out.push(`here    ${treeText(i.here, 'the last fetch')}`);
    out.push(`more    bun tools/now.ts --all: ${i.more.join(', ')}`);
    return out;
}

/** Cuts the longest lines until all of them fit in `room` characters. */
function fit(lines: readonly string[], room: number): string[] {
    let max = Math.max(...lines.map(l => l.length));
    while (max > 40 && lines.reduce((sum, l) => sum + Math.min(l.length, max) + 1, 0) > room) max -= 10;
    return lines.map(l => cut(l, max));
}

/** The default text: what needs a hand, then the state. It is never longer than SHORT_MAX. */
export function shortLines(i: ShortInput, now: number): string[] {
    const list = needs(i.facts, now), out = [`now     ${new Date(now).toISOString().slice(11, 16)} UTC. ${needsTitle(list.length)}`];
    let used = 0;
    for (const [k, need] of list.entries()) {
        const line = `  ${k + 1}  ${cut(need.text, 500)}`;
        used += line.length + 1;
        if (used > NEEDS_MAX) { out.push(`  and ${list.length - k} more: bun tools/now.ts --all`); break; }
        out.push(line);
    }
    return [...out, ...fit(subjectLines(i, now), SHORT_MAX - out.join('\n').length - 1)];
}
