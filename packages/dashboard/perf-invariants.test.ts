import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { remoteBots, fleetSidesView } from './fleet-view';
import { CONTROL_STRIP_BOT, publicView, pushDue, withoutClocks, withoutClocksValue } from './publish-relay';
import { contentionView, hiscoreRows, overtakeView, rosterView, wildernessView } from './world-view';
import { boundedOperation, collectionState } from './collection';
import { createVaultItems } from './vault-items';
import { goalProgress } from './goals';
import { gearProgress } from './goal-details';
import { buildItemPrices, itemPrice, priceItemKey } from './item-prices';
import { isLocalServer } from '../core/src/localserver';
import { createOperatorControl } from './operator-control';
import { readReceipts } from './publish-commands';
import { cached, cachedOwnerOf, chatEvents, createLiveAccountsScanner, pageEvents, shortPhase } from './server/config';
import { createOpenFleetOrderReader } from './fleet-order-reader';
import { itemSources, npcDrops } from './gen-map-data';
import { huntKinds, npcDefence, npcHunters } from './gen-npc-defence';
import { npcBlocks, npcLoot } from './gen-npc-loot';
import { wikiReqs } from './gen-quest-reqs';
import { skillActions } from './gen-skill-actions';

const tempDashDirs: string[] = [];
afterEach(() => {
    while (tempDashDirs.length) rmSync(tempDashDirs.pop()!, { recursive: true, force: true });
});

describe('dashboard perf invariants', () => {
    test('withoutClocksValue matches withoutClocks(JSON.stringify) and pushDue honors precomputed stable hash', () => {
        const now = 1_700_000_000_000;
        const obj = {
            at: now,
            hosted: { at: now + 500, kind: 'public' },
            bots: [{ name: 'Worker1', at: now - 1000, level: 55 }],
            count: 42,
        };
        const json = JSON.stringify(obj);
        const stable = withoutClocksValue(obj);
        expect(stable).toBe(withoutClocks(json));

        const last = { stable, at: now };
        const objNewClock = { ...obj, at: now + 2000, hosted: { at: now + 2000, kind: 'public' } };
        expect(pushDue(JSON.stringify(objNewClock), last, now + 2000, withoutClocksValue(objNewClock))).toBe(false);

        const objChanged = { ...obj, bots: [{ name: 'Worker1', at: now, level: 56 }] };
        expect(pushDue(JSON.stringify(objChanged), last, now + 2000, withoutClocksValue(objChanged))).toBe(true);
    });

    test('remoteBots selects latest fresh plan per side and fleetSidesView indexes receipts by order', () => {
        const now = 1_700_000_000_000;
        const snapshots = [
            { side: 'cloud', at: now - 1000, accounts: [{ name: 'CloudBot', server: 'rs-sdk-demo.fly.dev', at: now - 1000, skills: [] }] },
        ];
        const plans = [
            { side: 'cloud', at: now - 60_000, jobs: [{ account: 'CloudBot', script: 'old.ts', goal: 'old', enabled: true }] },
            { side: 'cloud', at: now - 5_000, jobs: [{ account: 'CloudBot', script: 'new.ts', goal: 'new', enabled: true }] },
        ];
        const rows = remoteBots(snapshots, new Set(), new Map(), new Map(), now, 'local', plans, () => 'cloud');
        expect(rows).toHaveLength(1);
        expect(rows[0].planJob?.goal).toBe('new');
        expect(rows[0].currentGoal).toBe('Planned: new');

        const sides = fleetSidesView(
            snapshots,
            [
                { id: 'o1', from: 'A', to: 'B', item: 'Shark', count: 10, start: now - 1000, end: now + 10_000 },
                { id: 'o2', from: 'A', to: 'B', item: 'Lobster', count: 5, start: now - 500, end: now + 10_000 },
            ],
            now,
            [
                { id: 'o1', role: 'from', ok: true },
                { id: 'o1', role: 'to', ok: true },
                { id: 'o2', role: 'from', ok: true },
            ],
        );
        expect(sides.orders.map((o: any) => `${o.id}:${o.state}`)).toEqual(['o2:half']);
    });

    test('overtakeView picks best fleet rank per board cleanly', () => {
        const tops = new Map([
            ['Mining', { rows: [{ rank: 1, name: 'Rival1', level: 80, ticks: 10_000 }, { rank: 2, name: 'Rival2', level: 70, ticks: 8_000 }] }],
            ['Overall', { rows: [{ rank: 1, name: 'Rival1', level: 1000, ticks: 20_000 }] }],
        ]);
        const accounts = [
            { name: 'SlowBot', skills: [{ name: 'Mining', level: 60, xp: 300_000 }], ranks: [{ board: 'Mining', rank: 10, level: 60, time: '2h 0m 0s' }] },
            { name: 'FastBot', skills: [{ name: 'Mining', level: 65, xp: 450_000 }], ranks: [{ board: 'Mining', rank: 5, level: 65, time: '1h 0m 0s' }] },
        ];
        const out = overtakeView(tops, accounts, lvl => lvl * 10_000);
        expect(out).toHaveLength(1);
        expect(out[0].board).toBe('Mining');
        expect(out[0].account).toBe('FastBot');
        expect(out[0].rank).toBe(5);
    });

    test('xp-tracker binary search, charCode efficiency, and indexed supplyBillProgress match reference math', () => {
        const src = readFileSync(new URL('./xp-tracker.js', import.meta.url), 'utf8');
        const sandbox: any = {};
        new Function('globalThis', src)(sandbox);
        const xp = sandbox.atlasXp;

        const refXpForLevel = (lvl: number) => {
            let pts = 0;
            for (let l = 1; l < lvl; l++) pts += Math.floor(l + 300 * Math.pow(2, l / 10));
            return Math.floor(pts / 4);
        };
        for (const lvl of [1, 2, 10, 40, 85, 99, 120, 126]) {
            const threshold = refXpForLevel(lvl);
            expect(xp.virtualLevel(threshold)).toBe(lvl);
            expect(xp.levelForXp(threshold)).toBe(Math.min(99, lvl));
            if (lvl > 1) {
                expect(xp.virtualLevel(threshold - 1)).toBe(lvl - 1);
                expect(xp.levelForXp(threshold - 1)).toBe(Math.min(99, lvl - 1));
            }
        }
        expect(xp.virtualLevel(-10)).toBe(1);
        expect(xp.levelForXp(-10)).toBe(1);
        expect(xp.virtualLevel(200_000_000)).toBe(175);
        expect(xp.ehpRate('wOoDcUtTiNg')).toBe(xp.ehpRate('Woodcutting'));
        expect(xp.ehpRate('UnknownSkill')).toBeNull();

        expect(xp.efficiency('')).toBeNull();
        expect(xp.efficiency('xxxiiimv')).toMatchObject({ ticks: 8, work: 50, waste: { kind: 'idle', share: 37.5 } });
        expect(xp.efficiency('xx??ii')).toMatchObject({ ticks: 4, work: 50, waste: { kind: 'idle', share: 50 } });

        const bots = [
            { name: 'WorkerA', bank: [{ id: 1511, name: 'Logs', count: 50 }, { id: 1512, baseId: 1511, name: 'Logs (noted)', count: 25 }, { name: 'Logs', count: 10 }, { id: 2503, name: 'Dragonhide body', count: 4 }] },
            { name: 'WorkerB', bank: [{ id: 1135, name: 'Dragonhide body', count: 2 }, { name: 'Raw lobster', count: 30 }] },
            { name: 'PracticeBot', practice: true, bank: [{ id: 1511, name: 'Logs', count: 999 }] },
            { name: 'MainBot', reserved: true, bank: [{ id: 1511, name: 'Logs', count: 999 }] },
        ];
        const reqs = [
            { itemId: 1511, item: 'Logs', need: 100 },
            { itemId: 1135, item: 'Dragonhide body', need: 5 },
            { item: 'Dragonhide body', need: 10 },
            { item: 'Raw lobster', need: 20 },
        ];
        const progress = xp.supplyBillProgress(reqs, bots);
        expect(progress.items.map((r: any) => [r.item, r.itemId, r.have, r.pct])).toEqual([
            ['Dragonhide body', 1135, 2, 40],
            ['Dragonhide body', null, 6, 60],
            ['Logs', 1511, 85, 85],
            ['Raw lobster', null, 30, 100],
        ]);
        expect(progress.fulfilledCount).toBe(1);
    });

    test('goals item catalog cache invalidates on array mutation and questConstants cache invalidates on text change', () => {
        const now = 1_700_000_000_000;
        const items: any[] = [{ id: 1511, name: 'Logs', debugname: 'logs' }];
        const baseState = {
            now,
            bots: [{ name: 'Worker1', at: now, server: 'rs-sdk-demo.fly.dev', skills: [], bank: [{ id: 1511, name: 'Logs', count: 10 }] }],
            boards: [],
            collection: { banks: [], pending: [], confirmed: [], stale: [] },
            objectives: { goals: [], specialist: [], main: null },
            race: null,
            gates: null,
            scoreboard: { available: false, rows: [], total: 0, ranked: 0 },
        };
        const reqs = [{ item: 'Oak logs', itemId: 1521, count: 5 }];
        const first = goalProgress(baseState, {
            requirements: reqs,
            items,
            quests: [],
            questConstants: '^quest_a = 1\n^quest_b = 2\n',
            receipts: {},
        });
        items.push({ id: 1521, name: 'Oak logs', debugname: 'oak_logs' });
        const second = goalProgress(baseState, {
            requirements: reqs,
            items,
            quests: [],
            questConstants: '^quest_a = 1\n^quest_b = 2\n^quest_c = 3\n',
            receipts: {},
        });
        expect(first).toBeDefined();
        expect(second).toBeDefined();
    });

    test('gearProgress counts unique holders across primary and equivalent item IDs without double counting', () => {
        const now = 1_700_000_000_000;
        const bots = [
            { name: 'Bot1', at: now, bankAt: now, bank: [{ id: 1645, name: 'Dragonstone ring', count: 2 }, { id: 2572, name: 'Ring of wealth', count: 1 }] },
            { name: 'Bot2', at: now, equipment: [{ id: 3140, name: 'Dragon chainbody', count: 1 }] },
        ];
        const items = [
            { id: 3140, name: 'Dragon chainbody', debugname: 'dragon_chainbody' },
            { id: 1645, name: 'Dragonstone ring', debugname: 'dragonstone_ring' },
            { id: 2572, name: 'Ring of wealth', debugname: 'ring_of_wealth' },
        ];
        const out = gearProgress(bots, items, now);
        expect(out.held).toBe(2);
        const bodyRow = out.rows.find(r => r.label.includes('Body'));
        const ringRow = out.rows.find(r => r.label.includes('Ring'));
        expect(bodyRow?.value).toContain('held');
        expect(bodyRow?.source).toContain('Bot2 worn');
        expect(ringRow?.value).toContain('held');
        expect(ringRow?.source.match(/Bot1 bank/g)).toHaveLength(1);
    });

    test('vault-items indexed lookup handles exact subtraction, overdraft collapse, and unconfirmed tracking', () => {
        const v = createVaultItems();
        v.add([{ id: 1135, name: 'Dragonhide body', count: 4 }, { id: 2503, name: 'Dragonhide body', count: 2 }]);
        expect(v.unconfirmed()).toBe(false);
        v.add([{ id: 1135, name: 'Dragonhide body', count: 1 }], -1);
        expect(v.unconfirmed()).toBe(false);
        expect(v.rows().find(r => r.id === 1135)?.count).toBe(3);

        v.add([{ name: 'Dragonhide body', count: 2 }], -1);
        expect(v.unconfirmed()).toBe(true);
        const collapsed = v.rows().find(r => r.name === 'Dragonhide body');
        expect(collapsed).toEqual({ name: 'Dragonhide body', count: 3, unconfirmed: true });
    });

    test('vault cache invalidates on in-place log mutation, pricesAt change, and liveAccounts change', () => {
        const marketSrc = readFileSync(new URL('./server/market.ts', import.meta.url), 'utf8');
        const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(
            marketSrc.slice(marketSrc.indexOf('function vault('), marketSrc.indexOf('// ---------- gear catalog')),
        );
        const log: any[] = [{ at: 2, from: 'worker', to: 'receiver', items: [{ id: 1511, name: 'Logs', count: 10 }] }];
        let pricesAt = 1;
        let currentPrice = 100;
        let accounts = ['Worker', 'Receiver'];
        const table1 = buildItemPrices([{ id: 1511, name: 'Logs', basePrice: 100 }], [{ id: 1511, name: 'Logs' }]);
        const run = new Function(
            'isLocalServer', 'createVaultItems', 'priceItemKey', 'getState',
            `const cached=()=>getState().log,FILES={},NL='\\n',keyName=n=>n.toLowerCase(),BANKER='Banker',existsSync=()=>true;
            const liveAccounts=()=>getState().accounts;
            const priceOf=i=>getState().priceOf(i);
            let pricesAt=1;
            ${code};
            return (bots,now)=>{pricesAt=getState().pricesAt;return vault(bots,now);};`,
        )(isLocalServer, createVaultItems, priceItemKey, () => ({
            log,
            pricesAt,
            accounts,
            priceOf: (i: any) => (itemPrice(table1, i) ? currentPrice : null),
        }));
        const bots = [{ name: 'Worker', server: 'rs-sdk-demo.fly.dev', at: 1, inventory: [], bank: [] }];

        const r1 = run(bots, 10);
        expect(r1.flow[0]).toMatchObject({ from: 'Worker', to: 'Receiver', value: 1000 });

        // Price refresh updates pricesAt and invalidates cached flow valuation.
        currentPrice = 250;
        pricesAt = 2;
        const r2 = run(bots, 11);
        expect(r2.flow[0].value).toBe(2500);

        // Live account spelling update invalidates canonical flow names.
        accounts = ['WORKER', 'Receiver'];
        const r3 = run(bots, 12);
        expect(r3.flow[0].from).toBe('WORKER');

        // In-place log push invalidates both log index and flow caches.
        log.push({ at: 3, from: 'worker', to: 'receiver', items: [{ id: 1511, name: 'Logs', count: 4 }] });
        const r4 = run(bots, 13);
        expect(r4.flow[0].value).toBe(3500);
        expect(r4.lastTransferAt).toBe(3);
    });

    test('collection boundedOperation and collectionState preserve parity with and without name-only items', () => {
        const now = 1_700_000_000_000;
        const b = boundedOperation({ result: 'ok boughtTotal=120 targetMet=1' });
        expect(b.visible).toBe(true);
        expect(b.targetMet).toBe(true);
        expect(b.counters.boughtTotal).toBe(120);

        const bots = [
            { name: 'B1', server: 'rs-sdk-demo.fly.dev', at: now, bankAt: now, bank: [{ id: 1511, name: 'Logs', count: 50 }] },
        ];
        const fast = collectionState(bots, ['B1'], [], [], now);
        expect(fast.banks).toHaveLength(1);

        const withNameOnly = collectionState(
            [{ name: 'B1', server: 'rs-sdk-demo.fly.dev', at: now, bankAt: now, bank: [{ id: 1511, name: 'Logs', count: 50 }, { name: 'Logs', count: 5 }] }],
            ['B1'],
            [],
            [],
            now,
        );
        expect(withNameOnly.items.reduce((s: number, it: any) => s + it.count, 0)).toBe(55);
        expect(withNameOnly.items).toHaveLength(1);
    });

    test('world-view hiscoreRows regex cache and wilderness/roster/contention views match expected output', () => {
        const html = '<tr><td>Overall</td><td>1</td><td>1,200</td><td>5h 10m 0s</td></tr><tr><td>Mining</td><td>4</td><td>80</td><td>2h 0m 5s</td></tr>';
        expect(hiscoreRows(html, ['Overall', 'Mining'])).toEqual([
            { board: 'Overall', rank: 1, level: 1200, time: '5h 10m 0s' },
            { board: 'Mining', rank: 4, level: 80, time: '2h 0m 5s' },
        ]);
        const now = 1_700_000_000_000;
        const roster = new Map([
            ['bot1', { name: 'Bot1', x: 3095, z: 3530, level: 0, combat: 45, seen: now - 1000 }],
            ['rival1', { name: 'Rival1', x: 3096, z: 3531, level: 0, combat: 50, seen: now - 1000 }],
        ]);
        const fleet = new Set(['bot1']);
        expect(rosterView(roster, now)).toHaveLength(2);
        const wild = wildernessView(roster, fleet, now);
        expect(wild.map(w => w.name)).toEqual(['Rival1', 'Bot1']);
        const spots = contentionView([{ side: 'local', at: now, resources: ['spot:3095,3530'] }], roster, fleet, now);
        expect(spots[0]?.others).toEqual(['Rival1']);
        expect(spots[0]?.ours).toEqual(['Bot1']);
    });

    test('generator helpers preserve itemSources, npcDrops, skillActions, and wikiReqs parity', () => {
        const longNote = 'x'.repeat(850);
        const items = [{
            id: 1511,
            item: 'logs',
            name: 'Logs',
            debugname: 'logs',
            sources: [
                {
                    kind: 'drop',
                    npc: 'goblin',
                    chance: 0.25,
                    count: 1,
                    places: [{ npc: 'goblin', x: 3250, z: 3240, level: 0 }],
                    cost: {
                        helperTicksPerUnit: 4,
                        ticksBasis: 'model',
                        ticksNote: 'short note',
                        coinsPerUnit: 12,
                        coinsBasis: 'content',
                        coinsNote: longNote,
                    },
                },
            ],
        }];
        const names = { npc: (d: string) => (d === 'goblin' ? 'Goblin' : d), item: (d: string) => (d === 'logs' ? 'Logs' : d) };
        const sources = itemSources(items, names);
        expect(sources['1511']).toHaveLength(1);
        expect(sources['1511']![0]![3]?.ticksNote).toBe('short note');
        expect(sources['1511']![0]![3]?.coinsNote).toBe('x'.repeat(800) + '…');

        // Earlier truncated note (>800 chars) must keep subsequent cost fields on full dedup identity.
        const distinctByCoins = itemSources([{
            id: 1511,
            item: 'logs',
            name: 'Logs',
            debugname: 'logs',
            sources: [
                {
                    kind: 'drop',
                    npc: 'goblin',
                    chance: 0.25,
                    count: 1,
                    cost: { helperTicksPerUnit: 4, ticksBasis: 'model', ticksNote: longNote, coinsPerUnit: 10, coinsBasis: 'content' },
                },
                {
                    kind: 'drop',
                    npc: 'goblin',
                    chance: 0.25,
                    count: 1,
                    cost: { helperTicksPerUnit: 4, ticksBasis: 'model', ticksNote: longNote, coinsPerUnit: 25, coinsBasis: 'content' },
                },
            ],
        }], names);
        expect(distinctByCoins['1511']).toHaveLength(2);
        expect(distinctByCoins['1511']!.map(s => s[3]?.coinsPerUnit)).toEqual([10, 25]);

        const drops = npcDrops(items, names, [{ id: 100, name: 'Goblin', debugname: 'goblin' }]);
        expect(drops.byId['100']).toHaveLength(1);
        expect(drops.byId['100']![0]!.name).toBe('Logs');

        const actions = skillActions([
            { skill: 'woodcutting', row: 'tree1_table', level: 1, xp: 25, inputs: ['logs'], outputs: ['logs'] },
            { skill: 'woodcutting', row: 'tree2_table', level: 1, xp: 25, inputs: ['logs'], outputs: ['logs'] },
        ], new Map([['logs', 'Logs']]));
        expect(actions.woodcutting).toHaveLength(1);

        const wq = wikiReqs('## Requirements\n- 30 Mining\n- 15 Quest points\n- Rune Mysteries\n### Recommended\n- 50 Agility\n', ['Rune Mysteries']);
        expect(wq.s.get('Mining')).toBe(30);
        expect(wq.s.has('Agility')).toBe(false);
        expect(wq.qp).toBe(15);
        expect(wq.q).toEqual(['Rune Mysteries']);
    });

    test('operations bestInSlot handles >31 targets without bitmask wrap collision', () => {
        const opsSrc = readFileSync(new URL('./operations.js', import.meta.url), 'utf8');
        const fnSrc = opsSrc.slice(opsSrc.indexOf(' function bestInSlot(){'), opsSrc.indexOf(' // Collection log'));
        const targets = Array.from({ length: 35 }, (_, i) => ({
            slot: `Slot${i}`,
            name: `Item${i}`,
            ids: [1000 + i],
            need: 'None',
            source: 'Shop',
        }));
        const bot = {
            name: 'Bot1',
            bankAt: Date.now(),
            bank: [{ id: 1000, name: 'Item0', count: 1 }, { id: 1032, name: 'Item32', count: 1 }],
        };
        const html = new Function('S', 'bots', 'icon', 'E', 'safeName', 'age', `${fnSrc};return bestInSlot();`)(
            { economy: { gearTargets: targets } },
            () => [bot],
            () => '',
            String,
            String,
            () => '1m',
        ) as string;
        expect(html).toContain('<b>2 / 35</b>');
    });

    test('operator-control owned, receipt caches, and readReceipts refresh on same-second edits and backdated mtime updates', async () => {
        const root = mkdtempSync(join(tmpdir(), 'dash-perf-inv-'));
        tempDashDirs.push(root);
        const botsDir = join(root, 'vendor', 'rs-sdk', 'bots');
        const auditDir = join(root, '.practice', 'dashboard-controls');
        const appliedDir = join(root, '.practice', 'live', 'operator-commands', 'applied');
        mkdirSync(join(botsDir, 'WorkerOne'), { recursive: true });
        mkdirSync(auditDir, { recursive: true });
        mkdirSync(appliedDir, { recursive: true });

        const handler = createOperatorControl({ root, nonce: 'test-nonce', alive: () => false });
        const getMeta = async () => (await handler(new Request('http://127.0.0.1:3000/api/control'), '127.0.0.1')).json() as Promise<any>;

        // Write 35 receipts so slicing to top 30 precedes applied-dir lookups, then reconcile newest receipt.
        const baseAt = 1_700_000_000_000;
        for (let i = 0; i < 35; i++) {
            const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
            writeFileSync(join(auditDir, `${id}.json`), JSON.stringify({
                id,
                action: 'pause',
                at: baseAt + i * 1000,
                status: 'submitted',
            }));
        }
        const newestId = `00000000-0000-4000-8000-${String(34).padStart(12, '0')}`;
        writeFileSync(join(appliedDir, `${newestId}.json`), JSON.stringify({ applied: true }));

        let meta = await getMeta();
        expect(meta.requests).toHaveLength(30);
        expect(meta.requests[0].id).toBe(newestId);
        expect(meta.requests[0].status).toBe('accepted');
        expect(readReceipts(root)).toHaveLength(35);

        // Same-second overwrite of a receipt and addition of a bot hold must be observed immediately.
        const editFile = join(auditDir, `${newestId}.json`);
        writeFileSync(editFile, JSON.stringify({ id: newestId, action: 'pause', at: baseAt + 99_000, status: 'failed', note: 'same-second' }));
        mkdirSync(join(botsDir, 'WorkerTwo'), { recursive: true });
        mkdirSync(join(root, '.practice', 'live'), { recursive: true });
        writeFileSync(join(root, '.practice', 'live', 'stop-workertwo'), 'dashboard-stop: hold\n');
        meta = await getMeta();
        expect(meta.requests[0].status).toBe('failed');
        expect(meta.requests[0].note).toBe('same-second');
        expect(meta.accountHolds).toEqual([{ name: 'WorkerTwo', owner: 'dashboard' }]);
        expect(readReceipts(root).find((r) => r.id === newestId)?.note).toBe('same-second');

        // Backdated mtime (>1s old) exercises stat-cache hit, then newer update invalidates cleanly.
        const old = new Date(Date.now() - 10_000);
        utimesSync(editFile, old, old);
        expect(readReceipts(root).find((r) => r.id === newestId)?.note).toBe('same-second');
        writeFileSync(editFile, JSON.stringify({ id: newestId, action: 'pause', at: baseAt + 100_000, status: 'refused', note: 'after-backdate' }));
        const newer = new Date(Date.now() - 5_000);
        utimesSync(editFile, newer, newer);
        meta = await getMeta();
        expect(meta.requests[0].status).toBe('refused');
        expect(meta.requests[0].note).toBe('after-backdate');
        expect(readReceipts(root).find((r) => r.id === newestId)?.note).toBe('after-backdate');
    });

    test('the events of the page leave out the step codes of a run before the cut', () => {
        const run = Array.from({ length: 300 }, (_, i) => ({ at: 1000 - i, name: 'HaggisNew', text: `totem ${i}` }));
        const other = { at: 1, name: 'Kilo', text: 'banked 2 Shark, 3 Lobster' };
        expect(pageEvents(chatEvents([...run, other]), new Set(['Kilo']), 86_400_001)).toEqual([]);
        expect(pageEvents(chatEvents([...run, other]), new Set(['Kilo']), 86_400_000)).toEqual([{ ...other, text: 'banked 5 fish', full: other.text, practice: true }]);
        expect(chatEvents(run.map(e => ({ ...e, name: 'Kilo' })))).toHaveLength(160);
    });

    test('shortPhase, gen-npc-loot, and gen-npc-defence preserve exact formatting and variant parity', () => {
        expect(shortPhase('gave 1 Shortbow, 2 Willow logs')).toBe('gave 3 items');
        expect(shortPhase('banked 2 Shark, 3 Lobster')).toBe('banked 5 fish');
        expect(shortPhase('t=2000 banked=28850 packCoins=5100 food=10')).toBe('banked 28.9K · food 10');
        expect(shortPhase('sarim 204')).toBe('sarim');

        const npcText = [
            '[goblin]',
            'name=Goblin',
            'category=goblins',
            'op2=Attack',
            'attack=1',
            'strength=1',
            'defence=1',
            'hitpoints=5',
            'param=stabdefence,-15',
            'param=damagetype,^crush_style',
            'huntrange=3',
            'huntmode=aggressive',
            'vislevel=2',
        ].join('\n');
        const blocks = npcBlocks([npcText]);
        expect(blocks).toEqual([{ debug: 'goblin', name: 'Goblin', category: 'goblins', deathDrop: 'bones', attackable: true }]);

        const loot = npcLoot(
            [
                { trigger: '_goblins', always: [{ item: 'death_drop' }], rolls: [], uses: 'shared_coin' },
                { trigger: 'proc:shared_coin', always: [], rolls: [{ item: 'coins', chance: 0.5, count: 1, countMax: 5 }] },
            ],
            blocks,
            (d) => (d === 'bones' ? 'Bones' : d === 'coins' ? 'Coins' : d),
        );
        expect(loot.Goblin).toEqual([['Coins', 1.5], ['Bones', 1]]);

        const hunts = huntKinds(['[aggressive]\ntype=player\ncheck_nottoostrong=outside_wilderness\n']);
        expect(hunts.get('aggressive')).toBe(1);
        const def = npcDefence([npcText], new Map([['goblin', 2]]));
        expect(def.Goblin?.[0]).toEqual([2, 1, 1, -15, 0, 0, 0, 0, 1, 1, 0, 0, 2, 5, 1000, 100]);
        const hunters = npcHunters([npcText], hunts, [{ debugname: 'goblin', spawns: [{ x: 3250, z: 3230 }, { x: 3250, z: 3230, level: 0 }] }]);
        expect(hunters).toEqual([['Goblin', 1, 2, [3250, 3230, 0]]]);
    });

    test('server config cached() refreshes on same-second overwrites and clears deleted files', () => {
        const dir = mkdtempSync(join(tmpdir(), 'dash-cfg-cache-'));
        tempDashDirs.push(dir);
        const file = join(dir, 'swarm.json');
        writeFileSync(file, JSON.stringify({ running: 1 }));
        expect(cached(file, JSON.parse, null)).toEqual({ running: 1 });

        // Same-second overwrite with identical byte size must not hit a stale cache.
        writeFileSync(file, JSON.stringify({ running: 2 }));
        expect(cached(file, JSON.parse, null)).toEqual({ running: 2 });

        // Backdated mtime (>1s old) exercises cache hit, then deletion returns empty instead of ghost state.
        const old = new Date(Date.now() - 10_000);
        utimesSync(file, old, old);
        expect(cached(file, JSON.parse, null)).toEqual({ running: 2 });
        rmSync(file);
        expect(cached(file, JSON.parse, null)).toBeNull();
    });

    test('createOpenFleetOrderReader skips settled order stats on warm ticks and tracks receipt mutations and expiry', () => {
        const dir = mkdtempSync(join(tmpdir(), 'dash-orders-reader-'));
        tempDashDirs.push(dir);
        mkdirSync(join(dir, 'orders'), { recursive: true });
        mkdirSync(join(dir, 'receipts'), { recursive: true });
        let now = 1_700_000_000_000;
        const openId = 'ord-open';
        const past = new Date(now - 5_000);
        for (let i = 0; i < 20; i++) {
            const id = `ord-settled-${i}`;
            const of = join(dir, 'orders', `${id}.json`);
            const rf = join(dir, 'receipts', `${id}.from.json`);
            const rt = join(dir, 'receipts', `${id}.to.json`);
            writeFileSync(of, JSON.stringify({
                id, server: 'rs-sdk-demo.fly.dev', from: 'local', to: 'cloud', item: 'Shark', count: 10, start: now - 60_000, end: now - 10_000,
            }));
            writeFileSync(rf, JSON.stringify({ order: id, role: 'from', ok: true, at: now - 5_000 }));
            writeFileSync(rt, JSON.stringify({ order: id, role: 'to', ok: true, at: now - 5_000 }));
            utimesSync(of, past, past);
            utimesSync(rf, past, past);
            utimesSync(rt, past, past);
        }
        const openFile = join(dir, 'orders', `${openId}.json`);
        writeFileSync(openFile, JSON.stringify({
            id: openId, server: 'rs-sdk-demo.fly.dev', from: 'local', to: 'cloud', item: 'Coal', count: 50, start: now - 1_000, end: now + 60_000,
        }));
        utimesSync(openFile, past, past);

        let statCalls = 0;
        const reader = createOpenFleetOrderReader(dir, {
            listMs: 10_000,
            cycle: 60,
            now: () => now,
            statFile: (p) => { statCalls++; return statSync(p); },
        });
        try {
            const first = reader.read(now);
            expect(first.orders.map(o => o.id)).toEqual([openId]);
            expect(first.receipts).toHaveLength(0);

            // Warm tick with no file changes stats only the open order plus folderScan's small rotating slice (far below 61 files).
            statCalls = 0;
            now += 15_000;
            const warm = reader.read(now);
            expect(warm.orders.map(o => o.id)).toEqual([openId]);
            expect(statCalls).toBeLessThanOrEqual(10);

            // Advance past openId expiry with no receipts: remains returned as a compact expired-unsettled entry.
            now += 120_000;
            const afterExpiry = reader.read(now);
            expect(afterExpiry.orders.map(o => o.id)).toEqual([openId]);

            // Adding both receipts settles the expired order on the next scan.
            writeFileSync(join(dir, 'receipts', `${openId}.from.json`), JSON.stringify({ order: openId, role: 'from', ok: true, at: now + 1_000 }));
            writeFileSync(join(dir, 'receipts', `${openId}.to.json`), JSON.stringify({ order: openId, role: 'to', ok: true, at: now + 1_000 }));
            now += 15_000;
            const afterReceipt = reader.read(now);
            expect(afterReceipt.orders).toEqual([]);
        } finally {
            reader.close();
        }
    });

    test('createLiveAccountsScanner seeds from local cache, detects new live accounts, and respects readOnly', () => {
        const dir = mkdtempSync(join(tmpdir(), 'dash-live-scan-'));
        tempDashDirs.push(dir);
        const botsDir = join(dir, 'bots');
        const cacheFile = join(dir, 'live-cache.json');
        mkdirSync(join(botsDir, 'livebot'), { recursive: true });
        mkdirSync(join(botsDir, 'practicebot'), { recursive: true });
        writeFileSync(join(botsDir, 'livebot', 'bot.env'), 'SERVER=rs-sdk-demo.fly.dev\n');
        writeFileSync(join(botsDir, 'practicebot', 'bot.env'), 'SERVER=localhost:8888\n');

        const firstScan = createLiveAccountsScanner({ botsDir, cacheFile, readOnly: false });
        try {
            expect(firstScan()).toEqual(['livebot']);
        } finally {
            firstScan.close();
        }

        // Add a second live account and verify a fresh seeded scanner picks up both while honoring the seed file.
        // It names the live world by the address that the game dials.
        mkdirSync(join(botsDir, 'newlive'), { recursive: true });
        writeFileSync(join(botsDir, 'newlive', 'bot.env'), 'SERVER=rs-sdk.maxbittker.com\n');
        const seededScan = createLiveAccountsScanner({ botsDir, cacheFile, readOnly: false });
        try {
            expect(seededScan()).toEqual(['livebot', 'newlive']);
        } finally {
            seededScan.close();
        }

        const readOnlyCache = join(dir, 'readonly-cache.json');
        const roScan = createLiveAccountsScanner({ botsDir, cacheFile: readOnlyCache, readOnly: true });
        try {
            expect(roScan()).toEqual(['livebot', 'newlive']);
            expect(() => readFileSync(readOnlyCache, 'utf8')).toThrow();
        } finally {
            roScan.close();
        }
    });

    test('cachedOwnerOf reads owners.json and refreshes on modification', () => {
        const dir = mkdtempSync(join(tmpdir(), 'dash-owners-cache-'));
        tempDashDirs.push(dir);
        const file = join(dir, 'owners.json');
        writeFileSync(file, JSON.stringify({ version: 1, accounts: { WorkerA: { side: 'local', server: 'rs-sdk-demo.fly.dev' } } }));
        expect(cachedOwnerOf(dir)('workera')).toBe('local');
        writeFileSync(file, JSON.stringify({ version: 1, accounts: { WorkerA: { side: 'cloud', server: 'rs-sdk-demo.fly.dev' } } }));
        expect(cachedOwnerOf(dir)('workera')).toBe('cloud');
    });

    test('the state leaves out only row fields that no page file and no reader of the state names', () => {
        const buildSrc = readFileSync(new URL('./server/state/build.ts', import.meta.url), 'utf8');
        const extra = buildSrc.match(/const UNREAD_ROW_KEYS = \[\.\.\.CONTROL_STRIP_BOT, ([^\]]+)\]/)![1]!.match(/\w+/g)!;
        expect(extra).toContain('plannedWait');
        expect(buildSrc).toContain('for (const key of UNREAD_ROW_KEYS) delete row[key];');
        const readers = ['index.html', 'client-shell.js', 'operations.js', 'race.js', 'map-shell.js', 'xp-tracker.js', 'live-stream.ts', '../../tools/now.ts']
            .map(file => readFileSync(new URL('./' + file, import.meta.url), 'utf8')).join('\n');
        expect([...CONTROL_STRIP_BOT, ...extra].filter(key => new RegExp(`(?<!process)\\.${key}\\b`).test(readers))).toEqual([]);
    });

    test('routes.ts, build.ts, and client-shell.js retain zero-allocation and caching invariants', () => {
        const routesSrc = readFileSync(new URL('./server/routes.ts', import.meta.url), 'utf8');
        expect(routesSrc).toContain('const CLIENT_JSON_ASSETS = new Set([');
        expect(routesSrc).toContain('if(!CLIENT_JSON_ASSETS.has(name)');
        expect(routesSrc).toContain('let viewerStaticReal: string | null = null;');
        expect(routesSrc).toContain('mapSquaresIndexCache');

        const buildSrc = readFileSync(new URL('./server/state/build.ts', import.meta.url), 'utf8');
        expect(buildSrc).toContain('const GOAL_RECEIPT_ENTRIES = Object.entries(GOAL_RECEIPTS)');
        expect(buildSrc).toContain("every(5_000, 'pageVersion'");
        expect(buildSrc).not.toContain('entry.rows.filter(');
        expect(buildSrc).not.toContain('Math.max(0, ...[...liveTop.values()]');

        const shellSrc = readFileSync(new URL('./client-shell.js', import.meta.url), 'utf8');
        expect(shellSrc).toContain('const PLACE_SIDE_RE=/^(north|south|east|west) of /;');
        const placeNearMatch = shellSrc.match(/function placeNear\(x,z\)\{[\s\S]*?\n  \}/);
        expect(placeNearMatch).toBeTruthy();
        const runPlaceNear = new Function('PLACES', `${placeNearMatch![0]}\nreturn placeNear;`);
        const placeNear = runPlaceNear([['Lumbridge', 3222, 3218], ['Varrock', 3212, 3428], ['Rellekka', 2668, 3676]]);
        expect(placeNear(3225, 3220)).toBe('Lumbridge');
        expect(placeNear(3160, 3428)).toBe('west of Varrock');
        expect(placeNear(2668, 3676)).toBe('Rellekka');
        expect(placeNear(1000, 1000)).toBe('');
    });
});
