import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownedAccounts, recordOwnedAccount, tradeRefusal } from '../packages/core/src/tradeguard';
import { levelForXp } from '../packages/planner/src/curve';
import { SPECIALIST_SPECS_BY_ACCOUNT } from '../packages/planner/src/specialists';
import { JOGRE_XP, OBJ_JOGRE_BONES } from './firemaking-cadence';
import { buildJogreHelperSaves, buildJogreRoute, jogreClock, JOGRE_FM_HELPERS, JOGRE_FM_PATH, JOGRE_PLAN, jogreLoads, keepOwned, missingItems, parseStartLimit, unownedPartners } from './firemaking-jogre';
import { FIREMAKING_TIERS } from './firemaking-specialist';

const route = buildJogreRoute();
const total = (counts: Record<number, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

describe('Jogre bone route of Firemaking', () => {
    test('each fire has its own tile and the plan ends at level 99', () => {
        expect(new Set(JOGRE_FM_PATH.map(t => `${t.x},${t.z}`)).size).toBe(JOGRE_FM_PATH.length);
        const fires = route.ops.filter(o => (o.op === 'ground-log' && !o.again) || o.op === 'pack-log' || o.op === 'jogre');
        expect(new Set(fires.map(t => `${t.x},${t.z}`)).size).toBe(fires.length);
        const planned = fires.slice(0, route.logs + route.jogres);
        const xp = planned.reduce((n, o) => n + (o.op === 'jogre' ? JOGRE_XP : FIREMAKING_TIERS.find(t => 'id' in o && t.itemId === o.id)!.xp25x), 0);
        expect(xp).toBe(route.xp);
        expect(levelForXp(xp)).toBe(99);
    });

    test('a pack log follows each start of the timer, then its Jogre fire', () => {
        // A walk clears the timer, so the log after it can not come from the ground.
        expect(JOGRE_PLAN.replaceAll('aPJ', '')).not.toMatch(/[aJ]/);
        expect(route.counts[OBJ_JOGRE_BONES]).toBe(2 * route.jogres);
    });

    test('refuses a plan that starts the timer without a bone, and one that stops before level 99', () => {
        expect(() => buildJogreRoute(JOGRE_PLAN.replaceAll('b', ''))).toThrow('no bone');
        expect(() => buildJogreRoute(JOGRE_PLAN.slice(0, 90))).toThrow('ends at');
        expect(() => buildJogreRoute(JOGRE_PLAN.replace('rG', 'G'))).toThrow('request');
    });

    test('the helpers hold all items, and each item shows 100 ticks after its drop and before 300', () => {
        const loads = jogreLoads(route), saves = buildJogreHelperSaves();
        expect(saves).toHaveLength(JOGRE_FM_HELPERS);
        expect(saves.every(s => s.inventory.length <= 28)).toBe(true);
        const held: Record<number, number> = {};
        for (const s of saves) for (const i of [...s.inventory, ...s.bank]) held[i.id] = (held[i.id] ?? 0) + i.count;
        expect(held).toEqual(route.counts);
        expect(loads.reduce((n, l) => n + l.ids.length, 0) + route.trades.reduce((n, t) => n + t.ids.length, 0)).toBe(total(route.counts));
        const tick = new Map(route.tiles.map(t => [`${t.x},${t.z}`, t.tick]));
        for (const l of loads) for (const t of l.tiles) {
            const use = tick.get(`${t.x},${t.z}`)!;
            // A helper waits at a tile until its `from`.
            const drop = Math.max(l.dropTick, t.from);
            expect(use - drop).toBeGreaterThanOrEqual(120);
            expect(use + 60 - drop).toBeLessThan(300);
        }
    });

    test('each trade has two more tries, and the helper waits beside the tile of the request', () => {
        const line = new Map(route.tiles.map(t => [`${t.x},${t.z}`, t]));
        for (const t of route.trades) {
            expect(t.ids.length).toBeLessThanOrEqual(27);
            expect(t.spots).toHaveLength(3);
            for (const o of t.spots) {
                expect(Math.abs(o.wait.x - o.ask.x) + Math.abs(o.wait.z - o.ask.z)).toBe(1);
                expect({ x: o.trade.x, z: o.trade.z }).toEqual({ x: o.ask.x - (o.stays ? 0 : 1), z: o.ask.z });
            }
            // The fires of the second try need their own logs: the pack is empty when the first try failed.
            const again = t.spots[1]!, logs = (x: number) => line.get(`${x},${again.ask.z}`)!.ids.filter(id => id !== OBJ_JOGRE_BONES).length;
            expect([logs(again.ask.x), logs(again.trade.x)].every(n => n > 0)).toBe(true);
        }
    });

    test('START_LIMIT is off by default and refuses other text', () => {
        expect(parseStartLimit(undefined)).toBeUndefined();
        expect(parseStartLimit('5:85')).toEqual({ fires: 5, tick: 85 });
        expect(() => parseStartLimit('85')).toThrow('START_LIMIT');
        expect(SPECIALIST_SPECS_BY_ACCOUNT.get('haggisflame')!.defaultEnv).not.toHaveProperty('START_LIMIT');
    });

    test('a helper names the items that its pack lacks', () => {
        const ids = [1513, 1513, OBJ_JOGRE_BONES];
        expect(missingItems(ids, [{ id: 1513, count: 1 }, { id: 1513, count: 1 }, { id: OBJ_JOGRE_BONES, count: 1 }])).toEqual([]);
        expect(missingItems(ids, [{ id: 1513, count: 1 }])).toEqual(['1x1513', '1x3125']);
    });

    test('a helper that first sees the player on a later tile gets the same clock', () => {
        const route = buildJogreRoute(), first = route.tiles[0]!, later = route.tiles.find(t => t.tick > 100)!;
        expect(jogreClock(route, first)).toBe(0);
        // 30 ticks are the expected failed rolls.
        expect(jogreClock(route, later)).toBe(Math.round(later.tick + 30));
        expect(jogreClock(route, { x: 3222, z: 3218 })).toBeUndefined();
    });

    test('two logins that overwrite each other both end in the list of owned accounts, and a partner outside it is refused', () => {
        const base = mkdtempSync(join(tmpdir(), 'jogre-owned-')), server = 'localhost:8888';
        const opts = { dir: join(base, 'bots'), simDir: join(base, 'sim'), statusDirs: [], verifiedFile: join(base, 'owned.json') };
        const ask = (name: string, owned: Set<string>) => tradeRefusal({ type: 'interactPlayer', optionIndex: 4, playerIndex: 7 }, { nearbyPlayers: [{ index: 7, name }] }, owned, false);
        try {
            for (const n of ['GiverA', 'GiverB', 'Stranger']) {
                mkdirSync(join(opts.simDir, n), { recursive: true });
                writeFileSync(join(opts.simDir, n, 'bot.env'), `PASSWORD=x\nSERVER=${server}\n`);
            }
            recordOwnedAccount('GiverB', server, opts.verifiedFile);
            const old = readFileSync(opts.verifiedFile, 'utf8');
            recordOwnedAccount('GiverA', server, opts.verifiedFile);
            writeFileSync(opts.verifiedFile, old); // GiverB's process read the list before GiverA wrote, and writes last.
            expect(unownedPartners(['GiverA', 'GiverB'], ownedAccounts(server, opts))).toEqual(['GiverA']);
            expect(keepOwned('GiverA', server, opts)).toBe(true);
            expect(keepOwned('GiverA', server, opts)).toBe(false);
            const owned = ownedAccounts(server, opts);
            expect(unownedPartners(['GiverA', 'GiverB', 'Stranger'], owned)).toEqual(['Stranger']);
            expect(ask('GiverA', owned)).toBeNull();
            expect(ask('Stranger', owned)).toContain('not a known owned account');
        } finally { rmSync(base, { recursive: true, force: true }); }
    });

    test('the planner bill is the bill of the route', () => {
        const bill = Object.fromEntries(SPECIALIST_SPECS_BY_ACCOUNT.get('haggisflame')!.requiredSupplies.map(r => [r.itemId, r.count]));
        expect(bill).toEqual(route.counts);
    });
});
