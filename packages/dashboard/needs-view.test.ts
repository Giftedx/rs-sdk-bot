import { expect, test } from 'bun:test';
import { HOLD_MS, SAVE_MS } from '../core/src/needs';
import { needFacts, needsView, type NeedReads, type NeedState } from './needs-view';
import { publicView } from './publish-relay';

const now = Date.parse('2026-12-25T02:00:00Z');
const stage = { row: 'troll-chain', title: 'Quests: troll chain', detail: '', place: 55, of: 79, ticks: 900, planned: 850, idlePct: 9 };
const run = (extra: object = {}) => ({ account: 'Racer', state: 'playing', note: null, open: 7, stage, ...extra });
const race = (...runs: object[]) => ({ runs }) as unknown as NeedState['race'];
const state = (extra: Partial<NeedState> = {}): NeedState => ({
    bots: [{ name: 'racer', lastSeen: now - 1_000, planJob: { state: 'running' } }],
    race: race(run()),
    procs: [{ script: 'server.ts', accounts: [] }, { script: 'live-runner.ts', accounts: ['Racer'] }],
    host: { cpu: 40, cores: 12, freeGB: 9, floorGB: 4 },
    brain: { available: true, defects: 0 }, loops: [], prs: [], ...extra,
});
const saved = (ms: number) => `FLEET_AGENT sync RESULT ok fleet-sync pushed=true at ${new Date(now - ms).toISOString()}`;
const reads = (extra: Partial<NeedReads> = {}): NeedReads => ({
    controllers: [{ name: 'swarm', state: 'running' }, { name: 'fleet-agent', state: 'running' }],
    agentLog: saved(60_000), swarmStop: undefined, stageLog: (account, row) => `logs/${account}/${row}.log`, ...extra,
});
const ids = (s: NeedState, r = reads()) => needsView(s, r, now).list.map(n => n.id);

test('a race that plays on a healthy PC needs nobody, and every subject is read', () => {
    expect(needsView(state(), reads(), now)).toEqual({ title: 'Nothing needs you.', list: [], unread: [], stopGB: 4.5 });
});

test('the facts of a run come from its status, the process list, its swarm job and its stage log', () => {
    const tickStats = { currentStandStill: 80, currentDialogTicks: 2, currentWindowTicks: 0 };
    const facts = needFacts(state({ bots: [{ name: 'Racer', at: now - 2_000, tick: 10, lastSeen: now - 2_000, planJob: { state: 'running' }, tickStats }] }), reads(), now);
    expect(facts.runs).toEqual([{ account: 'Racer', state: 'playing', note: null, open: 7, stage, ownerHold: false, awayMs: 2_000, runner: true, job: 'running', log: 'logs/Racer/troll-chain.log', idle: { how: 'still', ticks: 80 } }]);
    expect(ids(state({ race: race(run({ stage: { ...stage, ticks: 1_600 } })) }))).toEqual(['over:Racer']);
});

test('a run with no runner is a need only after a scan of the processes', () => {
    const offline = (procs: NeedState['procs']) => state({ race: race(run({ state: 'offline' })), procs, bots: [{ name: 'Racer', lastSeen: now - 600_000, planJob: { state: 'gave-up after 1 runs' } }] });
    expect(ids(offline([{ script: 'server.ts', accounts: [] }]))).toEqual(['offline:Racer']);
    expect(ids(offline([]))).toEqual([]);
    expect(ids(offline([{ script: 'live-runner.ts', accounts: ['RACER'] }]))).toEqual([]);
});

test('a pause that a person wrote is a need only when it can be a forgotten one', () => {
    const held = (text: string, awayMs: number) => state({ race: race(run({ state: 'held', note: `stop file .practice/stop-Racer: "${text}"` })), bots: [{ name: 'Racer', lastSeen: now - awayMs }] });
    expect(ids(held('swarm stopped', 600_000))).toEqual(['held:Racer']);
    expect(ids(held('claude: wait for the merge', 600_000))).toEqual([]);
    expect(ids(held('claude: wait for the merge', HOLD_MS + 1))).toEqual(['held:Racer']);
    expect(ids(held('owner: rest until noon', 10 * HOLD_MS))).toEqual([]);
});

test('a controller is down only when nothing explains it, and an old save counts', () => {
    const c = (swarm: string, agent: string) => reads({ controllers: [{ name: 'swarm', state: swarm }, { name: 'fleet-agent', state: agent }] });
    expect(ids(state(), c('down', 'running'))).toEqual(['down:swarm.ts']);
    expect(ids(state(), c('stopped', 'never'))).toEqual([]);
    expect(ids(state(), reads({ agentLog: saved(SAVE_MS + 1_000) }))).toEqual(['saves']);
    const [stop] = needsView(state(), reads({ swarmStop: 'owner: no bots tonight\nsecond line' }), now).list;
    expect(stop!.text).toContain('The owner stopped the swarm: "owner: no bots tonight".');
    expect(ids(state(), reads({ swarmStop: 'swarm stopped' }))).toEqual(['stop:stop-swarm']);
});

test('the newest fault of Fleet Brain, the load, the loops and the pull requests each give one line', () => {
    const defect = (id: string, finishedAt: number) => ({ goal: 'defect', status: 'failed', capability: id, why: 'stuck at the door', finishedAt });
    const list = needsView(state({
        brain: { available: true, defects: 2, tasks: [defect('mine_iron', 1), defect('cook_lobster', 2), { goal: 'fleet', status: 'running' }] },
        host: { cpu: 97, cores: 12, freeGB: 4.5, floorGB: 4 },
        loops: [{ name: 'Smith', runs: 5, error: 'no hammer' }],
    }), reads(), now).list;
    expect(list.map(n => [n.id, n.panel])).toEqual([['memory', 'machine'], ['cpu', 'machine'], ['defects', 'jobs'], ['loops', 'jobs']]);
    expect(list[0]!.text).toContain('Racer logs out at its next stage');
    expect(list[2]!.text).toContain('cook_lobster: stuck at the door');
});

test('only an open pull request of the repository owner shows its title', () => {
    const pr = (number: number, author: string, state = 'OPEN') => ({ number, title: `Title ${number}`, state, draft: false, updatedAt: new Date(now - 3_600_000).toISOString(), author, url: `https://github.com/Owner/repo/pull/${number}` });
    const list = needsView(state({ prs: [pr(1, 'Owner'), pr(2, 'Stranger'), pr(3, 'Owner', 'MERGED')] }), reads(), now).list;
    expect(list.map(n => n.id)).toEqual(['prs', 'prs-of-others']);
    expect(list[0]!.text).toContain('#1 "Title 1"');
    expect(list.map(n => n.text).join()).not.toMatch(/Title [23]/);
});

test('what the server has not read is named and gives no need', () => {
    const view = needsView(state({ race: null, procs: [], brain: { available: false }, prs: null }), reads({ agentLog: '' }), now);
    expect(view).toMatchObject({ title: 'Nothing needs you.', list: [], unread: ['the race', 'the programs of the PC', 'the saves of the fleet data', 'Fleet Brain', 'the pull requests'] });
});

test('a visitor does not get the list', () => {
    expect(publicView({ now, bots: [], needs: needsView(state(), reads({ swarmStop: 'owner: secret' }), now) })).not.toHaveProperty('needs');
});
