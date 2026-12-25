import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { stageAt, stageSpans } from './evidence';

// Activity, Agents & jobs and Host resources with the real functions of the page.
const source = readFileSync(new URL('./operations.js', import.meta.url), 'utf8'), page = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const cut = (s: string, from: string, to: string) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`missing ${from}`); return s.slice(a, b); };
const code = cut(page, 'function procGroups(', '\n') + ';' + cut(source, ' const isOwner=', ' const defaultHidden=');
const escape = (text: unknown) => String(text).replace(/[<>"&]/g, c => `&#${c.charCodeAt(0)};`);
const NOW = 1_800_000_000_000, DAY = 864e5;
function panels(S: any = {}, { owner = true, activityFilter = 'live', taskFilter = 'running' } = {}) {
    const window: any = { atlasOperator: () => owner, atlasHousekeeping: () => false, atlasJobName: String };
    return new Function('S', 'window', 'E', 'nf', 'age', 'ago', 'safeName', 'observedAt', 'activityFilter', 'taskFilter', 'pluginNames',
        `let taskFilterPicked=true,taskId=null,meta=null,metaError='',message='';${code};return {activity,jobs,machine,outcomeLine};`)(
        { now: NOW, ...S }, window, escape, (n: number) => n.toLocaleString('en-US'), () => '1m', () => '0s', String, () => NOW, activityFilter, taskFilter, { machine: 'Host resources', prs: 'Pull requests' },
    ) as { activity(): string; jobs(): string; machine(): string; outcomeLine(r: object): string };
}
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const RACE = 'Official Iron Man multi hiscore speedrun: from tick 0, the Mightyrod route';
const REAL: [string, any, string][] = [
    ['a quest of the race', { goal: RACE, stage: 'Quests: troll chain', text: 'ok qp=1  xp=attack=75000,magic=1200 at=2965,3379,0 ticks=741 hpMin=54 eats=0 walkTicks=517 retries=0 died=false milestones=10,40,50 jumps=' }, 'Quests: troll chain · +75,000 Attack, +1,200 Magic · 1 quest point · 741 ticks'],
    ['a gain that stands twice', { text: 'ok craftingXp=5000  xp=crafting=5000 at=2933,3287,0 ticks=12 hpMin=99' }, '+5,000 Crafting · 12 ticks'],
    ['gains without a list', { text: 'ok attackXp=343750 strengthXp=343750 preserved=true rewardsBanked=false at=2542,3570,0 ticks=925 hpMin=70' }, '+343,750 Attack, +343,750 Strength · 925 ticks'],
    ['many gains', { text: 'ok qp=2  xp=attack=1,strength=5,magic=4,ranged=3,prayer=2 at=1,2,0 ticks=1' }, '+5 Strength, +4 Magic, +3 Ranged and 2 more skills · 2 quest points · 1 tick'],
    ['a helper', { text: 'ok hero-helper staged at=2780,3198 sideRoom=1 key=1 exitTele=0  xp= at=2780,3198,0 ticks=3 hpMin=99' }, 'Hero helper staged · 3 ticks'],
    ['only quest points', { text: 'ok qp=4' }, '4 quest points'],
    ['words with a second part', { text: 'ok Cook complete; observed QP, Cooking XP, input costs and retained assets' }, 'Cook complete'],
    ['a JSON body', { text: 'ok essence {"ok":true,"totalMined":1500,"held":0,"died":false}' }, 'Essence: total mined 1,500'],
    ['a death', { text: 'ok qp=1 ticks=9 died=true at=1,2,0' }, 'died · 1 quest point · 9 ticks'],
    ['a stop file', { ok: false, goal: RACE, text: 'fail stop file' }, 'A stop file ended it'],
    ['a walk', { ok: false, text: 'fail Error: walk to heroes-runite: mine_log_balance1 op1: not through mine_log_balance1 to 2603,3477 (at {"x":2598,"z":3477,"level":0})' }, 'Walk to heroes runite: mine log balance1 op1: not through mine log balance1 to 2603,3477'],
    ['a step', { ok: false, stage: 'Creature of Fenkenstrain', text: 'fail step pickpocket Ring of Charos  xp=attack=4000 at=1,2,0 ticks=1089 hpMin=3' }, 'Creature of Fenkenstrain · The step "pickpocket Ring of Charos" failed · +4,000 Attack · 1,089 ticks'],
    ['a busy PC', { ok: false, goal: 'mission:mission:pk-squad:item:2434', text: 'fail stalled: event loop blocked for 60 s; last log line: [Billionaire] RELEASE daa7ea604cc7' }, 'Pk squad item 2434 · The PC was too busy: the worker stood still for 60 s'],
    ['a trade', { ok: false, goal: 'aio-logistics', text: 'fail fleet-trade xfer-1796297780575-4 failed 0/4: Error: partner failed: no trade' }, 'Aio logistics · Fleet trade failed 0/4: partner failed: no trade'],
    ['a reason behind a number', { ok: false, text: 'fail order short bought=0/3: shop out of stock ticks=204 boughtTotal=0' }, 'Order short: shop out of stock · 204 ticks'],
    ['a named reason', { ok: false, text: 'fail karambwanji ok=false banked=0 ticks=6 failure=ferry needs 60 coins and the bank holds 0' }, 'Karambwanji: ferry needs 60 coins and the bank holds 0 · 6 ticks'],
    ['a stop rule', { ok: false, goal: 'waterfall', text: 'fail stop=hp-floor hp=10/10 floor=10 ticks=18 food=0' }, 'Waterfall · Its stop rule "hp floor" ended it · 18 ticks'],
    ['a reason in a cut JSON body', { ok: false, text: 'fail {"ok":false,"kind":"blue","failure":"Error: combat OWN stock missing 385:6","banked":true,"initial":{"199":29,"20' }, 'Combat OWN stock missing 385:6'],
    ['a goal that was not met', { ok: false, text: 'fail {"ok":false,"foodUsed":[],"phase":"unplaced","targetMet":false}' }, 'It ended before its goal was met'],
    ['no reason', { ok: false, text: 'fail {"ok":false,"failure":"-"}' }, 'It gave no reason'],
    ['the job of a visitor', { ok: false, text: 'Training Mining' }, 'Training Mining'],
];
test('a result reads as one line: the stage, the gains, the quest points, the ticks, or why it stopped', () => {
    const { outcomeLine } = panels();
    for (const [name, r, line] of REAL) expect(`${name}: ${outcomeLine(r)}`).toBe(`${name}: ${line}`);
    for (const bad of [{}, { text: null }, { text: '' }, { text: 'ok' }, { ok: false, text: 'fail' }]) expect(typeof outcomeLine(bad)).toBe('string');
});

test('a number that the cut at 240 characters touches is left out, and a long reason ends at a word', () => {
    const { outcomeLine } = panels(), full = `ok ${'a'.repeat(210)} xp=attack=75000,strength=1234567890`;
    expect(outcomeLine({ text: full.slice(0, 240) })).toEndWith(' · +75,000 Attack');
    expect(outcomeLine({ text: `fail ${'word '.repeat(60)}`.slice(0, 240) })).toMatch(/^Word( word)+…$/);
});

const run = (over: object = {}) => ({ name: 'Racer', at: NOW, ok: true, text: 'ok qp=1  xp=attack=75000,magic=1200,prayer=3,ranged=2,mining=1 at=2965,3379,0 ticks=741 hpMin=54 died=false', stage: 'Regicide', goal: RACE, ...over });
test('Activity leads with what failed, shows each run in words, and keeps its line and its place one click away', () => {
    const html = panels({ results: [run(), run({ name: '<b>', at: NOW - 9e6, ok: false, text: 'fail step "x"', stage: undefined }), run({ at: NOW - 1e7, ok: false, text: 'fail stop file' })] }).activity();
    expect(html).toContain('<div class="op-heading op-lead">1 run failed</div><p class="op-sub">Of the last 3 runs. The newest failure is 3 h old. Open a run to see its raw line.</p>');
    const [first = '', second = ''] = html.split('<details class="op-result" ').slice(1), [summary = '', body = ''] = first.split('</summary>');
    expect(first).toStartWith(`data-detail-key="run-Racer-${NOW}"`);
    expect(text(summary.slice(summary.indexOf('<summary>')))).toBe('Racer Done Regicide +75,000 Attack +1,200 Magic +3 Prayer +2 Ranged and 1 more skill 1 quest point · 741 ticks · 1m ago');
    expect(text(body)).toStartWith('+75,000 Attack, +1,200 Magic, +3 Prayer, +2 Ranged, +1 Mining. Ended at 2965, 3379. Lowest health 54. ok qp=1 xp=attack=75000');
    expect(text(second)).toStartWith('data-detail-key="run-&#60;b&#62;');
    expect(second).toContain('<p class="op-late">The step &#34;&#34;x&#34;&#34; failed</p>');
    expect(html).not.toContain('<b>');
    const failed = panels({ results: [run(), run({ at: NOW - 9e6, ok: false, text: 'fail step x' }), run({ at: NOW - 1e7, ok: false, text: 'fail stop file' })] }, { activityFilter: 'failed' }).activity();
    expect(failed.match(/class="op-result"/g)).toHaveLength(1);
    expect(text(failed)).toContain('Live Failed 1 Practice Loot Supplies Shots Racer Stopped Regicide The step &#34;x&#34; failed');
    expect(panels({ results: [run()] }, { activityFilter: 'failed' }).activity()).toContain('No run failed.');
});

test('Activity folds equal ends, says when all went well, and gives a visitor no raw line', () => {
    const two = [run(), run({ at: NOW - 5000 })];
    const html = panels({ results: two }).activity();
    expect(html).toContain('All 2 runs went well');
    expect(html.match(/class="op-result"/g)).toHaveLength(1);
    expect(html).toContain('2 times in a row');
    expect(panels().activity()).toContain('The next run shows here when it ends.');
    expect(panels({}, { activityFilter: 'practice' }).activity()).toContain('No practice run is kept.');
    const seen = panels({ results: [run({ text: 'Regicide', stage: undefined, goal: undefined })] }, { owner: false }).activity();
    expect(text(seen)).toBe('Racer Done Regicide 1m ago Open Racer');
    expect(seen).not.toContain('op-raw');
});

test('Host resources says how much is free, what runs and what is wrong, and leaves out what it does not know', () => {
    const leases = [...Array.from({ length: 7 }, (_, i) => ({ side: `cloud-${i}`, at: NOW - 40 * DAY, ageMs: 40 * DAY, stale: true, retired: true })), { side: 'local', at: NOW, ageMs: 1000, stale: false }];
    const html = panels({
        sys: { freeGB: 2.3, totalGB: 32, cpu: 99.6, procs: [{ pid: 7, script: 'live-runner.ts', mb: 1380, accounts: ['Racer'] }, { pid: 8, script: 'fleet-worker.ts', mb: 300 }, { pid: 9, script: 'fleet-worker.ts', mb: 212 }] },
        capacity: { fresh: true, active: 2, cap: 29, queued: 3, freeGB: 2.3, floorGB: 4, pendingReserveGB: 0, headroomGB: -1.7 },
        needs: { title: '2 things need you:', list: [{ id: 'memory', text: 'The live run stops at its next stage. Free some memory.', panel: 'machine' }, { id: 'prs', text: 'A pull request waits.', panel: 'prs' }] },
        diagnostics: { leases, failLoops: [{ name: 'Miner', runs: 9, medianSec: 4, goal: 'mine', error: 'no pickaxe' }] },
        swarm: { at: NOW - 5000 },
    }).machine(), words = text(html);
    expect(html).toContain('<div class="op-heading op-lead">2.3 GB is free</div>');
    expect(words).toContain('The live run stops at its next stage.');
    expect(words).not.toContain('A pull request waits.');
    expect(words).toContain('Memory in use 29.7 GB of 32.0 GB CPU in use 100% Bots 2 of 29 slots in use A new bot waits for 1.7 GB Always kept free 4.0 GB Waiting to start 3 accounts What runs 3 programs · 1.8 GB Live runner · Racer 1.3 GB Fleet worker ×2 512 MB');
    expect(html).toContain('title="fleet-worker.ts · process 8, 9"');
    expect(words).toContain('Jobs that fail at once 1 in 2 h');
    expect(html).toContain('<b>Controllers of the sides</b><span>1 in use · 7 retired</span>');
    expect(html).not.toContain('data-value="machine"');
    expect(words).not.toContain('Fleet controller');
});

test('Host resources without numbers shows no zero and no question mark', () => {
    for (const S of [{}, { sys: {}, capacity: null }, { sys: { freeGB: null, procs: [] }, capacity: { active: null, cap: null, fresh: false, headroomGB: null } }]) {
        expect(text(panels(S).machine())).toBe('What does this PC do? 0s ago No numbers yet');
    }
    expect(text(panels({ sys: { freeGB: 8, totalGB: 32, procs: [] }, capacity: { fresh: false, active: 1, cap: 29 }, swarm: { at: NOW - 600_000 } }).machine())).toContain('1 of 29 slots in use · old data Fleet controller last seen 10 min ago');
});

const job = (over: object = {}) => ({ id: 'chain:Racer:recover', goal: 'fleet', kind: 'recover', status: 'pending', why: '', steps: [], account: 'Racer', detail: 'recover logout: unsettled_session (1000000/h)', ...over });
test('Agents & jobs leads with what runs or waits, names faults, and offers only the lists that hold a job', () => {
    const view = (tasks: any[], taskFilter = 'all') => {
        const counts = { running: 0, pending: 0, failed: 0, succeeded: 0 } as Record<string, number>;
        for (const t of tasks) counts[t.status]!++;
        return panels({ coordination: { available: true, fresh: true, at: NOW, tasks, counts, chains: [] } }, { taskFilter }).jobs();
    };
    const waits = view([job()]);
    expect(waits).toContain('<div class="op-heading op-lead">1 job waits</div><p class="op-sub">No job has a fault.</p>');
    expect(text(waits)).toContain('Wait 1 All 1 Give it a job Racer Waits Recover logout: unsettled session');
    expect(waits).not.toMatch(/data-value="(running|failed|succeeded)"/);
    const busy = view([job({ status: 'running' }), job({ id: 'b' }), job({ id: 'c', status: 'failed', account: '', capability: 'bank_deposit' })]);
    expect(busy).toContain('<div class="op-heading op-lead">1 job runs</div><p class="op-sub">1 more waits. 1 job has a fault.</p>');
    expect(text(busy)).toContain('Bank deposit Fault');
    expect(view([])).toContain('<div class="op-heading op-lead">No job now</div>');
});

test('the time of a result tells its stage of the race run', () => {
    const at = (h: string) => Date.parse(`2027-01-01T${h}:00.000Z`), iso = (h: string) => `2027-01-01T${h}:00.000Z`;
    const stages = { 'plan-54-regicide': { startedAt: iso('01:00'), finishedAt: iso('02:00') }, 'plan-55-qp-troll-chain': { startedAt: iso('02:10') }, 'plan-56-next': null };
    const spans = stageSpans(stages);
    expect(stageAt(spans, at('01:30'))).toBe('regicide');
    // The last status of the worker comes some seconds after the end of its stage.
    expect(stageAt(spans, at('02:00') + 10_000)).toBe('regicide');
    expect(stageAt(stageSpans({ ...stages, 'plan-55-qp-troll-chain': { startedAt: new Date(at('02:00') + 5000).toISOString() } }), at('02:00') + 10_000)).toBe('qp-troll-chain');
    expect(stageAt(spans, at('02:05'))).toBeUndefined();
    expect(stageAt(spans, at('09:00'))).toBe('qp-troll-chain');
    expect(stageAt(spans, at('00:30'))).toBeUndefined();
    expect(stageSpans(undefined)).toEqual([]);
});
