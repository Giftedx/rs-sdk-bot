import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ensureFleetWorktree as ensureWorktree, gitDirOf, pullFleetData, reattach, restoreAutostashes, worktreeProblem } from '../packages/fleet/src/fleet-worktree';

const syncChildCase = process.env.FLEET_SYNC_CASE;

const syncGit = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
    '-c', 'init.templateDir=', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000, windowsHide: true }).trim();

const disableBareAutoGc = (bare: string) =>
    appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
const disableRepoAutoGc = (...repos: string[]) => {
    for (const repo of repos) appendFileSync(join(repo, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
};

const SYNC_TEMPLATE_ENV = 'FLEET_SYNC_TEMPLATE';
type SyncTemplate = { root: string; bare: string; repo: string };
let ownedSyncTemplate: SyncTemplate | undefined;

function syncTemplate(): SyncTemplate {
    const fromEnv = process.env[SYNC_TEMPLATE_ENV];
    if (fromEnv) return JSON.parse(fromEnv) as SyncTemplate;
    if (!ownedSyncTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-sync-tpl-'));
        const bare = join(root, 'remote.git');
        const repo = join(root, 'here');
        syncGit(root, 'init', '--bare', '-q', '-b', 'fleet-data', bare);
        disableBareAutoGc(bare);
        syncGit(root, 'init', '-q', '-b', 'fleet-data', repo);
        disableRepoAutoGc(repo);
        ownedSyncTemplate = { root, bare, repo };
    }
    return ownedSyncTemplate;
}

function cleanupSyncTemplate() {
    if (!ownedSyncTemplate) return;
    const { root } = ownedSyncTemplate;
    ownedSyncTemplate = undefined;
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

const seedBare = (dest: string) => cpSync(syncTemplate().bare, dest, { recursive: true });
const seedRepo = (dest: string, remote?: string, branch?: string) => {
    cpSync(syncTemplate().repo, dest, { recursive: true });
    if (branch && branch !== 'fleet-data') writeFileSync(join(dest, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
    if (remote) {
        appendFileSync(
            join(dest, '.git', 'config'),
            `\n[remote "origin"]\n\turl = ${remote.replace(/\\/g, '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
        );
    }
};

if (!syncChildCase) {
const [
    { activeAccounts, brainPlannedJobs, carriedPrior, keepPublished, planView, sideCapacity, sideCard, snapshot },
    { SWARM_STOP },
    { CLAIM_MAX_AGE_MS },
    { runBrainCycle },
    { validateFleetState },
    { observedStock },
    { canonicalRows },
    { remoteBots },
    { publicView },
] = await Promise.all([
    import('../packages/fleet/src/fleet-sync'),
    import('../packages/fleet/src/swarm'),
    import('../packages/fleet/src/trade-plan'),
    import('../packages/fleet/src/brain-runtime'),
    import('../packages/brain/src/contracts'),
    import('../packages/planner/src/supply-bill'),
    import('../packages/core/src/fleet-snapshots'),
    import('../packages/dashboard/fleet-view'),
    import('../packages/dashboard/publish-relay'),
]);
test('a Brain-planned active chain appears in the view without duplicating owner jobs in swarm.json', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-sync-brain-'));
    try {
        const now = 1_700_000_000_000;
        const owners = new Map([['oreelse', { side: 'local', server: 'rs-sdk-demo.fly.dev' }], ['shaftmaker', { side: 'local', server: 'rs-sdk-demo.fly.dev' }]]) as any;
        const owner = [{ account: 'OreElse', script: 'scripts/goldfarm.ts', enabled: true }];
        mkdirSync(join(base, 'fleet'), { recursive: true });
        writeFileSync(join(base, 'fleet', 'owners.json'), JSON.stringify({ accounts: { OreElse: { side: 'local', server: 'rs-sdk-demo.fly.dev' }, Shaftmaker: { side: 'local', server: 'rs-sdk-demo.fly.dev' } } }));
        writeFileSync(join(base, 'swarm.json'), JSON.stringify({ maxBots: 4, minFreeGB: 4, jobs: owner }));
        const cycle = runBrainCycle({ root: base, fleetDir: join(base, 'fleet'), now: now - 1000, side: 'local', maxBots: 4, marketQuotes: {} });
        const state = {
            ...cycle.fleetState,
            activeChains: {
                OreElse: {
                    account: 'OreElse',
                    compiledAt: now - 1000,
                    scorePerHour: 10_000,
                    totalEstimatedTicks: 100,
                    steps: [{ stepKind: 'work' as const, activityId: 'skiller:fishing:cage', demandId: 'd-ore', workerId: 'skiller', batchUnits: 1, estimatedTicks: 100, expectedValuePerHour: 10_000, config: { skill: 'fishing', method: 'cage' } }],
                },
                Shaftmaker: {
                    account: 'Shaftmaker',
                    compiledAt: now - 1000,
                    scorePerHour: 10_000,
                    totalEstimatedTicks: 100,
                    steps: [{ stepKind: 'work' as const, activityId: 'skiller:fishing:cage', demandId: 'd-fish', workerId: 'skiller', batchUnits: 1, estimatedTicks: 100, expectedValuePerHour: 10_000, config: { skill: 'fishing', method: 'cage' } }],
                },
            },
        };
        expect(validateFleetState(state)).toEqual([]);
        mkdirSync(join(base, '.practice', 'live'), { recursive: true });
        writeFileSync(join(base, '.practice', 'live', 'fleet-state.json'), JSON.stringify(state));
        const combined = [...owner, ...brainPlannedJobs(base, owner, now)];
        const enabled = planView(combined, 'local', owners, now).jobs.filter(j => j.enabled);
        expect(enabled.map(j => j.account)).toEqual(['OreElse', 'Shaftmaker']);
        expect(enabled[0]!.script).toBe('scripts/goldfarm.ts');
        expect(enabled[1]!.script).toBe('scripts/aio-skiller.ts');
        expect(enabled[1]!.goal).toBe('d-fish');

        // Plans whose first step yields to fleet-agent or standalone session recovery must not mark accounts swarmBusy.
        const yieldedState = {
            ...state,
            activeChains: {
                TradeGuy: {
                    account: 'TradeGuy',
                    scorePerHour: 5000,
                    steps: [{
                        stepKind: 'acquire' as const,
                        source: 'hub_banker' as const,
                        itemId: 385,
                        quantity: 50,
                        estimatedTicks: 40,
                        estimatedCoinCost: 0,
                        coinFloatPreserved: 1000,
                        transferOrderId: 'xfer-1',
                    }],
                },
                RecoverGuy: {
                    account: 'RecoverGuy',
                    scorePerHour: 1e6,
                    steps: [{
                        stepKind: 'recover' as const,
                        recoveryKind: 'logout' as const,
                        estimatedTicks: 20,
                        reason: 'held',
                    }],
                },
            },
        };
        writeFileSync(join(base, '.practice', 'live', 'fleet-state.json'), JSON.stringify(yieldedState));
        expect(brainPlannedJobs(base, owner, now)).toEqual([]);
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('the plan view holds only this side\'s jobs, never the main account or job notes', () => {
    const owners = new Map([['oreelse', { side: 'local', server: 'rs-sdk-demo.fly.dev' }], ['haggis', { side: 'local', server: 'rs-sdk-demo.fly.dev' }],
        ['quickhandjob', { side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev' }], ['shaftsinker', { side: 'local', server: 'rs-sdk-demo.fly.dev' }]]) as any;
    const jobs = [
        { account: 'OreElse', script: 'scripts/goldfarm.ts', env: { KNIGHT_SPOT: '2671,3313' }, enabled: true, standing: true, note: 'old story' },
        { account: 'Haggis', role: 'main', script: '', enabled: false },
        { account: 'Quickhandjob', script: 'scripts/goldfarm.ts', enabled: true },
        { accounts: ['OreElse', 'Quickhandjob'], script: 'scripts/aio-logistics.ts', args: ['fleet-trade'], enabled: true },
        { accounts: ['OreElse', 'Shaftsinker'], script: 'scripts/quest-chain.ts', enabled: false },
    ];
    expect(planView(jobs, 'local', owners, 7)).toEqual({ side: 'local', at: 7, jobs: [
        { account: 'OreElse', script: 'scripts/goldfarm.ts', env: { KNIGHT_SPOT: '2671,3313' }, enabled: true, standing: true },
        { accounts: ['OreElse', 'Shaftsinker'], script: 'scripts/quest-chain.ts', enabled: false },
    ] });
});

test('published army goals retain the roster without foreign or main accounts',()=>{
    const owners=new Map([['worker',{side:'local'}],['other',{side:'cloud'}],['haggis',{side:'local'}]]) as any;
    const view=planView([], 'local', owners, 7, {army:['Worker',{account:'Other',build:'pure'},'Haggis'],builds:{Worker:'pure-pray',Other:'tank-range',Haggis:'maxed'}});
    expect(view.army).toEqual(['Worker']);
    expect(view.builds).toEqual({Worker:'pure-pray'});
});

test('the snapshot keeps a published row for an account with no local status or a staler one, never another side\'s row', () => {
    const owners = new Map([['quickhandjob', { side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev' }], ['trousersnake', { side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev' }], ['bigchopper', { side: 'local', server: 'rs-sdk-demo.fly.dev' }]]) as any;
    const row = (name: string, at: number, level: number) => ({ name, server: 'rs-sdk-demo.fly.dev', at, bank: [], inventory: [], equipment: [], skills: [{ name: 'Thieving', level }] });
    const prior = [row('TrouserSnake', 100, 99), row('Quickhandjob', 100, 99), row('Bigchopper', 100, 50)];
    // A fresh container: no status files. Both rows of this side stay; the local side's row is not this side's to publish.
    expect(snapshot([], 'claude-cloud', owners, 5, prior).accounts.map(a => [a.name, a.skills[0]!.level])).toEqual([['TrouserSnake', 99], ['Quickhandjob', 99]]);
    // A newer status replaces its row; an older one (a stale file copied in) does not.
    const status = (name: string, at: number, level: number) => ({ name, server: 'rs-sdk-demo.fly.dev', at, skills: [{ name: 'Thieving', level }], bank: [{ id: 995, name: 'Coins', count: 7 }] });
    const next = snapshot([status('Quickhandjob', 200, 99), status('TrouserSnake', 50, 1)], 'claude-cloud', owners, 5, prior).accounts;
    expect(next.map(a => [a.name, a.at, a.skills[0]!.level])).toEqual([['TrouserSnake', 100, 99], ['Quickhandjob', 200, 99]]);
    expect(next[1]!.bank).toEqual([{ id: 995, name: 'Coins', count: 7 }]);
});

test('a snapshot shares observed skill, gear and quest detail with original observation times and an explicit field list', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 'rs-sdk-demo.fly.dev' }]]) as any;
    const quests = [
        { id: 7333, name: "Cook's Assistant", state: 'complete', privateText: 'private-journal' },
        { id: 7335, name: 'Rune Mysteries', state: 'started' },
        { id: 7344, name: 'Sheep Shearer', state: 'unknown' },
    ];
    const [account] = snapshot([{
        name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: 1_000, bankAt: 100, questsAt: 800,
        bank: [{ id: 996, baseId: 995, name: 'Coins', count: 50, password: 'private-item' }],
        inventory: [], equipment: [{ id: 1387, name: 'Staff of fire', count: 1, slot: 3, secret: 'private-gear' }], equipmentObserved: true,
        skills: [{ name: 'Magic', level: 60, currentLevel: 65, xp: 300_001, credential: 'private-skill' }],
        combat: 80, pos: { x: 2618, z: 3333, level: 0, session: 'private-position' },
        guildFacts: { varps: { qp: 35, secret: 'private-varp' }, privateSession: 'private-guild' }, quests,
        password: 'private-password', env: { TOKEN: 'private-token' }, sessionAttemptId: 'private-session',
    }], 'cloud', owners, 2_000).accounts;
    expect(account).toEqual({
        name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: 1_000, bankAt: 100, questsAt: 800,
        bank: [{ id: 995, name: 'Coins', count: 50 }], inventory: [], inventoryIds: 'raw',
        equipment: [{ id: 1387, name: 'Staff of fire', count: 1, slot: 3 }], equipmentObserved: true,
        skills: [{ name: 'Magic', level: 60, currentLevel: 65, xp: 300_001 }],
        combat: 80, pos: { x: 2618, z: 3333, level: 0 }, guildFacts: { varps: { qp: 35 } },
        quests: ["Cook's Assistant"], questJournal: quests.map(({ privateText: _private, ...q }) => q),
    });
    expect(JSON.stringify(account)).not.toContain('private-');
});

test('unknown containers and journals stay unknown while observed empty containers stay empty', () => {
    const owners = new Map(['unknown', 'empty', 'invalid'].map(name => [name, { side: 'cloud', server: 's' }])) as any;
    const accounts = snapshot([
        { name: 'Unknown', server: 's', at: 100, bank: null, equipment: null, equipmentObserved: false, quests: null },
        { name: 'Empty', server: 's', at: 100, bank: [], bankAt: 50, inventory: [], equipment: [], equipmentObserved: true },
        { name: 'Invalid', server: 's', at: 100, bank: 'unavailable', bankAt: 50, inventory: [{ id: 995, count: 0 }], equipment: [{ id: -1, count: 1 }], equipmentObserved: true },
    ], 'cloud', owners, 200).accounts;
    expect(accounts.map(a => [a.bank, a.bankAt, a.inventory, a.equipment, a.equipmentObserved, a.questJournal, a.questsAt])).toEqual([
        [null, null, null, null, false, null, null],
        [[], 50, [], [], true, null, null],
        [null, null, null, null, false, null, null],
    ]);
    expect(accounts.every(a => !('quests' in a))).toBe(true);
});

test('snapshot inventory preserves noted rope and weapon identities while stock still counts their base items', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    // Pinned obj.pack:955=cert_rope, 1334=cert_rune_scimitar. Neither note can be used as its base item.
    const [account] = snapshot([{ name: 'Worker', server: 's', at: 1_000, inventory: [
        { id: 955, baseId: 954, name: 'Rope', count: 2, privateData: 'private-note' },
        { id: 1334, baseId: 1333, name: 'Rune scimitar', count: 1 },
        { id: 995, name: 'Coins', count: 50 },
    ] }], 'cloud', owners, 2_000).accounts;
    expect(account.inventoryIds).toBe('raw');
    expect(account.inventory).toEqual([{ id: 955, baseId: 954, name: 'Rope', count: 2 },
        { id: 1334, baseId: 1333, name: 'Rune scimitar', count: 1 }, { id: 995, baseId: 995, name: 'Coins', count: 50 }]);
    expect(account.inventory.some((i: any) => i.id === 954 || i.id === 1333)).toBe(false);
    expect([...observedStock(account)]).toEqual([[954, 2], [1333, 1], [995, 50]]);
});

test('snapshot inventory carries optional observed slots without changing note identity, count or item order', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const [account] = snapshot([{ name: 'Worker', server: 's', at: 1_000, inventory: [
        { slot: 27, id: 955, baseId: 954, name: 'Rope', count: 2, privateData: 'private-note' },
        { slot: 0, id: 1334, baseId: 1333, name: 'Rune scimitar', count: 1 },
        { slot: 5, id: 995, name: 'Coins', count: 50 },
    ] }], 'cloud', owners, 2_000).accounts;
    expect(account.inventory).toEqual([
        { slot: 27, id: 955, baseId: 954, name: 'Rope', count: 2 },
        { slot: 0, id: 1334, baseId: 1333, name: 'Rune scimitar', count: 1 },
        { slot: 5, id: 995, baseId: 995, name: 'Coins', count: 50 },
    ]);
    expect(account.inventoryIds).toBe('raw');expect([...observedStock(account)]).toEqual([[954, 2], [1333, 1], [995, 50]]);
    expect(JSON.stringify(account)).not.toContain('private-note');
});

test('invalid or missing optional inventory slots do not erase items or invent positions', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    for (const slot of [undefined, null, -1, 28, 1.5, NaN, Infinity, '0', false]) {
        const [account] = snapshot([{ name: 'Worker', server: 's', at: 1_000,
            inventory: [{ id: 955, baseId: 954, name: 'Rope', count: 2, slot }],
        }], 'cloud', owners, 2_000).accounts;
        expect(account.inventory).toEqual([{ id: 955, baseId: 954, name: 'Rope', count: 2 }]);
        expect(account.inventoryIds).toBe('raw');
    }
    const [duplicates] = snapshot([{ name: 'Worker', server: 's', at: 1_000,
        inventory: [{ slot: 5, id: 995, count: 10 }, { slot: 5, id: 453, count: 3 }],
    }], 'cloud', owners, 2_000).accounts;
    // The HUD decides whether all observed positions are distinct; transport never moves or discards an item.
    expect(duplicates.inventory.map((item: any) => [item.slot, item.id, item.count])).toEqual([[5, 995, 10], [5, 453, 3]]);
});

test('optional slots survive canonical fleet rows, remote dashboard observations and the public projection', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    for (const inventory of [
        [{ slot: 0, id: 955, baseId: 954, name: 'Rope', count: 2 }, { slot: 27, id: 995, baseId: 995, name: 'Coins', count: 50 }],
        [{ id: 955, baseId: 954, name: 'Rope', count: 2 }, { id: 995, baseId: 995, name: 'Coins', count: 50 }],
    ]) {
        const file = snapshot([{ name: 'Worker', server: 's', at: 1_000, inventory }], 'cloud', owners, 2_000);
        const canonical = canonicalRows([file], () => 'cloud').get('worker');
        const retained = snapshot([], 'cloud', owners, 3_000, [canonical]).accounts[0];
        const remote = remoteBots([{ ...file, accounts: [canonical] }], new Set(), new Map(), new Map(), 2_000);
        const published = publicView({ now: 2_000, bots: remote });
        expect(canonical.inventory).toEqual(inventory);expect(retained.inventory).toEqual(inventory);expect(remote[0].inventory).toEqual(inventory);expect(Object.hasOwn(published.bots[0], 'inventory')).toBe(false);
    }
});

test('only known projected inventory receives a raw-ID marker and invalid raw IDs stay unknown', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const current = { name: 'Worker', server: 's', at: 1_000 };
    const [empty] = snapshot([{ ...current, inventory: [] }], 'cloud', owners, 2_000).accounts;
    expect(empty).toMatchObject({ inventory: [], inventoryIds: 'raw' });
    for (const inventory of [null, undefined, [{ baseId: 954, count: 1 }], [{ id: -1, baseId: 954, count: 1 }],
        [{ id: '955', baseId: 954, count: 1 }], [{ id: 955, baseId: -1, count: 1 }], [{ id: NaN, baseId: 954, count: 1 }]]) {
        const [unknown] = snapshot([{ ...current, inventory }], 'cloud', owners, 2_000).accounts;
        expect(unknown.inventory).toBeNull(); expect(unknown).not.toHaveProperty('inventoryIds');
    }
    const legacy = { ...current, inventory: [{ id: 954, count: 2 }] };
    const [carried] = snapshot([], 'cloud', owners, 2_000, [legacy]).accounts;
    expect(carried).toEqual(legacy); expect(carried).not.toHaveProperty('inventoryIds');
    const [fresh] = snapshot([{ ...current, at: 3_000 }], 'cloud', owners, 4_000, [legacy]).accounts;
    expect(fresh.inventory).toBeNull(); expect(fresh).not.toHaveProperty('inventoryIds');
});

test('snapshots do not infer observation ages or optional actor facts from missing or invalid values', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]) as any;
    const quests = [{ id: 7333, name: "Cook's Assistant", state: 'complete' }];
    const status = { name: 'Worker', server: 's', at: 1_000, bank: [], quests,
        skills: [{ name: 'Magic', level: 60, currentLevel: -1, xp: '300001' }],
        combat: NaN, pos: { x: 2618, z: 3333, level: 4 }, guildFacts: { varps: { qp: -1 } } };
    for (const at of [undefined, null, 0, -1, 1_001, NaN, Infinity, '900']) {
        const [account] = snapshot([{ ...status, bankAt: at, questsAt: at }], 'cloud', owners, 2_000).accounts;
        expect(account.bankAt).toBeNull();
        expect(account.questsAt).toBeNull();
        expect(account.questJournal).toEqual(quests);
        expect(account.skills).toEqual([{ name: 'Magic', level: 60 }]);
        for (const key of ['combat', 'pos', 'guildFacts']) expect(account).not.toHaveProperty(key);
    }
    const [invalidJournal] = snapshot([{ ...status, quests: [quests[0], { ...quests[0] }] }], 'cloud', owners, 2_000).accounts;
    expect(invalidJournal.questJournal).toBeNull();
    expect(invalidJournal.questsAt).toBeNull();
});

test('an adopted account keeps sanitized bank and journal observations through its first unknown status', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const prior = { name: 'Worker', server: 's', at: 1_000, bankAt: 100, questsAt: 800,
        bank: [{ id: 996, baseId: 995, name: 'Coins', count: 50, secret: 'private-bank' }],
        questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'complete', secret: 'private-journal' }],
        quests: ['wrong legacy completion'], inventory: [{ id: 385, count: 10 }], equipment: [{ id: 1289, count: 1, slot: 3 }],
        guildFacts: { varps: { qp: 35 } }, result: 'ok old run', ledger: { xp: 100 }, sessionAttemptId: 'private-session' };
    const carried = carriedPrior([], [{ side: 'local', accounts: [prior] }], 'cloud', owners);
    const [account] = snapshot([{ name: 'worker', server: 'S', at: 2_000, bank: null, quests: null }], 'cloud', owners, 3_000, carried).accounts;
    expect(account).toMatchObject({ name: 'worker', server: 'S', at: 2_000, bankAt: 100, questsAt: 800,
        bank: [{ id: 995, name: 'Coins', count: 50 }], inventory: null, equipment: null,
        questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'complete' }], quests: ["Cook's Assistant"] });
    for (const key of ['guildFacts', 'result', 'ledger', 'sessionAttemptId']) expect(account).not.toHaveProperty(key);
    expect(JSON.stringify(account)).not.toContain('private-');
});

test('explicit bank and full-journal observations replace carried data, including an empty bank and no completed quests', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const old = { name: 'Worker', server: 's', at: 1_000, bankAt: 100, bank: [{ id: 995, count: 50 }], questsAt: 800,
        questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'complete' }], quests: ["Cook's Assistant"] };
    const quests = [{ id: 7333, name: "Cook's Assistant", state: 'not started' }];
    const [account] = snapshot([{ name: 'Worker', server: 's', at: 2_000, bank: [], bankAt: 1_800, quests, questsAt: 1_900 }], 'cloud', owners, 3_000, [old]).accounts;
    expect(account).toMatchObject({ bank: [], bankAt: 1_800, questJournal: quests, questsAt: 1_900, quests: [] });
});

test('carried observations retain unknown ages and never borrow an account timestamp or another identity', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const current = { name: 'Worker', server: 's', at: 2_000, bank: null, quests: null };
    const prior = { name: 'Worker', server: 's', at: 1_000, bank: [{ id: 995, count: 50 }],
        questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'complete' }] };
    for (const observedAt of [undefined, null, 0, -1, 1_001, NaN, Infinity, '900']) {
        const [account] = snapshot([current], 'cloud', owners, 3_000, [{ ...prior, bankAt: observedAt, questsAt: observedAt }]).accounts;
        expect(account.bank).toEqual([{ id: 995, count: 50 }]);
        expect(account.questJournal).toEqual(prior.questJournal);
        expect(account.bankAt).toBeNull(); expect(account.questsAt).toBeNull();
    }
    for (const invalid of [{ ...prior, name: 'Stranger' }, { ...prior, server: 'other' },
        { ...prior, bank: [{ id: 995, count: -1 }], questJournal: [prior.questJournal[0], prior.questJournal[0]], quests: ['wrong legacy completion'] }]) {
        const [account] = snapshot([current], 'cloud', owners, 3_000, [invalid]).accounts;
        expect(account.bank).toBeNull(); expect(account.questJournal).toBeNull();
        expect(account).not.toHaveProperty('quests');
    }
});

test('legacy-only completed names survive unknown statuses without inventing journal details or ages', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const old = { name: 'Worker', server: 's', at: 1_000, quests: ["Cook's Assistant"] };
    const current = { name: 'Worker', server: 's', at: 2_000, quests: null };
    const first = snapshot([current], 'cloud', owners, 3_000, [old]).accounts;
    const [account] = snapshot([{ ...current, at: 4_000 }], 'cloud', owners, 5_000, first).accounts;
    expect(account).toMatchObject({ questJournal: null, questsAt: null, quests: ["Cook's Assistant"] });
    const [full] = snapshot([current], 'cloud', owners, 3_000, [{ ...old, questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'unknown' }] }]).accounts;
    expect(full).not.toHaveProperty('quests');
});

test('current name-only quest statuses retain legacy summaries and only explicit observation ages', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const current = { name: 'Worker', server: 's', at: 2_000, quests: [
        { name: "Cook's Assistant", state: 'complete' }, { name: 'Rune Mysteries', state: 'started' },
    ] };
    const [undated] = snapshot([current], 'cloud', owners, 3_000).accounts;
    expect(undated).toMatchObject({ quests: ["Cook's Assistant"], questJournal: null, questsAt: null });
    const [dated] = snapshot([{ ...current, questsAt: 1_800 }], 'cloud', owners, 3_000).accounts;
    expect(dated).toMatchObject({ quests: ["Cook's Assistant"], questJournal: null, questsAt: 1_800 });
    const old = { name: 'Worker', server: 's', at: 1_000, questJournal: null, quests: ['Old quest'], questsAt: 800 };
    const [replaced] = snapshot([{ ...current, quests: [{ name: "Cook's Assistant", state: 'not started' }], questsAt: 1_900 }], 'cloud', owners, 3_000, [old]).accounts;
    expect(replaced).toMatchObject({ quests: [], questJournal: null, questsAt: 1_900 });
    const full = { ...old, questJournal: [{ id: 7333, name: "Cook's Assistant", state: 'complete' }], quests: ["Cook's Assistant"] };
    const [retained] = snapshot([{ ...current, quests: [{ name: "Cook's Assistant", state: 'not started' }], questsAt: 1_900 }], 'cloud', owners, 3_000, [full]).accounts;
    expect(retained).toMatchObject({ quests: ["Cook's Assistant"], questJournal: full.questJournal, questsAt: 800 });
});

test('malformed or mixed explicit quest IDs cannot become name-only completion summaries', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const entry = { name: "Cook's Assistant", state: 'complete' };
    const invalid = [
        ...[undefined, null, -1, '7333', NaN].map(id => [{ ...entry, id }]),
        [{ ...entry, id: 7333 }, { name: 'Rune Mysteries', state: 'complete', id: 7333 }],
        [{ ...entry, id: 7333 }, { name: 'Rune Mysteries', state: 'complete' }],
        [entry, { ...entry, state: 'started' }], [{ ...entry, name: '' }], [{ ...entry, state: 'invalid' }],
    ];
    for (const quests of invalid) {
        const [account] = snapshot([{ name: 'Worker', server: 's', at: 2_000, quests, questsAt: 1_800 }], 'cloud', owners, 3_000).accounts;
        expect(account).not.toHaveProperty('quests');
        expect(account.questJournal).toBeNull(); expect(account.questsAt).toBeNull();
    }
});

test('snapshots share only supported current guild lower bounds and durable unlocks', () => {
    const owners = new Map([['worker', { side: 'cloud', server: 's' }]]);
    const current = { name: 'Worker', server: 's', at: 1_000, guildFacts: {
        varps: { qp: 35, heroquest: 15, castlewars: 1 }, questStages: { heroquest: 15, legendsquest: 50, mcannon: 2, secret: 99 },
        unlocks: ['prayer-guild', 'dwarf-tower', 'grandtree-glider', 'prayer-guild', 'castlewars-team', 'private-unlock'],
        castlewarsTeam: 1, doorStates: { '0,1,2': true }, admission: { legendsEntry: 'crossed' }, session: 'private-session' } };
    const first = snapshot([current], 'cloud', owners, 2_000).accounts;
    expect(first[0]).toMatchObject({ at: 1_000, guildFacts: { varps: { qp: 35 }, questStages: { heroquest: 15, legendsquest: 50, mcannon: 2 },
        unlocks: ['prayer-guild', 'dwarf-tower', 'grandtree-glider'] } });
    expect(JSON.stringify(first[0].guildFacts)).not.toMatch(/castlewars|doorStates|admission|private|session/);
    const [unknown] = snapshot([{ name: 'Worker', server: 's', at: 3_000 }], 'cloud', owners, 4_000, first).accounts;
    expect(unknown).not.toHaveProperty('guildFacts');
    for (const value of [-1, 1.5, NaN, Infinity, '15', null]) {
        const [invalid] = snapshot([{ ...current, guildFacts: { varps: { qp: value }, questStages: { heroquest: value, legendsquest: value, mcannon: value }, unlocks: ['castlewars-team'] } }], 'cloud', owners, 2_000).accounts;
        expect(invalid).not.toHaveProperty('guildFacts');
    }
    const [tooHigh] = snapshot([{ ...current, guildFacts: { questStages: { heroquest: 16, legendsquest: 76, mcannon: 12 } } }], 'cloud', owners, 2_000).accounts;
    expect(tooHigh).not.toHaveProperty('guildFacts');
});

test('an account is active for the claim when its snapshot row was written within CLAIM_MAX_AGE_MS', () => {
    const now = 10 * CLAIM_MAX_AGE_MS;
    const active = activeAccounts([{ name: 'Pocketpython', at: now - 60_000 }, { name: 'Billionaire', at: now - CLAIM_MAX_AGE_MS }, { name: 'Broken', at: 'x' }], now);
    expect(['Pocketpython', 'pocketpython', 'Billionaire', 'Broken', 'PickpockDick'].map(active)).toEqual([true, true, false, false, false]);
    expect(activeAccounts([], now)('Pocketpython')).toBe(false);
});

test('an empty plan keeps a fresh published claim that holds resources or a fresh published plan that holds jobs; a planned job, or a stale or empty one, does not', () => {
    const fresh = { side: 'claude-cloud', at: 1_000_000, resources: ['knight:2669,3298'] };
    expect(keepPublished([], fresh, 1_000_000 + 60_000)).toBe(true);
    expect(keepPublished([{ account: 'Quickhandjob', script: 'scripts/goldfarm.ts', enabled: true }], fresh, 1_000_000 + 60_000)).toBe(false);
    expect(keepPublished([], { ...fresh, resources: [] }, 1_000_000 + 60_000)).toBe(false);
    expect(keepPublished([], fresh, 1_000_000 + CLAIM_MAX_AGE_MS)).toBe(false);
    expect(keepPublished([], null)).toBe(false);
    // A Ranged or quest job holds no exclusive resource: its claim is empty, so the fresh published plan that holds it is
    // what keeps an empty-plan session from erasing it; a stale or empty plan does not.
    const plan = { side: 'claude-cloud', at: 1_000_000, jobs: [{ account: 'TrouserSnake', script: 'scripts/ranged-train.ts', enabled: true }] };
    expect(keepPublished([], { ...fresh, resources: [] }, 1_000_000 + 60_000, plan)).toBe(true);
    expect(keepPublished([], null, 1_000_000 + 60_000, plan)).toBe(true);
    expect(keepPublished([], null, 1_000_000 + CLAIM_MAX_AGE_MS, plan)).toBe(false);
    expect(keepPublished([], null, 1_000_000 + 60_000, { ...plan, jobs: [] })).toBe(false);
    expect(keepPublished([{ account: 'Quickhandjob', script: 'scripts/goldfarm.ts', enabled: true }], null, 1_000_000 + 60_000, plan)).toBe(false);
});

test('a side card carries the plan\'s capacity and only the owner\'s pauses of its own accounts', () => {
    expect(sideCapacity({ maxBots: 4 })).toBe(4);
    expect(sideCapacity({ maxBots: 4, fleetCapacity: 9 })).toBe(9);
    expect(sideCapacity(null)).toBeNull();
    // The stop files carry the registry spelling (stop-Fatstack), as the swarm writes them; the card names them in lower case.
    const owned = ['Fatstack', 'Bravo', 'Charlie'];
    const stops: Record<string, string> = { Fatstack: 'owner: hold for the quest', Bravo: SWARM_STOP.job, charlie: 'owner hold', Kilo: 'owner hold' };
    expect(sideCard('claude-cloud', 4, owned, n => stops[n])).toEqual({ side: 'claude-cloud', capacity: 4, paused: ['charlie', 'fatstack'], died: [], stopped: false });
    expect(sideCard('claude-cloud', 4, owned, n => n === 'swarm' ? 'owner stopped the side' : undefined).stopped).toBe(true);
    expect(sideCard('claude-cloud', 4, owned, n => n === 'swarm' ? SWARM_STOP.all : undefined).stopped).toBe(false);
});

test('an adopted account keeps its last row from the side that ran it; a row this side has stays', () => {
    const owners = new Map([['fatstack', { side: 'local', server: 'rs-sdk-demo.fly.dev' }], ['kilo', { side: 'local', server: 'rs-sdk-demo.fly.dev' }],
        ['other', { side: 'cloud', server: 'rs-sdk-demo.fly.dev' }]]);
    const files = [{ side: 'claude-cloud', at: 9, accounts: [{ name: 'Fatstack', server: 'rs-sdk-demo.fly.dev', at: 9, skills: [{ name: 'Thieving', level: 99 }] }, { name: 'Kilo', at: 9 }] },
        { side: 'cloud', at: 9, accounts: [{ name: 'Other', at: 9 }] }];
    const prior = [{ name: 'Kilo', at: 5 }];
    const out = carriedPrior(prior, files, 'local', owners);
    expect(out.map(r => [r.name, r.at])).toEqual([['Kilo', 5], ['Fatstack', 9]]);
    expect(out[1]).not.toHaveProperty('side');
    // The snapshot this side publishes then holds it, so every reader sees Thieving 99 before its first login here.
    expect(snapshot([], 'local', owners, 10, out).accounts.find(a => a.name === 'Fatstack')?.skills).toEqual([{ name: 'Thieving', level: 99 }]);
});

test('a side card lists its accounts whose last end was a death', () => {
    expect(sideCard('local', 4, ['Fatstack', 'Kilo'], () => undefined, ['fatstack', 'Stranger']).died).toEqual(['fatstack']);
});

test('gitDirOf resolves repo directories, linked worktree pointers, and non-git directories cleanly', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-gitdir-'));
    try {
        expect(gitDirOf(base)).toBeNull();
        const repo = join(base, 'repo'), wt = join(base, 'wt'), target = join(repo, '.git', 'worktrees', 'wt');
        mkdirSync(target, { recursive: true });
        mkdirSync(wt, { recursive: true });
        writeFileSync(join(wt, '.git'), `gitdir: ${target}\n`);
        expect(gitDirOf(repo)).toBe(resolve(repo, '.git'));
        expect(gitDirOf(wt)).toBe(resolve(target));
        mkdirSync(join(target, 'rebase-merge'));
        expect(worktreeProblem(wt, 0)).toBe('it has an unfinished rebase or merge');
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test.skipIf(process.platform !== 'win32')('a Windows long-path configuration failure refuses even an existing worktree', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-wt-config-'));
    const repo = join(base, 'repo');
    try {
        seedRepo(repo);
        writeFileSync(join(repo, '.git', 'config.lock'), 'owned lock\n');
        expect(() => ensureWorktree(repo, repo)).toThrow('cannot enable core.longpaths for Windows');
        expect(readFileSync(join(repo, '.git', 'config.lock'), 'utf8')).toBe('owned lock\n');
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a detached worktree goes back on its branch with its commits, and a diverged branch refuses', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-sync-reattach-'));
    const dir = join(base, 'repo');
    const commit = (text: string) => { writeFileSync(join(dir, 'f'), text); syncGit(dir, 'add', 'f'); syncGit(dir, 'commit', '-q', '-m', text); return syncGit(dir, 'rev-parse', 'HEAD'); };
    try {
        seedRepo(dir);
        const first = commit('one');
        expect(reattach(dir, 'fleet-data')).toBe(false);
        expect(restoreAutostashes(dir)).toEqual([]);
        syncGit(dir, 'checkout', '-q', '--detach');
        const second = commit('two');
        expect(syncGit(dir, 'rev-parse', 'fleet-data')).toBe(first);
        expect(reattach(dir, 'fleet-data')).toBe(true);
        expect(syncGit(dir, 'symbolic-ref', 'HEAD')).toBe('refs/heads/fleet-data');
        expect(syncGit(dir, 'rev-parse', 'fleet-data')).toBe(second);
        syncGit(dir, 'checkout', '-q', '--detach', first);
        expect(() => reattach(dir, 'fleet-data')).toThrow('holds commits that HEAD lacks');
    } finally { rmSync(base, { recursive: true, force: true }); }
}, 30_000);

test('planView publishes the accounts that the army roster rule admits beside the listed army, never a held or foreign one', () => {
    const owners = new Map([['maxed', { side: 'local', server: 's' }], ['held', { side: 'local', server: 's' }], ['low', { side: 'local', server: 's' }], ['theirs', { side: 'cloud', server: 's' }], ['listed', { side: 'local', server: 's' }]]);
    const row = (name: string, level: number) => ({ name, skills: ['Attack', 'Strength', 'Defence'].map(n => ({ name: n, level })) });
    const jobs = [{ account: 'Held', script: 'scripts/goldfarm.ts', enabled: true }];
    const view = planView(jobs, 'local', owners as any, 7, { army: ['Listed'], observed: [row('Maxed', 99), row('Held', 99), row('Low', 89), row('Theirs', 99), row('Listed', 99)] });
    expect(view.army).toEqual(['Listed', 'maxed']);
    expect(planView(jobs, 'local', owners as any, 7, { observed: [row('Low', 89)] }).army).toBeUndefined();
});
}

const FLEET_SYNC_GIT_CASES: ReadonlyArray<{ id: string; name: string; fn: () => void }> = [
    {
        id: 'autostash-settled',
        name: 'a settled receipt left in an autostash entry by a failed pull comes back, and newer content wins',
        fn: () => {
            // .practice/fleet-data: the pull at 22:28:26 logged 'pull: Created autostash: 35c5645fda' and failed. The settled
            // receipts of order xfer-1795731762768-1 stayed in stash@{0}, the worktree and HEAD kept 'prepared', and the
            // trade claims of both parties stayed held.
            const g = syncGit;
            const base = mkdtempSync(join(tmpdir(), 'fleet-autostash-'));
            const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
            Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
            try {
                const remote = join(base, 'remote.git'), here = join(base, 'here');
                seedBare(remote);
                seedRepo(here, remote);
                mkdirSync(join(here, 'fleet', 'receipts'), { recursive: true });
                const settled = join(here, 'fleet', 'receipts', 'xfer-1795731762768-1.from.json'), newer = join(here, 'fleet', 'receipts', 'xfer-1795731766838-1.from.json');
                const gone = join(here, 'fleet', 'orders', 'xfer-withdrawn.json');
                mkdirSync(dirname(gone), { recursive: true });
                for (const f of [settled, newer]) writeFileSync(f, '{"state":"prepared"}\n');
                writeFileSync(gone, '{}\n');
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync'); g(here, 'push', '-q', 'origin', 'fleet-data');
                // Another repository's stash entry shares the list: it stays.
                writeFileSync(join(here, 'code.txt'), 'code\n'); g(here, 'stash', 'push', '-q', '-u', '-m', 'regenerated item-sources pre-launch');
                for (const f of [settled, newer]) writeFileSync(f, '{"state":"settled"}\n');
                rmSync(gone);
                g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create'));
                g(here, 'reset', '-q', '--hard');
                // A later sync commits a newer receipt of the second order.
                writeFileSync(newer, '{"state":"failed"}\n'); g(here, 'commit', '-qam', 'sync 2'); g(here, 'push', '-q', 'origin', 'fleet-data');
                expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"prepared"}\n');
                expect(pullFleetData(here).sort()).toEqual(['fleet/orders/xfer-withdrawn.json', 'fleet/receipts/xfer-1795731762768-1.from.json']);
                expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
                expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"failed"}\n');
                expect(existsSync(gone)).toBe(false);
                expect(g(here, 'stash', 'list', '--format=%gs')).toBe('On fleet-data: regenerated item-sources pre-launch');
                // Nothing is left to put back.
                expect(restoreAutostashes(here)).toEqual([]);
                // Another side rewrites a fleet/ path that this side changed too: the autostash apply conflicts. The newer
                // commit keeps the path, the entry goes, and no conflict is left to stop the later syncs.
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync 3'); g(here, 'push', '-q', 'origin', 'fleet-data');
                const other = join(base, 'other');
                cpSync(here, other, { recursive: true });
                rmSync(join(other, '.git', 'refs', 'stash'), { force: true });
                rmSync(join(other, '.git', 'logs', 'refs', 'stash'), { force: true });
                writeFileSync(join(other, 'fleet', 'receipts', 'xfer-1795731766838-1.from.json'), '{"state":"settled"}\n');
                g(other, 'commit', '-qam', 'other side'); g(other, 'push', '-q', 'origin', 'fleet-data');
                writeFileSync(newer, '{"state":"reconcile"}\n');
                expect(pullFleetData(here)).toEqual([]);
                expect(g(here, 'log', '--format=%s', '-1')).toBe('other side');
                expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
                expect(g(here, 'diff', '--name-only', '--diff-filter=U')).toBe('');
                expect(g(here, 'stash', 'list', '--format=%gs')).toBe('On fleet-data: regenerated item-sources pre-launch');
            } finally {
                for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
                rmSync(base, { recursive: true, force: true });
            }
        },
    },
    {
        id: 'pull-rewrite',
        name: 'the pull keeps a rewritten committed receipt and a staged order removal, and takes the other side\'s commit',
        fn: () => {
            const g = syncGit;
            const base = mkdtempSync(join(tmpdir(), 'fleet-pull-'));
            const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
            Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
            try {
                const remote = join(base, 'remote.git'), here = join(base, 'here'), other = join(base, 'other');
                seedBare(remote);
                seedRepo(here, remote);
                writeFileSync(join(here, 'receipt.json'), '{"phase":"waiting"}\n'); writeFileSync(join(here, 'order.json'), '{}\n');
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync'); g(here, 'push', '-q', 'origin', 'fleet-data');
                cpSync(here, other, { recursive: true });
                writeFileSync(join(other, 'snapshot.json'), '{}\n'); g(other, 'add', '.'); g(other, 'commit', '-qm', 'other side'); g(other, 'push', '-q', 'origin', 'fleet-data');
                // A trade step rewrites the committed receipt, and the order is withdrawn with git rm: a plain rebase pull refuses.
                writeFileSync(join(here, 'receipt.json'), '{"phase":"failed"}\n'); g(here, 'rm', '-q', 'order.json');
                expect(() => g(here, 'pull', '-q', '--rebase', 'origin', 'fleet-data')).toThrow();
                pullFleetData(here);
                expect(g(here, 'log', '--format=%s', '-1')).toBe('other side');
                expect(g(here, 'show', ':receipt.json')).toBe('{"phase":"waiting"}');
                // core.autocrlf=true (Git for Windows' system default) puts the restored file back with CRLF ends.
                expect(readFileSync(join(here, 'receipt.json'), 'utf8').replace(/\r/g, '')).toBe('{"phase":"failed"}\n');
                expect(existsSync(join(here, 'order.json'))).toBe(false);
                // The other side rewrites the same receipt: the stash pop conflicts, the pull exits 0, and pullFleetData stops.
                // The path is outside fleet/, so no autostash restore touches it.
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync 2'); g(here, 'push', '-q', 'origin', 'fleet-data');
                g(other, 'pull', '-q', '--rebase', 'origin', 'fleet-data');
                writeFileSync(join(other, 'receipt.json'), '{"phase":"settled"}\n'); g(other, 'commit', '-qam', 'other side 2'); g(other, 'push', '-q', 'origin', 'fleet-data');
                writeFileSync(join(here, 'receipt.json'), '{"phase":"reconcile"}\n');
                expect(() => pullFleetData(here)).toThrow('local changes conflict with the fetched fleet data in receipt.json');
            } finally {
                for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
                rmSync(base, { recursive: true, force: true });
            }
        },
    },
    {
        id: 'clone-master',
        name: 'a clone of master alone gets the published fleet-data branch, never one made from the code',
        fn: () => {
            const g = syncGit;
            const base = mkdtempSync(join(tmpdir(), 'fleet-wt-'));
            try {
                const remote = join(base, 'remote.git'), seed = join(base, 'seed'), clone = join(base, 'clone');
                seedBare(remote);
                seedRepo(seed, remote, 'master');
                appendFileSync(join(seed, '.git', 'config'), '[core]\n\tlongpaths = true\n');
                writeFileSync(join(seed, 'code.ts'), 'code\n'); g(seed, 'add', '.'); g(seed, 'commit', '-qm', 'code');
                g(seed, 'checkout', '-q', '--orphan', 'fleet-data'); g(seed, 'rm', '-rq', '--cached', '.');
                const proof = join('fleet', 'evidence', 'cloud-controller-live', 'a'.repeat(40), 'recovery-20261116t101433z', 'controller',
                    'session-recovery', 'accounts', 'fullload', '0f16b62e-3898-4909-82d5-81d6c3dcef5f', 'retained-producer',
                    'attempts', '1794807014059-0000010716-0000000001', 'receipt.json');
                expect(proof.length).toBeGreaterThan(260);
                mkdirSync(dirname(join(seed, proof)), { recursive: true }); writeFileSync(join(seed, proof), 'retained proof\n');
                writeFileSync(join(seed, 'owners.json'), '{}\n'); g(seed, 'add', 'owners.json', proof); g(seed, 'commit', '-qm', 'fleet data');
                g(seed, 'push', '-q', 'origin', 'master', 'fleet-data');
                // A Codex checkout: master only, so `git fetch origin fleet-data` alone leaves origin/fleet-data missing.
                g(base, 'clone', '-q', '--single-branch', '--branch', 'master', remote, clone); disableRepoAutoGc(clone);
                g(clone, 'config', '--local', 'core.longpaths', 'false');
                const wt = ensureWorktree(join(clone, 'fleet'), clone);
                expect(readFileSync(join(wt, proof), 'utf8').replace(/\r/g, '')).toBe('retained proof\n');
                expect(g(clone, 'config', '--local', '--get', 'core.longpaths')).toBe(process.platform === 'win32' ? 'true' : 'false');
                expect(g(wt, 'log', '--format=%s', '-1')).toBe('fleet data');
                expect(worktreeProblem(wt, 0)).toBeNull();
                // The existing-worktree path must repair the setting without touching local files or HEAD.
                g(clone, 'config', '--local', 'core.longpaths', 'false');
                writeFileSync(join(wt, 'collision.json'), 'local proof\n');
                const head = g(wt, 'rev-parse', 'HEAD');
                expect(ensureWorktree(wt, clone)).toBe(wt);
                expect(g(wt, 'config', '--local', '--get', 'core.longpaths')).toBe(process.platform === 'win32' ? 'true' : 'false');
                expect(g(wt, 'rev-parse', 'HEAD')).toBe(head);
                expect(readFileSync(join(wt, 'collision.json'), 'utf8')).toBe('local proof\n');
                // Long-path support does not waive an independent untracked-file collision during a later pull.
                writeFileSync(join(seed, 'collision.json'), 'remote proof\n'); g(seed, 'add', 'collision.json');
                g(seed, 'commit', '-qm', 'remote proof'); g(seed, 'push', '-q', 'origin', 'fleet-data');
                expect(() => pullFleetData(wt)).toThrow('untracked working tree files');
                expect(readFileSync(join(wt, 'collision.json'), 'utf8')).toBe('local proof\n');
                expect(g(wt, 'rev-parse', 'HEAD')).toBe(head);
                rmSync(join(wt, 'collision.json')); pullFleetData(wt);
                // The worktree the old fetch made: fleet-data from the code. It holds commits the published branch lacks.
                const bogus = join(clone, 'bogus');
                g(clone, 'worktree', 'add', '-q', '-b', 'stray', bogus, 'master');
                expect(worktreeProblem(bogus, 0)).toContain('not the fleet-data branch');
                // Unpublished fleet data (pushes refused, say) is never taken for the code, however many commits.
                for (const n of [1, 2, 3]) { writeFileSync(join(wt, `receipt-${n}.json`), '{}\n'); g(wt, 'add', '.'); g(wt, 'commit', '-qm', `receipt ${n}`); }
                expect(worktreeProblem(wt, 0)).toBeNull();
            } finally { rmSync(base, { recursive: true, force: true }); }
        },
    },
    {
        id: 'rebase-conflict',
        name: 'a rebase conflict in the pull leaves no stopped rebase, and the local commit and change stay',
        fn: () => {
            const g = syncGit;
            const base = mkdtempSync(join(tmpdir(), 'fleet-rebase-'));
            const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
            Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
            try {
                const remote = join(base, 'remote.git'), here = join(base, 'here'), other = join(base, 'other');
                seedBare(remote);
                seedRepo(here, remote);
                mkdirSync(join(here, 'fleet'), { recursive: true });
                const owners = join(here, 'fleet', 'owners.json'), receipt = join(here, 'fleet', 'receipt.json');
                writeFileSync(owners, '{"Alpha":"local"}\n'); writeFileSync(receipt, '{"phase":"waiting"}\n');
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync'); g(here, 'push', '-q', 'origin', 'fleet-data');
                cpSync(here, other, { recursive: true });
                writeFileSync(join(other, 'fleet', 'owners.json'), '{"Alpha":"cloud"}\n'); g(other, 'commit', '-qam', 'other side'); g(other, 'push', '-q', 'origin', 'fleet-data');
                // An unpushed local commit (a failed push) changes the same path, and an uncommitted receipt waits beside it.
                writeFileSync(owners, '{"Alpha":"claude-cloud"}\n'); g(here, 'commit', '-qam', 'handback');
                const local = g(here, 'rev-parse', 'HEAD');
                writeFileSync(receipt, '{"phase":"settled"}\n');
                expect(() => pullFleetData(here)).toThrow('pull:');
                expect(worktreeProblem(here, 0)).toBeNull();
                expect(g(here, 'rev-parse', 'HEAD')).toBe(local);
                expect(g(here, 'symbolic-ref', '--short', 'HEAD')).toBe('fleet-data');
                expect(readFileSync(receipt, 'utf8').replace(/\r/g, '')).toBe('{"phase":"settled"}\n');
                expect(g(here, 'diff', '--name-only', '--diff-filter=U')).toBe('');
            } finally {
                for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
                rmSync(base, { recursive: true, force: true });
            }
        },
    },
    {
        id: 'autostash-two',
        name: 'of two autostash entries that change one receipt, the newer one wins and both entries go',
        fn: () => {
            const g = syncGit;
            const base = mkdtempSync(join(tmpdir(), 'fleet-autostash2-'));
            const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
            Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
            try {
                const here = join(base, 'here');
                seedRepo(here);
                const receipt = join(here, 'fleet', 'receipts', 'xfer-1-1.from.json'), other = join(here, 'fleet', 'receipts', 'xfer-2-1.from.json');
                mkdirSync(dirname(receipt), { recursive: true });
                for (const f of [receipt, other]) writeFileSync(f, '{"state":"prepared"}\n');
                g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync');
                // The older entry holds 'reconcile' and a second receipt; the newer entry holds 'settled'.
                writeFileSync(receipt, '{"state":"reconcile"}\n'); writeFileSync(other, '{"state":"settled"}\n');
                g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create')); g(here, 'reset', '-q', '--hard');
                writeFileSync(receipt, '{"state":"settled"}\n');
                g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create')); g(here, 'reset', '-q', '--hard');
                expect(restoreAutostashes(here).sort()).toEqual(['fleet/receipts/xfer-1-1.from.json', 'fleet/receipts/xfer-2-1.from.json']);
                expect(readFileSync(receipt, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
                expect(readFileSync(other, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
                expect(g(here, 'stash', 'list', '--format=%gs')).toBe('');
            } finally {
                for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
                rmSync(base, { recursive: true, force: true });
            }
        },
    },
];

if (syncChildCase) {
    const entry = FLEET_SYNC_GIT_CASES.find(c => c.id === syncChildCase);
    if (!entry) throw new Error(`Unknown FLEET_SYNC_CASE=${syncChildCase}`);
    afterAll(() => { cleanupSyncTemplate(); });
    test(entry.name, entry.fn, 30_000);
} else if (process.platform === 'win32') {
    const WIN_CHILD_CONCURRENCY = 4;
    let active = 0;
    const waiting: Array<() => void> = [];
    const activeChildren = new Set<ReturnType<typeof Bun.spawn>>();
    const prelaunched = new Map<string, Promise<{ code: number; combined: string }>>();
    const hasNameFilter = process.argv.some(a => a === '-t' || a === '--test-name-pattern' || a.startsWith('-t=') || a.startsWith('--test-name-pattern='));

    const runBounded = async (id: string): Promise<{ code: number; combined: string }> => {
        while (active >= WIN_CHILD_CONCURRENCY) await new Promise<void>(r => waiting.push(r));
        active++;
        const tpl = syncTemplate();
        let child: ReturnType<typeof Bun.spawn> | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const spawned = Bun.spawn([process.execPath, 'test', '--timeout', '30000', import.meta.path], {
                cwd: resolve(import.meta.dir, '..'),
                env: { ...process.env, FLEET_SYNC_CASE: id, [SYNC_TEMPLATE_ENV]: JSON.stringify(tpl) },
                stdout: 'pipe', stderr: 'pipe', windowsHide: true,
            });
            child = spawned;
            activeChildren.add(spawned);
            timer = setTimeout(() => { try { spawned.kill(); } catch {} }, 30_000);
            const [code, out, err] = await Promise.all([spawned.exited, new Response(spawned.stdout).text(), new Response(spawned.stderr).text()]);
            return { code, combined: out + err };
        } finally {
            if (timer) clearTimeout(timer);
            if (child) activeChildren.delete(child);
            active--;
            waiting.shift()?.();
        }
    };

    const launchCase = (id: string) => {
        let p = prelaunched.get(id);
        if (!p) {
            p = runBounded(id);
            prelaunched.set(id, p);
        }
        return p;
    };

    // Start the isolated Git child processes before the synchronous parent tests (brain cycle + long-path)
    // so parent work and Windows Git subprocess startup overlap completely.
    beforeAll(() => {
        if (hasNameFilter) return;
        syncTemplate();
        for (const id of ['autostash-settled', 'clone-master', 'pull-rewrite', 'rebase-conflict', 'autostash-two']) {
            launchCase(id);
        }
    });

    afterAll(async () => {
        const pending: Promise<unknown>[] = [];
        for (const child of activeChildren) {
            if (child.exitCode === null) {
                try { child.kill(); } catch {}
            }
            pending.push(child.exited);
        }
        activeChildren.clear();
        if (pending.length) await Promise.all(pending);
        cleanupSyncTemplate();
    });

    for (const entry of FLEET_SYNC_GIT_CASES) {
        test.concurrent(entry.name, async () => {
            const { code, combined } = await launchCase(entry.id);
            expect({ code, output: code ? combined : '' }).toEqual({ code: 0, output: '' });
            expect(combined).toMatch(/\b1 pass\b/);
            expect(combined).toMatch(/\b0 fail\b/);
        }, 60_000);
    }
} else {
    afterAll(() => { cleanupSyncTemplate(); });
    for (const entry of FLEET_SYNC_GIT_CASES) test(entry.name, entry.fn, 30_000);
}
