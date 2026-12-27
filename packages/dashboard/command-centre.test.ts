import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./operations.js', import.meta.url), 'utf8');
const cut = (from: string, to: string) => { const a = source.indexOf(from), b = source.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`missing ${from}`); return source.slice(a, b); };
const code = cut(' const badge=', ' const tasks=') + cut(' const title=', ' const jobButton=') + cut(' function issues(){', ' function jobs(){') + cut(' const pluginNames=', '\n') + cut(' function needsBadge(){', ' const oldRender=');
const E = (text: unknown) => String(text).replace(/[<>"&]/g, c => `&#${c.charCodeAt(0)};`);
const now = 1_800_000_000_000, DAY = 864e5;

/** The panel of a fixed state. `at` is the clock of the browser. */
function centre(state: any = {}, { meta = null, at = now, connected = true, icon = null, runs = [] }: { meta?: any; at?: number; connected?: boolean; icon?: any; runs?: string[] } = {}) {
    const S = { now, bots: [], ...state };
    const env = {
        S, meta, connected, E, metaError: '', message: '', window: runs.length ? { atlasRace: { find: (_: unknown, name: string) => runs.includes(name) } } : {}, Date: { now: () => at }, isOwner: () => true, observedAt: () => S.now, rail: { querySelector: () => icon },
        bots: () => S.bots, tasks: () => S.coordination?.tasks ?? [], safeName: String, nf: (n: number) => n.toLocaleString('en-US'), age: () => '1m', ago: (ms: number) => ms > 60_000 ? `${Math.round(ms / 60_000)}m` : '0s', procGroups: () => [], resultSummary: E,
    };
    return new Function(...Object.keys(env), `${code};return{html:operations(),rows:recoveryRows(),badge:needsBadge};`)(...Object.values(env)) as { html: string; rows: any[]; badge: () => void };
}
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const needs = (...list: [string, string?][]) => ({ title: list.length ? `${list.length} things need you:` : 'Nothing needs you.', list: list.map(([t, panel], i) => ({ id: `n${i}`, text: t, panel })), unread: [] });
const lead = (html: string) => /<div class="op-heading op-lead">([^<]*)</.exec(html)![1];
const tiles = (html: string) => [...html.matchAll(/<button class="op-kpi( op-kpi-bad)?" data-op="([^"]*)" data-value="([^"]*)"><b>([^<]*)<\/b><span>([^<]*)<\/span>(?:<small>([^<]*)<\/small>)?/g)].map(m => ({ bad: !!m[1], opens: `${m[2]}:${m[3]}`, says: `${m[4]} ${m[5]}`, small: m[6] ?? '' }));
const parts = (html: string) => [...html.matchAll(/<details class="op-more" data-detail-key="([^"]*)"( open)?><summary><b>([^<]*)<\/b><span>([^<]*)</g)].map(m => [m[1], m[3], m[4]]);

test('the first line says how many things need the owner, and each need says what is wrong, what to do and where', () => {
    const { html } = centre({ needs: needs(['The CPU is at 97%. Start no heavy job.', 'machine'], ['Racer is on hold by stop file .practice/stop-Racer: "wait". If the reason is gone, lift the hold.', 'race']) });
    expect(lead(html)).toBe('2 things need you:');
    expect(html).toContain('<strong>The CPU is at 97%.</strong><p>Start no heavy job.</p>');
    expect(html).toContain('data-op="open" data-value="machine">Open Host resources</button>');
    expect(html).toContain('<strong>Racer is on hold by stop file .practice/stop-Racer: &#34;wait&#34;.</strong><p>If the reason is gone, lift the hold.</p>');
    expect(html).toContain('data-op="copy" data-value="The CPU is at 97%. Start no heavy job."');
    expect(lead(centre({ needs: needs() }).html)).toBe('Nothing needs you.');
});

test('old data never says that nothing needs the owner', () => {
    const old = centre({ needs: needs() }, { at: now + 5 * 60_000 }).html;
    expect(lead(old)).toBe('This list is old.');
    expect(old).toContain('No new data for 5 min. The list is from before that.');
    expect(old).toContain('<span>5m ago</span>');
    expect(lead(centre({ needs: needs() }, { connected: false }).html)).toBe('This list is old.');
    expect(centre({ needs: needs(['A. B.']), stateError: 'x' }).html).toContain('The server cannot read its files.');
    expect(text(centre({}).html)).toContain('The list comes with the next data of the server.');
});

test('a run between two stages does not play and needs no attention, another account with an old status does', () => {
    const at = (operation: string, runs: string[], connected = true) => text(centre({ world: { connected }, bots: [{ name: 'Racer', operation, inWorld: false }] }, { runs }).html);
    expect(at('observed', ['Racer'])).toContain('No account plays, no account needs attention');
    expect(at('active-stale', ['Racer'])).toContain('No account plays, no account needs attention');
    expect(at('active-stale', [])).toContain('1 account needs attention Racer');
    expect(at('failed', ['Racer'])).toContain('1 account needs attention Racer');
    // Without the world feed, a fresh status of the worker counts.
    expect(at('observed', [], false)).toContain('1 account plays Racer');
});

test('a subject that the server has not read stands under the list', () => {
    const { html } = centre({ needs: { ...needs(), unread: ['the race', 'the pull requests'] } });
    expect(html).toContain('Not checked: the race, the pull requests.');
});

test('a tile holds a fact of now, a zero goes into one small line, and an unknown number stays out', () => {
    const { html } = centre({
        world: { connected: true }, bots: [{ name: 'Racer', operation: 'observed', inWorld: true }], coordination: { available: true, fresh: true, counts: { running: 0, pending: 1, failed: 0 }, goals: 6, activeChains: 1 }, wilderness: [],
        capacity: { fresh: true, active: 14, cap: 25, queued: 1, freeGB: 6.8, floorGB: 4, headroomGB: 2.8 }, scoreboard: { available: false }, diagnostics: { failLoops: [], leases: [] },
    });
    expect(tiles(html)).toEqual([
        { bad: false, opens: 'fleet-open:inworld', says: '1 account plays', small: 'Racer' },
        { bad: false, opens: 'open:machine', says: '14 / 25 bot slots in use', small: '11 free · 1 account waits' },
        { bad: false, opens: 'open:machine', says: '6.8 GB of memory is free', small: 'new bots can use 2.8 GB' },
        { bad: false, opens: 'jobs-open:pending', says: '1 job waits', small: '' },
    ]);
    expect(html).toContain('No account needs attention, no job to recover, no job fails at once, no job with a fault, nobody in the Wilderness, no side is late.');
    expect(html).toContain('1 plan is in work for 6 open goals.');
    expect(centre({}).html).not.toMatch(/undefined|null|NaN|unknown/i);
});

test('a tile is red for a fault, and names it', () => {
    const { html } = centre({
        bots: [{ name: 'Sick', operation: 'failed', result: 'fail Error: no axe' }], wilderness: [{ fleet: true }, { fleet: false }],
        coordination: { available: true, fresh: false, counts: { running: 2, pending: 3, failed: 1 } }, capacity: { fresh: true, active: 2, cap: 2, freeGB: 2.3, floorGB: 4, headroomGB: -1.7 },
        scoreboard: { remaining: ['Main rank', 'Quests'], quests: { live: 45, total: 68 }, goals: { version: 1 } },
        diagnostics: { failLoops: [{ name: 'IronHaggis', goal: 'thieving', error: 'stall timeout', runs: 5, medianSec: 11 }], leases: [] },
    }, { meta: { controllers: [{ label: 'Fleet agent', state: 'down', seenAt: 1 }, { label: 'Swarm', state: 'stopped', seenAt: 1 }] } });
    expect(tiles(html).filter(t => t.bad).map(t => [t.says, t.small])).toEqual([
        ['2 / 2 bot slots in use', '0 free'], ['2.3 GB of memory is free', 'a new bot waits for 1.7 GB'], ['1 account needs attention', 'Sick'], ['1 job fails at once', 'IronHaggis 5×'],
        ['2 jobs run', '3 more wait · old data'], ['1 job with a fault', ''], ['2 in the Wilderness', '1 rival · 1 ours'], ['1 controller is down', 'Fleet agent, seen 1m ago'],
    ]);
    expect(tiles(html).find(t => t.opens === 'open:goals')).toMatchObject({ bad: false, says: '2 goals are open', small: '45 of 68 quests done' });
});

test('rivals in the Wilderness are a fact, and a danger only while an account of ours is there', () => {
    const wild = (...fleet: boolean[]) => tiles(centre({ wilderness: fleet.map(f => ({ fleet: f })) }).html).find(t => t.opens === 'open:world');
    expect(wild(false, false)).toMatchObject({ bad: false, small: '2 rivals · 0 ours' });
    expect(wild(true, false)).toMatchObject({ bad: true });
});

test('one button stops all bots, and the same place starts them again', () => {
    expect(centre({}, { meta: {} }).html).toContain('data-op="swarm-pause" data-value="">Stop all bots</button>');
    const stopped = centre({}, { meta: { paused: true, fleetPaused: true } }).html;
    expect(stopped).toContain('data-op="swarm-resume" data-value="">Let the bots start again</button>');
    expect(stopped).toContain('The swarm stop file is set.');
    expect(stopped).not.toContain('swarm-pause');
    // The need of the stop file says more than that line.
    expect(centre({ needs: { ...needs(), list: [{ id: 'stop:stop-swarm', text: 'A. B.', panel: 'fleet' }] } }, { meta: { fleetPaused: true } }).html).not.toContain('The swarm stop file is set.');
});

test('the controllers have no tile before the control data comes', () => {
    for (const meta of [null, { paused: false }]) expect(centre({}, { meta }).html).not.toMatch(/controllers? (is|are) down/);
    expect(centre({}, { meta: { controllers: [{ label: 'Swarm', state: 'never' }] } }).html).toMatch(/no controller is down\./i);
});

test('a retired side is counted in one line, and only a late side has a tile', () => {
    const side = (name: string, days: number) => ({ side: name, at: now - days * DAY, late: true }), lease = (name: string, days: number, retired: boolean) => ({ side: name, host: 'c1', pid: 20, ageMs: days * DAY, stale: true, retired });
    const { html } = centre({ fleetSides: { sides: [side('cloud', 21), side('claude-cloud', 9), side('laptop', 1), { side: 'local', at: now, late: false }] }, diagnostics: { failLoops: [], leases: [lease('cloud', 21, true), lease('claude-cloud-2', 12, true), lease('laptop', 1, false), { side: 'local', host: 'pc', pid: 10, ageMs: 4_000, stale: false }] } });
    expect(tiles(html)).toEqual([{ bad: true, opens: 'evidence:leases', says: '1 side is late', small: 'laptop: controller silent for 24 h' }]);
    expect(html).toContain('3 cloud sides are retired.');
    expect(parts(html)).toEqual([['ops-leases', 'Controllers of the sides', '1 in use · 1 silent · 2 retired']]);
    expect(text(html)).toContain('cloud silent for 21 days · c1 · process 20 Retired');
});

test('a run in play says its state, and a stop file that waits for the end of the stage', () => {
    const run = (account: string, state: string, note: string | null) => ({ account, state, note, done: 15, splits: Array(22) });
    const { html } = centre({ splits: { runs: [run('Racer', 'playing', 'stop file .practice/stop-Racer.held: "claude: wait for the repair"'), run('Second', 'held', 'stop file .practice/stop-Second: "owner: rest"'), run('Third', 'offline', null), run('Old', 'done', null)] } });
    expect([...html.matchAll(/<button class="op-run"[^>]*>(.*?)<\/button>/g)].map(m => text(m[1]!))).toEqual([
        'Racer plays · 15 of 22 boards Stops after this stage: claude: wait for the repair', 'Second is on hold · 15 of 22 boards owner: rest', 'Third is offline · 15 of 22 boards',
    ]);
});

test('the raw evidence is closed, and each part says what it holds', () => {
    const { html, rows } = centre({
        bots: [
            { name: 'Stuck', job: { state: 'ended: blocked after 3 runs' } }, { name: 'Gone', job: { state: 'ended: exit orphaned: attempt 1794962132674-0000026264-0000000001 owner 26264 gone' } },
            { name: 'Quit', planJob: { state: 'gave-up after 1 run' } }, { name: 'Held', job: { state: 'waiting: memory' } }, { name: 'Off', job: { state: 'blocked after 9 runs', enabled: false } },
            { name: 'Reserved', reserved: true, job: { state: 'exit orphaned' } }, { name: 'Fine', job: { state: 'running' } }, { name: 'Sick', operation: 'failed', result: 'fail Error: no axe' },
        ],
        diagnostics: { failLoops: [{ name: 'IronHaggis', goal: 'thieving', error: 'stall timeout', runs: 5, medianSec: 11 }], leases: [] },
    });
    expect(rows.map(r => [r.name, r.kind, r.runs])).toEqual([['Gone', 'orphaned', null], ['Stuck', 'blocked', 3], ['Quit', 'gave-up', 1], ['Held', 'waiting', null]]);
    expect(parts(html)).toEqual([['ops-incidents', 'Stopped accounts', '1 account · 1 cause'], ['ops-recovery', 'Job recovery', '1 worker gone · 1 blocked · 1 gave up · 1 waiting'], ['ops-loops', 'Jobs that fail at once', '1 in 2 h']]);
    expect(html).not.toMatch(/<details[^>]* open/);
    const words = text(html);
    for (const line of ['Gone The worker process 26264 is gone. worker gone', 'Stuck Ended blocked after 3 runs. blocked', 'Quit Ended as gave-up after 1 run. gave up', 'IronHaggis thieving · stall timeout 5× · 11 s']) expect(words).toContain(line);
    expect(html).not.toMatch(/Reserved|data-value="Off"/);
});

test('the parts of Fleet Brain keep their controls and say their reasons in words', () => {
    const { html } = centre({ coordination: {
        available: true, fresh: true, tasks: [{ id: 'def-1', goal: 'defect', status: 'failed', capability: 'mine_iron', account: 'Worker', why: 'stuck' }],
        lifecycles: { dead: ['DeadBot'] }, systemHolds: [{ account: 'Worker', kind: 'cooldown', reason: 'trade wait' }], heldAccounts: [{ account: 'Helper2', reason: 'awaiting supply' }],
        idleReasons: { A: 'paused_owner', B: 'paused_owner', C: 'no_route_left' }, noRoutes: { count: 1 }, pendingTransfers: { count: 1 }, infraFaults: 3,
        chains: [{ account: 'Unload', goal: 'fleet', steps: ['one', 'two'], running: true }],
        campaigns: [{ id: 'c1', board: 'Cooking', account: 'CookSpec', state: 'staging', protectedClock: true, rehearsalVerified: true, marginMet: true, marginTicks: 1_080, stagingHolder: 'Stage1', suppliesCount: 1 }],
    } });
    expect(parts(html)).toEqual([
        ['ops-chains', 'Plans of Fleet Brain', '1 plan'], ['ops-idle', 'Idle and held accounts', '1 fault · 1 dead · 2 held · 3 idle · 1 with no route · 1 open transfer · 3 faults of GitHub, the proxy or the game server'], ['ops-campaigns', 'Specialist runs', '1 of 1 ready'],
    ]);
    expect(html).toContain('data-op="clear-dead" data-value="DeadBot"');
    expect(html).toContain('data-op="clear-defect" data-value="mine_iron"');
    const words = text(html);
    for (const line of ['2 on hold by the owner A, B', '1 no route left C', 'Unload fleet · one → two Running', 'Cooking · CookSpec practice passed · margin reached (1,080 ticks) · fresh clock · staged by Stage1 · 1 supply staging']) expect(words).toContain(line);
});

test('100 accounts, a long name and a text with tags stay in their place', () => {
    const bots = Array.from({ length: 100 }, (_, i) => ({ name: i ? `Account${i}` : '<b>W</b>'.repeat(9), operation: 'failed', result: `fail Error: cause ${'x'.repeat(i)}` }));
    const { html } = centre({ bots, needs: needs(['<img src=x> is held. Do <b>this</b>.']) });
    expect(html).not.toMatch(/<img|<b>W|<b>this/);
    expect(tiles(html)[0]!.small).toMatch(/ \+97$/);
    expect(html).toContain('94 more causes in the fleet');
});

test('the icon of the Command centre carries the number of needs', () => {
    const icon: any = { dataset: {}, setAttribute: (_: string, label: string) => { icon.label = label; } };
    centre({ needs: needs(['A. B.'], ['C. D.']) }, { icon }).badge();
    expect(icon).toMatchObject({ dataset: { needs: 2 }, label: 'Command centre. 2 things need you.' });
    centre({ needs: needs() }, { icon }).badge();
    expect(icon).toMatchObject({ dataset: {}, label: 'Command centre' });
    expect(icon.dataset).not.toHaveProperty('needs');
});

test('the title bar carries the number of needs and the free memory, red when the run would stop', () => {
    const shell = readFileSync(new URL('./client-shell.js', import.meta.url), 'utf8'), a = shell.indexOf('  function titleDiag(){'), bar = shell.slice(a, shell.indexOf('  new MutationObserver(followTitle)', a));
    const chips = (S: any) => {
        const el: any = { hidden: true, innerHTML: '' };
        new Function('S', '$', 'E', 'window', 'safeName', 'ago', `${bar};titleDiag();`)(S, () => el, E, { atlasOperator: () => true }, String, String);
        return el.innerHTML as string;
    };
    const loops = [{ name: 'IronHaggis', runs: 5, error: 'stall' }], low = chips({ needs: { ...needs(['A. B.'], ['C. D.']), stopGB: 4.5 }, capacity: { fresh: true, freeGB: 2.3, floorGB: 4, headroomGB: -1.7 }, diagnostics: { failLoops: loops } });
    expect(low).toContain('data-open-plugin="operations" title="A. B.\nC. D."><b>2</b> need you');
    expect(low).toContain('class="title-chip bad" data-open-plugin="machine" title="The run stops at its next stage when less than 4.5 GB is free. A new bot waits for 1.7 GB.">Free memory <b>2.3 GB</b>');
    expect(low).not.toContain('loop');
    expect(chips({ needs: needs(['A. B.']) })).toContain('<b>1</b> needs you');
    expect(chips({ needs: { ...needs(), stopGB: 4.5 }, capacity: { fresh: false, freeGB: 9, floorGB: 4 } })).toBe('<button class="title-chip" data-open-plugin="machine" title="The run stops at its next stage when less than 4.5 GB is free.">Free memory <b>9.0 GB</b></button>');
});

test('the page opens on the race also when the first state comes before the end of the script', () => {
    const boot = source.split('\n').find(line => line.startsWith(" setWidth(saved('width',340))"))!;
    const first = (race: unknown) => { const opened: string[] = [];
    new Function('S', 'opened', 'race', `let raceFirst=0;const past=['fleet'],future=[],api={openPlugin:id=>opened.push(id),restoreLinkedPlugin:()=>false,selectedPlugin:()=>opened.at(-1)},isOwner=()=>true,trackLinked=false;
      const window={atlasRace:{race:()=>race},atlasOperator:()=>true},nothing=()=>{},setWidth=nothing,saved=nothing,applyPins=nothing,statusBar=nothing,needsBadge=nothing,refreshContext=nothing,loadMeta=nothing,setInterval=nothing;
      ${cut(' function openRaceFirst(){', '\n')}${boot.slice(0, boot.indexOf('refreshContext();'))}`)({ now }, opened, race);
    return opened; };
    expect(first({ runs: [{}], finished: [] })).toEqual(['fleet', 'race']);
    // With no run in play the panel shows our best finished run. With no run at all it has nothing to show.
    expect(first({ runs: [], finished: [{}] })).toEqual(['fleet', 'race']);
    expect(first({ runs: [], finished: [] })).toEqual(['fleet']);
});
